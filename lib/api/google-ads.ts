import { weigerLiveInTerugtest } from "@/lib/terugtest/actief";
import {
  mapRsaAssetApiRow, mapAdMetaApiRow, mapDisplayImageAssetApiRow, applyAdText, buildAdTextMap,
  type RsaAssetApiResult, type AdMetaApiResult, type DisplayImageAssetApiResult,
} from "./google-ads-rsa-transform";
import { recordFetchFailure } from "./fetch-failures";
import { googleAdsHttpFout, googleAdsStroomFout } from "./google-ads-fout";
import { logger } from "@/lib/logger";
import type { RuweRegioRij, GeoDoelLabel } from "@/lib/geo/region-rows";
import { exchangeRefreshToken } from "./google-oauth";
import { normaliseerValuta } from "@/lib/format/bedrag";
import { geldigMomentOfNull } from "@/lib/sync/lege-datum";
import {
  zoekwoordStandUitRij, doelgroeplijstUitRij, productStandUitRij, pmaxZoektermUitRij, eenRijPerProduct,
  type ZoekwoordStand, type DoelgroeplijstStand, type ProductStand, type PmaxZoektermRij,
} from "./google-ads-stand";
/**
 * Google Ads API client
 *
 * Uses the Google Ads REST API (v18) with OAuth2 authentication.
 * All calls go through our Next.js API routes to keep credentials server-side.
 *
 * Docs: https://developers.google.com/google-ads/api/rest/overview
 */

// ── Types ────────────────────────────────────────────────────────────────────

export interface GoogleAdsCredentials {
  /** Optioneel: door Google uitgefaseerd (september 2026). Alleen meegestuurd als hij gezet is. */
  developerToken?: string;
  clientId: string;
  clientSecret: string;
  refreshToken: string;
  managerCustomerId?: string;
  /**
   * De scopes die de bureaukoppeling toekende (agency_connections.scopes). Undefined = onbekend
   * (credentials uit de omgeving, alleen scripts). Merchant leest alleen live met de content-scope
   * (lib/api/merchant-products.ts); de Google Ads-koppeling vraagt alleen adwords.
   */
  scopes?: readonly string[];
}

export interface GoogleAdsCustomer {
  customerId: string;
  descriptiveName: string;
  /** ISO-code van het account; null als Google hem niet gaf. Nooit een geraden "EUR". */
  currencyCode: string | null;
  timeZone: string;
}

export interface GoogleAdsMetrics {
  date: string; // YYYY-MM-DD
  impressions: number;
  clicks: number;
  cost: number; // in account currency (micros converted)
  conversions: number;
  conversionsValue: number;
  ctr: number;
  avgCpc: number;
  costPerConversion: number;
  conversionRate: number;
  /**
   * customer.currency_code, alleen op de accountrijen per maand (getAccountMetricsByMonth): de sync
   * bewaart hem per klant (lib/tenancy/klant-valuta.ts). Zelfde vraag, geen extra aanroep.
   */
  currencyCode?: string | null;
  /**
   * De meetinstellingen van het account (pakket 1, migratie 135), alleen op de accountrijen per maand: attributen van
   * customer, dus op elke rij hetzelfde, uit dezelfde vraag (0 operaties). Null als de rij ze niet had.
   */
  accountInstellingen?: AccountInstellingen | null;
  /**
   * customer.time_zone (IANA, bv. "Europe/Amsterdam"), alleen op de accountrijen per maand en de gefilterde accountrijen:
   * een attribuut van customer, dus op elke rij hetzelfde, uit dezelfde vraag (0 operaties). De nachtsync per
   * accounttijdzone (lib/sync/nacht-tijdzone.ts) leest hem uit sync_runs (`laag.tijdzone` op de rij van de maandlaag).
   */
  tijdzone?: string | null;
}

/**
 * De meetinstellingen van een Google Ads-account (stand van nu, ATTRIBUTE van customer). Nagekeken in
 * https://developers.google.com/google-ads/api/fields/v23/customer (ook in v26). Bewust NIET
 * het veld voor enhanced conversions for leads van conversion_tracking_setting: dat verdwijnt in v26 (richtlijnen 2.1).
 */
export interface AccountInstellingen {
  /** customer.auto_tagging_enabled: zonder automatische tagging geen GCLID, en dan geen GA4-import en geen offline import. */
  autoTagging: boolean | null;
  /** conversion_tracking_setting.conversion_tracking_status: NOT_CONVERSION_TRACKED, CONVERSION_TRACKING_MANAGED_BY_SELF,
   *  CONVERSION_TRACKING_MANAGED_BY_THIS_MANAGER, CONVERSION_TRACKING_MANAGED_BY_ANOTHER_MANAGER. */
  conversieMeting: string | null;
  /** cross_account_conversion_tracking_id: gezet als een MCC de conversies van dit account meet. */
  conversieMetingViaMcc: boolean | null;
  /** accepted_customer_data_terms: de voorwaarden voor klantgegevens (o.a. enhanced conversions) geaccepteerd. */
  klantgegevensVoorwaarden: boolean | null;
  /** call_reporting_setting: gespreksrapportage en gespreksconversies aan, en de actie die gesprekken telt. */
  gespreksrapportage: boolean | null;
  gespreksconversies: boolean | null;
  gespreksconversieActie: string | null;
}

/** De velden van AccountInstellingen in een vraag FROM customer (alleen de maandvraag; 0 operaties). */
const ACCOUNT_INSTELLING_VELDEN = `customer.auto_tagging_enabled,
      customer.conversion_tracking_setting.conversion_tracking_status,
      customer.conversion_tracking_setting.cross_account_conversion_tracking_id,
      customer.conversion_tracking_setting.accepted_customer_data_terms,
      customer.call_reporting_setting.call_reporting_enabled,
      customer.call_reporting_setting.call_conversion_reporting_enabled,
      customer.call_reporting_setting.call_conversion_action,`;

/** AccountInstellingen uit een rij FROM customer, of null als de rij geen enkel veld ervan had. Puur. */
export function accountInstellingenUitRij(row: Record<string, unknown>): AccountInstellingen | null {
  const c = row.customer as Record<string, unknown> | undefined;
  if (!c) return null;
  const jaNee = (v: unknown): boolean | null => (v === undefined || v === null || v === "" ? null : String(v).toLowerCase() === "true");
  const tekst = (v: unknown): string | null => (v === undefined || v === null || v === "" ? null : String(v));
  const ct = (c.conversionTrackingSetting ?? c.conversion_tracking_setting) as Record<string, unknown> | undefined;
  const cr = (c.callReportingSetting ?? c.call_reporting_setting) as Record<string, unknown> | undefined;
  const uit: AccountInstellingen = {
    autoTagging: jaNee(c.autoTaggingEnabled ?? c.auto_tagging_enabled),
    conversieMeting: tekst(ct?.conversionTrackingStatus ?? ct?.conversion_tracking_status),
    conversieMetingViaMcc: ct ? !!tekst(ct.crossAccountConversionTrackingId ?? ct.cross_account_conversion_tracking_id) : null,
    klantgegevensVoorwaarden: jaNee(ct?.acceptedCustomerDataTerms ?? ct?.accepted_customer_data_terms),
    gespreksrapportage: jaNee(cr?.callReportingEnabled ?? cr?.call_reporting_enabled),
    gespreksconversies: jaNee(cr?.callConversionReportingEnabled ?? cr?.call_conversion_reporting_enabled),
    gespreksconversieActie: tekst(cr?.callConversionAction ?? cr?.call_conversion_action),
  };
  // REST laat een false-boolean weg: auto_tagging_enabled ontbreekt dan. Was er wel een ander veld van de instellingen,
  // dan is ontbrekend dus "uit" (proto3: een standaardwaarde wordt niet geserialiseerd).
  const gezien = ct !== undefined || cr !== undefined || uit.autoTagging !== null;
  if (!gezien) return null;
  return {
    ...uit,
    autoTagging: uit.autoTagging ?? false,
    klantgegevensVoorwaarden: ct ? (uit.klantgegevensVoorwaarden ?? false) : null,
    gespreksrapportage: cr ? (uit.gespreksrapportage ?? false) : uit.gespreksrapportage,
    gespreksconversies: cr ? (uit.gespreksconversies ?? false) : uit.gespreksconversies,
  };
}

/** De eerste rij met meetinstellingen (ze zijn op elke rij hetzelfde), of null. */
export function accountInstellingenUitRijen(rijen: readonly GoogleAdsMetrics[]): AccountInstellingen | null {
  return rijen.find((r) => r.accountInstellingen)?.accountInstellingen ?? null;
}

export interface GoogleAdsCampaignMetrics extends GoogleAdsMetrics {
  campaignId: string;
  campaignName: string;
  campaignStatus: string;
  /** advertising_channel_type (SEARCH, VIDEO, DEMAND_GEN, ...) — bepaalt welke lens past. */
  campaignType: string;
  /** Kosten per 1000 vertoningen. De awareness-maat: vergelijkbaar met Meta/LinkedIn. */
  avgCpm: number;
  /**
   * Video-metrics. Alleen betekenisvol bij VIDEO/Demand Gen-campagnes; bij Search zijn ze 0.
   * null zou hier misleiden (Google levert 0, niet "onbekend"), dus we bewaren 0 en laten de
   * UI op campagnetype beslissen of ze getoond worden.
   */
  videoViews: number;
  /** Kosten per view (TrueView). */
  avgCpv: number;
  /** Aandeel vertoningen dat tot een view leidde (0-1). */
  videoViewRate: number;
  /** Aandeel kijkers dat 25/50/75/100% van de video zag (0-1). Waar haken ze af. */
  videoQuartileP25: number;
  videoQuartileP50: number;
  videoQuartileP75: number;
  videoQuartileP100: number;
}

/**
 * Campagnetypes waarbij video-metrics betekenis hebben (anders is het ruis).
 *
 * Alleen voor het LEZEN van opgeslagen campaign_type: DISCOVERY staat erin voor rijen uit oudere syncs.
 * In een GAQL-filter hoort DISCOVERY niet: AdvertisingChannelType kent die waarde in v23 niet meer
 * (developers.google.com/google-ads/api/fields/v23/campaign#campaign.advertising_channel_type:
 * DEMAND_GEN DISPLAY HOTEL LOCAL LOCAL_SERVICES MULTI_CHANNEL PERFORMANCE_MAX SEARCH SHOPPING SMART
 * TRAVEL UNKNOWN UNSPECIFIED VIDEO), en Google weigert de hele query dan met queryError.BAD_ENUM_CONSTANT.
 * lib/api/__gaql_enums_test.ts houdt de filters tegen die lijst.
 */
export const VIDEO_CAMPAIGN_TYPES = ["VIDEO", "DEMAND_GEN", "DISCOVERY", "MULTI_CHANNEL"];

export function isVideoCampaignType(type: string | null | undefined): boolean {
  return VIDEO_CAMPAIGN_TYPES.includes((type ?? "").toUpperCase());
}

/** De video-velden die beide campagne-queries delen. */
const VIDEO_METRIC_FIELDS = `
      metrics.average_cpm,
      metrics.video_trueview_views,
      metrics.trueview_average_cpv,
      metrics.video_trueview_view_rate,
      metrics.video_quartile_p25_rate,
      metrics.video_quartile_p50_rate,
      metrics.video_quartile_p75_rate,
      metrics.video_quartile_p100_rate`;

/**
 * Leest de video/CPM-velden uit een Google Ads-metrics-object. Google geeft ze in camelCase of
 * snake_case afhankelijk van de transport-laag, en bedragen in micros — hier één keer genormaliseerd.
 * Quartile-rates komen als percentage (0-100) binnen en worden naar een fractie (0-1) gebracht,
 * zodat ze net als ctr/conversion_rate met een percent-formatter te tonen zijn.
 */
function readVideoMetrics(m: Record<string, number>) {
  // WAARSCHUWING (sloop-audit 1 sep 2026): de /100 hieronder is NOOIT tegen echte data
  // geverifieerd — de videokolommen staan in de hele database op 0 omdat er nog geen
  // VIDEO-sync heeft gedraaid. De Google Ads API documenteert deze rates als fractie (0-1),
  // niet als percentage; als dat klopt, deelt dit een fractie nóg eens door 100 en komt elke
  // kijkdiepte een factor 100 te laag binnen. Verifieer dit tegen de eerste echte videosync
  // vóórdat er op de kijkdiepte-analyse wordt gestuurd. Bewust NIET op de gok gerepareerd:
  // een omkering zonder echte data ruilt de ene onbewezen aanname voor de andere.
  const pct = (v: number | undefined) => (v ? v / 100 : 0);
  return {
    avgCpm: (m.averageCpm || m.average_cpm || 0) / 1_000_000,
    // Sinds API v22 heten ze video_trueview_views, trueview_average_cpv en video_trueview_view_rate;
    // de oude namen geeft v23 een UNRECOGNIZED_FIELD (8 december 2026, eerste echte sync).
    videoViews: m.videoTrueviewViews || m.video_trueview_views || 0,
    avgCpv: (m.trueviewAverageCpv || m.trueview_average_cpv || 0) / 1_000_000,
    videoViewRate: pct(m.videoTrueviewViewRate || m.video_trueview_view_rate),
    videoQuartileP25: pct(m.videoQuartileP25Rate || m.video_quartile_p25_rate),
    videoQuartileP50: pct(m.videoQuartileP50Rate || m.video_quartile_p50_rate),
    videoQuartileP75: pct(m.videoQuartileP75Rate || m.video_quartile_p75_rate),
    videoQuartileP100: pct(m.videoQuartileP100Rate || m.video_quartile_p100_rate),
  };
}

export interface CampaignImpressionShare {
  campaignId: string;
  campaignName: string;
  campaignType: string;
  impressions: number;
  clicks: number;
  cost: number;
  conversions: number;
  searchImpressionShare: number;       // 0-1 (percentage)
  searchBudgetLostIS: number;          // 0-1
  searchRankLostIS: number;            // 0-1
  /** Daily budget for the campaign (micros converted) */
  dailyBudget: number;
  /** How much of the daily budget is being used (spend/budget) */
  budgetUtilization: number;
}

export interface GoogleAdsConversionAction {
  id: string;
  name: string;
  category: string;
  status: "ENABLED" | "REMOVED" | "HIDDEN";
  type: string;
  primaryForGoal: boolean;
  // Blok C6/D1 (gouden standaard, migratie 127): de instellingen die de meetdiagnose leest. Optioneel, zodat
  // de oude lezers (Second Opinion, helpers, /api/google-ads) en hun nep-antwoorden ongewijzigd werken.
  // Velden nagekeken tegen developers.google.com/google-ads/api/fields/v23/conversion_action (9 december 2026):
  // allemaal selecteerbaar; de API kent GEEN veld voor de trackingstatus uit de interface ("verkeerd
  // ingesteld"): `status` gaat alleen over het bijtellen (ENABLED, REMOVED, HIDDEN).
  /** WEBSITE, GOOGLE_HOSTED, APP, CALL_FROM_ADS, STORE, YOUTUBE_HOSTED: waar de conversie vandaan komt. */
  origin?: string;
  /** ONE_PER_CLICK of MANY_PER_CLICK. */
  countingType?: string;
  /** "Whether this conversion action should be included in the "conversions" metric." */
  includeInConversionsMetric?: boolean;
  defaultValue?: number | null;
  /** True: altijd de standaardwaarde (vast), ook als de tag een waarde meestuurt. */
  alwaysUseDefaultValue?: boolean;
  attributionModel?: string | null;
  clickThroughLookbackWindowDays?: number | null;
  /** De GA4-gebeurtenis bij een GA4-import (google_analytics_4_settings.event_name). */
  ga4EventName?: string | null;
  /**
   * Pakket 1 (migratie 135): het laatste signaal van de actie, een metric zonder segment op conversion_action (0
   * operaties). metrics.conversion_last_received_request_date_time: wanneer de tag (of import) voor het laatst iets
   * stuurde. Null: nooit, of niet gegeven. De beste benadering van "geen recente conversies" uit de interface; de status
   * "verkeerd ingesteld" geeft de API niet. https://developers.google.com/google-ads/api/fields/v23/conversion_action
   * (Metrics, ook in v26). De datum van de laatste conversie vervalt (review pakket 1, punt 9): geen lezer.
   */
  laatsteVerzoekOp?: string | null;
}

// ── API Constants ────────────────────────────────────────────────────────────

// Bij ophogen: controleer of deze versie de developer-token-header weigert (Google kondigde dat aan
// voor "a future major version"). Zo ja: haal GOOGLE_ADS_DEVELOPER_TOKEN uit elke omgeving, of laat
// developerTokenHeader niets meer sturen. Zie docs/platformtoegang.md.
const API_VERSION = "v23";
const BASE_URL = `https://googleads.googleapis.com/${API_VERSION}`;

// ── OAuth2 Token Management ──────────────────────────────────────────────────
//
// Het refresh-token→access-token-blok zelf staat in lib/api/google-oauth.ts, gedeeld met GA4 en
// Search Console (zelfde Google-OAuth-client, andere scope) en gecached per bureau in plaats van
// in een kale module-variabele — zie de opmerking daar over waarom dat verschil ertoe doet.

export async function getAccessToken(credentials: GoogleAdsCredentials): Promise<string> {
  return exchangeRefreshToken(credentials.clientId, credentials.clientSecret, credentials.refreshToken);
}

/**
 * De developer-token-header, alleen als er een token is. Sinds september 2026 negeert Google hem
 * (het toegangsniveau hoort bij het Cloud-project van de OAuth-client) en kondigt aan hem later te
 * weigeren; zie docs/platformtoegang.md. Zonder token GEEN header: een lege string of de tekst
 * "undefined" is een ongeldige waarde, geen afwezige. Toets: lib/api/__google_ads_developer_token_test.ts.
 */
export function developerTokenHeader(credentials: Pick<GoogleAdsCredentials, "developerToken">): Record<string, string> {
  const token = credentials.developerToken?.trim();
  return token ? { "developer-token": token } : {};
}

// ── Campaign Metadata ───────────────────────────────────────────────────────

/**
 * Waar het doel van de biedstrategie vandaan komt (ads_campaign_metadata.bidding_target_bron, migratie 134):
 *   campagne            het doel staat op de campagne zelf (target_cpa, target_roas, of het optionele doel bij
 *                       Maximaliseren: maximize_conversions.target_cpa_micros, maximize_conversion_value.target_roas)
 *   portfolio           de campagne hangt aan een portfoliostrategie; het doel komt van die strategie
 *   portfolio_onbekend  portfolio, maar het doel kon niet gelezen worden (de portfoliovraag faalde of gaf hem niet)
 *   geen                gelezen, en er is geen doel (Maximaliseren zonder doel, of een strategie zonder doel)
 */
export type BiedDoelBron = "campagne" | "portfolio" | "portfolio_onbekend" | "geen";

export interface BiedDoel {
  /** CPA in de valuta van het account, of ROAS als factor (4 = 400%); null als er geen doel is of het onbekend is. */
  doel: number | null;
  soort: "cpa" | "roas" | null;
  bron: BiedDoelBron;
}

export interface CampaignMetadata {
  campaignId: string;
  campaignName: string;
  campaignType: string;
  biddingStrategy: string;
  /** Zie BiedDoel.doel. Tot 10 december 2026 was dit 0 bij 99% van de campagnen: verkeerd veld (zie getCampaignMetadata). */
  biddingStrategyTarget: number | null;
  biedDoelBron: BiedDoelBron;
  biedDoelSoort: "cpa" | "roas" | null;
  /** De resource van de portfoliostrategie (campaign.accessible_bidding_strategy), of null zonder portfolio. */
  portfolioStrategie: string | null;
  budgetAmount: number;
  budgetType: string;
  servingStatus: string;
  // ── Pakket 1, stap 3 van het sync-advies (10 december 2026): velden in deze vraag die we al stellen, 0 operaties.
  //    Kolommen: migratie 135 (GEDRAAID op 10 december 2026; zonder: de oude vorm, lib/sync/kolom-terugval.ts). Nagekeken in
  //    https://developers.google.com/google-ads/api/fields/v23/campaign en .../v23/campaign_budget (ook in v26). ──
  /** campaign.bidding_strategy_system_status: leerfase, beperking of verkeerde instelling van slim bieden (bv.
   *  LEARNING_BUDGET_CHANGE, LIMITED_BY_BUDGET, MISCONFIGURED_CONVERSION_TYPES); null als Google hem niet gaf. */
  biedSysteemStatus?: string | null;
  /** campaign.primary_status (ELIGIBLE, LIMITED, NOT_ELIGIBLE, LEARNING, PAUSED, ...) en de redenen erbij. */
  primaireStatus?: string | null;
  primaireStatusRedenen?: string[];
  /** campaign.experiment_type: BASE, EXPERIMENT of null. Een EXPERIMENT-campagne is een proefarm. */
  experimentType?: string | null;
  /** campaign.start_date_time / end_date_time ("yyyy-MM-dd HH:mm:ss" in de tijdzone van het account). */
  startDatumTijd?: string | null;
  eindDatumTijd?: string | null;
  /** campaign.geo_target_type_setting: PRESENCE of PRESENCE_OR_INTEREST (positief), PRESENCE (negatief). */
  geoPositief?: string | null;
  geoNegatief?: string | null;
  /** campaign_budget.explicitly_shared en .period (DAILY, CUSTOM_PERIOD). */
  budgetGedeeld?: boolean | null;
  budgetPeriode?: string | null;
  /** campaign_budget.recommended_budget_amount_micros (alleen met has_recommended_budget): het budget dat Google
   *  aanbeveelt. Een aanbeveling van Google, geen oordeel van ons. Null zonder aanbeveling. */
  aanbevolenBudget?: number | null;
  /** campaign.shopping_setting: prioriteit (0 laag, 1 midden, 2 hoog), Merchant Center-id, feedlabel; null buiten Shopping. */
  shoppingPrioriteit?: number | null;
  shoppingMerchantId?: string | null;
  shoppingFeedLabel?: string | null;
}

const numVeld = (v: unknown): number => {
  const n = typeof v === "string" ? Number(v) : typeof v === "number" ? v : NaN;
  return Number.isFinite(n) ? n : 0;
};
const subVeld = (o: Record<string, unknown> | undefined, camel: string, snake: string): Record<string, unknown> | undefined =>
  (o?.[camel] ?? o?.[snake]) as Record<string, unknown> | undefined;

/**
 * Het doel uit de biedvelden van een campagne of een (toegankelijke) portfoliostrategie: dezelfde veldnamen
 * onder campaign.* en accessible_bidding_strategy.*. Puur, getest in lib/sync/__sync_reparaties_test.ts.
 *
 * WAAROM. We lazen alleen campaign.target_cpa en campaign.target_roas. Sinds Google tCPA en tROAS als optioneel
 * doel onder Maximaliseren heeft gezet, staat het doel daar: maximize_conversions.target_cpa_micros en
 * maximize_conversion_value.target_roas (v23, Category ATTRIBUTE,
 * https://developers.google.com/google-ads/api/fields/v23/campaign). Op 9 december 2026 hadden 34 campagnes
 * Maximaliseren en 0 een doel in ads_campaign_metadata.
 */
export function biedDoelUitVelden(type: string, v: Record<string, unknown>): Omit<BiedDoel, "bron"> & { gevonden: boolean } {
  const t = type.toUpperCase();
  const cpaMicros = (o: Record<string, unknown> | undefined) => numVeld(o?.targetCpaMicros ?? o?.target_cpa_micros);
  const roas = (o: Record<string, unknown> | undefined) => numVeld(o?.targetRoas ?? o?.target_roas);
  let doel = 0;
  let soort: "cpa" | "roas" | null = null;
  if (t === "TARGET_CPA") { soort = "cpa"; doel = cpaMicros(subVeld(v, "targetCpa", "target_cpa")) / 1_000_000; }
  else if (t === "MAXIMIZE_CONVERSIONS") { soort = "cpa"; doel = cpaMicros(subVeld(v, "maximizeConversions", "maximize_conversions")) / 1_000_000; }
  else if (t === "TARGET_ROAS") { soort = "roas"; doel = roas(subVeld(v, "targetRoas", "target_roas")); }
  else if (t === "MAXIMIZE_CONVERSION_VALUE") { soort = "roas"; doel = roas(subVeld(v, "maximizeConversionValue", "maximize_conversion_value")); }
  return doel > 0 ? { doel, soort, gevonden: true } : { doel: null, soort, gevonden: false };
}

/** Eén rij van de metadatavraag naar CampaignMetadata. Puur. */
export function campagneMetadataUitRij(row: Record<string, unknown>): CampaignMetadata {
  const c = row.campaign as Record<string, unknown>;
  const cb = (row.campaignBudget || row.campaign_budget) as Record<string, unknown> | undefined;
  const type = String(c.biddingStrategyType || c.bidding_strategy_type || "UNKNOWN");
  const portfolio = String(c.accessibleBiddingStrategy || c.accessible_bidding_strategy || c.biddingStrategy || c.bidding_strategy || "") || null;
  const opCampagne = biedDoelUitVelden(type, c);
  const bron: BiedDoelBron = portfolio ? "portfolio_onbekend" : opCampagne.gevonden ? "campagne" : "geen";
  return {
    campaignId: String(c.id ?? ""),
    campaignName: String(c.name ?? ""),
    campaignType: String(c.advertisingChannelType || c.advertising_channel_type || "UNKNOWN"),
    biddingStrategy: type,
    // Zonder doel 0 (zoals de lezers het altijd lazen: "geen doel"); onbekend (portfolio nog niet gelezen) null.
    biddingStrategyTarget: portfolio ? null : (opCampagne.doel ?? 0),
    biedDoelBron: bron,
    biedDoelSoort: opCampagne.soort,
    portfolioStrategie: portfolio,
    budgetAmount: cb ? numVeld(cb.amountMicros ?? cb.amount_micros) / 1_000_000 : 0,
    budgetType: cb ? String(cb.type || "UNKNOWN") : "UNKNOWN",
    servingStatus: String(c.servingStatus || c.serving_status || "UNKNOWN"),
    ...campagneStandUitRij(c, cb),
  };
}

const tekstOfNull = (v: unknown): string | null => (v === null || v === undefined || v === "" ? null : String(v));

/**
 * De velden van pakket 1 uit één rij van getCampaignMetadata (REST: camelCase, int64 als tekst). Puur; getest in
 * lib/sync/__sync_pakket1_test.ts. Een veld dat Google niet gaf blijft null: "niet gegeven" is iets anders dan "nee".
 */
export function campagneStandUitRij(c: Record<string, unknown>, cb: Record<string, unknown> | undefined): Partial<CampaignMetadata> {
  const geo = subVeld(c, "geoTargetTypeSetting", "geo_target_type_setting");
  const shop = subVeld(c, "shoppingSetting", "shopping_setting");
  const redenen = c.primaryStatusReasons ?? c.primary_status_reasons;
  const heeftAanbeveling = String(cb?.hasRecommendedBudget ?? cb?.has_recommended_budget ?? "").toLowerCase() === "true";
  const aanbevolenMicros = cb?.recommendedBudgetAmountMicros ?? cb?.recommended_budget_amount_micros;
  const gedeeld = cb?.explicitlyShared ?? cb?.explicitly_shared;
  const prioriteit = shop?.campaignPriority ?? shop?.campaign_priority;
  return {
    biedSysteemStatus: tekstOfNull(c.biddingStrategySystemStatus ?? c.bidding_strategy_system_status),
    primaireStatus: tekstOfNull(c.primaryStatus ?? c.primary_status),
    primaireStatusRedenen: Array.isArray(redenen) ? redenen.map(String).filter(Boolean) : [],
    experimentType: tekstOfNull(c.experimentType ?? c.experiment_type),
    startDatumTijd: tekstOfNull(c.startDateTime ?? c.start_date_time),
    eindDatumTijd: tekstOfNull(c.endDateTime ?? c.end_date_time),
    geoPositief: tekstOfNull(geo?.positiveGeoTargetType ?? geo?.positive_geo_target_type),
    geoNegatief: tekstOfNull(geo?.negativeGeoTargetType ?? geo?.negative_geo_target_type),
    budgetGedeeld: gedeeld === undefined || gedeeld === null ? null : String(gedeeld).toLowerCase() === "true",
    budgetPeriode: tekstOfNull(cb?.period),
    aanbevolenBudget: heeftAanbeveling && aanbevolenMicros !== undefined && aanbevolenMicros !== null ? numVeld(aanbevolenMicros) / 1_000_000 : null,
    shoppingPrioriteit: prioriteit === undefined || prioriteit === null || prioriteit === "" ? null : numVeld(prioriteit),
    shoppingMerchantId: tekstOfNull(shop?.merchantId ?? shop?.merchant_id),
    shoppingFeedLabel: tekstOfNull(shop?.feedLabel ?? shop?.feed_label),
  };
}

/**
 * Fetch campaign metadata: type, bidding strategy (met het doel), budget, serving status.
 * Lightweight query — no metrics, no date segmentation.
 *
 * GEEN accessible_bidding_strategy.* IN DEZE VRAAG. Velden van een attributed resource werken als een
 * inner join: een campagne zonder portfolio valt dan uit het antwoord (Google Ads API Forum, "bidding_strategy
 * data is returned if you have Portfolio strategy associated with the campaign"). Hier staan daarom alleen de
 * resourcenamen (campaign.bidding_strategy, campaign.accessible_bidding_strategy, ATTRIBUTE van campaign); het
 * doel van een portfolio komt uit getPortfolioBieddoelen, alleen als er een portfoliocampagne is.
 * Velden nagekeken in https://developers.google.com/google-ads/api/fields/v23/campaign (ook in v26).
 *
 * PAKKET 1 (stap 3 van het sync-advies, 10 december 2026): biedstatus, primaire status met redenen, experiment,
 * looptijd, locatie-instelling (aanwezigheid of interesse), Shopping-instellingen en van het budget gedeeld, periode en
 * het aanbevolen budget. Allemaal ATTRIBUTE van campaign of campaign_budget (een attributed resource die elke
 * campagne heeft: geen inner join die rijen weglaat), nagekeken in
 * https://developers.google.com/google-ads/api/fields/v23/campaign en
 * https://developers.google.com/google-ads/api/fields/v23/campaign_budget (ook in v26). Kosten: 0 operaties (één
 * verzoek is één operatie, ongeacht het aantal velden of rijen).
 */
export async function getCampaignMetadata(
  credentials: GoogleAdsCredentials,
  customerId: string
): Promise<CampaignMetadata[]> {
  const rows = await queryGoogleAds(credentials, customerId, `
    SELECT
      campaign.id,
      campaign.name,
      campaign.advertising_channel_type,
      campaign.bidding_strategy_type,
      campaign.bidding_strategy,
      campaign.accessible_bidding_strategy,
      campaign.target_roas.target_roas,
      campaign.target_cpa.target_cpa_micros,
      campaign.maximize_conversions.target_cpa_micros,
      campaign.maximize_conversion_value.target_roas,
      campaign.serving_status,
      campaign.bidding_strategy_system_status,
      campaign.primary_status,
      campaign.primary_status_reasons,
      campaign.experiment_type,
      campaign.start_date_time,
      campaign.end_date_time,
      campaign.geo_target_type_setting.positive_geo_target_type,
      campaign.geo_target_type_setting.negative_geo_target_type,
      campaign.shopping_setting.campaign_priority,
      campaign.shopping_setting.merchant_id,
      campaign.shopping_setting.feed_label,
      campaign_budget.amount_micros,
      campaign_budget.type,
      campaign_budget.explicitly_shared,
      campaign_budget.period,
      campaign_budget.has_recommended_budget,
      campaign_budget.recommended_budget_amount_micros
    FROM campaign
    WHERE campaign.status = 'ENABLED'
  `);

  return rows.map(campagneMetadataUitRij);
}

/**
 * De doelen van de portfoliostrategieën die dit account mag zien (ook die van het MCC), per resourcenaam
 * (customers/{id}/accessibleBiddingStrategies/{id}, zoals campaign.accessible_bidding_strategy hem noemt).
 * EEN verzoek, alleen als er een campagne met portfolio is (lib/sync/orchestrator.ts): 0 operaties voor een
 * account zonder portfolio. Velden: https://developers.google.com/google-ads/api/fields/v23/accessible_bidding_strategy
 * (ook in v26). Niet bidding_strategy: die geeft geen strategieën van het MCC.
 */
