// Sectorbenchmark: eenheid, richting en de search/shopping-metrieken.
// Draaien: tsx --tsconfig ./tsconfig.json lib/analysis/__sectorbenchmark_test.ts
//
// ── WAAROM DEZE TEST BESTAAT ────────────────────────────────────────────────
//
// computeComparisonFacts zette de CTR en conversieratio van de klant (een breuk, live mediaan
// 0,0245) naast benchmark_sectors (procenten, mediaan 1,2 tot 11). Elke echte klant kreeg zo
// "ruim onder sectorgemiddelde", en de prompt eist dat het model dat label letterlijk overneemt.
// ctr_search, ctr_shopping, avg_cpc_search en avg_cpc_shopping vielen op `default: continue` en
// verdwenen zonder melding. En bij avg_cpc loopt de reeks in de tabel van goedkoop naar duur, zodat
// vrijwel elke CPC "top 10% van de sector" heette.
//
// De rijen hieronder zijn letterlijk overgenomen uit benchmark_sectors (SELECT op 6 december 2026),
// met de eenheden zoals ze daar staan, en de klantmaand is die van demo-greentech in
// ads_account_monthly (november 2026).

import {
  computeComparisonFacts,
  formatComparisonFacts,
  labelBenchmark,
  type CampagneTypeRij,
} from "./comparison-facts";

let passed = 0, failed = 0;
function check(name: string, cond: boolean, detail = "") {
  if (cond) { passed++; console.log("  PASS  " + name); }
  else { failed++; console.log("  FAIL  " + name + "  " + detail); }
}

// benchmark_sectors, sector ecommerce_mid_ticket (de terugval voor ecommerce-accounts zonder
// sector), live. PostgREST levert numeric soms als string; de functie moet beide slikken.
const MID_TICKET = [
  { metric: "ctr_search", low: "2.0", median: "4.5", high: "7.5", top10: "11.0" },
  { metric: "ctr_shopping", low: "0.4", median: "0.9", high: "1.6", top10: "2.8" },
  { metric: "conversion_rate", low: "1.0", median: "2.5", high: "4.5", top10: "7.0" },
  { metric: "roas", low: "2.0", median: "3.68", high: "6.0", top10: "9.0" },
  { metric: "cpa", low: "40.0", median: "20.0", high: "12.0", top10: "7.0" },
  { metric: "avg_cpc_search", low: "1.0", median: "2.0", high: "3.5", top10: "5.5" },
  { metric: "avg_cpc_shopping", low: "0.2", median: "0.45", high: "0.8", top10: "1.3" },
];

// benchmark_sectors, sector leadgen_generiek, live: de generieke ctr en avg_cpc.
const LEADGEN_GENERIEK = [
  { metric: "ctr", low: 1.5, median: 3.0, high: 5.0, top10: 8.0 },
  { metric: "avg_cpc", low: 1.5, median: 3.5, high: 6.0, top10: 9.5 },
];

// ads_account_monthly, demo-greentech, live. ctr en conversion_rate staan er afgerond als breuk.
const ACCOUNT = [
  { month: "2026-10-01", impressions: 247000, clicks: 7080, cost: 12050, conversions: 113, conversions_value: 21950, ctr: 0.03, avg_cpc: 1.7, conversion_rate: 0.02, cost_per_conversion: 106.64 },
  { month: "2026-11-01", impressions: 247000, clicks: 7260, cost: 12000, conversions: 101, conversions_value: 19610, ctr: 0.03, avg_cpc: 1.65, conversion_rate: 0.01, cost_per_conversion: 118.81 },
];

// ads_campaign_monthly + ads_campaign_metadata, demo-greentech november 2026, opgeteld per type.
const TYPES: CampagneTypeRij[] = [
  { month: "2026-11-01", campaign_type: "SEARCH", impressions: 96000, clicks: 5060, cost: 8600 },
  { month: "2026-11-01", campaign_type: "PERFORMANCE_MAX", impressions: 61000, clicks: 1500, cost: 2600 },
  { month: "2026-11-01", campaign_type: "DISPLAY", impressions: 90000, clicks: 700, cost: 800 },
  { month: "2026-10-01", campaign_type: "SHOPPING", impressions: 1, clicks: 1, cost: 1 },
];

const basis = { accountData: ACCOUNT, monthlyTargets: null, kpiTargets: null, lastCompleteMonth: 11 };

