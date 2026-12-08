// Het dagquotum van de Google Ads API: herkennen, melden, en wanneer de nachtsync draait.
//
// WAAROM (8 december 2026). Een handmatige nachtsync om 21:33 UTC, na twee handmatige syncs en een
// cronronde over 29 accounts eerder die dag, liep na drie accounts vast op
//
//   Google Ads API error (429): RESOURCE_EXHAUSTED quotaError.RESOURCE_EXHAUSTED: Too many requests.
//   Retry in 37583 seconds.
//
// en de andere 26 accounts draaiden toch allemaal door: 26 failed-runs, elk met dezelfde 429, en een
// statusrij per klant die "laatste sync mislukt" zei alsof er iets met de koppeling was.
//
// DE BRON. Het quotum hoort bij het Cloud-project, niet bij een bureau of een klantaccount: "API access
// levels are now managed per Google Cloud project", Explorer 2.880 operaties per dag voor productie-
// accounts, voor alle bureaus samen (developers.google.com/google-ads/api/docs/api-policy/access-levels,
// gelezen 8 december 2026; zie ook lib/sync/eerste-sync.ts). Google noemt de wachttijd zelf in de
// melding ("Retry in N seconds"; in de GoogleAdsFailure staat hij ook als QuotaErrorDetails.retry_delay,
// developers.google.com/google-ads/api/reference/rpc/v23/QuotaErrorDetails).
//
// WANNEER HET WEER KAN: twee bronnen die niet hetzelfde zeggen. De pagina hierboven zegt '"Per day" is
// based on a sliding 24 hour time period'. Google's eigen Retry-After op 8 december zei iets anders:
// 37.583 s na 21:33 UTC is precies 08:00 UTC, middernacht Pacific (PST), terwijl het eerste verkeer van
// die dag pas om 18:00 UTC kwam (bij een glijdend venster was dat ~18:00 UTC de volgende dag geweest).
// Wij volgen wat Google in de melding zegt: de tekst voor de mens rekent de tijd uit de wachttijd
// (quotumMelding), en alleen zonder wachttijd valt hij terug op ~09:00 Nederlandse tijd (08:00 UTC in de
// winter; middernacht Pacific is in de zomer 07:00 UTC, dus ook dan 09:00 in Nederland). Het schema van
// de nachtsync (08:15 UTC) staat na die reset; is het venster echt glijdend, dan scheelt het niet, want
// de nachtsync is dan het eerste grote verbruik na een rustige nacht.
//
// WAT ER NU GEBEURT.
//   - De nachtsync draait om 08:15 UTC (NACHTSYNC_SCHEMA, vercel.json), NA de reset. Om 05:00 UTC kon
//     het quotum van de vorige dag nog op zijn, met drie uur te gaan.
//   - Raakt een sync het dagquotum, dan start de cron geen nieuwe klant meer (lib/sync/cron-google.ts).
//     De klanten die niet meer starten krijgen GEEN sync_runs-rij, wel een statusrij QUOTUM_OP (niet
//     vers), en het cronantwoord zegt het in één zin; de log krijgt één regel.
//   - Een klant die halverwege zijn sync het quotum raakt, blijft partial: wat binnenkwam is binnen.
//     Een klant waarvan niets binnenkwam, heeft last_sync_status QUOTUM_OP in plaats van failed.
//   - De handmatige knop (POST /api/sync) antwoordt 429 met "quotum op, probeer het na ~09:00", en de
//     eerste-sync-stroom start na een quotumfout geen volgende klant (lib/sync/eerste-sync.ts).
//   - Een 429 is GEEN toegangsfout (lib/sync/toegangsfout.ts): de bureaukoppeling blijft staan.
//
// NIET het dagquotum van het project, en dus geen reden om de nacht te stoppen (die klant faalt of is
// partial zoals bij elke andere fout):
//   - quotaError.RESOURCE_TEMPORARILY_EXHAUSTED en EXCESSIVE_SHORT_TERM_QUERY_RESOURCE_CONSUMPTION: "Too
//     many requests in a short amount of time" (developers.google.com/google-ads/api/reference/rpc/v23/
//     QuotaErrorEnum.QuotaError);
//   - een quotum met rate_scope ACCOUNT (QuotaErrorDetails, lib/api/google-ads-fout.ts zet hem als
//     "[quotum: ACCOUNT ...]" in de melding): dat gaat over één klantaccount. Google noemt er een
//     voorbeeld van bij de PMax-zoektermcategorieën: "You may get a RESOURCE_EXHAUSTED error if you use
//     campaign_search_term_insight too often on an account" (developers.google.com/google-ads/api/
//     performance-max/campaign-criterion-reporting). Daarom telt de orchestrator die dataset ook niet
//     mee voor de quotumstop (lib/sync/orchestrator.ts).

import type { SupabaseClient } from "@supabase/supabase-js";
import { logger } from "@/lib/logger";

/** Het schema van /api/sync/cron in vercel.json: 08:15 UTC, na de reset van het dagquotum (zie de kop). */
export const NACHTSYNC_SCHEMA = "15 8 * * *";

/** De waarde in client_sync_status.last_sync_status: de sync kon niet (verder) door het dagquotum.
 *  Geen CHECK op die kolom (zie TOEGANG_VERLOPEN in lib/sync/toegangsfout.ts), dus geen migratie. */
