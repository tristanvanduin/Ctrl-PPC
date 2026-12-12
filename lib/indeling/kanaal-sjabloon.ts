// Het sjabloon kiezen in de editor van een KANAALTABBLAD (akkoord eigenaar 10 december 2026).
//
// "Pagina aanpassen" op een kanaaltabblad had geen sjabloonstap. Bij een klant met één kanaal is er geen
// tabblad Alle kanalen, en dan kon de eigenaar nergens E-commerce, Leadgen of Beurs kiezen. Nu stap 1 ook
// in de kanaaleditor, met HETZELFDE sjabloon van de klant en DEZELFDE opslag als de editor van het
// Overzicht (components/dashboard/indeling-editor.tsx): een klik op een kaartje daar en Opslaan schrijft
// via slaOp(sjabloon, blokken) wat conceptAlsIndeling(kiesSjabloonVoor(s, weergave, "klant", bureau))
// door de validator geeft. Dat is hier één functie, zodat beide editors aantoonbaar hetzelfde schrijven
// (lib/indeling/__kanaal_sjabloon_test.ts). Kiezen op Google geldt dus voor de hele klant: het Overzicht
// en de woorden op elk tabblad (lib/indeling/kanaaltaal.ts).
//
// Alleen schrijven als er echt een ander sjabloon gekozen is: het huidige opnieuw "kiezen" zou een eigen
// indeling van het Overzicht (aangepaste blokken) terugzetten naar de blokken van het sjabloon, en dat is
// hier niet te zien.

import type { SjabloonId } from "@/lib/benchmark/sjabloon-voorstel";
import { KANAAL_NAAM, type Kanaal } from "@/lib/kanalen/beschikbaar";
import type { Weergave } from "./catalogus";
import type { DashboardIndeling } from "./sjablonen";
import { isKanaalBlokId, type KanaalBlokId } from "./kanaal-catalogus";
import type { KanaalBlokInstelling, KanaalSjabloonLaag } from "./kanaal-indeling";
import { kiesSjabloonVoor, opslagActie } from "./editor-staat";
import { valideerIndeling, type Validatie } from "./valideer";

/** Wat de Overzicht-editor schrijft na een klik op het kaartje `sjabloon` en Opslaan (voor de klant). */
export function sjabloonOpslag(sjabloon: SjabloonId, weergave: Weergave, bureau: DashboardIndeling | null | undefined): Validatie {
  const actie = opslagActie(kiesSjabloonVoor(sjabloon, weergave, "klant", bureau));
  if (actie.soort === "niets") return { ok: false, fout: "niets te schrijven" };
  return valideerIndeling(actie.indeling);
}

/** Moet de kanaaleditor bij Opslaan het sjabloon schrijven? Alleen bij een ander sjabloon dan het huidige. */
export function moetSjabloonOpslaan(gekozen: SjabloonId | null, huidig: SjabloonId): gekozen is SjabloonId {
  return gekozen !== null && gekozen !== huidig;
}

// ── Bij één kanaal bepaalt het sjabloon het kanaaltabblad (besluit eigenaar 12 december 2026) ──────────
//
// "Bij een klant met maar één kanaal is het kanaaltabblad het overzicht van die klant, en het sjabloon
// bepaalt dan daar de blokken en woorden." Een ronde op een echte klant met alleen Google vond dat
// ?indeling=sjabloon:<id> en het opgeslagen sjabloon daar niets zichtbaars veranderden (alleen Alle
// kanalen volgde het sjabloon), terwijl de editor iets beloofde. Nu heeft elk sjabloon een KANAALVARIANT:
// de blokken uit de bestaande kanaalcatalogus die bij dat sjabloon passen. Niets nieuws: dezelfde
// onderdelen, alleen een andere keuze en volgorde.
//
// WANNEER. Alleen bij precies één kanaal, en alleen op dat kanaal. Een klant met meer kanalen verandert
// niet (Alle kanalen volgt het sjabloon, elk kanaaltabblad zijn eigen indeling), en dus de demo ook niet.
//
// DE KETEN (kiesKanaalIndeling in kanaal-indeling.ts):
//   ?kanaalindeling=  >  eigen kanaalindeling van de klant  >  sjabloon van de klant (of ?indeling=sjabloon:)
//   >  kanaalindeling van het bureau  >  sjabloon van de bureaustandaard  >  productstandaard
// Een opgeslagen eigen kanaalindeling wint dus, zoals altijd ("die wint, zoals nu"), ook van een sjabloon
// in de adresbalk. "Terug naar standaard" in de kanaaleditor haalt die eigen indeling weg, en dan volgt
// het tabblad weer het sjabloon. Standaard is het kanaaltabblad zoals het altijd was: geen eigen laag
// (opgeslagen), of de productstandaard (in de adresbalk, zoals ?indeling=standaard).
//
// DE WOORDEN blijven die van de kanaaltaal (kanaaltaal.ts), dezelfde regel als op Alle kanalen en in de
// PDF: een klant MET omzet houdt omzet en ROAS, wat het sjabloon ook zegt (een getoond omzetcijfer wordt
// nooit verborgen); zonder omzet spreekt Leadgen B2B van leads en CPL. Wat een sjabloon vraagt en de klant
// niet heeft (een beurs, leads, landcijfers, omzet), zegt een rustige uitleg boven de blokken
// (sjabloonUitlegOpKanaal), nooit een lege of misleidende kaart.