export async function getPortfolioBieddoelen(
  credentials: GoogleAdsCredentials,
  customerId: string,
): Promise<Map<string, Omit<BiedDoel, "bron">>> {
  const rows = await queryGoogleAds(credentials, customerId, `
    SELECT
      accessible_bidding_strategy.resource_name,
      accessible_bidding_strategy.type,
      accessible_bidding_strategy.target_cpa.target_cpa_micros,
      accessible_bidding_strategy.target_roas.target_roas,
      accessible_bidding_strategy.maximize_conversions.target_cpa_micros,
      accessible_bidding_strategy.maximize_conversion_value.target_roas
    FROM accessible_bidding_strategy
  `);
  const uit = new Map<string, Omit<BiedDoel, "bron">>();
  for (const row of rows) {
    const s = (row.accessibleBiddingStrategy || row.accessible_bidding_strategy) as Record<string, unknown> | undefined;
    const naam = String(s?.resourceName ?? s?.resource_name ?? "");
    if (!s || !naam) continue;
    const { doel, soort } = biedDoelUitVelden(String(s.type ?? ""), s);
    uit.set(naam, { doel, soort });
  }
  return uit;
}

/**
 * De portfoliostap van de sync én van de live Second Opinion (review pakket 1, punt 8): ALLEEN als er een campagne met
 * een portfolio is, één verzoek (haal; standaard getPortfolioBieddoelen), en de doelen erop (pasPortfolioDoelenToe).
 * Zonder portfolio 0 verzoeken. Een fout laat niets falen: die campagnes blijven portfolio_onbekend (doel null), en
 * `bijFout` krijgt de melding. Getest in lib/sync/__sync_reparaties_test.ts.
 */
export async function metPortfolioDoelen(
  meta: readonly CampaignMetadata[],
  haal: () => Promise<ReadonlyMap<string, Omit<BiedDoel, "bron">>>,
  bijFout?: (melding: string) => void,
): Promise<CampaignMetadata[]> {
  if (!meta.some((m) => m.portfolioStrategie)) return [...meta];
  try {
    return pasPortfolioDoelenToe(meta, await haal());
  } catch (e) {
    bijFout?.(e instanceof Error ? e.message : String(e));
    return [...meta];
  }
}

/**
 * Legt de portfoliodoelen op de campagnes. Een portfoliocampagne zonder gelezen doel blijft
 * portfolio_onbekend (doel null); met een strategie zonder doel wordt het "geen" (doel 0). Puur.
 */
export function pasPortfolioDoelenToe(meta: readonly CampaignMetadata[], portfolios: ReadonlyMap<string, Omit<BiedDoel, "bron">> | null): CampaignMetadata[] {
  return meta.map((m) => {
    if (!m.portfolioStrategie || !portfolios) return m;
    const p = portfolios.get(m.portfolioStrategie);
    if (!p) return m;
    return p.doel != null && p.doel > 0
      ? { ...m, biddingStrategyTarget: p.doel, biedDoelSoort: p.soort, biedDoelBron: "portfolio" }
      : { ...m, biddingStrategyTarget: 0, biedDoelSoort: p.soort, biedDoelBron: "geen" };
  });
}

// ── GAQL Query Helper ────────────────────────────────────────────────────────

async function queryGoogleAds(
  credentials: GoogleAdsCredentials,
  customerId: string,
  query: string
): Promise<Record<string, unknown>[]> {
  const accessToken = await getAccessToken(credentials);
  const cleanCustomerId = customerId.replace(/-/g, "");

  weigerLiveInTerugtest("Google Ads API");
  const response = await fetch(
    `${BASE_URL}/customers/${cleanCustomerId}/googleAds:searchStream`,
    {
      method: "POST",
      headers: {
        "Authorization": `Bearer ${accessToken}`,
        ...developerTokenHeader(credentials),
        "Content-Type": "application/json",
        ...(credentials.managerCustomerId
          ? { "login-customer-id": credentials.managerCustomerId.replace(/-/g, "") }
          : {}),
      },
      body: JSON.stringify({ query }),
    }
  );

  if (!response.ok) {
    // De kern (status, errorCode, melding, veldpad, waarde) vooraan, de ruwe body erachter: zie
    // lib/api/google-ads-fout.ts. Zonder dat viel de opgeslagen melding af vóór errorCode.
    throw new Error(googleAdsHttpFout(response.status, await response.text()));
  }

  const data = await response.json();
  // searchStream returns array of result batches
  //
  // Een fout die optreedt NADAT de stroom begonnen is, komt niet als HTTP-fout maar als HTTP 200
  // met een laatste batch {"error": {...}}. Die batch werd stil overgeslagen, zodat een halve
  // stroom (of [{error}] = nul rijen) als volledig telde (kettingtest, G-c5). Nu gooien we, met de
  // code in de tekst zodat een 401 in de stroom als toegangsfout herkend wordt.
  const rows: Record<string, unknown>[] = [];
  for (const batch of data) {
    if (batch?.error) {
      const e = batch.error as { code?: number; status?: string; message?: string; details?: unknown };
      // De details mee: daarin staat de subcode (bijv. authenticationError CUSTOMER_NOT_FOUND), en
      // die bepaalt of het een toegangsfout is (lib/sync/toegangsfout.ts). googleAdsStroomFout zet
      // de errorCode, melding en het veldpad ook in de kern vooraan.
      throw new Error(googleAdsStroomFout(e));
    }
    if (batch.results) {
      rows.push(...batch.results);
    }
  }
  return rows;
}

// ── Public API Methods ───────────────────────────────────────────────────────

/**
 * List ALL client accounts under the MCC (manager account).
 * Uses customer_client resource to get every account, not just
 * the ones the authenticated user has direct access to.
 */
export async function listAccessibleCustomers(
  credentials: GoogleAdsCredentials
): Promise<GoogleAdsCustomer[]> {
  const managerCustomerId = credentials.managerCustomerId;

  // If we have an MCC, query all client accounts under it
  if (managerCustomerId) {
    const rows = await queryGoogleAds(credentials, managerCustomerId, `
      SELECT
        customer_client.id,
        customer_client.descriptive_name,
        customer_client.currency_code,
        customer_client.time_zone,
        customer_client.manager,
        customer_client.status
      FROM customer_client
      WHERE customer_client.status = 'ENABLED'
        AND customer_client.manager = false
    `);

    return rows.map((row) => {
      const cc = (row.customerClient || row.customer_client) as Record<string, string>;
      return {
        customerId: cc.id,
        descriptiveName: cc.descriptiveName || cc.descriptive_name || cc.id,
        currencyCode: normaliseerValuta(cc.currencyCode || cc.currency_code),
        timeZone: cc.timeZone || cc.time_zone || "Europe/Amsterdam",
      };
    });
  }

  // Fallback: no MCC, use listAccessibleCustomers endpoint
  const accessToken = await getAccessToken(credentials);
  weigerLiveInTerugtest("Google Ads API");
  const listResponse = await fetch(
    `${BASE_URL}/customers:listAccessibleCustomers`,
    {
      headers: {
        "Authorization": `Bearer ${accessToken}`,
        ...developerTokenHeader(credentials),
      },
    }
  );

  if (!listResponse.ok) {
    const error = await listResponse.text();
    throw new Error(`Failed to list customers: ${error}`);
  }

  const listData = await listResponse.json();
  const resourceNames: string[] = listData.resourceNames || [];

  const customers: GoogleAdsCustomer[] = [];
  for (const resourceName of resourceNames) {
    const customerId = resourceName.replace("customers/", "");
    try {
      const rows = await queryGoogleAds(credentials, customerId, `
        SELECT
          customer.id,
          customer.descriptive_name,
          customer.currency_code,
          customer.time_zone
        FROM customer
        LIMIT 1
      `);
      if (rows.length > 0) {
        const customer = rows[0].customer as Record<string, string>;
        customers.push({
          customerId: customer.id,
          descriptiveName: customer.descriptiveName || customer.descriptive_name || customerId,
          currencyCode: normaliseerValuta(customer.currencyCode || customer.currency_code),
          timeZone: customer.timeZone || customer.time_zone || "Europe/Amsterdam",
        });
      }
    } catch {
      // Skip customers we can't access
    }
  }

  return customers;
}

// ── De MCC- en accountkeuze van een bureau (lib/tenancy/google-accountkeuze.ts) ─────────────────
//
// Twee lijsten naast listAccessibleCustomers, die ongewijzigd blijft (hij voedt de knop "Verbinding
// testen" op het platformtoken). Het verschil: deze twee geven de manager-vlag, de status en het
// testaccount-kenmerk mee, en filteren NIET op status: de keuzelijst toont ook een gesloten account,
// zodat de gebruiker ziet waarom het er niet bij kan. TOEVOEGEN kan een gesloten account (CANCELED,
// CLOSED) niet: Google geeft op elke query naar zo'n account CUSTOMER_NOT_ENABLED, de historie is via
// de API dus niet op te halen, en de klant zou elke nacht falen (verwerkAccountKeuzes: "gesloten").

export type GoogleKlantStatus = "ENABLED" | "SUSPENDED" | "CANCELED" | "CLOSED" | "UNKNOWN";

export interface GoogleKlantKeuze {
  /** 10 cijfers, zonder streepjes. */
  customerId: string;
  /** descriptive_name, anders het id. */
  naam: string;
  valuta: string | null;
  tijdzone: string | null;
  status: GoogleKlantStatus;
  isManager: boolean;
  isTestaccount: boolean;
}

const BEKENDE_STATUS: readonly GoogleKlantStatus[] = ["ENABLED", "SUSPENDED", "CANCELED", "CLOSED"];

function keuzeUitRij(r: Record<string, unknown> | undefined, terugvalId: string): GoogleKlantKeuze | null {
  if (!r) return null;
  const tekst = (...v: unknown[]): string | null => {
    for (const x of v) if (typeof x === "string" && x.trim()) return x.trim();
    return null;
  };
  const id = String(r.id ?? terugvalId).replace(/\D/g, "");
  if (!id) return null;
  const status = tekst(r.status);
  const waar = (...v: unknown[]) => v.some((x) => x === true || x === "true");
  return {
    customerId: id,
    naam: tekst(r.descriptiveName, r.descriptive_name) ?? id,
    valuta: tekst(r.currencyCode, r.currency_code),
    tijdzone: tekst(r.timeZone, r.time_zone),
    status: status && (BEKENDE_STATUS as readonly string[]).includes(status) ? (status as GoogleKlantStatus) : "UNKNOWN",
    isManager: waar(r.manager),
    isTestaccount: waar(r.testAccount, r.test_account),
  };
}

/** Een klantquery faalde omdat het account gesloten is (Google: CUSTOMER_NOT_ENABLED). */
export function isGeslotenFout(e: unknown): boolean {
  return e instanceof Error && /CUSTOMER_NOT_ENABLED/.test(e.message);
}

/**
 * Eén klant waar deze login RECHTSTREEKS toegang toe heeft (FROM customer, zonder login-customer-id),
 * met de manager-vlag en de status; null als Google geen rij geeft. Gooit bij een fout van Google.
 */
export async function klantGegevens(credentials: GoogleAdsCredentials, customerId: string): Promise<GoogleKlantKeuze | null> {
  const id = customerId.replace(/\D/g, "");
  const rijen = await queryGoogleAds({ ...credentials, managerCustomerId: undefined }, id, `
    SELECT customer.id, customer.descriptive_name, customer.currency_code, customer.time_zone,
           customer.manager, customer.status, customer.test_account
    FROM customer
    LIMIT 1
  `);
  return keuzeUitRij(rijen[0]?.customer as Record<string, unknown> | undefined, id);
}

/**
 * De klanten waar deze Google-login RECHTSTREEKS toegang toe heeft, met de manager-vlag. Altijd
 * ZONDER login-customer-id: ook als de credentials een MCC dragen, want de vraag is juist welke
 * MCC's er zijn. Hoogstens `max` (100) klanten worden bekeken, `parallel` (5) tegelijk; wat erbuiten
 * valt, staat in `afgekapt`, en `alleIds` is de VOLLEDIGE lijst van Google (ook wat niet bekeken is),
 * zodat een id buiten de eerste 100 gericht opgevraagd kan worden (klantGegevens). `onbekeken` zijn
 * precies de ids NA de eerste `max`: niet bekeken. Dat is iets anders dan "in alleIds zonder bruikbare
 * uitkomst" (dat telt ook gesloten en overgeslagen klanten binnen de 100 mee). Een klant waarvan
 * de query faalt omdat hij gesloten is (CUSTOMER_NOT_ENABLED), telt in `gesloten`: dat is zeker geen
 * bruikbaar MCC of account. Elke andere fout telt in `overgeslagen` (de lijst is dan onvolledig).
 * Faalt de lijst zelf, dan gooit hij.
 */
export async function toegankelijkeKlanten(
  credentials: GoogleAdsCredentials,
  opties: { max?: number; parallel?: number } = {}
): Promise<{ klanten: GoogleKlantKeuze[]; afgekapt: boolean; overgeslagen: number; gesloten: number; alleIds: string[]; onbekeken: string[] }> {
  const max = opties.max ?? 100;
  const parallel = Math.max(1, opties.parallel ?? 5);
  const cred: GoogleAdsCredentials = { ...credentials, managerCustomerId: undefined };

  const accessToken = await getAccessToken(cred);
  weigerLiveInTerugtest("Google Ads API");
  const lijst = await fetch(`${BASE_URL}/customers:listAccessibleCustomers`, {
    headers: { "Authorization": `Bearer ${accessToken}`, ...developerTokenHeader(cred) },
  });
  if (!lijst.ok) {
    throw new Error(googleAdsHttpFout(lijst.status, await lijst.text()));
  }
  const data = (await lijst.json()) as { resourceNames?: unknown[] };
  const ids = [...new Set((data.resourceNames ?? []).map((n) => String(n).replace(/\D/g, "")).filter(Boolean))];
  const afgekapt = ids.length > max;
  const teBekijken = ids.slice(0, max);

  const uitkomst: (GoogleKlantKeuze | null)[] = new Array(teBekijken.length).fill(null);
  let overgeslagen = 0;
  let gesloten = 0;
  let volgende = 0;
  async function werker(): Promise<void> {
    while (volgende < teBekijken.length) {
      const i = volgende++;
      const id = teBekijken[i];
      try {
        const keuze = await klantGegevens(cred, id);
        if (keuze) uitkomst[i] = keuze;
        else overgeslagen++;
      } catch (e) {
        if (isGeslotenFout(e)) gesloten++;
        else overgeslagen++;
      }
    }
  }
  await Promise.all(Array.from({ length: Math.min(parallel, teBekijken.length) }, () => werker()));
  return { klanten: uitkomst.filter((k): k is GoogleKlantKeuze => k !== null), afgekapt, overgeslagen, gesloten, alleIds: ids, onbekeken: ids.slice(max) };
}

/**
 * De advertentieaccounts (manager = false) onder een MCC, alle niveaus en ALLE statussen (ook gesloten:
 * de lijst toont ze, toevoegen weigert ze), met dat
 * MCC als login-customer-id. Ontdubbeld op customerId (een account onder twee sub-MCC's komt twee
 * keer terug). Gooit bij een fout van Google.
 */
export async function accountsOnderManager(
  credentials: GoogleAdsCredentials,
  managerId: string
): Promise<GoogleKlantKeuze[]> {
  const mcc = managerId.replace(/\D/g, "");
  const rijen = await queryGoogleAds({ ...credentials, managerCustomerId: mcc }, mcc, `
    SELECT customer_client.id, customer_client.descriptive_name, customer_client.currency_code,
           customer_client.time_zone, customer_client.status, customer_client.manager,
           customer_client.test_account
    FROM customer_client
    WHERE customer_client.manager = false
  `);
  const gezien = new Map<string, GoogleKlantKeuze>();
  for (const rij of rijen) {
    const keuze = keuzeUitRij((rij.customerClient ?? rij.customer_client) as Record<string, unknown> | undefined, "");
    if (keuze && !keuze.isManager && !gezien.has(keuze.customerId)) gezien.set(keuze.customerId, keuze);
  }
  return [...gezien.values()];
}

// ── Automatisch toevoegen (lib/tenancy/google-automatisch.ts, 8 december 2026) ─────────────────
//
// Twee lezers naast de lijsten hierboven, die ongewijzigd blijven. Allebei alleen `customer_client`/
// `customer` en `segments.date`: geen nieuwe resource of segment (juridisch G12).

/**
 * Per manager: de submanagers (alle niveaus) en de advertentieaccounts eronder, alle statussen, met dat
 * MCC als login-customer-id. De manager zelf (id === managerId) valt weg. Voor het MCC-besluit na
 * koppelen (welke manager is de hoogste, welke heeft de meeste actieve accounts). Gooit bij een fout.
 */
export async function hierarchieOnderManager(
  credentials: GoogleAdsCredentials,
  managerId: string
): Promise<{ submanagers: string[]; klanten: GoogleKlantKeuze[] }> {
  const mcc = managerId.replace(/\D/g, "");
  const rijen = await queryGoogleAds({ ...credentials, managerCustomerId: mcc }, mcc, `
    SELECT customer_client.id, customer_client.descriptive_name, customer_client.currency_code,
           customer_client.time_zone, customer_client.status, customer_client.manager,
           customer_client.test_account
    FROM customer_client
  `);
  const submanagers = new Set<string>();
  const klanten = new Map<string, GoogleKlantKeuze>();
  for (const rij of rijen) {
    const keuze = keuzeUitRij((rij.customerClient ?? rij.customer_client) as Record<string, unknown> | undefined, "");
    if (!keuze || keuze.customerId === mcc) continue;
    if (keuze.isManager) submanagers.add(keuze.customerId);
    else if (!klanten.has(keuze.customerId)) klanten.set(keuze.customerId, keuze);
  }
  return { submanagers: [...submanagers], klanten: [...klanten.values()] };
}

const DATUM = /^\d{4}-\d{2}-\d{2}$/;

/**
 * De kosten (micros) van één account over [van, tot], beide YYYY-MM-DD, inclusief. Met
 * credentials.managerCustomerId als login-customer-id (zonder: rechtstreeks). Weigert een datum die geen
 * YYYY-MM-DD is VÓÓR enige aanroep (geen vrije tekst in de GAQL). Gooit bij een fout van Google.
 */
export async function kostenLaatsteDagen(
  credentials: GoogleAdsCredentials,
  customerId: string,
  venster: { van: string; tot: string }
): Promise<number> {
  if (!DATUM.test(venster.van) || !DATUM.test(venster.tot)) throw new Error("kostenLaatsteDagen: ongeldige datum");
  const id = customerId.replace(/\D/g, "");
  if (!/^\d{10}$/.test(id)) throw new Error("kostenLaatsteDagen: ongeldig klantnummer");
  const rijen = await queryGoogleAds(credentials, id, `
    SELECT metrics.cost_micros
    FROM customer
    WHERE segments.date BETWEEN '${venster.van}' AND '${venster.tot}'
  `);
  let som = 0;
  for (const rij of rijen) {
    const m = (rij.metrics ?? {}) as Record<string, unknown>;
    const n = Number(m.costMicros ?? m.cost_micros ?? 0);
    if (Number.isFinite(n) && n > 0) som += n;
  }
  return som;
}

/** Google weigert omdat de quota op is (RESOURCE_EXHAUSTED, of HTTP 429). Dan stopt de ontdekking. */
export function isQuotaFout(e: unknown): boolean {
  return e instanceof Error && (/RESOURCE_EXHAUSTED/.test(e.message) || /\(429\)/.test(e.message));
}

/** customer.time_zone van een rij uit een vraag FROM customer, of null. */
function tijdzoneVanRij(row: Record<string, unknown>): string | null {
  const c = row.customer as Record<string, unknown> | undefined;
  const tz = c?.timeZone ?? c?.time_zone;
  return typeof tz === "string" && tz.trim() ? tz.trim() : null;
}

/** De tijdzone van het account uit de accountrijen per maand (op elke rij hetzelfde), of null. */
export function tijdzoneUitRijen(rijen: readonly GoogleAdsMetrics[]): string | null {
  return rijen.find((r) => r.tijdzone)?.tijdzone ?? null;
}

/** customer.currency_code van een rij uit een vraag FROM customer, of null. */
function valutaVanRij(row: Record<string, unknown>): string | null {
  const c = row.customer as Record<string, unknown> | undefined;
  return normaliseerValuta(c?.currencyCode ?? c?.currency_code);
}

/**
 * Fetch account-level metrics by month for a date range.
 * If conversionActionIds is provided, only count those specific conversion actions.
 */
export async function getAccountMetricsByMonth(
  credentials: GoogleAdsCredentials,
  customerId: string,
  startDate: string, // YYYY-MM-DD
  endDate: string,
  conversionActionIds?: string[]
): Promise<GoogleAdsMetrics[]> {
  // If filtering by conversion actions, we need to segment by conversion_action
  // and aggregate ourselves
  if (conversionActionIds && conversionActionIds.length > 0) {
    return getFilteredMetricsByPeriod(credentials, customerId, startDate, endDate, conversionActionIds, "month");
  }

  // customer.currency_code mee in dezelfde vraag: een attribuut van de resource zelf, dus op elke
  // rij hetzelfde, en geen extra aanroep (zie lib/tenancy/klant-valuta.ts).
  // Pakket 1 (migratie 135): de meetinstellingen van het account in dezelfde vraag, 0 operaties. Nagekeken in
  // https://developers.google.com/google-ads/api/fields/v23/customer.
  const rows = await queryGoogleAds(credentials, customerId, `
    SELECT
      customer.currency_code,
      customer.time_zone,
      ${ACCOUNT_INSTELLING_VELDEN}
      segments.month,
      metrics.impressions,
      metrics.clicks,
      metrics.cost_micros,
      metrics.conversions,
      metrics.conversions_value,
      metrics.ctr,
      metrics.average_cpc,
      metrics.cost_per_conversion,
      metrics.conversions_from_interactions_rate
    FROM customer
    WHERE segments.date BETWEEN '${startDate}' AND '${endDate}'
  `);

  return rows.map((row) => {
    const m = row.metrics as Record<string, number>;
    const s = row.segments as Record<string, string>;
    return {
      currencyCode: valutaVanRij(row),
      tijdzone: tijdzoneVanRij(row),
      accountInstellingen: accountInstellingenUitRij(row),
      date: s.month,
      impressions: m.impressions || 0,
      clicks: m.clicks || 0,
      cost: (m.costMicros || m.cost_micros || 0) / 1_000_000,
      conversions: m.conversions || 0,
      conversionsValue: m.conversionsValue || m.conversions_value || 0,
      ctr: m.ctr || 0,
      avgCpc: (m.averageCpc || m.average_cpc || 0) / 1_000_000,
      costPerConversion: (m.costPerConversion || m.cost_per_conversion || 0) / 1_000_000,
      conversionRate: m.conversionsFromInteractionsRate || m.conversions_from_interactions_rate || 0,
    };
  });
}

/**
 * Fetch metrics filtered by specific conversion actions, aggregated by month or by week.
 * Uses conversion_action segmentation so we only count selected actions.
 * Impressions, clicks, and cost are NOT affected by conversion action filter
 * (they're the same regardless) — we get those from an unsegmented query.
 *
 * Ook per week: de weekrijen (beursstrook, weekverdeling) telden anders alle acties terwijl de
 * maand waar ze in liggen alleen de aangevinkte telde.
 */
async function getFilteredMetricsByPeriod(
  credentials: GoogleAdsCredentials,
  customerId: string,
  startDate: string,
  endDate: string,
  conversionActionIds: string[],
  segment: "month" | "week" | "date",
): Promise<GoogleAdsMetrics[]> {
  // Weken en dagen op datum, zoals de ongefilterde vragen: zie getAccountMetricsByWeek.
  const sortering = segment === "month" ? "" : `ORDER BY segments.${segment}`;
  // Get base metrics (impressions, clicks, cost) without conversion segmentation
  const baseRows = await queryGoogleAds(credentials, customerId, `
    SELECT
      customer.currency_code,
      customer.time_zone,
      ${segment === "month" ? ACCOUNT_INSTELLING_VELDEN : ""}
      segments.${segment},
      metrics.impressions,
      metrics.clicks,
      metrics.cost_micros,
      metrics.ctr,
      metrics.average_cpc
    FROM customer
    WHERE segments.date BETWEEN '${startDate}' AND '${endDate}'
    ${sortering}
  `);

  // Get conversion metrics segmented by conversion action
  const convRows = await queryGoogleAds(credentials, customerId, `
    SELECT
      segments.${segment},
      segments.conversion_action,
      metrics.conversions,
      metrics.conversions_value
    FROM customer
    WHERE segments.date BETWEEN '${startDate}' AND '${endDate}'
  `);

  // Filter and aggregate conversions by selected action IDs
  const convByMonth = new Map<string, { conversions: number; conversionsValue: number }>();
  for (const row of convRows) {
    const s = row.segments as Record<string, string>;
    const m = row.metrics as Record<string, number>;
    const actionResource = s.conversionAction || s.conversion_action || "";
    // Extract action ID from resource name like "customers/123/conversionActions/456"
    const actionId = actionResource.split("/").pop() || "";

    if (conversionActionIds.includes(actionId)) {
      const month = s[segment];
      const existing = convByMonth.get(month) || { conversions: 0, conversionsValue: 0 };
      existing.conversions += m.conversions || 0;
      existing.conversionsValue += m.conversionsValue || m.conversions_value || 0;
      convByMonth.set(month, existing);
    }
  }

  // Merge base metrics with filtered conversions
  return baseRows.map((row) => {
    const m = row.metrics as Record<string, number>;
    const s = row.segments as Record<string, string>;
    const month = s[segment];
    const conv = convByMonth.get(month) || { conversions: 0, conversionsValue: 0 };
    const clicks = m.clicks || 0;

    return {
      currencyCode: valutaVanRij(row),
      tijdzone: tijdzoneVanRij(row),
      accountInstellingen: segment === "month" ? accountInstellingenUitRij(row) : null,
      date: month,
      impressions: m.impressions || 0,
      clicks,
      cost: (m.costMicros || m.cost_micros || 0) / 1_000_000,
      conversions: conv.conversions,
      conversionsValue: conv.conversionsValue,
      ctr: m.ctr || 0,
      avgCpc: (m.averageCpc || m.average_cpc || 0) / 1_000_000,
      costPerConversion: conv.conversions > 0
        ? ((m.costMicros || m.cost_micros || 0) / 1_000_000) / conv.conversions
        : 0,
      conversionRate: clicks > 0 ? conv.conversions / clicks : 0,
    };
  });
}

/**
 * Fetch account-level metrics by week.
 * If conversionActionIds is provided, only count those specific conversion actions, like
 * getAccountMetricsByMonth: anders telden de weken meer dan de maand waar ze in liggen.
 */
export async function getAccountMetricsByWeek(
  credentials: GoogleAdsCredentials,
  customerId: string,
  startDate: string,
  endDate: string,
  conversionActionIds?: string[]
): Promise<GoogleAdsMetrics[]> {
  if (conversionActionIds && conversionActionIds.length > 0) {
    return getFilteredMetricsByPeriod(credentials, customerId, startDate, endDate, conversionActionIds, "week");
  }

  const rows = await queryGoogleAds(credentials, customerId, `
    SELECT
      segments.week,
      metrics.impressions,
      metrics.clicks,
      metrics.cost_micros,
      metrics.conversions,
      metrics.conversions_value,
      metrics.ctr,
      metrics.average_cpc,
      metrics.cost_per_conversion,
      metrics.conversions_from_interactions_rate
    FROM customer
    WHERE segments.date BETWEEN '${startDate}' AND '${endDate}'
    ORDER BY segments.week
  `);
  // ORDER BY: zonder sortering is de volgorde van de API niet gegarandeerd, en de omzetting
  // (googleAdsWeeklyToApiData) nummert de weken binnen een maand op positie. Die sorteert nu zelf
  // ook; dit houdt de rijen ook voor andere afnemers van deze functie op datum.

  return rows.map((row) => {
    const m = row.metrics as Record<string, number>;
    const s = row.segments as Record<string, string>;
    return {
      date: s.week,
      impressions: m.impressions || 0,
      clicks: m.clicks || 0,
      cost: (m.costMicros || m.cost_micros || 0) / 1_000_000,
      conversions: m.conversions || 0,
      conversionsValue: m.conversionsValue || m.conversions_value || 0,
      ctr: m.ctr || 0,
      avgCpc: (m.averageCpc || m.average_cpc || 0) / 1_000_000,
      costPerConversion: (m.costPerConversion || m.cost_per_conversion || 0) / 1_000_000,
      conversionRate: m.conversionsFromInteractionsRate || m.conversions_from_interactions_rate || 0,
    };
  });
}

// ── Per dag (migratie 111) ─────────────────────────────────────────────────
//
// Dezelfde vragen als per maand en per week, gesegmenteerd op segments.date: de platforms leveren
// per dag, en wij bewaren dat nu ook zo (lib/sync/google-dagen.ts). Met dezelfde conversieselectie
// als de maandvraag, anders telden de dagen meer dan de maand waar ze in liggen.
//
// Anders dan de maandvraag gooit deze bij een fout niet: een mislukte dagvraag hoort de maandsync
// niet mee te slepen. De fout wordt genoteerd (recordFetchFailure), zodat syncDataset de dagtabel
// als mislukt boekt in plaats van "geslaagd met nul rijen".

/** Accountcijfers per dag. */
export async function getAccountMetricsByDay(
  credentials: GoogleAdsCredentials,
  customerId: string,
  startDate: string,
  endDate: string,
  conversionActionIds?: string[]
): Promise<GoogleAdsMetrics[]> {
  try {
    if (conversionActionIds && conversionActionIds.length > 0) {
      return await getFilteredMetricsByPeriod(credentials, customerId, startDate, endDate, conversionActionIds, "date");
    }
    const rows = await queryGoogleAds(credentials, customerId, `
      SELECT
        segments.date,
        metrics.impressions,
        metrics.clicks,
        metrics.cost_micros,
        metrics.conversions,
        metrics.conversions_value
      FROM customer
      WHERE segments.date BETWEEN '${startDate}' AND '${endDate}'
      ORDER BY segments.date
    `);
    return rows.map((row) => {
      const m = row.metrics as Record<string, number>;
      const s = row.segments as Record<string, string>;
      const impressions = Number(m.impressions || 0);
      const clicks = Number(m.clicks || 0);
      const cost = Number(m.costMicros || m.cost_micros || 0) / 1_000_000;
      const conversions = Number(m.conversions || 0);
      return {
        date: s.date, impressions, clicks, cost, conversions,
        conversionsValue: Number(m.conversionsValue || m.conversions_value || 0),
        ctr: impressions > 0 ? clicks / impressions : 0,
        avgCpc: clicks > 0 ? cost / clicks : 0,
        costPerConversion: conversions > 0 ? cost / conversions : 0,
        conversionRate: clicks > 0 ? conversions / clicks : 0,
      };
    });
  } catch (e) { recordFetchFailure("getAccountMetricsByDay", e); return []; }
}

export interface GoogleAdsCampagneDag {
  date: string;
  campaignId: string;
  campaignName: string;
  campaignType: string;
  impressions: number;
  clicks: number;
  cost: number;
  conversions: number;
  conversionsValue: number;
}

