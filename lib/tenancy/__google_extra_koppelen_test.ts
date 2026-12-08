// Google Analytics 4 en Search Console staan uit tot hun eigen Google-verificatie
// (docs/google-verificatie-aanvraag.md, blokkade 5): alleen met GOOGLE_GA4_SC_KOPPELEN=aan kan een
// bureau ze koppelen. Start en callback weigeren VÓÓR de sessiecheck, ontkoppelen kent geen vlag, en
// Instellingen toont de kaarten alleen als /api/connections ze aanbiedt.
// Draaien: tsx --tsconfig ./tsconfig.json lib/tenancy/__google_extra_koppelen_test.ts

import { readFileSync } from "node:fs";
import { join } from "node:path";
import { providerAangeboden, GOOGLE_EXTRA_KOPPELEN_VLAG } from "./oauth-providers";
import { PROVIDERS } from "./koppelingen";
import { zonderCommentaar } from "../data-access/upsert-sleutels";

let passed = 0, failed = 0;
function check(name: string, ok: boolean, detail = "") {
  if (ok) { passed++; console.log("  PASS  " + name); }
  else { failed++; console.log("  FAIL  " + name + "  " + detail); }
}

// Zonder Supabase-configuratie: geen sessie mogelijk (getAuthUser geeft null).
for (const k of ["NEXT_PUBLIC_SUPABASE_URL", "NEXT_PUBLIC_SUPABASE_ANON_KEY", "SUPABASE_URL", "SUPABASE_SERVICE_ROLE_KEY", GOOGLE_EXTRA_KOPPELEN_VLAG]) delete process.env[k];
process.env.GOOGLE_ADS_CLIENT_ID = "c";
process.env.GOOGLE_ADS_CLIENT_SECRET = "s";

const verzoeken: string[] = [];
globalThis.fetch = (async (input: RequestInfo | URL) => {
  verzoeken.push(typeof input === "string" ? input : input instanceof URL ? input.href : input.url);
  return new Response("{}", { status: 200 });
}) as typeof fetch;

