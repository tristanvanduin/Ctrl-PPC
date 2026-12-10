// Het geschatte jaardoel (lib/analysis/standaard-jaardoel.ts, regels A en B) en de budgetstatus
// (lib/pacing/budget-status.ts, regel C), op de reeks van het account waarmee het misging.
//
// AANLEIDING (10 december 2026). Een Google-account met data vanaf oktober 2025 kreeg in 2026 op het
// Overzicht: "Budget 121% — € 295.814 / € 243.493 — Op schema" in groen, "Jaarbudget is al op" in de
// health score, een omzetdoel van € 68.563 met "390% gerealiseerd", een ROAS-doel van 0,28 en "CPA
// boven het doel van € 178". Alle doelen waren de schatting "vorig jaar +10%"; de omzetreeks sprong
// per maand van € 177 tot € 87.692 bij vrijwel gelijke kosten (verkeerd ingestelde conversieacties).
//
// De fixture is de maandreeks van dat account (ads_account_monthly, kosten / conversies / omzet),
// onder een neutraal id. Draaien: tsx lib/analysis/__geschat_jaardoel_test.ts

import { createRequire } from "node:module";
import {
  eersteMaandMetKosten, geenDoelZin, geschatJaardoel, kanaalBegintInVorigJaar, jaarVolledigGemeten, jaardoelMetSchatting,
  omzetmetingOnbetrouwbaar, OMZET_ROAS_FACTOR_MAX, schattingUitJaren, standaardJaardoel, type Reeksmaand,
} from "./standaard-jaardoel";
import { actieveMetrics, computeForecast } from "../forecast";
import { computeHealthScore } from "../health-score";
import { buildClientDataFromApi, type ApiMonthlyData, type YearDataInput } from "../api/adapter";
import { budgetStatus } from "../pacing/budget-status";
import type { ClientHistoricalData } from "../types";

const req = createRequire(__filename);

let passed = 0, failed = 0;
function check(label: string, cond: boolean, detail = ""): void {
  if (cond) { passed += 1; console.log(`  ok    ${label}`); }
  else { failed += 1; console.error(`  FAIL  ${label}  ${detail}`); }
}

// ── De reeks ─────────────────────────────────────────────────────────────────────────────────────
// [maand, kosten, conversies, omzet]; december 2026 is de lopende maand (t/m de 9e).
const KLANT_A: [string, number, number, number][] = [
  ["2025-10", 18648, 140, 10117], ["2025-11", 27880, 148, 8991], ["2025-12", 27503, 160, 1351],
  ["2026-01", 28417, 156, 11518], ["2026-02", 28137, 87, 11908], ["2026-03", 27087, 71, 835],
  ["2026-04", 18179, 76, 781], ["2026-05", 26106, 79, 11802], ["2026-06", 26738, 81, 889],
  ["2026-07", 26881, 78, 68720], ["2026-08", 27409, 75, 48391], ["2026-09", 29885, 47, 20929],
  ["2026-10", 28217, 70, 87692], ["2026-11", 28758, 81, 3861], ["2026-12", 7958, 10, 177],
];
const reeksVan = (rijen: [string, number, number, number][]): Reeksmaand[] =>
  rijen.map(([maand, adSpend, conversions, revenue]) => ({ maand, adSpend, conversions, revenue }));
const reeksA = reeksVan(KLANT_A);

/** De vorm van de routes: historische jaren plus het lopende jaar, maand 1-12. */
function alsJaren(rijen: [string, number, number, number][], huidigJaar: number) {
  const api = (m: number, kosten: number, conv: number, omzet: number): ApiMonthlyData =>
    ({ month: m, conversions: conv, revenue: omzet, adSpend: kosten, impressions: 0, clicks: 0, ctr: 0, avgCpc: 0, conversionRate: 0 });
  const perJaar = new Map<number, ApiMonthlyData[]>();
  for (const [maand, k, c, o] of rijen) {
    const j = Number(maand.slice(0, 4));
    perJaar.set(j, [...(perJaar.get(j) ?? []), api(Number(maand.slice(5, 7)), k, c, o)]);
  }
  const historie: YearDataInput[] = [...perJaar.entries()].filter(([j]) => j < huidigJaar).sort(([a], [b]) => a - b)
    .map(([year, monthly]) => ({ year, monthly, weekly: [] }));
  return { historie, huidig: perJaar.get(huidigJaar) ?? [] };
}

/** De route-uitvoer zoals de browser hem omzet: rekendoel plus herkomst. */
function routeData(rijen: [string, number, number, number][], gerealiseerdTot = 11): ClientHistoricalData {
  const { historie, huidig } = alsJaren(rijen, 2026);
  const { targetCurrentYear, doelHerkomst } = schattingUitJaren(historie, 2026, huidig, gerealiseerdTot);
  const data = buildClientDataFromApi("klant-a", historie, huidig.filter((m) => m.month <= gerealiseerdTot), [], targetCurrentYear, 2026, gerealiseerdTot);
  return { ...data, doelHerkomst };
}

