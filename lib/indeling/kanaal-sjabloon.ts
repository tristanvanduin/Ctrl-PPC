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

import { SJABLOON_LABEL, type SjabloonId } from "@/lib/benchmark/sjabloon-voorstel";
import { KANAAL_NAAM, type Kanaal } from "@/lib/kanalen/beschikbaar";
import { isBlokId, type Weergave } from "./catalogus";
import type { DashboardIndeling } from "./sjablonen";
import { isKanaalBlokId, kanaalDefinitie, type KanaalBlokId } from "./kanaal-catalogus";
import type { Kanaaltaal } from "./kanaaltaal";
import type { FairEventCfg, UpcomingEdition } from "@/lib/fair/fair-weeks";
import type { KanaalBlokInstelling, KanaalIndelingBron, KanaalSjabloonLaag } from "./kanaal-indeling";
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
// DE WOORDEN in de KPI-band blijven die van de kanaaltaal (kanaaltaal.ts), dezelfde regel als op Alle
// kanalen: een klant MET conversiewaarde houdt omzet en ROAS, behalve een leadklant (Leadgen B2B, of Beurs
// en Management met leadsignaal): die houdt leads en CPL voorop, met conversiewaarde en ROAS ernaast alleen
// als de waarde betekenisvol is (besluit eigenaar 12 december 2026, waarde-betekenisvol.ts). Bekende grenzen
// (review 12 december 2026): de taal volgt het OPGESLAGEN sjabloon, niet ?indeling=sjabloon:; en de blokken
// zelf (Jaaroverzicht, de staven, de campagnetabel) houden hun eigen woorden (Conversies, CPA). Het
// klantrapport haalt zijn taal uit het voorstel (rapportTaal), niet uit het gekozen sjabloon; alleen zijn
// opbouw volgt het sjabloon. Bij E-commerce tonen het verloop en de campagnetabel van de variant ook omzet
// en ROAS (besluit eigenaar 12 december 2026, components/dashboard/omzet-in-blokken.tsx). Wat een sjabloon vraagt en de klant niet heeft (een beurs, leads, regio's, omzet), zegt een
// rustige uitleg boven de blokken (sjabloonUitlegOpKanaal), nooit een lege of misleidende kaart.

/**
 * De blokken per sjabloon, in volgorde. Per kanaal valt weg wat dat kanaal niet heeft (isKanaalBlokId:
 * Google heeft geen blok beursweken, zijn beursweken zitten in maandprestaties; Microsoft geen geo,
 * verdeling, video of creatives). Standaard heeft geen variant: dat is het tabblad van altijd.
 */
