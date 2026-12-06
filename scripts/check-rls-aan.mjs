// Staat RLS aan op elke tabel in het schema public?
//
// Gebruik: node scripts/check-rls-aan.mjs            (ook: scripts/gates.sh rls-aan)
//          node scripts/check-rls-aan.mjs --zelftest  (geen database nodig)
// Exitcode 0 als elke tabel RLS heeft, 1 zodra er een zonder staat, 3 zonder databasegegevens
// (scripts/poort-overslaan.mjs: niet gedraaid is niet geslaagd).
//
// ── WAAROM DIT BESTAAT ──────────────────────────────────────────────────────
//
// Supabase geeft anon en authenticated op elke nieuwe tabel in public alle rechten, en PostgREST
// publiceert elke tabel als endpoint. RLS is dus het ENIGE dat een tabel afschermt: een tabel
// zonder RLS is met de publieke sleutel uit de browser te lezen, te wijzigen en te legen.
//
// Precies dat stond op agency_analysis_output (migratie 098 zette RLS bewust "nog niet" aan,
// punt A1 van het Supabase-onderzoek van 5 december 2026; hersteld in migratie 114). Geen poort
// zag het: check-rls-scheiding toetst met echte logins een paar gekozen tabellen, en een tabel
// die niemand op die lijst zet, valt erbuiten. Deze poort vraagt het omgekeerde: niet "houdt de
// scheiding op deze tabellen", maar "is er een tabel waar helemaal geen scheiding op staat".
//
// Alleen lezen (pg_class), dus ook met een sleutel die alleen leesrecht heeft, en in een seconde.
//
// ── WAT HIJ NIET ZIET ───────────────────────────────────────────────────────
//
// RLS aan met een policy die alles toestaat (`using (true)`), of een policy op de verkeerde
// kolom: daarvoor is check-rls-scheiding. Views hebben geen RLS van zichzelf; of ze eromheen
// lezen, meldt check-rls-scheiding ook. Andere schema's dan public publiceert PostgREST hier niet.

import { readFileSync } from "node:fs";
import { slaOver } from "./poort-overslaan.mjs";

/**
 * Tabellen die bewust zonder RLS mogen staan, met de reden. Leeg, en zo hoort hij te blijven: een
 * tabel die de browser niet mag zien, zet je dicht met RLS zonder policy, niet met een uitzondering
 * hier. Voeg je er toch een toe, zet de reden erbij (AGENTS.md: een uitzondering zonder reden is
 * over drie maanden niet van een vergissing te onderscheiden).
 */
const UITZONDERINGEN = {
  // "tabelnaam": "reden",
};

/**
 * De beslisregel, los van de database zodat de zelftest hem kan voeren.
 * rijen: [{ tabel, rls, anon, authenticated }] voor elke tabel in public.
 */
export function beoordeel(rijen, uitzonderingen = UITZONDERINGEN) {
  const zonder = rijen.filter((r) => !r.rls && !(r.tabel in uitzonderingen));
  const verlopen = Object.keys(uitzonderingen).filter((t) => !rijen.some((r) => r.tabel === t && !r.rls));
  return { zonder, verlopen };
}

function zelftest() {
  let fout = 0;
  const check = (label, waar) => {
    console.log(`  ${waar ? "OK  " : "FOUT"}  ${label}`);
    if (!waar) fout += 1;
  };
  const gezond = [{ tabel: "accounts", rls: true, anon: "", authenticated: "SELECT" }];
  const lek = [...gezond, { tabel: "agency_analysis_output", rls: false, anon: "SELECT,INSERT", authenticated: "SELECT" }];

  check("alle tabellen met RLS: goedgekeurd", beoordeel(gezond, {}).zonder.length === 0);
  check("een tabel zonder RLS: afgekeurd", beoordeel(lek, {}).zonder.map((r) => r.tabel).join() === "agency_analysis_output");
  check("zonder RLS en zonder rechten voor anon: toch afgekeurd (een GRANT later en hij is open)",
    beoordeel([{ tabel: "x", rls: false, anon: "", authenticated: "" }], {}).zonder.length === 1);
  check("uitzondering met reden: goedgekeurd", beoordeel(lek, { agency_analysis_output: "proef" }).zonder.length === 0);
  check("uitzondering op een tabel die inmiddels RLS heeft: gemeld als verlopen",
    beoordeel(gezond, { accounts: "proef" }).verlopen.join() === "accounts");
  if (fout) {
    console.log(`\nrls-aan zelftest: ${fout} fout(en). De detector keurt niet wat hij belooft.`);
    process.exit(1);
  }
  console.log("\nrls-aan zelftest: OK");
}