/**
 * De blokken per sjabloon, in volgorde. Per kanaal valt weg wat dat kanaal niet heeft (isKanaalBlokId:
 * Google heeft geen blok beursweken, zijn beursweken zitten in maandprestaties; Microsoft geen geo,
 * verdeling, video of creatives). Standaard heeft geen variant: dat is het tabblad van altijd.
 */
export const KANAAL_SJABLOON_BLOKKEN: Readonly<Record<Exclude<SjabloonId, "standaard">, readonly KanaalBlokId[]>> = {
  // Omzet en ROAS: het jaar tegen het doel, het verloop, de campagnes en de advertenties.
  ecommerce: ["jaaroverzicht", "verloop", "campagnes", "pacing", "creatives", "maandprestaties"],
  // Leads en CPL: doel, pacing, campagnes en waar budget weglekt (zoektermen op Google, campagnes elders).
  leadgen_b2b: ["jaaroverzicht", "pacing", "verloop", "campagnes", "weglekken", "zoektermen"],
  // De markten en landen eerst, dan het tempo en de campagnes.
  lokaal: ["geo", "pacing", "verloop", "campagnes"],
  // Eerst het tempo, de beurs direct daarna (zoals het sjabloon op Alle kanalen); op Google zijn de
  // beursweken de beursweergave van maandprestaties.
  beurs: ["pacing", "beursweken", "maandprestaties", "geo", "campagnes"],
  // Het beknopte beeld: geen tabellen, vier blokken.
  management: ["gezondheid", "jaaroverzicht", "pacing", "verdeling"],
};

/** De kanaalvariant van een sjabloon op dit kanaal; null bij Standaard (het tabblad van altijd). */
export function kanaalSjabloonVariant(sjabloon: SjabloonId, k: Kanaal): KanaalBlokInstelling[] | null {
  if (sjabloon === "standaard") return null;
  return KANAAL_SJABLOON_BLOKKEN[sjabloon].filter((id) => isKanaalBlokId(k, id)).map((id) => ({ id }));
}

/** Is dit kanaal het enige van de klant? Zolang de kanalen niet bekend zijn: nee. */
export function isEnigKanaal(kanalen: readonly Kanaal[] | null | undefined, k: Kanaal): boolean {
  return !!kanalen && kanalen.length === 1 && kanalen[0] === k;
}

/** Waar het sjabloon van de sjabloonlaag vandaan komt (de regel "Weergave:"). */
export type SjabloonLaagBron = "url" | "keuze" | "bureau";

export interface KanaalSjabloonLagen {
  /** De opgeslagen laag (klant of bureau); null zonder, of bij Standaard. */
  geldend: KanaalSjabloonLaag | null;
  /** ?indeling=sjabloon:<id>: in plaats van de opgeslagen laag (een viewer: alleen inperken). */
  url: KanaalSjabloonLaag | null;
  /** Het sjabloon dat getoond wordt (adresbalk, anders opgeslagen) en waar het vandaan komt; null zonder. */
  sjabloon: SjabloonId | null;
  bron: SjabloonLaagBron | null;
}

const GEEN_LAGEN: KanaalSjabloonLagen = { geldend: null, url: null, sjabloon: null, bron: null };

