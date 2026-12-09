// Test: de productsync die 0 rijen gaf en dat als "geslaagd" boekte (blok C-c, toets van 9 december 2026).
// Draaien: tsx --tsconfig ./tsconfig.json lib/sync/__productsync_leeg_test.ts
//
// In ads_product_performance_monthly en google_ads_product_performance stond bij geen enkel account een
// Shopping-productrij, terwijl acht accounts Shopping-kosten van actieve campagnes hadden. Elke run zei "geslaagd, 0 rijen", en de
// maandanalyse maakte er "herstel de Merchant Center-koppeling" van. Getoetst:
//   P1  zuiver: Shopping-kosten en geen Shopping-productrij is een leeg antwoord; productrijen, alleen
//       centen of geen Shopping is het niet
//   P2  de melding leest downstream als "ophalen mislukt" (maand-dekking, S-01), met de uitkomst van de peilvraag
//   P3  syncClient tegen de nep-API: leeg productantwoord naast een Shopping-campagne met kosten maakt beide
//       productdatasets MISLUKT (niet geslaagd met 0), de dimensie niet beschikbaar met de reden, en vraagt één
//       peilvraag; de PMax-rijen die wel kwamen, worden geschreven
//   P4  tegenvoorbeeld: met een Shopping-productrij geslaagd en geen peilvraag
//   P6  een gepauzeerde of verwijderde Shopping-campagne met kosten en 0 productrijen is GEEN leeg antwoord
//       (de productvraag filtert op campaign.status = 'ENABLED'): geslaagd, geen peilvraag (review C-c, punt 1)
//   P5  de productvraag selecteert campaign.status (campaign is in shopping_performance_view een segmenterende
//       resource, zoals bij geographic_view waar Google het eiste)

import { FakeSupabase } from "../decision/__fake_supabase";
import { installeerNepFetch, maakCheck, wisKanaalEnv, type NepRegel, type NepVerzoek } from "./__nep_api";
import { syncClient } from "./orchestrator";
import { PRODUCTTOETS_MIN_SHOPPING_KOSTEN, productLeegMelding, shoppingZonderProductrijen } from "./product-dekking";
import { ontbrekendeDimensies, productOphalenMislukt } from "../analysis/maand-dekking";
import { productdataStand } from "../analysis/maand-v3/bronnen-laden";

const { check, uitslag } = maakCheck();

// ── P1, P2: zuiver ───────────────────────────────────────────────────────────

const shop = (cost: number, campaignId = "s1", campaignStatus = "ENABLED") => ({ campaignType: "SHOPPING", campaignId, campaignName: `Shopping ${campaignId}`, campaignStatus, cost });
check("P1 Shopping met kosten en geen productrij: leeg antwoord", JSON.stringify(shoppingZonderProductrijen([], [shop(4782), shop(300, "s2")])) === JSON.stringify({ campagnes: 2, kosten: 5082 }));
check("P1 alleen PMax-productrijen tellen niet als Shopping-productrij", shoppingZonderProductrijen([{ campaignType: "PERFORMANCE_MAX" }], [shop(100)]) !== null);
check("P1 tegenvoorbeeld: een Shopping-productrij", shoppingZonderProductrijen([{ campaignType: "SHOPPING" }], [shop(4782)]) === null);
check("P1 tegenvoorbeeld: geen Shopping", shoppingZonderProductrijen([], [{ campaignType: "SEARCH", cost: 9000 }]) === null);
check("P6 tegenvoorbeeld: gepauzeerde Shopping-campagne met kosten", shoppingZonderProductrijen([], [shop(5407, "s1", "PAUSED")]) === null);
check("P6 tegenvoorbeeld: verwijderde Shopping-campagne met kosten", shoppingZonderProductrijen([], [shop(2125, "s1", "REMOVED")]) === null);
check("P6 alleen de actieve telt mee", JSON.stringify(shoppingZonderProductrijen([], [shop(5407, "s1", "PAUSED"), shop(300, "s2")])) === JSON.stringify({ campagnes: 1, kosten: 300 }));
check("P1 tegenvoorbeeld: alleen centen (catch-campagne)", shoppingZonderProductrijen([], [shop(PRODUCTTOETS_MIN_SHOPPING_KOSTEN / 2)]) === null);

