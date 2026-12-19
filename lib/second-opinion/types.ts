/**
 * Second Opinion result types.
 * These map to the Supabase storage model and the PDF render model.
 */

import type { AuditSection, AuditMode, Impact, Complexity, SupportStatus } from "./template";

// ── Score model ────────────────────────────────────────────────────────────

export type AuditScore = "Goed" | "Voldoende" | "Onvoldoende" | "Niet beoordeeld" | "Niet van toepassing";

/** Numeric mapping: Goed=4, Voldoende=2, Onvoldoende=1, others=0 (excluded from scoring) */
export const SCORE_VALUES: Record<AuditScore, number> = {
  "Goed": 4,
  "Voldoende": 2,
  "Onvoldoende": 1,
  "Niet beoordeeld": 0,
  "Niet van toepassing": 0,
};

/** Scores that count toward category scoring (NvT and Niet beoordeeld are excluded) */
export function isScored(score: AuditScore): boolean {
  return score !== "Niet beoordeeld" && score !== "Niet van toepassing";
}

// ── Row result ─────────────────────────────────────────────────────────────

export interface AuditRowResult {
  templateId: number;
  section: AuditSection;
  controlPoint: string;
  impact: Impact;
  complexity: Complexity;
  /** Auto-generated score */
  score: AuditScore;
  /** Auto-generated comments */
  comments: string;
  supportStatus: SupportStatus;
  /** What evidence was used */
  evidenceSources: string[];
  /** How confident is the system in this score */
  confidence: "high" | "medium" | "low";
  /** Was this scored deterministically or via LLM */
  method: "deterministic" | "llm" | "manual" | "unsupported";

  // ── Manual override fields ──
  /** Manually overridden score (null = no override) */
  overrideScore?: AuditScore | null;
  /** Manually overridden comments (null = no override) */
  overrideComments?: string | null;
  /** When the override was made */
  overrideAt?: string | null;
  /** Whether this row has been manually overridden */
  isOverridden?: boolean;

  /**
   * Gezet als dit punt rust op een bron die mislukte of niet werd opgehaald (lib/second-opinion/
   * bronnen.ts). Zo'n punt staat op "Niet beoordeeld" en wordt nooit een voorstel in de wachtrij.
   */
  bronFout?: string | null;

  /**
   * Het bedrag waar dit punt over gaat (kosten zonder conversie, waarde van een kapotte meting, kosten van
   * campagnes met verlies) en de actie, met dat bedrag al in de valuta van het account opgemaakt. Voor de
   * top 5 van acties bovenaan (computeExecutiveSummary, topActies). Alleen bij Voldoende of Onvoldoende.
   */
  geldwaarde?: number | null;
  actie?: string | null;
  /**
   * Een KANS met een bandbreedte (jury 18 december 2026: de top 5 telde alleen bewezen verspilling, en was zo leeg bij een
   * account zonder verspilling met een bedrag): wat de actie hoogstens en minstens oplevert aan extra conversiewaarde (of
   * bespaart), met de actie in gewone taal en de bedragen al opgemaakt. Geen belofte: een grove schatting met de rekenregel
   * in de actie. Los van geldwaarde; de PDF zet ze apart onder de top 5.
   */
  kans?: { laag: number; hoog: number; actie: string } | null;
}

/** Een handmatig punt: geen data, geen evaluator; hoort in de checklist, niet in de score. */
export function isHandmatig(row: AuditRowResult): boolean {
  return (row.method === "unsupported" || row.method === "manual") && !row.isOverridden && getFinalScore(row) === "Niet beoordeeld";
}

// ── Run-context: venster, bronnen, meetcontrole ────────────────────────────

/** Eén bron van de run met zijn status (bronnen.ts). */
export interface AuditBronStatus {
  sleutel: string;
  label: string;
  status: "geladen" | "leeg" | "mislukt" | "niet_opgehaald";
  detail?: string;
  kern: boolean;
}

/**
 * Wat bij de hele run hoort en niet bij één punt: over welke periode het gaat, welke bronnen er
 * waren, of de run volledig is, en de kopregel van de meetcontrole. Komt in het resultaat, in de
 * PDF en (na migratie 128) in second_opinion_runs.context.
 */
