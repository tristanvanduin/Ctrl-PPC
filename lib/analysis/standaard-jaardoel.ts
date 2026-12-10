import type { ClientAnnualData, DoelHerkomst, DoelHerkomstPerMetric, GeenDoelReden } from "../types";
import { formatDeltaPercent } from "../forecast-format";
import { median } from "../util/stats";

// Het jaardoel zolang er geen doel is ingevoerd: het laatst VOLLEDIGE jaar plus groei.
//
// Waarom dit een eigen bestand is. Deze regel stond op twee plekken los uitgeschreven
// (app/api/google-ads/client-data/route.ts en lib/api/blended-historical.ts) en op een derde plek
// helemaal niet: `buildChannelForecast` voor Meta en LinkedIn viel terug op nul. Gevolg op het
// scherm: Google's beurs-sectie toonde per week een verwachting en een ratio, en dezelfde sectie
// op Meta en LinkedIn toonde alleen het gerealiseerde -- niet omdat die kanalen anders zijn, maar
// omdat één van de drie plekken de afspraak niet kende. "Ligt het aan mij of zijn deze niet
// uniform?" Nee, dat lag hier.
//
// De percentages zijn geen natuurwet en horen dat ook niet te lijken: het is een extrapolatie met
// een groeiaanname erin, geen afspraak met de klant. De schermen die hem gebruiken zeggen dat er
// ook bij ("vorig jaar +10%; er is nog geen doel ingevoerd"). Zodra er wél een doel staat --
// client_targets voor Meta/LinkedIn, de KPI-instellingen voor Google en blended
// (lib/kpi-target-merge.ts) -- wint dat doel en komt deze functie er niet meer aan te pas. Dan
// zeggen de schermen ook niet meer "geschat": zie jaardoelTekst onderaan.
//
// Spend groeit met vijf en niet met tien procent: het doel is meer conversies uit relatief minder
// budget, niet evenredig meer uitgeven.

export const GROEI_CONVERSIES = 1.10;
export const GROEI_OMZET = 1.10;
export const GROEI_SPEND = 1.05;

/** De som over een jaar aan maandrijen. */
export interface JaarTotaal {
  conversions: number;
  revenue: number;
  adSpend: number;
}

export function standaardJaardoel(vorigJaar: JaarTotaal | null): ClientAnnualData {
  return {
    conversions: Math.round((vorigJaar?.conversions ?? 0) * GROEI_CONVERSIES),
    revenue: Math.round((vorigJaar?.revenue ?? 0) * GROEI_OMZET),
    adSpend: Math.round((vorigJaar?.adSpend ?? 0) * GROEI_SPEND),
  };
}

