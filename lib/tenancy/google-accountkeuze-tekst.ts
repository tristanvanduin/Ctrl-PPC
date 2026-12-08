// De teksten van de Google-accountkeuze (Instellingen). Puur en zonder serverimports, zodat de
// instellingenpagina en de sectie ze kunnen laden; de regels zelf staan in ./google-accountkeuze.ts.

import type { MccUitkomst } from "./google-accountkeuze";

const UITKOMSTEN: readonly MccUitkomst[] = ["onbekend", "behouden", "automatisch", "geen", "kiezen", "vorige_onbereikbaar", "meer_bureaus"];

/** `google_mcc=` uit de URL na de callback, of null als hij ontbreekt of onbekend is. */
export function leesMccUitkomst(waarde: string | null): MccUitkomst | null {
  return waarde && (UITKOMSTEN as readonly string[]).includes(waarde) ? (waarde as MccUitkomst) : null;
}

/** Moet de MCC-keuze open staan als de pagina na de callback binnenkomt? */
export function mccKeuzeOpenNaKoppelen(u: MccUitkomst | null): boolean {
  return u === "kiezen" || u === "onbekend" || u === "vorige_onbereikbaar";
}

/** De bannertekst na een geslaagde Google Ads-koppeling, en of hij amber moet (iets vraagt aandacht). */
export function mccBanner(u: MccUitkomst | null): { tekst: string; let_op: boolean } {
  switch (u) {
    case "automatisch":
      return { tekst: "Google Ads is verbonden. Je MCC is automatisch gekozen; kies hieronder welke accounts klanten worden.", let_op: false };
    case "behouden":
      return { tekst: "Google Ads is verbonden. Je MCC is ongewijzigd; kies hieronder welke accounts klanten worden.", let_op: false };
    case "geen":
      return { tekst: "Google Ads is verbonden. Er is geen MCC gevonden; hieronder staan de accounts waar deze Google-login rechtstreeks toegang toe heeft.", let_op: false };
    case "vorige_onbereikbaar":
      return {
        tekst: "Google Ads is verbonden, maar deze Google-login bereikt je vorige MCC niet (rechtstreeks). Het MCC is niet gewijzigd. Koppel opnieuw met de Google-login van dat MCC, of kies hieronder een ander; tot dan kan de synchronisatie van je bestaande klanten mislukken.",
        let_op: true,
      };
    case "meer_bureaus":
      // De sectie eronder geeft voor deze gebruiker altijd een 409 (toegangGoogleAccountkeuze): de
      // banner vraagt dus niet om te kiezen.
      return {
        tekst: "Google Ads is verbonden. Je account hoort bij meer dan één bureau; MCC en accounts kiezen kan daarom hier niet. Neem contact op met support.",
        let_op: true,
      };
    case "onbekend":
      // Het MCC kan intussen wel gezet zijn (de schrijfactie kan na het tijdsbudget nog afronden), of er
      // stond er al een: dus niet "kies je MCC", maar "kijk na". De sectie toont de echte stand.
      return { tekst: "Google Ads is verbonden. Je MCC kon niet meteen gecontroleerd worden; kijk hieronder of het juiste MCC staat en kies daarna de accounts.", let_op: true };
    case "kiezen":
    default:
      return { tekst: "Google Ads is verbonden. Kies hieronder je MCC en daarna de accounts. Bestaande klanten van je bureau synchroniseren pas goed als het juiste MCC gekozen is.", let_op: true };
  }
}

/** 1234567890 -> 123-456-7890. Iets anders blijft zoals het is. */
export function googleIdMetStreepjes(id: string): string {
  return /^\d{10}$/.test(id) ? `${id.slice(0, 3)}-${id.slice(3, 6)}-${id.slice(6)}` : id;
}

export function googleStatusLabel(status: string): string {
  switch (status) {
    case "ENABLED": return "Actief";
    case "SUSPENDED": return "Opgeschort";
    case "CANCELED":
    case "CLOSED": return "Gesloten";
    default: return "Onbekend";
  }
}

/** Tot hoeveel klanten "Nu synchroniseren (alle n)" aangeboden wordt: na elkaar, tot 120 s per stuk. */
export const MAX_SYNC_ALLE = 10;
/** Boven dit aantal belooft de tekst niet "de volgende run": de dagsync is platformbreed en begrensd. */
export const MAX_EEN_NACHT = 20;
/**
 * Wanneer de dagelijkse Google-sync draait (/api/sync/cron, "15 8 * * *" in vercel.json; lib/sync/quotum.ts
 * NACHTSYNC_SCHEMA, een test legt ze naast elkaar). Tot 8 december 2026 was dat 05:00 UTC; nu ná de reset
 * van het dagquotum van Google (~08:00 UTC), zie de kop van lib/sync/quotum.ts. 09:15 in de Nederlandse
 * winter, 10:15 in de zomer: geen nacht meer, dus de tekst zegt "dagelijks".
 */
