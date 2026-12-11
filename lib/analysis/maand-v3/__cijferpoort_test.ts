// Test: de cijferpoort van de maandanalyse (lib/analysis/maand-v3/cijferpoort.ts).
// Draaien: tsx --tsconfig ./tsconfig.json lib/analysis/maand-v3/__cijferpoort_test.ts
//
// De zinnen zijn die van de run van 8 december (foutenlijst GO4, GO5, GO10), met de klantnamen
// vervangen; de data is nep in dezelfde vorm (__lf_vorm.ts). Per zin: weigert de poort hem met de
// juiste regel, herstelt hij wat te herstellen is (en alleen dat), en laat hij goede zinnen staan.
// Zonder de poort komen al deze zinnen ongewijzigd in het rapport; elke check hieronder faalt dan.

import { bouwFeitenblad, zoekFeiten, type FeitenInvoer } from "./feitenblad";
import { vulVerwijzingenIn } from "./feit-render";
import { controleerCijfers } from "@/lib/eval/cijfercontrole";
import {
  beoordeelKern, cijferpoortSamenvatting, pasCijferpoortToe, splitsZinnen, stapAlsUitvoer, toetsBevindingGetallen, toetsTekst,
  EFFECT_ONBEKEND, KERN_MIN_ACTIES, type PoortRegel,
} from "./cijferpoort";
import type { ParsedStepOutput } from "@/lib/analysis/monthly-structured";
import type { Finding } from "@/lib/schema/analysis-schema";
import { ALFA, BETA, DELTA, GAMMA, lfInvoer } from "./__lf_vorm";

let passed = 0, failed = 0;
function check(naam: string, ok: boolean, detail = ""): void {
  if (ok) passed += 1;
  else { failed += 1; console.error(`  FAIL  ${naam}  ${detail}`); }
}

const blad = bouwFeitenblad(lfInvoer());
const hs = (t: string) => t.replace(/ /g, " ");
const toets = (zin: string) => {
  const u = toetsTekst(zin, blad);
  return { tekst: hs(u.tekst), uitkomst: u.zinnen[0]?.uitkomst, regels: u.zinnen.flatMap((z) => z.fouten.map((f) => f.regel)), u };
};
const heeftRegel = (regels: PoortRegel[], r: PoortRegel) => regels.includes(r);

// ── Zinnen splitsen ──────────────────────────────────────────────────────────

const zinnen = splitsZinnen("De CPA daalde t.o.v. oktober. Dat is 31,4% lager. ROAS 0.13x blijft laag!\n- Mobiel: CPA US$ 460,69. Klaar");
check("zinnen: afkortingen en decimalen knippen niet", zinnen.length === 5, JSON.stringify(zinnen));

// ── Goede zinnen blijven staan ───────────────────────────────────────────────

for (const zin of [
  `De CPA van ${ALFA} daalde met 31,4% ten opzichte van vorige maand.`,
  `${ALFA} heeft een CPA die 86,0% hoger ligt dan het accountgemiddelde.`,
  "De ROAS van het account daalde -95,7% maand op maand.",
  "Het account kostte in november US$ 28.758,10.",
  `In ${BETA} is de Search Impression Share gestegen naar 14,98%.`,
  "De duurste zoekterm zonder conversies is alpha leather sofa.",
  "Campagnes met meer dan 20% budgetverlies krijgen eerst een controle.",
  "Verlaag het bod op mobiel met 30% zodra de meting klopt.",
  `Verplaats 20% van het budget van ${GAMMA} naar ${BETA}.`,
  "Stel een bodaanpassing in van -40% voor de avond.",
]) {
  const r = toets(zin);
  check(`goed blijft goed: "${zin.slice(0, 60)}"`, r.uitkomst === "goed" && r.tekst === zin, `${r.uitkomst} ${r.regels.join(",")} -> ${r.tekst}`);
}
// De les van de evaluatieset: een juiste stijging mag niet sneuvelen.
const omhoog = toets("De conversies van het account stegen in november 15,4% maand op maand.");
check("een correcte stijging gaat door", omhoog.uitkomst === "goed", `${omhoog.uitkomst} ${omhoog.regels}`);

// ── Verkeerd label: herstellen op basis van het blad ─────────────────────────

// Jury e, foutenlijst #26: 86,0% is de afstand tot het accountgemiddelde, de CPA DAALDE 31,4%.
const kern = toets(`${ALFA} presteert ondergemiddeld afgelopen maand, waarbij CPA 86,0% stijgt ten opzichte van voorgaande maand.`);
check("86,0% 'stijgt t.o.v. voorgaande maand': label_mismatch", heeftRegel(kern.regels, "label_mismatch"), kern.regels.join(","));
check("hersteld naar de maandverandering, met de richting erbij", kern.uitkomst === "hersteld" && kern.tekst.includes("CPA 31,4% daalt ten opzichte van voorgaande maand"), kern.tekst);

// #26 andersom: de maandverandering verkocht als afstand tot het accountgemiddelde.
const andersom = toets(`Sinds dit moment presteert ${ALFA} 31,4% minder op CPA dan het accountgemiddelde.`);
check("31,4% 'minder dan het accountgemiddelde': label_mismatch", heeftRegel(andersom.regels, "label_mismatch"), andersom.regels.join(","));
check("hersteld naar +86,0% en 'meer'", andersom.uitkomst === "hersteld" && andersom.tekst.includes("86,0% meer op CPA dan het accountgemiddelde"), andersom.tekst);

