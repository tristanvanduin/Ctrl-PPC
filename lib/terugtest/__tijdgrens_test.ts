// T4 (docs/terugtest.md): de vier grenzen, de regel per tabel en de terugrol van velden die de
// stand van later dragen. Puur, geen database.
//
// Draaien: tsx lib/terugtest/__tijdgrens_test.ts

import {
  tijdgrenzen, regelVoor, grensFilters, TIJDREGELS, terugrolStatusPerRun, terugrolHypothesen,
  terugrolBeschikbaarheid, terugrolMetadata, type Rij,
} from "./tijdgrens";

let passed = 0, failed = 0;
const check = (name: string, cond: boolean, detail = "") => {
  if (cond) { passed++; console.log(`  PASS  ${name}`); }
  else { failed++; console.log(`  FAIL  ${name}  ${detail}`); }
};
const stil = () => {};
const G = tijdgrenzen("2026-03-02");

console.log("tijdgrenzen");
const gelijk = (p: string, v: Record<string, string>) => {
  const g = tijdgrenzen(p) as unknown as Record<string, string>;
  check(`tijdgrenzen(${p})`, Object.entries(v).every(([k, w]) => g[k] === w), JSON.stringify(g));
};
gelijk("2026-03-02", { dagTot: "2026-03-01", weekStartTot: "2026-02-23", maandVoor: "2026-03-01", momentVoor: "2026-03-02T00:00:00+01:00" });
gelijk("2026-03-01", { dagTot: "2026-02-28", weekStartTot: "2026-02-22", maandVoor: "2026-03-01", momentVoor: "2026-03-01T00:00:00+01:00" });
gelijk("2026-01-01", { dagTot: "2025-12-31", weekStartTot: "2025-12-25", maandVoor: "2026-01-01" });
gelijk("2026-03-29", { momentVoor: "2026-03-29T00:00:00+01:00" });
gelijk("2026-07-15", { momentVoor: "2026-07-15T00:00:00+02:00" });

console.log("\nregelVoor");
const soorten: Record<string, string> = {
  ads_campaign_daily: "dag", google_ads_product_performance: "dag", google_ads_checkout_funnel: "dag",
  ads_account_weekly: "week", ads_leading_indicators: "week",
  ads_account_monthly: "maand", ads_campaign_monthly: "maand", ads_campaign_yoy: "maand", ads_search_terms_wasteful: "maand", blended_account_monthly: "maand",
  ads_ad_schedule_performance: "periode",
  ads_change_history: "moment", sop_client_context: "moment", client_reports: "moment", agency_memory_events: "moment", sprint_hypotheses: "moment", sop_hypothesis_tracking: "moment",
  sop_analysis_output: "analyse", sop_insights: "analyse", sop_recommendations: "analyse", sop_tasks: "analyse", agency_analysis_output: "analyse",
  ads_negative_keywords: "momentopname", client_sync_status: "momentopname",
  ads_campaign_metadata: "afgeleid", ads_dimension_availability: "afgeleid",
  client_settings: "configuratie", client_targets: "configuratie", accounts: "configuratie", llm_usage: "boekhouding",
  generation_jobs: "opvang", generation_job_events: "opvang",
  fact_core: "geblokkeerd", analysis_prepared_context: "geblokkeerd", merchant_product_snapshots: "geblokkeerd",
  meta_campaigns: "geblokkeerd", linkedin_x: "geblokkeerd", microsoft_campaigns: "geblokkeerd",
};
for (const [t, s] of Object.entries(soorten)) check(`${t} -> ${s}`, regelVoor(t)?.soort === s, regelVoor(t)?.soort);
check("onbekend -> undefined", regelVoor("onbekend") === undefined);
check("elke regel heeft een uitleg", Object.values(TIJDREGELS).every((r) => r.uitleg.length > 0));
check("elke tijdsoort heeft een kolom", Object.entries(TIJDREGELS).every(([, r]) => !["dag", "week", "maand", "periode", "moment", "momentopname"].includes(r.soort) || !!r.kolom));
const f = (t: string) => JSON.stringify(grensFilters(regelVoor(t)!, G));
check("filter dag", f("ads_campaign_daily") === JSON.stringify([["lte", "date", "2026-03-01"]]));
check("filter analyse", f("sop_tasks") === JSON.stringify([["lt", "analysis_date", "2026-03-02"], ["lt", "created_at", "2026-03-02T00:00:00+01:00"]]));
check("filter hypothesetracking met implemented_at", f("sop_hypothesis_tracking") === JSON.stringify([["lt", "created_at", "2026-03-02T00:00:00+01:00"], ["lt", "implemented_at", "2026-03-02T00:00:00+01:00"]]), f("sop_hypothesis_tracking"));
check("configuratie zonder filter", f("client_settings") === "[]");
// client_targets wordt in place ge-upsert (vaste valid_from); created_at is geen tijdgrens van de waarde.
check("client_targets zonder filter (geen schijngrens op created_at)", f("client_targets") === "[]", f("client_targets"));
check("client_targets: de uitleg zegt dat het de huidige stand is", /huidige stand/.test(TIJDREGELS.client_targets.uitleg) && !/created_at </.test(TIJDREGELS.client_targets.uitleg), TIJDREGELS.client_targets.uitleg);

