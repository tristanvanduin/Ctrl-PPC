// God View: een eigen route, nooit de standaard.
// Draaien: tsx --tsconfig ./tsconfig.json lib/auth/__god_view_route_test.ts
//
// Besluit eigenaar (7 december 2026, letterlijk): "God view mag nooit de standaard zijn. God view is
// een upsell, en exclusief." Wat deze test vasthoudt:
//
//   1. /vandaag is voor iedereen de cockpit (TodayFeed) en kent God Mode, Agency God View en de
//      God View-demo niet meer.
//   2. /god-view heeft precies de vroegere toegangsregels (platform -> GodMode, performance_marketeer
//      -> AgencyGodView, geen sessie met ?demo=1 -> GodViewDemo) en voor iedereen anders de upsell,
//      zonder data.
//   3. Een ingang (zijbalk, command palette) alleen voor wie toegang heeft; de teaser op Vandaag
//      alleen voor wie die niet heeft.
//   4. De route is niet publiek, staat niet in de sitemap en wel in robots.txt onder disallow.

import { readFileSync } from "node:fs";
import { join } from "node:path";
import { godViewToegang, godViewToegangInBrowser, GOD_VIEW_PAD } from "./god-view-toegang";
import { ALL_CLIENTS, ROLES, isPublicPath } from "./roles";
import robots from "../../app/robots";
import sitemap from "../../app/sitemap";

let passed = 0, failed = 0;
function check(label: string, cond: boolean, detail = ""): void {
  if (cond) passed += 1;
  else { failed += 1; console.error(`  FAIL  ${label}  ${detail}`); }
}

const lees = (pad: string) => readFileSync(join(import.meta.dirname, "../..", pad), "utf8");
/** Broncode zonder commentaar: een import of tak in een uitlegregel telt niet. */
const code = (pad: string) => lees(pad).replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:"'`])\/\/.*$/gm, "$1");

console.log("De toegangsregel");
check("platformscope ziet God Mode", godViewToegang({ scope: ALL_CLIENTS, role: "viewer" }) === "platform");
check("platformscope wint van de rol", godViewToegang({ scope: ALL_CLIENTS, role: "performance_marketeer" }) === "platform");
check("performance_marketeer met bureauscope ziet Agency God View", godViewToegang({ scope: ["a", "b"], role: "performance_marketeer" }) === "bureau");
for (const rol of ROLES.filter((r) => r !== "performance_marketeer")) {
  check(`${rol} met bureauscope heeft geen toegang (ook admin niet: org-breed is niet platform)`, godViewToegang({ scope: ["a"], role: rol }) === null);
}
check("zonder rol geen toegang", godViewToegang({ scope: [], role: null }) === null);
check("zonder sessie geen toegang", godViewToegang(null) === null && godViewToegang(undefined) === null);
check("in de browser: zonder bevestigde sessie geen ingang, ook niet als de scope 'all' zou lezen",
  godViewToegangInBrowser({ ingelogd: false, scope: ALL_CLIENTS, role: "performance_marketeer" }) === null);
check("in de browser: met sessie dezelfde regel als op de server",
  godViewToegangInBrowser({ ingelogd: true, scope: ALL_CLIENTS, role: null }) === "platform"
  && godViewToegangInBrowser({ ingelogd: true, scope: ["a"], role: "performance_marketeer" }) === "bureau"
  && godViewToegangInBrowser({ ingelogd: true, scope: ["a"], role: "beurs_manager" }) === null);

