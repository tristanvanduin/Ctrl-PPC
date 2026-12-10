/**
 * Second Opinion evaluation engine.
 *
 * Evaluates each template row against available account data.
 * Uses deterministic logic first; marks unsupported items clearly.
 *
 * Data loading strategy:
 *   1. Try Supabase first (fast, already synced)
 *   2. If Supabase is empty → fetch live from Google Ads API (for new leads)
 */

import type { SupabaseClient } from "@supabase/supabase-js";
import { isBrowseNetwork } from "../pmax/network-split";
import { spendWeightedQualityScore } from "../analysis/metric-cross-checks";
import {
  IS_LOSS_ALARM_PCT,
  PMAX_PLACEMENT_MIN_COST,
  PMAX_EVALUATIE_WEKEN,
} from "../analysis/thresholds";
import { getTemplateForMode, type AuditMode, type TemplateRow } from "./template";
import {
  type AuditRowResult,
  type AuditRunContext,
  type AuditScore,
  type SecondOpinionRun,
  MEETCONTROLE_ID,
  calculateAllSummaries,
} from "./types";
import {
  getCampaignMetadata,
  getPortfolioBieddoelen,
  metPortfolioDoelen,
  getAdGroupKeywords,
  getCampaignImpressionShare,
  getAdGroupAdCopy,
  getProductGroupPerformance,
  getCampaignLocationTargets,
  getAccountStructure,
  getConversionActions,
  getPMaxUrlExpansionSettings,
  getShoppingCampaignPriorities,
  getAdGroupTargetingSettings,
  getCampaignFrequencyCaps,
  type GoogleAdsCredentials,
  type PMaxUrlExpansionInfo,
  type ShoppingPriorityInfo,
  type AdGroupTargetingInfo,
  type FrequencyCapInfo,
} from "../api/google-ads";
import { mergeConversionActionsWithLiveStatus } from "../client-settings";
import { today } from "../reporting-date";
// Dezelfde analyse als de assetkaart op het dashboard. Twee schermen die over dezelfde assets
// gaan en er langs twee rekenwijzen een ander oordeel over geven, is erger dan één streng oordeel.
import { analyseerAssetdekking, TYPES } from "../pmax/assetdekking";
import { DREMPELS } from "../analysis/maand-v3/drempels";
import { externAccountId } from "@/lib/tenancy/klanten";
import { credentialsVoorKlant } from "@/lib/tenancy/credentials";
import { withFetchFailures } from "../api/fetch-failures";
import {
  type BronSleutel,
  type BronStatussen,
  BRONNEN,
  bronLabel,
  bronFoutTekst,
  korteFout,
  misluktKern,
  onbruikbareBronnen,
  puntGebruiktVenster,
  statusUitAntwoord,
  statusUitLijst,
} from "./bronnen";
import { type AuditVenster, dagenSindsEinde, kiesAuditVenster, liveVenster } from "./venster";
import { type MaandRij, meetcontrole } from "./meetcontrole";
import { beoordeelZoektermen, type Uitsluitingen } from "./zoektermen";
import { DOELGROEP_TYPES, PLAATSING_TYPES, doelStand, isBeeindigd, typeNaam } from "./campagnetypes";
import { leesTekstLijst } from "./rsa";
import { opsomming } from "../util/tekst";
import { metValutateken } from "@/lib/format/bedrag";
import { leesKlantValuta } from "@/lib/tenancy/klant-valuta";
import { alleRijen } from "@/lib/analysis/db-veilig";
import { telUitsluitingen } from "@/lib/analysis/uitsluitingen-telling";

/**
 * Een bedrag in de valuta van het account, afgerond op hele eenheden: "US$1041", met EUR "€1041"
 * (byte-gelijk aan hoe de audit het altijd schreef) en onbekend "1041".
 */
function bedrag(ctx: Pick<AccountContext, "valuta">, waarde: number): string {
  return metValutateken(Math.round(waarde), ctx.valuta ?? null);
}

// ── Account data context (loaded once per audit) ───────────────────────────

interface AccountContext {
  clientId: string;
  /**
   * De valuta van het account (lib/tenancy/klant-valuta.ts), gezet in runSecondOpinionAudit. Hier
   * stond overal een hard euroteken; een Amerikaanse prospect zag € in elk bedrag (8 december 2026).
   * Onbekend of niet gezet: bedragen zonder valutateken.
   */
  valuta?: string | null;
  dataSource: "supabase" | "live_api" | "mixed";
  /** Status per bron (bronnen.ts): geladen, leeg, mislukt of niet opgehaald. */
  bronnen: BronStatussen;
  /** Over welke periode de maandtabellen gaan (venster.ts). */
  venster: AuditVenster;
  vandaag: string;
  /** ads_account_monthly, alle maanden (voor de meetcontrole). */
  accountMaand: MaandRij[];
  accountNaam: string | null;
  /** client_settings.conversion_lag_days, standaard 3. */
  vertragingDagen: number;
  campaignMonthly: Array<{ campaign_name: string; campaign_type: string | null; cost: number; conversions: number; conversions_value: number }>;
  /**
   * PMax-maandrijen met kosten over de twaalf maanden tot en met het venster (#27). Apart van
   * campaignMonthly, dat alleen de venstermaand heeft: een PMax die in januari en februari draaide,
   * was daar nooit te zien.
   */
  pmaxHistorie?: Array<{ campaign_name: string; month: string; cost: number; conversions_value: number }>;
  geo: Array<{ country_code: string | null; cost: number }>;
  /** Tellingen uit ads_negative_keywords; null als die niet gelezen konden worden. */
  uitsluitingen: Uitsluitingen | null;
  conversionActions: Array<{ id: string; name: string; category: string; includedInDashboard: boolean }>;
  kpiTargets: Record<string, unknown> | null;
  campaigns: Array<{
    campaign_id: string;
    campaign_name: string;
    campaign_type: string;
    bidding_strategy: string;
    bidding_strategy_target: number | string | null;
    /** Waar het doel vandaan kwam (migratie 134; BiedDoelBron in lib/api/google-ads.ts); ontbreekt op oudere rijen. */
    bidding_target_bron?: string | null;
    budget_amount: number | null;
    serving_status: string;
  }>;
  keywords: Array<{
    keyword_text: string;
    match_type: string;
    campaign_name: string;
    ad_group_name: string;
    impressions: number;
    clicks: number;
    cost: number;
    conversions: number;
    quality_score: number | null;
  }>;
  impressionShare: Array<{
    campaign_name: string;
    search_budget_lost_is: number | null;
    search_rank_lost_is: number | null;
    daily_budget: number | null;
  }>;
  networkPerformance: Array<{
    network_type: string;
    campaign_name: string;
    impressions: number;
    clicks: number;
    cost: number;
    conversions: number;
  }>;
  creatives: Array<{
    campaign_name: string;
    ad_group_name: string;
    ad_type: string | null;
    // Uit de database vaak een jsonb-STRING met JSON (de sync stringifyt); lees via leesTekstLijst.
    headlines: unknown;
    descriptions: unknown;
    impressions: number;
  }>;
  products: Array<{
    campaign_name: string;
    campaign_type: string | null;
    product_title: string;
    cost: number;
    conversions: number;
    roas: number;
  }>;
  assetGroups: Array<{
    campaign_name: string;
    asset_group_name: string;
    impressions: number;
    cost: number;
    conversions: number;
  }>;
  searchTerms: Array<{
    search_term: string;
    campaign_name: string;
    clicks: number;
    cost: number;
    conversions: number;
    conversions_value?: number;
    ctr?: number;
    conversion_rate?: number;
  }>;
  locationTargets: Array<{
    campaign_name: string;
    location_name: string;
  }>;
  // PMAX intelligence data
  pmaxNetworkBreakdown: Array<{
    asset_group_name: string;
    network_type: string;
    cost: number;
    conversions: number;
    conversions_value: number;
  }>;
  // asset_id en month staan er NIET voor de sier. ads_pmax_asset_performance heeft één rij per
  // asset PER MAAND, dus zonder die twee telt dezelfde kop bij zes maanden zes keer mee -- en kan
  // hij in twee labelbakken tegelijk vallen als Google zijn oordeel tussentijds bijstelt.
  // analyseerAssetdekking ontdubbelt erop en laat het meest recente label winnen.
  pmaxAssets: Array<{
    asset_group_name: string;
    asset_id: string;
    asset_type: string;
    performance_label: string;
    month: string;
  }>;
  pmaxPlacements: Array<{
    placement: string;
    cost: number;
    conversions: number;
  }>;
  // Second Opinion specific data (loaded live from API)
  pmaxUrlExpansion: PMaxUrlExpansionInfo[];
  shoppingPriorities: ShoppingPriorityInfo[];
  adGroupTargeting: AdGroupTargetingInfo[];
  frequencyCaps: FrequencyCapInfo[];
}

// ── Google Ads credentials helper ──────────────────────────────────────────


// Stond hier letterlijk twee keer in de codebase (ook in lib/analysis/helpers.ts), allebei op
// het globale app_settings-blob. Eén huis: lib/tenancy/klanten.ts.
async function getCustomerId(supabase: SupabaseClient, clientId: string): Promise<string | null> {
  return externAccountId(supabase, clientId);
}

/**
 * De live-aanroepen van de audit. Injecteerbaar zodat een test een 429 kan naspelen zonder netwerk
 * (lib/second-opinion/__audit_kwaliteit_test.ts); standaard de echte getters uit google-ads.ts.
 */
export interface AuditLiveBronnen {
  getConversionActions: typeof getConversionActions;
  getCampaignLocationTargets: typeof getCampaignLocationTargets;
  getPMaxUrlExpansionSettings: typeof getPMaxUrlExpansionSettings;
  getShoppingCampaignPriorities: typeof getShoppingCampaignPriorities;
  getAdGroupTargetingSettings: typeof getAdGroupTargetingSettings;
  getCampaignFrequencyCaps: typeof getCampaignFrequencyCaps;
}

const STANDAARD_LIVE: AuditLiveBronnen = {
  getConversionActions,
  getCampaignLocationTargets,
  getPMaxUrlExpansionSettings,
  getShoppingCampaignPriorities,
  getAdGroupTargetingSettings,
  getCampaignFrequencyCaps,
};

export interface AuditOpties {
  /** De datum van de run ("YYYY-MM-DD"); standaard vandaag. Bepaalt het venster. */
  vandaag?: string;
  live?: Partial<AuditLiveBronnen>;
  /** De Google-koppeling; standaard die van het bureau van de klant. null: geen koppeling. */
  koppeling?: { credentials: GoogleAdsCredentials; customerId: string } | null;
}

/**
 * Een live-aanroep met een status. De getters in google-ads.ts slikken hun fouten zelf in en geven
 * [] terug (recordFetchFailure); zonder verzamelaar was een 429 niet van "niets ingesteld" te
 * onderscheiden. withFetchFailures vangt ook die opgeslikte fouten.
 */
async function metStatus<T>(
  bronnen: BronStatussen,
  sleutel: BronSleutel,
  koppeling: boolean,
  f: () => Promise<T[]>,
): Promise<T[]> {
  if (!koppeling) {
    bronnen[sleutel] = { sleutel, status: "niet_opgehaald", detail: "geen Google Ads-koppeling" };
    return [];
  }
  try {
    const { result, failures } = await withFetchFailures(f);
    if (failures.length > 0) {
      bronnen[sleutel] = { sleutel, status: "mislukt", detail: korteFout(failures[0].message) };
      return [];
    }
    bronnen[sleutel] = { sleutel, status: statusUitLijst(result) };
    return result;
  } catch (err) {
    bronnen[sleutel] = { sleutel, status: "mislukt", detail: korteFout(err) };
    return [];
  }
}

function zetStatus(bronnen: BronStatussen, sleutel: BronSleutel, res: { data: unknown; error: { message: string } | null }) {
  const s = statusUitAntwoord(res);
  bronnen[sleutel] = { sleutel, status: s.status, ...(s.detail ? { detail: korteFout(s.detail) } : {}) };
}

// ── Load account data: Supabase first, then live API fallback ──────────────

