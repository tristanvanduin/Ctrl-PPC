// De volledigheid van de Google-data per klant: wat er verwacht wordt, wat er staat, en wat Google zelf niet levert.
//
// WAAROM (besluit eigenaar 11 december 2026). De hertest van de analyses komt pas "als de fix gemaakt is waardoor we
// geen excuses in de analyse kunnen hebben dat er data ontbreekt voor een volledig beeld". Gemeten die dag (alleen
// SELECT): de dagopslag liep voor 20 van de 26 klanten maanden achter, het detail per maand stond op 15 maanden tegen
// 25 voor account en campagne, de videoplaatsingen stonden allemaal onder één maand, en ads_dimension_availability zei
// voor elke dataset "13 maanden" ongeacht wat er was. Een analyse die "data ontbreekt" schreef, kon dus gelijk hebben,
// of het niet weten. Nu zegt deze module het per dataset, uit wat er echt staat:
//
//   volledig             aanwezig vanaf het verwachte begin tot de verwachte laatste periode
//   account_jonger       aanwezig vanaf het begin van het account (eerste maand met kosten), niet eerder te halen
//   niet_van_toepassing  het account heeft het niet (geen PMax-, video- of Shoppingkosten, geen checkoutkaart, ...)
//   google_levert_niet   Google levert het niet (zo ver), met de vaste zin waarom
//   bewaarregel          wij bewaren het bewust korter (de zoektermen: twee maanden, privacyverklaring 2.3 en 7)
//   inhaal_loopt         op te halen, nog niet (helemaal) binnen; de sync haalt het in
//   mislukt              de laatste ophaal faalde
//   verdacht_leeg        de vraag slaagde, maar wat er staat past niet bij het account: het had kosten in dat
//                        campagnetype en de tabel is leeg, of mist maanden met kosten, of telt per maand duidelijk minder
//                        kosten dan de campagnes van dat type (review 11 december 2026: een getter die stil leeg terugkomt,
//                        of een statusfilter dat gepauzeerde zoekwoorden wegliet, las anders als "volledig")
//   live_opgehaald       niet bewaard maar bij deze analyse live bij Google gelezen (de zoektermen van dezelfde maand vorig
//                        jaar in de maandanalyse, ZOEKTERMEN_VORIG_JAAR; besluit eigenaar 11 december 2026)
//   live_niet_gelukt     dat live lezen lukte niet (plafond, fout, geen koppeling): één vaste zin, geen gat van de sync
//
// Alleen account_jonger, niet_van_toepassing, google_levert_niet, bewaarregel en live_niet_gelukt mogen in een analyse
// als "niet beschikbaar" staan, en dan met hun zin. inhaal_loopt, mislukt en verdacht_leeg zijn een gat; een
// automatische analyse wacht daarop (lib/sync/volledigheid-lezen.ts, poortVoorAnalyse).
//
// NOOIT "niet van toepassing" ALS ER RIJEN STAAN (review 11 december 2026): een Shopping-account heeft zoektermen en
// vertoningsaandeel zonder één Search-campagne. De voorwaarde zegt alleen wanneer een LEGE tabel geen gat is.
//
// "GISTEREN AFGESLOTEN" IN DE TIJDZONE VAN HET ACCOUNT (afsluitOordeel): sinds de nachtsync per accounttijdzone
// (lib/sync/nacht-tijdzone.ts) synct een account in Los Angeles om 01:07 lokaal, 09:07 UTC. Een weekanalyse om 08:45
// UTC op maandag (het vaste venster van vóór 11 december 2026) las dan een zondag van een uur. Sinds die dag start de
// analysecron per account pas lokaal 03:00-07:00 na zijn nachtsync (lib/scheduler/sop-venster.ts); deze poort blijft de
// tweede laag, ook voor een handmatige run. De dagstand (google_dag_stand.tot) is de lokale datum VAN de sync, dus
// die zag dat niet; afsluitOordeel eist dat de laatste geslaagde sync lokaal NA de laatste dag van het analysevenster
// startte.
//
// ZUIVER EN ZONDER IMPORTS: scripts/check-datavolledig.mjs laadt dit bestand rechtstreeks (node haalt de typen eraf).
// Toets: lib/sync/__volledigheid_test.ts.

/** "maand": een kolom met de eerste van de maand; "week": week_start; "dag": google_dag_stand; "gebeurtenis": een tijdstip. */
export type Korrel = "maand" | "week" | "dag" | "gebeurtenis" | "momentopname";

/**
 * Wat het account heeft (kosten in het verwachte venster). `zoeken`: Search (zoekwoorden, RSA's); `zoektermen`: Search,
 * Shopping of PMax (search_term_view levert voor alle drie); `vertoningsaandeel`: Search of Shopping.
 */
export type Voorwaarde = "pmax" | "video" | "shopping" | "checkout" | "regio" | "zoeken" | "zoektermen" | "vertoningsaandeel";

export type Uitkomst =
  | "volledig" | "account_jonger" | "niet_van_toepassing" | "google_levert_niet" | "bewaarregel" | "inhaal_loopt" | "mislukt" | "verdacht_leeg"
  | "live_opgehaald" | "live_niet_gelukt";

/** De uitkomsten waarvoor een analyse "niet beschikbaar" mag zeggen (met de zin). */
export const ECHT_NIET_BESCHIKBAAR: readonly Uitkomst[] = ["account_jonger", "niet_van_toepassing", "google_levert_niet", "bewaarregel", "live_niet_gelukt"];

export interface DatasetVerwachting {
  tabel: string;
  label: string;
  korrel: Korrel;
  /** Volle maanden terug (plus de lopende), 0 voor een momentopname. */
  diepte: number;
  /** De datumkolom (maand, week_start, change_datetime); leeg voor dag (de stand) en momentopname. */
  datumkolom: string;
  voorwaarde?: Voorwaarde;
  /** Wat Google niet levert: de vaste zin. Met `altijd` is de hele dataset er niet (zonder diepte-oordeel). */
  googleGrens?: { zin: string; altijd?: boolean; dagenTerug?: number };
  /** Een bewuste bewaarregel van ons, in maanden. */
  bewaarMaanden?: number;
  /** Woorden waarmee een analyse naar deze dataset verwijst (de tekstpoort). Hele woorden (woordgrens), geen delen. */
  woorden: readonly string[];
  /**
   * De dekkingstoets (review 11 december 2026): in elke maand waarin campagnes van deze `typen` kosten hadden, horen er
   * rijen te staan; met `som` ook minstens SOM_DREMPEL van die kosten. `som` alleen waar de tabel ALLE kosten van die
   * typen hoort te dragen (advertentiegroepen, PMax-assetgroepen); niet bij zoekwoorden (dynamische zoekadvertenties en
   * zoekwoordloze matching hebben geen zoekwoord) en niet bij advertenties of producten.
   */
  dekking?: { typen: readonly string[]; som?: boolean };
  /** Een momentopname over een korter venster dan de diepte (de PMax-assets: de 13 maanden van de gewone sync). */
  vensterMaanden?: number;
  /**
   * De stand van de sync die zegt vanaf wanneer deze tabel het laatst GESLAAGD gevraagd is. Standaard historieVan voor
   * account en campagne en detailVan voor de rest; het uurschema per maand heeft een eigen stand (uurschemaVan).
   */
  stand?: "uurschemaVan";
}

/** De campagnetypes met advertentiegroepen (ad_group, ad_group_ad): alles behalve PMax, Smart, App en Hotel. */
const ADVERTENTIEGROEP_TYPEN: readonly string[] = ["SEARCH", "DISPLAY", "SHOPPING", "VIDEO", "DEMAND_GEN"];
/** De dekkingstoets met `som`: per maand minstens dit deel van de kosten van de campagnes van die typen. */
export const SOM_DREMPEL = 0.9;
/** Een maand telt in de dekkingstoets pas mee vanaf zoveel kosten bij de campagnes van die typen (valuta van het account). */
export const DEKKING_MIN_KOSTEN = 10;