export const QUOTUM_OP = "quotum_op";

/** Wat de mens leest als de melding geen wachttijd noemt. Middernacht Pacific = 09:00 in Nederland. */
export const QUOTUM_WEER_VANAF = "~09:00 Nederlandse tijd";

/** "HH:MM" in Amsterdam, voor de tekst aan de mens. */
function amsterdamsUur(ms: number): string {
  return new Intl.DateTimeFormat("nl-NL", { timeZone: "Europe/Amsterdam", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(new Date(ms));
}

export interface Dagquotum {
  /** Wat Google vraagt te wachten, in seconden; null als de melding het niet zegt. */
  retrySeconden: number | null;
}

const KORT_QUOTUM = /RESOURCE_TEMPORARILY_EXHAUSTED|EXCESSIVE_SHORT_TERM_QUERY_RESOURCE_CONSUMPTION/;
const ACCOUNT_QUOTUM = /\[quotum: ACCOUNT\b/;
const QUOTUM = /quotaError\.RESOURCE_EXHAUSTED\b|Google Ads API error \((?:stream )?429\)|\bRESOURCE_EXHAUSTED\b/;

/**
 * Is deze melding het DAGquotum van Google Ads? Op onze eigen meldingen (lib/api/google-ads-fout.ts zet
 * de HTTP-status, de gRPC-status en de errorCode vooraan), net als lib/sync/toegangsfout.ts.
 */
export function dagquotumOp(melding: string | null | undefined): Dagquotum | null {
  const m = String(melding ?? "");
  if (!m.trim() || !QUOTUM.test(m) || KORT_QUOTUM.test(m) || ACCOUNT_QUOTUM.test(m)) return null;
  const retry = /Retry in (\d+) seconds?/i.exec(m) ?? /\bretry (\d+)(?:\.\d+)?s\b/.exec(m) ?? /retryDelay"?\s*:\s*"(\d+)(?:\.\d+)?s"/.exec(m);
  return { retrySeconden: retry ? Number(retry[1]) : null };
}

/** De eerste dagquotumfout uit een reeks meldingen, of null. */
export function eersteDagquotum(meldingen: readonly string[]): Dagquotum | null {
  for (const m of meldingen) {
    const q = dagquotumOp(m);
    if (q) return q;
  }
  return null;
}

/** "Google vraagt 37583 s te wachten (tot ca. 08:00 UTC)", of leeg zonder wachttijd. */
export function wachtTekst(q: Dagquotum, nuMs: number = Date.now()): string {
  if (q.retrySeconden === null) return "";
  const tot = new Date(nuMs + q.retrySeconden * 1000).toISOString().slice(11, 16);
  return `Google vraagt ${q.retrySeconden} s te wachten (tot ca. ${tot} UTC)`;
}

/** De melding voor de knop en de eerste sync: geen kapotte koppeling, maar wachten tot de reset. */
export function quotumMelding(q: Dagquotum, nuMs: number = Date.now()): string {
  const wanneer = q.retrySeconden === null ? QUOTUM_WEER_VANAF : `ca. ${amsterdamsUur(nuMs + q.retrySeconden * 1000)} Nederlandse tijd`;
  const wacht = wachtTekst(q, nuMs);
  return `Het dagquotum van de Google Ads API is op (geldt voor het hele platform, de koppeling is in orde). ` +
    `Probeer het na ${wanneer} opnieuw${wacht ? `; ${wacht}` : ""}.`;
}

/** De ene zin in het cronantwoord en de log. */
export function cronQuotumZin(uitgesteld: number, q: Dagquotum, nuMs: number = Date.now()): string {
  const basis = `quotum op, ${uitgesteld} ${uitgesteld === 1 ? "klant" : "klanten"} uitgesteld tot de volgende run`;
  if (q.retrySeconden === null) return basis;
  const tot = new Date(nuMs + q.retrySeconden * 1000).toISOString().slice(11, 16);
  return `${basis}, Google vraagt ${q.retrySeconden} s (tot ca. ${tot} UTC)`;
}

/**
 * De statusrij van de klanten die de cron door het quotum niet meer startte: QUOTUM_OP en "stale",
 * zodat niets ze als vers leest (lib/sync/badge-toestand.ts, lib/sync/freshness.ts). last_sync_at en
 * last_successful_sync_at blijven staan: er heeft geen run gedraaid (zoals noteerNietGekoppeld).
 */
export async function noteerQuotumUitgesteld(
  supabase: SupabaseClient,
  clientIds: readonly string[],
): Promise<{ ok: boolean; fout: string | null }> {
  if (clientIds.length === 0) return { ok: true, fout: null };
  const nu = new Date().toISOString();
  const rijen = [...new Set(clientIds)].map((client_id) => ({ client_id, last_sync_status: QUOTUM_OP, freshness_status: "stale", updated_at: nu }));
  const res = await supabase.from("client_sync_status").upsert(rijen, { onConflict: "client_id" });
  if (res.error) {
    logger.error(`[sync-quotum] client_sync_status '${QUOTUM_OP}' niet geschreven (${rijen.length} klanten): ${res.error.message}`);
    return { ok: false, fout: res.error.message };
  }
  return { ok: true, fout: null };
}
