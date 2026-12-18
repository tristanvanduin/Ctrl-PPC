// De stand van de OpenRouter-sleutel: limiet, verbruik en wat er over is, voor het beheerscherm.
//
// Waarom (proefbank, 5 december 2026): de sleutel had een vaste limiet van $10 in totaal, zonder
// reset. Toen die op was, gaf elke aanroep een 403 ("Key limit exceeded") en stond de proef stil
// zonder dat iemand het zag. In productie betekent dat: elke analyse faalt. Het beheer toont nu
// hoeveel er over is, en waarschuwt vóór het op is.
//
// Bron: GET {LLM_BASE_URL}/key (openrouter-client.ts, haalSleutelStand), zonder body en zonder
// klantdata. Een workspace-guardrail (bijv. "$30 per maand") staat NIET in dit antwoord; alleen de
// limiet van de sleutel zelf. Dat zegt de melding erbij.

export interface SleutelAntwoord {
  /** Limiet in dollar; null = geen limiet op de sleutel. */
  limit?: number | null;
  usage?: number | null;
  limit_remaining?: number | null;
  /** null = de limiet reset niet ("total"); anders "daily", "weekly", "monthly". */
  limit_reset?: string | null;
  usage_monthly?: number | null;
  /** Wat er volgens OpenRouter effectief over is (ook een workspace-guardrail). NIET nagekeken tegen een echt
   *  antwoord van GET /key (18 december 2026): de analysewachtrij leest het als het er is (lib/scheduler/wachtrij-budget.ts). */
  effective_budget?: { remaining_usd?: number | null } | null;
}

export type SleutelSignaal = "geen_limiet" | "ruim" | "bijna" | "op";

export interface SleutelStand {
  signaal: SleutelSignaal;
  limietUsd: number | null;
  verbruikUsd: number | null;
  overUsd: number | null;
  verbruikMaandUsd: number | null;
  reset: string | null;
  melding: string;
}

/** Onder dit deel van de limiet over: "bijna". */
export const BIJNA_DREMPEL = 0.2;

const usd = (v: number) => `$${v.toFixed(2)}`;

export function sleutelStand(a: SleutelAntwoord): SleutelStand {
  const limiet = typeof a.limit === "number" && Number.isFinite(a.limit) ? a.limit : null;
  const verbruik = typeof a.usage === "number" && Number.isFinite(a.usage) ? a.usage : null;
  const maand = typeof a.usage_monthly === "number" && Number.isFinite(a.usage_monthly) ? a.usage_monthly : null;
  const reset = typeof a.limit_reset === "string" && a.limit_reset ? a.limit_reset : null;
  const guardrail = "Een workspace-guardrail in OpenRouter staat hier niet in; kijk die apart na.";

  if (limiet === null) {
    return { signaal: "geen_limiet", limietUsd: null, verbruikUsd: verbruik, overUsd: null, verbruikMaandUsd: maand, reset, melding: `Geen limiet op de sleutel. ${guardrail}` };
  }
  // limit_remaining kan ontbreken; dan zelf rekenen. Nooit onder nul.
  const over = Math.max(0, typeof a.limit_remaining === "number" && Number.isFinite(a.limit_remaining)
    ? a.limit_remaining
    : limiet - (verbruik ?? 0));
  const resetTekst = reset ? `reset ${reset}` : "reset niet";
  const basis = { limietUsd: limiet, verbruikUsd: verbruik, overUsd: over, verbruikMaandUsd: maand, reset };

  if (over <= 0) {
    return { ...basis, signaal: "op", melding: `De limiet van de sleutel is op (${usd(limiet)}, ${resetTekst}): elke AI-aanroep faalt nu met een 403. Verhoog de limiet in OpenRouter. ${guardrail}` };
  }
  if (limiet > 0 && over / limiet < BIJNA_DREMPEL) {
    return { ...basis, signaal: "bijna", melding: `Nog ${usd(over)} van ${usd(limiet)} over op de sleutel (${resetTekst}). Is hij op, dan faalt elke AI-aanroep. ${guardrail}` };
  }
  return { ...basis, signaal: "ruim", melding: `${usd(over)} van ${usd(limiet)} over op de sleutel (${resetTekst}). ${guardrail}` };
}
