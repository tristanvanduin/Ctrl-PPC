import type { SupabaseClient } from "@supabase/supabase-js";
import { schattingsprijzenUsd, type Databeleid, type Niveau } from "./model-registratie";
import type { OpenRouterResponse, BeslisRespons } from "./openrouter-client";
import { logger } from "@/lib/logger";

// =====================================================================
// STATUS (bijgewerkt 2026-08-15, fase 2 docs/MASTERPLAN.md): GEWIRED EN LIVE.
//
// resolveTargets/checkTargetPlausibility/buildConfiguredTargetsBlock/targetActualsFromMonthly
// worden aangeroepen in app/api/analysis/monthly/route.ts en zijn sinds migratie 082 de ENIGE
// bron voor cpa/roas-targets in die route (kpi_targets is daar losgelaten). recordUsage/
// buildUsageRow/computeCallCost draaien al langer live in 9 analyseroutes en de chat-route.
//
// client_targets heeft vandaag alleen rijen voor de drie klanten die een niet-lege
// client_settings.kpi_targets hadden op het moment van migratie 082 (zie de kop van die
// migratie) -- elke andere klant krijgt hier terecht {} terug, niet een gok.
//
// Nog NIET overgezet: de overige lezers van kpi_targets (admin/kwaliteitspoorten, biweekly,
// bid-strategy, meta-briefing, budget-allocation, geo-clone, event-pacing) en de niet-cpa/roas
// velden van kpi_targets (revenueMode, conversionsMode, revenueAbsolute, revenueGrowthPct,
// conversionsAbsolute, conversionsGrowthPct) -- die laatste hebben geen client_targets-
// equivalent en zijn geen kandidaat voor deze tabel in haar huidige vorm.
// =====================================================================
// ============================================================
// O2: targets-resolutie, plausibiliteitsguard en LLM-kosten (pure kern)
// ------------------------------------------------------------
// Lost de twee O2-problemen op in deterministische, testbare vorm:
// 1. Verkeerde of nul-targets leidden tot onzin-analyse ("1275 procent boven
//    target"). resolveTargets levert de juiste target per maand en laat nul-
//    targets weg, zodat er nooit meer tegen 0 wordt vergeleken; de plausibiliteits-
//    guard schreeuwt als een target structureel niet klopt.
// 2. LLM-verbruik werd gemeten maar nergens tot kosten opgeteld. computeCallCost
//    en sumRunCost doen dat, met null voor modellen zonder bekende prijs (eerlijk).
//
// No-go's afgedwongen: nooit vergelijken met of delen door target 0; prijzen op
// EEN plek; geen kostenschatting voor modellen zonder prijs.
// ============================================================

// ── 4b. Target-resolutie ────────────────────────────────────────────────────

export interface TargetRow {
  channel: string;
  metric: string;
  targetValue: number;
  validFrom: string; // ISO datum, eerste van de maand
  validTo: string | null;
}

// Parseert een ISO-datum (YYYY-MM of YYYY-MM-DD) naar een UTC-timestamp voor een
// betrouwbare vergelijking. Null bij een ongeldig formaat, zodat een foute datum
// nooit stil tot een verkeerde vergelijking leidt.
function parseISODate(s: string): number | null {
  if (typeof s !== "string") return null;
  const t = s.trim();
  let iso: string;
  if (/^\d{4}-\d{2}$/.test(t)) iso = t + "-01";
  else if (/^\d{4}-\d{2}-\d{2}/.test(t)) iso = t.slice(0, 10);
  else return null;
  const ms = Date.parse(iso + "T00:00:00Z");
  return Number.isNaN(ms) ? null : ms;
}

/**
 * Kiest per metric de geldige target voor de geanalyseerde maand: channel-match,
 * valid_from kleiner of gelijk aan de maand, valid_to null of groter of gelijk.
 * Bij overlap wint de laatste valid_from. Nul-targets en ongeldige datums worden
 * weggelaten, zodat de consument expliciet "geen target ingesteld" krijgt in plaats
 * van tegen 0 of tegen een verkeerd geparste datum te vergelijken.
 */
