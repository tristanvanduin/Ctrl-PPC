import type { StepResult } from "@/lib/analysis/helpers";
import { TIJDSCLAIM_WAARSCHUWING } from "@/lib/analysis/step-validator";
import type { ThreadRecommendation, ThreadTask, FinalSopRecommendation, FinalSopTask, FinalSopQaSelfCheck } from "@/lib/analysis/monthly-structured";
import { hasDoubleConditional, normalizeText } from "@/lib/analysis/monthly-structured";
import type { SopCoverage } from "@/lib/analysis/canonicalize";
import type { AcceptanceCriterionResult, AcceptanceReport } from "@/lib/schema/monthly-pipeline-schema";
import type { StepValidationResult } from "@/lib/analysis/step-validator";

const FORBIDDEN_WORDS = ["consolideer", "optimaliseer", "onderzoek", "analyseer"];

function hasForbiddenWord(text: string): boolean {
  const normalized = text.toLowerCase();
  return FORBIDDEN_WORDS.some((word) => normalized.includes(word));
}

function dedupKey(entity: string, metric: string): string {
  return `${entity.toLowerCase()}::${metric.toLowerCase()}`;
}

/** Het model-label waarmee een stap zonder data wordt weggeschreven (geen modelaanroep). */
export const GEEN_DATA_MODEL = "runtime-fallback";

/** De stappen die zonder data zijn "uitgevoerd": weggeschreven zonder modelaanroep. */
export function stappenZonderData(narrativeSteps: StepResult[]): StepResult[] {
  return narrativeSteps.filter((step) => step.model === GEEN_DATA_MODEL);
}

/**
 * De dekkingsregel bovenaan de maandanalyse: op hoeveel stappen de conclusie rust en welke niet
 * bekeken zijn. Null als elke stap data had. Op 19 augustus hadden demo-grt, demo-gra en demo-grn
 * elk 5 van 12 stappen zonder data, en de eindtekst noemde een hoofdoorzaak met een why-score van
 * 9,2 zonder te zeggen dat bijna de helft van de dimensies niet bekeken was.
 */
export function dekkingsRegel(
  narrativeSteps: StepResult[],
  /**
   * Dimensies zonder eigen stap die toch ontbreken (dimensieprofiel, maand-dekking.ts). In de
   * maandrun van 8 december faalde het ophalen van de regio's met een 400, terwijl de dekking
   * "geography: gedekt" zei. Afwezig of leeg: de regel van voorheen, byte voor byte.
   */
  ontbrekend: ReadonlyArray<{ naam: string; reden: string }> = []
): string | null {
  const leeg = stappenZonderData(narrativeSteps);
  if (leeg.length === 0 && ontbrekend.length === 0) return null;
  const metData = narrativeSteps.length - leeg.length;
  // Invoer die op zijn limiet stopte (reden "deels: ...") is niet "niet bekeken" maar deels: een eigen zin, anders zei de
  // regel "alle 8 stappen hadden data. Ook niet bekeken: productprestaties (stap 6) (deels: ...)" (review 11 december).
  const deels = ontbrekend.filter((d) => /^deels:\s*/.test(d.reden));
  const niet = ontbrekend.filter((d) => !/^deels:\s*/.test(d.reden));
  const extra = (niet.length > 0 ? ` Ook niet bekeken: ${niet.map((d) => `${d.naam} (${d.reden})`).join(", ")}.` : "")
    + (deels.length > 0 ? ` Deels bekeken: ${deels.map((d) => `${d.naam} (${d.reden.replace(/^deels:\s*/, "")})`).join(", ")}.` : "");
  if (leeg.length === 0) {
    return `> **Dekking:** alle ${narrativeSteps.length} stappen hadden data.${extra} Een oorzaak in die dimensies is met deze analyse niet uitgesloten.`;
  }
  return `> **Dekking:** gebaseerd op ${metData} van de ${narrativeSteps.length} stappen met data. Niet bekeken, want geen data: ${leeg.map((s) => s.stepName).join(", ")}.${extra} Een oorzaak in die dimensies is met deze analyse niet uitgesloten.`;
}

