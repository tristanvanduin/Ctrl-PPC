// T5-T8 (docs/terugtest.md): de terugtestclient tegen een nagebootste PostgREST, met een ECHTE
// supabase-js-client. T5 het grensparam per soort en wat gooit; T6 rijen op en net over de grens, ook
// met de letterlijke selects uit de routes (zonder eigen datumgrens, en zonder de kolommen die de
// terugrol nodig heeft); T7 opgevangen schrijfacties (0 verzoeken); T8 llm_usage gaat echt, als
// terugtest gelabeld. Plus de budgetrem (max_euro) en het afwachten van lopend verbruik.
//
// Draaien: tsx lib/terugtest/__terugtest_client_test.ts

import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { maakNepFetch, NEP_MODEL_ANTWOORD } from "./__nep_postgrest";
import { recordUsage, vergeetKolommen113 } from "@/lib/analysis/o2-targets-cost";
import { callOpenRouter } from "@/lib/analysis/openrouter-client";
import { maakTerugtestClient, TerugtestFout } from "./client";
import { metTerugtest, nieuweTerugtest } from "./context";
import { terugtestVoorModelaanroep, TerugtestBudgetFout } from "./actief";
import { draaiTerugtest } from "./run";

let passed = 0, failed = 0;
const check = (name: string, cond: boolean, detail = "") => {
  if (cond) { passed++; console.log(`  PASS  ${name}`); }
  else { failed++; console.log(`  FAIL  ${name}  ${detail}`); }
};

const URL_NEP = "http://nep-supabase.test";
const K = "gads-1234567890";
const P = "2026-03-02";

