/**
 * Conversies in de weergave: één regel voor de hele app (visuele ronde 11 december 2026, C15, #47).
 *
 * "561,6" stond naast "2.379" op dezelfde pagina, en "501,3" in de geo-totalen. Conversies zijn
 * fractioneel (toegeschreven), maar een decimaal is alleen informatief bij kleine aantallen:
 * onder 10 met hoogstens één decimaal, vanaf 10 een heel getal.
 */
export const CONVERSIES_HEEL_VANAF = 10;

export function formatConversies(n: number | null | undefined): string {
  if (n == null || !Number.isFinite(n)) return "—";
  const decimalen = Math.abs(n) < CONVERSIES_HEEL_VANAF ? 1 : 0;
  return new Intl.NumberFormat("nl-NL", { maximumFractionDigits: decimalen }).format(n);
}
