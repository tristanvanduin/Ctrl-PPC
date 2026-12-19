/**
 * Shared OpenRouter client with retries, timeout, logging, and metadata tracking.
 *
 * Replaces the raw fetch calls in helpers.ts with a robust wrapper.
 */

import { fixMojibake } from "./sanitize";
import { sanitizeLLMPayload } from "../security/sanitize-llm-payload";
import { classifyLLMError, type LLMErrorClassification } from "./llm-error";
import type { SleutelAntwoord } from "./openrouter-sleutel";
import { logger } from "@/lib/logger";
import { actieveWachtrijModus, isOverbelastStatus, volgendeWacht, OverbelastFout, isOverbelastFout } from "./wachtrij-modus";
import { terugtestVoorModelaanroep, terugtestModelKosten } from "@/lib/terugtest/actief";
import { metPrivacybeleid, isOpenRouterBasis, geenPrivacyAanbiederMelding } from "./llm-privacy";
import type { Inspanning, Niveau, Databeleid } from "./model-registratie";
import {
  BESLIS_PAD,
  beslisVerbruik,
  controleerVerzoek,
  leesBeslisAntwoord,
  type BeslisAntwoord,
  type BeslisVerzoekInhoud,
} from "./beslis-api";

// LLM-endpoint. Sinds masterplan Fase 3 (15 augustus) staat LLM_BASE_URL in .env.local op echt
// OpenRouter (https://openrouter.ai/api/v1) -- de terugval hieronder op Google's directe
// OpenAI-compatibele Gemini-endpoint blijft staan als noodgreep voor een omgeving zonder
// OPENROUTER_API_KEY, zelfde chat-completions-formaat dus de client hieronder blijft ongewijzigd.
//
// Per aanroep gelezen in plaats van eenmaal bij het laden: het privacybeleid hangt af van waar
// de aanroep heen gaat (isOpenRouterBasis), en de test moet beide kanten kunnen zetten.
function llmBasis(): string {
  return process.env.LLM_BASE_URL ?? "https://generativelanguage.googleapis.com/v1beta/openai";
}

/**
 * Op Vercel (VERCEL of VERCEL_ENV gezet, zoals lib/auth/afdwingen.ts) gaat een modelaanroep ALLEEN via
 * OpenRouter: het privacybeleid belooft dat elke aanroep zdr en data_collection deny draagt (paragraaf
 * 2.3 en 4 van docs/juridisch/privacy-statement.md), en dat bestaat alleen daar. Een omgeving zonder
 * LLM_BASE_URL faalt dicht in plaats van stil naar de directe terugval te gaan. Lokaal blijft de
 * terugval een noodgreep, met de waarschuwing in de log.
 */
export function directeTerugvalGeweigerd(
  basis: string,
  env: { VERCEL?: string; VERCEL_ENV?: string } = { VERCEL: process.env.VERCEL, VERCEL_ENV: process.env.VERCEL_ENV },
): boolean {
  return !isOpenRouterBasis(basis) && (!!env.VERCEL || !!env.VERCEL_ENV);
}

// De directe Gemini-route kent het `provider`-veld van OpenRouter niet; daar geldt het
// privacybeleid dus niet. Eenmaal per proces hardop, niet bij elke aanroep.
let buitenOpenRouterGemeld = false;
const DEFAULT_MAX_TOKENS = 8192;
const DEFAULT_TIMEOUT_MS = 120_000; // 2 minutes
/** Herhalingen na de eerste poging (afgekapt, leeg, onleesbaar, tijdelijke fout). Elke poging kan afgerekend worden. */
export const MAX_RETRIES = 2;
/** Hoeveel HTTP-pogingen één callOpenRouter hooguit doet: wat een kostenschatting per aanroep moet tellen. */
export const POGINGEN_PER_AANROEP = MAX_RETRIES + 1;
const RETRY_DELAY_MS = 2_000;

// ── Types ──────────────────────────────────────────────────────────────────

export interface OpenRouterRequest {
  apiKey: string;
  systemPrompt: string;
  userMessage: string;
  maxTokens?: number;
  temperature?: number;
  /** Request JSON mode from the model */
  jsonMode?: boolean;
  /**
   * Optioneel: een echt JSON Schema om response_format naar "json_schema" (strict) te tillen
   * i.p.v. het losse "json_object". Alleen actief als jsonMode ook true is -- zonder jsonMode
   * blijft het gedrag exact zoals voorheen. Structurele afdwinging (verplichte velden, vaste
   * enums, array-lengtes zoals "exact 3 findings") in plaats van hopen dat het model de
   * tekstinstructie ("EXACT 3 items") volgt. Elk model in de registratie (model-registratie.ts)
   * heeft onder het databeleid een endpoint met structured_outputs -- zie
   * docs/ARCHITECTURE-MODEL-ROUTING.md. Semantische regels (wiskundige
   * consistentie, evidence-discipline) blijven in de prompttekst staan; die kan een schema niet
   * uitdrukken.
   */
  jsonSchema?: { name: string; schema: Record<string, unknown> };
  /** M3: optionele afbeelding (base64) voor multimodale calls; laat het tekstpad ongemoeid. */
  imageBase64?: string;
  imageMediaType?: string;
  /**
   * Meer afbeeldingen in één aanroep (website-analyse: desktop en mobiel van dezelfde pagina). Naast imageBase64;
   * beide mogen, de enkele afbeelding komt dan eerst. Alleen via callBeeld (llm-router.ts), dat een keten met
   * alleen beeldmodellen eist.
   */
  afbeeldingen?: ReadonlyArray<{ base64: string; mediaType: string }>;
  /** Label for logging (e.g. "step-7-findings") */
  label?: string;
  /**
   * Het model. Alleen de router (llm-router.ts) zet dit, uit de registratie (model-registratie.ts);
   * een aanroeper kiest een niveau, geen model.
   */
  model: string;
  /**
   * Reserveert een apart denkbudget voor redenerende modellen (OpenRouter's `reasoning.max_tokens`,
   * bevestigd voor de Claude-familie). MOET strikt kleiner zijn dan `maxTokens` -- OpenRouter
   * garandeert anders geen ruimte voor het zichtbare antwoord na het denken. Zonder dit veld kan
   * een redenerend model zijn volledige `maxTokens`-budget aan onzichtbare reasoning besteden en
   * content "" teruggeven: precies wat er gebeurde bij de live-test van de LinkedIn weekly-SOP
   * (54k tokens verbruikt, nul zichtbare tekst). De router (callNiveau) zet dit alleen voor modellen
   * met een vast denkbudget in de registratie.
   */
  reasoningMaxTokens?: number;
  /** OpenRouter's `reasoning.effort`. Niet samen met reasoningMaxTokens (OpenRouter weigert dat). */
  reasoningEffort?: Inspanning;
  /** Aanbieders die OpenRouter voor deze aanroep overslaat (`provider.ignore`). Zie model-registratie.ts. */
  negeerAanbieders?: readonly string[];
}

