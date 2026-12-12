// De Google-leesroutes lezen met de koppeling van het BUREAU VAN DE KLANT, nooit met het token of
// de MCC van het platform (docs/google-verificatie-aanvraag.md, blokkades 1 en 3; kop van
// lib/tenancy/credentials.ts). Geen netwerk: fetch is vervangen; Supabase (accounts,
// agency_connections, de kluis-rpc), de Google-tokenwissel en Google Ads worden nagebootst.
// Draaien: tsx --tsconfig ./tsconfig.json lib/api/__google_routes_bureau_test.ts
//
// Opzet: klant gads-123 hoort bij bureau A (token rt-A), gads-456 bij bureau B (token rt-B),
// gads-789 bestaat niet. De omgeving heeft WEL een platformtoken (rt-PLATFORM) en een platform-MCC:
// tot 8 december 2026 las elke route hiermee, ongeacht het bureau. De tokenwissel geeft
// "at-" + refresh token terug, zodat elk Google-verzoek aan zijn Authorization-header laat zien met
// wiens token het ging.

import { nepBureauSupabase, nieuweBureauStaat, type NepBureauStaat } from "./__nep_bureau_supabase";

process.env.GOOGLE_ADS_CLIENT_ID = "c";
process.env.GOOGLE_ADS_CLIENT_SECRET = "s";
delete process.env.GOOGLE_ADS_DEVELOPER_TOKEN;
process.env.GOOGLE_ADS_REFRESH_TOKEN = "rt-PLATFORM";
process.env.GOOGLE_ADS_MANAGER_CUSTOMER_ID = "9999999999";
process.env.GOOGLE_MERCHANT_ACCOUNT_ID = "platform-merchant";
process.env.NEXT_PUBLIC_SUPABASE_URL = "http://sb.invalid";
process.env.SUPABASE_URL = "http://sb.invalid";
process.env.SUPABASE_SERVICE_ROLE_KEY = "k";
// Geen anon key: getAuthUser geeft dan null (geen sessie), zoals een niet-ingelogde aanroeper.
delete process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
process.env.OPENROUTER_API_KEY = "nep-sleutel-nooit-gebruikt";
process.env.O1_AUTH_ENFORCED = "false";
delete process.env.VERCEL;
delete process.env.VERCEL_ENV;

let passed = 0, failed = 0;
function check(label: string, cond: boolean, detail = ""): void {
  if (cond) { passed += 1; console.log(`  PASS  ${label}`); }
  else { failed += 1; console.error(`  FAIL  ${label}  ${detail}`); }
}

const json = (b: unknown, status = 200) => new Response(JSON.stringify(b), { status, headers: { "content-type": "application/json" } });

let staat: NepBureauStaat = nieuweBureauStaat();
function standaardStaat(): NepBureauStaat {
  return nieuweBureauStaat({
    accounts: { "gads-123": "A", "gads-456": "B" },
    koppelingen: { A: { status: "actief", token: "rt-A" }, B: { status: "actief", token: "rt-B" } },
  });
}

const googleVerzoeken: { klant: string; auth: string }[] = [];
const tokenWissels: string[] = [];
const overig: string[] = [];
/** PATCH-verzoeken op agency_connections: { url, body }. */
const koppelingUpdates: { url: string; body: Record<string, unknown> }[] = [];

globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
  const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
  if (url.startsWith("https://oauth2.googleapis.com/token")) {
    const rt = new URLSearchParams(String(init?.body ?? "")).get("refresh_token") ?? "";
    tokenWissels.push(rt);
    // Een token met "dood" erin is bij Google ingetrokken (bv. via myaccount.google.com).
    if (rt.includes("dood")) return json({ error: "invalid_grant", error_description: "Token has been expired or revoked." }, 400);
    return json({ access_token: `at-${rt}`, expires_in: 3600 });
  }
  if (url.startsWith("http://sb.invalid")) {
    if (init?.method === "PATCH" && url.includes("/rest/v1/agency_connections")) {
      koppelingUpdates.push({ url: decodeURIComponent(url), body: JSON.parse(String(init.body ?? "{}")) as Record<string, unknown> });
      return json([]);
    }
    const nep = await nepBureauSupabase(staat, url, init);
    if (nep) return nep;
    overig.push(decodeURIComponent(url));
    // credit_ledger niet leesbaar: saldo onbekend, blokkeert niet (zoektermroute, pad van B).
    if (url.includes("credit_ledger")) return json({ message: "nep: niet leesbaar" }, 500);
    return json([]);
  }
  if (url.includes("googleads.googleapis.com")) {
    const klant = url.match(/customers\/(\d+)/)?.[1] ?? "?";
    googleVerzoeken.push({ klant, auth: new Headers(init?.headers as HeadersInit).get("authorization") ?? "" });
    return json([]);
  }
  overig.push(url);
  return json({});
}) as typeof fetch;

