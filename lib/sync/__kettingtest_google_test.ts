// KETTINGTEST GOOGLE ADS: de echte syncClient tegen een nagebootste Google Ads-API (fetch) en
// FakeSupabase, en daarna de lezers (versheid, datastand, badge). Geen netwerk, geen database.
// Draaien: tsx --tsconfig ./tsconfig.json lib/sync/__kettingtest_google_test.ts
//
// De gevallen, per scenario-id (zie docs/kettingtest.md voor het overzicht over de vier kanalen):
//   G-a   leeg maar geldig antwoord terwijl er accountmaanden staan (twee lege vormen)
//   G-a2  leeg antwoord voor een nieuwe klant (legitiem leeg; regressie)
//   G-b   verlopen refresh token (invalid_grant), met en zonder bureaukoppeling
//   G-b2  searchStream 401 UNAUTHENTICATED
//   G-b3  searchStream 403 PERMISSION_DENIED (een rechtenprobleem, geen verlopen toegang)
//   G-c1  twee klanten: de tweede 403 op zijn account; G-c1b: de tweede met een eigen, dood token
//   G-c2  afgekapte stroom op een getter MET catch (zoekwoorden)
//   G-c3  apparaten: accountvraag goed, campagnevraag 500 (de stille catch)
//   G-c4  afgekapte stroom op een getter ZONDER catch (accountmaanden)
//   G-b4  401 UNAUTHENTICATED met CUSTOMER_NOT_FOUND (HTTP en in de stroom): geen toegangsfout
//   G-c5  stroom die halverwege breekt: HTTP 200 met een batch {error} (accountmaanden en zoekwoorden)
//   G-c6  geo per maand 500 (de maandvraag noteerde zijn fout niet)
//   G-d1  dagpad: leeg antwoord voor dagen waar al accountdagen staan
//   G-d2  dagpad: 401 midden in de dagvensters
//   G-dt  zonder developer token: sync slaagt, geen developer-token-header (op een bureaukoppeling)
//   G-ing ingetrokken bureaukoppeling met omgevingstoken en MCC: geen credentials, overgeslagen
//   G-geen geen bureaukoppeling met omgevingstoken: idem (niet_gekoppeld); geen terugval meer
//   G-e1  eerste echte sync (8 december 2026): de regioquery gaf 400 EXPECTED_REFERENCED_FIELD_IN_SELECT_
//         CLAUSE ('campaign.status' in de WHERE, niet in de SELECT). De nep geeft precies die fout op die
//         vorm; de gerepareerde query slaagt (maand en dag), en de fout van de oude vorm is leesbaar
//   G-e4  PMax-zoekcategorieën: REQUIRES_FILTER_BY_SINGLE_RESOURCE op segments.date in de SELECT; nu per
//         maand een venster in de WHERE, laatste volle + lopende maand, oudere maanden blijven staan
//   G-e2  geen 'DISCOVERY' meer in een query (Google weigert die enumwaarde in v23): video-placements slaagt
//   G-e3  dezelfde ad in twee ad groups: google_ads_ad_meta slaagt met één rij per ad
//   G-net geen enkel verzoek zonder regel, in geen enkel scenario
//
// De peildag voor de lezers is 7 december 2026; de syncs zelf lopen op de echte klok, daarom toetst
// deze test "ongewijzigd" tegen de gezaaide waarde en niet tegen een datum.

import { FakeSupabase } from "../decision/__fake_supabase";
import { GOOGLE_DAG_MAX_STUKKEN } from "./google-dagen";
import { installeerNepFetch, nepProjectie, zaaiBeide, foto, wisKanaalEnv, maakCheck, type NepRegel, type NepVerzoek, type NepAntwoord } from "./__nep_api";
import { syncClient, type SyncResult } from "./orchestrator";
import { checkDataFreshness } from "./freshness";
import { datastandVoorKlant, dataTotVanMaandbron } from "./datastand";
import { badgeToestand, herrekendeFreshness, type BadgeBasis } from "./badge-toestand";
import { verwerkGoogleToegang, syncStatusVoorReden } from "./toegangsfout";
import { leesKoppelingStanden, redenZonderCredentials, splitsOpKoppeling } from "./cron-koppeling";
import { credentialsVoorBureau, googleToegangVoorBureau } from "../tenancy/credentials";
import { pmaxCategorieMaanden, type GoogleAdsCredentials } from "../api/google-ads";
import { googleAdsHttpFout, foutKern } from "../api/google-ads-fout";

const { check, uitslag } = maakCheck();
const NU = "2026-12-07";
const OUDE_SYNC = "2026-12-05T05:00:00Z";
const TOKEN = "https://oauth2.googleapis.com/token";
const STREAM = "googleAds:searchStream";

// ── Vragen herkennen ────────────────────────────────────────────────────────

function gaql(v: NepVerzoek): string {
  try { return String((JSON.parse(v.body) as { query?: string }).query ?? "").replace(/\s+/g, " "); } catch { return ""; }
}
const isStream = (v: NepVerzoek) => v.url.includes(STREAM);
const vanKlant = (v: NepVerzoek, id: string) => v.url.includes(`/customers/${id}/`);
const isAccountMaanden = (q: string) => /FROM customer\b/.test(q) && /segments\.month/.test(q) && !/segments\.device/.test(q) && !/segments\.conversion_action/.test(q);
const isAccountDagen = (q: string) => /SELECT segments\.date,/.test(q) && /FROM customer\b/.test(q);
const isZoekwoorden = (q: string) => /FROM keyword_view/.test(q);
const isApparaatAccount = (q: string) => /segments\.device/.test(q) && /FROM customer\b/.test(q);
const isApparaatCampagne = (q: string) => /segments\.device/.test(q) && /FROM campaign\b/.test(q);
const isGeoMaand = (q: string) => /FROM geographic_view/.test(q) && /segments\.month/.test(q) && !/geo_target_state/.test(q);

/** Een GAQL-rij zoals de REST-API hem geeft: camelCase, int64-metrieken als tekst. */
function maandRij(maand: string, extra: Record<string, unknown> = {}): Record<string, unknown> {
  return { segments: { month: maand, ...extra }, metrics: { impressions: "100", clicks: "5", costMicros: "100000000", conversions: 2, conversionsValue: 50 } };
}
function dagRij(dag: string): Record<string, unknown> {
  return { segments: { date: dag }, metrics: { impressions: "10", clicks: "1", costMicros: "5000000", conversions: 1, conversionsValue: 5 } };
}

const tokenGoed: NepRegel = { naam: "token", past: (v) => v.url === TOKEN, antwoord: { json: { access_token: "at", expires_in: 3600, token_type: "Bearer" } } };
function stroom(naam: string, past: (q: string, v: NepVerzoek) => boolean, antwoord: NepAntwoord | ((v: NepVerzoek) => NepAntwoord)): NepRegel {
  return { naam, past: (v) => isStream(v) && past(gaql(v), v), antwoord };
}
const standaardLeeg: NepRegel = { naam: "rest leeg", past: isStream, antwoord: { json: [] } };

// ── Opzet ───────────────────────────────────────────────────────────────────

const MAANDEN = ["2025-10", "2025-11", "2025-12", "2026-01", "2026-02", "2026-03", "2026-04", "2026-05", "2026-06", "2026-07", "2026-08", "2026-09", "2026-10", "2026-11", "2026-12"];

function zaai(sb: FakeSupabase, clientId: string, opties: { maanden?: boolean } = {}): void {
  if (opties.maanden !== false) {
    zaaiBeide(sb, "ads_account_monthly", MAANDEN.map((m) => ({ client_id: clientId, month: `${m}-01`, impressions: 1000, clicks: 50, cost: 100, conversions: 5, conversions_value: 500 })));
    zaaiBeide(sb, "ads_campaign_monthly", MAANDEN.map((m) => ({ client_id: clientId, campaign_id: "c1", month: `${m}-01`, cost: 100 })));
    sb.seed("ads_account_weekly", ["2026-11-09", "2026-11-16", "2026-11-23", "2026-11-30"].map((w) => ({ client_id: clientId, week_start: w, cost: 25 })));
  }
  sb.seed("client_sync_status", [{ client_id: clientId, last_sync_at: OUDE_SYNC, last_successful_sync_at: OUDE_SYNC, last_sync_status: "success", freshness_status: "fresh" }]);
}

