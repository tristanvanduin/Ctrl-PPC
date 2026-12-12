// Het klantrapport volgt de indeling (dashboard-indelingen fase 6, besluit eigenaar 7 december 2026).
//
// ── HET IDEE ────────────────────────────────────────────────────────────────
//
// Eén catalogus (lib/indeling/catalogus.ts), en de PDF als afgeleide. Het rapport is een SNAPSHOT:
// POST /api/client-reports schrijft de secties (met modeltekst) in client_reports.sections, en
// GET /api/client-reports/pdf tekent ze. Fase 6 verandert de GENERATIE niet (geen prompt, geen data,
// geen modelkosten); de indeling werkt bij het TEKENEN. Elke rapportsectie hoort bij een
// catalogusblok (PDF_TAK), en de PDF tekent de secties in de volgorde en selectie van de geldende
// indeling: zonder wat niet voor de klant is, zonder blokken zonder data, in de kanaaltaal.
// De geldende indeling leest lib/client-reports/rapport-indeling.ts zonder sessie, met dezelfde
// lezer en keten als het dashboard (lib/indeling/indeling-server.ts, kiesIndeling).
//
// Een "tak" is een groep pagina's die het rapport al kon tekenen:
//
//   samenvatting  SummaryPage                                kerncijfers
//   maandverloop  een MetricPage per toonbare metriekpagina    maandtrend
//   verdeling     één MetricPage: kosten en conversies per     verdeling
//                 kanaal, uit de kanaaltegels van het rapport
//   kanalen       per kanaal: scheiding, samenvatting, pagina's  kanaalkaarten, kanaaltotalen
//   landen        per land: hetzelfde                          geo
//   acties        Acties & planning (geen catalogusblok)
//
// ── DE STANDAARD IS GELIJK AAN NU ───────────────────────────────────────────
//
// De productstandaard (en elke indeling "Standaard" zonder eigen blokken) tekent de oude volgorde
// van Doc: samenvatting, maandverloop, acties, kanalen, landen (STANDAARD_TAKKEN), ongefilterd, zoals
// isStandaardOpmaak op het dashboard. Dat bewijst lib/client-reports/__rapport_pdf_golden_test.ts:
// de tekst per pagina en een vingerafdruk van de elementboom per pagina, gemaakt met de OUDE renderer
// (508fa55). Byte voor byte gelijk geldt voor bron "product" (taal altijd omzet); een keuze of
// bureaustandaard "Standaard" volgt de kanaaltaal van het dashboard (een klant zonder omzet krijgt dan
// conversies en mist de omzetpagina's), met dezelfde paginavolgorde.
//
// ── AFWIJKINGEN VAN DE SPECIFICATIE, NA DE KRITIEK (7 december 2026) ────────
//
// 1. Niet voor klant is een TAK-regel. Staat een blok op "niet voor klant", dan komt geen enkele
//    pagina van zijn tak in de PDF, ook niet via een ander blok met dezelfde tak (kanaaltotalen uit,
//    kanaalkaarten aan: geen kanaalpagina's, want die pagina's ZIJN de totalen per kanaal). En dat
//    geldt in elk pad: na de licentieterugval en in het standaardpad (verborgenTakken). Is de tak
//    kanalen verborgen, dan ook de verdeling (AFGELEIDE_TAK): die pagina zet dezelfde kosten en
//    conversies per kanaal, uit dezelfde kanaaltegels, terug in de PDF. Andersom niet: een verborgen
//    verdeling (een grafiek) verbergt de kanaalpagina's niet.
// 2. De terugval op de samenvatting (blijft er niets over) geldt alleen als kerncijfers niet zelf op
//    "niet voor klant" staat. kijker.ts valt op het dashboard wel terug op de kerncijfers, omdat een
//    lege lijst daar leest als "het sjabloon volgen"; in de PDF is een lege lijst gewoon omslag plus
//    acties, en eis 3 zegt NOOIT.
// 3. De licentie (eis 6: de volgorde uit een EIGEN indeling alleen voor Growth+). Een sjabloon kiezen
//    kan elk pakket (GEEN_EIGEN_INDELING_TEKST), dus een indeling ZONDER eigen blokken (keuze of
//    bureaustandaard) geldt voor iedereen, zoals het dashboard hem toont. Een indeling MET eigen
//    blokken zonder Growth+ (magEigenIndeling; een onbekende of onleesbare licentie telt als basis)
//    wordt ingeperkt tot de lijst van zijn sjabloon (spec 2.2 stap 3; bij "standaard" dus de
//    standaardvolgorde), MIN de takken van blokken die de opgeslagen indeling op "niet voor klant"
//    zette (een bureau dat terugging van Growth naar Basis lekt zo niets).
// 4. Verdeling heeft een PDF-tak: de kosten en conversies per kanaal staan al in de kanaaltegels van het
//    rapport, en MetricPage tekent ze als staafgrafiek met een vaste, door code gemaakte tekst. Zonder
//    kosten (alles 0) geen pagina: een staafgrafiek van nullen is geen data.
// 4b. De kopblokken (AlleenKopBlokId: kerncijfers, kanaalkaarten) staan op het dashboard altijd in de
//    kop, waar ze ook in de lijst staan. In de PDF ook: eerst de samenvatting, dan de kanaalpagina's
//    (KOP_VOLGORDE), daarna de rasterblokken in hun lijstvolgorde. Anders begon een Standaard met eigen
//    blokken (STANDAARD_PER_WEERGAVE.nieuw begint met kanaalkaarten) met alle kanaalpagina's vóór de
//    samenvatting. Kanaaltotalen is een rasterblok: zonder kanaalkaarten staan de kanaalpagina's op
//    zijn plek in de lijst.
// 5. maandRijen (de heeftData van maandtrend, verdeling en pacing) = er is minstens één toonbare
//    metriekpagina, dezelfde regel als de inhoud van de tak. Zo verliest een rapport met tekst maar
//    zonder grafiekdata zijn metriekpagina's niet onder een eigen indeling terwijl de standaard ze toont.
// 6. heeftOmzet: omzet in DIT rapport, of omzet in een maand van blended_account_monthly (alle maanden,
//    zoals het dashboard alle geladen maanden telt; rapport-indeling.ts). Een getoond omzetcijfer wordt
//    nooit verborgen. Verschil met het dashboard: dat leest ook de Google-maandrijen apart, die hier in
//    blended zitten.
// 7. kanalen in de BlokContext: één per kanaalsectie (een onbekende sleutel telt als plaatshouder
//    "google"), anders ["google"] als het rapport kerncijfers of secties heeft. Alleen het AANTAL telt
//    voor de blokken met een PDF-tak; welk kanaal het is raakt alleen geo, en de landentak bestaat
//    alleen uit Google-landen.
//
// ── BRANDING ────────────────────────────────────────────────────────────────
//
// Besluit eigenaar, 7 december 2026: "Bureau logo is white label, dit moet gekocht worden." Zonder
// white label het rapport van altijd: het merklogo en het klantlogo, gelijk aan de golden
// (__rapport_pdf_golden_test.ts). Met white label en een geldig logo vervangt het bureaulogo het merklogo
// op elke plek (omslag, voet, scheiding) en laat de omslag de standaardfoto weg (daarop staat het logo van
// een ander bureau). Wie dat krijgt en waarom, staat in rapport-merk.ts; hier alleen de invoer
// bureauLogoUrl van pdfPropsUitRapport. Merktekst staat er niet in de PDF (rapport-merk.ts, MERKTEKENS).
// Een eerste versie in fase 6 zette elk white-label-logo erin; dat veranderde het demorapport (het logo
// van het demobureau is een placeholder van 1x1) en koos bij twee bureaus het kleinste id. De nieuwe
// regel weigert allebei.
//
// ── WEERGAVE, GEEN DATAGRENS ────────────────────────────────────────────────
//
// De PDF laat niet-voor-klant-blokken weg; de rapportdata zelf blijft met client:read leesbaar (de
// in-app weergave Planning & rapportage > Rapportages toont het volledige rapport, ook aan een viewer,
// en de routes geven het). Zelfde besluit als lib/indeling/kijker.ts: "een route dicht, de data niet".
// Open vraag aan de eigenaar: de in-app weergave voor een viewer filteren met dezelfde opbouw.
//
// ── WAT DE KANAALTAAL DOET ──────────────────────────────────────────────────
//
// Alleen vaste, door code gemaakte tekst: de tegels (tegelsInTaal, zoals het dashboard), de labels,
// grafieklabels en bulletprefixen, en de omzetpagina's vallen weg. Modeltekst (koppen, uitleg,
// samenvatting, acties) blijft staan: tekstvervanging daarin is onbetrouwbaar, en een taalbewuste
// prompt is een generatiewijziging met een evaluatie.