function wis(): void {
  googleVerzoeken.length = 0;
  tokenWissels.length = 0;
  overig.length = 0;
  koppelingUpdates.length = 0;
}

async function main() {
  const { NextRequest } = await import("next/server");
  const overview = await import("../../app/api/google-ads/overview/route");
  const clientData = await import("../../app/api/google-ads/client-data/route");
  const googleAds = await import("../../app/api/google-ads/route");
  const merchant = await import("../../app/api/sync/merchant/route");
  const zoektermen = await import("../../app/api/analysis/search-terms/route");
  const { syncMerchantProductSnapshots } = await import("./merchant-products");

  const get = (pad: string) => new NextRequest(`http://x${pad}`);
  const post = (pad: string, body: unknown) => new NextRequest(`http://x${pad}`, { method: "POST", body: JSON.stringify(body), headers: { "content-type": "application/json" } });
  const geenPlatform = () => googleVerzoeken.every((v) => !v.auth.includes("PLATFORM")) && !tokenWissels.includes("rt-PLATFORM");

  // ── T-R1 t/m T-R7 (sinds 10 december 2026): overview en client-data lezen uit de DATABASE ────────────────
  // De routes lazen live bij Google met de koppeling van het bureau; dat maakte met paginaweergaven het dagquotum
  // op. Nu gaat er geen enkel Google-verzoek en geen tokenwissel meer uit, wat de koppeling ook is (actief, geen
  // bureau, ingetrokken, verlopen of een dood token). De bureaugrens zit in het klantslot (vereisKlantToegangUitBody,
  // toegestaneKlanten), en de database-lezing gaat per client_id. Broncheck: lib/google-db/__geen_live_lezing_test.ts.
  console.log("overview en client-data: geen Google-verzoek, wat de koppeling ook is (T-R1 t/m T-R6)");
  const gevallen: [string, () => NepBureauStaat][] = [
    ["twee actieve bureaus", standaardStaat],
    ["bureau B ingetrokken", () => { const st = standaardStaat(); st.koppelingen.B = { status: "ingetrokken", token: null }; return st; }],
    ["bureau B verlopen", () => { const st = standaardStaat(); st.koppelingen.B = { status: "verlopen", token: "rt-B" }; return st; }],
    ["bureau B met een dood token", () => { const st = standaardStaat(); st.koppelingen.B = { status: "actief", token: "rt-dood-B1" }; return st; }],
  ];
  let r: Response;
  for (const [naam, maak] of gevallen) {
    staat = maak(); wis();
    r = await overview.GET(get("/api/google-ads/overview?clientIds=gads-123,gads-456,gads-789&start=2026-01&end=2026-03"));
    const ov = await r.json() as { accounts: { customerId: string; error?: string }[] };
    check(`overview (${naam}): 200, drie accounts, geen fout per account`, r.status === 200 && ov.accounts.length === 3 && ov.accounts.every((x) => !x.error), JSON.stringify(ov));
    check(`overview (${naam}): nul Google-verzoeken, nul tokenwissels`, googleVerzoeken.length === 0 && tokenWissels.length === 0, JSON.stringify({ googleVerzoeken, tokenWissels }));
    check(`overview (${naam}): leest ads_account_monthly`, overig.some((u) => u.includes("/rest/v1/ads_account_monthly")) || staat.vragen.some((u) => u.includes("ads_account_monthly")), JSON.stringify(overig));
    wis();
    r = await clientData.GET(get("/api/google-ads/client-data?client_id=gads-456"));
    const cd = await r.json() as { laadgrens?: string | null; error?: string };
    check(`client-data (${naam}): 200 uit de database (nog niets gesynchroniseerd: laadgrens null)`, r.status === 200 && cd.laadgrens === null && !cd.error, `${r.status} ${JSON.stringify(cd).slice(0, 200)}`);
    check(`client-data (${naam}): nul Google-verzoeken, nul tokenwissels, nooit 'verlopen' gezet`, googleVerzoeken.length === 0 && tokenWissels.length === 0 && koppelingUpdates.length === 0, JSON.stringify({ googleVerzoeken, tokenWissels, koppelingUpdates }));
  }

  // ── T-R7: /api/google-ads ─────────────────────────────────────────────────────
  console.log("\n/api/google-ads (T-R7)");
  staat = standaardStaat(); wis();
  for (const actie of ["campaigns", "account-monthly", "account-weekly", "conversion-actions"]) {
    r = await googleAds.GET(get(`/api/google-ads?action=${actie}&customerId=123&startDate=2026-01-01&endDate=2026-03-31`));
    check(`T-R7: action=${actie} bestaat niet meer -> 400, nul Google-verzoeken`, r.status === 400 && googleVerzoeken.length === 0, String(r.status));
  }
  r = await googleAds.GET(get("/api/google-ads?action=onzin&customerId=123"));
  check("T-R7: action=onzin -> 400", r.status === 400, String(r.status));
  wis();
  r = await googleAds.GET(get("/api/google-ads?action=customers"));
  check("T-R7: customers zonder sessie -> 401, geen Google-verzoek, geen accountlijst",
    r.status === 401 && googleVerzoeken.length === 0 && tokenWissels.length === 0 && !("customers" in (await r.json())), String(r.status));
  r = await googleAds.GET(get("/api/google-ads?action=customers&agency_id=A"));
  check("T-R7: customers met agency_id in de query: nog steeds 401 (de query kiest geen bureau)", r.status === 401, String(r.status));
  r = await googleAds.GET(get("/api/google-ads?action=status"));
  check("T-R7: status zonder sessie -> 401", r.status === 401, String(r.status));

  // ── T-R8: Merchant ────────────────────────────────────────────────────────────
  console.log("\n/api/sync/merchant (T-R8)");
  staat = standaardStaat(); wis();
  r = await merchant.POST(post("/api/sync/merchant", { client_id: "gads-789" }));
  const m789 = await r.json() as { toestand?: string };
  check("T-R8: gads-789 -> 409 geen_bureau (was 200 met cache)", r.status === 409 && m789.toestand === "geen_bureau", `${r.status} ${JSON.stringify(m789)}`);
  wis();
  r = await merchant.POST(post("/api/sync/merchant", { client_id: "gads-123" }));
  const m123 = await r.json() as { toestand?: string; error?: string };
  check("T-R8: gads-123 met een Google Ads-koppeling (alleen scope adwords) -> 409 geen_merchant_scope, geen Merchant-verzoek",
    r.status === 409 && m123.toestand === "geen_merchant_scope" && !overig.some((u) => u.includes("merchantapi")), `${r.status} ${JSON.stringify(m123)}`);
  // Geen terugval op GOOGLE_MERCHANT_ACCOUNT_ID: een klant zonder eigen merchant_account_id leest
  // nooit het Merchant-account van het platform, ook niet met een token dat de scope wel heeft.
  wis();
  const { createClient } = await import("@supabase/supabase-js");
  const sb = createClient("http://sb.invalid", "k");
  const uit = await syncMerchantProductSnapshots({
    supabase: sb, clientId: "gads-123", forceRefresh: true,
    credentials: { clientId: "c", clientSecret: "s", refreshToken: "rt-A", scopes: ["https://www.googleapis.com/auth/content"] },
  });
  check("T-R8: klant zonder merchant_account_id plus GOOGLE_MERCHANT_ACCOUNT_ID in de omgeving: geen Merchant-verzoek",
    uit.tracker === "unavailable" && !overig.some((u) => u.includes("merchantapi") || u.includes("platform-merchant")) && tokenWissels.length === 0, JSON.stringify({ uit: uit.tracker, overig }));

  // ── T-R9: zoektermen ──────────────────────────────────────────────────────────
  console.log("\n/api/analysis/search-terms (T-R9)");
  staat = standaardStaat(); wis();
  r = await zoektermen.POST(post("/api/analysis/search-terms", { client_id: "gads-789", customerId: "789" }));
  check("T-R9: gads-789 (geen bureau) -> 409", r.status === 409, String(r.status));
  check("T-R9: geen credit_ledger, geen openrouter, geen searchStream",
    !overig.some((u) => u.includes("credit_ledger") || u.includes("openrouter")) && googleVerzoeken.length === 0, JSON.stringify(overig));
  wis();
  r = await zoektermen.POST(post("/api/analysis/search-terms", { client_id: "gads-456", customerId: "456" }));
  // Sinds 10 december 2026 leest de zoektermanalyse uit de database: nul searchStream-verzoeken.
  check("T-R9: gads-456 (bureau B): nul searchStream-verzoeken (de invoer komt uit de database)",
    googleVerzoeken.length === 0, JSON.stringify({ status: r.status, n: googleVerzoeken.length }));
  check("T-R9: geen zoektermen -> 404 vóór elke modelaanroep", r.status === 404 && !overig.some((u) => u.includes("openrouter")), `${r.status} ${JSON.stringify(overig.filter((u) => !u.startsWith("http://sb.invalid")))}`);
  check("T-R9: nooit het platformtoken", geenPlatform());

  // ── T-R10: een bureautoken dat Google intussen weigert (invalid_grant) ──────────
  // Review (8 december 2026): de leesroutes gaven dan een 500 met de ruwe tekst "Google OAuth2 token
  // refresh failed: {"error":"invalid_grant"...}" en lieten de koppeling op 'actief' tot de nachtsync.
  // Nu: de vaste 409 "koppel opnieuw" en de koppeling van DAT bureau meteen op 'verlopen'.
  console.log("\nDood bureautoken in de leesroutes (T-R10)");
  // client-data, overview en /api/google-ads lezen niet meer live (zie T-R1 t/m T-R7): daar kan geen dood token
  // meer opduiken. De zoektermroute en de Merchant-route lezen de koppeling nog wel (zie T-R8, T-R9).
  check("T-R10: geen leesroute zette een koppeling op 'verlopen'", koppelingUpdates.length === 0, JSON.stringify(koppelingUpdates));

  // ── De bron: waar de toegang gelezen wordt, en met welk clientId ──────────────
  console.log("\nDe bron");
  const { readFileSync } = await import("node:fs");
  const { join } = await import("node:path");
  const { zonderCommentaar } = await import("../data-access/upsert-sleutels");
  const wortel = join(import.meta.dirname, "..", "..");
  const lees = (p: string) => zonderCommentaar(readFileSync(join(wortel, p), "utf8"));
  const st = lees("app/api/analysis/search-terms/route.ts");
  const i1 = st.indexOf("googleToegangVoorKlant(supabase, clientId)");
  check("T-R9: zoektermen lezen de toegang vóór controleerSaldo(", i1 > 0 && i1 < st.indexOf("controleerSaldo("), String(i1));
  check("T-R9: zoektermen lezen de toegang ná het klantslot", i1 > st.indexOf("vereisKlantToegangUitBody("));
  const mo = lees("app/api/analysis/monthly/route.ts");
  // Sinds de terugtest (lib/terugtest/) staat de lezing in merchantCredentialsVanBureau, aangeroepen
  // als argument van de Merchant-aanvulling: in een terugtest wordt de koppeling dan niet opgezocht.
  const helperStart = mo.indexOf("async function merchantCredentialsVanBureau(");
  const helper = helperStart >= 0 ? mo.slice(helperStart, mo.indexOf("\n}\n", helperStart)) : "";
  const i2 = mo.indexOf("syncMerchantProductSnapshots({");
  check("monthly: de toegang van dezelfde klant, als argument van de Merchant-aanvulling (na de kanaalsplitsing)",
    i2 > 0 && /googleToegangVoorKlant\(supabase, clientId\)/.test(helper)
    && /return googleToegang\.ok \? googleToegang\.credentials : null;/.test(helper)
    && mo.indexOf("credentials: await merchantCredentialsVanBureau(supabase, clientId)") > i2
    && (mo.match(/googleToegangVoorKlant\(/g) ?? []).length === 1, String(i2));
  const ev = lees("lib/second-opinion/evaluator.ts");
  // Sinds de review van 11 december 2026 googleToegangVoorKlant (met de toestand, voor de waarschuwing in de log);
  // dezelfde bureaukoppeling van dezelfde klant als credentialsVoorKlant.
  check("second opinion: googleToegangVoorKlant(supabase, clientId), één keer, doorgegeven aan loadFromSupabase",
    (ev.match(/googleToegangVoorKlant\(supabase, clientId\)/g) ?? []).length === 1 && /toegang\?\.ok \? toegang\.credentials : null/.test(ev)
    && /loadFromSupabase\([^)]*credentials, customerId\)/.test(ev));

  console.log(`\n${passed} geslaagd, ${failed} gefaald`);
  process.exit(failed > 0 ? 1 : 0);
}

main().catch((e) => { console.error(e); process.exit(1); });
