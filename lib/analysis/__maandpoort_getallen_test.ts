// Punt 8 van de Google-doorlichting (december 2026): tegenstrijdige of niet-herleidbare getallen
// kwamen door de maandpoort.
//
// (a) De Google-maandprompt noemde 99 en 101 conversies, en spend 11100 naast een campagnetabel
//     die optelt tot 12000. Het blok "Doelstellingsstatus" rekende op november 2025, de rest op
//     november 2026: computeComparisonFacts zoekt de maand op maandnummer in een venster van
//     dertien maanden.
// (b) De finale laag meldde "Finale laag bevat een niet-herleidbaar getal" en
//     quality_gate_monthly_v2 slaagde ernaast. Nu herstelt de opbouw (zin weg) en blokkeert AC-20
//     op wat overblijft.
// (c) AC-01 telde stappen zonder data als uitgevoerd ("12/12").
//
// Draaien: tsx --tsconfig ./tsconfig.json lib/analysis/__maandpoort_getallen_test.ts

import { readFileSync } from "node:fs";
import { computeComparisonFacts, formatComparisonFacts } from "./comparison-facts";
import { accountRijenVoorVergelijking, maandLabelVoorPrompt } from "./monthly-prepared-context";
import {
  bouwFinaleGrond,
  gegrondeGetallenFinaleLaag,
  herstelFinaleGetallen,
  nietHerleidbareFinalePassages,
  draagtNietHerleidbaarGetal,
  type FinalSopRecommendation,
} from "./monthly-structured";
import { validateMonthlyAcceptance, buildMonthlyQualityGate, GEEN_DATA_MODEL } from "./monthly-acceptance";
import type { IssueCluster } from "./canonicalize";
import type { StepResult } from "./helpers";

let passed = 0, failed = 0;
function check(name: string, cond: boolean, detail = "") {
  if (cond) { passed++; console.log("  PASS  " + name); }
  else { failed++; console.log("  FAIL  " + name + "  " + detail); }
}