// ── Regel A ──────────────────────────────────────────────────────────────────────────────────────
console.log("Regel A: alleen een geschat doel op een volledig gemeten vorig jaar");
{
  check("de reeks begint in oktober 2025", eersteMaandMetKosten(reeksA) === "2025-10");
  check("2025 is niet volledig gemeten (drie van de twaalf maanden)", !jaarVolledigGemeten(reeksA, 2025));
  const s = geschatJaardoel(reeksA, 2026, 11);
  check("geen doel voor conversies, omzet en budget: null, geen 0", s.conversions === null && s.revenue === null && s.adSpend === null, JSON.stringify(s));
  const h = s.herkomst.conversions;
  check("herkomst 'geen', vorig jaar onvolledig, data vanaf oktober 2025",
    h.soort === "geen" && h.reden.soort === "vorig-jaar-onvolledig" && h.reden.vanaf === "2025-10" && h.reden.jaar === 2025, JSON.stringify(h));
  check("de ene zin", (h.soort === "geen" ? geenDoelZin(h.reden) : "") === "Geen jaardoel: vorig jaar is niet volledig gemeten. Voer een doel in bij Instellingen.");
  // Het rekendoel is wat de prognose altijd gebruikte (vorig jaar +10% over drie maanden), nooit te tonen.
  check("het rekendoel is de oude regel op de drie maanden", JSON.stringify(s.rekendoel) === JSON.stringify(standaardJaardoel({ conversions: 448, revenue: 20459, adSpend: 74031 })), JSON.stringify(s.rekendoel));

  // Een maand zonder kosten (alleen conversies, of geen rij) breekt het jaar ook.
  const vol = Array.from({ length: 12 }, (_, i) => ({ maand: `2025-${String(i + 1).padStart(2, "0")}`, adSpend: 100, conversions: 5, revenue: 500 }));
  check("twaalf maanden met kosten: volledig", jaarVolledigGemeten(vol, 2025));
  check("één maand met 0 kosten: niet volledig", !jaarVolledigGemeten(vol.map((m, i) => (i === 6 ? { ...m, adSpend: 0 } : m)), 2025));
  check("één maand zonder rij: niet volledig", !jaarVolledigGemeten(vol.filter((_, i) => i !== 0), 2025));
  // Alle kanalen samen: de som per maand telt. Google heel 2025 plus een Microsoft vanaf juli is vol.
  const microsoft = vol.slice(6).map((m) => ({ ...m, adSpend: 40 }));
  check("blended: Google vol plus een deeljaar Microsoft is samen vol", jaarVolledigGemeten([...vol, ...microsoft], 2025));
  check("blended: alleen het deeljaar is niet vol", !jaarVolledigGemeten(microsoft, 2025));

  // Het hele pad van de route: computeForecast, en wat de schermen lezen.
  const data = routeData(KLANT_A);
  const f = computeForecast(data);
  check("de prognose heeft geen jaardoel (0 met herkomst 'geen', dus geen getal op een scherm)",
    f.conversions.kpi.annualTarget === 0 && f.revenue.kpi.annualTarget === 0 && f.adSpend.kpi.annualTarget === 0 && f.roas.kpi.annualTarget === 0 && f.cpa.kpi.annualTarget === 0,
    [f.conversions.kpi.annualTarget, f.revenue.kpi.annualTarget, f.adSpend.kpi.annualTarget, f.roas.kpi.annualTarget, f.cpa.kpi.annualTarget].join(" "));
  check("geen verwachting en geen afwijking", f.conversions.points.every((p) => p.expected === 0) && f.conversions.kpi.diffPct === 0 && f.adSpend.kpi.ytdExpected === 0);
  check("geen budgetadvies ('CPA boven het doel van € 178' kan niet meer)", !f.budgetRecommendation.behindTarget && f.budgetRecommendation.cpaTarget === null, JSON.stringify(f.budgetRecommendation));
  // De prognose zelf blijft wat hij was: het doel gaat er pas na het rekenen uit.
  const zonderHerkomst = computeForecast({ ...data, doelHerkomst: undefined });
  check("de prognose verandert niet (zelfde jaarprognose met en zonder herkomst)",
    f.conversions.kpi.adjustedAnnual === zonderHerkomst.conversions.kpi.adjustedAnnual && f.adSpend.kpi.adjustedAnnual === zonderHerkomst.adSpend.kpi.adjustedAnnual,
    `${f.conversions.kpi.adjustedAnnual} / ${zonderHerkomst.conversions.kpi.adjustedAnnual}`);
  check("het gerealiseerde blijft: € 295.814 kosten t/m november", f.adSpend.kpi.ytdRealized === 295814, String(f.adSpend.kpi.ytdRealized));

  const health = computeHealthScore(f);
  const doel = health.factors.find((x) => x.name === "Doelstelling")!;
  const budget = health.factors.find((x) => x.name === "Budget")!;
  check("health Doelstelling: niet beoordeeld, met de reden", !doel.assessed && doel.description.startsWith("Geen jaardoel: vorig jaar is niet volledig gemeten."), doel.description);
  check("health Budget: niet beoordeeld, nooit 'Jaarbudget is al op'", !budget.assessed && !/al op/.test(budget.description) && /vorig jaar is niet volledig gemeten/.test(budget.description), budget.description);
  check("geen anomalie 'jaardoel in gevaar'", !health.anomalies.some((a) => /jaardoel/i.test(a.title)));
}

