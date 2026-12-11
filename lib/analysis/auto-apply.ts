// AUTO-APPLY (automatisch toegepaste aanbevelingen van Google): welke aan mogen staan, en wat de rest is.
//
// Besluit eigenaar (11 december 2026): bijna alles hoort UIT. Alleen deze twee mogen aan blijven:
//   - geoptimaliseerde advertentierotatie (OPTIMIZE_AD_ROTATION);
//   - conflicterende uitsluitingszoekwoorden verwijderen ("heb ik niet veel op tegen").
// Elk ander ACTIEF Auto-Apply-type is een bevinding: in de Second Opinion (#41 "Staan er AAR's aan?", sectie
// Settings) en in de maandanalyse (een diagnose met de vraag of de klant dit bewust aan heeft), met de lijst van wat
// aan staat.
//
// De stand komt uit de sync (ads_auto_apply_abonnementen, migratie 141, NIET GEDRAAID; lib/sync/pakket1.ts), wekelijks
// opgehaald via recommendation_subscription. Zonder stand (geen tabel, nooit opgehaald, ouder dan STAND_MAX_DAGEN,
// leesfout): NIET BEOORDEELD, nooit "goed".
//
// DE ENUMNAAM van "conflicterende uitsluitingszoekwoorden verwijderen" is niet live nagekeken (geen live aanroepen in
// deze bouw). OPTIMIZE_AD_ROTATION staat letterlijk in RecommendationType; voor de uitsluitingen telt elk type met
// CONFLICTING_NEGATIVE in de naam als toegestaan. Ziet de eerste echte stand er anders uit, dan hier aanpassen, met
// een regel in lib/analysis/__auto_apply_test.ts.
//
// Puur en zonder IO. Getest in lib/analysis/__auto_apply_test.ts.

/** Een abonnement zoals de sync het bewaart (jsonb in ads_auto_apply_abonnementen.abonnementen). */
export interface AutoApplyRegel {
  type: string;
  status: string;
}

/** De stand die de lezers krijgen; null = niet gemeten. */
export interface AutoApplyStand {
  /** De typen met status ENABLED. */
  actief: string[];
  /** Wanneer de sync de stand ophaalde (ISO), of null. */
  opgehaaldOp: string | null;
}

export interface AutoApplyOordeel {
  /** niet_beoordeeld: geen stand. goed: alleen toegestane typen (of niets) aan. bevinding: een ander type aan. */
  status: "niet_beoordeeld" | "goed" | "bevinding";
  /** Actief en toegestaan (de twee van de eigenaar). */
  toegestaan: string[];
  /** Actief en niet toegestaan: de bevinding. */
  ongewenst: string[];
}

/** Een stand ouder dan dit is niet de stand van vandaag (twee keer de wekelijkse ophaal; zelfde regel als sync-stand.ts). */
export const AUTO_APPLY_STAND_MAX_DAGEN = 14;

/** De typen die aan mogen staan (besluit eigenaar 11 december 2026). */
export const AUTO_APPLY_TOEGESTAAN_EXACT: readonly string[] = ["OPTIMIZE_AD_ROTATION"];
/** Conflicterende uitsluitingszoekwoorden verwijderen: de enumnaam is niet live nagekeken (kop). */
export const AUTO_APPLY_TOEGESTAAN_PATROON = /CONFLICTING_NEGATIVE/;

export function isToegestaanAutoApply(type: string): boolean {
  const t = type.trim().toUpperCase();
  return AUTO_APPLY_TOEGESTAAN_EXACT.includes(t) || AUTO_APPLY_TOEGESTAAN_PATROON.test(t);
}