console.log("\nterugrol sop_tasks");
const taken: Rij[] = [
  { sop_type: "weekly", analysis_date: "2026-02-02", status: "afgerond" },
  { sop_type: "weekly", analysis_date: "2026-02-09", status: "open" },
  { sop_type: "weekly", analysis_date: "2026-02-16", status: "vervangen" },
  { sop_type: "monthly", analysis_date: "2026-02-03", status: "vervangen" },
];
const t = terugrolStatusPerRun(taken, G, stil);
check("weekly 02-16 -> open", t[2].status === "open");
check("weekly 02-02 en 02-09 -> vervangen", t[0].status === "vervangen" && t[1].status === "vervangen");
check("monthly 02-03 -> open (eigen sop_type)", t[3].status === "open");

console.log("\nterugrol sprint_hypotheses");
const h = terugrolHypothesen([
  { status: "accepted", accepted_at: "2026-03-05T10:00:00Z", decided_at: null, decided_by: "u", decision_reason: "r" },
  { status: "accepted", accepted_at: null, decided_at: null },
  { status: "completed", accepted_at: "2026-01-10T10:00:00Z", evaluated_at: "2026-03-10T10:00:00Z", outcome: "geslaagd", learning: "l", result_met: true },
  { status: "completed", accepted_at: "2026-01-10T10:00:00Z", evaluated_at: "2026-02-15T10:00:00Z", outcome: "geslaagd", learning: "l", result_met: true },
  { status: "pending", accepted_at: null },
], G, stil);
check("accepted_at na P -> pending, velden null", h[0].status === "pending" && h[0].accepted_at === null && h[0].decided_by === null && h[0].decision_reason === null);
check("accepted zonder tijdstempels -> pending", h[1].status === "pending");
check("evaluated_at na P -> uitkomst null, status accepted", h[2].outcome === null && h[2].learning === null && h[2].result_met === null && h[2].evaluated_at === null && h[2].status === "accepted", JSON.stringify(h[2]));
check("alles vóór P -> ongewijzigd", JSON.stringify(h[3]) === JSON.stringify({ status: "completed", accepted_at: "2026-01-10T10:00:00Z", evaluated_at: "2026-02-15T10:00:00Z", outcome: "geslaagd", learning: "l", result_met: true }));
check("pending blijft pending", h[4].status === "pending");
// Aangenomen vóór P, na P afgewezen: proposal-queue.tsx overschrijft dan alleen decided_at.
const later = terugrolHypothesen([
  { status: "rejected", accepted_at: "2026-02-10T10:00:00Z", decided_at: "2026-03-20T10:00:00Z", decided_by: "u", decision_reason: "werkte niet" },
], G, stil)[0];
check("aangenomen vóór P, afgewezen na P -> accepted, accepted_at blijft, latere besluit weg",
  later.status === "accepted" && later.accepted_at === "2026-02-10T10:00:00Z" && later.decided_at === null && later.decided_by === null && later.decision_reason === null, JSON.stringify(later));