const leeg = { campagnes: 6, kosten: 4782 };
const mOnze = productLeegMelding(leeg, { rijen: 1 });
const mView = productLeegMelding(leeg, { rijen: 0 });
const mFout = productLeegMelding(leeg, { fout: "Google Ads API error (400): INVALID_ARGUMENT" });
check("P2 de melding zegt ophalen mislukt, de getter en de kosten", /^ophalen mislukt: getProductPerformanceByMonth/.test(mOnze) && mOnze.includes("4.782") && mOnze.includes("6 Shopping-campagne"));
check("P2 peil met rijen: onze vraag maakt de view leeg", /onze productvraag maakt de view leeg/.test(mOnze));
check("P2 peil zonder rijen: de view zelf is leeg", /shopping_performance_view is leeg voor dit account/.test(mView));
check("P2 peil met fout: de fout staat erbij", /Peilvraag zonder filters faalde ook: Google Ads API error \(400\)/.test(mFout));
const profiel = new Map([["product_performance", { isAvailable: false, notes: mView }]]);
check("P2 de maandanalyse leest het als ophalen mislukt (stap 6)", productOphalenMislukt(profiel));
check("P2 de dekkingsregel zegt ophalen mislukt, niet geen data", ontbrekendeDimensies(profiel, { heeftPmax: false }).some((d) => d.naam === "productprestaties" && d.reden === "ophalen mislukt"));
check("P2 S-01 krijgt mislukt mee (productdataStand)", productdataStand([], [{ dimension: "product_performance", notes: mView }]).mislukt === true
  && productdataStand([], [{ dimension: "product_performance", notes: null }]).mislukt === false);

// ── P3-P5: syncClient tegen de nep-API ──────────────────────────────────────

const TOKEN = "https://oauth2.googleapis.com/token";
function gaql(v: NepVerzoek): string {
  try { return String((JSON.parse(v.body) as { query?: string }).query ?? "").replace(/\s+/g, " "); } catch { return ""; }
}
const isStroom = (v: NepVerzoek) => v.url.includes("googleAds:searchStream");
const isCampagneMaand = (q: string) => /FROM campaign\b/.test(q) && /segments\.month/.test(q) && /advertising_channel_type/.test(q) && !/segments\.(?:device|conversion_action|ad_network_type|day_of_week|hour)/.test(q);
const isProductVraag = (q: string) => /FROM shopping_performance_view/.test(q) && /segments\.product_title/.test(q) && /segments\.month/.test(q);
const isPeil = (q: string) => /FROM shopping_performance_view/.test(q) && /LIMIT 1\b/.test(q) && !/segments\.product_title/.test(q);
const isPmaxProduct = (q: string) => /FROM asset_group_product_group_view/.test(q);

const campagneRij = { campaign: { id: "11", name: "Shopping Kappa", status: "ENABLED", advertisingChannelType: "SHOPPING" }, segments: { month: "2026-11-01" }, metrics: { impressions: "1000", clicks: "50", costMicros: "4782000000", conversions: 3, conversionsValue: 900 } };
const productRij = { campaign: { id: "11", name: "Shopping Kappa" }, adGroup: { id: "21", name: "Alles" }, segments: { month: "2026-11-01", productTitle: "Sofa Kappa", productItemId: "sku-1" }, metrics: { impressions: "500", clicks: "20", costMicros: "1000000000", conversions: 1, conversionsValue: 500 } };
const pmaxRij = { campaign: { name: "PMax Mu" }, assetGroup: { name: "Stoelen" }, segments: { month: "2026-11-01" }, metrics: { impressions: "300", clicks: "10", costMicros: "200000000", conversions: 1, conversionsValue: 200 } };

const gepauzeerdeRij = { ...campagneRij, campaign: { ...campagneRij.campaign, status: "PAUSED" } };

function regels(opts: { producten: unknown[]; peil: unknown[]; campagnes?: unknown[] }): NepRegel[] {
  const stroom = (naam: string, past: (q: string) => boolean, json: unknown): NepRegel => ({ naam, past: (v) => isStroom(v) && past(gaql(v)), antwoord: { json } });
  return [
    { naam: "token", past: (v) => v.url === TOKEN, antwoord: { json: { access_token: "at", expires_in: 3600, token_type: "Bearer" } } },
    stroom("campagnes per maand", isCampagneMaand, [{ results: opts.campagnes ?? [campagneRij] }]),
    stroom("producten", isProductVraag, [{ results: opts.producten }]),
    stroom("peil", isPeil, [{ results: opts.peil }]),
    stroom("pmax-producten", isPmaxProduct, [{ results: [pmaxRij] }]),
    stroom("rest", () => true, []),
  ];
}