async function loadAccountContext(
  supabase: SupabaseClient,
  clientId: string,
  opts: AuditOpties = {},
): Promise<AccountContext> {
  const vandaag = opts.vandaag ?? today();
  const live = { ...STANDAARD_LIVE, ...opts.live };
  const bronnen: BronStatussen = {};

  // Alle maanden met accountcijfers: voor het venster en voor de meetcontrole (12 maanden en het
  // jaar daarvoor). Hier stond `.order("month", desc).limit(1)`, en die ene maand was de lopende.
  const maandRes = await supabase
    .from("ads_account_monthly")
    .select("month, cost, conversions, conversions_value")
    .eq("client_id", clientId)
    .order("month", { ascending: false })
    .limit(36);
  zetStatus(bronnen, "accountMaand", maandRes);
  const accountMaand = ((maandRes.data ?? []) as MaandRij[]).filter((r) => typeof r.month === "string");
  const venster = kiesAuditVenster(accountMaand.map((r) => r.month), vandaag);

  // Always load client_settings (available for all clients)
  const settingsRes = await supabase
    .from("client_settings")
    .select("conversion_actions, kpi_targets, conversion_lag_days")
    .eq("client_id", clientId)
    .maybeSingle();
  const settingsData = settingsRes.data as { conversion_actions?: unknown; kpi_targets?: unknown; conversion_lag_days?: number | null } | null;

  let conversionActions = (Array.isArray(settingsData?.conversion_actions) ? settingsData?.conversion_actions : []) as AccountContext["conversionActions"];
  const kpiTargets = (settingsData?.kpi_targets ?? null) as Record<string, unknown> | null;
  const vertragingDagen = Number(settingsData?.conversion_lag_days ?? 3) || 3;

  const accountRes = await supabase.from("accounts").select("name").eq("client_id", clientId).limit(1).maybeSingle();
  const accountNaam = ((accountRes.data as { name?: string } | null)?.name ?? null) || null;

  // De Google Ads-koppeling van het bureau van DEZE klant (lib/tenancy/credentials.ts), één keer
  // gelezen en gebruikt voor alle live-aanvullingen hieronder: de conversieacties, de auditdata in
  // loadFromSupabase en het volledige live-pad (loadFromGoogleAds) als ads_account_monthly leeg is.
  // Zonder koppeling: null, dus geen enkel Google-verzoek (nooit het token of de MCC van het platform).
  let credentials: GoogleAdsCredentials | null = null;
  let customerId: string | null = null;
  if (opts.koppeling !== undefined) {
    credentials = opts.koppeling?.credentials ?? null;
    customerId = opts.koppeling?.customerId ?? null;
  } else {
    customerId = await getCustomerId(supabase, clientId);
    credentials = customerId ? (await credentialsVoorKlant(supabase, clientId))?.credentials ?? null : null;
  }
  const gekoppeld = !!(credentials && customerId);

  // De conversieacties: de klantinstellingen plus de live-status. Een mislukte live-aanroep is GEEN
  // "geen conversieacties in account" (8 december 2026: een 429 werd precies dat).
  let liveActies: Awaited<ReturnType<typeof getConversionActions>> | null = null;
  let liveFout: string | null = null;
  if (gekoppeld) {
    try {
      const { result, failures } = await withFetchFailures(() => live.getConversionActions(credentials!, customerId!));
      if (failures.length > 0) liveFout = korteFout(failures[0].message);
      else liveActies = result;
    } catch (err) {
      liveFout = korteFout(err);
    }
  }
  if (liveActies) {
    conversionActions = mergeConversionActionsWithLiveStatus(
      conversionActions.map((action) => ({
        id: action.id,
        name: action.name,
        category: action.category === "primary" ? "primary" : "secondary",
        activeInAds: true,
        includedInDashboard: action.includedInDashboard,
      })),
      liveActies,
    ).map((action) => ({
      id: action.id,
      name: action.name,
      category: action.category,
      includedInDashboard: action.includedInDashboard,
    }));
  }
  if (conversionActions.length > 0) {
    bronnen.conversieacties = { sleutel: "conversieacties", status: "geladen", ...(liveFout ? { detail: `live-status niet opgehaald: ${liveFout}` } : {}) };
  } else if (liveActies) {
    bronnen.conversieacties = { sleutel: "conversieacties", status: "leeg" };
  } else if (liveFout) {
    bronnen.conversieacties = { sleutel: "conversieacties", status: "mislukt", detail: liveFout };
  } else if (settingsRes.error) {
    bronnen.conversieacties = { sleutel: "conversieacties", status: "mislukt", detail: korteFout(settingsRes.error.message) };
  } else {
    bronnen.conversieacties = { sleutel: "conversieacties", status: "niet_opgehaald", detail: "geen Google Ads-koppeling en niets in de klantinstellingen" };
  }

  const basis = { clientId, conversionActions, kpiTargets, bronnen, venster, vandaag, accountMaand, accountNaam, vertragingDagen };

  // Supabase heeft maanddata: alles uit Supabase, voor het gekozen venster.
  if (venster.maand) {
    return loadFromSupabase(supabase, basis, venster.maand, live, credentials, customerId);
  }

  // No Supabase data → try live Google Ads API
  if (gekoppeld) {
    return loadFromGoogleAds(credentials!, customerId!, basis);
  }

  // No data at all — return empty context
  for (const s of ["campagnes", "zoekwoorden", "zoektermen", "advertenties"] as const) {
    bronnen[s] = { sleutel: s, status: "leeg" };
  }
  return {
    ...basis,
    dataSource: "supabase",
    campaigns: [],
    keywords: [],
    impressionShare: [],
    networkPerformance: [],
    creatives: [],
    products: [],
    assetGroups: [],
    searchTerms: [],
    campaignMonthly: [],
    geo: [],
    uitsluitingen: null,
    locationTargets: [],
    pmaxNetworkBreakdown: [],
    pmaxAssets: [],
    pmaxPlacements: [],
    pmaxUrlExpansion: [],
    shoppingPriorities: [],
    adGroupTargeting: [],
    frequencyCaps: [],
  };
}

type ContextBasis = Pick<AccountContext, "clientId" | "conversionActions" | "kpiTargets" | "bronnen" | "venster" | "vandaag" | "accountMaand" | "accountNaam" | "vertragingDagen">;

/**
 * Tellingen van ads_negative_keywords: per niveau en per actieve Search- en Shopping-campagne.
 * Tellen, niet lezen: Meubelvoorbeeld.com heeft er 392.396. De telling zelf is gedeeld met de
 * maandanalyse (lib/analysis/uitsluitingen-telling.ts, blok C4).
 */
async function laadUitsluitingen(
  supabase: SupabaseClient,
  clientId: string,
  campagnes: readonly string[],
): Promise<{ uitsluitingen: Uitsluitingen | null; fout: string | null }> {
  const niveaus = ["shared_set", "campaign", "ad_group"];
  const [perNiveauRes, perCampagneRes] = await Promise.all([
    Promise.all(niveaus.map((niveau) => telUitsluitingen(supabase, clientId, { niveau }))),
    Promise.all(campagnes.map((campagne) => telUitsluitingen(supabase, clientId, { campagne }))),
  ]);
  const fout = [...perNiveauRes, ...perCampagneRes].find((r) => r.fout !== null)?.fout ?? null;
  if (fout) return { uitsluitingen: null, fout: korteFout(fout) };
  return {
    uitsluitingen: {
      perNiveau: Object.fromEntries(niveaus.map((n, i) => [n, perNiveauRes[i].aantal ?? 0])),
      perCampagne: Object.fromEntries(campagnes.map((c, i) => [c, perCampagneRes[i].aantal ?? 0])),
    },
    fout: null,
  };
}

