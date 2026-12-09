// Bedragen in de valuta van de klant.
//
// Aanleiding (8 december 2026, eerste maandanalyse en Second Opinion op een echt account): bij
// Meubelvoorbeeld.com, een Amerikaans account dat in USD rekent, stond elk bedrag in euro. "€1.573
// over twee maanden", "omzet €3.860,86 vs. target €831", "Zoekpartners: €... spend", en daarbovenop
// sectorbenchmarks in euro ("CPA ... sector mediaan €20") naast meubelorders van 1.350 tot 10.000
// dollar. De sync sloeg geen valuta op, de Google-client viel terug op "EUR", en het euroteken stond
// hard in de prompt, de audit en de PDF's. Beide juryrapporten noemden het als reden waarom het
// rapport niet naar een klant kon.
//
// De regels, op één plek:
// - De valuta komt van het advertentieaccount (customer.currency_code, lib/tenancy/klant-valuta.ts).
// - Onbekend is `null`, en dan staat er GEEN valutateken: 1.250, niet €1.250. Nooit "EUR" raden.
// - EUR blijft byte-gelijk aan hoe het was: de demo en elke euroklant zien geen verschil.
// - Benchmarks en drempels die in euro zijn vastgesteld gelden niet voor een ander account; die
//   gaan eruit, met de reden erbij (zetPromptInValuta, haalSectorBenchmarkRijen).

/**
 * De codes die als valutawoord in tekst herkend worden ("1.650 USD", "USD 1.650"). Alleen voor het
 * LEZEN van bedragen in modeltekst (de cijferpoorten); opmaken kan elke ISO-code.
 */
const VALUTACODES = "EUR|USD|GBP|CHF|CAD|AUD|NZD|SEK|NOK|DKK|PLN|CZK|HUF|JPY|ZAR|BRL|MXN|INR|SGD|HKD";

/**
 * Regexbron: een valutateken of -code VOOR een bedrag. "€", "US$", "$", "£", "¥", "USD", "EUR".
 * Voor de cijferpoorten: een bedrag in dollars is een bedrag, geen los aantal. Gebruik als deel van
 * een groter patroon; de bron heeft zelf geen vangende groep.
 */
export const BEDRAGTEKEN_BRON = String.raw`(?:€|(?:US|CA|AU|NZ|HK|SG|C|A)?\$|£|¥|\b(?:${VALUTACODES})\b)`;

/** Regexbron: een valutawoord NA een bedrag ("1.650 euro", "1.650 USD", "1.650 dollar"). */
export const BEDRAGWOORD_NA_BRON = String.raw`(?:euro\b|€|\$|£|\bdollars?\b|\b(?:${VALUTACODES})\b)`;

/** Regexbron: het teken alleen, zonder codes, voor plekken die nu `€` als losse klasse hebben. */
export const BEDRAGTEKEN_KORT_BRON = String.raw`(?:€|\$|£|¥)`;

/** Een ISO 4217-code van drie hoofdletters, of null. Alles wat daar niet op lijkt is onbekend. */
export function normaliseerValuta(waarde: unknown): string | null {
  if (typeof waarde !== "string") return null;
  const code = waarde.trim().toUpperCase();
  if (!/^[A-Z]{3}$/.test(code)) return null;
  try {
    new Intl.NumberFormat("nl-NL", { style: "currency", currency: code });
    return code;
  } catch {
    return null;
  }
}

/** Is dit euro? Alleen een bekende "EUR" telt; onbekend is uitdrukkelijk NIET euro. */
export function isEuro(valuta: string | null | undefined): boolean {
  return valuta === "EUR";
}

/** Het teken zoals het Nederlands het schrijft: "€", "US$", "£", "CHF". Onbekend: "". */
export function valutaTeken(valuta: string | null | undefined): string {
  const code = normaliseerValuta(valuta);
  if (!code) return "";
  if (code === "EUR") return "€";
  const deel = new Intl.NumberFormat("nl-NL", { style: "currency", currency: code })
    .formatToParts(1)
    .find((p) => p.type === "currency");
  return deel?.value ?? code;
}

/**
 * Een bedrag in de valuta van de klant: formatBedrag(1250, "USD") = "US$ 1.250", met "EUR" = "€ 1.250"
 * (gelijk aan formatCurrency), en met null = "1.250": zonder teken, want een geraden teken is erger
 * dan geen. Niet-eindig: "—".
 */
export function formatBedrag(
  waarde: number,
  valuta: string | null | undefined,
  opties: { decimalen?: number } = {},
): string {
  if (!Number.isFinite(waarde)) return "—";
  const decimalen = opties.decimalen ?? 0;
  const code = normaliseerValuta(valuta);
  if (!code) {
    return new Intl.NumberFormat("nl-NL", { minimumFractionDigits: decimalen, maximumFractionDigits: decimalen }).format(waarde);
  }
  return new Intl.NumberFormat("nl-NL", {
    style: "currency",
    currency: code,
    minimumFractionDigits: decimalen,
    maximumFractionDigits: decimalen,
  }).format(waarde);
}

/**
 * Het teken direct voor een al opgemaakte waarde, zoals de prompts dat altijd deden (`€${v}`): met
 * EUR byte-gelijk aan vroeger, met USD "US$128", met onbekend alleen "128".
 */
export function metValutateken(waarde: number | string, valuta: string | null | undefined): string {
  return `${valutaTeken(valuta)}${waarde}`;
}

