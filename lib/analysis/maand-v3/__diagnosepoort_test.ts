// Test: de diagnosepoort van de maandanalyse (lib/analysis/maand-v3/diagnosepoort.ts).
// Draaien: tsx --tsconfig ./tsconfig.json lib/analysis/maand-v3/__diagnosepoort_test.ts
//
// De zinnen zijn die van de run van 8 december (foutenlijst #0, #1, #2, #83; review R6), met de
// klantnamen vervangen; de data is nep in dezelfde vorm (__lf_vorm.ts). Zonder de poort staan deze
// zinnen ongewijzigd in het rapport: "acuut" bij een maand op plaats 5 van 12, "krimpende zoekmarkt"
// bij een daling die in Shopping zit. Met een detector die de breuk bevestigt, blijven ze staan.

import { bouwFeitenblad } from "./feitenblad";
import { koppelDiagnoses, stelDiagnoses } from "./diagnose";
import { filterTekst, herstelLeerfase, onbesprokenVerliesposten, pasDiagnosepoortToe, poortOordeel, toetsZin, type DiagnosePoortRapport } from "./diagnosepoort";
import type { ParsedStepOutput } from "@/lib/analysis/monthly-structured";
import { keurMaandrapport } from "@/lib/analysis/maandrapport";
import { analyseerMaandreeks, BREUKWOORDEN, claimtBreuk, type MaandbronRij } from "@/lib/analysis/maandreeks";
import { DIAGNOSE_INSTRUCTIE } from "@/lib/prompts/monthly-v2";
import { ALFA, BETA, GAMMA, diagnoseContext, lfDiagnoseInvoer, lfInvoer } from "./__lf_vorm";

let passed = 0, failed = 0;
function check(naam: string, ok: boolean, detail = ""): void {
  if (ok) passed += 1;
  else { failed += 1; console.error(`  FAIL  ${naam}  ${detail}`); }
}

const blad = bouwFeitenblad(lfDiagnoseInvoer());
const uitslag = stelDiagnoses(blad, diagnoseContext());
koppelDiagnoses(blad, uitslag);
const oordeel = poortOordeel(uitslag.diagnoses);
check("LF: geen breuk bevestigd, geen markt", !oordeel.breukToegestaan && !oordeel.marktToegestaan);

// De zinnen van 8 december.
const ACUUT = "Daarmee is het account acuut verlieslatend.";
const MARKT9 = "Structurele stijging in klikprijzen in een krimpende zoekmarkt jaagt de mediakosten op.";
const MARKT13 = "Het is een krimpende markt waar positie wordt gekocht.";
const INSTORTING = "De ROAS is ingestort in november.";
const LEERFASE = "De budgetverlaging zette de campagne terug in de leerfase.";
const LEERDUUR = "De leerfase duurt 2 tot 4 weken.";
check("'acuut verlieslatend' zonder breukdetector: weg", toetsZin(ACUUT, oordeel) === "breuk_zonder_detector");
check("'ingestort' zonder breukdetector: weg", toetsZin(INSTORTING, oordeel) === "breuk_zonder_detector");
check("'krimpende zoekmarkt' terwijl Shopping de daling draagt: weg", toetsZin(MARKT9, oordeel) === "markt_zonder_typeontleding");
check("'krimpende markt waar positie wordt gekocht': weg", toetsZin(MARKT13, oordeel) === "markt_zonder_typeontleding");
// Specialist 8d (9 december, bindend): een budgetwijziging KAN een leerfase geven. "Terug in de leerfase" valt dus niet
// meer weg (was: leerfase_claim, A-09); zonder gemeten biedstatus wordt het "mogelijk terug in de leerfase".
check("'terug in de leerfase' door een budgetwijziging: geen weg-regel meer (8d)", toetsZin(LEERFASE, oordeel) === null);
{
  const hersteld: NonNullable<DiagnosePoortRapport["hersteld"]> = [];
  const t = filterTekst(LEERFASE, oordeel, [], { hersteld });
  check("+ zonder gemeten leerfase: 'mogelijk terug in de leerfase' (8d)", t === "De budgetverlaging zette de campagne mogelijk terug in de leerfase." && hersteld[0]?.regel === "leerfase_onbevestigd", t);
  const gemeten = filterTekst(`De budgetverlaging zette ${ALFA} terug in de leerfase.`, { ...oordeel, leerfaseGemeten: [ALFA] }, [], {});
  check("- met een gemeten leerfase voor die campagne blijft de zin ongewijzigd", gemeten === `De budgetverlaging zette ${ALFA} terug in de leerfase.`, gemeten);
  check("- een budgetwijziging die een leerfase KAN geven, blijft", toetsZin("Een budgetwijziging kan de leerfase starten.", oordeel) === null && herstelLeerfase("Een budgetwijziging kan terug in de leerfase zetten.") === null);
}
check("'de leerfase duurt 2 tot 4 weken': weg (A-09)", toetsZin(LEERDUUR, oordeel) === "leerfase_claim");
// Wat blijft staan.
check("een ontkende breuk blijft: 'geen acute breuk'", toetsZin("Er is geen acute breuk: november valt binnen de spreiding.", oordeel) === null);
check("een ontkende markt blijft: 'niet de markt'", toetsZin("Het is niet een krimpende markt, maar een daling in Shopping.", oordeel) === null);
check("een gewone zin blijft", toetsZin(`De daling zit in ${GAMMA}.`, oordeel) === null);

