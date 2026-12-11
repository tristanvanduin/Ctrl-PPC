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
//
// Alleen de eerste vijf mogen in een analyse als "niet beschikbaar" staan, en dan met hun zin. De laatste twee zijn
// een gat dat de sync dicht; een automatische analyse wacht daarop (lib/sync/volledigheid-lezen.ts, analyseMagStarten).
//
// ZUIVER EN ZONDER IMPORTS: scripts/check-datavolledig.mjs laadt dit bestand rechtstreeks (node haalt de typen eraf).
// Toets: lib/sync/__volledigheid_test.ts.

/** "maand": een kolom met de eerste van de maand; "week": week_start; "dag": google_dag_stand; "gebeurtenis": een tijdstip. */
export type Korrel = "maand" | "week" | "dag" | "gebeurtenis" | "momentopname";

export type Voorwaarde = "pmax" | "video" | "shopping" | "checkout" | "regio" | "zoeken";

export type Uitkomst =
  | "volledig" | "account_jonger" | "niet_van_toepassing" | "google_levert_niet" | "bewaarregel" | "inhaal_loopt" | "mislukt";

/** De uitkomsten waarvoor een analyse "niet beschikbaar" mag zeggen (met de zin). */
export const ECHT_NIET_BESCHIKBAAR: readonly Uitkomst[] = ["account_jonger", "niet_van_toepassing", "google_levert_niet", "bewaarregel"];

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
  /** Woorden waarmee een analyse naar deze dataset verwijst (de tekstpoort). */
  woorden: readonly string[];
}

