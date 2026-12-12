// De sjablonen als lijsten blok-ids (ontwerp dashboard-indelingen, sectie 4 en 7).
//
// Code en geen database: de rookproef, de cijfercontrole en de tests openen een sjabloon zonder
// sleutels, en een sjabloon dat in de database zou staan, kon per omgeving anders zijn.
//
// ── STANDAARD IS HET OVERZICHT VAN VANDAAG ──────────────────────────────────
//
// Het ontwerp schetste Standaard als "Kanaalkaarten, Kerncijfers, Verloop, Kanaaltotalen,
// Verdeling, Doel, Wat nu", maar zei er ook bij: gelijk aan het huidige Overzicht, zodat de
// cijfercontrole ongewijzigd blijft. Het tweede wint. Het Overzicht heeft vandaag twee
// weergaven met een andere volgorde (de vertrouwde en de nieuwe, lib/weergave.ts), dus Standaard
// heeft er ook twee. Ze staan hieronder in de volgorde waarin de bron ze tekent; dat legt
// lib/indeling/__catalogus_sjablonen_test.ts naast de merktekens "blok:<id>" in de bron. Met
// Standaard tekent de pagina zijn eigen, ongewijzigde opmaak (isStandaardOpmaak); de lijst zegt
// alleen WAT er staat, zodat de editor en de validator het kennen.
//
// Wat welk blok werd:
//   vertrouwde weergave
//     kerncijfers   de KPI-band onder de kanaaltabs (PeriodSummary, kop)
//     gezondheid    Account Health per kanaal (KanaalHealthRanking)
//     pacing        de pacing van de lopende maand (BlendedPacing)
//     geo           de wereldkaart met de ranglijst eronder (GeoMapCard, GeoRanglijstCard)
//     beursweken    "Prestaties richting de beurs" (FairWeeksView)
//     doel          de jaarkaarten van het Jaaroverzicht: doel tegen prognose per KPI (MetricCardsView)
//     jaarprognose  de jaargrafiek van het Jaaroverzicht (PerformanceChartView)
//     maandtrend    "Spend per kanaal per maand" (GroupedMonthlyBars)
//     verdeling     de ringen per kanaal (CampaignTypeSplit)
//     kanaaltotalen de tabel "Cross-channel (blended)" met de merktekens kanaaltotaal-*
//   nieuwe weergave (volgorde sinds 7 december 2026, besluit eigenaar: Gezondheid en pacing direct
//   onder de kerncijfers en de grafiek, de beurs direct daarna, het logboek lager, de markten daarna)
//     kanaalkaarten, kerncijfers, maandtrend   de bovenkant (OverzichtBovenkant, kop)
//     gezondheid    de ranking, onderbouwing achter een klik
//     verdeling     de kostenverdeling in één regel, de ringen achter een klik
//     pacing, jaarprognose   de ene kaart PacingJaaroverzicht
//     kanaaltotalen de tabel achter "Toon als tabel"
//     beursweken    "Prestaties richting de beurs", compact
//     logboek       "Wat er gebeurde": aandacht bovenaan, routine samengevat (OverzichtLogboek)
//     geo           de wereldkaart met de ranglijst ernaast
//     watnu         de open voorstellen en to-do's onderaan (OverzichtWatNu)
//   De vertrouwde weergave had dit probleem niet: daar staan gezondheid en pacing al direct onder de
//   kerncijfers, naast de wereldkaart; die volgorde is ongewijzigd.

import { isSjabloonId, type SjabloonId } from "@/lib/benchmark/sjabloon-voorstel";
import { BLOK_CATALOGUS, type BlokId, type BlokMetric, type Weergave } from "./catalogus";

export const STANDAARD_PER_WEERGAVE: Readonly<Record<Weergave, readonly BlokId[]>> = {
  oud: ["kerncijfers", "gezondheid", "pacing", "geo", "beursweken", "doel", "jaarprognose", "maandtrend", "verdeling", "kanaaltotalen"],
  nieuw: ["kanaalkaarten", "kerncijfers", "maandtrend", "gezondheid", "verdeling", "pacing", "jaarprognose", "kanaaltotalen", "beursweken", "logboek", "geo", "watnu"],
};

