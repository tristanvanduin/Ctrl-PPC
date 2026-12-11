// KETTINGTEST LINKEDIN: de echte draaiLinkedinSync (lib/sync/kanaal-runs.ts) tegen een nagebootste
// LinkedIn-API (fetch) en FakeSupabase, en daarna de lezers (dagstand, koppelingstand). Geen netwerk,
// geen database. Draaien: tsx --tsconfig ./tsconfig.json lib/sync/__kettingtest_linkedin_test.ts
//
// De gevallen (overzicht over de vier kanalen: docs/kettingtest.md):
//   L-a        leeg maar geldig antwoord terwijl er account-dagen in het venster staan
//   L-a2       leeg antwoord, geen dagen in het venster (legitiem leeg; regressie)
//   L-a3       opnieuw gekoppeld aan een ander account dat nog leeg is; het oude account had rijen
//   L-backfill een maandstuk van de backfill met bestaande dagen geeft een leeg antwoord
//   L-b1       refresh geweigerd (400 invalid_grant): token_probleem, expired (regressie)
//   L-b2       token dood op de hele host: elke api.linkedin.com-aanroep 401
//   L-b2m      token verloopt midden in de run: alleen adAnalytics geeft 401
//   L-b3       het tokenendpoint is tijdelijk stuk (503 met HTML): GEEN expired
//   L-b4       het tokenendpoint geeft 429: GEEN expired
//   L-c1       adCampaigns geeft 500: run failed, campagne/creative niet opgevraagd, account geschreven
//   L-c2       twee accounts met hetzelfde token: de tweede 403 op adAnalytics (rechten, geen verlopen token)
//   L-velden   de nep geeft alleen de gevraagde velden: dateRange en pivotValues moeten in `fields`
//   L-net      geen enkel verzoek zonder regel
//
// adAnalytics geeft alleen de velden uit `fields` terug (dateRange en pivotValues ook alleen als
// ze gevraagd zijn). Dat bootst deze test na; dat het in het echt zo werkt, en dat de paden van
// adCampaignGroups/adCampaigns/creatives kloppen, is alleen met een echte koppeling te bewijzen.

import { FakeSupabase } from "../decision/__fake_supabase";
import { installeerNepFetch, installeerDirecteTimers, nepProjectie, zaaiBeide, foto, wisKanaalEnv, zaaiBureauKoppeling, maakCheck, type NepRegel, type NepVerzoek, type NepAntwoord } from "./__nep_api";
import { draaiLinkedinSync, type KanaalRunUitkomst } from "./kanaal-runs";
import { dagstandVoorKlant } from "./datastand";
import { leesKanaalKoppelingen } from "./kanaal-koppeling";
import { todayUTC, addDaysISO } from "../linkedin/sync-windows";

const { check, uitslag } = maakCheck();
const VANDAAG = todayUTC();
const TOKEN = "https://www.linkedin.com/oauth/v2/accessToken";
const API = "https://api.linkedin.com/rest/";
const OUDE_SYNC = `${addDaysISO(VANDAAG, -2)}T05:00:00.000Z`;
const ACC1 = "urn:li:sponsoredAccount:1";
const ACC2 = "urn:li:sponsoredAccount:2";

const dagen = (vanaf: number, tot: number): string[] => {
  const uit: string[] = [];
  for (let i = vanaf; i <= tot; i++) uit.push(addDaysISO(VANDAAG, -i));
  return uit;
};
const deel = (iso: string) => { const [year, month, day] = iso.split("-").map(Number); return { year, month, day }; };

/** Een volledig element; de nep geeft er alleen de gevraagde velden van terug. */
function element(urn: string, dag: string): Record<string, unknown> {
  return { dateRange: { start: deel(dag), end: deel(dag) }, pivotValues: [urn], impressions: 100, clicks: 5, costInLocalCurrency: "10", landingPageClicks: 4 };
}

