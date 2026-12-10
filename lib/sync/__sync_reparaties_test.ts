// Test: de reparaties van de Google-sync (pakket 1 van het sync-advies, 10 december 2026). Geen netwerk: de
// Google-antwoorden komen uit de nep-API (lib/sync/__nep_api.ts), de database is FakeSupabase.
// Draaien: tsx --tsconfig ./tsconfig.json lib/sync/__sync_reparaties_test.ts
//
//   R1  doel-CPA/-ROAS uit het juiste veld (Maximaliseren, tCPA/tROAS, portfolio), en de lezers (doelStand, bieden)
//   R2  de kwaliteitsscore: een stand met datum, geen maandreeks; erosie alleen uit eigen standen
//   R3  PMax-producten: met id uit shopping_performance_view; assetgroepen alleen als terugval, opgeteld over de bladeren
//   R4  PMax-assetcijfers uit metrics op asset_group_asset
//   R5  PMax-zoekcategorieën: cost null, geen "€0" in de prompt
//   R6  doelgroepen: audience_type uit ad_group_criterion.type, conversiewaarde mee
//   R7  RSA-label: NOT_APPLICABLE en de ruwe waarde, terugval naar de oude CHECK
//   R8  changed_fields bewaard
//   R9  top- en absolute-top-vertoningsaandeel
//   R10 uitsluitingslijsten: alleen ENABLED, plus de lijst op accountniveau
//   R11 de terugval zonder migratie 134 (schrijfMetTerugval) en de beperkte modus van de kwaliteitsstand
//   R12 syncClient tegen de nep-API: alles samen, en geen verzoek extra zonder portfolio
//
// Elke regel hier faalde vóór de reparatie (nagegaan door de reparatie per punt terug te zetten).

import { FakeSupabase } from "../decision/__fake_supabase";
import { installeerNepFetch, maakCheck, wisKanaalEnv, type NepRegel, type NepVerzoek } from "./__nep_api";
import { syncClient, productMaandRijen } from "./orchestrator";
import {
  campagneMetadataUitRij, pasPortfolioDoelenToe, pmaxAssetgroepRijen, doelgroepType, veldenVanMasker, aandeelOfNull,
  type ProductPerformanceMonthlyRow, type KeywordPerformanceRow,
} from "../api/google-ads";
import { rsaLabel, mapRsaAssetApiRow, rsaAssetToDbRow, rsaRijZonder134 } from "../api/google-ads-rsa-transform";
import { vouwAccountlijstUit } from "../api/google-ads-negatives-transform";
import { doelStand } from "../second-opinion/campagnetypes";
import { classifyBidFit } from "../analysis/bid-strategy-facts";
import { analyzeQualityScore, QS_HISTORIE_NOTE, type KeywordQsPerformanceRow } from "../analysis/quality-score-facts";
import { analyzeRsaInsights, RSA_LABEL_NOTE } from "../analysis/rsa-insights-facts";
import { pmaxCategorieRegel } from "../analysis/pmax-expert-layer";
import { standRijen, schrijfKwaliteitsstand } from "./kwaliteitsstand";
import { schrijfMetTerugval, isSchemaAchterstand, zonderKolommen } from "./kolom-terugval";
import { audienceTypeLabel } from "../audience/audience-split";

const { check, uitslag } = maakCheck();

// ── R1: het doel van de biedstrategie ───────────────────────────────────────

const camp = (c: Record<string, unknown>) => campagneMetadataUitRij({ campaign: { id: "1", name: "C", advertisingChannelType: "SEARCH", servingStatus: "SERVING", ...c }, campaignBudget: { amountMicros: "50000000", type: "STANDARD" } });
const maxConv = camp({ biddingStrategyType: "MAXIMIZE_CONVERSIONS", maximizeConversions: { targetCpaMicros: "25000000" } });
check("R1 Maximaliseren conversies: het doel uit maximize_conversions.target_cpa_micros", maxConv.biddingStrategyTarget === 25 && maxConv.biedDoelBron === "campagne" && maxConv.biedDoelSoort === "cpa", JSON.stringify(maxConv));
const maxWaarde = camp({ biddingStrategyType: "MAXIMIZE_CONVERSION_VALUE", maximizeConversionValue: { targetRoas: 4.5 } });
check("R1 Maximaliseren conversiewaarde: het doel uit maximize_conversion_value.target_roas", maxWaarde.biddingStrategyTarget === 4.5 && maxWaarde.biedDoelSoort === "roas", JSON.stringify(maxWaarde));
check("R1 tCPA en tROAS blijven werken", camp({ biddingStrategyType: "TARGET_CPA", targetCpa: { targetCpaMicros: "30000000" } }).biddingStrategyTarget === 30
  && camp({ biddingStrategyType: "TARGET_ROAS", targetRoas: { targetRoas: 3 } }).biddingStrategyTarget === 3);
