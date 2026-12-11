// Test: de reparaties van de Google-sync (pakket 1 van het sync-advies, 10 december 2026). Geen netwerk: de
// Google-antwoorden komen uit de nep-API (lib/sync/__nep_api.ts), de database is FakeSupabase.
// Draaien: tsx --tsconfig ./tsconfig.json lib/sync/__sync_reparaties_test.ts
//
//   R1  doel-CPA/-ROAS uit het juiste veld (Maximaliseren, tCPA/tROAS, portfolio), en de lezers (doelStand, bieden)
//   R2  de kwaliteitsscore per maand uit metrics.historical_*; de stand van vandaag alleen in de lopende maand
//   R3  PMax-producten: met id uit shopping_performance_view; assetgroepen alleen als terugval, opgeteld over de bladeren
//   R4  PMax-assetcijfers uit metrics op asset_group_asset
//   R5  PMax-zoekcategorieën: cost null, geen "€0" in de prompt
//   R6  doelgroepen: audience_type uit ad_group_criterion.type, conversiewaarde mee
//   R7  RSA-label: NOT_APPLICABLE en de ruwe waarde, terugval naar de oude CHECK
//   R8  changed_fields bewaard
//   R9  top- en absolute-top-vertoningsaandeel
//   R10 uitsluitingslijsten: alleen ENABLED, plus de lijst op accountniveau
//   R11 de terugval zonder migratie 134 (schrijfMetTerugval)
//   R12 syncClient tegen de nep-API: alles samen, en geen verzoek extra zonder portfolio
//
// Elke regel hier faalde vóór de reparatie (nagegaan door de reparatie per punt terug te zetten).