// Review B2: wat een ANDERE detector draagt, blijft staan. Op de LF-vorm is de aanboddiagnose (S-02)
// rood voor de Shopping-campagne en de meting (A-01) rood. Eerst haalde de poort deze twee zinnen weg,
// terwijl #36/#74 juist "de instorting van het Shopping-aanbod" vragen en de meetbevinding verplicht is.
check("LF: de aanboddiagnose is rood voor Gamma, de meting is rood", (oordeel.aanbodCampagnes ?? []).includes(GAMMA) && oordeel.metingRood === true);
const AANBODZIN = `Het aanbod van ${GAMMA} is ingestort terwijl het vertoningsaandeel steeg.`;
const MEETZIN = "De waarde per conversie wijst op een mogelijke meetbreuk; we vragen welke acties primair staan.";
check("een instorting van het aanbod van een campagne met rode S-02 blijft", toetsZin(AANBODZIN, oordeel) === null);
check("'de instorting van het Shopping-aanbod' blijft (S-02 rood)", toetsZin("De instorting van het Shopping-aanbod verklaart de daling.", oordeel) === null);
check("een meetbreuk als vermoeden blijft bij een rode meting", toetsZin(MEETZIN, oordeel) === null);
check("een meetbreuk als vraag blijft bij een rode meting", toetsZin("Is er in juli een trackingbreuk geweest?", oordeel) === null);
check("een meetbreuk als VASTSTELLING valt weg, ook bij een rode meting", toetsZin("In november was er een meetbreuk.", oordeel) === "breuk_zonder_detector");
check("'ingestort' over het ACCOUNT blijft weg, ook met S-02 rood", toetsZin(INSTORTING, oordeel) === "breuk_zonder_detector");
check("'ingestort' over een campagne zonder rode aanboddiagnose valt weg", toetsZin(`De ROAS van ${ALFA} is ingestort.`, oordeel) === "breuk_zonder_detector");
const zonderDetectoren = { breukToegestaan: false, marktToegestaan: false };
check("zonder rode meting en aanbod vallen dezelfde zinnen weg", toetsZin(AANBODZIN, zonderDetectoren) === "breuk_zonder_detector" && toetsZin(MEETZIN, zonderDetectoren) === "breuk_zonder_detector");
// Ontkenningen: één regel voor breuk en markt (review B2: "geen sprake van een breuk" werd weggehaald).
for (const zin of [
  "Er is geen sprake van een breuk: november valt binnen de spreiding.",
  "Het is niet van een trackingbreuk maar van een gewone schommeling.",
  "Dit is geen echte breuk.",
  "Er is geen sprake van een krimpende markt.",
]) check(`ontkend, blijft: "${zin}"`, toetsZin(zin, zonderDetectoren) === null);
check("claimtBreuk ziet een ontkende breuk niet als claim (ook K9)", !claimtBreuk("Er is geen sprake van een breuk.") && claimtBreuk("Er is sprake van een breuk."));
// De instructie noemt exact de woorden die de code weghaalt.
check("elk woord uit BREUKWOORDEN staat in DIAGNOSE_INSTRUCTIE", BREUKWOORDEN.every((w) => new RegExp(`(?:^|[\\s,(])${w}(?:[\\s,.)]|$)`).test(DIAGNOSE_INSTRUCTIE)), BREUKWOORDEN.filter((w) => !DIAGNOSE_INSTRUCTIE.includes(w)).join(","));
check("elk woord uit BREUKWOORDEN is voor de code een breukclaim", BREUKWOORDEN.every((w) => claimtBreuk(`Dat is ${w}.`)), BREUKWOORDEN.filter((w) => !claimtBreuk(`Dat is ${w}.`)).join(","));