/**
 * Een fout in de configuratie van de aanroep zelf (bv. een denkbudget dat niet onder maxTokens
 * past). Geen modelfout: de router valt hierop NIET terug op het reservemodel, want dan draait
 * stil een ander model dan bedoeld (zo draaiden drie rapportstappen maandenlang op het
 * reservemodel). Hij gooit hem door.
 */
export class LLMConfigFout extends Error {
  constructor(melding: string) {
    super(melding);
    this.name = "LLMConfigFout";
  }
}

export interface OpenRouterResponse {
  output: string;
  model: string;
  tokensUsed: number;
  promptTokens: number;
  completionTokens: number;
  latencyMs: number;
  retries: number;
  /**
   * Het deel van promptTokens dat de provider uit zijn cache haalde. Gemini cachet impliciet
   * op een gedeeld promptbegin en rekent die tokens goedkoper af. Zonder dit getal is niet te
   * zien of dat werkt: de prompt lijkt dan even duur als zonder cache, en een wijziging die het
   * gedeelde begin breekt kost stilzwijgend geld zonder dat er iets kapot gaat.
   * 0 als de provider het niet meldt.
   */
  cachedPromptTokens: number;
  /** Whether the response was valid JSON (if jsonMode requested) */
  parseStatus: "ok" | "recovered" | "failed" | "not_json_mode";
  /**
   * Wat OpenRouter voor deze aanroep afrekende (`usage.cost`, in credits = dollar). De werkelijke
   * kosten, inclusief redeneertokens en het serviceniveau dat de aanbieder rekende. Null als de
   * respons het niet meldt (bv. de directe Gemini-terugval buiten OpenRouter); dan valt
   * llm_usage terug op een schatting uit de prijstabel en zegt dat in kosten_bron.
   */
  kostenUsd: number | null;
  /**
   * Het deel van kostenUsd dat naar mislukte pogingen ging: een afgekapt, leeg of onleesbaar
   * antwoord wordt wel afgerekend en daarna opnieuw geprobeerd, en een mislukt hoofdmodel wordt
   * afgerekend voordat de terugval draait. Die bedragen zitten IN kostenUsd (en de tokens in de
   * tokentellingen); dit veld zegt hoeveel ervan verloren ging. 0 of afwezig: niets verloren.
   */
  verlorenKostenUsd?: number;
  /** De aanbieder die de aanroep bediende, als OpenRouter die meldt. */
  aanbieder: string | null;
  /**
   * Het deel van completionTokens dat denken was (`usage.completion_tokens_details.reasoning_tokens`),
   * opgeteld over de afgerekende pogingen. Null of afwezig als geen poging het meldde. Alleen voor
   * meting (de proefbank); het zit al in completionTokens en in de kosten.
   */
  reasoningTokens?: number | null;
  /** Door de router gezet: het niveau en het databeleid waaronder deze aanroep liep. */
  niveau?: Niveau;
  databeleid?: Databeleid;
}

interface RawApiResponse {
  id: string;
  model: string;
  choices: { message: { content: string }; finish_reason?: string }[];
  usage?: {
    prompt_tokens?: number;
    completion_tokens?: number;
    total_tokens?: number;
    /** OpenAI-compatibel veld; Gemini vult hier zijn impliciete cachetreffers in. */
    prompt_tokens_details?: { cached_tokens?: number };
    /** Het denkdeel van completion_tokens, als de aanbieder het meldt. */
    completion_tokens_details?: { reasoning_tokens?: number | null };
    /** OpenRouter: wat deze aanroep kostte, in credits (dollar). Altijd meegeleverd (usage-accounting). */
    cost?: number | null;
  };
  /** Oudere OpenRouter-responsen noemen de aanbieder hier. */
  provider?: string;
  /** Met de header X-OpenRouter-Metadata: enabled. */
  openrouter_metadata?: { endpoints?: { available?: { provider?: string; selected?: boolean }[] } };
}

/**
 * De aanbieder uit een OpenRouter-respons: het routeringsmetadata-veld (alleen met de header
 * X-OpenRouter-Metadata), anders het oudere top-level `provider`. Null als geen van beide er is.
 */
export function aanbiederUitRespons(data: Pick<RawApiResponse, "provider" | "openrouter_metadata">): string | null {
  const gekozen = data.openrouter_metadata?.endpoints?.available?.find((e) => e.selected)?.provider;
  if (typeof gekozen === "string" && gekozen) return gekozen;
  return typeof data.provider === "string" && data.provider ? data.provider : null;
}