console.log("1. Eenheid: CTR en conversieratio in procenten aan beide kanten");
{
  const facts = computeComparisonFacts({ ...basis, sectorBenchmarks: [...MID_TICKET, ...LEADGEN_GENERIEK], campaignTypeData: TYPES });
  const cr = facts.benchmarkLabels.find((b) => b.metric === "conversion_rate");
  // 101 / 7260 = 1,39%: tussen low 1,0% en mediaan 2,5%. Voorheen 0,0139 tegen 2,5 = "ruim onder".
  check("conversieratio is 1.39%", cr?.value === 1.39 && cr?.eenheid === "%", JSON.stringify(cr));
  check("conversieratio: slechter dan sector (niet ruim)", cr?.label === "slechter dan sector", cr?.label);

  const ctr = facts.benchmarkLabels.find((b) => b.metric === "ctr");
  // 7260 / 247000 = 2,94% tegen mediaan 3,0%: binnen 5% van de mediaan.
  check("account-CTR is 2.94%", ctr?.value === 2.94, JSON.stringify(ctr));
  check("account-CTR: gelijk aan sector", ctr?.label === "gelijk aan sector", ctr?.label);
}

console.log("2. Breuk-benchmark (de demo-tabel in demo-rows.ts) gaat ook naar procenten");
{
  const facts = computeComparisonFacts({
    ...basis,
    sectorBenchmarks: [{ metric: "conversion_rate", low: 0.015, median: 0.030, high: 0.050, top10: 0.080 }],
  });
  const cr = facts.benchmarkLabels[0];
  check("sectormediaan 3%", cr?.sectorMedian === 3, JSON.stringify(cr));
  // 1,39% onder de lage drempel van 1,5%.
  check("1.39% tegen low 1.5%: ruim slechter", cr?.label === "ruim slechter dan sector", cr?.label);
}

console.log("3. Search/shopping gaan naar het juiste campagnetype");
{
  const facts = computeComparisonFacts({ ...basis, sectorBenchmarks: MID_TICKET, campaignTypeData: TYPES });
  const ctrSearch = facts.benchmarkLabels.find((b) => b.metric === "ctr_search");
  // 5060 / 96000 = 5,27% tegen mediaan 4,5% en high 7,5%.
  check("ctr_search uit SEARCH-campagnes: 5.27%", ctrSearch?.value === 5.27, JSON.stringify(ctrSearch));
  check("ctr_search: beter dan sector", ctrSearch?.label === "beter dan sector", ctrSearch?.label);

  const cpcSearch = facts.benchmarkLabels.find((b) => b.metric === "avg_cpc_search");
  // 8600 / 5060 = €1,70 tegen mediaan €2,0 (oplopende reeks, low €1,0 = de goedkope kant).
  check("avg_cpc_search: €1.70", cpcSearch?.value === 1.7 && cpcSearch?.eenheid === "€", JSON.stringify(cpcSearch));
  check("avg_cpc_search: beter dan sector (lager is beter)", cpcSearch?.label === "beter dan sector" && cpcSearch.isInverse, cpcSearch?.label);

  // Shopping bestaat in november niet (de oktoberrij telt niet mee), PMAX telt niet als Shopping.
  const shop = facts.benchmarkNietBeoordeeld.filter((n) => n.metric.endsWith("_shopping"));
  check("ctr_shopping en avg_cpc_shopping: niet beoordeeld, met reden", shop.length === 2 && shop.every((n) => n.reden.includes("Shopping")), JSON.stringify(shop));
  check("shopping niet als label", !facts.benchmarkLabels.some((b) => b.metric.endsWith("_shopping")));
}

console.log("4. Zonder campagnetypes: gemeld, niet stil overgeslagen");
{
  const facts = computeComparisonFacts({ ...basis, sectorBenchmarks: MID_TICKET });
  const gemeld = facts.benchmarkNietBeoordeeld.map((n) => n.metric).sort();
  check("alle vier search/shopping-metrieken gemeld", JSON.stringify(gemeld) === JSON.stringify(["avg_cpc_search", "avg_cpc_shopping", "ctr_search", "ctr_shopping"]), JSON.stringify(gemeld));
  check("reden blijft in het veld, niet voor de prompt", facts.benchmarkNietBeoordeeld.every((n) => n.reden.startsWith("geen campagnetypes aangeleverd") && n.inPrompt === false));
  // Zo roepen de maand- en biweekly-route hem nu aan (zonder campagnetypes). De reden is een gat in
  // de pijplijn; in de prompt nam het model hem over in klanttekst, waar hij als datafout leest.
  const tekst = formatComparisonFacts(facts);
  check("prompt zonder pijplijntaal", !/aangeleverd|campagnetypes/.test(tekst), tekst);
  check("prompt noemt de vier search/shopping-metrieken niet", !/Search-campagnes|Shopping-campagnes/.test(tekst), tekst);
  check("de accountlabels staan er wel", tekst.includes("- Conversieratio: 1.39% → slechter dan sector") && tekst.includes("- CPA: €118.81 → ruim slechter dan sector"), tekst);
  check("geen kop 'Niet beoordeeld' als er niets voor de prompt is", !tekst.includes("Niet beoordeeld"), tekst);
}

