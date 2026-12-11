// AUTO-APPLY (automatisch toegepaste aanbevelingen van Google): welke aan mogen staan, en wat de rest is.
//
// Besluit eigenaar (11 december 2026): bijna alles hoort UIT. Alleen deze twee mogen aan blijven:
//   - geoptimaliseerde advertentierotatie (OPTIMIZE_AD_ROTATION);
//   - conflicterende uitsluitingszoekwoorden verwijderen ("heb ik niet veel op tegen").
// Elk ander ACTIEF Auto-Apply-type is een bevinding: in de Second Opinion (#41 "Staan er AAR's aan?", sectie
// Settings) en in de maandanalyse (een diagnose met de vraag of de klant dit bewust aan heeft), met de lijst van wat
// aan staat.
//
// TWEE BRONNEN (review 11 december 2026, B1):
//   1. de abonnementen uit de sync (ads_auto_apply_abonnementen, migratie 141, NIET GEDRAAID; lib/sync/pakket1.ts),
//      wekelijks opgehaald via recommendation_subscription;
//   2. de wijzigingsgeschiedenis (ads_change_history, client_type GOOGLE_ADS_RECOMMENDATIONS_SUBSCRIPTION, laatste
//      AUTO_APPLY_GESCHIEDENIS_DAGEN dagen): staat al in de database, kost geen quotum. Elke Auto-Apply-wijziging die
//      geen verwijderde UITSLUITING (negative=true) en geen advertentierotatie is, is een bevinding, wat het abonnement
//      ook zegt. Aanleiding: live stonden er bij één klant 86 verwijderde POSITIEVE brede zoekwoorden (16 tot
//      23 november) en bij een andere een toegevoegd breed zoekwoord, door Auto-Apply. Of de API elk type toont dat in de
//      interface aan staat, is niet live nagekeken; een abonnementenlijst zonder ongewenste typen zei dan "Goed" naast
//      een maandanalyse met wijzigingen "(door Auto-Apply)".
// "Goed" alleen als BEIDE bronnen gemeten zijn en geen van beide iets ongewensts toont. Een bevinding uit één bron is
// genoeg. Zonder bevinding en zonder een van de twee: NIET BEOORDEELD, nooit "goed".
//
// DE ENUMNAAM van "conflicterende uitsluitingszoekwoorden verwijderen" is niet live nagekeken (geen live aanroepen in
// deze bouw). OPTIMIZE_AD_ROTATION staat letterlijk in RecommendationType; voor de uitsluitingen telt elk type met
// NEGATIVE en CONFLICT allebei in de naam als toegestaan (ruim, review K2: een te smal patroon maakte het toegestane
// type een valse bevinding). De sync logt elk type dat hij voor het eerst ziet (lib/sync/pakket1.ts). Ziet de eerste
// echte stand er anders uit, dan hier aanpassen, met een regel in lib/analysis/__auto_apply_test.ts.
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

/** Een soort Auto-Apply-wijziging uit de wijzigingsgeschiedenis, met hoe vaak en één voorbeeld (zoekwoordtekst). */
export interface AutoApplyWijziging {
  soort: string;
  aantal: number;
  voorbeeld: string | null;
}

/** Wat de wijzigingsgeschiedenis over Auto-Apply zegt; null = niet gemeten (niet te lezen). */
export interface AutoApplyGeschiedenis {
  /** Het venster in dagen. */
  dagen: number;
  /** Aantal wijzigingen die onder de twee toegestane vallen. */
  toegestaan: number;
  /** De andere wijzigingen, per soort: de bevinding. */
  ongewenst: AutoApplyWijziging[];
  /** Of de lezing op de limiet stuitte (de aantallen zijn dan een ondergrens). */
  afgekapt: boolean;
}

/**
 * Alles wat er over Auto-Apply bekend is. `abonnementenTabel` false: migratie 141 is niet gedraaid (dan zegt de
 * maandanalyse niets, tenzij de geschiedenis een bevinding heeft; review K6).
 */
export interface AutoApplyBewijs {
  abonnementen: AutoApplyStand | null;
  geschiedenis: AutoApplyGeschiedenis | null;
  abonnementenTabel: boolean;
}

export interface AutoApplyOordeel {
  /**
   * niet_beoordeeld: een bron ontbreekt en geen van beide toont iets ongewensts. goed: beide gemeten, niets ongewensts.
   * bevinding: een ongewenst type aan, of een ongewenste Auto-Apply-wijziging in de geschiedenis.
   */
  status: "niet_beoordeeld" | "goed" | "bevinding";
  /** Actief en toegestaan (de twee van de eigenaar). */
  toegestaan: string[];
  /** Actief en niet toegestaan (abonnementen). */
  ongewenst: string[];
  /** Ongewenste Auto-Apply-wijzigingen uit de geschiedenis. */
  ongewensteWijzigingen: AutoApplyWijziging[];
}

/** Een stand ouder dan dit is niet de stand van vandaag (twee keer de wekelijkse ophaal; zelfde regel als sync-stand.ts). */
export const AUTO_APPLY_STAND_MAX_DAGEN = 14;