export function validateMonthlyAcceptance(opts: {
  narrativeSteps: StepResult[];
  recommendations: ThreadRecommendation[];
  tasks: ThreadTask[];
  coverage: SopCoverage[];
  findings: Array<{ canonical_entity_name: string; canonical_metric: string; entity_scope?: string }>;
  checkpointsRun: number;
  stepValidations?: StepValidationResult[];
  finalSop?: {
    recommendations: FinalSopRecommendation[];
    tasks: FinalSopTask[];
    /** Voor AC-20: wat het getallenherstel van de finale laag overliet en wegnam. */
    qa_self_check?: Pick<FinalSopQaSelfCheck, "niet_herleidbare_getallen" | "herstelde_getallen">;
  };
  stepCount?: number;
  // F4 fase2: expliciete stapnummer-set voor adapters waar die geen aaneengesloten 1..stepCount
  // reeks meer is (zie ChannelAdapter.expectedStepNumbers). Ontbreekt dit, dan blijft het gedrag
  // exact de oude aaneengesloten 1..stepCount-check.
  expectedStepNumbers?: number[];
  // F4 fase2: verwacht aantal checkpoints (default 3 = A/B/C, ongewijzigd gedrag). Google
  // draait na het bundelen van stap 1-3 nog maar 2 checkpoints (B, C) -- Checkpoint A's
  // consolidatiewerk zit nu in stap 1 zelf. Meta, LinkedIn en Microsoft verwachten 0.
  expectedCheckpointCount?: number;
  /**
   * De eindtekst zoals de lezer hem krijgt. AC-19 eist dat elke stap zonder data daarin bij naam
   * genoemd wordt. Ontbreekt dit veld terwijl er lege stappen zijn, dan faalt AC-19: zwijgen over
   * ontbrekende dekking is precies wat de poort moet tegenhouden.
   */
  deliverableMarkdown?: string;
  /**
   * De keuring van de eindtekst (keurMaandrapport in maandrapport.ts). Afwezig: geen AC-21, zoals
   * voorheen. Leeg: AC-21 slaagt. De maandrun van 8 december (Meubelvoorbeeld.com) kwam hier met
   * "Account: Account" als enig object, de zelfscore "Red flags: Geen" en stap 6 (zonder data) als
   * bron onder elke aanbeveling gewoon doorheen.
   */
  rapportFouten?: string[];
  /**
   * Wat de keuring uit de eindtekst haalde in plaats van te blokkeren (K9: breukzinnen in de modeltekst). Staat in de
   * detail van AC-21, ook als die slaagt.
   */
  rapportHersteld?: string[];
  /**
   * AC-22 (jury maandrun 19 december 2026, punt 8): zinnen die zeggen dat data "niet beschikbaar" is of "ontbreekt", terwijl
   * een andere bron rijen heeft (lib/analysis/maand-v3/data-die-er-is.ts, nietBeschikbaarMaarWelRijen). Afwezig: geen AC-22,
   * zoals voorheen. Leeg: AC-22 slaagt.
   */
  nietBeschikbaar?: string[];
}): AcceptanceReport {
  const { narrativeSteps, recommendations, tasks, coverage, findings, checkpointsRun, stepValidations = [], finalSop, stepCount = 13, expectedStepNumbers, expectedCheckpointCount = 3, deliverableMarkdown } = opts;
  const criteria: AcceptanceCriterionResult[] = [];

  // AC-01 hieronder telt een stap zonder data als uitgevoerd. Dat mag, maar alleen als de
  // uitvoer het zegt: anders leest een conclusie op 7 van 12 dimensies als een volledige analyse.
  const leeg = stappenZonderData(narrativeSteps);
  const nietGenoemd = leeg.filter((s) => !(deliverableMarkdown ?? "").includes(s.stepName));
  criteria.push({
    id: "AC-19",
    label: "Stappen zonder data staan in de uitvoer benoemd",
    passed: nietGenoemd.length === 0,
    detail: leeg.length === 0
      ? "Alle stappen hadden data."
      : nietGenoemd.length === 0
        ? `${leeg.length} stap(pen) zonder data, alle benoemd: ${leeg.map((s) => s.stepName).join(", ")}.`
        : `${nietGenoemd.length} stap(pen) zonder data niet benoemd in de uitvoer: ${nietGenoemd.map((s) => s.stepName).join(", ")}.`,
  });

  const stepNumberSet = expectedStepNumbers ?? Array.from({ length: stepCount }, (_, i) => i + 1);
  const deepDiveSteps = narrativeSteps.filter((step) => stepNumberSet.includes(step.stepNumber));
  // Uitgevoerd is: met data. Een stap zonder data is weggeschreven zonder modelaanroep en heeft
  // niets bekeken; de oude telling ("12/12 stappen uitgevoerd") stond zo in het beheer naast een
  // run waarvan vijf stappen leeg waren. Aanwezig moet elke stap blijven (anders mist de pijplijn
  // er een), maar dat een stap geen data had is geen fout van de run: dat benoemt AC-19 in de
  // uitvoer. Zonder een enkele stap met data is er geen analyse, en dan faalt AC-01 wel.
  const uitgevoerdMetData = deepDiveSteps.filter((step) => step.model !== GEEN_DATA_MODEL);
  const aanwezigZonderData = deepDiveSteps.filter((step) => step.model === GEEN_DATA_MODEL);
  criteria.push({
    id: "AC-01",
    label: `Alle ${stepNumberSet.length} SOP-stappen aanwezig, minstens een met data`,
    passed: deepDiveSteps.length === stepNumberSet.length && uitgevoerdMetData.length > 0,
    detail: `${uitgevoerdMetData.length}/${stepNumberSet.length} stappen uitgevoerd met data`
      + (aanwezigZonderData.length > 0
        ? `; ${aanwezigZonderData.length} zonder data, niet uitgevoerd (zie AC-19): ${aanwezigZonderData.map((s) => s.stepName).join(", ")}`
        : "")
      + (deepDiveSteps.length < stepNumberSet.length
        ? `; ${stepNumberSet.length - deepDiveSteps.length} stap(pen) ontbreken`
        : ""),
  });

  criteria.push({
    id: "AC-03",
    label: "Max 30 unieke bevindingen",
    passed: findings.length <= 30,
    detail: `${findings.length} unieke bevindingen`,
  });

  const findingKeys = new Set<string>();
  let duplicateFindings = 0;
  for (const finding of findings) {
    // Met de scope, net als deduplicateFindings (canonicalize.ts): "Belgie" het land en "Belgie" de campagne, of een
    // advertentiegroep met de naam van zijn campagne, zijn twee entiteiten en mogen elk een bevinding op dezelfde metric
    // hebben. Zonder scope blokkeerde AC-14 zo een hele maandrun (belastingsproeven 19 december 2026: 2 van de 24 runs).
    // Het mislabel ("account" naast een specifiek type met dezelfde waarde) voegt canonicalize al samen.
    const key = `${finding.entity_scope ?? ""}::${dedupKey(finding.canonical_entity_name, finding.canonical_metric)}`;
    if (findingKeys.has(key)) duplicateFindings += 1;
    findingKeys.add(key);
  }
  criteria.push({
    id: "AC-14",
    label: "Geen duplicate entiteit+metric bevindingen",
    passed: duplicateFindings === 0,
    detail: duplicateFindings === 0 ? "0 duplicaten" : `${duplicateFindings} duplicaten gevonden`,
  });

  criteria.push({
    id: "AC-04",
    label: "Max 15 taken, geen duplicaten",
    passed: tasks.length <= 15,
    detail: `${tasks.length} taken`,
  });

  criteria.push({
    id: "AC-05",
    label: "Max 10 aanbevelingen, concreet",
    passed: recommendations.length <= 10 && recommendations.every((recommendation) => !hasForbiddenWord(recommendation.hypothesis)),
    detail: `${recommendations.length} aanbevelingen`,
  });

  // Meta, LinkedIn en Microsoft verwachten 0: zij draaien geen checkpoint. Dan zegt het label
  // dat, in plaats van "0 checkpoints uitgevoerd", wat in het beheer als een gemiste stap leest.
  criteria.push({
    id: "AC-11",
    label: expectedCheckpointCount === 0 ? "Geen checkpoint voorzien" : `${expectedCheckpointCount} checkpoints uitgevoerd`,
    passed: checkpointsRun === expectedCheckpointCount,
    detail: `${checkpointsRun}/${expectedCheckpointCount} checkpoints`,
  });

  criteria.push({
    id: "AC-10",
    label: "3-lagen structuur aanwezig",
    passed: coverage.length > 0,
    detail: "Executive, bevindingen/acties en deep-dive worden opgebouwd in de route-output",
  });

  const officialStepValidations = stepValidations.filter((validation) => validation.stepNumber >= 1 && validation.stepNumber <= 13);
  const invalidOfficialSteps = officialStepValidations
    .filter((validation) => !validation.valid)
    .map((validation) => validation.stepNumber);
  criteria.push({
    id: "AC-15",
    label: "Geen invalid step-outputs in de finale 13 stappen",
    passed: invalidOfficialSteps.length === 0,
    detail: invalidOfficialSteps.length === 0
      ? `${officialStepValidations.length || 0} finale stapvalidaties akkoord`
      : `Invalid steps: ${invalidOfficialSteps.join(", ")}`,
  });

  const finalRecommendations = finalSop?.recommendations ?? [];
  const finalTasks = finalSop?.tasks ?? [];
  const normalizedHandelingen = finalRecommendations.map((recommendation) => normalizeText(recommendation.handeling));
  const duplicateHandelingen = normalizedHandelingen.length - new Set(normalizedHandelingen).size;
  criteria.push({
    id: "AC-16",
    label: "Geen twee finale aanbevelingen met dezelfde handeling",
    passed: duplicateHandelingen === 0,
    detail: duplicateHandelingen === 0
      ? "Alle finale aanbevelingen hebben een unieke handeling."
      : `${duplicateHandelingen} duplicaat-handeling(en) in de finale aanbevelingen.`,
  });

  const doubleConditionalCount =
    finalRecommendations.filter((recommendation) => hasDoubleConditional(recommendation.beslisregel)).length +
    finalTasks.filter((task) => hasDoubleConditional(task.beslisregel)).length;
  criteria.push({
    id: "AC-17",
    label: "Geen beslisregel met dubbele conditie",
    passed: doubleConditionalCount === 0,
    detail: doubleConditionalCount === 0
      ? "Geen dubbelconditie-beslisregels."
      : `${doubleConditionalCount} beslisregel(s) met een dubbele conditie.`,
  });

  // AC-18 telde tot 9 december het aandeel stappen dat het logformat volgde, en de formats eisten weken,
  // vensters en oorzaken die er niet waren: "100% conform" was dan 100% ingevuld zonder bron. Nu telt
  // AC-18 de stappen ZONDER tijdsclaim zonder bron (step-validator.ts, GOOGLE_TIJDSCLAIMS_ZONDER_BRON).
  // Rapporterend: de eindlaag haalt de weekclaims weg en K10 keurt wat overblijft.
  const officialValidations = stepValidations.filter((validation) => validation.stepNumber >= 1 && validation.stepNumber <= 13);
  const stappenZonderTijdsclaim = officialValidations.filter((validation) => !validation.warnings.some((warning) => warning.startsWith(TIJDSCLAIM_WAARSCHUWING))).length;
  const tijdsclaimPct = officialValidations.length > 0 ? Math.round((stappenZonderTijdsclaim / officialValidations.length) * 100) : 100;
  criteria.push({
    id: "AC-18",
    label: "Aandeel stappen zonder tijdsclaim zonder bron (rapporterend)",
    passed: true,
    detail: `${tijdsclaimPct}% van de stappen zonder week, venster of trend die niet in de data staat (${stappenZonderTijdsclaim}/${officialValidations.length}).`,
  });

  // De eindlaag toetste zijn eigen getallen al, maar zette een vondst alleen als rode vlag in de
  // tekst; quality_gate_monthly_v2 slaagde ernaast (demo-greentech, monthly 5 en 6 december). Het
  // herstel zit in de opbouw (herstelFinaleGetallen in monthly-structured.ts haalt de zin met het
  // getal weg); wat daarna nog niet herleidbaar is, blokkeert hier. Alleen als de zelfcontrole is
  // meegegeven: oudere aanroepers en tests geven alleen aanbevelingen en taken.
  const zelfcontrole = finalSop?.qa_self_check;
  if (zelfcontrole) {
    const overgebleven = zelfcontrole.niet_herleidbare_getallen ?? [];
    const hersteld = zelfcontrole.herstelde_getallen ?? [];
    criteria.push({
      id: "AC-20",
      label: "Finale laag zonder niet-herleidbaar getal",
      passed: overgebleven.length === 0,
      detail: overgebleven.length > 0
        ? `${overgebleven.length} niet-herleidbare passage(s) in de finale laag na herstel: ${overgebleven.slice(0, 3).join(" | ")}`
        : hersteld.length > 0
          ? `${hersteld.length} passage(s) met een niet-herleidbaar getal uit de finale laag gehaald: ${hersteld.slice(0, 3).join(" | ")}`
          : "Elk getal in de finale laag is herleidbaar.",
    });
  }

  if (opts.rapportFouten) {
    criteria.push({
      id: "AC-21",
      label: "Eindtekst zonder sjabloon, herhaling, zelfscore of onterechte claims",
      passed: opts.rapportFouten.length === 0,
      detail: [
        opts.rapportFouten.length === 0 ? "De eindtekst doorstaat de keuring." : opts.rapportFouten.slice(0, 6).join(" | "),
        ...(opts.rapportHersteld ?? []).slice(0, 3).map((h) => `Hersteld: ${h}`),
      ].join(" | "),
    });
  }

  if (opts.nietBeschikbaar) {
    criteria.push({
      id: "AC-22",
      label: "Geen \"niet beschikbaar\" voor data die er staat",
      passed: opts.nietBeschikbaar.length === 0,
      detail: opts.nietBeschikbaar.length === 0
        ? "Geen zin die data niet beschikbaar noemt terwijl een andere bron rijen heeft."
        : opts.nietBeschikbaar.slice(0, 4).join(" | "),
    });
  }

  const passed = criteria.every((criterion) => criterion.passed);
  return { passed, criteria };
}

