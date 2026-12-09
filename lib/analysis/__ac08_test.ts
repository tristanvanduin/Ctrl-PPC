// Verificatie van F3 4c (logformat-skeleton-checks / AC-08) met de ECHTE validateStepOutput en de
// ECHTE LOG_FORMAT_SKELETONS uit step-validator.ts. Draaien: npx tsx lib/analysis/__ac08_test.ts

import { readFileSync } from "node:fs";
import { validateStepOutput, LOG_FORMAT_SKELETONS, TIJDSCLAIM_WAARSCHUWING, tijdsclaimsZonderBron } from "./step-validator";
import { shouldRepairStep, countHeavyWarnings } from "../../app/api/analysis/monthly/route";
import { SOP_LOG_FORMATS } from "../prompts/monthly-v2";
import type { StepOutput, Finding } from "../schema/analysis-schema";

const finding = (): Finding => ({
  entity_name: "Campagne X",
  entity_type: "campaign",
  metric: "ROAS",
  current_value: 5,
  previous_value: 4,
  change_pct: 25,
  severity: "medium",
  evidence_level: "confirmed",
} as unknown as Finding);

const makeStep = (logs: string[]): StepOutput => ({
  narrative: "Campagne X presteert bovengemiddeld met ROAS 5x, een stijging van 25% deze maand ten opzichte van de maand daarvoor zichtbaar.",
  log_entries: logs,
  top_3_findings: [finding()],
  status: "OP SCHEMA",
  actions: [],
  step_conclusion: "Conclusie van de stap met voldoende lengte voor de validatie.",
} as StepOutput);

const hasAC08 = (warnings: string[]) => warnings.some((w) => w.startsWith("AC-08"));

let passed = 0, failed = 0;
function check(name: string, cond: boolean, detail = "") {
  if (cond) { passed++; console.log("  PASS  " + name); }
  else { failed++; console.log("  FAIL  " + name + "  " + detail); }
}

const conforming = [
  "Campagne A en Campagne B dragen sterk bij aan de opwaartse trend van ROAS, 12% hoger dan gemiddeld",
  "Campagne C presteert bovengemiddeld afgelopen maand, ROAS stijgt 8% ten opzichte van voorgaande maand",
  "Campagne D presteert ondergemiddeld afgelopen maand, CPA stijgt 12% ten opzichte van voorgaande maand",
];
// Tot 9 december telde dit als conform: de SOP eiste "In week [x] is een breuklijn", en het model vulde
// die week in zonder weekdata (maandrun 8 december: "In week 2026-11-16 is een breuklijn ...").
const breuklijn = "In week 32 is een breuklijn te identificeren, sindsdien presteert de campagne 15% meer op ROAS";
const free = "Een algemene opmerking zonder vast format en zonder enige onderbouwing";

console.log("\n0. De skeletten zijn geladen voor de format-stappen");
check("stap 2 heeft skeletten", (LOG_FORMAT_SKELETONS[2]?.length ?? 0) > 0);
check("stap 13 heeft GEEN skeletten (synthese)", LOG_FORMAT_SKELETONS[13] === undefined);

console.log("\n1. Drie conforme plus een vrije entry (75 procent) passeert");
{
  const v = validateStepOutput(2, makeStep([...conforming, free]));
  check("geen AC-08 warning", !hasAC08(v.warnings), v.warnings.filter(w => w.startsWith("AC-08")).join(" | "));
}

console.log("\n2. Een conforme van vier faalt met AC-08");
{
  const v = validateStepOutput(2, makeStep([conforming[0], free, free, free]));
  check("AC-08 warning aanwezig", hasAC08(v.warnings));
  check("boodschap noemt de ratio 1/4", v.warnings.some(w => /1\/4 conform/.test(w)));
  console.log("     " + v.warnings.find(w => w.startsWith("AC-08")));
}

console.log("\n3. Data-niet-beschikbaar-stappen vuren niet");
{
  const v = validateStepOutput(10, makeStep(["Engagement KPI data niet beschikbaar."]));
  check("geen AC-08 bij alleen data-niet-beschikbaar (noemer leeg)", !hasAC08(v.warnings));
}

console.log("\n4. Werkwijze-kopjes tellen niet mee in de noemer");
{
  // 1 Werkwijze-kop (genegeerd) + 3 conforme = 3/3 conform -> geen AC-08
  const v = validateStepOutput(2, makeStep(["Werkwijze A (verklaring account performance):", ...conforming]));
  check("geen AC-08 als alle echte entries conform zijn", !hasAC08(v.warnings));
}

console.log("\n5. Stap zonder skeleton (13) vuurt nooit AC-08");
{
  const v = validateStepOutput(13, makeStep([free, free, free]));
  check("geen AC-08 op stap 13", !hasAC08(v.warnings));
}

