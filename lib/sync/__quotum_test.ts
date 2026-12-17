// Het dagquotum van Google Ads (lib/sync/quotum.ts, lib/sync/cron-google.ts): de nachtsync draait na de
// reset, en een leeg quotum stopt de ronde in plaats van elke volgende klant een failed-run te laten
// schrijven. De echte syncClient tegen een nagebootste API die na k klanten 429 geeft, plus FakeSupabase.
// Geen netwerk, geen database.
// Draaien: tsx --tsconfig ./tsconfig.json lib/sync/__quotum_test.ts

import { readFileSync } from "node:fs";
import { join } from "node:path";
import { FakeSupabase } from "../decision/__fake_supabase";
import { installeerNepFetch, wisKanaalEnv, maakCheck, type NepVerzoek, type NepAntwoord } from "./__nep_api";
import { syncClient } from "./orchestrator";
import { draaiGoogleRonde, type GoogleKlantUitkomst } from "./cron-google";
import { GOOGLE_GELIJKTIJDIG } from "./cron-planning";
import {
  dagquotumOp, eersteDagquotum, quotumMelding, cronQuotumZin, noteerQuotumUitgesteld, NACHTSYNC_SCHEMA, QUOTUM_OP, quotumDagStart,
} from "./quotum";
import { sindsLokaleMiddernachtMs, NACHT_VAN_UUR, NACHT_TOT_UUR } from "./nacht-tijdzone";
import { toegangsfout } from "./toegangsfout";
import { badgeToestand, herrekendeFreshness } from "./badge-toestand";
import { checkDataFreshness } from "./freshness";
import { syncAntwoordStatus, syncKnopUitkomst, quotumStoptReeks } from "./sync-knop";
import { googleAdsHttpFout, foutKern } from "../api/google-ads-fout";
import { DAGSYNC_MOMENT } from "../tenancy/google-accountkeuze-tekst";

const { check, uitslag } = maakCheck();
const bron = (p: string) => readFileSync(join(process.cwd(), p), "utf8");

const TOKEN = "https://oauth2.googleapis.com/token";
const FAILURE = "type.googleapis.com/google.ads.googleads.v23.errors.GoogleAdsFailure";

/** De 429 zoals Google hem op 8 december 2026 gaf (melding letterlijk uit sync_runs), met QuotaErrorDetails. */
function quotumAntwoord(scope = "DEVELOPER"): NepAntwoord {
  return {
    status: 429,
    json: [{ error: {
      code: 429, message: "Resource has been exhausted (e.g. check quota).", status: "RESOURCE_EXHAUSTED",
      details: [{ "@type": FAILURE, errors: [{
        errorCode: { quotaError: "RESOURCE_EXHAUSTED" }, message: "Too many requests. Retry in 37583 seconds.",
        details: { quotaErrorDetails: { rateScope: scope, rateName: "Number of operations for explorer access", retryDelay: "37583s" } },
      }], requestId: "EvFPJlibRAplfgdvnRwURQ" }],
    } }],
  };
}