/** De Google-datasets die een analyse leest. Eén tabel, getest. Diepte 24 = HISTORIE_MAANDEN (wekelijkse-laag.ts). */
export const VERWACHT: readonly DatasetVerwachting[] = [
  { tabel: "ads_account_monthly", label: "account per maand", korrel: "maand", diepte: 24, datumkolom: "month", woorden: ["maandcijfers", "jaar-op-jaar", "vorig jaar", "accountcijfers"] },
  { tabel: "ads_account_weekly", label: "account per week", korrel: "week", diepte: 24, datumkolom: "week_start", woorden: ["week", "weken", "weekcijfers"] },
  { tabel: "ads_campaign_monthly", label: "campagnes per maand", korrel: "maand", diepte: 24, datumkolom: "month", woorden: ["campagne", "campagnes"] },
  { tabel: "ads_account_daily", label: "account per dag", korrel: "dag", diepte: 24, datumkolom: "", woorden: ["dagcijfers", "per dag", "dagdata", "daily"] },
  { tabel: "ads_campaign_daily", label: "campagnes per dag", korrel: "dag", diepte: 24, datumkolom: "", woorden: ["dagcijfers", "per dag", "dagdata", "daily", "weekfeiten"] },
  { tabel: "ads_country_daily", label: "landen per dag", korrel: "dag", diepte: 24, datumkolom: "", woorden: ["land", "landen", "country", "countries"] },
  { tabel: "ads_region_daily", label: "regio's per dag", korrel: "dag", diepte: 24, datumkolom: "", voorwaarde: "regio", woorden: ["regio", "regio's", "region", "regions"] },
  { tabel: "google_ads_checkout_funnel_daily", label: "checkouttrechter per dag", korrel: "dag", diepte: 24, datumkolom: "", voorwaarde: "checkout", woorden: ["checkout", "trechter", "funnel", "winkelwagen"] },
  { tabel: "ads_campaign_impression_share", label: "vertoningsaandeel per maand", korrel: "maand", diepte: 24, datumkolom: "month", voorwaarde: "vertoningsaandeel", dekking: { typen: ["SEARCH", "SHOPPING"] }, woorden: ["vertoningsaandeel", "impression share", "impressieaandeel"] },
  { tabel: "ads_adgroup_monthly", label: "advertentiegroepen per maand", korrel: "maand", diepte: 24, datumkolom: "month", dekking: { typen: ADVERTENTIEGROEP_TYPEN, som: true }, woorden: ["advertentiegroep", "advertentiegroepen", "ad group", "ad groups"] },
  { tabel: "ads_keyword_performance_monthly", label: "zoekwoorden per maand", korrel: "maand", diepte: 24, datumkolom: "month", voorwaarde: "zoeken", dekking: { typen: ["SEARCH"] }, woorden: ["zoekwoord", "zoekwoorden", "keyword", "keywords", "kwaliteitsscore", "quality score"] },
  { tabel: "ads_device_performance_monthly", label: "apparaten per maand", korrel: "maand", diepte: 24, datumkolom: "month", woorden: ["apparaat", "apparaten", "device", "mobiel", "desktop"] },
  { tabel: "ads_network_performance_monthly", label: "netwerken per maand", korrel: "maand", diepte: 24, datumkolom: "month", woorden: ["netwerk", "netwerken", "network", "zoekpartners"] },
  { tabel: "ads_geo_performance_monthly", label: "locaties per maand", korrel: "maand", diepte: 24, datumkolom: "month", woorden: ["locatie", "locaties", "geo"] },
  { tabel: "ads_region_monthly", label: "regio's per maand", korrel: "maand", diepte: 24, datumkolom: "month", voorwaarde: "regio", woorden: ["regio", "regio's", "region", "regions"] },
  { tabel: "ads_creative_performance", label: "advertenties per maand", korrel: "maand", diepte: 24, datumkolom: "month", dekking: { typen: ADVERTENTIEGROEP_TYPEN }, woorden: ["advertentie", "advertenties", "creative", "creatives", "advertentieteksten"] },
  { tabel: "google_ads_rsa_assets", label: "RSA-assets per maand", korrel: "maand", diepte: 24, datumkolom: "month", voorwaarde: "zoeken", woorden: ["koppen", "headlines", "rsa", "rsa-assets"] },
  { tabel: "ads_audience_performance_monthly", label: "doelgroepen per maand", korrel: "maand", diepte: 24, datumkolom: "month", woorden: ["doelgroep", "doelgroepen", "audience", "audiences"] },
  { tabel: "ads_product_performance_monthly", label: "producten per maand", korrel: "maand", diepte: 24, datumkolom: "month", voorwaarde: "shopping", dekking: { typen: ["SHOPPING"] }, woorden: ["product", "producten", "productprestaties", "sku"] },
  { tabel: "google_ads_product_performance", label: "producten met labels per maand", korrel: "maand", diepte: 24, datumkolom: "date", voorwaarde: "shopping", dekking: { typen: ["SHOPPING"] }, woorden: ["product", "producten", "custom label", "custom labels", "productlabels"] },
  { tabel: "google_ads_checkout_funnel", label: "checkouttrechter per maand", korrel: "maand", diepte: 24, datumkolom: "date", voorwaarde: "checkout", woorden: ["checkout", "trechter", "funnel", "winkelwagen"] },
  { tabel: "ads_asset_group_performance_monthly", label: "PMax-assetgroepen per maand", korrel: "maand", diepte: 24, datumkolom: "month", voorwaarde: "pmax", dekking: { typen: ["PERFORMANCE_MAX"], som: true }, woorden: ["pmax", "performance max", "assetgroep", "assetgroepen", "asset group"] },
  { tabel: "ads_pmax_network_breakdown", label: "PMax per netwerk per maand", korrel: "maand", diepte: 24, datumkolom: "month", voorwaarde: "pmax", dekking: { typen: ["PERFORMANCE_MAX"] }, woorden: ["pmax", "performance max", "kanaalverdeling"] },
  { tabel: "ads_conversion_action_monthly", label: "conversieacties per maand", korrel: "maand", diepte: 24, datumkolom: "month", woorden: ["conversieactie", "conversieacties", "conversion action", "conversion actions"] },
  { tabel: "ads_country_monthly", label: "landen per maand", korrel: "maand", diepte: 24, datumkolom: "month", woorden: ["land", "landen", "country", "countries"] },
  // Het uurschema per maand (sinds 16 december 2026; jury maandrun 12 december 2026: "de volledigheidscontrole toetst die
  // tabel niet, en meldt toch 0 gaten"). period_end is de laatste dag van de maand (de lopende maand: de einddatum van de
  // sync); het bereik wordt per maand gelezen (maandBegin). Een oud totaal over 14 maanden (period_end de dag van die
  // sync) telt zo als één recente maand, en het begin mist: inhalen loopt, tot de eerste nacht met het uurschema per maand.
  { tabel: "ads_ad_schedule_performance", label: "uurschema per maand", korrel: "maand", diepte: 24, datumkolom: "period_end", stand: "uurschemaVan", woorden: ["uurschema", "dagdeel", "dagdelen", "ad schedule", "weekdag", "weekdagen", "tijdstip", "tijdstippen"] },
  { tabel: "ads_video_placements", label: "video- en PMax-plaatsingen per maand", korrel: "maand", diepte: 24, datumkolom: "month", voorwaarde: "video", woorden: ["plaatsing", "plaatsingen", "placement", "placements", "youtube"] },
  {
    tabel: "ads_search_terms_monthly", label: "zoektermen per maand", korrel: "maand", diepte: 24, datumkolom: "month", voorwaarde: "zoektermen", bewaarMaanden: 2,
    woorden: ["zoekterm", "zoektermen", "search term", "search terms", "zoekopdracht", "zoekopdrachten"],
  },
  {
    tabel: "ads_search_terms_wasteful", label: "verspillende zoektermen", korrel: "week", diepte: 24, datumkolom: "week_start", voorwaarde: "zoektermen", bewaarMaanden: 2,
    woorden: ["zoekterm", "zoektermen", "search term", "search terms", "verspilling"],
  },
  {
    tabel: "ads_pmax_search_terms_monthly", label: "PMax-zoektermen per maand", korrel: "maand", diepte: 24, datumkolom: "month", voorwaarde: "pmax", bewaarMaanden: 2,
    woorden: ["pmax-zoekterm", "pmax-zoektermen", "pmax search terms"],
  },
  {
    tabel: "ads_change_history", label: "wijzigingsgeschiedenis", korrel: "gebeurtenis", diepte: 24, datumkolom: "change_datetime",
    googleGrens: { zin: "Google geeft de wijzigingsgeschiedenis hoogstens 30 dagen terug; ouder is alleen wat wij sinds de eerste sync bewaren", dagenTerug: 30 },
    woorden: ["wijziging", "wijzigingen", "wijzigingsgeschiedenis", "change history", "aanpassingen", "auto-apply"],
  },
  {
    tabel: "ads_pmax_placements", label: "PMax-plaatsingen (group_placement_view)", korrel: "momentopname", diepte: 0, datumkolom: "", voorwaarde: "pmax",
    googleGrens: { zin: "Google levert voor Performance Max geen plaatsingen via group_placement_view; de PMax-plaatsingen staan met alleen vertoningen bij de videoplaatsingen (Google geeft daar geen kosten of conversies per plaatsing)", altijd: true },
    woorden: ["plaatsingskosten", "kosten per plaatsing"],
  },
  {
    tabel: "ads_pmax_search_categories", label: "PMax-zoekcategorieën (kosten)", korrel: "momentopname", diepte: 0, datumkolom: "", voorwaarde: "pmax",
    googleGrens: { zin: "Google levert geen kosten per PMax-zoekcategorie (alleen vertoningen, klikken en conversies), en per categorie alleen de vorige en de lopende maand", altijd: true },
    woorden: ["zoekcategorie", "zoekcategorieën", "search category", "search categories"],
  },
  {
    // Een totaal over het opgehaalde venster (geen reeks; kop van DETAIL_GETTERS in lib/sync/wekelijkse-laag.ts): alleen
    // aanwezigheid. De maandkolom wordt gelezen om te zien of er rijen zijn.
    tabel: "ads_pmax_asset_performance", label: "PMax-assets (totaal over het venster)", korrel: "momentopname", diepte: 0, datumkolom: "month", voorwaarde: "pmax",
    dekking: { typen: ["PERFORMANCE_MAX"] }, vensterMaanden: 13,
    woorden: ["pmax-asset", "pmax-assets", "assetprestaties", "asset performance"],
  },
];