// ── Wanneer de schatting mag ─────────────────────────────────────────────────
//
// WAAROM. Een klant waarvan de data in oktober 2025 begint, kreeg in 2026 "vorig jaar +10%" op drie
// maanden: een jaarbudget van een kwart jaar, dat in april "op" was, en een omzetdoel uit een omzetreeks
// die per maand van € 177 tot € 87.692 sprong bij gelijke kosten (verkeerd ingestelde conversieacties).
// Het scherm zei "Budget 121%, Op schema", "390% van het omzetdoel gerealiseerd" en "CPA boven het doel
// van € 178". Geen van die doelen was er: ze kwamen uit een jaar dat niet gemeten was.
//
// DE REGELS (besluit eigenaar, 10 december 2026), hier en nergens anders:
//
// A. Een geschat doel rust op VORIG JAAR (het lopende jaar min één) en alleen als dat jaar volledig
//    gemeten is: elk van de twaalf maanden heeft kosten > 0 in de reeks waar het doel voor geldt (één
//    kanaal, of alle kanalen samen opgeteld). Een maand zonder rij, of met alleen conversies, telt niet.
//    Anders: GEEN doel voor conversies, omzet en budget, met de herkomst "geen" en de eerste maand met
//    kosten. Ook een seizoenskanaal dat elk jaar maanden stilligt, valt hieronder: een groei op een
//    deeljaar is geen doel. (Op "Alle kanalen" telt de som, dus Google over heel vorig jaar draagt die.)
// B. Omzet en ROAS ook niet als de omzetmeting zelf niet te vertrouwen is: over vorig jaar en de
//    gerealiseerde maanden van dit jaar, in de maanden met wezenlijke kosten (minstens een kwart van de
//    mediaan), ligt de ROAS per maand meer dan een factor OMZET_ROAS_FACTOR_MAX uiteen, GEMETEN ZONDER
//    DE UITERSTE MAAND AAN ELKE KANT: de op één na hoogste tegen de op één na laagste. Twee of meer
//    maanden met kosten en 0 omzet zijn dus altijd onbetrouwbaar; één zo'n maand is een uitschieter.
//    Conversie- en CPA-doel blijven.
//
//    Waarom zonder de uitersten. Eerst stond hier de hoogste tegen de laagste maand, en dan hangt het
//    oordeel aan één maand: een gezond account met één piekmaand (oktober 2025, ROAS 22 naast 1,5 tot
//    12) viel er met factor 15 onder. Gemeten op ads_account_monthly (10 december 2026, alle echte
//    accounts met omzet, t/m november 2026, geanonimiseerd), op één na hoogste / op één na laagste:
//      - gezond: 1,9 / 2,1 / 2,3 / 2,5 / 2,6 / 3,2 / 4,1 / 6,4 (dat piekaccount) / 7,5 (vijf maanden);
//      - kapot: 77 (het account van de aanleiding, 0,03 tot 3,11) en zes accounts met twee tot zes
//        maanden kosten zonder omzet (oneindig).
//    Tussen 7,5 en 77 ligt niets; tien laat een seizoen met Black Friday (3 tot 5) ruim door en vangt
//    een meting die per maand een orde van grootte verspringt. Met de oude maatstaf (hoogste/laagste)
//    lagen de gezonde accounts op 2,2 tot 33 (twee boven tien), dus de bewering "1,7 tot 6,8" die hier eerst stond, klopte
//    niet. Onder OMZETTOETS_MIN_MAANDEN meetellende maanden geen oordeel: na het weglaten van de
//    uitersten moet er een reeks over zijn. (Regel A eist een vol vorig jaar, dus in de praktijk zijn het
//    er twaalf of meer.)
//
//    Waarom niet de spreiding uit lib/analysis/maandreeks.ts: die beoordeelt één focusmaand tegen de
//    twaalf ervoor (voor breuktaal in een analyse), niet of een reeks als basis voor een jaardoel kan dienen.
//
// Een doel uit Instellingen of client_targets wint altijd (jaardoelMetSchatting, mergeKpiTargets): deze
// regels gaan alleen over de schatting.

/** Eén maand van de reeks waar een doel op rust: "YYYY-MM" met de drie kerncijfers. */
export interface Reeksmaand {
  maand: string;
  conversions: number;
  revenue: number;
  adSpend: number;
}

/** Zie regel B. */
export const OMZET_ROAS_FACTOR_MAX = 10;
/** Een maand telt in regel B mee vanaf dit aandeel van de mediaan van de maandkosten. */
export const OMZETTOETS_MIN_KOSTENAANDEEL = 0.25;
/** Onder dit aantal meetellende maanden geen oordeel over de omzetmeting (en dus geen blokkade). */
export const OMZETTOETS_MIN_MAANDEN = 5;

/** De eerste maand met kosten > 0, "YYYY-MM"; null zonder enige. */
export function eersteMaandMetKosten(reeks: readonly Reeksmaand[]): string | null {
  let eerste: string | null = null;
  for (const m of reeks) if (m.adSpend > 0 && (eerste === null || m.maand < eerste)) eerste = m.maand.slice(0, 7);
  return eerste;
}