export interface AuditRunContext {
  venster: { soort: string; label: string; kort: string; van: string | null; tot: string | null };
  bronnen: AuditBronStatus[];
  /** Een kernbron mislukte: de run is onvolledig en voedt de wachtrij niet. */
  onvolledig: boolean;
  onvolledigReden: string | null;
  /** "Laatste 12 volle maanden (dec 2025 t/m nov 2026): kosten ..., ROAS 0,83×, CPA ... ." */
  kopregel: string | null;
  /** De live gelezen audit-instellingen van deze run (lib/google-db/live-uitzondering.ts): de stand voor een tweede
   *  audit van dezelfde quotumdag, zodat die Google niet opnieuw vraagt. */
  liveInstellingen?: import("@/lib/google-db/live-uitzondering").AuditLiveInstellingen;
  /** De website-analyse waarop #1-8 rusten (lib/second-opinion/website-punten.ts): datum en gemeten pagina's. */
  website?: {
    datum: string;
    verouderd: boolean;
    paginas: Array<{ url: string; type: string; viewport: string; status: string; reden: string | null }>;
  };
}

// ── Section summary ────────────────────────────────────────────────────────

export interface SectionSummary {
  section: AuditSection;
  itemCount: number;
  averageScore: AuditScore;
  /** Numeric average for sorting/display */
  numericAverage: number;
}

// ── Full run result ────────────────────────────────────────────────────────

export type RunStatus = "pending" | "running" | "completed" | "failed";

export interface SecondOpinionRun {
  id: string;
  clientId: string;
  mode: AuditMode;
  status: RunStatus;
  createdAt: string;
  completedAt: string | null;
  rows: AuditRowResult[];
  sectionSummaries: SectionSummary[];
  pdfStoragePath: string | null;
  fileId: string | null;
  error: string | null;
  context?: AuditRunContext | null;
}

// ── Score calculation helpers ──────────────────────────────────────────────

/**
 * Calculate section summary from row results.
 * Score rules from template:
 *   Onvoldoende: < 50% van max punten
 *   Voldoende: 50% - 90% van max punten
 *   Goed: >= 90% van max punten
 */
export function calculateSectionSummary(section: AuditSection, rows: AuditRowResult[]): SectionSummary {
  const sectionRows = rows.filter((r) => r.section === section);
  if (sectionRows.length === 0) {
    return { section, itemCount: 0, averageScore: "Niet beoordeeld", numericAverage: 0 };
  }

  // Only count rows that have an actual score (exclude NvT and Niet beoordeeld)
  const scoredRows = sectionRows.filter((r) => isScored(r.score));
  const nvtCount = sectionRows.filter((r) => r.score === "Niet van toepassing").length;

  // If ALL rows are NvT, the section itself is not applicable
  if (nvtCount === sectionRows.length) {
    return { section, itemCount: sectionRows.length, averageScore: "Niet van toepassing", numericAverage: 0 };
  }

  if (scoredRows.length === 0) {
    return { section, itemCount: sectionRows.length, averageScore: "Niet beoordeeld", numericAverage: 0 };
  }

  const totalScore = scoredRows.reduce((sum, r) => sum + SCORE_VALUES[r.score], 0);
  const maxScore = scoredRows.length * SCORE_VALUES["Goed"];
  const pct = maxScore > 0 ? totalScore / maxScore : 0;
  const numericAverage = scoredRows.length > 0 ? totalScore / scoredRows.length : 0;

  let averageScore: AuditScore;
  if (pct >= 0.9) averageScore = "Goed";
  else if (pct >= 0.5) averageScore = "Voldoende";
  else averageScore = "Onvoldoende";

  return { section, itemCount: sectionRows.length, averageScore, numericAverage };
}

/**
 * Calculate all section summaries for a run.
 */
export function calculateAllSummaries(rows: AuditRowResult[]): SectionSummary[] {
  const sections = [...new Set(rows.map((r) => r.section))];
  return sections.map((s) => calculateSectionSummary(s, rows));
}

// ── Enhanced section summary ───────────────────────────────────────────────

export interface EnhancedSectionSummary extends SectionSummary {
  scoredCount: number;
  unscoredCount: number;
  manualReviewCount: number;
  confidenceNote: string;
}

