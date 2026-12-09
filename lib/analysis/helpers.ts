import { actieveTerugtest } from "@/lib/terugtest/actief";
import { recordUsage, channelFromSopType, usageUitRespons } from "@/lib/analysis/o2-targets-cost";
/**
 * Shared helpers for the /api/analysis/* routes.
 */

import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { getConversionActions } from "../api/google-ads";
import { credentialsVoorKlant } from "@/lib/tenancy/credentials";
import { mergeConversionActionsWithLiveStatus } from "../client-settings";
import {
  buildGoalsSection,
  determineAccountType,
  type AccountType,
} from "../prompts/sop-prompts";
import { actiefDatabeleid, actieveStapInstellingen, callNiveau, type Niveau } from "./llm-router";
import { stapKeten, type StapInstelling } from "./model-registratie";
import { legAanroepVast, lopendeVastlegging, type Controle } from "@/lib/eval/vastlegging";
import { daysAgo, today } from "../reporting-date";
import { externAccountId } from "@/lib/tenancy/klanten";
import { zetBedragtekensOm, zetPromptInValuta } from "@/lib/format/bedrag";

const SOP_OUTPUT_CONFLICT_COLUMNS = "client_id,sop_type,analysis_date,section";

// ── Supabase (service role) ─────────────────────────────────────────────────

export function getSupabase(): SupabaseClient | null {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) return null;
  return createClient(url, key);
}

// ── LLM API-key ───────────────────────────────────────────────────────────
// Prefereert OPENROUTER_API_KEY -- dat is sinds 15 augustus de standaardroute (.env.example),
// en de eigenaar wil expliciet alles via OpenRouter, nooit stil terugvallen op een directe
// Gemini-sleutel. GEMINI_API_KEY is alleen nog de noodgreep voor een omgeving ZONDER
// OpenRouter-sleutel (bijv. losse lokale dev), niet een voorkeur boven OpenRouter wanneer beide
// toevallig gezet zijn. De naam blijft getOpenRouterKey voor de bestaande callsites; hij levert
// simpelweg de actieve LLM-sleutel.
export function getOpenRouterKey(): string | null {
  return process.env.OPENROUTER_API_KEY ?? process.env.GEMINI_API_KEY ?? null;
}

// ── Goals + account type from client_settings or sop_client_config ──────────

export interface ClientContext {
  goalsSection: string;
  accountType: AccountType;
  /** W1.1: het ruwe goals-config-object, zodat de route de goalsSection kan herbouwen met een plausibiliteits-flag. */
  goalsConfig?: Record<string, unknown>;
  /**
   * Waar het accounttype vandaan komt. "geen": niets ingesteld, en het accounttype is de standaard
   * van determineAccountType. De Google-maandroute vervangt die dan door een AANNAME uit de data, met
   * de vraag om bevestiging (foutenlijst GO7, #35: stil "E-commerce (ROAS)" bij leads en orders).
   */
  bron?: "client_settings" | "sop_client_config" | "geen";
  /**
   * Komt het accounttype echt uit instellingen (een CPA- of ROAS-doel, of een primaire actie)? Een rij
   * in client_settings zonder doelen en zonder primaire actie gaf via determineAccountType stil
   * "E-commerce (ROAS)", en telde toch als ingesteld (review B2, GO7). Zie accounttypeUitInstellingen.
   */
  accounttypeIngesteld?: boolean;
  /** Hoeveel conversieacties er in client_settings staan; 0 is onbekend (geen meetprofiel). */
  conversieacties?: number;
}

/** Bepalen de instellingen het accounttype, of is determineAccountType dan alleen de standaard? */
export function accounttypeUitInstellingen(config: { cpaTarget?: number; roasTarget?: number; primaryConversionAction?: string }): boolean {
  return (Number(config.cpaTarget) || 0) > 0 || (Number(config.roasTarget) || 0) > 0 || !!config.primaryConversionAction?.trim();
}