export interface Bereik { van: string | null; tot: string | null }

export interface VolledigheidInvoer {
  /** De laatste afgesloten dag (gisteren), "YYYY-MM-DD". */
  eind: string;
  /** De eerste maand met kosten in ads_account_monthly ("YYYY-MM-01"), of null. */
  accountStart: string | null;
  /** Per tabel: de vroegste en laatste datum in de tabel (null: geen rijen of niet gelezen). */
  aanwezig: Readonly<Record<string, Bereik | null | undefined>>;
  /** google_dag_stand per tabel: [vanaf, tot]; null: geen stand of migratie 111 ontbreekt. */
  dagStand: Readonly<Record<string, Bereik | null | undefined>>;
  /** Wat het account heeft (uit ads_campaign_monthly, kosten in het verwachte venster; niet "nu actief"). */
  profiel: Readonly<Record<Voorwaarde, boolean>>;
  /** De laatste ophaal per tabel uit sync_runs.dataset_results; ontbreekt: onbekend. */
  laatsteOphaal?: Readonly<Record<string, { success: boolean; error?: string | null } | undefined>>;
  /** De bewaarregel van de zoektermen in maanden (2 tot een migratie hem verlengt). */
  zoektermBewaarMaanden?: number;
  /**
   * Vanaf wanneer de sync het laatst GESLAAGD heeft gevraagd (sync_runs, de rij van de maandlaag): historieVan voor
   * account en campagne, detailVan voor het detail. Is dat op of vóór het verwachte begin, dan is wat er staat alles
   * wat Google gaf: een begin later dan verwacht (nog geen campagnes op dat niveau) of een einde eerder (een gestopte
   * PMax) is dan geen gat.
   */
  historieVan?: string | null;
  detailVan?: string | null;
  /** Idem voor het uurschema per maand (de eigen stand `uurschemaVan` van de maandlaag, lib/sync/wekelijkse-laag.ts). */
  uurschemaVan?: string | null;
  /** Kosten per campagnetype per maand (ads_campaign_monthly, "YYYY-MM-01"): de dekkingstoets. Ontbreekt: geen toets. */
  kostenPerType?: Readonly<Record<string, Readonly<Record<string, number>>>>;
  /** Kosten per maand per tabel met een dekkingstoets ("YYYY-MM-01" -> som); ontbreekt een tabel: geen toets. */
  detailKosten?: Readonly<Record<string, Readonly<Record<string, number>> | undefined>>;
  /** De tijdzone van het account (customer.time_zone, `laag.tijdzone`) en de start van de laatste (deels) geslaagde run. */
  tijdzone?: string | null;
  laatsteSyncStart?: string | null;
}

/** Wat het account heeft, uit de campagnetypes met kosten in het verwachte venster. Zuiver; ook voor check-datavolledig.mjs. */
export function profielUitTypen(typen: ReadonlySet<string>, opts: { checkout: boolean; regio: boolean }): Record<Voorwaarde, boolean> {
  const heeft = (v: keyof typeof VOORWAARDE_TYPEN) => VOORWAARDE_TYPEN[v].some((x) => typen.has(x));
  return {
    pmax: heeft("pmax"),
    video: heeft("video"),
    shopping: heeft("shopping"),
    zoeken: heeft("zoeken"),
    zoektermen: heeft("zoektermen"),
    vertoningsaandeel: heeft("vertoningsaandeel"),
    checkout: opts.checkout,
    regio: opts.regio,
  };
}

/** De campagnetypes achter een voorwaarde (checkout en regio hangen niet aan een type). */
const VOORWAARDE_TYPEN = {
  pmax: ["PERFORMANCE_MAX"],
  video: ["VIDEO", "DEMAND_GEN", "PERFORMANCE_MAX"],
  shopping: ["SHOPPING", "PERFORMANCE_MAX"],
  zoeken: ["SEARCH"],
  zoektermen: ["SEARCH", "SHOPPING", "PERFORMANCE_MAX"],
  vertoningsaandeel: ["SEARCH", "SHOPPING"],
} as const satisfies Partial<Record<Voorwaarde, readonly string[]>>;

/** De tabellen met de historievraag (HISTORIE_DATASETS in wekelijkse-laag.ts); de rest van de maandtabellen is detail. */
const HISTORIE_TABELLEN = new Set(["ads_account_monthly", "ads_account_weekly", "ads_campaign_monthly"]);

export interface DatasetOordeel {
  tabel: string;
  label: string;
  uitkomst: Uitkomst;
  /** Het verwachte begin ("YYYY-MM-DD") en het verwachte einde. */
  verwacht: Bereik;
  /** Wat er staat. */
  aanwezig: Bereik;
  /** Eén zin voor de mens en voor het Databasis-blok. */
  zin: string;
  /** Alleen bij ZOEKTERMEN_VORIG_JAAR met live_opgehaald: de lezing bevatte ook Performance Max. */
  liveMetPmax?: boolean;
}

const MAANDEN_NL = ["jan", "feb", "mrt", "apr", "mei", "jun", "jul", "aug", "sep", "okt", "nov", "dec"];
function maandLabel(d: string): string {
  return `${MAANDEN_NL[Number(d.slice(5, 7)) - 1] ?? "?"} ${d.slice(0, 4)}`;
}
function dagLabel(d: string): string {
  return `${Number(d.slice(8, 10))} ${maandLabel(d)}`;
}
/** De 1e van de maand `n` maanden vóór die van `d`. */
export function maandTerugVan(d: string, n: number): string {
  const j = Number(d.slice(0, 4)), m = Number(d.slice(5, 7)) - 1 - n;
  const jj = j + Math.floor(m / 12), mm = ((m % 12) + 12) % 12;
  return `${jj}-${String(mm + 1).padStart(2, "0")}-01`;
}
function dagTerug(d: string, n: number): string {
  const t = Date.UTC(Number(d.slice(0, 4)), Number(d.slice(5, 7)) - 1, Number(d.slice(8, 10))) - n * 86_400_000;
  return new Date(t).toISOString().slice(0, 10);
}
/** De maandag van de week van `d`. */
function maandagVan(d: string): string {
  const t = new Date(`${d}T00:00:00Z`);
  const dag = (t.getUTCDay() + 6) % 7;
  return dagTerug(d, dag);
}
const s10 = (v: string | null | undefined) => (v ? String(v).slice(0, 10) : null);
/** De 1e van de maand van `d` ("YYYY-MM-DD"). */
const maandBegin = (d: string) => `${d.slice(0, 7)}-01`;

