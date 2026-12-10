/**
 * Deterministic comparison facts — precomputed before LLM narration.
 *
 * Produces exact percentage deltas, benchmark status labels, and target comparisons
 * so the LLM does NOT need to compute arithmetic. It only narrates.
 *
 * This prevents:
 * - Conflicting percentages in different steps
 * - Wrong benchmark interpretations (e.g., calling 2.16 "gemiddeld" when median is 3.68)
 * - Inconsistent target status labels
 */

// ── Types ──────────────────────────────────────────────────────────────────

export interface MetricComparison {
  metric: string;
  actual: number;
  benchmark: number;
  benchmarkType: string;     // "maandtarget" | "jaardoel" | "sector_mediaan" | "sector_top10" | "vorige_maand" | "vorig_jaar"
  deltaAbs: number;          // actual - benchmark
  deltaPct: number;          // ((actual - benchmark) / benchmark) * 100, rounded
  statusLabel: string;       // "OP SCHEMA" | "NIET OP SCHEMA" | "KRITIEK" | etc.
  direction: "hoger" | "lager" | "gelijk";
}

export interface BenchmarkLabel {
  metric: string;
  /** Leesbare naam voor in de prompt, bijv. "CTR Search-campagnes". */
  weergaveNaam: string;
  /** Eenheid van value en de sectorwaarden hieronder: CTR en conversieratio in procenten. */
  eenheid: "%" | "€" | "x";
  value: number;
  sectorLow: number | null;
  sectorMedian: number | null;
  sectorHigh: number | null;
  sectorTop10: number | null;
  label: BenchmarkLabelTekst;
  isInverse: boolean;  // true voor CPA/CPC (lager is beter)
}

export type BenchmarkLabelTekst =
  | "top 10% van de sector"
  | "ruim beter dan sector"
  | "beter dan sector"
  | "gelijk aan sector"
  | "slechter dan sector"
  | "ruim slechter dan sector"
  | "geen benchmark beschikbaar";

/** Een sectorbenchmark die er wel is maar niet beoordeeld kon worden, met de reden. */
export interface BenchmarkNietBeoordeeld {
  metric: string;
  reden: string;
  /**
   * false: alleen voor logs en tests, niet in de prompt. Geldt voor "geen campagnetypes
   * aangeleverd": dat is een gat in de pijplijn, geen eigenschap van het account, en het model
   * nam zulke redenen over in klanttekst, waar het als een datafout leest.
   */
  inPrompt: boolean;
}

export interface ComparisonFacts {
  targetComparisons: MetricComparison[];
  momComparisons: MetricComparison[];
  yoyComparisons: MetricComparison[];
  benchmarkLabels: BenchmarkLabel[];
  /**
   * Benchmarks die stil wegvielen voordat dit veld er was (search/shopping, onbekende metriek,
   * ontbrekende noemer). Ze staan nu in de prompt als "niet beoordeeld", zodat het model het
   * gat niet zelf opvult met een eigen vergelijking; behalve wat `inPrompt: false` draagt.
   */
  benchmarkNietBeoordeeld: BenchmarkNietBeoordeeld[];
}

// ── Helpers ────────────────────────────────────────────────────────────────

function pctChange(actual: number, benchmark: number): number {
  if (benchmark === 0) return actual > 0 ? 100 : 0;
  return Math.round(((actual - benchmark) / benchmark) * 100 * 10) / 10;
}

function safePct(actual: number, benchmark: number): number {
  return pctChange(actual || 0, benchmark || 0);
}

function direction(delta: number): "hoger" | "lager" | "gelijk" {
  if (delta > 0.5) return "hoger";
  if (delta < -0.5) return "lager";
  return "gelijk";
}

function targetStatus(deltaPct: number, isInverse: boolean): string {
  const effective = isInverse ? -deltaPct : deltaPct;
  if (effective >= -5) return "OP SCHEMA";
  if (effective >= -20) return "NIET OP SCHEMA";
  return "KRITIEK";
}

// ── Benchmark labeling ─────────────────────────────────────────────────────
//
// De oude labels ("onder sectorgemiddelde", "goed voor de sector") lazen bij CPA en CPC
// dubbelzinnig: "ruim onder sectorgemiddelde" was daar de SLECHTSTE klasse, maar leest als een
// lage, dus goede, CPA. Het model moet ze letterlijk overnemen, dus de richting hoort in het label
// zelf: beter of slechter dan de sector, ongeacht of hoger of lager beter is.
//
// De ordening van de drempels is in benchmark_sectors niet eenduidig. Bij cpa loopt hij van slecht
// naar goed (low 40, median 20, top10 7), bij avg_cpc en avg_cpc_* van goedkoop naar duur
// (low 1.0, median 2.0, top10 5.5): daar is "top10" het DUURSTE tiende, dus de slechte kant. De
// oude code nam voor alle inverse metrieken de eerste ordening aan en noemde zo vrijwel elke CPC
// "top 10% van de sector". Daarom kijkt dit per drempel aan welke kant van de mediaan hij ligt, en
// heet iets alleen "top 10%" als top10 aan de goede kant ligt.

/** Binnen 5% van de mediaan geen beter/slechter: zo precies zijn sectorcijfers niet. */
export const GELIJK_BAND = 0.05;

export function labelBenchmark(
  value: number,
  low: number | null,
  median: number | null,
  high: number | null,
  top10: number | null,
  isInverse: boolean
): BenchmarkLabelTekst {
  if (median === null || !Number.isFinite(median)) return "geen benchmark beschikbaar";

  // a is beter dan b in de richting van deze metriek.
  const beter = (a: number, b: number) => (isInverse ? a < b : a > b);
  const minstens = (a: number, b: number) => a === b || beter(a, b);

  if (Math.abs(value - median) <= Math.abs(median) * GELIJK_BAND) return "gelijk aan sector";

  const drempels = [low, high, top10].filter((d): d is number => d !== null && Number.isFinite(d));
  if (beter(value, median)) {
    if (top10 !== null && beter(top10, median) && minstens(value, top10)) return "top 10% van de sector";
    const goedeKant = drempels.filter((d) => beter(d, median));
    return goedeKant.some((d) => minstens(value, d)) ? "ruim beter dan sector" : "beter dan sector";
  }
  const slechteKant = drempels.filter((d) => beter(median, d));
  return slechteKant.some((d) => minstens(d, value)) ? "ruim slechter dan sector" : "slechter dan sector";
}

// Welke kolom van de klant hoort bij welke benchmarkmetriek. ctr_search en avg_cpc_search horen
// bij Search-campagnes, ctr_shopping en avg_cpc_shopping bij Shopping; die kwamen eerder in de
// switch op `default: continue` uit en verdwenen zonder melding. Performance Max telt bewust niet
// als Shopping: andere inventaris (ook YouTube, Display, Discover) en dus een andere CTR.
type Bron = "account" | "SEARCH" | "SHOPPING";
type Grootheid = "ctr" | "conversion_rate" | "cpa" | "roas" | "avg_cpc";