/** "2026-11-01" min 11 maanden: "2025-12-01". */
function maandenTerug(maand: string, n: number): string {
  const [j, m] = maand.slice(0, 7).split("-").map(Number);
  const d = new Date(Date.UTC(j, m - 1 - n, 1));
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}-01`;
}

async function loadFromSupabase(
  supabase: SupabaseClient,
  basis: ContextBasis,
  maand: string,
  live: AuditLiveBronnen,
  credentials: GoogleAdsCredentials | null,
  customerId: string | null,
): Promise<AccountContext> {
  const { clientId, bronnen } = basis;
  const koppeling = credentials && customerId ? { credentials, customerId } : null;
  const [
    campaignsRes, keywordsRes, isRes, networkRes,
    creativesRes, productsRes, assetGroupsRes, searchTermsRes,
    pmaxNetworkRes, pmaxAssetsRes, pmaxPlacementsRes,
    campaignMonthlyRes, geoRes, pmaxHistorieRes,
  ] = await Promise.all([
    supabase.from("ads_campaign_metadata").select("*").eq("client_id", clientId),
    supabase.from("ads_keyword_performance_monthly").select("keyword_text, match_type, campaign_name, ad_group_name, impressions, clicks, cost, conversions, quality_score").eq("client_id", clientId).eq("month", maand).order("cost", { ascending: false }).limit(1000),
    supabase.from("ads_campaign_impression_share").select("campaign_name, search_budget_lost_is, search_rank_lost_is, daily_budget").eq("client_id", clientId).eq("month", maand),
    supabase.from("ads_network_performance_monthly").select("network_type, campaign_name, impressions, clicks, cost, conversions").eq("client_id", clientId).eq("month", maand),
    supabase.from("ads_creative_performance").select("campaign_name, ad_group_name, ad_type, headlines, descriptions, impressions").eq("client_id", clientId).eq("month", maand).order("impressions", { ascending: false }).limit(500),
    supabase.from("ads_product_performance_monthly").select("campaign_name, campaign_type, product_title, cost, conversions, roas").eq("client_id", clientId).eq("month", maand).order("cost", { ascending: false }).limit(500),
    supabase.from("ads_asset_group_performance_monthly").select("campaign_name, asset_group_name, impressions, cost, conversions").eq("client_id", clientId).eq("month", maand),
    // Gepagineerd: .limit(5000) gaf er hooguit 1.000 (PostgREST), bij 1.139 rijen in november, en
    // dan telden typeKosten en "N term(en) onder de drempel" stil te laag.
    alleRijen<Record<string, unknown>>((van, tot) => supabase.from("ads_search_terms_monthly").select("search_term, campaign_name, clicks, cost, conversions, conversions_value, ctr, conversion_rate").eq("client_id", clientId).eq("month", maand).order("id").range(van, tot), "ads_search_terms_monthly", { max: 20_000 })
      .then((r) => ({ data: r.rijen, error: null, afgekapt: r.afgekapt }), (e: unknown) => ({ data: null, error: { message: e instanceof Error ? e.message : String(e) }, afgekapt: false })),
    // PMAX intelligence
    supabase.from("ads_pmax_network_breakdown").select("asset_group_name, network_type, cost, conversions, conversions_value").eq("client_id", clientId).order("cost", { ascending: false }),
    supabase.from("ads_pmax_asset_performance").select("asset_group_name, asset_id, asset_type, performance_label, month").eq("client_id", clientId),
    supabase.from("ads_pmax_placements").select("placement, cost, conversions").eq("client_id", clientId).order("cost", { ascending: false }).limit(500),
    supabase.from("ads_campaign_monthly").select("campaign_name, campaign_type, cost, conversions, conversions_value").eq("client_id", clientId).eq("month", maand),
    supabase.from("ads_geo_performance_monthly").select("country_code, cost").eq("client_id", clientId).eq("month", maand),
    supabase.from("ads_campaign_monthly").select("campaign_name, month, cost, conversions_value").eq("client_id", clientId).eq("campaign_type", "PERFORMANCE_MAX").gte("month", maandenTerug(maand, 11)).lte("month", maand).order("month").limit(1000),
  ]);
  zetStatus(bronnen, "campagnes", campaignsRes);
  zetStatus(bronnen, "zoekwoorden", keywordsRes);
  zetStatus(bronnen, "impressieaandeel", isRes);
  zetStatus(bronnen, "netwerk", networkRes);
  zetStatus(bronnen, "advertenties", creativesRes);
  zetStatus(bronnen, "producten", productsRes);
  zetStatus(bronnen, "assetgroepen", assetGroupsRes);
  zetStatus(bronnen, "zoektermen", searchTermsRes);
  if (searchTermsRes.afgekapt) bronnen.zoektermen = { sleutel: "zoektermen", status: "geladen", detail: "afgekapt op 20.000 rijen: de totalen zijn een ondergrens" };
  zetStatus(bronnen, "pmaxNetwerk", pmaxNetworkRes);
  zetStatus(bronnen, "pmaxAssets", pmaxAssetsRes);
  zetStatus(bronnen, "pmaxPlaatsingen", pmaxPlacementsRes);
  zetStatus(bronnen, "campagneMaand", campaignMonthlyRes);
  zetStatus(bronnen, "geo", geoRes);

  const campaigns = (campaignsRes.data ?? []) as AccountContext["campaigns"];
  const zoekEnShopping = campaigns
    .filter((c) => (c.campaign_type === "SEARCH" || c.campaign_type === "SHOPPING") && !isBeeindigd(c.serving_status))
    .map((c) => c.campaign_name);
  const { uitsluitingen, fout: uitsluitingFout } = await laadUitsluitingen(supabase, clientId, zoekEnShopping);
  bronnen.uitsluitingen = uitsluitingFout
    ? { sleutel: "uitsluitingen", status: "mislukt", detail: uitsluitingFout }
    : { sleutel: "uitsluitingen", status: Object.values(uitsluitingen!.perNiveau).some((n) => n > 0) ? "geladen" : "leeg" };

  // Load audit-specific data live from API (not stored in Supabase monthly tables). Elke aanroep
  // met een eigen status: een 429 is "mislukt", geen lege instelling.
  const k = koppeling;
  const [locRes, urlRes, shopRes, tgtRes, freqRes] = await Promise.all([
    metStatus(bronnen, "locatietargeting", !!k, () => live.getCampaignLocationTargets(k!.credentials, k!.customerId)),
    metStatus(bronnen, "urlUitbreiding", !!k, () => live.getPMaxUrlExpansionSettings(k!.credentials, k!.customerId)),
    metStatus(bronnen, "shoppingPrioriteit", !!k, () => live.getShoppingCampaignPriorities(k!.credentials, k!.customerId)),
    metStatus(bronnen, "targetingInstellingen", !!k, () => live.getAdGroupTargetingSettings(k!.credentials, k!.customerId)),
    metStatus(bronnen, "frequentie", !!k, () => live.getCampaignFrequencyCaps(k!.credentials, k!.customerId)),
  ]);

  return {
    ...basis,
    dataSource: "supabase",
    campaigns,
    keywords: (keywordsRes.data ?? []) as AccountContext["keywords"],
    impressionShare: (isRes.data ?? []) as AccountContext["impressionShare"],
    networkPerformance: (networkRes.data ?? []) as AccountContext["networkPerformance"],
    creatives: (creativesRes.data ?? []) as AccountContext["creatives"],
    products: (productsRes.data ?? []) as AccountContext["products"],
    assetGroups: (assetGroupsRes.data ?? []) as AccountContext["assetGroups"],
    searchTerms: (searchTermsRes.data ?? []) as AccountContext["searchTerms"],
    campaignMonthly: (campaignMonthlyRes.data ?? []) as AccountContext["campaignMonthly"],
    geo: (geoRes.data ?? []) as AccountContext["geo"],
    pmaxHistorie: (pmaxHistorieRes.data ?? []) as NonNullable<AccountContext["pmaxHistorie"]>,
    uitsluitingen,
    locationTargets: locRes.map((lt) => ({ campaign_name: lt.campaignName, location_name: lt.locationName })),
    pmaxNetworkBreakdown: (pmaxNetworkRes.data ?? []) as AccountContext["pmaxNetworkBreakdown"],
    pmaxAssets: (pmaxAssetsRes.data ?? []) as AccountContext["pmaxAssets"],
    pmaxPlacements: (pmaxPlacementsRes.data ?? []) as AccountContext["pmaxPlacements"],
    pmaxUrlExpansion: urlRes,
    shoppingPriorities: shopRes,
    adGroupTargeting: tgtRes,
    frequencyCaps: freqRes,
  };
}

async function loadFromGoogleAds(
  credentials: GoogleAdsCredentials,
  customerId: string,
  basis: ContextBasis,
): Promise<AccountContext> {
  // Het venster voor het vertoningsaandeel: 90 dagen tot en met de vorige maand (venster.ts).
  const venster = liveVenster(basis.vandaag);
  const startDate = venster.van!;
  const endDate = venster.tot!;
  const bronnen = basis.bronnen;

  // Fetch live data from Google Ads API in parallel. De getters slikken hun fouten in; de
  // verzamelaar vangt ze, zodat een mislukte getter "mislukt" wordt en geen lege lijst.
  const { result, failures } = await withFetchFailures(() => Promise.all([
    getCampaignMetadata(credentials, customerId),
    getAdGroupKeywords(credentials, customerId),
    getCampaignImpressionShare(credentials, customerId, startDate, endDate),
    getAdGroupAdCopy(credentials, customerId),
    getProductGroupPerformance(credentials, customerId),
    getCampaignLocationTargets(credentials, customerId),
    getAccountStructure(credentials, customerId),
    getPMaxUrlExpansionSettings(credentials, customerId),
    getShoppingCampaignPriorities(credentials, customerId),
    getAdGroupTargetingSettings(credentials, customerId),
    getCampaignFrequencyCaps(credentials, customerId),
  ]));
  const [
    campaignMetaRuw, keywords, impressionShareRaw,
    adCopy, products, locationTargets, ,
    pmaxUrlExpansion, shoppingPriorities, adGroupTargeting, frequencyCaps,
  ] = result;
  // Het doel van een portfoliostrategie, zoals in de sync (lib/sync/orchestrator.ts): één verzoek, ALLEEN bij een
  // campagne met een portfolio. Zonder deze stap bleef elke portfoliocampagne hier portfolio_onbekend (review pakket 1,
  // punt 8). Een fout laat de audit niet falen: dan blijft het doel onbekend.
  const campaignMeta = await metPortfolioDoelen(campaignMetaRuw, () => getPortfolioBieddoelen(credentials, customerId));
  const status = (sleutel: BronSleutel, getter: string, lijst: readonly unknown[]) => {
    const fout = failures.find((f) => f.source === getter);
    bronnen[sleutel] = fout ? { sleutel, status: "mislukt", detail: korteFout(fout.message) } : { sleutel, status: statusUitLijst(lijst) };
  };
  status("campagnes", "getCampaignMetadata", campaignMeta);
  status("zoekwoorden", "getAdGroupKeywords", keywords);
  status("impressieaandeel", "getCampaignImpressionShare", impressionShareRaw);
  status("advertenties", "getAdGroupAdCopy", adCopy);
  status("producten", "getProductGroupPerformance", products);
  status("locatietargeting", "getCampaignLocationTargets", locationTargets);
  status("urlUitbreiding", "getPMaxUrlExpansionSettings", pmaxUrlExpansion);
  status("shoppingPrioriteit", "getShoppingCampaignPriorities", shoppingPriorities);
  status("targetingInstellingen", "getAdGroupTargetingSettings", adGroupTargeting);
  status("frequentie", "getCampaignFrequencyCaps", frequencyCaps);
  // Wat het live-pad niet ophaalt, is niet "leeg" maar niet opgehaald.
  for (const s of ["zoektermen", "netwerk", "assetgroepen", "pmaxNetwerk", "pmaxAssets", "pmaxPlaatsingen", "campagneMaand", "geo", "uitsluitingen"] as const) {
    bronnen[s] = { sleutel: s, status: "niet_opgehaald", detail: "geen gesynchroniseerde data; het live-pad haalt dit niet op" };
  }

  // Map campaign metadata
  const campaigns: AccountContext["campaigns"] = campaignMeta.map((cm) => ({
    campaign_id: cm.campaignId,
    campaign_name: cm.campaignName,
    campaign_type: cm.campaignType,
    bidding_strategy: cm.biddingStrategy,
    bidding_strategy_target: cm.biddingStrategyTarget,
    bidding_target_bron: cm.biedDoelBron,
    budget_amount: cm.budgetAmount,
    serving_status: cm.servingStatus,
  }));

  // Map keywords (from getAdGroupKeywords — no performance metrics, but text + match type)
  const keywordData: AccountContext["keywords"] = keywords.map((k) => ({
    keyword_text: k.keyword,
    match_type: k.matchType,
    campaign_name: k.campaignName,
    ad_group_name: k.adGroupName,
    impressions: 0, clicks: 0, cost: 0, conversions: 0, quality_score: null,
  }));

  // Map impression share
  const impressionShare: AccountContext["impressionShare"] = impressionShareRaw.map((is) => ({
    campaign_name: is.campaignName,
    search_budget_lost_is: is.searchBudgetLostIS,
    search_rank_lost_is: is.searchRankLostIS,
    daily_budget: is.dailyBudget,
  }));

  // Map creatives
  const creatives: AccountContext["creatives"] = adCopy.map((ad) => ({
    campaign_name: ad.campaignName,
    ad_group_name: ad.adGroupName,
    ad_type: "RESPONSIVE_SEARCH_AD",
    headlines: ad.headlines,
    descriptions: ad.descriptions,
    impressions: 0,
  }));

  // Map products
  const productData: AccountContext["products"] = products.map((p) => ({
    campaign_name: p.campaignName,
    campaign_type: null,
    product_title: p.productTitle,
    cost: p.cost,
    conversions: p.conversions,
    roas: p.cost > 0 ? p.conversionsValue / p.cost : 0,
  }));

  // Map location targets
  const locationData: AccountContext["locationTargets"] = locationTargets.map((lt) => ({
    campaign_name: lt.campaignName,
    location_name: lt.locationName,
  }));

  return {
    ...basis,
    venster,
    dataSource: "live_api",
    campaigns,
    keywords: keywordData,
    impressionShare,
    networkPerformance: [],
    creatives,
    products: productData,
    assetGroups: [],
    searchTerms: [],
    campaignMonthly: [],
    geo: [],
    uitsluitingen: null,
    locationTargets: locationData,
    pmaxNetworkBreakdown: [],
    pmaxAssets: [],
    pmaxPlacements: [],
    pmaxUrlExpansion,
    shoppingPriorities,
    adGroupTargeting,
    frequencyCaps,
  };
}

// ── Gedeelde hulpjes van de controlepunten ─────────────────────────────────

const eenDecimaal = (n: number) => new Intl.NumberFormat("nl-NL", { maximumFractionDigits: 1 }).format(n);

/** Campagnes die niet beëindigd zijn (campagnetypes.ts, isBeeindigd). */
function actief(ctx: AccountContext): AccountContext["campaigns"] {
  return ctx.campaigns.filter((c) => !isBeeindigd(c.serving_status));
}

function typenTekst(types: readonly string[]): string {
  return types.map(typeNaam).join("/");
}

function campagnesMetType(campagnes: AccountContext["campaigns"]): string {
  const namen = campagnes.slice(0, 3).map((c) => `${c.campaign_name} (${typeNaam(c.campaign_type)})`);
  return `${namen.join(", ")}${campagnes.length > 3 ? ", ..." : ""}`;
}

/** Remarketing: de doelgroeptypes (Display, Video, Discovery, Demand Gen) of de naam zegt het. */
function remarketingCampagnes(ctx: AccountContext): AccountContext["campaigns"] {
  return actief(ctx).filter((c) =>
    DOELGROEP_TYPES.includes(c.campaign_type) ||
    c.campaign_name.toLowerCase().includes("remarketing") || c.campaign_name.toLowerCase().includes("retargeting"));
}

/**
 * Geen conversieacties gevonden. Telt het account in het venster wel conversies, dan klopt de lijst
 * niet, en dan zegt de audit dat in plaats van "geen in account".
 */
function geenConversieacties(ctx: AccountContext): { score: AuditScore; comments: string; confidence: "low" } {
  const conv = vensterConversies(ctx);
  if (conv > 0) return { score: "Niet beoordeeld", comments: `Geen conversieacties opgehaald, terwijl het account in ${ctx.venster.kort} ${eenDecimaal(conv)} conversies telt. De lijst is onvolledig; controleer de conversieacties in Google Ads.`, confidence: "low" };
  return { score: "Niet beoordeeld", comments: "Geen conversieacties in het account gevonden.", confidence: "low" };
}

/** Conversies in het venster volgens ads_account_monthly. */
function vensterConversies(ctx: AccountContext): number {
  if (!ctx.venster.maand) return 0;
  return ctx.accountMaand.filter((r) => r.month.slice(0, 10) === ctx.venster.maand).reduce((s, r) => s + (Number(r.conversions) || 0), 0);
}

/** Verkoopt het account online? Shopping of PMax, of in minstens de helft van de maanden met conversies een waarde. */
function isEcommerce(ctx: AccountContext): boolean {
  if (actief(ctx).some((c) => c.campaign_type === "SHOPPING" || c.campaign_type === "PERFORMANCE_MAX")) return true;
  const metConv = ctx.accountMaand.filter((r) => (Number(r.conversions) || 0) > 0);
  const metWaarde = metConv.filter((r) => (Number(r.conversions_value) || 0) > 0);
  return metConv.length > 0 && metWaarde.length * 2 >= metConv.length;
}

function meetcontroleVan(ctx: AccountContext) {
  const eind = ctx.venster.soort === "volle_maand" ? ctx.venster.maand : null;
  return meetcontrole(ctx.accountMaand, eind, isEcommerce(ctx), (n) => bedrag(ctx, n));
}

/**
 * Doelen bij campagnes van één type (#16 Search, #21 PMax, #28 Shopping). Alleen campagnes die
 * niet beëindigd zijn, en alleen strategieën die een doel KUNNEN hebben; een onbekend doel is
 * onbekend, geen 0 (campagnetypes.ts, doelStand).
 */
function doelenOordeel(ctx: AccountContext, type: string): { score: AuditScore; comments: string; confidence: "high" | "medium" | "low" } {
  const label = typeNaam(type);
  const alle = ctx.campaigns.filter((c) => c.campaign_type === type);
  const camp = alle.filter((c) => !isBeeindigd(c.serving_status));
  const beeindigd = alle.length - camp.length;
  const nietGeteld = beeindigd > 0 ? ` ${beeindigd} beëindigde campagne(s) niet meegeteld.` : "";
  if (camp.length === 0) return { score: "Niet van toepassing", comments: `Geen actieve ${label}-campagnes.${nietGeteld}`, confidence: "high" };
  const standen = camp.map((c) => ({ c, stand: doelStand(c) }));
  const kan = standen.filter((x) => x.stand !== "geen_doel_mogelijk");
  const telling = (lijst: typeof standen) => {
    const per = new Map<string, number>();
    for (const x of lijst) per.set(x.c.bidding_strategy, (per.get(x.c.bidding_strategy) ?? 0) + 1);
    return [...per].map(([k, v]) => `${k} ${v}x`).join(", ");
  };
  if (kan.length === 0) {
    return { score: "Niet van toepassing", comments: `Geen van de ${camp.length} actieve ${label}-campagnes biedt op een strategie met een CPA- of ROAS-doel (${telling(standen)}). Of dat bewust is, beoordeelt #11.${nietGeteld}`, confidence: "high" };
  }
  const met = kan.filter((x) => x.stand === "met_doel");
  const zonder = kan.filter((x) => x.stand === "zonder_doel");
  const onbekend = kan.filter((x) => x.stand === "onbekend");
  const beoordeelbaar = met.length + zonder.length;
  const delen = [`${kan.length} actieve ${label}-campagne(s) op een strategie met een mogelijk doel (${telling(kan)}): ${met.length} met doel`];
  if (zonder.length > 0) delen.push(`${zonder.length} zonder`);
  if (onbekend.length > 0) delen.push(`${onbekend.length} onbekend (doel niet gelezen: een portfoliostrategie waarvan het doel niet opgehaald is, of een rij van vóór migratie 134)`);
  const geenMogelijk = camp.length - kan.length;
  const comments = `${delen.join(", ")}.${geenMogelijk > 0 ? ` ${geenMogelijk} campagne(s) op een strategie zonder doel (${telling(standen.filter((x) => x.stand === "geen_doel_mogelijk"))}) tellen niet mee.` : ""}${nietGeteld}`;
  if (beoordeelbaar === 0 || onbekend.length > beoordeelbaar) return { score: "Niet beoordeeld", comments, confidence: "low" };
  const pct = met.length / beoordeelbaar;
  const confidence = onbekend.length > 0 ? "medium" : "high";
  if (pct >= 0.8) return { score: "Goed", comments, confidence };
  if (pct >= 0.5) return { score: "Voldoende", comments, confidence };
  return { score: "Onvoldoende", comments, confidence };
}