export function calculateEnhancedSummary(section: AuditSection, rows: AuditRowResult[]): EnhancedSectionSummary {
  const base = calculateSectionSummary(section, rows);
  const sectionRows = rows.filter((r) => r.section === section);
  const scored = sectionRows.filter((r) => isScored(getFinalScore(r)));
  const nvt = sectionRows.filter((r) => getFinalScore(r) === "Niet van toepassing");
  const unscored = sectionRows.filter((r) => getFinalScore(r) === "Niet beoordeeld");
  // Ook een punt dat op een meting wacht (de website-analyse: method "manual" bij "Niet beoordeeld") telt als handmatig.
  const manualReview = sectionRows.filter((r) => r.supportStatus === "unsupported" || r.method === "unsupported" || isHandmatig(r));

  let confidenceNote = "";
  if (nvt.length === sectionRows.length) {
    confidenceNote = "Niet van toepassing voor dit account";
  } else if (unscored.length === 0 && nvt.length === 0) {
    confidenceNote = "Alle checks beoordeeld";
  } else if (unscored.length === 0 && nvt.length > 0) {
    confidenceNote = `${scored.length} beoordeeld, ${nvt.length} niet van toepassing`;
  } else if (scored.length === 0) {
    confidenceNote = "Geen checks automatisch beoordeeld — handmatige review vereist";
  } else {
    const parts = [`${scored.length} van ${sectionRows.length} beoordeeld`];
    if (nvt.length > 0) parts.push(`${nvt.length} n.v.t.`);
    if (unscored.length > 0) parts.push(`${unscored.length} handmatige review`);
    confidenceNote = parts.join(", ");
  }

  return {
    ...base,
    scoredCount: scored.length,
    unscoredCount: unscored.length,
    manualReviewCount: manualReview.length,
    confidenceNote,
  };
}

// ── Executive summary ──────────────────────────────────────────────────────

export type Verdict = "Sterk" | "Voldoende" | "Aandacht nodig" | "Kritiek";

/** Het controlepunt van de meetcontrole (template.ts, meetcontrole.ts). */
export const MEETCONTROLE_ID = 50;

export interface PriorityItem {
  controlPoint: string;
  section: AuditSection;
  impact: string;
  reason: string;
}

/** Eén actie in de top 5: uit de punten met de grootste geldwaarde (regelgebaseerd, geen model). */
export interface TopActie {
  templateId: number;
  controlPoint: string;
  section: AuditSection;
  score: AuditScore;
  geldwaarde: number;
  actie: string;
}

/** Zoveel acties staan er bovenaan. */
export const TOP_ACTIES = 5;

/**
 * Wat het bedrag in de top 5 is (review 11 december 2026, I3: het mengde waarde van een actie, campagnekosten en de
 * som van een staart). Elk bedrag is een van twee: kosten zonder bewezen opbrengst (termen, producten of plaatsingen
 * zonder conversie met bewijs, kosten boven de CPA-lat, remarketing zonder conversie, het tekort als de waarde de kosten
 * niet dekt), of de aankoopwaarde die een kapotte meting mist (#50, begrensd op de kosten).
 */
export const TOP_ACTIES_UITLEG = "Bedrag: kosten zonder bewezen opbrengst, of de aankoopwaarde die een kapotte meting mist.";

/** De punten met Voldoende of Onvoldoende en een geldwaarde, grootste eerst. */
export function topActies(rows: AuditRowResult[], max = TOP_ACTIES): TopActie[] {
  return resolveFinalRows(rows)
    .filter((r) => (r.score === "Onvoldoende" || r.score === "Voldoende") && !r.bronFout && typeof r.geldwaarde === "number" && r.geldwaarde > 0 && !!r.actie)
    .sort((a, b) => (b.geldwaarde as number) - (a.geldwaarde as number))
    .slice(0, max)
    .map((r) => ({ templateId: r.templateId, controlPoint: r.controlPoint, section: r.section, score: r.score, geldwaarde: r.geldwaarde as number, actie: r.actie as string }));
}

/** Eén kans met een bandbreedte (kansenLijst). */
export interface TopKans {
  templateId: number;
  controlPoint: string;
  section: AuditSection;
  laag: number;
  hoog: number;
  actie: string;
}