const BENCHMARK_METRIEKEN: Record<string, { bron: Bron; grootheid: Grootheid; naam: string }> = {
  ctr: { bron: "account", grootheid: "ctr", naam: "CTR" },
  conversion_rate: { bron: "account", grootheid: "conversion_rate", naam: "Conversieratio" },
  cpa: { bron: "account", grootheid: "cpa", naam: "CPA" },
  roas: { bron: "account", grootheid: "roas", naam: "ROAS" },
  avg_cpc: { bron: "account", grootheid: "avg_cpc", naam: "Gem. CPC" },
  ctr_search: { bron: "SEARCH", grootheid: "ctr", naam: "CTR Search-campagnes" },
  ctr_shopping: { bron: "SHOPPING", grootheid: "ctr", naam: "CTR Shopping-campagnes" },
  avg_cpc_search: { bron: "SEARCH", grootheid: "avg_cpc", naam: "Gem. CPC Search-campagnes" },
  avg_cpc_shopping: { bron: "SHOPPING", grootheid: "avg_cpc", naam: "Gem. CPC Shopping-campagnes" },
};

const BRON_NAAM: Record<Exclude<Bron, "account">, string> = { SEARCH: "Search", SHOPPING: "Shopping" };

const INVERSE_GROOTHEDEN = new Set<Grootheid>(["cpa", "avg_cpc"]);
const RATIO_GROOTHEDEN = new Set<Grootheid>(["ctr", "conversion_rate"]);

/**
 * benchmark_sectors draagt CTR en conversieratio in procenten (mediaan conversion_rate 1,5 tot 11),
 * de klanttabellen als breuk (ads_account_monthly: mediaan ctr 0,0245). De vergelijking zette die
 * twee naast elkaar, waardoor elke echte klant "ruim onder sectorgemiddelde" kreeg. Alles gaat
 * daarom naar procenten.
 *
 * Per rij en niet als vaste x100: de demo-tabel in lib/demo/demo-rows.ts draagt breuken
 * (median 0.018). Een rij met een waarde boven 1 is procenten, want een CTR of conversieratio van
 * meer dan 100% als breuk bestaat niet als sectorcijfer; ctr_shopping heeft live medianen onder 1
 * (0,7) maar een top10 van minstens 2,2, dus de rij als geheel valt goed.
 */
function rijInProcenten(waarden: Array<number | null>): { waarden: Array<number | null>; geraden: boolean } {
  const bekend = waarden.filter((w): w is number => w !== null && Number.isFinite(w));
  const isBreuk = bekend.length > 0 && Math.max(...bekend.map(Math.abs)) <= 1;
  return { waarden: waarden.map((w) => (w === null ? null : isBreuk ? w * 100 : w)), geraden: isBreuk };
}

/**
 * Een rij met alle waarden <= 1 is dubbelzinnig: een breuk (de demo) of een procentrij met lage
 * waarden (een Shopping-CTR of een conversieratio voor hoog ticket kan zo uitkomen). Is de gok
 * fout, dan staat de mediaan honderd keer te hoog en krijgt elke klant "ruim slechter dan sector".
 * Daarom: ligt de klant na de gok meer dan deze factor van de mediaan af, dan liever geen oordeel.
 * Geldt alleen voor de geraden rijen; een rij met een waarde boven 1 is ondubbelzinnig procent,
 * en daar mag een klant gerust ver van de sector af zitten.
 */
const MAX_FACTOR_GERADEN_EENHEID = 20;

function getal(v: unknown): number | null {
  if (v === null || v === undefined || v === "") return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
}

const rond2 = (v: number) => Math.round(v * 100) / 100;

interface Totalen { impressions: number; clicks: number; cost: number; conversions: number; conversions_value: number }

/** Waarde van een grootheid uit de ruwe tellingen, of de reden waarom die er niet is. */
function waardeUit(t: Totalen, g: Grootheid): { waarde: number } | { reden: string } {
  // Uit de tellingen en niet uit de opgeslagen ratio: die staat in de demo op twee decimalen
  // afgerond (conversion_rate 0,01 bij 101/7260 = 1,39%), en een teller van nul gaf eerder een
  // waarde 0 die bij CPA en CPC als "top 10%" las.
  switch (g) {
    case "ctr":
      return t.impressions > 0 ? { waarde: (t.clicks / t.impressions) * 100 } : { reden: "geen vertoningen" };
    case "conversion_rate":
      return t.clicks > 0 ? { waarde: (t.conversions / t.clicks) * 100 } : { reden: "geen klikken" };
    case "avg_cpc":
      return t.clicks > 0 ? { waarde: t.cost / t.clicks } : { reden: "geen klikken" };
    case "cpa":
      return t.conversions > 0 ? { waarde: t.cost / t.conversions } : { reden: "geen conversies" };
    case "roas":
      if (!(t.cost > 0)) return { reden: "geen kosten" };
      return t.conversions_value > 0 ? { waarde: t.conversions_value / t.cost } : { reden: "geen conversiewaarde gemeten" };
  }
}

// ── Main computation ───────────────────────────────────────────────────────

interface AccountMonth {
  month: string;
  impressions: number;
  clicks: number;
  cost: number;
  conversions: number;
  conversions_value: number;
  ctr: number;
  avg_cpc: number;
  conversion_rate: number;
  cost_per_conversion: number;
  roas?: number;
}

interface MonthTarget {
  month: number;
  conversions: number;
  revenue: number;
  adSpend: number;
}

export interface SectorBenchmarkRow {
  metric: string;
  low: number | string | null;
  median: number | string | null;
  high: number | string | null;
  top10: number | string | null;
  /** Optioneel: de aanroepers lezen per sector, en een sector kan per accounttype rijen hebben. */
  account_type?: string | null;
}

/**
 * Een campagnemaand met zijn campagnetype (SEARCH, SHOPPING, PERFORMANCE_MAX, ...). Het type staat
 * in ads_campaign_metadata en maar zelden in ads_campaign_monthly zelf; de aanroeper koppelt.
 */
export interface CampagneTypeRij {
  month: string;
  /** Leeg of null: type onbekend. Telt dan niet als "geen Search-campagnes". */
  campaign_type: string | null | undefined;
  impressions: number;
  clicks: number;
  cost: number;
}

/**
 * De campagnemaanden met hun type, zoals computeComparisonFacts ze wil.
 *
 * Het type komt van de rij zelf als die het draagt, anders uit ads_campaign_metadata op
 * campaign_id. Beide bronnen zijn nodig, en geen van beide is genoeg:
 * - ads_campaign_monthly.campaign_type is bij echte klanten altijd leeg (0 van 4579 rijen op
 *   6 december 2026); de sync schrijft het type alleen in de metadata.
 * - ads_campaign_metadata is voor de demo-klanten helemaal leeg; de seed zet het type daar op de
 *   maandrij (demo-greentech, 128 van 208 rijen). Vandaar dat een koppeling op campaign_id alleen
 *   op de metadata voor recente demomaanden 0 treffers gaf: er stond niets om op te koppelen.
 * - De metadata kent alleen campagnes die er bij de laatste sync nog waren: bij echte klanten
 *   krijgt zo 61% van de maandrijen een type. De rest blijft onbekend (null) in plaats van weg te
 *   vallen, zodat computeComparisonFacts kan zien hoeveel er ontbreekt.
 */
