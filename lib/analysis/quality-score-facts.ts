// G2: quality-score-facts, de deterministische voorcompute voor de losse QS-analyse (spec
// SPEC_G1_G2). Kosten-gewogen, niet aantal-gewogen: een dure lage-QS-term weegt zwaarder dan
// tien goedkope. Hergebruikt de QS-drempels en de spend-gewogen berekening uit
// metric-cross-checks (geen kopie). De drie QS-componenten worden NIET gesynct; die beperking
// zit als vaste note in het facts-object zodat de prompt het verbod op component-claims kan
// afdwingen. IO-vrij en los getest; de route voedt dit uit ads_keyword_performance_monthly.

import { spendWeightedQualityScore, QS_LOW, QS_HEALTHY } from "./metric-cross-checks";

// Een QS-beweging binnen een half punt is ruis (spiegelt de stabiel-band uit de
// signaal-detectie); vanaf een half punt daling maand-op-maand spreken we van erosie.
export const QS_EROSION_DELTA = 0.5;
// Vanaf dit aandeel van de QS-gedekte spend in de lage bucket is er een structureel
// duur-inkopen-probleem.
export const LOW_QS_SPEND_ALERT = 0.2;
// Onder deze dekking (aandeel spend met een gerapporteerde QS) is elk QS-oordeel zwak.
export const MIN_QS_COVERAGE = 0.3;
export const PRIORITY_LIST_SIZE = 12;

export interface KeywordQsPerformanceRow {
  month: string; // "YYYY-MM" of "YYYY-MM-DD"
  campaign_name: string;
  ad_group_name: string | null;
  keyword_text: string;
  match_type: string | null;
  impressions: number;
  clicks: number;
  cost: number;
  conversions: number;
  quality_score: number | null;
  /**
   * ads_keyword_performance_monthly.quality_score_bron (migratie 134): "historisch" = metrics.historical_quality_score
   * van die maand, "stand" = de stand van vandaag in de lopende maand. Leeg (rij van vóór de reparatie van 10 december
   * 2026, of zonder migratie 134): de QS is de stand op de dag van de sync, in elke maand dezelfde, en dus GEEN
   * meetpunt voor een verloop.
   */
  quality_score_bron?: string | null;
}

/** Of de QS in deze rij een meting van die maand is (en dus mee mag in een trend of erosie). */
export function isQsMeetpunt(r: { quality_score: number | null; quality_score_bron?: string | null }): boolean {
  return r.quality_score != null && r.quality_score > 0 && (r.quality_score_bron === "historisch" || r.quality_score_bron === "stand");
}

/** Waarom er geen maand-op-maand-vergelijking is: minder dan twee maanden met een gemeten QS. */
export const QS_HISTORIE_NOTE =
  "Er zijn geen twee maanden met een gemeten kwaliteitsscore. De QS per maand komt uit metrics.historical_quality_score (sinds de sync van 10 december 2026, met migratie 134 als bron gemarkeerd); oudere rijen bevatten in elke maand dezelfde stand van de dag van de sync en zeggen niets over een verloop. Zonder twee gemeten maanden is er geen trend en geen erosie-oordeel.";

export interface QsBucketFact {
  bucket: "laag" | "midden" | "gezond";
  range: string;
  spend: number;
  sharePct: number; // aandeel van de QS-gedekte spend
  avgCtrPct: number | null; // clicks/impressions binnen de bucket
  avgCpc: number | null; // cost/clicks binnen de bucket
}

export interface QsCampaignFact {
  campaignName: string;
  spendWeightedQs: number | null;
  totalSpend: number;
  lowBucketSpend: number;
}

export interface QsPriorityKeyword {
  keywordText: string;
  campaignName: string;
  adGroupName: string | null;
  matchType: string | null;
  cost: number;
  clicks: number;
  conversions: number;
  qualityScore: number;
  converting: boolean; // een converterend laag-QS-woord is duur maar werkt: andere actie
}

export interface QsTrendPoint {
  month: string;
  spendWeightedQs: number | null;
  lowSpendSharePct: number | null;
}

