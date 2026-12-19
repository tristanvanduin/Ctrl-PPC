// Test: de wijzigingslogica van de maandanalyse (jury maandrun 18 december 2026, verbeterpunt 9).
// Draaien: tsx --tsconfig ./tsconfig.json lib/analysis/maand-v3/__wijzigingen_1218_test.ts
//
// Drie fouten op de run van 18 december:
//   a. De filter las een actie als één geheel: stap 1 stelde voor "Evalueer het effect van de budgetverlaging van
//      1 december op <campagne A> en verhoog het dagbudget van <campagne B> stapsgewijs met maximaal 20%". Elke wijziging
//      werd aan elke campagnenaam in de tekst gekoppeld; "verhoog" las als het terugdraaien van de verlaging van A, en de
//      hele actie (de beste schaalactie, op B) verdween. Nu: per deelhandeling, en de richting van het werkwoord geldt
//      alleen voor de campagne direct erna.
//   b. Een doelwijziging (een lagere Doel-ROAS, kort voor de analyse) bestond niet als soort: geen tegenspraak met "verhoog de
//      tROAS", en in D7 viel hij weg achter tien budgetstappen.
//   c. "Evalueer ... op 2026-12-15" in een rapport van 18 december: een evaluatiedatum in het verleden wordt nu meteen
//      geëvalueerd met de dagcijfers.
// Tegenvoorbeelden van de vorige rondes blijven staan (sectional: routering, geen blokkade; budget verder omlaag is geen
// tegenspraak), en die van de les van 18 december: een budgetactie wordt nooit als doelwijziging gelezen. Verzonnen namen.

import { keurActie, type CampagneStrategie } from "@/lib/analysis/actiepoort";
import {
  eigenWijzigingen, evaluatiepuntOpDatum, splitsActie, tegenspraakMetWijziging, wijzigingTekst, type EigenWijziging,
} from "./recente-wijzigingen";
import { evaluatieSectie } from "./format";
import { bouwFeitenblad } from "./feitenblad";
import { koppelDiagnoses, stelDiagnoses, wijzigingsfeiten } from "./diagnose";
import { diagnoseContext as ctx, lfBlokCInvoer } from "./__lf_vorm";

let passed = 0, failed = 0;
function check(naam: string, ok: boolean, detail = ""): void {
  if (ok) passed += 1;
  else { failed += 1; console.error(`  FAIL  ${naam}  ${detail}`); }
}
const j = (x: unknown) => JSON.stringify(x);

const A = "Zoek - Merk Alfa [TOF Exact Match] 2025";
const B = "Zoek - Merk Beta [TOF Exact Match] 2025";
const PMAX = "Merk Gamma - PMax - Feed Only (US)";
const rij = (datetime: string, campaign_name: string, resource_type: string, change_type: string, nieuw: unknown, oud: unknown = {}, changed_fields = "") =>
  ({ change_datetime: datetime, campaign_name, resource_type, change_type, new_value: JSON.stringify(nieuw), old_value: JSON.stringify(oud), changed_fields });
const budget = (d: string, c: string, van: number, naar: number) => rij(d, c, "CAMPAIGN_BUDGET", "UPDATE", { campaignBudget: { amountMicros: String(naar * 1e6) } }, { campaignBudget: { amountMicros: String(van * 1e6) } }, "amountMicros");
const troas = (d: string, c: string, van: number, naar: number) => rij(d, c, "CAMPAIGN", "UPDATE", { campaign: { maximizeConversionValue: { targetRoas: naar } } }, { campaign: { maximizeConversionValue: { targetRoas: van } } }, "maximizeConversionValue.targetRoas");
const tcpa = (d: string, c: string, van: number, naar: number) => rij(d, c, "CAMPAIGN", "UPDATE", { campaign: { targetCpa: { targetCpaMicros: String(naar * 1e6) } } }, { campaign: { targetCpa: { targetCpaMicros: String(van * 1e6) } } }, "targetCpa.targetCpaMicros");

