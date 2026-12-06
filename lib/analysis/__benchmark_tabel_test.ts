// De sectorbenchmarktabel en de voorberekende labels zeggen hetzelfde, en de Search/Shopping-labels
// krijgen hun campagnetypes.
// Draaien: tsx --tsconfig ./tsconfig.json lib/analysis/__benchmark_tabel_test.ts
//
// ── WAAROM DEZE TEST BESTAAT ────────────────────────────────────────────────
//
// Dezelfde Google-prompt (maand en tweewekelijks) draagt twee benchmarkblokken: het feitenblok van
// comparison-facts.ts ("CPC €4 → ruim slechter dan sector") en de tabel uit expert-layers.ts. Die
// tabel draaide voor cpa en avg_cpc dezelfde kolommen om, maar in benchmark_sectors loopt cpa van
// duur naar goedkoop en avg_cpc van goedkoop naar duur. Bij CPC stond zo het DUURSTE tiende (€5.5)
// onder "Top 10%" en "Onder gem. >€1" bij de goedkoopste klanten. Het model kreeg twee
// tegengestelde lezingen van één getal, en de prompt zegt alleen dat het label wint.
//
// Daarnaast kende comparison-facts al Search- en Shopping-benchmarks (ctr_search, avg_cpc_search,
// ...), maar gaf geen enkele aanroeper campagnetypes mee: ze stonden altijd als "niet beoordeeld".
//
// BENCHMARK_SECTORS is letterlijk benchmark_sectors (SELECT op 6 december 2026, alle 110 rijen).
// De campagnerijen zijn die van demo-greentech en demo-grt in ads_campaign_monthly, november 2026
// (ads_campaign_metadata is voor beide leeg).

import {
  campagneTypeRijen,
  computeComparisonFacts,
  formatComparisonFacts,
  labelBenchmark,
  sectorGrenzen,
  GELIJK_BAND,
  type BenchmarkLabelTekst,
  type SectorBenchmarkRow,
  type SectorGrenzen,
} from "./comparison-facts";
import { formatSectorBenchmarkTabel, resolveSector } from "./expert-layers";

let passed = 0, failed = 0;
function check(name: string, cond: boolean, detail = "") {
  if (cond) { passed++; console.log("  PASS  " + name); }
  else { failed++; console.log("  FAIL  " + name + "  " + detail); }
}

// ads_campaign_monthly, demo-greentech, november 2026: het type staat op de maandrij zelf.
const DEMO_GREENTECH_NOV: Array<Record<string, unknown>> = [
  { month: "2026-11-01", campaign_id: "demo-gra-search-us", campaign_type: "SEARCH", impressions: 30000, clicks: 1400, cost: 3000 },
  { month: "2026-11-01", campaign_id: "demo-greentech-brand", campaign_type: "SEARCH", impressions: 15000, clicks: 1180, cost: 500 },
  { month: "2026-11-01", campaign_id: "demo-greentech-display-prospecting", campaign_type: "DISPLAY", impressions: 90000, clicks: 700, cost: 800 },
  { month: "2026-11-01", campaign_id: "demo-grn-search-na", campaign_type: "SEARCH", impressions: 9000, clicks: 380, cost: 900 },
  { month: "2026-11-01", campaign_id: "demo-grt-performance-max", campaign_type: "PERFORMANCE_MAX", impressions: 61000, clicks: 1500, cost: 2600 },
  { month: "2026-11-01", campaign_id: "demo-grt-search-nl", campaign_type: "SEARCH", impressions: 42000, clicks: 2100, cost: 4200 },
];

// ads_campaign_monthly, demo-grt, november 2026: campaign_type leeg, en geen metadata.
const DEMO_GRT_NOV: Array<Record<string, unknown>> = [
  { month: "2026-11-01", campaign_id: "demo-grt-performance-max", campaign_type: "", impressions: 61000, clicks: 1500, cost: 2600 },
  { month: "2026-11-01", campaign_id: "demo-grt-search-nl", campaign_type: "", impressions: 42000, clicks: 2100, cost: 4200 },
];

// ads_account_monthly, demo-greentech, november 2026.
const DEMO_ACCOUNT_NOV = [
  { month: "2026-11-01", impressions: 247000, clicks: 7260, cost: 12000, conversions: 101, conversions_value: 19610, ctr: 0.03, avg_cpc: 1.65, conversion_rate: 0.01, cost_per_conversion: 118.81 },
];