/** De Google-datasets die een analyse leest. Eén tabel, getest. Diepte 24 = HISTORIE_MAANDEN (wekelijkse-laag.ts). */
export const VERWACHT: readonly DatasetVerwachting[] = [
  { tabel: "ads_account_monthly", label: "account per maand", korrel: "maand", diepte: 24, datumkolom: "month", woorden: ["account", "maandcijfers", "jaar-op-jaar", "vorig jaar"] },
  { tabel: "ads_account_weekly", label: "account per week", korrel: "week", diepte: 24, datumkolom: "week_start", woorden: ["week", "weken", "weekcijfers"] },
  { tabel: "ads_campaign_monthly", label: "campagnes per maand", korrel: "maand", diepte: 24, datumkolom: "month", woorden: ["campagne", "campagnes"] },
  { tabel: "ads_account_daily", label: "account per dag", korrel: "dag", diepte: 24, datumkolom: "", woorden: ["dagcijfers", "per dag", "dagdata", "daily"] },
  { tabel: "ads_campaign_daily", label: "campagnes per dag", korrel: "dag", diepte: 24, datumkolom: "", woorden: ["dagcijfers", "per dag", "dagdata", "daily", "weekfeiten"] },
  { tabel: "ads_country_daily", label: "landen per dag", korrel: "dag", diepte: 24, datumkolom: "", woorden: ["land", "landen", "country"] },
  { tabel: "ads_region_daily", label: "regio's per dag", korrel: "dag", diepte: 24, datumkolom: "", voorwaarde: "regio", woorden: ["regio", "regio's", "staat", "staten", "region"] },
  { tabel: "google_ads_checkout_funnel_daily", label: "checkouttrechter per dag", korrel: "dag", diepte: 24, datumkolom: "", voorwaarde: "checkout", woorden: ["checkout", "trechter", "funnel", "winkelwagen"] },
  { tabel: "ads_campaign_impression_share", label: "vertoningsaandeel per maand", korrel: "maand", diepte: 24, datumkolom: "month", voorwaarde: "zoeken", woorden: ["vertoningsaandeel", "impression share", "impressieaandeel"] },
  { tabel: "ads_adgroup_monthly", label: "advertentiegroepen per maand", korrel: "maand", diepte: 24, datumkolom: "month", woorden: ["advertentiegroep", "advertentiegroepen", "ad group", "ad groups"] },
  { tabel: "ads_keyword_performance_monthly", label: "zoekwoorden per maand", korrel: "maand", diepte: 24, datumkolom: "month", voorwaarde: "zoeken", woorden: ["zoekwoord", "zoekwoorden", "keyword", "keywords", "kwaliteitsscore", "quality score"] },
  { tabel: "ads_device_performance_monthly", label: "apparaten per maand", korrel: "maand", diepte: 24, datumkolom: "month", woorden: ["apparaat", "apparaten", "device", "mobiel", "desktop"] },
  { tabel: "ads_network_performance_monthly", label: "netwerken per maand", korrel: "maand", diepte: 24, datumkolom: "month", woorden: ["netwerk", "netwerken", "network", "zoekpartners"] },
  { tabel: "ads_geo_performance_monthly", label: "locaties per maand", korrel: "maand", diepte: 24, datumkolom: "month", woorden: ["locatie", "locaties", "geo"] },
  { tabel: "ads_region_monthly", label: "regio's per maand", korrel: "maand", diepte: 24, datumkolom: "month", voorwaarde: "regio", woorden: ["regio", "regio's", "staat", "staten", "region"] },
  { tabel: "ads_creative_performance", label: "advertenties per maand", korrel: "maand", diepte: 24, datumkolom: "month", woorden: ["advertentie", "advertenties", "creative", "creatives", "advertentieteksten"] },
  { tabel: "google_ads_rsa_assets", label: "RSA-assets per maand", korrel: "maand", diepte: 24, datumkolom: "month", voorwaarde: "zoeken", woorden: ["asset", "assets", "koppen", "headlines", "rsa"] },
  { tabel: "ads_audience_performance_monthly", label: "doelgroepen per maand", korrel: "maand", diepte: 24, datumkolom: "month", woorden: ["doelgroep", "doelgroepen", "audience", "audiences"] },
  { tabel: "ads_product_performance_monthly", label: "producten per maand", korrel: "maand", diepte: 24, datumkolom: "month", voorwaarde: "shopping", woorden: ["product", "producten", "shopping", "sku"] },
  { tabel: "google_ads_checkout_funnel", label: "checkouttrechter per maand", korrel: "maand", diepte: 24, datumkolom: "date", voorwaarde: "checkout", woorden: ["checkout", "trechter", "funnel", "winkelwagen"] },
  { tabel: "ads_asset_group_performance_monthly", label: "PMax-assetgroepen per maand", korrel: "maand", diepte: 24, datumkolom: "month", voorwaarde: "pmax", woorden: ["pmax", "performance max", "assetgroep", "assetgroepen", "asset group"] },
  { tabel: "ads_pmax_network_breakdown", label: "PMax per netwerk per maand", korrel: "maand", diepte: 24, datumkolom: "month", voorwaarde: "pmax", woorden: ["pmax", "performance max", "kanaalverdeling"] },
  { tabel: "ads_video_placements", label: "video- en PMax-plaatsingen per maand", korrel: "maand", diepte: 24, datumkolom: "month", voorwaarde: "video", woorden: ["plaatsing", "plaatsingen", "placement", "placements", "youtube"] },
  {
    tabel: "ads_search_terms_monthly", label: "zoektermen per maand", korrel: "maand", diepte: 24, datumkolom: "month", voorwaarde: "zoeken", bewaarMaanden: 2,
    woorden: ["zoekterm", "zoektermen", "search term", "search terms", "zoekopdracht", "zoekopdrachten"],
  },
  {
    tabel: "ads_search_terms_wasteful", label: "verspillende zoektermen", korrel: "week", diepte: 24, datumkolom: "week_start", voorwaarde: "zoeken", bewaarMaanden: 2,
    woorden: ["zoekterm", "zoektermen", "search term", "search terms", "verspilling"],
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
    woorden: ["zoekcategorie", "zoekcategorieën", "search categor"],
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
}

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
  const aanwezig: Bereik = { van: s10(bron?.van), tot: s10(bron?.tot) };
  const heeftRijen = !!aanwezig.van && !!aanwezig.tot;
  const oordeel = (uitkomst: Uitkomst, verwacht: Bereik, zin: string): DatasetOordeel => ({ tabel: v.tabel, label: v.label, uitkomst, verwacht, aanwezig, zin });
  const gezegd = `${v.label}: ${periodeTekst(aanwezig, v.korrel)}`;

  if (v.voorwaarde && !inp.profiel[v.voorwaarde]) {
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
      return ophaal?.success
        ? oordeel("bewaarregel", { van: bewaarVan, tot: verwacht.tot }, `${v.label}: geen rijen in de bewaarperiode; ${regel}`)
        : oordeel("inhaal_loopt", { van: bewaarVan, tot: verwacht.tot }, `${v.label}: nog geen rijen; de sync haalt ze op`);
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
  const opgehaaldVan = HISTORIE_TABELLEN.has(v.tabel) ? inp.historieVan ?? null : inp.detailVan ?? null;
  const volOpgehaald = !!opgehaaldVan && opgehaaldVan <= verwacht.van! && ophaal?.success === true;
  if (!heeftRijen) {
    return volOpgehaald
      ? oordeel(jonger ? "account_jonger" : "volledig", verwacht, metAccount(`${v.label}: Google gaf voor ${maandLabel(verwacht.van!)} t/m ${maandLabel(verwacht.tot!)} geen rijen`))
      : oordeel("inhaal_loopt", verwacht, `${v.label}: nog geen rijen; de sync haalt ze in`);
  }
  const eindOk = aanwezig.tot! >= verwacht.tot!;
  const beginOk = aanwezig.van! <= verwacht.van!;
  if (volOpgehaald || (eindOk && beginOk)) {
    const extra = volOpgehaald && (!beginOk || !eindOk) ? "; daarbuiten gaf Google geen rijen" : "";
    return oordeel(jonger ? "account_jonger" : "volledig", verwacht, metAccount(`${gezegd}${extra}`));
  }
  const wat: string[] = [];
  if (!beginOk) wat.push(`verwacht vanaf ${maandLabel(verwacht.van!)}`);
  if (!eindOk) wat.push(`verwacht t/m ${maandLabel(verwacht.tot!)}`);
  return oordeel("inhaal_loopt", verwacht, `${gezegd}; ${wat.join(", ")}: de sync haalt dit in`);
}

const VOORWAARDE_ZIN: Record<Voorwaarde, string> = {
  pmax: "geen Performance Max-kosten in de laatste 24 maanden",
  video: "geen video-, Demand Gen- of Performance Max-kosten in de laatste 24 maanden",
  shopping: "geen Shopping- of Performance Max-kosten in de laatste 24 maanden",
  checkout: "geen checkouttrechter ingesteld",
  regio: "geen kosten in een land met regio's (VS)",
  zoeken: "geen Search-kosten in de laatste 24 maanden",
};

/** Alle oordelen. Zuiver. */
export function beoordeelVolledigheid(inp: VolledigheidInvoer, verwacht: readonly DatasetVerwachting[] = VERWACHT): DatasetOordeel[] {
  return verwacht.map((v) => beoordeelDataset(v, inp));
}

/** Een gat dat de sync dicht (of een mislukte ophaal): dan is de data niet compleet. */
export function isGat(o: DatasetOordeel): boolean {
  return o.uitkomst === "inhaal_loopt" || o.uitkomst === "mislukt";
}

// ── Per cadans: wat een analyse nodig heeft ─────────────────────────────────────────────────────────────────────────

export type Cadans = "weekly" | "biweekly" | "monthly" | "second_opinion";

/** De datasets die een cadans leest; een gat daarin houdt een automatische run tegen. */
export const BENODIGD: Readonly<Record<Cadans, readonly string[]>> = {
  weekly: ["ads_account_weekly", "ads_campaign_monthly", "ads_account_monthly", "ads_campaign_daily", "ads_campaign_impression_share", "ads_search_terms_wasteful"],
  biweekly: ["ads_account_monthly", "ads_campaign_monthly", "ads_adgroup_monthly", "ads_device_performance_monthly", "ads_search_terms_monthly"],
  monthly: VERWACHT.map((v) => v.tabel),
  second_opinion: ["ads_account_monthly", "ads_campaign_monthly", "ads_keyword_performance_monthly", "ads_search_terms_monthly", "google_ads_rsa_assets", "ads_change_history", "ads_campaign_impression_share", "ads_asset_group_performance_monthly"],
};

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
    "Per dataset wat er staat. Zeg nooit dat data ontbreekt of niet beschikbaar is, behalve bij [niet van toepassing], [Google levert dit niet], [bewaarregel] of [account jonger], en noem dan precies deze reden. Bij [inhalen loopt] of [ophalen mislukt]: noem de dataset met deze regel, trek geen conclusie uit het ontbrekende deel.",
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
};

