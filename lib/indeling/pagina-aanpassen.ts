// De knop "Pagina aanpassen" in de paginakop, de regel "Weergave: <naam>" in de tabrij en de eenmalige
// hint (besluit eigenaar 7-8 december 2026: "De plek waar sjabloon aanpassen staat is onoverzichtelijk";
// optie A van de schets). Alleen de rekenregels, zonder React; de onderdelen staan in
// components/dashboard/pagina-aanpassen.tsx, de uitleg van het geheel in docs/editor-pagina-aanpassen.md.
//
// Geen nieuwe rechtenregel: wie de knop ziet, volgt uit dezelfde twee booleans als de oude balk
// (magAanpassen en magAanpassenKanaal in client-dashboard.tsx).

import { SJABLOON_LABEL, type SjabloonId } from "@/lib/benchmark/sjabloon-voorstel";
import type { DashboardIndeling, IndelingBron } from "./sjablonen";
import type { KanaalIndelingBron } from "./kanaal-indeling";

/** Welke editor de knop opent: die van het Overzicht (Alle kanalen) of die van het kanaaltabblad. */
export type AanpasDoel = "overzicht" | "kanaal";
/** Waar het paneel opent: bovenaan (de knop) of bij "Blok toevoegen" (de link onderaan de pagina). */
export type PaneelStap = "sjabloon" | "toevoegen";

/** De id van de kop "Blok toevoegen" in beide editors (er staat er altijd hooguit één open). */
export const TOEVOEG_KOP_ID = "stap-toevoegen";

/**
 * De i bij een vergrendeld blok, in gewone taal. De echte reden (de cijfercontrole leest de merktekens in
 * dit blok, isVast) is intern en hoort niet in het paneel.
 */
export const VAST_UITLEG = "Vergrendeld: dit blok hoort bij de vaste cijfers van deze indeling en kan niet weg of verborgen worden voor de klant.";

/** De i bij een blok dat in deze weergave in de kop staat, maar niet bij "Altijd bovenaan" (Verloop per maand, nieuwe weergave). */
export const KOP_IN_WEERGAVE_UITLEG = "In deze weergave staat dit blok altijd bovenaan, in de kop. Zijn plek in de lijst geldt voor de vertrouwde weergave en de PDF.";

/**
 * Wat de knop opent, of null: dan staat er niets (geen knop, geen weergaveregel, geen link, geen hint),
 * ook geen uitgegrijsde knop. Alleen op het tabblad Overzicht.
 */
export function paginaAanpassenDoel(p: { activeTab: string; channel: string; magAanpassen: boolean; magAanpassenKanaal: boolean }): AanpasDoel | null {
  if (p.activeTab !== "dashboard") return null;
  if (p.channel === "blended") return p.magAanpassen ? "overzicht" : null;
  return p.magAanpassenKanaal ? "kanaal" : null;
}

/**
 * Waar de regel "Weergave: <naam>" staat. In de tabrij als er een is (de nieuwe weergave heeft altijd zijn
 * tabnavigatie; de vertrouwde weergave alleen kanaaltabs bij meer dan één kanaal, of hun gereserveerde
 * plek). Anders in de kopregel (periodekiezer en schakelaar), een rij die er al staat voordat de rechten
 * binnen zijn: zo duwt hij niets omlaag en staat hij er ook bij een klant met één kanaal (de standaard:
 * vertrouwde weergave, en 62 van de 71 accounts hebben alleen Google). Reviewronde 3.
 */
export type WeergavePlek = "tabrij" | "kopregel";
export function weergaveRegelPlek(p: { nieuweWeergave: boolean; tabsInRij: boolean }): WeergavePlek {
  return p.nieuweWeergave || p.tabsInRij ? "tabrij" : "kopregel";
}

export type WeergaveBron = IndelingBron | "concept";

/** Het stukje na de naam: waar de getoonde indeling vandaan komt, als dat iets toevoegt. */
function achterVan(bron: IndelingBron | KanaalIndelingBron | "concept"): string {
  if (bron === "bureau") return " · bureaustandaard";
  if (bron === "url") return " · via de adresbalk";
  if (bron === "concept") return " · voorbeeld, nog niet opgeslagen";
  return "";
}

/** "Weergave: Management (aangepast) · bureaustandaard" op Alle kanalen. */
export function weergaveTekstOverzicht(i: DashboardIndeling, bron: WeergaveBron): { naam: string; achter: string } {
  return { naam: `${SJABLOON_LABEL[i.sjabloon]}${i.blokken !== null ? " (aangepast)" : ""}`, achter: achterVan(bron) };
}