// [sector, account_type, metric, low, median, high, top10]; numeric komt als string uit PostgREST.
const BENCHMARK_SECTORS: Array<[string, string, string, string, string, string, string]> = [
  ["automotive", "leadgen_cpa", "avg_cpc", "1.0", "2.0", "3.5", "5.5"],
  ["automotive", "leadgen_cpa", "conversion_rate", "6.0", "11.0", "14.67", "18.0"],
  ["automotive", "leadgen_cpa", "cpa", "20.0", "14.0", "9.0", "5.0"],
  ["automotive", "leadgen_cpa", "ctr", "4.5", "7.5", "11.0", "15.0"],
  ["b2b_leadgen", "leadgen_cpa", "avg_cpc", "2.0", "4.0", "7.0", "11.0"],
  ["b2b_leadgen", "leadgen_cpa", "conversion_rate", "2.0", "5.0", "8.5", "12.0"],
  ["b2b_leadgen", "leadgen_cpa", "cpa", "150.0", "75.0", "40.0", "22.0"],
  ["b2b_leadgen", "leadgen_cpa", "ctr", "2.5", "5.0", "8.0", "12.0"],
  ["b2b_saas", "leadgen_cpa", "avg_cpc", "3.0", "5.5", "9.0", "15.0"],
  ["b2b_saas", "leadgen_cpa", "conversion_rate", "1.0", "3.0", "5.0", "8.0"],
  ["b2b_saas", "leadgen_cpa", "cpa", "200.0", "100.0", "55.0", "30.0"],
  ["b2b_saas", "leadgen_cpa", "ctr", "2.0", "4.0", "7.0", "10.0"],
  ["b2b_software", "leadgen_cpa", "conversion_rate", "1.0", "2.5", "5.0", "8.0"],
  ["b2b_software", "leadgen_cpa", "cpa", "200", "100", "50", "30"],
  ["b2b_software", "leadgen_cpa", "ctr", "1.5", "3.0", "5.0", "8.0"],
  ["b2b_software", "leadgen_cpa", "roas", "0.3", "0.8", "2.0", "4.0"],
  ["ecommerce_electronics", "ecommerce_roas", "avg_cpc_search", "0.8", "1.8", "3.0", "5.0"],
  ["ecommerce_electronics", "ecommerce_roas", "avg_cpc_shopping", "0.2", "0.5", "0.85", "1.4"],
  ["ecommerce_electronics", "ecommerce_roas", "conversion_rate", "0.8", "1.8", "3.5", "5.5"],
  ["ecommerce_electronics", "ecommerce_roas", "cpa", "40.0", "18.0", "10.0", "6.0"],
  ["ecommerce_electronics", "ecommerce_roas", "ctr_search", "2.0", "4.0", "6.5", "10.0"],
  ["ecommerce_electronics", "ecommerce_roas", "ctr_shopping", "0.4", "0.8", "1.5", "2.5"],
  ["ecommerce_electronics", "ecommerce_roas", "roas", "2.0", "3.02", "5.0", "7.5"],
  ["ecommerce_fashion", "ecommerce_roas", "avg_cpc_search", "1.2", "2.4", "4.0", "6.5"],
  ["ecommerce_fashion", "ecommerce_roas", "avg_cpc_shopping", "0.2", "0.5", "0.9", "1.5"],
  ["ecommerce_fashion", "ecommerce_roas", "conversion_rate", "1.0", "2.5", "4.5", "7.0"],
  ["ecommerce_fashion", "ecommerce_roas", "cpa", "50.0", "28.0", "16.0", "9.0"],
  ["ecommerce_fashion", "ecommerce_roas", "ctr_search", "3.0", "5.5", "8.5", "13.0"],
  ["ecommerce_fashion", "ecommerce_roas", "ctr_shopping", "0.5", "1.0", "2.0", "3.5"],
  ["ecommerce_fashion", "ecommerce_roas", "roas", "1.5", "3.0", "5.5", "9.0"],
  ["ecommerce_general", "ecommerce_cpa", "conversion_rate", "0.8", "1.8", "3.0", "5.0"],
  ["ecommerce_general", "ecommerce_cpa", "cpa", "50", "25", "15", "8"],
  ["ecommerce_general", "ecommerce_cpa", "ctr", "0.5", "1.2", "2.5", "4.0"],
  ["ecommerce_general", "ecommerce_cpa", "roas", "1.5", "3.0", "5.0", "8.0"],
  ["ecommerce_general", "ecommerce_roas", "conversion_rate", "0.8", "1.8", "3.0", "5.0"],
  ["ecommerce_general", "ecommerce_roas", "cpa", "50", "25", "15", "8"],
  ["ecommerce_general", "ecommerce_roas", "ctr", "0.5", "1.2", "2.5", "4.0"],
  ["ecommerce_general", "ecommerce_roas", "roas", "1.5", "3.0", "5.0", "8.0"],
  ["ecommerce_general", "hybrid", "conversion_rate", "1.0", "2.0", "3.5", "5.5"],
  ["ecommerce_general", "hybrid", "cpa", "55", "30", "18", "10"],
  ["ecommerce_general", "hybrid", "ctr", "0.8", "1.5", "3.0", "5.0"],
  ["ecommerce_general", "hybrid", "roas", "1.2", "2.5", "4.5", "7.0"],
  ["ecommerce_general", "leadgen_volume", "conversion_rate", "1.5", "3.5", "6.0", "9.0"],
  ["ecommerce_general", "leadgen_volume", "cpa", "60", "35", "20", "12"],
  ["ecommerce_general", "leadgen_volume", "ctr", "2.0", "4.0", "7.0", "10.0"],
  ["ecommerce_general", "leadgen_volume", "roas", "1.0", "2.0", "4.0", "6.0"],
  ["ecommerce_hoog_ticket", "ecommerce_roas", "avg_cpc_search", "1.5", "3.0", "5.5", "9.0"],
  ["ecommerce_hoog_ticket", "ecommerce_roas", "avg_cpc_shopping", "0.35", "0.7", "1.2", "2.0"],
  ["ecommerce_hoog_ticket", "ecommerce_roas", "conversion_rate", "0.5", "1.5", "3.0", "5.0"],
  ["ecommerce_hoog_ticket", "ecommerce_roas", "cpa", "80.0", "45.0", "25.0", "12.0"],
  ["ecommerce_hoog_ticket", "ecommerce_roas", "ctr_search", "1.5", "3.5", "6.0", "9.0"],
  ["ecommerce_hoog_ticket", "ecommerce_roas", "ctr_shopping", "0.3", "0.7", "1.3", "2.2"],
  ["ecommerce_hoog_ticket", "ecommerce_roas", "roas", "2.0", "3.02", "5.0", "8.0"],
  ["ecommerce_huisdieren", "ecommerce_roas", "avg_cpc_search", "0.6", "1.3", "2.2", "3.8"],
  ["ecommerce_huisdieren", "ecommerce_roas", "avg_cpc_shopping", "0.15", "0.35", "0.65", "1.1"],
  ["ecommerce_huisdieren", "ecommerce_roas", "conversion_rate", "2.0", "4.43", "7.0", "10.5"],
  ["ecommerce_huisdieren", "ecommerce_roas", "cpa", "25.0", "16.0", "10.0", "6.0"],
  ["ecommerce_huisdieren", "ecommerce_roas", "ctr_search", "3.0", "6.5", "10.0", "14.0"],
  ["ecommerce_huisdieren", "ecommerce_roas", "ctr_shopping", "0.6", "1.2", "2.2", "3.8"],
  ["ecommerce_huisdieren", "ecommerce_roas", "roas", "2.0", "2.84", "4.5", "7.0"],
  ["ecommerce_laag_ticket", "ecommerce_roas", "avg_cpc_search", "0.6", "1.2", "2.0", "3.5"],
  ["ecommerce_laag_ticket", "ecommerce_roas", "avg_cpc_shopping", "0.1", "0.25", "0.5", "0.9"],
  ["ecommerce_laag_ticket", "ecommerce_roas", "conversion_rate", "1.5", "3.5", "6.0", "9.0"],
  ["ecommerce_laag_ticket", "ecommerce_roas", "cpa", "15.0", "10.0", "6.0", "4.0"],
  ["ecommerce_laag_ticket", "ecommerce_roas", "ctr_search", "2.5", "5.0", "8.0", "12.0"],
  ["ecommerce_laag_ticket", "ecommerce_roas", "ctr_shopping", "0.5", "1.0", "1.8", "3.0"],
  ["ecommerce_laag_ticket", "ecommerce_roas", "roas", "3.0", "5.0", "8.0", "12.0"],
  ["ecommerce_mid_ticket", "ecommerce_roas", "avg_cpc_search", "1.0", "2.0", "3.5", "5.5"],
  ["ecommerce_mid_ticket", "ecommerce_roas", "avg_cpc_shopping", "0.2", "0.45", "0.8", "1.3"],
  ["ecommerce_mid_ticket", "ecommerce_roas", "conversion_rate", "1.0", "2.5", "4.5", "7.0"],
  ["ecommerce_mid_ticket", "ecommerce_roas", "cpa", "40.0", "20.0", "12.0", "7.0"],
  ["ecommerce_mid_ticket", "ecommerce_roas", "ctr_search", "2.0", "4.5", "7.5", "11.0"],
  ["ecommerce_mid_ticket", "ecommerce_roas", "ctr_shopping", "0.4", "0.9", "1.6", "2.8"],
  ["ecommerce_mid_ticket", "ecommerce_roas", "roas", "2.0", "3.68", "6.0", "9.0"],
  ["finance", "leadgen_cpa", "avg_cpc", "1.5", "3.0", "5.5", "9.0"],
  ["finance", "leadgen_cpa", "conversion_rate", "1.0", "2.55", "4.5", "7.0"],
  ["finance", "leadgen_cpa", "cpa", "120.0", "65.0", "38.0", "20.0"],
  ["finance", "leadgen_cpa", "ctr", "4.0", "8.33", "12.0", "16.0"],
  ["fysiotherapie", "leadgen_cpa", "avg_cpc", "1.2", "2.2", "3.8", "6.0"],
  ["fysiotherapie", "leadgen_cpa", "conversion_rate", "2.0", "4.5", "7.0", "10.0"],
  ["fysiotherapie", "leadgen_cpa", "cpa", "80", "45", "25", "15"],
  ["fysiotherapie", "leadgen_cpa", "ctr", "3.0", "5.5", "8.0", "12.0"],
  ["fysiotherapie", "leadgen_cpa", "roas", "0.5", "1.5", "3.0", "5.0"],
  ["horeca", "leadgen_volume", "avg_cpc", "0.8", "1.5", "2.5", "4.0"],
  ["horeca", "leadgen_volume", "conversion_rate", "4.0", "7.09", "10.5", "14.0"],
  ["horeca", "leadgen_volume", "cpa", "28.0", "18.0", "11.0", "6.0"],
  ["horeca", "leadgen_volume", "ctr", "5.0", "7.58", "11.0", "15.0"],
  ["hybrid", "hybrid", "avg_cpc_search", "1.2", "2.5", "4.5", "7.0"],
  ["hybrid", "hybrid", "avg_cpc_shopping", "0.25", "0.55", "0.95", "1.6"],
  ["hybrid", "hybrid", "conversion_rate", "1.5", "3.0", "5.5", "8.5"],
  ["hybrid", "hybrid", "cpa", "45.0", "25.0", "14.0", "8.0"],
  ["hybrid", "hybrid", "ctr_search", "2.5", "5.0", "8.0", "12.0"],
  ["hybrid", "hybrid", "ctr_shopping", "0.4", "0.9", "1.6", "2.8"],
  ["hybrid", "hybrid", "roas", "2.0", "3.5", "5.5", "8.5"],
  ["leadgen_generiek", "leadgen_cpa", "avg_cpc", "1.5", "3.5", "6.0", "9.5"],
  ["leadgen_generiek", "leadgen_cpa", "conversion_rate", "3.0", "6.5", "10.0", "14.0"],
  ["leadgen_generiek", "leadgen_cpa", "cpa", "60.0", "35.0", "20.0", "12.0"],
  ["leadgen_generiek", "leadgen_cpa", "ctr", "4.0", "7.0", "10.5", "14.0"],
  ["legal", "leadgen_cpa", "avg_cpc", "3.0", "6.0", "9.0", "14.0"],
  ["legal", "leadgen_cpa", "conversion_rate", "2.5", "5.09", "7.5", "10.0"],
  ["legal", "leadgen_cpa", "cpa", "150.0", "85.0", "50.0", "28.0"],
  ["legal", "leadgen_cpa", "ctr", "3.0", "5.97", "8.0", "11.0"],
  ["retail_local", "leadgen_cpa", "avg_cpc", "1.5", "3.0", "5.5", "8.5"],
  ["retail_local", "leadgen_cpa", "conversion_rate", "3.5", "6.5", "10.0", "14.0"],
  ["retail_local", "leadgen_cpa", "cpa", "50.0", "28.0", "16.0", "10.0"],
  ["retail_local", "leadgen_cpa", "ctr", "4.0", "7.0", "10.0", "14.0"],
  ["zorg_generiek", "leadgen_cpa", "avg_cpc", "1.5", "3.0", "5.0", "8.0"],
  ["zorg_generiek", "leadgen_cpa", "conversion_rate", "3.0", "8.09", "11.62", "16.0"],
  ["zorg_generiek", "leadgen_cpa", "cpa", "80.0", "45.0", "28.0", "16.0"],
  ["zorg_generiek", "leadgen_cpa", "ctr", "3.0", "6.0", "9.5", "13.0"],
];