// #29: dezelfde ROAS-daling als -95,82% (exact -95,68%).
const roas = toets("De ROAS van het account daalde -95,82% maand op maand.");
check("-95,82%: niet op het blad", heeftRegel(roas.regels, "getal_buiten_blad"), roas.regels.join(","));
check("hersteld naar -95,68% (zelfde schrijfwijze)", roas.uitkomst === "hersteld" && roas.tekst === "De ROAS van het account daalde -95,68% maand op maand.", roas.tekst);
// #29: de CPC als 23,4% in plaats van 23,6%.
const cpc = toets("Bij het account steeg de CPC 23,4% maand op maand.");
check("CPC 23,4% hersteld naar 23,6%", cpc.uitkomst === "hersteld" && cpc.tekst.includes("CPC 23,6%"), `${cpc.uitkomst} ${cpc.tekst}`);
// #23: de conversieratio van het platform (+43,1%) naast die van het blad (+40,0%).
const cvr = toets("Het account: Conversieratio stijgt Maand op Maand met 43,1%.");
check("CVR +43,1% (de tweede definitie) geweigerd en hersteld naar 40,0%", cvr.uitkomst === "hersteld" && cvr.tekst.includes("40,0%"), `${cvr.uitkomst} ${cvr.regels} ${cvr.tekst}`);
// Een verkeerde periode: het getal van november als oktober.
const periode = toets("In oktober kostte het account US$ 28.758,10.");
check("verkeerde periode hersteld naar oktober", periode.uitkomst === "hersteld" && periode.tekst.includes("28.217,45"), `${periode.uitkomst} ${periode.tekst}`);

// ── Verkeerde richting ───────────────────────────────────────────────────────

const richting = toets(`De CPA van ${ALFA} steeg met 31,4% ten opzichte van vorige maand.`);
check("'steeg' bij een daling: richting_mismatch", heeftRegel(richting.regels, "richting_mismatch"), richting.regels.join(","));
check("hersteld: 'daalde', getal blijft", richting.uitkomst === "hersteld" && richting.tekst.includes("daalde met 31,4%"), richting.tekst);
// #14, #22, #78: "verder gedaald naar 14,98%" terwijl de IS van 10,95% naar 14,98% STEEG.
const is = toets(`In ${BETA} is de Search Impression Share verder gedaald naar 14,98%.`);
check("IS 'verder gedaald naar' bij een stijging: richting_mismatch", heeftRegel(is.regels, "richting_mismatch"), is.regels.join(","));
check("hersteld naar 'gestegen naar 14,98%'", is.uitkomst === "hersteld" && is.tekst === `In ${BETA} is de Search Impression Share gestegen naar 14,98%.`, is.tekst);

// ── Niet te herstellen: de zin valt weg ──────────────────────────────────────

// #21, #77: alle vijf de getallen fout, twee richtingen omgekeerd.
const match = toets("EXACT heeft afgelopen maand een 5,2% hogere CTR, bij 42% vertoningen minder, met 38% klikken minder dan PHRASE.");
check("matchtypezin: geweigerd en weggelaten", match.uitkomst === "weg" && match.tekst === "", `${match.uitkomst} ${match.tekst}`);
// #29, #59: "accountgemiddelde van 361,82" naast een tweede getal dat nergens bij hoort.
const gem = toets("Search heeft een CPA van US$ 95,77 tegenover het accountgemiddelde van US$ 361,82.");
check("twee getallen naar hetzelfde feit: niet herstellen maar weglaten", gem.uitkomst === "weg", `${gem.uitkomst} ${gem.tekst}`);
// #33: "27,48 spend" voor een campagne van 1.001,71 (de som van twee zoektermen).
const spend = toets(`${DELTA} had in november een spend van US$ 27,48.`);
check("27,48 voor een campagne van 1.001,71: geweigerd", heeftRegel(spend.regels, "getal_buiten_blad"), spend.regels.join(","));
check("en niet 'hersteld' naar een getal dat iets anders zegt", spend.uitkomst === "weg", `${spend.uitkomst} ${spend.tekst}`);
// #18: een blok uit een venster van veertien maanden, zonder entiteit op het blad.
const zondag = toets("Zondag tussen 12:00 en 16:00 uur: US$ 31.740,95 omzet tegen US$ 2.711,64 kosten (ROAS 11,70x).");
check("uurblok met verzonnen sommen: weg, niet omgezet naar accounttotalen", zondag.uitkomst === "weg" && !zondag.tekst.includes("28.758"), `${zondag.uitkomst} ${zondag.tekst}`);
// Jury f: "de hoogste" over de term op plaats 6.
const rang = toets("De duurste zoekterm zonder conversies is zeta leather sectional.");
check("'duurste' over plaats 6: rangorde_onjuist en weg", heeftRegel(rang.regels, "rangorde_onjuist") && rang.uitkomst === "weg", `${rang.regels} ${rang.uitkomst}`);
check("de melding noemt de plaats en nummer 1", rang.u.zinnen[0]?.fouten.some((f) => /plaats 6/.test(f.uitleg) && /alpha leather sofa/.test(f.uitleg)) ?? false);
// Een verwijzing naar een id dat niet bestaat.
const onbekend = toets("De ROAS van het account was {A99999}.");
check("onbekende verwijzing: weg", heeftRegel(onbekend.regels, "onbekende_verwijzing") && onbekend.uitkomst === "weg");
// Mobiel tegen desktop als maandverandering (#62): met een genoemd apparaat en "MoM" is dat een fout label.
const mobiel = toets("MOBILE: CPA +86,4% MoM.");
check("mobiel tegen desktop als MoM: geweigerd", mobiel.uitkomst !== "goed", `${mobiel.uitkomst} ${mobiel.regels}`);

// ── Alleen de foute zin valt weg ─────────────────────────────────────────────

const alinea = toetsTekst(`De CPA van ${ALFA} daalde met 31,4% ten opzichte van vorige maand. ${DELTA} had een spend van US$ 27,48. Het account kostte in november US$ 28.758,10.`, blad);
check("in een alinea valt alleen de foute zin weg", hs(alinea.tekst) === `De CPA van ${ALFA} daalde met 31,4% ten opzichte van vorige maand. Het account kostte in november US$ 28.758,10.`, hs(alinea.tekst));
const regels = toetsTekst(`- ${DELTA}: spend US$ 27,48.\n- Het account kostte in november US$ 28.758,10.`, blad);
check("een weggevallen regel neemt zijn regeleinde mee, de rest blijft een eigen regel", hs(regels.tekst) === "- Het account kostte in november US$ 28.758,10.", JSON.stringify(regels.tekst));

// ── Verwijzingen: het model typt geen getal, de code vult in ─────────────────

