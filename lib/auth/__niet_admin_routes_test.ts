// NIET-ADMIN: een gebruiker met een rol lager dan admin kan geen sync starten (tenzij zijn rol sync:run
// heeft), geen koppeling wijzigen of verwijderen en geen beheerroutes gebruiken. Getoetst op drie
// lagen (kettingtest, december 2026, docs/kettingtest.md):
//
//   N-puur       de rechtentabel: can(rol, capabilityForApi(pad, methode)) per rol en pad, plus het
//                recht dat de route zelf eist; "effectief" is beide samen.
//   N-mw-*       de ECHTE middleware (middleware.ts) met een echte @supabase/ssr-client, een
//                sessiecookie per rol en een nagebootste Supabase op HTTP-niveau
//                (lib/auth/__nep_supabase_http.ts). Faalt de zelftest (de nep-sessie wordt niet
//                herkend), dan zegt de rest niets en stopt de test.
//   N-route-*    de echte route-handlers zonder sessie: 401 (of de redirect met oauth_error), en geen
//                enkel verzoek naar database of API. Een route-handler MET een rol is in tsx niet aan
//                te roepen: cookies() werkt alleen binnen een Next-verzoek. Een testnaad in de
//                productiecode om een gebruiker in te prikken komt er niet (dat is zelf een risico).
//                Daarom staat het recht dat elke handler eist hieronder statisch (N-statisch), en
//                staat de rol op de route-laag bij "alleen met een server te bewijzen".
//
// Draaien: tsx --tsconfig ./tsconfig.json lib/auth/__niet_admin_routes_test.ts

import { readFileSync } from "node:fs";
import { NextRequest } from "next/server";
import { ROLES, can, capabilityForApi, type Capability, type Role } from "./roles";
import { nepSupabaseHttp, sessieCookie, type NepGebruiker } from "./__nep_supabase_http";

let passed = 0, failed = 0;
function check(label: string, cond: boolean, detail = ""): void {
  if (cond) passed += 1;
  else { failed += 1; console.error(`  FAIL  ${label}  ${detail}`); }
}

const zonderCommentaar = (s: string) => s.replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:])\/\/.*$/gm, "$1");
const bron = (pad: string) => zonderCommentaar(readFileSync(pad, "utf8"));

// ── De tabel ────────────────────────────────────────────────────────────────
//
// route: het recht dat de handler zelf eist; "platform" = vereisPlatform of een isPlatform-toets;
// "bureau-lid" = alleen ingelogd en lid van het bureau; null = alleen de middleware.

interface Rij { pad: string; methode: string; mw: Capability; route: Capability | "platform" | "bureau-lid" | null; bestand?: string }