const RIJEN = [
  budget("2026-12-01T07:56:00Z", A, 410, 60),
  budget("2026-11-20T10:00:00Z", B, 70, 80),
  troas("2026-12-17T11:20:00Z", PMAX, 8, 6),
  tcpa("2026-12-10T09:00:00Z", B, 90, 120),
];
const W = eigenWijzigingen(RIJEN, { focusEind: "2026-11-30", vandaag: "2026-12-18" });

// ── b. Doelwijzigingen als soort ────────────────────────────────────────────────────────────────────────────────────

const roas = W.find((w) => w.campagne === PMAX);
check("doel: Doel-ROAS 8 -> 6 is doel_omlaag met van en naar", roas?.soort === "doel_omlaag" && roas.van === 8 && roas.naar === 6 && roas.doel === "roas", j(roas));
check("doel: in gewone taal 'Doel-ROAS van 8 naar 6'", !!roas && wijzigingTekst(roas) === "Doel-ROAS van 8 naar 6", roas ? wijzigingTekst(roas) : "");
const cpa = W.find((w) => w.campagne === B && w.soort.startsWith("doel"));
check("doel: Doel-CPA 90 -> 120 is doel_omhoog", cpa?.soort === "doel_omhoog" && cpa.van === 90 && cpa.naar === 120 && cpa.doel === "cpa", j(cpa));
const tegenDoel = tegenspraakMetWijziging({ handeling: `Verhoog de tROAS van ${PMAX} stapsgewijs naar 5,5`, campagne: PMAX }, W);
check("doel: 'verhoog de tROAS' na een verlaging van het doel is tegenspraak", tegenDoel?.wijziging.soort === "doel_omlaag", j(tegenDoel));
// Tegenvoorbeeld (les 18 december: budget werd doelverlaging): een budgetactie is nooit een doelactie.
check("tegenvoorbeeld: 'verhoog het dagbudget' na een doelverlaging is geen tegenspraak", tegenspraakMetWijziging({ handeling: `Verhoog het dagbudget van ${PMAX} met 20%`, campagne: PMAX }, W) === null);
check("tegenvoorbeeld: 'verlaag het dagbudget' na een doelverlaging is geen tegenspraak", tegenspraakMetWijziging({ handeling: `Verlaag het dagbudget van ${PMAX} met 20%`, campagne: PMAX }, W) === null);
check("tegenvoorbeeld: het doel verder omlaag (zelfde richting) is geen tegenspraak", tegenspraakMetWijziging({ handeling: `Verlaag de tROAS van ${PMAX} naar 4,5`, campagne: PMAX }, W) === null);

// ── a. Per deelhandeling, het werkwoord op de campagne erna ──────────────────────────────────────────────────────────