/** `usage.cost` als getal, of null als het ontbreekt of geen eindig, niet-negatief getal is. */
export function kostenUitRespons(data: Pick<RawApiResponse, "usage">): number | null {
  const c = data.usage?.cost;
  return typeof c === "number" && Number.isFinite(c) && c >= 0 ? c : null;
}

// ── Verbruik van mislukte pogingen ─────────────────────────────────────────

/**
 * Wat een reeks pogingen gefactureerd kreeg. Een poging die een respons met usage teruggaf, is
 * afgerekend, ook als hij daarna als mislukt gold (afgekapt, leeg, onleesbaar). Zonder deze som
 * meldde de respons alleen de geslaagde poging, en onderschatten llm_usage, het plafond en het
 * beheer de werkelijke kosten, juist bij de dure afgekapte pogingen van een redenerend model.
 */
export interface Verbruik {
  /** Som van usage.cost over de pogingen die het meldden; null als geen enkele poging het meldde. */
  kostenUsd: number | null;
  promptTokens: number;
  completionTokens: number;
  tokensUsed: number;
  cachedPromptTokens: number;
  /** Som van de denktokens over de pogingen die ze meldden; null of afwezig als geen enkele het meldde. */
  reasoningTokens?: number | null;
}

/** Een getal of null opgeteld; null alleen als beide ontbreken (niet gemeld is geen nul). */
const somOfNull = (a: number | null | undefined, b: number | null | undefined): number | null =>
  a == null && b == null ? null : (a ?? 0) + (b ?? 0);

export const geenVerbruik = (): Verbruik => ({ kostenUsd: null, promptTokens: 0, completionTokens: 0, tokensUsed: 0, cachedPromptTokens: 0 });

export function telVerbruik(a: Verbruik, b: Verbruik): Verbruik {
  return {
    kostenUsd: a.kostenUsd == null && b.kostenUsd == null ? null : (a.kostenUsd ?? 0) + (b.kostenUsd ?? 0),
    promptTokens: a.promptTokens + b.promptTokens,
    completionTokens: a.completionTokens + b.completionTokens,
    tokensUsed: a.tokensUsed + b.tokensUsed,
    cachedPromptTokens: a.cachedPromptTokens + b.cachedPromptTokens,
    reasoningTokens: somOfNull(a.reasoningTokens, b.reasoningTokens),
  };
}

function verbruikUitRespons(data: Pick<RawApiResponse, "usage">): Verbruik {
  return {
    kostenUsd: kostenUitRespons(data),
    promptTokens: data.usage?.prompt_tokens ?? 0,
    completionTokens: data.usage?.completion_tokens ?? 0,
    tokensUsed: data.usage?.total_tokens ?? 0,
    cachedPromptTokens: data.usage?.prompt_tokens_details?.cached_tokens ?? 0,
    reasoningTokens: redeneerTokensUitRespons(data),
  };
}

/** `usage.completion_tokens_details.reasoning_tokens` als niet-negatief geheel getal, anders null. */
export function redeneerTokensUitRespons(data: Pick<RawApiResponse, "usage">): number | null {
  const r = data.usage?.completion_tokens_details?.reasoning_tokens;
  return typeof r === "number" && Number.isFinite(r) && r >= 0 ? r : null;
}

const VERBRUIK = Symbol.for("ctrlppc.llmVerbruik");

/** Hangt het verbruik van de mislukte pogingen aan een fout, zodat een laag erboven het kan optellen. */
export function metVerbruik<E extends Error>(fout: E, verbruik: Verbruik): E {
  (fout as E & { [VERBRUIK]?: Verbruik })[VERBRUIK] = verbruik;
  return fout;
}

/** Het verbruik dat aan een fout hangt, of geen verbruik. */
export function verbruikVanFout(fout: unknown): Verbruik {
  const v = fout && typeof fout === "object" ? (fout as { [VERBRUIK]?: Verbruik })[VERBRUIK] : undefined;
  return v ?? geenVerbruik();
}

/** Telt eerder (mislukt) verbruik bij een respons op: kosten, tokens en het verloren deel. */
export function metEerderVerbruik(r: OpenRouterResponse, eerder: Verbruik): OpenRouterResponse {
  if (eerder.kostenUsd == null && eerder.tokensUsed === 0 && eerder.promptTokens === 0 && eerder.completionTokens === 0) return r;
  const eigen: Verbruik = {
    kostenUsd: r.kostenUsd, promptTokens: r.promptTokens, completionTokens: r.completionTokens,
    tokensUsed: r.tokensUsed, cachedPromptTokens: r.cachedPromptTokens, reasoningTokens: r.reasoningTokens,
  };
  const som = telVerbruik(eigen, eerder);
  return {
    ...r,
    kostenUsd: som.kostenUsd,
    promptTokens: som.promptTokens,
    completionTokens: som.completionTokens,
    tokensUsed: som.tokensUsed,
    cachedPromptTokens: som.cachedPromptTokens,
    reasoningTokens: som.reasoningTokens,
    verlorenKostenUsd: (r.verlorenKostenUsd ?? 0) + (eerder.kostenUsd ?? 0),
  };
}

// ── Logging ────────────────────────────────────────────────────────────────

export interface CallLog {
  timestamp: string;
  label: string;
  model: string;
  tokensUsed: number;
  /** Alleen bij een geslaagde call ingevuld. */
  promptTokens?: number;
  /** Zie OpenRouterResponse.cachedPromptTokens. */
  cachedPromptTokens?: number;
  latencyMs: number;
  retries: number;
  parseStatus: string;
  success: boolean;
  error?: string;
}