export interface MonthlyQualityGateReport {
  passed: boolean;
  state: "passed" | "blocked_invalid_steps" | "blocked_acceptance";
  invalid_steps: number[];
  blocking_reasons: string[];
}

export function buildMonthlyQualityGate(opts: {
  stepValidations: StepValidationResult[];
  acceptance: AcceptanceReport;
}): MonthlyQualityGateReport {
  const officialStepValidations = opts.stepValidations.filter((validation) => validation.stepNumber >= 1 && validation.stepNumber <= 13);
  const invalidSteps = Array.from(new Set(
    officialStepValidations
      .filter((validation) => !validation.valid)
      .map((validation) => validation.stepNumber)
  )).sort((a, b) => a - b);

  if (invalidSteps.length > 0) {
    return {
      passed: false,
      state: "blocked_invalid_steps",
      invalid_steps: invalidSteps,
      blocking_reasons: invalidSteps.map((stepNumber) => `Step ${stepNumber} is invalid en mag niet door naar structured save/export.`),
    };
  }

  if (!opts.acceptance.passed) {
    const failedCriteria = opts.acceptance.criteria
      .filter((criterion) => !criterion.passed)
      .map((criterion) => `${criterion.id}: ${criterion.label} (${criterion.detail})`);
    return {
      passed: false,
      state: "blocked_acceptance",
      invalid_steps: [],
      blocking_reasons: failedCriteria.length > 0
        ? failedCriteria
        : ["Acceptance faalde zonder expliciete criteria-detail."],
    };
  }

  return {
    passed: true,
    state: "passed",
    invalid_steps: [],
    blocking_reasons: [],
  };
}
