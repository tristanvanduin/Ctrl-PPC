// De WEKELIJKSE LAAG en de MAANDLAAG van de Google-sync (stap 2 van het sync-advies, 10 december 2026).
//
// WAAROM. De nachtsync vroeg elke nacht per account alles opnieuw op, ook wat bijna nooit verandert: de
// uitsluitingen (565.867 rijen, elke nacht vervangen), de advertenties (eindadres, status), de afbeeldingsassets en
// de lijst van conversieacties. Dat zijn ~6-8 verzoeken per account per nacht (~197-220 bij 29 accounts), van een
// quotum van 2.880 per dag voor het hele platform (lib/sync/quotum.ts, open vraag A6). De rekenregel: één Search- of
// SearchStream-verzoek is één operatie, ongeacht het aantal velden of rijen ("irrespective of the number of
// batches", developers.google.com/google-ads/api/docs/best-practices/quotas). Besparen kan dus alleen door minder
// VERZOEKEN, niet door kleinere antwoorden.
//
// NIET IN DEZE LAAG: de campagne-instellingen (ads_campaign_metadata: budget, biedstrategie, doel, serving status).
// Die worden ELKE NACHT opgehaald (1 verzoek, +1 bij een portfoliostrategie). change_status kent geen
// BIDDING_STRATEGY (het doel van een portfoliostrategie) en meldt geen serving status die vanzelf verandert
// (einddatum voorbij, ENDED); de weekanalyse bouwt Budget vs. Vraag en de biedstrategieroute hun acties op deze
// tabel (review stap "Weeklaag", punt 3 en 8). Kosten: ~25 operaties per nacht van de besparing.
//
// DE WEKELIJKSE LAAG (deze eenheden, WEKELIJKSE_EENHEDEN). Een eenheid wordt opgehaald als:
//   1. eerste     er is geen stand (nooit opgehaald, of de stand is niet te lezen): altijd ophalen;
//   2. alles      een eerste sync of een handmatige "alles"-sync (SyncOptions.volledig; de knop op het dashboard);
//   3. weekdag    de vaste weekdag van dit account (weekdagVanKlant: een hash van client_id, zodat de accounts
//                 over de zeven nachten verdeeld zijn en niet allemaal op één nacht vallen), en de laatste
//                 volledige ophaal is ouder dan 20 uur (een handmatige sync eerder die dag telt);
//   4. verouderd  de laatste volledige ophaal is 7 dagen of ouder (de weekdagnacht werd gemist);
//   4b. maandbegin alleen een eenheid met `maandbegin` (de PMax-zoektermen): elke nacht in de eerste MAANDBEGIN_DAGEN
//                 dagen van de maand (UTC), ouder dan 20 uur, zodat de vorige maand (de focusmaand) compleet binnen is;
//   5. mislukt    de vorige poging van die eenheid mislukte;
//   6. wijziging  change_status of change_event meldt sinds de laatste volledige ophaal een wijziging in een soort
//                 onderdeel waar de eenheid van afhangt (WEKELIJKSE_EENHEDEN[].soorten en .gebeurtenissen).
// Anders blijft de opgeslagen stand staan en zegt de run dat (DatasetResult.overgeslagen, met de datum).
//
// DE POORT (change_status, lib/api/google-ads.ts getGewijzigdeSoorten). Eén verzoek, ALLEEN als er na 1-5 nog een
// eenheid over is om over te slaan die change_status dekt; op de weekdagnacht en bij een eerste of "alles"-sync dus
// niet, en ook niet als alleen de conversieacties over zijn. Waarom change_status naast change_event: change_event
// bevat geen wijzigingen uit Google Ads Editor ("Fetching Google Ads Editor changes using the change_event report is
// not supported ... use the change status resource instead", developers.google.com/google-ads/api/docs/change-event)
// en kent SHARED_SET en CAMPAIGN_SHARED_SET niet. change_status gaat 90 dagen terug, eist een LIMIT van hoogstens
// 10.000 en geeft per onderdeel alleen de laatste wijziging (developers.google.com/google-ads/api/docs/change-status;
// velden en enumwaarden: developers.google.com/google-ads/api/fields/v23/change_status, ongewijzigd in v26). Faalt de
// poort, of komt hij op het plafond van 10.000 rijen, dan wordt alles opgehaald (liever een operatie te veel dan een
// stille oude stand). De tijd in change_status is die van het account (customer.time_zone), niet UTC: een
// wijziging telt daarom als hij na (laatste ophaal - TIJDZONE_MARGE_UUR) valt. Een wijziging vlak vóór de ophaal
// kan zo hooguit één keer een extra ophaal geven.
//
// ONBEKENDE SOORTEN. "The Google Ads API can return rows with an UNKNOWN resource type value for earlier API
// versions, meaning that the type is supported in a later version" (developers.google.com/google-ads/api/docs/
// change-status). De poort filtert daarom met NOT IN op de soorten waar geen eenheid van afhangt
// (WIJZIGINGSSOORTEN_ZONDER_EENHEID), niet met IN op de soorten die we kennen: UNKNOWN en elke nieuwe soort komen zo
// vanzelf mee, zonder op UNKNOWN te filteren (de referentie zegt niet dat dat kan). Een soort die niet in de
// v23-lijst staat (UNKNOWN, of iets nieuws) maakt elke eenheid oud.
//
// CHANGE_EVENT (de wijzigingsgeschiedenis, die de sync elke nacht toch ophaalt: 0 operaties extra). Hij wordt nu
// VÓÓR het plan opgehaald, zodat zijn soorten meetellen. Eén soort die change_status niet kent: AD (het bewerken van
// een advertentie: eindadres, tekst, afbeeldingen), die google_ads_ad_meta en google_ads_image_assets oud maakt. Is
// de wijzigingsgeschiedenis niet volledig tot de vorige ophaal (mislukt, of afgekapt op het paginaplafond met de
// oudste rij nog na de grens), dan worden de eenheden met zo'n soort opgehaald.
//
// WAT GEEN VAN BEIDE DEKT: het aan- of afkoppelen van de uitsluitingslijst op ACCOUNTNIVEAU (customer_negative_criterion:
// geen soort in change_status, niet in change_event). Dat staat dus hoogstens tot de volgende weekdag (7 dagen) oud;
// de inhoud van die lijst wijzigen (SHARED_SET, shared_criterion) dekt change_status wel. De lijst van
// conversieacties: geen resourcesoort; alleen wekelijks ververst, plus direct als de maandcijfers per actie een
// actie noemen die we nog niet kennen (lib/sync/conversieacties.ts). Sinds pakket 1 (10 december 2026) ook de
// doelgroeplijsten (user_list) en de productcatalogus (shopping_product): geen soort in change_status, dus alleen
// wekelijks; de zoekwoordinventaris wel (AD_GROUP_CRITERION).
//
// DE MAANDLAAG (planMaandvenster). De 14 maanden prestaties per maand (de maandreeksen per account en campagne en de
// weekreeks van het account 24 maanden: DE HISTORIE, planHistorie, verderop): elke nacht alleen de lopende en de vorige
// maand, verlengd met het CONVERSIEVENSTER (conversieVensterDagen: het langste click_through_lookback_window_days van
// de geselecteerde, anders de primaire acties in ads_conversion_actions, migratie 127; anders 30 dagen; hoogstens 90):
// een conversie telt bij de maand van de klik en kan tot het eind van het conversievenster binnenkomen. NIET
// client_settings.conversion_lag_days: dat is de rapportagevertraging (standaard 3), geen conversievenster. De
// afgesloten maanden daarvóór op de weekdagnacht, na 7 dagen, bij een eerste of "alles"-sync, als de
// conversieselectie of de checkoutindeling veranderde (dan kloppen de oude maanden niet meer), en na een nacht waarin
// een maandvraag MISLUKTE (noteerLaag: dan is de maandlaag niet vers, ook niet als ads_account_monthly slaagde).
// BESPARING IN OPERATIES: NUL. Elke maandvraag blijft één verzoek; alleen de antwoorden (zoektermen: tot 68.000 rijen
// per nacht voor één account) en het schrijfwerk worden kleiner. Tabellen die een TOTAAL over het venster bewaren
// (PMax-assets, -plaatsingen) houden elke nacht het volle venster: een kort venster zou hun betekenis veranderen. Het
// uurschema en de videoplaatsingen staan sinds 16 en 11 december 2026 per maand (UURSCHEMA_GETTER, DETAIL_GETTERS).
//
// DE STAND (leesLaagStand). Geen nieuwe tabel: elke run schrijft per eenheid in sync_runs.dataset_results wanneer
// die eenheid laatst VOLLEDIG is opgehaald (`laag.volledigOp`), ook als hij werd overgeslagen (dan de oude datum),
// en voor de maandlaag op de rij van ads_account_monthly ook de conversieselectie. De lezer neemt per eenheid de
// nieuwste datum uit de laatste runs. Een run van vóór deze laag (zonder `laag`) telt als volledige ophaal op zijn
// startmoment als de dataset slaagde: toen werd alles elke nacht opgehaald. Is de stand niet te lezen, dan is er
// geen stand en wordt alles opgehaald.
//
// WIE HET LEEST. De nachtsync en elke andere sync (lib/sync/orchestrator.ts); de datastand (lib/sync/datastand.ts,
// laagstandVoorKlant, in GET /api/sync); de maandanalyse (het feitenblad noemt per bron de datum, bronStanden in
// lib/analysis/maand-v3/feitenblad.ts); de landingspagina-audit (de stand van de eindadressen). Zonder enige
// geregistreerde Google-sync (demo, toets-*, terugtest) noemen ze niets: bronStandenVoorLezer. Quotum: kop van
// lib/sync/quotum.ts. Toets: lib/sync/__wekelijkse_laag_test.ts.

