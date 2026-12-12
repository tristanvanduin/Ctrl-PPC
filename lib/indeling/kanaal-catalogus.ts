// De blokkencatalogus van de KANAALTABBLADEN (dashboard-indelingen fase 7; ontwerp sectie 5
// "Kanaaltabs" en sectie 7). De tegenhanger van lib/indeling/catalogus.ts voor het Overzicht, met een
// eigen id-type: een kanaalblok en een Overzicht-blok met dezelfde naam (geo, pacing) zijn niet
// hetzelfde onderdeel, en de twee lijsten mogen elkaar nooit raken.
//
// ── WAT "HET KANAALTABBLAD" HIER IS ─────────────────────────────────────────
//
// Wat het tabblad Overzicht tekent als er een kanaal gekozen is: GoogleView, MetaView, LinkedInView en
// MicrosoftView (client-dashboard.tsx). Voor de klanten met één kanaal IS dat hun hele Overzicht, en daar zet
// het sjabloon van de klant de blokken (een keuze uit deze catalogus, lib/indeling/kanaal-sjabloon.ts).
// Buiten de indeling, en dus vast:
//   - de kop van de pagina: de kanaaltabs en de KPI-band (vertrouwd), OverzichtBovenkant (nieuw); de
//     kanaaltaal blijft daar precies zoals hij was;
//   - het landfilter van Google: een filter over alle blokken, net als de periode;
//   - de koppelwaarschuwing van Meta (data-koppeling): een kapotte koppeling hoort nooit achter een keuze;
//   - de beursmodus van Google (EventPacing en GeoCloneOverview; alleen Account Health volgt de lijst);
//   - het logboek en Wat nu onder een kanaaltabblad: die hangen aan de Overzicht-indeling, omdat de route
//     /api/overzicht/logboek de viewer daarop toetst (lib/indeling/kijker-toegang.ts);
//   - het tabblad Campagnes per kanaal: vast en ongewijzigd (daar staan de merktekens die de
//     cijfercontrole leest).
//
// ── ALLEEN WAT ER NU STAAT ──────────────────────────────────────────────────
//
// Elk blok is een onderdeel dat vandaag op het kanaal-Overzicht staat (de standaard), of op het tabblad
// Campagnes van hetzelfde kanaal (de galerij: campagnes, creatives, weglekken, zoektermen), precies zoals
// het Overzicht campagnes, creatives en weglekken als galerijblok kent. Niets is verzonnen. De Scorecard,
// Doelgroepsignalen en "Per objective" niet: dat zijn analyses met een eigen keuzebalk.
//
// ── DE STANDAARD IS DE JSX VAN VANDAAG ──────────────────────────────────────
//
// KANAAL_STANDAARD noemt per kanaal en weergave de blokken in de volgorde waarin de bron ze tekent. In de
// bron staat voor elk blok het merkteken {/* kblok-oud:<id> */} of {/* kblok-nieuw:<id> */} (commentaar
// dat niet in de DOM komt): google-view.tsx, meta-view.tsx, linkedin-view.tsx, microsoft-view.tsx en, voor
// de nieuwe weergave van Meta, LinkedIn en Microsoft, kanaal-overzicht-nieuw.tsx.
// lib/indeling/__kanaal_indeling_test.ts legt de lijsten hier naast die merktekens, en eist per merkteken
// dat het stuk bron erna het onderdeel van dat blok tekent. Met de standaard tekent een tabblad zijn eigen,
// ongewijzigde JSX (de renderer krijgt null); pas een eigen lijst wordt een raster (kanaal-raster.tsx).
//
// Op een kanaal-Overzicht staat vandaag GEEN enkel data-cijfer-merkteken van de cijfercontrole (die opent
// geen kanaal-Overzicht). VERGRENDELD_IN_KANAALSTANDAARD is daarom voor alle vier de kanalen leeg; de
// regel is wel dezelfde als op het Overzicht, zodat een merkteken dat later op een kanaal-Overzicht komt
// vanzelf vergrendelt. De campagnetabel draagt zijn merktekens wel (campagnes-totaal-*) en is daarom als
// `vergrendeld` gemarkeerd; hij staat niet in de standaard, dus vast zit hij nergens (isVastKanaal) en de
// editor toont bij hem geen slotje. Eis (4) toetst op de kanaaltabs vandaag dus niets: geen enkel
// standaardblok van een kanaal-Overzicht draagt een data-cijfer.