export function campagneTypeRijen(
  campagneMaanden: ReadonlyArray<Record<string, unknown>>,
  metadata: ReadonlyArray<Record<string, unknown>> = []
): CampagneTypeRij[] {
  const typePerId = new Map<string, string>();
  for (const m of metadata) {
    const type = String(m.campaign_type ?? "").trim();
    if (m.campaign_id != null && type) typePerId.set(String(m.campaign_id), type);
  }
  return campagneMaanden.map((r) => {
    const eigen = String(r.campaign_type ?? "").trim();
    const type = eigen || (r.campaign_id != null ? typePerId.get(String(r.campaign_id)) : undefined) || null;
    return {
      month: String(r.month ?? ""),
      campaign_type: type,
      impressions: Number(r.impressions) || 0,
      clicks: Number(r.clicks) || 0,
      cost: Number(r.cost) || 0,
    };
  });
}

/**
 * Hoeveel van de vertoningen van een maand een onbekend type mogen hebben voordat de Search- en
 * Shopping-cijfers niet meer voor die campagnes als geheel spreken. Bij meer gaat het om een
 * willekeurige deelverzameling (de campagnes die toevallig nog in de metadata staan).
 */
const MAX_AANDEEL_ONBEKEND_TYPE = 0.1;

/**
 * Per metriek de ene rij die telt, in de volgorde waarin de metrieken binnenkomen. Een sector kan
 * per accounttype rijen hebben (ecommerce_general heeft er vier voor roas); dan de rij van dit
 * accounttype, en zijn er dan nog verschillende over, geen rij. Gedeeld met de benchmarktabel in
 * expert-layers.ts: kozen die twee verschillend, dan stonden er in dezelfde prompt twee mediaanen.
 */
export function kiesSectorRijen<T extends SectorBenchmarkRow>(
  rijen: readonly T[],
  accountType?: string
): Array<{ metric: string; rij: T | null }> {
  const perMetriek = new Map<string, T[]>();
  for (const bm of rijen) {
    const lijst = perMetriek.get(bm.metric) ?? [];
    lijst.push(bm);
    perMetriek.set(bm.metric, lijst);
  }
  return [...perMetriek].map(([metric, kandidaten]) => {
    let lijst = kandidaten;
    if (lijst.length > 1 && accountType) {
      const passend = lijst.filter((r) => r.account_type === accountType);
      if (passend.length > 0) lijst = passend;
    }
    const verschillend = new Set(lijst.map((r) => [r.low, r.median, r.high, r.top10].map(getal).join("|")));
    return { metric, rij: verschillend.size > 1 ? null : lijst[0] };
  });
}

/**
 * De grenzen waarop labelBenchmark van klasse wisselt, voor een tabel naast de labels.
 *
 * De oude tabel in expert-layers.ts draaide voor cpa EN avg_cpc de kolommen om ("lager is beter").
 * Bij cpa klopt dat (de rij loopt van slecht naar goed), bij avg_cpc niet: daar loopt de rij van
 * goedkoop naar duur en kwam het duurste tiende (top10 €5.5 bij mediaan €2) onder "Top 10%" te
 * staan, terwijl het voorberekende blok in dezelfde prompt die CPC terecht "ruim slechter dan
 * sector" noemde. Deze functie leidt de kolommen af zoals labelBenchmark de drempels leest, per
 * drempel aan welke kant van de mediaan hij ligt; zo kunnen tabel en label niet meer uiteenlopen.
 */
export interface SectorGrenzen {
  metric: string;
  naam: string;
  eenheid: BenchmarkLabel["eenheid"];
  isInverse: boolean;
  mediaan: number | null;
  /** Vanaf hier (deze waarde of slechter): "ruim slechter dan sector". */
  ruimSlechter: number | null;
  /** Vanaf hier (deze waarde of beter): "ruim beter dan sector"; null als die klasse niet bestaat. */
  ruimBeter: number | null;
  /** Vanaf hier: "top 10% van de sector"; null als top10 aan de slechte kant ligt (avg_cpc). */
  top10: number | null;
}

/** De drempels van een rij in de eenheid van de klantwaarde (CTR en conversieratio in procenten). */
function genormaliseerdeDrempels(grootheid: Grootheid, bm: SectorBenchmarkRow): { waarden: Array<number | null>; geraden: boolean } {
  const ruw = [getal(bm.low), getal(bm.median), getal(bm.high), getal(bm.top10)];
  return RATIO_GROOTHEDEN.has(grootheid) ? rijInProcenten(ruw) : { waarden: ruw, geraden: false };
}

export function sectorGrenzen(bm: SectorBenchmarkRow): SectorGrenzen | null {
  const def = BENCHMARK_METRIEKEN[bm.metric];
  if (!def) return null;
  const [low, median, high, top10] = genormaliseerdeDrempels(def.grootheid, bm).waarden;
  const isInverse = INVERSE_GROOTHEDEN.has(def.grootheid);
  const basis = {
    metric: bm.metric,
    naam: def.naam,
    eenheid: eenheidVan(def.grootheid),
    isInverse,
    mediaan: median === null ? null : rond2(median),
  };
  if (median === null) return { ...basis, ruimSlechter: null, ruimBeter: null, top10: null };

  // Zelfde lezing als labelBenchmark: per drempel de kant van de mediaan, en de klasse begint bij
  // de drempel die het dichtst bij de mediaan ligt.
  const beter = (a: number, b: number) => (isInverse ? a < b : a > b);
  const dichtstBij = (lijst: number[]) =>
    lijst.length === 0 ? null : lijst.reduce((a, b) => (Math.abs(a - median) <= Math.abs(b - median) ? a : b));
  const drempels = [low, high, top10].filter((d): d is number => d !== null && Number.isFinite(d));
  const top10Goed = top10 !== null && beter(top10, median) ? top10 : null;
  const slechteKant = dichtstBij(drempels.filter((d) => beter(median, d)));
  // Een goede drempel voorbij top10 geeft altijd "top 10%"; dan bestaat "ruim beter" daar niet.
  const goedeKant = drempels.filter((d) => beter(d, median) && d !== top10Goed && (top10Goed === null || beter(top10Goed, d)));
  const ruimBeter = dichtstBij(goedeKant);
  return {
    ...basis,
    ruimSlechter: slechteKant === null ? null : rond2(slechteKant),
    ruimBeter: ruimBeter === null ? null : rond2(ruimBeter),
    top10: top10Goed === null ? null : rond2(top10Goed),
  };
}