// ── Hoe 1.370 / € 68.563 / € 243.493 ontstonden ─────────────────────────────────────────────────
// Live leest de Google-route vijf jaar terug, de database (sync) alleen de laatste ~14 maanden. Het
// scherm toonde 1.370 = round(1.245 x 1,10), € 68.563 = round(62.330 x 1,10) en € 243.493 =
// round(231.898 x 1,05): de live API gaf voor 2025 in totaal ~€ 231.898 kosten, 1.245 conversies en
// € 62.330 omzet, ruim meer dan oktober-december in de database (€ 74.031 / 448 / € 20.459). Hier
// gereconstrueerd met januari-september 2025 gelijk verdeeld over het verschil: dan is 2025 vol, staat
// regel A de schatting toe, en houdt regel B toch het omzetdoel tegen.
console.log("Het scherm van de eigenaar: vorig jaar vol (live), omzetmeting onbetrouwbaar");
{
  const jansep: [string, number, number, number][] = Array.from({ length: 9 }, (_, i) =>
    [`2025-${String(i + 1).padStart(2, "0")}`, i < 8 ? 17541 : 231898 - 74031 - 8 * 17541, i < 8 ? 89 : 1245 - 448 - 8 * 89, i < 8 ? 4652 : 62330 - 20459 - 8 * 4652]);
  const live = [...jansep, ...KLANT_A];
  const s = geschatJaardoel(reeksVan(live), 2026, 11);
  check("conversiedoel 1.370 en budget € 243.493, zoals op het scherm", s.conversions === 1370 && s.adSpend === 243493, JSON.stringify(s));
  const omzet = s.herkomst.revenue;
  check("geen omzetdoel: de omzetmeting wisselt te sterk (ROAS 0,03 tot 3,11)",
    s.revenue === null && omzet.soort === "geen" && omzet.reden.soort === "omzetmeting" && omzet.reden.laagsteRoas < 0.04 && omzet.reden.hoogsteRoas > 3.1,
    JSON.stringify(omzet));
  check("het rekendoel kent de oude € 68.563 nog (alleen voor de prognose)", s.rekendoel.revenue === 68563);

  const data = routeData(live);
  const f = computeForecast(data);
  check("omzet en ROAS zonder doel, conversies en CPA met", f.revenue.kpi.annualTarget === 0 && f.roas.kpi.annualTarget === 0 && f.conversions.kpi.annualTarget === 1370 && f.cpa.kpi.annualTarget > 0,
    `${f.revenue.kpi.annualTarget} ${f.roas.kpi.annualTarget} ${f.conversions.kpi.annualTarget} ${f.cpa.kpi.annualTarget}`);

  // Regel C op hetzelfde scherm: € 295.814 van € 243.493, voor het einde van het jaar.
  const b = budgetStatus({
    ytdRealized: f.adSpend.kpi.ytdRealized, ytdExpected: f.adSpend.kpi.ytdExpected, annualTarget: f.adSpend.kpi.annualTarget,
    gerealiseerdTot: f.adSpend.kpi.realizedThroughMonth, herkomst: f.doelHerkomst?.adSpend,
  });
  check("budget 121% van een geschat budget: rood, 'Boven geschat jaarbudget', nooit 'Op schema'", b.soort === "overschreden" && b.kleur === "#ef4444" && b.label === "Boven geschat jaarbudget", JSON.stringify(b));
  const budgetFactor = computeHealthScore(f).factors.find((x) => x.name === "Budget")!;
  check("health: 'Boven het geschatte budget (vorig jaar +5%)', niet 'Jaarbudget is al op'",
    /^Boven het geschatte budget \(vorig jaar \+5%\): € 295\.814 van € 243\.493 besteed$/.test(budgetFactor.description.replace(/\u00a0/g, " ")), budgetFactor.description);

  // De pacingkaart zelf.
  const React = req("react") as typeof import("react");
  const { renderToStaticMarkup } = req("react-dom/server") as typeof import("react-dom/server");
  const { PacingMonitorView } = req("../../components/dashboard/pacing-monitor") as typeof import("../../components/dashboard/pacing-monitor");
  const html = renderToStaticMarkup(React.createElement(PacingMonitorView, { data }));
  const status = html.match(/data-budgetstatus="([^"]+)"[^>]*>([^<]+)</);
  check("pacingkaart: de budgetstatus is 'Boven geschat jaarbudget', in het rood", status?.[1] === "overschreden" && status?.[2] === "Boven geschat jaarbudget" && /#ef4444[^>]*data-budgetstatus/.test(html), String(status?.[0]));
  check("pacingkaart: het budget heet geschat", /€\s?243\.493 \(geschat\)/.test(html.replace(/&nbsp;| /g, " ")));
}