const zonder = camp({ biddingStrategyType: "MAXIMIZE_CONVERSIONS" });
check("R1 Maximaliseren zonder doel: 0 en bron 'geen' (gelezen, geen doel)", zonder.biddingStrategyTarget === 0 && zonder.biedDoelBron === "geen");
const port = camp({ biddingStrategyType: "TARGET_CPA", accessibleBiddingStrategy: "customers/1/accessibleBiddingStrategies/77", biddingStrategy: "customers/1/biddingStrategies/77" });
check("R1 portfolio zonder gelezen doel: null en portfolio_onbekend (geen 0)", port.biddingStrategyTarget === null && port.biedDoelBron === "portfolio_onbekend" && port.portfolioStrategie === "customers/1/accessibleBiddingStrategies/77");
const [metPort] = pasPortfolioDoelenToe([port], new Map([["customers/1/accessibleBiddingStrategies/77", { doel: 40, soort: "cpa" as const }]]));
check("R1 portfolio: het doel van de strategie", metPort.biddingStrategyTarget === 40 && metPort.biedDoelBron === "portfolio", JSON.stringify(metPort));
check("R1 portfolio die de vraag niet gaf: blijft onbekend", pasPortfolioDoelenToe([port], new Map())[0].biedDoelBron === "portfolio_onbekend");
check("R1 doelStand: 'geen' bij Maximaliseren is zonder_doel", doelStand({ bidding_strategy: "MAXIMIZE_CONVERSIONS", bidding_strategy_target: 0, bidding_target_bron: "geen" }) === "zonder_doel");
check("R1 doelStand: zonder bron (oude rij) blijft een 0 onbekend", doelStand({ bidding_strategy: "MAXIMIZE_CONVERSIONS", bidding_strategy_target: 0 }) === "onbekend");
check("R1 doelStand: het gelezen doel telt", doelStand({ bidding_strategy: "MAXIMIZE_CONVERSIONS", bidding_strategy_target: maxConv.biddingStrategyTarget, bidding_target_bron: "campagne" }) === "met_doel");
const fit = classifyBidFit({ campaignId: "1", campaignName: "C", biddingStrategy: "MAXIMIZE_CONVERSIONS", biddingStrategyTarget: 20, conversions: 40, cost: 2000 }, { hasCpaTarget: true, hasRoasTarget: false }, 1);
check("R1 de biedanalyse leest het doel bij Maximaliseren (CPA 50 tegen doel 20: review_target)", fit === "review_target", fit);

// ── R2: de kwaliteitsscore ──────────────────────────────────────────────────

const kw = (o: Partial<KeywordQsPerformanceRow> & { keyword_text: string; quality_score: number | null; month: string }): KeywordQsPerformanceRow =>
  ({ campaign_name: "S", ad_group_name: "A", match_type: "EXACT", impressions: 1000, clicks: 50, cost: 100, conversions: 1, ...o });