/** Campagnecijfers per dag, met dezelfde conversieselectie als getCampaignMetricsByMonth. */
export async function getCampaignMetricsByDay(
  credentials: GoogleAdsCredentials,
  customerId: string,
  startDate: string,
  endDate: string,
  conversionActionIds?: string[]
): Promise<GoogleAdsCampagneDag[]> {
  try {
    const gefilterd = !!conversionActionIds && conversionActionIds.length > 0;
    const base = await queryGoogleAds(credentials, customerId, `
      SELECT
        campaign.id,
        campaign.name,
        campaign.advertising_channel_type,
        segments.date,
        metrics.impressions,
        metrics.clicks,
        metrics.cost_micros${gefilterd ? "" : `,
        metrics.conversions,
        metrics.conversions_value`}
      FROM campaign
      WHERE segments.date BETWEEN '${startDate}' AND '${endDate}'
    `);
    // Met een selectie: de conversies per actie apart, en alleen de gekozen acties opgeteld.
    const conv = new Map<string, { conversions: number; conversionsValue: number }>();
    if (gefilterd) {
      const rows = await queryGoogleAds(credentials, customerId, `
        SELECT
          campaign.id,
          segments.date,
          segments.conversion_action,
          metrics.conversions,
          metrics.conversions_value
        FROM campaign
        WHERE segments.date BETWEEN '${startDate}' AND '${endDate}'
      `);
      for (const row of rows) {
        const s = row.segments as Record<string, string>;
        const m = row.metrics as Record<string, number>;
        const c = row.campaign as Record<string, string>;
        const actie = String(s.conversionAction || s.conversion_action || "").split("/").pop() || "";
        if (!conversionActionIds!.includes(actie)) continue;
        const sleutel = `${c.id}::${s.date}`;
        const a = conv.get(sleutel) ?? { conversions: 0, conversionsValue: 0 };
        a.conversions += Number(m.conversions || 0);
        a.conversionsValue += Number(m.conversionsValue || m.conversions_value || 0);
        conv.set(sleutel, a);
      }
    }
    return base.map((row) => {
      const m = row.metrics as Record<string, number>;
      const s = row.segments as Record<string, string>;
      const c = row.campaign as Record<string, string>;
      const gekozen = conv.get(`${c.id}::${s.date}`) ?? { conversions: 0, conversionsValue: 0 };
      return {
        date: s.date,
        campaignId: String(c.id ?? ""),
        campaignName: c.name ?? "",
        campaignType: (c.advertisingChannelType || c.advertising_channel_type || "UNKNOWN") as string,
        impressions: Number(m.impressions || 0),
        clicks: Number(m.clicks || 0),
        cost: Number(m.costMicros || m.cost_micros || 0) / 1_000_000,
        conversions: gefilterd ? gekozen.conversions : Number(m.conversions || 0),
        conversionsValue: gefilterd ? gekozen.conversionsValue : Number(m.conversionsValue || m.conversions_value || 0),
      };
    });
  } catch (e) { recordFetchFailure("getCampaignMetricsByDay", e); return []; }
}

/**
 * Fetch campaign-level metrics by month
 */
export async function getCampaignMetricsByMonth(
  credentials: GoogleAdsCredentials,
  customerId: string,
  startDate: string,
  endDate: string,
  conversionActionIds?: string[]
): Promise<GoogleAdsCampaignMetrics[]> {
  // If filtering by conversion actions, split into base + conversion queries
  if (conversionActionIds && conversionActionIds.length > 0) {
    return getFilteredCampaignMetricsByMonth(credentials, customerId, startDate, endDate, conversionActionIds);
  }

  const rows = await queryGoogleAds(credentials, customerId, `
    SELECT
      campaign.id,
      campaign.name,
      campaign.status,
      campaign.advertising_channel_type,
      segments.month,
      metrics.impressions,
      metrics.clicks,
      metrics.cost_micros,
      metrics.conversions,
      metrics.conversions_value,
      metrics.ctr,
      metrics.average_cpc,
      metrics.cost_per_conversion,
      metrics.conversions_from_interactions_rate,${VIDEO_METRIC_FIELDS}
    FROM campaign
    WHERE segments.date BETWEEN '${startDate}' AND '${endDate}'
    ORDER BY metrics.cost_micros DESC
  `);

  return rows.map((row) => {
    const m = row.metrics as Record<string, number>;
    const s = row.segments as Record<string, string>;
    const c = row.campaign as Record<string, string>;
    return {
      campaignId: c.id,
      campaignName: c.name,
      campaignStatus: c.status,
      campaignType: (c.advertisingChannelType || c.advertising_channel_type || "UNKNOWN") as string,
      date: s.month,
      impressions: m.impressions || 0,
      clicks: m.clicks || 0,
      cost: (m.costMicros || m.cost_micros || 0) / 1_000_000,
      conversions: m.conversions || 0,
      conversionsValue: m.conversionsValue || m.conversions_value || 0,
      ctr: m.ctr || 0,
      avgCpc: (m.averageCpc || m.average_cpc || 0) / 1_000_000,
      costPerConversion: (m.costPerConversion || m.cost_per_conversion || 0) / 1_000_000,
      conversionRate: m.conversionsFromInteractionsRate || m.conversions_from_interactions_rate || 0,
      ...readVideoMetrics(m),
    };
  });
}

/**
 * Campaign metrics filtered by specific conversion actions, aggregated by month.
 * Base metrics (impressions, clicks, cost) are unaffected by conversion filter.
 */
async function getFilteredCampaignMetricsByMonth(
  credentials: GoogleAdsCredentials,
  customerId: string,
  startDate: string,
  endDate: string,
  conversionActionIds: string[]
): Promise<GoogleAdsCampaignMetrics[]> {
  // Base metrics per campaign per month (no conversion segmentation)
  const baseRows = await queryGoogleAds(credentials, customerId, `
    SELECT
      campaign.id,
      campaign.name,
      campaign.status,
      campaign.advertising_channel_type,
      segments.month,
      metrics.impressions,
      metrics.clicks,
      metrics.cost_micros,
      metrics.ctr,
      metrics.average_cpc,${VIDEO_METRIC_FIELDS}
    FROM campaign
    WHERE segments.date BETWEEN '${startDate}' AND '${endDate}'
    ORDER BY metrics.cost_micros DESC
  `);

  // Conversion metrics segmented by conversion action per campaign
  const convRows = await queryGoogleAds(credentials, customerId, `
    SELECT
      campaign.id,
      segments.month,
      segments.conversion_action,
      metrics.conversions,
      metrics.conversions_value
    FROM campaign
    WHERE segments.date BETWEEN '${startDate}' AND '${endDate}'
  `);

  // Filter and aggregate conversions by selected action IDs, keyed by campaign+month
  const convMap = new Map<string, { conversions: number; conversionsValue: number }>();
  for (const row of convRows) {
    const s = row.segments as Record<string, string>;
    const m = row.metrics as Record<string, number>;
    const c = row.campaign as Record<string, string>;
    const actionResource = s.conversionAction || s.conversion_action || "";
    const actionId = actionResource.split("/").pop() || "";

    if (conversionActionIds.includes(actionId)) {
      const key = `${c.id}::${s.month}`;
      const existing = convMap.get(key) || { conversions: 0, conversionsValue: 0 };
      existing.conversions += m.conversions || 0;
      existing.conversionsValue += m.conversionsValue || m.conversions_value || 0;
      convMap.set(key, existing);
    }
  }

  // Merge base metrics with filtered conversions
  return baseRows.map((row) => {
    const m = row.metrics as Record<string, number>;
    const s = row.segments as Record<string, string>;
    const c = row.campaign as Record<string, string>;
    const key = `${c.id}::${s.month}`;
    const conv = convMap.get(key) || { conversions: 0, conversionsValue: 0 };
    const clicks = m.clicks || 0;
    const cost = (m.costMicros || m.cost_micros || 0) / 1_000_000;

    return {
      campaignId: c.id,
      campaignName: c.name,
      campaignStatus: c.status,
      campaignType: (c.advertisingChannelType || c.advertising_channel_type || "UNKNOWN") as string,
      date: s.month,
      impressions: m.impressions || 0,
      clicks,
      cost,
      conversions: conv.conversions,
      conversionsValue: conv.conversionsValue,
      ctr: m.ctr || 0,
      avgCpc: (m.averageCpc || m.average_cpc || 0) / 1_000_000,
      costPerConversion: conv.conversions > 0 ? cost / conv.conversions : 0,
      conversionRate: clicks > 0 ? conv.conversions / clicks : 0,
      ...readVideoMetrics(m),
    };
  });
}

/**
 * Fetch campaign-level impression share and budget data.
 * This is the key data for budget expansion analysis.
 * Uses last 30 days for a recent snapshot.
 */
export async function getCampaignImpressionShare(
  credentials: GoogleAdsCredentials,
  customerId: string,
  startDate: string,
  endDate: string
): Promise<CampaignImpressionShare[]> {
  const rows = await queryGoogleAds(credentials, customerId, `
    SELECT
      campaign.id,
      campaign.name,
      campaign.advertising_channel_type,
      campaign_budget.amount_micros,
      metrics.impressions,
      metrics.clicks,
      metrics.cost_micros,
      metrics.conversions,
      metrics.search_impression_share,
      metrics.search_budget_lost_impression_share,
      metrics.search_rank_lost_impression_share
    FROM campaign
    WHERE segments.date BETWEEN '${startDate}' AND '${endDate}'
      AND campaign.status = 'ENABLED'
    ORDER BY metrics.cost_micros DESC
  `);

  return rows.map((row) => {
    const m = row.metrics as Record<string, number>;
    const c = row.campaign as Record<string, string>;
    const cb = (row.campaignBudget || row.campaign_budget) as Record<string, number> | undefined;

    const cost = (m.costMicros || m.cost_micros || 0) / 1_000_000;
    const dailyBudget = cb
      ? (cb.amountMicros || cb.amount_micros || 0) / 1_000_000
      : 0;

    // Parse impression share values (Google returns as fraction 0-1 or sometimes as string "0.xx")
    const parseIS = (v: number | string | undefined): number => {
      if (v === undefined || v === null) return 0;
      const n = typeof v === "string" ? parseFloat(v) : v;
      return isNaN(n) ? 0 : n;
    };

    // Calculate budget utilization over the date range
    const startD = new Date(startDate);
    const endD = new Date(endDate);
    const days = Math.max(1, (endD.getTime() - startD.getTime()) / (1000 * 60 * 60 * 24));
    const totalBudget = dailyBudget * days;
    const budgetUtilization = totalBudget > 0 ? cost / totalBudget : 0;

    return {
      campaignId: c.id,
      campaignName: c.name,
      campaignType: c.advertisingChannelType || c.advertising_channel_type || "UNKNOWN",
      impressions: m.impressions || 0,
      clicks: m.clicks || 0,
      cost,
      conversions: m.conversions || 0,
      searchImpressionShare: parseIS(m.searchImpressionShare || m.search_impression_share),
      searchBudgetLostIS: parseIS(m.searchBudgetLostImpressionShare || m.search_budget_lost_impression_share),
      searchRankLostIS: parseIS(m.searchRankLostImpressionShare || m.search_rank_lost_impression_share),
      dailyBudget,
      budgetUtilization,
    };
  });
}

/**
 * Fetch all conversion actions for an account
 */
export async function getConversionActions(
  credentials: GoogleAdsCredentials,
  customerId: string
): Promise<GoogleAdsConversionAction[]> {
  const rows = await queryGoogleAds(credentials, customerId, `
    SELECT
      conversion_action.id,
      conversion_action.name,
      conversion_action.category,
      conversion_action.status,
      conversion_action.type,
      conversion_action.primary_for_goal,
      conversion_action.origin,
      conversion_action.counting_type,
      conversion_action.include_in_conversions_metric,
      conversion_action.value_settings.default_value,
      conversion_action.value_settings.always_use_default_value,
      conversion_action.attribution_model_settings.attribution_model,
      conversion_action.click_through_lookback_window_days,
      conversion_action.google_analytics_4_settings.event_name,
      metrics.conversion_last_received_request_date_time
    FROM conversion_action
    ORDER BY conversion_action.name
  `);

  return rows.map((row) => conversieactieUitRij(row));
}

const waar = (v: unknown): boolean => String(v).toLowerCase() === "true";
const getalOfNull = (v: unknown): number | null => (v === null || v === undefined || v === "" || !Number.isFinite(Number(v)) ? null : Number(v));

/** Eén rij van FROM conversion_action (REST: camelCase; int64 als tekst) naar GoogleAdsConversionAction. */
export function conversieactieUitRij(row: Record<string, unknown>): GoogleAdsConversionAction {
  const a = (row.conversionAction || row.conversion_action || {}) as Record<string, unknown>;
  const waarde = (a.valueSettings || a.value_settings || {}) as Record<string, unknown>;
  const attributie = (a.attributionModelSettings || a.attribution_model_settings || {}) as Record<string, unknown>;
  const ga4 = (a.googleAnalytics4Settings || a.google_analytics_4_settings || {}) as Record<string, unknown>;
  const m = (row.metrics || {}) as Record<string, unknown>;
  const tekst = (v: unknown): string | null => (v === null || v === undefined || v === "" ? null : String(v));
  return {
    id: String(a.id ?? ""),
    name: String(a.name ?? ""),
    category: String(a.category ?? ""),
    status: String(a.status ?? "") as "ENABLED" | "REMOVED" | "HIDDEN",
    type: String(a.type ?? ""),
    primaryForGoal: waar(a.primaryForGoal ?? a.primary_for_goal),
    origin: tekst(a.origin) ?? undefined,
    countingType: tekst(a.countingType ?? a.counting_type) ?? undefined,
    includeInConversionsMetric: waar(a.includeInConversionsMetric ?? a.include_in_conversions_metric),
    defaultValue: getalOfNull(waarde.defaultValue ?? waarde.default_value),
    alwaysUseDefaultValue: waar(waarde.alwaysUseDefaultValue ?? waarde.always_use_default_value),
    attributionModel: tekst(attributie.attributionModel ?? attributie.attribution_model),
    clickThroughLookbackWindowDays: getalOfNull(a.clickThroughLookbackWindowDays ?? a.click_through_lookback_window_days),
    ga4EventName: tekst(ga4.eventName ?? ga4.event_name),
    // Zonder signaal geeft Google het begin van de Unix-tijd (1969-12-31 in de tijdzone van het account): onbekend.
    laatsteVerzoekOp: geldigMomentOfNull(m.conversionLastReceivedRequestDateTime ?? m.conversion_last_received_request_date_time),
  };
}

export interface ConversieactieMaandRij {
  /** "2026-11-01" (segments.month). */
  maand: string;
  campaignId: string;
  campaignName: string;
  /** Het id uit de resourcenaam customers/{klant}/conversionActions/{id}. */
  conversieactieId: string;
  conversieactieNaam: string;
  conversies: number;
  waarde: number;
  alleConversies: number;
  alleWaarde: number;
}

/** "customers/123/conversionActions/456" wordt "456"; iets anders blijft zoals het is. */
export function conversieactieIdUitResource(resource: string): string {
  const m = /conversionActions\/(\d+)\s*$/.exec(resource);
  return m ? m[1] : resource;
}

/**
 * De conversies per conversieactie per campagne per maand (blok C6/D1, migratie 127). Met
 * segments.conversion_action zijn alleen de conversiemetrieken te selecteren (geen kosten of klikken;
 * developers.google.com/google-ads/api/fields/v23/segments, "Selectable with", gelezen 9 december 2026):
 * conversions en conversions_value tellen alleen de acties die in de kolom Conversies meetellen, all_* alle.
 * Een rij zonder enige conversie valt weg. Gooit bij een fout: de sync (lib/sync/conversieacties.ts) vangt
 * hem en meldt de dataset als mislukt. Eén operatie per aanroep.
 */
export async function getConversieactiesPerMaand(
  credentials: GoogleAdsCredentials,
  customerId: string,
  startDate: string,
  endDate: string,
): Promise<ConversieactieMaandRij[]> {
  const rows = await queryGoogleAds(credentials, customerId, `
    SELECT
      campaign.id,
      campaign.name,
      segments.conversion_action,
      segments.conversion_action_name,
      segments.month,
      metrics.conversions,
      metrics.conversions_value,
      metrics.all_conversions,
      metrics.all_conversions_value
    FROM campaign
    WHERE segments.date BETWEEN '${startDate}' AND '${endDate}'
  `);
  const uit: ConversieactieMaandRij[] = [];
  for (const row of rows) {
    const c = (row.campaign || {}) as Record<string, unknown>;
    const s = (row.segments || {}) as Record<string, unknown>;
    const m = (row.metrics || {}) as Record<string, unknown>;
    const getal = (v: unknown) => getalOfNull(v) ?? 0;
    const r: ConversieactieMaandRij = {
      maand: String(s.month ?? ""),
      campaignId: String(c.id ?? ""),
      campaignName: String(c.name ?? ""),
      conversieactieId: conversieactieIdUitResource(String(s.conversionAction ?? s.conversion_action ?? "")),
      conversieactieNaam: String(s.conversionActionName ?? s.conversion_action_name ?? ""),
      conversies: getal(m.conversions),
      waarde: getal(m.conversionsValue ?? m.conversions_value),
      alleConversies: getal(m.allConversions ?? m.all_conversions),
      alleWaarde: getal(m.allConversionsValue ?? m.all_conversions_value),
    };
    if (!r.maand || !r.conversieactieId) continue;
    if (r.conversies === 0 && r.waarde === 0 && r.alleConversies === 0 && r.alleWaarde === 0) continue;
    uit.push(r);
  }
  return uit;
}

// ── Account Structure Intelligence ──────────────────────────────────────

export interface AccountStructure {
  campaigns: CampaignStructure[];
  detectedStrategy: string[];
}

export interface CampaignStructure {
  id: string;
  name: string;
  type: string;
  biddingStrategy: string;
  purpose: string;
  bucketLabel: string | null;
  adGroupCount: number;
  assetGroupCount: number;
  hasFeed: boolean;
  productGroupCount: number;
  cost30d: number;
  conversions30d: number;
  impressions30d: number;
  /** De conversiewaarde over dezelfde 30 dagen (alleen de databaseroute vult hem; het omzetbeeld van E-commerce). */
  value30d?: number;
}

/**
 * Fetch full account structure with campaign details, ad group counts,
 * asset groups (PMax), bidding strategies, and naming analysis.
 */
export async function getAccountStructure(
  credentials: GoogleAdsCredentials,
  customerId: string
): Promise<AccountStructure> {
  const campaignRows = await queryGoogleAds(credentials, customerId, `
    SELECT
      campaign.id,
      campaign.name,
      campaign.advertising_channel_type,
      campaign.bidding_strategy_type,
      metrics.cost_micros,
      metrics.conversions,
      metrics.impressions
    FROM campaign
    WHERE campaign.status = 'ENABLED'
      AND segments.date DURING LAST_30_DAYS
    ORDER BY metrics.cost_micros DESC
  `);

  const adGroupRows = await queryGoogleAds(credentials, customerId, `
    SELECT campaign.id, ad_group.id
    FROM ad_group
    WHERE campaign.status = 'ENABLED' AND ad_group.status = 'ENABLED'
  `);

  let assetGroupRows: Record<string, unknown>[] = [];
  try {
    assetGroupRows = await queryGoogleAds(credentials, customerId, `
      SELECT campaign.id, asset_group.id
      FROM asset_group
      WHERE campaign.status = 'ENABLED' AND asset_group.status = 'ENABLED'
    `);
  } catch { /* no PMax campaigns */ }

  let productGroupRows: Record<string, unknown>[] = [];
  try {
    productGroupRows = await queryGoogleAds(credentials, customerId, `
      SELECT campaign.id, asset_group_listing_group_filter.id
      FROM asset_group_listing_group_filter
      WHERE campaign.status = 'ENABLED'
    `);
  } catch { /* no Shopping/PMax with feed */ }

  // Count per campaign
  const count = (rows: Record<string, unknown>[]) => {
    const m = new Map<string, number>();
    for (const row of rows) {
      const id = (row.campaign as Record<string, string>).id;
      m.set(id, (m.get(id) ?? 0) + 1);
    }
    return m;
  };

  const adGroupCounts = count(adGroupRows);
  const assetGroupCounts = count(assetGroupRows);
  const productGroupCounts = count(productGroupRows);

  const campaigns: CampaignStructure[] = campaignRows.map((row) => {
    const c = row.campaign as Record<string, string>;
    const m = row.metrics as Record<string, number>;
    const id = c.id;
    const name = c.name || "";
    const type = c.advertisingChannelType || c.advertising_channel_type || "UNKNOWN";
    const isPmax = type === "PERFORMANCE_MAX";

    return {
      id,
      name,
      type,
      biddingStrategy: c.biddingStrategyType || c.bidding_strategy_type || "UNKNOWN",
      purpose: detectPurposeFromApi(name, type),
      bucketLabel: detectBucketLabel(name),
      adGroupCount: adGroupCounts.get(id) ?? 0,
      assetGroupCount: assetGroupCounts.get(id) ?? 0,
      hasFeed: isPmax && (productGroupCounts.get(id) ?? 0) > 0,
      productGroupCount: productGroupCounts.get(id) ?? 0,
      cost30d: (m.costMicros || m.cost_micros || 0) / 1_000_000,
      conversions30d: m.conversions || 0,
      impressions30d: m.impressions || 0,
    };
  });

  return { campaigns, detectedStrategy: detectAccountStrategy(campaigns) };
}

export function detectPurposeFromApi(name: string, type: string): string {
  const lower = name.toLowerCase();
  // "Non-Brand" / "Nonbrand" / "Non Brand" must match as generic, not brand
  const isNonBrand = /non[\s-]?brand/i.test(lower);
  if (isNonBrand || lower.includes("generic")) return "generic";
  if (lower.includes("brand") || lower.includes("merk")) return "brand";
  if (lower.includes("remarketing") || lower.includes("retargeting") || lower.includes("rlsa")) return "remarketing";
  if (lower.includes("concurrent") || lower.includes("competitor")) return "competitor";
  if (type === "VIDEO" || lower.includes("awareness") || lower.includes("youtube")) return "awareness";
  if (lower.includes("dsa") || lower.includes("dynamic search")) return "dsa";
  if (type === "PERFORMANCE_MAX") return "pmax";
  if (type === "SHOPPING") return "shopping";
  if (type === "DISPLAY") return "display";
  return "category";
}

export function detectBucketLabel(name: string): string | null {
  const lower = name.toLowerCase();
  if (lower.includes("bestseller") || lower.includes("best seller") || lower.includes("hero")) return "bestseller";
  if (lower.includes("core") || lower.includes("standard")) return "core";
  if (lower.includes("discovery") || lower.includes("discover")) return "discovery";
  if (lower.includes("test") || lower.includes("experiment")) return "test";
  if (lower.includes("bleeder") || lower.includes("low perform")) return "bleeder";
  if (lower.includes("zombie") || lower.includes("no data") || lower.includes("0 click")) return "zombie";
  if (lower.includes("tier 1") || lower.includes("t1") || lower.includes("priority")) return "tier-1";
  if (lower.includes("tier 2") || lower.includes("t2")) return "tier-2";
  if (lower.includes("tier 3") || lower.includes("t3") || lower.includes("catch-all")) return "tier-3";
  return null;
}

export function detectAccountStrategy(campaigns: CampaignStructure[]): string[] {
  const strategies: string[] = [];
  const labels = campaigns.map((c) => c.bucketLabel).filter(Boolean);
  const purposes = campaigns.map((c) => c.purpose);

  if ((labels.includes("bestseller") && labels.includes("bleeder")) ||
      (labels.includes("bestseller") && labels.includes("zombie")) ||
      (labels.includes("core") && labels.includes("discovery"))) {
    strategies.push("Performance Bucketing / Labelizer strategie");
  }
  if (labels.includes("tier-1") && labels.includes("tier-2")) {
    strategies.push("Tiered campagne structuur");
  }

  const feedOnlyPmax = campaigns.filter((c) => c.type === "PERFORMANCE_MAX" && c.hasFeed && c.assetGroupCount <= 1);
  const fullPmax = campaigns.filter((c) => c.type === "PERFORMANCE_MAX" && c.assetGroupCount > 1);
  if (feedOnlyPmax.length > 0) strategies.push(`Feed-only PMax (${feedOnlyPmax.length})`);
  if (fullPmax.length > 0) strategies.push(`Full PMax (${fullPmax.reduce((s, c) => s + c.assetGroupCount, 0)} asset groups)`);
  if (purposes.includes("brand")) strategies.push("Brand campagne actief");
  if (purposes.includes("competitor")) strategies.push("Concurrent-biedstrategie actief");
  if (purposes.includes("dsa")) strategies.push("Dynamic Search Ads actief");

  const shoppingCount = campaigns.filter((c) => c.type === "SHOPPING").length;
  if (shoppingCount > 0) strategies.push(`Shopping (${shoppingCount} campagnes)`);

  return strategies;
}

// ── Ad Group Keywords ──────────────────────────────────────────────────

export interface AdGroupKeyword {
  campaignName: string;
  adGroupName: string;
  keyword: string;
  matchType: string;
}

/**
 * Fetch all active keywords per ad group. Gives AI context about
 * what each ad group is intentionally targeting.
 */
export async function getAdGroupKeywords(
  credentials: GoogleAdsCredentials,
  customerId: string
): Promise<AdGroupKeyword[]> {
  try {
    const rows = await queryGoogleAds(credentials, customerId, `
      SELECT
        campaign.name,
        ad_group.name,
        ad_group_criterion.keyword.text,
        ad_group_criterion.keyword.match_type
      FROM ad_group_criterion
      WHERE ad_group_criterion.type = 'KEYWORD'
        AND ad_group_criterion.status = 'ENABLED'
        AND ad_group.status = 'ENABLED'
        AND campaign.status = 'ENABLED'
      LIMIT 2000
    `);

    return rows.map((row) => {
      const c = row.campaign as Record<string, string>;
      const ag = (row.adGroup || row.ad_group) as Record<string, string>;
      const kw = (row.adGroupCriterion || row.ad_group_criterion) as Record<string, unknown>;
      const keyword = kw.keyword as Record<string, string> | undefined;

      return {
        campaignName: c.name || "",
        adGroupName: ag.name || "",
        keyword: keyword?.text || keyword?.keyword_text || "",
        matchType: keyword?.matchType || keyword?.match_type || "",
      };
    });
  } catch (e) { recordFetchFailure("getAdGroupKeywords", e); return []; }
}

// ── Campaign Location Targeting ────────────────────────────────────────

export interface CampaignLocationTarget {
  campaignName: string;
  locationName: string;
  locationType: string;
}

/**
 * Fetch geographic targeting per campaign.
 * Uses geo_target_constant to get human-readable location names.
 */
export async function getCampaignLocationTargets(
  credentials: GoogleAdsCredentials,
  customerId: string
): Promise<CampaignLocationTarget[]> {
  try {
    // geo_target_constant is geen attributed resource van campaign_criterion (v23): naam en
    // type staan niet in dezelfde query. Eerst de resourcenamen, dan een aparte query FROM
    // geo_target_constant, in batches zoals resolveGeoTargets.
    const rows = await queryGoogleAds(credentials, customerId, `
      SELECT
        campaign.name,
        campaign_criterion.location.geo_target_constant
      FROM campaign_criterion
      WHERE campaign_criterion.type = 'LOCATION'
        AND campaign.status = 'ENABLED'
      LIMIT 1000
    `);

    const doelVan = (row: Record<string, unknown>): string => {
      const cc = (row.campaignCriterion || row.campaign_criterion) as Record<string, unknown> | undefined;
      const loc = cc?.location as Record<string, string> | undefined;
      return loc?.geoTargetConstant || loc?.geo_target_constant || "";
    };

    const namen = [...new Set(rows.map(doelVan).filter((r) => r))];
    const geoInfo = new Map<string, { name: string; targetType: string }>();
    for (let i = 0; i < namen.length; i += GEO_LABEL_BATCH) {
      const lijst = namen.slice(i, i + GEO_LABEL_BATCH).map((r) => `'${r}'`).join(", ");
      const geoRows = await queryGoogleAds(credentials, customerId, `
        SELECT
          geo_target_constant.resource_name,
          geo_target_constant.name,
          geo_target_constant.target_type
        FROM geo_target_constant
        WHERE geo_target_constant.resource_name IN (${lijst})
      `);
      for (const g of geoRows) {
        const geo = (g.geoTargetConstant ?? g.geo_target_constant ?? {}) as Record<string, string>;
        const rn = geo.resourceName ?? geo.resource_name;
        if (!rn) continue;
        geoInfo.set(rn, { name: geo.name ?? "", targetType: geo.targetType ?? geo.target_type ?? "" });
      }
    }

    return rows.map((row) => {
      const c = row.campaign as Record<string, string>;
      const geo = geoInfo.get(doelVan(row));

      return {
        campaignName: c.name || "",
        locationName: geo?.name || "(onbekend)",
        locationType: geo?.targetType || "",
      };
    });
  } catch (e) { recordFetchFailure("getCampaignLocationTargets", e); return []; }
}

// ── Ad Copy & Final URLs ───────────────────────────────────────────────

export interface AdGroupAdCopy {
  campaignName: string;
  adGroupName: string;
  headlines: string[];
  descriptions: string[];
  finalUrls: string[];
}

/**
 * Fetch ad copy (responsive search ads) and final URLs per ad group.
 */
export async function getAdGroupAdCopy(
  credentials: GoogleAdsCredentials,
  customerId: string
): Promise<AdGroupAdCopy[]> {
  try {
    const rows = await queryGoogleAds(credentials, customerId, `
      SELECT
        campaign.name,
        ad_group.name,
        ad_group_ad.ad.responsive_search_ad.headlines,
        ad_group_ad.ad.responsive_search_ad.descriptions,
        ad_group_ad.ad.final_urls
      FROM ad_group_ad
      WHERE ad_group.status = 'ENABLED'
        AND ad_group_ad.status = 'ENABLED'
        AND campaign.status = 'ENABLED'
        AND ad_group_ad.ad.type = 'RESPONSIVE_SEARCH_AD'
      LIMIT 1000
    `);

    return rows.map((row) => {
      const c = row.campaign as Record<string, string>;
      const ag = (row.adGroup || row.ad_group) as Record<string, string>;
      const ad = (row.adGroupAd || row.ad_group_ad) as Record<string, unknown>;
      const adInner = (ad?.ad || ad) as Record<string, unknown>;
      const rsa = (adInner?.responsiveSearchAd || adInner?.responsive_search_ad) as Record<string, unknown> | undefined;

      const parseAssets = (assets: unknown): string[] => {
        if (!Array.isArray(assets)) return [];
        return assets
          .map((a: Record<string, string>) => a.text || a.asset_text || "")
          .filter(Boolean);
      };

      return {
        campaignName: c.name || "",
        adGroupName: ag.name || "",
        headlines: parseAssets(rsa?.headlines),
        descriptions: parseAssets(rsa?.descriptions),
        finalUrls: Array.isArray(adInner?.finalUrls || adInner?.final_urls)
          ? (adInner?.finalUrls || adInner?.final_urls) as string[]
          : [],
      };
    });
  } catch (e) { recordFetchFailure("getAdGroupAdCopy", e); return []; }
}

// ── Search Term Analysis ────────────────────────────────────────────────

export interface WastefulSearchTerm {
  searchTerm: string;
  campaignName: string;
  adGroupName: string;
  impressions: number;
  clicks: number;
  cost: number;
  conversions: number;
  /** De STATUS van de zoekterm (ADDED, EXCLUDED, NONE), niet het match-type. */
  status: string;
}

/**
 * Find search terms with high cost and 0 conversions (wasting budget).
 * Returns top 20 most wasteful terms from the last 30 days.
 */
export async function getWastefulSearchTerms(
  credentials: GoogleAdsCredentials,
  customerId: string
): Promise<WastefulSearchTerm[]> {
  const rows = await queryGoogleAds(credentials, customerId, `
    SELECT
      search_term_view.search_term,
      campaign.name,
      ad_group.name,
      metrics.impressions,
      metrics.clicks,
      metrics.cost_micros,
      metrics.conversions,
      search_term_view.status
    FROM search_term_view
    WHERE segments.date DURING LAST_30_DAYS
      AND metrics.cost_micros > 0
      AND metrics.conversions = 0
    ORDER BY metrics.cost_micros DESC
    LIMIT 500
  `);

  return rows.map((row) => {
    const st = (row.searchTermView || row.search_term_view) as Record<string, string>;
    const c = row.campaign as Record<string, string>;
    const ag = (row.adGroup || row.ad_group) as Record<string, string>;
    const m = row.metrics as Record<string, number>;

    return {
      searchTerm: st.searchTerm || st.search_term || "",
      campaignName: c.name || "",
      adGroupName: ag.name || "",
      impressions: m.impressions || 0,
      clicks: m.clicks || 0,
      cost: (m.costMicros || m.cost_micros || 0) / 1_000_000,
      conversions: 0,
      // Dit veld draagt de STATUS van de zoekterm (ADDED, EXCLUDED, NONE), niet het
      // match-type. Het heette matchType en dat was een val voor de volgende lezer.
      status: st.status || "",
    };
  });
}