/** De andere sjablonen, in de volgorde van ontwerp sectie 4; dezelfde lijst in beide weergaven. */
export const SJABLOON_BLOKKEN: Readonly<Record<Exclude<SjabloonId, "standaard">, readonly BlokId[]>> = {
  ecommerce: ["kerncijfers", "maandtrend", "kanaalkaarten", "doel", "jaarprognose", "campagnes", "pacing"],
  leadgen_b2b: ["kerncijfers", "kanaalkaarten", "doel", "pacing", "maandtrend", "campagnes", "weglekken"],
  lokaal: ["kerncijfers", "maandtrend", "kanaalkaarten", "pacing", "campagnes", "watnu"],
  // Pacing voor de beursweken (besluit eigenaar 7 december 2026): eerst het tempo, de beurs direct daarna.
  beurs: ["kerncijfers", "pacing", "beursweken", "kanaalkaarten", "geo", "campagnes"],
  // Geen tabellen, hooguit vijf blokken: de keuze voor het klantrapport en de directeur.
  management: ["kerncijfers", "doel", "maandtrend", "verdeling", "jaarprognose"],
};

/**
 * Eén zin per sjabloon voor het aanpaspaneel (stap 1 "Kies een sjabloon"). Alleen wat het sjabloon
 * echt doet: de blokken hierboven, en de kanaaltaal alleen waar kiesKanaaltaal hem aan het sjabloon
 * koppelt (Leadgen B2B spreekt van leads, maar alleen bij een klant zonder omzet). Niet de teksten van
 * de schets: "per vestiging of regio" en "LinkedIn prominent" bestaan in de blokken niet.
 */
export const SJABLOON_UITLEG: Readonly<Record<SjabloonId, string>> = {
  standaard: "Het volledige Overzicht zoals het altijd stond, met gezondheid, pacing, prognose en kanaaltotalen.",
  ecommerce: "Verloop, doel en jaarprognose voorop, met de campagnes en de pacing van de maand.",
  leadgen_b2b: "Doel, pacing, campagnes en waar budget weglekt; leads en CPL voorop, ROAS alleen bij echte waarde.",
  lokaal: "Kort en praktisch: verloop, pacing van de maand, campagnes en de open acties.",
  beurs: "Op weg naar de beurs: pacing, prestaties per week richting de beurs, markten en campagnes.",
  management: "Kort en zonder tabellen: doel, verloop, verdeling over kanalen en jaarprognose.",
};

export function sjabloonBlokken(sjabloon: SjabloonId, weergave: Weergave): readonly BlokId[] {
  return sjabloon === "standaard" ? STANDAARD_PER_WEERGAVE[weergave] : SJABLOON_BLOKKEN[sjabloon];
}

/**
 * Eén blok in een eigen indeling (fase 4). Zo staat het ook in dashboard_indelingen.blokken: een lijst
 * objecten. Een oudere rij heeft alleen ids (een lijst tekst); de validator leest die als objecten
 * met alleen een id. Een veld dat ontbreekt volgt de catalogus: `voorKlant` de standaard van het blok
 * (nietVoorKlant), `metric` de eerste reeks van zijn tekening.
 */
export interface BlokInstelling {
  id: BlokId;
  /** false = "niet voor klant": de server laat het blok weg voor de rol viewer. */
  voorKlant?: boolean;
  metric?: BlokMetric;
}

/**
 * Een indeling: welk sjabloon, en of de blokken daarvan afwijken. `blokken` null = het sjabloon
 * volgen (zoals de opslag het ook schrijft: alleen de keuze, geen kopie van de lijst, zodat een
 * sjabloon dat later verandert ook bij die klant verandert).
 */
export interface DashboardIndeling {
  sjabloon: SjabloonId;
  blokken: readonly BlokInstelling[] | null;
}