const maandrijen = [kw({ keyword_text: "a", quality_score: 8, month: "2026-10" }), kw({ keyword_text: "a", quality_score: 5, month: "2026-11" })];
const zonderStand = analyzeQualityScore(maandrijen);
check("R2 zonder eigen standen: geen erosie uit de maandrijen (de QS daarin is een stand)", !zonderStand.flags.some((f) => f.kind === "qs_erosie") && zonderStand.deltaMoM === null && zonderStand.trend.length === 0, JSON.stringify(zonderStand.flags));
check("R2 zonder eigen standen: de beperking zegt waarom", zonderStand.historieNote === QS_HISTORIE_NOTE);
const standen = [
  { maand: "2026-10-01", peildatum: "2026-10-31", campaign_name: "S", ad_group_name: "A", keyword_text: "a", quality_score: 8 },
  { maand: "2026-11-01", peildatum: "2026-11-30", campaign_name: "S", ad_group_name: "A", keyword_text: "a", quality_score: 6 },
];
const metStand = analyzeQualityScore([kw({ keyword_text: "a", quality_score: 9, month: "2026-11" })], standen);
check("R2 met eigen standen: erosie uit de standen (8 naar 6)", metStand.deltaMoM === -2 && metStand.previousMonthQs === 8 && metStand.flags.some((f) => f.kind === "qs_erosie"), JSON.stringify({ d: metStand.deltaMoM, f: metStand.flags }));
check("R2 de stand van de analysemaand gaat voor de stand van vandaag in de rij", metStand.accountSpendWeightedQs === 6, String(metStand.accountSpendWeightedQs));
const kwRij = (o: Partial<KeywordPerformanceRow>): KeywordPerformanceRow => ({
  date: "2026-11-01", campaignId: "1", campaignName: "S", adGroupId: "10", adGroupName: "A", keywordId: "100", keywordText: "sofa", matchType: "EXACT",
  impressions: 1, clicks: 1, cost: 1, conversions: 0, conversionsValue: 0, ctr: 1, avgCpc: 1, conversionRate: 0, costPerConversion: 0,
  qualityScore: 7, creativeQuality: "ABOVE_AVERAGE", postClickQuality: "AVERAGE", searchPredictedCtr: "BELOW_AVERAGE", ...o,
});
const sr = standRijen([kwRij({}), kwRij({ date: "2026-12-01" }), kwRij({ keywordId: "101", qualityScore: null, creativeQuality: null, postClickQuality: null, searchPredictedCtr: null })], "k", "2026-12-10", "nu");
check("R2 de stand: één rij per zoekwoord, met maand, peildatum en de onderdelen", sr.length === 1 && sr[0].maand === "2026-12-01" && sr[0].peildatum === "2026-12-10" && sr[0].quality_score === 7 && sr[0].search_predicted_ctr === "BELOW_AVERAGE", JSON.stringify(sr));

// ── R3: PMax-producten ──────────────────────────────────────────────────────

const ag = (lg: string | undefined, kosten: number, maand = "2026-11-01", campagne = "9") => ({
  campaign: { id: campagne, name: "PMax" }, assetGroup: { id: "55", name: "Stoelen" }, ...(lg ? { assetGroupListingGroupFilter: { id: kosten, type: lg } } : {}),
  segments: { month: maand }, metrics: { impressions: "100", clicks: "10", costMicros: String(kosten * 1_000_000), conversions: 1, conversionsValue: 10 },
});
const groepen = pmaxAssetgroepRijen([ag("UNIT_INCLUDED", 200), ag("UNIT_INCLUDED", 50), ag("SUBDIVISION", 250), ag("UNIT_EXCLUDED", 0)], []);
check("R3 per assetgroep opgeteld over de bladeren (200 + 50), niet de goedkoopste listinggroep, geen SUBDIVISION", groepen.length === 1 && groepen[0].cost === 250 && groepen[0].campaignId === "9" && groepen[0].adGroupId === "55", JSON.stringify(groepen));
const echt: ProductPerformanceMonthlyRow = { date: "2026-11-01", campaignId: "9", campaignName: "PMax", campaignType: "PERFORMANCE_MAX", productTitle: "Stoel", productId: "sku-9", impressions: 1, clicks: 1, cost: 1, conversions: 0, conversionsValue: 0 };
check("R3 geen assetgroeprij waar de productvraag PMax-producten gaf (anders dubbel)", pmaxAssetgroepRijen([ag("UNIT_INCLUDED", 200)], [echt]).length === 0);
check("R3 wel voor een andere maand zonder producten", pmaxAssetgroepRijen([ag("UNIT_INCLUDED", 200, "2026-10-01")], [echt]).length === 1);
const pm = productMaandRijen([{ ...echt, cost: 10, clicks: 2, impressions: 10 }, { ...echt, cost: 5, clicks: 1, impressions: 10 }], "k", "nu");
check("R3 dezelfde sleutel twee keer: opgeteld (dedup hield de laatste)", pm.length === 1 && pm[0].cost === 15 && pm[0].ctr === 0.15, JSON.stringify(pm));

// ── R5: PMax-zoekcategorieën ────────────────────────────────────────────────

const regel = pmaxCategorieRegel({ category_label: "bank", cost: null, impressions: 900, clicks: 12, conversions: 0, conversions_value: 0 });
check("R5 kosten null: geen €-bedrag en geen ROAS in de prompt", !/€|ROAS/.test(regel) && /levert Google niet/.test(regel), regel);
check("R5 met kosten blijft het bedrag", /€25 spend/.test(pmaxCategorieRegel({ category_label: "x", cost: 25, conversions: 1, conversions_value: 50 })));

// ── R6: doelgroepen ─────────────────────────────────────────────────────────

