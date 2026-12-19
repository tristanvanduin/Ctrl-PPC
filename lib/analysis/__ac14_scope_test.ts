// Test: AC-14 (geen dubbele bevinding op entiteit en metric) telt de scope mee, zoals deduplicateFindings.
// Waarom: twee entiteiten met dezelfde naam (het land en de campagne, of een advertentiegroep met de naam van zijn
// campagne) zijn geen duplicaat; AC-14 blokkeerde daarop een hele maandrun (belastingsproeven 19 december 2026).
import { validateMonthlyAcceptance } from "./monthly-acceptance";

let fout = 0;
function check(naam: string, ok: boolean, detail = "") {
  if (ok) console.log(`  OK    ${naam}`);
  else { fout += 1; console.log(`  FAIL  ${naam}${detail ? `\n        ${detail}` : ""}`); }
}
function ac14(findings: Array<{ canonical_entity_name: string; canonical_metric: string; entity_scope?: string }>) {
  const r = validateMonthlyAcceptance({ narrativeSteps: [], recommendations: [], tasks: [], coverage: [], findings, checkpointsRun: 3 } as Parameters<typeof validateMonthlyAcceptance>[0]);
  return r.criteria.find((c) => c.id === "AC-14")!;
}

check("zelfde naam en metric, andere scope: geen duplicaat",
  ac14([{ canonical_entity_name: "Belgie", canonical_metric: "cpa", entity_scope: "country" }, { canonical_entity_name: "Belgie", canonical_metric: "cpa", entity_scope: "campaign" }]).passed);
check("advertentiegroep met de naam van zijn campagne: geen duplicaat",
  ac14([{ canonical_entity_name: "Fire Pits", canonical_metric: "roas", entity_scope: "campaign" }, { canonical_entity_name: "Fire Pits", canonical_metric: "roas", entity_scope: "adgroup" }]).passed);
// Tegenvoorbeelden: echte duplicaten blijven AC-14 laten falen.
check("tegen: zelfde scope, naam en metric is een duplicaat",
  !ac14([{ canonical_entity_name: "Belgie", canonical_metric: "cpa", entity_scope: "campaign" }, { canonical_entity_name: "belgie", canonical_metric: "CPA", entity_scope: "campaign" }]).passed);
check("tegen: zonder scope (oude invoer) blijft naam en metric de sleutel",
  !ac14([{ canonical_entity_name: "Belgie", canonical_metric: "cpa" }, { canonical_entity_name: "Belgie", canonical_metric: "cpa" }]).passed);

console.log(fout === 0 ? "\nAlle AC-14-checks geslaagd." : `\n${fout} AC-14-check(s) gefaald.`);
if (fout > 0) process.exit(1);