console.log("4b. Alleen verborgen meldingen: geen lege benchmarkkop");
{
  const facts = computeComparisonFacts({ ...basis, sectorBenchmarks: MID_TICKET.filter((r) => r.metric.includes("_search") || r.metric.includes("_shopping")) });
  const tekst = formatComparisonFacts(facts);
  check("geen kop 'Sectorale benchmark status' zonder inhoud", !tekst.includes("Sectorale benchmark status"), tekst);
}

console.log("4c. Niet beoordeeld in de prompt: klantneutrale redenen");
{
  const facts = computeComparisonFacts({ ...basis, sectorBenchmarks: [
    { metric: "impression_share", low: 10, median: 30, high: 50, top10: 70 },
    { metric: "ctr", low: 0.5, median: 1.2, high: 2.5, top10: 4.0, account_type: "ecommerce_roas" },
    { metric: "ctr", low: 0.8, median: 1.5, high: 3.0, top10: 5.0, account_type: "hybrid" },
  ] });
  const tekst = formatComparisonFacts(facts);
  check("Niet beoordeeld staat er, zonder interne termen", tekst.includes("Niet beoordeeld") && !/klantdata|accounttype\)|niet gekozen|sectorrijen|aangeleverd/.test(tekst), tekst);
}

console.log("5. Onbekende metriek: gemeld in plaats van continue");
{
  const facts = computeComparisonFacts({ ...basis, sectorBenchmarks: [{ metric: "impression_share", low: 10, median: 30, high: 50, top10: 70 }] });
  check("onbekende metriek in niet beoordeeld", facts.benchmarkNietBeoordeeld.some((n) => n.metric === "impression_share"), JSON.stringify(facts.benchmarkNietBeoordeeld));
}

console.log("6. CPA: aflopende reeks, label met richting");
{
  const facts = computeComparisonFacts({ ...basis, sectorBenchmarks: MID_TICKET });
  const cpa = facts.benchmarkLabels.find((b) => b.metric === "cpa");
  // 12000 / 101 = €118,81 tegen low €40: de slechte kant. Voorheen "ruim onder sectorgemiddelde",
  // wat als een lage CPA leest.
  check("CPA €118.81: ruim slechter dan sector", cpa?.value === 118.81 && cpa?.label === "ruim slechter dan sector", JSON.stringify(cpa));
  check("CPA van €6 (onder top10 €7): top 10%", labelBenchmark(6, 40, 20, 12, 7, true) === "top 10% van de sector");
  check("CPA van €15 (tussen high €12 en mediaan €20): beter", labelBenchmark(15, 40, 20, 12, 7, true) === "beter dan sector");
  check("CPA van €11 (voorbij high €12): ruim beter", labelBenchmark(11, 40, 20, 12, 7, true) === "ruim beter dan sector");
  check("CPA van €30 (tussen mediaan en low €40): slechter", labelBenchmark(30, 40, 20, 12, 7, true) === "slechter dan sector");
}

console.log("7. CPC: oplopende reeks, top10 is daar de dure kant");
{
  // leadgen_generiek avg_cpc: 1.5 / 3.5 / 6.0 / 9.5. Oude code: elke CPC <= 9,5 = "top 10%".
  check("CPC €1.65 is niet top 10%", labelBenchmark(1.65, 1.5, 3.5, 6.0, 9.5, true) === "beter dan sector");
  check("CPC €1.20 (onder low €1.5): ruim beter", labelBenchmark(1.2, 1.5, 3.5, 6.0, 9.5, true) === "ruim beter dan sector");
  check("CPC €5 (tussen mediaan en high): slechter", labelBenchmark(5, 1.5, 3.5, 6.0, 9.5, true) === "slechter dan sector");
  check("CPC €10 (boven top10): ruim slechter", labelBenchmark(10, 1.5, 3.5, 6.0, 9.5, true) === "ruim slechter dan sector");
  const facts = computeComparisonFacts({ ...basis, sectorBenchmarks: LEADGEN_GENERIEK });
  const tekst = formatComparisonFacts(facts);
  // De promptregel mag de dure kant niet als "top 10%" tonen.
  const cpcRegel = tekst.split("\n").find((l) => l.startsWith("- Gem. CPC:")) ?? "";
  check("CPC-regel zonder 'top 10%' en met 'lager is beter'", !cpcRegel.includes("top 10%") && cpcRegel.includes("lager is beter"), cpcRegel);
}

