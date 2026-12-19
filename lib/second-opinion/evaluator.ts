/**
 * Second Opinion evaluation engine.
 *
 * Evaluates each template row against available account data.
 * Uses deterministic logic first; marks unsupported items clearly.
 *
 * Data loading strategy:
 *   1. Try Supabase first (fast, already synced)
 *   2. If Supabase is empty → fetch live from Google Ads API (for new leads)
 */

import { volledigheidVoorAnalyse } from "@/lib/sync/volledigheid-lezen";
import { databasisRedenVoorBronnen } from "@/lib/sync/volledigheid";
import {
  AUTO_APPLY_GRENS, AUTO_APPLY_NIET_GEMETEN, AUTO_APPLY_VRAAG, AUTO_APPLY_VRAAG_GESCHIEDENIS, autoApplyBronZin, autoApplyDekkingZin,
  autoApplyLijst, autoApplyToegestaanZin, autoApplyVensterTekst, autoApplyWijzigingenLijst, beoordeelAutoApply, type AutoApplyBewijs,
} from "@/lib/analysis/auto-apply";
import { laadAutoApplyBewijs } from "@/lib/analysis/auto-apply-laden";
import { logger } from "@/lib/logger";
import type { SupabaseClient } from "@supabase/supabase-js";
import { isBrowseNetwork } from "../pmax/network-split";
import { spendWeightedQualityScore } from "../analysis/metric-cross-checks";
import {
  IS_LOSS_ALARM_PCT,
  PMAX_PLACEMENT_MIN_COST,
  PMAX_EVALUATIE_WEKEN,
} from "../analysis/thresholds";
import { getTemplateForMode, type AuditMode, type TemplateRow } from "./template";
import {
  type AuditRowResult,
  type AuditRunContext,
  type AuditScore,
  type SecondOpinionRun,
  MEETCONTROLE_ID,
  calculateAllSummaries,
} from "./types";
import type {
  getConversionActions,
  getCampaignLocationTargets,
  getPMaxUrlExpansionSettings,
  getShoppingCampaignPriorities,
  getAdGroupTargetingSettings,
  getCampaignFrequencyCaps,
  GoogleAdsCredentials,
  PMaxUrlExpansionInfo,
  ShoppingPriorityInfo,
  AdGroupTargetingInfo,
  FrequencyCapInfo,
} from "../api/google-ads";
import { leesConversieactiesUitDb } from "@/lib/google-db/conversieacties-uit-db";
import { INSTELLING_NIET_OPGEHAALD, leesAuditInstellingen, type AuditLiveInstellingen } from "@/lib/google-db/live-uitzondering";
import { recordFetchFailure } from "../api/fetch-failures";
import { mergeConversionActionsWithLiveStatus } from "../client-settings";
import { today } from "../reporting-date";
// Dezelfde analyse als de assetkaart op het dashboard. Twee schermen die over dezelfde assets
// gaan en er langs twee rekenwijzen een ander oordeel over geven, is erger dan één streng oordeel.
import { analyseerAssetdekking, groepsactie, TYPES } from "../pmax/assetdekking";
import { BEWIJS_FACTOR_NUL, DREMPELS } from "../analysis/maand-v3/drempels";
import { afgekeurdMetKosten, aiMaxPerCampagne, assetsZonderConversie, landingsSoorten, lijstMeting, merkUitTitel, ASSET_ZWAK_CPA_FACTOR } from "./data-ernaast";
import { safeDiv } from "../util/math";
import { formatRoas } from "../forecast-format";
import { externAccountId } from "@/lib/tenancy/klanten";
import { googleToegangVoorKlant, type GoogleToegang } from "@/lib/tenancy/credentials";
import { withFetchFailures } from "../api/fetch-failures";
import {
  type BronSleutel,
  type BronStatussen,
  BRONNEN,
  BRONNEN_PER_PUNT,
  bronLabel,
  bronnenVanPunt,
  bronFoutTekst,
  korteFout,
  misluktKern,
  onbruikbareBronnen,
  puntGebruiktVenster,
  statusUitAntwoord,
  statusUitLijst,
} from "./bronnen";
import { type AuditVenster, dagenSindsEinde, kiesAuditVenster, maandBereik, maandNaam } from "./venster";
import { type MaandRij, MARGE_VRAAG, MEETCONTROLE_MIN_MAANDEN, meetcontrole } from "./meetcontrole";
import {
  type ActieInfo,
  type ActieMaandRij,
  type ConversieSoort,
  type Mix,
  SOORT_LABEL,
  accountSoort,
  isImport,
  mixTekst,
  mixVan,
  nietAankoopTekst,
  isBeginSignaal,
  nooitGeteld,
  soortKaart,
  soortVanActie,
  waardeSignalen,
  dubbeleAankooptags,
  buitenKolomTekst,
} from "./conversiemix";
import { bewijsZonderOpbrengst } from "@/lib/signals/toeval";
import { beoordeelZoektermen, isMerkCampagne, themaWoorden, type Uitsluitingen } from "./zoektermen";
import { DOELGROEP_TYPES, PLAATSING_TYPES, doelStand, isBeeindigd, typeNaam } from "./campagnetypes";
import { leesTekstLijst } from "./rsa";
import { opsomming } from "../util/tekst";
import { median } from "@/lib/util/stats";
import { metValutateken } from "@/lib/format/bedrag";
import { leesKlantValuta } from "@/lib/tenancy/klant-valuta";
import { alleRijen } from "@/lib/analysis/db-veilig";
import { laadUitsluitingenInventaris, telUitsluitingen } from "@/lib/analysis/uitsluitingen-telling";
import { leesLaatsteWebsiteAudit, type WebsiteStand } from "@/lib/website/opslag";
import { websitePuntOordeel, websiteRunContext } from "./website-punten";
import { verseMetadata } from "@/lib/sync/campagne-metadata-stand";
import { plausibeleBenutting } from "@/lib/sync/budget-stand";
import {
  type DagRij, type Levering, LEVERING_LEES_DAGEN, LOPEND_MIN_DAGEN, ZOEKTERM_LOPEND_MAX, benuttingOpLeverdagen, datumTekst, laatsteVolleDag, leveringZin,
  leveringsStand, merkLek, merkLekTekst, seizoensZin, splitsVerwijderd, botsendZin, nietMerkZoekwoorden, nietMerkZin, type EigenZoekwoord,
} from "./recente-stand";
import { tijdzoneUitRun } from "@/lib/sync/nacht-tijdzone";
import { type Wijziging, STILVAL_WIJZIGING_MARGE, STILVAL_WIJZIGING_MAX, gemistBijStilval, gemistZin, stilvalDiagnose } from "./stilval";
import { LIJST_MIN_LEDEN, AANKOOP_TE_VEEL_FACTOR, dubbeleMatchParen, inDubbelPaar, zeldenVertoond, rsaKwaliteit, campagneLopen, herstarts, herstartKetens, opvolgerVan, korteProeven, catchCampagnes, zonderMerk, feedDuplicaten, verdachteAankoopacties, zoektermOverlap, lijstAanbod, vreemdeTermen, searchPmaxOverlap, budgetReeksen, splitsingen, BUDGET_INSTABIEL_DAGEN, HERSTART_MAX_MAANDEN, PROEF_MAX_MAANDEN, CATCH_MAX_KOSTENAANDEEL, CATCH_MIN_RANKVERLIES } from "./echte-toetsen";
import type { CampagneLoop, LijstAanbod, RoasBreuk } from "./echte-toetsen";
import { ketenTekst, leerfaseBijHerstart, roasBreukVan } from "./echte-toetsen";
import {
  FEEDCODE_UITLEG, MERK_PMAX_KLEIN_AANDEEL, compact, MERK_PMAX_MAX_AANDEEL, OVERLAP_MAX_AANDEEL, eigenMerken, eindadressen, feedProblemenPerType, isHomepage,
  merkAandeelPmax, merkPositie, isMerkterm, beschrijvendeMerken, categorieWoorden, feedMerken, nergensPerMerk, plaatsingDomein, productOverlap, rommelSoort, spellingVarianten, zwaksteQsComponent, type MerkPerCampagne,
} from "./kansen";

const getal = (n: number) => new Intl.NumberFormat("nl-NL").format(Math.round(n));

/**
 * Een bedrag in de valuta van het account, afgerond op hele eenheden en met duizendtalscheiding:
 * "US$1.041", met EUR "€1.041" en onbekend "1.041". Tot 11 december 2026 zonder scheiding
 * ("US$323318"), terwijl de aantallen er wel een hadden.
 */
function bedrag(ctx: Pick<AccountContext, "valuta">, waarde: number): string {
  return metValutateken(getal(waarde), ctx.valuta ?? null);
}

/** Een bedrag met centen ("US$0,03"): voor een CPC, waar hele eenheden alles op nul zetten (#31). */
function bedragMetCenten(ctx: Pick<AccountContext, "valuta">, waarde: number): string {
  return metValutateken(new Intl.NumberFormat("nl-NL", { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(waarde), ctx.valuta ?? null);
}

// ── Account data context (loaded once per audit) ───────────────────────────

/** De uitsluitingen op PMax: per campagne het aantal, en (een deel van) de teksten met hun matchtype. */
export interface PmaxUitsluitingen {
  perCampagne: Record<string, number>;
  teksten: Array<{ tekst: string; match: string }>;
  /** Niet alle teksten of campagnes gelezen: de tellingen van merk en concurrent zijn een ondergrens. */
  afgekapt: boolean;
}

/** Een doelgroeplijst uit ads_user_lists. */
export interface GebruikersLijst {
  user_list_id: string;
  name: string | null;
  type: string | null;
  size_for_search: number | null;
  size_for_display: number | null;
  membership_status: string | null;
  account_user_list_status: string | null;
}

interface AccountContext {
  /** De laatste website-analyse (lib/website/opslag.ts) voor #1-8; ontbreekt: niet gelezen. */
  website?: WebsiteStand | null;
  /**
   * Auto-Apply voor #41 (lib/analysis/auto-apply.ts): de abonnementen uit de sync (migratie 141) en de Auto-Apply-
   * wijzigingen uit ads_change_history. null of ontbrekend: niet gemeten, dan "Niet beoordeeld".
   */
  autoApply?: AutoApplyBewijs | null;
  /** De live stand van de vier audit-instellingen (lib/google-db/live-uitzondering.ts), voor de run-context. */
  liveInstellingen?: AuditLiveInstellingen;
  clientId: string;
  /**
   * De valuta van het account (lib/tenancy/klant-valuta.ts), gezet in runSecondOpinionAudit. Hier
   * stond overal een hard euroteken; een Amerikaanse prospect zag € in elk bedrag (8 december 2026).
   * Onbekend of niet gezet: bedragen zonder valutateken.
   */
  valuta?: string | null;
  dataSource: "supabase" | "mixed";
  /** Status per bron (bronnen.ts): geladen, leeg, mislukt of niet opgehaald. */
  bronnen: BronStatussen;
  /** Over welke periode de maandtabellen gaan (venster.ts). */
  venster: AuditVenster;
  vandaag: string;
  /** ads_account_monthly, alle maanden (voor de meetcontrole). */
  accountMaand: MaandRij[];
  accountNaam: string | null;
  /** client_settings.conversion_lag_days, standaard 3. */
  vertragingDagen: number;
  campaignMonthly: Array<{ campaign_name: string; campaign_type: string | null; cost: number; conversions: number; conversions_value: number }>;
  /**
   * PMax-maandrijen met kosten over de twaalf maanden tot en met het venster (#27). Apart van
   * campaignMonthly, dat alleen de venstermaand heeft: een PMax die in januari en februari draaide,
   * was daar nooit te zien.
   */
  pmaxHistorie?: Array<{ campaign_name: string; month: string; cost: number; conversions_value: number }>;
  /** Kosten per land in de venstermaand; met de campagne (#43: kosten buiten het hoofdland per campagne). */
  geo: Array<{ country_code: string | null; cost: number; campaign_name?: string | null }>;
  /** Tellingen uit ads_negative_keywords; null als die niet gelezen konden worden. */
  uitsluitingen: Uitsluitingen | null;
  /** De uitsluitingen op de PMax-campagnes die nu aan staan (#23); null als niet gelezen. */
  pmaxUitsluitingen?: PmaxUitsluitingen | null;
  /** De doelgroeplijsten van het account (ads_user_lists, #35); null als niet gelezen. */
  gebruikersLijsten?: GebruikersLijst[] | null;
  conversionActions: Array<{ id: string; name: string; category: string; includedInDashboard: boolean }>;
  /**
   * De conversieacties zoals ads_conversion_actions ze heeft, met Google's categorie (PURCHASE, CONTACT, ...),
   * status, type en of ze in de conversiekolom tellen. Leeg als die tabel niets heeft.
   */
  conversieDetail?: ActieInfo[];
  /** ads_conversion_action_monthly over 24 maanden tot en met het venster: telling en waarde per actie per campagne. */
  actieMaand?: ActieMaandRij[];
  /**
   * De RECENTE STAND (recente-stand.ts; jury 18 december 2026). Elk null of ontbrekend: niet gelezen, en dan zegt geen punt er
   * iets over (een oudere aanroep of een test zonder die tabellen geeft dezelfde uitkomst als vóór 18 december 2026).
   *   - leveringDagen/leveringTot: ads_account_daily over LEVERING_LEES_DAGEN tot en met google_dag_stand.tot (#51, #12, #50);
   *   - campagneDagenLopend: ads_campaign_daily van de lopende maand (de benutting over de dagen met levering, #12);
   *   - actieMaandLopend: ads_conversion_action_monthly van de lopende maand (de maand van een kolomwissel, #50);
   *   - campagneLopend/campagneVorigJaar: ads_campaign_monthly van de lopende maand en van de venstermaand vorig jaar;
   *   - zoektermenLopend: de zoektermen van de lopende maand van de merkcampagnes (het lek, #12).
   */
  leveringDagen?: DagRij[] | null;
  leveringTot?: string | null;
  /**
   * Jury 19 december 2026 (stilval.ts): ads_account_daily van dezelfde maand VORIG jaar als de lopende maand (het kantelpunt
   * van #50), en bij een stilval de wijzigingsgeschiedenis (alle soorten) vanaf de laatste leverdag min twee dagen (#51). null
   * of ontbrekend: niet gelezen (geen kantelpunt; de oude checklist in #51).
   */
  leveringDagenVorigJaar?: DagRij[] | null;
  stilvalWijzigingen?: Wijziging[] | null;
  /** ads_campaign_monthly over de twaalf maanden VOOR het venster (de ontleding van een ROAS-daling jaar op jaar, #50). */
  campagneHistorieVorig?: Array<{ campaign_name: string; month: string; cost: number; conversions_value: number }> | null;
  campagneDagenLopend?: Array<{ date: string; campaign_name: string; cost: number | string | null }> | null;
  actieMaandLopend?: ActieMaandRij[] | null;
  campagneLopend?: Array<{ campaign_name: string; month: string; cost: number | string | null; conversions: number | string | null; conversions_value: number | string | null }> | null;
  campagneVorigJaar?: Array<{ campaign_name: string; month: string; cost: number | string | null; conversions: number | string | null; conversions_value: number | string | null }> | null;
  zoektermenLopend?: Array<{ campaign_name: string; search_term: string; cost: number | string | null; conversions_value: number | string | null }> | null;
  /**
   * De campagnes waarvan zoektermenLopend gelezen is (de lezer herkent een merkcampagne op de accountnaam). Een merkcampagne
   * die #12 herkent maar die hier niet in staat, is NIET gelezen (review 18 december 2026: die kreeg een lege lijst, "geen lek").
   * Ontbreekt het veld (een oudere aanroep of een test), dan geldt elke campagne als gelezen zodra zoektermenLopend er is.
   */
  zoektermenLopendCampagnes?: string[] | null;
  kpiTargets: Record<string, unknown> | null;
  /** Heeft de klant een rij in client_settings met conversieacties? Alleen dan is die rij een bron van #9 en #10. */
  instellingenMetActies?: boolean;
  /**
   * ads_keyword_inventaris: de ACTIEVE zoekwoorden (zoekwoord, groep en campagne aan), ook zonder verkeer. null als niet
   * gelezen. De maandtabel (`keywords`) heeft alleen zoekwoorden MET verkeer in het venster, een fractie van de actieve,
   * en zo werd "gem. 6 per groep, Goed" wat ruim 30 per groep is (review 12 december 2026, #13, #14, #19).
   */
  zoekwoordInventaris?: Array<{
    ad_group_id: string; campaign_name: string; match_type: string; quality_score: number | null;
    /** Voor #19 (jury 17 december 2026: noem de zoekwoorden met een lage QS en hun zwakste onderdeel). */
    keyword_text?: string | null; ad_group_name?: string | null;
    creative_quality?: string | null; post_click_quality?: string | null; search_predicted_ctr?: string | null;
    /** De redenen bij de status (AD_GROUP_CRITERION_RARELY_SERVED, ...): #14 (jury 17 december 2026, derde ronde). */
    primary_status_reasons?: string | null;
  }> | null;
  /** ads_shopping_products: de producten uit Merchant Center met hun status en problemen (#29, #44). null als niet gelezen. */
  shoppingProducten?: ShoppingProduct[] | null;
  /** ads_campaign_monthly over de twaalf maanden tot en met het venster, alle campagnes (ook beëindigde en verwijderde). */
  campagneHistorie?: Array<{ campaign_name: string; campaign_type: string | null; month: string; cost: number; conversions: number; conversions_value: number }>;
  /** ads_audience_performance_monthly over twaalf maanden tot en met het venster (#35). */
  doelgroepen?: Array<{ campaign_name: string; audience_name: string | null; audience_type: string | null; month: string; cost: number; conversions: number }>;
  /**
   * ads_video_placements over de DRIE maanden tot en met het venster (#36, #42). Twaalf maanden liep bij een klant met
   * duizenden plaatsingen per maand op een statement time-out (jury 17 december 2026), en #36 gebruikt er maar drie.
   */
  videoPlaatsingen?: Array<{ campaign_name: string; placement: string | null; display_name: string | null; month: string; cost: number; conversions: number }>;
  campaigns: Array<{
    campaign_id: string;
    campaign_name: string;
    campaign_type: string;
    bidding_strategy: string;
    bidding_strategy_target: number | string | null;
    /** Waar het doel vandaan kwam (migratie 134; BiedDoelBron in lib/api/google-ads.ts); ontbreekt op oudere rijen. */
    bidding_target_bron?: string | null;
    budget_amount: number | null;
    serving_status: string;
    /** campaign.primary_status en _reasons (migratie 135); ontbreekt op oudere rijen. */
    primary_status?: string | null;
    primary_status_reasons?: string | null;
    /** Het Merchant Center-id van een Shopping- of PMax-campagne (migratie 135). */
    shopping_merchant_id?: string | null;
    /** De locatieoptie (PRESENCE of PRESENCE_OR_INTEREST); ontbreekt op oudere rijen. */
    geo_target_positive?: string | null;
    /** campaign.start_date_time ("2026-12-08 00:00:00", migratie 135): een campagne die na het venster begon. */
    start_date_time?: string | null;
    /** campaign.experiment_type (BASE, DRAFT, EXPERIMENT; migratie 135). */
    experiment_type?: string | null;
    /** De systeemstatus van de biedstrategie (LIMITED_BY_CPC_BID_CEILING, LIMITED_BY_BUDGET, ...); #11, #12. */
    bidding_strategy_system_status?: string | null;
    /** Het budget dat Google aanbeveelt bij een budgetbeperkte campagne (#12); null zonder aanbeveling. */
    budget_recommended?: number | string | null;
    /** DAILY of CUSTOM_PERIOD; een budget dat niet per dag is, wordt niet tegen de besteding per dag gelegd (#12). */
    budget_period?: string | null;
    /** Een gedeeld budget (ads_campaign_metadata.budget_explicitly_shared): meer campagnes op één budget. */
    budget_explicitly_shared?: boolean | null;
    updated_at?: string | null;
  }>;
  /**
   * Rijen uit ads_campaign_metadata die bij de laatste sync NIET meer ingeschakeld waren (gemarkeerd of verouderd,
   * lib/sync/campagne-metadata-stand.ts). Ze staan niet in `campaigns` (de stand van nu), maar wel in een oordeel OVER HET
   * VENSTER als ze daar kosten maakten (gestoptInVenster; review 17 december 2026: een remarketingcampagne met kosten in
   * november die nu gepauzeerd is, verdween uit #34-#37 en die gaven "geen remarketing die in november al bestond").
   */
  nietMeerIngeschakeld?: Array<AccountContext["campaigns"][number]>;
  /** Het moment van de nieuwste metadatarij (de laatste sync van deze klant, ISO); null of weggelaten als onbekend. */
  metadataStand?: string | null;
  /** ads_region_monthly in de venstermaand (#43); null als niet gelezen. */
  regio?: Array<{ region_name: string | null; country_code: string | null; cost: number; conversions: number }> | null;
  /**
   * ads_device_performance_monthly op accountniveau (#11): twaalf maanden tot en met het venster, met de waarde (jury 17
   * december 2026: het apparaatoordeel keek naar de CPA, niet naar de ROAS). Zonder `month` geldt de rij als venstermaand.
   * null als niet gelezen.
   */
  apparaat?: Array<{ device: string; cost: number; conversions: number; conversions_value?: number | null; month?: string | null }> | null;
  /**
   * ads_pmax_search_terms_monthly in de venstermaand (#23, #12): de zoektermen van Performance Max met kosten en waarde.
   * null als niet gelezen (jury 17 december 2026: het merkverkeer in PMax werd niet gelezen).
   */
  pmaxZoektermen?: Array<{ campaign_name: string; search_term: string; cost: number; conversions_value: number }> | null;
  keywords: Array<{
    keyword_text: string;
    match_type: string;
    campaign_name: string;
    ad_group_name: string;
    impressions: number;
    clicks: number;
    cost: number;
    conversions: number;
    quality_score: number | null;
    /** De onderdelen van de QS (BELOW_AVERAGE, AVERAGE, ABOVE_AVERAGE); ontbreken op oudere rijen (#19). */
    creative_quality?: string | null;
    post_click_quality?: string | null;
    search_predicted_ctr?: string | null;
  }>;
  impressionShare: Array<{
    campaign_name: string;
    search_budget_lost_is: number | null;
    search_rank_lost_is: number | null;
    daily_budget: number | null;
  }>;
  /**
   * ads_campaign_impression_share van de LOPENDE maand (de stand van nu, niet het venster): de benutting van het budget
   * van vandaag over de verstreken dagen (lib/sync/budget-stand.ts; null boven 1,5 of zonder budget). #12 raadt geen
   * hoger budget aan voor een campagne die haar budget nu niet opmaakt (jury 17 december 2026, derde ronde: "verhoog" bij
   * een benutting van 0,46). null of ontbrekend: niet gelezen.
   */
  budgetNu?: Array<{ campaign_name: string; month: string; budget_utilization: number | null; search_budget_lost_is?: number | null; search_rank_lost_is?: number | null }> | null;
  /**
   * Doel- en budgetwijzigingen per campagne uit ads_change_history (Google bewaart er 30 dagen van), vanaf het begin van
   * het venster (#11, #12: het doel en het budget van nu stonden naast de prestatie van het venster zonder dat te zeggen).
   * null of ontbrekend: niet gelezen.
   */
  doelWijzigingen?: DoelWijziging[] | null;
  networkPerformance: Array<{
    network_type: string;
    campaign_name: string;
    impressions: number;
    clicks: number;
    cost: number;
    conversions: number;
  }>;
  /**
   * #20 (jury 17 december 2026, derde ronde: "Goed" op alleen een telling van koppen): de advertentiesterkte per RSA
   * (google_ads_ad_meta) en de koppen met hun vastpinning in de venstermaand (google_ads_rsa_assets). null als niet gelezen.
   */
  rsaSterkte?: Array<{ ad_id: string; ad_strength: string | null }> | null;
  rsaAssets?: Array<{ ad_id: string; field_type: string | null; pinned_field: string | null }> | null;
  creatives: Array<{
    /** Het advertentie-id (#20: de sterkte en de vastgepinde koppen per RSA). */
    ad_id?: string | null;
    campaign_name: string;
    ad_group_name: string;
    ad_type: string | null;
    // Uit de database vaak een jsonb-STRING met JSON (de sync stringifyt); lees via leesTekstLijst.
    headlines: unknown;
    descriptions: unknown;
    impressions: number;
    /** De eindadressen (jsonb-string of lijst) en de kosten: landt een zoekcampagne op de homepage (#14)? */
    final_urls?: unknown;
    cost?: number | null;
    /** Conversies en waarde per advertentie (#14: landingspagina's per soort, jury 19 december 2026). */
    conversions?: number | string | null;
    conversions_value?: number | string | null;
  }>;
  products: Array<{
    campaign_name: string;
    campaign_type: string | null;
    product_id?: string | null;
    product_title: string;
    cost: number;
    conversions: number;
    roas: number;
  }>;
  assetGroups: Array<{
    /** campaign_id, asset_group_id en asset_group_status: om alleen de actieve groepen te tellen, per id (#47). */
    campaign_id?: string | null;
    campaign_name: string;
    asset_group_id?: string | null;
    asset_group_status?: string | null;
    asset_group_name: string;
    impressions: number;
    cost: number;
    conversions: number;
  }>;
  searchTerms: Array<{
    search_term: string;
    campaign_name: string;
    clicks: number;
    cost: number;
    conversions: number;
    conversions_value?: number;
    ctr?: number;
    conversion_rate?: number;
    /** De matchsoort en de bron van de match (ADVERTISER_PROVIDED_KEYWORD, AI_MAX_KEYWORDLESS, ...): AI Max (#15, jury 19 december 2026). */
    match_type?: string | null;
    match_source?: string | null;
  }>;
  locationTargets: Array<{
    campaign_name: string;
    location_name: string;
  }>;
  // PMAX intelligence data
  pmaxNetworkBreakdown: Array<{
    asset_group_name: string;
    network_type: string;
    cost: number;
    conversions: number;
    conversions_value: number;
  }>;
  // asset_id en month staan er NIET voor de sier. ads_pmax_asset_performance heeft één rij per
  // asset PER MAAND, dus zonder die twee telt dezelfde kop bij zes maanden zes keer mee -- en kan
  // hij in twee labelbakken tegelijk vallen als Google zijn oordeel tussentijds bijstelt.
  // analyseerAssetdekking ontdubbelt erop en laat het meest recente label winnen.
  // campaign_id, campaign_name, asset_group_id en asset_group_status (jury 17 december 2026): #25 en #48 telden de assets
  // van gestopte campagnes en voegden groepen met dezelfde naam samen (pmaxAssetStand).
  pmaxAssets: Array<{
    campaign_id?: string | null;
    campaign_name?: string | null;
    asset_group_id?: string | null;
    asset_group_status?: string | null;
    asset_group_name: string;
    asset_id: string;
    asset_type: string;
    performance_label: string;
    month: string;
    /** De cijfers per asset over het syncvenster (#48 zonder label, jury 19 december 2026); ontbreken op oudere rijen. */
    asset_text?: string | null;
    cost?: number | string | null;
    conversions?: number | string | null;
    conversions_value?: number | string | null;
  }>;
  pmaxPlacements: Array<{
    placement: string;
    cost: number;
    conversions: number;
  }>;
  // Second Opinion specific data (loaded live from API)
  pmaxUrlExpansion: PMaxUrlExpansionInfo[];
  shoppingPriorities: ShoppingPriorityInfo[];
  adGroupTargeting: AdGroupTargetingInfo[];
  frequencyCaps: FrequencyCapInfo[];
}

/** Zoveel rijen uit ads_change_history per lezing; een volle lezing is mogelijk afgekapt en telt als niet gelezen. */
export const WIJZIGING_MAX = 5000;

/**
 * De doel- en budgetwijzigingen uit de lezing van ads_change_history; null (niet gelezen) bij een fout of een volle lezing
 * (WIJZIGING_MAX rijen: mogelijk afgekapt, en dan klopt "het doel in het venster" niet meer). Puur op de logregel na.
 */
export function wijzigingenUitLezing(res: { data: unknown[] | null; error: unknown }): DoelWijziging[] | null {
  if (res.error) return null;
  const rijen = (res.data ?? []) as Array<Record<string, string | null>>;
  if (rijen.length >= WIJZIGING_MAX) {
    logger.warn("[second-opinion] ads_change_history afgekapt: doel- en budgetwijzigingen niet gebruikt", { rijen: rijen.length });
    return null;
  }
  // Gelezen nieuwste eerst; terug naar oplopend, zodat twee wijzigingen op één dag in hun volgorde blijven (doelInVenster
  // sorteert stabiel op de datum).
  return [...rijen].reverse().map((r) => leesDoelWijziging(r)).filter((w): w is DoelWijziging => w != null);
}

/** Een wijziging van het doel of het dagbudget van een campagne (ads_change_history). */
export interface DoelWijziging {
  campagne: string;
  /** De datum van de wijziging (YYYY-MM-DD, UTC). */
  datum: string;
  /** roas: doel-ROAS als factor (5,4 = 540%); cpa: doel-CPA in de valuta; budget: dagbudget in de valuta. */
  soort: "roas" | "cpa" | "budget";
  oud: number | null;
  nieuw: number | null;
}

/** Zoekt de eerste waarde onder `sleutel` in een (geneste) JSON-waarde. */
function zoekSleutel(v: unknown, sleutel: string): unknown {
  if (!v || typeof v !== "object") return undefined;
  if (sleutel in (v as Record<string, unknown>)) {
    const x = (v as Record<string, unknown>)[sleutel];
    // {"targetRoas": {"targetRoas": 4}}: de strategie heet zoals het veld; dan het veld daarbinnen.
    return x && typeof x === "object" ? zoekSleutel(x, sleutel) : x;
  }
  for (const x of Object.values(v as Record<string, unknown>)) {
    const r = zoekSleutel(x, sleutel);
    if (r !== undefined) return r;
  }
  return undefined;
}

/**
 * Een rij uit ads_change_history als doel- of budgetwijziging: targetRoas (ook onder maximizeConversionValue of targetRoas),
 * targetCpaMicros en amountMicros, uit de JSON van old_value en new_value. null als de rij geen van drie raakt. Puur.
 */
export function leesDoelWijziging(rij: { campaign_name?: string | null; change_datetime?: string | null; resource_type?: string | null; old_value?: string | null; new_value?: string | null }): DoelWijziging | null {
  const campagne = String(rij.campaign_name ?? "").trim();
  const datum = String(rij.change_datetime ?? "").slice(0, 10);
  if (!campagne || !/^\d{4}-\d{2}-\d{2}$/.test(datum)) return null;
  const json = (t: string | null | undefined): unknown => { try { return t ? JSON.parse(t) : null; } catch { return null; } };
  const oud = json(rij.old_value), nieuw = json(rij.new_value);
  const getalVan = (x: unknown, deler = 1): number | null => {
    const v = typeof x === "number" ? x : typeof x === "string" && x.trim() !== "" ? Number(x) : NaN;
    return Number.isFinite(v) ? v / deler : null;
  };
  const type = String(rij.resource_type ?? "").toUpperCase();
  const vind = (sleutel: string, deler: number) => {
    const o = getalVan(zoekSleutel(oud, sleutel), deler), n = getalVan(zoekSleutel(nieuw, sleutel), deler);
    return o == null && n == null ? null : { oud: o, nieuw: n };
  };
  if (type === "CAMPAIGN_BUDGET") {
    const b = vind("amountMicros", 1_000_000);
    return b ? { campagne, datum, soort: "budget", ...b } : null;
  }
  if (type !== "CAMPAIGN") return null;
  const roas = vind("targetRoas", 1);
  if (roas) return { campagne, datum, soort: "roas", ...roas };
  const cpa = vind("targetCpaMicros", 1_000_000);
  if (cpa) return { campagne, datum, soort: "cpa", ...cpa };
  return null;
}

/**
 * Het doel (of budget) van een campagne door het venster heen, uit de wijzigingen: de waarde aan het begin en aan het
 * eind van het venster en de wijzigingen erin. Zonder wijziging vanaf het begin van het venster: null (dan geldt de
 * waarde van nu ook voor het venster, voor zover de 30 dagen van Google reiken). Puur.
 */
export function doelInVenster(wijzigingen: readonly DoelWijziging[], campagne: string, soort: DoelWijziging["soort"], van: string, tot: string): {
  begin: number | null; eind: number | null; binnen: DoelWijziging[]; erna: DoelWijziging[];
  /** De waarde die het langst gold in het venster; null als dat niet te zeggen is. */
  meest: number | null;
} | null {
  const eigen = wijzigingen.filter((w) => w.campagne === campagne && w.soort === soort && w.datum >= van).sort((a, b) => a.datum.localeCompare(b.datum));
  if (eigen.length === 0) return null;
  const binnen = eigen.filter((w) => w.datum <= tot);
  const erna = eigen.filter((w) => w.datum > tot);
  const begin = eigen[0].oud;
  const eind = binnen.length > 0 ? binnen[binnen.length - 1].nieuw : erna[0].oud;
  // De waarde die het langst gold: dagen per stuk tussen de wijzigingen in het venster.
  const dag = (d: string) => Date.parse(`${d}T00:00:00Z`);
  const stukken: Array<{ waarde: number | null; dagen: number }> = [];
  let start = van, waarde = begin;
  for (const w of binnen) {
    stukken.push({ waarde, dagen: (dag(w.datum) - dag(start)) / 86_400_000 });
    start = w.datum; waarde = w.nieuw;
  }
  stukken.push({ waarde, dagen: (dag(tot) - dag(start)) / 86_400_000 + 1 });
  const top = stukken.filter((x) => x.waarde != null).sort((a, b) => b.dagen - a.dagen)[0];
  return { begin, eind, binnen, erna, meest: top ? top.waarde : null };
}

/**
 * Eén budget- of doelwijziging als tekst: "24 nov US$150 naar US$200"; zonder oude waarde (een budget of doel dat in het
 * venster werd ingesteld) "24 nov ingesteld op US$200", zonder nieuwe "24 nov US$150 weggehaald" (review 17 december
 * 2026: daar stond "?").
 */
function wijzigingTekst(w: DoelWijziging, fmt: (x: number) => string): string {
  if (w.oud == null && w.nieuw != null) return `${korteDatum(w.datum)} ingesteld op ${fmt(w.nieuw)}`;
  if (w.nieuw == null && w.oud != null) return `${korteDatum(w.datum)} ${fmt(w.oud)} weggehaald`;
  return `${korteDatum(w.datum)} ${w.oud != null ? fmt(w.oud) : "?"} naar ${w.nieuw != null ? fmt(w.nieuw) : "?"}`;
}

/** Een datum als "26 nov". */
function korteDatum(d: string): string {
  const MAAND = ["jan", "feb", "mrt", "apr", "mei", "jun", "jul", "aug", "sep", "okt", "nov", "dec"];
  return `${Number(d.slice(8, 10))} ${MAAND[Number(d.slice(5, 7)) - 1]}`;
}

/** Een product uit Merchant Center (ads_shopping_products). `issues`: de codes, met komma's gescheiden. */
export interface ShoppingProduct {
  item_id?: string | null;
  status: string | null;
  issues: string | null;
  issue_severity: string | null;
  custom_label_0?: string | null;
  custom_label_1?: string | null;
  custom_label_2?: string | null;
  custom_label_3?: string | null;
  custom_label_4?: string | null;
  /** Voor de producten in geen campagne per merk (#29, jury 17 december 2026). */
  title?: string | null;
  brand?: string | null;
  price?: number | string | null;
  availability?: string | null;
  /** Vertoningen in de laatste 30 dagen (metrics_van t/m metrics_tot); #33: krijgt een product met low_manual_bids wel vertoningen. */
  impressions?: number | string | null;
  /** Kosten en waarde in de metingsperiode van de feed (laatste 30 dagen): afgekeurde producten met kosten (#29, jury 19 december 2026). */
  cost?: number | string | null;
  conversions_value?: number | string | null;
}

// ── Google Ads credentials helper ──────────────────────────────────────────


// Stond hier letterlijk twee keer in de codebase (ook in lib/analysis/helpers.ts), allebei op
// het globale app_settings-blob. Eén huis: lib/tenancy/klanten.ts.
async function getCustomerId(supabase: SupabaseClient, clientId: string): Promise<string | null> {
  return externAccountId(supabase, clientId);
}

/**
 * De bronnen van de audit die niet uit de maandtabellen komen. Injecteerbaar zodat een test een 429 kan naspelen
 * zonder netwerk (lib/second-opinion/__audit_kwaliteit_test.ts).
 *
 * Sinds 10 december 2026 standaard (standaardBronnen):
 *   - conversieacties en Shopping-prioriteit uit de database (ads_conversion_actions, ads_campaign_metadata), niet live;
 *   - locatietargeting, URL-uitbreiding, targeting per advertentiegroep en frequentie live, maar onder het dagplafond
 *     en hooguit één keer per klant per quotumdag (lib/google-db/live-uitzondering.ts); een tweede audit die dag leest
 *     de stand van de eerste.
 * De signatuur blijft (credentials, customerId), zodat de nep-bronnen van de tests ongewijzigd passen.
 */
export interface AuditLiveBronnen {
  /** Uit de database; draait ook zonder koppeling (dan zijn credentials en customerId null). */
  getConversionActions: (credentials: GoogleAdsCredentials | null, customerId: string | null) => ReturnType<typeof getConversionActions>;
  getCampaignLocationTargets: typeof getCampaignLocationTargets;
  getPMaxUrlExpansionSettings: typeof getPMaxUrlExpansionSettings;
  /** Uit de database; draait ook zonder koppeling. */
  getShoppingCampaignPriorities: (credentials: GoogleAdsCredentials | null, customerId: string | null) => ReturnType<typeof getShoppingCampaignPriorities>;
  getAdGroupTargetingSettings: typeof getAdGroupTargetingSettings;
  getCampaignFrequencyCaps: typeof getCampaignFrequencyCaps;
}

/** De standaardbronnen voor één klant (zie AuditLiveBronnen), plus de live stand die de run vastlegt. */
function standaardBronnen(supabase: SupabaseClient, clientId: string): { bronnen: AuditLiveBronnen; stand: () => AuditLiveInstellingen | null } {
  let instellingen: ReturnType<typeof leesAuditInstellingen> | null = null;
  let vastgelegd: AuditLiveInstellingen | null = null;
  const lees = (credentials: GoogleAdsCredentials, customerId: string) => {
    instellingen ??= leesAuditInstellingen(supabase, clientId, { credentials, customerId }).then((r) => {
      if (r.stand) vastgelegd = r.stand;
      return r;
    });
    return instellingen;
  };
  // Eén onderdeel uit de gedeelde lezing. Geen stand: een fout met de reden (de bron wordt "mislukt", het punt
  // "Niet beoordeeld"). Faalde alleen dit onderdeel bij Google: als opgeslikte fout genoteerd, zoals de getter deed.
  const onderdeel = <T>(naam: keyof AuditLiveInstellingen["fouten"], bron: string, kies: (s: AuditLiveInstellingen) => T[]) =>
    async (credentials: GoogleAdsCredentials, customerId: string): Promise<T[]> => {
      const r = await lees(credentials, customerId);
      if (!r.stand) throw new Error(r.reden);
      const fout = r.stand.fouten?.[naam];
      if (fout) { recordFetchFailure(bron, new Error(fout)); return []; }
      return kies(r.stand);
    };
  const bronnen: AuditLiveBronnen = {
    getConversionActions: async () => {
      const { acties, fout } = await leesConversieactiesUitDb(supabase, clientId);
      if (!acties) throw new Error(`ads_conversion_actions: ${fout}`);
      return acties;
    },
    getShoppingCampaignPriorities: async () => {
      const { data, error } = await supabase.from("ads_campaign_metadata")
        .select("campaign_name, campaign_type, shopping_priority, serving_status, updated_at")
        .eq("client_id", clientId).eq("campaign_type", "SHOPPING");
      if (error) throw new Error(`ads_campaign_metadata: ${error.message}`);
      // Alleen de campagnes die bij de laatste sync ingeschakeld waren (lib/sync/campagne-metadata-stand.ts).
      return verseMetadata((data ?? []) as { campaign_name: string; shopping_priority: number | null; serving_status: string | null; updated_at: string | null }[]).vers
        .filter((r) => r.shopping_priority !== null && r.shopping_priority !== undefined && !isBeeindigd(r.serving_status))
        .map((r): ShoppingPriorityInfo => ({ campaignName: r.campaign_name, priority: Number(r.shopping_priority) }));
    },
    getCampaignLocationTargets: onderdeel("locatie", "getCampaignLocationTargets", (s) => s.locatie) as AuditLiveBronnen["getCampaignLocationTargets"],
    getPMaxUrlExpansionSettings: onderdeel("urlUitbreiding", "getPMaxUrlExpansionSettings", (s) => s.urlUitbreiding) as AuditLiveBronnen["getPMaxUrlExpansionSettings"],
    getAdGroupTargetingSettings: onderdeel("targeting", "getAdGroupTargetingSettings", (s) => s.targeting) as AuditLiveBronnen["getAdGroupTargetingSettings"],
    getCampaignFrequencyCaps: onderdeel("frequentie", "getCampaignFrequencyCaps", (s) => s.frequentie) as AuditLiveBronnen["getCampaignFrequencyCaps"],
  };
  return { bronnen, stand: () => vastgelegd };
}

/**
 * Waarom de audit geen bruikbare Google-koppeling heeft, voor de log (review 11 december 2026): een klant
 * die als gekoppeld staat kreeg vier controles "niet beoordeeld", met alleen een info-regel zonder klant
 * en zonder oorzaak. Nu een waarschuwing met clientId en WELKE van de twee ontbrak: het customerId van
 * de klant (accounts.external_id), of de koppeling van zijn bureau (met de toestand en het bureau).
 * Null als er niets ontbreekt.
 */
export function ontbrekendeKoppeling(
  clientId: string, customerId: string | null, toegang: GoogleToegang | null,
): { clientId: string; ontbreekt: "customerId" | "credentials"; toestand: string | null; agencyId: string | null; reden: string | null } | null {
  if (!customerId) return { clientId, ontbreekt: "customerId", toestand: null, agencyId: null, reden: null };
  if (toegang?.ok) return null;
  return { clientId, ontbreekt: "credentials", toestand: toegang?.toestand ?? null, agencyId: toegang?.agencyId ?? null, reden: toegang?.reden ?? null };
}

export interface AuditOpties {
  /** De datum van de run ("YYYY-MM-DD"); standaard vandaag. Bepaalt het venster. */
  vandaag?: string;
  live?: Partial<AuditLiveBronnen>;
  /** De Google-koppeling; standaard die van het bureau van de klant. null: geen koppeling. */
  koppeling?: { credentials: GoogleAdsCredentials; customerId: string } | null;
  /** De website-analyse; standaard de laatste opgeslagen (lib/website/opslag.ts). Voor tests. */
  website?: WebsiteStand | null;
}

/**
 * Een live-aanroep met een status. De getters in google-ads.ts slikken hun fouten zelf in en geven
 * [] terug (recordFetchFailure); zonder verzamelaar was een 429 niet van "niets ingesteld" te
 * onderscheiden. withFetchFailures vangt ook die opgeslikte fouten.
 */
async function metStatus<T>(
  bronnen: BronStatussen,
  sleutel: BronSleutel,
  koppeling: boolean,
  f: () => Promise<T[]>,
): Promise<T[]> {
  if (!koppeling) {
    // De vaste zin (AGENTS.md, Google-cijfers uit de database): "geen Google Ads-koppeling" stond in de audit
    // van een klant die in Instellingen als gekoppeld staat (ronde op een echte klant, 11 december 2026). Wat
    // ontbreekt is een bruikbare koppeling van HET BUREAU van deze klant; dat staat in de log, niet in de audit.
    logger.info("[second-opinion] audit-instelling niet live gelezen: geen bruikbare bureaukoppeling (zie de waarschuwing met de oorzaak)", { sleutel });
    bronnen[sleutel] = { sleutel, status: "niet_opgehaald", detail: INSTELLING_NIET_OPGEHAALD };
    return [];
  }
  try {
    const { result, failures } = await withFetchFailures(f);
    if (failures.length > 0) {
      bronnen[sleutel] = { sleutel, status: "mislukt", detail: korteFout(failures[0].message) };
      return [];
    }
    bronnen[sleutel] = { sleutel, status: statusUitLijst(result) };
    return result;
  } catch (err) {
    bronnen[sleutel] = { sleutel, status: "mislukt", detail: korteFout(err) };
    return [];
  }
}

function zetStatus(bronnen: BronStatussen, sleutel: BronSleutel, res: { data: unknown; error: { message: string } | null }) {
  const s = statusUitAntwoord(res);
  bronnen[sleutel] = { sleutel, status: s.status, ...(s.detail ? { detail: korteFout(s.detail) } : {}) };
}

// ── Load account data: Supabase first, then live API fallback ──────────────

async function loadAccountContext(
  supabase: SupabaseClient,
  clientId: string,
  opts: AuditOpties = {},
): Promise<AccountContext> {
  const vandaag = opts.vandaag ?? today();
  const standaard = standaardBronnen(supabase, clientId);
  const live = { ...standaard.bronnen, ...opts.live };
  const bronnen: BronStatussen = {};

  // Alle maanden met accountcijfers: voor het venster en voor de meetcontrole (12 maanden en het
  // jaar daarvoor). Hier stond `.order("month", desc).limit(1)`, en die ene maand was de lopende.
  const maandRes = await supabase
    .from("ads_account_monthly")
    .select("month, cost, conversions, conversions_value")
    .eq("client_id", clientId)
    .order("month", { ascending: false })
    .limit(36);
  zetStatus(bronnen, "accountMaand", maandRes);
  const accountMaand = ((maandRes.data ?? []) as MaandRij[]).filter((r) => typeof r.month === "string");
  const venster = kiesAuditVenster(accountMaand.map((r) => r.month), vandaag);

  // Always load client_settings (available for all clients)
  const settingsRes = await supabase
    .from("client_settings")
    .select("conversion_actions, kpi_targets, conversion_lag_days")
    .eq("client_id", clientId)
    .maybeSingle();
  const settingsData = settingsRes.data as { conversion_actions?: unknown; kpi_targets?: unknown; conversion_lag_days?: number | null } | null;

  let conversionActions = (Array.isArray(settingsData?.conversion_actions) ? settingsData?.conversion_actions : []) as AccountContext["conversionActions"];
  const kpiTargets = (settingsData?.kpi_targets ?? null) as Record<string, unknown> | null;
  const vertragingDagen = Number(settingsData?.conversion_lag_days ?? 3) || 3;

  const accountRes = await supabase.from("accounts").select("name").eq("client_id", clientId).limit(1).maybeSingle();
  const accountNaam = ((accountRes.data as { name?: string } | null)?.name ?? null) || null;

  // De Google Ads-koppeling van het bureau van DEZE klant (lib/tenancy/credentials.ts), één keer
  // gelezen. Sinds 10 december 2026 alleen nog nodig voor de vier audit-instellingen zonder tabel (live, onder het
  // dagplafond, lib/google-db/live-uitzondering.ts). De conversieacties en de Shopping-prioriteit komen uit de
  // database en worden sinds 11 december 2026 ook ZONDER koppeling gelezen: daarvoor stond die lezing binnen
  // `if (gekoppeld)`, en een account zonder bureaukoppeling kreeg "Niet beoordeeld" terwijl de rijen er waren.
  // Zonder koppeling: null, dus geen enkel Google-verzoek (nooit het token of de MCC van het platform).
  let credentials: GoogleAdsCredentials | null = null;
  let customerId: string | null = null;
  if (opts.koppeling !== undefined) {
    credentials = opts.koppeling?.credentials ?? null;
    customerId = opts.koppeling?.customerId ?? null;
  } else {
    customerId = await getCustomerId(supabase, clientId);
    const toegang = customerId ? await googleToegangVoorKlant(supabase, clientId) : null;
    credentials = toegang?.ok ? toegang.credentials : null;
    const ontbreekt = ontbrekendeKoppeling(clientId, customerId, toegang);
    if (ontbreekt) logger.warn("[second-opinion] geen bruikbare Google-koppeling: vier audit-instellingen niet beoordeeld", ontbreekt);
  }
  const gekoppeld = !!(credentials && customerId);

  // De conversieacties: de klantinstellingen plus de stand uit ads_conversion_actions, altijd gelezen. Een
  // mislukte lezing is GEEN "geen conversieacties in account" (8 december 2026: een 429 werd precies dat).
  let liveActies: Awaited<ReturnType<typeof getConversionActions>> | null = null;
  let liveFout: string | null = null;
  try {
    const { result, failures } = await withFetchFailures(() => live.getConversionActions(credentials, customerId));
    if (failures.length > 0) liveFout = korteFout(failures[0].message);
    else liveActies = result;
  } catch (err) {
    liveFout = korteFout(err);
  }
  const conversieDetail: ActieInfo[] = (liveActies ?? []).map((a) => ({
    id: String(a.id), name: a.name, category: a.category, status: a.status, type: a.type, origin: a.origin,
    primaryForGoal: a.primaryForGoal === true, includeInConversionsMetric: a.includeInConversionsMetric === true, ga4EventName: a.ga4EventName ?? null,
    laatsteVerzoekOp: a.laatsteVerzoekOp ?? null,
    standaardWaarde: a.defaultValue ?? null, altijdStandaard: a.alwaysUseDefaultValue === true,
  }));
  if (liveActies) {
    conversionActions = mergeConversionActionsWithLiveStatus(
      conversionActions.map((action) => ({
        id: action.id,
        name: action.name,
        category: action.category === "primary" ? "primary" : "secondary",
        activeInAds: true,
        includedInDashboard: action.includedInDashboard,
      })),
      liveActies,
    ).map((action) => ({
      id: action.id,
      name: action.name,
      category: action.category,
      includedInDashboard: action.includedInDashboard,
    }));
  }
  if (conversionActions.length > 0) {
    bronnen.conversieacties = { sleutel: "conversieacties", status: "geladen", ...(liveFout ? { detail: `live-status niet opgehaald: ${liveFout}` } : {}) };
  } else if (liveActies) {
    bronnen.conversieacties = { sleutel: "conversieacties", status: "leeg" };
  } else if (liveFout) {
    bronnen.conversieacties = { sleutel: "conversieacties", status: "mislukt", detail: liveFout };
  } else if (settingsRes.error) {
    bronnen.conversieacties = { sleutel: "conversieacties", status: "mislukt", detail: korteFout(settingsRes.error.message) };
  } else {
    bronnen.conversieacties = { sleutel: "conversieacties", status: "leeg" };
  }

  const instellingenMetActies = Array.isArray(settingsData?.conversion_actions) && settingsData!.conversion_actions.length > 0;
  const basis = { clientId, conversionActions, conversieDetail, kpiTargets, instellingenMetActies, bronnen, venster, vandaag, accountMaand, accountNaam, vertragingDagen };

  // Supabase heeft maanddata: alles uit Supabase, voor het gekozen venster.
  if (venster.maand) {
    const ctx = await loadFromSupabase(supabase, basis, venster.maand, live, credentials, customerId);
    // De live stand van de audit-instellingen gaat mee in de run (second_opinion_runs.context): een tweede audit van
    // dezelfde dag leest hem daar in plaats van Google opnieuw te vragen (lib/google-db/live-uitzondering.ts).
    const stand = standaard.stand();
    return stand ? { ...ctx, liveInstellingen: stand } : ctx;
  }

  // Geen gesynchroniseerde maanden (net gekoppeld, de eerste sync loopt): een lege context. Hier stond tot
  // 10 december 2026 een volledig live pad (~18 Google-operaties per audit); de audit wacht nu op de sync.
  for (const s of ["campagnes", "zoekwoorden", "zoektermen", "advertenties"] as const) {
    bronnen[s] = gekoppeld
      ? { sleutel: s, status: "niet_opgehaald", detail: "nog geen gesynchroniseerde data; de eerste synchronisatie loopt of volgt" }
      : { sleutel: s, status: "leeg" };
  }
  return {
    ...basis,
    dataSource: "supabase",
    campaigns: [],
    keywords: [],
    impressionShare: [],
    networkPerformance: [],
    creatives: [],
    products: [],
    assetGroups: [],
    searchTerms: [],
    campaignMonthly: [],
    geo: [],
    uitsluitingen: null,
    locationTargets: [],
    pmaxNetworkBreakdown: [],
    pmaxAssets: [],
    pmaxPlacements: [],
    pmaxUrlExpansion: [],
    shoppingPriorities: [],
    adGroupTargeting: [],
    frequencyCaps: [],
  };
}

type ContextBasis = Pick<AccountContext, "clientId" | "conversionActions" | "conversieDetail" | "kpiTargets" | "instellingenMetActies" | "bronnen" | "venster" | "vandaag" | "accountMaand" | "accountNaam" | "vertragingDagen">;

/**
 * De uitsluitingen in de ACTIEVE Search- en Shopping-campagnes: per niveau (regels; bij lijsten koppelingen van lijst
 * maal campagne), uniek (met de functie van migratie 133) en per campagne. Tellen, niet lezen: Meubelvoorbeeld.com heeft
 * er 392.396. Gedeeld met de maandanalyse (lib/analysis/uitsluitingen-telling.ts, blok C4).
 *
 * Tot 12 december 2026 telde dit per niveau over ALLE campagnes, met alleen het niveau als filter: "via lijsten" waren
 * koppelingen (ruim vijf keer het aantal unieke lijstwoorden), en "op campagneniveau" kwam ook uit verwijderde
 * campagnes, bijna drie keer zoveel als er bestonden (review 12 december 2026, punt 6).
 */
async function laadUitsluitingen(
  supabase: SupabaseClient,
  clientId: string,
  campagnes: readonly string[],
  zoekwoordenVanaf: string,
): Promise<{ uitsluitingen: Uitsluitingen | null; fout: string | null }> {
  if (campagnes.length === 0) return { uitsluitingen: { perNiveau: { shared_set: 0, campaign: 0, ad_group: 0 }, perCampagne: {}, campagnes: 0 }, fout: null };
  const [inv, perCampagneRes] = await Promise.all([
    laadUitsluitingenInventaris(supabase, clientId, campagnes, { functie: true, zoekwoordenVanaf }).catch((e: unknown) => ({ inventaris: null, fout: e instanceof Error ? e.message : String(e), functieFout: null })),
    Promise.all(campagnes.map((campagne) => telUitsluitingen(supabase, clientId, { campagne }))),
  ]);
  if (inv.functieFout) logger.warn("[second-opinion] functie uitsluitingen_inventaris faalde; terug naar de tellingen", { clientId, fout: inv.functieFout });
  const fout = inv.fout ?? perCampagneRes.find((r) => r.fout !== null)?.fout ?? null;
  if (fout || !inv.inventaris) return { uitsluitingen: null, fout: korteFout(fout ?? "telling mislukt") };
  const i = inv.inventaris;
  const somNiveau = (niveau: "shared_set" | "campaign" | "ad_group") => Object.values(i.rijen[niveau]).reduce((a, b) => a + b, 0);
  return {
    uitsluitingen: {
      perNiveau: { shared_set: somNiveau("shared_set"), campaign: somNiveau("campaign"), ad_group: somNiveau("ad_group") },
      perCampagne: Object.fromEntries(campagnes.map((c, k) => [c, perCampagneRes[k].aantal ?? 0])),
      campagnes: campagnes.length,
      uniekLos: i.uniekLos,
      uniekInLijsten: i.uniekInLijsten,
      lijsten: i.lijsten,
    },
    fout: null,
  };
}

/** Zoveel PMax-campagnes tellen hoogstens mee voor de uitsluitingen (één telling per campagne; een plafond per klant). */
export const PMAX_UITSLUITING_MAX_CAMPAGNES = 50;
/** Zoveel uitsluitingsteksten van PMax worden hoogstens gelezen (voor de telling van merk- en concurrentietermen). */
export const PMAX_UITSLUITING_MAX_TEKSTEN = 5000;

/**
 * De uitsluitingen op de PMax-campagnes die nu aan staan (#23; jury 18 december 2026: alleen Search en Shopping werden
 * gelezen, en #23 adviseerde een merkuitsluiting zonder te weten dat er op PMax al honderden uitsluitingen stonden).
 * Per campagne een telling (hoogstens PMAX_UITSLUITING_MAX_CAMPAGNES campagnes), plus hoogstens PMAX_UITSLUITING_MAX_TEKSTEN
 * teksten. null bij een leesfout (dan zegt #23 er niets over).
 *
 * Schaal (AGENTS.md): per audit hoogstens PMAX_UITSLUITING_MAX_CAMPAGNES tellingen (head-counts, zoals de bestaande telling
 * per Search- en Shoppingcampagne in laadUitsluitingen) en hoogstens PMAX_UITSLUITING_MAX_TEKSTEN rijen in pagina's van 1000
 * (vijf lezingen). Bij 2000 accounts met elk een audit per maand is dat hoogstens ~110.000 lezingen per maand, verspreid over de runs; de grens die
 * het eerst geraakt wordt, is de statement time-out van één telling op een account met honderdduizenden uitsluitingen, en
 * die valt terug op "niet gelezen" (null), niet op een mislukte audit.
 */
async function laadPmaxUitsluitingen(supabase: SupabaseClient, clientId: string, campagnes: readonly string[]): Promise<PmaxUitsluitingen | null> {
  if (campagnes.length === 0) return { perCampagne: {}, teksten: [], afgekapt: false };
  const lijst = campagnes.slice(0, PMAX_UITSLUITING_MAX_CAMPAGNES);
  try {
    // Gepagineerd op een vaste, unieke volgorde (de primaire sleutel van migratie 022): PostgREST kapt een enkele lezing stil op
    // 1000 rijen af, en dan was `afgekapt` nooit waar (review 18 december 2026: een account met ruim 1.500 uitsluitingen op PMax).
    const [tellingen, tekstRes] = await Promise.all([
      Promise.all(lijst.map((campagne) => telUitsluitingen(supabase, clientId, { campagne }))),
      alleRijen<{ keyword_text: string | null; match_type: string | null }>(
        (van, tot) => supabase.from("ads_negative_keywords").select("campaign_name, keyword_text, match_type").eq("client_id", clientId).in("campaign_name", [...lijst])
          .order("campaign_name").order("level").order("ad_group_name").order("list_name").order("keyword_text").order("match_type").range(van, tot),
        "ads_negative_keywords (PMax)",
        { max: PMAX_UITSLUITING_MAX_TEKSTEN },
      ),
    ]);
    if (tellingen.some((t) => t.fout !== null)) return null;
    const teksten = tekstRes.rijen.map((r) => ({ tekst: String(r.keyword_text ?? ""), match: String(r.match_type ?? "").toUpperCase() })).filter((r) => r.tekst);
    return { perCampagne: Object.fromEntries(lijst.map((c, i) => [c, tellingen[i].aantal ?? 0])), teksten, afgekapt: tekstRes.afgekapt || campagnes.length > lijst.length };
  } catch {
    return null;
  }
}

/** Zoveel doelgroeplijsten worden hoogstens gelezen (#35). */
export const GEBRUIKERSLIJST_MAX = 2000;

/**
 * De doelgroeplijsten van het account (ads_user_lists, #35; jury 18 december 2026: tientallen lijsten in de database en #35 op
 * "Niet beoordeeld"). null bij een leesfout of zonder tabel. Eén lezing van hoogstens GEBRUIKERSLIJST_MAX rijen per audit
 * (een account heeft er doorgaans tientallen); bij 2000 accounts 2000 lezingen per maand.
 */
async function laadGebruikersLijsten(supabase: SupabaseClient, clientId: string): Promise<GebruikersLijst[] | null> {
  try {
    const { data, error } = await supabase.from("ads_user_lists")
      .select("user_list_id, name, type, size_for_search, size_for_display, membership_status, account_user_list_status")
      .eq("client_id", clientId).limit(GEBRUIKERSLIJST_MAX);
    if (error) return null;
    return (data ?? []) as unknown as GebruikersLijst[];
  } catch {
    return null;
  }
}

/** Auto-Apply van de klant (lib/analysis/auto-apply-laden.ts): beide bronnen; een bron die niet te lezen is, is null. */
async function laadAutoApply(supabase: SupabaseClient, clientId: string, vandaag: string): Promise<AutoApplyBewijs> {
  const nu = autoApplyEinde(vandaag, Date.now());
  const { bewijs, fouten } = await laadAutoApplyBewijs(supabase, clientId, nu);
  if (fouten.length > 0) logger.warn("[second-opinion] Auto-Apply deels niet gelezen (niet gemeten)", { clientId, fouten });
  return bewijs;
}

/**
 * Het eind van het Auto-Apply-venster (#41): het eind van `vandaag` in Nederlandse tijd, en nooit later dan nu. Hier
 * stond `${vandaag}T23:59:59Z`, en dat is in Amsterdam al de volgende dag: een run op 12 december meldde "tussen 13
 * november en 13 december" (review 12 december 2026).
 */
export function autoApplyEinde(vandaag: string, nuMs: number): Date {
  const [j, m, d] = vandaag.split("-").map(Number);
  const datumNL = (t: number) => new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Amsterdam", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date(t));
  if (![j, m, d].every(Number.isFinite)) return new Date(nuMs);
  // Middernacht UTC van de dag erna, terug per uur tot het weer `vandaag` is in Amsterdam (UTC+1 of +2).
  let t = Date.UTC(j, m - 1, d + 1) - 1000;
  for (let i = 0; i < 4 && datumNL(t) > vandaag; i++) t -= 3_600_000;
  return new Date(Math.min(t, nuMs));
}

/** De eerste dag van de maand van `datum` ("2026-12-18" -> "2026-12-01"). */
function lopendeMaand(datum: string): string {
  return `${datum.slice(0, 7)}-01`;
}

/** `datum` min `n` dagen ("2026-12-18", 3 -> "2026-12-15"). */
function dagenTerug(datum: string, n: number): string {
  return new Date(Date.parse(`${datum.slice(0, 10)}T00:00:00Z`) - n * 86_400_000).toISOString().slice(0, 10);
}

/** Een merkcampagne in Search: op de naam (Brand, Merk) of met de eigen merknaam erin. */
function isMerkcampagneNaam(naam: string, merken: readonly string[]): boolean {
  return isMerkCampagne(naam) || merken.some((mk) => compact(naam).includes(mk));
}

/** "2026-11-01" min 11 maanden: "2025-12-01". */
function maandenTerug(maand: string, n: number): string {
  const [j, m] = maand.slice(0, 7).split("-").map(Number);
  const d = new Date(Date.UTC(j, m - 1 - n, 1));
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}-01`;
}

async function loadFromSupabase(
  supabase: SupabaseClient,
  basis: ContextBasis,
  maand: string,
  live: AuditLiveBronnen,
  credentials: GoogleAdsCredentials | null,
  customerId: string | null,
): Promise<AccountContext> {
  const { clientId, bronnen } = basis;
  const koppeling = credentials && customerId ? { credentials, customerId } : null;
  const [
    campaignsRes, keywordsRes, isRes, networkRes,
    creativesRes, productsRes, assetGroupsRes, searchTermsRes,
    pmaxNetworkRes, pmaxAssetsRes, pmaxPlacementsRes,
    campaignMonthlyRes, geoRes, pmaxHistorieRes, actieMaandRes,
    inventarisRes, feedRes, historieRes, doelgroepRes, plaatsingRes,
    regioRes, apparaatRes, pmaxTermRes, budgetNuRes, wijzigingRes,
    sterkteRes, rsaAssetRes,
    dagStandRes, accountDagRes, campagneDagRes, actieLopendRes, campagneTweeRes, tijdzoneRes,
    accountDagVjRes, historieVorigRes,
  ] = await Promise.all([
    supabase.from("ads_campaign_metadata").select("*").eq("client_id", clientId),
    // Gepagineerd (11 december 2026): .limit(1000) gaf bij 1.092 zoekwoordrijen "1000 keywords", een afkapping
    // die als telling las (#13, #14, #19).
    alleRijen<Record<string, unknown>>((van, tot) => supabase.from("ads_keyword_performance_monthly").select("keyword_text, match_type, campaign_name, ad_group_name, impressions, clicks, cost, conversions, quality_score, creative_quality, post_click_quality, search_predicted_ctr").eq("client_id", clientId).eq("month", maand).order("id").range(van, tot), "ads_keyword_performance_monthly", { max: 20_000 })
      .then((r) => ({ data: r.rijen, error: null, afgekapt: r.afgekapt }), (e: unknown) => ({ data: null, error: { message: e instanceof Error ? e.message : String(e) }, afgekapt: false })),
    supabase.from("ads_campaign_impression_share").select("campaign_name, search_budget_lost_is, search_rank_lost_is, daily_budget").eq("client_id", clientId).eq("month", maand),
    supabase.from("ads_network_performance_monthly").select("network_type, campaign_name, impressions, clicks, cost, conversions").eq("client_id", clientId).eq("month", maand),
    supabase.from("ads_creative_performance").select("ad_id, campaign_name, ad_group_name, ad_type, headlines, descriptions, impressions, final_urls, cost, conversions, conversions_value").eq("client_id", clientId).eq("month", maand).order("impressions", { ascending: false }).limit(500),
    // Alleen Shopping en PMax (Demand Gen heeft ook productrijen, maar die gaan niet over de feed in Shopping), gepagineerd;
    // de producten telt evaluateProductPerformance per product_id, niet per rij (één product in twee campagnes is één product).
    alleRijen<Record<string, unknown>>((van, tot) => supabase.from("ads_product_performance_monthly").select("campaign_name, campaign_type, product_id, product_title, cost, conversions, roas").eq("client_id", clientId).eq("month", maand).in("campaign_type", ["SHOPPING", "PERFORMANCE_MAX"]).order("id").range(van, tot), "ads_product_performance_monthly", { max: 20_000 })
      .then((r) => ({ data: r.rijen, error: null }), (e: unknown) => ({ data: null, error: { message: e instanceof Error ? e.message : String(e) } })),
    supabase.from("ads_asset_group_performance_monthly").select("campaign_id, campaign_name, asset_group_id, asset_group_status, asset_group_name, impressions, cost, conversions").eq("client_id", clientId).eq("month", maand),
    // Gepagineerd: .limit(5000) gaf er hooguit 1.000 (PostgREST), bij 1.139 rijen in november, en
    // dan telden typeKosten en "N term(en) onder de drempel" stil te laag.
    alleRijen<Record<string, unknown>>((van, tot) => supabase.from("ads_search_terms_monthly").select("search_term, campaign_name, clicks, cost, conversions, conversions_value, ctr, conversion_rate, match_type, match_source").eq("client_id", clientId).eq("month", maand).order("id").range(van, tot), "ads_search_terms_monthly", { max: 20_000 })
      .then((r) => ({ data: r.rijen, error: null, afgekapt: r.afgekapt }), (e: unknown) => ({ data: null, error: { message: e instanceof Error ? e.message : String(e) }, afgekapt: false })),
    // PMAX intelligence. Alleen de venstermaand (review 12 december 2026): zonder maandfilter las #46 de rijen van mei
    // 2025 t/m februari 2026 van PMax-campagnes die er niet meer waren, en gaf de sectie PMAX "Goed".
    supabase.from("ads_pmax_network_breakdown").select("asset_group_name, network_type, cost, conversions, conversions_value").eq("client_id", clientId).eq("month", maand).order("cost", { ascending: false }),
    // Een INVENTARIS (getPmaxAssetPerformanceByMonth): de sync vervangt hem per klant en zet hem onder de maand van de
    // laatste sync, niet onder de venstermaand. Een filter op de venstermaand gaf dus niets; pmaxAssetStand neemt de
    // nieuwste maand en alleen de actieve campagnes en groepen.
    supabase.from("ads_pmax_asset_performance").select("campaign_id, campaign_name, asset_group_id, asset_group_status, asset_group_name, asset_id, asset_type, performance_label, month, asset_text, cost, conversions, conversions_value").eq("client_id", clientId),
    supabase.from("ads_pmax_placements").select("placement, cost, conversions").eq("client_id", clientId).eq("month", maand).order("cost", { ascending: false }).limit(500),
    supabase.from("ads_campaign_monthly").select("campaign_name, campaign_type, cost, conversions, conversions_value").eq("client_id", clientId).eq("month", maand),
    supabase.from("ads_geo_performance_monthly").select("campaign_name, country_code, cost").eq("client_id", clientId).eq("month", maand),
    supabase.from("ads_campaign_monthly").select("campaign_name, month, cost, conversions_value").eq("client_id", clientId).eq("campaign_type", "PERFORMANCE_MAX").gte("month", maandenTerug(maand, 11)).lte("month", maand).order("month").limit(1000),
    // Telling en waarde per conversieactie per campagne over 24 maanden (conversiemix.ts): wat de conversiekolom telt
    // en welke actie begint of stopt. Unieke volgorde: (month, campaign_id, conversion_action_id) is de sleutel.
    // Met all_conversions (review 12 december 2026): een actie die uit de kolom is gehaald, telt daar nog door.
    alleRijen<Record<string, unknown>>((van, tot) => supabase.from("ads_conversion_action_monthly").select("month, campaign_name, conversion_action_id, conversion_action_name, conversions, conversions_value, all_conversions").eq("client_id", clientId).gte("month", maandenTerug(maand, 23)).lte("month", maand).order("month").order("campaign_id").order("conversion_action_id").range(van, tot), "ads_conversion_action_monthly", { max: 50_000 })
      .then((r) => ({ data: r.rijen, error: null, afgekapt: r.afgekapt }), (e: unknown) => ({ data: null, error: { message: e instanceof Error ? e.message : String(e) }, afgekapt: false })),
    // De ACTIEVE zoekwoorden van nu (#13, #14, #19), gepagineerd op een unieke volgorde.
    alleRijen<Record<string, unknown>>((van, tot) => supabase.from("ads_keyword_inventaris").select("ad_group_id, keyword_id, campaign_name, ad_group_name, keyword_text, match_type, quality_score, creative_quality, post_click_quality, search_predicted_ctr, primary_status_reasons").eq("client_id", clientId).eq("campaign_status", "ENABLED").eq("ad_group_status", "ENABLED").eq("status", "ENABLED").order("ad_group_id").order("keyword_id").range(van, tot), "ads_keyword_inventaris", { max: 100_000 })
      .then((r) => ({ data: r.rijen, error: null, afgekapt: r.afgekapt }), (e: unknown) => ({ data: null, error: { message: e instanceof Error ? e.message : String(e) }, afgekapt: false })),
    // De feed (#29, #44).
    alleRijen<Record<string, unknown>>((van, tot) => supabase.from("ads_shopping_products").select("item_id, title, brand, price, availability, status, issues, issue_severity, custom_label_0, custom_label_1, custom_label_2, custom_label_3, custom_label_4, impressions, cost, conversions_value").eq("client_id", clientId).order("item_id").order("feed_label").order("merchant_center_id").range(van, tot), "ads_shopping_products", { max: 100_000 })
      .then((r) => ({ data: r.rijen, error: null, afgekapt: r.afgekapt }), (e: unknown) => ({ data: null, error: { message: e instanceof Error ? e.message : String(e) }, afgekapt: false })),
    // Alle campagnes over twaalf maanden, ook beëindigde (#12 de maanden met meting, #34 remarketing in de tijd).
    alleRijen<Record<string, unknown>>((van, tot) => supabase.from("ads_campaign_monthly").select("campaign_name, campaign_type, month, cost, conversions, conversions_value").eq("client_id", clientId).gte("month", maandenTerug(maand, 11)).lte("month", maand).order("month").order("campaign_id").range(van, tot), "ads_campaign_monthly", { max: 20_000 })
      .then((r) => ({ data: r.rijen, error: null }), (e: unknown) => ({ data: null, error: { message: e instanceof Error ? e.message : String(e) } })),
    alleRijen<Record<string, unknown>>((van, tot) => supabase.from("ads_audience_performance_monthly").select("campaign_name, audience_name, audience_type, month, cost, conversions").eq("client_id", clientId).gte("month", maandenTerug(maand, 11)).lte("month", maand).order("id").range(van, tot), "ads_audience_performance_monthly", { max: 20_000 })
      .then((r) => ({ data: r.rijen, error: null }), (e: unknown) => ({ data: null, error: { message: e instanceof Error ? e.message : String(e) } })),
    // Alleen de drie maanden die #36 en #42 gebruiken, op (month, id) (jury 17 december 2026: twaalf maanden op id liep op
    // een statement time-out bij een klant met duizenden plaatsingen per maand).
    alleRijen<Record<string, unknown>>((van, tot) => supabase.from("ads_video_placements").select("campaign_name, placement, display_name, month, cost, conversions").eq("client_id", clientId).gte("month", maandenTerug(maand, 2)).lte("month", maand).order("month").order("id").range(van, tot), "ads_video_placements", { max: 50_000 })
      .then((r) => ({ data: r.rijen, error: null }), (e: unknown) => ({ data: null, error: { message: e instanceof Error ? e.message : String(e) } })),
    // Regio's en apparaten in de venstermaand (jury 17 december 2026: gevuld, maar nergens gelezen). Fout: null, geen bron.
    supabase.from("ads_region_monthly").select("region_name, country_code, cost, conversions").eq("client_id", clientId).eq("month", maand).limit(5000),
    supabase.from("ads_device_performance_monthly").select("device, month, cost, conversions, conversions_value").eq("client_id", clientId).gte("month", maandenTerug(maand, 11)).lte("month", maand).eq("level", "account").limit(500),
    // De zoektermen van Performance Max in de venstermaand (#23): het merkverkeer (jury 17 december 2026). Uniek op
    // (campaign_id, search_term) binnen de maand.
    alleRijen<Record<string, unknown>>((van, tot) => supabase.from("ads_pmax_search_terms_monthly").select("campaign_name, search_term, cost, conversions_value").eq("client_id", clientId).eq("month", maand).order("campaign_id").order("search_term").range(van, tot), "ads_pmax_search_terms_monthly", { max: 100_000 })
      .then((r) => ({ data: r.rijen, error: null, afgekapt: r.afgekapt }), (e: unknown) => ({ data: null, error: { message: e instanceof Error ? e.message : String(e) }, afgekapt: false })),
    // De stand van NU voor #12: de benutting van het budget in de lopende maand (jury 17 december 2026, derde ronde).
    supabase.from("ads_campaign_impression_share").select("campaign_name, month, budget_utilization, search_budget_lost_is, search_rank_lost_is").eq("client_id", clientId).eq("month", `${basis.vandaag.slice(0, 7)}-01`),
    // Doel- en budgetwijzigingen vanaf het begin van het venster (#11, #12). Google bewaart 30 dagen; de tabel is klein.
    // Nieuwste eerst, en een volle lezing (WIJZIGING_MAX) telt als niet gelezen (review 17 december 2026: oplopend met een
    // limiet vielen bij afkappen juist de nieuwste wijzigingen weg, de stand van nu, zonder melding).
    supabase.from("ads_change_history").select("campaign_name, change_datetime, resource_type, old_value, new_value").eq("client_id", clientId).in("resource_type", ["CAMPAIGN", "CAMPAIGN_BUDGET"]).gte("change_datetime", basis.venster.van ?? maand).order("change_datetime", { ascending: false }).order("id", { ascending: false }).limit(WIJZIGING_MAX),
    // #20: de sterkte per RSA en de koppen van de venstermaand met hun vastpinning (jury 17 december 2026, derde ronde).
    alleRijen<Record<string, unknown>>((van, tot) => supabase.from("google_ads_ad_meta").select("ad_id, ad_strength").eq("client_id", clientId).eq("ad_type", "RESPONSIVE_SEARCH_AD").order("ad_id").range(van, tot), "google_ads_ad_meta", { max: 50_000 })
      .then((r) => ({ data: r.rijen, error: null }), (e: unknown) => ({ data: null, error: { message: e instanceof Error ? e.message : String(e) } })),
    alleRijen<Record<string, unknown>>((van, tot) => supabase.from("google_ads_rsa_assets").select("ad_id, field_type, pinned_field").eq("client_id", clientId).eq("month", maand).order("ad_id").order("asset_id").order("field_type").range(van, tot), "google_ads_rsa_assets", { max: 50_000 })
      .then((r) => ({ data: r.rijen, error: null }), (e: unknown) => ({ data: null, error: { message: e instanceof Error ? e.message : String(e) } })),
    // De recente stand (recente-stand.ts, jury 18 december 2026): vaste kleine lezingen per audit, zie de kop daar.
    supabase.from("google_dag_stand").select("tabel, tot, bijgewerkt_at").eq("client_id", clientId).in("tabel", ["ads_account_daily", "ads_campaign_daily"]).limit(10),
    supabase.from("ads_account_daily").select("date, cost, impressions, conversions_value").eq("client_id", clientId).gte("date", dagenTerug(basis.vandaag, LEVERING_LEES_DAGEN + 3)).lte("date", basis.vandaag).order("date").limit(LEVERING_LEES_DAGEN + 10),
    alleRijen<Record<string, unknown>>((van, tot) => supabase.from("ads_campaign_daily").select("date, campaign_name, cost").eq("client_id", clientId).gte("date", lopendeMaand(basis.vandaag)).lte("date", basis.vandaag).order("date").order("campaign_id").range(van, tot), "ads_campaign_daily", { max: 20_000 })
      .then((r) => ({ data: r.rijen, error: null, afgekapt: r.afgekapt }), (e: unknown) => ({ data: null, error: { message: e instanceof Error ? e.message : String(e) }, afgekapt: false })),
    alleRijen<Record<string, unknown>>((van, tot) => supabase.from("ads_conversion_action_monthly").select("month, campaign_name, conversion_action_id, conversion_action_name, conversions, conversions_value, all_conversions").eq("client_id", clientId).eq("month", lopendeMaand(basis.vandaag)).order("campaign_id").order("conversion_action_id").range(van, tot), "ads_conversion_action_monthly", { max: 20_000 })
      .then((r) => ({ data: r.rijen, error: null, afgekapt: r.afgekapt }), (e: unknown) => ({ data: null, error: { message: e instanceof Error ? e.message : String(e) }, afgekapt: false })),
    // Gepagineerd op een unieke volgorde; een afgekapte lezing telt als niet gelezen (review 18 december 2026: .limit(5000) gaf
    // er stil hoogstens 1.000, en de lopende maand viel dan als eerste weg).
    alleRijen<Record<string, unknown>>((van, tot) => supabase.from("ads_campaign_monthly").select("campaign_name, month, cost, conversions, conversions_value").eq("client_id", clientId).in("month", [lopendeMaand(basis.vandaag), maandenTerug(maand, 12)]).order("month").order("campaign_id").range(van, tot), "ads_campaign_monthly", { max: 20_000 })
      .then((r) => ({ data: r.rijen, error: null, afgekapt: r.afgekapt }), (e: unknown) => ({ data: null, error: { message: e instanceof Error ? e.message : String(e) }, afgekapt: false })),
    // De tijdzone van het account (de rij van de maandlaag in sync_runs, `laag.tijdzone`) voor de laatste VOLLE dag: de vijf
    // nieuwste runs, ~1,3 kB elk.
    supabase.from("sync_runs").select("started_at, dataset_results").eq("client_id", clientId).order("started_at", { ascending: false }).limit(5),
    // Jury 19 december 2026 (stilval.ts): dezelfde maand vorig jaar per dag (hoogstens 31 rijen), voor het kantelpunt van #50.
    supabase.from("ads_account_daily").select("date, cost, conversions_value").eq("client_id", clientId).gte("date", maandenTerug(lopendeMaand(basis.vandaag), 12)).lte("date", dagenTerug(maandenTerug(lopendeMaand(basis.vandaag), 11), 1)).order("date").limit(40),
    // De twaalf maanden vóór het venster per campagne (de ontleding van een ROAS-daling jaar op jaar, #50); gepagineerd op een
    // unieke volgorde, een afgekapte lezing telt als niet gelezen.
    alleRijen<Record<string, unknown>>((van, tot) => supabase.from("ads_campaign_monthly").select("campaign_name, month, cost, conversions_value").eq("client_id", clientId).gte("month", maandenTerug(maand, 23)).lte("month", maandenTerug(maand, 12)).order("month").order("campaign_id").range(van, tot), "ads_campaign_monthly", { max: 20_000 })
      .then((r) => ({ data: r.rijen, error: null, afgekapt: r.afgekapt }), (e: unknown) => ({ data: null, error: { message: e instanceof Error ? e.message : String(e) }, afgekapt: false })),
  ]);
  zetStatus(bronnen, "campagnes", campaignsRes);
  zetStatus(bronnen, "zoekwoorden", keywordsRes);
  if (keywordsRes.afgekapt) bronnen.zoekwoorden = { sleutel: "zoekwoorden", status: "geladen", detail: "afgekapt op 20.000 rijen: de tellingen zijn een ondergrens" };
  zetStatus(bronnen, "conversiePerActie", actieMaandRes);
  if (actieMaandRes.afgekapt) bronnen.conversiePerActie = { sleutel: "conversiePerActie", status: "mislukt", detail: "afgekapt op 50.000 rijen" };
  zetStatus(bronnen, "impressieaandeel", isRes);
  zetStatus(bronnen, "netwerk", networkRes);
  zetStatus(bronnen, "advertenties", creativesRes);
  zetStatus(bronnen, "producten", productsRes);
  zetStatus(bronnen, "assetgroepen", assetGroupsRes);
  zetStatus(bronnen, "zoektermen", searchTermsRes);
  if (searchTermsRes.afgekapt) bronnen.zoektermen = { sleutel: "zoektermen", status: "geladen", detail: "afgekapt op 20.000 rijen: de totalen zijn een ondergrens" };
  zetStatus(bronnen, "pmaxNetwerk", pmaxNetworkRes);
  zetStatus(bronnen, "pmaxAssets", pmaxAssetsRes);
  zetStatus(bronnen, "pmaxPlaatsingen", pmaxPlacementsRes);
  zetStatus(bronnen, "campagneMaand", campaignMonthlyRes);
  zetStatus(bronnen, "geo", geoRes);
  zetStatus(bronnen, "zoekwoordInventaris", inventarisRes);
  if (inventarisRes.afgekapt) bronnen.zoekwoordInventaris = { sleutel: "zoekwoordInventaris", status: "geladen", detail: "afgekapt op 100.000 rijen: de tellingen zijn een ondergrens" };
  zetStatus(bronnen, "shoppingProducten", feedRes);
  if (feedRes.afgekapt) bronnen.shoppingProducten = { sleutel: "shoppingProducten", status: "geladen", detail: "afgekapt op 100.000 producten" };
  zetStatus(bronnen, "campagneHistorie", historieRes);
  zetStatus(bronnen, "doelgroepen", doelgroepRes);
  zetStatus(bronnen, "videoPlaatsingen", plaatsingRes);
  zetStatus(bronnen, "pmaxZoektermen", pmaxTermRes);
  if (pmaxTermRes.afgekapt) bronnen.pmaxZoektermen = { sleutel: "pmaxZoektermen", status: "mislukt", detail: "afgekapt op 100.000 rijen" };

  // Alleen de campagnes die bij de laatste sync ingeschakeld waren (jury 17 december 2026: een campagne die de klant de
  // dag ervoor pauzeerde, stond nog als SERVING in de tabel en kreeg zes remarketingpunten).
  const { vers: campaigns, verouderd, stand: metadataStand } = verseMetadata((campaignsRes.data ?? []) as AccountContext["campaigns"]);
  const zoekEnShopping = campaigns
    .filter((c) => (c.campaign_type === "SEARCH" || c.campaign_type === "SHOPPING") && !isBeeindigd(c.serving_status))
    .map((c) => c.campaign_name);
  const pmaxNamen = campaigns.filter((c) => c.campaign_type === "PERFORMANCE_MAX" && !isBeeindigd(c.serving_status)).map((c) => c.campaign_name);
  const [{ uitsluitingen, fout: uitsluitingFout }, pmaxUitsluitingen, gebruikersLijsten] = await Promise.all([
    laadUitsluitingen(supabase, clientId, zoekEnShopping, maandenTerug(maand, 2)),
    laadPmaxUitsluitingen(supabase, clientId, pmaxNamen),
    laadGebruikersLijsten(supabase, clientId),
  ]);
  // Ook de uitsluitingen van PMax tellen voor de status van de bron (jury 18 december 2026: een account met alleen PMax en
  // honderden uitsluitingen daarop stond als "leeg").
  bronnen.doelgroeplijsten = gebruikersLijsten == null
    ? { sleutel: "doelgroeplijsten", status: "mislukt", detail: "ads_user_lists niet gelezen" }
    : { sleutel: "doelgroeplijsten", status: gebruikersLijsten.length > 0 ? "geladen" : "leeg" };
  const pmaxAantal = pmaxUitsluitingen ? Object.values(pmaxUitsluitingen.perCampagne).reduce((a, b) => a + b, 0) : 0;
  bronnen.pmaxUitsluitingen = pmaxUitsluitingen == null
    ? { sleutel: "pmaxUitsluitingen", status: "mislukt", detail: "uitsluitingen op PMax niet gelezen" }
    : { sleutel: "pmaxUitsluitingen", status: pmaxAantal > 0 ? "geladen" : pmaxNamen.length === 0 ? "niet_opgehaald" : "leeg", ...(pmaxNamen.length === 0 ? { detail: "geen ingeschakelde PMax-campagne" } : {}) };
  // De zoektermen van de lopende maand, alleen van de merkcampagnes (het lek in #12): gepagineerd, met een plafond; een
  // afgekapte of mislukte lezing telt als niet gelezen, niet als "geen lek".
  const merkNamen = campaigns
    .filter((c) => c.campaign_type === "SEARCH" && !isBeeindigd(c.serving_status) && isMerkcampagneNaam(c.campaign_name, eigenMerken([basis.accountNaam])))
    .map((c) => c.campaign_name);
  const zoektermenLopend = merkNamen.length === 0 ? [] : await alleRijen<Record<string, unknown>>((van, tot) => supabase.from("ads_search_terms_monthly").select("campaign_name, search_term, cost, conversions_value").eq("client_id", clientId).eq("month", lopendeMaand(basis.vandaag)).in("campaign_name", merkNamen).order("id").range(van, tot), "ads_search_terms_monthly", { max: ZOEKTERM_LOPEND_MAX })
    .then((r) => (r.afgekapt ? null : r.rijen), () => null);
  bronnen.uitsluitingen = uitsluitingFout
    ? { sleutel: "uitsluitingen", status: "mislukt", detail: uitsluitingFout }
    : { sleutel: "uitsluitingen", status: Object.values(uitsluitingen!.perNiveau).some((n) => n > 0) || pmaxAantal > 0 ? "geladen" : "leeg" };

  // Load audit-specific data live from API (not stored in Supabase monthly tables). Elke aanroep
  // met een eigen status: een 429 is "mislukt", geen lege instelling.
  const k = koppeling;
  const [locRes, urlRes, shopRes, tgtRes, freqRes] = await Promise.all([
    metStatus(bronnen, "locatietargeting", !!k, () => live.getCampaignLocationTargets(k!.credentials, k!.customerId)),
    metStatus(bronnen, "urlUitbreiding", !!k, () => live.getPMaxUrlExpansionSettings(k!.credentials, k!.customerId)),
    // Uit ads_campaign_metadata: geen koppeling nodig (11 december 2026; zonder koppeling stond #31 op "niet opgehaald").
    metStatus(bronnen, "shoppingPrioriteit", true, () => live.getShoppingCampaignPriorities(k?.credentials ?? null, k?.customerId ?? null)),
    metStatus(bronnen, "targetingInstellingen", !!k, () => live.getAdGroupTargetingSettings(k!.credentials, k!.customerId)),
    metStatus(bronnen, "frequentie", !!k, () => live.getCampaignFrequencyCaps(k!.credentials, k!.customerId)),
  ]);

  // Auto-Apply (#41): de stand die de sync wekelijks ophaalt (migratie 141). Een ontbrekende tabel of leesfout is
  // "niet gemeten", nooit "niets aan".
  const autoApply = await laadAutoApply(supabase, clientId, basis.vandaag);

  // De levering en, ALLEEN bij een stilval, de wijzigingsgeschiedenis rond de laatste leverdag (stilval.ts, jury 19 december
  // 2026): alle soorten wijzigingen vanaf die dag min STILVAL_WIJZIGING_MARGE dagen. Een gezond account leest niets extra.
  const leveringTot = (() => {
    if (dagStandRes.error) return null;
    const st = ((dagStandRes.data ?? []) as Array<{ tabel?: string; tot?: string | null; bijgewerkt_at?: string | null }>).find((r) => r.tabel === "ads_account_daily");
    const tz = tijdzoneRes.error ? null : ((tijdzoneRes.data ?? []) as Array<{ dataset_results?: unknown }>).map((r) => tijdzoneUitRun(r.dataset_results)).find((x) => !!x) ?? null;
    return laatsteVolleDag(st?.tot ?? null, st?.bijgewerkt_at ?? null, tz, basis.vandaag);
  })();
  const leveringDagen = accountDagRes.error ? null : (accountDagRes.data ?? []) as unknown as DagRij[];
  const stilNu = leveringDagen && leveringTot ? leveringsStand(leveringDagen, leveringTot)?.stil ?? null : null;
  const stilvalWijzigingen: Wijziging[] | null = stilNu?.laatste
    ? await Promise.resolve(supabase.from("ads_change_history").select("change_datetime, resource_type, change_type, campaign_name, client_type").eq("client_id", clientId).gte("change_datetime", dagenTerug(stilNu.laatste.datum, STILVAL_WIJZIGING_MARGE)).order("change_datetime", { ascending: false }).order("id", { ascending: false }).limit(STILVAL_WIJZIGING_MAX))
      .then((r: { data: unknown[] | null; error: unknown }) => (r.error || (r.data ?? []).length >= STILVAL_WIJZIGING_MAX ? null : (r.data ?? []) as Wijziging[]), () => null)
    : null;

  return {
    ...basis,
    dataSource: "supabase",
    autoApply,
    campaigns,
    nietMeerIngeschakeld: verouderd,
    metadataStand,
    keywords: (keywordsRes.data ?? []) as AccountContext["keywords"],
    impressionShare: (isRes.data ?? []) as AccountContext["impressionShare"],
    networkPerformance: (networkRes.data ?? []) as AccountContext["networkPerformance"],
    creatives: (creativesRes.data ?? []) as AccountContext["creatives"],
    rsaSterkte: sterkteRes.error ? null : (sterkteRes.data ?? []) as unknown as NonNullable<AccountContext["rsaSterkte"]>,
    rsaAssets: rsaAssetRes.error ? null : (rsaAssetRes.data ?? []) as unknown as NonNullable<AccountContext["rsaAssets"]>,
    products: (productsRes.data ?? []) as AccountContext["products"],
    assetGroups: (assetGroupsRes.data ?? []) as AccountContext["assetGroups"],
    searchTerms: (searchTermsRes.data ?? []) as AccountContext["searchTerms"],
    campaignMonthly: (campaignMonthlyRes.data ?? []) as AccountContext["campaignMonthly"],
    geo: (geoRes.data ?? []) as AccountContext["geo"],
    pmaxHistorie: (pmaxHistorieRes.data ?? []) as NonNullable<AccountContext["pmaxHistorie"]>,
    // Een afgekapte reeks per actie is geen reeks: dan liever geen meetbreuken dan verzonnen.
    actieMaand: actieMaandRes.afgekapt ? [] : (actieMaandRes.data ?? []) as unknown as ActieMaandRij[],
    uitsluitingen,
    pmaxUitsluitingen,
    gebruikersLijsten,
    zoekwoordInventaris: inventarisRes.error ? null : (inventarisRes.data ?? []) as unknown as NonNullable<AccountContext["zoekwoordInventaris"]>,
    shoppingProducten: feedRes.error ? null : (feedRes.data ?? []) as unknown as ShoppingProduct[],
    campagneHistorie: (historieRes.data ?? []) as unknown as NonNullable<AccountContext["campagneHistorie"]>,
    doelgroepen: (doelgroepRes.data ?? []) as unknown as NonNullable<AccountContext["doelgroepen"]>,
    videoPlaatsingen: (plaatsingRes.data ?? []) as unknown as NonNullable<AccountContext["videoPlaatsingen"]>,
    regio: regioRes.error ? null : (regioRes.data ?? []) as unknown as NonNullable<AccountContext["regio"]>,
    apparaat: apparaatRes.error ? null : (apparaatRes.data ?? []) as unknown as NonNullable<AccountContext["apparaat"]>,
    pmaxZoektermen: pmaxTermRes.error || pmaxTermRes.afgekapt ? null : (pmaxTermRes.data ?? []) as unknown as NonNullable<AccountContext["pmaxZoektermen"]>,
    // De laatste VOLLE dag, niet google_dag_stand.tot zelf (de einddatum van de sync: een halve dag, of de dag na de
    // Amsterdamse datum; review 18 december 2026).
    leveringTot,
    leveringDagen,
    leveringDagenVorigJaar: accountDagVjRes.error ? null : (accountDagVjRes.data ?? []) as unknown as DagRij[],
    stilvalWijzigingen,
    campagneHistorieVorig: historieVorigRes.error || historieVorigRes.afgekapt ? null : (historieVorigRes.data ?? []) as unknown as NonNullable<AccountContext["campagneHistorieVorig"]>,
    campagneDagenLopend: campagneDagRes.error || campagneDagRes.afgekapt ? null : (campagneDagRes.data ?? []) as unknown as NonNullable<AccountContext["campagneDagenLopend"]>,
    actieMaandLopend: actieLopendRes.error || actieLopendRes.afgekapt ? null : (actieLopendRes.data ?? []) as unknown as ActieMaandRij[],
    campagneLopend: campagneTweeRes.error || campagneTweeRes.afgekapt ? null : ((campagneTweeRes.data ?? []) as NonNullable<AccountContext["campagneLopend"]>).filter((r) => String(r.month).slice(0, 10) === lopendeMaand(basis.vandaag)),
    campagneVorigJaar: campagneTweeRes.error || campagneTweeRes.afgekapt ? null : ((campagneTweeRes.data ?? []) as NonNullable<AccountContext["campagneVorigJaar"]>).filter((r) => String(r.month).slice(0, 10) === maandenTerug(maand, 12)),
    zoektermenLopend: zoektermenLopend as unknown as AccountContext["zoektermenLopend"],
    zoektermenLopendCampagnes: zoektermenLopend == null ? null : merkNamen,
    budgetNu: budgetNuRes.error ? null : ((budgetNuRes.data ?? []) as Array<Record<string, unknown>>).map((r) => ({
      campaign_name: String(r.campaign_name ?? ""), month: String(r.month ?? ""),
      budget_utilization: plausibeleBenutting(r.budget_utilization == null ? null : Number(r.budget_utilization)),
      search_budget_lost_is: r.search_budget_lost_is == null || !Number.isFinite(Number(r.search_budget_lost_is)) ? null : Number(r.search_budget_lost_is),
      search_rank_lost_is: r.search_rank_lost_is == null || !Number.isFinite(Number(r.search_rank_lost_is)) ? null : Number(r.search_rank_lost_is),
    })),
    doelWijzigingen: wijzigingenUitLezing(wijzigingRes),
    locationTargets: locRes.map((lt) => ({ campaign_name: lt.campaignName, location_name: lt.locationName })),
    pmaxNetworkBreakdown: (pmaxNetworkRes.data ?? []) as AccountContext["pmaxNetworkBreakdown"],
    pmaxAssets: (pmaxAssetsRes.data ?? []) as AccountContext["pmaxAssets"],
    pmaxPlacements: (pmaxPlacementsRes.data ?? []) as AccountContext["pmaxPlacements"],
    pmaxUrlExpansion: urlRes,
    shoppingPriorities: shopRes,
    adGroupTargeting: tgtRes,
    frequencyCaps: freqRes,
  };
}


// ── Gedeelde hulpjes van de controlepunten ─────────────────────────────────

/**
 * #41: het Auto-Apply-oordeel in de vorm van een controlepunt. "Goed" alleen met beide bronnen gemeten en niets
 * ongewensts (review B1); een bevinding uit één bron is Onvoldoende. Puur (getest in lib/analysis/__auto_apply_test.ts).
 */
export function autoApplyOordeel(bewijs: AutoApplyBewijs | null): Oordeel {
  const o = beoordeelAutoApply(bewijs);
  // De toegestane wijzigingen die Auto-Apply wel deed, met campagne en dag (jury 17 december 2026, derde ronde): geen
  // bevinding, maar een verwijderde uitsluiting laat zoektermen weer toe, en dat hoort bij het oordeel over die campagne.
  const uitgevoerd = autoApplyToegestaanZin(bewijs?.geschiedenis?.toegestaanDetail ?? []);
  if (o.status === "niet_beoordeeld") return { score: "Niet beoordeeld", comments: `${AUTO_APPLY_NIET_GEMETEN}${uitgevoerd}`, confidence: "low" };
  const toegestaan = o.toegestaan.length > 0 ? `Toegestaan en aan: ${autoApplyLijst(o.toegestaan)}.` : "";
  if (o.status === "goed") {
    const kern = o.toegestaan.length > 0 ? toegestaan : "Geen automatisch toegepaste aanbevelingen aan.";
    const venster = bewijs?.geschiedenis ? ` ${autoApplyVensterTekst(bewijs.geschiedenis)}` : "";
    return { score: "Goed", comments: `${kern} Geen andere Auto-Apply-wijzigingen${venster}.${uitgevoerd} ${AUTO_APPLY_GRENS}`, confidence: "medium" };
  }
  const gs = bewijs?.geschiedenis ?? null;
  const delen: string[] = [];
  if (o.ongewenst.length > 0) delen.push(`Automatisch toegepaste aanbevelingen aan die uit horen: ${autoApplyLijst(o.ongewenst, bewijs?.abonnementen?.onbenoemdAantal ?? 1)}.`);
  if (o.ongewensteWijzigingen.length > 0 && gs) delen.push(`Auto-Apply deed ${autoApplyVensterTekst(gs)} wijzigingen die niet onder de toegestane vallen: ${autoApplyWijzigingenLijst(o.ongewensteWijzigingen)}${autoApplyDekkingZin(gs)}.`);
  // Alleen uit de geschiedenis (review 11 december 2026): dezelfde zin als de maandanalyse, en de vraag in de verleden
  // tijd; zonder gemeten instellingen is niet bekend of het nu nog aan staat, dus niet "high".
  const bronZin = autoApplyBronZin(bewijs, o);
  if (bronZin) delen.push(bronZin);
  if (toegestaan) delen.push(toegestaan);
  if (uitgevoerd) delen.push(uitgevoerd.trim());
  const vraag = o.ongewenst.length > 0 ? AUTO_APPLY_VRAAG : AUTO_APPLY_VRAAG_GESCHIEDENIS;
  return { score: "Onvoldoende", comments: `${delen.join(" ")} ${vraag} ${AUTO_APPLY_GRENS}`, confidence: o.ongewenst.length > 0 || bewijs?.abonnementen ? "high" : "medium" };
}

/** Een oordeel van een controlepunt, met optioneel het bedrag en de actie voor de top 5 (types.ts, topActies). */
interface Oordeel {
  score: AuditScore;
  comments: string;
  confidence: "high" | "medium" | "low";
  geld?: { bedrag: number; actie: string };
  /** Een kans met een bandbreedte (types.ts, kansenLijst): extra waarde of besparing per maand als de actie werkt. */
  kans?: { laag: number; hoog: number; actie: string };
  /** Geen meting (zoals de website-analyse): een handmatig punt, method "manual", in de checklist van de PDF. */
  handmatig?: boolean;
}

const eenDecimaal = (n: number) => new Intl.NumberFormat("nl-NL", { maximumFractionDigits: 1 }).format(n);

/** Campagnes die niet beëindigd zijn (campagnetypes.ts, isBeeindigd). */
function actief(ctx: AccountContext): AccountContext["campaigns"] {
  return ctx.campaigns.filter((c) => !isBeeindigd(c.serving_status));
}

function typenTekst(types: readonly string[]): string {
  return types.map(typeNaam).join("/");
}

function campagnesMetType(campagnes: AccountContext["campaigns"]): string {
  const namen = campagnes.slice(0, 3).map((c) => `${c.campaign_name} (${typeNaam(c.campaign_type)})`);
  return `${namen.join(", ")}${campagnes.length > 3 ? ", ..." : ""}`;
}

/**
 * Campagnes die nu niet meer ingeschakeld zijn maar in het venster kosten maakten. Ze horen in elk oordeel OVER HET
 * VENSTER (review 17 december 2026, punt 1: de jury vroeg om een oordeel over de campagnes met kosten in het venster, en
 * alleen geen advies meer over een campagne die al gepauzeerd is), niet in de stand van nu (#40, #42, #51). Puur.
 */
function gestoptInVenster(ctx: AccountContext): AccountContext["campaigns"] {
  const nu = new Set(ctx.campaigns.map((c) => c.campaign_name));
  return (ctx.nietMeerIngeschakeld ?? []).filter((c) => !nu.has(c.campaign_name) && (campagneCijfers(ctx, c.campaign_name)?.kosten ?? 0) > 0);
}

/**
 * Wanneer de stand van de campagnes is: "vandaag" als de laatste sync (de nieuwste metadatarij) op de rundatum viel, anders
 * die datum ("10 december 2026"). null zonder bekende stand. Review 17 december 2026, punt 5: de tekst zei vast "vandaag",
 * ook bij een klant waarvan de laatste sync een week oud was. De datum in Amsterdam, zoals de rundatum.
 */
function standDatum(ctx: AccountContext): string | null {
  const t = Date.parse(String(ctx.metadataStand ?? ""));
  if (!Number.isFinite(t)) return null;
  const dag = new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Amsterdam", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date(t));
  if (dag === ctx.vandaag) return "vandaag";
  return new Intl.DateTimeFormat("nl-NL", { timeZone: "Europe/Amsterdam", day: "numeric", month: "long", year: "numeric" }).format(new Date(t));
}

/** De namen van gestoptInVenster. */
function gestoptNamen(ctx: AccountContext): Set<string> {
  return new Set(gestoptInVenster(ctx).map((c) => c.campaign_name));
}

/**
 * De zin bij een vensteroordeel waarin campagnes meetellen die nu niet meer ingeschakeld zijn; leeg zonder. Het oordeel
 * blijft over het venster, het advies geldt niet voor die campagnes.
 */
function gestoptZin(ctx: AccountContext, campagnes: AccountContext["campaigns"]): string {
  const weg = gestoptNamen(ctx);
  const namen = campagnes.filter((c) => weg.has(c.campaign_name)).map((c) => c.campaign_name);
  if (namen.length === 0) return "";
  return ` Inmiddels niet meer ingeschakeld (stand bij de laatste sync${standDatum(ctx) ? `, ${standDatum(ctx)}` : ""}): ${namenLijst(namen, 3)}. Het oordeel gaat over ${ctx.venster.kort}; over ${namen.length === 1 ? "die campagne" : "die campagnes"} volgt geen advies meer.`;
}

/**
 * Remarketing: de doelgroeptypes (Display, Video, Discovery, Demand Gen) of de naam zegt het. `metGestopt`: ook de
 * remarketing die nu niet meer ingeschakeld is maar in het venster kosten maakte (voor een oordeel over het venster).
 */
function remarketingCampagnes(ctx: AccountContext, metGestopt = false): AccountContext["campaigns"] {
  const isRm = (c: AccountContext["campaigns"][number]) => DOELGROEP_TYPES.includes(c.campaign_type) ||
    c.campaign_name.toLowerCase().includes("remarketing") || c.campaign_name.toLowerCase().includes("retargeting");
  return [...actief(ctx), ...(metGestopt ? gestoptInVenster(ctx) : [])].filter(isRm);
}

/**
 * Wat in het venster te beoordelen is (jury 17 december 2026): een campagne met kosten in het venster, of die uiterlijk op
 * de laatste dag van het venster startte. Een campagne die pas daarna begon, heeft over het venster niets te zeggen: hij
 * kreeg de 0 conversies van zijn voorganger toegeschreven. Zonder bekende startdatum telt hij mee (geen bewijs). Puur.
 */
function splitsOpVenster(ctx: AccountContext, campagnes: AccountContext["campaigns"]): { binnen: AccountContext["campaigns"]; erna: AccountContext["campaigns"] } {
  const tot = ctx.venster.tot;
  const binnen: AccountContext["campaigns"] = [];
  const erna: AccountContext["campaigns"] = [];
  for (const c of campagnes) {
    const start = String(c.start_date_time ?? "").slice(0, 10);
    const kosten = campagneCijfers(ctx, c.campaign_name)?.kosten ?? 0;
    if (tot && /^\d{4}-\d{2}-\d{2}$/.test(start) && start > tot && !(kosten > 0)) erna.push(c);
    else binnen.push(c);
  }
  return { binnen, erna };
}

/** De zin bij campagnes die na het venster begonnen; leeg zonder. */
function naVensterZin(ctx: AccountContext, erna: AccountContext["campaigns"]): string {
  if (erna.length === 0) return "";
  return ` Gestart na ${ctx.venster.kort}, en daarom niet op dat venster beoordeeld: ${namenLijst(erna.map((c) => `${c.campaign_name} (${typeNaam(c.campaign_type)}, start ${String(c.start_date_time).slice(0, 10)})`), 3)}.`;
}

/**
 * Geen conversieacties gevonden. Telt het account in het venster wel conversies, dan klopt de lijst
 * niet, en dan zegt de audit dat in plaats van "geen in account".
 */
function geenConversieacties(ctx: AccountContext): { score: AuditScore; comments: string; confidence: "low" } {
  const conv = vensterConversies(ctx);
  if (conv > 0) return { score: "Niet beoordeeld", comments: `Geen conversieacties opgehaald, terwijl het account in ${ctx.venster.kort} ${eenDecimaal(conv)} conversies telt. De lijst is onvolledig; controleer de conversieacties in Google Ads.`, confidence: "low" };
  return { score: "Niet beoordeeld", comments: "Geen conversieacties in het account gevonden.", confidence: "low" };
}

/** Conversies in het venster volgens ads_account_monthly. */
function vensterConversies(ctx: AccountContext): number {
  if (!ctx.venster.maand) return 0;
  return ctx.accountMaand.filter((r) => r.month.slice(0, 10) === ctx.venster.maand).reduce((s, r) => s + (Number(r.conversions) || 0), 0);
}

// ── Conversies per soort (conversiemix.ts) ──

/** Telling en waarde per soort (aankoop, lead/call, micro) over de rijen per actie die door het filter komen. */
function mixIn(ctx: AccountContext, filter: { maanden?: (m: string) => boolean; campagnes?: ReadonlySet<string> } = {}) {
  if (!ctx.actieMaand || ctx.actieMaand.length === 0 || !ctx.conversieDetail || ctx.conversieDetail.length === 0) return null;
  return mixVan(ctx.actieMaand, ctx.conversieDetail, filter);
}

/** Alleen de venstermaand. */
function inVenster(ctx: AccountContext) {
  const maand = ctx.venster.maand;
  return (m: string) => !!maand && m === maand;
}

/** De twaalf maanden tot en met het venster. */
function in12(ctx: AccountContext) {
  const maand = ctx.venster.maand;
  const van = maand ? maandenTerug(maand, 11) : "";
  return (m: string) => !!maand && m >= van && m <= maand;
}

/** Webshop, gemengd (aankopen met waarde, maar vooral leads in de telling) of lead; null zonder cijfers per actie. */
function soortAccount(ctx: AccountContext) {
  return accountSoort(mixIn(ctx, { maanden: in12(ctx) }));
}

/**
 * Verkoopt het account online? Met cijfers per actie: als de conversiekolom aankopen met waarde telt (webshop of
 * gemengd); een account dat alleen leads en calls telt is geen ROAS-geval, ook niet met een Shopping-campagne
 * (11 december 2026). Zonder die cijfers de oude regel: Shopping of PMax, of in minstens de helft van de maanden
 * met conversies een waarde.
 */
function isEcommerce(ctx: AccountContext): boolean {
  const soort = soortAccount(ctx);
  if (soort === "lead") return leadMetWaarde(ctx);
  if (soort) return true;
  if (actief(ctx).some((c) => c.campaign_type === "SHOPPING" || c.campaign_type === "PERFORMANCE_MAX")) return true;
  const metConv = ctx.accountMaand.filter((r) => (Number(r.conversions) || 0) > 0);
  const metWaarde = metConv.filter((r) => (Number(r.conversions_value) || 0) > 0);
  return metConv.length > 0 && metWaarde.length * 2 >= metConv.length;
}

/**
 * Een leadaccount waar de waarde wel telt (review 11 december 2026): een strategie op waarde (tROAS, maximale
 * conversiewaarde) op een actieve campagne, of leads uit het CRM met een waarde (CONVERTED_LEAD, QUALIFIED_LEAD,
 * IMPORTED_LEAD met een geregistreerde waarde in twaalf maanden). Dan is ROAS het doel, ook zonder aankoopactie.
 */
function leadMetWaarde(ctx: AccountContext): boolean {
  if (actief(ctx).some((c) => c.bidding_strategy === "TARGET_ROAS" || c.bidding_strategy === "MAXIMIZE_CONVERSION_VALUE")) return true;
  const crm = new Set((ctx.conversieDetail ?? [])
    .filter((a) => ["CONVERTED_LEAD", "QUALIFIED_LEAD", "IMPORTED_LEAD"].includes(String(a.category).toUpperCase()))
    .map((a) => String(a.id)));
  if (crm.size === 0) return false;
  const t12 = actieTelling(ctx, in12(ctx));
  return [...crm].some((id) => (t12.get(id)?.waarde ?? 0) > 0);
}

function meetcontroleVan(ctx: AccountContext) {
  const eind = ctx.venster.soort === "volle_maand" ? ctx.venster.maand : null;
  const perActie = ctx.actieMaand && ctx.actieMaand.length > 0 && ctx.conversieDetail && ctx.conversieDetail.length > 0
    ? { acties: ctx.conversieDetail, rijen: ctx.actieMaand } : null;
  // De lopende maand en de dagen met levering (jury 18 december 2026): wanneer een kolomwissel viel, de aankopen per dag, de
  // recente stand. Zonder die lezingen: alleen het venster.
  const lev = leveringVan(ctx);
  const maandLopend = `${ctx.vandaag.slice(0, 7)}-01`;
  const leverdagen = lev ? leverdagenIn(ctx, maandLopend, lev.tot) : null;
  const lopend = ctx.actieMaandLopend ? {
    rijen: ctx.actieMaandLopend,
    tot: lev?.tot ?? ctx.leveringTot ?? null,
    leverDagen: leverdagen?.aantal ?? null,
    leverVan: leverdagen?.van ?? null,
    leverTot: leverdagen?.tot ?? null,
    stilSinds: lev?.stil?.sinds ?? null,
  } : null;
  const campagnes = ctx.campagneVorigJaar ? { venster: ctx.campaignMonthly, vorigJaar: ctx.campagneVorigJaar } : null;
  // Jury 19 december 2026: het kantelpunt (dagen met waarde, dezelfde maand vorig jaar), de ketens van #40 (een opvolger is niet
  // "nieuw"), de twaalf maanden ervoor per campagne (de ontleding van een jaardaling) en de kosten per campagne (de importbreuk).
  const lopendMet = lopend ? { ...lopend, dagen: ctx.leveringDagen ?? null, dagenVorigJaar: ctx.leveringDagenVorigJaar ?? null, normDag: lev?.normDag ?? null } : null;
  const hist = ctx.campagneHistorie ?? [];
  return meetcontrole(ctx.accountMaand, eind, isEcommerce(ctx), (n) => bedrag(ctx, n), perActie, {
    vandaag: ctx.vandaag, lopend: lopendMet, campagnes,
    ketens: herstartKetensVan(ctx).map((k) => k.map((l) => l.naam)),
    campagnes12: hist.length > 0 ? { nu: hist, toen: ctx.campagneHistorieVorig ?? null } : null,
    campagneKosten: hist.length > 0 ? hist : null,
  });
}

/** Een meetbreuk telt voor een ROAS-vergelijking (#40) vanaf dit deel van de waarde over twaalf maanden. */
export const MEETBREUK_ROAS_AANDEEL = 0.1;

/**
 * De maanden waarin de ROAS van het account door een meetbreuk verspringt (#40, jury 19 december 2026): een actie met minstens
 * MEETBREUK_ROAS_AANDEEL van de waarde die begint, stopt of uit de kolom gaat (de eerste maand ná de verandering), geen micro-actie.
 */
function meetbreukMaanden(ctx: AccountContext): RoasBreuk[] {
  return meetcontroleVan(ctx).meetbreuken
    .filter((b) => b.soort !== "micro" && b.aandeelWaarde >= MEETBREUK_ROAS_AANDEEL)
    .map(roasBreukVan)
    .filter((x): x is RoasBreuk => !!x);
}

/** De herstartketens over de twaalf maanden van het venster (#40; echte-toetsen.ts), leeg zonder historie. */
function herstartKetensVan(ctx: AccountContext): CampagneLoop[][] {
  const maand = ctx.venster.maand;
  const hist = ctx.campagneHistorie ?? [];
  if (!maand || hist.length === 0) return [];
  return herstartKetens(herstarts(campagneLopen(hist), maandenTerug(maand, 11), maand, feedMerkStand(ctx).naamWoorden));
}

/** De leveringsstand van het account (recente-stand.ts), of null als ads_account_daily of de stand niet gelezen is. */
function leveringVan(ctx: AccountContext): Levering | null {
  if (!ctx.leveringDagen || !ctx.leveringTot) return null;
  return leveringsStand(ctx.leveringDagen, ctx.leveringTot);
}

/** De dagen met levering (kosten boven 0) in een maand tot en met `tot`, uit ads_account_daily. */
function leverdagenIn(ctx: AccountContext, maand: string, tot: string): { aantal: number; van: string | null; tot: string | null } | null {
  if (!ctx.leveringDagen) return null;
  const dagen = ctx.leveringDagen
    .filter((r) => String(r.date).slice(0, 7) === maand.slice(0, 7) && String(r.date).slice(0, 10) <= tot && (Number(r.cost) || 0) > 0)
    .map((r) => String(r.date).slice(0, 10)).sort();
  return { aantal: dagen.length, van: dagen[0] ?? null, tot: dagen[dagen.length - 1] ?? null };
}

/**
 * Kosten, conversies en waarde van één campagne in het venster: uit ads_campaign_monthly, anders de som van de
 * netwerkrijen (die hebben geen waarde). null als geen van beide de campagne kent.
 */
function campagneCijfers(ctx: AccountContext, naam: string): { kosten: number; conversies: number; waarde: number | null } | null {
  const maand = ctx.campaignMonthly.filter((r) => r.campaign_name === naam);
  if (maand.length > 0) {
    return {
      kosten: maand.reduce((s, r) => s + (Number(r.cost) || 0), 0),
      conversies: maand.reduce((s, r) => s + (Number(r.conversions) || 0), 0),
      waarde: maand.reduce((s, r) => s + (Number(r.conversions_value) || 0), 0),
    };
  }
  const net = ctx.networkPerformance.filter((r) => r.campaign_name === naam);
  if (net.length === 0) return null;
  return { kosten: net.reduce((s, r) => s + (Number(r.cost) || 0), 0), conversies: net.reduce((s, r) => s + (Number(r.conversions) || 0), 0), waarde: null };
}

/** Kosten en conversies van het account in het venster (ads_account_monthly). */
function vensterAccount(ctx: AccountContext): { kosten: number; conversies: number; waarde: number } {
  const rijen = ctx.venster.maand ? ctx.accountMaand.filter((r) => r.month.slice(0, 10) === ctx.venster.maand) : [];
  return {
    kosten: rijen.reduce((s, r) => s + (Number(r.cost) || 0), 0),
    conversies: rijen.reduce((s, r) => s + (Number(r.conversions) || 0), 0),
    waarde: rijen.reduce((s, r) => s + (Number(r.conversions_value) || 0), 0),
  };
}

/**
 * Een notitie bij een doel of strategie als de conversies van deze campagnes vooral geen aankopen zijn, terwijl
 * het account wel verkoopt (gemengd): dan stuurt een CPA- of ROAS-doel op chats en belletjes. null als dat niet zo is.
 */
function doelNotitie(ctx: AccountContext, campagnes: readonly string[]): { tekst: string; stuurtVerkeerd: boolean } | null {
  if (soortAccount(ctx) !== "gemengd") return null;
  const set = new Set(campagnes);
  const m = mixIn(ctx, { maanden: inVenster(ctx), campagnes: set });
  if (!m || m.totaalTelling <= 0 || m.telling.aankoop / m.totaalTelling >= 0.5) return null;
  // Bieden deze campagnes op waarde en dragen de micro-acties (bijna) geen waarde, dan stuurt een ROAS-doel op de
  // aankoopwaarde (jury 18 december 2026: "stuurt dan op die acties, overweeg een aankoopactie als doel" bij een kwart
  // procent van de waarde). Het aantal aankopen geldt voor DEZE campagnes; #9 telt het hele account (vandaar een ander getal).
  if (microAlleenTelling(ctx, m, set)) {
    return { stuurtVerkeerd: false, tekst: `De conversies van deze campagnes in ${ctx.venster.kort} zijn ${mixTekst(m)}; de micro-acties dragen bijna geen waarde en deze campagnes bieden op waarde, dus een ROAS-doel stuurt op de aankoopwaarde. Alleen de telling en de CPA zijn vertekend (${eenDecimaal(m.telling.aankoop)} aankopen in deze campagnes; #9 telt het hele account).` };
  }
  return { stuurtVerkeerd: true, tekst: `Let op: de conversies van deze campagnes in ${ctx.venster.kort} zijn ${mixTekst(m)}; een CPA- of ROAS-doel stuurt dan op die acties, niet op verkopen. Overweeg een aankoopactie (of een waarde per actie) als doel.` };
}

/**
 * Doelen bij campagnes van één type (#16 Search, #21 PMax, #28 Shopping). Alleen campagnes die
 * niet beëindigd zijn, en alleen strategieën die een doel KUNNEN hebben; een onbekend doel is
 * onbekend, geen 0 (campagnetypes.ts, doelStand).
 */
function doelenOordeel(ctx: AccountContext, type: string): { score: AuditScore; comments: string; confidence: "high" | "medium" | "low" } {
  const label = typeNaam(type);
  const alle = ctx.campaigns.filter((c) => c.campaign_type === type);
  const camp = alle.filter((c) => !isBeeindigd(c.serving_status));
  const beeindigd = alle.length - camp.length;
  const nietGeteld = beeindigd > 0 ? ` ${beeindigd} beëindigde campagne(s) niet meegeteld.` : "";
  if (camp.length === 0) return { score: "Niet van toepassing", comments: `Geen actieve ${label}-campagnes.${nietGeteld}`, confidence: "high" };
  const standen = camp.map((c) => ({ c, stand: doelStand(c) }));
  const kan = standen.filter((x) => x.stand !== "geen_doel_mogelijk");
  const telling = (lijst: typeof standen) => {
    const per = new Map<string, number>();
    for (const x of lijst) per.set(x.c.bidding_strategy, (per.get(x.c.bidding_strategy) ?? 0) + 1);
    return [...per].map(([k, v]) => `${k} ${v}x`).join(", ");
  };
  if (kan.length === 0) {
    return { score: "Niet van toepassing", comments: `Geen van de ${camp.length} actieve ${label}-campagnes biedt op een strategie met een CPA- of ROAS-doel (${telling(standen)}). Of dat bewust is, beoordeelt #11.${nietGeteld}`, confidence: "high" };
  }
  const met = kan.filter((x) => x.stand === "met_doel");
  const zonder = kan.filter((x) => x.stand === "zonder_doel");
  const onbekend = kan.filter((x) => x.stand === "onbekend");
  const beoordeelbaar = met.length + zonder.length;
  const delen = [`${kan.length} actieve ${label}-campagne(s) op een strategie met een mogelijk doel (${telling(kan)}): ${met.length} met doel`];
  if (zonder.length > 0) delen.push(`${zonder.length} zonder`);
  if (onbekend.length > 0) delen.push(`${onbekend.length} onbekend (doel niet gelezen: een portfoliostrategie waarvan het doel niet opgehaald is, of een rij van vóór migratie 134)`);
  const geenMogelijk = camp.length - kan.length;
  const comments = `${delen.join(", ")}.${geenMogelijk > 0 ? ` ${geenMogelijk} campagne(s) op een strategie zonder doel (${telling(standen.filter((x) => x.stand === "geen_doel_mogelijk"))}) tellen niet mee.` : ""}${nietGeteld}`;
  const notitie = doelNotitie(ctx, kan.map((x) => x.c.campaign_name));
  const metNotitie = notitie ? `${comments} ${notitie.tekst}` : comments;
  if (beoordeelbaar === 0 || onbekend.length > beoordeelbaar) return { score: "Niet beoordeeld", comments: metNotitie, confidence: "low" };
  const pct = met.length / beoordeelbaar;
  const confidence = onbekend.length > 0 ? "medium" : "high";
  // Een doel dat op leads stuurt in een account dat verkoopt, is niet "Goed" ingericht (11 december 2026).
  if (pct >= 0.8 && !notitie?.stuurtVerkeerd) return { score: "Goed", comments: metNotitie, confidence };
  if (pct >= 0.5) return { score: "Voldoende", comments: metNotitie, confidence };
  return { score: "Onvoldoende", comments: metNotitie, confidence };
}

/** Zoekpartners en Display voor de campagnes van één type (#17 Search, #32 Shopping). */
function netwerkOordeel(ctx: AccountContext, type: "SEARCH" | "SHOPPING"): { score: AuditScore; comments: string; confidence: "high" | "medium" | "low" } {
  const label = typeNaam(type);
  const namen = new Set(ctx.campaigns.filter((c) => c.campaign_type === type).map((c) => c.campaign_name));
  if (namen.size === 0) return { score: "Niet van toepassing", comments: `Geen ${label}-campagnes in dit account.`, confidence: "high" };
  // Alleen beëindigde campagnes van dit type zonder kosten in het venster: niets te beoordelen (jury 17 december 2026).
  if (!typeInVenster(ctx, type)) return geenTypeOordeel(ctx, type);
  const rijen = ctx.networkPerformance.filter((n) => namen.has(n.campaign_name));
  if (rijen.length === 0) return { score: "Niet beoordeeld", comments: `Geen netwerkcijfers voor de ${label}-campagnes.`, confidence: "low" };
  const searchPartners = rijen.filter((n) => n.network_type === "SEARCH_PARTNERS");
  const display = rijen.filter((n) => n.network_type === "CONTENT");
  const parts: string[] = [];
  if (searchPartners.length > 0) {
    const spCost = searchPartners.reduce((s, n) => s + n.cost, 0);
    const spConv = searchPartners.reduce((s, n) => s + n.conversions, 0);
    parts.push(`Zoekpartners: ${bedrag(ctx, spCost)} kosten, ${Math.round(spConv)} conversies`);
  }
  if (display.length > 0) {
    const dCost = display.reduce((s, n) => s + n.cost, 0);
    const dConv = display.reduce((s, n) => s + n.conversions, 0);
    parts.push(`Display netwerk: ${bedrag(ctx, dCost)} kosten, ${Math.round(dConv)} conversies`);
  }
  if (parts.length === 0) return { score: "Goed", comments: `De ${label}-campagnes draaien niet op zoekpartners of het Display-netwerk.`, confidence: "high" };
  return { score: "Voldoende", comments: `${label}-campagnes: ${parts.join(". ")}. Controleer of de prestaties de kosten rechtvaardigen.`, confidence: "medium" };
}

/**
 * De CPA van een campagnetype in het venster uit ads_campaign_monthly (alle campagnes van dat type, ook buiten het
 * zoektermrapport en de productcijfers). null zonder conversies. Eén CPA per type voor #18, #30 en #33 (review 12
 * december 2026: twee verschillende "CPA's van het type" voor Shopping in één rapport).
 */
function cpaVanType(ctx: AccountContext, type: string): number | null {
  const namen = new Set(ctx.campaigns.filter((c) => c.campaign_type === type).map((c) => c.campaign_name));
  const rijen = ctx.campaignMonthly.filter((r) => r.campaign_type === type || (!r.campaign_type && namen.has(r.campaign_name)));
  const kosten = rijen.reduce((s, r) => s + (Number(r.cost) || 0), 0);
  const conversies = rijen.reduce((s, r) => s + (Number(r.conversions) || 0), 0);
  return conversies > 0 ? kosten / conversies : null;
}

/**
 * De kosten per AANKOOP van een campagnetype in het venster, als micro-acties in de kolom meetellen (anders null: dan is de
 * gewone CPA van het type al per aankoop of lead). Uit de reeks per actie van de campagnes van dat type (jury 18 december
 * 2026, #26).
 */
function aankoopCpaVanType(ctx: AccountContext, type: string): number | null {
  const namen = new Set([...ctx.campaigns, ...(ctx.nietMeerIngeschakeld ?? [])].filter((c) => c.campaign_type === type).map((c) => c.campaign_name));
  for (const r of ctx.campaignMonthly) if (r.campaign_type === type) namen.add(r.campaign_name);
  const m = mixIn(ctx, { maanden: inVenster(ctx), campagnes: namen });
  if (!m || !(m.telling.micro > 0) || !(m.telling.aankoop > 0)) return null;
  const kosten = ctx.campaignMonthly.filter((r) => namen.has(r.campaign_name)).reduce((t, r) => t + (Number(r.cost) || 0), 0);
  return kosten > 0 ? kosten / m.telling.aankoop : null;
}

/** De strategieën die op conversieWAARDE bieden: daar sturen acties met (bijna) geen waarde de biedingen nauwelijks. */
const WAARDE_STRATEGIEEN = new Set(["MAXIMIZE_CONVERSION_VALUE", "TARGET_ROAS"]);
/** Boven dit deel van de kosten op waarde-bieden telt het account als "biedt op waarde". */
const WAARDE_BIEDEN_MIN_AANDEEL = 0.5;
/** Onder dit deel van de conversiewaarde sturen micro-acties de biedingen op waarde niet (wel de telling en de CPA). */
const MICRO_WAARDE_MAX_AANDEEL = 0.02;

/** Welk deel van de kosten in het venster op een waardestrategie biedt (strategie uit de laatste sync). null zonder kosten. */
function waardeBiedAandeel(ctx: AccountContext, campagnes?: ReadonlySet<string>): number | null {
  const strat = new Map([...(ctx.nietMeerIngeschakeld ?? []), ...ctx.campaigns].map((c) => [c.campaign_name, c.bidding_strategy]));
  let op = 0, totaal = 0;
  for (const r of ctx.campaignMonthly) {
    const k = Number(r.cost) || 0;
    if (!(k > 0) || (campagnes && !campagnes.has(r.campaign_name))) continue;
    totaal += k;
    if (WAARDE_STRATEGIEEN.has(String(strat.get(r.campaign_name) ?? ""))) op += k;
  }
  return totaal > 0 ? op / totaal : null;
}

/**
 * Sturen de micro-acties in de kolom de biedingen? Niet als het meeste geld op waarde biedt en de micro-acties (bijna) geen
 * waarde dragen (jury 18 december 2026: een kwart procent van de waarde, vrijwel alle kosten op waarde maximaliseren, en toch
 * "Onvoldoende, micro-acties sturen de biedingen mee"). Dan vertekenen ze de telling en de CPA, niet de biedingen. Het aandeel en de
 * strategie erbij, of null als ze wel sturen (of het niet te zeggen is).
 */
function microAlleenTelling(ctx: AccountContext, mix: Mix | null, campagnes?: ReadonlySet<string>): { waardeAandeel: number; biedAandeel: number } | null {
  if (!mix || !(mix.telling.micro > 0) || !(mix.totaalWaarde > 0)) return null;
  const bied = waardeBiedAandeel(ctx, campagnes);
  if (bied == null || bied <= WAARDE_BIEDEN_MIN_AANDEEL) return null;
  const waardeAandeel = mix.waarde.micro / mix.totaalWaarde;
  return waardeAandeel < MICRO_WAARDE_MAX_AANDEEL ? { waardeAandeel, biedAandeel: bied } : null;
}

/** Campagnenaam naar type: de metadata (ook niet meer ingeschakeld), en het type uit de maandcijfers van het venster gaat voor. */
function typeVanCampagnes(ctx: AccountContext): Map<string, string> {
  const t = new Map<string, string>([...(ctx.nietMeerIngeschakeld ?? []), ...ctx.campaigns].map((c) => [c.campaign_name, c.campaign_type]));
  for (const r of ctx.campaignMonthly) if (r.campaign_type) t.set(r.campaign_name, r.campaign_type);
  return t;
}

/** #18 en #30 via zoektermen.ts. */
function zoektermOordeel(ctx: AccountContext, type: "SEARCH" | "SHOPPING"): Oordeel {
  if (!ctx.uitsluitingen) return { score: "Niet beoordeeld", comments: "De uitsluitingszoekwoorden konden niet worden gelezen.", confidence: "low" };
  const dagen = dagenSindsEinde(ctx.venster, ctx.vandaag);
  return beoordeelZoektermen({
    type,
    zoektermen: ctx.searchTerms.map((t) => ({ search_term: t.search_term, campaign_name: t.campaign_name, clicks: Number(t.clicks) || 0, cost: Number(t.cost) || 0, conversions: Number(t.conversions) || 0, conversions_value: Number((t as { conversions_value?: unknown }).conversions_value) || 0 })),
    // Het type uit dezelfde set als de kosten in de noemer (campaignMonthly: alle campagnes met kosten in het venster, ook
    // de nu gepauzeerde), met de metadata als aanvulling (jury 17 december 2026, derde ronde).
    typeVanCampagne: typeVanCampagnes(ctx),
    nietMeerAan: (() => {
      const nuAan = new Set(actief(ctx).map((c) => c.campaign_name));
      const t = typeVanCampagnes(ctx);
      return [...new Set(ctx.campaignMonthly.filter((r) => (Number(r.cost) || 0) > 0 && t.get(r.campaign_name) === type && !nuAan.has(r.campaign_name)).map((r) => r.campaign_name))];
    })(),
    actieveCampagnes: actief(ctx).filter((c) => c.campaign_type === type).map((c) => c.campaign_name),
    uitsluitingen: ctx.uitsluitingen,
    accountNaam: ctx.accountNaam,
    vensterKort: ctx.venster.kort,
    rijp: ctx.venster.soort === "volle_maand" && dagen != null && dagen >= ctx.vertragingDagen,
    dagenSindsEinde: dagen,
    vertragingDagen: ctx.vertragingDagen,
    geld: (n) => bedrag(ctx, n),
    cpaType: cpaVanType(ctx, type),
    feedMerken: feedMerkenVan(ctx),
    feedCategorie: feedMerkStand(ctx).categorie,
    campagneKosten: (() => {
      const namen = new Set(ctx.campaigns.filter((c) => c.campaign_type === type).map((c) => c.campaign_name));
      const rijen = ctx.campaignMonthly.filter((r) => r.campaign_type === type || namen.has(r.campaign_name));
      return rijen.length > 0 ? rijen.reduce((s, r) => s + (Number(r.cost) || 0), 0) : null;
    })(),
  });
}

const feedMerkGeheugen = new WeakMap<object, ReturnType<typeof feedMerken>>();

/**
 * De merken uit de eigen feed, compact, met de productsoortwoorden ernaast (kansen.ts, feedMerken; jury 18 december 2026,
 * review 18 december: een productsoortwoord is nooit een feedmerk). Eén keer per feed uitgerekend. Leeg zonder feed.
 */
function feedMerkStand(ctx: AccountContext): ReturnType<typeof feedMerken> {
  const producten = ctx.shoppingProducten ?? [];
  const bewaard = feedMerkGeheugen.get(producten);
  if (bewaard) return bewaard;
  const stand = feedMerken(producten);
  feedMerkGeheugen.set(producten, stand);
  return stand;
}

/** De merken uit de eigen feed, compact (feedMerkStand). Leeg zonder feed. */
function feedMerkenVan(ctx: AccountContext): Set<string> {
  return feedMerkStand(ctx).merken;
}

/** #13: de structuur en het matchtype van de zoekwoorden (het oordeel vóór metBredeTermen). */
function zoekwoordMatchOordeel(ctx: AccountContext): Oordeel {
  const s = zoekwoordStructuur(ctx);
  if (!s && !typeInVenster(ctx, "SEARCH")) return geenTypeOordeel(ctx, "SEARCH");
  if (!s) return { score: "Niet beoordeeld", comments: "Geen keyword data beschikbaar.", confidence: "low" };
  const broadPct = Math.round((s.perMatch.BROAD / s.totaal) * 100);
  const matchTypes = Object.values(s.perMatch).filter((n) => n > 0).length;
  const comments = `${getal(s.totaal)} ${s.wat}${s.ondergrens}: ${getal(s.perMatch.EXACT)} exact, ${getal(s.perMatch.PHRASE)} phrase, ${getal(s.perMatch.BROAD)} broad (${broadPct}%).${s.metVerkeer}`;
  if (broadPct > 80) {
    // Broad onder slim bieden, met uitsluitingen en zonder bewijs van verspilling, is broad zoals bedoeld (jury 17 december
    // 2026: hier stond altijd "Onvoldoende ... zonder controle", wat de biedstrategie of de uitsluitingen ook waren).
    const b = breedOnderControle(ctx);
    if (b.slim && b.uitsluitingen && !b.verspilling && !b.verspillingGemeten) {
      return { score: "Niet beoordeeld", comments: `${comments} De brede zoekwoorden staan onder slim bieden, met uitsluitingen in ${b.campagnes.length === 1 ? "die campagne" : `alle ${b.campagnes.length} campagnes`}, maar de zoektermen van ${ctx.venster.kort} zijn niet gelezen of hebben geen kosten op die campagnes: of broad hier verspilt, is niet te toetsen. Kijk het zoektermrapport na.`, confidence: "low" };
    }
    if (b.slim && b.uitsluitingen && !b.verspilling) {
      return { score: "Voldoende", comments: `${comments} De brede zoekwoorden staan onder slim bieden (een strategie op conversies of waarde), met uitsluitingen in ${b.campagnes.length === 1 ? "die campagne" : `alle ${b.campagnes.length} campagnes`} en zonder bewijs van verspilling in de zoektermen (#18): zo is broad match bedoeld. Houd het zoektermrapport bij.`, confidence: "medium" };
    }
    const mist = [!b.slim ? "niet onder slim bieden" : null, !b.uitsluitingen ? "niet in elke campagne uitsluitingen" : null, b.verspilling ? "met bewijs van verspilling in de zoektermen (#18)" : null].filter(Boolean);
    return { score: "Onvoldoende", comments: `${comments} Te veel broad match zonder controle: ${mist.join(", ")}.`, confidence: "medium" };
  }
  // Exact en phrase van hetzelfde zoekwoord in dezelfde groep (jury 17 december 2026, derde ronde: duizenden paren en toch
  // "Voldoende" zonder één zin). Phrase dekt exact al: het tweede zoekwoord voegt geen zoekopdracht toe.
  const dubbel = dubbeleMatchParen(actieveInventaris(ctx));
  const dubbelAandeel = s.totaal > 0 ? dubbel.zoekwoorden / s.totaal : 0;
  const dubbelZin = dubbel.paren > 0
    ? ` ${getal(dubbel.paren)} zoekwoord(en) staan dubbel, als exact én als phrase in dezelfde advertentiegroep (${getal(dubbel.groepen)} groep(en), ${Math.round(dubbelAandeel * 100)}% van de actieve zoekwoorden): phrase dekt de exacte zoekopdracht al, dus het tweede zoekwoord voegt geen zoekopdracht toe en verdeelt de cijfers over twee regels. Houd per groep één van de twee (meestal phrase) en zet de exacte variant alleen apart als hij een eigen bod of advertentie krijgt.`
    : "";
  if (dubbel.paren > 0 && dubbelAandeel > DUBBEL_MATCH_MAX_AANDEEL) return { score: "Onvoldoende", comments: `${comments}${dubbelZin}`, confidence: "high" };
  if (dubbel.paren > 0) return { score: "Voldoende", comments: `${comments}${dubbelZin}`, confidence: "medium" };
  if (matchTypes >= 2) return { score: "Voldoende", comments, confidence: "medium" };
  return { score: "Goed", comments, confidence: "medium" };
}

/** #13: brede zoekwoorden in een merkcampagne zijn een bevinding vanaf zoveel zoekwoorden EN dit deel van de campagne. */
const BREDE_MERK_MIN = 3;
const BREDE_MERK_MIN_AANDEEL = 0.2;

/** #13: vanaf dit deel brede zoekwoorden telt een zoekcampagne als brede campagne (voor vreemdeTermen). */
const BREDE_CAMPAGNE_MIN_AANDEEL = 0.5;

/**
 * #13 aangevuld (jury 18 december 2026): (a) een brede campagne die de merk- of productwoorden van een andere lopende campagne
 * koopt, met de bedragen aan beide kanten en een uitsluitingsadvies (dan nooit "zo is broad match bedoeld"); (b) brede
 * zoekwoorden in een merkcampagne; (c) uitsluitingen die Auto-Apply in een merkcampagne verwijderde (#41). Zonder een van
 * drie: het oordeel ongewijzigd.
 */
function metBredeTermen(ctx: AccountContext, o: Oordeel): Oordeel {
if (o.score === "Niet van toepassing" || o.score === "Niet beoordeeld") return o;
const zoek = actief(ctx).filter((c) => c.campaign_type === "SEARCH").map((c) => c.campaign_name);
if (zoek.length === 0) return o;
const inv = actieveInventaris(ctx);
const perCampagne = new Map<string, { breed: number; totaal: number }>();
for (const k of inv) {
  const t = perCampagne.get(k.campaign_name) ?? { breed: 0, totaal: 0 };
  t.totaal++;
  if (String(k.match_type).toUpperCase() === "BROAD") t.breed++;
  perCampagne.set(k.campaign_name, t);
}
const breed = new Set(zoek.filter((c) => { const t = perCampagne.get(c); return !!t && t.totaal > 0 && t.breed / t.totaal >= BREDE_CAMPAGNE_MIN_AANDEEL; }));
const merkwoorden = new Set<string>([...feedMerkenVan(ctx), ...merkenVan(ctx)]);
const vreemd = breed.size > 0 && zoek.length > 1 ? vreemdeTermen(ctx.searchTerms, breed, zoek, merkwoorden, themaWoorden, feedMerkStand(ctx).categorie) : [];
const delen: string[] = [];
if (vreemd.length > 0) {
  delen.push(`Een brede campagne koopt de termen van een andere lopende campagne (${ctx.venster.kort}): ${namenLijst(vreemd.slice(0, 3).map((v) => `${v.campagne} gaf ${bedrag(ctx, v.kosten)} uit aan ${getal(v.termen)} termen met '${v.woord}' (${Math.round((v.kosten / v.totaal) * 100)}% van haar zoektermkosten), tegen ${bedrag(ctx, v.eigenaarKosten)} in ${v.eigenaar} zelf`), 3)}. Dan bepaalt de brede campagne welke advertentie, landingspagina en welk bod die zoekopdrachten krijgen: sluit ${namenLijst([...new Set(vreemd.slice(0, 3).map((v) => `'${v.woord}'`))], 3)} uit in de brede campagne (als uitsluiting op woordgroep), zodat het verkeer naar de eigen campagne gaat.`);
}
// Brede zoekwoorden in een merkcampagne: die halen generieke termen binnen onder de vlag van het merk.
const merkCampagnes = zoek.filter((c) => isMerkCampagne(c) || merkenVan(ctx).some((mk) => compact(c).includes(mk)));
// Pas vanaf een drempel (review 18 december 2026: één brede kop tussen tientallen exacte maakte al een melding en zette Goed
// om naar Voldoende).
const bredeMerk = merkCampagnes.map((c) => ({ c, t: perCampagne.get(c) })).filter((x) => !!x.t && x.t.breed >= BREDE_MERK_MIN && x.t.breed / x.t.totaal >= BREDE_MERK_MIN_AANDEEL);
if (bredeMerk.length > 0) {
  delen.push(`In de merkcampagne ${namenLijst(bredeMerk.map((x) => `${x.c} (${getal(x.t!.breed)} van ${getal(x.t!.totaal)} zoekwoorden op broad)`), 2)} staan merkzoekwoorden op broad: die halen ook generieke en kortingstermen binnen onder het merkbudget. Zet de merkzoekwoorden op exact en phrase.`);
}
// Zoekwoorden zonder de merknaam in een merkcampagne (jury 19 december 2026: de echte bron van het generieke verkeer).
const nietMerk = merkenVan(ctx).length === 0 ? [] : merkCampagnes.map((c) => ({ c, xs: nietMerkZoekwoorden(eigenZoekwoordenVan(ctx, c) ?? [], merkenVan(ctx)) })).filter((x) => x.xs.length > 0);
for (const x of nietMerk.slice(0, 2)) delen.push(nietMerkZin(x.c, x.xs)!);
const aa = autoApplyVerwijderdIn(ctx, merkCampagnes);
if (aa) delen.push(aa.tekst);
if (delen.length === 0) return o;
const kern = o.comments.replace(/: zo is broad match bedoeld\. Houd het zoektermrapport bij\./, ", maar zie hieronder.");
return { ...o, score: o.score === "Goed" || (vreemd.length > 0 && kern !== o.comments) ? "Voldoende" : o.score, comments: `${kern} ${delen.join(" ")}` };
}

/**
 * De uitsluitingen die Auto-Apply in deze campagnes verwijderde (de toegestane wijzigingen van #41), als zin; null zonder
 * (jury 18 december 2026: de vijf verwijderde coupon- en kortingsuitsluitingen in de merkcampagne stonden in #41, niet bij
 * #12 en #13, waar ze het verkeer verklaren).
 */
function autoApplyVerwijderdIn(ctx: AccountContext, campagnes: readonly string[]): { tekst: string; nogOpen: boolean } | null {
  const detail = ctx.autoApply?.geschiedenis?.toegestaanDetail ?? [];
  const set = new Set(campagnes);
  const hier = detail.filter((d) => !!d.campagne && set.has(d.campagne) && /uitsluitings\w* .*verwijderd/.test(d.soort));
  if (hier.length === 0) return null;
  const aantal = hier.reduce((t, d) => t + d.aantal, 0);
  const voorbeelden = [...new Set(hier.flatMap((d) => d.voorbeelden))].slice(0, 4);
  // Eerst tegen de eigen actieve zoekwoorden van dezelfde campagne (jury 19 december 2026: "zet die terug" zette de eigen
  // coupon- en klantenservicezoekwoorden uit). Per campagne, want een uitsluiting geldt alleen in haar eigen campagne.
  const botsend: ReturnType<typeof splitsVerwijderd>["botsend"] = [];
  const open: string[] = [];
  let onbekend = 0;
  for (const c of new Set(hier.map((d) => d.campagne!))) {
    const sp = splitsVerwijderd(hier.filter((d) => d.campagne === c), eigenZoekwoordenVan(ctx, c));
    botsend.push(...sp.botsend); open.push(...sp.open); onbekend += sp.onbekend;
  }
  const kop = `Auto-Apply verwijderde in ${namenLijst([...new Set(hier.map((d) => d.campagne!))], 2)} ${getal(aantal)} uitsluiting(en) (${namenLijst([...new Set(hier.map((d) => korteDatum(d.datum)))], 3)}${voorbeelden.length > 0 ? `, o.a. ${voorbeelden.map((v) => `'${v}'`).join(", ")}` : ""}; zie #41)`;
  const bots = botsendZin(botsend, aantal);
  const rest = open.length > 0 && onbekend === 0
    // Review ronde 12: geen botsing gezien is niet "geen botsing" (een gepauzeerd zoekwoord, een andere groep); eerst nakijken.
    ? `${open.length === 1 ? `'${open[0]}' botst` : `${getal(open.length)} ervan (${open.slice(0, 3).map((x) => `'${x}'`).join(", ")}) botsen`} met geen eigen actief zoekwoord van de campagne: kijk na welk zoekwoord ${open.length === 1 ? "hij" : "ze"} blokkeerde${open.length === 1 ? "" : "n"} (ook een gepauzeerd zoekwoord of een in een andere groep); ${open.length === 1 ? "blokkeerde hij er geen, zet hem dan terug als hij bewust stond" : "blokkeerden ze er geen, zet ze dan terug als ze bewust stonden"}`
    : open.length + onbekend > 0
      ? `kijk na of ${bots ? "de overige" : "ze"} een eigen zoekwoord blokkeerden (dan was verwijderen terecht); zo niet, zet ze terug als ze bewust stonden`
      : null;
  return { tekst: `${kop}. ${[bots, rest ? `${rest.charAt(0).toUpperCase()}${rest.slice(1)}.` : null].filter(Boolean).join(" ")}`, nogOpen: open.length + onbekend > 0 };
}

/** #27: Shopping en PMax naast elkaar, op producten (het oordeel vóór metSearchPmaxOverlap). */
function kannibalisatieOordeel(ctx: AccountContext): Oordeel {
  const shopping = ctx.campaigns.filter((c) => c.campaign_type === "SHOPPING");
  const pmax = ctx.campaigns.filter((c) => c.campaign_type === "PERFORMANCE_MAX");
  if (shopping.length === 0 && pmax.length === 0) return { score: "Niet van toepassing", comments: "Geen Shopping of PMax campagnes in dit account.", confidence: "high" };
  // Overlap in producten tussen elk paar campagnes (verbeterplan punt 9, jury 17 december 2026: twee PMax-campagnes met
  // grotendeels dezelfde producten en een ander doel kregen "Goed").
  const overlap = overlapZin(ctx, [...shopping, ...pmax]);
  if (shopping.length > 0 && pmax.length > 0) return { score: "Voldoende", comments: `Beide actief: ${shopping.length} Shopping + ${pmax.length} PMax.${overlap ? overlap.tekst : " Controleer op kannibalisatie."}`, confidence: "medium" };
  if (pmax.length > 0) {
    if (overlap?.groot) return { score: "Voldoende", comments: `${pmax.length} PMax campagne(s) actief, geen Standard Shopping.${overlap.tekst}`, confidence: "medium" };
    return { score: "Goed", comments: `${pmax.length} PMax campagne(s) actief, geen Standard Shopping.${overlap ? overlap.tekst : ""}`, confidence: "medium" };
  }
  return pmaxVoorwaarden(ctx, shopping);
}

/** #27: vanaf dit deel van de zoektermkosten van Search op termen die ook in PMax kosten maakten, is de overlap een punt. */
const SEARCH_PMAX_MIN_AANDEEL = 0.1;

/**
 * #27 aangevuld (jury 18 december 2026): dezelfde zoektermen in Search en in PMax, met kosten en ROAS aan beide kanten. PMax
 * wint bij een gelijke zoekterm alleen als het zoekwoord in Search niet exact gelijk is; de rest verdeelt Google op
 * advertentierang. Boven SEARCH_PMAX_MIN_AANDEEL is "Goed" hoogstens "Voldoende". Zonder PMax-zoektermen of zonder lopende
 * zoekcampagne: ongewijzigd.
 */
function metSearchPmaxOverlap(ctx: AccountContext, o: Oordeel): Oordeel {
if (o.score === "Niet van toepassing" || !ctx.pmaxZoektermen || ctx.pmaxZoektermen.length === 0) return o;
const zoek = new Set(actief(ctx).filter((c) => c.campaign_type === "SEARCH").map((c) => c.campaign_name));
if (zoek.size === 0) return o;
const ov = searchPmaxOverlap(ctx.searchTerms as unknown as Parameters<typeof searchPmaxOverlap>[0], ctx.pmaxZoektermen, zoek);
const searchKosten = ctx.searchTerms.filter((t) => zoek.has(t.campaign_name)).reduce((t, r) => t + (Number(r.cost) || 0), 0);
if (ov.termen === 0 || !(searchKosten > 0)) return o;
const aandeel = ov.search.kosten / searchKosten;
const zin = ` Dezelfde zoektermen in Search en in PMax (${ctx.venster.kort}): ${getal(ov.termen)} termen, in Search ${bedrag(ctx, ov.search.kosten)} (ROAS ${roasOf(ov.search.waarde, ov.search.kosten)}, ${Math.round(aandeel * 100)}% van de Search-zoektermkosten) en in PMax ${bedrag(ctx, ov.pmax.kosten)} (ROAS ${roasOf(ov.pmax.waarde, ov.pmax.kosten)}), bijv. ${namenLijst(ov.voorbeelden.map((t) => `"${t}"`), 3)}. Search wint alleen met een exact gelijk zoekwoord; de rest verdeelt Google op advertentierang. Kies per groep termen één rol: zet de best renderende kant voorop (exacte zoekwoorden in Search, of de term uitsluiten in Search en aan PMax laten) en vergelijk na een maand.`;
if (aandeel < SEARCH_PMAX_MIN_AANDEEL) return { ...o, comments: `${o.comments}${zin}` };
return { ...o, score: o.score === "Goed" ? "Voldoende" : o.score, comments: `${o.comments}${zin}` };
}

/**
 * #27 zonder PMax. Hier stond "Overweeg PMax als aanvulling", op een account met een ROAS van 0,83,
 * zonder productcijfers en met een eerdere PMax die $1.041 kostte voor $150 waarde. PMax is alleen
 * een optie onder voorwaarden; die staan er nu bij, met hoe het account er nu op staat.
 */
function pmaxVoorwaarden(ctx: AccountContext, shopping: AccountContext["campaigns"]): Oordeel {
  const namen = new Set(shopping.map((c) => c.campaign_name));
  const shopMaand = ctx.campaignMonthly.filter((r) => namen.has(r.campaign_name) || r.campaign_type === "SHOPPING");
  const conv = shopMaand.reduce((s, r) => s + (Number(r.conversions) || 0), 0);
  // De historie over twaalf maanden, per campagne opgeteld (Performance Max in januari en februari:
  // 450 + 591 = 1.041 kosten voor 150 waarde). Zonder die rijen (oude context) de venstermaand.
  const perPmax = new Map<string, { cost: number; conversions_value: number; maanden: string[] }>();
  const pmaxRijen = ctx.pmaxHistorie ?? ctx.campaignMonthly.filter((r) => r.campaign_type === "PERFORMANCE_MAX").map((r) => ({ ...r, month: ctx.venster.maand ?? "" }));
  for (const r of pmaxRijen) {
    if (!((Number(r.cost) || 0) > 0)) continue;
    const t = perPmax.get(r.campaign_name) ?? { cost: 0, conversions_value: 0, maanden: [] };
    t.cost += Number(r.cost) || 0;
    t.conversions_value += Number(r.conversions_value) || 0;
    t.maanden.push(String(r.month).slice(0, 7));
    perPmax.set(r.campaign_name, t);
  }
  const oudePmax = [...perPmax.entries()].map(([campaign_name, t]) => ({ campaign_name, ...t }));
  const meet = meetcontroleVan(ctx);
  // Wat die conversies zijn (11 december 2026): "15,9 Shopping-conversies" waren vooral chats en belletjes.
  const shopMix = mixIn(ctx, { maanden: inVenster(ctx), campagnes: new Set(shopMaand.map((r) => r.campaign_name)) });
  const weinigAankoop = !!shopMix && shopMix.totaalTelling > 0 && shopMix.telling.aankoop / shopMix.totaalTelling < 0.5;
  const producten = productAantal(ctx);
  const stand: string[] = [
    // Eigenaar, vraag 19 (10 dec 2026): PMax hoeft geen 50 conversies; de lat per campagne staat in maand-v3/drempels.ts.
    `conversievolume: ${eenDecimaal(conv)} Shopping-conversies in ${ctx.venster.kort}${shopMix ? ` (${mixTekst(shopMix)})` : ""}`,
    producten > 0 ? `feed: er komen productcijfers binnen (${getal(producten)} producten)` : "feed: er komen geen productcijfers binnen; eerst de feed en de productsync controleren",
    `budget: ruimte om minstens ${PMAX_EVALUATIE_WEKEN} weken naast Shopping te draaien voordat je haar beoordeelt`,
    // Hier stond "PMax gaat bij dezelfde producten voor Standard Shopping": die voorrangsregel is achterhaald (review 12
    // december 2026); beide kunnen op dezelfde producten tegen elkaar bieden.
    "kannibalisatie: PMax en Standard Shopping kunnen op dezelfde producten tegen elkaar bieden; test op een deel van het assortiment en meet de Shopping-omzet mee",
  ];
  const waarop = shopMix && /^leads\/calls/.test(nietAankoopTekst(shopMix)) ? "chats en belletjes" : shopMix ? nietAankoopTekst(shopMix) : "";
  if (weinigAankoop) stand.unshift(`doel: de Shopping-conversies zijn vooral geen aankopen (${eenDecimaal(shopMix!.telling.aankoop)} aankoop van ${eenDecimaal(shopMix!.totaalTelling)}); PMax zou op ${waarop} sturen, niet op verkopen. Eerst een aankoopactie als doel`);
  // Alleen bij een echte meetfout (een actie die stopt, een waarde die alle kanten op springt), niet bij een stijgende kost
  // per lead of een laag rendement (jury 17 december 2026).
  if (meet.metingFout) stand.unshift("meting: de meetcontrole (#50) vindt een meetfout; met een onbetrouwbare waarde stuurt PMax op de verkeerde conversies");
  const historie = oudePmax.length > 0
    ? ` Eerdere PMax in de twaalf maanden tot en met ${ctx.venster.kort}, niet meer in de instellingen: ${oudePmax.map((r) => `${r.campaign_name} (${[...new Set(r.maanden)].sort().join(", ")}: ${bedrag(ctx, r.cost)} kosten, ${bedrag(ctx, r.conversions_value)} waarde)`).join(", ")}.`
    : "";
  return {
    score: "Voldoende",
    comments: `${shopping.length} Shopping-campagne(s), geen PMax. PMax naast Shopping is alleen een optie onder voorwaarden: ${stand.join("; ")}.${historie}`,
    confidence: "medium",
  };
}

// ── Conversie-inrichting (#9, #10) ──

/**
 * Telling en waarde per actie-id over de maanden die door het filter komen, en `alle`: all_conversions (ook buiten de
 * kolom, als secundaire actie; null als die kolom niet gelezen is). Jury 17 december 2026: een GA4-aankoopactie heette
 * "zonder conversies", terwijl hij elke maand tientallen keren als secundaire actie telde.
 */
function actieTelling(ctx: AccountContext, maanden: (m: string) => boolean): Map<string, { telling: number; waarde: number; alle: number | null }> {
  const per = new Map<string, { telling: number; waarde: number; alle: number | null }>();
  for (const r of ctx.actieMaand ?? []) {
    if (!maanden(String(r.month).slice(0, 10))) continue;
    const t = per.get(String(r.conversion_action_id)) ?? { telling: 0, waarde: 0, alle: null };
    t.telling += Number(r.conversions) || 0;
    t.waarde += Number(r.conversions_value) || 0;
    if (r.all_conversions !== undefined && r.all_conversions !== null) t.alle = (t.alle ?? 0) + (Number(r.all_conversions) || 0);
    per.set(String(r.conversion_action_id), t);
  }
  return per;
}

function namenLijst(namen: readonly string[], max = 4): string {
  return `${namen.slice(0, max).join(", ")}${namen.length > max ? ` (+${namen.length - max} meer)` : ""}`;
}

/** #9: een actie in de kolom zonder één conversie in zoveel maanden tot en met het venster is dood (als er geen recent verzoek is). */
const DOOD_MAANDEN = 3;
/** #9: een conversieverzoek (last_request_at) van minder dan zoveel dagen geleden houdt een actie in leven. */
const DOOD_VERZOEK_DAGEN = 90;

/** Een import uit Universal Analytics (doelen, transacties): UA verwerkt geen gegevens meer, dus zo'n actie meet niets. */
function isUaImport(type: string | null | undefined): boolean {
  return String(type ?? "").toUpperCase().startsWith("UNIVERSAL_ANALYTICS");
}

/**
 * #9: de acties in de kolom die niets meer meten: geen conversie (ook niet in alle conversies) in de DOOD_MAANDEN maanden tot
 * en met het venster, en geen conversieverzoek in de laatste DOOD_VERZOEK_DAGEN dagen. Zonder reeks per actie alleen op een
 * bekend, oud verzoek. Per actie de laatste conversie: de datum van het laatste verzoek, anders de laatste maand met
 * conversies in de reeks. Puur op de context.
 */
function dodeActies(ctx: AccountContext, kolom: readonly ActieInfo[]): { bereik: string; acties: Array<{ actie: ActieInfo; laatste: string }> } {
  const maand = ctx.venster.maand;
  if (!maand) return { bereik: "", acties: [] };
  const van = maandenTerug(maand, DOOD_MAANDEN - 1);
  const bereik = maandBereik(van, maand);
  const reeks = ctx.actieMaand ?? [];
  const inVensters = new Map<string, number>();
  const laatsteMaand = new Map<string, string>();
  let eersteMaand: string | null = null;
  for (const r of reeks) {
    const m = String(r.month).slice(0, 10);
    const id = String(r.conversion_action_id);
    const n = (Number(r.conversions) || 0) + (Number(r.all_conversions) || 0);
    if (!eersteMaand || m < eersteMaand) eersteMaand = m;
    if (m >= van && m <= maand) inVensters.set(id, (inVensters.get(id) ?? 0) + n);
    if (n > 0 && m <= maand && m > (laatsteMaand.get(id) ?? "")) laatsteMaand.set(id, m);
  }
  const vandaag = Date.parse(`${ctx.vandaag.slice(0, 10)}T00:00:00Z`);
  const acties: Array<{ actie: ActieInfo; laatste: string }> = [];
  for (const a of kolom) {
    const t = Date.parse(String(a.laatsteVerzoekOp ?? "").replace(" ", "T"));
    const verzoek = Number.isFinite(t) && t > Date.UTC(2000, 0, 1) ? t : null;
    if (verzoek != null && vandaag - verzoek < DOOD_VERZOEK_DAGEN * 86_400_000) continue;
    const isDood = reeks.length > 0 ? (inVensters.get(String(a.id)) ?? 0) === 0 : verzoek != null;
    if (!isDood) continue;
    const lm = laatsteMaand.get(String(a.id));
    const laatste = verzoek != null
      ? `laatste conversie ${korteDatum(new Date(verzoek).toISOString().slice(0, 10))} ${new Date(verzoek).getUTCFullYear()}`
      : lm ? `laatste conversie in ${maandNaam(lm)}` : eersteMaand ? `geen conversie in de reeks sinds ${maandNaam(eersteMaand)}` : "geen conversie bekend";
    acties.push({ actie: a, laatste });
  }
  return { bereik, acties };
}

/**
 * #9 uit ads_conversion_actions: welke acties tellen in de conversiekolom (en sturen dus de biedingen), per soort,
 * en wat telden ze in het venster? Micro-acties in de kolom die meetellen: Onvoldoende. Een account dat verkoopt
 * terwijl de kolom vooral leads telt: Voldoende met de reden (bij telefonische verkoop kan dat bewust zijn).
 */
function conversieInrichting(ctx: AccountContext, detail: readonly ActieInfo[]): Oordeel {
  // "In de kolom" in het venster: wat er in het venster conversies telde (alleen acties in de kolom tellen conversions),
  // plus wat er nu in staat. De vlag van vandaag alleen gaf een actie die in het venster meetelde en daarna op secundair
  // ging niet (jury 17 december 2026: honderden paginabezoeken in de laatste maand, nu secundair, en #9 zag ze niet).
  const telling = actieTelling(ctx, inVenster(ctx));
  const teldeInVenster = (a: ActieInfo) => (telling.get(String(a.id))?.telling ?? 0) > 0;
  // Ook een actie die nu verwijderd is (de aanroeper laat die weg): telde hij in het venster, dan stuurde hij toen mee.
  const verwijderd = (ctx.conversieDetail ?? []).filter((a) => a.status === "REMOVED" && !detail.includes(a) && teldeInVenster(a));
  const nuSecundair = [...detail, ...verwijderd].filter((a) => !(a.includeInConversionsMetric && a.status === "ENABLED") && teldeInVenster(a));
  const inKolom = [...detail.filter((a) => a.includeInConversionsMetric && a.status === "ENABLED"), ...nuSecundair];
  const observatie = detail.filter((a) => !a.includeInConversionsMetric && a.status === "ENABLED" && !teldeInVenster(a));
  if (inKolom.length === 0) {
    return { score: "Onvoldoende", comments: `${detail.length} conversieactie(s), maar geen enkele actieve telt in de conversiekolom (primair): de biedingen hebben geen doel. ${observatie.length > 0 ? `Alleen ter observatie: ${namenLijst(observatie.map((a) => a.name))}.` : ""}`.trim(), confidence: "high" };
  }
  const perSoort = new Map<ConversieSoort, ActieInfo[]>();
  // De soort op de waarde PER CONVERSIE, niet op "er is een waarde" (jury 17 december 2026: een paginabezoek met een paar
  // cent waarde werd een aankoop).
  const signaal = waardeSignalen(detail, ctx.actieMaand ?? []);
  for (const a of inKolom) {
    const s = soortVanActie(a, signaal.get(String(a.id)) ?? { perConversie: null, referentie: null });
    perSoort.set(s, [...(perSoort.get(s) ?? []), a]);
  }
  const volgorde: ConversieSoort[] = ["aankoop", "lead", "micro", "overig"];
  const kolomTekst = volgorde.filter((s) => perSoort.has(s)).map((s) => `${SOORT_LABEL[s]}: ${namenLijst(perSoort.get(s)!.map((a) => a.name))}`).join("; ");
  const delen = [`In de conversiekolom (primair: telt als conversie en stuurt de campagnes die op conversies bieden) tellen ${inKolom.length} actie(s): ${kolomTekst}.`];
  // Wat er met zo'n actie gebeurde: op secundair, gepauzeerd of verwijderd (review 17 december 2026: een verwijderde actie
  // heette "nu op secundair").
  if (nuSecundair.length > 0) delen.push(`Telden in ${ctx.venster.kort} in de kolom en tellen er nu niet meer in: ${namenLijst(nuSecundair.map((a) => `${a.name} (${eenDecimaal(telling.get(String(a.id))!.telling)}, ${buitenKolomTekst(a.status)})`))}; de cijfers van ${ctx.venster.kort} en eerder tellen ze mee, de maanden erna niet (zie #50).`);
  if (observatie.length > 0) delen.push(`${observatie.length} actie(s) alleen ter observatie (secundair).`);
  const vm = mixIn(ctx, { maanden: inVenster(ctx) });
  if (vm) delen.push(`In ${ctx.venster.kort}: ${eenDecimaal(vm.totaalTelling)} conversies, waarvan ${mixTekst(vm)}.`);
  // De kosten per AANKOOP naast die per conversie als micro-acties meetellen (jury 17 december 2026: de CPA in de kopregel was een kost
  // per paginabezoek; per aankoop was het ruim het dubbele).
  const kostenVenster = vensterAccount(ctx).kosten;
  if (vm && vm.telling.micro > 0 && vm.telling.aankoop > 0 && kostenVenster > 0) {
    delen.push(`Kosten per aankoop in ${ctx.venster.kort}: ${bedrag(ctx, kostenVenster / vm.telling.aankoop)} (${eenDecimaal(vm.telling.aankoop)} aankopen); per conversie inclusief micro-acties ${bedrag(ctx, kostenVenster / vm.totaalTelling)}.`);
  }
  // Welk deel van de kosten stuurt echt op die conversies (jury 17 december 2026: "de biedingen sturen op leads", terwijl
  // het grootste deel van de kosten op handmatige CPC of Klikken maximaliseren stond).
  const bied = biedAandeel(ctx);
  if (bied) delen.push(bied.tekst);
  const scores: AuditScore[] = [];

  const micro = perSoort.get("micro") ?? [];
  const microMetTelling = micro.filter((a) => (telling.get(String(a.id))?.telling ?? 0) > 0);
  const tMicro = microMetTelling.reduce((s2, a) => s2 + telling.get(String(a.id))!.telling, 0);
  const alleenTelling = microMetTelling.length > 0 ? microAlleenTelling(ctx, vm) : null;
  if (microMetTelling.length > 0 && alleenTelling) {
    // Bieden op waarde en micro-acties zonder waarde: ze vertekenen de telling en de CPA, niet de biedingen (jury 18 december
    // 2026). Geen Onvoldoende op die grond; wel op secundair voor een zuivere telling.
    const nogNu = microMetTelling.filter((a) => !nuSecundair.includes(a));
    const pct = (x: number) => new Intl.NumberFormat("nl-NL", { maximumFractionDigits: x < 0.01 ? 2 : 1 }).format(x * 100);
    delen.push(`Micro-acties ${nogNu.length > 0 ? "tellen" : `telden in ${ctx.venster.kort}`} mee in de kolom (${eenDecimaal(tMicro)} van de ${eenDecimaal(vm!.totaalTelling)} conversies): ${namenLijst(microMetTelling.map((a) => `${a.name} (${eenDecimaal(telling.get(String(a.id))!.telling)})`))}. Ze dragen ${pct(alleenTelling.waardeAandeel)}% van de conversiewaarde, en ${Math.round(alleenTelling.biedAandeel * 100)}% van de kosten biedt op waarde: ze vertekenen de telling en de CPA, niet de biedingen. ${nogNu.length > 0 ? `Zet ${nogNu.length === microMetTelling.length ? "ze" : namenLijst(nogNu.map((a) => a.name))} op secundair voor een zuivere telling en CPA per aankoop.` : "Ze tellen inmiddels niet meer in de kolom."}`);
    scores.push("Voldoende");
  } else if (microMetTelling.length > 0) {
    const nogNu = microMetTelling.filter((a) => !nuSecundair.includes(a));
    const deel = vm && vm.totaalTelling > 0 ? ` (${eenDecimaal(tMicro)} van de ${eenDecimaal(vm.totaalTelling)} conversies, ${Math.round((tMicro / vm.totaalTelling) * 100)}%)` : "";
    delen.push(`Micro-acties ${nogNu.length > 0 ? "sturen" : "stuurden in " + ctx.venster.kort} de biedingen mee${deel}: ${namenLijst(microMetTelling.map((a) => `${a.name} (${eenDecimaal(telling.get(String(a.id))!.telling)})`))}. ${nogNu.length > 0 ? `Zet ${nogNu.length === microMetTelling.length ? "die" : namenLijst(nogNu.map((a) => a.name))} op secundair.` : "Ze tellen inmiddels niet meer in de kolom; de CPA en de conversies van dit venster zijn er wel door vertekend."}`);
    scores.push("Onvoldoende");
  } else if (micro.length > 0) {
    // Een primaire micro-actie die in het venster niets telde, stuurt mee zodra hij telt: geen "Goed" (review 11 december).
    const zonderReeks = (ctx.actieMaand ?? []).length === 0;
    delen.push(`Micro-acties staan in de conversiekolom: ${namenLijst(micro.map((a) => a.name))}. ${zonderReeks ? "Ze sturen de biedingen mee" : `Ze telden in ${ctx.venster.kort} niets, maar sturen de biedingen mee zodra ze tellen`}; zet ze op secundair.`);
    scores.push("Voldoende");
  }
  // Dode acties in de kolom (jury 18 december 2026: "#9 legt de Onvoldoende op de dode acties in de kolom, elk met de datum
  // van de laatste conversie"; review 18 december: zonder die toets ging #9 bij bieden op waarde naar Voldoende, terwijl er
  // aankoopacties in de kolom stonden die al jaren niets meten). De micro-acties die hierboven al als "telden niets" staan,
  // niet nog eens.
  const microAlGemeld = microMetTelling.length === 0 && micro.length > 0;
  const soortVan = (a: ActieInfo) => volgorde.find((x) => (perSoort.get(x) ?? []).includes(a)) ?? "overig";
  const dood = dodeActies(ctx, inKolom.filter((a) => a.includeInConversionsMetric && a.status === "ENABLED" && !(microAlGemeld && soortVan(a) === "micro")));
  if (dood.acties.length > 0) {
    const isZwaar = (a: ActieInfo) => soortVan(a) === "aankoop" || isUaImport(a.type);
    const zwaar = dood.acties.filter((d) => isZwaar(d.actie));
    // De aankoopacties en UA-imports eerst (daar rust het oordeel op), daarna de rest.
    const volgordeDood = [...zwaar, ...dood.acties.filter((d) => !isZwaar(d.actie))];
    delen.push(`Dood in de kolom (geen enkele conversie in ${dood.bereik}, en geen recent conversieverzoek): ${namenLijst(volgordeDood.map((d) => `'${d.actie.name}' (${SOORT_LABEL[soortVan(d.actie)]}${isUaImport(d.actie.type) ? ", import uit Universal Analytics, dat geen gegevens meer verwerkt" : ""}; ${d.laatste})`), 8)}. ${zwaar.length > 0
      ? `${zwaar.length === 1 ? "Daarvan is er één een aankoopactie of UA-import" : `Daarvan zijn er ${zwaar.length} een aankoopactie of UA-import`}: die staan als doel in de kolom zonder iets te meten. Gaat zo'n oude tag weer vuren (een vergeten code op een pagina), dan telt een aankoop dubbel, en zolang hij stil is, lijkt de kolom op aankopen te sturen die hij niet ziet. `
      : ""}Zet ze op secundair of verwijder ze, zodat de kolom alleen telt wat er echt gemeten wordt.`);
    scores.push(zwaar.length > 0 ? "Onvoldoende" : "Voldoende");
  }
  // Conversiekwaliteit (jury 17 december 2026): een actie die als lead telt maar het BEGIN van een contact meet (een chat
  // die opent), is een micro-signaal. Vanaf een kwart van de conversies in het venster Onvoldoende.
  const begin = inKolom.filter((a) => !micro.includes(a) && isBeginSignaal({ name: a.name, ga4EventName: a.ga4EventName ?? null }));
  if (begin.length > 0) {
    const tBegin = begin.reduce((s2, a) => s2 + (telling.get(String(a.id))?.telling ?? 0), 0);
    const aandeel = vm && vm.totaalTelling > 0 ? tBegin / vm.totaalTelling : null;
    const welke = namenLijst(begin.map((a) => `${a.name}${a.ga4EventName ? ` (GA4-gebeurtenis '${a.ga4EventName}')` : ""}`));
    delen.push(`Kwaliteit: ${welke} ${begin.length === 1 ? "meet" : "meten"} het begin van een gesprek of formulier, niet een lead${aandeel != null ? `: ${eenDecimaal(tBegin)} van de ${eenDecimaal(vm!.totaalTelling)} conversies in ${ctx.venster.kort} (${Math.round(aandeel * 100)}%)` : ""}. Tel pas als lead wat contactgegevens of een vraag oplevert (een afgerond gesprek, een verstuurd formulier), en zet het begin op secundair.`);
    scores.push(aandeel != null && aandeel >= BEGIN_SIGNAAL_MAX_AANDEEL ? "Onvoldoende" : "Voldoende");
  }
  // Een lead en een verkoop uit een import, allebei in de kolom: mogelijk telt één klant twee keer. Niet uit de data te zien,
  // dus een vraag, geen vaststelling (jury 17 december 2026).
  const importAankoop = (perSoort.get("aankoop") ?? []).filter((a) => isImport(a.type));
  const importLead = (perSoort.get("lead") ?? []).filter((a) => isImport(a.type));
  if (importAankoop.length > 0 && importLead.length > 0) {
    delen.push(`Vraag aan de klant: komen ${namenLijst(importLead.map((a) => `'${a.name}'`), 2)} (lead) en ${namenLijst(importAankoop.map((a) => `'${a.name}'`), 2)} (verkoop) uit dezelfde import? Dan telt één klant in de conversiekolom als lead én als verkoop. Dat is uit de data niet te zien.`);
  }
  // De micro-acties die hierboven al gemeld zijn, tellen hier niet nog eens (review 17 december 2026: na "ze staan inmiddels
  // op secundair" volgde "de kolom telt vooral micro-acties ... stuur op de aankoopactie").
  const vmRest = vm && tMicro > 0 ? zonderMicroTelling(vm, tMicro) : vm;
  if (soortAccount(ctx) === "gemengd" && vmRest && vmRest.totaalTelling > 0 && vmRest.telling.aankoop / vmRest.totaalTelling < 0.5) {
    const welke = nietAankoopTekst(vmRest);
    const isLead = /^leads\/calls/.test(welke);
    const wie = bied ? `de campagnes die op conversies bieden (${Math.round(bied.aandeel * 100)}% van de kosten)` : "de campagnes die op conversies bieden";
    delen.push(`Het account verkoopt (er zijn aankoopacties met waarde), maar de kolom telt vooral ${isLead ? "leads en calls" : welke}: ${wie} sturen op ${isLead ? "leads" : "die acties"}, niet op verkopen. ${isLead ? "Bij telefonische verkoop kan dat bewust zijn; geef de leads dan een waarde die bij hun verkoopkans past, of stuur op de aankoopactie." : "Stuur op de aankoopactie, of geef die acties een waarde die bij hun verkoopkans past."}`);
    scores.push("Voldoende");
  }
  if (scores.includes("Onvoldoende")) return { score: "Onvoldoende", comments: delen.join(" "), confidence: "high" };
  if (scores.includes("Voldoende")) return { score: "Voldoende", comments: delen.join(" "), confidence: "medium" };
  return { score: "Goed", comments: delen.join(" "), confidence: vm ? "high" : "medium" };
}

/** De mix zonder de micro-telling die al gemeld is (hoogstens de micro-telling van de mix zelf). */
function zonderMicroTelling(mix: Mix, gemeld: number): Mix {
  const weg = Math.min(gemeld, mix.telling.micro);
  return { ...mix, telling: { ...mix.telling, micro: mix.telling.micro - weg }, totaalTelling: mix.totaalTelling - weg };
}

/**
 * #44: GA4-acties die alleen als secundaire actie tellen (als verhouding tegen de hoofdaankoopactie), en twee aankooptags op
 * hetzelfde moment (last_request_at, waarschijnlijk dubbel). Jury 17 december 2026, planpunt 7.
 */
function aankoopTagsBlok(ctx: AccountContext, detail: readonly ActieInfo[], ga4: readonly ActieInfo[]): { ga4SecTekst: string | null; dubbelTekst: string | null; dubbelInKolom: boolean; dubbelAantal: number } {
  // Een GA4-aankoopactie die alleen secundair telt: als verhouding tegen de hoofdaankoopactie in de kolom.
  const tv = actieTelling(ctx, inVenster(ctx));
  const signaal44 = waardeSignalen(detail, ctx.actieMaand ?? []);
  const isAankoop = (a: ActieInfo) => soortVanActie(a, signaal44.get(String(a.id)) ?? { perConversie: null, referentie: null }) === "aankoop";
  const hoofd = detail.filter((a) => a.includeInConversionsMetric && a.status === "ENABLED" && isAankoop(a) && (tv.get(String(a.id))?.telling ?? 0) > 0)
    .sort((a, b) => (tv.get(String(b.id))?.telling ?? 0) - (tv.get(String(a.id))?.telling ?? 0))[0] ?? null;
  const ga4Secundair = ga4.filter((a) => a.status === "ENABLED" && (tv.get(String(a.id))?.telling ?? 0) <= 0 && (tv.get(String(a.id))?.alle ?? 0) > 0);
  const ga4SecTekst = ga4Secundair.length > 0
    ? `GA4-acties die alleen als secundaire actie tellen (buiten de kolom) in ${ctx.venster.kort}: ${namenLijst(ga4Secundair.map((a) => {
      const alle = tv.get(String(a.id))!.alle!;
      const verhouding = hoofd && isAankoop(a) ? `, tegen ${eenDecimaal(tv.get(String(hoofd.id))!.telling)} van de hoofdaankoopactie '${hoofd.name}' (${Math.round((alle / tv.get(String(hoofd.id))!.telling) * 100)}%)` : "";
      return `${a.name}: ${eenDecimaal(alle)}${verhouding}`;
    }), 3)}`
    : null;
  // Een GA4-gat duiden (jury 17 december 2026, derde ronde: "51%" zonder conclusie, terwijl de ROAS van het account op de
  // Google Ads-telling rust).
  const ga4Aankoop = ga4Secundair.filter(isAankoop);
  const ga4Ratio = hoofd && ga4Aankoop.length > 0 ? Math.max(...ga4Aankoop.map((a) => tv.get(String(a.id))!.alle!)) / tv.get(String(hoofd.id))!.telling : null;
  // Tegen de EIGEN norm (jury 18 december 2026: "GA4 ziet maar ..." las toeschrijving als dekking, terwijl de verhouding
  // over twaalf maanden hoger lag en de maand erna weer op die norm). De verhouding per maand, met de mediaan.
  const norm = hoofd && ga4Aankoop.length > 0 ? ga4Norm(ctx, String(hoofd.id), ga4Aankoop.map((a) => String(a.id))) : null;
  const gatZin = ga4Ratio == null || ga4Ratio >= GA4_GAT_MAX
    ? ""
    : norm && norm.mediaan >= GA4_GAT_MAX && norm.maanden >= GA4_NORM_MIN_MAANDEN
      ? ` GA4 schrijft in ${ctx.venster.kort} ${Math.round(ga4Ratio * 100)}% van de aankopen toe die Google Ads telt, tegen normaal ~${Math.round(norm.mediaan * 100)}% (de mediaan over ${norm.maanden} maanden)${norm.erna ? `; ${norm.erna.maand} staat op ${Math.round(norm.erna.verhouding * 100)}%` : ""}. Het verschil zelf is toeschrijving (GA4 rekent een aankoop aan het laatste kanaal toe, Google Ads aan de advertentieklik), geen ontbrekende meting. De afwijking van de eigen norm is het signaal: ${norm.erna && norm.erna.verhouding >= norm.mediaan * 0.9 ? "die is de maand erna weer weg, dus waarschijnlijk een uitschieter (een actie, een ander kanaal dat meer toeschrijving kreeg)" : "kijk na of er in die maand iets aan de tags of de toestemmingsbanner veranderde"}.`
      : ` GA4 ziet maar ${Math.round(ga4Ratio * 100)}% van de aankopen die Google Ads telt${norm ? ` (normaal ~${Math.round(norm.mediaan * 100)}%, de mediaan over ${norm.maanden} maanden)` : ""}. Een verschil is normaal (toestemming, adblockers, een andere toeschrijving), maar onder ${Math.round(GA4_GAT_MAX * 100)}% is het te groot om alleen zo te verklaren: kijk na of de GA4-tag op elke bedankpagina vuurt en of de Google Ads-tag niet dubbel telt, en lees de ROAS van het account tot dan als bovengrens.`;
  // Twee aankooptags op hetzelfde moment (last_request_at): waarschijnlijk dubbel.
  const dubbel = dubbeleAankooptags(detail);
  const dubbelInKolom = dubbel.some(([a, b]) => a.includeInConversionsMetric && b.includeInConversionsMetric);
  // De tellingen erbij: alle conversies (ook buiten de kolom), anders de kolom. Een secundaire tweede tag die veel meer telt,
  // meet niet alleen dezelfde aankopen (review 17 december 2026: "telt dezelfde aankoop nog eens" bij bijna twee keer zoveel).
  const tel = (a: ActieInfo) => tv.get(String(a.id))?.alle ?? tv.get(String(a.id))?.telling ?? null;
  const paarTekst = ([a, b]: [ActieInfo, ActieInfo]) => {
    const kop = `'${a.name}' en '${b.name}' kregen hun laatste conversie op hetzelfde moment (${String(a.laatsteVerzoekOp).slice(0, 19)})`;
    const ta = tel(a), tb = tel(b);
    const tellingen = ta != null || tb != null ? ` (in ${ctx.venster.kort}: ${eenDecimaal(ta ?? 0)} en ${eenDecimaal(tb ?? 0)})` : "";
    if (a.includeInConversionsMetric && b.includeInConversionsMetric) return `${kop}; beide tellen in de conversiekolom, dus één aankoop telt er twee keer${tellingen}`;
    const [kolom, ander] = a.includeInConversionsMetric ? [a, b] : b.includeInConversionsMetric ? [b, a] : [null, b];
    const tk = kolom ? tel(kolom) : null, to = tel(ander);
    const factor = tk && to && tk > 0 ? to / tk : null;
    const wie = kolom ? `alleen '${kolom.name}' telt in de kolom (de biedingen tellen de aankoop één keer); '${ander.name}' telt erbuiten, bij alle conversies` : "geen van beide telt in de kolom";
    const verschil = factor != null && (factor > 1.25 || factor < 0.8)
      ? `: '${ander.name}' telt ${eenDecimaal(factor)} keer zoveel, dus hij meet niet alleen dezelfde aankopen (bijvoorbeeld ook een herladen bedankpagina)`
      : kolom ? ", en telt dezelfde aankopen nog eens" : "";
    return `${kop}; ${wie}${tellingen}${verschil}`;
  };
  const dubbelTekst = dubbel.length > 0
    ? `Mogelijk dubbele aankooptags: ${dubbel.map(paarTekst).join("; ")}. Controleer in Tag Assistant of het dezelfde aankoop is, en houd één tag.`
    : null;
  return { ga4SecTekst: ga4SecTekst ? `${ga4SecTekst}.${gatZin}`.replace(/\.$/, "") : null, dubbelTekst, dubbelInKolom, dubbelAantal: dubbel.length };
}

/** Vanaf dit deel van de conversies in het venster is een begin-signaal in de kolom Onvoldoende (#9). */
const BEGIN_SIGNAAL_MAX_AANDEEL = 0.25;

const STRATEGIE_NAAM: Record<string, string> = {
  MANUAL_CPC: "handmatige CPC", ENHANCED_CPC: "handmatige CPC (verbeterd)", TARGET_SPEND: "Klikken maximaliseren", MANUAL_CPM: "handmatige CPM",
  MANUAL_CPV: "handmatige CPV", TARGET_CPM: "doel-CPM", TARGET_IMPRESSION_SHARE: "doel-vertoningsaandeel", MAXIMIZE_CONVERSIONS: "Conversies maximaliseren",
  MAXIMIZE_CONVERSION_VALUE: "Conversiewaarde maximaliseren", TARGET_CPA: "doel-CPA", TARGET_ROAS: "doel-ROAS",
};

/**
 * #9: welk deel van de kosten in het venster op een conversiestrategie biedt. Alleen die campagnes laten de conversiekolom
 * het bieden sturen; handmatige CPC en Klikken maximaliseren niet. null zonder kosten. Een campagne die nu niet meer
 * ingeschakeld is, telt met de strategie uit haar laatste metadatarij (review 17 december 2026, punt 4: haar kosten in het
 * venster stonden onder "niet meer ingeschakeld ... daar sturen de conversieacties het bieden niet", terwijl ze toen op
 * conversies bood); alleen een campagne zonder enige metadata staat apart. De strategie is die bij de laatste sync waarin
 * de campagne meekwam, niet die van het venster: een wissel binnen het venster is hier niet te zien (dat staat erbij).
 */
function biedAandeel(ctx: AccountContext): { aandeel: number; tekst: string } | null {
  const strat = new Map([...(ctx.nietMeerIngeschakeld ?? []), ...ctx.campaigns].map((c) => [c.campaign_name, c.bidding_strategy]));
  let op = 0, onbekend = 0, totaal = 0;
  const anders = new Map<string, number>();
  for (const r of ctx.campaignMonthly) {
    const k = Number(r.cost) || 0;
    if (!(k > 0)) continue;
    totaal += k;
    const st = strat.get(r.campaign_name);
    if (!st) onbekend += k;
    else if (CONVERSIESTRATEGIEEN.has(st)) op += k;
    else anders.set(st, (anders.get(st) ?? 0) + k);
  }
  if (totaal <= 0) return null;
  const pct = (x: number) => `${Math.round((x / totaal) * 100)}%`;
  const rest = [...anders].sort((a, b) => b[1] - a[1]).map(([st, k]) => `${STRATEGIE_NAAM[st] ?? st} ${pct(k)}`);
  // Een campagne zonder metadata staat nu niet meer aan en haar strategie is onbekend: dan geen bewering over wat de
  // conversieacties daar stuurden, en dezelfde woorden als #11 (jury 17 december 2026, derde ronde: #9 zei over die 7%
  // "daar sturen de conversieacties het bieden niet", #11 "zat op campagnes die nu niet meer aan staan").
  const onbekendZin = onbekend > 0 ? `${pct(onbekend)} zat op ${NIET_MEER_AAN} (hun strategie is niet bekend)` : "";
  const tekst = op >= totaal - 0.005
    ? `Alle kosten in ${ctx.venster.kort} staan op campagnes die op conversies bieden.`
    : rest.length === 0
      ? `Op conversies (doel-CPA/-ROAS, conversies of waarde maximaliseren) biedt ${pct(op)} van de kosten in ${ctx.venster.kort}; de overige ${onbekendZin}.`
      : `Op conversies (doel-CPA/-ROAS, conversies of waarde maximaliseren) biedt ${pct(op)} van de kosten in ${ctx.venster.kort}; ${onbekendZin ? "verder" : "de rest"} staat op ${rest.join(", ")}: daar sturen de conversieacties het bieden niet${onbekendZin ? `; ${onbekendZin}` : ""}.`;
  return { aandeel: op / totaal, tekst: `${tekst} (Strategie per campagne volgens de laatste sync waarin ze meekwam; een wissel binnen ${ctx.venster.kort} is daarin niet te zien.)` };
}

/**
 * #10: werken de acties? Een meetbreuk (een actie die begint, stopt of een lege offline import, conversiemix.ts)
 * is Onvoldoende; een actie in de kolom die in twaalf maanden niets telde is Voldoende.
 */
function conversieWerking(ctx: AccountContext, detail: readonly ActieInfo[]): Oordeel {
  const ingeschakeld = detail.filter((a) => a.status === "ENABLED");
  const inKolom = ingeschakeld.filter((a) => a.includeInConversionsMetric);
  const delen = [`${ingeschakeld.length} ingeschakelde conversieactie(s), waarvan ${inKolom.length} in de conversiekolom.`];
  const heeftReeks = (ctx.actieMaand ?? []).length > 0;
  if (!heeftReeks) {
    delen.push("Er zijn geen cijfers per actie gesynchroniseerd; of de acties werken, is niet te toetsen.");
    return { score: "Niet beoordeeld", comments: delen.join(" "), confidence: "low" };
  }
  const meet = meetcontroleVan(ctx);
  // Met te weinig maanden zegt een lege maand niets (review 11 december: #10 nam de breuken over terwijl #50
  // "te weinig maanden" zei); de meetcontrole geeft dan ook geen breuken.
  if (meet.cijfers.maanden12 < MEETCONTROLE_MIN_MAANDEN) {
    delen.push(`Pas ${meet.cijfers.maanden12} volle maand(en) met accountcijfers: of een actie begint of stopt, is pas vanaf ${MEETCONTROLE_MIN_MAANDEN} maanden te toetsen.`);
    return { score: "Niet beoordeeld", comments: delen.join(" "), confidence: "low" };
  }
  const stoppen = meet.meetbreuken.filter((b) => b.stopt);
  // Uit de kolom gehaald maar als secundaire actie doorgeteld (all_conversions): geen kapotte meting (review 12 december
  // 2026: een GA4-belactie heette "telt niets meer sinds februari").
  const uitKolom = meet.meetbreuken.filter((b) => !b.stopt && b.uitKolom);
  const beginnen = meet.meetbreuken.filter((b) => !b.stopt && !b.uitKolom);
  const t12 = actieTelling(ctx, in12(ctx));
  const dood = inKolom.filter((a) => (t12.get(String(a.id))?.telling ?? 0) <= 0 && (t12.get(String(a.id))?.waarde ?? 0) <= 0);
  // Ingeschakelde acties die in 24 maanden NOOIT iets telden, ook niet als secundaire actie (all_conversions). De
  // lokale acties van Google (GOOGLE_HOSTED) staan niet per campagne in de tabel en tellen hier niet mee.
  const doodIds = new Set(dood.map((a) => String(a.id)));
  const nooit = (nooitGeteld(ingeschakeld, ctx.actieMaand ?? []) ?? [])
    .filter((a) => !doodIds.has(String(a.id)) && String(a.origin ?? "").toUpperCase() !== "GOOGLE_HOSTED" && String(a.type ?? "").toUpperCase() !== "GOOGLE_HOSTED");
  const nooitZin = nooit.length > 0
    ? `Ingeschakeld, maar in 24 maanden nooit één conversie, ook niet als secundaire: ${namenLijst(nooit.map((a) => `${a.name} (${SOORT_LABEL[soortVanActie(a)]}${isImport(a.type) ? ", import" : ""})`))}. ${nooit.some((a) => isImport(a.type)) ? "Een import die nooit iets aanlevert, is een koppeling die niet loopt: activeer hem en stuur op een gekwalificeerde lead of verkoop, of ruim de actie op." : "Controleer de tag, of ruim de actie op."}`
    : null;
  const imports = inKolom.filter((a) => isImport(a.type));
  if (imports.length > 0) delen.push(`Offline import in de kolom: ${namenLijst(imports.map((a) => a.name))}.`);
  if (beginnen.length > 0) delen.push(`Erbij gekomen en daarna geteld (geen fout, wel een voorbehoud bij vergelijkingen): ${beginnen.map((b) => b.tekst).join("; ")}.`);
  // Nergens "geen meetfout" (planpunt 3, jury 17 december 2026): de actie werkt, maar de kolom telt hem niet meer.
  if (uitKolom.length > 0) delen.push(`Uit de conversiekolom gehaald (de actie werkt en telt door als secundaire conversie, maar de kolom telt hem niet meer: een meetbreuk in de conversies, vergelijk geen maanden over die grens): ${uitKolom.map((b) => b.tekst).join("; ")}.`);
  if (stoppen.length > 0) {
    delen.push(`Werkt niet naar behoren: ${stoppen.map((b) => b.tekst).join("; ")}.`);
    if (dood.length > 0) delen.push(`In de kolom zonder enige conversie in 12 maanden: ${namenLijst(dood.map((a) => a.name))}.`);
    if (nooitZin) delen.push(nooitZin);
    return { score: "Onvoldoende", comments: delen.join(" "), confidence: "high" };
  }
  if (dood.length > 0 || nooitZin) {
    if (dood.length > 0) delen.push(`In de kolom zonder enige conversie in 12 maanden: ${namenLijst(dood.map((a) => a.name))}. Controleer of de tag of de import nog loopt, of haal ze uit de kolom.`);
    if (nooitZin) delen.push(nooitZin);
    return { score: "Voldoende", comments: delen.join(" "), confidence: "medium" };
  }
  // Wat de kolom zelf deed (micro-acties, een actie die na het venster uit de kolom ging, een niveausprong) staat in #50;
  // dan hier geen "geen meetbreuk" (review 17 december 2026).
  const kolomSignaal = (meet.microInKolom?.length ?? 0) + (meet.kolomUit?.length ?? 0) + (meet.niveausprongen?.length ?? 0) + (meet.campagneDoelen?.length ?? 0) > 0;
  delen.push(beginnen.length > 0 || uitKolom.length > 0
    ? "Geen actie die stopt."
    : kolomSignaal
      ? "Elke actie in de kolom telde over de laatste 12 maanden zonder te beginnen of te stoppen; wat de conversiekolom zelf veranderde (acties erin of eruit), staat bij #50."
      : "Geen meetbreuk: elke actie in de kolom telde over de laatste 12 maanden zonder te beginnen of te stoppen.");
  return { score: "Goed", comments: delen.join(" "), confidence: "medium" };
}

// ── Budget (#12) ──

/** Minimaal zoveel keer de account-CPA aan kosten voordat een ROAS van één campagne iets zegt (BEWIJS_FACTOR_NUL). */
const ROAS_MIN_KOSTEN_FACTOR = BEWIJS_FACTOR_NUL;

/**
 * #12: campagnes die vertoningsaandeel verliezen door budget, zwaarste eerst, met het rendement per campagne. Meer
 * budget alleen voor wat aantoonbaar rendeert; "verlies" alleen met bewijs (review 11 december 2026):
 *   - CPA: boven DREMPELS.verliesCpaFactor x de account-CPA (of nul conversies) EN bewijsZonderOpbrengst tegen de
 *     account-CPA (bij nul conversies vanaf ~3x de CPA aan kosten). Een campagne met AU$23 en 0 conversies is
 *     daarmee "te weinig volume", geen verlies.
 *   - ROAS: alleen in een webshop (niet gemengd of lead: de waarde is daar vooral chats van US$20), alleen als de
 *     waardemeting in de venstermaand compleet is (geen actie die stopt, #50), en vanaf ROAS_MIN_KOSTEN_FACTOR x de
 *     account-CPA aan kosten. Verlies is een ROAS onder 1 (of nul conversies met bewijs): dan dekt de waarde de
 *     advertentiekosten niet, bij elke marge. Een ROAS van minstens 1 onder DREMPELS.verliesRoasFactor x de account-ROAS
 *     is "onder het accountrendement" (verlies hangt dan van de marge af; jury 17 december 2026), daarboven en onder het
 *     account "onder het account, niet ver" (review 17 december 2026).
 * Het bedrag voor de top 5: op het CPA-pad de kosten BOVEN de CPA-lat (kosten min conversies x de account-CPA), op het
 * ROAS-pad de kosten min de conversiewaarde; nooit de totale kosten.
 *
 * Review 12 december 2026: in een account dat verkoopt, met een verkoopwaarde die in de venstermaand niet compleet is
 * (een aankoopactie die stopte, #50), zegt de CPA per lead niets over winst of verlies. Twee campagnes kregen "bewezen
 * verlies" op de lead-CPA van november, terwijl hun telefonische verkopen in de maanden met meting een ROAS boven 1
 * gaven. Dan geen "verlies" en geen "rendabel", wel de verkoopwaarde per campagne uit de maanden met meting. En
 * "rendabel" krijgt dezelfde volumelat als verlies (kosten van minstens ROAS_MIN_KOSTEN_FACTOR x de account-CPA): een
 * campagne met een handvol leads heette "rendabel genoeg voor meer budget".
 */
function budgetOordeel(ctx: AccountContext): Oordeel {
  const isData = ctx.impressionShare;
  const kandidaten = budgetKandidaten(ctx);
  // Levert het account niet meer (#51, jury 18 december 2026), dan geen budget- of doeladvies: eerst de levering herstellen.
  const stil = leveringVan(ctx)?.stil ?? null;
  const stilZin = stil
    ? `Eerst de levering herstellen: het account levert sinds ${datumTekst(stil.sinds)} niets meer (zie #51). Zolang niets levert, geen budget- of doeladvies: het budgetverlies en het rendement van ${ctx.venster.kort} zeggen niets over wat meer of minder budget of een ander doel nu doet.`
    : null;
  const seizoen = seizoenZin(ctx);
  if (isData.length === 0 && kandidaten.length === 0) return stilZin ? { score: "Voldoende", comments: [stilZin, seizoen].filter(Boolean).join(" "), confidence: "low" } : { score: "Niet beoordeeld", comments: "Geen impression share data beschikbaar.", confidence: "low" };
  if (kandidaten.length === 0) {
    const geen = `Geen campagnes met >${IS_LOSS_ALARM_PCT}% vertoningsaandeel verlies door budget, en Google meldt bij geen ingeschakelde campagne een budgetbeperking.`;
    return stilZin ? { score: "Voldoende", comments: [stilZin, geen, seizoen].filter(Boolean).join(" "), confidence: "low" } : { score: "Goed", comments: [geen, seizoen].filter(Boolean).join(" "), confidence: "high" };
  }

  const acc = vensterAccount(ctx);
  const accCpa = safeDiv(acc.kosten, acc.conversies);
  const accRoas = safeDiv(acc.waarde, acc.kosten);
  const meet = meetcontroleVan(ctx);
  const venster = ctx.venster.maand;
  // Een aankoopactie die stopte, mist in de venstermaand: dan is de waarde van die maand niet compleet. (Een micro-actie
  // die stopt, raakt de verkoopwaarde niet.)
  const waardeCompleet = !meet.meetbreuken.some((b) => b.stopt && b.soort === "aankoop" && venster && b.stopt < venster);
  const roasTelt = isEcommerce(ctx) && soortAccount(ctx) !== "gemengd" && soortAccount(ctx) !== "lead" && waardeCompleet && accRoas != null && accRoas > 0;
  // Een account dat verkoopt en vooral leads telt (gemengd): de CPA per lead zegt niets over winst of verlies. Staat er een
  // aankoopactie IN de conversiekolom en is de verkoopwaarde in het venster compleet, dan wordt de verkoop-ROAS per campagne
  // (in de maanden met meting) beoordeeld tegen die van het account, met het aantal verkopen als voorbehoud (jury 17
  // december 2026: de verkoop-ROAS per campagne stond er, maar het oordeel was "niet te beoordelen", en de tekst zei dat de
  // verkopen "apart binnenkomen" terwijl de verkoopactie in de kolom telt). Ronde op de echte data na 12 december: met
  // een complete november kreeg een campagne "bewezen verlies" op de lead-CPA met een verkoop-ROAS boven 1 ernaast; op de
  // lead-CPA komt daarom nooit een verlies- of rendabel-oordeel.
  const soort = soortAccount(ctx);
  const t12 = actieTelling(ctx, in12(ctx));
  const aankoopInKolom = (ctx.conversieDetail ?? []).some((a) => a.status === "ENABLED" && a.includeInConversionsMetric && soortVanActie(a, (t12.get(String(a.id))?.waarde ?? 0) > 0) === "aankoop");
  const verkoop = isEcommerce(ctx) && soort === "gemengd" ? verkoopPerCampagne(ctx, meet.meetbreuken, kandidaten.map((c) => c.naam)) : null;
  const verkoopOordeel = verkoop && waardeCompleet && aankoopInKolom && verkoop.accountRoas != null && verkoop.accountRoas > 0 ? verkoop : null;
  const rendementOnbekend = isEcommerce(ctx) && (!waardeCompleet || (soort === "gemengd" && !verkoopOordeel));
  const waaromOnbekend = !waardeCompleet
    ? `de verkoopwaarde in ${ctx.venster.kort} is niet compleet (#50), en de CPA per lead zegt dan niets over rendement`
    : !aankoopInKolom
      ? "de conversiekolom telt vooral leads en calls en geen aankoopactie (die staat hooguit ter observatie): de CPA per lead zegt niets over rendement"
      : "de conversiekolom telt vooral leads en calls, en de verkoopwaarde per campagne is niet te lezen: de CPA per lead zegt niets over rendement";
  const woorden = nietAankoopWoorden(ctx);
  /** Bij handmatige CPC met budgetbeperking eerst een lager bod (jury 17 december 2026, derde ronde). */
  const handmatigZin = (rs: ReadonlyArray<{ naam: string; stand: { meta: AccountContext["campaigns"][number] | null } }>) => {
    const h = rs.filter((r) => r.stand.meta && (r.stand.meta.bidding_strategy === "MANUAL_CPC" || r.stand.meta.bidding_strategy === "ENHANCED_CPC"));
    return h.length > 0 ? ` Bij handmatige CPC (${namenLijst(h.map((r) => r.naam), 3)}) eerst een lagere max. CPC proberen: met hetzelfde budget komen er dan meer klikken binnen, zonder extra kosten.` : "";
  };
  const rijen = kandidaten.map((k) => {
    const c = { campaign_name: k.naam };
    const cijfers = campagneCijfers(ctx, c.campaign_name);
    const cpa = cijfers && cijfers.conversies > 0 ? cijfers.kosten / cijfers.conversies : null;
    const roas = cijfers && cijfers.waarde != null && cijfers.kosten > 0 ? cijfers.waarde / cijfers.kosten : null;
    const pct = Math.round((k.budgetLost ?? 0) * 100);
    const stand = budgetStand(ctx, k, cijfers?.kosten ?? null);
    const rankDeel = k.rankLost != null ? `, ${Math.round(k.rankLost * 100)}% door ranking${k.meta?.campaign_type === "PERFORMANCE_MAX" ? " (alleen het zoekdeel)" : ""}` : "";
    const kop = k.viaStatus
      ? `${c.campaign_name} (Google meldt nu budgetbeperking${k.budgetLost != null ? `; in ${ctx.venster.kort} ${pct}% verlies door budget${rankDeel}` : ""}${stand.budgetTekst}`
      : `${c.campaign_name} (${pct}% verlies door budget${rankDeel}${stand.budgetTekst}`;
    if (verkoopOordeel) {
      const v = verkoopOordeel.rijen.find((r) => r.naam === c.campaign_name) ?? null;
      // Het account over precies de maanden van de campagne (jury 17 december 2026, derde ronde: ongelijke periodes).
      const acc = v?.accountRoas ?? verkoopOordeel.accountRoas!;
      // Het doel getoetst op de laatste maanden met verkoopmeting, niet op twaalf (jury 17 december 2026, derde ronde).
      const lek = merkLekVan(ctx, k);
      const rem = lek ? null : remVan(ctx, k, { roas: v ? v.recent.roas : null, cpa, bereik: v ? v.recent.bereik : ctx.venster.kort }, stand);
      const geblokt = stand.verlaagd || stand.rankZwaarder || stand.nuUit || stand.onderbenut || rem != null || lek != null || !!stil;
      const genoeg = !!v && v.verkopen >= VERKOOP_MIN_OORDEEL;
      // Boven het account EN boven een ROAS van 1 (de verkoopwaarde dekt minstens de advertentiekosten): een campagne boven
      // een account dat zijn advertentiekosten niet eens terugverdient, is geen kandidaat. Een ROAS van 1 is GEEN break-even:
      // inkoop en marge zitten er niet in (review 17 december 2026, punt 2); de tekst vraagt naar de marge.
      const rendabel = genoeg && v!.roas >= acc && v!.roas >= 1 && !geblokt;
      const onder = genoeg && v!.roas < acc * DREMPELS.verliesRoasFactor;
      // Alleen met genoeg verkopen: een campagne met "nog geen oordeel" krijgt geen bodadvies op datzelfde rendement (review
      // 17 december 2026: twee verkopen stonden tegelijk onder "nog geen oordeel" en "eerst het bod"). En het bod stuurt hier
      // op de verkopen, niet op een CPA per lead.
      const bod = genoeg && v!.roas < acc ? bodAdvies(k.meta, v!.roas, { opVerkoop: true }) : null;
      const periode = v && deelVanMaanden(verkoopOordeel, v) ? ` in ${eigenPeriode(verkoopOordeel, v)}, account in dezelfde maanden ${formatRoas(acc)}` : "";
      // De CPA over dezelfde maanden als de ROAS, met een eigen label (jury 18 december 2026: "CPA per lead" was de kost per
      // conversie inclusief de verkopen, over de venstermaand, naast een ROAS over vijf maanden).
      const kolomCpa = v ? kolomCpaIn(ctx, c.campaign_name, v.eigenMaanden) : null;
      const rendement = v ? `verkoop-ROAS ${formatRoas(v.roas)} uit ${eenDecimaal(v.verkopen)} verkopen${periode}${kolomCpa != null ? `; CPA ${woorden.kolom} ${bedrag(ctx, kolomCpa)} over ${v.eigenBereik}` : ""}` : "geen verkoopcijfers";
      return { naam: c.campaign_name, pct, cijfers, verlies: false, onderRendement: false, tussen: false, rendabel, belovend: false, geenGroei: null as string | null, teruggedraaid: null as string | null, onder, genoeg, boven: 0, stand, bod, rem, lek, verkopen: v?.verkopen ?? null, kansRoas: v ? v.roas : null, tekst: `${kop}; ${rendement})` };
    }
    const lek = merkLekVan(ctx, k);
    const rem = lek ? null : remVan(ctx, k, { roas: roasTelt ? roas : null, cpa, bereik: ctx.venster.kort }, stand);
    const geblokt = stand.verlaagd || stand.rankZwaarder || stand.nuUit || stand.onderbenut || rem != null || lek != null || !!stil;
    const bewijs = !!cijfers && accCpa != null && bewijsZonderOpbrengst({ kosten: cijfers.kosten, conversies: cijfers.conversies, referentieCpa: accCpa }, DREMPELS.bewijsMaxKans).oordeel === "bewijs";
    const boveLat = !!cijfers && accCpa != null && (cijfers.conversies === 0 || (cpa != null && cpa > accCpa * DREMPELS.verliesCpaFactor));
    // In een account waar de ROAS telt, is de CPA niet de maat: een campagne met dure producten heeft een hoge CPA en een
    // goede ROAS (jury 17 december 2026: "bewezen verlies" bij een ROAS van ongeveer 3). Daar alleen de ROAS.
    const verliesCpa = !roasTelt && boveLat && bewijs;
    const genoegVolume = !!cijfers && accCpa != null && cijfers.kosten >= accCpa * ROAS_MIN_KOSTEN_FACTOR;
    // Op het ROAS-pad hangt "verlies" van de marge af zolang de ROAS minstens 1 is (een ROAS van 3 kan winst of verlies
    // zijn): dan "onder het accountrendement". Onder een ROAS van 1 dekt de waarde de advertentiekosten niet eens: dat is
    // verlies bij elke marge (review 17 december 2026: een campagne met ROAS 0 en duizenden kosten kreeg "hangt van de marge
    // af" en geen bedrag). Nul conversies telt alleen met bewijs tegen de account-CPA, zoals op het CPA-pad.
    const verliesRoas = !!cijfers && roasTelt && (cijfers.conversies === 0
      ? bewijs && (cijfers.waarde ?? 0) < cijfers.kosten
      : roas != null && genoegVolume && roas < 1);
    const onderRendement = !!cijfers && roasTelt && !verliesRoas && roas != null && genoegVolume && roas < accRoas! * DREMPELS.verliesRoasFactor;
    const verlies = !rendementOnbekend && (verliesCpa || verliesRoas);
    const doel = k.meta && doelStand(k.meta) === "met_doel" ? Number(k.meta.bidding_strategy_target ?? 0) : 0;
    const doelSoort = k.meta && (k.meta.bidding_strategy === "TARGET_ROAS" || k.meta.bidding_strategy === "MAXIMIZE_CONVERSION_VALUE") ? "roas" : "cpa";
    // Meer budget alleen op of boven het rendement van het account, of op of boven het eigen doel (jury 17 december 2026).
    const goedRendement = roasTelt
      ? roas != null && (roas >= accRoas! || (doelSoort === "roas" && doel > 0 && roas >= doel))
      : cpa != null && accCpa != null && (cpa <= accCpa || (doelSoort === "cpa" && doel > 0 && cpa <= doel));
    const rendabel = !rendementOnbekend && !!cijfers && genoegVolume && !verlies && !onderRendement && cijfers.conversies > 0 && goedRendement && !geblokt;
    // Goed rendement, maar te weinig volume voor een hard oordeel, en Google raadt een hoger budget aan: stapsgewijs. Alleen als
    // de maand vóór het venster en de lopende maand het bevestigen (jury 19 december 2026: "verhoog" op één goede maand, met
    // een lopende maand ver onder het account en een verhoging die al was teruggedraaid).
    const kandidaatBelovend = !rendabel && !rendementOnbekend && !!cijfers && !genoegVolume && cijfers.conversies > 0 && goedRendement && !geblokt && stand.aanbevolenHoger;
    const rondom = kandidaatBelovend && roasTelt ? groeiRondomVenster(ctx, c.campaign_name, accRoas!) : null;
    const belovend = kandidaatBelovend && !rondom?.zwak;
    const geenGroei = kandidaatBelovend && rondom?.zwak ? rondom.tekst : null;
    const onderAccount = roasTelt ? roas != null && roas < accRoas! : cpa != null && accCpa != null && cpa > accCpa;
    // Genoeg volume, rendement bekend en onder het account, maar niet zo ver dat het "onder het accountrendement" of verlies
    // is: dat is een oordeel, geen "nog niet te beoordelen" (review 17 december 2026).
    const tussen = !rendementOnbekend && genoegVolume && !!cijfers && cijfers.conversies > 0 && !verlies && !onderRendement && !goedRendement && onderAccount && !(!roasTelt && boveLat) && !geblokt;
    const bod = !rendementOnbekend && onderAccount ? bodAdvies(k.meta, roasTelt ? roas : null, { zonderConversies: !!cijfers && cijfers.conversies === 0 }) : null;
    // Het bedrag: op het CPA-pad de kosten boven de CPA-lat, op het ROAS-pad de kosten die de waarde niet terugverdient.
    const boven = !verlies || !cijfers
      ? 0
      : verliesRoas
        ? Math.max(0, cijfers.kosten - (cijfers.waarde ?? 0))
        : accCpa != null ? Math.max(0, cijfers.kosten - cijfers.conversies * accCpa) : 0;
    const rendement = !cijfers
      ? "geen campagnecijfers"
      : [cpa != null ? `CPA ${bedrag(ctx, cpa)}` : `${bedrag(ctx, cijfers.kosten)} kosten, 0 conversies`, roasTelt && roas != null ? `ROAS ${formatRoas(roas)}` : null].filter(Boolean).join(", ");
    return { kansRoas: roasTelt ? roas : null, naam: c.campaign_name, pct, cijfers, verlies, onderRendement, tussen, rendabel, belovend, geenGroei, teruggedraaid: belovend ? rondom?.teruggedraaid ?? null : null, onder: false, genoeg: true, boven, stand, bod, rem, lek, verkopen: null as number | null, tekst: `${kop}; ${rendement})` };
  });
  const MAX = 5;
  const viaIs = rijen.filter((r) => !kandidaten.find((k) => k.naam === r.naam)!.viaStatus);
  const viaStatus = rijen.filter((r) => kandidaten.find((k) => k.naam === r.naam)!.viaStatus);
  const lijst = (rs: typeof rijen) => `${rs.slice(0, MAX).map((r) => r.tekst).join(", ")}${rs.length > MAX ? ` (+${rs.length - MAX} meer)` : ""}`;
  const kop = [
    viaIs.length > 0 ? `${viaIs.length} campagne(s) verliezen meer dan ${IS_LOSS_ALARM_PCT}% vertoningsaandeel door budget, zwaarste eerst: ${lijst(viaIs)}.` : `Geen campagne verloor in ${ctx.venster.kort} meer dan ${IS_LOSS_ALARM_PCT}% vertoningsaandeel door budget.`,
    viaStatus.length > 0 ? `Daarnaast meldt Google nu een budgetbeperking (ook PMax, waar het vertoningsaandeel alleen het zoekdeel dekt): ${lijst(viaStatus)}.` : "",
  ].filter(Boolean).join(" ");
  const lat = roasTelt
    ? "ROAS onder 1; de conversiewaarde dekt de advertentiekosten niet, bij elke marge"
    : accCpa != null
      ? `CPA aantoonbaar boven ${eenDecimaal(DREMPELS.verliesCpaFactor)}x de account-CPA (${bedrag(ctx, accCpa)} in ${ctx.venster.kort})`
      : "geen account-CPA";
  const zonderRoas = !roasTelt && isEcommerce(ctx) && !verkoopOordeel
    ? ` ROAS per campagne telt hier niet mee: ${!waardeCompleet ? "de waardemeting in de venstermaand is niet compleet (#50)" : "de conversiekolom telt vooral geen aankopen"}.`
    : "";
  const gemetenData = rendementOnbekend ? (verkoop ?? verkoopPerCampagne(ctx, meet.meetbreuken, rijen.map((r) => r.naam))) : null;
  const gemeten = gemetenData ? verkoopTekst(ctx, gemetenData) : null;
  const verlies = rijen.filter((r) => r.verlies);
  const onderRendement = rijen.filter((r) => r.onderRendement && !r.verlies);
  const rendabel = rijen.filter((r) => r.rendabel);
  const belovend = rijen.filter((r) => r.belovend);
  const tussenAccount = rijen.filter((r) => r.tussen);
  const opzij = (r: (typeof rijen)[number]) => r.stand.verlaagd || r.stand.rankZwaarder || r.stand.nuUit || r.stand.onderbenut || r.rem != null || r.lek != null;
  // Het rendementsoordeel blijft staan bij een budget dat nu niet opgemaakt wordt (dat is een tweede reden, geen andere).
  const opzijRendement = (r: (typeof rijen)[number]) => r.stand.verlaagd || r.stand.rankZwaarder || r.stand.nuUit || r.rem != null || r.lek != null;
  const onzeker = rijen.filter((r) => !r.verlies && !r.rendabel && !r.belovend && !r.geenGroei && !r.onderRendement && !r.tussen && !opzij(r));
  const geenGroei = rijen.filter((r) => r.geenGroei);
  const boven = verlies.reduce((s, r) => s + r.boven, 0);
  const geld = boven > 0 ? { bedrag: boven, actie: `Geen extra budget voor ${verlies.length} campagne(s) met bewezen verlies; eerst rendement (${bedrag(ctx, boven)} ${roasTelt ? "kosten die de conversiewaarde niet terugverdiende" : "kosten boven de CPA-lat"} in ${ctx.venster.kort})` } : undefined;
  const delen = [kop];
  // Stilval: de lijst van de kandidaten en de verkoopcijfers als feit, maar geen advies.
  if (stilZin) {
    const feiten = verkoopOordeel ? verkoopTekst(ctx, verkoopOordeel) : gemeten;
    return { score: "Voldoende", comments: [stilZin, kop, feiten, seizoen].filter(Boolean).join(" "), confidence: "low" };
  }
  const standZinnen = () => {
    // Eerst het lek in een merkcampagne, dan het budget, pas daarna het doel (jury 18 december 2026).
    const lekken = rijen.filter((r) => r.lek);
    if (lekken.length > 0) delen.push(`Eerst het lek in de merkcampagne dichten, dan het budget, pas daarna het doel: ${lekken.map((r) => r.lek!.tekst).join(" ")}`);
    const verlaagd = rijen.filter((r) => r.stand.verlaagd && !r.lek && !r.stand.splitsing);
    if (verlaagd.length > 0) delen.push(`Budget al verlaagd, geen advies om te verhogen: ${verlaagd.slice(0, 3).map((r) => `${r.naam} (nu ${r.stand.nuTekst} per dag, in ${ctx.venster.kort} gemiddeld ${r.stand.besteedTekst} per dag besteed)`).join(", ")}. Het budgetverlies in het venster komt uit de tijd vóór de verlaging; beoordeel de campagne opnieuw na een maand op het nieuwe budget.`);
    const groepOmlaag = rijen.filter((r) => r.stand.verlaagd && r.stand.splitsing);
    if (groepOmlaag.length > 0) delen.push(`Gesplitst, en ook samen lager dan de besteding: ${groepOmlaag.slice(0, 3).map((r) => `${r.naam} met ${namenLijst(r.stand.splitsing!.naar.map((n) => n.naam), 3)} (samen nu ${r.stand.groepTekst} per dag, in ${ctx.venster.kort} gemiddeld ${r.stand.besteedTekst} per dag besteed)`).join(", ")}. Geen advies om te verhogen; beoordeel de groep opnieuw na een maand.`);
    // De rem is ranking of het doel, niet het budget: per campagne de hendel die dan wel helpt (jury 17 december 2026, derde
    // ronde: "meer budget" bij een merkcampagne die haar doel-ROAS ruim haalde en 26% op ranking verloor, en bij een PMax
    // die 57% op ranking verloor geen advies om het doel te verlagen).
    const rank = rijen.filter((r) => (r.stand.rankZwaarder || r.rem != null) && !r.stand.verlaagd && !r.stand.nuUit && !r.lek);
    if (rank.length > 0) delen.push(`De rem is ranking of het eigen doel, niet het budget; meer budget helpt daar weinig: ${rank.slice(0, 3).map((r) => `${r.naam} (budget ${r.pct}%, ranking ${r.stand.rankPct}%): ${r.rem ?? rankAdvies(r.stand.meta, kandidaten.find((k) => k.naam === r.naam)?.viaStatus ?? false)}`).join("; ")}.`);
    // Het venster wees op ranking, de stand van nu op het budget (jury 19 december 2026): beide maanden, en het budget telt.
    const nuBudget = rijen.filter((r) => r.stand.nuBudgetRem && !r.stand.verlaagd && !r.stand.nuUit && !r.lek);
    if (nuBudget.length > 0) delen.push(`Nu is het budget de rem, niet de ranking (de stand van nu weegt zwaarder dan ${ctx.venster.kort}): ${nuBudget.slice(0, 3).map((r) => { const n = r.stand.nuBudgetRem!; return `${r.naam}: in ${maandNaam(n.maand)} tot nu (${getal(n.leverdagen)} dagen met levering) ${Math.round(n.budgetLost * 100)}% verlies door budget en ${Math.round((n.rankLost ?? 0) * 100)}% door ranking${r.stand.benutting != null ? `, benutting ${Math.round(r.stand.benutting * 100)}% van het dagbudget` : ""}; in ${ctx.venster.kort} ${r.pct}% door budget en ${r.stand.rankPct}% door ranking${r.stand.nuTekst ? `; budget nu ${r.stand.nuTekst} per dag${r.stand.aanbevolenTekst ? `, aanbevolen ${r.stand.aanbevolenTekst}` : ""}` : ""}`; }).join("; ")}. Meer budget is hier de hendel, als het rendement het draagt (zie de verkopen of het rendement hierboven).`);
    const onderbenut = rijen.filter((r) => r.stand.onderbenut && !r.stand.verlaagd && !r.stand.nuUit && !rank.includes(r) && !r.lek);
    if (onderbenut.length > 0) delen.push(`Het budget van nu wordt niet opgemaakt (stand van nu, niet over ${ctx.venster.kort}): ${onderbenut.slice(0, 3).map((r) => `${r.naam} (benutting ${Math.round((r.stand.benutting ?? 0) * 100)}% van het dagbudget in ${r.stand.benuttingMaand})`).join(", ")}. Meer budget verandert dan niets; kijk eerst naar ranking, doel en zoekwoorden.`);
    const uit = rijen.filter((r) => r.stand.nuUit);
    if (uit.length > 0) delen.push(`Inmiddels niet meer ingeschakeld, geen advies: ${namenLijst(uit.map((r) => r.naam), 3)}.`);
    const bod = rijen.filter((r) => r.bod && !r.stand.nuUit && r.rem == null && !r.lek);
    if (bod.length > 0) delen.push(`Eerst het bod, niet het budget (rendement onder het account): ${bod.slice(0, 4).map((r) => `${r.naam}: ${r.bod}`).join("; ")}.`);
  };
  if (verkoopOordeel) {
    const acc = verkoopOordeel.accountRoas!;
    const onder = rijen.filter((r) => r.onder);
    // Een campagne die al onder "budget al verlaagd", "ranking zwaarder" of "niet meer ingeschakeld" staat, niet nog eens hier.
    const weinig = rijen.filter((r) => !r.genoeg && !opzijRendement(r));
    const ongelijk = verkoopOordeel.rijen.some((r) => deelVanMaanden(verkoopOordeel, r));
    delen.push(`Beoordeeld op de verkopen, niet op de CPA ${woorden.per} (${woorden.uitleg}): verkoop-ROAS per campagne in ${verkoopOordeel.bereik} (de maanden met verkoopmeting) tegen die van het account (${formatRoas(acc)})${ongelijk ? "; een campagne die maar een deel van die maanden liep, tegen het account in precies haar eigen maanden" : ""}.`);
    if (rendabel.length > 0) delen.push(`Boven het account, met minstens ${VERKOOP_MIN_OORDEEL} verkopen: kandidaat voor meer budget, als de marge het draagt: ${namenLijst(rendabel.map((r) => r.naam), 3)}.${handmatigZin(rendabel)}`);
    if (onder.length > 0) delen.push(`Onder ${eenDecimaal(DREMPELS.verliesRoasFactor)}x de account-ROAS: geen extra budget, eerst rendement: ${namenLijst(onder.map((r) => r.naam), 3)}.`);
    const tussen = rijen.filter((r) => r.genoeg && !r.rendabel && !r.onder && !opzijRendement(r));
    if (tussen.length > 0) delen.push(`Onder het account (of onder een ROAS van 1: dan dekt de verkoopwaarde de advertentiekosten niet eens), maar niet ver: geen extra budget op de gok: ${namenLijst(tussen.map((r) => r.naam), 3)}.`);
    if (weinig.length > 0) delen.push(`Minder dan ${VERKOOP_MIN_OORDEEL} verkopen, nog geen oordeel: ${namenLijst(weinig.map((r) => r.naam), 3)}.`);
    standZinnen();
    delen.push(verkoopTekst(ctx, verkoopOordeel));
    // "Weinig" alleen waar het zo is (jury 17 december 2026, derde ronde: het voorbehoud stond er bij 1.101 en 190 verkopen).
    const dun = rijen.filter((r) => r.verkopen != null && r.verkopen < VERKOOP_WEINIG);
    delen.push(dun.length > 0
      ? `Voorbehoud: ${eenDecimaal(verkoopOordeel.accountVerkopen)} verkopen in ${verkoopOordeel.maanden.length} maand(en) in het hele account; ${namenLijst(dun.map((r) => `${r.naam} (${eenDecimaal(r.verkopen!)})`), 3)} ${dun.length === 1 ? "heeft" : "hebben"} er minder dan ${VERKOOP_WEINIG}, dus één verkoop meer of minder verschuift die ROAS sterk. Verhoog stapsgewijs en volg de verkopen, niet ${woorden.niet}.`
      : `Verhoog stapsgewijs en volg de verkopen, niet ${woorden.niet}.`);
    delen.push(MARGE_VRAAG);
    if (seizoen) delen.push(seizoen);
  } else {
    if (rendabel.length > 0) delen.push(`Rendabel genoeg voor meer budget: ${namenLijst(rendabel.map((r) => r.naam), 3)}. (${roasTelt ? "ROAS op of boven die van het account" : "CPA op of onder die van het account"} of het eigen doel, en meer verlies door budget dan door ranking${rendabel.some((r) => r.stand.budgetVol) ? ", of het budget was in het venster op terwijl Google budgetbeperking meldt" : ""}.)${handmatigZin(rendabel)}`);
    if (belovend.length > 0) delen.push(`Rendement op of boven het account (of het eigen doel), maar te weinig volume voor een hard oordeel: verhoog stapsgewijs richting het aanbevolen budget en volg het rendement: ${namenLijst(belovend.map((r) => `${r.naam}${r.teruggedraaid ? ` (${r.teruggedraaid}: vraag eerst waarom)` : ""}`), 3)}.${handmatigZin(belovend)}`);
    if (geenGroei.length > 0) delen.push(`Geen verhoging op één goede maand: ${geenGroei.slice(0, 3).map((r) => `${r.naam} (${r.geenGroei})`).join("; ")}. Het rendement van ${ctx.venster.kort} wordt daaromheen niet bevestigd; beoordeel de campagne opnieuw als de lopende maand rond is.`);
    if (verlies.length > 0) delen.push(`Niet meer budget, bewezen verlies (${lat}): ${namenLijst(verlies.map((r) => r.naam), 3)}. Meer budget vergroot het verlies: eerst bod, zoekwoorden en landingspagina.`);
    if (onderRendement.length > 0) delen.push(`Niet meer budget, onder het accountrendement (ROAS onder ${eenDecimaal(DREMPELS.verliesRoasFactor)}x de account-ROAS van ${formatRoas(accRoas!)}): ${namenLijst(onderRendement.map((r) => r.naam), 3)}. Of dat verlies is, hangt van de marge af; meer budget verlaagt het rendement verder.`);
    if (tussenAccount.length > 0) delen.push(`Rendement onder dat van het account (${roasTelt ? `ROAS onder ${formatRoas(accRoas!)}` : `CPA boven ${bedrag(ctx, accCpa!)}`}), maar niet ver: geen extra budget, ${roasTelt ? "meer budget verlaagt het rendement" : "meer budget maakt de conversies duurder"}: ${namenLijst(tussenAccount.map((r) => r.naam), 3)}.`);
    if (rendementOnbekend) {
      delen.push(`Geen oordeel over winst of verlies per campagne: ${waaromOnbekend}. Nog niet te beoordelen: ${namenLijst(onzeker.map((r) => r.naam), 3)}; geen extra budget op de gok.`);
      if (gemeten) delen.push(gemeten);
    } else if (onzeker.length > 0) delen.push(`Nog niet te beoordelen (te weinig volume, of rendement onder het account zonder bewijs): ${namenLijst(onzeker.map((r) => r.naam), 3)}; geen extra budget op de gok.`);
    standZinnen();
    if (zonderRoas) delen.push(zonderRoas.trim());
    if (onderRendement.length > 0) delen.push(MARGE_VRAAG);
    if (seizoen) delen.push(seizoen);
  }
  const kansBudget = budgetKans(ctx, rendabel.map((r) => ({ naam: r.naam, kosten: r.cijfers?.kosten ?? 0, roas: r.kansRoas, budgetLost: kandidaten.find((k) => k.naam === r.naam)?.budgetLost ?? null, verkopen: r.verkopen })), !!verkoopOordeel);
  const metGeld = { ...(geld ? { geld } : {}), ...(kansBudget ? { kans: kansBudget } : {}) };
  // Rendabele campagnes die door budget vertoningen missen: een gemiste kans.
  if (rendabel.length > 0) return { score: "Onvoldoende", comments: delen.join(" "), confidence: "high", ...metGeld };
  return { score: "Voldoende", comments: delen.join(" "), confidence: "medium", ...metGeld };
}

/** De kans uit meer budget telt het extra rendement met dit deel (laag) tot dit deel (hoog) van de ROAS van nu (meeropbrengst daalt). */
export const BUDGET_KANS_RENDEMENT: readonly [number, number] = [0.5, 0.8];
/** Boven dit verlies door budget is de rekenregel (kosten x verlies / (1 - verlies)) te onzeker voor een bedrag. */
const BUDGET_KANS_MAX_VERLIES = 0.85;

/**
 * #12: de kans uit meer budget voor de campagnes die rendabel genoeg zijn (jury 18 december 2026: een rendabele zoekcampagne met veel
 * verlies door budget stond niet als geld op pagina 1). Rekenregel per campagne: extra kosten = kosten in het venster x
 * verlies / (1 - verlies) (de vertoningen die het budget liet liggen), extra waarde = extra kosten x de ROAS van nu x
 * BUDGET_KANS_RENDEMENT. Een PMax die vooral op de eigen merknaam draait, telt met de ROAS ZONDER merk (#23). null zonder
 * waarde, zonder verlies of zonder campagne. Puur op de context.
 */
function budgetKans(ctx: AccountContext, rijen: ReadonlyArray<{ naam: string; kosten: number; roas: number | null; budgetLost: number | null; verkopen?: number | null }>, opVerkoop: boolean): { laag: number; hoog: number; actie: string } | null {
  const merk = new Map(merkzwarePmax(ctx).map((p) => [p.campagne, p]));
  const delen: Array<{ naam: string; kosten: number; extraKosten: number; roas: number; zonderMerk: boolean; verkopen: number | null }> = [];
  for (const r of rijen) {
    const b = r.budgetLost ?? 0;
    if (!(r.kosten > 0) || r.roas == null || !(b > 0) || b > BUDGET_KANS_MAX_VERLIES) continue;
    const m = merk.get(r.naam);
    const roas = m ? (m.kosten - m.merkKosten > 0 ? (m.waarde - m.merkWaarde) / (m.kosten - m.merkKosten) : 0) : r.roas;
    if (!(roas > 0)) continue;
    delen.push({ naam: r.naam, kosten: r.kosten, extraKosten: (r.kosten * b) / (1 - b), roas, zonderMerk: !!m, verkopen: r.verkopen ?? null });
  }
  if (delen.length === 0) return null;
  const extraKosten = delen.reduce((t, d) => t + d.extraKosten, 0);
  const waarde = (f: number) => delen.reduce((t, d) => t + d.extraKosten * d.roas * f, 0);
  const [fl, fh] = BUDGET_KANS_RENDEMENT;
  // De voorbehouden die in de tekst van #12 staan, ook hier: pagina 1 toont alleen deze zin (review 18 december 2026: een
  // kans op 7 verkopen bij 2,45 keer de besteding van nu, zonder het voorbehoud uit de tekst).
  const kosten = delen.reduce((t, d) => t + d.kosten, 0);
  const keer = kosten > 0 ? (kosten + extraKosten) / kosten : 1;
  const dun = delen.filter((d) => d.verkopen != null && d.verkopen < VERKOOP_WEINIG);
  const voorbehoud = [
    keer >= 1.5 ? `dat is ${eenDecimaal(keer)} keer de besteding van nu: verhoog stapsgewijs, de meeropbrengst daalt` : null,
    dun.length > 0 ? `op ${namenLijst(dun.map((d) => `${eenDecimaal(d.verkopen!)} verkopen`), 2)} (minder dan ${VERKOOP_WEINIG}): één verkoop meer of minder verschuift die ROAS sterk` : null,
  ].filter(Boolean);
  return {
    laag: waarde(fl), hoog: waarde(fh),
    actie: `Meer budget voor ${namenLijst(delen.map((d) => `${d.naam} (${opVerkoop ? "verkoop-ROAS" : "ROAS"} ${formatRoas(d.roas)}${d.zonderMerk ? " zonder merk" : ""})`), 2)}: ~${bedrag(ctx, extraKosten)} extra kosten per maand voor ${bedrag(ctx, waarde(fl))} tot ${bedrag(ctx, waarde(fh))} extra ${opVerkoop ? "verkoopwaarde" : "conversiewaarde"} (het budgetverlies in ${ctx.venster.kort} tegen ${Math.round(fl * 100)} tot ${Math.round(fh * 100)}% van de ROAS van nu), als de marge het draagt${voorbehoud.length > 0 ? `. Voorbehoud: ${voorbehoud.join("; ")}` : ""}`,
  };
}

interface BudgetKandidaat {
  naam: string;
  budgetLost: number | null;
  rankLost: number | null;
  /** Alleen in de lijst omdat Google nu budgetbeperking meldt (niet door het vertoningsaandeel in het venster). */
  viaStatus: boolean;
  meta: AccountContext["campaigns"][number] | null;
}

/** Meldt Google bij de laatste sync dat het budget deze campagne beperkt? */
function budgetBeperkt(c: AccountContext["campaigns"][number]): boolean {
  return String(c.primary_status_reasons ?? "").toUpperCase().includes("BUDGET_CONSTRAINED") || String(c.bidding_strategy_system_status ?? "").toUpperCase() === "LIMITED_BY_BUDGET";
}

/**
 * #12: de campagnes die vertoningsaandeel verloren door budget (boven IS_LOSS_ALARM_PCT), zwaarste eerst, en daarna de
 * ingeschakelde campagnes waarvan Google nu budgetbeperking meldt, ook PMax (jury 17 december 2026: een PMax met een klein
 * dagbudget, een hoger aanbevolen budget en een ROAS ver boven het account stond er niet in, want het vertoningsaandeel van
 * PMax dekt alleen het zoekdeel en zei 0%). Puur.
 */
function budgetKandidaten(ctx: AccountContext): BudgetKandidaat[] {
  const meta = new Map(ctx.campaigns.map((c) => [c.campaign_name, c]));
  const viaIs = ctx.impressionShare
    .filter((c) => (c.search_budget_lost_is ?? 0) > IS_LOSS_ALARM_PCT / 100)
    .sort((a, b) => (b.search_budget_lost_is ?? 0) - (a.search_budget_lost_is ?? 0));
  const namen = new Set(viaIs.map((c) => c.campaign_name));
  const uit: BudgetKandidaat[] = viaIs.map((c) => ({ naam: c.campaign_name, budgetLost: c.search_budget_lost_is, rankLost: c.search_rank_lost_is, viaStatus: false, meta: meta.get(c.campaign_name) ?? null }));
  const status = actief(ctx)
    .filter((c) => budgetBeperkt(c) && !namen.has(c.campaign_name))
    .map((c) => ({ c, kosten: campagneCijfers(ctx, c.campaign_name)?.kosten ?? 0 }))
    .filter((x) => x.kosten > 0)
    .sort((a, b) => b.kosten - a.kosten);
  for (const { c } of status) {
    const is = ctx.impressionShare.find((r) => r.campaign_name === c.campaign_name);
    uit.push({ naam: c.campaign_name, budgetLost: is?.search_budget_lost_is ?? null, rankLost: is?.search_rank_lost_is ?? null, viaStatus: true, meta: c });
  }
  return uit;
}

/** De splitsing (echte-toetsen.ts, splitsingen) waarvan deze campagne de oude is, de laatste; null zonder. */
function splitsingVan(ctx: AccountContext, naam: string): ReturnType<typeof splitsingen>[number] | null {
  const budget = (ctx.doelWijzigingen ?? []).filter((w) => w.soort === "budget" && w.campagne === naam).map((w) => ({ campagne: w.campagne, datum: w.datum, oud: w.oud, nieuw: w.nieuw }));
  if (budget.length === 0) return null;
  const sp = splitsingen(budget, [...ctx.campaigns, ...(ctx.nietMeerIngeschakeld ?? [])]);
  return sp.sort((a, b) => b.datum.localeCompare(a.datum))[0] ?? null;
}

/**
 * Wordt een goede venstermaand bevestigd door de maand ervoor en de lopende maand (#12, jury 19 december 2026)? Per maand de
 * ROAS van de campagne tegen die van het account in DIEZELFDE maand (zonder rijen van het account: `accRoas`); een maand
 * zonder kosten telt niet (een nieuwe campagne), de lopende maand pas vanaf LOPEND_MIN_DAGEN dagen. `zwak` als een van de twee
 * onder het account ligt; de tekst noemt de drie maanden en een eerdere verhoging die is teruggedraaid. Puur op de context.
 */
function groeiRondomVenster(ctx: AccountContext, naam: string, accRoas: number): { zwak: boolean; tekst: string; teruggedraaid: string | null } | null {
  const venster = ctx.venster.maand;
  if (!venster) return null;
  const voor = maandenTerug(venster, 1);
  const lopend = `${ctx.vandaag.slice(0, 7)}-01`;
  const som = (rijen: ReadonlyArray<{ cost: unknown; conversions: unknown; conversions_value: unknown }>) => rijen.reduce((t, r) => ({ kosten: t.kosten + (Number(r.cost) || 0), conversies: t.conversies + (Number(r.conversions) || 0), waarde: t.waarde + (Number(r.conversions_value) || 0) }), { kosten: 0, conversies: 0, waarde: 0 });
  const hist = (ctx.campagneHistorie ?? []).filter((r) => String(r.month).slice(0, 10) === voor);
  const lop = (ctx.campagneLopend ?? []).filter((r) => String(r.month).slice(0, 10) === lopend);
  const tot = ctx.leveringTot && ctx.leveringTot.slice(0, 7) === lopend.slice(0, 7) ? ctx.leveringTot : dagenTerug(ctx.vandaag, 1);
  const dagen = tot.slice(0, 7) === lopend.slice(0, 7) ? Number(tot.slice(8, 10)) : 0;
  const maanden = [
    { maand: voor, c: som(hist.filter((r) => r.campaign_name === naam)), acc: som(hist), telt: true, lopend: false },
    { maand: lopend, c: som(lop.filter((r) => r.campaign_name === naam)), acc: som(lop), telt: dagen >= LOPEND_MIN_DAGEN && !!ctx.campagneLopend, lopend: true },
  ];
  const roas = (x: { kosten: number; waarde: number }) => (x.kosten > 0 ? x.waarde / x.kosten : null);
  const zwak = maanden.some((m) => m.telt && m.c.kosten > 0 && (roas(m.c) ?? 0) < (roas(m.acc) ?? accRoas));
  const vc = campagneCijfers(ctx, naam);
  const maandTekst = (m: string, x: { kosten: number; conversies: number; waarde: number }, lopendeMaand: boolean) =>
    `${maandNaam(m)}${lopendeMaand ? " tot nu" : ""} ${bedrag(ctx, x.kosten)} kosten, ${eenDecimaal(x.conversies)} conversies${x.kosten > 0 && x.waarde > 0 ? `, ROAS ${formatRoas(x.waarde / x.kosten)}` : ""}`;
  const delen = [
    maanden[0].c.kosten > 0 ? maandTekst(voor, maanden[0].c, false) : null,
    vc ? maandTekst(venster, { kosten: vc.kosten, conversies: vc.conversies, waarde: vc.waarde ?? 0 }, false) : null,
    maanden[1].telt && maanden[1].c.kosten > 0 ? maandTekst(lopend, maanden[1].c, true) : null,
  ].filter(Boolean);
  // Een verhoging die daarna weer (deels) is teruggedraaid: de laatste.
  const budget = (ctx.doelWijzigingen ?? []).filter((w) => w.campagne === naam && w.soort === "budget" && w.oud != null && w.nieuw != null).sort((a, b) => a.datum.localeCompare(b.datum));
  let teruggedraaid: string | null = null;
  for (let i = 0; i < budget.length; i++) {
    const op = budget[i];
    if (!(op.nieuw! > op.oud!)) continue;
    const terug = budget.slice(i + 1).find((w) => w.nieuw! <= op.oud!);
    if (terug) teruggedraaid = `de verhoging van ${korteDatum(op.datum)} (${bedrag(ctx, op.oud!)} naar ${bedrag(ctx, op.nieuw!)}) is op ${korteDatum(terug.datum)} teruggedraaid naar ${bedrag(ctx, terug.nieuw!)}`;
  }
  return { zwak, tekst: `${delen.join("; ")}${teruggedraaid ? `; ${teruggedraaid}` : ""}`, teruggedraaid };
}

/** De stand van de lopende maand telt in #12 pas vanaf zoveel dagen met levering (jury 19 december 2026). */
export const NU_STAND_MIN_DAGEN = 10;

/**
 * Het vertoningsaandeel van de lopende maand voor een campagne (ads_campaign_impression_share, de rij van de lopende maand),
 * met het aantal dagen met levering: uit de dagcijfers van de campagne (ads_campaign_daily), of zonder dagcijfers de
 * gesynchroniseerde dagen van de maand. null zonder rij. Puur op de context.
 */
function nuStandVan(ctx: AccountContext, naam: string): { budgetLost: number; rankLost: number | null; leverdagen: number; maand: string } | null {
  const maand = `${ctx.vandaag.slice(0, 7)}-01`;
  const rij = (ctx.budgetNu ?? []).find((r) => r.campaign_name === naam && (!r.month || String(r.month).slice(0, 7) === maand.slice(0, 7)));
  if (!rij || rij.search_budget_lost_is == null) return null;
  const dagRijen = ctx.campagneDagenLopend ? ctx.campagneDagenLopend.filter((r) => r.campaign_name === naam) : null;
  const tot = ctx.leveringTot && ctx.leveringTot.slice(0, 7) === maand.slice(0, 7) ? ctx.leveringTot : dagenTerug(ctx.vandaag, 1);
  const leverdagen = dagRijen && dagRijen.length > 0
    ? new Set(dagRijen.filter((r) => (Number(r.cost) || 0) > 0).map((r) => String(r.date).slice(0, 10))).size
    : dagRijen && ctx.campagneDagenLopend!.length > 0 ? 0 : tot.slice(0, 7) === maand.slice(0, 7) ? Number(tot.slice(8, 10)) : 0;
  return { budgetLost: Number(rij.search_budget_lost_is), rankLost: rij.search_rank_lost_is == null ? null : Number(rij.search_rank_lost_is), leverdagen, maand };
}

/** Een budget onder dit deel van de gemiddelde besteding per dag in het venster is "al verlaagd" (#12). */
const BUDGET_VERLAAGD_FACTOR = 0.7;

/**
 * Wat er nu met het budget is (#12): al verlaagd (het budget van nu ligt meer dan 30% onder de besteding per dag in het
 * venster; jury 17 december 2026: meer budget aangeraden voor een campagne waarvan het budget net fors omlaag was),
 * ranking zwaarder dan budget (alleen als het vertoningsaandeel de reden is), nu niet meer ingeschakeld, en het
 * aanbevolen budget van Google.
 */
function budgetStand(ctx: AccountContext, k: BudgetKandidaat, kosten: number | null) {
  const m = k.meta;
  const budget = m ? Number(m.budget_amount) : NaN;
  const perDag = !!m && Number.isFinite(budget) && budget > 0 && (!m.budget_period || String(m.budget_period).toUpperCase() === "DAILY");
  const dagen = vensterDagen(ctx);
  const besteed = kosten != null && dagen > 0 ? kosten / dagen : null;
  // Een verlaging die een splitsing is (review 18 december 2026: "budget al verlaagd" en verderop "niet zomaar verlaagd, een
  // splitsing" over dezelfde campagne): het budget over de groep samen, de oude campagne en de nieuwe die toen begonnen.
  const splitsing = perDag ? splitsingVan(ctx, k.naam) : null;
  const groepBudget = splitsing ? budget + splitsing.naar.reduce((t, n) => t + (n.budget ?? 0), 0) : budget;
  const verlaagd = perDag && besteed != null && besteed > 0 && groepBudget < besteed * BUDGET_VERLAAGD_FACTOR;
  // Ranking tegen budget ook voor een campagne die er via de Google-status in staat (jury 17 december 2026, derde ronde:
  // een merkcampagne met 0% verlies door budget en 26% door ranking kreeg "verhoog stapsgewijs"). Niet bij PMax: daar dekt
  // het vertoningsaandeel alleen het zoekdeel.
  // Het budget was in het venster op (minstens BUDGET_VOL_VENSTER van het dagbudget maal de dagen, zonder bekende wijziging)
  // en Google meldt budgetbeperking: dan is het budget de rem, niet het doel of de ranking (jury 18 december 2026: een PMax
  // die in november haar budget helemaal opmaakte, kreeg "verlaag het doel" op het verlies door ranking van het zoekdeel).
  const wijzVenster = ctx.venster.van && ctx.doelWijzigingen ? doelInVenster(ctx.doelWijzigingen, k.naam, "budget", ctx.venster.van, ctx.venster.tot ?? ctx.vandaag) : null;
  // "Zonder bekende wijziging": de wijzigingen zijn gelezen (doelWijzigingen niet null) en geen ervan raakt het budget van deze
  // campagne vanaf het venster. doelInVenster geeft null als er GEEN wijziging is (review 18 december 2026: de oude voorwaarde
  // eiste een niet-null resultaat ÉN nul wijzigingen, en kon zo nooit waar worden).
  const zonderWijziging = !!ctx.venster.van && ctx.doelWijzigingen != null && (wijzVenster == null || wijzVenster.binnen.length + wijzVenster.erna.length === 0);
  const budgetVol = !!m && perDag && budgetBeperkt(m) && besteed != null && zonderWijziging && besteed >= budget * BUDGET_VOL_VENSTER;
  // De stand van nu weegt mee (jury 19 december 2026: "de rem is ranking" op de venstermaand, terwijl de lopende maand ruim
  // de helft door budget verloor bij een benutting boven 100%). Heeft de lopende maand minstens NU_STAND_MIN_DAGEN leverdagen en verliest de campagne
  // daar meer dan IS_LOSS_ALARM_PCT door budget, en meer door budget dan door ranking, dan is ranking niet de rem.
  const nu = nuStandVan(ctx, k.naam);
  const rankVenster = k.rankLost != null && k.budgetLost != null && k.rankLost > k.budgetLost && (!k.viaStatus || (!!m && m.campaign_type !== "PERFORMANCE_MAX"));
  const nuBudgetRem = rankVenster && !!nu && nu.leverdagen >= NU_STAND_MIN_DAGEN && nu.budgetLost > IS_LOSS_ALARM_PCT / 100 && nu.budgetLost > (nu.rankLost ?? 0);
  const rankZwaarder = !budgetVol && rankVenster && !nuBudgetRem;
  const nuUit = !m && (ctx.nietMeerIngeschakeld ?? []).some((c) => c.campaign_name === k.naam);
  const aanbevolen = m ? Number(m.budget_recommended) : NaN;
  // De benutting van het budget van NU, in de lopende maand (lib/sync/budget-stand.ts): de kosten gedeeld door het budget
  // van NU maal de verstreken dagen. Onbekend als het budget in de lopende maand veranderde (dan is het budget van nu niet
  // dat van de maand; review 17 december 2026: een budget dat op de 13e omhoog ging, gaf een te lage benutting, en een
  // verhoging die maar deels werd opgemaakt, zegt niet dat meer budget niets doet).
  const nuRij = (ctx.budgetNu ?? []).find((r) => r.campaign_name === k.naam);
  const wijzigingDezeMaand = (ctx.doelWijzigingen ?? []).some((w) => w.campagne === k.naam && w.soort === "budget" && w.datum >= `${ctx.vandaag.slice(0, 7)}-01`);
  // Waren er in de lopende maand dagen ZONDER levering (een stilval, een pauze), dan over de dagen MET levering, en alleen de
  // dagen waarop het budget van nu gold (na de laatste wijziging). De sync deelt door alle verstreken dagen, ook die zonder
  // levering (jury 18 december 2026: een campagne die tot de 11e haar budget opmaakte en daarna door een stilval niets
  // leverde, stond ver onder de drempel en kreeg "verlaag het doel"). Leverde ze elke dag, of zijn er geen dagcijfers, dan de opgeslagen
  // benutting zoals vóór 18 december 2026 (met de regel bij een budgetwijziging; review 17 december 2026).
  const dagRijen = perDag ? (ctx.campagneDagenLopend ?? []).filter((r) => r.campaign_name === k.naam) : [];
  const laatsteWijziging = (ctx.doelWijzigingen ?? []).filter((w) => w.campagne === k.naam && w.soort === "budget" && w.datum >= `${ctx.vandaag.slice(0, 7)}-01`).map((w) => w.datum).sort().at(-1) ?? null;
  const opLeverdagen = (() => {
    if (dagRijen.length === 0) return undefined;
    const tot = ctx.leveringTot && ctx.leveringTot < ctx.vandaag ? ctx.leveringTot : dagenTerug(ctx.vandaag, 1);
    const van = laatsteWijziging && laatsteWijziging >= `${ctx.vandaag.slice(0, 7)}-01` ? dagenTerug(laatsteWijziging, -1) : `${ctx.vandaag.slice(0, 7)}-01`;
    const geldig = dagRijen.filter((r) => String(r.date).slice(0, 10) >= van && String(r.date).slice(0, 10) <= tot);
    const leverdagen = new Set(geldig.filter((r) => (Number(r.cost) || 0) > 0).map((r) => String(r.date).slice(0, 10))).size;
    const periode = van <= tot ? Math.round((Date.parse(`${tot}T00:00:00Z`) - Date.parse(`${van}T00:00:00Z`)) / 86_400_000) + 1 : 0;
    if (periode === 0 || leverdagen >= periode) return undefined;
    return leverdagen >= BENUTTING_MIN_LEVERDAGEN ? plausibeleBenutting(benuttingOpLeverdagen(geldig, () => budget, ctx.vandaag)) : null;
  })();
  const benutting = opLeverdagen !== undefined
    ? opLeverdagen
    : nuRij?.budget_utilization == null
      ? null
      : wijzigingDezeMaand ? benuttingNaWijziging(ctx, k.naam, nuRij.budget_utilization, perDag ? budget : NaN) : nuRij.budget_utilization;
  // Tegenstrijdig: de benutting zegt "niet opgemaakt" terwijl dezelfde maand meer dan IS_LOSS_ALARM_PCT vertoningsaandeel
  // door budget verliest. Dan geen "meer budget verandert niets" (review 17 december 2026: de tekst koos stil voor de
  // benutting).
  const budgetVerliesNu = nuRij?.search_budget_lost_is ?? null;
  const tegenstrijdig = benutting != null && benutting < BUDGET_BENUT_MIN && budgetVerliesNu != null && budgetVerliesNu > IS_LOSS_ALARM_PCT / 100;
  const onderbenut = benutting != null && benutting < BUDGET_BENUT_MIN && !tegenstrijdig;
  // Budgetwijzigingen vanaf het begin van het venster: het budget van nu is dan niet het budget van het venster.
  const wijz = ctx.venster.van && ctx.doelWijzigingen ? doelInVenster(ctx.doelWijzigingen, k.naam, "budget", ctx.venster.van, ctx.venster.tot ?? ctx.vandaag) : null;
  const alleWijz = wijz ? [...wijz.binnen, ...wijz.erna] : [];
  const wijzTekst = alleWijz.length > 0
    ? ` (gewijzigd: ${alleWijz.slice(-3).map((w) => wijzigingTekst(w, (x) => bedrag(ctx, x))).join(", ")}${alleWijz.length > 3 ? `, +${alleWijz.length - 3} eerder` : ""})`
    : "";
  const budgetTekst = perDag
    ? `; budget nu ${bedrag(ctx, budget)} per dag${wijzTekst}${Number.isFinite(aanbevolen) && aanbevolen > budget ? `, aanbevolen ${bedrag(ctx, aanbevolen)}` : ""}`
    : "";
  return {
    meta: m, verlaagd, rankZwaarder, nuUit, budgetTekst, onderbenut, benutting, budgetVol, splitsing,
    nuBudgetRem: nuBudgetRem && !!nu ? nu : null,
    aanbevolenTekst: perDag && Number.isFinite(aanbevolen) && aanbevolen > budget ? bedrag(ctx, aanbevolen) : "",
    groepTekst: splitsing ? bedrag(ctx, groepBudget) : "",
    benuttingMaand: nuRij ? `${maandNaam(nuRij.month || ctx.vandaag)} tot nu` : "",
    aanbevolenHoger: perDag && Number.isFinite(aanbevolen) && aanbevolen > budget,
    rankPct: Math.round((k.rankLost ?? 0) * 100),
    nuTekst: perDag ? bedrag(ctx, budget) : "",
    besteedTekst: besteed != null ? bedrag(ctx, besteed) : "",
  };
}

/**
 * De benutting van de lopende maand als het budget in die maand veranderde (#12). De sync rekent de kosten tegen het budget
 * van NU maal de verstreken dagen; hier tegen het budget dat op elke dag gold (uit de wijzigingsgeschiedenis). Alleen als
 * elk budget van de maand op of onder het budget van nu lag: dan is "niet opgemaakt" ook een uitspraak over het budget van
 * nu. Lag het eerder hoger (verhoogd en weer verlaagd, of verlaagd), dan zegt de benutting niets over het budget van nu:
 * null (onbekend). Ook null zonder bruikbare geschiedenis. Review 17 december 2026: een budget dat op de 13e van 75 naar
 * 100 ging, gaf 46% "benutting" tegen 100 over alle dagen; een PMax die vier dagen 45 had en daarna weer 15, gaf 98% en
 * gewogen 65%, terwijl de 15 van nu wel werd opgemaakt. Puur.
 */
function benuttingNaWijziging(ctx: AccountContext, naam: string, ruw: number, budgetNu: number): number | null {
  if (!Number.isFinite(budgetNu) || budgetNu <= 0) return null;
  const maandStart = `${ctx.vandaag.slice(0, 7)}-01`;
  const w = (ctx.doelWijzigingen ?? []).filter((x) => x.campagne === naam && x.soort === "budget" && x.datum >= maandStart).sort((a, b) => a.datum.localeCompare(b.datum));
  if (w.length === 0) return ruw;
  if (w.some((x) => x.oud == null || x.nieuw == null || x.oud > budgetNu * 1.001 || x.nieuw > budgetNu * 1.001)) return null;
  // De sync rekent met de verstreken dagen tot en met zijn einddatum (vandaag); dezelfde dagen hier.
  const dagen = Number(ctx.vandaag.slice(8, 10));
  if (!(dagen >= 1)) return null;
  let som = 0;
  for (let d = 1; d <= dagen; d++) {
    const datum = `${maandStart.slice(0, 8)}${String(d).padStart(2, "0")}`;
    const laatste = [...w].reverse().find((x) => x.datum <= datum);
    som += laatste ? laatste.nieuw! : w[0].oud!;
  }
  return som > 0 ? plausibeleBenutting(ruw * budgetNu * dagen / som) : null;
}

/** Onder deze benutting van het budget van nu (lopende maand) is het budget niet de rem: geen advies om te verhogen (#12). */
const BUDGET_BENUT_MIN = 0.8;
/** Vanaf dit deel van het dagbudget maal de dagen besteed in het venster, met budgetbeperking, is het budget de rem (#12). */
const BUDGET_VOL_VENSTER = 0.95;
/** De benutting over de dagen met levering telt pas vanaf zoveel dagen met levering (anders onbekend). */
const BENUTTING_MIN_LEVERDAGEN = 3;
/** Boven dit verlies door ranking remt een doel-ROAS of doel-CPA, ook als budget meer verliest (#12). */
const RANK_DOEL_REM = 0.4;

/**
 * Remt het doel van de campagne haar vertoningen (#12)? Een doel-ROAS dat ze haalt of nadert (minstens DOEL_GEHAALD_FACTOR
 * ervan) terwijl ze veel op ranking verliest (meer dan RANK_DOEL_REM, of meer dan budget en ruim boven het doel): dan is de
 * hendel het doel verlagen, niet het budget. Een doel-CPA idem omgekeerd: alleen als ze haar doel-CPA haalt of nadert
 * (hoogstens doel / DOEL_GEHAALD_FACTOR); een campagne die haar doel-CPA ver overschrijdt, krijgt nooit "verhoog de
 * doel-CPA" (review 17 december 2026: die tak toetste het doel niet). null als het doel niet de rem is. Puur.
 *
 * Niet als het budget (ook) de rem is (review 17 december 2026: een PMax met een benutting van 0,98 en budgetbeperking
 * kreeg "verlaag het doel" op 73% verlies door ranking in het zoekdeel, en verloor zo zijn terechte budgetadvies):
 *   - Google meldt nu budgetbeperking en het budget van nu wordt opgemaakt (benutting minstens BUDGET_BENUT_MIN);
 *   - bij PMax dekt het verlies op ranking alleen het zoekdeel: daar ook niet als het budget wordt opgemaakt, of als de
 *     benutting onbekend is terwijl Google budgetbeperking meldt.
 *
 * Eén periode per getal (jury 17 december 2026, derde ronde): het doel is dat van het venster (met de wijzigingen erbij als
 * het doel van nu anders is), het rendement staat met zijn eigen bereik (`rend.bereik`, in een gemengd account de laatste
 * maanden met verkoopmeting) en het verlies op ranking met het venster.
 */
function remVan(
  ctx: AccountContext,
  k: BudgetKandidaat,
  rend: { roas: number | null; cpa: number | null; bereik: string },
  stand: { rankZwaarder: boolean; meta: AccountContext["campaigns"][number] | null; benutting: number | null; budgetVol?: boolean },
): string | null {
  const m = stand.meta;
  if (!m || k.rankLost == null || doelStand(m) !== "met_doel") return null;
  if (stand.budgetVol) return null;
  const nu = Number(m.bidding_strategy_target ?? 0);
  if (!(nu > 0)) return null;
  const opgemaakt = stand.benutting != null && stand.benutting >= BUDGET_BENUT_MIN;
  const pmax = m.campaign_type === "PERFORMANCE_MAX";
  if (opgemaakt && (budgetBeperkt(m) || pmax)) return null;
  if (pmax && stand.benutting == null && budgetBeperkt(m)) return null;
  const soort = m.bidding_strategy === "TARGET_ROAS" || m.bidding_strategy === "MAXIMIZE_CONVERSION_VALUE"
    ? "roas"
    : m.bidding_strategy === "TARGET_CPA" || m.bidding_strategy === "MAXIMIZE_CONVERSIONS" ? "cpa" : null;
  if (!soort) return null;
  const vd = vensterDoelVan(ctx, k.naam, soort, nu);
  const doel = vd?.waarde ?? nu;
  const fmt = (x: number) => soort === "roas" ? roasPct(x) : bedrag(ctx, x);
  const doelZin = `${fmt(nu)}${vd ? `; ${vd.tekst}` : ""}`;
  const rankZin = `${Math.round(k.rankLost * 100)}% verlies door ranking in ${ctx.venster.kort}`;
  if (soort === "roas") {
    if (rend.roas == null || rend.roas < doel * DOEL_GEHAALD_FACTOR) return null;
    if (!(k.rankLost > RANK_DOEL_REM || (stand.rankZwaarder && rend.roas >= doel * 2))) return null;
    return `de doel-ROAS van nu (${doelZin}) remt: gehaald ${roasPct(rend.roas)} in ${rend.bereik}, ${rankZin}; verlaag het doel stapsgewijs (10 tot 20% per stap) zodat Google hoger mag bieden, en volg de ROAS`;
  }
  if (rend.cpa == null || rend.cpa > doel / DOEL_GEHAALD_FACTOR) return null;
  if (!(k.rankLost > RANK_DOEL_REM)) return null;
  return `de doel-CPA van nu (${doelZin}) remt: gehaald ${bedrag(ctx, rend.cpa)} in ${rend.bereik}, ${rankZin}; verhoog hem stapsgewijs als de marge dat toelaat`;
}

/**
 * De actieve zoekwoorden van een campagne uit de inventaris (zoekwoord, groep en campagne aan), voor de toets van een
 * verwijderde uitsluiting en van coupontermen (jury 19 december 2026). null als de inventaris niet gelezen is.
 */
function eigenZoekwoordenVan(ctx: AccountContext, campagne: string): EigenZoekwoord[] | null {
  if (!ctx.zoekwoordInventaris) return null;
  return ctx.zoekwoordInventaris.filter((z) => z.campaign_name === campagne && String(z.keyword_text ?? "").trim()).map((z) => ({ tekst: String(z.keyword_text), groep: z.ad_group_name ?? null, match: z.match_type ?? null }));
}

/**
 * Lekt deze merkcampagne (recente-stand.ts, merkLek)? Met de tekst voor #12: eerst het lek dichten, dan het budget (terug,
 * als het na het venster verlaagd is terwijl Google budgetbeperking meldt), pas daarna het doel. null zonder lek, of als de
 * campagne geen merkcampagne in Search is.
 */
function merkLekVan(ctx: AccountContext, k: BudgetKandidaat): { tekst: string } | null {
  const m = k.meta;
  if (!m || m.campaign_type !== "SEARCH") return null;
  const merken = merkenVan(ctx);
  if (!isMerkcampagneNaam(k.naam, merken)) return null;
  const maandLopend = `${ctx.vandaag.slice(0, 7)}-01`;
  // Niet gelezen (mislukt, afgekapt, of de lezer zag deze campagne niet als merkcampagne): null, nooit een lege lijst.
  const gelezen = ctx.zoektermenLopend != null && (ctx.zoektermenLopendCampagnes === undefined || (ctx.zoektermenLopendCampagnes ?? []).includes(k.naam));
  const termen = gelezen ? ctx.zoektermenLopend!.filter((t) => t.campaign_name === k.naam) : null;
  const verwijderd = (ctx.autoApply?.geschiedenis?.toegestaanDetail ?? [])
    .filter((d) => d.campagne === k.naam && /uitsluiting/.test(d.soort) && /verwijderd/.test(d.soort))
    .map((d) => ({ datum: d.datum, aantal: d.aantal, voorbeelden: d.voorbeelden, teksten: d.teksten }));
  const bredeMerk = merken.length === 0 ? 0 : (ctx.zoekwoordInventaris ?? []).filter((z) => z.campaign_name === k.naam && String(z.match_type).toUpperCase() === "BROAD" && isMerkterm(String(z.keyword_text ?? ""), merken)).length;
  // De actieve zoekwoorden van de campagne (jury 19 december 2026: een verwijderde uitsluiting eerst tegen de eigen zoekwoorden).
  const eigenZoekwoorden = eigenZoekwoordenVan(ctx, k.naam);
  const venster = campagneCijfers(ctx, k.naam);
  const roasVenster = venster && venster.waarde != null && venster.kosten > 0 ? venster.waarde / venster.kosten : null;
  const rij = (ctx.campagneLopend ?? []).filter((r) => r.campaign_name === k.naam && String(r.month).slice(0, 10) === maandLopend);
  const tot = ctx.leveringTot && ctx.leveringTot.slice(0, 7) === maandLopend.slice(0, 7) ? ctx.leveringTot : dagenTerug(ctx.vandaag, 1);
  const lopend = rij.length > 0 ? {
    kosten: rij.reduce((s, r) => s + (Number(r.cost) || 0), 0),
    waarde: rij.reduce((s, r) => s + (Number(r.conversions_value) || 0), 0),
    dagen: tot.slice(0, 7) === maandLopend.slice(0, 7) ? Number(tot.slice(8, 10)) : 0,
    maand: maandLopend,
  } : null;
  const dagbudget = Number(m.budget_amount);
  const invoer = {
    campagne: k.naam, merken, termenLopend: termen, verwijderd, bredeMerk, eigenZoekwoorden, roasVenster,
    dagbudget: Number.isFinite(dagbudget) && dagbudget > 0 && (!m.budget_period || String(m.budget_period).toUpperCase() === "DAILY") ? dagbudget : null,
    roasLopend: lopend && lopend.kosten > 0 ? lopend.waarde / lopend.kosten : null, lopend, vensterKort: ctx.venster.kort,
  };
  const lek = merkLek(invoer);
  if (!lek) return null;
  // Het budget terug: de laatste budgetwijziging na het venster was een verlaging, en Google meldt budgetbeperking.
  const na = (ctx.doelWijzigingen ?? []).filter((w) => w.campagne === k.naam && w.soort === "budget" && w.datum > (ctx.venster.tot ?? ctx.vandaag)).sort((a, b) => a.datum.localeCompare(b.datum)).at(-1);
  const budgetTerug = na && na.oud != null && na.nieuw != null && na.nieuw < na.oud && budgetBeperkt(m) ? { van: na.oud, naar: na.nieuw, datum: na.datum } : null;
  return { tekst: merkLekTekst(lek, invoer, (n) => bedrag(ctx, n), budgetTerug) };
}

/** De kosten per conversie in de kolom (alle conversies, ook de verkopen) van een campagne over een set maanden; null zonder conversies. */
function kolomCpaIn(ctx: AccountContext, naam: string, maanden: readonly string[]): number | null {
  const set = new Set(maanden);
  const rijen = (ctx.campagneHistorie ?? []).filter((r) => r.campaign_name === naam && set.has(String(r.month).slice(0, 10)));
  const kosten = rijen.reduce((s, r) => s + (Number(r.cost) || 0), 0);
  const conversies = rijen.reduce((s, r) => s + (Number(r.conversions) || 0), 0);
  return conversies > 0 ? kosten / conversies : null;
}

/**
 * #12: het seizoen (recente-stand.ts, seizoensZin): de lopende en de volgende maand van vorig jaar tegen de dagbudgetten van
 * de lopende campagnes van nu. null zonder piek of met een budget dat niet per dag is.
 */
function seizoenZin(ctx: AccountContext): string | null {
  const lopend = actief(ctx).filter((c) => !isBeeindigd(c.serving_status) && !["PAUSED", "REMOVED", "ENDED"].includes(String(c.primary_status ?? "").toUpperCase()));
  if (lopend.length === 0 || lopend.some((c) => c.budget_period && String(c.budget_period).toUpperCase() !== "DAILY")) return null;
  const budgetten = lopend.map((c) => Number(c.budget_amount)).filter((b) => Number.isFinite(b) && b > 0);
  if (budgetten.length === 0 || !ctx.venster.maand) return null;
  const maandKosten = new Map(ctx.accountMaand.map((r) => [r.month.slice(0, 10), Number(r.cost) || 0]));
  return seizoensZin(maandKosten, ctx.venster.maand, `${ctx.vandaag.slice(0, 7)}-01`, budgetten.reduce((a, b) => a + b, 0), (n) => bedrag(ctx, n));
}

/** De hendel bij een rankingprobleem zonder doel dat remt (#12), per strategie. */
function rankAdvies(m: AccountContext["campaigns"][number] | null, nuBudgetBeperkt: boolean): string {
  const st = m?.bidding_strategy;
  // Google meldt nu budgetbeperking terwijl ranking in het venster zwaarder woog: hoger bieden over de hele linie maakt het
  // budget sneller op. Dan verschuiven, niet verhogen.
  if ((st === "MANUAL_CPC" || st === "ENHANCED_CPC") && nuBudgetBeperkt) return "Google meldt nu ook budgetbeperking, dus niet over de hele linie hoger bieden: verschuif de biedingen (hoger op wat rendeert, lager op de rest), en werk aan advertentiekwaliteit en landingspagina";
  if (st === "MANUAL_CPC" || st === "ENHANCED_CPC") return "verhoog de max. CPC op de zoekwoorden die rendabel zijn, en werk aan advertentiekwaliteit en landingspagina (#19)";
  if (st === "TARGET_SPEND") return "verhoog het CPC-plafond van Klikken maximaliseren";
  return "eerst advertentiekwaliteit en landingspagina";
}

/** Het aantal dagen in het venster (van t/m tot); 30 als dat niet te lezen is. */
function vensterDagen(ctx: AccountContext): number {
  const van = Date.parse(String(ctx.venster.van ?? ""));
  const tot = Date.parse(String(ctx.venster.tot ?? ""));
  if (!Number.isFinite(van) || !Number.isFinite(tot) || tot < van) return 30;
  return Math.round((tot - van) / 86_400_000) + 1;
}

/**
 * Het advies "eerst het bod" voor een budgetbeperkte campagne met een rendement onder het account (#12; jury 17 december
 * 2026: bij handmatige CPC ontbrak "verlaag eerst de biedingen"). Per strategie de knop die er is. null als de strategie
 * geen bodknop heeft die hier helpt.
 */
function bodAdvies(m: AccountContext["campaigns"][number] | null, roas: number | null, opties: { opVerkoop?: boolean; zonderConversies?: boolean } = {}): string | null {
  if (!m) return null;
  const st = m.bidding_strategy;
  const stand = doelStand(m);
  const doel = Number(m.bidding_strategy_target ?? 0);
  if (st === "MANUAL_CPC" || st === "ENHANCED_CPC") return "verlaag eerst de max. CPC";
  if (st === "TARGET_SPEND") return "verlaag eerst het CPC-plafond van Klikken maximaliseren, of stap over op een strategie op conversies";
  // Zonder één conversie is er geen rendement om een doel op te zetten: een doel-ROAS of doel-CPA helpt dan niet (review 17
  // december 2026). Het advies staat dan bij het verlies (zoekwoorden, landingspagina).
  if (opties.zonderConversies) return null;
  // Beoordeeld op de verkopen in een account dat vooral leads telt: een doel-CPA stuurt op leads, niet op de verkopen
  // (review 17 december 2026: "stel eerst een doel-CPA in" bij een campagne die op de verkoop-ROAS werd beoordeeld).
  if (opties.opVerkoop && (st === "MAXIMIZE_CONVERSIONS" || st === "TARGET_CPA")) return `verlaag eerst het bod (${stand === "met_doel" ? "een lagere doel-CPA" : "een doel-CPA onder wat een conversie nu kost"}); de strategie biedt op het aantal conversies (vooral leads), dus volg daarna de verkopen, niet de leads`;
  if (st === "MAXIMIZE_CONVERSIONS" && stand === "zonder_doel") return "stel eerst een doel-CPA in, onder wat hij nu kost";
  if (st === "MAXIMIZE_CONVERSION_VALUE" && stand === "zonder_doel") return "stel eerst een doel-ROAS in";
  if ((st === "TARGET_ROAS" || st === "MAXIMIZE_CONVERSION_VALUE") && doel > 0 && roas != null && roas < doel) return `haalt zijn doel-ROAS (${roasPct(doel)}) niet: meer budget lost dat niet op; zoek de oorzaak in zoekwoorden en landingspagina`;
  if (st === "TARGET_CPA" || (st === "MAXIMIZE_CONVERSIONS" && doel > 0)) return "verlaag eerst de doel-CPA, of zoek de oorzaak in zoekwoorden en landingspagina";
  return null;
}

/** Onder zoveel verkopen per campagne staat het voorbehoud "één verkoop meer of minder verschuift de ROAS" erbij (#12). */
const VERKOOP_WEINIG = 30;

/**
 * Hoe de niet-aankopen in de conversiekolom heten (#12): "per lead" alleen als het vooral leads en calls zijn; anders
 * "inclusief micro-acties" (jury 17 december 2026, derde ronde: winkelwagens en paginabezoeken heetten "leads").
 */
function nietAankoopWoorden(ctx: AccountContext): { per: string; uitleg: string; niet: string; kolom: string } {
  const mix = mixIn(ctx, { maanden: in12(ctx) });
  const lead = mix?.telling.lead ?? 0, rest = (mix?.telling.lead ?? 0) + (mix?.telling.micro ?? 0) + (mix?.telling.overig ?? 0);
  if (rest <= 0 || lead / rest >= 0.7) return { per: "per lead", uitleg: "die is in dit account een kost per lead", niet: "de leads", kolom: "per conversie in de kolom (vooral leads, met de verkopen erbij)" };
  const micro = (mix?.telling.micro ?? 0) / rest >= 0.7;
  return micro
    ? { per: "inclusief micro-acties", uitleg: "die telt winkelwagens en paginabezoeken mee", niet: "de micro-acties", kolom: "per conversie in de kolom (inclusief micro-acties en verkopen)" }
    : { per: "inclusief leads en micro-acties", uitleg: "die telt leads en micro-acties mee", niet: "de leads en micro-acties", kolom: "per conversie in de kolom (leads, micro-acties en verkopen samen)" };
}

/** Onder zoveel verkopen in de maanden met meting geen oordeel over de verkoop-ROAS van één campagne (#12). */
const VERKOOP_MIN_OORDEEL = 5;

interface VerkoopPerCampagne {
  maanden: string[];
  bereik: string;
  /** Verkoopwaarde (aankoopacties) van het hele account op de accountkosten in dezelfde maanden; null zonder kosten. */
  accountRoas: number | null;
  accountVerkopen: number;
  rijen: Array<{
    naam: string; waarde: number; kosten: number; roas: number; verkopen: number;
    /**
     * De maanden (binnen `maanden`) waarin DEZE campagne kosten had, met de account-ROAS over precies die maanden (jury 17
     * december 2026, derde ronde: een campagne die pas in oktober startte, stond "boven het account" door haar twee maanden
     * te leggen naast twaalf maanden account; over dezelfde twee maanden zat ze eronder).
     */
    eigenMaanden: string[]; eigenBereik: string; accountRoas: number | null;
    /**
     * De verkoop-ROAS over de laatste DOEL_RECENT_MAANDEN van haar eigen maanden met meting, voor de toets op het eigen doel
     * (jury 17 december 2026, derde ronde: "getoetst op de laatste 1-3 maanden"; een doel van nu naast twaalf maanden
     * ROAS zei niets over of dat doel nu remt). null zonder kosten in die maanden.
     */
    recent: { roas: number | null; verkopen: number; bereik: string };
  }>;
}

/** Over zoveel van haar laatste maanden met verkoopmeting wordt een campagne tegen haar eigen doel getoetst (#11, #12). */
const DOEL_RECENT_MAANDEN = 3;

/**
 * #12: de verkoopwaarde (aankoopacties) per campagne in de maanden waarin de aankoopmeting liep, tegen de kosten van die
 * campagne in dezelfde maanden (ads_campaign_monthly over twaalf maanden), met het aantal verkopen en het account ernaast.
 * De maanden: die van de aankoopactie die stopte; zonder stop die van de aankoopactie met de meeste waarde over twaalf
 * maanden (een import die pas in juli begon, meet niet over het hele jaar). null zonder die cijfers.
 */
function verkoopPerCampagne(ctx: AccountContext, breuken: ReturnType<typeof meetcontroleVan>["meetbreuken"], campagnes: readonly string[]): VerkoopPerCampagne | null {
  const rijen = ctx.actieMaand ?? [];
  const historie = ctx.campagneHistorie ?? [];
  if (rijen.length === 0 || historie.length === 0 || !ctx.conversieDetail) return null;
  const binnen = in12(ctx);
  const soort = soortKaart(ctx.conversieDetail, rijen);
  let ids = new Set(breuken.filter((b) => b.stopt && b.soort === "aankoop").map((b) => b.actieId));
  if (ids.size === 0) {
    const t12 = actieTelling(ctx, binnen);
    const top = [...t12.entries()].filter(([id, t]) => soort.get(id) === "aankoop" && t.waarde > 0).sort((a, b) => b[1].waarde - a[1].waarde)[0];
    if (!top) return null;
    ids = new Set([top[0]]);
  }
  const maanden = [...new Set(rijen
    .filter((r) => ids.has(String(r.conversion_action_id)) && binnen(String(r.month).slice(0, 10)) && ((Number(r.conversions) || 0) > 0 || (Number(r.conversions_value) || 0) > 0))
    .map((r) => String(r.month).slice(0, 10)))].sort();
  if (maanden.length === 0) return null;
  const inMaanden = new Set(maanden);
  const isAankoop = (r: ActieMaandRij) => inMaanden.has(String(r.month).slice(0, 10)) && soort.get(String(r.conversion_action_id)) === "aankoop";
  const alleAankoop = rijen.filter(isAankoop);
  /** De account-ROAS (verkoopwaarde op accountkosten) over een set maanden; null zonder kosten. */
  const accountRoasIn = (set: ReadonlySet<string>): number | null => {
    const k = ctx.accountMaand.filter((r) => set.has(r.month.slice(0, 10))).reduce((s, r) => s + (Number(r.cost) || 0), 0);
    const w = alleAankoop.filter((r) => set.has(String(r.month).slice(0, 10))).reduce((s, r) => s + (Number(r.conversions_value) || 0), 0);
    return k > 0 ? w / k : null;
  };
  const uit: VerkoopPerCampagne["rijen"] = [];
  for (const naam of campagnes) {
    const eigenKosten = historie.filter((r) => r.campaign_name === naam && inMaanden.has(String(r.month).slice(0, 10)) && (Number(r.cost) || 0) > 0);
    const eigenMaanden = [...new Set(eigenKosten.map((r) => String(r.month).slice(0, 10)))].sort();
    const kosten = eigenKosten.reduce((s, r) => s + (Number(r.cost) || 0), 0);
    if (kosten <= 0) continue;
    const eigen = rijen.filter((r) => r.campaign_name === naam && isAankoop(r));
    const waarde = eigen.reduce((s, r) => s + (Number(r.conversions_value) || 0), 0);
    const verkopen = eigen.reduce((s, r) => s + (Number(r.conversions) || 0), 0);
    const recentMaanden = new Set(eigenMaanden.slice(-DOEL_RECENT_MAANDEN));
    const kostenRecent = eigenKosten.filter((r) => recentMaanden.has(String(r.month).slice(0, 10))).reduce((s, r) => s + (Number(r.cost) || 0), 0);
    const eigenRecent = eigen.filter((r) => recentMaanden.has(String(r.month).slice(0, 10)));
    const recentLijst = [...recentMaanden];
    uit.push({
      naam, waarde, kosten, roas: waarde / kosten, verkopen,
      eigenMaanden, eigenBereik: maandBereik(eigenMaanden[0], eigenMaanden[eigenMaanden.length - 1]), accountRoas: accountRoasIn(new Set(eigenMaanden)),
      recent: {
        roas: kostenRecent > 0 ? eigenRecent.reduce((s, r) => s + (Number(r.conversions_value) || 0), 0) / kostenRecent : null,
        verkopen: eigenRecent.reduce((s, r) => s + (Number(r.conversions) || 0), 0),
        bereik: maandBereik(recentLijst[0], recentLijst[recentLijst.length - 1]),
      },
    });
  }
  if (uit.length === 0) return null;
  return {
    maanden, bereik: maandBereik(maanden[0], maanden[maanden.length - 1]),
    accountRoas: accountRoasIn(inMaanden),
    accountVerkopen: alleAankoop.reduce((s, r) => s + (Number(r.conversions) || 0), 0),
    rijen: uit,
  };
}

/** Heeft deze campagne maar een deel van de maanden met meting? Dan staat haar eigen bereik erbij. */
function deelVanMaanden(v: VerkoopPerCampagne, r: VerkoopPerCampagne["rijen"][number]): boolean {
  return r.eigenMaanden.length < v.maanden.length;
}

/** "okt 2026 t/m nov 2026", of "de 4 van de 5 maanden waarin hij kosten had" als het bereik hetzelfde is maar er een maand zonder kosten tussen zit. */
function eigenPeriode(v: VerkoopPerCampagne, r: VerkoopPerCampagne["rijen"][number]): string {
  return r.eigenBereik !== v.bereik ? r.eigenBereik : `de ${r.eigenMaanden.length} van de ${v.maanden.length} maanden waarin hij kosten had`;
}

/** De regel met de verkoopwaarde per campagne (zonder oordeel). */
function verkoopTekst(ctx: AccountContext, v: VerkoopPerCampagne): string {
  return `Verkoopwaarde (aankoopacties) per campagne in de maanden met meting (${v.bereik}): ${v.rijen.map((r) => `${r.naam}${deelVanMaanden(v, r) ? ` (alleen ${eigenPeriode(v, r)})` : ""}: ${bedrag(ctx, r.waarde)} verkoopwaarde op ${bedrag(ctx, r.kosten)} kosten (ROAS ${formatRoas(r.roas)}, ${eenDecimaal(r.verkopen)} verkopen)`).join("; ")}.`;
}

// ── Remarketing (#34, #37) ──

const CONVERSIESTRATEGIEEN = new Set(["TARGET_CPA", "TARGET_ROAS", "MAXIMIZE_CONVERSIONS", "MAXIMIZE_CONVERSION_VALUE"]);

function remarketingPrestatie(ctx: AccountContext, campagnes: AccountContext["campaigns"]): { kosten: number; conversies: number; metCijfers: number } {
  let kosten = 0, conversies = 0, metCijfers = 0;
  for (const c of campagnes) {
    const x = campagneCijfers(ctx, c.campaign_name);
    if (!x) continue;
    metCijfers++;
    kosten += x.kosten;
    conversies += x.conversies;
  }
  return { kosten, conversies, metCijfers };
}

/**
 * Remarketing zonder één conversie: bewezen geen opbrengst (bewijsZonderOpbrengst tegen de CPA van het account in het
 * venster, dezelfde lat als #12), of nog te weinig kosten om dat te zeggen? Eén regel voor #34 en #37: op 17 december 2026
 * gaf #34 op exact hetzelfde feit Voldoende en #37 Onvoldoende.
 */
function remarketingZonderConversieBewijs(ctx: AccountContext, kosten: number): { bewijs: boolean; accCpa: number | null } {
  const acc = vensterAccount(ctx);
  const accCpa = safeDiv(acc.kosten, acc.conversies);
  const bewijs = accCpa != null && kosten > 0 && bewijsZonderOpbrengst({ kosten, conversies: 0, referentieCpa: accCpa }, DREMPELS.bewijsMaxKans).oordeel === "bewijs";
  return { bewijs, accCpa };
}

/**
 * #34 over de drie maanden tot en met het venster (jury 17 december 2026, derde ronde): kosten en conversies van deze
 * campagnes (ads_campaign_monthly, ook gestopte), en of dat aantal conversies bij de CPA van het account in dezelfde
 * maanden nog toeval kan zijn (bewijsZonderOpbrengst: de kans op zo weinig of minder). null zonder historie of zonder
 * account-CPA. Puur.
 */
function remarketingDrieMaanden(ctx: AccountContext, namen: readonly string[]): { kosten: number; conversies: number; accCpa: number; bereik: string; bewijs: boolean } | null {
  const maand = ctx.venster.maand;
  if (!maand || namen.length === 0) return null;
  const van = maandenTerug(maand, 2);
  const binnen = (m: string) => m >= van && m <= maand;
  const set = new Set(namen);
  const rijen = (ctx.campagneHistorie ?? []).filter((r) => set.has(r.campaign_name) && binnen(String(r.month).slice(0, 10)));
  const kosten = rijen.reduce((t, r) => t + (Number(r.cost) || 0), 0);
  const conversies = rijen.reduce((t, r) => t + (Number(r.conversions) || 0), 0);
  const acc = ctx.accountMaand.filter((r) => binnen(r.month.slice(0, 10)));
  const accCpa = safeDiv(acc.reduce((t, r) => t + (Number(r.cost) || 0), 0), acc.reduce((t, r) => t + (Number(r.conversions) || 0), 0));
  if (!(kosten > 0) || accCpa == null) return null;
  const bewijs = bewijsZonderOpbrengst({ kosten, conversies, referentieCpa: accCpa }, DREMPELS.bewijsMaxKans).oordeel === "bewijs";
  return { kosten, conversies, accCpa, bereik: maandBereik(van, maand), bewijs };
}

/**
 * Het advies bij een remarketingcampagne die op conversies biedt zonder conversies, PER TYPE (jury 17 december 2026:
 * "een micro-actie als secundair doel" stuurt niets, want secundaire acties sturen het bieden niet, en "een strategie op
 * bereik" bestaat voor Demand Gen niet). Puur.
 */
export function remarketingStrategieAdvies(types: readonly string[]): string {
  const delen: string[] = [];
  const set = new Set(types);
  if (set.has("DEMAND_GEN") || set.has("DISCOVERY")) delen.push("Demand Gen: geef de campagne een eigen conversiedoel (een campagnespecifiek doel met een actie die vaker voorkomt, bijvoorbeeld een productpagina- of winkelwagenbezoek, als primaire actie voor deze campagne), of bied op Klikken maximaliseren tot er volume is; een bereikstrategie (doel-CPM) heeft Demand Gen niet");
  if (set.has("DISPLAY")) delen.push("Display: een campagnespecifiek conversiedoel met meer volume, of Klikken maximaliseren; als bereik het doel is, zichtbare CPM");
  if (set.has("VIDEO")) delen.push("Video: doel-CPM of doel-CPV als bereik of weergaven het doel is, anders een campagnespecifiek conversiedoel met meer volume");
  if (delen.length === 0) delen.push("geef de campagne een campagnespecifiek conversiedoel met meer volume, of bied handmatig tot er volume is");
  return `${delen.join(". ")}. Een actie die alleen secundair (ter observatie) staat, stuurt het bieden niet.`;
}

// ── Koppelingen (#44) ──

function koppelingenOordeel(ctx: AccountContext): Oordeel {
  const detail = (ctx.conversieDetail ?? []).filter((a) => a.status !== "REMOVED");
  const shoppingNodig = actief(ctx).some((c) => c.campaign_type === "SHOPPING" || c.campaign_type === "PERFORMANCE_MAX");
  const merchant = [...new Set(actief(ctx).map((c) => c.shopping_merchant_id).filter((m): m is string => !!m && m !== "0"))];
  if (detail.length === 0 && merchant.length === 0) {
    const comments = shoppingNodig
      ? `Shopping/PMax-campagnes actief: Merchant Center is ooit gekoppeld${ctx.products.length === 0 ? ", maar er komen geen productcijfers binnen" : ""}. De koppelingen worden niet uitgelezen: controleer handmatig GA4, Merchant Center en Bedrijfsprofiel.`
      : "De koppelingen worden niet uitgelezen: controleer handmatig of GA4, Google Merchant Center (indien e-commerce) en Bedrijfsprofiel (indien lokaal) zijn gekoppeld.";
    return { score: "Niet beoordeeld", comments, confidence: "low" };
  }
  const t12 = actieTelling(ctx, in12(ctx));
  const ga4 = detail.filter((a) => /^GOOGLE_ANALYTICS_4/.test(String(a.type).toUpperCase()));
  // Stil alleen als hij ook als secundaire actie niets telde (all_conversions; jury 17 december 2026).
  const ga4Stil = ga4.filter((a) => a.status === "ENABLED" && (t12.get(String(a.id))?.telling ?? 0) <= 0 && (t12.get(String(a.id))?.alle ?? 0) <= 0);
  // GA4 alleen secundair en dubbele aankooptags: buiten deze functie (minder tekst in een functie die meer punten raken).
  const { ga4SecTekst, dubbelTekst, dubbelInKolom, dubbelAantal } = aankoopTagsBlok(ctx, detail, ga4);
  const lokaal = detail.filter((a) => String(a.origin ?? "").toUpperCase() === "GOOGLE_HOSTED" && a.status === "ENABLED");
  const delen: string[] = [];
  const mist: string[] = [];
  if (ga4.length > 0) {
    delen.push(`GA4: gekoppeld (${ga4.length} GA4-conversieactie(s): ${namenLijst(ga4.map((a) => a.name), 3)})${ga4Stil.length > 0 && (ctx.actieMaand ?? []).length > 0 ? `, waarvan ${ga4Stil.length} zonder enige conversie in de laatste 12 maanden, ook niet als secundaire actie (${namenLijst(ga4Stil.map((a) => a.name), 3)})` : ""}`);
    if (ga4SecTekst) delen.push(ga4SecTekst);
  } else {
    mist.push("GA4 (geen GA4-conversieactie; mogelijk gekoppeld zonder geïmporteerde conversies)");
  }
  if (shoppingNodig) {
    const producten = productAantal(ctx);
    if (merchant.length > 0) delen.push(`Merchant Center: ${merchant.length === 1 ? `id ${merchant[0]}` : `${merchant.length} id's (${merchant.slice(0, 3).join(", ")})`} op de Shopping/PMax-campagnes${producten > 0 ? `, ${getal(producten)} producten met cijfers` : ", maar er komen geen productcijfers binnen"}`);
    else mist.push("Merchant Center (geen merchant-id op de Shopping/PMax-campagnes)");
    if (merchant.length > 0 && producten === 0) mist.push("productcijfers uit Merchant Center");
  }
  if (lokaal.length > 0) delen.push(`Bedrijfsprofiel: lokale acties van Google aanwezig (${namenLijst(lokaal.map((a) => a.name), 2)})`);
  else delen.push("Bedrijfsprofiel: niet uit de data te zien (handmatig, indien lokaal)");
  // De feed achter de Merchant Center-koppeling (review 12 december 2026: #44 "Goed" bij ruim de helft van de producten met een fout).
  const feed = shoppingNodig ? feedGezondheid(ctx.shoppingProducten ?? null) : null;
  const merkFeed44 = feed ? feedMerkEnDubbelZin(ctx.shoppingProducten ?? []) : null;
  const feedProbleem = !!feed && (feed.fout / feed.totaal > 0.1 || feed.metLabel === 0 || !!merkFeed44?.probleem);
  if (feed) {
    const anderNergens = feed.nergensAnder > 0 ? `; van de ${getal(feed.nergens)} producten in geen enkele campagne (uitgesplitst in #29) hebben er ${getal(feed.nergensAnder)} nog een ander issue (${feed.nergensAnderIssues}), ernst per issue niet opgeslagen` : "";
    delen.push(`Feed: ${getal(feed.fout)} van de ${getal(feed.totaal)} producten met een feedfout (ERROR, buiten 'in geen campagne'${feed.fouten ? `; meest voorkomend: ${feed.fouten}` : ""}${anderNergens}), ${feed.metLabel === 0 ? "geen enkel product met een custom label (geen indeling op marge, bestseller of seizoen mogelijk)" : `${getal(feed.metLabel)} met een custom label`}`);
    if (merkFeed44?.tekst) delen.push(merkFeed44.tekst.trim().replace(/\.$/, ""));
  }
  if (dubbelTekst) delen.push(dubbelTekst.replace(/\.$/, ""));
  // Een aankoopactie die een winkelwagen meet of veel meer telt dan de echte aankopen (jury 17 december 2026, derde ronde:
  // "Purchase (Page load .../cart)" met zes keer de aankopen, nergens gemeld).
  const tvA = actieTelling(ctx, inVenster(ctx));
  const hoofdA = detail.filter((a) => a.includeInConversionsMetric && a.status === "ENABLED" && String(a.category).toUpperCase() === "PURCHASE")
    .map((a) => ({ id: String(a.id), telling: tvA.get(String(a.id))?.telling ?? 0 }))
    .sort((a, b) => b.telling - a.telling)[0] ?? null;
  const alleA = new Map([...tvA].map(([id, t]) => [id, t.alle ?? t.telling]));
  const verdacht = verdachteAankoopacties(detail.map((a) => ({ ...a, id: String(a.id) })), alleA, hoofdA && hoofdA.telling > 0 ? hoofdA : null);
  if (verdacht.length > 0) {
    delen.push(`Verkeerd ingedeeld als aankoop (${ctx.venster.kort}): ${namenLijst(verdacht.map((v) => `'${v.naam}' ${eenDecimaal(v.alle)}${v.reden === "winkelwagen" ? " (meet een winkelwagenpagina)" : ` (meer dan ${AANKOOP_TE_VEEL_FACTOR} keer de ${eenDecimaal(hoofdA!.telling)} aankopen in de kolom)`}${v.inKolom ? ", telt in de conversiekolom" : ", telt buiten de kolom (alle conversies)"}`), 3)}. Zo'n actie telt bezoekers als kopers: ${verdacht.some((v) => v.inKolom) ? "in de kolom stuurt dat de biedingen op winkelwagenbezoek" : "buiten de kolom vervuilt het 'Alle conversies' en elke vergelijking met GA4"}. Geef hem de categorie winkelwagen (of verwijder hem)`);
  }
  const comments = `${delen.join(". ")}.${mist.length > 0 ? ` Niet gevonden in de data: ${mist.join("; ")}. Controleer dat handmatig.` : ""}`;
  if (dubbelInKolom || verdacht.some((v) => v.inKolom)) return { score: "Onvoldoende", comments, confidence: "medium" };
  if (verdacht.length > 0) return { score: "Voldoende", comments, confidence: "medium" };
  if (dubbelAantal > 0) return { score: "Voldoende", comments, confidence: "medium" };
  if (mist.length > 0) return { score: "Voldoende", comments, confidence: "medium" };
  if (ga4Stil.length > 0 || feedProbleem) return { score: "Voldoende", comments, confidence: "medium" };
  return { score: "Goed", comments, confidence: "medium" };
}

/**
 * #29: een heel merk in geen campagne, terwijl een campagne met dat merk in de naam niet meer aan staat (jury 17 december
 * 2026, derde ronde: een heel merk in #29 en de gepauzeerde PMax met dat merk in de naam in #40, zonder verband).
 * Leeg zonder zo'n paar.
 */
function merkGestoptZin(ctx: AccountContext): string {
  const heel = nergensPerMerk(ctx.shoppingProducten ?? []).heelMerk.filter((m) => m.nergensOpVoorraad > 0);
  if (heel.length === 0) return "";
  const aan = new Set(actief(ctx).map((c) => c.campaign_name));
  const lopen = campagneLopen(ctx.campagneHistorie ?? []).filter((l) => !aan.has(l.naam) && (l.type === "SHOPPING" || l.type === "PERFORMANCE_MAX"));
  const paren: string[] = [];
  for (const m of heel) {
    const woord = m.merk.split(/\s+/).find((w) => w.length >= 4);
    if (!woord || [...aan].some((n) => compact(n).includes(compact(woord)))) continue;
    const c = lopen.filter((l) => compact(l.naam).includes(compact(woord))).sort((a, b) => b.laatste.localeCompare(a.laatste))[0];
    if (c) paren.push(`${m.merk} stond in ${c.naam}, die niet meer aan staat (laatste kosten ${maandBereik(c.laatste, c.laatste)}, zie #40)`);
  }
  return paren.length > 0 ? ` Verband met gestopte campagnes: ${paren.slice(0, 3).join("; ")}. Daarmee viel dat merk uit de advertenties; was dat geen bewuste keuze, zet het dan in een lopende campagne.` : "";
}

/** #44: onder dit deel van de aankopen in Google Ads ziet GA4 te weinig om het verschil als normaal te lezen. */
const GA4_GAT_MAX = 0.6;
/** Zoveel maanden met beide tellingen zijn nodig voor een eigen norm van de GA4-verhouding (#44). */
const GA4_NORM_MIN_MAANDEN = 6;

/**
 * #44: de verhouding GA4-aankopen (alle conversies, de hoogste GA4-aankoopactie per maand) tegen de hoofdaankoopactie
 * (conversiekolom) per maand over de reeks, met de mediaan tot en met het venster en de eerste maand erna als die er is.
 * null zonder maanden met beide tellingen. Puur op de context.
 */
function ga4Norm(ctx: AccountContext, hoofdId: string, ga4Ids: readonly string[]): { mediaan: number; maanden: number; erna: { maand: string; verhouding: number } | null } | null {
  const maand = ctx.venster.maand;
  if (!maand) return null;
  const per = new Map<string, { hoofd: number; ga4: Map<string, number> }>();
  const ga4 = new Set(ga4Ids);
  for (const r of ctx.actieMaand ?? []) {
    const id = String(r.conversion_action_id);
    if (id !== hoofdId && !ga4.has(id)) continue;
    const m = String(r.month).slice(0, 10);
    const t = per.get(m) ?? { hoofd: 0, ga4: new Map<string, number>() };
    if (id === hoofdId) t.hoofd += Number(r.conversions) || 0;
    else t.ga4.set(id, (t.ga4.get(id) ?? 0) + (Number(r.all_conversions ?? r.conversions) || 0));
    per.set(m, t);
  }
  const verhouding = (t: { hoofd: number; ga4: Map<string, number> }) => (t.hoofd > 0 && t.ga4.size > 0 ? Math.max(...t.ga4.values()) / t.hoofd : null);
  const tot = [...per.entries()].filter(([m]) => m <= maand && m > maandenTerug(maand, 12)).map(([, t]) => verhouding(t)).filter((x): x is number => x != null && x > 0);
  const mediaan = median(tot);
  if (mediaan == null) return null;
  const na = [...per.entries()].filter(([m]) => m > maand).sort((a, b) => a[0].localeCompare(b[0]))[0];
  const v = na ? verhouding(na[1]) : null;
  return { mediaan, maanden: tot.length, erna: na && v != null ? { maand: maandNaam(na[0]), verhouding: v } : null };
}

/** #10: vanaf zoveel gesprekken in het venster zijn telefoongesprekken buiten de kolom een bevinding. */
const BEL_MIN_GESPREKKEN = 10;

/**
 * #10 bij een webshop: telefoongesprekken uit advertenties die alleen secundair tellen (jury 17 december 2026, derde
 * ronde: tientallen gesprekken in een maand bij producten van duizenden dollars, buiten de kolom, nergens genoemd). Wie belt,
 * koopt vaak telefonisch; buiten de kolom weet het bieden daar niets van. null zonder zulke gesprekken.
 */
function belZin(ctx: AccountContext, detail: readonly ActieInfo[]): string | null {
  if (!isEcommerce(ctx)) return null;
  const tv = actieTelling(ctx, inVenster(ctx));
  const bellen = detail.filter((a) => a.status === "ENABLED" && !a.includeInConversionsMetric
    && (/PHONE_CALL/i.test(String(a.category)) || /^(AD_CALL|WEBSITE_CALL|CLICK_TO_CALL)$/i.test(String(a.type))) && !/^GOOGLE_ANALYTICS/i.test(String(a.type)));
  const metGesprekken = bellen.filter((a) => (tv.get(String(a.id))?.alle ?? 0) > 0);
  const n = metGesprekken.reduce((t, a) => t + (tv.get(String(a.id))?.alle ?? 0), 0);
  if (n < BEL_MIN_GESPREKKEN) return null;
  return `Telefoongesprekken uit advertenties: ${eenDecimaal(n)} in ${ctx.venster.kort} (${namenLijst(metGesprekken.map((a) => a.name), 2)}), alleen secundair: ze tellen niet in de conversies en niet in de ROAS, en het bieden weet er niets van. Bij een webshop waar klanten ook telefonisch kopen, is dat omzet die de campagnes niet zien: importeer de telefonische verkopen (offline conversies), of geef de gesprekken een waarde die bij de kans op een verkoop past.`;
}

/** Vanaf dit deel van de feed zonder merk is het een feedprobleem (#29, #44). */
const ZONDER_MERK_MAX_AANDEEL = 0.05;

/**
 * Het merk over de HELE feed en dezelfde producten twee keer (jury 17 december 2026, derde ronde): bijna vier op de tien
 * producten zonder merk werd alleen genoemd voor de producten in geen campagne, en dubbele producten (een oude feed naast
 * de Shopping-app, kosten op beide) werden niet gezien. Een zin voor #29 en #44; `probleem` drukt het oordeel. Puur.
 */
function feedMerkEnDubbelZin(producten: readonly ShoppingProduct[]): { tekst: string; probleem: boolean } {
  if (producten.length === 0) return { tekst: "", probleem: false };
  const zonder = zonderMerk(producten);
  const aandeel = zonder / producten.length;
  const dubbel = feedDuplicaten(producten);
  const delen: string[] = [];
  if (zonder > 0 && aandeel >= ZONDER_MERK_MAX_AANDEEL) delen.push(`Over de hele feed hebben ${getal(zonder)} van de ${getal(producten.length)} producten (${Math.round(aandeel * 100)}%) geen merk (brand): Google gebruikt het merk om producten aan zoekopdrachten te koppelen, en zonder merk is er geen productgroep of rapportage per merk. Vul het merk in de feed (of met een feedregel in Merchant Center).`);
  // Niet "de twee exemplaren delen vertoningen en historie" (review 17 december 2026, punt 10: niet getoetst tegen de cijfers
  // per product). Wel zeker: twee ids zijn voor Google twee producten.
  if (dubbel.groepen > 0) delen.push(`${getal(dubbel.groepen)} product(en) staan twee keer in de feed, met dezelfde titel, één keer met een id uit de Shopping-app en één keer met een eigen id (bijv. ${namenLijst(dubbel.voorbeelden.map((t) => `'${t}'`), 2)})${dubbel.andereprijs > 0 ? `; bij ${getal(dubbel.andereprijs)} daarvan met een andere prijs` : ""}. Voor Google zijn dat twee producten. Houd één bron (met de juiste prijs en voorraad) en sluit de andere uit.`);
  return { tekst: delen.length > 0 ? ` ${delen.join(" ")}` : "", probleem: delen.length > 0 };
}

/**
 * De feed uit ads_shopping_products: hoeveel producten in geen enkele campagne staan, met een fout, en met een custom
 * label; de meest voorkomende problemen. null zonder producten.
 *
 * De ernst staat per product (issue_severity: het zwaarste issue), niet per issue, en 'not_eligible_in_any_campaign' is
 * zelf ERROR (review 16 december 2026: #44 meldde 551 feedfouten waar #29 er 4 vond). Daarom:
 *   - fout: een product met ERROR dat WEL in een campagne mag staan; dan komt de ERROR van een ander issue, zeker een
 *     feedfout;
 *   - nergensAnder: een product in geen campagne met nog een ander issue; of dat andere issue een fout of een
 *     waarschuwing is, is niet opgeslagen. Het telt dus niet als feedfout, en de tekst zegt dat.
 */
export function feedGezondheid(producten: readonly ShoppingProduct[] | null): {
  totaal: number; nergens: number; nergensAandeel: number; nergensAnder: number; nergensAnderIssues: string;
  fout: number; fouten: string; metLabel: number;
} | null {
  if (!producten || producten.length === 0) return null;
  const codes = (p: ShoppingProduct) => String(p.issues ?? "").split(",").map((x) => x.trim().toLowerCase()).filter(Boolean);
  const NERGENS = "not_eligible_in_any_campaign";
  const isNergens = (p: ShoppingProduct) => codes(p).includes(NERGENS);
  const nergens = producten.filter(isNergens);
  const isFout = (p: ShoppingProduct) => String(p.issue_severity ?? "").toUpperCase() === "ERROR";
  const top = (lijst: readonly ShoppingProduct[]) => {
    const per = new Map<string, number>();
    for (const p of lijst) for (const c of codes(p)) if (c !== NERGENS) per.set(c, (per.get(c) ?? 0) + 1);
    return [...per].sort((a, b) => b[1] - a[1]).slice(0, 3).map(([c, n]) => `${c} ${getal(n)}x`).join(", ");
  };
  const nergensAnder = nergens.filter((p) => codes(p).some((c) => c !== NERGENS));
  const fout = producten.filter((p) => !isNergens(p) && isFout(p));
  const metLabel = producten.filter((p) => [p.custom_label_0, p.custom_label_1, p.custom_label_2, p.custom_label_3, p.custom_label_4].some((l) => !!l && String(l).trim() !== "")).length;
  return {
    totaal: producten.length, nergens: nergens.length, nergensAandeel: nergens.length / producten.length,
    nergensAnder: nergensAnder.length, nergensAnderIssues: top(nergensAnder), fout: fout.length, fouten: top(fout), metLabel,
  };
}

/**
 * #29: de producten in geen enkele campagne per merk, met voorraad, en de merken die in twee spellingen in de feed staan
 * (verbeterplan punt 10: "557 producten in geen campagne" zei niet dat daar hele merken bij zaten). Leeg zonder zulke
 * producten of zonder merk in de feed.
 */
function nergensMerkZin(producten: readonly ShoppingProduct[]): string {
  const n = nergensPerMerk(producten);
  if (n.merken.length === 0 && n.zonderMerk === 0) return "";
  const delen: string[] = [];
  if (n.merken.length > 0) {
    const lijst = n.merken.slice(0, 6).map((m) => `${m.merk} ${getal(m.nergens)}${m.nergens === m.totaal ? " (het hele merk)" : ` van ${getal(m.totaal)}`}${m.nergensOpVoorraad < m.nergens ? `, ${getal(m.nergensOpVoorraad)} op voorraad` : ""}`);
    delen.push(`Per merk: ${lijst.join("; ")}${n.merken.length > 6 ? `; +${n.merken.length - 6} merken` : ""}`);
  }
  if (n.zonderMerk > 0) delen.push(`${getal(n.zonderMerk)} zonder merk in de feed${n.zonderMerkOpVoorraad < n.zonderMerk ? ` (${getal(n.zonderMerkOpVoorraad)} op voorraad)` : ""}`);
  const heel = n.heelMerk.filter((m) => m.nergensOpVoorraad > 0);
  const kans = heel.length > 0 ? ` Hele merken op voorraad staan in geen enkele campagne (${namenLijst(heel.map((m) => m.merk), 4)}): dat is omzet die niet geadverteerd wordt; neem ze op, of sluit ze bewust uit.` : "";
  const varianten = spellingVarianten(producten).filter((v) => n.merken.some((m) => m.merk === v.kort || m.merk === v.lang));
  const spelling = varianten.length > 0 ? ` Mogelijk hetzelfde merk in twee spellingen: ${varianten.slice(0, 3).map((v) => `'${v.kort}' (${getal(v.aantalKort)}) en '${v.lang}' (${getal(v.aantalLang)})`).join("; ")}; een productgroep op merk mist dan de andere spelling.` : "";
  return ` ${delen.join("; ")}.${kans}${spelling}`;
}

/**
 * #29: producten die nu niet vertoond worden maar in de laatste 30 dagen wel kosten maakten, bij naam en bedrag, met hun plaats
 * in de kosten van de feed (jury 19 december 2026: een uitverkochte topverkoper, de op één na duurste van de feed, stond er niet
 * bij). Leeg zonder zulke producten.
 */
/** Review ronde 12: "verkochten" alleen als minstens één product waarde had; anders "kosten maakten". */
function afgekeurdZin(ctx: AccountContext): string {
  const a = afgekeurdMetKosten(ctx.shoppingProducten ?? [], 3);
  if (a.length === 0) return "";
  return ` Nu niet vertoond, maar met kosten in de laatste 30 dagen: ${a.map((p) => `'${p.titel}' (${bedrag(ctx, p.kosten)} kosten${p.waarde > 0 ? `, ${bedrag(ctx, p.waarde)} waarde` : ""}, nummer ${getal(p.rang)} op kosten in de feed; ${p.issues})`).join("; ")}. Dat zijn producten die ${a.some((p) => p.waarde > 0) ? "verkochten" : "kosten maakten"} en nu wegvallen: ${a.some((p) => /out_of_stock/.test(p.issues)) ? "vul de voorraad aan of zet een vervanger in de campagne" : "los het probleem in Merchant Center op"}.`;
}

/**
 * #29: producten zonder merk in de feed waarvan het eerste titelwoord vaak terugkomt (jury 19 december 2026: een hele merklijn
 * zonder brand, het merk van de grootste Shopping-campagne). Met de lopende campagne die het woord in de naam draagt. Leeg
 * zonder zulke groep.
 */
function merkUitTitelZin(ctx: AccountContext): string {
  const g = merkUitTitel(ctx.shoppingProducten ?? []).slice(0, 3);
  if (g.length === 0) return "";
  const campagneVan = (w: string) => actief(ctx).find((c) => new RegExp(`\\b${w.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\b`, "i").test(c.campaign_name))?.campaign_name ?? null;
  const delen = g.map((x) => {
    const c = campagneVan(x.woord);
    return `'${x.woord}' in de titel van ${getal(x.aantal)} producten${x.metKosten > 0 ? ` (${getal(x.metKosten)} met kosten, samen ${bedrag(ctx, x.kosten)})` : ""}${x.feedMerk && x.feedMerk !== x.woord ? `, elders in de feed als merk '${x.feedMerk}'` : ""}${c ? `, het merk van de campagne ${c}` : ""}`;
  });
  return ` Zonder merk, met het merk vermoedelijk in de titel: ${delen.join("; ")}. Vul het merk voor die producten (een feedregel op het eerste woord van de titel volstaat): een productgroep of uitsluiting op merk mist ze nu.`;
}

/** #29: de feedproblemen per type, ook waarschuwingen (verbeterplan punt 10: low_manual_bids werd niet gelezen). Leeg zonder. */
function feedProblemenZin(producten: readonly ShoppingProduct[]): string {
  const per = feedProblemenPerType(producten);
  if (per.length === 0) return "";
  const ernst = (e: string) => (e === "fout" ? "fout" : e === "waarschuwing" ? "waarschuwing" : "ernst per issue onbekend");
  return ` Feedproblemen per type: ${per.slice(0, 4).map((p) => `${p.code} ${getal(p.aantal)}x (${ernst(p.ernst)}${FEEDCODE_UITLEG[p.code] ? `: ${FEEDCODE_UITLEG[p.code]}` : ""})`).join("; ")}.`;
}

// ── AI Max, zoekpagina's en assetcijfers (jury 19 december 2026) ──

/**
 * #15: AI Max per lopende zoekcampagne (match_source in de zoektermen van het venster), zuiver (zonder eigen zoekwoord) en
 * gemengd (een eigen zoekwoord en AI Max samen) apart. Onvoldoende alleen bij BEWEZEN verlies in een campagne: zuiver en
 * gemengd samen boven BEWIJS_FACTOR_NUL keer de CPA van Search, met nul conversies. Een campagne waar AI Max wel converteert,
 * wordt niet als verlies gemeld (tegenvoorbeeld: gemengd met conversies). null zonder AI Max-termen (dan het oude oordeel).
 */
function aiMaxOordeel(ctx: AccountContext): Oordeel | null {
  const zoek = new Set([...actief(ctx), ...(ctx.nietMeerIngeschakeld ?? [])].filter((c) => c.campaign_type === "SEARCH").map((c) => c.campaign_name));
  const lopend = new Set(actief(ctx).filter((c) => c.campaign_type === "SEARCH").map((c) => c.campaign_name));
  const per = aiMaxPerCampagne(ctx.searchTerms, zoek);
  if (per.length === 0) return null;
  const cpa = cpaVanType(ctx, "SEARCH");
  const drempel = cpa != null ? BEWIJS_FACTOR_NUL * cpa : null;
  const verlies = per.filter((c) => lopend.has(c.campagne) && drempel != null && c.zuiver.conversies + c.gemengd.conversies === 0 && c.zuiver.kosten + c.gemengd.kosten >= drempel);
  const deel = (x: { kosten: number; conversies: number; waarde: number; termen: number }) => `${bedrag(ctx, x.kosten)} (${getal(x.termen)} ${x.termen === 1 ? "term" : "termen"}), ${eenDecimaal(x.conversies)} ${x.conversies === 1 ? "conversie" : "conversies"}${x.waarde >= 1 ? `, ${bedrag(ctx, x.waarde)} waarde` : ""}`;
  const regel = (c: (typeof per)[number]) => {
    const delen = [c.zuiver.termen > 0 ? `zonder eigen zoekwoord ${deel(c.zuiver)}` : null, c.gemengd.termen > 0 ? `samen met een eigen zoekwoord ${deel(c.gemengd)}` : null].filter(Boolean);
    const isVerlies = verlies.includes(c);
    const duur = isVerlies && c.duurste.length > 0 ? `; duurste termen zonder conversie: ${namenLijst(c.duurste.map((t) => `'${t.term}' (${bedrag(ctx, t.kosten)})`), 3)}` : "";
    return `${c.campagne}${lopend.has(c.campagne) ? "" : " (staat niet meer aan)"}: ${delen.join("; ")}${duur}${isVerlies ? " (verlies)" : ""}`;
  };
  const drempelZin = drempel != null ? ` Bewijs van verlies: samen meer dan ${bedrag(ctx, drempel)} (${BEWIJS_FACTOR_NUL}x de CPA van Search, ${bedrag(ctx, cpa!)}) zonder één conversie.` : " Zonder conversies in Search is geen drempel voor verlies te bepalen.";
  const basis = `AI Max (zoektermen die niet uit een eigen zoekwoord komen) in ${ctx.venster.kort}, per zoekcampagne: ${per.slice(0, 4).map(regel).join(". ")}.${drempelZin}`;
  if (verlies.length > 0) {
    const kosten = verlies.reduce((t, c) => t + c.zuiver.kosten + c.gemengd.kosten, 0);
    const namen = verlies.map((c) => c.campagne);
    const goed = per.filter((c) => !verlies.includes(c) && c.zuiver.conversies + c.gemengd.conversies > 0).map((c) => c.campagne);
    return {
      score: "Onvoldoende",
      comments: `${basis} Zet in ${namenLijst(namen, 2)} de zoektermuitbreiding van AI Max uit, of sluit de termen zonder conversie uit; ${goed.length > 0 ? `in ${namenLijst(goed, 2)} levert AI Max wel conversies op: laat dat per campagne staan.` : "beoordeel het per campagne, niet over het hele account."}`,
      confidence: "high",
      geld: { bedrag: kosten, actie: `AI Max zonder conversies uitzetten in ${namenLijst(namen, 2)} (${bedrag(ctx, kosten)} in ${ctx.venster.kort})` },
    };
  }
  return { score: "Voldoende", comments: `${basis} Geen campagne haalt de drempel voor bewezen verlies: volg de zoektermen van AI Max per campagne en sluit wat niet past uit.`, confidence: "medium" };
}

/** Vanaf dit deel van de advertentiekosten van de zoekcampagnes is landen op de zoekresultaatpagina een bevinding (#14). */
const ZOEKPAGINA_MIN_AANDEEL = 0.05;

/**
 * #14: advertenties die landen op de zoekresultaatpagina van de site (/search?, ?q=), met kosten, CPA en ROAS naast de
 * productpagina's en categoriepagina's (jury 19 december 2026: een duur pad dat nergens genoemd werd). De vergelijking op de
 * CPA en op de waarde: een zoekpagina die op waarde beter scoort dan de categoriepagina's, heet niet "duur". Leeg onder
 * ZOEKPAGINA_MIN_AANDEEL.
 */
function zoekpaginaZin(ctx: AccountContext): string {
  const zoek = new Set([...actief(ctx), ...(ctx.nietMeerIngeschakeld ?? [])].filter((c) => c.campaign_type === "SEARCH").map((c) => c.campaign_name));
  for (const r of ctx.campaignMonthly) if (r.campaign_type === "SEARCH") zoek.add(r.campaign_name);
  const l = landingsSoorten(ctx.creatives, zoek, eindadressen);
  const totaal = l.per.zoekpagina.kosten + l.per.categorie.kosten + l.per.product.kosten + l.per.overig.kosten;
  const z = l.per.zoekpagina;
  if (!(totaal > 0) || z.kosten / totaal < ZOEKPAGINA_MIN_AANDEEL) return "";
  const webshop = isEcommerce(ctx);
  const cijfers = (x: typeof z) => `${bedrag(ctx, x.kosten)}, ${eenDecimaal(x.conversies)} conversies${x.conversies > 0 ? ` (CPA ${bedrag(ctx, x.kosten / x.conversies)})` : ""}${webshop || x.waarde > 0 ? `, ROAS ${eenDecimaal(x.waarde / x.kosten)}` : ""}`;
  const naast = [
    l.per.product.kosten > 0 ? `productpagina's ${cijfers(l.per.product)}` : null,
    l.per.categorie.kosten > 0 ? `categoriepagina's ${cijfers(l.per.categorie)}` : null,
  ].filter(Boolean);
  const zCpa = z.conversies > 0 ? z.kosten / z.conversies : Infinity;
  const p = l.per.product;
  const productBeter = p.kosten > 0 && p.conversies > 0 && p.kosten / p.conversies < zCpa && p.waarde / p.kosten >= z.waarde / z.kosten;
  const duur = l.duursteZoekpaginas.slice(0, 3).map((x) => `'${x.zoekopdracht}' (${bedrag(ctx, x.kosten)})`);
  return `Landt op de zoekresultaatpagina van de site: ${cijfers(z)} (${Math.round((z.kosten / totaal) * 100)}% van de advertentiekosten van de zoekcampagnes in ${ctx.venster.kort})${naast.length > 0 ? `, tegen ${naast.join("; ")}` : ""}. Duurste zoekpagina's: ${duur.join(", ")}. ${productBeter ? "De productpagina's doen het op CPA en op waarde beter: laat zoekwoorden op een model of product landen op de productpagina van dat model, niet op een zoekresultaat waar de bezoeker opnieuw moet kiezen." : "Een zoekresultaatpagina laat de bezoeker opnieuw kiezen: test voor zoekwoorden op een model of product de productpagina als landingspagina."}`;
}

/**
 * #48 zonder prestatielabel: de kosten en conversies per asset over het syncvenster. Assets met kosten boven
 * ASSET_ZWAK_CPA_FACTOR keer de CPA van de assetcijfers en nul conversies heten zwak, met naam. null zonder cijfers per asset.
 */
function assetCijferOordeel(ctx: AccountContext, stand: PmaxAssetStand, groepen: number, types: string[]): Oordeel | null {
  const z = assetsZonderConversie(stand.assets);
  if (!z) return null;
  const zwakKosten = z.zwak.reduce((t, a) => t + a.kosten, 0);
  const basis = `${getal(stand.assets.length)} assetkoppelingen over ${groepen} groep(en) in de ${stand.actievePmax.length} actieve PMax-campagne(s), ${bedrag(ctx, z.kosten)} kosten aan de assets toegerekend over het syncvenster (de cijfers per asset overlappen: een advertentie toont meer assets tegelijk). Types aanwezig: ${types.join(", ")}. Het prestatielabel levert de API niet meer; het oordeel staat daarom op de kosten en conversies per asset, tegen de CPA over alle assets (${bedrag(ctx, z.cpa)}).`;
  if (z.zwak.length === 0) return { score: "Goed", comments: `${basis} Geen asset heeft meer dan ${ASSET_ZWAK_CPA_FACTOR}x die CPA aan kosten zonder één conversie.`, confidence: "medium" };
  const lijst = namenLijst(z.zwak.map((a) => `'${a.tekst.slice(0, 50)}' (${a.type.toLowerCase().replace(/_/g, " ")}, ${a.campagne}, ${bedrag(ctx, a.kosten)})`), 4);
  return {
    score: zwakKosten > 0.2 * z.kosten ? "Onvoldoende" : "Voldoende",
    comments: `${basis} Zonder één conversie bij meer dan ${ASSET_ZWAK_CPA_FACTOR}x die CPA (${bedrag(ctx, ASSET_ZWAK_CPA_FACTOR * z.cpa)}): ${lijst}${z.zwak.length > 4 ? `, +${z.zwak.length - 4} meer` : ""}. Vervang die assets door varianten op de koppen en beelden die wel converteren.`,
    confidence: "medium",
  };
}

// ── Accountgezondheid (#51) ──

/** primary_status_reasons -> tekst en ernst. Ernstig: iets staat (deels) stil of is verkeerd ingesteld. */
const STATUSREDENEN: Record<string, { tekst: string; ernst: "ernstig" | "beperkt" | "info" }> = {
  HAS_ADS_DISAPPROVED: { tekst: "afgekeurde advertenties", ernst: "ernstig" },
  BIDDING_STRATEGY_MISCONFIGURED: { tekst: "biedstrategie verkeerd ingesteld", ernst: "ernstig" },
  MISSING_INVOICE: { tekst: "ontbrekende factuurgegevens", ernst: "ernstig" },
  HAS_ADS_LIMITED_BY_POLICY: { tekst: "advertenties beperkt door beleid", ernst: "beperkt" },
  BIDDING_STRATEGY_LIMITED: { tekst: "biedstrategie beperkt (bijvoorbeeld door een CPC-plafond)", ernst: "beperkt" },
  BIDDING_STRATEGY_CONSTRAINED: { tekst: "biedstrategie begrensd", ernst: "beperkt" },
  BUDGET_CONSTRAINED: { tekst: "beperkt door budget", ernst: "beperkt" },
  BIDDING_STRATEGY_LEARNING: { tekst: "biedstrategie in de leerfase", ernst: "info" },
  ONLEESBAAR: { tekst: "beperkt, maar de reden is niet leesbaar (Google gaf UNKNOWN): kijk de status in Google Ads na", ernst: "beperkt" },
  BIEDSTRATEGIE_GEPAUZEERD: { tekst: "biedstrategie gepauzeerd (bidding_strategy_system_status PAUSED): Google biedt daar niet", ernst: "beperkt" },
};
/** Een campagne die beperkt is zonder leesbare reden (Google gaf alleen UNKNOWN of niets). */
const REDEN_ONLEESBAAR = "ONLEESBAAR";
/** Een lopende campagne waarvan de biedstrategie op PAUSED staat (bidding_strategy_system_status). */
const BIED_PAUZE = "BIEDSTRATEGIE_GEPAUZEERD";
const GEEN_REDEN = new Set(["UNKNOWN", "UNSPECIFIED", "CAMPAIGN_ENDED", "CAMPAIGN_PAUSED", "AD_GROUPS_PAUSED", "CAMPAIGN_REMOVED", "CAMPAIGN_PENDING"]);

/**
 * #51 met de levering (jury 18 december 2026): een account dat sinds een paar dagen niets meer levert (een betaling, de
 * accountstatus), is Onvoldoende, wat de status van de campagnes ook zegt; losse dagen zonder levering zijn hoogstens
 * Voldoende. Zonder dagcijfers (niet gelezen) het oordeel op de status, zoals vóór 18 december 2026.
 */
function gezondheidOordeel(ctx: AccountContext): Oordeel {
  const lev = leveringVan(ctx);
  const basis = gezondheidOpStatus(ctx, lev?.stil ?? null);
  const geldKlein = (n: number) => (n < 10 ? bedragMetCenten(ctx, n) : bedrag(ctx, n));
  // Wat de stilval kost en wat de wijzigingsgeschiedenis zegt (stilval.ts, jury 19 december 2026).
  const gemist = lev?.stil ? gemistBijStilval(lev, stilvalMaatstaf(ctx, lev.stil.sinds)) : null;
  const diagnose = lev?.stil ? stilvalDiagnose(lev, ctx.stilvalWijzigingen ?? null) : null;
  const zin = lev ? leveringZin(lev, geldKlein, { gemist: gemist && lev ? gemistZin(gemist, lev, geldKlein) : null, diagnose: diagnose?.tekst ?? null }) : null;
  if (!lev || !zin || basis.score === "Niet beoordeeld" && basis.comments === "Geen lopende campagnes.") return basis;
  if (lev.stil) return { score: "Onvoldoende", comments: `${zin} ${basis.comments}`, confidence: "high" };
  return { score: basis.score === "Goed" ? "Voldoende" : basis.score, comments: `${zin} ${basis.comments}`, confidence: basis.confidence };
}

/**
 * De maatstaf voor wat een stilval kost (stilval.ts): de ROAS van dezelfde maand VORIG jaar als de maand van de stilval (de
 * seizoensnorm), met de waarde per dag van toen; zonder waarde (een leadaccount) de CPA van de venstermaand. Leeg als geen van
 * beide te rekenen is.
 */
function stilvalMaatstaf(ctx: AccountContext, sinds: string): Parameters<typeof gemistBijStilval>[1] {
  const maandVj = `${Number(sinds.slice(0, 4)) - 1}-${sinds.slice(5, 7)}-01`;
  const rij = ctx.accountMaand.find((r) => r.month.slice(0, 10) === maandVj);
  const kosten = Number(rij?.cost) || 0, waarde = Number(rij?.conversions_value) || 0;
  const dagenInMaand = new Date(Date.UTC(Number(maandVj.slice(0, 4)), Number(maandVj.slice(5, 7)), 0)).getUTCDate();
  if (isEcommerce(ctx) && kosten > 0 && waarde > 0) {
    return { roas: { waarde: waarde / kosten, bron: maandNaam(maandVj) }, vorigJaarWaardePerDag: waarde / dagenInMaand };
  }
  const v = ctx.venster.maand ? ctx.accountMaand.find((r) => r.month.slice(0, 10) === ctx.venster.maand) : null;
  const vk = Number(v?.cost) || 0, vc = Number(v?.conversions) || 0;
  return vk > 0 && vc > 0 ? { cpa: { waarde: vk / vc, bron: ctx.venster.kort } } : {};
}

function gezondheidOpStatus(ctx: AccountContext, stil: Levering["stil"] = null): Oordeel {
  const lopend = actief(ctx).filter((c) => !["ENDED", "PAUSED", "REMOVED"].includes(String(c.primary_status ?? "").toUpperCase()));
  if (lopend.length === 0) return { score: "Niet beoordeeld", comments: "Geen lopende campagnes.", confidence: "low" };
  // Zonder migratie 135 (of vóór de eerste sync daarna) staat primary_status nergens: dan is er niets te beoordelen.
  if (!lopend.some((c) => c.primary_status != null && c.primary_status !== "")) {
    return { score: "Niet beoordeeld", comments: "De status van de campagnes (primary_status) is niet gesynchroniseerd; de accountgezondheid is niet te toetsen.", confidence: "low" };
  }
  // De stand van vandaag, niet van het venster (jury 17 december 2026: #12 ging over november, #51 zei niet over wanneer).
  const wanneer = `Stand bij de laatste sync (${standDatum(ctx) ?? "datum onbekend"}), niet over ${ctx.venster.kort}:`;
  const perReden = new Map<string, string[]>();
  for (const c of lopend) {
    const redenen = String(c.primary_status_reasons ?? "").split(",").map((x) => x.trim().toUpperCase()).filter(Boolean);
    const bekend = redenen.filter((r) => !GEEN_REDEN.has(r));
    for (const r of bekend) perReden.set(r, [...(perReden.get(r) ?? []), c.campaign_name]);
    // Beperkt (of niet geschikt) zonder leesbare reden: niet stil overslaan (jury 17 december 2026: zeven lopende campagnes
    // op LIMITED met alleen UNKNOWN, waarvan twee in het venster het grootste deel van hun vertoningen door budget misten).
    const status = String(c.primary_status ?? "").toUpperCase();
    if (bekend.length === 0 && ["LIMITED", "NOT_ELIGIBLE", "MISCONFIGURED"].includes(status)) {
      perReden.set(REDEN_ONLEESBAAR, [...(perReden.get(REDEN_ONLEESBAAR) ?? []), c.campaign_name]);
    }
  }
  // De biedstatus PAUSED (bidding_strategy_system_status, jury 19 december 2026): Google biedt daar niet. Bij een account dat
  // stilstaat eerder een gevolg dan de oorzaak (ook een beëindigde campagne staat zo), dus genoemd, niet als oorzaak; bij een
  // account dat levert een beperking van die campagne.
  const biedPauze = lopend.filter((c) => String(c.bidding_strategy_system_status ?? "").toUpperCase() === "PAUSED");
  const pauzeZin = biedPauze.length > 0
    ? ` De biedstrategie staat bij ${biedPauze.length === lopend.length ? `alle ${lopend.length}` : `${biedPauze.length} van de ${lopend.length}`} lopende campagnes op PAUSED (bidding_strategy_system_status: ${namenLijst(biedPauze.map((c) => c.campaign_name), 3)}): Google biedt daar nu niet. Bij een account dat helemaal stilstaat is dat eerder een gevolg dan de oorzaak; kijk het in Google Ads mee na.`
    : "";
  if (stil) {
    // Nooit "geen beperkingen" naast een account dat niets levert (jury 19 december 2026).
    const redenen = perReden.size === 0
      ? `Google meldt bij de ${lopend.length} lopende campagnes geen beperking (primary_status_reasons leeg), terwijl ze sinds ${datumTekst(stil.sinds)} niets leveren: de status van de campagnes verklaart de stilval niet.`
      : `Google meldt bij de lopende campagnes: ${[...perReden.entries()].map(([r, namen]) => `${(STATUSREDENEN[r] ?? { tekst: r.toLowerCase().replace(/_/g, " ") }).tekst} bij ${namen.length} campagne(s) (${namenLijst(namen, 3)})`).join("; ")}.`;
    return { score: "Onvoldoende", comments: `${wanneer} ${redenen}${pauzeZin}`, confidence: "high" };
  }
  for (const c of biedPauze) perReden.set(BIED_PAUZE, [...(perReden.get(BIED_PAUZE) ?? []), c.campaign_name]);
  if (perReden.size === 0) return { score: "Goed", comments: `${wanneer} geen beperkingen op de ${lopend.length} lopende campagnes (primary_status_reasons).`, confidence: "high" };
  const budgetVerlies = new Map(ctx.impressionShare.filter((r) => (r.search_budget_lost_is ?? 0) > IS_LOSS_ALARM_PCT / 100).map((r) => [r.campaign_name, Math.round((r.search_budget_lost_is ?? 0) * 100)]));
  const regels = [...perReden.entries()]
    .map(([reden, namen]) => ({ reden, namen, def: STATUSREDENEN[reden] ?? { tekst: reden.toLowerCase().replace(/_/g, " "), ernst: "beperkt" as const } }))
    .sort((a, b) => ["ernstig", "beperkt", "info"].indexOf(a.def.ernst) - ["ernstig", "beperkt", "info"].indexOf(b.def.ernst) || b.namen.length - a.namen.length);
  const regelTekst = (r: (typeof regels)[number]) => {
    const metBudget = r.reden === REDEN_ONLEESBAAR ? r.namen.filter((n) => budgetVerlies.has(n)) : [];
    const budgetZin = metBudget.length > 0 ? `; daarvan verloren in ${ctx.venster.kort} ${namenLijst(metBudget.map((n) => `${n} ${budgetVerlies.get(n)}%`), 3)} van hun vertoningsaandeel door budget (#12), wat op een budgetbeperking wijst` : "";
    return `${r.def.tekst} bij ${r.namen.length} campagne(s) (${namenLijst(r.namen, 3)})${budgetZin}`;
  };
  const comments = `${wanneer} beperkingen op de ${lopend.length} lopende campagnes: ${regels.map(regelTekst).join("; ")}.`;
  if (regels.some((r) => r.def.ernst === "ernstig")) return { score: "Onvoldoende", comments, confidence: "high" };
  if (regels.some((r) => r.def.ernst === "beperkt")) return { score: "Voldoende", comments, confidence: "high" };
  return { score: "Goed", comments, confidence: "medium" };
}

// De EER (EU, IJsland, Liechtenstein, Noorwegen) plus het VK en Zwitserland, met een AVG-achtig regime.
const AVG_LANDEN = new Set([
  "AT", "BE", "BG", "HR", "CY", "CZ", "DK", "EE", "FI", "FR", "DE", "GR", "HU", "IE", "IT", "LV", "LT", "LU", "MT", "NL",
  "PL", "PT", "RO", "SK", "SI", "ES", "SE", "IS", "LI", "NO", "GB", "CH",
]);

/**
 * Handmatige punten die alleen gelden waar ze gelden. #45 (AVG) aan een account dat alleen in de VS
 * adverteert, was een vraag over een wet die daar niet geldt (Meubelvoorbeeld.com, 8 december 2026).
 * Geeft de NvT-tekst terug, of null als het punt van toepassing is of de data het niet zegt.
 */
const toepasbaarheid: Record<number, (ctx: AccountContext) => string | null> = {
  45: (ctx) => {
    if (ctx.bronnen.geo?.status !== "geladen") return null;
    const metKosten = ctx.geo.filter((g) => (Number(g.cost) || 0) > 0);
    if (metKosten.length === 0 || metKosten.some((g) => !g.country_code)) return null;
    const landen = [...new Set(metKosten.map((g) => String(g.country_code).toUpperCase()))].sort();
    if (landen.some((l) => AVG_LANDEN.has(l))) return null;
    return `Het account adverteert in ${ctx.venster.kort} alleen buiten de EER, het VK en Zwitserland (${landen.join(", ")}). De AVG is hier niet het kader; toets de privacyregels die in die landen gelden.`;
  },
};

// ── Status en kansen (jury 17 december 2026, verbeterplan punt 8, 9 en 10; rekenregels in kansen.ts) ──

/**
 * Heeft het account dit campagnetype in het venster: een actieve campagne, of kosten in de venstermaand? Zonder is het punt
 * "Niet van toepassing", niet "Niet beoordeeld" (jury 17 december 2026: een account met alleen PMax kreeg voor #13, #14,
 * #17, #19, #20 en #33 "Niet beoordeeld: geen data", wat las alsof er iets misging). Een beëindigde campagne zonder kosten
 * in het venster telt niet.
 */
function typeInVenster(ctx: AccountContext, type: string): boolean {
  if (actief(ctx).some((c) => c.campaign_type === type)) return true;
  if (gestoptInVenster(ctx).some((c) => c.campaign_type === type)) return true;
  return ctx.campaignMonthly.some((r) => r.campaign_type === type && (Number(r.cost) || 0) > 0);
}

function geenTypeOordeel(ctx: AccountContext, type: string): Oordeel {
  const label = typeNaam(type);
  return { score: "Niet van toepassing", comments: `Geen actieve ${label}-campagnes en geen ${label}-kosten in ${ctx.venster.kort}.`, confidence: "high" };
}

/** De eigen merktermen (compact) uit de accountnaam en de website (opgegeven of gemeten hoofddomein). */
function merkenVan(ctx: AccountContext): string[] {
  const w = ctx.website && "resultaat" in ctx.website ? ctx.website.resultaat : null;
  return eigenMerken([ctx.accountNaam, w?.opgegeven?.website ?? null, w?.hoofddomein ?? null]);
}

/** Het ingestelde doel van een campagne in gewone taal ("doel-ROAS 600%", "doel-CPA US$40"), of null zonder doel. */
function doelVan(ctx: AccountContext, c: AccountContext["campaigns"][number]): string | null {
  const t = Number(c.bidding_strategy_target);
  if (!(t > 0)) return null;
  if (c.bidding_strategy === "TARGET_ROAS" || c.bidding_strategy === "MAXIMIZE_CONVERSION_VALUE") return `doel-ROAS ${getal(t * 100)}%`;
  if (c.bidding_strategy === "TARGET_CPA" || c.bidding_strategy === "MAXIMIZE_CONVERSIONS") return `doel-CPA ${bedrag(ctx, t)}`;
  return null;
}

/**
 * #23: het merkverkeer in Performance Max uit de PMax-zoektermen van de venstermaand. Per campagne het deel van de
 * zoektermkosten op de eigen merknaam, met de ROAS met en zonder merk. null zonder zoektermen of zonder bekende merknaam.
 */
function merkInPmax(ctx: AccountContext): { per: MerkPerCampagne[]; merken: string[]; beschrijvend: string[]; varianten: string[]; kosten: number; merkKosten: number; waarde: number; merkWaarde: number } | null {
  const merken = merkenVan(ctx);
  const rijen = ctx.pmaxZoektermen ?? [];
  if (merken.length === 0 || rijen.length === 0) return null;
  // Of een merk ook een gewone omschrijving is, uit alle zoektermen van het venster (PMax en Search samen): meer termen
  // geven een vaster beeld (review 17 december 2026: een domein dat zelf een zoekwoord is).
  const beschrijvend = beschrijvendeMerken([...rijen, ...ctx.searchTerms.map((t) => ({ search_term: t.search_term, cost: t.cost }))], merken);
  // Elke PMax-campagne met zoektermkosten in het venster, ook een die nu niet meer aan staat: de zoektermen zijn die van
  // het venster, en de dekking hieronder deelt door alle PMax-kosten (review 17 december 2026: een gestopte PMax viel uit
  // de teller maar niet uit de noemer).
  // Spelvarianten van het merk met een productsoort uit de eigen feed erachter ("kopkiup drinkfles" bij het merk "kopkuip", jury 18 december 2026).
  const categorie = categorieWoorden(ctx.shoppingProducten ?? [], merken);
  const per = merkAandeelPmax(rijen, merken, beschrijvend, categorie).filter((p) => p.kosten > 0);
  if (per.length === 0) return null;
  const som = (f: (p: MerkPerCampagne) => number) => per.reduce((s, p) => s + f(p), 0);
  // Welke spelvarianten meetelden (voor de tekst): het eerste woord van een merkterm die het merk zelf niet bevat.
  const varianten = new Set<string>();
  for (const r of rijen) {
    const t = String(r.search_term ?? "");
    if (!merken.some((m) => merkPositie(t, m)) && isMerkterm(t, merken, beschrijvend, categorie)) varianten.add(t.toLowerCase().trim().split(/\s+/)[0]);
  }
  return { per, merken, beschrijvend: [...beschrijvend], varianten: [...varianten].sort(), kosten: som((p) => p.kosten), merkKosten: som((p) => p.merkKosten), waarde: som((p) => p.waarde), merkWaarde: som((p) => p.merkWaarde) };
}

/** Noemt deze tekst precies deze campagne (niet een langere naam die ermee begint, zoals "X max" in "X maxx")? */
export function noemtCampagne(tekst: string, naam: string): boolean {
  if (!naam) return false;
  const esc = naam.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return new RegExp(`(^|[^\\p{L}\\p{N}_])${esc}(?![\\p{L}\\p{N}_])`, "u").test(tekst);
}

const roasOf = (waarde: number, kosten: number) => (kosten > 0 ? formatRoas(waarde / kosten) : "n.v.t.");

/**
 * #23: wat er al op PMax is uitgesloten (jury 18 december 2026: "Sluit de merknaam uit" bij een bureau dat al honderden
 * uitsluitingen op PMax had staan, zonder dat de audit ze las). Het aantal per campagne, en hoeveel daarvan de eigen merknaam
 * of de naam van een opgegeven concurrent noemen. null als de uitsluitingen niet gelezen zijn of er geen PMax-campagne is.
 */
function pmaxUitsluitingStand(ctx: AccountContext, merken: readonly string[]): { totaal: number; merkUitgesloten: number; merkZinnen: number; concurrent: number; tekst: string } | null {
  const u = ctx.pmaxUitsluitingen;
  if (!u) return null;
  const per = Object.entries(u.perCampagne);
  if (per.length === 0) return null;
  const totaal = per.reduce((t, [, n]) => t + n, 0);
  if (totaal === 0) return { totaal, merkUitgesloten: 0, merkZinnen: 0, concurrent: 0, tekst: "Op de PMax-campagnes staan geen uitsluitingszoekwoorden." };
  const w = ctx.website && "resultaat" in ctx.website ? ctx.website.resultaat : null;
  const concurrenten = eigenMerken(w?.opgegeven?.concurrenten ?? []).filter((c) => !merken.includes(c));
  // Het merk ZELF uitgesloten: de uitsluiting is alleen de merknaam (eventueel met www of een extensie), op phrase of broad. Die
  // houdt elke zoekterm met de merknaam tegen. Een exacte zin met de merknaam erin ("<merk> fles review") sluit maar één
  // zoekopdracht uit (review 18 december 2026: drie exacte zinnen heetten "uitsluitingen met de merknaam, en toch komt het
  // merkverkeer erdoor").
  const kern = (t: string) => compact(t.toLowerCase().replace(/\b(www|http|https|com|net|org|shop|store|co|nl|be|de|eu|au|uk|us|ca|nz)\b/g, " "));
  const metMerk = u.teksten.filter((t) => merken.some((m) => merkPositie(t.tekst, m)));
  const zelf = metMerk.filter((t) => (t.match === "PHRASE" || t.match === "BROAD") && merken.includes(kern(t.tekst)));
  const zinnen = metMerk.filter((t) => !zelf.includes(t));
  const concurrent = concurrenten.length > 0 ? u.teksten.filter((t) => concurrenten.some((c) => merkPositie(t.tekst, c))).length : 0;
  const perTekst = namenLijst(per.filter(([, n]) => n > 0).sort((a, b) => b[1] - a[1]).map(([c, n]) => `${c} ${getal(n)}`), 3);
  const merkDeel = zelf.length > 0
    ? `waarvan ${getal(zelf.length)} op de merknaam zelf (phrase of broad: die houden elke zoekterm met de merknaam tegen)${zinnen.length > 0 ? ` en ${getal(zinnen.length)} specifieke zin(nen) met de merknaam` : ""}`
    : zinnen.length > 0
      ? `zonder merkuitsluiting: alleen ${getal(zinnen.length)} specifieke zin(nen) met de merknaam (${namenLijst([...new Set(zinnen.map((t) => `'${t.tekst}' ${t.match.toLowerCase()}`))].slice(0, 3), 3)}), die elk maar een deel van de merkzoekopdrachten tegenhouden`
      : "geen enkele met de eigen merknaam";
  const delen = `${merkDeel}${concurrenten.length > 0 ? `; ${getal(concurrent)} met de naam van een opgegeven concurrent` : " (concurrenten zijn niet opgegeven, dus die zijn niet geteld)"}${u.afgekapt ? "; niet alle teksten gelezen, dus een ondergrens" : ""}`;
  return { totaal, merkUitgesloten: zelf.length, merkZinnen: zinnen.length, concurrent, tekst: `Op de PMax-campagnes staan al ${getal(totaal)} uitsluitingszoekwoorden (${perTekst}), ${delen}.` };
}

/** #40: boven dit deel van de kosten over twaalf maanden in herstartketens is de herbouw een zwaar signaal (Onvoldoende). */
const HERSTART_ZWAAR_AANDEEL = 0.5;

/** De kans uit een weer aangezette campagne telt dit deel (laag) tot het geheel (hoog) van haar conversiewaarde in het venster. */
const GESTOPT_KANS_DEEL = 0.5;

/**
 * #40: de kans uit campagnes die in het venster boven het account renderen en nu niet meer aan staan (jury 18 december 2026:
 * kansen als geld op pagina 1). Rekenregel: hun conversiewaarde in de venstermaand, de helft tot het geheel, bij dezelfde
 * kosten. Puur op de context.
 */
function gestoptKans(ctx: AccountContext, gestopt: ReadonlyArray<{ naam: string; kosten: number; roas: number }>): { laag: number; hoog: number; actie: string } | null {
  const waarde = gestopt.reduce((t, g) => t + g.kosten * g.roas, 0);
  const kosten = gestopt.reduce((t, g) => t + g.kosten, 0);
  if (!(waarde > 0)) return null;
  return {
    laag: waarde * GESTOPT_KANS_DEEL, hoog: waarde,
    actie: `Kijk na of ${namenLijst(gestopt.map((g) => `${g.naam} (ROAS ${formatRoas(g.roas)})`), 2)} weer aan kan: in ${ctx.venster.kort} ${bedrag(ctx, waarde)} conversiewaarde op ${bedrag(ctx, kosten)} kosten; terug aan levert ${bedrag(ctx, waarde * GESTOPT_KANS_DEEL)} tot ${bedrag(ctx, waarde)} per maand, als seizoen, voorraad en marge het toelaten`,
  };
}

/** De kans uit producten die nergens staan: dit deel (laag) tot dit deel (hoog) van de waarde per geadverteerd product. */
export const NERGENS_KANS_DEEL: readonly [number, number] = [0.1, 0.3];
/** De kans uit producten die nergens staan, is hoogstens dit deel van de conversiewaarde van het account in het venster. */
export const NERGENS_KANS_MAX_AANDEEL = 0.1;

/**
 * #29: de kans uit merken op voorraad die in geen enkele campagne staan (jury 18 december 2026: "hele merken niet
 * geadverteerd" stond er niet als geld). Rekenregel: het aantal producten op voorraad in geen campagne, van merken waarvan
 * niets geadverteerd wordt, maal de conversiewaarde per product met kosten in het venster (Shopping en PMax), maal
 * NERGENS_KANS_DEEL: een product dat nergens stond, verkoopt minder dan het gemiddelde dat wel draait. null zonder zulke
 * merken of zonder productwaarde.
 */
function merkenKans(ctx: AccountContext): { kans: { laag: number; hoog: number; actie: string } | null; zin: string } | null {
  const per = nergensPerMerk(ctx.shoppingProducten ?? []);
  // Niet de merken van een gestopte campagne die #40 al als kans telt ("zet weer aan"): dat is dezelfde kans (review 18
  // december 2026: een merk stond in #29 en in #40 op pagina 1, samen dubbel geteld).
  const kans40 = gestoptMetOpvolger(ctx).filter((g) => !g.opvolger).map((g) => compact(g.naam));
  const in40 = (merk: string) => {
    const ws = merk.split(/\s+/).map(compact).filter((w) => w.length >= 4);
    return ws.length > 0 && kans40.some((n) => n.includes(ws[0]));
  };
  const alle = per.heelMerk.filter((m) => m.nergensOpVoorraad > 0);
  const heel = alle.filter((m) => !in40(m.merk));
  const via40 = alle.filter((m) => in40(m.merk));
  const via40Zin = via40.length > 0 ? ` ${namenLijst(via40.map((m) => m.merk), 3)} ${via40.length === 1 ? "telt" : "tellen"} niet mee: dat merk stond in een gestopte campagne die #40 als kans noemt.` : "";
  const aantal = heel.reduce((t, m) => t + m.nergensOpVoorraad, 0);
  if (aantal === 0) return via40.length > 0 ? { kans: null, zin: via40Zin.trim() } : null;
  // De gemiddelde waarde per geadverteerd product (de mediaan is bij de meeste feeds 0: de meeste producten verkopen in een
  // maand niets), en de bovengrens hoogstens NERGENS_KANS_MAX_AANDEEL van de waarde van het account in het venster.
  const metKosten = new Set(ctx.products.filter((p) => (Number(p.cost) || 0) > 0).map((p) => String(p.product_id || p.product_title).toLowerCase()));
  const typen = new Set(["SHOPPING", "PERFORMANCE_MAX"]);
  const waarde = ctx.campaignMonthly.filter((r) => typen.has(String(r.campaign_type))).reduce((t, r) => t + (Number(r.conversions_value) || 0), 0);
  if (metKosten.size === 0 || !(waarde > 0)) return null;
  const perProduct = waarde / metKosten.size;
  const plafond = vensterAccount(ctx).waarde * NERGENS_KANS_MAX_AANDEEL;
  const [fl, fh] = NERGENS_KANS_DEEL;
  const hoog = aantal * perProduct * fh;
  const merkLijst = namenLijst(heel.map((m) => `${m.merk}: ${getal(m.nergensOpVoorraad)} producten`), 3);
  // Komt de rekenregel boven het plafond, dan zegt een bandbreedte die op het plafond is afgekapt niets (review 18 december
  // 2026: de ondergrens was het plafond gedeeld door drie). Dan de kans zonder bedrag.
  if (hoog > plafond) {
    return { kans: null, zin: ` Kans zonder bedrag: zet de merken op voorraad die nergens geadverteerd worden in een campagne (${merkLijst}). De rekenregel (${getal(aantal)} producten maal ${bedrag(ctx, perProduct)} waarde per geadverteerd product, maal ${Math.round(fl * 100)} tot ${Math.round(fh * 100)}%) komt boven ${Math.round(NERGENS_KANS_MAX_AANDEEL * 100)}% van de waarde van het account; dan is een bedrag te onzeker. Begin met het merk met de meeste producten en meet een maand.${via40Zin}` };
  }
  const laag = aantal * perProduct * fl;
  if (!(hoog > 0)) return null;
  return {
    kans: {
      laag, hoog,
      actie: `Zet de merken op voorraad die nergens geadverteerd worden in een campagne (${merkLijst}): ${bedrag(ctx, laag)} tot ${bedrag(ctx, hoog)} conversiewaarde per maand (${getal(aantal)} producten maal ${bedrag(ctx, perProduct)} waarde per geadverteerd product in ${ctx.venster.kort}, maal ${Math.round(fl * 100)} tot ${Math.round(fh * 100)}%)`,
    },
    zin: via40Zin,
  };
}

/** De PMax-campagnes met minstens MERK_PMAX_MAX_AANDEEL merkkosten, voor het voorbehoud bij #12. */
function merkzwarePmax(ctx: AccountContext): MerkPerCampagne[] {
  return merkInPmax(ctx)?.per.filter((p) => p.aandeel >= MERK_PMAX_MAX_AANDEEL) ?? [];
}

/**
 * #40: campagnes met kosten in de venstermaand die nu niet meer ingeschakeld zijn, met een ROAS boven die van het account
 * (verbeterplan punt 10: een rendabele campagne die midden in het venster gepauzeerd werd, stond nergens). Alleen bij
 * een webshop, met minstens 1% van de accountkosten en drie conversies (een paar tientjes zijn geen bewijs).
 */
function gestoptBovenAccount(ctx: AccountContext): Array<{ naam: string; kosten: number; roas: number }> {
  const maand = ctx.venster.maand;
  if (!maand || !isEcommerce(ctx)) return [];
  const acc = vensterAccount(ctx);
  if (!(acc.kosten > 0) || !(acc.waarde > 0)) return [];
  const accRoas = acc.waarde / acc.kosten;
  const nu = new Set(ctx.campaigns.map((c) => c.campaign_name));
  const per = new Map<string, { kosten: number; conversies: number; waarde: number }>();
  for (const r of ctx.campagneHistorie ?? []) {
    if (String(r.month).slice(0, 10) !== maand || nu.has(r.campaign_name)) continue;
    const t = per.get(r.campaign_name) ?? { kosten: 0, conversies: 0, waarde: 0 };
    t.kosten += Number(r.cost) || 0;
    t.conversies += Number(r.conversions) || 0;
    t.waarde += Number(r.conversions_value) || 0;
    per.set(r.campaign_name, t);
  }
  return [...per.entries()]
    .filter(([, t]) => t.kosten >= acc.kosten * 0.01 && t.conversies >= 3 && t.waarde / t.kosten > accRoas)
    .map(([naam, t]) => ({ naam, kosten: t.kosten, roas: t.waarde / t.kosten }))
    .sort((a, b) => b.kosten - a.kosten);
}

/** gestoptBovenAccount met per campagne de lopende opvolger (opvolgerVan), als die er is. */
function gestoptMetOpvolger(ctx: AccountContext): Array<{ naam: string; kosten: number; roas: number; opvolger: string | null }> {
  const type = new Map([...ctx.campaigns, ...(ctx.nietMeerIngeschakeld ?? [])].map((c) => [c.campaign_name, c.campaign_type]));
  for (const r of ctx.campagneHistorie ?? []) if (!type.has(r.campaign_name)) type.set(r.campaign_name, String(r.campaign_type ?? ""));
  const lopend = ctx.campaigns.map((c) => ({ naam: c.campaign_name, type: c.campaign_type }));
  const merk = feedMerkStand(ctx).naamWoorden;
  return gestoptBovenAccount(ctx).map((g) => ({ ...g, opvolger: opvolgerVan({ naam: g.naam, type: type.get(g.naam) ?? null }, lopend, merk) }));
}

/** Een groep met meer zoekwoorden met verkeer dan dit, en meer dan GROEP_MAX_KOSTENAANDEEL van de Search-kosten, is te breed (#14). */
const GROEP_MAX_ZOEKWOORDEN = 30;
const GROEP_MAX_KOSTENAANDEEL = 0.25;

/**
 * #14: de advertentiegroepen met meer dan GROEP_MAX_ZOEKWOORDEN zoekwoorden met verkeer EN meer dan GROEP_MAX_KOSTENAANDEEL van
 * de Search-kosten in het venster (jury 17 december 2026: één groep met tientallen zoekwoorden droeg het grootste deel van de
 * Search-kosten, en #14 zei "Goede segmentatie" op het gemiddelde).
 */
function bredeGroepen(ctx: AccountContext): Array<{ campagne: string; groep: string; zoekwoorden: number; aandeel: number }> {
  const zoek = ctx.keywords.filter((k) => (Number(k.impressions) || 0) > 0);
  const totaal = zoek.reduce((s, k) => s + (Number(k.cost) || 0), 0);
  if (!(totaal > 0)) return [];
  const per = new Map<string, { campagne: string; groep: string; zoekwoorden: number; kosten: number }>();
  for (const k of zoek) {
    const sleutel = `${k.campaign_name}|${k.ad_group_name}`;
    const t = per.get(sleutel) ?? { campagne: k.campaign_name, groep: k.ad_group_name, zoekwoorden: 0, kosten: 0 };
    t.zoekwoorden++;
    t.kosten += Number(k.cost) || 0;
    per.set(sleutel, t);
  }
  // Dezelfde noemer als de homepage-zin: de kosten van de Search-campagnes in het venster (review 17 december 2026: met de
  // zoekwoordkosten als noemer kreeg een groep 72% "van de Search-kosten" en zijn eigen campagne in dezelfde tekst 63%).
  // Een groep kost hoogstens wat zijn campagne kost. Zonder campagnecijfers de zoekwoordkosten.
  const search = searchKostenVenster(ctx);
  const noemer = search > 0 ? search : totaal;
  return [...per.values()]
    .map((t) => {
      const campagne = search > 0 ? campagneCijfers(ctx, t.campagne)?.kosten : undefined;
      const kosten = campagne != null ? Math.min(t.kosten, campagne) : t.kosten;
      return { campagne: t.campagne, groep: t.groep, zoekwoorden: t.zoekwoorden, aandeel: kosten / noemer };
    })
    .filter((t) => t.zoekwoorden > GROEP_MAX_ZOEKWOORDEN && t.aandeel > GROEP_MAX_KOSTENAANDEEL)
    .sort((a, b) => b.aandeel - a.aandeel);
}

/** De kosten van de Search-campagnes in het venster: de noemer van elk "% van de Search-kosten" bij #14. */
function searchKostenVenster(ctx: AccountContext): number {
  return ctx.campaignMonthly.filter((r) => r.campaign_type === "SEARCH").reduce((s, r) => s + (Number(r.cost) || 0), 0);
}

/**
 * #14: zoekcampagnes (geen merkcampagne) waarvan de advertenties met kosten voor het grootste deel op de homepage landen,
 * met hun deel van de Search-kosten (verbeterplan punt 10). Uit de advertentiecijfers van het venster.
 */
function homepageLanding(ctx: AccountContext): Array<{ campagne: string; aandeel: number }> {
  const zoek = new Set(ctx.campaigns.filter((c) => c.campaign_type === "SEARCH" && !isMerkCampagne(c.campaign_name)).map((c) => c.campaign_name));
  const per = new Map<string, { kosten: number; home: number }>();
  for (const a of ctx.creatives) {
    if (!zoek.has(a.campaign_name)) continue;
    const k = Number(a.cost) || 0;
    if (!(k > 0)) continue;
    const t = per.get(a.campaign_name) ?? { kosten: 0, home: 0 };
    t.kosten += k;
    const urls = eindadressen(a.final_urls);
    if (urls.length > 0 && urls.every(isHomepage)) t.home += k;
    per.set(a.campaign_name, t);
  }
  const searchKosten = searchKostenVenster(ctx);
  return [...per.entries()]
    .filter(([, t]) => t.home >= t.kosten * 0.5)
    .map(([campagne, t]) => ({ campagne, aandeel: searchKosten > 0 ? (campagneCijfers(ctx, campagne)?.kosten ?? t.kosten) / searchKosten : 0 }))
    .filter((x) => x.aandeel >= 0.1)
    .sort((a, b) => b.aandeel - a.aandeel);
}

/**
 * #13: staan de brede zoekwoorden onder slim bieden (een strategie op conversies of waarde), met uitsluitingen in die
 * campagnes, en zonder bewijs van verspilling in de zoektermen (#18)? Dan is broad match zoals Google het bedoelt (jury
 * 17 december 2026: "altijd Onvoldoende bij meer dan 80% broad", wat de strategie of de uitsluitingen ook waren).
 */
function breedOnderControle(ctx: AccountContext): { slim: boolean; uitsluitingen: boolean; verspilling: boolean; verspillingGemeten: boolean; campagnes: string[] } {
  const inv: ReadonlyArray<{ match_type: string; campaign_name: string }> = ctx.zoekwoordInventaris && ctx.zoekwoordInventaris.length > 0 ? ctx.zoekwoordInventaris : ctx.keywords;
  const breed = inv.filter((k) => String(k.match_type).toUpperCase() === "BROAD");
  const campagnes = [...new Set(breed.map((k) => k.campaign_name))];
  const strategie = new Map(ctx.campaigns.map((c) => [c.campaign_name, c.bidding_strategy]));
  const opSlim = breed.filter((k) => CONVERSIESTRATEGIEEN.has(String(strategie.get(k.campaign_name) ?? ""))).length;
  const slim = breed.length > 0 && opSlim / breed.length >= 0.8;
  const u = ctx.uitsluitingen;
  const uitsluitingen = !!u && campagnes.length > 0 && campagnes.every((c) => (u.perCampagne[c] ?? 0) > 0);
  const verspilling = zoektermOordeel(ctx, "SEARCH").score === "Onvoldoende";
  // Niet gelezen is niet "geen verspilling" (review 17 december 2026): alleen met een bruikbare zoektermbron en zoektermen
  // met kosten op deze campagnes is de afwezigheid van verspilling gemeten.
  const bron = ctx.bronnen.zoektermen;
  const bronOk = !bron || (bron.status !== "mislukt" && bron.status !== "niet_opgehaald");
  const metBreed = new Set(campagnes);
  const verspillingGemeten = bronOk && ctx.searchTerms.some((t) => metBreed.has(t.campaign_name) && (Number(t.cost) || 0) > 0);
  return { slim, uitsluitingen, verspilling, verspillingGemeten, campagnes };
}

/**
 * #12: het voorbehoud van het merkverkeer bij een PMax-campagne die #12 noemt en die minstens MERK_PMAX_MAX_AANDEEL van
 * zijn zoektermkosten op de eigen merknaam haalt (verbeterplan punt 9: "rendabel genoeg voor meer budget" op een gemengde
 * ROAS die vooral uit het merk kwam). Het budgetoordeel zelf blijft ongewijzigd.
 */
function metMerkVoorbehoud(ctx: AccountContext, o: Oordeel): Oordeel {
  if (o.score === "Niet van toepassing" || o.score === "Niet beoordeeld") return o;
  const zwaar = merkzwarePmax(ctx).filter((p) => noemtCampagne(o.comments, p.campagne));
  if (zwaar.length === 0) return o;
  return { ...o, comments: `${o.comments} Voorbehoud merkverkeer (#23): ${zwaar.map((p) => `${p.campagne} haalt ${Math.round(p.aandeel * 100)}% van zijn zoektermkosten uit de eigen merknaam (ROAS ${roasOf(p.merkWaarde, p.merkKosten)} op merk, ${roasOf(p.waarde - p.merkWaarde, p.kosten - p.merkKosten)} zonder)`).join("; ")}. Toets meer budget op de ROAS zonder merk: het merkverkeer groeit niet mee met het budget.` };
}

/** #12: een budget van nu onder dit deel van de besteding per dag in het venster is een verlaging die het volume kan raken. */
const BUDGET_KANDIDAAT_FACTOR = 0.7;

/**
 * #12 aangevuld met de budgetGESCHIEDENIS (jury 18 december 2026): (a) een verlaging die een splitsing is (nieuwe campagnes met
 * hetzelfde voorvoegsel dezelfde dagen), (b) budgetten die heen en weer gaan (minstens drie wijzigingen in dertig dagen, met
 * een terugdraaiing), (c) een reeks met een gat (een stap die niet in de wijzigingsgeschiedenis staat, bijvoorbeeld via
 * Editor), (d) lopende campagnes waarvan het budget nu ver onder de besteding van het venster ligt, en (e) het totale
 * dagbudget tegen de besteding per dag. Alleen lezen uit de context; het oordeel zelf verandert alleen van Goed naar
 * Voldoende bij heen en weer schuiven.
 */
function metBudgetHistorie(ctx: AccountContext, o: Oordeel): Oordeel {
  if (o.score === "Niet van toepassing" || o.score === "Niet beoordeeld" || !ctx.doelWijzigingen) return o;
  const budget = ctx.doelWijzigingen.filter((w) => w.soort === "budget").map((w) => ({ campagne: w.campagne, datum: w.datum, oud: w.oud, nieuw: w.nieuw }));
  const fmt = (x: number) => bedrag(ctx, x);
  const delen: string[] = [];
  // (a) splitsingen
  const split = splitsingen(budget, [...ctx.campaigns, ...(ctx.nietMeerIngeschakeld ?? [])]);
  for (const sp of split.slice(0, 2)) {
    const naarBudget = sp.naar.reduce((t, n) => t + (n.budget ?? 0), 0);
    delen.push(`${sp.campagne} is op ${korteDatum(sp.datum)} niet zomaar verlaagd (${fmt(sp.oud)} naar ${fmt(sp.nieuw)}): dezelfde dagen begonnen ${namenLijst(sp.naar.map((n) => `${n.naam}${n.budget != null ? ` (${fmt(n.budget)})` : ""}`), 3)}, samen met de oude campagne ${fmt(sp.nieuw + naarBudget)} per dag. Dat is een splitsing: beoordeel het budget over die campagnes samen.`);
  }
  // (b) en (c) de reeksen
  const reeksen = budgetReeksen(budget, ctx.vandaag);
  const instabiel = reeksen.filter((r) => r.instabiel);
  if (instabiel.length > 0) {
    const totaal = instabiel.reduce((t, r) => t + r.recent.length, 0);
    const reeksTekst = (r: (typeof instabiel)[number]) => `${r.campagne}: ${r.recent.map((w) => `${korteDatum(w.datum)} ${w.oud != null ? fmt(w.oud) : "?"} naar ${w.nieuw != null ? fmt(w.nieuw) : "?"}`).join(", ")}`;
    delen.push(`Budgetten gaan heen en weer: ${getal(totaal)} wijzigingen in de laatste ${BUDGET_INSTABIEL_DAGEN} dagen over ${getal(instabiel.length)} campagne(s), deels teruggedraaid (${namenLijst(instabiel.map(reeksTekst), 2)}). Elke wijziging laat slim bieden opnieuw leren; vraag of er een script of regel draait, en wijzig liever in grotere stappen met een week ertussen.`);
  }
  const gaten = reeksen.flatMap((r) => r.gaten.map((g) => ({ campagne: r.campagne, ...g })));
  if (gaten.length > 0) {
    delen.push(`In de budgetreeks ontbreekt een stap: ${namenLijst(gaten.slice(0, 3).map((g) => `${g.campagne} (na ${korteDatum(g.na.datum)} ${g.na.nieuw != null ? fmt(g.na.nieuw) : "?"}, maar ${korteDatum(g.voor.datum)} begint bij ${g.voor.oud != null ? fmt(g.voor.oud) : "?"})`), 3)}: de tussenliggende wijziging staat niet in de wijzigingsgeschiedenis (bijvoorbeeld via Editor).`);
  }
  // (d) lopende campagnes met een budget ver onder de besteding van het venster
  const dagen = vensterDagen(ctx);
  const genoemd = (n: string) => noemtCampagne(o.comments, n) || split.some((sp) => sp.campagne === n);
  const verlaagd = dagen > 0 ? actief(ctx).filter((c) => {
    const b = Number(c.budget_amount);
    const k = campagneCijfers(ctx, c.campaign_name)?.kosten ?? 0;
    return (!c.budget_period || String(c.budget_period).toUpperCase() === "DAILY") && b > 0 && k / dagen > 0 && b < (k / dagen) * BUDGET_KANDIDAAT_FACTOR && !genoemd(c.campaign_name);
  }) : [];
  if (verlaagd.length > 0) {
    delen.push(`Budget nu ver onder de besteding van ${ctx.venster.kort}: ${namenLijst(verlaagd.map((c) => `${c.campaign_name} (nu ${fmt(Number(c.budget_amount))} per dag, in ${ctx.venster.kort} gemiddeld ${fmt((campagneCijfers(ctx, c.campaign_name)?.kosten ?? 0) / dagen)} besteed${(() => { const w = budget.filter((x) => x.campagne === c.campaign_name).slice(-1)[0]; return w ? `; ${korteDatum(w.datum)} ${w.oud != null ? fmt(w.oud) : "?"} naar ${w.nieuw != null ? fmt(w.nieuw) : "?"}` : ""; })()})`), 3)}. Dat volume valt weg: kijk na of dat bewust is.`);
  }
  // (f) uitsluitingen die Auto-Apply verwijderde in een merkcampagne die #12 noemt (#41; jury 18 december 2026)
  const merkInTekst = actief(ctx).filter((c) => c.campaign_type === "SEARCH" && (isMerkCampagne(c.campaign_name) || merkenVan(ctx).some((mk) => compact(c.campaign_name).includes(mk))) && noemtCampagne(o.comments, c.campaign_name)).map((c) => c.campaign_name);
  const aa = autoApplyVerwijderdIn(ctx, merkInTekst);
  // "Zonder die uitsluitingen komt er kortingsverkeer binnen" alleen als er een uitsluiting is die geen eigen zoekwoord blokkeerde.
  if (aa) delen.push(aa.nogOpen ? `${aa.tekst} Zonder die uitsluitingen komt er koop- en kortingsverkeer in de merkcampagne: dat eerst, dan pas budget of doel.` : aa.tekst);
  // (e) totaal
  // Een gedeeld budget staat bij elke campagne die het deelt: welke campagnes één budget delen, staat niet in de data, dus die
  // tellen niet in de som (review 18 december 2026: anders telt een gedeeld budget dubbel), en dat staat erbij.
  const perDag = actief(ctx).filter((c) => !c.budget_period || String(c.budget_period).toUpperCase() === "DAILY");
  const gedeeld = perDag.filter((c) => c.budget_explicitly_shared === true);
  const totaalBudget = perDag.filter((c) => c.budget_explicitly_shared !== true).reduce((t, c) => t + (Number(c.budget_amount) || 0), 0);
  const besteed = dagen > 0 ? vensterAccount(ctx).kosten / dagen : 0;
  if (delen.length > 0 && totaalBudget > 0 && besteed > 0) delen.push(`Samen staat er nu ${fmt(totaalBudget)} per dag aan dagbudget${gedeeld.length > 0 ? ` (zonder de ${getal(gedeeld.length)} campagne(s) op een gedeeld budget: welke campagnes één budget delen, staat niet in de data)` : ""}, tegen ${fmt(besteed)} per dag besteed in ${ctx.venster.kort}.`);
  if (delen.length === 0) return o;
  return { ...o, score: o.score === "Goed" && (instabiel.length > 0 || verlaagd.length > 0) ? "Voldoende" : o.score, comments: `${o.comments} ${delen.join(" ")}` };
}

/** De Catch-campagnes van het account (#31, #33): de hoogste prioriteit die nauwelijks meedraait. Puur op de context. */
function catchVan(ctx: AccountContext): ReturnType<typeof catchCampagnes> {
  const kosten = new Map<string, number>(), klikken = new Map<string, number>(), rank = new Map<string, number | null>();
  for (const r of ctx.campaignMonthly) kosten.set(r.campaign_name, (kosten.get(r.campaign_name) ?? 0) + (Number(r.cost) || 0));
  for (const r of ctx.networkPerformance) klikken.set(r.campaign_name, (klikken.get(r.campaign_name) ?? 0) + (Number(r.clicks) || 0));
  for (const r of ctx.impressionShare) if (r.search_rank_lost_is != null) rank.set(r.campaign_name, Number(r.search_rank_lost_is));
  return catchCampagnes(ctx.shoppingPriorities, kosten, klikken, rank);
}

/** Een Catch-campagne met een gemiddelde CPC onder dit bedrag biedt bewust laag (#33, jury 19 december 2026). */
export const CATCH_BOD_MAX = 0.1;

/**
 * #33: low_manual_bids naast de Catch-opzet (jury 19 december 2026: #33 zei "verhoog die biedingen" over de bewust lage
 * Catch-biedingen die #31 aanprees; vrijwel alle producten met de melding kregen wel vertoningen).
 * Met een Catch-campagne (#31) die gemiddeld minder dan CATCH_BOD_MAX per klik betaalt: bewuste biedingen, niet verhogen, en
 * het oordeel zakt er niet door. Zonder Catch: het advies alleen voor de producten zonder één vertoning (als de vertoningen per
 * product bekend zijn). Puur op de context.
 */
function laagBodOordeel(ctx: AccountContext, o: Oordeel, aantal: number): Oordeel {
  const producten = (ctx.shoppingProducten ?? []).filter((p) => String(p.issues ?? "").toLowerCase().split(",").map((x) => x.trim()).includes("low_manual_bids"));
  const metVertoning = producten.some((p) => p.impressions != null) ? producten.filter((p) => (Number(p.impressions) || 0) > 0).length : null;
  const zonder = metVertoning == null ? null : producten.length - metVertoning;
  const melding = `Merchant Center meldt bij ${getal(aantal)} producten dat het handmatige bod te laag is om te vertonen (low_manual_bids)`;
  const vertoond = metVertoning != null && metVertoning > 0 ? `; ${getal(metVertoning)} van de ${getal(producten.length)} kregen in de laatste 30 dagen wel vertoningen` : "";
  const alleVang = catchVan(ctx).filter((v) => v.cpc != null && v.cpc < CATCH_BOD_MAX);
  // De Catch-campagnes van de merken van deze producten, als de namen dat zeggen; anders alle.
  const merkWoorden = [...new Set(producten.map((p) => compact(String(p.brand ?? "").split(/\s+/)[0] ?? "")).filter((w) => w.length >= 4))];
  const vanMerk = alleVang.filter((v) => merkWoorden.some((w) => compact(v.naam).includes(w)));
  // Review ronde 12: zonder koppeling product-campagne alleen de Catch-campagnes van hun merk; komt hun merk in geen Catch-naam
  // voor, dan staan ze mogelijk in een gewone handmatige campagne en geldt het advies per product.
  const vang = vanMerk;
  if (vang.length > 0) {
    const cpcs = vang.map((v) => v.cpc!);
    const bereik = Math.min(...cpcs) === Math.max(...cpcs) ? bedragMetCenten(ctx, cpcs[0]) : `${bedragMetCenten(ctx, Math.min(...cpcs))}-${bedragMetCenten(ctx, Math.max(...cpcs))}`;
    const echt = zonder == null || zonder === 0 ? "" : zonder === 1 ? " Alleen het ene product zonder één vertoning mist echt de veiling: kijk zijn bod in de campagne op de lagere prioriteit na." : ` Alleen de ${getal(zonder)} producten zonder één vertoning missen echt de veiling: kijk hun bod in de campagne op de lagere prioriteit na.`;
    return { ...o, comments: `${o.comments} ${melding}${vertoond}. Dat zijn de bewuste Catch-biedingen (#31: ${namenLijst(vang.map((v) => v.naam), 3)}, gemiddeld ${bereik} per klik op de hoogste prioriteit): niet verhogen, dat breekt de opzet.${echt}` };
  }
  if (zonder === 0) return { ...o, comments: `${o.comments} ${melding}${vertoond}: het lage bod kost die producten alleen een deel van de veilingen. Verhoog niet over de hele linie; kijk per product of het bod bij zijn marge past.` };
  const welke = zonder != null ? `de ${getal(zonder)} producten zonder één vertoning` : "die producten";
  return { ...o, score: o.score === "Goed" ? "Voldoende" : o.score, comments: `${o.comments} ${melding}${vertoond}: verhoog het bod van ${welke} of zet ze in een campagne op slim bieden.` };
}

/** #31: zoveel volle maanden voor en na de start van de Catch-opzet. */
const CATCH_VOOR_NA_MAANDEN = 2;
/** #31: een waarde die na de opzet minder dan dit deel daalt, is "niet gedaald". */
const CATCH_WAARDE_STABIEL = 0.1;

/**
 * #31: wat de Catch-opzet deed, uit de Shopping-cijfers voor en na haar start (jury 18 december 2026: #31 zag de opzet maar
 * adviseerde uit een algemene zin "verhoog het bod", terwijl de Shopping-kosten halveerden en de verkoopwaarde niet daalde).
 * CATCH_VOOR_NA_MAANDEN volle maanden voor de startmaand tegen evenveel vanaf de startmaand (tot en met het venster), over
 * alle Shopping-campagnes: kosten en de waarde van de aankoopacties (zonder reeks per actie: de conversiewaarde). Het advies
 * volgt de uitkomst. null zonder startdatum of zonder genoeg maanden. Puur op de context.
 */
function catchVoorNa(ctx: AccountContext, namen: readonly string[]): string | null {
  const maand = ctx.venster.maand;
  if (!maand) return null;
  const meta = new Map([...ctx.campaigns, ...(ctx.nietMeerIngeschakeld ?? [])].map((c) => [c.campaign_name, c]));
  const starts = namen.map((n) => String(meta.get(n)?.start_date_time ?? "").slice(0, 7)).filter((d) => /^\d{4}-\d{2}$/.test(d)).sort();
  if (starts.length === 0) return null;
  const start = `${starts[0]}-01`;
  const n = CATCH_VOOR_NA_MAANDEN;
  const voor = Array.from({ length: n }, (_, i) => maandenTerug(start, n - i));
  const na = Array.from({ length: n }, (_, i) => maandenTerug(start, -i));
  if (na[na.length - 1] > maand) return null;
  const shopping = new Set([...ctx.campaigns, ...(ctx.nietMeerIngeschakeld ?? [])].filter((c) => c.campaign_type === "SHOPPING").map((c) => c.campaign_name));
  for (const r of ctx.campagneHistorie ?? []) if (r.campaign_type === "SHOPPING") shopping.add(r.campaign_name);
  const som = (maanden: readonly string[]) => {
    const rijen = (ctx.campagneHistorie ?? []).filter((r) => shopping.has(r.campaign_name) && maanden.includes(String(r.month).slice(0, 10)));
    const kosten = rijen.reduce((t, r) => t + (Number(r.cost) || 0), 0);
    const mix = mixIn(ctx, { maanden: (m) => maanden.includes(m), campagnes: shopping });
    const verkoop = mix && mix.waarde.aankoop > 0 ? mix.waarde.aankoop : null;
    return { kosten, waarde: verkoop ?? rijen.reduce((t, r) => t + (Number(r.conversions_value) || 0), 0), opVerkoop: verkoop != null, verkopen: verkoop != null ? mix!.telling.aankoop : null, leads: mix ? mix.telling.lead : null };
  };
  const a = som(voor), b = som(na);
  if (!(a.kosten > 0) || !(b.kosten > 0)) return null;
  const pct = (x: number, y: number) => `${x >= y ? "+" : ""}${Math.round(((x - y) / y) * 100)}%`;
  const waardeNaam = a.opVerkoop && b.opVerkoop ? "verkoopwaarde" : "conversiewaarde";
  const feit = `Voor en na de start van de Catch-opzet (${maandNaam(start)}), alle Shopping-campagnes, ${maandBereik(voor[0], voor[n - 1])} tegen ${maandBereik(na[0], na[n - 1])}: kosten ${bedrag(ctx, a.kosten)} naar ${bedrag(ctx, b.kosten)} (${pct(b.kosten, a.kosten)}), ${waardeNaam} ${bedrag(ctx, a.waarde)} naar ${bedrag(ctx, b.waarde)}${a.waarde > 0 ? ` (${pct(b.waarde, a.waarde)})` : ""}${na.some((m) => m.slice(5, 7) === "11" || m.slice(5, 7) === "12") ? "; let op het seizoen (november en december verkopen anders)" : ""}.`;
  const waardeDaalt = a.waarde > 0 && b.waarde < a.waarde * (1 - CATCH_WAARDE_STABIEL);
  // "Houd hem" of "verhoog het bod" pas vanaf VERKOOP_WEINIG verkopen per periode (jury 19 december 2026: "houd hem" op 6 tegen
  // 7 verkopen). Daaronder het feit, de leads ernaast, en geen oordeel.
  if (a.verkopen != null && b.verkopen != null && Math.min(a.verkopen, b.verkopen) < VERKOOP_WEINIG) {
    const leads = a.leads != null && b.leads != null && a.leads > 0 ? ` Leads in de kolom: ${eenDecimaal(a.leads)} naar ${eenDecimaal(b.leads)} (${pct(b.leads, a.leads)}).` : "";
    return `${feit} Nog geen oordeel over de opzet: te weinig verkopen (${eenDecimaal(a.verkopen)} tegen ${eenDecimaal(b.verkopen)}; een oordeel vanaf ${VERKOOP_WEINIG} per periode), dus één verkoop meer of minder verschuift de ${waardeNaam} sterk.${leads} Volg de verkopen per merk tot er genoeg zijn; verander de Catch-biedingen tot dan niet.`;
  }
  if (b.kosten < a.kosten && !waardeDaalt) return `${feit} De opzet lijkt verspilling te snijden: minder kosten, geen lagere ${waardeNaam}. Houd hem, en test per merk een iets hoger Catch-bod om te zien of er rendabel volume bij komt.`;
  if (waardeDaalt) return `${feit} De ${waardeNaam} daalde mee: de opzet houdt ook verkopen tegen (${bedrag(ctx, (a.waarde - b.waarde) / CATCH_VOOR_NA_MAANDEN)} minder per maand). Verhoog het Catch-bod, of zet de producten die verkochten op een lagere prioriteit met hun eigen bod.`;
  return `${feit} Vraag na of de opzet de bedoeling is (generieke zoekopdrachten bewust goedkoop houden).`;
}

/** #27: de overlap in producten tussen de campagnes, met hun doelen. null zonder overlap of zonder productcijfers. */
function overlapZin(ctx: AccountContext, campagnes: AccountContext["campaigns"]): { tekst: string; groot: boolean } | null {
  const paren = productOverlap(ctx.products, new Set(campagnes.map((c) => c.campaign_name)));
  if (paren.length === 0) return null;
  const groot = paren.filter((p) => p.aandeel >= OVERLAP_MAX_AANDEEL);
  const per = new Map(campagnes.map((c) => [c.campaign_name, c]));
  const doel = (n: string) => { const c = per.get(n); return c ? doelVan(ctx, c) : null; };
  const metDoel = (n: string) => (doel(n) ? `${n} (${doel(n)})` : n);
  const lijst = (groot.length > 0 ? groot : paren).slice(0, 3).map((p) => `${metDoel(p.a)} en ${metDoel(p.b)}: ${getal(p.gedeeld)} van de ${getal(p.kleinste)} producten (${Math.round(p.aandeel * 100)}%)`).join("; ");
  if (groot.length === 0) return { tekst: ` Weinig overlap in producten met kosten in ${ctx.venster.kort}: ${lijst}.`, groot: false };
  const anderDoel = groot.some((p) => doel(p.a) && doel(p.b) && doel(p.a) !== doel(p.b));
  return { tekst: ` Overlap in producten met kosten in ${ctx.venster.kort}: ${lijst}. Dezelfde producten in twee campagnes concurreren om dezelfde zoekopdrachten: Google kiest per veiling één van de twee${anderDoel ? ", en met een ander doel hangt het bod dan af van welke campagne het wordt" : ""}, en de leerdata raakt verdeeld: verdeel de producten (productgroepen of een feedlabel) zodat elk product in één campagne zit.`, groot: true };
}

// ── Deterministic evaluators per template ID ───────────────────────────────

type Evaluator = (ctx: AccountContext) => Oordeel;

/** #1-8 uit de website-analyse; #6 Niet van toepassing als het account geen webshop is. */
function websiteEvaluator(punt: 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8): Evaluator {
  return (ctx) => websitePuntOordeel(ctx.website, punt, { webshop: isEcommerce(ctx) || (ctx.shoppingProducten?.length ?? 0) > 0 });
}

const evaluators: Record<number, Evaluator> = {
  1: websiteEvaluator(1),
  2: websiteEvaluator(2),
  3: websiteEvaluator(3),
  4: websiteEvaluator(4),
  5: websiteEvaluator(5),
  6: websiteEvaluator(6),
  7: websiteEvaluator(7),
  8: websiteEvaluator(8),
  // #9: Tracking — conversie-acties primair/secundair correct? Met ads_conversion_actions per soort (aankoop,
  // lead/call, micro) en wat ze in het venster telden; zonder die tabel de klantinstellingen, zoals voorheen.
  9: (ctx) => {
    const detail = (ctx.conversieDetail ?? []).filter((a) => a.status !== "REMOVED");
    if (detail.length > 0) return conversieInrichting(ctx, detail);
    const actions = ctx.conversionActions;
    if (actions.length === 0) return geenConversieacties(ctx);
    const primary = actions.filter((a) => a.category === "primary");
    const secondary = actions.filter((a) => a.category === "secondary");
    const active = actions.filter((a) => a.includedInDashboard);
    const names = actions.map((a) => `${a.name} (${a.category})`).slice(0, 5).join(", ");
    if (primary.length >= 1 && secondary.length >= 1) return { score: "Goed", comments: `${primary.length} primaire + ${secondary.length} secundaire actie(s). Correct ingedeeld: ${names}.`, confidence: "high" };
    if (primary.length >= 1) return { score: "Voldoende", comments: `${primary.length} primaire actie(s) maar geen secundaire. Acties: ${names}.`, confidence: "medium" };
    if (actions.length > 0 && primary.length === 0) return { score: "Onvoldoende", comments: `${actions.length} conversie-acties gevonden maar geen als primair gemarkeerd: ${names}. Configureer primair/secundair.`, confidence: "high" };
    return { score: "Voldoende", comments: `${active.length} actieve conversie-acties.`, confidence: "medium" };
  },

  // #10: Tracking — alle conversieacties correct? Met de reeks per actie: werken ze (meetbreuken, acties
  // in de kolom die niets tellen)? Zonder die cijfers de klantinstellingen, zoals voorheen.
  10: (ctx) => {
    const detail = (ctx.conversieDetail ?? []).filter((a) => a.status !== "REMOVED");
    if (detail.length > 0) {
      const o = conversieWerking(ctx, detail);
      const bel = belZin(ctx, detail);
      return bel ? { ...o, score: o.score === "Goed" ? "Voldoende" : o.score, comments: `${o.comments} ${bel}` } : o;
    }
    const actions = ctx.conversionActions;
    if (actions.length === 0) return geenConversieacties(ctx);
    const active = actions.filter((a) => a.includedInDashboard);
    const names = actions.map((a) => a.name).slice(0, 5).join(", ");
    if (active.length === 0) return { score: "Onvoldoende", comments: `${actions.length} conversie-acties gevonden maar geen actief: ${names}.`, confidence: "high" };
    return { score: active.length >= 2 ? "Goed" : "Voldoende", comments: `${active.length} van ${actions.length} conversie-acties actief: ${names}.`, confidence: "medium" };
  },

  // #12: Budget toereikend?
  // Gesorteerd op verlies, met percentages en het rendement van de campagne (11 december 2026: "4 campagne(s)"
  // met er drie genoemd, ongesorteerd, de zwaarste (84% verlies) ontbrak, en een duw naar meer budget bij
  // campagnes met een CPA van ~2x het account en een ROAS rond 0,14).
  12: (ctx) => metBudgetHistorie(ctx, metMerkVoorbehoud(ctx, budgetOordeel(ctx))),

  // #13: Zoekwoorden logisch + matchtype? De structuur uit de inventaris (alle actieve zoekwoorden, ook zonder verkeer);
  // zonder inventaris de zoekwoorden met verkeer in het venster, en dat staat erbij (review 12 december 2026).
  13: (ctx) => metBredeTermen(ctx, zoekwoordMatchOordeel(ctx)),

  // #14: Zoekwoorden logisch gesegmenteerd? Uit de inventaris: met alleen de zoekwoorden met verkeer werd een account met
  // ruim 30 actieve zoekwoorden per groep (Onvoldoende) "gem. 6 per groep, Goed" (review 12 december 2026). Maar met de
  // inventaris alleen adviseerde hij "opsplitsen" op groepen waarvan het grootste deel van de zoekwoorden nooit een
  // vertoning had (jury 17 december 2026): de segmentatie telt nu op de zoekwoorden MET verkeer, en de zoekwoorden zonder
  // verkeer zijn een eigen bevinding (opschonen of samenvoegen, niet verder opsplitsen).
  14: (ctx) => {
    const s = zoekwoordStructuur(ctx);
    if (!s && !typeInVenster(ctx, "SEARCH")) return geenTypeOordeel(ctx, "SEARCH");
    if (!s) return { score: "Niet beoordeeld", comments: "Geen keyword data.", confidence: "low" };
    const o0 = segmentatieOordeel(ctx, s);
    // Zoekwoorden die Google zelden vertoont (AD_GROUP_CRITERION_RARELY_SERVED; jury 17 december 2026, derde ronde: duizenden
    // stuks zonder één zin). Dat is weinig zoekvolume (lib/api/google-ads-stand.ts), niet "de zoekopdrachten gaan naar een
    // ander zoekwoord" (review 17 december 2026, punt 9). Zoekwoorden in een exact/phrase-paar telt #13 al: die tellen hier
    // niet nog eens mee voor het oordeel, alleen met een verwijzing.
    const inv14 = actieveInventaris(ctx);
    const paar14 = inDubbelPaar(inv14);
    const zeldenAlle = zeldenVertoond(inv14);
    const zelden = zeldenVertoond(inv14.filter((k) => !paar14(k)));
    const zeldenInPaar = zeldenAlle - zelden;
    const zeldenAandeel = inv14.length > 0 ? zelden / inv14.length : 0;
    // Eerst het TOTAAL (jury 18 december 2026: "1% zelden vertoond" terwijl bijna twee derde van de zoekwoorden die status had;
    // de rest stond in exact/phrase-paren en werd alleen als bijzin genoemd). Het oordeel telt de paren niet nog eens (#13).
    const pctVan = (x: number) => (inv14.length > 0 ? Math.round((x / inv14.length) * 100) : 0);
    const totaalZin = ` ${getal(zeldenAlle)} van de ${getal(inv14.length)} actieve zoekwoorden (${pctVan(zeldenAlle)}%) staan bij Google op "zelden vertoond" (weinig zoekvolume): ze leveren nauwelijks vertoningen en maken de groepen onoverzichtelijk.`;
    const splitsZin = zeldenInPaar > 0
      ? ` Daarvan staan er ${getal(zeldenInPaar)} dubbel als exact én phrase in dezelfde groep: die vallen onder #13 en tellen hier niet mee voor het oordeel; ${zelden > 0 ? `${getal(zelden)} (${pctVan(zelden)}%) staan los: verwijder die, of vervang ze door een bredere variant als het onderwerp wel telt.` : "los staat er geen."}`
      : " Verwijder ze, of vervang ze door een bredere variant als het onderwerp wel telt.";
    const o: Oordeel = zeldenAlle > 0
      ? { ...o0, score: zelden > 0 && zeldenAandeel > ZELDEN_MAX_AANDEEL && o0.score !== "Niet beoordeeld" ? "Onvoldoende" : zelden > 0 && o0.score === "Goed" ? "Voldoende" : o0.score, comments: `${o0.comments.replace(/ Goede segmentatie\.$/, "")}${totaalZin}${splitsZin}` }
      : o0;
    // Kansen (verbeterplan punt 10): een groep die te breed is en een groot deel van de kosten draagt, en een zoekcampagne
    // die op de homepage landt.
    const breed = bredeGroepen(ctx);
    const home = homepageLanding(ctx);
    const zoekZin = zoekpaginaZin(ctx);
    if (breed.length === 0 && home.length === 0 && !zoekZin) return o;
    const extra: string[] = [];
    if (zoekZin) extra.push(zoekZin);
    if (breed.length > 0) extra.push(`Te brede advertentiegroep(en) met een groot deel van de Search-kosten in ${ctx.venster.kort}: ${namenLijst(breed.map((g) => `${g.campagne} / ${g.groep}: ${getal(g.zoekwoorden)} zoekwoorden met verkeer, ${Math.round(g.aandeel * 100)}% van de Search-kosten`), 3)}. Splits die groep op thema, met per groep een eigen advertentie en landingspagina.`);
    if (home.length > 0) extra.push(`Landt op de homepage: ${namenLijst(home.map((h) => `${h.campagne} (${Math.round(h.aandeel * 100)}% van de Search-kosten)`), 3)}. Een zoekcampagne op een productgroep hoort op de categorie- of productpagina te landen; de homepage maakt de klik duurder (lagere kwaliteitsscore) en de conversie kleiner.`);
    const score: AuditScore = breed.length > 0 ? "Onvoldoende" : o.score === "Goed" ? "Voldoende" : o.score;
    return { score, comments: `${o.comments.replace(/ Goede segmentatie\.$/, "")} ${extra.join(" ")}`, confidence: "medium" };
  },

  // #15: DSA aanwezig en logisch?
  15: (ctx) => {
    if (ctx.campaigns.length === 0) return { score: "Niet beoordeeld", comments: "Geen campagnes.", confidence: "low" };
    // AI Max staat er al (jury 19 december 2026: "alleen een optie" terwijl AI Max in een zoekcampagne honderden dollars
    // zonder conversie kostte; match_source stond in de database en werd niet gelezen).
    const ai = aiMaxOordeel(ctx);
    if (ai) return ai;
    const dsaCampaigns = ctx.campaigns.filter((c) =>
      c.campaign_name.toLowerCase().includes("dsa") || c.campaign_type === "DYNAMIC_SEARCH_ADS"
    );
    // Hier stond "Onvoldoende: Overweeg DSA voor keyword-discovery". Google brengt dynamische
    // zoekadvertenties onder in AI Max voor zoekcampagnen; een NIEUWE DSA-campagne aanraden is dan
    // advies voor een product dat verdwijnt. Geen datum: die is hier niet te bevestigen.
    if (dsaCampaigns.length === 0) return { score: "Niet van toepassing", comments: "Geen dynamische zoekadvertenties (DSA) in dit account. Google brengt DSA onder in AI Max voor zoekcampagnes, dus een nieuwe DSA-campagne opzetten ligt niet voor de hand. AI Max op een bestaande zoekcampagne is alleen een optie bij voldoende conversievolume, een betrouwbare meting en een bijgehouden lijst met uitsluitingen.", confidence: "medium" };
    return { score: "Voldoende", comments: `DSA-campagne(s) actief: ${dsaCampaigns.map((c) => c.campaign_name).join(", ")}. Google brengt DSA onder in AI Max voor zoekcampagnes: plan de overstap en vergelijk de zoektermen voor en na.`, confidence: "medium" };
  },

  // #16: Correcte campagnedoelen?
  16: (ctx) => {
    if (ctx.campaigns.length === 0) return { score: "Niet beoordeeld", comments: "Geen campagnes.", confidence: "low" };
    return doelenOordeel(ctx, "SEARCH");
  },

  // #17: Zoekpartners / Display netwerken? Alleen de Search-campagnes: de Display-kosten van een
  // Demand Gen-remarketingcampagne stonden hier eerst onder Search (8 december 2026).
  17: (ctx) => netwerkOordeel(ctx, "SEARCH"),

  // #18: Negatives toegevoegd en georganiseerd? Leest ads_negative_keywords en de Search-zoektermen
  // (zoektermen.ts; daar staat waarom de oude "95% waste" niet klopte).
  // Plus de zoektermen die in meer dan één lopende zoekcampagne kosten maakten (jury 17 december 2026, derde ronde: ruim honderd
  // termen in twee campagnes, aan één kant duizenden dollars, nergens genoemd).
  18: (ctx) => {
    const o = zoektermOordeel(ctx, "SEARCH");
    if (o.score === "Niet van toepassing" || o.score === "Niet beoordeeld") return o;
    const zoek = new Set(actief(ctx).filter((c) => c.campaign_type === "SEARCH").map((c) => c.campaign_name));
    if (zoek.size < 2) return o;
    const ov = zoektermOverlap(ctx.searchTerms, zoek);
    const searchKosten = ctx.searchTerms.filter((t) => zoek.has(t.campaign_name)).reduce((t, r) => t + (Number(r.cost) || 0), 0);
    const overlapKosten = ov.perCampagne.reduce((t, c) => t + c.kosten, 0);
    if (ov.termen === 0 || !(searchKosten > 0) || overlapKosten / searchKosten < ZOEKTERM_OVERLAP_MIN_AANDEEL) return o;
    const zin = ` Dezelfde zoektermen in meer dan één lopende zoekcampagne (${ctx.venster.kort}): ${getal(ov.termen)} termen, ${namenLijst(ov.perCampagne.map((c) => `${bedrag(ctx, c.kosten)} in ${c.campagne}`), 3)} (bijv. ${namenLijst(ov.voorbeelden.map((t) => `"${t}"`), 3)}). Google kiest per veiling één campagne, en dan bepaalt het toeval welke advertentie, landingspagina en welk bod het wordt: sluit de term uit in de campagne waar hij niet hoort (uitsluiting op exact).`;
    return { ...o, score: o.score === "Goed" ? "Voldoende" : o.score, comments: `${o.comments}${zin}` };
  },

  // #19: Kwaliteitsscore?
  19: (ctx) => {
    const alleQs = ctx.keywords.filter((k) => k.quality_score !== null && k.quality_score !== undefined);
    if (alleQs.length === 0 && !typeInVenster(ctx, "SEARCH")) return geenTypeOordeel(ctx, "SEARCH");
    if (alleQs.length === 0) return { score: "Niet beoordeeld", comments: "Quality Score data niet beschikbaar.", confidence: "low" };
    // Alleen de campagnes die nu aan staan (jury 17 december 2026, derde ronde: drie van de vijf zoekwoorden met de laagste
    // QS kwamen uit een gepauzeerde campagne; daar valt niets meer aan te verbeteren). De rest in één bijzin.
    const nuAan = new Set(actief(ctx).map((c) => c.campaign_name));
    const withQs = alleQs.filter((k) => nuAan.has(k.campaign_name));
    const uitCampagnes = [...new Set(alleQs.filter((k) => !nuAan.has(k.campaign_name)).map((k) => k.campaign_name))];
    const uitZin = uitCampagnes.length > 0 ? ` Niet meegeteld: de zoekwoorden van ${uitCampagnes.length} campagne(s) die nu niet meer aan staan (${namenLijst(uitCampagnes, 3)}).` : "";
    if (withQs.length === 0) return { score: "Niet beoordeeld", comments: `Alleen zoekwoorden met een QS in ${ctx.venster.kort} van campagnes die nu niet meer aan staan (${namenLijst(uitCampagnes, 3)}); over de campagnes van nu is niets te zeggen.`, confidence: "low" };

    // Kosten-gewogen, net als de losse QS-analyse. Hier stond een rekenkundig gemiddelde, en dat
    // weegt veertig goedkope longtail-woorden zwaarder dan drie dure kopwoorden waar het budget
    // in zit. Op een account met 97% van de spend in QS-3-termen gaf dat "Goed" (8,6) terwijl de
    // QS-analyse "Onvoldoende" (3,2) meldde — twee oordelen over hetzelfde account, uit hetzelfde
    // product. De redenering staat bij spendWeightedQualityScore: een dure lage-QS-term weegt
    // zwaarder dan tien goedkope.
    const gewogen = spendWeightedQualityScore(
      withQs.map((k) => ({ quality_score: k.quality_score, cost: k.cost, clicks: k.clicks, impressions: k.impressions }))
    );
    // Zonder spend valt er niets te wegen (alles gepauzeerd); dan is het aantal het enige dat er is.
    const avg = gewogen ?? withQs.reduce((sum, k) => sum + (k.quality_score ?? 0), 0) / withQs.length;
    const low = withQs.filter((k) => (k.quality_score ?? 0) < 5).length;
    const grondslag = gewogen == null ? "ongewogen, geen spend op de QS-woorden" : "kosten-gewogen";
    // De lage QS uit de inventaris (alle actieve zoekwoorden met een QS), de gewogen QS uit de prestaties (review 12 december).
    const inv = ctx.zoekwoordInventaris && ctx.zoekwoordInventaris.length > 0 ? ctx.zoekwoordInventaris.filter((k) => k.quality_score != null) : null;
    const laagInv = inv ? inv.filter((k) => Number(k.quality_score) < 5).length : null;
    const comments = `Gemiddelde QS: ${eenDecimaal(Math.round(avg * 10) / 10)}/10 (${grondslag}) over ${getal(withQs.length)} zoekwoorden met verkeer in ${ctx.venster.kort}${uitCampagnes.length > 0 ? " in de campagnes die nu aan staan" : ""}. ${getal(low)} daarvan met QS < 5.${inv && laagInv != null ? ` In de inventaris (actieve zoekwoorden in actieve groepen en campagnes) hebben ${getal(inv.length)} zoekwoorden een QS, waarvan ${getal(laagInv)} onder 5.` : ""}${laagsteQsZin(ctx, withQs)}${uitZin}`;
    if (avg >= 7) return { score: "Goed", comments, confidence: "high" };
    if (avg >= 5) return { score: "Voldoende", comments, confidence: "high" };
    return { score: "Onvoldoende", comments, confidence: "high" };
  },

  // #20: RSA's compleet + CTR Boosters?
  20: (ctx) => {
    if (!typeInVenster(ctx, "SEARCH") && !ctx.creatives.some((c) => c.ad_type === "RESPONSIVE_SEARCH_AD")) return geenTypeOordeel(ctx, "SEARCH");
    if (ctx.creatives.length === 0) return { score: "Niet beoordeeld", comments: "Geen creative data.", confidence: "low" };
    const rsas = ctx.creatives.filter((c) => c.ad_type === "RESPONSIVE_SEARCH_AD");
    if (rsas.length === 0) return { score: "Onvoldoende", comments: "Geen RSA's gevonden.", confidence: "high" };
    // leesTekstLijst: de sync slaat de koppen als JSON-string op; .length telde tekens (rsa.ts).
    const onleesbaar = rsas.filter((r) => leesTekstLijst(r.headlines) === null || leesTekstLijst(r.descriptions) === null);
    if (onleesbaar.length === rsas.length) return { score: "Niet beoordeeld", comments: `${rsas.length} RSA's, maar de koppen en beschrijvingen zijn niet leesbaar opgeslagen.`, confidence: "low" };
    // Eigenaar, vraag 24 (10 dec 2026): liever 5 koppen dan 15; compleet vanaf DREMPELS.rsaMinKoppen (was 10).
    const k = DREMPELS.rsaMinKoppen;
    const incomplete = rsas.filter((r) => (leesTekstLijst(r.headlines)?.length ?? 0) < k || (leesTekstLijst(r.descriptions)?.length ?? 0) < 3);
    // Niet getoetst: één RSA per advertentiegroep. Eigenaar, vraag 24 (10 december 2026): "één advertentie per
    // advertentiegroep is voldoende" (DREMPELS.rsaMinKoppen, HERKOMST). De jury van 17 december 2026 vroeg om "niet Goed bij
    // één RSA per groep op grote schaal"; dat gaat tegen dat besluit in en ligt bij de eigenaar.
    const telling = incomplete.length === 0
      ? `${rsas.length} RSA's, allemaal met ${k}+ headlines en 3+ descriptions.`
      : `${rsas.length} RSA's gevonden, ${incomplete.length} onvolledig (<${k} headlines of <3 descriptions).`;
    // Een telling is geen toets (jury 17 december 2026, derde ronde: "Goed" op alleen het aantal koppen). Erbij: de
    // advertentiesterkte gewogen op vertoningen en de vastgepinde koppen. De extensies (sitelinks, bel-, promotie-assets:
    // de "CTR boosters" van dit punt) worden niet gesynchroniseerd: daarom nooit "Goed", en dat staat erbij.
    const q = rsaKwaliteit(rsas, ctx.rsaSterkte ?? null, ctx.rsaAssets ?? null);
    const pct = (n: number) => Math.round(n * 100);
    const totaalBekend = q.perSterkte.POOR + q.perSterkte.AVERAGE + q.perSterkte.GOOD + q.perSterkte.EXCELLENT;
    const slecht = totaalBekend > 0 ? q.perSterkte.POOR / totaalBekend : 0;
    const sterkteZin = ctx.rsaSterkte == null
      ? " De advertentiesterkte kon niet gelezen worden: niet beoordeeld."
      : q.dekking < RSA_STERKTE_MIN_DEKKING
        ? ` De advertentiesterkte is bekend voor ${pct(q.dekking)}% van de vertoningen: te weinig voor een oordeel.`
        : ` Advertentiesterkte, gewogen op vertoningen in ${ctx.venster.kort}: ${pct(slecht)}% slecht, ${pct(q.perSterkte.AVERAGE / totaalBekend)}% gemiddeld, ${pct((q.perSterkte.GOOD + q.perSterkte.EXCELLENT) / totaalBekend)}% goed of uitstekend${q.dekking < 0.99 ? ` (bekend voor ${pct(q.dekking)}% van de vertoningen)` : ""}.`;
    const pinZin = !q.assetsGelezen
      ? " Of koppen zijn vastgepind, is voor dit venster niet gelezen."
      : q.metPin > 0
        ? ` ${getal(q.metPin)} van de ${getal(q.rsas)} RSA's met vertoningen hebben vastgepinde koppen${q.alleenPositie1 === q.metPin ? `, ${q.metPin === 1 ? "alleen" : "allemaal alleen"} op positie 1 (merk of hoofdboodschap vast; dat is gangbaar)` : q.alleenPositie1 > 0 ? ` (${getal(q.alleenPositie1)} daarvan alleen op positie 1: gangbaar)` : ""}${q.zwaarGepind > 0 ? `; ${getal(q.zwaarGepind)} met de helft of meer van hun koppen vast (geteld tegen alle koppen in de advertentie): daar kan Google nauwelijks combinaties testen` : `; geen enkele met de helft of meer van zijn koppen vast`}.`
        : ` Geen vastgepinde koppen in de ${getal(q.rsas)} RSA's met vertoningen.`;
    const vast = " Google levert geen prestatielabel per kop meer; de extensies (sitelinks, bel- en promotie-assets) worden niet gesynchroniseerd en zijn niet beoordeeld: kijk ze na in Google Ads.";
    const sterkteGemeten = ctx.rsaSterkte != null && q.dekking >= RSA_STERKTE_MIN_DEKKING;
    const zwak = sterkteGemeten && slecht >= RSA_SLECHT_MAX_AANDEEL;
    const advies = zwak ? ` De meeste vertoningen lopen op advertenties met een slechte sterkte: vul de koppen aan met unieke teksten (zoekwoord, aanbod, USP), en maak vastgepinde koppen los waar dat kan.` : q.zwaarGepind > 0 ? " Maak vastgepinde koppen los waar het niet om een wettelijke of merktekst gaat." : "";
    const comments = `${telling}${sterkteZin}${pinZin}${advies}${vast}`;
    // Alleen de sterkte maakt dit Onvoldoende; onvolledige RSA's bleven Voldoende, zoals vóór de derde ronde (review 17
    // december 2026, punt 8: "meer dan de helft onvolledig" was een nieuwe regel zonder vraag of besluit erachter).
    if (zwak) return { score: "Onvoldoende", comments, confidence: "high" };
    return { score: "Voldoende", comments, confidence: sterkteGemeten ? "medium" : "low" };
  },

  // #21: PMAX campagnedoelen?
  21: (ctx) => {
    const pmax = ctx.campaigns.filter((c) => c.campaign_type === "PERFORMANCE_MAX");
    if (pmax.length === 0) return { score: "Niet van toepassing", comments: "Geen ingeschakelde PMax-campagnes in dit account (stand bij de laatste sync).", confidence: "high" };
    return doelenOordeel(ctx, "PERFORMANCE_MAX");
  },

  // #23: PMAX branded zoektermen?
  23: (ctx) => {
    const pmax = ctx.campaigns.filter((c) => c.campaign_type === "PERFORMANCE_MAX");
    if (pmax.length === 0) return { score: "Niet van toepassing", comments: "Geen ingeschakelde PMax-campagnes in dit account (stand bij de laatste sync).", confidence: "high" };
    // Uit de zoektermen van PMax (verbeterplan punt 9, jury 17 december 2026): hoeveel van de kosten gaat naar de eigen
    // merknaam, en wat is de ROAS met en zonder merk? Hier stond "Controleer of branded termen zijn uitgesloten via Google
    // Support", terwijl je merkuitsluitingen in PMax zelf instelt, en terwijl het merk twee derde van de PMax-kosten droeg.
    const m = merkInPmax(ctx);
    const merkZoek = actief(ctx).filter((c) => c.campaign_type === "SEARCH" && (isMerkCampagne(c.campaign_name) || merkenVan(ctx).some((mk) => compact(c.campaign_name).includes(mk))));
    const zoekZin = merkZoek.length > 0 ? ` Er is een merkcampagne in Search (${namenLijst(merkZoek.map((c) => c.campaign_name), 2)}).` : " Er is geen merkcampagne in Search.";
    if (!m) {
      const reden = merkenVan(ctx).length === 0 ? "de eigen merknaam is niet bekend (geen accountnaam of website)" : `geen PMax-zoektermen met kosten in ${ctx.venster.kort}`;
      return { score: "Niet beoordeeld", comments: `${pmax.length} PMax-campagne(s); het merkverkeer is niet te meten: ${reden}. Kijk in het zoektermrapport van PMax welk deel van de kosten op de eigen merknaam valt; een merkuitsluiting stel je zelf in bij de campagne (merkenlijst).${zoekZin}`, confidence: "low" };
    }
    const aandeel = m.kosten > 0 ? m.merkKosten / m.kosten : 0;
    const dekking = (() => {
      const pmaxKosten = ctx.campaignMonthly.filter((r) => r.campaign_type === "PERFORMANCE_MAX").reduce((s2, r) => s2 + (Number(r.cost) || 0), 0);
      return pmaxKosten > 0 ? ` De zoektermen dekken ${bedrag(ctx, m.kosten)} van de ${bedrag(ctx, pmaxKosten)} PMax-kosten (${Math.round(Math.min(1, m.kosten / pmaxKosten) * 100)}%; de rest is Shopping, Display en video zonder zoekterm).` : "";
    })();
    // Het advies alleen voor PMax-campagnes die nu nog aan staan: een campagne die er niet meer is, telt in de totalen
    // (het venster) maar krijgt geen merkuitsluiting meer (review 17 december 2026).
    const nuAan = new Set(actief(ctx).filter((c) => c.campaign_type === "PERFORMANCE_MAX").map((c) => c.campaign_name));
    const zwaar = m.per.filter((p) => p.aandeel >= MERK_PMAX_MAX_AANDEEL && (nuAan.size === 0 || nuAan.has(p.campagne)));
    // Geen ROAS voor een campagne met een paar tientjes (jury 17 december 2026, derde ronde: "43,49x" voor een gepauzeerde
    // campagne met een paar tientjes kosten): onder MERK_PMAX_MIN_AANDEEL van de zoektermkosten alleen het bedrag, en "niet meer aan" erbij.
    const groot = m.per.filter((p) => m.kosten > 0 && p.kosten / m.kosten >= MERK_PMAX_MIN_AANDEEL);
    const kleintjes = m.per.filter((p) => !groot.includes(p));
    const perCampagne = [
      ...groot.slice(0, 4).map((p) => `${p.campagne}${nuAan.size > 0 && !nuAan.has(p.campagne) ? " (niet meer aan)" : ""}: ${Math.round(p.aandeel * 100)}% merk (ROAS ${roasOf(p.merkWaarde, p.merkKosten)} met merk, ${roasOf(p.waarde - p.merkWaarde, p.kosten - p.merkKosten)} zonder)`),
      ...(kleintjes.length > 0 ? [`${kleintjes.length} kleine campagne(s) samen ${bedrag(ctx, kleintjes.reduce((t, p) => t + p.kosten, 0))}, te weinig voor een ROAS`] : []),
    ].join("; ");
    const variantZin = m.varianten.length > 0 ? `, met de spelvariant${m.varianten.length === 1 ? "" : "en"} ${namenLijst(m.varianten.map((x) => `'${x}'`), 3)} gevolgd door een productsoort uit de eigen feed` : "";
    const kop = `PMax-zoektermen in ${ctx.venster.kort}: ${bedrag(ctx, m.merkKosten)} van ${bedrag(ctx, m.kosten)} (${Math.round(aandeel * 100)}%) op de eigen merknaam (${m.merken.map((x) => `'${x}'`).join(", ")}${variantZin}), ROAS ${roasOf(m.merkWaarde, m.merkKosten)} op merk tegen ${roasOf(m.waarde - m.merkWaarde, m.kosten - m.merkKosten)} zonder merk. Per campagne: ${perCampagne}.${dekking}${m.beschrijvend.length > 0 ? ` ${m.beschrijvend.map((x) => `'${x}'`).join(", ")} is ook een gewone omschrijving (in de zoektermen staat het vooral achter andere woorden, zoals een categorie): alleen de zoektermen die het domein noemen, tellen als merk.` : ""}`;
    const u = pmaxUitsluitingStand(ctx, m.merken);
    if (zwaar.length > 0) {
      const advies = u && u.merkUitgesloten > 0
        ? `De merknaam staat op PMax al als uitsluiting, en toch komt er merkverkeer door (een andere schrijfwijze, een spelvariant, of de uitsluiting kwam later dan ${ctx.venster.kort}): vul die aan met de varianten hierboven, of gebruik een merkuitsluiting via een merkenlijst in de campagne-instellingen, en vang het merkverkeer met een eigen merkcampagne in Search.`
        : "Sluit de merknaam uit in PMax (merkuitsluiting via een merkenlijst in de campagne-instellingen) en vang het merkverkeer met een eigen merkcampagne in Search.";
      return { score: "Onvoldoende", comments: `${kop}${u ? ` ${u.tekst}` : ""} In ${namenLijst(zwaar.map((p) => p.campagne), 3)} gaat ${zwaar.length === 1 ? "minstens" : "telkens minstens"} ${Math.round(MERK_PMAX_MAX_AANDEEL * 100)}% van de zoektermkosten naar de eigen merknaam: dan rekent PMax zich rijk met klanten die het merk al kennen, en is de ROAS zonder merk de echte maat voor opschalen. ${advies}${zoekZin}`, confidence: "high" };
    }
    if (aandeel >= MERK_PMAX_KLEIN_AANDEEL) return { score: "Voldoende", comments: `${kop}${u ? ` ${u.tekst}` : ""} Een deel van PMax draait op de eigen merknaam: houd het bij, en sluit het merk uit als het aandeel groeit.${zoekZin}`, confidence: "medium" };
    return { score: "Goed", comments: `${kop}${u ? ` ${u.tekst}` : ""} Het merkverkeer is een klein deel van PMax.${zoekZin}`, confidence: "medium" };
  },

  // #24: Audience signals. Worden niet gesynchroniseerd; met PMax handmatig, zonder PMax n.v.t.
  // Hier stond geen evaluator, en dan zei de audit "Gedeeltelijke data beschikbaar" over data die
  // er niet is.
  24: (ctx) => {
    const pmax = actief(ctx).filter((c) => c.campaign_type === "PERFORMANCE_MAX");
    if (pmax.length === 0) return { score: "Niet van toepassing", comments: "Geen actieve PMax-campagnes in dit account.", confidence: "high" };
    // Het signaalmateriaal uit het lijstaanbod (jury 19 december 2026: "Niet beoordeeld" terwijl de lijsten in de database
    // stonden, en een klantenlijst op 0). Welke lijst op welke assetgroep staat, wordt nog steeds niet gesynchroniseerd.
    const aanbod24 = aanbodVan(ctx);
    if (aanbod24) {
      const m24 = lijstMeting(ctx.gebruikersLijsten ?? []);
      const basis = `${pmax.length} PMax-campagne(s); welke doelgroepsignalen per assetgroep staan, wordt niet gesynchroniseerd (kijk het na per assetgroep).${aanbod24.kort}`;
      const geenMateriaal = aanbod24.gericht.length === 0 && aanbod24.klanten.length === 0;
      const meetgat = m24.crmLeeg.length > 0 || (m24.leegWinkelwagen.length > 0 && m24.winkelwagenMetLeden.length === 0);
      if (geenMateriaal) return { score: "Onvoldoende", comments: `${basis} Er is geen bruikbare lijst op intentie of klant om als signaal te geven: maak die aan (productbekijkers, kopers, een klantenlijst).`, confidence: "medium" };
      return { score: "Voldoende", comments: `${basis} Geef de lijsten op intentie en de klantenlijst als signaal mee${meetgat ? ", en vul eerst de lege lijsten (zie #35): een signaal zonder leden doet niets" : ""}.`, confidence: "low" };
    }
    return { score: "Niet beoordeeld", comments: `${pmax.length} PMax-campagne(s); de doelgroepsignalen worden niet gesynchroniseerd. Controleer ze handmatig per assetgroep.`, confidence: "low" };
  },

  // #25: PMAX assets?
  // #25 vroeg "zijn assets toegevoegd en geoptimaliseerd?" en telde assetgroepen MET IMPRESSIES.
  // Dat is een andere vraag: een groep die draait op twee koppen en zonder video kreeg
  // "Voldoende", want hij had impressies. Nu tegen Google's eigen minima per veldtype, via
  // dezelfde analyse als de assetkaart op het dashboard (lib/pmax/assetdekking.ts).
  25: (ctx) => {
    const stand = pmaxAssetStand(ctx);
    const vooraf = assetVooraf(ctx, stand);
    if (vooraf) return vooraf;

    const d = analyseerAssetdekking(stand.assets, undefined, { nietGelezenAlsAfwezig: ["LOGO"] });
    const onvolledig = d.groepen.filter((g) => g.tekorten.length > 0);
    const zonderVideo = d.zonderVideo.length;
    const perGroep = onvolledig.slice(0, 3).map((g) => `${g.groep}: ${groepsactie({ ...g, zonderVideo: false, zwak: 0 })}`);
    const comments = [
      `${d.groepen.length} assetgroep(en) in de ${stand.actievePmax.length} actieve PMax-campagne(s): ${d.compleet} voldoen aan alle minima, ${onvolledig.length} onder Google's minimum, ${zonderVideo} zonder eigen video.`,
      perGroep.length > 0 ? `Onder het minimum: ${perGroep.join("; ")}${onvolledig.length > 3 ? ` (+${onvolledig.length - 3} meer)` : ""}.` : "",
      assetStandZinnen(stand, d),
    ].filter(Boolean).join(" ");

    // Onder het minimum is geen smaakkwestie: zo'n groep draait niet op alle plaatsingen.
    if (onvolledig.length > 0) return { score: "Onvoldoende", comments, confidence: "high" };
    // Video is formeel optioneel, dus dat drukt het oordeel niet naar onvoldoende.
    if (zonderVideo > 0) return { score: "Voldoende", comments, confidence: "high" };
    return { score: "Goed", comments, confidence: "high" };
  },

  // #26 + #33: Product performance verdeling
  26: (ctx) => {
    if (!actief(ctx).some((c) => c.campaign_type === "PERFORMANCE_MAX")) return { score: "Niet van toepassing", comments: "Geen actieve PMax-campagnes in dit account.", confidence: "high" };
    return evaluateProductPerformance(ctx, "PERFORMANCE_MAX");
  },
  33: (ctx) => {
    if (!typeInVenster(ctx, "SHOPPING")) return geenTypeOordeel(ctx, "SHOPPING");
    const o = evaluateProductPerformance(ctx, "SHOPPING");
    // Een te laag handmatig bod houdt producten uit de veiling (jury 17 december 2026: honderden producten met low_manual_bids).
    const laag = feedProblemenPerType(ctx.shoppingProducten ?? []).find((p) => p.code === "low_manual_bids");
    if (!laag || o.score === "Niet beoordeeld") return o;
    return laagBodOordeel(ctx, o, laag.aantal);
  },

  // #27: Shopping + PMAX kannibalisatie?
  27: (ctx) => metSearchPmaxOverlap(ctx, kannibalisatieOordeel(ctx)),

  // #30: Shopping negatives? Alleen de Shopping-zoektermen; was een kopie van #18 over beide.
  30: (ctx) => zoektermOordeel(ctx, "SHOPPING"),

  // #32: Shopping zoekpartners? Alleen de Shopping-campagnes.
  32: (ctx) => netwerkOordeel(ctx, "SHOPPING"),

  // #34: Remarketing campagnes actief?
  34: (ctx) => {
    if (ctx.campaigns.length === 0 && gestoptInVenster(ctx).length === 0) return { score: "Niet beoordeeld", comments: "Geen campagnes.", confidence: "low" };
    // Ook de remarketing die nu niet meer aan staat maar in het venster kosten maakte (review 17 december 2026, punt 1).
    const alleRm = remarketingCampagnes(ctx, true);
    if (alleRm.length === 0) {
      // Met de historie over twaalf maanden en met PMax (jury 17 december 2026: "geen remarketing" bij een account dat in mei
      // een remarketingcampagne draaide, en "zet remarketing op" bij een account met alleen PMax, die eerdere bezoekers zelf
      // al bereikt).
      // Alleen campagnes die naar hun naam remarketing waren: een Video-campagne voor merkbekendheid is geen remarketing.
      const tijd = remarketingInDeTijd(ctx, [], true);
      const eerder = tijd ? ` Eerder in de afgelopen twaalf maanden wel: ${tijd.tekst.replace(/^Over twaalf maanden: /, "")}` : "";
      const pmax = actief(ctx).filter((c) => c.campaign_type === "PERFORMANCE_MAX");
      if (pmax.length > 0) {
        // Voldoende alleen met remarketinglijsten op die PMax in de doelgroepcijfers (review 17 december 2026: elke actieve
        // PMax gaf hier Voldoende, ook zonder één lijst in de data). Zonder die cijfers is het niet gemeten.
        const lijsten = doelgroepLijsten(ctx, pmax.map((c) => c.campaign_name));
        const pmaxZin = `Geen aparte remarketingcampagne (Display, Discovery, YouTube, Demand Gen) actief. ${pmax.length} actieve PMax-campagne(s) kunnen ook eerdere bezoekers bereiken: PMax biedt zelf op websitebezoekers en klantlijsten.`;
        const slot = ` Een aparte remarketingcampagne is daarnaast alleen zinvol met een eigen boodschap of aanbod.${eerder}`;
        if (lijsten) {
          return { score: "Voldoende", comments: `${pmaxZin} In ${lijsten.bereik} stonden ${getal(lijsten.lijsten.length)} doelgroeplijst(en) met kosten op die PMax-campagne(s): ${namenLijst(lijsten.lijsten.map((l) => `${l.naam} (${bedrag(ctx, l.kosten)})`), 3)}.${slot}`, confidence: "medium" };
        }
        // Alleen feed-only PMax (jury 17 december 2026, derde ronde): dan is er wel iets te zeggen. Zonder tekst, beeld of
        // video toont PMax eerdere bezoekers alleen productadvertenties; een eigen boodschap voor wie een product bekeek of
        // in de winkelwagen liet staan, is er niet.
        const stand = pmaxAssetStand(ctx);
        if (stand.inventarisBekend && stand.zonderAssets.length === pmax.length) {
          return { score: "Voldoende", comments: `${pmaxZin} Alle ${pmax.length} zijn feed-only (geen tekst-, beeld- of videoassets, zie #48): eerdere bezoekers zien daar alleen productadvertenties, zonder eigen boodschap. Kans: een remarketingcampagne (Demand Gen met de productfeed) op ${remarketingDoel(ctx)}, met een eigen boodschap (levertijd, advies, garantie), of een assetgroep met assets en die lijsten als doelgroepsignaal. Begin klein en meet de omzet met en zonder.${winkelwagenLeegKort(ctx)}${eerder}`, confidence: "medium" };
        }
        return { score: "Niet beoordeeld", comments: `${pmaxZin} Of er remarketinglijsten als doelgroepsignaal op staan, is niet te zien: er zijn geen doelgroepcijfers voor die campagnes, en de signalen per assetgroep worden niet gesynchroniseerd (zie #24). Kijk het na per assetgroep.${aanbodVan(ctx)?.kort ?? ""}${slot}`, confidence: "low" };
      }
      return { score: "Onvoldoende", comments: `Geen remarketing campagnes actief (Display, Discovery, YouTube, Demand Gen). Overweeg remarketing op te zetten${tijd ? ", en leer van de vorige" : ""}.${eerder}`, confidence: "high" };
    }
    // Alleen wat in het venster liep of al bestond (jury 17 december 2026).
    const { binnen: remarketing, erna } = splitsOpVenster(ctx, alleRm);
    const na = `${gestoptZin(ctx, remarketing)}${naVensterZin(ctx, erna)}`;
    const weg = gestoptNamen(ctx);
    const nogAan = remarketing.filter((c) => !weg.has(c.campaign_name));
    const aantal = `${remarketing.length} remarketing campagne(s) ${nogAan.length < remarketing.length ? `met kosten in ${ctx.venster.kort}` : "actief"}`;
    if (remarketing.length === 0) return { score: "Niet beoordeeld", comments: `Geen remarketingcampagne die in ${ctx.venster.kort} al bestond.${na}`, confidence: "low" };
    // Bestaan is niet genoeg (11 december 2026: "Goed" voor een remarketingcampagne met $608 kosten en 0 conversies).
    const p = remarketingPrestatie(ctx, remarketing);
    const namen = remarketing.map((c) => c.campaign_name).slice(0, 3).join(", ");
    // Twaalf maanden, ook beëindigde campagnes (review 12 december 2026: de oude remarketing haalde ruim tien conversies per
    // maand, de opvolger 0-2; die breuk zag de audit niet, want hij keek alleen naar de venstermaand).
    const tijd = remarketingInDeTijd(ctx, remarketing.map((c) => c.campaign_name));
    const metTijd = (t: string) => `${tijd ? `${t} ${tijd.tekst}` : t}${na}`;
    // Zonder cijfers is er geen oordeel over de prestatie, en zonder kosten draait hij niet (review 11 december, I4).
    if (p.metCijfers === 0) return { score: "Niet beoordeeld", comments: metTijd(`${remarketing.length} remarketing campagne(s) ingesteld: ${namen}. Geen campagnecijfers in ${ctx.venster.kort}: of ze iets opleveren, is niet te toetsen.`), confidence: "low" };
    if (p.kosten <= 0) return { score: "Voldoende", comments: metTijd(`${remarketing.length} remarketing campagne(s) ingesteld (${namen}), maar zonder kosten in ${ctx.venster.kort}: ze zijn niet actief. Zet ze aan of ruim ze op.`), confidence: "medium" };
    // Over DRIE maanden tot en met het venster (jury 17 december 2026, derde ronde: één maand met een paar honderd dollar en 0 conversies
    // was "nog te weinig", terwijl dezelfde campagne in drie maanden het zevenvoudige kostte voor nog geen drie conversies).
    const drie = remarketingDrieMaanden(ctx, remarketing.map((c) => c.campaign_name));
    if (drie?.bewijs) {
      const aanKosten3 = remarketingPrestatie(ctx, nogAan).kosten;
      const opvolger = erna.length > 0 ? ` ${namenLijst(erna.map((c) => c.campaign_name), 2)} draait inmiddels: zet daar niet dezelfde opzet op zonder de doelgroepen, het bod en de creatives te herzien.` : "";
      const advies = aanKosten3 > 0 ? " Herzie doelgroepen, frequentie en creatives, of zet het budget elders in." : ` Ze staan inmiddels niet meer aan.${opvolger}`;
      return { score: "Onvoldoende", comments: metTijd(`${aantal}: ${namen}. Over ${drie.bereik}: ${bedrag(ctx, drie.kosten)} kosten en ${eenDecimaal(drie.conversies)} conversies${drie.conversies > 0 ? ` (${bedrag(ctx, drie.kosten / drie.conversies)} per conversie)` : ""}, tegen een account-CPA van ${bedrag(ctx, drie.accCpa)} in dezelfde maanden: zo weinig conversies is bij dit budget geen toeval meer.${advies}`), confidence: "high",
        ...(aanKosten3 > 0 ? { geld: { bedrag: aanKosten3, actie: `Remarketing met te weinig conversies herzien of stoppen (${bedrag(ctx, aanKosten3)} in ${ctx.venster.kort})` } } : {}) };
    }
    const drieZin = drie ? ` Over ${drie.bereik}: ${bedrag(ctx, drie.kosten)} kosten en ${eenDecimaal(drie.conversies)} conversies.` : "";
    if (p.conversies === 0 && p.kosten > 0) {
      // Onvoldoende alleen boven de bewijsdrempel (dezelfde regel als #37, jury 17 december 2026).
      const { bewijs, accCpa } = remarketingZonderConversieBewijs(ctx, p.kosten);
      const lat = accCpa != null ? ` (account-CPA ${bedrag(ctx, accCpa)} in ${ctx.venster.kort})` : "";
      // Het oordeel gaat over het venster, het advies en het bedrag voor de top 5 alleen over wat nu nog aan staat: een
      // campagne die al gepauzeerd is, hoeft niet meer herzien of gestopt te worden (review 17 december 2026, punt 1).
      const aanKosten = remarketingPrestatie(ctx, nogAan).kosten;
      const advies = aanKosten > 0
        ? "Toets doelgroepen, frequentie en creatives, of zet het budget elders in."
        : "Ze staan inmiddels niet meer aan: daar is geen actie meer nodig; neem dit mee als er weer remarketing komt.";
      return { score: bewijs ? "Onvoldoende" : "Voldoende", comments: metTijd(`${remarketing.length} remarketing campagne(s) met kosten of gestart in ${ctx.venster.kort} (${namen}), samen ${bedrag(ctx, p.kosten)} kosten en 0 conversies: ${bewijs ? `genoeg kosten om te zeggen dat ze niets opleveren${lat}. ${advies}` : `nog te weinig kosten om te bewijzen dat ze niets opleveren${lat}; ${aanKosten > 0 ? "volg ze, maar trek nog geen conclusie." : "ze staan inmiddels niet meer aan."}`}${drieZin}`), confidence: bewijs ? "high" : "medium",
        ...(bewijs && aanKosten > 0 ? { geld: { bedrag: aanKosten, actie: `Remarketing zonder conversies herzien of stoppen (${bedrag(ctx, aanKosten)} in ${ctx.venster.kort})` } } : {}) };
    }
    const comments = metTijd(`${aantal}: ${namen}; ${eenDecimaal(p.conversies)} conversies voor ${bedrag(ctx, p.kosten)} in ${ctx.venster.kort}.${drieZin}`);
    if (tijd?.breuk) return { score: "Voldoende", comments, confidence: "high" };
    return { score: "Goed", comments, confidence: "high" };
  },

  // #37: Remarketing biedstrategie logisch?
  37: (ctx) => {
    const alleRm = remarketingCampagnes(ctx, true);
    if (alleRm.length === 0) return { score: "Niet van toepassing", comments: "Geen remarketing campagnes in dit account.", confidence: "high" };
    const { binnen: remarketing, erna } = splitsOpVenster(ctx, alleRm);
    const na = `${gestoptZin(ctx, remarketing)}${naVensterZin(ctx, erna)}`;
    const weg = gestoptNamen(ctx);
    if (remarketing.length === 0) return { score: "Niet beoordeeld", comments: `Geen remarketingcampagne die in ${ctx.venster.kort} al bestond.${na}`, confidence: "low" };
    const strategies = [...new Set(remarketing.map((c) => c.bidding_strategy))];
    const p = remarketingPrestatie(ctx, remarketing);
    const opConversie = remarketing.filter((c) => CONVERSIESTRATEGIEEN.has(c.bidding_strategy));
    if (p.metCijfers === 0 || p.kosten <= 0) return { score: "Niet beoordeeld", comments: `Remarketing biedstrategieën: ${strategies.join(", ")}. ${p.metCijfers === 0 ? "Geen cijfers" : "Geen kosten"} in ${ctx.venster.kort} om te toetsen of die strategie werkt.${na}`, confidence: "low" };
    if (opConversie.length > 0 && p.conversies === 0 && p.kosten > 0) {
      // Dezelfde bewijsregel als #34 (jury 17 december 2026), ook over drie maanden (derde ronde), en het advies per type.
      const drie37 = remarketingDrieMaanden(ctx, remarketing.map((c) => c.campaign_name));
      const bewijs = remarketingZonderConversieBewijs(ctx, p.kosten).bewijs || !!drie37?.bewijs;
      const drieZin37 = drie37 ? ` Over ${drie37.bereik}: ${bedrag(ctx, drie37.kosten)} kosten en ${eenDecimaal(drie37.conversies)} conversies (zie #34).` : "";
      // Advies alleen voor wat nu nog aan staat (review 17 december 2026, punt 1); de strategie in het venster blijft het oordeel.
      const opConversieAan = opConversie.filter((c) => !weg.has(c.campaign_name));
      const advies = opConversieAan.length > 0 ? remarketingStrategieAdvies(opConversieAan.map((c) => c.campaign_type)) : "Die campagne(s) staan inmiddels niet meer aan: geen strategieadvies meer.";
      return { score: bewijs ? "Onvoldoende" : "Voldoende", comments: `Remarketing biedt op conversies (${strategies.join(", ")}), maar registreerde er 0 in ${ctx.venster.kort} bij ${bedrag(ctx, p.kosten)} kosten: de strategie heeft geen signaal om op te sturen${bewijs ? "" : " (nog onder de bewijsdrempel van #34)"}.${drieZin37} ${advies}${na}`, confidence: bewijs ? "high" : "medium" };
    }
    if (opConversie.length === remarketing.length) return { score: "Goed", comments: `Remarketing biedt op conversies (${strategies.join(", ")}) en registreerde er ${eenDecimaal(p.conversies)} in ${ctx.venster.kort}.${na}`, confidence: "medium" };
    return { score: "Voldoende", comments: `Remarketing biedstrategieën: ${strategies.join(", ")}; ${eenDecimaal(p.conversies)} conversies in ${ctx.venster.kort}.${na}`, confidence: "medium" };
  },

  // #40: Campagnestructuur logisch?
  // Uit de historie, niet uit een telling (jury 17 december 2026, derde ronde): hier stond "Relatief veel campagnes —
  // controleer of structuur logisch is" (boilerplate), of "Compact en overzichtelijk" bij een account dat in twaalf maanden
  // dertien campagnes had, zijn hoofdcampagne opnieuw opzette (leerfase en historie kwijt), losse proeven draaide en twee
  // PMax-campagnes met grotendeels dezelfde producten had. Nu: de lopende campagnes, starts, stops, herstarts en korte
  // proeven uit ads_campaign_monthly, de productoverlap van #27, het merk van #23, en kleine lopende campagnes.
  40: (ctx) => {
    if (ctx.campaigns.length === 0 && (ctx.campagneHistorie ?? []).length === 0) return { score: "Niet beoordeeld", comments: "Geen campagnes.", confidence: "low" };
    const lopend = actief(ctx);
    const types = [...new Set(lopend.map((c) => c.campaign_type))];
    // Beëindigd (einddatum voorbij) apart van afgelopen experimenten (review 17 december 2026, punt 3: acht proefvarianten
    // van experimenten heetten "campagnes met een verstreken einddatum: ruim ze op").
    const geeindigd = ctx.campaigns.filter((c) => isBeeindigd(c.serving_status));
    const experimenten = geeindigd.filter((c) => String(c.experiment_type ?? "").toUpperCase() === "EXPERIMENT");
    const beeindigd = geeindigd.length - experimenten.length;
    const delen: string[] = [`${lopend.length} lopende campagne(s) bij de laatste sync (${standDatum(ctx) ?? "datum onbekend"}) over ${types.length} type(s): ${types.map(typeNaam).join(", ")}.`];
    const signalen: string[] = [];
    // Wat al een eigen punt heeft (de productoverlap van #27, het merk van #23) telt samen hoogstens één keer mee naar
    // Onvoldoende, en opruimwerk (een verstreken einddatum) houdt alleen "Goed" tegen (review 17 december 2026, punt 5:
    // overlap en merk telden als twee signalen, voor feiten die #27 en #23 al beoordelen).
    const licht: string[] = [];
    let enkeleProef: CampagneLoop | null = null;
    let kans40: Oordeel["kans"] | null = null;
    // Starts, stops, herstarts en korte proeven over de twaalf maanden tot en met het venster.
    const maand = ctx.venster.maand;
    const hist = ctx.campagneHistorie ?? [];
    if (maand && hist.length > 0) {
      const begin = maandenTerug(maand, 11);
      const lopen = campagneLopen(hist);
      const gestart = lopen.filter((l) => l.eerste > begin);
      const gestopt = lopen.filter((l) => l.laatste < maand);
      const her = herstarts(lopen, begin, maand, feedMerkStand(ctx).naamWoorden);
      const inHer = new Set(her.flatMap((h) => [h.oud.naam, h.nieuw.naam]));
      const proeven = korteProeven(lopen, begin, maand, inHer);
      // "Begonnen" alleen op de startdatum (jury 18 december 2026: campagnes van jaren geleden die weer kosten kregen, telden
      // als nieuw). Zonder bekende startdatum: begonnen, met die kanttekening.
      const startVan = new Map([...(ctx.nietMeerIngeschakeld ?? []), ...ctx.campaigns].map((c) => [c.campaign_name, String(c.start_date_time ?? "").slice(0, 10)]));
      const herop = gestart.filter((l) => { const d = startVan.get(l.naam); return !!d && /^\d{4}-\d{2}-\d{2}$/.test(d) && d < begin; });
      const nieuw = gestart.length - herop.length;
      const startZin = herop.length > 0
        ? `${getal(gestart.length)} kregen in die periode voor het eerst kosten: ${getal(nieuw)} nieuw, ${getal(herop.length)} heropgestart (eerder aangemaakt: ${namenLijst(herop.map((l) => `${l.naam}, start ${startVan.get(l.naam)!.slice(0, 4)}`), 3)})`
        : `${getal(gestart.length)} begonnen in die periode`;
      delen.push(`In ${maandBereik(begin, maand)} hadden ${getal(lopen.length)} campagnes kosten: ${startZin}, ${getal(gestopt.length)} hadden in ${ctx.venster.kort} geen kosten meer.`);
      if (her.length > 0) {
        signalen.push("herstart");
        // Als keten, met de ROAS voor en na (jury 18 december 2026: een herbouw van meerdere PMax-campagnes, het grootste deel
        // van de jaarkosten, stond als één herstart van een kleine campagne).
        const ketens = herstartKetens(her);
        // De ROAS voor en na alleen aan DEZELFDE kant van een meetbreuk, en de leerfase-zin alleen bij slim bieden en een nieuwe
        // campagne (jury 19 december 2026; echte-toetsen.ts, ketenTekst en leerfaseBijHerstart).
        const breuken = meetbreukMaanden(ctx);
        const ketenTekstVan = (k: CampagneLoop[]) => ketenTekst(k, hist, breuken, (n) => bedrag(ctx, n));
        const meta = new Map([...(ctx.nietMeerIngeschakeld ?? []), ...ctx.campaigns].map((c) => [c.campaign_name, c]));
        const leerfase = leerfaseBijHerstart(her, meta);
        const jaar = lopen.reduce((t, l) => t + l.kosten, 0);
        const inKeten = ketens.flat().reduce((t, l) => t + l.kosten, 0);
        const aandeel = jaar > 0 ? inKeten / jaar : 0;
        if (aandeel > HERSTART_ZWAAR_AANDEEL) signalen.push("herbouw", "herbouw_groot");
        const slot = leerfase
          ? "Een nieuwe campagne met slim bieden begint met een lege leerfase en zonder de historie van de oude; vergelijk het rendement voor en na, en pas een bestaande campagne liever aan dan haar opnieuw op te zetten."
          : "De opvolgers bieden niet slim of bestonden al vóór hun voorganger: geen lege leerfase. Vergelijk het rendement voor en na aan dezelfde kant van een meetbreuk.";
        delen.push(`Opnieuw opgezet (zelfde type, bijna dezelfde naam of hetzelfde merk uit de feed, binnen ${HERSTART_MAX_MAANDEN} maanden): ${namenLijst(ketens.map(ketenTekstVan), 3)}. Samen ${Math.round(aandeel * 100)}% van de kosten over twaalf maanden. ${slot}`);
      }
      if (proeven.length >= 2) {
        signalen.push("proeven");
        delen.push(`${getal(proeven.length)} korte proeven (hoogstens ${PROEF_MAX_MAANDEN} maanden kosten, al gestopt; seizoens- en actiecampagnes niet meegeteld): ${namenLijst(proeven.map((l) => `${l.naam} (${bedrag(ctx, l.kosten)})`), 4)}. Leg per proef vast wat getoetst werd en wat eruit kwam; losse proeven zonder conclusie verspreiden budget en leerdata.`);
      } else if (proeven.length === 1) {
        enkeleProef = proeven[0];
        delen.push(`Eén korte proef (hoogstens ${PROEF_MAX_MAANDEN} maanden kosten, al gestopt): ${proeven[0].naam} (${bedrag(ctx, proeven[0].kosten)}).`);
      }
    }
    // De productoverlap van #27 en het merk van #23: dezelfde structuurvraag, niet tegen elkaar in.
    // Alleen met PMax, zoals #27: tussen Shopping-campagnes met prioriteiten is overlap de opzet (Catch), geen fout.
    const metPmax = lopend.some((c) => c.campaign_type === "PERFORMANCE_MAX");
    const overlap = metPmax ? overlapZin(ctx, lopend.filter((c) => c.campaign_type === "SHOPPING" || c.campaign_type === "PERFORMANCE_MAX")) : null;
    if (overlap?.groot) {
      licht.push("overlap");
      delen.push("Producten staan grotendeels in meer dan één Shopping- of PMax-campagne (zie #27).");
    }
    const merkZwaar = merkzwarePmax(ctx).filter((p) => lopend.some((c) => c.campaign_name === p.campagne));
    const merkZoek = lopend.some((c) => c.campaign_type === "SEARCH" && (isMerkCampagne(c.campaign_name) || merkenVan(ctx).some((mk) => compact(c.campaign_name).includes(mk))));
    if (merkZwaar.length > 0 && !merkZoek) {
      licht.push("merk");
      delen.push(`Het merkverkeer loopt via PMax (${namenLijst(merkZwaar.map((p) => p.campagne), 2)}) en er is geen merkcampagne in Search (zie #23).`);
    }
    // Kleine lopende campagnes: versnippering, met het bedrag erbij in plaats van "controleer of structuur logisch is".
    const kosten = new Map<string, number>();
    for (const r of ctx.campaignMonthly) kosten.set(r.campaign_name, (kosten.get(r.campaign_name) ?? 0) + (Number(r.cost) || 0));
    const totaal = [...kosten.values()].reduce((t, k) => t + k, 0);
    const klein = totaal > 0 ? lopend.filter((c) => (kosten.get(c.campaign_name) ?? 0) / totaal < STRUCTUUR_KLEIN_AANDEEL) : [];
    if (lopend.length > STRUCTUUR_VEEL_CAMPAGNES && klein.length >= lopend.length / 2) {
      signalen.push("versnipperd");
      const kleinKosten = klein.reduce((t, c) => t + (kosten.get(c.campaign_name) ?? 0), 0);
      delen.push(`${getal(klein.length)} van de ${getal(lopend.length)} lopende campagnes hadden elk minder dan ${Math.round(STRUCTUUR_KLEIN_AANDEEL * 100)}% van de kosten in ${ctx.venster.kort} (samen ${bedrag(ctx, kleinKosten)}): zo weinig data per campagne remt slim bieden. Voeg campagnes met hetzelfde doel samen.`);
    }
    if (beeindigd > 0) {
      licht.push("opruimen");
      delen.push(`${getal(beeindigd)} campagne(s) staan nog ingeschakeld met een verstreken einddatum: ruim ze op.`);
    }
    if (experimenten.length > 0) delen.push(`${getal(experimenten.length)} afgelopen experiment(en) (proefvarianten met een verstreken einddatum) tellen niet als lopend.`);
    const weg40 = ctx.nietMeerIngeschakeld?.length ?? 0;
    if (weg40 > 0) delen.push(`${getal(weg40)} campagne(s) uit eerdere syncs zijn niet meer ingeschakeld (gepauzeerd of verwijderd) en tellen niet als lopend.`);
    // Een campagne met een ROAS boven het account die in het venster nog kosten had en nu niet meer aan staat (verbeterplan
    // punt 10, jury 17 december 2026): een kans die nergens stond.
    const gestoptBoven = gestoptMetOpvolger(ctx);
    const acc = vensterAccount(ctx);
    if (gestoptBoven.length > 0) {
      signalen.push("gestopt_boven_account");
      // Geen "zet weer aan" als kans voor een campagne die al een lopende opvolger heeft (review 18 december 2026).
      const zonderOpvolger = gestoptBoven.filter((g) => !g.opvolger);
      kans40 = zonderOpvolger.length > 0 ? gestoptKans(ctx, zonderOpvolger) : null;
      delen.push(`Niet meer ingeschakeld, maar in ${ctx.venster.kort} met een ROAS boven het account (${formatRoas(acc.waarde / acc.kosten)}): ${namenLijst(gestoptBoven.map((g) => `${g.naam} (${bedrag(ctx, g.kosten)}, ROAS ${formatRoas(g.roas)}${g.opvolger ? `; opgevolgd door ${g.opvolger}, die nu loopt` : ""})`), 3)}. Kijk na of dat bewust was (seizoen, voorraad, marge); zo niet, dan blijft daar omzet liggen.`);
    }
    const comments = delen.join(" ");
    if (signalen.length === 0 && licht.length === 0) {
      if (!maand || hist.length === 0) return { score: "Voldoende", comments: `${comments} De campagnes over twaalf maanden konden niet gelezen worden: starts, stops en herstarts zijn niet getoetst.`, confidence: "low" };
      // Zegt alleen wat er echt niet was (review 17 december 2026, punt 6: bij één korte proef stond hier "geen losse proeven").
      return { score: "Goed", comments: `${comments} Geen herstarts, productoverlap of versnippering gevonden${enkeleProef ? "; één losse proef is nog geen patroon" : ", en geen losse proeven"}.`, confidence: "medium" };
    }
    const telt = signalen.length + (licht.includes("overlap") || licht.includes("merk") ? 1 : 0);
    return { score: telt >= 3 ? "Onvoldoende" : "Voldoende", comments, confidence: "medium", ...(kans40 ? { kans: kans40 } : {}) };
  },

  // #22: PMax URL uitbreiding?
  22: (ctx) => {
    if (ctx.pmaxUrlExpansion.length === 0) {
      const pmax = ctx.campaigns.filter((c) => c.campaign_type === "PERFORMANCE_MAX");
      if (pmax.length === 0) return { score: "Niet van toepassing", comments: "Geen ingeschakelde PMax-campagnes in dit account (stand bij de laatste sync).", confidence: "high" };
      return { score: "Niet beoordeeld", comments: "URL expansion data niet beschikbaar.", confidence: "low" };
    }
    const optedOut = ctx.pmaxUrlExpansion.filter((p) => p.urlExpansionOptOut);
    const notOptedOut = ctx.pmaxUrlExpansion.filter((p) => !p.urlExpansionOptOut);
    if (notOptedOut.length === 0) return { score: "Goed", comments: `URL uitbreiding uitgeschakeld bij alle ${ctx.pmaxUrlExpansion.length} PMax campagne(s). Goed — geen irrelevante URL's.`, confidence: "high" };
    if (optedOut.length > 0) return { score: "Voldoende", comments: `${optedOut.length} van ${ctx.pmaxUrlExpansion.length} PMax campagnes met URL uitbreiding uit. ${notOptedOut.map((p) => p.campaignName).join(", ")} heeft het nog aan.`, confidence: "high" };
    return { score: "Onvoldoende", comments: `URL uitbreiding staat aan bij alle ${ctx.pmaxUrlExpansion.length} PMax campagne(s): ${notOptedOut.map((p) => p.campaignName).join(", ")}. Overweeg uitschakelen of irrelevante URL's uitsluiten.`, confidence: "high" };
  },

  // #28: Shopping campagnedoelen?
  28: (ctx) => {
    const shopping = ctx.campaigns.filter((c) => c.campaign_type === "SHOPPING");
    if (shopping.length === 0) return { score: "Niet van toepassing", comments: "Geen Shopping campagnes in dit account.", confidence: "high" };
    const doelen = doelenOordeel(ctx, "SHOPPING");
    const eigen = shoppingBiedOordeel(ctx);
    if (!eigen) return doelen;
    // Geen Shopping-campagne op een strategie met een doel: dan is het oordeel over het bieden zelf het antwoord, geen
    // "n.v.t., beoordeelt #11" (jury 17 december 2026).
    if (doelen.score === "Niet van toepassing") return eigen;
    const volgorde: AuditScore[] = ["Onvoldoende", "Voldoende", "Goed"];
    const score = volgorde.find((x) => x === eigen.score || x === doelen.score) ?? doelen.score;
    return { score, comments: `${doelen.comments} ${eigen.comments}`, confidence: doelen.confidence };
  },

  // #29: Product filters (via account structure — product group counts)
  29: (ctx) => {
    // Ook met alleen PMax (jury 17 december 2026): ook daar sluiten de productgroepen producten uit.
    const shopping = ctx.campaigns.filter((c) => c.campaign_type === "SHOPPING" || c.campaign_type === "PERFORMANCE_MAX");
    if (shopping.length === 0) return { score: "Niet van toepassing", comments: "Geen Shopping- of PMax-campagnes in dit account.", confidence: "high" };
    // PMax zonder Merchant Center (leadgen): geen producten, dus geen productfilters (review 17 december 2026: zo'n account
    // kreeg "Niet beoordeeld: geen productdata", en bij een mislukte feedlezing "bron mislukt", over iets dat er niet is).
    // Alleen als geen enkele campagne een merchant-id heeft, er geen Shopping-campagne is en er geen productcijfers zijn.
    const metMerchant = shopping.some((c) => !!c.shopping_merchant_id && c.shopping_merchant_id !== "0");
    if (!shopping.some((c) => c.campaign_type === "SHOPPING") && !metMerchant && ctx.products.length === 0 && (ctx.shoppingProducten?.length ?? 0) === 0) {
      return { score: "Niet van toepassing", comments: `${shopping.length} PMax-campagne(s) zonder Merchant Center-koppeling (geen merchant-id) en zonder productcijfers: geen productfeed, dus geen productfilters.`, confidence: "high" };
    }
    // De productgroepen zelf worden niet gesynchroniseerd, maar hun gevolg wel: Merchant Center meldt per product
    // 'not_eligible_in_any_campaign' als geen enkele campagne het product meeneemt (review 12 december 2026: ruim de helft
    // van de producten, terwijl hier "Niet beoordeeld (productgroepen niet gesynchroniseerd)" stond).
    const feed = feedGezondheid(ctx.shoppingProducten ?? null);
    if (feed) {
      const pct = Math.round(feed.nergensAandeel * 100);
      // De ernst staat per product, niet per issue: of het andere issue een fout of een waarschuwing is, is niet te zien
      // (review 16 december 2026: ERROR plus een WARNING las als "ligt aan de feed").
      const oorzaak = feed.nergens === 0 ? "" : feed.nergensAnder > 0
        ? ` Daarvan hebben er ${getal(feed.nergensAnder)} nog een ander issue in Merchant Center (${feed.nergensAnderIssues}); of dat een fout is (dan ligt het aan de feed) of een waarschuwing (dan aan het filter), wordt per issue niet opgeslagen: kijk die eerst na.`
        : " Geen van die producten heeft een ander issue in Merchant Center: dan sluiten de campagnes ze buiten (filters of feedlabel), niet de feed.";
      const merkFeed = feedMerkEnDubbelZin(ctx.shoppingProducten ?? []);
      const comments0 = `${getal(feed.nergens)} van de ${getal(feed.totaal)} producten in Merchant Center (${pct}%) staan in geen enkele campagne (not_eligible_in_any_campaign).${oorzaak}${nergensMerkZin(ctx.shoppingProducten ?? [])} De productgroepen zelf worden niet gesynchroniseerd: kijk na welke filters of feedfouten ze buitensluiten.${feedProblemenZin(ctx.shoppingProducten ?? [])}${afgekeurdZin(ctx)}${merkFeed.tekst}${merkUitTitelZin(ctx)}`;
      const comments = `${comments0}${merkGestoptZin(ctx)}`;
      const k29 = merkenKans(ctx);
      const metKans = k29?.kans ? { kans: k29.kans } : {};
      const comments29 = `${comments}${k29?.zin ?? ""}`;
      if (feed.nergensAandeel > 0.25) return { score: "Onvoldoende", comments: comments29, confidence: "high", ...metKans };
      if (feed.nergensAandeel > 0.1 || merkFeed.probleem) return { score: "Voldoende", comments: comments29, confidence: "medium", ...metKans };
      return { score: "Goed", comments, confidence: "medium" };
    }
    // Zonder feed: Niet beoordeeld, met wat de data wel zegt (een score zonder oordeel was het tot 11 december 2026).
    const shopProducten = ctx.products.filter((p) => p.campaign_type === "SHOPPING");
    if (shopProducten.length > 0) {
      const campaigns = [...new Set(shopProducten.map((p) => p.campaign_name))];
      return { score: "Niet beoordeeld", comments: `${getal(productAantal(ctx, "SHOPPING"))} producten met cijfers over ${campaigns.length} Shopping-campagne(s). De productgroepen worden niet gesynchroniseerd: controleer handmatig of de filters producten uitsluiten die wel zouden moeten draaien (of andersom).`, confidence: "low" };
    }
    return { score: "Niet beoordeeld", comments: "Geen productdata beschikbaar om filters te beoordelen.", confidence: "low" };
  },

  // #31: Shopping prioriteitsinstellingen?
  31: (ctx) => {
    if (ctx.shoppingPriorities.length === 0) {
      const shopping = ctx.campaigns.filter((c) => c.campaign_type === "SHOPPING");
      if (shopping.length === 0) return { score: "Niet van toepassing", comments: "Geen Shopping campagnes in dit account.", confidence: "high" };
      return { score: "Niet beoordeeld", comments: "Prioriteitsdata niet beschikbaar.", confidence: "low" };
    }
    const priorities = ctx.shoppingPriorities.map((s) => `${s.campaignName}: prioriteit ${s.priority}`);
    const uniquePriorities = [...new Set(ctx.shoppingPriorities.map((s) => s.priority))];
    if (ctx.shoppingPriorities.length === 1) return { score: "Goed", comments: `1 Shopping campagne: ${priorities[0]}. Prioriteit n.v.t. bij enkele campagne.`, confidence: "high" };
    if (uniquePriorities.length === 1) return { score: "Onvoldoende", comments: `${ctx.shoppingPriorities.length} Shopping campagnes met dezelfde prioriteit (${uniquePriorities[0]}). Differentieer voor betere controle.`, confidence: "high" };
    // Gedifferentieerd is niet hetzelfde als werkend (jury 17 december 2026, derde ronde: "Goed" voor drie Catch-campagnes op
    // de hoogste prioriteit die een paar cent boden en 90% van de veilingen op rangschikking verloren). De campagne met de
    // hoogste prioriteit krijgt de zoekopdracht; wint haar bod niet, dan valt hij niet terug op de lagere prioriteit.
    const vang = catchVan(ctx);
    const basis = `Shopping prioriteiten gedifferentieerd: ${priorities.join(", ")}.`;
    if (vang.length > 0) {
      const vn = catchVoorNa(ctx, vang.map((v) => v.naam));
      if (vn) {
        const lijst0 = namenLijst(vang.map((v) => `${v.naam} (${v.kosten < 10 ? bedragMetCenten(ctx, v.kosten) : bedrag(ctx, v.kosten)} in ${ctx.venster.kort}${v.cpc != null ? `, gem. CPC ${bedragMetCenten(ctx, v.cpc)}` : ""}, ${Math.round(v.rankVerlies * 100)}% verloren op rangschikking)`), 3);
        return { score: "Voldoende", comments: `${basis} De campagne(s) op de hoogste prioriteit draaien nauwelijks mee: ${lijst0}; elk minder dan ${Math.round(CATCH_MAX_KOSTENAANDEEL * 100)}% van de Shopping-kosten. De hoogste prioriteit krijgt de zoekopdracht; verliest haar bod de veiling, dan gaat hij niet naar de lagere prioriteit. ${vn}`, confidence: "medium" };
      }
      const lijst = namenLijst(vang.map((v) => `${v.naam} (${v.kosten < 10 ? bedragMetCenten(ctx, v.kosten) : bedrag(ctx, v.kosten)} in ${ctx.venster.kort}${v.cpc != null ? `, gem. CPC ${bedragMetCenten(ctx, v.cpc)}` : ""}, ${Math.round(v.rankVerlies * 100)}% van het vertoningsaandeel verloren op rangschikking)`), 3);
      return { score: "Voldoende", comments: `${basis} Maar de campagne(s) op de hoogste prioriteit draaien nauwelijks mee: ${lijst}; elk minder dan ${Math.round(CATCH_MAX_KOSTENAANDEEL * 100)}% van de Shopping-kosten en meer dan ${Math.round(CATCH_MIN_RANKVERLIES * 100)}% verloren op rangschikking. De hoogste prioriteit krijgt de zoekopdracht; verliest haar bod de veiling, dan gaat hij niet naar de lagere prioriteit. Zo houdt deze opzet vooral verkeer tegen. Vraag na of dat de bedoeling is (generieke zoekopdrachten bewust goedkoop houden); zo niet, verhoog het bod of zet deze producten op een lagere prioriteit.`, confidence: "medium" };
    }
    return { score: "Goed", comments: basis, confidence: "high" };
  },

  // #35: Remarketing doelgroepen gesegmenteerd?
  35: (ctx) => {
    const alleRm = remarketingCampagnes(ctx, true);
    if (alleRm.length === 0) {
      // Zonder remarketingcampagne het lijstaanbod zelf (jury 19 december 2026: "Niet van toepassing" terwijl er lijsten
      // stonden en de klantenlijst op 0 stond): dat materiaal gebruikt PMax als signaal, en een latere remarketingcampagne.
      const aanbod0 = aanbodVan(ctx);
      if (!aanbod0) return { score: "Niet van toepassing", comments: "Geen remarketing campagnes in dit account.", confidence: "high" };
      const m35 = lijstMeting(ctx.gebruikersLijsten ?? []);
      const meetgat = m35.crmLeeg.length > 0 || (m35.leegWinkelwagen.length > 0 && m35.winkelwagenMetLeden.length === 0) || (m35.leegKopers.length > 0 && m35.kopersMetLeden.length === 0);
      const geen = aanbod0.gericht.length === 0 && aanbod0.klanten.length === 0;
      return {
        score: geen ? "Onvoldoende" : "Voldoende",
        comments: `Geen aparte remarketingcampagne; de lijsten in het account dienen als signaal voor PMax en voor een latere remarketingcampagne.${aanbod0.tekst}${geen ? " Er is geen bruikbare lijst op intentie, tijd of klant: maak die aan (productbekijkers, winkelwagenverlaters, kopers)." : meetgat ? " De segmentatie staat klaar, maar los eerst de lege lijsten op." : " De segmentatie op intentie en klant staat klaar."}`,
        confidence: "medium",
      };
    }
    const { binnen: remarketing, erna } = splitsOpVenster(ctx, alleRm);
    const na = `${gestoptZin(ctx, remarketing)}${naVensterZin(ctx, erna)}`;
    // Uit de doelgroepdata (review 12 december 2026): welke lijsten, met welk budget en welke conversies.
    const lijsten = doelgroepLijsten(ctx, remarketing.map((c) => c.campaign_name));
    const aanbod = aanbodVan(ctx);
    if (lijsten) {
      const p = remarketingPrestatie(ctx, remarketing);
      const top = lijsten.lijsten.slice(0, 4).map((l) => `${l.naam} (${bedrag(ctx, l.kosten)}, ${eenDecimaal(l.conversies)} conv.)`).join(", ");
      // De campagnes MET doelgroepdata, niet alle remarketingcampagnes (jury 17 december 2026), en de dekking: welk deel
      // van de kosten van die campagnes in dezelfde maanden staat op een lijst.
      const dekking = lijsten.campagneKosten > 0 ? lijsten.kosten / lijsten.campagneKosten : null;
      const dekkingZin = dekking != null ? ` De lijsten dekken ${Math.round(dekking * 100)}% van de kosten van die campagne(s) in dezelfde maanden (${bedrag(ctx, lijsten.campagneKosten)}).` : "";
      // Uit de lijstnamen (jury 17 december 2026, derde ronde: "lees de lijstnamen" terwijl de namen er stonden): een
      // algemene lijst (alle bezoekers) tegen lijsten op intentie of tijd, en waar het geld heen gaat. Een lijst zonder naam
      // is onbekend: geen algemene en geen gerichte lijst (review 17 december 2026, punt 1).
      const algemeen = lijsten.lijsten.filter((l) => isAlgemeneLijst(l.naam));
      const onbekend = lijsten.lijsten.filter((l) => isLijstZonderNaam(l.naam));
      const gericht = lijsten.lijsten.filter((l) => !isAlgemeneLijst(l.naam) && !isLijstZonderNaam(l.naam));
      const som = (ls: typeof lijsten.lijsten) => ls.reduce((t, l) => t + l.kosten, 0);
      const pctVan = (k: number) => Math.round((lijsten.kosten > 0 ? k / lijsten.kosten : 0) * 100);
      const algemeenAandeel = lijsten.kosten > 0 ? som(algemeen) / lijsten.kosten : 0;
      const naamDelen = [
        algemeen.length > 0 ? `${pctVan(som(algemeen))}% van de lijstkosten gaat naar algemene lijsten (${namenLijst(algemeen.map((l) => l.naam), 2)})` : null,
        gericht.length > 0 ? `${getal(gericht.length)} lijst(en) op intentie of tijd (${namenLijst(gericht.map((l) => l.naam), 3)}) krijgen samen ${bedrag(ctx, som(gericht))}` : null,
        onbekend.length > 0 ? `${bedrag(ctx, som(onbekend))} (${pctVan(som(onbekend))}%) gaat naar ${onbekend.length === 1 ? "een lijst" : "lijsten"} zonder naam in de data: wat daar in zit, is niet te zien` : null,
      ].filter(Boolean);
      const naamZin = algemeen.length === 0 && gericht.length === 0
        ? " Geen van de lijsten heeft een naam in de data: of ze op intentie of tijd zijn opgezet, is niet te zien. Kijk het na in Google Ads (Doelgroepbeheer)."
        : ` Naar de namen: ${naamDelen.join("; ")}.`;
      const comments = `${lijsten.lijsten.length} doelgroeplijst(en) met kosten in ${lijsten.bereik} op ${lijsten.campagnes} remarketingcampagne(s): ${top}${lijsten.lijsten.length > 4 ? `, +${lijsten.lijsten.length - 4} meer` : ""}. Samen ${bedrag(ctx, lijsten.kosten)} en ${eenDecimaal(lijsten.conversies)} conversies.${dekkingZin}${naamZin}${na}`;
      // Alleen op wat de namen BEWIJZEN: een onbekende lijst telt niet als algemeen (review 17 december 2026, punt 1).
      const opAlgemeen = algemeen.length > 0 && algemeenAandeel > ALGEMENE_LIJST_MAX_AANDEEL;
      const allesGestopt = remarketing.length > 0 && remarketing.every((c) => gestoptNamen(ctx).has(c.campaign_name));
      const adviesAlgemeen = `${allesGestopt ? " Die campagne(s) staan niet meer aan; neem het mee in de remarketing die nu draait of komt: verdeel" : " Verdeel"} het budget op intentie en tijd: bijvoorbeeld productbekijkers en winkelwagenverlaters van de laatste 30 dagen apart, met een eigen bod en boodschap, en alle bezoekers hoogstens als vangnet.`;
      // Onder de dekkingsdrempel geen oordeel (jury 17 december 2026: een conclusie op 38%; review 17 december 2026, punt 2):
      // de rest van de kosten zit op doelgroepen die de tabel niet toont. Wat de namen laten zien, staat wel in de tekst.
      if (dekking == null || dekking < DOELGROEP_MIN_DEKKING) {
        // Onder de dekking geen oordeel op de kosten per lijst, wel op het AANBOD (jury 18 december 2026: tientallen lijsten in het
        // account, waaronder winkelwagen-, productbekijker- en klantlijsten, en #35 stond op "Niet beoordeeld").
        const dekkingNiet = `${dekking == null ? "De kosten van de campagnes zelf zijn niet bekend" : `Onder ${Math.round(DOELGROEP_MIN_DEKKING * 100)}% dekking`}: geen oordeel op de kosten per lijst.`;
        if (!aanbod) return { score: "Niet beoordeeld", comments: `${comments} ${dekkingNiet.replace("geen oordeel op de kosten per lijst", "geen oordeel over de segmentatie")}`, confidence: "low" };
        // Onder de dekking ook geen aandeel van de lijstkosten in het advies (review 18 december 2026: "geen oordeel op de kosten
        // per lijst", en daarna toch "kregen 1% van de lijstkosten").
        if (aanbod.gericht.length === 0 && aanbod.klanten.length === 0) return { score: "Onvoldoende", comments: `${comments} ${dekkingNiet}${aanbod.tekst} Er is geen bruikbare lijst op intentie, tijd of klant: maak die aan (productbekijkers, winkelwagenverlaters, kopers) en zet ze apart in.`, confidence: "medium" };
        return { score: "Voldoende", comments: `${comments} ${dekkingNiet}${aanbod.tekst} De lijsten op intentie en klant staan klaar: kijk in de campagne na of ze apart worden ingezet, met een eigen bod en boodschap, en alle bezoekers hoogstens als vangnet.`, confidence: "low" };
      }
      if (opAlgemeen && lijsten.lijsten.length > 0) return { score: "Onvoldoende", comments: `${comments}${adviesAlgemeen}`, confidence: "medium" };
      if (lijsten.lijsten.length === 1) return { score: "Onvoldoende", comments: `${comments} Eén lijst is geen segmentatie.`, confidence: "medium" };
      if (lijsten.conversies === 0 || p.conversies === 0) return { score: "Voldoende", comments: `${comments} Geen enkele lijst levert conversies op: de segmentatie verdient zich niet terug.`, confidence: "medium" };
      if (lijsten.lijsten.length >= 3) return { score: "Goed", comments, confidence: "medium" };
      return { score: "Voldoende", comments, confidence: "medium" };
    }
    if (remarketing.length === 0) return { score: "Niet beoordeeld", comments: `Geen remarketingcampagne die in ${ctx.venster.kort} al bestond.${na}`, confidence: "low" };
    // Zonder doelgroepdata, maar met het aanbod aan lijsten: daarop (jury 18 december 2026).
    if (aanbod) {
      const basis = `${remarketing.length} remarketingcampagne(s) (${namenLijst(remarketing.map((c) => c.campaign_name), 3)}); welke lijst welk budget kreeg, staat niet in de data.`;
      if (aanbod.gericht.length === 0 && aanbod.klanten.length === 0) return { score: "Onvoldoende", comments: `${basis}${aanbod.tekst} Er is geen bruikbare lijst op intentie, tijd of klant: maak die aan (productbekijkers, winkelwagenverlaters, kopers).${na}`, confidence: "medium" };
      return { score: "Voldoende", comments: `${basis}${aanbod.tekst} Kijk na of die lijsten apart worden ingezet, met een eigen bod en boodschap.${na}`, confidence: "low" };
    }
    // Zonder doelgroepdata: het aantal campagnes als (zwak) teken van segmentatie.
    if (remarketing.length >= 3) return { score: "Goed", comments: `${remarketing.length} remarketing campagnes: ${remarketing.map((c) => c.campaign_name).slice(0, 4).join(", ")}. Goede segmentatie.${na}`, confidence: "medium" };
    if (remarketing.length === 2) return { score: "Voldoende", comments: `${remarketing.length} remarketing campagnes. Overweeg verdere segmentatie (bijv. op basis van tijd/intentie).${na}`, confidence: "medium" };
    return { score: "Onvoldoende", comments: `Slechts 1 remarketing campagne (${remarketing[0].campaign_name}). Overweeg segmentatie op basis van activiteit, intentie en tijd.${na}`, confidence: "medium" };
  },

  // #36: Uitsluitingsplaatsingen?
  36: (ctx) => {
    // Er worden geen plaatsingsuitsluitingen gesynchroniseerd: met zulke campagnes is dit handmatig
    // werk, geen "Voldoende" (die telde mee in het sectiegemiddelde zonder meting).
    // Ook wat nu niet meer aan staat maar in het venster kosten maakte (review 17 december 2026, punt 1).
    const { binnen: display, erna } = campagnes36(ctx);
    const na = `${gestoptZin(ctx, display)}${naVensterZin(ctx, erna)}`;
    const weg36 = gestoptNamen(ctx);
    if (display.length === 0) return { score: "Niet van toepassing", comments: `Geen actieve ${typenTekst(DOELGROEP_TYPES)}-campagnes in dit account die in ${ctx.venster.kort} al bestonden.${na}`, confidence: "high" };
    // De uitsluitingen zelf worden niet gesynchroniseerd, de plaatsingen wel (ads_video_placements). Een plaatsing die
    // de laatste drie maanden kosten maakte zonder één conversie, en in de venstermaand nog kosten had, is niet
    // uitgesloten (review 12 december 2026: weer-apps en mailportalen zonder conversie, terwijl hier "niet
    // gesynchroniseerd" stond).
    // ads_video_placements dekt alleen Video en Demand Gen (getVideoPlacementsByMonth); Display en Discovery staan er
    // nooit in, dus daarover zegt de tabel niets (review 16 december 2026: "Goed" voor Display op schone Video-plaatsingen).
    const gedekt = display.filter((c) => PLAATSING_DATA_TYPES.includes(c.campaign_type));
    const nietGedekt = display.filter((c) => !PLAATSING_DATA_TYPES.includes(c.campaign_type));
    const zonderData = nietGedekt.length > 0
      ? ` Over ${nietGedekt.length} campagne(s) (${campagnesMetType(nietGedekt)}) zijn geen plaatsingscijfers: die worden alleen voor Video en Demand Gen gesynchroniseerd. Controleer daar handmatig of slecht presterende plaatsingen zijn uitgesloten.`
      : "";
    const pl = gedekt.length > 0 ? plaatsingVerspilling(ctx, gedekt.map((c) => c.campaign_name)) : null;
    if (pl) {
      // De campagnes MET plaatsingscijfers, niet alle Video/Demand Gen-campagnes (jury 17 december 2026).
      const metData = gedekt.filter((c) => pl.campagnes.has(c.campaign_name));
      const kop = `${getal(pl.plaatsingen)} plaatsingen met kosten in ${pl.bereik} op ${metData.length} Video/Demand Gen-campagne(s) (${campagnesMetType(metData)}).${na}`;
      if (pl.verspild.length === 0) {
        const comments = `${kop} Geen plaatsing met meer dan ${bedrag(ctx, PMAX_PLACEMENT_MIN_COST)} kosten zonder conversie die in ${ctx.venster.kort} nog kosten had. De uitsluitingslijst zelf wordt niet gesynchroniseerd.${zonderData}`;
        return nietGedekt.length > 0 ? { score: "Niet beoordeeld", comments, confidence: "low" } : { score: "Goed", comments, confidence: "medium" };
      }
      // Het bedrag is dat van de venstermaand, zoals bij elk ander punt in de top 5 (review 16 december 2026: drie maanden
      // naast één maand). Plaatsingen op een remarketingcampagne die #34 al als geheel ter discussie stelt (0 conversies
      // in het venster, met de volle kosten in de top 5), tellen niet nog eens mee in het bedrag.
      // Alleen als #34 die kosten zelf in de top 5 zet: met bewijs dat ze niets opleveren (jury 17 december 2026).
      const in34 = in34Campagnes(ctx);
      const venster = pl.verspild.reduce((s2, x) => s2 + x.kostenVenster, 0);
      // Ook niet in het bedrag: wat op een campagne viel die nu niet meer aan staat (daar is niets meer uit te sluiten).
      const eigen = pl.verspild.reduce((s2, x) => s2 + x.kostenVensterPer.filter(([c]) => !in34.has(c) && !weg36.has(c)).reduce((t, [, k]) => t + k, 0), 0);
      const alleenGestopt = pl.verspild.every((x) => x.kostenVensterPer.every(([c, k]) => weg36.has(c) || !(k > 0)));
      // "Als er weer campagnes komen" alleen als er nu niets op plaatsingen draait (jury 17 december 2026, derde ronde: een
      // Demand Gen-campagne die na het venster startte, draaide al op dezelfde inventaris).
      const nuMetPlaatsingen = actief(ctx).filter((c) => PLAATSING_DATA_TYPES.includes(c.campaign_type) && !weg36.has(c.campaign_name));
      const drie = pl.verspild.reduce((s2, x) => s2 + x.kosten, 0);
      const overlap = venster - eigen > 0.005 ? ` Daarvan valt ${bedrag(ctx, venster - eigen)} op remarketing die bij #34 al als geheel zonder conversies staat; dat bedrag telt daar, niet hier.` : "";
      const comments = `${kop} ${pl.verspild.length} plaatsing(en) met meer dan ${bedrag(ctx, PMAX_PLACEMENT_MIN_COST)} kosten en 0 conversies over ${pl.bereik} (samen ${bedrag(ctx, drie)}), die in ${ctx.venster.kort} nog kosten maakten (${bedrag(ctx, venster)}): ${pl.verspild.slice(0, 5).map((x) => `${x.naam} (${bedrag(ctx, x.kosten)})`).join(", ")}${pl.verspild.length > 5 ? `, +${pl.verspild.length - 5} meer` : ""}. Ze draaiden in ${ctx.venster.kort} nog, dus ze waren toen niet uitgesloten: ${alleenGestopt ? (nuMetPlaatsingen.length > 0 ? `de campagne(s) van toen staan inmiddels niet meer aan, maar ${namenLijst(nuMetPlaatsingen.map((c) => c.campaign_name), 3)} draait nu wel op plaatsingen (stand van vandaag): zet ze op een uitsluitingslijst op accountniveau, dan gelden ze ook daar` : "de campagne(s) staan inmiddels niet meer aan; neem ze op in een uitsluitingslijst op accountniveau als er weer campagnes op plaatsingen komen") : "zet ze op de uitsluitingslijst"}.${overlap}${zonderData}`;
      // Onvoldoende als de verspilling in de venstermaand minstens één conversie aan account-CPA kost; een vast bedrag
      // zonder valuta zei niets (review 16 december 2026).
      const acc = vensterAccount(ctx);
      const accCpa = safeDiv(acc.kosten, acc.conversies);
      const score: AuditScore = accCpa != null && venster >= accCpa ? "Onvoldoende" : "Voldoende";
      return { score, comments, confidence: "high", ...(eigen > 0.005 ? { geld: { bedrag: eigen, actie: `${pl.verspild.length} plaatsing(en) zonder conversie uitsluiten (${bedrag(ctx, eigen)} in ${ctx.venster.kort})` } } : {}) };
    }
    if (gedekt.length > 0 && nietGedekt.length === 0) {
      return { score: "Niet beoordeeld", comments: `${gedekt.length} Video/Demand Gen-campagne(s) (${campagnesMetType(gedekt)}), maar geen plaatsingscijfers in de laatste drie maanden. Uitsluitingsplaatsingen worden niet gesynchroniseerd: controleer handmatig of slecht presterende plaatsingen zijn uitgesloten.`, confidence: "low" };
    }
    return { score: "Niet beoordeeld", comments: `${display.length} campagne(s) op plaatsingen (${campagnesMetType(display)}). Uitsluitingsplaatsingen worden niet gesynchroniseerd en er zijn geen plaatsingscijfers${nietGedekt.length > 0 ? " (alleen Video en Demand Gen worden gesynchroniseerd)" : ""}: controleer handmatig of slecht presterende plaatsingen zijn uitgesloten.`, confidence: "low" };
  },

  // #38: Geoptimaliseerd targeting (optimized targeting)?
  38: (ctx) => {
    if (ctx.adGroupTargeting.length === 0) {
      const remarketing = actief(ctx).filter((c) => DOELGROEP_TYPES.includes(c.campaign_type));
      if (remarketing.length === 0) return { score: "Niet van toepassing", comments: `Geen actieve ${typenTekst(DOELGROEP_TYPES)}-campagnes in dit account.`, confidence: "high" };
      return { score: "Niet beoordeeld", comments: `${remarketing.length} campagne(s) met doelgroeptargeting (${campagnesMetType(remarketing)}), maar geen targetinginstellingen opgehaald. Controleer handmatig of geoptimaliseerd targeting aanstaat.`, confidence: "low" };
    }
    const optimizedOn = ctx.adGroupTargeting.filter((t) => t.optimizedTargetingEnabled);
    const optimizedOff = ctx.adGroupTargeting.filter((t) => !t.optimizedTargetingEnabled);
    if (optimizedOn.length === 0) return { score: "Goed", comments: `Geoptimaliseerd targeting uit bij alle ${ctx.adGroupTargeting.length} ad group(s). Goed voor remarketing.`, confidence: "high" };
    if (optimizedOff.length > 0) return { score: "Voldoende", comments: `${optimizedOn.length} van ${ctx.adGroupTargeting.length} ad groups met geoptimaliseerd targeting aan. Controleer of dit gewenst is.`, confidence: "medium" };
    return { score: "Onvoldoende", comments: `Geoptimaliseerd targeting staat aan bij alle ${ctx.adGroupTargeting.length} ad groups. Bij remarketing kan dit leiden tot irrelevant bereik.`, confidence: "medium" };
  },

  // #39: Frequentiebeheer?
  39: (ctx) => {
    if (ctx.frequencyCaps.length === 0) {
      const display = actief(ctx).filter((c) => DOELGROEP_TYPES.includes(c.campaign_type));
      if (display.length === 0) return { score: "Niet van toepassing", comments: `Geen actieve ${typenTekst(DOELGROEP_TYPES)}-campagnes in dit account.`, confidence: "high" };
      return { score: "Niet beoordeeld", comments: `${display.length} campagne(s) op plaatsingen (${campagnesMetType(display)}), maar geen frequentie-instellingen opgehaald. Controleer handmatig.`, confidence: "low" };
    }
    const withCap = ctx.frequencyCaps.filter((f) => f.hasFrequencyCap);
    const withoutCap = ctx.frequencyCaps.filter((f) => !f.hasFrequencyCap);
    if (withCap.length === ctx.frequencyCaps.length) return { score: "Goed", comments: `Frequentielimiet ingesteld bij alle ${ctx.frequencyCaps.length} campagne(s): ${withCap.map((f) => `${f.campaignName} (${f.capCount}/${f.capTimeUnit})`).slice(0, 3).join(", ")}.`, confidence: "high" };
    if (withoutCap.length === ctx.frequencyCaps.length) return { score: "Voldoende", comments: `Geen frequentielimiet ingesteld. Google Ads optimaliseert automatisch. Overweeg handmatige limiet bij hoge frequency.`, confidence: "medium" };
    return { score: "Voldoende", comments: `${withCap.length} van ${ctx.frequencyCaps.length} campagnes met frequentielimiet.`, confidence: "medium" };
  },

  // #41: AAR's (Auto Applied Recommendations)?
  // Besluit eigenaar 11 december 2026 (lib/analysis/auto-apply.ts): alleen geoptimaliseerde advertentierotatie en het
  // verwijderen van conflicterende uitsluitingszoekwoorden mogen aan. Gemeten uit de sync (recommendation_subscription,
  // migratie 141); zonder stand "Niet beoordeeld", nooit "Goed" (niet gemeten trok Settings anders mee omhoog).
  41: (ctx) => autoApplyOordeel(ctx.autoApply ?? null),

  // #42: Plaatsingen/contentvormen uitgesloten?
  42: (ctx) => {
    const display = actief(ctx).filter((c) => PLAATSING_TYPES.includes(c.campaign_type));
    if (display.length === 0) return { score: "Niet van toepassing", comments: `Geen actieve campagnes die plaatsingen gebruiken (${typenTekst(PLAATSING_TYPES)}).`, confidence: "high" };
    const handmatig = `${display.length} campagne(s) met plaatsingen (${campagnesMetType(display)}). Contentuitsluitingen worden niet gesynchroniseerd: controleer handmatig in Accountinstellingen > Contentgeschiktheid of gevoelige en irrelevante categorieën zijn uitgesloten.`;
    // De plaatsingen zelf (Video en Demand Gen) op rommelpatronen (verbeterplan punt 10, jury 17 december 2026: apps,
    // mailportalen, weer-apps, spelletjes en wegwerpdomeinen stonden in de data, en #42 was vast "Niet beoordeeld").
    const r = rommelPlaatsingen(ctx);
    if (!r) return { score: "Niet beoordeeld", comments: handmatig, confidence: "low" };
    // Eén periode en één campagneset per bewering (jury 17 december 2026, derde ronde): de plaatsingen komen van de
    // campagnes die er in het venster kosten op maakten; de campagnes die NU plaatsingen gebruiken, staan er apart bij.
    const bron = [...r.campagnes].filter(([, k]) => k > 0).sort((a, b) => b[1] - a[1]).map(([n]) => n);
    const nuAan = new Set(display.map((c) => c.campaign_name));
    const bronSet = new Set(bron);
    const alleenNu = display.filter((c) => !bronSet.has(c.campaign_name));
    const bronZin = `Plaatsingen met kosten in ${r.bereik} op ${namenLijst(bron.map((n) => nuAan.has(n) ? n : `${n} (staat nu niet meer aan)`), 3)}.`;
    const nuZin = alleenNu.length > 0 ? ` Nu actief met plaatsingen (stand van vandaag, nog niet in dat venster): ${campagnesMetType(alleenNu)}; zet een uitsluitingslijst op accountniveau, dan geldt die ook daar.` : "";
    const kop42 = `${bronZin}${nuZin} Contentuitsluitingen worden niet gesynchroniseerd: controleer handmatig in Accountinstellingen > Contentgeschiktheid of gevoelige en irrelevante categorieën zijn uitgesloten.`;
    if (r.rommel.length === 0) return { score: "Voldoende", comments: `${kop42} In de ${getal(r.plaatsingen)} domeinen en apps met kosten in ${r.bereik} op Video/Demand Gen staat geen plaatsing met een bekend rommelpatroon (app, mailportaal, weer, spel, wegwerpdomein, doorstuurpagina).`, confidence: "medium" };
    const kosten = r.rommel.reduce((s2, x) => s2 + x.kosten, 0);
    const conv = r.rommel.reduce((s2, x) => s2 + x.conversies, 0);
    const soorten = [...new Set(r.rommel.map((x) => x.soort))];
    const acc = vensterAccount(ctx);
    const accCpa = safeDiv(acc.kosten, acc.conversies);
    const score: AuditScore = conv === 0 && accCpa != null && kosten >= accCpa ? "Onvoldoende" : "Voldoende";
    // Het bedrag voor de top 5 (jury 18 december 2026: de rommelplaatsingen stonden er niet als geld). Dezelfde regels als #36
    // (review 18 december 2026: het bedrag was de som over drie maanden, van een campagne die niet meer aan stond, en een
    // plaatsing kon in #36 en #42 tegelijk in de top 5 staan): de kosten in de VENSTERMAAND van de rommelplaatsingen zonder
    // conversie over de drie maanden, alleen op campagnes die nu nog aan staan, niet op remarketing die #34 als geheel in de
    // top 5 zet, en niet op plaatsingen die #36 al met een bedrag noemt.
    const nul = new Set(r.rommel.filter((x) => x.conversies === 0).map((x) => x.naam));
    const weg42 = gestoptNamen(ctx);
    const in34 = in34Campagnes(ctx);
    const in36 = verspild36Namen(ctx);
    const vensterNul = r.vensterRijen.filter((x) => nul.has(x.domein));
    const nulKosten = vensterNul.filter((x) => !weg42.has(x.campagne) && !in34.has(x.campagne) && !in36.has(x.naam36)).reduce((t, x) => t + x.kosten, 0);
    const nietInBedrag = vensterNul.reduce((t, x) => t + x.kosten, 0) - nulKosten;
    const bedragZin = nulKosten > 0.005
      ? ` In de top 5: ${bedrag(ctx, nulKosten)} in ${ctx.venster.kort} op rommelplaatsingen zonder conversie, op campagnes die nu nog aan staan.${nietInBedrag > 0.005 ? ` ${bedrag(ctx, nietInBedrag)} daarvan telt niet mee (een campagne die niet meer aan staat, remarketing die #34 al als geheel telt, of een plaatsing die #36 al noemt).` : ""}`
      : vensterNul.length > 0 ? ` Geen bedrag in de top 5: de rommelplaatsingen zonder conversie in ${ctx.venster.kort} vielen op campagnes die niet meer aan staan, op remarketing die #34 al als geheel telt, of #36 noemt ze al.` : "";
    const geld42 = nulKosten > 0.005 ? { geld: { bedrag: nulKosten, actie: `Rommelplaatsingen uitsluiten op accountniveau (${bedrag(ctx, nulKosten)} kosten zonder conversie in ${ctx.venster.kort}, ${soorten.join(", ")})` } } : {};
    return { ...geld42, score, comments: `${bronZin}${nuZin} ${getal(r.rommel.length)} van de ${getal(r.plaatsingen)} domeinen en apps met kosten in ${r.bereik} lijken op rommel (${soorten.join(", ")}): samen ${bedrag(ctx, kosten)} en ${eenDecimaal(conv)} conversies, waaronder ${r.rommel.slice(0, 5).map((x) => `${x.naam} (${bedrag(ctx, x.kosten)})`).join(", ")}. Zet deze patronen op een uitsluitingslijst op accountniveau (apps via de categorie mobiele apps, de domeinen los) en kijk in Accountinstellingen > Contentgeschiktheid welke categorieën uit staan; die instelling zelf wordt niet gesynchroniseerd.${bedragZin}`, confidence: "medium" };
  },

  // #43: Locatie targeting correct? Met de regio's zonder conversie erbij (jury 17 december 2026).
  43: (ctx) => {
    const basis = locatieBasis(ctx);
    const r = regioBevinding(ctx);
    if (!r) return basis;
    const score: AuditScore = basis.score === "Goed" && r.aandeel >= REGIO_VERSPILD_MAX_AANDEEL ? "Voldoende" : basis.score;
    return { ...basis, score, comments: `${basis.comments} ${r.tekst}` };
  },

  // #11: Bieding / Budget — biedstrategieën logisch? Met de cijfers per apparaat erbij (jury 17 december 2026).
  11: (ctx) => {
    const basis = biedstrategieBasis(ctx);
    const a = apparaatZin(ctx);
    return a ? { ...basis, comments: `${basis.comments} ${a}` } : basis;
  },

  // #44: Accounts gekoppeld (GA4, GMC, etc)? Uit de data (11 december 2026): GA4 uit de conversieacties van het
  // type GOOGLE_ANALYTICS_4_*, Merchant Center uit shopping_merchant_id op de campagnes, Bedrijfsprofiel uit de
  // lokale acties die Google zelf host. Wat de data niet laat zien, blijft handmatig.
  44: (ctx) => koppelingenOordeel(ctx),

  // ── PMAX Intelligence checks ──

  // #46: PMAX network mix gezond?
  46: (ctx) => {
    if (ctx.pmaxNetworkBreakdown.length === 0) {
      const pmax = ctx.campaigns.filter((c) => c.campaign_type === "PERFORMANCE_MAX");
      if (pmax.length === 0) return { score: "Niet van toepassing", comments: "Geen ingeschakelde PMax-campagnes in dit account (stand bij de laatste sync).", confidence: "high" };
      return { score: "Niet beoordeeld", comments: "Geen PMAX network breakdown data beschikbaar.", confidence: "low" };
    }
    const totalCost = ctx.pmaxNetworkBreakdown.reduce((s, n) => s + n.cost, 0);
    const totalConv = ctx.pmaxNetworkBreakdown.reduce((s, n) => s + n.conversions, 0);
    // Alle bereikinventaris, niet alleen Display en YouTube: sinds API v23 komen Maps, Discover
    // en Gmail er als eigen kanalen bij, en die vielen hier buiten de telling.
    const browse = ctx.pmaxNetworkBreakdown.filter((n) => isBrowseNetwork(n.network_type));
    const displayCost = browse.reduce((s, n) => s + n.cost, 0);
    const displayConv = browse.reduce((s, n) => s + n.conversions, 0);
    const displayCostPct = totalCost > 0 ? Math.round((displayCost / totalCost) * 100) : 0;
    const displayConvPct = totalConv > 0 ? Math.round((displayConv / totalConv) * 100) : 0;
    const searchCost = ctx.pmaxNetworkBreakdown.filter((n) => n.network_type === "SEARCH").reduce((s, n) => s + n.cost, 0);
    const searchPct = totalCost > 0 ? Math.round((searchCost / totalCost) * 100) : 0;

    // Alleen de venstermaand (review 12 december 2026), en de verdeling van de conversies wordt getoetst, niet beweerd:
    // hier stond altijd "Conversies zijn proportioneel verdeeld".
    const searchConv = ctx.pmaxNetworkBreakdown.filter((n) => n.network_type === "SEARCH").reduce((s, n) => s + n.conversions, 0);
    const searchConvPct = totalConv > 0 ? Math.round((searchConv / totalConv) * 100) : 0;
    const verdeling = totalConv > 0
      ? `Search ${searchPct}% van de kosten en ${searchConvPct}% van de conversies, Display/Video ${displayCostPct}% van de kosten en ${displayConvPct}% van de conversies (${ctx.venster.kort}).`
      : `Search ${searchPct}% en Display/Video ${displayCostPct}% van de kosten in ${ctx.venster.kort}; geen conversies, dus de verdeling ervan is niet te toetsen.`;
    if (displayCostPct > 40 && displayConvPct < 15) return { score: "Onvoldoende", comments: `${verdeling} Display/Video neemt een groot deel van de PMax-kosten en levert weinig conversies: de groei komt van bereikinventaris.`, confidence: "high" };
    if (searchPct < 20) return { score: "Voldoende", comments: `${verdeling} De campagne leunt zwaar op Display/Video/Shopping.`, confidence: "medium" };
    if (totalConv <= 0) return { score: "Niet beoordeeld", comments: verdeling, confidence: "low" };
    // Bereikinventaris die minder dan de helft van zijn kostenaandeel aan conversies oplevert, is geen gezonde mix.
    if (displayCostPct >= 10 && displayConvPct < displayCostPct / 2) return { score: "Voldoende", comments: `${verdeling} Display/Video levert minder dan de helft van zijn kostenaandeel aan conversies.`, confidence: "medium" };
    return { score: "Goed", comments: `${verdeling} De conversies volgen de kosten.`, confidence: "high" };
  },

  // #47: Asset groups zonder conversies?
  47: (ctx) => {
    // Dezelfde set als #25 en #48: alleen de groepen van de actieve PMax-campagnes, per id (jury 17 december 2026: #47
    // telde vier groepen, waarvan één in een gestopte campagne, en #25 er tien). Ook "niet van toepassing" op dezelfde
    // actieve campagnes (review 17 december 2026: met alleen gestopte PMax gaf #47 "Niet beoordeeld" naast "Niet van
    // toepassing" bij #25 en #48).
    const stand = pmaxAssetStand(ctx);
    if (stand.actievePmax.length === 0) return { score: "Niet van toepassing", comments: "Geen ingeschakelde PMax-campagnes in dit account (stand bij de laatste sync).", confidence: "high" };
    if (stand.groepen.length === 0) return { score: "Niet beoordeeld", comments: ctx.assetGroups.length === 0 ? "Geen asset group data beschikbaar." : `Geen cijfers van de assetgroepen van de actieve PMax-campagnes in ${ctx.venster.kort}.`, confidence: "low" };
    const nietMee = stand.groepenBuiten > 0 ? ` ${stand.groepenBuiten} assetgroep(en) in campagnes of groepen die niet meer aan staan, niet meegeteld.` : "";
    const zeroConv = stand.groepen.filter((ag) => ag.conversions === 0 && ag.cost > 10);
    const wasteCost = zeroConv.reduce((s, ag) => s + ag.cost, 0);
    if (zeroConv.length === 0) return { score: "Goed", comments: `Alle ${stand.groepen.length} assetgroep(en) van de actieve PMax-campagnes leveren conversies.${nietMee}`, confidence: "high" };
    const geld = { bedrag: wasteCost, actie: `${zeroConv.length} PMax-assetgroep(en) zonder conversies herzien (${bedrag(ctx, wasteCost)})` };
    if (zeroConv.length > 2 || wasteCost > 100) return { score: "Onvoldoende", comments: `${zeroConv.length} asset group(s) zonder conversies (${bedrag(ctx, wasteCost)} waste): ${zeroConv.map((a) => a.asset_group_name).slice(0, 3).join(", ")}.${nietMee}`, confidence: "high", geld };
    return { score: "Voldoende", comments: `${zeroConv.length} asset group(s) met spend maar 0 conversies. Kleine waste (${bedrag(ctx, wasteCost)}).${nietMee}`, confidence: "medium", geld };
  },

  // #48: Asset kwaliteit?
  48: (ctx) => {
    const stand = pmaxAssetStand(ctx);
    const vooraf = assetVooraf(ctx, stand);
    if (vooraf) return vooraf;

    // ONTDUBBELD, en dat verandert de uitkomst. Hiervoor werd elke rij geteld, en die tabel heeft
    // één rij per asset per maand: bij zes maanden sync telde dezelfde kop zes keer. Erger nog,
    // een asset die in maart LOW was en in juli BEST kwam in ALLEBEI de bakken terecht, waarna de
    // drempel `low > best * 2` op verzonnen verhoudingen liep.
    const d = analyseerAssetdekking(stand.assets, undefined, { nietGelezenAlsAfwezig: ["LOGO"] });
    const totaal = d.groepen.reduce((s, g) => s + g.perType.reduce((t, p) => t + p.aantal, 0), 0);
    const zwak = d.zwakTotaal;
    const onbeoordeeld = d.groepen.reduce((s, g) => s + g.perType.reduce((t, p) => t + p.onbeoordeeld, 0), 0);
    const beoordeeld = totaal - onbeoordeeld;
    const types = TYPES.filter((t) => d.groepen.some((g) => (g.perType.find((p) => p.type === t.type)?.aantal ?? 0) > 0));
    const comments = `${totaal} unieke assets over ${d.groepen.length} groep(en) in de ${stand.actievePmax.length} actieve PMax-campagne(s): ${zwak} met het label laag, ${onbeoordeeld} nog niet beoordeeld. Types aanwezig: ${types.map((t) => t.label).join(", ")}.${stand.groepenBuiten > 0 ? ` ${stand.groepenBuiten} assetgroep(en) in campagnes of groepen die niet meer aan staan, niet meegeteld.` : ""}`;

    // Het oordeel loopt over de BEOORDEELDE assets. Een verse groep waarin Google nog niets heeft
    // gewogen is niet slecht, en die als "goed" tellen zou net zo misleidend zijn.
    // Geen label is hier geen "nog niet beoordeeld door Google" (jury 17 december 2026, derde ronde): de API heeft het veld
    // asset_group_asset.performance_label niet meer, en de sync zet daarom UNSPECIFIED (lib/api/google-ads.ts).
    if (beoordeeld === 0) {
      const alleLeeg = stand.assets.every((a) => ["UNSPECIFIED", "UNKNOWN", ""].includes(String(a.performance_label ?? "").toUpperCase()));
      // Zonder label, maar met kosten en conversies per asset (jury 19 december 2026: "Niet beoordeeld" terwijl honderden
      // assetrijen met kosten in de database stonden): het oordeel op de cijfers.
      const opCijfers = alleLeeg ? assetCijferOordeel(ctx, stand, d.groepen.length, types.map((t) => t.label)) : null;
      if (opCijfers) return opCijfers;
      return { score: "Niet beoordeeld", comments: alleLeeg
        ? `${totaal} unieke assets over ${d.groepen.length} groep(en) in de ${stand.actievePmax.length} actieve PMax-campagne(s). Types aanwezig: ${types.map((t) => t.label).join(", ")}.${stand.groepenBuiten > 0 ? ` ${stand.groepenBuiten} assetgroep(en) in campagnes of groepen die niet meer aan staan, niet meegeteld.` : ""} Het prestatielabel per asset levert de Google Ads API niet meer (het veld bestaat niet in de huidige versie); de sync slaat daarom geen label op. Of er zwakke assets tussen zitten, is niet te zien: kijk de assetrapportage per assetgroep na in Google Ads.`
        : `${comments} Google heeft nog geen enkel oordeel gegeven.`, confidence: "low" };
    }
    if (zwak >= 3 && zwak > beoordeeld / 3) return { score: "Onvoldoende", comments, confidence: "high" };
    if (zwak > 0) return { score: "Voldoende", comments, confidence: "high" };
    return { score: "Goed", comments, confidence: "high" };
  },

  // #49: Placement waste?
  49: (ctx) => {
    const pmax = ctx.campaigns.filter((c) => c.campaign_type === "PERFORMANCE_MAX");
    if (pmax.length === 0) return { score: "Niet van toepassing", comments: "Geen ingeschakelde PMax-campagnes in dit account (stand bij de laatste sync).", confidence: "high" };
    if (ctx.pmaxPlacements.length === 0) return { score: "Niet beoordeeld", comments: "Geen placement data beschikbaar.", confidence: "low" };
    const waste = ctx.pmaxPlacements.filter((p) => p.cost > PMAX_PLACEMENT_MIN_COST && p.conversions === 0);
    const wasteCost = waste.reduce((s, p) => s + p.cost, 0);
    if (waste.length === 0) return { score: "Goed", comments: `${ctx.pmaxPlacements.length} plaatsingen geanalyseerd, geen significant waste gevonden.`, confidence: "high" };
    const geld = { bedrag: wasteCost, actie: `${waste.length} PMax-plaatsing(en) zonder conversies uitsluiten (${bedrag(ctx, wasteCost)})` };
    if (wasteCost > 100) return { score: "Onvoldoende", comments: `${bedrag(ctx, wasteCost)} verspild op ${waste.length} plaatsing(en) zonder conversies. Top: ${waste.slice(0, 3).map((p) => p.placement).join(", ")}.`, confidence: "high", geld };
    return { score: "Voldoende", comments: `${waste.length} plaatsing(en) met spend maar 0 conversies (${bedrag(ctx, wasteCost)}). Beperkte waste.`, confidence: "medium", geld };
  },

  // #50: Meetcontrole (meetcontrole.ts): waarde per conversie, ROAS, CPA-trend over 12 maanden.
  50: (ctx) => {
    const m = meetcontroleVan(ctx);
    // Het bedrag (review 11 december, I3): de AANKOOPwaarde die een actie die stopte bij zijn tempo in de lege maanden
    // had moeten registreren, begrensd op de kosten over twaalf maanden. Een micro- of leadactie en een actie die
    // alleen begint, krijgen geen bedrag (C$1,8 mln "waarde" van Begin Checkout bij C$8.018 kosten was geen bedrag).
    // Anders het tekort als de waarde de kosten niet dekt.
    const kandidaten = m.meetbreuken
      .filter((b) => b.stopt && b.soort === "aankoop" && b.gemisteWaarde > 0)
      .map((b) => ({ b, bedrag: Math.min(b.gemisteWaarde, m.cijfers.kosten12) }))
      .sort((a, b) => b.bedrag - a.bedrag);
    const breuk = m.score === "Onvoldoende" ? kandidaten[0] : undefined;
    // Geen tekort als de waarde maar een deel van het venster gemeten is (review 12 december 2026): dan is er geen tekort
    // over twaalf maanden te bewijzen.
    const tekort = m.cijfers.roas12 != null && m.cijfers.roas12 < 1 && isEcommerce(ctx) && !m.cijfers.waardeDeels ? m.cijfers.kosten12 - m.cijfers.waarde12 : 0;
    const geld = breuk
      ? { bedrag: breuk.bedrag, actie: `Meting herstellen: ${breuk.b.tekst} (${bedrag(ctx, breuk.bedrag)} aankoopwaarde die de meting mist)` }
      : tekort > 0
        ? { bedrag: tekort, actie: `Rendement: de geregistreerde waarde dekt de kosten niet (tekort ${bedrag(ctx, tekort)} over 12 maanden)` }
        : undefined;
    return { score: m.score, comments: m.comments, confidence: m.confidence, ...(geld ? { geld } : {}) };
  },

  // #51: Accountgezondheid uit campaign.primary_status_reasons (migratie 135).
  51: (ctx) => gezondheidOordeel(ctx),
};

/** #14 zonder de kansen: de segmentatie op de zoekwoorden (met verkeer) en de zoekwoorden zonder verkeer. */
function segmentatieOordeel(ctx: AccountContext, s: NonNullable<ReturnType<typeof zoekwoordStructuur>>): Oordeel {
  const avgPerGroup = Math.round(s.totaal / s.groepen);
  const comments = `${getal(s.totaal)} ${s.wat}${s.ondergrens} over ${getal(s.groepen)} advertentiegroepen (gem. ${avgPerGroup} per groep).${s.metVerkeer}${s.uitgesloten}`;
  const v = s.verkeer;
  if (!v) {
    // Zonder inventaris: de telling IS die met verkeer.
    if (avgPerGroup > 30) return { score: "Onvoldoende", comments: comments + " Advertentiegroepen met veel zoekwoorden met verkeer: splits ze op thema.", confidence: "medium" };
    if (avgPerGroup > 15) return { score: "Voldoende", comments, confidence: "medium" };
    return { score: "Goed", comments: comments + " Goede segmentatie.", confidence: "medium" };
  }
  const gemVerkeer = v.groepen > 0 ? Math.round(v.zoekwoorden / v.groepen) : 0;
  const zonder = Math.max(0, s.totaal - v.zoekwoorden);
  const aandeelZonder = s.totaal > 0 ? zonder / s.totaal : 0;
  const delen = [comments, `Op de zoekwoorden met verkeer: gem. ${gemVerkeer} per advertentiegroep met verkeer (${getal(v.groepen)} groepen).`];
  const scores: AuditScore[] = [];
  if (gemVerkeer > 30) { delen.push("De groepen met verkeer zijn te breed: splits ze op thema."); scores.push("Onvoldoende"); }
  else if (gemVerkeer > 15) scores.push("Voldoende");
  if (aandeelZonder >= ZOEKWOORD_ZONDER_VERKEER_AANDEEL && avgPerGroup > 15) {
    delen.push(`${getal(zonder)} van de ${getal(s.totaal)} actieve zoekwoorden (${Math.round(aandeelZonder * 100)}%) hadden in ${ctx.venster.kort} geen verkeer: de groepen zijn vol met zoekwoorden die niets doen. Schoon op (pauzeer zoekwoorden zonder vertoningen over een langere periode) en voeg overlappende zoekwoorden en groepen samen; verder opsplitsen maakt het niet beter.`);
    scores.push(aandeelZonder >= 0.75 && avgPerGroup > 30 ? "Onvoldoende" : "Voldoende");
  }
  const score: AuditScore = scores.includes("Onvoldoende") ? "Onvoldoende" : scores.includes("Voldoende") ? "Voldoende" : "Goed";
  if (score === "Goed") delen.push("Goede segmentatie.");
  return { score, comments: delen.join(" "), confidence: "medium" };
}

/**
 * #19: de vijf zoekwoorden met een QS onder 5 en de meeste kosten in het venster, met hun zwakste onderdeel (verbeterplan
 * punt 10: "14 met QS < 5" zei niet welke, en niet waaraan het lag). Leeg zonder zulke zoekwoorden.
 */
function laagsteQsZin(ctx: AccountContext, metQs: AccountContext["keywords"]): string {
  const laag = metQs.filter((k) => Number(k.quality_score) < 5 && (Number(k.cost) || 0) > 0).sort((a, b) => (Number(b.cost) || 0) - (Number(a.cost) || 0)).slice(0, 5);
  if (laag.length === 0) return "";
  const inv = ctx.zoekwoordInventaris ?? [];
  const onderdeel = (k: AccountContext["keywords"][number]) => zwaksteQsComponent(k)
    ?? zwaksteQsComponent(inv.find((i) => i.keyword_text === k.keyword_text && i.campaign_name === k.campaign_name) ?? {});
  return ` Met QS < 5 en de meeste kosten in ${ctx.venster.kort}: ${laag.map((k) => { const o = onderdeel(k); return `'${k.keyword_text}' (QS ${k.quality_score}, ${bedrag(ctx, Number(k.cost) || 0)}${o ? `; ${o}` : ""})`; }).join(", ")}. Werk per zoekwoord aan het zwakste onderdeel (advertentietekst, landingspagina of de match tussen zoekwoord en advertentie).`;
}

/** Vanaf dit deel actieve zoekwoorden zonder verkeer in het venster is dat een eigen bevinding (#14). */
const ZOEKWOORD_ZONDER_VERKEER_AANDEEL = 0.5;

/** #20: onder dit deel van de vertoningen met een bekende sterkte geen oordeel over de sterkte. */
const RSA_STERKTE_MIN_DEKKING = 0.5;
/** #20: vanaf dit deel van de vertoningen op RSA's met sterkte "slecht" (POOR) is het punt Onvoldoende. */
const RSA_SLECHT_MAX_AANDEEL = 0.5;

/** #40: onder dit deel van de kosten is een lopende campagne klein; boven dit aantal lopende campagnes telt versnippering. */
const STRUCTUUR_KLEIN_AANDEEL = 0.02;
const STRUCTUUR_VEEL_CAMPAGNES = 8;

/** #23: onder dit deel van de PMax-zoektermkosten krijgt een campagne geen eigen ROAS in de tekst. */
const MERK_PMAX_MIN_AANDEEL = 0.05;

/** #18: vanaf dit deel van de zoektermkosten op termen die in meer dan één zoekcampagne staan, is het een bevinding. */
const ZOEKTERM_OVERLAP_MIN_AANDEEL = 0.1;

/** Boven dit deel van de actieve zoekwoorden in een exact/phrase-paar is #13 Onvoldoende. */
const DUBBEL_MATCH_MAX_AANDEEL = 0.3;
/** Boven dit deel van de actieve zoekwoorden op "zelden vertoond" is #14 Onvoldoende. */
const ZELDEN_MAX_AANDEEL = 0.3;

/** De inventaris zonder experimenten en beëindigde campagnes (dezelfde set als zoekwoordStructuur). */
function actieveInventaris(ctx: AccountContext): NonNullable<AccountContext["zoekwoordInventaris"]> {
  const nietMee = new Set(ctx.campaigns.filter((c) => isBeeindigd(c.serving_status) || String(c.experiment_type ?? "").toUpperCase() === "EXPERIMENT").map((c) => c.campaign_name));
  return (ctx.zoekwoordInventaris ?? []).filter((k) => !nietMee.has(k.campaign_name));
}

/**
 * De structuur van de zoekwoorden: uit ads_keyword_inventaris (de actieve zoekwoorden van nu, ook zonder verkeer), of,
 * zonder inventaris, uit de zoekwoorden met verkeer in het venster. Zegt welke telling het is. null zonder beide.
 * Zoekwoorden van experimentcampagnes en van beëindigde campagnes tellen niet mee (jury 17 december 2026: de inventaris
 * filterde alleen op campaign_status, en die is ENABLED voor een afgelopen experiment).
 */
function zoekwoordStructuur(ctx: AccountContext): {
  totaal: number; groepen: number; perMatch: Record<"EXACT" | "PHRASE" | "BROAD", number>; wat: string; ondergrens: string; metVerkeer: string; uitgesloten: string;
  /** Met inventaris: de zoekwoorden met verkeer in het venster en hun groepen; null zonder inventaris. */
  verkeer: { zoekwoorden: number; groepen: number } | null;
} | null {
  const nietMee = new Set(ctx.campaigns.filter((c) => isBeeindigd(c.serving_status) || String(c.experiment_type ?? "").toUpperCase() === "EXPERIMENT").map((c) => c.campaign_name));
  const tel = (rijen: ReadonlyArray<{ match_type: string }>) => ({
    EXACT: rijen.filter((k) => String(k.match_type).toUpperCase() === "EXACT").length,
    PHRASE: rijen.filter((k) => String(k.match_type).toUpperCase() === "PHRASE").length,
    BROAD: rijen.filter((k) => String(k.match_type).toUpperCase() === "BROAD").length,
  });
  const kw = ctx.keywords.filter((k) => !nietMee.has(k.campaign_name));
  const alleInv = ctx.zoekwoordInventaris;
  if (alleInv && alleInv.length > 0) {
    const inv = alleInv.filter((k) => !nietMee.has(k.campaign_name));
    const weg = alleInv.length - inv.length;
    if (inv.length > 0) {
      const ondergrens = (ctx.bronnen.zoekwoordInventaris?.detail ?? "").includes("afgekapt") ? " (afgekapt: een ondergrens)" : "";
      const kwV = kw.filter((k) => (Number(k.impressions) || 0) > 0);
      const metVerkeer = kwV.length > 0 ? ` Met verkeer in ${ctx.venster.kort}: ${getal(kwV.length)} zoekwoorden.` : "";
      const verkeersGroepen = new Set(kwV.map((k) => `${k.campaign_name}|${k.ad_group_name}`)).size;
      return {
        totaal: inv.length, groepen: new Set(inv.map((k) => String(k.ad_group_id))).size, perMatch: tel(inv),
        wat: "actieve zoekwoorden (inventaris: zoekwoord, advertentiegroep en campagne actief)", ondergrens, metVerkeer,
        uitgesloten: weg > 0 ? ` ${getal(weg)} zoekwoord(en) van experimenten en beëindigde campagnes tellen niet mee.` : "",
        verkeer: { zoekwoorden: kwV.length, groepen: verkeersGroepen },
      };
    }
  }
  if (kw.length === 0) return null;
  const ondergrens = (ctx.bronnen.zoekwoorden?.detail ?? "").includes("afgekapt") ? " (afgekapt: een ondergrens)" : "";
  return {
    totaal: kw.length, groepen: new Set(kw.map((k) => k.ad_group_name)).size, perMatch: tel(kw),
    wat: `zoekwoorden met verkeer in ${ctx.venster.kort} (de inventaris met alle actieve zoekwoorden is niet gelezen)`, ondergrens, metVerkeer: "", uitgesloten: "", verkeer: null,
  };
}

/**
 * #34: remarketing over de twaalf maanden tot en met het venster, ook beëindigde en verwijderde campagnes (uit
 * ads_campaign_monthly; een verwijderde campagne staat niet meer in de metadata). `breuk`: een eerdere campagne haalde
 * gemiddeld minstens twee keer zoveel conversies per maand (met kosten) als de huidige samen. null zonder historie.
 */
function remarketingInDeTijd(ctx: AccountContext, actieveNamen: readonly string[], alleenOpNaam = false): { tekst: string; breuk: boolean } | null {
  const historie = ctx.campagneHistorie ?? [];
  const isRm = (r: { campaign_name: string; campaign_type: string | null }) =>
    (!alleenOpNaam && DOELGROEP_TYPES.includes(String(r.campaign_type ?? ""))) || /remarketing|retargeting|rmkt/i.test(r.campaign_name);
  const per = new Map<string, { type: string | null; maanden: string[]; kosten: number; conversies: number; waarde: number }>();
  for (const r of historie) {
    if (!isRm(r) || !((Number(r.cost) || 0) > 0)) continue;
    const t = per.get(r.campaign_name) ?? { type: r.campaign_type, maanden: [], kosten: 0, conversies: 0, waarde: 0 };
    t.maanden.push(String(r.month).slice(0, 10));
    t.kosten += Number(r.cost) || 0;
    t.conversies += Number(r.conversions) || 0;
    t.waarde += Number(r.conversions_value) || 0;
    per.set(r.campaign_name, t);
  }
  if (per.size === 0) return null;
  const actief = new Set(actieveNamen);
  const regels = [...per.entries()].map(([naam, t]) => {
    const ms = [...t.maanden].sort();
    return { naam, ...t, gem: t.conversies / ms.length, bereik: maandBereik(ms[0], ms[ms.length - 1]), laatste: ms[ms.length - 1], huidig: actief.has(naam) && ms[ms.length - 1] === ctx.venster.maand };
  }).sort((a, b) => a.laatste.localeCompare(b.laatste));
  const eerder = regels.filter((r) => !r.huidig);
  const nu = regels.filter((r) => r.huidig);
  const gemNu = nu.reduce((s, r) => s + r.gem, 0);
  const beste = [...eerder].sort((a, b) => b.gem - a.gem)[0];
  const breuk = !!beste && nu.length > 0 && beste.gem >= 2 && beste.gem >= gemNu * 2;
  // De waarde erbij bij een webshop (jury 17 december 2026: een remarketingcampagne met 0 waarde telde alleen
  // micro-acties als conversie).
  const webshop = isEcommerce(ctx);
  const tekst = `Over twaalf maanden: ${regels.map((r) => `${r.naam}${r.huidig ? "" : " (gestopt)"}: ${r.bereik}, ${bedrag(ctx, r.kosten)} kosten, ${eenDecimaal(r.conversies)} conversies${webshop ? ` en ${bedrag(ctx, r.waarde)} waarde` : ""} (gem. ${eenDecimaal(r.gem)} per maand)`).join("; ")}.${breuk ? ` Bij de overstap van ${beste.naam} naar ${nu.map((r) => r.naam).join(", ")} viel het resultaat weg (gem. ${eenDecimaal(beste.gem)} tegen ${eenDecimaal(gemNu)} conversies per maand): vergelijk doelgroepen, biedstrategie en creatives van de oude campagne.` : ""}`;
  return { tekst, breuk };
}

/** Onder dit deel van de campagnekosten op doelgroeplijsten geen oordeel over de segmentatie (#35). */
const DOELGROEP_MIN_DEKKING = 0.8;
/** #35: boven dit deel van de lijstkosten op algemene lijsten (alle bezoekers) is er geen segmentatie. */
const ALGEMENE_LIJST_MAX_AANDEEL = 0.8;

/**
 * Een algemene remarketinglijst: alle bezoekers of gebruikers (#35). Een lijst ZONDER naam is geen algemene lijst maar een
 * onbekende (review 17 december 2026, punt 1: een lijst zonder naam telde als "alle bezoekers", en zo kwam een Onvoldoende
 * op een aanname). Puur.
 */
function isAlgemeneLijst(naam: string): boolean {
  return /\ball (website )?(visitors|users)\b|\balle (website)?bezoekers\b|\balle gebruikers\b/i.test(naam.trim());
}

/** #34: één zin als alle winkelwagenlijsten leeg zijn (de uitleg staat in #35). Leeg anders. */
function winkelwagenLeegKort(ctx: AccountContext): string {
  if (!ctx.gebruikersLijsten || ctx.gebruikersLijsten.length === 0) return "";
  const m = lijstMeting(ctx.gebruikersLijsten);
  return m.leegWinkelwagen.length > 0 && m.winkelwagenMetLeden.length === 0 ? " De winkelwagenlijsten staan op 0 leden (zie #35): remarketing op winkelwagenverlaters kan pas als die gebeurtenis aankomt." : "";
}

/**
 * Op wie een remarketingcampagne zich richt (#34): de bruikbare lijsten op intentie met hun grootte; "winkelwagenverlaters"
 * alleen als er een winkelwagenlijst met leden is (jury 19 december 2026: remarketing aangeraden op lijsten die op 0 stonden).
 * Zonder gelezen lijsten de algemene zin.
 */
function remarketingDoel(ctx: AccountContext): string {
  if (!ctx.gebruikersLijsten || ctx.gebruikersLijsten.length === 0) return "productbekijkers en winkelwagenverlaters van de laatste 30 dagen";
  const a = lijstAanbod(ctx.gebruikersLijsten);
  const m = lijstMeting(ctx.gebruikersLijsten);
  const gericht = a.gericht.slice(0, 2).map((l) => `'${l.naam}' (~${getal(l.leden)})`);
  const wagen = m.winkelwagenMetLeden.length > 0 && !a.gericht.slice(0, 2).some((l) => l.naam === m.winkelwagenMetLeden[0].naam) ? [`'${m.winkelwagenMetLeden[0].naam}' (~${getal(m.winkelwagenMetLeden[0].leden)})`] : [];
  if (gericht.length + wagen.length === 0) return "eerdere bezoekers zodra er een lijst op intentie is (er staat er nu geen met genoeg leden)";
  return `de lijsten op intentie die er staan: ${[...gericht, ...wagen].join(", ")}`;
}

/** #35: het aanbod aan doelgroeplijsten (ads_user_lists) als tekst. null zonder gelezen lijsten. */
function aanbodVan(ctx: AccountContext): (LijstAanbod & { tekst: string; kort: string }) | null {
  if (!ctx.gebruikersLijsten || ctx.gebruikersLijsten.length === 0) return null;
  const a = lijstAanbod(ctx.gebruikersLijsten);
  const lijst = (ls: LijstAanbod["gericht"]) => namenLijst(ls.map((l) => `${l.naam} (~${getal(l.leden)})`), 3);
  const delen = [
    a.gericht.length > 0 ? `${getal(a.gericht.length)} op intentie of tijd: ${lijst(a.gericht)}` : "geen op intentie of tijd",
    a.klanten.length > 0 ? `${getal(a.klanten.length)} met klanten of kopers: ${lijst(a.klanten)}` : null,
    a.algemeen.length > 0 ? `${getal(a.algemeen.length)} algemeen: ${lijst(a.algemeen)}` : null,
  ].filter(Boolean);
  // De lege lijsten tegen de lijsten MET leden (jury 19 december 2026): een lege Retail-lijst naast een eigen winkelwagenlijst
  // met leden is geen ontbrekende gebeurtenis.
  const leeg = lijstMetingZin(ctx);
  const klein = a.klein.length > 0
    ? ` Te klein om nu apart in te zetten (onder ${getal(LIJST_MIN_LEDEN)} leden): ${namenLijst(a.klein.map((l) => `'${l.naam}' (~${getal(l.leden)})`), 3)}; verleng de looptijd van die lijsten of voeg ze samen tot ze groot genoeg zijn.`
    : "";
  const lijsten = ` Bruikbare doelgroeplijsten in het account (leden op Display, ~): ${delen.join("; ")}.`;
  // `kort` voor #24 en #34: de lijsten zonder de meetbevindingen, met een verwijzing naar #35 (één keer de lange uitleg).
  return { ...a, tekst: `${lijsten}${leeg}${klein}`, kort: `${lijsten}${leeg ? " Lege of verouderde lijsten: zie #35." : ""}` };
}

/**
 * De meting op de doelgroeplijsten als zin (#24, #34, #35; jury 19 december 2026): lege winkelwagenlijsten zijn alleen een
 * meetbevinding als GEEN winkelwagenlijst leden heeft; een klantenlijst op 0 wordt niet bijgewerkt; 'Similar to'-lijsten zijn
 * uitgefaseerd. Leeg zonder lijsten of zonder bevinding.
 */
function lijstMetingZin(ctx: AccountContext): string {
  if (!ctx.gebruikersLijsten || ctx.gebruikersLijsten.length === 0) return "";
  const m = lijstMeting(ctx.gebruikersLijsten);
  const namen = (l: string[]) => namenLijst(l.map((n) => `'${n}'`), 3);
  const delen: string[] = [];
  if (m.leegWinkelwagen.length > 0 && m.winkelwagenMetLeden.length === 0) {
    delen.push(`Alle lijsten op de winkelwagen staan op 0 leden (${namen(m.leegWinkelwagen)}): de winkelwagen- en afrekengebeurtenissen (add_to_cart, begin_checkout) komen niet aan in Google Ads. Kijk de tag of de koppeling met GA4 na; zolang die lijsten leeg zijn, is remarketing op winkelwagenverlaters niet mogelijk.`);
  } else if (m.leegWinkelwagen.length > 0) {
    delen.push(`${namen(m.leegWinkelwagen)} ${m.leegWinkelwagen.length === 1 ? "staat" : "staan"} op 0 leden, terwijl '${m.winkelwagenMetLeden[0].naam}' (~${getal(m.winkelwagenMetLeden[0].leden)}) wel leden heeft: de gebeurtenis komt aan, alleen ${m.leegWinkelwagen.length === 1 ? "die lijst blijft" : "die lijsten blijven"} leeg. Kijk de regel na of ruim ${m.leegWinkelwagen.length === 1 ? "hem" : "ze"} op.`);
  }
  if (m.leegKopers.length > 0 && m.kopersMetLeden.length === 0) delen.push(`De kopers-lijsten staan op 0 leden (${namen(m.leegKopers)}): aankopen komen daar niet aan; kopers uitsluiten of apart benaderen kan zo niet.`);
  if (m.crmLeeg.length > 0) delen.push(`De klantenlijst ${namen(m.crmLeeg)} staat op 0 leden: hij wordt niet (meer) bijgewerkt. Upload de klantgegevens (Customer Match) of koppel een automatische upload; een gevulde klantenlijst is het sterkste signaal voor PMax en om kopers uit te sluiten.`);
  if (m.similar > 0) delen.push(`${getal(m.similar)} 'Similar to'-lijst(en): Google heeft vergelijkbare doelgroepen in 2023 uitgefaseerd; ruim ze op.`);
  return delen.length > 0 ? ` ${delen.join(" ")}` : "";
}

/** Een lijst waarvan de naam niet in de data staat (doelgroepLijsten noemt hem "lijst zonder naam (type ...)"). Puur. */
function isLijstZonderNaam(naam: string): boolean {
  return /^lijst zonder naam\b/i.test(naam.trim());
}

/** #35: de doelgroeplijsten met kosten op deze campagnes in de laatste drie maanden tot en met het venster. null zonder data. */
function doelgroepLijsten(ctx: AccountContext, campagnes: readonly string[]): { lijsten: Array<{ naam: string; kosten: number; conversies: number }>; kosten: number; conversies: number; bereik: string; campagnes: number; campagneKosten: number } | null {
  const maand = ctx.venster.maand;
  if (!maand) return null;
  const van = maandenTerug(maand, 2);
  const namen = new Set(campagnes);
  const metData = new Set<string>();
  const per = new Map<string, { kosten: number; conversies: number }>();
  for (const r of ctx.doelgroepen ?? []) {
    const m = String(r.month).slice(0, 10);
    if (!namen.has(r.campaign_name) || m < van || m > maand || !((Number(r.cost) || 0) > 0)) continue;
    // Een lijst zonder naam heette naar zijn type ("REMARKETING"), alsof dat een lijstnaam was (jury 17 december 2026).
    const naam = String(r.audience_name ?? "").trim() || `lijst zonder naam (type ${String(r.audience_type ?? "onbekend").toLowerCase()})`;
    metData.add(r.campaign_name);
    const t = per.get(naam) ?? { kosten: 0, conversies: 0 };
    t.kosten += Number(r.cost) || 0;
    t.conversies += Number(r.conversions) || 0;
    per.set(naam, t);
  }
  if (per.size === 0) return null;
  const lijsten = [...per.entries()].map(([naam, t]) => ({ naam, ...t })).sort((a, b) => b.kosten - a.kosten);
  // De kosten van de campagnes met doelgroepdata in dezelfde maanden (ads_campaign_monthly over twaalf maanden).
  const campagneKosten = (ctx.campagneHistorie ?? [])
    .filter((r) => metData.has(r.campaign_name) && String(r.month).slice(0, 10) >= van && String(r.month).slice(0, 10) <= maand)
    .reduce((s, r) => s + (Number(r.cost) || 0), 0);
  return { lijsten, kosten: lijsten.reduce((s, l) => s + l.kosten, 0), conversies: lijsten.reduce((s, l) => s + l.conversies, 0), bereik: maandBereik(van, maand), campagnes: metData.size, campagneKosten };
}

/** De campagnetypes waarvoor ads_video_placements gevuld wordt (getVideoPlacementsByMonth: VIDEO en DEMAND_GEN). */
const PLAATSING_DATA_TYPES: readonly string[] = ["VIDEO", "DEMAND_GEN"];

/**
 * #36: plaatsingen op deze campagnes in de laatste drie maanden tot en met het venster. Verspild: meer dan
 * PMAX_PLACEMENT_MIN_COST kosten en 0 conversies over die drie maanden, EN kosten in de venstermaand (een plaatsing die
 * eerder stopte, kan intussen zijn uitgesloten). Met de kosten van de venstermaand per campagne. null zonder data.
 */
function plaatsingVerspilling(ctx: AccountContext, campagnes: readonly string[]): {
  plaatsingen: number; bereik: string;
  /** De campagnes met plaatsingscijfers in de periode. */
  campagnes: Set<string>;
  verspild: Array<{ naam: string; kosten: number; kostenVenster: number; kostenVensterPer: Array<[string, number]> }>;
} | null {
  const maand = ctx.venster.maand;
  if (!maand) return null;
  const van = maandenTerug(maand, 2);
  const namen = new Set(campagnes);
  const per = new Map<string, { kosten: number; conversies: number; venster: Map<string, number> }>();
  const metData = new Set<string>();
  for (const r of ctx.videoPlaatsingen ?? []) {
    const m = String(r.month).slice(0, 10);
    const naam = String(r.display_name || r.placement || "").trim();
    const k = Number(r.cost) || 0;
    if (!naam || !namen.has(r.campaign_name) || m < van || m > maand || !(k > 0)) continue;
    metData.add(r.campaign_name);
    const t = per.get(naam) ?? { kosten: 0, conversies: 0, venster: new Map<string, number>() };
    t.kosten += k;
    t.conversies += Number(r.conversions) || 0;
    if (m === maand) t.venster.set(r.campaign_name, (t.venster.get(r.campaign_name) ?? 0) + k);
    per.set(naam, t);
  }
  if (per.size === 0) return null;
  const verspild = [...per.entries()]
    .filter(([, t]) => t.conversies === 0 && t.kosten > PMAX_PLACEMENT_MIN_COST && t.venster.size > 0)
    .map(([naam, t]) => ({ naam, kosten: t.kosten, kostenVenster: [...t.venster.values()].reduce((s, x) => s + x, 0), kostenVensterPer: [...t.venster.entries()] }))
    .sort((a, b) => b.kosten - a.kosten);
  return { plaatsingen: per.size, campagnes: metData, verspild, bereik: maandBereik(van, maand) };
}

/** #36: de campagnes op doelgroepen/plaatsingen die in het venster bestonden (ook die nu niet meer aan staan), en die erna kwamen. */
function campagnes36(ctx: AccountContext): { binnen: AccountContext["campaigns"]; erna: AccountContext["campaigns"] } {
  return splitsOpVenster(ctx, [...actief(ctx), ...gestoptInVenster(ctx)].filter((c) => DOELGROEP_TYPES.includes(c.campaign_type)));
}

/**
 * De remarketingcampagnes die #34 als geheel zonder conversies in de top 5 zet (met bewijs, ook over drie maanden). Hun
 * plaatsingen tellen bij #36 en #42 niet nog eens in een bedrag.
 */
function in34Campagnes(ctx: AccountContext): Set<string> {
  const remarketing = splitsOpVenster(ctx, remarketingCampagnes(ctx, true)).binnen;
  const r34 = remarketingPrestatie(ctx, remarketing);
  // Ook met het bewijs over drie maanden (jury 17 december 2026, derde ronde), zoals #34 het nu geeft.
  const bewijs34 = r34.metCijfers > 0 && r34.kosten > 0 && ((r34.conversies === 0 && remarketingZonderConversieBewijs(ctx, r34.kosten).bewijs) || !!remarketingDrieMaanden(ctx, remarketing.map((c) => c.campaign_name))?.bewijs);
  return bewijs34 ? new Set(remarketing.map((c) => c.campaign_name)) : new Set<string>();
}

/** De plaatsingen (naam zoals #36 ze telt) die #36 als verspilling met een bedrag noemt; #42 telt ze niet nog eens. */
function verspild36Namen(ctx: AccountContext): Set<string> {
  const gedekt = campagnes36(ctx).binnen.filter((c) => PLAATSING_DATA_TYPES.includes(c.campaign_type));
  const pl = gedekt.length > 0 ? plaatsingVerspilling(ctx, gedekt.map((c) => c.campaign_name)) : null;
  return new Set((pl?.verspild ?? []).map((x) => x.naam));
}

/**
 * #42: de plaatsingen (Video en Demand Gen, drie maanden tot en met het venster) met een bekend rommelpatroon (kansen.ts,
 * rommelSoort), per domein (een app als app), gesorteerd op kosten. null zonder plaatsingscijfers.
 */
function rommelPlaatsingen(ctx: AccountContext): { plaatsingen: number; bereik: string; rommel: Array<{ naam: string; soort: string; kosten: number; conversies: number }>; campagnes: Map<string, number>; vensterRijen: Array<{ domein: string; naam36: string; campagne: string; kosten: number }> } | null {
  const maand = ctx.venster.maand;
  if (!maand) return null;
  const van = maandenTerug(maand, 2);
  const per = new Map<string, { soort: string | null; kosten: number; conversies: number }>();
  // De campagnes waarop de plaatsingen in dit venster draaiden, met hun kosten (jury 17 december 2026, derde ronde: #42
  // noemde de campagne van vandaag als bron van plaatsingen die op een andere, inmiddels gestopte campagne liepen).
  const campagnes = new Map<string, number>();
  // De kosten in de VENSTERMAAND per rij, voor het bedrag in de top 5 (review 18 december 2026: het bedrag was de som over drie
  // maanden, ook van campagnes die niet meer aan staan).
  const vensterRijen: Array<{ domein: string; naam36: string; campagne: string; kosten: number }> = [];
  for (const r of ctx.videoPlaatsingen ?? []) {
    const m = String(r.month).slice(0, 10);
    const k = Number(r.cost) || 0;
    const adres = String(r.placement || r.display_name || "").trim();
    // Per domein (review 17 december 2026: de getelde "plaatsingen" waren pagina-adressen, en een uitsluitingslijst werkt per domein).
    const naam = plaatsingDomein(adres);
    if (!naam || m < van || m > maand || !(k > 0)) continue;
    const t = per.get(naam) ?? { soort: null, kosten: 0, conversies: 0 };
    t.soort = t.soort ?? rommelSoort(adres) ?? rommelSoort(String(r.display_name ?? ""));
    t.kosten += k;
    t.conversies += Number(r.conversions) || 0;
    per.set(naam, t);
    campagnes.set(r.campaign_name, (campagnes.get(r.campaign_name) ?? 0) + k);
    if (m === maand) vensterRijen.push({ domein: naam, naam36: String(r.display_name || r.placement || "").trim(), campagne: r.campaign_name, kosten: k });
  }
  if (per.size === 0) return null;
  const rommel = [...per.entries()]
    .filter(([, t]) => !!t.soort)
    .map(([naam, t]) => ({ naam, soort: t.soort!, kosten: t.kosten, conversies: t.conversies }))
    .sort((a, b) => b.kosten - a.kosten);
  return { plaatsingen: per.size, bereik: maandBereik(van, maand), rommel, campagnes, vensterRijen };
}

/** Vanaf dit deel van de kosten in regio's zonder conversie (met bewijs) is #43 niet "Goed". */
const REGIO_VERSPILD_MAX_AANDEEL = 0.1;

/**
 * #43: regio's met kosten in het venster en GEEN conversie, met genoeg kosten om dat te bewijzen (bewijsZonderOpbrengst
 * tegen de account-CPA, dezelfde lat als #12 en #34). Uit ads_region_monthly (jury 17 december 2026: gevuld, maar nergens
 * gelezen). null zonder regiocijfers of zonder account-CPA.
 */
function regioBevinding(ctx: AccountContext): { tekst: string; aandeel: number } | null {
  const rijen = (ctx.regio ?? []).filter((r) => (Number(r.cost) || 0) > 0);
  const acc = vensterAccount(ctx);
  const accCpa = safeDiv(acc.kosten, acc.conversies);
  if (rijen.length === 0 || accCpa == null) return null;
  const totaal = rijen.reduce((s2, r) => s2 + (Number(r.cost) || 0), 0);
  const verspild = rijen
    .filter((r) => (Number(r.conversions) || 0) === 0 && bewijsZonderOpbrengst({ kosten: Number(r.cost) || 0, conversies: 0, referentieCpa: accCpa }, DREMPELS.bewijsMaxKans).oordeel === "bewijs")
    .sort((a, b) => (Number(b.cost) || 0) - (Number(a.cost) || 0));
  if (verspild.length === 0) return { tekst: `Regio's in ${ctx.venster.kort}: ${getal(rijen.length)} met kosten, geen enkele met genoeg kosten zonder conversie om dat te bewijzen.`, aandeel: 0 };
  const som = verspild.reduce((s2, r) => s2 + (Number(r.cost) || 0), 0);
  const naam = (r: (typeof rijen)[number]) => `${r.region_name || "onbekende regio"}${r.country_code ? ` (${r.country_code})` : ""}`;
  return {
    tekst: `Regio's in ${ctx.venster.kort}: ${getal(verspild.length)} van de ${getal(rijen.length)} met kosten hadden geen conversie bij genoeg kosten om dat te bewijzen (account-CPA ${bedrag(ctx, accCpa)}), samen ${bedrag(ctx, som)} (${Math.round((som / totaal) * 100)}% van de regiokosten): ${namenLijst(verspild.map((r) => `${naam(r)} ${bedrag(ctx, Number(r.cost) || 0)}`), 4)}. Controleer of daar geleverd wordt; zo niet, sluit ze uit, anders een lager bod.`,
    aandeel: som / totaal,
  };
}

/** Onder dit deel van de ROAS van het account (over de apparaten) is een apparaat met genoeg kosten zwak (#11). */
const APPARAAT_ZWAK_FACTOR = 0.8;

const hoofdletter = (t: string) => t.charAt(0).toUpperCase() + t.slice(1);

const APPARAAT_NAAM: Record<string, string> = { MOBILE: "mobiel", DESKTOP: "desktop", TABLET: "tablet", CONNECTED_TV: "tv", OTHER: "overig" };

/** Onder dit deel van de kosten staat een apparaat niet apart in de lijst van #11 (ruis). */
const APPARAAT_KLEIN_AANDEEL = 0.02;

/**
 * #11: per apparaat. In een account dat verkoopt de ROAS per apparaat (jury 17 december 2026: het oordeel keek naar de CPA
 * per lead, en die zei "mobiel goedkoper" terwijl mobiel in de maanden met verkoopmeting een ROAS van ongeveer de helft
 * van desktop haalde). In een gemengd account over de maanden met verkoopmeting (dezelfde als #12), anders de
 * venstermaand. Zonder waarde (of in een leadaccount) de CPA, zoals voorheen. Alleen tekst, geen oordeel: of een
 * bodaanpassing per apparaat kan, hangt van de strategie af. null zonder cijfers.
 */
function apparaatZin(ctx: AccountContext): string | null {
  const alle = ctx.apparaat ?? [];
  const venster = ctx.venster.maand;
  const maandVan = (r: { month?: string | null }) => (r.month ? String(r.month).slice(0, 10) : venster ?? "");
  const metRoas = isEcommerce(ctx);
  let maanden = new Set(venster ? [venster] : []);
  if (metRoas && soortAccount(ctx) === "gemengd") {
    const v = verkoopPerCampagne(ctx, meetcontroleVan(ctx).meetbreuken, [...new Set((ctx.campagneHistorie ?? []).map((r) => r.campaign_name))]);
    if (v && v.maanden.length > 0) maanden = new Set(v.maanden);
  }
  const rijen = alle.filter((r) => maanden.has(maandVan(r)));
  const per = new Map<string, { kosten: number; conversies: number; waarde: number }>();
  for (const r of rijen) {
    const t = per.get(r.device) ?? { kosten: 0, conversies: 0, waarde: 0 };
    t.kosten += Number(r.cost) || 0;
    t.conversies += Number(r.conversions) || 0;
    t.waarde += Number(r.conversions_value) || 0;
    per.set(r.device, t);
  }
  const met = [...per].filter(([, t]) => t.kosten > 0).sort((a, b) => b[1].kosten - a[1].kosten);
  if (met.length === 0) return null;
  const gezien = [...new Set(rijen.map(maandVan))].sort();
  const label = gezien.length === 1 && gezien[0] === venster ? ctx.venster.kort : maandBereik(gezien[0], gezien[gezien.length - 1]);
  const naam = (d: string) => APPARAAT_NAAM[d] ?? d.toLowerCase();
  const kosten = met.reduce((s, [, t]) => s + t.kosten, 0);
  const waarde = met.reduce((s, [, t]) => s + t.waarde, 0);
  // Apparaten onder APPARAAT_KLEIN_AANDEEL van de kosten zijn ruis ("tv US$0 (ROAS 0,00×)"): samen in één staartje,
  // zonder ROAS of CPA (review 17 december 2026).
  const groot = met.filter(([, t]) => t.kosten >= kosten * APPARAAT_KLEIN_AANDEEL);
  const klein = met.filter(([, t]) => t.kosten < kosten * APPARAAT_KLEIN_AANDEEL);
  const staart = klein.length > 0 ? `, overige (${opsomming(klein.map(([d]) => naam(d)))}) samen ${bedrag(ctx, klein.reduce((s, [, t]) => s + t.kosten, 0))} kosten` : "";
  if (metRoas && waarde > 0) {
    const accRoas = waarde / kosten;
    // Elk bedrag met zijn woord: kosten heten kosten, waarde heet waarde (jury 17 december 2026, derde ronde: de kosten per
    // apparaat stonden er onder het label "conversiewaarde", en hun som was de kosten van het account).
    const lijst = `${groot.map(([d, t]) => `${naam(d)} ${bedrag(ctx, t.kosten)} kosten, ${bedrag(ctx, t.waarde)} waarde (ROAS ${formatRoas(t.waarde / t.kosten)})`).join("; ")}${staart}`;
    // Een apparaat met minstens 10% van de kosten en een ROAS onder 80% van het account: dat is geen ruis meer.
    const zwak = met.filter(([, t]) => t.kosten >= kosten * 0.1 && t.waarde / t.kosten < accRoas * APPARAAT_ZWAK_FACTOR);
    const sterk = met.filter(([, t]) => t.kosten >= kosten * 0.1 && t.waarde / t.kosten >= accRoas);
    const waarover = maanden.size > 1 || label !== ctx.venster.kort ? " (de maanden met verkoopmeting)" : "";
    const zin = zwak.length > 0
      ? ` ${zwak.map(([d, t], i) => `${i === 0 ? hoofdletter(naam(d)) : naam(d)} haalt een ROAS van ${formatRoas(t.waarde / t.kosten)}`).join(" en ")}${sterk.length > 0 ? ` tegen ${sterk.map(([d, t]) => `${naam(d)} ${formatRoas(t.waarde / t.kosten)}`).join(" en ")}` : ""} (account ${formatRoas(accRoas)}): een lagere bodaanpassing op ${opsomming(zwak.map(([d]) => naam(d)))} (bij handmatig bieden; bij een doel stuurt Google per apparaat zelf), en de landingspagina en het afrekenen op dat apparaat nakijken.`
      : "";
    return `Per apparaat in ${label}${waarover}: ${lijst}.${zin}`;
  }
  const acc = vensterAccount(ctx);
  const accCpa = safeDiv(acc.kosten, acc.conversies);
  if (accCpa == null) return null;
  const lijst = `${groot.map(([d, t]) => `${naam(d)} ${bedrag(ctx, t.kosten)} kosten${t.conversies > 0 ? ` (CPA ${bedrag(ctx, t.kosten / t.conversies)})` : " (0 conversies)"}`).join(", ")}${staart}`;
  const duur = met.filter(([, t]) => t.kosten >= accCpa * ROAS_MIN_KOSTEN_FACTOR && (t.conversies === 0 || t.kosten / t.conversies >= accCpa * 2)).map(([d]) => naam(d));
  return `Per apparaat in ${label}: ${lijst}.${duur.length > 0 ? ` ${opsomming(duur)} ${duur.length === 1 ? "zit" : "zitten"} met genoeg kosten op meer dan 2x de account-CPA (${bedrag(ctx, accCpa)}): een bodaanpassing per apparaat (bij handmatig bieden) of de landingspagina op dat apparaat nakijken.` : ""}`;
}

// ── Bieden per campagne (#11, #28) ──

/** Dezelfde woorden in #9 en #11 voor de kosten van campagnes die nu niet meer aan staan. */
const NIET_MEER_AAN = "campagnes die nu niet meer aan staan";

/** Handmatig of op klikken: hier sturen de conversieacties het bieden niet. */
const HANDMATIG_OF_KLIKKEN = new Set(["MANUAL_CPC", "ENHANCED_CPC", "TARGET_SPEND"]);
/** Boven dit deel van de kosten op handmatig of klikken, terwijl verkopen gemeten worden: Onvoldoende (#11). */
const HANDMATIG_MAX_AANDEEL = 0.5;
/** Conversiewaarde maximaliseren zonder doel boven dit deel van de kosten wordt gemeld (#11). */
const MCV_ZONDER_DOEL_MAX_AANDEEL = 0.2;
/** Onder dit deel van het eigen doel-ROAS (of boven 1/dit van de doel-CPA) haalt een campagne haar doel niet (#11). */
const DOEL_GEHAALD_FACTOR = 0.8;
/** Vanaf zoveel conversies in het venster kan een campagne op een doel bieden; daaronder eerst zonder doel (#11). */
const DOEL_MIN_CONVERSIES = 15;

interface BiedRij {
  c: AccountContext["campaigns"][number];
  kosten: number;
  aandeel: number;
  conversies: number;
  /** De ROAS van de campagne: de verkoop-ROAS in de maanden met meting (gemengd), anders in het venster; null zonder. */
  roas: number | null;
  doel: { soort: "roas" | "cpa"; waarde: number } | null;
  /** Het getal achter tROAS/tCPA in de campagnenaam, als het afwijkt van het ingestelde doel. */
  naamGetal: number | null;
  plafond: boolean;
  /** Over welke maanden de ROAS gaat als dat niet het venster is ("okt 2026 t/m nov 2026"); null: het venster. */
  roasBereik: string | null;
  /**
   * De ROAS waarop het eigen doel getoetst wordt, met haar bereik: in een gemengd account de verkoop-ROAS over de laatste
   * DOEL_RECENT_MAANDEN maanden met meting (jury 17 december 2026, derde ronde: "getoetst op de laatste 1-3 maanden"),
   * anders de ROAS van het venster (bereik null).
   */
  roasDoel: number | null;
  roasDoelBereik: string | null;
  /**
   * Het doel dat in het venster het langst gold, als het sindsdien veranderd is (ads_change_history), met de tekst van de
   * wijzigingen; null: geen wijziging bekend, dan is het doel van nu ook dat van het venster (jury 17 december 2026, derde
   * ronde: het doel van nu stond naast de prestatie van november).
   */
  vensterDoel: { waarde: number; tekst: string } | null;
  /**
   * Verkopen (aankoopacties) per maand: in een gemengd account over de eigen maanden met verkoopmeting, anders in het
   * venster; null zonder cijfers per actie (dan telt `conversies`). Het volume voor bieden op waarde (jury 17 december 2026,
   * derde ronde: 12 "conversies", waarvan 1 verkoop per maand, kregen een pad naar doel-ROAS).
   */
  verkopenPerMaand: number | null;
}

/** Een doel-ROAS als percentage: 3,5 wordt "350%". */
const roasPct = (r: number) => `${getal(r * 100)}%`;

/**
 * Het getal achter "tROAS"/"ROAS" of "tCPA"/"CPA" in een campagnenaam ("... - tROAS 4.2", "tCPA 45"); null zonder. Een ROAS
 * boven 50 of met een procentteken is een percentage ("tROAS 400" is 4,0). Alleen achter die woorden: een jaartal of een
 * datum in de naam is geen doel.
 */
export function doelInNaam(naam: string, soort: "roas" | "cpa"): number | null {
  const re = soort === "roas" ? /\bt?roas\s*[:=]?\s*(\d+(?:[.,]\d+)?)\s*(%)?/i : /\bt?cpa\s*[:=]?\s*[$€£]?\s*(\d+(?:[.,]\d+)?)/i;
  const m = re.exec(naam);
  if (!m) return null;
  const n = Number(m[1].replace(",", "."));
  if (!Number.isFinite(n) || n <= 0) return null;
  return soort === "roas" && (m[2] === "%" || n > 50) ? n / 100 : n;
}

/**
 * Per actieve campagne met kosten in het venster: strategie, kostenaandeel (van alle kosten in het venster), conversies,
 * ROAS, het ingestelde doel en het CPC-plafond (jury 17 december 2026: #11 keek alleen welke strategietypen er waren en
 * gaf "Voldoende" bij twee derde van de kosten op handmatig bieden). Puur.
 */
function biedRijen(ctx: AccountContext): { rijen: BiedRij[]; totaal: number; verkoopGemeten: boolean; roasBron: "verkoop" | "venster" | null; bereik: string | null; accountRoas: number | null } {
  const totaal = ctx.campaignMonthly.reduce((s, r) => s + (Number(r.cost) || 0), 0);
  const verkoopGemeten = isEcommerce(ctx);
  const camp = actief(ctx);
  const verkoop = verkoopGemeten && soortAccount(ctx) === "gemengd" ? verkoopPerCampagne(ctx, meetcontroleVan(ctx).meetbreuken, camp.map((c) => c.campaign_name)) : null;
  const roasBron = verkoop ? "verkoop" : verkoopGemeten ? "venster" : null;
  const verkoopKosten = (verkoop?.rijen ?? []).reduce((s, r) => s + r.kosten, 0);
  const rijen: BiedRij[] = [];
  for (const c of camp) {
    const x = campagneCijfers(ctx, c.campaign_name);
    if (!x || !(x.kosten > 0)) continue;
    const v = verkoop?.rijen.find((r) => r.naam === c.campaign_name) ?? null;
    // Een ROAS op een paar dollar kosten is geen rendement (een campagne met een paar dollar kosten en één verkoop "haalde"
    // een ROAS in de duizenden): onder een half procent van de kosten geen ROAS.
    const roas = roasBron === "verkoop"
      ? (v && v.kosten >= verkoopKosten * 0.005 ? v.roas : null)
      : roasBron === "venster" && x.waarde != null && x.kosten >= totaal * 0.005 ? x.waarde / x.kosten : null;
    const t = Number(c.bidding_strategy_target ?? 0);
    const soort = c.bidding_strategy === "TARGET_ROAS" || c.bidding_strategy === "MAXIMIZE_CONVERSION_VALUE" ? "roas" : c.bidding_strategy === "TARGET_CPA" || c.bidding_strategy === "MAXIMIZE_CONVERSIONS" ? "cpa" : null;
    const doel = soort && doelStand(c) === "met_doel" && Number.isFinite(t) && t > 0 ? { soort, waarde: t } as const : null;
    const inNaam = doel ? doelInNaam(c.campaign_name, doel.soort) : null;
    const naamGetal = doel && inNaam != null && Math.abs(inNaam - doel.waarde) > Math.max(0.01, doel.waarde * 0.05) ? inNaam : null;
    const roasBereik = roasBron === "verkoop" && v && verkoop ? (deelVanMaanden(verkoop, v) ? eigenPeriode(verkoop, v) : verkoop.bereik) : null;
    const verkopenPerMaand = v && v.eigenMaanden.length > 0 ? v.verkopen / v.eigenMaanden.length : aankopenInVenster(ctx, c.campaign_name);
    const roasDoel = roasBron === "verkoop" ? (roas != null && v ? v.recent.roas : null) : roas;
    const roasDoelBereik = roasBron === "verkoop" && v ? v.recent.bereik : null;
    rijen.push({ c, kosten: x.kosten, aandeel: totaal > 0 ? x.kosten / totaal : 0, conversies: x.conversies, roas, roasDoel, roasDoelBereik, doel, naamGetal, plafond: String(c.bidding_strategy_system_status ?? "").toUpperCase() === "LIMITED_BY_CPC_BID_CEILING", roasBereik, vensterDoel: doel ? vensterDoelVan(ctx, c.campaign_name, doel.soort, doel.waarde) : null, verkopenPerMaand });
  }
  rijen.sort((a, b) => b.kosten - a.kosten);
  const acc = vensterAccount(ctx);
  const accountRoas = roasBron === "verkoop" ? verkoop?.accountRoas ?? null : roasBron === "venster" && acc.kosten > 0 ? acc.waarde / acc.kosten : null;
  return { rijen, totaal, verkoopGemeten, roasBron, bereik: verkoop ? verkoop.bereik : null, accountRoas };
}

/** "Shopping | X (Klikken maximaliseren, beperkt door het CPC-plafond, 12% van de kosten, 9 conversies, ROAS 1,5×)". */
function biedRijTekst(ctx: AccountContext, r: BiedRij, metAandeel = true): string {
  const delen = [STRATEGIE_NAAM[r.c.bidding_strategy] ?? r.c.bidding_strategy];
  if (r.plafond) delen.push("beperkt door het CPC-plafond");
  if (metAandeel) delen.push(`${Math.round(r.aandeel * 100)}% van de kosten`);
  delen.push(`${eenDecimaal(r.conversies)} conversies`);
  if (r.roas != null) delen.push(`ROAS ${formatRoas(r.roas)}`);
  return `'${r.c.campaign_name}' (${delen.join(", ")})`;
}

/**
 * De aankopen (aankoopacties in de conversiekolom) van één campagne in de venstermaand, uit de cijfers per actie; null
 * zonder die cijfers.
 */
function aankopenInVenster(ctx: AccountContext, naam: string): number | null {
  const rijen = ctx.actieMaand ?? [];
  if (rijen.length === 0 || !ctx.conversieDetail || !ctx.venster.maand) return null;
  const soort = soortKaart(ctx.conversieDetail, rijen);
  const inKolom = new Set(ctx.conversieDetail.filter((a) => a.includeInConversionsMetric).map((a) => String(a.id)));
  return rijen
    .filter((r) => r.campaign_name === naam && String(r.month).slice(0, 10) === ctx.venster.maand && inKolom.has(String(r.conversion_action_id)) && soort.get(String(r.conversion_action_id)) === "aankoop")
    .reduce((s2, r) => s2 + (Number(r.conversions) || 0), 0);
}

/** Wijkt de gemiddelde waarde per conversie meer dan deze factor af van de standaardwaarde, dan staat dat erbij. */
const STANDAARD_AFWIJKING = 2;

/**
 * De waarde per conversie die de lead- en callacties in de kolom nu meegeven (over twaalf maanden), voor de volgorde in
 * overstapAdvies: "Chat Lead US$20, Phone Call minder dan US$1 (ingestelde standaardwaarde US$50: nakijken ...)". Een
 * actie die vrijwel niets meegeeft terwijl er een standaardwaarde is ingesteld, staat er juist WEL bij: dat verschil is
 * stap 2 van het advies (review 17 december 2026: het filter op minstens 1 per conversie liet precies die actie weg, en
 * de standaardwaarde wordt wel gesynct, ads_conversion_actions.default_value). Leeg zonder zulke acties of zonder waarde.
 */
function leadWaardenTekst(ctx: AccountContext): string {
  const rijen = ctx.actieMaand ?? [];
  if (rijen.length === 0 || !ctx.conversieDetail) return "";
  const soort = soortKaart(ctx.conversieDetail, rijen);
  const t12 = actieTelling(ctx, in12(ctx));
  const lead = ctx.conversieDetail
    .filter((a) => a.status === "ENABLED" && a.includeInConversionsMetric && soort.get(String(a.id)) === "lead")
    .map((a) => {
      const t = t12.get(String(a.id));
      const gem = t && t.telling > 0 ? t.waarde / t.telling : null;
      const std = a.standaardWaarde != null && a.standaardWaarde > 0 ? a.standaardWaarde : null;
      const afwijkend = gem != null && std != null && (gem * STANDAARD_AFWIJKING < std || gem > std * STANDAARD_AFWIJKING);
      return { naam: a.name, telling: t?.telling ?? 0, gem, std, afwijkend };
    })
    .filter((x) => x.telling > 0 && x.gem != null && (x.gem >= 1 || x.afwijkend))
    .sort((a, b) => b.telling - a.telling);
  return lead.slice(0, 4).map((x) => {
    const gem = x.gem! < 1 ? `minder dan ${bedrag(ctx, 1)}` : bedrag(ctx, x.gem!);
    return x.afwijkend ? `${x.naam} ${gem} (ingestelde standaardwaarde ${bedrag(ctx, x.std!)}: nakijken welke waarde Google echt telt)` : `${x.naam} ${gem}`;
  }).join(", ");
}

/**
 * Het advies voor een campagne op handmatig of klikken in een account dat verkopen meet. Het volume voor bieden op waarde
 * zijn de VERKOPEN per maand, niet de conversiekolom: in een gemengd account telt die vooral leads en chatstarts, en dan
 * leert een waardestrategie op de waarde die de leads meekrijgen (jury 17 december 2026, derde ronde). Onder de drempel
 * in een gemengd account een vaste volgorde: eerst de kolom, dan de leadwaarden, dan pas het bieden.
 */
function overstapAdvies(ctx: AccountContext, r: BiedRij, herhaling = false): string {
  const plafond = r.plafond ? "het CPC-plafond houdt hem nu al tegen; " : "";
  const verkopen = r.verkopenPerMaand;
  const volume = verkopen ?? r.conversies;
  if (volume >= DOEL_MIN_CONVERSIES) return `${plafond}over naar Conversiewaarde maximaliseren, met een doel-ROAS zodra hij stabiel loopt`;
  const gemengd = soortAccount(ctx) === "gemengd";
  if (gemengd && verkopen != null) {
    if (herhaling) return `${plafond}met ${eenDecimaal(verkopen)} verkopen per maand (van ${eenDecimaal(r.conversies)} conversies in de kolom) dezelfde volgorde`;
    const lw = leadWaardenTekst(ctx);
    // Wat de niet-verkopen in de kolom zijn, uit de mix (review 17 december 2026: "vooral leads" stond er zonder toets, ook
    // bij een kolom vol winkelwagens en paginabezoeken).
    const w = nietAankoopWoorden(ctx);
    const lead = w.niet === "de leads";
    const wat = lead ? "vooral leads" : w.niet === "de micro-acties" ? "vooral micro-acties (winkelwagens, paginabezoeken)" : "vooral leads en micro-acties";
    const stap2 = lead
      ? `de leads een waarde die bij hun verkoopkans past${lw ? ` (nu gemiddeld per conversie: ${lw})` : ""}: verkopen gedeeld door leads maal de gemiddelde orderwaarde`
      : `de micro-acties uit de kolom (secundair), en de leads een waarde die bij hun verkoopkans past${lw ? ` (nu gemiddeld per conversie: ${lw})` : ""}`;
    return `${plafond}met ${eenDecimaal(verkopen)} verkopen per maand (de ${eenDecimaal(r.conversies)} conversies in de kolom zijn ${wat}) is er te weinig verkoopvolume om op waarde te bieden; eerst (1) de conversiekolom op orde (#9), (2) ${stap2}, (3) dan pas Conversiewaarde maximaliseren, bij voorkeur als portfoliostrategie over campagnes samen zodat er genoeg verkopen in één strategie zitten`;
  }
  const woord = verkopen != null ? "verkopen" : "conversies";
  return `${plafond}met ${eenDecimaal(volume)} ${woord} in de maand eerst Conversiewaarde maximaliseren zonder doel als tussenstap, met het budget als rem (zonder doel geeft Google het budget uit tegen elk rendement), en een doel-ROAS zodra hij rond ${DOEL_MIN_CONVERSIES} ${woord} per maand haalt; of samenvoegen met een campagne die genoeg ${woord} heeft`;
}

/**
 * Het doel in het venster als het sindsdien veranderd is: de waarde die in het venster het langst gold, en de tekst "in
 * november 600%, vanaf 26 nov 540%". null zonder bekende wijziging vanaf het begin van het venster.
 */
function vensterDoelVan(ctx: AccountContext, naam: string, soort: "roas" | "cpa", nu: number): { waarde: number; tekst: string } | null {
  if (!ctx.venster.van || !ctx.doelWijzigingen) return null;
  const w = doelInVenster(ctx.doelWijzigingen, naam, soort, ctx.venster.van, ctx.venster.tot ?? ctx.vandaag);
  if (!w) return null;
  // Zonder waarde (een doel dat in het venster werd ingesteld of weggehaald): "geen doel", geen "?" (review 17 december 2026).
  const fmt = (x: number | null) => x == null ? "geen doel" : soort === "roas" ? roasPct(x) : bedrag(ctx, x);
  const inVenster = w.binnen.length > 0
    ? `in ${ctx.venster.kort} eerst ${fmt(w.begin)}, ${w.binnen.map((x) => `vanaf ${korteDatum(x.datum)} ${fmt(x.nieuw)}`).join(", ")}`
    : `in ${ctx.venster.kort} ${fmt(w.eind)}`;
  const erna = w.erna.length > 0 ? `; daarna ${w.erna.map((x) => `op ${korteDatum(x.datum)} naar ${fmt(x.nieuw)}`).join(", ")}` : "";
  const waarde = w.meest ?? w.eind ?? nu;
  return { waarde, tekst: `${inVenster}${erna}` };
}

/** Het doel naast wat gehaald is: "doel-ROAS 500%, gehaald 520%"; met de wijzigingen erbij als het doel van nu niet dat van het venster is. */
function doelTekst(ctx: AccountContext, r: BiedRij, bereik: string | null): string | null {
  if (!r.doel) return null;
  const st = doelStandVan(ctx, r);
  const standTekst = st === "net_onder" ? `: binnen ${Math.round((1 - DOEL_GEHAALD_FACTOR) * 100)}% onder het doel` : st === "haalt_niet" ? ": haalt het doel niet" : "";
  const nu = r.vensterDoel ? "nu " : "";
  const wijz = r.vensterDoel ? ` (${r.vensterDoel.tekst})` : "";
  if (r.doel.soort === "roas") return `'${r.c.campaign_name}': doel-ROAS ${nu}${roasPct(r.doel.waarde)}${wijz}${r.roasDoel != null ? `, gehaald ${roasPct(r.roasDoel)}${(r.roasDoelBereik ?? bereik) ? ` (${r.roasDoelBereik ?? bereik})` : ""}${standTekst}` : ""}`;
  const cpa = r.conversies > 0 ? r.kosten / r.conversies : null;
  return `'${r.c.campaign_name}': doel-CPA ${nu}${bedrag(ctx, r.doel.waarde)}${wijz}${cpa != null ? `, gehaald ${bedrag(ctx, cpa)}${standTekst}` : ""}`;
}

/**
 * Drie standen voor het doel (jury 17 december 2026, derde ronde: "haalt haar doel" bij 561% tegen 600%): haalt (op of
 * boven het doel), net_onder (binnen 1 - DOEL_GEHAALD_FACTOR eronder) en haalt_niet; null als het niet te toetsen is. Het
 * doel is dat van het venster als het sindsdien veranderd is.
 */
function doelStandVan(ctx: AccountContext, r: BiedRij): "haalt" | "net_onder" | "haalt_niet" | null {
  if (!r.doel || !doelToetsbaar(ctx, r)) return null;
  const doel = r.vensterDoel?.waarde ?? r.doel.waarde;
  if (r.doel.soort === "roas") {
    if (r.roasDoel == null) return null;
    return r.roasDoel >= doel ? "haalt" : r.roasDoel >= doel * DOEL_GEHAALD_FACTOR ? "net_onder" : "haalt_niet";
  }
  const cpa = r.kosten / r.conversies;
  return cpa <= doel ? "haalt" : cpa <= doel / DOEL_GEHAALD_FACTOR ? "net_onder" : "haalt_niet";
}

/** Haalt de campagne haar eigen doel niet (met genoeg kosten om dat te zeggen)? */
function doelGemist(ctx: AccountContext, r: BiedRij): boolean {
  return doelStandVan(ctx, r) === "haalt_niet";
}

/** #11 zonder de apparaten: per campagne strategie, kostenaandeel, verkopen en doel tegen gehaald. */
function biedstrategieBasis(ctx: AccountContext): Oordeel {
  const campaigns = ctx.campaigns.filter((c) => c.serving_status === "ELIGIBLE" || c.serving_status === "SERVING" || c.serving_status === "ENABLED");
  if (campaigns.length === 0) return { score: "Niet beoordeeld", comments: "Geen actieve campagnes gevonden.", confidence: "low" };
  const strategies = [...new Set(campaigns.map((c) => c.bidding_strategy))];
  const b = biedRijen(ctx);
  if (b.rijen.length === 0) {
    // Geen kosten in het venster: alleen welke strategieën er lopen.
    return { score: "Niet beoordeeld", comments: `Strategieën van de actieve campagnes: ${strategies.map((s) => STRATEGIE_NAAM[s] ?? s).join(", ")}; geen campagnekosten in ${ctx.venster.kort} om ze aan te toetsen.`, confidence: "low" };
  }
  const handmatig = b.rijen.filter((r) => HANDMATIG_OF_KLIKKEN.has(r.c.bidding_strategy));
  const handmatigAandeel = handmatig.reduce((s, r) => s + r.aandeel, 0);
  const naam = b.rijen.filter((r) => r.naamGetal != null);
  // Conversiewaarde maximaliseren zonder doel: met genoeg conversies voor een doel een melding met "stel een doel-ROAS in";
  // met minder is zonder doel de juiste start (zoals overstapAdvies zelf aanraadt), dan alleen het budget als rem (review 17
  // december 2026: #11 raadde "zonder doel" aan en meldde datzelfde boven 20% van de kosten als probleem).
  const mcvAlle = b.rijen.filter((r) => r.c.bidding_strategy === "MAXIMIZE_CONVERSION_VALUE" && doelStand(r.c) === "zonder_doel" && r.aandeel > MCV_ZONDER_DOEL_MAX_AANDEEL);
  const mcvZonder = mcvAlle.filter((r) => r.conversies >= DOEL_MIN_CONVERSIES);
  const mcvWeinig = mcvAlle.filter((r) => r.conversies < DOEL_MIN_CONVERSIES);
  const gemist = b.rijen.filter((r) => doelGemist(ctx, r));
  const metDoel = b.rijen.filter((r) => r.doel);
  const plafond = b.rijen.filter((r) => r.plafond && !handmatig.includes(r));

  const verdeling = new Map<string, number>();
  for (const r of b.rijen) verdeling.set(r.c.bidding_strategy, (verdeling.get(r.c.bidding_strategy) ?? 0) + r.aandeel);
  const actiefAandeel = b.rijen.reduce((s, r) => s + r.aandeel, 0);
  const elders = Math.round((1 - actiefAandeel) * 100);
  const delen = [`Kosten in ${ctx.venster.kort} per strategie (actieve campagnes): ${[...verdeling].sort((x, y) => y[1] - x[1]).map(([s, a]) => `${STRATEGIE_NAAM[s] ?? s} ${Math.round(a * 100)}%`).join(", ")}${elders >= 1 ? `; de overige ${elders}% zat op ${NIET_MEER_AAN}` : ""}.`];
  const onvoldoende = b.verkoopGemeten && handmatigAandeel > HANDMATIG_MAX_AANDEEL;
  if (handmatig.length > 0 && b.verkoopGemeten) {
    delen.push(`${Math.round(handmatigAandeel * 100)}% van de kosten staat op handmatig bieden of Klikken maximaliseren, terwijl het account verkopen meet: daar stuurt de verkoopwaarde het bod niet. Per campagne: ${(() => { let al = false; return handmatig.slice(0, 4).map((r) => { const t = overstapAdvies(ctx, r, al); if (t.includes("(1) de conversiekolom")) al = true; return `${biedRijTekst(ctx, r)}: ${t}`; }).join("; "); })()}${handmatig.length > 4 ? ` (+${handmatig.length - 4} meer)` : ""}.`);
  } else if (handmatig.length > 0) {
    delen.push(`Op handmatig bieden of Klikken maximaliseren: ${handmatig.slice(0, 4).map((r) => biedRijTekst(ctx, r)).join(", ")}. Controleer of dat bewust is.`);
  }
  if (b.roasBron === "verkoop" && b.bereik && b.rijen.some((r) => r.roas != null)) delen.push(`(ROAS per campagne: verkoopwaarde in ${b.bereik}, de maanden met verkoopmeting.)`);
  if (metDoel.length > 0) delen.push(`Doel tegen gehaald: ${metDoel.slice(0, 5).map((r) => doelTekst(ctx, r, b.roasBron === "verkoop" ? b.bereik : null)).filter(Boolean).join("; ")}${metDoel.length > 5 ? ` (+${metDoel.length - 5} meer)` : ""}.`);
  // "Stel het doel bij" alleen bij een rendement op of boven dat van het account; daaronder is een lager doel ruimer bieden
  // tegen een rendement dat al onder het account ligt (jury 19 december 2026: #11 zei "bijstellen naar haalbaar" bij een ROAS
  // van ongeveer de helft van die van het account, terwijl #12 over dezelfde campagne het tegendeel zei).
  const acc = vensterAccount(ctx);
  const accCpa = safeDiv(acc.kosten, acc.conversies);
  const onderAccount = (r: BiedRij) => r.doel!.soort === "roas"
    ? b.accountRoas != null && r.roasDoel != null && r.roasDoel < b.accountRoas
    : accCpa != null && r.conversies > 0 && r.kosten / r.conversies > accCpa;
  const gemistOnder = gemist.filter(onderAccount);
  const gemistBoven = gemist.filter((r) => !onderAccount(r));
  if (gemistBoven.length > 0) delen.push(`Haalt het eigen doel niet (minder dan ${Math.round(DOEL_GEHAALD_FACTOR * 100)}% ervan): ${namenLijst(gemistBoven.map((r) => r.c.campaign_name), 3)}. Een doel dat niet gehaald wordt, remt de campagne: stel het doel bij naar wat haalbaar is (het rendement ligt op of boven dat van het account), of zoek de oorzaak in zoekwoorden en landingspagina.`);
  if (gemistOnder.length > 0) {
    const rend = (r: BiedRij) => r.doel!.soort === "roas" ? `ROAS ${formatRoas(r.roasDoel!)} tegen ${formatRoas(b.accountRoas!)} voor het account` : `CPA ${bedrag(ctx, r.kosten / r.conversies)} tegen ${bedrag(ctx, accCpa!)} voor het account`;
    delen.push(`Haalt het eigen doel niet en ligt ook onder het rendement van het account: ${namenLijst(gemistOnder.map((r) => `${r.c.campaign_name} (${rend(r)})`), 3)}. Verlaag het doel hier niet: een lager doel laat Google ruimer bieden tegen een rendement dat al onder het account ligt. Kies eerst welke campagne deze zoekopdrachten draagt (de overlap met andere campagnes staat bij #13 en #27, het budget bij #12) en zoek de oorzaak in zoekwoorden en landingspagina.`);
  }
  // Een doel dat alleen met de eigen merknaam gehaald wordt (jury 19 december 2026: "Goed" op een doel dat de campagne
  // nagenoeg haalde, terwijl ze zonder merk ver onder het doel zat): de ROAS zonder merk naast het doel, en hoogstens Voldoende.
  const merk = new Map(merkzwarePmax(ctx).map((p) => [p.campagne, p]));
  const merkDoel = metDoel.flatMap((r) => {
    const p = merk.get(r.c.campaign_name);
    if (!p || r.doel!.soort !== "roas" || !(p.kosten - p.merkKosten > 0)) return [];
    const zonder = (p.waarde - p.merkWaarde) / (p.kosten - p.merkKosten);
    const doel = r.vensterDoel?.waarde ?? r.doel!.waarde;
    return zonder < doel ? [{ r, p, zonder, doel }] : [];
  });
  if (merkDoel.length > 0) delen.push(`Zonder de eigen merknaam (#23) ligt het rendement onder het doel: ${merkDoel.slice(0, 3).map((x) => `'${x.r.c.campaign_name}' zonder merk ${formatRoas(x.zonder)} tegen doel ${formatRoas(x.doel)} (${Math.round(x.p.aandeel * 100)}% van de zoektermkosten op merk)`).join("; ")}. Het merkverkeer groeit niet mee met budget of doel: toets het doel op de ROAS zonder merk.`);
  if (naam.length > 0) delen.push(`De naam noemt een ander doel dan er ingesteld is: ${naam.map((r) => `'${r.c.campaign_name}' (naam ${r.doel!.soort === "roas" ? roasPct(r.naamGetal!) : bedrag(ctx, r.naamGetal!)}, ingesteld ${r.doel!.soort === "roas" ? roasPct(r.doel!.waarde) : bedrag(ctx, r.doel!.waarde)})`).join(", ")}. Pas de naam of het doel aan, anders stuurt wie het account leest op het verkeerde getal.`);
  if (mcvZonder.length > 0) delen.push(`Conversiewaarde maximaliseren zonder doel-ROAS op ${mcvZonder.map((r) => `'${r.c.campaign_name}' (${Math.round(r.aandeel * 100)}% van de kosten${r.roas != null ? `, ROAS ${formatRoas(r.roas)}` : ""})`).join(", ")}: zonder doel geeft Google het hele budget uit tegen elk rendement. Stel een doel-ROAS in op of iets onder wat hij nu haalt.`);
  if (mcvWeinig.length > 0) delen.push(`Conversiewaarde maximaliseren zonder doel-ROAS op ${mcvWeinig.map((r) => `'${r.c.campaign_name}' (${Math.round(r.aandeel * 100)}% van de kosten, ${eenDecimaal(r.conversies)} conversies)`).join(", ")}: te weinig conversies voor een doel, dus zonder doel is hier de juiste start, maar dan is het budget de enige rem op het rendement. Stel een doel-ROAS in zodra hij rond ${DOEL_MIN_CONVERSIES} conversies per maand haalt.`);
  if (plafond.length > 0) delen.push(`Beperkt door het CPC-plafond: ${namenLijst(plafond.map((r) => r.c.campaign_name), 3)}.`);

  if (onvoldoende) return { score: "Onvoldoende", comments: delen.join(" "), confidence: "high" };
  if ((b.verkoopGemeten && handmatig.length > 0) || gemist.length > 0 || naam.length > 0 || mcvAlle.length > 0 || plafond.length > 0 || merkDoel.length > 0) return { score: "Voldoende", comments: delen.join(" "), confidence: "medium" };
  // Geen verkoopmeting: over het geheel. Elke strategie die niet op conversies biedt (handmatig, Klikken maximaliseren,
  // Enhanced CPC, CPV, vertoningsaandeel) telt als niet op conversies; "Goed" alleen als ELKE campagne met kosten op
  // conversies biedt (review 17 december 2026: een leadaccount helemaal op Klikken maximaliseren kreeg "Goed" met "elke
  // campagne met kosten biedt op conversies" in dezelfde tekst als "Op handmatig bieden of Klikken maximaliseren").
  const hasSmartBidding = b.rijen.some((r) => CONVERSIESTRATEGIEEN.has(r.c.bidding_strategy));
  const nietOpConversies = b.rijen.filter((r) => !CONVERSIESTRATEGIEEN.has(r.c.bidding_strategy));
  const overig = nietOpConversies.filter((r) => !HANDMATIG_OF_KLIKKEN.has(r.c.bidding_strategy));
  if (overig.length > 0) delen.push(`Niet op conversies: ${overig.slice(0, 4).map((r) => biedRijTekst(ctx, r)).join(", ")}${overig.length > 4 ? ` (+${overig.length - 4} meer)` : ""}.`);
  if (nietOpConversies.length > 0 && !hasSmartBidding) return { score: "Onvoldoende", comments: `${delen.join(" ")} Geen campagne met kosten biedt op conversies: overweeg een conversiestrategie bij voldoende volume.`, confidence: "medium" };
  if (nietOpConversies.length > 0) return { score: "Voldoende", comments: delen.join(" "), confidence: "medium" };
  // "Haalt haar doel" alleen als elk doel te toetsen is (genoeg kosten en een ROAS of CPA); anders zegt de tekst welke niet.
  const nietGetoetst = metDoel.filter((r) => !doelToetsbaar(ctx, r));
  // "Haalt haar doel" alleen voor wie op of boven het doel zit; binnen 20% eronder staat er met naam (drie standen).
  const netOnder = metDoel.filter((r) => doelStandVan(ctx, r) === "net_onder");
  const netOnderZin = netOnder.length > 0 ? `; binnen ${Math.round((1 - DOEL_GEHAALD_FACTOR) * 100)}% onder het eigen doel (geen tolerantie in "gehaald"): ${namenLijst(netOnder.map((r) => r.c.campaign_name), 3)}` : "";
  const rest = netOnder.length > 0 ? "de rest" : "elke campagne";
  const doelZin = metDoel.length === 0
    ? ""
    : nietGetoetst.length === 0
      ? (netOnder.length === 0 ? " en haalt haar doel" : `${netOnderZin}${netOnder.length < metDoel.length ? `, ${rest} haalt haar doel` : ""}`)
      : nietGetoetst.length < metDoel.length
        ? `; het doel is niet te toetsen (te weinig kosten of geen ${nietGetoetst.some((r) => r.doel!.soort === "roas") ? "ROAS" : "conversies"}) bij ${namenLijst(nietGetoetst.map((r) => r.c.campaign_name), 3)}${netOnderZin}${netOnder.length + nietGetoetst.length < metDoel.length ? ", de rest haalt haar doel" : ""}`
        : `; of de doelen gehaald worden, is niet te toetsen (te weinig kosten of geen ${nietGetoetst.some((r) => r.doel!.soort === "roas") ? "ROAS" : "conversies"})`;
  return { score: "Goed", comments: `${delen.join(" ")} Elke campagne met kosten biedt op conversies${doelZin}.`, confidence: "high" };
}

/** Is het doel van deze campagne te toetsen: genoeg kosten (zoals doelGemist) en een ROAS of conversies? */
function doelToetsbaar(ctx: AccountContext, r: BiedRij): boolean {
  if (!r.doel) return false;
  const acc = vensterAccount(ctx);
  const accCpa = safeDiv(acc.kosten, acc.conversies);
  if (accCpa == null || r.kosten < accCpa * ROAS_MIN_KOSTEN_FACTOR) return false;
  return r.doel.soort === "roas" ? r.roasDoel != null : r.conversies > 0;
}

/**
 * #28: het Shopping-oordeel zelf (jury 17 december 2026: #28 verwees naar #11 en #11 naar #28, en geen van beide gaf een
 * oordeel). Over de actieve Shopping-campagnes met kosten in het venster. null zonder.
 */
function shoppingBiedOordeel(ctx: AccountContext): Oordeel | null {
  const b = biedRijen(ctx);
  const rijen = b.rijen.filter((r) => r.c.campaign_type === "SHOPPING");
  if (rijen.length === 0) return null;
  const kosten = rijen.reduce((s, r) => s + r.kosten, 0);
  const handmatig = rijen.filter((r) => HANDMATIG_OF_KLIKKEN.has(r.c.bidding_strategy));
  const aandeel = kosten > 0 ? handmatig.reduce((s, r) => s + r.kosten, 0) / kosten : 0;
  const genoemd = rijen.filter((r) => r.kosten >= kosten * 0.01).slice(0, 4);
  const rest = rijen.length - genoemd.length;
  const lijst = `${genoemd.map((r) => `${biedRijTekst(ctx, r, false)}, ${Math.round((r.kosten / kosten) * 100)}% van de Shopping-kosten`).join("; ")}${rest > 0 ? ` (+${rest} met minder kosten)` : ""}`;
  const roasBij = b.roasBron === "verkoop" && b.bereik ? ` (ROAS: verkoopwaarde in ${b.bereik})` : "";
  if (b.verkoopGemeten && aandeel > HANDMATIG_MAX_AANDEEL) {
    const grootste = handmatig[0];
    return { score: "Onvoldoende", comments: `Shopping in ${ctx.venster.kort}: ${Math.round(aandeel * 100)}% van de Shopping-kosten op handmatig bieden of Klikken maximaliseren, terwijl het account verkopen meet: ${lijst}${roasBij}. Voor '${grootste.c.campaign_name}': ${overstapAdvies(ctx, grootste)}.`, confidence: "high" };
  }
  if (handmatig.length > 0) return { score: "Voldoende", comments: `Shopping in ${ctx.venster.kort}: ${lijst}${roasBij}. ${Math.round(aandeel * 100)}% van de Shopping-kosten staat op handmatig bieden of Klikken maximaliseren${b.verkoopGemeten ? ": zet die over op een strategie op conversiewaarde zodra er genoeg verkopen zijn" : ""}.`, confidence: "medium" };
  return { score: "Goed", comments: `Shopping in ${ctx.venster.kort}: ${lijst}${roasBij}. Alle Shopping-kosten bieden op conversies.`, confidence: "medium" };
}

// ── PMax-assets (#25, #47, #48) ──

interface PmaxAssetStand {
  actievePmax: AccountContext["campaigns"];
  /** De assets van de nieuwste inventaris, alleen in actieve PMax-campagnes en ingeschakelde groepen. */
  assets: AccountContext["pmaxAssets"];
  /** De cijfers per assetgroep in het venster, alleen de actieve PMax-campagnes en ingeschakelde groepen. */
  groepen: AccountContext["assetGroups"];
  /** Assetgroepen (inventaris en venstercijfers samen, per id) in campagnes of groepen die niet meer aan staan. */
  groepenBuiten: number;
  /** Heeft de inventaris rijen (van welke campagne ook)? Zonder rijen weten we niet of de actieve PMax feed-only is. */
  inventarisBekend: boolean;
  /** Actieve PMax-campagnes zonder één asset in de inventaris (feed-only). */
  zonderAssets: AccountContext["campaigns"];
}

/**
 * Eén set voor #25, #47 en #48 (jury 17 december 2026): de lezer koos geen campagne en geen status, en telde groepen op
 * naam. Op een account met alleen feed-only PMax beoordeelde #25 de assets van gestopte campagnes ("2 groepen onder Google's
 * minimum"), terwijl #47 in hetzelfde rapport vier andere groepen telde; op een ander account werden drie groepen met de
 * naam "Asset Group 1" er één. Nu: de nieuwste inventaris (de sync zet hem onder de maand van de laatste sync), alleen
 * de PMax-campagnes die nu ingeschakeld zijn (op id, anders op naam) en groepen die niet gepauzeerd zijn, per id. Een rij
 * zonder campagne (van vóór migratie 135) telt mee: die is niet te plaatsen. Puur.
 */
function pmaxAssetStand(ctx: AccountContext): PmaxAssetStand {
  const actievePmax = actief(ctx).filter((c) => c.campaign_type === "PERFORMANCE_MAX");
  const ids = new Set(actievePmax.map((c) => String(c.campaign_id ?? "")).filter(Boolean));
  const namen = new Set(actievePmax.map((c) => c.campaign_name));
  const hoort = (r: { campaign_id?: string | null; campaign_name?: string | null }) => {
    const id = String(r.campaign_id ?? "");
    if (id && ids.size > 0) return ids.has(id);
    if (r.campaign_name) return namen.has(r.campaign_name);
    return true;
  };
  const groepAan = (st: string | null | undefined) => !st || String(st).toUpperCase() === "ENABLED";
  const nieuwste = ctx.pmaxAssets.reduce((m, r) => (String(r.month ?? "") > m ? String(r.month ?? "") : m), "");
  const inventaris = ctx.pmaxAssets.filter((r) => String(r.month ?? "") === nieuwste);
  const assets = inventaris.filter((r) => hoort(r) && groepAan(r.asset_group_status));
  const groepen = ctx.assetGroups.filter((r) => hoort(r) && groepAan(r.asset_group_status));
  const sleutel = (r: { asset_group_id?: string | null; asset_group_name: string; campaign_name?: string | null }) => String(r.asset_group_id ?? "") || `${r.campaign_name ?? ""}|${r.asset_group_name}`;
  const binnen = new Set([...assets, ...groepen].map(sleutel));
  const groepenBuiten = new Set([...inventaris, ...ctx.assetGroups].map(sleutel).filter((k) => !binnen.has(k))).size;
  const metAssets = new Set(assets.flatMap((r) => [String(r.campaign_id ?? ""), String(r.campaign_name ?? "")]).filter(Boolean));
  const zonderAssets = actievePmax.filter((c) => !metAssets.has(String(c.campaign_id ?? "")) && !metAssets.has(c.campaign_name));
  return { actievePmax, assets, groepen, groepenBuiten, inventarisBekend: inventaris.length > 0, zonderAssets };
}

/**
 * #25 en #48 vóór het oordeel: geen actieve PMax (n.v.t.), een mislukte bron of geen inventaris (niet beoordeeld), en
 * actieve PMax zonder één asset: "Niet van toepassing: alleen feed". null als er assets te beoordelen zijn.
 */
function assetVooraf(ctx: AccountContext, stand: PmaxAssetStand): Oordeel | null {
  if (stand.actievePmax.length === 0) return { score: "Niet van toepassing", comments: "Geen ingeschakelde PMax-campagnes in dit account (stand bij de laatste sync).", confidence: "high" };
  const bron = ctx.bronnen.pmaxAssets;
  if (bron && (bron.status === "mislukt" || bron.status === "niet_opgehaald")) return { score: "Niet beoordeeld", comments: bronFoutTekst([bron]), confidence: "low" };
  if (!stand.inventarisBekend) return { score: "Niet beoordeeld", comments: "Geen asset performance data beschikbaar.", confidence: "low" };
  if (stand.assets.length > 0) return null;
  const buiten = stand.groepenBuiten > 0 ? ` De assets van ${stand.groepenBuiten} assetgroep(en) in campagnes of groepen die niet meer aan staan, zijn niet beoordeeld.` : "";
  return {
    score: "Niet van toepassing",
    comments: `Niet van toepassing: alleen feed. De ${stand.actievePmax.length} actieve PMax-campagne(s) hebben geen tekst-, beeld- of videoassets in hun assetgroepen (feed-only): ${namenLijst(stand.actievePmax.map((c) => c.campaign_name), 3)}.${buiten}`,
    confidence: "high",
  };
}

/** De zinnen onder #25: feed-only campagnes naast campagnes met assets, logo niet gelezen, groepen buiten de set. */
function assetStandZinnen(stand: PmaxAssetStand, d: ReturnType<typeof analyseerAssetdekking>): string {
  const delen: string[] = [];
  if (stand.zonderAssets.length > 0) delen.push(`Zonder assets (alleen feed): ${namenLijst(stand.zonderAssets.map((c) => c.campaign_name), 3)}.`);
  const zonderLogo = d.groepen.filter((g) => g.nietGelezen.includes("LOGO")).length;
  if (zonderLogo > 0) delen.push(`Logo en bedrijfsnaam niet beoordeeld in ${zonderLogo} groep(en): met merkrichtlijnen staan die op campagneniveau, en die worden niet gelezen; een ontbrekend logo in de groep telt daarom niet als tekort.`);
  if (stand.groepenBuiten > 0) delen.push(`${stand.groepenBuiten} assetgroep(en) in campagnes of groepen die niet meer aan staan, niet meegeteld.`);
  return delen.join(" ");
}

/** #43 zonder de regio's: de locatietargeting (live) of de locatieoptie uit de metadata. */
function locatieBasis(ctx: AccountContext): Oordeel {
  if (ctx.locationTargets.length === 0) {
    // De locatieoptie staat in ads_campaign_metadata, ook zonder live lezing (review 12 december 2026).
    const optie = locatieOptie(ctx);
    if (optie) return optie;
    const bron = ctx.bronnen.locatietargeting;
    if (bron && (bron.status === "mislukt" || bron.status === "niet_opgehaald")) return { score: "Niet beoordeeld", comments: bronFoutTekst([bron]), confidence: "low" };
    return { score: "Niet beoordeeld", comments: "Geen locatietargeting opgehaald. Controleer handmatig.", confidence: "low" };
  }
  const locations = [...new Set(ctx.locationTargets.map((l) => l.location_name))];
  const campaignsWithTargets = [...new Set(ctx.locationTargets.map((l) => l.campaign_name))];
  return { score: "Goed", comments: `${campaignsWithTargets.length} campagne(s) met locatie targeting: ${locations.slice(0, 5).join(", ")}${locations.length > 5 ? ` (+${locations.length - 5} meer)` : ""}.`, confidence: "medium" };
}

/** #43 zonder live lezing: de locatieoptie van de actieve campagnes uit ads_campaign_metadata. null als die er niet is. */
function locatieOptie(ctx: AccountContext): Oordeel | null {
  const lopend = actief(ctx).filter((c) => c.geo_target_positive);
  if (lopend.length === 0) return null;
  const interesse = lopend.filter((c) => String(c.geo_target_positive).toUpperCase() === "PRESENCE_OR_INTEREST");
  const landen = [...new Set(ctx.geo.filter((g) => (Number(g.cost) || 0) > 0 && g.country_code).map((g) => String(g.country_code).toUpperCase()))].sort();
  const waar = landen.length > 0 ? ` Kosten in ${ctx.venster.kort} in: ${landen.slice(0, 6).join(", ")}${landen.length > 6 ? ` (+${landen.length - 6})` : ""}.` : "";
  const lijst = " Welke locaties precies getarget worden, is vandaag niet live gelezen.";
  if (interesse.length > 0) {
    const kop = `${interesse.length} van de ${lopend.length} actieve campagnes richten zich op mensen in OF geïnteresseerd in de locatie (PRESENCE_OR_INTEREST): ${namenLijst(interesse.map((c) => c.campaign_name), 3)}.`;
    // Alleen Onvoldoende als er ook kosten BUITEN het land vallen (jury 17 december 2026: "Onvoldoende/high" terwijl de eigen
    // tekst zei dat alle kosten in de VS vielen). Het land met de meeste kosten van die campagnes geldt als het doelland;
    // welke landen precies getarget worden, is niet live gelezen.
    const b = kostenBuitenHoofdland(ctx, interesse.map((c) => c.campaign_name));
    if (b && b.aandeel >= LOCATIE_BUITEN_MAX_AANDEEL) {
      return { score: "Onvoldoende", comments: `${kop} Van hun kosten in ${ctx.venster.kort} viel ${Math.round(b.aandeel * 100)}% (${bedrag(ctx, b.buiten)}) buiten ${b.hoofdland}, het land met de meeste kosten: ${namenLijst(b.landen.map(([l, k]) => `${l} ${bedrag(ctx, k)}`), 4)}. Zet ze op aanwezigheid (PRESENCE), tenzij die landen bewust getarget zijn.${lijst}`, confidence: "high" };
    }
    // Zonder landcijfers per campagne is het lek niet gemeten: dan blijft het oordeel van vóór de landtoets staan (review
    // 17 december 2026: niet gemeten telde als in orde).
    if (!b) {
      return { score: "Onvoldoende", comments: `${kop} Of er kosten buiten het doelgebied vallen, is niet te zien (geen landcijfers per campagne). Dan kunnen er klikken van buiten het gebied komen; zet ze op aanwezigheid (PRESENCE), tenzij interesse bewust is.${waar}${lijst}`, confidence: "medium" };
    }
    // De landcijfers zijn per land (geographic_view, aanwezigheid): een campagne op een regio binnen één land kan hier nooit
    // een lek tonen. Dus "op landniveau", met dat voorbehoud (review 17 december 2026).
    const toets = ` Van hun kosten in ${ctx.venster.kort} viel ${b.buiten > 0 ? `maar ${Math.round(b.aandeel * 100)}%` : "niets"} buiten ${b.hoofdland}: op landniveau geen lek. Richt een campagne op een regio binnen ${b.hoofdland}, dan is een lek binnen het land met deze cijfers niet te zien.`;
    return { score: "Voldoende", comments: `${kop}${toets} Aanwezigheid (PRESENCE) blijft de veiligste instelling; lage prioriteit.${waar}${lijst}`, confidence: "medium" };
  }
  return { score: "Goed", comments: `Alle ${lopend.length} actieve campagnes richten zich alleen op mensen in de locatie (PRESENCE).${waar}${lijst}`, confidence: "medium" };
}

/** Vanaf dit deel van de kosten buiten het hoofdland is PRESENCE_OR_INTEREST een lek (#43). */
const LOCATIE_BUITEN_MAX_AANDEEL = 0.05;

/**
 * #43: de kosten van deze campagnes in de venstermaand buiten het land met de meeste kosten (het "hoofdland"), per land.
 * null zonder landcijfers per campagne.
 */
function kostenBuitenHoofdland(ctx: AccountContext, campagnes: readonly string[]): { hoofdland: string; buiten: number; aandeel: number; landen: Array<[string, number]> } | null {
  const namen = new Set(campagnes);
  const per = new Map<string, number>();
  for (const g of ctx.geo) {
    if (!g.campaign_name || !namen.has(g.campaign_name) || !g.country_code) continue;
    const k = Number(g.cost) || 0;
    if (!(k > 0)) continue;
    const land = String(g.country_code).toUpperCase();
    per.set(land, (per.get(land) ?? 0) + k);
  }
  if (per.size === 0) return null;
  const rij = [...per.entries()].sort((a, b) => b[1] - a[1]);
  const totaal = rij.reduce((s2, [, k]) => s2 + k, 0);
  const buiten = totaal - rij[0][1];
  return { hoofdland: rij[0][0], buiten, aandeel: totaal > 0 ? buiten / totaal : 0, landen: rij.slice(1) };
}

/** Productcijfers per product (product_id, anders de titel), opgeteld over de campagnes van dat type. */
function productenPer(ctx: AccountContext, type?: "SHOPPING" | "PERFORMANCE_MAX") {
  const per = new Map<string, { cost: number; conversions: number }>();
  for (const p of ctx.products) {
    if (type && p.campaign_type !== type) continue;
    const sleutel = String(p.product_id || p.product_title);
    const t = per.get(sleutel) ?? { cost: 0, conversions: 0 };
    t.cost += Number(p.cost) || 0;
    t.conversions += Number(p.conversions) || 0;
    per.set(sleutel, t);
  }
  return [...per.values()].sort((a, b) => b.cost - a.cost);
}

/** Het aantal verschillende producten (niet rijen: één product in twee campagnes is één product). */
function productAantal(ctx: AccountContext, type?: "SHOPPING" | "PERFORMANCE_MAX"): number {
  return productenPer(ctx, type).length;
}

function evaluateProductPerformance(ctx: AccountContext, type: "SHOPPING" | "PERFORMANCE_MAX"): Oordeel {
  const producten = productenPer(ctx, type);
  if (producten.length === 0) {
    const campagnes = actief(ctx).filter((c) => c.campaign_type === type);
    if (campagnes.length > 0) return { score: "Niet beoordeeld", comments: `Geen productcijfers, terwijl er ${campagnes.length} actieve ${typeNaam(type)}-campagne(s) zijn: controleer de feed en de productsync.`, confidence: "low" };
    return { score: "Niet beoordeeld", comments: "Geen productdata beschikbaar.", confidence: "low" };
  }
  const totalCost = producten.reduce((s, p) => s + p.cost, 0);
  const top10Cost = producten.slice(0, 10).reduce((s, p) => s + p.cost, 0);
  const concentration = totalCost > 0 ? Math.round((top10Cost / totalCost) * 100) : 0;
  const zeroConv = producten.filter((p) => p.conversions === 0 && p.cost > 0);
  const wasteCost = zeroConv.reduce((s, p) => s + p.cost, 0);
  // Het bedrag voor de top 5 alleen over producten met bewijs (kosten van ~3x de CPA van het type bij nul conversies):
  // een staart van honderden producten met elk een paar euro is geen bewijs (review 11 december, I2/I3).
  // De CPA van het type uit de campagnecijfers, dezelfde als bij #18 en #30 (review 12 december 2026: #30 en #33 noemden twee
  // verschillende bedragen "de CPA van het type"). Zonder campagnecijfers die binnen de productcijfers, en dan heet hij zo.
  const totalConv = producten.reduce((s, p) => s + p.conversions, 0);
  // Tellen micro-acties mee in de kolom, dan is de CPA van het type een kost per winkelwagen of paginabezoek (jury 18 december
  // 2026: een drempel van 3x de kost per winkelwagen, terwijl de kost per aankoop bijna drie keer zo hoog lag). Dan de kosten per AANKOOP.
  const perAankoop = aankoopCpaVanType(ctx, type);
  const uitCampagnes = perAankoop ?? cpaVanType(ctx, type);
  const cpaType = uitCampagnes ?? safeDiv(totalCost, totalConv);
  const cpaNaam = perAankoop != null ? "de kosten per aankoop van het type (micro-acties niet meegeteld)" : uitCampagnes != null ? "de CPA van het type" : "de CPA binnen de productcijfers";
  const metBewijs = zeroConv.filter((p) => bewijsZonderOpbrengst({ kosten: p.cost, conversies: 0, referentieCpa: cpaType }, DREMPELS.bewijsMaxKans).oordeel === "bewijs");
  const bewijsKosten = metBewijs.reduce((s, p) => s + p.cost, 0);
  const drempel = cpaType != null ? cpaType * -Math.log(DREMPELS.bewijsMaxKans) : null;
  const comments = `${getal(producten.length)} producten (${typeNaam(type)}). Top 10 = ${concentration}% van de kosten. ${getal(zeroConv.length)} producten met kosten maar 0 conversies (${bedrag(ctx, wasteCost)}), waarvan ${getal(metBewijs.length)} met bewijs (${bedrag(ctx, bewijsKosten)}; ${cpaType != null && drempel != null ? `drempel ${bedrag(ctx, drempel)}: ${BEWIJS_FACTOR_NUL}x ${cpaNaam} (${bedrag(ctx, cpaType)})` : "geen CPA van het type"}).`;
  const geld = bewijsKosten > 0 ? { geld: { bedrag: bewijsKosten, actie: `${getal(metBewijs.length)} ${typeNaam(type)}-producten zonder conversie met bewijs lager bieden of uitsluiten (${bedrag(ctx, bewijsKosten)} in ${ctx.venster.kort})` } } : {};
  if (concentration > 80 && zeroConv.length > 10) return { score: "Onvoldoende", comments, confidence: "high", ...geld };
  if (zeroConv.length > 5) return { score: "Voldoende", comments, confidence: "medium", ...geld };
  return { score: "Goed", comments, confidence: "medium" };
}

// ── Main evaluation function ───────────────────────────────────────────────

/** Bronnen die een punt naast BRONNEN_PER_PUNT leest (niet in die lijst, want een mislukte lezing heeft een terugval). */
const EXTRA_BRONNEN: Record<number, readonly BronSleutel[]> = {
  12: ["campagneHistorie", "conversiePerActie", "pmaxZoektermen"],
  13: ["zoekwoordInventaris", "uitsluitingen", "zoektermen"],
  14: ["zoekwoordInventaris", "advertenties", "campagneMaand"],
  19: ["zoekwoordInventaris"],
  18: ["campagneMaand"],
  30: ["campagneMaand"],
  33: ["campagneMaand"],
  34: ["campagneHistorie", "doelgroepen"],
  35: ["doelgroepen", "campagneMaand", "doelgroeplijsten"],
  // Alleen de bronvermelding (onbruikbareBronnen leest BRONNEN_PER_PUNT, niet deze lijst): de uitsluitingen op PMax, met een
  // eigen status (review 18 december 2026).
  23: ["pmaxUitsluitingen"],
  40: ["campagneHistorie"],
  43: ["locatietargeting", "geo"],
  44: ["shoppingProducten", "producten", "conversiePerActie"],
  9: ["conversiePerActie"],
  50: ["conversiePerActie", "conversieacties"],
};

/**
 * De bronvermelding van een punt: wat er in deze run echt gelezen werd (bronnen.ts, bronnenVanPunt), niet de vaste lijst
 * uit template.ts (review 12 december 2026: "client_settings.conversion_actions" bij #9 en #10 voor een klant zonder rij in
 * client_settings). Een punt zonder bronnen in BRONNEN_PER_PUNT (zoals #41) houdt de lijst van het template.
 */
function bewijsBronnen(row: TemplateRow, ctx: AccountContext): string[] {
  if (!BRONNEN_PER_PUNT[row.id]) return row.dataSources;
  const vast: string[] = [];
  if ((row.id === 9 || row.id === 10) && ctx.instellingenMetActies) vast.push("client_settings.conversion_actions");
  if ((row.id === 11 || row.id === 12) && ctx.kpiTargets && Object.keys(ctx.kpiTargets).length > 0) vast.push("client_settings.kpi_targets");
  return bronnenVanPunt(row.id, ctx.bronnen, EXTRA_BRONNEN[row.id] ?? [], vast);
}

function evaluateRow(row: TemplateRow, ctx: AccountContext): AuditRowResult {
  if (row.supportStatus === "unsupported") {
    const nvt = toepasbaarheid[row.id]?.(ctx) ?? null;
    if (nvt) {
      return {
        templateId: row.id,
        section: row.section,
        controlPoint: row.controlPoint,
        impact: row.impact,
        complexity: row.complexity,
        score: "Niet van toepassing",
        comments: nvt,
        supportStatus: row.supportStatus,
        evidenceSources: row.dataSources,
        confidence: "medium",
        method: "deterministic",
      };
    }
    return {
      templateId: row.id,
      section: row.section,
      controlPoint: row.controlPoint,
      impact: row.impact,
      complexity: row.complexity,
      score: "Niet beoordeeld",
      comments: "Handmatige beoordeling vereist — geen geautomatiseerde data beschikbaar.",
      supportStatus: "unsupported",
      evidenceSources: [],
      confidence: "low",
      method: "unsupported",
    };
  }

  const evaluator = evaluators[row.id];
  if (evaluator) {
    let result: Oordeel = evaluator(ctx);
    // Rust het punt op een bron die mislukte of niet werd opgehaald, dan is het oordeel er geen:
    // "Niet beoordeeld" met de reden (bronnen.ts). Alleen "Niet van toepassing" blijft staan, en
    // alleen als de campagnes zelf er wel zijn (daar komt die NvT vandaan).
    const onbruikbaar = onbruikbareBronnen(row.id, ctx.bronnen);
    let bronFout: string | null = null;
    if (onbruikbaar.length > 0) {
      const campagnesOnbekend = onbruikbaar.some((b) => b.sleutel === "campagnes");
      if (result.score !== "Niet van toepassing" || campagnesOnbekend) {
        bronFout = bronFoutTekst(onbruikbaar);
        result = { score: "Niet beoordeeld", comments: bronFout, confidence: "low" };
      }
    }
    // Het venster hoort bij elk oordeel dat op een maandtabel rust. De meetcontrole noemt zijn
    // eigen twaalf maanden.
    const metVenster = !bronFout && row.id !== MEETCONTROLE_ID && puntGebruiktVenster(row.id) && result.score !== "Niet van toepassing";
    return {
      templateId: row.id,
      section: row.section,
      controlPoint: row.controlPoint,
      impact: row.impact,
      complexity: row.complexity,
      score: result.score,
      comments: metVenster ? `${result.comments} (Venster: ${ctx.venster.kort}.)` : result.comments,
      supportStatus: row.supportStatus,
      evidenceSources: bewijsBronnen(row, ctx),
      confidence: result.confidence,
      method: result.handmatig && !bronFout ? "manual" : "deterministic",
      ...(bronFout ? { bronFout } : {}),
      ...(!bronFout && result.geld && result.geld.bedrag > 0 && (result.score === "Onvoldoende" || result.score === "Voldoende")
        ? { geldwaarde: Math.round(result.geld.bedrag), actie: result.geld.actie } : {}),
      ...(!bronFout && result.kans && result.kans.hoog > 0 && result.score !== "Niet beoordeeld" && result.score !== "Niet van toepassing"
        ? { kans: { laag: Math.round(result.kans.laag), hoog: Math.round(result.kans.hoog), actie: result.kans.actie } } : {}),
    };
  }

  return {
    templateId: row.id,
    section: row.section,
    controlPoint: row.controlPoint,
    impact: row.impact,
    complexity: row.complexity,
    score: "Niet beoordeeld",
    comments: "Geen geautomatiseerde beoordeling voor dit punt — handmatige beoordeling aanbevolen.",
    supportStatus: row.supportStatus,
    evidenceSources: row.dataSources,
    confidence: "low",
    method: "manual",
  };
}

/** Venster, bronnen, volledigheid en kopregel van de run (types.ts, AuditRunContext). */
function runContext(ctx: AccountContext): AuditRunContext {
  const kern = misluktKern(ctx.bronnen);
  return {
    venster: { soort: ctx.venster.soort, label: ctx.venster.label, kort: ctx.venster.kort, van: ctx.venster.van, tot: ctx.venster.tot },
    bronnen: (Object.keys(BRONNEN) as BronSleutel[])
      .filter((s) => ctx.bronnen[s])
      .map((s) => {
        const b = ctx.bronnen[s]!;
        return { sleutel: s, label: bronLabel(s), status: b.status, ...(b.detail ? { detail: b.detail } : {}), kern: BRONNEN[s].kern };
      }),
    onvolledig: kern.length > 0,
    onvolledigReden: kern.length > 0
      ? `Kernbron mislukt: ${opsomming(kern.map((b) => (b.detail ? `${bronLabel(b.sleutel)} (${b.detail})` : bronLabel(b.sleutel))))}. Punten die daarop rusten staan op Niet beoordeeld; deze run voedt de wachtrij niet.`
      : null,
    kopregel: meetcontroleVan(ctx).kopregel,
    ...(ctx.liveInstellingen ? { liveInstellingen: ctx.liveInstellingen } : {}),
    ...(websiteRunContext(ctx.website) ? { website: websiteRunContext(ctx.website) } : {}),
  };
}

// ── Public API ─────────────────────────────────────────────────────────────

export async function runSecondOpinionAudit(
  supabase: SupabaseClient,
  clientId: string,
  mode: AuditMode,
  onPhase?: (phaseKey: "fetch_account_context" | "evaluate_checks" | "synthesize_findings", message?: string) => Promise<void>,
  opts: AuditOpties = {},
): Promise<Omit<SecondOpinionRun, "id" | "createdAt" | "pdfStoragePath" | "fileId">> {
  const template = getTemplateForMode(mode);
  await onPhase?.("fetch_account_context", "Auditcontext, benchmarks en accountdata ophalen...");
  const basisCtx = await loadAccountContext(supabase, clientId, opts);
  const ctx: AccountContext = {
    ...basisCtx,
    valuta: await leesKlantValuta(supabase, clientId),
    // De website-analyse (alleen lezen; een fout of een tabel zonder rij geeft "nog niet gemeten").
    website: opts.website !== undefined ? opts.website : await leesLaatsteWebsiteAudit(supabase, clientId, basisCtx.vandaag).catch(() => null),
  };

  await onPhase?.("evaluate_checks", `Auditchecks uitvoeren (${template.length} controlepunten)...`);
  const rows: AuditRowResult[] = template.map((row) => evaluateRow(row, ctx));
  // De volledigheid (lib/sync/volledigheid.ts, besluit eigenaar 11 december 2026): bij "Niet beoordeeld" de precieze
  // reden uit de tabellen (inhalen loopt, Google levert het niet, niet van toepassing, bewaarregel), zodat een
  // controlepunt nooit stil op ontbrekende data rust. Zonder Google-sync (demo) of bij een leesfout: ongewijzigd.
  const vol = await volledigheidVoorAnalyse(supabase, clientId, "second_opinion").catch(() => undefined);
  if (vol) {
    for (const r of rows) {
      if (r.score !== "Niet beoordeeld") continue;
      const reden = databasisRedenVoorBronnen(r.evidenceSources, vol.oordelen);
      if (reden) r.comments = `${r.comments} Databasis: ${reden}.`;
    }
  }
  await onPhase?.("synthesize_findings", "Sectiescores en auditconclusie samenstellen...");
  const sectionSummaries = calculateAllSummaries(rows);

  return {
    clientId,
    mode,
    status: "completed",
    completedAt: new Date().toISOString(),
    rows,
    sectionSummaries,
    error: null,
    context: runContext(ctx),
  };
}