interface Vraag { pivot: string; velden: string[]; url: string }
function vraag(v: NepVerzoek): Vraag {
  const q = v.url.slice(v.url.indexOf("?") + 1);
  return { pivot: q.match(/pivot=([A-Z_]+)/)?.[1] ?? "", velden: decodeURIComponent(q.match(/fields=([^&]+)/)?.[1] ?? "").split(","), url: v.url };
}

const tokenGoed: NepRegel = { naam: "token", past: (v) => v.url === TOKEN, antwoord: { json: { access_token: "li-at", expires_in: 3600 } } };

function linkedin(opts: {
  entiteit?: (pad: string, v: NepVerzoek) => NepAntwoord | null;
  analytics?: (q: Vraag, v: NepVerzoek) => NepAntwoord | null;
} = {}): NepRegel[] {
  return [
    tokenGoed,
    {
      naam: "entiteiten", past: (v) => /\/rest\/(adCampaignGroups|adCampaigns|creatives)\?/.test(v.url),
      antwoord: (v) => {
        const pad = v.url.match(/\/rest\/(adCampaignGroups|adCampaigns|creatives)\?/)![1];
        const eigen = opts.entiteit?.(pad, v);
        if (eigen) return eigen;
        if (pad === "adCampaigns") return { json: { elements: [{ id: "urn:li:sponsoredCampaign:5", name: "C5", status: "ACTIVE" }] } };
        return { json: { elements: [] } };
      },
    },
    {
      naam: "adAnalytics", past: (v) => v.url.startsWith(`${API}adAnalytics?`),
      antwoord: (v) => {
        const q = vraag(v);
        const a = opts.analytics?.(q, v) ?? { json: { elements: [] } };
        const json = a.json as { elements?: Record<string, unknown>[] } | undefined;
        if (!json || !Array.isArray(json.elements)) return a;
        const houd = new Set(q.velden);
        return { ...a, json: { ...json, elements: json.elements.map((e) => Object.fromEntries(Object.entries(e).filter(([k]) => houd.has(k)))) } };
      },
    },
  ];
}

let tokenTeller = 0;
function nieuwToken(): void { process.env.LINKEDIN_REFRESH_TOKEN = `li-rt-${++tokenTeller}`; }

function nieuweSb(): FakeSupabase {
  const sb = new FakeSupabase({ upsertOpSleutel: true });
  // Geen terugval op het omgevingstoken meer (11 december 2026): het token komt uit de kluis van het bureau.
  zaaiBureauKoppeling(sb, ["k1", "k2"], "linkedin", () => process.env.LINKEDIN_REFRESH_TOKEN ?? null);
  return sb;
}
function koppel(sb: FakeSupabase, clientId: string, urn: string): void {
  sb.seed("linkedin_connections", [{ client_id: clientId, ad_account_urn: urn, status: "active", last_sync_at: OUDE_SYNC }]);
}
function zaaiDagen(sb: FakeSupabase, clientId: string, urn: string, lijst: string[]): void {
  zaaiBeide(sb, "linkedin_account_daily", lijst.map((date) => ({ client_id: clientId, date, entity_urn: urn, impressions: 100, clicks: 5, spend: 10 })));
}
const conn = (sb: FakeSupabase, clientId: string) => (sb.tables.linkedin_connections ?? []).find((r) => r.client_id === clientId) ?? {};
const runs = (sb: FakeSupabase, clientId: string) => (sb.tables.linkedin_sync_runs ?? []).filter((r) => r.client_id === clientId);
const gefaald = (u: KanaalRunUitkomst) => (u.soort === "klaar" ? u.failed.join(" | ") : u.melding);