async function draai(refreshToken: string) {
  const sb = new FakeSupabase({ upsertOpSleutel: true });
  sb.faalOp("google_dag_stand", "Could not find the table 'public.google_dag_stand' in the schema cache");
  // Zonder migratie 127: geen conversievragen in deze test (die toetst __conversieacties_sync_test.ts).
  sb.faalOp("ads_conversion_action_monthly", "Could not find the table 'public.ads_conversion_action_monthly' in the schema cache");
  const res = await syncClient({
    supabase: sb as never,
    credentials: { clientId: "a", clientSecret: "b", refreshToken, developerToken: "d" },
    clientId: "gads-1112223334", customerId: "1112223334", syncType: "manual", startDate: "2025-11-01", endDate: "2026-12-06",
  });
  return { sb, res };
}

async function main() {
  wisKanaalEnv();
  const nep = installeerNepFetch([]);

  // P3: leeg productantwoord naast Shopping-kosten; de peilvraag zonder filters geeft wel een rij.
  nep.zet(regels({ producten: [], peil: [{ campaign: { id: "11" }, metrics: { impressions: "1" } }] }));
  const a = await draai("rt-product-leeg");
  await nep.wachtTotStil();
  const ds = (naam: string) => a.res.datasetResults.find((d) => d.name === naam);
  const maandDs = ds("ads_product_performance_monthly");
  const dagDs = ds("google_ads_product_performance");
  check("P3 ads_product_performance_monthly is MISLUKT, niet geslaagd met 0", maandDs?.success === false && /^ophalen mislukt: getProductPerformanceByMonth/.test(maandDs?.error ?? ""), JSON.stringify(maandDs));
  check("P3 google_ads_product_performance ook", dagDs?.success === false && /onze productvraag maakt de view leeg/.test(dagDs?.error ?? ""), JSON.stringify(dagDs));
  check("P3 de PMax-rij die wel kwam, is geschreven", (maandDs?.rows ?? 0) === 1 && (a.sb.tables.ads_product_performance_monthly ?? []).some((r) => r.campaign_type === "PERFORMANCE_MAX"), JSON.stringify(a.sb.tables.ads_product_performance_monthly));
  const dim = (a.sb.tables.ads_dimension_availability ?? []).find((r) => r.dimension === "product_performance");
  check("P3 de dimensie product_performance: niet beschikbaar, met de reden", dim?.is_available === false && /ophalen mislukt/.test(String(dim?.notes ?? "")), JSON.stringify(dim));
  check("P3 de run is partial, niet success", a.res.status === "partial", a.res.status);
  check("P3 precies één peilvraag", nep.verzoeken.filter((v) => isStroom(v) && isPeil(gaql(v))).length === 1);
  check("P3 geen verzoek zonder regel", nep.onbekend.length === 0, nep.onbekend.map((v) => gaql(v)).join(" | "));
  const productVraag = nep.verzoeken.map(gaql).find(isProductVraag) ?? "";
  check("P5 de productvraag selecteert campaign.status (segmenterende resource)", /SELECT .*campaign\.status.* FROM shopping_performance_view/.test(productVraag), productVraag.slice(0, 200));

  // P4: tegenvoorbeeld: een Shopping-productrij, dan geslaagd en geen peilvraag.
  nep.zet(regels({ producten: [productRij], peil: [] }));
  const b = await draai("rt-product-gevuld");
  await nep.wachtTotStil();
  const goed = b.res.datasetResults.find((d) => d.name === "ads_product_performance_monthly");
  check("P4 met een Shopping-productrij: geslaagd", goed?.success === true && goed.rows === 2, JSON.stringify(goed));
  check("P4 geen peilvraag", nep.verzoeken.filter((v) => isStroom(v) && isPeil(gaql(v))).length === 0);

  // P6: alleen een GEPAUZEERDE Shopping-campagne met kosten en 0 productrijen: geslaagd, geen peilvraag.
  nep.zet(regels({ producten: [], peil: [{ campaign: { id: "11" }, metrics: { impressions: "1" } }], campagnes: [gepauzeerdeRij] }));
  const p6 = await draai("rt-product-gepauzeerd");
  await nep.wachtTotStil();
  const p6ds = p6.res.datasetResults.find((d) => d.name === "ads_product_performance_monthly");
  check("P6 gepauzeerde Shopping-campagne: de productdataset is geslaagd", p6ds?.success === true, JSON.stringify(p6ds));
  check("P6 gepauzeerde Shopping-campagne: geen peilvraag", nep.verzoeken.filter((v) => isStroom(v) && isPeil(gaql(v))).length === 0);

  const { passed, failed } = uitslag();
  console.log(`\nproductsync leeg: ${passed} geslaagd, ${failed} gefaald`);
  if (failed > 0) process.exit(1);
}

main().catch((e: unknown) => { console.error(e); process.exit(1); });