check("R6 USER_LIST is remarketing, USER_INTEREST interesse, CUSTOM_* custom", doelgroepType("USER_LIST") === "REMARKETING" && doelgroepType("USER_INTEREST") === "INTERESSE" && doelgroepType("CUSTOM_INTENT") === "CUSTOM");
check("R6 onbekend wordt null, een nieuwe waarde blijft", doelgroepType("UNSPECIFIED") === null && doelgroepType(undefined) === null && doelgroepType("NIEUW_TYPE") === "NIEUW_TYPE");
check("R6 de lezer heeft een label voor de nieuwe typen", audienceTypeLabel("INTERESSE") === "Affiniteit of in-market" && audienceTypeLabel("REMARKETING") === "Remarketing");

// ── R7: het RSA-label ───────────────────────────────────────────────────────

check("R7 NOT_APPLICABLE blijft NOT_APPLICABLE", JSON.stringify(rsaLabel("NOT_APPLICABLE")) === JSON.stringify({ label: "NOT_APPLICABLE", ruw: "NOT_APPLICABLE" }));
check("R7 een onbekende waarde: UNKNOWN in de kolom, de ruwe waarde bewaard", JSON.stringify(rsaLabel("NIEUW")) === JSON.stringify({ label: "UNKNOWN", ruw: "NIEUW" }));
check("R7 leeg: UNKNOWN zonder ruwe waarde", rsaLabel(undefined).label === "UNKNOWN" && rsaLabel(undefined).ruw === null && rsaLabel("BEST").label === "BEST");
const rsaRij = mapRsaAssetApiRow({ campaign: { name: "S" }, adGroup: { name: "A" }, adGroupAd: { ad: { id: "1" } }, asset: { id: "2", textAsset: { text: "Kop" } },
  adGroupAdAssetView: { fieldType: "HEADLINE", performanceLabel: "NOT_APPLICABLE" }, metrics: { impressions: 10 }, segments: { month: "2026-11-01" } })!;
const db = rsaAssetToDbRow(rsaRij, "k");
check("R7 de databaserij draagt label en ruwe waarde", db.performance_label === "NOT_APPLICABLE" && db.performance_label_ruw === "NOT_APPLICABLE");
const oud = rsaRijZonder134(db);
check("R7 de oude vorm (zonder 134): geen ruwe kolom en NOT_APPLICABLE wordt UNKNOWN (de oude CHECK)", !("performance_label_ruw" in oud) && oud.performance_label === "UNKNOWN");
const rsaFeiten = analyzeRsaInsights([{ month: "2026-11-01", campaign_name: "S", ad_group_name: "A", ad_id: "1", asset_id: "2", field_type: "HEADLINE", asset_text: "Kop", pinned_field: null, performance_label: "NOT_APPLICABLE", impressions: 1000, clicks: 10, conversions: 1, cost: 5 }]);
check("R7 de RSA-analyse zegt dat het label ontbreekt (niet 'het label is leidend')", rsaFeiten.labelNote === RSA_LABEL_NOTE && rsaFeiten.labelDekkingPct === 0);

// ── R8, R9 ──────────────────────────────────────────────────────────────────

check("R8 changed_fields: de tekst van REST en de padenlijst", veldenVanMasker("campaign.status,campaign.name") === "campaign.status,campaign.name" && veldenVanMasker({ paths: ["a", "b"] }) === "a,b" && veldenVanMasker(undefined) === null);
check("R9 een aandeel dat Google niet gaf is null, geen 0", aandeelOfNull(undefined) === null && aandeelOfNull("0.42") === 0.42 && aandeelOfNull(0) === 0);

// ── R10: de lijst op accountniveau ──────────────────────────────────────────

const uitgevouwen = vouwAccountlijstUit(
  [{ level: "shared_set", accountniveau: true, campaignName: "", adGroupName: "", listName: "Account", keywordText: "gratis", matchType: "BROAD" },
    { level: "campaign", campaignName: "S", adGroupName: "", listName: "", keywordText: "x", matchType: "EXACT" }],
  [{ campaignName: "S", campaignType: "SEARCH" }, { campaignName: "P", campaignType: "PERFORMANCE_MAX" }, { campaignName: "V", campaignType: "VIDEO" }],
);
check("R10 de accountlijst per Search/Shopping/PMax-campagne, als gedeelde lijst; Video niet", uitgevouwen.filter((r) => r.listName === "Account").map((r) => r.campaignName).join(",") === "S,P" && uitgevouwen.every((r) => !r.accountniveau && r.level !== undefined), JSON.stringify(uitgevouwen));