async function main() {
  wisKanaalEnv();
  process.env.LINKEDIN_CLIENT_ID = "li-id";
  process.env.LINKEDIN_CLIENT_SECRET = "li-geheim";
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
    check(`${naam}: L-net geen verzoek zonder regel`, nep.onbekend.length === 0, nep.onbekend.map((v) => `${v.methode} ${v.url}`).join(", "));
    alleOnbekend.push(...nep.onbekend);
  }

  // ── L-a ─────────────────────────────────────────────────────────────────────
  await scenario("L-a", linkedin(), async () => {
    const sb = nieuweSb();
    koppel(sb, "k1", ACC1);
    zaaiDagen(sb, "k1", ACC1, dagen(3, 7));
    const voor = foto(sb, "linkedin_account_daily_legacy");
    const u = await draaiLinkedinSync(sb as never, "k1", "daily");
    nepProjectie(sb);
    check("L-a: run failed met leeg antwoord op accountniveau", u.soort === "klaar" && !u.ok && /account: leeg antwoord: LinkedIn \(account\) gaf 0 rijen/.test(gefaald(u)) && runs(sb, "k1")[0]?.status === "failed", gefaald(u));
    check("L-a: last_sync_at oud, active met last_error", conn(sb, "k1").last_sync_at === OUDE_SYNC && conn(sb, "k1").status === "active" && String(conn(sb, "k1").last_error).includes("leeg antwoord"), JSON.stringify(conn(sb, "k1")));
    check("L-a: de bestaande dagen ongewijzigd", foto(sb, "linkedin_account_daily_legacy") === voor);
    const stand = await dagstandVoorKlant(sb as never, "k1", "linkedin", VANDAAG);
    check("L-a: dagstand houdt de oude geslaagde sync", stand.laatsteGeslaagdeSync === OUDE_SYNC, JSON.stringify(stand));
  });

  // ── L-a2 ────────────────────────────────────────────────────────────────────
  await scenario("L-a2", linkedin(), async () => {
    const sb = nieuweSb();
    koppel(sb, "k1", ACC1);
    zaaiDagen(sb, "k1", ACC1, dagen(60, 62));
    const u = await draaiLinkedinSync(sb as never, "k1", "daily");
    check("L-a2: completed, last_sync_at nieuw", u.soort === "klaar" && u.ok && conn(sb, "k1").last_sync_at !== OUDE_SYNC, gefaald(u));
  });

  // ── L-a3: ander account gekoppeld, het nieuwe is nog leeg ───────────────────
  await scenario("L-a3", linkedin(), async () => {
    const sb = nieuweSb();
    koppel(sb, "k1", ACC2);
    zaaiDagen(sb, "k1", ACC1, dagen(3, 7));
    const u = await draaiLinkedinSync(sb as never, "k1", "daily");
    check("L-a3: completed, last_sync_at nieuw (de rijen van het oude account tellen niet)", u.soort === "klaar" && u.ok && conn(sb, "k1").last_sync_at !== OUDE_SYNC, gefaald(u));
  });

  // ── L-backfill ──────────────────────────────────────────────────────────────
  await scenario("L-backfill", linkedin(), async () => {
    const sb = nieuweSb();
    koppel(sb, "k1", ACC1);
    const maand = addDaysISO(VANDAAG, -200).slice(0, 7);
    zaaiDagen(sb, "k1", ACC1, [`${maand}-10`, `${maand}-11`]);
    const u = await draaiLinkedinSync(sb as never, "k1", "backfill");
    check("L-backfill: run niet geslaagd, met het stuk van die maand", u.soort === "klaar" && !u.ok && gefaald(u).includes(`account ${maand}-01`), gefaald(u));
    check("L-backfill: last_sync_at oud", conn(sb, "k1").last_sync_at === OUDE_SYNC);
  });

  // ── L-b1: refresh geweigerd ─────────────────────────────────────────────────
  await scenario("L-b1", [{ naam: "token geweigerd", past: (v) => v.url === TOKEN, antwoord: { status: 400, json: { error: "invalid_grant", error_description: "The provided authorization grant or refresh token is invalid, expired or revoked." } } }], async () => {
    const sb = nieuweSb();
    koppel(sb, "k1", ACC1);
    const u = await draaiLinkedinSync(sb as never, "k1", "daily");
    check("L-b1: token_probleem, expired, één failed-rij", u.soort === "token_probleem" && conn(sb, "k1").status === "expired" && runs(sb, "k1").length === 1 && runs(sb, "k1")[0].status === "failed", `${u.soort} ${conn(sb, "k1").status}`);
    check("L-b1: geen enkel API-verzoek", nep.aantal(API) === 0);
  });

  // ── L-b2: token dood op de hele host ────────────────────────────────────────
  const fout401: NepAntwoord = { status: 401, json: { status: 401, serviceErrorCode: 65601, code: "REVOKED_ACCESS_TOKEN", message: "The token used in the request has been revoked by the user" } };
  await scenario("L-b2", [tokenGoed, { naam: "api dood", past: (v) => v.url.startsWith(API), antwoord: fout401 }], async () => {
    const sb = nieuweSb();
    koppel(sb, "k1", ACC1);
    zaaiDagen(sb, "k1", ACC1, dagen(3, 5));
    const u = await draaiLinkedinSync(sb as never, "k1", "daily");
    check("L-b2: run failed, de entiteiten noemen de 401", u.soort === "klaar" && !u.ok && gefaald(u).includes("entiteiten: adCampaignGroups faalde met status 401"), gefaald(u));
    check("L-b2: koppeling expired, last_sync_at oud", conn(sb, "k1").status === "expired" && conn(sb, "k1").last_sync_at === OUDE_SYNC, JSON.stringify(conn(sb, "k1")));
    const stand = (await leesKanaalKoppelingen(sb as never, "k1")).find((s) => s.kanaal === "linkedin");
    check("L-b2: koppelingstand zegt opnieuw koppelen", stand?.opnieuwKoppelen === true);
  });

  // ── L-b2m: token verloopt midden in de run (alleen adAnalytics 401) ─────────
  await scenario("L-b2m", linkedin({ analytics: () => fout401 }), async () => {
    const sb = nieuweSb();
    koppel(sb, "k1", ACC1);
    const u = await draaiLinkedinSync(sb as never, "k1", "daily");
    check("L-b2m: failed bevat status 401, koppeling expired", gefaald(u).includes("status 401") && conn(sb, "k1").status === "expired", `${gefaald(u)} ${conn(sb, "k1").status}`);
  });

  // ── L-b3 / L-b4: het tokenendpoint is tijdelijk stuk ────────────────────────
  for (const [id, antwoord] of [["L-b3", { status: 503, tekst: "<html><body>Service Unavailable</body></html>" }], ["L-b4", { status: 429, json: { error: "too_many_requests" } }]] as const) {
    await scenario(id, [{ naam: "tokenendpoint stuk", past: (v) => v.url === TOKEN, antwoord }], async () => {
      const sb = nieuweSb();
      koppel(sb, "k1", ACC1);
      let fout: unknown = null;
      try { await draaiLinkedinSync(sb as never, "k1", "daily"); } catch (e) { fout = e; }
      check(`${id}: de koppeling blijft active (een storing is geen verlopen token)`, conn(sb, "k1").status === "active", String(conn(sb, "k1").status));
      check(`${id}: een failed-run met een herkenbare reden`, runs(sb, "k1").length === 1 && runs(sb, "k1")[0].status === "failed" && String(runs(sb, "k1")[0].error).includes("tokenendpoint"), JSON.stringify(runs(sb, "k1")));
      check(`${id}: de aanroeper hoort het (gooit door)`, fout instanceof Error, String(fout));
    });
  }

  // ── L-c1: adCampaigns 500 ───────────────────────────────────────────────────
  await scenario("L-c1", linkedin({
    entiteit: (pad) => (pad === "adCampaigns" ? { status: 500, json: { status: 500, message: "Internal Server Error" } } : null),
    analytics: (q) => (q.pivot === "ACCOUNT" ? { json: { elements: dagen(1, 2).map((d) => element(ACC1, d)) } } : null),
  }), async () => {
    const sb = nieuweSb();
    koppel(sb, "k1", ACC1);
    const u = await draaiLinkedinSync(sb as never, "k1", "daily");
    check("L-c1: run failed met de entiteitenfout", u.soort === "klaar" && !u.ok && gefaald(u).includes("entiteiten: adCampaigns faalde met status 500"), gefaald(u));
    const pivots = nep.verzoeken.filter((v) => v.url.includes("adAnalytics")).map((v) => vraag(v).pivot);
    check("L-c1: geen adAnalytics voor CAMPAIGN of CREATIVE (lege entiteitenlijst)", !pivots.includes("CAMPAIGN") && !pivots.includes("CREATIVE"), pivots.join(","));
    check("L-c1: de 2 accountrijen geschreven", (sb.tables.linkedin_account_daily_legacy ?? []).filter((r) => r.client_id === "k1").length === 2);
    check("L-c1: last_sync_at oud, active met last_error", conn(sb, "k1").last_sync_at === OUDE_SYNC && conn(sb, "k1").status === "active" && !!conn(sb, "k1").last_error, JSON.stringify(conn(sb, "k1")));
  });

  // ── L-c2: twee accounts, hetzelfde token, de tweede 403 ─────────────────────
  await scenario("L-c2", linkedin({
    analytics: (q, v) => {
      if (decodeURIComponent(v.url).includes(ACC2)) return { status: 403, json: { status: 403, code: "ACCESS_DENIED", message: "Not enough permissions to access: adAnalytics" } };
      return q.pivot === "ACCOUNT" ? { json: { elements: dagen(1, 2).map((d) => element(ACC1, d)) } } : null;
    },
    entiteit: (pad, v) => (pad === "adCampaigns" && decodeURIComponent(v.url).includes(ACC2) ? { json: { elements: [] } } : null),
  }), async () => {
    const sb = nieuweSb();
    koppel(sb, "k1", ACC1);
    koppel(sb, "k2", ACC2);
    const u1 = await draaiLinkedinSync(sb as never, "k1", "daily");
    const u2 = await draaiLinkedinSync(sb as never, "k2", "daily");
    check("L-c2: k1 completed", u1.soort === "klaar" && u1.ok && conn(sb, "k1").last_sync_at !== OUDE_SYNC, gefaald(u1));
    check("L-c2: k2 failed met status 403, koppeling active (rechten, geen verlopen token)", u2.soort === "klaar" && !u2.ok && gefaald(u2).includes("status 403") && conn(sb, "k2").status === "active", `${gefaald(u2)} ${conn(sb, "k2").status}`);
  });

  // ── L-velden ────────────────────────────────────────────────────────────────
  await scenario("L-velden", linkedin({
    analytics: (q) => (q.pivot === "ACCOUNT" ? { json: { elements: [element(ACC1, addDaysISO(VANDAAG, -1))] } } : null),
  }), async () => {
    const sb = nieuweSb();
    koppel(sb, "k1", ACC1);
    await draaiLinkedinSync(sb as never, "k1", "daily");
    const rij = (sb.tables.linkedin_account_daily_legacy ?? [])[0];
    check("L-velden: de accountrij heeft een datum en een entiteit", rij?.date === addDaysISO(VANDAAG, -1) && rij?.entity_urn === ACC1, JSON.stringify(rij));
  });

  await nep.wachtTotStil();
  check("L-net: over alle scenario's geen verzoek zonder regel", alleOnbekend.length === 0, alleOnbekend.map((v) => v.url).join(", "));

  const { passed, failed } = uitslag();
  console.log(`\n${passed} geslaagd, ${failed} gefaald`);
  process.exit(failed > 0 ? 1 : 0);
}

main().catch((e) => { console.error(e); process.exit(1); });