console.log("\n6. A5: een verzonnen week, venster of trend is niet conform en krijgt een eigen waarschuwing");
{
  // Twee conforme plus de breuklijnzin: 2/3, dus geen AC-08 meer op de breuklijn als steun.
  const v = validateStepOutput(2, makeStep([conforming[0], breuklijn, free]));
  check("de breuklijnzin telt niet als conform (1/3 -> AC-08)", hasAC08(v.warnings), v.warnings.join(" | "));
  check("de breuklijnzin geeft de waarschuwing tijdsclaim zonder bron", v.warnings.some((w) => w.startsWith(TIJDSCLAIM_WAARSCHUWING)), v.warnings.join(" | "));
  const zonder = validateStepOutput(2, makeStep([...conforming]));
  check("zonder tijdsclaim: geen waarschuwing", !zonder.warnings.some((w) => w.startsWith(TIJDSCLAIM_WAARSCHUWING)), zonder.warnings.join(" | "));
  // De echte zinnen uit de maandrun van 8 december (geanonimiseerd).
  const uitDeRun = [
    "RSA Delta Recliner (ad_id: 100000000001) presteert sinds tijdframe 30 dagen bovengemiddeld (CVR 1,54%) - op tijdframe 60 dagen presteerde deze bovengemiddeld",
    "Zondag presteert bovengemiddeld over de laatste 2 maanden op ROAS - in de Trend Charts is te zien dat de vertoningen stijgen",
    "De drop-off van winkelwagen naar afrekenen is 40% - deze verhoogde drop-off is zichtbaar op de 'this month' en 'last 14 days' funnels",
    "All visitors presteert ondergemiddeld afgelopen maand - sinds week 44 is er een neerwaartse trend zichtbaar",
  ];
  for (const zin of uitDeRun) check(`tijdsclaim herkend: "${zin.slice(0, 50)}..."`, tijdsclaimsZonderBron({ narrative: "", log_entries: [zin], step_conclusion: "" }).length === 1);
  check("een maandvergelijking is geen tijdsclaim", tijdsclaimsZonderBron({ narrative: "CPA steeg van 300 in oktober naar 356 in november.", log_entries: [], step_conclusion: "" }).length === 0);
  // Met eigen skeletons (Meta, LinkedIn, Microsoft) en zonder eigen tijdsclaims: geen controle.
  const meta = validateStepOutput(2, makeStep([breuklijn]), undefined, { logFormatSkeletons: { 2: [/x/] } });
  check("ander kanaal met eigen skeletons: geen tijdsclaimcontrole", !meta.warnings.some((w) => w.startsWith(TIJDSCLAIM_WAARSCHUWING)));
}

console.log("\n7. A5: de logformats van Google eisen geen week, venster, trend chart of vaste oorzaak meer");
{
  const verboden: Array<[string, RegExp]> = [
    ["breuklijn in een week", /In week \[|breuklijn te identificeren/i],
    ["sinds de week van", /sinds de week van/i],
    ["tijdframe 14/30/60/90", /tijdframe \[?14/i],
    ["Trend Charts", /trend charts/i],
    ["'last 14 days'-funnel", /last 14 days/i],
    ["laatste 2 maanden / afgelopen 4 maanden", /laatste 2 maanden|afgelopen 4 maanden/i],
    ["oorzaak uit een vaste lijst", /te verklaren door \[seasonality/i],
  ];
  for (const [naam, re] of verboden) {
    const stappen = Object.entries(SOP_LOG_FORMATS).filter(([, t]) => re.test(t)).map(([k]) => k);
    check(`geen format eist "${naam}"`, stappen.length === 0, `stap ${stappen.join(", ")}`);
  }
  check("elk format staat oorzaak onbekend toe", Object.entries(SOP_LOG_FORMATS).filter(([k]) => k !== "13").every(([, t]) => /oorzaak onbekend/.test(t)));
  for (const [stap, t] of Object.entries(SOP_LOG_FORMATS)) {
    const skeletons = LOG_FORMAT_SKELETONS[Number(stap)] ?? [];
    for (const re of skeletons) {
      check(`skeleton stap ${stap} ${re} beloont geen tijdsclaim`, !["breuklijn te identificeren", "sinds de week van", "presteert sinds tijdframe", "trend charts", "waarneembaar sinds", "over de laatste 2 maanden"].some((f) => re.test(f)));
    }
    void t;
  }
}

console.log("\n8. De voorgeschreven uitwegen tellen niet als afwijking, en AC-08 is geen zware waarschuwing (#50, #58)");
{
  // Review fase A: stap 9 met een conforme doelgroepregel en de twee uitwegen die het format zelf
  // voorschrijft gaf "AC-08 (1/3 conform)"; met "Verwacht 3 findings" erbij volgde een betaalde
  // herstelronde die naar de skeletfrase duwde, ook bij één land.
  const stap9 = [
    "All visitors presteert ondergemiddeld afgelopen maand, waarbij CPA en ROAS 18% hoger en 22% lager liggen dan het gemiddelde - de doelgroeptabel dekt 64% van de kosten van Alfa TOF in 2026-11",
    "Eén land in de data; geen geografische vergelijking.",
    "Oorzaak onbekend: de CPA van Bravo BOF steeg van 300 naar 356; geen wijziging in de geschiedenis.",
  ];
  const v = validateStepOutput(9, makeStep(stap9));
  check("stap 9 met de uitwegen: geen AC-08", !hasAC08(v.warnings), v.warnings.filter((w) => w.startsWith("AC-08")).join(" | "));
  const vrij = validateStepOutput(9, makeStep([stap9[0], free, free]));
  check("(vrije tekst zonder uitweg blijft AC-08)", hasAC08(vrij.warnings));
  const route = readFileSync(new URL("../../app/api/analysis/monthly/route.ts", import.meta.url).pathname, "utf8");
  const zwaar = route.slice(route.indexOf("const HEAVY_WARNING_MATCHERS"), route.indexOf("export function countHeavyWarnings"));
  check("AC-08 staat niet bij de zware waarschuwingen", zwaar.length > 0 && !/^\s*"AC-08",/m.test(zwaar));
  const metVerwacht = { stepNumber: 9, valid: true, errors: [], warnings: ["AC-08: log_entries volgen het SOP-logformat onvoldoende (1/3 conform)", "Verwacht 3 findings, kreeg 1"] };
  check("AC-08 plus 'Verwacht 3 findings' geeft geen herstelronde", countHeavyWarnings(metVerwacht as never) === 1 && !shouldRepairStep(metVerwacht as never, false));
}

console.log("\nRESULTAAT: " + passed + " geslaagd, " + failed + " gefaald\n");
if (failed > 0) process.exit(1);