import { BLOK_CATALOGUS, type AlleenKopBlokId, type BlokContext, type BlokId } from "@/lib/indeling/catalogus";
import { instellingenVanIndeling, isStandaardOpmaak, kiesIndeling, voorKlantVan, type BlokInstelling, type DashboardIndeling, type IndelingBron } from "@/lib/indeling/sjablonen";
import { WAARDE_LABEL, conversieWoorden, kiesKanaaltaal, tegelsInTaal, type Kanaaltaal } from "@/lib/indeling/kanaaltaal";
import { heeftLeadSignaal, stelSjabloonVoor, type VoorstelInvoer } from "@/lib/benchmark/sjabloon-voorstel";
import { magEigenIndeling } from "@/lib/chat/toegang";
import { ALLE_KANALEN, type Kanaal } from "@/lib/kanalen/beschikbaar";
import { formatCurrency, formatNumber, formatPercent } from "@/lib/forecast-format";
import { safeDiv } from "@/lib/util/math";
import { normaliseerValuta } from "@/lib/format/bedrag";

// ── Typen van het rapport (verhuisd uit pdf-renderer.ts, ongewijzigd van vorm) ──

export interface MP { month: string; value: number }
export interface KpiCard {
  label: string; current: number; previous: number; changePct: number; yoyChangePct: number | null; format: "number" | "currency" | "percent" | "decimal";
  /** De valuta van een bedrag (format "currency"); zet de renderer uit ReportPdfProps.valuta. */
  valuta?: string | null;
}
export interface MetricSection { id: string; label: string; heading: string; body: string; bullets: string[]; chartData: MP[]; chartData2?: MP[]; chartLabel: string; chartLabel2?: string; chartType: "bar" | "line"; chartType2?: "bar" | "line" }
export interface CountrySection {
  countryCode: string;
  countryName: string;
  kpiCards: KpiCard[];
  metricSections: MetricSection[];
}
// 23 augustus 2026: kanaal-equivalent van CountrySection, zie de toelichting in
// app/api/client-reports/route.ts. Zelfde vorm, dus CountryDividerPage/CountrySummaryPage/
// MetricPage werken ongewijzigd -- die functies tonen alleen de meegegeven naam/cijfers,
// en weten niet of dat een land of een kanaal is.
export interface ChannelSection {
  channelKey: string;
  channelLabel: string;
  kpiCards: KpiCard[];
  metricSections: MetricSection[];
}