// ── Regel B ──────────────────────────────────────────────────────────────────────────────────────
console.log("Regel B: de omzetmeting");
{
  const m = (roas: number[], kosten = 1000) => roas.map((r, i) => ({ maand: `2025-${String(i + 1).padStart(2, "0")}`, adSpend: kosten, conversions: 10, revenue: r * kosten }));
  // Het oordeel rekent zonder de uiterste maand aan elke kant: de op één na hoogste tegen de op één na
  // laagste. (Eerst min/max; review 10 december 2026: dan hing het oordeel aan één maand.)
  check(`factor ${OMZET_ROAS_FACTOR_MAX} precies (zonder uitersten): nog betrouwbaar`, omzetmetingOnbetrouwbaar(m([0.5, 1, 2, 10, 5, 30])) === null);
  check("factor 10,5 (zonder uitersten): onbetrouwbaar", omzetmetingOnbetrouwbaar(m([0.5, 1, 2, 10.5, 5, 30])) !== null);
  check("één piekmaand (1,5 tot 12, één maand 22): betrouwbaar; met min/max was het factor 15",
    omzetmetingOnbetrouwbaar(m([1.47, 1.91, 3.82, 4.27, 4.74, 4.91, 5.1, 5.23, 5.95, 7.09, 8.79, 10.7, 12.14, 22.24])) === null);
  check("één maand met kosten en 0 omzet: een uitschieter, betrouwbaar", omzetmetingOnbetrouwbaar(m([2, 2.5, 0, 3, 2.2, 2.8])) === null);
  check("twee maanden met kosten en 0 omzet: onbetrouwbaar", omzetmetingOnbetrouwbaar(m([2, 2.5, 0, 3, 0, 2.8])) !== null);
  const twee = omzetmetingOnbetrouwbaar(m([2, 2.5, 0, 3, 0, 2.8]));
  check("de tekst noemt de echte uitersten (0 tot 3)", twee?.laagsteRoas === 0 && twee?.hoogsteRoas === 3, JSON.stringify(twee));
  check("een seizoen met een piek (1,5 tot 6): betrouwbaar", omzetmetingOnbetrouwbaar(m([1.5, 2, 3, 6, 2.5, 2])) === null);
  check("geen omzet in de hele reeks (leadgen): geen oordeel", omzetmetingOnbetrouwbaar(m([0, 0, 0, 0, 0, 0])) === null);
  const kleineMaand = [...m([2, 2.2, 2.4, 2.1, 2.3]), { maand: "2025-06", adSpend: 50, conversions: 1, revenue: 2000 }];
  check("een maand met weinig kosten (onder een kwart van de mediaan) telt niet mee", omzetmetingOnbetrouwbaar(kleineMaand) === null);
  check("onder vijf meetellende maanden: geen oordeel", omzetmetingOnbetrouwbaar(m([0.1, 5, 0, 0])) === null);
  check("de reeks van klant A: onbetrouwbaar", omzetmetingOnbetrouwbaar(reeksA.filter((x) => x.maand <= "2026-11")) !== null);
}

// ── Tegenvoorbeelden ─────────────────────────────────────────────────────────────────────────────
console.log("Tegenvoorbeeld: een volledig gemeten vorig jaar houdt zijn schatting exact");
{
  // De greentech-vorm (lib/__overzicht_hoogte_test.ts): heel 2025, ROAS 1,5 tot 2,4.
  const J2025: [number, number, number][] = [[88, 11100, 17010], [92, 11050, 17440], [103, 11150, 19300], [113, 11100, 21010],
    [127, 11050, 23640], [143, 11150, 26670], [138, 11100, 26060], [134, 11050, 25630],
    [117, 11150, 23130], [105, 11100, 20830], [93, 11050, 18490], [87, 11150, 17210]];
  const J2026: [number, number, number][] = [[90, 12000, 17190], [243, 16700, 17110], [244, 16800, 36030], [337, 19500, 47530],
    [355, 19700, 50430], [361, 19550, 52170], [418, 25950, 62930], [370, 23650, 56930]];
  const rijen: [string, number, number, number][] = [
    ...J2025.map(([c, k, o], i): [string, number, number, number] => [`2025-${String(i + 1).padStart(2, "0")}`, k, c, o]),
    ...J2026.map(([c, k, o], i): [string, number, number, number] => [`2026-${String(i + 1).padStart(2, "0")}`, k, c, o]),
  ];
  const som = (i: number) => J2025.reduce((s, r) => s + r[i], 0);
  const oud = standaardJaardoel({ conversions: som(0), revenue: som(2), adSpend: som(1) });
  const s = geschatJaardoel(reeksVan(rijen), 2026, 8);
  check("conversies, omzet en budget exact vorig jaar +10/+10/+5%", s.conversions === oud.conversions && s.revenue === oud.revenue && s.adSpend === oud.adSpend, `${JSON.stringify(s)} / ${JSON.stringify(oud)}`);
  check("herkomst: de schatting", s.herkomst.conversions.soort === "standaard" && s.herkomst.revenue.soort === "standaard" && s.herkomst.adSpend.soort === "standaard");
  const f = computeForecast(routeData(rijen, 8));
  const fOud = computeForecast({ ...routeData(rijen, 8), doelHerkomst: undefined });
  check("de prognose is die van vóór deze regels, met hetzelfde doel", f.conversions.kpi.annualTarget === oud.conversions && f.conversions.kpi.diffPct === fOud.conversions.kpi.diffPct && f.adSpend.kpi.annualTarget === oud.adSpend);
}

