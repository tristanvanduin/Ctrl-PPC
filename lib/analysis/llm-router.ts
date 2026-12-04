/**
 * O4: LLM model-routing en fallback (kern, op de bestaande OpenRouter-provider).
 *
 * De call-plek zegt alleen WAT hij nodig heeft via het label; de router kiest het model
 * en een fallback-keten. Productiegedrag is hier ongewijzigd: elke echte stap blijft op het
 * sterke model, met een fallback erachter. Kosten besparen doe je door specifieke stappen in
 * STEP_TIER op "light" te zetten NA verificatie op Minismus.
 *
 * De tweede provider (Copilot of Azure) en de deployment-beschikbaarheid zitten niet in deze
 * kern; die zijn gated op het platform-antwoord (zie O4_llm_model_routing.md).
 *
 * ── SINDS 15 AUGUSTUS: ECHT OPENROUTER, NIET MEER DE DIRECTE GEMINI-ENDPOINT ──────────────
 *
 * `LLM_BASE_URL` (openrouter-client.ts) wijst nu naar https://openrouter.ai/api/v1. Model-ID's
 * dragen daarom het OpenRouter-voorvoegsel (google/, x-ai/, anthropic/, openai/) en zijn
 * geverifieerd tegen de echte catalogus (GET /api/v1/models), niet aangenomen -- zie
 * docs/ARCHITECTURE-MODEL-ROUTING.md voor de volledige onderbouwing en prijzen.
 */

import {
  callOpenRouter,
  type OpenRouterRequest,
  type OpenRouterResponse,
} from "./openrouter-client";
import { classifyLLMError, type LLMErrorClassification } from "./llm-error";
import { logger } from "@/lib/logger";

// Model-catalogus voor de bestaande heavy/medium/light-keten. Zelfde rolverdeling en zelfde
// prijsniveau als vóór de overstap naar OpenRouter (zie lib/analysis/o2-targets-cost.ts,
// MODEL_PRICES) -- dit is een endpoint-wissel, geen modelwissel voor de bestaande aanroepers.
// De fallback is bewust OOK een Gemini-model, zodat een fout nooit terugvalt op een betaald
// account bij een andere provider.
export const MODEL_CATALOG = {
  strong: "google/gemini-3.7-flash",
  cheap: "google/gemini-2.5-flash-lite",
  crossFallback: "google/gemini-2.5-flash",
} as const;

export type Tier = "heavy" | "medium" | "light";

// Tier naar modelketen: primair eerst, daarna fallback. De cross-model fallback staat achteraan,
// zodat bij een falen van het primaire model een ander model het overneemt.
const TIER_CHAIN: Record<Tier, string[]> = {
  heavy: [MODEL_CATALOG.strong, MODEL_CATALOG.crossFallback],
  medium: [MODEL_CATALOG.strong, MODEL_CATALOG.crossFallback],
  light: [MODEL_CATALOG.cheap, MODEL_CATALOG.strong],
};

const DEFAULT_TIER: Tier = "heavy";

// Per cadans EN stapnummer een tier, sleutel "<sopType>-step-<n>" (dezelfde vorm als de
// stepLabel die runStep() in helpers.ts opbouwt). Eerder was dit Record<number, Tier> -- puur op
// stapnummer, zonder de cadans erbij. Weekly's stap 2 ("Findings Extractie") en biweekly's stap 6
// ("Aanbevelingen & Taken") botsen dan met monthly's ÉCHT andere stap 2 en 6 ("Findings
// Extractie" resp. "Product Performance"): een override voor de een zette 'm ook voor de ander,
// zonder dat er iets in de code op wees. Leeg betekent: alles heavy, dus geen gedragswijziging.
// Zet hier specifieke stappen op "light" of "medium" om kosten te besparen, pas na verificatie.
const STEP_TIER: Record<string, Tier> = {
  // voorbeeld: "weekly-step-2": "light",
};

/** Leidt de tier af uit het call-label (bv. "monthly-step-3-findings" of "monthly-full"). */
export function resolveTier(
  label: string,
  stepTier: Record<string, Tier> = STEP_TIER
): Tier {
  const m = /^(.+)-step-(\d+)-/.exec(label);
  if (m) return stepTier[`${m[1]}-step-${m[2]}`] ?? DEFAULT_TIER;
  return DEFAULT_TIER;
}

/** Resolvet de tier plus de modelketen voor een label. */
export function resolveChain(
  label: string,
  stepTier?: Record<string, Tier>
): { tier: Tier; chain: string[] } {
  const tier = resolveTier(label, stepTier);
  return { tier, chain: TIER_CHAIN[tier] };
}