const cpaMom = zoekFeiten(blad, { niveau: "campagne", naam: ALFA, campagne: null, metriek: "cpa", relatie: "mom", periode: "2026-11" })[0];
const ingevuld = vulVerwijzingenIn(`De CPA van ${ALFA} daalde {${cpaMom.id}}.`, blad).tekst;
check("een ingevulde verwijzing gaat door de poort", toetsTekst(ingevuld, blad).zinnen[0]?.uitkomst === "goed", ingevuld);
// Elke soort feit, ingevuld zoals de code hem invult, gaat door de poort (label en periode leesbaar).
const f1 = (v: Parameters<typeof zoekFeiten>[1]) => zoekFeiten(blad, v).find((f) => v.basis !== undefined || v.relatie !== "waarde" || !f.basis)!;
const acc = { niveau: "account" as const, naam: "account", periode: "2026-11" };
const aovAfstand = blad.perId.get(blad.spreiding.find((x) => x.metriek === "aov")!.afstandId!)!;
for (const [zin, id] of [
  [`De CPA van ${ALFA} ligt {ID}.`, f1({ niveau: "campagne", naam: ALFA, campagne: null, metriek: "cpa", relatie: "vs_gemiddelde", periode: "2026-11", basis: "account" }).id],
  ["De conversiewaarde van het account daalde {ID}.", f1({ ...acc, metriek: "waarde", relatie: "yoy" }).id],
  ["De waarde per conversie van het account ligt {ID}.", aovAfstand.id],
  [`${ALFA} nam {ID}.`, f1({ niveau: "campagne", naam: ALFA, campagne: null, metriek: "kosten", relatie: "aandeel", periode: "2026-11", basis: "account" }).id],
  ["De conversiewaarde van het account was {ID}.", f1({ ...acc, periode: "2025-11", metriek: "waarde", relatie: "waarde" }).id],
  ["De kosten van het account waren {ID}.", f1({ ...acc, periode: "2025-12..2026-11", metriek: "kosten", relatie: "waarde", basis: "som van 12 maanden" }).id],
  ["De ROAS van het account daalde {ID}.", f1({ ...acc, metriek: "roas", relatie: "mom" }).id],
] as Array<[string, string]>) {
  const tekst = vulVerwijzingenIn(zin.replace("ID", id), blad).tekst;
  const u = toetsTekst(tekst, blad);
  check(`ingevulde verwijzing gaat door: "${hs(tekst)}"`, u.zinnen[0]?.uitkomst === "goed", `${u.zinnen[0]?.uitkomst} ${u.zinnen[0]?.fouten.map((f) => `${f.regel} ${f.uitleg}`).join("; ")}`);
}
const verkeerdWoord = vulVerwijzingenIn(`De CPA van ${ALFA} steeg {${cpaMom.id}}.`, blad).tekst;
const vw = toetsTekst(verkeerdWoord, blad);
check("een verwijzing met het verkeerde werkwoord: niet goed", vw.zinnen[0]?.uitkomst !== "goed", `${vw.zinnen[0]?.uitkomst} ${hs(vw.tekst)}`);

// ── De getallen van een bevinding (#29, #33) ─────────────────────────────────

const bevinding = (over: Partial<Finding>): Finding => ({
  step: 1, issue_cluster: "efficiency_drop" as Finding["issue_cluster"], entity_type: "account", entity_name: "Account", metric: "ROAS",
  current_value: 0.13, previous_value: 3.11, change_pct: -95.82, severity: "high", insight_type: "risk", is_seasonal: false, is_structural: false,
  cause: null, action_required: true, ...over,
} as Finding);
const roasBev = toetsBevindingGetallen(bevinding({}), blad);
check("bevinding: change_pct -95,82 wordt -95,7 (maand op maand, van het blad)", roasBev.bevinding.change_pct === -95.7, String(roasBev.bevinding.change_pct));
check("en de vorige waarde van het blad", Math.abs((roasBev.bevinding.previous_value ?? 0) - 3.1077) < 0.001, String(roasBev.bevinding.previous_value));
const spendBev = toetsBevindingGetallen(bevinding({ entity_type: "campaign", entity_name: DELTA, metric: "Spend", current_value: 27.48, previous_value: null, change_pct: null }), blad);
check("bevinding: spend 27,48 van een campagne van 1.001,71 wordt 1.001,71", spendBev.bevinding.current_value === 1001.71, String(spendBev.bevinding.current_value));
const mobielBev = toetsBevindingGetallen(bevinding({ entity_type: "device", entity_name: "MOBILE", metric: "CPA", current_value: 460.69, previous_value: 247.11, change_pct: 86.4 }), blad);
check("bevinding: +86,4% bestaat als verschil met desktop en blijft", mobielBev.bevinding.change_pct === 86.4 && mobielBev.wijzigingen.length === 0, mobielBev.wijzigingen.join("; "));
const onbekendeBev = toetsBevindingGetallen(bevinding({ entity_type: "campaign", entity_name: "Bestaat Niet", metric: "Spend", current_value: 5 }), blad);
check("bevinding van een entiteit die het blad niet kent: ongemoeid", onbekendeBev.wijzigingen.length === 0 && onbekendeBev.bevinding.current_value === 5);
const cvrBev = toetsBevindingGetallen(bevinding({ metric: "conversion_rate", current_value: 0.0079, previous_value: 0.0055, change_pct: 43.1 }), blad);
check("bevinding: CVR als fractie, +43,1% wordt +40", cvrBev.bevinding.change_pct === 40 && Math.abs((cvrBev.bevinding.current_value ?? 0) - 0.0081) < 0.0001, `${cvrBev.bevinding.change_pct} ${cvrBev.bevinding.current_value} ${cvrBev.wijzigingen}`);

// ── Een hele stap ────────────────────────────────────────────────────────────