console.log("Tegenvoorbeeld: een ingevoerd doel wint altijd");
{
  const s = geschatJaardoel(reeksA, 2026, 11);
  const kanaal = jaardoelMetSchatting({ conversions: 900, revenue: 0, adSpend: 250000 }, s);
  check("client_targets: conversies en budget ingevoerd, omzet zonder doel", kanaal.targetCurrentYear.conversions === 900 && kanaal.doelHerkomst.conversions.soort === "absoluut"
    && kanaal.targetCurrentYear.adSpend === 250000 && kanaal.doelHerkomst.adSpend.soort === "absoluut" && kanaal.doelHerkomst.revenue.soort === "geen", JSON.stringify(kanaal));
  const f = computeForecast({ ...routeData(KLANT_A), targetCurrentYear: kanaal.targetCurrentYear, doelHerkomst: kanaal.doelHerkomst });
  check("in de prognose: het ingevoerde doel staat, de omzet niet", f.conversions.kpi.annualTarget === 900 && f.adSpend.kpi.annualTarget === 250000 && f.revenue.kpi.annualTarget === 0);
}

async function instellingen(): Promise<void> {
  // Instellingen (mergeKpiTargets): een vast doel van 1.000 conversies en een CPA van € 300, opgeslagen.
  const opslag = new Map<string, string>();
  Object.assign(globalThis, {
    window: {}, document: { cookie: "" },
    localStorage: { getItem: (k: string) => opslag.get(k) ?? null, setItem: (k: string, v: string) => { opslag.set(k, v); }, removeItem: (k: string) => { opslag.delete(k); } },
  });
  process.env.NEXT_PUBLIC_SUPABASE_URL ??= "http://localhost:54321";
  process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY ??= "test-anon-key";
  const kpi = { conversionsMode: "absolute", conversionsGrowthPct: 0, conversionsAbsolute: 1000, revenueMode: "growth", revenueGrowthPct: 15, revenueAbsolute: 0, roasTarget: 0, cpaTarget: 300 };
  opslag.set("rm-dashboard-settings-klant-a", JSON.stringify({ clientId: "klant-a", conversionActions: [], conversionLagDays: 3, kpiTargets: kpi, kpiDoelenOpgeslagen: true }));
  const { mergeKpiTargets } = await import("../kpi-target-merge");
  const samen = mergeKpiTargets("klant-a", routeData(KLANT_A));
  const f = computeForecast(samen);
  check("Instellingen: 1.000 conversies wint, met herkomst absoluut", f.conversions.kpi.annualTarget === 1000 && samen.doelHerkomst?.conversions.soort === "absoluut", JSON.stringify(samen.doelHerkomst));
  check("Instellingen: het budget uit CPA x doel (€ 300.000) is ingevoerd", f.adSpend.kpi.annualTarget === 300000 && samen.doelHerkomst?.adSpend?.soort === "absoluut", `${f.adSpend.kpi.annualTarget} ${JSON.stringify(samen.doelHerkomst?.adSpend)}`);
  check("Instellingen: een groei van 15% op een onvolledig vorig jaar geeft GEEN omzetdoel", f.revenue.kpi.annualTarget === 0 && samen.doelHerkomst?.revenue.soort === "geen", `${f.revenue.kpi.annualTarget} ${JSON.stringify(samen.doelHerkomst?.revenue)}`);

  // De inzichten (components/insights/insights-block.tsx) leest getClientSettings, dus hier, met de
  // nagebootste opslag. Een klant zonder opgeslagen doel: alleen de schatting, en die mocht niet.
  const { generateInsights } = await import("../../components/insights/insights-block");
  const zonder = generateInsights(computeForecast(routeData(KLANT_A)), "klant-b", {}).map((i) => i.text);
  check("inzichten: geen 'op schema' en geen 'Factor voor prognose' zonder doel", zonder.every((t) => !/op schema|Factor voor prognose|binnen 5% van de doelstellingen/i.test(t)), zonder.join(" | "));
  check("inzichten: één zin waarom", zonder.some((t) => t === "Geen jaardoel: vorig jaar is niet volledig gemeten. Voer een doel in bij Instellingen."), zonder.join(" | "));
  const vol: [string, number, number, number][] = Array.from({ length: 12 }, (_, i) => [`2025-${String(i + 1).padStart(2, "0")}`, 20000, 100, 60000]);
  const met = generateInsights(computeForecast(routeData([...vol, ...KLANT_A.filter(([m]) => m >= "2026")])), "klant-b", {}).map((i) => i.text);
  check("inzichten met een doel: de maandratio's blijven", met.some((t) => /Maand-voor-maand performance ratio/.test(t)), met.join(" | "));
}