export const KANSEN_UITLEG = "Kans: een grove bandbreedte van wat de actie per maand oplevert als hij werkt (de rekenregel staat erbij), geen belofte.";

/** De kansen met een bandbreedte, grootste bovengrens eerst. Niet uit een punt dat niet beoordeeld is of op een mislukte bron rust. */
export function kansenLijst(rows: AuditRowResult[], max = TOP_ACTIES): TopKans[] {
  const finaal = resolveFinalRows(rows);
  return rows
    .map((r, i) => ({ r, score: finaal[i].score }))
    .filter(({ r, score }) => !!r.kans && r.kans.hoog > 0 && !r.bronFout && score !== "Niet beoordeeld" && score !== "Niet van toepassing")
    .sort((a, b) => b.r.kans!.hoog - a.r.kans!.hoog)
    .slice(0, max)
    .map(({ r }) => ({ templateId: r.templateId, controlPoint: r.controlPoint, section: r.section, laag: r.kans!.laag, hoog: r.kans!.hoog, actie: r.kans!.actie }));
}

/**
 * Wat bovenaan staat als er geen enkele actie met een bedrag is: een vaste zin met een verwijzing, geen lege pagina (jury 18
 * december 2026). Met kansen verwijst hij naar de kansen; zonder naar de onvoldoende punten.
 */
export function topLeegZin(acties: readonly TopActie[], kansen: readonly TopKans[], onvoldoende: readonly AuditRowResult[]): string | null {
  if (acties.length > 0) return null;
  if (kansen.length > 0) return "Geen bewezen verspilling met een bedrag in dit venster: de grootste kansen staan hieronder.";
  const punten = onvoldoende.slice(0, 3).map((r) => `#${r.templateId}`);
  return punten.length > 0
    ? `Geen actie met een bedrag in dit venster; begin bij de onvoldoende punten (${punten.join(", ")}).`
    : "Geen actie met een bedrag in dit venster.";
}

export interface ExecutiveSummary {
  verdict: Verdict;
  verdictExplanation: string;
  /**
   * De uitleg ZONDER de volledige toelichting van de meetcontrole: de kernzin voor de PDF (het oordeelblok was een
   * alinea van vijftien regels met tientallen bedragen). Zonder falende meetcontrole gelijk aan verdictExplanation.
   */
  verdictKern: string;
  /** De toelichting van de falende meetcontrole (#50), of null. De PDF zet er hoogstens drie zinnen van als punten. */
  meetcontroleToelichting: string | null;
  auditConfidence: "Hoog" | "Gemiddeld" | "Beperkt";
  confidenceExplanation: string;
  totalChecks: number;
  scoredChecks: number;
  unscoredChecks: number;
  goodCount: number;
  voldoendeCount: number;
  onvoldoendeCount: number;
  directActions: PriorityItem[];
  investigateFirst: PriorityItem[];
  efficiencyLeaks: PriorityItem[];
  growthBlockers: PriorityItem[];
  manualReviewItems: PriorityItem[];
  /** Alle handmatige punten (geen data, geen evaluator): een checklist buiten de score en de dekking. */
  handmatigeChecklist: PriorityItem[];
  /** De top 5 van acties met een bedrag, grootste eerst (topActies). */
  topActies: TopActie[];
  /** De kansen met een bandbreedte (kansenLijst), naast de top 5. */
  kansen: TopKans[];
  /** De zin bovenaan als de top 5 leeg is (topLeegZin), anders null. */
  topLeeg: string | null;
  enhancedSummaries: EnhancedSectionSummary[];
}

/**
 * Compute a full executive summary from audit rows.
 * Derives all insights from structured data — no LLM involved.
 */
