// Test: het format bovenaan de maandanalyse (lib/analysis/maand-v3/format.ts).
// Draaien: tsx --tsconfig ./tsconfig.json lib/analysis/maand-v3/__format_test.ts
//
// De run van 8 december had geen vaste actievorm (geen wanneer, geen risico), herhaalde de acties
// vijf keer, en de twee grootste verliesposten (35% van de kosten) stonden nergens (#40, jury 4.10).
// Nep-data in de vorm van die run (__lf_vorm.ts). Zonder dit format staat er bovenaan alleen een
// lijst handelingen, en geen verliespost, geen meting en geen vraag.

import { bouwFeitenblad } from "./feitenblad";
import { koppelDiagnoses, stelDiagnoses } from "./diagnose";
import { ACTIES_KOP, DIAGNOSES_KOP, kiesActies, MAX_ACTIES, MIN_ACTIES, renderKlantFormat, STAPPEN_KOP, VRAGEN_KOP } from "./format";
import { berekendBovenaan, keurMaandrapport, MAX_SAMENVATTING_REGELS, SAMENVATTING_KOP } from "@/lib/analysis/maandrapport";
import type { FinalSopRecommendation } from "@/lib/analysis/monthly-structured";
import { ALFA, BETA, GAMMA, diagnoseContext, lfDiagnoseInvoer } from "./__lf_vorm";

let passed = 0, failed = 0;
function check(naam: string, ok: boolean, detail = ""): void {
  if (ok) passed += 1;
  else { failed += 1; console.error(`  FAIL  ${naam}  ${detail}`); }
}

const blad = bouwFeitenblad(lfDiagnoseInvoer());
const uitslag = stelDiagnoses(blad, diagnoseContext());
koppelDiagnoses(blad, uitslag);
const D = uitslag.diagnoses;

const rec = (object: string, handeling: string, bronstap = 13): FinalSopRecommendation & { bronstap: number } => ({
  bronstap, route: "containment", object, handeling,
  doel: "Minder kosten zonder conversies.", meet_via: "Kosten en conversies", voorwaarde: "Wijzig niets anders in dezelfde twee weken. Daarna evalueren.",
  beslisregel: `Als ${object} niet verbetert, dan terugdraaien.`, risico: "Minder bereik.",
});
// De aanbevelingen zoals de synthese van 8 december ze koos: Remarketing pauzeren en een tROAS-doel verlagen.
const aanbevelingen = [rec("Remarketing #2", "Pauzeer Remarketing #2"), rec(BETA, "Verlaag het tROAS-doel van Beta naar 3")];
const onbesproken = [ALFA, GAMMA];
const keuze = kiesActies({ aanbevelingen, diagnoses: D, onbesprokenVerliesposten: onbesproken });
const r = keuze.rijen;

check("de meting staat bovenaan, ook als geen stap haar als actie gaf (A-01)", /Conversiemeting/.test(r[0]?.campagne ?? "") && r[0]?.bron.startsWith("diagnose"), r[0]?.campagne);
check("waardebieden bij een rode meting valt weg (tROAS-doel verlagen)", !r.some((x) => /tROAS/.test(x.ingreep)) && keuze.lot.some((l) => /tROAS/.test(l) && /A-01/.test(l)));
check("de keuze van de synthese blijft (Remarketing #2)", r.some((x) => x.campagne === "Remarketing #2"));
check("#40: de twee verliesposten die geen stap noemt, staan erin", r.some((x) => x.campagne === ALFA) && r.some((x) => x.campagne === GAMMA), r.map((x) => x.campagne).join(" | "));
check(`3 tot ${MAX_ACTIES} acties`, r.length >= MIN_ACTIES && r.length <= MAX_ACTIES, String(r.length));
check("elke actie: campagne, ingreep, waarom, verwacht effect, risico en wanneer", r.every((x) => [x.campagne, x.ingreep, x.waarom, x.verwachtEffect, x.risico, x.wanneer].every((v) => v.trim().length > 0)), JSON.stringify(r.find((x) => ![x.campagne, x.ingreep, x.waarom, x.verwachtEffect, x.risico, x.wanneer].every((v) => v.trim().length > 0))));
check("nooit 'Account' als object (K1)", !r.some((x) => /^account$/i.test(x.campagne.trim())));
check("het waarom van een verliespost komt uit de diagnose", /verliespost/.test(r.find((x) => x.campagne === ALFA)?.waarom ?? ""));
check("de meting na de piek (A-06: leerfase niet in de piek)", /na de piek/.test(r[0]?.wanneer ?? ""), r[0]?.wanneer);