console.log("8. ROAS en CTR: oplopend, hoger is beter");
{
  check("ROAS 9.5: top 10%", labelBenchmark(9.5, 2, 3.68, 6, 9, false) === "top 10% van de sector");
  check("ROAS 7: ruim beter", labelBenchmark(7, 2, 3.68, 6, 9, false) === "ruim beter dan sector");
  check("ROAS 1.63: ruim slechter", labelBenchmark(1.63, 2, 3.68, 6, 9, false) === "ruim slechter dan sector");
  check("ROAS 3.7: gelijk", labelBenchmark(3.7, 2, 3.68, 6, 9, false) === "gelijk aan sector");
  check("geen mediaan: geen benchmark", labelBenchmark(3, null, null, null, null, false) === "geen benchmark beschikbaar");
}

console.log("9. Nul-noemers geven geen compliment");
{
  const leeg = [{ month: "2026-11-01", impressions: 1000, clicks: 0, cost: 0, conversions: 0, conversions_value: 0, ctr: 0, avg_cpc: 0, conversion_rate: 0, cost_per_conversion: 0 }];
  const facts = computeComparisonFacts({ ...basis, accountData: leeg, sectorBenchmarks: [...MID_TICKET.filter((r) => r.metric === "cpa" || r.metric === "roas"), ...LEADGEN_GENERIEK] });
  check("CPA zonder conversies: niet beoordeeld", facts.benchmarkNietBeoordeeld.some((n) => n.metric === "cpa" && n.reden === "geen conversies"));
  check("CPC zonder klikken: niet beoordeeld", facts.benchmarkNietBeoordeeld.some((n) => n.metric === "avg_cpc" && n.reden === "geen klikken"));
  check("geen enkel 'top 10%'-label", !facts.benchmarkLabels.some((b) => b.label === "top 10% van de sector"), JSON.stringify(facts.benchmarkLabels));
}

console.log("10. Dubbele rijen per metriek (sector met meerdere accounttypes)");
{
  // ecommerce_general heeft ctr voor ecommerce_roas (mediaan 1.2) en hybrid (mediaan 1.5).
  const rijen = [
    { metric: "ctr", low: 0.5, median: 1.2, high: 2.5, top10: 4.0, account_type: "ecommerce_roas" },
    { metric: "ctr", low: 0.8, median: 1.5, high: 3.0, top10: 5.0, account_type: "hybrid" },
  ];
  const zonder = computeComparisonFacts({ ...basis, sectorBenchmarks: rijen });
  check("zonder accounttype: niet gekozen, gemeld", zonder.benchmarkLabels.length === 0 && zonder.benchmarkNietBeoordeeld.some((n) => n.metric === "ctr"));
  const met = computeComparisonFacts({ ...basis, sectorBenchmarks: rijen, accountType: "hybrid" });
  check("met accounttype: de passende rij", met.benchmarkLabels.length === 1 && met.benchmarkLabels[0].sectorMedian === 1.5, JSON.stringify(met.benchmarkLabels));
}