const RIJEN: Rij[] = [
  { pad: "/api/sync", methode: "POST", mw: "sync:run", route: "sync:run", bestand: "app/api/sync/route.ts" },
  { pad: "/api/sync/meta", methode: "POST", mw: "sync:run", route: "sync:run", bestand: "app/api/sync/meta/route.ts" },
  { pad: "/api/sync/linkedin", methode: "POST", mw: "sync:run", route: "sync:run", bestand: "app/api/sync/linkedin/route.ts" },
  { pad: "/api/sync/microsoft", methode: "POST", mw: "sync:run", route: "sync:run", bestand: "app/api/sync/microsoft/route.ts" },
  { pad: "/api/sync/merchant", methode: "POST", mw: "sync:run", route: "sync:run", bestand: "app/api/sync/merchant/route.ts" },
  { pad: "/api/sync?client_id=k1", methode: "GET", mw: "client:read", route: null },
  { pad: "/api/connections", methode: "GET", mw: "connection:manage", route: null },
  { pad: "/api/kanaal-koppeling?client_id=k1", methode: "GET", mw: "connection:manage", route: "connection:manage", bestand: "app/api/kanaal-koppeling/route.ts" },
  { pad: "/api/kanaal-koppeling", methode: "POST", mw: "connection:manage", route: "connection:manage", bestand: "app/api/kanaal-koppeling/route.ts" },
  { pad: "/api/kanaal-koppeling", methode: "DELETE", mw: "connection:manage", route: "connection:manage", bestand: "app/api/kanaal-koppeling/route.ts" },
  { pad: "/api/oauth/google_ads/start", methode: "GET", mw: "client:read", route: "connection:manage", bestand: "app/api/oauth/[provider]/start/route.ts" },
  { pad: "/api/oauth/google_ads/callback", methode: "GET", mw: "client:read", route: "connection:manage", bestand: "app/api/oauth/[provider]/callback/route.ts" },
  { pad: "/api/oauth/google_ads/disconnect", methode: "POST", mw: "settings:write", route: "connection:manage", bestand: "app/api/oauth/[provider]/disconnect/route.ts" },
  { pad: "/api/admin/users", methode: "GET", mw: "user:manage", route: "user:manage", bestand: "app/api/admin/users/route.ts" },
  { pad: "/api/admin/users", methode: "POST", mw: "user:manage", route: "user:manage", bestand: "app/api/admin/users/route.ts" },
  { pad: "/api/admin/users", methode: "PATCH", mw: "user:manage", route: "user:manage", bestand: "app/api/admin/users/route.ts" },
  { pad: "/api/admin/users", methode: "DELETE", mw: "user:manage", route: "user:manage", bestand: "app/api/admin/users/route.ts" },
  { pad: "/api/admin/agencies", methode: "GET", mw: "user:manage", route: "user:manage", bestand: "app/api/admin/agencies/route.ts" },
  { pad: "/api/admin/whitelabel", methode: "POST", mw: "user:manage", route: "platform", bestand: "app/api/admin/whitelabel/route.ts" },
  { pad: "/api/admin/segmentatie", methode: "POST", mw: "user:manage", route: "platform", bestand: "app/api/admin/segmentatie/route.ts" },
  { pad: "/api/admin/full-branding?client_id=k1", methode: "POST", mw: "user:manage", route: "user:manage", bestand: "app/api/admin/full-branding/route.ts" },
  { pad: "/api/admin/macrotrends", methode: "GET", mw: "user:manage", route: "client:read", bestand: "app/api/admin/macrotrends/route.ts" },
  { pad: "/api/health/client?client_id=k1", methode: "GET", mw: "system:ops", route: null },
  { pad: "/api/eval/replay", methode: "POST", mw: "system:ops", route: null },
  { pad: "/api/generation-jobs/x", methode: "GET", mw: "system:ops", route: null },
  // Bureaubreed, maar met settings:write in de middleware en alleen "lid van het bureau" in de route:
  // een performance_marketeer kan de brand_guide van het hele bureau wijzigen. Vastgelegd zoals het
  // is; of dat de bedoeling is, is een vraag aan de eigenaar (docs/kettingtest.md).
  { pad: "/api/agency/branding", methode: "PATCH", mw: "settings:write", route: "bureau-lid", bestand: "app/api/agency/branding/route.ts" },
  { pad: "/api/platform/god-view", methode: "GET", mw: "client:read", route: "platform", bestand: "app/api/platform/god-view/route.ts" },
];

const padZonderQuery = (p: string) => p.split("?")[0];
function routeStaatToe(rol: Role, r: Rij): boolean {
  if (r.route === null || r.route === "bureau-lid") return true;
  if (r.route === "platform") return false; // geen van de testgebruikers staat in platform_beheerders
  return can(rol, r.route);
}

