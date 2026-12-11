// Test: pakket 1 van het sync-advies (stap 3, 10 december 2026; lib/sync/pakket1.ts, migratie 135 GEDRAAID op 10 december 2026). Geen
// netwerk: de Google-antwoorden komen uit de nep-API (lib/sync/__nep_api.ts), de database is FakeSupabase.
// Draaien: tsx --tsconfig ./tsconfig.json lib/sync/__sync_pakket1_test.ts
//
//   P1  campagne-instellingen: biedstatus, primaire status, aanbevolen budget (alleen met has_recommended_budget),
//       Shopping- en locatie-instellingen, gedeeld budget; een veld dat Google niet gaf blijft null
//   P2  meetinstellingen uit de maandvraag FROM customer (REST laat een false-boolean weg)
//   P3  het laatste signaal per conversieactie (metrics op conversion_action)
//   P4  beoordeling, primaire status en sterkte van advertenties; client_type van een wijziging
//   P5  zoektermen: status en matchbron, opgeteld over de deelrijen van het nieuwe segment
//   P6  de standen: zoekwoordinventaris, doelgroeplijsten, catalogus (met issues), PMax-zoektermen
//   P7  de vragen: geen segment in de SELECT van een inventaris (zero-metrics), geen zoekwoordsegment bij
//       campaign_search_term_view, de datum in de WHERE van shopping_product
//   P8  syncClient MET de tabellen: welke vragen, wat er geschreven wordt, de prijs uit de catalogus
//   P9  syncClient ZONDER de tabellen (migratie 135 niet gedraaid): geen enkele nieuwe vraag, geen mislukte dataset
//   P10 de terugval in twee stappen (134 wel, 135 niet: de velden van 134 blijven)
//   P11 review pakket 1, punt 10: de tabellen van 135 WEL, de kolommen van 135 in de zeven bestaande tabellen NIET
//       (PGRST204 per tabel in de nep-database): geen mislukte dataset, de rijen zonder die kolommen geschreven
//   P12 review punten 2 en 7: een stand vervangt ook als Google niets gaf (vervangOokLeeg, vervangVensterOokLeeg); een
//       verwijderde advertentie verdwijnt uit google_ads_ad_meta
//   P13 review punt 8: de PMax-zoektermen in de wekelijkse laag, verplicht in de eerste dagen van de maand
//   P14 review punt 4: de PMax-assetvraag sluit verwijderde koppelingen en assetgroepen uit en vraagt asset_group.status
//
// Elke regel faalt met het onderdeel teruggezet (nagegaan per punt: het veld uit de vraag of de mapper, de nieuwe
// vragen uit de orchestrator, de beperkte modus weg, schrijfMetTerugval met één vorm).

import { FakeSupabase } from "../decision/__fake_supabase";
import { installeerNepFetch, maakCheck, wisKanaalEnv, type NepRegel, type NepVerzoek } from "./__nep_api";
import { syncClient, campagneMetaRij, CAMPAGNE_META_KOLOMMEN_135, PMAX_ASSET_KOLOMMEN_135, vervangOokLeeg, vervangVensterOokLeeg } from "./orchestrator";
import { AD_META_KOLOMMEN_135 } from "../api/google-ads-rsa-transform";
import { ACTIE_KOLOMMEN_135 } from "./conversieacties";
import { planVooraf, MAANDBEGIN_DAGEN, type LaagStand } from "./wekelijkse-laag";
import { syncPakket1, type Pakket1Deps } from "./pakket1";
import { campagneMetadataUitRij, conversieactieUitRij, accountInstellingenUitRij, userListIdUitResource, type SearchTermMonthlyRow } from "../api/google-ads";
import { mapAdMetaApiRow, adMetaToDbRow } from "../api/google-ads-rsa-transform";
import { zoekwoordStandUitRij, doelgroeplijstUitRij, productStandUitRij, pmaxZoektermUitRij, eenRijPerProduct } from "../api/google-ads-stand";
import { aggregateSearchTermsByMonth } from "../api/google-ads-search-term-aggregate";
import { heeftProductcampagne, pmaxVenster, productVenster, prijzenUitProducten, PAKKET1_TABELLEN } from "./pakket1";
import { schrijfMetTerugval, zonderKolommen } from "./kolom-terugval";
import { readFileSync } from "node:fs";

const { check, uitslag } = maakCheck();