/** Regel A: heeft elk van de twaalf maanden van `jaar` kosten > 0 (opgeteld per maand)? */
export function jaarVolledigGemeten(reeks: readonly Reeksmaand[], jaar: number): boolean {
  const kosten = new Map<string, number>();
  for (const m of reeks) {
    const k = m.maand.slice(0, 7);
    if (Number(k.slice(0, 4)) !== jaar) continue;
    kosten.set(k, (kosten.get(k) ?? 0) + (Number.isFinite(m.adSpend) ? m.adSpend : 0));
  }
  for (let mm = 1; mm <= 12; mm++) {
    if (!((kosten.get(`${jaar}-${String(mm).padStart(2, "0")}`) ?? 0) > 0)) return false;
  }
  return true;
}

/**
 * Regel B: de laagste en hoogste ROAS per maand (de echte uitersten, voor de tekst) als de omzetmeting
 * te sterk wisselt, anders null (betrouwbaar, of niet te beoordelen: geen omzet, of te weinig maanden).
 * Het oordeel zelf rekent zonder de uiterste maand aan elke kant (zie regel B hierboven).
 */
export function omzetmetingOnbetrouwbaar(reeks: readonly Reeksmaand[]): { laagsteRoas: number; hoogsteRoas: number } | null {
  const perMaand = new Map<string, { kosten: number; omzet: number }>();
  for (const m of reeks) {
    const k = m.maand.slice(0, 7);
    const b = perMaand.get(k) ?? { kosten: 0, omzet: 0 };
    b.kosten += Number.isFinite(m.adSpend) ? m.adSpend : 0;
    b.omzet += Number.isFinite(m.revenue) ? m.revenue : 0;
    perMaand.set(k, b);
  }
  const maanden = [...perMaand.values()].filter((m) => m.kosten > 0);
  if (maanden.reduce((s, m) => s + m.omzet, 0) <= 0) return null;
  const mediaan = median(maanden.map((m) => m.kosten)) ?? 0;
  const tellen = maanden.filter((m) => m.kosten >= mediaan * OMZETTOETS_MIN_KOSTENAANDEEL);
  if (tellen.length < OMZETTOETS_MIN_MAANDEN) return null;
  const roas = tellen.map((m) => m.omzet / m.kosten).sort((a, b) => a - b);
  const laag = roas[1];
  const hoog = roas[roas.length - 2];
  const onbetrouwbaar = laag <= 0 || hoog / laag > OMZET_ROAS_FACTOR_MAX;
  return onbetrouwbaar ? { laagsteRoas: roas[0], hoogsteRoas: roas[roas.length - 1] } : null;
}

/** De schatting per metric: een getal, of null met de reden in `herkomst`. Nooit 0 als "geen". */
export interface Jaarschatting {
  conversions: number | null;
  revenue: number | null;
  adSpend: number | null;
  herkomst: Required<DoelHerkomstPerMetric>;
  /**
   * Waar de PROGNOSE mee rekent, ook waar er geen doel is: vorig jaar plus groei over de maanden die
   * er zijn (de regel van vóór regels A en B), of 0 zonder vorig jaar (dan neemt computeForecast het
   * nieuwste historische jaar). Geen doel: computeForecast schaalt er de seizoensvorm mee en haalt het
   * daarna weg (zonderDoelResultaat), zodat de prognose niet verandert en er geen doel, verwachting of
   * ratio op het scherm komt. Nooit tonen.
   */
  rekendoel: ClientAnnualData;
}

/**
 * Het geschatte jaardoel voor `huidigJaar` uit een reeks maanden (de hele historie die de bron heeft,
 * plus het lopende jaar), met regels A en B. Het lopende jaar telt in regel B mee t/m
 * `gerealiseerdTot` (1-12; de lopende maand is nog niet af).
 */