// ── R11: de terugval zonder migratie 134 ────────────────────────────────────

async function terugval(): Promise<void> {
  const pogingen: Record<string, unknown>[][] = [];
  const schrijf = async (rijen: Record<string, unknown>[]) => {
    pogingen.push(rijen);
    if (rijen.some((r) => "changed_fields" in r)) throw new Error("ads_change_history: 1 chunk(s) mislukt — Could not find the 'changed_fields' column of 'ads_change_history' in the schema cache");
    return rijen.length;
  };
  let n = -1;
  try { n = await schrijfMetTerugval("t", "migratie 134", [{ a: 1, changed_fields: "x" }], schrijf, (r) => zonderKolommen(r, ["changed_fields"])); } catch { n = -1; }
  check("R11 ontbrekende kolom: nog één keer in de oude vorm, de dataset slaagt", n === 1 && pogingen.length === 2 && !("changed_fields" in pogingen[1][0]));
  check("R11 de oude CHECK (NOT_APPLICABLE) telt ook als achterstand", isSchemaAchterstand(new Error('new row for relation "google_ads_rsa_assets" violates check constraint "google_ads_rsa_assets_performance_label_check"')));
  let gegooid = false;
  try { await schrijfMetTerugval("t", "m", [{ a: 1 }], async () => { throw new Error("duplicate key value violates unique constraint"); }, (r) => r); } catch { gegooid = true; }
  check("R11 een andere fout gaat gewoon door (geen stille terugval)", gegooid);
  const sb = new FakeSupabase({ upsertOpSleutel: true });
  sb.faalOp("ads_keyword_quality_stand", "Could not find the table 'public.ads_keyword_quality_stand' in the schema cache");
  const u = await schrijfKwaliteitsstand(sb as never, sr);
  check("R11 de kwaliteitsstand zonder tabel: ontbreekt, geen fout", u.ontbreekt === true);
}

// ── R12: syncClient tegen de nep-API ────────────────────────────────────────

const TOKEN = "https://oauth2.googleapis.com/token";
function gaql(v: NepVerzoek): string {
  try { return String((JSON.parse(v.body) as { query?: string }).query ?? "").replace(/\s+/g, " "); } catch { return ""; }
}
const isStroom = (v: NepVerzoek) => v.url.includes("googleAds:searchStream");

