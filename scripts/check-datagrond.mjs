// Elke databasequery in de code tegen het echte schema leggen.
//
// Waarom dit bestaat: een Supabase-query met een verkeerde tabel- of kolomnaam is geen
// compilefout en geen testfout — hij is een runtime-404 of, erger, een stil lege uitkomst
// die als "geen data" gelezen wordt. De deep-dive-analyses zijn precies zo gebouwd: los,
// zonder live run, dus een kolom die nooit bestaan heeft valt pas op als een klant ernaar
// kijkt. Dit script leest alle `.from("...")`-ketens uit de bron en controleert elke
// selectie-, filter- en sorteerkolom tegen scripts/schema-snapshot.json — een vastgelegde
// foto van information_schema van de echte database.
//
// De snapshot verversen (vereist SUPABASE_ACCESS_TOKEN):
//   node scripts/check-datagrond.mjs --vernieuw
// Controleren (offline, seconden):
//   node scripts/check-datagrond.mjs
//
// Wat hij bewust NIET doet: query's waarvan de tabelnaam pas at runtime bekend is (een
// variabele, een template literal) hard afkeuren. Die staan in het rapport als
// "onherleidbaar" zodat ze zichtbaar blijven, maar ze laten de check niet falen — anders
// went iedereen aan een rode uitkomst en is de check dood.

import { readFileSync, writeFileSync, readdirSync, statSync, existsSync } from "node:fs";
import { join, relative } from "node:path";

const WORTEL = new URL("..", import.meta.url).pathname.replace(/\/$/, "");
const SNAPSHOT_PAD = join(WORTEL, "scripts", "schema-snapshot.json");

// ── Snapshot verversen ─────────────────────────────────────────────────────

if (process.argv.includes("--vernieuw")) {
  const { sql } = await import("./supabase-sql.mjs");
  const rows = await sql(`
    select table_name, json_agg(column_name order by ordinal_position) as kolommen
    from information_schema.columns
    where table_schema='public'
    group by table_name
  `);
  const snap = {};
  for (const r of rows.sort((a, b) => a.table_name.localeCompare(b.table_name))) {
    snap[r.table_name] = r.kolommen;
  }
  // Een waarde per regel: dan is een nieuwe tabel of kolom in de diff een paar regels, geen
  // herschreven bestand van 2.500 regels.
  writeFileSync(SNAPSHOT_PAD, JSON.stringify(snap, null, 1).replace(/^ +/gm, ""));
  console.log(`Snapshot ververst: ${Object.keys(snap).length} tabellen/views.`);
  process.exit(0);
}

const SCHEMA = JSON.parse(readFileSync(SNAPSHOT_PAD, "utf8"));

// ── Klaargezette tabellen ──────────────────────────────────────────────────
//
// Een tabel waarvan de migratie klaarstaat maar nog niet gedraaid is (dat wacht op de eigenaar),
// en waarvan de code het ontbreken BEWUST opvangt. Die telt niet als fout, maar wordt wel elke
// keer gemeld, zodat hij niet uit beeld raakt. Een naam hier zonder het migratiebestand telt
// gewoon als fout. Staat de tabel eenmaal in de snapshot (na --vernieuw), dan doet de regel niets
// meer en hoort hij weg. Een tabel hoort hier ALLEEN als de code getest is zonder de tabel.
const KLAARGEZET = {
  // meta_period_reach (migratie 110) stond hier tot hij op 13 november 2026 gedraaid werd, de zes
  // tabellen van migratie 111 (Google per dag) tot 14 november 2026, ads_conversion_actions,
  // ads_conversion_action_monthly (127) en klantfeiten (129) tot 9 december 2026, en de vijf tabellen van
  // migratie 135 (ads_account_instellingen, ads_keyword_inventaris, ads_user_lists, ads_shopping_products,
  // ads_pmax_search_terms_monthly) en voorwaarden_aanvaardingen (138) tot 10 december 2026, en de tabellen van 137 (kanaal_accountcatalogus, kanaal_koppelingen) en 139 (bureau_uitnodigingen, bureau_aansluitverzoeken) tot 11 december 2026. Migratie 134 (gedraaid 10 december 2026) voegde alleen kolommen toe.
  meta_app_gebruikers: {
    migratie: "scripts/migrations/112_meta_app_gebruikers.sql",
    reden: "Zonder tabel bewaart de Meta-callback de koppeling met een waarschuwing en antwoordt de verwijderroute 503; getest in lib/meta/__gegevensverwijdering_test.ts.",
  },
  ads_auto_apply_abonnementen: {
    migratie: "scripts/migrations/141_auto_apply_abonnementen.sql",
    reden: "Zonder tabel vraagt de sync Google niets (lib/sync/pakket1.ts, bestaandeTabellen) en zeggen de Second Opinion (#41) en de maandanalyse 'niet beoordeeld'; getest in lib/analysis/__auto_apply_test.ts.",
  },
  ads_negative_list_links: {
    migratie: "scripts/migrations/143_uitsluitingen_compact.sql",
    reden: "Zonder tabel schrijft de sync de uitsluitingen uitgevouwen in ads_negative_keywords zoals vroeger (lib/sync/uitsluitingen-opslag.ts, opslagVorm); getest in lib/sync/__uitsluitingen_opslag_test.ts.",
  },
  ads_negative_keywords_opslag: {
    migratie: "scripts/migrations/143_uitsluitingen_compact.sql",
    reden: "Alleen geschreven als ads_negative_list_links bestaat (zelfde migratie); anders de oude tabel. Getest in lib/sync/__uitsluitingen_opslag_test.ts.",
  },
  analyse_wachtrij: {
    migratie: "scripts/migrations/145_analyse_wachtrij.sql",
    reden: "Zonder tabel (of zonder ANALYSE_WACHTRIJ) draait trigger-sops het oude pad met limit 1 en antwoordt de werker 204 (lib/scheduler/wachtrij-db.ts, beschikbaarheid); getest in lib/scheduler/__wachtrij_db_test.ts en scripts/proef-145.",
  },
  analyse_capaciteit: {
    migratie: "scripts/migrations/145_analyse_wachtrij.sql",
    reden: "Zelfde migratie als analyse_wachtrij; zonder tabel geeft Beheer (analyse-wachtrij) 'niet beschikbaar' en claimt niemand. Getest in lib/scheduler/__wachtrij_db_test.ts.",
  },
  meta_verwijderbevestigingen: {
    migratie: "scripts/migrations/112_meta_app_gebruikers.sql",
    reden: "Zonder tabel geeft de verwijderroute geen bevestigingscode (503) en de statuspagina geen 'afgerond'; getest in lib/meta/__gegevensverwijdering_test.ts.",
  },
};