// ── P1 ──────────────────────────────────────────────────────────────────────
console.log("P1 campagne-instellingen");
{
  const m = campagneMetadataUitRij({
    campaign: {
      id: "1", name: "Shopping", advertisingChannelType: "SHOPPING", biddingStrategyType: "MAXIMIZE_CONVERSION_VALUE", servingStatus: "SERVING",
      biddingStrategySystemStatus: "LEARNING_BUDGET_CHANGE", primaryStatus: "LIMITED", primaryStatusReasons: ["BUDGET_CONSTRAINED", "BIDDING_STRATEGY_LEARNING"],
      experimentType: "BASE", startDateTime: "2025-01-01 00:00:00", geoTargetTypeSetting: { positiveGeoTargetType: "PRESENCE_OR_INTEREST", negativeGeoTargetType: "PRESENCE" },
      shoppingSetting: { campaignPriority: 2, merchantId: "123", feedLabel: "NL" },
    },
    campaignBudget: { amountMicros: "50000000", type: "STANDARD", explicitlyShared: true, period: "DAILY", hasRecommendedBudget: true, recommendedBudgetAmountMicros: "180000000" },
  });
  check("P1 biedstatus en primaire status met redenen", m.biedSysteemStatus === "LEARNING_BUDGET_CHANGE" && m.primaireStatus === "LIMITED" && m.primaireStatusRedenen?.join() === "BUDGET_CONSTRAINED,BIDDING_STRATEGY_LEARNING");
  check("P1 aanbevolen budget in valuta, gedeeld budget, periode", m.aanbevolenBudget === 180 && m.budgetGedeeld === true && m.budgetPeriode === "DAILY");
  check("P1 Shopping- en locatie-instellingen", m.shoppingPrioriteit === 2 && m.shoppingMerchantId === "123" && m.shoppingFeedLabel === "NL" && m.geoPositief === "PRESENCE_OR_INTEREST" && m.geoNegatief === "PRESENCE");
  const zonder = campagneMetadataUitRij({ campaign: { id: "2", name: "Search", advertisingChannelType: "SEARCH", biddingStrategyType: "MANUAL_CPC" }, campaignBudget: { amountMicros: "1", recommendedBudgetAmountMicros: "9000000" } });
  check("P1 een aanbevolen budget zonder has_recommended_budget telt niet; wat Google niet gaf, blijft null", zonder.aanbevolenBudget === null && zonder.biedSysteemStatus === null && zonder.shoppingPrioriteit === null && zonder.budgetGedeeld === null);
  const rij = campagneMetaRij(m, "k");
  check("P1 de rij voor ads_campaign_metadata heeft elke kolom van 135", CAMPAGNE_META_KOLOMMEN_135.every((k) => k in rij) && rij.primary_status_reasons === "BUDGET_CONSTRAINED,BIDDING_STRATEGY_LEARNING" && rij.budget_recommended === 180);
  const mig = readFileSync("scripts/migrations/135_google_sync_pakket1.sql", "utf8");
  check("P1 migratie 135 heeft elke kolom die de sync in ads_campaign_metadata schrijft", CAMPAGNE_META_KOLOMMEN_135.every((k) => new RegExp(`alter table ads_campaign_metadata add column if not exists ${k}\\s`).test(mig)),
    CAMPAGNE_META_KOLOMMEN_135.filter((k) => !new RegExp(`alter table ads_campaign_metadata add column if not exists ${k}\\s`).test(mig)).join());
}

// ── P2 ──────────────────────────────────────────────────────────────────────
console.log("P2 meetinstellingen");
{
  const i = accountInstellingenUitRij({ customer: { currencyCode: "EUR", conversionTrackingSetting: { conversionTrackingStatus: "CONVERSION_TRACKING_MANAGED_BY_SELF" }, callReportingSetting: { callReportingEnabled: true } } });
  check("P2 REST laat auto_tagging_enabled=false weg: dan uit, niet onbekend", i?.autoTagging === false && i.conversieMeting === "CONVERSION_TRACKING_MANAGED_BY_SELF" && i.gespreksrapportage === true && i.gespreksconversies === false);
  check("P2 een rij zonder enig instellingsveld (bv. een oude nep-rij): null, niet 'uit'", accountInstellingenUitRij({ customer: { currencyCode: "EUR" } }) === null);
  check("P2 meting via een MCC", accountInstellingenUitRij({ customer: { autoTaggingEnabled: true, conversionTrackingSetting: { conversionTrackingStatus: "CONVERSION_TRACKING_MANAGED_BY_ANOTHER_MANAGER", crossAccountConversionTrackingId: "999" } } })?.conversieMetingViaMcc === true);
}

// ── P3, P4 ──────────────────────────────────────────────────────────────────
console.log("P3/P4 conversieacties, advertenties, wijzigingen");
{
  const a = conversieactieUitRij({ conversionAction: { id: "1", name: "Aankoop", status: "ENABLED", type: "WEBPAGE", primaryForGoal: true }, metrics: { conversionLastReceivedRequestDateTime: "2026-12-09 10:00:00" } });
  check("P3 het laatste signaal", a.laatsteVerzoekOp === "2026-12-09 10:00:00");
  check("P3 zonder metrics: null", conversieactieUitRij({ conversionAction: { id: "1", name: "x" } }).laatsteVerzoekOp === null);
  const ad = mapAdMetaApiRow({ campaign: { name: "S" }, adGroup: { name: "A" }, adGroupAd: { status: "ENABLED", ad: { id: "5", type: "RESPONSIVE_SEARCH_AD", finalUrls: ["https://x"] },
    policySummary: { approvalStatus: "DISAPPROVED", reviewStatus: "REVIEWED" }, primaryStatus: "NOT_ELIGIBLE", primaryStatusReasons: ["AD_GROUP_AD_DISAPPROVED"], adStrength: "POOR" } });
  const db = ad ? adMetaToDbRow(ad, "k") : {};
  // review_status vervalt (review punt 9: geen lezer), ook uit migratie 135.
  check("P4 advertenties: beoordeling, primaire status, sterkte; geen review_status", db.approval_status === "DISAPPROVED" && !("review_status" in db) && db.primary_status === "NOT_ELIGIBLE" && db.primary_status_reasons === "AD_GROUP_AD_DISAPPROVED" && db.ad_strength === "POOR", JSON.stringify(db));
  check("P4 de lijst-id uit de resourcenaam", userListIdUitResource("customers/1/userLists/42") === "42" && userListIdUitResource("") === null);
}

// ── P5 ──────────────────────────────────────────────────────────────────────
console.log("P5 zoektermen");
{
  const r = (bron: string, status: string | null, kosten: number): SearchTermMonthlyRow => ({ date: "2026-11-01", campaignId: "1", campaignName: "S", adGroupId: "10", adGroupName: "A", searchTerm: "bank", matchType: "BROAD", impressions: 10, clicks: 1, cost: kosten, conversions: 0, conversionsValue: 0, termStatus: status, matchSource: bron });
  const uit = aggregateSearchTermsByMonth([r("AI_MAX_KEYWORDLESS", "EXCLUDED", 5), r("ADVERTISER_PROVIDED_KEYWORD", "EXCLUDED", 7)]);
  check("P5 het nieuwe segment splitst rijen: opgeteld, één rij, met de set van bronnen en de status", uit.length === 1 && uit[0].cost === 12 && uit[0].matchSource === "ADVERTISER_PROVIDED_KEYWORD,AI_MAX_KEYWORDLESS" && uit[0].termStatus === "EXCLUDED", JSON.stringify(uit));
}