/**
 * De sjabloonlagen van kanaal `k`. Alleen bij één kanaal (isEnigKanaal); anders geen enkele laag, en
 * tekent het tabblad precies wat het tekende.
 *
 * @param url      ?indeling= gelezen (indelingUitUrl). Alleen een SJABLOON telt (blokken null); een
 *                 blokkenlijst uit de adresbalk is een lijst Overzicht-blokken en raakt het tabblad niet.
 * @param keuze    de opgeslagen keuze van de klant (Overzicht); undefined = nog niet gelezen.
 * @param bureau   de bureaustandaard van het Overzicht.
 */
export function kanaalSjabloonLagen(p: {
  kanalen: readonly Kanaal[] | null | undefined;
  k: Kanaal;
  url: DashboardIndeling | null;
  keuze: DashboardIndeling | null | undefined;
  bureau: DashboardIndeling | null | undefined;
}): KanaalSjabloonLagen {
  if (!isEnigKanaal(p.kanalen, p.k)) return GEEN_LAGEN;
  // De opgeslagen laag: de keuze van de klant gaat voor de bureaustandaard (kiesIndeling); een keuze
  // staat in de keten vóór de kanaalindeling van het bureau, de bureaustandaard erna.
  const opgeslagen = p.keuze ?? p.bureau ?? null;
  const vanBureau = !p.keuze;
  const geldendeBlokken = opgeslagen ? kanaalSjabloonVariant(opgeslagen.sjabloon, p.k) : null;
  const geldend: KanaalSjabloonLaag | null = geldendeBlokken ? { blokken: geldendeBlokken, naBureau: vanBureau } : null;
  const urlSjabloon = p.url && p.url.blokken === null ? p.url.sjabloon : null;
  if (urlSjabloon) {
    // Standaard in de adresbalk: de productstandaard (blokken null), zoals ?indeling=standaard.
    return { geldend, url: { blokken: kanaalSjabloonVariant(urlSjabloon, p.k), naBureau: false }, sjabloon: urlSjabloon, bron: "url" };
  }
  if (!opgeslagen) return GEEN_LAGEN;
  return { geldend, url: null, sjabloon: opgeslagen.sjabloon, bron: vanBureau ? "bureau" : "keuze" };
}

/**
 * De rustige uitleg boven de blokken als het sjabloon iets vraagt wat de klant op dit kanaal niet heeft;
 * null als er niets te zeggen is. Alleen tekst uit code, geen cijfers.
 *
 * @param beurs       er is een (gekozen of aankomende) beurseditie (KanaalBlokContext.beurs).
 * @param heeftOmzet  null = nog niet bekend: dan zegt hij niets over omzet (geen uitleg die daarna verdwijnt).
 */
export function sjabloonUitlegOpKanaal(p: { sjabloon: SjabloonId | null; k: Kanaal; beurs: boolean; heeftOmzet: boolean | null }): string | null {
  const naam = KANAAL_NAAM[p.k];
  switch (p.sjabloon) {
    case "beurs":
      return p.beurs ? null
        : "Er is voor deze klant nog geen beurs ingevoerd. Het sjabloon Beurs toont de prestaties per week richting de beurs zodra er een beurseditie staat (Instellingen, Beurzen & momenten); tot dan staan hier de cijfers per maand.";
    case "lokaal":
      return isKanaalBlokId(p.k, "geo") ? null
        : `${naam} levert geen cijfers per land of regio. Het sjabloon Lokaal toont daarom het verloop, de pacing van de maand en de campagnes.`;
    case "leadgen_b2b":
      return p.heeftOmzet === true
        ? "Deze klant meet omzet, dus de kerncijfers blijven omzet en ROAS tonen. Leadgen B2B spreekt van leads en CPL bij een klant zonder omzet."
        : null;
    case "ecommerce":
      return p.heeftOmzet === false
        ? "Er is voor deze klant nog geen omzet gemeten, dus omzet en ROAS zeggen hier nog niets. Kijk bij Instellingen, Doelen & meten of de conversiewaarde wordt meegestuurd."
        : null;
    default:
      return null;
  }
}

// ── Wat het sjabloon op een kanaaltabblad zichtbaar doet (de editor en de regel "Weergave:") ─────────