export const DAGSYNC_UTC = "08:15 UTC";

/**
 * Wat er na het vastleggen over de eerste synchronisatie gezegd wordt, voor de `n` klanten waarvoor de
 * server GEEN eerste sync inplande (een oudere server). `metKnop`: staat "Nu synchroniseren" eronder?
 * Zonder knop verwijst de tekst er niet naar.
 */
export function syncBelofte(n: number, metKnop: boolean = n <= MAX_SYNC_ALLE): string {
  const ww = n === 1 ? "wordt" : "worden";
  const wanneer = n <= MAX_EEN_NACHT
    ? `${ww} bij de volgende dagelijkse synchronisatie (${DAGSYNC_UTC}) voor het eerst gesynchroniseerd, met 13 maanden historie`
    : `${ww} de komende dagen (vanaf ${DAGSYNC_UTC}) voor het eerst gesynchroniseerd, met 13 maanden historie; de dagelijkse synchronisatie heeft een vaste tijd en neemt ze dus niet allemaal in één keer mee`;
  const nu = metKnop
    ? " Wil je niet wachten, start dan hieronder een synchronisatie."
    : n > MAX_SYNC_ALLE
      ? ` Wil je er een eerder zien, start dan per klant een synchronisatie (alle tegelijk kan tot ${MAX_SYNC_ALLE}).`
      : "";
  return `${n === 1 ? "Deze klant" : "Deze klanten"} ${wanneer}.${nu}`;
}

/** Gesloten bij Google (CANCELED, CLOSED): staat in de lijst, maar toevoegen kan niet (CUSTOMER_NOT_ENABLED). */
export function isGeslotenStatus(status: string): boolean {
  return status === "CANCELED" || status === "CLOSED";
}

/** Vanaf hoeveel regels er een zoekveld boven een lijst staat (MCC's en accounts). */
export const ZOEKVELD_VANAF = 11;
export function zoekveldNodig(aantal: number): boolean {
  return aantal >= ZOEKVELD_VANAF;
}

/**
 * Past een regel bij de zoekterm? Het id zonder streepjes (123-456-7890 vindt 1234567890), de naam
 * met de term zoals getypt: "groen-tech" vindt "Groen-Tech BV".
 */
export function pastBijZoek(naam: string, customerId: string, zoek: string): boolean {
  const ruw = zoek.trim().toLowerCase();
  if (!ruw) return true;
  const idTerm = ruw.replace(/-/g, "");
  return naam.toLowerCase().includes(ruw) || (idTerm !== "" && customerId.includes(idTerm));
}

/**
 * De tekst bij een lege accountlijst. Zonder MCC maar met managers in de login: eerst een MCC kiezen
 * (opnieuw verbinden lost dan niets op). Alleen als er niets te kiezen is, of onder een gekozen MCC
 * niets staat, het advies om met een andere login te verbinden.
 */
export function legeAccountsTekst(mcc: string | null, aantalManagers: number): string {
  if (!mcc && aantalManagers > 0) {
    return "Deze Google-login heeft geen rechtstreekse advertentieaccounts. Kies hierboven je MCC; daarna staan de accounts eronder hier.";
  }
  return `Onder ${mcc ? "dit MCC" : "deze login"} staan geen advertentieaccounts. Zie je hier niets, dan heeft deze `
    + "Google-login geen toegang: ontkoppel Google Ads hierboven en verbind opnieuw met de Google-login van je MCC.";
}

/**
 * De regel na Opslaan. Stopte het opslaan halverwege (een blok gaf een fout), dan zegt hij hoeveel
 * keuzes NIET verstuurd zijn; die blijven staan, zodat Opslaan ze opnieuw kan versturen.
 */
export function opslaanSamenvatting(
  telling: { toegevoegd: number; gekoppeld: number; mislukt: number },
  stop: { fout: string; nietVerstuurd: number } | null,
): string {
  const basis = `${telling.toegevoegd} toegevoegd, ${telling.gekoppeld} gekoppeld, ${telling.mislukt} niet gelukt.`;
  if (!stop) return basis;
  const n = stop.nietVerstuurd;
  return `Opslaan gestopt: ${stop.fout}. ${basis} ${n} keuze${n === 1 ? " is" : "s zijn"} niet verstuurd en ${n === 1 ? "staat" : "staan"} nog klaar; probeer Opslaan opnieuw.`;
}