// ── All Search Terms (for AI relevance analysis) ───────────────────────

export interface SearchTermWithClicks {
  searchTerm: string;
  campaignName: string;
  adGroupName: string;
  impressions: number;
  clicks: number;
  cost: number;
  conversions: number;
  conversionsValue: number;
  /** De STATUS van de zoekterm (ADDED, EXCLUDED, NONE), niet het match-type. */
  status: string;
}

/**
 * Fetch all search terms with at least 1 click (last 30 days).
 * Returns top 500 by cost for AI relevance analysis.
 */
export async function getAllSearchTermsWithClicks(
  credentials: GoogleAdsCredentials,
  customerId: string
): Promise<SearchTermWithClicks[]> {
  const rows = await queryGoogleAds(credentials, customerId, `
    SELECT
      search_term_view.search_term,
      campaign.name,
      ad_group.name,
      metrics.impressions,
      metrics.clicks,
      metrics.cost_micros,
      metrics.conversions,
      metrics.conversions_value,
      search_term_view.status
    FROM search_term_view
    WHERE segments.date DURING LAST_30_DAYS
      AND metrics.clicks >= 1
    ORDER BY metrics.cost_micros DESC
    LIMIT 5000
  `);

  return rows.map((row) => {
    const st = (row.searchTermView || row.search_term_view) as Record<string, string>;
    const c = row.campaign as Record<string, string>;
    const ag = (row.adGroup || row.ad_group) as Record<string, string>;
    const m = row.metrics as Record<string, number>;

    return {
      searchTerm: st.searchTerm || st.search_term || "",
      campaignName: c.name || "",
      adGroupName: ag.name || "",
      impressions: m.impressions || 0,
      clicks: m.clicks || 0,
      cost: (m.costMicros || m.cost_micros || 0) / 1_000_000,
      conversions: m.conversions || 0,
      conversionsValue: m.conversionsValue || m.conversions_value || 0,
      // Dit veld draagt de STATUS van de zoekterm (ADDED, EXCLUDED, NONE), niet het
      // match-type. Het heette matchType en dat was een val voor de volgende lezer.
      status: st.status || "",
    };
  });
}

// ── Ad Group Bleeder Detection ──────────────────────────────────────────

export interface AdGroupPerformance {
  campaignName: string;
  adGroupName: string;
  adGroupId: string;
  impressions: number;
  clicks: number;
  cost: number;
  conversions: number;
  conversionsValue: number;
  cpa: number;
  roas: number;
}

/**
 * Find ad groups that consume significant budget with poor ROAS/CPA.
 * Returns ad groups from last 30 days sorted by cost (worst performers first).
 */
export async function getAdGroupPerformance(
  credentials: GoogleAdsCredentials,
  customerId: string
): Promise<AdGroupPerformance[]> {
  const rows = await queryGoogleAds(credentials, customerId, `
    SELECT
      campaign.name,
      ad_group.name,
      ad_group.id,
      metrics.impressions,
      metrics.clicks,
      metrics.cost_micros,
      metrics.conversions,
      metrics.conversions_value
    FROM ad_group
    WHERE segments.date DURING LAST_30_DAYS
      AND campaign.status IN ('ENABLED', 'PAUSED')
      AND ad_group.status IN ('ENABLED', 'PAUSED')
      AND metrics.cost_micros > 0
    ORDER BY metrics.cost_micros DESC
    LIMIT 200
  `);

  return rows.map((row) => {
    const c = row.campaign as Record<string, string>;
    const ag = (row.adGroup || row.ad_group) as Record<string, string>;
    const m = row.metrics as Record<string, number>;
    const cost = (m.costMicros || m.cost_micros || 0) / 1_000_000;
    const conv = m.conversions || 0;
    const value = m.conversionsValue || m.conversions_value || 0;

    return {
      campaignName: c.name || "",
      adGroupName: ag.name || "",
      adGroupId: ag.id || "",
      impressions: m.impressions || 0,
      clicks: m.clicks || 0,
      cost,
      conversions: conv,
      conversionsValue: value,
      cpa: conv > 0 ? cost / conv : cost,
      roas: cost > 0 ? value / cost : 0,
    };
  });
}

// ── Product Group Bleeder Detection ───────────────────────────────────

export interface ProductGroupPerformance {
  campaignName: string;
  productTitle: string;
  productId: string;
  impressions: number;
  clicks: number;
  cost: number;
  conversions: number;
  conversionsValue: number;
}

/**
 * Find product groups (Shopping / PMax) with significant spend.
 * Uses shopping_performance_view for Shopping and asset_group_product_group_view for PMax.
 */
export async function getProductGroupPerformance(
  credentials: GoogleAdsCredentials,
  customerId: string
): Promise<ProductGroupPerformance[]> {
  const results: ProductGroupPerformance[] = [];

  // 1. Shopping campaigns — query shopping_performance_view (product-level)
  try {
    // campaign.status in de SELECT: campaign is hier een segmenterende resource (zie getProductPerformanceByMonth).
    const shoppingRows = await queryGoogleAds(credentials, customerId, `
      SELECT
        campaign.name,
        campaign.status,
        segments.product_title,
        segments.product_item_id,
        metrics.impressions,
        metrics.clicks,
        metrics.cost_micros,
        metrics.conversions,
        metrics.conversions_value
      FROM shopping_performance_view
      WHERE segments.date DURING LAST_30_DAYS
        AND campaign.status = 'ENABLED'
        AND metrics.cost_micros > 0
      ORDER BY metrics.cost_micros DESC
      LIMIT 500
    `);

    for (const row of shoppingRows) {
      const c = row.campaign as Record<string, string>;
      const s = row.segments as Record<string, string>;
      const m = row.metrics as Record<string, number>;
      const cost = (m.costMicros || m.cost_micros || 0) / 1_000_000;

      results.push({
        campaignName: c.name || "",
        productTitle: s.productTitle || s.product_title || "(onbekend)",
        productId: s.productItemId || s.product_item_id || "",
        impressions: m.impressions || 0,
        clicks: m.clicks || 0,
        cost,
        conversions: m.conversions || 0,
        conversionsValue: m.conversionsValue || m.conversions_value || 0,
      });
    }
  } catch { /* no Shopping campaigns or no data */ }

  // 2. PMax campaigns — query asset_group_product_group_view (product group level)
  try {
    const pmaxRows = await queryGoogleAds(credentials, customerId, `
      SELECT
        campaign.name,
        asset_group.name,
        metrics.impressions,
        metrics.clicks,
        metrics.cost_micros,
        metrics.conversions,
        metrics.conversions_value
      FROM asset_group_product_group_view
      WHERE segments.date DURING LAST_30_DAYS
        AND campaign.status = 'ENABLED'
        AND metrics.cost_micros > 0
      ORDER BY metrics.cost_micros DESC
      LIMIT 500
    `);

    for (const row of pmaxRows) {
      const c = row.campaign as Record<string, string>;
      const ag = (row.assetGroup || row.asset_group) as Record<string, string>;
      const m = row.metrics as Record<string, number>;
      const cost = (m.costMicros || m.cost_micros || 0) / 1_000_000;

      results.push({
        campaignName: c.name || "",
        productTitle: ag.name || "(asset group)",
        productId: "",
        impressions: m.impressions || 0,
        clicks: m.clicks || 0,
        cost,
        conversions: m.conversions || 0,
        conversionsValue: m.conversionsValue || m.conversions_value || 0,
      });
    }
  } catch { /* no PMax product groups or no data */ }

  // Sort by cost descending
  results.sort((a, b) => b.cost - a.cost);

  return results;
}

// ── Monthly variants for backfill ──────────────────────────────────────

export interface AdGroupMonthlyPerformance extends AdGroupPerformance {
  date: string; // YYYY-MM-DD (first of month)
}

/**
 * Fetch ad group performance segmented by month for a date range.
 */
// GEEN STATUSFILTER op advertentiegroep (review 11 december 2026): de maandcijfers over 24 maanden horen ook de nu gepauzeerde of
// verwijderde advertentiegroepen te tellen; Google geeft historische metrics ook voor REMOVED. Met het filter telden de zoekwoorden
// van de testklant in okt 2025 81% en in mrt 2026 77% van de Search-kosten.
export async function getAdGroupPerformanceByMonth(
  credentials: GoogleAdsCredentials,
  customerId: string,
  startDate: string,
  endDate: string
): Promise<AdGroupMonthlyPerformance[]> {
  const rows = await queryGoogleAds(credentials, customerId, `
    SELECT
      campaign.name,
      ad_group.name,
      ad_group.id,
      segments.month,
      metrics.impressions,
      metrics.clicks,
      metrics.cost_micros,
      metrics.conversions,
      metrics.conversions_value
    FROM ad_group
    WHERE segments.date BETWEEN '${startDate}' AND '${endDate}'
      AND metrics.cost_micros > 0
    ORDER BY metrics.cost_micros DESC
  `);

  return rows.map((row) => {
    const c = row.campaign as Record<string, string>;
    const ag = (row.adGroup || row.ad_group) as Record<string, string>;
    const m = row.metrics as Record<string, number>;
    const s = row.segments as Record<string, string>;
    const cost = (m.costMicros || m.cost_micros || 0) / 1_000_000;
    const conv = m.conversions || 0;
    const value = m.conversionsValue || m.conversions_value || 0;

    return {
      campaignName: c.name || "",
      adGroupName: ag.name || "",
      adGroupId: ag.id || "",
      date: s.month,
      impressions: m.impressions || 0,
      clicks: m.clicks || 0,
      cost,
      conversions: conv,
      conversionsValue: value,
      cpa: conv > 0 ? cost / conv : cost,
      roas: cost > 0 ? value / cost : 0,
    };
  });
}

export interface CampaignImpressionShareMonthly extends CampaignImpressionShare {
  date: string; // YYYY-MM-DD (first of month)
  /**
   * Top- en absolute-top-vertoningsaandeel (0-1), of null als Google het niet geeft (geen Search). Zelfde vraag,
   * 0 operaties extra; metrics.search_top_impression_share en metrics.search_absolute_top_impression_share zijn
   * selecteerbaar met campaign (https://developers.google.com/google-ads/api/fields/v23/campaign, ook in v26).
   * Opgeslagen in ads_campaign_impression_share.search_top_is / search_abs_top_is (migratie 134).
   */
  searchTopIS: number | null;
  searchAbsoluteTopIS: number | null;
}

/** Een aandeel (0-1) of null: niet 0 maken wat Google niet gaf (zoals parseIS doet voor de oude kolommen). */
export function aandeelOfNull(v: unknown): number | null {
  if (v === undefined || v === null || v === "") return null;
  const n = typeof v === "string" ? parseFloat(v) : Number(v);
  return Number.isFinite(n) ? n : null;
}

/**
 * Fetch campaign impression share segmented by month for a date range.
 */
export async function getCampaignImpressionShareByMonth(
  credentials: GoogleAdsCredentials,
  customerId: string,
  startDate: string,
  endDate: string
): Promise<CampaignImpressionShareMonthly[]> {
  const rows = await queryGoogleAds(credentials, customerId, `
    SELECT
      campaign.id,
      campaign.name,
      campaign.advertising_channel_type,
      campaign_budget.amount_micros,
      segments.month,
      metrics.impressions,
      metrics.clicks,
      metrics.cost_micros,
      metrics.conversions,
      metrics.search_impression_share,
      metrics.search_budget_lost_impression_share,
      metrics.search_rank_lost_impression_share,
      metrics.search_top_impression_share,
      metrics.search_absolute_top_impression_share
    FROM campaign
    WHERE segments.date BETWEEN '${startDate}' AND '${endDate}'
    ORDER BY metrics.cost_micros DESC
  `);

  return rows.map((row) => {
    const m = row.metrics as Record<string, number>;
    const c = row.campaign as Record<string, string>;
    const s = row.segments as Record<string, string>;
    const cb = (row.campaignBudget || row.campaign_budget) as Record<string, number> | undefined;

    const cost = (m.costMicros || m.cost_micros || 0) / 1_000_000;
    const dailyBudget = cb
      ? (cb.amountMicros || cb.amount_micros || 0) / 1_000_000
      : 0;

    const parseIS = (v: number | string | undefined): number => {
      if (v === undefined || v === null) return 0;
      const n = typeof v === "string" ? parseFloat(v) : v;
      return isNaN(n) ? 0 : n;
    };

    // Budget utilization for ~30 days in a month
    const totalBudget = dailyBudget * 30;
    const budgetUtilization = totalBudget > 0 ? cost / totalBudget : 0;

    return {
      campaignId: c.id,
      campaignName: c.name,
      campaignType: c.advertisingChannelType || c.advertising_channel_type || "UNKNOWN",
      date: s.month,
      impressions: m.impressions || 0,
      clicks: m.clicks || 0,
      cost,
      conversions: m.conversions || 0,
      searchImpressionShare: parseIS(m.searchImpressionShare || m.search_impression_share),
      searchBudgetLostIS: parseIS(m.searchBudgetLostImpressionShare || m.search_budget_lost_impression_share),
      searchRankLostIS: parseIS(m.searchRankLostImpressionShare || m.search_rank_lost_impression_share),
      searchTopIS: aandeelOfNull(m.searchTopImpressionShare ?? m.search_top_impression_share),
      searchAbsoluteTopIS: aandeelOfNull(m.searchAbsoluteTopImpressionShare ?? m.search_absolute_top_impression_share),
      dailyBudget,
      budgetUtilization,
    };
  });
}

export interface WastefulSearchTermMonthly extends WastefulSearchTerm {
  date: string; // YYYY-MM-DD (first of month)
}

/**
 * Fetch wasteful search terms segmented by month for a date range.
 */
export async function getWastefulSearchTermsByMonth(
  credentials: GoogleAdsCredentials,
  customerId: string,
  startDate: string,
  endDate: string
): Promise<WastefulSearchTermMonthly[]> {
  const rows = await queryGoogleAds(credentials, customerId, `
    SELECT
      search_term_view.search_term,
      campaign.name,
      ad_group.name,
      segments.month,
      metrics.impressions,
      metrics.clicks,
      metrics.cost_micros,
      metrics.conversions,
      search_term_view.status
    FROM search_term_view
    WHERE segments.date BETWEEN '${startDate}' AND '${endDate}'
      AND metrics.cost_micros > 0
      AND metrics.conversions = 0
    ORDER BY metrics.cost_micros DESC
  `);

  return rows.map((row) => {
    const st = (row.searchTermView || row.search_term_view) as Record<string, string>;
    const c = row.campaign as Record<string, string>;
    const ag = (row.adGroup || row.ad_group) as Record<string, string>;
    const m = row.metrics as Record<string, number>;
    const s = row.segments as Record<string, string>;

    return {
      searchTerm: st.searchTerm || st.search_term || "",
      campaignName: c.name || "",
      adGroupName: ag.name || "",
      date: s.month,
      impressions: m.impressions || 0,
      clicks: m.clicks || 0,
      cost: (m.costMicros || m.cost_micros || 0) / 1_000_000,
      conversions: 0,
      // Dit veld draagt de STATUS van de zoekterm (ADDED, EXCLUDED, NONE), niet het
      // match-type. Het heette matchType en dat was een val voor de volgende lezer.
      status: st.status || "",
    };
  });
}

// ── Change History ──────────────────────────────────────────────────────

export interface ChangeEvent {
  changeDateTime: string;
  resourceType: string;
  changeResourceName: string;
  campaignName: string;
  changeType: string;  // CREATE, UPDATE, REMOVE
  oldValue: string;
  newValue: string;
  userEmail: string;
  /**
   * Welke velden veranderden (change_event.changed_fields, een FieldMask; in JSON een tekst met de paden,
   * komma-gescheiden). Stond al in de SELECT maar werd weggegooid: nu in ads_change_history.changed_fields
   * (migratie 134). https://developers.google.com/google-ads/api/fields/v23/change_event
   */
  changedFields: string | null;
  /**
   * Wie de wijziging deed, als soort (change_event.client_type, pakket 1, migratie 135): GOOGLE_ADS_WEB_CLIENT,
   * GOOGLE_ADS_API, GOOGLE_ADS_SCRIPTS, GOOGLE_ADS_AUTOMATED_RULE, GOOGLE_ADS_RECOMMENDATIONS (een mens die op
   * Toepassen klikt), GOOGLE_ADS_RECOMMENDATIONS_SUBSCRIPTION (alleen dit is Auto-Apply, docs/recommendations), ... Vervangt de regex op het e-mailadres. Let op: Editor-wijzigingen staan niet in change_event (richtlijnen 2.1).
   * https://developers.google.com/google-ads/api/fields/v23/change_event (ook in v26). Optioneel voor oude nep-rijen.
   */
  clientType?: string | null;
}

/** De paden van een FieldMask zoals REST hem geeft ("a.b,c" of { paths: [...] }), als één tekst; leeg wordt null. */
export function veldenVanMasker(masker: unknown): string | null {
  if (masker == null) return null;
  if (typeof masker === "string") return masker.trim() || null;
  const paden = (masker as { paths?: unknown }).paths;
  if (Array.isArray(paden)) return paden.map(String).filter(Boolean).join(",") || null;
  return null;
}

/**
 * Fetch recent change history for the account (het dashboard: de laatste 14 dagen, 200 rijen).
 * De sync gebruikt getChangeHistoryVoorSync: 30 dagen, doorgebladerd, met de status "afgekapt".
 */
export async function getChangeHistory(
  credentials: GoogleAdsCredentials,
  customerId: string
): Promise<ChangeEvent[]> {
  try {
    const rows = await queryGoogleAds(credentials, customerId, `
      SELECT
        ${CHANGE_EVENT_VELDEN}
      FROM change_event
      WHERE change_event.change_date_time DURING LAST_14_DAYS
        AND change_event.change_resource_type IN (${CHANGE_EVENT_SOORTEN})
      ORDER BY change_event.change_date_time DESC
      LIMIT 200
    `);
    return rows.map(changeEventUitRij);
  } catch (e) {
    // Wijzigingsgeschiedenis is niet voor elk account beschikbaar. Dat is een geldige uitkomst,
    // maar een quota-fout ziet er precies hetzelfde uit — dus noteren we hem hoe dan ook.
    recordFetchFailure("getChangeHistory", e);
    return [];
  }
}

const CHANGE_EVENT_VELDEN = `change_event.change_date_time,
        change_event.change_resource_type,
        change_event.change_resource_name,
        change_event.changed_fields,
        change_event.old_resource,
        change_event.new_resource,
        change_event.resource_change_operation,
        change_event.user_email,
        change_event.client_type,
        campaign.name`;

// AD sinds 10 december 2026 (review stap "Weeklaag", punt 9): het bewerken van een advertentie (eindadres, tekst,
// afbeeldingen) via AdService; change_status kent daar geen soort voor, en de wekelijkse laag (lib/sync/wekelijkse-laag.ts)
// gebruikt hem als signaal voor google_ads_ad_meta en google_ads_image_assets. Waarde van
// change_event.change_resource_type in v23 en v26: https://developers.google.com/google-ads/api/fields/v23/change_event
// en .../v26/change_event. Geen nieuwe resource en geen nieuw veld: dezelfde vraag, één soort meer (0 operaties).
const CHANGE_EVENT_SOORTEN = `
          'AD',
          'CAMPAIGN',
          'AD_GROUP',
          'AD_GROUP_AD',
          'AD_GROUP_CRITERION',
          'CAMPAIGN_BUDGET',
          'CAMPAIGN_CRITERION',
          'ASSET',
          'ASSET_SET',
          'CAMPAIGN_ASSET',
          'AD_GROUP_ASSET'
        `;

function changeEventUitRij(row: Record<string, unknown>): ChangeEvent {
  const ce = (row.changeEvent || row.change_event) as Record<string, string>;
  const c = row.campaign as Record<string, string>;
  return {
    changeDateTime: ce.changeDateTime || ce.change_date_time || "",
    resourceType: ce.changeResourceType || ce.change_resource_type || "",
    changeResourceName: ce.changeResourceName || ce.change_resource_name || "",
    campaignName: c?.name || "",
    changeType: ce.resourceChangeOperation || ce.resource_change_operation || "",
    oldValue: JSON.stringify(ce.oldResource || ce.old_resource || ""),
    newValue: JSON.stringify(ce.newResource || ce.new_resource || ""),
    userEmail: ce.userEmail || ce.user_email || "",
    changedFields: veldenVanMasker((ce as Record<string, unknown>).changedFields ?? (ce as Record<string, unknown>).changed_fields),
    clientType: ce.clientType || ce.client_type || null,
  };
}

// ── Wijzigingsgeschiedenis voor de sync ─────────────────────────────────────
//
// De maandrun van 8 december kreeg de geschiedenis van LAST_14_DAYS met LIMIT 200: alle 200 rijen
// waren van 1 december (de herstructurering), november was leeg en december stond er als "recent".
// change_event mag hooguit 30 dagen terug ("The date range must be within the past 30 days") en
// hooguit 10.000 rijen per vraag ("at most 10,000 rows";
// https://developers.google.com/google-ads/api/docs/change-event). Daarom: 30 kalenderdagen tot en
// met vandaag, 10.000 rijen per pagina, en doorbladeren op de tijd van de oudste rij zolang een
// pagina vol is. Stopt dat op het plafond, of komt een volle pagina niet verder (alle rijen op
// hetzelfde moment), dan is de geschiedenis "afgekapt": de analyse mag dan nooit "geen
// wijzigingen" zeggen. De sync voegt toe (appendBatch), dus wat ouder is dan 30 dagen blijft staan.
//
// Het venster staat in de privacytekst (paragraaf 4, beide talen); lib/juridisch/__juridisch_test.ts
// legt die tekst tegen deze constante.
export const WIJZIGINGEN_VENSTER_DAGEN = 30;
export const WIJZIGINGEN_PER_PAGINA = 10_000;
export const WIJZIGINGEN_MAX_PAGINAS = 5;

export interface WijzigingenOphaal {
  events: ChangeEvent[];
  /** true: niet alles binnen (plafond of geen voortgang); "geen wijzigingen" is dan nooit waar. */
  afgekapt: boolean;
  paginas: number;
}

const wijzigingSleutel = (e: ChangeEvent): string => `${e.changeDateTime}|${e.changeResourceName}|${e.changeType}`;

/**
 * Bladert door de wijzigingen. `haalPagina(tot)` geeft de rijen van het venster, nieuwste eerst,
 * met `tot` als bovengrens (inclusief) vanaf de tweede pagina. Puur op die functie getest
 * (lib/analysis/__wijzigingen_test.ts): de echte aanroep zit in getChangeHistoryVoorSync.
 */
export async function bladerWijzigingen(
  haalPagina: (tot: string | null) => Promise<ChangeEvent[]>,
  opties: { perPagina?: number; maxPaginas?: number } = {}
): Promise<WijzigingenOphaal> {
  const perPagina = opties.perPagina ?? WIJZIGINGEN_PER_PAGINA;
  const maxPaginas = opties.maxPaginas ?? WIJZIGINGEN_MAX_PAGINAS;
  const gezien = new Map<string, ChangeEvent>();
  let tot: string | null = null;
  let paginas = 0;
  while (paginas < maxPaginas) {
    const pagina = await haalPagina(tot);
    paginas++;
    const voor = gezien.size;
    for (const e of pagina) gezien.set(wijzigingSleutel(e), e);
    if (pagina.length < perPagina) return { events: [...gezien.values()], afgekapt: false, paginas };
    const oudste = pagina.map((e) => e.changeDateTime).filter(Boolean).sort()[0] ?? null;
    // Geen voortgang: de volle pagina bracht niets nieuws, of de oudste tijd is dezelfde grens.
    if (!oudste || gezien.size === voor || oudste === tot) return { events: [...gezien.values()], afgekapt: true, paginas };
    tot = oudste;
  }
  return { events: [...gezien.values()], afgekapt: true, paginas };
}

function isoDatum(d: Date): string {
  return d.toISOString().slice(0, 10);
}

/** De wijzigingen van de laatste 30 kalenderdagen (tot en met vandaag), doorgebladerd. */
export async function getChangeHistoryVoorSync(
  credentials: GoogleAdsCredentials,
  customerId: string,
  nu: Date = new Date()
): Promise<WijzigingenOphaal> {
  const van = new Date(nu.getTime() - (WIJZIGINGEN_VENSTER_DAGEN - 1) * 86_400_000);
  const venster = `change_event.change_date_time >= '${isoDatum(van)}' AND change_event.change_date_time <= '${isoDatum(nu)} 23:59:59'`;
  try {
    return await bladerWijzigingen(async (tot) => {
      const rows = await queryGoogleAds(credentials, customerId, `
        SELECT
          ${CHANGE_EVENT_VELDEN}
        FROM change_event
        WHERE ${venster}${tot ? `
          AND change_event.change_date_time <= '${tot}'` : ""}
          AND change_event.change_resource_type IN (${CHANGE_EVENT_SOORTEN})
        ORDER BY change_event.change_date_time DESC
        LIMIT ${WIJZIGINGEN_PER_PAGINA}
      `);
      return rows.map(changeEventUitRij);
    });
  } catch (e) {
    // Zelfde doctrine als getChangeHistory: noteren, zodat de dataset als mislukt telt en niet als
    // "geslaagd met nul rijen" (lib/sync/orchestrator.ts, FETCH_SOURCE_BY_DATASET).
    recordFetchFailure("getChangeHistoryVoorSync", e);
    return { events: [], afgekapt: true, paginas: 0 };
  }
}

// ── Welke soorten onderdelen er veranderden (de poort van de wekelijkse laag) ──────────────
//
// change_status: per gewijzigd onderdeel de soort en het tijdstip van de LAATSTE wijziging, 90 dagen terug,
// ook wijzigingen uit Google Ads Editor en aan gedeelde lijsten (die change_event niet heeft). Velden, enumwaarden
// en filterbaarheid: https://developers.google.com/google-ads/api/fields/v23/change_status (ongewijzigd in v26:
// https://developers.google.com/google-ads/api/fields/v26/change_status). Eisen: "The query must filter on a date
// within the past 90 days" en "must include a LIMIT clause set to at most 10,000 results"
// (https://developers.google.com/google-ads/api/docs/change-status). Alleen resource_type en het tijdstip, geen
// inhoud en geen gebruiker. Eén verzoek (één operatie). Een fout gooit: de aanroeper haalt dan alles op
// (lib/sync/wekelijkse-laag.ts). NOT IN en niet IN: zo komen UNKNOWN (een soort die pas in een latere versie bestaat)
// en elke nieuwe soort vanzelf mee, zonder op UNKNOWN te filteren; planNaPoort maakt dan alles oud. De NOT IN-lijst
// staat letterlijk hier (de enumtoets in lib/api/__gaql_enums_test.ts leest hem) en is WIJZIGINGSSOORTEN_ZONDER_EENHEID;
// die toets legt ze ook naast elkaar.
export const WIJZIGINGSSTATUS_LIMIET = 10_000;

export async function getGewijzigdeSoorten(
  credentials: GoogleAdsCredentials,
  customerId: string,
  vanaf: string,
  nu: Date = new Date(),
): Promise<{ signalen: Array<{ soort: string; op: string }>; afgekapt: boolean }> {
  const rows = await queryGoogleAds(credentials, customerId, `
    SELECT
      change_status.resource_type,
      change_status.last_change_date_time
    FROM change_status
    WHERE change_status.last_change_date_time >= '${vanaf}'
      AND change_status.last_change_date_time <= '${isoDatum(nu)} 23:59:59'
      AND change_status.resource_type NOT IN ('AD_GROUP_BID_MODIFIER', 'ASSET_GROUP', 'ASSET_SET', 'CAMPAIGN_ASSET', 'CAMPAIGN_ASSET_SET', 'CAMPAIGN_BUDGET', 'COMBINED_AUDIENCE', 'CUSTOMER_ASSET')
    ORDER BY change_status.last_change_date_time DESC
    LIMIT ${WIJZIGINGSSTATUS_LIMIET}
  `);
  const signalen = rows.map((row) => {
    const cs = (row.changeStatus || row.change_status || {}) as Record<string, unknown>;
    return { soort: String(cs.resourceType ?? cs.resource_type ?? ""), op: String(cs.lastChangeDateTime ?? cs.last_change_date_time ?? "") };
  }).filter((s) => s.soort && s.op);
  return { signalen, afgekapt: rows.length >= WIJZIGINGSSTATUS_LIMIET };
}

// ── Dimensional query functions (for backfill) ─────────────────────────────

// ── Keyword Performance by Month ──────────────────────────────────────────

export interface KeywordPerformanceRow {
  date: string;
  campaignId: string;
  campaignName: string;
  adGroupId: string;
  adGroupName: string;
  keywordId: string;
  keywordText: string;
  matchType: string;
  impressions: number;
  clicks: number;
  cost: number;
  conversions: number;
  conversionsValue: number;
  ctr: number;
  avgCpc: number;
  conversionRate: number;
  costPerConversion: number;
  /**
   * De kwaliteitsscore VAN DEZE MAAND: metrics.historical_quality_score (Category METRIC, selecteerbaar met
   * segments.month in keyword_view; niet met segments.device of segments.day_of_week;
   * https://developers.google.com/google-ads/api/fields/v23/keyword_view, ook in v26). Alleen voor de lopende maand
   * (de maand van endDate) en alleen als Google daar geen historische waarde geeft, de stand van vandaag uit
   * ad_group_criterion.quality_info (Category ATTRIBUTE: de stand op de dag van de sync, ook naast segments.month;
   * https://developers.google.com/google-ads/api/fields/v23/ad_group_criterion). Een afgesloten maand zonder
   * historische waarde blijft null: de stand van vandaag is geen meting van toen.
   *
   * WAAROM (review van pakket 1, 10 december 2026). Tot nu toe stond de ATTRIBUTE-stand in elke maandrij, dus
   * varieerde de QS in ads_keyword_performance_monthly bij geen enkel zoekwoord over de maanden (0 van 1.355,
   * 9 december) en kon "QS-erosie" nooit afgaan. De historische velden in dezelfde vraag geven een echte maandreeks
   * over het hele venster, voor 0 operaties.
   */
  qualityScore: number | null;
  /** Waar qualityScore vandaan komt: historisch (de maandwaarde), stand (de lopende maand, de stand van vandaag), of null. */
  qualityScoreBron: "historisch" | "stand" | null;
  /** De drie onderdelen (BELOW_AVERAGE, AVERAGE, ABOVE_AVERAGE) van deze maand, zelfde regel als qualityScore. */
  creativeQuality: string | null;
  postClickQuality: string | null;
  searchPredictedCtr: string | null;
}

/** De QS-emmer (BELOW_AVERAGE, AVERAGE, ABOVE_AVERAGE) of null bij leeg, UNSPECIFIED of UNKNOWN. */
function qsEmmer(w: unknown): string | null {
  const t = String(w ?? "");
  return t && t !== "UNSPECIFIED" && t !== "UNKNOWN" ? t : null;
}

/**
 * De kwaliteitsscore en de onderdelen van één zoekwoordrij: de historische maandwaarde (metrics.historical_*), en
 * alleen in de lopende maand zonder historische waarde de stand van vandaag (ad_group_criterion.quality_info). Puur;
 * getest in lib/sync/__sync_reparaties_test.ts.
 */
export function kwaliteitVanMaand(
  maand: string,
  lopendeMaand: string,
  metrics: Record<string, unknown> | undefined,
  qualityInfo: Record<string, unknown> | undefined,
): Pick<KeywordPerformanceRow, "qualityScore" | "qualityScoreBron" | "creativeQuality" | "postClickQuality" | "searchPredictedCtr"> {
  const m = metrics ?? {};
  const hqs = Number(m.historicalQualityScore ?? m.historical_quality_score);
  if (Number.isFinite(hqs) && hqs > 0) {
    return {
      qualityScore: hqs, qualityScoreBron: "historisch",
      creativeQuality: qsEmmer(m.historicalCreativeQualityScore ?? m.historical_creative_quality_score),
      postClickQuality: qsEmmer(m.historicalLandingPageQualityScore ?? m.historical_landing_page_quality_score),
      searchPredictedCtr: qsEmmer(m.historicalSearchPredictedCtr ?? m.historical_search_predicted_ctr),
    };
  }
  const qi = qualityInfo ?? {};
  const stand = Number(qi.qualityScore ?? qi.quality_score);
  if (String(maand).slice(0, 7) === String(lopendeMaand).slice(0, 7) && Number.isFinite(stand) && stand > 0) {
    return {
      qualityScore: stand, qualityScoreBron: "stand",
      creativeQuality: qsEmmer(qi.creativeQualityScore ?? qi.creative_quality_score),
      postClickQuality: qsEmmer(qi.postClickQualityScore ?? qi.post_click_quality_score),
      searchPredictedCtr: qsEmmer(qi.searchPredictedCtr ?? qi.search_predicted_ctr),
    };
  }
  return { qualityScore: null, qualityScoreBron: null, creativeQuality: null, postClickQuality: null, searchPredictedCtr: null };
}