export function resolveTargets(rows: TargetRow[], channel: string, month: string): Record<string, number> {
  const monthT = parseISODate(month);
  if (monthT == null) return {}; // ongeldige maand: geen oordeel
  const best = new Map<string, { row: TargetRow; fromT: number }>();
  for (const r of rows) {
    if (r.channel !== channel) continue;
    const fromT = parseISODate(r.validFrom);
    if (fromT == null || fromT > monthT) continue; // ongeldige of nog niet geldige from
    if (r.validTo != null) {
      const toT = parseISODate(r.validTo);
      if (toT != null && toT < monthT) continue; // afgesloten voor deze maand
    }
    const cur = best.get(r.metric);
    if (!cur || fromT > cur.fromT) best.set(r.metric, { row: r, fromT });
  }
  const out: Record<string, number> = {};
  for (const [metric, { row }] of best) {
    if (row.targetValue !== 0 && Number.isFinite(row.targetValue)) out[metric] = row.targetValue;
  }
  return out;
}

// ── 4c. Plausibiliteitsguard ────────────────────────────────────────────────

const IMPLAUSIBLE_FACTOR = 5; // meer dan 5x afwijking, beide richtingen

/**
 * Flagt een target dat in twee opeenvolgende afgesloten maanden meer dan 5x van
 * de realisatie afwijkt (beide richtingen). Een maand is niet genoeg; de afwijking
 * moet in beide maanden bestaan. De analyse gaat door, maar de flag dwingt af dat
 * stap 1 herijking benoemt in plaats van procenten-theater.
 */
export function checkTargetPlausibility(
  metric: string,
  target: number,
  lastTwoMonthsActual: [number, number]
): { implausible: boolean; detail?: string } {
  if (!(target > 0)) return { implausible: false }; // zonder geldig target geen oordeel
  const deviates = (actual: number): boolean => {
    if (!(actual > 0)) return false;
    return actual / target > IMPLAUSIBLE_FACTOR || target / actual > IMPLAUSIBLE_FACTOR;
  };
  const [m1, m2] = lastTwoMonthsActual;
  if (deviates(m1) && deviates(m2)) {
    return {
      implausible: true,
      detail: `target lijkt niet realistisch geconfigureerd voor ${metric}: target ${target}, realisatie ${m1} en ${m2} in de laatste twee maanden; bespreek herijking`,
    };
  }
  return { implausible: false };
}

// ── 4e. LLM-kosten ──────────────────────────────────────────────────────────

// ── PRIJZEN: ALLEEN NOG EEN SCHATTING VOORAF ────────────────────────────────
//
// Sinds de modelregistratie (model-registratie.ts, december 2026) komt wat een aanroep KOST uit de
// OpenRouter-respons zelf (usage.cost), en dat bedrag gaat in llm_usage.cost_eur met
// kosten_bron = 'openrouter'. Deze tabel is nog maar voor twee dingen:
//
//   1. de schatting VOORAF van het uitgavenplafond (uitgavenplafond.ts): wat een call die nog
//      moet gebeuren naar verwachting kost;
//   2. de terugval als een respons geen usage.cost meldt (de directe Gemini-route buiten
//      OpenRouter); die rij krijgt kosten_bron = 'schatting'.
//
// De prijzen staan per model in de registratie, in dollar; hier alleen omgerekend. Een model dat
// niet in de registratie staat, heeft geen schatting (null), en dat is eerlijker dan een gok.
//
// De oude tabel rekende het model van het middenniveau tegen zijn flex-prijs, terwijl de aanroep
// geen serviceniveau kiest en dus de standaardprijs (twee keer zo hoog) betaalt: het plafond
// onderschatte dat deel met factor twee. De registratie noemt nu de standaardprijs.

/**
 * Dollar naar euro. Eén plek, met de datum erbij, want een koers zonder datum is over een half
 * jaar niet van een vergissing te onderscheiden. Geldt ook voor usage.cost (OpenRouter-credits
 * zijn dollars).
 */
export const USD_PER_EUR = 1.08; // stand 2026-08-05
const eur = (usdPer1M: number) => Math.round((usdPer1M / USD_PER_EUR) * 10000) / 10000;

