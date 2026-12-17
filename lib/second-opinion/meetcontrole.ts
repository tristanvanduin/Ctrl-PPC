/**
 * De meetcontrole van de Second Opinion: klopt de meting, en verdient het account zijn geld terug?
 *
 * WAAROM
 *
 * De audit van 8 december 2026 op Meubelvoorbeeld.com telde zoektermen en matchtypes, en miste het
 * grootste probleem van het account: over de laatste 12 volle maanden (dec 2025 t/m nov 2026)
 * $323.318 kosten tegen $268.677 geregistreerde waarde, een ROAS van 0,83. De waarde per conversie
 * sprong per maand van $8 naar $1.256 (oktober $87.692 waarde, november $3.861 bij vergelijkbare
 * conversies), en de CPA was van ~$208 naar ~$440 gegaan. Een audit die daar niets over zegt, kijkt
 * naar de inrichting van een account waarvan de meting zelf niet deugt.
 *
 * Deze controle is deterministisch en leest alleen ads_account_monthly. Hij levert een kopregel
 * (12 maanden en het jaar daarvoor) voor bovenaan de audit en de PDF, en een oordeel voor
 * controlepunt #50. Een Onvoldoende hier begrenst het eindoordeel (types.ts, computeExecutiveSummary).
 */

import { median } from "../util/stats";
import { safeDiv } from "../util/math";
import { formatRoas } from "../forecast-format";
import type { AuditScore } from "./types";
import { maandBereik, maandNaam } from "./venster";
import { DREMPELS } from "../analysis/maand-v3/drempels";
import {
  type ActieInfo,
  type ConversieSoort,
  type ActieMaandRij,
  type AccountSoort,
  SOORT_LABEL,
  accountSoort,
  actieveMaanden,
  actieveMaandenTekst,
  mixVan,
  nietAankoopTekst,
  onvergelijkbareActies,
  perActieAnalyse,
  plusMaanden,
  tellingZonderBreuk,
} from "./conversiemix";

export interface MaandRij {
  month: string;
  cost: number | string | null;
  conversions: number | string | null;
  conversions_value: number | string | null;
}

/** Een bedrag als tekst; de aanroeper kiest de valuta. */
export type Geld = (bedrag: number) => string;

/** Onder dit aantal volle maanden zegt een trend niets. */
export const MEETCONTROLE_MIN_MAANDEN = 6;
/** Een maand telt mee voor de waarde per conversie vanaf zoveel conversies. */
export const MIN_CONVERSIES_PER_MAAND = 5;
/** Een maand wijkt af als zijn waarde per conversie meer dan deze factor van de mediaan ligt. */
export const WAARDE_SPREIDING_FACTOR = 3;
/** Vanaf zoveel afwijkende maanden is de waardemeting niet betrouwbaar. */
export const WAARDE_AFWIJKENDE_MAANDEN = 3;
/** Een CPA die met deze factor of meer stijgt (laatste drie maanden tegen de eerste drie). */
export const CPA_STIJGING_FACTOR = 1.5;

export interface Meetcontrole {
  score: AuditScore;
  comments: string;
  confidence: "high" | "medium" | "low";
  /** Eén regel voor bovenaan de audit en de PDF; null zonder data. */
  kopregel: string | null;
  bevindingen: string[];
  cijfers: {
    maanden12: number;
    kosten12: number;
    waarde12: number;
    conversies12: number;
    roas12: number | null;
    cpa12: number | null;
    maandenVorigJaar: number;
    roasVorigJaar: number | null;
    cpaVorigJaar: number | null;
    cpaEerste3: number | null;
    cpaLaatste3: number | null;
    waardePerConversie: { min: number; max: number; mediaan: number; afwijkend: number; maanden: number } | null;
    /**
     * De actie die de meeste waarde levert (minstens de helft), als die maar in een deel van het venster gemeten is
     * (een meetbreuk): dan is de ROAS over twaalf maanden geen feit maar een menging van maanden met en zonder meting.
     * Met de ROAS over de maanden waarin hij mat. null als de waarde over het hele venster gemeten is.
     */
    waardeDeels: { naam: string; aandeel: number; maanden: string[]; bereik: string; kosten: number; waarde: number; roas: number | null; uitKolom?: boolean } | null;
  };
  /**
   * De meetbreuken per conversieactie (conversiemix.ts); leeg zonder cijfers per actie of met te weinig maanden.
   * `stopt`: de actie telt aantoonbaar niet meer (een fout); alleen `begint`: een voorbehoud bij vergelijkingen.
   */
  meetbreuken: Array<{ actieId: string; naam: string; tekst: string; soort: ConversieSoort; begint: string | null; stopt: string | null; uitKolom: string | null; waarde12: number; aandeelWaarde: number; gemisteWaarde: number }>;
  /** Wat de conversiekolom over twaalf maanden telt; null zonder cijfers per actie. */
  accountSoort: AccountSoort | null;
  /**
   * Is de METING zelf fout (een actie die stopt, een waarde per conversie die alle kanten op springt)? Los van het
   * rendement (jury 17 december 2026: een stijgende kost per lead gaf "de meetcontrole faalt", en #27 verwees ernaar
   * als "met een onbetrouwbare waarde"). Alleen dit mag een ander punt laten zeggen dat de meting niet deugt.
   */
  metingFout: boolean;
}