const rijen = (sector: string): Array<SectorBenchmarkRow & { sector: string }> =>
  BENCHMARK_SECTORS.filter((r) => r[0] === sector).map(([s, account_type, metric, low, median, high, top10]) => ({ sector: s, account_type, metric, low, median, high, top10 }));
const SECTOREN = [...new Set(BENCHMARK_SECTORS.map((r) => r[0]))];

// De klasse die de tabel voorspelt voor een waarde, volgens de toelichting onder de tabel.
function klasseUitTabel(g: SectorGrenzen, v: number): BenchmarkLabelTekst {
  const med = g.mediaan!;
  const beter = (a: number, b: number) => (g.isInverse ? a < b : a > b);
  const minstens = (a: number, b: number) => a === b || beter(a, b);
  if (Math.abs(v - med) <= Math.abs(med) * GELIJK_BAND) return "gelijk aan sector";
  if (beter(v, med)) {
    if (g.top10 !== null && minstens(v, g.top10)) return "top 10% van de sector";
    if (g.ruimBeter !== null && minstens(v, g.ruimBeter)) return "ruim beter dan sector";
    return "beter dan sector";
  }
  if (g.ruimSlechter !== null && minstens(g.ruimSlechter, v)) return "ruim slechter dan sector";
  return "slechter dan sector";
}