function eenheidVan(g: Grootheid): BenchmarkLabel["eenheid"] {
  return RATIO_GROOTHEDEN.has(g) ? "%" : g === "roas" ? "x" : "€";
}

interface KpiTargets {
  roasTarget?: number;
  cpaTarget?: number;
}

/**
 * Compute all deterministic comparison facts for the last complete month.
 * Returns structured text blocks to inject into the LLM context.
 */
export function computeComparisonFacts(opts: {
  accountData: AccountMonth[];
  monthlyTargets: MonthTarget[] | null;
  kpiTargets: KpiTargets | null;
  sectorBenchmarks: SectorBenchmarkRow[];
  lastCompleteMonth: number;
  /** Nodig voor ctr_search/ctr_shopping/avg_cpc_*; zonder blijven die "niet beoordeeld". */
  campaignTypeData?: CampagneTypeRij[];
  /** Kiest tussen rijen van dezelfde metriek als de sector er per accounttype meer heeft. */
  accountType?: string;
}): ComparisonFacts {
  const { accountData, monthlyTargets, kpiTargets, sectorBenchmarks, lastCompleteMonth } = opts;

  const targetComparisons: MetricComparison[] = [];
  const momComparisons: MetricComparison[] = [];
  const yoyComparisons: MetricComparison[] = [];
  const benchmarkLabels: BenchmarkLabel[] = [];
  const benchmarkNietBeoordeeld: BenchmarkNietBeoordeeld[] = [];

  // Find last complete month and previous month
  const sorted = [...accountData].sort((a, b) => a.month.localeCompare(b.month));
  const current = sorted.find((m) => parseInt(m.month.split("-")[1]) === lastCompleteMonth);
  const prevIdx = sorted.indexOf(current!) - 1;
  const previous = prevIdx >= 0 ? sorted[prevIdx] : null;

  // YoY: same month previous year
  const currentMonthStr = current?.month;
  const yoyMonth = currentMonthStr
    ? `${parseInt(currentMonthStr.split("-")[0]) - 1}-${currentMonthStr.split("-")[1]}-${currentMonthStr.split("-")[2]}`
    : null;
  const yoyData = yoyMonth ? sorted.find((m) => m.month === yoyMonth) : null;

  if (!current) return { targetComparisons, momComparisons, yoyComparisons, benchmarkLabels, benchmarkNietBeoordeeld };

  const roas = current.cost > 0 ? current.conversions_value / current.cost : 0;
  const prevRoas = previous && previous.cost > 0 ? previous.conversions_value / previous.cost : null;

  // ── Target comparisons ──

  const monthTarget = monthlyTargets?.find((t) => t.month === lastCompleteMonth);

  if (monthTarget) {
    if (monthTarget.conversions > 0) {
      const delta = pctChange(current.conversions, monthTarget.conversions);
      targetComparisons.push({
        metric: "conversies", actual: Math.round(current.conversions),
        benchmark: monthTarget.conversions, benchmarkType: "maandtarget",
        deltaAbs: Math.round(current.conversions - monthTarget.conversions),
        deltaPct: delta, statusLabel: targetStatus(delta, false),
        direction: direction(delta),
      });
    }
    if (monthTarget.revenue > 0) {
      const delta = pctChange(current.conversions_value, monthTarget.revenue);
      targetComparisons.push({
        metric: "omzet", actual: Math.round(current.conversions_value),
        benchmark: monthTarget.revenue, benchmarkType: "maandtarget",
        deltaAbs: Math.round(current.conversions_value - monthTarget.revenue),
        deltaPct: delta, statusLabel: targetStatus(delta, false),
        direction: direction(delta),
      });
    }
    if (monthTarget.adSpend > 0) {
      const delta = pctChange(current.cost, monthTarget.adSpend);
      targetComparisons.push({
        metric: "spend", actual: Math.round(current.cost),
        benchmark: monthTarget.adSpend, benchmarkType: "maandtarget",
        deltaAbs: Math.round(current.cost - monthTarget.adSpend),
        deltaPct: delta, statusLabel: targetStatus(delta, true),
        direction: direction(delta),
      });
    }
  }

  if (kpiTargets?.roasTarget && kpiTargets.roasTarget > 0) {
    const target = kpiTargets.roasTarget;
    const delta = pctChange(roas, target);
    targetComparisons.push({
      metric: "ROAS", actual: Math.round(roas * 100) / 100,
      benchmark: target, benchmarkType: "ROAS target",
      deltaAbs: Math.round((roas - target) * 100) / 100,
      deltaPct: delta, statusLabel: targetStatus(delta, false),
      direction: direction(delta),
    });
  }

  if (kpiTargets?.cpaTarget && kpiTargets.cpaTarget > 0) {
    const cpa = current.cost_per_conversion || 0;
    const delta = pctChange(cpa, kpiTargets.cpaTarget);
    targetComparisons.push({
      metric: "CPA", actual: Math.round(cpa * 100) / 100,
      benchmark: kpiTargets.cpaTarget, benchmarkType: "CPA target",
      deltaAbs: Math.round((cpa - kpiTargets.cpaTarget) * 100) / 100,
      deltaPct: delta, statusLabel: targetStatus(delta, true),
      direction: direction(delta),
    });
  }

  // ── MoM comparisons ──

  if (previous) {
    const metrics: Array<{ name: string; cur: number; prev: number; inverse?: boolean }> = [
      { name: "conversies", cur: current.conversions, prev: previous.conversions },
      { name: "omzet", cur: current.conversions_value, prev: previous.conversions_value },
      { name: "spend", cur: current.cost, prev: previous.cost },
      { name: "CTR", cur: current.ctr, prev: previous.ctr },
      { name: "CPC", cur: current.avg_cpc, prev: previous.avg_cpc, inverse: true },
      { name: "conversieratio", cur: current.conversion_rate, prev: previous.conversion_rate },
      { name: "CPA", cur: current.cost_per_conversion, prev: previous.cost_per_conversion, inverse: true },
    ];
    if (roas !== null && prevRoas !== null) {
      metrics.push({ name: "ROAS", cur: roas, prev: prevRoas });
    }

    for (const m of metrics) {
      if (m.prev === 0 && m.cur === 0) continue;
      const delta = pctChange(m.cur, m.prev);
      momComparisons.push({
        metric: m.name,
        actual: Math.round(m.cur * 100) / 100,
        benchmark: Math.round(m.prev * 100) / 100,
        benchmarkType: "vorige_maand",
        deltaAbs: Math.round((m.cur - m.prev) * 100) / 100,
        deltaPct: delta,
        statusLabel: Math.abs(delta) > 30 ? "SIGNIFICANTE WIJZIGING" : "NORMAAL",
        direction: direction(delta),
      });
    }
  }

  // ── Sector benchmark labels ──

  const accountTotalen: Totalen = {
    impressions: Number(current.impressions) || 0,
    clicks: Number(current.clicks) || 0,
    cost: Number(current.cost) || 0,
    conversions: Number(current.conversions) || 0,
    conversions_value: Number(current.conversions_value) || 0,
  };
  const maandSleutel = current.month.slice(0, 7);
  const typeRijen = opts.campaignTypeData?.filter((r) => String(r.month).slice(0, 7) === maandSleutel);
  // Ontbreekt het type voor een te groot deel van de maand, dan is "geen Search-campagnes" niet
  // waar en een Search-CTR van de rest geen CTR van de Search-campagnes; dan liever geen oordeel.
  const typeTotalen = (bron: Exclude<Bron, "account">): { totalen: Totalen } | { reden: string } => {
    const maand = typeRijen ?? [];
    if (maand.length === 0) return { reden: "geen campagnecijfers voor deze maand" };
    const vertoningen = maand.reduce((s, r) => s + (Number(r.impressions) || 0), 0);
    const onbekend = maand.filter((r) => !String(r.campaign_type ?? "").trim());
    const onbekendeVertoningen = onbekend.reduce((s, r) => s + (Number(r.impressions) || 0), 0);
    const aandeelOnbekend = vertoningen > 0 ? onbekendeVertoningen / vertoningen : onbekend.length / maand.length;
    if (aandeelOnbekend > MAX_AANDEEL_ONBEKEND_TYPE) {
      return { reden: `campagnetype onbekend voor ${Math.round(aandeelOnbekend * 100)}% van de vertoningen in deze maand` };
    }
    const rijen = maand.filter((r) => String(r.campaign_type ?? "").trim().toUpperCase() === bron);
    if (rijen.length === 0) return { reden: `geen ${BRON_NAAM[bron]}-campagnes in deze maand` };
    return { totalen: rijen.reduce<Totalen>((acc, r) => ({
      impressions: acc.impressions + (Number(r.impressions) || 0),
      clicks: acc.clicks + (Number(r.clicks) || 0),
      cost: acc.cost + (Number(r.cost) || 0),
      conversions: 0,
      conversions_value: 0,
    }), { impressions: 0, clicks: 0, cost: 0, conversions: 0, conversions_value: 0 }) };
  };

  for (const { metric, rij: bm } of kiesSectorRijen(sectorBenchmarks, opts.accountType)) {
    if (!bm) {
      benchmarkNietBeoordeeld.push({ metric, reden: "geen eenduidige sectorwaarde voor dit type account", inPrompt: true });
      continue;
    }

    const def = BENCHMARK_METRIEKEN[metric];
    if (!def) {
      benchmarkNietBeoordeeld.push({ metric, reden: "niet te vergelijken met de accountcijfers", inPrompt: true });
      continue;
    }

    let totalen: Totalen;
    if (def.bron === "account") {
      totalen = accountTotalen;
    } else if (!typeRijen) {
      benchmarkNietBeoordeeld.push({ metric, reden: `geen campagnetypes aangeleverd, dus geen ${BRON_NAAM[def.bron]}-cijfer`, inPrompt: false });
      continue;
    } else {
      const t = typeTotalen(def.bron);
      if ("reden" in t) {
        benchmarkNietBeoordeeld.push({ metric, reden: t.reden, inPrompt: true });
        continue;
      }
      totalen = t.totalen;
    }

    const uitkomst = waardeUit(totalen, def.grootheid);
    if ("reden" in uitkomst) {
      const waar = def.bron === "account" ? "" : ` in ${BRON_NAAM[def.bron]}-campagnes`;
      benchmarkNietBeoordeeld.push({ metric, reden: `${uitkomst.reden}${waar}`, inPrompt: true });
      continue;
    }

    const genormaliseerd = genormaliseerdeDrempels(def.grootheid, bm);
    const [low, median, high, top10] = genormaliseerd.waarden;
    const isInverse = INVERSE_GROOTHEDEN.has(def.grootheid);
    const value = uitkomst.waarde;
    if (genormaliseerd.geraden && median !== null && median > 0) {
      const factor = value > 0 ? Math.max(value / median, median / value) : Infinity;
      if (factor > MAX_FACTOR_GERADEN_EENHEID) {
        benchmarkNietBeoordeeld.push({ metric, reden: "sectorwaarde niet eenduidig te lezen", inPrompt: true });
        continue;
      }
    }

    benchmarkLabels.push({
      metric,
      weergaveNaam: def.naam,
      eenheid: eenheidVan(def.grootheid),
      value: rond2(value),
      sectorLow: low === null ? null : rond2(low),
      sectorMedian: median === null ? null : rond2(median),
      sectorHigh: high === null ? null : rond2(high),
      sectorTop10: top10 === null ? null : rond2(top10),
      label: labelBenchmark(value, low, median, high, top10, isInverse),
      isInverse,
    });
  }

  return { targetComparisons, momComparisons, yoyComparisons, benchmarkLabels, benchmarkNietBeoordeeld };
}