/**
 *   overzicht-en-woorden  meer kanalen: het sjabloon geldt voor Alle kanalen en de woorden op elk tabblad.
 *   tabblad               één kanaal, geen eigen kanaalindeling: het sjabloon bepaalt de blokken van dit
 *                         tabblad (het Overzicht van de klant), zonder omzet ook de woorden.
 *   eigen-gaat-voor       één kanaal met een eigen kanaalindeling: die blijft staan; het sjabloon bepaalt
 *                         hier alleen de woorden (zonder omzet) en het klantrapport.
 */
export type SjabloonEffect = "overzicht-en-woorden" | "tabblad" | "eigen-gaat-voor";

/**
 * Wat opslaan van een ander sjabloon op dit tabblad zichtbaar maakt. `eenKanaal`: de klant heeft geen
 * tabblad Alle kanalen. `eigenKanaalIndeling`: de klant heeft voor dit kanaal zelf een indeling opgeslagen.
 */
export function sjabloonEffectOpKanaal(p: { eenKanaal: boolean; eigenKanaalIndeling: boolean }): SjabloonEffect {
  if (!p.eenKanaal) return "overzicht-en-woorden";
  return p.eigenKanaalIndeling ? "eigen-gaat-voor" : "tabblad";
}

/** De zin onder de kaartjes. `gekozenLabel` null (niets of het huidige gekozen): de algemene zin. */
export function sjabloonEffectZin(effect: SjabloonEffect, gekozenLabel: string | null, heeftOmzet: boolean | null = null): string {
  if (effect === "overzicht-en-woorden") {
    return gekozenLabel
      ? `Na opslaan geldt ${gekozenLabel} voor de hele klant: het Overzicht en de woorden op elk tabblad.`
      : "Het sjabloon geldt voor de hele klant, niet alleen voor dit tabblad.";
  }
  const woorden = heeftOmzet === false ? ", de woorden in de kerncijfers (leads of conversies)" : "";
  if (effect === "tabblad") {
    const wat = `de blokken van dit tabblad${woorden} en de opbouw van het klantrapport`;
    return gekozenLabel
      ? `Deze klant heeft één kanaal, dus dit tabblad is zijn Overzicht. Na opslaan bepaalt ${gekozenLabel} ${wat}.`
      : `Deze klant heeft één kanaal, dus dit tabblad is zijn Overzicht: het sjabloon bepaalt ${wat}.`;
  }
  const wat = heeftOmzet === false ? "de woorden in de kerncijfers (leads of conversies) en de opbouw van het klantrapport" : "de opbouw van het klantrapport";
  return `Dit tabblad heeft een eigen indeling (stap 2), en die gaat voor het sjabloon. ${gekozenLabel ? `${gekozenLabel} opslaan` : "Het sjabloon"} bepaalt hier ${wat}; "Terug naar standaard" volgt weer de blokken van het sjabloon.`;
}

/** Mag de editor hier een sjabloon laten kiezen? Sinds het besluit van 12 december 2026 altijd: elk effect is zichtbaar. */
export function sjabloonKiesbaar(effect: SjabloonEffect): boolean {
  return effect === "overzicht-en-woorden" || effect === "tabblad" || effect === "eigen-gaat-voor";
}


// ── De browserpoort: een demo-klant als klant met één kanaal ─────────────────────────────────────────
//
// De demo heeft vier kanalen, en een echte klant met alleen Google toont lokaal zonder Google-koppeling
// geen data. Met ?demokanaal=<kanaal> doet ALLEEN een demo-klant (isDemoClientId) alsof hij alleen dat
// kanaal heeft: de rookproef opent zo elk sjabloon op een klant met één kanaal (EEN_KANAAL_PROEFPAGINAS in
// scripts/indeling-proefpaginas.mjs). Voor elke andere klant doet de parameter niets, en hij schrijft niets.

export const DEMO_KANAAL_PARAM = "demokanaal";

/** De kanalen die de pagina gebruikt: bij een demo-klant met ?demokanaal=<k> (en k aanwezig) alleen k. */
export function kanalenMetDemoKanaal(p: { demo: boolean; ruw: string | null | undefined; kanalen: Kanaal[] | null }): Kanaal[] | null {
  if (!p.demo || !p.kanalen) return p.kanalen;
  const k = (p.ruw ?? "").trim();
  return p.kanalen.includes(k as Kanaal) ? [k as Kanaal] : p.kanalen;
}
