// KETTINGTEST META: de echte draaiMetaSync (lib/sync/kanaal-runs.ts) tegen een nagebootste Graph-API
// (fetch) en FakeSupabase, en daarna de lezers (dagstand, koppelingstand). Geen netwerk, geen database.
// Draaien: tsx --tsconfig ./tsconfig.json lib/sync/__kettingtest_meta_test.ts
//
// De gevallen (overzicht over de vier kanalen: docs/kettingtest.md):
//   M-a       leeg maar geldig antwoord terwijl er account-dagen in het venster staan
//   M-a2      leeg antwoord, alleen oudere dagen (legitiem leeg; regressie)
//   M-a3      opnieuw gekoppeld aan een ander account dat nog leeg is; het oude account had rijen
//   M-backfill een maandstuk van de backfill met bestaande dagen geeft een leeg antwoord
//   M-b0      token dood op de hele host (ook de preflight): token_probleem, expired (regressie)
//   M-b1      token verloopt midden in de run: create geeft 190 (HTTP 400)
//   M-b2      de poll geeft 190
//   M-b3      de preflight is onbereikbaar (fetch gooit)
//   M-c1      paginering breekt af: pagina 2 geeft code 1 (HTTP 500)
//   M-c2      twee accounts: de tweede geeft code 200 (rechten, geen verlopen token)
//   M-c3      pagina 2 is een 502 met een HTML-body
//   M-velden  de nep-API geeft alleen de gevraagde velden (plus date_start/date_stop), zoals Graph:
//             het entiteits-id moet dus in de fields-lijst staan
//   M-net     geen enkel verzoek zonder regel
//
// De Graph-API geeft per verzoek alleen de velden uit `fields`, plus date_start en date_stop. Die
// eigenschap bootst deze test na; dat het in het echt zo werkt, is alleen met een echte koppeling
// te bewijzen (docs/kettingtest.md).

import { FakeSupabase } from "../decision/__fake_supabase";
import { installeerNepFetch, installeerDirecteTimers, nepProjectie, zaaiBeide, foto, wisKanaalEnv, zaaiBureauKoppeling, maakCheck, type NepRegel, type NepVerzoek, type NepAntwoord } from "./__nep_api";
import { draaiMetaSync, type KanaalRunUitkomst } from "./kanaal-runs";
import { dagstandVoorKlant } from "./datastand";
import { leesKanaalKoppelingen } from "./kanaal-koppeling";
import { META_GRAPH_BASE } from "../meta/api-version";
import { todayUTC, trailingWindow, addDaysISO } from "../meta/sync-windows";

const { check, uitslag } = maakCheck();
const G = META_GRAPH_BASE;
const VANDAAG = todayUTC();
const VENSTER = trailingWindow(VANDAAG, 28);
const OUDE_SYNC_2 = `${addDaysISO(VANDAAG, -2)}T05:00:00.000Z`;
const OUDE_SYNC_5 = `${addDaysISO(VANDAAG, -5)}T05:00:00.000Z`;

// ── De nagebootste Graph-API ────────────────────────────────────────────────

const ID_VAN_ACCOUNT: Record<string, string> = { act_111: "111", act_222: "222" };

/** Een volledige insights-rij; de nep geeft er alleen de gevraagde velden van terug. */
function volleRij(account: string, dag: string): Record<string, unknown> {
  return {
    date_start: dag, date_stop: dag,
    account_id: ID_VAN_ACCOUNT[account] ?? account, campaign_id: "c1", adset_id: "s1", ad_id: "a1",
    impressions: "100", reach: "80", frequency: "1.25", clicks: "7", inline_link_clicks: "5", spend: "10", cpm: "100", cpc: "2", ctr: "5",
  };
}

interface Pull { account: string; level: string; breakdowns: string; velden: string[] }

