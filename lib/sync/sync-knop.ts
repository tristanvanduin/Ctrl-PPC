// De handmatige Google-sync: welke HTTP-status de route geeft en wat de knop ervan maakt. Puur.
//
// WAAROM (kettingtest, december 2026, docs/kettingtest.md). POST /api/sync gaf ALTIJD 200 met het
// SyncResult, ook bij status "failed", en de knop keek alleen naar res.ok: een sync die op een
// verlopen token stukliep, werd groen "Gesynchroniseerd". Een onvolledige sync ook.
//   - failed  -> 502 met `error`, de knop rood met de reden;
//   - partial, of een mislukte dataset -> 200, de knop amber "Deels gesynchroniseerd";
//   - anders  -> 200, groen zoals voorheen.
// Het dagquotum van Google (lib/sync/quotum.ts, 8 december 2026) is geen kapotte koppeling en geen
// storing aan onze kant: failed op het quotum is 429 met "quotum op, probeer het na ~09:00"; een
// partial op het quotum blijft 200/amber, met die zin achter de telling.

import { korteTechnischeRegel } from "@/lib/google-db/rustige-fout";

export function syncAntwoordStatus(r: { status: string; quotum?: unknown }): 200 | 429 | 502 {
  if (r.status !== "failed") return 200;
  return r.quotum ? 429 : 502;
}

export interface SyncKnopUitkomst {
  soort: "gelukt" | "deels" | "mislukt";
  tekst: string;
}

export function syncKnopUitkomst(httpOk: boolean, body: unknown): SyncKnopUitkomst {
  const b = (body && typeof body === "object" ? body : {}) as Record<string, unknown>;
  const tekst = (v: unknown): string | null => (typeof v === "string" && v.trim() ? v : null);
  if (!httpOk) return { soort: "mislukt", tekst: tekst(b.error) ?? "Sync mislukt" };
  if (b.status === "failed") return { soort: "mislukt", tekst: tekst(b.errorSummary) ?? "Sync mislukt" };
  const getal = (...v: unknown[]): number => {
    for (const x of v) if (typeof x === "number" && Number.isFinite(x)) return x;
    return 0;
  };
  const succeeded = getal(b.datasetsSucceeded, b.datasets_succeeded);
  const failed = getal(b.datasetsFailed, b.datasets_failed);
  const rows = getal(b.totalRowsWritten, b.total_rows_written);
  const regel = `${succeeded} datasets, ${rows.toLocaleString("nl-NL")} rijen${failed > 0 ? `, ${failed} mislukt` : ""}`;
  const quotum = tekst(b.quotumMelding);
  return { soort: failed > 0 || b.status === "partial" ? "deels" : "gelukt", tekst: quotum ? `${regel}. ${quotum}` : regel };
}

/**
 * Moet een reeks handmatige syncs ("Nu synchroniseren (alle n)") na dit antwoord stoppen? Ja bij een 429
 * (failed op het dagquotum), en ook bij een partial die het quotum halverwege raakte (200 met een
 * `quotumMelding`): de volgende klant zou de 429 krijgen en nog een failed-run schrijven (review 8 december 2026).
 */
export function quotumStoptReeks(httpStatus: number, body: unknown): boolean {
  if (httpStatus === 429) return true;
  const b = (body && typeof body === "object" ? body : {}) as Record<string, unknown>;
  return typeof b.quotumMelding === "string" && b.quotumMelding.trim() !== "";
}

/** Wat een gebruiker (geen platformbeheerder) leest als verversen niet lukt: geen Google-tekst, geen quotum. */
export const SYNC_KNOP_RUSTIG_MISLUKT = "Verversen lukt nu niet. De cijfers blijven staan; probeer het later opnieuw.";

/**
 * De uitkomst van de knop op het dashboard voor wie hem leest (review 444566d, punt 5). De tekst van de route is
 * `error`/`errorSummary` van de sync: daar kan een ruwe Google-melding in staan ("Google Ads API error (429):
 * RESOURCE_EXHAUSTED ..."), en een partial draagt de quotumzin. Besluit eigenaar: een gebruiker ziet geen ruwe
 * Google-fout en geen sync- of quotumstatus. Alleen de platformbeheerder krijgt de technische regel (één regel, zonder
 * JSON: korteTechnischeRegel). Taak 32 (de knop alleen voor platformbeheer) maakt dit voor gebruikers overbodig.
 */
export function syncKnopVoorLezer(u: SyncKnopUitkomst, isPlatform: boolean): SyncKnopUitkomst {
  if (isPlatform) return { soort: u.soort, tekst: korteTechnischeRegel(u.tekst) };
  if (u.soort === "mislukt") return { soort: u.soort, tekst: SYNC_KNOP_RUSTIG_MISLUKT };
  return { soort: u.soort, tekst: u.soort === "deels" ? "Deels ververst." : "Ververst." };
}