import type { SupabaseClient } from "@supabase/supabase-js";

/** De eenheden van de wekelijkse laag: de naam is die van de dataset in sync_runs.dataset_results. */
export type WekelijkseEenheid =
  | "ads_negative_keywords"
  | "google_ads_ad_meta"
  | "google_ads_image_assets"
  | "ads_conversion_actions"
  // Pakket 1 (stap 3 van het sync-advies, 10 december 2026; lib/sync/pakket1.ts; migratie 135, GEDRAAID op 10 december 2026): drie
  // nieuwe standen, elk één verzoek. Zonder migratie 135 haalt de sync ze niet op (0 operaties, beperkte modus).
  | "ads_keyword_inventaris"
  | "ads_user_lists"
  | "ads_shopping_products"
  // Review pakket 1, punt 8: de PMax-zoektermen niet elke nacht maar wekelijks, en verplicht in de eerste
  // MAANDBEGIN_DAGEN dagen van de maand (de maandanalyse leest de focusmaand, de vorige maand).
  | "ads_pmax_search_terms_monthly"
  // Auto-Apply (besluit eigenaar 11 december 2026, lib/analysis/auto-apply.ts; migratie 141, NIET GEDRAAID): de
  // abonnementen op automatisch toegepaste aanbevelingen, één verzoek per week. Zonder 141: 0 operaties.
  | "ads_auto_apply_abonnementen";

export interface EenheidDefinitie {
  /** Voor het feitenblad en de datastand. */
  label: string;
  /** change_status.resource_type-waarden die deze eenheid oud maken. Leeg: change_status dekt hem niet. */
  soorten: readonly string[];
  /** change_event.change_resource_type-waarden die change_status niet kent en deze eenheid oud maken (AD). */
  gebeurtenissen: readonly string[];
  /** Verzoeken bij een volledige ophaal (voor de quotumrekening in de kop van lib/sync/quotum.ts). */
  verzoeken: string;
  /** Ook elke nacht in de eerste MAANDBEGIN_DAGEN dagen van de maand (UTC), zodat de vorige maand compleet binnen is. */
  maandbegin?: boolean;
}

/**
 * Per eenheid de soorten onderdelen uit change_status (en change_event). CAMPAIGN staat overal: de opgeslagen rijen
 * dragen de campagnenaam en hangen van de campagnestatus af (uitsluitingen alleen van ENABLED en PAUSED campagnes),
 * dus een hernoemde of verwijderde campagne maakt elke eenheid oud. De campagne-instellingen staan hier niet: die
 * worden elke nacht opgehaald (kop).
 */
export const WEKELIJKSE_EENHEDEN: Record<WekelijkseEenheid, EenheidDefinitie> = {
  ads_negative_keywords: { label: "uitsluitingen", soorten: ["CAMPAIGN", "AD_GROUP", "AD_GROUP_CRITERION", "CAMPAIGN_CRITERION", "SHARED_SET", "CAMPAIGN_SHARED_SET"], gebeurtenissen: [], verzoeken: "3 tot 5" },
  google_ads_ad_meta: { label: "advertenties (type, eindadres, status)", soorten: ["CAMPAIGN", "AD_GROUP", "AD_GROUP_AD"], gebeurtenissen: ["AD"], verzoeken: "1" },
  google_ads_image_assets: { label: "afbeeldingsassets", soorten: ["CAMPAIGN", "AD_GROUP", "AD_GROUP_AD", "AD_GROUP_ASSET", "ASSET"], gebeurtenissen: ["AD"], verzoeken: "1" },
  ads_conversion_actions: { label: "instellingen van de conversieacties", soorten: [], gebeurtenissen: [], verzoeken: "1" },
  // De zoekwoordinventaris: een zoekwoord is een AD_GROUP_CRITERION; status en naam van de groep en de campagne staan
  // op elke rij. De kwaliteitsscore zelf verandert zonder wijziging (Google herberekent hem): die is dus hoogstens een
  // week oud, en de maandreeks komt uit metrics.historical_* (elke nacht).
  ads_keyword_inventaris: { label: "zoekwoordinventaris (status, beoordeling, kwaliteitsscore)", soorten: ["CAMPAIGN", "AD_GROUP", "AD_GROUP_CRITERION"], gebeurtenissen: [], verzoeken: "1" },
  // Doelgroeplijsten: user_list heeft geen soort in change_status (COMBINED_AUDIENCE is iets anders), en de grootte
  // verandert vanzelf. Alleen wekelijks.
  ads_user_lists: { label: "doelgroeplijsten (soort, grootte, lidmaatschap)", soorten: [], gebeurtenissen: [], verzoeken: "1" },
  // De productcatalogus: komt uit Merchant Center, dus geen soort in change_status. Alleen wekelijks, en alleen voor
  // een account met Shopping of Performance Max (lib/sync/pakket1.ts, heeftProductcampagne).
  ads_shopping_products: { label: "productcatalogus (status, issues, labels, prijs)", soorten: [], gebeurtenissen: [], verzoeken: "0 of 1" },
  // De PMax-zoektermen (campaign_search_term_view): cijfers, geen stand, dus geen soort in change_status. De maandanalyse
  // leest alleen de focusmaand; die is compleet na de eerste dagen van de volgende maand (maandbegin).
  ads_pmax_search_terms_monthly: { label: "zoektermen van Performance Max (met kosten)", soorten: [], gebeurtenissen: [], verzoeken: "0 of 1", maandbegin: true },
  // Auto-Apply: recommendation_subscription heeft geen soort in change_status (en geen in change_event), dus alleen
  // wekelijks. Wie Auto-Apply aanzet, ziet het dus hoogstens een week later; de wijzigingen die Auto-Apply DOET, staan
  // wel elke nacht in de wijzigingsgeschiedenis (client_type GOOGLE_ADS_RECOMMENDATIONS_SUBSCRIPTION).
  ads_auto_apply_abonnementen: { label: "Auto-Apply-instellingen (automatisch toegepaste aanbevelingen)", soorten: [], gebeurtenissen: [], verzoeken: "1" },
};

export const WEKELIJKSE_EENHEID_NAMEN = Object.keys(WEKELIJKSE_EENHEDEN) as WekelijkseEenheid[];

