import type { SupabaseClient } from "@supabase/supabase-js";
import { computeAnalysisTargets } from "@/lib/analysis/compute-targets";
import {
  computeCampaignMomFacts,
  computeComparisonFacts,
  computeCampaignComparisonFacts,
  computeAdGroupComparisonFacts,
  formatCampaignComparisonTable,
  formatComparisonFacts,
  campagneTypeRijen,
} from "@/lib/analysis/comparison-facts";
import { haalSectorBenchmarkRijen } from "@/lib/analysis/expert-layers";
import { checkStepDataAvailability, type StepDataAvailability } from "@/lib/analysis/data-availability";
import {
  computeDecisionRules,
  standaardResultMetric,
  type DecisionRulesOutput,
  type DecisionRuleCampaignRow,
  type DecisionRuleDeviceRow,
  type DecisionRuleGeoRow,
} from "@/lib/analysis/decision-rules";
import { computeCampaignKpiChains, computeKpiChain, type KpiChain } from "@/lib/analysis/kpi-chain";
import { fetchClientContext, fmt, monthsAgo, today } from "@/lib/analysis/helpers";

export interface AnalysisPreparedContextRow {
  id?: string;
  client_id: string;
  analysis_date: string;
  prepared_at?: string;
  decision_rules: DecisionRulesOutput;
  /**
   * Null als de maandrij van de geanalyseerde of de voorgaande maand ontbreekt. Eerder werd een
   * ontbrekende maand als `{}` doorgegeven, waarna elk veld via `Number(x || 0)` nul werd en de
   * keten een daling van 100% op alle metrieken meldde. Die tekst gaat onder het kopje "reken
   * NIET zelf" de prompt in, dus een sync die nog niet binnen is werd zo een ineenstorting.
   */
  kpi_chain_account: KpiChain | null;
  kpi_chains_campaigns: KpiChain[];
  comparison_facts_campaigns: ReturnType<typeof computeCampaignComparisonFacts>;
  comparison_facts_adgroups: ReturnType<typeof computeAdGroupComparisonFacts>;
  binding_facts_text: string;
  kpi_chain_text: string;
  campaign_table_text: string;
  data_availability: StepDataAvailability[];
}

export interface MonthlyPreparedInputs {
  analysisYear: number;
  lastCompleteMonth: number;
  periodStart: string;
  periodEnd: string;
  accountData: Record<string, unknown>[];
  weeklyData: Record<string, unknown>[];
  campaignData: Record<string, unknown>[];
  adgroupData: Record<string, unknown>[];
  isData: Record<string, unknown>[];
  searchData: Record<string, unknown>[];
  accountYoyData: Record<string, unknown>[];
  campaignYoyData: Record<string, unknown>[];
  campaignMetaData: Record<string, unknown>[];
  creativeData: Record<string, unknown>[];
  audienceData: Record<string, unknown>[];
  deviceData: Record<string, unknown>[];
  countryData: Record<string, unknown>[];
  countryYoyData: Record<string, unknown>[];
  networkData: Record<string, unknown>[];
  scheduleData: Record<string, unknown>[];
  productData: Record<string, unknown>[];
  keywordData: Record<string, unknown>[];
  enrichedProductData: Record<string, unknown>[];
  checkoutData: Record<string, unknown>[];
  /** De plaatsingen (ads_video_placements) voor de beschikbaarheid van stap 12. Weggelaten: geen plaatsingsdimensie. */
  placementData?: Record<string, unknown>[];
  /** De RSA-assets (google_ads_rsa_assets) voor de beschikbaarheid van stap 8. Weggelaten: geen assetdimensie. */
  rsaAssetData?: Record<string, unknown>[];
  /** Jury maandrun 19 december 2026, punt 8 (data-availability.ts): de bronnen naast de oude, voor de stapbeschikbaarheid. */
  assetgroepData?: Record<string, unknown>[];
  pmaxAssetData?: Record<string, unknown>[];
  doelgroeplijstData?: Record<string, unknown>[];
  pmaxZoektermData?: Record<string, unknown>[];
  goalsSection: string;
  accountType: Awaited<ReturnType<typeof fetchClientContext>>["accountType"];
  targetResult: Awaited<ReturnType<typeof computeAnalysisTargets>> | null;
  /** Een CPA- of ROAS-doel van de klant ingesteld? false: accountstatus "GEEN DOEL" (GO7). Weggelaten: oud gedrag. */
  doelIngesteld?: boolean;
  /** Geen sectorbenchmark (rode meting zonder ingestelde sector, sectorbenchmarkToegestaan). */
  zonderSectorbenchmark?: boolean;
}