console.log("1. De CPC-rij: het duurste tiende staat niet meer onder 'Top 10%'");
{
  const tabel = formatSectorBenchmarkTabel("ecommerce_mid_ticket", rijen("ecommerce_mid_ticket"), "ecommerce_roas");
  console.log(tabel);
  check("Search-CPC: ruim slechter vanaf €3.5, ruim beter tot €1, geen top 10%",
    tabel.includes("| Gem. CPC Search-campagnes (lager is beter) | ≥ €3.5 | €2 | ≤ €1 | - |"), tabel);
  check("Shopping-CPC: zelfde lezing",
    tabel.includes("| Gem. CPC Shopping-campagnes (lager is beter) | ≥ €0.8 | €0.45 | ≤ €0.2 | - |"), tabel);
  // cpa loopt de andere kant op; daar IS top10 de goede kant.
  check("CPA: ruim slechter vanaf €40, top 10% tot €7",
    tabel.includes("| CPA (lager is beter) | ≥ €40 | €20 | ≤ €12 | ≤ €7 |"), tabel);
  check("Search-CTR: hoger is beter, top 10% vanaf 11%",
    tabel.includes("| CTR Search-campagnes | ≤ 2% | 4.5% | ≥ 7.5% | ≥ 11% |"), tabel);
  check("Shopping-CTR in procenten (mediaan onder 1, maar top10 erboven)",
    tabel.includes("| CTR Shopping-campagnes | ≤ 0.4% | 0.9% | ≥ 1.6% | ≥ 2.8% |"), tabel);
  check("de oude kolommen en de oude omdraai-noot zijn weg", !tabel.includes("Onder gem.") && !tabel.includes("kolommen zijn omgedraaid"));
  check("€5.5 staat nergens als goede grens", !tabel.includes("€5.5"), tabel);

  const leadgen = formatSectorBenchmarkTabel("leadgen_generiek", rijen("leadgen_generiek"), "leadgen_volume");
  check("leadgen_volume zonder eigen rijen: toch de leadgen_cpa-rijen (zoals de labels)", leadgen.includes("| Gem. CPC (lager is beter) |"), leadgen);
}