const callLogs: CallLog[] = [];

/**
 * Hoeveel van de prompttokens over een reeks calls uit de cache kwamen.
 *
 * Dit is de enige manier om te zien of het gedeelde promptbegin zijn werk doet. Zakt dit naar
 * nul terwijl er meerdere stappen op dezelfde systeemprompt draaien, dan is er iets veranderds
 * aan het BEGIN van de prompt — een datum, een stapnummer, een teller — en wordt elke stap weer
 * vol afgerekend zonder dat er iets zichtbaar kapot is.
 */
export function cacheHitRate(logs: readonly CallLog[]): { promptTokens: number; cached: number; pct: number | null } {
  let promptTokens = 0, cached = 0;
  for (const l of logs) {
    if (!l.success) continue;
    promptTokens += l.promptTokens ?? 0;
    cached += l.cachedPromptTokens ?? 0;
  }
  return { promptTokens, cached, pct: promptTokens > 0 ? Math.round((cached / promptTokens) * 100) : null };
}

/** Get all logs from this process lifetime (useful for debugging/observability). */
export function getCallLogs(): readonly CallLog[] {
  return callLogs;
}

/** Get logs for the current analysis run (by label prefix). */
export function getRunLogs(prefix: string): CallLog[] {
  return callLogs.filter((l) => l.label.startsWith(prefix));
}

/**
 * Het aantal calls tot nu toe. Neem dit aan het begin van een run en geef het mee aan
 * `logCacheSummary`, dan telt alleen deze run mee. Op label filteren zou niet volstaan: labels
 * zijn niet run-specifiek, dus een tweede analyse in hetzelfde proces zou de eerste meetellen.
 */
export function callLogMark(): number {
  return callLogs.length;
}

/**
 * Schrijft één regel met de cachetreffers van een run. Bewust een logregel en geen exception:
 * dit is een waarneming over kosten, geen fout.
 */
export function logCacheSummary(vanaf: number, label: string): void {
  const run = callLogs.slice(vanaf);
  if (run.length === 0) return;
  const { promptTokens, cached, pct } = cacheHitRate(run);
  if (pct === null) return;
  logger.info(
    `[cache] ${label}: ${run.length} calls, ${promptTokens} prompttokens waarvan ${cached} uit cache (${pct}%).` +
    (pct === 0 ? " Nul treffers — controleer of er iets variabels boven in de prompt is gekomen." : "")
  );
}

// ── Core client ────────────────────────────────────────────────────────────

