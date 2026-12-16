// Test: de actiepoort tegen recente eigen wijzigingen (jury maandrun 12 december 2026, fatale fout a; besluit eigenaar
// 13 december 2026, punt d).
// Draaien: tsx --tsconfig ./tsconfig.json lib/analysis/maand-v3/__recente_wijzigingen_test.ts
//
// De run adviseerde op "Nu" om de uitsluitingen 'sectional' en 'sectionals' te verwijderen, terwijl de klant die op
// 1 december (na de focusmaand) had toegevoegd, op dezelfde dag als een nieuwe campagne met "Sectional" in de naam en een
// budgetverlaging van 425 naar 65: routering, geen blokkade. Op de oude code ging de actie met alleen een voorwaarde door
// (evalueer_niet_opnieuw_adviseren) en zag de conflictdetector de uitsluitingen als stand van november. Verzonnen namen.

import { keurActie } from "@/lib/analysis/actiepoort";
import { draagtTerm, eigenWijzigingen, negatievenNaFocus, RECENT_DAGEN, tegenspraakMetWijziging } from "./recente-wijzigingen";
import { evaluatieSectie, EVALUEREN_KOP } from "./format";

let passed = 0, failed = 0;
function check(naam: string, ok: boolean, detail = ""): void {
  if (ok) passed += 1;
  else { failed += 1; console.error(`  FAIL  ${naam}  ${detail}`); }
}

const OUD = "Zoek - Merk Kappa [TOF Exact] 2025";
const NIEUW = "Zoek - Merk Kappa [Sectional Exact] Dec 2026";
const rij = (datetime: string, campaign_name: string, resource_type: string, change_type: string, new_value: unknown, old_value: unknown = {}) =>
  ({ change_datetime: datetime, campaign_name, resource_type, change_type, new_value: JSON.stringify(new_value), old_value: JSON.stringify(old_value) });
const RIJEN = [
  rij("2026-12-01T07:40:49Z", NIEUW, "CAMPAIGN_BUDGET", "CREATE", { campaignBudget: { amountMicros: "80000000" } }),
  rij("2026-12-01T07:56:19Z", OUD, "CAMPAIGN_BUDGET", "UPDATE", { campaignBudget: { amountMicros: "65000000" } }, { campaignBudget: { amountMicros: "425000000" } }),
  rij("2026-12-01T07:59:28Z", OUD, "CAMPAIGN_CRITERION", "CREATE", { campaignCriterion: { keyword: { matchType: "PHRASE", text: "sectional" }, negative: true } }),
  rij("2026-12-01T07:59:28Z", OUD, "CAMPAIGN_CRITERION", "CREATE", { campaignCriterion: { keyword: { matchType: "PHRASE", text: "sectionals" }, negative: true } }),
  // Een gewone (positieve) zoekwoordwijziging en een oude wijziging uit oktober tellen niet.
  rij("2026-12-02T09:00:00Z", OUD, "AD_GROUP_CRITERION", "CREATE", { adGroupCriterion: { keyword: { matchType: "EXACT", text: "sofa" } } }),
  rij("2026-10-03T09:00:00Z", OUD, "CAMPAIGN_BUDGET", "UPDATE", { campaignBudget: { amountMicros: "175000000" } }, { campaignBudget: { amountMicros: "150000000" } }),
];
const W = eigenWijzigingen(RIJEN, { focusEind: "2026-11-30", vandaag: "2026-12-12" });

check("de uitsluitingen van 1 december, met beide termen", W.some((w) => w.soort === "uitsluiting_toegevoegd" && w.campagne === OUD && w.termen.join() === "sectional,sectionals"), JSON.stringify(W));
check("routering: dezelfde dag als een nieuwe campagne met de term in de naam", W.find((w) => w.soort === "uitsluiting_toegevoegd")?.routering === NIEUW);
check("de budgetverlaging van 425 naar 65", W.some((w) => w.soort === "budget_omlaag" && w.van === 425 && w.naar === 65));
check("een positief zoekwoord en een wijziging van oktober tellen niet", !W.some((w) => w.termen.includes("sofa")) && !W.some((w) => w.datum < "2026-11-01"));
check("draagtTerm: meervoud tegen enkelvoud in de naam", draagtTerm(NIEUW, "sectionals") && !draagtTerm("Zoek - Merk Lambda", "sectional"));

