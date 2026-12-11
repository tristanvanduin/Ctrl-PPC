// Test: de scriptbibliotheek staat uit (besluit eigenaar 11 december 2026: "Disable scriptbibliotheek voor nu").
// Draaien: tsx --tsconfig ./tsconfig.json lib/scripts/__scriptbibliotheek_uit_test.ts
//
//   V  De vlag staat uit. Gaat hij aan, dan faalt deze test: dat is een besluit, niet een bijwerking.
//   N  Geen ingang naar /scripts in de app (zijbalk, palet, of waar ook) die niet achter SCRIPTBIBLIOTHEEK_AAN staat.
//   R  De pagina geeft zonder de vlag een 404; POST /api/data/scripts ook, vóór de rechtencontrole.
//   T  Alleen de bibliotheek zelf raakt de tabel scripts: niets anders in de app heeft hem nodig.
//   M  Migratie 140 trekt het leesrecht van anon en authenticated in en heeft een terugweg.

import { readFileSync, readdirSync, statSync, existsSync } from "node:fs";
import { join, relative } from "node:path";
import { SCRIPTBIBLIOTHEEK_AAN } from "./beschikbaar";

let passed = 0, failed = 0;
function check(label: string, cond: boolean, detail = ""): void {
  if (cond) passed += 1;
  else { failed += 1; console.error(`  FAIL  ${label}  ${detail}`); }
}
const WORTEL = process.cwd();
const lees = (p: string) => readFileSync(join(WORTEL, p), "utf8");

function loop(map: string, uit: string[] = []): string[] {
  if (!existsSync(map)) return uit;
  for (const e of readdirSync(map)) {
    if (e === "node_modules" || e.startsWith(".")) continue;
    const p = join(map, e);
    if (statSync(p).isDirectory()) loop(p, uit);
    else if (/\.(ts|tsx)$/.test(e) && !/__.*_test\.ts$/.test(e)) uit.push(relative(WORTEL, p));
  }
  return uit;
}
const BRON = ["app", "components", "lib"].flatMap((d) => loop(join(WORTEL, d)));

// ── V ──
check("V1 de scriptbibliotheek staat uit", SCRIPTBIBLIOTHEEK_AAN === false);

// ── N: elke verwijzing naar de route /scripts staat achter de vlag ──
// De robots-lijst en de paginatitel zijn geen ingang (ze verbieden of benoemen alleen), de pagina zelf ook niet.
const GEEN_INGANG = new Set(["app/robots.ts", "lib/weergave/paginatitel.ts", "app/(app)/scripts/page.tsx"]);
const ROUTE = /["'`]\/scripts(?:["'`?#/])/;
for (const f of BRON) {
  if (GEEN_INGANG.has(f)) continue;
  const regels = lees(f).split("\n");
  regels.forEach((r, i) => {
    if (!ROUTE.test(r)) return;
    // Achter de vlag: de vlag staat op dezelfde regel of in de vijf regels erboven (een {VLAG && ( <Link ...).
    const omgeving = regels.slice(Math.max(0, i - 5), i + 1).join("\n");
    check(`N1 ${f}:${i + 1} verwijst naar /scripts zonder SCRIPTBIBLIOTHEEK_AAN`, /SCRIPTBIBLIOTHEEK_AAN/.test(omgeving), r.trim());
  });
}
// Rechtstreeks de twee bekende ingangen, zodat een herschreven regel niet stil door N1 glipt.
check("N2 de zijbalk zet de link achter de vlag", /SCRIPTBIBLIOTHEEK_AAN && \(\s*<Link\s+href="\/scripts"/.test(lees("components/layout/sidebar.tsx")));
check("N3 het palet zet het item achter de vlag", /SCRIPTBIBLIOTHEEK_AAN \? \[\{ id: "scripts"/.test(lees("components/layout/command-palette.tsx")));

// ── R ──
const pagina = lees("app/(app)/scripts/page.tsx");
check("R1 /scripts geeft zonder de vlag notFound()", /if \(!SCRIPTBIBLIOTHEEK_AAN\) notFound\(\);/.test(pagina));
check("R2 en dat staat vóór de bibliotheek", pagina.indexOf("notFound();") < pagina.indexOf("<ScriptLibrary"));
const dataRoute = lees("app/api/data/[table]/route.ts");
const poort = dataRoute.indexOf(`table === "scripts" && !SCRIPTBIBLIOTHEEK_AAN`);
check("R3 POST /api/data/scripts geeft zonder de vlag een 404", poort > 0 && /status: 404/.test(dataRoute.slice(poort, poort + 200)));
check("R4 en dat vóór de rechtencontrole (ook het platform niet)", poort > 0 && poort < dataRoute.indexOf("if (authEnforced())"));
// Een nieuwe API-route voor scripts zou de vlag ook moeten dragen.
const apiMetScripts = BRON.filter((f) => f.startsWith("app/api/") && /\.from\(\s*["']scripts["']\s*\)/.test(lees(f)));
check("R5 geen API-route leest de tabel scripts", apiMetScripts.length === 0, apiMetScripts.join(", "));

// ── T: wie raakt de tabel ──
const TABEL = /\.from\(\s*["']scripts["']\s*\)|db(?:Insert|Update|Delete|Upsert|Select)\(\s*["']scripts["']/;
const gebruikers = BRON.filter((f) => TABEL.test(lees(f))).sort();
const VERWACHT = ["components/scripts/script-editor.tsx", "components/scripts/script-library.tsx"];
check("T1 alleen de bibliotheek zelf raakt de tabel scripts", JSON.stringify(gebruikers) === JSON.stringify(VERWACHT), gebruikers.join(", "));
const bibliotheekGebruikers = BRON.filter((f) => /components\/scripts\/script-library/.test(lees(f))).sort();
check("T2 de bibliotheek hangt alleen aan de pagina /scripts", JSON.stringify(bibliotheekGebruikers) === JSON.stringify(["app/(app)/scripts/page.tsx"]), bibliotheekGebruikers.join(", "));

// ── M ──
const mig = lees("scripts/migrations/140_scriptbibliotheek_dicht.sql");
const sqlZonderCommentaar = mig.split("\n").filter((r) => !r.trim().startsWith("--")).join("\n");
check("M1 140 is GEDRAAID (11 december 2026)", /STATUS: GEDRAAID op 11 december 2026/.test(mig));
check("M2 140 trekt alles in van anon en authenticated", /revoke all on table scripts from anon, authenticated;/.test(sqlZonderCommentaar));
check("M3 140 haalt de leespolicy weg", /drop policy if exists scripts_lezen on scripts;/.test(sqlZonderCommentaar));
check("M4 140 geeft niets terug (geen grant, geen nieuwe policy)", !/\bgrant\b|create policy/i.test(sqlZonderCommentaar));
check("M5 140 houdt RLS aan", /alter table scripts enable row level security;/.test(sqlZonderCommentaar));
check("M6 140 heeft een terugweg", /TERUGDRAAIEN[\s\S]*grant select on table scripts to authenticated;[\s\S]*create policy scripts_lezen/.test(mig));

console.log(`scriptbibliotheek uit: ${passed} geslaagd, ${failed} gefaald`);
if (failed > 0) process.exit(1);