// ── Zonder doel op de schermen die eerst "100%, op schema" zeiden (review 10 december 2026) ──────
// Zonder doel is de verwachting 0 en de ratio 1 (zonderDoelResultaat). Maandprestaties, het maandpaneel,
// de inzichten, het rapport, Code Rood en de prompts lazen dat als "Verwacht 0, Ratio 100%" in groen.
console.log("Zonder doel: geen verwachting, ratio of 'op schema' op de schermen");
const tekstVan = (html: string) => html.replace(/<[^>]+>/g, " ").replace(/&nbsp;| /g, " ").replace(/\s+/g, " ");
{
  const React = req("react") as typeof import("react");
  const { renderToStaticMarkup } = req("react-dom/server") as typeof import("react-dom/server");
  const data = routeData(KLANT_A);
  const f = computeForecast(data);

  // Maandprestaties (components/dashboard/monthly-overview.tsx).
  const { MonthlyOverviewView } = req("../../components/dashboard/monthly-overview") as typeof import("../../components/dashboard/monthly-overview");
  const mo = renderToStaticMarkup(React.createElement(MonthlyOverviewView, { data, forecast: f, vandaag: "2026-12-10" }));
  const moT = tekstVan(mo);
  check("Maandprestaties: geen 'Ratio' en geen '100%'", !/Ratio/.test(moT) && !/100[,.]?\d*\s?%/.test(moT), moT.slice(0, 600));
  check("Maandprestaties: 'Verwacht —', niet 'Verwacht 0'", /Verwacht —/.test(moT) && !/Verwacht 0/.test(moT), moT.slice(0, 600));
  check("Maandprestaties: geen groen en geen rood oordeel", !/text-green-600|text-red-500|bg-green-|bg-red-|border-green-|border-red-/.test(mo));
  check("Maandprestaties: het gerealiseerde staat er (november 81)", /Gerealiseerd 81/.test(moT), moT.slice(0, 400));
  check("Maandprestaties: één zin waarom", (mo.match(/data-geen-doel/g) ?? []).length === 1 && moT.includes("Geen jaardoel: vorig jaar is niet volledig gemeten. Voer een doel in bij Instellingen."));

  // Met een doel (het volle vorige jaar van de tegenvoorbeelden) blijft de ratio staan.
  const vol: [string, number, number, number][] = Array.from({ length: 12 }, (_, i) => [`2025-${String(i + 1).padStart(2, "0")}`, 20000, 100, 60000]);
  const dataVol = routeData([...vol, ...KLANT_A.filter(([m]) => m >= "2026")]);
  const fVol = computeForecast(dataVol);
  const moVol = tekstVan(renderToStaticMarkup(React.createElement(MonthlyOverviewView, { data: dataVol, forecast: fVol, vandaag: "2026-12-10" })));
  check("Maandprestaties met een doel: ratio en verwachting zoals altijd", /Ratio/.test(moVol) && /Verwacht \d/.test(moVol) && !moVol.includes("Geen jaardoel"), moVol.slice(0, 400));

  // Het maandpaneel van de trendgrafieken (components/dashboard/maand-metrieken-popover.tsx).
  const { MaandMetriekenPopover } = req("../../components/dashboard/maand-metrieken-popover") as typeof import("../../components/dashboard/maand-metrieken-popover");
  const nov = { key: "2026-11", year: 2026, month: 11, conversions: 81, revenue: 3861, adSpend: 28758, weeks: [] };
  const pop = renderToStaticMarkup(React.createElement(MaandMetriekenPopover, { maand: nov, forecast: f, prognoseJaar: 2026, onClose: () => {} }));
  const popT = tekstVan(pop);
  check("maandpaneel: geen 'verwacht 0' en geen percentage", !/verwacht/.test(popT) && !/\d\s?%/.test(popT) && !/text-green-600|text-red-500/.test(pop), popT);
  const popVol = tekstVan(renderToStaticMarkup(React.createElement(MaandMetriekenPopover, { maand: nov, forecast: fVol, prognoseJaar: 2026, onClose: () => {} })));
  check("maandpaneel met een doel: 'verwacht' en het percentage blijven", /verwacht/.test(popVol) && /\d\s?%/.test(popVol), popVol);

  // Rule B alleen: conversies met doel, omzet zonder. Het paneel toont verwacht bij conversies, niet bij omzet.
  const jansep: [string, number, number, number][] = Array.from({ length: 9 }, (_, i) =>
    [`2025-${String(i + 1).padStart(2, "0")}`, i < 8 ? 17541 : 231898 - 74031 - 8 * 17541, i < 8 ? 89 : 1245 - 448 - 8 * 89, i < 8 ? 4652 : 62330 - 20459 - 8 * 4652]);
  const fB = computeForecast(routeData([...jansep, ...KLANT_A]));
  const popB = tekstVan(renderToStaticMarkup(React.createElement(MaandMetriekenPopover, { maand: nov, forecast: fB, prognoseJaar: 2026, onClose: () => {} })));
  check("maandpaneel, alleen regel B: conversies met verwachting, omzet en ROAS zonder", /Conversies Gerealiseerd · verwacht/.test(popB) && /Omzet Gerealiseerd · geen doel/.test(popB) && /ROAS Gerealiseerd · geen doel/.test(popB), popB);

  // Welke metrics een kaart krijgen (lib/forecast.ts, actieveMetrics).
  check("actieveMetrics: met omzet blijven alle vier zichtbaar (meetprobleem, geen keuze)", actieveMetrics(f).join(",") === "conversions,revenue,roas,cpa", actieveMetrics(f).join(","));
  const lead = computeForecast(routeData(KLANT_A.map(([m, k, c]) => [m, k, c, 0] as [string, number, number, number])));
  check("actieveMetrics: leadgen zonder omzet krijgt geen lege Omzet- en ROAS-kaart", actieveMetrics(lead).join(",") === "conversions,cpa", actieveMetrics(lead).join(","));

  // Het rapport (components/dashboard/report-export.tsx): de maandregel heeft geen ratio.
  const { maandRegel } = req("../../components/dashboard/report-export") as typeof import("../../components/dashboard/report-export");
  check("rapport: maandregel zonder verwachting en ratio", maandRegel(f.conversions.points[10]) === "| Nov | - | 81 | Gerealiseerd | - |", maandRegel(f.conversions.points[10]));

  // Code Rood (lib/adoptie/detecteer-code-rood.ts): zonder doel niet beoordeeld, geen [0, 0].
  const { forecastSignaalVoor } = req("../adoptie/detecteer-code-rood") as typeof import("../adoptie/detecteer-code-rood");
  check("Code Rood: zonder enig doel geen forecastsignaal (null, niet 0% afwijking)", forecastSignaalVoor(f, "ecommerce_roas") === null && forecastSignaalVoor(f, "leadgen_cpa") === null);
  const sigB = forecastSignaalVoor(fB, "ecommerce_roas");
  check("Code Rood, alleen regel B: een ROAS-account valt terug op de conversies", sigB !== null && sigB.afwijkingenPct.length > 0 && sigB.afwijkingenPct.some((x) => x !== 0), JSON.stringify(sigB));
  // Een gezonde omzetmeting (ROAS 3 met wat ruis): omzetdoel, en dan rekent Code Rood op omzet zoals altijd.
  const fOmzet = computeForecast(routeData([...vol, ...KLANT_A.filter(([m]) => m >= "2026").map(([m, k, c], i) => [m, k, c, k * (2.6 + (i % 3) * 0.3)] as [string, number, number, number])]));
  const sigVol = forecastSignaalVoor(fOmzet, "ecommerce_roas");
  const opOmzet = fOmzet.revenue.points.filter((p) => p.realized !== null).slice(-2).map((p) => Math.round((p.monthRatio - 1) * 100));
  check("Code Rood met omzetdoel: op omzet zoals altijd", fOmzet.revenue.kpi.annualTarget > 0 && JSON.stringify(sigVol?.afwijkingenPct) === JSON.stringify(opOmzet), `${fOmzet.revenue.kpi.annualTarget} ${JSON.stringify(sigVol)} ${JSON.stringify(opOmzet)}`);

  // De prompts (lib/analysis/compute-targets.ts, comparison-facts.ts).
  const ct = req("./compute-targets") as typeof import("./compute-targets");
  check("maandtargetRegel: geen 'verwacht 0 conversies' naast een omzetdoel", ct.maandtargetRegel({ conversions: 0, revenue: 12000, adSpend: 0 }) === "verwacht €12000 omzet", ct.maandtargetRegel({ conversions: 0, revenue: 12000, adSpend: 0 }));
  check("maandtargetRegel: helemaal niets is 'geen maandtarget'", ct.maandtargetRegel({ conversions: 0, revenue: 0, adSpend: 0 }) === "geen maandtarget");
  check("maandtargetRegel met doel: zoals altijd", ct.maandtargetRegel({ conversions: 81, revenue: 12000, adSpend: 20000 }, undefined, { metSpend: true }) === "verwacht 81 conversies, €12000 omzet, €20000 spend");
  check("Verwacht deze maand: zonder conversiedoel geen '0 conversies'", ct.verwachtDezeMaandRegel({ conversions: 0 }) === "Verwacht deze maand: geen conversiedoel" && ct.verwachtDezeMaandRegel({ conversions: 81 }) === "Verwacht deze maand: 81 conversies");
  const geenTekst = ct.geenMaandtargetsTekst({ forecast: f } as Parameters<typeof ct.geenMaandtargetsTekst>[0]) ?? "";
  check("geen maandtargets: 'data vanaf oktober 2025', niet '2025-10'", geenTekst.includes("(data vanaf oktober 2025)") && !geenTekst.includes("2025-10"), geenTekst);
  check("geen maandtargets: een groeidoel geeft geen 'op schema'", /zeg niet of het account op schema ligt/.test(geenTekst));
  const { computePacingFacts, formatPacingFacts } = req("./comparison-facts") as typeof import("./comparison-facts");
  const pacing = formatPacingFacts(computePacingFacts({ mtd: { conversies: 10, conversiewaarde: 177 }, today: "2026-12-09", targets: { conversies: 0, conversiewaarde: 0 } }));
  check("pacing in de prompt: target 0 is 'geen maandtarget vastgelegd', nooit 'maandtarget 0'", !/maandtarget 0/.test(pacing) && (pacing.match(/geen maandtarget vastgelegd/g) ?? []).length === 2, pacing);
}

