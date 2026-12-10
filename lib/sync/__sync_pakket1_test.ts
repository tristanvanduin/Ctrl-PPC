// Test: pakket 1 van het sync-advies (stap 3, 10 december 2026; lib/sync/pakket1.ts, migratie 135 NIET GEDRAAID). Geen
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
//
// Elke regel faalt met het onderdeel teruggezet (nagegaan per punt: het veld uit de vraag of de mapper, de nieuwe
// vragen uit de orchestrator, de beperkte modus weg, schrijfMetTerugval met één vorm).

import { FakeSupabase } from "../decision/__fake_supabase";
import { installeerNepFetch, maakCheck, wisKanaalEnv, type NepRegel, type NepVerzoek } from "./__nep_api";
import { syncClient, campagneMetaRij, CAMPAGNE_META_KOLOMMEN_135 } from "./orchestrator";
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
  const a = conversieactieUitRij({ conversionAction: { id: "1", name: "Aankoop", status: "ENABLED", type: "WEBPAGE", primaryForGoal: true }, metrics: { conversionLastReceivedRequestDateTime: "2026-12-09 10:00:00", conversionLastConversionDate: "2026-12-08" } });
  check("P3 het laatste signaal en de laatste conversie", a.laatsteVerzoekOp === "2026-12-09 10:00:00" && a.laatsteConversieDatum === "2026-12-08");
  check("P3 zonder metrics: null", conversieactieUitRij({ conversionAction: { id: "1", name: "x" } }).laatsteVerzoekOp === null);
  const ad = mapAdMetaApiRow({ campaign: { name: "S" }, adGroup: { name: "A" }, adGroupAd: { status: "ENABLED", ad: { id: "5", type: "RESPONSIVE_SEARCH_AD", finalUrls: ["https://x"] },
    policySummary: { approvalStatus: "DISAPPROVED", reviewStatus: "REVIEWED" }, primaryStatus: "NOT_ELIGIBLE", primaryStatusReasons: ["AD_GROUP_AD_DISAPPROVED"], adStrength: "POOR" } });
  const db = ad ? adMetaToDbRow(ad, "k") : {};
  check("P4 advertenties: beoordeling, primaire status, sterkte", db.approval_status === "DISAPPROVED" && db.review_status === "REVIEWED" && db.primary_status === "NOT_ELIGIBLE" && db.primary_status_reasons === "AD_GROUP_AD_DISAPPROVED" && db.ad_strength === "POOR", JSON.stringify(db));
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
  check("P6 zoekwoord: zelden getoond, QS en onderdelen, bod eerste pagina", z?.bediening === "RARELY_SERVED" && z.kwaliteitsscore === 3 && z.advertentierelevantie === "BELOW_AVERAGE" && z.eerstePaginaBod === 1.5);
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
    && /customer\.currency_code,\s*\$\{ACCOUNT_INSTELLING_VELDEN\}\s*segments\.month/.test(api));
  check("P7 het laatste signaal in de lijst van conversieacties, client_type in change_event, beoordeling in ad_group_ad en asset_group_asset",
    /metrics\.conversion_last_received_request_date_time,\s*metrics\.conversion_last_conversion_date\s*FROM conversion_action/.test(api) && /change_event\.client_type/.test(api)
    && /ad_group_ad\.policy_summary\.approval_status/.test(api) && /asset_group_asset\.policy_summary\.approval_status/.test(api) && /ad_group_criterion\.user_list\.user_list/.test(api)
    && /search_term_view\.status,\s*segments\.search_term_match_type,\s*segments\.search_term_match_source/.test(api));
  check("P7 geen enhanced_conversions_for_leads_enabled (verdwijnt in v26)", !/enhanced_conversions_for_leads_enabled/.test(api));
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
  check("P8 de wekelijkse laag noteert de nieuwe eenheden", ["ads_keyword_inventaris", "ads_user_lists", "ads_shopping_products"].every((n) => ds(n)?.laag?.soort === "wekelijks"));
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
  check("P9 precies vier verzoeken minder dan met de tabellen (inventaris, lijsten, PMax-zoektermen; de catalogus blijft als prijsvraag)", vragen.length - vragen2.length === 3, `${vragen.length} / ${vragen2.length}`);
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

(async () => {
  await keten();
  await terugval();
  const { passed, failed } = uitslag();
  console.log(`\nsync pakket 1: ${passed} geslaagd, ${failed} gefaald`);
  process.exit(failed > 0 ? 1 : 0);
})();
