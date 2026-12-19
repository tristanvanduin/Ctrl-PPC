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

import { budgetStapConcreet, keurActie, type CampagneStrategie } from "@/lib/analysis/actiepoort";
import {
  eigenWijzigingen, evaluatiepuntOpDatum, splitsActie, tegenspraakMetWijziging, wijzigingTekst, type EigenWijziging,
} from "./recente-wijzigingen";
import { evaluatieSectie } from "./format";
import { aanbevelingenMetLot } from "@/lib/analysis/maand-aanbevelingen";
import type { ParsedStepOutput } from "@/lib/analysis/monthly-structured";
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

// ── Review 18 december 2026: punten 1, 3, 4, 5 en 6, elk op de vorm van de drie accounts ──────────────────────────────
// De vorm van de webshop met de budgetverlaging (A omlaag, C zonder eigen wijziging), van de webshop met de doelverlaging
// (P: een lagere Doel-ROAS) en van de account met een net gepauzeerde campagne (R) en een net verhoogd budget (E).

const C = "Zoek - Merk Gamma [BOF Exact Match] 2025";
const P = "Merk Delta - PMax - Feed Only (US)";
const R = "Remarketing Epsilon.example";
const E = "Search - Lead Zeta.example";
const RIJEN2 = [
  budget("2026-12-01T07:56:00Z", A, 410, 60),
  troas("2026-12-17T11:20:00Z", P, 9, 6),
  rij("2026-12-16T09:00:00Z", R, "CAMPAIGN", "UPDATE", { campaign: { status: "PAUSED" } }, { campaign: { status: "ENABLED" } }, "status"),
  budget("2026-12-13T08:00:00Z", E, 140, 180),
];
const W2 = eigenWijzigingen(RIJEN2, { focusEind: "2026-11-30", vandaag: "2026-12-18" });
const strat2: CampagneStrategie[] = [
  { naam: A, actief: true, strategie: "max_conversies", doel: null, dagbudget: 60 } as CampagneStrategie,
  { naam: C, actief: true, strategie: "max_conversies", doel: null, dagbudget: 120 } as CampagneStrategie,
  { naam: P, actief: true, strategie: "doel_roas", doel: 6, dagbudget: 300 } as CampagneStrategie,
  { naam: R, actief: false, strategie: "max_conversies", doel: null, dagbudget: 40 } as CampagneStrategie,
  { naam: E, actief: true, strategie: "doel_cpa", doel: 80, dagbudget: 180 } as CampagneStrategie,
];
const namen2 = strat2.map((x) => x.naam);
const keur2 = (handeling: string, campagne: string | null) => keurActie({ handeling, campagne }, { campagnes: strat2, eigenWijzigingen: W2 });

// Punt 1: B (hier C) heeft zelf geen wijziging en het model zette campagne = A. Het deel op C krijgt C en het dagbudget van C.
const p1 = keur2(`Evalueer de verlaging op ${A} en verhoog het budget van ${C} met 20%`, A);
check("punt 1: het deel op een campagne zonder eigen wijziging krijgt die campagne", p1.campagne === C, j(p1));
check("punt 1: met het dagbudget van die campagne (120 naar 144), niet dat van A", /van 120 naar 144 \(\+20%\)/.test(p1.handeling ?? "") && !/van 60 naar/.test(p1.handeling ?? ""), p1.handeling);
check("punt 1: A wordt een evaluatiepunt", (p1.evaluaties ?? []).length === 1 && p1.evaluaties![0].wijziging.campagne === A, j(p1.evaluaties));
// Noemt de rest een andere campagne dan die van het deel, dan geen bedrag (welk budget bedoeld is, is niet zeker).
const p1b = keur2(`Evalueer de verlaging op ${A} en verhoog het budget van ${C} met 20% ten koste van ${E}`, A);
check("punt 1: een rest met een tweede campagne krijgt geen bedrag", !!p1b.handeling && !/dagbudget van/.test(p1b.handeling), p1b.handeling);
// Tegenvoorbeeld (vorige ronde, webshop 1): het jurygeval met campagne = de campagne van het tweede deel blijft goed.
const p1c = keur2(`Evalueer het effect van de budgetverlaging van 1 december op ${A} en verhoog het dagbudget van ${C} stapsgewijs met maximaal 20%`, C);
check("tegenvoorbeeld: met campagne = C blijft het deel op C met het bedrag van C", p1c.campagne === C && /van 120 naar 144/.test(p1c.handeling ?? ""), j(p1c));