// ── De tekstpoort: "data ontbreekt" alleen waar het waar is ─────────────────────────────────────────────────────────

/** Zinnen die zeggen dat data ontbreekt (NL en EN). */
export const ONTBREEKT_PATROON =
  /\b(data|gegevens|cijfers)\s+(ontbreek\w*|ontbraken|ontbrak|niet\s+beschikbaar|onvolledig)|\b(ontbrekende|onvolledige)\s+(data|gegevens|cijfers)|\bgeen\s+(data|gegevens|cijfers)\b|\bniet\s+beschikbaar\b|\bontbreekt\b|\bmissing\s+data\b|\bno\s+data\b|\bdata\s+(is|are)\s+(missing|unavailable|incomplete)|\bnot\s+available\b|\bincomplete\s+data\b/i;

export interface OntbreektBevinding {
  zin: string;
  /** De datasets waar de zin naar verwijst (leeg: algemeen). */
  datasets: string[];
  reden: string;
}

function zinnenVan(tekst: string): string[] {
  return tekst.split(/(?<=[.!?])\s+|\n+/).map((z) => z.trim()).filter(Boolean);
}

/**
 * De zinnen die "data ontbreekt" zeggen terwijl dat niet (precies) waar is. Een zin die een dataset noemt, mag alleen als
 * minstens één genoemde dataset het echt niet heeft (ECHT_NIET_BESCHIKBAAR: niet van toepassing, Google levert het
 * niet, bewaarregel, account jonger). Bij een gat dat de sync dicht ("inhalen loopt", "ophalen mislukt") is "geen data"
 * niet waar: er staat een deel, en de juiste zin is die uit het Databasis-blok. Een zin zonder herkenbare dataset ("er
 * is geen data voor een volledig beeld") is nooit precies genoeg en wordt altijd vervangen door wat er echt niet is.
 * Zuiver.
 */