const klaargezet = [];

// ── Bronbestanden verzamelen ───────────────────────────────────────────────

function loop(dir, uit = []) {
  for (const naam of readdirSync(dir)) {
    if (naam === "node_modules" || naam === ".next" || naam.startsWith(".")) continue;
    const pad = join(dir, naam);
    const st = statSync(pad);
    if (st.isDirectory()) loop(pad, uit);
    else if (/\.(ts|tsx|mjs)$/.test(naam) && !/__.*_test\.|\.test\./.test(naam)) uit.push(pad);
  }
  return uit;
}

const bestanden = [...loop(join(WORTEL, "app")), ...loop(join(WORTEL, "lib"))];

// ── De ketens lezen ────────────────────────────────────────────────────────
//
// Een keten begint bij .from("tabel") en loopt door tot het einde van het statement. We
// pakken een ruime snede en lezen daaruit de kolomdragende aanroepen. Dat is bewust een
// tekstuele lezing, geen AST: de query-bouwstijl in deze codebase is kettingvormig genoeg
// dat dit klopt, en de uitzonderingen komen in "onherleidbaar" terecht.

const KOLOM_METHODEN = /\.(eq|neq|gt|gte|lt|lte|like|ilike|is|in|contains|containedBy|overlaps|textSearch|order|not)\(\s*["']([^"']+)["']/g;

function topniveauDelen(s) {
  // Splitst een selectstring op komma's, maar niet binnen haakjes: "a, rel(b, c), d".
  const delen = [];
  let diepte = 0, huidig = "";
  for (const ch of s) {
    if (ch === "(") diepte += 1;
    if (ch === ")") diepte -= 1;
    if (ch === "," && diepte === 0) { delen.push(huidig); huidig = ""; }
    else huidig += ch;
  }
  if (huidig.trim()) delen.push(huidig);
  return delen.map((d) => d.trim()).filter(Boolean);
}

function controleerSelect(tabel, selectie, meld) {
  for (const deelRuw of topniveauDelen(selectie)) {
    let deel = deelRuw.replace(/\s+/g, "");
    if (deel === "*" || deel === "") continue;
    // alias:kolom of alias:relatie(...) — de alias is vrij, het deel erna telt.
    const dubbelepunt = deel.indexOf(":");
    if (dubbelepunt > 0 && !deel.slice(0, dubbelepunt).includes("(")) deel = deel.slice(dubbelepunt + 1);
    const haakje = deel.indexOf("(");
    if (haakje > 0) {
      // relatie(kolommen) — ook met !inner of !fk_naam er tussenin.
      const relatie = deel.slice(0, haakje).split("!")[0];
      const binnen = deel.slice(haakje + 1, deel.lastIndexOf(")"));
      if (!SCHEMA[relatie]) meld(`relatie "${relatie}" bestaat niet (in select op ${tabel})`);
      else controleerSelect(relatie, binnen, meld);
      continue;
    }
    const kolom = deel.split("::")[0].split("->")[0]; // cast en json-pad afknippen
    if (!/^[a-z_][a-z0-9_]*$/i.test(kolom)) continue; // expressies laten we voor het oog
    if (!SCHEMA[tabel].includes(kolom)) meld(`kolom "${kolom}" bestaat niet in ${tabel}`);
  }
}

const fouten = [];   // { bestand, regel, melding }
const onherleidbaar = []; // { bestand, regel, reden }

for (const pad of bestanden) {
  const bron = readFileSync(pad, "utf8");
  const rel = relative(WORTEL, pad);
  const vanRe = /\.from\(([^)]*)\)/g;
  let m;
  while ((m = vanRe.exec(bron)) !== null) {
    const regel = bron.slice(0, m.index).split("\n").length;
    const arg = m[1].trim();
    // Array.from, Buffer.from en soortgenoten zijn geen query's.
    const ervoor = bron.slice(Math.max(0, m.index - 24), m.index);
    if (/(Array|Buffer|Uint8Array|Int8Array|Int32Array|Float64Array)$/.test(ervoor)) continue;
    const str = /^["'`]([^"'`$]+)["'`]$/.exec(arg);
    if (!str) {
      // .from(variabele) of template met interpolatie: niet te herleiden zonder runtime.
      if (arg) onherleidbaar.push({ bestand: rel, regel, reden: `.from(${arg.slice(0, 40)})` });
      continue;
    }
    const tabel = str[1];
    // Storage-buckets en andere niet-tabel-froms overslaan: die staan niet in het schema
    // en horen er ook niet in.
    if (bron.slice(Math.max(0, m.index - 60), m.index).includes(".storage")) continue;
    if (!SCHEMA[tabel]) {
      if (KLAARGEZET[tabel] && existsSync(join(WORTEL, KLAARGEZET[tabel].migratie))) {
        klaargezet.push({ bestand: rel, regel, tabel });
        continue;
      }
      fouten.push({ bestand: rel, regel, melding: `tabel "${tabel}" bestaat niet` });
      continue;
    }
    // De keten: vanaf hier tot het einde van het statement — of tot de vólgende .from(),
    // want in een Promise.all staan meerdere query's in één statement en anders worden de
    // kolommen van query twee aan de tabel van query één toegeschreven.
    const snede = bron.slice(m.index, m.index + 2400);
    const grenzen = [snede.search(/;\n|\n\n/), snede.indexOf(".from(", 6)].filter((i) => i > 0);
    const keten = grenzen.length ? snede.slice(0, Math.min(...grenzen) + 1) : snede;

    const selectRe = /\.select\(\s*(["'`])([\s\S]*?)\1/g;
    let s;
    while ((s = selectRe.exec(keten)) !== null) {
      if (s[2].includes("${")) { onherleidbaar.push({ bestand: rel, regel, reden: `select met interpolatie op ${tabel}` }); continue; }
      controleerSelect(tabel, s[2], (melding) => fouten.push({ bestand: rel, regel, melding }));
    }
    let k;
    KOLOM_METHODEN.lastIndex = 0;
    while ((k = KOLOM_METHODEN.exec(keten)) !== null) {
      const kolom = k[2].split(".")[0].split("->")[0];
      // .order("kolom", ...) op een relatie ("rel.kolom") slaan we over: de relatie is
      // hierboven al gecontroleerd en de kolom hoort bij die relatie.
      if (k[2].includes(".")) continue;
      if (!/^[a-z_][a-z0-9_]*$/i.test(kolom)) continue;
      if (!SCHEMA[tabel].includes(kolom)) {
        fouten.push({ bestand: rel, regel, melding: `${k[1]}("${kolom}") — kolom bestaat niet in ${tabel}` });
      }
    }
  }
}