function regels(metPortfolio: boolean): NepRegel[] {
  const stroom = (naam: string, past: (q: string) => boolean, results: unknown[]): NepRegel => ({ naam, past: (v) => isStroom(v) && past(gaql(v)), antwoord: { json: [{ results }] } });
  return [
    { naam: "token", past: (v) => v.url === TOKEN, antwoord: { json: { access_token: "at", expires_in: 3600, token_type: "Bearer" } } },
    stroom("metadata", (q) => /FROM campaign\b/.test(q) && /campaign\.accessible_bidding_strategy/.test(q), [
      { campaign: { id: "1", name: "Search", advertisingChannelType: "SEARCH", biddingStrategyType: "MAXIMIZE_CONVERSIONS", maximizeConversions: { targetCpaMicros: "25000000" }, servingStatus: "SERVING" }, campaignBudget: { amountMicros: "50000000", type: "STANDARD" } },
      { campaign: { id: "9", name: "PMax", advertisingChannelType: "PERFORMANCE_MAX", biddingStrategyType: "MAXIMIZE_CONVERSION_VALUE", servingStatus: "SERVING",
        ...(metPortfolio ? { accessibleBiddingStrategy: "customers/1/accessibleBiddingStrategies/77" } : {}) }, campaignBudget: { amountMicros: "90000000", type: "STANDARD" } },
    ]),
    stroom("portfolio", (q) => /FROM accessible_bidding_strategy/.test(q), [
      { accessibleBiddingStrategy: { resourceName: "customers/1/accessibleBiddingStrategies/77", type: "MAXIMIZE_CONVERSION_VALUE", maximizeConversionValue: { targetRoas: 5 } } },
    ]),
    stroom("vertoningsaandeel", (q) => /search_top_impression_share/.test(q), [
      { campaign: { id: "1", name: "Search", advertisingChannelType: "SEARCH" }, campaignBudget: { amountMicros: "50000000" }, segments: { month: "2026-11-01" },
        metrics: { impressions: "1000", clicks: "50", costMicros: "100000000", conversions: 2, searchImpressionShare: 0.5, searchBudgetLostImpressionShare: 0.1, searchRankLostImpressionShare: 0.4, searchTopImpressionShare: 0.31, searchAbsoluteTopImpressionShare: 0.12 } },
    ]),
    stroom("zoekwoorden", (q) => /FROM keyword_view/.test(q), [
      { campaign: { id: "1", name: "Search" }, adGroup: { id: "10", name: "A" }, adGroupCriterion: { criterionId: "100", keyword: { text: "sofa", matchType: "EXACT" }, qualityInfo: { qualityScore: 6, creativeQualityScore: "AVERAGE", postClickQualityScore: "ABOVE_AVERAGE", searchPredictedCtr: "BELOW_AVERAGE" } },
        segments: { month: "2026-11-01" }, metrics: { impressions: 10, clicks: 1, costMicros: "1000000", conversions: 0, conversionsValue: 0 } },
    ]),
    stroom("producten", (q) => /FROM shopping_performance_view/.test(q) && /segments\.product_title/.test(q), [
      { campaign: { id: "9", name: "PMax", advertisingChannelType: "PERFORMANCE_MAX" }, segments: { month: "2026-11-01", productTitle: "Stoel Rho", productItemId: "sku-9" }, metrics: { impressions: "100", clicks: "5", costMicros: "30000000", conversions: 1, conversionsValue: 300 } },
    ]),
    stroom("pmax-assetgroepen", (q) => /FROM asset_group_product_group_view/.test(q), [
      { campaign: { id: "9", name: "PMax" }, assetGroup: { id: "55", name: "Stoelen" }, assetGroupListingGroupFilter: { id: "1", type: "UNIT_INCLUDED" }, segments: { month: "2026-11-01" }, metrics: { impressions: "50", clicks: "2", costMicros: "20000000", conversions: 0, conversionsValue: 0 } },
      { campaign: { id: "9", name: "PMax" }, assetGroup: { id: "55", name: "Stoelen" }, assetGroupListingGroupFilter: { id: "2", type: "UNIT_INCLUDED" }, segments: { month: "2026-10-01" }, metrics: { impressions: "50", clicks: "2", costMicros: "20000000", conversions: 0, conversionsValue: 0 } },
      { campaign: { id: "9", name: "PMax" }, assetGroup: { id: "55", name: "Stoelen" }, assetGroupListingGroupFilter: { id: "3", type: "UNIT_INCLUDED" }, segments: { month: "2026-10-01" }, metrics: { impressions: "50", clicks: "2", costMicros: "5000000", conversions: 0, conversionsValue: 0 } },
    ]),
    stroom("pmax-assets", (q) => /FROM asset_group_asset/.test(q), [
      { campaign: { id: "9", name: "PMax" }, assetGroup: { id: "55", name: "Stoelen" }, assetGroupAsset: { fieldType: "HEADLINE" }, asset: { id: "700", type: "TEXT", textAsset: { text: "Stoelen" } },
        metrics: { impressions: "1234", clicks: "12", costMicros: "45670000", conversions: 2, conversionsValue: 600 } },
    ]),
    stroom("doelgroepen", (q) => /FROM ad_group_audience_view/.test(q), [
      { campaign: { id: "3", name: "Display" }, adGroup: { id: "30", name: "R" }, adGroupCriterion: { criterionId: "300", displayName: "All visitors", type: "USER_LIST" },
        segments: { month: "2026-11-01" }, metrics: { impressions: 500, clicks: 5, costMicros: "10000000", conversions: 1, conversionsValue: 250 } },
    ]),
    stroom("wijzigingen", (q) => /FROM change_event/.test(q), [
      { changeEvent: { changeDateTime: "2026-12-01 10:00:00", changeResourceType: "CAMPAIGN_BUDGET", changeResourceName: "customers/1/campaignBudgets/5", resourceChangeOperation: "UPDATE", changedFields: "amountMicros", userEmail: "x@y.z", oldResource: {}, newResource: {} }, campaign: { name: "Search" } },
    ]),
    stroom("lijstinhoud", (q) => /FROM shared_criterion/.test(q), [
      { sharedSet: { id: "1", name: "Accountlijst", type: "ACCOUNT_LEVEL_NEGATIVE_KEYWORDS" }, sharedCriterion: { keyword: { text: "gratis", matchType: "BROAD" } } },
      { sharedSet: { id: "2", name: "Merken", type: "NEGATIVE_KEYWORDS" }, sharedCriterion: { keyword: { text: "ikea", matchType: "PHRASE" } } },
    ]),
    stroom("lijstkoppelingen", (q) => /FROM campaign_shared_set/.test(q), [
      { campaign: { name: "Search" }, sharedSet: { id: "2", name: "Merken" } },
    ]),
    stroom("pmax-campagnes", (q) => /FROM campaign\b/.test(q) && /'PERFORMANCE_MAX'/.test(q) && !/accessible_bidding_strategy|segments\./.test(q), [{ campaign: { id: "9", name: "PMax" } }]),
    stroom("pmax-zoekcategorieen", (q) => /FROM campaign_search_term_insight/.test(q), [
      { campaignSearchTermInsight: { campaignId: "9", categoryLabel: "bank" }, metrics: { impressions: "900", clicks: "3", conversions: 0, conversionsValue: 0 } },
    ]),
    stroom("rest", () => true, []),
  ];
}