async function main() {
  console.log("providerAangeboden (T-GA1)");
  for (const p of PROVIDERS) {
    if (p === "google_analytics" || p === "search_console") continue;
    check(`T-GA1: ${p} altijd aangeboden`, providerAangeboden(p, {}) && providerAangeboden(p, { [GOOGLE_EXTRA_KOPPELEN_VLAG]: "uit" }));
  }
  for (const p of ["google_analytics", "search_console"] as const) {
    check(`T-GA1: ${p} zonder vlag uit`, !providerAangeboden(p, {}));
    check(`T-GA1: ${p} met 'aan' aan`, providerAangeboden(p, { [GOOGLE_EXTRA_KOPPELEN_VLAG]: "aan" }));
    check(`T-GA1: ${p} met ' aan ' aan (getrimd)`, providerAangeboden(p, { [GOOGLE_EXTRA_KOPPELEN_VLAG]: " aan " }));
    for (const w of ["true", "1", "AAN", ""]) check(`T-GA1: ${p} met '${w}' uit`, !providerAangeboden(p, { [GOOGLE_EXTRA_KOPPELEN_VLAG]: w }));
  }

  const { NextRequest } = await import("next/server");
  const start = await import("../../app/api/oauth/[provider]/start/route");
  const callback = await import("../../app/api/oauth/[provider]/callback/route");
  const ctx = (provider: string) => ({ params: Promise.resolve({ provider }) });
  const loc = (r: Response) => r.headers.get("location") ?? "";

  console.log("\nstart en callback (T-GA2 tot T-GA6)");
  for (const p of ["google_analytics", "search_console"]) {
    const r = await start.GET(new NextRequest(`http://x/api/oauth/${p}/start`), ctx(p));
    check(`T-GA2: start ${p} zonder vlag -> ${p}_uitgeschakeld`, loc(r).includes(`oauth_error=${p}_uitgeschakeld`), loc(r));
    check(`T-GA2: start ${p} gaat nooit naar Google`, !loc(r).includes("accounts.google.com"), loc(r));
  }
  process.env[GOOGLE_EXTRA_KOPPELEN_VLAG] = "aan";
  let r = await start.GET(new NextRequest("http://x/api/oauth/google_analytics/start"), ctx("google_analytics"));
  check("T-GA3: met vlag maar zonder sessie -> _niet_geautoriseerd (de vlag omzeilt de sessie niet)",
    loc(r).includes("google_analytics_niet_geautoriseerd") && !loc(r).includes("accounts.google.com"), loc(r));
  delete process.env[GOOGLE_EXTRA_KOPPELEN_VLAG];
  r = await start.GET(new NextRequest("http://x/api/oauth/google_ads/start"), ctx("google_ads"));
  check("T-GA4: google_ads zonder vlag: ongewijzigd _niet_geautoriseerd", loc(r).includes("google_ads_niet_geautoriseerd"), loc(r));

  r = await callback.GET(new NextRequest("http://x/api/oauth/google_analytics/callback?code=x&state=y", {
    headers: { cookie: "oauth_state_google_analytics=y" },
  }), ctx("google_analytics"));
  const cookie = r.headers.get("set-cookie") ?? "";
  check("T-GA5: callback zonder vlag -> google_analytics_uitgeschakeld", loc(r).includes("oauth_error=google_analytics_uitgeschakeld"), loc(r));
  check("T-GA5: en wist de state-cookie", /oauth_state_google_analytics=;/.test(cookie) && /(Max-Age=0|Expires=Thu, 01 Jan 1970)/i.test(cookie), cookie);
  check("T-GA6: nul netwerkverzoeken in start en callback", verzoeken.length === 0, verzoeken.join(", "));

  // ── De bron ──────────────────────────────────────────────────────────────────
  console.log("\nDe bron (T-GA7, T-GA8)");
  const wortel = join(import.meta.dirname, "..", "..");
  const lees = (p: string) => zonderCommentaar(readFileSync(join(wortel, p), "utf8"));
  const kaartAchterVlag = (bron: string) =>
    /status\?\.aangeboden\?\.google_analytics\s*&&\s*\(\s*<KoppelingKaart\s+provider="google_analytics"/.test(bron)
    && /status\?\.aangeboden\?\.search_console\s*&&\s*\(\s*<KoppelingKaart\s+provider="search_console"/.test(bron)
    && (bron.match(/provider="google_analytics"/g) ?? []).length === 1
    && (bron.match(/provider="search_console"/g) ?? []).length === 1
    && bron.includes("nog niet te koppelen");
  const pagina = lees("app/(app)/settings/page.tsx");
  check("T-GA7: GA4- en SC-kaart alleen achter aangeboden, met de regel 'nog niet te koppelen'", kaartAchterVlag(pagina));
  // Zelftest: de kaarten zonder voorwaarde (zoals op de basis-commit) moeten afgekeurd worden.
  const basis = pagina
    .replace(/\{status\?\.aangeboden\?\.google_analytics\s*&&\s*\(/, "{(")
    .replace(/\{status\?\.aangeboden\?\.search_console\s*&&\s*\(/, "{(")
    .replace("nog niet te koppelen", "");
  check("T-GA7 zelftest: dezelfde pagina zonder de voorwaarde wordt afgekeurd", !kaartAchterVlag(basis));
  check("T-GA8: disconnect kent de vlag niet (ontkoppelen kan altijd)", !lees("app/api/oauth/[provider]/disconnect/route.ts").includes("providerAangeboden"));
  check("T-GA8: start en callback toetsen de vlag", lees("app/api/oauth/[provider]/start/route.ts").includes("providerAangeboden(provider)")
    && lees("app/api/oauth/[provider]/callback/route.ts").includes("providerAangeboden(provider)"));
  const startBron = lees("app/api/oauth/[provider]/start/route.ts");
  check("T-GA8: in start staat de vlag vóór de sessiecheck",
    startBron.indexOf("providerAangeboden(provider)") < startBron.indexOf('requireCapability("connection:manage")'));
  check("geen NEXT_PUBLIC_-variant van de vlag", !/NEXT_PUBLIC_GOOGLE_GA4/.test(pagina));
  // Een bestaande GA4/SC-koppeling blijft zichtbaar om te ontkoppelen; dan geen knop Verbinden
  // (de start-route weigert die toch), wel Ontkoppelen, ook bij een kapotte rij.
  const kaart = lees("components/settings/koppeling-kaart.tsx");
  check("de kaart verbergt Verbinden als koppelenUit", /\{koppelenUit \? \(/.test(kaart) && /koppelenUit=\{!status\?\.koppelbaar\?\.google_analytics\}/.test(pagina)
    && /koppelenUit=\{!status\?\.koppelbaar\?\.search_console\}/.test(pagina));
  check("de kaart toont Ontkoppelen bij elke niet-ingetrokken rij (ook kapot)", /ontkoppelbaar = koppeling != null && koppeling\.status !== "ingetrokken"/.test(kaart) && /\{ontkoppelbaar && \(/.test(kaart));
  // Kritiek: "Verbinding testen" zette de accountlijst van het bureau in de gedeelde rij
  // app_settings.api_clients, die elke ingelogde gebruiker van elk bureau leest. Alleen tonen.
  check("Verbinding testen slaat de accountlijst niet op (geen saveApiClients)", !pagina.includes("saveApiClients"));

  console.log(`\n${passed} geslaagd, ${failed} gefaald`);
  if (failed > 0) process.exit(1);
}

main().catch((e) => { console.error(e); process.exit(1); });