const STAP1 = `Evalueer het effect van de budgetverlaging van 1 december op Alfa TOF en verhoog het dagbudget van '${B}' stapsgewijs met maximaal 20%`;
const s = splitsActie({ handeling: STAP1, campagne: A }, W);
check("splitsen: twee deelhandelingen", s.delen.length === 2, j(s.delen.map((d) => d.tekst)));
check("splitsen: het evaluatiedeel wordt een evaluatiepunt voor A", s.tegenspraken.length === 1 && s.tegenspraken[0].wijziging.campagne === A, j(s.tegenspraken));
check("splitsen: de verhoging op B blijft als handeling", !!s.rest && /verhoog het dagbudget van 'Zoek - Merk Beta/i.test(s.rest) && !/Evalueer/.test(s.rest), String(s.rest));
check("splitsen: de rest gaat over B", s.campagne === B, String(s.campagne));
const strategieen: CampagneStrategie[] = [
  { naam: B, actief: true, strategie: "doel_cpa", doel: 120, dagbudget: 80 } as CampagneStrategie,
  { naam: A, actief: true, strategie: "max_conversies", doel: null, dagbudget: 60 } as CampagneStrategie,
];
const poort = keurActie({ handeling: STAP1, campagne: A }, { campagnes: strategieen, eigenWijzigingen: W });
check("actiepoort: de actie blijft (niet weg), alleen het deel op B", poort.uitkomst !== "weg" && !!poort.handeling && /Beta/.test(poort.handeling), j(poort));
check("actiepoort: met het concrete bedrag 80 naar 96 (+20%)", /80 naar 96 \(\+20%\)/.test(poort.handeling ?? ""), poort.handeling);
check("actiepoort: de campagne van de actie wordt B", poort.campagne === B, String(poort.campagne));
check("actiepoort: één evaluatiepunt voor A", (poort.evaluaties ?? []).length === 1 && poort.evaluaties![0].wijziging.campagne === A, j(poort.evaluaties));
// Het werkwoord geldt voor de campagne direct erna, niet voor elke naam in de zin.
check("werkwoord: 'verhoog B, nu A verlaagd is' spreekt A niet tegen", tegenspraakMetWijziging({ handeling: `Verhoog het budget van '${B}' met 15%, nu '${A}' is verlaagd`, campagne: B }, W) === null);
const twee = splitsActie({ handeling: `Verlaag het budget van '${B}' en verhoog het budget van '${A}'`, campagne: null }, W);
check("werkwoord: 'verlaag B en verhoog A': alleen het deel op A spreekt de verlaging van A tegen", twee.tegenspraken.length === 1 && twee.tegenspraken[0].wijziging.campagne === A && !!twee.rest && /Verlaag het budget van 'Zoek - Merk Beta/.test(twee.rest), j(twee));
// Tegenvoorbeelden van de vorige rondes (12 december): één handeling die de verlaging terugdraait, gaat helemaal weg.
const terug = keurActie({ handeling: `Verhoog het dagbudget van ${A} met 20%`, campagne: A }, { campagnes: strategieen, eigenWijzigingen: W });
check("tegenvoorbeeld 12 dec: het budget van A terug omhoog gaat weg, met evaluatiepunt", terug.uitkomst === "weg" && terug.regel === "draait_recente_wijziging_terug" && !!terug.evaluatie, j(terug));
check("tegenvoorbeeld 12 dec: budget verder omlaag is geen tegenspraak", tegenspraakMetWijziging({ handeling: `Verlaag het budget van ${A} verder`, campagne: A }, W) === null);
// Tegenvoorbeeld (18 december, tweede webshop): "Evalueer ... op A en stem uitsluitingen af ..." verliest het tweede deel niet.
const stem = splitsActie({ handeling: `Evalueer het effect van de budgetwijzigingen van december op ${A} en stem uitsluitingen af om overlap met ${B} in te dammen`, campagne: A }, W);
check("tegenvoorbeeld: het uitsluitingsdeel blijft als handeling naast het evaluatiepunt", stem.tegenspraken.length === 1 && /stem uitsluitingen af/i.test(stem.rest ?? ""), j(stem));
// Tegenvoorbeeld: een actie die ALLEEN een evaluatie is, blijft wat ze was (geen evaluatiepunt, geen weigering).
const alleenEval = keurActie({ handeling: `Evalueer het effect van de budgetverlaging op ${A}`, campagne: A }, { campagnes: strategieen, eigenWijzigingen: W });
check("tegenvoorbeeld: een losse evaluatie gaat door zoals vóór 18 december", alleenEval.uitkomst !== "weg" && !alleenEval.evaluaties, j(alleenEval));
// Tegenvoorbeeld: een campagnenaam met "en" erin wordt niet geknipt.
check("tegenvoorbeeld: 'en' binnen een naam knipt niet", splitsActie({ handeling: "Verhoog het budget van Tafels en Stoelen met 10%", campagne: "Tafels en Stoelen" }, W).delen.length === 1);

// ── c. Een evaluatiedatum in het verleden wordt meteen geëvalueerd ──────────────────────────────────────────────────

const t = tegenspraakMetWijziging({ handeling: `Verhoog het dagbudget van ${A} met 20%`, campagne: A }, W)!;
check("de evaluatiedatum van 1 december is 15 december", t.evaluatieOp === "2026-12-15", t.evaluatieOp);
const dag = (date: string, cost: number, conversions: number, conversions_value: number) => ({ date, campaign_name: A, cost, conversions, conversions_value, clicks: 10, impressions: 100 });
const DAGEN = [
  ...Array.from({ length: 14 }, (_, i) => dag(`2026-11-${String(17 + i).padStart(2, "0")}`, 400, 1, 3000)),
  ...Array.from({ length: 17 }, (_, i) => dag(`2026-12-${String(1 + i).padStart(2, "0")}`, 60, 0.2, 500)),
];
const nu = evaluatiepuntOpDatum(t, "2026-12-18", { dagRijen: DAGEN, valuta: "USD" });
check("verleden: geen 'op <datum in het verleden>' meer", !/\bop 2026-12-1[0-7]\b/.test(nu.evaluatie), nu.evaluatie);
check("verleden: de meting sinds de wijziging met de 14 dagen ervoor", !!nu.meting && /per dag/.test(nu.meting) && /14 dagen ervoor/.test(nu.meting), String(nu.meting));
check("verleden: kosten van 400 naar 60 per dag", /60/.test(nu.meting ?? "") && /400/.test(nu.meting ?? ""), String(nu.meting));
const toekomst = evaluatiepuntOpDatum(t, "2026-12-05", { dagRijen: DAGEN, valuta: "USD" });
check("tegenvoorbeeld: een evaluatiedatum in de toekomst blijft staan, zonder meting", toekomst.evaluatie === t.evaluatie && toekomst.meting === null, j(toekomst));
const zonderDagen = evaluatiepuntOpDatum(t, "2026-12-18", { dagRijen: [], valuta: "USD" });
check("verleden zonder dagcijfers: 'nu evalueren', geen datum in het verleden", /nu/.test(zonderDagen.evaluatie) && !/\bop 2026-12-15\b/.test(zonderDagen.evaluatie) && zonderDagen.meting === null, j(zonderDagen));
const sectie = evaluatieSectie([{ ...t, ...nu }]);
check("de sectie toont de meting", sectie.includes(nu.meting ?? "§"), sectie);

// ── D7: een doelwijziging valt niet weg achter tien budgetstappen ───────────────────────────────────────────────────

const veel = [
  ...Array.from({ length: 12 }, (_, i) => budget(`2026-12-${String(2 + i).padStart(2, "0")}T09:00:00Z`, B, 100 + i, 110 + i)),
  troas("2026-12-17T11:20:00Z", PMAX, 8, 6),
];
const wf = wijzigingsfeiten(veel, "USD");
check("D7: de doelwijziging staat op het blad, ook met twaalf budgetstappen", wf.some((w) => w.campagne === PMAX && /Doel-ROAS 800%/.test(w.soort) && /600%/.test(w.soort)), j(wf.map((w) => w.soort)));
const blad = bouwFeitenblad(lfBlokCInvoer());
const u = stelDiagnoses(blad, ctx({ wijzigingen: veel, vandaag: "2026-12-18" }));
koppelDiagnoses(blad, u);
const d7 = u.diagnoses.find((d) => d.detector === "wijzigingen");
const wDoel = (blad.wijzigingen ?? []).find((w) => w.campagne === PMAX);
check("D7: de toelichting noemt de doelwijziging van 17 december", !!d7 && !!wDoel && d7.toelichting.includes(`{${wDoel.id}}`), `${d7?.toelichting} | ${wDoel?.id}`);
// Tegenvoorbeeld van 17 december (review punt 1): de budgetstappen met bedrag blijven erin.
check("tegenvoorbeeld 17 dec: D7 noemt nog budgetstappen met bedrag", !!d7 && (blad.wijzigingen ?? []).filter((w) => /^budget van/.test(w.soort) && d7.toelichting.includes(`{${w.id}}`)).length >= 5, d7?.toelichting);

const leeg: EigenWijziging[] = [];
check("zonder wijzigingen: niets te splitsen, de handeling blijft", splitsActie({ handeling: STAP1, campagne: A }, leeg).tegenspraken.length === 0);

console.log(`wijzigingen 18 december: ${passed} geslaagd, ${failed} gefaald`);
if (failed > 0) process.exit(1);