export interface ReportPdfProps {
  clientName: string; title: string; reportMonth: string; reportYear: number;
  generatedAt: string; kpiCards: KpiCard[]; metricSections: MetricSection[];
  actionSection: { heading: string; body: string }; planningSection: { heading: string; body: string };
  summaryHeadline?: string; summarySubtitle?: string;
  countrySections?: CountrySection[];
  channelSections?: ChannelSection[];
  brandLogoUrl?: string; clientLogoUrl?: string; coverImageUrl?: string; closingImageUrl?: string;
  /** White label (rapport-merk.ts): geen standaard omslagfoto, het blauwe vlak. Alleen gezet met een bureaulogo. */
  zonderStandaardOmslagfoto?: boolean;
  /** Fase 6: welke takken in welke taal. Ontbreekt het, dan STANDAARD_OPBOUW (het rapport van altijd). */
  opbouw?: RapportOpbouw;
  /**
   * De valuta van de klant (lib/tenancy/klant-valuta.ts). Weggelaten: euro, zoals elk rapport tot
   * 8 december 2026 gemaakt is (ook de opgeslagen rapporten zonder dit veld). null: onbekend, dan
   * bedragen zonder valutateken. Elke andere: dat teken, ook in de tekst van het model.
   */
  valuta?: string | null;
}

/** Wat de opbouw van het rapport leest: alleen de secties, geen tekst van de omslag. */
export type RapportInhoud = Pick<ReportPdfProps, "kpiCards" | "metricSections" | "channelSections" | "countrySections">;

// ── De takken ──

export type RapportTak = "samenvatting" | "maandverloop" | "verdeling" | "acties" | "kanalen" | "landen";

export interface RapportOpbouw { takken: readonly RapportTak[]; taal: Kanaaltaal }

/** De volgorde van de oude Doc. */
export const STANDAARD_TAKKEN: readonly RapportTak[] = ["samenvatting", "maandverloop", "acties", "kanalen", "landen"];
export const STANDAARD_OPBOUW: RapportOpbouw = { takken: STANDAARD_TAKKEN, taal: "omzet" };

/** Welke tak een blok in de PDF tekent. Samen met GEEN_PDF_REDEN precies alle BLOK_IDS. */
export const PDF_TAK: Readonly<Partial<Record<BlokId, Exclude<RapportTak, "acties">>>> = {
  kerncijfers: "samenvatting",
  kanaalkaarten: "kanalen",
  // De kanaalpagina's ZIJN de totalen per kanaal. Een aparte tabel met een eigen totaalrij zou een
  // tweede totaal naast de samenvatting zetten, uit een andere bron, en dat leest als een fout.
  kanaaltotalen: "kanalen",
  maandtrend: "maandverloop",
  verdeling: "verdeling",
  geo: "landen",
};

const INTERN = "Intern blok (standaard niet voor klant): hoort nooit in het klantrapport, ook niet als de indeling het voor de klant zet.";
const GENERATIE = "dat vraagt een wijziging van de rapportgeneratie (opslag plus een evaluatie), geen fase 6.";