// GEEN STATUSFILTER op zoekwoord en advertentiegroep (review 11 december 2026): de maandcijfers over 24 maanden horen ook de nu gepauzeerde of
// verwijderde zoekwoorden te tellen; Google geeft historische metrics ook voor REMOVED. Met het filter telden de zoekwoorden
// van de testklant in okt 2025 81% en in mrt 2026 77% van de Search-kosten.
export async function getKeywordPerformanceByMonth(
  credentials: GoogleAdsCredentials,
  customerId: string,
  startDate: string,
  endDate: string
): Promise<KeywordPerformanceRow[]> {
  try {
    const rows = await queryGoogleAds(credentials, customerId, `
      SELECT
        campaign.id,
        campaign.name,
        ad_group.id,
        ad_group.name,
        ad_group_criterion.criterion_id,
        ad_group_criterion.keyword.text,
        ad_group_criterion.keyword.match_type,
        ad_group_criterion.quality_info.quality_score,
        ad_group_criterion.quality_info.creative_quality_score,
        ad_group_criterion.quality_info.post_click_quality_score,
        ad_group_criterion.quality_info.search_predicted_ctr,
        segments.month,
        metrics.impressions,
        metrics.clicks,
        metrics.cost_micros,
        metrics.conversions,
        metrics.conversions_value,
        metrics.ctr,
        metrics.average_cpc,
        metrics.conversions_from_interactions_rate,
        metrics.cost_per_conversion,
        metrics.historical_quality_score,
        metrics.historical_creative_quality_score,
        metrics.historical_landing_page_quality_score,
        metrics.historical_search_predicted_ctr
      FROM keyword_view
      WHERE segments.date BETWEEN '${startDate}' AND '${endDate}'
        AND metrics.impressions > 0
      ORDER BY metrics.cost_micros DESC
    `);

    return rows.map((row) => {
      const c = row.campaign as Record<string, string>;
      const ag = (row.adGroup || row.ad_group) as Record<string, string>;
      const crit = (row.adGroupCriterion || row.ad_group_criterion) as Record<string, unknown>;
      const kw = crit.keyword as Record<string, string> | undefined;
      const qi = (crit.qualityInfo || crit.quality_info) as Record<string, unknown> | undefined;
      const m = row.metrics as Record<string, number>;
      const s = row.segments as Record<string, string>;
      const cost = (m.costMicros || m.cost_micros || 0) / 1_000_000;
      const conv = m.conversions || 0;
      const value = m.conversionsValue || m.conversions_value || 0;
      const clicks = m.clicks || 0;

      return {
        date: s.month,
        campaignId: c.id || "",
        campaignName: c.name || "",
        adGroupId: ag.id || "",
        adGroupName: ag.name || "",
        keywordId: String(crit.criterionId || crit.criterion_id || ""),
        keywordText: kw?.text || kw?.keyword_text || "",
        matchType: kw?.matchType || kw?.match_type || "",
        impressions: m.impressions || 0,
        clicks,
        cost,
        conversions: conv,
        conversionsValue: value,
        ctr: m.ctr || 0,
        avgCpc: (m.averageCpc || m.average_cpc || 0) / 1_000_000,
        conversionRate: m.conversionsFromInteractionsRate || m.conversions_from_interactions_rate || 0,
        costPerConversion: (m.costPerConversion || m.cost_per_conversion || 0) / 1_000_000,
        ...kwaliteitVanMaand(s.month, endDate, m, qi),
      };
    });
  } catch (e) { recordFetchFailure("getKeywordPerformanceByMonth", e); return []; }
}

// ── Search Terms (ALL, not just wasteful) by Month ────────────────────────

export interface SearchTermMonthlyRow {
  date: string;
  campaignId: string;
  campaignName: string;
  adGroupId: string;
  adGroupName: string;
  searchTerm: string;
  matchType: string;
  /**
   * Pakket 1 (migratie 135; 0 operaties, zelfde vraag). search_term_view.status: ADDED (al als zoekwoord), EXCLUDED (al
   * uitgesloten), ADDED_EXCLUDED, NONE; segments.search_term_match_source: via welk mechanisme de term matchte
   * (ADVERTISER_PROVIDED_KEYWORD, AI_MAX_KEYWORDLESS, AI_MAX_BROAD_MATCH, DYNAMIC_SEARCH_ADS, PERFORMANCE_MAX, ...).
   * https://developers.google.com/google-ads/api/fields/v23/search_term_view en .../v23/segments (ook in v26).
   */
  termStatus?: string | null;
  matchSource?: string | null;
  impressions: number;
  clicks: number;
  cost: number;
  conversions: number;
  conversionsValue: number;
}

export async function getSearchTermsByMonth(
  credentials: GoogleAdsCredentials,
  customerId: string,
  startDate: string,
  endDate: string
): Promise<SearchTermMonthlyRow[]> {
  try {
    const rows = await queryGoogleAds(credentials, customerId, `
      SELECT
        campaign.id,
        campaign.name,
        ad_group.id,
        ad_group.name,
        search_term_view.search_term,
        search_term_view.status,
        segments.search_term_match_type,
        segments.search_term_match_source,
        segments.month,
        metrics.impressions,
        metrics.clicks,
        metrics.cost_micros,
        metrics.conversions,
        metrics.conversions_value
      FROM search_term_view
      WHERE segments.date BETWEEN '${startDate}' AND '${endDate}'
        AND metrics.clicks > 0
      ORDER BY metrics.cost_micros DESC
    `);

    return rows.map((row) => {
      const c = row.campaign as Record<string, string>;
      const ag = (row.adGroup || row.ad_group) as Record<string, string>;
      const stv = (row.searchTermView || row.search_term_view) as Record<string, string>;
      const m = row.metrics as Record<string, number>;
      const s = row.segments as Record<string, string>;

      return {
        date: s.month,
        campaignId: c.id || "",
        campaignName: c.name || "",
        adGroupId: ag.id || "",
        adGroupName: ag.name || "",
        searchTerm: stv.searchTerm || stv.search_term || "",
        matchType: s.searchTermMatchType || s.search_term_match_type || "",
        termStatus: stv.status || null,
        matchSource: s.searchTermMatchSource || s.search_term_match_source || null,
        impressions: m.impressions || 0,
        clicks: m.clicks || 0,
        cost: (m.costMicros || m.cost_micros || 0) / 1_000_000,
        conversions: m.conversions || 0,
        conversionsValue: m.conversionsValue || m.conversions_value || 0,
      };
    });
  } catch (e) { recordFetchFailure("getSearchTermsByMonth", e); return []; }
}

/** Eén rij van getZoektermenVoorPeriode: een zoekterm in een campagne, opgeteld over het venster. */
export interface ZoektermPeriodeRij {
  campaignName: string;
  campaignType: string;
  searchTerm: string;
  impressions: number;
  clicks: number;
  cost: number;
  conversions: number;
  conversionsValue: number;
}

/**
 * De zoektermen van één venster, van ALLE campagnetypen (Search, Shopping en Performance Max) in één vraag: één operatie.
 * FROM campaign_search_term_view (https://developers.google.com/google-ads/api/fields/v23/campaign_search_term_view),
 * zonder filter op advertising_channel_type (de sync filtert daar wel op PERFORMANCE_MAX: getPmaxZoektermenByMonth) en
 * zonder maand- of matchsegment: één som per term per campagne. Voor de maandanalyse die de zoektermen van dezelfde maand
 * vorig jaar live leest (besluit eigenaar 11 december 2026: niet 13 maanden bewaren, de API levert ze; review 11 december
 * 2026: search_term_view mist PMax, en een term die van Search naar PMax verschoof, las dan als verdwenen). GOOIT bij een
 * fout (geen recordFetchFailure en geen lege lijst): de aanroeper (metLivePlafond) moet "niet gelukt" van "geen
 * zoektermen" kunnen onderscheiden. campaignType blijft erbij: zonder PMax-kant "nu" laat de aanroeper PMax weg.
 */
export async function getZoektermenVoorPeriode(credentials: GoogleAdsCredentials, customerId: string, van: string, tot: string): Promise<ZoektermPeriodeRij[]> {
  const rows = await queryGoogleAds(credentials, customerId, `
    SELECT
      campaign.name,
      campaign.advertising_channel_type,
      campaign_search_term_view.search_term,
      metrics.impressions,
      metrics.clicks,
      metrics.cost_micros,
      metrics.conversions,
      metrics.conversions_value
    FROM campaign_search_term_view
    WHERE segments.date BETWEEN '${van}' AND '${tot}'
      AND metrics.clicks > 0
  `);
  return rows.map((row) => {
    const c = (row.campaign ?? {}) as Record<string, string>;
    const v = (row.campaignSearchTermView || row.campaign_search_term_view || {}) as Record<string, string>;
    const m = (row.metrics ?? {}) as Record<string, number | string>;
    const getal = (x: unknown) => Number(x ?? 0) || 0;
    return {
      campaignName: c.name || "",
      campaignType: c.advertisingChannelType || c.advertising_channel_type || "",
      searchTerm: v.searchTerm || v.search_term || "",
      impressions: getal(m.impressions),
      clicks: getal(m.clicks),
      cost: getal(m.costMicros ?? m.cost_micros) / 1_000_000,
      conversions: getal(m.conversions),
      conversionsValue: getal(m.conversionsValue ?? m.conversions_value),
    };
  }).filter((r) => r.searchTerm !== "");
}

// ── Product Performance by Month (Shopping + PMax) ────────────────────────

export interface ProductPerformanceMonthlyRow {
  date: string;
  campaignId?: string;
  campaignName: string;
  campaignType: string;
  adGroupId?: string;
  adGroupName?: string;
  productTitle: string;
  productId: string;
  /** segments.product_brand (shopping_performance_view); leeg bij een assetgroeprij of als Google het niet geeft. */
  productBrand?: string;
  productTypeL1?: string;
  productTypeL2?: string;
  productTypeL3?: string;
  productTypeL4?: string;
  productTypeL5?: string;
  customLabel0?: string;
  customLabel1?: string;
  customLabel2?: string;
  customLabel3?: string;
  customLabel4?: string;
  impressions: number;
  clicks: number;
  cost: number;
  conversions: number;
  conversionsValue: number;
}

export async function getProductPerformanceByMonth(
  credentials: GoogleAdsCredentials,
  customerId: string,
  startDate: string,
  endDate: string
): Promise<ProductPerformanceMonthlyRow[]> {
  const results: ProductPerformanceMonthlyRow[] = [];

  // Shopping campaigns
  //
  // DE PRODUCTSYNC GAF 0 RIJEN (toets van 9 december 2026, alleen SELECT): in ads_product_performance_monthly
  // en google_ads_product_performance stond bij geen enkel account één Shopping-rij, terwijl acht accounts
  // Shopping-kosten hadden van campagnes die nu actief zijn (één met zes campagnes en 4.782 in november; tien
  // andere hadden alleen kosten van gepauzeerde of verwijderde Shopping-campagnes, die deze vraag toen met
  // campaign.status = 'ENABLED' niet gaf; sinds de review van 10 december wel, zie hieronder). Elke run boekte de dataset als
  // "geslaagd, 0 rijen", ook na het eind van de lege catch hieronder (8 december): de vraag kwam dus LEEG
  // terug, zonder fout. Wat we zeker weten en hier repareren:
  //   1. Onze kant las een leeg antwoord als een leeg account. Nu toetst de sync het tegen de
  //      Shopping-kosten van dezelfde run (lib/sync/product-dekking.ts): leeg terwijl Shopping kostte is
  //      "ophalen mislukt", met een peilvraag zonder onze filters erbij (peilShoppingView), zodat de
  //      volgende run zegt OF de view zelf leeg is of onze vraag hem leeg maakt.
  //   2. campaign.status stond alleen in de WHERE. In de v23-veldreferentie van shopping_performance_view is
  //      `customer` de enige attributed resource; `campaign` en `ad_group` zijn SEGMENTING resources
  //      (developers.google.com/google-ads/api/fields/v23/shopping_performance_view, gelezen 9 december
  //      2026). Bij geographic_view, met dezelfde vorm, weigerde Google dat op 8 december met
  //      EXPECTED_REFERENCED_FIELD_IN_SELECT_CLAUSE (zie regionPerformance hieronder). Hier kwam geen fout,
  //      maar ook geen rij; campaign.status staat nu in de SELECT, zoals in de regioquery die daarna slaagde.
  // Wat NIET vaststaat zonder een live aanroep (die deze bouw niet doet): of punt 2 de lege uitkomst
  // verklaart. De peilvraag beslist dat bij de eerstvolgende sync.
  //
  // GEEN ad_group IN DE SELECT (10 december 2026). Als segmenterende resource liet ad_group Performance Max
  // weg (PMax heeft geen advertentiegroepen), en de PMax-vraag hieronder (asset_group_product_group_view) heeft
  // GEEN product-id: zijn segmenten zijn alleen netwerk, klik, conversieactie, datum en apparaat
  // (https://developers.google.com/google-ads/api/fields/v23/asset_group_product_group_view). Daardoor stond bij
  // alle 187 PMax-productrijen product_id leeg. shopping_performance_view "Provides Shopping campaign and
  // Performance Max campaign statistics aggregated at several product dimension levels"
  // (https://developers.google.com/google-ads/api/fields/v23/shopping_performance_view): zonder ad_group geeft
  // dezelfde vraag Shopping EN PMax per product, met id. campaign.advertising_channel_type zegt welke van de twee
  // (campaign is hier een segmenterende resource, dus elk campagneveld mag in de SELECT; ook in v26).
  // Prijs: de advertentiegroep bij Shopping-productrijen (ad_group_id en ad_group_name blijven leeg).
  // Zelfde aantal verzoeken.
  //
  // ALLE CAMPAGNESTATUSSEN (review van pakket 1, 10 december 2026). Sinds deze reparatie VERVANGT de sync per opgehaalde
  // maand alle productrijen van de klant (vervangMaanden in lib/sync/orchestrator.ts: anders bleven de oude
  // PMax-assetgroeprijen naast de nieuwe productrijen staan). Met campaign.status = 'ENABLED' in deze vraag (en in de
  // assetgroepvraag hieronder) wiste dat elke nacht de historie van een campagne die gepauzeerd of verwijderd werd: wat
  // hij vóór het pauzeren deed, kwam niet terug en verdween uit beide producttabellen (live 20 rijen bij 1 klant).
  // Daarom geen statusfilter meer: het venster en metrics.cost_micros > 0 begrenzen de rijen, en een gepauzeerde
  // campagne geeft voor de maanden waarin hij kostte gewoon zijn producten terug. campaign.status blijft in de SELECT
  // (segmenterende resource, zie punt 2 hierboven). De lege-antwoordcontrole (lib/sync/product-dekking.ts) blijft
  // alleen naar actieve Shopping-campagnes kijken: strenger hoeft niet, en zo vraagt een account met alleen oude
  // Shopping-kosten geen peilvraag.
  //
  // MERK (segments.product_brand, 10 december 2026). Staat in de segmentlijst van shopping_performance_view (v23 en
  // v26: https://developers.google.com/google-ads/api/fields/v23/shopping_performance_view). Was in
  // google_ads_product_performance.product_brand altijd leeg (alleen uit Merchant Center, dat wij niet lezen). Zelfde
  // verzoek, 0 operaties.
  try {
    const rows = await queryGoogleAds(credentials, customerId, `
      SELECT
        campaign.id,
        campaign.name,
        campaign.status,
        campaign.advertising_channel_type,
        segments.product_title,
        segments.product_item_id,
        segments.product_brand,
        segments.product_type_l1,
        segments.product_type_l2,
        segments.product_type_l3,
        segments.product_type_l4,
        segments.product_type_l5,
        segments.product_custom_attribute0,
        segments.product_custom_attribute1,
        segments.product_custom_attribute2,
        segments.product_custom_attribute3,
        segments.product_custom_attribute4,
        segments.month,
        metrics.impressions,
        metrics.clicks,
        metrics.cost_micros,
        metrics.conversions,
        metrics.conversions_value
      FROM shopping_performance_view
      WHERE segments.date BETWEEN '${startDate}' AND '${endDate}'
        AND metrics.cost_micros > 0
      ORDER BY metrics.cost_micros DESC
    `);

    for (const row of rows) {
      const c = row.campaign as Record<string, string>;
      const ag = (row.adGroup || row.ad_group) as Record<string, string> | undefined;
      const s = row.segments as Record<string, string>;
      const m = row.metrics as Record<string, number>;
      results.push({
        date: s.month,
        campaignId: c.id || "",
        campaignName: c.name || "",
        // PERFORMANCE_MAX of SHOPPING uit de campagne; zonder het veld (een antwoord van vóór deze vraag) Shopping.
        campaignType: c.advertisingChannelType || c.advertising_channel_type || "SHOPPING",
        adGroupId: ag?.id || "",
        adGroupName: ag?.name || "",
        productTitle: s.productTitle || s.product_title || "(onbekend)",
        productId: s.productItemId || s.product_item_id || "",
        productBrand: s.productBrand || s.product_brand || "",
        productTypeL1: s.productTypeL1 || s.product_type_l1 || "",
        productTypeL2: s.productTypeL2 || s.product_type_l2 || "",
        productTypeL3: s.productTypeL3 || s.product_type_l3 || "",
        productTypeL4: s.productTypeL4 || s.product_type_l4 || "",
        productTypeL5: s.productTypeL5 || s.product_type_l5 || "",
        customLabel0: s.productCustomAttribute0 || s.product_custom_attribute0 || "",
        customLabel1: s.productCustomAttribute1 || s.product_custom_attribute1 || "",
        customLabel2: s.productCustomAttribute2 || s.product_custom_attribute2 || "",
        customLabel3: s.productCustomAttribute3 || s.product_custom_attribute3 || "",
        customLabel4: s.productCustomAttribute4 || s.product_custom_attribute4 || "",
        impressions: m.impressions || 0,
        clicks: m.clicks || 0,
        cost: (m.costMicros || m.cost_micros || 0) / 1_000_000,
        conversions: m.conversions || 0,
        conversionsValue: m.conversionsValue || m.conversions_value || 0,
      });
    }
  } catch (e) {
    // Hier stond een lege catch met alleen een commentaar: in de maandrun van 8 december leverde deze query 0
    // rijen terwijl zes Shopping-campagnes 16,6% van de spend draaiden, en de analyse zei toen
    // "Herstel Merchant Center koppeling". Een mislukte query is een datagat van ons, geen leeg account.
    recordFetchFailure("getProductPerformanceByMonth", e);
  }

  // PMax per assetgroep, uit de listinggroepen (asset_group_product_group_view). Alleen nog als TERUGVAL: voor een
  // PMax-campagne en maand waarvoor shopping_performance_view hierboven producten gaf, telt deze vraag niet mee
  // (anders dubbel). Zelfde verzoek als altijd, met de ids erbij: zonder campaign.id en asset_group.id was de
  // sleutel in google_ads_product_performance (klant, datum, campagne, adgroep, product) voor elke listinggroep
  // van een assetgroep dezelfde, en hield dedup() de LAATSTE rij van een op kosten aflopende lijst: de
  // goedkoopste listinggroep. Nu per assetgroep opgeteld (pmaxAssetgroepRijen), alleen over de bladeren
  // (UNIT_INCLUDED): een SUBDIVISION is het totaal van zijn kinderen en zou dubbel tellen
  // (https://developers.google.com/google-ads/api/fields/v23/asset_group_listing_group_filter, type).
  const assetgroepRijen: Record<string, unknown>[] = [];
  try {
    const rows = await queryGoogleAds(credentials, customerId, `
      SELECT
        campaign.id,
        campaign.name,
        asset_group.id,
        asset_group.name,
        asset_group_listing_group_filter.id,
        asset_group_listing_group_filter.type,
        segments.month,
        metrics.impressions,
        metrics.clicks,
        metrics.cost_micros,
        metrics.conversions,
        metrics.conversions_value
      FROM asset_group_product_group_view
      WHERE segments.date BETWEEN '${startDate}' AND '${endDate}'
        AND metrics.cost_micros > 0
      ORDER BY metrics.cost_micros DESC
    `);

    assetgroepRijen.push(...rows);
  } catch (e) { recordFetchFailure("getProductPerformanceByMonth", e); }

  return [...results, ...pmaxAssetgroepRijen(assetgroepRijen, results)];
}

/**
 * De PMax-rijen per assetgroep en maand uit asset_group_product_group_view: opgeteld over de bladeren van de
 * listinggroepboom (UNIT_INCLUDED; een rij zonder type telt mee), en alleen voor een campagne en maand waarvoor
 * de productvraag GEEN PMax-producten gaf (anders dubbel). productId leeg: dit is een assetgroep, geen product.
 * Puur; getest in lib/sync/__sync_reparaties_test.ts.
 */
export function pmaxAssetgroepRijen(rows: readonly Record<string, unknown>[], producten: readonly ProductPerformanceMonthlyRow[]): ProductPerformanceMonthlyRow[] {
  const metProducten = new Set(producten.filter((p) => p.campaignType === "PERFORMANCE_MAX").map((p) => `${p.campaignId}|${p.date}`));
  const per = new Map<string, ProductPerformanceMonthlyRow>();
  for (const row of rows) {
    const c = (row.campaign ?? {}) as Record<string, string>;
    const ag = (row.assetGroup || row.asset_group || {}) as Record<string, string>;
    const lg = (row.assetGroupListingGroupFilter || row.asset_group_listing_group_filter || {}) as Record<string, string>;
    const s = (row.segments ?? {}) as Record<string, string>;
    const m = (row.metrics ?? {}) as Record<string, number | string>;
    const type = String(lg.type ?? "");
    if (type && type !== "UNIT_INCLUDED") continue;
    if (metProducten.has(`${c.id || ""}|${s.month}`)) continue;
    const sleutel = `${c.id || c.name || ""}|${ag.id || ag.name || ""}|${s.month}`;
    let doel = per.get(sleutel);
    if (!doel) {
      doel = {
        date: s.month, campaignId: c.id || "", campaignName: c.name || "", campaignType: "PERFORMANCE_MAX",
        adGroupId: ag.id || "", adGroupName: ag.name || "", productTitle: ag.name || "(asset group)", productId: "",
        impressions: 0, clicks: 0, cost: 0, conversions: 0, conversionsValue: 0,
      };
      per.set(sleutel, doel);
    }
    doel.impressions += Number(m.impressions || 0);
    doel.clicks += Number(m.clicks || 0);
    doel.cost += Number(m.costMicros || m.cost_micros || 0) / 1_000_000;
    doel.conversions += Number(m.conversions || 0);
    doel.conversionsValue += Number(m.conversionsValue || m.conversions_value || 0);
  }
  return [...per.values()].sort((a, b) => b.cost - a.cost);
}

/**
 * De peilvraag van de productsync (lib/sync/product-dekking.ts): één verzoek, alleen als de productvraag
 * LEEG terugkwam terwijl de Shopping-campagnes van dezelfde run kosten hadden. Zonder onze filters (geen
 * campaign.status, geen kosten > 0), zonder productsegmenten en zonder advertentiegroep, LIMIT 1. Geeft hij
 * een rij, dan maakt onze vraag de view leeg; geeft hij er geen, dan is de view zelf leeg voor dit account
 * (aan de kant van Google of van de Merchant Center-koppeling). Gooit nooit: de uitkomst gaat in de melding.
 * Kost één operatie per Shopping-account per run, en alleen zolang de productvraag leeg blijft.
 */
export async function peilShoppingView(
  credentials: GoogleAdsCredentials,
  customerId: string,
  startDate: string,
  endDate: string,
): Promise<{ rijen: number } | { fout: string }> {
  try {
    const rows = await queryGoogleAds(credentials, customerId, `
      SELECT
        campaign.id,
        metrics.impressions
      FROM shopping_performance_view
      WHERE segments.date BETWEEN '${startDate}' AND '${endDate}'
      LIMIT 1
    `);
    return { rijen: rows.length };
  } catch (e) {
    return { fout: e instanceof Error ? e.message : String(e) };
  }
}

// ── Pakket 1 (stap 3 van het sync-advies, 10 december 2026): vier vragen erbij ──────────────────────────────────────
//
// De rekenregel: één Search- of SearchStream-verzoek is één operatie, ongeacht het aantal velden of rijen
// (https://developers.google.com/google-ads/api/docs/best-practices/quotas). Elk van deze vragen kost dus één operatie
// per account per keer dat hij draait; wanneer dat is, staat in de kop van lib/sync/pakket1.ts en lib/sync/quotum.ts.
// De mappers staan in lib/api/google-ads-stand.ts (puur). Gooien bij een fout: de sync vangt het en meldt de dataset.

/**
 * De volledige zoekwoordinventaris (wekelijks): ALLE zoekwoorden, ook zonder vertoningen, ZONDER segment (een
 * gesegmenteerde vraag laat entiteiten zonder cijfers weg, "even when you select only resource attributes":
 * https://developers.google.com/google-ads/api/docs/reporting/zero-metrics). quality_info is de stand van vandaag
 * (ATTRIBUTE); de maandreeks komt uit metrics.historical_* in getKeywordPerformanceByMonth. Velden:
 * https://developers.google.com/google-ads/api/fields/v23/ad_group_criterion (ook in v26).
 */
export async function getZoekwoordInventaris(credentials: GoogleAdsCredentials, customerId: string): Promise<ZoekwoordStand[]> {
  const rows = await queryGoogleAds(credentials, customerId, `
    SELECT
      campaign.id,
      campaign.name,
      campaign.status,
      ad_group.id,
      ad_group.name,
      ad_group.status,
      ad_group_criterion.criterion_id,
      ad_group_criterion.keyword.text,
      ad_group_criterion.keyword.match_type,
      ad_group_criterion.status,
      ad_group_criterion.system_serving_status,
      ad_group_criterion.approval_status,
      ad_group_criterion.primary_status,
      ad_group_criterion.primary_status_reasons,
      ad_group_criterion.quality_info.quality_score,
      ad_group_criterion.quality_info.creative_quality_score,
      ad_group_criterion.quality_info.post_click_quality_score,
      ad_group_criterion.quality_info.search_predicted_ctr
    FROM ad_group_criterion
    WHERE ad_group_criterion.type = 'KEYWORD'
      AND ad_group_criterion.negative = FALSE
      AND ad_group_criterion.status != 'REMOVED'
      AND ad_group.status != 'REMOVED'
      AND campaign.status != 'REMOVED'
  `);
  return rows.map(zoekwoordStandUitRij).filter((z): z is ZoekwoordStand => z !== null);
}

/**
 * De doelgroeplijsten van het account (wekelijks): soort, grootte voor Search en Display, lidmaatschap, looptijd.
 * Geen leden en geen gegevens van personen: user_list geeft alleen de lijst. Velden:
 * https://developers.google.com/google-ads/api/fields/v23/user_list (ook in v26).
 */
export async function getDoelgroeplijsten(credentials: GoogleAdsCredentials, customerId: string): Promise<DoelgroeplijstStand[]> {
  const rows = await queryGoogleAds(credentials, customerId, `
    SELECT
      user_list.id,
      user_list.name,
      user_list.type,
      user_list.size_for_search,
      user_list.size_for_display,
      user_list.membership_status,
      user_list.membership_life_span,
      user_list.eligible_for_search,
      user_list.eligible_for_display,
      user_list.account_user_list_status
    FROM user_list
  `);
  return rows.map(doelgroeplijstUitRij).filter((l): l is DoelgroeplijstStand => l !== null);
}

/**
 * De productcatalogus uit Google Ads (wekelijks, alleen voor een account met Shopping of Performance Max; vervangt de
 * prijsvraag van elke nacht). Account scope (geen filter op campagne): "All products from the linked Google Merchant
 * Center accounts are returned". Geen datumsegment (UNSUPPORTED_DATE_SEGMENTATION), wel een datum in de WHERE: de
 * cijfers zijn het totaal over [van, tot], en een filter in de WHERE segmenteert niet, dus producten zonder
 * vertoningen blijven erin (zero-metrics-pagina). LIVE NIET NAGEKEKEN: of shopping_product die nulrijen werkelijk
 * teruggeeft; de lezer noemt "zonder vertoningen" daarom alleen als er ook producten MET vertoningen zijn. Velden:
 * https://developers.google.com/google-ads/api/fields/v23/shopping_product (ook in v26; geen gtin of mpn).
 */
export async function getShoppingProducten(credentials: GoogleAdsCredentials, customerId: string, van: string, tot: string): Promise<ProductStand[]> {
  const rows = await queryGoogleAds(credentials, customerId, `
    SELECT
      shopping_product.item_id,
      shopping_product.title,
      shopping_product.brand,
      shopping_product.price_micros,
      shopping_product.currency_code,
      shopping_product.status,
      shopping_product.issues,
      shopping_product.custom_attribute0,
      shopping_product.custom_attribute1,
      shopping_product.custom_attribute2,
      shopping_product.custom_attribute3,
      shopping_product.custom_attribute4,
      shopping_product.product_type_level1,
      shopping_product.product_type_level2,
      shopping_product.availability,
      shopping_product.channel,
      shopping_product.feed_label,
      shopping_product.merchant_center_id,
      metrics.impressions,
      metrics.clicks,
      metrics.cost_micros,
      metrics.conversions,
      metrics.conversions_value
    FROM shopping_product
    WHERE segments.date BETWEEN '${van}' AND '${tot}'
  `);
  return eenRijPerProduct(rows.map(productStandUitRij).filter((p): p is ProductStand => p !== null));
}

/**
 * De zoektermen van Performance Max MET kosten (elke nacht, alleen bij een actieve PMax-campagne): de
 * zoektermcategorieën (campaign_search_term_insight) leveren geen kosten. campaign_search_term_view heeft
 * metrics.cost_micros, conversions en conversions_value, en segments.month; "If keyword-related segments are used,
 * Performance Max data will be excluded from the results": daarom geen zoekwoordsegment.
 * https://developers.google.com/google-ads/api/fields/v23/campaign_search_term_view (ook in v26). Alleen het venster
 * dat we bewaren (de vorige en de lopende maand; snoeiregel van migratie 077, uitgebreid in 135).
 */
export async function getPmaxZoektermenByMonth(credentials: GoogleAdsCredentials, customerId: string, van: string, tot: string): Promise<PmaxZoektermRij[]> {
  const rows = await queryGoogleAds(credentials, customerId, `
    SELECT
      campaign.id,
      campaign.name,
      campaign_search_term_view.search_term,
      segments.month,
      metrics.impressions,
      metrics.clicks,
      metrics.cost_micros,
      metrics.conversions,
      metrics.conversions_value
    FROM campaign_search_term_view
    WHERE segments.date BETWEEN '${van}' AND '${tot}'
      AND campaign.advertising_channel_type = 'PERFORMANCE_MAX'
      AND metrics.impressions > 0
  `);
  return rows.map(pmaxZoektermUitRij).filter((r): r is PmaxZoektermRij => r !== null);
}

export interface CheckoutFunnelRow {
  date: string;
  campaignId: string;
  campaignName: string;
  device: string;
  addToCartCount: number;
  addToCartValue: number;
  beginCheckoutCount: number;
  beginCheckoutValue: number;
  purchaseCount: number;
  purchaseValue: number;
}

/**
 * Per positie de Google-conversieacties die hem tellen (client_settings.checkout_action_map). Een
 * lijst sinds de conversietrechter in de instellingen meerdere acties per stap toelaat; een losse
 * naam (de oude vorm) blijft werken. Een positie zonder acties telt de actie die zo heet.
 */
export type CheckoutActieMap = Partial<Record<CheckoutPositie, string | string[]>>;

export type CheckoutPositie = "add_to_cart" | "begin_checkout" | "purchase";
const CHECKOUT_POSITIES: readonly CheckoutPositie[] = ["add_to_cart", "begin_checkout", "purchase"];

