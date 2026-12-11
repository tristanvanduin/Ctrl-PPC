// De LEGE DATUM van de Google Ads API. Een tijdstempel die Google niet kent, komt niet leeg terug maar als het begin
// van de Unix-tijd in de tijdzone van het account: "1969-12-31 18:00:00" (Chicago), "1970-01-01 01:00:00" (Amsterdam).
// Op 11 december 2026 stonden zo alle 29 conversieacties van een account op 1969-12-31 en las de meetdiagnose dat als
// "de tag stuurt al meer dan dertig dagen niets (gemeten)", terwijl die acties die maand tachtig conversies telden
// (jury maandrun, fout b). Wat vóór GELDIG_VANAF ligt, is daarom geen datum maar onbekend.
//
// Zuiver. Getest in lib/sync/__lege_datum_test.ts.

/** Een datum vóór dit jaar is de lege waarde van de API, geen meting (Google Ads bestaat sinds 2000). */
export const GELDIG_VANAF_JAAR = 2000;

/**
 * Een tijdstempel van Google ("YYYY-MM-DD HH:MM:SS" of ISO) als tekst, of null als hij leeg, onleesbaar of de lege
 * waarde van de API is (vóór GELDIG_VANAF_JAAR).
 */
export function geldigMomentOfNull(t: unknown): string | null {
  if (t === null || t === undefined) return null;
  const s = String(t).trim();
  if (!s) return null;
  const jaar = Number(/^(\d{4})-\d{2}-\d{2}/.exec(s)?.[1]);
  if (!Number.isFinite(jaar) || jaar < GELDIG_VANAF_JAAR) return null;
  return s;
}
