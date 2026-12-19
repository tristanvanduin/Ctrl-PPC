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
import { type CampagneMaand, type DagRij, type MaandCijfers, datumTekst, maandVergelijking, roasDalingOntleed } from "./recente-stand";
import { geenVertragingZin, kantelpunt, kantelZin, vertragingSpeeltMee } from "./stilval";
import { DREMPELS } from "../analysis/maand-v3/drempels";
import {
  type ActieInfo,
  type ConversieSoort,
  type ActieMaandRij,
  type AccountSoort,
  SOORT_LABEL,
  type KolomUit,
  buitenKolomTekst,
  type MicroInKolom,
  type NiveauStap,
  type CampagneDoelBreuk,
  accountSoort,
  campagneDoelBreuken,
  importBreuken,
  importHapert,
  importPerCampagne,
  soortVanActie,
  actieveMaanden,
  kolomUitNaVenster,
  microInKolom,
  niveausprongen,
  overgangNaarFracties,
  actieveMaandenTekst,
  eenDecimaal,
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
/** Een ROAS onder deze factor van die van vorig jaar is een signaal (jury 17 december 2026: -30% jaar op jaar en "Goed"). */
export const ROAS_DALING_FACTOR = 0.8;
/** Vanaf dit deel micro-acties in de telling van het venster noemt de kopregel de CPA zonder die acties. */
export const MICRO_KOP_AANDEEL = 0.1;
/** Vanaf dit deel micro-waarde in de waarde van het venster noemt de kopregel de ROAS zonder die waarde. */
export const MICRO_KOP_WAARDE_AANDEEL = 0.01;
/**
 * Een micro-actie die nog in de kolom staat, is pas een meetFOUT (Onvoldoende) vanaf dit deel van de telling in de kolom in de
 * laatste maand; daaronder een signaal met hetzelfde advies (review 17 december 2026: 0,3 conversie maakte #50 Onvoldoende).
 */
export const MICRO_FOUT_MIN_AANDEEL = 0.02;
/** Een verschil in het deel van alle conversies dat de kolom telt, kleiner dan dit, telt als gelijk (#50, de CPA-trend). */
export const KOLOM_DEEL_MARGE = 0.02;
/** Bleven alle conversies van een actie (ook buiten de kolom) binnen dit deel gelijk, dan is een sprong in de kolom volledig door de meting. */
export const STAP_ALLE_VLAK = 0.1;

/** Wat meetcontrole verder nog kan weten. */
export interface MeetcontroleOpties {
  /**
   * De datum van de run ("2026-12-17"). Ligt die niet in de maand na het venster (een terugtest, een ouder venster), dan is
   * uit de vlag van vandaag niet te zien in welke maand een actie uit de kolom ging (review 17 december 2026).
   */
  vandaag?: string | null;
  /**
   * De lopende maand (de maand na het venster), tot de laatste sync (jury 18 december 2026): de rijen per actie, de laatste
   * gesynchroniseerde dag, en de dagen met levering. Zonder: alleen het venster, zoals vóór 18 december 2026.
   */
  lopend?: {
    rijen: readonly ActieMaandRij[];
    /** De laatste gesynchroniseerde dag ("2026-12-17"). */
    tot: string | null;
    /** Het aantal dagen met levering in de lopende maand t/m `tot` (ads_account_daily), of null als onbekend. */
    leverDagen: number | null;
    /** De eerste en laatste dag met levering in de lopende maand. */
    leverVan?: string | null;
    leverTot?: string | null;
    /** De eerste dag van een stilval (recente-stand.ts), of null. */
    stilSinds?: string | null;
    /**
     * Het kantelpunt (stilval.ts, jury 19 december 2026): ads_account_daily met de waarde (de lopende maand mag erin zitten
     * tussen andere dagen), dezelfde maand vorig jaar, en de normale kosten per dag (Levering.normDag). Ontbreekt: geen kantelpunt.
     */
    dagen?: readonly DagRij[] | null;
    dagenVorigJaar?: readonly DagRij[] | null;
    normDag?: number | null;
  } | null;
  /** De campagnes in de venstermaand en in dezelfde maand vorig jaar (ads_campaign_monthly), voor de recente stand. */
  campagnes?: { venster: readonly CampagneMaand[]; vorigJaar: readonly CampagneMaand[] } | null;
  /**
   * De campagnes over de twaalf maanden van het venster (`nu`, met maand) en de twaalf ervoor (`toen`), voor de ontleding van een
   * ROAS-daling jaar op jaar (jury 19 december 2026). `toen` null: niet gelezen (dan de oude zin).
   */
  campagnes12?: { nu: readonly CampagneMaand[]; toen: readonly CampagneMaand[] | null } | null;
  /** De herstartketens van #40 (namen, oud naar nieuw): een opvolger is geen nieuwe campagne. */
  ketens?: ReadonlyArray<readonly string[]>;
  /** De kosten per campagne per maand in het venster (ads_campaign_monthly), voor de importbreuk per campagne. */
  campagneKosten?: ReadonlyArray<{ campaign_name: string; month: string; cost: number | string | null }> | null;
}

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
    /**
     * De CPA over de conversies ZONDER micro-acties (paginabezoek, winkelwagen) als die minstens MICRO_KOP_AANDEEL van de telling
     * in het venster zijn; null anders (jury 17 december 2026: twee derde van de "aankopen" waren paginabezoeken, de CPA was drie keer te laag).
     */
    cpaZonderMicro?: number | null;
  };
  /** Micro-acties die in het venster in de conversiekolom telden (altijd gemeld, los van de breukdrempel). */
  microInKolom?: MicroInKolom[];
  /** Acties die in de laatste maand van het venster in de kolom telden en er nu niet meer in staan (een breuk na het venster). */
  kolomUit?: KolomUit[];
  /** Doorlopende acties die rond een breukmaand van een andere actie van niveau versprongen (deels door de meting). */
  niveausprongen?: NiveauStap[];
  /** Acties in de kolom die in sommige campagnes niet als conversie tellen (conversiedoelen op campagneniveau). */
  campagneDoelen?: CampagneDoelBreuk[];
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
 * @param opties     zie MeetcontroleOpties.
 */