/**
 * Per actienaam de positie die hem telt, de naam zoals hij is opgeslagen (de query vraagt hem zo
 * op). De eerste positie wint als een naam bij twee posities staat, ook in andere hoofdletters.
 */
export function checkoutActiesPerPositie(actionMap?: CheckoutActieMap | null): Map<string, CheckoutPositie> {
  const uit = new Map<string, CheckoutPositie>();
  const gezien = new Set<string>();
  for (const p of CHECKOUT_POSITIES) {
    const ruw = actionMap?.[p];
    const namen = (Array.isArray(ruw) ? ruw : typeof ruw === "string" ? [ruw] : [])
      .filter((n): n is string => typeof n === "string" && n.trim() !== "");
    for (const n of namen.length ? namen : [p]) {
      if (gezien.has(n.toLowerCase())) continue;
      gezien.add(n.toLowerCase());
      uit.set(n, p);
    }
  }
  return uit;
}

/** Een actienaam als GAQL-tekst: een enkel aanhalingsteken in een naam brak de query. */
const gaqlTekst = (n: string) => `'${n.split("\\").join("\\\\").split("'").join("\\'")}'`;

/** De rijen van de API per campagne, periode en apparaat opgeteld per positie. Zuiver, voor de test. */
export function checkoutRijenUit(
  rows: readonly Record<string, unknown>[],
  perActie: ReadonlyMap<string, CheckoutPositie>,
  segment: "month" | "date",
): CheckoutFunnelRow[] {
  const zonderHoofdletters = new Map([...perActie].map(([n, p]) => [n.toLowerCase(), p] as const));
  const bucket = new Map<string, CheckoutFunnelRow>();
  for (const row of rows) {
    const c = (row.campaign ?? {}) as Record<string, string>;
    const s = (row.segments ?? {}) as Record<string, string>;
    const m = (row.metrics ?? {}) as Record<string, number>;
    const datum = segment === "month" ? s.month : s.date;
    // De naam in de API heeft zijn eigen hoofdletters; de vergelijking gaat zonder.
    const positie = zonderHoofdletters.get(String(s.conversionActionName || s.conversion_action_name || "").toLowerCase());
    if (!datum || !positie) continue;
    const key = `${c.id}::${datum}::${s.device || "UNSPECIFIED"}`;
    const existing = bucket.get(key) || {
      date: datum, campaignId: c.id || "", campaignName: c.name || "", device: s.device || "UNSPECIFIED",
      addToCartCount: 0, addToCartValue: 0, beginCheckoutCount: 0, beginCheckoutValue: 0, purchaseCount: 0, purchaseValue: 0,
    };
    const aantal = m.conversions || 0;
    const waarde = m.conversionsValue || m.conversions_value || 0;
    if (positie === "add_to_cart") { existing.addToCartCount += aantal; existing.addToCartValue += waarde; }
    else if (positie === "begin_checkout") { existing.beginCheckoutCount += aantal; existing.beginCheckoutValue += waarde; }
    else { existing.purchaseCount += aantal; existing.purchaseValue += waarde; }
    bucket.set(key, existing);
  }
  return Array.from(bucket.values());
}

async function getCheckoutFunnel(
  credentials: GoogleAdsCredentials,
  customerId: string,
  startDate: string,
  endDate: string,
  actionMap: CheckoutActieMap | undefined,
  segment: "month" | "date",
  bron: string,
): Promise<CheckoutFunnelRow[]> {
  const perActie = checkoutActiesPerPositie(actionMap);
  try {
    const rows = await queryGoogleAds(credentials, customerId, `
      SELECT
        campaign.id,
        campaign.name,
        segments.${segment},
        segments.device,
        segments.conversion_action_name,
        metrics.conversions,
        metrics.conversions_value
      FROM campaign
      WHERE segments.date BETWEEN '${startDate}' AND '${endDate}'
        AND segments.conversion_action_name IN (${[...perActie.keys()].map(gaqlTekst).join(", ")})
    `);
    return checkoutRijenUit(rows as Record<string, unknown>[], perActie, segment);
  } catch (e) { recordFetchFailure(bron, e); return []; }
}

export async function getCheckoutFunnelByMonth(
  credentials: GoogleAdsCredentials,
  customerId: string,
  startDate: string,
  endDate: string,
  actionMap?: CheckoutActieMap
): Promise<CheckoutFunnelRow[]> {
  return getCheckoutFunnel(credentials, customerId, startDate, endDate, actionMap, "month", "getCheckoutFunnelByMonth");
}

/**
 * Dezelfde stappen per dag (segments.date), voor google_ads_checkout_funnel_daily (migratie 111).
 * De dagsync van het dagmodel schrijft die tabel, samen met de andere dagtabellen van migratie 111
 * en na dezelfde controle of ze bestaan; deze vraag is daarvoor, met dezelfde kaart als per maand.
 */
export async function getCheckoutFunnelByDay(
  credentials: GoogleAdsCredentials,
  customerId: string,
  startDate: string,
  endDate: string,
  actionMap?: CheckoutActieMap
): Promise<CheckoutFunnelRow[]> {
  return getCheckoutFunnel(credentials, customerId, startDate, endDate, actionMap, "date", "getCheckoutFunnelByDay");
}

// ── Device Performance by Month ───────────────────────────────────────────

export interface DevicePerformanceRow {
  date: string;
  device: string;
  campaignId: string | null;
  campaignName: string | null;
  impressions: number;
  clicks: number;
  cost: number;
  conversions: number;
  conversionsValue: number;
}

export async function getDevicePerformanceByMonth(
  credentials: GoogleAdsCredentials,
  customerId: string,
  startDate: string,
  endDate: string
): Promise<DevicePerformanceRow[]> {
  const results: DevicePerformanceRow[] = [];

  // Account-level device breakdown
  try {
    const rows = await queryGoogleAds(credentials, customerId, `
      SELECT
        segments.device,
        segments.month,
        metrics.impressions,
        metrics.clicks,
        metrics.cost_micros,
        metrics.conversions,
        metrics.conversions_value
      FROM customer
      WHERE segments.date BETWEEN '${startDate}' AND '${endDate}'
    `);

    for (const row of rows) {
      const s = row.segments as Record<string, string>;
      const m = row.metrics as Record<string, number>;
      results.push({
        date: s.month,
        device: s.device || "UNSPECIFIED",
        campaignId: null,
        campaignName: null,
        impressions: m.impressions || 0,
        clicks: m.clicks || 0,
        cost: (m.costMicros || m.cost_micros || 0) / 1_000_000,
        conversions: m.conversions || 0,
        conversionsValue: m.conversionsValue || m.conversions_value || 0,
      });
    }
  } catch (e) {
    // Niet stil (kettingtest, G-c3): faalt een van de twee vragen, dan is het resultaat half en
    // mag de dataset niet als volledig geschreven worden. syncDataset schrijft dan niets.
    recordFetchFailure("getDevicePerformanceByMonth", e);
  }

  // Campaign-level device breakdown
  try {
    const rows = await queryGoogleAds(credentials, customerId, `
      SELECT
        campaign.id,
        campaign.name,
        segments.device,
        segments.month,
        metrics.impressions,
        metrics.clicks,
        metrics.cost_micros,
        metrics.conversions,
        metrics.conversions_value
      FROM campaign
      WHERE segments.date BETWEEN '${startDate}' AND '${endDate}'
        AND metrics.cost_micros > 0
    `);

    for (const row of rows) {
      const c = row.campaign as Record<string, string>;
      const s = row.segments as Record<string, string>;
      const m = row.metrics as Record<string, number>;
      results.push({
        date: s.month,
        device: s.device || "UNSPECIFIED",
        campaignId: c.id || null,
        campaignName: c.name || null,
        impressions: m.impressions || 0,
        clicks: m.clicks || 0,
        cost: (m.costMicros || m.cost_micros || 0) / 1_000_000,
        conversions: m.conversions || 0,
        conversionsValue: m.conversionsValue || m.conversions_value || 0,
      });
    }
  } catch (e) {
    recordFetchFailure("getDevicePerformanceByMonth", e);
  }

  return results;
}

// ── Geographic Performance by Month ───────────────────────────────────────

export interface GeoPerformanceRow {
  date: string;
  campaignId: string;
  campaignName: string;
  countryCode: string;
  regionName: string;
  geoTargetId: string;
  impressions: number;
  clicks: number;
  cost: number;
  conversions: number;
  conversionsValue: number;
}

export function getGeoPerformanceByMonth(
  credentials: GoogleAdsCredentials,
  customerId: string,
  startDate: string,
  endDate: string
): Promise<GeoPerformanceRow[]> {
  return geoPerformance(credentials, customerId, startDate, endDate, "month");
}

/** Landcijfers per dag (ads_country_daily, migratie 111): dezelfde vraag, `date` is de dag. */
export function getGeoPerformanceByDay(
  credentials: GoogleAdsCredentials,
  customerId: string,
  startDate: string,
  endDate: string
): Promise<GeoPerformanceRow[]> {
  return geoPerformance(credentials, customerId, startDate, endDate, "date");
}

async function geoPerformance(
  credentials: GoogleAdsCredentials,
  customerId: string,
  startDate: string,
  endDate: string,
  segment: "month" | "date",
): Promise<GeoPerformanceRow[]> {
  const bron = segment === "month" ? "getGeoPerformanceByMonth" : "getGeoPerformanceByDay";
  try {
    const rows = await queryGoogleAds(credentials, customerId, `
      SELECT
        campaign.id,
        campaign.name,
        campaign.status,
        geographic_view.country_criterion_id,
        geographic_view.location_type,
        segments.${segment},
        metrics.impressions,
        metrics.clicks,
        metrics.cost_micros,
        metrics.conversions,
        metrics.conversions_value
      FROM geographic_view
      WHERE segments.date BETWEEN '${startDate}' AND '${endDate}'
        AND geographic_view.location_type = 'LOCATION_OF_PRESENCE'
        AND metrics.impressions > 0
      ORDER BY metrics.cost_micros DESC
    `);

    // Debug: log first row to see actual API response structure
    if (rows.length > 0) {
      console.log(`[${bron}] Total rows:`, rows.length);
      console.log(`[${bron}] First raw row:`, JSON.stringify(rows[0], null, 2));
    } else {
      console.log(`[${bron}] No rows returned from API`);
    }

    const CRITERION_TO_COUNTRY: Record<number, string> = {
      2276: "DE", 2528: "NL", 2250: "FR", 2840: "US", 2826: "GB",
      2724: "ES", 2380: "IT", 2056: "BE", 2040: "AT", 2756: "CH",
      2620: "PT", 2616: "PL", 2752: "SE", 2208: "DK", 2578: "NO",
      2246: "FI", 2372: "IE", 2442: "LU", 2124: "CA", 2036: "AU",
    };

    const countryCounts = new Map<string, number>();

    const result = rows.map((row) => {
      const c = row.campaign as Record<string, string>;
      const gv = (row.geographicView || row.geographic_view || {}) as Record<string, unknown>;
      const s = row.segments as Record<string, string>;
      const m = row.metrics as Record<string, number>;

      // Try multiple possible field names and formats for country_criterion_id
      const rawCriterionId = gv.countryCriterionId ?? gv.country_criterion_id ?? "";
      let parsedCriterionId: number;

      if (typeof rawCriterionId === "number") {
        // Direct number (e.g., 2528)
        parsedCriterionId = rawCriterionId;
      } else {
        const rawStr = String(rawCriterionId);
        if (rawStr.includes("/")) {
          // Resource path (e.g., "geoTargetConstants/2528")
          parsedCriterionId = parseInt(rawStr.split("/").pop() || "0", 10);
        } else {
          // Numeric string (e.g., "2528")
          parsedCriterionId = parseInt(rawStr || "0", 10);
        }
      }

      const countryCode = CRITERION_TO_COUNTRY[parsedCriterionId] || "";
      countryCounts.set(countryCode || "(empty)", (countryCounts.get(countryCode || "(empty)") ?? 0) + 1);

      return {
        date: s[segment],
        campaignId: c.id || "",
        campaignName: c.name || "",
        countryCode,
        // BEWUST LEEG. Hier stond `gv.locationType`, en dat is geographic_view.location_type:
        // het geo-doeltype van Google, dat door de WHERE hierboven altijd "LOCATION_OF_PRESENCE"
        // is. Die waarde belandde in de regiokolom van ads_region_monthly, waardoor 118 rijen een
        // constante string als staatsnaam droegen en de VS-drilldown op de kaart nooit iets vond.
        // geographic_view geeft alleen het LAND; de staat komt uit getRegionPerformanceByMonth.
        regionName: "",
        geoTargetId: String(parsedCriterionId || rawCriterionId || ""),
        impressions: Number(m.impressions || 0),
        clicks: Number(m.clicks || 0),
        cost: Number(m.costMicros || m.cost_micros || 0) / 1_000_000,
        conversions: Number(m.conversions || 0),
        conversionsValue: Number(m.conversionsValue || m.conversions_value || 0),
      };
    });

    // Log country distribution
    console.log(`[${bron}] Country distribution:`, Object.fromEntries(countryCounts));

    return result;
  } catch (err) {
    // Beide vragen noteren hun fout. De maandvraag logde tot de kettingtest (december 2026, G-c6)
    // alleen, en dan telden ads_geo_performance_monthly en de vier landtabellen als "geslaagd, 0
    // rijen" en zei de dimensiebeschikbaarheid "niet beschikbaar" in plaats van "sync mislukt".
    recordFetchFailure(bron, err);
    return [];
  }
}

// ── Region (VS-staten) Performance by Month ───────────────────────────────
//
// geographic_view geeft per rij alleen het land. De staat zit in `segments.geo_target_state`, en
// dat levert een resource-naam op (geoTargetConstants/21137) — geen leesbare naam. Die moet in
// een tweede query opgelost worden tegen geo_target_constant. Vandaar twee stappen; de vertaling
// zelf staat in lib/geo/region-rows.ts en is daar los getest.

export interface RegionPerformanceResult {
  rows: RuweRegioRij[];
  labels: Map<string, GeoDoelLabel>;
}

/** Batchgrootte voor de tweede query. GAQL-IN-lijsten worden onhandelbaar lang bij honderden ids. */
const GEO_LABEL_BATCH = 200;

/**
 * Staatnamen die een run al heeft opgezocht (resource_name -> label). Geef dezelfde Map mee aan de
 * maand- en alle dagaanroepen van één run: dan zoekt geo_target_constant alleen namen op die nog niet
 * bekend zijn. Zonder werd per maandstuk van de dagsync opnieuw dezelfde set staten opgezocht, één
 * operatie extra per stuk; in de regio-inhaalslag na 8 december 2026 (37 maanden per klant) verdubbelde
 * dat de kosten (zie de kop van lib/sync/quotum.ts). De namen van geo-doelen zijn vaste constanten.
 */
export type StaatLabelCache = Map<string, GeoDoelLabel>;

export function getRegionPerformanceByMonth(
  credentials: GoogleAdsCredentials,
  customerId: string,
  startDate: string,
  endDate: string,
  cache?: StaatLabelCache,
): Promise<RegionPerformanceResult> {
  return regionPerformance(credentials, customerId, startDate, endDate, "month", cache);
}

/** Staten per dag (ads_region_daily, migratie 111). In de ruwe rijen draagt `month` dan de dag. */
export function getRegionPerformanceByDay(
  credentials: GoogleAdsCredentials,
  customerId: string,
  startDate: string,
  endDate: string,
  cache?: StaatLabelCache,
): Promise<RegionPerformanceResult> {
  return regionPerformance(credentials, customerId, startDate, endDate, "date", cache);
}

async function regionPerformance(
  credentials: GoogleAdsCredentials,
  customerId: string,
  startDate: string,
  endDate: string,
  segment: "month" | "date",
  cache?: StaatLabelCache,
): Promise<RegionPerformanceResult> {
  try {
    // campaign.status en geographic_view.location_type staan in de SELECT omdat ze in de WHERE staan.
    // Live (8 december 2026, sync_runs dataset_results, request-id uTM4NaLOxblBt9TkrDuWbQ en andere)
    // weigerde Google deze query zonder: "queryError.EXPECTED_REFERENCED_FIELD_IN_SELECT_CLAUSE: The
    // following field must be present in SELECT clause: 'campaign.status'" (v23 QueryError:
    // "Fields used in WHERE or ORDER BY clauses are missing from the SELECT clause",
    // developers.google.com/google-ads/api/reference/rpc/v23/QueryErrorEnum.QueryError).
    //
    // WAAROM HIER EN NIET BIJ DE ANDERE QUERIES. In de v23-veldreferentie van geographic_view
    // (developers.google.com/google-ads/api/fields/v23/geographic_view) is `customer` de enige
    // "attributed resource"; `campaign` staat daar alleen als SEGMENTING resource. Een veld van een
    // segmenterende resource in de WHERE moet ook in de SELECT staan; bij de zo'n veertig andere queries
    // in dit bestand die op campaign.status filteren zonder hem te selecteren (FROM campaign, ad_group,
    // keyword_view, ad_group_audience_view, group_placement_view) is campaign een attributed resource of
    // de resource zelf, en die slaagden in dezelfde runs. Dezelfde vorm (campaign als segmenterende
    // resource, campaign.status alleen in de WHERE) staat verder alleen bij shopping_performance_view
    // (getProductGroupPerformance en getProductPerformanceByMonth). De laatste (ads_product_performance_monthly)
    // "slaagde" live 35/35 met 194 rijen, maar dat waren allemaal PMax-rijen uit de assetgroepen: de Shopping-vraag
    // gaf bij elk account 0 rijen (toets van 9 december 2026). Sindsdien staat campaign.status daar ook in de
    // SELECT, en meldt de sync een leeg antwoord naast Shopping-kosten als mislukt (lib/sync/product-dekking.ts).
    //
    // De geo-query hierboven op dezelfde view (zelfde WHERE) slaagde wel: die heeft campaign.status en
    // geographic_view.location_type allebei al in de SELECT. location_type staat hier daarom ook in de
    // SELECT, zoals in die geslaagde query: de melding noemde alleen het eerste ontbrekende veld. Geen
    // van beide splitst rijen: campaign.id staat al in de SELECT, en de WHERE zet location_type op één waarde.
    const rows = await queryGoogleAds(credentials, customerId, `
      SELECT
        campaign.id,
        campaign.name,
        campaign.status,
        geographic_view.location_type,
        segments.geo_target_state,
        segments.${segment},
        metrics.impressions,
        metrics.clicks,
        metrics.cost_micros,
        metrics.conversions,
        metrics.conversions_value
      FROM geographic_view
      WHERE segments.date BETWEEN '${startDate}' AND '${endDate}'
        AND geographic_view.location_type = 'LOCATION_OF_PRESENCE'
        AND metrics.impressions > 0
    `);

    const ruw: RuweRegioRij[] = rows.map((row) => {
      const c = (row.campaign ?? {}) as Record<string, string>;
      const s = (row.segments ?? {}) as Record<string, string>;
      const m = (row.metrics ?? {}) as Record<string, number>;
      return {
        month: s[segment] ?? "",
        campaignId: c.id ?? "",
        campaignName: c.name ?? "",
        geoTargetState: String(s.geoTargetState ?? s.geo_target_state ?? ""),
        impressions: Number(m.impressions || 0),
        clicks: Number(m.clicks || 0),
        cost: Number(m.costMicros || m.cost_micros || 0) / 1_000_000,
        conversions: Number(m.conversions || 0),
        conversionsValue: Number(m.conversionsValue || m.conversions_value || 0),
      };
    });

    // Twee queries, één bron in de foutverzamelaar: zeg in de melding WELKE faalde. De live 400 van 8
    // december 2026 zat in de eerste (campaign.status ontbrak in de SELECT, zie hierboven); de leesbare
    // foutkern (lib/api/google-ads-fout.ts) liet dat zien.
    let labels: Map<string, GeoDoelLabel>;
    try {
      const namen = [...new Set(ruw.map((r) => r.geoTargetState).filter(Boolean))];
      // Alleen wat deze run nog niet opzocht (StaatLabelCache); zonder cache alles, zoals voorheen.
      const onbekend = cache ? namen.filter((n) => !cache.has(n)) : namen;
      const nieuw = onbekend.length > 0 ? await resolveGeoTargets(credentials, customerId, onbekend) : new Map<string, GeoDoelLabel>();
      if (cache) for (const [k, v] of nieuw) cache.set(k, v);
      labels = new Map(namen.flatMap((n): [string, GeoDoelLabel][] => {
        const l = nieuw.get(n) ?? cache?.get(n);
        return l ? [[n, l]] : [];
      }));
    } catch (e) {
      throw new Error(`staatnamen (FROM geo_target_constant): ${e instanceof Error ? e.message : String(e)}`);
    }
    return { rows: ruw, labels };
  } catch (err) {
    // Ook de maandvraag noteert zijn fout (kettingtest, zie de geo-vraag hierboven).
    recordFetchFailure(segment === "date" ? "getRegionPerformanceByDay" : "getRegionPerformanceByMonth", err);
    return { rows: [], labels: new Map() };
  }
}

/** Resource-namen van geo-doelen oplossen naar naam + landcode. */
async function resolveGeoTargets(
  credentials: GoogleAdsCredentials,
  customerId: string,
  resourceNames: string[]
): Promise<Map<string, GeoDoelLabel>> {
  const uit = new Map<string, GeoDoelLabel>();
  for (let i = 0; i < resourceNames.length; i += GEO_LABEL_BATCH) {
    const batch = resourceNames.slice(i, i + GEO_LABEL_BATCH);
    const lijst = batch.map((r) => `'${r}'`).join(", ");
    const rows = await queryGoogleAds(credentials, customerId, `
      SELECT
        geo_target_constant.resource_name,
        geo_target_constant.name,
        geo_target_constant.country_code
      FROM geo_target_constant
      WHERE geo_target_constant.resource_name IN (${lijst})
    `);
    for (const row of rows) {
      const g = (row.geoTargetConstant ?? row.geo_target_constant ?? {}) as Record<string, string>;
      const naam = g.resourceName ?? g.resource_name;
      if (!naam) continue;
      uit.set(naam, { name: g.name ?? "", countryCode: (g.countryCode ?? g.country_code ?? "").toUpperCase() });
    }
  }
  return uit;
}

// ── Network Performance by Month ──────────────────────────────────────────

export interface NetworkPerformanceRow {
  date: string;
  networkType: string;
  campaignId: string;
  campaignName: string;
  impressions: number;
  clicks: number;
  cost: number;
  conversions: number;
  conversionsValue: number;
}

export async function getNetworkPerformanceByMonth(
  credentials: GoogleAdsCredentials,
  customerId: string,
  startDate: string,
  endDate: string
): Promise<NetworkPerformanceRow[]> {
  try {
    const rows = await queryGoogleAds(credentials, customerId, `
      SELECT
        campaign.id,
        campaign.name,
        segments.ad_network_type,
        segments.month,
        metrics.impressions,
        metrics.clicks,
        metrics.cost_micros,
        metrics.conversions,
        metrics.conversions_value
      FROM campaign
      WHERE segments.date BETWEEN '${startDate}' AND '${endDate}'
        AND metrics.impressions > 0
    `);

    return rows.map((row) => {
      const c = row.campaign as Record<string, string>;
      const s = row.segments as Record<string, string>;
      const m = row.metrics as Record<string, number>;

      return {
        date: s.month,
        networkType: s.adNetworkType || s.ad_network_type || "UNSPECIFIED",
        campaignId: c.id || "",
        campaignName: c.name || "",
        impressions: m.impressions || 0,
        clicks: m.clicks || 0,
        cost: (m.costMicros || m.cost_micros || 0) / 1_000_000,
        conversions: m.conversions || 0,
        conversionsValue: m.conversionsValue || m.conversions_value || 0,
      };
    });
  } catch (e) { recordFetchFailure("getNetworkPerformanceByMonth", e); return []; }
}

// ── Creative (Ad) Performance by Month ────────────────────────────────────

export interface CreativePerformanceRow {
  date: string;
  campaignId: string;
  campaignName: string;
  adGroupId: string;
  adGroupName: string;
  adId: string;
  adType: string;
  headlines: string[];
  descriptions: string[];
  finalUrls: string[];
  impressions: number;
  clicks: number;
  cost: number;
  conversions: number;
  conversionsValue: number;
}

// GEEN STATUSFILTER op advertentie (review 11 december 2026): de maandcijfers over 24 maanden horen ook de nu gepauzeerde of
// verwijderde advertenties te tellen; Google geeft historische metrics ook voor REMOVED. Met het filter telden de zoekwoorden
// van de testklant in okt 2025 81% en in mrt 2026 77% van de Search-kosten.
export async function getCreativePerformanceByMonth(
  credentials: GoogleAdsCredentials,
  customerId: string,
  startDate: string,
  endDate: string
): Promise<CreativePerformanceRow[]> {
  try {
    const rows = await queryGoogleAds(credentials, customerId, `
      SELECT
        campaign.id,
        campaign.name,
        ad_group.id,
        ad_group.name,
        ad_group_ad.ad.id,
        ad_group_ad.ad.type,
        ad_group_ad.ad.responsive_search_ad.headlines,
        ad_group_ad.ad.responsive_search_ad.descriptions,
        ad_group_ad.ad.final_urls,
        segments.month,
        metrics.impressions,
        metrics.clicks,
        metrics.cost_micros,
        metrics.conversions,
        metrics.conversions_value
      FROM ad_group_ad
      WHERE segments.date BETWEEN '${startDate}' AND '${endDate}'
        AND metrics.impressions > 0
      ORDER BY metrics.cost_micros DESC
    `);

    const mapped = rows.map((row) => {
      const c = row.campaign as Record<string, string>;
      const ag = (row.adGroup || row.ad_group) as Record<string, string>;
      const aga = (row.adGroupAd || row.ad_group_ad) as Record<string, unknown>;
      const ad = aga.ad as Record<string, unknown> | undefined;
      const rsa = (ad?.responsiveSearchAd || ad?.responsive_search_ad) as Record<string, unknown[]> | undefined;
      const s = row.segments as Record<string, string>;
      const m = row.metrics as Record<string, number>;

      const extractTexts = (items: unknown[] | undefined): string[] => {
        if (!Array.isArray(items)) return [];
        return items.map((i) => {
          const item = i as Record<string, string>;
          return item.text || "";
        }).filter(Boolean);
      };

      return {
        date: s.month,
        campaignId: c.id || "",
        campaignName: c.name || "",
        adGroupId: ag.id || "",
        adGroupName: ag.name || "",
        adId: String(ad?.id || ""),
        adType: String(ad?.type || ""),
        headlines: extractTexts(rsa?.headlines as unknown[]),
        descriptions: extractTexts(rsa?.descriptions as unknown[]),
        finalUrls: (ad?.finalUrls || ad?.final_urls || []) as string[],
        impressions: m.impressions || 0,
        clicks: m.clicks || 0,
        cost: (m.costMicros || m.cost_micros || 0) / 1_000_000,
        conversions: m.conversions || 0,
        conversionsValue: m.conversionsValue || m.conversions_value || 0,
      };
    });

    // Google geeft de RSA-teksten vaak leeg terug in een gesegmenteerde (per-maand + metrics)
    // query. Vul ze aan met een APARTE, niet-gesegmenteerde structuur-query per ad_id.
    const needsText = mapped.some((r) => r.headlines.length === 0 || r.descriptions.length === 0 || r.finalUrls.length === 0);
    if (!needsText) return mapped;
    try {
      const textRows = await queryGoogleAds(credentials, customerId, `
        SELECT
          ad_group_ad.ad.id,
          ad_group_ad.ad.responsive_search_ad.headlines,
          ad_group_ad.ad.responsive_search_ad.descriptions,
          ad_group_ad.ad.final_urls
        FROM ad_group_ad
        WHERE campaign.status IN ('ENABLED', 'PAUSED')
          AND ad_group_ad.status = 'ENABLED'
      `);
      return applyAdText(mapped, buildAdTextMap(textRows as Array<Record<string, unknown>>));
    } catch {
      return mapped; // tekstverrijking is best-effort; de metrics blijven hoe dan ook staan
    }
  } catch (e) { recordFetchFailure("getCreativePerformanceByMonth", e); return []; }
}

// ── Asset Group Performance by Month (PMax) ───────────────────────────────

export interface AssetGroupPerformanceRow {
  date: string;
  campaignId: string;
  campaignName: string;
  assetGroupId: string;
  assetGroupName: string;
  assetGroupStatus: string;
  impressions: number;
  clicks: number;
  cost: number;
  conversions: number;
  conversionsValue: number;
}

export async function getAssetGroupPerformanceByMonth(
  credentials: GoogleAdsCredentials,
  customerId: string,
  startDate: string,
  endDate: string
): Promise<AssetGroupPerformanceRow[]> {
  try {
    const rows = await queryGoogleAds(credentials, customerId, `
      SELECT
        campaign.id,
        campaign.name,
        asset_group.id,
        asset_group.name,
        asset_group.status,
        segments.month,
        metrics.impressions,
        metrics.clicks,
        metrics.cost_micros,
        metrics.conversions,
        metrics.conversions_value
      FROM asset_group
      WHERE segments.date BETWEEN '${startDate}' AND '${endDate}'
        AND metrics.impressions > 0
      ORDER BY metrics.cost_micros DESC
    `);

    return rows.map((row) => {
      const c = row.campaign as Record<string, string>;
      const ag = (row.assetGroup || row.asset_group) as Record<string, string>;
      const s = row.segments as Record<string, string>;
      const m = row.metrics as Record<string, number>;

      return {
        date: s.month,
        campaignId: c.id || "",
        campaignName: c.name || "",
        assetGroupId: ag.id || "",
        assetGroupName: ag.name || "",
        assetGroupStatus: ag.status || "",
        impressions: m.impressions || 0,
        clicks: m.clicks || 0,
        cost: (m.costMicros || m.cost_micros || 0) / 1_000_000,
        conversions: m.conversions || 0,
        conversionsValue: m.conversionsValue || m.conversions_value || 0,
      };
    });
  } catch (e) { recordFetchFailure("getAssetGroupPerformanceByMonth", e); return []; }
}

// ── Audience Performance by Month ─────────────────────────────────────────

export interface AudiencePerformanceRow {
  date: string;
  campaignId: string;
  campaignName: string;
  adGroupId: string;
  adGroupName: string;
  audienceId: string;
  audienceName: string;
  /** Het type in de woorden van de lezers (lib/audience/audience-split.ts): zie doelgroepType. */
  audienceType: string | null;
  /** Pakket 1 (migratie 135): het id van de doelgroeplijst (ad_group_criterion.user_list.user_list), alleen bij
   *  USER_LIST; daarmee legt de remarketingdetector de rij naast de grootte uit ads_user_lists. */
  userListId?: string | null;
  impressions: number;
  clicks: number;
  cost: number;
  conversions: number;
  conversionsValue: number;
}

/** "customers/1/userLists/42" wordt "42"; leeg of iets anders: null. */
export function userListIdUitResource(resource: unknown): string | null {
  const m = /userLists\/(\d+)\s*$/.exec(String(resource ?? ""));
  return m ? m[1] : null;
}

/**
 * ad_group_criterion.type (CriterionType, v23) naar de typen die de lezers kennen (audience_type in
 * ads_audience_performance_monthly; lib/audience/audience-split.ts, lib/display-scorecard.ts). Tot 10 december 2026
 * schreef de sync audience_type: null, en vielen Display-scorecard en dashboard in één emmer "ONBEKEND".
 *   USER_LIST                                   REMARKETING (eigen lijsten: bezoekers, klantenlijsten)
 *   USER_INTEREST                               INTERESSE (affiniteit OF in-market: het criterium zegt niet welke;
 *                                               dat staat pas in user_interest.taxonomy_type, een andere resource)
 *   CUSTOM_AUDIENCE, CUSTOM_AFFINITY, CUSTOM_INTENT  CUSTOM
 *   LIFE_EVENT                                  LIFE_EVENT
 *   COMBINED_AUDIENCE                           GECOMBINEERD
 *   AUDIENCE                                    DOELGROEP (de doelgroepen van PMax en Demand Gen)
 * Een andere waarde blijft zoals Google hem geeft (nooit UNKNOWN maken: dat verbergt een nieuwe enumwaarde);
 * leeg, UNKNOWN of UNSPECIFIED wordt null. https://developers.google.com/google-ads/api/fields/v23/ad_group_criterion
 */
