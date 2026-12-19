// Test: het oordeel van scripts/check-analyse-belasting.mjs (lib/scheduler/wachtrij-belasting.ts).
// Draaien: tsx lib/scheduler/__wachtrij_belasting_test.ts

import { beoordeelBelasting, exitcodeBelasting, type BelastingRun } from "./wachtrij-belasting";

let passed = 0, failed = 0;
function check(label: string, cond: boolean, detail = ""): void {
  if (cond) passed += 1;
  else { failed += 1; console.error(`  FAIL  ${label}  ${detail}`); }
}

const run = (o: Partial<BelastingRun>): BelastingRun => ({ nacht: "2027-02-01", gelijktijdig: 1, terugvallen: 0, poort: true, herstelrondes: 1, duur_s: 350, ...o });
const nacht = (hoog: Partial<BelastingRun>) => [...Array.from({ length: 6 }, () => run({ gelijktijdig: 1 })), ...Array.from({ length: 6 }, () => run({ gelijktijdig: 8, ...hoog }))];

check("gelijk onder last: groen", exitcodeBelasting(beoordeelBelasting(nacht({}))) === 0);
check("een terugval onder last: rood", exitcodeBelasting(beoordeelBelasting(nacht({ terugvallen: 1 }))) === 1);
check("poort zakt: rood", exitcodeBelasting(beoordeelBelasting([...nacht({}).slice(0, 6), ...Array.from({ length: 6 }, (_, i) => run({ gelijktijdig: 7, poort: i > 0 }))])) === 1);
check("herstelrondes +1: rood", exitcodeBelasting(beoordeelBelasting(nacht({ herstelrondes: 2 }))) === 1);
check("p95 boven 540 s: rood", exitcodeBelasting(beoordeelBelasting(nacht({ duur_s: 560 }))) === 1);
check("te weinig runs: niet gemeten (3), nooit groen", exitcodeBelasting(beoordeelBelasting([run({}), run({ gelijktijdig: 8 })])) === 3);
check("geen runs: niet gemeten", exitcodeBelasting(beoordeelBelasting([])) === 3);
check("3-5 tegelijk telt in geen emmer", beoordeelBelasting([...nacht({}), run({ gelijktijdig: 4, terugvallen: 9 })])[0].uitkomst === "groen");

console.log(`wachtrij-belasting: ${passed} geslaagd, ${failed} gefaald`);
if (failed > 0) process.exit(1);
