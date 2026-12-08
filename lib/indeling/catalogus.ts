// De blokkencatalogus van het Overzicht: de ENIGE plek waar staat welke blokken er zijn (ontwerp
// dashboard-indelingen, sectie 5 en 7).
//
// ── WAAROM ÉÉN LIJST ────────────────────────────────────────────────────────
//
// De sjablonen, de validator, de renderer, de route en straks de editor en de AI lezen allemaal
// dezelfde ids. Stond een blok in twee lijsten, dan kon de editor iets aanbieden wat de renderer
// niet kent, of de validator iets weigeren wat een sjabloon gebruikt. Hier staan de ids met wat
// er per blok vast ligt; de React-kant (welk component, met welke props) staat in de renderer van
// de pagina die het blok tekent (components/dashboard/cross-channel-view.tsx), en tsc eist daar
// een render voor elk id dat in het raster kan staan (RasterBlokId).
//
// Zuiver en zonder React: de rookproef, de cijfercontrole en de tests lezen dit zonder iets te
// mounten, en de route valideert ermee zonder browsercode mee te slepen.
//
// ── KOP EN RASTER ──────────────────────────────────────────────────────────
//
// Het Overzicht heeft een kop die niet in te delen is (ontwerp sectie 6: klant, kanaalkeuze,
// periode) en daaronder het raster. Een paar blokken zijn in een weergave deel van die kop, omdat ze
// daar met de kanaalkeuze en de kerncijfers één geheel vormen en hun rekenwerk delen
// (overzicht-bovenkant.tsx): in de nieuwe weergave de kanaalkaarten (dat IS de kanaalkeuze), de
// kerncijfers en de hoofdgrafiek. Een sjabloon kan de hoofdgrafiek daar aan- of uitzetten, niet
// verplaatsen. Het logboek stond ook in die kop, naast de grafiek; sinds 7 december 2026 (besluit
// eigenaar) staat het in beide weergaven in het raster, in de standaard onder Gezondheid en pacing. In de vertrouwde weergave is alleen de kerncijferband kop;
// de kanaaltabs zijn daar de kanaalkeuze, en het blok kanaalkaarten valt daar dus samen met de kop.
//
// ── "HEEFT DATA" ───────────────────────────────────────────────────────────
//
// Een blok zonder iets te tonen valt weg en het raster sluit aan (ontwerp sectie 3e). De voorwaarde
// staat hier, op wat de pagina al weet (BlokContext); de renderer filtert erop. Zo is "wanneer valt
// Pacing weg" één regel die te toetsen is, en niet een `return null` diep in een component.

import type { Kanaal } from "@/lib/kanalen/beschikbaar";

export const BLOK_IDS = [
  "kerncijfers", "kanaalkaarten", "maandtrend", "kanaaltotalen", "verdeling", "doel", "pacing",
  "jaarprognose", "campagnes", "geo", "beursweken", "creatives", "weglekken", "gezondheid", "watnu",
  "logboek",
] as const;
export type BlokId = (typeof BLOK_IDS)[number];

/** De blokken die in geen enkele weergave in het raster staan: die tekent altijd de kop. */
export type AlleenKopBlokId = "kerncijfers" | "kanaalkaarten";
/** Waar de renderer van het raster een tekening voor moet hebben. */
export type RasterBlokId = Exclude<BlokId, AlleenKopBlokId>;

export function isBlokId(v: unknown): v is BlokId {
  return typeof v === "string" && (BLOK_IDS as readonly string[]).includes(v);
}

/** S = 1 van de 4 kolommen, M = 2, L = 4 (ontwerp sectie 5). Onder lg is alles één kolom. */
export type Maat = "S" | "M" | "L";

/** De maat in woorden voor de editor (was "breed/half/smal"; besluit eigenaar 7-8 december 2026). */
export const MAAT_TEKST: Readonly<Record<Maat, string>> = { L: "Volle breedte", M: "Halve breedte", S: "Kwart breedte" };

export type Weergave = "oud" | "nieuw";

/** Waar het blok in een weergave staat. Zie de kop. */
export type Plek = "kop" | "raster";

/** De metrics van het ontwerp (sectie 5). Wat de editor er per blok van aanbiedt: METRIC_KEUZE. */
export const BLOK_METRICS = ["conversies", "cpa", "kosten", "omzet", "roas", "klikken", "ctr"] as const;
export type BlokMetric = (typeof BLOK_METRICS)[number];