/** SCHATTING vooraf, euro per miljoen tokens, per model uit de registratie. Niet de afrekening. */
export const MODEL_PRICES: Record<string, { inputPer1M: number; outputPer1M: number }> = Object.fromEntries(
  Object.entries(schattingsprijzenUsd()).map(([model, p]) => [model, { inputPer1M: eur(p.in), outputPer1M: eur(p.uit) }])
);

/**
 * Deel van de normale invoerprijs dat een gecachte prompttoken kost. Gemini rekent impliciet
 * gecachte invoer af tegen een kwart van het normale tarief. Staat hier als aparte constante
 * zodat hij met de prijstabel mee bijgewerkt kan worden.
 */
export const CACHED_INPUT_FACTOR = 0.25;

/**
 * Berekent de kosten van een call in euro. Null als het model geen bekende prijs
 * heeft; dat is eerlijker dan een schatting. Afgerond op zes decimalen (zie buildUsageRow).
 *
 * `cachedPromptTokens` is het deel van `promptTokens` dat de provider uit zijn cache haalde en
 * goedkoper afrekent. Zonder dat onderscheid wordt een run met een goed werkende cache even
 * duur gerapporteerd als een run zonder, en is aan de cijfers niet te zien of het gedeelde
 * promptbegin nog intact is.
 */
export function computeCallCost(
  model: string,
  promptTokens: number,
  completionTokens: number,
  prices: Record<string, { inputPer1M: number; outputPer1M: number }> = MODEL_PRICES,
  cachedPromptTokens = 0
): number | null {
  const p = prices[model];
  if (!p) return null;
  // Meer gecacht dan verstuurd kan niet; bij een rare melding van de provider liever de
  // veilige kant op dan een negatief aantal volle tokens.
  const gecacht = Math.max(0, Math.min(cachedPromptTokens, promptTokens));
  const vol = promptTokens - gecacht;
  const cost =
    (vol / 1_000_000) * p.inputPer1M +
    (gecacht / 1_000_000) * p.inputPer1M * CACHED_INPUT_FACTOR +
    (completionTokens / 1_000_000) * p.outputPer1M;
  return Math.round(cost * 1_000_000) / 1_000_000;
}

export interface UsageRecord {
  model: string;
  promptTokens: number;
  completionTokens: number;
  costEur: number | null;
}

/**
 * Telt het verbruik van een run op: totale kosten (alleen van calls met bekende
 * prijs), tokens, aantal calls, en hoeveel calls geen prijs hadden. Het aantal
 * unpriced calls maakt expliciet dat een totaal partieel kan zijn.
 */
export function sumRunCost(records: UsageRecord[]): {
  totalEur: number;
  tokens: number;
  calls: number;
  unpricedCalls: number;
} {
  let totalEur = 0;
  let tokens = 0;
  let unpricedCalls = 0;
  for (const r of records) {
    tokens += (r.promptTokens || 0) + (r.completionTokens || 0);
    if (r.costEur == null) unpricedCalls++;
    else totalEur += r.costEur;
  }
  return { totalEur: Math.round(totalEur * 10000) / 10000, tokens, calls: records.length, unpricedCalls };
}


// ── W1.1-wiring (O2): de adapters die de kern aan de pipeline knopen ──