import type { Kanaal } from "@/lib/kanalen/beschikbaar";
import { MAX_BLOKKEN, type Maat, type Weergave } from "./catalogus";

export { MAX_BLOKKEN };

/** De kanaaltabbladen die een indeling kunnen hebben; ook de waarden van dashboard_indelingen.tab (migratie 122). */
export const KANAAL_TABS = ["google", "meta", "linkedin", "microsoft"] as const satisfies readonly Kanaal[];

export function isKanaalTab(v: unknown): v is Kanaal {
  return typeof v === "string" && (KANAAL_TABS as readonly string[]).includes(v);
}

export const KANAAL_BLOK_IDS = [
  "geo", "gezondheid", "pacing", "maandprestaties", "beursweken", "jaaroverzicht", "verdeling", "verloop",
  "video", "over", "campagnes", "creatives", "weglekken", "zoektermen",
] as const;
export type KanaalBlokId = (typeof KANAAL_BLOK_IDS)[number];

/** Wat de pagina weet als hij het raster van een kanaal opbouwt. Niets wordt hiervoor opgehaald. */
export interface KanaalBlokContext {
  /** Er is een (gekozen of aankomende) beurseditie: de beursweken hebben iets te tonen. */
  beurs: boolean;
  /** Er is een beurs gekozen (de beursmodus): dan staat de kopkaart bovenaan en valt "Over dit tabblad" weg. */
  geoClone: boolean;
}

export interface KanaalBlokDefinitie {
  id: KanaalBlokId;
  naam: string;
  /** Wat het blok laat zien, in één zin: de editor toont hem bij "Blok toevoegen". */
  omschrijving: string;
  /** De bestaande onderdelen die het blok tekent (JSX-tags, of `{kop}`/`{verdeling}` voor wat de view als
   *  waarde doorgeeft). De test eist dat het stuk bron na het merkteken van dit blok er een van bevat. */
  componenten: readonly string[];
  /** De bestanden (components/dashboard) van die onderdelen: de test zoekt er data-cijfer in. */
  bestanden: readonly string[];
  maat: Maat;
  /** Niet uit de standaard te halen (de merktekens van de cijfercontrole). */
  vergrendeld: boolean;
  /** De data-cijfer-merktekens die dit blok draagt. */
  merkteken: readonly string[];
  /** Standaard "niet voor klant": voor de rol viewer laat de server het blok weg. */
  nietVoorKlant: boolean;
  /** Een eigen venster dat de periodekiezer niet volgt; het blok zegt het in zijn kop. */
  vastVenster: "lopende_maand" | "dit_jaar" | "laatste_28_dagen" | "laatste_30_dagen" | "laatste_180_dagen" | null;
  /** De voorwaarde in woorden. */
  voorwaarde: string;
  heeftData: (c: KanaalBlokContext) => boolean;
}

const altijd = () => true;

type Basis = Omit<KanaalBlokDefinitie, "id" | "componenten" | "bestanden"> & {
  google?: { componenten: readonly string[]; bestanden: readonly string[]; maat?: Maat };
  /** Meta, LinkedIn en Microsoft delen hun onderdelen (KanaalOverzichtNieuw en de Channel*-kaarten). */
  kanaal?: { componenten: readonly string[]; bestanden: readonly string[]; maat?: Partial<Record<"meta" | "linkedin" | "microsoft", Maat>> };
  op: readonly Kanaal[];
};