// ── P6 ──────────────────────────────────────────────────────────────────────
console.log("P6 standen");
{
  const z = zoekwoordStandUitRij({ campaign: { id: "1", name: "S", status: "ENABLED" }, adGroup: { id: "10", name: "A", status: "ENABLED" },
    adGroupCriterion: { criterionId: "100", keyword: { text: "bank", matchType: "PHRASE" }, status: "ENABLED", systemServingStatus: "RARELY_SERVED", approvalStatus: "APPROVED", qualityInfo: { qualityScore: 3, creativeQualityScore: "BELOW_AVERAGE" }, positionEstimates: { firstPageCpcMicros: "1500000" } } });
  // De biedvelden (first_page_cpc, effective_cpc_bid) vervallen (review punt 9: geen lezer, niet in de privacytekst).
  check("P6 zoekwoord: zelden getoond, QS en onderdelen; geen biedvelden", z?.bediening === "RARELY_SERVED" && z.kwaliteitsscore === 3 && z.advertentierelevantie === "BELOW_AVERAGE" && !("eerstePaginaBod" in z) && !("effectiefBod" in z));
  const l = doelgroeplijstUitRij({ userList: { id: "42", name: "Winkelwagen", type: "REMARKETING", sizeForSearch: "40", sizeForDisplay: "60", membershipStatus: "OPEN", eligibleForSearch: true } });
  check("P6 doelgroeplijst: soort, groottes als getal, lidmaatschap", l?.grootteSearch === 40 && l.grootteDisplay === 60 && l.lidmaatschap === "OPEN" && l.geschiktSearch === true);
  const p = productStandUitRij({ shoppingProduct: { itemId: "Online:SKU-1", title: "Bank", brand: "Rho", priceMicros: "499000000", currencyCode: "eur", status: "NOT_ELIGIBLE",
    issues: [{ errorCode: "missing_gtin", adsSeverity: "WARNING" }, { errorCode: "image_too_small", adsSeverity: "ERROR" }], customAttribute0: "top", productTypeLevel1: "Banken" }, metrics: { impressions: "0" } });
  check("P6 catalogus: id genormaliseerd, prijs, status, issues met de zwaarste ernst (ads_severity), label", p?.itemId === "sku-1" && p.prijs === 499 && p.valuta === "EUR" && p.status === "NOT_ELIGIBLE" && p.issues.join() === "missing_gtin,image_too_small" && p.zwaarsteIssue === "ERROR" && p.customLabels[0] === "top");
  const dubbel = eenRijPerProduct([p!, { ...p!, vertoningen: 5, issues: ["x"] }]);
  check("P6 dezelfde id twee keer (twee feedlabels): één rij, cijfers opgeteld", dubbel.length === 1 && dubbel[0].vertoningen === 5 && dubbel[0].issues.includes("x"));
  check("P6 de prijs alleen in de valuta van het account", prijzenUitProducten([p!], "EUR").get("sku-1") === 499 && prijzenUitProducten([p!], "USD").size === 0 && prijzenUitProducten([p!], null).size === 0);
  const t = pmaxZoektermUitRij({ campaign: { id: "9", name: "PMax" }, campaignSearchTermView: { searchTerm: "merk bank" }, segments: { month: "2026-11-01" }, metrics: { impressions: "10", clicks: "2", costMicros: "3500000", conversions: 1, conversionsValue: 100 } });
  check("P6 PMax-zoekterm met kosten", t?.kosten === 3.5 && t.zoekterm === "merk bank" && t.maand === "2026-11-01");
  check("P6 vensters: PMax de vorige en de lopende maand, de catalogus dertig dagen", pmaxVenster("2026-12-10").van === "2026-11-01" && productVenster("2026-12-10").van === "2026-11-11");
  check("P6 catalogus alleen bij Shopping of PMax", heeftProductcampagne(["SEARCH", "PERFORMANCE_MAX"]) && !heeftProductcampagne(["SEARCH", "DISPLAY"]));
}