// Bepaalt de plausibiliteit van de goals-targets (kpi_targets) tegen de laatste twee
// afgesloten maanden uit ads_account_monthly. Google-vorm: CPA = cost/conversions,
// ROAS = conversions_value/cost. Geeft null bij minder dan twee maanden of zonder target,
// zodat de aanroeper niets hoeft te doen. De detail-tekst komt uit checkTargetPlausibility
// en stuurt op herijking in plaats van het als performance te lezen.
export function goalsPlausibilityFromMonthly(
  goals: { cpaTarget?: number; roasTarget?: number },
  rows: Array<{ month?: string; cost?: number; conversions?: number; conversions_value?: number }>
): { target_implausible: boolean; detail?: string } | null {
  const sorted = [...rows]
    .filter((r) => r.month)
    .sort((a, b) => String(a.month).localeCompare(String(b.month)));
  if (sorted.length < 2) return null;
  const [prev, last] = sorted.slice(-2);

  const cpaOf = (r: typeof last): number => {
    const conversions = Number(r.conversions ?? 0);
    return conversions > 0 ? Number(r.cost ?? 0) / conversions : 0;
  };
  const roasOf = (r: typeof last): number => {
    const cost = Number(r.cost ?? 0);
    return cost > 0 ? Number(r.conversions_value ?? 0) / cost : 0;
  };

  const details: string[] = [];
  if (goals.cpaTarget && goals.cpaTarget > 0) {
    const check = checkTargetPlausibility("CPA", goals.cpaTarget, [
      Math.round(cpaOf(last) * 100) / 100,
      Math.round(cpaOf(prev) * 100) / 100,
    ]);
    if (check.implausible && check.detail) details.push(check.detail);
  }
  if (goals.roasTarget && goals.roasTarget > 0) {
    const check = checkTargetPlausibility("ROAS", goals.roasTarget, [
      Math.round(roasOf(last) * 100) / 100,
      Math.round(roasOf(prev) * 100) / 100,
    ]);
    if (check.implausible && check.detail) details.push(check.detail);
  }
  if (details.length === 0) return { target_implausible: false };
  return { target_implausible: true, detail: details.join("; ") };
}

// Leidt het kanaal af uit de sopType, voor de channel-kolom in llm_usage.
export function channelFromSopType(sopType: string): string | null {
  if (sopType === "meta_monthly") return "meta_ads";
  if (sopType === "linkedin_monthly") return "linkedin_ads";
  if (sopType === "monthly" || sopType === "weekly" || sopType === "biweekly") return "google_ads";
  return null;
}

// Bouwt de llm_usage-rij exact conform migratie 003. Puur en los testbaar; cost_eur is
// null bij een model zonder bekende prijs, wat een partieel totaal expliciet maakt.
/**
 * De kolommen die migratie 113 toevoegt. Zolang die niet gedraaid is, schrijft recordUsage zonder
 * deze kolommen (zie daar); de werkelijke kosten staan dan wel al in cost_eur.
 */
export const KOLOMMEN_MIGRATIE_113 = ["niveau", "databeleid", "aanbieder", "duur_ms", "kosten_bron", "cost_usd"] as const;

/** Haalt de kolommen van migratie 113 uit een rij. */
export function zonderKolommen113(rij: Record<string, unknown>): Record<string, unknown> {
  const uit = { ...rij };
  for (const k of KOLOMMEN_MIGRATIE_113) delete uit[k];
  return uit;
}

/**
 * Herkent de fout van PostgREST als een kolom niet bestaat (PGRST204, "Could not find the 'x'
 * column of 'llm_usage' in the schema cache") of van Postgres zelf (42703).
 */
export function isOntbrekendeKolom(fout: { code?: string; message?: string } | null | undefined): boolean {
  if (!fout) return false;
  if (fout.code === "PGRST204" || fout.code === "42703") return true;
  return /column .* (does not exist|of .* in the schema cache)|could not find the .* column/i.test(fout.message ?? "");
}

/**
 * Het bedrag van een llm_usage-rij in euro: cost_usd (exact, migratie 113) omgerekend als die
 * gevuld is, anders cost_eur, anders null. Eén plek voor het beheer en het plafond.
 */
export function bedragEurVanRij(r: { cost_eur?: number | string | null; cost_usd?: number | string | null }): number | null {
  const getal = (v: number | string | null | undefined): number | null => {
    if (v == null || v === "") return null;
    const n = Number(v);
    return Number.isFinite(n) ? n : null;
  };
  const usd = getal(r.cost_usd);
  if (usd != null) return usd / USD_PER_EUR;
  return getal(r.cost_eur);
}

/**
 * De velden van een respons die in llm_usage horen. Eén plek, zodat een aanroeper die logt niet
 * zelf hoeft te weten welke velden de werkelijke kosten, de aanbieder en het niveau dragen.
 */
export function usageUitRespons(r: OpenRouterResponse): {
  model: string; promptTokens: number; completionTokens: number; cachedPromptTokens: number;
  kostenUsd: number | null; aanbieder: string | null; niveau: Niveau | null; databeleid: Databeleid | null; duurMs: number;
} {
  return {
    model: r.model,
    promptTokens: r.promptTokens ?? 0,
    completionTokens: r.completionTokens ?? 0,
    cachedPromptTokens: r.cachedPromptTokens ?? 0,
    kostenUsd: r.kostenUsd ?? null,
    aanbieder: r.aanbieder ?? null,
    niveau: r.niveau ?? null,
    databeleid: r.databeleid ?? null,
    duurMs: r.latencyMs ?? 0,
  };
}

