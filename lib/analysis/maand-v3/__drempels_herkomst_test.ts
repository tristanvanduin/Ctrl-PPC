// Test: elke drempel met een herkomst draagt een van de vier vormen (beslisbomen, 10 december 2026).
// Draaien: tsx --tsconfig ./tsconfig.json lib/analysis/maand-v3/__drempels_herkomst_test.ts
//
// Pakket 3: HERKOMST is een volledige Record (tsc dwingt het af); deze test legt ELKE drempel tegen de vier vormen,
// noemt de zwakke (HERKOMST_ZWAK) in zijn uitvoer, en eist dat de lat 15/30 voor bieden, de PMax-50 en de oude
// nulconversieregel nergens anders als los getal of oude naam staan. "praktijk" telt niet als herkomst.

import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { BEWIJS_FACTOR_NUL, DREMPELS, HERKOMST, HERKOMST_ZWAK } from "./drempels";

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
// Pakket 3: elke drempel heeft een herkomst, en elke zwakke bestaat.
for (const naam of Object.keys(DREMPELS) as Array<keyof typeof DREMPELS>) check(`${naam}: heeft een herkomst (volledig)`, typeof HERKOMST[naam] === "string" && HERKOMST[naam].length > 0);
for (const naam of HERKOMST_ZWAK) check(`${naam}: zwak, maar met eigen afleiding`, naam in DREMPELS && /eigen afleiding/.test(HERKOMST[naam]));
console.log(`  zwak (korte vervolglijst voor de eigenaar, ${HERKOMST_ZWAK.size}): ${[...HERKOMST_ZWAK].join(", ")}`);
// De bewijsfactor voor prompts is de afgeleide 3 (e^-3 < 5%).
check("BEWIJS_FACTOR_NUL is 3 (afgeleid van bewijsMaxKans)", BEWIJS_FACTOR_NUL === 3);

// De lat voor bieden en de oude losse drempels staan op één plek: geen losse 15/30/50 onder de bekende namen, geen
// "50+ conversies" in de prompts, en de oude nulconversieregel (NUL_CONV_*) en PMAX_LEARNING_CONVERSIONS bestaan niet meer.
const ROOT = join(__dirname, "..", "..", "..");
function bestanden(dir: string): string[] {
  return readdirSync(dir).flatMap((n) => {
    const p = join(dir, n);
    if (statSync(p).isDirectory()) return bestanden(p);
    return /\.tsx?$/.test(n) && !/^__/.test(n) ? [p] : [];
  });
}
const bron = ["lib/prompts", "lib/analysis", "lib/second-opinion", "lib/signals"].flatMap((d) => bestanden(join(ROOT, d))).map((p) => ({ p, s: readFileSync(p, "utf8") }));
const treffers = (re: RegExp) => bron.filter((b) => re.test(b.s)).map((b) => b.p.slice(ROOT.length + 1));
check("geen \"50+ conversies\" in prompts en analyse (vraag 19)", treffers(/50\+\s*conversies/).length === 0, treffers(/50\+\s*conversies/).join(", "));
check("geen PMAX_LEARNING_CONVERSIONS meer (vraag 19)", treffers(/PMAX_LEARNING_CONVERSIONS/).length === 0, treffers(/PMAX_LEARNING_CONVERSIONS/).join(", "));
check("geen NUL_CONV_-drempels meer (vraag 5: de bewijslat)", treffers(/\bNUL_CONV_[A-Z_]+\s*=/).length === 0, treffers(/\bNUL_CONV_[A-Z_]+\s*=/).join(", "));
const LOSSE_LAT = /\b(?:SMART_BIDDING_MIN_CONV|VALUE_BIDDING_MIN_CONV|MIN_CONVERSIES_BUDGETVERHOGING|MIN_CONVERSIONS_FOR_CPA|MIN_CONVERSIES_OORDEEL|IS_LOSS_ALARM_PCT|HEADROOM_LOST_IS)\s*=\s*[\d.]+\s*;/;
check("- de toets vangt een los getal onder een bekende naam", LOSSE_LAT.test("export const SMART_BIDDING_MIN_CONV = 15; // vuistregel") && !LOSSE_LAT.test("export const SMART_BIDDING_MIN_CONV = DREMPELS.latDoelOnder;"));
const losseLat = treffers(LOSSE_LAT);
check("de lat en de budgetdrempels lezen drempels.ts, geen los getal", losseLat.length === 0, losseLat.join(", "));
check("geen \"vuistregel: 15 per maand\" in de biedprompt (8c)", treffers(/vuistregel: 15 per maand/).length === 0);
// Review beslisbomen (correctheid 9, antwoorden 21): bronloze grenzen in de maandprompts die tegen de bomen ingaan
// (telalarm: een derde van normaal en Poisson; breukdiagnose; de toevalstoets voor de zekerheid).
for (const [naam, re] of [
  ["\"MoM fluctuatie normaal\" of \"schommeling normaal\" met een percentage", /(?:fluctuatie|schommeling) normaal:\s*±/],
  ["\"Breuklijn signaal: >..%\"", /Breuklijn signaal:\s*>\s*\d/],
  ["\"Breuklijn = plotse wijziging >30%\"", /plotse wijziging\s*>\s*\d+%/],
  ["PMax \">50% van conversies via Search/Shopping\"", />50% van conversies via Search/],
  ["zekerheid \">50 conversies\" of \"10-50 conversies\"", /"high":\s*>50 conversies|"medium":\s*10-50 conversies/],
] as const) check(`geen ${naam} in prompts en analyse`, treffers(re).length === 0, treffers(re).join(", "));
check("- de toets vangt de oude breukregel", /Breuklijn signaal:\s*>\s*\d/.test("- Breuklijn signaal: >30% MoM daling"));
check("geen IS-doelen zonder bron (>60% branded) in de prompts", treffers(/>60%\s*(?:voor\s+)?branded/).length === 0, treffers(/>60%\s*(?:voor\s+)?branded/).join(", "));
check("geen \"leerfase herstart\" of \"leerfase opnieuw gestart\" (8d: kan een leerfase geven)", treffers(/leerfase (?:herstart|opnieuw gestart)/).length === 0, treffers(/leerfase (?:herstart|opnieuw gestart)/).join(", "));

// Tegenvoorbeeld: "praktijk" is geen herkomst.
check("- 'praktijk' past niet in de vorm", !VORM.test("praktijk"));
check("- 'eigen afleiding' zonder rekenregel past niet", !VORM.test("eigen afleiding: kort"));
// De lat 15/30 staat op één plek (8c).
check("lat: 15 en 30 (8c)", DREMPELS.latDoelOnder === 15 && DREMPELS.slimBiedenMinConversiesPerMaand === 30);

console.log(`\n${passed} geslaagd, ${failed} gefaald`);
if (failed > 0) process.exit(1);
