/**
 * Google Ads → Supabase sync orchestrator.
 *
 * Central sync layer that:
 * - Fetches all required datasets from Google Ads API
 * - Writes them into Supabase tables
 * - Tracks sync status and freshness
 * - Updates dimension availability
 * - Handles partial failures safely
 *
 * Used by:
 * - /api/sync route (manual per-client sync)
 * - CLI backfill script (bulk sync)
 * - Future: scheduled sync
 *
 * ── REPARATIES 10 DECEMBER 2026 (pakket 1 van het sync-advies, met de review; quotum: kop van quotum.ts) ──────
 * Wat leeg of fout binnenkwam en nu klopt (de details staan bij de getter in lib/api/google-ads.ts; toets:
 * lib/sync/__sync_reparaties_test.ts; kolommen: migratie 134, GEDRAAID op 10 december 2026, met terugval):
 *   doel-CPA/-ROAS           uit target_cpa, target_roas, maximize_conversions.target_cpa_micros,
 *                            maximize_conversion_value.target_roas; portfolio via accessible_bidding_strategy (1 verzoek,
 *                            alleen bij een actieve portfoliocampagne). bidding_target_bron zegt waar het vandaan kwam.
 *   kwaliteitsscore          per maand uit metrics.historical_* (een echte reeks over het venster, 0 operaties); de
 *                            stand van vandaag alleen voor de lopende maand. quality_score_bron zegt welke (134).
 *   PMax-producten           uit shopping_performance_view zonder ad_group (met product-id); de assetgroeprijen alleen
 *                            als terugval, opgeteld over de bladeren in plaats van de goedkoopste listinggroep. Zonder
 *                            statusfilter: de maanden worden vervangen, en anders verdween de historie van een
 *                            gepauzeerde campagne. Het merk uit segments.product_brand.
 *   PMax-assetcijfers        metrics op asset_group_asset, totaal over het syncvenster, onder de maand van het EIND
 *                            van het venster (inventarisMaand; de plaatsingen ook), anders zag geen lezer ze.
 *   PMax-zoekcategorieën     cost blijft null (de bron levert geen kosten); de prompt verzint geen "€0".
 *   doelgroepen              audience_type uit ad_group_criterion.type; conversions_value werd al gelezen.
 *   RSA-label                NOT_APPLICABLE blijft NOT_APPLICABLE, de ruwe waarde in performance_label_ruw.
 *   wijzigingen              changed_fields bewaard.
 *   vertoningsaandeel        top en absolute top (search_top_is, search_abs_top_is).
 *   uitsluitingslijsten      alleen ENABLED-koppelingen en -lijsten, plus de lijst op accountniveau als hij via
 *                            customer_negative_criterion gekoppeld is (1 verzoek, alleen bij een accountlijst),
 *                            uitgevouwen over ENABLED- en PAUSED-campagnes.
 *   videoplaatsingen         dubbele sleutel: al opgelost op 9 december (somOpSleutel, 3426711).
 *
 * ── DE WEKELIJKSE LAAG EN DE MAANDLAAG (10 december 2026, stap 2 van het sync-advies; lib/sync/wekelijkse-laag.ts) ──
 *   uitsluitingen, advertenties (meta), afbeeldingsassets en de lijst van conversieacties: één keer per week per
 *   account (vaste weekdag uit client_id), plus bij een eerste of "alles"-sync, na 7 dagen, na een mislukte poging, en
 *   als change_status (1 verzoek, alleen als er iets over te slaan is) of de wijzigingsgeschiedenis (change_event, die
 *   daarvoor vóór het plan wordt opgehaald) een wijziging in dat soort onderdeel meldt. De campagne-instellingen ELKE
 *   nacht. De maandvragen elke nacht alleen over de lopende en de vorige maand (met het conversievenster van de acties),
 *   de afgesloten maanden op de weekdag en na een nacht waarin een maandvraag mislukte. Tabellen die per klant VERVANGEN werden, vervangen bij een kort venster alleen
 *   hun maanden (vervangVenster). De stand per dataset staat in sync_runs.dataset_results (`laag`, `overgeslagen`).
 *   Quotum: kop van lib/sync/quotum.ts. Toets: lib/sync/__wekelijkse_laag_test.ts.
 *
 * ── PAKKET 1 (10 december 2026, stap 3 van het sync-advies; lib/sync/pakket1.ts, migratie 135 GEDRAAID op 10 december 2026) ─────
 *   0 operaties (velden in bestaande vragen): biedstatus, primaire status met redenen, experiment, looptijd,
 *   locatie-instelling, Shopping-instellingen, gedeeld en aanbevolen budget (ads_campaign_metadata); meetinstellingen
 *   (ads_account_instellingen, uit de maandvraag FROM customer); het laatste signaal per conversieactie; client_type van
 *   een wijziging; beoordeling, primaire status en sterkte van advertenties en PMax-assets; de doelgroeplijst-id; status
 *   en matchbron van zoektermen. Nieuwe vragen (elk 1): zoekwoordinventaris en doelgroeplijsten (wekelijks), de
 *   productcatalogus (wekelijks, alleen met Shopping of PMax; vervangt de prijsvraag van elke nacht) en de
 *   PMax-zoektermen (elke nacht bij een actieve PMax-campagne). Quotum: kop van lib/sync/quotum.ts. Zonder 135 de oude
 *   vorm (kolom-terugval) en geen nieuwe vragen. Toets: lib/sync/__sync_pakket1_test.ts.
 *
 * ── DODE KOLOMMEN EN TABELLEN (niet verwijderd; stand 10 december 2026, telling uit een SELECT op echte klanten) ──
 *   ads_account_yoy, ads_campaign_yoy        geen schrijver; de maandanalyse rekent jaar op jaar uit de maandtabellen
 *                                            (lib/analysis/maandreeks.ts). Status: dood, lezers deels nog (demo, terugtest).
 *   ads_country_weekly                       geen schrijver. Status: dood.
 *   ads_pmax_placements                      wel geschreven, maar group_placement_view geeft voor PMax niets: 0 rijen.
 *                                            Status: leeg; PMax-plaatsingen staan in ads_video_placements (source pmax).
 *   merchant_product_snapshots               geen Merchant-koppeling (bewust, privacy par. 4). Status: leeg.
 *   ads_geo_performance_monthly.region_name, city_name
 *                                            regionName is altijd "" en city_name altijd null; regio's staan in
 *                                            ads_region_monthly. Status: dood.
 *   ads_region_monthly.spend_share           geen schrijver (wel op ads_country_monthly). Status: dood.
 *   ads_search_terms_wasteful.match_type     niet geschreven (de vraag heeft geen matchtype-segment). Status: dood.
 *   google_ads_checkout_funnel(_daily): sessions en de *_rate-kolommen
 *                                            niet geschreven; de stapkolommen alleen voor de acties in
 *                                            checkout_action_map (vaak alleen aankopen). Status: deels gevuld.
 *   google_ads_product_performance: ctr, cpc, conversion_rate, cpa, roas
 *                                            niet geschreven (de lezers rekenen zelf). mc_* alleen uit Merchant Center
 *                                            (leeg), mc_price ook uit shopping_product. product_brand sinds 10 december
 *                                            uit segments.product_brand (de productvraag). Status: dood/leeg, merk gevuld.
 *   ads_pmax_asset_performance.performance_label
 *                                            altijd UNSPECIFIED: het veld bestaat niet op asset_group_asset (v23).
 *                                            Status: dood.
 *   ads_video_placements.clicks/cost/conversions voor source pmax
 *                                            Google levert voor PMax alleen vertoningen; metrics_complete = false.
 *                                            Status: bewust 0 met vlag.
 *   google_dag_stand.conversie_selectie      leeg zolang een klant geen conversieselectie heeft. Status: verwacht.
 */

import type { SupabaseClient } from "@supabase/supabase-js";
import {
  getAccountMetricsByMonth,
  getAccountMetricsByWeek,
  getCampaignMetricsByMonth,
  getCampaignImpressionShareByMonth,
  getAdGroupPerformanceByMonth,
  getWastefulSearchTermsByMonth,
  getChangeHistoryVoorSync,
  getCampaignMetadata,
  getKeywordPerformanceByMonth,
  getSearchTermsByMonth,
  getProductPerformanceByMonth,
  getShoppingProducten,
  getZoekwoordInventaris,
  getDoelgroeplijsten,
  getPmaxZoektermenByMonth,
  getAutoApplyAbonnementen,
  accountInstellingenUitRijen,
  tijdzoneUitRijen,
  getDevicePerformanceByMonth,
  getGeoPerformanceByMonth,
  getRegionPerformanceByMonth,
  getNetworkPerformanceByMonth,
  getCreativePerformanceByMonth,
  getAssetGroupPerformanceByMonth,
  getAudiencePerformanceByMonth,
  getAdSchedulePerformance,
  getCheckoutFunnelByMonth,
  getCheckoutFunnelByDay,
  getAccountMetricsByDay,
  getCampaignMetricsByDay,
  getGeoPerformanceByDay,
  getRegionPerformanceByDay,
  type CheckoutActieMap,
  getRsaAssetMetricsByMonth,
  getAdMeta,
  getDisplayImageAssets,
  getAdGroupNegatives,
  getCampaignNegatives,
  getSharedSetNegatives,
  getPmaxAssetPerformanceByMonth,
  inventarisMaand,
  getPmaxNetworkBreakdownByMonth,
  getPmaxPlacementsByMonth,
  getVideoPlacementsByMonth,
  getPmaxPlacementViewByMonth,
  getPmaxSearchCategoriesByMonth,
  peilShoppingView,
  getConversionActions,
  getConversieactiesPerMaand,
  type ProductPerformanceMonthlyRow,
  type KeywordPerformanceRow,
  getPortfolioBieddoelen,
  metPortfolioDoelen,
  getGewijzigdeSoorten,
  type GoogleAdsCredentials,
  type StaatLabelCache,
} from "../api/google-ads";
import { addYears } from "../analysis/helpers";
import { rsaAssetToDbRow, rsaRijZonder134, adMetaToDbRow, displayImageAssetToDbRow, eenRijPerAd, AD_META_KOLOMMEN_135 } from "../api/google-ads-rsa-transform";
import type { ProductStand } from "../api/google-ads-stand";
import {
  bestaandeTabellen, heeftProductcampagne, opgeslagenPrijzen, prijzenUitProducten, productVenster, syncPakket1, PRODUCTEN_TABEL,
} from "./pakket1";
import { schrijfMetTerugval, zonderKolommen } from "./kolom-terugval";
import { markeerNietTeruggekomen } from "./campagne-metadata-stand";
// De zoekterm-query splitst rijen per match-type (segments.search_term_match_type); de
// dedup verderop kent dat segment niet en zou een van de rijen weggooien MET zijn metrics.
// Eerst optellen, dan pas dedupliceren.
import { aggregateSearchTermsByMonth } from "../api/google-ads-search-term-aggregate";
import { negativesToDbRows, vouwAccountlijstUit } from "../api/google-ads-negatives-transform";
import { schrijfUitsluitingen } from "./uitsluitingen-opslag";
import { syncMerchantProductSnapshots } from "../api/merchant-products";
import { moetPrijzenVragen } from "./productprijzen";
import { logger } from "@/lib/logger";
import { dashboardConversionActionIds } from "@/lib/analysis/channel-conversion-config";
import { schrijftabel } from "@/lib/data-access/feitentabellen";
import { projecteerNaarFactCore } from "./projectie";
import { withFetchFailures, hasFetchFailure, currentFetchFailures } from "../api/fetch-failures";
import { foutKern } from "../api/google-ads-fout";
import { toegangsfout as toegangsfoutVan, eersteToegangsfout, TOEGANG_VERLOPEN, type Toegangsfout } from "./toegangsfout";
import { leegTerwijlDataBestond } from "./leeg-antwoord";
import { productLeegMelding, shoppingZonderProductrijen } from "./product-dekking";
import { leesConversieStand, syncConversieacties, ACTIE_KOLOMMEN_135 } from "./conversieacties";
import { dagquotumOp, eersteDagquotum, QUOTUM_OP, type Dagquotum } from "./quotum";
import { maandagVanWeek } from "../api/google-weekvensters";
import {
  leesLaagStand, planVooraf, poortVanaf, planNaPoort, planMaandvenster, overslaanTekst, conversieVensterDagen, maandSelectie,
  gebeurtenissenUit, MAANDLAAG, WEKELIJKSE_EENHEID_NAMEN, STANDAARD_CONVERSIEVENSTER_DAGEN,
  planHistorie, historieStart, HISTORIE_DATASETS, DETAIL_GETTERS, vanafMaand, historieBeschikbaarheid, pmaxMaandenVoorPlaatsingen,
  uurschemaPeriodeEinde,
  type LaagInfo, type HistorieBesluit, type LaagPlan, type WekelijkseEenheid, type PoortUitkomst, type ConversieactieVenster,
} from "./wekelijkse-laag";
import { lokaal } from "./nacht-tijdzone";
import { zoektermenBovenCampagne, beschrijfZoektermOverschrijding } from "./invarianten";
import { budgetVoorMaand } from "./budget-stand";
import { buildRegionRows, overslaanSamenvatting } from "@/lib/geo/region-rows";
import { bewaarKlantValuta, valutaUitGoogleRijen } from "@/lib/tenancy/klant-valuta";
import {
  accountDagRijen, campagneDagRijen, DAG_SLEUTELS, landDagRijen, leesGoogleDagStand, regioDagRijen,
  checkoutDagRijen, selectieSleutel, syncGoogleDagen, GOOGLE_DAG_MAX_STUKKEN, type DagTabel, type DagVenster,
} from "./google-dagen";

// ── Types ──────────────────────────────────────────────────────────────────

export type SyncType = "manual" | "scheduled" | "pre_analysis" | "backfill";
export type SyncStatus = "running" | "success" | "partial" | "failed";

export interface DatasetResult {
  name: string;
  rows: number;
  success: boolean;
  error?: string;
  /**
   * De bron gaf niet alles (de wijzigingsgeschiedenis op het plafond van 10.000 rijen per pagina).
   * Staat in sync_runs.dataset_results; de maandanalyse leest hem (lib/analysis/wijzigingen.ts) en
   * zegt dan nooit "geen wijzigingen".
   */
  afgekapt?: boolean;
  /** Een invariant die niet klopt maar de dataset niet ongeldig maakt (lib/sync/invarianten.ts). */
  waarschuwingen?: string[];
  /**
   * De wekelijkse laag sloeg deze dataset over (lib/sync/wekelijkse-laag.ts): niets opgehaald, niets geschreven, de
   * opgeslagen stand van `laag.volledigOp` blijft. Telt als geslaagd (de data is er), niet in ads_dimension_availability.
   */
  overgeslagen?: string;
  /** De stand van de wekelijkse laag of de maandlaag (lib/sync/wekelijkse-laag.ts): wanneer laatst volledig opgehaald. */
  laag?: LaagInfo;
  /**
   * Mislukt, maar telt niet mee voor de status van de run (runStatusUit), met de reden. Alleen een vraag die Google
   * WEIGERT (een queryError: de vraag zelf is fout) op een dataset uit VRAAGWEIGERING_BUITEN_STATUS. De dataset blijft
   * mislukt: de eigen stand blijft open en de volledigheidscontrole zegt "ophalen mislukt" met de fout.
   */
  buitenStatus?: string;
}

export interface SyncResult {
  runId: string | null;
  clientId: string;
  status: SyncStatus;
  startedAt: string;
  finishedAt: string;
  datasetsAttempted: number;
  datasetsSucceeded: number;
  datasetsFailed: number;
  totalRowsWritten: number;
  datasetResults: DatasetResult[];
  dateRangeStart: string;
  dateRangeEnd: string;
  errorSummary: string | null;
  /** Mislukt omdat de TOEGANG weg is (lib/sync/toegangsfout.ts): de route en de cron markeren
   *  daarop de bureaukoppeling (verwerkGoogleToegang); client_sync_status staat dan op
   *  toegang_verlopen. Null bij elke andere uitkomst. */
  toegangsfout: Toegangsfout | null;
  /** Raakte deze sync het DAGquotum van het project (lib/sync/quotum.ts)? Dan start de nachtsync geen
   *  nieuwe klant meer, en zegt de knop "quotum op, probeer het later" in plaats van een kapotte koppeling.
   *  Ook bij partial gezet; null als er geen dagquotumfout was. */
  quotum: Dagquotum | null;
}

/**
 * De dagquotumfout uit de meldingen van een run, zonder de PMax-zoektermcategorieën: die bron kan een
 * RESOURCE_EXHAUSTED geven die alleen over het account gaat ("You may get a RESOURCE_EXHAUSTED error if
 * you use campaign_search_term_insight too often on an account", developers.google.com/google-ads/api/
 * performance-max/campaign-criterion-reporting). Zonder scope in de melding is dat niet van het quotum
 * van het project te onderscheiden, en raakt het project echt zijn quotum, dan falen de andere datasets
 * ook (ze lopen tegelijk of erna).
 */
export function quotumVanRun(meldingen: readonly string[]): Dagquotum | null {
  return eersteDagquotum(meldingen.filter((m) => !m.startsWith("ads_pmax_search_categories:")));
}

export interface SyncOptions {
  supabase: SupabaseClient;
  credentials: GoogleAdsCredentials;
  clientId: string;
  customerId: string;
  syncType: SyncType;
  triggeredBy?: string;
  /** Een sync_runs-rij die al vastgelegd is (de reservering van de eerste sync); anders een nieuwe. */
  runId?: string;
  /**
   * Override date range (default: 13 months, getDateRange13Months; de maandreeksen per account en campagne 24, planHistorie in
   * lib/sync/wekelijkse-laag.ts). Gegeven: de maandvragen vragen precies dit venster (geen maandlaag, geen historie).
   */
  startDate?: string;
  endDate?: string;
  /**
   * Alles ophalen, ook wat de wekelijkse laag en de maandlaag zouden overslaan (lib/sync/wekelijkse-laag.ts): de eerste
   * sync (lib/sync/eerste-sync.ts) en een handmatige "alles"-sync (POST /api/sync met { alles: true }).
   */
  volledig?: boolean;
  /** Het moment van de run voor de weekdag en de stand; alleen tests zetten hem. */
  nu?: Date;
}

// ── Helpers ────────────────────────────────────────────────────────────────

