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

  // ── T-R1: overview, twee bureaus ─────────────────────────────────────────────
  console.log("overview: elk account met het token van zijn eigen bureau (T-R1)");
  staat = standaardStaat(); wis();
  let r = await overview.GET(get("/api/google-ads/overview?customerIds=123,456&start=2026-01&end=2026-03"));
  check("T-R1: 200", r.status === 200, String(r.status));
  const v123 = googleVerzoeken.filter((v) => v.klant === "123");
  const v456 = googleVerzoeken.filter((v) => v.klant === "456");
  check("T-R1: 123 (bureau A) alleen met Bearer at-rt-A", v123.length > 0 && v123.every((v) => v.auth === "Bearer at-rt-A"), JSON.stringify(v123.map((v) => v.auth)));
  check("T-R1: 456 (bureau B) alleen met Bearer at-rt-B", v456.length > 0 && v456.every((v) => v.auth === "Bearer at-rt-B"), JSON.stringify(v456.map((v) => v.auth)));
  check("T-R1: nooit het platformtoken (geen verzoek, geen tokenwissel)", geenPlatform(), JSON.stringify({ tokenWissels }));

  // ── T-R2: een klant zonder bureau ─────────────────────────────────────────────
  console.log("\noverview: een klant zonder bureau (T-R2)");
  staat = standaardStaat(); wis();
  r = await overview.GET(get("/api/google-ads/overview?customerIds=123,789&start=2026-01&end=2026-03"));
  let body = await r.json() as { accounts: { customerId: string; error?: string; toestand?: string; opnieuwKoppelen?: boolean; ytd?: unknown }[] };
  const a789 = body.accounts.find((x) => x.customerId === "789");
  check("T-R2: 789 krijgt een fout met toestand geen_bureau", !!a789?.error && a789?.toestand === "geen_bureau", JSON.stringify(a789));
  check("T-R2: geen searchStream voor 789", !googleVerzoeken.some((v) => v.klant === "789"));
  check("T-R2: 123 krijgt gewoon data", body.accounts.some((x) => x.customerId === "123" && !x.error) && googleVerzoeken.some((v) => v.klant === "123"), JSON.stringify(body.accounts));

  // ── T-R3: een ingetrokken bureau ──────────────────────────────────────────────
  console.log("\noverview: bureau B ingetrokken (T-R3)");
  staat = standaardStaat(); staat.koppelingen.B = { status: "ingetrokken", token: null }; wis();
  r = await overview.GET(get("/api/google-ads/overview?customerIds=123,456&start=2026-01&end=2026-03"));
  body = await r.json() as typeof body;
  const a456 = body.accounts.find((x) => x.customerId === "456");
  check("T-R3: 456 -> ingetrokken, opnieuwKoppelen", a456?.toestand === "ingetrokken" && a456?.opnieuwKoppelen === true, JSON.stringify(a456));
  check("T-R3: geen searchStream voor 456, en nooit het platformtoken", !googleVerzoeken.some((v) => v.klant === "456") && geenPlatform(), JSON.stringify(googleVerzoeken));
  check("T-R3: 123 (bureau A) gaat door", googleVerzoeken.some((v) => v.klant === "123"));

  // ── T-R4: accounts niet leesbaar ──────────────────────────────────────────────
  console.log("\noverview: accounts niet leesbaar (T-R4)");
  staat = standaardStaat(); wis();
  r = await overview.GET(get("/api/google-ads/overview?customerIds=123,456&start=2026-01&end=2026-03"));
  check("T-R4: precies één accounts-lezing voor twee klanten", staat.vragen.filter((u) => u.includes("/rest/v1/accounts")).length === 1, staat.vragen.join(" | "));
  check("T-R4: één agency_connections-lezing per bureau (2)", staat.vragen.filter((u) => u.includes("/rest/v1/agency_connections")).length === 2, staat.vragen.join(" | "));
  staat = standaardStaat(); staat.accountsFout = true; wis();
  r = await overview.GET(get("/api/google-ads/overview?customerIds=123,456&start=2026-01&end=2026-03"));
  check("T-R4: leesfout op accounts -> 500", r.status === 500, String(r.status));
  check("T-R4: en geen enkel Google-verzoek", googleVerzoeken.length === 0 && tokenWissels.length === 0);

  // ── T-R5 en T-R6: client-data ─────────────────────────────────────────────────
  console.log("\nclient-data (T-R5, T-R6)");
  staat = standaardStaat(); wis();
  r = await clientData.GET(get("/api/google-ads/client-data?customerId=456"));
  check("T-R5: client-data 456 (bureau B): alle searchStream-verzoeken met Bearer at-rt-B",
    googleVerzoeken.length > 0 && googleVerzoeken.every((v) => v.auth === "Bearer at-rt-B" && v.klant === "456"), JSON.stringify({ status: r.status, n: googleVerzoeken.length, auths: [...new Set(googleVerzoeken.map((v) => v.auth))] }));
  check("T-R5: nooit het token van A of van het platform", !tokenWissels.includes("rt-A") && geenPlatform(), JSON.stringify(tokenWissels));
  staat = standaardStaat(); wis();
  r = await clientData.GET(get("/api/google-ads/client-data?customerId=789"));
  body = await r.json() as never;
  check("T-R6: client-data 789 -> 409 geen_bureau", r.status === 409 && (body as unknown as { toestand: string }).toestand === "geen_bureau", `${r.status} ${JSON.stringify(body)}`);
  check("T-R6: nul Google-verzoeken", googleVerzoeken.length === 0 && tokenWissels.length === 0);
  staat = standaardStaat(); staat.koppelingen.B = { status: "verlopen", token: "rt-B" }; wis();
  r = await clientData.GET(get("/api/google-ads/client-data?customerId=456"));
  const kapot = await r.json() as { error: string; toestand: string; opnieuwKoppelen: boolean };
  check("client-data met een kapotte koppeling: 409 kapot, opnieuw koppelen, nul Google-verzoeken",
    r.status === 409 && kapot.toestand === "kapot" && kapot.opnieuwKoppelen && googleVerzoeken.length === 0, `${r.status} ${JSON.stringify(kapot)}`);

  // ── T-R7: /api/google-ads ─────────────────────────────────────────────────────
  console.log("\n/api/google-ads (T-R7)");
  staat = standaardStaat(); wis();
  r = await googleAds.GET(get("/api/google-ads?action=campaigns&customerId=123&startDate=2026-01-01&endDate=2026-03-31"));
  check("T-R7: campaigns voor 123 met at-rt-A", r.status === 200 && googleVerzoeken.length > 0 && googleVerzoeken.every((v) => v.auth === "Bearer at-rt-A"), `${r.status} ${JSON.stringify(googleVerzoeken)}`);
  wis();
  r = await googleAds.GET(get("/api/google-ads?action=campaigns&customerId=789&startDate=2026-01-01&endDate=2026-03-31"));
  check("T-R7: customerId 789 -> 409, nul Google-verzoeken", r.status === 409 && googleVerzoeken.length === 0, String(r.status));
  r = await googleAds.GET(get("/api/google-ads?action=campaigns"));
  check("T-R7: zonder customerId -> 400", r.status === 400, String(r.status));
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
  check("T-R9: gads-456 (bureau B): alle searchStream-verzoeken met Bearer at-rt-B",
    googleVerzoeken.length > 0 && googleVerzoeken.every((v) => v.auth === "Bearer at-rt-B"), JSON.stringify({ status: r.status, auths: [...new Set(googleVerzoeken.map((v) => v.auth))] }));
  check("T-R9: geen zoektermen -> 404 vóór elke modelaanroep", r.status === 404 && !overig.some((u) => u.includes("openrouter")), `${r.status} ${JSON.stringify(overig.filter((u) => !u.startsWith("http://sb.invalid")))}`);
  check("T-R9: nooit het platformtoken", geenPlatform());

  // ── T-R10: een bureautoken dat Google intussen weigert (invalid_grant) ──────────
  // Review (8 december 2026): de leesroutes gaven dan een 500 met de ruwe tekst "Google OAuth2 token
  // refresh failed: {"error":"invalid_grant"...}" en lieten de koppeling op 'actief' tot de nachtsync.
  // Nu: de vaste 409 "koppel opnieuw" en de koppeling van DAT bureau meteen op 'verlopen'.
  console.log("\nDood bureautoken in de leesroutes (T-R10)");
  const verlopenVan = (bureau: string) => koppelingUpdates.some((u) => u.body.status === "verlopen" && u.url.includes(`agency_id=eq.${bureau}`) && u.url.includes("provider=eq.google_ads"));
  type KapotBody = { error?: string; toestand?: string; opnieuwKoppelen?: boolean };
  staat = standaardStaat(); staat.koppelingen.B = { status: "actief", token: "rt-dood-B1" }; wis();
  r = await clientData.GET(get("/api/google-ads/client-data?customerId=456"));
  let kb = await r.json() as KapotBody;
  check("T-R10 client-data: 409 kapot met opnieuwKoppelen, niet 500", r.status === 409 && kb.toestand === "kapot" && kb.opnieuwKoppelen === true, `${r.status} ${JSON.stringify(kb)}`);
  check("T-R10 client-data: de body noemt invalid_grant niet (vaste melding)", !JSON.stringify(kb).includes("invalid_grant") && /Koppel opnieuw/.test(kb.error ?? ""), JSON.stringify(kb));
  check("T-R10 client-data: koppeling van bureau B op 'verlopen', niet die van A", verlopenVan("B") && !verlopenVan("A"), JSON.stringify(koppelingUpdates));
  staat = standaardStaat(); staat.koppelingen.A = { status: "actief", token: "rt-dood-A2" }; wis();
  r = await googleAds.GET(get("/api/google-ads?action=campaigns&customerId=123&startDate=2026-01-01&endDate=2026-03-31"));
  kb = await r.json() as KapotBody;
  check("T-R10 /api/google-ads: 409 kapot, koppeling van A op 'verlopen'", r.status === 409 && kb.toestand === "kapot" && verlopenVan("A"), `${r.status} ${JSON.stringify(kb)} ${JSON.stringify(koppelingUpdates)}`);
  staat = standaardStaat(); staat.koppelingen.B = { status: "actief", token: "rt-dood-B3" }; wis();
  r = await overview.GET(get("/api/google-ads/overview?customerIds=123,456&start=2026-01&end=2026-03"));
  body = await r.json() as typeof body;
  const d456 = body.accounts.find((x) => x.customerId === "456");
  check("T-R10 overview: 456 -> toestand kapot, opnieuwKoppelen, geen ruwe tekst; 123 gaat door",
    d456?.toestand === "kapot" && d456?.opnieuwKoppelen === true && !String(d456?.error).includes("invalid_grant")
    && body.accounts.some((x) => x.customerId === "123" && !x.error) && verlopenVan("B"), JSON.stringify(body.accounts));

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
  check("second opinion: credentialsVoorKlant(supabase, clientId), één keer, doorgegeven aan loadFromSupabase",
    (ev.match(/credentialsVoorKlant\(supabase, clientId\)/g) ?? []).length === 1 && /loadFromSupabase\([^)]*credentials, customerId\)/.test(ev));

  console.log(`\n${passed} geslaagd, ${failed} gefaald`);
  process.exit(failed > 0 ? 1 : 0);
}

main().catch((e) => { console.error(e); process.exit(1); });