/** Een type in woorden (de bekende uit RecommendationType); onbekend: de code zelf, zodat niets wegvalt. */
export function autoApplyTypeTekst(type: string): string {
  const t = type.trim().toUpperCase();
  if (AUTO_APPLY_TOEGESTAAN_PATROON.test(t)) return "conflicterende uitsluitingszoekwoorden verwijderen";
  const BEKEND: Record<string, string> = {
    OPTIMIZE_AD_ROTATION: "geoptimaliseerde advertentierotatie",
    CAMPAIGN_BUDGET: "budgetten aanpassen",
    FORECASTING_CAMPAIGN_BUDGET: "budgetten aanpassen (voorspelling)",
    MARGINAL_ROI_CAMPAIGN_BUDGET: "budgetten aanpassen (rendement)",
    MOVE_UNUSED_BUDGET: "ongebruikt budget verplaatsen",
    KEYWORD: "zoekwoorden toevoegen",
    USE_BROAD_MATCH_KEYWORD: "brede zoekwoorden gebruiken",
    KEYWORD_MATCH_TYPE: "zoekwoordtype verbreden",
    TEXT_AD: "advertenties toevoegen",
    RESPONSIVE_SEARCH_AD: "responsieve zoekadvertenties toevoegen",
    RESPONSIVE_SEARCH_AD_ASSET: "koppen en beschrijvingen toevoegen",
    RESPONSIVE_SEARCH_AD_IMPROVE_AD_STRENGTH: "advertentiesterkte verbeteren",
    TARGET_CPA_OPT_IN: "overstappen op doel-CPA",
    SET_TARGET_CPA: "een doel-CPA instellen",
    RAISE_TARGET_CPA: "doel-CPA verhogen",
    RAISE_TARGET_CPA_BID_TOO_LOW: "doel-CPA verhogen (bod te laag)",
    FORECASTING_SET_TARGET_CPA: "een doel-CPA instellen (voorspelling)",
    TARGET_ROAS_OPT_IN: "overstappen op doel-ROAS",
    SET_TARGET_ROAS: "een doel-ROAS instellen",
    LOWER_TARGET_ROAS: "doel-ROAS verlagen",
    FORECASTING_SET_TARGET_ROAS: "een doel-ROAS instellen (voorspelling)",
    MAXIMIZE_CONVERSIONS_OPT_IN: "overstappen op conversies maximaliseren",
    MAXIMIZE_CONVERSION_VALUE_OPT_IN: "overstappen op conversiewaarde maximaliseren",
    MAXIMIZE_CLICKS_OPT_IN: "overstappen op klikken maximaliseren",
    ENHANCED_CPC_OPT_IN: "overstappen op enhanced CPC",
    SEARCH_PARTNERS_OPT_IN: "zoekpartners aanzetten",
    DISPLAY_EXPANSION_OPT_IN: "uitbreiding naar het Display-netwerk",
    CALLOUT_ASSET: "highlights toevoegen",
    SITELINK_ASSET: "sitelinks toevoegen",
    CALL_ASSET: "belassets toevoegen",
    LEAD_FORM_ASSET: "formulierassets toevoegen",
    PERFORMANCE_MAX_OPT_IN: "Performance Max aanmaken",
    UPGRADE_LOCAL_CAMPAIGN_TO_PERFORMANCE_MAX: "lokale campagnes omzetten naar Performance Max",
    UPGRADE_SMART_SHOPPING_CAMPAIGN_TO_PERFORMANCE_MAX: "slimme Shopping omzetten naar Performance Max",
    MIGRATE_DYNAMIC_SEARCH_ADS_CAMPAIGN_TO_PERFORMANCE_MAX: "DSA omzetten naar Performance Max",
    PERFORMANCE_MAX_FINAL_URL_OPT_IN: "uitbreiding van de eind-URL in Performance Max",
    IMPROVE_PERFORMANCE_MAX_AD_STRENGTH: "advertentiesterkte van Performance Max verbeteren",
    DYNAMIC_IMAGE_EXTENSION_OPT_IN: "dynamische afbeeldingen aanzetten",
    CUSTOM_AUDIENCE_OPT_IN: "aangepaste doelgroepen toevoegen",
    IMPROVE_GOOGLE_TAG_COVERAGE: "Google-tag dekking verbeteren",
    REFRESH_CUSTOMER_MATCH_LIST: "Customer Match-lijst verversen",
  };
  return BEKEND[t] ?? t;
}