export function geschatJaardoel(reeks: readonly Reeksmaand[], huidigJaar: number, gerealiseerdTot = 12): Jaarschatting {
  const vorig = huidigJaar - 1;
  const vanVorig = reeks.filter((m) => Number(m.maand.slice(0, 4)) === vorig);
  const som = (k: "conversions" | "revenue" | "adSpend") => vanVorig.reduce((s, m) => s + (Number.isFinite(m[k]) ? m[k] : 0), 0);
  const doel = standaardJaardoel(vanVorig.length > 0 ? { conversions: som("conversions"), revenue: som("revenue"), adSpend: som("adSpend") } : null);
  if (!jaarVolledigGemeten(reeks, vorig)) {
    const geen: DoelHerkomst = { soort: "geen", reden: { soort: "vorig-jaar-onvolledig", jaar: vorig, vanaf: eersteMaandMetKosten(reeks) } };
    return { conversions: null, revenue: null, adSpend: null, herkomst: { conversions: geen, revenue: geen, adSpend: geen }, rekendoel: doel };
  }
  const venster = reeks.filter((m) => {
    const j = Number(m.maand.slice(0, 4));
    return j === vorig || (j === huidigJaar && Number(m.maand.slice(5, 7)) <= gerealiseerdTot);
  });
  const omzet = omzetmetingOnbetrouwbaar(venster);
  const standaard: DoelHerkomst = { soort: "standaard" };
  return {
    conversions: doel.conversions,
    revenue: omzet ? null : doel.revenue,
    adSpend: doel.adSpend,
    rekendoel: doel,
    herkomst: {
      conversions: standaard,
      revenue: omzet ? { soort: "geen", reden: { soort: "omzetmeting", ...omzet } } : standaard,
      adSpend: standaard,
    },
  };
}

/** De kanalen van Alle kanalen (lib/api/blended-historical.ts, BlendedKanaalReeks). */
export type BlendKanaal = "google" | "meta" | "linkedin" | "microsoft";

/**
 * Regel A PER KANAAL, voor Alle kanalen (review historie, punt 2, 10 december 2026). Regel A telt de kosten van de
 * kanalen per maand op. Sinds Google 24 maanden terug bewaart (lib/sync/wekelijkse-laag.ts, planHistorie) en Meta,
 * LinkedIn en Microsoft 13 maanden, was vorig jaar voor een klant met meer kanalen "volledig" op Google alleen: januari
 * tot oktober Google, daarna alle kanalen, keer 1,10. Dat doel lag te laag en de pacing van dit jaar (alle kanalen)
 * structureel erboven.
 *
 * De regel: een kanaal waarvan de reeks (de eerste maand met kosten) MIDDEN in vorig jaar begint, maakt vorig jaar
 * onvolledig gemeten, ook als de som elke maand kosten heeft. Of dat kanaal toen echt begon of alleen niet verder terug
 * is opgehaald, is uit de data niet te zien; beide zijn een ander jaar dan het lopende. Een kanaal dat in januari van
 * vorig jaar of eerder begint, telt gewoon. Een kanaal dat pas DIT jaar begint, valt hier buiten: dat is de open
 * beslissing over een andere kanaalmix in de kop van blended-historical.ts, en die blijft staan. Het eerste kanaal (in
 * de gegeven volgorde) dat zo begint, met zijn eerste maand; null als er geen is. Puur.
 */
export function kanaalBegintInVorigJaar(
  kanalen: readonly { kanaal: BlendKanaal; reeks: readonly Reeksmaand[] }[],
  huidigJaar: number,
): { kanaal: BlendKanaal; vanaf: string } | null {
  const vorig = String(huidigJaar - 1);
  for (const k of kanalen) {
    const eerste = eersteMaandMetKosten(k.reeks);
    if (eerste && eerste.slice(0, 4) === vorig && eerste.slice(5, 7) !== "01") return { kanaal: k.kanaal, vanaf: eerste };
  }
  return null;
}

/**
 * Een schatting (schattingUitJaren) zonder doel als een kanaal vorig jaar midden in het jaar begint
 * (kanaalBegintInVorigJaar). Het rekendoel blijft (de prognose rekent ermee en haalt het doel daarna weg, zoals bij
 * regel A); alleen de herkomst wordt "geen" met het kanaal erbij.
 */