console.log("(a) Een bron voor de maandtotalen");
{
  // De rijen van demo-greentech in ads_account_monthly zoals ze op 6 december 2026 stonden: het
  // venster van de maandanalyse begint bij november 2025.
  const rij = (month: string, cost: number, conversions: number, conversions_value: number, clicks: number) => ({
    month, cost, conversions, conversions_value, clicks, impressions: clicks * 30,
    ctr: 0.03, avg_cpc: cost / clicks, conversion_rate: conversions / clicks, cost_per_conversion: cost / conversions,
  });
  const venster = [
    rij("2025-11-01", 11100, 99, 19430, 7000),
    rij("2025-12-01", 11050, 93, 18150, 7000),
    ...["2026-01", "2026-02", "2026-03", "2026-04", "2026-05", "2026-06", "2026-07"].map((m) => rij(`${m}-01`, 11000, 110, 21000, 7000)),
    rij("2026-08-01", 12000, 126, 24170, 7080),
    rij("2026-09-01", 11950, 125, 24250, 7080),
    rij("2026-10-01", 12050, 113, 21950, 7080),
    rij("2026-11-01", 12000, 101, 19610, 7260),
  ];
  const targets = Array.from({ length: 12 }, (_, i) => ({ month: i + 1, conversions: 188, revenue: 21373, adSpend: 11655 }));
  const facts = (rows: typeof venster) => computeComparisonFacts({
    accountData: rows, monthlyTargets: targets as never, kpiTargets: null, sectorBenchmarks: [], lastCompleteMonth: 11,
  });

  // Het tegenvoorbeeld zelf: zo kwam 99 in de prompt.
  const oud = facts(venster);
  check("tegenvoorbeeld: het hele venster geeft november 2025 (99)", oud.targetComparisons.find((c) => c.metric === "conversies")?.actual === 99);

  const rijen = accountRijenVoorVergelijking(venster, 2026, 11);
  check("het venster eindigt bij de analysemaand en heeft er twaalf", rijen.length === 12 && rijen[0].month === "2025-12-01" && rijen[11].month === "2026-11-01", rijen.map((r) => r.month).join(","));
  const nieuw = facts(rijen);
  const conv = nieuw.targetComparisons.find((c) => c.metric === "conversies");
  const spend = nieuw.targetComparisons.find((c) => c.metric === "spend");
  check("doelstellingsstatus op november 2026: 101 conversies", conv?.actual === 101, JSON.stringify(conv));
  check("en spend 12000, gelijk aan de som van de campagnetabel", spend?.actual === 12000, JSON.stringify(spend));
  const mom = nieuw.momComparisons.find((c) => c.metric === "conversies");
  check("MoM tegen oktober 2026 (113), zoals de KPI-keten", mom?.benchmark === 113, JSON.stringify(mom));

  const tekst = formatComparisonFacts(nieuw, `${maandLabelVoorPrompt(2026, 11)} (de geanalyseerde maand)`);
  check("de prompt noemt de periode van het blok", tekst.includes("nov 2026"), tekst.slice(0, 300));
  check("en geen 99 meer", !/\b99\b/.test(tekst) && /conversies: 101 vs maandtarget 188/.test(tekst), tekst);

  check("januari: het venster loopt over de jaargrens", accountRijenVoorVergelijking(
    [{ month: "2025-01-01" }, { month: "2025-02-01" }, { month: "2025-12-01" }, { month: "2026-01-01" }, { month: "2026-02-01" }], 2026, 1,
  ).map((r) => r.month).join(",") === "2025-02-01,2025-12-01,2026-01-01");

  // Beide plekken die het blok bouwen, gebruiken het venster.
  const route = readFileSync("app/api/analysis/monthly/route.ts", "utf8");
  const voorbereid = readFileSync("lib/analysis/monthly-prepared-context.ts", "utf8");
  const aanroepen = (bron: string) => (bron.match(/computeComparisonFacts\(\{\s*accountData:[^\n]*/g) ?? []);
  check("de route geeft computeComparisonFacts alleen het venster", aanroepen(route).length === 1 && aanroepen(route).every((a) => a.includes("accountRijenVoorVergelijking(")), aanroepen(route).join("\n"));
  check("de voorbereide context ook", aanroepen(voorbereid).length === 1 && aanroepen(voorbereid).every((a) => a.includes("accountRijenVoorVergelijking(")), aanroepen(voorbereid).join("\n"));
  check("de route zet de periode in de kop van het blok", /formatComparisonFacts\(comparisonFacts, `\$\{maandLabelVoorPrompt\(/.test(route));
}

console.log("\n(b) Een niet-herleidbaar getal in de finale laag wordt hersteld of blokkeert");
const cluster = (id: string, findings: Array<{ metric: string; current_value?: number; previous_value?: number; change_pct?: number }>) =>
  ({ cluster_id: id, findings }) as unknown as IssueCluster;
const clusters = [
  cluster("hoofd", [{ metric: "CPA", current_value: 381.82, previous_value: 283.33, change_pct: 34.8 }]),
  // Een tweede cluster van dezelfde run: zijn getallen zijn ook herleidbaar.
  cluster("cvr", [{ metric: "conversion_rate", current_value: 8.22, previous_value: 8.9, change_pct: -7.6 }]),
];
const allowed = gegrondeGetallenFinaleLaag(clusters);
const aanbeveling = (route: FinalSopRecommendation["route"], velden: Partial<FinalSopRecommendation>): FinalSopRecommendation => ({
  route, handeling: "Doe iets", object: "GRT | Search | NL", doel: "Doel.", meet_via: "CPA",
  voorwaarde: "Voorwaarde.", beslisregel: "Regel.", risico: "Risico.", ...velden,
});
{
  // De vaste voorwaarde die de code zelf schrijft. "CPA minimaal 7" las als een bedrag van € 7,
  // en zo droeg elke Google-maand van december de rode vlag zonder dat er iets verzonnen was.
  const vast = "Start pas nadat containment CPA minimaal 7 dagen stabiliseert.";
  check("een venster in dagen is geen meting", !draagtNietHerleidbaarGetal(vast, allowed));
  check("ook niet als bereik in weken", !draagtNietHerleidbaarGetal("Continueer alleen als CPA daalt binnen 1-2 weken.", allowed));
  check("een getal van een andere cluster van de run is herleidbaar", !draagtNietHerleidbaarGetal("De CVR daalde van 8,90% naar 8,22%.", allowed));
  // Zonder bron in de run is dit verzonnen; met de bronnen van meta_monthly 6 december niet (zie hieronder).
  check("een bedrag zonder bron in de run is niet herleidbaar", draagtNietHerleidbaarGetal("Opschaling tegen een bewezen CPA tussen €22,50 en €25,00.", allowed));

  // Opgeslagen finale aanbevelingen van demo-greentech (meta_monthly 6 december, monthly 5 december,
  // meta_monthly 1 september), met een herleidbare zin erbij.
  const recs = [
    aanbeveling("validation", { doel: "Bij herstel stijgt de gemeten CVR terug richting 2% en wordt de werkelijke CVR-daling gescheiden van de tracking-breuk." }),
    aanbeveling("containment", { doel: "Directe besparing van ca. €3.400 maandspend met eliminatie van verlieslatende conversies boven €70 CPA. De CPA steeg naar €381,82.", voorwaarde: vast }),
    // Hier zonder bron: in deze clusters staan € 22,50 en € 25,00 nergens.
    aanbeveling("recovery", { risico: "Opschaling van conversievolume tegen een bewezen CPA tussen €22,50 en €25,00." }),
  ];
  check("de opgeslagen tekst draagt niet-herleidbare getallen", nietHerleidbareFinalePassages(recs, allowed).length === 3, JSON.stringify(nietHerleidbareFinalePassages(recs, allowed)));
  const { recommendations: hersteld, hersteld: weg } = herstelFinaleGetallen(recs, allowed);
  check("na herstel is er niets niet-herleidbaars meer", nietHerleidbareFinalePassages(hersteld, allowed).length === 0, JSON.stringify(hersteld));
  check("de herstelde passages staan in de lijst, met route en veld", weg.length === 3 && weg.some((w) => w.startsWith("containment.doel: Directe besparing van ca. €3.400")), JSON.stringify(weg));
  check("een herleidbare zin in hetzelfde veld blijft staan", hersteld[1].doel === "De CPA steeg naar €381,82.", hersteld[1].doel);
  check("na 'ca.' wordt niet geknipt: geen halve zin over", !hersteld.some((r) => /\bca\.$/.test(r.doel)), hersteld[1].doel);
  check("een leeg veld krijgt de vaste tekst van de route, zonder getal", hersteld[0].doel.length > 20 && !/\d/.test(hersteld[0].doel), hersteld[0].doel);
  check("het risico valt terug op het routerisico", hersteld[2].risico.length > 20 && !/\d/.test(hersteld[2].risico), hersteld[2].risico);
  check("de vaste voorwaarde blijft ongemoeid", hersteld[1].voorwaarde === vast);
  check("een aanbeveling zonder vondst is ongewijzigd", JSON.stringify(herstelFinaleGetallen([recs[1]].map((r) => ({ ...r, doel: "De CPA steeg naar €381,82." })), allowed).recommendations[0]) === JSON.stringify({ ...recs[1], doel: "De CPA steeg naar €381,82." }));
}

console.log("\n(b) Herleidbaar is ook: oorzaak en stapverslag, met dezelfde metriek");
{
  // Review tweede ronde: met alleen de waarden van de bevindingen haalde het herstel op de
  // opgeslagen demo-uitvoer zinnen met echte metingen weg. Per geval de bron zoals hij in de
  // opgeslagen uitvoer staat (structured_monthly_v2 van demo-greentech).
  type Bev = { metric: string; current_value: number | null; previous_value: number | null; change_pct: number | null; cause: string | null };
  const bev = (metric: string, current_value: number | null, cause: string | null = null): Bev => ({ metric, current_value, previous_value: null, change_pct: null, cause });
  const stapMet = (narrative: string, verwachte_impact = "") => ({
    narrative, step_conclusion: "", findings: [],
    actions: verwachte_impact ? [{ actie: "Actie", campagne: null, deadline: "direct" as const, verwachte_impact }] : [],
  });

  // (1) meta_monthly 6 december: € 22,50 is de CPA van Lifestyle Video B (waarde), € 25,00 staat in de oorzaak van Static Banner C.
  const meta = bouwFinaleGrond({
    clusters: [cluster("lv", [{ metric: "CPA", current_value: 22.5 }])],
    findings: [bev("ROAS", 6, "Sterke CVR van 12,50% en lage CPA van €25,00 genereren stabiele marge zonder tekenen van verzadiging.")],
  });
  const metaRec = aanbeveling("containment", { handeling: "Verhoog het budgetaandeel van Lifestyle Video B en Static Banner C binnen de actieve ad sets.", doel: "Opschaling van conversievolume tegen een bewezen CPA tussen €22,50 en €25,00." });
  const metaH = herstelFinaleGetallen([metaRec], meta);
  check("meta 6 dec: de CPA's € 22,50 en € 25,00 zijn herleidbaar en blijven staan", metaH.hersteld.length === 0 && metaH.recommendations[0].doel === metaRec.doel, JSON.stringify(metaH));

  // (2) monthly (Google) 5 december: "richting 2%" is de CVR van voor de breuk, uit de oorzaak.
  const google = bouwFinaleGrond({ clusters: [], findings: [bev("Conversies", 99, "CVR halveerde van 2,00% naar 1,00% bij gelijkblijvend klikvolume.")] });
  const googleRec = aanbeveling("validation", { doel: "Bij herstel stijgt de gemeten CVR terug richting 2% en wordt de werkelijke CVR-daling gescheiden van de tracking-breuk." });
  check("google 5 dec: CVR terug richting 2% blijft (2,00% staat in de oorzaak)", herstelFinaleGetallen([googleRec], google).hersteld.length === 0);

  // (3) linkedin_monthly 1 september: € 1.560 staat in het verslag van stap 2.
  const linkedin = bouwFinaleGrond({ clusters: [], parsedSteps: [stapMet("GreenTech Gids Downloads met € 3.640 spend en GreenTech Productvideo met € 1.560 spend, beide met 0 leads.")] as never });
  check("linkedin 1 sep: de € 1.560 spend zonder leads blijft (stapverslag)", herstelFinaleGetallen([aanbeveling("containment", { doel: "Onmiddellijke eliminatie van € 1.560 aan inefficiënte spend en verlaging van de blended CPL." })], linkedin).hersteld.length === 0);

  // (4) microsoft_monthly 5 december: de segment-CPA's staan in stap 4, maar € 50 en € 410 alleen
  // in de verwachte impact van de actie waar het doel uit komt. Die grondt niets: anders grondt
  // elke projectie zichzelf. De hele zin gaat, want zonder de projectie is het geen zin meer.
  const microsoft = bouwFinaleGrond({
    clusters: [cluster("cpa", [{ metric: "CPA", current_value: 14.86 }])],
    parsedSteps: [stapMet(
      "Tuinbouw & Agri: 18 conversies, CPA €11,11 (-25,23% versus €14,86). Operations: 14 conversies, CPA €12,86.",
      "Verschuif €50 van de €410 profielspend: circa +4 conversies per maand.",
    )] as never,
  });
  const msRec = aanbeveling("containment", {
    handeling: "Zet in de actieve Search-campagnes de LinkedIn-industry 'Tuinbouw & Agri' op +20% bodmodificatie.",
    meet_via: "Conversies",
    doel: "Bij gelijkblijvende CPA's (€11,11 en €12,86) verschuift naar schatting €50 van de €410 profielspend naar deze twee segmenten: circa +4 conversies per maand zonder CPA-stijging boven €14,86.",
  });
  const msH = herstelFinaleGetallen([msRec], microsoft);
  check("microsoft 5 dec: de segment-CPA's zijn herleidbaar", !draagtNietHerleidbaarGetal("Bij gelijkblijvende CPA's (€11,11 en €12,86).", microsoft));
  check("maar de projectie € 50 van de € 410 niet: de zin gaat", msH.hersteld.length === 1 && nietHerleidbareFinalePassages(msH.recommendations, microsoft).length === 0, JSON.stringify(msH));
  // Tegenvoorbeeld: onder een opschaalhandeling las "Voorkomt extra schade" als het omgekeerde.
  check("de vervangtekst volgt de handeling (opschalen), niet de containment-route", !/schade/i.test(msH.recommendations[0].doel) && /Meer resultaat/.test(msH.recommendations[0].doel), msH.recommendations[0].doel);
  const metaZonderBron = herstelFinaleGetallen([metaRec], bouwFinaleGrond({ clusters: [] }));
  check("meta zonder bron: de vervangtekst onder 'Verhoog het budgetaandeel' zegt geen 'schade'", !/schade/i.test(metaZonderBron.recommendations[0].doel), metaZonderBron.recommendations[0].doel);
  const verlaag = herstelFinaleGetallen([aanbeveling("containment", { handeling: "Verlaag het dagbudget van campagne GreenTech Blog Traffic met 60%.", doel: "Directe besparing van ca. €3.400 maandspend." })], bouwFinaleGrond({ clusters: [] }));
  check("onder een afschaalhandeling: minder spend", /^Minder spend/.test(verlaag.recommendations[0].doel), verlaag.recommendations[0].doel);

  // Review tweede ronde, bevinding 2: een waarde van een ANDERE metriek grondt niets.
  const cpaEnCpc = bouwFinaleGrond({ clusters: [
    cluster("hoofd", [{ metric: "CPA", current_value: 30, previous_value: 28 }]),
    cluster("cpc", [{ metric: "CPC", current_value: 25 }]),
  ] });
  check("tegenvoorbeeld: 'CPA terug naar € 25' met alleen een CPC van € 25 is niet herleidbaar", draagtNietHerleidbaarGetal("CPA terug naar € 25.", cpaEnCpc));
  check("'CPC blijft onder € 25' wel", !draagtNietHerleidbaarGetal("CPC blijft onder € 25.", cpaEnCpc));
  check("'CPA terug naar € 28' wel (vorige waarde van de CPA)", !draagtNietHerleidbaarGetal("CPA terug naar € 28.", cpaEnCpc));
  check("een bedrag zonder metriek ernaast wordt op waarde getoetst", !draagtNietHerleidbaarGetal("Een besparing van € 25 per week.", cpaEnCpc));
  check("'€70 CPA': de metriek erna telt ook", draagtNietHerleidbaarGetal("Geen conversies boven €70 CPA.", bouwFinaleGrond({ clusters: [cluster("cpc", [{ metric: "CPC", current_value: 70 }])] })));

  // Review tweede ronde, bevinding 1: een metriekwaarde voor een tijdwoord is geen venster.
  const roas = bouwFinaleGrond({ clusters: [cluster("roas", [{ metric: "ROAS", current_value: 6.02 }])] });
  check("tegenvoorbeeld: 'ROAS 4,8 week op week' is niet herleidbaar", draagtNietHerleidbaarGetal("ROAS 4,8 week op week vasthouden.", roas));
  check("net als 'ROAS 4,8 houden'", draagtNietHerleidbaarGetal("ROAS 4,8 houden.", roas));
  check("'CPA € 7 dagen lang' is ook geen venster", draagtNietHerleidbaarGetal("CPA € 7 dagen lang vasthouden.", roas));
  check("een echt venster blijft er buiten", !draagtNietHerleidbaarGetal("Start pas nadat CPA minimaal 7 dagen stabiliseert; evalueer na 2-3 weken.", roas));
}

console.log("\n(b) AC-20 in de maandpoort");
function stap(n: number, naam: string, model = "model-x"): StepResult {
  return { stepNumber: n, stepName: naam, output: "tekst", model, tokensUsed: 0, saved: true, latencyMs: 0, retries: 0 };
}
{
  const basis = {
    narrativeSteps: [stap(1, "Account")], recommendations: [], tasks: [], coverage: [{} as never], findings: [],
    checkpointsRun: 0, expectedCheckpointCount: 0, stepCount: 1, deliverableMarkdown: "# Analyse",
  };
  const metRest = validateMonthlyAcceptance({
    ...basis,
    finalSop: { recommendations: [], tasks: [], qa_self_check: { niet_herleidbare_getallen: ["recovery.doel: CPA tussen €22,50 en €25,00."], herstelde_getallen: [] } },
  });
  const ac20 = metRest.criteria.find((c) => c.id === "AC-20");
  check("een overgebleven niet-herleidbaar getal: AC-20 faalt", ac20?.passed === false && ac20.detail.includes("€22,50"), JSON.stringify(ac20));
  const poort = buildMonthlyQualityGate({ stepValidations: [], acceptance: metRest });
  check("en quality_gate_monthly_v2 blokkeert, met de reden", poort.passed === false && poort.state === "blocked_acceptance" && poort.blocking_reasons.some((r) => r.startsWith("AC-20")), JSON.stringify(poort));

  const hersteld = validateMonthlyAcceptance({
    ...basis,
    finalSop: { recommendations: [], tasks: [], qa_self_check: { niet_herleidbare_getallen: [], herstelde_getallen: ["containment.doel: ca. €3.400"] } },
  });
  const h20 = hersteld.criteria.find((c) => c.id === "AC-20");
  check("hersteld: AC-20 slaagt en zegt wat eruit ging", h20?.passed === true && h20.detail.includes("€3.400") && hersteld.passed, JSON.stringify(h20));
  check("zonder zelfcontrole (oudere aanroepers) geen AC-20", !validateMonthlyAcceptance(basis).criteria.some((c) => c.id === "AC-20"));

  // Beide maandpaden in de route geven de zelfcontrole mee; anders draait AC-20 daar niet.
  const route = readFileSync("app/api/analysis/monthly/route.ts", "utf8");
  const finalSopArgs = route.match(/finalSop: \{ recommendations: structured\.final_sop\.recommendations[^\n]*/g) ?? [];
  check("beide aanroepen van validateMonthlyAcceptance geven qa_self_check mee", finalSopArgs.length === 2 && finalSopArgs.every((a) => a.includes("qa_self_check: structured.final_sop.qa_self_check")), finalSopArgs.join("\n"));
}

console.log("\n(c) AC-01 telt alleen stappen met data als uitgevoerd");
{
  // Tegenvoorbeeld: de Google-maand van 6 december, 8 van 13 stappen met data, AC-01 "13/13".
  const stappen = [
    stap(1, "Macro"), stap(2, "Campagnes"), stap(3, "Product Performance", GEEN_DATA_MODEL),
    stap(4, "Demand", GEEN_DATA_MODEL), stap(5, "Budget"),
  ];
  const basis = {
    narrativeSteps: stappen, recommendations: [], tasks: [], coverage: [{} as never], findings: [],
    checkpointsRun: 0, expectedCheckpointCount: 0, stepCount: 5,
    deliverableMarkdown: "Niet bekeken: Product Performance, Demand",
  };
  const ac01 = validateMonthlyAcceptance(basis).criteria.find((c) => c.id === "AC-01");
  check("de telling is 3/5 met data, niet 5/5", !!ac01 && ac01.detail.startsWith("3/5 stappen uitgevoerd met data"), ac01?.detail);
  check("de lege stappen staan erbij als niet uitgevoerd", !!ac01 && ac01.detail.includes("2 zonder data, niet uitgevoerd") && ac01.detail.includes("Product Performance"), ac01?.detail);
  check("lege stappen die benoemd zijn, laten de run niet vallen", ac01?.passed === true);
  const allesLeeg = validateMonthlyAcceptance({ ...basis, narrativeSteps: stappen.map((s) => ({ ...s, model: GEEN_DATA_MODEL })) }).criteria.find((c) => c.id === "AC-01");
  check("geen enkele stap met data: AC-01 faalt", allesLeeg?.passed === false && allesLeeg.detail.startsWith("0/5"), allesLeeg?.detail);
  const mist = validateMonthlyAcceptance({ ...basis, narrativeSteps: stappen.slice(0, 4) }).criteria.find((c) => c.id === "AC-01");
  check("een ontbrekende stap: AC-01 faalt en zegt het", mist?.passed === false && mist.detail.includes("1 stap(pen) ontbreken"), mist?.detail);
}

console.log(`\n${passed} geslaagd, ${failed} gefaald`);
if (failed > 0) process.exit(1);