/** Zoekpartners en Display voor de campagnes van één type (#17 Search, #32 Shopping). */
function netwerkOordeel(ctx: AccountContext, type: "SEARCH" | "SHOPPING"): { score: AuditScore; comments: string; confidence: "high" | "medium" | "low" } {
  const label = typeNaam(type);
  const namen = new Set(ctx.campaigns.filter((c) => c.campaign_type === type).map((c) => c.campaign_name));
  if (namen.size === 0) return { score: "Niet van toepassing", comments: `Geen ${label}-campagnes in dit account.`, confidence: "high" };
  const rijen = ctx.networkPerformance.filter((n) => namen.has(n.campaign_name));
  if (rijen.length === 0) return { score: "Niet beoordeeld", comments: `Geen netwerkcijfers voor de ${label}-campagnes.`, confidence: "low" };
  const searchPartners = rijen.filter((n) => n.network_type === "SEARCH_PARTNERS");
  const display = rijen.filter((n) => n.network_type === "CONTENT");
  const parts: string[] = [];
  if (searchPartners.length > 0) {
    const spCost = searchPartners.reduce((s, n) => s + n.cost, 0);
    const spConv = searchPartners.reduce((s, n) => s + n.conversions, 0);
    parts.push(`Zoekpartners: ${bedrag(ctx, spCost)} kosten, ${Math.round(spConv)} conversies`);
  }
  if (display.length > 0) {
    const dCost = display.reduce((s, n) => s + n.cost, 0);
    const dConv = display.reduce((s, n) => s + n.conversions, 0);
    parts.push(`Display netwerk: ${bedrag(ctx, dCost)} kosten, ${Math.round(dConv)} conversies`);
  }
  if (parts.length === 0) return { score: "Goed", comments: `De ${label}-campagnes draaien niet op zoekpartners of het Display-netwerk.`, confidence: "high" };
  return { score: "Voldoende", comments: `${label}-campagnes: ${parts.join(". ")}. Controleer of de prestaties de kosten rechtvaardigen.`, confidence: "medium" };
}

/** #18 en #30 via zoektermen.ts. */
function zoektermOordeel(ctx: AccountContext, type: "SEARCH" | "SHOPPING"): { score: AuditScore; comments: string; confidence: "high" | "medium" | "low" } {
  if (!ctx.uitsluitingen) return { score: "Niet beoordeeld", comments: "De uitsluitingszoekwoorden konden niet worden gelezen.", confidence: "low" };
  const dagen = dagenSindsEinde(ctx.venster, ctx.vandaag);
  return beoordeelZoektermen({
    type,
    zoektermen: ctx.searchTerms.map((t) => ({ search_term: t.search_term, campaign_name: t.campaign_name, clicks: Number(t.clicks) || 0, cost: Number(t.cost) || 0, conversions: Number(t.conversions) || 0 })),
    typeVanCampagne: new Map(ctx.campaigns.map((c) => [c.campaign_name, c.campaign_type])),
    actieveCampagnes: actief(ctx).filter((c) => c.campaign_type === type).map((c) => c.campaign_name),
    uitsluitingen: ctx.uitsluitingen,
    accountNaam: ctx.accountNaam,
    vensterKort: ctx.venster.kort,
    rijp: ctx.venster.soort === "volle_maand" && dagen != null && dagen >= ctx.vertragingDagen,
    dagenSindsEinde: dagen,
    vertragingDagen: ctx.vertragingDagen,
    geld: (n) => bedrag(ctx, n),
  });
}

/**
 * #27 zonder PMax. Hier stond "Overweeg PMax als aanvulling", op een account met een ROAS van 0,83,
 * zonder productcijfers en met een eerdere PMax die $1.041 kostte voor $150 waarde. PMax is alleen
 * een optie onder voorwaarden; die staan er nu bij, met hoe het account er nu op staat.
 */
function pmaxVoorwaarden(ctx: AccountContext, shopping: AccountContext["campaigns"]): { score: AuditScore; comments: string; confidence: "high" | "medium" | "low" } {
  const namen = new Set(shopping.map((c) => c.campaign_name));
  const shopMaand = ctx.campaignMonthly.filter((r) => namen.has(r.campaign_name) || r.campaign_type === "SHOPPING");
  const conv = shopMaand.reduce((s, r) => s + (Number(r.conversions) || 0), 0);
  // De historie over twaalf maanden, per campagne opgeteld (Performance Max in januari en februari:
  // 450 + 591 = 1.041 kosten voor 150 waarde). Zonder die rijen (oude context) de venstermaand.
  const perPmax = new Map<string, { cost: number; conversions_value: number; maanden: string[] }>();
  const pmaxRijen = ctx.pmaxHistorie ?? ctx.campaignMonthly.filter((r) => r.campaign_type === "PERFORMANCE_MAX").map((r) => ({ ...r, month: ctx.venster.maand ?? "" }));
  for (const r of pmaxRijen) {
    if (!((Number(r.cost) || 0) > 0)) continue;
    const t = perPmax.get(r.campaign_name) ?? { cost: 0, conversions_value: 0, maanden: [] };
    t.cost += Number(r.cost) || 0;
    t.conversions_value += Number(r.conversions_value) || 0;
    t.maanden.push(String(r.month).slice(0, 7));
    perPmax.set(r.campaign_name, t);
  }
  const oudePmax = [...perPmax.entries()].map(([campaign_name, t]) => ({ campaign_name, ...t }));
  const meet = meetcontroleVan(ctx);
  const stand: string[] = [
    // Eigenaar, vraag 19 (10 dec 2026): PMax hoeft geen 50 conversies; de lat per campagne staat in maand-v3/drempels.ts.
    `conversievolume: ${eenDecimaal(conv)} Shopping-conversies in ${ctx.venster.kort}`,
    ctx.products.length > 0 ? `feed: er komen productcijfers binnen (${ctx.products.length} producten)` : "feed: er komen geen productcijfers binnen; eerst de feed en de productsync controleren",
    `budget: ruimte om minstens ${PMAX_EVALUATIE_WEKEN} weken naast Shopping te draaien voordat je haar beoordeelt`,
    "kannibalisatie: PMax gaat bij dezelfde producten voor Standard Shopping; test op een deel van het assortiment en meet de Shopping-omzet mee",
  ];
  if (meet.score === "Onvoldoende") stand.unshift("meting: de meetcontrole (#50) faalt; met een onbetrouwbare waarde stuurt PMax op de verkeerde conversies");
  const historie = oudePmax.length > 0
    ? ` Eerdere PMax in de twaalf maanden tot en met ${ctx.venster.kort}, niet meer in de instellingen: ${oudePmax.map((r) => `${r.campaign_name} (${[...new Set(r.maanden)].sort().join(", ")}: ${bedrag(ctx, r.cost)} kosten, ${bedrag(ctx, r.conversions_value)} waarde)`).join(", ")}.`
    : "";
  return {
    score: "Voldoende",
    comments: `${shopping.length} Shopping-campagne(s), geen PMax. PMax naast Shopping is alleen een optie onder voorwaarden: ${stand.join("; ")}.${historie}`,
    confidence: "medium",
  };
}

// De EER (EU, IJsland, Liechtenstein, Noorwegen) plus het VK en Zwitserland, met een AVG-achtig regime.
const AVG_LANDEN = new Set([
  "AT", "BE", "BG", "HR", "CY", "CZ", "DK", "EE", "FI", "FR", "DE", "GR", "HU", "IE", "IT", "LV", "LT", "LU", "MT", "NL",
  "PL", "PT", "RO", "SK", "SI", "ES", "SE", "IS", "LI", "NO", "GB", "CH",
]);

