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
 * Of een merknaam bij een andere merknaam past: dezelfde sleutel ("Acme Shop" en "acmeshop"), of de kortste is in
 * HELE WOORDEN bevat in de langste en heeft minstens 5 letters ("Acme Shop" in "Acme Shop Outlet"). Geen voorvoegsel
 * op letters: "Bakker" past niet bij "Bakkerij De Vries" (review 10 december 2026).
 */
export function merkPast(a: string | null | undefined, b: string | null | undefined): boolean {
  const wa = naamWoorden(a);
  const wb = naamWoorden(b);
  const sa = wa.join("");
  const sb = wb.join("");
  if (!sa || !sb) return false;
  if (sa === sb) return true;
  const [kortW, langW] = sa.length <= sb.length ? [wa, wb] : [wb, wa];
  if (kortW.join("").length < 5) return false;
  // De woorden van de kortste staan als aaneengesloten reeks in de langste.
  for (let i = 0; i + kortW.length <= langW.length; i++) {
    if (kortW.every((w, j) => langW[i + j] === w)) return true;
  }
  return false;
}

// ── Landen in een naam ──────────────────────────────────────────────────────
//
// "Acme BE" en "Acme NL" zijn na de opschoning allebei "acme": de landcode valt weg, en dat is goed voor de
// gelijkenis, maar het land zelf is een signaal (review 10 december 2026, tweeling NL/BE). naamLanden haalt het land
// eruit. Een tweeletterige code telt alleen in HOOFDLETTERS ("NL", niet "de" in "Bakkerij de Vries" of "De Vries");
// een landnaam ("Belgie", "Germany") in elke schrijfwijze. Regio's (EU, Benelux, DACH, international) zijn geen land.

const LANDCODE: Readonly<Record<string, string>> = {
  NL: "nl", BE: "be", DE: "de", FR: "fr", UK: "gb", GB: "gb", US: "us", ES: "es", IT: "it", AT: "at", CH: "ch",
  DK: "dk", SE: "se", NO: "no", FI: "fi", PL: "pl", PT: "pt", IE: "ie", LU: "lu",
};
const LANDNAAM: Readonly<Record<string, string>> = {
  nederland: "nl", netherlands: "nl", holland: "nl", belgie: "be", belgium: "be", belgique: "be", vlaanderen: "be",
  duitsland: "de", germany: "de", deutschland: "de", frankrijk: "fr", france: "fr", spanje: "es", spain: "es", espana: "es",
  italie: "it", italy: "it", italia: "it", oostenrijk: "at", austria: "at", osterreich: "at", zwitserland: "ch", switzerland: "ch",
  schweiz: "ch", denemarken: "dk", denmark: "dk", zweden: "se", sweden: "se", noorwegen: "no", norway: "no", finland: "fi",
  polen: "pl", poland: "pl", portugal: "pt", ierland: "ie", ireland: "ie", luxemburg: "lu", luxembourg: "lu",
};
/** Landcodes van een topleveldomein (".nl", ".co.uk"); .com, .eu en dergelijke zeggen niets over het land. */
const TLD_LAND: Readonly<Record<string, string>> = {
  nl: "nl", be: "be", de: "de", fr: "fr", uk: "gb", es: "es", it: "it", at: "at", ch: "ch", dk: "dk", se: "se", no: "no",
  fi: "fi", pl: "pl", pt: "pt", ie: "ie", lu: "lu",
};

/** De landen die een naam noemt (kleine ISO-achtige codes: nl, be, gb, ...). */
export function naamLanden(naam: string | null | undefined): Set<string> {
  const uit = new Set<string>();
  if (typeof naam !== "string") return uit;
  const s = naam.normalize("NFKD").replace(/[\u0300-\u036f]/g, "").replace(/\{[^}]*\}/g, " ");
  // Een naam helemaal in hoofdletters ("BAKKERIJ DE VRIES") zegt niets met hoofdletters: daar telt een code alleen als
  // LAATSTE woord van een deel van de naam ("ACME NL", "ACME - NL - ADS"), niet midden in de naam (tweede controle,
  // punt 6: "DE" in "BAKKERIJ DE VRIES" werd Duitsland).
  const alleenHoofdletters = /[A-Z]/.test(s) && !/[a-z]/.test(s);
  for (const deel of s.split(/[\-_|/,;:+&·•–—()[\]]+/)) {
    const woorden = deel.split(/[\s.]+/).filter(Boolean);
    woorden.forEach((ruw, i) => {
      const codeTelt = !alleenHoofdletters || i === woorden.length - 1;
      if (codeTelt && LANDCODE[ruw] && ruw === ruw.toUpperCase()) uit.add(LANDCODE[ruw]);
      const n = LANDNAAM[ruw.toLowerCase()];
      if (n) uit.add(n);
    });
  }
  return uit;
}

/** Het land van een domein uit zijn topleveldomein, of null ("acme.com", "acme.eu"). */
export function domeinLand(domein: string | null | undefined): string | null {
  if (typeof domein !== "string" || !domein.includes(".")) return null;
  return TLD_LAND[domein.split(".").pop()!.toLowerCase()] ?? null;
}