/** De typen die aan mogen staan (besluit eigenaar 11 december 2026). */
export const AUTO_APPLY_TOEGESTAAN_EXACT: readonly string[] = ["OPTIMIZE_AD_ROTATION"];
/** Conflicterende uitsluitingszoekwoorden verwijderen: de enumnaam is niet live nagekeken (kop); NEGATIVE en CONFLICT. */
export function isConflicterendeUitsluitingenType(type: string): boolean {
  const t = type.trim().toUpperCase();
  return t.includes("NEGATIVE") && t.includes("CONFLICT");
}

export function isToegestaanAutoApply(type: string): boolean {
  const t = type.trim().toUpperCase();
  return AUTO_APPLY_TOEGESTAAN_EXACT.includes(t) || isConflicterendeUitsluitingenType(t);
}

/** Een type in woorden (de bekende uit RecommendationType); onbekend: de code zelf, zodat niets wegvalt. */
export function autoApplyTypeTekst(type: string): string {
  const t = type.trim().toUpperCase();
  if (isConflicterendeUitsluitingenType(t)) return "conflicterende uitsluitingszoekwoorden verwijderen";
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

// ── De wijzigingsgeschiedenis ───────────────────────────────────────────────

/** De client_type van een wijziging die Google via Auto-Apply deed (ChangeClientType). */
export const AUTO_APPLY_CLIENT_TYPE = "GOOGLE_ADS_RECOMMENDATIONS_SUBSCRIPTION";
/** Het venster: change_event gaat bij Google 30 dagen terug, en een maand is wat de maandanalyse beschouwt. */
export const AUTO_APPLY_GESCHIEDENIS_DAGEN = 30;

type Rij = Record<string, unknown>;

/** Het object in old_value/new_value ({"adGroupCriterion": {...}}): de eerste waarde, of null. Puur. */
function wijzigingObject(json: unknown): Rij | null {
  if (typeof json !== "string" || !json.trim()) return null;
  try {
    const o = JSON.parse(json) as unknown;
    if (!o || typeof o !== "object") return null;
    const eerste = Object.values(o as Rij)[0];
    return eerste && typeof eerste === "object" ? eerste as Rij : null;
  } catch {
    return null;
  }
}

/** Het object waar de wijziging over gaat: bij REMOVE de oude stand, anders de nieuwe. Puur. */
function onderwerp(r: Rij): Rij | null {
  const verwijderd = String(r.change_type ?? "").toUpperCase() === "REMOVE";
  return wijzigingObject(verwijderd ? r.old_value : r.new_value) ?? wijzigingObject(verwijderd ? r.new_value : r.old_value);
}

const velden = (r: Rij): string[] => String(r.changed_fields ?? "").split(",").map((v) => v.trim()).filter(Boolean);

/**
 * Valt deze Auto-Apply-wijziging onder de twee die aan mogen? Puur.
 *   - advertentierotatie: elke gewijzigde kolom is de rotatie (adRotationMode);
 *   - conflicterende uitsluitingen: het VERWIJDEREN van een criterium met negative=true. Een verwijderd positief
 *     zoekwoord (negative=false) is iets anders en telt niet (live: 86 zulke wijzigingen bij één klant).
 */
export function isToegestaneAutoApplyWijziging(r: Rij): boolean {
  const vs = velden(r);
  if (vs.length > 0 && vs.every((v) => /adRotationMode/i.test(v))) return true;
  const soort = String(r.change_type ?? "").toUpperCase();
  const bron = String(r.resource_type ?? "").toUpperCase();
  if (soort === "REMOVE" && bron.endsWith("CRITERION")) return wijzigingObject(r.old_value)?.negative === true;
  return false;
}

const SOORT_TEKST: Record<string, string> = { CREATE: "toegevoegd", UPDATE: "gewijzigd", REMOVE: "verwijderd" };
const BRON_TEKST: Record<string, string> = {
  CAMPAIGN: "campagne-instelling", CAMPAIGN_BUDGET: "campagnebudget", AD_GROUP: "advertentiegroep-instelling",
  AD_GROUP_AD: "advertentie", AD: "advertentie", ASSET: "asset", CAMPAIGN_ASSET: "asset", AD_GROUP_ASSET: "asset",
  CUSTOMER_ASSET: "asset", AD_GROUP_BID_MODIFIER: "bodaanpassing", AD_GROUP_CRITERION: "criterium", CAMPAIGN_CRITERION: "criterium",
};

/** De soort in woorden ("zoekwoord (BROAD) verwijderd"), en het voorbeeld (de zoekwoordtekst). Puur. */
export function autoApplyWijzigingSoort(r: Rij): { soort: string; voorbeeld: string | null } {
  const ct = String(r.change_type ?? "").toUpperCase();
  const rt = String(r.resource_type ?? "").toUpperCase();
  const o = onderwerp(r);
  const kw = o && typeof o.keyword === "object" && o.keyword ? o.keyword as Rij : null;
  let wat = BRON_TEKST[rt] ?? rt;
  if (kw) wat = `${o?.negative === true ? "uitsluitingszoekwoord" : "zoekwoord"}${kw.matchType ? ` (${String(kw.matchType)})` : ""}`;
  return { soort: `${wat} ${SOORT_TEKST[ct] ?? ct.toLowerCase()}`, voorbeeld: kw && typeof kw.text === "string" ? kw.text : null };
}

/**
 * Wat de wijzigingsgeschiedenis over Auto-Apply zegt, uit de rijen van ads_change_history. null (niet te lezen) blijft
 * null: niet gemeten. Alleen rijen met client_type GOOGLE_ADS_RECOMMENDATIONS_SUBSCRIPTION binnen `dagen` voor `nu`.
 * Puur.
 */
export function autoApplyGeschiedenisUitRijen(
  rijen: readonly Rij[] | null, nu: Date, opties: { dagen?: number; afgekapt?: boolean } = {},
): AutoApplyGeschiedenis | null {
  if (!rijen) return null;
  const dagen = opties.dagen ?? AUTO_APPLY_GESCHIEDENIS_DAGEN;
  const vanaf = nu.getTime() - dagen * 86_400_000;
  let toegestaan = 0;
  const groepen = new Map<string, AutoApplyWijziging>();
  for (const r of rijen) {
    if (String(r.client_type ?? "").toUpperCase() !== AUTO_APPLY_CLIENT_TYPE) continue;
    const t = Date.parse(String(r.change_datetime ?? ""));
    if (!Number.isFinite(t) || t < vanaf || t > nu.getTime()) continue;
    if (isToegestaneAutoApplyWijziging(r)) { toegestaan += 1; continue; }
    const { soort, voorbeeld } = autoApplyWijzigingSoort(r);
    const g = groepen.get(soort) ?? { soort, aantal: 0, voorbeeld };
    g.aantal += 1;
    groepen.set(soort, g);
  }
  const ongewenst = [...groepen.values()].sort((a, b) => b.aantal - a.aantal || a.soort.localeCompare(b.soort));
  return { dagen, toegestaan, ongewenst, afgekapt: opties.afgekapt === true };
}

/** Het aantal ongewenste Auto-Apply-wijzigingen in de geschiedenis. Puur. */
export function aantalOngewensteWijzigingen(g: AutoApplyGeschiedenis | null | undefined): number {
  return (g?.ongewenst ?? []).reduce((som, w) => som + w.aantal, 0);
}

/** De ongewenste wijzigingen als opsomming ("86x zoekwoord (BROAD) verwijderd, bijv. \"houten tafel\""). Puur. */
export function autoApplyWijzigingenLijst(ws: readonly AutoApplyWijziging[]): string {
  return ws.map((w) => `${w.aantal}x ${w.soort}${w.voorbeeld ? `, bijv. "${w.voorbeeld}"` : ""}`).join("; ");
}

/**
 * Het oordeel over alles wat bekend is (kop: twee bronnen). Een bevinding uit één bron is genoeg; "goed" alleen met
 * beide bronnen gemeten en niets ongewensts; anders niet beoordeeld, nooit goed. Puur.
 */
export function beoordeelAutoApply(bewijs: AutoApplyBewijs | null | undefined): AutoApplyOordeel {
  const ab = bewijs?.abonnementen ?? null;
  const gs = bewijs?.geschiedenis ?? null;
  const toegestaan = ab ? ab.actief.filter(isToegestaanAutoApply) : [];
  const ongewenst = ab ? ab.actief.filter((t) => !isToegestaanAutoApply(t)) : [];
  const ongewensteWijzigingen = gs?.ongewenst ?? [];
  const status = ongewenst.length > 0 || ongewensteWijzigingen.length > 0 ? "bevinding" : ab && gs ? "goed" : "niet_beoordeeld";
  return { status, toegestaan, ongewenst, ongewensteWijzigingen };
}

/** Een bewijs met alleen de abonnementen (tests, en wie de geschiedenis niet heeft): de geschiedenis niet gemeten. */
export function bewijsUitAbonnementen(stand: AutoApplyStand | null): AutoApplyBewijs {
  return { abonnementen: stand, geschiedenis: null, abonnementenTabel: true };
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

/** Waar het oordeel op rust (kop): de zin bij elk oordeel. */
export const AUTO_APPLY_GRENS = "Gemeten via de Google Ads API: de Auto-Apply-instellingen en de wijzigingen die Auto-Apply de laatste 30 dagen deed.";

/** De zin bij niet beoordeeld. */
export const AUTO_APPLY_NIET_GEMETEN = "De Auto-Apply-instellingen of de wijzigingsgeschiedenis zijn (nog) niet opgehaald. Controleer in Google Ads onder Aanbevelingen > Automatisch toepassen; alleen geoptimaliseerde advertentierotatie en het verwijderen van conflicterende uitsluitingszoekwoorden horen aan te staan.";