// ── Format as injectable text ──────────────────────────────────────────────

export function metEenheid(v: number, eenheid: BenchmarkLabel["eenheid"]): string {
  if (eenheid === "%") return `${v}%`;
  if (eenheid === "€") return `€${v}`;
  return `${v}x`;
}

// Alleen "top 10%" noemen als top10 aan de goede kant van de mediaan ligt; bij avg_cpc is het de
// dure kant, en "top 10%: €5.5" zou daar als streefwaarde lezen.
function sectorContext(b: BenchmarkLabel): string {
  const delen: string[] = [];
  if (b.sectorMedian !== null) delen.push(`sector mediaan: ${metEenheid(b.sectorMedian, b.eenheid)}`);
  if (b.sectorTop10 !== null && b.sectorMedian !== null) {
    const goedeKant = b.isInverse ? b.sectorTop10 < b.sectorMedian : b.sectorTop10 > b.sectorMedian;
    if (goedeKant) delen.push(`top 10%: ${metEenheid(b.sectorTop10, b.eenheid)}`);
  }
  return delen.join(", ");
}

/**
 * De kop van het labelblok. Gedeeld met de benchmarktabel (expert-layers.ts), die er alleen naar
 * verwijst als dit blok in dezelfde prompt staat: de wekelijkse prompt krijgt de tabel wel en het
 * feitenblok niet, en een verwijzing naar labels die er niet zijn is een instructie zonder inhoud.
 */
export const SECTOR_LABELBLOK_KOP = "Sectorale benchmark status";

/**
 * Format comparison facts as a text block to inject into the LLM user message.
 * The LLM must USE these exact numbers and labels — not recompute them.
 */