export function onterechteOntbreekt(tekst: string, oordelen: readonly DatasetOordeel[], cadans: Cadans): OntbreektBevinding[] {
  const nodig = new Set(BENODIGD[cadans]);
  const relevant = oordelen.filter((o) => nodig.has(o.tabel));
  const echt = (o: DatasetOordeel) => ECHT_NIET_BESCHIKBAAR.includes(o.uitkomst);
  const uit: OntbreektBevinding[] = [];
  for (const zin of zinnenVan(tekst)) {
    if (!ONTBREEKT_PATROON.test(zin) || zin.startsWith("[Databasis:")) continue;
    const klein = zin.toLowerCase();
    const genoemd = oordelen.filter((o) => (VERWACHT.find((v) => v.tabel === o.tabel)?.woorden ?? []).some((w) => klein.includes(w)));
    if (genoemd.length > 0) {
      if (genoemd.some(echt)) continue;
      uit.push({ zin, datasets: genoemd.map((o) => o.tabel), reden: genoemd.map((o) => o.zin).join("; ") });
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
export function poortOntbreekt(tekst: string, oordelen: readonly DatasetOordeel[], cadans: Cadans): { tekst: string; vervangen: OntbreektBevinding[] } {
  const vervangen = onterechteOntbreekt(tekst, oordelen, cadans);
  let uit = tekst;
  for (const b of vervangen) uit = uit.replace(b.zin, `[Databasis: ${b.reden}.]`);
  return { tekst: uit, vervangen };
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