/**
 * Op een kanaaltabblad: "Standaard" of een eigen lijst. Een eigen lijst van het bureau heet "Aangepast" en
 * niet "Eigen indeling": "Eigen indeling · bureaustandaard" sprak zichzelf tegen.
 *
 * Bij één kanaal (besluit eigenaar 12 december 2026) kan de lijst de kanaalvariant van het sjabloon zijn
 * (bron "sjabloon"): dan is de naam het sjabloon zelf ("Weergave: E-commerce"), met waar het vandaan komt.
 * Wint daar een eigen kanaalindeling van het sjabloon, dan zegt de regel dat ("gaat voor sjabloon ...").
 */
export function weergaveTekstKanaal(
  omschrijving: "standaard" | "eigen indeling",
  bron: KanaalIndelingBron | "concept",
  extra: {
    /** Bij een klant met één kanaal: het sjabloon dat getoond wordt (adresbalk, opgeslagen of bureau).
     *  Standaard noemt hij niet. */
    sjabloon?: SjabloonId | null;
    /** Waar dat sjabloon vandaan komt (alleen bij bron "sjabloon" gebruikt). */
    sjabloonBron?: "url" | "keuze" | "bureau" | null;
    /** ?indeling= die dit tabblad niet raakt, en dat staat er dan bij in plaats van stil te negeren:
     *  true bij meer kanalen (sjabloon of blokken: alleen Alle kanalen), "een-kanaal" bij een blokkenlijst
     *  op het enige kanaal (een sjabloon raakt dat tabblad wel). */
    urlGenegeerd?: boolean | "een-kanaal";
  } = {},
): { naam: string; achter: string } {
  const genegeerd = extra.urlGenegeerd === "een-kanaal" ? " · een blokkenlijst in de adresbalk geldt niet voor een kanaaltabblad"
    : extra.urlGenegeerd ? " · sjabloon in de adresbalk geldt alleen voor Alle kanalen" : "";
  if (bron === "sjabloon" && extra.sjabloon) {
    return { naam: SJABLOON_LABEL[extra.sjabloon], achter: `${extra.sjabloonBron ? achterVan(extra.sjabloonBron) : ""}${genegeerd}` };
  }
  const naam = omschrijving === "standaard" ? "Standaard" : bron === "bureau" ? "Aangepast" : "Eigen indeling";
  const sjabloon = extra.sjabloon && extra.sjabloon !== "standaard" && bron !== "concept" ? ` · gaat voor sjabloon ${SJABLOON_LABEL[extra.sjabloon]}` : "";
  return { naam, achter: `${achterVan(bron)}${sjabloon}${genegeerd}` };
}

/**
 * ?indeling= met een sjabloon of een blokkenlijst die een kanaaltabblad niet raakt (kanaalIndelingUitUrl).
 * Bij één kanaal raakt een sjabloon het tabblad wel (kanaal-sjabloon.ts); alleen een blokkenlijst niet.
 */
export function indelingParamRaaktKanaalNiet(indelingParam: string | null | undefined, kanaalParam: string | null | undefined, eenKanaal = false): boolean {
  if ((kanaalParam ?? "").trim()) return false;
  return (eenKanaal ? /^blokken:/ : /^(sjabloon|blokken):/).test((indelingParam ?? "").trim());
}

// ── De eenmalige hint ("Nieuw: pas deze pagina aan voor deze klant") ─────────────────────────────
// Per gebruiker in localStorage. Elke lees- en schrijfactie in try/catch: in een privévenster of met
// geblokkeerde opslag gooit localStorage, en dan onthoudt een Set in het geheugen het voor deze
// paginasessie (de hint komt dan per paginalading terug, wat beter is dan een kapotte pagina).

export const HINT_VOORVOEGSEL = "ctrl-ppc:hint:pagina-aanpassen:v1:";

export function hintSleutel(email: string): string {
  return HINT_VOORVOEGSEL + email.trim().toLowerCase();
}

export function leesHintGezien(opslag: Pick<Storage, "getItem"> | null, sleutel: string, geheugen: ReadonlySet<string>): boolean {
  if (geheugen.has(sleutel)) return true;
  try {
    return opslag?.getItem(sleutel) === "1";
  } catch {
    return false;
  }
}

export function markeerHintGezien(opslag: Pick<Storage, "setItem"> | null, sleutel: string, geheugen: Set<string>): void {
  geheugen.add(sleutel);
  try {
    opslag?.setItem(sleutel, "1");
  } catch {
    // Geen opslag: het geheugen hierboven onthoudt het voor deze paginasessie.
  }
}

/**
 * Alleen met een echte sessie ("per gebruiker" vraagt een gebruiker): zonder sessie, zoals de
 * browserpoorten, nooit. En niet zolang een paneel open staat.
 */
export function toonHint(p: { doel: AanpasDoel | null; loading: boolean; ingelogd: boolean; email: string | null; gezien: boolean; paneelOpen: boolean }): boolean {
  return p.doel !== null && !p.loading && p.ingelogd && !!p.email && !p.gezien && !p.paneelOpen;
}