/** De cijfers per conversieactie, als die er zijn (ads_conversion_actions en ads_conversion_action_monthly). */
export interface PerActieInvoer {
  acties: readonly ActieInfo[];
  rijen: readonly ActieMaandRij[];
}

const n = (v: unknown): number => {
  const x = Number(v ?? 0);
  return Number.isFinite(x) ? x : 0;
};

function som(rijen: readonly MaandRij[]) {
  return rijen.reduce((s, r) => ({ kosten: s.kosten + n(r.cost), conversies: s.conversies + n(r.conversions), waarde: s.waarde + n(r.conversions_value) }), { kosten: 0, conversies: 0, waarde: 0 });
}

function procent(ratio: number): string {
  return `${ratio >= 0 ? "+" : ""}${Math.round(ratio * 100)}%`;
}

/**
 * Een ROAS is omzet gedeeld door advertentiekosten: een ROAS van 1 dekt de advertentiekosten, niet de inkoop of de marge.
 * Break-even ligt op 1 / brutomarge (bij 40% marge op 2,5). De audit kent de marge niet, dus vraagt hij ernaar in plaats
 * van ROAS 1 "break-even" te noemen (review 17 december 2026, punt 2). Eén zin voor #12 en #50.
 */
export const MARGE_VRAAG = "Vraag aan de klant: welke brutomarge geldt? Een ROAS van 1 dekt alleen de advertentiekosten; break-even ligt op 1 gedeeld door de brutomarge (bij 40% marge een ROAS van 2,5).";

/**
 * @param rijen      ads_account_monthly van de klant (alle maanden die er zijn)
 * @param eindMaand  de laatste volle maand van het venster ("2026-11-01"); de lopende maand telt nooit mee
 * @param ecommerce  verkoopt het account online (Shopping/PMax of geregistreerde waarde)? Dan tellen ROAS en waarde per conversie.
 * @param perActie   de cijfers per conversieactie; zonder: alleen de accountcijfers, zoals vóór 11 december 2026.
 */