console.log("2. Tabel en label vallen samen, op elke live rij en rond elke grens");
{
  let rijenGetoetst = 0, waardenGetoetst = 0;
  const afwijkingen: string[] = [];
  for (const sector of SECTOREN) {
    for (const r of rijen(sector)) {
      const g = sectorGrenzen(r);
      if (!g || g.mediaan === null) { afwijkingen.push(`${sector}/${r.metric}: geen grenzen`); continue; }
      // Alle live ratio-rijen hebben een waarde boven 1, dus de eenheid is daar ongewijzigd en
      // labelBenchmark mag de ruwe drempels krijgen. Komt er een breukrij bij, dan faalt dit hier.
      const ruw = [r.low, r.median, r.high, r.top10].map(Number);
      if (g.eenheid === "%" && Math.max(...ruw) <= 1) { afwijkingen.push(`${sector}/${r.metric}: breukrij in de live tabel`); continue; }
      rijenGetoetst++;
      const punten = new Set<number>([0.01, 10000, ruw[1] * 0.5, ruw[1] * 0.9, ruw[1] * 1.1, ruw[1] * 2]);
      for (const d of ruw) for (const f of [0.97, 0.995, 1, 1.005, 1.03]) punten.add(d * f);
      for (const v of punten) {
        waardenGetoetst++;
        const label = labelBenchmark(v, ruw[0], ruw[1], ruw[2], ruw[3], g.isInverse);
        const tabel = klasseUitTabel(g, v);
        if (label !== tabel) afwijkingen.push(`${sector}/${r.account_type}/${r.metric} bij ${v}: label "${label}", tabel "${tabel}"`);
      }
    }
  }
  check(`geen enkele afwijking (${rijenGetoetst} rijen, ${waardenGetoetst} waarden)`, afwijkingen.length === 0 && rijenGetoetst === BENCHMARK_SECTORS.length, afwijkingen.slice(0, 5).join("; "));
}