// T6: per tijdtabel een rij op de grens en een net erover. Het merkteken NA zit alleen op de tweede.
const paar = (kolom: string, op: string, na: string, extra: Record<string, unknown> = {}) => [
  { client_id: K, [kolom]: op, merk: "VOOR", campaign_name: "Merk", cost: 1, ...extra },
  { client_id: K, [kolom]: na, merk: "NA", campaign_name: "NA_PEIL", cost: 98765.43, ...extra },
];
const rijen: Record<string, Array<Record<string, unknown>>> = {
  ads_campaign_daily: paar("date", "2026-03-01", "2026-03-02"),
  ads_account_weekly: paar("week_start", "2026-02-23", "2026-03-02"),
  ads_account_monthly: paar("month", "2026-02-01", "2026-03-01"),
  ads_campaign_yoy: paar("month", "2026-02-01", "2026-03-01"),
  ads_search_terms_wasteful: paar("week_start", "2026-02-01", "2026-03-01", { search_term: "x", term_status: "ADDED" }),
  ads_ad_schedule_performance: paar("period_end", "2026-03-01", "2026-03-02"),
  ads_change_history: paar("change_datetime", "2026-03-01T22:59:59Z", "2026-03-01T23:00:00Z"),
  sop_analysis_output: [
    { client_id: K, analysis_date: "2026-03-01", created_at: "2026-03-01T06:00:00Z", merk: "VOOR", output: "oud" },
    { client_id: K, analysis_date: "2026-03-02", created_at: "2026-03-02T06:00:00Z", merk: "NA", output: "NA_PEIL_ANALYSE" },
    { client_id: K, analysis_date: "2026-02-20", created_at: "2026-03-05T06:00:00Z", merk: "NA", output: "later opnieuw opgeslagen" },
  ],
  ads_negative_keywords: paar("synced_at", "2026-03-01T22:00:00Z", "2026-04-16T05:00:00Z"),
  client_sync_status: paar("updated_at", "2026-03-01T22:00:00Z", "2026-04-16T05:00:00Z"),
  ads_campaign_monthly: [
    { client_id: K, month: "2026-02-01", campaign_id: "1", campaign_name: "Merk", cost: 10, campaign_status: "ENABLED", created_at: "2026-02-03T05:00:00Z", merk: "VOOR" },
    { client_id: K, month: "2026-01-01", campaign_id: "1", campaign_name: "Merk", cost: 10, campaign_status: "PAUSED", created_at: "2026-04-16T05:00:00Z", merk: "VOOR" },
    { client_id: K, month: "2026-03-01", campaign_id: "9", campaign_name: "NA_PEIL", cost: 98765.43, created_at: "2026-04-16T05:00:00Z", merk: "NA" },
  ],
  ads_campaign_metadata: [
    { client_id: K, campaign_id: "1", campaign_name: "Merk", campaign_type: "SEARCH", budget_amount: 77, budget_type: "DAILY", bidding_strategy: "MAXIMIZE_CONVERSIONS", serving_status: "SERVING", updated_at: "2026-04-16T05:00:00Z" },
    { client_id: K, campaign_id: "9", campaign_name: "NA_PEIL_META", campaign_type: "SEARCH", budget_amount: 98765.43, updated_at: "2026-04-16T05:00:00Z" },
  ],
  ads_campaign_impression_share: [
    { client_id: K, month: "2026-02-01", campaign_name: "Merk", search_impression_share: 0.4, daily_budget: 98765.43, budget_utilization: 0.9, created_at: "2026-02-10T05:00:00Z" },
  ],
  sprint_hypotheses: [
    { client_id: K, hypothesis: "h1", status: "completed", source: "weekly", ice_total: 5, outcome: "geslaagd", result_met: true, learning: "les", accepted_at: "2026-01-10T10:00:00Z", decided_at: null, evaluated_at: "2026-02-15T10:00:00Z", created_at: "2026-01-05T10:00:00Z" },
    { client_id: K, hypothesis: "h2", status: "accepted", source: "weekly", ice_total: 5, outcome: null, result_met: null, learning: null, accepted_at: "2026-03-10T10:00:00Z", decided_at: null, evaluated_at: null, created_at: "2026-02-05T10:00:00Z" },
  ],
  sop_tasks: [
    { client_id: K, sop_type: "monthly", analysis_date: "2026-02-03", created_at: "2026-02-03T06:00:00Z", title: "m", status: "vervangen" },
    { client_id: K, sop_type: "weekly", analysis_date: "2026-02-16", created_at: "2026-02-16T06:00:00Z", title: "w2", status: "afgerond" },
    { client_id: K, sop_type: "weekly", analysis_date: "2026-02-09", created_at: "2026-02-09T06:00:00Z", title: "w1", status: "open" },
  ],
  client_reports: [
    { client_id: K, report_month: 1, report_year: 2026, report_date: "2026-02-01", status: "final", created_at: "2026-02-01T10:00:00Z", updated_at: "2026-03-20T10:00:00Z" },
  ],
  accounts: [{ client_id: K, agency_id: "bureau-1", external_id: "1234567890" }],
};

const nep = maakNepFetch({ supabaseUrl: URL_NEP, rijen });
const echt = createClient(URL_NEP, "x", { global: { fetch: nep.fetch }, auth: { persistSession: false, autoRefreshToken: false } }) as SupabaseClient;
const params = (i: number) => nep.verzoeken[i]?.params ?? [];
const heeftParam = (i: number, k: string, v: string) => params(i).some(([a, b]) => a === k && b === v);