async function main() {
  // ── 1. Het schema: na de reset ─────────────────────────────────────────────
  console.log("schema");
  {
    const vercel = JSON.parse(bron("vercel.json")) as { crons: { path: string; schedule: string }[] };
    const sync = vercel.crons.find((c) => c.path === "/api/sync/cron");
    // Taak 33 (11 december 2026): elk uur, per accounttijdzone (lib/sync/nacht-tijdzone.ts); niet meer het vaste 08:15 UTC.
    check("vercel.json: /api/sync/cron elk uur op minuut 7 (nachtsync per accounttijdzone)", sync?.schedule === "7 * * * *", JSON.stringify(sync));
    check("vercel.json en NACHTSYNC_SCHEMA zijn hetzelfde", sync?.schedule === NACHTSYNC_SCHEMA);
    check("de tekst op het scherm noemt geen vast UTC-tijdstip meer, wel de tijdzone van het account", !/UTC/.test(DAGSYNC_MOMENT) && /tijdzone van het account/.test(DAGSYNC_MOMENT), DAGSYNC_MOMENT);
    const sops = vercel.crons.find((c) => c.path === "/api/cron/trigger-sops");
    check("de analysecron staat (nog) niet gepland (besluit eigenaar)", !sops);
    const sopsRoute = bron("app/api/cron/trigger-sops/route.ts");
    // Sinds 11 december 2026 elk uur, met per account een venster van 03:00-07:00 lokaal na de nachtsync van 01:00-03:00
    // (lib/scheduler/sop-venster.ts); daarvoor "45 8-11 * * *", tot 8 december "20 5-8 * * *".
    const voorstel = '{ "path": "/api/cron/trigger-sops", "schedule": "45 * * * *" }';
    check("het voorgestelde analyseschema is elk uur, per account in zijn eigen venster", sopsRoute.includes(voorstel) && !sopsRoute.includes('"schedule": "20 5-8') && !sopsRoute.includes('"schedule": "45 8-11 * * *" }'));
    check("AGENTS.md noemt hetzelfde voorstel", bron("AGENTS.md").includes(voorstel) && !bron("AGENTS.md").includes('"schedule": "20 5-8'));
  }

  // ── 2. Herkennen ─────────────────────────────────────────────────────────────
  console.log("herkennen");
  {
    const live = "API fetch failed: Google Ads API error (429): RESOURCE_EXHAUSTED quotaError.RESOURCE_EXHAUSTED: Too many requests. Retry in 37580 seconds. (request-id EvFPJlibRAplfgdvnRwURQ)";
    check("de live melding van 8 december is het dagquotum, met de wachttijd", dagquotumOp(live)?.retrySeconden === 37580, JSON.stringify(dagquotumOp(live)));
    const body = JSON.stringify((quotumAntwoord().json));
    const http = googleAdsHttpFout(429, body);
    check("de foutkern zet de quotumdetails erbij (scope, wachttijd)", foutKern(http).includes("[quotum: DEVELOPER Number of operations for explorer access, retry 37583s]"), foutKern(http));
    check("ook op de opgeslagen kern herkend", dagquotumOp(foutKern(http))?.retrySeconden === 37583);
    check("een 429 is GEEN toegangsfout (de koppeling blijft staan)", toegangsfout(live) === null && toegangsfout(http) === null);
    const kort = googleAdsHttpFout(429, JSON.stringify({ error: { code: 429, status: "RESOURCE_EXHAUSTED", message: "x", details: [{ "@type": FAILURE, errors: [{ errorCode: { quotaError: "RESOURCE_TEMPORARILY_EXHAUSTED" }, message: "Too many requests in a short amount of time. Retry in 30 seconds." }] }] } }));
    check("RESOURCE_TEMPORARILY_EXHAUSTED is niet het dagquotum", dagquotumOp(kort) === null, foutKern(kort));
    const account = googleAdsHttpFout(429, JSON.stringify(quotumAntwoord("ACCOUNT").json));
    check("een quotum met scope ACCOUNT is niet het quotum van het project", dagquotumOp(account) === null, foutKern(account));
    check("andere fouten zijn het niet", dagquotumOp("Google Ads API error (400): INVALID_ARGUMENT queryError.BAD_ENUM_CONSTANT") === null && dagquotumOp("") === null);
    check("eersteDagquotum over een reeks", eersteDagquotum(["x", live])?.retrySeconden === 37580 && eersteDagquotum(["x"]) === null);
    const nu = Date.parse("2026-12-08T21:33:37Z");
    const zin = quotumMelding({ retrySeconden: 37583 }, nu);
    check("de melding: quotum op, probeer het na ca. 09:00 Nederlandse tijd, geen kapotte koppeling", /dagquotum van de Google Ads API is op/.test(zin) && zin.includes("Probeer het na ca. 09:00 Nederlandse tijd") && zin.includes("de koppeling is in orde"), zin);
    check("zonder wachttijd: ~09:00", quotumMelding({ retrySeconden: null }).includes("~09:00"));
    check("de cronzin", cronQuotumZin(26, { retrySeconden: 37583 }, nu) === "quotum op, 26 klanten uitgesteld tot de volgende run, Google vraagt 37583 s (tot ca. 08:00 UTC)", cronQuotumZin(26, { retrySeconden: 37583 }, nu));
  }

  // ── 3. De ronde: de echte syncClient tegen een API die na k klanten 429 geeft ─────────
  wisKanaalEnv();
  const nep = installeerNepFetch([]);
  const K = 3;
  const N = 10;
  const klanten = Array.from({ length: N }, (_, i) => ({ clientId: `k${i + 1}`, customerId: String(100 + i + 1) }));
  const gezienKlanten = new Set<string>();
  const quotumVanaf = (v: NepVerzoek) => {
    const m = /\/customers\/(\d+)\//.exec(v.url);
    if (!m) return false;
    gezienKlanten.add(m[1]);
    return Number(m[1]) > 100 + K;
  };

  for (const gelijktijdig of [1, GOOGLE_GELIJKTIJDIG]) {
    console.log(`ronde, ${gelijktijdig} tegelijk`);
    await nep.wachtTotStil();
    gezienKlanten.clear();
    nep.zet([
      { naam: "token", past: (v) => v.url === TOKEN, antwoord: { json: { access_token: "at", expires_in: 3600, token_type: "Bearer" } } },
      { naam: "429 na k klanten", past: (v) => v.url.includes("searchStream") && quotumVanaf(v), antwoord: quotumAntwoord() },
      { naam: "rest leeg", past: (v) => v.url.includes("searchStream"), antwoord: { json: [] } },
    ]);
    const sb = new FakeSupabase({ upsertOpSleutel: true });
    sb.faalOp("google_dag_stand", "Could not find the table 'public.google_dag_stand' in the schema cache");
    // Gisteren slaagde alles: de statusrij zegt fresh. Na vannacht mag dat voor niemand meer zo lezen.
    const gisteren = new Date(Date.now() - 20 * 3600_000).toISOString();
    sb.seed("client_sync_status", klanten.map((k) => ({ client_id: k.clientId, last_sync_at: gisteren, last_successful_sync_at: gisteren, last_sync_status: "success", freshness_status: "fresh" })));

    // Zoals syncEenKlant in app/api/sync/cron/route.ts.
    const syncEen = async (k: (typeof klanten)[number]): Promise<GoogleKlantUitkomst> => {
      const r = await syncClient({ supabase: sb as never, credentials: { clientId: "c", clientSecret: "s", refreshToken: "rt", developerToken: "dev" }, clientId: k.clientId, customerId: k.customerId, syncType: "scheduled", triggeredBy: "cron", startDate: "2025-10-01", endDate: "2026-12-06" });
      return { clientId: k.clientId, status: r.status, rows: r.totalRowsWritten, quotum: r.quotum };
    };
    const ronde = await draaiGoogleRonde(klanten, { gelijktijdig, binnenBudget: () => true, syncEen });
    await nep.wachtTotStil();
    const runs = (sb.tables.sync_runs ?? []);
    const gestart = ronde.uitkomsten.length;
    const zin = ronde.quotum ? cronQuotumZin(ronde.uitgesteld.length, ronde.quotum) : "";
    const spoor = await noteerQuotumUitgesteld(sb as never, ronde.uitgesteld.map((k) => k.clientId));

    check(`[${gelijktijdig}] de ronde ziet het quotum, met Googles wachttijd`, ronde.quotum?.retrySeconden === 37583, JSON.stringify(ronde.quotum));
    check(`[${gelijktijdig}] de eerste ${K} klanten zijn geslaagd`, ronde.uitkomsten.slice(0, K).every((u) => u.status === "success"), JSON.stringify(ronde.uitkomsten.slice(0, K)));
    check(`[${gelijktijdig}] na de eerste 429 start er geen nieuwe klant (hoogstens ${gelijktijdig - 1} liep al mee)`, gestart <= K + gelijktijdig && gestart >= K + 1, String(gestart));
    if (gelijktijdig === 1) check("[1] precies k+1 gestart, de rest uitgesteld", gestart === K + 1 && ronde.uitgesteld.length === N - K - 1, `${gestart} / ${ronde.uitgesteld.length}`);
    check(`[${gelijktijdig}] geen failed-run voor de uitgestelde klanten: sync_runs = gestarte klanten`, runs.length === gestart && ronde.uitgesteld.every((k) => !runs.some((r) => r.client_id === k.clientId)), `${runs.length} runs, ${gestart} gestart`);
    check(`[${gelijktijdig}] uitgesteld + gestart = alle klanten, niets doorgeschoven`, ronde.uitgesteld.length + gestart === N && ronde.doorgeschoven.length === 0);
    check(`[${gelijktijdig}] Google zag geen verzoek voor een uitgestelde klant`, ronde.uitgesteld.every((k) => !gezienKlanten.has(k.customerId)), [...gezienKlanten].join(","));
    check(`[${gelijktijdig}] de melding in het antwoord`, zin === `quotum op, ${ronde.uitgesteld.length} klanten uitgesteld tot de volgende run, Google vraagt 37583 s (tot ca. ${new Date(Date.now() + 37583_000).toISOString().slice(11, 16)} UTC)`, zin);
    check(`[${gelijktijdig}] statusrij geschreven`, spoor.ok);
    const status = (id: string) => (sb.tables.client_sync_status ?? []).find((r) => r.client_id === id) ?? {};
    for (const k of ronde.uitgesteld) {
      const s = status(k.clientId);
      if (s.last_sync_status !== QUOTUM_OP || s.freshness_status !== "stale" || s.last_successful_sync_at !== gisteren) {
        check(`[${gelijktijdig}] uitgesteld ${k.clientId}: statusrij QUOTUM_OP/stale, laatste geslaagde sync blijft`, false, JSON.stringify(s));
      }
    }
    const geraakt = ronde.uitkomsten.filter((u) => u.quotum);
    check(`[${gelijktijdig}] de klant(en) die de 429 kregen: failed met QUOTUM_OP, geen toegang_verlopen`,
      geraakt.length >= 1 && geraakt.every((u) => u.status === "failed" && status(u.clientId).last_sync_status === QUOTUM_OP && status(u.clientId).freshness_status === "stale"),
      JSON.stringify(geraakt.map((u) => status(u.clientId))));
    // De badge en de versheid: geen enkele niet-geslaagde klant leest vers.
    const nietVers = [...ronde.uitgesteld.map((k) => k.clientId), ...geraakt.map((u) => u.clientId)];
    for (const id of nietVers) {
      const s = status(id);
      const herrekend = herrekendeFreshness({ opgeslagen: s.freshness_status as never, lastSyncStatus: String(s.last_sync_status), urenSindsSync: 20 });
      const b = badgeToestand({ freshnessStatus: herrekend, lastSyncStatus: String(s.last_sync_status), datastand: { toestand: "actueel", bron: "Google" }, kanalen: ["google"] });
      const zonder = badgeToestand({ freshnessStatus: herrekend, lastSyncStatus: String(s.last_sync_status), datastand: null, kanalen: ["google"] });
      if (herrekend === "fresh" || b.basis === "fresh" || zonder.basis === "fresh" || b.label !== "Sync uitgesteld (Google-quotum op)") {
        check(`[${gelijktijdig}] ${id} leest niet vers`, false, JSON.stringify({ herrekend, b, zonder }));
      }
    }
    for (const t of ["ads_account_monthly", "ads_account_weekly", "ads_campaign_monthly"]) sb.tables[t] = [{ client_id: ronde.uitgesteld[0]?.clientId }];
    const fr = await checkDataFreshness(sb as never, ronde.uitgesteld[0]?.clientId ?? "");
    check(`[${gelijktijdig}] checkDataFreshness: stale, met de quotumreden, niet 'opnieuw koppelen'`, fr.freshnessStatus === "stale" && /dagquotum/.test(fr.message) && !/opnieuw/i.test(fr.message), JSON.stringify(fr));
  }

  // Zelftest van de nep: zonder de stop (een ronde die altijd doorstart) schrijft elke klant een run. Anders
  // bewijst "runs = gestart" hierboven niets.
  {
    console.log("zelftest: zonder stop");
    await nep.wachtTotStil();
    nep.zet([
      { naam: "token", past: (v) => v.url === TOKEN, antwoord: { json: { access_token: "at", expires_in: 3600, token_type: "Bearer" } } },
      { naam: "429 na k klanten", past: (v) => v.url.includes("searchStream") && quotumVanaf(v), antwoord: quotumAntwoord() },
      { naam: "rest leeg", past: (v) => v.url.includes("searchStream"), antwoord: { json: [] } },
    ]);
    const sb = new FakeSupabase({ upsertOpSleutel: true });
    sb.faalOp("google_dag_stand", "Could not find the table 'public.google_dag_stand' in the schema cache");
    let quota = 0;
    for (const k of klanten) {
      const r = await syncClient({ supabase: sb as never, credentials: { clientId: "c", clientSecret: "s", refreshToken: "rt", developerToken: "dev" }, clientId: k.clientId, customerId: k.customerId, syncType: "scheduled", triggeredBy: "cron", startDate: "2025-10-01", endDate: "2026-12-06" });
      if (r.quotum) quota++;
    }
    await nep.wachtTotStil();
    check("zelftest: zonder stop schrijven alle klanten een run en krijgen N-k de 429 (het gedrag van 8 december)", (sb.tables.sync_runs ?? []).length === N && quota === N - K, `${(sb.tables.sync_runs ?? []).length} runs, ${quota} quota`);
  }

  // ── 4. Partial blijft partial ──────────────────────────────────────────────────
  {
    console.log("halverwege");
    await nep.wachtTotStil();
    nep.zet([
      { naam: "token", past: (v) => v.url === TOKEN, antwoord: { json: { access_token: "at", expires_in: 3600, token_type: "Bearer" } } },
      // Alleen de zoekwoorden krijgen de 429: de rest kwam nog binnen.
      { naam: "zoekwoorden 429", past: (v) => v.url.includes("searchStream") && /FROM keyword_view/.test(v.body), antwoord: quotumAntwoord() },
      { naam: "rest leeg", past: (v) => v.url.includes("searchStream"), antwoord: { json: [] } },
    ]);
    const sb = new FakeSupabase({ upsertOpSleutel: true });
    sb.faalOp("google_dag_stand", "Could not find the table 'public.google_dag_stand' in the schema cache");
    const r = await syncClient({ supabase: sb as never, credentials: { clientId: "c", clientSecret: "s", refreshToken: "rt", developerToken: "dev" }, clientId: "p1", customerId: "201", syncType: "scheduled", triggeredBy: "cron", startDate: "2025-10-01", endDate: "2026-12-06" });
    await nep.wachtTotStil();
    const s = (sb.tables.client_sync_status ?? []).find((x) => x.client_id === "p1") ?? {};
    check("halverwege het quotum: de run blijft partial, de statusrij ook", r.status === "partial" && s.last_sync_status === "partial", `${r.status} / ${JSON.stringify(s)}`);
    check("halverwege: de aanroeper hoort het wel (quotum gezet)", r.quotum?.retrySeconden === 37583, JSON.stringify(r.quotum));
  }

  // ── 5. De knop ───────────────────────────────────────────────────────────────
  console.log("knop");
  {
    check("failed op het quotum: 429, niet 502", syncAntwoordStatus({ status: "failed", quotum: { retrySeconden: 1 } }) === 429 && syncAntwoordStatus({ status: "failed" }) === 502 && syncAntwoordStatus({ status: "partial", quotum: { retrySeconden: 1 } }) === 200);
    const k = syncKnopUitkomst(false, { error: quotumMelding({ retrySeconden: 37583 }, Date.parse("2026-12-08T21:33:37Z")) });
    check("de knop toont de quotumzin", k.soort === "mislukt" && k.tekst.includes("Probeer het na ca. 09:00"), JSON.stringify(k));
    const d = syncKnopUitkomst(true, { status: "partial", datasetsSucceeded: 10, datasetsFailed: 3, totalRowsWritten: 5, quotumMelding: "Het dagquotum ... Probeer het na ca. 09:00 Nederlandse tijd opnieuw." });
    check("partial op het quotum: amber, met de quotumzin erachter", d.soort === "deels" && d.tekst.includes("10 datasets") && d.tekst.includes("Probeer het na"), JSON.stringify(d));
    check("de reeks stopt op een 429 en op een partial met quotumMelding, niet op een gewone partial of fout",
      quotumStoptReeks(429, {}) && quotumStoptReeks(200, { status: "partial", quotumMelding: "Het dagquotum ..." })
      && !quotumStoptReeks(200, { status: "partial", quotumMelding: null }) && !quotumStoptReeks(502, { error: "x" }) && !quotumStoptReeks(200, null));
  }

  // ── 5b. Een uitgestelde klant met een kapotte koppeling blijft 'opnieuw koppelen' ───────
  console.log("statusrij: toegang_verlopen en niet_gekoppeld blijven staan");
  {
    const sb = new FakeSupabase({ upsertOpSleutel: true });
    sb.seed("client_sync_status", [
      { client_id: "kapot", last_sync_status: "toegang_verlopen", freshness_status: "toegang_verlopen" },
      { client_id: "los", last_sync_status: "niet_gekoppeld", freshness_status: "niet_gekoppeld" },
      { client_id: "gewoon", last_sync_status: "success", freshness_status: "fresh" },
    ]);
    const spoor = await noteerQuotumUitgesteld(sb as never, ["kapot", "los", "gewoon", "nieuw"]);
    const st = (id: string) => (sb.tables.client_sync_status ?? []).find((r) => r.client_id === id) ?? {};
    check("toegang_verlopen blijft staan (de badge zegt 'koppel opnieuw', niet 'uitgesteld')", st("kapot").last_sync_status === "toegang_verlopen" && st("kapot").freshness_status === "toegang_verlopen", JSON.stringify(st("kapot")));
    check("niet_gekoppeld blijft staan", st("los").last_sync_status === "niet_gekoppeld", JSON.stringify(st("los")));
    check("een gewone rij en een klant zonder rij krijgen QUOTUM_OP/stale", st("gewoon").last_sync_status === QUOTUM_OP && st("gewoon").freshness_status === "stale" && st("nieuw").last_sync_status === QUOTUM_OP, JSON.stringify([st("gewoon"), st("nieuw")]));
    check("twee geschreven", spoor.ok && spoor.geschreven === 2, JSON.stringify(spoor));
    const kapotLezen = new FakeSupabase();
    kapotLezen.faalOp("client_sync_status", "leesfout");
    const k = await noteerQuotumUitgesteld(kapotLezen as never, ["a"]);
    check("niet te lezen: niets geschreven, wel gezegd", !k.ok && k.geschreven === 0 && (kapotLezen.tables.client_sync_status ?? []).length === 0, JSON.stringify(k));
  }

  // ── 6. De bedrading ──────────────────────────────────────────────────────────
  console.log("bedrading");
  {
    const cron = bron("app/api/sync/cron/route.ts");
    check("cron: de Google-ronde via draaiGoogleRonde, niet meer los via draaiMetPool", /await draaiGoogleRonde\(clients,/.test(cron) && !/draaiMetPool\(/.test(cron));
    check("cron: syncEenKlant geeft het quotum door (ook bij een throw)", /quotum: result\.quotum/.test(cron) && /quotum: dagquotumOp\(melding\)/.test(cron));
    check("cron: statusrij voor de uitgestelde, één logregel, de zin in het antwoord", /noteerQuotumUitgesteld\(supabase, google\.uitgesteld\.map/.test(cron) && /logger\.warn\(`\[sync-cron\] \$\{melding\}`\)/.test(cron) && /quotum: quotumAntwoord/.test(cron));
    const route = bron("app/api/sync/route.ts");
    check("knop-route: de quotumzin in plaats van de ruwe fout", /quotumMelding\(result\.quotum\)/.test(route) && /if \(quotum\) return Response\.json\(\{ error: quotumMelding\(quotum\) \}, \{ status: 429 \}\);/.test(route) && /return rustigFoutAntwoord\("api\/sync", err\);/.test(route));
    const ui = bron("components/settings/google-accounts-sectie.tsx");
    check("de reeks handmatige syncs stopt op een 429 en op een partial met quotum", /if \(await synchroniseer\(lijst\[i\]\.clientId\)\) break;/.test(ui) && /quotumOp = quotumStoptReeks\(res\.status, body\)/.test(ui));
    const orch = bron("lib/sync/orchestrator.ts");
    check("orchestrator: QUOTUM_OP alleen bij failed, partial blijft partial", /status === "failed" && quotum \? QUOTUM_OP : status/.test(orch));
  }

  // ── De fase per tijdzone: waar de twee nachtkansen in de quotumdag van Google vallen (kop van NACHTSYNC_OPERATIES_PER_QUOTUMDAG)
  {
    const UUR = 3_600_000;
    // De twee kansen (minuut 7) van de nacht op lokale datum `dag`.
    const kansen = (tz: string, dag: string): number[] => {
      const [j, m, d] = dag.split("-").map(Number);
      const uit: number[] = [];
      for (let h = -14; h <= 14; h++) {
        const t = Date.UTC(j, m - 1, d, 0, 7) + h * UUR;
        const lokaleDatum = new Intl.DateTimeFormat("en-CA", { timeZone: tz }).format(new Date(t));
        const uren = sindsLokaleMiddernachtMs(t, tz) / UUR;
        if (lokaleDatum === dag && uren >= NACHT_VAN_UUR && uren < NACHT_TOT_UUR) uit.push(t);
      }
      return uit;
    };
    // Per kans de quotumdag ten opzichte van die van de Europese nacht van dezelfde datum: 0 dezelfde, 1 de volgende.
    const fase = (tz: string, dag: string): string => {
      const europa = quotumDagStart(kansen("Europe/Amsterdam", dag)[0]);
      return kansen(tz, dag).map((t) => Math.round((quotumDagStart(t) - europa) / (24 * UUR))).join(",");
    };
    for (const dag of ["2026-12-14", "2027-07-14"]) {
      check(`fase ${dag}: twee kansen per tijdzone`, ["Europe/Amsterdam", "America/New_York", "America/Chicago", "America/Denver", "America/Los_Angeles"].every((tz) => kansen(tz, dag).length === 2));
      check(`fase ${dag}: Europa en New York aan het eind van dezelfde quotumdag`, fase("Europe/Amsterdam", dag) === "0,0" && fase("America/New_York", dag) === "0,0", fase("America/New_York", dag));
      check(`fase ${dag}: Chicago over de grens (eerste kans eind, tweede begin van de volgende)`, fase("America/Chicago", dag) === "0,1", fase("America/Chicago", dag));
      check(`fase ${dag}: Denver en Los Angeles aan het begin van de volgende quotumdag`, fase("America/Denver", dag) === "1,1" && fase("America/Los_Angeles", dag) === "1,1", `${fase("America/Denver", dag)} ${fase("America/Los_Angeles", dag)}`);
    }
    const kop = bron("lib/sync/quotum.ts");
    check("de kop van het budget noemt de fase per tijdzone (Europa en Oost-Amerika aan het eind, Chicago over de grens)",
      /Oost-Amerika \(New York[\s\S]{0,200}aan het EIND van de quotumdag[\s\S]{0,300}Chicago[\s\S]{0,120}over de grens/.test(kop)
        && !kop.includes("een Amerikaanse (~06:00-11:00 UTC) aan het begin van de volgende"));
  }

  await nep.wachtTotStil();
  check("geen verzoek zonder regel", nep.onbekend.length === 0, nep.onbekend.map((v) => v.url).join(", "));
  const { passed, failed } = uitslag();
  console.log(`\n${passed} geslaagd, ${failed} gefaald`);
  process.exit(failed > 0 ? 1 : 0);
}

main().catch((e) => { console.error(e); process.exit(1); });