if (process.argv.includes("--zelftest")) {
  zelftest();
  process.exit(0);
}

// Zonder databasegegevens overslaan, zoals check-rpc-rechten: in CI en bij frontendwerk zijn er
// geen sleutels, en de RLS staat in de DATABASE, niet in de code.
{
  let env = "";
  try { env = readFileSync(".env.local", "utf8"); } catch { /* dan de omgeving zelf */ }
  const uitEnv = (k) => (env.match(new RegExp(`^${k}=(.+)$`, "m")) || [])[1]?.trim();
  const url = process.env.SUPABASE_URL ?? process.env.NEXT_PUBLIC_SUPABASE_URL ?? uitEnv("NEXT_PUBLIC_SUPABASE_URL");
  const token = process.env.SUPABASE_ACCESS_TOKEN ?? uitEnv("SUPABASE_ACCESS_TOKEN");
  if (!url || !token) slaOver("rls-aan", "geen SUPABASE_ACCESS_TOKEN of project-URL");
}

const { sql } = await import("./supabase-sql.mjs");

// Gewone en gepartitioneerde tabellen (relkind r en p), ook partities: PostgREST publiceert een
// partitie als eigen endpoint, en de policies van de ouder gelden daar niet.
// De rechten per rol staan erbij voor de melding: ze maken duidelijk wat er nu open staat.
const rechten = (rol) => `
  coalesce((select string_agg(p, ',') from unnest(array['SELECT','INSERT','UPDATE','DELETE','TRUNCATE']) p
            where has_table_privilege('${rol}', c.oid, p)), '')`;
const rijen = await sql(`
  select c.relname as tabel, c.relrowsecurity as rls,
         ${rechten("anon")} as anon, ${rechten("authenticated")} as authenticated
  from pg_class c join pg_namespace n on n.oid = c.relnamespace
  where n.nspname = 'public' and c.relkind in ('r', 'p')
  order by c.relname`);

if (!Array.isArray(rijen) || rijen.length === 0) {
  // Geen enkele tabel gezien is geen "alles in orde": dan keek de query naar het verkeerde.
  console.log("rls-aan: de query gaf geen tabellen terug; niets getoetst.");
  process.exit(1);
}

const { zonder, verlopen } = beoordeel(rijen);
console.log(`${rijen.length} tabellen in public, ${rijen.filter((r) => r.rls).length} met RLS.`);
for (const t of verlopen) {
  console.log(`  LET OP  uitzondering "${t}" is niet meer nodig (RLS staat aan of de tabel bestaat niet); haal hem weg.`);
}

if (zonder.length === 0) {
  console.log("  OK  elke tabel in public heeft RLS.");
  process.exit(0);
}

for (const r of zonder) {
  console.log(`  FOUT  ${r.tabel}: RLS uit   anon: ${r.anon || "geen rechten"}   authenticated: ${r.authenticated || "geen rechten"}`);
}
console.log(`\n${zonder.length} tabel(len) zonder RLS. Zet RLS aan (zonder policy is hij dan dicht voor anon en`);
console.log("authenticated; de service-role leest en schrijft gewoon door). Voorbeeld: scripts/migrations/114_agency_analysis_output_rls.sql.");
process.exit(1);