const stap = (over: Partial<ParsedStepOutput>): ParsedStepOutput => ({
  stepNumber: 1, stepName: "Macro & Portfolio Performance", narrative: "", log_entries: [], findings: [], status: "KRITIEK",
  actions: [], step_conclusion: "", ...over,
});
const s1 = pasCijferpoortToe(stap({
  narrative: `De CPA van ${ALFA} daalde met 31,4% ten opzichte van vorige maand. ${DELTA} had een spend van US$ 27,48.`,
  log_entries: [`${DELTA}: spend US$ 27,48.`, "Het account kostte in november US$ 28.758,10."],
  findings: [bevinding({ cause: `${GAMMA} haalde een ROAS van 11,70x. De ROAS van het account daalde -95,7% maand op maand.` })],
  actions: [
    { actie: `Controleer de feed van ${GAMMA}`, campagne: GAMMA, deadline: "deze_week", verwachte_impact: "Bespaart US$ 1.208 per maand." },
    { actie: `Pauzeer ${DELTA}: spend US$ 27,48 zonder resultaat`, campagne: DELTA, deadline: "direct", verwachte_impact: "Minder verlies." },
  ],
  step_conclusion: `${DELTA} had een spend van US$ 27,48.`,
}), blad);
check("stap: het verslag houdt de goede zin", hs(s1.stap.narrative) === `De CPA van ${ALFA} daalde met 31,4% ten opzichte van vorige maand.`, s1.stap.narrative);
check("stap: een foute logregel valt weg", s1.stap.log_entries.length === 1, JSON.stringify(s1.stap.log_entries));
check("stap: oorzaak van een bevinding zin voor zin", hs(s1.stap.findings[0].cause ?? "") === "De ROAS van het account daalde -95,7% maand op maand.", String(s1.stap.findings[0].cause));
check("stap: de getallen van de bevinding hersteld", s1.stap.findings[0].change_pct === -95.7);
check("stap: een verwachte impact zonder bron wordt 'niet te kwantificeren'", s1.stap.actions[0]?.verwachte_impact === EFFECT_ONBEKEND, s1.stap.actions[0]?.verwachte_impact);
check("stap: een actie waarvan de tekst wegvalt, valt weg", s1.stap.actions.length === 1, JSON.stringify(s1.stap.actions.map((a) => a.actie)));
// Review B1: geen poorttaal in het klantrapport; de weergave valt terug op het verslag.
check("stap: een conclusie zonder overgebleven zin is leeg (geen poorttaal in het rapport)", s1.stap.step_conclusion === "", s1.stap.step_conclusion);
check("rapport: tellingen", s1.rapport.weg >= 4 && s1.rapport.acties.voor === 2 && s1.rapport.acties.na === 1, JSON.stringify({ weg: s1.rapport.weg, acties: s1.rapport.acties }));
check("rapport: elke fout met regel-id en zin", s1.rapport.fouten.every((f) => !!f.regel && !!f.zin));
check("de stap terug als JSON in de vorm van de route", JSON.parse(stapAlsUitvoer(s1.stap)).top_3_findings.length === 1);

// ── De kern ──────────────────────────────────────────────────────────────────

const synthese = pasCijferpoortToe(stap({
  stepNumber: 13, stepName: "Hypotheses & Sprintplanning",
  narrative: `Het account kostte in november US$ 28.758,10. ${DELTA} had een spend van US$ 27,48. Zondag tussen 12:00 en 16:00 uur kostte US$ 2.711,64 (ROAS 11,70x).`,
  step_conclusion: `${DELTA} had een spend van US$ 27,48.`,
}), blad);
const kernUit = beoordeelKern({ synthese: synthese.rapport, stappen: [s1.rapport, synthese.rapport] });
check("kern: meer dan de helft van de synthese weg -> niet te redden", !kernUit.teRedden && kernUit.redenen.some((r) => /synthese/.test(r)), JSON.stringify(kernUit));
const goedeSynthese = pasCijferpoortToe(stap({ stepNumber: 13, narrative: "Het account kostte in november US$ 28.758,10.", step_conclusion: "De ROAS van het account daalde -95,7% maand op maand." }), blad);
const drieActies = pasCijferpoortToe(stap({ actions: [
  { actie: `Controleer de feed van ${GAMMA}`, campagne: GAMMA, deadline: "deze_week", verwachte_impact: "x" },
  { actie: `Bekijk de zoektermen van ${ALFA}`, campagne: ALFA, deadline: "deze_week", verwachte_impact: "x" },
  { actie: `Evalueer de biedstrategie van ${BETA}`, campagne: BETA, deadline: "deze_week", verwachte_impact: "x" },
] }), blad);
check("kern: een gave synthese met drie acties is te redden", beoordeelKern({ synthese: goedeSynthese.rapport, stappen: [drieActies.rapport] }).teRedden);
// Ontwerp 6.2: minder dan drie geldige acties is een kernfout, ook als er nog een paar over zijn.
const negentien = { ...drieActies.rapport, acties: { voor: 20, na: 2 } };
check(`kern: 2 van de 20 acties over (< ${KERN_MIN_ACTIES}) -> niet te redden`, !beoordeelKern({ synthese: goedeSynthese.rapport, stappen: [negentien] }).teRedden);
check("kern: gaf het model er zelf maar 2 en blijven ze, dan te redden", beoordeelKern({ synthese: goedeSynthese.rapport, stappen: [{ ...drieActies.rapport, acties: { voor: 2, na: 2 } }] }).teRedden);
const geenActies = pasCijferpoortToe(stap({ actions: [{ actie: `Verlaag de kosten van ${DELTA} (US$ 27,48)`, campagne: DELTA, deadline: "direct", verwachte_impact: "x" }] }), blad);
check("kern: alle acties weg -> niet te redden", !beoordeelKern({ synthese: goedeSynthese.rapport, stappen: [geenActies.rapport] }).teRedden);
const samenvatting = cijferpoortSamenvatting([s1.rapport, synthese.rapport], kernUit);
check("samenvatting voor de kwaliteitspoort", (samenvatting.kern as { teRedden: boolean }).teRedden === false && Array.isArray(samenvatting.stappen));

// ── Review B1: een getal van een andere entiteit, en een richting bij een afstand ──

