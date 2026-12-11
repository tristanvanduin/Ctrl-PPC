// Datums, op een plek, zonder afhankelijkheden.
//
// Bewust een bladmodule: lib/analysis/helpers.ts importeert client-settings, dat weer een
// datum nodig heeft. Zou "vandaag" in helpers staan, dan ontstond er een cyclus. Alles
// hieronder is puur rekenwerk, dus dit bestand importeert niets.
//
// TWEE VERSCHILLENDE DINGEN, BEWUST UIT ELKAAR GEHOUDEN
//
// 1. KALENDERREKENEN (addDays, addYears): puur rekenen met datumstrings. Daar komt geen
//    tijdzone aan te pas — "1 januari plus 90 dagen" is overal dezelfde vraag. Het gaat via
//    Date.UTC, niet omdat UTC de juiste zone is maar omdat het de enige is zonder zomertijd,
//    en dus de enige waarin dag 32 van januari altijd 1 februari is. Wie hier lokale setters
//    gebruikt, mengt twee tijdlijnen en verliest een dag zodra een venster een zomertijdgrens
//    kruist — dat was 587 van de 7.056 gecontroleerde combinaties over drie jaar.
//
// 2. "WAT IS VANDAAG" (today, monthsAgo, daysAgo): dat is wél een tijdzonevraag, en het
//    antwoord is altijd Amsterdam. Er wordt niet buiten Amsterdam gerapporteerd, en Google Ads
//    levert zijn datums in de tijdzone van het account. De serverprocessen draaien in UTC, en
//    dat is precies het probleem: om 00:30 Amsterdamse tijd op 1 augustus zegt UTC nog 31 juli,
//    waardoor monthsAgo(0) op 2026-07-01 uitkomt in plaats van 2026-08-01 — een hele MAAND
//    ernaast, elke nacht tussen middernacht en 02:00. Tot 8 december 2026 viel de dagsync daar vlak
//    na (05:00 UTC); daarna om 08:15 UTC, en sinds 11 december 2026 per accounttijdzone 01:00-03:00 lokaal
//    (lib/sync/nacht-tijdzone.ts; de sync rekent zijn eigen einddatum in die tijdzone), maar handmatige syncs en analyses kunnen nog steeds in dat venster vallen.
//
// DE DAGBRON VAN DE TERUGTEST
//
// Een terugtest (lib/terugtest/, docs/terugtest.md) draait een analyse alsof het een eerdere dag
// is. Die run heeft awaits, dus `opDag` (alleen synchroon) kan hem niet dragen. Daarom kan er een
// dagbron worden geregistreerd (`zetDagBron`): lib/terugtest/context.ts doet dat bij het laden, met
// een AsyncLocalStorage per verzoek. Dit bestand blijft daarmee importloos (het gaat ook naar de
// browser). Volgorde in `today()`: eerst `opDag`, dan de dagbron, dan de klok. Buiten een terugtest
// geeft de dagbron null en verandert er niets; `analyseNu()` is dan letterlijk `new Date()`.

export const REPORTING_TIMEZONE = "Europe/Amsterdam";

export function fmt(d: Date): string {
  return d.toISOString().split("T")[0];
}

/**
 * De huidige kalenderdatum in Amsterdam, ongeacht waar het proces draait.
 *
 * en-CA levert YYYY-MM-DD; dat is de kortste weg naar een datum in een andere zone zonder een
 * eigen offsettabel die bij de volgende zomertijdregeling achterloopt.
 */
export function today(): string {
  if (vasteDag !== null) return vasteDag;
  const bron = dagBron?.();
  if (bron) return bron;
  return new Intl.DateTimeFormat("en-CA", { timeZone: REPORTING_TIMEZONE }).format(new Date());
}

// De dag die `opDag` vastzet, of null: dan is het de klok.
let vasteDag: string | null = null;

// De dagbron van een lopende terugtest (zie de kop), of null.
let dagBron: (() => string | null) | null = null;

/** Registreer de dagbron van de terugtest. Alleen lib/terugtest/context.ts roept dit aan. */
export function zetDagBron(f: (() => string | null) | null): void {
  dagBron = f;
}

/**
 * Het moment waarop een analyse "nu" draait. Buiten een terugtest `new Date()`. Binnen een terugtest
 * met peildatum P: P om 06:00 UTC (07:00 of 08:00 in Amsterdam). Dan geven `fmt()`, de UTC-datum en
 * de Amsterdamse datum allemaal P, en `getMonth()` de maand van P. (Dit stond er ook om "na de dagsync
 * van 05:00"; die draaide sinds 8 december 2026 om 08:15 UTC en sinds 11 december per accounttijdzone. De terugtest leest de data niet op het
 * synctijdstip maar op de grenzen van lib/terugtest (P 00:00 Amsterdam), dus het uur blijft 06:00.)
 *
 * Voor de plekken die met een Date rekenen (vensters van 60 dagen, 12 maanden, de lopende maand).
 */
