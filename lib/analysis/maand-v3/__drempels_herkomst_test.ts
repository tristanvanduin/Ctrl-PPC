// Test: elke drempel met een herkomst draagt een van de vier vormen (beslisbomen, 10 december 2026).
// Draaien: tsx --tsconfig ./tsconfig.json lib/analysis/maand-v3/__drempels_herkomst_test.ts
//
// Pakket 1 vult HERKOMST voor elke drempel die het toevoegt of aanraakt; pakket 3 maakt er een volledige Record van
// en breidt deze test uit tot alle drempels. "praktijk" telt niet als herkomst.

import { DREMPELS, HERKOMST } from "./drempels";

let passed = 0, failed = 0;
function check(naam: string, ok: boolean, detail = ""): void {
  if (ok) passed += 1;
  else { failed += 1; console.error(`  FAIL  ${naam}  ${detail}`); }
}

const VORM = /^(eigenaar, (vraag|verduidelijking) \d+ \(10 dec 2026\)|specialist 8[bcd]?\b|https:\/\/(support|developers)\.google\.com\/|eigen afleiding: .{20,})/;
for (const [naam, herkomst] of Object.entries(HERKOMST)) {
  check(`${naam}: herkomst in een van de vier vormen`, typeof herkomst === "string" && VORM.test(herkomst), String(herkomst));
  check(`${naam}: bestaat in DREMPELS`, naam in DREMPELS);
}
// De drempels die pakket 1 toevoegt, hebben allemaal een herkomst.
const PAKKET1 = ["latDoelOnder", "slimBiedenMinConversiesPerMaand", "accountMaxZonderDoelMin", "portfolioMaxCpaFactor", "pmaxDagbudgetMinCpaFactor", "demandGenMinConversies",
  "demandGenVensterDagen", "demandGenDagbudgetDoelFactor", "roasRichtingMinMaanden", "meetfixNaastElkaarDagen", "telAlarmMaxDeel", "telAlarmMaxKans", "telAlarmBasisMaanden",
  "telAlarmStabielBand", "waardereeksMinConversies", "onbenutBudgetMaxBenutting", "onbenutBudgetMinDagen", "ctrMinVerschil"] as const;
for (const naam of PAKKET1) check(`${naam}: heeft een herkomst`, !!HERKOMST[naam]);
// Pakket 2 (budget en structuur): de drempels die het toevoegt of aanraakt.
const PAKKET2 = ["bewijsMaxKans", "bewijsNetwerkMinAandeel", "bewijsRemarketingMinMaanden", "budgetverliesKans", "budgetverliesSignaal", "rangverliesMax",
  "opschaalMinConversies3m", "budgetKansMinConversies", "latBandMarge", "stapWachtDagenVeilig", "stapWachtDagenMin", "budgetWijzigingMin", "verliesCpaFactor"] as const;
for (const naam of PAKKET2) check(`${naam}: heeft een herkomst (pakket 2)`, !!HERKOMST[naam]);
// Eigen afleiding van de bewijslat: e^-3 < 5% (3x de referentie-CPA, vraag 5).
check("bewijslat: e^-3 onder bewijsMaxKans, e^-2,9 niet", Math.exp(-3) < DREMPELS.bewijsMaxKans && Math.exp(-2.9) >= DREMPELS.bewijsMaxKans);
// Tegenvoorbeeld: "praktijk" is geen herkomst.
check("- 'praktijk' past niet in de vorm", !VORM.test("praktijk"));
check("- 'eigen afleiding' zonder rekenregel past niet", !VORM.test("eigen afleiding: kort"));
// De lat 15/30 staat op één plek (8c).
check("lat: 15 en 30 (8c)", DREMPELS.latDoelOnder === 15 && DREMPELS.slimBiedenMinConversiesPerMaand === 30);

console.log(`\n${passed} geslaagd, ${failed} gefaald`);
if (failed > 0) process.exit(1);