console.log("3. In één prompt: elk label in het feitenblok volgt uit de tabelrij met dezelfde naam");
{
  // demo-greentech november 2026, met kosten die CPC, CPA en ROAS over de klassen schuiven:
  // €0.83, €1.65 (de echte maand), €4 en €6 per klik.
  const typen = campagneTypeRijen(DEMO_GREENTECH_NOV);
  const tabelCellen = (tabel: string, naam: string) => {
    const regel = tabel.split("\n").find((l) => l.startsWith(`| ${naam} |`) || l.startsWith(`| ${naam} (lager is beter) |`));
    return regel?.split("|").slice(2, 6).map((c) => c.trim());
  };
  const leesGetal = (cel: string) => (cel === "-" ? null : Number(cel.replace(/[≤≥€%x\s]/g, "")));
  let labels = 0;
  for (const sector of ["ecommerce_mid_ticket", "leadgen_generiek", "automotive", "b2b_saas", "ecommerce_fashion"]) {
    for (const kosten of [6000, 12000, 29040, 43560]) {
      const accountType = sector.startsWith("ecommerce") ? "ecommerce_roas" : "leadgen_cpa";
      const maand = [{ ...DEMO_ACCOUNT_NOV[0], cost: kosten }];
      const facts = computeComparisonFacts({ accountData: maand, monthlyTargets: null, kpiTargets: null, lastCompleteMonth: 11, sectorBenchmarks: rijen(sector), campaignTypeData: typen, accountType });
      const tabel = formatSectorBenchmarkTabel(sector, rijen(sector), accountType);
      for (const b of facts.benchmarkLabels) {
        labels++;
        const cellen = tabelCellen(tabel, b.weergaveNaam);
        if (!cellen) { check(`${sector} €${kosten}: ${b.weergaveNaam} staat in de tabel`, false, tabel); continue; }
        const [ruimSlechter, mediaan, ruimBeter, top10] = cellen.map(leesGetal);
        const g: SectorGrenzen = { metric: b.metric, naam: b.weergaveNaam, eenheid: b.eenheid, isInverse: b.isInverse, mediaan, ruimSlechter, ruimBeter, top10 };
        const uitTabel = klasseUitTabel(g, b.value);
        if (uitTabel !== b.label || mediaan !== b.sectorMedian) {
          check(`${sector} €${kosten}: ${b.weergaveNaam} ${b.value} → "${b.label}"`, false, `tabel zegt "${uitTabel}", mediaan ${mediaan} tegen ${b.sectorMedian}`);
        }
      }
    }
  }
  check(`alle ${labels} labels volgen uit hun tabelrij`, labels > 60, String(labels));
  // De klasse die de oude tabel verkeerd liet lezen: CPC €4 bij mediaan €2.
  const vier = computeComparisonFacts({ accountData: [{ ...DEMO_ACCOUNT_NOV[0], cost: 29040 }], monthlyTargets: null, kpiTargets: null, lastCompleteMonth: 11, sectorBenchmarks: rijen("automotive"), accountType: "leadgen_cpa" });
  check("CPC €4 tegen automotive: ruim slechter, en de tabel zegt ≥ €3.5",
    vier.benchmarkLabels.find((b) => b.metric === "avg_cpc")?.label === "ruim slechter dan sector"
      && formatSectorBenchmarkTabel("automotive", rijen("automotive"), "leadgen_cpa").includes("| Gem. CPC (lager is beter) | ≥ €3.5 | €2 | ≤ €1 | - |"));
}

