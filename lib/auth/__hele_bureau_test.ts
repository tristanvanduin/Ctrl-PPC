// Wie het hele bureau ziet: de app (zietHeleBureau na normalizeRole) en de database
// (app_ziet_hele_bureau in de nieuwste migratie die hem definieert) noemen dezelfde rollen, en de
// routes die een bureaubreed overzicht tonen, toetsen die regel.
// Draaien: tsx --tsconfig ./tsconfig.json lib/auth/__hele_bureau_test.ts
//
// Waarom: na migratie 118 hangen accounts en daarmee bepaalScope aan app_ziet_hele_bureau(). Toen
// kende die de oude rolwaarde 'specialist' niet, die de app als performance_marketeer leest: zo'n
// gebruiker zou in de app al zijn klanten kwijt zijn. En de portfolio-synthese (alle klanten van het
// bureau) stond open voor client:read, dus ook voor een viewer met één klant (A7).

import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { ROLES, normalizeRole, zietHeleBureau } from "./roles";

let passed = 0, failed = 0;
function check(label: string, cond: boolean, detail = ""): void {
  if (cond) passed += 1;
  else { failed += 1; console.error(`  FAIL  ${label}  ${detail}`); }
}

const root = join(import.meta.dirname, "..", "..");

// ── Database en app noemen dezelfde rollen ───────────────────────────────────
const migraties = readdirSync(join(root, "scripts", "migrations")).filter((f) => /^\d+_.*\.sql$/.test(f)).sort();
let definitie: { bestand: string; rollen: string[] } | null = null;
for (const f of migraties) {
  const sql = readFileSync(join(root, "scripts", "migrations", f), "utf8");
  // Alleen de echte definitie, niet een regel in commentaar.
  const m = sql.match(/^create or replace function app_ziet_hele_bureau\(\)[\s\S]*?app_role\(\) in \(([^)]*)\)/m);
  if (m) definitie = { bestand: f, rollen: [...m[1].matchAll(/'([^']+)'/g)].map((x) => x[1]) };
}
check("app_ziet_hele_bureau staat in een migratie", definitie !== null);
if (definitie) {
  const { bestand, rollen } = definitie;
  check("de nieuwste definitie is die van 118 of later", Number(bestand.slice(0, 3)) >= 118, bestand);
  for (const r of ROLES) {
    check(`rol ${r}: database en app zijn het eens`, rollen.includes(r) === zietHeleBureau(r),
      `database ${rollen.includes(r)}, app ${zietHeleBureau(r)}`);
  }
  // De oude waarde die user_roles_role_check nog toelaat.
  check("'specialist' ziet in de app het hele bureau", zietHeleBureau(normalizeRole("specialist")));
  check("'specialist' ziet in de database het hele bureau", rollen.includes("specialist"), rollen.join(","));
  for (const r of rollen) {
    check(`databasewaarde '${r}' is een rol die de app als hele bureau leest`, zietHeleBureau(normalizeRole(r)));
  }
}

// ── De beperkte rollen zien geen bureaubreed overzicht ───────────────────────
for (const r of ["viewer", "beurs_manager", "brand_strateeg"] as const) {
  check(`${r} ziet niet het hele bureau`, !zietHeleBureau(r));
}

// ── De routes met een bureaubreed overzicht toetsen het, vóór de data ────────
const routes: Array<[string, string]> = [
  ["portfolio-synthese GET", join(root, "app", "api", "analysis", "portfolio-synthesis", "route.ts")],
  ["bureaubrief GET", join(root, "app", "api", "analysis", "decision-brief", "agency", "route.ts")],
];
for (const [naam, pad] of routes) {
  const bron = readFileSync(pad, "utf8");
  const get = bron.slice(bron.indexOf("export async function GET"));
  const eindGet = get.indexOf("export async function", 10);
  const lichaam = eindGet > 0 ? get.slice(0, eindGet) : get;
  const toets = lichaam.search(/if \(!auth\.isPlatform && !zietHeleBureau\(auth\.role\)\)/);
  const data = lichaam.search(/getSupabase(Admin)?\(\)/);
  check(`${naam}: toetst hele bureau`, toets >= 0);
  check(`${naam}: toetst vóór hij de database pakt`, toets >= 0 && data > toets, `toets ${toets}, data ${data}`);
}

console.log(`\n${passed} geslaagd, ${failed} mislukt`);
if (failed > 0) process.exit(1);