export function metKanaalregel(
  s: { targetCurrentYear: ClientAnnualData; doelHerkomst: Required<DoelHerkomstPerMetric> },
  kanalen: readonly { kanaal: BlendKanaal; reeks: readonly Reeksmaand[] }[],
  huidigJaar: number,
): { targetCurrentYear: ClientAnnualData; doelHerkomst: Required<DoelHerkomstPerMetric> } {
  const deels = kanaalBegintInVorigJaar(kanalen, huidigJaar);
  if (!deels) return s;
  const geen: DoelHerkomst = { soort: "geen", reden: { soort: "vorig-jaar-onvolledig", jaar: huidigJaar - 1, vanaf: deels.vanaf, kanaal: deels.kanaal } };
  return { targetCurrentYear: s.targetCurrentYear, doelHerkomst: { conversions: geen, revenue: geen, adSpend: geen } };
}

/**
 * De schatting zoals computeForecast hem leest: het rekendoel als targetCurrentYear, met de herkomst
 * ernaast. Waar die "geen" zegt, rekent de prognose met het getal en haalt computeForecast het doel
 * daarna weg (zonderDoelResultaat): geen doel, geen verwachting, geen ratio, dezelfde prognose.
 */
export function alsRekendoel(s: Jaarschatting): { targetCurrentYear: ClientAnnualData; doelHerkomst: Required<DoelHerkomstPerMetric> } {
  return { targetCurrentYear: s.rekendoel, doelHerkomst: s.herkomst };
}

/** Een maandrij zoals de routes hem per jaar hebben (maand 1-12). */
interface JaarRij { month: number; conversions: number; revenue: number; adSpend: number }

/**
 * De schatting voor de routes die hun historie per jaar hebben (de Google-route, de blended historie,
 * de demo): de historische jaren plus het lopende jaar t/m `gerealiseerdTot`, als rekendoel met herkomst.
 */
export function schattingUitJaren(
  historie: readonly { year: number; monthly: readonly JaarRij[] }[],
  huidigJaar: number,
  huidig: readonly JaarRij[],
  gerealiseerdTot: number,
): { targetCurrentYear: ClientAnnualData; doelHerkomst: Required<DoelHerkomstPerMetric> } {
  const rij = (jaar: number, m: JaarRij): Reeksmaand => ({
    maand: `${jaar}-${String(m.month).padStart(2, "0")}`, conversions: m.conversions, revenue: m.revenue, adSpend: m.adSpend,
  });
  const reeks = [
    ...historie.flatMap((j) => j.monthly.map((m) => rij(j.year, m))),
    ...huidig.filter((m) => m.month <= gerealiseerdTot).map((m) => rij(huidigJaar, m)),
  ];
  return alsRekendoel(geschatJaardoel(reeks, huidigJaar, gerealiseerdTot));
}

/** Heeft deze metric bewust GEEN doel (herkomst "geen")? */
export function zonderDoel(h: DoelHerkomst | undefined): h is Extract<DoelHerkomst, { soort: "geen" }> {
  return h?.soort === "geen";
}

const MAANDNAAM = ["januari", "februari", "maart", "april", "mei", "juni", "juli", "augustus", "september", "oktober", "november", "december"];

/** "oktober 2025" uit "2025-10". */
export function maandJaarTekst(maand: string): string {
  const m = Number(maand.slice(5, 7));
  return m >= 1 && m <= 12 ? `${MAANDNAAM[m - 1]} ${maand.slice(0, 4)}` : maand;
}