// (a) 356,84 is de account-CPA; Beta zit op 95,77. cijfercontrole zegt "verkeerd gelabeld, geen kern".
const beta = toets(`De CPA van ${BETA} was US$ 356,84.`);
check("een getal van een andere entiteit: label_mismatch", heeftRegel(beta.regels, "label_mismatch"), `${beta.uitkomst} ${beta.regels}`);
check("hersteld naar het feit van de genoemde entiteit", beta.uitkomst === "hersteld" && beta.tekst.includes("95,77"), beta.tekst);
// (b) Fout #26 zonder de woorden "t.o.v. voorgaande maand": 86,0% is de afstand tot het account.
const steeg = toets(`De CPA van ${ALFA} steeg 86,0%.`);
check("'steeg' bij een afstand tot het gemiddelde, zonder labelwoord: niet goed", steeg.uitkomst !== "goed" && heeftRegel(steeg.regels, "label_mismatch"), `${steeg.uitkomst} ${steeg.regels}`);
// Maar "hoger dan" bij een afstand is goed, en "steeg" bij de maandverandering ook.
check("'hoger' bij de afstand blijft goed", toets(`${ALFA} heeft een CPA die 86,0% hoger ligt dan het accountgemiddelde.`).uitkomst === "goed");
check("'daalde' bij de maandverandering blijft goed", toets(`De CPA van ${ALFA} daalde 31,4%.`).uitkomst === "goed");

// ── Review B1: zwakke treffers ───────────────────────────────────────────────

// Een groter blad, zoals het echte (65.310 feiten): 150 advertentiegroepen in de vijf campagnes.
let zaad = 11;
const toeval = () => { zaad = (zaad * 1103515245 + 12345) % 2147483648; return zaad / 2147483648; };
const groepen: Array<Record<string, unknown>> = [];
for (let i = 0; i < 150; i++) {
  for (const maand of ["2026-10-01", "2026-11-01"]) {
    groepen.push({ month: maand, campaign_name: [ALFA, BETA, GAMMA, DELTA][i % 4], ad_group_name: `Groep ${i}`, cost: 20 + toeval() * 500, conversions: Math.round(toeval() * 8), conversions_value: toeval() * 900, clicks: 10 + Math.round(toeval() * 200), impressions: 300 + Math.round(toeval() * 5000) });
  }
}
const groot = bouwFeitenblad(lfInvoer({ advertentiegroepen: groepen }));
const proef = (maak: (x: string) => string) => {
  let goed = 0, raw = 0;
  for (let i = 0; i < 400; i++) {
    const x = (1 + toeval() * 90).toFixed(1).replace(".", ",");
    const zin = maak(x);
    if (toetsTekst(zin, groot).zinnen[0]?.uitkomst === "goed") goed += 1;
    if (controleerCijfers(zin, groot.register).getallen.some((g) => g.oordeel === "gevonden")) raw += 1;
  }
  return { goed, raw };
};
const stijging = proef((x) => `Dat is een stijging van ${x}%.`);
check("de proef heeft tanden: cijfercontrole alleen vindt veel willekeurige percentages", stijging.raw > 40, String(stijging.raw));
check("'Dat is een stijging van X%': hooguit 5% van 400 willekeurige X gaat door", stijging.goed <= 20, `${stijging.goed} van 400 (cijfercontrole alleen: ${stijging.raw})`);
const kostenMom = proef((x) => `De kosten stegen ${x}% maand op maand.`);
check("'De kosten stegen X% maand op maand' (het account): hooguit 5% gaat door", kostenMom.goed <= 20, `${kostenMom.goed} van 400 (cijfercontrole alleen: ${kostenMom.raw})`);
// Het juiste accountgetal, of een getal dat de code zelf invulde, gaat wel door.
const accKostenMom = zoekFeiten(groot, { niveau: "account", naam: "account", metriek: "kosten", relatie: "mom", periode: "2026-11" })[0];
const accTekst = `De kosten stegen ${Math.abs(accKostenMom.waarde).toFixed(1).replace(".", ",")}% maand op maand.`;
check("het juiste accountgetal zonder entiteit gaat door", toetsTekst(accTekst, groot).zinnen[0]?.uitkomst === "goed", accTekst);
const vers = bouwFeitenblad(lfInvoer());
const roasMomVers = zoekFeiten(vers, { niveau: "account", naam: "account", metriek: "roas", relatie: "mom", periode: "2026-11" })[0];
check("zonder metriek en entiteit, zelf getypt: niet goed", toetsTekst("Dat is -95,7% maand op maand.", vers).zinnen[0]?.uitkomst !== "goed");
const ingevuldeZin = vulVerwijzingenIn(`Dat is {${roasMomVers.id}}.`, vers).tekst;
check("dezelfde zin met een ingevulde verwijzing: goed", toetsTekst(ingevuldeZin, vers).zinnen[0]?.uitkomst === "goed", ingevuldeZin);

// Zonder entiteit in de tekst, maar met de entiteit van de bevinding of de campagne van de actie: dan
// telt het getal bij die entiteit (op 8 december: "Campagne converteert zeer efficiënt (CPA 95,77)").
const metContext = pasCijferpoortToe(stap({
  findings: [bevinding({ entity_type: "campaign", entity_name: BETA, metric: "CPA", current_value: 95.77, previous_value: null, change_pct: null, cause: "Campagne converteert zeer efficiënt (CPA US$ 95,77)." })],
  actions: [{ actie: "Verhoog het budget van deze campagne", campagne: BETA, deadline: "deze_week", verwachte_impact: "Meer conversies bij een CPA rond US$ 95,77." }],
}), vers);
check("de oorzaak van een bevinding telt bij de entiteit van de bevinding", (metContext.stap.findings[0].cause ?? "").includes("95,77"), String(metContext.stap.findings[0].cause));
check("de verwachte impact van een actie telt bij de campagne van de actie", metContext.stap.actions[0]?.verwachte_impact.includes("95,77") ?? false, metContext.stap.actions[0]?.verwachte_impact);
check("(zonder die context zou het getal als accountgetal wegvallen)", toetsTekst("Campagne converteert zeer efficiënt (CPA US$ 95,77).", vers).zinnen[0]?.uitkomst === "weg");
// Het zoeknetwerk heet in tekst "Search-netwerk": zonder alias was het een getal zonder entiteit.
const netwerkBlad = bouwFeitenblad(lfInvoer({ netwerken: [{ month: "2026-11-01", network_type: "SEARCH", campaign_name: ALFA, cost: 28149.73, conversions: 79, conversions_value: 3800, clicks: 9000, impressions: 400000 }] }));
check("'Het Search-netwerk kostte ...' telt bij het netwerk SEARCH", toetsTekst("Het Search-netwerk kostte in november US$ 28.149,73.", netwerkBlad).zinnen[0]?.uitkomst === "goed");