/**
 * Hetzelfde voor een beslissing (het beslisniveau, model-registratie.ts). `niveau` blijft LEEG:
 * llm_usage heeft de check llm_usage_niveau_check (migratie 113) op licht, midden en zwaar, en een
 * rij met "beslissen" zou de insert laten falen. recordUsage slikt die fout, dus dan verdween het
 * verbruik stil. Herkenbaar is de rij aan callLabel "beslissen" (zet de aanroeper) en het model.
 * Wil je het niveau als kolom: eerst een migratie die de check verruimt, dan hier invullen.
 */
export function usageUitBeslissing(r: BeslisRespons): ReturnType<typeof usageUitRespons> {
  return {
    model: r.model,
    promptTokens: r.promptTokens,
    completionTokens: r.completionTokens,
    cachedPromptTokens: r.cachedPromptTokens,
    kostenUsd: r.kostenUsd,
    aanbieder: r.aanbieder,
    niveau: null,
    databeleid: r.databeleid ?? null,
    duurMs: r.latencyMs,
  };
}

export function buildUsageRow(input: {
  runKey: string;
  clientId?: string | null;
  /**
   * Het bureau waaraan deze call toegerekend wordt (migratie 061).
   *
   * Zonder dit veld is verbruik alleen per klant te bepalen en nooit per bureau -- en een
   * creditmodel is per definitie een saldo per bureau. Nullable, want een platformbrede call
   * heeft geen bureau; zie de kop van de migratie voor waarom dat geen NOT NULL mag worden.
   */
  agencyId?: string | null;
  channel?: string | null;
  sopType?: string | null;
  stepLabel?: string | null;
  callLabel?: string | null;
  model: string;
  promptTokens: number;
  completionTokens: number;
  /** Deel van promptTokens dat uit de providercache kwam. Telt mee in de prijs én als kolom. */
  cachedPromptTokens?: number;
  /** Wat OpenRouter afrekende (usage.cost, dollar). Ontbreekt het, dan geldt de schatting. */
  kostenUsd?: number | null;
  aanbieder?: string | null;
  niveau?: Niveau | null;
  databeleid?: Databeleid | null;
  duurMs?: number | null;
}): Record<string, unknown> {
  const werkelijk = typeof input.kostenUsd === "number" && Number.isFinite(input.kostenUsd) && input.kostenUsd >= 0;
  return {
    run_key: input.runKey,
    client_id: input.clientId ?? null,
    agency_id: input.agencyId ?? null,
    channel: input.channel ?? null,
    sop_type: input.sopType ?? null,
    step_label: input.stepLabel ?? null,
    call_label: input.callLabel ?? null,
    model: input.model,
    prompt_tokens: input.promptTokens,
    completion_tokens: input.completionTokens,
    // ── DEZE KOLOM WERD WEGGEGOOID ────────────────────────────────────────────
    //
    // Hier stond dat llm_usage geen kolom voor gecachte tokens heeft en dat de migratie
    // "klaarstaat" in scripts/pending-migration-cached-tokens.sql. Die migratie is op
    // 28 juli 2026 gedraaid (staat zo in schema_migrations), maar de code is nooit
    // bijgetrokken -- dus is bij elke call sindsdien het aantal gecachte tokens verdwenen.
    //
    // Waarom dat telt: de korting zit al in cost_eur, dus aan de kosten zie je niet of de cache
    // werkte. Breekt een wijziging het gedeelde promptbegin, dan gaat er niets kapot en wordt
    // alleen alles weer vol afgerekend. Dat is precies het soort stille verslechtering waar dit
    // getal voor bedoeld was.
    cached_prompt_tokens: Math.max(0, Math.min(input.cachedPromptTokens ?? 0, input.promptTokens)),
    // De werkelijke kosten uit de respons als die er zijn; anders de schatting uit de prijstabel,
    // en dan zegt kosten_bron dat.
    // Zes decimalen: een goedkope aanroep is een fractie van een cent, en op vier decimalen werd
    // die tot de helft scheef of nul. De kolom is numeric(10,4) tot migratie 113 hem verbreedt;
    // daarom tellen het beheer en het plafond cost_usd waar die gevuld is (bedragEurVanRij).
    cost_eur: werkelijk
      ? Math.round((input.kostenUsd! / USD_PER_EUR) * 1_000_000) / 1_000_000
      : computeCallCost(input.model, input.promptTokens, input.completionTokens, MODEL_PRICES, input.cachedPromptTokens ?? 0),
    // Kolommen van migratie 113.
    cost_usd: werkelijk ? Math.round(input.kostenUsd! * 1_000_000) / 1_000_000 : null,
    kosten_bron: werkelijk ? "openrouter" : "schatting",
    niveau: input.niveau ?? null,
    databeleid: input.databeleid ?? null,
    aanbieder: input.aanbieder ?? null,
    duur_ms: typeof input.duurMs === "number" && Number.isFinite(input.duurMs) ? Math.round(input.duurMs) : null,
  };
}