/** Bouwt de regels. `data(pull, pagina)` geeft per pull en pagina een antwoord; standaard leeg. */
function graph(opts: {
  preflight?: NepAntwoord;
  create?: (pull: Pull) => NepAntwoord | null;
  poll?: (pull: Pull) => NepAntwoord | null;
  data?: (pull: Pull, pagina: number) => NepAntwoord | null;
}): NepRegel[] {
  const pulls = new Map<string, Pull>();
  let teller = 0;
  const filter = (pull: Pull, a: NepAntwoord): NepAntwoord => {
    const json = a.json as { data?: Record<string, unknown>[] } | undefined;
    if (!json || !Array.isArray(json.data)) return a;
    const houd = new Set([...pull.velden, "date_start", "date_stop"]);
    return { ...a, json: { ...json, data: json.data.map((r) => Object.fromEntries(Object.entries(r).filter(([k]) => houd.has(k)))) } };
  };
  return [
    {
      naam: "preflight", past: (v) => v.methode === "GET" && /\/act_\d+\?fields=account_status/.test(v.url),
      antwoord: opts.preflight ?? { json: { account_status: 1, id: "act_111" } },
    },
    {
      naam: "create", past: (v) => v.methode === "POST" && /\/act_\d+\/insights$/.test(v.url),
      antwoord: (v) => {
        const p = new URLSearchParams(v.body);
        const account = v.url.match(/\/(act_\d+)\/insights/)![1];
        const pull: Pull = { account, level: p.get("level") ?? "", breakdowns: p.get("breakdowns") ?? "", velden: (p.get("fields") ?? "").split(",") };
        const eigen = opts.create?.(pull);
        if (eigen) return eigen;
        const id = `run-${account}-${pull.level}-${pull.breakdowns || "dag"}-${++teller}`;
        pulls.set(id, pull);
        return { json: { report_run_id: id } };
      },
    },
    {
      naam: "poll", past: (v) => v.methode === "GET" && /\/run-[^/?]+\?access_token=/.test(v.url),
      antwoord: (v) => {
        const id = v.url.match(/\/(run-[^/?]+)\?/)![1];
        return opts.poll?.(pulls.get(id)!) ?? { json: { async_status: "Job Completed", async_percent_completion: 100 } };
      },
    },
    {
      naam: "resultaten", past: (v) => v.methode === "GET" && (/\/run-[^/?]+\/insights\?limit=500/.test(v.url) || v.url.includes("nep-pagina-")),
      antwoord: (v) => {
        const id = v.url.match(/(run-[^/?&]+)/)?.[1] ?? "";
        const pagina = Number(v.url.match(/nep-pagina-(\d+)/)?.[1] ?? 1);
        const pull = pulls.get(id)!;
        const a = opts.data?.(pull, pagina) ?? { json: { data: [] } };
        // "VOLGENDE" als paging.next wordt de echte url van de volgende pagina van deze pull.
        const json = a.json as { paging?: { next?: string } } | undefined;
        if (json?.paging?.next === "VOLGENDE") json.paging.next = `${G}/${id}/nep-pagina-${pagina + 1}`;
        return filter(pull, a);
      },
    },
  ];
}

const dagen = (vanaf: number, tot: number): string[] => {
  const uit: string[] = [];
  for (let i = vanaf; i <= tot; i++) uit.push(addDaysISO(VANDAAG, -i));
  return uit;
};

function nieuweSb(): FakeSupabase {
  const sb = new FakeSupabase({ upsertOpSleutel: true });
  sb.faalOp("meta_period_reach", "Could not find the table 'public.meta_period_reach' in the schema cache");
  // Geen terugval op het omgevingstoken meer (11 december 2026): het token komt uit de kluis van het bureau.
  zaaiBureauKoppeling(sb, ["k1", "k2"], "meta", () => process.env.META_ADS_ACCESS_TOKEN ?? null);
  return sb;
}

function koppel(sb: FakeSupabase, clientId: string, account: string, lastSync: string): void {
  sb.seed("meta_connections", [{ client_id: clientId, ad_account_id: account, status: "active", last_sync_at: lastSync }]);
}

function zaaiDagen(sb: FakeSupabase, clientId: string, account: string, dagenLijst: string[]): void {
  zaaiBeide(sb, "meta_account_daily", dagenLijst.map((date) => ({ client_id: clientId, date, entity_id: ID_VAN_ACCOUNT[account], impressions: 100, spend: 10, conversions: 1 })));
}