// ── Review B1: een afgekapte bron ────────────────────────────────────────────

// De route zag 300 van de zoekwoordrijen: EXACT november 9.526,61 op het blad, werkelijk 12.904,71.
const afgekaptInvoer: FeitenInvoer = lfInvoer({
  zoekwoorden: [
    { month: "2026-11-01", match_type: "EXACT", keyword_text: "alfa", impressions: 10000, clicks: 2000, cost: 9526.61, conversions: 25 },
    { month: "2026-11-01", match_type: "PHRASE", keyword_text: "gamma", impressions: 9407, clicks: 1656, cost: 6701.85, conversions: 20.85 },
  ],
  afgekapt: { zoekwoordtype: { bron: "ads_keyword_performance_monthly", geladen: 300, limiet: 300 } },
});
const afBlad = bouwFeitenblad(afgekaptInvoer);
const juist = toetsTekst("EXACT had in november US$ 12.904,71 kosten.", afBlad).zinnen[0];
check("afgekapt: het juiste getal wordt niet weggegooid", juist?.uitkomst === "goed", `${juist?.uitkomst} ${juist?.fouten.map((f) => f.regel)}`);
const deel = toetsTekst("EXACT had in november US$ 12.000,00 kosten.", afBlad).zinnen[0];
check("afgekapt: en niet 'hersteld' naar de som over een deel van de rijen", deel?.uitkomst !== "hersteld" && !(deel?.nieuw ?? "").includes("9.526"), `${deel?.uitkomst} ${deel?.nieuw}`);

// ── Review B1: getallen uit de tabellen van de route ─────────────────────────

// #30 is verworpen: 429,4% komt exact uit aggregate-adgroups.ts. De poort mag het dan niet weggooien.
const agDetail = {
  ad_group_name: "Groep Zeta", campaign_name: ALFA, months_with_data: 6, active_last_3m: true,
  avg_conversions_last_3m: 5.3, avg_conversions_prev_3m: 4.1, conversions_trend_pct: 29.3,
  avg_cpa_last_3m: 41.2, avg_cpa_prev_3m: 45, cpa_trend_pct: -8.4, avg_roas_last_3m: 2.1, avg_roas_prev_3m: 1.9, roas_trend_pct: 10.5,
  avg_cost_last_3m: 218.4, vs_campaign_avg_conversions_pct: 429.4, vs_campaign_avg_roas_pct: 8.2, vs_campaign_avg_cpa_pct: -12.5,
  has_breakpoint: false, breakpoint_month: null, performance_label: "overperformer" as const,
};
const agZin = `Groep Zeta in ${ALFA} haalt 429,4% meer conversies dan het campagnegemiddelde.`;
const zonderTabel = toetsTekst(agZin, bouwFeitenblad(lfInvoer({ advertentiegroepen: [{ month: "2026-11-01", campaign_name: ALFA, ad_group_name: "Groep Zeta", cost: 200, conversions: 5, conversions_value: 300, clicks: 50, impressions: 900 }] }))).zinnen[0];
check("(zonder de tabel op het blad viel het getal uit aggregate-adgroups weg)", zonderTabel?.uitkomst !== "goed", zonderTabel?.uitkomst);
const metTabel = bouwFeitenblad(lfInvoer({
  advertentiegroepen: [{ month: "2026-11-01", campaign_name: ALFA, ad_group_name: "Groep Zeta", cost: 200, conversions: 5, conversions_value: 300, clicks: 50, impressions: 900 }],
  advertentiegroepAggregatie: [agDetail],
}));
check("een getal uit aggregate-adgroups, letterlijk overgenomen, blijft goed", toetsTekst(agZin, metTabel).zinnen[0]?.uitkomst === "goed", JSON.stringify(toetsTekst(agZin, metTabel).zinnen[0]?.fouten));
check("ook de gemiddelde CPA over 3 maanden", toetsTekst(`Groep Zeta in ${ALFA} had een gemiddelde CPA van US$ 41,20 over de laatste 3 maanden.`, metTabel).zinnen[0]?.uitkomst === "goed");

// ── Review B1: valuta ────────────────────────────────────────────────────────

const euro = toets("Het account kostte in november €28.758,10.");
check("'€' op een USD-account: valutateken", heeftRegel(euro.regels, "valutateken"), euro.regels.join(","));
check("hersteld naar het teken van het account", euro.uitkomst === "hersteld" && euro.tekst.includes("US$") && !euro.tekst.includes("€"), euro.tekst);
const euroWoord = toets("Het account kostte in november 28.758,10 euro.");
check("'28.758,10 euro' op een USD-account: hersteld", euroWoord.uitkomst === "hersteld" && /US\$ 28\.758,10/.test(euroWoord.tekst) && !/euro/.test(euroWoord.tekst), euroWoord.tekst);
const onbekend2 = bouwFeitenblad(lfInvoer({ valuta: null }));
const zonderValuta = toetsTekst("Het account kostte in november €28.758,10.", onbekend2).zinnen[0];
check("een teken bij een onbekende valuta: weg met het teken, het getal blijft", zonderValuta?.uitkomst === "hersteld" && !/[€$]/.test(zonderValuta.nieuw ?? "") && (zonderValuta.nieuw ?? "").includes("28.758,10"), `${zonderValuta?.uitkomst} ${zonderValuta?.nieuw}`);

// ── Review B1: change_pct van een bevinding ──────────────────────────────────