console.log("4. Dubbele rijen per metriek: tabel en labels kiezen dezelfde rij, of allebei geen");
{
  // ecommerce_general heeft roas voor vier accounttypes, met drie verschillende mediaanen.
  const tabelHybrid = formatSectorBenchmarkTabel("ecommerce_general", rijen("ecommerce_general"), "hybrid");
  check("hybrid: de hybrid-rij (mediaan 2.5x)", tabelHybrid.includes("| ROAS | ≤ 1.2x | 2.5x | ≥ 4.5x | ≥ 7x |"), tabelHybrid);
  const tabelZonder = formatSectorBenchmarkTabel("ecommerce_general", rijen("ecommerce_general"));
  const factsZonder = computeComparisonFacts({ accountData: DEMO_ACCOUNT_NOV, monthlyTargets: null, kpiTargets: null, lastCompleteMonth: 11, sectorBenchmarks: rijen("ecommerce_general") });
  check("zonder accounttype: geen tabel (alleen roas, en die is dubbelzinnig)", tabelZonder === "", tabelZonder);
  check("... en geen ROAS-label, wel gemeld", !factsZonder.benchmarkLabels.some((b) => b.metric === "roas") && factsZonder.benchmarkNietBeoordeeld.some((n) => n.metric === "roas"));
}

console.log("5. Eén sectorkeuze voor tabel en labels");
{
  check("hoog ticket zonder sector: hoog ticket (de routes namen mid)", resolveSector(null, "high_ticket", "ecommerce_roas") === "ecommerce_hoog_ticket");
  check("ecommerce zonder segment: mid ticket", resolveSector(null, null, "ecommerce_cpa") === "ecommerce_mid_ticket");
  check("leadgen: leadgen_generiek", resolveSector(null, null, "leadgen_volume") === "leadgen_generiek");
  check("hybrid: hybrid (de routes namen niets)", resolveSector(null, null, "hybrid") === "hybrid");
  check("ingestelde sector wint", resolveSector("legal", "high_ticket", "ecommerce_roas") === "legal");
}