const conn = (sb: FakeSupabase, clientId: string) => (sb.tables.meta_connections ?? []).find((r) => r.client_id === clientId) ?? {};
const runs = (sb: FakeSupabase, clientId: string) => (sb.tables.meta_sync_runs ?? []).filter((r) => r.client_id === clientId);
const gefaald = (u: KanaalRunUitkomst) => (u.soort === "klaar" ? u.failed.join(" | ") : u.melding);

async function main() {
  wisKanaalEnv();
  process.env.META_ADS_APP_ID = "app";
  process.env.META_ADS_APP_SECRET = "geheim";
  process.env.META_ADS_ACCESS_TOKEN = "meta-token";
  installeerDirecteTimers();
  const nep = installeerNepFetch([]);
  const alleOnbekend: NepVerzoek[] = [];
  async function scenario(naam: string, regels: NepRegel[], fn: () => Promise<void>): Promise<void> {
    await nep.wachtTotStil();
    nep.zet(regels);
    console.log(naam);
    await fn();
    await nep.wachtTotStil();
    check(`${naam}: M-net geen verzoek zonder regel`, nep.onbekend.length === 0, nep.onbekend.map((v) => `${v.methode} ${v.url}`).join(", "));
    alleOnbekend.push(...nep.onbekend);
  }

  // ── M-a: leeg terwijl er account-dagen in het venster staan ────────────────
  await scenario("M-a", graph({}), async () => {
    const sb = nieuweSb();
    koppel(sb, "k1", "act_111", OUDE_SYNC_5);
    zaaiDagen(sb, "k1", "act_111", dagen(10, 14));
    const voor = foto(sb, "meta_account_daily_legacy");
    const u = await draaiMetaSync(sb as never, "k1", "daily");
    nepProjectie(sb);
    check("M-a: run niet geslaagd", u.soort === "klaar" && !u.ok, JSON.stringify(u));
    check("M-a: meta_sync_runs failed", runs(sb, "k1")[0]?.status === "failed", JSON.stringify(runs(sb, "k1")));
    check("M-a: de reden zegt leeg antwoord, voor het accountniveau", /account: leeg antwoord: Meta \(account\) gaf 0 rijen/.test(gefaald(u)) && gefaald(u).includes("5 rijen"), gefaald(u));
    check("M-a: koppeling active met last_error", conn(sb, "k1").status === "active" && String(conn(sb, "k1").last_error).includes("leeg antwoord"), JSON.stringify(conn(sb, "k1")));
    check("M-a: last_sync_at ongewijzigd", conn(sb, "k1").last_sync_at === OUDE_SYNC_5, String(conn(sb, "k1").last_sync_at));
    check("M-a: de bestaande dagen ongewijzigd", foto(sb, "meta_account_daily_legacy") === voor);
    const stand = await dagstandVoorKlant(sb as never, "k1", "meta", VANDAAG);
    check("M-a: dagstand niet actueel, syncDraait false, oude geslaagde sync", stand.toestand !== "actueel" && stand.syncDraait === false && stand.laatsteGeslaagdeSync === OUDE_SYNC_5, JSON.stringify(stand));
  });

  // ── M-a2: legitiem leeg ─────────────────────────────────────────────────────
  await scenario("M-a2", graph({}), async () => {
    const sb = nieuweSb();
    koppel(sb, "k1", "act_111", OUDE_SYNC_2);
    zaaiDagen(sb, "k1", "act_111", dagen(40, 44));
    const u = await draaiMetaSync(sb as never, "k1", "daily");
    nepProjectie(sb);
    check("M-a2: completed", u.soort === "klaar" && u.ok && runs(sb, "k1")[0]?.status === "completed", gefaald(u));
    check("M-a2: last_sync_at nieuw", conn(sb, "k1").last_sync_at !== OUDE_SYNC_2);
    const stand = await dagstandVoorKlant(sb as never, "k1", "meta", VANDAAG);
    check("M-a2: dagstand zegt 'vermoedelijk geen besteding', nooit actueel", stand.syncDraait && stand.toestand !== "actueel" && stand.tekst.includes("vermoedelijk geen besteding"), JSON.stringify(stand));
  });

  // ── M-a3: opnieuw gekoppeld aan een ander account, dat nog leeg is ──────────
  // De rijen van het oude account (act_111) staan nog in het venster. Het nieuwe account (act_222)
  // geeft 0 rijen: dat is legitiem leeg, geen tegenspraak met de rijen van een ander account.
  await scenario("M-a3", graph({}), async () => {
    const sb = nieuweSb();
    koppel(sb, "k1", "act_222", OUDE_SYNC_5);
    zaaiDagen(sb, "k1", "act_111", dagen(10, 14));
    const voor = foto(sb, "meta_account_daily_legacy");
    const u = await draaiMetaSync(sb as never, "k1", "daily");
    check("M-a3: completed (geen 'leeg antwoord' over de rijen van het oude account)", u.soort === "klaar" && u.ok && runs(sb, "k1")[0]?.status === "completed", gefaald(u));
    check("M-a3: last_sync_at nieuw", conn(sb, "k1").last_sync_at !== OUDE_SYNC_5);
    check("M-a3: de rijen van het oude account ongewijzigd", foto(sb, "meta_account_daily_legacy") === voor);
  });

  // ── M-backfill: een maandstuk met bestaande dagen geeft een leeg antwoord ─────
  await scenario("M-backfill", graph({}), async () => {
    const sb = nieuweSb();
    koppel(sb, "k1", "act_111", OUDE_SYNC_2);
    // Drie dagen midden in een afgesloten maand van ruim een half jaar geleden.
    const maand = addDaysISO(VANDAAG, -200).slice(0, 7);
    zaaiDagen(sb, "k1", "act_111", [`${maand}-10`, `${maand}-11`, `${maand}-12`]);
    const u = await draaiMetaSync(sb as never, "k1", "backfill");
    check("M-backfill: run niet geslaagd, het stuk van die maand staat bij de mislukte", u.soort === "klaar" && !u.ok && gefaald(u).includes(`account ${maand}-01`), gefaald(u));
    check("M-backfill: last_sync_at ongewijzigd", conn(sb, "k1").last_sync_at === OUDE_SYNC_2);
  });

  // ── M-b0: token dood op de hele host ─────────────────────────────────────────
  const fout190: NepAntwoord = { status: 400, json: { error: { message: "Error validating access token: Session has expired on Sunday, 06-Dec-26 10:00:00 PST.", type: "OAuthException", code: 190, error_subcode: 463, fbtrace_id: "Ax1" } } };
  await scenario("M-b0", [{ naam: "graph dood", past: (v) => v.url.startsWith(G), antwoord: fout190 }], async () => {
    const sb = nieuweSb();
    koppel(sb, "k1", "act_111", OUDE_SYNC_2);
    const u = await draaiMetaSync(sb as never, "k1", "daily");
    check("M-b0: token_probleem en expired", u.soort === "token_probleem" && conn(sb, "k1").status === "expired", `${u.soort} ${conn(sb, "k1").status}`);
    check("M-b0: precies één Graph-verzoek (de preflight)", nep.aantal(G) === 1, String(nep.aantal(G)));
    const stand = (await leesKanaalKoppelingen(sb as never, "k1")).find((s) => s.kanaal === "meta");
    check("M-b0: koppelingstand zegt opnieuw koppelen", stand?.opnieuwKoppelen === true, JSON.stringify(stand?.status));
  });

  // ── M-b1: create geeft 190 (token verloopt midden in de run) ─────────────────
  await scenario("M-b1", graph({ create: () => fout190 }), async () => {
    const sb = nieuweSb();
    koppel(sb, "k1", "act_111", OUDE_SYNC_2);
    zaaiDagen(sb, "k1", "act_111", dagen(3, 5));
    const voor = foto(sb, "meta_account_daily_legacy");
    const u = await draaiMetaSync(sb as never, "k1", "daily");
    check("M-b1: run niet geslaagd", u.soort === "klaar" && !u.ok, gefaald(u));
    check("M-b1: de foutcode staat in de reden", gefaald(u).includes("(code 190)") && gefaald(u).includes("Error validating access token"), gefaald(u));
    check("M-b1: koppeling expired (was: terug op active)", conn(sb, "k1").status === "expired", String(conn(sb, "k1").status));
    check("M-b1: last_sync_at ongewijzigd, geen rijen", conn(sb, "k1").last_sync_at === OUDE_SYNC_2 && foto(sb, "meta_account_daily_legacy") === voor);
    const stand = (await leesKanaalKoppelingen(sb as never, "k1")).find((s) => s.kanaal === "meta");
    check("M-b1: koppelingstand zegt opnieuw koppelen", stand?.opnieuwKoppelen === true, JSON.stringify(stand?.status));
  });

  // ── M-b2: de poll geeft 190 ──────────────────────────────────────────────────
  await scenario("M-b2", graph({ poll: () => fout190 }), async () => {
    const sb = nieuweSb();
    koppel(sb, "k1", "act_111", OUDE_SYNC_2);
    const u = await draaiMetaSync(sb as never, "k1", "daily");
    const polls = nep.verzoeken.filter((v) => /\/run-[^/?]+\?access_token=/.test(v.url));
    const creates = nep.verzoeken.filter((v) => v.methode === "POST");
    check("M-b2: per pull precies één poll (niet dertig)", polls.length === creates.length, `${polls.length} polls, ${creates.length} creates`);
    check("M-b2: (code 190) in de reden, koppeling expired", gefaald(u).includes("(code 190)") && conn(sb, "k1").status === "expired", `${gefaald(u)} ${conn(sb, "k1").status}`);
  });

  // ── M-b3: de preflight is onbereikbaar ───────────────────────────────────────
  await scenario("M-b3", [{ naam: "preflight gooit", past: (v) => v.url.includes("fields=account_status"), antwoord: { gooi: "fetch failed" } }], async () => {
    const sb = nieuweSb();
    koppel(sb, "k1", "act_111", OUDE_SYNC_2);
    let fout: unknown = null;
    try { await draaiMetaSync(sb as never, "k1", "daily"); } catch (e) { fout = e; }
    check("M-b3: draaiMetaSync gooit door", fout instanceof Error && fout.message.includes("fetch failed"), String(fout));
    const r = runs(sb, "k1");
    check("M-b3: één failed-rij met de reden", r.length === 1 && r[0].status === "failed" && String(r[0].error).includes("Meta-preflight onbereikbaar: fetch failed"), JSON.stringify(r));
    check("M-b3: koppeling ongemoeid", conn(sb, "k1").status === "active" && conn(sb, "k1").last_sync_at === OUDE_SYNC_2);
  });

  // ── M-c1: paginering breekt af ──────────────────────────────────────────────
  const tienDagen = dagen(1, 10);
  await scenario("M-c1", graph({
    data: (pull, pagina) => {
      if (pull.level !== "account" || pull.breakdowns) return null;
      if (pagina === 1) return { json: { data: tienDagen.map((d) => volleRij(pull.account, d)), paging: { next: "VOLGENDE" } } };
      return { status: 500, json: { error: { message: "An unknown error occurred", type: "OAuthException", code: 1, fbtrace_id: "Ax2" } } };
    },
  }), async () => {
    const sb = nieuweSb();
    koppel(sb, "k1", "act_111", OUDE_SYNC_2);
    const u = await draaiMetaSync(sb as never, "k1", "daily");
    check("M-c1: de reden noemt de afgebroken paginering en de code", gefaald(u).includes("paginering brak af na 10 rijen") && gefaald(u).includes("(code 1)"), gefaald(u));
    check("M-c1: niets van het accountniveau geschreven (ook pagina 1 niet)", (sb.tables.meta_account_daily_legacy ?? []).filter((r) => r.client_id === "k1").length === 0);
    check("M-c1: koppeling active met last_error, last_sync_at oud", conn(sb, "k1").status === "active" && !!conn(sb, "k1").last_error && conn(sb, "k1").last_sync_at === OUDE_SYNC_2, JSON.stringify(conn(sb, "k1")));
  });

  // ── M-c2: twee accounts, de tweede zonder rechten ───────────────────────────
  const rechten: NepAntwoord = { status: 400, json: { error: { message: "(#200) Ad account owner has NOT grant ads_management or ads_read permission", type: "OAuthException", code: 200, fbtrace_id: "Ax3" } } };
  await scenario("M-c2", graph({
    create: (pull) => (pull.account === "act_222" ? rechten : null),
    data: (pull) => (pull.level === "account" && !pull.breakdowns && pull.account === "act_111" ? { json: { data: dagen(1, 3).map((d) => volleRij("act_111", d)) } } : null),
  }), async () => {
    const sb = nieuweSb();
    koppel(sb, "k1", "act_111", OUDE_SYNC_2);
    koppel(sb, "k2", "act_222", OUDE_SYNC_2);
    const u1 = await draaiMetaSync(sb as never, "k1", "daily");
    const u2 = await draaiMetaSync(sb as never, "k2", "daily");
    const rijen = (sb.tables.meta_account_daily_legacy ?? []);
    check("M-c2: k1 completed met 3 rijen en een nieuwe last_sync_at", u1.soort === "klaar" && u1.ok && rijen.filter((r) => r.client_id === "k1").length === 3 && conn(sb, "k1").last_sync_at !== OUDE_SYNC_2, gefaald(u1));
    check("M-c2: k2 failed, active (code 200 is geen verlopen token), met last_error", u2.soort === "klaar" && !u2.ok && conn(sb, "k2").status === "active" && String(conn(sb, "k2").last_error).includes("(code 200)"), `${gefaald(u2)} ${JSON.stringify(conn(sb, "k2"))}`);
    check("M-c2: geen rij voor k2", rijen.filter((r) => r.client_id === "k2").length === 0);
  });

  // ── M-c3: pagina 2 is een 502 met HTML ───────────────────────────────────────
  await scenario("M-c3", graph({
    data: (pull, pagina) => {
      if (pull.level !== "account" || pull.breakdowns) return null;
      if (pagina === 1) return { json: { data: dagen(1, 2).map((d) => volleRij(pull.account, d)), paging: { next: "VOLGENDE" } } };
      return { status: 502, tekst: "<html><body>Bad Gateway</body></html>" };
    },
  }), async () => {
    const sb = nieuweSb();
    koppel(sb, "k1", "act_111", OUDE_SYNC_2);
    let fout: unknown = null;
    let u: KanaalRunUitkomst | null = null;
    try { u = await draaiMetaSync(sb as never, "k1", "daily"); } catch (e) { fout = e; }
    check("M-c3: geen exceptie, een mislukt niveau met 'Meta-aanroep faalde'", fout === null && !!u && gefaald(u).includes("Meta-aanroep faalde"), String(fout ?? (u && gefaald(u))));
    check("M-c3: niets van het accountniveau geschreven", (sb.tables.meta_account_daily_legacy ?? []).length === 0);
    check("M-c3: de overige niveaus draaiden door (campagne geslaagd, 0 rijen)", !!u && u.soort === "klaar" && u.rowsUpserted.campaign === 0 && !gefaald(u).includes("campaign:"), u ? gefaald(u) : "");
  });

  // ── M-velden: alleen de gevraagde velden komen terug ─────────────────────────
  await scenario("M-velden", graph({
    data: (pull) => (pull.breakdowns ? null : { json: { data: [volleRij(pull.account, addDaysISO(VANDAAG, -1))] } }),
  }), async () => {
    const sb = nieuweSb();
    koppel(sb, "k1", "act_111", OUDE_SYNC_2);
    await draaiMetaSync(sb as never, "k1", "daily");
    const acc = (sb.tables.meta_account_daily_legacy ?? [])[0];
    const camp = (sb.tables.meta_campaign_daily_legacy ?? [])[0];
    const ad = (sb.tables.meta_ad_daily_legacy ?? [])[0];
    const adset = (sb.tables.meta_adset_daily ?? [])[0];
    check("M-velden: account-rij draagt het account-id (niet null)", acc?.entity_id === "111", JSON.stringify(acc?.entity_id));
    check("M-velden: campagne-, adset- en ad-rij dragen hun eigen id", camp?.entity_id === "c1" && adset?.entity_id === "s1" && ad?.entity_id === "a1", JSON.stringify([camp?.entity_id, adset?.entity_id, ad?.entity_id]));
  });

  await nep.wachtTotStil();
  check("M-net: over alle scenario's geen verzoek zonder regel", alleOnbekend.length === 0, alleOnbekend.map((v) => v.url).join(", "));

  const { passed, failed } = uitslag();
  console.log(`\n${passed} geslaagd, ${failed} gefaald`);
  process.exit(failed > 0 ? 1 : 0);
}

main().catch((e) => { console.error(e); process.exit(1); });
