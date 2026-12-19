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
  /**
   * Hoeveel ACTIEVE abonnementen een type hebben dat Google in de API niet benoemt (UNKNOWN, UNSPECIFIED). `actief` telt elk
   * type één keer; twee onbenoemde typen zijn er twee (jury 19 december 2026: "een type" terwijl er twee aan stonden).
   */
  onbenoemdAantal?: number;
}

/** Een soort Auto-Apply-wijziging uit de wijzigingsgeschiedenis, met hoe vaak en één voorbeeld (zoekwoordtekst). */
export interface AutoApplyWijziging {
  soort: string;
  aantal: number;
  voorbeeld: string | null;
}

/** Wat de wijzigingsgeschiedenis over Auto-Apply zegt; null = niet gemeten (niet te lezen). */
export interface AutoApplyGeschiedenis {
  /** Het venster in dagen (afgerond). */
  dagen: number;
  /** Begin en eind van het venster (ISO). De tekst noemt ze letterlijk (autoApplyVensterTekst), nooit "de laatste 30 dagen". */
  vanaf: string;
  tot: string;
  /**
   * Of geslaagde syncs van de wijzigingsgeschiedenis het HELE venster dekken (auto-apply-laden.ts). false: een deel van
   * het venster is niet gemeten, dus "0 ongewenste wijzigingen" zegt niets; een bevinding blijft wel staan (ondergrens).
   */
  volledig: boolean;
  /** Aantal wijzigingen die onder de twee toegestane vallen. */
  toegestaan: number;
  /**
   * De toegestane wijzigingen per campagne, dag en soort (jury 17 december 2026, derde ronde: vijf verwijderde
   * uitsluitingen in een merkcampagne stonden nergens, terwijl ze het zoekverkeer van die campagne veranderden). Toegestaan
   * is geen bevinding, maar wel iets om na te kijken. Ontbreekt in oudere aanroepen.
   */
  /**
   * Per dag, campagne en soort de toegestane wijzigingen. `voorbeelden`: hoogstens drie, voor de tekst; `teksten`: alle teksten
   * (hoogstens AUTO_APPLY_TEKSTEN_MAX per groep), zodat elke verwijderde uitsluiting tegen de eigen zoekwoorden gelegd kan worden
   * (Second Opinion, jury 19 december 2026).
   */
  toegestaanDetail?: Array<{ datum: string; campagne: string | null; soort: string; aantal: number; voorbeelden: string[]; teksten?: string[] }>;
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

/**
 * Hoe ver een sync van het eind van het venster mag liggen. Ouder: de laatste dag(en) van het venster zijn niet gemeten.
 * Jonger (na het eind, bij een terugtest met peildatum): een stand van de abonnementen van daarna is niet de stand op de
 * peildatum. De dagsync draait elke ochtend; 36 uur laat één gemiste ochtend toe, geen twee.
 */
export const AUTO_APPLY_SYNC_MARGE_UUR = 36;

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
  // UNKNOWN en UNSPECIFIED zijn geen type maar "Google benoemt het niet in deze API-versie" (jury 17 december 2026: de klant
  // zag de ruwe waarde "UNKNOWN" in #41).
  if (t === "UNKNOWN" || t === "UNSPECIFIED") return AUTO_APPLY_ONBENOEMD;
  return BEKEND[t] ?? t;
}

/** De tekst voor een Auto-Apply-type dat Google in deze API-versie niet benoemt (UNKNOWN). */
export const AUTO_APPLY_ONBENOEMD = "een type dat Google in de API niet benoemt (kijk het na in Google Ads, Aanbevelingen, Automatisch toepassen)";

/**
 * De typen die de sync in de log zet om na te kijken (review K2: hoe heet "conflicterende uitsluitingen verwijderen" echt):
 * elk type zonder eigen tekst, OOK UNKNOWN/UNSPECIFIED. Dat die de klant een nette zin tonen, mag de log niet stil maken
 * (review 17 december 2026). Uniek, in volgorde van voorkomen.
 */