export async function callOpenRouter(opts: OpenRouterRequest): Promise<OpenRouterResponse> {
  const {
    apiKey,
    systemPrompt,
    userMessage,
    maxTokens = DEFAULT_MAX_TOKENS,
    temperature = 0.1,
    jsonMode = false,
    label = "unknown",
    model,
    reasoningMaxTokens,
    reasoningEffort,
    jsonSchema,
  } = opts;
  if (!model) throw new LLMConfigFout(`callOpenRouter (${label}): geen model. Een aanroep gaat via de router (callNiveau), die het model uit de registratie kiest.`);
  // Terugtest met max_euro (lib/terugtest/): stop vóór de aanroep als de grens bereikt is.
  terugtestVoorModelaanroep();

  // SEC1: weer secrets en maskeer PII voordat de payload naar de provider gaat.
  // Dit is het ene chokepoint, dus elke LLM-call is gedekt.
  const sysSan = sanitizeLLMPayload(systemPrompt ?? "");
  const userSan = sanitizeLLMPayload(userMessage ?? "");
  if (!sysSan.report.clean || !userSan.report.clean) {
    const secrets = sysSan.report.redactedSecrets + userSan.report.redactedSecrets;
    const emails = sysSan.report.maskedEmails + userSan.report.maskedEmails;
    logger.warn(`[security] LLM-payload gesaneerd (${label}): secrets=${secrets}, emails=${emails}`);
  }

  const body: Record<string, unknown> = {
    model,
    max_tokens: maxTokens,
    temperature,
    messages: [
      { role: "system", content: sysSan.sanitized },
      {
        role: "user",
        content: opts.imageBase64 || (opts.afbeeldingen && opts.afbeeldingen.length > 0)
          ? [
              { type: "text", text: userSan.sanitized },
              ...(opts.imageBase64 ? [{ type: "image_url", image_url: { url: `data:${opts.imageMediaType ?? "image/jpeg"};base64,${opts.imageBase64}` } }] : []),
              ...(opts.afbeeldingen ?? []).map((a) => ({ type: "image_url", image_url: { url: `data:${a.mediaType};base64,${a.base64}` } })),
            ]
          : userSan.sanitized,
      },
    ],
  };

  if (jsonMode) {
    body.response_format = jsonSchema
      ? { type: "json_schema", json_schema: { name: jsonSchema.name, strict: true, schema: jsonSchema.schema } }
      : { type: "json_object" };
  }

  if (reasoningMaxTokens !== undefined && reasoningEffort !== undefined) {
    throw new LLMConfigFout(`callOpenRouter (${label}): reasoningMaxTokens en reasoningEffort samen; OpenRouter accepteert er één.`);
  }
  if (reasoningMaxTokens !== undefined) {
    if (reasoningMaxTokens >= maxTokens) {
      throw new LLMConfigFout(`callOpenRouter (${label}): reasoningMaxTokens (${reasoningMaxTokens}) moet strikt kleiner zijn dan maxTokens (${maxTokens}) -- anders blijft er geen ruimte over voor het zichtbare antwoord.`);
    }
    body.reasoning = { max_tokens: reasoningMaxTokens };
  }
  if (reasoningEffort !== undefined) body.reasoning = { effort: reasoningEffort };

  // Privacybeleid (llm-privacy.ts): alleen aanbieders zonder bewaring van en training op prompts.
  // Het `provider`-veld bestaat alleen bij OpenRouter; op de directe Gemini-terugval geldt het niet.
  const basis = llmBasis();
  const naarOpenRouter = isOpenRouterBasis(basis);
  if (naarOpenRouter && opts.negeerAanbieders && opts.negeerAanbieders.length > 0) {
    body.provider = { ignore: [...opts.negeerAanbieders] };
  }
  if (directeTerugvalGeweigerd(basis)) {
    throw new LLMConfigFout(`callOpenRouter (${label}): LLM_BASE_URL wijst niet naar OpenRouter; op Vercel gaat geen modelaanroep buiten OpenRouter om (privacybeleid: zdr, data_collection deny).`);
  }
  const verzendBody = naarOpenRouter ? metPrivacybeleid(body) : body;
  if (!naarOpenRouter && !buitenOpenRouterGemeld) {
    buitenOpenRouterGemeld = true;
    logger.warn(`[privacy] LLM-aanroepen gaan niet via OpenRouter (LLM_BASE_URL is niet gezet of wijst elders heen): het beleid zonder bewaring (zdr, data_collection deny) geldt daar niet.`);
  }

  let lastError: Error | null = null;
  let retries = 0;
  // Wat de pogingen die NIET het antwoord werden, gefactureerd kregen. Zie Verbruik. `vorige` is
  // het verbruik van de lopende poging; pas als die niet het antwoord wordt, gaat het naar verloren.
  let verloren = geenVerbruik();
  let vorige: Verbruik | null = null;
  // De wachtrijmodus (lib/analysis/wachtrij-modus.ts): overbelasting wacht en herhaalt hetzelfde model, los van de
  // gewone pogingen hieronder. Buiten de modus is `modus` undefined en verandert er niets.
  const modus = actieveWachtrijModus();
  let overbelastPogingen = 0;
  if (modus) {
    modus.aanroepen += 1;
    if (/repair|herstel/i.test(label)) modus.herstelrondes += 1;
  }

  for (let attempt = 0; attempt <= MAX_RETRIES; attempt++) {
    if (vorige) verloren = telVerbruik(verloren, vorige);
    vorige = null;
    const startTime = Date.now();

    try {
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), DEFAULT_TIMEOUT_MS);

      const res = await fetch(`${basis}/chat/completions`, {
        method: "POST",
        headers: {
          "Authorization": `Bearer ${apiKey}`,
          "Content-Type": "application/json",
          // Was een verouderde, publieke pre-rebrand domeinnaam -- een restant van vóór de rebrand
          // naar Ctrl PPC, gevonden 17 augustus 2026 doordat OpenRouter's eigen "Top Apps"-overzicht
          // die naam toonde na een live testrun. Deze header identificeert de aanroepende app bij
          // OpenRouter (Apps-dashboard, geen functionele invloed op de call zelf), en hoorde dus
          // al die tijd de echte merknaam te dragen, niet een oude.
          "HTTP-Referer": "https://www.ctrlppc.com",
          "X-Title": "Ctrl PPC",
          // Routeringsmetadata in de respons: welke aanbieder bediende (voor llm_usage.aanbieder).
          "X-OpenRouter-Metadata": "enabled",
        },
        body: JSON.stringify(verzendBody),
        signal: controller.signal,
      });

      clearTimeout(timeout);

      if (!res.ok) {
        const errText = await res.text();
        if (modus && isOverbelastStatus(res.status, errText)) {
          const wacht = volgendeWacht(modus, res.headers?.get?.("Retry-After") ?? null, overbelastPogingen);
          if (wacht === null) throw new OverbelastFout(res.status, errText, modus.gewachtMs);
          overbelastPogingen += 1;
          logger.warn(`[wachtrij] ${label}: OpenRouter ${res.status}, ${Math.round(wacht / 1000)} s wachten, dan opnieuw met hetzelfde model.`);
          await (modus.slaap ?? sleep)(wacht);
          attempt -= 1; // een overbelaste poging telt niet als een van de gewone pogingen
          continue;
        }
        throw new Error(`OpenRouter ${res.status}: ${errText}`);
      }

      const data: RawApiResponse = await res.json();
      // Vanaf hier is de poging afgerekend, wat er ook met het antwoord gebeurt. Wordt hij niet het
      // antwoord (afgekapt, leeg, onleesbaar), dan telt de volgende ronde of het einde hem als verloren.
      const ditVerbruik = verbruikUitRespons(data);
      terugtestModelKosten(ditVerbruik.kostenUsd);
      vorige = ditVerbruik;
      const rawOutput = data.choices?.[0]?.message?.content ?? "";
      const output = fixMojibake(rawOutput);
      const latencyMs = Date.now() - startTime;
      // "length" = de provider brak de completion af op max_tokens, geen inhoudelijk einde.
      // Ontdekt 20 augustus 2026: demo-greentech's biweekly-analyse ("...CPA ontwikkelt zich
      // afwijkend... Dit lig[t]") stond al maanden zo in de database omdat niets deze waarde ooit
      // controleerde -- een afgekapte respons werd hier stilzwijgend als succesvol behandeld en
      // opgeslagen, precies zoals elke andere complete analyse.
      const finishReason = data.choices?.[0]?.finish_reason;
      // Gooi door i.p.v. hier al iets terug te geven: dit valt in de bestaande catch-hieronder,
      // die "onbekende" fouten (geen match op timeout/4xx/5xx/netwerk) al als retrybaar
      // classificeert (classifyLLMError) en met dezelfde backoff opnieuw probeert. Geen losse
      // retry-tak nodig, en op de laatste poging faalt de call dan ook ECHT -- geen halve
      // analyse die als "success: true" wordt gelogd en opgeslagen.
      if (finishReason === "length") {
        throw new Error(`OpenRouter-respons afgekapt op max_tokens (label: ${label}, ${output.length} tekens ontvangen)`);
      }

      // Determine parse status
      let parseStatus: OpenRouterResponse["parseStatus"] = "not_json_mode";
      if (jsonMode) {
        try {
          JSON.parse(output.trim().replace(/^```(?:json)?\s*/, "").replace(/\s*```$/, ""));
          parseStatus = "ok";
        } catch {
          parseStatus = "failed";
        }
      }

      const promptTokens = ditVerbruik.promptTokens;
      const cachedPromptTokens = ditVerbruik.cachedPromptTokens;

      const eigen: OpenRouterResponse = {
        output,
        model: data.model ?? model,
        tokensUsed: ditVerbruik.tokensUsed,
        promptTokens,
        completionTokens: ditVerbruik.completionTokens,
        latencyMs,
        retries,
        cachedPromptTokens,
        parseStatus,
        kostenUsd: ditVerbruik.kostenUsd,
        aanbieder: aanbiederUitRespons(data),
        reasoningTokens: ditVerbruik.reasoningTokens ?? null,
      };

      // Log success
      callLogs.push({
        timestamp: new Date().toISOString(),
        label,
        model: eigen.model,
        tokensUsed: eigen.tokensUsed,
        promptTokens,
        cachedPromptTokens,
        latencyMs,
        retries,
        parseStatus,
        success: true,
      });

      // If JSON mode and parse failed, retry (up to MAX_RETRIES)
      if (jsonMode && parseStatus === "failed" && attempt < MAX_RETRIES) {
        retries++;
        await sleep(RETRY_DELAY_MS);
        continue;
      }

      // Een leeg antwoord buiten JSON-mode heeft geen eigen signaal zoals parseStatus -- de
      // aanroeper ziet alleen "gelukt" en een leeg rapport. Gevonden bij de live-test van de
      // wekelijkse LinkedIn-SOP: 54k tokens verbruikt (waarschijnlijk vrijwel allemaal in
      // reasoning), content "". Retry eerst zoals hierboven; blijft hij leeg, gooi dan zodat
      // de router (callNiveau) automatisch naar de terugval omschakelt in plaats van een lege string
      // stil te bewaren als "saved: true".
      if (!jsonMode && output.trim().length === 0) {
        if (attempt < MAX_RETRIES) {
          retries++;
          await sleep(RETRY_DELAY_MS);
          continue;
        }
        throw new Error(`OpenRouter (${label}): leeg antwoord na ${MAX_RETRIES + 1} pogingen (model ${eigen.model}, ${eigen.tokensUsed} tokens verbruikt).`);
      }

      // Deze poging is het antwoord; de eerdere, afgerekende pogingen tellen erbij.
      return metEerderVerbruik(eigen, verloren);
    } catch (err) {
      const latencyMs = Date.now() - startTime;
      lastError = err instanceof Error ? err : new Error(String(err));
      // Overbelasting die in de wachtrijmodus niet wegging: niet nog eens herhalen, meteen naar de aanroeper.
      if (isOverbelastFout(err)) break;

      callLogs.push({
        timestamp: new Date().toISOString(),
        label,
        model,
        tokensUsed: 0,
        latencyMs,
        retries: attempt,
        parseStatus: "failed",
        success: false,
        error: lastError.message,
      });

      if (attempt < MAX_RETRIES) {
        retries++;

        // SEC3: getypeerde retry-beslissing in plaats van string-matching.
        // Niet-retrybaar (auth, permission, bad_request) stopt direct.
        if (!classifyLLMError(lastError).retryable) {
          break;
        }

        await sleep(RETRY_DELAY_MS * (attempt + 1)); // exponential-ish backoff
        continue;
      }
    }
  }

  if (vorige) verloren = telVerbruik(verloren, vorige);
  const finalError = metVerbruik(lastError ?? new Error(`OpenRouter call failed after ${MAX_RETRIES + 1} attempts`), verloren);
  // SEC3: hang de getypeerde classificatie aan de fout voor een fallback-laag.
  const classificatie = classifyLLMError(finalError);
  (finalError as Error & { llmError?: LLMErrorClassification }).llmError = classificatie;
  // Een leeg tegoed is geen technische fout maar een handeling voor de eigenaar: de routes
  // geven err.message door aan de voortgangsjob en het scherm, dus daar hoort de handeling
  // vooraan te staan, niet de rauwe JSON van de provider.
  if (classificatie.type === "credits") {
    finalError.message = `${classificatie.userMessage} (${finalError.message.slice(0, 200)})`;
  }
  // Zelfde reden: zonder dit leest de weigering als een kale 404, niet als "dit model valt
  // buiten het privacybeleid". De melding noemt het model, want de keten probeert er meerdere.
  if (classificatie.type === "geen_privacy_aanbieder") {
    finalError.message = `${geenPrivacyAanbiederMelding(model)} (${finalError.message.slice(0, 200)})`;
  }
  throw finalError;
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