export function doelgroepType(type: unknown): string | null {
  const t = String(type ?? "").trim().toUpperCase();
  if (!t || t === "UNKNOWN" || t === "UNSPECIFIED") return null;
  switch (t) {
    case "USER_LIST": return "REMARKETING";
    case "USER_INTEREST": return "INTERESSE";
    case "CUSTOM_AUDIENCE": case "CUSTOM_AFFINITY": case "CUSTOM_INTENT": return "CUSTOM";
    case "LIFE_EVENT": return "LIFE_EVENT";
    case "COMBINED_AUDIENCE": return "GECOMBINEERD";
    case "AUDIENCE": return "DOELGROEP";
    default: return t;
  }
}

export async function getAudiencePerformanceByMonth(
  credentials: GoogleAdsCredentials,
  customerId: string,
  startDate: string,
  endDate: string
): Promise<AudiencePerformanceRow[]> {
  try {
    const rows = await queryGoogleAds(credentials, customerId, `
      SELECT
        campaign.id,
        campaign.name,
        ad_group.id,
        ad_group.name,
        ad_group_criterion.criterion_id,
        ad_group_criterion.display_name,
        ad_group_criterion.type,
        ad_group_criterion.user_list.user_list,
        segments.month,
        metrics.impressions,
        metrics.clicks,
        metrics.cost_micros,
        metrics.conversions,
        metrics.conversions_value
      FROM ad_group_audience_view
      WHERE segments.date BETWEEN '${startDate}' AND '${endDate}'
        AND metrics.impressions > 0
      ORDER BY metrics.cost_micros DESC
    `);

    return rows.map((row) => {
      const c = row.campaign as Record<string, string>;
      const ag = (row.adGroup || row.ad_group) as Record<string, string>;
      const crit = (row.adGroupCriterion || row.ad_group_criterion) as Record<string, string>;
      const s = row.segments as Record<string, string>;
      const m = row.metrics as Record<string, number>;

      return {
        date: s.month,
        campaignId: c.id || "",
        campaignName: c.name || "",
        adGroupId: ag.id || "",
        adGroupName: ag.name || "",
        audienceId: String(crit.criterionId || crit.criterion_id || ""),
        audienceName: crit.displayName || crit.display_name || "",
        audienceType: doelgroepType(crit.type),
        // Pakket 1: https://developers.google.com/google-ads/api/fields/v23/ad_group_criterion (user_list.user_list).
        userListId: userListIdUitResource(((crit as unknown as Record<string, Record<string, unknown> | undefined>).userList ?? (crit as unknown as Record<string, Record<string, unknown> | undefined>).user_list)?.userList
          ?? ((crit as unknown as Record<string, Record<string, unknown> | undefined>).userList ?? (crit as unknown as Record<string, Record<string, unknown> | undefined>).user_list)?.user_list),
        impressions: m.impressions || 0,
        clicks: m.clicks || 0,
        cost: (m.costMicros || m.cost_micros || 0) / 1_000_000,
        conversions: m.conversions || 0,
        conversionsValue: m.conversionsValue || m.conversions_value || 0,
      };
    });
  } catch (e) { recordFetchFailure("getAudiencePerformanceByMonth", e); return []; }
}

// ── Ad Schedule Performance (hour + day) ──────────────────────────────────

export interface AdScheduleRow {
  /** De maand (segments.month, "YYYY-MM-01"). Sinds 16 december 2026: daarvoor één totaal over het hele venster. */
  month: string;
  campaignId: string;
  campaignName: string;
  dayOfWeek: string;
  hourOfDay: number;
  impressions: number;
  clicks: number;
  cost: number;
  conversions: number;
  conversionsValue: number;
}

// ── Second Opinion specific queries ────────────────────────────────────────

/** Check if PMax campaigns have URL expansion opt-out set */
export interface PMaxUrlExpansionInfo {
  campaignName: string;
  urlExpansionOptOut: boolean;
  finalUrlSuffix: string;
}

export async function getPMaxUrlExpansionSettings(
  credentials: GoogleAdsCredentials,
  customerId: string
): Promise<PMaxUrlExpansionInfo[]> {
  try {
    // campaign.url_expansion_opt_out bestaat niet in v23. Final URL expansion staat nu in
    // campaign.asset_automation_settings, als het item met asset_automation_type
    // FINAL_URL_EXPANSION_TEXT_ASSET_AUTOMATION; uitgezet is asset_automation_status OPTED_OUT.
    // Ontbreekt dat item, dan geldt de standaard van Google (aan), dus geen opt-out.
    const rows = await queryGoogleAds(credentials, customerId, `
      SELECT
        campaign.name,
        campaign.asset_automation_settings,
        campaign.final_url_suffix
      FROM campaign
      WHERE campaign.advertising_channel_type = 'PERFORMANCE_MAX'
        AND campaign.status = 'ENABLED'
    `);
    return rows.map((row) => {
      const c = row.campaign as Record<string, unknown>;
      const instellingen = (c.assetAutomationSettings ?? c.asset_automation_settings ?? []) as Array<Record<string, unknown>>;
      const urlUitbreiding = Array.isArray(instellingen)
        ? instellingen.find((i) => String(i?.assetAutomationType ?? i?.asset_automation_type ?? "") === "FINAL_URL_EXPANSION_TEXT_ASSET_AUTOMATION")
        : undefined;
      const status = String(urlUitbreiding?.assetAutomationStatus ?? urlUitbreiding?.asset_automation_status ?? "");
      return {
        campaignName: c.name as string || "",
        urlExpansionOptOut: status === "OPTED_OUT",
        finalUrlSuffix: (c.finalUrlSuffix ?? c.final_url_suffix ?? "") as string,
      };
    });
  } catch (e) { recordFetchFailure("getPMaxUrlExpansionSettings", e); return []; }
}

/** Check Shopping campaign priority settings */
export interface ShoppingPriorityInfo {
  campaignName: string;
  priority: number; // 0, 1, 2
}

export async function getShoppingCampaignPriorities(
  credentials: GoogleAdsCredentials,
  customerId: string
): Promise<ShoppingPriorityInfo[]> {
  try {
    const rows = await queryGoogleAds(credentials, customerId, `
      SELECT
        campaign.name,
        campaign.shopping_setting.campaign_priority
      FROM campaign
      WHERE campaign.advertising_channel_type = 'SHOPPING'
        AND campaign.status = 'ENABLED'
    `);
    return rows.map((row) => {
      const c = row.campaign as Record<string, unknown>;
      const ss = (c.shoppingSetting || c.shopping_setting) as Record<string, number> | undefined;
      return {
        campaignName: c.name as string || "",
        priority: ss?.campaignPriority ?? ss?.campaign_priority ?? 0,
      };
    });
  } catch (e) { recordFetchFailure("getShoppingCampaignPriorities", e); return []; }
}

/** Check ad group targeting settings (optimized targeting on/off) */
export interface AdGroupTargetingInfo {
  campaignName: string;
  adGroupName: string;
  optimizedTargetingEnabled: boolean;
}

export async function getAdGroupTargetingSettings(
  credentials: GoogleAdsCredentials,
  customerId: string
): Promise<AdGroupTargetingInfo[]> {
  try {
    // DEMAND_GEN en niet DISCOVERY: die waarde bestaat in v23 niet meer en maakt de query ongeldig
    // (zie VIDEO_CAMPAIGN_TYPES). Discovery-campagnes zijn door Google omgezet naar Demand Gen.
    const rows = await queryGoogleAds(credentials, customerId, `
      SELECT
        campaign.name,
        ad_group.name,
        ad_group.targeting_setting.target_restrictions
      FROM ad_group
      WHERE campaign.status = 'ENABLED'
        AND ad_group.status = 'ENABLED'
        AND campaign.advertising_channel_type IN ('DISPLAY', 'VIDEO', 'DEMAND_GEN')
      LIMIT 100
    `);
    return rows.map((row) => {
      const c = row.campaign as Record<string, string>;
      const ag = (row.adGroup || row.ad_group) as Record<string, unknown>;
      const ts = (ag.targetingSetting || ag.targeting_setting) as Record<string, unknown[]> | undefined;
      // If no restrictions, optimized targeting is likely on (default)
      const restrictions = ts?.targetRestrictions ?? ts?.target_restrictions ?? [];
      const hasOptOut = Array.isArray(restrictions) && restrictions.some((r: unknown) => {
        const rObj = r as Record<string, unknown>;
        return rObj.targetingDimension === "TARGETING_DIMENSION_UNSPECIFIED" && rObj.bidOnly === false;
      });
      return {
        campaignName: c.name || "",
        adGroupName: ag.name as string || "",
        optimizedTargetingEnabled: !hasOptOut,
      };
    });
  } catch (e) { recordFetchFailure("getAdGroupTargetingSettings", e); return []; }
}

/** Check campaign frequency caps */
export interface FrequencyCapInfo {
  campaignName: string;
  hasFrequencyCap: boolean;
  capLevel: string;
  capCount: number;
  capTimeUnit: string;
}

export async function getCampaignFrequencyCaps(
  credentials: GoogleAdsCredentials,
  customerId: string
): Promise<FrequencyCapInfo[]> {
  try {
    // DEMAND_GEN en niet DISCOVERY, zie getAdGroupTargetingSettings.
    const rows = await queryGoogleAds(credentials, customerId, `
      SELECT
        campaign.name,
        campaign.frequency_caps
      FROM campaign
      WHERE campaign.status = 'ENABLED'
        AND campaign.advertising_channel_type IN ('DISPLAY', 'VIDEO', 'DEMAND_GEN')
    `);
    return rows.map((row) => {
      const c = row.campaign as Record<string, unknown>;
      const caps = (c.frequencyCaps || c.frequency_caps) as Array<Record<string, unknown>> | undefined;
      if (!caps || caps.length === 0) {
        return { campaignName: c.name as string || "", hasFrequencyCap: false, capLevel: "", capCount: 0, capTimeUnit: "" };
      }
      const first = caps[0];
      const key = first.key as Record<string, unknown> | undefined;
      return {
        campaignName: c.name as string || "",
        hasFrequencyCap: true,
        capLevel: (key?.level ?? "") as string,
        capCount: (first.cap ?? 0) as number,
        capTimeUnit: (key?.timeUnit ?? key?.time_unit ?? "") as string,
      };
    });
  } catch (e) { recordFetchFailure("getCampaignFrequencyCaps", e); return []; }
}

/**
 * De Auto-Apply-abonnementen van het account (automatisch toegepaste aanbevelingen; besluit eigenaar 11 december 2026:
 * bijna alles hoort UIT, lib/analysis/auto-apply.ts). Eén verzoek, wekelijks via de wekelijkse laag
 * (lib/sync/wekelijkse-laag.ts, eenheid ads_auto_apply_abonnementen), alleen als migratie 141 gedraaid is.
 * Resource en velden: https://developers.google.com/google-ads/api/fields/v23/recommendation_subscription (type,
 * status). LIVE NIET NAGEKEKEN (11 december 2026, geen live aanroepen in deze bouw): of de API elk type toont dat de
 * interface onder "Automatisch toepassen" heeft. Wat de API niet toont, is dus niet beoordeeld; de lezer zegt dat.
 * Gooit bij een fout (een leeg antwoord is echt "geen abonnementen", zoals bij de andere standen).
 *
 * Vervangt getAutoApplyRecommendations (tot 11 december 2026): die vroeg FROM customer en gaf altijd
 * { hasAutoApply: false } terug, een "uit" dat nooit gemeten was. Niemand riep hem aan.
 */
export interface AutoApplyAbonnement {
  /** recommendation_subscription.type (RecommendationType, bv. OPTIMIZE_AD_ROTATION). */
  type: string;
  /** recommendation_subscription.status: ENABLED of PAUSED (UNKNOWN/UNSPECIFIED kan). */
  status: string;
}

/** De abonnementen uit de rijen van de vraag; rijen zonder type vallen weg. Puur. */
export function autoApplyAbonnementenUitRijen(rows: readonly Record<string, unknown>[]): AutoApplyAbonnement[] {
  const uit: AutoApplyAbonnement[] = [];
  for (const row of rows) {
    const r = (row.recommendationSubscription ?? row.recommendation_subscription) as Record<string, unknown> | undefined;
    const type = String(r?.type ?? "").trim().toUpperCase();
    if (!type) continue;
    uit.push({ type, status: String(r?.status ?? "").trim().toUpperCase() || "UNSPECIFIED" });
  }
  return uit;
}

export async function getAutoApplyAbonnementen(credentials: GoogleAdsCredentials, customerId: string): Promise<AutoApplyAbonnement[]> {
  const rows = await queryGoogleAds(credentials, customerId, `
    SELECT
      recommendation_subscription.type,
      recommendation_subscription.status
    FROM recommendation_subscription
  `);
  return autoApplyAbonnementenUitRijen(rows);
}

/**
 * Het uurschema PER MAAND (segments.month naast segments.day_of_week en segments.hour, FROM campaign).
 *
 * WAAROM (jury maandrun 12 december 2026). Tot 16 december vroeg deze getter één totaal over het hele venster (14 maanden
 * tot vandaag), en de sync schreef dat onder period_start/period_end van dat venster. De maandanalyse leest alleen een
 * uurschema BINNEN de focusmaand (lib/analysis/maand-v3/bronnen-laden.ts, laadUurschema), dus stond in elke maandrun
 * "uurschema niet in deze periode beschikbaar": dat lag aan onze uitvraag, niet aan Google.
 *
 * GAQL: segments.hour en segments.day_of_week zijn segmenten van de resource campaign en mogen naast een datumsegment
 * (segments.date, segments.month); dezelfde vraag met segments.date is het gangbare uurrapport. NIET in deze vraag:
 * metriek die Google niet per uur levert (het vertoningsaandeel) en een tweede datumsegment. Niet live nagekeken tegen een
 * echt account (geen live vraag in deze bouw); de nep-API in lib/sync/__uurschema_maand_test.ts weigert een verboden
 * combinatie, en een weigering van Google komt hier als ophaalfout binnen (recordFetchFailure): de dataset faalt, de
 * oude rijen blijven staan, en de eigen stand (uurschemaVan, lib/sync/wekelijkse-laag.ts) blijft ongenoteerd.
 *
 * QUOTUM: ongewijzigd, één verzoek (één operatie, ongeacht het aantal rijen of maanden; kop van lib/sync/quotum.ts).
 */
export function uurschemaVraag(startDate: string, endDate: string): string {
  return `
      SELECT
        campaign.id,
        campaign.name,
        segments.month,
        segments.day_of_week,
        segments.hour,
        metrics.impressions,
        metrics.clicks,
        metrics.cost_micros,
        metrics.conversions,
        metrics.conversions_value
      FROM campaign
      WHERE segments.date BETWEEN '${startDate}' AND '${endDate}'
        AND metrics.impressions > 0
    `;
}

export async function getAdSchedulePerformance(
  credentials: GoogleAdsCredentials,
  customerId: string,
  startDate: string,
  endDate: string
): Promise<AdScheduleRow[]> {
  try {
    const rows = await queryGoogleAds(credentials, customerId, uurschemaVraag(startDate, endDate));

    return rows.map((row) => {
      const c = row.campaign as Record<string, string>;
      const s = row.segments as Record<string, unknown>;
      const m = row.metrics as Record<string, number>;

      return {
        month: String(s.month || "").slice(0, 10),
        campaignId: c.id || "",
        campaignName: c.name || "",
        dayOfWeek: String(s.dayOfWeek || s.day_of_week || "UNSPECIFIED"),
        hourOfDay: Number(s.hour || 0),
        impressions: Number(m.impressions || 0),
        clicks: Number(m.clicks || 0),
        cost: Number(m.costMicros || m.cost_micros || 0) / 1_000_000,
        conversions: Number(m.conversions || 0),
        conversionsValue: Number(m.conversionsValue || m.conversions_value || 0),
      };
    });
  } catch (e) { recordFetchFailure("getAdSchedulePerformance", e); return []; }
}

// ── PMAX Intelligence Queries ─────────────────────────────────────────────

/**
 * De maand waaronder een INVENTARIS van nu (een vraag zonder datumsegment, met totalen over het syncvenster) wordt
 * opgeslagen: de eerste dag van de maand van het eind van het venster. Tot 10 december 2026 was dat het BEGIN van het
 * venster (14 maanden terug), en alle lezers (PMax-scorecard, de PMax-laag van de maandanalyse: 12 maanden; de
 * assetdekking op het dashboard: 180 dagen) filteren op month >= hun venster: ze zagen de rijen dus nooit (live 1.259
 * rijen op 2025-10-01; review pakket 1, punt 5). Getest in lib/sync/__sync_reparaties_test.ts.
 */
export function inventarisMaand(endDate: string): string {
  return `${String(endDate).slice(0, 7)}-01`;
}

export interface PmaxAssetPerformanceRow {
  date: string;
  campaignId: string;
  campaignName: string;
  assetGroupId: string;
  assetGroupName: string;
  assetId: string;
  assetType: string;
  assetText: string;
  assetUrl: string;
  performanceLabel: string;
  /** Opgeteld over het hele syncvenster (date = de maand van het EIND van het venster, inventarisMaand); zie de vraag. */
  impressions: number;
  clicks: number;
  cost: number;
  conversions: number;
  conversionsValue: number;
  /** Pakket 1 (migratie 135; 0 operaties): asset_group_asset.primary_status en policy_summary.approval_status. */
  primaryStatus?: string | null;
  /** asset_group.status (ENABLED, PAUSED): migratie 135, asset_group_status. */
  assetGroupStatus?: string | null;
  approvalStatus?: string | null;
}

export async function getPmaxAssetPerformanceByMonth(
  credentials: GoogleAdsCredentials,
  customerId: string,
  startDate: string,
  endDate: string
): Promise<PmaxAssetPerformanceRow[]> {
  // CIJFERS PER ASSET (10 december 2026). De vraag selecteerde geen metrics, dus stonden vertoningen, kosten en
  // conversies in ads_pmax_asset_performance altijd op 0. asset_group_asset staat ze toe (v23: metrics.impressions,
  // clicks, cost_micros, conversions, conversions_value, met asset_group_asset in FROM;
  // https://developers.google.com/google-ads/api/fields/v23/asset_group_asset, ook in v26). GEEN segments.month in
  // de SELECT: met een segment laat Google entiteiten zonder cijfers weg, "even when you select only resource
  // attributes" (https://developers.google.com/google-ads/api/docs/reporting/zero-metrics), en de assetdekking
  // (lib/pmax/assetdekking.ts) leest deze tabel als INVENTARIS. De datum alleen in de WHERE segmenteert niet: de
  // cijfers zijn het totaal over het syncvenster, en assets zonder vertoningen blijven erin. Zelfde verzoek. De rij
  // staat onder de maand van endDate (inventarisMaand), niet onder het begin van het venster: dat zag geen lezer.
  try {
    const rows = await queryGoogleAds(credentials, customerId, `
      SELECT
        campaign.id,
        campaign.name,
        asset_group.id,
        asset_group.name,
        asset_group.status,
        asset_group_asset.field_type,
        asset_group_asset.primary_status,
        asset_group_asset.policy_summary.approval_status,
        asset.id,
        asset.type,
        asset.text_asset.text,
        asset.image_asset.full_size.url,
        asset.youtube_video_asset.youtube_video_id,
        metrics.impressions,
        metrics.clicks,
        metrics.cost_micros,
        metrics.conversions,
        metrics.conversions_value
      FROM asset_group_asset
      WHERE campaign.advertising_channel_type = 'PERFORMANCE_MAX'
        AND asset_group.status != 'REMOVED'
        AND asset_group_asset.status != 'REMOVED'
        AND segments.date BETWEEN '${startDate}' AND '${endDate}'
    `);
    // Review pakket 1, punt 4: een verwijderde koppeling (asset_group_asset.status REMOVED) of een verwijderde
    // assetgroep hoort niet in de inventaris, en telde als "afgekeurd" mee. asset_group_asset.status en asset_group.status
    // (asset_group is een attributed resource van asset_group_asset) bestaan in v23 en v26:
    // https://developers.google.com/google-ads/api/fields/v23/asset_group_asset. Een GEPAUZEERDE assetgroep blijft erin
    // (de assetdekking telt hem), maar asset_group.status gaat mee (migratie 135, asset_group_status): de beleidsdetector
    // telt alleen assets in een actieve assetgroep. Een gepauzeerde koppeling zegt primary_status PAUSED
    // (AssetLinkPrimaryStatusReason ASSET_LINK_PAUSED). Zelfde verzoek: 0 operaties.

    return rows.map((row) => {
      const c = row.campaign as Record<string, string>;
      const ag = (row.assetGroup || row.asset_group) as Record<string, string>;
      const aga = (row.assetGroupAsset || row.asset_group_asset) as Record<string, string>;
      const asset = row.asset as Record<string, unknown>;
      const m = row.metrics as Record<string, number | string> | undefined;

      const textAsset = (asset?.textAsset || asset?.text_asset) as Record<string, string> | undefined;
      const imageAsset = (asset?.imageAsset || asset?.image_asset) as Record<string, unknown> | undefined;
      const videoAsset = (asset?.youtubeVideoAsset || asset?.youtube_video_asset) as Record<string, string> | undefined;
      const fullSize = (imageAsset?.fullSize || imageAsset?.full_size) as Record<string, string> | undefined;

      return {
        date: inventarisMaand(endDate),
        campaignId: c.id || "",
        campaignName: c.name || "",
        assetGroupId: ag.id || "",
        assetGroupName: ag.name || "",
        assetId: String(asset?.id || ""),
        assetType: String(aga?.fieldType || aga?.field_type || asset?.type || ""),
        assetText: textAsset?.text || "",
        assetUrl: fullSize?.url || (videoAsset?.youtubeVideoId ? `https://youtube.com/watch?v=${videoAsset.youtubeVideoId}` : ""),
        // asset_group_asset.performance_label bestaat niet meer (v23; ook niet in v21/v22) en
        // heeft geen vervanger: primary_status gaat over de bediening, niet over prestaties.
        // Het veld in de query maakte de hele ophaal ongeldig. De kolom blijft, met de waarde
        // die hier altijd al de terugval was.
        performanceLabel: "UNSPECIFIED",
        impressions: Number(m?.impressions || 0),
        clicks: Number(m?.clicks || 0),
        cost: Number(m?.costMicros || m?.cost_micros || 0) / 1_000_000,
        conversions: Number(m?.conversions || 0),
        conversionsValue: Number(m?.conversionsValue || m?.conversions_value || 0),
        // Pakket 1: afgekeurd of beperkt (https://developers.google.com/google-ads/api/fields/v23/asset_group_asset).
        primaryStatus: tekstOfNull(aga?.primaryStatus ?? aga?.primary_status),
        assetGroupStatus: tekstOfNull(ag?.status),
        approvalStatus: tekstOfNull(((aga as unknown as Record<string, Record<string, unknown> | undefined>)?.policySummary ?? (aga as unknown as Record<string, Record<string, unknown> | undefined>)?.policy_summary)?.approvalStatus
          ?? ((aga as unknown as Record<string, Record<string, unknown> | undefined>)?.policySummary ?? (aga as unknown as Record<string, Record<string, unknown> | undefined>)?.policy_summary)?.approval_status),
      };
    });
  } catch (e) { recordFetchFailure("getPmaxAssetPerformanceByMonth", e); return []; }
}

export interface PmaxNetworkBreakdownRow {
  date: string;
  campaignId: string;
  campaignName: string;
  assetGroupId: string;
  assetGroupName: string;
  networkType: string;
  impressions: number;
  clicks: number;
  cost: number;
  conversions: number;
  conversionsValue: number;
}

export async function getPmaxNetworkBreakdownByMonth(
  credentials: GoogleAdsCredentials,
  customerId: string,
  startDate: string,
  endDate: string
): Promise<PmaxNetworkBreakdownRow[]> {
  try {
    const rows = await queryGoogleAds(credentials, customerId, `
      SELECT
        campaign.id,
        campaign.name,
        asset_group.id,
        asset_group.name,
        segments.ad_network_type,
        segments.month,
        metrics.impressions,
        metrics.clicks,
        metrics.cost_micros,
        metrics.conversions,
        metrics.conversions_value
      FROM asset_group
      WHERE segments.date BETWEEN '${startDate}' AND '${endDate}'
        AND campaign.advertising_channel_type = 'PERFORMANCE_MAX'
        AND metrics.impressions > 0
    `);

    return rows.map((row) => {
      const c = row.campaign as Record<string, string>;
      const ag = (row.assetGroup || row.asset_group) as Record<string, string>;
      const s = row.segments as Record<string, string>;
      const m = row.metrics as Record<string, number>;

      return {
        date: s.month,
        campaignId: c.id || "",
        campaignName: c.name || "",
        assetGroupId: ag.id || "",
        assetGroupName: ag.name || "",
        networkType: s.adNetworkType || s.ad_network_type || "UNSPECIFIED",
        impressions: m.impressions || 0,
        clicks: m.clicks || 0,
        cost: (m.costMicros || m.cost_micros || 0) / 1_000_000,
        conversions: m.conversions || 0,
        conversionsValue: m.conversionsValue || m.conversions_value || 0,
      };
    });
  } catch (e) { recordFetchFailure("getPmaxNetworkBreakdownByMonth", e); return []; }
}

export interface VideoPlacementRow {
  /** De maand van de rij ("YYYY-MM-01", segments.month); de sync schrijft hem in ads_video_placements.month. */
  month?: string;
  campaignId: string;
  campaignName: string;
  /** De uitsluitbare identifier: kanaal-ID, video-ID, app-ID of domein. */
  placement: string;
  /** Leesbare naam (kanaalnaam, videotitel, appnaam) — leeg als Google die niet geeft. */
  displayName: string;
  /** YOUTUBE_CHANNEL | YOUTUBE_VIDEO | MOBILE_APPLICATION | WEBSITE | ... */
  placementType: string;
  targetUrl: string;
  impressions: number;
  clicks: number;
  cost: number;
  conversions: number;
  conversionsValue: number;
  videoViews: number;
  /**
   * Of kosten/klikken/conversies betekenisvol zijn. Bij Performance Max levert Google alleen
   * vertoningen per placement — dan staat dit op false en mag er geen kosten- of CPA-oordeel
   * op gebaseerd worden. Zonder deze vlag zou een PMax-placement er uitzien als "gratis".
   */
  metricsComplete: boolean;
  /** Welke campagnesoort deze placement voedde; bepaalt ook hoe je 'm uitsluit. */
  source: "video" | "pmax";
}

/**
 * De plaatsingsvragen (video en PMax) per MAAND (11 december 2026). Tot die dag vroegen ze één totaal over het hele
 * venster zonder segments.month, LIMIT 1000, en schreef de sync dat onder de eerste maand van het venster: de testklant
 * had 993 videorijen allemaal onder 2025-10-01, en elke lezer die op een recente maand filterde zag niets. Nu één rij per
 * plaatsing per maand. Het plafond is ruimer omdat er nu een rij per maand is; het blijft één verzoek (één operatie,
 * ongeacht het aantal rijen; kop van lib/sync/quotum.ts).
 */
export const PLAATSINGEN_LIMIET = 10_000;

/** De maand van een rij met segments.month ("YYYY-MM-01"); zonder segment de maand van `terugval`. */
function maandVanSegment(row: Record<string, unknown>, terugval: string): string {
  const seg = row.segments as Record<string, string> | undefined;
  const m = String(seg?.month ?? "").slice(0, 7);
  return /^\d{4}-\d{2}$/.test(m) ? `${m}-01` : `${terugval.slice(0, 7)}-01`;
}

/**
 * De kalendermaanden van [startDate, endDate] als vensters voor een vraag per maand: `maand` is het maandbegin
 * ("YYYY-MM-01"), `van`/`tot` de eerste en laatste dag binnen het venster. Met `maanden` ("YYYY-MM") alleen die maanden.
 * Puur (getPmaxPlacementViewByMonth).
 */
export function pmaxPlaatsingVensters(
  startDate: string,
  endDate: string,
  maanden?: readonly string[]
): { maand: string; van: string; tot: string }[] {
  const wel = maanden ? new Set(maanden.map((m) => String(m).slice(0, 7))) : null;
  const uit: { maand: string; van: string; tot: string }[] = [];
  let j = Number(startDate.slice(0, 4));
  let mnd = Number(startDate.slice(5, 7));
  const eindM = endDate.slice(0, 7);
  for (let n = 0; n < 1000; n += 1) {
    const ym = `${j}-${String(mnd).padStart(2, "0")}`;
    if (ym > eindM) break;
    const laatste = new Date(Date.UTC(j, mnd, 0)).getUTCDate();
    const van = ym === startDate.slice(0, 7) ? startDate : `${ym}-01`;
    const tot = ym === eindM ? endDate : `${ym}-${String(laatste).padStart(2, "0")}`;
    if (!wel || wel.has(ym)) uit.push({ maand: `${ym}-01`, van, tot });
    mnd += 1;
    if (mnd > 12) { mnd = 1; j += 1; }
  }
  return uit;
}

/**
 * Waar de video-advertenties daadwerkelijk zijn vertoond: YouTube-kanalen en -video's, apps en
 * sites in het Display-netwerk. Dit is de basis voor uitsluitingen — bij YouTube lekt budget
 * typisch weg naar kinder-apps, auto-play-kanalen en content die niets met de doelgroep te maken
 * heeft, en dat zie je alleen op placementniveau.
 *
 * Bewust detail_placement_view en niet group_placement_view: die eerste onderscheidt kanaal van
 * losse video en geeft de leesbare naam mee, wat nodig is om te kunnen besluiten wát je uitsluit.
 * De bestaande getPmaxPlacementsByMonth is hard gefilterd op Performance Max en dekt video niet.
 */
export async function getVideoPlacementsByMonth(
  credentials: GoogleAdsCredentials,
  customerId: string,
  startDate: string,
  endDate: string
): Promise<VideoPlacementRow[]> {
  try {
    // Geen 'DISCOVERY' in het filter: die enumwaarde bestaat in v23 niet meer (Discovery-campagnes
    // zijn Demand Gen geworden), en één onbekende waarde maakt de hele query ongeldig (HTTP 400,
    // queryError.BAD_ENUM_CONSTANT; live 8 december 2026, ads_video_placements). De velden zelf
    // mogen met detail_placement_view in FROM, ook metrics.video_trueview_views
    // (developers.google.com/google-ads/api/fields/v23/detail_placement_view, filter "Yes, it is").
    // segments.month mag hier wél (12 december 2026, nagekeken naar aanleiding van de weigering op
    // performance_max_placement_view): detail_placement_view noemt de datumsegmenten (date, week, month, quarter, year)
    // als selecteerbaar, en in dezelfde handmatige sync weigerde Google alleen de PMax-view. Niet live opnieuw getoetst.
    const rows = await queryGoogleAds(credentials, customerId, `
      SELECT
        campaign.id,
        campaign.name,
        detail_placement_view.placement,
        detail_placement_view.display_name,
        detail_placement_view.placement_type,
        detail_placement_view.target_url,
        segments.month,
        metrics.impressions,
        metrics.clicks,
        metrics.cost_micros,
        metrics.conversions,
        metrics.conversions_value,
        metrics.video_trueview_views
      FROM detail_placement_view
      WHERE segments.date BETWEEN '${startDate}' AND '${endDate}'
        AND campaign.advertising_channel_type IN ('VIDEO', 'DEMAND_GEN')
        AND metrics.cost_micros > 0
      ORDER BY metrics.cost_micros DESC
      LIMIT ${PLAATSINGEN_LIMIET}
    `);

    return rows.map((row) => {
      const c = row.campaign as Record<string, string>;
      const dp = (row.detailPlacementView || row.detail_placement_view) as Record<string, string>;
      const m = row.metrics as Record<string, number>;
      return {
        month: maandVanSegment(row, startDate),
        campaignId: c.id || "",
        campaignName: c.name || "",
        placement: dp?.placement || "",
        displayName: dp?.displayName || dp?.display_name || "",
        placementType: dp?.placementType || dp?.placement_type || "UNKNOWN",
        targetUrl: dp?.targetUrl || dp?.target_url || "",
        impressions: m.impressions || 0,
        clicks: m.clicks || 0,
        cost: (m.costMicros || m.cost_micros || 0) / 1_000_000,
        conversions: m.conversions || 0,
        conversionsValue: m.conversionsValue || m.conversions_value || 0,
        videoViews: m.videoTrueviewViews || m.video_trueview_views || 0,
        metricsComplete: true,
        source: "video" as const,
      };
    });
  } catch (e) { recordFetchFailure("getVideoPlacementsByMonth", e); return []; }
}