/** De eenheden van pakket 1 (migratie 135): alleen opgehaald als hun tabel er is (lib/sync/pakket1.ts). */
export const PAKKET1_EENHEDEN: readonly WekelijkseEenheid[] = ["ads_keyword_inventaris", "ads_user_lists", "ads_shopping_products", "ads_pmax_search_terms_monthly", "ads_auto_apply_abonnementen"];

/** De soorten van change_status waar een eenheid van afhangt. */
export const WEKELIJKS_WIJZIGINGSSOORTEN: readonly string[] = [...new Set(WEKELIJKSE_EENHEID_NAMEN.flatMap((e) => WEKELIJKSE_EENHEDEN[e].soorten))].sort();

/**
 * ChangeStatusResourceType in v23 (en ongewijzigd in v26), letterlijk uit "Data Type ENUM" van
 * change_status.resource_type: https://developers.google.com/google-ads/api/fields/v23/change_status en
 * https://developers.google.com/google-ads/api/fields/v26/change_status (gelezen 10 december 2026). De enumtoets
 * (lib/api/__gaql_enums_test.ts) legt hem naast zijn eigen momentopname.
 */
export const CHANGE_STATUS_SOORTEN_V23: readonly string[] = [
  "AD_GROUP", "AD_GROUP_AD", "AD_GROUP_ASSET", "AD_GROUP_BID_MODIFIER", "AD_GROUP_CRITERION", "AD_GROUP_FEED", "ASSET", "ASSET_GROUP",
  "ASSET_SET", "CAMPAIGN", "CAMPAIGN_ASSET", "CAMPAIGN_ASSET_SET", "CAMPAIGN_BUDGET", "CAMPAIGN_CRITERION", "CAMPAIGN_FEED",
  "CAMPAIGN_SHARED_SET", "COMBINED_AUDIENCE", "CUSTOMER_ASSET", "FEED", "FEED_ITEM", "SHARED_SET", "UNKNOWN", "UNSPECIFIED",
];

/**
 * De soorten die de poort met NOT IN uitsluit: bekend in v23 en v26, en geen eenheid hangt ervan af. Bewust zonder de
 * FEED-soorten (feeds zijn uitgefaseerd; verdwijnt zo'n waarde uit een latere versie, dan zou een NOT IN erop de hele
 * vraag ongeldig maken, BAD_ENUM_CONSTANT) en zonder UNKNOWN en UNSPECIFIED. Wat niet in deze lijst staat en ook niet
 * in WEKELIJKS_WIJZIGINGSSOORTEN, komt terug en wordt in planNaPoort beoordeeld: een bekende soort zonder eenheid telt
 * niet, een onbekende soort (UNKNOWN of nieuw) maakt alles oud. De lijst staat letterlijk in de GAQL van
 * getGewijzigdeSoorten; de enumtoets legt ze naast elkaar.
 */
export const WIJZIGINGSSOORTEN_ZONDER_EENHEID: readonly string[] = [
  "AD_GROUP_BID_MODIFIER", "ASSET_GROUP", "ASSET_SET", "CAMPAIGN_ASSET", "CAMPAIGN_ASSET_SET", "CAMPAIGN_BUDGET", "COMBINED_AUDIENCE", "CUSTOMER_ASSET",
];

/** De naam van de maandlaag in de stand (op de rij van ads_account_monthly). */
export const MAANDLAAG = "ads_account_monthly";

export const DAG_MS = 86_400_000;
/** Na zoveel dagen wordt een eenheid hoe dan ook opgehaald (de weekdagnacht kan gemist zijn). */
export const MAX_DAGEN_ZONDER_VOLLEDIG = 7;
/** Op de weekdagnacht alleen als de laatste volledige ophaal ouder is dan dit (een handmatige sync eerder die dag telt). */
export const WEEKDAG_MIN_UUR = 20;
/** Een eenheid met `maandbegin` wordt in de eerste zoveel dagen van de maand (UTC) elke nacht opgehaald. */
export const MAANDBEGIN_DAGEN = 3;
/** De tijd in change_status is die van het account; de wereld loopt van UTC-12 tot UTC+14 (zie de kop). */
export const TIJDZONE_MARGE_UUR = 14;
/** change_status gaat hoogstens 90 dagen terug; met een dag marge. */
export const WIJZIGINGSSTATUS_MAX_DAGEN = 89;
/** Het conversievenster als ads_conversion_actions er geen noemt (de standaard van Google Ads voor klikken). */
export const STANDAARD_CONVERSIEVENSTER_DAGEN = 30;
/** Hoogstens zo ver terug (het langste conversievenster van Google Ads is 90 dagen). */
export const MAX_CONVERSIEVENSTER_DAGEN = 90;

// ── De stand ──────────────────────────────────────────────────────────────────

export interface LaagInfo {
  soort: "wekelijks" | "maand";
  /** Wanneer laatst volledig opgehaald (ISO), ook bij een overgeslagen of mislukte poging (dan de oude datum). */
  volledigOp: string | null;
  /** Waarom deze run hem ophaalde of oversloeg. */
  reden: string;
  /** Alleen de maandlaag: de conversieselectie en checkoutindeling van de laatste volledige ophaal. */
  selectie?: string | null;
  /** Alleen de maandlaag: het venster van deze run. */
  venster?: { van: string; tot: string; volledig: boolean };
  /**
   * Alleen de maandlaag: een maandvraag van deze run mislukte (niet alleen ads_account_monthly, MAANDVENSTER_DATASETS).
   * Dan telt de maandlaag als mislukt en vraagt de volgende run het volle venster.
   */
  mislukt?: string[];
  /**
   * Alleen de maandlaag: het begin van de laatste GESLAAGDE historievraag (HISTORIE_DATASETS, 24 maanden), ook bij een
   * run die hem niet vroeg (dan de oude waarde). null: nooit; de volgende run haalt de historie in (planHistorie).
   */
  historieVan?: string | null;
  /**
   * Alleen de maandlaag: het begin van de laatste GESLAAGDE detailvraag (DETAIL_DATASETS, 24 maanden; besluit eigenaar
   * 11 december 2026). Zelfde regel als historieVan, met een eigen stand: een klant met de historie al compleet, haalt
   * het detail dan toch één keer in.
   */
  detailVan?: string | null;
  /**
   * Alleen de maandlaag: het begin van de laatste GESLAAGDE uurschemavraag per maand (UURSCHEMA_GETTER, 24 maanden; jury
   * maandrun 12 december 2026). Een eigen stand, zoals detailVan: het uurschema stond tot 16 december als één totaal
   * over het venster, en elke klant moet zijn maanden één keer inhalen, ook met het detail al compleet.
   */
  uurschemaVan?: string | null;
  /**
   * Alleen de maandlaag: customer.time_zone van het account (uit de maandvraag, 0 operaties; taak 33). De nachtsync per
   * accounttijdzone (lib/sync/nacht-tijdzone.ts) en de einddatum van de sync (getDateRange13Months) lezen hem.
   */
  tijdzone?: string | null;
}

export interface EenheidStand {
  volledigOp: string | null;
  /** De laatste poging van deze eenheid mislukte (dan de volgende run opnieuw). */
  laatsteMislukt: boolean;
  selectie?: string | null;
  /** Alleen de maandlaag: het vroegste begin van een geslaagde historievraag in de gelezen runs (planHistorie). */
  historieVan?: string | null;
  /** Alleen de maandlaag: het vroegste begin van een geslaagde detailvraag (planHistorie met "detailVan"). */
  detailVan?: string | null;
  /** Alleen de maandlaag: het vroegste begin van een geslaagde uurschemavraag per maand (planHistorie met "uurschemaVan"). */
  uurschemaVan?: string | null;
  /** Alleen de maandlaag: de tijdzone van het account uit de NIEUWSTE run die hem draagt. */
  tijdzone?: string | null;
}

export type LaagStand = Map<string, EenheidStand>;

const isoOfNull = (v: unknown): string | null => {
  const s = typeof v === "string" ? v : null;
  return s && Number.isFinite(Date.parse(s)) ? s : null;
};

