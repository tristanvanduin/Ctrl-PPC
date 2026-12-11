/**
 * De initialen in een avatar (visuele ronde 11 december 2026, C17, #39). "GreenTech (demo)" gaf
 * "G(": de eerste letter van het laatste woord, en dat woord was "(demo)". Nu tellen alleen woorden
 * die met een letter of cijfer beginnen, en wat tussen haakjes staat valt eerst weg.
 */
export function initialen(naam: string): string {
  const zonderHaakjes = naam.replace(/\([^)]*\)|\[[^\]]*\]/g, " ");
  const woorden = zonderHaakjes.trim().split(/\s+/).filter((w) => /^[\p{L}\p{N}]/u.test(w));
  if (woorden.length === 0) {
    const eerste = naam.match(/[\p{L}\p{N}]/u);
    return eerste ? eerste[0].toUpperCase() : "•";
  }
  if (woorden.length === 1) return [...woorden[0]].filter((c) => /[\p{L}\p{N}]/u.test(c)).slice(0, 2).join("").toUpperCase();
  return (woorden[0][0] + woorden[woorden.length - 1][0]).toUpperCase();
}