const KANAAL_ONDERDELEN: Record<KanaalBlokId, Basis> = {
  geo: {
    naam: "Markten en landen", omschrijving: "Resultaten per land op een wereldkaart, met een ranglijst.", maat: "L", vergrendeld: false, merkteken: [], nietVoorKlant: false, vastVenster: null,
    voorwaarde: "altijd (de kaart zegt zelf als er geen landcijfers zijn)", heeftData: altijd,
    op: ["google", "meta", "linkedin"],
    google: { componenten: ["GeoMapCard", "GeoRanglijstCard"], bestanden: ["geo-map-card.tsx", "geo-ranglijst-card.tsx", "geo-channel-matrix.tsx"] },
    kanaal: { componenten: ["GeoMapCard", "GeoRanglijstCard"], bestanden: ["geo-map-card.tsx", "geo-ranglijst-card.tsx"] },
  },
  gezondheid: {
    naam: "Gezondheid", omschrijving: "De gezondheidsscore van dit kanaal, met de onderbouwing.", maat: "M", vergrendeld: false, merkteken: [], nietVoorKlant: false, vastVenster: null,
    voorwaarde: "altijd", heeftData: altijd, op: ["google", "meta", "linkedin", "microsoft"],
    google: { componenten: ["HealthBadge"], bestanden: ["health-badge.tsx"] },
    kanaal: { componenten: ["ChannelHealthBadge"], bestanden: ["channel-health-badge.tsx", "health-badge.tsx"] },
  },
  pacing: {
    naam: "Pacing", omschrijving: "Of de lopende maand op schema ligt voor het budget.", maat: "M", vergrendeld: false, merkteken: [], nietVoorKlant: false, vastVenster: "lopende_maand",
    voorwaarde: "altijd", heeftData: altijd, op: ["google", "meta", "linkedin", "microsoft"],
    google: { componenten: ["PacingMonitor"], bestanden: ["pacing-monitor.tsx"] },
    kanaal: { componenten: ["ChannelPacing"], bestanden: ["channel-pacing.tsx"] },
  },
  maandprestaties: {
    naam: "Maandprestaties", omschrijving: "De prestaties per maand in een tabel (bij een beurs ook per week).", maat: "L", vergrendeld: false, merkteken: [], nietVoorKlant: false, vastVenster: null,
    voorwaarde: "altijd", heeftData: altijd, op: ["google", "meta", "linkedin", "microsoft"],
    // Google: de maand- of beursweergave met de keuzeknop (de beursweken van Google zitten hierin).
    google: { componenten: ["FairWeeksOverview", "MonthlyOverview"], bestanden: ["fair-weeks-overview.tsx", "monthly-overview.tsx"] },
    kanaal: { componenten: ["ChannelPerformance"], bestanden: ["channel-performance.tsx"] },
  },
  beursweken: {
    naam: "Prestaties richting de beurs", omschrijving: "Prestaties per week richting de beurs.", maat: "L", vergrendeld: false, merkteken: [], nietVoorKlant: false, vastVenster: null,
    voorwaarde: "een beurseditie", heeftData: (c) => c.beurs, op: ["meta", "linkedin", "microsoft"],
    kanaal: { componenten: ["ChannelFairWeeks"], bestanden: ["channel-fair-weeks.tsx", "fair-weeks-overview.tsx"] },
  },
  jaaroverzicht: {
    naam: "Jaaroverzicht", omschrijving: "Dit jaar naast het doel en de prognose.", maat: "L", vergrendeld: false, merkteken: [], nietVoorKlant: false, vastVenster: "dit_jaar",
    voorwaarde: "altijd", heeftData: altijd, op: ["google", "meta", "linkedin", "microsoft"],
    google: { componenten: ["MetricCards", "PerformanceChart", "PacingJaaroverzichtGoogle"], bestanden: ["metric-cards.tsx", "performance-chart.tsx", "pacing-jaaroverzicht.tsx"] },
    kanaal: { componenten: ["ChannelForecastOverview", "PacingJaaroverzichtKanaal"], bestanden: ["channel-forecast-overview.tsx", "pacing-jaaroverzicht.tsx"] },
  },
  verdeling: {
    naam: "Verdeling", omschrijving: "Hoe de kosten verdeeld zijn, in ringen.", maat: "M", vergrendeld: false, merkteken: [], nietVoorKlant: false, vastVenster: null,
    voorwaarde: "altijd (de ringen tekenen niets zonder uitsplitsing)", heeftData: altijd, op: ["google", "meta", "linkedin"],
    google: { componenten: ["CampaignTypeSplit"], bestanden: ["campaign-type-split.tsx"] },
    // Meta heeft twee ringen naast elkaar (levering en doelgroep): de volle breedte.
    kanaal: { componenten: ["BreakdownDonuts", "{verdeling}"], bestanden: ["breakdown-donuts.tsx"], maat: { meta: "L" } },
  },
  verloop: {
    naam: "Verloop per maand", omschrijving: "Het verloop per maand als grafiek.", maat: "L", vergrendeld: false, merkteken: [], nietVoorKlant: false, vastVenster: null,
    voorwaarde: "altijd", heeftData: altijd, op: ["google", "meta", "linkedin", "microsoft"],
    google: { componenten: ["MonthlyTrendLine", "MonthlyTrendBars"], bestanden: ["monthly-trend-line.tsx", "monthly-trend-bars.tsx"] },
    kanaal: { componenten: ["ChannelMonthlyChart"], bestanden: ["channel-monthly-chart.tsx"] },
  },
  video: {
    naam: "Waar het budget landt", omschrijving: "Waar het budget landt: video en plaatsingen.", maat: "L", vergrendeld: false, merkteken: [], nietVoorKlant: false, vastVenster: null,
    voorwaarde: "altijd (zonder videocampagnes tekent het niets)", heeftData: altijd, op: ["google", "meta", "linkedin"],
    google: { componenten: ["VideoPerformance", "VideoPlacements"], bestanden: ["video-performance.tsx", "video-placements.tsx"] },
    kanaal: { componenten: ["ChannelVideoPerformance"], bestanden: ["channel-video-performance.tsx"] },
  },
  over: {
    naam: "Over dit tabblad", omschrijving: "Wat dit kanaal levert en de status van de koppeling.", maat: "L", vergrendeld: false, merkteken: [], nietVoorKlant: false, vastVenster: null,
    voorwaarde: "geen beurs gekozen (in de beursmodus staat de kopkaart bovenaan)", heeftData: (c) => !c.geoClone,
    op: ["google", "meta", "linkedin", "microsoft"],
    google: { componenten: ["{kop}"], bestanden: ["channel-view-header.tsx"] },
    kanaal: { componenten: ["{kop}"], bestanden: ["channel-view-header.tsx"] },
  },
  campagnes: {
    naam: "Campagnes (wat er draait)", omschrijving: "De campagnes van dit kanaal met kosten en conversies.", maat: "L", vergrendeld: true,
    merkteken: ["campagnes-totaal-kosten", "campagnes-totaal-conversies"], nietVoorKlant: false, vastVenster: null,
    voorwaarde: "altijd", heeftData: altijd, op: ["google", "meta", "linkedin", "microsoft"],
    google: { componenten: ["CampaignTable"], bestanden: ["campaign-table.tsx"] },
    kanaal: { componenten: ["ChannelCampaignTable"], bestanden: ["channel-campaign-table.tsx"] },
  },
  creatives: {
    naam: "Beste advertenties", omschrijving: "De best presterende advertenties van de laatste 180 dagen.", maat: "L", vergrendeld: false, merkteken: [], nietVoorKlant: false, vastVenster: "laatste_180_dagen",
    voorwaarde: "altijd", heeftData: altijd, op: ["google", "meta", "linkedin"],
    google: { componenten: ["CreativePerformance", "CreativeDeepDive"], bestanden: ["creative-performance.tsx", "creative-deep-dive.tsx"] },
    kanaal: { componenten: ["CreativePerformance", "CreativeDeepDive"], bestanden: ["creative-performance.tsx", "creative-deep-dive.tsx"] },
  },
  weglekken: {
    naam: "Waar het weglekt", omschrijving: "Waar budget weglekt zonder resultaat (laatste 28 dagen).", maat: "L", vergrendeld: false, merkteken: [], nietVoorKlant: true, vastVenster: "laatste_28_dagen",
    voorwaarde: "altijd", heeftData: altijd, op: ["meta", "linkedin", "microsoft"],
    kanaal: { componenten: ["ChannelBleedersTable"], bestanden: ["channel-bleeders-table.tsx"] },
  },
  zoektermen: {
    naam: "Zoektermen (waar het weglekt)", omschrijving: "Zoektermen die geld kosten zonder resultaat (laatste 30 dagen).", maat: "L", vergrendeld: false, merkteken: [], nietVoorKlant: true, vastVenster: "laatste_30_dagen",
    voorwaarde: "altijd", heeftData: altijd, op: ["google"],
    google: { componenten: ["SearchTermsTable"], bestanden: ["search-terms-table.tsx"] },
  },
};

