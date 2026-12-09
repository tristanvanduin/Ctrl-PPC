/**
 * Koppen en beschrijvingen van een advertentie, defensief gelezen.
 *
 * De sync schrijft ze als `JSON.stringify(cr.headlines)` in een jsonb-kolom (lib/sync/orchestrator.ts,
 * ads_creative_performance). In de database staat dan een jsonb-STRING, geen array: op
 * Meubelvoorbeeld.com gaf `jsonb_typeof(headlines)` 'string' voor alle 168 rijen. De evaluator deed
 * `headlines.length` en telde zo TEKENS in plaats van koppen; elke advertentie had er "10+", en #20
 * zei "168 RSA's, allemaal met 10+ headlines en 3+ descriptions" terwijl er 48 onvolledig waren.
 *
 * Het schrijven in de sync blijft hier ongemoeid (dat vraagt een datamigratie van de bestaande
 * rijen); deze functie leest beide vormen: een echte array (demo, live-pad) en een string met JSON.
 */
export function leesTekstLijst(waarde: unknown): string[] | null {
  let lijst: unknown = waarde;
  if (typeof lijst === "string") {
    try {
      lijst = JSON.parse(lijst);
    } catch {
      return null;
    }
  }
  if (!Array.isArray(lijst)) return null;
  return lijst
    .map((x) => (typeof x === "string" ? x : x && typeof x === "object" && typeof (x as { text?: unknown }).text === "string" ? (x as { text: string }).text : null))
    .filter((x): x is string => x !== null && x.trim().length > 0);
}