async function main() {
  const ctx = nieuweTerugtest({ peildatum: P, cadans: "weekly", clientId: K, jobId: "j1" });
  const db = maakTerugtestClient(echt, ctx);

  console.log("T5. het grensparam per soort");
  const verwacht: Array<[string, string, Array<[string, string]>]> = [
    ["ads_campaign_daily", "date", [["date", "lte.2026-03-01"]]],
    ["ads_account_weekly", "week_start", [["week_start", "lte.2026-02-23"]]],
    ["ads_account_monthly", "month", [["month", "lt.2026-03-01"]]],
    ["ads_ad_schedule_performance", "period_end", [["period_end", "lte.2026-03-01"]]],
    ["ads_change_history", "change_datetime", [["change_datetime", "lt.2026-03-02T00:00:00+01:00"]]],
    ["sop_analysis_output", "output", [["analysis_date", "lt.2026-03-02"], ["created_at", "lt.2026-03-02T00:00:00+01:00"]]],
    ["client_settings", "client_id", []],
    ["llm_usage", "id", []],
  ];
  for (const [tabel, kolom, filters] of verwacht) {
    const voor = nep.verzoeken.length;
    await db.from(tabel).select(kolom).eq("client_id", K);
    const i = voor;
    const grensParams = params(i).filter(([k]) => k !== "select" && k !== "client_id");
    check(`${tabel}: ${filters.map((f) => f.join("=")).join(" & ") || "geen grens"}`,
      nep.verzoeken.length === voor + 1 && filters.every(([k, v]) => heeftParam(i, k, v)) && grensParams.length === filters.length,
      JSON.stringify(params(i)));
  }
  const voorOpvang = nep.verzoeken.length;
  const jobs = await db.from("generation_jobs").select("*").eq("id", "x").maybeSingle();
  const jobsLijst = await db.from("generation_jobs").select("*");
  check("opvang: GEEN verzoek, leeg resultaat", nep.verzoeken.length === voorOpvang && jobs.data === null && Array.isArray(jobsLijst.data) && jobsLijst.data.length === 0);

  console.log("\nT5. wat gooit");
  const gooit = async (naam: string, f: () => unknown) => {
    let fout: unknown = null;
    try { await f(); } catch (e) { fout = e; }
    check(naam, fout instanceof TerugtestFout, String(fout));
  };
  await gooit("onbekende tabel lezen", () => db.from("onbekend").select("*"));
  await gooit("onbekende tabel insert", () => db.from("onbekend").insert({ a: 1 }));
  await gooit("fact_core lezen", () => db.from("fact_core").select("*"));
  await gooit("meta_ads lezen", () => db.from("meta_ads").select("*"));
  check("geweigerd bijgehouden", ctx.geweigerd.some((g) => g.includes("onbekend")) && ctx.geweigerd.some((g) => g.includes("fact_core")) && ctx.geweigerd.some((g) => g.includes("meta_ads")), JSON.stringify(ctx.geweigerd));
  await gooit("rpc", () => db.rpc("x"));
  await gooit("storage.from", () => db.storage.from("b"));
  await gooit("schema", () => db.schema("y"));
  await gooit("embed op sop_tasks", () => db.from("sop_tasks").select("*, accounts(name)"));
  let embedFout: unknown = null;
  try { await db.from("agency_memory_events").select("event_type, sprint_hypotheses(source)").eq("client_id", K); } catch (e) { embedFout = e; }
  check("toegestane embed op agency_memory_events mag", embedFout === null, String(embedFout));

  console.log("\nT6. op en net over de grens (gewone en letterlijke route-selects)");
  const merken = async (tabel: string, q: PromiseLike<{ data: unknown }>) => {
    const { data } = await q;
    const r = (data ?? []) as Array<Record<string, unknown>>;
    check(`${tabel}: VOOR door, NA niet`, r.some((x) => x.merk === "VOOR") && !r.some((x) => x.merk === "NA"), JSON.stringify(r));
  };
  for (const t of ["ads_campaign_daily", "ads_account_weekly", "ads_account_monthly", "ads_ad_schedule_performance", "ads_change_history", "sop_analysis_output", "ads_negative_keywords", "client_sync_status"]) {
    await merken(t, db.from(t).select("*").eq("client_id", K));
  }
  // weekly r. 87-88: zonder datumgrens.
  await merken("ads_search_terms_wasteful (weekly-select)", db.from("ads_search_terms_wasteful").select("*").eq("client_id", K)
    .order("week_start", { ascending: false }).order("cost", { ascending: false }).limit(500));
  // monthly: .lte("month", periodEnd) zonder ondergrens; periodEnd ligt in een terugtest vóór P, maar de proxy moet ook zonder.
  await merken("ads_campaign_yoy (alleen lte)", db.from("ads_campaign_yoy").select("*").eq("client_id", K).lte("month", "2026-12-31"));
  // monthly r. ~2091: zonder grens.
  await merken("ads_ad_schedule_performance (monthly-select)", db.from("ads_ad_schedule_performance").select("*").eq("client_id", K));
  const zoekterm = await db.from("ads_search_terms_wasteful").select("*").eq("client_id", K);
  check("term_status leeg", ((zoekterm.data ?? []) as Array<Record<string, unknown>>).every((r) => r.term_status === null));

  // weekly r. 98, letterlijk: geen updated_at, geen campaign_id in de select.
  const meta = await db.from("ads_campaign_metadata").select("campaign_name, campaign_type, budget_amount, budget_type, bidding_strategy, serving_status").eq("client_id", K);
  const metaRijen = (meta.data ?? []) as Array<Record<string, unknown>>;
  check("metadata: campagne van na P weg, bekende blijft met type", metaRijen.length === 1 && metaRijen[0].campaign_name === "Merk" && metaRijen[0].campaign_type === "SEARCH", JSON.stringify(metaRijen));
  check("metadata: budget van na P leeg", metaRijen[0]?.budget_amount === null && metaRijen[0]?.bidding_strategy === null);
  check("metadata: toegevoegde kolommen weer weg", metaRijen.every((r) => !("updated_at" in r) && !("campaign_id" in r)), JSON.stringify(metaRijen));

  // weekly r. 104-106, letterlijk: created_at niet in de select; budget van na P (rij met created_at vóór P).
  const is = await db.from("ads_campaign_impression_share")
    .select("campaign_name, month, search_impression_share, search_budget_lost_is, search_rank_lost_is, daily_budget, budget_utilization")
    .eq("client_id", K).order("month", { ascending: false }).limit(60);
  const isRij = ((is.data ?? []) as Array<Record<string, unknown>>)[0];
  check("impression share: budget leeg ook met created_at vóór P", isRij?.daily_budget === null && isRij?.budget_utilization === null && isRij?.search_impression_share === 0.4, JSON.stringify(isRij));

  // campaign_status op een maandrij die na P gesynct is; created_at niet geselecteerd.
  const cm = await db.from("ads_campaign_monthly").select("campaign_name, month, campaign_status, cost").eq("client_id", K).order("month");
  const cmRijen = (cm.data ?? []) as Array<Record<string, unknown>>;
  check("campagnemaanden: maart weg, status van na P leeg, created_at niet in het resultaat",
    cmRijen.length === 2 && cmRijen[0].campaign_status === null && cmRijen[1].campaign_status === "ENABLED" && cmRijen.every((r) => !("created_at" in r)), JSON.stringify(cmRijen));

  // client-memory.ts r. 80, letterlijk.
  const hyp = await db.from("sprint_hypotheses").select("hypothesis, status, source, ice_total, outcome, result_met, learning, created_at").eq("client_id", K).order("created_at", { ascending: false });
  const hRijen = (hyp.data ?? []) as Array<Record<string, unknown>>;
  const h1 = hRijen.find((r) => r.hypothesis === "h1");
  const h2 = hRijen.find((r) => r.hypothesis === "h2");
  check("hypothese geaccepteerd en geëvalueerd vóór P: ongewijzigd", h1?.status === "completed" && h1?.outcome === "geslaagd" && h1?.learning === "les", JSON.stringify(h1));
  check("hypothese geaccepteerd na P: pending", h2?.status === "pending", JSON.stringify(h2));
  check("toegevoegde kolommen weer weg", hRijen.every((r) => !("accepted_at" in r) && !("evaluated_at" in r)));

  // prior-tasks.ts r. 116-124, letterlijk: sop_type niet in de select, wel gefilterd.
  const taken = await db.from("sop_tasks").select("title, status, affected_campaign, affected_adgroup, affected_keyword, analysis_date")
    .eq("client_id", K).lt("analysis_date", P).in("sop_type", ["weekly", "biweekly", "monthly"]).order("analysis_date", { ascending: false });
  const tRijen = (taken.data ?? []) as Array<Record<string, unknown>>;
  const st = (t: string) => tRijen.find((r) => r.title === t)?.status;
  check("taken: per sop_type herberekend (monthly blijft open naast een latere weekly)", st("m") === "open" && st("w2") === "open" && st("w1") === "vervangen", JSON.stringify(tRijen));
  check("taken: sop_type weer uit het resultaat", tRijen.every((r) => !("sop_type" in r)));

  // client-memory.ts r. 62, letterlijk: updated_at niet in de select.
  const rap = await db.from("client_reports").select("report_month, report_year, status, report_date").eq("client_id", K).order("report_date", { ascending: false });
  check("rapport bijgewerkt na P: draft", ((rap.data ?? []) as Array<Record<string, unknown>>)[0]?.status === "draft", JSON.stringify(rap.data));

  let headFout: unknown = null;
  try { await db.from("ads_dimension_availability").select("*", { count: "exact", head: true }); } catch (e) { headFout = e; }
  check("head/count op een tabel die rijen weghaalt: gooit", headFout instanceof TerugtestFout);

  console.log("\nT7. schrijfacties opgevangen");
  const voorSchrijven = nep.verzoeken.length;
  ctx.opvang.length = 0;
  const a = await db.from("sop_insights").insert([{ title: "a" }, { title: "b" }]).select("id");
  const b = await db.from("sop_analysis_output").upsert({ section: "full", output: "x" }, { onConflict: "client_id,sop_type,analysis_date,section" }).select("id, created_at").maybeSingle();
  const c = await db.from("sop_tasks").update({ status: "vervangen" }).eq("client_id", K).eq("sop_type", "weekly").not("id", "in", "(a,b)");
  const d = await db.from("sprint_hypotheses").delete().in("id", ["1", "2"]);
  const aRijen = (a.data ?? []) as Array<{ id?: string }>;
  check("insert.select: ids gevuld", aRijen.length === 2 && aRijen.every((r) => typeof r.id === "string" && r.id.length > 10));
  const bRij = b.data as { id?: string; created_at?: string } | null;
  check("upsert.select.maybeSingle: object met id en created_at", !!bRij?.id && !!bRij?.created_at, JSON.stringify(b.data));
  check("update: data null, error null", c.data === null && c.error === null);
  check("delete: data null, error null", d.data === null && d.error === null);
  check("ctx.opvang: vier regels met tabel, actie, rijen en filters",
    ctx.opvang.length === 4 && ctx.opvang[2].tabel === "sop_tasks" && ctx.opvang[2].actie === "update" && ctx.opvang[2].filters.some(([m]) => m === "not") && ctx.opvang[3].actie === "delete" && ctx.opvang[0].rijen?.length === 2,
    JSON.stringify(ctx.opvang.map((o) => [o.tabel, o.actie, o.filters.length])));
  check("nep-PostgREST ontving 0 verzoeken", nep.verzoeken.length === voorSchrijven);

  console.log("\nT8. llm_usage gaat echt, als terugtest");
  const voorVerbruik = nep.verzoeken.length;
  await db.from("llm_usage").insert({ sop_type: "weekly", call_label: "weekly-step-1-x", cost_eur: 0.012, kosten_bron: "openrouter", agency_id: "bureau-1" });
  const post = nep.verzoeken.slice(voorVerbruik);
  const rij = (Array.isArray(post[0]?.body) ? (post[0].body as Array<Record<string, unknown>>)[0] : post[0]?.body) as Record<string, unknown> | undefined;
  check("precies één POST /rest/v1/llm_usage", post.length === 1 && post[0].methode === "POST" && post[0].tabel === "llm_usage");
  check("sop_type terugtest en call_label met peildatum", rij?.sop_type === "terugtest" && rij?.call_label === "terugtest:2026-03-02:weekly-step-1-x" && rij?.agency_id === "bureau-1", JSON.stringify(rij));
  check("ctx.kosten.eur = 0.012", Math.abs(ctx.kosten.eur - 0.012) < 1e-9 && ctx.kosten.aanroepen === 1 && ctx.kosten.schattingen === 0, JSON.stringify(ctx.kosten));

  console.log("\nT8. een mislukte llm_usage-insert telt niet; de herhaling van recordUsage telt één keer");
  {
    // De eerste insert faalt zoals zonder migratie 113 (ontbrekende kolom); recordUsage schrijft dan
    // dezelfde aanroep opnieuw zonder die kolommen. Eén aanroep van 1 USD hoort één keer te tellen.
    const nepF = maakNepFetch({ supabaseUrl: URL_NEP, rijen: { accounts: [{ client_id: K, agency_id: "bureau-1" }] } });
    let eersteGeweigerd = false;
    const faalEerst = (async (invoer: string | URL | Request, init?: RequestInit) => {
      const url = typeof invoer === "string" ? invoer : invoer instanceof URL ? invoer.toString() : invoer.url;
      if (!eersteGeweigerd && url.includes("/rest/v1/llm_usage") && (init?.method ?? "GET").toUpperCase() === "POST") {
        eersteGeweigerd = true;
        return new Response(JSON.stringify({ code: "PGRST204", message: "Could not find the 'niveau' column of 'llm_usage' in the schema cache", details: null, hint: null }), { status: 400, headers: { "content-type": "application/json" } });
      }
      return nepF.fetch(invoer, init);
    }) as typeof fetch;
    const echtF = createClient(URL_NEP, "x", { global: { fetch: faalEerst }, auth: { persistSession: false } }) as SupabaseClient;
    const ctxF = nieuweTerugtest({ peildatum: P, cadans: "weekly", clientId: K, jobId: "jf" });
    vergeetKolommen113();
    await metTerugtest(ctxF, () => recordUsage(maakTerugtestClient(echtF, ctxF), {
      runKey: "jf", clientId: K, agencyId: "bureau-1", sopType: "weekly", stepLabel: "weekly-step-1", model: "nep/antwoord-1", promptTokens: 10, completionTokens: 5, kostenUsd: 1,
    } as never));
    vergeetKolommen113();
    const posts = nepF.verzoeken.filter((v) => v.methode === "POST" && v.tabel === "llm_usage").length;
    check("de herhaalde insert landde (1 POST bij de database na de weigering)", eersteGeweigerd && posts === 1, `${eersteGeweigerd} ${posts}`);
    check("ctx.kosten telt die aanroep één keer (1 USD ≈ € 0,93), niet twee keer", ctxF.kosten.aanroepen === 1 && Math.abs(ctxF.kosten.eur - 1 / 1.08) < 1e-4, JSON.stringify(ctxF.kosten));
  }
  {
    // Een insert die helemaal faalt, telt niet in het rapport (hij staat ook niet in llm_usage).
    const altijdFout = (async () => new Response(JSON.stringify({ code: "42501", message: "geweigerd", details: null, hint: null }), { status: 403, headers: { "content-type": "application/json" } })) as typeof fetch;
    const echtA = createClient(URL_NEP, "x", { global: { fetch: altijdFout }, auth: { persistSession: false } }) as SupabaseClient;
    const ctxA = nieuweTerugtest({ peildatum: P, cadans: "weekly", clientId: K, jobId: "ja" });
    const { error } = await maakTerugtestClient(echtA, ctxA).from("llm_usage").insert({ sop_type: "weekly", call_label: "x", cost_eur: 0.5, kosten_bron: "openrouter" });
    check("een geweigerde insert: fout terug, 0 aanroepen en € 0 in ctx.kosten", !!error && ctxA.kosten.aanroepen === 0 && ctxA.kosten.eur === 0, JSON.stringify(ctxA.kosten));
  }

  console.log("\nBudgetrem telt het modelantwoord meteen, niet pas bij de llm_usage-insert");
  {
    // Twee aanroepen van callOpenRouter achter elkaar, ZONDER llm_usage-insert ertussen (zoals
    // runStep met zijn fire-and-forget recordUsage die nog op het bureau wacht). De eerste kost
    // 0,02 USD (≈ € 0,0185) en zit al boven max_euro 0,01: de tweede mag niet meer starten.
    const nepM = maakNepFetch({ supabaseUrl: URL_NEP, rijen: {}, openrouter: () => ({ ...NEP_MODEL_ANTWOORD("ok"), usage: { prompt_tokens: 10, completion_tokens: 5, total_tokens: 15, cost: 0.02 } }) });
    const vorigeFetch = globalThis.fetch;
    globalThis.fetch = nepM.fetch;
    process.env.LLM_BASE_URL = "https://openrouter.ai/api/v1";
    const ctxM = nieuweTerugtest({ peildatum: P, cadans: "weekly", clientId: K, jobId: "jm", maxEuro: 0.01 });
    let tweede: unknown = null;
    await metTerugtest(ctxM, async () => {
      await callOpenRouter({ apiKey: "x", systemPrompt: "s", userMessage: "u", model: "nep/antwoord-1", label: "rem-1" });
      try { await callOpenRouter({ apiKey: "x", systemPrompt: "s", userMessage: "u", model: "nep/antwoord-1", label: "rem-2" }); } catch (e) { tweede = e; }
    });
    globalThis.fetch = vorigeFetch;
    check("na een antwoord van € 0,0185 (grens € 0,01) start de tweede aanroep niet, ook zonder llm_usage-insert",
      nepM.modelVerzoeken.length === 1 && tweede instanceof TerugtestBudgetFout && ctxM.kosten.aanroepen === 0, `${nepM.modelVerzoeken.length} modelverzoeken, ${String(tweede)}, remEur ${ctxM.remEur}`);
  }

  console.log("\nBudgetrem (max_euro): stopt vóór de volgende modelaanroep");
  const rem = nieuweTerugtest({ peildatum: P, cadans: "weekly", clientId: K, jobId: "j2", maxEuro: 0.01 });
  let aanroepen = 0;
  let remFout: unknown = null;
  await metTerugtest(rem, async () => {
    const dbRem = maakTerugtestClient(echt, rem);
    try {
      for (let i = 0; i < 5; i += 1) {
        terugtestVoorModelaanroep();
        aanroepen += 1;
        await dbRem.from("llm_usage").insert({ sop_type: "weekly", call_label: `stap-${i}`, cost_eur: 0.006, kosten_bron: "openrouter" });
      }
    } catch (e) { remFout = e; }
  });
  check("na twee aanroepen van 0,006 (0,012 >= 0,01) geen derde", aanroepen === 2 && remFout instanceof TerugtestBudgetFout, `${aanroepen} ${String(remFout)}`);

  console.log("\nLopend verbruik telt mee, ook als het pas na voerUit landt");
  const nep2 = maakNepFetch({ supabaseUrl: URL_NEP, rijen: { accounts: [{ client_id: K, agency_id: "b" }] } });
  const echt2 = createClient(URL_NEP, "x", { global: { fetch: nep2.fetch }, auth: { persistSession: false } }) as SupabaseClient;
  const map = `/tmp/terugtest-client-test-${process.pid}`;
  process.env.TERUGTEST_MAP = map;
  const antwoord = await draaiTerugtest({
    supabase: echt2, peildatum: P, cadans: "weekly", clientId: K, jobId: "abc-1",
    voerUit: async (db2) => {
      // Zoals `void recordUsage(...)`: eerst een lezing, pas daarna de insert, niet afgewacht.
      void (async () => {
        await db2.from("accounts").select("agency_id").eq("client_id", K).maybeSingle();
        await db2.from("llm_usage").insert({ sop_type: "weekly", call_label: "laat", cost_eur: 0.5, kosten_bron: "openrouter" });
      })();
      return Response.json({ ok: true });
    },
    schrijfBestand: async () => {},
  });
  const uit = await antwoord.json() as { kosten: { eur: number; aanroepen: number } };
  check("de late insert staat in de kosten", uit.kosten.aanroepen === 1 && Math.abs(uit.kosten.eur - 0.5) < 1e-9, JSON.stringify(uit.kosten));

  console.log(`\n${passed} passed, ${failed} failed`);
  if (failed > 0) process.exit(1);
}

main().catch((e) => { console.error(e); process.exit(1); });