function periodeTekst(b: Bereik, korrel: Korrel): string {
  if (!b.van || !b.tot) return "geen rijen";
  if (korrel === "dag" || korrel === "gebeurtenis") return `${dagLabel(b.van)} t/m ${dagLabel(b.tot)}`;
  if (korrel === "week") return `week van ${dagLabel(b.van)} t/m week van ${dagLabel(b.tot)}`;
  return `${maandLabel(b.van)} t/m ${maandLabel(b.tot)}`;
}

/**
 * Het verwachte einde: de laatste periode die vol of lopend aanwezig hoort te zijn. Maand: de maand van gisteren
 * (wat de nacht van vandaag schreef). Week: de week van gisteren, maar een week zonder kosten heeft geen rij: we
 * eisen de week van 8 dagen terug. Dag: gisteren minus één dag speling voor de tijdzone van het account.
 */
function verwachtEinde(korrel: Korrel, eind: string): string {
  if (korrel === "maand") return `${eind.slice(0, 7)}-01`;
  if (korrel === "week") return maandagVan(dagTerug(eind, 8));
  return dagTerug(eind, 1);
}

/** Het oordeel voor één dataset. Zuiver. */
export function beoordeelDataset(v: DatasetVerwachting, inp: VolledigheidInvoer): DatasetOordeel {
  const ophaal = inp.laatsteOphaal?.[v.tabel];
  const bron = v.korrel === "dag" ? inp.dagStand[v.tabel] : inp.aanwezig[v.tabel];
  // Een maandtabel per maand: de 1e van de maand (het uurschema leest period_end, de laatste dag van de maand).
  const alsMaand = (d: string | null) => (d && v.korrel === "maand" ? maandBegin(d) : d);
  const aanwezig: Bereik = { van: alsMaand(s10(bron?.van)), tot: alsMaand(s10(bron?.tot)) };
  const heeftRijen = !!aanwezig.van && !!aanwezig.tot;
  const oordeel = (uitkomst: Uitkomst, verwacht: Bereik, zin: string): DatasetOordeel => ({ tabel: v.tabel, label: v.label, uitkomst, verwacht, aanwezig, zin });
  const gezegd = `${v.label}: ${periodeTekst(aanwezig, v.korrel)}`;

  // Alleen een LEGE tabel is "niet van toepassing": staan er rijen, dan heeft het account het blijkbaar wel. Voor de
  // dagopslag is de bron de stand (wat er gevraagd is), niet de rijen: daar geldt alleen de voorwaarde.
  if (v.voorwaarde && !inp.profiel[v.voorwaarde] && (v.korrel === "dag" || !heeftRijen)) {
    return oordeel("niet_van_toepassing", { van: null, tot: null }, `${v.label}: niet van toepassing (${VOORWAARDE_ZIN[v.voorwaarde]})`);
  }
  if (v.googleGrens?.altijd) return oordeel("google_levert_niet", { van: null, tot: null }, `${v.label}: ${v.googleGrens.zin}`);

  const vloer = v.korrel === "week" ? maandagVan(maandTerugVan(inp.eind, v.diepte)) : maandTerugVan(inp.eind, v.diepte);
  const accountBegin = inp.accountStart ? (v.korrel === "week" ? maandagVan(inp.accountStart) : inp.accountStart) : null;
  const verwachtVan = accountBegin && accountBegin > vloer ? accountBegin : vloer;
  const verwacht: Bereik = { van: verwachtVan, tot: verwachtEinde(v.korrel, inp.eind) };

  if (ophaal && !ophaal.success) {
    return oordeel("mislukt", verwacht, `${gezegd}; de laatste ophaal mislukte${ophaal.error ? ` (${String(ophaal.error).slice(0, 160)})` : ""}`);
  }

  // Een momentopname (een totaal over het venster): alleen of er iets staat.
  if (v.korrel === "momentopname") {
    if (heeftRijen) return oordeel("volledig", { van: null, tot: null }, `${v.label}: aanwezig`);
    // Verdacht leeg alleen als het account in het venster van de vraag kosten in dat type had (een PMax die 20 maanden
    // geleden stopte, valt buiten de 13 maanden van de PMax-assets); zonder kosten per type: het profiel.
    const vensterVan = v.vensterMaanden ? maandTerugVan(inp.eind, v.vensterMaanden) : null;
    const inVenster = inp.kostenPerType && v.dekking && vensterVan
      ? v.dekking.typen.some((t) => Object.entries(inp.kostenPerType![t] ?? {}).some(([m, k]) => m.slice(0, 10) >= vensterVan && Number(k) >= DEKKING_MIN_KOSTEN))
      : !!(v.voorwaarde && inp.profiel[v.voorwaarde]);
    if (ophaal?.success && inVenster) {
      return oordeel("verdacht_leeg", { van: null, tot: null }, `${v.label}: de vraag slaagde maar gaf niets, terwijl het account ${v.voorwaarde ? VOORWAARDE_HEEFT[v.voorwaarde] : "kosten in dat type"} had`);
    }
    return ophaal?.success
      ? oordeel("volledig", { van: null, tot: null }, `${v.label}: Google gaf geen rijen`)
      : oordeel("inhaal_loopt", { van: null, tot: null }, `${v.label}: nog geen rijen; de sync haalt ze op`);
  }

  // De wijzigingsgeschiedenis: Google geeft 30 dagen terug; volledig als wij die 30 dagen hebben (of meer).
  if (v.korrel === "gebeurtenis") {
    const grens = dagTerug(inp.eind, (v.googleGrens?.dagenTerug ?? 30) - 1);
    if (!heeftRijen) {
      return oordeel("google_levert_niet", verwacht, `${v.label}: geen wijzigingen in de laatste ${v.googleGrens?.dagenTerug ?? 30} dagen bewaard; ${v.googleGrens?.zin ?? ""}`);
    }
    const sinds = `bewaard sinds ${dagLabel(aanwezig.van!)}`;
    if (aanwezig.van! <= verwacht.van!) return oordeel("volledig", verwacht, `${gezegd}`);
    // Elke sync vraagt het hele venster dat Google geeft (getChangeHistoryVoorSync); een begin later dan 30 dagen terug
    // betekent dat er in die eerste dagen geen wijzigingen waren, niet dat er iets in te halen valt.
    const binnenGoogle = aanwezig.van! > grens ? ` (in de ${v.googleGrens?.dagenTerug ?? 30} dagen die Google geeft, waren er daarvoor geen wijzigingen)` : "";
    return oordeel("google_levert_niet", verwacht, `${v.label}: ${sinds}${binnenGoogle}; ${v.googleGrens?.zin ?? ""}`);
  }

  // De zoektermen: bewust maar zoveel maanden bewaard. Geen eis aan de laatste maand: een maand zonder klikken op een
  // zoekterm heeft geen rij. Een geslaagde ophaal zonder rijen is "geen zoektermen in de bewaarperiode".
  const bewaar = v.bewaarMaanden !== undefined ? (inp.zoektermBewaarMaanden ?? v.bewaarMaanden) : undefined;
  if (bewaar !== undefined) {
    const bewaarVan = v.korrel === "week" ? maandagVan(maandTerugVan(inp.eind, bewaar)) : maandTerugVan(inp.eind, bewaar);
    const regel = `bewust alleen de laatste ${bewaar} maanden bewaard (bewaarregel, privacyverklaring 2.3 en 7)`;
    if (!heeftRijen) {
      if (ophaal?.success) return oordeel("bewaarregel", { van: bewaarVan, tot: verwacht.tot }, `${v.label}: geen rijen in de bewaarperiode; ${regel}`);
      // Zonder ophaal in de run (ads_pmax_search_terms_monthly is een pakket1-eenheid en staat niet in dataset_results):
      // had het account in de bewaarperiode geen kosten in de typen achter de voorwaarde, dan valt er niets op te halen
      // (12 december 2026: een PMax die mei 2025 t/m feb 2026 liep, gaf "nog geen rijen; de sync haalt ze op"). Kosten
      // groter dan nul tellen (niet DEKKING_MIN_KOSTEN): een kleine PMax in de bewaarperiode blijft een gat tot er rijen
      // of een ophaal zijn. Zonder kostenPerType: niet te beoordelen, het oude gedrag.
      const typen: readonly string[] | undefined = v.dekking?.typen
        ?? (v.voorwaarde && v.voorwaarde in VOORWAARDE_TYPEN ? VOORWAARDE_TYPEN[v.voorwaarde as keyof typeof VOORWAARDE_TYPEN] : undefined);
      if (inp.kostenPerType && typen) {
        const vanM = bewaarVan.slice(0, 7);
        const kosten = typen.some((t) => Object.entries(inp.kostenPerType![t] ?? {}).some(([m, k]) => m.slice(0, 7) >= vanM && Number(k) > 0));
        if (!kosten) {
          const wat = v.voorwaarde ? VOORWAARDE_HEEFT[v.voorwaarde] : `kosten in ${typen.join(", ")}`;
          return oordeel("niet_van_toepassing", { van: bewaarVan, tot: verwacht.tot }, `${v.label}: niet van toepassing (geen ${wat} in de bewaarperiode van ${bewaar} maanden)`);
        }
      }
      return oordeel("inhaal_loopt", { van: bewaarVan, tot: verwacht.tot }, `${v.label}: nog geen rijen; de sync haalt ze op`);
    }
    return oordeel("bewaarregel", { van: bewaarVan, tot: verwacht.tot }, `${v.label}: ${regel}; aanwezig ${periodeTekst(aanwezig, v.korrel)}`);
  }

  const jonger = !!accountBegin && accountBegin > vloer;
  const metAccount = (zin: string) => (jonger ? `${zin} (het account begon in ${maandLabel(accountBegin!)})` : zin);

  // De dagopslag: [vanaf, tot] uit google_dag_stand is doorlopend gevuld (lib/sync/google-dagen.ts).
  if (v.korrel === "dag") {
    if (!heeftRijen) return oordeel("inhaal_loopt", verwacht, `${v.label}: de dagopslag is nog niet begonnen; de sync haalt hem in`);
    const beginOk = aanwezig.van! <= verwacht.van!, eindOk = aanwezig.tot! >= verwacht.tot!;
    if (beginOk && eindOk) return oordeel(jonger ? "account_jonger" : "volledig", verwacht, metAccount(gezegd));
    const wat: string[] = [];
    if (!eindOk) wat.push(`verwacht t/m ${dagLabel(verwacht.tot!)}`);
    if (!beginOk) wat.push(`verwacht vanaf ${dagLabel(verwacht.van!)}`);
    return oordeel("inhaal_loopt", verwacht, `${gezegd}; ${wat.join(", ")}: de sync haalt dit in (nieuwste eerst)`);
  }

  // Maand en week. Was de laatste geslaagde vraag tot het verwachte begin, dan is wat er staat wat Google gaf.
  const opgehaaldVan = v.stand === "uurschemaVan" ? inp.uurschemaVan ?? null
    : HISTORIE_TABELLEN.has(v.tabel) ? inp.historieVan ?? null : inp.detailVan ?? null;
  // De vraag begint op een datum (de vloer, de 1e van de maand); een week-dataset verwacht vanaf de maandag van die week.
  // Vergelijk dus de maandag van het begin van de vraag (review 11 december 2026: 2024-12-01 > maandag 2024-11-25, en
  // een oud account dat in augustus stopte bleef zo voor altijd "inhalen loopt").
  const opgehaaldVergelijk = opgehaaldVan && v.korrel === "week" ? maandagVan(opgehaaldVan.slice(0, 10)) : opgehaaldVan;
  const volOpgehaald = !!opgehaaldVergelijk && opgehaaldVergelijk <= verwacht.van! && ophaal?.success === true;
  const verwachtHeeft = !!v.voorwaarde && inp.profiel[v.voorwaarde];
  if (!heeftRijen) {
    if (volOpgehaald && verwachtHeeft) {
      // De vraag slaagde en gaf niets, terwijl het account kosten in dat type had: geen "volledig" (review 11 december 2026).
      return oordeel("verdacht_leeg", verwacht, `${v.label}: de vraag slaagde maar gaf geen rijen, terwijl het account ${VOORWAARDE_HEEFT[v.voorwaarde!]} had`);
    }
    return volOpgehaald
      ? oordeel(jonger ? "account_jonger" : "volledig", verwacht, metAccount(`${v.label}: Google gaf voor ${maandLabel(verwacht.van!)} t/m ${maandLabel(verwacht.tot!)} geen rijen`))
      : oordeel("inhaal_loopt", verwacht, `${v.label}: nog geen rijen; de sync haalt ze in`);
  }
  const eindOk = aanwezig.tot! >= verwacht.tot!;
  const beginOk = aanwezig.van! <= verwacht.van!;
  if (volOpgehaald || (eindOk && beginOk)) {
    const dekking = dekkingsGat(v, inp, verwacht);
    if (dekking) return oordeel("verdacht_leeg", verwacht, `${gezegd}; ${dekking}`);
    const extra = volOpgehaald && (!beginOk || !eindOk) ? "; daarbuiten gaf Google geen rijen" : "";
    return oordeel(jonger ? "account_jonger" : "volledig", verwacht, metAccount(`${gezegd}${extra}`));
  }
  const wat: string[] = [];
  if (!beginOk) wat.push(`verwacht vanaf ${maandLabel(verwacht.van!)}`);
  if (!eindOk) wat.push(`verwacht t/m ${maandLabel(verwacht.tot!)}`);
  return oordeel("inhaal_loopt", verwacht, `${gezegd}; ${wat.join(", ")}: de sync haalt dit in`);
}