function fmt(d: Date): string {
  // Use local date parts to avoid UTC timezone shift
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

/**
 * Het venster van een sync: van de 1e van de maand 14 maanden terug tot en met VANDAAG. Met `tijdzone` (de tijdzone van
 * het account, taak 33) is "vandaag" de datum in die tijdzone, niet die van de server (UTC op Vercel): een account in
 * Sydney dat om 01:07 lokaal synct (14:07 UTC de dag ervoor) vraagt dan tot en met zijn eigen vandaag, en "gisteren" is
 * daar afgesloten. Zonder tijdzone (een eerste sync, of een stand zonder tijdzone): de datum van de server, zoals voorheen.
 */
export function getDateRange13Months(now: Date = new Date(), tijdzone?: string | null): { startDate: string; endDate: string } {
  const [jaar, maand, dag] = tijdzone
    ? lokaal(now.getTime(), tijdzone).datum.split("-").map(Number)
    : [now.getFullYear(), now.getMonth() + 1, now.getDate()];
  const endDate = `${jaar}-${String(maand).padStart(2, "0")}-${String(dag).padStart(2, "0")}`;
  // Go 14 months back to ensure we have 13 complete months + current partial
  const startMonth = maand - 14; // can be negative
  const startYear = jaar + Math.floor((startMonth - 1) / 12);
  const startMon = ((startMonth - 1 + 120) % 12) + 1; // normalize to 1-12
  const startDate = `${startYear}-${String(startMon).padStart(2, "0")}-01`;
  return { startDate, endDate };
}

function roas(value: number, cost: number): number {
  return cost > 0 ? parseFloat((value / cost).toFixed(4)) : 0;
}

function normalizeOfferId(value: string | null | undefined): string {
  return String(value || "")
    .trim()
    .toLowerCase()
    .replace(/^online:/, "");
}

/** Deduplicate rows by composite key before upserting */
export function dedup(rows: Record<string, unknown>[], keyColumns: string[]): Record<string, unknown>[] {
  const seen = new Map<string, Record<string, unknown>>();
  for (const row of rows) {
    const key = keyColumns.map((c) => String(row[c] ?? "")).join("|||");
    seen.set(key, row);
  }
  return Array.from(seen.values());
}

/**
 * Voegt rijen met dezelfde sleutel samen en telt de opgegeven metrics op; de overige velden komen
 * van de eerste rij. Voor tabellen waarvan de sleutel grover is dan de bron (geen ad group), zodat
 * Postgres niet het hele blok weigert ("ON CONFLICT DO UPDATE command cannot affect row a second time").
 */
export function somOpSleutel(rows: Record<string, unknown>[], keyColumns: string[], somKolommen: string[]): Record<string, unknown>[] {
  const per = new Map<string, Record<string, unknown>>();
  for (const row of rows) {
    const key = keyColumns.map((c) => String(row[c] ?? "")).join("|||");
    const er = per.get(key);
    if (!er) { per.set(key, { ...row }); continue; }
    for (const k of somKolommen) er[k] = Math.round((Number(er[k] ?? 0) + Number(row[k] ?? 0)) * 100) / 100;
  }
  return Array.from(per.values());
}

/** De kolommen van ads_pmax_asset_performance die migratie 135 toevoegt (zonder 135: weggelaten). */
export const PMAX_ASSET_KOLOMMEN_135: readonly string[] = ["primary_status", "asset_group_status", "approval_status"];

/** De kolommen van ads_campaign_metadata die migratie 135 toevoegt (pakket 1; zonder 135: weggelaten). */
export const CAMPAGNE_META_KOLOMMEN_135: readonly string[] = [
  "bidding_strategy_system_status", "primary_status", "primary_status_reasons", "experiment_type", "start_date_time", "end_date_time",
  "geo_target_positive", "geo_target_negative", "budget_explicitly_shared", "budget_period", "budget_recommended", "shopping_priority",
  "shopping_merchant_id", "shopping_feed_label",
];

/** Eén rij voor ads_campaign_metadata, met de velden van 134 en 135. Puur; getest in lib/sync/__sync_pakket1_test.ts. */
export function campagneMetaRij(cm: import("../api/google-ads").CampaignMetadata, clientId: string): Record<string, unknown> {
  return {
    client_id: clientId, campaign_id: cm.campaignId, campaign_name: cm.campaignName, campaign_type: cm.campaignType, bidding_strategy: cm.biddingStrategy,
    bidding_strategy_target: cm.biddingStrategyTarget, bidding_target_bron: cm.biedDoelBron, bidding_strategy_resource: cm.portfolioStrategie,
    budget_amount: cm.budgetAmount, budget_type: cm.budgetType, serving_status: cm.servingStatus,
    bidding_strategy_system_status: cm.biedSysteemStatus ?? null, primary_status: cm.primaireStatus ?? null,
    primary_status_reasons: cm.primaireStatusRedenen && cm.primaireStatusRedenen.length > 0 ? cm.primaireStatusRedenen.join(",") : null,
    experiment_type: cm.experimentType ?? null, start_date_time: cm.startDatumTijd ?? null, end_date_time: cm.eindDatumTijd ?? null,
    geo_target_positive: cm.geoPositief ?? null, geo_target_negative: cm.geoNegatief ?? null, budget_explicitly_shared: cm.budgetGedeeld ?? null,
    budget_period: cm.budgetPeriode ?? null, budget_recommended: cm.aanbevolenBudget ?? null, shopping_priority: cm.shoppingPrioriteit ?? null,
    shopping_merchant_id: cm.shoppingMerchantId ?? null, shopping_feed_label: cm.shoppingFeedLabel ?? null,
    updated_at: new Date().toISOString(),
  };
}

/** De kolommen van ads_keyword_performance_monthly die migratie 134 toevoegt (zonder 134: weggelaten). */
export const ZOEKWOORD_KOLOMMEN_134: readonly string[] = ["quality_score_bron", "creative_quality", "post_click_quality", "search_predicted_ctr"];

/** Eén rij voor ads_keyword_performance_monthly, met de QS van die maand en waar hij vandaan komt. Puur. */
export function zoekwoordMaandRij(k: KeywordPerformanceRow, clientId: string, now: string): Record<string, unknown> {
  return {
    client_id: clientId, month: k.date, campaign_id: k.campaignId, campaign_name: k.campaignName, ad_group_id: k.adGroupId, ad_group_name: k.adGroupName,
    keyword_id: k.keywordId, keyword_text: k.keywordText, match_type: k.matchType, impressions: k.impressions, clicks: k.clicks, cost: k.cost,
    conversions: k.conversions, conversions_value: k.conversionsValue, ctr: k.ctr, avg_cpc: k.avgCpc, conversion_rate: k.conversionRate,
    cost_per_conversion: k.costPerConversion, quality_score: k.qualityScore, quality_score_bron: k.qualityScoreBron,
    creative_quality: k.creativeQuality, post_click_quality: k.postClickQuality, search_predicted_ctr: k.searchPredictedCtr, synced_at: now,
  };
}

/**
 * De rijen voor ads_product_performance_monthly: opgeteld per sleutel (klant, producttitel, campagne, maand), de
 * verhoudingen daarna. Puur; getest in lib/sync/__sync_reparaties_test.ts.
 */
export function productMaandRijen(prodRaw: readonly ProductPerformanceMonthlyRow[], clientId: string, now: string): Record<string, unknown>[] {
  const opgeteld = somOpSleutel(prodRaw.map((p) => ({
    client_id: clientId, month: p.date, campaign_name: p.campaignName, campaign_type: p.campaignType, product_title: p.productTitle,
    product_id: p.productId || null, impressions: Number(p.impressions), clicks: Number(p.clicks), cost: p.cost, conversions: p.conversions,
    conversions_value: p.conversionsValue, synced_at: now,
  })), ["client_id", "product_title", "campaign_name", "month"], ["impressions", "clicks", "cost", "conversions", "conversions_value"]);
  return opgeteld.map((r) => {
    const imp = Number(r.impressions), kl = Number(r.clicks), k = Number(r.cost), conv = Number(r.conversions), w = Number(r.conversions_value);
    return { ...r, ctr: imp > 0 ? kl / imp : 0, roas: roas(w, k), cost_per_conversion: conv > 0 ? k / conv : 0 };
  });
}

/**
 * De verspillende zoektermen per (client, maand, term), opgeteld over campagnes en
 * advertentiegroepen; campagne en advertentiegroep van de duurste rij. Zie lib/sync/budget-stand.ts.
 */
export function wastefulPerTerm(rijen: Record<string, unknown>[]): Record<string, unknown>[] {
  const opKosten = [...rijen].sort((a, b) => Number(b.cost ?? 0) - Number(a.cost ?? 0));
  return somOpSleutel(opKosten, ["client_id", "week_start", "search_term"], ["impressions", "clicks", "cost"]);
}

export async function upsertBatch(
  supabase: SupabaseClient,
  table: string,
  rows: Record<string, unknown>[],
  conflictColumns: string
): Promise<number> {
  if (rows.length === 0) return 0;
  const CHUNK = 500;
  let written = 0;
  const fouten: string[] = [];
  for (let i = 0; i < rows.length; i += CHUNK) {
    const chunk = rows.slice(i, i + CHUNK);
    const { error } = await supabase.from(table).upsert(chunk, { onConflict: conflictColumns, ignoreDuplicates: false });
    if (error) {
      logger.error(`[sync] ${table} chunk error:`, error.message);
      fouten.push(error.message);
    } else {
      written += chunk.length;
    }
  }
  // Een mislukte chunk werd alleen gelogd, waarna de dataset alsnog als geslaagd werd geboekt.
  // De logregel leest niemand; de statusregel in de UI wel. Die moet de waarheid vertellen.
  if (fouten.length > 0) throw new Error(`${table}: ${fouten.length} van de ${Math.ceil(rows.length / CHUNK)} chunk(s) mislukt — ${fouten[0]}`);
  return written;
}

/**
 * Vervangt alle rijen van een klant in één tabel.
 *
 * DE VOLGORDE HIER IS HET HELE PUNT. Eerst werd er verwijderd en dáárna gekeken of er iets te
 * schrijven viel. Dat maakte van elke tijdelijke API-storing een wisser: de 24 getters in
 * lib/api/google-ads.ts eindigen allemaal op `catch { return []; }`, dus een netwerkfout, een
 * quota-limiet of een verlopen token levert een lege array op. Die ging hier naar binnen, alles
 * werd verwijderd, er kwam niets voor terug — en omdat syncDataset alleen op een throw let, werd
 * de run als geslaagd geregistreerd. Stille, permanente historie-verlies op zeventien tabellen,
 * waaronder ads_country_monthly.
 *
 * Niets binnengekregen betekent nu: niets aanraken. De prijs is dat een klant die écht naar nul
 * gaat (laatste negatieve zoekwoord verwijderd) zijn oude rijen houdt tot de volgende sync met
 * inhoud. Verouderde data is hinderlijk; gewiste historie is niet terug te halen.
 */
export async function replaceBatch(
  supabase: SupabaseClient,
  table: string,
  rows: Record<string, unknown>[],
  clientId: string
): Promise<number> {
  if (rows.length === 0) {
    logger.warn(`[sync] ${table}: geen rijen ontvangen, bestaande data blijft staan`);
    return 0;
  }
  // Een mislukt verwijderen gooit (review 11 december 2026): anders kwamen de nieuwe rijen naast de oude (of botsten ze op
  // de sleutel), en las de dataset als geslaagd met een stand die niemand schreef.
  const { error: wisFout } = await supabase.from(table).delete().eq("client_id", clientId);
  if (wisFout) throw new Error(`${table}: oude stand niet te vervangen — ${wisFout.message}`);
  const CHUNK = 500;
  let written = 0;
  const fouten: string[] = [];
  for (let i = 0; i < rows.length; i += CHUNK) {
    const chunk = rows.slice(i, i + CHUNK);
    const { error } = await supabase.from(table).insert(chunk);
    if (error) { logger.error(`[sync] ${table} chunk error:`, error.message); fouten.push(error.message); }
    else written += chunk.length;
  }
  // Hier is al verwijderd, dus een mislukte schrijfactie laat de tabel leeg achter. Dat mag niet
  // als "geslaagd" de logs in: gooien zodat syncDataset het als mislukt registreert.
  if (fouten.length > 0) throw new Error(`${table}: ${fouten.length} chunk(s) mislukt — ${fouten[0]}`);
  return written;
}

/**
 * Vervangt van één klant alleen de MAANDEN die in `rows` staan; oudere maanden blijven staan. Met
 * `campagneKolom` ook alleen de campagnes die in `rows` staan: de PMax-query haalt alleen ENABLED
 * campagnes op, en zonder die grens wiste elke nacht de rijen van een in deze of vorige maand gepauzeerde
 * campagne voor die twee maanden, terwijl die campagne in die maand wel verkeer had (review 8 december
 * 2026). Grens: een actieve campagne die nu voor beide maanden niets teruggeeft, houdt zijn oude rijen.
 *
 * Voor ads_pmax_search_categories (8 december 2026): die haalt sindsdien alleen de laatste volle en de
 * lopende maand op (het quotum, zie getPmaxSearchCategoriesByMonth). replaceBatch zou dan elke nacht
 * alle oudere maanden wissen, en appendBatch valt live terug op replaceBatch: de unieke sleutel
 * (client_id, campaign_id, category_label, month) uit scripts/pmax-tables.sql staat niet in de database
 * (pg_indexes, gelezen 8 december 2026: alleen de pkey en een gewone index). Zoals replaceBatch: niets
 * binnengekregen is niets aanraken, en een mislukte schrijfactie gooit.
 */
export async function vervangMaanden(
  supabase: SupabaseClient,
  table: string,
  rows: Record<string, unknown>[],
  clientId: string,
  maandKolom = "month",
  campagneKolom: string | null = null,
): Promise<number> {
  if (rows.length === 0) {
    logger.warn(`[sync] ${table}: geen rijen ontvangen, bestaande data blijft staan`);
    return 0;
  }
  const maanden = [...new Set(rows.map((r) => String(r[maandKolom] ?? "")).filter(Boolean))];
  let wis = supabase.from(table).delete().eq("client_id", clientId).in(maandKolom, maanden);
  if (campagneKolom) wis = wis.in(campagneKolom, [...new Set(rows.map((r) => String(r[campagneKolom] ?? "")).filter(Boolean))]);
  const { error: wisFout } = await wis;
  if (wisFout) throw new Error(`${table}: oude maanden niet te vervangen — ${wisFout.message}`);
  const CHUNK = 500;
  let written = 0;
  const fouten: string[] = [];
  for (let i = 0; i < rows.length; i += CHUNK) {
    const chunk = rows.slice(i, i + CHUNK);
    const { error } = await supabase.from(table).insert(chunk);
    if (error) { logger.error(`[sync] ${table} chunk error:`, error.message); fouten.push(error.message); }
    else written += chunk.length;
  }
  if (fouten.length > 0) throw new Error(`${table}: ${fouten.length} chunk(s) mislukt — ${fouten[0]}`);
  return written;
}

/**
 * Schrijft het uurschema per maand (ads_ad_schedule_performance; lib/sync/wekelijkse-laag.ts, UURSCHEMA_GETTER). Met het
 * hele venster (`heelVenster`: de volle maandlaag of het eenmalig inhalen) de rijen van de klant vervangen, zodat ook het
 * oude totaal over het venster (period_start 14 maanden terug, period_end de dag van die sync) verdwijnt; anders alleen
 * de maanden in `rows` (period_start). Niets binnengekregen is niets aanraken, zoals replaceBatch en vervangMaanden.
 */
export async function schrijfUurschema(supabase: SupabaseClient, clientId: string, heelVenster: boolean, rows: Record<string, unknown>[]): Promise<number> {
  return heelVenster
    ? replaceBatch(supabase, "ads_ad_schedule_performance", rows, clientId)
    : vervangMaanden(supabase, "ads_ad_schedule_performance", rows, clientId, "period_start");
}

/**
 * Vervangt alle rijen van een klant, OOK als er niets binnenkwam (review pakket 1, punten 2 en 7). Alleen voor een STAND
 * waarvan de vraag GOOIT bij een fout (getAdMeta, getZoekwoordInventaris, getDoelgroeplijsten, getShoppingProducten:
 * geen `catch { return [] }`), zodat een leeg antwoord echt "Google heeft er geen" is: Merchant Center ontkoppeld, alle
 * lijsten verwijderd, een account met alleen PMax (geen zoekwoorden meer), elke advertentie verwijderd. replaceBatch liet
 * dan de oude stand staan, en die las als de stand van vandaag. Een mislukt verwijderen gooit.
 */
export async function vervangOokLeeg(supabase: SupabaseClient, table: string, rows: Record<string, unknown>[], clientId: string): Promise<number> {
  if (rows.length > 0) return replaceBatch(supabase, table, rows, clientId);
  const { error } = await supabase.from(table).delete().eq("client_id", clientId);
  if (error) throw new Error(`${table}: oude stand niet te wissen — ${error.message}`);
  logger.info(`[sync] ${table}: Google gaf geen rijen; de oude stand is gewist (een stand, geen historie)`);
  return 0;
}

/**
 * Vervangt van een klant de maanden van `van` t/m `tot` (YYYY-MM-DD), ook als er niets binnenkwam: voor de PMax-zoektermen,
 * waarvan de vraag gooit bij een fout (getPmaxZoektermenByMonth). Een leeg antwoord wist het venster (review pakket 1,
 * punt 7); de maanden daarvóór blijven (de snoeiregel van 077/135 doet de rest).
 */
export async function vervangVensterOokLeeg(
  supabase: SupabaseClient, table: string, rows: Record<string, unknown>[], clientId: string, van: string, tot: string, maandKolom = "month",
): Promise<number> {
  const { error } = await supabase.from(table).delete().eq("client_id", clientId).gte(maandKolom, van).lte(maandKolom, tot);
  if (error) throw new Error(`${table}: venster niet te wissen — ${error.message}`);
  return rows.length > 0 ? vervangMaanden(supabase, table, rows, clientId, maandKolom) : 0;
}

/**
 * Postgres meldt met deze code dat er geen unieke sleutel is die bij de ON CONFLICT past.
 * Zie https://www.postgresql.org/docs/current/errcodes-appendix.html
 */
const GEEN_UNIEKE_SLEUTEL = "42P10";

/**
 * Schrijft weg zonder de bestaande historie te wissen.
 *
 * Het verschil met replaceBatch is wat er met oudere rijen gebeurt. replaceBatch verwijdert
 * eerst alles van de klant, waardoor de tabel nooit meer kan bevatten dan wat de laatste sync
 * ophaalde — veertien maanden. Deze functie werkt bij en laat staan wat er al was, zodat de
 * tabel elke maand een maand langer wordt. Dat is precies wat je wilt voor tijdreeksen: Google
 * bewaart zoektermdata niet onbeperkt, en wat daar uit het venster loopt is definitief weg
 * tenzij wij het zelf hebben bewaard.
 *
 * Alleen voor tabellen waar dat KLOPT. Een tabel die de huidige toestand beschrijft — de
 * uitsluitingenlijst bijvoorbeeld — hoort wel gewist te worden, anders blijft een verwijderde
 * uitsluiting eeuwig staan. Zie de opmerking onderaan
 * scripts/pending-migration-history-accumulation.sql.
 *
 * Valt terug op replaceBatch zolang de unieke sleutel er nog niet is. Zonder die terugval zou
 * deze wijziging de sync breken op elke omgeving waar de migratie nog niet is gedraaid; met de
 * terugval verandert er daar niets en begint het aangroeien vanzelf zodra de sleutels er zijn.
 */
export async function appendBatch(
  supabase: SupabaseClient,
  table: string,
  rows: Record<string, unknown>[],
  conflictColumns: string,
  clientId: string,
  /**
   * Alleen bij een KORT venster (de maandlaag, lib/sync/wekelijkse-laag.ts): de maandkolom. Valt de schrijfstap dan
   * terug (geen unieke sleutel), dan worden alleen die maanden vervangen en niet de hele klant: replaceBatch zou
   * anders elke maand buiten het korte venster wissen.
   */
  kortVensterMaandKolom?: string,
): Promise<number> {
  if (rows.length === 0) {
    logger.warn(`[sync] ${table}: geen rijen ontvangen, bestaande data blijft staan`);
    return 0;
  }
  const CHUNK = 500;
  let written = 0;
  const fouten: string[] = [];
  for (let i = 0; i < rows.length; i += CHUNK) {
    const chunk = rows.slice(i, i + CHUNK);
    const { error } = await supabase.from(table).upsert(chunk, { onConflict: conflictColumns, ignoreDuplicates: false });
    if (error) {
      if ((error as { code?: string }).code === GEEN_UNIEKE_SLEUTEL) {
        logger.warn(
          `[sync] ${table}: nog geen unieke sleutel op (${conflictColumns}), dus terug naar vervangen. ` +
          "Historie ouder dan het syncvenster gaat hierbij verloren; draai " +
          "scripts/pending-migration-history-accumulation.sql om dat te stoppen."
        );
        return kortVensterMaandKolom
          ? vervangMaanden(supabase, table, rows, clientId, kortVensterMaandKolom)
          : replaceBatch(supabase, table, rows, clientId);
      }
      logger.error(`[sync] ${table} chunk error:`, error.message);
      fouten.push(error.message);
    } else written += chunk.length;
  }
  if (fouten.length > 0) throw new Error(`${table}: ${fouten.length} chunk(s) mislukt — ${fouten[0]}`);
  return written;
}


/**
 * De meldingen van de gefaalde getters, ontdubbeld, als " (melding; melding)". Per melding de KERN
 * (lib/api/google-ads-fout.ts: status, errorCode, Google-melding, veldpad, waarde), niet de eerste
 * 300 tekens: die vielen bij een Google-fout vóór de errorCode af, en dan stond in
 * sync_runs.dataset_results alleen "INVALID_ARGUMENT" (8 december 2026).
 */
function ophaalMeldingen(bronnen: readonly string[]): string {
  const meldingen = [...new Set(currentFetchFailures().filter((f) => bronnen.includes(f.source)).map((f) => foutKern(f.message, 600)))];
  return meldingen.length > 0 ? ` (${meldingen.join("; ")})` : "";
}

// Welke getter voedt welke dataset. Expliciet, want dit is de enige plek waar de koppeling
// tussen "de API-call faalde" en "deze tabel is niet bijgewerkt" wordt gelegd — en die koppeling
// moet je kunnen nalezen zonder de dertig-voudige Promise.all te ontrafelen.
//
// Zonder dit werd een mislukte ophaal een lege array, en een lege array een geslaagde dataset met
// nul rijen. De statusregel zei dan "geslaagd" terwijl er niets was opgehaald, en de analyse
// meldde vervolgens "geen data beschikbaar" in plaats van "de sync faalt".
export const FETCH_SOURCE_BY_DATASET: Record<string, string[]> = {
  ads_account_monthly: ["getAccountMetricsByMonth"],
  ads_account_weekly: ["getAccountMetricsByWeek"],
  ads_campaign_monthly: ["getCampaignMetricsByMonth"],
  ads_campaign_impression_share: ["getCampaignImpressionShareByMonth"],
  ads_adgroup_monthly: ["getAdGroupPerformanceByMonth"],
  ads_search_terms_wasteful: ["getWastefulSearchTermsByMonth"],
  ads_change_history: ["getChangeHistoryVoorSync"],
  ads_campaign_metadata: ["getCampaignMetadata"],
  ads_keyword_performance_monthly: ["getKeywordPerformanceByMonth"],
  ads_search_terms_monthly: ["getSearchTermsByMonth"],
  ads_device_performance_monthly: ["getDevicePerformanceByMonth"],
  ads_network_performance_monthly: ["getNetworkPerformanceByMonth"],
  ads_creative_performance: ["getCreativePerformanceByMonth"],
  ads_asset_group_performance_monthly: ["getAssetGroupPerformanceByMonth"],
  ads_product_performance_monthly: ["getProductPerformanceByMonth"],
  ads_geo_performance_monthly: ["getGeoPerformanceByMonth"],
  ads_region_monthly: ["getRegionPerformanceByMonth"],
  ads_audience_performance_monthly: ["getAudiencePerformanceByMonth"],
  ads_ad_schedule_performance: ["getAdSchedulePerformance"],
  google_ads_product_performance: ["getProductPerformanceByMonth"],
  google_ads_checkout_funnel: ["getCheckoutFunnelByMonth"],
  ads_pmax_asset_performance: ["getPmaxAssetPerformanceByMonth"],
  ads_pmax_network_breakdown: ["getPmaxNetworkBreakdownByMonth"],
  ads_pmax_placements: ["getPmaxPlacementsByMonth"],
  ads_video_placements: ["getVideoPlacementsByMonth", "getPmaxPlacementViewByMonth"],
  ads_pmax_search_categories: ["getPmaxSearchCategoriesByMonth"],
  // De landtabellen worden uit geoRaw afgeleid, dus ze delen die bron.
  ads_campaign_country_monthly: ["getGeoPerformanceByMonth"],
  ads_country_monthly: ["getGeoPerformanceByMonth"],
  ads_country_yoy: ["getGeoPerformanceByMonth"],
  ads_country_impression_share: ["getGeoPerformanceByMonth"],
  google_ads_rsa_assets: ["getRsaAssetMetricsByMonth"],
  google_ads_ad_meta: ["getAdMeta"],
  google_ads_image_assets: ["getDisplayImageAssets"],
  ads_negative_keywords: ["getAdGroupNegatives", "getCampaignNegatives", "getSharedSetNegatives"],
};

/**
 * De getters die het venster van de MAANDLAAG vragen (`maandStart`, lib/sync/wekelijkse-laag.ts), en de datasets die
 * ze voeden. De maandlaag is pas vers als ELK van die datasets slaagde (noteerLaag), niet alleen ads_account_monthly:
 * anders werden de afgesloten maanden van een tabel waarvan de maandvraag faalde (bv. de 64 MB-grens bij 14 maanden
 * zoektermen) pas de volgende weekdag opnieuw gevraagd, en zei het feitenblad dat ze vers waren. Een toets
 * (lib/sync/__wekelijkse_laag_test.ts) legt de lijst naast de aanroepen met maandStart hieronder.
 */
export const MAANDVENSTER_GETTERS: readonly string[] = [
  "getAccountMetricsByMonth", "getAccountMetricsByWeek", "getCampaignMetricsByMonth", "getCampaignImpressionShareByMonth",
  "getAdGroupPerformanceByMonth", "getWastefulSearchTermsByMonth", "getKeywordPerformanceByMonth", "getSearchTermsByMonth",
  "getProductPerformanceByMonth", "getDevicePerformanceByMonth", "getGeoPerformanceByMonth", "getRegionPerformanceByMonth",
  "getNetworkPerformanceByMonth", "getCreativePerformanceByMonth", "getAssetGroupPerformanceByMonth", "getAudiencePerformanceByMonth",
  "getCheckoutFunnelByMonth", "getPmaxNetworkBreakdownByMonth", "getRsaAssetMetricsByMonth",
  // Sinds 11 december 2026 per maand en in het detailvenster (detailVan), dus ook kort op een gewone nacht.
  "getVideoPlacementsByMonth", "getPmaxPlacementViewByMonth",
];
export const MAANDVENSTER_DATASETS: readonly string[] = Object.keys(FETCH_SOURCE_BY_DATASET)
  .filter((d) => FETCH_SOURCE_BY_DATASET[d].some((g) => MAANDVENSTER_GETTERS.includes(g)));
/** De datasets van het detail (24 maanden, DETAIL_GETTERS in lib/sync/wekelijkse-laag.ts): alles wat alleen uit die
 *  getters komt. detailVan wordt pas genoteerd als ELK hiervan slaagde (detailNa). */
export const DETAIL_DATASETS: readonly string[] = Object.keys(FETCH_SOURCE_BY_DATASET)
  .filter((d) => FETCH_SOURCE_BY_DATASET[d].every((g) => DETAIL_GETTERS.includes(g)));
/**
 * Wat er moet slagen voordat detailVan genoteerd wordt: het detail plus de maandreeks van de conversieacties, die op een
 * detailnacht ook 24 maanden inhaalt (lib/sync/conversieacties.ts). Zonder die regel noteerde een nacht waarin alleen de
 * conversievraag mislukte toch detailVan, en vroeg alleen de volle maandnacht (eens per week) hem opnieuw (review
 * 11 december 2026). Zonder migratie 127 heeft de run geen rij voor die tabel, en dan blokkeert hij niet (historieNa).
 */
export const DETAIL_STAND_DATASETS: readonly string[] = [...DETAIL_DATASETS, "ads_conversion_action_monthly"];
/** Wat er moet slagen voordat uurschemaVan genoteerd wordt (lib/sync/wekelijkse-laag.ts, UURSCHEMA_GETTER). */
export const UURSCHEMA_STAND_DATASETS: readonly string[] = ["ads_ad_schedule_performance"];

/**
 * Datasets waarvan een WEIGERING van de vraag door Google de run niet "partial" maakt (review 16 december 2026). Het
 * uurschema per maand (segments.month naast segments.day_of_week en segments.hour) is niet live nagekeken. Weigert Google
 * die combinatie, dan was zonder deze regel elke Google-run van elke klant elke nacht partial: analyseVensterBesluit
 * (lib/scheduler/sop-venster.ts) start dan geen enkele Google-analyse meer (nachtsync_onvolledig) en elke klant staat in
 * de bel als onvolledige sync. Nu blijft alleen de eigen stand (uurschemaVan) open, zoals de kop van UURSCHEMA_GETTER
 * belooft, en zegt check-datavolledig "ophalen mislukt" met de queryError erbij.
 *
 * ALLEEN een weigering (isVraagWeigering): een netwerkfout, 5xx, quotum- of toegangsfout maakt de run gewoon partial. En
 * alleen voor een dataset met een EIGEN stand die verder niets ophoudt; een dataset die de maandlaag of het detail draagt,
 * hoort hier nooit.
 */
export const VRAAGWEIGERING_BUITEN_STATUS: readonly string[] = ["ads_ad_schedule_performance"];

/** Weigerde Google de VRAAG (een queryError uit de foutdetails, zie foutKern), en niet het verzoek? Puur. */
export function isVraagWeigering(fout: string | undefined | null): boolean {
  return typeof fout === "string" && /\bqueryError\.[A-Z_]+/.test(fout);
}

/**
 * De status van een run uit zijn datasets. Een mislukte dataset uit VRAAGWEIGERING_BUITEN_STATUS met een weigering krijgt
 * `buitenStatus` en telt niet mee; de rest zoals altijd: niets mislukt success, niets geslaagd failed, anders partial. Puur
 * op de status; de resultaten krijgen het veld (muteert).
 */
export function runStatusUit(resultaten: DatasetResult[]): SyncStatus {
  for (const d of resultaten) {
    if (!d.success && VRAAGWEIGERING_BUITEN_STATUS.includes(d.name) && isVraagWeigering(d.error)) {
      d.buitenStatus = "Google weigert de vraag (queryError); alleen de eigen stand blijft open, de run telt hem niet";
    }
  }
  const tellen = resultaten.filter((d) => !d.buitenStatus);
  const mislukt = tellen.filter((d) => !d.success).length;
  const gelukt = tellen.filter((d) => d.success).length;
  if (mislukt === 0) return "success";
  if (gelukt === 0) return "failed";
  return "partial";
}

/** Het tijdbudget van de dagsync per run. De route heeft maxDuration 120 en de maandsync gaat voor;
 *  wat in dit budget niet past, haalt de volgende run op (lib/sync/google-dagen.ts). */
const GOOGLE_DAG_BUDGET_MS = 30_000;

/**
 * De opgeslagen campagnes (ads_campaign_monthly) voor het uitvouwen van de accountlijst bij een kort maandvenster.
 * Alleen campagnes die de verse data van deze run NIET kent (`vers`: metaRaw, elke nacht alle ENABLED campagnes, en
 * campaignsRaw), en daarvan alleen die volgens hun NIEUWSTE opgeslagen maand PAUSED zijn. Een opgeslagen ENABLED die
 * niet in metaRaw staat, is niet meer actief (gepauzeerd of verwijderd: onbekend), en telt dus niet. Puur; getest in
 * lib/sync/__wekelijkse_laag_test.ts.
 */
export function opgeslagenGepauzeerd(rijen: ReadonlyArray<Record<string, unknown>>, vers: readonly string[]): Array<{ campaignName: string; campaignType: string; campaignStatus: string }> {
  const bekend = new Set(vers);
  const nieuwste = new Map<string, { campaignType: string; campaignStatus: string; month: string }>();
  for (const r of rijen) {
    const naam = String(r.campaign_name ?? "");
    if (!naam || bekend.has(naam)) continue;
    const month = String(r.month ?? "");
    const oud = nieuwste.get(naam);
    if (!oud || month > oud.month) nieuwste.set(naam, { campaignType: String(r.campaign_type ?? ""), campaignStatus: String(r.campaign_status ?? "").toUpperCase(), month });
  }
  return [...nieuwste].filter(([, v]) => v.campaignStatus === "PAUSED").map(([campaignName, v]) => ({ campaignName, campaignType: v.campaignType, campaignStatus: "PAUSED" }));
}

/**
 * Zet de stand van de wekelijkse laag en de maandlaag in de dataset-resultaten (lib/sync/wekelijkse-laag.ts). Een
 * overgeslagen eenheid zonder eigen rij krijgt er een (geslaagd, 0 rijen, `overgeslagen`). Puur op de lijst; getest
 * in lib/sync/__wekelijkse_laag_test.ts.
 */
export function noteerLaag(
  resultaten: DatasetResult[],
  plan: LaagPlan,
  maand: { start: string; volledig: boolean; reden: string },
  maandStand: { volledigOp: string | null; selectie?: string | null } | null,
  selectie: string,
  nu: string,
  eind: string,
  historie?: { besluit: HistorieBesluit; doel: string; vorige: string | null },
  detail?: { besluit: HistorieBesluit; doel: string; vorige: string | null },
  uurschema?: { besluit: HistorieBesluit; doel: string; vorige: string | null },
): void {
  for (const e of WEKELIJKSE_EENHEID_NAMEN) {
    const b = plan[e];
    let r = resultaten.find((x) => x.name === e);
    if (!r) {
      if (b.ophalen) continue; // bv. conversieacties zonder migratie 127: niets gedaan, niets te noteren
      r = { name: e, rows: 0, success: true, overgeslagen: overslaanTekst(b) };
      resultaten.push(r);
    }
    const vers = !r.overgeslagen && r.success;
    r.laag = { soort: "wekelijks", volledigOp: vers ? nu : b.vorigeVolledigOp, reden: (r as { reden?: string }).reden ?? b.reden };
  }
  const m = resultaten.find((x) => x.name === MAANDLAAG);
  if (m) {
    // Vers alleen als ELKE maandvraag slaagde (MAANDVENSTER_DATASETS), niet alleen ads_account_monthly. Faalde er een,
    // dan noteert de rij `mislukt`: de stand leest dat als laatsteMislukt en de volgende run vraagt het volle venster.
    const mislukt = resultaten.filter((x) => MAANDVENSTER_DATASETS.includes(x.name) && !x.success).map((x) => x.name);
    const vers = maand.volledig && m.success && mislukt.length === 0;
    m.laag = {
      soort: "maand",
      volledigOp: vers ? nu : maandStand?.volledigOp ?? null,
      reden: maand.reden,
      selectie: vers ? selectie : maandStand?.selectie ?? null,
      venster: { van: maand.start, tot: eind, volledig: maand.volledig },
      ...(mislukt.length > 0 ? { mislukt } : {}),
      ...(historie ? { historieVan: historieNa(resultaten, historie) } : {}),
      ...(detail ? { detailVan: historieNa(resultaten, detail, DETAIL_STAND_DATASETS) } : {}),
      ...(uurschema ? { uurschemaVan: historieNa(resultaten, uurschema, UURSCHEMA_STAND_DATASETS) } : {}),
    };
  }
}

/**
 * De historie na deze run (lib/sync/wekelijkse-laag.ts, planHistorie): het begin van deze historievraag als hij tot het
 * doel terugging en ELK van de HISTORIE_DATASETS slaagde; anders de vorige waarde (een mislukte inhaalvraag wordt dus
 * de volgende nacht opnieuw gevraagd). Puur.
 */
export function historieNa(
  resultaten: readonly DatasetResult[], historie: { besluit: HistorieBesluit; doel: string; vorige: string | null },
  datasets: readonly string[] = HISTORIE_DATASETS,
): string | null {
  // Een dataset zonder rij in deze run (niet gevraagd, bv. een tabel van een migratie die niet gedraaid is) blokkeert
  // niet; een dataset die WEL een rij heeft, moet geslaagd zijn. De historie-datasets zijn er altijd.
  const allesGeslaagd = datasets.every((naam) => {
    const r = resultaten.find((x) => x.name === naam);
    return r ? r.success === true : datasets !== HISTORIE_DATASETS;
  });
  if (historie.besluit.historie && historie.besluit.start <= historie.doel && allesGeslaagd) {
    return historie.vorige && historie.vorige < historie.besluit.start ? historie.vorige : historie.besluit.start;
  }
  return historie.vorige;
}

// ── Main orchestrator ──────────────────────────────────────────────────────

/**
 * Synchroniseert één klant. De hele run draait binnen een ophaal-fout-verzamelaar: de getters in
 * lib/api/google-ads.ts vangen hun eigen fouten af en geven [] terug (nodig, want dertig calls in
 * één Promise.all mogen niet door één throw omvallen), maar ze noteren die fout nu wél. Daardoor
 * kan syncDataset het verschil zien tussen "deze klant heeft geen zoekwoorden" en "de zoekwoord-
 * call is mislukt" — twee dingen die tot vandaag identiek uit de sync kwamen.
 */
export async function syncClient(opts: SyncOptions): Promise<SyncResult> {
  const { result } = await withFetchFailures(() => syncClientRun(opts));
  return result;
}

async function syncClientRun(opts: SyncOptions): Promise<SyncResult> {
  const { supabase, credentials, clientId, customerId, syncType, triggeredBy } = opts;
  const vasteVenster = !!(opts.startDate && opts.endDate);
  const nuDatum = opts.nu ?? new Date();
  // De stand van de wekelijkse laag en de maandlaag (hieronder uitgelegd) eerst: de tijdzone van het account staat erin
  // (`laag.tijdzone` op de rij van de maandlaag, taak 33), en die bepaalt welke datum "vandaag" is.
  const laagStand = await leesLaagStand(supabase, clientId);
  const bekendeTijdzone = laagStand.stand.get(MAANDLAAG)?.tijdzone ?? null;
  const { startDate, endDate } = opts.startDate && opts.endDate
    ? { startDate: opts.startDate, endDate: opts.endDate }
    : getDateRange13Months(nuDatum, bekendeTijdzone);

  const now = nuDatum.toISOString();
  const datasetResults: DatasetResult[] = [];

  // Get conversion action filter.
  const { data: settingsData } = await supabase
    .from("client_settings")
    .select("*")
    .eq("client_id", clientId)
    .maybeSingle();

  // Dezelfde lezing van de lijst als de client-data-route: anders kunnen sync en dashboard een
  // ander filter bouwen uit dezelfde instellingen (een id zonder waarde maakte de query hier leeg).
  const convActionIds = dashboardConversionActionIds(settingsData?.conversion_actions);
  // Per positie een actienaam of een lijst (de conversietrechter in de instellingen); de sleutel
  // `trechter` ernaast is de keuze zelf en leest de sync niet (lib/overzicht/conversiestappen.ts).
  const checkoutActionMap = (settingsData?.checkout_action_map as CheckoutActieMap | null) ?? undefined;

  // ── De wekelijkse laag en de maandlaag (lib/sync/wekelijkse-laag.ts) ──
  //
  // Wat bijna nooit verandert (uitsluitingen, advertenties, afbeeldingsassets, de lijst van conversieacties) één keer
  // per week per account, op een vaste weekdag, plus direct na een wijziging die change_status of change_event meldt;
  // de afgesloten maanden ook wekelijks, de lopende en vorige maand elke nacht. De campagne-instellingen elke nacht.
  // De stand staat in sync_runs.dataset_results (geen eigen tabel); een niet te lezen stand betekent: alles ophalen.
  // Pakket 1 (lib/sync/pakket1.ts): welke tabellen van migratie 135 er zijn. Een SELECT per tabel, geen Google-verzoek;
  // zonder tabel vraagt de sync Google er niets voor (beperkte modus).
  const p1Tabellen = await bestaandeTabellen(supabase);
  if (laagStand.fout) logger.warn(`[sync] stand van de wekelijkse laag van ${clientId} niet te lezen; alles ophalen: ${laagStand.fout}`);
  const vooraf = planVooraf({ clientId, nu: nuDatum, volledig: opts.volledig === true, stand: laagStand.stand });
  const selectie = maandSelectie(selectieSleutel(convActionIds), settingsData?.checkout_action_map ?? null);
  const maandStand = laagStand.stand.get(MAANDLAAG) ?? null;
  // Het conversievenster (niet client_settings.conversion_lag_days: dat is de rapportagevertraging): het langste
  // click_through_lookback_window_days van de geselecteerde of primaire acties (migratie 127). Zonder tabel of bij een
  // leesfout 30 dagen (conversieVensterDagen). Alleen een SELECT, geen Google-verzoek.
  const vensterDagen = vasteVenster ? STANDAARD_CONVERSIEVENSTER_DAGEN : await (async () => {
    try {
      const { data, error } = await supabase.from("ads_conversion_actions")
        .select("conversion_action_id, primary_for_goal, click_through_lookback_window_days").eq("client_id", clientId).limit(5000);
      return conversieVensterDagen(error ? null : (data ?? []) as ConversieactieVenster[], convActionIds);
    } catch {
      return conversieVensterDagen(null, convActionIds);
    }
  })();
  const maandPlan = vasteVenster
    ? { start: startDate, volledig: true, reden: "venster opgegeven" }
    : planMaandvenster({
      clientId, nu: nuDatum, volledigStart: startDate, eind: endDate, volledig: opts.volledig === true,
      stand: maandStand, selectie, vensterDagen,
    });
  // Het venster van de maandvragen (zie de kop van wekelijkse-laag.ts): kort op een gewone nacht, anders startDate.
  const maandStart = maandPlan.start;
  // De historie (24 maanden, kop van wekelijkse-laag.ts bij planHistorie): alleen de maandreeksen per account en
  // campagne en de weekreeks van het account. Op de volle maandlaag altijd, op een gewone nacht alleen om in te halen.
  // 0 operaties extra: dezelfde drie vragen, een eerder begin.
  const historiePlan: HistorieBesluit = vasteVenster
    ? { start: maandStart, historie: false, inhalen: false, reden: "venster opgegeven" }
    : planHistorie({ maand: maandPlan, eind: endDate, stand: maandStand });
  const historieVan = historiePlan.start;
  if (historiePlan.inhalen) logger.info(`[sync] ${clientId}: ${historiePlan.reden} (account- en campagnemaanden en -weken vanaf ${historieVan}, 0 operaties extra)`);
  // Het detail (24 maanden, kop van wekelijkse-laag.ts bij DETAIL_GETTERS): dezelfde regel met een eigen stand.
  const detailPlan: HistorieBesluit = vasteVenster
    ? { start: maandStart, historie: false, inhalen: false, reden: "venster opgegeven" }
    : planHistorie({ maand: maandPlan, eind: endDate, stand: maandStand }, "detailVan");
  const detailVan = detailPlan.start;
  if (detailPlan.inhalen) logger.info(`[sync] ${clientId}: detail ${detailPlan.reden} (detailtabellen vanaf ${detailVan}, 0 operaties extra)`);
  // Het uurschema per maand (kop van UURSCHEMA_GETTER in wekelijkse-laag.ts): dezelfde regel met een EIGEN stand.
  const uurschemaPlan: HistorieBesluit = vasteVenster
    ? { start: maandStart, historie: false, inhalen: false, reden: "venster opgegeven" }
    : planHistorie({ maand: maandPlan, eind: endDate, stand: maandStand }, "uurschemaVan");
  const uurschemaVan = uurschemaPlan.start;
  if (uurschemaPlan.inhalen) logger.info(`[sync] ${clientId}: uurschema ${uurschemaPlan.reden} (per maand vanaf ${uurschemaVan}, 0 operaties extra)`);

  // Create sync run record. Een run die niet geregistreerd kan worden is een mislukte stap:
  // zonder rij in sync_runs is de sync later niet van "nooit gedraaid" te onderscheiden.
  // Met `opts.runId` bestaat de rij al: de eerste sync legt zijn plaats vast vóór hij start
  // (lib/sync/eerste-sync.ts, het dagplafond); dan wordt die rij bijgewerkt in plaats van een tweede.
  const runVelden = {
    client_id: clientId,
    google_ads_customer_id: customerId,
    sync_type: syncType,
    status: "running",
    // Het venster van de maandvragen van DEZE run (kort op een gewone nacht, zie de maandlaag).
    date_range_start: maandStart,
    date_range_end: endDate,
    triggered_by: triggeredBy ?? "api",
  };
  const { data: runRow, error: runFout } = opts.runId
    ? await supabase.from("sync_runs").update(runVelden).eq("id", opts.runId).select("id").single()
    // started_at expliciet bij een nieuwe rij (gelijk aan de default): de stand van de wekelijkse laag leest de runs
    // op volgorde van started_at (leesLaagStand). Bij een vastgelegde rij blijft zijn eigen started_at staan.
    : await supabase.from("sync_runs").insert({ ...runVelden, started_at: now }).select("id").single();
  if (runFout) {
    console.error(`[sync] sync_runs-rij aanmaken mislukt voor ${clientId}: ${runFout.message}`);
    datasetResults.push({ name: "sync_runs", rows: 0, success: false, error: `run niet geregistreerd: ${runFout.message}` });
  }

  const runId = runRow?.id ?? null;

  // De wijzigingsgeschiedenis (change_event) VÓÓR het plan: hij wordt elke nacht toch opgehaald (geen extra verzoek)
  // en is het enige signaal voor het bewerken van een advertentie (soort AD, die change_status niet kent). Hij gooit
  // niet: een fout wordt genoteerd (ads_change_history telt dan als mislukt) en geeft een lege, afgekapte ophaal.
  const chVooraf = await getChangeHistoryVoorSync(credentials, customerId, nuDatum);

  // De poort: één verzoek naar change_status, alleen als er een eenheid over is om over te slaan die change_status
  // dekt. Faalt hij, dan alles ophalen (planNaPoort).
  let plan: LaagPlan = vooraf.plan;
  if (vooraf.teBeslissen.length > 0) {
    const vanaf = poortVanaf(vooraf.plan, vooraf.teBeslissen, nuDatum);
    let poort: PoortUitkomst | null = null;
    let poortFout: string | null = null;
    if (vanaf) {
      try {
        poort = await getGewijzigdeSoorten(credentials, customerId, vanaf, nuDatum);
      } catch (e) {
        poortFout = foutKern(e instanceof Error ? e.message : String(e), 300);
        logger.warn(`[sync] change_status van ${clientId} niet gelezen; de wekelijkse laag haalt alles op: ${poortFout}`);
      }
    }
    plan = planNaPoort(vooraf.plan, vooraf.teBeslissen, poort, poortFout, gebeurtenissenUit(chVooraf));
  }
  const haalt = (e: WekelijkseEenheid) => plan[e].ophalen;
  // Een tabel met maandrijen die tot nu toe per klant VERVANGEN werd: bij een kort venster alleen de maanden van deze
  // run vervangen, anders wiste elke gewone nacht de afgesloten maanden (replaceBatch wist alles van de klant).
  // maandKolom is een vaste set namen: een losse string liet op 11 december 2026 een vergeten clientId door als derde
  // argument (ads_region_monthly), waarna elke nacht met een kort venster "column ads_region_monthly.gads-... does not
  // exist" gaf. Met dit type faalt tsc op zo'n aanroep.
  const vervangVenster = (tabel: string, rijen: Record<string, unknown>[], maandKolom: "month" | "date" = "month") =>
    maandPlan.volledig ? replaceBatch(supabase, tabel, rijen, clientId) : vervangMaanden(supabase, tabel, rijen, clientId, maandKolom);
  // De maandkolom voor de terugval van appendBatch, alleen bij een kort venster.
  const kort = (maandKolom = "month") => (maandPlan.volledig ? undefined : maandKolom);

  // ── Fetch all data in parallel ──

  let monthlyRaw: Awaited<ReturnType<typeof getAccountMetricsByMonth>> = [];
  let weeklyRaw: Awaited<ReturnType<typeof getAccountMetricsByWeek>> = [];
  let campaignsRaw: Awaited<ReturnType<typeof getCampaignMetricsByMonth>> = [];
  let isRaw: Awaited<ReturnType<typeof getCampaignImpressionShareByMonth>> = [];
  let agRaw: Awaited<ReturnType<typeof getAdGroupPerformanceByMonth>> = [];
  let stRaw: Awaited<ReturnType<typeof getWastefulSearchTermsByMonth>> = [];
  let chRaw: Awaited<ReturnType<typeof getChangeHistoryVoorSync>> = { events: [], afgekapt: false, paginas: 0 };
  let metaRaw: Awaited<ReturnType<typeof getCampaignMetadata>> = [];
  let kwRaw: Awaited<ReturnType<typeof getKeywordPerformanceByMonth>> = [];
  let stFullRaw: Awaited<ReturnType<typeof getSearchTermsByMonth>> = [];
  let prodRaw: Awaited<ReturnType<typeof getProductPerformanceByMonth>> = [];
  let deviceRaw: Awaited<ReturnType<typeof getDevicePerformanceByMonth>> = [];
  let geoRaw: Awaited<ReturnType<typeof getGeoPerformanceByMonth>> = [];
  let regioRaw: Awaited<ReturnType<typeof getRegionPerformanceByMonth>> = { rows: [], labels: new Map() };
  // De staatnamen één keer per run opzoeken: de maandvraag en elk maandstuk van de dagsync delen ze
  // (StaatLabelCache in lib/api/google-ads.ts; de quotumkosten staan in de kop van lib/sync/quotum.ts).
  const staatLabels: StaatLabelCache = new Map();
  let networkRaw: Awaited<ReturnType<typeof getNetworkPerformanceByMonth>> = [];
  let creativeRaw: Awaited<ReturnType<typeof getCreativePerformanceByMonth>> = [];
  let assetRaw: Awaited<ReturnType<typeof getAssetGroupPerformanceByMonth>> = [];
  let audienceRaw: Awaited<ReturnType<typeof getAudiencePerformanceByMonth>> = [];
  let scheduleRaw: Awaited<ReturnType<typeof getAdSchedulePerformance>> = [];
  let checkoutRaw: Awaited<ReturnType<typeof getCheckoutFunnelByMonth>> = [];
  // PMAX-specific
  let pmaxAssetsRaw: Awaited<ReturnType<typeof getPmaxAssetPerformanceByMonth>> = [];
  let pmaxNetworkRaw: Awaited<ReturnType<typeof getPmaxNetworkBreakdownByMonth>> = [];
  let pmaxPlacementsRaw: Awaited<ReturnType<typeof getPmaxPlacementsByMonth>> = [];
  let pmaxSearchCatsRaw: Awaited<ReturnType<typeof getPmaxSearchCategoriesByMonth>> = [];
  // YouTube-placements: waar de videoadvertenties daadwerkelijk landden (kanaal, video, app).
  let videoPlacementsRaw: Awaited<ReturnType<typeof getVideoPlacementsByMonth>> = [];
  // PMax adverteert ook met video op YouTube; die plaatsingen horen in hetzelfde beeld.
  let pmaxPlacementViewRaw: Awaited<ReturnType<typeof getPmaxPlacementViewByMonth>> = [];
  let rsaAssetsRaw: Awaited<ReturnType<typeof getRsaAssetMetricsByMonth>> = [];
  let adMetaRaw: Awaited<ReturnType<typeof getAdMeta>> = [];
  let imageAssetsRaw: Awaited<ReturnType<typeof getDisplayImageAssets>> = [];
  let adGroupNegRaw: Awaited<ReturnType<typeof getAdGroupNegatives>> = [];
  let campaignNegRaw: Awaited<ReturnType<typeof getCampaignNegatives>> = [];
  let sharedNegRaw: Awaited<ReturnType<typeof getSharedSetNegatives>> = [];

  // De campagnemaanden één keer gevraagd en gedeeld: de PMax-plaatsingen vragen alleen de maanden waarin PMax liep
  // (getPmaxPlacementViewByMonth: één vraag per maand, performance_max_placement_view kent geen segments.month).
  const campagnesBelofte = getCampaignMetricsByMonth(credentials, customerId, historieVan, endDate, convActionIds);
  try {
    [
      monthlyRaw, weeklyRaw, campaignsRaw, isRaw,
      agRaw, stRaw, chRaw, metaRaw,
      kwRaw, stFullRaw, prodRaw, deviceRaw,
      geoRaw, regioRaw, networkRaw, creativeRaw, assetRaw,
      audienceRaw, scheduleRaw,
      checkoutRaw,
      pmaxAssetsRaw, pmaxNetworkRaw, pmaxPlacementsRaw, pmaxSearchCatsRaw,
      videoPlacementsRaw, pmaxPlacementViewRaw,
      rsaAssetsRaw, adMetaRaw, imageAssetsRaw,
      adGroupNegRaw, campaignNegRaw, sharedNegRaw,
    ] = await Promise.all([
      // De maandvragen vragen `maandStart` (de maandlaag); de vragen die een TOTAAL over het venster bewaren
      // (PMax-assets en -plaatsingen) houden startDate, anders verandert hun betekenis. Het detail
      // (DETAIL_GETTERS, ook de videoplaatsingen, sinds 11 december 2026 per maand) vraagt `detailVan`: 24 maanden op de
      // volle maandlaag en bij het eenmalig inhalen, anders het korte venster.
      // De drie historievragen (HISTORIE_GETTERS) vragen `historieVan`: 24 maanden op de volle maandlaag en bij het
      // inhalen, anders het korte venster (planHistorie).
      getAccountMetricsByMonth(credentials, customerId, historieVan, endDate, convActionIds),
      // Vanaf de maandag van de week waarin het venster begint: die week kwam afgekapt terug en
      // overschreef de hele week die een eerdere run had geschreven (zie maandagVanWeek).
      // Met dezelfde conversieselectie als de maandvraag hierboven: zonder die telde
      // ads_account_weekly alle conversieacties terwijl ads_account_monthly uit dezelfde run alleen
      // de aangevinkte telde, en lazen de weekroutes en de forecast meer conversies dan de maand.
      getAccountMetricsByWeek(credentials, customerId, maandagVanWeek(historieVan), endDate, convActionIds),
      campagnesBelofte,
      getCampaignImpressionShareByMonth(credentials, customerId, detailVan, endDate),
      getAdGroupPerformanceByMonth(credentials, customerId, detailVan, endDate),
      getWastefulSearchTermsByMonth(credentials, customerId, maandStart, endDate),
      Promise.resolve(chVooraf),
      // Elke nacht, niet in de wekelijkse laag (kop van lib/sync/wekelijkse-laag.ts).
      getCampaignMetadata(credentials, customerId),
      getKeywordPerformanceByMonth(credentials, customerId, detailVan, endDate),
      getSearchTermsByMonth(credentials, customerId, maandStart, endDate),
      getProductPerformanceByMonth(credentials, customerId, detailVan, endDate),
      getDevicePerformanceByMonth(credentials, customerId, detailVan, endDate),
      getGeoPerformanceByMonth(credentials, customerId, detailVan, endDate),
      getRegionPerformanceByMonth(credentials, customerId, detailVan, endDate, staatLabels),
      getNetworkPerformanceByMonth(credentials, customerId, detailVan, endDate),
      getCreativePerformanceByMonth(credentials, customerId, detailVan, endDate),
      getAssetGroupPerformanceByMonth(credentials, customerId, detailVan, endDate),
      getAudiencePerformanceByMonth(credentials, customerId, detailVan, endDate),
      // Per maand (sinds 16 december 2026), met een eigen stand (uurschemaVan): 24 maanden op de volle maandlaag en bij het
      // eenmalig inhalen, anders het korte venster van de maandlaag.
      getAdSchedulePerformance(credentials, customerId, uurschemaVan, endDate),
      getCheckoutFunnelByMonth(credentials, customerId, detailVan, endDate, checkoutActionMap),
      // PMAX intelligence
      getPmaxAssetPerformanceByMonth(credentials, customerId, startDate, endDate),
      getPmaxNetworkBreakdownByMonth(credentials, customerId, detailVan, endDate),
      getPmaxPlacementsByMonth(credentials, customerId, startDate, endDate),
      getPmaxSearchCategoriesByMonth(credentials, customerId, startDate, endDate),
      // YouTube-placements (video/Demand Gen) — de basis voor uitsluitingsvoorstellen.
      getVideoPlacementsByMonth(credentials, customerId, detailVan, endDate),
      campagnesBelofte.then((c) => getPmaxPlacementViewByMonth(credentials, customerId, detailVan, endDate,
        pmaxMaandenVoorPlaatsingen(c, historieVan, detailVan, endDate))),
      // RSA-assets plus ad-meta (migratie 020, het RSA/W1-duo)
      getRsaAssetMetricsByMonth(credentials, customerId, detailVan, endDate),
      haalt("google_ads_ad_meta") ? getAdMeta(credentials, customerId) : Promise.resolve([]),
      // Display-afbeeldingen (migratie 102) -- eigen try/catch in getDisplayImageAssets zelf,
      // dus een verkeerd GAQL-veld breekt hoogstens deze ene dataset.
      haalt("google_ads_image_assets") ? getDisplayImageAssets(credentials, customerId) : Promise.resolve([]),
      // Negatives (migratie 022, categorie G). Drie niveaus, want een checker die er een
      // mist geeft valse geruststelling. Elke fetch heeft zijn eigen catch die [] geeft,
      // dus een veld dat niet bestaat maakt hooguit deze dataset leeg.
      // De wekelijkse laag: alle drie of geen (één tabel, één keer vervangen).
      haalt("ads_negative_keywords") ? getAdGroupNegatives(credentials, customerId) : Promise.resolve([]),
      haalt("ads_negative_keywords") ? getCampaignNegatives(credentials, customerId) : Promise.resolve([]),
      haalt("ads_negative_keywords") ? getSharedSetNegatives(credentials, customerId) : Promise.resolve([]),
    ]);
  } catch (err) {
    const errMsg = err instanceof Error ? err.message : String(err);
    // Kettingtest (december 2026, docs/kettingtest.md): dit pad werkte client_sync_status niet
    // bij. Een verlopen token liet de statusrij dus op "success"/"fresh" staan en de badge groen.
    // Nu zegt de statusrij failed, of toegang_verlopen als de toegang weg is; de laatste GESLAAGDE
    // sync blijft staan (niet meegestuurd).
    const toegang = toegangsfoutVan(errMsg);
    // Het dagquotum is geen toegangsfout en geen kapotte koppeling (lib/sync/quotum.ts): een eigen
    // status, zodat niemand de koppeling gaat nazoeken. toegangsfout() herkent een 429 niet.
    const quotum = toegang ? null : dagquotumOp(errMsg);
    // Herkennen op de volle melding, opslaan als kern (zonder de ruwe Google-body erachter).
    const kern = foutKern(errMsg, 1000);
    const samenvatting = toegang ? `Toegang verlopen of ingetrokken (opnieuw koppelen): ${kern}`
      : quotum ? `Dagquotum Google Ads op (geen koppelingsfout; de volgende run na de reset haalt het op): ${kern}`
      : `API fetch failed: ${kern}`;
    const finishedAt = new Date().toISOString();
    if (runId) {
      await supabase.from("sync_runs").update({
        status: "failed",
        finished_at: finishedAt,
        error_summary: samenvatting,
      }).eq("id", runId);
    }
    const { error: statusFout } = await supabase.from("client_sync_status").upsert({
      client_id: clientId,
      last_sync_at: finishedAt,
      last_sync_status: toegang ? TOEGANG_VERLOPEN : quotum ? QUOTUM_OP : "failed",
      last_sync_run_id: runId,
      freshness_status: toegang ? TOEGANG_VERLOPEN : "stale",
      updated_at: finishedAt,
    }, { onConflict: "client_id" });
    if (statusFout) logger.error(`[sync] client_sync_status na een mislukte ophaal niet bij te werken voor ${clientId}: ${statusFout.message}`);
    return {
      runId, clientId, status: "failed",
      startedAt: now, finishedAt,
      datasetsAttempted: 18, datasetsSucceeded: 0, datasetsFailed: 18,
      totalRowsWritten: 0, datasetResults: [],
      dateRangeStart: startDate, dateRangeEnd: endDate,
      errorSummary: samenvatting,
      toegangsfout: toegang,
      quotum,
    };
  }

  // De doelen van portfoliostrategieën (lib/api/google-ads.ts, getPortfolioBieddoelen): één verzoek, en ALLEEN als er
  // een actieve campagne met een portfolio is. Een account zonder portfolio kost niets extra. Faalt het, dan blijven
  // die campagnes portfolio_onbekend (doel null); de sync faalt er niet op.
  metaRaw = await metPortfolioDoelen(metaRaw, () => getPortfolioBieddoelen(credentials, customerId),
    (melding) => logger.warn(`[sync] portfoliodoelen van ${clientId} niet opgehaald; doel blijft onbekend: ${foutKern(melding, 300)}`));

  // Een leeg maar geldig antwoord voor de accountmaanden, terwijl er in dit venster al maanden
  // staan (lib/sync/leeg-antwoord.ts): niet schrijven en niet als geslaagd tellen. Anders schuift
  // last_successful_sync_at op en telt de datastand de lopende maand als gemeten t/m gisteren.
  const voorafFout: Record<string, string> = {};
  if (monthlyRaw.length === 0) {
    const leeg = await leegTerwijlDataBestond(supabase, {
      tabel: schrijftabel("ads_account_monthly"), clientId, kolom: "month", vanaf: historieVan, tot: endDate, bron: "Google Ads (accountmaanden)",
      // Geen account-kolom op ads_account_monthly: telt de klant (docs/kettingtest.md, O12).
      account: null,
    });
    if (leeg) voorafFout.ads_account_monthly = leeg;
  }

  // De valuta van het account kwam mee met de maandvraag (customer.currency_code). Bewaren per klant,
  // zodat de analyses, de audit en de rapporten bedragen in de goede valuta schrijven. Faalt nooit
  // de sync: zonder migratie 126 blijft de valuta onbekend (lib/tenancy/klant-valuta.ts).
  const accountValuta = valutaUitGoogleRijen(monthlyRaw);
  if (accountValuta) await bewaarKlantValuta(supabase, clientId, accountValuta);

  // Een leeg productantwoord terwijl Shopping in hetzelfde venster kostte (lib/sync/product-dekking.ts): de
  // twee productdatasets zijn dan MISLUKT, niet geslaagd met 0 rijen. Wat wel kwam (PMax uit de
  // assetgroepen) wordt geschreven; de melding gaat er na het schrijven overheen. Eén peilvraag erbij, alleen
  // in dit geval, zodat de melding zegt of de view zelf leeg is of onze vraag hem leeg maakt.
  const naSchrijvenFout: Record<string, string> = {};
  // De campagnemaanden in het venster van de productvraag (maandStart). campaignsRaw gaat op een historienacht 24
  // maanden terug (planHistorie), de productvraag niet: een ENABLED Shopping-campagne met alleen kosten 15 tot 24
  // maanden terug gaf anders elke historienacht "ophalen mislukt" plus een peilvraag (review historie, punt 1).
  const campagnesProductvenster = vanafMaand(campaignsRaw, detailVan);
  const productLeeg = hasFetchFailure("getProductPerformanceByMonth") ? null : shoppingZonderProductrijen(prodRaw, campagnesProductvenster);
  if (productLeeg) {
    const melding = productLeegMelding(productLeeg, await peilShoppingView(credentials, customerId, detailVan, endDate));
    naSchrijvenFout.ads_product_performance_monthly = melding;
    naSchrijvenFout.google_ads_product_performance = melding;
    logger.warn(`[sync] productdata van ${clientId}: ${melding}`);
  }

  const merchantSync = await syncMerchantProductSnapshots({
    supabase,
    clientId,
    credentials,
  });
  const merchantByOfferId = new Map(
    merchantSync.products.map((product) => [normalizeOfferId(product.offer_id), product] as const)
  );
  // De productprijs uit Google Ads (shopping_product, v23) waar Merchant Center er geen geeft: voor de gemiddelde
  // productprijs van de maandanalyse (C7, 8b). Sinds pakket 1 (lib/sync/pakket1.ts) is shopping_product de WEKELIJKSE
  // productcatalogus (status, issues, labels, prijs), alleen voor een account met Shopping of PMax; de prijzen komen op
  // de andere nachten uit de opgeslagen catalogus (een SELECT). Zonder migratie 135 (geen tabel): zoals vóór pakket 1,
  // één verzoek per nacht, alleen als er productrijen zonder Merchant-prijs zijn (moetPrijzenVragen). Een fout laat de
  // sync niet falen: dan blijven de prijzen leeg (en faalt alleen de dataset ads_shopping_products, met de tabel).
  const merchantMetPrijs = new Set(merchantSync.products.filter((m) => !!(m.source_payload_jsonb?.price || m.source_payload_jsonb?.salePrice)).map((m) => normalizeOfferId(m.offer_id)));
  let prijsPerProduct = new Map<string, number>();
  const catalogusTabel = p1Tabellen.has(PRODUCTEN_TABEL);
  const productAccount = heeftProductcampagne([...metaRaw.map((m) => m.campaignType), ...campagnesProductvenster.filter((c) => c.cost > 0).map((c) => c.campaignType)]);
  const venster = productVenster(endDate);
  let catalogus: { rijen: ProductStand[] | null; fout: string | null; venster: { van: string; tot: string } } | null = null;
  if (catalogusTabel && productAccount && haalt("ads_shopping_products")) {
    try {
      catalogus = { rijen: await getShoppingProducten(credentials, customerId, venster.van, venster.tot), fout: null, venster };
    } catch (e) {
      catalogus = { rijen: null, fout: foutKern(e instanceof Error ? e.message : String(e), 600), venster };
      logger.warn(`[sync] productcatalogus (shopping_product) van ${clientId} niet opgehaald; de opgeslagen stand blijft: ${catalogus.fout}`);
    }
  }
  if (moetPrijzenVragen(prodRaw.map((p) => p.productId), merchantMetPrijs)) {
    try {
      prijsPerProduct = catalogus?.rijen ? prijzenUitProducten(catalogus.rijen, accountValuta)
        : catalogusTabel ? await opgeslagenPrijzen(supabase, clientId, accountValuta)
        : prijzenUitProducten(await getShoppingProducten(credentials, customerId, venster.van, venster.tot), accountValuta);
    } catch (e) {
      logger.warn(`[sync] productprijzen (shopping_product) van ${clientId} niet opgehaald; mc_price blijft leeg: ${foutKern(e instanceof Error ? e.message : String(e), 300)}`);
    }
  }

  // ── Transform + write ──

  async function syncDataset(
    name: string,
    fn: () => Promise<number>
  ): Promise<DatasetResult> {
    // Faalde de ophaal? Dan is er niets om weg te schrijven en is "geslaagd met nul rijen" een
    // leugen. Niet schrijven, wél als mislukt registreren.
    const vooraf = voorafFout[name];
    if (vooraf) {
      const result = { name, rows: 0, success: false, error: vooraf };
      datasetResults.push(result);
      return result;
    }
    const bronnen = FETCH_SOURCE_BY_DATASET[name] ?? [];
    const gefaald = bronnen.filter((b) => hasFetchFailure(b));
    if (gefaald.length > 0) {
      // De oorspronkelijke melding mee (kettingtest): zonder die kon het eindpad een 401 niet als
      // toegangsfout herkennen, en zag niemand in de run waarom een dataset faalde.
      const result = { name, rows: 0, success: false, error: `ophalen mislukt: ${gefaald.join(", ")}${ophaalMeldingen(gefaald)}` };
      datasetResults.push(result);
      return result;
    }
    try {
      const rows = await fn();
      // Geschreven wat er kwam, maar onvolledig (product-dekking.ts): mislukt, met de reden.
      const na = naSchrijvenFout[name];
      const result = na ? { name, rows, success: false, error: na } : { name, rows, success: true };
      datasetResults.push(result);
      return result;
    } catch (err) {
      const result = { name, rows: 0, success: false, error: err instanceof Error ? err.message : String(err) };
      datasetResults.push(result);
      return result;
    }
  }

  // Core tables
  await Promise.all([
    syncDataset("ads_account_monthly", () => upsertBatch(supabase, schrijftabel("ads_account_monthly"),
      monthlyRaw.map((m) => ({ client_id: clientId, month: m.date, impressions: m.impressions, clicks: m.clicks, cost: m.cost, conversions: m.conversions, conversions_value: m.conversionsValue, ctr: m.ctr, avg_cpc: m.avgCpc, cost_per_conversion: m.costPerConversion, conversion_rate: m.conversionRate, roas: roas(m.conversionsValue, m.cost) })),
      "client_id,month")),
    syncDataset("ads_account_weekly", () => upsertBatch(supabase, "ads_account_weekly",
      weeklyRaw.map((m) => ({ client_id: clientId, week_start: m.date, impressions: m.impressions, clicks: m.clicks, cost: m.cost, conversions: m.conversions, conversions_value: m.conversionsValue, ctr: m.ctr, avg_cpc: m.avgCpc, cost_per_conversion: m.costPerConversion, conversion_rate: m.conversionRate, roas: roas(m.conversionsValue, m.cost) })),
      "client_id,week_start")),
    syncDataset("ads_campaign_monthly", () => upsertBatch(supabase, schrijftabel("ads_campaign_monthly"),
      campaignsRaw.map((c) => ({ client_id: clientId, campaign_id: c.campaignId, campaign_name: c.campaignName, campaign_status: c.campaignStatus, campaign_type: c.campaignType, month: c.date, impressions: c.impressions, clicks: c.clicks, cost: c.cost, conversions: c.conversions, conversions_value: c.conversionsValue, ctr: c.ctr, avg_cpc: c.avgCpc, cost_per_conversion: c.costPerConversion, conversion_rate: c.conversionRate, roas: roas(c.conversionsValue, c.cost), avg_cpm: c.avgCpm, video_views: c.videoViews, avg_cpv: c.avgCpv, video_view_rate: c.videoViewRate, video_quartile_p25: c.videoQuartileP25, video_quartile_p50: c.videoQuartileP50, video_quartile_p75: c.videoQuartileP75, video_quartile_p100: c.videoQuartileP100 })),
      "client_id,campaign_id,month")),
    syncDataset("ads_campaign_impression_share", () => schrijfMetTerugval("ads_campaign_impression_share", "migratie 134",
      // Budget en benutting alleen voor de lopende maand: Google geeft het budget van NU, en de
      // maandrun van 8 december rekende daarmee "380% benutting" voor november (lib/sync/budget-stand.ts).
      // Top- en absolute-top-aandeel (search_top_is, search_abs_top_is): migratie 134; zonder die kolommen de oude vorm.
      isRaw.map((is) => ({ client_id: clientId, campaign_id: is.campaignId, campaign_name: is.campaignName, campaign_type: is.campaignType, month: is.date, impressions: is.impressions, clicks: is.clicks, cost: is.cost, conversions: is.conversions, search_impression_share: is.searchImpressionShare, search_budget_lost_is: is.searchBudgetLostIS, search_rank_lost_is: is.searchRankLostIS, search_top_is: is.searchTopIS, search_abs_top_is: is.searchAbsoluteTopIS, ...budgetVoorMaand(is.date, endDate, is.cost, is.dailyBudget) })),
      (rijen) => upsertBatch(supabase, "ads_campaign_impression_share", rijen, "client_id,campaign_id,month"),
      (r) => zonderKolommen(r, ["search_top_is", "search_abs_top_is"]))),
    syncDataset("ads_adgroup_monthly", () => upsertBatch(supabase, "ads_adgroup_monthly",
      agRaw.map((ag) => ({ client_id: clientId, campaign_name: ag.campaignName, ad_group_id: ag.adGroupId, ad_group_name: ag.adGroupName, month: ag.date, impressions: ag.impressions, clicks: ag.clicks, cost: ag.cost, conversions: ag.conversions, conversions_value: ag.conversionsValue, cpa: ag.cpa, roas: ag.roas })),
      "client_id,ad_group_id,month")),
    syncDataset("ads_search_terms_wasteful", () => appendBatch(supabase, "ads_search_terms_wasteful",
      // Optellen per term, niet de laatste rij houden: de bron is gesorteerd op kosten, dus dedup()
      // hield de GOEDKOOPSTE rij ('bravo furniture' 9,40 in plaats van 830,35). De namen komen van de
      // duurste rij (somOpSleutel houdt de eerste). Regressie: lib/sync/__google_sync_regels_test.ts.
      wastefulPerTerm(stRaw.map((st) => ({ client_id: clientId, week_start: st.date, search_term: st.searchTerm, campaign_name: st.campaignName, ad_group_name: st.adGroupName, impressions: st.impressions, clicks: st.clicks, cost: st.cost, term_status: st.status }))),
      "client_id,week_start,search_term", clientId, kort("week_start"))),
    // changed_fields stond al in de vraag maar werd weggegooid; migratie 134 (zonder de kolom: de oude vorm).
    // client_type (wie: web, API, script, regel, Auto-Apply): migratie 135.
    syncDataset("ads_change_history", () => schrijfMetTerugval("ads_change_history", "migratie 134/135",
      chRaw.events.map((ch) => ({ client_id: clientId, change_datetime: ch.changeDateTime, resource_type: ch.resourceType, change_resource_name: ch.changeResourceName, campaign_name: ch.campaignName, change_type: ch.changeType, old_value: ch.oldValue, new_value: ch.newValue, user_email: ch.userEmail, changed_fields: ch.changedFields, client_type: ch.clientType ?? null })),
      (rijen) => appendBatch(supabase, "ads_change_history", rijen, "client_id,change_datetime,change_resource_name,change_type", clientId),
      [(r) => zonderKolommen(r, ["client_type"]), (r) => zonderKolommen(r, ["client_type", "changed_fields"])])),
    // Het doel uit het juiste veld (lib/api/google-ads.ts, getCampaignMetadata); bidding_target_bron en
    // bidding_strategy_resource: migratie 134 (zonder die kolommen de oude vorm, het doel zelf gaat wel mee).
    // Elke nacht (niet in de wekelijkse laag, kop van lib/sync/wekelijkse-laag.ts).
    // Pakket 1 (migratie 135): biedstatus, primaire status, experiment, looptijd, locatie-instelling, Shopping-instellingen
    // en het budget (gedeeld, periode, aanbevolen); zonder 135 eerst zonder die kolommen, zonder 134 ook zonder die van 134.
    // Daarna de rijen die NIET terugkwamen markeren (gepauzeerd of verwijderd; lib/sync/campagne-metadata-stand.ts): de
    // vraag kent alleen ENABLED, en een upsert liet een gepauzeerde campagne als SERVING staan (jury 17 december 2026).
    // Alleen na een geslaagde schrijfactie: dan is metaRaw de volledige lijst (een mislukte vraag gooit de hele run).
    syncDataset("ads_campaign_metadata", async () => {
      const n = await schrijfMetTerugval("ads_campaign_metadata", "migratie 134/135",
        metaRaw.map((cm) => campagneMetaRij(cm, clientId)),
        (rijen) => upsertBatch(supabase, "ads_campaign_metadata", rijen, "client_id,campaign_id"),
        [(r) => zonderKolommen(r, CAMPAGNE_META_KOLOMMEN_135), (r) => zonderKolommen(r, [...CAMPAGNE_META_KOLOMMEN_135, "bidding_target_bron", "bidding_strategy_resource"])]);
      const m = await markeerNietTeruggekomen(supabase as never, clientId, metaRaw.map((cm) => cm.campaignId));
      if (m.fout) logger.warn(`[sync] campagnes van ${clientId} die niet meer ingeschakeld zijn, niet gemarkeerd: ${m.fout}`);
      return n;
    }),
  ]);

  // Dimensional tables
  await Promise.all([
    // De kwaliteitsscore per maand uit metrics.historical_* (lib/api/google-ads.ts, kwaliteitVanMaand): een echte
    // reeks, 0 operaties. quality_score_bron en de drie onderdelen: migratie 134 (zonder: de oude vorm, de QS zelf
    // gaat wel mee). Zonder bron weet een lezer niet of de QS een maandwaarde is (rijen van vóór deze reparatie).
    syncDataset("ads_keyword_performance_monthly", () => schrijfMetTerugval("ads_keyword_performance_monthly", "migratie 134",
      dedup(kwRaw.map((k) => zoekwoordMaandRij(k, clientId, now)), ["client_id", "keyword_id", "month"]),
      (rijen) => upsertBatch(supabase, "ads_keyword_performance_monthly", rijen, "client_id,keyword_id,month"),
      (r) => zonderKolommen(r, ZOEKWOORD_KOLOMMEN_134))),
    // term_status (al toegevoegd of uitgesloten) en match_source (via welk mechanisme): migratie 135.
    syncDataset("ads_search_terms_monthly", () => schrijfMetTerugval("ads_search_terms_monthly", "migratie 135",
      dedup(aggregateSearchTermsByMonth(stFullRaw).map((st) => ({ client_id: clientId, month: st.date, campaign_id: st.campaignId, campaign_name: st.campaignName, ad_group_id: st.adGroupId, ad_group_name: st.adGroupName, search_term: st.searchTerm, match_type: st.matchType, term_status: st.termStatus ?? null, match_source: st.matchSource ?? null, impressions: st.impressions, clicks: st.clicks, cost: st.cost, conversions: st.conversions, conversions_value: st.conversionsValue, ctr: st.clicks > 0 && st.impressions > 0 ? st.clicks / st.impressions : 0, conversion_rate: st.clicks > 0 ? st.conversions / st.clicks : 0, synced_at: now })), ["client_id", "search_term", "campaign_name", "ad_group_name", "month"]),
      (rijen) => upsertBatch(supabase, "ads_search_terms_monthly", rijen, "client_id,search_term,campaign_name,ad_group_name,month"),
      (r) => zonderKolommen(r, ["term_status", "match_source"]))),
    syncDataset("ads_device_performance_monthly", () => appendBatch(supabase, "ads_device_performance_monthly",
      deviceRaw.map((d) => ({ client_id: clientId, month: d.date, device: d.device, level: d.campaignId ? "campaign" : "account", campaign_id: d.campaignId, campaign_name: d.campaignName, impressions: d.impressions, clicks: d.clicks, cost: d.cost, conversions: d.conversions, conversions_value: d.conversionsValue, ctr: d.impressions > 0 ? d.clicks / d.impressions : 0, avg_cpc: d.clicks > 0 ? d.cost / d.clicks : 0, conversion_rate: d.clicks > 0 ? d.conversions / d.clicks : 0, cost_per_conversion: d.conversions > 0 ? d.cost / d.conversions : 0, synced_at: now })),
      "client_id,month,device,level,campaign_id", clientId, kort())),
    syncDataset("ads_network_performance_monthly", () => appendBatch(supabase, "ads_network_performance_monthly",
      networkRaw.map((n) => ({ client_id: clientId, month: n.date, network_type: n.networkType, campaign_id: n.campaignId, campaign_name: n.campaignName, impressions: n.impressions, clicks: n.clicks, cost: n.cost, conversions: n.conversions, conversions_value: n.conversionsValue, ctr: n.impressions > 0 ? n.clicks / n.impressions : 0, conversion_rate: n.clicks > 0 ? n.conversions / n.clicks : 0, synced_at: now })),
      "client_id,month,network_type,campaign_id", clientId, kort())),
    syncDataset("ads_creative_performance", () => upsertBatch(supabase, "ads_creative_performance",
      dedup(creativeRaw.map((cr) => ({ client_id: clientId, month: cr.date, campaign_id: cr.campaignId, campaign_name: cr.campaignName, ad_group_id: cr.adGroupId, ad_group_name: cr.adGroupName, ad_id: cr.adId, ad_type: cr.adType, headlines: JSON.stringify(cr.headlines), descriptions: JSON.stringify(cr.descriptions), final_urls: JSON.stringify(cr.finalUrls), impressions: cr.impressions, clicks: cr.clicks, cost: cr.cost, conversions: cr.conversions, conversions_value: cr.conversionsValue, ctr: cr.impressions > 0 ? cr.clicks / cr.impressions : 0, conversion_rate: cr.clicks > 0 ? cr.conversions / cr.clicks : 0, synced_at: now })), ["client_id", "ad_id", "month"]),
      "client_id,ad_id,month")),
    syncDataset("ads_asset_group_performance_monthly", () => upsertBatch(supabase, "ads_asset_group_performance_monthly",
      dedup(assetRaw.map((ag) => ({ client_id: clientId, month: ag.date, campaign_id: ag.campaignId, campaign_name: ag.campaignName, asset_group_id: ag.assetGroupId, asset_group_name: ag.assetGroupName, asset_group_status: ag.assetGroupStatus, impressions: ag.impressions, clicks: ag.clicks, cost: ag.cost, conversions: ag.conversions, conversions_value: ag.conversionsValue, synced_at: now })), ["client_id", "asset_group_id", "month"]),
      "client_id,asset_group_id,month")),
    // Opgeteld per sleutel (niet dedup: die hield de laatste, dus de goedkoopste rij) en per opgehaalde maand
    // VERVANGEN: de PMax-rijen per assetgroep (zonder product_id) zijn sinds 10 december een terugval die
    // verdwijnt zodra dezelfde campagne en maand echte producten geven, en een upsert liet ze dan staan (dubbel).
    // Bij een leeg Shopping-antwoord (naSchrijvenFout) geen wissen: dan alleen bijwerken wat er kwam.
    syncDataset("ads_product_performance_monthly", () => {
      const rijen = productMaandRijen(prodRaw, clientId, now);
      return naSchrijvenFout.ads_product_performance_monthly
        ? upsertBatch(supabase, "ads_product_performance_monthly", rijen, "client_id,product_title,campaign_name,month")
        : vervangMaanden(supabase, "ads_product_performance_monthly", rijen, clientId, "month");
    }),
    syncDataset("ads_geo_performance_monthly", () => appendBatch(supabase, "ads_geo_performance_monthly",
      dedup(geoRaw.map((g) => ({ client_id: clientId, month: g.date, campaign_id: g.campaignId, campaign_name: g.campaignName, country_code: g.countryCode || null, region_name: g.regionName || null, city_name: null, geo_target_id: g.geoTargetId || null, impressions: Number(g.impressions), clicks: Number(g.clicks), cost: g.cost, conversions: g.conversions, conversions_value: g.conversionsValue, ctr: g.impressions > 0 ? g.clicks / g.impressions : 0, conversion_rate: g.clicks > 0 ? g.conversions / g.clicks : 0, synced_at: now })), ["client_id", "geo_target_id", "campaign_id", "month"]),
      "client_id,month,campaign_id,geo_target_id,country_code", clientId, kort())),
    // VS-staten. Deze tabel bestond al maar werd door niets gevuld; de rijen die erin stonden
    // kwamen uit een oude sync die geographic_view.location_type in de regiokolom schreef. De
    // vertaling en de telling van wat afvalt staan in lib/geo/region-rows.ts.
    syncDataset("ads_region_monthly", () => {
      const res = buildRegionRows(regioRaw.rows, regioRaw.labels);
      const uitleg = overslaanSamenvatting(res);
      // Een sync die rijen ophaalt en er nul wegschrijft hoort dat te zeggen: anders is "geen
      // staten" niet te onderscheiden van "de vertaling faalde".
      if (uitleg) logger.info(`[sync] ads_region_monthly: ${res.rijen.length} rijen, overgeslagen: ${uitleg}`);
      return vervangVenster("ads_region_monthly",
        res.rijen.map((r) => ({
          client_id: clientId, month: r.month,
          country_code: r.country_code, region_name: r.region_name, region_code: r.region_code,
          campaign_count: r.campaign_count,
          impressions: r.impressions, clicks: r.clicks, cost: r.cost,
          conversions: r.conversions, conversions_value: r.conversions_value,
          ctr: r.impressions > 0 ? r.clicks / r.impressions : 0,
          avg_cpc: r.clicks > 0 ? r.cost / r.clicks : 0,
          conversion_rate: r.clicks > 0 ? r.conversions / r.clicks : 0,
          cost_per_conversion: r.conversions > 0 ? r.cost / r.conversions : 0,
          roas: roas(r.conversions_value, r.cost),
          synced_at: now,
        })));
    }),
    // user_list_id (de doelgroeplijst, voor de grootte uit ads_user_lists): migratie 135.
    syncDataset("ads_audience_performance_monthly", () => schrijfMetTerugval("ads_audience_performance_monthly", "migratie 135",
      audienceRaw.map((a) => ({ client_id: clientId, month: a.date, campaign_id: a.campaignId, campaign_name: a.campaignName, ad_group_id: a.adGroupId, ad_group_name: a.adGroupName, audience_id: a.audienceId, audience_name: a.audienceName, audience_type: a.audienceType, user_list_id: a.userListId ?? null, impressions: a.impressions, clicks: a.clicks, cost: a.cost, conversions: a.conversions, conversions_value: a.conversionsValue, ctr: a.impressions > 0 ? a.clicks / a.impressions : 0, conversion_rate: a.clicks > 0 ? a.conversions / a.clicks : 0, synced_at: now })),
      (rijen) => appendBatch(supabase, "ads_audience_performance_monthly", rijen, "client_id,month,campaign_id,ad_group_id,audience_id", clientId, kort()),
      (r) => zonderKolommen(r, ["user_list_id"]))),
    // Per maand (sinds 16 december 2026): period_start de 1e van de maand, period_end de laatste dag (de lopende maand:
    // endDate). Met het hele venster (volle nacht of inhalen) de tabel van de klant vervangen: dat ruimt ook het oude totaal
    // over 14 maanden op; op een korte nacht alleen de opgehaalde maanden. Een rij zonder maand is geen maandrij (niet
    // geschreven: hij zou als totaal onder een verkeerde maand staan).
    syncDataset("ads_ad_schedule_performance", () => schrijfUurschema(supabase, clientId, uurschemaPlan.historie,
      scheduleRaw.filter((s) => /^\d{4}-\d{2}-01$/.test(s.month)).map((s) => ({ client_id: clientId, period_start: s.month, period_end: uurschemaPeriodeEinde(s.month, endDate), campaign_id: s.campaignId, campaign_name: s.campaignName, day_of_week: s.dayOfWeek, hour_of_day: s.hourOfDay, impressions: s.impressions, clicks: s.clicks, cost: s.cost, conversions: s.conversions, conversions_value: s.conversionsValue, synced_at: now })))),
    // Zelfde regel als ads_product_performance_monthly hierboven: optellen per sleutel, per maand vervangen. De oude
    // PMax-rijen (campaign_id en ad_group_id leeg, één listinggroep per assetgroep) verdwijnen daarmee bij de eerste
    // sync met deze code.
    syncDataset("google_ads_product_performance", () => (naSchrijvenFout.google_ads_product_performance
      ? (rijen: Record<string, unknown>[]) => upsertBatch(supabase, "google_ads_product_performance", rijen, "client_id,date,campaign_id,ad_group_id,product_item_id")
      : (rijen: Record<string, unknown>[]) => vervangMaanden(supabase, "google_ads_product_performance", rijen, clientId, "date"))(
      somOpSleutel(prodRaw.map((p) => {
        const merchant = merchantByOfferId.get(normalizeOfferId(p.productId));
        const pricePayload = (merchant?.source_payload_jsonb?.price || merchant?.source_payload_jsonb?.salePrice || {}) as Record<string, unknown>;
        const salePricePayload = (merchant?.source_payload_jsonb?.salePrice || merchant?.source_payload_jsonb?.sale_price || {}) as Record<string, unknown>;
        const readPrice = (payload: Record<string, unknown>): number | null => {
          const raw = payload.amountMicros ?? payload.amount_micros ?? payload.amount;
          if (typeof raw === "number") return raw > 1000 ? raw / 1_000_000 : raw;
          if (typeof raw === "string" && raw.trim()) {
            const parsed = Number(raw);
            return Number.isFinite(parsed) ? (parsed > 1000 ? parsed / 1_000_000 : parsed) : null;
          }
          return null;
        };
        return {
          client_id: clientId,
          date: p.date,
          campaign_id: p.campaignId || null,
          campaign_name: p.campaignName,
          ad_group_id: p.adGroupId || null,
          ad_group_name: p.adGroupName || null,
          product_item_id: p.productId || p.productTitle,
          product_title: p.productTitle || merchant?.title || null,
          product_type_l1: p.productTypeL1 || merchant?.product_type_l1 || null,
          product_type_l2: p.productTypeL2 || merchant?.product_type_l2 || null,
          product_type_l3: p.productTypeL3 || merchant?.product_type_l3 || null,
          product_type_l4: p.productTypeL4 || merchant?.product_type_l4 || null,
          product_type_l5: p.productTypeL5 || merchant?.product_type_l5 || null,
          // Het merk uit segments.product_brand (zelfde vraag, 0 operaties); Merchant Center alleen als terugval.
          product_brand: p.productBrand || merchant?.brand || null,
          custom_label_0: p.customLabel0 || merchant?.custom_label_0 || null,
          custom_label_1: p.customLabel1 || merchant?.custom_label_1 || null,
          custom_label_2: p.customLabel2 || merchant?.custom_label_2 || null,
          custom_label_3: p.customLabel3 || merchant?.custom_label_3 || null,
          custom_label_4: p.customLabel4 || merchant?.custom_label_4 || null,
          mc_availability: merchant?.availability || null,
          mc_price: readPrice(pricePayload) ?? prijsPerProduct.get(normalizeOfferId(p.productId)) ?? null,
          mc_sale_price: readPrice(salePricePayload),
          mc_condition: typeof merchant?.source_payload_jsonb?.condition === "string" ? merchant.source_payload_jsonb.condition as string : null,
          impressions: p.impressions,
          clicks: p.clicks,
          cost: Number(p.cost.toFixed(2)),
          conversions: p.conversions,
          conversion_value: p.conversionsValue,
        };
      }), ["client_id", "date", "campaign_id", "ad_group_id", "product_item_id"], ["impressions", "clicks", "cost", "conversions", "conversion_value"]))),
    syncDataset("google_ads_checkout_funnel", () => upsertBatch(supabase, "google_ads_checkout_funnel",
      dedup(checkoutRaw.map((row) => ({
        client_id: clientId,
        date: row.date,
        campaign_id: row.campaignId,
        campaign_name: row.campaignName,
        device: row.device,
        sessions: null,
        add_to_cart_count: row.addToCartCount,
        add_to_cart_value: row.addToCartValue,
        begin_checkout_count: row.beginCheckoutCount,
        begin_checkout_value: row.beginCheckoutValue,
        purchase_count: row.purchaseCount,
        purchase_value: row.purchaseValue,
      })), ["client_id", "date", "campaign_id", "device"]),
      "client_id,date,campaign_id,device")),
  ]);

  // Wat de schrijfstap zelf niet ziet: een afgekapte wijzigingsgeschiedenis, en zoektermrijen die
  // groter zijn dan hun campagne (maandrun 8 december: 'alfa' 131.104 vertoningen in een campagne
  // met 4.845). Beide gaan als vlag mee in sync_runs.dataset_results; de maandanalyse leest ze ook
  // zelf na op de rijen die hij laadt (lib/sync/invarianten.ts, lib/analysis/wijzigingen.ts).
  const chResultaat = datasetResults.find((d) => d.name === "ads_change_history");
  // Altijd zetten (ook false): een run zonder het veld is van vóór deze regel, en daar weet de lezer
  // niet of de 200 rijen van toen alles waren.
  if (chResultaat?.success) chResultaat.afgekapt = chRaw.afgekapt;
  const termResultaat = datasetResults.find((d) => d.name === "ads_search_terms_monthly");
  if (termResultaat?.success) {
    const boven = zoektermenBovenCampagne(
      aggregateSearchTermsByMonth(stFullRaw).map((st) => ({ campaign_id: st.campaignId, month: st.date, impressions: st.impressions, clicks: st.clicks, cost: st.cost })),
      campaignsRaw.map((c) => ({ campaign_id: c.campaignId, month: c.date, impressions: c.impressions, clicks: c.clicks, cost: c.cost })),
    );
    if (boven.length > 0) {
      termResultaat.waarschuwingen = boven.slice(0, 10).map(beschrijfZoektermOverschrijding);
      logger.warn(`[sync] ads_search_terms_monthly: ${boven.length} campagnemaand(en) met zoektermen boven de campagne`, { clientId });
    }
  }

  // PMAX Intelligence tables
  await Promise.all([
    // primary_status en approval_status (afgekeurd of beperkt): migratie 135.
    syncDataset("ads_pmax_asset_performance", () => schrijfMetTerugval("ads_pmax_asset_performance", "migratie 135",
      pmaxAssetsRaw.map((a) => ({ client_id: clientId, month: a.date, campaign_id: a.campaignId, campaign_name: a.campaignName, asset_group_id: a.assetGroupId, asset_group_name: a.assetGroupName, asset_id: a.assetId, asset_type: a.assetType, asset_text: a.assetText || null, asset_url: a.assetUrl || null, performance_label: a.performanceLabel, primary_status: a.primaryStatus ?? null, asset_group_status: a.assetGroupStatus ?? null, approval_status: a.approvalStatus ?? null, impressions: a.impressions, clicks: a.clicks, cost: Math.round(a.cost * 100) / 100, conversions: a.conversions, conversions_value: a.conversionsValue, synced_at: now })),
      (rijen) => replaceBatch(supabase, "ads_pmax_asset_performance", rijen, clientId),
      (r) => zonderKolommen(r, PMAX_ASSET_KOLOMMEN_135))),
    // Per maand (segments.month): bij een kort venster alleen die maanden vervangen.
    syncDataset("ads_pmax_network_breakdown", () => vervangVenster("ads_pmax_network_breakdown",
      pmaxNetworkRaw.map((n) => ({ client_id: clientId, month: n.date, campaign_id: n.campaignId, campaign_name: n.campaignName, asset_group_id: n.assetGroupId, asset_group_name: n.assetGroupName, network_type: n.networkType, impressions: n.impressions, clicks: n.clicks, cost: n.cost, conversions: n.conversions, conversions_value: n.conversionsValue, synced_at: now })))),
    syncDataset("ads_pmax_placements", () => replaceBatch(supabase, "ads_pmax_placements",
      // Een inventaris over het venster, zonder datumsegment: onder de maand van endDate (inventarisMaand), zoals de
      // assets; onder startDate (14 maanden terug) viel hij buiten het venster van elke lezer.
      pmaxPlacementsRaw.map((p) => ({ client_id: clientId, month: inventarisMaand(endDate), campaign_id: p.campaignId, campaign_name: p.campaignName, placement: p.placement, placement_type: p.placementType, impressions: p.impressions, clicks: p.clicks, cost: p.cost, conversions: p.conversions, conversions_value: p.conversionsValue, synced_at: now })),
      clientId)),
    // YouTube-placements: waar de videoadvertenties landden. Voedt de uitsluitingsvoorstellen.
    // Dezelfde placement kan in een maand meerdere rijen geven (live 9 december 2026: "duplicate key ...
    // ads_video_placements_client_id_campaign_id_placement_month_key"). Per sleutel optellen.
    // Per maand (segments.month, sinds 11 december 2026): tot die dag één totaal over het venster onder startDate.
    syncDataset("ads_video_placements", () => vervangVenster("ads_video_placements",
      somOpSleutel([...videoPlacementsRaw, ...pmaxPlacementViewRaw].map((p) => ({ client_id: clientId, month: p.month ?? inventarisMaand(endDate), campaign_id: p.campaignId, campaign_name: p.campaignName, placement: p.placement, display_name: p.displayName, placement_type: p.placementType, target_url: p.targetUrl, impressions: p.impressions, clicks: p.clicks, cost: p.cost, conversions: p.conversions, conversions_value: p.conversionsValue, video_views: p.videoViews, metrics_complete: p.metricsComplete, source: p.source, synced_at: now })),
        ["client_id", "campaign_id", "placement", "month"], ["impressions", "clicks", "cost", "conversions", "conversions_value", "video_views"]))),
    // Alleen de opgehaalde maanden (laatste volle + lopende, zie getPmaxSearchCategoriesByMonth), en
    // daarin alleen de opgehaalde campagnes (gepauzeerde campagnes houden hun rijen).
    syncDataset("ads_pmax_search_categories", () => vervangMaanden(supabase, "ads_pmax_search_categories",
      pmaxSearchCatsRaw.map((sc) => ({ client_id: clientId, month: sc.date, campaign_id: sc.campaignId, campaign_name: sc.campaignName, category_label: sc.categoryLabel, impressions: sc.impressions, clicks: sc.clicks, cost: sc.cost, conversions: sc.conversions, conversions_value: sc.conversionsValue, synced_at: now })),
      clientId, "month", "campaign_id")),
  ]);

  // ── Country aggregation tables ──
  // Derive from geoRaw (in memory) — no extra API calls needed.

  // Step 1: Aggregate geo data by campaign + country + month
  const campaignCountryMap = new Map<string, {
    campaignId: string; campaignName: string; countryCode: string; month: string;
    impressions: number; clicks: number; cost: number; conversions: number; conversionsValue: number;
  }>();

  for (const g of geoRaw) {
    if (!g.countryCode || !g.campaignId) continue;
    const key = `${g.campaignId}|||${g.countryCode}|||${g.date}`;
    const existing = campaignCountryMap.get(key);
    if (existing) {
      existing.impressions += g.impressions;
      existing.clicks += g.clicks;
      existing.cost += g.cost;
      existing.conversions += g.conversions;
      existing.conversionsValue += g.conversionsValue;
      existing.campaignName = g.campaignName; // latest wins
    } else {
      campaignCountryMap.set(key, {
        campaignId: g.campaignId, campaignName: g.campaignName,
        countryCode: g.countryCode, month: g.date,
        impressions: g.impressions, clicks: g.clicks,
        cost: g.cost, conversions: g.conversions, conversionsValue: g.conversionsValue,
      });
    }
  }

  // Compute campaign total spend per month for campaign_spend_share
  const campaignMonthSpend = new Map<string, number>();
  for (const v of Array.from(campaignCountryMap.values())) {
    const key = `${v.campaignId}|||${v.month}`;
    campaignMonthSpend.set(key, (campaignMonthSpend.get(key) ?? 0) + v.cost);
  }

  const campaignCountryRows = Array.from(campaignCountryMap.values()).map((v) => {
    const totalCampaignSpend = campaignMonthSpend.get(`${v.campaignId}|||${v.month}`) ?? 0;
    return {
      client_id: clientId, campaign_id: v.campaignId, campaign_name: v.campaignName,
      country_code: v.countryCode, month: v.month,
      impressions: v.impressions, clicks: v.clicks, cost: v.cost,
      conversions: v.conversions, conversions_value: v.conversionsValue,
      ctr: v.impressions > 0 ? parseFloat((v.clicks / v.impressions).toFixed(6)) : 0,
      avg_cpc: v.clicks > 0 ? parseFloat((v.cost / v.clicks).toFixed(4)) : 0,
      cost_per_conversion: v.conversions > 0 ? parseFloat((v.cost / v.conversions).toFixed(4)) : 0,
      conversion_rate: v.clicks > 0 ? parseFloat((v.conversions / v.clicks).toFixed(6)) : 0,
      roas: roas(v.conversionsValue, v.cost),
      campaign_spend_share: totalCampaignSpend > 0 ? parseFloat((v.cost / totalCampaignSpend).toFixed(4)) : 0,
      synced_at: now,
    };
  });

  // Step 2: Aggregate to country + month (account level)
  const countryMonthMap = new Map<string, {
    countryCode: string; month: string;
    impressions: number; clicks: number; cost: number; conversions: number; conversionsValue: number;
    campaignIds: Set<string>;
  }>();

  for (const v of Array.from(campaignCountryMap.values())) {
    const key = `${v.countryCode}|||${v.month}`;
    const existing = countryMonthMap.get(key);
    if (existing) {
      existing.impressions += v.impressions;
      existing.clicks += v.clicks;
      existing.cost += v.cost;
      existing.conversions += v.conversions;
      existing.conversionsValue += v.conversionsValue;
      existing.campaignIds.add(v.campaignId);
    } else {
      countryMonthMap.set(key, {
        countryCode: v.countryCode, month: v.month,
        impressions: v.impressions, clicks: v.clicks,
        cost: v.cost, conversions: v.conversions, conversionsValue: v.conversionsValue,
        campaignIds: new Set([v.campaignId]),
      });
    }
  }

  // Compute account total spend per month for spend_share
  const accountMonthSpend = new Map<string, number>();
  for (const v of Array.from(countryMonthMap.values())) {
    accountMonthSpend.set(v.month, (accountMonthSpend.get(v.month) ?? 0) + v.cost);
  }

  const countryMonthlyRows = Array.from(countryMonthMap.values()).map((v) => {
    const totalSpend = accountMonthSpend.get(v.month) ?? 0;
    return {
      client_id: clientId, country_code: v.countryCode, month: v.month,
      impressions: v.impressions, clicks: v.clicks, cost: v.cost,
      conversions: v.conversions, conversions_value: v.conversionsValue,
      ctr: v.impressions > 0 ? parseFloat((v.clicks / v.impressions).toFixed(6)) : 0,
      avg_cpc: v.clicks > 0 ? parseFloat((v.cost / v.clicks).toFixed(4)) : 0,
      cost_per_conversion: v.conversions > 0 ? parseFloat((v.cost / v.conversions).toFixed(4)) : 0,
      conversion_rate: v.clicks > 0 ? parseFloat((v.conversions / v.clicks).toFixed(6)) : 0,
      roas: roas(v.conversionsValue, v.cost),
      campaign_count: v.campaignIds.size,
      spend_share: totalSpend > 0 ? parseFloat((v.cost / totalSpend).toFixed(4)) : 0,
      synced_at: now,
    };
  });

  // Step 3: Compute country YoY from aggregated data
  const countryMonthLookup = new Map<string, typeof countryMonthlyRows[number]>();
  for (const r of countryMonthlyRows) {
    countryMonthLookup.set(`${r.country_code}|||${r.month}`, r);
  }
  // Een kort venster (de maandlaag) heeft de maanden van vorig jaar niet in het geheugen: die uit de opgeslagen
  // landmaanden (een eerdere volledige ophaal), anders kreeg de lopende maand nooit een jaar-op-jaarrij.
  if (!maandPlan.volledig && countryMonthlyRows.length > 0) {
    const vorigJaar = [...new Set(countryMonthlyRows.map((r) => addYears(String(r.month), -1)))];
    const { data: oud, error: oudFout } = await supabase.from("ads_country_monthly").select("*").eq("client_id", clientId).in("month", vorigJaar);
    if (oudFout) logger.warn(`[sync] landmaanden van vorig jaar voor ${clientId} niet te lezen; geen jaar-op-jaar voor het korte venster: ${oudFout.message}`);
    for (const r of (oud ?? []) as Array<typeof countryMonthlyRows[number]>) {
      const k = `${r.country_code}|||${String(r.month).slice(0, 10)}`;
      if (!countryMonthLookup.has(k)) countryMonthLookup.set(k, { ...r, month: String(r.month).slice(0, 10) });
    }
  }

  function yoyPct(cur: number, prev: number): number | null {
    return prev > 0 ? parseFloat((((cur - prev) / prev) * 100).toFixed(1)) : null;
  }

  const countryYoyRows: Record<string, unknown>[] = [];
  for (const r of countryMonthlyRows) {
    // UTC, niet new Date(...).setFullYear(): dat parst als UTC en telt lokaal op. Op een
    // UTC-server klopt het, maar in een tijdzone met negatieve offset landt de sleutel een dag
    // te vroeg (59 van de 60 maanden in New York) en vindt de lookup niets — waarna de rij
    // stilzwijgend wordt overgeslagen in plaats van als YoY-vergelijking te verschijnen.
    const prevKey = `${r.country_code}|||${addYears(String(r.month), -1)}`;
    const prev = countryMonthLookup.get(prevKey);
    if (!prev) continue;
    countryYoyRows.push({
      client_id: clientId, country_code: r.country_code, month: r.month,
      impressions_yoy_pct: yoyPct(r.impressions, prev.impressions),
      clicks_yoy_pct: yoyPct(r.clicks, prev.clicks),
      cost_yoy_pct: yoyPct(r.cost, prev.cost),
      conversions_yoy_pct: yoyPct(r.conversions, prev.conversions),
      conversions_value_yoy_pct: yoyPct(r.conversions_value, prev.conversions_value),
      ctr_yoy_pct: yoyPct(r.ctr, prev.ctr),
      avg_cpc_yoy_pct: yoyPct(r.avg_cpc, prev.avg_cpc),
      conversion_rate_yoy_pct: yoyPct(r.conversion_rate, prev.conversion_rate),
      roas_yoy_pct: yoyPct(r.roas, prev.roas),
      cost_per_conversion_yoy_pct: yoyPct(r.cost_per_conversion, prev.cost_per_conversion),
      synced_at: now,
    });
  }

  // Step 4: Compute country impression share (weighted avg from campaign IS data)
  const isLookup = new Map<string, typeof isRaw[number]>();
  for (const is of isRaw) {
    isLookup.set(`${is.campaignId}|||${is.date}`, is);
  }

  const countryIsMap = new Map<string, {
    countryCode: string; month: string;
    weightedIS: number; weightedBudgetLost: number; weightedRankLost: number;
    totalCost: number; totalBudget: number; campaignIds: Set<string>;
  }>();

  for (const ccr of campaignCountryRows) {
    const isData = isLookup.get(`${ccr.campaign_id}|||${ccr.month}`);
    if (!isData || isData.searchImpressionShare == null) continue;
    const key = `${ccr.country_code}|||${ccr.month}`;
    const existing = countryIsMap.get(key);
    if (existing) {
      existing.weightedIS += (isData.searchImpressionShare ?? 0) * ccr.cost;
      existing.weightedBudgetLost += (isData.searchBudgetLostIS ?? 0) * ccr.cost;
      existing.weightedRankLost += (isData.searchRankLostIS ?? 0) * ccr.cost;
      existing.totalCost += ccr.cost;
      existing.totalBudget += (isData.dailyBudget ?? 0) * ccr.campaign_spend_share;
      existing.campaignIds.add(ccr.campaign_id);
    } else {
      countryIsMap.set(key, {
        countryCode: ccr.country_code, month: ccr.month,
        weightedIS: (isData.searchImpressionShare ?? 0) * ccr.cost,
        weightedBudgetLost: (isData.searchBudgetLostIS ?? 0) * ccr.cost,
        weightedRankLost: (isData.searchRankLostIS ?? 0) * ccr.cost,
        totalCost: ccr.cost,
        totalBudget: (isData.dailyBudget ?? 0) * ccr.campaign_spend_share,
        campaignIds: new Set([ccr.campaign_id]),
      });
    }
  }

  const countryIsRows = Array.from(countryIsMap.values()).map((v) => ({
    client_id: clientId, country_code: v.countryCode, month: v.month,
    search_impression_share: v.totalCost > 0 ? parseFloat((v.weightedIS / v.totalCost).toFixed(4)) : null,
    search_budget_lost_is: v.totalCost > 0 ? parseFloat((v.weightedBudgetLost / v.totalCost).toFixed(4)) : null,
    search_rank_lost_is: v.totalCost > 0 ? parseFloat((v.weightedRankLost / v.totalCost).toFixed(4)) : null,
    total_daily_budget: v.totalBudget,
    total_cost: v.totalCost,
    budget_utilization: v.totalBudget > 0 ? parseFloat((v.totalCost / (v.totalBudget * 30)).toFixed(4)) : 0,
    campaign_count: v.campaignIds.size,
    synced_at: now,
  }));

  // De campagnes voor het uitvouwen van de accountlijst (hieronder): alleen nodig als de uitsluitingen deze run
  // opgehaald worden, er een accountlijst is, en het maandvenster kort is (de maandlaag): dan mist campaignsRaw de
  // gepauzeerde campagnes zonder cijfers in de laatste maanden. NIET uit ads_campaign_metadata: daar staan ook verwijderde
  // campagnes (sinds 17 december 2026 gemarkeerd als NIET_INGESCHAKELD, niet weggehaald; review stap "Weeklaag", punt 5); de
  // actieve komen elke nacht vers uit metaRaw. Zie opgeslagenGepauzeerd.
  // De campagnemaanden over 14 maanden (startDate), ook op een historienacht (24 maanden, planHistorie): de lijst
  // geldt voor de campagnes uit het venster, en dat venster hoort niet van het soort nacht af te hangen (review
  // historie, punt 4). Op een korte nacht vult opgeslagenGepauzeerd uit de tabel aan, ook vanaf startDate.
  const campagnesAccountlijst = vanafMaand(campaignsRaw, startDate);
  let opgeslagenCampagnes: Array<{ campaignName: string; campaignType: string; campaignStatus: string }> = [];
  if (haalt("ads_negative_keywords") && sharedNegRaw.some((n) => n.accountniveau) && !maandPlan.volledig) {
    const maanden = await supabase.from(schrijftabel("ads_campaign_monthly")).select("campaign_name, campaign_type, campaign_status, month").eq("client_id", clientId).gte("month", startDate).limit(20000);
    if (maanden.error) logger.warn(`[sync] opgeslagen campagnes van ${clientId} voor de accountlijst niet te lezen: ${maanden.error.message}`);
    opgeslagenCampagnes = opgeslagenGepauzeerd((maanden.data ?? []) as Array<Record<string, unknown>>, [
      ...metaRaw.map((m) => m.campaignName), ...campagnesAccountlijst.map((c) => c.campaignName),
    ]);
  }

  // Write country tables
  await Promise.all([
    syncDataset("ads_campaign_country_monthly", () => vervangVenster("ads_campaign_country_monthly", campaignCountryRows)),
    syncDataset("ads_country_monthly", () => appendBatch(supabase, "ads_country_monthly",
      countryMonthlyRows, "client_id,month,country_code", clientId, kort())),
    syncDataset("ads_country_yoy", () => vervangVenster("ads_country_yoy", countryYoyRows)),
    syncDataset("ads_country_impression_share", () => vervangVenster("ads_country_impression_share", countryIsRows)),
    // Zelfde reden als ad_meta hieronder: een ad in twee ad groups geeft twee rijen met dezelfde
    // sleutel. Bij de RSA-assets tellen de metrics op (de sleutel kent geen ad group, dus de rij is
    // het totaal van het asset in die ad); bij de afbeeldingen is het metadata, dus één rij.
    // performance_label_ruw en NOT_APPLICABLE in de CHECK: migratie 134 (zonder: rsaRijZonder134, de oude vorm).
    syncDataset("google_ads_rsa_assets", () => schrijfMetTerugval("google_ads_rsa_assets", "migratie 134",
      somOpSleutel(rsaAssetsRaw.map((r) => rsaAssetToDbRow(r, clientId)), ["client_id", "month", "ad_id", "asset_id"], ["impressions", "clicks", "conversions", "cost"]),
      (rijen) => upsertBatch(supabase, "google_ads_rsa_assets", rijen, "client_id,month,ad_id,asset_id"),
      rsaRijZonder134)),
    haalt("google_ads_image_assets") ? syncDataset("google_ads_image_assets", () => upsertBatch(supabase, "google_ads_image_assets",
      dedup(imageAssetsRaw.map((r) => displayImageAssetToDbRow(r, clientId)), ["client_id", "ad_id", "asset_id"]),
      "client_id,ad_id,asset_id")) : null,
    // Met migratie 143 elke lijstterm één keer plus de koppelingen (lib/sync/uitsluitingen-opslag.ts; de view
    // ads_negative_keywords vouwt ze voor de lezers weer uit), zonder 143 uitgevouwen zoals altijd.
    haalt("ads_negative_keywords") ? syncDataset("ads_negative_keywords", async () => (await schrijfUitsluitingen(supabase,
      // De lijst op accountniveau (alleen als hij gekoppeld is) uitgevouwen over de ENABLED- en PAUSED-campagnes waarvoor
      // hij geldt, zoals de campagnekoppelingen (vouwAccountlijstUit). metaRaw heeft alleen ENABLED; de gepauzeerde komen
      // uit de campagnecijfers van het venster (een gepauzeerde campagne zonder cijfers in 14 maanden valt erbuiten).
      negativesToDbRows([...adGroupNegRaw, ...campaignNegRaw, ...vouwAccountlijstUit(sharedNegRaw, [
        ...metaRaw.map((m) => ({ campaignName: m.campaignName, campaignType: m.campaignType, campaignStatus: "ENABLED" })),
        ...campagnesAccountlijst.map((c) => ({ campaignName: c.campaignName, campaignType: c.campaignType, campaignStatus: c.campaignStatus })),
        // De maandlaag: bij een kort maandvenster de opgeslagen gepauzeerde campagnes erbij (opgeslagenGepauzeerd).
        ...opgeslagenCampagnes,
      ])], clientId, now),
      clientId, { vervang: replaceBatch, vervangOokLeeg })).rijen) : null,
    // Eén rij per ad: dezelfde ad in twee ad groups gaf twee rijen met sleutel (client_id, ad_id) in
    // één upsert, en Postgres weigert dan het hele blok (eenRijPerAd, 8 december 2026).
    // Beoordeling, primaire status en sterkte: migratie 135 (zonder: de oude vorm).
    // VERVANGEN, ook leeg (review pakket 1, punt 2): de vraag sluit REMOVED uit, dus een verwijderde advertentie kwam met
    // upsert nooit meer terug en bleef als "actief, afgekeurd" staan (in S-03 en in de landingspagina-audit).
    // getAdMeta gooit bij een fout (geen lege terugval): een leeg antwoord is echt "geen advertenties".
    haalt("google_ads_ad_meta") ? syncDataset("google_ads_ad_meta", () => schrijfMetTerugval("google_ads_ad_meta", "migratie 135",
      eenRijPerAd(adMetaRaw).map((r) => adMetaToDbRow(r, clientId)),
      (rijen) => vervangOokLeeg(supabase, "google_ads_ad_meta", rijen, clientId),
      (r) => zonderKolommen(r, AD_META_KOLOMMEN_135))) : null,
  ]);

  // ── Conversieacties (migratie 127, lib/sync/conversieacties.ts) ──
  //
  // Na de rest: twee operaties per account, alleen als de tabellen er zijn. Zonder 127 geen Google-vraag en
  // geen mislukte dataset (de beperkte modus van 124), alleen een logregel.
  const conversie = await syncConversieacties({
    // Het detailvenster (24 maanden) op een detailnacht: dan haalt ook deze tabel de historie in.
    clientId, startDate: detailPlan.historie && detailVan < startDate ? detailVan : startDate, endDate, nu: now, inhalen: detailPlan.historie,
    leesStand: () => leesConversieStand(supabase, clientId),
    google: {
      acties: () => getConversionActions(credentials, customerId),
      maanden: (vanaf, tot) => getConversieactiesPerMaand(credentials, customerId, vanaf, tot),
    },
    // Het laatste signaal per actie: migratie 135 (zonder: de oude vorm).
    schrijfActies: (rijen) => schrijfMetTerugval("ads_conversion_actions", "migratie 135", rijen,
      (r) => upsertBatch(supabase, "ads_conversion_actions", r, "client_id,conversion_action_id"), (r) => zonderKolommen(r, ACTIE_KOLOMMEN_135)),
    schrijfMaanden: (rijen) => upsertBatch(supabase, "ads_conversion_action_monthly", rijen, "client_id,month,campaign_id,conversion_action_id"),
    // De wekelijkse laag: de lijst alleen als het plan hem ophaalt, of als de maandcijfers een onbekende actie noemen.
    actiesOphalen: haalt("ads_conversion_actions"),
    bekendeActieIds: async () => {
      const { data, error } = await supabase.from("ads_conversion_actions").select("conversion_action_id").eq("client_id", clientId).limit(5000);
      return error ? null : new Set(((data ?? []) as Array<{ conversion_action_id?: unknown }>).map((r) => String(r.conversion_action_id ?? "")));
    },
    overslaanTekst: overslaanTekst(plan.ads_conversion_actions),
  });
  if ("overgeslagen" in conversie) logger.info(`[sync] conversieacties van ${clientId} overgeslagen: ${conversie.overgeslagen}`);
  else datasetResults.push(...conversie.resultaten);

  // ── Pakket 1 (lib/sync/pakket1.ts, migratie 135) ──
  //
  // De meetinstellingen van het account (uit de maandvraag, 0 operaties), de zoekwoordinventaris en de doelgroeplijsten
  // (wekelijks, elk 1), de productcatalogus (al opgehaald bij de prijzen; hier bewaard) en de PMax-zoektermen
  // (wekelijks en in de eerste dagen van de maand, 1, alleen bij een actieve PMax-campagne). Zonder de tabellen: geen
  // Google-vraag, geen mislukte dataset.
  datasetResults.push(...await syncPakket1({
    clientId, nu: now, eind: endDate, tabellen: p1Tabellen, haalt,
    actieveTypen: metaRaw.map((m) => m.campaignType),
    instellingen: accountInstellingenUitRijen(monthlyRaw),
    producten: catalogus,
    google: {
      inventaris: () => getZoekwoordInventaris(credentials, customerId),
      lijsten: () => getDoelgroeplijsten(credentials, customerId),
      pmaxTermen: (van, tot) => getPmaxZoektermenByMonth(credentials, customerId, van, tot),
      autoApply: () => getAutoApplyAbonnementen(credentials, customerId),
    },
    schrijf: {
      vervang: (tabel, rijen) => vervangOokLeeg(supabase, tabel, rijen, clientId),
      vervangVenster: (tabel, rijen, van, tot) => vervangVensterOokLeeg(supabase, tabel, rijen, clientId, van, tot),
      bewaarInstellingen: (rij) => upsertBatch(supabase, "ads_account_instellingen", [rij], "client_id"),
      bewaarAutoApply: (rij) => upsertBatch(supabase, "ads_auto_apply_abonnementen", [rij], "client_id"),
    },
    log: (melding) => logger.info(`[sync] ${clientId}: ${melding}`),
  }));

  // ── De stand van de wekelijkse laag en de maandlaag in dataset_results (lib/sync/wekelijkse-laag.ts) ──
  //
  // Per eenheid: opgehaald en geslaagd = volledig op `now`; overgeslagen of mislukt = de oude datum blijft. Een
  // overgeslagen eenheid krijgt een eigen rij (geslaagd, 0 rijen, `overgeslagen`): de volgende run en de lezers
  // zien dan in de nieuwste run de datum, zonder ver terug te zoeken.
  noteerLaag(datasetResults, plan, maandPlan, maandStand, selectie, now, endDate, { besluit: historiePlan, doel: historieStart(endDate), vorige: maandStand?.historieVan ?? null },
    { besluit: detailPlan, doel: historieStart(endDate), vorige: maandStand?.detailVan ?? null },
    { besluit: uurschemaPlan, doel: historieStart(endDate), vorige: maandStand?.uurschemaVan ?? null });
  // De tijdzone van het account op de rij van de maandlaag (taak 33): uit de maandvraag van deze run, anders de vorige
  // (een mislukte maandvraag wist hem niet). De volgende run en de nachtcron lezen hem (lib/sync/nacht-stand-lezen.ts).
  const tijdzoneNu = tijdzoneUitRijen(monthlyRaw) ?? bekendeTijdzone;
  const maandRij = datasetResults.find((x) => x.name === MAANDLAAG);
  if (maandRij?.laag && tijdzoneNu) maandRij.laag = { ...maandRij.laag, tijdzone: tijdzoneNu };

  // ── Update dimension availability ──

  const dimensionNameForDataset = (name: string): string => {
    if (name === "google_ads_checkout_funnel") return "checkout_metrics";
    if (name === "google_ads_product_performance") return "product_performance";
    return name.replace("ads_", "").replace("_monthly", "").replace("_performance", "");
  };

  // Niet voor een overgeslagen dataset (de beschikbaarheid van de vorige ophaal blijft staan), en bij een kort
  // maandvenster niet voor een dataset met 0 rijen: die kan data hebben in de afgesloten maanden die deze run niet vroeg.
  const historieDatums: Record<string, string[]> = {
    ads_account_monthly: monthlyRaw.map((m) => m.date),
    ads_account_weekly: weeklyRaw.map((m) => m.date),
    ads_campaign_monthly: campaignsRaw.map((c) => c.date),
  };
  // De maanden die ELKE dataset met een maandreeks deze run echt kreeg (11 december 2026). Tot die dag schreef de sync op
  // elke volle nacht `earliest_month = startDate, months_available = 13` voor elke dataset met rijen, ongeacht wat er
  // kwam: de wijzigingsgeschiedenis stond zo op "13 maanden vanaf 2025-10" (rijen pas vanaf 2026-11-15) en de
  // campagne-instellingen (een momentopname) op 13 maanden. De analyses lezen dit (lib/analysis/dimension-availability.ts).
  const maandDatums: Record<string, string[]> = {
    ...historieDatums,
    ads_campaign_impression_share: isRaw.map((x) => x.date),
    ads_adgroup_monthly: agRaw.map((x) => x.date),
    ads_keyword_performance_monthly: kwRaw.map((x) => x.date),
    ads_device_performance_monthly: deviceRaw.map((x) => x.date),
    ads_network_performance_monthly: networkRaw.map((x) => x.date),
    ads_creative_performance: creativeRaw.map((x) => x.date),
    ads_asset_group_performance_monthly: assetRaw.map((x) => x.date),
    ads_product_performance_monthly: prodRaw.map((x) => x.date),
    google_ads_product_performance: prodRaw.map((x) => x.date),
    ads_geo_performance_monthly: geoRaw.map((x) => x.date),
    ads_campaign_country_monthly: geoRaw.map((x) => x.date),
    ads_country_monthly: geoRaw.map((x) => x.date),
    ads_country_impression_share: geoRaw.map((x) => x.date),
    ads_region_monthly: regioRaw.rows.map((x) => String((x as { month?: unknown }).month ?? "")),
    ads_audience_performance_monthly: audienceRaw.map((x) => x.date),
    google_ads_checkout_funnel: checkoutRaw.map((x) => x.date),
    ads_pmax_network_breakdown: pmaxNetworkRaw.map((x) => x.date),
    google_ads_rsa_assets: rsaAssetsRaw.map((x) => String(rsaAssetToDbRow(x, clientId).month ?? "")),
    ads_video_placements: [...videoPlacementsRaw, ...pmaxPlacementViewRaw].map((x) => x.month ?? ""),
    // Per maand sinds 16 december 2026 (daarvoor een totaal over het venster, zonder maandreeks).
    ads_ad_schedule_performance: scheduleRaw.map((x) => x.month),
  };
  // De zoektermen worden na de schrijfstap gesnoeid tot de bewaarregel (prune_zoekterm_historie): wat binnenkwam is niet
  // wat er staat, dus geen maanden. De volledigheidscontrole (lib/sync/volledigheid.ts) leest de tabel zelf.
  const ZONDER_MAANDREEKS_UIT_RUN = new Set(["ads_search_terms_monthly", "ads_search_terms_wasteful", "ads_change_history"]);
  const beschikbaarheid = (d: DatasetResult): Record<string, unknown> => {
    if (historiePlan.historie && HISTORIE_DATASETS.includes(d.name)) return d.success ? historieBeschikbaarheid(historieDatums[d.name] ?? [], endDate) : {};
    if (detailPlan.historie && DETAIL_DATASETS.includes(d.name)) return d.success ? historieBeschikbaarheid(maandDatums[d.name] ?? [], endDate) : {};
    if (uurschemaPlan.historie && UURSCHEMA_STAND_DATASETS.includes(d.name)) return d.success ? historieBeschikbaarheid(maandDatums[d.name] ?? [], endDate) : {};
    if (!maandPlan.volledig || !d.success) return {};
    if (maandDatums[d.name] && !ZONDER_MAANDREEKS_UIT_RUN.has(d.name)) return historieBeschikbaarheid(maandDatums[d.name], endDate);
    // Een momentopname of een totaal over het venster (instellingen, uitsluitingen, advertenties, PMax-assets):
    // geen maandreeks, dus geen "maanden beschikbaar".
    return { earliest_month: null, months_available: null };
  };
  const beschikbaarheidVan = beschikbaarheid;
  const dimRows = datasetResults.filter((d) => !d.overgeslagen && (maandPlan.volledig || !d.success || d.rows > 0)).map((d) => ({
    client_id: clientId,
    dimension: dimensionNameForDataset(d.name),
    is_available: d.success && d.rows > 0,
    row_count: d.rows,
    latest_month: endDate,
    // Alleen bij het volle venster: een kort venster ziet niet welke afgesloten maanden er staan, en zou anders
    // "13 maanden vanaf startDate" schrijven terwijl een eerdere ophaal er misschien minder schreef (review stap
    // "Weeklaag", punt 1). De upsert laat weggelaten kolommen staan.
    // De HISTORIE_DATASETS met een historievraag in deze run: alleen als hij SLAAGDE (anders blijven de kolommen van de
    // vorige ophaal staan, zoals op een korte nacht), vanaf de oudste maand die echt kwam (historieBeschikbaarheid;
    // review historie, punt 3).
    ...beschikbaarheidVan(d),
    is_partial: false,
    data_source: d.name === "google_ads_checkout_funnel" ? "calculated" : "google_ads",
    notes: d.error ?? null,
    synced_at: now,
  }));

  await upsertBatch(supabase, "ads_dimension_availability", dimRows, "client_id,dimension");

  // ── Projectie naar fact_core ──
  //
  // Sinds migratie 054 leest de app ads_account_monthly en ads_campaign_monthly als views over
  // fact_core; wat hierboven in de *_legacy-tabellen is geschreven bestaat voor de app pas na
  // deze projectie (lib/sync/projectie.ts). Daarom telt hij mee als dataset: mislukt hij, dan
  // is de run partial/failed en zegt de foutsamenvatting waarom -- in plaats van een "geslaagde"
  // sync waar niemand iets van ziet. Tot 3 september 2026 werd een mislukking hier alleen
  // gelogd, met als reden dat de nieuwe tabellen "nog nergens gelezen worden"; sinds 054 is dat
  // precies andersom.
  const projectie = await projecteerNaarFactCore(supabase, clientId);
  datasetResults.push({ name: "fact_core_projectie", rows: 0, success: projectie.ok, error: projectie.ok ? undefined : projectie.fout });

  // ── Google per dag (migratie 111, lib/sync/google-dagen.ts) ──
  //
  // NA de projectie: de dagtabellen zijn dezelfde cijfers fijner, en mogen de maandsync en de
  // projectie (waar de app uit leest) nooit ophouden. Met een eigen tijdbudget, per maandstuk van oud
  // naar nieuw geschreven: een eerste run van drie jaar loopt zo over meerdere runs, en een volgende
  // run gaat verder waar de vorige stopte. Zonder tabel (migratie 111 niet gedraaid): een logregel
  // en door, geen mislukte dataset.
  const dagStand = await leesGoogleDagStand(supabase, clientId);
  if (dagStand.ontbreekt) {
    logger.warn(`[sync] google_dag_stand bestaat nog niet (migratie 111); Google per dag overgeslagen voor ${clientId}`);
  } else if (dagStand.fout) {
    logger.warn(`[sync] de dagstand van ${clientId} is niet te lezen (${dagStand.fout}); Google per dag deze run overgeslagen`);
  } else {
    const BRON: Record<DagTabel, string> = {
      ads_account_daily: "getAccountMetricsByDay", ads_campaign_daily: "getCampaignMetricsByDay",
      ads_country_daily: "getGeoPerformanceByDay", ads_region_daily: "getRegionPerformanceByDay",
      google_ads_checkout_funnel_daily: "getCheckoutFunnelByDay",
    };
    const haal = async (tabel: DagTabel, stuk: DagVenster): Promise<Record<string, unknown>[]> => {
      if (tabel === "ads_account_daily") return accountDagRijen(await getAccountMetricsByDay(credentials, customerId, stuk.since, stuk.until, convActionIds), clientId, stuk, now);
      if (tabel === "google_ads_checkout_funnel_daily") return checkoutDagRijen(await getCheckoutFunnelByDay(credentials, customerId, stuk.since, stuk.until, checkoutActionMap), clientId, stuk, now);
      if (tabel === "ads_campaign_daily") return campagneDagRijen(await getCampaignMetricsByDay(credentials, customerId, stuk.since, stuk.until, convActionIds), clientId, stuk, now);
      if (tabel === "ads_country_daily") {
        const landen = landDagRijen(await getGeoPerformanceByDay(credentials, customerId, stuk.since, stuk.until), clientId, stuk, now);
        if (landen.zonderLand > 0) logger.info(`[sync] ads_country_daily ${stuk.since}: ${landen.zonderLand} rijen zonder herkende landcode overgeslagen`);
        return landen.rijen;
      }
      const ruw = await getRegionPerformanceByDay(credentials, customerId, stuk.since, stuk.until, staatLabels);
      const regio = buildRegionRows(ruw.rows, ruw.labels);
      const uitleg = overslaanSamenvatting(regio);
      if (uitleg) logger.info(`[sync] ads_region_daily ${stuk.since}: overgeslagen: ${uitleg}`);
      return regioDagRijen(regio, clientId, stuk, now);
    };
    const uitkomsten = await syncGoogleDagen({
      haal: async (tabel, stuk) => {
        const rijen = await haal(tabel, stuk);
        // De melding mee, niet alleen de getternaam: anders zei ads_region_daily alleen "ophalen
        // mislukt: getRegionPerformanceByDay" en stond de oorzaak nergens (8 december 2026).
        if (hasFetchFailure(BRON[tabel])) return { rijen, fout: `${BRON[tabel]}${ophaalMeldingen([BRON[tabel]])}` };
        // Leeg terwijl er in dit stuk al accountdagen staan (kettingtest, G-d1): niet als gevuld
        // tellen, anders schuift de dagstand op over dagen die nooit binnenkwamen. Alleen op
        // accountniveau; landen, regio's en de trechter mogen legitiem leeg zijn.
        if (tabel === "ads_account_daily" && rijen.length === 0) {
          const leeg = await leegTerwijlDataBestond(supabase, { tabel, clientId, kolom: "date", vanaf: stuk.since, tot: stuk.until, bron: "Google Ads (accountdagen)", account: null });
          if (leeg) return { rijen, fout: leeg };
        }
        return { rijen, fout: null };
      },
      schrijf: (tabel, rijen) => upsertBatch(supabase, tabel, rijen, DAG_SLEUTELS[tabel]),
      bewaarStand: async (tabel, st) => {
        const { error } = await supabase.from("google_dag_stand").upsert({
          client_id: clientId, tabel, vanaf: st.vanaf, tot: st.tot, conversie_selectie: st.selectie, bijgewerkt_at: new Date().toISOString(),
        }, { onConflict: "client_id,tabel" });
        if (error) throw new Error(`google_dag_stand: ${error.message}`);
      },
      nuMs: () => Date.now(),
    }, dagStand.stand, endDate, selectieSleutel(convActionIds), GOOGLE_DAG_BUDGET_MS, GOOGLE_DAG_MAX_STUKKEN);
    for (const u of uitkomsten) {
      if (u.onaf) logger.info(`[sync] ${u.name} voor ${clientId} gevuld tot ${u.gevuldTot ?? "(nog niets)"}; de volgende run gaat verder`);
      datasetResults.push({ name: u.name, rows: u.rows, success: u.success, error: u.error });
    }
  }

  // ── Compute result ──

  const succeeded = datasetResults.filter((d) => d.success).length;
  const failed = datasetResults.filter((d) => !d.success).length;
  const totalRows = datasetResults.reduce((s, d) => s + d.rows, 0);

  // Een geweigerde vraag op een dataset met een eigen stand telt niet voor de status (VRAAGWEIGERING_BUITEN_STATUS);
  // datasets_failed en de foutsamenvatting noemen hem wel.
  const status: SyncStatus = runStatusUit(datasetResults);
  for (const d of datasetResults) {
    if (d.buitenStatus) logger.error(`[sync] ${clientId}: ${d.name} geweigerd door Google, run niet partial gemaakt: ${String(d.error).slice(0, 300)}`);
  }

  const finishedAt = new Date().toISOString();
  const errors = datasetResults.filter((d) => d.error).map((d) => `${d.name}: ${d.error}`);
  // Alles mislukt op een toegangsfout (bv. een 401 op elke getter met een catch): dan is het geen
  // gewone mislukking maar "opnieuw koppelen". Alleen bij failed: een partial run had toegang.
  const toegang = status === "failed" ? eersteToegangsfout(errors) : null;
  // Het dagquotum: bij failed een eigen status (QUOTUM_OP, niet vers en geen koppelingsfout); bij
  // partial blijft het partial (wat binnenkwam is binnen), maar de aanroeper hoort het wel.
  const quotum = toegang ? null : quotumVanRun(errors);

  // ── Update sync run ──

  if (runId) {
    await supabase.from("sync_runs").update({
      status,
      finished_at: finishedAt,
      datasets_attempted: datasetResults.length,
      datasets_succeeded: succeeded,
      datasets_failed: failed,
      total_rows_written: totalRows,
      dataset_results: datasetResults,
      error_summary: errors.length > 0 ? errors.join("; ") : null,
    }).eq("id", runId);
  }

  // ── Update client sync status ──

  const freshnessStatus = toegang ? TOEGANG_VERLOPEN : status === "success" ? "fresh" : status === "partial" ? "partial" : "stale";
  await supabase.from("client_sync_status").upsert({
    client_id: clientId,
    last_sync_at: finishedAt,
    last_sync_status: toegang ? TOEGANG_VERLOPEN : status === "failed" && quotum ? QUOTUM_OP : status,
    last_sync_run_id: runId,
    last_successful_sync_at: status === "success" ? finishedAt : undefined,
    datasets_available: succeeded,
    datasets_total: datasetResults.length,
    freshness_status: freshnessStatus,
    updated_at: finishedAt,
  }, { onConflict: "client_id" });

  // De projectie naar fact_core is hierboven als dataset meegelopen (zie "Projectie naar
  // fact_core"); hier staat hij niet meer los, zodat een mislukking in de run-status en de
  // foutsamenvatting terechtkomt in plaats van alleen in een logregel.

  // Zoekterm-niveau data ouder dan twee maanden opruimen (migratie 077). Verankerd op DEZE
  // klant se eigen laatste maand, niet op de kalenderdatum van vandaag -- dat onderscheid bleek
  // hard nodig: "twee maanden vanaf vandaag" had tijdens een sync-uitval de enige data die er nog
  // was ook weggegooid. Loopt na elke sync mee, dus geen aparte cron nodig zolang pg_cron uit
  // staat (masterplan besluit 1). Zelfde tolerantie als de projectie hierboven: een fout hier
  // laat de sync niet mislukken, want de rijen die niet opgeruimd worden zijn een kostenprobleem,
  // geen correctheidsprobleem.
  const { error: retentieFout } = await supabase.rpc("prune_zoekterm_historie", {
    p_client_id: clientId,
  });
  if (retentieFout) {
    console.error(`[sync] zoekterm-retentie mislukt voor ${clientId}: ${retentieFout.message}`);
  }

  return {
    runId, clientId, status,
    startedAt: now, finishedAt,
    datasetsAttempted: datasetResults.length,
    datasetsSucceeded: succeeded,
    datasetsFailed: failed,
    totalRowsWritten: totalRows,
    datasetResults,
    // Het venster van de maandvragen van deze run (kort op een gewone nacht, lib/sync/wekelijkse-laag.ts).
    dateRangeStart: maandStart,
    dateRangeEnd: endDate,
    errorSummary: errors.length > 0 ? errors.join("; ") : null,
    toegangsfout: toegang,
    quotum,
  };
}