export function isBlokMetric(v: unknown): v is BlokMetric {
  return typeof v === "string" && (BLOK_METRICS as readonly string[]).includes(v);
}

/** Wat de pagina weet als hij het raster opbouwt. Alles al geladen; niets wordt hiervoor opgehaald. */
export interface BlokContext {
  /** De kanalen van de klant met data. */
  kanalen: readonly Kanaal[];
  /** Er zijn maandrijen per kanaal (de blended route is binnen en niet leeg). */
  maandRijen: boolean;
  /** De blended historie met prognose is er (pacing, jaar, doel, beurs lezen die). */
  jaarData: boolean;
  /** Er komt een beurseditie aan. */
  aankomendeBeurs: boolean;
  /** Er is in Instellingen echt een jaardoel ingevoerd (geen schatting "vorig jaar +10%"). */
  doelIngevoerd: boolean;
}

export interface BlokDefinitie {
  id: BlokId;
  naam: string;
  /** Wat het blok laat zien, in één zin: de editor toont hem bij "Blok toevoegen". */
  omschrijving: string;
  /** Het bestaande onderdeel dat het blok tekent: voor wie de catalogus leest, niet voor de code. */
  component: string;
  maat: Maat;
  /** Op welke kanalen het blok iets kan tonen; "alle" = elk gekoppeld kanaal. */
  kanalen: readonly Kanaal[] | "alle";
  metrics: readonly BlokMetric[];
  /** Een eigen venster dat de periodekiezer niet volgt; het blok zegt het in zijn kop. */
  vastVenster: "lopende_maand" | "dit_jaar" | null;
  /** De data-cijfer-merktekens die de cijfercontrole op dit blok leest. */
  merkteken: readonly string[];
  /** Niet uit de standaard te halen (de merktekens van de cijfercontrole, ontwerp sectie 6). */
  vergrendeld: boolean;
  /** Standaard "niet voor klant": voor de rol viewer laat de server het blok weg (lib/indeling/kijker.ts). */
  nietVoorKlant: boolean;
  /** Of het blok grote getallen toont (wat de rookproef een kerncijfer noemt). */
  toontKerncijfer: boolean;
  plek: Record<Weergave, Plek>;
  /** De voorwaarde in woorden, zoals de editor hem straks noemt. */
  voorwaarde: string;
  heeftData: (c: BlokContext) => boolean;
}

const meerKanalen = (c: BlokContext) => c.kanalen.length > 1;
const heeftEenVan = (lijst: readonly Kanaal[]) => (c: BlokContext) => c.kanalen.some((k) => lijst.includes(k));
const RASTER: Record<Weergave, Plek> = { oud: "raster", nieuw: "raster" };