/**
 * De dekkingstoets (DatasetVerwachting.dekking): de eerste maand in het verwachte venster waarin de campagnes van de
 * typen kosten hadden en de tabel geen rijen heeft, of (met `som`) minder dan SOM_DREMPEL van die kosten draagt. null:
 * geen gat, of geen gegevens om te toetsen. Zuiver.
 */
function dekkingsGat(v: DatasetVerwachting, inp: VolledigheidInvoer, verwacht: Bereik): string | null {
  const detail = inp.detailKosten?.[v.tabel];
  if (!v.dekking || !inp.kostenPerType || !detail) return null;
  const perMaand = new Map<string, number>();
  for (const t of v.dekking.typen) {
    for (const [maand, kosten] of Object.entries(inp.kostenPerType[t] ?? {})) {
      const m = maand.slice(0, 10);
      if (m < verwacht.van! || m > verwacht.tot!) continue;
      perMaand.set(m, (perMaand.get(m) ?? 0) + (Number(kosten) || 0));
    }
  }
  const zonder: string[] = [];
  const te_weinig: string[] = [];
  for (const [maand, kosten] of [...perMaand].sort((a, b) => a[0].localeCompare(b[0]))) {
    if (kosten < DEKKING_MIN_KOSTEN) continue;
    const som = Number(detail[maand] ?? 0);
    if (!(maand in detail)) zonder.push(maand);
    else if (v.dekking.som && som < kosten * SOM_DREMPEL) te_weinig.push(`${maandLabel(maand)} ${Math.round((som / kosten) * 100)}%`);
  }
  const typen = v.dekking.typen.map((t) => t.toLowerCase()).join("/");
  if (zonder.length > 0) {
    return `geen rijen in ${zonder.length} ${zonder.length === 1 ? "maand" : "maanden"} met kosten in ${typen}-campagnes (${zonder.slice(0, 4).map(maandLabel).join(", ")}${zonder.length > 4 ? ", ..." : ""}); de sync haalt dit opnieuw op`;
  }
  if (te_weinig.length > 0) {
    return `per maand minder kosten dan de ${typen}-campagnes (${te_weinig.slice(0, 4).join(", ")}${te_weinig.length > 4 ? ", ..." : ""} van de campagnekosten); de sync haalt dit opnieuw op`;
  }
  return null;
}

/** "PMax-kosten" voor de zin bij een verdacht lege tabel. */
const VOORWAARDE_HEEFT: Record<Voorwaarde, string> = {
  pmax: "Performance Max-kosten",
  video: "video-, Demand Gen- of Performance Max-kosten",
  shopping: "Shopping- of Performance Max-kosten",
  checkout: "een ingestelde checkouttrechter",
  regio: "kosten in de VS",
  zoeken: "Search-kosten",
  zoektermen: "Search-, Shopping- of Performance Max-kosten",
  vertoningsaandeel: "Search- of Shopping-kosten",
};