export interface QsFlag {
  kind: "dure_lage_qs" | "qs_erosie" | "lage_dekking";
  detail: string;
}

export interface QualityScoreFacts {
  analysisMonth: string | null;
  coveragePct: number; // aandeel van de spend in de analysemaand met een gerapporteerde QS
  accountSpendWeightedQs: number | null;
  previousMonthQs: number | null;
  deltaMoM: number | null;
  buckets: QsBucketFact[];
  campaigns: QsCampaignFact[]; // gesorteerd op spend in de lage bucket
  priorityKeywords: QsPriorityKeyword[]; // hoge kosten maal lage QS
  trend: QsTrendPoint[]; // alleen uit gemeten maanden (isQsMeetpunt), nooit uit een stand die in elke maand staat
  flags: QsFlag[];
  componentNote: string; // de vaste eerlijkheidsbeperking voor de prompt
  /** QS_HISTORIE_NOTE als er geen twee gemeten maanden zijn; anders null. */
  historieNote: string | null;
  summary: string;
}

export const QS_COMPONENT_NOTE =
  "Alleen de totaal-QS (1 tot 10) is beschikbaar; de drie componenten (verwachte CTR, advertentierelevantie, bestemmingspagina-ervaring) worden niet gesynct. Component-oorzaken mogen dus NIET als gemeten feit worden geclaimd; hefbomen afleiden uit CTR en structuur mag, expliciet als hypothese.";

function monthKey(month: string): string {
  return month.slice(0, 7);
}

function round1(value: number): number {
  return Math.round(value * 10) / 10;
}

function bucketOf(qs: number): "laag" | "midden" | "gezond" {
  if (qs < QS_LOW) return "laag";
  if (qs < QS_HEALTHY) return "midden";
  return "gezond";
}

const kwSleutel = (r: { campaign_name: string | null; ad_group_name: string | null; keyword_text: string }): string =>
  `${r.campaign_name ?? ""}|${r.ad_group_name ?? ""}|${r.keyword_text.trim().toLowerCase()}`;