/**
 * De stand per eenheid uit de laatste runs (nieuwste eerst). Puur. Per eenheid: de nieuwste `volledigOp`; een rij
 * zonder `laag` (van vóór deze laag) telt als volledige ophaal op het startmoment van zijn run als hij slaagde.
 * `laatsteMislukt` en `selectie` komen uit de NIEUWSTE run die de eenheid noemt.
 */
export function laagStandUitRuns(runs: ReadonlyArray<{ dataset_results?: unknown; started_at?: unknown }>): LaagStand {
  const uit: LaagStand = new Map();
  for (const run of runs) {
    const lijst = Array.isArray(run.dataset_results) ? run.dataset_results as Array<Record<string, unknown>> : [];
    const start = isoOfNull(run.started_at);
    for (const r of lijst) {
      const naam = typeof r.name === "string" ? r.name : null;
      if (!naam) continue;
      const laag = (r.laag && typeof r.laag === "object" ? r.laag : null) as Partial<LaagInfo> | null;
      const succes = r.success === true;
      const volledigOp = laag ? isoOfNull(laag.volledigOp) : (succes && !r.overgeslagen ? start : null);
      const bestaand = uit.get(naam);
      // De nieuwste run die de eenheid noemt, bepaalt laatsteMislukt en de selectie (die draagt elke run mee, ook
      // een kort venster: het is de selectie van de laatste volledige ophaal). volledigOp: de nieuwste over alle runs.
      // De historie: het VROEGSTE begin over de gelezen runs (elke run draagt hem mee, dus de nieuwste volstaat meestal;
      // een run die hem niet meedroeg, mag hem niet wissen).
      const datumVan = (v: unknown) => (typeof v === "string" && /^\d{4}-\d{2}-\d{2}$/.test(v) ? v : null);
      const historieVan = datumVan(laag?.historieVan);
      const detailVan = datumVan(laag?.detailVan);
      const uurschemaVan = datumVan(laag?.uurschemaVan);
      const tijdzone = typeof laag?.tijdzone === "string" && laag.tijdzone.trim() ? laag.tijdzone.trim() : null;
      if (!bestaand) {
        const deelMislukt = Array.isArray(laag?.mislukt) && laag.mislukt.length > 0;
        uit.set(naam, { volledigOp, laatsteMislukt: !succes || deelMislukt, selectie: laag?.selectie ?? null, ...(historieVan ? { historieVan } : {}), ...(detailVan ? { detailVan } : {}), ...(uurschemaVan ? { uurschemaVan } : {}), ...(tijdzone ? { tijdzone } : {}) });
      } else {
        if (volledigOp && (!bestaand.volledigOp || volledigOp > bestaand.volledigOp)) bestaand.volledigOp = volledigOp;
        if (historieVan && (!bestaand.historieVan || historieVan < bestaand.historieVan)) bestaand.historieVan = historieVan;
        if (detailVan && (!bestaand.detailVan || detailVan < bestaand.detailVan)) bestaand.detailVan = detailVan;
        if (uurschemaVan && (!bestaand.uurschemaVan || uurschemaVan < bestaand.uurschemaVan)) bestaand.uurschemaVan = uurschemaVan;
        // De runs komen nieuwste eerst: een oudere run vult de tijdzone alleen aan als de nieuwere hem niet droeg.
        if (tijdzone && !bestaand.tijdzone) bestaand.tijdzone = tijdzone;
      }
    }
  }
  return uit;
}

/** Zoveel runs terug leest de stand; elke run draagt de datum van een overgeslagen eenheid mee, dus de nieuwste volstaat meestal. */
export const LAAG_STAND_RUNS = 20;

/** De stand uit sync_runs; bij een leesfout een lege stand (dan wordt alles opgehaald) en de fout. */
export async function leesLaagStand(supabase: SupabaseClient, clientId: string): Promise<{ stand: LaagStand; fout: string | null }> {
  try {
    const { data, error } = await supabase
      .from("sync_runs")
      .select("dataset_results, started_at")
      .eq("client_id", clientId)
      .order("started_at", { ascending: false })
      .limit(LAAG_STAND_RUNS);
    if (error) return { stand: new Map(), fout: error.message };
    return { stand: laagStandUitRuns((data ?? []) as Array<{ dataset_results?: unknown; started_at?: unknown }>), fout: null };
  } catch (e) {
    return { stand: new Map(), fout: e instanceof Error ? e.message : String(e) };
  }
}

// ── De weekdag ────────────────────────────────────────────────────────────────

/** De vaste weekdag (0-6) van een account: FNV-1a over client_id, modulo 7. Puur en stabiel. */
export function weekdagVanKlant(clientId: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < clientId.length; i++) {
    h ^= clientId.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h % 7;
}

/** De dag-index (0-6) van een moment: dagen sinds 1970-01-01 UTC, modulo 7. Dezelfde telling als weekdagVanKlant. */
export function dagIndex(nu: Date): number {
  return Math.floor(nu.getTime() / DAG_MS) % 7;
}

// ── Het plan ──────────────────────────────────────────────────────────────────

export interface EenheidBesluit {
  ophalen: boolean;
  reden: string;
  vorigeVolledigOp: string | null;
}

export type LaagPlan = Record<WekelijkseEenheid, EenheidBesluit>;

function urenSinds(iso: string | null, nu: Date): number | null {
  if (!iso) return null;
  const t = Date.parse(iso);
  return Number.isFinite(t) ? (nu.getTime() - t) / 3_600_000 : null;
}

/** Of change_status of change_event deze eenheid oud kan maken. */
export const heeftSignaal = (e: WekelijkseEenheid): boolean => WEKELIJKSE_EENHEDEN[e].soorten.length > 0 || WEKELIJKSE_EENHEDEN[e].gebeurtenissen.length > 0;

/**
 * Stap 1 van het plan, zonder Google: wat hoe dan ook opgehaald wordt (eerste, alles, weekdag, verouderd,
 * mislukt), en welke eenheden de poort moet beslissen (`teBeslissen`: alleen eenheden met een signaal, heeftSignaal).
 */
export function planVooraf(inp: { clientId: string; nu: Date; volledig: boolean; stand: LaagStand }): { plan: LaagPlan; teBeslissen: WekelijkseEenheid[] } {
  const weekdag = weekdagVanKlant(inp.clientId) === dagIndex(inp.nu);
  const plan = {} as LaagPlan;
  const teBeslissen: WekelijkseEenheid[] = [];
  for (const e of WEKELIJKSE_EENHEID_NAMEN) {
    const st = inp.stand.get(e) ?? null;
    const vorige = st?.volledigOp ?? null;
    const uren = urenSinds(vorige, inp.nu);
    const vast = (reden: string) => { plan[e] = { ophalen: true, reden, vorigeVolledigOp: vorige }; };
    if (inp.volledig) vast("alles");
    else if (!vorige || uren === null) vast("eerste");
    else if (st?.laatsteMislukt) vast("mislukt");
    else if (uren >= MAX_DAGEN_ZONDER_VOLLEDIG * 24) vast("verouderd");
    else if (WEKELIJKSE_EENHEDEN[e].maandbegin && inp.nu.getUTCDate() <= MAANDBEGIN_DAGEN && uren >= WEEKDAG_MIN_UUR) vast("maandbegin");
    else if (weekdag && uren >= WEEKDAG_MIN_UUR) vast("weekdag");
    else {
      plan[e] = { ophalen: false, reden: "ongewijzigd", vorigeVolledigOp: vorige };
      // Alleen wat change_status (of change_event) kan oud maken: de conversieacties (geen soorten) bepalen het
      // vanaf-moment van de poort niet en kosten hem geen verzoek als ze de enige over zijn.
      if (heeftSignaal(e)) teBeslissen.push(e);
    }
  }
  return { plan, teBeslissen };
}

/** "YYYY-MM-DD HH:MM:SS" (zonder zone, zoals GAQL hem wil). */
export function gaqlTijd(ms: number): string {
  return new Date(ms).toISOString().slice(0, 19).replace("T", " ");
}