// ── Het beslisniveau: de Decisions API ──────────────────────────────────────
//
// Een tweede soort aanroep naar OpenRouter, op dezelfde plek als de eerste: dit bestand is de enige
// die OpenRouter aanspreekt (__llm_privacy_test.ts), en het privacybeleid (zdr, data_collection
// deny) gaat hier net zo in de body. Vorm van verzoek en antwoord, met de bronnen: beslis-api.ts.
// Welk model: model-registratie.ts ("HET VIERDE NIVEAU"); de router (callBeslissen) zet het.

export interface BeslisVerzoek extends BeslisVerzoekInhoud {
  apiKey: string;
  /** Alleen de router zet dit, uit de registratie. */
  model: string;
  label?: string;
  negeerAanbieders?: readonly string[];
  /** Per poging. Standaard 5 s (BESLIS_TIMEOUT_MS): een beslissing hoort binnen een seconde terug te zijn. */
  timeoutMs?: number;
  /** Hoeveel pogingen in totaal (1 = niet herhalen). Standaard MAX_RETRIES + 1. */
  pogingen?: number;
  /**
   * Een harde eindtijd (epoch-ms). Geen poging begint erna, de time-out van een poging loopt er
   * niet overheen en er wordt niet gewacht als het wachten erover zou gaan: dan gooit de aanroep
   * met de laatste fout. Voor een aanroeper die binnen zijn eigen budget moet blijven.
   */
  deadline?: number;
  /** Voor tests: wachten tussen pogingen. */
  wacht?: (ms: number) => Promise<void>;
}