function nieuweSb(opties: { dagpad?: boolean } = {}): FakeSupabase {
  const sb = new FakeSupabase({ upsertOpSleutel: true });
  if (!opties.dagpad) sb.faalOp("google_dag_stand", "Could not find the table 'public.google_dag_stand' in the schema cache");
  return sb;
}

async function draai(sb: FakeSupabase, clientId: string, customerId: string, refreshToken: string, opties: { credentials?: GoogleAdsCredentials } = {}): Promise<SyncResult> {
  return syncClient({
    supabase: sb as never,
    // De developer token is optioneel (door Google uitgefaseerd, docs/platformtoegang.md). G-dt geeft
    // de credentials zelf mee, zoals de credentials-laag ze uit een omgeving zonder token samenstelt.
    credentials: opties.credentials ?? { clientId: "gcid", clientSecret: "gsec", refreshToken, developerToken: "dev" },
    clientId, customerId, syncType: "manual", startDate: "2025-10-01", endDate: "2026-12-06",
  });
}

const status = (sb: FakeSupabase, clientId: string) => (sb.tables.client_sync_status ?? []).filter((r) => r.client_id === clientId);
const runs = (sb: FakeSupabase, clientId: string) => (sb.tables.sync_runs ?? []).filter((r) => r.client_id === clientId);
const ds = (r: SyncResult, naam: string) => r.datasetResults.find((d) => d.name === naam);

/** De badge zoals de component hem kiest: de opgeslagen statusrij, herrekend, plus de datastand. */
async function badge(sb: FakeSupabase, clientId: string, kanalen: readonly string[] = ["google"]) {
  const rij = status(sb, clientId)[0] ?? {};
  const datastand = await datastandVoorKlant(sb as never, clientId, NU);
  const opgeslagen = (rij.freshness_status as BadgeBasis) ?? "unknown";
  const freshnessStatus = herrekendeFreshness({ opgeslagen, lastSyncStatus: (rij.last_sync_status as string) ?? null, urenSindsSync: 1 });
  return badgeToestand({ freshnessStatus, lastSyncStatus: (rij.last_sync_status as string) ?? null, datastand, kanalen });
}

const ADS_TABELLEN = () => [
  "ads_account_monthly_legacy", "ads_campaign_monthly_legacy", "ads_account_weekly", "ads_keyword_performance_monthly",
  "ads_device_performance_monthly", "ads_geo_performance_monthly", "ads_search_terms_monthly", "ads_dimension_availability",
];

