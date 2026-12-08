// De teksten van de Google-accountkeuze (Instellingen). Puur en zonder serverimports, zodat de
// instellingenpagina en de sectie ze kunnen laden; de regels zelf staan in ./google-accountkeuze.ts.

import type { MccUitkomst } from "./google-accountkeuze";

const UITKOMSTEN: readonly MccUitkomst[] = ["onbekend", "behouden", "automatisch", "geen", "kiezen", "vorige_onbereikbaar"];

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
    case "kiezen":
    case "onbekend":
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
/** Boven dit aantal belooft de tekst niet "vannacht": de nachtcron is platformbreed en begrensd. */
export const MAX_EEN_NACHT = 20;

/** Wat er na het vastleggen over de eerste synchronisatie gezegd wordt. */
export function syncBelofte(n: number): string {
  const ww = n === 1 ? "wordt" : "worden";
  const wanneer = n <= MAX_EEN_NACHT
    ? `${ww} vannacht (05:00 UTC) voor het eerst gesynchroniseerd, met 13 maanden historie`
    : `${ww} de komende nachten (vanaf 05:00 UTC) voor het eerst gesynchroniseerd, met 13 maanden historie; de nachtelijke synchronisatie heeft een vaste tijd en neemt ze dus niet allemaal in één keer mee`;
  const nu = n <= MAX_SYNC_ALLE
    ? " Wil je niet wachten, start dan hieronder een synchronisatie."
    : ` Wil je er een eerder zien, start dan per klant een synchronisatie (alle tegelijk kan tot ${MAX_SYNC_ALLE}).`;
  return `${n === 1 ? "Deze klant" : "Deze klanten"} ${wanneer}.${nu}`;
}