console.log("6. Campagnetypes: de demo draagt ze op de maandrij, echte klanten in de metadata");
{
  const greentech = campagneTypeRijen(DEMO_GREENTECH_NOV, []);
  check("demo-greentech: type van de maandrij, zonder metadata", greentech.filter((r) => r.campaign_type === "SEARCH").length === 4 && greentech.every((r) => r.campaign_type), JSON.stringify(greentech));

  // Een echte klant: leeg type op de maandrij, metadata op campaign_id (ook als getal aangeleverd).
  const echt = campagneTypeRijen(
    [
      { month: "2026-04-01", campaign_id: "21890107899", campaign_type: "", impressions: 1000, clicks: 50, cost: 40 },
      { month: "2026-04-01", campaign_id: "21890107900", campaign_type: null, impressions: 2000, clicks: 20, cost: 10 },
      { month: "2026-04-01", campaign_id: "99", impressions: 10, clicks: 1, cost: 1 },
    ],
    [{ campaign_id: 21890107899, campaign_type: "SEARCH" }, { campaign_id: "21890107900", campaign_type: "SHOPPING" }]
  );
  check("echte vorm: SEARCH en SHOPPING uit de metadata, onbekend blijft null",
    echt[0].campaign_type === "SEARCH" && echt[1].campaign_type === "SHOPPING" && echt[2].campaign_type === null, JSON.stringify(echt));

  const tekst = formatComparisonFacts(computeComparisonFacts({ accountData: DEMO_ACCOUNT_NOV, monthlyTargets: null, kpiTargets: null, lastCompleteMonth: 11, sectorBenchmarks: rijen("ecommerce_mid_ticket"), campaignTypeData: greentech, accountType: "ecommerce_roas" }));
  // Search november: 96000 vertoningen, 5060 klikken, €8600 (GRA, Brand, GRN, GRT).
  check("demo-greentech: Search-CTR 5.27% beter dan sector", tekst.includes("- CTR Search-campagnes: 5.27% → beter dan sector (sector mediaan: 4.5%, top 10%: 11%)"), tekst);
  check("demo-greentech: Search-CPC €1.7 beter dan sector", tekst.includes("- Gem. CPC Search-campagnes: €1.7 → beter dan sector (lager is beter) (sector mediaan: €2)"), tekst);
  // Performance Max telt niet als Shopping.
  check("demo-greentech: geen Shopping-campagnes", tekst.includes("- CTR Shopping-campagnes: geen Shopping-campagnes in deze maand"), tekst);

  // demo-grt: geen type op de maandrij en geen metadata. Dat is NIET "geen Search-campagnes".
  const grtTekst = formatComparisonFacts(computeComparisonFacts({ accountData: DEMO_ACCOUNT_NOV, monthlyTargets: null, kpiTargets: null, lastCompleteMonth: 11, sectorBenchmarks: rijen("ecommerce_mid_ticket"), campaignTypeData: campagneTypeRijen(DEMO_GRT_NOV, []), accountType: "ecommerce_roas" }));
  check("demo-grt: type onbekend gemeld, niet 'geen Search-campagnes'",
    grtTekst.includes("- CTR Search-campagnes: campagnetype onbekend voor 100% van de vertoningen in deze maand") && !grtTekst.includes("geen Search-campagnes"), grtTekst);

  // Deels bekend: bij echte klanten krijgt 61% van de maandrijen een type. Te weinig voor een oordeel.
  const met = (typeRijen: Parameters<typeof computeComparisonFacts>[0]["campaignTypeData"]) =>
    computeComparisonFacts({ accountData: DEMO_ACCOUNT_NOV, monthlyTargets: null, kpiTargets: null, lastCompleteMonth: 11, sectorBenchmarks: rijen("ecommerce_mid_ticket"), accountType: "ecommerce_roas", campaignTypeData: typeRijen });
  const deels = met([
    { month: "2026-11-01", campaign_type: "SEARCH", impressions: 60000, clicks: 3000, cost: 5000 },
    { month: "2026-11-01", campaign_type: null, impressions: 40000, clicks: 2000, cost: 3000 },
  ]);
  check("40% onbekend: Search niet beoordeeld", !deels.benchmarkLabels.some((b) => b.metric === "ctr_search") && deels.benchmarkNietBeoordeeld.some((n) => n.metric === "ctr_search" && /40%/.test(n.reden)), JSON.stringify(deels.benchmarkNietBeoordeeld));
  const weinig = met([
    { month: "2026-11-01", campaign_type: "SEARCH", impressions: 95000, clicks: 4750, cost: 8000 },
    { month: "2026-11-01", campaign_type: null, impressions: 5000, clicks: 100, cost: 50 },
  ]);
  check("5% onbekend: Search wel beoordeeld", weinig.benchmarkLabels.some((b) => b.metric === "ctr_search"));
  const andereMaand = met(campagneTypeRijen(DEMO_GREENTECH_NOV.map((r) => ({ ...r, month: "2026-10-01" }))));
  check("geen campagnerijen in de maand: dat gemeld, niet 'geen Search-campagnes'", andereMaand.benchmarkNietBeoordeeld.some((n) => n.metric === "ctr_search" && n.reden === "geen campagnecijfers voor deze maand"), JSON.stringify(andereMaand.benchmarkNietBeoordeeld));
}

console.log(`\n${passed} geslaagd, ${failed} gefaald`);
if (failed > 0) process.exit(1);
