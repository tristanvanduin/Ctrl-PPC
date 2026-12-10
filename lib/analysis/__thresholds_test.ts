// Verificatie van Q1 AA6 (gedeelde drempel-bron) met de ECHTE prompt-builders.
// Draaien: npx tsx lib/analysis/__thresholds_test.ts

import {
  IS_LOSS_ALARM_PCT,
  PMAX_EVALUATIE_WEKEN,
  HIGH_CPA_MULTIPLE,
} from "./thresholds";
import { buildMonthlyStepPrompt, buildWeeklyPrompt } from "../prompts/sop-prompts";
import { readdirSync, readFileSync } from "node:fs";

let passed = 0, failed = 0;
function check(name: string, cond: boolean, detail = "") {
  if (cond) { passed++; console.log("  PASS  " + name); }
  else { failed++; console.log("  FAIL  " + name + "  " + detail); }
}

console.log("De module is de bron");
check("IS_LOSS_ALARM_PCT is 20", IS_LOSS_ALARM_PCT === 20);
// Eigenaar, vraag 19 (10 dec 2026): de 50 conversies voor PMax gaan eruit; 6 weken blijft als evaluatieduur (Google 13776350).
check("PMax: beoordelen na 6 weken", PMAX_EVALUATIE_WEKEN === 6);
check("HIGH_CPA_MULTIPLE is 3", HIGH_CPA_MULTIPLE === 3);

const monthly = buildMonthlyStepPrompt("## Doelen\nTest", "ecommerce_roas", "## Stap 1\nAnalyseer.");
const weekly = buildWeeklyPrompt("## Doelen\nTest", "ecommerce_roas");

console.log("\nDe maand-benchmark (MONTHLY_BENCHMARKS) leest uit de bron");
check("maand toont de IS-verlies-waarde uit de constante", monthly.includes(">" + IS_LOSS_ALARM_PCT + "%"));
check("maand toont de PMax-evaluatieduur uit de constante", monthly.includes("beoordeel na min " + PMAX_EVALUATIE_WEKEN + " weken"));
check("maand noemt geen 50+ conversies meer (vraag 19)", !/50\+\s*conversies/.test(monthly));
check("maand bevat geen letterlijke interpolatie", !monthly.includes("${"));

console.log("\nDe weekly-benchmark (getBenchmarks) leest uit dezelfde bron");
check("weekly toont de IS-verlies-waarde uit de constante", weekly.includes(">" + IS_LOSS_ALARM_PCT + "%"));
check("weekly toont de PMax-evaluatieduur uit de constante", weekly.includes("beoordeel na minimaal " + PMAX_EVALUATIE_WEKEN + " weken"));
check("weekly noemt geen 50+ conversies meer (vraag 19)", !/50\+\s*conversies/.test(weekly));
check("weekly bevat geen letterlijke interpolatie", !weekly.includes("${"));

console.log("\nEén bron: beide analyses tonen hetzelfde IS-verlies-getal");
check("maand en weekly delen het IS-verlies-getal", monthly.includes(">" + IS_LOSS_ALARM_PCT + "%") && weekly.includes(">" + IS_LOSS_ALARM_PCT + "%"));

// Vraag 19: geen "50+ conversies" als PMax-leerfase in de broncode van de prompts.
{
  const bestanden = readdirSync("lib/prompts").filter((f) => f.endsWith(".ts") && !f.startsWith("__"));
  const met = bestanden.filter((f) => /50\+\s*conv/i.test(readFileSync(`lib/prompts/${f}`, "utf8")));
  check("geen prompt noemt nog 50+ conversies (vraag 19)", met.length === 0, met.join(", "));
}

console.log("\nRESULTAAT: " + passed + " geslaagd, " + failed + " gefaald\n");
if (failed > 0) process.exit(1);