async function main() {
  // ── N-puur ────────────────────────────────────────────────────────────────
  console.log("N-puur");
  for (const r of RIJEN) {
    check(`N-puur middleware ${r.methode} ${r.pad} = ${r.mw}`, capabilityForApi(padZonderQuery(r.pad), r.methode) === r.mw, capabilityForApi(padZonderQuery(r.pad), r.methode));
  }
  const effectief = (rol: Role, r: Rij) => can(rol, r.mw) && routeStaatToe(rol, r);
  const sync = RIJEN.filter((r) => r.mw === "sync:run");
  const koppeling = RIJEN.filter((r) => r.pad.startsWith("/api/kanaal-koppeling") || r.pad.startsWith("/api/oauth") || r.pad === "/api/connections");
  const beheer = RIJEN.filter((r) => r.pad.startsWith("/api/admin") || r.mw === "system:ops" || r.route === "platform");
  for (const rol of ["viewer", "brand_strateeg", "beurs_manager"] as const) {
    check(`N-puur ${rol}: geen enkele sync`, sync.every((r) => !effectief(rol, r)));
    check(`N-puur ${rol}: niets aan koppelingen`, koppeling.every((r) => !effectief(rol, r)));
    check(`N-puur ${rol}: geen beheer`, beheer.every((r) => !effectief(rol, r)));
  }
  // De rechtentabel geeft performance_marketeer en it sync:run, en it ook connection:manage en
  // system:ops (lib/auth/roles.ts). De opdracht zegt "lager dan admin kan geen sync starten"; dat
  // verschil staat als vraag in docs/kettingtest.md. Hier vastgelegd zoals het is.
  check("N-puur performance_marketeer: wel sync, geen koppeling, geen beheer",
    sync.every((r) => effectief("performance_marketeer", r)) && koppeling.every((r) => !effectief("performance_marketeer", r)) && beheer.every((r) => !effectief("performance_marketeer", r)));
  // it heeft connection:manage maar niet settings:write, en de middleware eist settings:write voor
  // POST /api/oauth/<provider>/disconnect (geen eigen regel in API_RULES). Koppelen mag it dus wel,
  // een bureaukoppeling ontkoppelen niet. Strenger, geen lek; vastgelegd, met de vraag in
  // docs/kettingtest.md.
  const ontkoppel = (r: Rij) => r.pad.endsWith("/disconnect");
  check("N-puur it: wel sync en koppelingen (behalve ontkoppelen van het bureau), systeem wel, gebruikers en platform niet",
    sync.every((r) => effectief("it", r)) && koppeling.filter((r) => !ontkoppel(r)).every((r) => effectief("it", r)) && koppeling.filter(ontkoppel).every((r) => !effectief("it", r))
      && RIJEN.filter((r) => r.pad.startsWith("/api/admin") || r.route === "platform").every((r) => !effectief("it", r)));
  check("N-puur admin: alles behalve de platformroutes", RIJEN.every((r) => effectief("admin", r) === (r.route !== "platform")));

  // ── N-statisch: het slot in elke handler, vóór de eerste data-aanroep ───────
  console.log("N-statisch");
  const SLOT: Record<string, (methode: string) => RegExp> = {
    "sync:run": () => /vereisKlantToegangUitBody\(request, "sync:run"/,
    "connection:manage": () => /vereisKlantToegangUitBody\(request, "connection:manage"|requireCapability\("connection:manage"\)|can\(user\.role, "connection:manage"\)/,
    "user:manage": () => /requireCapability\("user:manage"\)|requireClientAccess\("user:manage"/,
    "client:read": () => /requireCapability\("client:read"\)/,
    platform: () => /vereisPlatform\(|isPlatform|scope !== ALL_CLIENTS/,
    "bureau-lid": () => /agencyIds\.includes\(/,
  };
  const DATA = [/\.from\(/, /syncClient\(/, /draai(Meta|Linkedin|Microsoft)Sync\(/, /klantVanId\(/, /credentialsVoorBureau\(/, /kanaalAccounts\(/, /koppelKanaal\(/, /ontkoppelKanaal\(/, /leesKanaalKoppelingen\(/, /verbreekKoppeling|ontkoppel\(/, /exchange\w*AuthCode\(/, /syncMerchantProductSnapshots\(/];
  const gezien = new Set<string>();
  for (const r of RIJEN) {
    if (!r.bestand || !r.route) continue;
    const sleutel = `${r.bestand}|${r.methode}`;
    if (gezien.has(sleutel)) continue;
    gezien.add(sleutel);
    const tekst = bron(r.bestand);
    const start = tekst.search(new RegExp(`export async function ${r.methode}\\b`));
    if (start < 0) { check(`N-statisch ${r.bestand} heeft een ${r.methode}-handler`, false); continue; }
    const rest = tekst.slice(start + 10);
    const volgende = rest.search(/\nexport async function /);
    const handler = tekst.slice(start, volgende < 0 ? undefined : start + 10 + volgende);
    const slot = handler.search(SLOT[r.route](r.methode));
    const eersteData = Math.min(...DATA.map((p) => { const i = handler.search(p); return i < 0 ? Infinity : i; }));
    check(`N-statisch ${r.methode} ${r.bestand}: slot ${r.route}`, slot >= 0, "slot niet gevonden");
    check(`N-statisch ${r.methode} ${r.bestand}: slot vóór de eerste data-aanroep`, slot >= 0 && slot < eersteData, `slot ${slot}, data ${eersteData}`);
  }
  // Alleen de middleware: met reden.
  const ALLEEN_MIDDLEWARE: Record<string, string> = {
    "app/api/connections/route.ts": "leest alleen de bureaukoppelingen van de eigen bureaus; connection:manage staat in de middleware (API_RULES)",
    "app/api/health/client/route.ts": "alleen lezen; system:ops staat in de middleware (API_RULES)",
  };
  for (const [pad, reden] of Object.entries(ALLEEN_MIDDLEWARE)) check(`N-statisch ${pad} alleen middleware: ${reden.slice(0, 40)}`, reden.length > 20 && !!bron(pad));

  // ── N-mw: de echte middleware ───────────────────────────────────────────────
  console.log("N-mw");
  const URL_SB = "https://nepketting.supabase.co";
  for (const k of ["O1_AUTH_ENFORCED", "VERCEL", "VERCEL_ENV", "CRON_SECRET", "SUPABASE_SERVICE_ROLE_KEY"]) delete process.env[k];
  process.env.NEXT_PUBLIC_SUPABASE_URL = URL_SB;
  process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = "nep";
  const gebruikers: NepGebruiker[] = ROLES.map((rol, i) => ({ id: `u-${rol}`, email: `${rol}@bureau-a.test`, rol, bureaus: ["bureau-a"], klanten: ["k1"], token: `tok-${i}-${rol}` }));
  const nep = nepSupabaseHttp({ url: URL_SB, gebruikers, accounts: [{ client_id: "k1", agency_id: "bureau-a" }, { client_id: "k2", agency_id: "bureau-b" }] });
  const { middleware } = await import("../../middleware");
  const vraag = async (pad: string, methode: string, g: NepGebruiker | null) => {
    const c = g ? sessieCookie(URL_SB, g) : null;
    const req = new NextRequest(`http://x${pad}`, { method: methode, headers: c ? { cookie: `${c.naam}=${c.waarde}` } : {} });
    const res = await middleware(req);
    let body: unknown = null;
    if (res.headers.get("x-middleware-next") !== "1") { try { body = await res.json(); } catch { body = null; } }
    return { door: res.headers.get("x-middleware-next") === "1", status: res.status, body };
  };
  const admin = gebruikers.find((g) => g.rol === "admin")!;
  const zelf = await vraag("/api/sync", "POST", admin);
  check("N-mw-zelftest: de nep-sessie van de admin wordt herkend en doorgelaten", zelf.door, JSON.stringify(zelf));
  if (!zelf.door) {
    console.error("  De nep-sessie wordt niet herkend: de middlewaretests hieronder zouden niets bewijzen. Gestopt.");
    console.log(`\n${passed} geslaagd, ${failed} gefaald`);
    process.exit(1);
  }
  const zonder = await vraag("/api/sync", "POST", null);
  check("N-mw-zonder: geen cookie = 401 Niet ingelogd", zonder.status === 401 && (zonder.body as { error?: string })?.error === "Niet ingelogd", JSON.stringify(zonder));
  const vals = await vraag("/api/sync", "POST", { ...admin, token: "onbekend" });
  check("N-mw-zonder: een sessie met een onbekend token = 401", vals.status === 401, JSON.stringify(vals));

  for (const g of gebruikers) {
    for (const r of RIJEN) {
      const uit = await vraag(r.pad, r.methode, g);
      const verwacht = can(g.rol, r.mw);
      check(`N-mw-matrix ${g.rol} ${r.methode} ${r.pad}: ${verwacht ? "door" : "403"}`,
        verwacht ? uit.door : uit.status === 403 && (uit.body as { error?: string })?.error === "Onvoldoende rechten", JSON.stringify(uit));
    }
  }
  const it = gebruikers.find((g) => g.rol === "it")!;
  const ander = await vraag("/api/kanaal-koppeling?client_id=k2", "GET", it);
  check("N-mw-scope: it van bureau-a op een klant van bureau-b = 403", ander.status === 403, JSON.stringify(ander));
  const viewer = gebruikers.find((g) => g.rol === "viewer")!;
  const viewerAnder = await vraag("/api/sync?client_id=k2", "GET", viewer);
  check("N-mw-scope: viewer op een klant buiten zijn scope = 403", viewerAnder.status === 403, JSON.stringify(viewerAnder));
  check("N-mw: geen verzoek buiten de nagebootste Supabase", nep.onbekend.length === 0, nep.onbekend.join(", "));

  // ── N-route: de handlers zelf, zonder sessie ────────────────────────────────
  console.log("N-route");
  delete process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY; // getAuthUser geeft dan null, vóór cookies()
  process.env.SUPABASE_SERVICE_ROLE_KEY = "nep";
  const verzoeken: string[] = [];
  globalThis.fetch = (async (invoer: RequestInfo | URL) => {
    verzoeken.push(String(invoer instanceof Request ? invoer.url : invoer));
    throw new TypeError("N-route: geen netwerk");
  }) as typeof fetch;
  const post = (pad: string, body: unknown, methode = "POST") => new NextRequest(`http://x${pad}`, { method: methode, headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
  const ctx = { params: Promise.resolve({ provider: "google_ads" }) };
  const status = async (naam: string, p: Promise<Response>, verwacht = 401) => {
    const res = await p;
    check(`N-route-401 ${naam}: ${verwacht}`, res.status === verwacht, `${res.status} ${await res.text().catch(() => "")}`);
  };
  await status("POST /api/sync", (await import("../../app/api/sync/route")).POST(post("/api/sync", { client_id: "k1" })));
  await status("POST /api/sync/meta", (await import("../../app/api/sync/meta/route")).POST(post("/api/sync/meta", { client_id: "k1" })));
  await status("POST /api/sync/linkedin", (await import("../../app/api/sync/linkedin/route")).POST(post("/api/sync/linkedin", { client_id: "k1" })));
  await status("POST /api/sync/microsoft", (await import("../../app/api/sync/microsoft/route")).POST(post("/api/sync/microsoft", { client_id: "k1" })));
  await status("POST /api/sync/merchant", (await import("../../app/api/sync/merchant/route")).POST(post("/api/sync/merchant", { client_id: "k1" })));
  const kk = await import("../../app/api/kanaal-koppeling/route");
  await status("GET /api/kanaal-koppeling", kk.GET(new NextRequest("http://x/api/kanaal-koppeling?client_id=k1")));
  await status("POST /api/kanaal-koppeling", kk.POST(post("/api/kanaal-koppeling", { client_id: "k1", kanaal: "meta", account_id: "act_123" })));
  await status("DELETE /api/kanaal-koppeling", kk.DELETE(post("/api/kanaal-koppeling", { client_id: "k1", kanaal: "meta" }, "DELETE")));
  await status("POST /api/oauth/google_ads/disconnect", (await import("../../app/api/oauth/[provider]/disconnect/route")).POST(new NextRequest("http://x/api/oauth/google_ads/disconnect", { method: "POST" }), ctx));
  await status("GET /api/admin/users", (await import("../../app/api/admin/users/route")).GET());
  await status("PATCH /api/agency/branding", (await import("../../app/api/agency/branding/route")).PATCH(post("/api/agency/branding", { agencyId: "bureau-a", brandGuide: {} }, "PATCH")));
  const start = await (await import("../../app/api/oauth/[provider]/start/route")).GET(new NextRequest("http://x/api/oauth/google_ads/start"), ctx);
  check("N-route oauth/start zonder sessie: redirect met oauth_error=google_ads_niet_geautoriseerd", start.status >= 300 && start.status < 400 && String(start.headers.get("location")).includes("oauth_error=google_ads_niet_geautoriseerd"), `${start.status} ${start.headers.get("location")}`);
  check("N-route: geen enkel verzoek naar database of API", verzoeken.length === 0, verzoeken.join(", "));

  // ── N-cron ──────────────────────────────────────────────────────────────────
  console.log("N-cron");
  process.env.CRON_SECRET = "geheim";
  const cron = await import("../../app/api/sync/cron/route");
  await status("GET /api/sync/cron zonder header", cron.GET(new NextRequest("http://x/api/sync/cron")));
  await status("GET /api/sync/cron met een fout geheim", cron.GET(new NextRequest("http://x/api/sync/cron", { headers: { authorization: "Bearer fout" } })));
  check("N-cron: geen enkel verzoek", verzoeken.length === 0, verzoeken.join(", "));

  console.log(`\n${passed} geslaagd, ${failed} gefaald`);
  process.exit(failed > 0 ? 1 : 0);
}

main().catch((e) => { console.error(e); process.exit(1); });