/**
 * Zet de euronotatie in een tekst om naar de valuta van de klant. Voor tekst die de bedragen van de
 * klant bevat maar met een vast euroteken is geschreven: een prompt, modeluitvoer, een samengesteld
 * rapport. De getallen zelf zijn al in de valuta van het account (de sync haalt ze zo op); alleen de
 * notatie klopte niet.
 *
 * - EUR: de tekst ongewijzigd.
 * - Een andere valuta: "€" wordt het eigen teken, "EUR" en "euro('s)" worden de code.
 * - Onbekend: het teken en het woord verdwijnen; het getal blijft staan.
 *
 * Gebruik dit NIET op tekst waarin een bedrag echt in euro is vastgesteld (een sectorbenchmark,
 * een vaste drempel): die moet eerst weg, anders staat er een eurowaarde met een dollarteken.
 */
export function zetBedragtekensOm(tekst: string, valuta: string | null | undefined): string {
  if (isEuro(valuta)) return tekst;
  const code = normaliseerValuta(valuta);
  if (!tekst) return tekst;
  if (!code) {
    return tekst
      .replace(/€\s?/g, "")
      .replace(/\bEUR\b\s?/g, "")
      .replace(/\s?\beuro(?:'s)?\b/gi, "");
  }
  const teken = valutaTeken(code);
  return tekst
    .replace(/€/g, teken)
    .replace(/\bEUR\b/g, code)
    .replace(/\beuro(?:'s)?\b/gi, code);
}

/** Zelfde als zetBedragtekensOm, op elke tekst in een object of lijst (voor een gestructureerde uitvoer). */
export function zetBedragtekensOmDiep<T>(waarde: T, valuta: string | null | undefined): T {
  if (isEuro(valuta)) return waarde;
  const om = (w: unknown): unknown => {
    if (typeof w === "string") return zetBedragtekensOm(w, valuta);
    if (Array.isArray(w)) return w.map(om);
    if (w && typeof w === "object" && Object.getPrototypeOf(w) === Object.prototype) {
      // Adressen en sleutels blijven: "…/euro/logo.png" is geen bedrag.
      return Object.fromEntries(Object.entries(w as Record<string, unknown>).map(([k, v]) => [k, /url$/i.test(k) || /^id$|_id$|Id$|key$|Key$/.test(k) ? v : om(v)]));
    }
    return w;
  };
  return om(waarde) as T;
}

/** De markering waarmee een eurodrempel in een instructie vervangen wordt (zie zetPromptInValuta). */
export const EURODREMPEL_WEG = "[eurodrempel weggelaten]";

/**
 * Het valutablok voor de instructies van een analyse. Leeg voor EUR (de prompt blijft dan
 * byte-gelijk); anders de valuta, hoe bedragen te schrijven, en waarom de eurobenchmarks en
 * -drempels er niet staan.
 */
export function valutaInstructie(valuta: string | null | undefined): string {
  if (isEuro(valuta)) return "";
  const code = normaliseerValuta(valuta);
  const weg = `Sectorbenchmarks en vaste drempels die in euro zijn vastgesteld, zijn uit deze instructies en de invoer weggelaten (gemarkeerd als ${EURODREMPEL_WEG}): ze gelden niet voor dit account. Beoordeel bedragen alleen tegen de eigen historie en de doelen van de klant, en noem geen eurobedrag als norm.`;
  if (!code) {
    return `## Valuta
De valuta van dit advertentieaccount is onbekend. Schrijf bedragen zonder valutateken (dus 1.250, zonder euro- of dollarteken ervoor) en noem geen valuta. ${weg}`;
  }
  const teken = valutaTeken(code);
  return `## Valuta
Alle bedragen in deze analyse zijn in ${code}, de valuta van het advertentieaccount. Schrijf elk bedrag met ${teken} (bijvoorbeeld ${teken}1.250), nooit met het euroteken en nooit in euro's. ${weg}`;
}

/**
 * De AOV-grens in euro uit een sectornaam: "E-commerce (mid ticket, AOV €50-€250)" wordt
 * "E-commerce (mid ticket)". Die grens is in euro vastgesteld; omgezet zou er "AOV US$50-US$250"
 * staan, een eurogrens met een dollarteken.
 */
function zonderAovGrens(tekst: string): string {
  return tekst.replace(/,?\s?AOV\s?(?:[<>≤≥]\s?)?€\s?\d[\d.,]*(?:\s?[-–]\s?€\s?\d[\d.,]*)?/g, "");
}

/**
 * Een stapaanroep in de valuta van de klant: het valutablok achteraan de instructies, de vaste
 * eurodrempels in de instructies ("bij >€10 spend") eruit, en daarna elk euroteken omgezet.
 *
 * Alleen in de INSTRUCTIES worden drempels gemaskeerd. In de invoer staan de cijfers van de klant
 * en de drempels die de code zelf op die cijfers toepaste ("spend < €100" bij een campagne onder de
 * volumedrempel): dat is een beschrijving van wat er gebeurde, in de valuta van het account.
 */
export function zetPromptInValuta(
  aanroep: { systemPrompt: string; userMessage: string },
  valuta: string | null | undefined,
): { systemPrompt: string; userMessage: string } {
  if (isEuro(valuta)) return aanroep;
  const gemaskeerd = zonderAovGrens(aanroep.systemPrompt).replace(/([<>≤≥]\s?)€\s?\d[\d.,]*/g, `$1${EURODREMPEL_WEG}`);
  return {
    systemPrompt: `${zetBedragtekensOm(gemaskeerd, valuta)}\n\n${valutaInstructie(valuta)}`,
    userMessage: zetBedragtekensOm(zonderAovGrens(aanroep.userMessage), valuta),
  };
}