type CampaignKpiRow = {
  campaign_name: string;
  month: string;
  impressions: number;
  clicks: number;
  cost: number;
  conversions: number;
  conversions_value: number;
};

type CampaignComparisonRow = CampaignKpiRow & {
  cost_per_conversion?: number;
  roas?: number;
};

type AdGroupComparisonRow = {
  ad_group_name: string;
  campaign_name: string;
  month: string;
  cost: number;
  conversions: number;
  conversions_value: number;
  clicks: number;
  impressions: number;
  cost_per_conversion?: number;
  roas?: number;
};

// De huidige maand komt uit today() — de Amsterdamse kalenderdag — en niet uit getUTCMonth().
// Dat is geen detail: periodStart komt van monthsAgo(), dat al op Amsterdam ankert. Zou dit
// bij UTC blijven, dan rekenen twee plekken "vandaag" verschillend uit, en op de laatste dag
// van een maand na 23:00 Amsterdamse tijd leveren ze een ander maandnummer. Het venster kromp
// dan van dertien naar twaalf maanden — precies genoeg om de jaar-op-jaar-tegenhanger van de
// geanalyseerde maand te laten verdwijnen.
//
// De einddatum blijft via Date.UTC gebouwd, net als fmt() waarmee hij wordt geserialiseerd. Een
// eerdere versie gebruikte new Date(jaar, maand, 0) — een LOKALE middernacht — en serialiseerde
// die als UTC. In elke tijdzone vóór UTC lag periodEnd daardoor een dag te vroeg, elke dag van
// het jaar. Voor maandtabellen viel dat weg omdat die op de 1e staan, maar elke
// .lte("date", periodEnd) op een dagtabel sneed de laatste dag van de geanalyseerde maand eraf.
function computeAnalysisWindow() {
  const [jaar, maand] = today().split("-").map(Number);
  const currentMonth = maand;
  const analysisYear = currentMonth === 1 ? jaar - 1 : jaar;
  const lastCompleteMonth = currentMonth === 1 ? 12 : currentMonth - 1;
  // Dag 0 van de volgende maand = de laatste dag van deze.
  const periodEndDate = new Date(Date.UTC(analysisYear, lastCompleteMonth, 0));
  return {
    analysisYear,
    lastCompleteMonth,
    periodEnd: fmt(periodEndDate),
    periodStart: monthsAgo(13),
  };
}

