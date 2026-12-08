// Ratel op de bron van de klantenlijst: één bron (`accounts` via GET /api/klanten), en niets in de app
// dat het oude blob app_settings.api_clients nog leest of schrijft.
//
// Waarom een ratel en geen losse test: het blob werd op elf plekken gelezen, en een nieuwe klantkiezer
// die "even" getAllClients uit localStorage of het blob haalt, ziet er precies zo uit als een die klopt
// -- tot een tweede bureau de klanten van het eerste in zijn menu ziet. Zie docs/klantenlijst-per-bureau.md.
//
// Draaien: tsx --tsconfig ./tsconfig.json lib/__klantenlijst_een_bron_test.ts

import { readFileSync, readdirSync, statSync } from "node:fs";
import { join, relative } from "node:path";

let passed = 0, failed = 0;
function check(label: string, cond: boolean, detail = ""): void {
  if (cond) { passed += 1; console.log("  PASS  " + label); }
  else { failed += 1; console.error(`  FAIL  ${label}  ${detail}`); }
}

const WORTEL = join(import.meta.dirname, "..");
/** Broncode zonder commentaar (zelfde regex als lib/auth/__god_view_route_test.ts). */
const zonderCommentaar = (s: string) => s.replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:"'`])\/\/.*$/gm, "$1");
const code = (pad: string) => zonderCommentaar(readFileSync(join(WORTEL, pad), "utf8"));

function loop(dir: string, uit: string[] = []): string[] {
  for (const e of readdirSync(dir)) {
    if (e === "node_modules" || e === ".next" || e === ".git") continue;
    const p = join(dir, e);
    if (statSync(p).isDirectory()) loop(p, uit);
    else if (/\.(ts|tsx|mjs)$/.test(e) && !/^__.*_test\.ts$/.test(e)) uit.push(relative(WORTEL, p));
  }
  return uit;
}
const BESTANDEN = ["app", "components", "lib", "scripts"].flatMap((d) => loop(join(WORTEL, d)));

// T-R1: alleen deze bestanden noemen de sleutel nog, elk met een reden.
const TOEGESTAAN: Record<string, string> = {
  "scripts/demo/seed-demo-client.ts": "houdt het oude blob gelijk voor terugdraaien; nergens meer gelezen",
  "scripts/demo/seed-geoclone-clients.ts": "houdt het oude blob gelijk voor terugdraaien; nergens meer gelezen",
  "scripts/demo/teardown-demo-client.ts": "houdt het oude blob gelijk voor terugdraaien; nergens meer gelezen",
  "scripts/demo/teardown-geoclone-clients.ts": "houdt het oude blob gelijk voor terugdraaien; nergens meer gelezen",
};
const BLOB_SLEUTEL = /["'`]api_clients["'`]/;
const noemtBlob = (bron: string) => BLOB_SLEUTEL.test(zonderCommentaar(bron));

console.log("T-R0: zelftest van de detector");
check("T-R0 een lezing van het blob wordt herkend",
  noemtBlob('const x = await db.from("app_settings").select("value").eq("key", "api_clients")'));
check("T-R0 een commentaarregel telt niet", !noemtBlob("// api_clients\nconst y = 1;"));
check("T-R0 een SQL-tekst met de sleutel wordt herkend", noemtBlob("sql(`... where key='api_clients'`)"));

console.log("\nT-R1..T-R3: het blob en de oude namen");
const blobLezers = BESTANDEN.filter((p) => noemtBlob(readFileSync(join(WORTEL, p), "utf8")));
const nietToegestaan = blobLezers.filter((p) => !(p in TOEGESTAAN));
check("T-R1 api_clients alleen in de toegestane scripts", nietToegestaan.length === 0, nietToegestaan.join(", "));
check("T-R1 elke uitzondering heeft een reden", Object.values(TOEGESTAAN).every((r) => r.trim().length > 10));
const oudeKopie = BESTANDEN.filter((p) => code(p).includes("rm-dashboard-api-clients"));
check("T-R2 rm-dashboard-api-clients alleen in lib/clients.ts (het opruimen)",
  oudeKopie.length === 1 && oudeKopie[0] === "lib/clients.ts", oudeKopie.join(", "));
const OUDE_NAMEN = ["saveApiClients", "getApiClients", "loadApiClients", "clearApiClients", "loadVisibleClientIds"];
const metOudeNaam = BESTANDEN.filter((p) => OUDE_NAMEN.some((n) => new RegExp(`\\b${n}\\b`).test(code(p))));
check("T-R3 de oude functies bestaan nergens meer", metOudeNaam.length === 0, metOudeNaam.join(", "));

console.log("\nT-R4: de winkel leest niet zelf");
for (const p of ["lib/clients.ts", "lib/visible-clients.ts"]) {
  const c = code(p);
  check(`T-R4 ${p}: geen .from(`, !c.includes(".from("));
  check(`T-R4 ${p}: geen localStorage.getItem(`, !/localStorage\??\.getItem\(/.test(c));
}

console.log("\nT-R5: elke lezer gaat via useKlanten");
for (const p of [
  "components/layout/sidebar.tsx", "app/(app)/clients/page.tsx", "app/(app)/settings/page.tsx",
  "components/settings/kanaal-koppelingen-sectie.tsx", "components/layout/top-bar.tsx",
  "components/layout/command-palette.tsx", "components/terminal/decision-terminal-page.tsx",
  "components/portfolio/portfolio-scoreboard.tsx", "lib/feed/use-today-feed.ts", "app/(app)/admin/page.tsx",
  "components/dashboard/client-reporting.tsx", "components/dashboard/report-export.tsx",
]) {
  check(`T-R5 ${p} roept useKlanten( aan`, code(p).includes("useKlanten("));
}
// En niemand haalt de lijst nog los uit getVisibleClients() buiten de winkel om (die las vroeger
// localStorage; een component zonder hook rendert niet opnieuw als de lijst binnenkomt).
const losseLezers = BESTANDEN.filter((p) => !["lib/visible-clients.ts"].includes(p) && /\bgetVisibleClients\(/.test(code(p)));
check("T-R5 geen component roept getVisibleClients() nog los aan", losseLezers.length === 0, losseLezers.join(", "));

// Klantgroepen op Instellingen tonen hun leden uit dezelfde lijst als de zijbalk (met de client-side
// demoklant). Met stand.klanten stond demo-greentech in demo-modus wel in een groep in de zijbalk en
// niet onder die groep in Instellingen.
const groepen = code("app/(app)/settings/page.tsx");
const groepenSectie = groepen.slice(groepen.indexOf("function ClientGroupsSection"));
check("T-R5 Klantgroepen (Instellingen) leest useKlanten().klanten, niet de serverlijst zonder demoklant",
  /const allClients = useKlanten\(\)\.klanten;/.test(groepenSectie) && !/useKlanten\(\)\.stand\.klanten/.test(groepenSectie));
// Een gebruiker zonder bureau krijgt een eigen melding op Klanten (zonderBureau uit /api/klanten).
check("T-R5 Klanten toont de melding voor een gebruiker zonder bureau", /stand\.zonderBureau \?/.test(code("app/(app)/clients/page.tsx")));

console.log("\nT-R6: de effecten hangen aan de sleutel van de lijst");
for (const p of ["components/portfolio/portfolio-scoreboard.tsx", "lib/feed/use-today-feed.ts"]) {
  check(`T-R6 ${p}: klantenSleutel in een deps-array`, /\[[^\]]*klantenSleutel[^\]]*\]\);/.test(code(p)));
}

