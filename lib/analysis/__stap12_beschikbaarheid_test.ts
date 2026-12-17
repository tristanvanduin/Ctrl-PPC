// Test: stap 12 van de maandanalyse met plaatsingen, en stap 8 met RSA-assets (review 16 december 2026, punt 1 en 9).
// Draaien: tsx --tsconfig ./tsconfig.json lib/analysis/__stap12_beschikbaarheid_test.ts
//
// Op b52ef17 faalt dit: stap 12 draaide met alleen plaatsingen, maar checkStepDataAvailability kende ze niet, dus stonden
// checkout, schedule en network alle drie op niet beschikbaar. Het model kreeg "Geen werkwijzen met data beschikbaar." en
// reconcileStep12Output verving de hele uitvoer door "niet beschikbaar" met 0 bevindingen. Een plaatsingsbevinding met
// entity_type "network" (het Google-schema biedt geen "placement") viel weg zodra de netwerktabel leeg was. Hier de
// functies zoals de route ze gebruikt, niet de tekst van de route.

import { checkStepDataAvailability } from "./data-availability";
import { buildStep12AvailabilityInstruction, reconcileStep12Output } from "./stap12-beschikbaarheid";
import { validateStepOutput } from "./step-validator";
import type { ParsedStepOutput } from "./monthly-structured";

let passed = 0, failed = 0;
function check(label: string, cond: boolean, detail = ""): void {
  if (cond) passed += 1;
  else { failed += 1; console.error(`  FAIL  ${label}  ${detail}`); }
}

const LEEG = {
  audienceData: [], deviceData: [], checkoutData: [], creativeData: [], keywordData: [],
  productData: [], countryData: [], networkData: [], scheduleData: [], searchTermData: [],
};
const plaatsing = { month: "2026-11-01", placement: "kanaal-x", display_name: "Kanaal X", cost: 120, conversions: 0 };

type Finding = ParsedStepOutput["findings"][number];
const bevinding = (over: Partial<Finding>): Finding => ({
  step: 12, issue_cluster: "network_quality", entity_type: "network", entity_name: "Kanaal X", metric: "plaatsing kosten zonder conversies",
  current_value: 120, previous_value: null, change_pct: null, severity: "high", insight_type: "risk", is_seasonal: false, is_structural: false,
  cause: "Plaatsing met kosten en 0 conversies", action_required: true, evidence_level: "deterministic",
  ...over,
} as Finding);
const stap = (findings: Finding[]): ParsedStepOutput => ({
  stepNumber: 12, stepName: "Checkout, Schedule & Network Performance", narrative: "De plaatsing Kanaal X kostte 120 zonder conversies.",
  log_entries: ["Plaatsing Kanaal X: kosten zonder conversies."], findings, status: "NIET OP SCHEMA", actions: [], step_conclusion: "Sluit Kanaal X uit.",
});

console.log("stap 12 met alleen plaatsingen");
{
  const beschikbaar = checkStepDataAvailability({ ...LEEG, placementData: [plaatsing] }).find((s) => s.step === 12)!;
  check("de beschikbaarheid kent de plaatsingen", beschikbaar.dimensions.some((d) => d.name === "Placement data" && d.available), JSON.stringify(beschikbaar.dimensions));
  const instructie = buildStep12AvailabilityInstruction(beschikbaar);
  check("de instructie zegt niet 'Geen werkwijzen met data beschikbaar.'", !/Geen werkwijzen met data beschikbaar/.test(instructie) && /Beschikbare werkwijzen: Placement data\./.test(instructie), instructie);
  const uit = reconcileStep12Output(stap([bevinding({})]), beschikbaar);
  check("de plaatsingsbevinding blijft (geen 'niet beschikbaar', geen lege uitvoer)", uit.findings.length === 1 && !/niet beschikbaar/.test(uit.narrative), JSON.stringify(uit.findings.length) + " " + uit.narrative);
  const zonderTekst = reconcileStep12Output(stap([bevinding({ metric: "cost", cause: null })]), beschikbaar);
  check("ook een plaatsing die alleen 'network' heet, valt niet weg zolang er plaatsingen zijn", zonderTekst.findings.length === 1);
  const validatie = validateStepOutput(12, {
    narrative: uit.narrative, log_entries: uit.log_entries, top_3_findings: uit.findings, status: uit.status, actions: uit.actions, step_conclusion: uit.step_conclusion,
  }, undefined, { availability: beschikbaar });
  check("de validator keurt de deterministische plaatsingsbevinding niet af als 'data niet beschikbaar'", !validatie.errors.some((e) => /data niet beschikbaar/.test(e)), validatie.errors.join(" | "));
}

console.log("stap 12: oud gedrag blijft waar het hoort");
{
  const niets = checkStepDataAvailability({ ...LEEG, placementData: [] }).find((s) => s.step === 12)!;
  const uit = reconcileStep12Output(stap([bevinding({})]), niets);
  check("zonder enige data (ook geen plaatsingen) nog steeds de datagap", uit.findings.length === 0 && /niet beschikbaar/.test(uit.narrative));
  const alleenCheckout = checkStepDataAvailability({ ...LEEG, checkoutData: [{ x: 1 }], placementData: [] }).find((s) => s.step === 12)!;
  const netwerk = reconcileStep12Output(stap([bevinding({ metric: "cost", cause: null, entity_name: "Search partners" })]), alleenCheckout);
  check("zonder plaatsingen valt een netwerkbevinding bij een lege netwerktabel nog weg", netwerk.findings.length === 0);
  const zonderVeld = checkStepDataAvailability(LEEG).find((s) => s.step === 12)!;
  // Jury maandrun 17 december 2026, verbeterpunt 8: zonder checkout-data is checkout geen dimensie (geen "niet beschikbaar").
  check("zonder placementData (andere aanroepers) en zonder checkout: schedule en network", zonderVeld.dimensions.length === 2 && !zonderVeld.dimensions.some((d) => /checkout/i.test(d.name)));
}

console.log("stap 8 met alleen RSA-assets");
{
  const stap8 = checkStepDataAvailability({ ...LEEG, rsaAssetData: [{ asset_text: "Kop" }] }).find((s) => s.step === 8)!;
  check("stap 8 is niet 'alles ontbreekt' met alleen RSA-assets", stap8.dimensions.some((d) => d.name === "RSA asset data" && d.available) && !stap8.dimensions.every((d) => !d.available), JSON.stringify(stap8.dimensions));
}

console.log(`\nstap 12 beschikbaarheid: ${passed} geslaagd, ${failed} gefaald`);
if (failed > 0) process.exit(1);