/** De herkomst kort, voor tussen haakjes: "geen: vorig jaar onvolledig (data vanaf oktober 2025)". */
export function geenDoelHerkomst(reden: GeenDoelReden): string {
  if (reden.soort === "omzetmeting") {
    const r = (v: number) => v.toLocaleString("nl-NL", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
    return `geen: omzetmeting onbetrouwbaar (ROAS per maand ${r(reden.laagsteRoas)} tot ${r(reden.hoogsteRoas)})`;
  }
  return reden.vanaf
    ? `geen: vorig jaar onvolledig (data vanaf ${maandJaarTekst(reden.vanaf)})`
    : "geen: vorig jaar niet gemeten";
}

const KANAALNAAM: Record<BlendKanaal, string> = { google: "Google Ads", meta: "Meta", linkedin: "LinkedIn", microsoft: "Microsoft Ads" };

/**
 * De ene zin die een scherm zet waar anders een oordeel tegen het doel stond. Kort, en zonder het
 * getal: er is geen getal.
 */
export function geenDoelZin(reden: GeenDoelReden): string {
  if (reden.soort === "omzetmeting") {
    return "Geen omzetdoel: de omzetmeting wisselt te sterk per maand. Controleer de conversiewaarde.";
  }
  if (reden.kanaal) {
    return `Geen jaardoel: vorig jaar is niet voor elk kanaal volledig gemeten (${KANAALNAAM[reden.kanaal]} vanaf ${reden.vanaf ? maandJaarTekst(reden.vanaf) : "later"}). Voer een doel in bij Instellingen.`;
  }
  return "Geen jaardoel: vorig jaar is niet volledig gemeten. Voer een doel in bij Instellingen.";
}

/** De reden van de eerste metric zonder doel, in de volgorde conversies, omzet, budget; null als alles een doel heeft. */
export function eersteGeenDoel(h: DoelHerkomstPerMetric | undefined, metrics: readonly ("conversions" | "revenue" | "adSpend")[] = ["conversions", "revenue", "adSpend"]): GeenDoelReden | null {
  for (const m of metrics) {
    const x = h?.[m];
    if (zonderDoel(x)) return x.reden;
  }
  return null;
}

/**
 * Het ingevoerde doel per metric waar het er is (client_targets van een kanaal), anders de schatting
 * met regels A en B, met de herkomst per metric. Het ingevoerde doel wint altijd.
 */
export function jaardoelMetSchatting(
  ingevoerd: Partial<ClientAnnualData>,
  schatting: Jaarschatting,
): { targetCurrentYear: ClientAnnualData; doelHerkomst: Required<DoelHerkomstPerMetric> } {
  const een = (k: "conversions" | "revenue" | "adSpend"): [number, DoelHerkomst] => {
    const v = ingevoerd[k];
    if (v !== undefined && v > 0) return [v, { soort: "absoluut" }];
    return [schatting.rekendoel[k], schatting.herkomst[k]];
  };
  const [c, hc] = een("conversions");
  const [r, hr] = een("revenue");
  const [a, ha] = een("adSpend");
  return { targetCurrentYear: { conversions: c, revenue: r, adSpend: a }, doelHerkomst: { conversions: hc, revenue: hr, adSpend: ha } };
}

/** Wat een scherm over het jaardoel zegt, opgesplitst zodat elke zin hem op zijn eigen plek kan zetten. */
export interface JaardoelTekst {
  /** Of het doel in Instellingen is ingevoerd (vast of als groei). False: de schatting. */
  ingevoerd: boolean;
  /** "jaardoel" of "geschat jaardoel"; met lidwoord "het jaardoel" of "het geschatte jaardoel". */
  naam: string;
  /** Wat tussen haakjes achter de naam hoort, zonder haakjes. Null bij een vast doel. */
  toelichting: string | null;
}

/**
 * De naam van het jaardoel met zijn herkomst, voor de health score, de pacing, de grafiek en het
 * rapport. Die zeiden altijd "geschat jaardoel (vorig jaar +10%; er is nog geen doel ingevoerd)", ook
 * naast een doel uit Instellingen: de data droeg alleen het getal. Nu draagt hij de herkomst mee
 * (ClientHistoricalData.doelHerkomst, gezet door mergeKpiTargets), en zegt elk scherm wat waar is:
 *
 * - een vast doel: "jaardoel", zonder toelichting;
 * - een ingevoerde groei: "jaardoel (vorig jaar +15%)", met het teken, ook bij krimp;
 * - niets ingevoerd, of onbekend: de schatting zoals altijd. `lang` voegt "er is nog geen doel
 *   ingevoerd" toe, voor de zinnen die dat al zeiden (zie nogGeenDoelIngevoerd: staat het ANDERE
 *   doel wel in Instellingen, geef dan `ander` mee, en dan noemt de zin het ontbrekende doel).
 *
 * Onbekend (undefined) geldt als de schatting (een oudere route of een fixture zonder herkomst).
 * "geen" (geschatJaardoel: geen schatting mogelijk) geeft de naam met de reden als toelichting; een
 * scherm zonder doel toont liever geenDoelZin dan een naam zonder getal.
 */
export function jaardoelTekst(
  herkomst: DoelHerkomst | undefined,
  { lidwoord = false, lang = false, metric = "conversions", ander }: {
    lidwoord?: boolean; lang?: boolean; metric?: "conversions" | "revenue";
    /** De herkomst van het doel van de ANDERE metric (omzet naast conversies, en omgekeerd). */
    ander?: DoelHerkomst;
  } = {},
): JaardoelTekst {
  if (herkomst?.soort === "absoluut") {
    return { ingevoerd: true, naam: lidwoord ? "het jaardoel" : "jaardoel", toelichting: null };
  }
  if (herkomst?.soort === "geen") {
    // Er is geen doel; wie toch een naam vraagt, krijgt die met de reden erbij.
    return { ingevoerd: false, naam: lidwoord ? "het jaardoel" : "jaardoel", toelichting: geenDoelHerkomst(herkomst.reden) };
  }
  if (herkomst?.soort === "groei") {
    // Dezelfde notatie als de regel onder het groeiveld in Instellingen (groeiRegel, lib/kpi-kaart.ts).
    const pct = formatDeltaPercent(herkomst.groeiPct, Number.isInteger(herkomst.groeiPct) ? 0 : 1);
    return { ingevoerd: true, naam: lidwoord ? "het jaardoel" : "jaardoel", toelichting: `vorig jaar ${pct}` };
  }
  // De standaardgroei van de metric waar het scherm tegen afrekent (nu beide 10%).
  const groei = metric === "revenue" ? GROEI_OMZET : GROEI_CONVERSIES;
  const standaard = `vorig jaar +${Math.round((groei - 1) * 100)}%`;
  return {
    ingevoerd: false,
    naam: lidwoord ? "het geschatte jaardoel" : "geschat jaardoel",
    toelichting: lang ? `${standaard}; ${nogGeenDoelIngevoerd(metric, ander)}` : standaard,
  };
}

/**
 * "er is nog geen doel ingevoerd", of, als het doel van de andere metric WEL in Instellingen staat,
 * "er is nog geen conversiedoel ingevoerd" (of omzetdoel). Met alleen een omzetdoel zeiden de grafiek,
 * het rapport en de health score "er is nog geen doel ingevoerd" terwijl dat omzetdoel er stond: ze
 * rekenen op het conversiedoel, en alleen dat ontbreekt. Zonder ander doel blijft het woord voor
 * woord de oude zin.
 */
export function nogGeenDoelIngevoerd(metric: "conversions" | "revenue", ander: DoelHerkomst | undefined): string {
  const anderIngevoerd = ander !== undefined && ander.soort !== "standaard" && ander.soort !== "geen";
  return `er is nog geen ${anderIngevoerd ? (metric === "revenue" ? "omzetdoel" : "conversiedoel") : "doel"} ingevoerd`;
}

/** De naam met de toelichting tussen haakjes erachter: "jaardoel (vorig jaar +15%)". */
export function metToelichting(t: JaardoelTekst): string {
  return t.toelichting ? `${t.naam} (${t.toelichting})` : t.naam;
}