// De actie van de run.
const ACTIE = `Verwijder de negatieve zoekwoorden 'sectional' en 'sectionals' op campagneniveau in ${OUD} om blokkade van exacte zoekwoorden op te heffen`;
const t = tegenspraakMetWijziging({ handeling: ACTIE, campagne: OUD }, W);
check("de actie draait de wijziging van 1 december terug", !!t && t.wijziging.soort === "uitsluiting_toegevoegd" && t.evaluatieOp === "2026-12-15", JSON.stringify(t));
check("het evaluatiepunt noemt de datum en de evaluatiedatum", /^Evalueer de wijziging van 2026-12-01 aan .* op 2026-12-15$/.test(t?.evaluatie ?? ""), t?.evaluatie);
const poort = keurActie({ handeling: ACTIE, campagne: OUD }, { campagnes: [], eigenWijzigingen: W });
check("de actiepoort: weg als actie, met het evaluatiepunt (was: door met een voorwaarde)", poort.uitkomst === "weg" && poort.regel === "draait_recente_wijziging_terug" && !!poort.evaluatie, JSON.stringify(poort));
check("budget terug omhoog spreekt de verlaging tegen", tegenspraakMetWijziging({ handeling: `Verhoog het dagbudget van ${OUD} met 20%`, campagne: OUD }, W)?.wijziging.soort === "budget_omlaag");
check("tegenvoorbeeld: een andere campagne raakt het niet", tegenspraakMetWijziging({ handeling: "Verwijder de uitsluiting 'sectional' in Zoek - Merk Lambda", campagne: "Zoek - Merk Lambda" }, W) === null);
check("tegenvoorbeeld: een actie in dezelfde richting (budget verder omlaag) is geen tegenspraak", tegenspraakMetWijziging({ handeling: `Verlaag het budget van ${OUD} verder`, campagne: OUD }, W) === null);
check("tegenvoorbeeld: zonder recente wijzigingen niets", tegenspraakMetWijziging({ handeling: ACTIE, campagne: OUD }, eigenWijzigingen(RIJEN, { focusEind: "2026-11-30", vandaag: "2026-11-30" }).filter((w) => w.datum <= "2026-11-30")) === null);
check(`recent = de laatste ${RECENT_DAGEN} dagen, ook binnen de focusmaand`, eigenWijzigingen([rij("2026-11-25T10:00:00Z", OUD, "CAMPAIGN", "UPDATE", { campaign: { status: "PAUSED" } })], { focusEind: "2026-11-30", vandaag: "2026-12-05" }).some((w) => w.soort === "gepauzeerd"));

// De stand van na de focusmaand: de conflictdetector mag de uitsluitingen van 1 december niet als november lezen.
const na = negatievenNaFocus(W, "2026-11-30");
check("de uitsluitingen van na de focusmaand", na.has(`${OUD.toLowerCase()}|sectional`) && na.has(`${OUD.toLowerCase()}|sectionals`) && na.size === 2, JSON.stringify([...na]));

// Het format: een eigen sectie met het evaluatiepunt, niet in de actietabel.
const sectie = evaluatieSectie([{ ...t!, voorgesteld: ACTIE }]);
check("het format: een sectie 'eerst evalueren' met de datum en de routering", sectie.startsWith(EVALUEREN_KOP) && /op 2026-12-15\./.test(sectie) && /routering naar een nieuwe campagne, geen blokkade/.test(sectie) && /dus nu niet/.test(sectie), sectie);

console.log(`\nrecente wijzigingen: ${passed} geslaagd, ${failed} gefaald`);
if (failed > 0) process.exit(1);