/**
 * Vanaf wanneer de poort moet vragen: de oudste laatste ophaal van de eenheden die hij beslist, min de tijdzonemarge,
 * nooit verder terug dan change_status toestaat. Null zonder eenheden om te beslissen (dan geen verzoek).
 */
export function poortVanaf(plan: LaagPlan, teBeslissen: readonly WekelijkseEenheid[], nu: Date): string | null {
  const tijden = teBeslissen.filter((e) => WEKELIJKSE_EENHEDEN[e].soorten.length > 0).map((e) => Date.parse(plan[e].vorigeVolledigOp ?? "")).filter(Number.isFinite);
  if (tijden.length === 0) return null;
  const vanaf = Math.min(...tijden) - TIJDZONE_MARGE_UUR * 3_600_000;
  return gaqlTijd(Math.max(vanaf, nu.getTime() - WIJZIGINGSSTATUS_MAX_DAGEN * DAG_MS));
}

export interface PoortUitkomst {
  /** Per wijziging de soort en het tijdstip (accounttijd, "YYYY-MM-DD HH:MM:SS[.ffffff]"). */
  signalen: ReadonlyArray<{ soort: string; op: string }>;
  /** Op het plafond: niet alles gezien. */
  afgekapt: boolean;
}

/** De wijzigingsgeschiedenis (change_event) van deze run, als tweede signaal naast de poort. */
export interface GebeurtenisUitkomst {
  /** Per wijziging de soort (change_event.change_resource_type) en het tijdstip (accounttijd). */
  signalen: ReadonlyArray<{ soort: string; op: string }>;
  /**
   * Vanaf welk moment (ms, accounttijd als UTC gelezen) de lijst volledig is: -Infinity als niet afgekapt, het tijdstip
   * van de oudste rij als hij op het paginaplafond stopte, +Infinity als de ophaal mislukte.
   */
  volledigVanaf: number;
}

/** Een change_event-ophaal (lib/api/google-ads.ts getChangeHistoryVoorSync) als GebeurtenisUitkomst. Puur. */
export function gebeurtenissenUit(ch: { events: ReadonlyArray<{ resourceType: string; changeDateTime: string }>; afgekapt: boolean; paginas: number }): GebeurtenisUitkomst {
  const signalen = ch.events.map((e) => ({ soort: e.resourceType, op: e.changeDateTime })).filter((s) => s.soort && s.op);
  if (!ch.afgekapt) return { signalen, volledigVanaf: -Infinity };
  if (ch.paginas === 0 || signalen.length === 0) return { signalen, volledigVanaf: Infinity };
  return { signalen, volledigVanaf: Math.min(...signalen.map((s) => accountTijd(s.op)).filter(Number.isFinite)) };
}

/** "YYYY-MM-DD HH:MM:SS[.ffffff]" (accounttijd) als ms, alsof het UTC is; de marge vangt het verschil op. */
const accountTijd = (op: string): number => Date.parse(`${op.slice(0, 19).replace(" ", "T")}Z`);

/**
 * Stap 2: de poort en de wijzigingsgeschiedenis beslissen de rest. Poort null (gefaald): ophalen. Afgekapt: ophalen.
 * Een soort die change_status niet kent (UNKNOWN, of nieuwer dan v23): elke eenheid met soorten ophalen. Een eenheid
 * met `gebeurtenissen` (AD) ook als change_event zo'n wijziging noemt, of als change_event niet volledig is tot de grens.
 * Een eenheid zonder enig signaal (conversieacties) blijft overgeslagen.
 */
export function planNaPoort(
  plan: LaagPlan, teBeslissen: readonly WekelijkseEenheid[], poort: PoortUitkomst | null, poortFout: string | null = null,
  gebeurtenissen: GebeurtenisUitkomst | null = null,
): LaagPlan {
  const uit = { ...plan } as LaagPlan;
  const bekend = new Set(CHANGE_STATUS_SOORTEN_V23.filter((x) => x !== "UNKNOWN" && x !== "UNSPECIFIED"));
  for (const e of teBeslissen) {
    const def = WEKELIJKSE_EENHEDEN[e];
    if (!heeftSignaal(e)) continue;
    const grens = Date.parse(plan[e].vorigeVolledigOp ?? "") - TIJDZONE_MARGE_UUR * 3_600_000;
    const ophalen = (reden: string) => { uit[e] = { ...plan[e], ophalen: true, reden }; };
    if (def.soorten.length > 0) {
      if (!poort) { ophalen(`poort mislukt${poortFout ? ` (${poortFout.slice(0, 160)})` : ""}`); continue; }
      if (poort.afgekapt) { ophalen("poort afgekapt (10.000 wijzigingen)"); continue; }
      const na = poort.signalen.filter((s) => accountTijd(s.op) > grens);
      const raak = na.find((s) => def.soorten.includes(s.soort));
      if (raak) { ophalen(`wijziging: ${raak.soort} (${raak.op.slice(0, 16)})`); continue; }
      const onbekend = na.find((s) => !bekend.has(s.soort));
      if (onbekend) { ophalen(`wijziging van een onbekende soort: ${onbekend.soort} (${onbekend.op.slice(0, 16)})`); continue; }
    }
    if (gebeurtenissen) {
      const soorten = [...def.soorten, ...def.gebeurtenissen];
      const raak = gebeurtenissen.signalen.find((s) => soorten.includes(s.soort) && accountTijd(s.op) > grens);
      if (raak) { ophalen(`wijziging (wijzigingsgeschiedenis): ${raak.soort} (${raak.op.slice(0, 16)})`); continue; }
      if (def.gebeurtenissen.length > 0 && !(gebeurtenissen.volledigVanaf <= grens)) { ophalen("wijzigingsgeschiedenis niet volledig tot de vorige ophaal"); continue; }
    } else if (def.gebeurtenissen.length > 0) {
      ophalen("wijzigingsgeschiedenis niet gelezen");
    }
  }
  return uit;
}

/** De tekst in DatasetResult.overgeslagen. */
export function overslaanTekst(b: EenheidBesluit): string {
  return `wekelijkse laag: ongewijzigd sinds de volledige ophaal van ${(b.vorigeVolledigOp ?? "").slice(0, 10)}`;
}

// ── De maandlaag ──────────────────────────────────────────────────────────────

const eersteVanMaand = (iso: string) => `${iso.slice(0, 7)}-01`;
function maandTerug(iso: string, n: number): string {
  const d = new Date(`${iso.slice(0, 7)}-01T00:00:00Z`);
  d.setUTCMonth(d.getUTCMonth() - n);
  return d.toISOString().slice(0, 10);
}

/** Een rij uit ads_conversion_actions (migratie 127), alleen wat het conversievenster nodig heeft. */
export interface ConversieactieVenster {
  conversion_action_id?: unknown;
  primary_for_goal?: unknown;
  click_through_lookback_window_days?: unknown;
}

/**
 * Het conversievenster in dagen voor de maandlaag: het langste click_through_lookback_window_days van de GESELECTEERDE
 * acties (de conversieselectie van de klant, client_settings.conversion_actions), zonder selectie van de PRIMAIRE
 * acties (primary_for_goal); anders 30 (ook zonder tabel of bij een leesfout: `acties` null); hoogstens 90. Puur.
 * Veld: https://developers.google.com/google-ads/api/fields/v23/conversion_action
 * (conversion_action.click_through_lookback_window_days, ook in v26).
 */
export function conversieVensterDagen(acties: readonly ConversieactieVenster[] | null, geselecteerd: readonly string[] | undefined): number {
  if (!acties || acties.length === 0) return STANDAARD_CONVERSIEVENSTER_DAGEN;
  const keuze = geselecteerd && geselecteerd.length > 0
    ? acties.filter((a) => geselecteerd.includes(String(a.conversion_action_id ?? "")))
    : acties.filter((a) => a.primary_for_goal === true);
  const dagen = keuze.map((a) => Number(a.click_through_lookback_window_days)).filter((n) => Number.isFinite(n) && n > 0);
  if (dagen.length === 0) return STANDAARD_CONVERSIEVENSTER_DAGEN;
  return Math.min(MAX_CONVERSIEVENSTER_DAGEN, Math.ceil(Math.max(...dagen)));
}

