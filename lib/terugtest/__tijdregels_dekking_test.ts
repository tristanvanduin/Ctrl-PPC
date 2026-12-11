// T14 (docs/terugtest.md): elke tabel die de keten van de drie analyseroutes leest of schrijft, heeft
// een tijdregel. Statisch: een importwandeling vanaf de routes (zoals de hygienepoort), elke
// letterlijke `.from("x")`, plus de tabellen achter een constante (JOBS_TABLE, EVENTS_TABLE) en de
// vervang-tabellen van de extractie. Een `.from(` met een NIET-letterlijke naam faalt, behalve de
// plekken hieronder met een reden; hun mogelijke waarden worden ook tegen regelVoor gelegd.
//
// Een tabel die hier ontbreekt, gooit in een terugtest (fail closed); deze test laat dat al vóór de
// eerste echte run zien.
//
// Draaien: tsx lib/terugtest/__tijdregels_dekking_test.ts

import { readFileSync, existsSync, statSync } from "node:fs";
import { join, dirname, resolve, relative } from "node:path";
import { regelVoor } from "./tijdgrens";

let passed = 0, failed = 0;
const check = (name: string, cond: boolean, detail = "") => {
  if (cond) { passed++; console.log(`  PASS  ${name}`); }
  else { failed++; console.log(`  FAIL  ${name}  ${detail}`); }
};

const WORTEL = process.cwd();
const ROUTES = ["app/api/analysis/weekly/route.ts", "app/api/analysis/biweekly/route.ts", "app/api/analysis/monthly/route.ts"];

function los(spec: string, van: string): string | null {
  let basis: string;
  if (spec.startsWith("@/")) basis = join(WORTEL, spec.slice(2));
  else if (spec.startsWith(".")) basis = resolve(dirname(van), spec);
  else return null;
  for (const k of [basis, `${basis}.ts`, `${basis}.tsx`, join(basis, "index.ts"), join(basis, "index.tsx")]) {
    if (existsSync(k) && statSync(k).isFile()) return k;
  }
  return null;
}

const zonderCommentaar = (s: string) => s.replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:"'`\\])\/\/.*$/gm, "$1");