/** Waarom een blok geen PDF-weergave heeft. Een blok staat in precies één van beide lijsten. */
export const GEEN_PDF_REDEN: Readonly<Partial<Record<BlokId, string>>> = {
  doel: `Het rapport slaat geen jaardoel en geen prognose op; ${GENERATIE}`,
  pacing: "Pacing gaat over de lopende maand; het rapport gaat over een afgesloten maand.",
  jaarprognose: `Het rapport slaat geen jaarprognose op; ${GENERATIE}`,
  campagnes: `Het rapport slaat geen campagnetabel op; ${GENERATIE}`,
  beursweken: `Het rapport slaat geen beursweken op; ${GENERATIE}`,
  creatives: `Het rapport slaat geen advertenties op; ${GENERATIE}`,
  weglekken: INTERN,
  gezondheid: INTERN,
  watnu: INTERN,
  logboek: INTERN,
};

/** Waarom een tak zonder inhoud wegvalt. */
const TAK_LEEG: Readonly<Record<Exclude<RapportTak, "acties">, string>> = {
  samenvatting: "Het rapport heeft geen kerncijfers.",
  maandverloop: "Het rapport heeft geen metriekpagina's.",
  verdeling: "Het rapport heeft geen kosten per kanaal voor minstens twee kanalen, of alle kosten zijn 0.",
  kanalen: "Het rapport heeft geen kanaalsecties.",
  landen: "Het rapport heeft geen landensecties.",
};

/** Het filter van een metriekpagina (de oude Doc had het drie keer letterlijk): een kop, en iets eronder. */
export function toonbareSecties(secties: readonly MetricSection[]): MetricSection[] {
  return secties.filter((section) => section.heading && section.heading.trim().length > 0 && (section.bullets.length > 0 || section.body.trim().length > 0 || section.chartData.length > 0));
}

const isKanaal = (k: string): k is Kanaal => (ALLE_KANALEN as readonly string[]).includes(k);

/** De BlokContext van een rapport, voor dezelfde heeftData als de renderer van het raster. Zie de kop, punt 5 en 7. */
export function rapportContext(r: RapportInhoud): BlokContext {
  const kanaalSecties = r.channelSections ?? [];
  const kanalen: Kanaal[] = kanaalSecties.length > 0
    ? kanaalSecties.map((cs) => (isKanaal(cs.channelKey) ? cs.channelKey : "google"))
    : (r.kpiCards.length > 0 || r.metricSections.length > 0 || (r.countrySections ?? []).length > 0 ? ["google"] : []);
  return { kanalen, maandRijen: toonbareSecties(r.metricSections).length > 0, jaarData: false, aankomendeBeurs: false, doelIngevoerd: false };
}

/** De omzetpagina's: bovenaan omzet_roas, per kanaal en per land <sleutel>_omzet. */
export function isOmzetSectie(id: string): boolean {
  return id === "omzet_roas" || id.endsWith("_omzet");
}

/** Of dit rapport ergens een omzetcijfer groter dan nul toont (een tegel of een omzetgrafiek). */
export function rapportHeeftOmzet(r: RapportInhoud): boolean {
  const delen = [{ kpiCards: r.kpiCards, metricSections: r.metricSections }, ...(r.channelSections ?? []), ...(r.countrySections ?? [])];
  return delen.some((d) => d.kpiCards.some((k) => k.label === "Omzet" && (k.current > 0 || k.previous > 0))
    || d.metricSections.some((s) => isOmzetSectie(s.id) && s.chartData.some((p) => p.value > 0)));
}

/** Een omzetpagina van een leadklant met betekenisvolle waarde: dezelfde cijfers, "Conversiewaarde" i.p.v. "Omzet". */
function sectieInWaarde(s: MetricSection): MetricSection {
  return {
    ...s,
    label: s.label.replace(/\| Omzet & ROAS$/, `| ${WAARDE_LABEL} & ROAS`),
    chartLabel: s.chartLabel === "Omzet" ? WAARDE_LABEL : s.chartLabel,
  };
}

function sectieInLeads(s: MetricSection): MetricSection {
  const grafiek = (l: string): string => (l === "Conversies" ? "Leads" : l.replace(/^Conversies \((.+)\)$/, "Leads ($1)"));
  const ratio = (l: string): string => l.replace(/^Conversieratio \((.+)\)$/, "Leadratio ($1)");
  return {
    ...s,
    label: s.label.replace(/\| Conversies$/, "| Leads"),
    chartLabel: grafiek(s.chartLabel),
    ...(s.chartLabel2 !== undefined ? { chartLabel2: ratio(s.chartLabel2) } : {}),
    bullets: s.bullets.map((b) => (b.startsWith("Conversies: ") ? `Leads: ${b.slice("Conversies: ".length)}`
      : b.startsWith("Kosten per conversie: ") ? `Kosten per lead: ${b.slice("Kosten per conversie: ".length)}`
        : b.startsWith("Conversieratio: ") ? `Leadratio: ${b.slice("Conversieratio: ".length)}` : b)),
  };
}