/** De selectie van de maandlaag: de conversieacties en de checkoutindeling (anders kloppen de oude maanden niet). */
export function maandSelectie(conversieSleutel: string, checkoutMap: unknown): string {
  return `${conversieSleutel}|${checkoutMap == null ? "" : JSON.stringify(checkoutMap)}`;
}

export interface MaandBesluit {
  /** Het begin van het venster van de maandvragen in deze run. */
  start: string;
  volledig: boolean;
  reden: string;
}

/**
 * Het venster van de maandvragen. Volledig (volledigStart) bij een eerste of "alles"-sync, zonder stand, bij een
 * andere selectie, op de weekdagnacht (ouder dan 20 uur), na 7 dagen of na een mislukte maandsync; anders vanaf de
 * 1e van de maand waarin (vandaag - conversievenster) valt, en nooit later dan de 1e van de vorige maand. Puur.
 */
export function planMaandvenster(inp: {
  clientId: string; nu: Date; volledigStart: string; eind: string; volledig: boolean;
  stand: EenheidStand | null; selectie: string; vensterDagen: number;
}): MaandBesluit {
  const vol = (reden: string): MaandBesluit => ({ start: inp.volledigStart, volledig: true, reden });
  if (inp.volledig) return vol("alles");
  const vorige = inp.stand?.volledigOp ?? null;
  const uren = urenSinds(vorige, inp.nu);
  if (!vorige || uren === null) return vol("eerste");
  if (inp.stand?.laatsteMislukt) return vol("mislukt");
  if ((inp.stand?.selectie ?? null) !== inp.selectie) return vol("selectie gewijzigd");
  if (uren >= MAX_DAGEN_ZONDER_VOLLEDIG * 24) return vol("verouderd");
  if (weekdagVanKlant(inp.clientId) === dagIndex(inp.nu) && uren >= WEEKDAG_MIN_UUR) return vol("weekdag");
  const terug = new Date(Date.parse(`${inp.eind}T00:00:00Z`) - inp.vensterDagen * DAG_MS).toISOString().slice(0, 10);
  const vorigeMaand = maandTerug(inp.eind, 1);
  const kandidaat = eersteVanMaand(terug < vorigeMaand ? terug : vorigeMaand);
  const start = kandidaat < inp.volledigStart ? inp.volledigStart : kandidaat;
  return { start, volledig: start === inp.volledigStart, reden: `lopende en vorige maand, conversievenster ${inp.vensterDagen} dagen` };
}

// ── De historie: 24 maanden maandcijfers per account en campagne ────────────────
//
// WAAROM (besluit eigenaar, 10 december 2026, vragenlijst vraag 14). Het geschatte jaardoel (lib/analysis/
// standaard-jaardoel.ts, regel A) rust op een VOLLEDIG gemeten vorig kalenderjaar. De sync haalde 14 maanden terug
// (getDateRange13Months), dus voor elke echte klant begon de reeks in oktober 2025 en was er tot januari 2027 geen vol
// vorig jaar: "Geen jaardoel" op Alle kanalen, in de analyses (compute-targets), in Code Rood en op de kanaaltabbladen.
// Ook jaar-op-jaar bij een tweejaarlijkse beurs vraagt meer dan 13 maanden. Dus: de maandreeksen per account en per
// campagne (HISTORIE_DATASETS) gaan 24 volle maanden plus de lopende maand terug; de rest (zoektermen, zoekwoorden,
// producten, assets, doelgroepen, land, apparaat, uur, de dagtabellen) blijft op het venster van de maandlaag.
// SINDS 11 DECEMBER 2026 gaat ook het detail 24 maanden terug, met een eigen stand (DETAIL_GETTERS, hieronder); de
// zoektermen en het uur niet. Wat hieronder over "NIET" staat, is de afweging van 10 december.
//
// WELKE EN WAAROM. ads_account_monthly (het jaardoel, de prognose, compute-targets, blended via fact_core),
// ads_campaign_monthly (jaar-op-jaar per campagne, beurzen) en ads_account_weekly (compute-targets bouwt de weken van
// de historische jaren uit dezelfde reeks; zonder dezelfde diepte kregen de oude jaren een maand zonder weken). Alle drie
// worden ge-upsert (geen replaceBatch), dus een korter venster op een gewone nacht wist de oude maanden niet.
// NIET: ads_campaign_impression_share (lezers kijken hoogstens 13 maanden terug; het budget is alleen voor de lopende
// maand), ads_conversion_action_monthly (eigen ophaal in lib/sync/conversieacties.ts, uitsplitsing, geen reeks voor
// een doel), en alles met zoektermen, zoekwoorden, producten, assets, doelgroepen, land/regio, apparaat, netwerk en uur
// (detail, groot, en geen lezer die verder dan 13 maanden kijkt; "opslag niet opblazen").
//
// WANNEER (planHistorie). Op elke nacht met het volle maandvenster (eerste sync, "alles"-sync, weekdag, selectie
// gewijzigd, verouderd, mislukt) vragen deze drie 24 maanden in plaats van 14: dan blijft ook het oude deel bij een
// andere conversieselectie kloppen. Op een gewone nacht het korte venster, BEHALVE als de stand (historieVan op de rij
// van ads_account_monthly) nog geen geslaagde historievraag tot HISTORIE_MAANDEN terug kent: dan vraagt die nacht
// alleen deze drie het volle 24-maandenvenster (eenmalig inhalen). Pas als alle drie slaagden, wordt historieVan
// genoteerd (noteerLaag); faalt er een, dan de volgende nacht opnieuw. De stand en niet de oudste maand in de tabel:
// een account dat korter dan 24 maanden bestaat, zou anders elke nacht opnieuw inhalen.
//
// QUOTUM: 0 operaties extra. Een Search- of SearchStream-verzoek is één operatie, ongeacht het datumbereik of het
// aantal rijen ("irrespective of the number of batches", developers.google.com/google-ads/api/docs/best-practices/
// quotas). Deze drie vragen worden ELKE nacht al gesteld; het inhalen verandert alleen hun startdatum. Ook eenmalig
// per klant dus 0 verzoeken extra (met een conversieselectie zijn het er per vraag twee, ook dat ongewijzigd). Wel een
// groter antwoord: live (10 december 2026, alleen SELECT) hoogstens 180 campagnemaanden per klant, straks ~2x.
// Kop van lib/sync/quotum.ts.
//
// AFLEIDINGEN. Wat de orchestrator uit de campagnemaanden AFLEIDT naast een vraag met een korter venster, krijgt dat
// kortere venster (vanafMaand): de producttoets (maandStart, naast de productvraag) en het uitvouwen van de accountlijst
// (startDate, 14 maanden, zoals de opgeslagen gepauzeerde campagnes op een korte nacht). De beschikbaarheid
// (ads_dimension_availability) alleen na een geslaagde historievraag, vanaf de oudste maand die kwam
// (historieBeschikbaarheid). Review historie, punten 1, 3 en 4; lib/sync/__historie_test.ts H6-H8.
//
// CONTROLE NA DE EERSTE NACHT (review historie, punt 6). De eerste nacht na de deploy halen alle Google-klanten
// tegelijk in, en daarmee verandert de rekenbasis voor allemaal tegelijk. Na de nachtsync (alleen SELECT):
//   - per klant historieVan op de rij van de maandlaag in sync_runs, en min(month) = historieStart in
//     ads_account_monthly en ads_campaign_monthly (of later bij een jong account, met earliest_month in
//     ads_dimension_availability op dezelfde maand);
//   - 2025 telt nu volledig mee in computeMonthlyExpected (lib/forecast.ts), en isMature kan omslaan
//     (MATURE_MIN_FULL_YEARS = 1): prognose en seizoensvorm kunnen per klant verschuiven;
//   - er komen geschatte jaardoelen bij (regel A slaagt nu), dus Code Rood en health kunnen die ochtend een golf nieuwe
//     "achter op doel"-signalen geven: lees ze als gevolg van de nieuwe basis, niet als een omslag bij de klanten;
//   - geen productdataset "ophalen mislukt" die er de nacht ervoor niet was.