export async function fetchMonthlyPreparedInputs(
  supabase: SupabaseClient,
  clientId: string
): Promise<MonthlyPreparedInputs> {
  const { analysisYear, lastCompleteMonth, periodStart, periodEnd } = computeAnalysisWindow();
  const [
    accountRes, weeklyRes, campaignRes, adgroupRes, isRes, searchRes,
    accountYoyRes, campaignYoyRes, campaignMetaRes,
    creativeRes, audienceRes, deviceRes, countryRes, countryYoyRes, networkRes, scheduleRes, productRes,
    keywordRes, enrichedProductRes, checkoutRes,
    clientCtx, targetResult,
  ] = await Promise.all([
    supabase.from("ads_account_monthly").select("*").eq("client_id", clientId).gte("month", periodStart).lte("month", periodEnd).order("month"),
    supabase.from("ads_account_weekly").select("*").eq("client_id", clientId).gte("week_start", monthsAgo(2)).lte("week_start", periodEnd).order("week_start"),
    supabase.from("ads_campaign_monthly").select("*").eq("client_id", clientId).gte("month", periodStart).lte("month", periodEnd).order("month"),
    supabase.from("ads_adgroup_monthly").select("*").eq("client_id", clientId).gte("month", periodStart).lte("month", periodEnd).order("month"),
    supabase.from("ads_campaign_impression_share").select("*").eq("client_id", clientId).gte("month", monthsAgo(6)).lte("month", periodEnd).order("month"),
    // Met een venster. Deze twee stonden als enige zonder datumfilter: ze pakten de duurste
    // rijen uit de hele historie en die kwamen in de prompt terecht onder een kop die de
    // geanalyseerde periode noemt. Een zoekterm die twee jaar geleden geld kostte en allang is
    // uitgesloten verdrong zo de termen van deze maand.
    supabase.from("ads_search_terms_wasteful").select("*").eq("client_id", clientId).gte("week_start", monthsAgo(3)).lte("week_start", periodEnd).order("cost", { ascending: false }).limit(500),
    supabase.from("ads_account_yoy").select("*").eq("client_id", clientId).lte("month", periodEnd).order("month"),
    supabase.from("ads_campaign_yoy").select("*").eq("client_id", clientId).lte("month", periodEnd).order("month"),
    supabase.from("ads_campaign_metadata").select("*").eq("client_id", clientId),
    supabase.from("ads_creative_performance").select("*").eq("client_id", clientId).gte("month", monthsAgo(3)).lte("month", periodEnd).order("impressions", { ascending: false }).limit(100),
    supabase.from("ads_audience_performance_monthly").select("*").eq("client_id", clientId).gte("month", monthsAgo(3)).lte("month", periodEnd).order("cost", { ascending: false }).limit(100),
    supabase.from("ads_device_performance_monthly").select("*").eq("client_id", clientId).gte("month", monthsAgo(3)).lte("month", periodEnd).order("month"),
    supabase.from("ads_country_monthly").select("*").eq("client_id", clientId).gte("month", monthsAgo(6)).lte("month", periodEnd).order("month"),
    supabase.from("ads_country_yoy").select("*").eq("client_id", clientId).lte("month", periodEnd),
    supabase.from("ads_network_performance_monthly").select("*").eq("client_id", clientId).gte("month", monthsAgo(3)).lte("month", periodEnd).order("cost", { ascending: false }).limit(100),
    supabase.from("ads_ad_schedule_performance").select("*").eq("client_id", clientId).order("cost", { ascending: false }).limit(200),
    supabase.from("ads_product_performance_monthly").select("*").eq("client_id", clientId).gte("month", monthsAgo(3)).lte("month", periodEnd).order("cost", { ascending: false }).limit(200),
    supabase.from("ads_keyword_performance_monthly").select("*").eq("client_id", clientId).gte("month", monthsAgo(3)).lte("month", periodEnd).order("cost", { ascending: false }).limit(300),
    supabase.from("google_ads_product_performance").select("*").eq("client_id", clientId).gte("date", monthsAgo(3)).lte("date", periodEnd).order("cost", { ascending: false }).limit(300),
    supabase.from("google_ads_checkout_funnel").select("*").eq("client_id", clientId).gte("date", monthsAgo(3)).lte("date", periodEnd).order("date"),
    fetchClientContext(supabase, clientId),
    computeAnalysisTargets(supabase, clientId),
  ]);

  return {
    analysisYear,
    lastCompleteMonth,
    periodStart,
    periodEnd,
    accountData: (accountRes.data ?? []) as Record<string, unknown>[],
    weeklyData: (weeklyRes.data ?? []) as Record<string, unknown>[],
    campaignData: (campaignRes.data ?? []) as Record<string, unknown>[],
    adgroupData: (adgroupRes.data ?? []) as Record<string, unknown>[],
    isData: (isRes.data ?? []) as Record<string, unknown>[],
    searchData: (searchRes.data ?? []) as Record<string, unknown>[],
    accountYoyData: (accountYoyRes.data ?? []) as Record<string, unknown>[],
    campaignYoyData: (campaignYoyRes.data ?? []) as Record<string, unknown>[],
    campaignMetaData: (campaignMetaRes.data ?? []) as Record<string, unknown>[],
    creativeData: (creativeRes.data ?? []) as Record<string, unknown>[],
    audienceData: (audienceRes.data ?? []) as Record<string, unknown>[],
    deviceData: (deviceRes.data ?? []) as Record<string, unknown>[],
    countryData: (countryRes.data ?? []) as Record<string, unknown>[],
    countryYoyData: (countryYoyRes.data ?? []) as Record<string, unknown>[],
    networkData: (networkRes.data ?? []) as Record<string, unknown>[],
    scheduleData: (scheduleRes.data ?? []) as Record<string, unknown>[],
    productData: (productRes.data ?? []) as Record<string, unknown>[],
    keywordData: (keywordRes.data ?? []) as Record<string, unknown>[],
    enrichedProductData: (enrichedProductRes.data ?? []) as Record<string, unknown>[],
    checkoutData: (checkoutRes.data ?? []) as Record<string, unknown>[],
    goalsSection: clientCtx.goalsSection,
    accountType: clientCtx.accountType,
    targetResult,
  };
}