export function formatComparisonFacts(facts: ComparisonFacts, periodeLabel?: string): string {
  const lines: string[] = [];

  lines.push("## VOORBEREKENDE VERGELIJKINGEN (gebruik deze exacte waarden en labels — niet zelf herberekenen)");
  // De maand-SOP analyseert de laatste afgesloten maand, dus daar is de periode impliciet en
  // klopt hij. De bi-weekly gaat over de LOPENDE maand terwijl dit blok over de afgesloten maand
  // gaat -- zonder label leest het model "deze maand" bij een cijfer van vorige maand. Vandaar dat
  // de aanroeper de periode mee kan geven; hij hoort in de kop en niet in de aanname.
  if (periodeLabel) lines.push(`Periode van ALLE cijfers in dit blok: ${periodeLabel}.`);

  if (facts.targetComparisons.length > 0) {
    lines.push("\n### Doelstellingsstatus");
    for (const c of facts.targetComparisons) {
      lines.push(`- ${c.metric}: ${c.actual} vs ${c.benchmarkType} ${c.benchmark} → ${c.deltaPct > 0 ? "+" : ""}${c.deltaPct}% → ${c.statusLabel}`);
    }
  }

  if (facts.momComparisons.length > 0) {
    lines.push("\n### MoM vergelijking (maand-over-maand)");
    for (const c of facts.momComparisons) {
      lines.push(`- ${c.metric}: ${c.actual} vs vorige maand ${c.benchmark} → ${c.deltaPct > 0 ? "+" : ""}${c.deltaPct}% MoM (${c.direction})${c.statusLabel !== "NORMAAL" ? ` [${c.statusLabel}]` : ""}`);
    }
  }

  const nietBeoordeeld = (facts.benchmarkNietBeoordeeld ?? []).filter((n) => n.inPrompt !== false);
  if (facts.benchmarkLabels.length > 0 || nietBeoordeeld.length > 0) {
    lines.push(`\n### ${SECTOR_LABELBLOK_KOP} (GEBRUIK DEZE LABELS EXACT)`);
    for (const b of facts.benchmarkLabels) {
      lines.push(`- ${b.weergaveNaam}: ${metEenheid(b.value, b.eenheid)} → ${b.label}${b.isInverse ? " (lager is beter)" : ""} (${sectorContext(b)})`);
    }
    if (nietBeoordeeld.length > 0) {
      lines.push("Niet beoordeeld (doe hier GEEN eigen sectorvergelijking):");
      for (const n of nietBeoordeeld) {
        lines.push(`- ${BENCHMARK_METRIEKEN[n.metric]?.naam ?? n.metric}: ${n.reden}`);
      }
    }
  }

  lines.push("\nKRITIEKE INSTRUCTIE: Gebruik de bovenstaande percentages en labels letterlijk in je analyse. Bereken GEEN eigen percentages — die zijn al correct berekend.");

  return lines.join("\n");
}


// ── Campaign-level MoM comparisons ────────────────────────────────────────

interface CampaignRow {
  campaign_id?: string;
  campaign_name: string;
  month: string;
  impressions: number;
  clicks: number;
  cost: number;
  conversions: number;
  conversions_value: number;
  ctr?: number;
  avg_cpc?: number;
  conversion_rate?: number;
  cost_per_conversion?: number;
  roas?: number;
}

export interface CampaignComparisonFact {
  campaignName: string;
  spendMomPct: number;
  conversionsMomPct: number;
  roas: number;
  cpa: number;
  vsAccount: "boven" | "onder" | "gelijk";
  status: string;
  searchBudgetLostIs: number;
}

export interface AdGroupComparisonFact {
  campaignName: string;
  adGroupName: string;
  spendMomPct: number;
  conversionsMomPct: number;
  roas: number;
  cpa: number;
}

/**
 * Pre-compute MoM (month-over-month) changes for each campaign.
 * Returns formatted text block ready for injection into the LLM prompt.
 *
 * Compares the latest complete month with the previous month.
 * Only includes campaigns with meaningful spend (>€10 in either month).
 */
export function computeCampaignMomFacts(
  campaignData: CampaignRow[],
  lastCompleteMonth: number,
  analysisYear: number
): string {
  const facts = computeCampaignComparisonFacts({
    campaignData,
    lastCompleteMonth,
    analysisYear,
    accountType: "hybrid",
    kpiTargets: {},
  });
  if (facts.length === 0) return "";
  const latestMonthStr = `${analysisYear}-${String(lastCompleteMonth).padStart(2, "0")}`;
  const prevDate = new Date(analysisYear, lastCompleteMonth - 2, 1); // month is 0-indexed
  const prevMonthStr = `${prevDate.getFullYear()}-${String(prevDate.getMonth() + 1).padStart(2, "0")}`;

  // Group by campaign
  const byCampaign = new Map<string, { cur?: CampaignRow; prev?: CampaignRow }>();
  for (const row of campaignData) {
    const ym = row.month.slice(0, 7);
    const name = row.campaign_name;
    if (!byCampaign.has(name)) byCampaign.set(name, {});
    const entry = byCampaign.get(name)!;
    if (ym === latestMonthStr) entry.cur = row;
    else if (ym === prevMonthStr) entry.prev = row;
  }

  const lines: string[] = [];
  lines.push(`## CAMPAGNE MOM VERGELIJKING (${prevMonthStr} → ${latestMonthStr}, voorberekend)`);
  lines.push("Gebruik deze exacte waarden — niet zelf herberekenen.\n");

  const pct = (cur: number, prev: number): string => {
    if (prev === 0) return cur > 0 ? "+∞%" : "0%";
    const p = ((cur - prev) / prev * 100);
    return `${p >= 0 ? "+" : ""}${p.toFixed(1)}%`;
  };

  const fmt = (v: number): string => v < 100 ? v.toFixed(2) : Math.round(v).toString();

  let count = 0;
  for (const [name, { cur, prev }] of byCampaign) {
    // Skip campaigns with negligible spend
    if ((!cur || cur.cost < 10) && (!prev || prev.cost < 10)) continue;

    const c = cur ?? { impressions: 0, clicks: 0, cost: 0, conversions: 0, conversions_value: 0 } as CampaignRow;
    const p = prev ?? { impressions: 0, clicks: 0, cost: 0, conversions: 0, conversions_value: 0 } as CampaignRow;

    const cRoas = c.cost > 0 ? c.conversions_value / c.cost : 0;
    const pRoas = p.cost > 0 ? p.conversions_value / p.cost : 0;
    const cCpa = c.conversions > 0 ? c.cost / c.conversions : 0;
    const pCpa = p.conversions > 0 ? p.cost / p.conversions : 0;

    lines.push(`### ${name}`);
    lines.push(`  Spend: €${fmt(p.cost)} → €${fmt(c.cost)} (${pct(c.cost, p.cost)})`);
    lines.push(`  Conversies: ${fmt(p.conversions)} → ${fmt(c.conversions)} (${pct(c.conversions, p.conversions)})`);
    lines.push(`  Omzet: €${fmt(p.conversions_value)} → €${fmt(c.conversions_value)} (${pct(c.conversions_value, p.conversions_value)})`);
    lines.push(`  ROAS: ${pRoas.toFixed(2)}x → ${cRoas.toFixed(2)}x (${pct(cRoas, pRoas)})`);
    if (cCpa > 0 || pCpa > 0) {
      lines.push(`  CPA: €${fmt(pCpa)} → €${fmt(cCpa)} (${pct(cCpa, pCpa)})`);
    }
    if (!prev) lines.push(`  ⚡ Nieuwe campagne (niet actief vorige maand)`);
    else if (!cur || c.cost === 0) lines.push(`  ⚠ Gestopt/gepauzeerd deze maand`);
    lines.push("");
    count++;
  }

  if (count === 0) return "";
  return lines.join("\n");
}