/**
 * Het rapport in deze kanaaltaal. "omzet" geeft hetzelfde object terug. Anders: tegels via
 * tegelsInTaal (zoals het dashboard), de omzetpagina's weg, en bij leads de vaste codeteksten
 * hernoemd. Koppen en uitleg (modeltekst) blijven ongewijzigd.
 */
export function rapportInTaal<T extends RapportInhoud>(props: T, taal: Kanaaltaal): T {
  if (taal === "omzet") return props;
  // Leads met waarde (besluit eigenaar 12 december 2026): de omzetpagina's blijven, als conversiewaarde.
  const secties = (lijst: readonly MetricSection[]): MetricSection[] => (taal === "leads_waarde"
    ? lijst.map((s) => (isOmzetSectie(s.id) ? sectieInWaarde(s) : sectieInLeads(s)))
    : lijst.filter((s) => !isOmzetSectie(s.id)).map((s) => (taal === "leads" ? sectieInLeads(s) : s)));
  const deel = <D extends { kpiCards: KpiCard[]; metricSections: MetricSection[] }>(d: D): D =>
    ({ ...d, kpiCards: tegelsInTaal(d.kpiCards, taal), metricSections: secties(d.metricSections) });
  return {
    ...props,
    kpiCards: tegelsInTaal(props.kpiCards, taal),
    metricSections: secties(props.metricSections),
    channelSections: props.channelSections?.map(deel),
    countrySections: props.countrySections?.map(deel),
  } as T;
}

/**
 * De verdelingspagina: kosten en conversies (of leads) per kanaal, uit de kanaaltegels van het
 * rapport. Null zonder minstens twee kanalen met een kostentegel. Alle tekst komt uit code.
 */
export function verdelingSectie(r: RapportInhoud, taal: Kanaaltaal): MetricSection | null {
  const w = conversieWoorden(taal);
  const rijen = (r.channelSections ?? []).flatMap((cs) => {
    const kosten = cs.kpiCards.find((k) => k.label === "Kosten");
    const conv = cs.kpiCards.find((k) => k.label === w.conversie);
    return kosten ? [{ naam: cs.channelLabel, kosten: kosten.current, conv: conv ? conv.current : null }] : [];
  });
  if (rijen.length < 2) return null;
  const totaalKosten = rijen.reduce((s, x) => s + x.kosten, 0);
  // Geen kosten: geen verdeling (kop, punt 4). Ook NaN valt hier weg.
  if (!(totaalKosten > 0)) return null;
  const totaalConv = rijen.reduce((s, x) => s + (x.conv ?? 0), 0);
  const aandeel = (deel: number, totaal: number): string => formatPercent(safeDiv(deel, totaal) ?? Number.NaN);
  const woord = w.conversie.toLowerCase();
  return {
    id: "verdeling",
    label: BLOK_CATALOGUS.verdeling.naam,
    heading: `Kosten en ${woord} per kanaal`,
    body: "",
    bullets: rijen.map((x) => `${x.naam}: ${formatCurrency(x.kosten)} kosten (${aandeel(x.kosten, totaalKosten)})`
      + (x.conv === null ? "" : `, ${formatNumber(x.conv)} ${woord} (${aandeel(x.conv, totaalConv)})`)),
    chartData: rijen.map((x) => ({ month: x.naam, value: x.kosten })),
    chartLabel: "Kosten per kanaal (€)",
    chartType: "bar",
    chartData2: rijen.map((x) => ({ month: x.naam, value: x.conv ?? 0 })),
    chartLabel2: `${w.conversie} per kanaal`,
    chartType2: "bar",
  };
}

function takHeeftInhoud(tak: Exclude<RapportTak, "acties">, r: RapportInhoud, taal: Kanaaltaal): boolean {
  switch (tak) {
    case "samenvatting": return r.kpiCards.length > 0;
    case "maandverloop": return toonbareSecties(r.metricSections).length > 0;
    case "verdeling": return verdelingSectie(r, taal) !== null;
    case "kanalen": return (r.channelSections ?? []).length > 0;
    case "landen": return (r.countrySections ?? []).length > 0;
  }
}

// ── De opbouw ──

export type BlokUitkomst = {
  id: BlokId;
  uitkomst: "pdf" | "niet_voor_klant" | "geen_pdf" | "geen_data" | "dubbel";
  reden?: string;
};

