// De wachtrijmodus van een analyse: hoe een modelaanroep zich gedraagt als de analyse uit de wachtrij komt
// (lib/scheduler/wachtrij-werker.ts, `wachtrij: true` met het CRON_SECRET). Per verzoek geïsoleerd met
// AsyncLocalStorage, naar het voorbeeld van lib/terugtest/context.ts.
//
// WAAROM. loopKeten (lib/analysis/llm-router.ts) viel bij elke fout behalve een configuratiefout over op de terugval,
// ook bij een 429: onder last veranderde het model dus stil, en callOpenRouter herhaalde maar 2 keer zonder Retry-After
// te lezen. Met 8 analyses tegelijk is een 429 geen uitzondering meer maar een signaal dat we te hard gaan. Besluit
// eigenaar (18 december 2026, "zonder dat ... de kwaliteit afneemt"): bij overbelasting terugschakelen (minder tegelijk,
// wachten, opnieuw met HETZELFDE model), nooit een kleiner model of minder stappen.
//
// ALLEEN BINNEN DE MODUS:
//   - callOpenRouter herhaalt hetzelfde model bij 429, 5xx (behalve een privacyweigering) en de 402 van het
//     in-flight-budget, met Retry-After (begrensd op MAX_RETRY_AFTER_MS) of anders 5, 15 en 30 s, binnen een wachtbudget
//     per run van WACHTBUDGET_RUN_MS. Is dat op, dan een OverbelastFout ("OpenRouter 429: ...", code rate_limit): de
//     route antwoordt met code rate_limit en de werker zet de rij terug, en de rem halveert.
//   - loopKeten gaat bij zo'n fout NIET naar de terugval, maar gooit hem door; ook niet na een time-out of netwerkfout
//     (WACHTRIJ_GEEN_TERUGVAL in lib/analysis/llm-router.ts, review 19 december 2026). De route antwoordt dan 504 of
//     500, en de wachtrij telt dat als een mislukte poging (een herkansing, dan de volgende nacht).
//   - De terugval blijft voor een privacyweigering, een 404 en een leeg of afgekapt antwoord (bestaand gedrag); elke
//     overstap telt in `terugvallen` en gaat mee in de meting van de run (scripts/check-analyse-belasting.mjs).
// BUITEN DE MODUS (de knoppen, de proefbank, de terugtest) verandert er niets.

import { AsyncLocalStorage } from "node:async_hooks";
import { isGeenPrivacyAanbieder } from "./llm-privacy";

export const WACHT_SCHEMA_MS: readonly number[] = [5_000, 15_000, 30_000];
export const MAX_RETRY_AFTER_MS = 30_000;
export const WACHTBUDGET_RUN_MS = 120_000;

export interface WachtrijModus {
  /** Hoeveel er deze run al gewacht is op overbelasting. */
  gewachtMs: number;
  wachtbudgetMs: number;
  /** Overstappen naar de terugval (privacy, 404, leeg of afgekapt). */
  terugvallen: number;
  /** Aanroepen die op overbelasting wachtten. */
  overbelast: number;
  /** Alle modelaanroepen (HTTP-pogingen niet meegeteld) en herstelrondes (label met repair). */
  aanroepen: number;
  herstelrondes: number;
  /** Te vervangen in een test (de nepklok); standaard setTimeout. */
  slaap?: (ms: number) => Promise<void>;
}

const opslag = new AsyncLocalStorage<WachtrijModus>();

export function nieuweWachtrijModus(o: Partial<Pick<WachtrijModus, "wachtbudgetMs" | "slaap">> = {}): WachtrijModus {
  return { gewachtMs: 0, wachtbudgetMs: o.wachtbudgetMs ?? WACHTBUDGET_RUN_MS, terugvallen: 0, overbelast: 0, aanroepen: 0, herstelrondes: 0, slaap: o.slaap };
}

export function metWachtrijModus<T>(modus: WachtrijModus, f: () => Promise<T>): Promise<T> {
  return opslag.run(modus, f);
}

export function actieveWachtrijModus(): WachtrijModus | undefined {
  return opslag.getStore();
}

/** Een 402 die tijdelijk is: het in-flight-budget van OpenRouter is vol (zie het classificatierecept). */
function isInFlight(tekst: string): boolean {
  try {
    const j = JSON.parse(tekst) as { error?: { metadata?: { limit_source?: unknown } } };
    return j?.error?.metadata?.limit_source === "openrouter_in_flight_budget";
  } catch {
    return /openrouter_in_flight_budget/.test(tekst);
  }
}

/** Is dit antwoord overbelasting (opnieuw met hetzelfde model) en niet iets anders? */
export function isOverbelastStatus(status: number, tekst: string): boolean {
  if (isGeenPrivacyAanbieder(`OpenRouter ${status}: ${tekst}`)) return false;
  if (status === 429) return true;
  if (status === 402) return isInFlight(tekst);
  return status >= 500 && status <= 599;
}

function leesRetryAfter(waarde: string | null | undefined, nuMs: number): number | null {
  if (!waarde) return null;
  const s = Number(waarde);
  if (Number.isFinite(s) && s >= 0) return s * 1000;
  const t = Date.parse(waarde);
  return Number.isFinite(t) ? Math.max(0, t - nuMs) : null;
}

/**
 * Hoelang wachten vóór de volgende poging op hetzelfde model, of null (dan een OverbelastFout). `poging` telt de
 * overbelaste pogingen van DEZE aanroep (0, 1, 2): hoogstens drie keer wachten per aanroep, en samen binnen het
 * wachtbudget van de run. Telt het wachten bij.
 */
export function volgendeWacht(modus: WachtrijModus, retryAfter: string | null | undefined, poging: number, nuMs: number = Date.now()): number | null {
  if (poging >= WACHT_SCHEMA_MS.length) return null;
  const gevraagd = leesRetryAfter(retryAfter, nuMs);
  const wacht = gevraagd !== null ? Math.min(gevraagd, MAX_RETRY_AFTER_MS) : WACHT_SCHEMA_MS[poging];
  if (modus.gewachtMs + wacht > modus.wachtbudgetMs) return null;
  modus.gewachtMs += wacht;
  if (poging === 0) modus.overbelast += 1;
  return wacht;
}

/** Overbelasting die niet wegging binnen het wachtbudget. Leest als "OpenRouter 429", dus code rate_limit in de routes. */
export class OverbelastFout extends Error {
  readonly code = "rate_limit";
  constructor(status: number, detail: string, gewachtMs: number) {
    super(`OpenRouter 429: overbelast (status ${status}) na ${Math.round(gewachtMs / 1000)} s wachten op hetzelfde model; de wachtrij probeert het later opnieuw. ${detail.slice(0, 200)}`);
    this.name = "OverbelastFout";
  }
}

export function isOverbelastFout(e: unknown): e is OverbelastFout {
  return e instanceof OverbelastFout || (e instanceof Error && e.name === "OverbelastFout");
}

/** De meting van een run in de modus, voor het antwoord van de route (lib/analysis/wachtrij-route.ts). */
export function metingVan(modus: WachtrijModus): Record<string, number> {
  return {
    terugvallen: modus.terugvallen,
    overbelast_gewacht_ms: modus.gewachtMs,
    overbelaste_aanroepen: modus.overbelast,
    aanroepen: modus.aanroepen,
    herstelrondes: modus.herstelrondes,
  };
}
