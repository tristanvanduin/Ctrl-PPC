/**
 * Campagnetypes en biedstrategieën zoals de Second Opinion ze indeelt. Eén lijst, want de
 * controlepunten #34 t/m #42 hadden er elk een eigen: #36 en #39 keken naar DISPLAY/VIDEO, #38
 * naar DISPLAY/DISCOVERY, #42 naar DISPLAY/VIDEO/PMAX. Op Meubelvoorbeeld.com (8 december 2026)
 * draaide 'Remarketing #2' als DEMAND_GEN en SERVING, en toch stond er bij #36, #38 en #39 "Geen
 * Display/Video campagnes in dit account" en bij #42 "Goed: geen campagnes die plaatsingen
 * gebruiken". Demand Gen is de opvolger van Discovery en draait op YouTube, Discover en Gmail.
 */

/** Campagnetypes die op plaatsingen buiten de zoekresultaten draaien (#36, #39, #42). */
export const PLAATSING_TYPES: readonly string[] = ["DISPLAY", "VIDEO", "DISCOVERY", "DEMAND_GEN", "PERFORMANCE_MAX"];

/** Plaatsingstypes met doelgroeptargeting op advertentiegroepniveau (#38): PMax heeft geen advertentiegroepen. */
export const DOELGROEP_TYPES: readonly string[] = ["DISPLAY", "VIDEO", "DISCOVERY", "DEMAND_GEN"];

/** Leesbare namen, voor in de opmerkingen. */
const TYPE_NAAM: Record<string, string> = {
  DISPLAY: "Display",
  VIDEO: "Video",
  DISCOVERY: "Discovery",
  DEMAND_GEN: "Demand Gen",
  PERFORMANCE_MAX: "Performance Max",
  SEARCH: "Search",
  SHOPPING: "Shopping",
};

export function typeNaam(type: string): string {
  return TYPE_NAAM[type] ?? type;
}

export function isPlaatsingType(type: string): boolean {
  return PLAATSING_TYPES.includes(type);
}

export function isDoelgroepType(type: string): boolean {
  return DOELGROEP_TYPES.includes(type);
}

/**
 * Een campagne die niet meer draait omdat haar einddatum voorbij is. De sync haalt campagnes op
 * met status ENABLED, en daar zitten afgelopen experimenten bij: op Meubelvoorbeeld.com 8 van de
 * 23. Die tellen niet mee in een oordeel over hoe het account NU is ingericht.
 */
export function isBeeindigd(servingStatus: string | null | undefined): boolean {
  return servingStatus === "ENDED";
}

/**
 * Strategieën die altijd een doel hebben: zonder doel bestaan ze niet. Staat het doel in de
 * database op 0 of leeg, dan heeft de sync het niet kunnen lezen (bijvoorbeeld een
 * portfoliostrategie), en dan is het doel onbekend, niet afwezig.
 */
const STRATEGIE_MET_VERPLICHT_DOEL = ["TARGET_CPA", "TARGET_ROAS"];

/** Strategieën waar een doel optioneel bij kan (Maximaliseren met een tCPA of tROAS). */
const STRATEGIE_MET_OPTIONEEL_DOEL = ["MAXIMIZE_CONVERSIONS", "MAXIMIZE_CONVERSION_VALUE"];

/** Kan deze biedstrategie een CPA- of ROAS-doel hebben? Handmatig bieden en Klikken maximaliseren niet. */
export function kanDoelHebben(strategie: string): boolean {
  return STRATEGIE_MET_VERPLICHT_DOEL.includes(strategie) || STRATEGIE_MET_OPTIONEEL_DOEL.includes(strategie);
}

export type DoelStand = "met_doel" | "zonder_doel" | "onbekend" | "geen_doel_mogelijk";

/**
 * Heeft deze campagne een doel? "onbekend" is hier een echte uitkomst. Tot 10 december 2026 las de sync
 * geen portfoliostrategieën en geen doelen bij Maximaliseren (lib/api/google-ads.ts, getCampaignMetadata)
 * en schreef dan 0. Op Meubelvoorbeeld.com stond bidding_strategy_target op 0 voor alle 23
 * campagnes, ook voor de campagne op TARGET_CPA, en #16 zei "Slechts 0% heeft een doel".
 *
 * Sinds migratie 134 zegt bidding_target_bron waar het doel vandaan kwam. Alleen "geen" (gelezen, en er
 * is geen doel) geeft "zonder_doel"; zonder die kolom (een rij van vóór de reparatie, of migratie 134 niet
 * gedraaid) blijft een 0 bij Maximaliseren "onbekend", want dan is het net zo goed "niet gelezen".
 */
export function doelStand(c: { bidding_strategy: string; bidding_strategy_target: number | string | null; bidding_target_bron?: string | null }): DoelStand {
  if (!kanDoelHebben(c.bidding_strategy)) return "geen_doel_mogelijk";
  const doel = Number(c.bidding_strategy_target ?? 0);
  if (Number.isFinite(doel) && doel > 0) return "met_doel";
  if (c.bidding_target_bron === "geen" && STRATEGIE_MET_OPTIONEEL_DOEL.includes(c.bidding_strategy)) return "zonder_doel";
  // Een tCPA- of tROAS-campagne heeft per definitie een doel; alleen de waarde is onbekend.
  if (STRATEGIE_MET_VERPLICHT_DOEL.includes(c.bidding_strategy)) return "met_doel";
  return "onbekend";
}