// Het customer-id kwam uit het globale app_settings-blob; nu uit accounts, waar ook het bureau
// staat. Zie de kop van lib/tenancy/klanten.ts voor waarom dat blob weg moest.
async function getCustomerId(supabase: SupabaseClient, clientId: string): Promise<string | null> {
  return externAccountId(supabase, clientId);
}

export async function fetchClientContext(
  supabase: SupabaseClient,
  clientId: string
): Promise<ClientContext> {
  // Try client_settings first (primary source)
  const { data: cs } = await supabase
    .from("client_settings")
    .select("kpi_targets, conversion_actions")
    .eq("client_id", clientId)
    .maybeSingle();

  if (cs?.kpi_targets) {
    const kpi = cs.kpi_targets as Record<string, unknown>;
    const storedActions = Array.isArray(cs.conversion_actions)
      ? (cs.conversion_actions as Array<Record<string, unknown>>).map((action) => ({
          id: String(action.id ?? ""),
          name: String(action.name ?? ""),
          category: action.category === "primary" ? "primary" as const : "secondary" as const,
          activeInAds: Boolean(action.activeInAds ?? true),
          includedInDashboard: Boolean(action.includedInDashboard),
        }))
      : [];

    let effectiveActions = storedActions;
    // De live status van de conversieacties, met de Google Ads-koppeling van het bureau van DEZE klant
    // (lib/tenancy/credentials.ts), nooit het token van het platform. Bewust (8 december 2026): voor
    // een gekoppeld bureau doet elke aanroep (weekly, biweekly, monthly, rapporten, code-rood en de
    // andere analyses) nu een kluislezing en een live getConversionActions, en de analyse-invoer
    // krijgt de live status erbij. Live gebeurde dat tot nu nooit (geen omgevingstoken). Zonder
    // koppeling: de opgeslagen acties, zoals voorheen; de demo heeft geen koppeling en blijft gelijk.
    // In een terugtest (lib/terugtest/) niet live en ook geen koppeling opgezocht: de opgeslagen
    // acties, met een melding.
    const terugtest = actieveTerugtest();
    if (terugtest) terugtest.meld("Conversie-acties: opgeslagen stand, niet live opgehaald.");
    const customerId = terugtest ? null : await getCustomerId(supabase, clientId);
    const credentials = customerId ? (await credentialsVoorKlant(supabase, clientId))?.credentials ?? null : null;
    if (credentials && customerId) {
      try {
        const liveActions = await getConversionActions(credentials, customerId);
        effectiveActions = mergeConversionActionsWithLiveStatus(storedActions, liveActions);
      } catch {
        // Keep stored settings if live refresh is unavailable.
      }
    }

    const primaryAction = effectiveActions.find(
      (action) => action.category === "primary" && action.includedInDashboard
    );

    const config = {
      cpaTarget: (kpi.cpaTarget as number) ?? 0,
      roasTarget: (kpi.roasTarget as number) ?? 0,
      revenueMode: (kpi.revenueMode as "absolute" | "growth") ?? "growth",
      conversionsMode: (kpi.conversionsMode as "absolute" | "growth") ?? "growth",
      revenueAbsolute: (kpi.revenueAbsolute as number) ?? 0,
      revenueGrowthPct: (kpi.revenueGrowthPct as number) ?? 0,
      conversionsAbsolute: (kpi.conversionsAbsolute as number) ?? 0,
      conversionsGrowthPct: (kpi.conversionsGrowthPct as number) ?? 0,
      primaryConversionAction: primaryAction?.name as string | undefined,
    };

    const accountType = determineAccountType(config);
    return {
      goalsSection: buildGoalsSection({ ...config, accountType }),
      accountType,
      goalsConfig: { ...config, accountType },
      bron: "client_settings",
      accounttypeIngesteld: accounttypeUitInstellingen(config),
      conversieacties: storedActions.length,
    };
  }

  // Fallback: sop_client_config
  const { data: sc } = await supabase
    .from("sop_client_config")
    .select("*")
    .eq("client_id", clientId)
    .maybeSingle();

  if (sc) {
    const config = {
      cpaTarget: sc.target_cpa ?? 0,
      roasTarget: sc.target_roas ?? 0,
      revenueMode: "absolute" as const,
      conversionsMode: "absolute" as const,
      revenueAbsolute: sc.target_revenue ?? 0,
      revenueGrowthPct: 0,
      conversionsAbsolute: sc.target_conversions ?? 0,
      conversionsGrowthPct: 0,
    };

    const accountType = determineAccountType(config);
    return {
      goalsSection: buildGoalsSection({ ...config, accountType }),
      accountType,
      goalsConfig: { ...config, accountType },
      bron: "sop_client_config",
      accounttypeIngesteld: accounttypeUitInstellingen(config),
      conversieacties: 0,
    };
  }

  // No config at all
  const config = {
    cpaTarget: 0,
    roasTarget: 0,
    revenueMode: "growth" as const,
    conversionsMode: "growth" as const,
    revenueAbsolute: 0,
    revenueGrowthPct: 0,
    conversionsAbsolute: 0,
    conversionsGrowthPct: 0,
  };

  const accountType = determineAccountType(config);
  return {
    goalsSection: buildGoalsSection({ ...config, accountType }),
    accountType,
    goalsConfig: { ...config, accountType },
    bron: "geen",
    accounttypeIngesteld: false,
    conversieacties: 0,
  };
}