// =====================================================================
// LIVE-ONGETEST: de insert is pas tegen de gemigreerde llm_usage-tabel (003) te
// verifieren. Fire-and-forget bij ontwerp: een logging-fout mag nooit een analyse breken.
// =====================================================================
/**
 * clientId → agency_id, met een cache voor de duur van het proces.
 *
 * ── WAAROM DE OPZOEKING HIER STAAT EN NIET BIJ DE AANROEPER ────────────────
 *
 * recordUsage wordt op twee plekken aangeroepen: de chat-route (die het bureau al kent) en
 * runAnalysisStep (die alleen een clientId heeft). De keuze was: elke aanroeper het bureau laten
 * meegeven, of het hier oplossen als het ontbreekt. Dat tweede, omdat de eerste variant betekent
 * dat een derde aanroepplaats het stilzwijgend kan vergeten -- en dan staat er een null in een
 * kolom waar de facturatie op leunt, zonder dat iets dat meldt.
 *
 * De cache maakt er één query per klant per proces van. Een klant verhuist niet van bureau
 * binnen de levensduur van een serverproces; gebeurt dat toch, dan is de rij hoogstens tot de
 * volgende koude start aan het oude bureau toegerekend.
 *
 * Bij een fout: null. Zie de kop van migratie 061 voor waarom dat mag.
 */
const bureauCache = new Map<string, string | null>();

export async function bureauVanKlant(
  supabase: SupabaseClient,
  clientId: string | null | undefined
): Promise<string | null> {
  if (!clientId) return null;
  const gecacht = bureauCache.get(clientId);
  if (gecacht !== undefined) return gecacht;
  try {
    const { data } = await supabase
      .from("accounts").select("agency_id").eq("client_id", clientId).maybeSingle();
    const id = (data?.agency_id as string | undefined) ?? null;
    bureauCache.set(clientId, id);
    return id;
  } catch {
    // Niet cachen bij een fout: een tijdelijke storing mag niet betekenen dat deze klant tot de
    // volgende herstart als bureauloos geboekt wordt.
    return null;
  }
}

// Gezet zodra een insert struikelt over een ontbrekende kolom van migratie 113: daarna schrijft
// dit proces meteen zonder die kolommen, in plaats van elke call twee inserts te doen.
let kolommen113Ontbreken = false;

/** Alleen voor tests: zet de onthouden stand van migratie 113 terug. */
export function vergeetKolommen113(): void {
  kolommen113Ontbreken = false;
}