// Punt 5: een voorbereidende stap is geen evaluatie van een wijziging die hij niet noemt.
const p5 = keur2(`Controleer de conversiemeting van ${A} en verhoog daarna het budget van ${C} met 20%`, A);
check("punt 5: 'Controleer de conversiemeting van A' wordt geen evaluatiepunt (de actie blijft heel)", p5.uitkomst !== "weg" && !p5.evaluaties && !p5.handeling, j(p5));
const p5b = splitsActie({ handeling: `Bekijk de zoektermen van ${A} en sluit irrelevante termen uit`, campagne: A }, W2, namen2);
check("punt 5: 'Bekijk de zoektermen van A' blijft in de handeling", p5b.tegenspraken.length === 0 && /Bekijk de zoektermen/.test(p5b.rest ?? ""), j(p5b));
const p5c = splitsActie({ handeling: `Controleer de conversiemeting van ${A} en verhoog het budget van ${A} met 10%`, campagne: A }, W2, namen2);
check("punt 5: de meetcontrole blijft, de verhoging van A wordt het evaluatiepunt (terugdraaien)", /Controleer de conversiemeting/.test(p5c.rest ?? "") && p5c.tegenspraken.length === 1 && /verhoogt een budget/.test(p5c.tegenspraken[0].reden), j(p5c));
// Tegenvoorbeeld: een evaluatie die de wijziging noemt (de datum, het budget, "het effect van") blijft een evaluatiepunt.
for (const ev of [`Evalueer de wijziging van 2026-12-01 op ${A}`, `Evalueer het effect van 1 december op ${A}`, `Beoordeel het nieuwe budget van ${A}`]) {
  const x = splitsActie({ handeling: `${ev} en verhoog het budget van ${C} met 10%`, campagne: A }, W2, namen2);
  check(`tegenvoorbeeld: "${ev.slice(0, 32)}..." blijft een evaluatiepunt`, x.tegenspraken.length === 1 && x.delen[0].evaluatie && x.campagne === C, j(x.delen));
}

// Punt 4: een deel zonder eigen naam erft de campagne van het deel ervoor (de weglating).
const p4 = keur2(`Monitor de ROAS van ${P} dagelijks en verhoog het tROAS-doel stapsgewijs naar 7`, P);
check("punt 4: 'verhoog het tROAS-doel' na 'Monitor de ROAS van P' spreekt de doelverlaging van P tegen", (p4.evaluaties ?? []).some((e) => e.wijziging.campagne === P && e.wijziging.soort === "doel_omlaag"), j(p4));
check("punt 4: het tROAS-deel blijft geen actie", !/tROAS-doel/.test(p4.handeling ?? "") || p4.uitkomst === "weg", j(p4));
const p4alleen = keur2(`Verhoog de tROAS-doelstelling van ${P} stapsgewijs naar 6,5`, P);
check("punt 4: de vorm van de jury (alleen 'verhoog de tROAS-doelstelling') gaat weg met evaluatiepunt", p4alleen.uitkomst === "weg" && p4alleen.regel === "draait_recente_wijziging_terug", j(p4alleen));
// Tegenvoorbeeld: een tweede deel met een eigen naam erft niets.
const p4b = splitsActie({ handeling: `Monitor de ROAS van ${P} dagelijks en verhoog het budget van ${C} met 10%`, campagne: P }, W2, namen2);
check("tegenvoorbeeld: een deel met een eigen naam erft niets (geen tegenspraak)", p4b.tegenspraken.length === 0 && p4b.delen[1].campagne === C, j(p4b.delen));
// Tegenvoorbeeld (les 18 december): het budget van P omhoog na een doelverlaging is geen tegenspraak, ook met erfenis.
const p4c = splitsActie({ handeling: `Monitor de ROAS van ${P} dagelijks en verhoog het dagbudget met 10%`, campagne: P }, W2, namen2);
check("tegenvoorbeeld: een budgetdeel dat P erft, is geen doelactie", p4c.tegenspraken.length === 0, j(p4c.tegenspraken));

// In de eindlaag: blijft na het evaluatiepunt alleen "Monitor de ROAS van P" over, dan geen aanbeveling die met "Monitor"
// begint (dat gooide eerder de kwaliteitspoort van de eindlaag om); het deel op C in p1 wordt wel een aanbeveling op C.
const eindStappen = [{ stepNumber: 4, stepName: "x", narrative: "", log_entries: [], findings: [], status: "OP SCHEMA", step_conclusion: "", actions: [
  { actie: `Monitor de ROAS van ${P} dagelijks en verhoog het tROAS-doel stapsgewijs naar 7`, campagne: P, verwachte_impact: "" },
  { actie: `Evalueer de verlaging op ${A} en verhoog het budget van ${C} met 20%`, campagne: A, verwachte_impact: "" },
] }] as unknown as ParsedStepOutput[];
const eind = aanbevelingenMetLot(eindStappen, { stappenZonderData: [], campagnes: namen2, keurActie: (a) => keurActie(a, { campagnes: strat2, eigenWijzigingen: W2 }) });
check("eindlaag: geen aanbeveling 'Monitor ...' na het evaluatiepunt van P", !eind.aanbevelingen.some((a) => /^monitor/i.test(a.handeling)) && eind.loten.some((l) => /alleen een evaluatie over/.test(l.lot)), JSON.stringify(eind));
check("eindlaag: het deel op C wordt een aanbeveling op C met het bedrag van C", eind.aanbevelingen.some((a) => a.object === C && /van 120 naar 144/.test(a.handeling)), JSON.stringify(eind.aanbevelingen));

