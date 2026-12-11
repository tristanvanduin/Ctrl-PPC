// Test: de signalen in de stappenbijlage van de maandanalyse (buildAppendixMarkdown in monthly-structured.ts).
// Draaien: tsx --tsconfig ./tsconfig.json lib/analysis/__bijlage_signalen_test.ts
//
// Jury maandrun 11 december 2026, punt 9: regels als "- Campagne X: Search IS - null" en "- Product Y: Spend - null" in
// het klantdocument (een signaal zonder oorzaak en zonder verandering). Op de oude code stonden ze erin.

import { buildAppendixMarkdown, type ParsedStepOutput } from "./monthly-structured";
import type { Finding } from "@/lib/schema/analysis-schema";

let passed = 0, failed = 0;
function check(naam: string, ok: boolean, detail = ""): void {
  if (ok) passed += 1;
  else { failed += 1; console.error(`  FAIL  ${naam}  ${detail}`); }
}

const f = (over: Partial<Finding>): Finding => ({
  step: 1, issue_cluster: "efficiency_drop", entity_type: "campaign", entity_name: "Search Omega", metric: "Search IS", current_value: null, previous_value: null,
  change_pct: null, severity: "medium", insight_type: "risk", is_seasonal: false, is_structural: false, cause: null, action_required: false, ...over,
} as Finding);
const stap: ParsedStepOutput = {
  stepNumber: 1, stepName: "Macro", narrative: "", log_entries: [], status: "OP SCHEMA", actions: [], step_conclusion: "",
  findings: [
    f({ entity_name: "Search Omega", metric: "Search IS", cause: null }),
    f({ entity_name: "Product Zeta", metric: "Spend", cause: "null" }),
    f({ entity_name: "Search Kappa", metric: "Search Lost IS (Budget)", change_pct: 305.6, cause: null }),
    f({ entity_name: "Search Lambda", metric: "CPA", cause: "De kosten per conversie stegen door een duurder bod." }),
  ],
} as ParsedStepOutput;
const md = buildAppendixMarkdown([stap]);
check("geen 'null' in de signalen", !/null/.test(md), md);
check("een signaal zonder oorzaak en zonder verandering valt weg", !/Search Omega: Search IS/.test(md) && !/Product Zeta/.test(md), md);
check("een signaal met een verandering blijft, zonder streepje", /- Search Kappa: Search Lost IS \(Budget\) \(\+305\.6%\)$/m.test(md), md);
check("een signaal met een oorzaak blijft", /Search Lambda: CPA . De kosten per conversie stegen/.test(md), md);

console.log(`\nbijlage-signalen: ${passed} geslaagd, ${failed} gefaald`);
if (failed > 0) process.exit(1);