console.log("Regel C: de budgetstatus");
{
  const b = (ratio: number, o: Partial<Parameters<typeof budgetStatus>[0]> = {}) =>
    budgetStatus({ ytdRealized: 1000 * ratio, ytdExpected: 1000, annualTarget: 2000, gerealiseerdTot: 6, herkomst: { soort: "absoluut" }, ...o });
  check("95%: op schema, groen", b(0.95).soort === "op-schema" && b(0.95).kleur === "#22c55e" && b(0.95).label === "Op schema");
  check("110% precies: nog op schema", b(1.10).soort === "op-schema");
  check("115%: boven budget, oranje", b(1.15).soort === "boven" && b(1.15).kleur === "#f59e0b" && b(1.15).label === "Boven budget");
  check("121%: oranje, nooit groen", b(1.21).kleur === "#f59e0b" && b(1.21).label !== "Op schema");
  check("130%: ver boven, rood", b(1.30).soort === "ver-boven" && b(1.30).kleur === "#ef4444");
  check("jaarbudget al op in juni: rood, 'Jaarbudget overschreden'", b(2.0).soort === "overschreden" && b(2.0).label === "Jaarbudget overschreden");
  check("geschat budget: 'Boven geschat budget'", b(1.15, { herkomst: { soort: "standaard" } }).label === "Boven geschat budget");
  check("in december (12 maanden gerealiseerd) is 'al op' geen voortijdig oordeel", b(1.05, { gerealiseerdTot: 12, annualTarget: 1000 }).soort === "op-schema");
  check("80%: achterlopend, oranje", b(0.8).soort === "achter");
  check("50%: sterk achter, rood", b(0.5).soort === "sterk-achter" && b(0.5).kleur === "#ef4444");
  check("op tempo, maar de conversies sterk achter: inefficiënt", b(1.0, { conversieTempo: 0.5 }).soort === "inefficient");
  check("zonder doel: geen oordeel, grijs", b(1.2, { annualTarget: 0 }).soort === "geen-doel" && b(1.2, { herkomst: { soort: "geen", reden: { soort: "vorig-jaar-onvolledig", jaar: 2025, vanaf: "2025-10" } } }).soort === "geen-doel");
}