/**
 * Handmatige punten die alleen gelden waar ze gelden. #45 (AVG) aan een account dat alleen in de VS
 * adverteert, was een vraag over een wet die daar niet geldt (Meubelvoorbeeld.com, 8 december 2026).
 * Geeft de NvT-tekst terug, of null als het punt van toepassing is of de data het niet zegt.
 */
const toepasbaarheid: Record<number, (ctx: AccountContext) => string | null> = {
  45: (ctx) => {
    if (ctx.bronnen.geo?.status !== "geladen") return null;
    const metKosten = ctx.geo.filter((g) => (Number(g.cost) || 0) > 0);
    if (metKosten.length === 0 || metKosten.some((g) => !g.country_code)) return null;
    const landen = [...new Set(metKosten.map((g) => String(g.country_code).toUpperCase()))].sort();
    if (landen.some((l) => AVG_LANDEN.has(l))) return null;
    return `Het account adverteert in ${ctx.venster.kort} alleen buiten de EER, het VK en Zwitserland (${landen.join(", ")}). De AVG is hier niet het kader; toets de privacyregels die in die landen gelden.`;
  },
};

// ── Deterministic evaluators per template ID ───────────────────────────────

type Evaluator = (ctx: AccountContext) => { score: AuditScore; comments: string; confidence: "high" | "medium" | "low" };

