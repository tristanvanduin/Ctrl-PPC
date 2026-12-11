// Test: het evaluatievenster van een actie (evaluatieVenster in lib/analysis/monthly-structured.ts).
// Draaien: tsx --tsconfig ./tsconfig.json lib/analysis/__evaluatievenster_test.ts
//
// Jury maandrun 11 december 2026, fout g: de hypotheses zeiden "Evaluation window: 7 dagen" (vast in de code), ook voor de
// meetfix van een account dat telefonisch verkoopt via een offline import, en midden in de piek. Op de oude code bestond
// evaluatieVenster niet en gaf routeWindow 7 dagen voor alles behalve controlled scale.

import { readFileSync } from "node:fs";
import { evaluatieVenster } from "./monthly-structured";

let passed = 0, failed = 0;
function check(naam: string, ok: boolean, detail = ""): void {
  if (ok) passed += 1;
  else { failed += 1; console.error(`  FAIL  ${naam}  ${detail}`); }
}

check("verspilde kosten (zoektermen): 7 dagen", evaluatieVenster("containment", "Sluit irrelevante zoektermen uit; Wasteful Spend") === "7 dagen");
check("een actie op conversies: 14 dagen (conversievertraging)", evaluatieVenster("containment", "Pauzeer advertentie A; Conversies en CPA") === "14 dagen");
check("de meetfix: een volle maand", evaluatieVenster("validation", "Controleer welke conversieacties primair tellen") === "30 dagen");
check("met een offline import en een actie op conversies: 30 tot 45 dagen", evaluatieVenster("validation", "Conversies en conversiewaarde per conversieactie", { offlineImport: true }) === "30 tot 45 dagen");
check("de import in de tekst telt ook", evaluatieVenster("recovery", "Telefoonverkopen opnieuw importeren; Conversies") === "30 tot 45 dagen");
check("in de piek: vanaf de datum na de piek", evaluatieVenster("containment", "Pauzeer advertentie A; Conversies", { naPiek: "30 december 2026" }) === "14 dagen, te tellen vanaf 30 december 2026");
check("een piek zonder datum: na de piek, niet 'vanaf de piek'", evaluatieVenster("containment", "Pauzeer advertentie A; Conversies", { naPiek: "de piek" }) === "14 dagen, te tellen na de piek");
check("controlled scale: 14 dagen", evaluatieVenster("controlled scale", "Verhoog het budget; Klikken") === "14 dagen");

const bron = readFileSync("lib/analysis/monthly-structured.ts", "utf8");
check("geen vast venster van 7 dagen meer voor de hypotheses", !/routeWindow/.test(bron) && /evaluatieVenster\(recommendation\.route/.test(bron));
const route = readFileSync("app/api/analysis/monthly/route.ts", "utf8");
check("de maandroute geeft de piek en de offline import mee", /evaluatie: \{\s*naPiek: naPiekUitDiagnoses\(diagnoses\)/.test(route) && /offlineImport:/.test(route));

console.log(`\nevaluatievenster: ${passed} geslaagd, ${failed} gefaald`);
if (failed > 0) process.exit(1);
