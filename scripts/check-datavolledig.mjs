// De volledigheid van de Google-data per klant: verwacht tegen aanwezig, en wat Google niet levert. ALLEEN LEZEN.
//
// Gebruik:
//   node scripts/check-datavolledig.mjs                  alle Google-klanten met een sync
//   node scripts/check-datavolledig.mjs --klant <id>     één klant
//   node scripts/check-datavolledig.mjs --alles          ook de datasets die volledig zijn
//   node scripts/check-datavolledig.mjs --json pad.json  alle oordelen als JSON
//
// Exitcode 0: elke klant volledig (wat er niet is, levert Google niet, is niet van toepassing, valt onder de
// bewaarregel of is ouder dan het account). 1: minstens één gat (inhalen loopt, ophalen mislukt of verdacht leeg), met de klant en de
// dataset erbij. 3: niet gemeten (geen databasegegevens of geen klant met een sync; scripts/poort-overslaan.mjs).
//
// Waarom: besluit eigenaar 11 december 2026, de hertest van de analyses komt pas "als de fix gemaakt is waardoor we
// geen excuses in de analyse kunnen hebben dat er data ontbreekt voor een volledig beeld". De regels staan in
// lib/sync/volledigheid.ts (zuiver, hier rechtstreeks geladen); de analyses lezen dezelfde regels via
// lib/sync/volledigheid-lezen.ts. Niet in scripts/gates.sh: hij leest de echte database en zegt iets over de stand van
// de sync, niet over de code. Draai hem na een nacht met de nieuwe sync, en vóór de hertest.

import { writeFileSync } from "node:fs";
import { sql } from "./supabase-sql.mjs";
import { slaOver } from "./poort-overslaan.mjs";
// Rechtstreeks de .ts: node haalt de typen eraf. Het bestand is zuiver en zonder imports.
import { VERWACHT, beoordeelVolledigheid, isGat, maandTerugVan, profielUitTypen, UITKOMST_LABEL } from "../lib/sync/volledigheid.ts";

const arg = (naam) => {
  const i = process.argv.indexOf(`--${naam}`);
  return i > 0 ? (process.argv[i + 1] && !process.argv[i + 1].startsWith("--") ? process.argv[i + 1] : true) : null;
};
const KLANT = typeof arg("klant") === "string" ? arg("klant") : null;
const ALLES = arg("alles") !== null;
const JSON_PAD = typeof arg("json") === "string" ? arg("json") : null;
if (KLANT !== null && !/^[a-z0-9_-]+$/i.test(KLANT)) {
  console.error(`--klant "${KLANT}" is geen geldig klant-id.`);
  process.exit(2);
}
{
  const url = process.env.SUPABASE_URL ?? process.env.NEXT_PUBLIC_SUPABASE_URL;
  if (!url || !process.env.SUPABASE_ACCESS_TOKEN) slaOver("datavolledig", "geen SUPABASE_ACCESS_TOKEN of project-URL");
}

const gisteren = new Date(Date.now() - 86_400_000).toISOString().slice(0, 10);
const vloer = maandTerugVan(gisteren, 24);
const klantFilter = (kolom = "client_id") => (KLANT ? `and ${kolom} = '${KLANT}'` : "");

// De klanten: elk met minstens één Google-sync (demo- en toets-klanten worden geseed en hebben er geen).
const klanten = (await sql(`select distinct client_id from sync_runs where client_id not like 'toets-%' ${klantFilter()} order by 1`)).map((r) => r.client_id);
if (klanten.length === 0) slaOver("datavolledig", KLANT ? `klant ${KLANT} heeft geen Google-sync` : "geen klant met een Google-sync");