function definitieVoor(k: Kanaal, id: KanaalBlokId): KanaalBlokDefinitie | null {
  const b = KANAAL_ONDERDELEN[id];
  if (!b.op.includes(k)) return null;
  const deel = k === "google" ? b.google : b.kanaal;
  if (!deel) return null;
  const maat = k === "google" ? (b.google?.maat ?? b.maat) : (b.kanaal?.maat?.[k] ?? b.maat);
  return {
    id, naam: b.naam, omschrijving: b.omschrijving, componenten: deel.componenten, bestanden: deel.bestanden, maat, vergrendeld: b.vergrendeld,
    merkteken: b.merkteken, nietVoorKlant: b.nietVoorKlant, vastVenster: b.vastVenster, voorwaarde: b.voorwaarde, heeftData: b.heeftData,
  };
}

/** Per kanaal de blokken (de volgorde is die van de galerij) met hun definitie. */
export const KANAAL_CATALOGUS: Readonly<Record<Kanaal, Readonly<Partial<Record<KanaalBlokId, KanaalBlokDefinitie>>>>> = Object.fromEntries(
  KANAAL_TABS.map((k) => [k, Object.fromEntries(KANAAL_BLOK_IDS.flatMap((id) => {
    const d = definitieVoor(k, id);
    return d ? [[id, d]] : [];
  }))]),
) as Record<Kanaal, Partial<Record<KanaalBlokId, KanaalBlokDefinitie>>>;