// De volledige G2-voorcompute over de aangeleverde keyword-maandrijen (13 maanden waar
// beschikbaar). Degradeert eerlijk: zonder QS-data blijft de functie bruikbaar en zeggen de
// flags en de dekking waarom er weinig te oordelen valt.
//
// DE QS PER MAAND (10 december 2026, review van pakket 1). De quality_score in de maandrijen was tot dan in elke
// maand dezelfde stand van de dag van de sync (0 van 1.355 zoekwoorden varieerde), dus de delta, de trend en de
// erosie konden nooit iets zien. Sinds de reparatie is hij per maand metrics.historical_quality_score, en zegt
// quality_score_bron dat (isQsMeetpunt). Alleen zulke rijen tellen voor de trend en de erosie; zonder twee gemeten
// maanden: geen trend, geen erosie, en historieNote zegt waarom.
export function analyzeQualityScore(rows: KeywordQsPerformanceRow[]): QualityScoreFacts {
  const months = [...new Set(rows.map((r) => monthKey(r.month)))].sort();
  const analysisMonth = months.length > 0 ? months[months.length - 1] : null;

  const standPerMaand = new Map<string, Map<string, number>>();
  for (const r of rows) {
    if (!isQsMeetpunt(r)) continue;
    const m = monthKey(r.month);
    const per = standPerMaand.get(m) ?? new Map<string, number>();
    per.set(kwSleutel(r), r.quality_score as number);
    standPerMaand.set(m, per);
  }

  const rowsOf = (month: string | null) => (month == null ? [] : rows.filter((r) => monthKey(r.month) === month));
  const currentRows = rowsOf(analysisMonth);

  // Dekking: het aandeel van de spend met een gerapporteerde QS.
  const totalSpend = currentRows.reduce((sum, r) => sum + Math.max(r.cost, 0), 0);
  const coveredRows = currentRows.filter((r) => r.quality_score != null && r.quality_score > 0);
  const coveredSpend = coveredRows.reduce((sum, r) => sum + Math.max(r.cost, 0), 0);
  const coveragePct = totalSpend > 0 ? Math.round((coveredSpend / totalSpend) * 1000) / 10 : 0;

  // De kosten-gewogen verdeling in drie buckets, met per bucket de CTR- en CPC-samenhang.
  const bucketDefs: Array<{ bucket: QsBucketFact["bucket"]; range: string }> = [
    { bucket: "laag", range: `QS onder ${QS_LOW}` },
    { bucket: "midden", range: `QS ${QS_LOW} tot ${QS_HEALTHY}` },
    { bucket: "gezond", range: `QS ${QS_HEALTHY} en hoger` },
  ];
  const buckets: QsBucketFact[] = bucketDefs.map(({ bucket, range }) => {
    const inBucket = coveredRows.filter((r) => bucketOf(r.quality_score as number) === bucket);
    const spend = inBucket.reduce((sum, r) => sum + Math.max(r.cost, 0), 0);
    const clicks = inBucket.reduce((sum, r) => sum + Math.max(r.clicks, 0), 0);
    const impressions = inBucket.reduce((sum, r) => sum + Math.max(r.impressions, 0), 0);
    return {
      bucket,
      range,
      spend: Math.round(spend * 100) / 100,
      sharePct: coveredSpend > 0 ? Math.round((spend / coveredSpend) * 1000) / 10 : 0,
      avgCtrPct: impressions > 0 ? Math.round((clicks / impressions) * 1000) / 10 : null,
      avgCpc: clicks > 0 ? Math.round((spend / clicks) * 100) / 100 : null,
    };
  });
  const lowBucket = buckets[0];

  // Account-niveau spend-gewogen QS.
  const toQsRows = (list: KeywordQsPerformanceRow[]) => list.map((r) => ({ cost: r.cost, quality_score: r.quality_score }));
  const accountSpendWeightedQs = spendWeightedQualityScore(toQsRows(currentRows));

  // De reeks uit de gemeten maanden, gewogen met de kosten van de ANALYSEMAAND (vaste gewichten: een verschuiving in
  // de mix telt dan niet als QS-beweging). De delta vergelijkt de laatste twee standmaanden op de zoekwoorden die
  // in beide een stand hebben.
  const gewicht = new Map<string, number>();
  for (const r of currentRows) gewicht.set(kwSleutel(r), (gewicht.get(kwSleutel(r)) ?? 0) + Math.max(r.cost, 0));
  const gewogen = (per: ReadonlyMap<string, number>, alleen?: ReadonlySet<string>): { qs: number | null; laagAandeel: number | null } => {
    let som = 0, kosten = 0, laag = 0;
    for (const [k, qs] of per) {
      if (alleen && !alleen.has(k)) continue;
      const w = gewicht.get(k) ?? 0;
      if (w <= 0) continue;
      som += qs * w; kosten += w;
      if (bucketOf(qs) === "laag") laag += w;
    }
    return kosten > 0 ? { qs: round1(som / kosten), laagAandeel: Math.round((laag / kosten) * 1000) / 10 } : { qs: null, laagAandeel: null };
  };
  const standMaanden = [...standPerMaand.keys()].filter((m) => analysisMonth == null || m <= analysisMonth).sort();
  const trend: QsTrendPoint[] = standMaanden
    .map((month) => { const g = gewogen(standPerMaand.get(month)!); return { month, spendWeightedQs: g.qs, lowSpendSharePct: g.laagAandeel }; })
    .filter((t) => t.spendWeightedQs != null);
  let previousMonthQs: number | null = null;
  let deltaMoM: number | null = null;
  if (trend.length >= 2) {
    const nu = standPerMaand.get(trend[trend.length - 1].month)!;
    const toen = standPerMaand.get(trend[trend.length - 2].month)!;
    const beide = new Set([...nu.keys()].filter((k) => toen.has(k)));
    const a = gewogen(nu, beide).qs, b = gewogen(toen, beide).qs;
    if (a != null && b != null) { previousMonthQs = b; deltaMoM = round1(a - b); }
  }
  const historieNote = trend.length >= 2 ? null : QS_HISTORIE_NOTE;

  // Per campagne: de spend-gewogen QS en de spend in de lage bucket, gesorteerd op dat laatste.
  const campaignNames = [...new Set(currentRows.map((r) => r.campaign_name))];
  const campaigns: QsCampaignFact[] = campaignNames
    .map((name) => {
      const ofCampaign = currentRows.filter((r) => r.campaign_name === name);
      const covered = ofCampaign.filter((r) => r.quality_score != null && r.quality_score > 0);
      return {
        campaignName: name,
        spendWeightedQs: spendWeightedQualityScore(toQsRows(ofCampaign)),
        totalSpend: Math.round(ofCampaign.reduce((sum, r) => sum + Math.max(r.cost, 0), 0) * 100) / 100,
        lowBucketSpend: Math.round(covered.filter((r) => bucketOf(r.quality_score as number) === "laag").reduce((sum, r) => sum + Math.max(r.cost, 0), 0) * 100) / 100,
      };
    })
    .sort((a, b) => b.lowBucketSpend - a.lowBucketSpend)
    .slice(0, 8);

  // De prioriteitenlijst: hoge kosten maal lage QS, met de converterend-vlag als nuance.
  const priorityKeywords: QsPriorityKeyword[] = coveredRows
    .filter((r) => (r.quality_score as number) < QS_LOW && r.cost > 0)
    .sort((a, b) => b.cost - a.cost)
    .slice(0, PRIORITY_LIST_SIZE)
    .map((r) => ({
      keywordText: r.keyword_text,
      campaignName: r.campaign_name,
      adGroupName: r.ad_group_name,
      matchType: r.match_type,
      cost: Math.round(r.cost * 100) / 100,
      clicks: r.clicks,
      conversions: r.conversions,
      qualityScore: r.quality_score as number,
      converting: r.conversions > 0,
    }));

  // De flags.
  const flags: QsFlag[] = [];
  if (coveragePct > 0 && lowBucket.sharePct >= LOW_QS_SPEND_ALERT * 100) {
    flags.push({ kind: "dure_lage_qs", detail: `${lowBucket.sharePct} procent van de QS-gedekte spend zit in kernwoorden met QS onder ${QS_LOW}: structureel duur inkopen` });
  }
  if (deltaMoM != null && deltaMoM <= -QS_EROSION_DELTA) {
    flags.push({ kind: "qs_erosie", detail: `de spend-gewogen QS daalde ${Math.abs(deltaMoM)} punt tussen de gemeten maanden ${trend[trend.length - 2].month} en ${trend[trend.length - 1].month} (${previousMonthQs} naar ${round1(previousMonthQs! + deltaMoM)}, gewogen met de kosten van de analysemaand): de kwaliteit erodeert en dat wordt elke maand duurder` });
  }
  if (coveragePct < MIN_QS_COVERAGE * 100) {
    flags.push({ kind: "lage_dekking", detail: `slechts ${coveragePct} procent van de spend heeft een gerapporteerde QS; elk QS-oordeel is daardoor zwak en de analyse zegt vooral iets over het gedekte deel` });
  }

  const summary =
    analysisMonth == null
      ? "Geen keyword-data aangeleverd."
      : accountSpendWeightedQs == null
        ? `Analysemaand ${analysisMonth}: geen enkele gerapporteerde quality score in de data (dekking ${coveragePct} procent).`
        : `Analysemaand ${analysisMonth}: spend-gewogen QS ${accountSpendWeightedQs}${deltaMoM != null ? ` (MoM ${deltaMoM >= 0 ? "plus" : "min"} ${Math.abs(deltaMoM)})` : ""}, ${lowBucket.sharePct} procent van de QS-gedekte spend in de lage bucket, dekking ${coveragePct} procent, ${priorityKeywords.length} prioriteitswoorden.`;

  return {
    analysisMonth,
    coveragePct,
    accountSpendWeightedQs,
    previousMonthQs,
    deltaMoM,
    buckets,
    campaigns,
    priorityKeywords,
    trend,
    flags,
    componentNote: QS_COMPONENT_NOTE,
    historieNote,
    summary,
  };
}
