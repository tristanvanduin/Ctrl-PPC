// X3 judge-contract: het pure contract voor de rubric-judge (spec sectie 4). De judge zelf
// is een LLM-call op temperatuur 0 (build-kant, twee passes); dit contract legt vast wat die
// call MOET leveren en hoe de passes gemiddeld en op stabiliteit getoetst worden. De no-go
// uit de spec is hard in het schema gebakken: een score zonder citaat uit de output is
// ongeldig. IO-vrij en los getest.

import { z } from "zod";

// De vier kwaliteitsdimensies die de tool al hanteert (spec plus het bestaande
// beoordelingskader): SOP-dekking, inzicht (waarom), actionability, leesbaarheid.
export const JUDGE_DIMENSIONS = ["sop_dekking", "inzicht_waarom", "actionability", "leesbaarheid"] as const;
export type JudgeDimension = (typeof JUDGE_DIMENSIONS)[number];

export const JUDGE_PROMPT_VERSION = "x3-judge-v1";

const DimensionScoreSchema = z.object({
  score: z.number().min(0).max(10),
  citations: z.array(z.string().min(1)).min(1), // de no-go: geen score zonder citaat
  motivation: z.string().min(1),
});

export const JudgePassSchema = z.object({
  sop_dekking: DimensionScoreSchema,
  inzicht_waarom: DimensionScoreSchema,
  actionability: DimensionScoreSchema,
  leesbaarheid: DimensionScoreSchema,
});

export type JudgePass = z.infer<typeof JudgePassSchema>;

// De judge-prompt: vast, versievast, temperatuur 0 aan de call-kant. De judge beoordeelt de
// deliverable tegen het benchmark-rapport en MOET per dimensie citeren uit de deliverable.
export function buildJudgePrompt(input: { deliverable: string; benchmark: string }): { system: string; user: string; version: string } {
  const system = `Je bent een strenge, onafhankelijke beoordelaar van Google Ads analyse-rapporten. Je beoordeelt een deliverable tegen een benchmark op vier dimensies, elk 0 tot 10: sop_dekking (dekt het rapport de voorgeschreven analyses), inzicht_waarom (verklaart het WAAROM iets gebeurt, niet alleen WAT), actionability (zijn de aanbevelingen concreet en uitvoerbaar), leesbaarheid (is het helder en zonder ruis). REGELS: antwoord UITSLUITEND met JSON conform het schema; elke score MOET minimaal een letterlijk citaat uit de deliverable bevatten als onderbouwing; geen citaat betekent dat je oordeel ongeldig is; wees kritisch, een 8 of hoger is uitzonderlijk.`;
  const user = `BENCHMARK-RAPPORT (referentiekwaliteit):\n${input.benchmark}\n\nTE BEOORDELEN DELIVERABLE:\n${input.deliverable}\n\nGeef je beoordeling als JSON met per dimensie { "score": number, "citations": [".."], "motivation": ".." }.`;
  return { system, user, version: JUDGE_PROMPT_VERSION };
}

// ── Twee passes middelen: het gemiddelde per dimensie, citaten samengevoegd (uniek). ──
export interface MergedJudgeResult {
  scores: Record<JudgeDimension, number>; // gemiddelde, op 1 decimaal
  citations: Record<JudgeDimension, string[]>;
  passCount: number;
}

export function mergeJudgePasses(passA: JudgePass, passB: JudgePass): MergedJudgeResult {
  const scores = {} as Record<JudgeDimension, number>;
  const citations = {} as Record<JudgeDimension, string[]>;
  for (const dim of JUDGE_DIMENSIONS) {
    scores[dim] = Math.round(((passA[dim].score + passB[dim].score) / 2) * 10) / 10;
    citations[dim] = [...new Set([...passA[dim].citations, ...passB[dim].citations])];
  }
  return { scores, citations, passCount: 2 };
}

// ── Stabiliteit (spec-test 3): twee passes op dezelfde output horen gemiddeld minder dan
// een punt per dimensie te verschillen; zo niet, dan is de judge-prompt niet scherp genoeg
// en mag het resultaat niet als besluitbasis dienen. ──
export interface JudgeStability {
  perDimensionDelta: Record<JudgeDimension, number>;
  meanDelta: number;
  stable: boolean;
}

export const JUDGE_STABILITY_THRESHOLD = 1.0;

export function judgeStability(passA: JudgePass, passB: JudgePass): JudgeStability {
  const perDimensionDelta = {} as Record<JudgeDimension, number>;
  let total = 0;
  for (const dim of JUDGE_DIMENSIONS) {
    const delta = Math.round(Math.abs(passA[dim].score - passB[dim].score) * 10) / 10;
    perDimensionDelta[dim] = delta;
    total += delta;
  }
  const meanDelta = Math.round((total / JUDGE_DIMENSIONS.length) * 100) / 100;
  return { perDimensionDelta, meanDelta, stable: meanDelta < JUDGE_STABILITY_THRESHOLD };
}

