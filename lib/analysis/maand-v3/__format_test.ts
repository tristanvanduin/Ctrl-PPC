// Test: het format bovenaan de maandanalyse (lib/analysis/maand-v3/format.ts).
// Draaien: tsx --tsconfig ./tsconfig.json lib/analysis/maand-v3/__format_test.ts
//
// De run van 8 december had geen vaste actievorm (geen wanneer, geen risico), herhaalde de acties
// vijf keer, en de twee grootste verliesposten (35% van de kosten) stonden nergens (#40, jury 4.10).
// Nep-data in de vorm van die run (__lf_vorm.ts). Zonder dit format staat er bovenaan alleen een
// lijst handelingen, en geen verliespost, geen meting en geen vraag.

import { bouwFeitenblad } from "./feitenblad";
import { DOELVRAAG, koppelDiagnoses, stelDiagnoses } from "./diagnose";
import {
  ACTIES_KOP, bronstatusRegel, KLANTVERSIE_KOP, cijferregelsVoorMeting, DIAGNOSES_KOP, kiesActies, MAX_ACTIES, MIN_ACTIES, NIET_DOEN_KOP, renderKlantFormat, STAPPEN_KOP, VRAGEN_KOP, WIE_MET_KLANT, WANNEER_KOP,
} from "./format";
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
// Eigenaar, vraag 7 (10 dec 2026), keuze C: herstellen wat kapot is NU; alleen het primair zetten van een nieuwe actie
// wacht op de piek (A-06: geen leerfase in de piek). Was: de hele meetactie "na de piek".
const meetKandidaten = D.find((d) => d.detector === "meting")?.gevolgen.kandidaatActies ?? [];
check("de meetfix nu; alleen het primair zetten na de piek (vraag 7)", r[0]?.wanneer === "nu" && meetKandidaten.some((k) => /primair zetten/.test(k.ingreep) && /na de piek/.test(k.wanneer)), `${r[0]?.wanneer} | ${meetKandidaten.map((k) => k.wanneer).join(" | ")}`);

// Zonder aanbevelingen: aangevuld tot het minimum uit de kandidaten.
const leeg = kiesActies({ aanbevelingen: [], diagnoses: D });
check("zonder stapacties toch minstens 3 acties uit de detectoren", leeg.rijen.length >= MIN_ACTIES, String(leeg.rijen.length));
// Veel aanbevelingen: hooguit vijf.
const veel = kiesActies({ aanbevelingen: Array.from({ length: 8 }, (_, i) => rec(`Campagne ${i}`, `Handeling ${i}`)), diagnoses: D, onbesprokenVerliesposten: onbesproken });
check(`hooguit ${MAX_ACTIES}, de rest staat in het lot`, veel.rijen.length === MAX_ACTIES && veel.lot.some((l) => /niet opgenomen/.test(l)));

// ── Het format zelf ──────────────────────────────────────────────────────────