// Zonder aanbevelingen: aangevuld tot het minimum uit de kandidaten.
const leeg = kiesActies({ aanbevelingen: [], diagnoses: D });
check("zonder stapacties toch minstens 3 acties uit de detectoren", leeg.rijen.length >= MIN_ACTIES, String(leeg.rijen.length));
// Veel aanbevelingen: hooguit vijf.
const veel = kiesActies({ aanbevelingen: Array.from({ length: 8 }, (_, i) => rec(`Campagne ${i}`, `Handeling ${i}`)), diagnoses: D, onbesprokenVerliesposten: onbesproken });
check(`hooguit ${MAX_ACTIES}, de rest staat in het lot`, veel.rijen.length === MAX_ACTIES && veel.lot.some((l) => /niet opgenomen/.test(l)));

// ── Het format zelf ──────────────────────────────────────────────────────────

const cijferregels = ["- november 2026: kosten 28.758, 80,6 conversies, conversiewaarde 3.861, ROAS 0,13.", "- ROAS valt binnen de spreiding van de 12 maanden ervoor."];
const md = renderKlantFormat({ cijferregels, diagnoses: D, acties: keuze, onbesprokenVerliesposten: onbesproken, blad });
const samenvatting = md.slice(0, md.indexOf(ACTIES_KOP));
const regels = samenvatting.split("\n").filter((x) => x.trim() && !x.startsWith("#"));
check("de samenvatting staat eerst", md.startsWith(SAMENVATTING_KOP));
check(`samenvatting hooguit ${MAX_SAMENVATTING_REGELS} regels`, regels.length <= MAX_SAMENVATTING_REGELS && regels.length >= 4, String(regels.length));
check("samenvatting: de verliesposten, en welke geen stap bespreekt", /Verliesposten .*Alfa.*geen stap bespreekt .*Alfa/.test(samenvatting), samenvatting);
check("samenvatting: de meting rood en de mix in Shopping, uit code", /Waardemeting onbruikbaar/.test(samenvatting) && /SHOPPING/.test(samenvatting));
check("samenvatting: het accounttype als aanname met vraag (GO7)", /Aanname: Het accounttype is niet ingesteld/.test(samenvatting));
check("de actietabel met de vaste kolommen", md.includes("| # | Campagne | Ingreep | Waarom | Verwacht effect | Risico | Wanneer |"));
check("de vragen aan de klant (welke acties primair, het doel)", md.includes(VRAGEN_KOP) && /primair/.test(md) && /doel/.test(md.slice(md.indexOf(VRAGEN_KOP))));
check("de diagnoses als bijlage, met id en regel", md.includes(DIAGNOSES_KOP) && /\| D1 \| A-03 \|/.test(md));
check("geen verwijzing blijft open staan ({A12} is ingevuld)", !/\{[A-Z]{1,3}\d+\}/.test(md), (md.match(/\{[A-Z]{1,3}\d+\}/g) ?? []).slice(0, 3).join(","));
check("geen valutateken buiten de valuta van het account", !/€/.test(md));

// De keuring van het rapport zoals de route het samenstelt: samenvatting eerst, binnen tien regels.
const rapport = [berekendBovenaan(["Dekking: 13 van 13 stappen met data.", md]), STAPPEN_KOP, "## Recommendations\n\nHandeling: iets"].join("\n\n");
const fouten = keurMaandrapport(rapport, { stappenZonderData: [], eisSamenvatting: true });
check("de keuring (K1-K12) keurt het format goed", fouten.length === 0, fouten.join(" | "));

console.log(`\n${passed} geslaagd, ${failed} gefaald`);
if (failed > 0) process.exit(1);
