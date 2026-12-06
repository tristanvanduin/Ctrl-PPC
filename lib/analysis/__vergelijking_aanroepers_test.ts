// Elke aanroeper van computeComparisonFacts geeft campagnetypes en het accounttype mee, en leest
// de sectorbenchmarks via dezelfde functie als de benchmarktabel.
// Draaien: tsx --tsconfig ./tsconfig.json lib/analysis/__vergelijking_aanroepers_test.ts
//
// ── WAAROM DEZE TEST BESTAAT ────────────────────────────────────────────────
//
// comparison-facts.ts kende de Search- en Shopping-benchmarks al, maar geen enkele aanroeper gaf
// campaignTypeData mee: in elke prompt stonden ze als "niet beoordeeld", zonder dat een test
// faalde. En drie aanroepers kozen hun sector met een eigen terugval, anders dan de tabel in
// dezelfde prompt (expert-layers.ts). Een nieuwe aanroep die een van beide vergeet, zit hier vast.

import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";

let passed = 0, failed = 0;
function check(name: string, cond: boolean, detail = "") {
  if (cond) { passed++; console.log("  PASS  " + name); }
  else { failed++; console.log("  FAIL  " + name + "  " + detail); }
}

function bestanden(dir: string): string[] {
  const uit: string[] = [];
  for (const e of readdirSync(dir)) {
    const p = join(dir, e);
    if (e === "node_modules" || e.startsWith(".")) continue;
    if (statSync(p).isDirectory()) uit.push(...bestanden(p));
    else if (/\.tsx?$/.test(e) && !/(__.*_test|\.test)\.ts$/.test(e)) uit.push(p);
  }
  return uit;
}

/** De argumenttekst van elke aanroep `naam({ ... })`, op haakjes geteld. */
function aanroepen(bron: string, naam: string): string[] {
  const uit: string[] = [];
  let i = bron.indexOf(`${naam}({`);
  while (i >= 0) {
    let diepte = 0, j = i + naam.length;
    for (; j < bron.length; j++) {
      if (bron[j] === "(") diepte++;
      else if (bron[j] === ")" && --diepte === 0) break;
    }
    uit.push(bron.slice(i, j + 1));
    i = bron.indexOf(`${naam}({`, j);
  }
  return uit;
}

const code = [...bestanden("app"), ...bestanden("lib")].map((p) => ({ pad: p, bron: readFileSync(p, "utf8") }));

console.log("1. computeComparisonFacts: campaignTypeData en accountType bij elke aanroep");
{
  const gevonden = code.flatMap(({ pad, bron }) => aanroepen(bron, "computeComparisonFacts").map((a) => ({ pad, a })));
  const paden = new Set(gevonden.map((g) => g.pad));
  // De drie die nu bestaan (de biweekly via biweekly-google-vergelijking.ts); verdwijnt er een, dan is deze lijst bij te werken, niet stil te negeren.
  for (const verwacht of ["app/api/analysis/monthly/route.ts", "lib/analysis/biweekly-google-vergelijking.ts", "lib/analysis/monthly-prepared-context.ts"]) {
    check(`${verwacht} roept computeComparisonFacts aan`, paden.has(verwacht), [...paden].join(", "));
  }
  for (const { pad, a } of gevonden) {
    check(`${pad}: campaignTypeData uit campagneTypeRijen`, /campaignTypeData:\s*campagneTypeRijen\(/.test(a), a.slice(0, 300));
    check(`${pad}: accountType`, /\n\s*accountType(:|,)/.test(a), a.slice(0, 300));
  }
}

console.log("2. Campagnetypes uit de maandrijen EN de metadata");
{
  for (const { pad, bron } of code) {
    for (const m of bron.matchAll(/campagneTypeRijen\(([^\n]*)\)/g)) {
      if (pad.endsWith("comparison-facts.ts")) continue;
      // Alleen de maandrijen gaf bij echte klanten niets (daar is campaign_type op de maandrij
      // altijd leeg); alleen de metadata gaf bij de demo niets.
      check(`${pad}: geeft ook de metadata mee`, /,[^,]*[mM]eta/.test(m[1]), m[0]);
    }
  }
  // Of de query de juiste kolommen en het venster levert, toetst __biweekly_vergelijking_test.ts op
  // een nep-Supabase; hier alleen dat de route die query's ook gebruikt.
  const biweekly = readFileSync("app/api/analysis/biweekly/route.ts", "utf8");
  check("biweekly haalt de campagnemaanden en -typen via de geteste functies",
    /haalGoogleCampagneMaanden\(supabase, clientId, periodStart\)/.test(biweekly) && /haalGoogleCampagneTypen\(supabase, clientId\)/.test(biweekly));
  check("biweekly bouwt het feitenblok met beide resultaten",
    /bouwBiweeklyVergelijking\(\{[\s\S]{0,200}campagneMaanden: campaignResult\.data[\s\S]{0,120}campagneMetadata: campaignMetaResult\.data/.test(biweekly));
}

console.log("3. benchmark_sectors wordt alleen op één plek gelezen");
{
  const lezers = code.filter(({ bron }) => /from\("benchmark_sectors"\)/.test(bron)).map((c) => c.pad);
  check("alleen expert-layers.ts (haalSectorBenchmarkRijen)", lezers.length === 1 && lezers[0] === "lib/analysis/expert-layers.ts", lezers.join(", "));
  const eigenTerugval = code.filter(({ bron }) => /startsWith\("ecommerce"\)\s*\?\s*"ecommerce_mid_ticket"/.test(bron)).map((c) => c.pad);
  check("geen eigen sectorterugval meer in de routes", eigenTerugval.length === 0, eigenTerugval.join(", "));
}

console.log(`\n${passed} geslaagd, ${failed} gefaald`);
if (failed > 0) process.exit(1);