export function computeCampaignComparisonFacts(opts: {
  campaignData: CampaignRow[];
  lastCompleteMonth: number;
  analysisYear: number;
  accountType: string;
  kpiTargets: { roasTarget?: number; cpaTarget?: number };
}): CampaignComparisonFact[] {
  const latestMonthStr = `${opts.analysisYear}-${String(opts.lastCompleteMonth).padStart(2, "0")}`;
  const prevDate = new Date(opts.analysisYear, opts.lastCompleteMonth - 2, 1);
  const prevMonthStr = `${prevDate.getFullYear()}-${String(prevDate.getMonth() + 1).padStart(2, "0")}`;
  const currentRows = opts.campaignData.filter((row) => row.month.slice(0, 7) === latestMonthStr);
  const previousRows = new Map(
    opts.campaignData
      .filter((row) => row.month.slice(0, 7) === prevMonthStr)
      .map((row) => [row.campaign_name, row])
  );
  const accountRoas = currentRows.reduce((sum, row) => sum + (row.conversions_value || 0), 0) / Math.max(1, currentRows.reduce((sum, row) => sum + (row.cost || 0), 0));

  return currentRows
    .filter((row) => (row.cost || 0) > 0)
    .map((row) => {
      const prev = previousRows.get(row.campaign_name);
      const spendMomPct = safePct(row.cost || 0, prev?.cost || 0);
      const conversionsMomPct = safePct(row.conversions || 0, prev?.conversions || 0);
      const roas = row.roas ?? ((row.cost || 0) > 0 ? (row.conversions_value || 0) / (row.cost || 1) : 0);
      const cpa = row.cost_per_conversion ?? ((row.conversions || 0) > 0 ? (row.cost || 0) / (row.conversions || 1) : 0);
      const vsAccount: "boven" | "onder" | "gelijk" = roas > accountRoas * 1.15 ? "boven" : roas < accountRoas * 0.85 ? "onder" : "gelijk";
      const status = opts.kpiTargets.roasTarget && opts.kpiTargets.roasTarget > 0
        ? (roas >= opts.kpiTargets.roasTarget ? "OP SCHEMA" : roas >= opts.kpiTargets.roasTarget * 0.8 ? "NIET OP SCHEMA" : "KRITIEK")
        : opts.kpiTargets.cpaTarget && opts.kpiTargets.cpaTarget > 0
          ? (cpa <= opts.kpiTargets.cpaTarget ? "OP SCHEMA" : cpa <= opts.kpiTargets.cpaTarget * 1.3 ? "NIET OP SCHEMA" : "KRITIEK")
          : "MONITOR";
      return {
        campaignName: row.campaign_name,
        spendMomPct,
        conversionsMomPct,
        roas: Math.round(roas * 100) / 100,
        cpa: Math.round(cpa * 100) / 100,
        vsAccount,
        status,
        searchBudgetLostIs: 0,
      };
    })
    .sort((a, b) => Math.abs(b.spendMomPct) - Math.abs(a.spendMomPct));
}

export function formatCampaignComparisonTable(facts: CampaignComparisonFact[]): string {
  if (facts.length === 0) return "";
  const lines = [
    "## Pre-computed campagne-vergelijkingen (reken NIET zelf, gebruik deze waarden)",
    "",
    "| Campagne | Spend MoM | Conv MoM | ROAS | CPA | vs Account | Status |",
    "|----------|-----------|----------|------|-----|------------|--------|",
  ];
  facts.slice(0, 15).forEach((fact) => {
    lines.push(`| ${fact.campaignName} | ${fact.spendMomPct >= 0 ? "+" : ""}${fact.spendMomPct}% | ${fact.conversionsMomPct >= 0 ? "+" : ""}${fact.conversionsMomPct}% | ${fact.roas.toFixed(2)}x | €${fact.cpa.toFixed(2)} | ${fact.vsAccount} | ${fact.status} |`);
  });
  return lines.join("\n");
}

/**
 * Pre-compute ad group MoM changes for the most relevant ad groups.
 * Only includes ad groups mentioned by the AI in step 2, or top spenders.
 */
export function computeAdGroupMomFacts(
  adgroupData: Array<{ ad_group_name: string; campaign_name: string; month: string; cost: number; conversions: number; conversions_value: number; clicks: number; impressions: number }>,
  lastCompleteMonth: number,
  analysisYear: number
): string {
  const latestMonthStr = `${analysisYear}-${String(lastCompleteMonth).padStart(2, "0")}`;
  const prevDate = new Date(analysisYear, lastCompleteMonth - 2, 1);
  const prevMonthStr = `${prevDate.getFullYear()}-${String(prevDate.getMonth() + 1).padStart(2, "0")}`;

  // Group by ad group
  const byGroup = new Map<string, { campaign: string; cur?: typeof adgroupData[0]; prev?: typeof adgroupData[0] }>();
  for (const row of adgroupData) {
    const ym = row.month.slice(0, 7);
    const key = `${row.campaign_name}|||${row.ad_group_name}`;
    if (!byGroup.has(key)) byGroup.set(key, { campaign: row.campaign_name });
    const entry = byGroup.get(key)!;
    if (ym === latestMonthStr) entry.cur = row;
    else if (ym === prevMonthStr) entry.prev = row;
  }

  const lines: string[] = [];
  lines.push(`## AD GROUP MOM VERGELIJKING (${prevMonthStr} → ${latestMonthStr}, voorberekend)`);
  lines.push("Top ad groups op basis van spend. Gebruik deze exacte waarden.\n");

  const pct = (cur: number, prev: number): string => {
    if (prev === 0) return cur > 0 ? "+∞%" : "0%";
    const p = ((cur - prev) / prev * 100);
    return `${p >= 0 ? "+" : ""}${p.toFixed(1)}%`;
  };
  const fmt = (v: number): string => v < 100 ? v.toFixed(2) : Math.round(v).toString();

  // Sort by current spend, take top 20
  const sorted = Array.from(byGroup.entries())
    .sort((a, b) => (b[1].cur?.cost ?? 0) - (a[1].cur?.cost ?? 0))
    .slice(0, 20);

  let count = 0;
  for (const [key, { campaign, cur, prev }] of sorted) {
    if ((!cur || cur.cost < 5) && (!prev || prev.cost < 5)) continue;
    const agName = key.split("|||")[1];
    const c = cur ?? { cost: 0, conversions: 0, conversions_value: 0, clicks: 0, impressions: 0 };
    const p = prev ?? { cost: 0, conversions: 0, conversions_value: 0, clicks: 0, impressions: 0 };

    lines.push(`- **${agName}** (${campaign}): spend €${fmt(p.cost)}→€${fmt(c.cost)} (${pct(c.cost, p.cost)}), conv ${fmt(p.conversions)}→${fmt(c.conversions)} (${pct(c.conversions, p.conversions)})`);
    count++;
  }

  if (count === 0) return "";
  return lines.join("\n");
}