const BLOKKEN: readonly BlokDefinitie[] = [
  {
    id: "kerncijfers", naam: "Kerncijfers", omschrijving: "De grote getallen van de gekozen periode, zoals conversies, kosten en CPA.", component: "PeriodSummary / DagKerncijfers", maat: "L", kanalen: "alle",
    metrics: ["conversies", "cpa", "kosten", "omzet", "roas", "klikken", "ctr"], vastVenster: null, merkteken: [],
    vergrendeld: false, nietVoorKlant: false, toontKerncijfer: true, plek: { oud: "kop", nieuw: "kop" },
    voorwaarde: "minstens één kanaal met data", heeftData: (c) => c.kanalen.length > 0,
  },
  {
    // De kaarten zijn in de nieuwe weergave ook de kanaalkeuze; ze staan daar dus altijd.
    id: "kanaalkaarten", naam: "Kanaalkaarten", omschrijving: "Per kanaal een kaart met zijn aandeel in kosten en conversies en zijn gezondheid.", component: "Kanaalkaarten", maat: "L", kanalen: "alle",
    metrics: [], vastVenster: null, merkteken: [], vergrendeld: false, nietVoorKlant: false, toontKerncijfer: true,
    plek: { oud: "kop", nieuw: "kop" }, voorwaarde: "minstens één kanaal met data", heeftData: (c) => c.kanalen.length > 0,
  },
  {
    id: "maandtrend", naam: "Verloop per maand", omschrijving: "Het verloop per maand over de gekozen periode, per kanaal.", component: "OverzichtHoofdgrafiek (nieuw) / GroupedMonthlyBars (vertrouwd)",
    maat: "L", kanalen: "alle", metrics: ["conversies", "kosten", "cpa", "omzet", "roas"], vastVenster: null, merkteken: [],
    vergrendeld: false, nietVoorKlant: false, toontKerncijfer: false, plek: { oud: "raster", nieuw: "kop" },
    voorwaarde: "maandrijen per kanaal", heeftData: (c) => c.maandRijen,
  },
  {
    id: "kanaaltotalen", naam: "Kanaaltotalen", omschrijving: "Een tabel met kosten en conversies per kanaal en het totaal.", component: "CrossChannelView (tabelMetVoorbehoud)", maat: "L", kanalen: "alle",
    metrics: [], vastVenster: null, merkteken: ["kanaaltotaal-kosten", "kanaaltotaal-conversies"], vergrendeld: true,
    nietVoorKlant: false, toontKerncijfer: false, plek: RASTER,
    voorwaarde: "minstens twee kanalen", heeftData: meerKanalen,
  },
  {
    id: "verdeling", naam: "Verdeling over kanalen", omschrijving: "Hoe kosten en conversies over de kanalen verdeeld zijn.", component: "CampaignTypeSplit (kanaal)", maat: "M", kanalen: "alle",
    metrics: ["kosten", "conversies"], vastVenster: null, merkteken: [], vergrendeld: false, nietVoorKlant: false,
    toontKerncijfer: false, plek: RASTER,
    voorwaarde: "minstens twee kanalen met maandrijen", heeftData: (c) => meerKanalen(c) && c.maandRijen,
  },
  {
    // Het merkteken jaardoel staat op Prognose en Doelen & voortgang; de cijfercontrole vergelijkt
    // die twee. Hier staat het doel in de jaarkaarten zonder merkteken: een derde plek met hetzelfde
    // merkteken zou de telling "precies één jaardoel" op de Prognose niet raken, maar wel de vraag
    // oproepen welke van de drie de controle leest.
    id: "doel", naam: "Doel en voortgang", omschrijving: "Het jaardoel per KPI naast de prognose voor dit jaar.", component: "MetricCardsView", maat: "M", kanalen: "alle",
    metrics: ["conversies", "omzet", "kosten", "roas"], vastVenster: "dit_jaar", merkteken: [], vergrendeld: true,
    nietVoorKlant: false, toontKerncijfer: true, plek: RASTER,
    voorwaarde: "een ingevoerd jaardoel", heeftData: (c) => c.jaarData && c.doelIngevoerd,
  },
  {
    id: "pacing", naam: "Pacing", omschrijving: "Of de lopende maand op schema ligt voor budget en conversies.", component: "BlendedPacing", maat: "M", kanalen: "alle", metrics: ["kosten", "conversies"],
    vastVenster: "lopende_maand", merkteken: [], vergrendeld: false, nietVoorKlant: false, toontKerncijfer: true, plek: RASTER,
    voorwaarde: "maandrijen per kanaal", heeftData: (c) => c.maandRijen,
  },
  {
    id: "jaarprognose", naam: "Jaarprognose", omschrijving: "Waar het jaar op uitkomt, als grafiek van dit jaar.", component: "PerformanceChartView (vertrouwd) / PacingJaaroverzicht (nieuw, standaard)",
    maat: "L", kanalen: "alle", metrics: ["conversies", "kosten", "omzet"], vastVenster: "dit_jaar", merkteken: [],
    vergrendeld: false, nietVoorKlant: false, toontKerncijfer: false, plek: RASTER,
    voorwaarde: "de jaarhistorie over de kanalen", heeftData: (c) => c.jaarData,
  },
  {
    // Merktekens alleen in de nieuwe weergave, waar de tabellen de periode volgen (campaigns-per-channel.tsx).
    id: "campagnes", naam: "Campagnes", omschrijving: "De campagnes per kanaal met hun kosten en conversies.", component: "CampaignsPerChannel", maat: "L", kanalen: "alle", metrics: [],
    vastVenster: null, merkteken: ["campagnes-totaal-kosten", "campagnes-totaal-conversies"], vergrendeld: true,
    nietVoorKlant: false, toontKerncijfer: false, plek: RASTER,
    voorwaarde: "minstens één kanaal met data", heeftData: (c) => c.kanalen.length > 0,
  },
  {
    // De markten lezen nog een bron zonder Microsoft (MICROSOFT_UITLEG in cross-channel-view.tsx).
    id: "geo", naam: "Markten en landen", omschrijving: "Resultaten per land op een wereldkaart, met een ranglijst.", component: "GeoMapCard", maat: "L", kanalen: ["google", "meta", "linkedin"],
    metrics: ["kosten", "conversies", "cpa"], vastVenster: null, merkteken: [], vergrendeld: false, nietVoorKlant: false,
    toontKerncijfer: false, plek: RASTER,
    voorwaarde: "Google, Meta of LinkedIn gekoppeld", heeftData: heeftEenVan(["google", "meta", "linkedin"]),
  },
  {
    id: "beursweken", naam: "Beursweken", omschrijving: "Prestaties per week richting de eerstvolgende beurs.", component: "FairWeeksView", maat: "L", kanalen: "alle", metrics: [],
    vastVenster: null, merkteken: [], vergrendeld: false, nietVoorKlant: false, toontKerncijfer: false, plek: RASTER,
    voorwaarde: "een aankomende beurseditie", heeftData: (c) => c.aankomendeBeurs && c.jaarData,
  },
  {
    id: "creatives", naam: "Beste advertenties", omschrijving: "De best presterende advertenties per kanaal.", component: "CreativePerformance (per kanaal)", maat: "L",
    kanalen: ["google", "meta", "linkedin"], metrics: ["ctr", "conversies", "cpa"], vastVenster: null, merkteken: [],
    vergrendeld: false, nietVoorKlant: false, toontKerncijfer: false, plek: RASTER,
    voorwaarde: "Google, Meta of LinkedIn gekoppeld", heeftData: heeftEenVan(["google", "meta", "linkedin"]),
  },
  {
    // Google heeft hier (nog) geen blok: zijn verspilling staat in de zoektermen op het kanaaltabblad.
    id: "weglekken", naam: "Waar het weglekt", omschrijving: "Waar budget weglekt zonder resultaat, per kanaal.", component: "ChannelBleedersTable (per kanaal)", maat: "M",
    kanalen: ["meta", "linkedin", "microsoft"], metrics: [], vastVenster: null, merkteken: [], vergrendeld: false,
    nietVoorKlant: true, toontKerncijfer: false, plek: RASTER,
    voorwaarde: "Meta, LinkedIn of Microsoft gekoppeld", heeftData: heeftEenVan(["meta", "linkedin", "microsoft"]),
  },
  {
    id: "gezondheid", naam: "Gezondheid", omschrijving: "Per kanaal een gezondheidsscore, met de onderbouwing achter een klik.", component: "KanaalHealthRanking", maat: "M", kanalen: "alle", metrics: [],
    vastVenster: null, merkteken: [], vergrendeld: false, nietVoorKlant: true, toontKerncijfer: false, plek: RASTER,
    voorwaarde: "minstens één kanaal met data", heeftData: (c) => c.kanalen.length > 0,
  },
  {
    id: "watnu", naam: "Wat nu", omschrijving: "De open voorstellen en to-do's voor deze klant.", component: "OverzichtWatNu", maat: "M", kanalen: "alle", metrics: [], vastVenster: null,
    merkteken: [], vergrendeld: false, nietVoorKlant: true, toontKerncijfer: false, plek: RASTER,
    voorwaarde: "altijd", heeftData: () => true,
  },
  {
    id: "logboek", naam: "Logboek", omschrijving: "Wat er bij deze klant gebeurde: syncs, analyses, voorstellen en notities.", component: "OverzichtLogboek", maat: "M", kanalen: "alle", metrics: [], vastVenster: null,
    merkteken: [], vergrendeld: false, nietVoorKlant: true, toontKerncijfer: false, plek: RASTER,
    voorwaarde: "minstens één kanaal met data", heeftData: (c) => c.kanalen.length > 0,
  },
];