export function meetcontrole(rijen: readonly MaandRij[], eindMaand: string | null, ecommerce: boolean, geld: Geld, perActie?: PerActieInvoer | null): Meetcontrole {
  const leeg: Meetcontrole["cijfers"] = {
    maanden12: 0, kosten12: 0, waarde12: 0, conversies12: 0, roas12: null, cpa12: null,
    maandenVorigJaar: 0, roasVorigJaar: null, cpaVorigJaar: null, cpaEerste3: null, cpaLaatste3: null, waardePerConversie: null, waardeDeels: null,
  };
  if (!eindMaand) {
    return { score: "Niet beoordeeld", comments: "Geen volle maand met accountcijfers; de meting is niet te toetsen.", confidence: "low", kopregel: null, bevindingen: [], cijfers: leeg, meetbreuken: [], accountSoort: null, metingFout: false };
  }

  const perMaand = new Map(rijen.map((r) => [r.month.slice(0, 10), r]));
  const begin12 = plusMaanden(eindMaand, -11);
  const venster12 = [...perMaand.keys()].filter((m) => m >= begin12 && m <= eindMaand).sort().map((m) => perMaand.get(m)!);
  const beginVJ = plusMaanden(eindMaand, -23);
  const eindVJ = plusMaanden(eindMaand, -12);
  const vorigJaar = [...perMaand.keys()].filter((m) => m >= beginVJ && m <= eindVJ).sort().map((m) => perMaand.get(m)!);

  // Per conversieactie (11 december 2026): welke acties tellen, en welke beginnen of stoppen in het venster. De
  // verwachting in een lege maand volgt de uitgaven, en het begin is dat van het account (review 11 december).
  const kostenPerMaand = new Map(rijen.map((r) => [r.month.slice(0, 10), n(r.cost)]));
  const accountVanaf = [...kostenPerMaand.entries()].filter(([, k]) => k > 0).map(([m]) => m).sort()[0] ?? null;
  const pa = perActie && perActie.rijen.length > 0
    ? perActieAnalyse(perActie.rijen, perActie.acties, eindMaand, { kostenPerMaand, accountVanaf, maxKans: DREMPELS.bewijsMaxKans })
    : null;
  const maanden12 = Array.from({ length: 12 }, (_, i) => plusMaanden(eindMaand, i - 11));
  const maandenVJ = Array.from({ length: 12 }, (_, i) => plusMaanden(eindMaand, i - 23));
  const mix12 = pa && perActie ? mixVan(perActie.rijen, perActie.acties, { maanden: (m) => m >= begin12 && m <= eindMaand }) : null;
  const soort = accountSoort(mix12);
  // Met te weinig maanden is er geen meetcontrole, en dus ook geen meetbreuk (review 11 december: #10 nam ze over).
  const genoegMaanden = [...perMaand.keys()].filter((m) => m >= begin12 && m <= eindMaand).length >= MEETCONTROLE_MIN_MAANDEN;
  const breuken = genoegMaanden ? pa?.breuken ?? [] : [];
  const stopBreuken = breuken.filter((b) => b.stopt);
  const beginBreuken = breuken.filter((b) => !b.stopt);
  // Is vorig jaar te vergelijken? Niet bij een meetbreuk in het venster zelf (het venster mengt dan maanden met en
  // zonder die actie). Anders per actie, maar alleen als de cijfers per actie het hele vorige jaar dekken: ze
  // beginnen vaak pas in oktober 2025, en dan is "telt in maar één van de twee jaren" niet te toetsen (review I6).
  const perActieDektVJ = !!pa && pa.dataVanaf <= maandenVJ[0];
  const nietVergelijkbaarVJ = breuken.length > 0
    ? breuken.map((b) => b.naam)
    : pa && perActieDektVJ ? onvergelijkbareActies(pa, maanden12, maandenVJ) : [];
  const perActieVJOnbekend = !!pa && !perActieDektVJ && breuken.length === 0;

  const t12 = som(venster12);
  const tVJ = som(vorigJaar);
  const roas12 = safeDiv(t12.waarde, t12.kosten);
  const cpa12 = safeDiv(t12.kosten, t12.conversies);
  const volledigVJ = vorigJaar.length === 12;
  const vergelijkbaarVJ = volledigVJ && nietVergelijkbaarVJ.length === 0;
  const roasVJ = vergelijkbaarVJ ? safeDiv(tVJ.waarde, tVJ.kosten) : null;
  const cpaVJ = vergelijkbaarVJ ? safeDiv(tVJ.kosten, tVJ.conversies) : null;

  const bereik12 = venster12.length > 0 ? maandBereik(venster12[0].month, venster12[venster12.length - 1].month) : "";
  // De waarde komt vooral van één actie die maar een deel van het venster mat (review 12 december 2026: "ROAS onder 1,
  // dekt de kosten niet" bovenaan, terwijl het grootste deel van de waarde uit een import kwam die maar vier maanden
  // telde, met in die maanden een ROAS ruim boven 1). Dan is de ROAS over twaalf maanden geen feit.
  // Ook als die actie uit de kolom is gehaald (uitKolom): de kolom mengt dan net zo goed maanden met en zonder hem, alleen
  // telt hij daarna als secundaire conversie door (review 16 december 2026).
  const dominant = pa && pa.totaalWaarde12 > 0 ? [...pa.reeksen].sort((a, b) => b.waarde12 - a.waarde12)[0] : null;
  const dominantBreuk = dominant && dominant.waarde12 / pa!.totaalWaarde12 >= 0.5 ? breuken.find((b) => b.actieId === dominant.id && (b.stopt || b.begint || b.uitKolom)) ?? null : null;
  let waardeDeels: Meetcontrole["cijfers"]["waardeDeels"] = null;
  if (dominant && dominantBreuk) {
    const actief = actieveMaanden(pa!, dominant.id);
    const span = actief.length > 0 ? venster12.filter((r) => r.month.slice(0, 10) >= actief[0] && r.month.slice(0, 10) <= actief[actief.length - 1]) : [];
    if (span.length > 0 && span.length < venster12.length) {
      const tM = som(span);
      waardeDeels = {
        naam: dominant.naam, aandeel: dominant.waarde12 / pa!.totaalWaarde12, maanden: span.map((r) => r.month.slice(0, 10)), uitKolom: !!dominantBreuk.uitKolom,
        bereik: maandBereik(span[0].month, span[span.length - 1].month), kosten: tM.kosten, waarde: tM.waarde, roas: safeDiv(tM.waarde, tM.kosten),
      };
    }
  }
  const delen12 = [`Laatste ${venster12.length} volle maanden (${bereik12}): kosten ${geld(t12.kosten)}`];
  if (ecommerce && waardeDeels) {
    delen12.push(
      `waarde ${geld(t12.waarde)} (${Math.round(waardeDeels.aandeel * 100)}% van '${waardeDeels.naam}', ${waardeDeels.uitKolom ? `alleen in de conversiekolom in ${waardeDeels.bereik}, daarna telt hij als secundaire conversie` : `alleen gemeten in ${waardeDeels.bereik}`})`,
      `ROAS over 12 maanden ${roas12 == null ? "onbekend" : formatRoas(roas12)} mengt maanden met en zonder die meting; in ${waardeDeels.bereik} ${waardeDeels.roas == null ? "onbekend" : formatRoas(waardeDeels.roas)}`,
    );
  } else if (ecommerce) delen12.push(`waarde ${geld(t12.waarde)}`, `ROAS ${roas12 == null ? "onbekend" : formatRoas(roas12)}`);
  const nietAankoop = mix12 ? nietAankoopTekst(mix12) : "";
  delen12.push(`CPA ${cpa12 == null ? "onbekend" : geld(cpa12)}${soort && soort !== "webshop" ? ` (per conversie, vooral ${nietAankoop}, niet per verkoop)` : ""}`);
  const vjDeel = !volledigVJ
    ? `Jaar daarvoor: ${vorigJaar.length} van 12 maanden gesynchroniseerd, geen vergelijking.`
    : !vergelijkbaarVJ
      ? breuken.length > 0
        ? `Jaar daarvoor: niet vergelijkbaar, meetbreuk in het venster (${nietVergelijkbaarVJ.map((x) => `'${x}'`).join(", ")}).`
        : `Jaar daarvoor: niet vergelijkbaar, meetbreuk (${nietVergelijkbaarVJ.map((x) => `'${x}'`).join(", ")} telt in maar één van de twee jaren).`
      : `Jaar daarvoor: ${ecommerce ? `ROAS ${roasVJ == null ? "onbekend" : formatRoas(roasVJ)}, ` : ""}CPA ${cpaVJ == null ? "onbekend" : geld(cpaVJ)}${perActieVJOnbekend ? ` (per actie niet te toetsen: cijfers per actie vanaf ${maandNaam(pa!.dataVanaf)})` : ""}.`;
  const kopregel = venster12.length > 0 ? `${delen12.join(", ")}. ${vjDeel}` : null;

  const cijfers: Meetcontrole["cijfers"] = {
    ...leeg,
    maanden12: venster12.length, kosten12: t12.kosten, waarde12: t12.waarde, conversies12: t12.conversies,
    roas12, cpa12, maandenVorigJaar: vorigJaar.length, roasVorigJaar: roasVJ, cpaVorigJaar: cpaVJ, waardeDeels,
  };
  const meetbreuken = breuken.map((b) => ({ actieId: b.actieId, naam: b.naam, tekst: b.tekst, soort: b.soort, begint: b.begint, stopt: b.stopt, uitKolom: b.uitKolom, waarde12: b.waarde12, aandeelWaarde: b.aandeelWaarde, gemisteWaarde: b.gemisteWaarde }));

  if (venster12.length < MEETCONTROLE_MIN_MAANDEN) {
    return {
      score: "Niet beoordeeld",
      comments: `Pas ${venster12.length} volle maand(en) met accountcijfers; voor een meetcontrole zijn er minstens ${MEETCONTROLE_MIN_MAANDEN} nodig.${kopregel ? ` ${kopregel}` : ""}`,
      confidence: "low", kopregel, bevindingen: [], cijfers, meetbreuken, accountSoort: soort, metingFout: false,
    };
  }

  // Drie soorten (jury 17 december 2026): een fout in de METING (Onvoldoende), een RENDEMENT dat de kosten aantoonbaar niet
  // dekt (Onvoldoende), en een SIGNAAL (een stijgende CPA, of een rendement dat over twaalf maanden niet te zeggen is): een
  // bevinding, geen Onvoldoende. Een stijgende kost per lead zegt niets over de meting.
  const meetFouten: string[] = [];
  const rendementFouten: string[] = [];
  const signalen: string[] = [];
  // De actie die de meeste waarde levert, met zijn breuk als hij er een heeft.
  const topWaarde = pa && pa.totaalWaarde12 > 0 ? [...pa.reeksen].sort((a, b) => b.waarde12 - a.waarde12)[0] : null;
  const topBreuk = topWaarde ? breuken.find((b) => b.actieId === topWaarde.id) ?? null : null;
  const topTekst = topWaarde && pa
    ? `${Math.round((topWaarde.waarde12 / pa.totaalWaarde12) * 100)}% van de waarde komt van '${topWaarde.naam}' (${SOORT_LABEL[topWaarde.soort]}${topWaarde.import ? ", offline import" : ""}, ${geld(topWaarde.waarde12)}, alleen in ${actieveMaandenTekst(pa, topWaarde.id) ?? "geen maand"})`
    : null;

  // 0. Meetbreuken per actie. Een actie die stopt of een lege import is een fout in de meting; een actie die er
  // alleen bij kwam en daarna telt, werkt: dat is een voorbehoud bij trends en vergelijkingen, geen bevinding.
  const procentTekst = (b: (typeof breuken)[number]) => `${Math.round(b.aandeelTelling * 100)}% van de telling, ${Math.round(b.aandeelWaarde * 100)}% van de waarde over ${bereik12}`;
  if (stopBreuken.length > 0) {
    meetFouten.push(`Meetbreuk in de conversieacties: ${stopBreuken.map((b) => `${b.tekst} (${procentTekst(b)})`).join("; ")}. Trends en vergelijkingen over deze acties zeggen niets over de vraag.`);
  }
  // Geen fout op zich, wel nodig om de cijfers te lezen: een notitie, geen bevinding.
  const notities: string[] = [];
  if (beginBreuken.length > 0) {
    notities.push(`Voorbehoud: ${beginBreuken.map((b) => `${b.tekst} (${procentTekst(b)})`).join("; ")}; trends en vergelijkingen lopen daarom zonder ${beginBreuken.length === 1 ? "die actie" : "die acties"}.`);
  }
  if ((soort === "gemengd" || soort === "lead") && mix12) {
    const aankoop = Math.round((mix12.telling.aankoop / mix12.totaalTelling) * 100);
    const kostPer = /^leads/.test(nietAankoop) ? "lead" : "conversie, niet per verkoop";
    notities.push(`De conversiekolom telt over ${bereik12} voor ${100 - aankoop}% ${nietAankoop} en voor ${aankoop}% aankopen: een conversie is hier geen verkoop, en de CPA is een kost per ${kostPer}.`);
  }

  // Een actie die de waarde levert en pas in het venster begon (en daarna telt): ROAS en waarde per conversie over
  // de maanden ervoor meten een waarde die er toen niet was. Dan lopen die twee vanaf de eerste maand van de jongste
  // zo'n actie (review 11 december: een werkende aankoopactie die in augustus begon, gaf "ROAS dekt de kosten niet").
  const waardeVanaf = beginBreuken.filter((b) => b.aandeelWaarde >= 0.2 && b.begint).map((b) => b.begint!).sort().at(-1) ?? null;
  const waardeMaanden = waardeVanaf ? venster12.filter((r) => r.month.slice(0, 10) >= waardeVanaf) : venster12;
  const tW = som(waardeMaanden);
  const roasW = safeDiv(tW.waarde, tW.kosten);
  const bereikW = waardeMaanden.length > 0 ? maandBereik(waardeMaanden[0].month, waardeMaanden[waardeMaanden.length - 1].month) : bereik12;

  // 1. Rendement: dekt de geregistreerde omzet de kosten?
  if (ecommerce && roasW != null && roasW < 1 && waardeMaanden.length >= 3) {
    if (waardeDeels && !waardeVanaf) {
      // Geen feit over het rendement: de waarde is maar een deel van het venster gemeten.
      signalen.push(`De geregistreerde ROAS over ${bereikW} is ${formatRoas(roasW)} (${geld(tW.waarde)} waarde op ${geld(tW.kosten)} kosten), maar ${Math.round(waardeDeels.aandeel * 100)}% van die waarde komt van '${waardeDeels.naam}', die alleen in ${waardeDeels.bereik} ${waardeDeels.uitKolom ? "in de conversiekolom telde (daarna als secundaire conversie, buiten de kolom)" : "mat"}: of het account zijn kosten terugverdient, is over twaalf maanden niet te zeggen. In ${waardeDeels.bereik} was de ROAS ${waardeDeels.roas == null ? "onbekend" : formatRoas(waardeDeels.roas)} (${geld(waardeDeels.waarde)} waarde op ${geld(waardeDeels.kosten)} kosten).`);
    } else {
      rendementFouten.push(`De ROAS over ${bereikW} is ${formatRoas(roasW)}: de geregistreerde waarde (${geld(tW.waarde)}) dekt de advertentiekosten (${geld(tW.kosten)}) niet.${(topBreuk?.stopt || topBreuk?.uitKolom) && topTekst ? ` ${topTekst}; de ROAS mengt dus maanden met en zonder die actie.` : ""}`);
    }
  }

  // 2. De waardemeting: wisselt de waarde per conversie zo sterk dat de meting niet deugt?
  if (ecommerce) {
    const wpc = waardeMaanden
      .filter((r) => n(r.conversions) >= MIN_CONVERSIES_PER_MAAND)
      .map((r) => n(r.conversions_value) / n(r.conversions));
    const med = median(wpc);
    if (med != null && med > 0 && wpc.length >= (waardeVanaf ? 3 : MEETCONTROLE_MIN_MAANDEN)) {
      const afwijkend = wpc.filter((w) => w > med * WAARDE_SPREIDING_FACTOR || w < med / WAARDE_SPREIDING_FACTOR).length;
      const min = Math.min(...wpc);
      const max = Math.max(...wpc);
      cijfers.waardePerConversie = { min, max, mediaan: med, afwijkend, maanden: wpc.length };
      if (afwijkend >= WAARDE_AFWIJKENDE_MAANDEN) {
        const oorzaak = topTekst
          ? `De oorzaak staat in de acties: ${topTekst}.`
          : "Zo'n spreiding wijst op een kapotte of wisselende waardemeting, niet op echte vraag: controleer welke conversieactie de waarde levert.";
        meetFouten.push(`De waarde per conversie loopt per maand van ${geld(min)} tot ${geld(max)} (mediaan ${geld(med)}); ${afwijkend} van ${wpc.length} maanden wijken meer dan factor ${WAARDE_SPREIDING_FACTOR} af. ${oorzaak}`);
      }
    }
  }

  // 3. De CPA-trend: de laatste drie volle maanden tegen de eerste drie van het jaarvenster. Met een
  // meetbreuk alleen over de acties zonder breuk: anders vergelijkt hij maanden met en zonder een actie.
  if (venster12.length >= MEETCONTROLE_MIN_MAANDEN) {
    const eerste = venster12.slice(0, 3);
    const laatste = venster12.slice(-3);
    const se = som(eerste);
    const sl = som(laatste);
    const metBreuk = pa && breuken.length > 0;
    const convE = metBreuk ? tellingZonderBreuk(pa!, eerste.map((r) => r.month.slice(0, 10))) : se.conversies;
    const convL = metBreuk ? tellingZonderBreuk(pa!, laatste.map((r) => r.month.slice(0, 10))) : sl.conversies;
    const cpaE = safeDiv(se.kosten, convE);
    const cpaL = safeDiv(sl.kosten, convL);
    cijfers.cpaEerste3 = cpaE;
    cijfers.cpaLaatste3 = cpaL;
    if (cpaE != null && cpaL != null && cpaL >= cpaE * CPA_STIJGING_FACTOR) {
      const over = metBreuk ? ` over dezelfde acties (zonder ${breuken.map((b) => `'${b.naam}'`).join(", ")}: meetbreuk)` : "";
      const kostPer = (soort === "gemengd" || soort === "lead") && /^leads/.test(nietAankoop) ? " (een kost per lead)" : "";
      signalen.push(`De CPA${over}${kostPer} steeg van ${geld(cpaE)} (${maandBereik(eerste[0].month, eerste[2].month)}) naar ${geld(cpaL)} (${maandBereik(laatste[0].month, laatste[2].month)}), ${procent(cpaL / cpaE - 1)}: een signaal over het rendement, geen meetfout. Zoek de oorzaak in biedingen, concurrentie en de mix van campagnes.`);
    }
  }

  const bevindingen = [...meetFouten, ...rendementFouten, ...signalen];
  const metingFout = meetFouten.length > 0;
  // Het rendement in één zin als het WEL te zeggen is en de kosten dekt (jury 17 december 2026: "verdient het account zijn
  // kosten terug" kreeg geen antwoord naast een stijgende kost per lead).
  const rendementGoed = ecommerce && roasW != null && roasW >= 1 && waardeMaanden.length >= 3 && rendementFouten.length === 0
    ? `Rendement: de geregistreerde waarde dekt de advertentiekosten, ROAS over ${bereikW} ${formatRoas(roasW)} (${geld(tW.waarde)} waarde op ${geld(tW.kosten)} kosten); of dat winst is, hangt van de marge af. ${MARGE_VRAAG}`
    : null;
  if (meetFouten.length > 0 || rendementFouten.length > 0) {
    const delen = [
      ...(meetFouten.length > 0 ? [`Meting: ${meetFouten.join(" ")}`] : []),
      ...(rendementFouten.length > 0 ? [`Rendement: ${rendementFouten.join(" ")}`] : rendementGoed ? [rendementGoed] : []),
      ...signalen,
    ];
    return { score: "Onvoldoende", comments: [...delen, ...notities].join(" "), confidence: "high", kopregel, bevindingen, cijfers, meetbreuken, accountSoort: soort, metingFout };
  }
  if (signalen.length > 0) {
    // Met een actie die uit de kolom ging of er later bij kwam: dat zeggen, anders leest "geen actie die stopt" naast het
    // voorbehoud over een actie die uit de kolom ging als tegenspraak (review 17 december 2026, punt 7).
    const wel = [
      beginBreuken.some((b) => b.uitKolom) ? "een actie die uit de conversiekolom ging" : null,
      beginBreuken.some((b) => !b.uitKolom) ? "een actie die er later bij kwam" : null,
    ].filter(Boolean).join(" en ");
    const meting = pa ? (beginBreuken.length > 0 ? `Meting: geen conversieactie die stopt; wel ${wel} (zie het voorbehoud), en dat is geen meetfout.` : "Meting: geen meetbreuk in de conversieacties.") : null;
    return { score: "Voldoende", comments: [meting, rendementGoed, ...signalen, ...notities].filter(Boolean).join(" "), confidence: "medium", kopregel, bevindingen, cijfers, meetbreuken, accountSoort: soort, metingFout };
  }
  const goed = [
    ecommerce && roasW != null ? `ROAS over ${bereikW} ${formatRoas(roasW)}` : null,
    ecommerce && cijfers.waardePerConversie ? "waarde per conversie stabiel" : null,
    cijfers.cpaLaatste3 != null ? `CPA-trend binnen factor ${CPA_STIJGING_FACTOR}` : null,
    pa ? (beginBreuken.length > 0 ? "geen conversieactie die stopt" : "geen meetbreuk in de conversieacties") : null,
  ].filter(Boolean);
  // Zonder één getoetst onderdeel is er niets beoordeeld (review 11 december: "Geen meetafwijkingen: ." bij een account
  // zonder één conversie in twaalf maanden).
  if (goed.length === 0) {
    const reden = t12.conversies <= 0 && t12.waarde <= 0
      ? `Geen enkele conversie in ${bereik12} bij ${geld(t12.kosten)} kosten: er is geen meting om te toetsen. Controleer of de conversieacties bestaan en of de tag laadt.`
      : `Geen onderdeel van de meting was te toetsen over ${bereik12}.`;
    return { score: "Niet beoordeeld", comments: [reden, ...notities].join(" "), confidence: "low", kopregel, bevindingen, cijfers, meetbreuken, accountSoort: soort, metingFout };
  }
  return { score: "Goed", comments: [`Geen meetafwijkingen: ${goed.join(", ")}.`, ...notities].join(" "), confidence: "medium", kopregel, bevindingen, cijfers, meetbreuken, accountSoort: soort, metingFout };
}