const evaluators: Record<number, Evaluator> = {
  // #9: Tracking — conversie-acties primair/secundair correct?
  9: (ctx) => {
    const actions = ctx.conversionActions;
    if (actions.length === 0) return geenConversieacties(ctx);
    const primary = actions.filter((a) => a.category === "primary");
    const secondary = actions.filter((a) => a.category === "secondary");
    const active = actions.filter((a) => a.includedInDashboard);
    const names = actions.map((a) => `${a.name} (${a.category})`).slice(0, 5).join(", ");
    if (primary.length >= 1 && secondary.length >= 1) return { score: "Goed", comments: `${primary.length} primaire + ${secondary.length} secundaire actie(s). Correct ingedeeld: ${names}.`, confidence: "high" };
    if (primary.length >= 1) return { score: "Voldoende", comments: `${primary.length} primaire actie(s) maar geen secundaire. Acties: ${names}.`, confidence: "medium" };
    if (actions.length > 0 && primary.length === 0) return { score: "Onvoldoende", comments: `${actions.length} conversie-acties gevonden maar geen als primair gemarkeerd: ${names}. Configureer primair/secundair.`, confidence: "high" };
    return { score: "Voldoende", comments: `${active.length} actieve conversie-acties.`, confidence: "medium" };
  },

  // #10: Tracking — alle conversieacties correct?
  10: (ctx) => {
    const actions = ctx.conversionActions;
    if (actions.length === 0) return geenConversieacties(ctx);
    const active = actions.filter((a) => a.includedInDashboard);
    const names = actions.map((a) => a.name).slice(0, 5).join(", ");
    if (active.length === 0) return { score: "Onvoldoende", comments: `${actions.length} conversie-acties gevonden maar geen actief: ${names}.`, confidence: "high" };
    return { score: active.length >= 2 ? "Goed" : "Voldoende", comments: `${active.length} van ${actions.length} conversie-acties actief: ${names}.`, confidence: "medium" };
  },

  // #11: Bieding / Budget — biedstrategieën logisch?
  11: (ctx) => {
    const campaigns = ctx.campaigns.filter((c) => c.serving_status === "ELIGIBLE" || c.serving_status === "SERVING" || c.serving_status === "ENABLED");
    if (campaigns.length === 0) return { score: "Niet beoordeeld", comments: "Geen actieve campagnes gevonden.", confidence: "low" };
    const strategies = [...new Set(campaigns.map((c) => c.bidding_strategy))];
    const hasSmartBidding = strategies.some((s) => ["TARGET_CPA", "TARGET_ROAS", "MAXIMIZE_CONVERSIONS", "MAXIMIZE_CONVERSION_VALUE"].includes(s));
    const hasManual = strategies.some((s) => ["MANUAL_CPC", "MANUAL_CPM"].includes(s));
    if (hasSmartBidding && !hasManual) return { score: "Goed", comments: `Smart bidding actief (${strategies.join(", ")}). Logisch bij voldoende conversies.`, confidence: "high" };
    if (hasManual && !hasSmartBidding) return { score: "Onvoldoende", comments: `Alleen handmatig bieden (${strategies.join(", ")}). Overweeg smart bidding bij voldoende volume.`, confidence: "medium" };
    return { score: "Voldoende", comments: `Mix van strategieën: ${strategies.join(", ")}. Controleer of handmatige campagnes bewust zijn.`, confidence: "medium" };
  },

  // #12: Budget toereikend?
  12: (ctx) => {
    const isData = ctx.impressionShare;
    if (isData.length === 0) return { score: "Niet beoordeeld", comments: "Geen impression share data beschikbaar.", confidence: "low" };
    const budgetLost = isData.filter((c) => (c.search_budget_lost_is ?? 0) > IS_LOSS_ALARM_PCT / 100);
    if (budgetLost.length === 0) return { score: "Goed", comments: `Geen campagnes met >${IS_LOSS_ALARM_PCT}% IS verlies door budget.`, confidence: "high" };
    const names = budgetLost.map((c) => c.campaign_name).slice(0, 3).join(", ");
    return { score: "Onvoldoende", comments: `${budgetLost.length} campagne(s) verliezen >${IS_LOSS_ALARM_PCT}% IS door budget: ${names}.`, confidence: "high" };
  },

  // #13: Zoekwoorden logisch + matchtype?
  13: (ctx) => {
    if (ctx.keywords.length === 0) return { score: "Niet beoordeeld", comments: "Geen keyword data beschikbaar.", confidence: "low" };
    const matchTypes = [...new Set(ctx.keywords.map((k) => k.match_type))];
    const broadCount = ctx.keywords.filter((k) => k.match_type === "BROAD").length;
    const exactCount = ctx.keywords.filter((k) => k.match_type === "EXACT").length;
    const phraseCount = ctx.keywords.filter((k) => k.match_type === "PHRASE").length;
    const total = ctx.keywords.length;
    const broadPct = Math.round((broadCount / total) * 100);
    const comments = `${total} keywords: ${exactCount} exact, ${phraseCount} phrase, ${broadCount} broad (${broadPct}%).`;
    if (broadPct > 80) return { score: "Onvoldoende", comments: comments + " Te veel broad match zonder controle.", confidence: "medium" };
    if (matchTypes.length >= 2) return { score: "Voldoende", comments, confidence: "medium" };
    return { score: "Goed", comments, confidence: "medium" };
  },

  // #14: Zoekwoorden logisch gesegmenteerd?
  14: (ctx) => {
    if (ctx.keywords.length === 0) return { score: "Niet beoordeeld", comments: "Geen keyword data.", confidence: "low" };
    const adGroups = [...new Set(ctx.keywords.map((k) => k.ad_group_name))];
    const avgPerGroup = Math.round(ctx.keywords.length / adGroups.length);
    const comments = `${ctx.keywords.length} keywords over ${adGroups.length} ad groups (gem. ${avgPerGroup} per groep).`;
    if (avgPerGroup > 30) return { score: "Onvoldoende", comments: comments + " Ad groups zijn te breed — overweeg opsplitsen.", confidence: "medium" };
    if (avgPerGroup > 15) return { score: "Voldoende", comments, confidence: "medium" };
    return { score: "Goed", comments: comments + " Goede segmentatie.", confidence: "medium" };
  },

  // #15: DSA aanwezig en logisch?
  15: (ctx) => {
    if (ctx.campaigns.length === 0) return { score: "Niet beoordeeld", comments: "Geen campagnes.", confidence: "low" };
    const dsaCampaigns = ctx.campaigns.filter((c) =>
      c.campaign_name.toLowerCase().includes("dsa") || c.campaign_type === "DYNAMIC_SEARCH_ADS"
    );
    // Hier stond "Onvoldoende: Overweeg DSA voor keyword-discovery". Google brengt dynamische
    // zoekadvertenties onder in AI Max voor zoekcampagnen; een NIEUWE DSA-campagne aanraden is dan
    // advies voor een product dat verdwijnt. Geen datum: die is hier niet te bevestigen.
    if (dsaCampaigns.length === 0) return { score: "Niet van toepassing", comments: "Geen dynamische zoekadvertenties (DSA) in dit account. Google brengt DSA onder in AI Max voor zoekcampagnes, dus een nieuwe DSA-campagne opzetten ligt niet voor de hand. AI Max op een bestaande zoekcampagne is alleen een optie bij voldoende conversievolume, een betrouwbare meting en een bijgehouden lijst met uitsluitingen.", confidence: "medium" };
    return { score: "Voldoende", comments: `DSA-campagne(s) actief: ${dsaCampaigns.map((c) => c.campaign_name).join(", ")}. Google brengt DSA onder in AI Max voor zoekcampagnes: plan de overstap en vergelijk de zoektermen voor en na.`, confidence: "medium" };
  },

  // #16: Correcte campagnedoelen?
  16: (ctx) => {
    if (ctx.campaigns.length === 0) return { score: "Niet beoordeeld", comments: "Geen campagnes.", confidence: "low" };
    return doelenOordeel(ctx, "SEARCH");
  },

  // #17: Zoekpartners / Display netwerken? Alleen de Search-campagnes: de Display-kosten van een
  // Demand Gen-remarketingcampagne stonden hier eerst onder Search (8 december 2026).
  17: (ctx) => netwerkOordeel(ctx, "SEARCH"),

  // #18: Negatives toegevoegd en georganiseerd? Leest ads_negative_keywords en de Search-zoektermen
  // (zoektermen.ts; daar staat waarom de oude "95% waste" niet klopte).
  18: (ctx) => zoektermOordeel(ctx, "SEARCH"),

  // #19: Kwaliteitsscore?
  19: (ctx) => {
    const withQs = ctx.keywords.filter((k) => k.quality_score !== null && k.quality_score !== undefined);
    if (withQs.length === 0) return { score: "Niet beoordeeld", comments: "Quality Score data niet beschikbaar.", confidence: "low" };

    // Kosten-gewogen, net als de losse QS-analyse. Hier stond een rekenkundig gemiddelde, en dat
    // weegt veertig goedkope longtail-woorden zwaarder dan drie dure kopwoorden waar het budget
    // in zit. Op een account met 97% van de spend in QS-3-termen gaf dat "Goed" (8,6) terwijl de
    // QS-analyse "Onvoldoende" (3,2) meldde — twee oordelen over hetzelfde account, uit hetzelfde
    // product. De redenering staat bij spendWeightedQualityScore: een dure lage-QS-term weegt
    // zwaarder dan tien goedkope.
    const gewogen = spendWeightedQualityScore(
      withQs.map((k) => ({ quality_score: k.quality_score, cost: k.cost, clicks: k.clicks, impressions: k.impressions }))
    );
    // Zonder spend valt er niets te wegen (alles gepauzeerd); dan is het aantal het enige dat er is.
    const avg = gewogen ?? withQs.reduce((sum, k) => sum + (k.quality_score ?? 0), 0) / withQs.length;
    const low = withQs.filter((k) => (k.quality_score ?? 0) < 5).length;
    const grondslag = gewogen == null ? "ongewogen, geen spend op de QS-woorden" : "kosten-gewogen";
    const comments = `Gemiddelde QS: ${avg.toFixed(1)}/10 (${grondslag}) over ${withQs.length} keywords. ${low} keywords met QS < 5.`;
    if (avg >= 7) return { score: "Goed", comments, confidence: "high" };
    if (avg >= 5) return { score: "Voldoende", comments, confidence: "high" };
    return { score: "Onvoldoende", comments, confidence: "high" };
  },

  // #20: RSA's compleet + CTR Boosters?
  20: (ctx) => {
    if (ctx.creatives.length === 0) return { score: "Niet beoordeeld", comments: "Geen creative data.", confidence: "low" };
    const rsas = ctx.creatives.filter((c) => c.ad_type === "RESPONSIVE_SEARCH_AD");
    if (rsas.length === 0) return { score: "Onvoldoende", comments: "Geen RSA's gevonden.", confidence: "high" };
    // leesTekstLijst: de sync slaat de koppen als JSON-string op; .length telde tekens (rsa.ts).
    const onleesbaar = rsas.filter((r) => leesTekstLijst(r.headlines) === null || leesTekstLijst(r.descriptions) === null);
    if (onleesbaar.length === rsas.length) return { score: "Niet beoordeeld", comments: `${rsas.length} RSA's, maar de koppen en beschrijvingen zijn niet leesbaar opgeslagen.`, confidence: "low" };
    // Eigenaar, vraag 24 (10 dec 2026): liever 5 koppen dan 15; compleet vanaf DREMPELS.rsaMinKoppen (was 10).
    const k = DREMPELS.rsaMinKoppen;
    const incomplete = rsas.filter((r) => (leesTekstLijst(r.headlines)?.length ?? 0) < k || (leesTekstLijst(r.descriptions)?.length ?? 0) < 3);
    if (incomplete.length === 0) return { score: "Goed", comments: `${rsas.length} RSA's, allemaal met ${k}+ headlines en 3+ descriptions.`, confidence: "high" };
    return { score: "Voldoende", comments: `${rsas.length} RSA's gevonden, ${incomplete.length} onvolledig (<${k} headlines of <3 descriptions).`, confidence: "high" };
  },

  // #21: PMAX campagnedoelen?
  21: (ctx) => {
    const pmax = ctx.campaigns.filter((c) => c.campaign_type === "PERFORMANCE_MAX");
    if (pmax.length === 0) return { score: "Niet van toepassing", comments: "Geen PMax campagnes in dit account.", confidence: "high" };
    return doelenOordeel(ctx, "PERFORMANCE_MAX");
  },

  // #23: PMAX branded zoektermen?
  23: (ctx) => {
    const pmax = ctx.campaigns.filter((c) => c.campaign_type === "PERFORMANCE_MAX");
    if (pmax.length === 0) return { score: "Niet van toepassing", comments: "Geen PMax campagnes in dit account.", confidence: "high" };
    const brandShopping = ctx.campaigns.filter((c) =>
      c.campaign_type === "SHOPPING" && c.campaign_name.toLowerCase().includes("brand")
    );
    if (brandShopping.length > 0) return { score: "Goed", comments: `PMax actief + branded Shopping campagne aanwezig (${brandShopping[0].campaign_name}). Goed ingericht.`, confidence: "medium" };
    return { score: "Voldoende", comments: `PMax actief maar geen branded Shopping campagne gevonden. Controleer of branded termen zijn uitgesloten via Google Support.`, confidence: "low" };
  },

  // #24: Audience signals. Worden niet gesynchroniseerd; met PMax handmatig, zonder PMax n.v.t.
  // Hier stond geen evaluator, en dan zei de audit "Gedeeltelijke data beschikbaar" over data die
  // er niet is.
  24: (ctx) => {
    const pmax = actief(ctx).filter((c) => c.campaign_type === "PERFORMANCE_MAX");
    if (pmax.length === 0) return { score: "Niet van toepassing", comments: "Geen actieve PMax-campagnes in dit account.", confidence: "high" };
    return { score: "Niet beoordeeld", comments: `${pmax.length} PMax-campagne(s); de doelgroepsignalen worden niet gesynchroniseerd. Controleer ze handmatig per assetgroep.`, confidence: "low" };
  },

  // #25: PMAX assets?
  // #25 vroeg "zijn assets toegevoegd en geoptimaliseerd?" en telde assetgroepen MET IMPRESSIES.
  // Dat is een andere vraag: een groep die draait op twee koppen en zonder video kreeg
  // "Voldoende", want hij had impressies. Nu tegen Google's eigen minima per veldtype, via
  // dezelfde analyse als de assetkaart op het dashboard (lib/pmax/assetdekking.ts).
  25: (ctx) => {
    const pmax = ctx.campaigns.filter((c) => c.campaign_type === "PERFORMANCE_MAX");
    if (pmax.length === 0) return { score: "Niet van toepassing", comments: "Geen PMax campagnes in dit account.", confidence: "high" };
    if (ctx.pmaxAssets.length === 0) return { score: "Niet beoordeeld", comments: "Geen asset performance data beschikbaar.", confidence: "low" };

    const d = analyseerAssetdekking(ctx.pmaxAssets);
    const onvolledig = d.groepen.filter((g) => g.tekorten.length > 0).length;
    const zonderVideo = d.zonderVideo.length;
    const comments = `${d.groepen.length} assetgroepen: ${d.compleet} voldoen aan alle minima, ${onvolledig} onder Google's minimum, ${zonderVideo} zonder eigen video.`;

    // Onder het minimum is geen smaakkwestie: zo'n groep draait niet op alle plaatsingen.
    if (onvolledig > 0) return { score: "Onvoldoende", comments, confidence: "high" };
    // Video is formeel optioneel, dus dat drukt het oordeel niet naar onvoldoende.
    if (zonderVideo > 0) return { score: "Voldoende", comments, confidence: "high" };
    return { score: "Goed", comments, confidence: "high" };
  },

  // #26 + #33: Product performance verdeling
  26: (ctx) => {
    if (!actief(ctx).some((c) => c.campaign_type === "PERFORMANCE_MAX")) return { score: "Niet van toepassing", comments: "Geen actieve PMax-campagnes in dit account.", confidence: "high" };
    return evaluateProductPerformance(ctx);
  },
  33: (ctx) => evaluateProductPerformance(ctx),

  // #27: Shopping + PMAX kannibalisatie?
  27: (ctx) => {
    const shopping = ctx.campaigns.filter((c) => c.campaign_type === "SHOPPING");
    const pmax = ctx.campaigns.filter((c) => c.campaign_type === "PERFORMANCE_MAX");
    if (shopping.length === 0 && pmax.length === 0) return { score: "Niet van toepassing", comments: "Geen Shopping of PMax campagnes in dit account.", confidence: "high" };
    if (shopping.length > 0 && pmax.length > 0) return { score: "Voldoende", comments: `Beide actief: ${shopping.length} Shopping + ${pmax.length} PMax. Controleer op kannibalisatie.`, confidence: "medium" };
    if (pmax.length > 0) return { score: "Goed", comments: `${pmax.length} PMax campagne(s) actief, geen Standard Shopping.`, confidence: "medium" };
    return pmaxVoorwaarden(ctx, shopping);
  },

  // #30: Shopping negatives? Alleen de Shopping-zoektermen; was een kopie van #18 over beide.
  30: (ctx) => zoektermOordeel(ctx, "SHOPPING"),

  // #32: Shopping zoekpartners? Alleen de Shopping-campagnes.
  32: (ctx) => netwerkOordeel(ctx, "SHOPPING"),

  // #34: Remarketing campagnes actief?
  34: (ctx) => {
    if (ctx.campaigns.length === 0) return { score: "Niet beoordeeld", comments: "Geen campagnes.", confidence: "low" };
    const remarketing = remarketingCampagnes(ctx);
    if (remarketing.length > 0) return { score: "Goed", comments: `${remarketing.length} remarketing campagne(s) actief: ${remarketing.map((c) => c.campaign_name).slice(0, 3).join(", ")}.`, confidence: "high" };
    return { score: "Onvoldoende", comments: "Geen remarketing campagnes gevonden (Display, Discovery, YouTube, Demand Gen). Overweeg remarketing op te zetten.", confidence: "high" };
  },

  // #37: Remarketing biedstrategie logisch?
  37: (ctx) => {
    const remarketing = remarketingCampagnes(ctx);
    if (remarketing.length === 0) return { score: "Niet van toepassing", comments: "Geen remarketing campagnes in dit account.", confidence: "high" };
    const strategies = [...new Set(remarketing.map((c) => c.bidding_strategy))];
    return { score: "Voldoende", comments: `Remarketing biedstrategieën: ${strategies.join(", ")}.`, confidence: "medium" };
  },

  // #40: Campagnestructuur logisch?
  40: (ctx) => {
    if (ctx.campaigns.length === 0) return { score: "Niet beoordeeld", comments: "Geen campagnes.", confidence: "low" };
    const types = [...new Set(ctx.campaigns.map((c) => c.campaign_type))];
    const count = ctx.campaigns.length;
    const activeCount = ctx.campaigns.filter((c) => ["ELIGIBLE", "SERVING", "ENABLED"].includes(c.serving_status)).length;
    const comments = `${count} campagnes (${activeCount} actief) over ${types.length} type(s): ${types.join(", ")}.`;
    if (count <= 5) return { score: "Goed", comments: comments + " Compact en overzichtelijk.", confidence: "medium" };
    if (count <= 15) return { score: "Voldoende", comments, confidence: "medium" };
    return { score: "Voldoende", comments: comments + " Relatief veel campagnes — controleer of structuur logisch is.", confidence: "low" };
  },

  // #22: PMax URL uitbreiding?
  22: (ctx) => {
    if (ctx.pmaxUrlExpansion.length === 0) {
      const pmax = ctx.campaigns.filter((c) => c.campaign_type === "PERFORMANCE_MAX");
      if (pmax.length === 0) return { score: "Niet van toepassing", comments: "Geen PMax campagnes in dit account.", confidence: "high" };
      return { score: "Niet beoordeeld", comments: "URL expansion data niet beschikbaar.", confidence: "low" };
    }
    const optedOut = ctx.pmaxUrlExpansion.filter((p) => p.urlExpansionOptOut);
    const notOptedOut = ctx.pmaxUrlExpansion.filter((p) => !p.urlExpansionOptOut);
    if (notOptedOut.length === 0) return { score: "Goed", comments: `URL uitbreiding uitgeschakeld bij alle ${ctx.pmaxUrlExpansion.length} PMax campagne(s). Goed — geen irrelevante URL's.`, confidence: "high" };
    if (optedOut.length > 0) return { score: "Voldoende", comments: `${optedOut.length} van ${ctx.pmaxUrlExpansion.length} PMax campagnes met URL uitbreiding uit. ${notOptedOut.map((p) => p.campaignName).join(", ")} heeft het nog aan.`, confidence: "high" };
    return { score: "Onvoldoende", comments: `URL uitbreiding staat aan bij alle ${ctx.pmaxUrlExpansion.length} PMax campagne(s): ${notOptedOut.map((p) => p.campaignName).join(", ")}. Overweeg uitschakelen of irrelevante URL's uitsluiten.`, confidence: "high" };
  },

  // #28: Shopping campagnedoelen?
  28: (ctx) => {
    const shopping = ctx.campaigns.filter((c) => c.campaign_type === "SHOPPING");
    if (shopping.length === 0) return { score: "Niet van toepassing", comments: "Geen Shopping campagnes in dit account.", confidence: "high" };
    return doelenOordeel(ctx, "SHOPPING");
  },

  // #29: Product filters (via account structure — product group counts)
  29: (ctx) => {
    const shopping = ctx.campaigns.filter((c) => c.campaign_type === "SHOPPING");
    if (shopping.length === 0) return { score: "Niet van toepassing", comments: "Geen Shopping campagnes in dit account.", confidence: "high" };
    // If we have product data, check if there's segmentation
    if (ctx.products.length > 0) {
      const campaigns = [...new Set(ctx.products.map((p) => p.campaign_name))];
      return { score: "Voldoende", comments: `${ctx.products.length} producten actief over ${campaigns.length} campagne(s). Controleer handmatig of filters optimaal zijn.`, confidence: "low" };
    }
    return { score: "Niet beoordeeld", comments: "Geen productdata beschikbaar om filters te beoordelen.", confidence: "low" };
  },

  // #31: Shopping prioriteitsinstellingen?
  31: (ctx) => {
    if (ctx.shoppingPriorities.length === 0) {
      const shopping = ctx.campaigns.filter((c) => c.campaign_type === "SHOPPING");
      if (shopping.length === 0) return { score: "Niet van toepassing", comments: "Geen Shopping campagnes in dit account.", confidence: "high" };
      return { score: "Niet beoordeeld", comments: "Prioriteitsdata niet beschikbaar.", confidence: "low" };
    }
    const priorities = ctx.shoppingPriorities.map((s) => `${s.campaignName}: prioriteit ${s.priority}`);
    const uniquePriorities = [...new Set(ctx.shoppingPriorities.map((s) => s.priority))];
    if (ctx.shoppingPriorities.length === 1) return { score: "Goed", comments: `1 Shopping campagne: ${priorities[0]}. Prioriteit n.v.t. bij enkele campagne.`, confidence: "high" };
    if (uniquePriorities.length === 1) return { score: "Onvoldoende", comments: `${ctx.shoppingPriorities.length} Shopping campagnes met dezelfde prioriteit (${uniquePriorities[0]}). Differentieer voor betere controle.`, confidence: "high" };
    return { score: "Goed", comments: `Shopping prioriteiten gedifferentieerd: ${priorities.join(", ")}.`, confidence: "high" };
  },

  // #35: Remarketing doelgroepen gesegmenteerd?
  35: (ctx) => {
    const remarketing = remarketingCampagnes(ctx);
    if (remarketing.length === 0) return { score: "Niet van toepassing", comments: "Geen remarketing campagnes in dit account.", confidence: "high" };
    // Check if there are multiple remarketing campaigns (sign of segmentation)
    if (remarketing.length >= 3) return { score: "Goed", comments: `${remarketing.length} remarketing campagnes: ${remarketing.map((c) => c.campaign_name).slice(0, 4).join(", ")}. Goede segmentatie.`, confidence: "medium" };
    if (remarketing.length === 2) return { score: "Voldoende", comments: `${remarketing.length} remarketing campagnes. Overweeg verdere segmentatie (bijv. op basis van tijd/intentie).`, confidence: "medium" };
    return { score: "Onvoldoende", comments: `Slechts 1 remarketing campagne (${remarketing[0].campaign_name}). Overweeg segmentatie op basis van activiteit, intentie en tijd.`, confidence: "medium" };
  },

  // #36: Uitsluitingsplaatsingen?
  36: (ctx) => {
    // Er worden geen plaatsingsuitsluitingen gesynchroniseerd: met zulke campagnes is dit handmatig
    // werk, geen "Voldoende" (die telde mee in het sectiegemiddelde zonder meting).
    const display = actief(ctx).filter((c) => DOELGROEP_TYPES.includes(c.campaign_type));
    if (display.length === 0) return { score: "Niet van toepassing", comments: `Geen actieve ${typenTekst(DOELGROEP_TYPES)}-campagnes in dit account.`, confidence: "high" };
    return { score: "Niet beoordeeld", comments: `${display.length} campagne(s) op plaatsingen (${campagnesMetType(display)}). Uitsluitingsplaatsingen worden niet gesynchroniseerd: controleer handmatig of slecht presterende plaatsingen zijn uitgesloten.`, confidence: "low" };
  },

  // #38: Geoptimaliseerd targeting (optimized targeting)?
  38: (ctx) => {
    if (ctx.adGroupTargeting.length === 0) {
      const remarketing = actief(ctx).filter((c) => DOELGROEP_TYPES.includes(c.campaign_type));
      if (remarketing.length === 0) return { score: "Niet van toepassing", comments: `Geen actieve ${typenTekst(DOELGROEP_TYPES)}-campagnes in dit account.`, confidence: "high" };
      return { score: "Niet beoordeeld", comments: `${remarketing.length} campagne(s) met doelgroeptargeting (${campagnesMetType(remarketing)}), maar geen targetinginstellingen opgehaald. Controleer handmatig of geoptimaliseerd targeting aanstaat.`, confidence: "low" };
    }
    const optimizedOn = ctx.adGroupTargeting.filter((t) => t.optimizedTargetingEnabled);
    const optimizedOff = ctx.adGroupTargeting.filter((t) => !t.optimizedTargetingEnabled);
    if (optimizedOn.length === 0) return { score: "Goed", comments: `Geoptimaliseerd targeting uit bij alle ${ctx.adGroupTargeting.length} ad group(s). Goed voor remarketing.`, confidence: "high" };
    if (optimizedOff.length > 0) return { score: "Voldoende", comments: `${optimizedOn.length} van ${ctx.adGroupTargeting.length} ad groups met geoptimaliseerd targeting aan. Controleer of dit gewenst is.`, confidence: "medium" };
    return { score: "Onvoldoende", comments: `Geoptimaliseerd targeting staat aan bij alle ${ctx.adGroupTargeting.length} ad groups. Bij remarketing kan dit leiden tot irrelevant bereik.`, confidence: "medium" };
  },

  // #39: Frequentiebeheer?
  39: (ctx) => {
    if (ctx.frequencyCaps.length === 0) {
      const display = actief(ctx).filter((c) => DOELGROEP_TYPES.includes(c.campaign_type));
      if (display.length === 0) return { score: "Niet van toepassing", comments: `Geen actieve ${typenTekst(DOELGROEP_TYPES)}-campagnes in dit account.`, confidence: "high" };
      return { score: "Niet beoordeeld", comments: `${display.length} campagne(s) op plaatsingen (${campagnesMetType(display)}), maar geen frequentie-instellingen opgehaald. Controleer handmatig.`, confidence: "low" };
    }
    const withCap = ctx.frequencyCaps.filter((f) => f.hasFrequencyCap);
    const withoutCap = ctx.frequencyCaps.filter((f) => !f.hasFrequencyCap);
    if (withCap.length === ctx.frequencyCaps.length) return { score: "Goed", comments: `Frequentielimiet ingesteld bij alle ${ctx.frequencyCaps.length} campagne(s): ${withCap.map((f) => `${f.campaignName} (${f.capCount}/${f.capTimeUnit})`).slice(0, 3).join(", ")}.`, confidence: "high" };
    if (withoutCap.length === ctx.frequencyCaps.length) return { score: "Voldoende", comments: `Geen frequentielimiet ingesteld. Google Ads optimaliseert automatisch. Overweeg handmatige limiet bij hoge frequency.`, confidence: "medium" };
    return { score: "Voldoende", comments: `${withCap.length} van ${ctx.frequencyCaps.length} campagnes met frequentielimiet.`, confidence: "medium" };
  },

  // #41: AAR's (Auto Applied Recommendations)?
  41: () => {
    // Google Ads API doesn't expose AAR settings directly in a simple query
    // But we can give a meaningful "check this" response instead of "niet beoordeeld"
    // Niet gemeten is niet "Voldoende": die score trok Settings mee omhoog zonder één meting.
    return { score: "Niet beoordeeld", comments: "AAR-instellingen zijn niet via de API te verifiëren. Controleer in Google Ads onder Aanbevelingen > Automatisch toepassen; zet AAR's die biedingen, zoekwoorden of budgetten wijzigen uit.", confidence: "low" };
  },

  // #42: Plaatsingen/contentvormen uitgesloten?
  42: (ctx) => {
    const display = actief(ctx).filter((c) => PLAATSING_TYPES.includes(c.campaign_type));
    if (display.length === 0) return { score: "Niet van toepassing", comments: `Geen actieve campagnes die plaatsingen gebruiken (${typenTekst(PLAATSING_TYPES)}).`, confidence: "high" };
    return { score: "Niet beoordeeld", comments: `${display.length} campagne(s) met plaatsingen (${campagnesMetType(display)}). Contentuitsluitingen worden niet gesynchroniseerd: controleer handmatig in Accountinstellingen > Contentgeschiktheid of gevoelige en irrelevante categorieën zijn uitgesloten.`, confidence: "low" };
  },

  // #43: Locatie targeting correct?
  43: (ctx) => {
    if (ctx.locationTargets.length === 0) {
      return { score: "Niet beoordeeld", comments: "Geen locatietargeting opgehaald. Controleer handmatig.", confidence: "low" };
    }
    const locations = [...new Set(ctx.locationTargets.map((l) => l.location_name))];
    const campaignsWithTargets = [...new Set(ctx.locationTargets.map((l) => l.campaign_name))];
    return { score: "Goed", comments: `${campaignsWithTargets.length} campagne(s) met locatie targeting: ${locations.slice(0, 5).join(", ")}${locations.length > 5 ? ` (+${locations.length - 5} meer)` : ""}.`, confidence: "medium" };
  },

  // #44: Accounts gekoppeld (GA4, GMC, etc)?
  44: (ctx) => {
    // Can't fully verify linked accounts via standard API, but give actionable advice
    // Er wordt geen koppeling uitgelezen. Een Shopping-campagne bewijst dat Merchant Center ooit
    // gekoppeld is, niet dat de feed nu levert (Meubelvoorbeeld.com: 0 productrijen).
    const hasShopping = actief(ctx).some((c) => c.campaign_type === "SHOPPING" || c.campaign_type === "PERFORMANCE_MAX");
    const comments = hasShopping
      ? `Shopping/PMax-campagnes actief: Merchant Center is ooit gekoppeld${ctx.products.length === 0 ? ", maar er komen geen productcijfers binnen" : ""}. De koppelingen worden niet uitgelezen: controleer handmatig GA4, Merchant Center en Bedrijfsprofiel.`
      : "De koppelingen worden niet uitgelezen: controleer handmatig of GA4, Google Merchant Center (indien e-commerce) en Bedrijfsprofiel (indien lokaal) zijn gekoppeld.";
    return { score: "Niet beoordeeld", comments, confidence: "low" };
  },

  // ── PMAX Intelligence checks ──

  // #46: PMAX network mix gezond?
  46: (ctx) => {
    if (ctx.pmaxNetworkBreakdown.length === 0) {
      const pmax = ctx.campaigns.filter((c) => c.campaign_type === "PERFORMANCE_MAX");
      if (pmax.length === 0) return { score: "Niet van toepassing", comments: "Geen PMax campagnes in dit account.", confidence: "high" };
      return { score: "Niet beoordeeld", comments: "Geen PMAX network breakdown data beschikbaar.", confidence: "low" };
    }
    const totalCost = ctx.pmaxNetworkBreakdown.reduce((s, n) => s + n.cost, 0);
    const totalConv = ctx.pmaxNetworkBreakdown.reduce((s, n) => s + n.conversions, 0);
    // Alle bereikinventaris, niet alleen Display en YouTube: sinds API v23 komen Maps, Discover
    // en Gmail er als eigen kanalen bij, en die vielen hier buiten de telling.
    const browse = ctx.pmaxNetworkBreakdown.filter((n) => isBrowseNetwork(n.network_type));
    const displayCost = browse.reduce((s, n) => s + n.cost, 0);
    const displayConv = browse.reduce((s, n) => s + n.conversions, 0);
    const displayCostPct = totalCost > 0 ? Math.round((displayCost / totalCost) * 100) : 0;
    const displayConvPct = totalConv > 0 ? Math.round((displayConv / totalConv) * 100) : 0;
    const searchCost = ctx.pmaxNetworkBreakdown.filter((n) => n.network_type === "SEARCH").reduce((s, n) => s + n.cost, 0);
    const searchPct = totalCost > 0 ? Math.round((searchCost / totalCost) * 100) : 0;

    if (displayCostPct > 40 && displayConvPct < 15) return { score: "Onvoldoende", comments: `Display/Video neemt ${displayCostPct}% van PMAX spend maar levert slechts ${displayConvPct}% conversies. Groei komt van lage-kwaliteit inventory.`, confidence: "high" };
    if (searchPct < 20) return { score: "Voldoende", comments: `Search is slechts ${searchPct}% van PMAX spend. De campagne leunt zwaar op Display/Video/Shopping.`, confidence: "medium" };
    return { score: "Goed", comments: `Gezonde netwerkverdeling: Search ${searchPct}%, Display/Video ${displayCostPct}%. Conversies zijn proportioneel verdeeld.`, confidence: "high" };
  },

  // #47: Asset groups zonder conversies?
  47: (ctx) => {
    const pmax = ctx.campaigns.filter((c) => c.campaign_type === "PERFORMANCE_MAX");
    if (pmax.length === 0) return { score: "Niet van toepassing", comments: "Geen PMax campagnes in dit account.", confidence: "high" };
    if (ctx.assetGroups.length === 0) return { score: "Niet beoordeeld", comments: "Geen asset group data beschikbaar.", confidence: "low" };
    const zeroConv = ctx.assetGroups.filter((ag) => ag.conversions === 0 && ag.cost > 10);
    const wasteCost = zeroConv.reduce((s, ag) => s + ag.cost, 0);
    if (zeroConv.length === 0) return { score: "Goed", comments: `Alle ${ctx.assetGroups.length} asset groups leveren conversies.`, confidence: "high" };
    if (zeroConv.length > 2 || wasteCost > 100) return { score: "Onvoldoende", comments: `${zeroConv.length} asset group(s) zonder conversies (${bedrag(ctx, wasteCost)} waste): ${zeroConv.map((a) => a.asset_group_name).slice(0, 3).join(", ")}.`, confidence: "high" };
    return { score: "Voldoende", comments: `${zeroConv.length} asset group(s) met spend maar 0 conversies. Kleine waste (${bedrag(ctx, wasteCost)}).`, confidence: "medium" };
  },

  // #48: Asset kwaliteit?
  48: (ctx) => {
    const pmax = ctx.campaigns.filter((c) => c.campaign_type === "PERFORMANCE_MAX");
    if (pmax.length === 0) return { score: "Niet van toepassing", comments: "Geen PMax campagnes in dit account.", confidence: "high" };
    if (ctx.pmaxAssets.length === 0) return { score: "Niet beoordeeld", comments: "Geen asset performance data beschikbaar.", confidence: "low" };

    // ONTDUBBELD, en dat verandert de uitkomst. Hiervoor werd elke rij geteld, en die tabel heeft
    // één rij per asset per maand: bij zes maanden sync telde dezelfde kop zes keer. Erger nog,
    // een asset die in maart LOW was en in juli BEST kwam in ALLEBEI de bakken terecht, waarna de
    // drempel `low > best * 2` op verzonnen verhoudingen liep.
    const d = analyseerAssetdekking(ctx.pmaxAssets);
    const totaal = d.groepen.reduce((s, g) => s + g.perType.reduce((t, p) => t + p.aantal, 0), 0);
    const zwak = d.zwakTotaal;
    const onbeoordeeld = d.groepen.reduce((s, g) => s + g.perType.reduce((t, p) => t + p.onbeoordeeld, 0), 0);
    const beoordeeld = totaal - onbeoordeeld;
    const types = TYPES.filter((t) => d.groepen.some((g) => (g.perType.find((p) => p.type === t.type)?.aantal ?? 0) > 0));
    const comments = `${totaal} unieke assets over ${d.groepen.length} groep(en): ${zwak} met het label laag, ${onbeoordeeld} nog niet beoordeeld. Types aanwezig: ${types.map((t) => t.label).join(", ")}.`;

    // Het oordeel loopt over de BEOORDEELDE assets. Een verse groep waarin Google nog niets heeft
    // gewogen is niet slecht, en die als "goed" tellen zou net zo misleidend zijn.
    if (beoordeeld === 0) return { score: "Niet beoordeeld", comments: `${comments} Google heeft nog geen enkel oordeel gegeven.`, confidence: "low" };
    if (zwak >= 3 && zwak > beoordeeld / 3) return { score: "Onvoldoende", comments, confidence: "high" };
    if (zwak > 0) return { score: "Voldoende", comments, confidence: "high" };
    return { score: "Goed", comments, confidence: "high" };
  },

  // #49: Placement waste?
  49: (ctx) => {
    const pmax = ctx.campaigns.filter((c) => c.campaign_type === "PERFORMANCE_MAX");
    if (pmax.length === 0) return { score: "Niet van toepassing", comments: "Geen PMax campagnes in dit account.", confidence: "high" };
    if (ctx.pmaxPlacements.length === 0) return { score: "Niet beoordeeld", comments: "Geen placement data beschikbaar.", confidence: "low" };
    const waste = ctx.pmaxPlacements.filter((p) => p.cost > PMAX_PLACEMENT_MIN_COST && p.conversions === 0);
    const wasteCost = waste.reduce((s, p) => s + p.cost, 0);
    if (waste.length === 0) return { score: "Goed", comments: `${ctx.pmaxPlacements.length} plaatsingen geanalyseerd, geen significant waste gevonden.`, confidence: "high" };
    if (wasteCost > 100) return { score: "Onvoldoende", comments: `${bedrag(ctx, wasteCost)} verspild op ${waste.length} plaatsing(en) zonder conversies. Top: ${waste.slice(0, 3).map((p) => p.placement).join(", ")}.`, confidence: "high" };
    return { score: "Voldoende", comments: `${waste.length} plaatsing(en) met spend maar 0 conversies (${bedrag(ctx, wasteCost)}). Beperkte waste.`, confidence: "medium" };
  },

  // #50: Meetcontrole (meetcontrole.ts): waarde per conversie, ROAS, CPA-trend over 12 maanden.
  50: (ctx) => {
    const m = meetcontroleVan(ctx);
    return { score: m.score, comments: m.comments, confidence: m.confidence };
  },
};