/** De blokken van dit kanaal, in de volgorde van de galerij. */
export function kanaalBlokken(k: Kanaal): readonly KanaalBlokId[] {
  return KANAAL_BLOK_IDS.filter((id) => KANAAL_CATALOGUS[k][id] !== undefined);
}

/** Bestaat dit blok op DIT kanaal? Een id van een ander kanaal (zoektermen op Meta) telt als onbekend. */
export function isKanaalBlokId(k: Kanaal, v: unknown): v is KanaalBlokId {
  return typeof v === "string" && (KANAAL_BLOK_IDS as readonly string[]).includes(v) && KANAAL_CATALOGUS[k][v as KanaalBlokId] !== undefined;
}

/** De definitie; alleen aanroepen na isKanaalBlokId (anders gooit hij, en dat is een fout in de code). */
export function kanaalDefinitie(k: Kanaal, id: KanaalBlokId): KanaalBlokDefinitie {
  const d = KANAAL_CATALOGUS[k][id];
  if (!d) throw new Error(`het blok ${id} bestaat niet op ${k}`);
  return d;
}

const META_OUD: readonly KanaalBlokId[] = ["over", "gezondheid", "pacing", "geo", "beursweken", "jaaroverzicht", "verdeling", "verloop", "maandprestaties", "video"];
const META_NIEUW: readonly KanaalBlokId[] = ["geo", "gezondheid", "pacing", "beursweken", "jaaroverzicht", "verdeling", "verloop", "maandprestaties", "video", "over"];