// ── Rapport ────────────────────────────────────────────────────────────────

if (klaargezet.length) {
  const tabellen = [...new Set(klaargezet.map((k) => k.tabel))];
  console.log(`\nKLAARGEZET, nog niet in de database (${klaargezet.length} plek(ken), geen fout):`);
  for (const t of tabellen) {
    console.log(`  ${t}: wacht op ${KLAARGEZET[t].migratie}. ${KLAARGEZET[t].reden}`);
    for (const k of klaargezet.filter((x) => x.tabel === t)) console.log(`    ${k.bestand}:${k.regel}`);
  }
}
if (fouten.length) {
  console.error(`\n${fouten.length} kolom/tabel-fouten:\n`);
  for (const f of fouten) console.error(`  ${f.bestand}:${f.regel}  ${f.melding}`);
}
if (process.argv.includes("--alles") && onherleidbaar.length) {
  console.log(`\n${onherleidbaar.length} onherleidbaar (ter info, geen fout):`);
  for (const o of onherleidbaar) console.log(`  ${o.bestand}:${o.regel}  ${o.reden}`);
}
console.log(`\n${bestanden.length} bestanden gelezen; ${fouten.length} fouten, ${onherleidbaar.length} onherleidbare froms.`);
if (fouten.length) process.exit(1);