export function computeAdGroupComparisonFacts(opts: {
  adgroupData: Array<{ ad_group_name: string; campaign_name: string; month: string; cost: number; conversions: number; conversions_value: number; clicks: number; impressions: number; cost_per_conversion?: number; roas?: number }>;
  lastCompleteMonth: number;
  analysisYear: number;
}): AdGroupComparisonFact[] {
  const latestMonthStr = `${opts.analysisYear}-${String(opts.lastCompleteMonth).padStart(2, "0")}`;
  const prevDate = new Date(opts.analysisYear, opts.lastCompleteMonth - 2, 1);
  const prevMonthStr = `${prevDate.getFullYear()}-${String(prevDate.getMonth() + 1).padStart(2, "0")}`;
  const previousRows = new Map(
    opts.adgroupData
      .filter((row) => row.month.slice(0, 7) === prevMonthStr)
      .map((row) => [`${row.campaign_name}|||${row.ad_group_name}`, row])
  );

  return opts.adgroupData
    .filter((row) => row.month.slice(0, 7) === latestMonthStr)
    .map((row) => {
      const prev = previousRows.get(`${row.campaign_name}|||${row.ad_group_name}`);
      const roas = row.roas ?? (row.cost > 0 ? row.conversions_value / row.cost : 0);
      const cpa = row.cost_per_conversion ?? (row.conversions > 0 ? row.cost / row.conversions : 0);
      return {
        campaignName: row.campaign_name,
        adGroupName: row.ad_group_name,
        spendMomPct: safePct(row.cost, prev?.cost || 0),
        conversionsMomPct: safePct(row.conversions, prev?.conversions || 0),
        roas: Math.round(roas * 100) / 100,
        cpa: Math.round(cpa * 100) / 100,
      };
    })
    .filter((row) => Number.isFinite(row.spendMomPct))
    .sort((a, b) => Math.abs(b.spendMomPct) - Math.abs(a.spendMomPct))
    .slice(0, 20);
}

// ── Maandpacing: waar komt de lopende maand uit? ────────────────────────────
//
// De bi-weekly preambule liet dit door het model doen: "Prognose maandeinde = (huidige waarde /
// verstreken dagen) x totaal dagen in maand". Twee regels lager waarschuwde diezelfde preambule
// voor het maandeinde-effect ("conversies zijn vaak hoger in de laatste week") zonder correctie --
// het model moest dus een fout maken en die daarna zelf in proza nuanceren.
//
// Deze functie rekent het voor. Dat is de regel die AGENTS.md elders al afdwingt: laat het model
// niet rekenen wat deterministisch aan te leveren is.
//
// WAT DIT BEWUST NIET DOET: een seizoensgecorrigeerde prognose. lib/forecast.ts kent wel een
// meerjarig seizoenspatroon, maar dat voorspelt hoe een HELE maand zich tot het jaar verhoudt --
// niet hoe de tweede helft van een maand zich tot de eerste verhoudt. Die binnen-maand-curve
// bestaat nergens in deze codebase, en hem hier verzinnen zou een getal opleveren dat preciezer
// oogt dan het is. De lineaire projectie wordt daarom als lineair gelabeld, met het maandtarget
// ernaast zodat het model twee gegronde ankers heeft in plaats van één zelfgemaakt getal.
export interface PacingFacts {
  daysElapsed: number;
  daysInMonth: number;
  metrics: Array<{ metric: string; mtd: number; projected: number; target: number | null; deltaPct: number | null }>;
}

/** Dagen in de maand van een ISO-datum (YYYY-MM-DD). */
export function daysInMonthOf(iso: string): number {
  const [y, m] = iso.split("-").map(Number);
  if (!y || !m) return 30;
  return new Date(Date.UTC(y, m, 0)).getUTCDate();
}

export function computePacingFacts(opts: {
  /** Month-to-date totalen van de lopende maand, per metriek. */
  mtd: Record<string, number>;
  /** De datum waarop de analyse draait, YYYY-MM-DD. */
  today: string;
  /** Het maandtarget per metriek, als dat er is. */
  targets?: Record<string, number> | null;
}): PacingFacts {
  const daysElapsed = Number(opts.today.slice(8, 10)) || 1;
  const daysInMonth = daysInMonthOf(opts.today);
  const metrics = Object.entries(opts.mtd).map(([metric, mtd]) => {
    const projected = Math.round((mtd / daysElapsed) * daysInMonth * 100) / 100;
    // Een target van nul (of minder) is GEEN target: zonder jaardoel (geschatJaardoel mocht niet) is de
    // maandverwachting 0, en dan stond hier "maandtarget 0" in de prompt. Dan "geen maandtarget vastgelegd".
    const ruw = opts.targets?.[metric];
    const target = ruw != null && Number.isFinite(ruw) && ruw > 0 ? ruw : null;
    // Geen target: geen percentage. Een deling door nul als "0%" tonen is
    // precies het soort stil verzonnen getal waar de number-discipline tegen bedoeld is.
    const deltaPct = target != null
      ? Math.round(((projected - target) / target) * 1000) / 10
      : null;
    return { metric, mtd: Math.round(mtd * 100) / 100, projected, target, deltaPct };
  });
  return { daysElapsed, daysInMonth, metrics };
}

export function formatPacingFacts(facts: PacingFacts): string {
  if (facts.metrics.length === 0) return "";
  const lines = [
    "",
    "## VOORBEREKENDE MAANDPACING (gebruik deze exacte waarden — niet zelf herberekenen)",
    `Stand: dag ${facts.daysElapsed} van ${facts.daysInMonth}.`,
    "De prognose is een RECHTE LIJN vanuit de stand tot nu toe. Hij houdt geen rekening met het",
    "maandeinde-effect (conversies liggen vaak hoger in de laatste week), dus behandel hem als",
    "ondergrens en niet als verwachting, en zeg dat er expliciet bij.",
  ];
  for (const m of facts.metrics) {
    const doel = m.target == null
      ? "geen maandtarget vastgelegd"
      : `maandtarget ${m.target}${m.deltaPct == null ? "" : ` → lineaire prognose ${m.deltaPct > 0 ? "+" : ""}${m.deltaPct}%`}`;
    lines.push(`- ${m.metric}: ${m.mtd} tot nu toe → lineaire prognose maandeinde ${m.projected} (${doel})`);
  }
  return lines.join("\n");
}
