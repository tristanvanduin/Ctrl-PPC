// T12/T13 (docs/terugtest.md): de ECHTE routes (weekly, biweekly, monthly) als terugtest tegen een
// nagebootste database die ook data van NA de peildatum bevat, met een nep-OpenRouter. Geen model,
// geen netwerk, geen echte database.
//
// Elke rij van na P draagt een merkteken (NA_PEIL in de naam, "na peil zoekterm", kosten 98765.43).
// Getoetst: (a) geen merkteken in een prompt; (b) geen datum van een rij na P in een prompt; (c) de
// enige schrijfactie die de database bereikt is llm_usage, als terugtest; (d) elke lezing op een
// tabel met een tijdregel draagt de grens; (e) geen verzoek naar Google; (f) het bestand staat er met
// de opgevangen analyse; (g) niets geweigerd. Monthly ook: geen lezing van merchant_product_snapshots
// en van analysis_prepared_context.
//
// Het nepmodel geeft geldige extracties en geldige maandstappen (nepModel hieronder), zodat elke cadans
// tot het opslaan komt: sop_insights, sop_recommendations, sop_tasks, bij weekly en biweekly ook het
// afsluiten van de vorige open punten (update "vervangen") en sprint_hypotheses (insert, delete), en de
// monthly voorbij de acceptatie tot persistMonthlyStructuredData. Komt een cadans daar niet meer, dan
// faalt de test: anders toetst (c) alleen het voorste deel van de run.
//
// T13: de weekly ZONDER peildatum op dezelfde database: echte schrijfacties, sop_type weekly, geen
// grens, geen bestand. Die run eindigt op 500 omdat after() buiten een Next-verzoek gooit; dat is
// hier niet wat getoetst wordt: wel wat er binnenkwam en wegging.
//
// Draaien: tsx lib/terugtest/__terugtest_keten_test.ts

