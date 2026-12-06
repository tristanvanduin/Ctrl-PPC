// Elke upsert met onConflict in de code tegen de unieke sleutels van de live database. ALLEEN LEZEN.
//
// Gebruik:
//   node scripts/check-upsert-sleutels.mjs              de poort (database nodig)
//   node scripts/check-upsert-sleutels.mjs --inventaris alleen de doelen uit de code, geen database
//
// Exitcode 0 als elk doel een passende unieke sleutel heeft; 1 bij een ontbrekende of onbruikbare
// sleutel, bij een upsert die de inventaris niet kan plaatsen, of bij een verweesde regel in
// DYNAMISCHE_PLEKKEN; 3 (overgeslagen, scripts/poort-overslaan.mjs) zonder databasegegevens.
//
// Waarom: zie de kop van lib/data-access/upsert-sleutels.ts. Kort: vijftien upsertdoelen hadden
// live geen sleutel (supabase-onderzoek B1, hersteld met migratie 116), en de enige die al draaide
// faalde stil. Een sleutel staat in de database en niet in de code, dus alleen een poort die beide
// naast elkaar legt, ziet het.

import { readFileSync, readdirSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { sql } from "./supabase-sql.mjs";
import { slaOver } from "./poort-overslaan.mjs";
// Rechtstreeks de .ts: node haalt de typen eraf. Het bestand is zuiver en zonder imports.
import { inventaris, beoordeelDoel } from "../lib/data-access/upsert-sleutels.ts";

const WORTEL = new URL("..", import.meta.url).pathname.replace(/\/$/, "");

function loop(dir, uit = []) {
  let namen;
  try { namen = readdirSync(dir); } catch { return uit; }
  for (const naam of namen) {
    if (naam === "node_modules" || naam === ".next" || naam.startsWith(".")) continue;
    const pad = join(dir, naam);
    if (statSync(pad).isDirectory()) loop(pad, uit);
    else if (/\.(ts|tsx|mjs)$/.test(naam) && !naam.endsWith(".d.ts") && !naam.startsWith("__") && !naam.includes(".test.")) uit.push(pad);
  }
  return uit;
}

const bron = new Map(
  ["app", "lib", "scripts", "components"].flatMap((d) => loop(join(WORTEL, d)))
    .map((pad) => [relative(WORTEL, pad), readFileSync(pad, "utf8")])
);
const inv = inventaris(bron);

const codeFouten = [
  ...inv.onverklaard.map((v) =>
    `${v.bestand}:${v.regel}: upsert op ${v.tabelExpr} met onConflict ${v.kolommenExpr} is niet uit de bron te herleiden. ` +
    "Zet hem in DYNAMISCHE_PLEKKEN (lib/data-access/upsert-sleutels.ts), met de doelen en de reden."),
  ...inv.verweesd.map((p) =>
    `DYNAMISCHE_PLEKKEN noemt ${p.bestand} (${p.tabelExpr} / ${p.kolommenExpr}), maar die upsert bestaat niet meer. Haal de regel weg.`),
];

if (process.argv.includes("--inventaris")) {
  for (const d of inv.doelen) console.log(`${d.tabel.padEnd(40)} (${d.kolommen})  ${d.plekken.join(", ")}`);
  console.log(`\n${inv.doelen.length} doelen uit ${inv.vondsten.length} upserts.`);
  for (const f of codeFouten) console.error(`FOUT ${f}`);
  process.exit(codeFouten.length > 0 ? 1 : 0);
}

{
  const url = process.env.SUPABASE_URL ?? process.env.NEXT_PUBLIC_SUPABASE_URL;
  if (!url || !process.env.SUPABASE_ACCESS_TOKEN) slaOver("upsert-sleutels", "geen SUPABASE_ACCESS_TOKEN of project-URL");
}

const tabelnamen = [...new Set(inv.doelen.map((d) => d.tabel))];
const lijst = tabelnamen.map((t) => `'${t.replace(/'/g, "''")}'`).join(",");

// Twee selects en niets anders. Een expressie-index heeft een 0 in indkey; die telt als
// "heeftExpressie" en kan nooit de arbiter van een kolomlijst zijn.
const [indexRijen, tabelRijen] = await Promise.all([
  sql(`
    select c.relname as tabel, i.relname as naam,
           coalesce((select array_agg(a.attname order by k.ord)
                     from unnest(ix.indkey) with ordinality k(attnum, ord)
                     join pg_attribute a on a.attrelid = c.oid and a.attnum = k.attnum), '{}') as kolommen,
           (ix.indexprs is not null) as heeft_expressie,
           pg_get_expr(ix.indpred, ix.indrelid) as predicaat,
           ix.indimmediate as direct,
           ix.indnullsnotdistinct as nulls_not_distinct
    from pg_index ix
    join pg_class c on c.oid = ix.indrelid
    join pg_class i on i.oid = ix.indexrelid
    join pg_namespace n on n.oid = c.relnamespace
    where n.nspname = 'public' and ix.indisunique and c.relname in (${lijst})
  `),
  sql(`
    select c.relname as tabel, c.relkind as soort,
           coalesce((select array_agg(a.attname) from pg_attribute a
                     where a.attrelid = c.oid and a.attnum > 0 and not a.attisdropped and not a.attnotnull), '{}') as nullbaar
    from pg_class c join pg_namespace n on n.oid = c.relnamespace
    where n.nspname = 'public' and c.relname in (${lijst})
  `),
]);

const pgArray = (w) => Array.isArray(w) ? w : String(w ?? "").replace(/^\{|\}$/g, "").split(",").filter(Boolean);
const indexen = indexRijen.map((r) => ({
  tabel: r.tabel, naam: r.naam, kolommen: pgArray(r.kolommen),
  heeftExpressie: r.heeft_expressie, predicaat: r.predicaat ?? null, direct: r.direct, nullsNotDistinct: r.nulls_not_distinct,
}));
const tabellen = new Map(tabelRijen.map((r) => [r.tabel, { soort: r.soort, nullbaar: new Set(pgArray(r.nullbaar)) }]));

let ok = 0;
const fouten = [];
const klaargezet = [];
for (const d of inv.doelen) {
  const o = beoordeelDoel(d, indexen, tabellen);
  if (o.soort === "ok") ok++;
  else if (o.soort === "klaargezet") klaargezet.push(`${d.tabel} (${d.kolommen}): tabel bestaat nog niet, ${o.reden}`);
  else fouten.push(`${d.tabel} (${d.kolommen}): ${o.reden}\n    gebruikt in ${d.plekken.join(", ")}`);
}

for (const k of klaargezet) console.log(`KLAARGEZET ${k}`);
for (const f of [...codeFouten, ...fouten]) console.error(`FOUT ${f}`);
console.log(`\nupsert-sleutels: ${inv.doelen.length} doelen uit ${inv.vondsten.length} upserts; ${ok} met passende sleutel, ` +
  `${fouten.length} zonder, ${klaargezet.length} klaargezet, ${codeFouten.length} fout(en) in de inventaris.`);
if (fouten.some((f) => f.includes("42P10"))) {
  console.error("Ontbrekende sleutels: zie scripts/migrations/116_unieke_sleutels_en_indexen.sql voor het patroon (eerst dubbelen weg, dan de index).");
}
process.exit(fouten.length > 0 || codeFouten.length > 0 ? 1 : 0);