/**
 * De stand uit de rij van ads_auto_apply_abonnementen, of null als hij niet gemeten is: geen rij, geen tijd, een
 * tijd ouder dan AUTO_APPLY_STAND_MAX_DAGEN voor `nu`, of een abonnementenlijst die geen lijst is. Puur.
 */
export function autoApplyStandUitRij(rij: Record<string, unknown> | null | undefined, nu: Date): AutoApplyStand | null {
  if (!rij) return null;
  const op = typeof rij.opgehaald_op === "string" ? rij.opgehaald_op : null;
  const t = op ? Date.parse(op) : NaN;
  if (!Number.isFinite(t)) return null;
  if (nu.getTime() - t > AUTO_APPLY_STAND_MAX_DAGEN * 86_400_000) return null;
  const abonnementen = rij.abonnementen;
  if (!Array.isArray(abonnementen)) return null;
  const actief = [...new Set(abonnementen
    .map((a) => (a && typeof a === "object" ? a as Record<string, unknown> : {}))
    .filter((a) => String(a.status ?? "").toUpperCase() === "ENABLED")
    .map((a) => String(a.type ?? "").trim().toUpperCase())
    .filter(Boolean))].sort();
  return { actief, opgehaaldOp: op };
}

/** Wat de sync bewaart: alle abonnementen en de actieve typen. Puur. */
export function autoApplyNaarDb(abonnementen: readonly AutoApplyRegel[], clientId: string, nu: string): Record<string, unknown> {
  const actief = [...new Set(abonnementen.filter((a) => a.status === "ENABLED").map((a) => a.type))].sort();
  return { client_id: clientId, abonnementen: abonnementen.map((a) => ({ type: a.type, status: a.status })), actieve_types: actief, opgehaald_op: nu };
}

/** Het oordeel over een stand. Zonder stand: niet beoordeeld, nooit goed. Puur. */
export function beoordeelAutoApply(stand: AutoApplyStand | null): AutoApplyOordeel {
  if (!stand) return { status: "niet_beoordeeld", toegestaan: [], ongewenst: [] };
  const toegestaan = stand.actief.filter(isToegestaanAutoApply);
  const ongewenst = stand.actief.filter((t) => !isToegestaanAutoApply(t));
  return { status: ongewenst.length > 0 ? "bevinding" : "goed", toegestaan, ongewenst };
}

/** De typen in woorden, als opsomming met de code erbij (de code is wat de specialist in Google Ads terugvindt). */
export function autoApplyLijst(typen: readonly string[]): string {
  return typen.map((t) => {
    const tekst = autoApplyTypeTekst(t);
    return tekst === t ? t : `${tekst} (${t})`;
  }).join("; ");
}

/** De vraag aan de klant bij een bevinding (maandanalyse en Second Opinion). */
export const AUTO_APPLY_VRAAG = "Staan deze automatisch toegepaste aanbevelingen bewust aan? Alleen geoptimaliseerde advertentierotatie en het verwijderen van conflicterende uitsluitingszoekwoorden horen aan te staan.";

/** Wat de API niet toont, is niet beoordeeld (kop): de zin bij elk oordeel. */
export const AUTO_APPLY_GRENS = "Gemeten via de Google Ads API; een type dat de API niet toont, is niet beoordeeld.";

/** De zin bij niet beoordeeld. */
export const AUTO_APPLY_NIET_GEMETEN = "De Auto-Apply-instellingen zijn (nog) niet opgehaald. Controleer in Google Ads onder Aanbevelingen > Automatisch toepassen; alleen geoptimaliseerde advertentierotatie en het verwijderen van conflicterende uitsluitingszoekwoorden horen aan te staan.";