// Punt 6: een campagnenaam vóór het werkwoord.
check("punt 6: 'Voor E: verlaag het budget met 20%' spreekt de verhoging van E tegen", tegenspraakMetWijziging({ handeling: `Voor ${E}: verlaag het budget met 20%`, campagne: null }, W2, namen2)?.wijziging.campagne === E);
check("punt 6: 'E: budget verlagen naar 150' ook", tegenspraakMetWijziging({ handeling: `${E}: budget verlagen naar 140`, campagne: null }, W2, namen2)?.wijziging.soort === "budget_omhoog");
// Tegenvoorbeeld: een naam na het werkwoord gaat voor op een naam ervoor.
check("tegenvoorbeeld: 'Net als bij E: verlaag het budget van C' slaat op C (geen tegenspraak)", tegenspraakMetWijziging({ handeling: `Net als bij ${E}: verlaag het budget van ${C} met 20%`, campagne: null }, W2, namen2) === null);
// De derde accountvorm: een net gepauzeerde campagne weer aanzetten, naast een ander deel.
const pR = keur2(`Activeer ${R} opnieuw en verhoog het budget van ${C} met 10%`, R);
check("derde vorm: 'Activeer R' na een pauze wordt een evaluatiepunt, het deel op C blijft", (pR.evaluaties ?? []).some((e) => e.wijziging.campagne === R) && pR.campagne === C && /van 120 naar 132/.test(pR.handeling ?? ""), j(pR));

// Punt 3: alleen een percentage dat bij het budget hoort.
for (const [t, verwacht] of [
  ["Verhoog het budget zolang de ROAS boven 350% blijft", null],
  ["Verhoog het budget zolang Search Lost IS (Budget) boven 30% ligt", null],
  ["Verhoog het budget; de CTR is 4,5% en stijgt", null],
  ["Verhoog het budget met 15% zolang de ROAS boven 350% blijft", "75 naar 86,25"],
  ["Verhoog het dagbudget stapsgewijs met maximaal 20%", "75 naar 90"],
  ["Geef deze campagne 10% meer budget en verhoog zo het volume", "75 naar 82,5"],
  ["Verlaag het budget met 20%", "75 naar 60"],
] as const) {
  const uit = budgetStapConcreet(t, 75);
  check(`punt 3: "${t.slice(0, 44)}"`, verwacht === null ? uit === t : uit.includes(`dagbudget van ${verwacht}`), uit);
}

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

// Review 18 december 2026, punt 11: met twaalf pauzes en een doelwijziging staan er nog steeds budgetstappen met bedrag in D7
// (de les van 17 december), en de doelwijziging (de les van 18 december) ook.
const pauzes = [
  ...Array.from({ length: 12 }, (_, i) => rij(`2026-12-${String(2 + i).padStart(2, "0")}T10:00:00Z`, `Campagne Pauze ${i + 1}.example`, "CAMPAIGN", "UPDATE", { campaign: { status: "PAUSED" } }, { campaign: { status: "ENABLED" } }, "status")),
  ...Array.from({ length: 5 }, (_, i) => budget(`2026-12-${String(2 + i).padStart(2, "0")}T09:00:00Z`, B, 100 + i, 120 + i)),
  troas("2026-12-17T11:20:00Z", PMAX, 8, 6),
];
const blad2 = bouwFeitenblad(lfBlokCInvoer());
const u2 = stelDiagnoses(blad2, ctx({ wijzigingen: pauzes, vandaag: "2026-12-18" }));
koppelDiagnoses(blad2, u2);
const d7b = u2.diagnoses.find((d) => d.detector === "wijzigingen");
const budgetIds = (blad2.wijzigingen ?? []).filter((w) => /^budget van/.test(w.soort)).map((w) => w.id);
check("punt 11: naast twaalf pauzes staan er minstens vier budgetstappen op het blad", budgetIds.length >= 4, j((blad2.wijzigingen ?? []).map((w) => w.soort)));
check("punt 11: en minstens vier in de toelichting van D7", !!d7b && budgetIds.filter((id) => d7b.toelichting.includes(`{${id}}`)).length >= 4, d7b?.toelichting);
const doel2 = (blad2.wijzigingen ?? []).find((w) => w.campagne === PMAX);
check("tegenvoorbeeld 18 dec: de doelwijziging staat er ook", !!d7b && !!doel2 && d7b.toelichting.includes(`{${doel2.id}}`), d7b?.toelichting);
check("de toelichting blijft binnen het maximum", !!d7b && (d7b.toelichting.match(/\{W\d+\}/g) ?? []).length <= 10, d7b?.toelichting);

const leeg: EigenWijziging[] = [];
check("zonder wijzigingen: niets te splitsen, de handeling blijft", splitsActie({ handeling: STAP1, campagne: A }, leeg).tegenspraken.length === 0);

console.log(`wijzigingen 18 december: ${passed} geslaagd, ${failed} gefaald`);
if (failed > 0) process.exit(1);