const cijferregels = ["- november 2026: kosten 28.758, 80,6 conversies, conversiewaarde 3.861, ROAS 0,13.", "- ROAS valt binnen de spreiding van de 12 maanden ervoor."];
const md = renderKlantFormat({ cijferregels, diagnoses: D, acties: keuze, onbesprokenVerliesposten: onbesproken, blad });
// Jury maandrun 17 december 2026, verbeterpunt 10: de klantversie van één pagina staat bovenaan, dan de samenvatting.
// Jury maandrun 18 december 2026, verbeterpunt 3: de Samenvatting herhaalt "In het kort" niet meer; de samenvatting van het
// document is dus de kern bovenaan plus wat de Samenvatting daarna nog toevoegt (samen dezelfde regels als voorheen, één keer).
const samenvatting = `${md.slice(0, md.indexOf("**Wat we gaan doen**"))}\n${md.slice(md.indexOf(SAMENVATTING_KOP), md.indexOf(ACTIES_KOP))}`;
const regels = samenvatting.split("\n").filter((x) => x.trim() && !x.startsWith("#"));
check("de klantversie staat eerst, de samenvatting direct erna", md.startsWith(KLANTVERSIE_KOP) && md.indexOf(SAMENVATTING_KOP) > 0 && md.indexOf(SAMENVATTING_KOP) < md.indexOf(ACTIES_KOP));
check(`samenvatting hooguit ${MAX_SAMENVATTING_REGELS} regels`, regels.length <= MAX_SAMENVATTING_REGELS && regels.length >= 4, String(regels.length));
check("samenvatting: de verliesposten, en welke geen stap bespreekt", /verliesposten .*Alfa.*geen stap bespreekt .*Alfa/i.test(samenvatting), samenvatting);
// C14: de meting is de hoofddiagnose, de verliesposten de tweede.
// Jury maandrun 12 december 2026, punt 10: de klantversie heeft hoogstens vijf regels; de mix staat dan in de bijlage.
check("samenvatting: de meting rood (hoofddiagnose) bovenaan, de mix in Shopping in het document", /- Hoofddiagnose: waardemeting onbruikbaar/.test(samenvatting) && /SHOPPING/.test(md), samenvatting);
check("10: de klantversie heeft hoogstens vijf regels samenvatting", samenvatting.split("\n").filter((x) => x.startsWith("- ")).length <= 5, samenvatting);
check("10: de reden van de waarderegel herhaalt de hoofddiagnose niet", !/niet te vertrouwen \(waardemeting onbruikbaar/.test(samenvatting), samenvatting);
check("samenvatting: het accounttype als aanname met vraag (GO7)", /Aanname: Het accounttype is niet ingesteld/.test(samenvatting));
// Ronde 3: het meetvenster staat één keer in de kolomkop van Wanneer, niet in elke rij.
check("de actietabel met de vaste kolommen, met de laag (C2)", md.includes(`| # | Laag | Campagne | Ingreep | Waarom | Verwacht effect | Risico | ${WANNEER_KOP} | Wie |`));
// Review C-a, punt 9: /doel/ alleen ving ook "doelgroepen"; eis de doelvraag zelf.
check("de vragen aan de klant (welke acties primair, het doel)", md.includes(VRAGEN_KOP) && /primair/.test(md) && md.slice(md.indexOf(VRAGEN_KOP)).includes(DOELVRAAG));
// Ronde 3: zonder de regelcode (bureautaal), wel het nummer.
check("de diagnoses als bijlage, met nummer en zonder regelcode", md.includes(DIAGNOSES_KOP) && /\| D1 \| (?:rood|oranje|groen|niet beoordeeld) \|/.test(md) && !/\| D1 \| A-03 \|/.test(md));
check("geen verwijzing blijft open staan ({A12} is ingevuld)", !/\{[A-Z]{1,3}\d+\}/.test(md), (md.match(/\{[A-Z]{1,3}\d+\}/g) ?? []).slice(0, 3).join(","));
check("geen valutateken buiten de valuta van het account", !/€/.test(md));

// Review B2: bij een rode meting opent de samenvatting niet met ROAS (A-01: "geen ROAS als nieuws bij rood").
check("rode meting: geen ROAS-cijfer of ROAS-spreiding in de samenvatting", !/ROAS\s+[-\d]|ROAS valt/.test(samenvatting), samenvatting);
// Besluit eigenaar (13 december 2026): bij een rode meting gaat ook de conversiewaarde eruit; het aantal blijft.
check("rode meting: de maandcijfers blijven, zonder ROAS en zonder conversiewaarde", /kosten 28\.758, 80,6 conversies\./.test(samenvatting) && !/conversiewaarde 3\.861/.test(samenvatting), samenvatting);
// De lichten zijn de bron (vraag 1): de groene variant zet ze ook op groen.
const groen = D.map((d) => (d.detector === "meting" ? { ...d, uitkomst: "groen" as const, lichten: { telling: "groen" as const, waarde: "groen" as const, waardeTelt: true, actiesBekend: true } } : d));
const mdGroen = renderKlantFormat({ cijferregels, diagnoses: groen, acties: keuze, onbesprokenVerliesposten: onbesproken, blad });
check("tegenvoorbeeld: met een groene meting staat ROAS er wel", /ROAS 0,13/.test(mdGroen.slice(0, mdGroen.indexOf(ACTIES_KOP))));
check("cijferregelsVoorMeting: 'ROAS n.v.t.' gaat er ook uit", cijferregelsVoorMeting(["- x: kosten 1, ROAS n.v.t."], true)[0] === "- x: kosten 1.");
// Ontwerp 5.1/5.2 en jury 4.10: wie, wat we bewust niet doen, en de bronstatus.
check("de actietabel heeft een kolom Wie", md.includes(`| ${WANNEER_KOP} | Wie |`) && r.every((x) => x.wie.trim().length > 0));
check("de meting doet het bureau met de klant", r[0]?.wie === WIE_MET_KLANT, r[0]?.wie);
check("'Wat we nu bewust niet doen' uit de verboden: geen waardebieden, geen opschalen op de leadkolom", md.includes(NIET_DOEN_KOP) && /waardebieden/.test(md.slice(md.indexOf(NIET_DOEN_KOP))) && /Niet opschalen/.test(md.slice(md.indexOf(NIET_DOEN_KOP))));
check("de bronstatus staat onder wat we niet konden zien", /Bronnen: alle tabellen van het feitenblad volledig geladen\./.test(md));
check("een afgekapte bron staat in de bronstatus", /niet volledig geladen: ads_x/.test(bronstatusRegel({ ...blad, bronnen: [{ id: "B1", bron: "ads_x", niveau: "zoekterm", status: "afgekapt", tekst: "" }] } as typeof blad)));

// Review B2: de verboden van de diagnoses gelden ook voor de stapacties (niet alleen waardebieden).
const verboden = kiesActies({
  aanbevelingen: [
    rec(BETA, "Verhoog het dagbudget van Beta met 20%"),
    rec("Campagne Delta [BOF Exact]", "Stuur op ROAS en verhoog de ROAS van Delta"),
    rec("Remarketing #2", "Pauzeer Remarketing #2"),
  ],
  diagnoses: D,
});
check("budget verhogen op een campagne zonder kans (A-13): weg, met de regel", !verboden.rijen.some((x) => x.campagne === BETA) && verboden.lot.some((l) => /Beta/.test(l) && /A-13/.test(l)), verboden.lot.join(" | "));
// Vraag 1: bij een kapotte waarde en een goede telling heet het verbod geen_roas_per_maand (was geen_roas_advies).
check("sturen op ROAS bij een rode meting: weg", !verboden.rijen.some((x) => /ROAS/.test(x.ingreep)) && verboden.lot.some((l) => /geen_roas_(?:advies|per_maand)/.test(l)));
const remarketing = verboden.rijen.find((x) => x.campagne === "Remarketing #2");
check("waarom zonder diagnose: de herkomst, niet de beslisregel", !!remarketing && !/^Als /.test(remarketing.waarom) && /stap 13/.test(remarketing.waarom), remarketing?.waarom);
// Tegenvoorbeeld: zonder leads en met een kans mag opschalen.
const zonderVerbod = kiesActies({ aanbevelingen: [rec("Campagne X", "Verhoog het dagbudget van Campagne X")], diagnoses: [] });
check("tegenvoorbeeld: zonder verboden blijft budget verhogen staan", zonderVerbod.rijen.some((x) => x.campagne === "Campagne X"));

// De keuring van het rapport zoals de route het samenstelt: samenvatting eerst, binnen tien regels.
const rapport = [berekendBovenaan(["Dekking: 13 van 13 stappen met data.", md]), STAPPEN_KOP, "## Recommendations\n\nHandeling: iets"].join("\n\n");
const fouten = keurMaandrapport(rapport, { stappenZonderData: [], eisSamenvatting: true });
check("de keuring (K1-K12) keurt het format goed", fouten.length === 0, fouten.join(" | "));

console.log(`\n${passed} geslaagd, ${failed} gefaald`);
if (failed > 0) process.exit(1);