/**
 * De takken die een blok op "niet voor klant" uitsluit, met het eerste blok dat dat deed. Uit de
 * lijst van de indeling ZOALS HIJ OPGESLAGEN IS (ook bij een licentieterugval).
 */
export function verborgenTakkenVan(indeling: DashboardIndeling): Map<RapportTak, BlokId> {
  const uit = new Map<RapportTak, BlokId>();
  for (const b of instellingenVanIndeling(indeling, "nieuw")) {
    const tak = PDF_TAK[b.id];
    if (tak && !voorKlantVan(b) && !uit.has(tak)) uit.set(tak, b.id);
  }
  // Een tak die dezelfde cijfers toont als een verborgen tak, valt mee weg (kop, punt 1).
  for (const [afgeleid, bron] of Object.entries(AFGELEIDE_TAK) as Array<[RapportTak, RapportTak]>) {
    const door = uit.get(bron);
    if (door && !uit.has(afgeleid)) uit.set(afgeleid, door);
  }
  return uit;
}

/**
 * Een tak die de cijfers van een andere tak opnieuw toont: verborgen als die andere verborgen is.
 * De verdelingspagina zet de kosten en conversies per kanaal uit de kanaaltegels, precies wat de
 * kanaalpagina's tonen.
 */
export const AFGELEIDE_TAK: Readonly<Partial<Record<RapportTak, RapportTak>>> = { verdeling: "kanalen" };

/** De kopblokken in de volgorde waarin de PDF ze vooraan zet (kop, punt 4b). Precies de AlleenKopBlokId. */
export const KOP_VOLGORDE: readonly AlleenKopBlokId[] = ["kerncijfers", "kanaalkaarten"];

/** De lijst van een indeling met de kopblokken vooraan (KOP_VOLGORDE), de rest in zijn eigen volgorde. */
export function metKopVooraan(lijst: readonly BlokInstelling[]): BlokInstelling[] {
  const isKop = (id: BlokId) => (KOP_VOLGORDE as readonly BlokId[]).includes(id);
  return [...KOP_VOLGORDE.flatMap((id) => lijst.filter((b) => b.id === id)), ...lijst.filter((b) => !isKop(b.id))];
}

/**
 * De indeling waarvan de PDF de volgorde volgt: met Growth+ de geldende indeling; zonder alleen een
 * indeling zonder eigen blokken (een sjabloon kiezen kan iedereen), anders zijn sjabloon (kop, punt 3).
 */
export function volgordeIndeling(indeling: DashboardIndeling, eigenVolgorde: boolean): DashboardIndeling {
  return eigenVolgorde || indeling.blokken === null ? indeling : { sjabloon: indeling.sjabloon, blokken: null };
}

/**
 * De takken van het rapport bij deze indeling. Zuiver.
 *
 * @param indeling      de geldende indeling ZOALS OPGESLAGEN (de verborgen takken komen daaruit, ook na inperking).
 * @param eigenVolgorde Growth+ (kiesRapportIndeling). Zonder: eigen blokken worden de lijst van hun sjabloon.
 * @param rapport       de inhoud NA rapportInTaal (de verdelingspagina leest de tegels in de taal).
 */