const bezocht = new Set<string>();
const stapel = ROUTES.map((r) => join(WORTEL, r));
while (stapel.length > 0) {
  const f = stapel.pop()!;
  if (bezocht.has(f)) continue;
  if (/\/__[^/]*$/.test(f)) continue;
  bezocht.add(f);
  const code = readFileSync(f, "utf8");
  for (const m of code.matchAll(/(?:from\s+|import\s*\(\s*|import\s+)["']([^"']+)["']/g)) {
    const doel = los(m[1], f);
    if (doel && !bezocht.has(doel)) stapel.push(doel);
  }
}

// Niet-letterlijke .from(-plekken die mogen, met de reden en de mogelijke waarden.
const DYNAMISCH: Record<string, { reden: string; waarden: () => string[] }> = {
  "lib/analysis/kanaal-entiteiten.ts": {
    reden: "leest de entiteitbron van een kanaal uit BRONNEN; voor Google zijn dat de Google-tabellen",
    waarden: () => [...readFileSync("lib/analysis/kanaal-entiteiten.ts", "utf8").matchAll(/tabel:\s*"([a-z_0-9]+)"/g)].map((m) => m[1]),
  },
  "lib/sync/freshness.ts": {
    reden: "checkDataFreshness leest de tabellen die de aanroeper noemt (standaard requiredTables)",
    waarden: () => {
      const code = readFileSync("lib/sync/freshness.ts", "utf8");
      const standaard = [...code.matchAll(/"((?:ads|google|meta|linkedin|microsoft)_[a-z_0-9]+)"/g)].map((m) => m[1]);
      const routes = ROUTES.flatMap((r) => [...readFileSync(r, "utf8").matchAll(/checkDataFreshness\([^)]*\[([^\]]*)\]/g)].flatMap((m) => [...m[1].matchAll(/"([a-z_0-9]+)"/g)].map((x) => x[1])));
      return [...standaard, ...routes];
    },
  },
};
// Plekken die een tabelnaam uit een variabele lezen, met de reden. Hun mogelijke waarden: elke
// tabelachtige tekst in het bestand, en `${kanaal}_x` voor de dagkanalen (meta, linkedin, microsoft).
const tabelAchtig = (rel: string): string[] => {
  const code = readFileSync(rel, "utf8");
  const letterlijk = [...code.matchAll(/["'`]((?:ads|google|meta|linkedin|microsoft|fact)_[a-z_0-9]+)["'`]/g)].map((m) => m[1]);
  const sjablonen = [...code.matchAll(/`\$\{kanaal\}_([a-z_0-9]+)`/g)].flatMap((m) => ["meta", "linkedin", "microsoft"].map((k) => `${k}_${m[1]}`));
  const kanaalNamen = new Set(["google_ads", "meta_ads", "linkedin_ads", "microsoft_ads"]);
  return [...letterlijk, ...sjablonen].filter((t) => !kanaalNamen.has(t));
};
const ANDER_KANAAL = "alleen op het pad van Meta, LinkedIn of Microsoft (of hun sync); in een terugtest geblokkeerd op prefix";
for (const [rel, reden] of Object.entries({
  "lib/kanalen/beschikbaar.ts": "KANAAL_BRON per kanaal; voor Google ads_account_monthly",
  "lib/sync/datastand.ts": "dagstand van de dagkanalen (Dagkanaal = meta, linkedin, microsoft)",
  "lib/sync/kanaal-runs.ts": ANDER_KANAAL,
  "lib/sync/invarianten.ts": ANDER_KANAAL,
  "lib/meta/sync.ts": ANDER_KANAAL,
  "lib/linkedin/sync.ts": ANDER_KANAAL,
  "lib/microsoft/sync.ts": ANDER_KANAAL,
  "lib/meta/analysis-data.ts": ANDER_KANAAL,
  "lib/linkedin/analysis-data.ts": ANDER_KANAAL,
  "lib/microsoft/analysis-data.ts": ANDER_KANAAL,
  "app/api/analysis/weekly/route.ts": "fetchLinkedinNameMap en de Meta-namen, alleen in de andere kanalen",
  "app/api/analysis/biweekly/route.ts": "fetchLinkedinNameMap en de Meta-namen, alleen in de andere kanalen",
  "lib/sync/volledigheid-lezen.ts": "bereikVan leest de tabellen uit VERWACHT (lib/sync/volledigheid.ts); in een terugtest leest hij niets (actieveTerugtest)",
  "lib/sync/uitsluitingen-opslag.ts": "de uitsluitingen: de view ads_negative_keywords, of met migratie 143 de opslag en de koppelingen (UITSLUITINGEN_LEESNAAM, UITSLUITINGEN_OPSLAG, LIJSTKOPPELINGEN)",
})) DYNAMISCH[rel] = { reden, waarden: () => tabelAchtig(rel) };
// De lezer van de volledigheid leest de tabellen uit VERWACHT, die in volledigheid.ts staan.
// (Alleen de tabellen met een datumkolom: de dagtabellen leest hij via google_dag_stand.)
DYNAMISCH["lib/sync/volledigheid-lezen.ts"].waarden = () => [
  ...tabelAchtig("lib/sync/volledigheid-lezen.ts"),
  ...[...readFileSync("lib/sync/volledigheid.ts", "utf8").matchAll(/tabel: "([a-z_0-9]+)", label: "[^"]*", korrel: "(?:maand|week|gebeurtenis)"/g)].map((m) => m[1]),
];
// Niet op het analysepad en geen lezing van klantdata: met reden, zonder waarden.
const ZONDER_WAARDEN: Record<string, string> = {
  "lib/terugtest/client.ts": "de terugtestclient zelf (de proxy om from)",
  "lib/demo/projectie-opruimen.ts": "alleen de demo- en toetsseed; hier geïmporteerd voor isToetsKlantId",
  "lib/sync/leeg-antwoord.ts": "hulp van de syncs van Meta, LinkedIn en Microsoft; de tabel komt van de aanroeper",
};

const NIET_TABEL = new Set(["Array", "Buffer", "Uint8Array", "Object", "Set", "Map", "String", "Promise", "storage"]);

const tabellen = new Map<string, string>();
const dynamisch: string[] = [];
for (const f of bezocht) {
  const rel = relative(WORTEL, f);
  const code = zonderCommentaar(readFileSync(f, "utf8"));
  for (const m of code.matchAll(/(\w+)\s*\)?\s*\.from\(\s*([^)\n]{0,80})/g)) {
    if (NIET_TABEL.has(m[1])) continue;
    const arg = m[2].trim();
    const letterlijk = /^["'`]([a-z_0-9]+)["'`]/.exec(arg);
    if (letterlijk) { if (!tabellen.has(letterlijk[1])) tabellen.set(letterlijk[1], rel); continue; }
    if (/^(JOBS_TABLE|EVENTS_TABLE|tabel)\b/.test(arg) && (rel === "lib/progress/server.ts" || rel === "lib/analysis/extract-structured.ts")) continue;
    if (/^(new |\[|\w+\.(map|filter|keys|values|entries)\b)/.test(arg)) continue; // Array.from-achtig op een expressie
    if (DYNAMISCH[rel] || ZONDER_WAARDEN[rel]) continue;
    dynamisch.push(`${rel}: .from(${arg})`);
  }
}
const progress = readFileSync("lib/progress/server.ts", "utf8");
for (const naam of ["JOBS_TABLE", "EVENTS_TABLE"]) {
  const m = new RegExp(`${naam}\\s*=\\s*"([a-z_]+)"`).exec(progress);
  if (m) tabellen.set(m[1], "lib/progress/server.ts");
  check(`${naam} gevonden`, !!m);
}
for (const t of ["sop_recommendations", "sop_tasks"]) tabellen.set(t, "lib/analysis/extract-structured.ts (vervang)");
for (const [rel, d] of Object.entries(DYNAMISCH)) {
  const waarden = d.waarden();
  check(`${rel}: dynamische .from( met reden (${waarden.length} mogelijke tabellen)`, waarden.length > 0, d.reden);
  for (const w of waarden) if (!tabellen.has(w)) tabellen.set(w, `${rel} (dynamisch)`);
}

console.log(`${bezocht.size} modules in de keten, ${tabellen.size} tabellen`);
check("de wandeling vindt de keten (meer dan 100 modules)", bezocht.size > 100, String(bezocht.size));
check("de wandeling vindt de bekende tabellen", ["ads_account_weekly", "sop_analysis_output", "llm_usage", "ads_search_terms_wasteful", "generation_jobs"].every((t) => tabellen.has(t)));
const ontbreekt = [...tabellen.entries()].filter(([t]) => regelVoor(t) === undefined).map(([t, f]) => `${t} (${f})`);
check("elke tabel heeft een tijdregel", ontbreekt.length === 0, `\n    ontbreekt: ${ontbreekt.join("\n               ")}`);
check("geen niet-letterlijke .from( zonder reden", dynamisch.length === 0, `\n    ${dynamisch.join("\n    ")}`);

console.log(`\n${passed} passed, ${failed} failed`);
if (failed > 0) process.exit(1);