export function computeExecutiveSummary(rows: AuditRowResult[]): ExecutiveSummary {
  const finalRows = resolveFinalRows(rows);
  const scored = finalRows.filter((r) => isScored(r.score));
  const nvt = finalRows.filter((r) => r.score === "Niet van toepassing");
  // Handmatige punten (website, aanbod, AVG) staan buiten de score en de dekking: ze zijn nooit automatisch
  // te beoordelen, en meetellen maakte elk vertrouwen "Beperkt" (jury 11 december 2026: checklist apart).
  const handmatig = rows.filter((r) => isHandmatig(r));
  const unscored = finalRows.filter((r, i) => r.score === "Niet beoordeeld" && !isHandmatig(rows[i]));
  const good = scored.filter((r) => r.score === "Goed");
  const voldoende = scored.filter((r) => r.score === "Voldoende");
  const onvoldoende = scored.filter((r) => r.score === "Onvoldoende");

  // Verdict
  const pctGood = scored.length > 0 ? good.length / scored.length : 0;
  const pctOnvoldoende = scored.length > 0 ? onvoldoende.length / scored.length : 0;

  let verdict: Verdict;
  let verdictExplanation: string;
  if (pctOnvoldoende > 0.5) {
    verdict = "Kritiek";
    verdictExplanation = `Meer dan de helft van de beoordeelde checks (${onvoldoende.length} van ${scored.length}) scoort onvoldoende. Er zijn fundamentele verbeterpunten.`;
  } else if (pctOnvoldoende > 0.25) {
    verdict = "Aandacht nodig";
    verdictExplanation = `${onvoldoende.length} van ${scored.length} checks scoren onvoldoende. Er zijn concrete verbeterkansen.`;
  } else if (pctGood > 0.7) {
    verdict = "Sterk";
    verdictExplanation = `${good.length} van ${scored.length} checks scoren goed. Het account is solide ingericht.`;
  } else {
    verdict = "Voldoende";
    verdictExplanation = `Het account functioneert maar heeft verbeterpotentieel. ${voldoende.length + onvoldoende.length} checks vragen aandacht.`;
  }

  // De meetcontrole (#50) begrenst het eindoordeel. Een account waarvan de meting niet deugt of dat
  // over 12 maanden verlies draait, is niet "Sterk" of "Voldoende" omdat de matchtypes kloppen: op
  // Meubelvoorbeeld.com (ROAS 0,83, waarde per conversie van 8 tot 1.256) zei de audit daar niets over.
  const meet = finalRows.find((r) => r.templateId === MEETCONTROLE_ID);
  let verdictKern = verdictExplanation;
  const meetcontroleToelichting = meet && meet.score === "Onvoldoende" ? meet.comments : null;
  if (meet && meet.score === "Onvoldoende" && (verdict === "Sterk" || verdict === "Voldoende")) {
    verdict = "Aandacht nodig";
    verdictKern = `De meetcontrole (#${MEETCONTROLE_ID}) faalt. De overige oordelen rusten op die meting. ${verdictExplanation}`;
    verdictExplanation = `De meetcontrole faalt: ${meet.comments} De overige oordelen rusten op die meting. ${verdictExplanation}`;
  } else if (meet && meet.score === "Onvoldoende") {
    verdictKern = `De meetcontrole (#${MEETCONTROLE_ID}) faalt. ${verdictExplanation}`;
    verdictExplanation = `De meetcontrole faalt: ${meet.comments} ${verdictExplanation}`;
  }

  // Confidence — NvT items don't count against coverage
  const applicableRows = rows.length - nvt.length - handmatig.length;
  const coveragePct = applicableRows > 0 ? scored.length / applicableRows : 0;
  const handmatigZin = handmatig.length > 0 ? ` ${handmatig.length} handmatige punten staan apart in de checklist.` : "";
  let auditConfidence: ExecutiveSummary["auditConfidence"];
  let confidenceExplanation: string;
  if (coveragePct >= 0.8) {
    auditConfidence = "Hoog";
    confidenceExplanation = `${scored.length} van ${applicableRows} automatisch te beoordelen checks zijn beoordeeld (${Math.round(coveragePct * 100)}% dekking).${handmatigZin}`;
  } else if (coveragePct >= 0.5) {
    auditConfidence = "Gemiddeld";
    confidenceExplanation = `${scored.length} van ${applicableRows} automatisch te beoordelen checks beoordeeld (${Math.round(coveragePct * 100)}% dekking). ${unscored.length} checks konden niet worden beoordeeld.${handmatigZin}`;
  } else {
    auditConfidence = "Beperkt";
    confidenceExplanation = `Slechts ${scored.length} van ${applicableRows} automatisch te beoordelen checks beoordeeld (${Math.round(coveragePct * 100)}% dekking). Het oordeel is voorlopig.${handmatigZin}`;
  }

  // Priority buckets
  const directActions: PriorityItem[] = [];
  const investigateFirst: PriorityItem[] = [];
  const efficiencyLeaks: PriorityItem[] = [];
  const growthBlockers: PriorityItem[] = [];
  const manualReviewItems: PriorityItem[] = [];
  const handmatigeChecklist: PriorityItem[] = handmatig.map((row) => ({
    controlPoint: row.controlPoint,
    section: row.section,
    impact: row.impact,
    reason: "Handmatig te controleren; telt niet mee in de score",
  }));

  for (const row of finalRows) {
    // Manual review items
    if (row.score === "Niet beoordeeld" && row.supportStatus === "unsupported") {
      manualReviewItems.push({
        controlPoint: row.controlPoint,
        section: row.section,
        impact: row.impact,
        reason: "Geen geautomatiseerde data — handmatige beoordeling nodig",
      });
      continue;
    }

    if (row.score !== "Onvoldoende") continue;

    // Classify onvoldoende items by section/type
    const item: PriorityItem = {
      controlPoint: row.controlPoint,
      section: row.section,
      impact: row.impact,
      reason: row.comments,
    };

    // Direct actions: high impact + high confidence
    if (row.impact === "Hoog" && row.confidence === "high") {
      directActions.push(item);
    }
    // Investigate first: high impact + lower confidence
    else if (row.impact === "Hoog") {
      investigateFirst.push(item);
    }

    // Business impact buckets
    const lower = row.controlPoint.toLowerCase();
    if (lower.includes("budget") || lower.includes("waste") || lower.includes("negative") || lower.includes("zoekpartner")) {
      efficiencyLeaks.push(item);
    }
    if (lower.includes("remarketing") || lower.includes("dsa") || lower.includes("pmax") || lower.includes("shopping") || lower.includes("schaal") || lower.includes("audience")) {
      growthBlockers.push(item);
    }
  }

  // Enhanced summaries
  const sections = [...new Set(rows.map((r) => r.section))];
  const enhancedSummaries = sections.map((s) => calculateEnhancedSummary(s, finalRows));

  return {
    verdict,
    verdictExplanation,
    verdictKern,
    meetcontroleToelichting,
    auditConfidence,
    confidenceExplanation,
    totalChecks: rows.length,
    scoredChecks: scored.length,
    unscoredChecks: unscored.length,
    goodCount: good.length,
    voldoendeCount: voldoende.length,
    onvoldoendeCount: onvoldoende.length,
    directActions: directActions.slice(0, 5),
    investigateFirst: investigateFirst.slice(0, 5),
    efficiencyLeaks: efficiencyLeaks.slice(0, 3),
    growthBlockers: growthBlockers.slice(0, 3),
    manualReviewItems: manualReviewItems.slice(0, 5),
    handmatigeChecklist,
    topActies: topActies(rows),
    kansen: kansenLijst(rows),
    topLeeg: topLeegZin(topActies(rows), kansenLijst(rows), onvoldoende),
    enhancedSummaries,
  };
}

// ── Final row resolution ───────────────────────────────────────────────────

/** Get the effective (final) score for a row: override wins over auto-generated. */
export function getFinalScore(row: AuditRowResult): AuditScore {
  return row.overrideScore ?? row.score;
}

/** Get the effective (final) comments for a row. */
export function getFinalComments(row: AuditRowResult): string {
  return row.overrideComments ?? row.comments;
}

/**
 * Resolve all rows to their final effective state.
 * Returns new row objects with score/comments set to the final values.
 * Used by PDF renderer and section summary calculation.
 */
export function resolveFinalRows(rows: AuditRowResult[]): AuditRowResult[] {
  return rows.map((row) => ({
    ...row,
    score: getFinalScore(row),
    comments: getFinalComments(row),
  }));
}

/**
 * Calculate section summaries using final effective scores (respects overrides).
 */
export function calculateFinalSummaries(rows: AuditRowResult[]): SectionSummary[] {
  const finalRows = resolveFinalRows(rows);
  return calculateAllSummaries(finalRows);
}