function evaluateProductPerformance(ctx: AccountContext): { score: AuditScore; comments: string; confidence: "high" | "medium" | "low" } {
  if (ctx.products.length === 0) {
    const shopping = actief(ctx).filter((c) => c.campaign_type === "SHOPPING" || c.campaign_type === "PERFORMANCE_MAX");
    if (shopping.length > 0) return { score: "Niet beoordeeld", comments: `Geen productcijfers, terwijl er ${shopping.length} actieve Shopping/PMax-campagne(s) zijn: controleer de feed en de productsync.`, confidence: "low" };
    return { score: "Niet beoordeeld", comments: "Geen productdata beschikbaar.", confidence: "low" };
  }
  const totalCost = ctx.products.reduce((s, p) => s + p.cost, 0);
  const top10Cost = ctx.products.slice(0, 10).reduce((s, p) => s + p.cost, 0);
  const concentration = totalCost > 0 ? Math.round((top10Cost / totalCost) * 100) : 0;
  const zeroConv = ctx.products.filter((p) => p.conversions === 0 && p.cost > 0);
  const wasteCost = zeroConv.reduce((s, p) => s + p.cost, 0);
  const comments = `${ctx.products.length} producten. Top 10 = ${concentration}% van spend. ${zeroConv.length} producten met spend maar 0 conversies (${bedrag(ctx, wasteCost)}).`;
  if (concentration > 80 && zeroConv.length > 10) return { score: "Onvoldoende", comments, confidence: "high" };
  if (zeroConv.length > 5) return { score: "Voldoende", comments, confidence: "medium" };
  return { score: "Goed", comments, confidence: "medium" };
}

