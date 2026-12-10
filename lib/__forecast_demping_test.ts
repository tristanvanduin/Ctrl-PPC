// Test: de demping van een jaar-op-jaar-sprong (dampenYoYSwing in lib/forecast.ts) slaat een stukje-jaar over.
// Draaien: tsx lib/__forecast_demping_test.ts
//
// Waarom (review 444566d, punt 6). Met de historie uit de database (24 maanden plus de lopende maand) is het oudste
// historische jaar vaak alleen december. Het totaal van dat "jaar" is één maand; de sprong naar het volgende volle jaar
// is dan ~12x, boven de grens van 5, en de demping schaalde het volle jaar met ~0,71. Zo'n jaar heeft in
// computeMonthlyExpected geen gewicht (minder dan 4 maanden met data); de demping gebruikt nu dezelfde grens.

import { dampenYoYSwing } from "./forecast";
import type { MonthlyRecord } from "./types";

let passed = 0;
let failed = 0;
function check(naam: string, ok: boolean, detail = "") {
  if (ok) { passed++; console.log(`  ok  ${naam}`); } else { failed++; console.log(`  FOUT ${naam} ${detail}`); }
}

const maand = (month: number, conversions: number): MonthlyRecord => ({ month, conversions, revenue: conversions * 50, adSpend: conversions * 20, weeks: [] });
/** Een jaar met data in de gegeven maanden (1-12), elk `per` conversies; de rest 0. */
const jaar = (maanden: number[], per: number): MonthlyRecord[] =>
  Array.from({ length: 12 }, (_, i) => maand(i + 1, maanden.includes(i + 1) ? per : 0));

const vol = jaar([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12], 100);

{
  const alleenDecember = jaar([12], 100);
  const uit = dampenYoYSwing(alleenDecember, vol, "conversions");
  check("oudste jaar alleen december: het volle jaar blijft ongewijzigd", uit.every((r, i) => r.conversions === vol[i].conversions), JSON.stringify(uit.map((r) => r.conversions)));
  const drie = dampenYoYSwing(jaar([10, 11, 12], 30), vol, "conversions");
  check("drie maanden: nog steeds geen basis (grens 4)", drie.every((r, i) => r.conversions === vol[i].conversions));
}
{
  // Tegenvoorbeeld: een vol ouder jaar met een echte sprong van 12x wordt wel gedempt, zoals altijd.
  const klein = jaar([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12], 8);
  const uit = dampenYoYSwing(klein, vol, "conversions");
  check("vol ouder jaar, sprong boven 5x: gedempt", uit[0].conversions < 100, String(uit[0].conversions));
  const vier = dampenYoYSwing(jaar([9, 10, 11, 12], 5), vol, "conversions");
  check("vier maanden met een sprong: gedempt (de grens is inclusief)", vier[0].conversions < 100, String(vier[0].conversions));
}

console.log(`\n${passed} geslaagd, ${failed} mislukt`);
if (failed > 0) process.exit(1);