export function bouwOpbouw(p: { indeling: DashboardIndeling; taal: Kanaaltaal; rapport: RapportInhoud; eigenVolgorde: boolean }): {
  opbouw: RapportOpbouw; blokken: BlokUitkomst[]; terugval: boolean; verborgenTakken: RapportTak[];
} {
  const verborgen = verborgenTakkenVan(p.indeling);
  const verborgenTakken = [...verborgen.keys()];
  const volgorde = volgordeIndeling(p.indeling, p.eigenVolgorde);
  if (isStandaardOpmaak(volgorde)) {
    // De volgorde van de oude Doc, ongefilterd op inhoud (een lege tak tekent daar al niets, behalve
    // de samenvatting, die er altijd stond).
    return { opbouw: { takken: STANDAARD_TAKKEN.filter((t) => !verborgen.has(t)), taal: p.taal }, blokken: [], terugval: false, verborgenTakken };
  }
  const ctx = rapportContext(p.rapport);
  const takken: RapportTak[] = [];
  const eersteVan = new Map<RapportTak, BlokId>();
  const blokken: BlokUitkomst[] = [];
  for (const b of metKopVooraan(instellingenVanIndeling(volgorde, "nieuw"))) {
    const tak = PDF_TAK[b.id];
    if (!voorKlantVan(b)) blokken.push({ id: b.id, uitkomst: "niet_voor_klant", reden: "Staat op niet voor klant." });
    else if (!tak) blokken.push({ id: b.id, uitkomst: "geen_pdf", reden: GEEN_PDF_REDEN[b.id] });
    else if (verborgen.has(tak)) {
      const door = verborgen.get(tak)!;
      const naam = BLOK_CATALOGUS[door].naam;
      blokken.push({
        id: b.id, uitkomst: "niet_voor_klant",
        reden: PDF_TAK[door] === tak
          ? `Dezelfde pagina's horen bij ${naam}, en dat blok staat op niet voor klant.`
          : `Dezelfde cijfers per kanaal staan op de pagina's van ${naam}, en dat blok staat op niet voor klant.`,
      });
    } else if (!BLOK_CATALOGUS[b.id].heeftData(ctx)) blokken.push({ id: b.id, uitkomst: "geen_data", reden: BLOK_CATALOGUS[b.id].voorwaarde });
    else if (!takHeeftInhoud(tak, p.rapport, p.taal)) blokken.push({ id: b.id, uitkomst: "geen_data", reden: TAK_LEEG[tak] });
    else if (eersteVan.has(tak)) blokken.push({ id: b.id, uitkomst: "dubbel", reden: `Staat al in het rapport via ${BLOK_CATALOGUS[eersteVan.get(tak)!].naam}.` });
    else {
      blokken.push({ id: b.id, uitkomst: "pdf" });
      eersteVan.set(tak, b.id);
      takken.push(tak);
    }
  }
  // Blijft er niets over: de kerncijfers, tenzij die zelf niet voor de klant zijn (kop, punt 2).
  const terugval = takken.length === 0 && p.rapport.kpiCards.length > 0 && !verborgen.has("samenvatting");
  if (terugval) takken.push("samenvatting");
  // Acties & planning: geen catalogusblok, de conclusie van het rapport, dus altijd als laatste.
  takken.push("acties");
  return { opbouw: { takken, taal: p.taal }, blokken, terugval, verborgenTakken };
}

/**
 * De geldende indeling voor het rapport: dezelfde keten als het dashboard (geen url), en of de eigen
 * volgorde mag (Growth+). Zuiver.
 */
export function kiesRapportIndeling(p: {
  keuze: DashboardIndeling | null;
  bureau: DashboardIndeling | null;
  licentie: string | null | undefined;
}): { indeling: DashboardIndeling; bron: IndelingBron; eigenVolgorde: boolean; ingeperkt: boolean } {
  const { indeling, bron } = kiesIndeling({ url: null, keuze: p.keuze, bureau: p.bureau });
  const eigenVolgorde = magEigenIndeling(p.licentie);
  // Ingeperkt: alleen eigen blokken zonder Growth+ (kop, punt 3); een sjabloon geldt voor iedereen.
  return { indeling, bron, eigenVolgorde, ingeperkt: !eigenVolgorde && indeling.blokken !== null };
}

/**
 * De kanaaltaal van het rapport. Bij de productstandaard altijd omzet (het rapport van altijd, eis 2);
 * zonder leesbare invoer ook. Anders precies de regel van het dashboard (use-indeling.ts).
 */
export function rapportTaal(p: { bron: IndelingBron; heeftOmzet: boolean; invoer: VoorstelInvoer | null; waardeBetekenisvol?: boolean | null }): Kanaaltaal {
  if (p.bron === "product" || p.invoer === null) return "omzet";
  const s = stelSjabloonVoor(p.invoer);
  return kiesKanaaltaal({ heeftOmzet: p.heeftOmzet, sjabloon: s.sjabloon, leadSignaal: heeftLeadSignaal(p.invoer), bewust: s.bron !== "regel", waardeBetekenisvol: p.waardeBetekenisvol ?? null });
}

// ── Het paginaplan ──

export type PdfPagina =
  | { soort: "omslag" }
  | { soort: "samenvatting" }
  | { soort: "metriek"; sectie: MetricSection }
  | { soort: "acties" }
  | { soort: "scheiding"; naam: string }
  | { soort: "deelsamenvatting"; naam: string; kpiCards: KpiCard[] };

function deelPaginas(naam: string, kpiCards: KpiCard[], secties: readonly MetricSection[]): PdfPagina[] {
  return [
    { soort: "scheiding", naam },
    { soort: "deelsamenvatting", naam, kpiCards },
    ...toonbareSecties(secties).map((sectie): PdfPagina => ({ soort: "metriek", sectie })),
  ];
}

/**
 * De pagina's in volgorde: de omslag, dan per tak precies de uitdrukkingen van de oude Doc. Past
 * rapportInTaal NIET zelf toe; dat doet de renderer vooraf.
 */