export function autoApplyNakijkTypen(typen: readonly string[]): string[] {
  return [...new Set(typen.filter((t) => {
    const tekst = autoApplyTypeTekst(t);
    return tekst === t || tekst === AUTO_APPLY_ONBENOEMD;
  }))];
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
  // Van ná `nu` (een terugtest met peildatum): dat is niet de stand op dat moment.
  if (t - nu.getTime() > AUTO_APPLY_SYNC_MARGE_UUR * 3_600_000) return null;
  const abonnementen = rij.abonnementen;
  if (!Array.isArray(abonnementen)) return null;
  const aan = abonnementen
    .map((a) => (a && typeof a === "object" ? a as Record<string, unknown> : {}))
    .filter((a) => String(a.status ?? "").toUpperCase() === "ENABLED")
    .map((a) => String(a.type ?? "").trim().toUpperCase())
    .filter(Boolean);
  const actief = [...new Set(aan)].sort();
  const onbenoemdAantal = aan.filter((t) => t === "UNKNOWN" || t === "UNSPECIFIED").length;
  return { actief, opgehaaldOp: op, ...(onbenoemdAantal > 1 ? { onbenoemdAantal } : {}) };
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

/** Hoogstens zoveel teksten per groep toegestane wijzigingen (dag, campagne, soort): begrensd, ook bij duizenden wijzigingen. */
export const AUTO_APPLY_TEKSTEN_MAX = 50;

/**
 * Wat de wijzigingsgeschiedenis over Auto-Apply zegt, uit de rijen van ads_change_history. null (niet te lezen) blijft
 * null: niet gemeten. Alleen rijen met client_type GOOGLE_ADS_RECOMMENDATIONS_SUBSCRIPTION in het venster: van
 * `opties.vanaf` (anders `dagen` voor `nu`) tot `nu`. `opties.gedektVanaf`: vanaf wanneer geslaagde syncs de
 * geschiedenis dekken (null = niet); weggelaten telt het venster als gedekt. Puur.
 */
export function autoApplyGeschiedenisUitRijen(
  rijen: readonly Rij[] | null, nu: Date,
  opties: { dagen?: number; vanaf?: Date; afgekapt?: boolean; gedektVanaf?: Date | null } = {},
): AutoApplyGeschiedenis | null {
  if (!rijen) return null;
  const vanaf = opties.vanaf ? opties.vanaf.getTime() : nu.getTime() - (opties.dagen ?? AUTO_APPLY_GESCHIEDENIS_DAGEN) * 86_400_000;
  const dagen = Math.round((nu.getTime() - vanaf) / 86_400_000);
  const volledig = opties.gedektVanaf === undefined ? true : opties.gedektVanaf !== null && opties.gedektVanaf.getTime() <= vanaf;
  let toegestaan = 0;
  const toegestaanPer = new Map<string, { datum: string; campagne: string | null; soort: string; aantal: number; voorbeelden: string[]; teksten: string[] }>();
  const groepen = new Map<string, AutoApplyWijziging>();
  for (const r of rijen) {
    if (String(r.client_type ?? "").toUpperCase() !== AUTO_APPLY_CLIENT_TYPE) continue;
    const t = Date.parse(String(r.change_datetime ?? ""));
    if (!Number.isFinite(t) || t < vanaf || t > nu.getTime()) continue;
    if (isToegestaneAutoApplyWijziging(r)) {
      toegestaan += 1;
      const { soort, voorbeeld } = autoApplyWijzigingSoort(r);
      const datum = new Date(t).toISOString().slice(0, 10);
      const campagne = typeof r.campaign_name === "string" && r.campaign_name.trim() ? r.campaign_name : null;
      const k = `${datum}|${campagne ?? ""}|${soort}`;
      const g = toegestaanPer.get(k) ?? { datum, campagne, soort, aantal: 0, voorbeelden: [], teksten: [] };
      g.aantal += 1;
      if (voorbeeld && g.voorbeelden.length < 3 && !g.voorbeelden.includes(voorbeeld)) g.voorbeelden.push(voorbeeld);
      if (voorbeeld && g.teksten.length < AUTO_APPLY_TEKSTEN_MAX && !g.teksten.includes(voorbeeld)) g.teksten.push(voorbeeld);
      toegestaanPer.set(k, g);
      continue;
    }
    const { soort, voorbeeld } = autoApplyWijzigingSoort(r);
    const g = groepen.get(soort) ?? { soort, aantal: 0, voorbeeld };
    g.aantal += 1;
    groepen.set(soort, g);
  }
  const ongewenst = [...groepen.values()].sort((a, b) => b.aantal - a.aantal || a.soort.localeCompare(b.soort));
  return {
    dagen, vanaf: new Date(vanaf).toISOString(), tot: nu.toISOString(), volledig, toegestaan, ongewenst, afgekapt: opties.afgekapt === true,
    toegestaanDetail: [...toegestaanPer.values()].sort((a, b) => b.aantal - a.aantal || a.datum.localeCompare(b.datum)),
  };
}

/** Het aantal ongewenste Auto-Apply-wijzigingen in de geschiedenis. Puur. */
export function aantalOngewensteWijzigingen(g: AutoApplyGeschiedenis | null | undefined): number {
  return (g?.ongewenst ?? []).reduce((som, w) => som + w.aantal, 0);
}

/** De ongewenste wijzigingen als opsomming ("86x zoekwoord (BROAD) verwijderd, bijv. \"houten tafel\""). Puur. */
export function autoApplyWijzigingenLijst(ws: readonly AutoApplyWijziging[]): string {
  return ws.map((w) => `${w.aantal}x ${w.soort}${w.voorbeeld ? `, bijv. "${w.voorbeeld}"` : ""}`).join("; ");
}

const MAANDNAAM_AA = ["januari", "februari", "maart", "april", "mei", "juni", "juli", "augustus", "september", "oktober", "november", "december"];
/**
 * De toegestane wijzigingen die Auto-Apply WEL deed, met campagne en dag (jury 17 december 2026, derde ronde): geen
 * bevinding, maar een verwijderde uitsluiting laat zoektermen weer toe. Eén zin voor de Second Opinion (#41) en de
 * maandanalyse (AA-01; jury maandrun 18 december 2026, verbeterpunt 5: vijf merkuitsluitingen in Brand stonden nergens).
 * Leeg zonder detail. Begint met een spatie. Puur.
 */
export function autoApplyToegestaanZin(detail: NonNullable<AutoApplyGeschiedenis["toegestaanDetail"]>): string {
  if (detail.length === 0) return "";
  const dag = (iso: string) => `${Number(iso.slice(8, 10))} ${MAANDNAAM_AA[Number(iso.slice(5, 7)) - 1] ?? ""}`;
  return ` Toegestane wijzigingen die Auto-Apply deed: ${detail.slice(0, 3).map((d) => `${d.aantal}x ${d.soort}${d.campagne ? ` in ${d.campagne}` : ""} op ${dag(d.datum)}${d.voorbeelden.length > 0 ? ` (bijv. ${d.voorbeelden.map((v) => `"${v}"`).join(", ")})` : ""}`).join("; ")}${detail.length > 3 ? ` (+${detail.length - 3} meer)` : ""}.${detail.some((d) => /uitsluiting/.test(d.soort)) ? " Een verwijderde uitsluiting laat die zoektermen weer toe: kijk de zoektermen van die campagne sinds die dag na, vóór een besluit over haar budget of bod." : ""}`;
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
  // Een geschiedenis die het venster niet helemaal dekt (een mislukte of ontbrekende sync, review 11 december 2026)
  // kan een bevinding dragen, maar geen "goed".
  const status = ongewenst.length > 0 || ongewensteWijzigingen.length > 0 ? "bevinding" : ab && gs && gs.volledig && !gs.afgekapt ? "goed" : "niet_beoordeeld";
  return { status, toegestaan, ongewenst, ongewensteWijzigingen };
}

/** Een bewijs met alleen de abonnementen (tests, en wie de geschiedenis niet heeft): de geschiedenis niet gemeten. */
export function bewijsUitAbonnementen(stand: AutoApplyStand | null): AutoApplyBewijs {
  return { abonnementen: stand, geschiedenis: null, abonnementenTabel: true };
}

/** De typen in woorden, als opsomming met de code erbij (de code is wat de specialist in Google Ads terugvindt). */
export function autoApplyLijst(typen: readonly string[], onbenoemdAantal = 1): string {
  // UNKNOWN en UNSPECIFIED samen één regel, met het aantal (jury 19 december 2026: "een type" bij twee onbenoemde typen).
  let onbenoemdGenoemd = false;
  return typen.flatMap((t) => {
    const tekst = autoApplyTypeTekst(t);
    if (tekst === AUTO_APPLY_ONBENOEMD) {
      if (onbenoemdGenoemd) return [];
      onbenoemdGenoemd = true;
      return [onbenoemdAantal > 1 ? `${onbenoemdAantal} typen die Google in de API niet benoemt (kijk ze na in Google Ads, Aanbevelingen, Automatisch toepassen)` : tekst];
    }
    // Geen ruwe code achter een onbenoemd type (UNKNOWN).
    return [tekst === t ? tekst : `${tekst} (${t})`];
  }).join("; ");
}

/** De vraag aan de klant bij een bevinding uit de INSTELLINGEN (maandanalyse en Second Opinion): die staan nu aan. */
export const AUTO_APPLY_VRAAG = "Staan deze automatisch toegepaste aanbevelingen bewust aan? Alleen geoptimaliseerde advertentierotatie en het verwijderen van conflicterende uitsluitingszoekwoorden horen aan te staan.";

/**
 * De vraag bij een bevinding uit alleen de GESCHIEDENIS: in de verleden tijd. Dat Auto-Apply het deed, is gemeten; dat
 * het nu nog aan staat niet (review 11 december 2026: wie het op 1 december uitzette, kreeg tot 23 december de vraag
 * of het "bewust aan" staat).
 */
export const AUTO_APPLY_VRAAG_GESCHIEDENIS = "Auto-Apply heeft deze wijzigingen doorgevoerd. Staat dit type nog aan, en is dat bewust? Alleen geoptimaliseerde advertentierotatie en het verwijderen van conflicterende uitsluitingszoekwoorden horen aan te staan.";

/** Waar het oordeel op rust (kop): de zin bij elk oordeel. Het venster staat in de zin ervoor (autoApplyVensterTekst). */
export const AUTO_APPLY_GRENS = "Gemeten via de Google Ads API: de Auto-Apply-instellingen en de wijzigingen die Auto-Apply deed (wijzigingsgeschiedenis).";

const MAANDEN = ["januari", "februari", "maart", "april", "mei", "juni", "juli", "augustus", "september", "oktober", "november", "december"];
function datumTekst(iso: string, metJaar: boolean): string {
  const d = new Date(iso);
  const dag = new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Amsterdam", year: "numeric", month: "2-digit", day: "2-digit" }).format(d);
  const [j, m, dd] = dag.split("-").map(Number);
  return `${dd} ${MAANDEN[m - 1]}${metJaar ? ` ${j}` : ""}`;
}

/** Het venster in woorden ("tussen 1 november en 11 december 2026"), Amsterdamse dagen. Puur. */
export function autoApplyVensterTekst(g: Pick<AutoApplyGeschiedenis, "vanaf" | "tot">): string {
  const jaar = (iso: string) => new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Amsterdam", year: "numeric" }).format(new Date(iso));
  const zelfdeJaar = jaar(g.vanaf) === jaar(g.tot);
  return `tussen ${datumTekst(g.vanaf, !zelfdeJaar)} en ${datumTekst(g.tot, true)}`;
}

/**
 * Bij een bevinding uit alleen de geschiedenis: wat de instellingen zeggen. Gemeten zonder dit type: dat ze het niet
 * tonen. Niet gemeten: dat de huidige stand onbekend is. Anders (een bevinding uit de instellingen) null. Puur.
 */
export function autoApplyBronZin(bewijs: AutoApplyBewijs | null | undefined, o: AutoApplyOordeel): string | null {
  if (o.ongewenst.length > 0 || o.ongewensteWijzigingen.length === 0) return null;
  return bewijs?.abonnementen
    ? "De Auto-Apply-instellingen tonen dit type niet; de wijzigingsgeschiedenis wel."
    : "De Auto-Apply-instellingen zijn niet opgehaald: of dit type nu nog aan staat, is niet gemeten.";
}

/** Bij een geschiedenis die het venster niet helemaal dekt: de ondergrens in woorden, anders "". Puur. */
export function autoApplyDekkingZin(g: AutoApplyGeschiedenis | null | undefined): string {
  if (!g) return "";
  if (g.afgekapt) return " (afgekapt, het echte aantal is hoger)";
  return g.volledig ? "" : " (niet elke dag van dit venster is gesynchroniseerd; het echte aantal kan hoger zijn)";
}

/** De zin bij niet beoordeeld. */
export const AUTO_APPLY_NIET_GEMETEN = "De Auto-Apply-instellingen of de wijzigingsgeschiedenis zijn (nog) niet opgehaald. Controleer in Google Ads onder Aanbevelingen > Automatisch toepassen; alleen geoptimaliseerde advertentierotatie en het verwijderen van conflicterende uitsluitingszoekwoorden horen aan te staan.";