// ── Change history fetch + format ───────────────────────────────────────────

interface ChangeHistoryRow {
  change_datetime: string;
  change_type: string;
  campaign_name: string;
  old_value: string;
  new_value: string;
  resource_type: string;
}

export async function fetchChangeHistory(
  supabase: SupabaseClient,
  clientId: string
): Promise<string> {
  const { data } = await supabase
    .from("ads_change_history")
    .select("change_datetime, change_type, campaign_name, old_value, new_value, resource_type")
    .eq("client_id", clientId)
    .gte("change_datetime", daysAgo(60))
    .order("change_datetime", { ascending: false })
    .limit(30);

  const rows = (data ?? []) as ChangeHistoryRow[];

  if (rows.length === 0) {
    return "";
  }

  const lines = rows.map((r) => {
    const date = r.change_datetime?.split("T")[0] ?? "onbekend";
    const campaign = r.campaign_name || "onbekend";
    const type = r.change_type || r.resource_type || "wijziging";
    const oldVal = r.old_value && r.old_value !== '""' ? r.old_value : "-";
    const newVal = r.new_value && r.new_value !== '""' ? r.new_value : "-";
    return `- ${date}: ${type} op ${campaign} — van ${oldVal} naar ${newVal}`;
  });

  return `\n## Recente wijzigingen in dit account (laatste 60 dagen)\n${lines.join("\n")}`;
}

// ── Call OpenRouter + save to sop_analysis_output ───────────────────────────

export interface AnalysisResult {
  clientId: string;
  sopType: string;
  analysisDate: string;
  periodStart: string;
  periodEnd: string;
  model: string;
  tokensUsed: number;
  output: string;
  saved: boolean;
  latencyMs: number;
  retries: number;
}

interface SaveAnalysisOutputSectionInput {
  supabase: SupabaseClient;
  row: {
    client_id: string;
    sop_type: string;
    analysis_date: string;
    period_start: string;
    period_end: string;
    section: string;
    output: string;
    model_used: string;
    tokens_used: number;
    step_number?: number;
    step_name?: string;
    created_at?: string;
  };
  select?: string;
  refreshCreatedAt?: boolean;
}

export function prepareAnalysisOutputSaveRow<T extends SaveAnalysisOutputSectionInput["row"]>(
  row: T,
  refreshCreatedAt = false
): T {
  return (refreshCreatedAt
    ? { ...row, created_at: new Date().toISOString() }
    : row) as T;
}