export function analyseNu(): Date {
  const bron = vasteDag === null ? dagBron?.() : null;
  return bron ? new Date(`${bron}T06:00:00Z`) : new Date();
}

/**
 * Middernacht van `dag` in Amsterdam, als ISO-tijdstempel met offset: "2026-03-02T00:00:00+01:00".
 * De offset is +01:00 of +02:00; welke, beslist Intl (zonder eigen zomertijdtabel). Middernacht valt
 * altijd buiten het omschakeluur (02:00/03:00), dus er is precies één kandidaat die klopt.
 */
export function dagBeginInAmsterdam(dag: string): string {
  const d = dag.slice(0, 10);
  const uur = new Intl.DateTimeFormat("en-GB", { timeZone: REPORTING_TIMEZONE, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", hourCycle: "h23" });
  for (const offset of ["+01:00", "+02:00"]) {
    const kandidaat = `${d}T00:00:00${offset}`;
    const delen = Object.fromEntries(uur.formatToParts(new Date(kandidaat)).map((p) => [p.type, p.value]));
    if (`${delen.year}-${delen.month}-${delen.day}` === d && delen.hour === "00") return kandidaat;
  }
  return `${d}T00:00:00+01:00`;
}

/**
 * Reken `f` uit alsof het vandaag `dag` is, en geef de uitkomst terug.
 *
 * Voor de kerncijfers die de server al in de HTML zet (components/dashboard/band-uit-zaad.tsx):
 * de browser moet bij het hydrateren byte voor byte dezelfde tekst renderen. Vlak na middernacht
 * op de laatste dag van een maand zegt de klok van de browser al een andere maand dan die van de
 * server een paar honderd milliseconden eerder, en dan schuift het venster van de presets
 * (lastCompleteMonth) en geeft React een hydratiefout. Met de dag van de server rekenen beide
 * hetzelfde.
 *
 * ALLEEN SYNCHROON. `f` mag niets afwachten: de dag staat op moduleniveau, en op de server lopen
 * verzoeken door elkaar zodra er een await tussen zit. Zonder await kan er niets tussendoor, en
 * `finally` zet de klok terug, ook als `f` gooit. Geneste aanroepen herstellen de buitenste dag.
 */
export function opDag<T>(dag: string, f: () => T): T {
  const vorige = vasteDag;
  vasteDag = dag.slice(0, 10);
  try {
    return f();
  } finally {
    vasteDag = vorige;
  }
}

/**
 * n dagen bij een datum optellen (n mag negatief zijn). Zuiver kalenderrekenen.
 *
 * Date.UTC met een doorlopende dagindex kan per definitie niet misgaan: dag 32 van januari is
 * 1 februari, en zomertijd bestaat in UTC niet.
 */
export function addDays(iso: string, days: number): string {
  const [y, m, d] = iso.slice(0, 10).split("-").map(Number);
  return fmt(new Date(Date.UTC(y, m - 1, d + days)));
}

/**
 * n jaar bij een datum optellen (n mag negatief zijn), voor jaar-op-jaar-sleutels.
 *
 * 29 februari is het enige lastige geval: die dag bestaat in het doeljaar meestal niet.
 * Date.UTC rolt hem dan door naar 1 maart. Dat is hier de juiste keuze — een YoY-sleutel moet
 * altijd een bestaande datum opleveren — maar het betekent wel dat addYears geen exacte
 * inverse van zichzelf is: 2024-02-29 wordt 2023-03-01 en terug 2024-03-01.
 */
export function addYears(iso: string, years: number): string {
  const [y, m, d] = iso.slice(0, 10).split("-").map(Number);
  return fmt(new Date(Date.UTC(y + years, m - 1, d)));
}

/**
 * De eerste van de maand, n maanden terug, gerekend vanaf de Amsterdamse kalenderdag.
 *
 * Date.UTC met dag 1 is hier het hele punt. De vorige versie deed setMonth() vóór setDate(1),
 * en dan wordt "31 februari" doorgerold naar 1 maart: op de 29e tot en met de 31e van een maand
 * gaf monthsAgo(1) de HUIDIGE maand terug in plaats van de vorige. Vijftien dagen per jaar,
 * waarvan het gevolg was dat het analysevenster van dertien naar twaalf maanden kromp — precies
 * genoeg om de jaar-op-jaar-tegenhanger van de geanalyseerde maand te laten verdwijnen.
 */
export function monthsAgo(n: number): string {
  const [y, m] = today().split("-").map(Number);
  return fmt(new Date(Date.UTC(y, m - 1 - n, 1)));
}

/** n dagen terug, gerekend vanaf de Amsterdamse kalenderdag. */
export function daysAgo(n: number): string {
  return addDays(today(), -n);
}