import { readFileSync } from "node:fs";
import { moetPrijzenVragen } from "./productprijzen";
import { FakeSupabase } from "../decision/__fake_supabase";
import { installeerNepFetch, maakCheck, uitsluitingenStand, wisKanaalEnv, type NepRegel, type NepVerzoek } from "./__nep_api";
import { syncClient, productMaandRijen, zoekwoordMaandRij, ZOEKWOORD_KOLOMMEN_134 } from "./orchestrator";
import {
  campagneMetadataUitRij, pasPortfolioDoelenToe, metPortfolioDoelen, kwaliteitVanMaand, pmaxAssetgroepRijen, doelgroepType, veldenVanMasker, aandeelOfNull,
  type ProductPerformanceMonthlyRow, type KeywordPerformanceRow,
} from "../api/google-ads";
import { rsaLabel, mapRsaAssetApiRow, rsaAssetToDbRow, rsaRijZonder134 } from "../api/google-ads-rsa-transform";
import { vouwAccountlijstUit } from "../api/google-ads-negatives-transform";
import { gekoppeldeAccountlijsten } from "../api/google-ads";
import { doelStand } from "../second-opinion/campagnetypes";
import { classifyBidFit } from "../analysis/bid-strategy-facts";
import { analyzeQualityScore, QS_HISTORIE_NOTE, type KeywordQsPerformanceRow } from "../analysis/quality-score-facts";
import { analyzeRsaInsights, RSA_LABEL_NOTE } from "../analysis/rsa-insights-facts";
import { pmaxCategorieRegel } from "../analysis/pmax-expert-layer";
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
// De portfoliostap, gedeeld door de sync en de live Second Opinion (review pakket 1, punt 8).
async function portfolioStap(): Promise<void> {
  let gevraagd = 0;
  const haal = async () => { gevraagd += 1; return new Map([["customers/1/accessibleBiddingStrategies/77", { doel: 40, soort: "cpa" as const }]]); };
  const zonderPort = await metPortfolioDoelen([maxConv], haal);
  check("R1 portfoliostap zonder portfolio: geen verzoek", gevraagd === 0 && zonderPort[0].biedDoelBron === "campagne");
  const metPortStap = await metPortfolioDoelen([port, maxConv], haal);
  check("R1 portfoliostap met portfolio: één verzoek en het doel", gevraagd === 1 && metPortStap[0].biddingStrategyTarget === 40 && metPortStap[0].biedDoelBron === "portfolio");
  let melding = "";
  const fout = await metPortfolioDoelen([port], async () => { throw new Error("quotum"); }, (m) => { melding = m; });
  check("R1 portfoliostap bij een fout: blijft portfolio_onbekend, met de melding", fout[0].biedDoelBron === "portfolio_onbekend" && melding === "quotum");
  const evaluator = readFileSync(new URL("../second-opinion/evaluator.ts", import.meta.url).pathname, "utf8");
  // Sinds 10 december 2026 heeft de Second Opinion geen live pad meer: hij leest ads_campaign_metadata, waarin de sync
  // de portfoliodoelen al zet (metPortfolioDoelen in lib/sync/orchestrator.ts).
  const orchestrator = readFileSync(new URL("./orchestrator.ts", import.meta.url).pathname, "utf8");
  check("R1 de Second Opinion leest de doelen uit de sync (geen live getCampaignMetadata meer), en de sync past ze toe",
    !/getCampaignMetadata\(/.test(evaluator) && /metPortfolioDoelen\(/.test(orchestrator));
}
check("R1 doelStand: 'geen' bij Maximaliseren is zonder_doel", doelStand({ bidding_strategy: "MAXIMIZE_CONVERSIONS", bidding_strategy_target: 0, bidding_target_bron: "geen" }) === "zonder_doel");
check("R1 doelStand: zonder bron (oude rij) blijft een 0 onbekend", doelStand({ bidding_strategy: "MAXIMIZE_CONVERSIONS", bidding_strategy_target: 0 }) === "onbekend");
check("R1 doelStand: het gelezen doel telt", doelStand({ bidding_strategy: "MAXIMIZE_CONVERSIONS", bidding_strategy_target: maxConv.biddingStrategyTarget, bidding_target_bron: "campagne" }) === "met_doel");
const fit = classifyBidFit({ campaignId: "1", campaignName: "C", biddingStrategy: "MAXIMIZE_CONVERSIONS", biddingStrategyTarget: 20, conversions: 40, cost: 2000 }, { hasCpaTarget: true, hasRoasTarget: false }, 1);
check("R1 de biedanalyse leest het doel bij Maximaliseren (CPA 50 tegen doel 20: review_target)", fit === "review_target", fit);

// ── R2: de kwaliteitsscore ──────────────────────────────────────────────────

const kw = (o: Partial<KeywordQsPerformanceRow> & { keyword_text: string; quality_score: number | null; month: string }): KeywordQsPerformanceRow =>
  ({ campaign_name: "S", ad_group_name: "A", match_type: "EXACT", impressions: 1000, clicks: 50, cost: 100, conversions: 1, ...o });
const maandrijen = [kw({ keyword_text: "a", quality_score: 8, month: "2026-10" }), kw({ keyword_text: "a", quality_score: 5, month: "2026-11" })];
const zonderBron = analyzeQualityScore(maandrijen);
check("R2 zonder quality_score_bron: geen erosie uit de maandrijen (de QS daarin is de stand van de syncdag)", !zonderBron.flags.some((f) => f.kind === "qs_erosie") && zonderBron.deltaMoM === null && zonderBron.trend.length === 0, JSON.stringify(zonderBron.flags));
check("R2 zonder bron: de beperking zegt waarom", zonderBron.historieNote === QS_HISTORIE_NOTE);
const metBron = analyzeQualityScore([
  kw({ keyword_text: "a", quality_score: 8, month: "2026-10", quality_score_bron: "historisch" }),
  kw({ keyword_text: "a", quality_score: 6, month: "2026-11", quality_score_bron: "historisch" }),
]);
check("R2 met historische maandwaarden: erosie (8 naar 6)", metBron.deltaMoM === -2 && metBron.previousMonthQs === 8 && metBron.flags.some((f) => f.kind === "qs_erosie"), JSON.stringify({ d: metBron.deltaMoM, f: metBron.flags }));

// De bron per maand: historical_* (METRIC, per maand), de stand van vandaag ALLEEN in de lopende maand.
const hist = { historicalQualityScore: "4", historicalCreativeQualityScore: "BELOW_AVERAGE", historicalLandingPageQualityScore: "AVERAGE", historicalSearchPredictedCtr: "ABOVE_AVERAGE" };
const qiVandaag = { qualityScore: 7, creativeQualityScore: "ABOVE_AVERAGE", postClickQualityScore: "AVERAGE", searchPredictedCtr: "BELOW_AVERAGE" };
const okt = kwaliteitVanMaand("2026-10-01", "2026-12-10", hist, qiVandaag);
check("R2 een afgesloten maand: de historische QS en onderdelen van die maand, niet de stand van vandaag", okt.qualityScore === 4 && okt.qualityScoreBron === "historisch" && okt.creativeQuality === "BELOW_AVERAGE" && okt.postClickQuality === "AVERAGE" && okt.searchPredictedCtr === "ABOVE_AVERAGE", JSON.stringify(okt));
const oktLeeg = kwaliteitVanMaand("2026-10-01", "2026-12-10", {}, qiVandaag);
check("R2 een afgesloten maand zonder historische waarde: null (de stand van vandaag is geen meting van toen)", oktLeeg.qualityScore === null && oktLeeg.qualityScoreBron === null && oktLeeg.creativeQuality === null, JSON.stringify(oktLeeg));
const dec = kwaliteitVanMaand("2026-12-01", "2026-12-10", {}, qiVandaag);
check("R2 de lopende maand zonder historische waarde: de stand van vandaag, als stand gemarkeerd", dec.qualityScore === 7 && dec.qualityScoreBron === "stand" && dec.searchPredictedCtr === "BELOW_AVERAGE", JSON.stringify(dec));
check("R2 UNSPECIFIED en UNKNOWN worden null", kwaliteitVanMaand("2026-10-01", "2026-12-10", { historicalQualityScore: 5, historicalCreativeQualityScore: "UNSPECIFIED", historicalSearchPredictedCtr: "UNKNOWN" }, undefined).creativeQuality === null);
const kwRij = (o: Partial<KeywordPerformanceRow>): KeywordPerformanceRow => ({
  date: "2026-11-01", campaignId: "1", campaignName: "S", adGroupId: "10", adGroupName: "A", keywordId: "100", keywordText: "sofa", matchType: "EXACT",
  impressions: 1, clicks: 1, cost: 1, conversions: 0, conversionsValue: 0, ctr: 1, avgCpc: 1, conversionRate: 0, costPerConversion: 0,
  qualityScore: 7, qualityScoreBron: "historisch", creativeQuality: "ABOVE_AVERAGE", postClickQuality: "AVERAGE", searchPredictedCtr: "BELOW_AVERAGE", ...o,
});
const zr = zoekwoordMaandRij(kwRij({}), "k", "nu");
check("R2 de maandrij draagt de QS, de bron en de onderdelen", zr.quality_score === 7 && zr.quality_score_bron === "historisch" && zr.search_predicted_ctr === "BELOW_AVERAGE" && zr.month === "2026-11-01");
const zrOud = zonderKolommen(zr, ZOEKWOORD_KOLOMMEN_134);
check("R2 zonder 134: de oude vorm, de QS zelf gaat mee", zrOud.quality_score === 7 && !("quality_score_bron" in zrOud) && !("creative_quality" in zrOud));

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
const metStatus = vouwAccountlijstUit(
  [{ level: "shared_set", accountniveau: true, campaignName: "", adGroupName: "", listName: "Account", keywordText: "gratis", matchType: "BROAD" }],
  [{ campaignName: "S", campaignType: "SEARCH", campaignStatus: "ENABLED" }, { campaignName: "Gepauzeerd", campaignType: "SEARCH", campaignStatus: "PAUSED" },
    { campaignName: "Weg", campaignType: "SEARCH", campaignStatus: "REMOVED" }, { campaignName: "S", campaignType: "SEARCH", campaignStatus: "ENABLED" }],
);
check("R10 uitgevouwen over ENABLED en PAUSED (zoals de campagnekoppelingen), niet REMOVED, elke campagne één keer", metStatus.map((r) => r.campaignName).join(",") === "S,Gepauzeerd", JSON.stringify(metStatus));
const gk = gekoppeldeAccountlijsten([
  { customerNegativeCriterion: { type: "NEGATIVE_KEYWORD_LIST", negativeKeywordList: { sharedSet: "customers/1112223334/sharedSets/1" } } },
  { customerNegativeCriterion: { type: "PLACEMENT_LIST", placementList: { sharedSet: "customers/1112223334/sharedSets/8" } } },
  { customerNegativeCriterion: { type: "NEGATIVE_KEYWORD_LIST" } },
]);
check("R10 de gekoppelde accountlijsten uit customer_negative_criterion (alleen NEGATIVE_KEYWORD_LIST)", gk.size === 1 && gk.has("1"), JSON.stringify([...gk]));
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
        segments: { month: "2026-11-01" }, metrics: { impressions: 10, clicks: 1, costMicros: "1000000", conversions: 0, conversionsValue: 0, historicalQualityScore: "5", historicalCreativeQualityScore: "BELOW_AVERAGE" } },
      { campaign: { id: "1", name: "Search" }, adGroup: { id: "10", name: "A" }, adGroupCriterion: { criterionId: "100", keyword: { text: "sofa", matchType: "EXACT" }, qualityInfo: { qualityScore: 6, creativeQualityScore: "AVERAGE", postClickQualityScore: "ABOVE_AVERAGE", searchPredictedCtr: "BELOW_AVERAGE" } },
        segments: { month: "2026-12-01" }, metrics: { impressions: 10, clicks: 1, costMicros: "1000000", conversions: 0, conversionsValue: 0 } },
    ]),
    // Zoals Google: een campagne die NU gepauzeerd is, komt alleen terug als de vraag niet op campaign.status = 'ENABLED'
    // filtert (review pakket 1, punt 1: met dat filter wiste vervangMaanden zijn historie elke nacht).
    { naam: "producten", past: (v) => isStroom(v) && /FROM shopping_performance_view/.test(gaql(v)) && /segments\.product_title/.test(gaql(v)), antwoord: (v) => ({ json: [{ results: [
      { campaign: { id: "9", name: "PMax", status: "ENABLED", advertisingChannelType: "PERFORMANCE_MAX" }, segments: { month: "2026-11-01", productTitle: "Stoel Rho", productItemId: "sku-9", productBrand: "Rho" }, metrics: { impressions: "100", clicks: "5", costMicros: "30000000", conversions: 1, conversionsValue: 300 } },
      ...(/campaign\.status = 'ENABLED'/.test(gaql(v)) ? [] : [
        { campaign: { id: "4", name: "Shopping oud", status: "PAUSED", advertisingChannelType: "SHOPPING" }, segments: { month: "2026-10-01", productTitle: "Bank Oud", productItemId: "sku-4" }, metrics: { impressions: "80", clicks: "4", costMicros: "12000000", conversions: 1, conversionsValue: 90 } },
      ]),
    ] }] }) },
    stroom("pmax-assetgroepen", (q) => /FROM asset_group_product_group_view/.test(q), [
      { campaign: { id: "9", name: "PMax" }, assetGroup: { id: "55", name: "Stoelen" }, assetGroupListingGroupFilter: { id: "1", type: "UNIT_INCLUDED" }, segments: { month: "2026-11-01" }, metrics: { impressions: "50", clicks: "2", costMicros: "20000000", conversions: 0, conversionsValue: 0 } },
      { campaign: { id: "9", name: "PMax" }, assetGroup: { id: "55", name: "Stoelen" }, assetGroupListingGroupFilter: { id: "2", type: "UNIT_INCLUDED" }, segments: { month: "2026-10-01" }, metrics: { impressions: "50", clicks: "2", costMicros: "20000000", conversions: 0, conversionsValue: 0 } },
      { campaign: { id: "9", name: "PMax" }, assetGroup: { id: "55", name: "Stoelen" }, assetGroupListingGroupFilter: { id: "3", type: "UNIT_INCLUDED" }, segments: { month: "2026-10-01" }, metrics: { impressions: "50", clicks: "2", costMicros: "5000000", conversions: 0, conversionsValue: 0 } },
    ]),
    stroom("pmax-assets", (q) => /FROM asset_group_asset/.test(q), [
      { campaign: { id: "9", name: "PMax" }, assetGroup: { id: "55", name: "Stoelen" }, assetGroupAsset: { fieldType: "HEADLINE" }, asset: { id: "700", type: "TEXT", textAsset: { text: "Stoelen" } },
        metrics: { impressions: "1234", clicks: "12", costMicros: "45670000", conversions: 2, conversionsValue: 600 } },
    ]),
    stroom("pmax-plaatsingen", (q) => /FROM group_placement_view/.test(q), [
      { campaign: { id: "9", name: "PMax" }, groupPlacementView: { placement: "example.com", placementType: "WEBSITE" }, metrics: { impressions: "300", clicks: "2", costMicros: "1000000", conversions: 0, conversionsValue: 0 } },
    ]),
    stroom("doelgroepen", (q) => /FROM ad_group_audience_view/.test(q), [
      { campaign: { id: "3", name: "Display" }, adGroup: { id: "30", name: "R" }, adGroupCriterion: { criterionId: "300", displayName: "All visitors", type: "USER_LIST" },
        segments: { month: "2026-11-01" }, metrics: { impressions: 500, clicks: 5, costMicros: "10000000", conversions: 1, conversionsValue: 250 } },
    ]),
    stroom("wijzigingen", (q) => /FROM change_event/.test(q), [
      { changeEvent: { changeDateTime: "2026-12-01 10:00:00", changeResourceType: "CAMPAIGN_BUDGET", changeResourceName: "customers/1/campaignBudgets/5", resourceChangeOperation: "UPDATE", changedFields: "amountMicros", userEmail: "x@y.z", oldResource: {}, newResource: {} }, campaign: { name: "Search" } },
    ]),
    stroom("campagnecijfers", (q) => /FROM campaign\b/.test(q) && /campaign\.status,/.test(q) && /metrics\.conversions_from_interactions_rate/.test(q) && !/accessible_bidding_strategy|impression_share/.test(q), [
      { campaign: { id: "1", name: "Search", status: "ENABLED", advertisingChannelType: "SEARCH" }, segments: { month: "2026-11-01" }, metrics: { impressions: 1000, clicks: 50, costMicros: "100000000", conversions: 2, conversionsValue: 200 } },
      { campaign: { id: "5", name: "Search oud", status: "PAUSED", advertisingChannelType: "SEARCH" }, segments: { month: "2026-10-01" }, metrics: { impressions: 500, clicks: 20, costMicros: "40000000", conversions: 1, conversionsValue: 50 } },
    ]),
    stroom("lijstinhoud", (q) => /FROM shared_criterion/.test(q), [
      { sharedSet: { id: "1", name: "Accountlijst", type: "ACCOUNT_LEVEL_NEGATIVE_KEYWORDS" }, sharedCriterion: { keyword: { text: "gratis", matchType: "BROAD" } } },
      // Een accountlijst die bestaat maar niet aan het account hangt: sluit niets uit (punt 7 van de review).
      { sharedSet: { id: "3", name: "Losse lijst", type: "ACCOUNT_LEVEL_NEGATIVE_KEYWORDS" }, sharedCriterion: { keyword: { text: "vacature", matchType: "BROAD" } } },
      { sharedSet: { id: "2", name: "Merken", type: "NEGATIVE_KEYWORDS" }, sharedCriterion: { keyword: { text: "ikea", matchType: "PHRASE" } } },
    ]),
    stroom("accountlijstkoppeling", (q) => /FROM customer_negative_criterion/.test(q), [
      { customerNegativeCriterion: { resourceName: "customers/1112223334/customerNegativeCriteria/42", type: "NEGATIVE_KEYWORD_LIST", negativeKeywordList: { sharedSet: "customers/1112223334/sharedSets/1" } } },
    ]),
    stroom("lijstkoppelingen", (q) => /FROM campaign_shared_set/.test(q), [
      { campaign: { name: "Search" }, sharedSet: { id: "2", name: "Merken" } },
    ]),
    stroom("pmax-campagnes", (q) => /SELECT campaign\.id, campaign\.name FROM campaign\b/.test(q) && /'PERFORMANCE_MAX'/.test(q), [{ campaign: { id: "9", name: "PMax" } }]),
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

  const kwMaand = t("ads_keyword_performance_monthly");
  const kwNov = kwMaand.find((r) => String(r.month).startsWith("2026-11"));
  const kwDec = kwMaand.find((r) => String(r.month).startsWith("2026-12"));
  check("R12/R2 november: de historische QS van november (5), niet de stand van vandaag (6)", kwNov?.quality_score === 5 && kwNov?.quality_score_bron === "historisch" && kwNov?.creative_quality === "BELOW_AVERAGE", JSON.stringify(kwNov));
  check("R12/R2 december (lopend, zonder historische waarde): de stand van vandaag", kwDec?.quality_score === 6 && kwDec?.quality_score_bron === "stand" && kwDec?.creative_quality === "AVERAGE", JSON.stringify(kwDec));
  const zoekwoordVraag = vragen.find((q) => /FROM keyword_view/.test(q)) ?? "";
  check("R12/R2 de zoekwoordvraag vraagt de historische QS-velden (geen extra verzoek)", /metrics\.historical_quality_score/.test(zoekwoordVraag) && /metrics\.historical_search_predicted_ctr/.test(zoekwoordVraag) && vragen.filter((q) => /FROM keyword_view/.test(q)).length === 1);
  check("R12/R2 geen eigen standtabel meer", !("ads_keyword_quality_stand" in a.sb.tables));

  const prodMaand = t("ads_product_performance_monthly");
  const pmaxNov = prodMaand.filter((r) => String(r.month).startsWith("2026-11"));
  check("R12/R3 november: het PMax-product met id, geen assetgroeprij erbij (geen dubbeltelling)", pmaxNov.length === 1 && pmaxNov[0].product_id === "sku-9" && pmaxNov[0].campaign_type === "PERFORMANCE_MAX", JSON.stringify(pmaxNov));
  const pmaxOkt = prodMaand.filter((r) => String(r.month).startsWith("2026-10") && r.campaign_type === "PERFORMANCE_MAX");
  check("R12/R3 oktober (geen producten): de assetgroep als terugval, opgeteld over beide listinggroepen (20 + 5)", pmaxOkt.length === 1 && pmaxOkt[0].cost === 25 && pmaxOkt[0].product_id === null, JSON.stringify(pmaxOkt));
  const productVraag = vragen.find((q) => /FROM shopping_performance_view/.test(q) && /segments\.product_title/.test(q)) ?? "";
  check("R12/R3 de productvraag zonder ad_group (die liet PMax weg) en met het campagnetype", !/\bad_group\./.test(productVraag) && /campaign\.advertising_channel_type/.test(productVraag), productVraag.slice(0, 160));
  // Punt 1 van de review: de historie van een campagne die nu gepauzeerd is, blijft staan (vervangMaanden wist de maand).
  const oud = prodMaand.find((r) => r.campaign_name === "Shopping oud" && String(r.month).startsWith("2026-10"));
  check("R12/R3 de oktoberrij van een nu gepauzeerde Shopping-campagne blijft staan", oud?.product_id === "sku-4" && oud?.cost === 12, JSON.stringify(oud));
  check("R12/R3 de productvragen filteren niet op de huidige campagnestatus",
    vragen.filter((q) => /FROM (shopping_performance_view|asset_group_product_group_view)/.test(q) && /metrics\.cost_micros > 0/.test(q)).every((q) => !/campaign\.status = 'ENABLED'/.test(q)));
  const gp = t("google_ads_product_performance");
  check("R12/R3 google_ads_product_performance: ook de gepauzeerde campagne (campagne 4, oktober)", gp.some((r) => r.campaign_id === "4" && String(r.date).startsWith("2026-10")));
  check("R12 het merk uit segments.product_brand (was altijd leeg)", gp.find((r) => r.product_item_id === "sku-9")?.product_brand === "Rho", JSON.stringify(gp.find((r) => r.product_item_id === "sku-9")));
  // Punt 2 van de review: producten met id (hier PMax en een gepauzeerde Shopping-campagne) laten de prijsvraag afgaan:
  // één operatie per sync, niet één per product of per campagne.
  check("R12 de prijsvraag (shopping_product) precies één keer", vragen.filter((q) => /FROM shopping_product\b/.test(q)).length === 1);
  check("R12 alleen een PMax-product met id is genoeg voor de prijsvraag (de rekening telt retail-PMax mee)", moetPrijzenVragen(["sku-9"], new Set()) && !moetPrijzenVragen([""], new Set()));
  check("R12/R3 de oude PMax-rij zonder campagne is weg", !gp.some((r) => r.campaign_id == null), JSON.stringify(gp));
  check("R12/R3 google_ads_product_performance: het product met id en campagne", gp.some((r) => r.product_item_id === "sku-9" && r.campaign_id === "9"));

  const asset = t("ads_pmax_asset_performance")[0];
  check("R12/R4 PMax-asset met cijfers (was altijd 0)", asset?.impressions === 1234 && asset?.cost === 45.67 && asset?.conversions_value === 600, JSON.stringify(asset));
  // Punt 5 van de review: een inventaris over het venster staat onder de maand van het EIND van het venster
  // (2026-12-01), niet onder het begin (2025-11-01): elke lezer filtert op month >= 12 maanden of 180 dagen terug.
  const zesMaandenTerug = "2026-06-13";
  check("R12/R4 de PMax-assetrij staat onder de maand van endDate (binnen het venster van de lezers)", asset?.month === "2026-12-01" && String(asset?.month) >= zesMaandenTerug, String(asset?.month));
  const plaatsing = t("ads_pmax_placements")[0];
  check("R12/R4 de PMax-plaatsingen ook", plaatsing?.month === "2026-12-01", JSON.stringify(plaatsing));
  const assetVraag = vragen.find((q) => /FROM asset_group_asset/.test(q)) ?? "";
  check("R12/R4 de assetvraag heeft metrics en GEEN segments in de SELECT (inventaris blijft compleet)", /metrics\.impressions/.test(assetVraag) && !/SELECT[^]*segments\.[a-z_]+[^]*FROM/.test(assetVraag) && /segments\.date BETWEEN/.test(assetVraag), assetVraag);

  const dg = t("ads_audience_performance_monthly")[0];
  check("R12/R6 audience_type uit het criteriumtype, conversiewaarde mee", dg?.audience_type === "REMARKETING" && dg?.conversions_value === 250, JSON.stringify(dg));

  const wz = t("ads_change_history")[0];
  check("R12/R8 changed_fields bewaard", wz?.changed_fields === "amountMicros", JSON.stringify(wz));

  const neg = uitsluitingenStand(a.sb);
  // Migratie 143 (lib/sync/uitsluitingen-opslag.ts): de keten schrijft elke lijstterm één keer, met de koppelingen apart.
  const opslag = t("ads_negative_keywords_opslag");
  const lijstTermen = opslag.filter((r) => r.level === "shared_set");
  check("R12/R10 compact: elke lijstterm één keer, zonder campagne; niets in de leesnaam (de view)",
    lijstTermen.length > 0 && lijstTermen.every((r) => r.campaign_name === "") && t("ads_negative_keywords").length === 0
      && new Set(lijstTermen.map((r) => `${r.list_name}|${r.keyword_text}|${r.match_type}`)).size === lijstTermen.length,
    JSON.stringify(lijstTermen.slice(0, 3)));
  check("R12/R10 compact: de accountlijst als koppelingen naar Search, PMax en de gepauzeerde Search oud",
    t("ads_negative_list_links").filter((r) => r.list_name === "Accountlijst").map((r) => r.campaign_name).sort().join(",") === "PMax,Search,Search oud");
  const acc = neg.filter((r) => r.list_name === "Accountlijst").map((r) => r.campaign_name).sort().join(",");
  check("R12/R10 de gekoppelde accountlijst staat bij de Search- en PMax-campagnes, ook de gepauzeerde", acc === "PMax,Search,Search oud", acc);
  check("R12/R10 een accountlijst zonder koppeling (customer_negative_criterion) telt niet", !neg.some((r) => r.list_name === "Losse lijst"), JSON.stringify(neg.filter((r) => r.list_name === "Losse lijst")));
  const cncVraag = vragen.find((q) => /FROM customer_negative_criterion/.test(q)) ?? "";
  check("R12/R10 de koppelingsvraag: één verzoek, alleen type en de lijst, nooit ip_block", vragen.filter((q) => /FROM customer_negative_criterion/.test(q)).length === 1
    && /customer_negative_criterion\.type = 'NEGATIVE_KEYWORD_LIST'/.test(cncVraag) && !/ip_block/.test(cncVraag), cncVraag);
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