const VOORWAARDE_ZIN: Record<Voorwaarde, string> = {
  pmax: "geen Performance Max-kosten in de laatste 24 maanden",
  video: "geen video-, Demand Gen- of Performance Max-kosten in de laatste 24 maanden",
  shopping: "geen Shopping- of Performance Max-kosten in de laatste 24 maanden",
  checkout: "geen checkouttrechter ingesteld",
  regio: "geen kosten in een land met regio's (VS)",
  zoeken: "geen Search-kosten in de laatste 24 maanden",
  zoektermen: "geen Search-, Shopping- of Performance Max-kosten in de laatste 24 maanden",
  vertoningsaandeel: "geen Search- of Shopping-kosten in de laatste 24 maanden",
};

/** Alle oordelen. Zuiver. */
export function beoordeelVolledigheid(inp: VolledigheidInvoer, verwacht: readonly DatasetVerwachting[] = VERWACHT): DatasetOordeel[] {
  return verwacht.map((v) => beoordeelDataset(v, inp));
}

/** Een gat dat de sync dicht (of een mislukte ophaal): dan is de data niet compleet. */
export function isGat(o: DatasetOordeel): boolean {
  // live_opgehaald en live_niet_gelukt zijn nooit een gat: de sync bewaart die zoektermen bewust niet.
  return o.uitkomst === "inhaal_loopt" || o.uitkomst === "mislukt" || o.uitkomst === "verdacht_leeg";
}

// ── Per cadans: wat een analyse nodig heeft ─────────────────────────────────────────────────────────────────────────

export type Cadans =
  | "weekly" | "biweekly" | "monthly" | "second_opinion"
  // De losse Google-analyses en de synthese (review 11 december 2026): het Databasis-blok en de tekstpoort, geen
  // automatische start (googleTekstPoort in lib/sync/volledigheid-lezen.ts).
  | "search_terms" | "quality_score" | "rsa_insights" | "impression_share" | "bid_strategy" | "budget_allocation"
  | "period_evaluation" | "cross_channel_synthesis";

/** De naam van het afsluitoordeel (afsluitOordeel): geen tabel, wel een regel in het Databasis-blok en de poort. */
export const AFGESLOTEN = "sync_afgesloten";

/**
 * De zoektermen van dezelfde maand vorig jaar (geen tabel): de maandanalyse leest ze live bij Google en bewaart ze niet
 * (besluit eigenaar 11 december 2026; lib/analysis/maand-v3/zoektermen-vorig-jaar.ts). Het oordeel komt pas na die
 * lezing (zoektermenVorigJaarOordeel) en is nooit een gat: "live opgehaald" of "live niet gelukt".
 */
export const ZOEKTERMEN_VORIG_JAAR = "zoektermen_vorig_jaar";
/**
 * De zoektermtabellen waarvoor de live lezing van vorig jaar geldt (campaign_search_term_view, alle campagnetypen). De
 * PMax-tabel alleen als de lezing PMax meenam (liveMetPmax): zonder PMax-kant "nu" laat de vergelijking PMax weg.
 */
const VORIG_JAAR_LIVE_TABELLEN = new Set(["ads_search_terms_monthly", "ads_search_terms_wasteful"]);
const vorigJaarLiveVoor = (tabel: string, vorigJaar: DatasetOordeel): boolean =>
  VORIG_JAAR_LIVE_TABELLEN.has(tabel) || (tabel === "ads_pmax_search_terms_monthly" && vorigJaar.liveMetPmax === true);
/** Een zin over vorig jaar (de live lezing), smaller dan OUDER_PATROON: "ouder dan twee maanden" blijft de bewaarregel. */
const VORIG_JAAR_BRON = String.raw`\b(vorig(e)?\s+jaar|jaar-op-jaar|jaar\s+op\s+jaar|een\s+jaar\s+eerder|last\s+year|year-over-year|year\s+over\s+year|a\s+year\s+earlier)\b`;
const VORIG_JAAR_PATROON = new RegExp(VORIG_JAAR_BRON, "i");
/** Alle zoektermtabellen (ook PMax): in een zin over hun vorig jaar hoort "vorig jaar" bij de zoektermen, niet bij de accountcijfers. */
const ZOEKTERM_TABELLEN = new Set([...VORIG_JAAR_LIVE_TABELLEN, "ads_pmax_search_terms_monthly"]);

/** Het oordeel over de zoektermen van vorig jaar na de live lezing. `zin`: de vaste zin bij niet gelukt. Zuiver. */
export function zoektermenVorigJaarOordeel(
  uitkomst: { ok: true; maand: string; termen: number; metPmax: boolean } | { ok: false; maand: string; zin: string },
): DatasetOordeel {
  const label = "zoektermen van dezelfde maand vorig jaar";
  const bereik: Bereik = { van: `${uitkomst.maand}-01`, tot: `${uitkomst.maand}-01` };
  if (uitkomst.ok) {
    return {
      tabel: ZOEKTERMEN_VORIG_JAAR, label, uitkomst: "live_opgehaald", verwacht: bereik, aanwezig: bereik, liveMetPmax: uitkomst.metPmax,
      zin: `${label} (${maandLabel(`${uitkomst.maand}-01`)}): live bij Google opgehaald voor deze analyse, niet bewaard (${uitkomst.termen} ${uitkomst.termen === 1 ? "zoekterm" : "zoektermen"} met klikken; ${uitkomst.metPmax ? "met" : "zonder"} Performance Max)`,
    };
  }
  return { tabel: ZOEKTERMEN_VORIG_JAAR, label, uitkomst: "live_niet_gelukt", verwacht: bereik, aanwezig: { van: null, tot: null }, zin: `${label} (${maandLabel(`${uitkomst.maand}-01`)}): ${uitkomst.zin}` };
}

/**
 * De tabellen van VERWACHT die de MAANDANALYSE niet leest, met de reden (jury maandrun 12 december 2026, punt 9: "benodigde
 * tabellen ook lezen, of uit BENODIGD halen"). Een gat hierin houdt een automatische maandrun dus niet meer tegen. De
 * toets (lib/sync/__uurschema_maand_test.ts) legt elke andere tabel van BENODIGD.monthly naast de leesketen van de
 * maandroute: een tabel die de maandanalyse eist, moet ze ook lezen.
 */
export const MAAND_LEEST_NIET: Readonly<Record<string, string>> = {
  ads_account_daily: "de maandanalyse rekent op maanden (ads_account_monthly); de dagen van het account voegen daar niets aan toe",
  ads_country_daily: "de landen per maand (ads_country_monthly) dekken de maandanalyse",
  ads_region_daily: "de regio's per maand (ads_region_monthly) dekken de maandanalyse",
  google_ads_checkout_funnel_daily: "de checkouttrechter per maand (google_ads_checkout_funnel) dekt de maandanalyse",
  ads_geo_performance_monthly: "de landen per maand (ads_country_monthly) komen uit dezelfde vraag (getGeoPerformanceByMonth) en dekken de maandanalyse; de locaties zelf leest ze niet",
  // google_ads_rsa_assets en ads_video_placements stonden hier tot 16 december 2026 als "nog niet aangesloten"; de maandroute
  // roept laadRsaAssets en laadVideoPlaatsingen nu aan (stap 8 en 12, en het feitenblad), dus eist de maandanalyse ze weer.
};