// Met een bevestigde breuk en een brede daling blijven breuk- en markttaal staan.
const breedBevestigd = { breukToegestaan: true, marktToegestaan: true };
check("met bevestigde breuk blijft 'acuut'", toetsZin(ACUUT, breedBevestigd) === null);
check("met brede daling blijft 'krimpende markt'", toetsZin(MARKT13, breedBevestigd) === null);
check("de duur van de leerfase blijft altijd weg (A-09)", toetsZin(LEERDUUR, breedBevestigd) === "leerfase_claim");

// Per zin: de rest van de tekst blijft.
const weg: DiagnosePoortRapport["weg"] = [];
const tekst = filterTekst(`De kosten bleven gelijk. ${ACUUT} De conversies daalden in Shopping.`, oordeel, weg);
check("alleen de foute zin valt weg", tekst === "De kosten bleven gelijk. De conversies daalden in Shopping." && weg.length === 1, tekst);

// Op een stap: verslag, conclusie, logregels, oorzaak en actie.
const stap: ParsedStepOutput = {
  stepNumber: 9, stepName: "Geo", status: "KRITIEK",
  narrative: `${MARKT9} De Search-klikken stegen.`,
  log_entries: [ACUUT, "Geen opmerkingen."],
  findings: [{ step: 9, issue_cluster: "budget_pacing", entity_type: "campaign", entity_name: ALFA, metric: "cpc", current_value: null, previous_value: null, change_pct: null, severity: "medium", insight_type: "risk", is_seasonal: false, is_structural: true, cause: MARKT13, action_required: true } as unknown as ParsedStepOutput["findings"][number]],
  actions: [{ actie: "Verlaag het bod, want de markt kromp.", campagne: ALFA, deadline: "deze_maand", verwachte_impact: "Lagere CPC." }],
  step_conclusion: `${INSTORTING} Eerst de meting.`,
};
const uit = pasDiagnosepoortToe(stap, uitslag.diagnoses);
check("verslag: de marktzin weg, de rest staat", uit.stap.narrative === "De Search-klikken stegen.", uit.stap.narrative);
check("logregel met 'acuut' weg, de andere blijft", uit.stap.log_entries.length === 1 && uit.stap.log_entries[0] === "Geen opmerkingen.");
check("oorzaak van de bevinding weg (null)", uit.stap.findings[0].cause === null);
check("een actie die alleen een marktclaim is, valt weg", uit.stap.actions.length === 0);
check("conclusie: 'ingestort' weg, 'Eerst de meting.' blijft", uit.stap.step_conclusion === "Eerst de meting.", uit.stap.step_conclusion);
check("het rapport noemt elke weggevallen zin met zijn regel", uit.rapport.weg.length === 5 && uit.rapport.weg.every((w) => w.zin.length > 0), String(uit.rapport.weg.length));