export type RoutedRequest = Omit<OpenRouterRequest, "model">;

/**
 * Loopt een modelketen af. Elke overstap naar het volgende model wordt gelogd: zonder dat merkt
 * niemand dat het primaire model structureel faalt (bv. omdat het onder het privacybeleid geen
 * aanbieder meer heeft) en betaalt elke aanroep stil een mislukte poging plus het reservemodel.
 *
 * Faalt de hele keten, dan bepaalt de BELANGRIJKSTE fout die geen privacyweigering is het type en
 * het begin van de melding (hoofdfout hieronder): een leeg tegoed of een tijdelijke rate limit
 * moet vooraan staan en zijn eigen retrybaarheid houden, ook als een ander model in de keten op
 * privacy geweigerd werd. Dat laatste is het normale geval: onder "ZDR only" vallen modellen van
 * Google zonder strikt ZDR-endpoint af (docs/subverwerkers.md). De privacyweigeringen staan dan
 * achter de hoofdfout. Alleen als ELK model op privacy geweigerd is, geldt geen_privacy_aanbieder.
 */
async function loopKeten(
  modellen: string[],
  label: string,
  probeer: (model: string) => Promise<OpenRouterResponse>,
  leeg: string
): Promise<OpenRouterResponse> {
  const mislukt: { model: string; fout: Error; soort: LLMErrorClassification }[] = [];
  for (const [i, model] of modellen.entries()) {
    try {
      return await probeer(model);
    } catch (e) {
      const fout = e instanceof Error ? e : new Error(String(e));
      mislukt.push({ model, fout, soort: classifyLLMError(fout) });
      const volgende = modellen[i + 1];
      if (volgende) logger.warn(`[llm-router] ${label}: ${model} faalde, over op ${volgende}. ${fout.message.slice(0, 300)}`);
    }
  }
  if (mislukt.length === 0) throw new Error(leeg);
  const privacy = mislukt.filter((m) => m.soort.type === "geen_privacy_aanbieder");
  if (privacy.length === 0) throw mislukt.at(-1)!.fout;

  const overig = mislukt.filter((m) => m.soort.type !== "geen_privacy_aanbieder");
  const hoofd = hoofdfout(overig);
  const privacyDeel = privacy.map((m) => `${m.model}: ${m.fout.message.slice(0, 400)}`).join(" | ");
  const samen = hoofd
    ? new Error(
        `${hoofd.fout.message} (model ${hoofd.model}). ` +
        `Daarnaast geweigerd op het privacybeleid: ${privacyDeel}` +
        (overig.length > 1 ? ` | Overige fouten: ${overig.filter((m) => m !== hoofd).map((m) => `${m.model}: ${m.fout.message.slice(0, 200)}`).join(" | ")}` : "")
      )
    : new Error(`Geen model in de keten voor ${label} kon de aanroep uitvoeren onder het privacybeleid. ${privacyDeel}`);
  (samen as Error & { llmError?: LLMErrorClassification }).llmError = (hoofd ?? privacy[0]).soort;
  throw samen;
}

// Fouten waar de eigenaar iets voor moet doen gaan voor; daarna de laatste (die van het
// reservemodel), zoals de keten vóór het privacybeleid ook de laatste fout doorgaf.
const EIGENAARSFOUT: LLMErrorClassification["type"][] = ["credits", "auth", "permission"];
function hoofdfout<T extends { soort: LLMErrorClassification }>(fouten: T[]): T | undefined {
  for (const type of EIGENAARSFOUT) {
    const f = fouten.find((m) => m.soort.type === type);
    if (f) return f;
  }
  return fouten.at(-1);
}

/**
 * Voert een LLM-call uit volgens de routing: probeert de modellen in de keten op volgorde en
 * valt bij een fout naar het volgende. Geeft het eerste succes terug; de response meldt welk
 * model bediende. De caller is injecteerbaar voor tests.
 */
export async function callRouted(
  opts: RoutedRequest,
  callFn: (req: OpenRouterRequest) => Promise<OpenRouterResponse> = callOpenRouter
): Promise<OpenRouterResponse> {
  const label = opts.label ?? "unknown";
  const { chain } = resolveChain(label);
  return loopKeten(
    chain,
    label,
    (model) => callFn({ ...opts, model, temperature: opts.temperature ?? 0 }),
    "callRouted: geen model in de keten"
  );
}