export const KANAAL_SJABLOON_BLOKKEN: Readonly<Record<Exclude<SjabloonId, "standaard">, readonly KanaalBlokId[]>> = {
  // Omzet en ROAS staan in de band en in maandprestaties (de maandtabel heeft omzet en ROAS); jaaroverzicht
  // toont ze alleen als die KPI een doel heeft. Sinds het besluit van 12 december 2026 tonen het verloop
  // (omzet per maand en ROAS per maand, in plaats van conversies en CPA) en de campagnetabel (kolommen omzet
  // en ROAS) ze ook, binnen deze variant (OmzetInBlokken): dus maandprestaties direct na het jaar, dan het
  // verloop, de verdeling over campagnetypes (Shopping, PMax, Search) en de campagnes.
  ecommerce: ["jaaroverzicht", "maandprestaties", "verloop", "verdeling", "campagnes", "pacing", "creatives"],
  // Leads en CPL: doel, pacing, campagnes en waar budget weglekt (zoektermen op Google, campagnes elders).
  leadgen_b2b: ["jaaroverzicht", "pacing", "verloop", "campagnes", "weglekken", "zoektermen"],
  // Regio's en locaties bestaan nog niet als blok (geen geo_target_region/city in de sync), en "Markten en
  // landen" is een wereldkaart per LAND: bij een lokale klant in één land een kaart met één land. Dus wat
  // Lokaal op Alle kanalen toont: het tempo van de maand, het verloop en de campagnes; de uitleg zegt dat
  // regio's en locaties er nog niet zijn.
  lokaal: ["pacing", "verloop", "campagnes"],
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
 * "Niet voor klant" van het Overzicht gaat mee naar de variant (review 12 december 2026): een blok dat de
 * klant ook op het Overzicht heeft (pacing, geo, campagnes, verdeling, ...) en daar voor de klant verborg,
 * blijft op het tabblad verborgen. Voor een viewer liet de server de verborgen blokken van het Overzicht al
 * weg (voorKijker); een uitgeschreven lijst (blokken niet null) kan dan iets verborgen hebben, en dan
 * blijft van die gedeelde blokken alleen wat er nog in staat. Liever een blok te weinig dan een verborgen
 * blok terug.
 */
function metOverzichtVlaggen(blokken: KanaalBlokInstelling[] | null, overzicht: DashboardIndeling | null, kijker: boolean): KanaalBlokInstelling[] | null {
  if (!blokken || !overzicht?.blokken) return blokken;
  const lijst = overzicht.blokken;
  if (kijker) return blokken.filter((b) => !isBlokId(b.id) || lijst.some((o) => o.id === b.id));
  return blokken.map((b) => (lijst.find((o) => o.id === b.id)?.voorKlant === false ? { ...b, voorKlant: false } : b));
}

/**
 * De sjabloonlagen van kanaal `k`. Alleen bij één kanaal (isEnigKanaal); anders geen enkele laag, en
 * tekent het tabblad precies wat het tekende.
 *
 * @param url      ?indeling= gelezen (indelingUitUrl). Alleen een SJABLOON telt (blokken null); een
 *                 blokkenlijst uit de adresbalk is een lijst Overzicht-blokken en raakt het tabblad niet.
 * @param keuze    de opgeslagen keuze van de klant (Overzicht); undefined = nog niet gelezen.
 * @param bureau   de bureaustandaard van het Overzicht.
 * @param kijker   de rol viewer: wat hij van het Overzicht niet kreeg, komt hier niet terug.
 */
export function kanaalSjabloonLagen(p: {
  kanalen: readonly Kanaal[] | null | undefined;
  k: Kanaal;
  url: DashboardIndeling | null;
  keuze: DashboardIndeling | null | undefined;
  bureau: DashboardIndeling | null | undefined;
  kijker?: boolean;
}): KanaalSjabloonLagen {
  if (!isEnigKanaal(p.kanalen, p.k)) return GEEN_LAGEN;
  // De opgeslagen laag: de keuze van de klant gaat voor de bureaustandaard (kiesIndeling); een keuze
  // staat in de keten vóór de kanaalindeling van het bureau, de bureaustandaard erna.
  const opgeslagen = p.keuze ?? p.bureau ?? null;
  const vanBureau = !p.keuze;
  const variant = (s: SjabloonId) => metOverzichtVlaggen(kanaalSjabloonVariant(s, p.k), opgeslagen, p.kijker === true);
  const geldendeBlokken = opgeslagen ? variant(opgeslagen.sjabloon) : null;
  const geldend: KanaalSjabloonLaag | null = geldendeBlokken ? { blokken: geldendeBlokken, naBureau: vanBureau } : null;
  const urlSjabloon = p.url && p.url.blokken === null ? p.url.sjabloon : null;
  if (urlSjabloon) {
    // Standaard in de adresbalk: de productstandaard (blokken null), zoals ?indeling=standaard.
    return { geldend, url: { blokken: variant(urlSjabloon), naBureau: false }, sjabloon: urlSjabloon, bron: "url" };
  }
  if (!opgeslagen) return GEEN_LAGEN;
  return { geldend, url: null, sjabloon: opgeslagen.sjabloon, bron: vanBureau ? "bureau" : "keuze" };
}

/**
 * Het merkteken data-kanaal-sjabloon op het tabblad: het sjabloon dat de blokken zet, alleen als het
 * tabblad zijn lijst echt uit de sjabloonlaag haalt (bron "sjabloon") en het niet Standaard is. Standaard
 * is het tabblad van altijd, ook in de adresbalk (de laag zonder blokken, bron "sjabloon"): dan geen
 * merkteken, zoals de rookproef eist (review 12 december 2026).
 */
export function kanaalSjabloonMerkteken(lagen: KanaalSjabloonLagen, bron: KanaalIndelingBron): Exclude<SjabloonId, "standaard"> | null {
  return bron === "sjabloon" && lagen.sjabloon && lagen.sjabloon !== "standaard" ? lagen.sjabloon : null;
}

/**
 * Wat er over de beurzen van de klant bekend is (useBeursStand in lib/fair/use-upcoming-edition.ts):
 *   laadt        client_settings nog niet gelezen: niets zeggen (anders flitst "geen beurs" bij elke klant met een beurs)
 *   onbekend     niet te lezen: niets zeggen
 *   geen-events  er is geen enkele beurs ingevoerd
 *   geen-editie  er staan beurzen, maar geen aankomende of lopende editie (voorbij de nasleep, een cadans
 *                zonder volgende datum, of een gekozen ?geo= zonder event met die afkorting)
 *   editie       er is een editie: de beursweken hebben iets te tonen
 */
export type BeursStand = "laadt" | "onbekend" | "geen-events" | "geen-editie" | "editie";

/**
 * Wat er over de beurzen van de klant bekend is, naast de editie (de uitleg van het sjabloon Beurs bij één
 * kanaal, lib/indeling/kanaal-sjabloon.ts). Zuiver, voor de test. `geladen` undefined: nog niet gelezen;
 * `fout`: niet te lezen. Null als editie is niet "geen beurs": er kunnen beurzen staan zonder aankomende of
 * lopende editie, of een gekozen ?geo= zonder event met die afkorting (review 12 december 2026).
 */
export function beursStandUit(geladen: { events: FairEventCfg[] | null; fout: boolean } | undefined, editie: UpcomingEdition | null): BeursStand {
  if (!geladen) return "laadt";
  if (geladen.fout) return "onbekend";
  if (!geladen.events) return "geen-events";
  return editie ? "editie" : "geen-editie";
}

const INSTELLINGEN_BEURS = " (Instellingen, Beurzen & momenten)";

const NAAST_LEADS = "Daarom tonen de kerncijfers naast leads en CPL ook de conversiewaarde en de ROAS.";
const WAARDE_ZIN_ALGEMEEN = "De conversiewaarde van deze klant is meer dan een vaste telwaarde.";
/** Per reden van waardeBetekenisvol de zin bij leads met waarde. */
const WAARDE_ZIN: Partial<Record<string, string>> = {
  waardesturing: "Deze klant biedt in Google Ads op conversiewaarde.",
  offline_waarde: "Deze klant importeert waarde uit offline conversies.",
  waarde_varieert: "De conversiewaarde van deze klant verschilt per conversie en is geen vaste telwaarde.",
};

/**
 * De rustige uitleg boven de blokken als het sjabloon iets vraagt wat de klant op dit kanaal niet heeft;
 * null als er niets te zeggen is. Alleen tekst uit code, geen cijfers.
 *
 * @param beurs       wat er over de beurzen bekend is (BeursStand).
 * @param heeftOmzet  null = nog niet bekend: dan zegt hij niets over omzet (geen uitleg die daarna verdwijnt).
 * @param taal        de taal die de band ECHT toont (kanaaltaal.ts); de uitleg over omzet hangt daaraan, niet
 *                    alleen aan heeftOmzet (met ?indeling=sjabloon: volgt de band het opgeslagen sjabloon).
 * @param metInstellingen  mag deze gebruiker Instellingen openen (settings:write)? Een meekijker niet: dan
 *                    geen verwijzing naar een plek waar hij niet kan komen.
 * @param waardeReden de reden van het waardeoordeel: bij Leadgen B2B met omzet kiest die de zin. Alleen
 *                    "telwaarde" zegt dat de waarde een vaste waarde is; niet te lezen of geen waarde (geen rijen,
 *                    omzet alleen van een ander kanaal) geeft een neutrale zin.
 */
export function sjabloonUitlegOpKanaal(p: {
  sjabloon: SjabloonId | null; k: Kanaal; beurs: BeursStand; heeftOmzet: boolean | null; taal: Kanaaltaal; metInstellingen: boolean;
  /** De reden van waardeBetekenisvol (waarde-betekenisvol.ts); null of weggelaten = niet vastgesteld. */
  waardeReden?: string | null;
}): string | null {
  switch (p.sjabloon) {
    case "beurs": {
      const waar = p.metInstellingen ? INSTELLINGEN_BEURS : "";
      if (p.beurs === "geen-events") {
        return `Er is voor deze klant nog geen beurs ingevoerd. Het sjabloon Beurs toont de prestaties per week richting de beurs zodra er een beurseditie staat${waar}; tot dan staan hier de cijfers per maand.`;
      }
      if (p.beurs === "geen-editie") {
        return `Er staat voor deze klant geen aankomende of lopende beurseditie. Het sjabloon Beurs toont de prestaties per week richting de beurs zodra de volgende editie bekend is${waar}; tot dan staan hier de cijfers per maand.`;
      }
      return null;
    }
    case "lokaal":
      // Geen bewering over het platform: Microsoft en Google hebben geografische rapporten, Ctrl PPC haalt
      // regio's en locaties (nog) niet op (review 12 december 2026).
      return "Cijfers per regio of locatie toont Ctrl PPC nog niet. Het sjabloon Lokaal toont daarom het tempo van de maand, het verloop en de campagnes.";
    case "leadgen_b2b":
      // Besluit eigenaar 12 december 2026: leads en CPL blijven leidend; conversiewaarde en ROAS staan er
      // alleen naast als de waarde betekenisvol is (waarde-betekenisvol.ts). De zin volgt de REDEN van dat
      // oordeel: alleen wat is vastgesteld wordt als feit gezegd (review 12 december 2026).
      if (p.heeftOmzet !== true) return null;
      if (p.taal === "leads_waarde") return `${WAARDE_ZIN[p.waardeReden ?? ""] ?? WAARDE_ZIN_ALGEMEEN} ${NAAST_LEADS}`;
      if (p.taal !== "leads") return null;
      return p.waardeReden === "telwaarde"
        ? "De conversiewaarde in Google Ads is een vaste waarde per conversie en geen omzet. Daarom leads en CPL, zonder ROAS."
        : "Leads en CPL staan voorop. ROAS en conversiewaarde staan er alleen naast als de conversiewaarde aantoonbaar omzet is.";
    case "ecommerce":
      if (p.taal !== "omzet" || p.heeftOmzet !== false) return null;
      return `Er is voor deze klant nog geen omzet gemeten, dus omzet en ROAS zeggen hier nog niets.${p.metInstellingen ? " Kijk bij Instellingen, Doelen & meten of de conversiewaarde wordt meegestuurd." : ""}`;
    default:
      return null;
  }
}

// ── Wat het sjabloon op een kanaaltabblad zichtbaar doet (de editor en de regel "Weergave:") ─────────

/**
 *   overzicht-en-woorden  meer kanalen: het sjabloon geldt voor Alle kanalen en de woorden op elk tabblad.
 *   tabblad               één kanaal, geen eigen kanaalindeling: het sjabloon bepaalt de blokken van dit
 *                         tabblad (het Overzicht van de klant), zonder omzet ook de woorden.
 *   bureau-gaat-voor      één kanaal, het sjabloon komt uit de bureaustandaard en het bureau heeft een eigen
 *                         kanaalindeling: die staat er tot er voor de klant een sjabloon gekozen is.
 *   eigen-gaat-voor       één kanaal met een eigen kanaalindeling: die blijft staan; het sjabloon bepaalt
 *                         hier alleen de woorden (zonder omzet) en het klantrapport.
 */
export type SjabloonEffect = "overzicht-en-woorden" | "tabblad" | "bureau-gaat-voor" | "eigen-gaat-voor";

/**
 * Wat opslaan van een ander sjabloon op dit tabblad zichtbaar maakt. `eenKanaal`: de klant heeft geen
 * tabblad Alle kanalen. `eigenKanaalIndeling`: de klant heeft voor dit kanaal zelf een indeling opgeslagen.
 * `bron`: waar de lijst van het tabblad nu vandaan komt (zonder adresbalk); "bureau" bij één kanaal zonder
 * eigen indeling = de kanaalindeling van het bureau gaat voor het sjabloon van de bureaustandaard.
 */
export function sjabloonEffectOpKanaal(p: { eenKanaal: boolean; eigenKanaalIndeling: boolean; bron?: KanaalIndelingBron }): SjabloonEffect {
  if (!p.eenKanaal) return "overzicht-en-woorden";
  if (p.eigenKanaalIndeling) return "eigen-gaat-voor";
  return p.bron === "bureau" ? "bureau-gaat-voor" : "tabblad";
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
  if (effect === "bureau-gaat-voor") {
    if (gekozenLabel === SJABLOON_LABEL.standaard) return "Na opslaan geldt Standaard, en volgt dit tabblad de kanaalindeling van het bureau.";
    return gekozenLabel
      ? `Deze klant heeft één kanaal, dus dit tabblad is zijn Overzicht. Na opslaan bepaalt ${gekozenLabel} de blokken van dit tabblad${woorden}, in plaats van de kanaalindeling van het bureau.`
      : "Dit tabblad volgt de kanaalindeling van het bureau. Kies je hier een ander sjabloon voor deze klant, dan bepaalt dat na opslaan de blokken van dit tabblad.";
  }
  const wat = heeftOmzet === false ? "de woorden in de kerncijfers (leads of conversies) en de opbouw van het klantrapport" : "de opbouw van het klantrapport";
  return `Dit tabblad heeft een eigen indeling (stap 2), en die gaat voor het sjabloon. ${gekozenLabel ? `${gekozenLabel} opslaan` : "Het sjabloon"} bepaalt hier ${wat}; "Terug naar standaard" volgt weer de blokken van het sjabloon.`;
}

/** Mag de editor hier een sjabloon laten kiezen? Sinds het besluit van 12 december 2026 altijd: elk effect is zichtbaar. */
export function sjabloonKiesbaar(effect: SjabloonEffect): boolean {
  return effect === "overzicht-en-woorden" || effect === "tabblad" || effect === "bureau-gaat-voor" || effect === "eigen-gaat-voor";
}

/** Laat de editor bij een klik op een kaartje de blokken van dat sjabloon als voorbeeld zien? Alleen als ze na Opslaan blijven staan. */
export function sjabloonToontVariant(effect: SjabloonEffect): boolean {
  return effect === "tabblad" || effect === "bureau-gaat-voor";
}

/**
 * De omschrijving op het kaartje van een sjabloon als het sjabloon dit kanaaltabblad zet (effect "tabblad"
 * of "bureau-gaat-voor"): de blokken van de kanaalvariant, met hun namen uit de kanaalcatalogus. De
 * omschrijving van het Overzicht (SJABLOON_UITLEG) beloofde daar blokken die het tabblad niet toont
 * (review 12 december 2026).
 */
export function kanaalVariantOmschrijving(s: SjabloonId, k: Kanaal): string {
  const v = kanaalSjabloonVariant(s, k);
  if (!v) return `Het tabblad ${KANAAL_NAAM[k]} zoals het altijd was.`;
  const namen = v.map((b) => kanaalDefinitie(k, b.id).naam.toLowerCase());
  const lijst = namen.length > 1 ? `${namen.slice(0, -1).join(", ")} en ${namen[namen.length - 1]}` : namen[0];
  return `${lijst.charAt(0).toUpperCase()}${lijst.slice(1)}.`;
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