const MAANDNAMEN = ["jan", "feb", "mrt", "apr", "mei", "jun", "jul", "aug", "sep", "okt", "nov", "dec"];

/** "nov 2026": de periode van een blok maandcijfers, zoals de prompt hem noemt. */
export function maandLabelVoorPrompt(analysisYear: number, lastCompleteMonth: number): string {
  return `${MAANDNAMEN[lastCompleteMonth - 1] ?? lastCompleteMonth} ${analysisYear}`;
}

/**
 * De accountrijen voor computeComparisonFacts: de analysemaand en de elf maanden ervoor.
 *
 * Het venster van de maandanalyse is dertien maanden (periodStart = monthsAgo(13)), en
 * computeComparisonFacts zoekt de analysemaand op maandNUMMER in oplopende volgorde. Dan vindt
 * hij dezelfde maand van vorig jaar eerst. Op 6 december 2026 kreeg de Google-prompt zo onder
 * "Doelstellingsstatus" november 2025 (99 conversies, spend 11100, omzet 19430), terwijl de
 * KPI-keten en de campagnetabel van dezelfde prompt november 2026 noemden (101 en 12000). Ook de
 * sectorlabels rekenden op het jaar ervoor. Met dit venster is er per maandnummer een rij.
 *
 * De jaar-op-jaar-vergelijking van die functie gaat zo verloren, maar die was er al niet: met de
 * maand van vorig jaar als "huidige" zocht hij een rij van twee jaar terug, die niet in het
 * venster zit. De YoY van het account staat in een eigen blok (ads_account_yoy).
 */
export function accountRijenVoorVergelijking<T extends Record<string, unknown>>(
  accountData: T[],
  analysisYear: number,
  lastCompleteMonth: number
): T[] {
  const tot = latestMonthLabel(analysisYear, lastCompleteMonth);
  const vanafNa = `${analysisYear - 1}-${String(lastCompleteMonth).padStart(2, "0")}`;
  return accountData.filter((row) => {
    const maand = String(row.month || "").slice(0, 7);
    return maand > vanafNa && maand <= tot;
  });
}

function latestMonthLabel(analysisYear: number, lastCompleteMonth: number) {
  return `${analysisYear}-${String(lastCompleteMonth).padStart(2, "0")}`;
}

function previousMonthLabel(analysisYear: number, lastCompleteMonth: number) {
  const prevDate = new Date(analysisYear, lastCompleteMonth - 2, 1);
  return `${prevDate.getFullYear()}-${String(prevDate.getMonth() + 1).padStart(2, "0")}`;
}