export const BLOK_CATALOGUS: Readonly<Record<BlokId, BlokDefinitie>> = Object.fromEntries(
  BLOKKEN.map((b) => [b.id, b]),
) as Record<BlokId, BlokDefinitie>;

/**
 * De metrics die de editor per blok aanbiedt (fase 4): alleen wat de tekening van het blok ook echt
 * volgt. De lijst `metrics` hierboven is die van het ontwerp; een keuze die het blok negeert, was een
 * knop die niets doet. Vandaag volgen alleen Doel en Jaarprognose (de jaarkaarten en de jaargrafiek
 * kennen conversies, omzet, ROAS en CPA, geen kosten) en de wereldkaart (conversies en CPA, geen
 * kosten) een keuze. De andere blokken tekenen één vaste reeks; daar staat geen keuze, tot hun
 * onderdeel er een kent. Een metric buiten deze lijst weigert de validator bij het opslaan en laat
 * hij bij het lezen stil vallen.
 */
export const METRIC_KEUZE: Readonly<Partial<Record<BlokId, readonly BlokMetric[]>>> = {
  doel: ["conversies", "omzet", "roas"],
  jaarprognose: ["conversies", "omzet"],
  geo: ["conversies", "cpa"],
};

/**
 * Blokken die één reeks DELEN: de jaarkaarten (Doel) en de jaargrafiek (Jaarprognose) tekenen samen
 * dezelfde metric, en een klik op een jaarkaart zet de grafiek om. Twee losse keuzes konden dus niet
 * allebei waar zijn: met Doel = Omzet en Jaarprognose = Conversies heette de grafiek "Conversies" en
 * tekende hij omzet. De editor zet ze daarom samen (zetMetric), en de validator weigert twee
 * verschillende. Een metric die het ene blok wel kent en het andere niet (ROAS: alleen Doel), staat
 * bij het andere als "Standaard", en de titel volgt wat er werkelijk getekend wordt.
 */