/**
 * De standaard per kanaal en weergave: de huidige JSX, in de volgorde van de bron (de merktekens
 * kblok-oud:/kblok-nieuw:). LinkedIn heeft dezelfde opbouw als Meta (met één ring in plaats van twee);
 * Microsoft heeft geen markten, geen verdeling en geen video.
 */
export const KANAAL_STANDAARD: Readonly<Record<Kanaal, Readonly<Record<Weergave, readonly KanaalBlokId[]>>>> = {
  google: {
    oud: ["over", "gezondheid", "pacing", "geo", "maandprestaties", "jaaroverzicht", "verloop", "verdeling", "video"],
    nieuw: ["geo", "gezondheid", "pacing", "maandprestaties", "jaaroverzicht", "verdeling", "verloop", "video", "over"],
  },
  meta: { oud: META_OUD, nieuw: META_NIEUW },
  linkedin: { oud: META_OUD, nieuw: META_NIEUW },
  microsoft: {
    oud: ["over", "gezondheid", "pacing", "beursweken", "jaaroverzicht", "verloop", "maandprestaties"],
    nieuw: ["gezondheid", "pacing", "beursweken", "jaaroverzicht", "verloop", "maandprestaties", "over"],
  },
};

/**
 * De vergrendelde blokken die in BEIDE standaardweergaven van een kanaal staan: die kunnen niet weg en
 * niet op "niet voor klant" (dezelfde regel als VERGRENDELD_IN_STANDAARD op het Overzicht). Vandaag voor
 * alle vier de kanalen leeg; zie de kop.
 */
export function vergrendeldInStandaard(k: Kanaal, catalogus: Readonly<Partial<Record<KanaalBlokId, Pick<KanaalBlokDefinitie, "vergrendeld">>>> = KANAAL_CATALOGUS[k]): KanaalBlokId[] {
  const s = KANAAL_STANDAARD[k];
  return s.oud.filter((id) => s.nieuw.includes(id) && catalogus[id]?.vergrendeld === true);
}

export const VERGRENDELD_IN_KANAALSTANDAARD: Readonly<Record<Kanaal, readonly KanaalBlokId[]>> = {
  google: vergrendeldInStandaard("google"),
  meta: vergrendeldInStandaard("meta"),
  linkedin: vergrendeldInStandaard("linkedin"),
  microsoft: vergrendeldInStandaard("microsoft"),
};

/** De blokken die er bij deze klant iets tonen: de lijst zonder wat niets heeft, in dezelfde volgorde. */
export function kanaalBlokkenMetData(k: Kanaal, ids: readonly KanaalBlokId[], c: KanaalBlokContext): KanaalBlokId[] {
  return ids.filter((id) => KANAAL_CATALOGUS[k][id]?.heeftData(c) === true);
}

/**
 * De rastertekst die client-dashboard aan een kanaaltabblad geeft, terug als lijst. Een tekst en geen
 * lijst: de tabbladen staan in memo. null of undefined is de STANDAARD (de JSX van vandaag); een LEGE
 * tekst is een leeg raster (een viewer voor wie alles verborgen is), NIET de standaard.
 */
export function kanaalIdsUitTekst(k: Kanaal, tekst: string | null | undefined): KanaalBlokId[] | null {
  if (tekst == null) return null;
  return tekst.split(",").filter((id) => isKanaalBlokId(k, id)) as KanaalBlokId[];
}