// ── R13: het backfillscript volgt de reparaties (review pakket 1, punt 9) ─────
// Het script schrijft dezelfde tabellen als de sync; liep het achter, dan zette een backfill de oude fouten terug.
{
  const bf = readFileSync(new URL("../../scripts/backfill-google-ads.ts", import.meta.url).pathname, "utf8");
  check("R13 backfill: de productrijen opgeteld (productMaandRijen), niet dedup (de goedkoopste)", /productMaandRijen\(productPerfRaw, clientId, now\)/.test(bf) && !/dedup\(productRows/.test(bf));
  check("R13 backfill: de QS per maand met bron (zoekwoordMaandRij), met terugval zonder 134", /zoekwoordMaandRij\(k, clientId, now\)/.test(bf) && /upsertMetTerugval\(supabase, "ads_keyword_performance_monthly"[^\n]*ZOEKWOORD_KOLOMMEN_134\)/.test(bf));
  check("R13 backfill: de portfoliodoelen en bidding_target_bron", /metPortfolioDoelen\(campaignMetadataRaw/.test(bf) && /bidding_target_bron: cm\.biedDoelBron/.test(bf) && /upsertMetTerugval\(supabase, "ads_campaign_metadata"/.test(bf));
  check("R13 backfill: audience_type uit het criteriumtype", /audience_type: a\.audienceType/.test(bf) && !/audience_type: null/.test(bf));
}

async function main() {
  await portfolioStap();
  await terugval();
  await keten();
  const { passed, failed } = uitslag();
  console.log(`\nsync-reparaties: ${passed} geslaagd, ${failed} gefaald`);
  if (failed > 0) process.exit(1);
}

main().catch((e: unknown) => { console.error(e); process.exit(1); });