console.log("Vandaag is voor iedereen de cockpit");
{
  const v = code("app/(app)/vandaag/page.tsx");
  check("Vandaag importeert God Mode, Agency God View en de God View-demo niet", !/GodMode|AgencyGodView|GodViewDemo|components\/terminal\//.test(v));
  check("Vandaag rendert precies één ding: de cockpit", (v.match(/return\s/g) ?? []).length === 1 && /return <TodayFeed[ />]/.test(v));
  check("Vandaag leest geen ?demo=1 meer om ergens anders heen te gaan", !/searchParams/.test(v));
  check("de teaser alleen voor wie geen toegang heeft", /<TodayFeed toonGodViewTeaser=\{godViewToegang\(user\) === null\} \/>/.test(v));
  const kop = lees("app/(app)/vandaag/page.tsx");
  check("de kop noemt het besluit en de datum", kop.includes("God view mag nooit de standaard zijn") && kop.includes("7 december 2026"));

  const feed = code("components/today/today-feed.tsx");
  check("TodayFeed toont de teaser alleen met toonGodViewTeaser, standaard niet", /toonGodViewTeaser = false/.test(feed) && /\{toonGodViewTeaser && !feed\.demoMode && <GodViewTeaser \/>\}/.test(feed));
  check("TodayFeed rendert de teaser nergens onvoorwaardelijk", (feed.match(/<GodViewTeaser/g) ?? []).length === 1);
}

console.log("De God View-route");
{
  const g = code("app/(app)/god-view/page.tsx");
  const takken = [...g.matchAll(/^\s*(?:if \((.+)\) )?return (<\w+ \/>);$/gm)].map((m) => ({ voorwaarde: m[1] ?? null, toont: m[2] }));
  check("vier takken, in deze volgorde", takken.map((t) => t.toont).join() === "<GodMode />,<AgencyGodView />,<GodViewDemo />,<GodViewTeaser />", JSON.stringify(takken));
  check("God Mode alleen bij platformtoegang", takken[0]?.voorwaarde === 'toegang === "platform"');
  check("Agency God View alleen bij bureautoegang", takken[1]?.voorwaarde === 'toegang === "bureau"');
  check("de demo alleen zonder sessie EN met ?demo=1", takken[2]?.voorwaarde === '!user && (await searchParams).demo === "1"');
  check("de rest krijgt zonder voorwaarde de upsell", takken[3]?.voorwaarde === null);
  check("de toegang komt uit de gedeelde regel", /const toegang = godViewToegang\(user\);/.test(g) && /const user = await getAuthUser\(\);/.test(g));

  // De upsell-tak toont GEEN data: de teaser haalt niets op en toont alleen vaste voorbeeldcijfers.
  const teaser = code("components/terminal/god-view-teaser.tsx");
  check("de upsell haalt niets op", !/fetch\(|\/api\/|dbSelect|supabase|use[A-Z]\w*Data/.test(teaser));
  check("de upsell importeert geen databron", [...teaser.matchAll(/from "([^"]+)"/g)].every((m) => m[1] === "lucide-react" || m[1] === "@/components/dashboard/data-table"));
}

console.log("De ingang alleen voor wie toegang heeft");
{
  const zij = code("components/layout/sidebar.tsx");
  const link = zij.match(/\{godViewToegangInBrowser\(access\) !== null && \(\s*<Link\s+href=\{GOD_VIEW_PAD\}/);
  check("de zijbalk zet de link achter de toegangsregel", !!link);
  check("de zijbalk heeft geen tweede, onvoorwaardelijke link naar God View", (zij.match(/GOD_VIEW_PAD\}/g) ?? []).length === 1 && !/href="\/god-view"/.test(zij));
  const pal = code("components/layout/command-palette.tsx");
  check("de command palette neemt God View alleen op bij toegang", /\.\.\.\(godView \? \[\{ id: "god-view"/.test(pal) && /const godView = godViewToegangInBrowser\(access\) !== null;/.test(pal));
  check("de command palette noemt het pad nergens anders", !/"\/god-view"/.test(pal));
  // Sinds de visuele ronde (C32) staan de titels in lib/weergave/paginatitel.ts.
  check("de bovenbalk heeft een titel voor de route", /"\/god-view": "God View"/.test(code("lib/weergave/paginatitel.ts")) && /paginaTitel\(pathname/.test(code("components/layout/top-bar.tsx")));
  check("het pad is /god-view", GOD_VIEW_PAD === "/god-view");
}

console.log("Exclusief, ook op de API");
{
  // De bureauvariant leest /api/platform/agency-churn en agency-macrotrends. Met alleen client:read,
  // bureau en tier kon elke rol van een bureau op Growth die lezen, ook wie op /god-view de upsell
  // kreeg. Nu dezelfde regel als de pagina, in ELKE handler, direct na de sessiecheck.
  for (const pad of ["app/api/platform/agency-churn/route.ts", "app/api/platform/agency-macrotrends/route.ts"]) {
    const r = code(pad);
    const handlers = [...r.matchAll(/export async function (GET|POST|PUT|PATCH|DELETE)\b/g)].map((m) => m[1]);
    check(`${pad}: alleen een GET`, handlers.join() === "GET", handlers.join());
    check(`${pad}: weigert zonder God View-toegang, vóór enige databaselezing`,
      /const auth = await requireCapability\("client:read"\);\s*if \(auth instanceof Response\) return auth;\s*if \(godViewToegang\(auth\) === null\) \{\s*return Response\.json\(\{ error: "[^"]+" \}, \{ status: 403 \}\);\s*\}\s*const admin = getSupabaseAdmin\(\);/.test(r));
    check(`${pad}: de regel komt uit de gedeelde module`, /import \{ godViewToegang \} from "@\/lib\/auth\/god-view-toegang";/.test(r));
  }
  // Wie de upsell krijgt, krijgt op die routes dus een 403: dezelfde functie, dezelfde uitkomst.
  for (const rol of ROLES.filter((r) => r !== "performance_marketeer")) {
    check(`${rol} van een bureau: upsell op de pagina en 403 op de agency-routes`, godViewToegang({ scope: ["a"], role: rol }) === null);
  }
}

console.log("Niet publiek, niet in de sitemap");
{
  // isPublicPath krijgt in de middleware alleen request.nextUrl.pathname, zonder querystring: ?demo=1
  // telt in die beslissing niet mee. Wel een subpad en een slotschuine streep.
  check("de route is niet publiek", !isPublicPath("/god-view") && !isPublicPath("/god-view/") && !isPublicPath("/god-view/iets"));
  const r = robots();
  const regels = Array.isArray(r.rules) ? r.rules : [r.rules];
  const disallow = regels.flatMap((x) => (Array.isArray(x.disallow) ? x.disallow : x.disallow ? [x.disallow] : []));
  const allow = regels.flatMap((x) => (Array.isArray(x.allow) ? x.allow : x.allow ? [x.allow] : []));
  check("robots.txt: /god-view staat onder disallow", disallow.includes("/god-view"));
  check("robots.txt: /god-view staat niet onder allow", !allow.some((a) => a.startsWith("/god-view")));
  check("de sitemap noemt /god-view niet", sitemap().every((s) => !new URL(s.url).pathname.startsWith("/god-view")));
}

console.log(`\n${passed} geslaagd, ${failed} gefaald`);
if (failed > 0) process.exit(1);