console.log("10b. Eenheid geraden (alle waarden <= 1): weigeren als de klant er ver naast ligt");
{
  // Een procentrij met lage waarden (hier ctr_shopping 0.2/0.5/0.8/1.0 %) is niet te onderscheiden
  // van een breuk. Als breuk gelezen wordt de mediaan 50%; een klant met 0,6% Shopping-CTR, BOVEN
  // de mediaan, zou dan "ruim slechter dan sector" lezen.
  const shopTypes: CampagneTypeRij[] = [{ month: "2026-11-01", campaign_type: "SHOPPING", impressions: 100000, clicks: 600, cost: 300 }];
  const laag = computeComparisonFacts({ ...basis, campaignTypeData: shopTypes, sectorBenchmarks: [{ metric: "ctr_shopping", low: 0.2, median: 0.5, high: 0.8, top10: 1.0 }] });
  check("procentrij <= 1: geen label 'ruim slechter'", !laag.benchmarkLabels.some((b) => b.metric === "ctr_shopping"), JSON.stringify(laag.benchmarkLabels));
  check("procentrij <= 1: niet beoordeeld, in de prompt", laag.benchmarkNietBeoordeeld.some((n) => n.metric === "ctr_shopping" && n.inPrompt), JSON.stringify(laag.benchmarkNietBeoordeeld));

  // De demo-tabel (lib/demo/demo-rows.ts) draagt echte breuken: ctr 0.012/0.018/0.028/0.042,
  // conversion_rate 0.015/0.030/0.050/0.080. Die moeten gewoon een label houden.
  const demo = computeComparisonFacts({ ...basis, sectorBenchmarks: [
    { metric: "ctr", low: 0.012, median: 0.018, high: 0.028, top10: 0.042 },
    { metric: "conversion_rate", low: 0.015, median: 0.030, high: 0.050, top10: 0.080 },
  ] });
  const ctr = demo.benchmarkLabels.find((b) => b.metric === "ctr");
  const cvr = demo.benchmarkLabels.find((b) => b.metric === "conversion_rate");
  // 7260 / 247000 = 2,94% tegen 1,8%; 101 / 7260 = 1,39%, onder low 1,5%.
  check("demo-breuk ctr: label, mediaan 1.8%", ctr?.sectorMedian === 1.8 && ctr?.label === "ruim beter dan sector", JSON.stringify(ctr));
  check("demo-breuk conversieratio: label, mediaan 3%", cvr?.sectorMedian === 3 && cvr?.label === "ruim slechter dan sector", JSON.stringify(cvr));

  // Een ondubbelzinnige procentrij (waarde > 1) wordt niet geweigerd, ook als de klant ver weg zit.
  const ver = computeComparisonFacts({ ...basis, sectorBenchmarks: [{ metric: "ctr", low: 40, median: 60, high: 70, top10: 80 }] });
  check("procentrij > 1, klant ver weg: wel een label", ver.benchmarkLabels.some((b) => b.metric === "ctr" && b.label === "ruim slechter dan sector"), JSON.stringify(ver.benchmarkLabels));
}

console.log("11. Opgeslagen invoer: het benchmarkblok van fixture 94 opnieuw");
{
  // eval_fixtures 94 (monthly stap 1, demo-greentech, 6 december 2026) droeg:
  //   - conversion_rate: 0.01 → ruim onder sectorgemiddelde (sector mediaan: 2.5, top 10%: 7)
  //   - roas: 1.75 → ruim onder sectorgemiddelde (sector mediaan: 3.68, top 10%: 9)
  //   - cpa: 112.12 → ruim onder sectorgemiddelde (sector mediaan: 20, top 10%: 7)
  // De maand uit die prompt: spend 11100, 99 conversies, omzet 19430. Klikken en vertoningen staan
  // niet in het blok; die van de demo-maand (7260 / 247000) zijn hetzelfde account.
  const maand = [{ month: "2026-11-01", impressions: 247000, clicks: 7260, cost: 11100, conversions: 99, conversions_value: 19430, ctr: 0.03, avg_cpc: 1.53, conversion_rate: 0.01, cost_per_conversion: 112.12 }];
  const tekst = formatComparisonFacts(computeComparisonFacts({ ...basis, accountData: maand, sectorBenchmarks: MID_TICKET, campaignTypeData: TYPES }));
  console.log(tekst.split("\n").filter((l) => l.startsWith("- ") || l.startsWith("Niet") || l.startsWith("###")).join("\n"));
  check("conversieratio nu 1.36% en niet 'ruim'", tekst.includes("- Conversieratio: 1.36% → slechter dan sector (sector mediaan: 2.5%, top 10%: 7%)"), tekst);
  check("ROAS blijft ruim slechter", tekst.includes("- ROAS: 1.75x → ruim slechter dan sector (sector mediaan: 3.68x, top 10%: 9x)"));
  check("CPA leest als slechter, met richting", tekst.includes("- CPA: €112.12 → ruim slechter dan sector (lager is beter) (sector mediaan: €20, top 10%: €7)"));
  check("Search-CTR en -CPC staan er nu bij", tekst.includes("- CTR Search-campagnes: 5.27% → beter dan sector") && tekst.includes("- Gem. CPC Search-campagnes: €1.7 → beter dan sector"));
  check("geen oude labels meer", !/sectorgemiddelde|goed voor de sector|gemiddeld voor de sector/.test(tekst));
}

console.log(`\n${passed} geslaagd, ${failed} gefaald`);
if (failed > 0) process.exit(1);