export async function saveAnalysisOutputSection(opts: SaveAnalysisOutputSectionInput) {
  const row = prepareAnalysisOutputSaveRow(opts.row, opts.refreshCreatedAt);
  const query = opts.supabase
    .from("sop_analysis_output")
    .upsert(row, {
      onConflict: SOP_OUTPUT_CONFLICT_COLUMNS,
      ignoreDuplicates: false,
    });

  if (opts.select) {
    const { data, error } = await query.select(opts.select).maybeSingle();
    return { data, error };
  }

  const { error } = await query;
  return { data: null, error };
}

// ── Run a single pipeline step + save to sop_analysis_output ────────────────

export interface StepResult {
  stepNumber: number;
  stepName: string;
  output: string;
  model: string;
  tokensUsed: number;
  saved: boolean;
  latencyMs: number;
  retries: number;
}

export async function runStep(opts: {
  supabase: SupabaseClient;
  apiKey: string;
  clientId: string;
  sopType: string;
  systemPrompt: string;
  userMessage: string;
  periodStart: string;
  periodEnd: string;
  stepNumber: number;
  stepName: string;
  /** Request JSON mode for structured output steps */
  jsonMode?: boolean;
  /**
   * Plafond voor het ZICHTBARE antwoord, als de standaard van het niveau (model-registratie.ts)
   * te krap is. De redeneerruimte van het model telt de router er zelf bij op. Een hoger plafond
   * kost alleen iets als het model ook echt meer schrijft; een afgekapt antwoord kost de hele
   * aanroep en laat de run mislukken.
   */
  maxTokens?: number;
  /** Optioneel: tilt jsonMode naar echte schema-afdwinging. Zie openrouter-client.ts. */
  jsonSchema?: { name: string; schema: Record<string, unknown> };
  /** W1.1: run-sleutel (jobId) voor de llm_usage-kostenregistratie; zonder runKey wordt niets gelogd. */
  runKey?: string;
  /** W1.1: kanaal voor de kostenregistratie; valt terug op channelFromSopType. */
  channel?: string;
  /**
   * Als gezet (of als de route een vastlegging om de run heeft gezet, lib/eval/vastlegging.ts),
   * gaat de volledige aanroep naar eval_fixtures voor de proefbank. Alleen voor demo-klanten.
   */
  evalCapture?: { fixtureSet: string } | null;
  /** De soort aanroep voor de fixture; de proefbank speelt standaard alleen "step". */
  evalKind?: "step" | "checkpoint" | "repair";
  /** Wat de productiecontrole na deze aanroep nodig heeft, zodat de proefbank hem kan herhalen. */
  evalControle?: Controle | null;
  /**
   * Het niveau van deze stap (licht, midden of zwaar; model-registratie.ts). Verplicht: elke stap
   * kiest zelf hoe zwaar hij is, de router kiest het model. Vroeger viel een stap zonder keuze
   * stil op een standaardketen, en stap 13 kreeg op zijn nummer een ander model.
   */
  niveau: Niveau;
  /**
   * De soort stap, voor een override van de redeneerinstelling in de registratie (STAP_OVERRIDES,
   * standaard uit). Kiest geen model; zonder override of met de schakelaar uit verandert er niets.
   */
  stapInstelling?: StapInstelling;
  /**
   * De valuta van het account (lib/tenancy/klant-valuta.ts). Weggelaten of "EUR": alles byte-gelijk
   * aan vroeger. Anders (ook null = onbekend) gaan de instructies en de invoer door
   * zetPromptInValuta (eurodrempels eruit, valutablok erbij, € naar het eigen teken) en de uitvoer
   * door zetBedragtekensOm, VOOR hij wordt opgeslagen: een maandanalyse van een dollaraccount
   * schreef "€1.573" (8 december 2026).
   */
  valuta?: string | null;
}): Promise<StepResult> {
  const { supabase, apiKey, clientId, sopType, periodStart, periodEnd, stepNumber, stepName, jsonMode, jsonSchema } = opts;
  const inValuta = opts.valuta === undefined ? opts : zetPromptInValuta(opts, opts.valuta);
  const { systemPrompt, userMessage } = inValuta;
  const naarValuta = (tekst: string) => (opts.valuta === undefined ? tekst : zetBedragtekensOm(tekst, opts.valuta));
  const analysisDate = today();

  // Vastleggen voor de proefbank: de VOLLEDIGE aanroep (ook schema, maxTokens, niveau en de
  // controle-invoer) VOOR de call, zodat de fixture er ook is als de call faalt. Mag de run nooit
  // breken; legAanroepVast gooit niet en weigert een echte klant.
  const stepLabel = `${sopType}-step-${stepNumber}-${stepName.toLowerCase().replace(/\s+/g, "-")}`;
  const vastlegging = opts.evalCapture ?? lopendeVastlegging();
  if (vastlegging?.fixtureSet && opts.runKey) {
    const beleid = actiefDatabeleid();
    // Wat er werkelijk draait, ook met een override: de fixture is de nulmeting van de proefbank.
    const [hoofd] = stapKeten(opts.niveau, beleid, opts.stapInstelling, opts.stapInstelling ? actieveStapInstellingen() : []).keten;
    await legAanroepVast(supabase, vastlegging, {
      runKey: opts.runKey,
      step: stepNumber,
      payload: {
        systemPrompt, userMessage, stepName, sopType, jsonMode: jsonMode ?? false, kind: opts.evalKind ?? "step",
        clientId, niveau: opts.niveau, databeleid: beleid,
        model: hoofd.model, redeneren: hoofd.redeneren, ...(hoofd.negeer ? { negeer: hoofd.negeer } : {}),
        maxTokens: opts.maxTokens ?? null, jsonSchema: jsonSchema ?? null, temperature: null, label: stepLabel,
        controle: opts.evalControle ?? null,
      },
    });
  }

  const response = await callNiveau(opts.niveau, {
    apiKey,
    systemPrompt,
    userMessage,
    maxTokens: opts.maxTokens,
    jsonMode,
    jsonSchema,
    label: stepLabel,
    ...(opts.stapInstelling ? { stapInstelling: opts.stapInstelling } : {}),
  });

  if (opts.runKey) {
    void recordUsage(supabase, {
      runKey: opts.runKey,
      clientId,
      channel: opts.channel ?? channelFromSopType(sopType),
      sopType,
      stepLabel: stepName,
      callLabel: stepLabel,
      ...usageUitRespons(response),
    });
  }

  const { error } = await saveAnalysisOutputSection({
    supabase,
    row: {
    client_id: clientId,
    sop_type: sopType,
    analysis_date: analysisDate,
    period_start: periodStart,
    period_end: periodEnd,
    section: stepName,
    output: naarValuta(response.output),
    model_used: response.model,
    tokens_used: response.tokensUsed,
    step_number: stepNumber,
    step_name: stepName,
    },
  });

  return {
    stepNumber,
    stepName,
    output: naarValuta(response.output),
    model: response.model,
    tokensUsed: response.tokensUsed,
    saved: !error,
    latencyMs: response.latencyMs,
    retries: response.retries,
  };
}

// ── Date helpers ────────────────────────────────────────────────────────────

// De datumfuncties staan in lib/reporting-date.ts: een bladmodule zonder afhankelijkheden,
// omdat dit bestand client-settings importeert en dat weer een datum nodig heeft. Hier alleen
// doorgegeven, zodat de bestaande imports uit helpers blijven werken.
export {
  REPORTING_TIMEZONE, fmt, today, addDays, addYears, monthsAgo, daysAgo, analyseNu,
} from "../reporting-date";