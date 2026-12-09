// De MoM-claims in de logregels van de maandanalyse, nagerekend op de maandtabel.
// Draaien: tsx --tsconfig ./tsconfig.json lib/analysis/__maand_logtoets_test.ts
//
// Op de echte fout uit de eerste echte maandanalyse (november 2026): "CPA 86.0% stijgt ten opzichte
// van voorgaande maand" bij de grootste Search-campagne, terwijl de CPA volgens ads_campaign_monthly
// daalde van 967,27 naar 663,59 (-31,4%). De 86% was de afstand tot het accountgemiddelde.

import { momPerCampagne, corrigeerMomClaims, momPct } from "./maand-logtoets";
import { nabewerkMaandrapport } from "./maandrapport";

let passed = 0, failed = 0;
function check(naam: string, ok: boolean, detail = "") {
  if (ok) { passed++; console.log("  PASS  " + naam); } else { failed++; console.log("  FAIL  " + naam + "  " + detail); }
}

const CAMPAGNE = "CP - Alfa Editions [TOF Exact Match] Top Locations 2025";
// ads_campaign_monthly van die campagne (oktober en november 2026), plus een rij uit een andere maand.
const RIJEN = [
  { month: "2026-10-01", campaign_name: CAMPAGNE, cost: "5320", conversions: "5.5", conversions_value: "18685", clicks: 1146, impressions: 3884 },
  { month: "2026-11-01", campaign_name: CAMPAGNE, cost: "7410.06", conversions: "11.166666", conversions_value: "1039.9991", clicks: 1532, impressions: 4845 },
  { month: "2026-09-01", campaign_name: CAMPAGNE, cost: "99999", conversions: "1", conversions_value: "1", clicks: 1, impressions: 1 },
];
const mom = momPerCampagne(RIJEN, "2026-11");
const c = mom.get(CAMPAGNE)!;
check("CPA 967,27 -> 663,59: -31,4%", momPct(c, "CPA") === -31.4, String(momPct(c, "CPA")));
check("omzet 18.685 -> 1.040: -94,4%", momPct(c, "Omzet") === -94.4, String(momPct(c, "Omzet")));
check("september telt niet mee", c.vorig.kosten === 5320);

console.log("\nDe logregel van de run");
// Na het weghalen van de weekclaim (zonderWeekclaim) bleef dit staan.
const RUN = `${CAMPAGNE} presteert ondergemiddeld afgelopen maand, waarbij CPA 86.0% stijgt ten opzichte van voorgaande maand en Omzet 94.4% daalt ten opzichte van voorgaande maand`;
const gecorrigeerd = corrigeerMomClaims(RUN, mom);
check("'CPA 86.0% stijgt' staat er niet meer", !/CPA 86\.0% stijgt/.test(gecorrigeerd), gecorrigeerd);
check("maar het berekende 'CPA 31.4% daalt'", /CPA 31\.4% daalt ten opzichte van voorgaande maand/.test(gecorrigeerd), gecorrigeerd);
check("de juiste claim (Omzet 94.4% daalt) blijft ongewijzigd", /Omzet 94\.4% daalt ten opzichte van voorgaande maand/.test(gecorrigeerd));
check("een kleine afronding (31,0 tegen 31,4) blijft staan", corrigeerMomClaims(`${CAMPAGNE} presteert ondergemiddeld, waarbij CPA 31,0% daalt ten opzichte van voorgaande maand`, mom).includes("CPA 31,0% daalt"));
check("een onbekende campagne blijft staan", corrigeerMomClaims(RUN.replace(CAMPAGNE, "Onbekend"), mom) === RUN.replace(CAMPAGNE, "Onbekend"));
check("een regel zonder MoM-claim blijft staan", corrigeerMomClaims("CPA 86.0% boven het accountgemiddelde", mom) === "CPA 86.0% boven het accountgemiddelde");

console.log("\nIn de nabewerking van het hele rapport, met de weekclaim erbij");
const RUN_MET_WEEK = `${RUN} - In week 2026-11-16 is een breuklijn te identificeren, sinds dit moment presteert de campagne 31.4% minder op CPA en 94.4% minder op Omzet dan het accountgemiddelde`;
const rapport = nabewerkMaandrapport(`## Execution detail\n- ${RUN_MET_WEEK}`, { targetsIngesteld: false, weekdataPerEntiteit: false, momPerCampagne: mom });
check("na de nabewerking geen 'CPA 86.0% stijgt'", !/CPA 86\.0% stijgt/.test(rapport), rapport);
check("en geen weekclaim", !/In week 2026-11-16/.test(rapport));
check("zonder kaart (Meta, LinkedIn, Microsoft) ongewijzigd", nabewerkMaandrapport(RUN, { targetsIngesteld: true, weekdataPerEntiteit: true }) === RUN);

console.log(`\n${passed} geslaagd, ${failed} gefaald`);
if (failed > 0) process.exit(1);
