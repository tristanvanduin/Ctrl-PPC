// De serverkant van lib/google-db/rustige-fout.ts: loggen, het antwoord bouwen en de AI-budgetgrens melden.
import { logger } from "@/lib/logger";
import { getAuthUser } from "@/lib/auth/server";
import { getSupabaseAdmin } from "@/lib/supabase-admin";
import { ALGEMENE_MELDING, antwoordStatus, herkenFout, rustigFoutLichaam } from "./rustige-fout";
import { AI_BUDGET_EVENT, aiBudgetDedupeSleutel } from "./ai-budget-melding";
import { DataLaagFout } from "@/lib/analysis/db-veilig";

export interface RustigFoutOpties {
  /** Weet de route of de aanroeper platformbeheerder is? Dan geen tweede sessielezing. */
  isPlatform?: boolean;
  /** De zin voor een onbekende fout; standaard de algemene. Een bekend geval (herkenFout) gaat voor. */
  zin?: string;
  /** Extra velden in het antwoord (bijvoorbeeld `partial: true`), nooit een foutmelding. */
  extra?: Record<string, unknown>;
}

/**
 * Log de fout volledig (met de bron) en geef de gebruiker de rustige zin; een platformbeheerder ook de korte
 * regel. Een bekend geval krijgt zijn eigen code, zin en status (ai_budget 503, rate_limit 429, time_out 504,
 * google_quotum 503), maar alleen in plaats van de algemene 500 (antwoordStatus): een status die de route
 * bewust kiest (een 409 met `partial: true`, een 502) blijft staan. Bij het AI-budget komt er ook een melding
 * voor de platformbeheerder (alerts_log, één per UTC-dag; de meldingenbel en Beheer lezen hem via /api/admin/datastand).
 */
export async function rustigFoutAntwoord(bron: string, err: unknown, status = 500, opties: RustigFoutOpties = {}): Promise<Response> {
  logger.error(`[${bron}] ${ruweTekst(err)}`);
  const herkend = herkenFout(err);
  if (herkend?.code === "ai_budget") await meldAiBudget(bron);
  const isPlatform = opties.isPlatform ?? ((await draagtCronGeheim()) || (await getAuthUser().catch(() => null))?.isPlatform === true);
  const lichaam = rustigFoutLichaam(err, isPlatform, opties.zin ?? ALGEMENE_MELDING);
  return Response.json({ ...(opties.extra ?? {}), ...lichaam }, { status: antwoordStatus(status, herkend) });
}

/**
 * DataLaagFout (lib/analysis/db-veilig.ts) -> het rustige antwoord, met de databron in de log; al het andere:
 * null (de route handelt het zelf af). Gebruik in het catch-blok van de route, vóór de generieke afhandeling.
 * Dezelfde regels als rustigFoutAntwoord: de status van een bekend geval (een statement timeout is een 504), en
 * een platformbeheerder krijgt de korte regel (zonder `isPlatform` leest hij de sessie). Een DataLaagFout komt
 * uit een databasequery en is nooit het AI-budget; de melding daarvoor loopt toch mee.
 */
export async function dataFoutAntwoord(e: unknown, isPlatform?: boolean): Promise<Response | null> {
  if (!(e instanceof DataLaagFout)) return null;
  return rustigFoutAntwoord(`databron ${e.context}`, e, 500, { isPlatform });
}

/**
 * Draagt dit verzoek het CRON_SECRET (de cron die een analyse-route aanroept, lib/scheduler/sop-cron-stappen.ts)?
 * Dan is de aanroeper het platform zelf en krijgt hij de korte technische regel, zodat het resultaat van de
 * cron zegt waarom iets mislukte. Buiten een verzoek (een test, een script): false.
 */
async function draagtCronGeheim(): Promise<boolean> {
  const geheim = process.env.CRON_SECRET;
  if (!geheim) return false;
  try {
    const { headers } = await import("next/headers");
    return (await headers()).get("authorization") === `Bearer ${geheim}`;
  } catch {
    return false;
  }
}

/** De volledige melding, alleen voor de log. */
function ruweTekst(err: unknown): string {
  if (err instanceof Error) return err.stack ?? err.message;
  if (typeof err === "string") return err;
  try { return JSON.stringify(err); } catch { return String(err); }
}

/**
 * Schrijft één rij in alerts_log per UTC-dag dat het AI-budget van het platform bereikt is (geen migratie:
 * alerts_log is vrije tekst, migratie 004). Faalt zacht: een melding mag nooit een antwoord breken.
 */
export async function meldAiBudget(bron: string, nu: Date = new Date()): Promise<void> {
  try {
    const sb = getSupabaseAdmin();
    if (!sb) return;
    const sleutel = aiBudgetDedupeSleutel(nu);
    const { data } = await sb.from("alerts_log").select("id").eq("dedupe_key", sleutel).limit(1);
    if (Array.isArray(data) && data.length > 0) return;
    await sb.from("alerts_log").insert({ client_id: null, event_type: AI_BUDGET_EVENT, dedupe_key: sleutel, sent_at: nu.toISOString() });
    logger.warn(`[ai-budget] het AI-budget van het platform is bereikt (eerst gezien in ${bron})`);
  } catch (e) {
    logger.warn(`[ai-budget] melding niet vastgelegd: ${e instanceof Error ? e.message : String(e)}`);
  }
}