// ── P7: de vragen ───────────────────────────────────────────────────────────
console.log("P7 de vragen");
const api = readFileSync("lib/api/google-ads.ts", "utf8");
{
  const vraag = (fn: string) => new RegExp(`export async function ${fn}\\([\\s\\S]*?\`([\\s\\S]*?)\``).exec(api)?.[1] ?? "";
  const selectVan = (q: string) => q.slice(0, q.indexOf("FROM"));
  const inv = vraag("getZoekwoordInventaris"), lijst = vraag("getDoelgroeplijsten"), cat = vraag("getShoppingProducten"), pmax = vraag("getPmaxZoektermenByMonth");
  check("P7 zoekwoordinventaris zonder segment (anders vallen zoekwoorden zonder vertoningen weg)", /FROM ad_group_criterion/.test(inv) && !/segments\./.test(inv) && /ad_group_criterion\.type = 'KEYWORD'/.test(inv) && /negative = FALSE/.test(inv));
  check("P7 doelgroeplijsten: alleen user_list, geen leden", /FROM user_list/.test(lijst) && !/segments\./.test(lijst));
  check("P7 catalogus: geen datumsegment in de SELECT (UNSUPPORTED_DATE_SEGMENTATION), de datum in de WHERE", /FROM shopping_product/.test(cat) && !/segments\./.test(selectVan(cat)) && /WHERE segments\.date BETWEEN/.test(cat) && /shopping_product\.issues/.test(cat));
  check("P7 PMax-zoektermen: kosten, alleen PMax, geen zoekwoordsegment", /FROM campaign_search_term_view/.test(pmax) && /metrics\.cost_micros/.test(pmax) && /'PERFORMANCE_MAX'/.test(pmax) && !/segments\.keyword/.test(pmax));
  check("P7 de campagnevraag: biedstatus, primaire status, aanbevolen budget", /campaign\.bidding_strategy_system_status/.test(api) && /campaign\.primary_status_reasons/.test(api) && /campaign_budget\.recommended_budget_amount_micros/.test(api) && /campaign_budget\.has_recommended_budget/.test(api));
  check("P7 de meetinstellingen in de maandvraag FROM customer (0 operaties)", /const ACCOUNT_INSTELLING_VELDEN = `customer\.auto_tagging_enabled,[\s\S]*conversion_tracking_status[\s\S]*call_reporting_enabled/.test(api)
    && /customer\.currency_code,\s*(customer\.time_zone,\s*)?\$\{ACCOUNT_INSTELLING_VELDEN\}\s*segments\.month/.test(api)); // time_zone: taak 33, ook 0 operaties
  check("P7 het laatste signaal in de lijst van conversieacties, client_type in change_event, beoordeling in ad_group_ad en asset_group_asset",
    /metrics\.conversion_last_received_request_date_time\s*FROM conversion_action/.test(api) && /change_event\.client_type/.test(api)
    && /ad_group_ad\.policy_summary\.approval_status/.test(api) && /asset_group_asset\.policy_summary\.approval_status/.test(api) && /ad_group_criterion\.user_list\.user_list/.test(api)
    && /search_term_view\.status,\s*segments\.search_term_match_type,\s*segments\.search_term_match_source/.test(api));
  check("P7 geen enhanced_conversions_for_leads_enabled (verdwijnt in v26)", !/enhanced_conversions_for_leads_enabled/.test(api));
  // Review punt 9: velden zonder lezer staan niet meer in de vragen (en niet in migratie 135).
  const mig135 = readFileSync("scripts/migrations/135_google_sync_pakket1.sql", "utf8");
  const geschrapt = ["policy_summary.review_status", "conversion_last_conversion_date", "first_page_cpc_micros", "effective_cpc_bid_micros", "size_range_for_search", "closing_reason"];
  check("P7 geen velden zonder lezer in de vragen", geschrapt.every((v) => !api.includes(v)), geschrapt.filter((v) => api.includes(v)).join());
  check("P7 en geen kolommen ervoor in migratie 135", ["review_status", "last_conversion_date", "first_page_cpc", "effective_cpc_bid", "size_range_for_search", "closing_reason"].every((k) => !new RegExp(`\\b${k}\\b\\s+(text|date|numeric)`).test(mig135)));
  // P14 (review punt 4): verwijderde koppelingen en assetgroepen tellen niet, en de status van de assetgroep gaat mee.
  const assets = vraag("getPmaxAssetPerformanceByMonth");
  check("P14 PMax-assets: geen REMOVED koppeling of assetgroep, wel asset_group.status (0 operaties)", /asset_group_asset\.status != 'REMOVED'/.test(assets) && /asset_group\.status != 'REMOVED'/.test(assets) && /asset_group\.status,/.test(selectVan(assets)), assets);
  check("P14 migratie 135 heeft asset_group_status, en de sync schrijft hem", /alter table ads_pmax_asset_performance add column if not exists asset_group_status text/.test(mig135) && PMAX_ASSET_KOLOMMEN_135.includes("asset_group_status"));
  check("P7 elke nieuwe vraag noemt zijn v23-referentie", ["fields/v23/ad_group_criterion", "fields/v23/user_list", "fields/v23/shopping_product", "fields/v23/campaign_search_term_view", "fields/v23/customer", "fields/v23/conversion_action", "fields/v23/ad_group_ad"].every((u) => api.includes(u)));
}

// ── P8, P9: syncClient ──────────────────────────────────────────────────────
const TOKEN = "https://oauth2.googleapis.com/token";
function gaql(v: NepVerzoek): string {
  try { return String((JSON.parse(v.body) as { query?: string }).query ?? "").replace(/\s+/g, " "); } catch { return ""; }
}
const isStroom = (v: NepVerzoek) => v.url.includes("googleAds:searchStream");
const isInventaris = (q: string) => /FROM ad_group_criterion\b/.test(q) && /negative = FALSE/.test(q);
const isLijsten = (q: string) => /FROM user_list\b/.test(q);
const isCatalogus = (q: string) => /FROM shopping_product\b/.test(q);
const isPmaxTermen = (q: string) => /FROM campaign_search_term_view\b/.test(q);

function regels(): NepRegel[] {
  const stroom = (naam: string, past: (q: string) => boolean, results: unknown[]): NepRegel => ({ naam, past: (v) => isStroom(v) && past(gaql(v)), antwoord: { json: [{ results }] } });
  return [
    { naam: "token", past: (v) => v.url === TOKEN, antwoord: { json: { access_token: "at", expires_in: 3600, token_type: "Bearer" } } },
    stroom("metadata", (q) => /FROM campaign\b/.test(q) && /campaign\.accessible_bidding_strategy/.test(q), [
      { campaign: { id: "1", name: "Search", advertisingChannelType: "SEARCH", biddingStrategyType: "MANUAL_CPC", servingStatus: "SERVING", biddingStrategySystemStatus: "ENABLED" }, campaignBudget: { amountMicros: "50000000", type: "STANDARD" } },
      { campaign: { id: "9", name: "PMax", advertisingChannelType: "PERFORMANCE_MAX", biddingStrategyType: "MAXIMIZE_CONVERSION_VALUE", servingStatus: "SERVING", biddingStrategySystemStatus: "LEARNING_NEW" }, campaignBudget: { amountMicros: "90000000", type: "STANDARD", hasRecommendedBudget: true, recommendedBudgetAmountMicros: "120000000" } },
    ]),
    stroom("accountmaanden", (q) => /FROM customer\b/.test(q) && /segments\.month/.test(q) && !/segments\.conversion_action|segments\.device/.test(q), [
      { customer: { currencyCode: "EUR", autoTaggingEnabled: true, conversionTrackingSetting: { conversionTrackingStatus: "CONVERSION_TRACKING_MANAGED_BY_SELF" } }, segments: { month: "2026-11-01" }, metrics: { impressions: 1000, clicks: 50, costMicros: "100000000", conversions: 2, conversionsValue: 200 } },
    ]),
    stroom("producten", (q) => /FROM shopping_performance_view/.test(q) && /segments\.product_title/.test(q), [
      { campaign: { id: "9", name: "PMax", status: "ENABLED", advertisingChannelType: "PERFORMANCE_MAX" }, segments: { month: "2026-11-01", productTitle: "Bank", productItemId: "sku-1" }, metrics: { impressions: "100", clicks: "5", costMicros: "30000000", conversions: 1, conversionsValue: 300 } },
    ]),
    stroom("inventaris", isInventaris, [
      { campaign: { id: "1", name: "Search", status: "ENABLED" }, adGroup: { id: "10", name: "A", status: "ENABLED" }, adGroupCriterion: { criterionId: "100", keyword: { text: "bank", matchType: "EXACT" }, status: "ENABLED", systemServingStatus: "RARELY_SERVED", qualityInfo: { qualityScore: 4 } } },
    ]),
    stroom("lijsten", isLijsten, [{ userList: { id: "42", name: "Winkelwagen", type: "REMARKETING", sizeForSearch: "40", sizeForDisplay: "60", membershipStatus: "OPEN" } }]),
    stroom("catalogus", isCatalogus, [{ shoppingProduct: { itemId: "SKU-1", priceMicros: "499000000", currencyCode: "EUR", status: "ELIGIBLE", customAttribute0: "top" }, metrics: { impressions: "100" } }]),
    stroom("pmax-termen", isPmaxTermen, [{ campaign: { id: "9", name: "PMax" }, campaignSearchTermView: { searchTerm: "merk bank" }, segments: { month: "2026-11-01" }, metrics: { impressions: "10", clicks: "2", costMicros: "3500000", conversions: 1, conversionsValue: 100 } }]),
    stroom("rest", () => true, []),
  ];
}

async function draai(sb: FakeSupabase, refreshToken: string) {
  sb.faalOp("google_dag_stand", "Could not find the table 'public.google_dag_stand' in the schema cache");
  return syncClient({
    supabase: sb as never,
    credentials: { clientId: "a", clientSecret: "b", refreshToken, developerToken: "d" },
    clientId: "gads-1", customerId: "1112223334", syncType: "manual", startDate: "2025-11-01", endDate: "2026-12-10",
  });
}

async function keten(): Promise<void> {
  wisKanaalEnv();
  const nep = installeerNepFetch([]);

  console.log("P8 met de tabellen (migratie 135)");
  nep.zet(regels());
  const met = new FakeSupabase({ upsertOpSleutel: true });
  const r1 = await draai(met, "rt-pakket1-met");
  await nep.wachtTotStil();
  const vragen = nep.verzoeken.filter(isStroom).map(gaql);
  const ds = (n: string) => r1.datasetResults.find((d) => d.name === n);
  check("P8 geen verzoek zonder regel", nep.onbekend.length === 0, nep.onbekend.map(gaql).join(" | "));
  check("P8 elk van de vier nieuwe vragen precies één keer", [isInventaris, isLijsten, isCatalogus, isPmaxTermen].every((f) => vragen.filter(f).length === 1), JSON.stringify([isInventaris, isLijsten, isCatalogus, isPmaxTermen].map((f) => vragen.filter(f).length)));
  check("P8 de vier standen en de meetinstellingen geschreven, geslaagd",
    ["ads_keyword_inventaris", "ads_user_lists", "ads_shopping_products", "ads_pmax_search_terms_monthly", "ads_account_instellingen"].every((n) => ds(n)?.success === true && (ds(n)?.rows ?? 0) > 0),
    JSON.stringify(r1.datasetResults.filter((d) => /inventaris|user_lists|shopping_products|pmax_search_terms|instellingen/.test(d.name))));
  check("P8 meetinstellingen: auto-tagging aan", met.tables.ads_account_instellingen?.[0]?.auto_tagging_enabled === true);
  check("P8 metadata: biedstatus en aanbevolen budget", met.tables.ads_campaign_metadata?.find((r) => r.campaign_id === "9")?.bidding_strategy_system_status === "LEARNING_NEW"
    && met.tables.ads_campaign_metadata?.find((r) => r.campaign_id === "9")?.budget_recommended === 120);
  check("P8 de prijs uit de catalogus in mc_price (geen aparte prijsvraag meer)", met.tables.google_ads_product_performance?.some((r) => r.product_item_id === "sku-1" && r.mc_price === 499) === true && vragen.filter(isCatalogus).length === 1,
    JSON.stringify(met.tables.google_ads_product_performance));
  check("P8 de PMax-zoekterm met kosten", met.tables.ads_pmax_search_terms_monthly?.[0]?.cost === 3.5);
  check("P8 de wekelijkse laag noteert de nieuwe eenheden (ook de PMax-zoektermen)", ["ads_keyword_inventaris", "ads_user_lists", "ads_shopping_products", "ads_pmax_search_terms_monthly"].every((n) => ds(n)?.laag?.soort === "wekelijks"));
  check("P8 Auto-Apply: één vraag, één rij geschreven (ook zonder abonnementen)", vragen.filter((q) => /FROM recommendation_subscription/.test(q)).length === 1 && ds("ads_auto_apply_abonnementen")?.success === true && (met.tables.ads_auto_apply_abonnementen ?? []).length === 1,
    JSON.stringify(met.tables.ads_auto_apply_abonnementen));
  check("P8 geen mislukte dataset", r1.datasetResults.filter((d) => !d.success).length === 0, JSON.stringify(r1.datasetResults.filter((d) => !d.success)));

  console.log("P9 zonder de tabellen (migratie 135 niet gedraaid)");
  nep.zet(regels());
  const zonder = new FakeSupabase({ upsertOpSleutel: true });
  for (const t of PAKKET1_TABELLEN) zonder.faalOp(t, `Could not find the table 'public.${t}' in the schema cache`);
  const r2 = await draai(zonder, "rt-pakket1-zonder");
  await nep.wachtTotStil();
  const vragen2 = nep.verzoeken.filter(isStroom).map(gaql);
  check("P9 geen inventaris, lijsten of PMax-zoektermen gevraagd (0 operaties)", [isInventaris, isLijsten, isPmaxTermen].every((f) => vragen2.filter(f).length === 0));
  check("P9 de catalogus alleen als prijsvraag, zoals vóór pakket 1 (er zijn productrijen zonder prijs)", vragen2.filter(isCatalogus).length === 1
    && zonder.tables.google_ads_product_performance?.some((r) => r.product_item_id === "sku-1" && r.mc_price === 499) === true);
  check("P9 geen mislukte dataset en geen dataset van een ontbrekende tabel", r2.datasetResults.filter((d) => !d.success).length === 0
    && !r2.datasetResults.some((d) => PAKKET1_TABELLEN.includes(d.name)), JSON.stringify(r2.datasetResults.filter((d) => !d.success || PAKKET1_TABELLEN.includes(d.name))));
  check("P9 geen Auto-Apply gevraagd zonder migratie 141", vragen2.filter((q) => /FROM recommendation_subscription/.test(q)).length === 0);
  check("P9 precies vier verzoeken minder dan met de tabellen (inventaris, lijsten, PMax-zoektermen, Auto-Apply; de catalogus blijft als prijsvraag)", vragen.length - vragen2.length === 4, `${vragen.length} / ${vragen2.length}`);

  // ── P11 (review punt 10): de tabellen van 135 wel, de KOLOMMEN van 135 in de zeven bestaande tabellen niet ──
  console.log("P11 zonder de kolommen van 135 (PGRST204 per tabel)");
  nep.zet([...extraRegels(), ...regels()]);
  const zonderKol = new FakeSupabase({ upsertOpSleutel: true });
  const KOLOMMEN_135: Record<string, readonly string[]> = {
    ads_campaign_metadata: CAMPAGNE_META_KOLOMMEN_135, ads_conversion_actions: ACTIE_KOLOMMEN_135, ads_change_history: ["client_type"],
    google_ads_ad_meta: AD_META_KOLOMMEN_135, ads_pmax_asset_performance: PMAX_ASSET_KOLOMMEN_135,
    ads_audience_performance_monthly: ["user_list_id"], ads_search_terms_monthly: ["term_status", "match_source"],
  };
  for (const [t, k] of Object.entries(KOLOMMEN_135)) zonderKol.ontbrekendeKolommen(t, k);
  // Review punt 2: een advertentie die bij de vorige ophaal er nog was en nu verwijderd is (de vraag sluit REMOVED uit).
  zonderKol.seed("google_ads_ad_meta", [{ client_id: "gads-1", ad_id: "verwijderd", status: "ENABLED", updated_at: "2026-11-01T08:00:00Z" }]);
  const r3 = await draai(zonderKol, "rt-pakket1-zonder-kolommen");
  await nep.wachtTotStil();
  const ds3 = (n: string) => r3.datasetResults.find((d) => d.name === n);
  check("P11 geen mislukte dataset", r3.datasetResults.filter((d) => !d.success).length === 0, JSON.stringify(r3.datasetResults.filter((d) => !d.success)));
  const metRijen = Object.keys(KOLOMMEN_135).filter((t) => (zonderKol.tables[t] ?? []).length > 0);
  check("P11 elk van de zeven tabellen kreeg rijen (anders bewijst de toets niets)", metRijen.length === 7, `${metRijen.join()} | ${JSON.stringify(Object.keys(KOLOMMEN_135).map((t) => [t, ds3(t)?.rows ?? null]))}`);
  check("P12 de orchestrator vervangt google_ads_ad_meta: de verwijderde advertentie is weg", (zonderKol.tables.google_ads_ad_meta ?? []).map((r) => r.ad_id).join() === "5", JSON.stringify(zonderKol.tables.google_ads_ad_meta));
  check("P11 en zonder de kolommen van 135", Object.entries(KOLOMMEN_135).every(([t, k]) => (zonderKol.tables[t] ?? []).every((r) => k.every((x) => !(x in r)))));
}

/** Antwoorden voor de vragen die de zeven bestaande tabellen van 135 vullen (P11). */
function extraRegels(): NepRegel[] {
  const stroom = (naam: string, past: (q: string) => boolean, results: unknown[]): NepRegel => ({ naam, past: (v) => isStroom(v) && past(gaql(v)), antwoord: { json: [{ results }] } });
  const gisteren = new Date(Date.now() - 86_400_000).toISOString().slice(0, 10);
  return [
    stroom("wijzigingen", (q) => /FROM change_event\b/.test(q), [{ changeEvent: { changeDateTime: `${gisteren} 10:00:00.000000`, changeResourceType: "CAMPAIGN", changeResourceName: "customers/1/campaigns/1", resourceChangeOperation: "UPDATE", userEmail: "x@bureau.example", clientType: "GOOGLE_ADS_WEB_CLIENT" }, campaign: { name: "Search" } }]),
    stroom("conversieacties", (q) => /FROM conversion_action\b/.test(q), [{ conversionAction: { id: "7", name: "Aankoop", status: "ENABLED", type: "WEBPAGE", category: "PURCHASE", primaryForGoal: true, includeInConversionsMetric: true }, metrics: { conversionLastReceivedRequestDateTime: "2026-12-09 10:00:00" } }]),
    stroom("advertenties", (q) => /FROM ad_group_ad\b/.test(q) && /policy_summary\.approval_status/.test(q), [{ campaign: { name: "Search" }, adGroup: { name: "A" }, adGroupAd: { status: "ENABLED", ad: { id: "5", type: "RESPONSIVE_SEARCH_AD", finalUrls: ["https://x.example"] }, policySummary: { approvalStatus: "APPROVED" }, primaryStatus: "ELIGIBLE", adStrength: "GOOD" } }]),
    stroom("pmax-assets", (q) => /FROM asset_group_asset\b/.test(q), [{ campaign: { id: "9", name: "PMax" }, assetGroup: { id: "90", name: "AG", status: "ENABLED" }, assetGroupAsset: { fieldType: "HEADLINE", primaryStatus: "ELIGIBLE", policySummary: { approvalStatus: "APPROVED" } }, asset: { id: "900", type: "TEXT", textAsset: { text: "Banken" } }, metrics: { impressions: "10" } }]),
    stroom("doelgroepen", (q) => /FROM ad_group_audience_view\b/.test(q), [{ campaign: { id: "1", name: "Search" }, adGroup: { id: "10", name: "A" }, adGroupCriterion: { criterionId: "77", displayName: "Winkelwagen", type: "USER_LIST", userList: { userList: "customers/1/userLists/42" } }, segments: { month: "2026-11-01" }, metrics: { impressions: "100", clicks: "3", costMicros: "2000000" } }]),
    stroom("zoektermen", (q) => /FROM search_term_view\b/.test(q) && /search_term_match_source/.test(q), [{ campaign: { id: "1", name: "Search" }, adGroup: { id: "10", name: "A" }, searchTermView: { searchTerm: "bank kopen", status: "NONE" }, segments: { month: "2026-11-01", searchTermMatchType: "EXACT", searchTermMatchSource: "ADVERTISER_PROVIDED_KEYWORD" }, metrics: { impressions: "50", clicks: "4", costMicros: "3000000" } }]),
  ];
}

// ── P10: de terugval in twee stappen ────────────────────────────────────────
async function terugval(): Promise<void> {
  console.log("P10 terugval 134/135");
  const geschreven: Array<Record<string, unknown>[]> = [];
  // Een database met 134 maar zonder 135: elke rij met een kolom van 135 faalt (PGRST204), die van 134 niet.
  const schrijf = async (rijen: Record<string, unknown>[]) => {
    if (rijen.some((r) => CAMPAGNE_META_KOLOMMEN_135.some((k) => k in r))) throw Object.assign(new Error("Could not find the 'primary_status' column of 'ads_campaign_metadata' in the schema cache"), { code: "PGRST204" });
    geschreven.push(rijen);
    return rijen.length;
  };
  const rij = { client_id: "k", campaign_id: "1", bidding_target_bron: "campagne", primary_status: "LIMITED", budget_recommended: 10 };
  const n = await schrijfMetTerugval("ads_campaign_metadata", "test", [rij], schrijf,
    [(r) => zonderKolommen(r, CAMPAGNE_META_KOLOMMEN_135), (r) => zonderKolommen(r, [...CAMPAGNE_META_KOLOMMEN_135, "bidding_target_bron"])]);
  check("P10 134 wel, 135 niet: de velden van 134 blijven (bidding_target_bron)", n === 1 && geschreven.length === 1 && geschreven[0][0].bidding_target_bron === "campagne" && !("primary_status" in geschreven[0][0]), JSON.stringify(geschreven));
  // Zonder 134 en 135: ook de tweede vorm faalt op een kolom, dan de derde.
  const geschreven2: Array<Record<string, unknown>[]> = [];
  const schrijf2 = async (rijen: Record<string, unknown>[]) => {
    if (rijen.some((r) => "bidding_target_bron" in r || CAMPAGNE_META_KOLOMMEN_135.some((k) => k in r))) throw Object.assign(new Error("column does not exist"), { code: "42703" });
    geschreven2.push(rijen);
    return rijen.length;
  };
  await schrijfMetTerugval("ads_campaign_metadata", "test", [rij], schrijf2,
    [(r) => zonderKolommen(r, CAMPAGNE_META_KOLOMMEN_135), (r) => zonderKolommen(r, [...CAMPAGNE_META_KOLOMMEN_135, "bidding_target_bron"])]);
  check("P10 zonder 134 en 135: de oude vorm", geschreven2.length === 1 && !("bidding_target_bron" in geschreven2[0][0]));
  let gegooid = false;
  try { await schrijfMetTerugval("x", "t", [rij], async () => { throw new Error("duplicate key value"); }, [(r) => r]); } catch { gegooid = true; }
  check("P10 een andere fout gaat door (geen stille terugval)", gegooid);
}

// ── P12: vervangen, ook leeg (review punten 2 en 7) ─────────────────────────
async function ookLeeg(): Promise<void> {
  console.log("P12 een stand vervangt ook leeg");
  const sb = new FakeSupabase();
  sb.seed("google_ads_ad_meta", [{ client_id: "k", ad_id: "oud", status: "ENABLED", approval_status: "DISAPPROVED" }, { client_id: "ander", ad_id: "x" }]);
  await vervangOokLeeg(sb as never, "google_ads_ad_meta", [{ client_id: "k", ad_id: "nieuw", status: "ENABLED", approval_status: "APPROVED" }], "k");
  check("P12 een verwijderde advertentie (niet meer in het antwoord) verdwijnt; een andere klant blijft", sb.tables.google_ads_ad_meta.map((r) => r.ad_id).sort().join() === "nieuw,x");
  await vervangOokLeeg(sb as never, "google_ads_ad_meta", [], "k");
  check("P12 een leeg antwoord wist de stand van de klant (replaceBatch liet hem staan)", sb.tables.google_ads_ad_meta.map((r) => r.ad_id).join() === "x");
  sb.seed("ads_pmax_search_terms_monthly", [
    { client_id: "k", month: "2026-10-01", search_term: "oud" }, { client_id: "k", month: "2026-11-01", search_term: "vorige" }, { client_id: "k", month: "2026-12-01", search_term: "lopend" },
  ]);
  await vervangVensterOokLeeg(sb as never, "ads_pmax_search_terms_monthly", [], "k", "2026-11-01", "2026-12-10");
  check("P12 PMax-zoektermen: een leeg antwoord wist het venster, niet de maanden ervoor", sb.tables.ads_pmax_search_terms_monthly.map((r) => r.search_term).join() === "oud");
  // syncPakket1: een leeg antwoord voor de lijsten is een geslaagde, lege stand die WEL geschreven wordt.
  const geschreven: Array<[string, number]> = [];
  const deps: Pakket1Deps = {
    clientId: "k", nu: "2026-12-10T08:15:00Z", eind: "2026-12-10", tabellen: new Set(PAKKET1_TABELLEN), haalt: () => true, actieveTypen: ["SEARCH"],
    instellingen: null, producten: { rijen: [], fout: null, venster: productVenster("2026-12-10") },
    google: { inventaris: async () => [], lijsten: async () => [], pmaxTermen: async () => [], autoApply: async () => [] },
    schrijf: { vervang: async (t, r) => { geschreven.push([t, r.length]); return r.length; }, vervangVenster: async (t, r) => { geschreven.push([t, r.length]); return r.length; }, bewaarInstellingen: async () => 1, bewaarAutoApply: async (r) => { geschreven.push(["ads_auto_apply_abonnementen", (r.abonnementen as unknown[]).length]); return 1; } },
  };
  const uit = await syncPakket1(deps);
  check("P12 syncPakket1: lege inventaris, lijsten en catalogus worden vervangen (0 rijen, geslaagd)", ["ads_keyword_inventaris", "ads_user_lists", "ads_shopping_products"].every((t) => geschreven.some(([n, k]) => n === t && k === 0) && uit.find((d) => d.name === t)?.success === true), JSON.stringify(geschreven));
  // Een fout van Google wist niets: de vraag gooit, de dataset faalt, er wordt niet geschreven.
  const geschreven2: string[] = [];
  const uit2 = await syncPakket1({ ...deps, google: { ...deps.google, lijsten: async () => { throw new Error("HTTP 500"); } }, schrijf: { ...deps.schrijf, vervang: async (t, r) => { geschreven2.push(t); return r.length; } } });
  check("P12 een fout van Google wist de stand niet", !geschreven2.includes("ads_user_lists") && uit2.find((d) => d.name === "ads_user_lists")?.success === false);
  // Auto-Apply (migratie 141): zonder abonnementen toch een rij (gemeten en niets aan); een fout schrijft niets.
  check("P12 Auto-Apply: geen abonnementen is een geschreven, lege stand", geschreven.some(([n, k]) => n === "ads_auto_apply_abonnementen" && k === 0) && uit.find((d) => d.name === "ads_auto_apply_abonnementen")?.success === true, JSON.stringify(geschreven));
  let aaGeschreven = false;
  const uit3 = await syncPakket1({ ...deps, google: { ...deps.google, autoApply: async () => { throw new Error("HTTP 500"); } }, schrijf: { ...deps.schrijf, bewaarAutoApply: async () => { aaGeschreven = true; return 1; } } });
  check("P12 Auto-Apply: een fout van Google schrijft niets en faalt eerlijk", !aaGeschreven && uit3.find((d) => d.name === "ads_auto_apply_abonnementen")?.success === false);
  let aaGevraagd = false;
  await syncPakket1({ ...deps, tabellen: new Set(PAKKET1_TABELLEN.filter((t) => t !== "ads_auto_apply_abonnementen")), google: { ...deps.google, autoApply: async () => { aaGevraagd = true; return []; } } });
  check("P12 Auto-Apply zonder migratie 141: Google wordt niets gevraagd", !aaGevraagd);
  let aaNietDezeWeek = false;
  await syncPakket1({ ...deps, haalt: (e) => e !== "ads_auto_apply_abonnementen", google: { ...deps.google, autoApply: async () => { aaNietDezeWeek = true; return []; } } });
  check("P12 Auto-Apply: niet op een nacht die de wekelijkse laag overslaat", !aaNietDezeWeek);
}

// ── P13: de PMax-zoektermen in de wekelijkse laag (review punt 8) ───────────
function pmaxLaag(): void {
  console.log("P13 PMax-zoektermen wekelijks en aan het begin van de maand");
  const e = "ads_pmax_search_terms_monthly";
  // Een account waarvan de weekdag NIET de 10e of de 2e december is (dagIndex): zoek er een.
  const nu10 = new Date("2026-12-10T08:15:00Z"), nu2 = new Date("2026-12-02T08:15:00Z");
  const dagIdx = (d: Date) => Math.floor(d.getTime() / 86_400_000) % 7;
  let klant = "k0";
  for (let i = 0; i < 50; i++) {
    const c = `k${i}`;
    const h = (() => { let x = 0x811c9dc5; for (let j = 0; j < c.length; j++) { x ^= c.charCodeAt(j); x = Math.imul(x, 0x01000193) >>> 0; } return x % 7; })();
    if (h !== dagIdx(nu10) && h !== dagIdx(nu2)) { klant = c; break; }
  }
  const stand = (op: string): LaagStand => new Map([[e, { volledigOp: op, laatsteMislukt: false }]]);
  const midden = planVooraf({ clientId: klant, nu: nu10, volledig: false, stand: stand("2026-12-09T08:20:00Z") }).plan[e];
  check("P13 midden in de maand, niet de weekdag: niet opgehaald (was elke nacht)", midden.ophalen === false, JSON.stringify(midden));
  const begin = planVooraf({ clientId: klant, nu: nu2, volledig: false, stand: stand("2026-12-01T08:20:00Z") }).plan[e];
  check(`P13 in de eerste ${MAANDBEGIN_DAGEN} dagen van de maand: elke nacht (de vorige maand compleet)`, begin.ophalen === true && begin.reden === "maandbegin", JSON.stringify(begin));
  const andere = planVooraf({ clientId: klant, nu: nu2, volledig: false, stand: new Map([["ads_user_lists", { volledigOp: "2026-12-01T08:20:00Z", laatsteMislukt: false }]]) }).plan.ads_user_lists;
  check("P13 een andere wekelijkse eenheid niet aan het begin van de maand", andere.ophalen === false, JSON.stringify(andere));
}

(async () => {
  await keten();
  await terugval();
  await ookLeeg();
  pmaxLaag();
  const { passed, failed } = uitslag();
  console.log(`\nsync pakket 1: ${passed} geslaagd, ${failed} gefaald`);
  process.exit(failed > 0 ? 1 : 0);
})();