// Een op hele procenten afgeronde YoY (-58, het blad: -58,4) werd de MoM (-95,7).
const yoyBev = toetsBevindingGetallen(bevinding({ change_pct: -58, previous_value: 0.32, cause: "De ROAS daalde jaar op jaar." }), blad);
check("bevinding: -58 met 'jaar op jaar' wordt -58,4 (YoY), niet -95,7 (MoM)", yoyBev.bevinding.change_pct === -58.4, `${yoyBev.bevinding.change_pct} ${yoyBev.wijzigingen}`);
check("met de waarde van november 2025 als vorige waarde", Math.abs((yoyBev.bevinding.previous_value ?? 0) - 0.3225) < 0.0005, String(yoyBev.bevinding.previous_value));
const yoyKaal = toetsBevindingGetallen(bevinding({ change_pct: -58, cause: null }), blad);
check("bevinding: -58 zonder label kiest het dichtstbijzijnde feit binnen de afronding (YoY)", yoyKaal.bevinding.change_pct === -58.4, String(yoyKaal.bevinding.change_pct));
const rollend = toetsBevindingGetallen(bevinding({ change_pct: -30, previous_value: 0.2, cause: null }), blad);
check("bevinding: een venster dat niet op het blad staat wordt leeg, niet stil een MoM", rollend.bevinding.change_pct === null && rollend.bevinding.previous_value === null, `${rollend.bevinding.change_pct} ${rollend.wijzigingen}`);

// ── Review B1: {X:kort} bestaat niet ─────────────────────────────────────────

const kort = toetsTekst(vulVerwijzingenIn(`De ROAS van het account daalde {${roasMomVers.id}:kort}.`, vers).tekst, vers);
check("{X:kort} wordt niet ingevuld en de poort weigert de zin (onbekende_verwijzing)", kort.zinnen[0]?.uitkomst === "weg" && kort.zinnen[0].fouten.some((f) => f.regel === "onbekende_verwijzing"), JSON.stringify(kort.zinnen[0]));

// ── Jury maandrun 11 december 2026, fout c: het accounttotaal bij één object ──
//
// De drie zinnen uit de run, geanonimiseerd: het accounttotaal (US$ 28.758,10 kosten, 9.915 klikken) bij één campagne
// en bij één advertentie, en de account-CPA (US$ 356,84) bij één product. Op de oude code ging de eerste naar het
// campagnecijfer "hersteld" (dan stond er "US$ 1.001,71 spend zonder conversies" terwijl die campagne 3 conversies had)
// en gingen de tweede en derde ongewijzigd door: advertentie en product kent het blad niet, dus las de poort hun
// getallen als accountcijfers.
{
  const camp = pasCijferpoortToe(stap({ findings: [bevinding({ entity_type: "campaign", entity_name: DELTA, metric: "Conversions", current_value: 0, previous_value: null, change_pct: null,
    cause: "Campagne realiseerde US$28.758,10 spend zonder conversies doordat de kosten naar een te brede doelgroep gingen." })] }), blad);
  check("fout c: het accounttotaal bij een campagne valt weg (geen herstel naar het campagnecijfer)", !camp.stap.findings[0].cause, String(camp.stap.findings[0].cause));
  check("fout c: met de reden 'accounttotaal'", camp.rapport.fouten.some((f) => f.regel === "label_mismatch" && /accounttotaal/.test(f.uitleg)), JSON.stringify(camp.rapport.fouten.map((f) => f.uitleg)));
  const ad = pasCijferpoortToe(stap({ findings: [bevinding({ entity_type: "ad", entity_name: `${ALFA} - Ad 100000000001`, metric: "CVR", current_value: 0, previous_value: null, change_pct: null,
    cause: "Nieuw ingezette sale-copy trok 9.915 klikken en US$ 28.758,10 spend aan zonder een enkele conversie te realiseren." })] }), blad);
  check("fout c: de accounttotalen bij één advertentie vallen weg", !ad.stap.findings[0].cause, String(ad.stap.findings[0].cause));
  const product = pasCijferpoortToe(stap({ findings: [bevinding({ entity_type: "product", entity_name: "Bank Omega, hoekmodel links", metric: "Conversions", current_value: 0.81, previous_value: null, change_pct: null,
    cause: "Product liet een stijging in conversies zien naar 0,81 met een CPA van US$ 356,84." })] }), blad);
  check("fout c: de account-CPA bij één product valt weg", !product.stap.findings[0].cause, String(product.stap.findings[0].cause));
  // Tegenvoorbeelden: het eigen cijfer van de campagne blijft, en een uitdrukkelijke vergelijking met het account ook.
  const eigen = pasCijferpoortToe(stap({ findings: [bevinding({ entity_type: "campaign", entity_name: DELTA, metric: "Spend", current_value: 1001.71, previous_value: null, change_pct: null,
    cause: "De campagne kostte in november US$ 1.001,71." })] }), blad);
  check("fout c tegenvoorbeeld: het eigen bedrag van de campagne blijft", hs(eigen.stap.findings[0].cause ?? "") === "De campagne kostte in november US$ 1.001,71.", String(eigen.stap.findings[0].cause));
  const vergelijk = pasCijferpoortToe(stap({ findings: [bevinding({ entity_type: "product", entity_name: "Bank Omega, hoekmodel links", metric: "CPA", current_value: null, previous_value: null, change_pct: null,
    cause: "De kosten per conversie liggen ruim boven het accountgemiddelde van US$ 356,84." })] }), blad);
  check("fout c tegenvoorbeeld: een vergelijking met het account bij een product blijft", !!vergelijk.stap.findings[0].cause, String(vergelijk.stap.findings[0].cause));
  // De ratio bij een genoemde campagne blijft herstelbaar (review B1 (a)): alleen een TOTAAL is nooit van één campagne.
  check("fout c: de CPA van het account bij een campagne wordt nog steeds hersteld", toets(`De CPA van ${BETA} was US$ 356,84.`).uitkomst === "hersteld");
}