async function draai(refreshToken: string) {
  const sb = new FakeSupabase({ upsertOpSleutel: true });
  sb.faalOp("google_dag_stand", "Could not find the table 'public.google_dag_stand' in the schema cache");
  sb.faalOp("ads_conversion_action_monthly", "Could not find the table 'public.ads_conversion_action_monthly' in the schema cache");
  // Een oude PMax-rij van vóór de reparatie (geen campagne, de goedkoopste listinggroep): moet verdwijnen.
  sb.seed("google_ads_product_performance", [{ client_id: "gads-1", date: "2026-11-01", campaign_id: null, ad_group_id: null, product_item_id: "Stoelen", cost: 1 }]);
  const res = await syncClient({
    supabase: sb as never,
    credentials: { clientId: "a", clientSecret: "b", refreshToken, developerToken: "d" },
    clientId: "gads-1", customerId: "1112223334", syncType: "manual", startDate: "2025-11-01", endDate: "2026-12-10",
  });
  return { sb, res };
}

async function keten(): Promise<void> {
  wisKanaalEnv();
  const nep = installeerNepFetch([]);

  nep.zet(regels(false));
  const a = await draai("rt-reparaties-zonder-portfolio");
  await nep.wachtTotStil();
  const vragen = nep.verzoeken.filter(isStroom).map(gaql);
  const zonderPortfolio = vragen.length;
  check("R12 geen verzoek zonder regel", nep.onbekend.length === 0, nep.onbekend.map(gaql).join(" | "));
  check("R12 zonder portfolio geen portfoliovraag", !vragen.some((q) => /FROM accessible_bidding_strategy/.test(q)));
  const t = (naam: string) => a.sb.tables[naam] ?? [];

  const meta = t("ads_campaign_metadata");
  const search = meta.find((r) => r.campaign_id === "1");
  check("R12/R1 metadata: doel 25 uit Maximaliseren, bron campagne", search?.bidding_strategy_target === 25 && search?.bidding_target_bron === "campagne", JSON.stringify(search));
  check("R12/R1 metadata: Maximaliseren waarde zonder doel: 0 en geen", meta.find((r) => r.campaign_id === "9")?.bidding_target_bron === "geen");

  const is = t("ads_campaign_impression_share")[0];
  check("R12/R9 top- en absolute-top-aandeel geschreven", is?.search_top_is === 0.31 && is?.search_abs_top_is === 0.12, JSON.stringify(is));

  const stand = t("ads_keyword_quality_stand");
  check("R12/R2 de kwaliteitsstand: één rij met peildatum en onderdelen", stand.length === 1 && stand[0].peildatum === "2026-12-10" && stand[0].maand === "2026-12-01" && stand[0].quality_score === 6 && stand[0].creative_quality === "AVERAGE", JSON.stringify(stand));
  check("R12/R2 de kwaliteitsstand staat als dataset in de run", a.res.datasetResults.some((d) => d.name === "ads_keyword_quality_stand" && d.success && d.rows === 1));

  const prodMaand = t("ads_product_performance_monthly");
  const pmaxNov = prodMaand.filter((r) => String(r.month).startsWith("2026-11"));
  check("R12/R3 november: het PMax-product met id, geen assetgroeprij erbij (geen dubbeltelling)", pmaxNov.length === 1 && pmaxNov[0].product_id === "sku-9" && pmaxNov[0].campaign_type === "PERFORMANCE_MAX", JSON.stringify(pmaxNov));
  const pmaxOkt = prodMaand.filter((r) => String(r.month).startsWith("2026-10"));
  check("R12/R3 oktober (geen producten): de assetgroep als terugval, opgeteld over beide listinggroepen (20 + 5)", pmaxOkt.length === 1 && pmaxOkt[0].cost === 25 && pmaxOkt[0].product_id === null, JSON.stringify(pmaxOkt));
  const productVraag = vragen.find((q) => /FROM shopping_performance_view/.test(q) && /segments\.product_title/.test(q)) ?? "";
  check("R12/R3 de productvraag zonder ad_group (die liet PMax weg) en met het campagnetype", !/\bad_group\./.test(productVraag) && /campaign\.advertising_channel_type/.test(productVraag), productVraag.slice(0, 160));
  const gp = t("google_ads_product_performance");
  check("R12/R3 de oude PMax-rij zonder campagne is weg", !gp.some((r) => r.campaign_id == null), JSON.stringify(gp));
  check("R12/R3 google_ads_product_performance: het product met id en campagne", gp.some((r) => r.product_item_id === "sku-9" && r.campaign_id === "9"));

  const asset = t("ads_pmax_asset_performance")[0];
  check("R12/R4 PMax-asset met cijfers (was altijd 0)", asset?.impressions === 1234 && asset?.cost === 45.67 && asset?.conversions_value === 600, JSON.stringify(asset));
  const assetVraag = vragen.find((q) => /FROM asset_group_asset/.test(q)) ?? "";
  check("R12/R4 de assetvraag heeft metrics en GEEN segments in de SELECT (inventaris blijft compleet)", /metrics\.impressions/.test(assetVraag) && !/SELECT[^]*segments\.[a-z_]+[^]*FROM/.test(assetVraag) && /segments\.date BETWEEN/.test(assetVraag), assetVraag);

  const dg = t("ads_audience_performance_monthly")[0];
  check("R12/R6 audience_type uit het criteriumtype, conversiewaarde mee", dg?.audience_type === "REMARKETING" && dg?.conversions_value === 250, JSON.stringify(dg));

  const wz = t("ads_change_history")[0];
  check("R12/R8 changed_fields bewaard", wz?.changed_fields === "amountMicros", JSON.stringify(wz));

  const neg = t("ads_negative_keywords");
  const acc = neg.filter((r) => r.list_name === "Accountlijst").map((r) => r.campaign_name).sort().join(",");
  check("R12/R10 de accountlijst staat bij de actieve Search- en PMax-campagne", acc === "PMax,Search", acc);
  check("R12/R10 de gekoppelde lijst blijft per campagne", neg.some((r) => r.list_name === "Merken" && r.campaign_name === "Search"));
  const koppelVraag = vragen.find((q) => /FROM campaign_shared_set/.test(q)) ?? "";
  const inhoudVraag = vragen.find((q) => /FROM shared_criterion/.test(q)) ?? "";
  check("R12/R10 alleen ENABLED-koppelingen en -lijsten", /campaign_shared_set\.status = 'ENABLED'/.test(koppelVraag) && /shared_set\.status = 'ENABLED'/.test(koppelVraag) && /shared_set\.status = 'ENABLED'/.test(inhoudVraag) && /ACCOUNT_LEVEL_NEGATIVE_KEYWORDS/.test(inhoudVraag));

  const pc = t("ads_pmax_search_categories");
  check("R12/R5 PMax-zoekcategorieën: rijen, en cost null (geen verzonnen 0)", pc.length > 0 && pc.every((r) => r.cost === null), JSON.stringify(pc.slice(0, 2)));

  // Met een portfolio: precies één verzoek erbij, en het doel van de strategie.
  nep.zet(regels(true));
  const b = await draai("rt-reparaties-met-portfolio");
  await nep.wachtTotStil();
  const metPortfolio = nep.verzoeken.filter(isStroom).length;
  check("R12/R1 met portfolio precies één verzoek erbij", metPortfolio === zonderPortfolio + 1, `${zonderPortfolio} -> ${metPortfolio}`);
  const pmaxMeta = (b.sb.tables.ads_campaign_metadata ?? []).find((r) => r.campaign_id === "9");
  check("R12/R1 het portfoliodoel (tROAS 5) op de campagne", pmaxMeta?.bidding_strategy_target === 5 && pmaxMeta?.bidding_target_bron === "portfolio" && pmaxMeta?.bidding_strategy_resource === "customers/1/accessibleBiddingStrategies/77", JSON.stringify(pmaxMeta));
}

async function main() {
  await terugval();
  await keten();
  const { passed, failed } = uitslag();
  console.log(`\nsync-reparaties: ${passed} geslaagd, ${failed} gefaald`);
  if (failed > 0) process.exit(1);
}

main().catch((e: unknown) => { console.error(e); process.exit(1); });
