// KETTINGTEST MICROSOFT: de echte draaiMicrosoftSync (lib/sync/kanaal-runs.ts) tegen een nagebootste
// Microsoft Advertising-API (fetch, rapporten als zip) en FakeSupabase, en daarna de lezers
// (dagstand, koppelingstand). Geen netwerk, geen database.
// Draaien: tsx --tsconfig ./tsconfig.json lib/sync/__kettingtest_microsoft_test.ts
//
// De gevallen (overzicht over de vier kanalen: docs/kettingtest.md):
//   X-a        alle rapporten Success zonder download-url, terwijl er account-dagen in het venster staan
//   X-a2       idem, geen dagen in het venster (legitiem leeg; regressie)
//   X-a3       opnieuw gekoppeld aan een ander account dat nog leeg is; het oude account had rijen
//   X-backfill een maandstuk van de backfill met bestaande dagen geeft een leeg rapport
//   X-b1       refresh geweigerd (400 invalid_grant): token_probleem, expired (regressie)
//   X-b2       token dood op de hele host: elke bingads-aanroep 401 (de v13-foutvorm met Errors[])
//   X-b2m      token verloopt midden in de run: alleen Submit geeft 401
//   X-b3       het tokenendpoint is tijdelijk stuk (503 met HTML): GEEN expired
//   X-b4       het tokenendpoint geeft 429: GEEN expired
//   X-c1       accountrapport goed (deflated zip, BOM, aanhalingstekens), campagnerapport poll Error
//   X-c2       de download van het accountrapport is afgekapt (eerste 20 bytes van de zip)
//   X-c3       twee accounts: de tweede geeft 403 op Submit (geen toegangsfout)
//   X-net      geen enkel verzoek zonder regel
//
// Elk rapport krijgt een eigen ReportRequestId (een teller), en de nep onthoudt welk rapport het is
// (type plus kolommen): het accountrapport en de twee breakdowns zijn alle drie een
// AccountPerformanceReportRequest, en mogen elkaars antwoord niet krijgen.

import { FakeSupabase } from "../decision/__fake_supabase";
import { installeerNepFetch, installeerDirecteTimers, zipMetCsv, foto, wisKanaalEnv, zaaiBureauKoppeling, maakCheck, type NepRegel, type NepVerzoek, type NepAntwoord } from "./__nep_api";
import { draaiMicrosoftSync, type KanaalRunUitkomst } from "./kanaal-runs";
import { dagstandVoorKlant } from "./datastand";
import { leesKanaalKoppelingen } from "./kanaal-koppeling";
import { todayUTC, addDaysISO } from "../meta/sync-windows";

const { check, uitslag } = maakCheck();
const VANDAAG = todayUTC();
const TOKEN = "https://login.microsoftonline.com/common/oauth2/v2.0/token";
const BING = /\.api\.bingads\.microsoft\.com\//;
const DOWNLOAD = "https://nep-download.microsoft.test/";
const OUDE_SYNC = `${addDaysISO(VANDAAG, -2)}T05:00:00.000Z`;

const dagen = (vanaf: number, tot: number): string[] => {
  const uit: string[] = [];
  for (let i = vanaf; i <= tot; i++) uit.push(addDaysISO(VANDAAG, -i));
  return uit;
};

/** Welk rapport is dit? Uit het type en de kolommen, zoals lib/microsoft/sync.ts ze bouwt. */
function soortVan(req: { Type?: string; Columns?: string[]; Aggregation?: string }): string {
  const k = req.Columns ?? [];
  switch (req.Type) {
    case "AccountPerformanceReportRequest": return k.includes("Network") ? "breakdown:network" : k.includes("DeviceType") ? "breakdown:device" : "account";
    case "CampaignPerformanceReportRequest": return req.Aggregation === "Monthly" ? "impression_share" : "campaign";
    case "AdGroupPerformanceReportRequest": return "adgroup";
    case "GeographicPerformanceReportRequest": return k.includes("State") ? "breakdown:region" : "breakdown:country";
    case "KeywordPerformanceReportRequest": return "keyword";
    case "SearchQueryPerformanceReportRequest": return "search_terms";
    case "ProfessionalDemographicsAudienceReportRequest": return "profile";
    default: return `onbekend:${req.Type}`;
  }
}