// ── Review 11 december, B1: dezelfde drie zinnen op een blad zoals dat van de echte run ──
//
// Op de echte run kwamen ze er alle drie door, terwijl de test hierboven slaagde: (1) het blad had één land (US, dus
// land = account) en de herkenner las "US" in "US$" als dat land, zodat het accounttotaal een "landfeit" werd; (2) de
// niveaus advertentie en product waren afgekapt (limiet 100 en 200) en de poort sloeg elk getal bij een afgekapt object
// over vóór de objectregel; (3) het product stond wel op het blad (een bekende entiteit), met een ratio (CPA).
{
  const PRODUCT = "Bank Omega, hoekmodel links";
  const RMK = "Remarketing Sigma #2";
  const basis = lfInvoer();
  const echt = bouwFeitenblad({
    ...basis,
    campagnes: [...(basis.campagnes ?? []), { month: "2026-11-01", campaign_name: RMK, campaign_type: "DISPLAY", cost: 608.37, conversions: 0, conversions_value: 0, clicks: 410, impressions: 90000 }],
    landen: [
      { month: "2026-11-01", country_code: "US", cost: 28758.10, conversions: 80.59, conversions_value: 3860.86, clicks: 9915, impressions: 506094 },
      { month: "2026-10-01", country_code: "US", cost: 28217.45, conversions: 69.82, conversions_value: 87691.60, clicks: 12028, impressions: 610179 },
    ],
    advertenties: [{ month: "2026-11-01", ad_id: "100000000001", campaign_name: ALFA, cost: 721.63, clicks: 147, impressions: 3000, conversions: 0, conversions_value: 0 }],
    producten: [{ month: "2026-11-01", product_title: PRODUCT, campaign_name: GAMMA, cost: 288, conversions: 0.81, conversions_value: 900, clicks: 60, impressions: 4000 }],
    afgekapt: { advertentie: { bron: "ads_creative_performance", geladen: 100, limiet: 100 }, product: { bron: "ads_product_performance_monthly", geladen: 200, limiet: 200 } },
  } as FeitenInvoer);
  const opBlad = (f: Partial<Finding>) => pasCijferpoortToe(stap({ findings: [bevinding(f)] }), echt);
  const camp = opBlad({ entity_type: "campaign", entity_name: RMK, metric: "Conversies", current_value: 0, previous_value: null, change_pct: null,
    cause: "Campagne realiseerde US$28.758,10 spend zonder conversies doordat 100,0% van de kosten naar een te brede doelgroep ging." });
  check("B1: accounttotaal bij een campagne, letterlijk 'US$28.758,10', blad met één land: weg", !camp.stap.findings[0].cause, String(camp.stap.findings[0].cause));
  const ad = opBlad({ entity_type: "ad", entity_name: `${ALFA} - Ad 100000000001`, metric: "CVR", current_value: 0, previous_value: null, change_pct: null,
    cause: "Nieuw ingezette sale-copy trok 9.915 klikken en US$ 28.758,10 spend aan zonder een enkele conversie te realiseren." });
  check("B1: accounttotalen bij een advertentie uit een afgekapte bron: weg", !ad.stap.findings[0].cause, String(ad.stap.findings[0].cause));
  const prod = opBlad({ entity_type: "product", entity_name: PRODUCT, metric: "Conversies", current_value: 0.81, previous_value: null, change_pct: null,
    cause: "Product liet een stijging in conversies zien naar 0,81 met een CPA van US$ 356,84." });
  check("B1: account-CPA bij een bekend product uit een afgekapte bron: weg", !prod.stap.findings[0].cause, String(prod.stap.findings[0].cause));
  // "US$" is geen land: het accounttotaal is geen landfeit meer.
  check("B1: 'US' vlak voor '$' is geen entiteit", !controleerCijfers("Het kostte US$28.758,10.", echt.register).getallen[0]?.getal.entiteiten.includes("US"));
  // Tegenvoorbeelden op hetzelfde blad.
  const eigenAd = opBlad({ entity_type: "ad", entity_name: `${ALFA} - Ad 100000000001`, metric: "Clicks", current_value: 147, previous_value: null, change_pct: null,
    cause: "De advertentie trok 147 klikken en kostte US$ 721,63." });
  check("B1 tegenvoorbeeld: de eigen cijfers van de advertentie blijven", !!eigenAd.stap.findings[0].cause, String(eigenAd.stap.findings[0].cause));
  const land = opBlad({ entity_type: "country", entity_name: "United States", metric: "Spend", current_value: 28758.10, previous_value: null, change_pct: null,
    cause: "De Verenigde Staten namen US$ 28.758,10 en 80,59 conversies voor hun rekening." });
  check("B1 tegenvoorbeeld: het enige land onder zijn volle naam houdt de (gelijke) accounttotalen", !!land.stap.findings[0].cause && land.rapport.fouten.length === 0, JSON.stringify(land.rapport.fouten));
  // I3: een deel van het geheel.
  for (const [naam, f] of [
    ["conversies van de", { entity_type: "campaign", entity_name: DELTA, metric: "Conversions", current_value: 3, cause: `${DELTA} kreeg 3 van de 80,59 conversies.` }],
    ["kosten van de", { entity_type: "campaign", entity_name: DELTA, metric: "Spend", current_value: 1001.71, cause: `${DELTA} nam US$ 1.001,71 van de US$ 28.758,10 kosten voor zijn rekening.` }],
    ["klikken van de", { entity_type: "ad", entity_name: `${ALFA} - Ad 100000000001`, metric: "Clicks", current_value: 147, cause: "De advertentie trok 147 van de 9.915 klikken." }],
    ["out of", { entity_type: "campaign", entity_name: DELTA, metric: "Conversions", current_value: 3, cause: `${DELTA} drove 3 out of 80.59 conversions.` }],
  ] as const) {
    const u = opBlad({ ...f, previous_value: null, change_pct: null } as Partial<Finding>);
    check(`I3: een deel van het accounttotaal ("${naam}") blijft ongewijzigd`, hs(String(u.stap.findings[0].cause ?? "")) === f.cause && u.rapport.fouten.length === 0, `${u.stap.findings[0].cause} ${JSON.stringify(u.rapport.fouten)}`);
  }
}

console.log(`cijferpoort: ${passed} geslaagd, ${failed} gefaald`);
if (failed > 0) process.exit(1);