/** De datasets die een cadans leest; een gat daarin houdt een automatische run tegen. Elke cadans eist ook AFGESLOTEN. */
export const BENODIGD: Readonly<Record<Cadans, readonly string[]>> = {
  weekly: [AFGESLOTEN, "ads_account_weekly", "ads_campaign_monthly", "ads_account_monthly", "ads_campaign_daily", "ads_campaign_impression_share", "ads_search_terms_wasteful"],
  biweekly: [AFGESLOTEN, "ads_account_monthly", "ads_campaign_monthly", "ads_adgroup_monthly", "ads_device_performance_monthly", "ads_search_terms_monthly"],
  monthly: [AFGESLOTEN, ...VERWACHT.map((v) => v.tabel).filter((t) => !(t in MAAND_LEEST_NIET)), ZOEKTERMEN_VORIG_JAAR],
  second_opinion: [
    AFGESLOTEN, "ads_account_monthly", "ads_campaign_monthly", "ads_keyword_performance_monthly", "ads_search_terms_monthly", "google_ads_rsa_assets",
    "ads_change_history", "ads_campaign_impression_share", "ads_asset_group_performance_monthly", "ads_conversion_action_monthly", "ads_pmax_asset_performance",
  ],
  search_terms: [AFGESLOTEN, "ads_search_terms_monthly", "ads_keyword_performance_monthly", "ads_campaign_monthly", "ads_country_monthly", "ads_creative_performance"],
  quality_score: [AFGESLOTEN, "ads_keyword_performance_monthly"],
  rsa_insights: [AFGESLOTEN, "google_ads_rsa_assets", "ads_creative_performance"],
  impression_share: [AFGESLOTEN, "ads_campaign_impression_share", "ads_campaign_monthly"],
  bid_strategy: [AFGESLOTEN, "ads_campaign_monthly", "ads_account_monthly"],
  budget_allocation: [AFGESLOTEN, "ads_campaign_monthly", "ads_campaign_impression_share"],
  period_evaluation: [AFGESLOTEN, "ads_account_monthly", "ads_campaign_monthly"],
  cross_channel_synthesis: [AFGESLOTEN, "ads_account_monthly", "ads_campaign_monthly"],
};

/**
 * De laatste dag die een cadans afgesloten nodig heeft, bij gisteren `eind`: de week- en tweewekelijkse analyse de
 * laatste zondag (de laatste volle week), de maandanalyse de laatste dag van de vorige maand, de Second Opinion gisteren.
 * Zuiver.
 */
export function laatsteNodigeDag(cadans: Cadans, eind: string): string {
  if (cadans === "weekly" || cadans === "biweekly") return dagTerug(eind, new Date(`${eind}T00:00:00Z`).getUTCDay());
  if (cadans === "monthly") return dagTerug(`${dagTerug(eind, -1).slice(0, 7)}-01`, 1);
  return eind;
}