export async function recordUsage(
  supabase: SupabaseClient,
  input: Parameters<typeof buildUsageRow>[0]
): Promise<void> {
  try {
    const agencyId = input.agencyId ?? await bureauVanKlant(supabase, input.clientId);
    const rij = buildUsageRow({ ...input, agencyId });
    if (kolommen113Ontbreken) {
      await supabase.from("llm_usage").insert(zonderKolommen113(rij));
      return;
    }
    const { error } = await supabase.from("llm_usage").insert(rij);
    if (error && isOntbrekendeKolom(error)) {
      // Migratie 113 is nog niet gedraaid. De rij gaat er alsnog in, met de werkelijke kosten in
      // cost_eur; alleen niveau, aanbieder, duur en de bron van het bedrag ontbreken dan.
      kolommen113Ontbreken = true;
      logger.warn("[llm_usage] kolommen van migratie 113 ontbreken; verbruik wordt zonder niveau, aanbieder en duur geschreven.");
      await supabase.from("llm_usage").insert(zonderKolommen113(rij));
    } else if (error?.code === "23514") {
      // Een waarde die een check van migratie 113 weigert (niveau, databeleid, kosten_bron): de rij
      // alsnog schrijven zonder die kolommen. Anders ging het bedrag stil verloren, en dat telt in
      // het plafond. Niet onthouden: de volgende rij heeft gewoon geldige waarden.
      logger.warn(`[llm_usage] check geweigerd (${error.message}); deze rij zonder niveau, aanbieder en duur geschreven.`);
      await supabase.from("llm_usage").insert(zonderKolommen113(rij));
    }
  } catch {
    // bewust stil: kostenregistratie is nooit een breekpunt voor de analyse
  }
}


// ── W1.1c: ingestelde targets (client_targets) in de stap-1-context ──

// Berekent per metric de actuals van de laatste twee afgesloten maanden uit de
// ads_account_monthly-rijen, als [laatste, voorlaatste]. Null bij minder dan twee maanden.
export function targetActualsFromMonthly(
  rows: Array<{ month?: string; cost?: number; conversions?: number; conversions_value?: number }>
): Record<string, [number, number]> | null {
  const sorted = [...rows]
    .filter((r) => r.month)
    .sort((a, b) => String(a.month).localeCompare(String(b.month)));
  if (sorted.length < 2) return null;
  const [prev, last] = sorted.slice(-2);
  const r2 = (v: number): number => Math.round(v * 100) / 100;
  const of = (r: typeof last): Record<string, number> => {
    const cost = Number(r.cost ?? 0);
    const conversions = Number(r.conversions ?? 0);
    const value = Number(r.conversions_value ?? 0);
    return {
      cpa: conversions > 0 ? r2(cost / conversions) : 0,
      roas: cost > 0 ? r2(value / cost) : 0,
      conversions,
      spend: r2(cost),
      conversion_value: r2(value),
    };
  };
  const l = of(last);
  const p = of(prev);
  const out: Record<string, [number, number]> = {};
  for (const metric of Object.keys(l)) out[metric] = [l[metric], p[metric]];
  return out;
}

// Bouwt het context-blok voor ingestelde targets, UITSLUITEND uit de resolved set
// (no-go: nooit kpiTargets bijmengen in dit pad). Null zonder targets, zodat een klant
// zonder client_targets geen enkele gedragswijziging krijgt. Per target met bekende
// realisatie een plausibiliteitstoets; anyImplausible stuurt de QA-red-flag.
export function buildConfiguredTargetsBlock(
  resolved: Record<string, number>,
  actuals: Record<string, [number, number]> | null
): { text: string; anyImplausible: boolean } | null {
  const metrics = Object.keys(resolved).filter((m) => resolved[m] > 0);
  if (metrics.length === 0) return null;
  const label: Record<string, string> = {
    cpa: "CPA", roas: "ROAS", cpl: "CPL",
    conversions: "Conversies", spend: "Spend", conversion_value: "Conversiewaarde",
  };
  const lines = ["## Ingestelde targets (client_targets, geldig voor deze maand)"];
  let anyImplausible = false;
  for (const metric of metrics) {
    const naam = label[metric] ?? metric;
    let regel = `- ${naam}-target: ${resolved[metric]}`;
    const act = actuals?.[metric];
    if (act) {
      regel += ` (realisatie laatste twee maanden: ${act[0]} en ${act[1]})`;
      const check = checkTargetPlausibility(naam, resolved[metric], act);
      if (check.implausible && check.detail) {
        anyImplausible = true;
        lines.push(regel);
        lines.push(`  LET OP: ${check.detail}`);
        continue;
      }
    }
    lines.push(regel);
  }
  return { text: lines.join("\n"), anyImplausible };
}
