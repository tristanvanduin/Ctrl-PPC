// De T-minus Forecaster las voor de demo-klant de rijen uit lib/demo/demo-rows.ts (supabaseForClient),
// terwijl Overzicht, Campagnes en client-data de geseede database lezen: twee datasets, en de
// beurscurve rekende met andere Google-cijfers dan de rest (bevinding 11 december 2026). De route
// leest nu voor iedereen de echte database.

import { readFileSync } from "node:fs";

let failed = 0;
function assert(cond: boolean, msg: string) {
  if (!cond) { failed++; console.error("  ✗ " + msg); } else { console.log("  ✓ " + msg); }
}

const bron = readFileSync("app/api/analysis/event-pacing/route.ts", "utf8");
const code = bron.replace(/\/\/.*$/gm, "");
assert(!/supabaseForClient|demoRows|createDemoSupabase/.test(code), "geen demo-rijen in de route");
assert(/const supabase = realServerClient\(\);/.test(code), "dezelfde database als de rest van het dashboard");
assert(!/\.(insert|upsert|update|delete)\(/.test(code), "de route schrijft niets (de demo kan dus de echte database lezen)");

if (failed > 0) { console.error(`\n${failed} assertie(s) gefaald`); process.exit(1); }
console.log("\nalle bron-tests van event-pacing geslaagd");