export const GEDEELDE_REEKS: readonly BlokId[] = ["doel", "jaarprognose"];

export function kiesbareMetrics(id: BlokId): readonly BlokMetric[] {
  return (METRIC_KEUZE[id] ?? []).filter((m) => BLOK_CATALOGUS[id].metrics.includes(m));
}

/** Of een metric omzet vraagt: alleen aan te bieden bij een klant met omzet (de omzettaal). */
export const OMZET_METRICS: readonly BlokMetric[] = ["omzet", "roas"];

/** Hoeveel blokken een indeling hooguit heeft (ontwerp sectie 6). */
export const MAX_BLOKKEN = 12;

/** De blokken die in deze weergave in het raster staan, in de volgorde van de indeling. */
export function rasterBlokken(ids: readonly BlokId[], weergave: Weergave): BlokId[] {
  return ids.filter((id) => BLOK_CATALOGUS[id].plek[weergave] === "raster");
}

/**
 * De rastertekst die client-dashboard aan CrossChannelView geeft, terug als lijst. null of undefined
 * is de STANDAARD; een LEGE tekst is een indeling waarvan alle blokken in deze weergave in de kop
 * staan, en dan hoort er een leeg raster, niet de standaardopmaak. Eerder las "" als null, en dan
 * stond er een ingekorte kop (zonder grafiek en logboek, zonder Wat nu) boven de hele standaardpagina.
 */
export function rasterIdsUitTekst(tekst: string | null | undefined): BlokId[] | null {
  if (tekst == null) return null;
  return tekst.split(",").filter(isBlokId);
}

/** De blokken die er bij deze klant staan: de indeling zonder wat niets te tonen heeft. */
export function blokkenMetData(ids: readonly BlokId[], c: BlokContext): BlokId[] {
  return ids.filter((id) => BLOK_CATALOGUS[id].heeftData(c));
}

/** Of een indeling een groot getal hoort te tonen: de verwachting van de rookproef. */
export function verwachtKerncijfer(ids: readonly BlokId[]): boolean {
  return ids.some((id) => BLOK_CATALOGUS[id].toontKerncijfer);
}

/**
 * De gekozen metrics van een indeling als tekst ("doel:omzet,geo:cpa") en terug. Een tekst en geen
 * object: CrossChannelView staat in memo, en een nieuw object per render zou dat stil uitschakelen
 * (dezelfde reden als rasterIdsUitTekst). Wat geen kiesbare metric is, valt eruit.
 */
export function metricsAlsTekst(blokken: ReadonlyArray<{ id: BlokId; metric?: BlokMetric }>): string {
  return blokken.filter((b) => b.metric && kiesbareMetrics(b.id).includes(b.metric)).map((b) => `${b.id}:${b.metric}`).join(",");
}

export function metricsUitTekst(tekst: string | null | undefined): Partial<Record<BlokId, BlokMetric>> {
  const uit: Partial<Record<BlokId, BlokMetric>> = {};
  for (const deel of (tekst ?? "").split(",")) {
    const [id, m] = deel.split(":");
    if (isBlokId(id) && isBlokMetric(m) && kiesbareMetrics(id).includes(m)) uit[id] = m;
  }
  return uit;
}

/** De naam van een metric in een kop of keuzemenu. */
export const METRIC_LABEL: Readonly<Record<BlokMetric, string>> = {
  conversies: "Conversies", cpa: "CPA", kosten: "Kosten", omzet: "Omzet", roas: "ROAS", klikken: "Klikken", ctr: "CTR",
};