export function paginaPlan(props: RapportInhoud, opbouw: RapportOpbouw): PdfPagina[] {
  const tak = (t: RapportTak): PdfPagina[] => {
    switch (t) {
      case "samenvatting": return [{ soort: "samenvatting" }];
      case "maandverloop": return toonbareSecties(props.metricSections).map((sectie): PdfPagina => ({ soort: "metriek", sectie }));
      case "verdeling": {
        const sectie = verdelingSectie(props, opbouw.taal);
        return sectie ? [{ soort: "metriek", sectie }] : [];
      }
      case "acties": return [{ soort: "acties" }];
      // Kanalen vóór landen in de standaard: kanaal is de hogere uitsplitsing, landen zijn een
      // verdieping binnen Google.
      case "kanalen": return (props.channelSections ?? []).flatMap((cs) => deelPaginas(cs.channelLabel, cs.kpiCards, cs.metricSections));
      case "landen": return (props.countrySections ?? []).flatMap((cs) => deelPaginas(cs.countryName, cs.kpiCards, cs.metricSections));
    }
  };
  return [{ soort: "omslag" }, ...opbouw.takken.flatMap(tak)];
}

/** Wat de voortgangsrij van de PDF meekrijgt (generation_jobs.metadata.indeling). */
export interface RapportVerslag {
  sjabloon: DashboardIndeling["sjabloon"];
  bron: IndelingBron;
  eigenVolgorde: boolean;
  ingeperkt: boolean;
  licentieOnbekend?: true;
  taal: Kanaaltaal;
  takken: readonly RapportTak[];
  blokken: BlokUitkomst[];
  terugval: boolean;
  verborgenTakken: RapportTak[];
  taalFout?: string;
}

// ── De props van de route ──

export const MAANDNAMEN = ["Januari", "Februari", "Maart", "April", "Mei", "Juni", "Juli", "Augustus", "September", "Oktober", "November", "December"];

/** De secties van een opgeslagen rapport (client_reports.sections), zoals de opbouw en de renderer ze lezen. */
export function rapportInhoudUit(rd: Record<string, unknown>): RapportInhoud {
  return {
    kpiCards: (rd.kpiCards as ReportPdfProps["kpiCards"]) ?? [],
    metricSections: (rd.metricSections as ReportPdfProps["metricSections"]) ?? [],
    countrySections: rd.countrySections as ReportPdfProps["countrySections"],
    channelSections: rd.channelSections as ReportPdfProps["channelSections"],
  };
}

/**
 * De props van de PDF zoals GET /api/client-reports/pdf ze samenstelt. Zuiver, zodat de golden-test
 * precies dit pad naast de oude renderer legt, ook de logo's. Zonder bureauLogoUrl het merklogo en het
 * klantlogo, en precies de props van vóór white label; met bureauLogoUrl (alleen van leesRapportMerk)
 * vervangt dat het merklogo en vervalt de standaard omslagfoto (kop, BRANDING).
 */
export function pdfPropsUitRapport(p: {
  rd: Record<string, unknown>;
  rapportTitel: string;
  clientName: string;
  reportMonth: number;
  reportYear: number;
  generatedAt: string;
  brandLogoUrl: string | undefined;
  clientLogoUrl: string | undefined;
  /** Het bureaulogo bij white label (rapport-merk.ts); leeg = het merklogo. */
  bureauLogoUrl?: string;
  opbouw: RapportOpbouw;
}): ReportPdfProps {
  const { rd } = p;
  const inhoud = rapportInhoudUit(rd);
  return {
    clientName: p.clientName,
    title: (rd.title as string) ?? p.rapportTitel,
    reportMonth: MAANDNAMEN[p.reportMonth - 1] ?? `Maand ${p.reportMonth}`,
    reportYear: p.reportYear,
    generatedAt: p.generatedAt,
    kpiCards: inhoud.kpiCards,
    metricSections: inhoud.metricSections,
    actionSection: (rd.actionSection as ReportPdfProps["actionSection"]) ?? { heading: "", body: "" },
    planningSection: (rd.planningSection as ReportPdfProps["planningSection"]) ?? { heading: "", body: "" },
    summaryHeadline: rd.summaryHeadline as string | undefined,
    summarySubtitle: rd.summarySubtitle as string | undefined,
    countrySections: inhoud.countrySections,
    channelSections: inhoud.channelSections,
    brandLogoUrl: p.bureauLogoUrl || p.brandLogoUrl,
    clientLogoUrl: p.clientLogoUrl,
    opbouw: p.opbouw,
    ...(p.bureauLogoUrl ? { zonderStandaardOmslagfoto: true } : {}),
    // Alleen als het rapport een valuta draagt (gemaakt na 8 december 2026); een ouder rapport is in
    // euro gemaakt en blijft gelijk aan de golden. null (onbekend) gaat mee: dan geen valutateken.
    ...("valuta" in rd ? { valuta: normaliseerValuta(rd.valuta) } : {}),
  };
}