// ── Layers: routeren op WAT VOOR SOORT WERK het is, niet op stapnummer ──────────────────────
//
// Additief naast het bestaande Tier-systeem hierboven, geen vervanging. De vijftien bestaande
// aanroepers van callRouted() blijven ongewijzigd op MODEL_CATALOG/TIER_CHAIN draaien -- een
// stilzwijgende overstap van al die productieroutes naar andere modellen (met andere kosten,
// latency en gedrag) hoort niet in dezelfde wijziging als "het endpoint klopt weer" te zitten.
//
// callLayer() is voor NIEUWE code (te beginnen bij de Fase 3-actiequeue) die per taaksoort een
// model kiest in plaats van per analysestap: Layer 1 (data/validatie) is geen LLM-aanroep en
// heeft dus geen entry -- dat blijft SQL/TypeScript, zie de vertrouwensdoctrine-regel "de LLM
// rekent niet" (EXECUTION_PLAN.md 1.6, ook hier van toepassing).
//
// Modelkeuze en prijzen: zie docs/ARCHITECTURE-MODEL-ROUTING.md.
export type Layer = "triage" | "reasoning" | "narrative" | "strategic";

export const LAYER_MODEL: Record<Layer, { primary: string; fallback: string; reasoningMaxTokens?: number }> = {
  // Snel, goedkoop filteren en categoriseren. Fallback is het duurdere model, niet andersom:
  // bij een fout op de goedkope route moet de sterkere Gemini het overnemen, niet nog een keer
  // dezelfde kostenklasse.
  triage: { primary: "google/gemini-2.5-flash-lite", fallback: "google/gemini-3.7-flash" },
  // Meerstaps redeneren en hypothesevorming.
  reasoning: { primary: "x-ai/grok-4.6", fallback: "google/gemini-3.7-flash" },
  // Klantgerichte tekst: claim-discipline en nuance wegen hier zwaarder dan snelheid.
  // reasoningMaxTokens: bevestigd via OpenRouter's docs voor de Claude-familie -- zonder dit kan
  // Claude Sonnet 5 zijn hele maxTokens-budget aan onzichtbare reasoning besteden en content ""
  // teruggeven (masterplan 17.26/17.28: precies dit gebeurde bij de LinkedIn weekly-SOP, 54k
  // tokens verbruikt, nul zichtbare tekst). Elke aanroeper van deze laag MOET dus een maxTokens
  // meegeven die hier ruim boven zit -- zie helpers.ts's runAnalysis() voor de referentiewaarde.
  narrative: { primary: "anthropic/claude-sonnet-5", fallback: "google/gemini-3.7-flash", reasoningMaxTokens: 6000 },
  // Alleen voor de zwaarste, zeldzaamste analyses (bv. God View); vandaag zonder consument --
  // God View heeft structureel te weinig bureaus om te draaien (zie MASTERPLAN.md sectie 12).
  // Zelfde reasoning-risico als narrative (ook Claude); reasoningMaxTokens hier alvast gezet zodat
  // een toekomstige aanroeper het gat niet opnieuw hoeft te ontdekken -- wel zelf een maxTokens
  // ruim boven 8000 meegeven.
  strategic: { primary: "anthropic/claude-opus-5", fallback: "openai/gpt-5.6-sol", reasoningMaxTokens: 8000 },
};

/**
 * Voert een LLM-call uit voor een gegeven laag: probeert het primaire model, valt bij een fout
 * terug op het laagspecifieke fallback-model. Zelfde fallback-vorm als callRouted(), maar
 * gekozen op taaksoort in plaats van op stapnummer.
 */
export async function callLayer(
  layer: Layer,
  opts: RoutedRequest,
  callFn: (req: OpenRouterRequest) => Promise<OpenRouterResponse> = callOpenRouter
): Promise<OpenRouterResponse> {
  const { primary, fallback, reasoningMaxTokens } = LAYER_MODEL[layer];
  return loopKeten(
    [primary, fallback],
    `${layer}/${opts.label ?? "unknown"}`,
    (model) => {
      // reasoningMaxTokens is een Claude-specifiek OpenRouter-veld (bevestigd), alleen zinvol
      // voor het PRIMAIRE model van deze laag -- het fallback-model (altijd Gemini/GPT hier) is
      // niet dezelfde modelfamilie en krijgt dit veld dus niet mee.
      const reasoningBudget = model === primary ? reasoningMaxTokens : undefined;
      return callFn({ ...opts, model, temperature: opts.temperature ?? 0, reasoningMaxTokens: reasoningBudget });
    },
    `callLayer: geen model beschikbaar voor laag ${layer}`
  );
}