export interface BeslisRespons {
  /** Per gestelde vraag het getypte antwoord, of `ongeldig`: dan is die vraag niet beantwoord. */
  antwoorden: Record<string, BeslisAntwoord>;
  /** Het model dat bediende (de respons noemt de versie, bv. met datum). */
  model: string;
  aanbieder: string | null;
  id: string | null;
  promptTokens: number;
  completionTokens: number;
  cachedPromptTokens: number;
  /** usage.cost, ook van mislukte pogingen die een respons gaven; null als niets het meldde. */
  kostenUsd: number | null;
  latencyMs: number;
  retries: number;
  niveau?: "beslissen";
  databeleid?: Databeleid;
}

/** Per poging. Het model antwoordt in een fractie van een seconde; 5 s is ruim. */
export const BESLIS_TIMEOUT_MS = 5_000;
/** Bovengrens op Retry-After: een server die "kom over een uur terug" zegt, houdt ons niet een uur vast. */
export const BESLIS_MAX_WACHT_MS = 10_000;

/** Saneert elke tekst in de state (geheimen, e-mails), zoals callOpenRouter het bij de prompt doet. */
function saneerState(x: unknown, tel: { geheimen: number; emails: number }): unknown {
  if (typeof x === "string") {
    const r = sanitizeLLMPayload(x);
    tel.geheimen += r.report.redactedSecrets;
    tel.emails += r.report.maskedEmails;
    return r.sanitized;
  }
  if (Array.isArray(x)) return x.map((y) => saneerState(y, tel));
  if (x && typeof x === "object") return Object.fromEntries(Object.entries(x).map(([k, v]) => [k, saneerState(v, tel)]));
  return x;
}

/** Een 402 die volgens het classificatierecept tijdelijk is: het in-flight-budget is vol. */
function isInFlightBudget(tekst: string): boolean {
  try {
    const j = JSON.parse(tekst) as { error?: { metadata?: { limit_source?: unknown } } };
    return j?.error?.metadata?.limit_source === "openrouter_in_flight_budget";
  } catch {
    return false;
  }
}

/**
 * Eén verzoek aan de Decisions API. Herhaalt (hooguit `pogingen` - 1 keer, standaard MAX_RETRIES)
 * bij 429, 5xx, een 402 van het in-flight-budget, een time-out of een netwerkfout, met Retry-After
 * als die een getal is (begrensd op BESLIS_MAX_WACHT_MS), en nooit voorbij `deadline`; elke
 * andere status gooit meteen (`OpenRouter <status>: ...`, zodat classifyLLMError hem herkent). Een
 * respons zonder `answers`-object gooit ook. Een antwoord dat niet bij zijn vraag past, gooit NIET
 * maar komt terug als `ongeldig`: de aanroeper valt dan voor die vraag terug op zijn eigen pad.
 */