// Een echte breuk (de focusmaand de laagste van twaalf en ver onder vorig jaar): de zin blijft.
const breukAccount = (lfInvoer().account as Record<string, unknown>[]).map((r) => (String(r.month).startsWith("2026-11") ? { ...r, conversions: 20, conversions_value: 1000 } : r));
const breukBlad = bouwFeitenblad({ ...lfInvoer(), account: breukAccount, campagnes: [] });
const breukUit = stelDiagnoses(breukBlad, diagnoseContext());
// "verlieslatend" is ook een prestatieoordeel: de zin blijft, met een bredere lens erachter (C8).
check("bevestigde breuk: 'acuut' blijft staan", pasDiagnosepoortToe({ ...stap, narrative: ACUUT, log_entries: [], findings: [], actions: [], step_conclusion: "" }, breukUit.diagnoses).stap.narrative.startsWith(ACUUT));

// K9 volgt de detector: binnen de spreiding houdt hij breuktaal tegen, met een bevestigde breuk niet.
const reeks = analyseerMaandreeks(lfInvoer().account as unknown as MaandbronRij[], "2026-11");
const k9 = (bevestigd?: boolean) => keurMaandrapport(`## Analyse\n\n${ACUUT}`, { stappenZonderData: [], maandreeks: reeks, breukBevestigd: bevestigd }).filter((f) => f.startsWith("K9"));
check("K9 zonder detector: breuktaal binnen de spreiding is een rapportfout", k9().length === 1);
check("K9 met een bevestigde breuk: geen rapportfout", k9(true).length === 0);

// #40: de verliesposten die geen stap noemt.
const stappen: ParsedStepOutput[] = [
  { ...stap, narrative: `Remarketing en ${BETA} vragen aandacht.`, log_entries: [], findings: [], actions: [], step_conclusion: "" },
];
const onbesproken = onbesprokenVerliesposten(uitslag.diagnoses, stappen);
check("#40: Alfa en de Shopping-campagne staan in geen stap", onbesproken.length === 2 && onbesproken.includes(ALFA) && onbesproken.includes(GAMMA), onbesproken.join(", "));
const besproken = onbesprokenVerliesposten(uitslag.diagnoses, [{ ...stappen[0], actions: [{ actie: "Ontleed de CPA.", campagne: ALFA, deadline: "deze_maand", verwachte_impact: "" }] }]);
check("een verliespost met een actie is besproken", besproken.length === 1 && besproken[0] === GAMMA, besproken.join(", "));

// Jury maandrun 11 december 2026, punt 9: "Desktop levert een gezonde ROAS van 2,13x" bij een rode meting.
{
  const rood = poortOordeel([{ id: "D1", regel: "A-01", detector: "meting", uitkomst: "rood", label: "x", toelichting: "", bewijs: [], zekerheid: "hoog",
    gevolgen: { verboden: ["geen_roas_advies"], verplicht: [], vragen: [], kandidaatActies: [] } }]);
  const groen = poortOordeel([{ id: "D1", regel: "A-01", detector: "meting", uitkomst: "groen", label: "x", toelichting: "", bewijs: [], zekerheid: "hoog",
    gevolgen: { verboden: [], verplicht: [], vragen: [], kandidaatActies: [] } }]);
  check("punt 9: 'een gezonde ROAS' bij een rode meting valt weg", toetsZin("DESKTOP levert een gezonde ROAS van 2,13x en verdient meer budget.", rood) === "roas_kwalificatie_bij_rode_meting");
  check("punt 9: 'het meest rendabele apparaat' ook", toetsZin("Desktop is het meest rendabele apparaat.", rood) === "roas_kwalificatie_bij_rode_meting");
  check("punt 9: 'de ROAS van zondag is sterk' ook", toetsZin("De ROAS op zondagmiddag is sterk.", rood) === "roas_kwalificatie_bij_rode_meting");
  check("punt 9 tegenvoorbeeld: bij een groene meting blijft hij staan", toetsZin("DESKTOP levert een gezonde ROAS van 2,13x.", groen) === null);
  check("punt 9 tegenvoorbeeld: een ontkenning of een zin over de meting blijft", toetsZin("Desktop heeft geen gezonde ROAS die we kunnen bewijzen.", rood) === null
    && toetsZin("Een gezonde ROAS is pas te lezen na de meetfix.", rood) === null, String(toetsZin("Desktop heeft geen gezonde ROAS die we kunnen bewijzen.", rood)));
}

console.log(`\n${passed} geslaagd, ${failed} gefaald`);
if (failed > 0) process.exit(1);
