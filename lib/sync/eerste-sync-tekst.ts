// Wat het accountscherm zegt over de automatische eerste synchronisatie (lib/sync/eerste-sync.ts).
// Zonder serverimports, zodat de pagina hem kan laden.

/** De vorm die POST /api/connections/google-ads/accounts teruggeeft als `eersteSync`. */
export interface EersteSyncAntwoord { nu: string[]; nacht: string[] }

/** Leest `eersteSync` uit een antwoord; iets anders (een oudere server) geeft leeg. */
export function leesEersteSync(v: unknown): EersteSyncAntwoord {
  const o = (v && typeof v === "object" ? v : {}) as { nu?: unknown; nacht?: unknown };
  const lijst = (x: unknown) => (Array.isArray(x) ? x.filter((s): s is string => typeof s === "string") : []);
  return { nu: lijst(o.nu), nacht: lijst(o.nacht) };
}

/** De melding; null als er niets automatisch gestart of uitgesteld is. */
export function eersteSyncTekst(nu: number, nacht: number): string | null {
  if (nu <= 0 && nacht <= 0) return null;
  const delen: string[] = [];
  if (nu > 0) {
    delen.push(`De eerste synchronisatie loopt nu op de achtergrond voor ${nu === 1 ? "1 klant" : `${nu} klanten`}, een paar minuten per klant. Je hoeft niets te doen; de cijfers verschijnen vanzelf.`);
  }
  if (nacht > 0) {
    delen.push(`${nacht === 1 ? "1 andere klant volgt" : `${nacht} andere klanten volgen`} in de nachtelijke synchronisatie (05:00 UTC): Google staat per dag maar een beperkt aantal opvragingen toe.`);
  }
  return delen.join(" ");
}