function toDecisionCampaignRows(input: MonthlyPreparedInputs): DecisionRuleCampaignRow[] {
  const latestMonth = latestMonthLabel(input.analysisYear, input.lastCompleteMonth);
  const isMap = new Map(
    input.isData
      .filter((row) => String(row.month || "").slice(0, 7) === latestMonth)
      .map((row) => [String(row.campaign_name || ""), row])
  );
  return input.campaignData
    .filter((row) => String(row.month || "").slice(0, 7) === latestMonth)
    .map((row) => {
      const impressionShareRow = isMap.get(String(row.campaign_name || ""));
      return {
        campaign_id: String(row.campaign_id || "") || null,
        campaign_name: String(row.campaign_name || ""),
        roas: Number(row.roas || 0),
        cost_per_conversion: Number(row.cost_per_conversion || 0),
        cost: Number(row.cost || 0),
        conversions: Number(row.conversions || 0),
        conversions_value: Number(row.conversions_value || 0),
        search_budget_lost_is: Number(impressionShareRow?.search_budget_lost_is || 0),
        // Beslisbomen vraag 10: rangverlies telt mee voor opschalen; ontbreekt de rij, dan onbekend (null).
        search_rank_lost_is: impressionShareRow?.search_rank_lost_is == null ? null : Number(impressionShareRow.search_rank_lost_is),
      };
    });
}

function toCampaignComparisonRows(input: MonthlyPreparedInputs): CampaignComparisonRow[] {
  return input.campaignData.map((row) => ({
    campaign_name: String(row.campaign_name || ""),
    month: String(row.month || ""),
    impressions: Number(row.impressions || 0),
    clicks: Number(row.clicks || 0),
    cost: Number(row.cost || 0),
    conversions: Number(row.conversions || 0),
    conversions_value: Number(row.conversions_value || 0),
    cost_per_conversion: Number(row.cost_per_conversion || 0),
    roas: Number(row.roas || 0),
  }));
}

function toCampaignKpiRows(input: MonthlyPreparedInputs): CampaignKpiRow[] {
  return input.campaignData.map((row) => ({
    campaign_name: String(row.campaign_name || ""),
    month: String(row.month || ""),
    impressions: Number(row.impressions || 0),
    clicks: Number(row.clicks || 0),
    cost: Number(row.cost || 0),
    conversions: Number(row.conversions || 0),
    conversions_value: Number(row.conversions_value || 0),
  }));
}

function toAdGroupComparisonRows(input: MonthlyPreparedInputs): AdGroupComparisonRow[] {
  return input.adgroupData.map((row) => ({
    ad_group_name: String(row.ad_group_name || ""),
    campaign_name: String(row.campaign_name || ""),
    month: String(row.month || ""),
    cost: Number(row.cost || 0),
    conversions: Number(row.conversions || 0),
    conversions_value: Number(row.conversions_value || 0),
    clicks: Number(row.clicks || 0),
    impressions: Number(row.impressions || 0),
    cost_per_conversion: Number(row.cost_per_conversion || 0),
    roas: Number(row.roas || 0),
  }));
}

function toPreviousDecisionCampaignRows(input: MonthlyPreparedInputs): DecisionRuleCampaignRow[] {
  const previousMonth = previousMonthLabel(input.analysisYear, input.lastCompleteMonth);
  // Beslisbomen vraag 10: het budgetverlies van de vorige maand (opschalen niet op één maand); ontbreekt de rij: null.
  const isVorige = new Map(input.isData.filter((row) => String(row.month || "").slice(0, 7) === previousMonth).map((row) => [String(row.campaign_name || ""), row]));
  return input.campaignData
    .filter((row) => String(row.month || "").slice(0, 7) === previousMonth)
    .map((row) => ({
      search_budget_lost_is: isVorige.get(String(row.campaign_name || ""))?.search_budget_lost_is == null ? null : Number(isVorige.get(String(row.campaign_name || ""))!.search_budget_lost_is),
      campaign_id: String(row.campaign_id || "") || null,
      campaign_name: String(row.campaign_name || ""),
      roas: Number(row.roas || 0),
      cost_per_conversion: Number(row.cost_per_conversion || 0),
      cost: Number(row.cost || 0),
      conversions: Number(row.conversions || 0),
      conversions_value: Number(row.conversions_value || 0),
    }));
}