// ── Paarsgewijs: kandidaat tegen huidig, voor de proefbank ─────────────────
//
// De rubric hierboven scoort één tekst tegen een benchmark. De proefbank wil weten of een kandidaat
// minstens zo goed is als wat er nu draait, op dezelfde invoer. Daarvoor is een directe vergelijking
// betrouwbaarder dan twee losse cijfers: dezelfde beoordelaar, dezelfde opdracht, beide teksten naast
// elkaar. Een beoordelaar trekt vaak de eerste of de tweede positie voor; daarom twee passes met de
// posities verwisseld, en alleen een oordeel dat in beide passes hetzelfde is telt. Wisselt het met
// de positie mee, dan is het "gelijk" (en staat het als inconsistent in de uitslag).

export const PAARSGEWIJS_PROMPT_VERSION = "proefbank-paarsgewijs-v1";

const KeuzeSchema = z.enum(["1", "2", "gelijk"]);

const PaarDimensieSchema = z.object({
  beter: KeuzeSchema,
  citaat: z.string().min(1), // ook hier: geen oordeel zonder citaat
  motivatie: z.string().min(1),
});

export const PaarPassSchema = z.object({
  sop_dekking: PaarDimensieSchema,
  inzicht_waarom: PaarDimensieSchema,
  actionability: PaarDimensieSchema,
  leesbaarheid: PaarDimensieSchema,
  totaal: KeuzeSchema,
});
export type PaarPass = z.infer<typeof PaarPassSchema>;

export function buildPaarsgewijsPrompt(input: { opdracht: string; tekst1: string; tekst2: string }): { system: string; user: string; version: string } {
  const system = `Je bent een strenge, onafhankelijke beoordelaar van PPC-analyses voor een Nederlands bureau. Je krijgt de opdracht die een analist kreeg en twee antwoorden daarop, Tekst 1 en Tekst 2. Vergelijk ze op vier dimensies: sop_dekking (doet het wat de opdracht vraagt), inzicht_waarom (verklaart het WAAROM, met de cijfers uit de opdracht), actionability (concrete, uitvoerbare acties), leesbaarheid (helder Nederlands, geen ruis). Per dimensie kies je "1", "2" of "gelijk", met een letterlijk citaat uit de tekst die je kiest (bij gelijk uit een van beide) en een korte motivatie. Geef daarna een totaaloordeel. REGELS: antwoord UITSLUITEND met JSON conform het schema; de volgorde van de teksten zegt niets over hun kwaliteit; een getal dat niet in de opdracht staat is een fout, geen inzicht; kies "gelijk" als het verschil niet uitmaakt voor wie de analyse moet gebruiken.`;
  const user = `OPDRACHT AAN DE ANALIST:\n${input.opdracht}\n\nTEKST 1:\n${input.tekst1}\n\nTEKST 2:\n${input.tekst2}\n\nGeef je oordeel als JSON: per dimensie { "beter": "1" | "2" | "gelijk", "citaat": "..", "motivatie": ".." } en "totaal": "1" | "2" | "gelijk".`;
  return { system, user, version: PAARSGEWIJS_PROMPT_VERSION };
}

export type PaarUitslag = "kandidaat_beter" | "gelijk" | "huidig_beter";

export interface PaarOordeel {
  totaal: PaarUitslag;
  perDimensie: Record<JudgeDimension, PaarUitslag>;
  /** Gaven beide passes (posities verwisseld) hetzelfde totaaloordeel? */
  consistent: boolean;
  version: string;
}

/**
 * Pass 1 had de huidige tekst op positie 1, pass 2 de kandidaat op positie 1. Een oordeel telt
 * alleen als het in beide passes hetzelfde ANTWOORD aanwijst; anders is het gelijk.
 */
export function voegPaarPassesSamen(huidigEerst: PaarPass, kandidaatEerst: PaarPass): PaarOordeel {
  const vertaal = (k: z.infer<typeof KeuzeSchema>, huidigOp: "1" | "2"): PaarUitslag =>
    k === "gelijk" ? "gelijk" : k === huidigOp ? "huidig_beter" : "kandidaat_beter";
  const samen = (a: PaarUitslag, b: PaarUitslag): PaarUitslag => (a === b ? a : "gelijk");
  const perDimensie = {} as Record<JudgeDimension, PaarUitslag>;
  for (const dim of JUDGE_DIMENSIONS) {
    perDimensie[dim] = samen(vertaal(huidigEerst[dim].beter, "1"), vertaal(kandidaatEerst[dim].beter, "2"));
  }
  const t1 = vertaal(huidigEerst.totaal, "1");
  const t2 = vertaal(kandidaatEerst.totaal, "2");
  return { totaal: samen(t1, t2), perDimensie, consistent: t1 === t2, version: PAARSGEWIJS_PROMPT_VERSION };
}