const beide = terugrolHypothesen([
  { status: "accepted", accepted_at: "2026-02-10T10:00:00Z", decided_at: "2026-02-10T10:00:00Z", decided_by: "u", decision_reason: null },
], G, stil)[0];
check("aangenomen en besloten vóór P -> ongewijzigd", beide.status === "accepted" && beide.decided_at === "2026-02-10T10:00:00Z" && beide.decided_by === "u");

console.log("\nterugrol ads_campaign_monthly");
const cm = TIJDREGELS.ads_campaign_monthly.terugrol!([
  { campaign_status: "ENABLED", created_at: "2026-02-10T05:00:00Z" },
  { campaign_status: "PAUSED", created_at: "2026-04-16T05:00:00Z" },
], G, stil);
check("created_at vóór momentVoor: status blijft", cm[0].campaign_status === "ENABLED");
check("created_at na momentVoor: null", cm[1].campaign_status === null);

console.log("\nterugrol toestandsvelden zonder ververste tijdstempel");
const is = TIJDREGELS.ads_campaign_impression_share.terugrol!([{ daily_budget: 999, budget_utilization: 0.4, created_at: "2026-02-10T05:00:00Z", search_impression_share: 0.5 }], G, stil);
check("impression share: aprilbudget op een rij met created_at vóór P is weg", is[0].daily_budget === null && is[0].budget_utilization === null && is[0].search_impression_share === 0.5);
const st = TIJDREGELS.ads_search_terms_wasteful.terugrol!([{ term_status: "EXCLUDED", created_at: "2026-02-01T00:00:00Z" }], G, stil);
check("zoektermstatus altijd leeg", st[0].term_status === null);
const pp = TIJDREGELS.google_ads_product_performance.terugrol!([{ mc_price: 10, mc_availability: "in stock", mc_sale_price: 8 }], G, stil);
check("merchantvelden altijd leeg", pp[0].mc_price === null && pp[0].mc_availability === null && pp[0].mc_sale_price === null);
const kw = TIJDREGELS.ads_keyword_performance_monthly.terugrol!([{ quality_score: 7, synced_at: "2026-02-20T00:00:00Z" }, { quality_score: 3, synced_at: "2026-04-16T00:00:00Z" }], G, stil);
check("quality_score: alleen na P leeg (synced_at wordt bij elke upsert gezet)", kw[0].quality_score === 7 && kw[1].quality_score === null);

console.log("\nads_dimension_availability");
const da = terugrolBeschikbaarheid([
  { dimension: "a", earliest_month: "2025-04-01", latest_month: "2026-04-01", months_available: 13, row_count: 1300, is_partial: true },
  { dimension: "b", earliest_month: "2026-03-01", latest_month: "2026-04-01", months_available: 2, row_count: 20 },
], G, stil);
check("latest 2026-02, months 11, rows 1100, is_partial false", da.length === 1 && da[0].latest_month === "2026-02-01" && da[0].months_available === 11 && da[0].row_count === 1100 && da[0].is_partial === false, JSON.stringify(da));
check("earliest 2026-03 -> rij weg", !da.some((r) => r.dimension === "b"));

console.log("\nads_campaign_metadata");
const md = terugrolMetadata([
  { campaign_id: "1", campaign_name: "Merk", campaign_type: "SEARCH", budget_amount: 50, bidding_strategy: "TARGET_CPA", serving_status: "SERVING", updated_at: "2026-04-16T05:00:00Z" },
  { campaign_id: "2", campaign_name: "NA_PEIL_META", campaign_type: "SEARCH", budget_amount: 10, updated_at: "2026-04-16T05:00:00Z" },
  { campaign_id: "3", campaign_name: "Oud", campaign_type: "SHOPPING", budget_amount: 20, updated_at: "2026-02-01T05:00:00Z" },
], G, new Set(["id:1", "naam:Oud"]), stil);
check("bekende campagne blijft met type, instellingen leeg", md[0].campaign_type === "SEARCH" && md[0].budget_amount === null && md[0].bidding_strategy === null && md[0].serving_status === null && md[0].updated_at === null);
check("campagne zonder kosten vóór P weg", !md.some((r) => r.campaign_name === "NA_PEIL_META"));
check("stand van vóór P blijft", md.find((r) => r.campaign_name === "Oud")?.budget_amount === 20);

console.log(`\n${passed} passed, ${failed} failed`);
if (failed > 0) process.exit(1);
