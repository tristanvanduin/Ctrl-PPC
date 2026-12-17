// Het dagquotum van Google Ads herkennen, puur (geen serverimports): gedeeld door lib/sync/quotum.ts en de
// herkenning van lib/google-db/rustige-fout.ts, die ook in de browser draait. Eén regel voor beide, zodat een
// fout niet op twee plekken anders gelezen wordt.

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