/** Ziet de klant (de rol viewer) dit blok? Het blok zelf, anders de standaard uit de catalogus. */
export function voorKlantVan(b: BlokInstelling): boolean {
  return b.voorKlant ?? !BLOK_CATALOGUS[b.id].nietVoorKlant;
}

/** Alleen de ids, in volgorde. */
export function idsVan(blokken: readonly BlokInstelling[]): BlokId[] {
  return blokken.map((b) => b.id);
}

export const PRODUCTSTANDAARD: DashboardIndeling = { sjabloon: "standaard", blokken: null };

/** Tekent de pagina zijn eigen, ongewijzigde opmaak? Alleen bij Standaard zonder eigen blokken. */
export function isStandaardOpmaak(i: DashboardIndeling): boolean {
  return i.sjabloon === "standaard" && i.blokken === null;
}

/** De blokken van een indeling in deze weergave. */
export function blokkenVanIndeling(i: DashboardIndeling, weergave: Weergave): readonly BlokId[] {
  return i.blokken ? idsVan(i.blokken) : sjabloonBlokken(i.sjabloon, weergave);
}

/** De blokken van een indeling met hun instellingen; bij een sjabloon de standaard per blok. */
export function instellingenVanIndeling(i: DashboardIndeling, weergave: Weergave): BlokInstelling[] {
  return i.blokken ? i.blokken.map((b) => ({ ...b })) : sjabloonBlokken(i.sjabloon, weergave).map((id) => ({ id }));
}

export type IndelingBron = "url" | "keuze" | "bureau" | "product";

/**
 * Welke indeling het Overzicht toont: de adresbalk (lib/indeling/indeling-url.ts), dan de keuze van
 * de klant, dan de bureaustandaard, dan de productstandaard.
 *
 * EEN KEUZE ZONDER EIGEN BLOKKEN VOLGT DE BUREAUSTANDAARD als die hetzelfde sjabloon heeft (fase 5).
 * `blokken` null betekent in de opslag "de bovenliggende indeling volgen" (ontwerp sectie 7). Zonder
 * deze regel kreeg een klant die via de voorstelbalk of de bulklijst het sjabloon van de
 * bureaustandaard koos, de kale lijst van dat sjabloon en niet de blokken van het bureau. Een keuze
 * voor een ANDER sjabloon blijft dat sjabloon: dat is een bewuste afwijking van het bureau.
 * "Terug naar standaard" en "ook toepassen" schrijven geen sjabloonkeuze maar een volg-versie, die
 * hier als `keuze` null aankomt (lib/indeling/keuze-opslag.ts).
 *
 * NIET het voorstel: een voorstel wordt pas een indeling na "Gebruiken". Wie de voorstelbalk ziet,
 * ziet erboven nog het Overzicht van altijd; anders schoof het scherm om bij een regel die het
 * bureau nooit bevestigde. Zolang de keuze laadt (undefined) is het de standaard: wat er altijd
 * stond.
 */
export function kiesIndeling(p: {
  url: DashboardIndeling | null;
  keuze: DashboardIndeling | null | undefined;
  bureau: DashboardIndeling | null | undefined;
}): { indeling: DashboardIndeling; bron: IndelingBron } {
  if (p.url) return { indeling: p.url, bron: "url" };
  if (p.keuze) {
    if (p.keuze.blokken === null && p.bureau?.blokken && p.bureau.sjabloon === p.keuze.sjabloon) return { indeling: p.bureau, bron: "bureau" };
    return { indeling: p.keuze, bron: "keuze" };
  }
  if (p.bureau) return { indeling: p.bureau, bron: "bureau" };
  return { indeling: PRODUCTSTANDAARD, bron: "product" };
}

/** Alleen een sjabloon, zonder eigen blokken: wat fase 1 en 2 opslaan. */
export function alsIndeling(sjabloon: SjabloonId | null | undefined): DashboardIndeling | null {
  return sjabloon && isSjabloonId(sjabloon) ? { sjabloon, blokken: null } : null;
}