// Regel A per kanaal (Alle kanalen; review historie, punt 2): een kanaal dat midden in vorig jaar begint.
{
  const reeks = (van: string, tot: string): Reeksmaand[] => {
    const uit: Reeksmaand[] = [];
    for (let d = new Date(`${van}-01T00:00:00Z`); d.toISOString().slice(0, 7) <= tot; d.setUTCMonth(d.getUTCMonth() + 1)) uit.push({ maand: d.toISOString().slice(0, 7), conversions: 1, revenue: 1, adSpend: 1 });
    return uit;
  };
  const google = { kanaal: "google" as const, reeks: reeks("2024-12", "2026-11") };
  check("per kanaal: Google 24 maanden en Meta vanaf november 2025 -> Meta", JSON.stringify(kanaalBegintInVorigJaar([google, { kanaal: "meta", reeks: reeks("2025-11", "2026-11") }], 2026)) === JSON.stringify({ kanaal: "meta", vanaf: "2025-11" }));
  check("per kanaal: een kanaal vanaf januari van vorig jaar telt gewoon", kanaalBegintInVorigJaar([google, { kanaal: "meta", reeks: reeks("2025-01", "2026-11") }], 2026) === null);
  check("per kanaal: een kanaal dat pas dit jaar begint, valt erbuiten", kanaalBegintInVorigJaar([google, { kanaal: "linkedin", reeks: reeks("2026-04", "2026-11") }], 2026) === null);
  check("per kanaal: maanden zonder kosten tellen niet als begin", kanaalBegintInVorigJaar([{ kanaal: "microsoft", reeks: [{ maand: "2025-03", conversions: 0, revenue: 0, adSpend: 0 }, ...reeks("2026-02", "2026-11")] }], 2026) === null);
  const zin = geenDoelZin({ soort: "vorig-jaar-onvolledig", jaar: 2025, vanaf: "2025-11", kanaal: "meta" });
  check("per kanaal: de zin noemt het kanaal en de maand", /niet voor elk kanaal volledig gemeten \(Meta vanaf november 2025\)/.test(zin), zin);
}

instellingen().catch((e) => check("Instellingen: draait", false, String(e))).finally(() => {
  console.log(`\n${passed} geslaagd, ${failed} gefaald`);
  if (failed > 0) process.exit(1);
});