function toGeoDecisionRows(input: MonthlyPreparedInputs): DecisionRuleGeoRow[] {
  const latestMonth = latestMonthLabel(input.analysisYear, input.lastCompleteMonth);
  return input.countryData
    .filter((row) => String(row.month || "").slice(0, 7) === latestMonth)
    .map((row) => ({
      country: String(row.country_code || row.country || "Onbekend"),
      cost: Number(row.cost || 0),
      conversions: Number(row.conversions || 0),
      conversions_value: Number(row.conversions_value || 0),
      spend_share: Number(row.spend_share || 0),
    }));
}

function toDeviceDecisionRows(input: MonthlyPreparedInputs): DecisionRuleDeviceRow[] {
  const latestMonth = latestMonthLabel(input.analysisYear, input.lastCompleteMonth);
  return input.deviceData
    .filter((row) => String(row.month || "").slice(0, 7) === latestMonth)
    .filter((row) => !row.level || String(row.level) === "account")
    .map((row) => ({
      device: String(row.device || "UNSPECIFIED"),
      cost: Number(row.cost || 0),
      clicks: Number(row.clicks || 0),
      conversions: Number(row.conversions || 0),
      conversion_rate: Number(row.conversion_rate || 0),
    }));
}

export async function buildPreparedContextRow(
  supabase: SupabaseClient,
  clientId: string,
  existingInputs?: MonthlyPreparedInputs
): Promise<{ prepared: AnalysisPreparedContextRow; inputs: MonthlyPreparedInputs }> {
  const inputs = existingInputs ?? await fetchMonthlyPreparedInputs(supabase, clientId);
  const campaignComparisonRows = toCampaignComparisonRows(inputs);
  const campaignKpiRows = toCampaignKpiRows(inputs);
  const adgroupComparisonRows = toAdGroupComparisonRows(inputs);
  const latestMonth = latestMonthLabel(inputs.analysisYear, inputs.lastCompleteMonth);
  const previousMonth = previousMonthLabel(inputs.analysisYear, inputs.lastCompleteMonth);
  // Ontbrekende maanden blijven hier undefined; ze worden pas verderop tot {} gemaakt waar dat
  // onschadelijk is. De KPI-keten mag er niet op gebouwd worden — zie kpiChainAccount hieronder.
  const currentAccountRow = inputs.accountData.find((row) => String(row.month || "").slice(0, 7) === latestMonth);
  const previousAccountRow = inputs.accountData.find((row) => String(row.month || "").slice(0, 7) === previousMonth);
  const currentAccount = currentAccountRow ?? {};
  const previousAccount = previousAccountRow ?? {};
  const targetMonth = inputs.targetResult?.monthlyExpected?.[inputs.lastCompleteMonth - 1];
  // Dezelfde sector en rijen als de benchmarktabel van de verrijking (expert-layers.ts).
  const benchmarks = inputs.zonderSectorbenchmark ? [] : (await haalSectorBenchmarkRijen(supabase, inputs.accountType, clientId)).rijen;
  const { data: clientSettingsData } = await supabase
    .from("client_settings")
    .select("kpi_targets")
    .eq("client_id", clientId)
    .maybeSingle();
  const comparisonFacts = computeComparisonFacts({
    accountData: accountRijenVoorVergelijking(inputs.accountData, inputs.analysisYear, inputs.lastCompleteMonth) as Array<{ month: string; impressions: number; clicks: number; cost: number; conversions: number; conversions_value: number; ctr: number; avg_cpc: number; conversion_rate: number; cost_per_conversion: number; roas?: number }>,
    monthlyTargets: inputs.targetResult?.monthlyExpected ?? null,
    kpiTargets: {
      roasTarget: Number(clientSettingsData?.kpi_targets?.roasTarget || 0),
      cpaTarget: Number(clientSettingsData?.kpi_targets?.cpaTarget || 0),
    },
    sectorBenchmarks: benchmarks,
    lastCompleteMonth: inputs.lastCompleteMonth,
    campaignTypeData: campagneTypeRijen(inputs.campaignData, inputs.campaignMetaData),
    accountType: inputs.accountType,
  });
  // De uitkomstmetriek volgt het accounttype en niet de vraag of er toevallig data is.
  // Eerder werd hij afgeleid uit `conversions_value > 0` van de huidige maand: ontbrak die
  // maand, dan sloeg de keten stilzwijgend om van waarde naar conversies. En de campagneketens
  // stonden hardgecodeerd op conversiewaarde, ook voor leadgen-accounts die die niet hebben —
  // die kregen acht ketens die openden met "Conversiewaarde +0%" terwijl de conversies stegen.
  // Dezelfde keuze gaat naar de beslisregels: de geo-regels kozen eerder per land tussen
  // euro's en aantallen, en telden die in één som op.
  const resultMetric = standaardResultMetric(inputs.accountType);
  const decisionRules = computeDecisionRules({
    accountType: inputs.accountType,
    currentAccount,
    previousAccount,
    campaignRows: toDecisionCampaignRows(inputs),
    previousCampaignRows: toPreviousDecisionCampaignRows(inputs),
    geoRows: toGeoDecisionRows(inputs),
    deviceRows: toDeviceDecisionRows(inputs),
    targets: {
      roasTarget: Number((comparisonFacts.targetComparisons.find((item) => item.metric === "ROAS")?.benchmark) || 0),
      cpaTarget: Number((comparisonFacts.targetComparisons.find((item) => item.metric === "CPA")?.benchmark) || 0),
      conversionsTarget: Number(targetMonth?.conversions || 0),
      ...(inputs.doelIngesteld === undefined ? {} : { doelIngesteld: inputs.doelIngesteld }),
    },
    resultMetric,
  });

  const kpiChainAccount = (currentAccountRow && previousAccountRow) ? computeKpiChain({
    currentMonth: {
      conversion_value: Number((currentAccount as Record<string, unknown>).conversions_value || 0),
      conversions: Number((currentAccount as Record<string, unknown>).conversions || 0),
      clicks: Number((currentAccount as Record<string, unknown>).clicks || 0),
      impressions: Number((currentAccount as Record<string, unknown>).impressions || 0),
      ctr: Number((currentAccount as Record<string, unknown>).ctr || 0),
      conversion_rate: Number((currentAccount as Record<string, unknown>).conversion_rate || 0),
      avg_cpc: Number((currentAccount as Record<string, unknown>).avg_cpc || 0),
      cost: Number((currentAccount as Record<string, unknown>).cost || 0),
    },
    previousMonth: {
      conversion_value: Number((previousAccount as Record<string, unknown>).conversions_value || 0),
      conversions: Number((previousAccount as Record<string, unknown>).conversions || 0),
      clicks: Number((previousAccount as Record<string, unknown>).clicks || 0),
      impressions: Number((previousAccount as Record<string, unknown>).impressions || 0),
      ctr: Number((previousAccount as Record<string, unknown>).ctr || 0),
      conversion_rate: Number((previousAccount as Record<string, unknown>).conversion_rate || 0),
      avg_cpc: Number((previousAccount as Record<string, unknown>).avg_cpc || 0),
      cost: Number((previousAccount as Record<string, unknown>).cost || 0),
    },
    resultMetric,
  }) : null;
  const kpiChainsCampaigns = computeCampaignKpiChains({
    campaignData: campaignKpiRows,
    lastMonth: latestMonth,
    monthBeforeLast: previousMonth,
    resultMetric,
  }).slice(0, 12);
  const campaignComparisonFacts = computeCampaignComparisonFacts({
    campaignData: campaignComparisonRows,
    lastCompleteMonth: inputs.lastCompleteMonth,
    analysisYear: inputs.analysisYear,
    accountType: inputs.accountType,
    kpiTargets: {
      roasTarget: Number((comparisonFacts.targetComparisons.find((item) => item.metric === "ROAS")?.benchmark) || 0),
      cpaTarget: Number((comparisonFacts.targetComparisons.find((item) => item.metric === "CPA")?.benchmark) || 0),
    },
  });
  const adgroupComparisonFacts = computeAdGroupComparisonFacts({
    adgroupData: adgroupComparisonRows,
    lastCompleteMonth: inputs.lastCompleteMonth,
    analysisYear: inputs.analysisYear,
  });
  const dataAvailability = checkStepDataAvailability({
    audienceData: inputs.audienceData,
    deviceData: inputs.deviceData,
    checkoutData: inputs.checkoutData,
    creativeData: inputs.creativeData,
    keywordData: inputs.keywordData,
    productData: inputs.productData,
    countryData: inputs.countryData,
    networkData: inputs.networkData,
    scheduleData: inputs.scheduleData,
    searchTermData: inputs.searchData,
    placementData: inputs.placementData,
    rsaAssetData: inputs.rsaAssetData,
    assetgroepData: inputs.assetgroepData,
    pmaxAssetData: inputs.pmaxAssetData,
    doelgroeplijstData: inputs.doelgroeplijstData,
    pmaxZoektermData: inputs.pmaxZoektermData,
  });
  // Ontbreekt een van beide maanden, dan staat hier waarom er geen keten is. Dat is iets anders
  // dan een keten vol nullen, en de lezer moet het verschil kunnen zien: onder deze kop staat
  // "reken NIET zelf", dus wat hier staat wordt als vaststaand overgenomen.
  const ontbrekendeMaanden = [
    currentAccountRow ? null : latestMonth,
    previousAccountRow ? null : previousMonth,
  ].filter(Boolean);

  const kpiChainText = [
    "## PRE-COMPUTED KPI-KETEN (gebruik als basis, reken NIET zelf)",
    kpiChainAccount
      ? kpiChainAccount.formattedChain
      : `Geen account-KPI-keten: de maandrij ontbreekt voor ${ontbrekendeMaanden.join(" en ")}. ` +
        "Dat betekent niet dat de cijfers nul waren, maar dat ze er niet zijn. Doe geen uitspraak " +
        "over de ontwikkeling van deze maand en benoem het ontbreken expliciet.",
    "",
    ...kpiChainsCampaigns.slice(0, 8).map((chain) => `- ${chain.formattedChain}`),
    "",
    "Gebruik deze keten als structuur. Verklaar WAAROM de primary driver is veranderd.",
    "Benoem het mechanisme, niet alleen het cijfer.",
  ].join("\n");
  const campaignTableText = [
    formatCampaignComparisonTable(campaignComparisonFacts),
    "",
    computeCampaignMomFacts(
      campaignKpiRows,
      inputs.lastCompleteMonth,
      inputs.analysisYear
    ),
  ].filter(Boolean).join("\n\n");
  const prepared: AnalysisPreparedContextRow = {
    client_id: clientId,
    analysis_date: inputs.periodEnd,
    decision_rules: decisionRules,
    kpi_chain_account: kpiChainAccount,
    kpi_chains_campaigns: kpiChainsCampaigns,
    comparison_facts_campaigns: campaignComparisonFacts,
    comparison_facts_adgroups: adgroupComparisonFacts,
    binding_facts_text: decisionRules.bindingFacts,
    kpi_chain_text: kpiChainText,
    campaign_table_text: campaignTableText,
    data_availability: dataAvailability,
  };
  return { prepared, inputs };
}

export async function getPreparedContext(
  supabase: SupabaseClient,
  clientId: string,
  analysisDate: string
) {
  const { data } = await supabase
    .from("analysis_prepared_context")
    .select("*")
    .eq("client_id", clientId)
    .eq("analysis_date", analysisDate)
    .maybeSingle();
  return data as AnalysisPreparedContextRow | null;
}

export async function savePreparedContext(
  supabase: SupabaseClient,
  prepared: AnalysisPreparedContextRow
) {
  const { data, error } = await supabase
    .from("analysis_prepared_context")
    .upsert(prepared, {
      onConflict: "client_id,analysis_date",
      ignoreDuplicates: false,
    })
    .select("id")
    .maybeSingle();
  return { data, error };
}