/** Een accountrapport zoals Microsoft hem levert met FormatVersion 2.0: BOM, alles tussen aanhalingstekens. */
function accountCsv(lijst: string[]): string {
  const kop = ["TimePeriod", "Impressions", "Clicks", "Spend", "ConversionsQualified", "Conversions", "Revenue"].map((k) => `"${k}"`).join(",");
  return `﻿${kop}\r\n${lijst.map((d) => `"${d}","100","5","10.00","1.00","1","50.00"`).join("\r\n")}\r\n`;
}

const tokenGoed: NepRegel = { naam: "token", past: (v) => v.url === TOKEN, antwoord: { json: { access_token: "ms-at", refresh_token: "ms-rt-2", expires_in: 3600 } } };

function microsoft(opts: {
  submit?: (soort: string, v: NepVerzoek) => NepAntwoord | null;
  poll?: (soort: string) => NepAntwoord | null;
  download?: (soort: string) => Buffer | null;
} = {}): NepRegel[] {
  const soortPerId = new Map<string, string>();
  let teller = 0;
  return [
    tokenGoed,
    { naam: "campagnes", past: (v) => v.url.endsWith("/Campaigns/QueryByAccountId"), antwoord: { json: { Campaigns: [] } } },
    {
      naam: "submit", past: (v) => v.url.endsWith("/GenerateReport/Submit"),
      antwoord: (v) => {
        const req = (JSON.parse(v.body) as { ReportRequest: { Type?: string; Columns?: string[]; Aggregation?: string } }).ReportRequest;
        const soort = soortVan(req);
        const eigen = opts.submit?.(soort, v);
        if (eigen) return eigen;
        const id = `rr-${++teller}`;
        soortPerId.set(id, soort);
        return { json: { ReportRequestId: id } };
      },
    },
    {
      naam: "poll", past: (v) => v.url.endsWith("/GenerateReport/Poll"),
      antwoord: (v) => {
        const id = (JSON.parse(v.body) as { ReportRequestId: string }).ReportRequestId;
        const soort = soortPerId.get(id) ?? "?";
        const eigen = opts.poll?.(soort);
        if (eigen) return eigen;
        const heeft = opts.download?.(soort) != null;
        return { json: { ReportRequestStatus: { Status: "Success", ReportDownloadUrl: heeft ? `${DOWNLOAD}${id}.zip` : null } } };
      },
    },
    {
      naam: "download", past: (v) => v.url.startsWith(DOWNLOAD),
      antwoord: (v) => {
        const id = v.url.slice(DOWNLOAD.length).replace(/\.zip$/, "");
        return { buffer: opts.download?.(soortPerId.get(id) ?? "?") ?? Buffer.alloc(0) };
      },
    },
  ];
}

let tokenTeller = 0;
function nieuwToken(): void { process.env.MICROSOFT_ADS_REFRESH_TOKEN = `ms-rt-${++tokenTeller}`; }

function nieuweSb(): FakeSupabase {
  const sb = new FakeSupabase({ upsertOpSleutel: true });
  // Geen terugval op het omgevingstoken meer (11 december 2026): het token komt uit de kluis van het bureau.
  zaaiBureauKoppeling(sb, ["k1", "k2"], "microsoft_ads", () => process.env.MICROSOFT_ADS_REFRESH_TOKEN ?? null);
  return sb;
}
function koppel(sb: FakeSupabase, clientId: string, accountId: string): void {
  sb.seed("microsoft_connections", [{ client_id: clientId, account_id: accountId, customer_id: "9", status: "active", last_sync_at: OUDE_SYNC }]);
}
function zaaiDagen(sb: FakeSupabase, clientId: string, accountId: string, lijst: string[]): void {
  sb.seed("microsoft_account_daily", lijst.map((date) => ({ client_id: clientId, date, entity_id: accountId, impressions: 100, clicks: 5, spend: 10 })));
}
const conn = (sb: FakeSupabase, clientId: string) => (sb.tables.microsoft_connections ?? []).find((r) => r.client_id === clientId) ?? {};
const runs = (sb: FakeSupabase, clientId: string) => (sb.tables.microsoft_sync_runs ?? []).filter((r) => r.client_id === clientId);
const gefaald = (u: KanaalRunUitkomst) => (u.soort === "klaar" ? u.failed.join(" | ") : u.melding);

