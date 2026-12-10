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
  // "Verbinding testen": de accountlijst van de Google Ads-koppeling van het EIGEN bureau
  // (blokkade 1, 8 december 2026). Tot dan zonder enig slot, met het token van het platform.
  { pad: "/api/google-ads?action=customers", methode: "GET", mw: "client:read", route: "connection:manage", bestand: "app/api/google-ads/route.ts" },
  // De klantenlijst van de navigatie (lib/tenancy/klanten.ts, klantenlijstVoor). Elke rol leest; WAT
  // hij ziet bepaalt de sessie (bureau en scope), niet de route.
  { pad: "/api/klanten", methode: "GET", mw: "client:read", route: "client:read", bestand: "app/api/klanten/route.ts" },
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
    // POST /api/sync (Google) sinds 10 december 2026: recht + scope + platformbeheerder (lib/sync/sync-recht.ts).
    "sync:run": () => /vereisKlantToegangUitBody\(request, "sync:run"|vereisSyncRecht\(request, \(\) => requireClientAccess\("sync:run", clientId\)\)/,
    "connection:manage": () => /vereisKlantToegangUitBody\(request, "connection:manage"|requireCapability\("connection:manage"\)|can\(user\.role, "connection:manage"\)/,
    "user:manage": () => /requireCapability\("user:manage"\)|requireClientAccess\("user:manage"/,
    "client:read": () => /requireCapability\("client:read"\)/,
    platform: () => /vereisPlatform\(|isPlatform|scope !== ALL_CLIENTS/,
    "bureau-lid": () => /agencyIds\.includes\(/,
  };
  const DATA = [/\.from\(/, /syncClient\(/, /draai(Meta|Linkedin|Microsoft)Sync\(/, /klantVanId\(/, /credentialsVoorBureau\(/, /kanaalAccounts\(/, /koppelKanaal\(/, /ontkoppelKanaal\(/, /leesKanaalKoppelingen\(/, /verbreekKoppeling|ontkoppel\(/, /exchange\w*AuthCode\(/, /syncMerchantProductSnapshots\(/,
    // De Google-toegang van een bureau of klant (8 december 2026): ook een lezing, dus ná het slot.
    /googleToegangVoor(Bureau|Klant)\(/, /credentialsVoorKlant\(/, /accountlijstVoorGebruiker\(/, /ontkoppelEnTrekIn\(/, /leesBureauPerKlant\(/,
    // De klantenlijst van de navigatie (klantenlijst per bureau, 8 december 2026).
    /klantenlijstVoor\(/, /getSupabaseAdmin\(/];
  // Het slot alleen AANROEPEN is niet genoeg: de weigering moet ook terugkomen. Een handler met
  // `await vereisKlantToegangUitBody(...)` zonder `if (toegang) return toegang` liet anders iedereen
  // door en bleef hier groen (review kettingtest). Twee vormen: het resultaat in een const met
  // daarna `if (x[ instanceof Response]) return ...` of `{ ... return ... }`, of het slot in de
  // voorwaarde van een if met een return in de tak.
  const takHeeftReturn = (naIf: string): boolean => {
    const m = naIf.match(/^\s*(return\b|\{)/);
    if (!m) return false;
    if (m[1] === "return") return true;
    const blok = naIf.slice(m[0].length);
    const eind = blok.search(/\n\s*\}\s*(\n|$)/);
    return /\breturn\b/.test(eind < 0 ? blok : blok.slice(0, eind));
  };
  const weigertMetReturn = (handler: string, slot: number): boolean => {
    const regelStart = handler.lastIndexOf("\n", slot) + 1;
    const regelEind = handler.indexOf("\n", slot);
    const regel = handler.slice(regelStart, regelEind < 0 ? undefined : regelEind);
    const toewijzing = regel.match(/^\s*const (\w+) = await /);
    if (toewijzing) {
      const rest = regelEind < 0 ? "" : handler.slice(regelEind + 1);
      const m = rest.match(new RegExp(`^\\s*if \\(${toewijzing[1]}( instanceof Response)?\\)`));
      return !!m && takHeeftReturn(rest.slice(m[0].length));
    }
    const voorwaarde = regel.match(/^\s*if \(.*\)(?=\s*(return\b|\{)\s*)/);
    return !!voorwaarde && takHeeftReturn(handler.slice(regelStart + voorwaarde[0].length));
  };
  const handlerVan = (tekst: string, methode: string): string | null => {
    const start = tekst.search(new RegExp(`export async function ${methode}\\b`));
    if (start < 0) return null;
    const rest = tekst.slice(start + 10);
    const volgende = rest.search(/\nexport async function /);
    return tekst.slice(start, volgende < 0 ? undefined : start + 10 + volgende);
  };
  const gezien = new Set<string>();
  for (const r of RIJEN) {
    if (!r.bestand || !r.route) continue;
    const sleutel = `${r.bestand}|${r.methode}`;
    if (gezien.has(sleutel)) continue;
    gezien.add(sleutel);
    const handler = handlerVan(bron(r.bestand), r.methode);
    if (handler === null) { check(`N-statisch ${r.bestand} heeft een ${r.methode}-handler`, false); continue; }
    const slot = handler.search(SLOT[r.route](r.methode));
    const eersteData = Math.min(...DATA.map((p) => { const i = handler.search(p); return i < 0 ? Infinity : i; }));
    check(`N-statisch ${r.methode} ${r.bestand}: slot ${r.route}`, slot >= 0, "slot niet gevonden");
    check(`N-statisch ${r.methode} ${r.bestand}: slot vóór de eerste data-aanroep`, slot >= 0 && slot < eersteData, `slot ${slot}, data ${eersteData}`);
    check(`N-statisch ${r.methode} ${r.bestand}: de weigering van het slot wordt teruggegeven`, slot >= 0 && weigertMetReturn(handler, slot));
  }
  // Zelftest: de controle hierboven keurt een slot zonder return af. Anders zei hij niets.
  const syncPost = handlerVan(bron("app/api/sync/route.ts"), "POST") ?? "";
  const slotSync = (h: string) => h.search(SLOT["sync:run"]("POST"));
  check("N-statisch-zelftest: de echte sync-route geeft de weigering terug", weigertMetReturn(syncPost, slotSync(syncPost)));
  for (const [naam, kapot] of [
    ["zonder if", syncPost.replace("  if (toegang) return toegang;\n", "")],
    ["if zonder return", syncPost.replace("if (toegang) return toegang;", "if (toegang) console.warn(toegang);")],
    ["blok zonder return", syncPost.replace("if (toegang) return toegang;", "if (toegang) {\n    console.warn(toegang);\n  }")],
  ] as const) {
    check(`N-statisch-zelftest: een slot ${naam} wordt afgekeurd`, kapot !== syncPost && !weigertMetReturn(kapot, slotSync(kapot)));
  }
  // Zelftest /api/klanten: een slot NA de lezing van de klantenlijst wordt afgekeurd. Zonder
  // klantenlijstVoor en getSupabaseAdmin in DATA stond eersteData daar op Infinity en slaagde dit altijd.
  const klantenGet = handlerVan(bron("app/api/klanten/route.ts"), "GET") ?? "";
  const klantenKapot = klantenGet
    .replace('  const user = await requireCapability("client:read");\n  if (user instanceof Response) return user;\n', "")
    .replace("  const uit = await klantenlijstVoor(db, user);", '  const uit = await klantenlijstVoor(db, user);\n  const user = await requireCapability("client:read");\n  if (user instanceof Response) return user;');
  const slotNaData = (h: string) => {
    const slot = h.search(SLOT["client:read"]("GET"));
    const data = Math.min(...DATA.map((p) => { const i = h.search(p); return i < 0 ? Infinity : i; }));
    return slot >= 0 && slot < data;
  };
  check("N-statisch-zelftest: /api/klanten met het slot vóór de data wordt goedgekeurd", slotNaData(klantenGet));
  check("N-statisch-zelftest: /api/klanten met het slot ná klantenlijstVoor wordt afgekeurd", klantenKapot !== klantenGet && !slotNaData(klantenKapot));
  const startGet = handlerVan(bron("app/api/oauth/[provider]/start/route.ts"), "GET") ?? "";
  const startKapot = startGet.replace(/return settingsErrorRedirect\(origin, `\$\{provider\}_niet_geautoriseerd`\);/, "settingsErrorRedirect(origin, `${provider}_niet_geautoriseerd`);");
  check("N-statisch-zelftest: een blok-tak zonder return (oauth/start) wordt afgekeurd", startKapot !== startGet && !weigertMetReturn(startKapot, startKapot.search(SLOT["connection:manage"]("GET"))));

  // Alleen de middleware. Geen eigen slot in de handler, dus statisch toetsen dat hij niets leest
  // buiten wat de middleware al afbakent. (Het middlewarerecht zelf staat in N-puur en N-mw.)
  //   /api/connections: connection:manage in de middleware; de enige databron is de koppelingen
  //     van het EIGEN bureau van de ingelogde gebruiker.
  //   /api/health/client: system:ops in de middleware, die ook de clientId in de querystring op
  //     scope toetst (beursIdUitVerzoek, lib/auth/roles.ts); elke lezing filtert op die clientId.
  //     De kluis wordt alleen gelezen via leesBureauToken op een rij UIT die lijst (R19: een rij op
  //     'actief' met een lege kluis is kapot), dus nooit voor een ander bureau.
  const alleenEigenBureau = (t: string): boolean => {
    const bronnen = t.match(/\.from\(|\.rpc\(|leesKoppelingen?\(|leesRefreshToken\(/g) ?? [];
    const kluis = [...t.matchAll(/leesBureauToken\(supabase, (\w+)/g)];
    const kluisUitLijst = kluis.every((m) => new RegExp(`const ${m[1]} = rijen\\.find\\(`).test(t));
    return /getAuthUser\(\)/.test(t) && bronnen.length === 1 && kluisUitLijst && t.includes("leesKoppelingen(supabase, user.agencyIds[0])");
  };
  const alleenDezeKlant = (t: string): boolean => {
    if (!/const clientId = new URL\(request\.url\)\.searchParams\.get\("clientId"\)/.test(t)) return false;
    const stukken = t.split(/(?=\.from\()/).slice(1);
    const elkeFrom = stukken.length > 0 && stukken.every((st) => {
      const eind = st.search(/;|\n\s*supabase\b/);
      return (eind < 0 ? st : st.slice(0, eind)).includes('.eq("client_id", clientId)');
    });
    const helpers = [...t.matchAll(/(datastandVoorKlant|dagstandVoorKlant)\(supabase, (\w+)/g)];
    return elkeFrom && helpers.length > 0 && helpers.every((h) => h[2] === "clientId") && !/\.rpc\(/.test(t);
  };
  const conn = bron("app/api/connections/route.ts");
  const health = bron("app/api/health/client/route.ts");
  check("N-statisch /api/connections: leest alleen leesKoppelingen(supabase, user.agencyIds[0])", alleenEigenBureau(conn));
  check("N-statisch /api/health/client: elke lezing filtert op de clientId uit de querystring", alleenDezeKlant(health));
  // Zelftest: een query zonder bureau- of klantfilter wordt afgekeurd.
  const connKapot = conn.replace("leesKoppelingen(supabase, user.agencyIds[0])", '(await supabase.from("agency_connections").select("*")).data as never');
  check("N-statisch-zelftest: /api/connections met een query zonder bureaufilter wordt afgekeurd", connKapot !== conn && !alleenEigenBureau(connKapot));
  const connKluisKapot = conn.replace("leesBureauToken(supabase, k,", "leesBureauToken(supabase, await leesKoppeling(supabase, ANDER_BUREAU, provider),");
  check("N-statisch-zelftest: /api/connections die de kluis leest voor een rij buiten de eigen lijst wordt afgekeurd", connKluisKapot !== conn && !alleenEigenBureau(connKluisKapot));
  const healthKapot = health.replace('.from("ads_account_monthly")\n        .select("month, conversions")\n        .eq("client_id", clientId)', '.from("ads_account_monthly")\n        .select("month, conversions")');
  check("N-statisch-zelftest: /api/health/client met een lezing zonder klantfilter wordt afgekeurd", healthKapot !== health && !alleenDezeKlant(healthKapot));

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
  await status("GET /api/google-ads?action=customers", (await import("../../app/api/google-ads/route")).GET(new NextRequest("http://x/api/google-ads?action=customers")));
  await status("GET /api/klanten", (await import("../../app/api/klanten/route")).GET());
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