/**
 * Placements van Performance Max-campagnes. Ook PMax adverteert met video op YouTube, dus die
 * plaatsingen horen in hetzelfde beeld — maar de data is wezenlijk beperkter.
 *
 * Google publiceert voor PMax uitsluitend het AANTAL VERTONINGEN per placement, geen kosten,
 * klikken of conversies. Daarom komt metricsComplete op false: de uitsluit-logica mag hier geen
 * "kost geld, levert niets"-conclusie op bouwen, want die kosten kent niemand. Wat wel kan is een
 * plaatsing herkennen die er inhoudelijk niet hoort (spel- en kinder-apps) en materieel bereik krijgt.
 *
 * Uitsluiten werkt bij PMax bovendien anders: dat gaat via de uitsluitingslijst op accountniveau,
 * niet per campagne.
 *
 * PER MAAND ZONDER segments.month (12 december 2026). performance_max_placement_view staat segments.month niet toe, in
 * SELECT noch WHERE: Google weigert dan de hele vraag ("PROHIBITED_SEGMENT_IN_SELECT_OR_WHERE_CLAUSE ... could not
 * support requested resources: 'PERFORMANCE_MAX_PLACEMENT_VIEW'", handmatige sync van een echt account). Daardoor
 * mislukte ads_video_placements helemaal (ook de gewone videoplaatsingen), en noteerde de sync detailVan niet. Nu één
 * vraag per kalendermaand met segments.date BETWEEN maandbegin en maandeinde (begrensd op het venster), en `month` is
 * dat maandbegin. Wel toegestaan op deze view (Google-documentatie van de resource): segments.date; de andere
 * datumsegmenten (week, quarter, year) zijn niet nagekeken en worden niet gebruikt.
 *
 * WELKE MAANDEN. Met `maanden` ("YYYY-MM") alleen die maanden: de orchestrator geeft de maanden waarin een
 * PERFORMANCE_MAX-campagne vertoningen of kosten had (pmaxMaandenVoorPlaatsingen in lib/sync/wekelijkse-laag.ts). Zonder
 * `maanden` alle maanden van het venster. Elke vraag is één operatie (kop van lib/sync/quotum.ts): op een gewone nacht
 * één of twee; op elke volle maandnacht (de weekdag van het account, ongeveer wekelijks), bij een eerste sync en bij het
 * inhalen van het detail is het venster 24 maanden, dus tot 25 (OPERATIES_PMAX_PLAATSINGEN_EXTRA in
 * lib/tenancy/google-accountkeuze-tekst.ts telt die mee; niet eenmalig, review 12 december 2026).
 *
 * PLAFOND. PLAATSINGEN_LIMIET geldt PER MAAND (zoals hij bij de videoplaatsingen per maand geldt voor het hele venster):
 * het plafond is er tegen een ontsporend antwoord, niet om te verdelen, en een maand met 10.000 PMax-plaatsingen met
 * vertoningen is al ruim. Het verdelen over de maanden zou juist de drukke maanden afkappen.
 *
 * FOUTEN. Eén mislukte maand is een mislukte dataset: recordFetchFailure en [] (geen gedeeltelijke rijen), zodat
 * syncDataset ads_video_placements als mislukt noteert en detailVan niet ten onrechte genoteerd wordt.
 */
export async function getPmaxPlacementViewByMonth(
  credentials: GoogleAdsCredentials,
  customerId: string,
  startDate: string,
  endDate: string,
  maanden?: readonly string[]
): Promise<VideoPlacementRow[]> {
  try {
    const vensters = pmaxPlaatsingVensters(startDate, endDate, maanden);
    const rows: { row: Record<string, unknown>; maand: string }[] = [];
    // Hoogstens vier tegelijk: bij het inhalen 25 vragen, niet allemaal tegelijk op één token.
    for (let i = 0; i < vensters.length; i += 4) {
      const groep = vensters.slice(i, i + 4);
      const antwoorden = await Promise.all(groep.map((v) => queryGoogleAds(credentials, customerId, `
      SELECT
        campaign.id,
        campaign.name,
        performance_max_placement_view.placement,
        performance_max_placement_view.display_name,
        performance_max_placement_view.placement_type,
        performance_max_placement_view.target_url,
        metrics.impressions
      FROM performance_max_placement_view
      WHERE segments.date BETWEEN '${v.van}' AND '${v.tot}'
        AND metrics.impressions > 0
      ORDER BY metrics.impressions DESC
      LIMIT ${PLAATSINGEN_LIMIET}
    `)));
      antwoorden.forEach((r, j) => { for (const row of r) rows.push({ row, maand: groep[j].maand }); });
    }

    return rows.map(({ row, maand }) => {
      const c = row.campaign as Record<string, string>;
      const pv = (row.performanceMaxPlacementView || row.performance_max_placement_view) as Record<string, string>;
      const m = row.metrics as Record<string, number>;
      return {
        month: maand,
        campaignId: c?.id || "",
        campaignName: c?.name || "",
        placement: pv?.placement || "",
        displayName: pv?.displayName || pv?.display_name || "",
        placementType: pv?.placementType || pv?.placement_type || "UNKNOWN",
        targetUrl: pv?.targetUrl || pv?.target_url || "",
        impressions: m?.impressions || 0,
        // Google levert deze niet voor PMax; expliciet 0 houden en via metricsComplete markeren
        // dat ze onbekend zijn in plaats van nul.
        clicks: 0,
        cost: 0,
        conversions: 0,
        conversionsValue: 0,
        videoViews: 0,
        metricsComplete: false,
        source: "pmax" as const,
      };
    });
  } catch (e) { recordFetchFailure("getPmaxPlacementViewByMonth", e); return []; }
}

export interface PmaxPlacementRow {
  campaignId: string;
  campaignName: string;
  placement: string;
  placementType: string;
  impressions: number;
  clicks: number;
  cost: number;
  conversions: number;
  conversionsValue: number;
}

export async function getPmaxPlacementsByMonth(
  credentials: GoogleAdsCredentials,
  customerId: string,
  startDate: string,
  endDate: string
): Promise<PmaxPlacementRow[]> {
  try {
    const rows = await queryGoogleAds(credentials, customerId, `
      SELECT
        campaign.id,
        campaign.name,
        group_placement_view.placement,
        group_placement_view.placement_type,
        metrics.impressions,
        metrics.clicks,
        metrics.cost_micros,
        metrics.conversions,
        metrics.conversions_value
      FROM group_placement_view
      WHERE segments.date BETWEEN '${startDate}' AND '${endDate}'
        AND campaign.advertising_channel_type = 'PERFORMANCE_MAX'
        AND metrics.cost_micros > 0
      ORDER BY metrics.cost_micros DESC
      LIMIT 500
    `);

    return rows.map((row) => {
      const c = row.campaign as Record<string, string>;
      const gp = (row.groupPlacementView || row.group_placement_view) as Record<string, string>;
      const m = row.metrics as Record<string, number>;

      return {
        campaignId: c.id || "",
        campaignName: c.name || "",
        placement: gp.placement || "",
        placementType: gp.placementType || gp.placement_type || "",
        impressions: m.impressions || 0,
        clicks: m.clicks || 0,
        cost: (m.costMicros || m.cost_micros || 0) / 1_000_000,
        conversions: m.conversions || 0,
        conversionsValue: m.conversionsValue || m.conversions_value || 0,
      };
    });
  } catch (e) { recordFetchFailure("getPmaxPlacementsByMonth", e); return []; }
}

export interface PmaxSearchCategoryRow {
  date: string;
  campaignId: string;
  campaignName: string;
  categoryLabel: string;
  impressions: number;
  clicks: number;
  /**
   * GEEN KOSTEN. Google levert ze niet op deze bron.
   *
   * Dit veld stond hier als `cost: number` en werd gevuld uit metrics.cost_micros -- een veld dat
   * campaign_search_term_insight niet heeft. Eén ongeldig veld maakt de hele query ongeldig, dus
   * die haalde nooit een rij op. Null en geen 0: een nul zou lezen als "deze categorie kostte
   * niets", en dat is precies de fout die deze codebase vaker maakte.
   */
  cost: null;
  conversions: number;
  conversionsValue: number;
}

/**
 * De maanden die getPmaxSearchCategoriesByMonth opvraagt: de laatste VOLLE maand en de lopende, elk als
 * datumvenster, begrensd door [startDate, endDate]. "Lopend" is de maand van endDate (de sync vraagt t/m
 * vandaag). Puur, los getest.
 */
export function pmaxCategorieMaanden(startDate: string, endDate: string): { maand: string; van: string; tot: string }[] {
  const eind = endDate.slice(0, 10);
  const lopend = `${eind.slice(0, 7)}-01`;
  const d = new Date(`${lopend}T00:00:00Z`);
  d.setUTCMonth(d.getUTCMonth() - 1);
  const vorige = d.toISOString().slice(0, 10);
  const dagVoorLopend = new Date(Date.parse(`${lopend}T00:00:00Z`) - 86_400_000).toISOString().slice(0, 10);
  const uit: { maand: string; van: string; tot: string }[] = [];
  for (const [maand, van, tot] of [[vorige, vorige, dagVoorLopend], [lopend, lopend, eind]] as const) {
    const v = van > startDate ? van : startDate;
    const t = tot < eind ? tot : eind;
    if (v <= t) uit.push({ maand, van: v, tot: t });
  }
  return uit;
}

export async function getPmaxSearchCategoriesByMonth(
  credentials: GoogleAdsCredentials,
  customerId: string,
  startDate: string,
  endDate: string
): Promise<PmaxSearchCategoryRow[]> {
  // ── WAAROM DIT PER CAMPAGNE EN PER MAAND GAAT, ZONDER KOSTEN EN ZONDER segments.date ──────────
  //
  //   1. campaign_search_term_insight EIST een filter op één campagne. Filteren op
  //      advertising_channel_type geeft REQUIRES_FILTER_BY_SINGLE_RESOURCE. Het filterveld heet
  //      campaign_search_term_insight.campaign_id -- niet campaign.id.
  //   2. cost_micros bestaat niet op deze bron. Impressies, klikken, conversies en
  //      conversiewaarde wel. Eén ongeldig veld maakt de HELE query ongeldig.
  //   3. GEEN segments.date in de SELECT. Live (8 december 2026) weigerde Google de vorige vorm met
  //      "searchTermInsightError.REQUIRES_FILTER_BY_SINGLE_RESOURCE: "segments.date" can only be selected
  //      when filtering by a single 'campaign_search_term_insight.id' in WHERE": per dag selecteren mag
  //      alleen per CATEGORIE (insight-id), en dat zou per campagne nog een query per categorie kosten.
  //      segments.month kan niet: de v23-referentie noemt als segmenten van deze bron alleen ad_group,
  //      asset_group, date, search_subcategory en search_term
  //      (developers.google.com/google-ads/api/fields/v23/campaign_search_term_insight).
  //      Wat wel mag: segments.date alleen in de WHERE. Het is een "core date segment", en "These
  //      segments can be filtered in the WHERE clause without appearing in the SELECT clause"
  //      (developers.google.com/google-ads/api/docs/reporting/segmentation). Zonder datum in de SELECT
  //      telt Google het venster op; daarom één query per MAAND, met dat maandvenster in de WHERE.
  //
  // QUOTUM. Dit is 1 + (PMax-campagnes x maanden) verzoeken, tegen een dagquotum van 15.000 (Basic, sinds
  // 11 december 2026; was 2.880) voor het hele platform (lib/sync/quotum.ts). Dertien maanden per campagne per nacht kan dat niet dragen; daarom
  // alleen de laatste VOLLE maand en de lopende (pmaxCategorieMaanden): 1 + 2 x N per sync. Oudere
  // maanden blijven in de tabel staan (de orchestrator vervangt alleen de opgehaalde maanden); de
  // historie groeit zo vanzelf, één maand per maand. Google zelf waarschuwt ook: "You may get a
  // RESOURCE_EXHAUSTED error if you use campaign_search_term_insight too often on an account"
  // (developers.google.com/google-ads/api/performance-max/campaign-criterion-reporting). Historie van deze
  // bron begint volgens de referentie pas in maart 2023.
  //
  // De vorm volgt de documentatie; tegen een live account is hij nog niet bewezen (de eerstvolgende sync
  // zegt het, met de foutkern uit lib/api/google-ads-fout.ts).
  try {
    const maanden = pmaxCategorieMaanden(startDate, endDate);
    if (maanden.length === 0) return [];
    const campagnes = await queryGoogleAds(credentials, customerId, `
      SELECT campaign.id, campaign.name
      FROM campaign
      WHERE campaign.advertising_channel_type = 'PERFORMANCE_MAX'
        AND segments.date BETWEEN '${maanden[0].van}' AND '${maanden[maanden.length - 1].tot}'
        AND metrics.impressions > 0
    `);
    // Alle PMax-campagnes met vertoningen in de opgehaalde maanden, in welke status ook (11 december 2026). Met
    // campaign.status = 'ENABLED' kreeg een account waarvan de PMax-campagnes inmiddels gestopt waren 0 rijen, en las
    // de analyse dat als "geen PMax-data" terwijl ze in het venster kostten. Een actieve campagne zonder vertoningen
    // heeft ook geen zoekcategorieën: die kost nu geen verzoek meer.

    const uit: PmaxSearchCategoryRow[] = [];
    for (const c of campagnes) {
      const camp = c.campaign as Record<string, string>;
      const id = camp?.id;
      if (!id) continue;

      for (const venster of maanden) {
        const rows = await queryGoogleAds(credentials, customerId, `
          SELECT
            campaign_search_term_insight.campaign_id,
            campaign_search_term_insight.category_label,
            metrics.impressions,
            metrics.clicks,
            metrics.conversions,
            metrics.conversions_value
          FROM campaign_search_term_insight
          WHERE segments.date BETWEEN '${venster.van}' AND '${venster.tot}'
            AND campaign_search_term_insight.campaign_id = ${id}
          ORDER BY metrics.impressions DESC
        `);

        // Per categorie opgeteld: Google geeft per venster normaal één rij per categorie, maar twee rijen
        // met hetzelfde label zouden in de tabel (sleutel klant, campagne, label, maand) botsen.
        const perLabel = new Map<string, PmaxSearchCategoryRow>();
        for (const row of rows) {
          const insight = (row.campaignSearchTermInsight || row.campaign_search_term_insight) as Record<string, string>;
          const m = row.metrics as Record<string, number | string>;
          const categoryLabel = insight?.categoryLabel || insight?.category_label || "";
          let doel = perLabel.get(categoryLabel);
          if (!doel) {
            doel = {
              date: venster.maand,
              campaignId: String(id),
              // De naam komt uit de campagne-query hierboven: op deze bron is campaign.name niet
              // selecteerbaar, en een lege naam maakt elke groepering in de UI naamloos.
              campaignName: camp.name || "",
              categoryLabel,
              impressions: 0,
              clicks: 0,
              cost: null,
              conversions: 0,
              conversionsValue: 0,
            };
            perLabel.set(categoryLabel, doel);
          }
          doel.impressions += Number(m?.impressions || 0);
          doel.clicks += Number(m?.clicks || 0);
          doel.conversions += Number(m?.conversions || 0);
          doel.conversionsValue += Number(m?.conversionsValue || m?.conversions_value || 0);
        }
        uit.push(...[...perLabel.values()].sort((a, b) => b.impressions - a.impressions));
      }
    }
    return uit;
  } catch (e) { recordFetchFailure("getPmaxSearchCategoriesByMonth", e); return []; }
}

// ── RSA-assets en ad-metadata (migratie 020; het RSA/W1-duo) ────────────────────

/**
 * Asset-prestaties per maand uit ad_group_ad_asset_view: dezelfde data die het Ad copy
 * insights script gebruikt. LET OP de meet-eigenschap: een RSA toont meerdere assets
 * tegelijk, dus deze metrics tellen dubbel over assets heen; de analyse-kern draagt die
 * beperking verplicht mee.
 */
export async function getRsaAssetMetricsByMonth(
  credentials: GoogleAdsCredentials,
  customerId: string,
  startDate: string,
  endDate: string
): Promise<RsaAssetApiResult[]> {
  const rows = await queryGoogleAds(credentials, customerId, `
    SELECT
      campaign.name,
      ad_group.name,
      ad_group_ad.ad.id,
      asset.id,
      asset.text_asset.text,
      ad_group_ad_asset_view.field_type,
      ad_group_ad_asset_view.pinned_field,
      ad_group_ad_asset_view.performance_label,
      segments.month,
      metrics.impressions,
      metrics.clicks,
      metrics.conversions,
      metrics.cost_micros
    FROM ad_group_ad_asset_view
    WHERE segments.date BETWEEN '${startDate}' AND '${endDate}'
      AND ad_group_ad_asset_view.field_type IN ('HEADLINE', 'DESCRIPTION')
    ORDER BY metrics.impressions DESC
  `);
  return rows.map((row) => mapRsaAssetApiRow(row as Record<string, unknown>)).filter((r): r is RsaAssetApiResult => r !== null);
}

/**
 * Ad-metadata met de final URL (voor de landing-audit): een momentopname, geen tijdreeks. Sinds pakket 1 (10 december
 * 2026, migratie 135) ook de beoordeling (policy_summary), de primaire status met redenen en de advertentiesterkte, in
 * dezelfde vraag (0 operaties): https://developers.google.com/google-ads/api/fields/v23/ad_group_ad. Wekelijks (de
 * wekelijkse laag); de beleidsdetector van de maandanalyse leest ze (lib/analysis/maand-v3/detectoren-beleid.ts).
 */
export async function getAdMeta(credentials: GoogleAdsCredentials, customerId: string): Promise<AdMetaApiResult[]> {
  const rows = await queryGoogleAds(credentials, customerId, `
    SELECT
      campaign.name,
      ad_group.name,
      ad_group_ad.ad.id,
      ad_group_ad.ad.type,
      ad_group_ad.ad.final_urls,
      ad_group_ad.status,
      ad_group_ad.policy_summary.approval_status,
      ad_group_ad.primary_status,
      ad_group_ad.primary_status_reasons,
      ad_group_ad.ad_strength
    FROM ad_group_ad
    WHERE ad_group_ad.status != 'REMOVED'
  `);
  return rows.map((row) => mapAdMetaApiRow(row as Record<string, unknown>)).filter((r): r is AdMetaApiResult => r !== null);
}

// ── Display-afbeeldingen (migratie 102) ─────────────────────────────────────
//
// Feedback (21 augustus, tweede ronde): "Display heeft visuals, geen tekst ads" -- Creative
// Performance had voor Google's Display-advertenties geen enkele afbeeldingsbron, alleen
// google_ads_rsa_assets (tekst-only). Dezelfde resource als de RSA-tekst hierboven
// (ad_group_ad_asset_view), maar op de beeld-veldtypes i.p.v. HEADLINE/DESCRIPTION, en met
// asset.image_asset.full_size.url -- dat exacte veld staat al, geverifieerd tegen een echte
// Google Ads-omgeving, in getPmaxAssetPerformanceByMonth hierboven (asset_group_asset i.p.v.
// ad_group_ad_asset_view, maar hetzelfde asset.image_asset.full_size.url-veld). De resource
// (ad_group_ad_asset_view) is zelf ook al bewezen in getRsaAssetMetricsByMonth.
//
// LIVE-ONGETEST blijft de combinatie van de twee EN de exacte field_type-waarden voor
// Display-beelden (MARKETING_IMAGE/SQUARE_MARKETING_IMAGE/LOGO/LANDSCAPE_LOGO -- de bekende
// AssetFieldTypeEnum-namen voor Responsive Display Ads). Vandaar de eigen try/catch: een
// verkeerde waarde breekt hoogstens deze ene dataset, nooit de rest van de sync.
const DISPLAY_IMAGE_FIELD_TYPES = ["MARKETING_IMAGE", "SQUARE_MARKETING_IMAGE", "LOGO", "LANDSCAPE_LOGO"];

export async function getDisplayImageAssets(
  credentials: GoogleAdsCredentials,
  customerId: string
): Promise<DisplayImageAssetApiResult[]> {
  try {
    const rows = await queryGoogleAds(credentials, customerId, `
      SELECT
        campaign.name,
        ad_group.name,
        ad_group_ad.ad.id,
        asset.id,
        asset.image_asset.full_size.url,
        ad_group_ad_asset_view.field_type
      FROM ad_group_ad_asset_view
      WHERE ad_group_ad_asset_view.field_type IN (${DISPLAY_IMAGE_FIELD_TYPES.map((t) => `'${t}'`).join(", ")})
    `);
    return rows.map((row) => mapDisplayImageAssetApiRow(row as Record<string, unknown>)).filter((r): r is DisplayImageAssetApiResult => r !== null);
  } catch (e) { recordFetchFailure("getDisplayImageAssets", e); return []; }
}

// ── Negative Keywords (categorie G: de conflictchecker) ────────────────────
//
// Drie niveaus, want een negative kan op alle drie leven en een checker die er een mist
// geeft VALSE GERUSTSTELLING. Gedeelde lijsten zijn bij een agency juist de gebruikelijke
// manier, dus die MOETEN erin.
//
// Elke fetch vangt zijn eigen fout af en geeft [] terug, zodat een veld dat in deze API-versie
// niet bestaat hooguit deze dataset raakt en de sync van het hele portfolio blijft draaien.
// Sinds kort noteert die catch de fout wél (recordFetchFailure): een lege uitkomst en een
// mislukte call zagen er daarvoor identiek uit, en dan gaat de analyse "geen data" melden waar
// "de sync faalt" het antwoord is.

export interface NegativeKeywordRow {
  level: "campaign" | "ad_group" | "shared_set";
  /**
   * De lijst op accountniveau (shared_set.type ACCOUNT_LEVEL_NEGATIVE_KEYWORDS) die via customer_negative_criterion aan
   * het account hangt: geen campagnekoppeling, geldt voor het hele account. campaignName is dan leeg; de orchestrator vouwt hem uit over de actieve campagnes
   * (vouwAccountlijstUit in lib/api/google-ads-negatives-transform.ts).
   */
  accountniveau?: boolean;
  campaignName: string;
  adGroupName: string;
  listName: string;
  keywordText: string;
  matchType: string;
}

/** Negatives op adgroep-niveau. */
export async function getAdGroupNegatives(
  credentials: GoogleAdsCredentials,
  customerId: string
): Promise<NegativeKeywordRow[]> {
  try {
    const rows = await queryGoogleAds(credentials, customerId, `
      SELECT
        campaign.name,
        ad_group.name,
        ad_group_criterion.keyword.text,
        ad_group_criterion.keyword.match_type
      FROM ad_group_criterion
      WHERE ad_group_criterion.negative = TRUE
        AND ad_group_criterion.type = 'KEYWORD'
        AND campaign.status IN ('ENABLED', 'PAUSED')
    `);
    return rows.map((row) => {
      const c = row.campaign as Record<string, string>;
      const ag = (row.adGroup || row.ad_group) as Record<string, string>;
      const crit = (row.adGroupCriterion || row.ad_group_criterion) as Record<string, unknown>;
      const kw = (crit?.keyword || {}) as Record<string, string>;
      return {
        level: "ad_group" as const,
        campaignName: c?.name || "",
        adGroupName: ag?.name || "",
        listName: "",
        keywordText: kw.text || "",
        matchType: kw.matchType || kw.match_type || "",
      };
    });
  } catch (e) { recordFetchFailure("getAdGroupNegatives", e); return []; }
}

/** Negatives op campagne-niveau. */
export async function getCampaignNegatives(
  credentials: GoogleAdsCredentials,
  customerId: string
): Promise<NegativeKeywordRow[]> {
  try {
    const rows = await queryGoogleAds(credentials, customerId, `
      SELECT
        campaign.name,
        campaign_criterion.keyword.text,
        campaign_criterion.keyword.match_type
      FROM campaign_criterion
      WHERE campaign_criterion.negative = TRUE
        AND campaign_criterion.type = 'KEYWORD'
        AND campaign.status IN ('ENABLED', 'PAUSED')
    `);
    return rows.map((row) => {
      const c = row.campaign as Record<string, string>;
      const crit = (row.campaignCriterion || row.campaign_criterion) as Record<string, unknown>;
      const kw = (crit?.keyword || {}) as Record<string, string>;
      return {
        level: "campaign" as const,
        campaignName: c?.name || "",
        adGroupName: "",
        listName: "",
        keywordText: kw.text || "",
        matchType: kw.matchType || kw.match_type || "",
      };
    });
  } catch (e) { recordFetchFailure("getCampaignNegatives", e); return []; }
}

/**
 * De ids van de gedeelde lijsten die via customer_negative_criterion (type NEGATIVE_KEYWORD_LIST) aan het account hangen,
 * uit negative_keyword_list.shared_set ("customers/{cid}/sharedSets/{id}"). Puur; getest in
 * lib/sync/__sync_reparaties_test.ts.
 */
export function gekoppeldeAccountlijsten(rows: readonly Record<string, unknown>[]): Set<string> {
  const uit = new Set<string>();
  for (const row of rows) {
    const cnc = (row.customerNegativeCriterion || row.customer_negative_criterion || {}) as Record<string, unknown>;
    const type = String(cnc.type ?? "");
    if (type && type !== "NEGATIVE_KEYWORD_LIST") continue;
    const lijst = (cnc.negativeKeywordList || cnc.negative_keyword_list || {}) as Record<string, unknown>;
    const id = String(lijst.sharedSet ?? lijst.shared_set ?? "").match(/sharedSets\/(\d+)$/)?.[1];
    if (id) uit.add(id);
  }
  return uit;
}

/**
 * Negatives uit gedeelde lijsten. Twee queries: wat staat er in de lijsten, en welke lijst hangt aan welke
 * campagne. Het resultaat is per campagne uitgevouwen, want een conflict is altijd per campagne.
 *
 * REPARATIE 10 december 2026 (0 operaties extra):
 *   - Alleen ACTIEVE koppelingen en lijsten: campaign_shared_set.status en shared_set.status = 'ENABLED'. Zonder dat
 *     telde een verwijderde koppeling of een verwijderde lijst mee als uitsluiting (enumwaarden ENABLED, REMOVED;
 *     https://developers.google.com/google-ads/api/fields/v23/campaign_shared_set en .../v23/shared_set).
 *   - De lijst op ACCOUNTNIVEAU (shared_set.type ACCOUNT_LEVEL_NEGATIVE_KEYWORDS) viel erbuiten: hij hangt aan geen
 *     campagne (dus niet in campaign_shared_set) en het filter vroeg alleen NEGATIVE_KEYWORDS. Nu in de inhoudsvraag,
 *     als accountniveau gemarkeerd.
 *   - De volgorde is omgedraaid, zodat het aantal verzoeken gelijk blijft: eerst de inhoud (één verzoek; leeg = geen
 *     lijsten, klaar, zoals vroeger een lege koppelingsvraag), dan de koppelingen, en die alleen als er een
 *     campagnelijst is.
 *
 * DE ACCOUNTLIJST GELDT ALLEEN ALS HIJ GEKOPPELD IS (review pakket 1, punt 7). Een lijst van type
 * ACCOUNT_LEVEL_NEGATIVE_KEYWORDS werkt op het account via een uitsluiting op klantniveau:
 * customer_negative_criterion met type NEGATIVE_KEYWORD_LIST en negative_keyword_list.shared_set
 * (https://developers.google.com/google-ads/api/fields/v23/customer_negative_criterion; ook in v24 en v26). Een lijst
 * die bestaat maar niet gekoppeld is, sluit niets uit; die telde tot nu toe als uitsluiting op elke Search-, Shopping-
 * en PMax-campagne. Daarom één vraag erbij, ALLEEN als er een accountlijst met inhoud is (1 operatie; kop van
 * lib/sync/quotum.ts). Alleen type en negative_keyword_list.shared_set, en een filter op dat type: NOOIT
 * ip_block.ip_address (uitgesloten IP-adressen zijn vaak die van medewerkers of het kantoor). Faalt die vraag, dan
 * faalt de hele ophaal (zoals bij de campagnekoppelingen): beter "mislukt" dan een lijst die we niet kunnen plaatsen.
 *
 * Verzoeken: geen lijsten 1; alleen campagnelijsten 2; alleen een accountlijst 2 (was 1, en telde hem zonder koppeling
 * mee); beide 3.
 */
export async function getSharedSetNegatives(
  credentials: GoogleAdsCredentials,
  customerId: string
): Promise<NegativeKeywordRow[]> {
  try {
    const criteria = await queryGoogleAds(credentials, customerId, `
      SELECT
        shared_set.id,
        shared_set.name,
        shared_set.type,
        shared_criterion.keyword.text,
        shared_criterion.keyword.match_type
      FROM shared_criterion
      WHERE shared_set.type IN ('NEGATIVE_KEYWORDS', 'ACCOUNT_LEVEL_NEGATIVE_KEYWORDS')
        AND shared_set.status = 'ENABLED'
    `);
    if (criteria.length === 0) return [];

    // De lijstinhoud per lijst-id, zodat het uitvouwen per campagne geen n-kwadraat wordt.
    const bySet = new Map<string, Array<{ text: string; matchType: string }>>();
    const accountLijsten = new Map<string, string>();
    for (const row of criteria) {
      const set = (row.sharedSet || row.shared_set) as Record<string, string>;
      const crit = (row.sharedCriterion || row.shared_criterion) as Record<string, unknown>;
      const kw = (crit?.keyword || {}) as Record<string, string>;
      const id = String(set?.id ?? "");
      if (!id || !kw.text) continue;
      if (set?.type === "ACCOUNT_LEVEL_NEGATIVE_KEYWORDS") accountLijsten.set(id, set?.name || "");
      const list = bySet.get(id) ?? [];
      list.push({ text: kw.text, matchType: kw.matchType || kw.match_type || "" });
      bySet.set(id, list);
    }

    // Welke accountlijsten echt aan het account hangen (customer_negative_criterion); alleen bij een accountlijst.
    if (accountLijsten.size > 0) {
      const koppelingen = await queryGoogleAds(credentials, customerId, `
        SELECT
          customer_negative_criterion.type,
          customer_negative_criterion.negative_keyword_list.shared_set
        FROM customer_negative_criterion
        WHERE customer_negative_criterion.type = 'NEGATIVE_KEYWORD_LIST'
      `);
      const gekoppeld = gekoppeldeAccountlijsten(koppelingen);
      for (const id of [...accountLijsten.keys()]) {
        if (!gekoppeld.has(id)) { accountLijsten.delete(id); bySet.delete(id); }
      }
    }

    const out: NegativeKeywordRow[] = [];
    for (const [id, naam] of accountLijsten) {
      for (const kw of bySet.get(id) ?? []) {
        out.push({ level: "shared_set", accountniveau: true, campaignName: "", adGroupName: "", listName: naam, keywordText: kw.text, matchType: kw.matchType });
      }
    }
    if (bySet.size === accountLijsten.size) return out;

    const links = await queryGoogleAds(credentials, customerId, `
      SELECT
        campaign.name,
        shared_set.id,
        shared_set.name
      FROM campaign_shared_set
      WHERE shared_set.type = 'NEGATIVE_KEYWORDS'
        AND campaign_shared_set.status = 'ENABLED'
        AND shared_set.status = 'ENABLED'
        AND campaign.status IN ('ENABLED', 'PAUSED')
    `);

    for (const link of links) {
      const c = link.campaign as Record<string, string>;
      const set = (link.sharedSet || link.shared_set) as Record<string, string>;
      for (const kw of bySet.get(String(set?.id ?? "")) ?? []) {
        out.push({
          level: "shared_set" as const,
          campaignName: c?.name || "",
          adGroupName: "",
          listName: set?.name || "",
          keywordText: kw.text,
          matchType: kw.matchType,
        });
      }
    }
    return out;
  } catch (e) { recordFetchFailure("getSharedSetNegatives", e); return []; }
}