console.log("\nT-R7: de route geeft de gebruiker uit de sessie door en niets anders");
const ROUTE = "app/api/klanten/route.ts";
function routeIsVeilig(c: string): { ok: boolean; reden: string } {
  if (c.includes(".from(")) return { ok: false, reden: "eigen query in de route" };
  if (!/export async function GET\(\)/.test(c)) return { ok: false, reden: "de handler neemt een verzoek aan" };
  if (/\b(request|req|searchParams|nextUrl|headers\(\)|cookies\(\))\b/.test(c.replace(/headers: GEEN_CACHE/g, ""))) return { ok: false, reden: "leest iets uit het verzoek" };
  const slot = c.match(/const (\w+) = await requireCapability\("client:read"\);\s*if \(\1 instanceof Response\) return \1;/);
  if (!slot) return { ok: false, reden: "geen sessieslot" };
  const aanroepen = [...c.matchAll(/klantenlijstVoor\(([^)]*)\)/g)].map((m) => m[1].trim());
  if (aanroepen.length !== 1 || aanroepen[0] !== `db, ${slot[1]}`) return { ok: false, reden: `klantenlijstVoor(${aanroepen.join(" | ")})` };
  if (!/if \(!uit\.ok\) \{[\s\S]*?status: 500[\s\S]*?\n {2}\}/.test(c)) return { ok: false, reden: "een fout geeft geen 500" };
  return { ok: true, reden: "" };
}
const route = code(ROUTE);
const r7 = routeIsVeilig(route);
check("T-R7 de route: klantenlijstVoor(db, user), geen query, niets uit het verzoek, fout = 500", r7.ok, r7.reden);
for (const [naam, kapot] of [
  ["bureau uit de querystring", route.replace("klantenlijstVoor(db, user)", "klantenlijstVoor(db, { ...user, agencyIds: [new URL(req.url).searchParams.get('bureau')!] })")],
  ["platform ingeprikt", route.replace("klantenlijstVoor(db, user)", "klantenlijstVoor(db, { ...user, isPlatform: true })")],
  ["eigen query", route.replace("const uit = await klantenlijstVoor(db, user);", 'const rijen = await db.from("accounts").select("*");\n  const uit = await klantenlijstVoor(db, user);')],
  ["fout als lege lijst", route.replace(/status: 500/, "status: 200")],
  ["handler met verzoek", route.replace("export async function GET()", "export async function GET(request: Request)")],
] as const) {
  check(`T-R7-zelftest: ${naam} wordt afgekeurd`, kapot !== route && !routeIsVeilig(kapot).ok, kapot === route ? "vervanging greep niet" : "");
}

console.log("\nT-R8: uitloggen vergeet de lijst");
check("T-R8 user-menu roept vergeetKlanten() aan", code("components/layout/user-menu.tsx").includes("vergeetKlanten()"));

console.log(`\n${passed} geslaagd, ${failed} gefaald`);
process.exit(failed > 0 ? 1 : 0);