/** De lokale datum (YYYY-MM-DD) van `iso` in `tz`; null bij een ongeldige datum of tijdzone. */
function lokaleDatum(iso: string, tz: string): string | null {
  const t = Date.parse(iso);
  if (!Number.isFinite(t)) return null;
  try {
    return new Intl.DateTimeFormat("en-CA", { timeZone: tz, year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date(t));
  } catch {
    return null;
  }
}

/**
 * "Gisteren afgesloten" in de tijdzone van het account (zie de kop): de laatste (deels) geslaagde sync moet lokaal NA de
 * laatste dag die de cadans nodig heeft (laatsteNodigeDag) gestart zijn; anders telt die dag nog niet als vol. null als
 * de tijdzone of de laatste sync onbekend is (dan geldt alleen de dagstand, zoals vóór de nachtsync per tijdzone).
 * Zuiver.
 */
export function afsluitOordeel(inp: VolledigheidInvoer, cadans: Cadans): DatasetOordeel | null {
  if (!inp.tijdzone || !inp.laatsteSyncStart) return null;
  const syncDag = lokaleDatum(inp.laatsteSyncStart, inp.tijdzone);
  if (!syncDag) return null;
  const nodig = laatsteNodigeDag(cadans, inp.eind);
  const afgesloten = dagTerug(syncDag, 1);
  const verwacht: Bereik = { van: null, tot: nodig };
  const aanwezig: Bereik = { van: null, tot: afgesloten };
  const label = "laatste afgesloten dag";
  if (afgesloten >= nodig) {
    return { tabel: AFGESLOTEN, label, uitkomst: "volledig", verwacht, aanwezig, zin: `${label}: ${dagLabel(afgesloten)} (tijdzone van het account, ${inp.tijdzone})` };
  }
  return {
    tabel: AFGESLOTEN, label, uitkomst: "inhaal_loopt", verwacht, aanwezig,
    zin: `${label}: ${dagLabel(afgesloten)} in de tijdzone van het account (${inp.tijdzone}); ${dagLabel(nodig)} is daar pas na de volgende nachtsync (01:00-03:00 lokaal) volledig`,
  };
}

export interface Startbesluit {
  /** Een automatische run mag starten. */
  automatisch: boolean;
  /** De gaten in de benodigde datasets (leeg als alles compleet is). */
  gaten: DatasetOordeel[];
  /** Eén regel voor bovenaan een handmatige run, of null. */
  regel: string | null;
}

/** Mag een analyse van deze cadans starten? Zuiver. */
export function analyseStartbesluit(oordelen: readonly DatasetOordeel[], cadans: Cadans): Startbesluit {
  const nodig = new Set(BENODIGD[cadans]);
  const gaten = oordelen.filter((o) => nodig.has(o.tabel) && isGat(o));
  return {
    automatisch: gaten.length === 0,
    gaten,
    regel: gaten.length === 0 ? null : `Nog niet compleet: ${gaten.map((g) => g.zin).join("; ")}.`,
  };
}

// ── Het Databasis-blok voor de prompt ───────────────────────────────────────────────────────────────────────────────

/**
 * Eén blok uit code: per benodigde dataset de periode en de uitkomst. Het model krijgt zo nooit een gat zonder reden,
 * en weet wat er WEL staat. Zuiver.
 */
export function databasisBlok(oordelen: readonly DatasetOordeel[], cadans: Cadans): string {
  const nodig = new Set(BENODIGD[cadans]);
  const regels = oordelen.filter((o) => nodig.has(o.tabel)).map((o) => `- ${o.zin} [${UITKOMST_LABEL[o.uitkomst]}]`);
  return [
    "## Databasis (uit de database, door code bepaald)",
    "Per dataset wat er staat. Zeg nooit dat data ontbreekt of niet beschikbaar is, behalve bij [niet van toepassing], [Google levert dit niet], [bewaarregel], [account jonger] of [live niet gelukt], en noem dan precies deze reden. Bij [inhalen loopt], [ophalen mislukt] of [verdacht leeg]: noem de dataset met deze regel, trek geen conclusie uit het ontbrekende deel. [live opgehaald]: niet bewaard, wel voor deze analyse bij Google gelezen; gebruik het.",
    ...regels,
  ].join("\n");
}

export const UITKOMST_LABEL: Readonly<Record<Uitkomst, string>> = {
  volledig: "volledig",
  account_jonger: "account jonger",
  niet_van_toepassing: "niet van toepassing",
  google_levert_niet: "Google levert dit niet",
  bewaarregel: "bewaarregel",
  inhaal_loopt: "inhalen loopt",
  mislukt: "ophalen mislukt",
  verdacht_leeg: "verdacht leeg",
  live_opgehaald: "live opgehaald",
  live_niet_gelukt: "live niet gelukt",
};

// ── De tekstpoort: "data ontbreekt" alleen waar het waar is ─────────────────────────────────────────────────────────

/** Zinnen die zeggen dat data ontbreekt (NL en EN). */
export const ONTBREEKT_PATROON =
  /\b(data|gegevens|cijfers)\s+(ontbreek\w*|ontbraken|ontbrak|niet\s+beschikbaar|onvolledig)|\b(ontbrekende|onvolledige)\s+(data|gegevens|cijfers)|\bgeen\s+(data|gegevens|cijfers)\b|\bniet\s+beschikbaar\b|\bontbreekt\b|\bmissing\s+data\b|\bno\s+data\b|\bdata\s+(is|are)\s+(missing|unavailable|incomplete)|\bnot\s+available\b|\bincomplete\s+data\b/i;

/** Een zin die over een oudere periode gaat (de bewaarregel): "ouder dan", "vorig jaar", "historie", ... */
const OUDER_PATROON = /\b(ouder|oudere|eerder|eerdere|langer|historie|historische?|vorig(e)?\s+jaar|jaar-op-jaar|twee\s+maanden|2\s+maanden|bewaar\w*|older|earlier|retention|history|historical|last\s+year|year-over-year)\b/i;

export interface OntbreektBevinding {
  zin: string;
  /** De datasets waar de zin naar verwijst (leeg: algemeen). */
  datasets: string[];
  reden: string;
}

/** Waar de zin dit woord als heel woord noemt: [begin, eind) per keer. */
function plekken(zin: string, woord: string): Array<[number, number]> {
  const veilig = woord.toLowerCase().replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return [...zin.matchAll(new RegExp(`(?<![\\p{L}\\p{N}])${veilig}(?![\\p{L}\\p{N}])`, "giu"))].map((m) => [m.index ?? 0, (m.index ?? 0) + m[0].length]);
}

/**
 * De oordelen waarvan de zin een woord noemt. Een woord dat alleen BINNEN een langer woord van een andere dataset staat
 * ("plaatsing" in "kosten per plaatsing"), telt voor die andere: de langere uitdrukking is preciezer. Zuiver.
 */
function genoemdeOordelen(zin: string, oordelen: readonly DatasetOordeel[]): DatasetOordeel[] {
  const per = oordelen.map((o) => ({ o, p: (VERWACHT.find((v) => v.tabel === o.tabel)?.woorden ?? []).flatMap((w) => plekken(zin, w)) }));
  return per.filter(({ o, p }) => p.length > 0 && p.some(([b, e]) => !per.some((x) => x.o.tabel !== o.tabel && x.p.some(([b2, e2]) => b2 <= b && e2 >= e && e2 - b2 > e - b))))
    .map(({ o }) => o);
}

/** Noemt de zin dit woord als HEEL woord (Unicode-woordgrens; "land" niet in "landingspagina" of "Nederland")? */
export function noemtWoord(zin: string, woord: string): boolean {
  return plekken(zin, woord).length > 0;
}

/**
 * De zinnen van een tekst. Ook na een vet label dat op een punt eindigt ("**Stap 12, Checkout.** Werkwijze A: ...", jury
 * maandrun 19 december 2026, punt 3): zonder die grens was het label deel van de eerste zin, noemde die zin via de
 * stapnaam datasets die er wel zijn, en verving de poort de hele zin met de kop erbij.
 */
function zinnenVan(tekst: string): string[] {
  return tekst.split(/(?<=[.!?](?:\*\*)?)\s+|\n+/).map((z) => z.trim()).filter(Boolean);
}

/** Een vet label vooraan ("**Dekking:** ", "> **Stap 8, Advertenties.** "): dat blijft altijd staan. */
const LABEL_VOORAAN = /^(?:>\s*)?\*\*[^*\n]{1,120}\*\*\s*/;

/**
 * De zinnen die "data ontbreekt" zeggen terwijl dat niet (precies) waar is. Een zin die een dataset noemt (als heel
 * woord), mag alleen als ELKE genoemde dataset het echt niet heeft (ECHT_NIET_BESCHIKBAAR: niet van toepassing, Google levert het
 * niet, bewaarregel, account jonger). Bij een gat dat de sync dicht ("inhalen loopt", "ophalen mislukt") is "geen data"
 * niet waar: er staat een deel, en de juiste zin is die uit het Databasis-blok. Een zin zonder herkenbare dataset ("er
 * is geen data voor een volledig beeld") is nooit precies genoeg en wordt altijd vervangen door wat er echt niet is.
 * Zuiver.
 */
export function onterechteOntbreekt(tekst: string, oordelen: readonly DatasetOordeel[], cadans: Cadans, opties: PoortOpties = {}): OntbreektBevinding[] {
  const nodig = new Set(BENODIGD[cadans]);
  const relevant = oordelen.filter((o) => nodig.has(o.tabel));
  const vorigJaar = relevant.find((o) => o.tabel === ZOEKTERMEN_VORIG_JAAR);
  const uit: OntbreektBevinding[] = [];
  for (const heleZin of zinnenVan(tekst)) {
    // Het label vooraan hoort niet bij de bewering (en noemt via een stapnaam soms datasets die er wel zijn).
    const zin = heleZin.replace(LABEL_VOORAAN, "");
    if (!zin || !ONTBREEKT_PATROON.test(zin) || zin.startsWith("[Databasis:")) continue;
    // Tekst die de code zelf schrijft over wat DEZE analyse niet bekeek ("Niet bekeken: geen data voor deze stap."): een
    // feit over de run, geen bewering van het model over de data (jury 19 december 2026, punt 3).
    if (opties.vrij?.(zin)) continue;
    // De bewaarregel met rijen (de zoektermen van de laatste twee maanden staan er): alleen "ouder is er niet" is waar,
    // niet "zoektermen ontbreken" (review 11 december 2026). Gaat de zin over VORIG JAAR en las de maandanalyse die
    // zoektermen live (ZOEKTERMEN_VORIG_JAAR), dan beslist die lezing: opgehaald is "ontbreekt" onwaar, niet gelukt waar.
    const overVorigJaar = (o: DatasetOordeel) => !!vorigJaar && vorigJaarLiveVoor(o.tabel, vorigJaar) && VORIG_JAAR_PATROON.test(zin);
    const echt = (o: DatasetOordeel) => overVorigJaar(o)
      ? vorigJaar!.uitkomst === "live_niet_gelukt"
      : ECHT_NIET_BESCHIKBAAR.includes(o.uitkomst) && !(o.uitkomst === "bewaarregel" && !!o.aanwezig.van && !OUDER_PATROON.test(zin));
    let genoemd = genoemdeOordelen(zin, oordelen);
    // "Zoektermen van vorig jaar ...": na de live lezing hoort "vorig jaar" bij de zoektermen, niet bij de accountcijfers
    // (ads_account_monthly heeft "vorig jaar" als woord). Zonder live lezing ongewijzigd.
    if (vorigJaar && VORIG_JAAR_PATROON.test(zin) && genoemd.some((o) => ZOEKTERM_TABELLEN.has(o.tabel))) {
      const zonder = genoemdeOordelen(zin.replace(new RegExp(VORIG_JAAR_BRON, "gi"), " "), oordelen);
      if (zonder.length > 0) genoemd = zonder;
    }
    if (genoemd.length > 0) {
      // Alleen door als ELKE genoemde dataset het echt niet heeft (review 11 december 2026): "het jaar-op-jaar beeld
      // staat nog niet vast: data van vorig jaar ontbreekt" noemde ook de regio's (via "staat") en kwam zo door.
      if (genoemd.every(echt)) continue;
      const redenen = [...new Set(genoemd.map((o) => (overVorigJaar(o) ? vorigJaar!.zin : o.zin)))];
      uit.push({ zin, datasets: genoemd.map((o) => o.tabel), reden: redenen.join("; ") });
    } else {
      const niet = relevant.filter((o) => o.uitkomst !== "volledig");
      uit.push({ zin, datasets: [], reden: niet.length > 0 ? niet.map((o) => o.zin).join("; ") : "alle benodigde Google-data is aanwezig" });
    }
  }
  return uit;
}

/**
 * Vervangt elke onterechte "data ontbreekt"-zin door de regel uit het Databasis-blok. Zuiver.
 */
export function poortOntbreekt(tekst: string, oordelen: readonly DatasetOordeel[], cadans: Cadans, opties: PoortOpties = {}): { tekst: string; vervangen: OntbreektBevinding[] } {
  const vervangen = onterechteOntbreekt(tekst, oordelen, cadans, opties);
  let uit = tekst;
  // Alleen de bewering zelf: een vet label ervoor ("**Stap 12, ...**", "**Dekking:**") blijft staan (zie zinnenVan).
  for (const b of vervangen) uit = uit.replace(b.zin, `[Databasis: ${b.reden}.]`);
  return { tekst: uit, vervangen };
}

/** Opties van de tekstpoort. */
export interface PoortOpties {
  /** Zinnen die de code zelf schrijft (een feit over de run): die blijven, wat ze ook zeggen. */
  vrij?: (zin: string) => boolean;
}

/**
 * Voor een controlepunt dat "Niet beoordeeld" kreeg (de Second Opinion): de reden uit de Databasis voor de bronnen
 * die niet volledig zijn, of null als alle bekende bronnen volledig zijn (dan lag het niet aan ontbrekende data).
 * Zuiver.
 */
export function databasisRedenVoorBronnen(bronnen: readonly string[], oordelen: readonly DatasetOordeel[]): string | null {
  const zinnen = oordelen.filter((o) => bronnen.includes(o.tabel) && o.uitkomst !== "volledig").map((o) => o.zin);
  return zinnen.length > 0 ? zinnen.join("; ") : null;
}
