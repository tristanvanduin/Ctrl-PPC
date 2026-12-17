// ============================================================
// SEC3 (deel): classificatie van LLM-fouten voor graceful degradation
// ------------------------------------------------------------
// Typeert een fout uit de LLM-aanroep, bepaalt of opnieuw proberen zinvol is,
// en levert een Nederlandse gebruikersboodschap. Vervangt de fragiele
// string-matching retry-beslissing in callOpenRouter en geeft een getypeerd
// signaal dat een latere fallback-UI (read-only terugval) kan tonen.
//
// Pure functie, geen side effects.
// ============================================================

import { isGeenPrivacyAanbieder } from "./llm-privacy";

export type LLMErrorType =
  | "auth"
  | "permission"
  /** HTTP 402: het OpenRouter-tegoed is op. Niet retrybaar -- drie pogingen op een lege
   *  portemonnee kosten alleen tijd -- en de melding zegt wat er moet gebeuren. */
  | "credits"
  /** HTTP 503 of 404 omdat geen aanbieder van het model aan het privacybeleid voldoet (llm-privacy.ts).
   *  Niet retrybaar: hetzelfde model geeft bij een tweede poging dezelfde weigering. */
  | "geen_privacy_aanbieder"
  | "rate_limit"
  | "provider"
  | "network"
  | "timeout"
  | "bad_request"
  | "unknown";

export interface LLMErrorClassification {
  type: LLMErrorType;
  retryable: boolean;
  userMessage: string;
}

const MESSAGES: Record<LLMErrorType, string> = {
  auth: "Authenticatie bij de AI-provider mislukt. De analyse kan nu niet draaien.",
  permission: "Geen toegang bij de AI-provider voor deze aanvraag.",
  credits: "Het OpenRouter-tegoed is op: vul het tegoed aan op openrouter.ai en start de analyse opnieuw.",
  geen_privacy_aanbieder: "Dit AI-model heeft geen aanbieder die prompts niet bewaart en er niet op traint; de aanroep is niet uitgevoerd.",
  rate_limit: "De AI-provider is tijdelijk overbelast. Opnieuw proberen.",
  provider: "De AI-provider gaf een serverfout. Opnieuw proberen.",
  network: "Geen verbinding met de AI-provider. Opnieuw proberen.",
  timeout: "De analyse duurde te lang en is afgebroken. Opnieuw proberen.",
  bad_request: "De aanvraag werd door de AI-provider geweigerd.",
  unknown: "Er ging iets mis bij de AI-analyse.",
};

/**
 * Woorden waaraan een weigering op het budget te herkennen is (een guardrail, het maandbudget, het tegoed of de
 * limiet van een sleutel). Eén lijst, ook voor lib/google-db/rustige-fout.ts (herkenFout gebruikt
 * classifyLLMError). Niet "insufficient" los: "insufficient permissions for this model" is een rechtenkwestie.
 */
export const BUDGET_WOORDEN = /budget|guardrail|credits?\b|tegoed|limit exceeded|spend(?:ing)? limit|key limit|insufficient (?:credits|funds|balance)/i;

function build(type: LLMErrorType, retryable: boolean): LLMErrorClassification {
  return { type, retryable, userMessage: MESSAGES[type] };
}

/**
 * Classificeert een LLM-fout op type, retrybaarheid en gebruikersboodschap.
 * Niet-retrybaar: auth, permission, bad_request. De rest is retrybaar.
 */
export function classifyLLMError(error: unknown): LLMErrorClassification {
  const err = error instanceof Error ? error : new Error(String(error));
  const name = err.name || "";
  const msg = err.message || "";

  // Timeout: de fetch wordt via AbortController afgebroken bij de timeout.
  if (name === "AbortError" || /\baborted?\b|time?d? ?out/i.test(msg)) {
    return build("timeout", true);
  }

  // Voor de algemene 4xx- en 5xx-regels hieronder: een 503 of 404 omdat geen aanbieder aan het
  // privacybeleid voldoet, krijgt een eigen type zodat de melding zegt wat er aan de hand is, en
  // is niet retrybaar (als 503 zou hij zes keer in twaalf seconden herhaald worden en daarna als
  // "serverfout, opnieuw proberen" lezen).
  if (isGeenPrivacyAanbieder(msg)) return build("geen_privacy_aanbieder", false);

  // HTTP-status uit de boodschap "OpenRouter <status>: ...".
  const statusMatch = msg.match(/OpenRouter\s+(\d{3})/);
  if (statusMatch) {
    const status = Number(statusMatch[1]);
    if (status === 401) return build("auth", false);
    if (status === 402) return build("credits", false);
    // Een 403 op het budget (een guardrail of het maandbudget van het platform, 17 december 2026) is een leeg
    // budget, geen rechtenkwestie: niet retrybaar, en herkend als zodanig (lib/google-db/rustige-fout.ts, herkenFout).
    if (status === 403 && BUDGET_WOORDEN.test(msg)) return build("credits", false);
    if (status === 403) return build("permission", false);
    if (status === 429) return build("rate_limit", true);
    if (status === 400 || status === 422) return build("bad_request", false);
    if (status >= 500 && status <= 599) return build("provider", true);
    if (status >= 400 && status <= 499) return build("bad_request", false);
  }

  // Netwerkfouten (fetch faalt voordat er een status is).
  if (
    name === "TypeError" ||
    /fetch failed|network|ENOTFOUND|ECONNREFUSED|ECONNRESET|EAI_AGAIN|socket hang up/i.test(msg)
  ) {
    return build("network", true);
  }

  // Onbekend: behoud het bestaande gedrag (retrybaar), maar getypeerd.
  return build("unknown", true);
}