// Per tabel de vroegste en laatste datum per klant. Een ontbrekende tabel (migratie niet gedraaid): geen rijen.
const bereik = {};
for (const v of VERWACHT.filter((x) => x.datumkolom && x.korrel !== "dag")) {
  try {
    const rijen = await sql(`select client_id, min(${v.datumkolom})::date::text as van, max(${v.datumkolom})::date::text as tot from ${v.tabel} where true ${klantFilter()} group by client_id`);
    for (const r of rijen) (bereik[r.client_id] ??= {})[v.tabel] = { van: r.van, tot: r.tot };
  } catch (e) {
    console.warn(`  (${v.tabel} niet te lezen: ${String(e.message ?? e).slice(0, 120)})`);
  }
}
const dag = {};
for (const r of await sql(`select client_id, tabel, vanaf::text as van, tot::text as tot from google_dag_stand where true ${klantFilter()}`)) {
  (dag[r.client_id] ??= {})[r.tabel] = { van: r.van, tot: r.tot };
}
const start = Object.fromEntries((await sql(`select client_id, min(month)::text as m from ads_account_monthly where cost > 0 ${klantFilter()} group by client_id`)).map((r) => [r.client_id, r.m]));
const typen = {};
for (const r of await sql(`select client_id, upper(campaign_type) as t from ads_campaign_monthly where month >= '${vloer}' and cost > 0 ${klantFilter()} group by 1, 2`)) {
  (typen[r.client_id] ??= new Set()).add(r.t);
}
// De dekkingstoets (VERWACHT.dekking): kosten per type per maand, en per tabel met een toets de kosten per maand.
const kostenPerType = {};
for (const r of await sql(`select client_id, upper(campaign_type) as t, month::text as m, sum(cost)::float as k from ads_campaign_monthly where month >= '${vloer}' and cost > 0 ${klantFilter()} group by 1, 2, 3`)) {
  ((kostenPerType[r.client_id] ??= {})[r.t] ??= {})[r.m] = Number(r.k);
}
const detailKosten = {};
for (const v of VERWACHT.filter((x) => x.dekking && x.datumkolom)) {
  try {
    for (const r of await sql(`select client_id, ${v.datumkolom}::date::text as m, sum(cost)::float as k from ${v.tabel} where ${v.datumkolom} >= '${vloer}' ${klantFilter()} group by 1, 2`)) {
      ((detailKosten[r.client_id] ??= {})[v.tabel] ??= {})[r.m] = Number(r.k);
    }
  } catch (e) {
    console.warn(`  (${v.tabel}: kosten per maand niet te lezen: ${String(e.message ?? e).slice(0, 120)})`);
  }
}
const checkout = Object.fromEntries((await sql(`select client_id, checkout_action_map from client_settings where true ${klantFilter()}`))
  .map((r) => [r.client_id, !!r.checkout_action_map && typeof r.checkout_action_map === "object" && Object.keys(r.checkout_action_map).some((k) => k !== "trechter")]));
const vs = new Set((await sql(`select distinct client_id from ads_country_monthly where country_code = 'US' and month >= '${vloer}' and cost > 0 ${klantFilter()}`)).map((r) => r.client_id));
const runs = {};
for (const r of await sql(`select client_id, status, dataset_results from (
    select client_id, status, dataset_results, row_number() over (partition by client_id order by started_at desc) as rn
    from sync_runs where status <> 'running' ${klantFilter()}) x where rn <= 20 order by client_id, rn`)) {
  (runs[r.client_id] ??= []).push(r);
}

let gaten = 0;
const uitslag = [];
for (const k of klanten) {
  const t = typen[k] ?? new Set();
  const laatsteOphaal = {};
  let historieVan = null, detailVan = null, uurschemaVan = null;
  for (const run of runs[k] ?? []) {
    for (const d of Array.isArray(run.dataset_results) ? run.dataset_results : []) {
      if (!d?.name) continue;
      if (!laatsteOphaal[d.name]) laatsteOphaal[d.name] = { success: d.success === true, error: d.error ?? null };
      if (d.name === "ads_account_monthly" && d.laag) {
        if (d.laag.historieVan && (!historieVan || d.laag.historieVan < historieVan)) historieVan = d.laag.historieVan;
        if (d.laag.detailVan && (!detailVan || d.laag.detailVan < detailVan)) detailVan = d.laag.detailVan;
        if (d.laag.uurschemaVan && (!uurschemaVan || d.laag.uurschemaVan < uurschemaVan)) uurschemaVan = d.laag.uurschemaVan;
      }
    }
  }
  const oordelen = beoordeelVolledigheid({
    eind: gisteren, accountStart: start[k] ?? null, aanwezig: bereik[k] ?? {}, dagStand: dag[k] ?? {},
    profiel: profielUitTypen(t, { checkout: !!checkout[k], regio: vs.has(k) }),
    laatsteOphaal, historieVan, detailVan, uurschemaVan,
    kostenPerType: kostenPerType[k] ?? {}, detailKosten: Object.fromEntries(VERWACHT.filter((x) => x.dekking).map((x) => [x.tabel, detailKosten[k]?.[x.tabel] ?? {}])),
  });
  const gat = oordelen.filter(isGat);
  gaten += gat.length;
  uitslag.push({ klant: k, oordelen });
  console.log(`\n${k}: ${gat.length === 0 ? "VOLLEDIG" : `${gat.length} GAT(EN)`}`);
  for (const o of oordelen) {
    if (!ALLES && o.uitkomst === "volledig") continue;
    console.log(`  [${UITKOMST_LABEL[o.uitkomst]}] ${o.zin}`);
  }
}

if (JSON_PAD) writeFileSync(JSON_PAD, JSON.stringify({ gisteren, uitslag }, null, 2));
console.log(`\n${klanten.length} klant(en), ${gaten === 0 ? "geen gaten: VOLLEDIG" : `${gaten} gat(en): NIET VOLLEDIG`} (alleen gelezen, niets geschreven)`);
process.exit(gaten === 0 ? 0 : 1);