export async function callBeslissing(req: BeslisVerzoek): Promise<BeslisRespons> {
  const label = req.label ?? "beslissing";
  if (!req.model) throw new LLMConfigFout(`callBeslissing (${label}): geen model. Een beslissing gaat via de router (callBeslissen).`);
  terugtestVoorModelaanroep();
  const fout = controleerVerzoek(req);
  if (fout) throw new LLMConfigFout(`callBeslissing (${label}): ${fout}.`);
  const basis = llmBasis();
  // De Decisions API bestaat alleen bij OpenRouter; de directe terugval kent hem niet.
  if (!isOpenRouterBasis(basis)) throw new Error(`Beslismodel (${label}): LLM_BASE_URL wijst niet naar OpenRouter; de Decisions API is daar niet.`);
  const url = new URL(BESLIS_PAD, basis).toString();
  const wacht = req.wacht ?? sleep;

  const tel = { geheimen: 0, emails: 0 };
  const state = saneerState(req.state, tel);
  if (tel.geheimen + tel.emails > 0) logger.warn(`[security] beslis-state gesaneerd (${label}): secrets=${tel.geheimen}, emails=${tel.emails}`);
  const body: Record<string, unknown> = { model: req.model, state, questions: req.questions };
  if (req.negeerAanbieders && req.negeerAanbieders.length > 0) body.provider = { ignore: [...req.negeerAanbieders] };
  const verzendBody = metPrivacybeleid(body);

  let verloren = geenVerbruik();
  let laatste: Error | null = null;
  let retries = 0;
  const pogingen = Math.max(1, Math.min(MAX_RETRIES + 1, Math.floor(req.pogingen ?? MAX_RETRIES + 1)));
  const timeoutMs = req.timeoutMs ?? BESLIS_TIMEOUT_MS;
  for (let poging = 0; poging < pogingen; poging++) {
    const start = Date.now();
    const resterend = req.deadline === undefined ? Infinity : req.deadline - start;
    if (resterend <= 0) {
      laatste = laatste ?? new Error(`Beslismodel (${label}): budget op vóór de eerste poging.`);
      break;
    }
    let opnieuwNaMs: number | null = null;
    try {
      const res = await fetch(url, {
        method: "POST",
        headers: { Authorization: `Bearer ${req.apiKey}`, "Content-Type": "application/json", "X-Title": "Ctrl PPC" },
        body: JSON.stringify(verzendBody),
        signal: AbortSignal.timeout(Math.max(1, Math.min(timeoutMs, resterend))),
      });
      const tekst = await res.text();
      if (!res.ok) {
        const tijdelijk = res.status === 429 || res.status >= 500 || (res.status === 402 && isInFlightBudget(tekst));
        laatste = new Error(`OpenRouter ${res.status}: ${tekst.slice(0, 500)}`);
        if (!tijdelijk) break;
        const na = Number(res.headers?.get?.("Retry-After"));
        opnieuwNaMs = Number.isFinite(na) && na > 0 ? Math.min(na * 1000, BESLIS_MAX_WACHT_MS) : null;
      } else {
        let data: Record<string, unknown>;
        try { data = JSON.parse(tekst) as Record<string, unknown>; } catch { throw new Error(`Beslismodel (${label}): de respons is geen JSON.`); }
        const v = beslisVerbruik(data.usage);
        const ditVerbruik = { kostenUsd: v.kostenUsd, promptTokens: v.invoerTokens, completionTokens: v.uitvoerTokens, tokensUsed: v.invoerTokens + v.uitvoerTokens, cachedPromptTokens: v.gecacht };
        terugtestModelKosten(ditVerbruik.kostenUsd);
        const antwoordenRuw = data.answers;
        if (!antwoordenRuw || typeof antwoordenRuw !== "object" || Array.isArray(antwoordenRuw)) {
          // Afgerekend of niet, er is niets te lezen; niet herhalen, de aanroeper valt terug.
          throw metVerbruik(new Error(`Beslismodel (${label}): de respons heeft geen answers-object.`), telVerbruik(verloren, ditVerbruik));
        }
        const antwoorden: Record<string, BeslisAntwoord> = {};
        for (const [sleutel, vraag] of Object.entries(req.questions)) {
          antwoorden[sleutel] = leesBeslisAntwoord(vraag, (antwoordenRuw as Record<string, unknown>)[sleutel]);
        }
        const som = telVerbruik(verloren, ditVerbruik);
        const latencyMs = Date.now() - start;
        callLogs.push({ timestamp: new Date().toISOString(), label, model: req.model, tokensUsed: som.tokensUsed, promptTokens: som.promptTokens, latencyMs, retries, parseStatus: "not_json_mode", success: true });
        return {
          antwoorden,
          model: typeof data.model === "string" && data.model ? data.model : req.model,
          aanbieder: typeof data.provider === "string" && data.provider ? data.provider : null,
          id: typeof data.id === "string" ? data.id : null,
          promptTokens: som.promptTokens,
          completionTokens: som.completionTokens,
          cachedPromptTokens: som.cachedPromptTokens,
          kostenUsd: som.kostenUsd,
          latencyMs,
          retries,
        };
      }
    } catch (e) {
      // Een gegooide fout met verbruik (geen answers) gaat meteen door; netwerk en time-out herhalen.
      if (verbruikVanFout(e).tokensUsed > 0 || verbruikVanFout(e).kostenUsd !== null) throw e;
      if (e instanceof Error && e.message.startsWith(`Beslismodel (${label})`)) throw metVerbruik(e, verloren);
      laatste = e instanceof Error ? e : new Error(String(e));
    }
    callLogs.push({ timestamp: new Date().toISOString(), label, model: req.model, tokensUsed: 0, latencyMs: Date.now() - start, retries: poging, parseStatus: "failed", success: false, error: laatste?.message });
    if (poging < pogingen - 1) {
      const wachtMs = opnieuwNaMs ?? RETRY_DELAY_MS * (poging + 1);
      // Wachten tot na de deadline heeft geen zin: dan kan er geen poging meer volgen.
      if (req.deadline !== undefined && Date.now() + wachtMs >= req.deadline) break;
      retries++;
      await wacht(wachtMs);
    }
  }
  const eind = metVerbruik(laatste ?? new Error(`Beslismodel (${label}): geen antwoord na ${pogingen} pogingen.`), verloren);
  (eind as Error & { llmError?: LLMErrorClassification }).llmError = classifyLLMError(eind);
  throw eind;
}

// ── De stand van de sleutel (limiet en verbruik) ───────────────────────────
//
// De derde en laatste fetch naar OpenRouter: GET {basis}/key, ZONDER body en dus zonder klantdata
// of prompt (het privacybeleid gaat over wat in een body naar een aanbieder gaat; hier gaat niets
// heen). Voor het beheerscherm: een sleutel met een vaste limiet faalt stil zodra die op is
// (proefbank, 5 december 2026). Interpretatie in openrouter-sleutel.ts.
export async function haalSleutelStand(apiKey: string, timeoutMs = 10_000): Promise<SleutelAntwoord> {
  if (!isOpenRouterBasis(llmBasis())) throw new Error("LLM_BASE_URL wijst niet naar OpenRouter: geen sleutelstand.");
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await fetch(`${llmBasis()}/key`, { method: "GET", headers: { Authorization: `Bearer ${apiKey}` }, signal: ctrl.signal });
    if (!res.ok) throw new Error(`OpenRouter ${res.status} op de sleutelstand`);
    const body = (await res.json()) as { data?: SleutelAntwoord };
    return body.data ?? {};
  } finally {
    clearTimeout(timer);
  }
}