/** Zoveel VOLLE maanden terug (plus de lopende) vragen de HISTORIE_DATASETS. */
export const HISTORIE_MAANDEN = 24;
/** De datasets met de lange reeks. */
export const HISTORIE_DATASETS: readonly string[] = ["ads_account_monthly", "ads_account_weekly", "ads_campaign_monthly"];
/** De getters erachter (de toets legt ze naast de aanroepen in de orchestrator). */
export const HISTORIE_GETTERS: readonly string[] = ["getAccountMetricsByMonth", "getAccountMetricsByWeek", "getCampaignMetricsByMonth"];

// ── Het detail: ook 24 maanden (besluit eigenaar 11 december 2026) ─────────────────────────────────────────────────
//
// WAAROM. "Geen excuses in de analyse dat er data ontbreekt voor een volledig beeld." Gemeten op 11 december 2026 (alleen
// SELECT, de testklant): account en campagne per maand 25 maanden, maar advertentiegroep, zoekwoord, product, apparaat,
// land, regio, netwerk, conversieactie, advertentie en vertoningsaandeel per maand alleen 15 (vanaf 2025-10): de
// historie-inhaal hierboven deed alleen account en campagne. Een jaar-op-jaar per zoekwoord of apparaat kon dus niet,
// en de analyse zei "niet beschikbaar" terwijl Google het gewoon levert.
//
// WELKE. De maandvragen van het detail (DETAIL_GETTERS). NIET de zoektermen (ads_search_terms_monthly, de verspillende
// termen, de PMax-zoektermen): die hebben een bewaarregel van twee maanden (migratie 077/135, privacyverklaring 2.3 en
// 7); langer bewaren is een besluit over een bewaartermijn, geen inhaalslag. NIET wat een totaal over het venster
// bewaart (PMax-assets, PMax-plaatsingen via group_placement_view, PMax-zoekcategorieën). Het uurschema staat sinds 16
// december 2026 per maand, met een eigen stand (UURSCHEMA_GETTER, verderop).
//
// HOE. Precies zoals de historie (planHistorie met sleutel "detailVan"): op de volle maandlaag 24 maanden, op een gewone
// nacht het korte venster tenzij de stand nog geen geslaagde detailvraag tot historieStart kent; dan die ene nacht 24
// maanden. Pas als ELK van de DETAIL_DATASETS slaagde, wordt detailVan genoteerd (detailNa in de orchestrator). De
// schrijfstappen vervangen op een korte nacht alleen de opgehaalde maanden (vervangVenster, kort()), dus een inhaalnacht
// wist niets.
//
// QUOTUM: 0 operaties extra. Dezelfde vragen, een eerder begin; één verzoek is één operatie, ongeacht het datumbereik
// of het aantal rijen (kop van lib/sync/quotum.ts). Wel grotere antwoorden en meer schrijfwerk, één keer per klant en
// daarna op de weekdag van het account.

/** De getters van het detail (de toets legt ze naast de aanroepen in de orchestrator). */
export const DETAIL_GETTERS: readonly string[] = [
  "getCampaignImpressionShareByMonth", "getAdGroupPerformanceByMonth", "getKeywordPerformanceByMonth", "getProductPerformanceByMonth",
  "getDevicePerformanceByMonth", "getGeoPerformanceByMonth", "getRegionPerformanceByMonth", "getNetworkPerformanceByMonth",
  "getCreativePerformanceByMonth", "getAssetGroupPerformanceByMonth", "getAudiencePerformanceByMonth", "getCheckoutFunnelByMonth",
  "getPmaxNetworkBreakdownByMonth", "getRsaAssetMetricsByMonth", "getVideoPlacementsByMonth", "getPmaxPlacementViewByMonth",
];

// ── Het uurschema per maand (jury maandrun 12 december 2026) ────────────────────────────────────────────────────────
//
// WAAROM. Het uurschema (ads_ad_schedule_performance) stond tot 16 december 2026 als één totaal over het venster (14
// maanden tot vandaag), en de maandanalyse zei daarom elke maand "uurschema niet in deze periode beschikbaar". Nu per
// maand (segments.month), met period_start = de 1e van de maand en period_end = de laatste dag (of de einddatum van de
// sync voor de lopende maand): de tabel kent die kolommen al, dus GEEN migratie, en de lezer van de maandanalyse
// (laadUurschema) vindt de focusmaand met zijn bestaande filter.
//
// HOE. Zoals het detail (planHistorie, maar met een EIGEN stand `uurschemaVan`): op de volle maandlaag en bij het eenmalig
// inhalen 24 maanden en de tabel per klant vervangen (dat ruimt ook het oude totaal op), op een gewone nacht het korte
// venster van de maandlaag en alleen die maanden vervangen. NIET in DETAIL_GETTERS en niet in MAANDVENSTER_GETTERS: een
// weigering van deze ene vraag mag de detailstand en de versheid van de maandlaag niet tegenhouden (de les van de
// PMax-plaatsingen, 12 december 2026: één geweigerde vraag hield detailVan elke nacht open). Hij houdt alleen zijn eigen
// stand open. En de RUN: een weigering (queryError) maakt hem niet partial (VRAAGWEIGERING_BUITEN_STATUS in de
// orchestrator, review 16 december 2026), anders startte analyseVensterBesluit voor geen enkele Google-klant meer een
// analyse (nachtsync_onvolledig) en stond elke klant in de bel. Een storing (5xx, quotum, netwerk) maakt de run wel partial.
//
// QUOTUM: 0 operaties extra (één vraag, zoals voorheen). Wel grotere antwoorden op een volle of inhaalnacht.

/** De getter van het uurschema per maand (de toets legt hem naast de aanroep in de orchestrator). */
export const UURSCHEMA_GETTER = "getAdSchedulePerformance";

/** period_end van een uurschemarij: de laatste dag van de maand, of `eind` als die eerder valt (de lopende maand). Puur. */
export function uurschemaPeriodeEinde(maand: string, eind: string): string {
  const j = Number(maand.slice(0, 4)), m = Number(maand.slice(5, 7));
  const laatste = new Date(Date.UTC(j, m, 0)).toISOString().slice(0, 10);
  return eind < laatste ? eind : laatste;
}

/**
 * De maanden ("YYYY-MM") waarvoor getPmaxPlacementViewByMonth een vraag stelt: de maanden van het detailvenster
 * [detailVan, eind] waarin een PERFORMANCE_MAX-campagne vertoningen of kosten had, volgens de campagnemaanden van dezelfde
 * run (getCampaignMetricsByMonth vanaf `historieVan`). Maanden vóór de maand van `historieVan` kent de run niet (een
 * detailinhaal op een nacht met een korte historie): die gaan allemaal mee, want niet weten is geen "geen PMax". Puur.
 */
export function pmaxMaandenVoorPlaatsingen(
  campagnes: readonly { campaignType?: string; date: string; impressions?: number; cost?: number }[],
  historieVan: string,
  detailVan: string,
  eind: string
): string[] {
  const uit = new Set<string>();
  const vanM = detailVan.slice(0, 7);
  const eindM = eind.slice(0, 7);
  const bekendVanaf = historieVan.slice(0, 7);
  for (const c of campagnes) {
    const m = String(c.date ?? "").slice(0, 7);
    if (c.campaignType !== "PERFORMANCE_MAX" || !/^\d{4}-\d{2}$/.test(m)) continue;
    if (m < vanM || m > eindM || m < bekendVanaf) continue;
    if ((c.impressions ?? 0) > 0 || (c.cost ?? 0) > 0) uit.add(m);
  }
  // Onbekend deel: van de maand van detailVan tot (niet t/m) de maand van historieVan.
  let j = Number(vanM.slice(0, 4));
  let mnd = Number(vanM.slice(5, 7));
  for (let n = 0; n < 1000; n += 1) {
    const ym = `${j}-${String(mnd).padStart(2, "0")}`;
    if (ym >= bekendVanaf || ym > eindM) break;
    uit.add(ym);
    mnd += 1;
    if (mnd > 12) { mnd = 1; j += 1; }
  }
  return [...uit].sort();
}