async function main() {
  wisKanaalEnv();
  process.env.MICROSOFT_ADS_CLIENT_ID = "ms-id";
  process.env.MICROSOFT_ADS_CLIENT_SECRET = "ms-geheim";
  process.env.MICROSOFT_ADS_DEVELOPER_TOKEN = "ms-dev";
  process.env.MICROSOFT_ADS_CUSTOMER_ID = "9";
  installeerDirecteTimers();
  const nep = installeerNepFetch([]);
  const alleOnbekend: NepVerzoek[] = [];
  async function scenario(naam: string, regels: NepRegel[], fn: () => Promise<void>): Promise<void> {
    await nep.wachtTotStil();
    nep.zet(regels);
    nieuwToken();
    console.log(naam);
    await fn();
    await nep.wachtTotStil();
    check(`${naam}: X-net geen verzoek zonder regel`, nep.onbekend.length === 0, nep.onbekend.map((v) => `${v.methode} ${v.url}`).join(", "));
    alleOnbekend.push(...nep.onbekend);
  }

  // ── X-a ─────────────────────────────────────────────────────────────────────
  await scenario("X-a", microsoft(), async () => {
    const sb = nieuweSb();
    koppel(sb, "k1", "555");
    zaaiDagen(sb, "k1", "555", dagen(3, 7));
    const voor = foto(sb, "microsoft_account_daily");
    const u = await draaiMicrosoftSync(sb as never, "k1", "daily");
    check("X-a: run failed met leeg antwoord op het accountrapport", u.soort === "klaar" && !u.ok && /account: leeg antwoord: Microsoft \(account\) gaf 0 rijen/.test(gefaald(u)) && runs(sb, "k1")[0]?.status === "failed", gefaald(u));
    check("X-a: last_sync_at oud, active met last_error", conn(sb, "k1").last_sync_at === OUDE_SYNC && conn(sb, "k1").status === "active" && String(conn(sb, "k1").last_error).includes("leeg antwoord"));
    check("X-a: de bestaande dagen ongewijzigd", foto(sb, "microsoft_account_daily") === voor);
    const stand = await dagstandVoorKlant(sb as never, "k1", "microsoft", VANDAAG);
    check("X-a: dagstand houdt de oude geslaagde sync", stand.laatsteGeslaagdeSync === OUDE_SYNC, JSON.stringify(stand));
  });

  // ── X-a2 ────────────────────────────────────────────────────────────────────
  await scenario("X-a2", microsoft(), async () => {
    const sb = nieuweSb();
    koppel(sb, "k1", "555");
    zaaiDagen(sb, "k1", "555", dagen(60, 62));
    const u = await draaiMicrosoftSync(sb as never, "k1", "daily");
    check("X-a2: completed, last_sync_at nieuw", u.soort === "klaar" && u.ok && conn(sb, "k1").last_sync_at !== OUDE_SYNC, gefaald(u));
  });

  // ── X-a3: ander account gekoppeld, het nieuwe is nog leeg ───────────────────
  await scenario("X-a3", microsoft(), async () => {
    const sb = nieuweSb();
    koppel(sb, "k1", "556");
    zaaiDagen(sb, "k1", "555", dagen(3, 7));
    const u = await draaiMicrosoftSync(sb as never, "k1", "daily");
    check("X-a3: completed, last_sync_at nieuw (de rijen van het oude account tellen niet)", u.soort === "klaar" && u.ok && conn(sb, "k1").last_sync_at !== OUDE_SYNC, gefaald(u));
  });

  // ── X-backfill ──────────────────────────────────────────────────────────────
  await scenario("X-backfill", microsoft(), async () => {
    const sb = nieuweSb();
    koppel(sb, "k1", "555");
    const maand = addDaysISO(VANDAAG, -200).slice(0, 7);
    zaaiDagen(sb, "k1", "555", [`${maand}-10`, `${maand}-11`]);
    const u = await draaiMicrosoftSync(sb as never, "k1", "backfill");
    check("X-backfill: run niet geslaagd, het accountonderdeel noemt die maand", u.soort === "klaar" && !u.ok && /account: leeg antwoord: Microsoft \(account\) gaf 0 rijen voor \d{4}-\d{2}-01/.test(gefaald(u)) && gefaald(u).includes(maand), gefaald(u));
    check("X-backfill: last_sync_at oud", conn(sb, "k1").last_sync_at === OUDE_SYNC);
  });

  // ── X-b1: refresh geweigerd ─────────────────────────────────────────────────
  await scenario("X-b1", [{ naam: "token geweigerd", past: (v) => v.url === TOKEN, antwoord: { status: 400, json: { error: "invalid_grant", error_description: "AADSTS70008: The provided authorization code or refresh token has expired due to inactivity." } } }], async () => {
    const sb = nieuweSb();
    koppel(sb, "k1", "555");
    const u = await draaiMicrosoftSync(sb as never, "k1", "daily");
    check("X-b1: token_probleem, expired, failed-rij", u.soort === "token_probleem" && conn(sb, "k1").status === "expired" && runs(sb, "k1")[0]?.status === "failed", `${u.soort} ${conn(sb, "k1").status}`);
  });

  // ── X-b2: token dood op de hele host ────────────────────────────────────────
  const fout401: NepAntwoord = { status: 401, json: { TrackingId: "t-1", Errors: [{ Code: 109, ErrorCode: "AuthenticationTokenExpired", Message: "Authentication token expired. Please renew it or obtain a new token." }] } };
  await scenario("X-b2", [tokenGoed, { naam: "bingads dood", past: (v) => BING.test(v.url), antwoord: fout401 }], async () => {
    const sb = nieuweSb();
    koppel(sb, "k1", "555");
    const u = await draaiMicrosoftSync(sb as never, "k1", "daily");
    check("X-b2: failed bevat Microsoft API 401", u.soort === "klaar" && !u.ok && gefaald(u).includes("Microsoft API 401 op"), gefaald(u));
    check("X-b2: koppeling expired, last_sync_at oud", conn(sb, "k1").status === "expired" && conn(sb, "k1").last_sync_at === OUDE_SYNC, JSON.stringify(conn(sb, "k1")));
    const stand = (await leesKanaalKoppelingen(sb as never, "k1")).find((s) => s.kanaal === "microsoft");
    check("X-b2: koppelingstand zegt opnieuw koppelen", stand?.opnieuwKoppelen === true);
  });

  // ── X-b2m: alleen Submit 401 ─────────────────────────────────────────────────
  await scenario("X-b2m", microsoft({ submit: () => fout401 }), async () => {
    const sb = nieuweSb();
    koppel(sb, "k1", "555");
    const u = await draaiMicrosoftSync(sb as never, "k1", "daily");
    check("X-b2m: failed bevat Microsoft API 401 op Submit, expired", gefaald(u).includes("Microsoft API 401 op Submit") && conn(sb, "k1").status === "expired", `${gefaald(u)} ${conn(sb, "k1").status}`);
  });

  // ── X-b3 / X-b4: het tokenendpoint is tijdelijk stuk ────────────────────────
  for (const [id, antwoord] of [["X-b3", { status: 503, tekst: "<html><body>Service Unavailable</body></html>" }], ["X-b4", { status: 429, json: { error: "temporarily_unavailable" } }]] as const) {
    await scenario(id, [{ naam: "tokenendpoint stuk", past: (v) => v.url === TOKEN, antwoord }], async () => {
      const sb = nieuweSb();
      koppel(sb, "k1", "555");
      let fout: unknown = null;
      try { await draaiMicrosoftSync(sb as never, "k1", "daily"); } catch (e) { fout = e; }
      check(`${id}: de koppeling blijft active`, conn(sb, "k1").status === "active", String(conn(sb, "k1").status));
      check(`${id}: een failed-run met een herkenbare reden`, runs(sb, "k1").length === 1 && String(runs(sb, "k1")[0].error).includes("tokenendpoint"), JSON.stringify(runs(sb, "k1")));
      check(`${id}: de aanroeper hoort het (gooit door)`, fout instanceof Error, String(fout));
    });
  }

  // ── X-c1: accountrapport goed, campagnerapport Error ────────────────────────
  await scenario("X-c1", microsoft({
    poll: (soort) => (soort === "campaign" ? { json: { ReportRequestStatus: { Status: "Error", ReportDownloadUrl: null } } } : null),
    download: (soort) => (soort === "account" ? zipMetCsv(accountCsv(dagen(1, 3))) : null),
  }), async () => {
    const sb = nieuweSb();
    koppel(sb, "k1", "555");
    const u = await draaiMicrosoftSync(sb as never, "k1", "daily");
    check("X-c1: campaign failed, run failed", u.soort === "klaar" && !u.ok && gefaald(u).includes("campaign:"), gefaald(u));
    check("X-c1: 3 accountrijen geschreven (deflated zip met BOM en aanhalingstekens)", (sb.tables.microsoft_account_daily ?? []).filter((r) => r.client_id === "k1").length === 3, JSON.stringify(sb.tables.microsoft_account_daily ?? []));
    check("X-c1: active met last_error, last_sync_at oud", conn(sb, "k1").status === "active" && !!conn(sb, "k1").last_error && conn(sb, "k1").last_sync_at === OUDE_SYNC);
  });

  // ── X-c2: afgekapte download ────────────────────────────────────────────────
  await scenario("X-c2", microsoft({ download: (soort) => (soort === "account" ? zipMetCsv(accountCsv(dagen(1, 3))).subarray(0, 20) : null) }), async () => {
    const sb = nieuweSb();
    koppel(sb, "k1", "555");
    const u = await draaiMicrosoftSync(sb as never, "k1", "daily");
    check("X-c2: account failed met een zip-melding", /account: zip:/.test(gefaald(u)), gefaald(u));
    check("X-c2: geen accountrij", (sb.tables.microsoft_account_daily ?? []).length === 0);
    check("X-c2: de breakdowns kregen hun eigen (lege) rapport en faalden niet", !gefaald(u).includes("breakdowns:"), gefaald(u));
  });

  // ── X-c3: twee accounts, de tweede 403 ──────────────────────────────────────
  await scenario("X-c3", microsoft({
    submit: (_soort, v) => (v.headers.customeraccountid === "666" ? { status: 403, json: { TrackingId: "t-2", Errors: [{ Code: 106, ErrorCode: "UserIsNotAuthorized", Message: "The user is not authorized to perform this action." }] } } : null),
    download: (soort) => (soort === "account" ? zipMetCsv(accountCsv(dagen(1, 2))) : null),
  }), async () => {
    const sb = nieuweSb();
    koppel(sb, "k1", "555");
    koppel(sb, "k2", "666");
    const u1 = await draaiMicrosoftSync(sb as never, "k1", "daily");
    const u2 = await draaiMicrosoftSync(sb as never, "k2", "daily");
    check("X-c3: k1 completed met 2 rijen", u1.soort === "klaar" && u1.ok && (sb.tables.microsoft_account_daily ?? []).filter((r) => r.client_id === "k1").length === 2, gefaald(u1));
    check("X-c3: k2 failed met de 403, koppeling active (rechten, geen verlopen token)", u2.soort === "klaar" && !u2.ok && gefaald(u2).includes("Microsoft API 403") && conn(sb, "k2").status === "active", `${gefaald(u2)} ${conn(sb, "k2").status}`);
  });

  await nep.wachtTotStil();
  check("X-net: over alle scenario's geen verzoek zonder regel", alleOnbekend.length === 0, alleOnbekend.map((v) => v.url).join(", "));

  const { passed, failed } = uitslag();
  console.log(`\n${passed} geslaagd, ${failed} gefaald`);
  process.exit(failed > 0 ? 1 : 0);
}

main().catch((e) => { console.error(e); process.exit(1); });