// ── Main evaluation function ───────────────────────────────────────────────

function evaluateRow(row: TemplateRow, ctx: AccountContext): AuditRowResult {
  if (row.supportStatus === "unsupported") {
    const nvt = toepasbaarheid[row.id]?.(ctx) ?? null;
    if (nvt) {
      return {
        templateId: row.id,
        section: row.section,
        controlPoint: row.controlPoint,
        impact: row.impact,
        complexity: row.complexity,
        score: "Niet van toepassing",
        comments: nvt,
        supportStatus: row.supportStatus,
        evidenceSources: row.dataSources,
        confidence: "medium",
        method: "deterministic",
      };
    }
    return {
      templateId: row.id,
      section: row.section,
      controlPoint: row.controlPoint,
      impact: row.impact,
      complexity: row.complexity,
      score: "Niet beoordeeld",
      comments: "Handmatige beoordeling vereist — geen geautomatiseerde data beschikbaar.",
      supportStatus: "unsupported",
      evidenceSources: [],
      confidence: "low",
      method: "unsupported",
    };
  }

  const evaluator = evaluators[row.id];
  if (evaluator) {
    let result = evaluator(ctx);
    // Rust het punt op een bron die mislukte of niet werd opgehaald, dan is het oordeel er geen:
    // "Niet beoordeeld" met de reden (bronnen.ts). Alleen "Niet van toepassing" blijft staan, en
    // alleen als de campagnes zelf er wel zijn (daar komt die NvT vandaan).
    const onbruikbaar = onbruikbareBronnen(row.id, ctx.bronnen);
    let bronFout: string | null = null;
    if (onbruikbaar.length > 0) {
      const campagnesOnbekend = onbruikbaar.some((b) => b.sleutel === "campagnes");
      if (result.score !== "Niet van toepassing" || campagnesOnbekend) {
        bronFout = bronFoutTekst(onbruikbaar);
        result = { score: "Niet beoordeeld", comments: bronFout, confidence: "low" };
      }
    }
    // Het venster hoort bij elk oordeel dat op een maandtabel rust. De meetcontrole noemt zijn
    // eigen twaalf maanden.
    const metVenster = !bronFout && row.id !== MEETCONTROLE_ID && puntGebruiktVenster(row.id) && result.score !== "Niet van toepassing";
    return {
      templateId: row.id,
      section: row.section,
      controlPoint: row.controlPoint,
      impact: row.impact,
      complexity: row.complexity,
      score: result.score,
      comments: metVenster ? `${result.comments} (Venster: ${ctx.venster.kort}.)` : result.comments,
      supportStatus: row.supportStatus,
      evidenceSources: row.dataSources,
      confidence: result.confidence,
      method: "deterministic",
      ...(bronFout ? { bronFout } : {}),
    };
  }

  return {
    templateId: row.id,
    section: row.section,
    controlPoint: row.controlPoint,
    impact: row.impact,
    complexity: row.complexity,
    score: "Niet beoordeeld",
    comments: "Geen geautomatiseerde beoordeling voor dit punt — handmatige beoordeling aanbevolen.",
    supportStatus: row.supportStatus,
    evidenceSources: row.dataSources,
    confidence: "low",
    method: "manual",
  };
}

/** Venster, bronnen, volledigheid en kopregel van de run (types.ts, AuditRunContext). */
function runContext(ctx: AccountContext): AuditRunContext {
  const kern = misluktKern(ctx.bronnen);
  return {
    venster: { soort: ctx.venster.soort, label: ctx.venster.label, kort: ctx.venster.kort, van: ctx.venster.van, tot: ctx.venster.tot },
    bronnen: (Object.keys(BRONNEN) as BronSleutel[])
      .filter((s) => ctx.bronnen[s])
      .map((s) => {
        const b = ctx.bronnen[s]!;
        return { sleutel: s, label: bronLabel(s), status: b.status, ...(b.detail ? { detail: b.detail } : {}), kern: BRONNEN[s].kern };
      }),
    onvolledig: kern.length > 0,
    onvolledigReden: kern.length > 0
      ? `Kernbron mislukt: ${opsomming(kern.map((b) => (b.detail ? `${bronLabel(b.sleutel)} (${b.detail})` : bronLabel(b.sleutel))))}. Punten die daarop rusten staan op Niet beoordeeld; deze run voedt de wachtrij niet.`
      : null,
    kopregel: meetcontroleVan(ctx).kopregel,
  };
}

// ── Public API ─────────────────────────────────────────────────────────────

export async function runSecondOpinionAudit(
  supabase: SupabaseClient,
  clientId: string,
  mode: AuditMode,
  onPhase?: (phaseKey: "fetch_account_context" | "evaluate_checks" | "synthesize_findings", message?: string) => Promise<void>,
  opts: AuditOpties = {},
): Promise<Omit<SecondOpinionRun, "id" | "createdAt" | "pdfStoragePath" | "fileId">> {
  const template = getTemplateForMode(mode);
  await onPhase?.("fetch_account_context", "Auditcontext, benchmarks en accountdata ophalen...");
  const ctx: AccountContext = {
    ...(await loadAccountContext(supabase, clientId, opts)),
    valuta: await leesKlantValuta(supabase, clientId),
  };

  await onPhase?.("evaluate_checks", `Auditchecks uitvoeren (${template.length} controlepunten)...`);
  const rows: AuditRowResult[] = template.map((row) => evaluateRow(row, ctx));
  await onPhase?.("synthesize_findings", "Sectiescores en auditconclusie samenstellen...");
  const sectionSummaries = calculateAllSummaries(rows);

  return {
    clientId,
    mode,
    status: "completed",
    completedAt: new Date().toISOString(),
    rows,
    sectionSummaries,
    error: null,
    context: runContext(ctx),
  };
}