/**
 * De rijen vanaf de MAAND van `van` (`date` is "YYYY-MM-DD"; op maand, zodat een venster dat midden in een maand
 * begint die maand meeneemt). Voor alles wat de orchestrator AFLEIDT uit de campagnemaanden: die komen op een
 * historienacht over 24 maanden, en een afleiding die naast een vraag met een korter venster staat, hoort hetzelfde
 * venster te zien (review historie, punten 1 en 4: de producttoets en het uitvouwen van de accountlijst). Puur.
 */
export function vanafMaand<T extends { date: string }>(rijen: readonly T[], van: string): T[] {
  const m = van.slice(0, 7);
  return rijen.filter((r) => String(r.date ?? "").slice(0, 7) >= m);
}

/**
 * De beschikbaarheid van een HISTORIE_DATASET na een GESLAAGDE historievraag (ads_dimension_availability): de oudste
 * maand die echt kwam en het aantal volle maanden vanaf daar tot de maand van `eind` (hoogstens HISTORIE_MAANDEN). Niet
 * het begin van de vraag: een account dat later begint, kreeg anders "24 maanden vanaf december 2024" (review historie,
 * punt 3). Zonder rijen alleen 0 maanden; de oudste maand blijft dan staan. Puur.
 */
export function historieBeschikbaarheid(datums: readonly string[], eind: string): { earliest_month?: string; months_available: number } {
  const geldig = datums.map((d) => String(d ?? "").slice(0, 7)).filter((m) => /^\d{4}-\d{2}$/.test(m)).sort();
  if (geldig.length === 0) return { months_available: 0 };
  const oudste = geldig[0];
  const verschil = (Number(eind.slice(0, 4)) - Number(oudste.slice(0, 4))) * 12 + Number(eind.slice(5, 7)) - Number(oudste.slice(5, 7));
  return { earliest_month: `${oudste}-01`, months_available: Math.max(0, Math.min(HISTORIE_MAANDEN, verschil)) };
}

/** De 1e van de maand HISTORIE_MAANDEN maanden vóór de maand van `eind` ("YYYY-MM-DD"). Puur. */
export function historieStart(eind: string): string {
  return maandTerug(eind, HISTORIE_MAANDEN);
}

export interface HistorieBesluit {
  /** Het begin van het venster van de HISTORIE_DATASETS in deze run. */
  start: string;
  /** Deze run vraagt de volle historie (start op of vóór historieStart). */
  historie: boolean;
  /** Alleen inhalen (een gewone nacht die anders kort was). */
  inhalen: boolean;
  reden: string;
}

/**
 * Het venster van de HISTORIE_DATASETS (zie de kop hierboven). Volle maandlaag: 24 maanden. Gewone nacht: het korte
 * venster, tenzij de stand nog geen geslaagde historievraag tot `historieStart(eind)` kent; dan 24 maanden (inhalen).
 * Puur.
 */
export function planHistorie(
  inp: { maand: MaandBesluit; eind: string; stand: EenheidStand | null },
  sleutel: "historieVan" | "detailVan" | "uurschemaVan" = "historieVan",
): HistorieBesluit {
  const doel = historieStart(inp.eind);
  if (inp.maand.volledig) {
    const start = inp.maand.start < doel ? inp.maand.start : doel;
    return { start, historie: true, inhalen: false, reden: `${inp.maand.reden}; ${HISTORIE_MAANDEN} maanden` };
  }
  const van = inp.stand?.[sleutel] ?? null;
  if (van && van <= doel) return { start: inp.maand.start, historie: false, inhalen: false, reden: `historie compleet sinds ${van}` };
  return {
    start: doel, historie: true, inhalen: true,
    reden: van ? `inhalen: historie vanaf ${van}, doel ${doel}` : `inhalen: nog geen ${HISTORIE_MAANDEN} maanden historie opgehaald`,
  };
}

// ── Voor de lezers (datastand, feitenblad) ────────────────────────────────────

export interface BronStand {
  /** De dataset (WekelijkseEenheid of MAANDLAAG). */
  dataset: string;
  label: string;
  /** Laatst volledig opgehaald, "YYYY-MM-DD"; null: onbekend. */
  standVan: string | null;
  /** Hele dagen sinds standVan, op `nu`. */
  dagenOud: number | null;
  /** Wekelijks ververst (of, bij de maandlaag: de afgesloten maanden). */
  soort: "wekelijks" | "maand";
}

/** De stand per bron voor de lezers. Puur. */
export function bronStanden(stand: LaagStand, nu: Date): BronStand[] {
  const regel = (dataset: string, label: string, soort: BronStand["soort"]): BronStand => {
    const op = stand.get(dataset)?.volledigOp ?? null;
    const uren = urenSinds(op, nu);
    return { dataset, label, soort, standVan: op ? op.slice(0, 10) : null, dagenOud: uren === null ? null : Math.max(0, Math.floor(uren / 24)) };
  };
  return [
    // De eenheden van pakket 1 alleen als ze ooit zijn opgehaald: zonder migratie 135 (of bij een account zonder
    // productcampagne) bestaan ze niet, en "stand onbekend" zou dan een gat suggereren dat er niet is.
    ...WEKELIJKSE_EENHEID_NAMEN.filter((e) => !PAKKET1_EENHEDEN.includes(e) || stand.has(e)).map((e) => regel(e, WEKELIJKSE_EENHEDEN[e].label, "wekelijks")),
    regel(MAANDLAAG, "maandcijfers, afgesloten maanden (de lopende en de vorige maand elke nacht)", "maand"),
  ];
}

/**
 * Wat een lezer (feitenblad, landingspagina-audit) meekrijgt. Puur.
 *   - geen lezing (`res` null, bv. een terugtest: de stand is die van vandaag, niet van de peildatum): undefined;
 *   - een leesfout: null (het feitenblad zegt dan één keer dat de stand onbekend is);
 *   - GEEN ENKELE geregistreerde Google-sync (geen sync_runs: demo- en toets-klanten, die geseed worden): undefined.
 *     Dan is er geen wekelijkse laag en geen oude stand; "stand onbekend" zou voor geseede data niet kloppen en de
 *     evaluatieset en de toetsset veranderen (review stap "Weeklaag", punt 7);
 *   - anders per bron de datum.
 */
export function bronStandenVoorLezer(res: { stand: LaagStand; fout: string | null } | null, nu: Date): BronStand[] | null | undefined {
  if (!res) return undefined;
  if (res.fout) return null;
  if (res.stand.size === 0) return undefined;
  return bronStanden(res.stand, nu);
}

/** Eén zin per bron, voor het feitenblad en de datastand. */
export function bronStandTekst(b: BronStand): string {
  if (!b.standVan) return `${b.label}: stand onbekend (nog geen volledige ophaal geregistreerd)`;
  const oud = b.dagenOud === 0 ? "vandaag" : b.dagenOud === 1 ? "1 dag geleden" : `${b.dagenOud} dagen geleden`;
  return b.soort === "wekelijks"
    ? `${b.label}: stand van ${b.standVan} (${oud}); wekelijks ververst en direct na een gemelde wijziging`
    : `${b.label}: laatst volledig opgehaald op ${b.standVan} (${oud})`;
}

/**
 * De standregel van één bron voor een lezer die er acties op bouwt (de landingspagina-audit: de eindadressen uit
 * google_ads_ad_meta; review stap "Weeklaag", punt 8). undefined (geen Google-sync, terugtest): geen regel. null (de
 * stand niet te lezen): "stand onbekend". Puur.
 */
export function standRegelVoorBron(standen: readonly BronStand[] | null | undefined, dataset: WekelijkseEenheid): string | null {
  if (standen === undefined) return null;
  const b = standen?.find((x) => x.dataset === dataset);
  if (!b) return `${WEKELIJKSE_EENHEDEN[dataset].label}: stand onbekend (niet te lezen); noem hem niet als die van vandaag`;
  return bronStandTekst(b);
}