async function main() {
  wisKanaalEnv();
  const nep = installeerNepFetch([]);
  const alleOnbekend: NepVerzoek[] = [];
  async function scenario(naam: string, regels: NepRegel[], fn: () => Promise<void>): Promise<void> {
    await nep.wachtTotStil();
    nep.zet(regels);
    console.log(naam);
    await fn();
    await nep.wachtTotStil();
    check(`${naam}: G-net geen verzoek zonder regel`, nep.onbekend.length === 0, nep.onbekend.map((v) => v.url).join(", "));
    alleOnbekend.push(...nep.onbekend);
  }

  // ── G-a: leeg maar geldig, terwijl er accountmaanden staan ────────────────
  for (const [vorm, leeg] of [["[]", []], ["[{fieldMask, requestId}]", [{ fieldMask: "segments.month,metrics.impressions", requestId: "x" }]]] as const) {
    await scenario(`G-a (${vorm})`, [tokenGoed, stroom("alles leeg", () => true, { json: leeg })], async () => {
      const sb = nieuweSb();
      zaai(sb, "k1");
      const voor = foto(sb, "ads_account_monthly_legacy");
      const r = await draai(sb, "k1", "111", `rt-g-a-${vorm.length}`);
      nepProjectie(sb);
      const acc = ds(r, "ads_account_monthly");
      check(`G-a ${vorm}: accountmaanden niet als geslaagd`, acc?.success === false && String(acc?.error).startsWith("leeg antwoord:") && String(acc?.error).includes("Google Ads (accountmaanden)"), JSON.stringify(acc));
      check(`G-a ${vorm}: de 15 legacy-rijen ongewijzigd`, foto(sb, "ads_account_monthly_legacy") === voor);
      check(`G-a ${vorm}: run partial`, r.status === "partial", r.status);
      check(`G-a ${vorm}: sync_runs partial met de reden`, runs(sb, "k1")[0]?.status === "partial" && String(runs(sb, "k1")[0]?.error_summary).includes("ads_account_monthly: leeg antwoord"), JSON.stringify(runs(sb, "k1")[0]?.error_summary));
      const st = status(sb, "k1");
      check(`G-a ${vorm}: één statusrij, partial/partial, oude laatste geslaagde sync`, st.length === 1 && st[0].last_sync_status === "partial" && st[0].freshness_status === "partial" && st[0].last_successful_sync_at === OUDE_SYNC, JSON.stringify(st));
      const fr = await checkDataFreshness(sb as never, "k1");
      check(`G-a ${vorm}: versheid partial, "onvolledig", nooit "actueel"`, fr.freshnessStatus === "partial" && fr.message.startsWith("De laatste sync (") && fr.message.includes("onvolledig") && !fr.message.includes("actueel"), JSON.stringify(fr));
      const stand = await datastandVoorKlant(sb as never, "k1", NU);
      check(`G-a ${vorm}: datastand houdt de oude geslaagde sync`, stand.laatsteGeslaagdeSync === OUDE_SYNC, String(stand.laatsteGeslaagdeSync));
      check(`G-a ${vorm}: geen gemeten nul over de lopende maand (dataTot t/m de dag voor de oude sync)`, dataTotVanMaandbron(stand.laatsteMaand, stand.laatsteGeslaagdeSync) === "2026-12-04", String(dataTotVanMaandbron(stand.laatsteMaand, stand.laatsteGeslaagdeSync)));
      const b = await badge(sb, "k1");
      check(`G-a ${vorm}: badge amber "laatste sync onvolledig"`, b.basis === "partial" && b.label === "Cijfers actueel, laatste sync onvolledig", JSON.stringify(b));
      const dim = (sb.tables.ads_dimension_availability ?? []).find((d) => d.dimension === "account");
      check(`G-a ${vorm}: dimensiebeschikbaarheid noteert de reden (O1: is_available false terwijl de rijen staan)`, dim?.is_available === false && String(dim?.notes).startsWith("leeg antwoord"), JSON.stringify(dim));
    });
  }

  // ── G-a2: legitiem leeg (geen accountmaanden in het venster) ───────────────
  await scenario("G-a2", [tokenGoed, standaardLeeg], async () => {
    const sb = nieuweSb();
    zaai(sb, "k1", { maanden: false });
    const r = await draai(sb, "k1", "111", "rt-g-a2");
    check("G-a2: run success", r.status === "success", `${r.status} ${r.errorSummary}`);
    check("G-a2: accountmaanden geslaagd met 0 rijen", ds(r, "ads_account_monthly")?.success === true && ds(r, "ads_account_monthly")?.rows === 0);
    check("G-a2: toegangsfout null", r.toegangsfout === null, String(r.toegangsfout));
  });

  // ── G-b: verlopen refresh token ────────────────────────────────────────────
  const tokenDood: NepRegel = { naam: "token dood", past: (v) => v.url === TOKEN, antwoord: { status: 400, json: { error: "invalid_grant", error_description: "Token has been expired or revoked." } } };
  await scenario("G-b", [tokenDood, standaardLeeg], async () => {
    const sb = nieuweSb();
    zaai(sb, "k1");
    sb.seed("agency_connections", [{ agency_id: "bureau-a", provider: "google_ads", status: "actief", token_ref: "vault-1" }]);
    const fotos = Object.fromEntries(ADS_TABELLEN().map((t) => [t, foto(sb, t)]));
    const r = await draai(sb, "k1", "111", "rt-g-b");
    nepProjectie(sb);
    check("G-b: failed", r.status === "failed", r.status);
    check("G-b: toegangsfout token_ingetrokken", r.toegangsfout === "token_ingetrokken", String(r.toegangsfout));
    check("G-b: samenvatting zegt opnieuw koppelen en draagt de oorspronkelijke melding", String(r.errorSummary).startsWith("Toegang verlopen of ingetrokken (opnieuw koppelen): ") && String(r.errorSummary).includes("invalid_grant"), String(r.errorSummary));
    const rr = runs(sb, "k1");
    check("G-b: één sync_runs-rij failed met dezelfde samenvatting", rr.length === 1 && rr[0].status === "failed" && rr[0].error_summary === r.errorSummary, JSON.stringify(rr));
    const st = status(sb, "k1");
    check("G-b: statusrij toegang_verlopen x2, oude geslaagde sync, run-id", st.length === 1 && st[0].last_sync_status === "toegang_verlopen" && st[0].freshness_status === "toegang_verlopen" && st[0].last_successful_sync_at === OUDE_SYNC && st[0].last_sync_run_id === rr[0]?.id, JSON.stringify(st));
    check("G-b: geen verzoek naar googleads", nep.aantal("googleads.googleapis.com") === 0, String(nep.aantal("googleads.googleapis.com")));
    check("G-b: geen enkele ads-tabel gewijzigd", ADS_TABELLEN().every((t) => foto(sb, t) === fotos[t]), ADS_TABELLEN().filter((t) => foto(sb, t) !== fotos[t]).join(","));
    const fr = await checkDataFreshness(sb as never, "k1");
    check("G-b: versheid stale, opnieuw koppelen via Instellingen", fr.freshnessStatus === "stale" && fr.message.includes("verlopen of ingetrokken") && fr.message.includes("Instellingen") && fr.message.includes("2026-12-05") && !fr.message.includes("actueel"), fr.message);
    const b = await badge(sb, "k1");
    check("G-b: badge toegang_verlopen (rood, opnieuw koppelen)", b.basis === "toegang_verlopen", JSON.stringify(b));
    const zonderGoogle = await badge(sb, "k1", ["meta"]);
    check("G-b: klant zonder Google-kanaal maar met Google-rijen: nog steeds opnieuw koppelen", zonderGoogle.basis === "toegang_verlopen", JSON.stringify(zonderGoogle));
    const leegSb = nieuweSb();
    leegSb.seed("client_sync_status", [{ client_id: "k9", last_sync_status: "toegang_verlopen", freshness_status: "toegang_verlopen" }]);
    const geenGoogle = await badge(leegSb, "k9", ["meta"]);
    check("G-b: klant zonder Google-kanaal en zonder Google-rijen: geen rode badge", geenGoogle.basis !== "toegang_verlopen", JSON.stringify(geenGoogle));

    // De bureaukoppeling: alleen bij token_ingetrokken, bron bureau, met bureau.
    const m = await verwerkGoogleToegang(sb as never, { toegangsfout: r.toegangsfout, bron: "bureau", agencyId: "bureau-a", melding: r.errorSummary ?? "" });
    const k = (sb.tables.agency_connections ?? [])[0];
    check("G-b: bureaukoppeling op verlopen met de reden", m.gemarkeerd && k.status === "verlopen" && String(k.last_error).includes("invalid_grant"), JSON.stringify(k));
    // Daarna: geen credentials meer voor dit bureau, ook niet MET omgevingstoken (geen stille
    // terugval op het platformtoken en -MCC; review kettingtest). De cron meldt dan opnieuw koppelen.
    process.env.GOOGLE_ADS_DEVELOPER_TOKEN = "dev"; process.env.GOOGLE_ADS_CLIENT_ID = "gcid"; process.env.GOOGLE_ADS_CLIENT_SECRET = "gsec";
    const zonder = await credentialsVoorBureau(sb as never, "bureau-a");
    check("G-b: na de markering zonder omgevingstoken: geen credentials (de cron meldt opnieuw koppelen)", zonder === null, JSON.stringify(zonder));
    process.env.GOOGLE_ADS_REFRESH_TOKEN = "platform-rt";
    const met = await credentialsVoorBureau(sb as never, "bureau-a");
    check("G-b: na de markering MET omgevingstoken: ook null, geen terugval op het platformtoken", met === null, JSON.stringify(met?.bron));
    // De volgende nacht: de cron vindt geen credentials en schrijft toegang_verlopen met opnieuw koppelen.
    const standen = await leesKoppelingStanden(sb as never);
    const reden = redenZonderCredentials(standen, "bureau-a", "google");
    check("G-b: nacht 2 met omgevingstoken: reden 'staat op verlopen ...; opnieuw koppelen' en toestand toegang_verlopen",
      reden.includes("'verlopen'") && reden.includes("opnieuw koppelen") && syncStatusVoorReden(reden) === "toegang_verlopen", reden);
    wisKanaalEnv();
  });

  // ── G-b2: 401 UNAUTHENTICATED ───────────────────────────────────────────────
  await scenario("G-b2", [tokenGoed, stroom("401", () => true, { status: 401, json: { error: { code: 401, message: "Request is missing required authentication credential.", status: "UNAUTHENTICATED" } } })], async () => {
    const sb = nieuweSb();
    zaai(sb, "k1");
    sb.seed("agency_connections", [{ agency_id: "bureau-a", provider: "google_ads", status: "actief" }]);
    const r = await draai(sb, "k1", "111", "rt-g-b2");
    check("G-b2: failed, toegangsfout geweigerd", r.status === "failed" && r.toegangsfout === "geweigerd", `${r.status} ${r.toegangsfout}`);
    check("G-b2: statusrij toegang_verlopen", status(sb, "k1")[0]?.last_sync_status === "toegang_verlopen" && status(sb, "k1")[0]?.freshness_status === "toegang_verlopen", JSON.stringify(status(sb, "k1")));
    const m = await verwerkGoogleToegang(sb as never, { toegangsfout: r.toegangsfout, bron: "bureau", agencyId: "bureau-a", melding: r.errorSummary ?? "" });
    check("G-b2: een 401 laat de bureaukoppeling staan", !m.gemarkeerd && (sb.tables.agency_connections ?? [])[0].status === "actief");
  });

  // ── G-b3: 403 PERMISSION_DENIED ─────────────────────────────────────────────
  const verboden: NepAntwoord = { status: 403, json: { error: { code: 403, message: "The caller does not have permission", status: "PERMISSION_DENIED", details: [{ "@type": "type.googleapis.com/google.ads.googleads.v23.errors.GoogleAdsFailure", errors: [{ errorCode: { authorizationError: "USER_PERMISSION_DENIED" } }] }] } } };
  await scenario("G-b3", [tokenGoed, stroom("403", () => true, verboden)], async () => {
    const sb = nieuweSb();
    zaai(sb, "k1");
    nepProjectie(sb);
    const r = await draai(sb, "k1", "111", "rt-g-b3");
    check("G-b3: failed, geen toegangsfout, API fetch failed", r.status === "failed" && r.toegangsfout === null && String(r.errorSummary).startsWith("API fetch failed:"), `${r.status} ${r.toegangsfout} ${r.errorSummary}`);
    const st = status(sb, "k1")[0];
    check("G-b3: statusrij nu WEL bijgewerkt: failed/stale, oude geslaagde sync", st?.last_sync_status === "failed" && st?.freshness_status === "stale" && st?.last_successful_sync_at === OUDE_SYNC, JSON.stringify(st));
    const fr = await checkDataFreshness(sb as never, "k1");
    check("G-b3: versheid stale, 'is mislukt'", fr.freshnessStatus === "stale" && fr.message.includes("is mislukt") && !fr.message.includes("actueel"), fr.message);
    const b = await badge(sb, "k1");
    check("G-b3: badge amber 'Laatste sync mislukt'", b.basis === "stale" && b.label === "Laatste sync mislukt", JSON.stringify(b));
  });

  // ── G-c1: twee klanten, de tweede 403 op zijn account ───────────────────────
  const tweeMaanden = { json: [{ results: [maandRij("2026-11-01"), maandRij("2026-12-01")] }] };
  await scenario("G-c1", [
    tokenGoed,
    stroom("222 verboden", (_q, v) => vanKlant(v, "222"), verboden),
    stroom("111 accountmaanden", (q, v) => vanKlant(v, "111") && isAccountMaanden(q), tweeMaanden),
    standaardLeeg,
  ], async () => {
    const sb = nieuweSb();
    zaai(sb, "k1");
    zaai(sb, "k2");
    const k2voor = foto(sb, "ads_account_monthly_legacy");
    const [r1, r2] = await Promise.all([draai(sb, "k1", "111", "rt-g-c1"), draai(sb, "k2", "222", "rt-g-c1")]);
    const legacy = sb.tables.ads_account_monthly_legacy ?? [];
    check("G-c1: k1 success", r1.status === "success", `${r1.status} ${r1.errorSummary}`);
    const metToken = nep.verzoeken.filter((v) => v.url.includes("googleads.googleapis.com"));
    check("G-c1: met developer token gaat de header mee", metToken.length > 0 && metToken.every((v) => v.headers["developer-token"] === "dev"), JSON.stringify(metToken.map((v) => v.headers["developer-token"])));
    check("G-c1: k1 schreef op sleutel (geen dubbele maanden: 15 voor k1)", legacy.filter((r) => r.client_id === "k1").length === 15 && legacy.find((r) => r.client_id === "k1" && r.month === "2026-11-01")?.cost === 100, String(legacy.filter((r) => r.client_id === "k1").length));
    check("G-c1: k1 nieuwe laatste geslaagde sync", status(sb, "k1")[0]?.last_successful_sync_at !== OUDE_SYNC && status(sb, "k1")[0]?.last_sync_status === "success");
    check("G-c1: k2 failed zonder toegangsfout (403 = rechten, geen verlopen token)", r2.status === "failed" && r2.toegangsfout === null, `${r2.status} ${r2.toegangsfout}`);
    check("G-c1: k2 failed/stale, oude geslaagde sync", status(sb, "k2")[0]?.last_sync_status === "failed" && status(sb, "k2")[0]?.freshness_status === "stale" && status(sb, "k2")[0]?.last_successful_sync_at === OUDE_SYNC, JSON.stringify(status(sb, "k2")));
    const k2nu = JSON.parse(foto(sb, "ads_account_monthly_legacy")).filter((r: Record<string, unknown>) => r.client_id === "k2");
    check("G-c1: geen rij voor k2 geschreven", JSON.stringify(k2nu) === JSON.stringify(JSON.parse(k2voor).filter((r: Record<string, unknown>) => r.client_id === "k2")));
    check("G-c1: twee sync_runs, elk bij zijn klant", runs(sb, "k1").length === 1 && runs(sb, "k2").length === 1 && runs(sb, "k1")[0].status === "success" && runs(sb, "k2")[0].status === "failed");
  });

  // ── G-dt: zonder developer token (Google negeert hem sinds september 2026) ──
  // De sync slaagt en er gaat geen developer-token-header mee: niet leeg, niet "undefined" (de nep
  // legt een header met waarde undefined vast als de tekst "undefined", dus die zou hier falen).
  await scenario("G-dt", [tokenGoed, stroom("111 accountmaanden", (q, v) => vanKlant(v, "111") && isAccountMaanden(q), tweeMaanden), standaardLeeg], async () => {
    const sb = nieuweSb();
    zaai(sb, "k1");
    // De hele keten (review ronde 2): omgeving zonder GOOGLE_ADS_DEVELOPER_TOKEN -> credentialsVoorBureau
    // (productDeel + de koppeling van het bureau) -> syncClient -> verzoeken. Sinds 8 december 2026 op
    // een BUREAUKOPPELING: zonder bureau zijn er geen credentials meer. Het platformtoken staat er
    // wel, om te laten zien dat het niet gebruikt wordt.
    sb.seed("agency_connections", [{ agency_id: "bureau-a", provider: "google_ads", external_id: null, token_ref: "oauth_google_ads_bureau-a", scopes: [], status: "actief", expires_at: null, connected_at: null, last_refreshed_at: null, last_error: null }]);
    const rpc = sb.rpc.bind(sb);
    sb.rpc = async (naam: string, args?: Record<string, unknown>) => {
      const uit = await rpc(naam, args);
      return naam === "lees_oauth_geheim" ? { data: "rt-g-dt", error: null } : uit;
    };
    delete process.env.GOOGLE_ADS_DEVELOPER_TOKEN;
    process.env.GOOGLE_ADS_CLIENT_ID = "gcid"; process.env.GOOGLE_ADS_CLIENT_SECRET = "gsec"; process.env.GOOGLE_ADS_REFRESH_TOKEN = "rt-platform";
    const bc = await credentialsVoorBureau(sb as never, "bureau-a");
    wisKanaalEnv();
    check("G-dt: credentials van het bureau (rt-g-dt), zonder de sleutel developerToken",
      bc !== null && bc.bron === "bureau" && bc.credentials.refreshToken === "rt-g-dt" && !("developerToken" in bc.credentials), JSON.stringify(bc?.bron ?? null));
    if (!bc) return;
    const r = await draai(sb, "k1", "111", "rt-g-dt", { credentials: bc.credentials });
    check("G-dt: sync zonder developer token slaagt", r.status === "success", `${r.status} ${r.errorSummary}`);
    const g = nep.verzoeken.filter((v) => v.url.includes("googleads.googleapis.com"));
    check("G-dt: geen developer-token-header, wel verzoeken", g.length > 0 && g.every((v) => !("developer-token" in v.headers)), JSON.stringify(g.map((v) => v.headers["developer-token"])));
    const wissels = nep.verzoeken.filter((v) => v.url === TOKEN);
    check("G-dt: de tokenwissel gebruikt rt-g-dt, nooit rt-platform",
      wissels.length > 0 && wissels.every((v) => v.body.includes("rt-g-dt") && !v.body.includes("rt-platform")), JSON.stringify(wissels.map((v) => v.body.includes("rt-platform"))));
    check("G-dt: statusrij success", status(sb, "k1")[0]?.last_sync_status === "success", JSON.stringify(status(sb, "k1")));
  });

  // ── G-ing en G-geen: geen terugval op de omgeving (8 december 2026) ────────
  // Tot 8 december 2026 las een bureau zonder of met een ingetrokken koppeling met het token en de
  // MCC van het platform. Nu: geen credentials, de nachtsync slaat de accounts over, en ook als de
  // splitsing k1 had doorgelaten start de credentials-laag geen sync en doet het cronpad nul verzoeken
  // (G-net vangt elk verzoek, want deze scenario's hebben geen enkele regel).
  for (const [naam, rijen, toestand] of [
    ["G-ing", [{ agency_id: "bureau-a", provider: "google_ads", external_id: null, token_ref: null, scopes: [], status: "ingetrokken", expires_at: null, connected_at: null, last_refreshed_at: null, last_error: "ingetrokken door het bureau" }], "ingetrokken"],
    ["G-geen", [], "niet_gekoppeld"],
  ] as const) {
    await scenario(naam, [], async () => {
      const sb = nieuweSb();
      zaai(sb, "k1");
      if (rijen.length > 0) sb.seed("agency_connections", [...rijen]);
      process.env.GOOGLE_ADS_CLIENT_ID = "gcid"; process.env.GOOGLE_ADS_CLIENT_SECRET = "gsec";
      process.env.GOOGLE_ADS_REFRESH_TOKEN = "rt-platform"; process.env.GOOGLE_ADS_MANAGER_CUSTOMER_ID = "999";
      const bc = await credentialsVoorBureau(sb as never, "bureau-a");
      check(`${naam}: credentialsVoorBureau null, ook met omgevingstoken en MCC`, bc === null, JSON.stringify(bc?.bron ?? null));
      const t = await googleToegangVoorBureau(sb as never, "bureau-a");
      check(`${naam}: googleToegangVoorBureau zegt ${toestand}`, !t.ok && t.toestand === toestand, JSON.stringify(t));
      if (toestand === "ingetrokken") check(`${naam}: de melding zegt 'Koppel opnieuw'`, !t.ok && t.melding.includes("Koppel opnieuw"));
      const standen = await leesKoppelingStanden(sb as never);
      const split = splitsOpKoppeling([{ clientId: "k1", agencyId: "bureau-a" }], (k) => k.agencyId, "google", standen, process.env);
      check(`${naam}: de nachtsync slaat k1 over (geen terugval-token voor Google)`,
        split.draaien.length === 0 && split.overgeslagen.get("bureau-a")?.[0]?.clientId === "k1", JSON.stringify({ draaien: split.draaien, over: [...split.overgeslagen.keys()] }));
      // De tweede laag, LOS van de splitsing. De cron-route geeft wat de splitsing laat draaien aan
      // credentialsVoorBureau en alleen wat credentials heeft aan syncClient. Een eerdere versie liep
      // hier alleen over split.draaien, maar die is hierboven al leeg geëist: de lus draaide nooit en
      // de check "nul verzoeken" bleef groen met de omgevingsterugval teruggezet (review ronde 3,
      // nagedraaid). Daarom hier voor k1 het pad zoals de cron hem zou lopen ALS de splitsing hem had
      // doorgelaten: geeft de credentials-laag dan toch iets (de oude terugval op rt-platform), dan
      // doet syncClient een tokenwissel en faalt deze check, onafhankelijk van de splitsing.
      const alsDeSplitsingHemDoorliet = [{ clientId: "k1", agencyId: "bureau-a" }];
      let syncs = 0;
      for (const k of alsDeSplitsingHemDoorliet) {
        const c = await credentialsVoorBureau(sb as never, k.agencyId);
        if (c) { syncs += 1; await draai(sb, k.clientId, "111", c.credentials.refreshToken, { credentials: c.credentials }); }
      }
      await nep.wachtTotStil();
      check(`${naam}: ook als de splitsing k1 doorliet, start de credentials-laag geen sync en doet het cronpad nul verzoeken (geen tokenwissel met rt-platform)`,
        syncs === 0 && nep.verzoeken.length === 0, JSON.stringify({ syncs, verzoeken: nep.verzoeken.map((v) => v.url) }));
      wisKanaalEnv();
    });
  }

  // ── G-c1b: twee klanten van twee bureaus, het token van de tweede is dood ──
  await scenario("G-c1b", [
    { naam: "token per bureau", past: (v) => v.url === TOKEN, antwoord: (v) => v.body.includes("rt-dood") ? { status: 400, json: { error: "invalid_grant", error_description: "Token has been expired or revoked." } } : { json: { access_token: "at", expires_in: 3600 } } },
    stroom("111 accountmaanden", (q, v) => vanKlant(v, "111") && isAccountMaanden(q), tweeMaanden),
    standaardLeeg,
  ], async () => {
    const sb = nieuweSb();
    zaai(sb, "k1");
    zaai(sb, "k2");
    const [r1, r2] = await Promise.all([draai(sb, "k1", "111", "rt-levend-c1b"), draai(sb, "k2", "222", "rt-dood-c1b")]);
    check("G-c1b: k1 success met zijn eigen token", r1.status === "success", `${r1.status} ${r1.errorSummary}`);
    check("G-c1b: k2 toegang_verlopen met het dode token", r2.toegangsfout === "token_ingetrokken" && status(sb, "k2")[0]?.last_sync_status === "toegang_verlopen", JSON.stringify(status(sb, "k2")));
    check("G-c1b: k1 blijft success", status(sb, "k1")[0]?.last_sync_status === "success");
  });

  // ── G-c2: afgekapte stroom op een getter met catch ─────────────────────────
  await scenario("G-c2", [tokenGoed, stroom("zoekwoorden afgekapt", isZoekwoorden, { tekst: '[{"results":[{"keyw' }), stroom("accountmaanden", isAccountMaanden, tweeMaanden), standaardLeeg], async () => {
    const sb = nieuweSb();
    zaai(sb, "k1");
    const r = await draai(sb, "k1", "111", "rt-g-c2");
    const kw = ds(r, "ads_keyword_performance_monthly");
    check("G-c2: zoekwoorden-dataset failed met de getter", kw?.success === false && String(kw?.error).includes("getKeywordPerformanceByMonth"), JSON.stringify(kw));
    check("G-c2: zoekwoordentabel leeg", (sb.tables.ads_keyword_performance_monthly ?? []).length === 0);
    check("G-c2: run partial, laatste geslaagde sync oud", r.status === "partial" && status(sb, "k1")[0]?.last_successful_sync_at === OUDE_SYNC, `${r.status}`);
  });

  // ── G-c3: apparaten, campagnevraag 500 ─────────────────────────────────────
  await scenario("G-c3", [
    tokenGoed,
    stroom("apparaat-campagne 500", isApparaatCampagne, { status: 500, json: { error: { code: 500, status: "INTERNAL", message: "Internal error encountered." } } }),
    stroom("apparaat-account 1 rij", isApparaatAccount, { json: [{ results: [maandRij("2026-11-01", { device: "MOBILE" })] }] }),
    stroom("accountmaanden", isAccountMaanden, tweeMaanden),
    standaardLeeg,
  ], async () => {
    const sb = nieuweSb();
    zaai(sb, "k1");
    const r = await draai(sb, "k1", "111", "rt-g-c3");
    const dev = ds(r, "ads_device_performance_monthly");
    check("G-c3: apparaten-dataset failed", dev?.success === false && String(dev?.error).includes("getDevicePerformanceByMonth"), JSON.stringify(dev));
    check("G-c3: geen halve apparaattabel (ook de accountrij niet)", (sb.tables.ads_device_performance_monthly ?? []).length === 0, String((sb.tables.ads_device_performance_monthly ?? []).length));
    check("G-c3: run partial", r.status === "partial", r.status);
    check("G-c3: de oorspronkelijke melding staat in de foutregel", String(dev?.error).includes("500"), String(dev?.error));
  });

  // ── G-c4: afgekapte stroom op accountmaanden (geen catch) ───────────────────
  await scenario("G-c4", [tokenGoed, stroom("accountmaanden afgekapt", isAccountMaanden, { tekst: '[{"results":[{"segments":{"mon' }), standaardLeeg], async () => {
    const sb = nieuweSb();
    zaai(sb, "k1");
    const voor = foto(sb, "ads_account_monthly_legacy");
    const r = await draai(sb, "k1", "111", "rt-g-c4");
    check("G-c4: failed via het vroege pad", r.status === "failed" && String(r.errorSummary).startsWith("API fetch failed:"), `${r.status} ${r.errorSummary}`);
    check("G-c4: niets geschreven", foto(sb, "ads_account_monthly_legacy") === voor);
    check("G-c4: statusrij failed/stale", status(sb, "k1")[0]?.last_sync_status === "failed", JSON.stringify(status(sb, "k1")));
  });

  // ── G-c5: stroom die halverwege breekt (200 met een error-batch) ───────────
  const halveStroom: NepAntwoord = { json: [{ results: [maandRij("2025-10-01")] }, { error: { code: 503, status: "UNAVAILABLE", message: "The service is currently unavailable." } }] };
  await scenario("G-c5 accountmaanden", [tokenGoed, stroom("accountmaanden half", isAccountMaanden, halveStroom), standaardLeeg], async () => {
    const sb = nieuweSb();
    zaai(sb, "k1");
    const voor = foto(sb, "ads_account_monthly_legacy");
    const r = await draai(sb, "k1", "111", "rt-g-c5a");
    check("G-c5: een halve stroom op accountmaanden is een mislukte run, geen volledige", r.status === "failed" && String(r.errorSummary).includes("stream"), `${r.status} ${r.errorSummary}`);
    check("G-c5: niets geschreven", foto(sb, "ads_account_monthly_legacy") === voor);
    check("G-c5: laatste geslaagde sync oud", status(sb, "k1")[0]?.last_successful_sync_at === OUDE_SYNC);
  });
  await scenario("G-c5 zoekwoorden", [tokenGoed, stroom("zoekwoorden half", isZoekwoorden, { json: [{ results: [] }, { error: { code: 500, status: "INTERNAL", message: "Internal error encountered." } }] }), stroom("accountmaanden", isAccountMaanden, tweeMaanden), standaardLeeg], async () => {
    const sb = nieuweSb();
    zaai(sb, "k1");
    const r = await draai(sb, "k1", "111", "rt-g-c5b");
    const kw = ds(r, "ads_keyword_performance_monthly");
    check("G-c5: zoekwoorden met een error-batch: dataset failed, run partial", kw?.success === false && r.status === "partial", `${JSON.stringify(kw)} ${r.status}`);
  });
  await scenario("G-c5 401 in de stroom", [tokenGoed, stroom("accountmaanden 401 in stroom", isAccountMaanden, { json: [{ error: { code: 401, status: "UNAUTHENTICATED", message: "Request had invalid authentication credentials." } }] }), standaardLeeg], async () => {
    const sb = nieuweSb();
    zaai(sb, "k1");
    const r = await draai(sb, "k1", "111", "rt-g-c5c");
    check("G-c5: een 401 midden in de stroom is een toegangsfout", r.status === "failed" && r.toegangsfout === "geweigerd", `${r.status} ${r.toegangsfout} ${r.errorSummary}`);
  });

  // ── G-b4: 401 UNAUTHENTICATED met CUSTOMER_NOT_FOUND (het customer_id, niet het token) ─
  const klantNietGevonden = { code: 401, status: "UNAUTHENTICATED", message: "Request had invalid authentication credentials.", details: [{ "@type": "type.googleapis.com/google.ads.googleads.v23.errors.GoogleAdsFailure", errors: [{ errorCode: { authenticationError: "CUSTOMER_NOT_FOUND" }, message: "No customer found for the provided customer id." }] }] };
  for (const [vorm, antwoord] of [["HTTP 401", { status: 401, json: { error: klantNietGevonden } }], ["401 in de stroom", { json: [{ error: klantNietGevonden }] }]] as const) {
    await scenario(`G-b4 ${vorm}`, [tokenGoed, stroom("klant niet gevonden", () => true, antwoord as NepAntwoord)], async () => {
      const sb = nieuweSb();
      zaai(sb, "k1");
      const r = await draai(sb, "k1", "111", `rt-g-b4-${vorm.length}`);
      check(`G-b4 ${vorm}: failed, GEEN toegangsfout (opnieuw koppelen lost een fout customer_id niet op)`, r.status === "failed" && r.toegangsfout === null && String(r.errorSummary).includes("CUSTOMER_NOT_FOUND"), `${r.status} ${r.toegangsfout} ${r.errorSummary}`);
      const st = status(sb, "k1")[0];
      check(`G-b4 ${vorm}: statusrij failed/stale, niet toegang_verlopen`, st?.last_sync_status === "failed" && st?.freshness_status === "stale", JSON.stringify(st));
    });
  }

  // ── G-c6: geo per maand 500 ─────────────────────────────────────────────────
  await scenario("G-c6", [tokenGoed, stroom("geo maand 500", isGeoMaand, { status: 500, json: { error: { code: 500, status: "INTERNAL", message: "Internal error encountered." } } }), stroom("accountmaanden", isAccountMaanden, tweeMaanden), standaardLeeg], async () => {
    const sb = nieuweSb();
    zaai(sb, "k1");
    const r = await draai(sb, "k1", "111", "rt-g-c6");
    const geo = ds(r, "ads_geo_performance_monthly");
    check("G-c6: geo-dataset failed (niet 'geslaagd, 0 rijen')", geo?.success === false, JSON.stringify(geo));
    check("G-c6: de landtabellen die uit geo komen ook", ds(r, "ads_country_monthly")?.success === false, JSON.stringify(ds(r, "ads_country_monthly")));
    check("G-c6: run partial, laatste geslaagde sync oud", r.status === "partial" && status(sb, "k1")[0]?.last_successful_sync_at === OUDE_SYNC, r.status);
  });

  // ── G-d: het dagpad (google_dag_stand aanwezig) ─────────────────────────────
  const DAGTABELLEN = ["ads_account_daily", "ads_country_daily", "ads_region_daily", "ads_campaign_daily", "google_ads_checkout_funnel_daily"];
  function zaaiDagstand(sb: FakeSupabase): void {
    sb.seed("google_dag_stand", DAGTABELLEN.map((tabel) => ({ client_id: "k1", tabel, vanaf: "2026-01-01", tot: "2026-11-30", conversie_selectie: "" })));
    const dagen: string[] = [];
    for (let d = 7; d <= 30; d++) dagen.push(`2026-11-${String(d).padStart(2, "0")}`);
    sb.seed("ads_account_daily", dagen.map((date) => ({ client_id: "k1", date, cost: 5 })));
  }
  const totVan = (sb: FakeSupabase, tabel: string) => (sb.tables.google_dag_stand ?? []).find((r) => r.tabel === tabel)?.tot;
  await scenario("G-d1", [tokenGoed, stroom("accountmaanden", isAccountMaanden, tweeMaanden), standaardLeeg], async () => {
    const sb = nieuweSb({ dagpad: true });
    zaai(sb, "k1");
    zaaiDagstand(sb);
    const voor = foto(sb, "ads_account_daily");
    const r = await draai(sb, "k1", "111", "rt-g-d1");
    const dag = ds(r, "ads_account_daily");
    check("G-d1: leeg dagantwoord voor dagen met accountrijen: failed met leeg antwoord", dag?.success === false && String(dag?.error).includes("leeg antwoord"), JSON.stringify(dag));
    check("G-d1: de dagstand van ads_account_daily schuift niet op", totVan(sb, "ads_account_daily") === "2026-11-30", String(totVan(sb, "ads_account_daily")));
    check("G-d1: de accountdagen ongewijzigd", foto(sb, "ads_account_daily") === voor);
    check("G-d1: tabellen die legitiem leeg mogen zijn, schuiven wel op", totVan(sb, "ads_country_daily") === "2026-12-06", String(totVan(sb, "ads_country_daily")));
    check("G-d1: run partial", r.status === "partial", r.status);
  });
  await scenario("G-d2", [
    tokenGoed,
    stroom("dag december 401", (q) => isAccountDagen(q) && q.includes("'2026-12-01'"), { status: 401, json: { error: { code: 401, status: "UNAUTHENTICATED", message: "Request had invalid authentication credentials." } } }),
    stroom("dag november", (q) => isAccountDagen(q), { json: [{ results: [dagRij("2026-11-29"), dagRij("2026-11-30")] }] }),
    stroom("accountmaanden", isAccountMaanden, tweeMaanden),
    standaardLeeg,
  ], async () => {
    const sb = nieuweSb({ dagpad: true });
    zaai(sb, "k1");
    zaaiDagstand(sb);
    const r = await draai(sb, "k1", "111", "rt-g-d2");
    const dag = ds(r, "ads_account_daily");
    check("G-d2: 401 in het decemberstuk: dagtabel failed", dag?.success === false && String(dag?.error).includes("getAccountMetricsByDay"), JSON.stringify(dag));
    check("G-d2: de stand blijft op het laatste geslaagde stuk (november)", totVan(sb, "ads_account_daily") === "2026-11-30", String(totVan(sb, "ads_account_daily")));
    check("G-d2: run partial (de maandsync slaagde)", r.status === "partial", r.status);
  });

  // ── G-e: de eerste echte sync (8 december 2026, sync_runs 16c3493a) ─────────
  const FAILURE = "type.googleapis.com/google.ads.googleads.v23.errors.GoogleAdsFailure";
  const ongeldig = (code: Record<string, string>, melding: string, veld: string): NepAntwoord => ({
    status: 400,
    json: { error: { code: 400, message: "Request contains an invalid argument.", status: "INVALID_ARGUMENT", details: [{ "@type": FAILURE, errors: [{ errorCode: code, message: melding, location: { fieldPathElements: [{ fieldName: veld }] } }], requestId: "req-1" }] } },
  });
  const isRegio = (q: string) => /FROM geographic_view/.test(q) && /segments\.geo_target_state/.test(q);
  const selectVan = (q: string) => /SELECT(.*?)FROM/.exec(q)?.[1] ?? "";
  // Zoals Google op 8 december 2026 (sync_runs, request-id uTM4NaLOxblBt9TkrDuWbQ): de regioquery met
  // campaign.status in de WHERE maar niet in de SELECT is ongeldig. Letterlijk de live errorCode en melding.
  const regioRegel = (naam: string, segment: RegExp, rij: (q: string) => Record<string, unknown>): NepRegel => stroom(naam, (q) => isRegio(q) && segment.test(q), (v) => {
    const q = gaql(v);
    if (/WHERE.*campaign\.status/.test(q) && !/campaign\.status/.test(selectVan(q))) {
      return ongeldig({ queryError: "EXPECTED_REFERENCED_FIELD_IN_SELECT_CLAUSE" }, "The following field must be present in SELECT clause: 'campaign.status'.", "query");
    }
    return { json: [{ results: [rij(q)] }] };
  });
  const staatRij = (seg: Record<string, string>) => ({
    campaign: { id: "c1", name: "Zoeken VS", status: "ENABLED" }, geographicView: { locationType: "LOCATION_OF_PRESENCE" },
    segments: { geoTargetState: "geoTargetConstants/21137", ...seg },
    metrics: { impressions: "100", clicks: "5", costMicros: "20000000", conversions: 1, conversionsValue: 10 },
  });
  const staatNamen = stroom("staatnamen", (q) => /FROM geo_target_constant/.test(q), { json: [{ results: [{ geoTargetConstant: { resourceName: "geoTargetConstants/21137", name: "California", countryCode: "US" } }] }] });

  // De nep zelf: de query van vóór de reparatie (zonder campaign.status in de SELECT) krijgt de live fout,
  // en die fout staat leesbaar in de melding. Anders bewijst het slagen hieronder niets.
  {
    const oud = "SELECT campaign.id, campaign.name, segments.geo_target_state, segments.month, metrics.impressions FROM geographic_view WHERE segments.date BETWEEN '2025-10-01' AND '2026-12-06' AND campaign.status IN ('ENABLED', 'PAUSED') AND geographic_view.location_type = 'LOCATION_OF_PRESENCE' AND metrics.impressions > 0";
    const regel = regioRegel("regio", /segments\.month/, () => ({}));
    const antwoord = (typeof regel.antwoord === "function" ? regel.antwoord({ url: STREAM, methode: "POST", body: JSON.stringify({ query: oud }), headers: {} }) : regel.antwoord);
    const melding = googleAdsHttpFout(antwoord.status ?? 200, JSON.stringify(antwoord.json));
    check("G-e1 nep: de oude regioquery krijgt de live fout, leesbaar", antwoord.status === 400 && foutKern(melding).includes("queryError.EXPECTED_REFERENCED_FIELD_IN_SELECT_CLAUSE: The following field must be present in SELECT clause: 'campaign.status'") && foutKern(melding).includes("[veld: query]") && !foutKern(melding).includes("|| ruw:"), foutKern(melding));
  }
  const regioQueries: string[] = [];
  let staatVragen = 0;
  let dagRegioVragen = 0;
  await scenario("G-e1 maand en dag", [
    tokenGoed,
    regioRegel("regio per maand", /segments\.month/, (q) => { regioQueries.push(q); return staatRij({ month: "2026-11-01" }); }),
    regioRegel("regio per dag", /segments\.date,/, (q) => { regioQueries.push(q); dagRegioVragen++; return staatRij({ date: "2026-11-30" }); }),
    stroom("staatnamen (geteld)", (q) => /FROM geo_target_constant/.test(q), () => { staatVragen++; return staatNamen.antwoord as NepAntwoord; }),
    stroom("accountmaanden", isAccountMaanden, tweeMaanden),
    standaardLeeg,
  ], async () => {
    const sb = nieuweSb({ dagpad: true });
    zaai(sb, "k1");
    const r = await draai(sb, "k1", "111", "rt-g-e1");
    const maand = ds(r, "ads_region_monthly");
    const dag = ds(r, "ads_region_daily");
    check("G-e1: campaign.status staat in de SELECT van beide regioqueries", regioQueries.length >= 2 && regioQueries.every((q) => /campaign\.status/.test(selectVan(q))), regioQueries.map(selectVan).join(" | "));
    check("G-e1: ads_region_monthly geslaagd, met de staat", maand?.success === true && (maand?.rows ?? 0) >= 1, JSON.stringify(maand));
    check("G-e1: ads_region_daily geslaagd", dag?.success === true, JSON.stringify(dag));
    const rij = (sb.tables.ads_region_monthly ?? []).find((x) => x.client_id === "k1");
    check("G-e1: de staatnaam opgelost (California)", JSON.stringify(rij ?? {}).includes("California"), JSON.stringify(rij));
    // Het quotum (kop van lib/sync/quotum.ts): de regio-inhaalslag zonder stand haalt hoogstens zes
    // maandstukken per run, en de staatnamen worden per run één keer opgezocht, niet per stuk.
    check("G-e1: de regio per dag haalt hoogstens GOOGLE_DAG_MAX_STUKKEN maandstukken in (24 sinds 11 december 2026)", dagRegioVragen >= 1 && dagRegioVragen <= (GOOGLE_DAG_MAX_STUKKEN.ads_region_daily ?? 0), String(dagRegioVragen));
    check("G-e1: de staatnamen één keer opgezocht voor maand en alle dagstukken samen", staatVragen === 1, String(staatVragen));
  });

  // ── G-e4: PMax-zoekcategorieën zonder segments.date in de SELECT ─────────────
  // Zoals Google op 8 december 2026: segments.date selecteren mag alleen met een filter op één
  // campaign_search_term_insight.id. Per maand een venster in de WHERE, zonder datum in de SELECT.
  const insightQueries: string[] = [];
  await scenario("G-e4", [
    tokenGoed,
    stroom("PMax-campagnes", (q) => /FROM campaign\b/.test(q) && /'PERFORMANCE_MAX'/.test(q) && /SELECT campaign\.id, campaign\.name FROM/.test(q), { json: [{ results: [{ campaign: { id: "901", name: "PMax Shop" } }] }] }),
    stroom("insights", (q) => /FROM campaign_search_term_insight/.test(q), (v) => {
      const q = gaql(v);
      insightQueries.push(q);
      if (/segments\.date/.test(selectVan(q)) && !/campaign_search_term_insight\.id\s*=/.test(q)) {
        return ongeldig({ searchTermInsightError: "REQUIRES_FILTER_BY_SINGLE_RESOURCE" }, "\"segments.date\" can only be selected when filtering by a single 'campaign_search_term_insight.id' in WHERE clause.", "query");
      }
      if (!/campaign_search_term_insight\.campaign_id = 901/.test(q)) return { status: 400, json: { error: { code: 400, status: "INVALID_ARGUMENT", message: "nep: zonder campagnefilter" } } };
      const nov = q.includes("'2026-11-01' AND '2026-11-30'");
      return { json: [{ results: [
        { campaignSearchTermInsight: { campaignId: "901", categoryLabel: "kassen" }, metrics: { impressions: nov ? "300" : "40", clicks: "6", conversions: 1, conversionsValue: 25 } },
        { campaignSearchTermInsight: { campaignId: "901", categoryLabel: "" }, metrics: { impressions: "10", clicks: "0", conversions: 0, conversionsValue: 0 } },
      ] }] };
    }),
    standaardLeeg,
  ], async () => {
    const sb = nieuweSb();
    zaai(sb, "k1");
    // Een oudere maand die er al stond: blijft staan, want alleen de opgehaalde maanden worden vervangen.
    sb.seed("ads_pmax_search_categories", [
      { client_id: "k1", month: "2026-06-01", campaign_id: "901", campaign_name: "PMax Shop", category_label: "kassen", impressions: 7 },
      { client_id: "k1", month: "2026-11-01", campaign_id: "901", campaign_name: "PMax Shop", category_label: "oud", impressions: 1 },
      // Een PMax-campagne die deze maand gepauzeerd is: de query haalt alleen ENABLED op, dus zijn rijen blijven.
      { client_id: "k1", month: "2026-11-01", campaign_id: "902", campaign_name: "PMax Gepauzeerd", category_label: "tuin", impressions: 12 },
    ]);
    const r = await draai(sb, "k1", "111", "rt-g-e4");
    const cat = ds(r, "ads_pmax_search_categories");
    check("G-e4: ads_pmax_search_categories geslaagd", cat?.success === true && cat.rows === 4, JSON.stringify(cat));
    check("G-e4: geen segments.date in de SELECT, wel een maandvenster in de WHERE", insightQueries.length > 0 && insightQueries.every((q) => !/segments\.date/.test(selectVan(q)) && /WHERE segments\.date BETWEEN '\d{4}-\d{2}-\d{2}' AND '\d{4}-\d{2}-\d{2}'/.test(q)), insightQueries.join(" | "));
    check("G-e4: twee verzoeken per campagne (laatste volle maand + lopende), niet dertien", insightQueries.length === 2 && insightQueries.some((q) => q.includes("'2026-11-01' AND '2026-11-30'")) && insightQueries.some((q) => q.includes("'2026-12-01' AND '2026-12-06'")), insightQueries.join(" | "));
    const rijen = (sb.tables.ads_pmax_search_categories ?? []).filter((x) => x.client_id === "k1");
    const nov = rijen.find((x) => x.month === "2026-11-01" && x.category_label === "kassen");
    check("G-e4: per maand een rij per categorie, met de cijfers van dat venster en zonder kosten", nov?.impressions === 300 && nov?.cost === null && rijen.some((x) => x.month === "2026-12-01" && x.category_label === "kassen" && x.impressions === 40), JSON.stringify(rijen));
    check("G-e4: de oudere maand blijft staan, de opgehaalde maand is vervangen", rijen.some((x) => x.month === "2026-06-01") && !rijen.some((x) => x.category_label === "oud"), JSON.stringify(rijen));
    check("G-e4: een gepauzeerde campagne (niet opgehaald) houdt zijn rijen in de opgehaalde maand", rijen.some((x) => x.campaign_id === "902" && x.month === "2026-11-01" && x.impressions === 12), JSON.stringify(rijen));
  });
  check("G-e4: pmaxCategorieMaanden: laatste volle + lopende, begrensd door het venster",
    JSON.stringify(pmaxCategorieMaanden("2025-10-01", "2026-12-06")) === JSON.stringify([{ maand: "2026-11-01", van: "2026-11-01", tot: "2026-11-30" }, { maand: "2026-12-01", van: "2026-12-01", tot: "2026-12-06" }])
    && JSON.stringify(pmaxCategorieMaanden("2026-11-15", "2026-12-06")[0]) === JSON.stringify({ maand: "2026-11-01", van: "2026-11-15", tot: "2026-11-30" })
    && JSON.stringify(pmaxCategorieMaanden("2026-01-01", "2026-01-31").map((m) => m.maand)) === JSON.stringify(["2026-01-01"])
    && pmaxCategorieMaanden("2026-03-01", "2026-03-01").length === 1,
    JSON.stringify(pmaxCategorieMaanden("2026-01-01", "2026-01-31")));

  const isVideoPlacements = (q: string) => /FROM detail_placement_view/.test(q);
  const isAdMeta = (q: string) => /FROM ad_group_ad\b/.test(q) && /ad_group_ad\.ad\.final_urls/.test(q);
  const gezien: string[] = [];
  await scenario("G-e2/G-e3", [
    tokenGoed,
    // Zoals Google: een query met een enumwaarde die v23 niet kent, is ongeldig.
    stroom("DISCOVERY is geen enumwaarde", (q) => { gezien.push(q); return /'DISCOVERY'/.test(q); }, ongeldig({ queryError: "BAD_ENUM_CONSTANT" }, "Invalid enum value: DISCOVERY.", "query")),
    stroom("video placements", isVideoPlacements, { json: [{ results: [{ campaign: { id: "c9", name: "YouTube" }, detailPlacementView: { placement: "UCx", displayName: "Kanaal", placementType: "YOUTUBE_CHANNEL", targetUrl: "" }, metrics: { impressions: "100", clicks: "2", costMicros: "3000000", conversions: 0, conversionsValue: 0, videoTrueviewViews: "40" } }] }] }),
    stroom("ad meta: dezelfde ad in twee ad groups", isAdMeta, { json: [{ results: [
      { campaign: { name: "Zoeken" }, adGroup: { name: "Groep B" }, adGroupAd: { status: "PAUSED", ad: { id: "777", type: "RESPONSIVE_SEARCH_AD", finalUrls: ["https://voorbeeld.nl/a"] } } },
      { campaign: { name: "Zoeken" }, adGroup: { name: "Groep A" }, adGroupAd: { status: "ENABLED", ad: { id: "777", type: "RESPONSIVE_SEARCH_AD", finalUrls: ["https://voorbeeld.nl/a"] } } },
      { campaign: { name: "Zoeken" }, adGroup: { name: "Groep A" }, adGroupAd: { status: "ENABLED", ad: { id: "778", type: "RESPONSIVE_SEARCH_AD", finalUrls: ["https://voorbeeld.nl/b"] } } },
    ] }] }),
    standaardLeeg,
  ], async () => {
    const sb = nieuweSb();
    zaai(sb, "k1");
    const r = await draai(sb, "k1", "111", "rt-g-e2");
    check("G-e2: geen enkele query noemt DISCOVERY", gezien.length > 0 && !gezien.some((q) => /'DISCOVERY'/.test(q)), String(gezien.filter((q) => /'DISCOVERY'/.test(q)).length));
    const vp = ds(r, "ads_video_placements");
    check("G-e2: ads_video_placements geslaagd", vp?.success === true && vp.rows === 1, JSON.stringify(vp));
    const meta = ds(r, "google_ads_ad_meta");
    check("G-e3: google_ads_ad_meta geslaagd (geen 'cannot affect row a second time')", meta?.success === true && meta.rows === 2, JSON.stringify(meta));
    const rijen = (sb.tables.google_ads_ad_meta ?? []).filter((x) => x.client_id === "k1");
    const ad777 = rijen.filter((x) => x.ad_id === "777");
    check("G-e3: één rij voor de gedeelde ad, de actieve koppeling", ad777.length === 1 && ad777[0].ad_group_name === "Groep A" && ad777[0].status === "ENABLED" && ad777[0].final_url === "https://voorbeeld.nl/a", JSON.stringify(ad777));
  });

  // De nep zelf: twee rijen met dezelfde sleutel in één upsert is een fout, zoals in Postgres. Anders
  // bewijst G-e3 niets.
  {
    const sb = new FakeSupabase({ upsertOpSleutel: true });
    const { error } = await (sb.from("google_ads_ad_meta").upsert([{ client_id: "k1", ad_id: "1" }, { client_id: "k1", ad_id: "1" }], { onConflict: "client_id,ad_id" }) as unknown as Promise<{ error: { message: string } | null }>);
    check("G-e3: de nep weigert een dubbele sleutel in één upsert", String(error?.message).includes("cannot affect row a second time"), JSON.stringify(error));
  }

  await nep.wachtTotStil();
  check("G-net: over alle scenario's geen verzoek zonder regel", alleOnbekend.length === 0, alleOnbekend.map((v) => v.url).join(", "));

  const { passed, failed } = uitslag();
  console.log(`\n${passed} geslaagd, ${failed} gefaald`);
  process.exit(failed > 0 ? 1 : 0);
}

main().catch((e) => { console.error(e); process.exit(1); });
