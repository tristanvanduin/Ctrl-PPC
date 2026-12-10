// Accountnamen opschonen en vergelijken (besluit eigenaar 10 december 2026: "accountnaam (opgeschoond: '{active}
// -', 'Ads account', B.V./Ltd, landcodes; woordvergelijking) = sterk"). Puur.
//
// Een accountnaam is zelden de klantnaam. "{active} - Acme Shop B.V. NL - Ads account" en "Acme Shop" zijn
// hetzelfde; "Acme" en "Acme Shop" misschien. De opschoning haalt weg wat bureaus en platforms erbij zetten, en
// de vergelijking werkt op hele woorden (geen letterafstand: "Bakker" en "Backer" zijn twee bedrijven).

/** Woorden die over het account gaan, niet over het bedrijf. */
const RUISWOORDEN: ReadonlySet<string> = new Set([
  "active", "actief", "inactive", "paused", "ads", "ad", "advertising", "adverteren", "account", "accounts", "advertentieaccount",
  "adaccount", "advertentie", "advertenties", "campaign", "campaigns", "campagne", "campagnes", "meta", "facebook", "fb", "instagram",
  "linkedin", "microsoft", "bing", "google", "mcc", "manager", "client", "klant", "new", "nieuw", "old", "oud", "test",
  "the", "de", "het", "and", "en", "van", "of", "by", "via", "agency", "bureau",
]);

/** Rechtsvormen. */
const RECHTSVORMEN: ReadonlySet<string> = new Set([
  "bv", "b.v", "b.v.", "nv", "n.v", "n.v.", "vof", "v.o.f", "cv", "ltd", "limited", "llc", "inc", "corp", "co", "gmbh", "ag",
  "kg", "ug", "sarl", "sas", "sa", "srl", "spa", "ab", "as", "aps", "oy", "plc", "bvba", "sprl", "eenmanszaak", "holding",
]);

/** Landcodes en landnamen die een bureau achter een accountnaam zet ("Acme NL", "Acme - Belgie"). */
const LANDEN: ReadonlySet<string> = new Set([
  "nl", "be", "de", "fr", "uk", "gb", "us", "es", "it", "at", "ch", "dk", "se", "no", "fi", "pl", "pt", "ie", "lu", "eu",
  "nederland", "netherlands", "belgie", "belgium", "duitsland", "germany", "deutschland", "frankrijk", "france", "spanje",
  "spain", "italie", "italy", "oostenrijk", "austria", "zwitserland", "switzerland", "europe", "europa", "international", "global",
  "benelux", "dach", "nordics",
]);

/** Domeinsuffixen die in een accountnaam staan ("acmeshop.nl"): die laten we vallen, het label blijft. */
const TLD = /\.(nl|be|de|com|eu|net|org|io|co|uk|fr|es|it|shop|store|online|nu)$/;

/**
 * De betekenisvolle woorden van een naam: kleine letters, zonder accenten, zonder sjablonen ("{active}"),
 * leestekens, rechtsvormen, landcodes, ruiswoorden en losse cijfers. Een lege lijst betekent: niets om te
 * vergelijken (en dus geen signaal, niet "ongelijk").
 */
export function naamWoorden(naam: string | null | undefined): string[] {
  if (typeof naam !== "string") return [];
  let s = naam.normalize("NFKD").replace(/[̀-ͯ]/g, "").toLowerCase();
  s = s.replace(/\{[^}]*\}/g, " ").replace(/\([^)]*\)/g, " ");
  const woorden: string[] = [];
  for (const ruw of s.split(/[\s\-_|/,;:+&·•–—]+/)) {
    let w = ruw.replace(/^[^a-z0-9]+|[^a-z0-9.]+$/g, "");
    if (!w) continue;
    if (RECHTSVORMEN.has(w)) continue;
    w = w.replace(TLD, "").replace(/\./g, "");
    if (!w || RECHTSVORMEN.has(w) || LANDEN.has(w) || RUISWOORDEN.has(w)) continue;
    if (/^\d+$/.test(w)) continue;
    if (w.length < 2) continue;
    woorden.push(w);
  }
  return [...new Set(woorden)];
}

/** De naam als één aaneengeschreven sleutel ("acmeshop"), voor "Acme Shop" tegen "acme-shop.nl". */
export function naamSleutel(naam: string | null | undefined): string {
  return naamWoorden(naam).join("");
}

/**
 * Gelijkenis van twee namen in [0, 1]:
 *   1    dezelfde sleutel ("Acme Shop B.V." en "acme-shop.nl - Ads account")
 *   0,8  de een is de ander plus woorden, en de kortste heeft minstens 5 letters ("Acme Shop" in "Acme Shop Outlet")
 *   anders het aandeel gedeelde woorden ten opzichte van de LANGSTE naam (twee namen die één woord delen van drie,
 *        zijn 1/3 gelijk, niet "half").
 * 0 als een van beide geen betekenisvolle woorden heeft.
 */
export function naamGelijkenis(a: string | null | undefined, b: string | null | undefined): number {
  const wa = naamWoorden(a);
  const wb = naamWoorden(b);
  if (wa.length === 0 || wb.length === 0) return 0;
  const sa = wa.join("");
  const sb = wb.join("");
  if (sa === sb) return 1;
  const korte = sa.length <= sb.length ? sa : sb;
  const lange = sa.length <= sb.length ? sb : sa;
  const gedeeld = wa.filter((w) => wb.includes(w)).length;
  const woordAandeel = gedeeld / Math.max(wa.length, wb.length);
  // Alleen als hele woorden het dragen: "acme" in "acmeshop" telt niet als het woord "acme" er niet los in staat.
  const kortWoorden = sa.length <= sb.length ? wa : wb;
  const langWoorden = sa.length <= sb.length ? wb : wa;
  if (korte.length >= 5 && lange.includes(korte) && kortWoorden.every((w) => langWoorden.includes(w))) return Math.max(0.8, woordAandeel);
  return woordAandeel;
}

/**
 * Of een merknaam bij een andere merknaam past: dezelfde sleutel, of (vanaf 5 letters) de een bevat de ander als
 * aaneengeschreven sleutel. "Acme Shop" (Meta-pagina) past bij "acmeshop" (het label van acmeshop.nl).
 */
export function merkPast(a: string | null | undefined, b: string | null | undefined): boolean {
  const sa = naamSleutel(a);
  const sb = naamSleutel(b);
  if (!sa || !sb) return false;
  if (sa === sb) return true;
  const korte = sa.length <= sb.length ? sa : sb;
  const lange = sa.length <= sb.length ? sb : sa;
  return korte.length >= 5 && lange.startsWith(korte);
}