export function meetcontrole(rijen: readonly MaandRij[], eindMaand: string | null, ecommerce: boolean, geld: Geld, perActie?: PerActieInvoer | null, opties: MeetcontroleOpties = {}): Meetcontrole {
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
  // Wat de kolom zelf doet (jury 17 december 2026): micro-acties die meetelden, een actie die na het venster uit de kolom
  // ging, een doorlopende actie die verspringt als een andere wisselt, en de overgang naar fractionele conversies.
  const micro = pa && perActie && genoegMaanden ? microInKolom(pa, perActie.acties) : [];
  const kolomUit = pa && perActie && genoegMaanden ? kolomUitNaVenster(pa, perActie.acties) : [];
  const breukMaanden = breuken.filter((b) => b.soort !== "micro").flatMap((b) => [
    ...(b.begint ? [{ maand: b.begint, actieId: b.actieId, naam: b.naam }] : []),
    ...(b.stopt ? [{ maand: plusMaanden(b.stopt, 1), actieId: b.actieId, naam: b.naam }] : []),
    ...(b.uitKolom ? [{ maand: plusMaanden(b.uitKolom, 1), actieId: b.actieId, naam: b.naam }] : []),
  ]);
  const stappen = pa && genoegMaanden ? niveausprongen(pa, breukMaanden, kostenPerMaand) : [];
  // Conversiedoelen op campagneniveau (jury 17 december 2026, derde ronde): een actie die in een paar campagnes niet als
  // conversie telt terwijl ze daar doortelt, en elders wel volledig. Over de twaalf maanden van het venster.
  const doelen = pa && perActie && genoegMaanden ? campagneDoelBreuken(perActie.rijen, perActie.acties, (m) => m >= begin12 && m <= eindMaand) : [];
  /** De doelbreuk van dezelfde actie die rond de maand van een niveausprong begint (een maand speling). */
  const doelBijStap = (st: NiveauStap) => doelen.find((d) => d.actieId === st.actieId && d.van >= plusMaanden(st.maand, -1) && d.van <= plusMaanden(st.maand, 1)) ?? null;
  const fracties = pa && genoegMaanden ? overgangNaarFracties(pa) : null;
  const imports = pa && perActie && genoegMaanden ? importBreuken(pa, perActie.acties, kostenPerMaand) : [];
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
  // Micro-acties in de kolom (jury 17 december 2026): hun waarde blaast de ROAS op, hun telling drukt de CPA.
  const microWaarde = micro.reduce((s2, m) => s2 + m.waarde, 0);
  const roasZonderMicro = microWaarde > 0 ? safeDiv(t12.waarde - microWaarde, t12.kosten) : null;
  const microWaardeTekst = roasZonderMicro != null && t12.waarde > 0 && microWaarde / t12.waarde >= MICRO_KOP_WAARDE_AANDEEL
    ? ` (waarvan ${geld(microWaarde)} waarde van micro-acties in de kolom: ${micro.filter((m) => m.waarde > 0).map((m) => `'${m.naam}'`).join(", ")}; zonder die waarde ${formatRoas(roasZonderMicro)})`
    : "";
  const dektVenster = !!pa && pa.dataVanaf <= begin12;
  const zonderMicro = mix12 && dektVenster && mix12.totaalTelling > 0 && mix12.telling.micro / mix12.totaalTelling >= MICRO_KOP_AANDEEL
    ? mix12.totaalTelling - mix12.telling.micro : null;
  const cpaZonderMicro = zonderMicro != null && zonderMicro > 0 ? safeDiv(t12.kosten, zonderMicro) : null;
  const alleenAankoop = !!mix12 && zonderMicro != null && zonderMicro > 0 && mix12.telling.aankoop / zonderMicro >= 0.9;
  // Vorig jaar op dezelfde voet (anders staat een CPA per aankoop naast een CPA per paginabezoek).
  const mixVJ = cpaZonderMicro != null && perActie && pa && pa.dataVanaf <= maandenVJ[0] ? mixVan(perActie.rijen, perActie.acties, { maanden: (m) => m >= beginVJ && m <= eindVJ }) : null;
  const cpaVJZonderMicro = mixVJ && mixVJ.totaalTelling - mixVJ.telling.micro > 0 ? safeDiv(tVJ.kosten, mixVJ.totaalTelling - mixVJ.telling.micro) : null;
  if (ecommerce && waardeDeels) {
    delen12.push(
      `waarde ${geld(t12.waarde)} (${Math.round(waardeDeels.aandeel * 100)}% van '${waardeDeels.naam}', ${waardeDeels.uitKolom ? `alleen in de conversiekolom in ${waardeDeels.bereik}, daarna telt hij als secundaire conversie` : `alleen gemeten in ${waardeDeels.bereik}`})`,
      `ROAS over 12 maanden ${roas12 == null ? "onbekend" : formatRoas(roas12)} mengt maanden met en zonder die meting; in ${waardeDeels.bereik} ${waardeDeels.roas == null ? "onbekend" : formatRoas(waardeDeels.roas)}`,
    );
  } else if (ecommerce) {
    delen12.push(`waarde ${geld(t12.waarde)}`, `ROAS ${roas12 == null ? "onbekend" : formatRoas(roas12)}${microWaardeTekst}`);
  }
  const nietAankoop = mix12 ? nietAankoopTekst(mix12) : "";
  delen12.push(cpaZonderMicro != null && mix12
    ? `CPA ${geld(cpaZonderMicro)} per ${alleenAankoop ? "aankoop" : "conversie zonder micro-acties"} (de kolom telde ook ${eenDecimaal(mix12.telling.micro)} micro-acties, zoals paginabezoeken of winkelwagens; per conversie ${cpa12 == null ? "onbekend" : geld(cpa12)})`
    : `CPA ${cpa12 == null ? "onbekend" : geld(cpa12)}${soort && soort !== "webshop" ? ` (per conversie, vooral ${nietAankoop}, niet per verkoop)` : ""}`);
  const vjDeel = !volledigVJ
    ? `Jaar daarvoor: ${vorigJaar.length} van 12 maanden gesynchroniseerd, geen vergelijking.`
    : !vergelijkbaarVJ
      ? breuken.length > 0
        ? `Jaar daarvoor: niet vergelijkbaar, meetbreuk in het venster (${nietVergelijkbaarVJ.map((x) => `'${x}'`).join(", ")}).`
        : `Jaar daarvoor: niet vergelijkbaar, meetbreuk (${nietVergelijkbaarVJ.map((x) => `'${x}'`).join(", ")} telt in maar één van de twee jaren).`
      : `Jaar daarvoor: ${ecommerce ? `ROAS ${roasVJ == null ? "onbekend" : formatRoas(roasVJ)}, ` : ""}CPA ${cpaVJZonderMicro != null ? `${geld(cpaVJZonderMicro)} per ${alleenAankoop ? "aankoop" : "conversie zonder micro-acties"} (per conversie ${cpaVJ == null ? "onbekend" : geld(cpaVJ)})` : cpaVJ == null ? "onbekend" : geld(cpaVJ)}${perActieVJOnbekend ? ` (per actie niet te toetsen: cijfers per actie vanaf ${maandNaam(pa!.dataVanaf)})` : ""}.`;
  const fractieTekst = fracties && fracties.maand > beginVJ && fracties.maand <= eindMaand
    ? `Voorbehoud: sinds ${maandNaam(fracties.maand)} telt '${fracties.naam}' in delen van conversies (een ander attributiemodel), daarvoor in hele conversies; de tellingen van voor en na die maand zijn niet een-op-een te vergelijken.`
    : null;
  const kopregel = venster12.length > 0 ? `${delen12.join(", ")}. ${vjDeel}${fractieTekst && vergelijkbaarVJ ? ` ${fractieTekst}` : ""}` : null;

  const cijfers: Meetcontrole["cijfers"] = {
    ...leeg,
    maanden12: venster12.length, kosten12: t12.kosten, waarde12: t12.waarde, conversies12: t12.conversies,
    roas12, cpa12, maandenVorigJaar: vorigJaar.length, roasVorigJaar: roasVJ, cpaVorigJaar: cpaVJ, waardeDeels, cpaZonderMicro,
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
  // Wat de kolom zelf doet (jury 17 december 2026). Een micro-actie die NU nog in de kolom staat en in de laatste maand
  // telde, is een fout in de meting; een die er inmiddels uit is, een actie die na het venster uit de kolom ging, en een
  // doorlopende actie die verspringt als een andere wisselt, zijn signalen over de meting: geen Onvoldoende, maar ook geen
  // "geen meetbreuk".
  const meetSignalen: string[] = [];
  const eindMaandKort = eindMaand.slice(0, 10);
  // De telling in de kolom in de laatste maand: een micro-actie onder MICRO_FOUT_MIN_AANDEEL daarvan is een signaal, geen fout.
  const kolomEind = pa ? pa.reeksen.reduce((s2, r) => s2 + (r.perMaand.get(eindMaandKort)?.telling ?? 0), 0) : 0;
  const microEind = (m: MicroInKolom) => m.perMaand.find((x) => x.maand === eindMaandKort)?.telling ?? 0;
  const microNuAlle = micro.filter((m) => m.nogInKolom && microEind(m) > 0);
  const microNu = microNuAlle.filter((m) => kolomEind > 0 && microEind(m) / kolomEind >= MICRO_FOUT_MIN_AANDEEL);
  const microNuKlein = microNuAlle.filter((m) => !microNu.includes(m));
  // Wanneer een actie uit de kolom ging: de vlag is die van vandaag. Alleen als vandaag in de maand na het venster ligt, is
  // dat die maand; anders ergens tussen die maand en nu (review 17 december 2026: een terugtest noemde de verkeerde maand).
  const volgendeMaand = plusMaanden(eindMaandKort, 1);
  const vandaagMaand = opties.vandaag ? `${opties.vandaag.slice(0, 7)}-01` : null;
  const vanafTekst = !vandaagMaand || vandaagMaand <= volgendeMaand
    ? maandNaam(volgendeMaand)
    : `een maand tussen ${maandNaam(volgendeMaand)} en nu (welke, is uit de cijfers tot en met ${maandNaam(eindMaandKort)} niet te zien)`;
  // Een micro-actie die na het venster uit de kolom ging, staat één keer in het rapport: in de zin over de micro-acties.
  const kolomUitMicro = kolomUit.filter((k) => micro.some((m) => m.actieId === k.actieId));
  const kolomUitRest = kolomUit.filter((k) => !kolomUitMicro.includes(k));
  // De lopende maand (jury 18 december 2026): telde een actie die nu buiten de kolom staat, er in de lopende maand nog in, dan
  // viel de wissel in de lopende maand, niet "vanaf" die maand. Alleen als de run in de maand na het venster valt.
  const lopend = opties.lopend && vandaagMaand === volgendeMaand && opties.lopend.rijen.length > 0 ? opties.lopend : null;
  const inLopend = (ids: ReadonlySet<string>) => lopend
    ? lopend.rijen.filter((r) => ids.has(String(r.conversion_action_id)) && String(r.month).slice(0, 10) === volgendeMaand).reduce((s2, r) => s2 + n(r.conversions), 0)
    : null;
  // De aankopen per dag in de laatste maand van het venster tegen de lopende maand (over de dagen met levering).
  const aankopenPerDag = (() => {
    if (!lopend || !pa) return "";
    const info = new Map((perActie?.acties ?? []).map((a) => [String(a.id), a]));
    const soortVan = (id: string, waarde: number) => pa.reeksen.find((r) => r.id === id)?.soort ?? soortVanActie(info.get(id), waarde > 0);
    const venster = pa.reeksen.filter((r) => r.soort === "aankoop").reduce((s2, r) => s2 + (r.perMaand.get(eindMaandKort)?.telling ?? 0), 0);
    const nu = lopend.rijen.filter((r) => String(r.month).slice(0, 10) === volgendeMaand && soortVan(String(r.conversion_action_id), n(r.conversions_value)) === "aankoop").reduce((s2, r) => s2 + n(r.conversions), 0);
    const dagenVenster = new Date(Date.UTC(Number(eindMaandKort.slice(0, 4)), Number(eindMaandKort.slice(5, 7)), 0)).getUTCDate();
    const dagenNu = lopend.leverDagen ?? (lopend.tot ? Number(lopend.tot.slice(8, 10)) : null);
    if (!(venster > 0) || dagenNu == null || !(dagenNu > 0)) return "";
    const een = (x: number) => x.toFixed(1).replace(".", ",");
    const bereik = lopend.leverVan && lopend.leverTot
      ? `${Number(lopend.leverVan.slice(8, 10))} t/m ${datumTekst(lopend.leverTot).replace(/ \d{4}$/, "")}${lopend.leverDagen != null ? `, ${lopend.leverDagen} dagen met levering` : ""}`
      : lopend.tot ? `t/m ${datumTekst(lopend.tot).replace(/ \d{4}$/, "")}` : "tot nu";
    // De vensterdag is een kalenderdag, de lopende dag een dag met levering; en de lopende maand mist nog conversies
    // (review 18 december 2026: dat stond er niet bij).
    const kalender = lopend.leverDagen != null ? `; ${maandNaam(eindMaandKort)} per kalenderdag, ${maandNaam(volgendeMaand)} per dag met levering` : "";
    // De vertragingszin alleen als de laatste leverdag dicht bij de sync ligt (jury 19 december 2026: ruim een week na de laatste
    // leverdag verklaart de vertraging niets meer).
    const vertraging = vertragingSpeeltMee(lopend.leverTot, lopend.tot)
      ? `de laatste dagen van ${maandNaam(volgendeMaand)} missen nog aankopen door de conversievertraging: het getal van ${maandNaam(volgendeMaand)} komt nog wat hoger uit`
      : geenVertragingZin(lopend.leverTot!, lopend.tot!);
    return ` Aankopen per dag: ${een(venster / dagenVenster)} in ${maandNaam(eindMaandKort)} tegen ${een(nu / dagenNu)} in ${maandNaam(volgendeMaand)} (${bereik}${kalender}); ${vertraging}.`;
  })();
  const breukNaVenster = (ks: readonly KolomUit[], namen: boolean) => {
    const aandeel = ks.reduce((s2, k) => s2 + k.aandeel, 0);
    const een = ks.length === 1;
    const wie = namen ? `${ks.map((k) => `'${k.naam}' (${SOORT_LABEL[k.soort]}, ${eenDecimaal(k.telling)}, ${buitenKolomTekst(k.status)})`).join(", ")} ${een ? "telde" : "telden"}` : `${een ? "hij telde" : "ze telden"}`;
    const nog = inLopend(new Set(ks.map((k) => k.actieId)));
    const wissel = nog != null && nog > 0
      ? `In ${maandNaam(volgendeMaand)} tot nu ${een ? "telde hij" : "telden ze"} nog ${eenDecimaal(nog)} conversies in de kolom: de wissel viel in ${maandNaam(volgendeMaand)}, en daarna telt de kolom ${een ? "hem" : "ze"} niet meer`
      : `Vanaf ${vanafTekst} telt de kolom ${een ? "hem" : "ze"} niet meer`;
    // Niet "zonder dat de vraag verandert" (jury 18 december 2026: de aankopen per dag halveerden in dezelfde maand).
    return `Meetbreuk na ${maandNaam(eindMaandKort)}: ${wie} in ${maandNaam(eindMaandKort)} nog ${Math.round(aandeel * 100)}% van de conversies in de kolom. ${wissel}: het aantal conversies in de kolom zakt daardoor met ongeveer ${Math.round(aandeel * 100)}%, los van wat de vraag doet. Vergelijk geen maanden over die grens.${aankopenPerDag}`;
  };
  const microTekst = (ms: readonly MicroInKolom[]) => ms.map((m) => {
    const wanneer = m.perMaand.length <= 4
      ? m.perMaand.map((x) => `${maandNaam(x.maand)}: ${eenDecimaal(x.telling)}${x.waarde > 0 ? `, ${geld(x.waarde)} waarde` : ""}`).join("; ")
      : `${maandBereik(m.perMaand[0].maand, m.perMaand[m.perMaand.length - 1].maand)}: ${eenDecimaal(m.telling)} conversies${m.waarde > 0 ? `, ${geld(m.waarde)} waarde` : ""}`;
    return `'${m.naam}' (${wanneer})`;
  }).join("; ");
  if (micro.length > 0) {
    const zonder = microWaardeTekst && roasZonderMicro != null && ecommerce ? ` Zonder die waarde was de ROAS over ${bereik12} ${formatRoas(roasZonderMicro)} in plaats van ${roas12 == null ? "onbekend" : formatRoas(roas12)}.` : "";
    const tekst = `Micro-acties (paginabezoek, winkelwagen, begin van de checkout) telden in de conversiekolom als conversie: ${microTekst(micro)}. Zo'n actie is gedrag, geen verkoop: hij drukt de CPA en stuurt de biedingen mee.${zonder}`;
    const klein = microNuKlein.length > 0
      ? ` ${microNuKlein.map((m) => `'${m.naam}'`).join(", ")} ${microNuKlein.length === 1 ? "staat" : "staan"} nog in de kolom en ${microNuKlein.length === 1 ? "telde" : "telden"} in ${maandNaam(eindMaandKort)} bijna niets (${microNuKlein.map((m) => eenDecimaal(microEind(m))).join(", ")}): zet ${microNuKlein.length === 1 ? "hem" : "ze"} op secundair voordat ${microNuKlein.length === 1 ? "hij meetelt" : "ze meetellen"}.`
      : "";
    const uit = micro.filter((m) => !m.nogInKolom);
    const naVenster = kolomUitMicro.length > 0
      ? ` ${breukNaVenster(kolomUitMicro, kolomUitMicro.length !== uit.length || uit.length !== micro.length)}`
      : uit.length > 0 ? ` ${uit.length === micro.length ? "Ze tellen" : `${uit.map((m) => `'${m.naam}'`).join(", ")} ${uit.length === 1 ? "telt" : "tellen"}`} inmiddels niet meer in de kolom; de maanden waarin ze telden, zijn niet te vergelijken met de maanden erna.` : "";
    const nietMeer = micro.some((m) => m.nogInKolom && microEind(m) <= 0) && microNuAlle.length === 0 && uit.length === 0 ? " Ze telden in de laatste maand niet meer." : "";
    if (microNu.length > 0) meetFouten.push(`${tekst} ${microNu.map((m) => `'${m.naam}'`).join(", ")} ${microNu.length === 1 ? "staat" : "staan"} nog in de kolom: zet ${microNu.length === 1 ? "hem" : "ze"} op secundair.${klein}${naVenster}`);
    else meetSignalen.push(`${tekst}${klein}${naVenster}${nietMeer}`);
  }
  if (kolomUitRest.length > 0) meetSignalen.push(breukNaVenster(kolomUitRest, true));
  const doelTekst = (d: CampagneDoelBreuk) => `${d.campagnes.slice(0, 4).map((c) => `${c.campagne} (${maandBereik(c.maanden[0], c.maanden[c.maanden.length - 1])}: ${eenDecimaal(c.conversies)} in de kolom van ${eenDecimaal(c.alle)} conversies)`).join(", ")}${d.campagnes.length > 4 ? ` (+${d.campagnes.length - 4} meer)` : ""}`;
  for (const st of stappen) {
    const alle = st.alleVoor != null && st.alleNa != null ? `; alle conversies van die actie, ook buiten de kolom: ${eenDecimaal(st.alleVoor)} naar ${eenDecimaal(st.alleNa)}` : "";
    // Volledig door de meting als alle conversies binnen 10% bleven (jury 17 december 2026, derde ronde).
    const volledig = st.alleVoor != null && st.alleNa != null && st.alleVoor > 0 && Math.abs(st.alleNa / st.alleVoor - 1) <= STAP_ALLE_VLAK;
    // Over de sprong zelf, niet over de trend van nu: "deels door de meting" staat alleen bij de CPA-trend (jury 18 december
    // 2026). Niet volledig: met de getallen, de kolom naast alle conversies van die actie, zodat de lezer ziet welk deel de
    // meting is en welk deel de vraag (review 18 december 2026: een woordwissel alleen zei niets nieuws).
    const kolomPct = st.voor > 0 ? st.na / st.voor - 1 : null;
    const allePct = st.alleVoor != null && st.alleNa != null && st.alleVoor > 0 ? st.alleNa / st.alleVoor - 1 : null;
    const mate = (tijd: "is" | "was") => volledig
      ? `die sprong ${tijd} volledig door de meting, niet door de vraag`
      : kolomPct != null && allePct != null
        ? `die sprong ${tijd} in de kolom ${procent(kolomPct)} en in alle conversies van die actie ${procent(allePct)}: het verschil daartussen ${tijd === "is" ? "komt" : "kwam"} door wat de kolom telt, de rest door de vraag`
        : `die sprong ${tijd} niet te scheiden in meting en vraag (alle conversies van die actie zijn niet bekend)`;
    const d = doelBijStap(st);
    if (d && d.hersteld) {
      // Hersteld (jury 18 december 2026): het patroon hield op vóór het eind van het venster en die campagnes tellen de actie
      // weer. Dan geen advies om iets terug te zetten, wel de grens voor vergelijkingen.
      meetSignalen.push(`'${st.naam}' telde rond ${maandNaam(st.maand)} van gemiddeld ${eenDecimaal(st.voor)} naar ${eenDecimaal(st.na)} per maand in de kolom (${procent(st.verandering)}, de twee maanden ervoor tegen de twee erna, ook per uitgegeven bedrag)${alle}. De oorzaak: van ${maandNaam(d.van)} t/m ${maandNaam(d.tot)} telde hij in ${d.campagnes.length} campagne(s) niet als conversie, terwijl hij daar wel doortelde en in andere campagnes gewoon meetelde: ${doelTekst(d)}. Dat waren conversiedoelen op campagneniveau (de campagne bepaalt zelf welke doelen tellen), niet een wissel in de kolom van het account: ${mate("was")}. Sinds ${maandNaam(d.hersteld)} telt hij in die campagnes weer mee: hersteld, geen actie nodig. Vergelijk geen maanden over ${maandNaam(d.van)} en ${maandNaam(d.hersteld)} heen.`);
    } else if (d) {
      meetSignalen.push(`'${st.naam}' telde rond ${maandNaam(st.maand)} van gemiddeld ${eenDecimaal(st.voor)} naar ${eenDecimaal(st.na)} per maand in de kolom (${procent(st.verandering)}, de twee maanden ervoor tegen de twee erna, ook per uitgegeven bedrag)${alle}. De oorzaak: vanaf ${maandNaam(d.van)} telt hij in ${d.campagnes.length} campagne(s) niet meer als conversie, terwijl hij daar wel doortelt en in andere campagnes gewoon meetelt: ${doelTekst(d)}. Dat zijn conversiedoelen op campagneniveau (de campagne bepaalt zelf welke doelen tellen), niet een wissel in de kolom van het account${st.oorzaak.length > 0 ? ` (in dezelfde maand wisselde ook ${st.oorzaak.map((x) => `'${x}'`).join(" en ")})` : ""}: ${mate("is")}. Controleer bij die campagnes onder Instellingen > Doelen of dat bewust is; zo niet, zet de campagne terug op de accountdoelen.`);
    } else {
      meetSignalen.push(`'${st.naam}' telde rond ${maandNaam(st.maand)} van gemiddeld ${eenDecimaal(st.voor)} naar ${eenDecimaal(st.na)} per maand (${procent(st.verandering)}, de twee maanden ervoor tegen de twee erna, ook per uitgegeven bedrag), in de maand waarin ${st.oorzaak.map((x) => `'${x}'`).join(" en ")} van de conversiekolom ${st.oorzaak.length === 1 ? "wisselde" : "wisselden"}${alle}: ${mate("is")}.`);
    }
  }
  // Doelbreuken zonder niveausprong in het account: apart, ze verklaren de telling van die campagnes.
  for (const d of doelen.filter((x) => !stappen.some((st) => doelBijStap(st) === x))) {
    if (d.hersteld) {
      meetSignalen.push(`'${d.naam}' telde van ${maandNaam(d.van)} t/m ${maandNaam(d.tot)} in ${d.campagnes.length} campagne(s) niet als conversie, terwijl hij daar wel doortelde en in andere campagnes gewoon meetelde: ${doelTekst(d)}. Dat waren conversiedoelen op campagneniveau; sinds ${maandNaam(d.hersteld)} telt hij daar weer mee: hersteld, geen actie nodig. De conversies en de CPA van die campagnes missen deze actie in die maanden.`);
      continue;
    }
    meetSignalen.push(`'${d.naam}' telt in ${d.campagnes.length} campagne(s) niet als conversie, terwijl hij daar wel doortelt en in andere campagnes gewoon meetelt: ${doelTekst(d)}. Dat zijn conversiedoelen op campagneniveau: de conversies en de CPA van die campagnes missen deze actie. Controleer bij die campagnes onder Instellingen > Doelen of dat bewust is.`);
  }
  // Een import die wegvalt terwijl een zusteractie zonder import stabiel blijft (jury 18 december 2026).
  for (const b of imports) {
    const voorM = maandBereik(plusMaanden(b.maand, -2), plusMaanden(b.maand, -1));
    const naM = maandBereik(b.maand, plusMaanden(b.maand, 1));
    // "Stabiel" alleen als het aantal EN het aantal per uitgegeven bedrag binnen 15% bleven (review 18 december 2026: "bleef
    // stabiel" stond naast -20% per uitgegeven bedrag).
    const zAantal = b.zuster.voor > 0 ? b.zuster.na / b.zuster.voor - 1 : null;
    const zStabiel = zAantal != null && Math.abs(zAantal) <= 0.15 && Math.abs(b.zuster.perBedrag) <= 0.15;
    const zTekst = zStabiel ? "bleef in die maanden stabiel" : zAantal != null && Math.abs(zAantal) <= 0.15 ? "bleef in die maanden stabiel in aantal" : "daalde in die maanden veel minder";
    // Per campagne (jury 19 december 2026): "niet op minder vraag" stond er op een som over het account, terwijl de GA4-actie in de
    // grootste campagnes ook flink daalde en daar de kosten zakten. "Haperende import" alleen als de import in de meeste
    // campagnes daalde en de zuster daar niet meedaalde; anders deels vraag en budget, deels mogelijk de import.
    const perCampagne = opties.campagneKosten && perActie ? importPerCampagne(b, perActie.rijen, opties.campagneKosten) : [];
    const hapert = importHapert(perCampagne);
    const campTekst = (x: (typeof perCampagne)[number]) => `${x.campagne}: ${eenDecimaal(x.importVoor)} naar ${eenDecimaal(x.importNa)}, '${b.zuster.naam}' ${eenDecimaal(x.zusterVoor)} naar ${eenDecimaal(x.zusterNa)}, kosten ${geld(x.kostenVoor)} naar ${geld(x.kostenNa)}`;
    const meeDalend = perCampagne.filter((x) => x.importDaalt && x.zusterDaaltMee);
    const conclusie = hapert === true
      ? `Per campagne daalde de import in ${perCampagne.filter((x) => x.importDaalt).length} van de ${perCampagne.length} campagnes, en '${b.zuster.naam}' daalde daar niet mee (${perCampagne.filter((x) => x.importDaalt && !x.zusterDaaltMee).slice(0, 2).map(campTekst).join("; ")}). Dat wijst op een haperende of gewijzigde import, niet op minder vraag: controleer de upload (de koppeling met het CRM of de belregistratie).`
      : hapert === false
        ? `Per campagne daalde '${b.zuster.naam}' ${meeDalend.length > 0 ? `in ${meeDalend.length} van de ${perCampagne.filter((x) => x.importDaalt).length} campagnes waar de import daalde mee` : "niet in de meeste campagnes waar de import daalde mee, maar de import daalde ook niet in de meeste campagnes"}${meeDalend.length > 0 ? ` (${meeDalend.slice(0, 3).map(campTekst).join("; ")})` : ""}. Dat is deels vraag en budget, deels mogelijk de import: controleer ook de upload (de koppeling met het CRM of de belregistratie).`
        : "Dat kan een haperende of gewijzigde import zijn: controleer de upload (de koppeling met het CRM of de belregistratie); per campagne is het niet na te gaan.";
    meetSignalen.push(`'${b.naam}' (offline import) ${b.na / b.voor <= 0.6 ? "halveerde ongeveer" : "zakte sterk"} rond ${maandNaam(b.maand)}: alle conversies (ook buiten de kolom) van ${eenDecimaal(b.voor)} in ${voorM} naar ${eenDecimaal(b.na)} in ${naM} (${procent(b.na / b.voor - 1)}; per uitgegeven bedrag ${procent(b.perBedrag)}), en ${eenDecimaal(b.laatste)} in ${maandNaam(eindMaandKort)}. '${b.zuster.naam}' (dezelfde soort, zonder import) ${zTekst} over het hele account: ${eenDecimaal(b.zuster.voor)} naar ${eenDecimaal(b.zuster.na)} (${zAantal != null ? `${procent(zAantal)}; ` : ""}${procent(b.zuster.perBedrag)} per uitgegeven bedrag). ${conclusie}`);
  }
  // Geen fout op zich, wel nodig om de cijfers te lezen: een notitie, geen bevinding.
  const notities: string[] = [];
  if (fracties) notities.push(fractieTekst ?? `Voorbehoud: sinds ${maandNaam(fracties.maand)} telt '${fracties.naam}' in delen van conversies (een ander attributiemodel), daarvoor in hele conversies.`);
  if (beginBreuken.length > 0) {
    notities.push(`Voorbehoud: ${beginBreuken.map((b) => `${b.tekst} (${procentTekst(b)})`).join("; ")}; trends en vergelijkingen lopen daarom zonder ${beginBreuken.length === 1 ? "die actie" : "die acties"}.`);
  }
  if ((soort === "gemengd" || soort === "lead") && mix12) {
    const aankoop = Math.round((mix12.telling.aankoop / mix12.totaalTelling) * 100);
    const kostPer = /^leads/.test(nietAankoop) ? "lead" : "conversie, niet per verkoop";
    // Rekent de kopregel de CPA al zonder micro-acties, dan zegt de notitie dat, niet "per conversie" (review 17 december
    // 2026: de kopregel gaf een CPA per aankoop en de slotzin "een kost per conversie, niet per verkoop").
    const cpaZin = cpaZonderMicro != null
      ? `de CPA bovenaan is daarom ${alleenAankoop ? "alleen over de aankopen" : "zonder de micro-acties"} gerekend`
      : `de CPA is een kost per ${kostPer}`;
    notities.push(`De conversiekolom telt over ${bereik12} voor ${100 - aankoop}% ${nietAankoop} en voor ${aankoop}% aankopen: een conversie is hier geen verkoop, en ${cpaZin}.`);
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

  // Het deel van alle conversies (all_conversions, ook buiten de kolom) dat de kolom telt, over de acties van de trend: zonder
  // breuk, zonder micro-acties, en die in het venster in de kolom telden. null als all_conversions ergens onbekend is.
  const kolomDeel = (a: readonly string[], b: readonly string[]) => {
    if (!pa) return null;
    const breukIds = new Set(breuken.map((x) => x.actieId));
    const microAlle = new Set(micro.map((m) => m.actieId));
    const reeksen = pa.reeksen.filter((r) => !breukIds.has(r.id) && !microAlle.has(r.id) && r.soort !== "micro" && r.telling12 > 0);
    const som = (ms: readonly string[]) => {
      let kolom = 0, alle = 0;
      for (const r of reeksen) for (const m of ms) {
        const t = r.perMaand.get(m);
        if (!t) continue;
        if (t.alle == null) return null;
        kolom += t.telling; alle += t.alle;
      }
      return { kolom, alle };
    };
    const x = som(a), y = som(b);
    if (!x || !y || !(x.alle > 0) || !(y.alle > 0)) return null;
    return { eerste: x.kolom / x.alle, laatste: y.kolom / y.alle, alleEerste: x.alle, alleLaatste: y.alle };
  };

  // 3. De CPA-trend: de laatste drie volle maanden tegen de eerste drie van het jaarvenster. Met een
  // meetbreuk alleen over de acties zonder breuk: anders vergelijkt hij maanden met en zonder een actie.
  if (venster12.length >= MEETCONTROLE_MIN_MAANDEN) {
    const eerste = venster12.slice(0, 3);
    const laatste = venster12.slice(-3);
    const se = som(eerste);
    const sl = som(laatste);
    // Zonder de acties met een breuk, en zonder micro-acties (jury 17 december 2026): die zijn geen conversie die iets kost.
    const metBreuk = pa && breuken.length > 0;
    const zonderMicroTrend = !!pa && micro.length > 0;
    const microIds = new Set(micro.filter((m) => !breuken.some((b) => b.actieId === m.actieId)).map((m) => m.actieId));
    const tel = (ms: readonly string[]) => {
      const basis = metBreuk ? tellingZonderBreuk(pa!, ms) : pa!.reeksen.reduce((s2, r) => s2 + ms.reduce((t, m) => t + (r.perMaand.get(m)?.telling ?? 0), 0), 0);
      return basis - pa!.reeksen.filter((r) => microIds.has(r.id)).reduce((s2, r) => s2 + ms.reduce((t, m) => t + (r.perMaand.get(m)?.telling ?? 0), 0), 0);
    };
    const eersteM = eerste.map((r) => r.month.slice(0, 10));
    const laatsteM = laatste.map((r) => r.month.slice(0, 10));
    const convE = zonderMicroTrend ? tel(eersteM) : metBreuk ? tellingZonderBreuk(pa!, eersteM) : se.conversies;
    const convL = zonderMicroTrend ? tel(laatsteM) : metBreuk ? tellingZonderBreuk(pa!, laatsteM) : sl.conversies;
    const cpaE = safeDiv(se.kosten, convE);
    const cpaL = safeDiv(sl.kosten, convL);
    cijfers.cpaEerste3 = cpaE;
    cijfers.cpaLaatste3 = cpaL;
    if (cpaE != null && cpaL != null && cpaL >= cpaE * CPA_STIJGING_FACTOR) {
      const zonderDelen = [
        ...(metBreuk ? [`${breuken.map((b) => `'${b.naam}'`).join(", ")}: meetbreuk`] : []),
        ...(zonderMicroTrend ? ["de micro-acties"] : []),
      ];
      const over = zonderDelen.length > 0 ? ` over dezelfde acties (zonder ${zonderDelen.join("; zonder ")})` : "";
      const kostPer = (soort === "gemengd" || soort === "lead") && /^leads/.test(nietAankoop) ? " (een kost per lead)" : "";
      // Nooit "geen meetfout" zonder toets (jury 17 december 2026): met een niveausprong noemt hij de actie. En "deels door de
      // meting" alleen als de kolom in de laatste maanden een KLEINER deel van alle conversies van dezelfde acties telde dan in
      // de eerste (jury 18 december 2026: de kolom telde in de laatste maanden juist meer, dus de meting dempte de stijging).
      const stapNamen = [...new Set(stappen.map((st) => `'${st.naam}'`))].join(", ");
      const deel = kolomDeel(eersteM, laatsteM);
      const pctTekst = (x: number) => `${Math.round(x * 100)}%`;
      // De richting van de CPA op alle conversies getoetst, niet aangenomen (review 18 december 2026).
      const importZin = imports.length > 0 ? `; de importbreuk van ${imports.map((b) => `'${b.naam}'`).join(", ")}, zie hierboven, kan daar een deel van verklaren` : "";
      const opAlleTekst = (van: number, naar: number) => {
        const r = naar / van - 1;
        const richting = r > KOLOM_DEEL_MARGE ? "steeg de CPA ook" : r < -KOLOM_DEEL_MARGE ? "daalde de CPA juist" : "bleef de CPA ongeveer gelijk";
        return `op alle conversies (ook buiten de kolom) ${richting}, van ${geld(van)} naar ${geld(naar)} (${procent(r)}${importZin})`;
      };
      const meting = deel
        ? deel.laatste < deel.eerste - KOLOM_DEEL_MARGE
          ? `deels door de meting: de kolom telde in ${maandBereik(laatste[0].month, laatste[2].month)} ${pctTekst(deel.laatste)} van alle conversies van dezelfde acties, tegen ${pctTekst(deel.eerste)} in ${maandBereik(eerste[0].month, eerste[2].month)}${stappen.length > 0 ? ` (${stapNamen} sprong mee door een wijziging in wat de kolom telt, zie hierboven)` : ""}`
          : `niet door wat de kolom telt: de kolom telde in ${maandBereik(laatste[0].month, laatste[2].month)} ${deel.laatste > deel.eerste + KOLOM_DEEL_MARGE ? "juist " : ""}${pctTekst(deel.laatste)} van alle conversies van dezelfde acties, tegen ${pctTekst(deel.eerste)} in ${maandBereik(eerste[0].month, eerste[2].month)}; ${opAlleTekst(se.kosten / deel.alleEerste, sl.kosten / deel.alleLaatste)}`
        : stappen.length > 0
          ? `deels door de meting (${stapNamen} sprong mee door een wijziging in wat de kolom telt, zie hierboven)`
          : "in de conversieacties is daarvoor geen meetbreuk gevonden";
      signalen.push(`De CPA${over}${kostPer} steeg van ${geld(cpaE)} (${maandBereik(eerste[0].month, eerste[2].month)}) naar ${geld(cpaL)} (${maandBereik(laatste[0].month, laatste[2].month)}), ${procent(cpaL / cpaE - 1)}: een signaal over het rendement; ${meting}. Zoek de oorzaak in biedingen, concurrentie en de mix van campagnes.`);
    }
  }

  // 4. Het rendement jaar op jaar (jury 17 december 2026: -30% en "Goed"). Alleen als vorig jaar vergelijkbaar is.
  if (ecommerce && roas12 != null && roasVJ != null && roasVJ > 0 && roas12 < roasVJ * ROAS_DALING_FACTOR) {
    // Ontleed per campagne (jury 19 december 2026: "Zoek de oorzaak in de mix" was huiswerk voor de klant), met de ketens van #40.
    const c12 = opties.campagnes12;
    const ontleed = c12 && c12.toen ? roasDalingOntleed(c12.nu, c12.toen, roasVJ, opties.ketens ?? [], geld, { bereikToen: maandBereik(beginVJ, eindVJ) }) : null;
    signalen.push(`De ROAS daalde jaar op jaar van ${formatRoas(roasVJ)} naar ${formatRoas(roas12)} (${procent(roas12 / roasVJ - 1)}; kosten ${procent(tVJ.kosten > 0 ? t12.kosten / tVJ.kosten - 1 : 0)}, waarde ${procent(tVJ.waarde > 0 ? t12.waarde / tVJ.waarde - 1 : 0)}): een signaal over het rendement. ${ontleed ? `${ontleed} Kijk daarnaast naar het aandeel merkverkeer en de biedingen.` : "Zoek de oorzaak in de mix van campagnes, het aandeel merkverkeer en de biedingen."}`);
  }

  // 5. De recente stand (jury 18 december 2026: de venstermaand stond nergens naast dezelfde maand vorig jaar, de lopende
  // maand nergens naast de seizoensnorm). Een vaste regel; een duidelijke daling is een signaal (hoogstens Voldoende).
  {
    const microVoorCpa = cpaZonderMicro != null && !!pa;
    const conversiesIn = (m: string, kolom: number): number | null => {
      if (!microVoorCpa) return kolom;
      if (pa!.dataVanaf > m) return null;
      return pa!.reeksen.filter((r) => r.soort !== "micro").reduce((s2, r) => s2 + (r.perMaand.get(m)?.telling ?? 0), 0);
    };
    const cijfersIn = (m: string): MaandCijfers | null => {
      const r = perMaand.get(m);
      return r ? { kosten: n(r.cost), waarde: n(r.conversions_value), conversies: conversiesIn(m, n(r.conversions)) } : null;
    };
    const vensterC = cijfersIn(eindMaandKort);
    // Het kantelpunt in de lopende maand (stilval.ts, jury 19 december 2026), alleen met dagen met waarde en dezelfde maand vorig jaar.
    const kantelTekst = (lopendTot: string): string | null => {
      const lo = opties.lopend;
      if (!lo || !lo.dagen || !lo.leverTot || !(lo.normDag && lo.normDag > 0)) return null;
      const k = kantelpunt(lo.dagen, lo.dagenVorigJaar ?? null, { maand: volgendeMaand, leverTot: lo.leverTot, tot: lopendTot, normDag: lo.normDag });
      return k ? kantelZin(k, geld, { stilSinds: lo.stilSinds ?? null, tot: lopendTot }) : null;
    };
    if (vensterC) {
      const vj = plusMaanden(eindMaandKort, -12);
      const vorige = plusMaanden(eindMaandKort, -1);
      const lopendeRij = vandaagMaand === volgendeMaand ? cijfersIn(volgendeMaand) : null;
      const lopendTot = opties.lopend?.tot ?? (opties.vandaag ? new Date(Date.parse(`${opties.vandaag.slice(0, 10)}T00:00:00Z`) - 86_400_000).toISOString().slice(0, 10) : null);
      const lopendDagen = lopendTot && lopendTot.slice(0, 7) === volgendeMaand.slice(0, 7) ? Number(lopendTot.slice(8, 10)) : 0;
      const lopendVJ = plusMaanden(volgendeMaand, -12);
      const nietVergelijkbaar = breuken.length > 0
        ? `meetbreuk in het venster: ${breuken.map((b) => `'${b.naam}'`).join(", ")}`
        : nietVergelijkbaarVJ.length > 0 ? `${nietVergelijkbaarVJ.map((x) => `'${x}'`).join(", ")} telt in maar één van de twee jaren` : null;
      const v = maandVergelijking({
        venster: { maand: eindMaandKort, c: vensterC },
        vorigJaar: cijfersIn(vj) ? { maand: vj, c: cijfersIn(vj)! } : null,
        vorigeMaand: cijfersIn(vorige) ? { maand: vorige, c: cijfersIn(vorige)! } : null,
        lopend: lopendeRij && lopendTot ? { maand: volgendeMaand, c: lopendeRij, tot: lopendTot, dagen: lopendDagen, stilSinds: opties.lopend?.stilSinds ?? null, leverDagen: opties.lopend?.leverDagen ?? null, leverTot: opties.lopend?.leverTot ?? null, kantel: kantelTekst(lopendTot) } : null,
        lopendVorigJaar: cijfersIn(lopendVJ) ? { maand: lopendVJ, c: cijfersIn(lopendVJ)! } : null,
        ecommerce,
        cpaLabel: microVoorCpa ? (alleenAankoop ? "per aankoop" : "per conversie zonder micro-acties") : (soort === "gemengd" || soort === "lead") && nietAankoop ? `per conversie (vooral ${nietAankoop})` : "per conversie",
        nietVergelijkbaar,
        waardeAchteraf: !!dominant && dominant.import && pa!.totaalWaarde12 > 0 && dominant.waarde12 / pa!.totaalWaarde12 >= 0.2,
        campagnesVenster: opties.campagnes?.venster ?? [],
        campagnesVorigJaar: opties.campagnes?.vorigJaar ?? [],
        ketens: opties.ketens ?? [],
      }, geld);
      if (v.daling || v.kantel) signalen.push(v.tekst);
      else notities.push(v.tekst);
    }
  }

  // De signalen over de meting staan vooraan, met "Meting:" ervoor.
  if (meetSignalen.length > 0) signalen.unshift(`Meting: ${meetSignalen.join(" ")}`);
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
    return { score: "Onvoldoende", comments: [...delen, ...notities].join(" "), confidence: "high", kopregel, bevindingen, cijfers, meetbreuken, accountSoort: soort, metingFout, microInKolom: micro, kolomUit, niveausprongen: stappen, campagneDoelen: doelen };
  }
  if (signalen.length > 0) {
    // Met een actie die uit de kolom ging of er later bij kwam: dat zeggen, anders leest "geen actie die stopt" naast het
    // voorbehoud over een actie die uit de kolom ging als tegenspraak (review 17 december 2026, punt 7).
    const wel = [
      beginBreuken.some((b) => b.uitKolom) ? "een actie die uit de conversiekolom ging" : null,
      beginBreuken.some((b) => !b.uitKolom) ? "een actie die er later bij kwam" : null,
    ].filter(Boolean).join(" en ");
    // Nooit "geen meetfout" (jury 17 december 2026): wat niet gevonden is, heet "niet gevonden".
    const meting = !pa || meetSignalen.length > 0 ? null
      : beginBreuken.length > 0 ? `Meting: geen conversieactie gevonden die stopt; wel ${wel} (zie het voorbehoud).` : "Meting: geen meetbreuk gevonden in de conversieacties.";
    return { score: "Voldoende", comments: [meting, rendementGoed, ...signalen, ...notities].filter(Boolean).join(" "), confidence: "medium", kopregel, bevindingen, cijfers, meetbreuken, accountSoort: soort, metingFout, microInKolom: micro, kolomUit, niveausprongen: stappen, campagneDoelen: doelen };
  }
  const goed = [
    ecommerce && roasW != null ? `ROAS over ${bereikW} ${formatRoas(roasW)}` : null,
    ecommerce && cijfers.waardePerConversie ? "waarde per conversie stabiel" : null,
    cijfers.cpaLaatste3 != null ? `CPA-trend binnen factor ${CPA_STIJGING_FACTOR}` : null,
    pa ? (beginBreuken.length > 0 ? "geen conversieactie gevonden die stopt" : "geen meetbreuk gevonden in de conversieacties") : null,
  ].filter(Boolean);
  // Zonder één getoetst onderdeel is er niets beoordeeld (review 11 december: "Geen meetafwijkingen: ." bij een account
  // zonder één conversie in twaalf maanden).
  if (goed.length === 0) {
    const reden = t12.conversies <= 0 && t12.waarde <= 0
      ? `Geen enkele conversie in ${bereik12} bij ${geld(t12.kosten)} kosten: er is geen meting om te toetsen. Controleer of de conversieacties bestaan en of de tag laadt.`
      : `Geen onderdeel van de meting was te toetsen over ${bereik12}.`;
    return { score: "Niet beoordeeld", comments: [reden, ...notities].join(" "), confidence: "low", kopregel, bevindingen, cijfers, meetbreuken, accountSoort: soort, metingFout, microInKolom: micro, kolomUit, niveausprongen: stappen, campagneDoelen: doelen };
  }
  return { score: "Goed", comments: [`Geen meetafwijkingen gevonden: ${goed.join(", ")}.`, ...notities].join(" "), confidence: "medium", kopregel, bevindingen, cijfers, meetbreuken, accountSoort: soort, metingFout, microInKolom: micro, kolomUit, niveausprongen: stappen, campagneDoelen: doelen };
}