// Eerst: zet AsyncLocalStorage op globalThis zoals `next start` doet, anders zijn de verzoek-stores
// van Next nep-stores en werkt cookies() nergens (nodig voor de ingelogde bureau-admin hieronder).
import "next/dist/server/node-environment-baseline";
import { mkdtempSync, readdirSync, readFileSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { NextRequest } from "next/server";
import { maakNepFetch, NEP_MODEL_ANTWOORD } from "./__nep_postgrest";
import { regelVoor, grensFilters, tijdgrenzen } from "./tijdgrens";
import { maandagVan } from "./nakijken";
import { daysAgo } from "../reporting-date";
import { workAsyncStorage } from "next/dist/server/app-render/work-async-storage.external";
import { workUnitAsyncStorage } from "next/dist/server/app-render/work-unit-async-storage.external";
import { RequestCookies } from "next/dist/server/web/spec-extension/cookies";

let passed = 0, failed = 0;
const check = (name: string, cond: boolean, detail = "") => {
  if (cond) { passed++; console.log(`  PASS  ${name}`); }
  else { failed++; console.log(`  FAIL  ${name}  ${detail}`); }
};

const MAP = mkdtempSync(join(tmpdir(), "terugtest-keten-"));
Object.assign(process.env, {
  NEXT_PUBLIC_SUPABASE_URL: "http://nep-supabase.test",
  SUPABASE_SERVICE_ROLE_KEY: "x",
  OPENROUTER_API_KEY: "x",
  LLM_BASE_URL: "https://openrouter.ai/api/v1",
  CRON_SECRET: "s",
  O1_AUTH_ENFORCED: "false",
  TERUGTEST_MAP: MAP,
});
for (const k of ["VERCEL", "VERCEL_ENV", "GEMINI_API_KEY", "LLM_DATABELEID", "LLM_MAAND_PLAFOND_EUR", "GOOGLE_ADS_CLIENT_ID", "GOOGLE_ADS_CLIENT_SECRET", "GOOGLE_ADS_REFRESH_TOKEN", "GOOGLE_ADS_DEVELOPER_TOKEN", "LLM_CASCADE", "ZOEKTERMEN_BESLISSER"]) delete process.env[k];

const K = "gads-1234567890";
const P = "2026-03-02";
const G = tijdgrenzen(P);
const NA = 98765.43;

// ── De dataset: 2025-01 t/m 2026-04, met rijen voor én na P ─────────────────────────────────────
type Rij = Record<string, unknown>;
const maanden: string[] = [];
for (let y = 2025; y <= 2026; y += 1) for (let m = 1; m <= 12; m += 1) {
  const s = `${y}-${String(m).padStart(2, "0")}-01`;
  if (s <= "2026-04-01") maanden.push(s);
}
const weken: string[] = [];
for (let t = Date.UTC(2025, 0, 6); t <= Date.UTC(2026, 3, 13); t += 7 * 86_400_000) weken.push(new Date(t).toISOString().slice(0, 10));
const dagen: string[] = [];
for (let t = Date.UTC(2026, 0, 1); t <= Date.UTC(2026, 3, 13); t += 86_400_000) dagen.push(new Date(t).toISOString().slice(0, 10));

const metriek = (na: boolean, schaal = 1): Rij => ({
  impressions: 1000 * schaal, clicks: 100 * schaal, cost: na ? NA : 250 * schaal, conversions: 10 * schaal,
  conversions_value: 1000 * schaal, ctr: 0.1, avg_cpc: 2.5, conversion_rate: 0.1, cost_per_conversion: 25, roas: 4,
});
const naam = (tabel: string, na: boolean, basis = "Merk Search") => (na ? `NA_PEIL_${tabel}` : basis);

const maandTabel = (tabel: string, extra: (na: boolean, m: string) => Rij = () => ({})): Rij[] =>
  maanden.flatMap((month) => {
    const na = month >= G.maandVoor;
    return [
      { client_id: K, month, campaign_id: "1", campaign_name: naam(tabel, na), campaign_type: "SEARCH", ...metriek(na), created_at: na ? "2026-04-16T05:00:00Z" : `${month}T05:00:00Z`, synced_at: na ? "2026-04-16T05:00:00Z" : `${month}T05:00:00Z`, ...extra(na, month) },
      { client_id: K, month, campaign_id: "2", campaign_name: naam(tabel, na, "Shopping Algemeen"), campaign_type: "SHOPPING", ...metriek(na, 2), created_at: na ? "2026-04-16T05:00:00Z" : `${month}T05:00:00Z`, synced_at: na ? "2026-04-16T05:00:00Z" : `${month}T05:00:00Z`, ...extra(na, month) },
    ];
  });

const rijen: Record<string, Rij[]> = {
  accounts: [{ id: "acc-1", client_id: K, name: "Testklant", source: "google-ads", external_id: "1234567890", agency_id: "bureau-1" }],
  client_settings: [{
    client_id: K, kpi_targets: { cpaTarget: 30, roasTarget: 4, revenueMode: "growth", conversionsMode: "growth" },
    conversion_actions: [{ id: "1", name: "Aankoop", category: "primary", activeInAds: true, includedInDashboard: true }],
    conversion_lag_days: 3, sector: "retail",
  }],
  ads_account_weekly: weken.map((week_start) => ({ client_id: K, week_start, ...metriek(week_start > G.weekStartTot) })),
  ads_account_monthly: maanden.map((month) => ({ client_id: K, month, ...metriek(month >= G.maandVoor, 3) })),
  ads_campaign_monthly: maandTabel("ads_campaign_monthly", (na) => ({ campaign_status: na ? "PAUSED" : "ENABLED" })),
  ads_adgroup_monthly: maandTabel("ads_adgroup_monthly", (na) => ({ ad_group_id: "11", ad_group_name: na ? "NA_PEIL_adgroup" : "Groep A" })),
  ads_keyword_performance_monthly: maandTabel("ads_keyword_performance_monthly", (na) => ({ keyword_id: "k1", keyword_text: na ? "na peil zoekterm" : "kas kopen", match_type: "EXACT", quality_score: 7 })),
  ads_search_terms_monthly: maandTabel("ads_search_terms_monthly", (na) => ({ search_term: na ? "na peil zoekterm" : "kas kopen", match_type: "BROAD" })),
  ads_device_performance_monthly: maandTabel("ads_device_performance_monthly", () => ({ device: "MOBILE", level: "campaign" })),
  ads_campaign_impression_share: maandTabel("ads_campaign_impression_share", () => ({ search_impression_share: 0.5, search_budget_lost_is: 0.1, search_rank_lost_is: 0.2, daily_budget: NA, budget_utilization: 0.9 })),
  ads_campaign_yoy: maandTabel("ads_campaign_yoy"),
  ads_account_yoy: maanden.map((month) => ({ client_id: K, month, ...metriek(month >= G.maandVoor) })),
  ads_country_monthly: maandTabel("ads_country_monthly", () => ({ country_code: "NL" })),
  ads_region_monthly: maandTabel("ads_region_monthly", () => ({ country_code: "NL", region_name: "Utrecht" })),
  ads_network_performance_monthly: maandTabel("ads_network_performance_monthly", () => ({ network_type: "SEARCH" })),
  ads_search_terms_wasteful: maanden.filter((m) => m >= "2025-12-01").flatMap((month) => {
    const na = month >= G.maandVoor;
    return [{ client_id: K, week_start: month, search_term: na ? "na peil zoekterm" : "gratis kas", campaign_name: naam("ads_search_terms_wasteful", na), ad_group_name: "Groep A", impressions: 50, clicks: 5, cost: na ? NA : 12, match_type: "BROAD", term_status: "NONE", created_at: na ? "2026-04-16T05:00:00Z" : `${month}T05:00:00Z` }];
  }),
  ads_campaign_daily: dagen.flatMap((date) => {
    const na = date > G.dagTot;
    return [{ client_id: K, date, campaign_id: "1", campaign_name: naam("ads_campaign_daily", na), clicks: 10, cost: na ? NA : 30, conversions: 1, conversions_value: 100 }];
  }),
  ads_campaign_metadata: [
    { id: "m1", client_id: K, campaign_id: "1", campaign_name: "Merk Search", campaign_type: "SEARCH", budget_amount: NA, budget_type: "DAILY", bidding_strategy: "TARGET_CPA", bidding_strategy_target: 30, serving_status: "SERVING", updated_at: "2026-04-16T05:00:00Z" },
    { id: "m9", client_id: K, campaign_id: "9", campaign_name: "NA_PEIL_META", campaign_type: "SEARCH", budget_amount: NA, budget_type: "DAILY", bidding_strategy: "MANUAL_CPC", serving_status: "SERVING", updated_at: "2026-04-16T05:00:00Z" },
  ],
  ads_change_history: [
    { client_id: K, change_datetime: "2026-02-10T10:00:00Z", change_type: "BUDGET", campaign_name: "Merk Search", old_value: "40", new_value: "50", resource_type: "CAMPAIGN_BUDGET" },
    { client_id: K, change_datetime: "2026-03-10T10:00:00Z", change_type: "BUDGET", campaign_name: "NA_PEIL_ads_change_history", old_value: "50", new_value: String(NA), resource_type: "CAMPAIGN_BUDGET" },
  ],
  ads_negative_keywords: [{ client_id: K, level: "campaign", campaign_name: "NA_PEIL_negatives", keyword_text: "na peil zoekterm", match_type: "EXACT", synced_at: "2026-04-16T05:00:00Z" }],
  ads_ad_schedule_performance: [
    { client_id: K, period_start: "2026-01-01", period_end: "2026-02-28", campaign_id: "1", campaign_name: "Merk Search", day_of_week: "MONDAY", hour_of_day: 9, ...metriek(false), synced_at: "2026-03-01T05:00:00Z" },
    { client_id: K, period_start: "2026-01-16", period_end: "2026-04-15", campaign_id: "1", campaign_name: "NA_PEIL_schedule", day_of_week: "MONDAY", hour_of_day: 9, ...metriek(true), synced_at: "2026-04-16T05:00:00Z" },
  ],
  ads_dimension_availability: [
    { client_id: K, dimension: "device", is_available: true, row_count: 1600, latest_month: "2026-04-01", earliest_month: "2025-01-01", months_available: 16, is_partial: true, data_source: "google_ads", notes: null, synced_at: "2026-04-16T05:00:00Z" },
  ],
  client_sync_status: [{ client_id: K, last_sync_at: "2026-04-16T05:00:00Z", last_sync_status: "success", last_successful_sync_at: "2026-04-16T05:00:00Z", freshness_status: "fresh", updated_at: "2026-04-16T05:00:00Z" }],
  sop_analysis_output: [
    { client_id: K, sop_type: "monthly", analysis_date: "2026-02-03", created_at: "2026-02-03T06:00:00Z", section: "full", output: "Maandanalyse januari: CPA op koers.", period_start: "2026-01-01", period_end: "2026-01-31" },
    { client_id: K, sop_type: "monthly", analysis_date: "2026-03-03", created_at: "2026-03-03T06:00:00Z", section: "full", output: "NA_PEIL_ANALYSE", period_start: "2026-02-01", period_end: "2026-02-28" },
    { client_id: K, sop_type: "weekly", analysis_date: "2026-03-09", created_at: "2026-03-09T06:00:00Z", section: "full", output: "NA_PEIL_ANALYSE weekly", period_start: "2026-02-23", period_end: "2026-03-09" },
  ],
  sop_recommendations: [
    { id: "r1", client_id: K, sop_type: "weekly", analysis_date: "2026-02-23", created_at: "2026-02-23T06:00:00Z", hypothesis: "Verhoog budget Merk Search", status: "open", ice_total: 6 },
    { id: "r2", client_id: K, sop_type: "weekly", analysis_date: "2026-03-09", created_at: "2026-03-09T06:00:00Z", hypothesis: "NA_PEIL aanbeveling", status: "open", ice_total: 6 },
  ],
  sop_tasks: [
    { id: "t1", client_id: K, sop_type: "weekly", analysis_date: "2026-02-23", created_at: "2026-02-23T06:00:00Z", title: "Controleer budget", status: "afgerond" },
    { id: "t2", client_id: K, sop_type: "weekly", analysis_date: "2026-03-09", created_at: "2026-03-09T06:00:00Z", title: "NA_PEIL taak", status: "open" },
  ],
  sop_insights: [{ id: "i2", client_id: K, sop_type: "weekly", analysis_date: "2026-03-09", created_at: "2026-03-09T06:00:00Z", title: "NA_PEIL inzicht" }],
  sprint_hypotheses: [
    { id: "h1", client_id: K, hypothesis: "Merk Search dagbudget omhoog", status: "accepted", source: "weekly", ice_total: 6, accepted_at: "2026-02-10T10:00:00Z", created_at: "2026-02-05T10:00:00Z" },
    { id: "h2", client_id: K, hypothesis: "NA_PEIL hypothese", status: "pending", source: "weekly", ice_total: 6, created_at: "2026-03-20T10:00:00Z" },
    // Een open voorstel van vóór P: een weekly met voorstellen ruimt hem op (delete). Dat moet opgevangen worden.
    { id: "h3", client_id: K, hypothesis: "Zoekterm gratis kas uitsluiten", status: "pending", source: "weekly", ice_total: 5, created_at: "2026-02-20T10:00:00Z" },
  ],
  client_reports: [{ id: "c2", client_id: K, report_month: 3, report_year: 2026, report_date: "2026-04-02", title: "NA_PEIL rapport", status: "final", created_at: "2026-04-02T10:00:00Z", updated_at: "2026-04-02T10:00:00Z" }],
  sop_client_context: [{ id: "x2", client_id: K, title: "NA_PEIL context", description: "na de peildatum", valid_from: "2026-03-15", created_at: "2026-03-15T10:00:00Z" }],
  // Configuratie (huidige stand): een doel dat na P is ingesteld komt mee, net als kpi_targets.
  client_targets: [{ id: "ct2", client_id: K, channel: "google_ads", metric: "cpa", target_value: 31, valid_from: "2000-01-01", created_at: "2026-03-15T10:00:00Z" }],
  agency_memory_events: [{ id: "e2", client_id: K, event_type: "NA_PEIL", reason: "na", created_at: "2026-03-20T10:00:00Z" }],
  ads_leading_indicators: weken.map((week_start) => ({ client_id: K, week_start, cost: week_start > G.weekStartTot ? NA : 250 })),
  google_ads_product_performance: dagen.map((date) => ({ client_id: K, date, product_title: date > G.dagTot ? "NA_PEIL product" : "Kas 2x3", cost: date > G.dagTot ? NA : 5, mc_price: NA, created_at: "2026-02-01T00:00:00Z" })),
};

// Datums die alleen op rijen van na P staan: die mogen in geen prompt voorkomen.
const naDatums = new Set<string>();
for (const lijst of Object.values(rijen)) for (const r of lijst) {
  const tekst = JSON.stringify(r);
  const isNa = tekst.includes("NA_PEIL") || tekst.includes(String(NA)) || tekst.includes("na peil zoekterm");
  if (!isNa) continue;
  for (const m of tekst.matchAll(/\d{4}-\d{2}-\d{2}/g)) if (m[0] > P) naDatums.add(m[0]);
}
// Een rij vóór P mag een datum na P niet dragen; zo blijft de lijst eerlijk.
for (const lijst of Object.values(rijen)) for (const r of lijst) {
  const tekst = JSON.stringify(r);
  if (tekst.includes("NA_PEIL") || tekst.includes(String(NA)) || tekst.includes("na peil zoekterm")) continue;
  for (const m of tekst.matchAll(/\d{4}-\d{2}-\d{2}/g)) naDatums.delete(m[0]);
}

const TIJD_SOORTEN = new Set(["dag", "week", "maand", "periode", "moment", "momentopname", "analyse"]);

// Het nepmodel. De twee extractiestappen (weekly, biweekly) krijgen een GELDIGE extractie, zodat de
// run tot het opslaan komt: sop_insights, sop_recommendations, sop_tasks, het afsluiten van de vorige
// open punten (update "vervangen") en sprint_hypotheses (insert, en delete van de oude pending). Juist
// die schrijfacties zouden ECHTE open punten van een klant raken; de keten moet ze opvangen.
const NEP_BEVINDINGEN = JSON.stringify({ findings: [{
  step: 1, issue_cluster: "search_budget_cap", entity_type: "campaign", entity_name: "Merk Search", metric: "cpa",
  current_value: 25, previous_value: 25, change_pct: 0, severity: "medium", insight_type: "performance",
  is_seasonal: false, is_structural: false, cause: null, action_required: true,
}] });
const NEP_AANBEVELINGEN = JSON.stringify({
  recommendations: [{
    finding_index: 0, source: "hypothesis", hypothesis: "Verhoog het dagbudget van Merk Search", expected_result: "Meer conversies bij gelijke CPA",
    measurement_metric: "conversies", timeframe: "4 weken", rationale: "Het budget beperkt de campagne", ice_impact: 6, ice_confidence: 6, ice_ease: 6, ice_total: 6,
  }],
  tasks: [{
    recommendation_index: 0, title: "Dagbudget Merk Search verhogen", description: "Verhoog het dagbudget stapsgewijs", action_type: "budget", owner: "Bureau",
    affected_campaign: "Merk Search", affected_adgroup: null, affected_keyword: null, current_value: null, target_value: null, priority: "medium", frequency: "weekly", due_date_days: 7,
  }],
});
const nepBevinding = (i: number) => ({
  step: 1, issue_cluster: "search_budget_cap", entity_type: "campaign", entity_name: i === 0 ? "Merk Search" : "Shopping Algemeen", metric: ["cpa", "roas", "conversies"][i],
  current_value: 25, previous_value: 25, change_pct: 0, severity: "medium", insight_type: "performance",
  is_seasonal: false, is_structural: false, cause: "budget", action_required: true, evidence_level: "deterministic", confidence: "medium",
});
const NEP_STAP = JSON.stringify({
  narrative: "Merk Search draait op een CPA van 25 euro, gelijk aan de maand ervoor (0%); Shopping Algemeen houdt een ROAS van 4x vast.",
  log_entries: ["Merk Search: CPA 25, gelijk aan vorige maand."],
  top_3_findings: [0, 1, 2].map(nepBevinding),
  status: "OP SCHEMA",
  actions: [],
  step_conclusion: "Geen ingreep nodig deze maand.",
  evidence_basis: "platform",
});
const NEP_CHECKPOINT = JSON.stringify({
  consolidated_findings: [{ entiteit: "Merk Search", metric: "cpa", ernst: "medium", samenvatting: "CPA stabiel op 25", bevestigd_door: ["stap 1"] }],
  primary_thread: "Stabiele maand", confirmed_patterns: [], contradictions: [], running_context: "Stabiel.",
});
function nepModel(body: Record<string, unknown>): string {
  const berichten = (body.messages ?? []) as Array<{ role: string; content: unknown }>;
  const laatste = String(berichten[berichten.length - 1]?.content ?? "");
  if (laatste.startsWith("Extraheer alle significante bevindingen")) return NEP_BEVINDINGEN;
  if (laatste.includes("Gebruik de kolom finding_index")) return NEP_AANBEVELINGEN;
  const schema = String(((body.response_format as { json_schema?: { name?: string } } | undefined)?.json_schema?.name) ?? "");
  if (schema === "monthly_checkpoint_output") return NEP_CHECKPOINT;
  if (schema === "monthly_step_output" || laatste.startsWith("Bouw de synthese")) return NEP_STAP;
  return body.response_format ? "{}" : "Geen bijzonderheden.";
}

async function draai(cadans: "weekly" | "biweekly" | "monthly", metPeildatum: boolean, dataset: Record<string, Rij[]> = rijen) {
  const nep = maakNepFetch({
    supabaseUrl: "http://nep-supabase.test",
    rijen: dataset,
    openrouter: (body) => NEP_MODEL_ANTWOORD(nepModel(body)),
  });
  globalThis.fetch = nep.fetch;
  const mod = cadans === "weekly" ? await import("../../app/api/analysis/weekly/route")
    : cadans === "biweekly" ? await import("../../app/api/analysis/biweekly/route")
      : await import("../../app/api/analysis/monthly/route");
  const voor = new Set(existsSync(join(MAP, K)) ? readdirSync(join(MAP, K)) : []);
  const verzoek = new NextRequest(`http://localhost/api/analysis/${cadans}`, {
    method: "POST",
    headers: { "content-type": "application/json", authorization: "Bearer s" },
    body: JSON.stringify({ client_id: K, channel: "google_ads", ...(metPeildatum ? { peildatum: P } : {}) }),
  });
  const start = Date.now();
  const res = await mod.POST(verzoek);
  const data = await res.json() as Record<string, unknown>;
  await new Promise((r) => setTimeout(r, 50));
  const nieuw = (existsSync(join(MAP, K)) ? readdirSync(join(MAP, K)) : []).filter((f) => !voor.has(f));
  return { nep, res, data, nieuw, ms: Date.now() - start };
}

/**
 * Draai fn binnen een nagebootst Next-verzoek (work- en work-unit-store, fase "render") met een
 * Supabase-sessiecookie voor deze gebruiker, zodat cookies() en dus getAuthUser werken zoals in de
 * echte route. De sessie zelf beoordeelt /auth/v1/user van de nep-fetch.
 */
async function alsIngelogd<T>(gebruiker: { id: string; email: string }, fn: () => Promise<T>): Promise<T> {
  const sessie = {
    access_token: "nep-token", refresh_token: "nep-verversen", token_type: "bearer", expires_in: 3600,
    expires_at: Math.floor(Date.now() / 1000) + 3600,
    user: { id: gebruiker.id, aud: "authenticated", role: "authenticated", email: gebruiker.email, app_metadata: {}, user_metadata: {}, created_at: "2026-01-01T00:00:00Z" },
  };
  const waarde = `base64-${Buffer.from(JSON.stringify(sessie)).toString("base64url")}`;
  const kop = new Headers({ cookie: `sb-nep-supabase-auth-token=${waarde}` });
  const workStore = { route: "/api/analysis/weekly", forceStatic: false, dynamicShouldError: false, isStaticGeneration: false } as never;
  const unitStore = { type: "request", phase: "render", cookies: new RequestCookies(kop), headers: kop } as never;
  return workAsyncStorage.run(workStore, () => workUnitAsyncStorage.run(unitStore, fn));
}

function toetsTerugtest(cadans: "weekly" | "biweekly" | "monthly", r: Awaited<ReturnType<typeof draai>>) {
  const { nep, res, data, nieuw } = r;
  console.log(`  (status ${res.status}, ${nep.modelVerzoeken.length} modelaanroepen, ${nep.verzoeken.length} databaseverzoeken, ${r.ms} ms${data.analyse && (data.analyse as Rij).error ? `, fout: ${String((data.analyse as Rij).error).slice(0, 120)}` : ""})`);
  const prompts = nep.modelVerzoeken.map((b) => JSON.stringify(b.messages ?? b));
  check(`${cadans}: er gingen prompts naar het (nep)model`, prompts.length > 0);
  const merk = prompts.filter((p) => /NA_PEIL|na peil zoekterm|98765/.test(p));
  check(`${cadans} (a): geen merkteken van na P in een prompt`, merk.length === 0, merk.map((p) => (/.{0,80}(NA_PEIL|na peil zoekterm|98765).{0,80}/.exec(p) ?? [""])[0]).join(" || "));
  const datums = prompts.flatMap((p) => [...p.matchAll(/\d{4}-\d{2}-\d{2}/g)].map((m) => m[0])).filter((d) => naDatums.has(d));
  check(`${cadans} (b): geen datum van een rij na P in een prompt (${naDatums.size} bewaakt)`, datums.length === 0, [...new Set(datums)].join(", "));
  const schrijf = nep.schrijfacties();
  const verbruik = schrijf.filter((v) => v.methode === "POST" && v.tabel === "llm_usage");
  const rijenVerbruik = verbruik.flatMap((v) => (Array.isArray(v.body) ? v.body : [v.body]) as Rij[]);
  check(`${cadans} (c): alleen POST llm_usage bereikt de database`, schrijf.length === verbruik.length && verbruik.length > 0, schrijf.filter((v) => v.tabel !== "llm_usage").map((v) => `${v.methode} ${v.tabel}`).join(", "));
  check(`${cadans} (c): elke verbruiksrij is sop_type terugtest`, rijenVerbruik.every((x) => x.sop_type === "terugtest" && String(x.call_label).startsWith(`terugtest:${P}:`)), JSON.stringify(rijenVerbruik[0]));
  const zonderGrens: string[] = [];
  for (const v of nep.lezingen()) {
    const regel = regelVoor(v.tabel);
    if (!regel || !TIJD_SOORTEN.has(regel.soort)) continue;
    // De lezingen vóór de run (plafond, klant) gaan niet door de proxy en raken geen tijdtabel.
    for (const [op, kolom, waarde] of grensFilters(regel, G)) {
      if (!v.params.some(([k, w]) => k === kolom && w === `${op}.${waarde}`)) zonderGrens.push(`${v.tabel} mist ${kolom}=${op}.${waarde}`);
    }
  }
  check(`${cadans} (d): elke lezing op een tijdtabel draagt de grens`, zonderGrens.length === 0, [...new Set(zonderGrens)].join("; "));
  check(`${cadans} (e): 0 verzoeken naar Google`, !nep.overig.some((u) => /googleapis\.com|merchantapi|analyticsdata/.test(u)), nep.overig.join(", "));
  const bestand = nieuw.find((f) => f.startsWith(`${P}_${cadans}_`) && f.endsWith(".json"));
  const inhoud = bestand ? JSON.parse(readFileSync(join(MAP, K, bestand), "utf8")) as Record<string, unknown> : null;
  const opgevangen = (inhoud?.opgevangen ?? []) as Array<{ tabel: string; actie: string }>;
  check(`${cadans} (f): het bestand staat er, met peildatum, cadans, grenzen en de opgevangen analyse`,
    !!inhoud && inhoud.peildatum === P && inhoud.cadans === cadans && !!inhoud.grenzen && opgevangen.some((o) => o.tabel === "sop_analysis_output" && (o.actie === "insert" || o.actie === "upsert")),
    `${bestand ?? "geen bestand"} ${JSON.stringify(opgevangen.map((o) => o.tabel)).slice(0, 200)}`);
  if (cadans === "monthly") {
    // Juiste getallen komen heelhuids door de cijferpoort en in de opslag (review B1).
    const opgeslagen = JSON.stringify(opgevangen);
    check("monthly: een zin met juiste getallen passeert de cijferpoort heelhuids", opgeslagen.includes("Shopping Algemeen houdt een ROAS van 4x vast"), (/.{0,60}Shopping Algemeen.{0,80}/.exec(opgeslagen) ?? ["(niet gevonden)"])[0]);
  }
  check(`${cadans} (f): het antwoord noemt het bestand`, typeof data.bestand === "string" && String(data.bestand).startsWith(MAP));
  check(`${cadans} (g): niets geweigerd`, Array.isArray(data.geweigerd) && (data.geweigerd as unknown[]).length === 0, JSON.stringify(data.geweigerd));
  check(`${cadans}: geen generation_jobs in de database`, !nep.verzoeken.some((v) => v.tabel.startsWith("generation_job")));

  // Het opslagpad. Het nepmodel geeft een geldige extractie (weekly, biweekly) en geldige stappen
  // (monthly, tot voorbij de acceptatie), dus de run probeert weg te schrijven wat een klant ziet.
  // Alles hoort opgevangen te zijn en niets als verzoek bij de database aan te komen.
  const opg = opgevangen as Array<{ tabel: string; actie: string; rijen: Rij[] | null; filters: Array<[string, unknown[]]> }>;
  const heeft = (tabel: string, actie: string) => opg.some((o) => o.tabel === tabel && o.actie === actie);
  check(`${cadans}: de run kwam tot het opslaan (sop_insights, sop_recommendations, sop_tasks insert opgevangen)`,
    heeft("sop_insights", "insert") && heeft("sop_recommendations", "insert") && heeft("sop_tasks", "insert"), JSON.stringify(opg.map((o) => `${o.actie} ${o.tabel}`)));
  if (cadans !== "monthly") {
    const vervang = opg.filter((o) => o.actie === "update" && (o.tabel === "sop_recommendations" || o.tabel === "sop_tasks"));
    check(`${cadans}: het afsluiten van de vorige open punten (update vervangen) is opgevangen, voor beide tabellen`,
      vervang.length === 2 && vervang.every((o) => o.rijen?.[0]?.status === "vervangen" && o.filters.some(([m, a]) => m === "eq" && a[0] === "status" && a[1] === "open")), JSON.stringify(vervang));
    check(`${cadans}: sprint_hypotheses insert (nieuw voorstel) en agency_memory_events opgevangen`, heeft("sprint_hypotheses", "insert") && heeft("agency_memory_events", "insert"));
  }
  if (cadans === "weekly") {
    const del = opg.filter((o) => o.tabel === "sprint_hypotheses" && o.actie === "delete");
    check("weekly: sprint_hypotheses delete van de oude pending (h3) opgevangen", del.length === 1 && JSON.stringify(del[0].filters).includes("h3"), JSON.stringify(del));
  }
  const echteSchrijf = nep.schrijfacties();
  check(`${cadans}: geen PATCH of DELETE bij de database, en geen schrijfverzoek buiten llm_usage`,
    !echteSchrijf.some((v) => v.methode === "PATCH" || v.methode === "DELETE") && echteSchrijf.every((v) => v.tabel === "llm_usage"),
    echteSchrijf.filter((v) => v.tabel !== "llm_usage").map((v) => `${v.methode} ${v.tabel}`).join(", "));
  return { nep, data };
}

async function main() {
  console.log("T12. weekly als terugtest");
  const wr = await draai("weekly", true);
  const w = toetsTerugtest("weekly", wr);
  // Buiten een Next-verzoek gooit after() (zie T13). Een 200 betekent dus: de run kwam tot het eind
  // zonder after() (en dus zonder synthese) aan te roepen.
  check("weekly: 200 zonder after() (geen synthese in een terugtest)", wr.res.status === 200, String(wr.res.status));
  check("weekly: GET op ads_search_terms_wasteful met de maandgrens", w.nep.lezingen("ads_search_terms_wasteful").every((v) => v.params.some(([k, x]) => k === "week_start" && x === `lt.${G.maandVoor}`)) && w.nep.lezingen("ads_search_terms_wasteful").length > 0);

  console.log("\nT12. biweekly als terugtest");
  const br = await draai("biweekly", true);
  toetsTerugtest("biweekly", br);
  check("biweekly: 200 zonder after()", br.res.status === 200, String(br.res.status));

  console.log("\nT12. monthly als terugtest");
  const mr = await draai("monthly", true);
  const m = toetsTerugtest("monthly", mr);
  check("monthly: 200, dus voorbij de acceptatie en persistMonthlyStructuredData", mr.res.status === 200, String(mr.res.status));
  check("monthly: geen lezing van merchant_product_snapshots (Merchant-sync overgeslagen)", m.nep.lezingen("merchant_product_snapshots").length === 0);
  check("monthly: geen lezing van analysis_prepared_context (de cache)", m.nep.lezingen("analysis_prepared_context").length === 0);
  check("monthly: de melding over Merchant staat in de uitvoer", ((m.data.meldingen ?? []) as string[]).some((x) => /Merchant/.test(x)), JSON.stringify(m.data.meldingen));

  console.log("\nT12. een job_id uit de body wordt geweigerd");
  {
    const nep = maakNepFetch({ supabaseUrl: "http://nep-supabase.test", rijen });
    globalThis.fetch = nep.fetch;
    const { POST } = await import("../../app/api/analysis/weekly/route");
    const res = await POST(new NextRequest("http://localhost/api/analysis/weekly", {
      method: "POST", headers: { "content-type": "application/json", authorization: "Bearer s" },
      body: JSON.stringify({ client_id: K, channel: "google_ads", peildatum: P, job_id: "../x" }),
    }));
    check("job_id \"../x\": 400, geen modelaanroep", res.status === 400 && nep.modelVerzoeken.length === 0);
    // Zonder het geheim gaat de route naar vereisPlatform, dat de sessie uit cookies() leest. Buiten
    // een Next-verzoek gooit cookies(); binnen een verzoek is het 401/403 (T10 toetst dat met deps).
    // Hier telt: hij komt er niet langs (O1_AUTH_ENFORCED=false helpt niet) en er draait niets.
    let zonderStatus: number | string;
    try {
      const zonder = await POST(new NextRequest("http://localhost/api/analysis/weekly", {
        method: "POST", headers: { "content-type": "application/json", authorization: "Bearer fout" },
        body: JSON.stringify({ client_id: K, channel: "google_ads", peildatum: P }),
      }));
      zonderStatus = zonder.status;
    } catch (e) {
      zonderStatus = /cookies/.test(String(e)) ? "cookies() buiten een verzoek" : String(e);
    }
    check("zonder het CRON_SECRET: naar vereisPlatform (401/403), geen modelaanroep, geen databaseschrijfactie",
      (zonderStatus === 401 || zonderStatus === 403 || zonderStatus === "cookies() buiten een verzoek") && nep.modelVerzoeken.length === 0 && nep.schrijfacties().length === 0, String(zonderStatus));

    // Regel 1 van begin tot eind: een INGELOGDE bureau-admin (rol admin, dus wel analysis:run) die
    // geen platformbeheerder is. De route draait binnen een nagebootst Next-verzoek met een echte
    // sessiecookie; getAuthUser leest de gebruiker via /auth/v1/user en de rol uit de (nep)database.
    // Verwacht: 403 van vereisPlatform, geen modelaanroep, geen schrijfverzoek. Als controle draait
    // dezelfde sessie met de gebruiker in platform_beheerders: dan komt hij er wel langs (geen 401/403),
    // zodat de 403 hierboven niet uit een kapotte sessie komt.
    for (const platform of [false, true]) {
      const gebruiker = { id: "00000000-0000-4000-8000-00000000ad01", email: "admin@bureau.test" };
      const db = {
        ...rijen,
        user_roles: [{ user_id: gebruiker.id, role: "admin" }],
        user_agencies: [{ user_id: gebruiker.id, agency_id: "bureau-1" }],
        user_clients: [],
        platform_beheerders: platform ? [{ user_id: gebruiker.id }] : [],
      };
      const nepSessie = maakNepFetch({ supabaseUrl: "http://nep-supabase.test", rijen: db, authGebruiker: gebruiker, openrouter: (body) => NEP_MODEL_ANTWOORD(nepModel(body)) });
      globalThis.fetch = nepSessie.fetch;
      process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = "anon";
      const res = await alsIngelogd(gebruiker, () => POST(new NextRequest("http://localhost/api/analysis/weekly", {
        method: "POST", headers: { "content-type": "application/json" },
        body: JSON.stringify({ client_id: K, channel: "google_ads", peildatum: P }),
      })));
      delete process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
      const sessieGelezen = nepSessie.lezingen("user_roles").length > 0 && nepSessie.lezingen("platform_beheerders").length > 0;
      if (!platform) {
        const tekst = await res.clone().text();
        check("ingelogde bureau-admin (analysis:run, geen platformbeheerder) met peildatum: 403 van vereisPlatform",
          res.status === 403 && sessieGelezen && /platform/i.test(tekst), `${res.status} ${tekst.slice(0, 120)} sessie gelezen: ${sessieGelezen}`);
        check("bureau-admin: geen modelaanroep en geen schrijfverzoek", nepSessie.modelVerzoeken.length === 0 && nepSessie.schrijfacties().length === 0,
          `${nepSessie.modelVerzoeken.length} model, ${nepSessie.schrijfacties().map((v) => `${v.methode} ${v.tabel}`).join(", ")}`);
      } else {
        check("controle: dezelfde sessie als platformbeheerder komt langs de toegang (geen 401/403)", res.status !== 401 && res.status !== 403 && sessieGelezen, String(res.status));
      }
    }

    const meta = await POST(new NextRequest("http://localhost/api/analysis/weekly", {
      method: "POST", headers: { "content-type": "application/json", authorization: "Bearer s" },
      body: JSON.stringify({ client_id: K, channel: "meta_ads", peildatum: P }),
    }));
    check("meta_ads met peildatum: 400", meta.status === 400);
  }

  console.log("\nT13. weekly ZONDER peildatum (ongewijzigd gedrag)");
  {
    // Dezelfde database, plus weekrijen tot vandaag: zonder recente week stopt de weekly met 409.
    const recent = [21, 14, 7].map((n) => maandagVan(daysAgo(n)));
    const r = await draai("weekly", false, { ...rijen, ads_account_weekly: [...rijen.ads_account_weekly, ...recent.map((week_start) => ({ client_id: K, week_start, ...metriek(false) }))] });
    console.log(`  (status ${r.res.status}${r.data.error ? `: ${String(r.data.error).slice(0, 120)}` : ""}; zie de kop: het foutpad is hier niet de toets)`);
    check("de run eindigt op een bekend pad (200, of 500/502 met een foutmelding)", r.res.status === 200 || ((r.res.status === 500 || r.res.status === 502) && typeof r.data.error === "string"), String(r.res.status));
    const schrijf = r.nep.schrijfacties();
    check("schrijfverzoeken naar sop_analysis_output", schrijf.some((v) => v.tabel === "sop_analysis_output"));
    const verbruik = schrijf.filter((v) => v.tabel === "llm_usage").flatMap((v) => (Array.isArray(v.body) ? v.body : [v.body]) as Rij[]);
    check("llm_usage.sop_type = weekly", verbruik.length > 0 && verbruik.every((x) => x.sop_type === "weekly"), JSON.stringify(verbruik[0]));
    const st = r.nep.lezingen("ads_search_terms_wasteful");
    check("GET op ads_search_terms_wasteful zonder week_start=lt.", st.length > 0 && st.every((v) => !v.params.some(([k, x]) => k === "week_start" && x.startsWith("lt."))));
    check("geen bestand in TERUGTEST_MAP", r.nieuw.length === 0, r.nieuw.join(","));
  }

  console.log(`\n${passed} passed, ${failed} failed`);
  process.exit(failed > 0 ? 1 : 0);
}

main().catch((e) => { console.error(e); process.exit(1); });
