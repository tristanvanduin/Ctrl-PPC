import { NextRequest } from "next/server";
import { metWachtrijModusVoorVerzoek, vervolgNaRespons } from "@/lib/analysis/wachtrij-route";
import { maandstapControle, vastleggingUitVerzoek } from "@/lib/eval/vastlegging";
import {
  getSupabase,
  getOpenRouterKey,
  fetchClientContext,
  runStep,
  monthsAgo,
  fmt,
  type StepResult,
  saveAnalysisOutputSection,
} from "@/lib/analysis/helpers";
import type { Niveau } from "@/lib/analysis/model-registratie";
import {
  buildMonthlyStepPrompt,
  buildStepOutputJsonSchema,
  buildCheckpointJsonSchema,
} from "@/lib/prompts/sop-prompts";
import {
  MONTHLY_STEP7_ACTIONS_INSTRUCTION,
  MONTHLY_STEP7_CLASSIFICATION_INSTRUCTION,
  buildMonthlyCheckpointPrompt,
  feitenbladSectie,
  diagnoseSectie,
  verliestabelSectie,
  doelenMetAanname,
  onbekendDoelenBlok,
} from "@/lib/prompts/monthly-v2";
import { bouwFeitenblad, maandTekst } from "@/lib/analysis/maand-v3/feitenblad";
import { leesWebsiteFeitenOfNull } from "@/lib/website/invoer";
import { laadSyncStand } from "@/lib/analysis/maand-v3/sync-stand";
import {
  ac22Teksten, assetgroepenSectie, doelgroeplijstenSectie, eersteMaand, nietBeschikbaarMaarWelRijen, pmaxTermStand, pmaxZoektermenSectie, stilleKandidaten,
  stilleVerkoopacties, telDoelgroeplijsten,
} from "@/lib/analysis/maand-v3/data-die-er-is";
import { markeerGetargeteLijsten, pmaxKostenOverlap } from "@/lib/analysis/maand-v3/diagnose-feiten";
import { campagneStandRegel } from "@/lib/analysis/maand-v3/detectoren-sync-stand";
import { bronStandenVoorLezer, leesLaagStand } from "@/lib/sync/wekelijkse-laag";
import { accounttypeUitDiagnose, bewijsIds, isAutoApply, breukBevestigd, diagnoseRegels, koppelDiagnoses, sectorbenchmarkToegestaan, stelDiagnoses, verliestabelRegels } from "@/lib/analysis/maand-v3/diagnose";
import { breukZinGedragen, onbesprokenVerliesposten, pasDiagnosepoortToe, poortOordeel, type DiagnosePoortRapport } from "@/lib/analysis/maand-v3/diagnosepoort";
import { budgetKansBlokkades, kiesActies, modelveldenKlantFormat, naPiekUitDiagnoses, renderKlantFormat, STAP_NAAM_NL, STAPPEN_KOP, stapAlineas, waardeVerborgen, zonderDatabasis } from "@/lib/analysis/maand-v3/format";
import { isCodezinGeenData, klantlaagSchoon } from "@/lib/analysis/maand-v3/klantlaag";
import { opslagUitActietabel } from "@/lib/analysis/maand-v3/actie-opslag";
import { accountStandUit } from "@/lib/analysis/maand-v3/accountstand";
import { stapTekstVoorReden } from "@/lib/analysis/maand-v3/actieregels";
import { meetLichtenUit } from "@/lib/analysis/maand-v3/meting-lichten";
import { accountDagenUitCampagnes, lopendeMaandBlok, metStilstand, syncGroei, verkopenUit } from "@/lib/analysis/maand-v3/lopende-maand";
import { feitregelsVoorStap, vulVerwijzingenInUitvoer } from "@/lib/analysis/maand-v3/feit-render";
import { weekenInMaand, weekverdelingSectie } from "@/lib/analysis/maand-v3/weekverdeling";
import { weekCampagnes, weekCampagneSectie, WEEK_JAAR_DAGEN } from "@/lib/analysis/maand-v3/weekcampagnes";
import { breakEven, campagneMaandenUitRijen, herstructureringen, isOmgebouwd } from "@/lib/analysis/maand-v3/detectoren-rendement";
import { budgetRendementUit } from "@/lib/analysis/maand-v3/budgetlat";
import { eigenWijzigingen, evaluatiepuntOpDatum, negatievenNaFocus, RECENT_DAGEN } from "@/lib/analysis/maand-v3/recente-wijzigingen";
import { productKostenUit } from "@/lib/analysis/maand-aanbevelingen";
import { dagKostenUit, geenSchaalkansUit, margeVoorKansen } from "@/lib/analysis/maand-v3/kansen";
import { bouwKansen, kansenSectie } from "@/lib/analysis/maand-v3/kansen";
import { DREMPELS } from "@/lib/analysis/maand-v3/drempels";
import { addDays } from "@/lib/reporting-date";
import { beoordeelKern, cijferpoortSamenvatting, pasCijferpoortToe, stapAlsUitvoer, type StapPoortRapport } from "@/lib/analysis/maand-v3/cijferpoort";
import { notify } from "@/lib/notifications";
import { getAdapter, type ChannelAdapter } from "@/lib/analysis/channel-adapter";
import { metSopBestand } from "@/lib/analysis/sop-bestand";
import { googleAdsAdapter } from "@/lib/analysis/adapters/google-ads";
import "@/lib/analysis/adapters/meta-ads"; // registreert de Meta-adapter zodat getAdapter("meta_ads") resolvet
import { buildMetaAnalysisData, thirteenMonthStart } from "@/lib/meta/analysis-data";
import { buildMetaStepMessage, metaStepName } from "@/lib/meta/step-message";
import "@/lib/analysis/adapters/linkedin-ads"; // registreert de LinkedIn-adapter zodat getAdapter("linkedin_ads") resolvet
import { buildLinkedinAnalysisData } from "@/lib/linkedin/analysis-data";
import { buildLinkedinStepMessage, linkedinStepName } from "@/lib/linkedin/step-message";
import "@/lib/analysis/adapters/microsoft-ads"; // registreert de Microsoft-adapter zodat getAdapter("microsoft_ads") resolvet
import { buildMicrosoftAnalysisData, thirteenMonthStart as microsoftThirteenMonthStart } from "@/lib/microsoft/analysis-data";
import { buildMicrosoftStepMessage, microsoftStepName } from "@/lib/microsoft/step-message";
import { resolveTargets, targetActualsFromMonthly, buildConfiguredTargetsBlock, bureauVanKlant, type TargetRow } from "@/lib/analysis/o2-targets-cost";
import { recordGateObservations } from "@/lib/decision/gate-observations";
import { gewogenRankLostIs } from "@/lib/decision/quality-gates";
import type { GateInput } from "@/lib/decision/quality-gates";
import type { KeywordQsRow } from "@/lib/analysis/metric-cross-checks";
import { magSopDraaien } from "@/lib/tenancy/sop-dekking";
import { vereisKlantToegangUitBody, weigerDemoAnalyseZonderSessie } from "@/lib/auth/server";
import { controleerPlafond, schatSopRunKosten } from "@/lib/analysis/uitgavenplafond";
import { klantVanId } from "@/lib/tenancy/klanten";
import { buildGoalsSection, bepaalNormBron } from "@/lib/prompts/sop-prompts";
import type { LinkedInIcp } from "@/lib/linkedin/icp-fit";
import type { SupabaseClient } from "@supabase/supabase-js";
import "@/lib/analysis/adapters/google-ads"; // registreert de Google-adapter in de registry
import { aggregateAdGroups } from "@/lib/analysis/aggregate-adgroups";
import { computeAnalysisTargets, geenMaandtargetsTekst, klantJaardoelIngevoerd, maandtargetRegel, verwachtDezeMaandRegel } from "@/lib/analysis/compute-targets";
import { buildEnrichmentContext } from "@/lib/analysis/enrichment";
import {
  extractJson,
  FindingSchema,
  StepOutputSchema,
  normalizeEvidenceBasis,
  type StepOutput,
  type Finding,
  normaliseerDoelVeld,
  MAATSTAF_LABEL,
} from "@/lib/schema/analysis-schema";
import { sanitizeOutput } from "@/lib/analysis/sanitize";
import { computeComparisonFacts, formatComparisonFacts, computeCampaignMomFacts, computeAdGroupMomFacts, computeCampaignComparisonFacts, campagneTypeRijen } from "@/lib/analysis/comparison-facts";
import { formatSectorBenchmarkTabel, haalSectorBenchmarkRijen, sectorTabelMetLabelverwijzing } from "@/lib/analysis/expert-layers";
import { computeDataReliability, type DataReliabilityAssessment } from "@/lib/analysis/data-reliability";
import { channelGa4Context } from "@/lib/ga4/context";
import type { Ga4SupabaseLike } from "@/lib/ga4/data-access";
import { crossChannelContext } from "@/lib/analysis/cross-channel-context";
import { godViewContext } from "@/lib/analysis/god-view-context";
import { geoCloneContext } from "@/lib/analysis/geo-clone-context";
import { editieFeitenContext, formatEditieFeitenRapport, metEditieFeiten } from "@/lib/analysis/editie-feiten";
import { checkStepDataAvailability } from "@/lib/analysis/data-availability";
import type { StepDataAvailability } from "@/lib/analysis/data-availability";
import { checkDataFreshness } from "@/lib/sync/freshness";
import { datastandVoorKlant, datastandBlokkade } from "@/lib/sync/datastand";
import { kanaalMaandDataOntbreekt } from "@/lib/analysis/kanaal-datapoort";
import { canonicalizeFindings, clusterFindings, type CoverageDimension, type NormalizedFinding, type IssueCluster } from "@/lib/analysis/canonicalize";
import { enforceSopCoverage, deriveDimensionAvailabilityFromClusters } from "@/lib/analysis/coverage-enforcer";
import { aanbevelingenMetBronstap, buildStructuredMonthlyOutput, type ParsedStepOutput } from "@/lib/analysis/monthly-structured";
import { buildStep12AvailabilityInstruction, reconcileStep12Output } from "@/lib/analysis/stap12-beschikbaarheid";
import { persistMonthlyStructuredData, maandOpslagMelding, type MaandOpslag } from "@/lib/analysis/maand-opslag";
import { metValutateken, zetBedragtekensOm, zetBedragtekensOmDiep } from "@/lib/format/bedrag";
import { leesKlantValuta } from "@/lib/tenancy/klant-valuta";
import {
  accountRijenVoorVergelijking,
  buildPreparedContextRow,
  maandLabelVoorPrompt,
  savePreparedContext,
  type AnalysisPreparedContextRow,
  type MonthlyPreparedInputs,
} from "@/lib/analysis/monthly-prepared-context";
import {
  assessSearchTermAgainstProductContext,
  buildProductContext,
  productContextOmvang,
  PRODUCTCONTEXT_MIN_FRASEN,
  tekstLijst,
  type ProductTermAssessment,
  summarizeProductContext,
} from "@/lib/analysis/product-context";
import { syncMerchantProductSnapshots, type MerchantSyncResult } from "@/lib/api/merchant-products";
import { parseCheckpointOutput, type CheckpointOutput } from "@/lib/schema/monthly-pipeline-schema";
import { buildMonthlyQualityGate, dekkingsRegel, GEEN_DATA_MODEL, validateMonthlyAcceptance } from "@/lib/analysis/monthly-acceptance";
import { validateStepOutput, type StepValidationResult, type StepPurityRule } from "@/lib/analysis/step-validator";
import { buildCanonicalMetricMap, validateFindingClaims, type CanonicalMetricMap } from "@/lib/analysis/claim-consistency";
import {
  createProgressJob,
  markProgressCompleted,
  markProgressFailed,
  markProgressUitgesteld,
  updateProgressPhase,
} from "@/lib/progress/server";
import { gestartDoorUitVerzoek } from "@/lib/progress/gestart-door";
import type { GoogleAdsCredentials } from "@/lib/api/google-ads";
import { logger } from "@/lib/logger";
import { ruimVastgelopenRunsOp } from "@/lib/scheduler/vastgelopen-runs";
import { buildGeheugenMetTaken } from "@/lib/analysis/geheugen-grounding";
import { buildGoogleSignalsSection, type CampaignIsRow, type CampaignMonthlyRow, type KeywordMonthlyRow, type ChangeHistoryRow, type ScheduleRow, type NetworkMonthlyRow, type DeviceMonthlyRow, type SearchTermMonthlyLite, type NegativeKeywordRow } from "@/lib/analysis/signal-section";
import { today, analyseNu, dagBeginInAmsterdam } from "@/lib/reporting-date";
import { zonderHistorischBudget } from "@/lib/sync/budget-stand";
import { campagneStrategieen, markeerVerouderdeMeta, biedstrategieTabel, keurActie, gewijzigdNaPeriode, VERBODEN_ACTIEREGELS, W_FEIT_RESOURCES } from "@/lib/analysis/actiepoort";
import { nummerStapacties, nummerBevindingen, stapactieLijstVoorSynthese } from "@/lib/analysis/stapacties";
import { doelgroepDekking, doelgroepDekkingSectie, doelgroepRijenMetNaam } from "@/lib/analysis/doelgroep-dekking";
import { zonderTermenBovenCampagne } from "@/lib/sync/invarianten";
import { actieveTerugtest } from "@/lib/terugtest/actief";
import { leesPeildatum, leesMaxEuro, terugtestWeigering } from "@/lib/terugtest/peildatum";
import { vereisTerugtestToegang } from "@/lib/terugtest/toegang";
import { draaiTerugtest } from "@/lib/terugtest/run";
import { toPromptTable } from "@/lib/analysis/prompt-table";
// Maandkwaliteit (maandrun Meubelvoorbeeld.com, 8 december 2026): reeks en jaar op jaar uit de
// maandtabellen, voorberekende segmenten en rangordes, aanbevelingen uit de stapacties, keuring.
import { analyseerMaandreeks, campagnetypeYoy, formatMaandreeksSectie, zoekImpressiesYoyFractie, type MaandbronRij } from "@/lib/analysis/maandreeks";
import { verspillendeTermenInFocusmaand, campagnesPerTerm, termenZonderConversies, rangordeRegel, zoektermTabel, zoekwoordenGeaggregeerd, zoekwoordTabel, matchtypeVergelijking, schemaSamenvatting, formatSchemaSectie, formatSchemaSectieJaar, apparaatDrempelSectie, apparatenMetAdvies, schemaBlokkenMetAdvies, laadZoektermenMaanden, GEEN_WEEKDATA_INSTRUCTIE, GEEN_WEEKDATA_BEHALVE_CAMPAGNE, regioSectie, productenGeaggregeerd, productStaartRegels, advertentiesGeaggregeerd, advertentieStaartRegels, PRODUCT_KOLOMMEN, MAX_PRODUCT_RIJEN, MAX_PRODUCTRIJEN_ALLE } from "@/lib/analysis/maand-segmenten";
import { stap6ZonderData, shoppingKostenInMaand, ontbrekendeDimensies, ontbrekendUitVolledigheid, productOphalenMislukt, type Stap6Invoer } from "@/lib/analysis/maand-dekking";
import { poortVoorAnalyse, bewaakUitvoer, bewaakOpgeslagen, metExtraOordeel } from "@/lib/sync/volledigheid-lezen";
import { zoektermenVorigJaarOordeel } from "@/lib/sync/volledigheid";
import { zoektermenJaarOpJaar } from "@/lib/analysis/maand-v3/zoektermen-vorig-jaar";
import { leesUitsluitingenInCampagnes } from "@/lib/sync/uitsluitingen-opslag";
import { leesGoogleDagStand } from "@/lib/sync/google-dagen";
import { bouwSamenvatting, berekendBovenaan, nabewerkMaandrapport, keurMaandrapport, runTotalen, haalBreuktaalWeg, breuktaalWegMelding, breukInModelvelden, breukModelveldenMelding, geblokkeerdeTekst } from "@/lib/analysis/maandrapport";
import { momPerCampagne, kostenPerCampagneInMaand } from "@/lib/analysis/maand-logtoets";
import { alleRijen } from "@/lib/analysis/db-veilig";
import { afkappingBijLimiet, duursteRijen, laadAccountWeken, laadActieMaandenEerder, laadAdvertentiegroepenMaanden, laadAdvertentiesMaanden, laadCampagneDagen, laadNetwerkenMaanden, netwerkRijenVoorPrompt, laadApparatenAccount, laadApparatenCampagne, laadFeedKoppeling, laadRsaAssets, laadVideoPlaatsingen, laadConversieacties, laadProductenMaanden, laadProductLabels, laadUurschema, laadVerspillendeTermen, laadZoekwoordenMaanden, dekkingUitBlad, laadCampagnesMetDoelgroep, laadMerkUitsluitingen, VANGCAMPAGNE, MAX_PRODUCTRIJEN_RUW, productdataStand, uurschemaNietInPeriode, type Gelezen, type GelezenUurschema, laadActieRijenSinds, laadAssetgroepen } from "@/lib/analysis/maand-v3/bronnen-laden";
import { merkWoorden } from "@/lib/analysis/maand-v3/detector-catch";
import { codecijfersUitBlad } from "@/lib/analysis/maand-v3/stapzinnen";
import { apparatenPerCampagneSectie, feedKoppelingSectie, plaatsingenSectie, rsaAssetsSectie } from "@/lib/analysis/maand-v3/bronnen-blokken";
import { leesKlantfeiten } from "@/lib/memory/klantfeiten";
import { actieSoort, batchWekenVan, conversieactiesUitRijen } from "@/lib/analysis/maand-v3/detectoren-blok-c-data";
import type { Afkapping } from "@/lib/analysis/maand-v3/feitenblad";
import type { Niveau as FeitNiveau } from "@/lib/eval/cijfercontrole";
import { callLogMark, logCacheSummary } from "@/lib/analysis/openrouter-client";
import { googleToegangVoorKlant } from "@/lib/tenancy/credentials";
import { triggerCrossChannelSynthesisIfReady } from "@/lib/analysis/auto-cross-channel-trigger";
import { triggerPortfolioSynthesisIfReady } from "@/lib/analysis/auto-portfolio-synthesis-trigger";
import { laadUitsluitingenInventaris, type UitsluitingenInventaris } from "@/lib/analysis/uitsluitingen-telling";
import { rustigFoutAntwoord } from "@/lib/google-db/rustige-fout-server";
import { rustigeZin } from "@/lib/google-db/rustige-fout";

// Zonder dit valt de route terug op Vercel's platformdefault (veel korter dan wat deze route
// nodig heeft) en breekt Vercel de functie halverwege af met een platte foutpagina in plaats van
// JSON -- de client se `res.json()` struikelt dan over "An error occurred..." in plaats van een
// bruikbare foutmelding te tonen. 600s: live gemeten op demo-greentech (19 augustus 2026) duurde
// alleen de Google-hoofdanalyse al 4m44s-5m13s (284-313s) -- 300s liet dus al geen marge meer
// over, ook los van de cross-channel/cross-account-cascade die inmiddels via after() ontkoppeld
// is (zie hieronder). Sinds de upgrade naar Vercel Pro mag een functie in code tot 1800s; 600s is
// bewust ruim 2x de gemeten worst case, niet het maximum.
export const maxDuration = 600;

function normalizeText(value: string): string {
  return value
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function searchTermScopeKey(term: string, campaignName: string, adGroupName: string): string {
  return [
    normalizeText(term),
    normalizeText(campaignName),
    normalizeText(adGroupName),
  ].join("::");
}

function rewriteProtectedSearchTermCause(cause: string, assessment: ProductTermAssessment): string {
  const cleaned = cause
    .replace(/\boff[- ]?catalog\b/gi, "routing- of assortimentscheck nodig")
    .replace(/\birrelevant\b/gi, "niet bewezen als irrelevante term")
    .replace(/\bveilig uit te sluiten\b/gi, "eerst routing of landingspagina controleren");

  if (assessment.productContextStatus === "protected_relevant") {
    return `${cleaned}. Beschermde assortiment-term: bespreek routing, bieding, landingspagina of variantmatch in plaats van uitsluiting.`;
  }
  if (assessment.productContextStatus === "review_first") {
    return `${cleaned}. Productevidence is onvoldoende hard voor uitsluiting; review eerst routing, LP, feed en variantmatch.`;
  }
  return cleaned;
}

function applyStep5FindingTruth(
  findings: Finding[],
  assessments: Map<string, ProductTermAssessment>
): Finding[] {
  return findings.map((finding) => {
    if (finding.entity_type !== "searchterm") return finding;
    const key = searchTermScopeKey(
      finding.entity_name,
      finding.parent_campaign || "",
      finding.parent_adgroup || ""
    );
    const assessment = assessments.get(key);
    if (!assessment) return finding;

    const next: Finding = { ...finding };

    if (assessment.productContextStatus === "protected_relevant" || assessment.productContextStatus === "relevant") {
      next.issue_cluster = "search_term_waste";
      next.action_required = true;
      next.evidence_level = "inferred";
      next.confidence = assessment.matchConfidence;
      next.cause = rewriteProtectedSearchTermCause(next.cause || "Routing of intent mismatch", assessment);
    } else if (assessment.productContextStatus === "review_first") {
      next.issue_cluster = "search_term_waste";
      next.action_required = true;
      next.evidence_level = "inferred";
      next.confidence = "low";
      next.cause = rewriteProtectedSearchTermCause(next.cause || "Review productmatch en intent", assessment);
    } else if (assessment.exclusionSafety === "safe_to_exclude_modifier_only") {
      next.issue_cluster = "search_term_waste";
      next.action_required = true;
      next.evidence_level = "inferred";
      next.confidence = assessment.matchConfidence;
      next.cause = `${rewriteProtectedSearchTermCause(next.cause || "Modifier-level mismatch", assessment)} Alleen modifier- of sub-intentuitsluiting is hier verdedigbaar, niet de productstam.`;
    }

    return next;
  });
}

function buildFallbackStepOutput(rawOutput: string, stepNumber: number): ParsedStepOutput {
  return {
    stepNumber,
    stepName: "",
    narrative: rawOutput,
    log_entries: ["Step output degraded - parse fallback toegepast."],
    findings: [],
    status: "NIET OP SCHEMA",
    actions: [],
    step_conclusion: "Parse error - handmatige review nodig.",
    evidence_basis: "platform",
    rawOutput,
  };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function sanitizeStepNarrative(narrative: string): string {
  // F1: de opener-strip-regexes zijn verwijderd. Ze aten decimalen op ("(gem. 4.6)"
  // werd "4." waardoor het narratief begon met "6) ..."), wat de afgekapte stap-7
  // narratives veroorzaakte. De discipline-regel is nu de enige bron van waarheid:
  // het model schrijft geen recap, dus er valt niets te strippen.
  return narrative
    .replace(/^\s*\n+/, "")
    .trim();
}

function sanitizeStepLogEntry(entry: string): string {
  // F1: opener-strip-regexes verwijderd (ze aten decimalen); de discipline-regel voorkomt recaps.
  return entry.trim();
}

export function sanitizeStepActionText(stepNumber: number, action: string): string {
  let cleaned = action.trim();
  if (stepNumber === 2) {
    cleaned = cleaned
      .replace(/\bVoeg\s+(.+?)\s+toe als negatief zoekwoord/gi, "Plaats $1 als negatief zoekwoord")
      .replace(/\bom\s+(.+?)\s+te onderzoeken\b/gi, "voor een gecontroleerde validatie van $1")
      .replace(/\bonderzoe(?:k|kt|ken)\b/gi, "valideer")
      .replace(/\banalysee(?:r|rt|ren)\b/gi, "valideer")
      .replace(/\boptimalisee(?:r|rt|ren)\b/gi, "stuur concreet bij")
      .replace(/\bconsolidee(?:r|rt|ren)\b/gi, "bundel concreet")
      .replace(/\s+/g, " ")
      .trim();
  }
  return cleaned;
}

// F4 fase1: generieke no-data-fallback voor stappen met een optionele dimensie. Gebruikt
// hetzelfde bewijsvrije patroon als buildStep6NoDataFallback (leeg findings-array, één
// deterministische actie, status NIET OP SCHEMA) zodat validateStepOutput() elke variant
// hiervan hetzelfde beoordeelt als de al geteste stap-6-fallback.
export function buildStepNoDataFallback(input: {
  stepNumber: number;
  stepName: string;
  narrative: string;
  logEntry: string;
  actionText: string;
  actionImpact: string;
  stepConclusion: string;
}): ParsedStepOutput {
  return {
    stepNumber: input.stepNumber,
    stepName: input.stepName,
    narrative: input.narrative,
    log_entries: [input.logEntry],
    findings: [],
    status: "NIET OP SCHEMA",
    actions: [{
      actie: input.actionText,
      campagne: "Alle campagnes",
      deadline: "deze_week",
      verwachte_impact: input.actionImpact,
    }],
    step_conclusion: input.stepConclusion,
  };
}

// Stap 6 zonder productdata. De tekst stond hier vast ("data niet beschikbaar door ontbrekende
// Merchant Center koppeling", "Herstel Merchant Center koppeling") en werd in de maandrun van
// 8 december de klant aangerekend, terwijl er zes Shopping-campagnes draaiden met 16,6% van de spend
// en onze productsync de fout had. Nu uit de Shopping-spend: zie stap6ZonderData.
export function buildStep6NoDataFallback(invoer: Stap6Invoer = { shoppingKosten: 0, totaleKosten: 0 }): ParsedStepOutput {
  const tekst = stap6ZonderData(invoer);
  return {
    stepNumber: 6,
    stepName: "Product Performance",
    narrative: tekst.narrative,
    log_entries: tekst.log_entries,
    findings: [],
    status: "NIET OP SCHEMA",
    actions: [{
      actie: tekst.actie,
      campagne: tekst.campagne,
      deadline: "deze_week",
      verwachte_impact: tekst.verwachte_impact,
    }],
    step_conclusion: tekst.conclusie,
  };
}

export function buildCoverageDimensionAvailability(input: {
  campaignData: Record<string, unknown>[];
  campaignMetaData: Record<string, unknown>[];
  adgroupData: Record<string, unknown>[];
  isData: Record<string, unknown>[];
  searchData: Record<string, unknown>[];
  creativeData: Record<string, unknown>[];
  audienceData: Record<string, unknown>[];
  deviceData: Record<string, unknown>[];
  countryData: Record<string, unknown>[];
  networkData: Record<string, unknown>[];
  scheduleData: Record<string, unknown>[];
  enrichment: { dimensionProfile?: { dimensions: Map<string, { isAvailable?: boolean }> } | null };
  preparedContext?: AnalysisPreparedContextRow | null;
  /** Jury maandrun 19 december 2026, punt 8: de PMax-assetgroepen en -assets (stap 8) en de doelgroeplijsten (stap 9). */
  assetgroepData?: Record<string, unknown>[];
  doelgroeplijstData?: Record<string, unknown>[];
}): Partial<Record<CoverageDimension, boolean>> {
  const preparedCampaignFacts = input.preparedContext?.comparison_facts_campaigns ?? [];
  const preparedAdgroupFacts = input.preparedContext?.comparison_facts_adgroups ?? [];

  return {
    account: true,
    campaign: input.campaignData.length > 0 || input.campaignMetaData.length > 0 || preparedCampaignFacts.length > 0,
    adgroup: input.adgroupData.length > 0 || preparedAdgroupFacts.length > 0,
    competitor: input.isData.length > 0,
    search_term: input.searchData.length > 0,
    creative: input.creativeData.length > 0 || (input.assetgroepData?.length ?? 0) > 0,
    audience: input.audienceData.length > 0 || (input.doelgroeplijstData?.length ?? 0) > 0,
    device: input.deviceData.length > 0,
    geography: input.countryData.length > 0,
    network: input.networkData.length > 0,
    schedule: input.scheduleData.length > 0,
    pmax_product_asset_groups: Boolean(
      input.enrichment.dimensionProfile?.dimensions.get("product_performance")?.isAvailable
      || input.enrichment.dimensionProfile?.dimensions.get("asset_group_performance")?.isAvailable
    ),
    hypotheses_sprint_plan: true,
  };
}

const MONTHLY_ACCEPTANCE_FINDING_CAP = 30;

function findingPriorityScore(finding: NormalizedFinding): number {
  let score = 0;
  if (finding.action_required) score += 40;
  if (finding.severity === "critical") score += 30;
  else if (finding.severity === "high") score += 24;
  else if (finding.severity === "medium") score += 12;
  else if (finding.severity === "low") score += 4;
  else score += 2;
  if (finding.evidence_level === "deterministic") score += 10;
  else if (finding.evidence_level === "inferred") score += 6;
  if (finding.confidence === "high") score += 5;
  else if (finding.confidence === "medium") score += 3;
  score += Math.min(8, Math.abs(finding.change_pct ?? 0) / 20);
  if (finding.metric === "Data Availability") score -= 30;
  if (!finding.action_required && (finding.severity === "positive" || finding.severity === "low")) score -= 8;
  return score;
}

export function curateMonthlyStructuredFindings(findings: NormalizedFinding[]): NormalizedFinding[] {
  const withoutMetaAvailability = findings.filter((finding) => finding.metric !== "Data Availability");
  if (withoutMetaAvailability.length <= MONTHLY_ACCEPTANCE_FINDING_CAP) return withoutMetaAvailability;

  const groups = new Map<string, NormalizedFinding[]>();
  for (const finding of withoutMetaAvailability) {
    const key = `${finding.cluster_family}:::${finding.entity_identity_key}`;
    const existing = groups.get(key) || [];
    existing.push(finding);
    groups.set(key, existing);
  }

  const trimmed: NormalizedFinding[] = [];
  for (const group of groups.values()) {
    const sorted = [...group].sort((a, b) => findingPriorityScore(b) - findingPriorityScore(a));
    const groupCap = sorted.some((finding) => finding.action_required && ["critical", "high"].includes(finding.severity)) ? 2 : 1;
    trimmed.push(...sorted.slice(0, groupCap));
  }

  const sortedTrimmed = trimmed.sort((a, b) => findingPriorityScore(b) - findingPriorityScore(a));
  return sortedTrimmed.slice(0, MONTHLY_ACCEPTANCE_FINDING_CAP);
}

export function shouldRepairStep12Runtime(step: StepResult, validation: StepValidationResult): boolean {
  if (step.stepNumber !== 12) return false;
  const trimmedOutput = step.output.trim();
  return trimmedOutput.length === 0 || validation.errors.includes("Geen JSON-object gevonden in step output");
}

export function buildStep12RepairUserMessage(message: string, runningContext: string, promptNote?: string): string {
  return `${message}

## Herstelinstructie Step 12
De vorige output voor stap 12 was leeg of niet parsebaar. Antwoord nu met EXACT één JSON-object conform het afgesproken schema.
- Geen markdown code fence
- Geen toelichting buiten JSON
- Noem checkout niet als er geen checkout-data in de invoer staat
- Laat schedule en network findings staan als daar data voor is

## Data beschikbaarheid voor deze stap
${promptNote || "Geen extra data-opmerking."}

## Running context uit laatste checkpoint
${runningContext}`;
}

const HEAVY_WARNING_MATCHERS = [
  "Wiskundige inconsistentie",
  "Verwacht 3 findings",
  "Narratief bevat geen concrete cijfers",
  // AC-08 (logformat) is sinds de review van fase A geen zware waarschuwing meer (#50): samen met
  // "Verwacht 3 findings" gaf hij een betaalde herstelronde die naar de skeletfrase duwde.
  "Claim-consistentie",
  "Wereldkennis",
  // Gevonden op twee onafhankelijke live Meta/LinkedIn-runs (19 augustus 2026): "gedegradeerd of
  // nested JSON" + "Verwacht 3 findings" komen structureel SAMEN voor, op bijna elke pijler-stap.
  // "Verwacht 3 findings" alleen was al zwaar genoeg, maar "gedegradeerd of nested JSON" stond er
  // niet bij -- dus die combinatie haalde maar 1 zware waarschuwing, net onder de >=2-drempel van
  // shouldRepairStep(), en repareerde zichzelf dus NOOIT ondanks dat het repair-mechanisme allang
  // bestaat en al bewezen werkt (zie de Google-7B-fout die in run 2 wel echt repareerde). Dit is
  // geen prompt- of schemawijziging: het bestaande "verplicht output format" is al zo strikt als
  // tekst kan zijn ("EXACT 3 items"), het model volgt het soms gewoon niet op -- precies waarvoor
  // deze reparatielaag bestaat. Dit dicht alleen het gat waardoor hij niet aansloeg.
  "gedegradeerd of nested JSON",
];

export function countHeavyWarnings(validation: StepValidationResult): number {
  return validation.warnings.filter((warning) => HEAVY_WARNING_MATCHERS.some((matcher) => warning.includes(matcher))).length;
}

// F3 4a: generieke repair-trigger. True bij een error, of bij minimaal twee zware warnings.
// errorsOnly forceert (na de kostenrem) repair alleen nog op errors.
export function shouldRepairStep(validation: StepValidationResult, errorsOnly: boolean): boolean {
  if (validation.errors.length > 0) return true;
  if (errorsOnly) return false;
  return countHeavyWarnings(validation) >= 2;
}

export function buildStepRepairUserMessage(
  message: string,
  validation: StepValidationResult,
  runningContext: string,
  promptNote?: string
): string {
  const feedbackLines = [...validation.errors, ...validation.warnings].slice(0, 12);
  return `${message}

## REPAIR FEEDBACK
Je vorige output is afgekeurd. Los exact deze punten op en lever opnieuw volledig JSON:
${feedbackLines.map((line) => `- ${line}`).join("\n")}

## Data beschikbaarheid voor deze stap
${promptNote || "Geen extra data-opmerking."}

## Running context uit laatste checkpoint
${runningContext}`;
}

type StepAttempt = { step: StepResult; parsed: ParsedStepOutput; validation: StepValidationResult };

// F3 4a: kies het beste van origineel en repair (minste errors, dan minste zware warnings).
// Bij gelijke kwaliteit houdt dit het origineel, zodat een repair het nooit slechter maakt.
export function pickBetterStepAttempt(original: StepAttempt, repaired: StepAttempt): StepAttempt {
  if (repaired.validation.errors.length !== original.validation.errors.length) {
    return repaired.validation.errors.length < original.validation.errors.length ? repaired : original;
  }
  const repairedHeavy = countHeavyWarnings(repaired.validation);
  const originalHeavy = countHeavyWarnings(original.validation);
  if (repairedHeavy !== originalHeavy) {
    return repairedHeavy < originalHeavy ? repaired : original;
  }
  return original;
}

function collectJsonCandidates(value: unknown, depth = 0, seen = new Set<unknown>()): unknown[] {
  if (value == null || depth > 4 || seen.has(value)) return [];
  seen.add(value);

  const candidates: unknown[] = [value];
  if (typeof value === "string") {
    const extracted = extractJson(value);
    if (extracted && extracted !== value) candidates.push(extracted);
    try {
      candidates.push(JSON.parse(value));
    } catch {}
    return candidates;
  }

  if (Array.isArray(value)) {
    for (const item of value) candidates.push(...collectJsonCandidates(item, depth + 1, seen));
    return candidates;
  }

  if (isRecord(value)) {
    for (const key of ["output", "result", "data", "content", "payload", "response", "message"]) {
      if (key in value) candidates.push(...collectJsonCandidates(value[key], depth + 1, seen));
    }
    for (const nested of Object.values(value)) {
      candidates.push(...collectJsonCandidates(nested, depth + 1, seen));
    }
  }

  return candidates;
}

function coerceSafeString(value: unknown, fallback: string): string {
  return typeof value === "string" && value.trim() ? value.trim() : fallback;
}

function coerceSafeStringArray(value: unknown, fallback: string[] = []): string[] {
  if (!Array.isArray(value)) return fallback;
  const strings = value.filter((item): item is string => typeof item === "string").map((item) => item.trim()).filter(Boolean);
  return strings.length > 0 ? strings : fallback;
}

function coerceSafeStepPayload(candidate: unknown, stepNumber: number): StepOutput | null {
  const direct = StepOutputSchema.safeParse(candidate);
  if (direct.success) {
    return {
      ...direct.data,
      top_3_findings: direct.data.top_3_findings.map((finding) => ({ ...finding, step: stepNumber })),
    };
  }

  if (!isRecord(candidate)) return null;

  const nestedCandidates = collectJsonCandidates(candidate);
  for (const nested of nestedCandidates) {
    if (nested === candidate) continue;
    const nestedDirect = StepOutputSchema.safeParse(nested);
    if (nestedDirect.success) {
      return {
        ...nestedDirect.data,
        top_3_findings: nestedDirect.data.top_3_findings.map((finding) => ({ ...finding, step: stepNumber })),
      };
    }
  }

  const narrative = coerceSafeString(
    candidate.narrative,
    coerceSafeString(candidate.summary, coerceSafeString(candidate.analysis, "Step-output gedegradeerd: narratief onvolledig beschikbaar."))
  );
  const logEntries = coerceSafeStringArray(candidate.log_entries, ["Degraded parse fallback toegepast."]);
  const stepConclusion = coerceSafeString(candidate.step_conclusion, "Step-output gedegradeerd; handmatige review nodig.");
  const findings = Array.isArray(candidate.top_3_findings)
    ? candidate.top_3_findings
        .map((item) => FindingSchema.safeParse(item))
        .filter((result): result is { success: true; data: Finding } => result.success)
        .map((result) => ({ ...result.data, step: stepNumber }))
        .slice(0, 3)
    : [];
  const actions = Array.isArray(candidate.actions)
    ? candidate.actions
        .filter((item): item is Record<string, unknown> => isRecord(item))
        .map((item) => ({
          actie: coerceSafeString(item.actie, ""),
          campagne: typeof item.campagne === "string" ? item.campagne : null,
          deadline: (["direct", "deze_week", "volgende_week", "deze_maand"].includes(String(item.deadline)) ? item.deadline : "deze_week") as "direct" | "deze_week" | "volgende_week" | "deze_maand",
          verwachte_impact: coerceSafeString(item.verwachte_impact, ""),
        }))
        .filter((item) => item.actie.length >= 5 && item.verwachte_impact.length >= 5)
        .slice(0, 2)
    : [];

  return {
    narrative,
    log_entries: logEntries,
    top_3_findings: findings.length > 0 ? findings : [{
      step: stepNumber,
      issue_cluster: "uncategorized",
      entity_type: "account",
      entity_name: "Account",
      metric: "Parse Reliability",
      current_value: null,
      previous_value: null,
      change_pct: null,
      severity: "low",
      insight_type: "risk",
      is_seasonal: false,
      is_structural: false,
      cause: "Step-output was gedeeltelijk corrupt en is gedegradeerd gesalvaged.",
      action_required: false,
      evidence_level: "unknown",
      confidence: "low",
      benchmark_type: undefined,
    }],
    status: "NIET OP SCHEMA",
    actions,
    step_conclusion: stepConclusion,
    evidence_basis: normalizeEvidenceBasis(candidate.evidence_basis),
  };
}

export function salvageStructuredStepOutput(rawOutput: string, stepNumber: number): { output: StepOutput | null; degraded: boolean } {
  const seedCandidates: unknown[] = [];
  const extracted = extractJson(rawOutput);
  if (extracted) seedCandidates.push(extracted);
  seedCandidates.push(rawOutput);

  for (const seed of seedCandidates) {
    for (const candidate of collectJsonCandidates(seed)) {
      const parsedValue = typeof candidate === "string"
        ? (() => { try { return JSON.parse(candidate); } catch { return candidate; } })()
        : candidate;
      const safe = coerceSafeStepPayload(parsedValue, stepNumber);
      if (!safe) continue;
      const direct = StepOutputSchema.safeParse(parsedValue);
      return { output: safe, degraded: !direct.success };
    }
  }

  return { output: null, degraded: true };
}

export function parseStructuredStepOutput(
  step: StepResult,
  priorStepConclusion?: string,
  stepAvailability?: StepDataAvailability | null,
  canonicalMap?: CanonicalMetricMap,
  liveTerms?: string[],
  channelValidation?: { purityRules?: Partial<Record<number, StepPurityRule>>; logFormatSkeletons?: Record<number, RegExp[]>; tijdsclaimsZonderBron?: readonly RegExp[] }
): { parsed: ParsedStepOutput; validation: StepValidationResult } {
  const salvaged = salvageStructuredStepOutput(step.output, step.stepNumber);
  if (!salvaged.output) {
    return {
      parsed: { ...buildFallbackStepOutput(step.output, step.stepNumber), stepName: step.stepName },
      validation: {
        stepNumber: step.stepNumber,
        valid: false,
        warnings: [],
        errors: ["Geen JSON-object gevonden in step output"],
      },
    };
  }

  try {
    const normalized: StepOutput = salvaged.output;
    // Bewijs-basis van deze stapconclusie, deterministisch genormaliseerd: gaf de stap niets
    // (of iets ongeldigs) mee, dan wordt het "platform" — nooit een ongefundeerde GA4-claim.
    const evidenceBasis = normalizeEvidenceBasis(normalized.evidence_basis);
    const parsedStep: ParsedStepOutput = {
      stepNumber: step.stepNumber,
      stepName: step.stepName,
      narrative: sanitizeStepNarrative(normalized.narrative),
      log_entries: normalized.log_entries
        .map((entry) => sanitizeStepLogEntry(entry))
        .filter((entry) => entry.length > 0),
      findings: normalized.top_3_findings,
      status: normalized.status,
      actions: normalized.actions.map((action) => ({
        ...action,
        actie: sanitizeStepActionText(step.stepNumber, action.actie),
      })),
      step_conclusion: normalized.step_conclusion,
      evidence_basis: evidenceBasis,
      rawOutput: step.output,
    };
    const reconciledStep = step.stepNumber === 12
      ? reconcileStep12Output(parsedStep, stepAvailability)
      : parsedStep;
    const validationPayload: StepOutput = {
      narrative: reconciledStep.narrative,
      log_entries: reconciledStep.log_entries,
      top_3_findings: reconciledStep.findings,
      status: reconciledStep.status,
      actions: reconciledStep.actions,
      step_conclusion: reconciledStep.step_conclusion,
      evidence_basis: reconciledStep.evidence_basis,
    };
    const scopedValidation = validateStepOutput(step.stepNumber, validationPayload, priorStepConclusion, { availability: stepAvailability, liveTerms, purityRules: channelValidation?.purityRules, logFormatSkeletons: channelValidation?.logFormatSkeletons, tijdsclaimsZonderBron: channelValidation?.tijdsclaimsZonderBron });
    const claimWarnings = canonicalMap
      ? validateFindingClaims(step.stepNumber, reconciledStep.findings, canonicalMap).map((issue) => issue.message)
      : [];
    const baseWarnings = salvaged.degraded
      ? ["Step-output was gedegradeerd of nested JSON; parse salvage toegepast.", ...scopedValidation.warnings]
      : scopedValidation.warnings;
    return {
      parsed: reconciledStep,
      validation: { ...scopedValidation, warnings: [...baseWarnings, ...claimWarnings] },
    };
  } catch (error) {
    return {
      parsed: { ...buildFallbackStepOutput(step.output, step.stepNumber), stepName: step.stepName },
      validation: {
        stepNumber: step.stepNumber,
        valid: false,
        warnings: [],
        errors: [`JSON parse failed: ${error instanceof Error ? error.message : "onbekende fout"}`],
      },
    };
  }
}

function severityScore(severity: Finding["severity"]): number {
  switch (severity) {
    case "critical":
      return 5;
    case "high":
      return 4;
    case "medium":
      return 3;
    case "low":
      return 2;
    case "positive":
      return 1;
  }
}

function mergeParsedStepOutputs(parts: ParsedStepOutput[], stepNumber: number, stepName: string): ParsedStepOutput {
  const findingsByKey = new Map<string, Finding>();
  for (const part of parts) {
    for (const finding of part.findings) {
      const key = `${finding.entity_name}::${finding.metric}`;
      const existing = findingsByKey.get(key);
      if (!existing || severityScore(finding.severity) > severityScore(existing.severity)) {
        findingsByKey.set(key, { ...finding, step: stepNumber });
      }
    }
  }

  const mergedFindings = Array.from(findingsByKey.values())
    .sort((a, b) => severityScore(b.severity) - severityScore(a.severity) || Math.abs(b.change_pct ?? 0) - Math.abs(a.change_pct ?? 0))
    .slice(0, 3);

  const mergedActions = parts
    .flatMap((part) => part.actions)
    .map((action) => ({
      ...action,
      deadline: (["direct", "deze_week", "volgende_week", "deze_maand"].includes(action.deadline)
        ? action.deadline
        : "deze_week") as "direct" | "deze_week" | "volgende_week" | "deze_maand",
    }))
    .slice(0, 2);

  const statusRank = { "KRITIEK": 3, "NIET OP SCHEMA": 2, "OP SCHEMA": 1 } as const;
  const mergedStatus = parts
    .map((part) => part.status)
    .sort((a, b) => statusRank[b] - statusRank[a])[0] ?? "OP SCHEMA";

  const stepConclusion = parts[parts.length - 1]?.step_conclusion
    || parts[0]?.step_conclusion
    || "Samengevoegde stapconclusie ontbreekt.";
  // De basis volgt de laatste (definitieve) deelconclusie; deterministisch genormaliseerd.
  const stepEvidenceBasis = normalizeEvidenceBasis(
    parts[parts.length - 1]?.evidence_basis ?? parts[0]?.evidence_basis
  );

  return {
    stepNumber,
    stepName,
    narrative: parts.length > 1
      ? parts[parts.length - 1].narrative.trim()
      : parts[0]?.narrative.trim() || "",
    log_entries: [
      ...(parts.length > 1 ? [`Classificatie (7A): ${parts[0]?.step_conclusion || "geen classificatieconclusie beschikbaar."}`] : []),
      ...parts.flatMap((part) => part.log_entries),
    ],
    findings: mergedFindings,
    status: mergedStatus,
    actions: mergedActions,
    step_conclusion: stepConclusion,
    evidence_basis: stepEvidenceBasis,
    rawOutput: JSON.stringify({
      narrative: parts.map((part) => part.narrative),
      log_entries: parts.flatMap((part) => part.log_entries),
      top_3_findings: mergedFindings,
      status: mergedStatus,
      actions: mergedActions,
      step_conclusion: stepConclusion,
    }),
  };
}

interface AssessedSearchTermRow {
  term: string;
  campaign: string;
  adGroup: string;
  clicks: number;
  cost: number;
  conversions: number;
  assessment: ProductTermAssessment;
}

// ── Route handler ───────────────────────────────────────────────────────────

// M2/L2-parity: de synthese- en kwaliteitslaag die het Google-pad al draaide, nu gedeeld voor
// Meta en LinkedIn — structured_monthly_v2 (thread-synthese → hypotheses-workflow), het
// acceptance-rapport en de quality-gate. Meta/LinkedIn draaien (nog) zonder checkpoints en zonder
// per-stap step-validations, dus die gaan als leeg mee; de coverage-, aanbevelings- en taak-
// criteria van het acceptance-rapport blijven volledig van kracht, net als bij Google.
// Het wegschrijven naar sop_insights/sop_recommendations/sop_tasks staat sinds 11 december 2026 in
// lib/analysis/maand-opslag.ts (persistMonthlyStructuredData), met de afronding van de ICE-delen,
// de controle van elke insert en het samenvoegen van taken met dezelfde handeling.

// F5 fase1.4: Meta's en LinkedIn's prepared-facts-lagen zetten voor sommige stappen al
// `{ available: false, note: "..." }` als de onderliggende data ontbreekt (bv. Meta stap 5
// zonder vision-data, LinkedIn stap 5 zonder demografie, stap 8 zonder campagne-metadata) --
// maar de generieke stap-lus negeerde dat signaal en riep de LLM toch aan met een lege
// datatabel. Deze check hergebruikt het bestaande signaal i.p.v. per stap nieuwe detectielogica
// te bouwen.
function isChannelStepFactsUnavailable(facts: unknown): { unavailable: boolean; note: string } {
  if (facts != null && typeof facts === "object" && "available" in (facts as Record<string, unknown>)) {
    const obj = facts as Record<string, unknown>;
    if (obj.available === false) {
      return { unavailable: true, note: typeof obj.note === "string" ? obj.note : "Data niet beschikbaar voor deze stap." };
    }
  }
  return { unavailable: false, note: "" };
}

// Het schema van de Google-checkpoints (runCheckpoint, verderop). Meta, LinkedIn en Microsoft
// hadden een eigen consolidatie-checkpoint; die is weg (zie finalizeChannelMonthlySynthesis).
// F5 fase3 (19 aug 2026, live getest): de gedeelde stapopties dragen via de aanroeper hun eigen
// jsonSchema mee ("monthly_step_output", voor narrative/top_3_findings/etc.) -- die schema-vorm
// is fundamenteel onverenigbaar met wat een checkpoint teruggeeft (consolidated_findings/
// primary_thread/running_context). Zonder expliciete override hierbeneden dwingt strict:true de
// checkpoint-call naar de VERKEERDE vorm af, waardoor parseCheckpointOutput altijd faalt (alle
// checkpoint-velden "undefined") -- niet een incidentele modelfout maar een gegarandeerde mismatch.
const CHECKPOINT_JSON_SCHEMA = { name: "monthly_checkpoint_output", schema: buildCheckpointJsonSchema() };

// Geexporteerd voor lib/analysis/__kanaalcheckpoint_test.ts, die hem met een nep-database draait.
/**
 * Het antwoord als de deliverable wel, maar de bevindingen, aanbevelingen en taken NIET in de
 * tabellen staan. Tot 11 december 2026 ging de run dan door als "gereed" (de insert-fout werd niet
 * gelezen) en stonden er voor de maandcadansen 0 aanbevelingen in de database. Nu: de job op
 * mislukt met de reden, partialOutputExists (de stap-uitvoer en de deliverable staan er wel), en
 * een 502, net als de korte cadans (lib/analysis/run-afronding.ts). Geen cross-channel-synthese.
 */
async function opslagMisluktAntwoord(supabase: SupabaseClient, opts: { jobId: string; analysisDate: string; sopType: string; opslag: MaandOpslag }): Promise<Response> {
  const melding = maandOpslagMelding(opts.opslag);
  await markProgressFailed(supabase, {
    jobId: opts.jobId,
    errorMessage: melding,
    metadata: { analysis_date: opts.analysisDate, sop_type: opts.sopType, structured_saved: false, opslag: opts.opslag },
    partialOutputExists: true,
  });
  return Response.json({ ok: false, jobId: opts.jobId, analysisDate: opts.analysisDate, sopType: opts.sopType, error: melding, opslag: opts.opslag }, { status: 502 });
}

export async function finalizeChannelMonthlySynthesis(opts: {
  supabase: SupabaseClient;
  adapter: ChannelAdapter;
  clientId: string;
  periodStart: string;
  periodEnd: string;
  analysisDate: string;
  parsedSteps: ParsedStepOutput[];
  allSteps: StepResult[];
  canonical: ReturnType<typeof canonicalizeFindings>;
  curatedFindings: NormalizedFinding[];
  curatedClusters: IssueCluster[];
  conclusionText: string;
  // F5 fase1.2: Meta/LinkedIn/Microsoft geven hun echte per-stap validaties door i.p.v. een
  // hardcoded [] -- anders had de acceptance-check voor deze kanalen geen tanden.
  stepValidations?: StepValidationResult[];
  // Geen van de kanaalpaden geeft dit nog mee: Meta, LinkedIn en Microsoft draaien geen checkpoint
  // meer. Het blijft een invoer zodat de test de oude configuratie (1 van 1) naast de nieuwe kan
  // leggen en kan laten zien dat alleen AC-11 verschilt.
  checkpointsRun?: number;
}) {
  const { supabase, adapter, clientId, periodStart, periodEnd, analysisDate, parsedSteps, allSteps, canonical, curatedFindings, curatedClusters, conclusionText, stepValidations = [], checkpointsRun = 0 } = opts;
  const model = allSteps[0]?.model ?? "unknown";
  // Stopgap voor Meta/LinkedIn: zie deriveDimensionAvailabilityFromClusters() in
  // lib/analysis/coverage-enforcer.ts voor de volledige uitleg. Een lege {} liet ELKE dimensie
  // altijd op "data_unavailable" staan, ook als er wel degelijk clusters op die dimensie waren
  // gevonden (bv. "account": data_unavailable met findings_surfaced: 7) -- actief misleidend.
  const enforcedCoverage = enforceSopCoverage(curatedClusters, deriveDimensionAvailabilityFromClusters(curatedClusters));
  const structured = buildStructuredMonthlyOutput({
    parsedSteps,
    findings: curatedFindings,
    clusters: curatedClusters,
    coverage: enforcedCoverage.coverage,
    conclusionText,
  });
  const narrativeSteps: StepResult[] = parsedSteps.map((step) => {
    const raw = allSteps.find((s) => s.stepNumber === step.stepNumber);
    return {
      stepNumber: step.stepNumber, stepName: step.stepName, output: step.narrative,
      model: raw?.model ?? model, tokensUsed: raw?.tokensUsed ?? 0, saved: false,
      latencyMs: raw?.latencyMs ?? 0, retries: raw?.retries ?? 0,
    };
  });
  // Stappen zonder data staan bovenaan de uitvoer, met naam (AC-19 eist het).
  const dekking = dekkingsRegel(narrativeSteps);
  if (dekking) structured.deliverable_markdown = `${dekking}\n\n${structured.deliverable_markdown}`;
  const acceptanceReport = validateMonthlyAcceptance({
    stepCount: adapter.stepCount,
    expectedStepNumbers: adapter.expectedStepNumbers,
    expectedCheckpointCount: adapter.expectedCheckpointCount ?? 0,
    deliverableMarkdown: structured.deliverable_markdown,
    narrativeSteps,
    recommendations: structured.recommendations,
    tasks: structured.tasks,
    finalSop: { recommendations: structured.final_sop.recommendations, tasks: structured.final_sop.tasks, qa_self_check: structured.final_sop.qa_self_check },
    coverage: structured.coverage,
    findings: curatedFindings,
    // Deze kanalen draaien geen checkpoint meer (expectedCheckpointCount 0 in hun adapters). De
    // consolidatie-checkpoint die vlak voor deze functie liep, kostte per run een aanroep op het
    // middenniveau en zijn uitkomst werd nergens gelezen: niet hieronder, niet in de UI, niet in de
    // PDF. Alleen DAT hij slaagde telde, en een mislukte JSON blokkeerde zo via AC-11 de hele maand.
    // lib/analysis/__kanaalcheckpoint_test.ts bewaakt dat de deliverable er niet van afhing.
    checkpointsRun,
    stepValidations,
  });
  const qualityGate = buildMonthlyQualityGate({ stepValidations, acceptance: acceptanceReport });

  // refreshCreatedAt: true -- zonder dit stempelt een upsert op een bestaande rij (zelfde klant/
  // sop_type/analysis_date/section, bv. een herhaalde run dezelfde dag) NIET een vers created_at,
  // ook al is de inhoud zojuist vervangen. Google's eigen pad (verderop in dit bestand) doet dit al
  // wel; dit gedeelde pad -- Meta EN LinkedIn -- deed dat niet, waardoor "wanneer liep dit voor het
  // laatst" voor die twee kanalen niet op created_at te beantwoorden was, alleen op de inhoud zelf.
  const save = (section: string, output: string) => saveAnalysisOutputSection({
    supabase,
    row: { client_id: clientId, sop_type: adapter.sopTypeKey, analysis_date: analysisDate, period_start: periodStart, period_end: periodEnd, section, output, model_used: model, tokens_used: 0, step_number: 0, step_name: section },
    refreshCreatedAt: true,
  });

  await save("quality_gate_monthly_v2", JSON.stringify({
    analysis_date: analysisDate,
    passed: qualityGate.passed, state: qualityGate.state,
    invalid_steps: qualityGate.invalid_steps, blocking_reasons: qualityGate.blocking_reasons,
    acceptance: acceptanceReport, step_validations: stepValidations,
    candidate_counts: { findings: canonical.findings.length, curated_findings: curatedFindings.length, recommendations: structured.recommendations.length, tasks: structured.tasks.length, threads: structured.threads.length },
  }));

  // ── De poort blokkeert nu ook hier ──────────────────────────────────────────
  //
  // Tot nu toe werd qualityGate hier berekend, opgeslagen en vervolgens genegeerd: `full`,
  // `structured_monthly_v2` en de insights/recommendations/tasks gingen er onvoorwaardelijk
  // achteraan. Een run met een ongeldige stap leverde dus een deliverable op die er precies zo
  // uitzag als een geldige. Het Google-pad in dit bestand doet het al goed en dit is exact zijn
  // patroon: het OORDEEL wordt bewaard, het PRODUCT niet.
  //
  // Waarom het oordeel wél wordt opgeslagen: anders is na afloop niet te achterhalen waaróm er
  // niets staat, en dat is precies het moment waarop iemand het nodig heeft. De sectie
  // quality_gate_monthly_v2 draagt de blocking_reasons en de stap-validaties.
  //
  // Waarom de stap-outputs blijven staan: die zijn per stap al apart weggeschreven (runStep) en
  // kosten geld. Ze weggooien maakt diagnose duurder zonder iets veiliger te maken -- het gaat om
  // de SAMENGESTELDE deliverable, want die wordt gelezen alsof hij klopt.
  if (!qualityGate.passed) {
    return { structured, acceptanceReport, qualityGate, geblokkeerd: true as const, opslag: null };
  }

  await save("full", sanitizeOutput(structured.deliverable_markdown));
  await save("structured_monthly_v2", JSON.stringify({
    stats: { ...canonical.stats, curated_count: curatedFindings.length },
    findings: structured.findings,
    final_sop: structured.final_sop,
    operating_detail: structured.operating_detail,
    display_findings: structured.display_findings,
    canonical_metric_snapshot: structured.canonical_metric_snapshot,
    threads: structured.threads,
    clusters: structured.clusters.map((c) => ({ cluster_id: c.cluster_id, issue_cluster: c.issue_cluster, canonical_entity_name: c.canonical_entity_name, display_label: c.display_label, canonical_metric: c.canonical_metric, related_finding_ids: c.related_finding_ids, dominant_severity: c.dominant_severity, dominant_confidence: c.dominant_confidence, root_cause_summary: c.root_cause_summary, evidence_summary: c.evidence_summary, actionability: c.actionability, coverage_dimensions: c.coverage_dimensions })),
    coverage: enforcedCoverage.coverage,
    recommendations: structured.recommendations,
    tasks: structured.tasks,
    executive_markdown: structured.executive_markdown,
    deliverable_markdown: structured.deliverable_markdown,
    coverage_markdown: structured.coverage_markdown,
    appendix_markdown: structured.appendix_markdown,
    checkpoints: [],
    parsed_steps: parsedSteps.map((s) => ({ stepNumber: s.stepNumber, stepName: s.stepName, narrative: s.narrative, log_entries: s.log_entries, findings: s.findings, status: s.status, actions: s.actions, step_conclusion: s.step_conclusion })),
    // Stond op een lege array terwijl dezelfde run ze in de sectie hierboven wél meestuurt. Meta en
    // LinkedIn berekenen hun stap-validaties gewoon (metaStepValidations/linkedinStepValidations) en
    // geven ze door; alleen dit veld liep achter. Twee secties van dezelfde run die verschillende
    // dingen beweren is precies wat een lezer laat twijfelen aan allebei.
    step_validations: stepValidations,
    acceptance: acceptanceReport,
    quality_gate: qualityGate,
    success_next_month: structured.success_next_month,
    what_is_not_the_problem: structured.what_is_not_the_problem,
  }));

  // De uitkomst gaat mee terug: de kanaalpaden zetten de run op mislukt als het opslaan mislukte
  // (opslagMisluktAntwoord), in plaats van "gereed" met 0 aanbevelingen in de database.
  const opslag = await persistMonthlyStructuredData({
    supabase, clientId, analysisId: null, sopType: adapter.sopTypeKey, analysisDate,
    curatedFindings, structured,
  });

  return { structured, acceptanceReport, qualityGate, geblokkeerd: false as const, opslag };
}

// M2 route-wiring: het additieve Meta-pad. Draait de 11-staps Meta SOP op de gedeelde route-helpers
// met de Meta-datalaag, en laat het Google-pad volledig ongemoeid via de vroege branch in POST.
// LIVE-ONGETEST: de Supabase-fetch in buildMetaAnalysisData en de end-to-end run zijn pas met echte
// Meta-data te verifieren. De synthese-laag (structured_monthly_v2 + acceptance + quality-gate)
// draait nu via finalizeChannelMonthlySynthesis, gelijk aan Google.
async function runMetaMonthlyAnalysis(
  supabase: SupabaseClient,
  adapter: ChannelAdapter,
  clientId: string,
  jobId: string,
  triggeredBy: string
, evalCapture: { fixtureSet: string } | null = null): Promise<Response> {
  const apiKey = getOpenRouterKey();
  if (!apiKey) return Response.json({ error: "OPENROUTER_API_KEY niet geconfigureerd" }, { status: 500 });

  const now = new Date();
  const currentMonth = now.getMonth() + 1;
  const analysisYear = currentMonth === 1 ? now.getFullYear() - 1 : now.getFullYear();
  const lastCompleteMonth = currentMonth === 1 ? 12 : currentMonth - 1;
  const periodEnd = fmt(new Date(analysisYear, lastCompleteMonth, 0));
  const periodStart = thirteenMonthStart(periodEnd);

  await createProgressJob(supabase, {
    jobId,
    clientId,
    triggeredBy,
    jobType: "monthly_sop",
    initialMessage: "Meta-analyse wordt voorbereid...",
    metadata: { sop_type: adapter.sopTypeKey },
  });
  await updateProgressPhase(supabase, {
    jobId,
    phaseKey: "load_meta_data",
    message: "Meta-data en voorgerekende feiten laden...",
  });

  // Maandstand-poort (3 september 2026): zonder rijen in de analysemaand draaide deze pijplijn
  // door op lege tabellen, schreef per stap een "runtime-fallback"-rij weg en meldde de run als
  // voltooid. Zelfde harde stop als bij Google; zie lib/analysis/kanaal-datapoort.ts.
  const maandPoort = await kanaalMaandDataOntbreekt(supabase, clientId, jobId, "meta");
  if (maandPoort) return maandPoort;

  const clientCtx = await fetchClientContext(supabase, clientId);
  const { goalsSection, accountType } = clientCtx;

  const { canonicalMetricMap, stepFacts } = await buildMetaAnalysisData(supabase, clientId, periodEnd);

  // GA4 als verklarende context (Meta), zelfde laag als Google. Leeg zonder GA4-config → SOP
  // draait ongewijzigd door. Landt in stap 1 (account performance).
  const ga4ContextText = (await channelGa4Context(clientId, adapter.channel, { supabase: supabase as unknown as Ga4SupabaseLike })).promptContext;

  // Cross-channel als verklarende context (masterplan 16.4/16.5): landt alleen in stap 6
  // (Hypotheses en Sprintplanning), zodat een Meta-hypothese kan weten dat LinkedIn dezelfde warme
  // pool retarget. Leeg zonder eerdere cross-channel-run → stap 6 draait ongewijzigd door.
  const crossChannelText = (await crossChannelContext(supabase, clientId, adapter.channel)).promptContext;

  // God View als verklarende context (masterplan 16.7): zelfde plek, stap 6. Degradeert vandaag
  // vrijwel altijd stil naar "" -- met minder dan 4 opt-in-bureaus in de pool kan geen enkele cel
  // k-anoniem gedeeld worden, en dat is de regel die precies doet waarvoor hij bestaat, geen bug.
  const godViewText = (await godViewContext(supabase, clientId, adapter.channel)).promptContext;

  // E1-wiring (Meta): het geheugenblok eenmalig ophalen, zelfde patroon als Google. Dit droeg tot
  // nu toe alleen het client-geheugen: de taakhistorie zat in het Google-pad, na de vroege branch
  // in POST, en Meta kwam daar dus nooit. Een Meta-maandanalyse begon daardoor elke keer met een
  // schone lei over wat er vorige cyclus is uitgevoerd.
  const geheugenMetTaken = await buildGeheugenMetTaken({
    supabase, clientId, voorDatum: periodEnd, sopType: adapter.sopTypeKey, cadans: "monthly",
  });

  // Fase 2: dezelfde verrijkingslaag als het Google-pad, nu kanaalbewust. Zes van de acht lagen
  // leunen op ads_*-tabellen en worden voor dit kanaal overgeslagen én gemeld (zie ALLEEN_GOOGLE in
  // lib/analysis/enrichment.ts); wat overblijft -- de strategische klantcontext en de
  // hypothese-tracking -- is echt kanaalneutraal. Het gaat mee bij stap 1, waar de accountcontext
  // hoort, precies zoals het Google-pad het bij zijn eerste stap zet.
  const enrichment = await buildEnrichmentContext({
    supabase, clientId, accountType, sopType: "monthly", analysisDate: periodEnd, channel: adapter.channel as "meta_ads" | "linkedin_ads",
  });
  const enrichmentText = [
    enrichment.strategicContext,
    enrichment.hypothesisTracking,
    enrichment.dimensionAvailability ? `\n\n${enrichment.dimensionAvailability}` : "",
  ].filter(Boolean).join("");


  const shared = { supabase, apiKey, clientId, sopType: adapter.sopTypeKey, periodStart, periodEnd, runKey: jobId, channel: adapter.channel, evalCapture, niveau: "midden" as const, jsonSchema: { name: "monthly_step_output", schema: buildStepOutputJsonSchema(adapter.issueClusters, adapter.entityTypes) } };
  const parsedSteps: ParsedStepOutput[] = [];
  const allSteps: StepResult[] = [];
  const conclusions: string[] = [];
  const metaStepValidations: StepValidationResult[] = [];
  let metaRepairCount = 0;
  const analysisDate = today();

  for (let stepNumber = 1; stepNumber <= adapter.stepCount; stepNumber++) {
    const stepName = metaStepName(stepNumber);
    await updateProgressPhase(supabase, {
      jobId,
      phaseKey: `run_step_${stepNumber}`,
      message: `Stap ${stepNumber} uitvoeren: ${stepName}...`,
    });
    // F5 fase1.4: hard-skip op het bestaande available:false-signaal uit prepared-facts.ts --
    // geen LLM-call meer op een lege datatabel.
    const metaAvailability = isChannelStepFactsUnavailable(stepFacts[stepNumber]);
    if (metaAvailability.unavailable) {
      const fallback = buildStepNoDataFallback({
        stepNumber, stepName,
        narrative: metaAvailability.note,
        logEntry: metaAvailability.note,
        actionText: `Controleer databeschikbaarheid voor ${stepName}`,
        actionImpact: `Maakt ${stepName} in de volgende cyclus weer mogelijk.`,
        stepConclusion: `${stepName} niet uitvoerbaar: ${metaAvailability.note}`,
      });
      const fallbackOutput = JSON.stringify({
        narrative: fallback.narrative, log_entries: fallback.log_entries, top_3_findings: fallback.findings,
        status: fallback.status, actions: fallback.actions, step_conclusion: fallback.step_conclusion,
      }, null, 2);
      allSteps.push({ stepNumber, stepName, output: fallbackOutput, model: "runtime-fallback", tokensUsed: 0, saved: true, latencyMs: 0, retries: 0 });
      parsedSteps.push(fallback);
      if (fallback.step_conclusion) conclusions.push(fallback.step_conclusion);
      await saveAnalysisOutputSection({
        supabase,
        row: { client_id: clientId, sop_type: adapter.sopTypeKey, analysis_date: analysisDate, period_start: periodStart, period_end: periodEnd, section: stepName, output: fallbackOutput, model_used: "runtime-fallback", tokens_used: 0, step_number: stepNumber, step_name: stepName },
      });
      continue;
    }
    const systemPrompt = buildMonthlyStepPrompt(
      goalsSection,
      accountType,
      adapter.stepInstructions[stepNumber],
      conclusions.slice(-2).join("\n\n"),
      adapter,
      geheugenMetTaken
    );
    const userMessage = buildMetaStepMessage(stepNumber, stepFacts[stepNumber], clientId)
      + (stepNumber === 1 ? enrichmentText : "")
      + (stepNumber === 1 && ga4ContextText ? `\n\n${ga4ContextText}` : "")
      + (stepNumber === 6 && crossChannelText ? `\n\n${crossChannelText}` : "")
      + (stepNumber === 6 && godViewText ? `\n\n${godViewText}` : "");
    let step = await runStep({
      ...shared, stepNumber, stepName, systemPrompt, userMessage, jsonMode: true,
      evalControle: maandstapControle({
        parseStap: stepNumber, kanaal: adapter.channel, kanaalregels: true,
        vorigeConclusie: conclusions.at(-1), beschikbaarheid: null, canoniek: canonicalMetricMap, liveTermen: undefined,
        herstel: { basis: userMessage, userMessage, context: conclusions.slice(-2).join("\n\n") },
      }),
    });
    const priorStepConclusion = conclusions.at(-1);
    let { parsed, validation } = parseStructuredStepOutput(
      step,
      priorStepConclusion,
      undefined,
      canonicalMetricMap,
      undefined,
      { purityRules: adapter.purityRules, logFormatSkeletons: adapter.logFormatSkeletons, tijdsclaimsZonderBron: adapter.tijdsclaimsZonderBron }
    );
    // F5 fase1.2: zelfde repair-retry als Google en LinkedIn.
    if (shouldRepairStep(validation, metaRepairCount > 5)) {
      metaRepairCount++;
      const repairMessage = buildStepRepairUserMessage(userMessage, validation, conclusions.slice(-2).join("\n\n"));
      const repairedStep = await runStep({ ...shared, evalKind: "repair", stepNumber, stepName, jsonMode: true, systemPrompt, userMessage: repairMessage });
      const repairedParse = parseStructuredStepOutput(
        repairedStep, priorStepConclusion, undefined, canonicalMetricMap, undefined,
        { purityRules: adapter.purityRules, logFormatSkeletons: adapter.logFormatSkeletons, tijdsclaimsZonderBron: adapter.tijdsclaimsZonderBron }
      );
      const best = pickBetterStepAttempt(
        { step, parsed, validation },
        { step: repairedStep, parsed: repairedParse.parsed, validation: repairedParse.validation }
      );
      step = best.step;
      parsed = best.parsed;
      validation = best.validation;
      step.retries = (step.retries ?? 0) + 1;
    }
    allSteps.push(step);
    parsedSteps.push(parsed);
    metaStepValidations.push(validation);
    if (!validation.valid || validation.warnings.length > 0) {
      logger.warn(`[meta-monthly] Step ${stepNumber} validation`, validation);
    }
    if (parsed.step_conclusion) conclusions.push(parsed.step_conclusion);
    await saveAnalysisOutputSection({
      supabase,
      row: {
        client_id: clientId,
        sop_type: adapter.sopTypeKey,
        analysis_date: analysisDate,
        period_start: periodStart,
        period_end: periodEnd,
        section: stepName,
        output: step.output,
        model_used: step.model,
        tokens_used: step.tokensUsed,
        step_number: stepNumber,
        step_name: stepName,
      },
    });
  }

  const rawStepFindings = parsedSteps.flatMap((step) => step.findings);
  const canonical = canonicalizeFindings(rawStepFindings, {}, {
    entityAliases: adapter.entityAliases,
    metricAliases: adapter.metricAliases,
    validClusters: adapter.issueClusters,
  });
  const curatedFindings = curateMonthlyStructuredFindings(canonical.findings);
  const curatedClusters = clusterFindings(curatedFindings);

  const synthesis = await finalizeChannelMonthlySynthesis({
    supabase, adapter, clientId, periodStart, periodEnd, analysisDate,
    parsedSteps, allSteps, canonical, curatedFindings, curatedClusters,
    conclusionText: conclusions.slice(-1)[0] ?? conclusions.join("\n\n"),
    stepValidations: metaStepValidations,
  });

  // De poort blokkeerde de deliverable: dit is een mislukte run, geen geslaagde met een
  // kanttekening. markProgressFailed met partialOutputExists, precies zoals het Google-pad verderop
  // in dit bestand, zodat de UI hetzelfde onderscheid maakt: er is wél iets weggeschreven (de
  // stap-outputs en het poortoordeel), maar geen bruikbare deliverable. Zonder deze tak meldde de
  // run zich als ok:true met een passed:false-veld dat niemand las.
  if (synthesis.geblokkeerd) {
    await markProgressFailed(supabase, {
      jobId,
      errorMessage: synthesis.qualityGate.blocking_reasons.join(" | "),
      metadata: {
        analysis_date: analysisDate,
        sop_type: adapter.sopTypeKey,
        quality_gate: synthesis.qualityGate,
        structured_saved: false,
      },
      partialOutputExists: true,
    });
    return Response.json({
      ok: false,
      channel: adapter.channel,
      analysisDate,
      qualityGate: synthesis.qualityGate,
      error: `Analyse geblokkeerd door de kwaliteitspoort: ${synthesis.qualityGate.blocking_reasons.join(" | ")}`,
    }, { status: 422 });
  }


  // Faalt zacht, blokkeert nooit deze respons -- zie lib/analysis/auto-cross-channel-trigger.ts.
  // Via after(): draait NA het versturen van de respons, telt dus niet meer mee in de tijd die de
  // client op dit fetch-antwoord wacht. Stond hier eerst als blokkerende await vóór de return --
  // dat telde wel mee in maxDuration, en op een zware analyse kon de opgetelde tijd de client's
  // kant van de wachttijd over de 300s heen duwen, met Vercel's platte foutpagina i.p.v. JSON als
  // gevolg ("Unexpected token 'A'...", live gezien op demo-greentech).
  if (!synthesis.opslag.ok) {
    return opslagMisluktAntwoord(supabase, { jobId, analysisDate, sopType: adapter.sopTypeKey, opslag: synthesis.opslag });
  }

  // De kanaal-maandpaden riepen markProgressCompleted nergens aan: veertien geslaagde runs
  // (uitvoer en kwaliteitspoort opgeslagen) bleven daardoor op "running" staan.
  await markProgressCompleted(supabase, {
    jobId,
    message: `Maandanalyse ${adapter.channel} gereed.`,
    metadata: {
      analysis_date: analysisDate,
      sop_type: adapter.sopTypeKey,
      quality_gate: synthesis.qualityGate,
      structured_saved: true,
      opslag: synthesis.opslag,
    },
  });

  vervolgNaRespons(async () => {
    await triggerCrossChannelSynthesisIfReady(supabase, clientId);
    // Idem voor cross-account: zie lib/analysis/auto-portfolio-synthesis-trigger.ts.
    await triggerPortfolioSynthesisIfReady(supabase, clientId);
  });

  return Response.json({
    ok: true,
    channel: adapter.channel,
    analysisDate,
    model: allSteps[0]?.model,
    period: { start: periodStart, end: periodEnd },
    steps: parsedSteps.length,
    findings: curatedFindings.length,
    clusters: curatedClusters.length,
    recommendations: synthesis.structured.recommendations.length,
    tasks: synthesis.structured.tasks.length,
    qualityGate: { passed: synthesis.qualityGate.passed, state: synthesis.qualityGate.state },
    tokensUsed: allSteps.reduce((sum, current) => sum + (current.tokensUsed || 0), 0),
    fullOutput: sanitizeOutput(synthesis.structured.deliverable_markdown),
  });
}

// L2 route-wiring: het additieve LinkedIn-pad. Draait de 9-staps LinkedIn SOP op de gedeelde
// route-helpers met de LinkedIn-datalaag, en laat het Google- en Meta-pad ongemoeid via de vroege
// branch. LIVE-ONGETEST: de Supabase-fetch in buildLinkedinAnalysisData en de end-to-end run zijn
// pas met echte L1-data via MDP te verifieren. De synthese-laag (structured_monthly_v2 +
// acceptance + quality-gate) draait nu via finalizeChannelMonthlySynthesis, gelijk aan Meta en Google.
async function runLinkedinMonthlyAnalysis(
  supabase: SupabaseClient,
  adapter: ChannelAdapter,
  clientId: string,
  jobId: string,
  triggeredBy: string
, evalCapture: { fixtureSet: string } | null = null): Promise<Response> {
  const apiKey = getOpenRouterKey();
  if (!apiKey) return Response.json({ error: "OPENROUTER_API_KEY niet geconfigureerd" }, { status: 500 });

  const now = new Date();
  const currentMonth = now.getMonth() + 1;
  const analysisYear = currentMonth === 1 ? now.getFullYear() - 1 : now.getFullYear();
  const lastCompleteMonth = currentMonth === 1 ? 12 : currentMonth - 1;
  const periodEnd = fmt(new Date(analysisYear, lastCompleteMonth, 0));
  const periodStart = thirteenMonthStart(periodEnd);

  await createProgressJob(supabase, {
    jobId,
    clientId,
    triggeredBy,
    jobType: "monthly_sop",
    initialMessage: "LinkedIn-analyse wordt voorbereid...",
    metadata: { sop_type: adapter.sopTypeKey },
  });
  await updateProgressPhase(supabase, {
    jobId,
    phaseKey: "load_linkedin_data",
    message: "LinkedIn-data en voorgerekende feiten laden...",
  });

  // Maandstand-poort, zelfde reden als bij Meta hierboven.
  const maandPoort = await kanaalMaandDataOntbreekt(supabase, clientId, jobId, "linkedin");
  if (maandPoort) return maandPoort;

  const clientCtx = await fetchClientContext(supabase, clientId);
  const { goalsSection, accountType } = clientCtx;

  // De ICP-definitie voedt de kernstap (stap 5); zonder degradeert die netjes naar beschrijvend.
  const { data: settings } = await supabase.from("client_settings").select("linkedin_icp").eq("client_id", clientId).maybeSingle();
  const icp = (settings as { linkedin_icp?: LinkedInIcp } | null)?.linkedin_icp ?? null;

  const { canonicalMetricMap, stepFacts } = await buildLinkedinAnalysisData(supabase, clientId, periodEnd, { icp });

  // GA4 als verklarende context (LinkedIn), zelfde laag als Google/Meta. Leeg zonder GA4-config.
  const ga4ContextText = (await channelGa4Context(clientId, adapter.channel, { supabase: supabase as unknown as Ga4SupabaseLike })).promptContext;

  // Cross-channel als verklarende context (masterplan 16.4/16.5), zelfde plek als bij Meta: alleen
  // stap 6 (Hypotheses en Sprintplanning).
  const crossChannelText = (await crossChannelContext(supabase, clientId, adapter.channel)).promptContext;

  // God View als verklarende context (masterplan 16.7), zelfde plek en zelfde stille degradatie
  // als bij Meta.
  const godViewText = (await godViewContext(supabase, clientId, adapter.channel)).promptContext;

  // E1-wiring (LinkedIn): het geheugenblok eenmalig ophalen, zelfde patroon als Google -- en om
  // dezelfde reden als bij Meta droeg dit tot nu toe alleen het client-geheugen en geen taken.
  const geheugenMetTaken = await buildGeheugenMetTaken({
    supabase, clientId, voorDatum: periodEnd, sopType: adapter.sopTypeKey, cadans: "monthly",
  });

  // Fase 2: dezelfde verrijkingslaag als het Google-pad, nu kanaalbewust. Zes van de acht lagen
  // leunen op ads_*-tabellen en worden voor dit kanaal overgeslagen én gemeld (zie ALLEEN_GOOGLE in
  // lib/analysis/enrichment.ts); wat overblijft -- de strategische klantcontext en de
  // hypothese-tracking -- is echt kanaalneutraal. Het gaat mee bij stap 1, waar de accountcontext
  // hoort, precies zoals het Google-pad het bij zijn eerste stap zet.
  const enrichment = await buildEnrichmentContext({
    supabase, clientId, accountType, sopType: "monthly", analysisDate: periodEnd, channel: adapter.channel as "meta_ads" | "linkedin_ads",
  });
  const enrichmentText = [
    enrichment.strategicContext,
    enrichment.hypothesisTracking,
    enrichment.dimensionAvailability ? `\n\n${enrichment.dimensionAvailability}` : "",
  ].filter(Boolean).join("");


  const shared = { supabase, apiKey, clientId, sopType: adapter.sopTypeKey, periodStart, periodEnd, runKey: jobId, channel: adapter.channel, evalCapture, niveau: "midden" as const, jsonSchema: { name: "monthly_step_output", schema: buildStepOutputJsonSchema(adapter.issueClusters, adapter.entityTypes) } };
  const parsedSteps: ParsedStepOutput[] = [];
  const allSteps: StepResult[] = [];
  const conclusions: string[] = [];
  const linkedinStepValidations: StepValidationResult[] = [];
  let linkedinRepairCount = 0;
  const analysisDate = today();

  for (let stepNumber = 1; stepNumber <= adapter.stepCount; stepNumber++) {
    const stepName = linkedinStepName(stepNumber);
    await updateProgressPhase(supabase, {
      jobId,
      phaseKey: `run_step_${stepNumber}`,
      message: `Stap ${stepNumber} uitvoeren: ${stepName}...`,
    });
    // F5 fase1.4: hard-skip op het bestaande available:false-signaal uit prepared-facts.ts.
    const linkedinAvailability = isChannelStepFactsUnavailable(stepFacts[stepNumber]);
    if (linkedinAvailability.unavailable) {
      const fallback = buildStepNoDataFallback({
        stepNumber, stepName,
        narrative: linkedinAvailability.note,
        logEntry: linkedinAvailability.note,
        actionText: `Controleer databeschikbaarheid voor ${stepName}`,
        actionImpact: `Maakt ${stepName} in de volgende cyclus weer mogelijk.`,
        stepConclusion: `${stepName} niet uitvoerbaar: ${linkedinAvailability.note}`,
      });
      const fallbackOutput = JSON.stringify({
        narrative: fallback.narrative, log_entries: fallback.log_entries, top_3_findings: fallback.findings,
        status: fallback.status, actions: fallback.actions, step_conclusion: fallback.step_conclusion,
      }, null, 2);
      allSteps.push({ stepNumber, stepName, output: fallbackOutput, model: "runtime-fallback", tokensUsed: 0, saved: true, latencyMs: 0, retries: 0 });
      parsedSteps.push(fallback);
      if (fallback.step_conclusion) conclusions.push(fallback.step_conclusion);
      await saveAnalysisOutputSection({
        supabase,
        row: { client_id: clientId, sop_type: adapter.sopTypeKey, analysis_date: analysisDate, period_start: periodStart, period_end: periodEnd, section: stepName, output: fallbackOutput, model_used: "runtime-fallback", tokens_used: 0, step_number: stepNumber, step_name: stepName },
      });
      continue;
    }
    const systemPrompt = buildMonthlyStepPrompt(
      goalsSection,
      accountType,
      adapter.stepInstructions[stepNumber],
      conclusions.slice(-2).join("\n\n"),
      adapter,
      geheugenMetTaken
    );
    const userMessage = buildLinkedinStepMessage(stepNumber, stepFacts[stepNumber], clientId)
      + (stepNumber === 1 ? enrichmentText : "")
      + (stepNumber === 1 && ga4ContextText ? `\n\n${ga4ContextText}` : "")
      + (stepNumber === 6 && crossChannelText ? `\n\n${crossChannelText}` : "")
      + (stepNumber === 6 && godViewText ? `\n\n${godViewText}` : "");
    let step = await runStep({
      ...shared, stepNumber, stepName, systemPrompt, userMessage, jsonMode: true,
      evalControle: maandstapControle({
        parseStap: stepNumber, kanaal: adapter.channel, kanaalregels: true,
        vorigeConclusie: conclusions.at(-1), beschikbaarheid: null, canoniek: canonicalMetricMap, liveTermen: undefined,
        herstel: { basis: userMessage, userMessage, context: conclusions.slice(-2).join("\n\n") },
      }),
    });
    const priorStepConclusion = conclusions.at(-1);
    let { parsed, validation } = parseStructuredStepOutput(
      step,
      priorStepConclusion,
      undefined,
      canonicalMetricMap,
      undefined,
      { purityRules: adapter.purityRules, logFormatSkeletons: adapter.logFormatSkeletons, tijdsclaimsZonderBron: adapter.tijdsclaimsZonderBron }
    );
    // F5 fase1.2: het validatieresultaat werd hier eerder berekend en meteen weggegooid -- geen
    // repair-poging bij een slechte stap, in tegenstelling tot Google's pad. Zelfde repair-retry
    // als Google nu ook hier.
    if (shouldRepairStep(validation, linkedinRepairCount > 5)) {
      linkedinRepairCount++;
      const repairMessage = buildStepRepairUserMessage(userMessage, validation, conclusions.slice(-2).join("\n\n"));
      const repairedStep = await runStep({ ...shared, evalKind: "repair", stepNumber, stepName, jsonMode: true, systemPrompt, userMessage: repairMessage });
      const repairedParse = parseStructuredStepOutput(
        repairedStep, priorStepConclusion, undefined, canonicalMetricMap, undefined,
        { purityRules: adapter.purityRules, logFormatSkeletons: adapter.logFormatSkeletons, tijdsclaimsZonderBron: adapter.tijdsclaimsZonderBron }
      );
      const best = pickBetterStepAttempt(
        { step, parsed, validation },
        { step: repairedStep, parsed: repairedParse.parsed, validation: repairedParse.validation }
      );
      step = best.step;
      parsed = best.parsed;
      validation = best.validation;
      step.retries = (step.retries ?? 0) + 1;
    }
    allSteps.push(step);
    parsedSteps.push(parsed);
    linkedinStepValidations.push(validation);
    if (!validation.valid || validation.warnings.length > 0) {
      logger.warn(`[linkedin-monthly] Step ${stepNumber} validation`, validation);
    }
    if (parsed.step_conclusion) conclusions.push(parsed.step_conclusion);
    await saveAnalysisOutputSection({
      supabase,
      row: {
        client_id: clientId,
        sop_type: adapter.sopTypeKey,
        analysis_date: analysisDate,
        period_start: periodStart,
        period_end: periodEnd,
        section: stepName,
        output: step.output,
        model_used: step.model,
        tokens_used: step.tokensUsed,
        step_number: stepNumber,
        step_name: stepName,
      },
    });
  }

  const rawStepFindings = parsedSteps.flatMap((step) => step.findings);
  const canonical = canonicalizeFindings(rawStepFindings, {}, {
    entityAliases: adapter.entityAliases,
    metricAliases: adapter.metricAliases,
    validClusters: adapter.issueClusters,
  });
  const curatedFindings = curateMonthlyStructuredFindings(canonical.findings);
  const curatedClusters = clusterFindings(curatedFindings);

  const synthesis = await finalizeChannelMonthlySynthesis({
    supabase, adapter, clientId, periodStart, periodEnd, analysisDate,
    parsedSteps, allSteps, canonical, curatedFindings, curatedClusters,
    conclusionText: conclusions.slice(-1)[0] ?? conclusions.join("\n\n"),
    stepValidations: linkedinStepValidations,
  });

  // De poort blokkeerde de deliverable: dit is een mislukte run, geen geslaagde met een
  // kanttekening. markProgressFailed met partialOutputExists, precies zoals het Google-pad verderop
  // in dit bestand, zodat de UI hetzelfde onderscheid maakt: er is wél iets weggeschreven (de
  // stap-outputs en het poortoordeel), maar geen bruikbare deliverable. Zonder deze tak meldde de
  // run zich als ok:true met een passed:false-veld dat niemand las.
  if (synthesis.geblokkeerd) {
    await markProgressFailed(supabase, {
      jobId,
      errorMessage: synthesis.qualityGate.blocking_reasons.join(" | "),
      metadata: {
        analysis_date: analysisDate,
        sop_type: adapter.sopTypeKey,
        quality_gate: synthesis.qualityGate,
        structured_saved: false,
      },
      partialOutputExists: true,
    });
    return Response.json({
      ok: false,
      channel: adapter.channel,
      analysisDate,
      qualityGate: synthesis.qualityGate,
      error: `Analyse geblokkeerd door de kwaliteitspoort: ${synthesis.qualityGate.blocking_reasons.join(" | ")}`,
    }, { status: 422 });
  }


  // Faalt zacht, blokkeert nooit deze respons -- zie lib/analysis/auto-cross-channel-trigger.ts.
  // Via after(): draait NA het versturen van de respons, telt dus niet meer mee in de tijd die de
  // client op dit fetch-antwoord wacht. Stond hier eerst als blokkerende await vóór de return --
  // dat telde wel mee in maxDuration, en op een zware analyse kon de opgetelde tijd de client's
  // kant van de wachttijd over de 300s heen duwen, met Vercel's platte foutpagina i.p.v. JSON als
  // gevolg ("Unexpected token 'A'...", live gezien op demo-greentech).
  if (!synthesis.opslag.ok) {
    return opslagMisluktAntwoord(supabase, { jobId, analysisDate, sopType: adapter.sopTypeKey, opslag: synthesis.opslag });
  }

  // De kanaal-maandpaden riepen markProgressCompleted nergens aan: veertien geslaagde runs
  // (uitvoer en kwaliteitspoort opgeslagen) bleven daardoor op "running" staan.
  await markProgressCompleted(supabase, {
    jobId,
    message: `Maandanalyse ${adapter.channel} gereed.`,
    metadata: {
      analysis_date: analysisDate,
      sop_type: adapter.sopTypeKey,
      quality_gate: synthesis.qualityGate,
      structured_saved: true,
      opslag: synthesis.opslag,
    },
  });

  vervolgNaRespons(async () => {
    await triggerCrossChannelSynthesisIfReady(supabase, clientId);
    // Idem voor cross-account: zie lib/analysis/auto-portfolio-synthesis-trigger.ts.
    await triggerPortfolioSynthesisIfReady(supabase, clientId);
  });

  return Response.json({
    ok: true,
    channel: adapter.channel,
    analysisDate,
    model: allSteps[0]?.model,
    period: { start: periodStart, end: periodEnd },
    steps: parsedSteps.length,
    findings: curatedFindings.length,
    clusters: curatedClusters.length,
    recommendations: synthesis.structured.recommendations.length,
    tasks: synthesis.structured.tasks.length,
    qualityGate: { passed: synthesis.qualityGate.passed, state: synthesis.qualityGate.state },
    tokensUsed: allSteps.reduce((sum, current) => sum + (current.tokensUsed || 0), 0),
    fullOutput: sanitizeOutput(synthesis.structured.deliverable_markdown),
  });
}

// Microsoft route-wiring: het additieve Microsoft-pad (Bing). Draait de 6-pijler Microsoft SOP op
// de gedeelde route-helpers met de Microsoft-datalaag (lib/microsoft/), en laat de andere drie
// paden ongemoeid via de vroege branch in POST. LIVE-ONGETEST: de Supabase-fetch in
// buildMicrosoftAnalysisData en de end-to-end run zijn pas met een echt Microsoft-account met
// API-toegang te verifieren -- de syncclient bestaat bewust nog niet, zelfde route als Meta
// destijds. De synthese-laag (structured_monthly_v2 + acceptance + quality-gate) draait via
// finalizeChannelMonthlySynthesis, gelijk aan de andere kanalen.
//
// Geen targets-argument naar buildMicrosoftAnalysisData: Meta en LinkedIn geven die ook niet mee
// (het target-blok in pijler 1 blijft dan null en de doelstellingen komen via goalsSection de
// prompt in). Zodra client_targets per kanaal gevuld wordt, is dit de plek om ze door te geven.
async function runMicrosoftMonthlyAnalysis(
  supabase: SupabaseClient,
  adapter: ChannelAdapter,
  clientId: string,
  jobId: string,
  triggeredBy: string,
  evalCapture: { fixtureSet: string } | null = null
): Promise<Response> {
  const apiKey = getOpenRouterKey();
  if (!apiKey) return Response.json({ error: "OPENROUTER_API_KEY niet geconfigureerd" }, { status: 500 });

  const now = new Date();
  const currentMonth = now.getMonth() + 1;
  const analysisYear = currentMonth === 1 ? now.getFullYear() - 1 : now.getFullYear();
  const lastCompleteMonth = currentMonth === 1 ? 12 : currentMonth - 1;
  const periodEnd = fmt(new Date(analysisYear, lastCompleteMonth, 0));
  const periodStart = microsoftThirteenMonthStart(periodEnd);

  await createProgressJob(supabase, {
    jobId,
    clientId,
    triggeredBy,
    jobType: "monthly_sop",
    initialMessage: "Microsoft Ads-analyse wordt voorbereid...",
    metadata: { sop_type: adapter.sopTypeKey },
  });
  await updateProgressPhase(supabase, {
    jobId,
    phaseKey: "load_microsoft_data",
    message: "Microsoft-data en voorgerekende feiten laden...",
  });

  // Maandstand-poort, zelfde reden als bij Meta hierboven.
  const maandPoort = await kanaalMaandDataOntbreekt(supabase, clientId, jobId, "microsoft");
  if (maandPoort) return maandPoort;

  const clientCtx = await fetchClientContext(supabase, clientId);
  const { goalsSection, accountType } = clientCtx;

  const { canonicalMetricMap, stepFacts } = await buildMicrosoftAnalysisData(supabase, clientId, periodEnd);

  // Dezelfde contextlagen als Meta en LinkedIn, op dezelfde plekken: GA4 bij stap 1 (de
  // classifier kent bing/microsoft-cpc sinds fase 0), cross-channel en God View bij stap 6.
  const ga4ContextText = (await channelGa4Context(clientId, adapter.channel, { supabase: supabase as unknown as Ga4SupabaseLike })).promptContext;
  const crossChannelText = (await crossChannelContext(supabase, clientId, adapter.channel)).promptContext;
  const godViewText = (await godViewContext(supabase, clientId, adapter.channel)).promptContext;

  const geheugenMetTaken = await buildGeheugenMetTaken({
    supabase, clientId, voorDatum: periodEnd, sopType: adapter.sopTypeKey, cadans: "monthly",
  });

  // Kanaalbewuste verrijking: de ads_*-lagen slaan zichzelf over (ALLEEN_GOOGLE), wat overblijft
  // is de strategische klantcontext en de hypothese-tracking -- kanaalneutraal.
  const enrichment = await buildEnrichmentContext({
    supabase, clientId, accountType, sopType: "monthly", analysisDate: periodEnd, channel: adapter.channel as "meta_ads" | "linkedin_ads" | "microsoft_ads",
  });
  const enrichmentText = [
    enrichment.strategicContext,
    enrichment.hypothesisTracking,
    enrichment.dimensionAvailability ? `\n\n${enrichment.dimensionAvailability}` : "",
  ].filter(Boolean).join("");

  const shared = { supabase, apiKey, clientId, sopType: adapter.sopTypeKey, periodStart, periodEnd, runKey: jobId, channel: adapter.channel, evalCapture, niveau: "midden" as const, jsonSchema: { name: "monthly_step_output", schema: buildStepOutputJsonSchema(adapter.issueClusters, adapter.entityTypes) } };
  const parsedSteps: ParsedStepOutput[] = [];
  const allSteps: StepResult[] = [];
  const conclusions: string[] = [];
  const microsoftStepValidations: StepValidationResult[] = [];
  let microsoftRepairCount = 0;
  const analysisDate = today();

  for (let stepNumber = 1; stepNumber <= adapter.stepCount; stepNumber++) {
    const stepName = microsoftStepName(stepNumber);
    await updateProgressPhase(supabase, {
      jobId,
      phaseKey: `run_step_${stepNumber}`,
      message: `Stap ${stepNumber} uitvoeren: ${stepName}...`,
    });
    // Hard-skip op het available:false-signaal uit lib/microsoft/prepared-facts.ts -- geen
    // LLM-call op een lege datatabel. Bij Microsoft kan dat pijler 3 (geen keyword-data) of
    // pijler 4 (profiel en device allebei afwezig) zijn.
    const microsoftAvailability = isChannelStepFactsUnavailable(stepFacts[stepNumber]);
    if (microsoftAvailability.unavailable) {
      const fallback = buildStepNoDataFallback({
        stepNumber, stepName,
        narrative: microsoftAvailability.note,
        logEntry: microsoftAvailability.note,
        actionText: `Controleer databeschikbaarheid voor ${stepName}`,
        actionImpact: `Maakt ${stepName} in de volgende cyclus weer mogelijk.`,
        stepConclusion: `${stepName} niet uitvoerbaar: ${microsoftAvailability.note}`,
      });
      const fallbackOutput = JSON.stringify({
        narrative: fallback.narrative, log_entries: fallback.log_entries, top_3_findings: fallback.findings,
        status: fallback.status, actions: fallback.actions, step_conclusion: fallback.step_conclusion,
      }, null, 2);
      allSteps.push({ stepNumber, stepName, output: fallbackOutput, model: "runtime-fallback", tokensUsed: 0, saved: true, latencyMs: 0, retries: 0 });
      parsedSteps.push(fallback);
      if (fallback.step_conclusion) conclusions.push(fallback.step_conclusion);
      await saveAnalysisOutputSection({
        supabase,
        row: { client_id: clientId, sop_type: adapter.sopTypeKey, analysis_date: analysisDate, period_start: periodStart, period_end: periodEnd, section: stepName, output: fallbackOutput, model_used: "runtime-fallback", tokens_used: 0, step_number: stepNumber, step_name: stepName },
      });
      continue;
    }
    const systemPrompt = buildMonthlyStepPrompt(
      goalsSection,
      accountType,
      adapter.stepInstructions[stepNumber],
      conclusions.slice(-2).join("\n\n"),
      adapter,
      geheugenMetTaken
    );
    const userMessage = buildMicrosoftStepMessage(stepNumber, stepFacts[stepNumber], clientId)
      + (stepNumber === 1 ? enrichmentText : "")
      + (stepNumber === 1 && ga4ContextText ? `\n\n${ga4ContextText}` : "")
      + (stepNumber === 6 && crossChannelText ? `\n\n${crossChannelText}` : "")
      + (stepNumber === 6 && godViewText ? `\n\n${godViewText}` : "");
    let step = await runStep({
      ...shared, stepNumber, stepName, systemPrompt, userMessage, jsonMode: true,
      evalControle: maandstapControle({
        parseStap: stepNumber, kanaal: adapter.channel, kanaalregels: true,
        vorigeConclusie: conclusions.at(-1), beschikbaarheid: null, canoniek: canonicalMetricMap, liveTermen: undefined,
        herstel: { basis: userMessage, userMessage, context: conclusions.slice(-2).join("\n\n") },
      }),
    });
    const priorStepConclusion = conclusions.at(-1);
    let { parsed, validation } = parseStructuredStepOutput(
      step,
      priorStepConclusion,
      undefined,
      canonicalMetricMap,
      undefined,
      { purityRules: adapter.purityRules, logFormatSkeletons: adapter.logFormatSkeletons, tijdsclaimsZonderBron: adapter.tijdsclaimsZonderBron }
    );
    if (shouldRepairStep(validation, microsoftRepairCount > 5)) {
      microsoftRepairCount++;
      const repairMessage = buildStepRepairUserMessage(userMessage, validation, conclusions.slice(-2).join("\n\n"));
      const repairedStep = await runStep({ ...shared, evalKind: "repair", stepNumber, stepName, jsonMode: true, systemPrompt, userMessage: repairMessage });
      const repairedParse = parseStructuredStepOutput(
        repairedStep, priorStepConclusion, undefined, canonicalMetricMap, undefined,
        { purityRules: adapter.purityRules, logFormatSkeletons: adapter.logFormatSkeletons, tijdsclaimsZonderBron: adapter.tijdsclaimsZonderBron }
      );
      const best = pickBetterStepAttempt(
        { step, parsed, validation },
        { step: repairedStep, parsed: repairedParse.parsed, validation: repairedParse.validation }
      );
      step = best.step;
      parsed = best.parsed;
      validation = best.validation;
      step.retries = (step.retries ?? 0) + 1;
    }
    allSteps.push(step);
    parsedSteps.push(parsed);
    microsoftStepValidations.push(validation);
    if (!validation.valid || validation.warnings.length > 0) {
      logger.warn(`[microsoft-monthly] Step ${stepNumber} validation`, validation);
    }
    if (parsed.step_conclusion) conclusions.push(parsed.step_conclusion);
    await saveAnalysisOutputSection({
      supabase,
      row: {
        client_id: clientId,
        sop_type: adapter.sopTypeKey,
        analysis_date: analysisDate,
        period_start: periodStart,
        period_end: periodEnd,
        section: stepName,
        output: step.output,
        model_used: step.model,
        tokens_used: step.tokensUsed,
        step_number: stepNumber,
        step_name: stepName,
      },
    });
  }

  const rawStepFindings = parsedSteps.flatMap((step) => step.findings);
  const canonical = canonicalizeFindings(rawStepFindings, {}, {
    entityAliases: adapter.entityAliases,
    metricAliases: adapter.metricAliases,
    validClusters: adapter.issueClusters,
  });
  const curatedFindings = curateMonthlyStructuredFindings(canonical.findings);
  const curatedClusters = clusterFindings(curatedFindings);

  const synthesis = await finalizeChannelMonthlySynthesis({
    supabase, adapter, clientId, periodStart, periodEnd, analysisDate,
    parsedSteps, allSteps, canonical, curatedFindings, curatedClusters,
    conclusionText: conclusions.slice(-1)[0] ?? conclusions.join("\n\n"),
    stepValidations: microsoftStepValidations,
  });

  if (synthesis.geblokkeerd) {
    await markProgressFailed(supabase, {
      jobId,
      errorMessage: synthesis.qualityGate.blocking_reasons.join(" | "),
      metadata: {
        analysis_date: analysisDate,
        sop_type: adapter.sopTypeKey,
        quality_gate: synthesis.qualityGate,
        structured_saved: false,
      },
      partialOutputExists: true,
    });
    return Response.json({
      ok: false,
      channel: adapter.channel,
      analysisDate,
      qualityGate: synthesis.qualityGate,
      error: `Analyse geblokkeerd door de kwaliteitspoort: ${synthesis.qualityGate.blocking_reasons.join(" | ")}`,
    }, { status: 422 });
  }

  if (!synthesis.opslag.ok) {
    return opslagMisluktAntwoord(supabase, { jobId, analysisDate, sopType: adapter.sopTypeKey, opslag: synthesis.opslag });
  }

  // De kanaal-maandpaden riepen markProgressCompleted nergens aan: veertien geslaagde runs
  // (uitvoer en kwaliteitspoort opgeslagen) bleven daardoor op "running" staan.
  await markProgressCompleted(supabase, {
    jobId,
    message: `Maandanalyse ${adapter.channel} gereed.`,
    metadata: {
      analysis_date: analysisDate,
      sop_type: adapter.sopTypeKey,
      quality_gate: synthesis.qualityGate,
      structured_saved: true,
      opslag: synthesis.opslag,
    },
  });

  vervolgNaRespons(async () => {
    await triggerCrossChannelSynthesisIfReady(supabase, clientId);
    await triggerPortfolioSynthesisIfReady(supabase, clientId);
  });

  return Response.json({
    ok: true,
    channel: adapter.channel,
    analysisDate,
    model: allSteps[0]?.model,
    period: { start: periodStart, end: periodEnd },
    steps: parsedSteps.length,
    findings: curatedFindings.length,
    clusters: curatedClusters.length,
    recommendations: synthesis.structured.recommendations.length,
    tasks: synthesis.structured.tasks.length,
    qualityGate: { passed: synthesis.qualityGate.passed, state: synthesis.qualityGate.state },
    tokensUsed: allSteps.reduce((sum, current) => sum + (current.tokensUsed || 0), 0),
    fullOutput: sanitizeOutput(synthesis.structured.deliverable_markdown),
  });
}

// De wachtrijmodus (lib/analysis/wachtrij-route.ts): alleen voor de werker van de analysewachtrij (CRON_SECRET met
// `wachtrij: true`); voor de knop en het oude cronpad verandert er niets.
export async function POST(request: NextRequest) {
  return metWachtrijModusVoorVerzoek(request, () => postAnalyse(request));
}

async function postAnalyse(request: NextRequest) {
  const supabase = getSupabase();
  if (!supabase) return Response.json({ error: "Supabase niet geconfigureerd" }, { status: 500 });

  const apiKey = getOpenRouterKey();
  if (!apiKey) return Response.json({ error: "OPENROUTER_API_KEY niet geconfigureerd" }, { status: 500 });

  // Alleen de cron (app/api/cron/trigger-sops) zet deze vlag; de handmatige knop laat 'm weg.
  let automatisch = false;
  let clientId: string;
  let jobId = crypto.randomUUID();
  let adapter: ChannelAdapter;
  let evalCapture: { fixtureSet: string } | null = null;
  let vastlegFout: string | null = null;
  let ruweBody: Record<string, unknown> = {};
  try {
    const body = await request.json();
    ruweBody = body ?? {};
    automatisch = body.automatisch === true;
    clientId = body.client_id;
    jobId = body.job_id || crypto.randomUUID();
    adapter = getAdapter(body.channel || "google_ads");
    if (!clientId) throw new Error("missing");
    // Vastleggen voor de proefbank: alleen voor een demo-klant (lib/eval/vastlegging.ts).
    ({ vastlegging: evalCapture, fout: vastlegFout } = vastleggingUitVerzoek(body, clientId, jobId));
  } catch {
    return Response.json({ error: "Verwacht: { client_id: string }" }, { status: 400 });
  }
  if (vastlegFout) return Response.json({ error: vastlegFout }, { status: 400 });

  // Terugtest met peildatum (lib/terugtest/, docs/terugtest.md): alleen het CRON_SECRET of een
  // platformbeheerder, alleen Google, alleen lokaal. Zonder het veld verandert er niets.
  const { peildatum, fout: peildatumFout } = leesPeildatum(ruweBody, today());
  if (peildatumFout) return Response.json({ error: peildatumFout }, { status: 400 });
  const { maxEuro, fout: maxEuroFout } = leesMaxEuro(ruweBody);
  if (peildatum) {
    const weiger = await vereisTerugtestToegang(request);
    if (weiger) return weiger;
    const reden = terugtestWeigering({ kanaal: adapter.channel, automatisch, vastleggen: evalCapture !== null || ruweBody.capture_fixtures === true, clientId, jobIdUitBody: ruweBody.job_id, env: process.env });
    if (reden) return Response.json({ error: reden.tekst }, { status: reden.status });
    if (maxEuroFout) return Response.json({ error: maxEuroFout }, { status: 400 });
    jobId = crypto.randomUUID();
  }

  // Alleen AUTOMATISCHE runs zijn dekkingsgebonden. sops_enabled is de licentievlag voor
  // automatische SOP's (zie de kop van lib/tenancy/sop-dekking.ts); handmatig triggeren is testen en
  // hoort altijd te kunnen. Vóór deze scheiding blokkeerde een dekkingskeuze -- "SOP's uitzetten voor
  // de accounts die niet meer passen" -- ook de knop in de UI, op 66 van de 74 accounts.

  // Toegang: het beurs-id zit in de body, dus de middleware kan de scope niet zien; dit is
  // het route-eigen slot dat samen met O1_AUTH_ENFORCED aangaat (zie vereisKlantToegangUitBody
  // in lib/auth/server.ts -- interne cron-aanroepen passeren op het CRON_SECRET).
  const toegang = await vereisKlantToegangUitBody(request, "analysis:run", clientId);
  if (toegang) return toegang;
  // Op de demo zonder sessie geen modelaanroep (lib/auth/server.ts).
  const demoSlot = await weigerDemoAnalyseZonderSessie(request, clientId);
  if (demoSlot) return demoSlot;

  // Het uitgavenplafond, VOOR er ook maar een LLM-call de deur uit gaat: een run is
  // meerdere calls, en de duurste plek om een plafond te ontdekken is halverwege. Geteld
  // per bureau (zie leesMaandverbruik); zonder ingesteld plafond blokkeert dit nooit.
  const plafond = await controleerPlafond(supabase, schatSopRunKosten("monthly"), new Date(), (await klantVanId(supabase, clientId))?.agencyId ?? null);
  // code en bron: de wachtrij (lib/scheduler/wachtrij-kern.ts, beslisUitkomst) leest hieraan dat het plafond van dit
  // bureau dicht is (wachten, geen poging), los van een 429 van OpenRouter (overbelasting).
  if (plafond.blokkeert) return Response.json({ error: plafond.tekst, code: "ai_budget", bron: "plafond" }, { status: 429 });
  if (plafond.toestand === "bijna") logger.warn(`[plafond] ${plafond.tekst}`);

  if (automatisch && !(await magSopDraaien(supabase, clientId))) {
    return Response.json({ error: "Automatische SOP's staan uit voor dit account (dekking). Handmatig triggeren kan wel." }, { status: 403 });
  }

  // Wat van een eerdere run van deze klant nog op "running" staat zonder update na een uur, is
  // vastgelopen: afsluiten met de reden, zodat hij niet als lopend of gedraaid blijft gelden.
  // Niet in een terugtest: dat schrijft in generation_jobs.
  if (!peildatum) await ruimVastgelopenRunsOp(supabase, { clientId });

  // Gepland (CRON_SECRET en de vlag automatisch, zie lib/progress/gestart-door.ts) of handmatig: naar
  // generation_jobs.triggered_by, zodat het slagingspercentage en het logboek die twee uit elkaar
  // kunnen houden.
  const triggeredBy = peildatum ? "terugtest" : gestartDoorUitVerzoek(request.headers, automatisch);

  // De run zelf. In een terugtest krijgt hij de terugtestclient (lib/terugtest/client.ts) en gaat de
  // uitvoer naar een bestand; de parameter heet bewust `supabase`, zodat de body gelijk blijft.
  const voerUit = async (supabase: SupabaseClient): Promise<Response> => {
  try {
    if (adapter.channel === "meta_ads") {
      return await runMetaMonthlyAnalysis(supabase, adapter, clientId, jobId, triggeredBy, evalCapture);
    }
    if (adapter.channel === "linkedin_ads") {
      return await runLinkedinMonthlyAnalysis(supabase, adapter, clientId, jobId, triggeredBy, evalCapture);
    }
    if (adapter.channel === "microsoft_ads") {
      return await runMicrosoftMonthlyAnalysis(supabase, adapter, clientId, jobId, triggeredBy, evalCapture);
    }
    // Vanaf hier tellen de LLM-calls van deze run, zodat de cachesamenvatting aan het eind
    // niet die van een eerdere analyse in hetzelfde proces meepakt.
    const callMark = callLogMark();
    const now = analyseNu();
    const currentMonth = now.getMonth() + 1;
    const analysisYear = currentMonth === 1 ? now.getFullYear() - 1 : now.getFullYear();
    const lastCompleteMonth = currentMonth === 1 ? 12 : currentMonth - 1;
    // De laatste dag van de analysemaand als kalenderdatum (Date.UTC): met de lokale constructor
    // gaf fmt() (toISOString) op een machine in Europe/Amsterdam de dag ervoor (28 feb werd 27 feb).
    const periodEndDate = new Date(Date.UTC(analysisYear, lastCompleteMonth, 0));
    const periodEnd = fmt(periodEndDate);
    const periodStart = monthsAgo(13);
    // De voorbereide context wordt hier bewust NIET uit analysis_prepared_context gelezen, maar elke
    // run vers opgebouwd. Een opgeslagen rij heeft geen geldigheidsregel: hij hoort bij (klant,
    // maand) en niets wist hem, niet de sync, niet de demo-seed. Na een nieuwe koppeling of sync, of
    // een herseede demo, zou een tweede run van dezelfde maand de account- en campagnemaanden niet
    // meer lezen en met de oude feiten en de oude stapbeschikbaarheid werken. Sinds april faalde
    // elke opslag (42P10, supabase-onderzoek B1), dus bouwde in de praktijk elke run al vers op; met
    // de sleutel van migratie 116 zou de cache stil weer aangaan. Wil je hem terug, geef hem dan
    // eerst een geldigheidsregel (bv. prepared_at na de laatste geslaagde sync van de klant) en zet
    // dan pas getPreparedContext (lib/analysis/monthly-prepared-context.ts) hier terug.
    let preparedContext: AnalysisPreparedContextRow | null = null;
    const usePreparedSummary = false;

    await createProgressJob(supabase, {
      jobId,
      clientId,
      triggeredBy,
      jobType: "monthly_sop",
      initialMessage: "Analyse wordt voorbereid...",
      metadata: { sop_type: adapter.sopTypeKey },
    });
    await updateProgressPhase(supabase, {
      jobId,
      phaseKey: "init",
      message: "Analyseperiode en context initialiseren...",
    });

    // Phase 1: Fetch all Supabase data + client context + forecast targets in parallel
    await updateProgressPhase(supabase, {
      jobId,
      phaseKey: "fetch_data",
      message: "Analyse-data voor account, campagnes en dimensies ophalen...",
    });
    // Een lezer die faalt, is "geen rijen" met een logregel, geen afgebroken run (zoals vóór ronde 3).
    const leesFout = (bron: string) => (e: unknown): Gelezen => {
      logger.warn(`[monthly] ${bron} niet geladen`, { clientId, fout: e instanceof Error ? e.message : String(e) });
      return { data: [], afgekapt: false };
    };
    // Voor de lezers met een eigen blok (bronnen-blokken.ts): een leesfout houdt `leesfout` bij, zodat het blok "onbekend"
    // zegt en niet "er is geen ..." (review 16 december 2026).
    const metLeesfout = (lezing: Promise<Gelezen>, bron: string): Promise<Gelezen & { leesfout: boolean }> =>
      lezing.then((r) => ({ ...r, leesfout: false }), (e: unknown) => ({ ...leesFout(bron)(e), leesfout: true }));
    const [
      accountRes, weeklyRes, campaignRes, adgroupRes, isRes, searchRes,
      accountYoyRes, campaignYoyRes, campaignMetaRes,
      creativeRes, audienceRes, deviceRes, countryRes, countryYoyRes, networkRes, scheduleRes, productRes,
      keywordRes, enrichedProductRes, checkoutRes,
      plaatsingRes, rsaAssetRes, apparaatCampagneRes, feedKoppeling,
      clientCtx, targetResult,
    ] = await Promise.all([
      usePreparedSummary
        ? Promise.resolve({ data: [] as Record<string, unknown>[] })
        : supabase.from("ads_account_monthly").select("*").eq("client_id", clientId).gte("month", periodStart).lte("month", periodEnd).order("month"),
      // Alleen hele weken tot en met het einde van de focusmaand, met waarde (ronde 3): de week van 30 november liep
      // anders als week van november mee, en de weekverdeling binnen de maand had geen waarde.
      laadAccountWeken(supabase, clientId, monthsAgo(2), periodEnd).catch(leesFout("accountweken")),
      // Review r11, punt 4: gepagineerd op een unieke volgorde (maand, campagne). Zonder range stopte PostgREST op 1.000 rijen,
      // en op volgorde van maand valt dan de NIEUWSTE maand (de focusmaand) het eerst weg: campagnes met kosten kregen zo
      // "geen kosten in de focusmaand". Kan de lezing toch afgekapt zijn, dan geeft de stand van het account geen kostenoordeel.
      usePreparedSummary
        ? Promise.resolve({ data: [] as Record<string, unknown>[], afgekapt: false })
        : alleRijen<Record<string, unknown>>((van, tot) => supabase.from("ads_campaign_monthly").select("*").eq("client_id", clientId).gte("month", periodStart).lte("month", periodEnd).order("month").order("campaign_id").range(van, tot), "ads_campaign_monthly")
          .then(({ rijen, afgekapt }) => { if (afgekapt) logger.warn("[monthly] campagnemaanden afgekapt", { clientId, rijen: rijen.length }); return { data: rijen, afgekapt }; })
          .catch(leesFout("campagnemaanden")),
      // Gepagineerd: bij 1.084 rijen stopte PostgREST op 1.000 en kwam van november maar 75 van de 159
      // groepen binnen (review B1, GO4). Het feitenblad rekent met deze rijen.
      laadAdvertentiegroepenMaanden(supabase, clientId, periodStart, periodEnd),
      supabase.from("ads_campaign_impression_share").select("*").eq("client_id", clientId).gte("month", monthsAgo(6)).lte("month", periodEnd).order("month"),
      // Alleen de focusmaand: zonder dit filter kwamen er rijen uit de lopende maand mee (maandrun 8 december). Alle rijen
      // (gepagineerd), niet de 500 duurste: bij de klant van de jury waren het er 894, en het blad wist dat niet.
      laadVerspillendeTermen(supabase, clientId, periodEnd.slice(0, 7), periodEnd).catch(leesFout("verspillende zoektermen")),
      usePreparedSummary
        ? Promise.resolve({ data: [] as Record<string, unknown>[] })
        : supabase.from("ads_account_yoy").select("*").eq("client_id", clientId).lte("month", periodEnd).order("month"),
      usePreparedSummary
        ? Promise.resolve({ data: [] as Record<string, unknown>[] })
        : supabase.from("ads_campaign_yoy").select("*").eq("client_id", clientId).lte("month", periodEnd).order("month"),
      supabase.from("ads_campaign_metadata").select("*").eq("client_id", clientId),
      // Dimensional data for new steps
      // Alle advertentierijen (gepagineerd), niet de 100 met de meeste vertoningen (besluit eigenaar 13 december 2026).
      laadAdvertentiesMaanden(supabase, clientId, monthsAgo(3), periodEnd).catch(leesFout("advertenties")),
      supabase.from("ads_audience_performance_monthly").select("*").eq("client_id", clientId).gte("month", monthsAgo(3)).lte("month", periodEnd).order("cost", { ascending: false }).order("id").limit(100),
      // Alleen het account (level = 'account'): de tabel heeft per maand ook een rij per campagne en apparaat, en de tabel
      // in de prompt van stap 10 telde het account zo twee keer (oktober 2026: 5 accountrijen plus 38 campagnerijen).
      laadApparatenAccount(supabase, clientId, monthsAgo(3), periodEnd).catch(leesFout("apparaten")),
      supabase.from("ads_country_monthly").select("*").eq("client_id", clientId).gte("month", monthsAgo(6)).lte("month", periodEnd).order("month"),
      supabase.from("ads_country_yoy").select("*").eq("client_id", clientId).lte("month", periodEnd),
      // Alle netwerkrijen (gepagineerd), niet de 100 duurste (jury maandrun 18 december 2026: 106 rijen, "deels bekeken").
      laadNetwerkenMaanden(supabase, clientId, monthsAgo(3), periodEnd).catch(leesFout("netwerken")),
      // Alle uurcellen, niet de 200 duurste (maandrun 8 december), en ALLEEN als het venster van de sync in de focusmaand
      // valt: de sync schrijft één venster van veertien maanden tot vandaag, en stap 12 gaf daarop een oordeel "in
      // november" (jury 11 december). Past het niet, dan geen rijen en "niet in deze periode beschikbaar".
      laadUurschema(supabase, clientId, periodEnd.slice(0, 7), periodEnd)
        .catch((e: unknown): GelezenUurschema => { logger.warn("[monthly] uurschema niet geladen", e); return { data: [], afgekapt: false, past: false, beschikbaar: null }; }),
      // Alle productrijen van de drie maanden, niet de 200 duurste: het blad en de dekking weten nu of het er meer waren.
      laadProductenMaanden(supabase, clientId, monthsAgo(3), periodEnd).catch(leesFout("producten per maand")),
      // Alle rijen, niet de 300 duurste: de matchtypevergelijking en het feitenblad tellen op over alle
      // zoekwoorden (8 december: EXACT november 9.526,61 uit 300 rijen, werkelijk 12.904,71; GO4 #21).
      laadZoekwoordenMaanden(supabase, clientId, monthsAgo(3), periodEnd),
      // Alle productrijen van de drie maanden, met alleen de kolommen die stap 6 leest; stap 6 krijgt ze per product
      // opgeteld (productenGeaggregeerd). Tot 11 december: de 300 duurste DAGrijen met select * (91k tokens, een deel van
      // de producten; jury verbeterpunt 10).
      alleRijen<Record<string, unknown>>((van, tot) => supabase.from("google_ads_product_performance").select(PRODUCT_KOLOMMEN).eq("client_id", clientId).gte("date", monthsAgo(3)).lte("date", periodEnd).order("cost", { ascending: false }).order("id").range(van, tot), "google_ads_product_performance", { max: MAX_PRODUCTRIJEN_ALLE })
        .then((r) => ({ data: r.rijen, afgekapt: r.afgekapt }), (e: unknown) => { logger.warn("[monthly] productrijen niet geladen", e); return { data: [] as Record<string, unknown>[], afgekapt: false }; }),
      supabase.from("google_ads_checkout_funnel").select("*").eq("client_id", clientId).gte("date", monthsAgo(3)).lte("date", periodEnd).order("date"),
      // Tot 16 december 2026 klaar maar niet aangeroepen (jury 12 december: het Display-lek, de apparaten per campagne en
      // of een campagne dynamisch is, kwamen niet in de prompt). Zelfde venster als de andere dimensies (drie maanden).
      metLeesfout(laadVideoPlaatsingen(supabase, clientId, monthsAgo(3), periodEnd), "plaatsingen"),
      metLeesfout(laadRsaAssets(supabase, clientId, monthsAgo(3), periodEnd), "RSA-assets"),
      metLeesfout(laadApparatenCampagne(supabase, clientId, monthsAgo(3), periodEnd), "apparaten per campagne"),
      // Null bij een leesfout of zonder de kolommen (migratie 135): dan is "dynamisch" onbekend, niet "geen feed".
      laadFeedKoppeling(supabase, clientId),
      fetchClientContext(supabase, clientId),
      computeAnalysisTargets(supabase, clientId),
    ]);

    // Niets ingesteld (clientCtx.bron "geen"): het accounttype wordt hieronder, na de diagnoses, een
    // AANNAME uit de data met de vraag om bevestiging (GO7), niet stil "E-commerce (ROAS)".
    let { accountType } = clientCtx;
    let goalsSection = clientCtx.goalsSection;
    // E1-wiring: het geheugenblok eenmalig ophalen voor de lus (niet per step). Zie
    // buildGeheugenMetTaken voor wat erin zit en waarom het één argument is; dat stond hier
    // inline tot Meta en LinkedIn hetzelfde blok nodig hadden.
    const geheugenMetTaken = await buildGeheugenMetTaken({
      supabase, clientId, voorDatum: periodEnd, sopType: adapter.sopTypeKey, cadans: "monthly",
    });

    // A-track: de deterministisch gedetecteerde signalen en cross-checks, eenmalig voor de
    // lus. Zelfde principe als het geheugenblok: een lege sectie geeft byte-identieke
    // prompts, dus een account zonder signalen merkt niets.
    const analysisMonth = periodEnd.slice(0, 7);
    const prevMonthDate = new Date(periodEndDate.getFullYear(), periodEndDate.getMonth() - 1, 1);
    const prevMonth = `${prevMonthDate.getFullYear()}-${String(prevMonthDate.getMonth() + 1).padStart(2, "0")}`;

    // De wijzigingshistorie bepaalt of concurrentiedruk bewezen mag heten. CONSERVATIEVE
    // REGEL: nul rijen in de analysemaand telt als bron-onbekend (null), niet als "geen
    // wijzigingen". Een actief account zonder enige wijziging is onwaarschijnlijker dan een
    // niet-gevulde bron, en over-claimen is de duurdere fout.
    // De uitsluitingen voor de conflictdetector: gepagineerd, alleen in de campagnes met een eigen zoekwoord in de focusmaand
    // (review 11 december 2026: zonder paginering gaf PostgREST hoogstens 1.000 rijen, en nooit een gedeelde lijst).
    const negativesRes = await leesUitsluitingenInCampagnes(supabase, clientId, [...new Set(((keywordRes.data ?? []) as Record<string, unknown>[])
      .filter((k) => String(k.month ?? "").slice(0, 7) === analysisMonth).map((k) => String(k.campaign_name ?? "")))])
      .catch((e: unknown) => { logger.warn("[monthly] uitsluitingen niet geladen; de conflictdetector ziet er geen", e); return { rijen: [], afgekapt: false }; });
    if (negativesRes.afgekapt) logger.warn("[monthly] uitsluitingen afgekapt op het plafond; de conflictdetector ziet niet alles", { clientId });

    // Gepagineerd met een unieke volgorde (review ronde 2 maandanalyse): ongepagineerd gaf PostgREST hoogstens 1.000 rijen in
    // willekeurige volgorde, en vielen bijvoorbeeld de productgroepbiedingen van de Catch-detector stil weg.
    const changeHistoryRes = await alleRijen<Record<string, unknown>>((van, tot) => supabase
      .from("ads_change_history")
      // De details ook: de wijzigingsdetector (diagnose.ts, A-08) maakt er W-feiten van. select("*"): ook client_type
      // (wie wijzigde, migratie 135; Auto-Apply gemeten in plaats van uit het e-mailadres) zonder de kolom te noemen.
      .select("*")
      .eq("client_id", clientId)
      .gte("change_datetime", `${analysisMonth}-01`)
      .lte("change_datetime", `${periodEnd}T23:59:59`)
      .order("change_datetime", { ascending: true })
      .order("id")
      .range(van, tot), "ads_change_history", { max: 10_000 })
      .then((r) => {
        if (r.afgekapt) logger.warn("[monthly] wijzigingen van de focusmaand afgekapt op het plafond", { clientId });
        return { data: r.rijen as Record<string, unknown>[] | null, error: null as null | { message: string } };
      }, (e: unknown) => ({ data: null as Record<string, unknown>[] | null, error: { message: e instanceof Error ? e.message : String(e) } }));
    const changeHistoryRows = (changeHistoryRes.data ?? []) as unknown as ChangeHistoryRow[];
    // Alle wijzigingen van NA de focusmaand (elk resource_type, ook uitsluitingen): voor de actiepoort tegen recente eigen
    // wijzigingen, de uitsluitingen die in de focusmaand nog niet bestonden, en Auto-Apply (hieronder).
    const naFocusRijenRes = await alleRijen<Record<string, unknown>>((van, tot) => supabase
      .from("ads_change_history")
      .select("*")
      .eq("client_id", clientId)
      .gt("change_datetime", `${periodEnd}T23:59:59`)
      .order("change_datetime", { ascending: false })
      .order("id")
      .range(van, tot), "ads_change_history", { max: 10_000 })
      .then((r) => ({ data: r.rijen, error: null as null | { message: string } }),
        (e: unknown) => ({ data: [] as Record<string, unknown>[], error: { message: e instanceof Error ? e.message : String(e) } }));
    // Jury maandrun 12 december 2026, fout a: de eigen wijzigingen (geen Auto-Apply) van na de focusmaand of van de laatste
    // 14 dagen. Een actie die er een terugdraait, wordt een evaluatiepunt met datum (recente-wijzigingen.ts).
    const eigenRecent = eigenWijzigingen(
      [...changeHistoryRows as unknown as Record<string, unknown>[], ...naFocusRijenRes.data].filter((r) => !isAutoApply(r)),
      { focusEind: periodEnd, vandaag: analyseNu().toISOString().slice(0, 10) },
    );
    const uitsluitingenNaFocus = negatievenNaFocus(eigenRecent, periodEnd);

    // De zoektermvolumes: de DERDE onafhankelijke bron voor de marktshift-bevestiging.
    // ads_search_terms_monthly wordt wel gesynct maar werd door deze route niet geladen
    // (searchRes haalt de wasteful-tabel op, een andere bron met een ander doel).
    // Gepagineerd: PostgREST geeft er anders hooguit 1.000 (maandrun 8 december: 1.139 rijen).
    const termsRes = await laadZoektermenMaanden(supabase, clientId, `${prevMonth}-01`, periodEnd)
      .catch((e: unknown) => { logger.warn("[monthly] zoektermen per maand niet geladen", e); return { data: [] as Record<string, unknown>[], afgekapt: false }; });
    if (termsRes.afgekapt) logger.warn("[monthly] ads_search_terms_monthly afgekapt op het plafond; rangorde en volumes zijn onvolledig", { clientId });
    // Zoektermrijen die groter zijn dan hun campagne meten iets anders (maandrun 8 december: een term
    // met 131.104 vertoningen in een campagne met 4.845). Die campagnemaanden voeden geen detector.
    const { rijen: termRijen, overschrijdingen: termOverschrijdingen } = zonderTermenBovenCampagne(
      termsRes.data ?? [],
      (campaignRes.data ?? []) as Record<string, unknown>[],
    );
    if (termOverschrijdingen.length > 0) logger.warn("[monthly] zoektermen boven hun campagne; die campagnemaanden tellen niet mee", { clientId, aantal: termOverschrijdingen.length });
    const volumeFor = (m: string): number | null => {
      const rows = termRijen.filter((r) => String(r.month ?? "").slice(0, 7) === m);
      return rows.length > 0 ? rows.reduce((acc, r) => acc + Number(r.impressions ?? 0), 0) : null;
    };

    // Pakket 1 van het sync-advies (migratie 135, lib/analysis/maand-v3/sync-stand.ts): de catalogus, de status van
    // advertenties, PMax-assets en zoekwoorden, de doelgroeplijsten, de meetinstellingen en de PMax-zoektermen. Een bron
    // die niet gemeten is (geen tabel of kolom), is null en geeft geen feit: de detectoren zeggen dan wat ze vóór pakket 1
    // zeiden. Gooit nooit; een leesfout is een logregel.
    // Auto-Apply (AA-01): van het begin van de focusmaand tot vandaag (in een terugtest de peildatum), zodat een maand die
    // later wordt geanalyseerd zijn eigen Auto-Apply-wijzigingen niet kwijtraakt (review 11 december 2026).
    const syncStand = await laadSyncStand(supabase, clientId, `${prevMonth}-01`, periodEnd, undefined, {
      vanaf: new Date(dagBeginInAmsterdam(`${periodEnd.slice(0, 7)}-01`)), nu: analyseNu(),
    });
    if (syncStand.fouten.length > 0) logger.warn("[monthly] standen van pakket 1 deels niet gelezen; die bronnen zijn niet gemeten", { clientId, fouten: syncStand.fouten });
    // Jury maandrun 19 december 2026, verbeterpunt 10: het eigen merk (de website uit de klantfeiten, anders de accountnaam),
    // zodat het merk van een fabrikant in de merkcampagne niet als eigen merk telt (diagnose-feiten.ts, merkwoordenUit).
    // Eén rij per klant; een leesfout is "onbekend", geen afgebroken run.
    const eigenMerk = await (async () => {
      const web = await leesWebsiteFeitenOfNull(supabase, clientId).catch(() => null);
      if (web?.website) return web.website;
      const { data } = await supabase.from("accounts").select("name").eq("client_id", clientId).limit(1);
      return (data?.[0] as { name?: string } | undefined)?.name ?? null;
    })().catch(() => null);

    // Nieuw: de PMax-zoekcategorieën. Faalt deze query, dan blijft de lijst leeg en zegt de
    // kannibalisatie-check dat er iets ontbreekt -- geen reden om de hele analyse te laten vallen.
    // Jury maandrun 19 december 2026, punt 8 (data-die-er-is.ts): de assetgroepen van Performance Max voor stap 8, de focusmaand
    // en de maand ervoor (één rij per groep per maand; begrensd). Een leesfout is "geen assetgroepen" met een logregel.
    const assetgroepRes = await laadAssetgroepen(supabase, clientId, `${prevMonth}-01`, periodEnd)
      .catch((e: unknown) => { logger.warn("[monthly] assetgroepen niet geladen; stap 8 ziet alleen de advertenties", { clientId, fout: e instanceof Error ? e.message : String(e) }); return { data: [] as Record<string, unknown>[], afgekapt: false }; });
    const pmaxCatsRes = await supabase
      .from("ads_pmax_search_categories")
      .select("category_label")
      .eq("client_id", clientId)
      .gte("month", `${prevMonth}-01`)
      .lte("month", periodEnd);

    // Budget en benutting van afgesloten maanden zijn onbekend: de sync schreef tot 9 december het
    // budget van de dag van de sync over alle maanden heen (lib/sync/budget-stand.ts).
    const isRijen = zonderHistorischBudget((isRes.data ?? []) as Record<string, unknown>[], analyseNu().toISOString().slice(0, 10));
    const yoyRowForMonth = (accountYoyRes.data ?? []).find((r) => String(r.month ?? "").slice(0, 7) === analysisMonth) as { impressions_yoy_pct?: number | null } | undefined;
    // De reeks en jaar op jaar uit de maandtabellen; ads_*_yoy wordt door geen sync gevuld.
    const maandreeks = analyseerMaandreeks((accountRes.data ?? []) as MaandbronRij[], analysisMonth);
    const typeYoy = campagnetypeYoy((campaignRes.data ?? []) as MaandbronRij[], analysisMonth, (campaignMetaRes.data ?? []) as MaandbronRij[]);
    const signalsSection = buildGoogleSignalsSection({
      periodMonth: analysisMonth,
      prevMonth,
      campaignIs: isRijen as unknown as CampaignIsRow[],
      campaignMonthly: (campaignRes.data ?? []) as unknown as CampaignMonthlyRow[],
      keywords: (keywordRes.data ?? []) as unknown as KeywordMonthlyRow[],
      schedule: (scheduleRes.data ?? []) as unknown as ScheduleRow[],
      networks: (networkRes.data ?? []) as unknown as NetworkMonthlyRow[],
      devices: (deviceRes.data ?? []) as unknown as DeviceMonthlyRow[],
      pmaxCampaignNames: (campaignMetaRes.data ?? [])
        .filter((m) => String((m as { campaign_type?: string }).campaign_type ?? "").toUpperCase().includes("PERFORMANCE_MAX"))
        .map((m) => String((m as { campaign_name?: string }).campaign_name ?? ""))
        .filter((n) => n.length > 0),
      // De sync schrijft *_yoy_pct als PROCENT; de detector verwacht een relatieve fractie.
      // De detector rekent op search-campagnes: dus de Search-impressies jaar op jaar, niet het
      // accounttotaal met Display en Shopping (dat gaf "krimpende zoekmarkt" bij Search +69%).
      yoyImpressionsDeltaFraction: zoekImpressiesYoyFractie(typeYoy) ?? (yoyRowForMonth?.impressions_yoy_pct != null ? Number(yoyRowForMonth.impressions_yoy_pct) / 100 : null),
      searchTermsVolume: volumeFor(analysisMonth),
      prevSearchTermsVolume: volumeFor(prevMonth),
      searchTerms: termRijen as unknown as SearchTermMonthlyLite[],
      // De PMax-zoekcategorieën voor de kannibalisatie-check. Zelfde venster als de zoektermen.
      pmaxCategoryLabels: (pmaxCatsRes.data ?? []).map((r) => String((r as { category_label?: string }).category_label ?? "").trim()).filter((x) => x.length > 0),
      // Review pakket 1, punt 8: met de zoektermen van Performance Max (migratie 135) de overlap GEWOGEN NAAR KOSTEN (het
      // deel van de PMax-zoektermkosten op termen die ook in Search kosten hadden), niet de long-tail-termen als tokens
      // tussen de categorieën (die verdunden de tokenoverlap). Null: niet gemeten, dan de tokenoverlap op categorieën.
      pmaxKostenOverlap: pmaxKostenOverlap(syncStand.pmaxZoektermen, (termsRes.data ?? []) as Record<string, unknown>[], analysisMonth,
        (c) => (campaignMetaRes.data ?? []).some((m) => String((m as { campaign_name?: string }).campaign_name ?? "") === c && String((m as { campaign_type?: string }).campaign_type ?? "").toUpperCase() === "SEARCH"))?.aandeel ?? null,
      // Een uitsluiting die pas na de focusmaand bestond, is geen oorzaak van iets in de focusmaand (jury 12 december, fout a).
      negatives: negativesRes.rijen.filter((r) => !uitsluitingenNaFocus.has(`${String(r.campaign_name ?? "").toLowerCase()}|${String(r.keyword_text ?? "").toLowerCase()}`)) as unknown as NegativeKeywordRow[],
      changeHistory: changeHistoryRows.length > 0 ? changeHistoryRows : null,
      hasPmaxCampaign: (campaignMetaRes.data ?? []).some((m) => String((m as { campaign_type?: string }).campaign_type ?? "").toUpperCase().includes("PERFORMANCE_MAX")),
    }).section;

    const accountData = accountRes.data ?? [];

    // Datastand-poort (3 september 2026). De analysemaand is de laatste afgesloten maand; staat
    // die niet in ads_account_monthly, dan draait de hele dertienstappenpijplijn op een lege
    // maand -- en dat gebeurde: de sync stond sinds april stil en de augustusanalyse liep gewoon
    // door, tegen betaalde modelcalls. Geen data voor de analysemaand is een harde stop met de
    // reden erbij, geen waarschuwing die niemand leest.
    const datastand = await datastandVoorKlant(supabase, clientId);
    const datastandFout = datastandBlokkade(datastand);
    if (datastandFout) {
      await markProgressFailed(supabase, { jobId, errorMessage: datastandFout });
      return Response.json({
        error: datastandFout,
        datastand,
        action: "Sync de data via POST /api/sync, of herstel de Google Ads-koppeling van het bureau.",
      }, { status: 409 });
    }

    // Fase 2 (docs/MASTERPLAN.md): cpa/roas-targets en hun plausibiliteit komen sinds
    // 2026-08-15 uitsluitend nog uit client_targets, nooit meer uit kpi_targets. Tot dan
    // bestonden er twee onafhankelijke lezingen van in wezen hetzelfde getal (kpi_targets hier,
    // client_targets in het "W1.1c"-blok verderop) die uiteen konden lopen en allebei in de
    // prompt konden belanden. Eén keer opgehaald, drie keer gebruikt: goalsSection (hieronder),
    // het configured-targets-blok en de comparison-facts (verderop in dit bestand).
    const { data: configuredTargetRows } = await supabase
      .from("client_targets")
      .select("channel, metric, target_value, valid_from, valid_to")
      .eq("client_id", clientId)
      .eq("channel", "google_ads");
    const configuredTargets = resolveTargets(
      ((configuredTargetRows ?? []) as Array<Record<string, unknown>>).map((row) => ({
        channel: String(row.channel),
        metric: String(row.metric),
        targetValue: Number(row.target_value),
        validFrom: String(row.valid_from),
        validTo: row.valid_to == null ? null : String(row.valid_to),
      })) as TargetRow[],
      "google_ads",
      periodEnd
    );

    let goalsTargetsImplausible = false;
    if (clientCtx.goalsConfig) {
      // cpaTarget/roasTarget komen niet meer uit clientCtx.goalsConfig (kpi_targets) -- de
      // overige velden (omzet/conversie-doelen, primaire actie) hebben geen client_targets-
      // equivalent en blijven gewoon uit kpi_targets komen. De plausibiliteit van cpa/roas wordt
      // hieronder in het configured-targets-blok getoond, niet hier nog een keer.
      goalsSection = buildGoalsSection({
        ...(clientCtx.goalsConfig as unknown as Parameters<typeof buildGoalsSection>[0]),
        cpaTarget: configuredTargets.cpa ?? 0,
        roasTarget: configuredTargets.roas ?? 0,
      });
    }
    if (!usePreparedSummary && accountData.length === 0) {
      const freshness = await checkDataFreshness(supabase, clientId);
      await markProgressFailed(supabase, {
        jobId,
        errorMessage: rustigeZin(freshness),
      });
      return Response.json({
        error: freshness.message,
        freshnessStatus: freshness.freshnessStatus,
        lastSyncAt: freshness.lastSyncAt,
        action: freshness.freshnessStatus === "missing"
          ? "Sync de data via POST /api/sync met { client_id: \"...\", }"
          : "Data is aanwezig maar leeg voor de gevraagde periode.",
      }, { status: 404 });
    }

    const weeklyData = weeklyRes.data ?? [];
    const campaignData = campaignRes.data ?? [];
    // F4: canonical metric map uit dezelfde rijen die de prompts voeden, voor claim-consistentie.
    const canonicalMetricMap = buildCanonicalMetricMap(
      campaignData as Record<string, unknown>[],
      accountData as Record<string, unknown>[],
      periodStart,
      periodEnd
    );
    const adgroupData = adgroupRes.data ?? [];
    const isData = isRijen;
    // Met het aantal campagnes per term uit de maandtabel: de wasteful-tabel telt een term op over campagnes.
    const verspildeTermen = verspillendeTermenInFocusmaand(searchRes.data ?? [], analysisMonth, campagnesPerTerm(termRijen, analysisMonth));
    const searchData = verspildeTermen as unknown as Record<string, unknown>[];
    const accountYoyData = accountYoyRes.data ?? [];
    const campaignYoyData = campaignYoyRes.data ?? [];
    // Review pakket 1, punt 5: een rij die de laatste sync niet meer opleverde (campagne gepauzeerd of verwijderd) is
    // niet actief, en haar biedstatus van toen telt niet (markeerVerouderdeMeta).
    const campaignMetaData = markeerVerouderdeMeta((campaignMetaRes.data ?? []) as Record<string, unknown>[]);
    // Dimensional data
    const creativeData = creativeRes.data ?? [];
    const audienceData = audienceRes.data ?? [];
    // Pakket 1 (review punt 9): welke doelgroeplijsten verkeer hadden in een campagne (user_list_id, migratie 135).
    const doelgroeplijsten = markeerGetargeteLijsten(syncStand.doelgroeplijsten, audienceData as Record<string, unknown>[]);
    const deviceData = deviceRes.data ?? [];
    // De apparaten PER CAMPAGNE (level = 'campaign'): alleen het blad (met de campagne erbij) en het blok van stap 10; nooit
    // bij deviceData optellen (dan telt het account dubbel).
    const apparaatCampagneData = apparaatCampagneRes.data ?? [];
    const plaatsingData = plaatsingRes.data ?? [];
    const rsaAssetData = rsaAssetRes.data ?? [];
    // Jury maandrun 19 december 2026, punt 8 (data-die-er-is.ts): de data die er is, ook gebruiken. De assetgroepen en de
    // PMax-assets (stap 8), de doelgroeplijsten (stap 9, het aanbod en R13-RLSA) en de PMax-zoektermen van de focusmaand
    // (A3), met de kosten van de PMax-campagnes in die maand voor de dekking van de termen.
    const assetgroepData = assetgroepRes.data;
    const pmaxAssetData = syncStand.pmaxAssets ?? [];
    const doelgroeplijstData = syncStand.doelgroeplijsten ?? [];
    const pmaxNamen = new Set((campaignMetaData as Record<string, unknown>[]).filter((m) => String(m.campaign_type ?? "").toUpperCase().includes("PERFORMANCE_MAX")).map((m) => String(m.campaign_name ?? "")));
    const pmaxKostenFocus = (campaignData as Record<string, unknown>[])
      .filter((r) => String(r.month ?? "").slice(0, 7) === analysisMonth && (pmaxNamen.has(String(r.campaign_name ?? "")) || String(r.campaign_type ?? "").toUpperCase().includes("PERFORMANCE_MAX")))
      .reduce((som, r) => som + (Number(r.cost) || 0), 0);
    const pmaxZoektermData = (syncStand.pmaxZoektermen ?? []).filter((r) => String(r.month ?? "").slice(0, 7) === analysisMonth);
    const pmaxStand = pmaxTermStand(pmaxZoektermData, analysisMonth, pmaxKostenFocus);
    const countryData = countryRes.data ?? [];
    // De regio's binnen het land (jury maandrun 11 december 2026, fout h): stap 9 en het feitenblad. Een ontbrekende tabel
    // of een fout is "geen regio's", geen afgebroken run.
    const REGIO_LIMIET = 2000;
    const regioRes = await supabase.from("ads_region_monthly")
      .select("region_name, region_code, country_code, month, cost, conversions, conversions_value, clicks, impressions")
      .eq("client_id", clientId).gte("month", monthsAgo(3)).lte("month", periodEnd)
      .order("month").order("cost", { ascending: false }).order("id").limit(REGIO_LIMIET);
    if (regioRes.error) logger.warn("[monthly] regio's niet geladen; stap 9 ziet alleen de landen", { clientId, fout: regioRes.error.message });
    const regioData = (regioRes.error ? [] : regioRes.data ?? []) as Record<string, unknown>[];
    const countryYoyData = countryYoyRes.data ?? [];
    const networkData = networkRes.data ?? [];
    const scheduleData = scheduleRes.data ?? [];
    if (scheduleRes.afgekapt) logger.warn("[monthly] uurschema afgekapt op zijn plafond; dag- en uurverdeling onvolledig", { clientId });
    const productData = productRes.data ?? [];
    const keywordData = keywordRes.data ?? [];
    const enrichedProductData = enrichedProductRes.data ?? [];
    const productenStap6 = productenGeaggregeerd(enrichedProductData as Record<string, unknown>[], MAX_PRODUCT_RIJEN, { focusMaand: analysisMonth });
    const advertentiesStap8 = advertentiesGeaggregeerd(creativeData as Record<string, unknown>[], undefined, { focusMaand: analysisMonth });
    // G4: live-termenset (campagnenamen, zoektermen, productnamen) voor de wereldkennis-check.
    const liveTermSet = Array.from(new Set([
      ...campaignData.map((row: Record<string, unknown>) => String(row.campaign_name || "")),
      ...searchData.map((row: Record<string, unknown>) => String(row.search_term || "")),
      ...productData.map((row: Record<string, unknown>) => String(row.product_title || "")),
    ].map((term) => term.toLowerCase().trim()).filter((term) => term.length >= 3)));
    const checkoutData = checkoutRes.data ?? [];
    // Merchant live alleen met de Google Ads-koppeling van het bureau van deze klant, nooit het
    // platformtoken (lib/tenancy/credentials.ts). Niet blokkeren: de maandanalyse leest de
    // gesynchroniseerde tabellen; zonder koppeling valt alleen de live Merchant-aanvulling weg
    // (cache of "unavailable"). Hier en niet vóór de kanaalsplitsing: Meta, LinkedIn en Microsoft
    // hebben deze lezing niet nodig.
    // In een terugtest niet: de Merchant API geeft de stand van NU, van na de peildatum. Dan wordt
    // ook de koppeling niet opgezocht: een terugtest doet geen live Google-aanroep en vraagt dus geen
    // bureaukoppeling.
    const merchantSync = actieveTerugtest()
      ? merchantOvergeslagenInTerugtest()
      : await syncMerchantProductSnapshots({
        supabase,
        clientId,
        credentials: await merchantCredentialsVanBureau(supabase, clientId),
      });

    // W1.1c: het contextblok voor de al hierboven opgehaalde ingestelde targets (client_targets).
    const configuredBlock = buildConfiguredTargetsBlock(
      configuredTargets,
      targetActualsFromMonthly(accountData as Array<{ month?: string; cost?: number; conversions?: number; conversions_value?: number }>)
    );
    const configuredTargetsText = configuredBlock ? `\n\n${configuredBlock.text}` : "";
    if (configuredBlock?.anyImplausible) goalsTargetsImplausible = true;

    // De valuta van het account (lib/tenancy/klant-valuta.ts): bedragen in de prompt, in de stappen
    // (runStep via shared) en in het rapport. EUR: alles zoals het was. Onbekend: geen teken.
    const valuta = await leesKlantValuta(supabase, clientId);

    // Format monthly targets from forecast engine
    const geenMaandtargets = geenMaandtargetsTekst(targetResult);
    const targetText = geenMaandtargets ? geenMaandtargets + configuredTargetsText : targetResult
      ? `\n\n## Maandtargets (berekend door forecast engine, zelfde als dashboard)
${targetResult.monthlyExpected.map((t) => `- Maand ${t.month}: ${maandtargetRegel(t, (v) => metValutateken(v, valuta), { metSpend: true })}`).join("\n")}
Analyse maand: ${lastCompleteMonth} (${["Jan","Feb","Mrt","Apr","Mei","Jun","Jul","Aug","Sep","Okt","Nov","Dec"][lastCompleteMonth - 1]} ${analysisYear})
${verwachtDezeMaandRegel(targetResult.monthlyExpected[lastCompleteMonth - 1])}` + configuredTargetsText
      : configuredTargetsText;

    // Format campaign metadata for user message
    const activeCampaigns = campaignMetaData.filter((cm: Record<string, unknown>) => {
      const status = String(cm.serving_status || "").toUpperCase();
      return status === "ELIGIBLE" || status === "SERVING" || status === "ENABLED";
    });
    const pausedCampaigns = campaignMetaData.filter((cm: Record<string, unknown>) => {
      const status = String(cm.serving_status || "").toUpperCase();
      return status !== "ELIGIBLE" && status !== "SERVING" && status !== "ENABLED";
    });

    // Budget en strategie zijn de stand van VANDAAG (Google bewaart geen budget per maand); een doel
    // van 0 is "onbekend" (de sync schrijft 0 als het doel niet in het veld van de strategie staat).
    const campaignMetaText = campaignMetaData.length > 0
      ? "\n\n## Campaign Metadata (stand van vandaag, niet van de analysemaand)\n" + campaignMetaData.map((cm: Record<string, unknown>) =>
          `- ${cm.campaign_name}: type=${cm.campaign_type}, bidding=${cm.bidding_strategy}, target=${Number(cm.bidding_strategy_target) > 0 ? cm.bidding_strategy_target : (cm as { bidding_target_bron?: string | null }).bidding_target_bron === "geen" ? "geen doel" : "onbekend"}, budget vandaag=${metValutateken(String(cm.budget_amount), valuta)}/dag, status=${cm.serving_status}${campagneStandRegel(cm)}`
        ).join("\n")
        + (pausedCampaigns.length > 0 ? `\n\nBELANGRIJK: ${pausedCampaigns.length} campagne(s) zijn GEPAUZEERD of VERWIJDERD: ${pausedCampaigns.map((c: Record<string, unknown>) => c.campaign_name).join(", ")}. Doe GEEN aanbevelingen voor gepauzeerde/verwijderde campagnes. Vermeld ze alleen als historische context.` : "")
      : "";

    // De biedstrategie per actieve campagne voor de stappen die bied- en budgetadvies geven (7B, 9, 10,
    // 12, 13), en de actiepoort op hun acties (lib/analysis/actiepoort.ts). ~1k tokens per stap.
    const strategieen = campagneStrategieen(campaignMetaData as Record<string, unknown>[], isData as Record<string, unknown>[], analysisMonth);
    // Campagnes die na de analysemaand al gewijzigd zijn: een actie daarop wordt "evalueer eerst".
    // Alleen de resources die een W-feit kunnen zijn (nieuwe campagne/groep/budget, budget > 20%,
    // status, strategie of doel): een nieuwe uitsluiting is geen reden voor "evalueer eerst", en zo
    // blijft de lezing ruim onder het plafond van PostgREST.
    const wijzigingenNaRes = await supabase
      .from("ads_change_history")
      .select("change_datetime, campaign_name, resource_type, change_type, old_value, new_value, user_email")
      .eq("client_id", clientId)
      .in("resource_type", [...W_FEIT_RESOURCES])
      .gt("change_datetime", `${periodEnd}T23:59:59`)
      .order("change_datetime", { ascending: false })
      .limit(1000);
    const campagnesGewijzigdNa = gewijzigdNaPeriode((wijzigingenNaRes.data ?? []) as Record<string, unknown>[], periodEnd);
    // A-07: automatisch toegepaste aanbevelingen na de focusmaand, voor ELK resource_type (zoekwoorden of
    // uitsluitingen verwijderd staan op CAMPAIGN_CRITERION of AD_GROUP_CRITERION). Alleen voor de
    // wijzigingsdetector, niet voor "evalueer eerst" hierboven. Juist die zijn de recente (review B2).
    // Auto-Apply: op change_event.client_type (migratie 135) of, voor oudere rijen, op het e-mailadres (isAutoApply). De
    // kolom staat pas na 135 in de database: daarom alle rijen na de focusmaand (select("*")) en het filter in code.
    const autoApplyNaRes = { data: naFocusRijenRes.data.filter(isAutoApply).slice(0, 200), error: naFocusRijenRes.error };
    // R19/A-08: campagnes met kosten in de lopende maand (na de focusmaand). Een campagne die daar voor
    // het eerst kosten maakt, is nieuw; het feitenblad kent die maand niet.
    const lopendeMaandRes = await supabase
      .from("ads_campaign_monthly")
      .select("campaign_name, cost")
      .eq("client_id", clientId)
      .gt("month", periodEnd)
      .gt("cost", 0)
      .limit(1000);
    const strategieTabel = biedstrategieTabel(strategieen, analysisMonth, valuta);
    // Blok C4: de inventaris van de uitsluitingen in de actieve campagnes, geteld in de database (geen
    // rijen: het account van de gouden standaard heeft er 392k). Met de functie van migratie 133 ook
    // uniek, lijsten, dubbel en conflicten; zonder (of in een terugtest: daar gooit elke rpc) alleen de
    // tellingen per niveau en matchtype. Mislukt het, dan is de inventaris onbekend, geen fout van de run.
    // In een terugtest helemaal niet: de stand is altijd die van vandaag, en de proxy telt er dan 0.
    const uitsluitingenRes: { inventaris: UitsluitingenInventaris | null; fout: string | null; functieFout?: string | null } = await laadUitsluitingenInventaris(supabase, clientId, strategieen.filter((c) => c.actief).map((c) => c.naam), {
      functie: true, terugtest: !!actieveTerugtest(), zoekwoordenVanaf: monthsAgo(3),
    }).catch((e: unknown) => ({ inventaris: null, fout: e instanceof Error ? e.message : String(e) }));
    if (uitsluitingenRes.fout && !uitsluitingenRes.inventaris) logger.warn("[monthly] uitsluitingen niet geteld; de inventaris is onbekend", { clientId, fout: uitsluitingenRes.fout });
    if (uitsluitingenRes.functieFout) logger.warn("[monthly] functie uitsluitingen_inventaris faalde; terug naar de tellingen", { clientId, fout: uitsluitingenRes.functieFout });

    // Blok C-c: de conversieacties uit de sync (C6, migratie 127; zonder 127 null en vraagt de analyse ernaar),
    // en de stand van de productdata voor S-01 (C5): Shopping-productrijen en of de sync "ophalen mislukt" meldde.
    // Tot vandaag, niet tot het eind van de focusmaand: een actie die na de focusmaand verscheen (de "form send"
    // van de gouden standaard, rond 1 december) en zonder waarde converteert, staat alleen in de lopende maand
    // (review C-c, punt 5). De aandelen per actie blijven op de focusmaand en de twaalf maanden ervoor
    // (diagnose-feiten.ts filtert op de maand). In een terugtest is "vandaag" de peildatum (analyseNu).
    const conversieRes = await laadConversieacties(supabase, clientId, monthsAgo(13), analyseNu().toISOString().slice(0, 10));
    if (conversieRes.fout) logger.warn("[monthly] conversieacties niet geladen; de analyse kent ze niet", { clientId, fout: conversieRes.fout });
    // De weken voor de batchtoets (review 17 december 2026): drie maanden vóór de focusmaand tot vandaag (in een terugtest de
    // peildatum). De weken van het feitenblad (weeklyData) stoppen bij de focusmaand en zijn te weinig voor een gewoon niveau.
    // De twaalf maanden vóór het venster van de conversieacties, alleen voor "erbij gekomen" of "weer meegeteld" (review 17
    // december 2026, definitieBreuken). Null bij een leesfout: dan het woord zoals zonder deze rijen.
    const actieMaandenEerder = await laadActieMaandenEerder(supabase, clientId, monthsAgo(25), monthsAgo(14));
    // Jury maandrun 19 december 2026, punt 8 (data-die-er-is.ts): verkoop- en leadacties die aan staan, niet meetellen en
    // in de geladen maanden geen conversie hadden; een tweede, begrensde SELECT kijkt of ze in de 24 maanden ervoor een rij
    // hadden. "Sinds" is de eerste maand die echt gelezen is (de tabel of het venster, de laatste van de twee). Een
    // leesfout: geen stille acties (null), nooit een gok.
    const stilKandidaten = stilleKandidaten(conversieRes.acties, conversieRes.maanden);
    const stilRijen = stilKandidaten.length > 0
      ? await laadActieRijenSinds(supabase, clientId, stilKandidaten.map((a) => String(a.conversion_action_id ?? "")), monthsAgo(25))
        .catch((e: unknown) => { logger.warn("[monthly] stille conversieacties niet te toetsen", { clientId, fout: e instanceof Error ? e.message : String(e) }); return null; })
      : null;
    const stilSinds = stilRijen ? [stilRijen.eersteMaand, eersteMaand([{ month: monthsAgo(25) }])].filter((m): m is string => !!m).sort().at(-1) ?? null : null;
    const stilleStand = stilRijen && stilSinds ? { acties: stilleVerkoopacties(stilKandidaten, stilRijen.metRijen), sinds: stilSinds } : null;
    const batchWeken = await laadAccountWeken(supabase, clientId, batchWekenVan(analysisMonth), analyseNu().toISOString().slice(0, 10)).catch(leesFout("accountweken voor de batchtoets"));
    // C5: de custom labels over alle productrijen. Een leesfout maakt het labelfeit onbekend, geen fout van de run.
    const labelRes = await laadProductLabels(supabase, clientId, monthsAgo(3), periodEnd).catch((e: unknown) => {
      logger.warn("[monthly] productlabels niet geladen; geen labelfeit", { clientId, fout: e instanceof Error ? e.message : String(e) });
      return null;
    });
    if (labelRes?.afgekapt) logger.warn("[monthly] productlabels afgekapt; het labelfeit gaat over de geladen rijen", { clientId, geladen: labelRes.data.length });
    // Klantfeiten (migratie 129, lib/memory/klantfeiten.ts): wat de specialist, de klant of de intake vastlegde. Zonder
    // tabel een lege lijst en een logregel; geldig op vandaag (in een terugtest de peildatum).
    const klantfeitenRes = await leesKlantfeiten(supabase, clientId, analyseNu().toISOString().slice(0, 10));
    const productDimensiesRes = await supabase.from("ads_dimension_availability").select("*").eq("client_id", clientId).in("dimension", ["product", "product_performance"]);
    const productStand = productdataStand(productData as Record<string, unknown>[], (productDimensiesRes.data ?? []) as Record<string, unknown>[]);
    // De wekelijkse laag en de maandlaag van de sync (lib/sync/wekelijkse-laag.ts): per bron de datum van de laatste
    // volledige ophaal, als B-feit op het blad. Een leesfout: null (het blad zegt dan dat de stand onbekend is). In een
    // terugtest niet (de stand is die van vandaag, niet van de peildatum), en zonder enige Google-sync (demo, toets-*:
    // geseede data, geen sync_runs) ook niet: bronStandenVoorLezer.
    const laagStandRes = actieveTerugtest() ? null : await leesLaagStand(supabase, clientId);
    if (laagStandRes?.fout) logger.warn("[monthly] stand van de wekelijkse laag niet gelezen; het feitenblad zegt dat hij onbekend is", { clientId, fout: laagStandRes.fout });
    const bronStandenVoorBlad = bronStandenVoorLezer(laagStandRes, analyseNu());

    // Het feitenblad (blok B1, lib/analysis/maand-v3/): elk getal dat de analyse mag noemen, door code
    // uitgerekend uit dezelfde rijen die de stappen krijgen, met een id. De stappen krijgen hun deel in
    // het bericht ({C18} in plaats van een getypt getal); de cijferpoort toetst daarna elk getal zin
    // voor zin op waarde, label en richting, herstelt wat kan en laat weg wat niet kan.
    // Welke bronnen op hun limiet stopten: hun feiten krijgen status "afgekapt" (feitenblad.ts).
    const afgekapt: Partial<Record<FeitNiveau, Afkapping>> = {};
    const zetAfgekapt = (niveau: FeitNiveau, a: Afkapping | null) => { if (a) afgekapt[niveau] = a; };
    if (creativeRes.afgekapt) zetAfgekapt("advertentie", { bron: "ads_creative_performance", geladen: creativeData.length, limiet: null });
    zetAfgekapt("doelgroep", afkappingBijLimiet("ads_audience_performance_monthly", audienceData, 100));
    // Afgekapt alleen als de lezer zelf op zijn plafond stopte (jury 18 december: niet "precies de limiet van de query").
    if (networkRes.afgekapt) zetAfgekapt("netwerk", { bron: "ads_network_performance_monthly", geladen: networkData.length, limiet: null });
    // Uit de lezer zelf (ronde 3): een bron die op zijn plafond stopte, niet "precies de limiet van de query".
    if (productRes.afgekapt) zetAfgekapt("product", { bron: "ads_product_performance_monthly", geladen: productData.length, limiet: null });
    zetAfgekapt("regio", afkappingBijLimiet("ads_region_monthly", regioData, REGIO_LIMIET));
    if (termsRes.afgekapt) zetAfgekapt("zoekterm", { bron: "ads_search_terms_monthly", geladen: (termsRes.data ?? []).length, limiet: null });
    // De verspillende zoektermen staan ook op niveau zoekterm: stopte hun lezer, dan is dat niveau onvolledig.
    else if (searchRes.afgekapt) zetAfgekapt("zoekterm", { bron: "ads_search_terms_wasteful", geladen: (searchRes.data ?? []).length, limiet: null });
    if (scheduleRes.afgekapt) zetAfgekapt("dag", { bron: "ads_ad_schedule_performance", geladen: scheduleData.length, limiet: null });
    if (deviceRes.afgekapt) zetAfgekapt("apparaat", { bron: "ads_device_performance_monthly", geladen: deviceData.length, limiet: null });
    else if (apparaatCampagneRes.afgekapt) zetAfgekapt("apparaat", { bron: "ads_device_performance_monthly (per campagne)", geladen: apparaatCampagneData.length, limiet: null });
    if (plaatsingRes.afgekapt) zetAfgekapt("plaatsing", { bron: "ads_video_placements", geladen: plaatsingData.length, limiet: null });
    if (rsaAssetRes.afgekapt) zetAfgekapt("asset", { bron: "google_ads_rsa_assets", geladen: rsaAssetData.length, limiet: null });
    if (adgroupRes.afgekapt) zetAfgekapt("advertentiegroep", { bron: "ads_adgroup_monthly", geladen: adgroupData.length, limiet: null });
    if (keywordRes.afgekapt) zetAfgekapt("zoekwoordtype", { bron: "ads_keyword_performance_monthly", geladen: keywordData.length, limiet: null });
    // Besluit eigenaar (13 december 2026): weekdata per campagne uit de dagcijfers (ads_campaign_daily), de focusmaand met
    // de week ervoor en dezelfde weken vorig jaar. Dekken de dagrijen de maand niet, dan null en blijft de instructie
    // "geen weekdata" staan (weekcampagnes.ts).
    const dagVan = addDays(`${analysisMonth}-01`, -7);
    const dagRijen = await Promise.all([
      laadCampagneDagen(supabase, clientId, dagVan, periodEnd),
      laadCampagneDagen(supabase, clientId, addDays(dagVan, -WEEK_JAAR_DAGEN), addDays(periodEnd, -WEEK_JAAR_DAGEN)),
    ]).then(([nu, vj]) => [...nu.data, ...vj.data], (e: unknown) => { logger.warn("[monthly] dagcijfers per campagne niet geladen; geen weektabel", e); return [] as Record<string, unknown>[]; });
    const weekPerCampagne = weekCampagnes(dagRijen, analysisMonth);
    // Jury 19 december 2026, punt 4: kwam er na de oudste dagrij van de focusmaand nog waarde bij (de maandtabel tegen de
    // dagrijen; een import die later binnenkomt), dan is de hele focusmaand voorlopig. Uit rijen die al geladen zijn.
    const focusGroei = syncGroei({
      focusMaand: analysisMonth, dagRijen,
      maandWaarde: (campaignData as Record<string, unknown>[]).filter((r) => String(r.month ?? "").slice(0, 7) === analysisMonth).reduce((a, r) => a + (Number(r.conversions_value) || 0), 0),
    });
    // De productrijen van de lopende maand (na de focusmaand): het verwachte effect van een productactie noemt ook wat die
    // producten sindsdien al kostten (jury 12 december, verbeterpunt 2).
    const lopendeProductRijen = await alleRijen<Record<string, unknown>>((van, tot) => supabase.from("google_ads_product_performance").select("id,date,product_item_id,product_title,campaign_name,cost").eq("client_id", clientId).gt("date", periodEnd).order("date").order("id").range(van, tot), "google_ads_product_performance", { max: MAX_PRODUCTRIJEN_ALLE })
      .then((r) => r.rijen, (e: unknown) => { logger.warn("[monthly] productrijen van de lopende maand niet geladen", e); return [] as Record<string, unknown>[]; });
    const weekdataPerEntiteit = weekPerCampagne !== null;
    const feitenblad = bouwFeitenblad({
      focusMaand: analysisMonth,
      valuta,
      account: accountData as Record<string, unknown>[],
      campagnes: campaignData as Record<string, unknown>[],
      campagneMeta: campaignMetaData as Record<string, unknown>[],
      advertentiegroepen: adgroupData as Record<string, unknown>[],
      // Dezelfde maandtabel als de rangorde in de prompt van stap 7 (termenZonderConversies).
      zoektermen: (termsRes.data ?? []) as Record<string, unknown>[],
      verspildeTermen: searchData,
      zoekwoorden: keywordData as Record<string, unknown>[],
      advertenties: creativeData as Record<string, unknown>[],
      // Het account en per campagne: het blad houdt ze uit elkaar (een campagnerij krijgt de campagne erbij).
      apparaten: [...deviceData, ...apparaatCampagneData] as Record<string, unknown>[],
      netwerken: networkData as Record<string, unknown>[],
      // De plaatsingen (stap 12) en de RSA-assets (stap 8): de getallen in hun blokken staan zo ook op het blad.
      plaatsingen: plaatsingData,
      rsaAssets: rsaAssetData,
      doelgroepen: audienceData as Record<string, unknown>[],
      landen: countryData as Record<string, unknown>[],
      regios: regioData,
      schema: scheduleData as Record<string, unknown>[],
      impressieAandeel: isData as Record<string, unknown>[],
      producten: productData as Record<string, unknown>[],
      doelen: configuredTargets,
      afgekapt,
      // Wat de route zelf uitrekent en in een stapprompt zet, staat ook op het blad: anders weigert de
      // poort een juist getal uit die tabellen (#30 verworpen: 429,4% kwam uit aggregate-adgroups).
      advertentiegroepAggregatie: aggregateAdGroups(adgroupData as never[], []).ad_group_details,
      biedstrategieen: strategieen,
      maandreeks,
      uitsluitingen: uitsluitingenRes.inventaris,
      // C6: het aandeel per conversieactie; C5: de custom labels over ALLE productrijen (laadProductLabels), niet de
      // 300 duurste die stap 6 krijgt (review C-c, punt 6).
      conversieactieMaanden: conversieRes.maanden ?? undefined,
      // Jury maandrun 18 december 2026, punt 6: de aankopen uit de categorieën (aankoopfeiten).
      conversieactieCategorieen: conversieRes.acties ?? null,
      // Ronde 3: de hele weken van de focusmaand als niveau "week" (weekverdeling.ts), zodat de poort weekgetallen kent.
      weken: weeklyData as Record<string, unknown>[],
      weekCampagnes: weekPerCampagne,
      productLabels: labelRes?.data,
      productLabelsAfgekapt: labelRes?.afgekapt,
      // Klantfeiten: KF1.. op het blad; een marge gaat in de CPA-band, een doel van de klant telt als doel.
      klantfeiten: klantfeitenRes.feiten,
      // Per wekelijks ververste bron de datum (B-feiten), zodat de analyse nooit stilletjes een oude stand leest.
      bronStanden: bronStandenVoorBlad,
      // Pakket 1 (migratie 135): standen van de laatste sync; null = niet gemeten, geen feit.
      catalogus: syncStand.catalogus,
      advertentieStatus: syncStand.advertentieStatus,
      pmaxAssetStatus: syncStand.pmaxAssetStatus,
      zoekwoordInventaris: syncStand.zoekwoordInventaris,
      eigenMerk,
      doelgroeplijsten,
      pmaxZoektermen: syncStand.pmaxZoektermen,
      // Auto-Apply (migratie 141): de actieve abonnementen als feit; null = niet gemeten, geen feit.
      autoApply: syncStand.autoApply,
    });
    // Invarianten (review R14): klopt het blad niet met zichzelf, dan geen enkele modelaanroep. Een
    // afgekapte campagnetabel of een rekenfout ging anders als "0 foute getallen" door elke poort.
    if (feitenblad.inconsistenties.length > 0) {
      const reden = `Feitenblad inconsistent: ${feitenblad.inconsistenties.slice(0, 5).join("; ")}`;
      logger.error(`[monthly] ${reden}`, { clientId, aantal: feitenblad.inconsistenties.length });
      if (!peildatum) {
        await notify(supabase, { type: "analysis_blocked", clientId, channel: "google_ads", kernfeit: `Maandanalyse ${analysisMonth} niet gestart: ${reden}` });
      }
      await markProgressFailed(supabase, { jobId, errorMessage: reden });
      return Response.json({ error: reden, inconsistenties: feitenblad.inconsistenties }, { status: 409 });
    }
    // De diagnoselaag (blok B2, lib/analysis/maand-v3/diagnose.ts): detectoren in code stellen
    // kandidaat-diagnoses met bewijs op het blad; het model kiest en onderbouwt, de diagnosepoort houdt
    // breuk- en markttaal tegen die geen detector bevestigt. Geen modelaanroep.
    const doelenIngesteld = (configuredTargets.cpa ?? 0) > 0 || (configuredTargets.roas ?? 0) > 0
      || klantfeitenRes.feiten.some((f) => f.waarde.soort === "doel")
      || Number((clientCtx.goalsConfig as { cpaTarget?: unknown } | undefined)?.cpaTarget ?? 0) > 0
      || Number((clientCtx.goalsConfig as { roasTarget?: unknown } | undefined)?.roasTarget ?? 0) > 0;
    // Ingesteld is ingesteld: een CPA- of ROAS-doel of een primaire actie, niet "er is een rij in
    // client_settings" (determineAccountType valt anders stil terug op ecommerce_roas). Conversieacties
    // zijn bekend als ze er staan, niet omdat de rij bestaat (review B2, GO7).
    const accounttypeIngesteld = clientCtx.accounttypeIngesteld ?? clientCtx.bron !== "geen";
    const conversieactiesBekend = (clientCtx.conversieacties ?? 0) > 0;
    // Voor de accountstatus telt ook een conversie- of omzetdoel: dan is conversionsTarget een doel, geen prognose.
    const goalsConfig = (clientCtx.goalsConfig ?? {}) as Record<string, unknown>;
    const doelIngesteldVoorStatus = doelenIngesteld
      || ["conversionsAbsolute", "conversionsGrowthPct", "revenueAbsolute", "revenueGrowthPct"].some((k) => Number(goalsConfig[k] ?? 0) > 0);
    // Jury maandrun 19 december 2026, verbeterpunt 10: merkuitsluitingen in de vangcampagnes (Catch, non-brand) maken een
    // Catch-opzet met een laag bod tot waarschijnlijk bewuste sculpting (detector-catch.ts). Hooguit 6 campagnes maal 3 woorden.
    const vangcampagnes = (campaignMetaData as Record<string, unknown>[]).map((r) => String(r.campaign_name ?? "").trim())
      .filter((n, i, a) => n && VANGCAMPAGNE.test(n) && a.indexOf(n) === i).map((naam) => ({ naam, woorden: merkWoorden(naam) })).filter((c) => c.woorden.length > 0);
    const merkUitsluitingen = vangcampagnes.length > 0 ? await laadMerkUitsluitingen(supabase, clientId, vangcampagnes) : null;
    const diagnoseUitslag = stelDiagnoses(feitenblad, {
      merkUitsluitingen,
      accounttypeIngesteld,
      doelenIngesteld,
      conversieactiesBekend,
      wijzigingen: changeHistoryRes.error && wijzigingenNaRes.error ? null : [
        ...((changeHistoryRes.data ?? []) as Record<string, unknown>[]),
        ...((wijzigingenNaRes.data ?? []) as Record<string, unknown>[]),
        // Een Auto-Apply-rij op een W-feit-resource staat ook hierboven; wijzigingsfeiten groepeert op datum, campagne en soort.
        ...((autoApplyNaRes.error ? [] : autoApplyNaRes.data ?? []) as Record<string, unknown>[]).filter((r) => !W_FEIT_RESOURCES.includes(String(r.resource_type ?? "") as never)),
      ],
      vandaag: analyseNu().toISOString().slice(0, 10),
      campagnesNaFocus: lopendeMaandRes.error ? null : ((lopendeMaandRes.data ?? []) as Record<string, unknown>[]).map((r) => String(r.campaign_name ?? "")),
      // C1: bundels zijn campagnes met hetzelfde type en dezelfde biedstrategie.
      strategieen: campaignMetaData.length > 0 ? strategieen : null,
      // C6a: de acties bij naam (null zonder migratie 127); C5: S-01 met de stand van de productdata.
      conversieacties: conversieRes.acties ? conversieactiesUitRijen(conversieRes.acties, conversieRes.maanden, { focusMaand: analysisMonth }) : null,
      // Beslisbomen (eigenaar, vraag 4): gebruiken alle campagnes dezelfde conversieacties? Null zonder migratie 127.
      conversieactieMaanden: conversieRes.maanden ?? null,
      conversieactieMaandenEerder: actieMaandenEerder,
      stilleVerkoopacties: stilleStand,
      // Jury 17 december: de categorie per actie (verkoop of lead) en het terugkijkvenster; de weken voor de batchimport.
      conversieactieCategorieen: conversieRes.acties ?? null,
      accountWeken: batchWeken.data as Record<string, unknown>[],
      syncGroei: focusGroei,
      productdata: productDimensiesRes.error ? null : productStand,
      // Pakket 1 (migratie 135): de meetinstellingen (auto-tagging, conversiemeting) en de doelgroeplijsten; null = niet gemeten.
      accountInstellingen: syncStand.accountInstellingen,
      doelgroeplijsten,
      // Auto-Apply (besluit eigenaar 11 december 2026): AA-01; null = niet beoordeeld.
      autoApply: syncStand.autoApply,
      // Jury 12 december, verbeterpunt 4: de Catch-detector telt de producten met "low_manual_bids".
      catalogus: syncStand.catalogus,
      // Jury 12 december: of een remarketingcampagne dynamisch is, staat in de campagnestand (shopping_merchant_id).
      feedKoppeling,
    });
    koppelDiagnoses(feitenblad, diagnoseUitslag);
    const diagnoses = diagnoseUitslag.diagnoses;
    // Blok C10: bij een rode meting weigert de actiepoort budget weghalen op een lage ROAS.
    const metingRoodVoorPoort = diagnoses.some((d) => d.detector === "meting" && d.uitkomst === "rood");
    // Klantfeiten: de afspraken met de klant (verboden en uitgestelde ingrepen) gelden ook in de actiepoort.
    const afsprakenVoorPoort = diagnoses.flatMap((d) => d.afspraken ?? []);
    // GO7: het accounttype niet ingesteld, dan een aanname uit de data met de vraag om bevestiging; niets
    // ingesteld en geen doel, dan ook "geen doel".
    if (!accounttypeIngesteld) {
      const aanname = accounttypeUitDiagnose(diagnoseUitslag.accounttype);
      if (aanname) accountType = aanname;
      const at = diagnoses.find((d) => d.detector === "accounttype" && d.regel === "A-03" && d.uitkomst !== "niet_beoordeeld");
      const meting = diagnoses.find((d) => d.detector === "meting");
      const blok = onbekendDoelenBlok({ accounttypeLabel: at?.label ?? null, accounttypeId: at?.id ?? null, metingId: meting?.id ?? null });
      goalsSection = doelenMetAanname(goalsSection, blok, { heleBlok: clientCtx.bron === "geen" && !doelenIngesteld, meetprofielOnbekend: !conversieactiesBekend });
    }
    // Phase 2: Build enrichment context via enrichment matrix (parallel). NA de diagnoses: de verrijking
    // (sectortabel, comparison facts) draait op het accounttype van de AANNAME hierboven, zodat de hele
    // run één accounttype gebruikt. Eerder draaide hij ervoor op de standaard ecommerce_roas: stap 1
    // kreeg stil de sector ecommerce_mid_ticket, stap 13 "hybrid" (review B2, #24).
    await updateProgressPhase(supabase, {
      jobId,
      phaseKey: "enrich_context",
      message: "Strategische context, benchmarks en enrichment laden...",
    });
    const enrichment = await buildEnrichmentContext({
      supabase,
      clientId,
      accountType,
      sopType: "monthly",
      analysisDate: periodEnd,
      campaignData,
      campaignMetaData,
    });
    // De volledigheid (lib/sync/volledigheid.ts, besluit eigenaar 11 december 2026): een automatische run wacht op een gat
    // dat de sync dicht; het Databasis-blok staat al in enrichment.dimensionAvailability.
    const volPoort = poortVoorAnalyse(enrichment.volledigheid, triggeredBy);
    // Jury maandrun 17 december 2026, verbeterpunt 8: de tekstpoort ook over elke opgeslagen stap, het technische deel
    // en structured_monthly_v2, niet alleen over het klantdocument. Leest enrichment.volledigheid bij elke aanroep (het
    // oordeel over de zoektermen van vorig jaar komt er later bij).
    const bewaakOpslag = (tekst: string): string => bewaakOpgeslagen(tekst, enrichment.volledigheid, "monthly");
    if (volPoort.weiger) {
      await markProgressUitgesteld(supabase, { jobId, reden: volPoort.weiger });
      return Response.json({ error: volPoort.weiger, uitgesteld: true }, { status: 409 });
    }
    // Geen sector ingesteld en een rode meting: geen sectorbenchmark (ontwerp 3.2, geen_sectorbenchmark).
    // De sector werd dan afgeleid uit een accounttype dat zelf een aanname is, en de norm vergeleek een
    // conversiekolom die leads en orders mengt met een sectortabel.
    const sectorKeuze = await haalSectorBenchmarkRijen(supabase, accountType, clientId);
    const sectorBenchmarkMag = sectorbenchmarkToegestaan({ sectorIngesteld: sectorKeuze.ingesteld, diagnoses });
    if (!sectorBenchmarkMag) enrichment.sectorBenchmarks = "";

    // Welke stappen de diagnoses en de verliestabel krijgen; hun bewijs gaat altijd mee in het blad (R9).
    const DIAGNOSE_STAPPEN = new Set([1, 7, 9, 13]);
    const VERLIES_STAPPEN = new Set([1, 13]);
    const diagnoseBewijs = bewijsIds(diagnoses);
    const verliesRegels = verliestabelRegels(feitenblad);
    const feitenbladVoorStap = (stap: number): string => {
      const verplicht = DIAGNOSE_STAPPEN.has(stap) ? diagnoseBewijs : [];
      const sectie = feitenbladSectie(feitregelsVoorStap(feitenblad, stap, verplicht));
      const diag = DIAGNOSE_STAPPEN.has(stap) ? diagnoseSectie(diagnoseRegels(diagnoses)) : "";
      const verlies = VERLIES_STAPPEN.has(stap) ? verliestabelSectie(verliesRegels) : "";
      return [sectie, diag, verlies].filter(Boolean).map((d) => `\n\n${d}`).join("");
    };
    // Verwijzingen invullen VOOR het parsen: elke controle daarna ziet het getal met zijn label.
    const metFeiten = <T extends { output: string }>(stap: T): T => ({ ...stap, output: vulVerwijzingenInUitvoer(stap.output, feitenblad) });
    const cijferpoortRapporten: StapPoortRapport[] = [];
    const diagnosepoortRapporten: DiagnosePoortRapport[] = [];
    // Jury maandrun 18 december 2026, punt 8: de bron is de eigen data van de stap (zijn prompt zonder modeltekst: geen
    // stapconclusies, geen running context). Een getal dat niet op het blad staat maar daar bij een naam uit de zin staat,
    // blijft; haalt de poort toch te veel weg wat in de bron staat, dan is dat een poortfout (in de kwaliteitspoort).
    const doorCijferpoort = (parsed: ParsedStepOutput, bron: string | null = null): ParsedStepOutput => {
      const uit = pasCijferpoortToe(parsed, feitenblad, { bron });
      cijferpoortRapporten.push(uit.rapport);
      if (uit.rapport.weg > 0 || uit.rapport.hersteld > 0) {
        logger.warn(`[monthly] cijferpoort stap ${parsed.stepNumber}: ${uit.rapport.hersteld} hersteld, ${uit.rapport.weg} weggelaten`, { regels: uit.rapport.fouten.map((f) => f.regel), uitBron: uit.rapport.uitBron });
      }
      if (uit.rapport.poortfout) logger.warn(`[monthly] cijferpoort: poortfout ${uit.rapport.poortfout}`, { clientId });
      // Daarna de diagnosepoort: breuk- en markttaal zonder detector die het bevestigt, leerfaseclaims,
      // een showroom zonder feit en een bijzaak als hoofdprobleem (weg), en "ombouw" en een oordeel op
      // één maand (hersteld: blok C8, C12, C14).
      const diag = pasDiagnosepoortToe(uit.stap, diagnoses, feitenblad);
      const diagHersteld = diag.rapport.hersteld ?? [];
      if (diag.rapport.weg.length > 0 || diagHersteld.length > 0) {
        diagnosepoortRapporten.push(diag.rapport);
        logger.warn(`[monthly] diagnosepoort stap ${parsed.stepNumber}: ${diag.rapport.weg.length} zin(nen) weggelaten, ${diagHersteld.length} hersteld`, { regels: [...diag.rapport.weg, ...diagHersteld].map((w) => w.regel) });
      }
      return diag.stap;
    };

    const shared = { supabase, apiKey, clientId, sopType: "monthly", periodStart, periodEnd, runKey: jobId, channel: "google_ads", evalCapture, niveau: "midden" as const, valuta, jsonSchema: { name: "monthly_step_output", schema: buildStepOutputJsonSchema(googleAdsAdapter.issueClusters, googleAdsAdapter.entityTypes) } };
    const steps: StepResult[] = [];
    const machineSteps: StepResult[] = [];
    const parsedSteps: ParsedStepOutput[] = [];
    const conclusions: string[] = [];
    const stepValidations: StepValidationResult[] = [];
    const checkpointSteps: StepResult[] = [];
    const checkpointOutputs: Array<{ name: string; parsed: CheckpointOutput | null; raw: string }> = [];
    let partialOutputExists = false;
    let runningContext = "Nog geen checkpoint-context beschikbaar.";

    let step5TruthMap = new Map<string, ProductTermAssessment>();
    let assessedSearchTerms: AssessedSearchTermRow[] = [];

    async function runCheckpoint(name: string, clusterStepNumbers: number[]): Promise<void> {
      const clusterSteps = parsedSteps.filter((step) => clusterStepNumbers.includes(step.stepNumber));
      const checkpointStep = await runStep({
        evalKind: "checkpoint",
        ...shared,
        stepNumber: 200 + checkpointSteps.length + 1,
        stepName: name,
        systemPrompt: buildMonthlyCheckpointPrompt(name),
        jsonMode: true,
        jsonSchema: CHECKPOINT_JSON_SCHEMA,
        userMessage: `Stap-outputs uit ${name}:

${JSON.stringify(clusterSteps.map((step) => ({
  stepNumber: step.stepNumber,
  stepName: step.stepName,
  narrative: step.narrative,
  log_entries: step.log_entries,
  findings: step.findings,
  status: step.status,
  actions: step.actions,
  step_conclusion: step.step_conclusion,
})), null, 2)}

Vorige running context:
${runningContext}`,
      });
      checkpointStep.output = vulVerwijzingenInUitvoer(checkpointStep.output, feitenblad);
      checkpointSteps.push(checkpointStep);
      machineSteps.push(checkpointStep);

      let parsed = parseCheckpointOutput(checkpointStep.output);
      let parsedOutput = checkpointStep.output;
      if (!parsed.success) {
        // F3 4b: een jsonMode-repair met de parse-fout als feedback voordat de tekstuele fallback wordt gebruikt.
        const repairStep = await runStep({
          evalKind: "repair",
          ...shared,
          stepNumber: 200 + checkpointSteps.length + 1,
          stepName: name,
          systemPrompt: buildMonthlyCheckpointPrompt(name),
          jsonMode: true,
          jsonSchema: CHECKPOINT_JSON_SCHEMA,
          userMessage: `Je vorige checkpoint-output voor ${name} kon niet als JSON worden geparsed (${parsed.error}). Antwoord nu met EXACT een JSON-object conform het checkpoint-schema, zonder markdown code fence en zonder toelichting buiten JSON.

Stap-outputs uit ${name}:

${JSON.stringify(clusterSteps.map((step) => ({
  stepNumber: step.stepNumber,
  stepName: step.stepName,
  narrative: step.narrative,
  log_entries: step.log_entries,
  findings: step.findings,
  status: step.status,
  actions: step.actions,
  step_conclusion: step.step_conclusion,
})), null, 2)}

Vorige running context:
${runningContext}`,
        });
        repairStep.output = vulVerwijzingenInUitvoer(repairStep.output, feitenblad);
        checkpointSteps.push(repairStep);
        machineSteps.push(repairStep);
        const reparsed = parseCheckpointOutput(repairStep.output);
        if (reparsed.success) {
          parsed = reparsed;
          parsedOutput = repairStep.output;
        }
      }
      if (parsed.success) {
        runningContext = parsed.data.running_context;
        checkpointOutputs.push({ name, parsed: parsed.data, raw: parsedOutput });
        // W1.3 (pump, ontwerpbesluit 1): persisteer het GELDIGE checkpoint zodat een
        // hervatte run de runningContext kan herstellen; een gefaalde parse wordt bewust
        // niet opgeslagen zodat resume het checkpoint opnieuw draait. Upsert, dus
        // idempotent. LIVE-ONGETEST tot de eerste onderbroken run.
        if (supabase) {
          const { error: checkpointSaveError } = await saveAnalysisOutputSection({
            supabase,
            row: {
              client_id: clientId,
              sop_type: "monthly",
              analysis_date: today(),
              period_start: periodStart,
              period_end: periodEnd,
              section: name,
              output: parsedOutput,
              model_used: checkpointStep.model,
              tokens_used: checkpointStep.tokensUsed,
              step_number: 0,
              step_name: name,
            },
          });
          if (checkpointSaveError) {
            logger.error(`[monthly] Checkpoint-sectie opslaan faalde voor ${name}:`, checkpointSaveError);
          }
        }
        return;
      }

      runningContext = clusterSteps
        .slice(-2)
        .map((step) => `Stap ${step.stepNumber} (${step.stepName}) bevestigt: ${step.findings.slice(0, 2).map((finding) => `${finding.entity_name} ${finding.metric}`).join(", ") || "geen materieel signaal"}.`)
        .join(" ");
      checkpointOutputs.push({ name, parsed: null, raw: parsedOutput });
      logger.error(`[monthly] Checkpoint parse failed for ${name}:`, parsed.error);
    }

    // Uit ads_account_monthly en ads_campaign_monthly, niet uit de lege ads_account_yoy: die gaf
    // "Geen YoY data beschikbaar" bij dertien maanden historie (maandrun 8 december).
    const accountYoySection = maandreeks.reeks.length > 0
      ? `\n\n${formatMaandreeksSectie(maandreeks, typeYoy)}`
      : accountYoyData.length > 0
        ? `\n\n## Account YoY Vergelijking (% verschil t.o.v. dezelfde maand vorig jaar)\n\`\`\`\n${toPromptTable(accountYoyData)}\n\`\`\``
        : "\n\n## Account YoY Vergelijking\nGeen YoY data beschikbaar (minder dan 12 maanden historie).";
    const dimAvailText = enrichment.dimensionAvailability ? `\n\n${enrichment.dimensionAvailability}` : "";
    // Zelfde resolved client_targets-waarden als goalsSection en het configured-targets-blok
    // hierboven -- geen aparte kpi_targets-lezing meer voor dit derde gebruik van hetzelfde getal.
    const roasTarget = configuredTargets.roas ?? 0;
    const cpaTarget = configuredTargets.cpa ?? 0;
    // Dezelfde sector en rijen als de benchmarktabel van de verrijking, die in dezelfde prompt staat.
    const { sector: benchmarkSector, rijen: benchmarkRows } = sectorBenchmarkMag ? sectorKeuze : { sector: null, rijen: [] };
    // De rijen van de analysemaand en de elf maanden ervoor, niet het hele venster van dertien:
    // computeComparisonFacts zoekt de maand op maandnummer en vond dan dezelfde maand van vorig
    // jaar. Zo kreeg de prompt van 6 december "conversies: 99" en spend 11100 (november 2025)
    // naast de KPI-keten met 101 en de campagnetabel met 12000 (november 2026).
    const comparisonFacts = accountData.length > 0
      ? computeComparisonFacts({
          accountData: accountRijenVoorVergelijking(accountData as Record<string, unknown>[], analysisYear, lastCompleteMonth) as Array<{ month: string; impressions: number; clicks: number; cost: number; conversions: number; conversions_value: number; ctr: number; avg_cpc: number; conversion_rate: number; cost_per_conversion: number; roas?: number }>,
          monthlyTargets: targetResult?.monthlyExpected ?? null,
          kpiTargets: { roasTarget, cpaTarget },
          sectorBenchmarks: benchmarkRows,
          lastCompleteMonth,
          // Zonder dit bleven ctr_search, ctr_shopping en avg_cpc_* altijd "niet beoordeeld".
          campaignTypeData: campagneTypeRijen(campaignData as Record<string, unknown>[], campaignMetaData as Record<string, unknown>[]),
          accountType,
        })
      : null;
    const comparisonFactsText = comparisonFacts
      ? formatComparisonFacts(comparisonFacts, `${maandLabelVoorPrompt(analysisYear, lastCompleteMonth)} (de geanalyseerde maand; dezelfde maand als de KPI-keten en de campagnetabel)`)
      : "## Deterministische accountfacts\nPrepared monthly context geladen; account- en campagnedelta's komen uit de voorberekende context.";
    // Eén norm per run, ook voor de stappen zonder sectortabel in hun invoer: zie bepaalNormBron. De
    // tabel gaat met de norm mee in de system prompt van elke stap (buildMonthlyStepPrompt), maar
    // alleen de rijen voor CTR, conversieratio en CPC: CPA en ROAS hebben in die stappen het doel van
    // de klant als norm, en een sectorrij ernaast gaf daar weer twee normen. De volledige tabel staat
    // alleen in de invoer van stap 1, zoals voorheen.
    const normBron = bepaalNormBron({ sectorTabel: enrichment.sectorBenchmarks, sectorLabels: comparisonFacts?.benchmarkLabels.length ?? 0 });
    const normTabel = benchmarkSector ? formatSectorBenchmarkTabel(benchmarkSector, benchmarkRows, accountType, { alleenNorm: true }) : "";
    const { data: settingsForLag } = await supabase
      .from("client_settings")
      .select("conversion_lag_days")
      .eq("client_id", clientId)
      .maybeSingle();
    const reliability = accountData.length > 0 && campaignData.length > 0
      ? computeDataReliability({
          accountMonthly: accountData as Array<{ month: string; impressions: number; clicks: number; cost: number; conversions: number; conversions_value: number; ctr?: number; avg_cpc?: number; conversion_rate?: number; cost_per_conversion?: number; roas?: number }>,
          campaignMonthly: campaignData as Array<{ campaign_name: string; month: string; cost: number; conversions: number; conversions_value: number }>,
          conversionLagDays: (settingsForLag?.conversion_lag_days as number) ?? 3,
          lastCompleteMonth,
          hasKpiTargets: !!clientCtx.goalsSection,
        })
      : ({ promptContext: "## Data reliability\nPrepared monthly context geladen; account- en campagnebetrouwbaarheid is vooraf berekend." } as DataReliabilityAssessment);
    const reliabilityText = reliability.promptContext;
    // GA4 als verklarende context (website/funnel/tracking/CRO). Verrijkt de SOP; vervangt niets.
    // Zonder GA4-config levert dit een lege string → de SOP draait volledig ongewijzigd door.
    const ga4Context = await channelGa4Context(clientId, "google_ads", { supabase: supabase as unknown as Ga4SupabaseLike });
    const ga4ContextText = ga4Context.promptContext ? `\n\n${ga4Context.promptContext}` : "";
    // Cross-channel als verklarende context (masterplan 16.4/16.5): landt alleen in stap 13
    // (Hypotheses & Sprintplanning), niet in de eerdere kanaal-specifieke stappen.
    const crossChannelGoogleText = (await crossChannelContext(supabase, clientId, "google_ads")).promptContext;
    // God View als verklarende context (masterplan 16.7), zelfde plek, zelfde stille degradatie.
    const godViewGoogleText = (await godViewContext(supabase, clientId, "google_ads")).promptContext;
    // Sub-accounts/geo-clones als unieke, losse eenheden (masterplan 17.12), zelfde plek, zelfde
    // stille degradatie naar "" bij een account zonder geo-clone-afkortingen in de campagnenamen
    // (verreweg de meeste klanten).
    const geoCloneGoogleText = (await geoCloneContext(supabase, clientId)).promptContext;
    // Beursedities op gelijke afstand tot de beursdag (welke editie, eerste editie of niet, de
    // aanloop tegen dezelfde fase van de vorige). Zonder beurs met afkorting "", en dan blijven
    // stap 1 en stap 13 byte voor byte zoals ze waren. Dezelfde feiten staan ook als eigen sectie
    // in de deliverable, tussen merktekens die de evaluatieset wegknipt: anders telde de code als
    // vinder in plaats van de analyse.
    const editieFeiten = await editieFeitenContext(supabase, clientId, periodEnd);
    const editieFeitenText = editieFeiten.promptContext;
    const editieFeitenRapport = formatEditieFeitenRapport(editieFeiten.feiten, periodEnd);
    const preparedInputs: MonthlyPreparedInputs = {
      analysisYear,
      lastCompleteMonth,
      periodStart,
      periodEnd,
      accountData: accountData as Record<string, unknown>[],
      weeklyData: weeklyData as Record<string, unknown>[],
      campaignData: campaignData as Record<string, unknown>[],
      adgroupData: adgroupData as Record<string, unknown>[],
      isData: isData as Record<string, unknown>[],
      searchData: searchData as Record<string, unknown>[],
      accountYoyData: accountYoyData as Record<string, unknown>[],
      campaignYoyData: campaignYoyData as Record<string, unknown>[],
      campaignMetaData: campaignMetaData as Record<string, unknown>[],
      creativeData: creativeData as Record<string, unknown>[],
      audienceData: audienceData as Record<string, unknown>[],
      deviceData: deviceData as Record<string, unknown>[],
      countryData: countryData as Record<string, unknown>[],
      countryYoyData: countryYoyData as Record<string, unknown>[],
      networkData: networkData as Record<string, unknown>[],
      scheduleData: scheduleData as Record<string, unknown>[],
      productData: productData as Record<string, unknown>[],
      keywordData: keywordData as Record<string, unknown>[],
      enrichedProductData: enrichedProductData as Record<string, unknown>[],
      checkoutData: checkoutData as Record<string, unknown>[],
      // Stap 12 draait ook met alleen plaatsingen: de beschikbaarheid moet ze kennen (review 16 december 2026).
      placementData: plaatsingData as Record<string, unknown>[],
      rsaAssetData: rsaAssetData as Record<string, unknown>[],
      // Jury maandrun 19 december 2026, punt 8: de stapbeschikbaarheid kent de PMax-assetgroepen, de assets, de lijsten en de
      // PMax-zoektermen; anders zei de prompt "Creative data niet beschikbaar" bij een PMax-account met tientallen assetgroeprijen.
      assetgroepData, pmaxAssetData, doelgroeplijstData, pmaxZoektermData,
      goalsSection,
      accountType,
      targetResult,
      // GO7: zonder doel "GEEN DOEL" in de bindende feiten, niet "OP SCHEMA" tegen de prognose; en
      // dezelfde keuze over de sectorbenchmark als de rest van de run.
      doelIngesteld: doelIngesteldVoorStatus,
      zonderSectorbenchmark: !sectorBenchmarkMag,
    };
    if (!preparedContext) {
      const built = await buildPreparedContextRow(supabase, clientId, preparedInputs);
      preparedContext = built.prepared;
      // Deze run werkt met de rij in het geheugen en een volgende run bouwt hem opnieuw (zie
      // hierboven); de opgeslagen rij is alleen een vastlegging. Opslaan mag de analyse dus niet
      // laten vallen. Maar de fout helemaal negeren verborg hem: sinds april faalde elke opslag met
      // 42P10 (de unieke sleutel ontbrak, migratie 116) en niemand zag het.
      const { error: opslaanFout } = await savePreparedContext(supabase, preparedContext);
      if (opslaanFout) {
        logger.warn(`[monthly] voorbereide context niet opgeslagen voor ${clientId} (${preparedContext.analysis_date}); de run gaat door met de context in het geheugen`, {
          code: (opslaanFout as { code?: string }).code ?? null,
          bericht: opslaanFout.message,
        });
      }
    }
    const stepAvailabilityByStep = new Map(
      (preparedContext?.data_availability ?? checkStepDataAvailability({
        audienceData,
        deviceData,
        checkoutData,
        creativeData,
        keywordData,
        productData,
        countryData,
        networkData,
        scheduleData,
        searchTermData: searchData,
        placementData: plaatsingData,
        rsaAssetData,
        assetgroepData, pmaxAssetData, doelgroeplijstData, pmaxZoektermData,
      })).map((entry) => [entry.step, entry])
    );

    const monthlyProductContext = buildProductContext({
      productTitles: productData.map((row: Record<string, unknown>) => String(row.product_title || "")).filter(Boolean),
      productTypes: merchantSync.products.flatMap((product) => [
        product.product_type,
        product.product_type_l1,
        product.product_type_l2,
        product.product_type_l3,
        product.product_type_l4,
        product.product_type_l5,
      ].filter(Boolean) as string[]),
      productBrands: merchantSync.products.map((product) => product.brand).filter(Boolean) as string[],
      customLabels: merchantSync.products.flatMap((product) => [
        product.custom_label_0,
        product.custom_label_1,
        product.custom_label_2,
        product.custom_label_3,
        product.custom_label_4,
      ].filter(Boolean) as string[]),
      customAttributes: merchantSync.products.flatMap((product) =>
        Object.values(product.custom_attributes_jsonb ?? {}).filter((value): value is string => typeof value === "string")
      ),
      merchantProducts: merchantSync.products.map((product) => ({
        offerId: product.offer_id,
        title: product.title,
        brand: product.brand,
        productType: product.product_type,
        customLabels: [
          product.custom_label_0,
          product.custom_label_1,
          product.custom_label_2,
          product.custom_label_3,
          product.custom_label_4,
        ].filter(Boolean) as string[],
        customAttributes: Object.values(product.custom_attributes_jsonb ?? {}).filter((value): value is string => typeof value === "string"),
        link: product.link,
      })),
      // De koppen staan als jsonb-STRING in de tabel: tekstLijst parset ze (#60; de spreiding gaf losse tekens).
      adCopyPhrases: creativeData.flatMap((row: Record<string, unknown>) => [
        ...tekstLijst(row.headlines),
        ...tekstLijst(row.descriptions),
        ...tekstLijst(row.final_urls),
      ]),
      // De zoekwoorden: de woordenschat van wat het account verkoopt. Zonder dit was de context leeg en
      // heetten de buckets toch "bindend" (#60). NIET de namen van campagnes en advertentiegroepen: die
      // zijn routing (assessSearchTermAgainstProductContext leest de eigen campagne en groep van de term),
      // geen woordenschat. "Shopping | Merk - USA | Oct 2021" maakte "shopping", "usa" en "oct" tot
      // product-truth, en drie namen haalden de grens voor "bindend" (review B2).
      keywords: [...new Set(keywordData.map((row: Record<string, unknown>) => String(row.keyword_text || "")).filter(Boolean))],
      // "Niet verkocht" (SAFE_TO_EXCLUDE) pas vanaf dezelfde grens als "bindend" hieronder.
      minFrasenVoorUitsluiten: PRODUCTCONTEXT_MIN_FRASEN,
      strategicContextText: `${goalsSection}\n${enrichment.strategicContext}`,
      targetedCountries: Array.from(new Set(countryData.map((row: Record<string, unknown>) => String(row.country_code || "")).filter(Boolean))),
    });

    const searchTermContextSummary = searchData.length > 0
      ? (() => {
          const assessedTerms = searchData.map((term: Record<string, unknown>) => {
            const assessment = assessSearchTermAgainstProductContext({
              searchTerm: String(term.search_term || ""),
              campaignName: String(term.campaign_name || ""),
              adGroupName: String(term.ad_group_name || ""),
              clicks: Number(term.clicks || 0),
              cost: Number(term.cost || 0),
              conversions: Number(term.conversions || 0),
            }, monthlyProductContext);
            const key = searchTermScopeKey(
              String(term.search_term || ""),
              String(term.campaign_name || ""),
              String(term.ad_group_name || ""),
            );
            step5TruthMap.set(key, assessment);
            return {
              term: String(term.search_term || ""),
              campaign: String(term.campaign_name || ""),
              adGroup: String(term.ad_group_name || ""),
              clicks: Number(term.clicks || 0),
              cost: Number(term.cost || 0),
              conversions: Number(term.conversions || 0),
              assessment,
            };
          });
          assessedSearchTerms = assessedTerms;

          const rankedTerms = [...assessedTerms].sort((a, b) => b.cost - a.cost);
          const protectedTerms = rankedTerms.filter(({ assessment }) => assessment.productContextStatus === "protected_relevant");
          const reviewTerms = rankedTerms.filter(({ assessment }) => assessment.productContextStatus === "review_first" || assessment.productContextStatus === "relevant");
          const safeTerms = rankedTerms.filter(({ assessment }) => assessment.exclusionSafety === "safe_to_exclude");

          return [
            summarizeProductContext(monthlyProductContext),
            "",
            "## Merchant snapshot status",
            merchantSync.message,
            "",
            productContextOmvang(monthlyProductContext) >= PRODUCTCONTEXT_MIN_FRASEN
              ? "## Bindende product-truth buckets voor zoektermen"
              // Een woordenlijst die te klein is, maakt niets bindend (#60): indicatief, en "review first" is dan onbeoordeeld.
              : `## Product-truth buckets voor zoektermen (INDICATIEF, niet bindend: de woordenlijst van het account is te klein, ${productContextOmvang(monthlyProductContext)} frasen; REVIEW_FIRST betekent hier onbeoordeeld)`,
            ...protectedTerms.slice(0, 10).map(({ term, campaign, adGroup, assessment }) => `- PROTECTED | ${term} | ${campaign} | ${adGroup} | evidence=${assessment.matchedContext.join("; ") || "context"}`),
            ...reviewTerms.slice(0, 10).map(({ term, campaign, adGroup, assessment }) => `- REVIEW_FIRST | ${term} | ${campaign} | ${adGroup} | evidence=${assessment.matchedContext.join("; ") || "context"}`),
            ...safeTerms.slice(0, 10).map(({ term, campaign, adGroup, assessment }) => `- SAFE_TO_EXCLUDE | ${term} | ${campaign} | ${adGroup} | reason=${assessment.reasoningLabel}`),
          ].join("\n");
        })()
      : summarizeProductContext(monthlyProductContext);

    let repairCount = 0;
    const runNarrativeStep = async (stepNumber: number, stepName: string, message: string) => {
      await updateProgressPhase(supabase, {
        jobId,
        phaseKey: `run_step_${stepNumber}`,
        message: `Stap ${stepNumber} uitvoeren: ${stepName}...`,
      });
      const stapBericht = `${message}${feitenbladVoorStap(stepNumber)}\n\n## Data beschikbaarheid voor deze stap\n${stepAvailabilityByStep.get(stepNumber)?.promptNote || "Geen extra data-opmerking."}\n\n## Running context uit laatste checkpoint\n${runningContext}`;
      let step = metFeiten(await runStep({
        ...shared,
        stepNumber,
        stepName,
        systemPrompt: buildMonthlyStepPrompt(
          goalsSection,
          accountType,
          adapter.stepInstructions[stepNumber],
          `${runningContext}\n\n${conclusions.slice(-2).join("\n\n")}`,
          adapter,
          geheugenMetTaken,
          signalsSection,
          { normBron, sectorTabel: normTabel }
        ),
        userMessage: stapBericht,
        jsonMode: true,
        evalControle: maandstapControle({
          parseStap: stepNumber, kanaal: adapter.channel, kanaalregels: true,
          vorigeConclusie: conclusions.at(-1), beschikbaarheid: stepAvailabilityByStep.get(stepNumber), canoniek: canonicalMetricMap, liveTermen: liveTermSet,
          herstel: { basis: message, userMessage: stapBericht, context: runningContext, promptNote: stepAvailabilityByStep.get(stepNumber)?.promptNote, stap12: stepNumber === 12 },
        }),
      }));
      const priorStepConclusion = conclusions.at(-1);
      let { parsed, validation } = parseStructuredStepOutput(step, priorStepConclusion, stepAvailabilityByStep.get(stepNumber), canonicalMetricMap, liveTermSet, { purityRules: adapter.purityRules, logFormatSkeletons: adapter.logFormatSkeletons, tijdsclaimsZonderBron: adapter.tijdsclaimsZonderBron });
      const step12Repair = shouldRepairStep12Runtime(step, validation);
      const genericRepair = shouldRepairStep(validation, repairCount > 5);
      if (step12Repair || genericRepair) {
        logger.warn(`[monthly] Step ${stepNumber} repair triggered`, {
          errors: validation.errors,
          heavyWarnings: countHeavyWarnings(validation),
        });
        repairCount++;
        // Ook in de herstelronde het feitenblad: anders typt het model daar zijn eigen getallen.
        const repairMessage = step12Repair
          ? buildStep12RepairUserMessage(`${message}${feitenbladVoorStap(stepNumber)}`, runningContext, stepAvailabilityByStep.get(stepNumber)?.promptNote)
          : buildStepRepairUserMessage(`${message}${feitenbladVoorStap(stepNumber)}`, validation, runningContext, stepAvailabilityByStep.get(stepNumber)?.promptNote);
        const repairedStep = metFeiten(await runStep({
          ...shared,
          evalKind: "repair",
          stepNumber,
          stepName,
          jsonMode: true,
          systemPrompt: buildMonthlyStepPrompt(
            goalsSection,
            accountType,
            adapter.stepInstructions[stepNumber],
            `${runningContext}\n\n${conclusions.slice(-2).join("\n\n")}`,
            adapter,
            geheugenMetTaken,
            signalsSection,
            { normBron, sectorTabel: normTabel }
          ),
          userMessage: repairMessage,
        }));
        const repairedParse = parseStructuredStepOutput(repairedStep, priorStepConclusion, stepAvailabilityByStep.get(stepNumber), canonicalMetricMap, liveTermSet, { purityRules: adapter.purityRules, logFormatSkeletons: adapter.logFormatSkeletons, tijdsclaimsZonderBron: adapter.tijdsclaimsZonderBron });
        const best = pickBetterStepAttempt(
          { step, parsed, validation },
          { step: repairedStep, parsed: repairedParse.parsed, validation: repairedParse.validation }
        );
        step = best.step;
        parsed = best.parsed;
        validation = best.validation;
        step.retries = (step.retries ?? 0) + 1;
      }
      if (stepNumber === 7 && step5TruthMap.size > 0) {
        parsed.findings = applyStep5FindingTruth(parsed.findings, step5TruthMap);
      }
      // De cijferpoort: wat de lezer krijgt en wat de stap opslaat, is de getoetste stap. Met de eigen data van de stap.
      parsed = doorCijferpoort(parsed, `${message}${feitenbladVoorStap(stepNumber)}`);
      step = { ...step, output: stapAlsUitvoer(parsed) };
      steps.push(step);
      parsedSteps.push(parsed);
      stepValidations.push(validation);
      if (!validation.valid || validation.warnings.length > 0) {
        logger.warn(`[monthly] Step ${stepNumber} validation`, validation);
      }
      if (parsed.step_conclusion) conclusions.push(parsed.step_conclusion);

      // W1.3 (pump, extractie stap 1): persisteer ELKE reguliere stap direct, de basis
      // van hervatbaarheid. De stappen 6, 7 en 9 hebben verderop hun eigen expliciete
      // sectie-save en worden hier overgeslagen. Upsert op de bestaande conflict-sleutel,
      // dus een herdraai op dezelfde dag overschrijft zijn eigen sectie.
      // LIVE-ONGETEST tot de eerste onderbroken run.
      if (![6, 7, 9].includes(stepNumber)) {
        const { error: stepSaveError } = await saveAnalysisOutputSection({
          supabase,
          row: {
            client_id: clientId,
            sop_type: "monthly",
            analysis_date: today(),
            period_start: periodStart,
            period_end: periodEnd,
            section: stepName,
            output: bewaakOpslag(step.output),
            model_used: step.model,
            tokens_used: step.tokensUsed,
            step_number: stepNumber,
            step_name: stepName,
          },
        });
        if (stepSaveError) {
          logger.error(`[monthly] Stap-sectie opslaan faalde voor stap ${stepNumber}:`, stepSaveError);
        }
      }
      return step;
    };

    // F4 fase1: registreert een no-data-fallback zonder LLM-call, met exact dezelfde
    // bijwerkingen (opslag + steps/parsedSteps/conclusions) als een echte stap-run.
    const pushNoDataFallbackStep = async (fallback: ParsedStepOutput): Promise<void> => {
      const output = JSON.stringify({
        narrative: fallback.narrative,
        log_entries: fallback.log_entries,
        top_3_findings: fallback.findings,
        status: fallback.status,
        actions: fallback.actions,
        step_conclusion: fallback.step_conclusion,
      }, null, 2);
      await saveAnalysisOutputSection({
        supabase,
        row: {
          client_id: clientId,
          sop_type: adapter.sopTypeKey,
          analysis_date: today(),
          period_start: periodStart,
          period_end: periodEnd,
          section: fallback.stepName,
          output,
          model_used: "runtime-fallback",
          tokens_used: 0,
          step_number: fallback.stepNumber,
          step_name: fallback.stepName,
        },
      });
      steps.push({
        stepNumber: fallback.stepNumber,
        stepName: fallback.stepName,
        output,
        model: "runtime-fallback",
        tokensUsed: 0,
        saved: true,
        latencyMs: 0,
        retries: 0,
      });
      parsedSteps.push(fallback);
      conclusions.push(fallback.step_conclusion);
    };

    const runSplitSearchTermStep = async (baseInstruction: string) => {
      await updateProgressPhase(supabase, {
        jobId,
        phaseKey: "run_step_7a",
        message: "Stap 7A uitvoeren: Demand & Search Classification (Auction, Keyword, Search Term)...",
      });

      const uniqueTermRows = (rows: AssessedSearchTermRow[]): AssessedSearchTermRow[] => {
        const seen = new Set<string>();
        const picked: AssessedSearchTermRow[] = [];
        for (const row of rows) {
          const key = searchTermScopeKey(row.term, row.campaign, row.adGroup);
          if (seen.has(key)) continue;
          seen.add(key);
          picked.push(row);
        }
        return picked;
      };
      const serializeTermRows = (rows: AssessedSearchTermRow[]) => rows.map((row) => ({
        search_term: row.term,
        campaign_name: row.campaign,
        ad_group_name: row.adGroup,
        clicks: row.clicks,
        cost: row.cost,
        conversions: row.conversions,
        product_context_status: row.assessment.productContextStatus,
        exclusion_safety: row.assessment.exclusionSafety,
        match_confidence: row.assessment.matchConfidence,
        reasoning_label: row.assessment.reasoningLabel,
        matched_context: row.assessment.matchedContext,
      }));

      const protectedRows = uniqueTermRows(
        assessedSearchTerms
          .filter((row) => row.assessment.productContextStatus === "protected_relevant")
          .sort((a, b) => b.cost - a.cost)
          .slice(0, 5)
      );
      const reviewRows = uniqueTermRows(
        assessedSearchTerms
          .filter((row) => row.assessment.productContextStatus === "review_first" || row.assessment.productContextStatus === "relevant")
          .sort((a, b) => b.cost - a.cost)
          .slice(0, 5)
      );
      const safeRows = uniqueTermRows(
        assessedSearchTerms
          .filter((row) => row.assessment.exclusionSafety === "safe_to_exclude" || row.assessment.exclusionSafety === "safe_to_exclude_modifier_only")
          .sort((a, b) => b.cost - a.cost)
          .slice(0, 5)
      );

      const classificationRows = uniqueTermRows([...protectedRows, ...reviewRows, ...safeRows]).slice(0, 15);
      const actionRows = uniqueTermRows(
        assessedSearchTerms
          .filter((row) =>
            row.cost > 0 &&
            (
              row.assessment.exclusionSafety === "safe_to_exclude" ||
              row.assessment.exclusionSafety === "safe_to_exclude_modifier_only" ||
              row.assessment.productContextStatus === "review_first" ||
              row.assessment.productContextStatus === "protected_relevant"
            )
          )
          .sort((a, b) => b.cost - a.cost)
      ).slice(0, 12);

      const classificationTermsTabel = `\`\`\`\n${toPromptTable(serializeTermRows(classificationRows))}\n\`\`\``;
      const actionTermsTabel = `\`\`\`\n${toPromptTable(serializeTermRows(actionRows))}\n\`\`\``;
      const classificationSummary = [
        "## Deel A dataset-samenvatting",
        `- Protected relevant: ${protectedRows.length}`,
        `- Review first/relevant: ${reviewRows.length}`,
        `- Safe to exclude: ${safeRows.length}`,
        `- Totaal meegenomen in classificatie: ${classificationRows.length}`,
      ].join("\n");
      const actionSummary = [
        "## Deel B dataset-samenvatting",
        `- Actiegerichte termen geselecteerd: ${actionRows.length}`,
        `- Hoogste cost in set: ${metValutateken(actionRows[0]?.cost?.toFixed(2) ?? "0.00", valuta)}`,
        `- Focus: uitsluitingen, modifier-acties, routing en LP/feed checks`,
      ].join("\n");
      const priorStepConclusion = conclusions.at(-1);

      const step7a = metFeiten(await runStep({
        ...shared,
        // Geen eigen herstel: de route herstelt 7A en 7B pas samen, na het samenvoegen.
        evalControle: maandstapControle({
          parseStap: 71, kanaal: adapter.channel, kanaalregels: false,
          vorigeConclusie: priorStepConclusion, beschikbaarheid: stepAvailabilityByStep.get(7), canoniek: canonicalMetricMap, liveTermen: liveTermSet,
          herstel: null,
        }),
        stepNumber: 71,
        stepName: "Search Term Performance A",
        systemPrompt: buildMonthlyStepPrompt(
          goalsSection,
          accountType,
          `${adapter.stepInstructions[7]}\n\n${MONTHLY_STEP7_CLASSIFICATION_INSTRUCTION}`,
          `${runningContext}\n\n${conclusions.slice(-2).join("\n\n")}`,
          adapter,
          geheugenMetTaken,
          signalsSection,
          { normBron, sectorTabel: normTabel }
        ),
        userMessage: `${baseInstruction}

${classificationSummary}

## Deel A focus
Classificeer alleen de belangrijkste zoektermen en hun bewijsniveau. Houd het compact en zoekterm-specifiek.

## Search Term classificatie-set
${classificationTermsTabel}

${feitenbladVoorStap(7)}

## Data beschikbaarheid voor deze stap
${stepAvailabilityByStep.get(7)?.promptNote || "Geen extra data-opmerking."}

## Running context uit laatste checkpoint
${runningContext}`,
        jsonMode: true,
      }));
      machineSteps.push(step7a);
      const parsed7aResult = parseStructuredStepOutput(step7a, priorStepConclusion, stepAvailabilityByStep.get(7), canonicalMetricMap, liveTermSet);
      const parsed7a = parsed7aResult.parsed;
      if (step5TruthMap.size > 0) {
        parsed7a.findings = applyStep5FindingTruth(parsed7a.findings, step5TruthMap);
      }

      await updateProgressPhase(supabase, {
        jobId,
        phaseKey: "run_step_7b",
        message: "Stap 7B uitvoeren: Demand & Search Actions & Savings...",
      });

      const step7b = metFeiten(await runStep({
        ...shared,
        evalControle: maandstapControle({
          parseStap: 72, kanaal: adapter.channel, kanaalregels: false,
          vorigeConclusie: parsed7a.step_conclusion, beschikbaarheid: stepAvailabilityByStep.get(7), canoniek: canonicalMetricMap, liveTermen: liveTermSet,
          herstel: null,
        }),
        stepNumber: 72,
        stepName: "Search Term Performance B",
        systemPrompt: buildMonthlyStepPrompt(
          goalsSection,
          accountType,
          `${adapter.stepInstructions[7]}\n\n${MONTHLY_STEP7_ACTIONS_INSTRUCTION}`,
          `${runningContext}\n\n${conclusions.slice(-2).join("\n\n")}\n\n## Uitkomst deel A\n${parsed7a.step_conclusion}`,
          adapter,
          geheugenMetTaken,
          signalsSection,
          { normBron, sectorTabel: normTabel }
        ),
        userMessage: `${baseInstruction}

${actionSummary}

## Deel B focus
Gebruik de classificatie uit deel A als uitgangspunt en vertaal dit naar maximaal 2 concrete acties en de definitieve stapconclusie.

## Geclassificeerde signalen uit deel A
\`\`\`
${toPromptTable({
  narrative: parsed7a.narrative,
  findings: parsed7a.findings,
  actions: parsed7a.actions,
  step_conclusion: parsed7a.step_conclusion,
})}
\`\`\`

## Search Term actie-set
${actionTermsTabel}${strategieTabel}${feitenbladVoorStap(7)}

## Data beschikbaarheid voor deze stap
${stepAvailabilityByStep.get(7)?.promptNote || "Geen extra data-opmerking."}

## Running context uit laatste checkpoint
${runningContext}`,
        jsonMode: true,
      }));
      machineSteps.push(step7b);
      const parsed7bResult = parseStructuredStepOutput(step7b, parsed7a.step_conclusion, stepAvailabilityByStep.get(7), canonicalMetricMap, liveTermSet);
      const parsed7b = parsed7bResult.parsed;
      if (step5TruthMap.size > 0) {
        parsed7b.findings = applyStep5FindingTruth(parsed7b.findings, step5TruthMap);
      }

      let mergedParsed = mergeParsedStepOutputs([parsed7a, parsed7b], 7, "Demand & Search Intelligence");
      let mergedValidation = validateStepOutput(7, {
        narrative: mergedParsed.narrative,
        log_entries: mergedParsed.log_entries,
        top_3_findings: mergedParsed.findings,
        status: mergedParsed.status,
        actions: mergedParsed.actions,
        step_conclusion: mergedParsed.step_conclusion,
      }, priorStepConclusion, { availability: stepAvailabilityByStep.get(7) });

      // Stap 7a/7b hadden, anders dan elke andere stap in deze route en in de Meta/LinkedIn-
      // routes, geen repair-tweede-kans: een geldigheidsfout op de SAMENGEVOEGDE output (7a+7b)
      // blokkeerde de hele stap zonder dat het model ooit de kans kreeg zichzelf te corrigeren.
      // Ontdekt 17 augustus 2026 op een live testrun (demo-greentech): "Verboden woord in actie"
      // plus een evidence-level-mismatch ("deterministic" op een finding die het narratief zelf
      // als niet-beschikbaar markeerde) blokkeerden stap 7 volledig. Zelfde patroon als
      // runNarrativeStep hierboven, hier toegepast op de samengevoegde 7a+7b-output i.p.v. een
      // los antwoord, want de validatie draait al op de merge, niet op de losse helften.
      let step7RepairTokens = 0;
      let step7Repaired = false;
      if (shouldRepairStep(mergedValidation, repairCount > 5)) {
        logger.warn("[monthly] Step 7 (merged 7a+7b) repair triggered", {
          errors: mergedValidation.errors,
          heavyWarnings: countHeavyWarnings(mergedValidation),
        });
        repairCount++;
        const mergedForRepair = JSON.stringify({
          narrative: mergedParsed.narrative,
          log_entries: mergedParsed.log_entries,
          top_3_findings: mergedParsed.findings,
          status: mergedParsed.status,
          actions: mergedParsed.actions,
          step_conclusion: mergedParsed.step_conclusion,
        }, null, 2);
        const repairMessage = buildStepRepairUserMessage(
          `Dit is de samengevoegde output van stap 7 (classificatie + acties), niet een los antwoord op een eigen vraag:\n\`\`\`json\n${mergedForRepair}\n\`\`\`${feitenbladVoorStap(7)}`,
          mergedValidation,
          runningContext,
          stepAvailabilityByStep.get(7)?.promptNote
        );
        const repairedStep = metFeiten(await runStep({
          ...shared,
          evalKind: "repair",
          stepNumber: 7,
          stepName: "Demand & Search Intelligence",
          jsonMode: true,
          systemPrompt: buildMonthlyStepPrompt(
            goalsSection,
            accountType,
            `${adapter.stepInstructions[7]}\n\n${MONTHLY_STEP7_CLASSIFICATION_INSTRUCTION}\n\n${MONTHLY_STEP7_ACTIONS_INSTRUCTION}`,
            `${runningContext}\n\n${conclusions.slice(-2).join("\n\n")}`,
            adapter,
            geheugenMetTaken,
            signalsSection,
            { normBron, sectorTabel: normTabel }
          ),
          userMessage: repairMessage,
        }));
        const repairedResult = parseStructuredStepOutput(repairedStep, priorStepConclusion, stepAvailabilityByStep.get(7), canonicalMetricMap, liveTermSet);
        step7RepairTokens = repairedStep.tokensUsed;
        if (repairedResult.validation.errors.length <= mergedValidation.errors.length) {
          machineSteps.push(repairedStep);
          mergedParsed = repairedResult.parsed;
          mergedValidation = repairedResult.validation;
          step7Repaired = true;
        }
      }

      mergedParsed = doorCijferpoort(mergedParsed, `${classificationSummary}\n${classificationTermsTabel}\n${actionSummary}\n${actionTermsTabel}${strategieTabel}${feitenbladVoorStap(7)}`);
      const mergedStepOutput = JSON.stringify({
        narrative: mergedParsed.narrative,
        log_entries: mergedParsed.log_entries,
        top_3_findings: mergedParsed.findings,
        status: mergedParsed.status,
        actions: mergedParsed.actions,
        step_conclusion: mergedParsed.step_conclusion,
      }, null, 2);

      const saveResult = await saveAnalysisOutputSection({
        supabase,
        row: {
          client_id: clientId,
          sop_type: adapter.sopTypeKey,
          analysis_date: today(),
          period_start: periodStart,
          period_end: periodEnd,
          section: "Demand & Search Intelligence",
          output: bewaakOpslag(mergedStepOutput),
          model_used: step7b.model,
          tokens_used: step7a.tokensUsed + step7b.tokensUsed + step7RepairTokens,
          step_number: 7,
          step_name: "Demand & Search Intelligence",
        },
      });

      const mergedStep: StepResult = {
        stepNumber: 7,
        stepName: "Demand & Search Intelligence",
        output: mergedStepOutput,
        model: step7b.model,
        tokensUsed: step7a.tokensUsed + step7b.tokensUsed + step7RepairTokens,
        saved: !saveResult.error,
        latencyMs: step7a.latencyMs + step7b.latencyMs,
        retries: step7a.retries + step7b.retries + (step7Repaired ? 1 : 0),
      };

      steps.push(mergedStep);
      parsedSteps.push(mergedParsed);
      stepValidations.push(parsed7aResult.validation, parsed7bResult.validation, mergedValidation);
      if (!mergedValidation.valid || mergedValidation.warnings.length > 0) {
        logger.warn("[monthly] Step 7 validation", mergedValidation);
      }
      if (mergedParsed.step_conclusion) conclusions.push(mergedParsed.step_conclusion);
      return mergedStep;
    };

    const campaignYoySection = campaignYoyData.length > 0
      ? `\n\n## Campaign YoY Vergelijking (% verschil t.o.v. dezelfde maand vorig jaar, per campagne)\n\`\`\`\n${toPromptTable(campaignYoyData)}\n\`\`\``
      : "";
    const campaignMomText = computeCampaignMomFacts(
      campaignData as Array<{ campaign_name: string; month: string; impressions: number; clicks: number; cost: number; conversions: number; conversions_value: number }>,
      lastCompleteMonth,
      analysisYear
    );

    // F4 fase2: oude stap 1 (Account) + 2 (Campagne) + 3 (Ad Group) lopen nu in ÉÉN call
    // ("Macro & Portfolio Performance"). De ad-group-selectie liep voorheen via tekstmatching
    // tegen de output van stap 2 (`steps[1]?.output.includes(name)`) -- fragiel, en sowieso niet
    // meer mogelijk nu er geen aparte stap-2-output meer is om tegen te matchen. Vervangen door
    // een deterministische selectie op dezelfde voorberekende MoM-feiten die de campagnesectie
    // toch al gebruikt: significant = boven/onder het accountgemiddelde, of >20% MoM-beweging op
    // spend/conversies (zelfde 20%-significantiedrempel als elders in de SOP).
    const allCampaignNames = campaignData.length > 0
      ? [...new Set(campaignData.map((c: Record<string, unknown>) => c.campaign_name as string))]
      : [
          ...new Set([
            ...campaignMetaData.map((c: Record<string, unknown>) => String(c.campaign_name || "")).filter(Boolean),
            ...(preparedContext?.comparison_facts_campaigns ?? []).map((item) => item.campaignName),
          ]),
        ];
    const campaignComparisonFacts = computeCampaignComparisonFacts({
      campaignData: campaignData as Array<{ campaign_name: string; month: string; impressions: number; clicks: number; cost: number; conversions: number; conversions_value: number }>,
      lastCompleteMonth,
      analysisYear,
      accountType,
      kpiTargets: {},
    });
    const significantCampaigns = campaignComparisonFacts
      .filter((fact) => fact.vsAccount !== "gelijk" || Math.abs(fact.spendMomPct) > 20 || Math.abs(fact.conversionsMomPct) > 20)
      .map((fact) => fact.campaignName);
    const mentionedCampaigns = significantCampaigns.length > 0 ? significantCampaigns : allCampaignNames;
    const adgroupAggregation = aggregateAdGroups(adgroupData as never[], mentionedCampaigns);
    const adgroupMomText = computeAdGroupMomFacts(
      adgroupData as Array<{ ad_group_name: string; campaign_name: string; month: string; cost: number; conversions: number; conversions_value: number; clicks: number; impressions: number }>,
      lastCompleteMonth,
      analysisYear
    );
    const adgroupSection = adgroupAggregation.ad_group_details.length > 0
      ? `## NIVEAU 3 DATA — Ad Groups (pre-geaggregeerd: ${adgroupAggregation.ad_group_details.length} ad groups over ${mentionedCampaigns.length} campagnes)

${adgroupMomText}

## Campaign Overzicht
\`\`\`
${toPromptTable(adgroupAggregation.campaign_summaries)}
\`\`\`

## Ad Group Details (pre-geaggregeerd)
\`\`\`
${toPromptTable(adgroupAggregation.ad_group_details)}
\`\`\`

Lees \`null\` als "niet te meten", niet als nul. Een CPA is \`null\` wanneer er geen conversies
waren — dat is geen goedkope CPA. Een trend is \`null\` wanneer er geen vergelijkbare vorige
periode is. Advertentiegroepen met \`active_last_3m: false\` lagen stil: die zijn geen
underperformer, daar valt niets over te zeggen. Baseer geen aanbeveling op een \`null\`.`
      : `## NIVEAU 3 DATA — Ad Groups\n\nGeen ad group data beschikbaar voor deze periode. Volg de instructie voor het ontbrekende Niveau 3 hierboven.`;

    // Ronde 3: de weken van het account binnen de focusmaand, met de piekweek en wat die waarde was (weekverdeling.ts).
    const weekverdeling = weekverdelingSectie(feitenblad, weeklyData as Record<string, unknown>[], conversieRes.maanden ?? []);
    // Met dagdata: de weektabel per campagne en de piekparagraaf in plaats van "er is geen weekdata" (eigenaar 13 december).
    const weekCampagneTekst = weekCampagneSectie(feitenblad, weekPerCampagne);
    await runNarrativeStep(1, "Macro & Portfolio Performance", `Analyseer de macro- en portfolio-performance (account, campagnes en ad groups) voor client "${clientId}".
De analyse draait op de laatste volledige maand (${["Jan","Feb","Mrt","Apr","Mei","Jun","Jul","Aug","Sep","Okt","Nov","Dec"][lastCompleteMonth - 1]} ${analysisYear}).${enrichment.strategicContext}${targetText}${dimAvailText}

## NIVEAU 1 DATA — Account

${reliabilityText}${ga4ContextText}

${metEditieFeiten(comparisonFactsText, editieFeitenText)}

${preparedContext?.binding_facts_text || ""}

${preparedContext?.kpi_chain_text || ""}

Gebruik de voorberekende keten en bindende actierichtingen als basis. Reken de account-keten niet opnieuw uit.${accountYoySection}

${weekCampagneTekst || GEEN_WEEKDATA_INSTRUCTIE}${weekverdeling ? `\n\n${weekverdeling}` : ""}${sectorTabelMetLabelverwijzing(enrichment.sectorBenchmarks, comparisonFactsText)}${enrichment.leadingIndicators}${enrichment.changeHistory}${enrichment.geoContext}

## NIVEAU 2 DATA — Campagnes

${preparedContext?.campaign_table_text || campaignMomText}

Gebruik de voorberekende campagne-vergelijkingen als bindende feiten. Herbereken MoM-verschillen niet.${campaignMetaText}${campaignYoySection}${enrichment.portfolioAnalysis}${enrichment.pmaxContext}

${adgroupSection}`);

    const hasProductDataForStep6 = (stepAvailabilityByStep.get(6)?.dimensions ?? []).some((dimension) => dimension.available);
    if (!hasProductDataForStep6) {
      const shopping = shoppingKostenInMaand(campaignData as Record<string, unknown>[], analysisMonth);
      const productFallback = buildStep6NoDataFallback({
        shoppingKosten: shopping.shopping,
        totaleKosten: shopping.totaal,
        ophalenMislukt: productOphalenMislukt(enrichment.dimensionProfile?.dimensions),
        valuta,
      });
      const productFallbackOutput = JSON.stringify({
        narrative: productFallback.narrative,
        log_entries: productFallback.log_entries,
        top_3_findings: productFallback.findings,
        status: productFallback.status,
        actions: productFallback.actions,
        step_conclusion: productFallback.step_conclusion,
      }, null, 2);
      await saveAnalysisOutputSection({
        supabase,
        row: {
          client_id: clientId,
          sop_type: adapter.sopTypeKey,
          analysis_date: today(),
          period_start: periodStart,
          period_end: periodEnd,
          section: "Product Performance",
          output: productFallbackOutput,
          model_used: "runtime-fallback",
          tokens_used: 0,
          step_number: 6,
          step_name: "Product Performance",
        },
      });
      steps.push({
        stepNumber: 6,
        stepName: "Product Performance",
        output: productFallbackOutput,
        model: "runtime-fallback",
        tokensUsed: 0,
        saved: true,
        latencyMs: 0,
        retries: 0,
      });
      parsedSteps.push(productFallback);
      conclusions.push(productFallback.step_conclusion);
    } else {
      await runNarrativeStep(6, "Product Performance", enrichedProductData.length > 0
        ? `Analyseer de product performance voor client "${clientId}" met Merchant Center verrijking.

## Merchant snapshot status
${merchantSync.message}

## Product Performance (verrijkt, per product en campagne; de ${productenStap6.rijen.length} duurste van ${productenStap6.totaal} in ${analysisMonth}${enrichedProductRes.afgekapt ? ", de productrijen zelf afgekapt in de database-lezer" : ""})
De kolommen met een maand (${analysisMonth} en de maand ervoor) zijn die maand; kosten, conversies, waarde en roas ZONDER maand zijn de som over de laatste 3 maanden, geen cijfer van ${analysisMonth}.
${productStaartRegels(productenStap6.staart)}
\`\`\`
${toPromptTable(productenStap6.rijen)}
\`\`\``
        // C5 (S-01): de custom labels ontbreken in ONZE data (de productsync of de verrijking), niet in het
        // account. "Door ontbrekende Merchant Center koppeling" was een premisse die de data niet draagt (T06).
        : `Analyseer de product performance voor client "${clientId}" op basis van ruwe productdata. De verrijking met custom labels en categorieën ontbreekt in onze data, dus benoem EXPLICIET dat Werkwijze A (Custom Labels/Categories) niet beoordeeld is omdat onze sync die gegevens niet heeft (geen conclusie over de feed of de Merchant Center-koppeling van de klant; vraag ernaar), en voer Werkwijze B (SKU-niveau) wel uit op de beschikbare productdata.

## Merchant snapshot status
${merchantSync.message}

## Product Performance (ruw, laatste 3 maanden${productData.length > MAX_PRODUCTRIJEN_RUW ? `; de ${MAX_PRODUCTRIJEN_RUW} duurste van ${productData.length} rijen, tel ze niet op` : ""})
\`\`\`
${toPromptTable(duursteRijen(productData as Record<string, unknown>[], MAX_PRODUCTRIJEN_RUW))}
\`\`\``);
    }

    // F4 fase3: stap 7 ("Demand & Search Intelligence") bundelt oud 4 (Auction) + 5 (Keyword) +
    // 7 (Search Term). De split-mechaniek (71 diagnose, 72 acties) blijft ongewijzigd en draait
    // nu altijd zodra minstens één van de drie vraag-niveaus data heeft; alleen als alle drie
    // leeg zijn is er een harde skip (zelfde patroon als stap 3/9/6). Checkpoint B vervalt --
    // zijn consolidatiewerk (over precies deze vier oude stappen) zit nu al in stap 7 zelf, op
    // dezelfde manier als Checkpoint A verviel na het bundelen van stap 1-3.
    // Jury maandrun 19 december 2026, punt 8: A3 ook uit de PMax-zoektermen (data-die-er-is.ts). Een account met alleen
    // Performance Max had geen Search-termen, en stap 7 schreef "Wasteful Spend 0" terwijl de PMax-termen er stonden.
    const pmaxA3Sectie = pmaxZoektermenSectie(pmaxStand, { searchVerspilling: searchData.length > 0, valuta: valuta ?? undefined });
    if (isData.length === 0 && keywordData.length === 0 && searchData.length === 0 && !pmaxA3Sectie) {
      await pushNoDataFallbackStep(buildStepNoDataFallback({
        stepNumber: 7,
        stepName: "Demand & Search Intelligence",
        narrative: "Geen impression share-, keyword- of search term-data beschikbaar. Vraag-diagnose (auction, keyword, search term) kan deze cyclus niet worden uitgevoerd.",
        logEntry: "Auction/keyword/search term data niet beschikbaar.",
        actionText: "Controleer impression-share-, keyword- en search-term-rapportage/sync in Google Ads",
        actionImpact: "Maakt vraag-diagnose in de volgende cyclus weer mogelijk.",
        stepConclusion: "Demand & Search Intelligence niet uitvoerbaar door ontbrekende data.",
      }));
    } else {
      const auctionSection = isData.length > 0
        ? `## NIVEAU A1 DATA — Auction & Impression Share

${preparedContext?.binding_facts_text || ""}

${preparedContext?.campaign_table_text || ""}

## Campaign Impression Share (laatste 6 maanden)
\`\`\`
${toPromptTable(isData, { compact: true })}
\`\`\`${enrichment.changeHistory}`
        : `## NIVEAU A1 DATA — Auction & Impression Share\n\nGeen impression share data beschikbaar. Volg de instructie voor het ontbrekende Niveau A1 hierboven.`;
      // Per zoekwoord samengevat (focusmaand met de maand ervoor ernaast), duurste 30, zonder id's
      // en tijdstempels; de matchtype-vergelijking voorberekend. Voorheen 300 ruwe rijen met select
      // *, twee keer (7A en 7B): samen met de zoektermen ruim 160.000 prompttokens per keer.
      const zoekwoorden = zoekwoordenGeaggregeerd(keywordData as Record<string, unknown>[], analysisMonth, prevMonth);
      const keywordSection = keywordData.length > 0
        ? `## NIVEAU A2 DATA — Keyword Performance

## Keyword Performance (${analysisMonth}, met ${prevMonth} ernaast; per zoekwoord opgeteld, duurste eerst)
\`\`\`
${zoekwoordTabel(zoekwoorden)}
\`\`\`

${matchtypeVergelijking(zoekwoorden)}`
        : `## NIVEAU A2 DATA — Keyword Performance\n\nGeen keyword performance data beschikbaar. Volg de instructie voor het ontbrekende Niveau A2 hierboven.`;
      // De rangorde komt uit ads_search_terms_monthly (per term opgeteld over de focusmaand), zodat
      // "de hoogste" klopt; in de maandrun stond 'alfa leather sectional' als hoogste op plaats 6.
      const zonderConversies = termenZonderConversies((termsRes.data ?? []) as Record<string, unknown>[], analysisMonth);
      const searchTermSection = searchData.length > 0
        ? `## NIVEAU A3 DATA — Search Terms

## Zoektermen zonder conversies in ${analysisMonth} (berekend uit de maandtabel, per term opgeteld)
${rangordeRegel(zonderConversies)}

## Wasteful Search Terms in ${analysisMonth} (top ${Math.min(30, searchData.length)} op kosten, 0 conversies)
\`\`\`
${zoektermTabel(verspildeTermen)}
\`\`\`${pmaxA3Sectie ? `\n\n${pmaxA3Sectie}` : ""}`
        : pmaxA3Sectie ?? `## NIVEAU A3 DATA — Search Terms\n\nEr zijn geen wasteful search terms gevonden. Noteer dit als potentieel positief signaal, maar benoem ook dat de afwezigheid van wasteful termen geen bewijs is dat routing goed staat.`;

      // De zoektermen van dezelfde maand vorig jaar: live bij Google, 1 operatie onder het dagplafond, alleen in het geheugen
      // (besluit eigenaar 11 december 2026; lib/analysis/maand-v3/zoektermen-vorig-jaar.ts). LUI: pas hier, vlak voor stap 7
      // en alleen als die draait (review 11 december 2026), en niet als de zoektermen van nu een gat hebben of afgekapt
      // zijn (nuKantBesluit). Het oordeel (live opgehaald of live niet gelukt, nooit een gat) gaat daarna in de volledigheid
      // en het Databasis-blok, voor de tekstpoort en de stappen erna.
      const jaarOpJaar = await zoektermenJaarOpJaar(supabase, clientId, analysisMonth, (termsRes.data ?? []) as Record<string, unknown>[], {
        zoektermOordeel: enrichment.volledigheid?.oordelen.find((o) => o.tabel === "ads_search_terms_monthly") ?? null,
        afgekapt: !!termsRes.afgekapt,
        pmaxRijen: syncStand.pmaxZoektermen,
        pmaxOordeel: enrichment.volledigheid?.oordelen.find((o) => o.tabel === "ads_pmax_search_terms_monthly") ?? null,
      });
      if (enrichment.volledigheid) {
        const vj = jaarOpJaar.uit;
        const oudBlok = enrichment.volledigheid.blok;
        enrichment.volledigheid = metExtraOordeel(enrichment.volledigheid, zoektermenVorigJaarOordeel(vj.ok
          ? { ok: true, maand: vj.maand, termen: vj.termen.length, metPmax: vj.metPmax }
          : { ok: false, maand: vj.maand, zin: vj.zin }), "monthly");
        const nieuwBlok = enrichment.volledigheid.blok;
        // Met een functie: een "$" in het blok is dan geen vervangpatroon.
        if (enrichment.dimensionAvailability) enrichment.dimensionAvailability = enrichment.dimensionAvailability.replace(oudBlok, () => nieuwBlok);
      }

      await runSplitSearchTermStep(`Analyseer de vraag- en zoektermdiagnose (auction insights, keyword performance en search terms) voor client "${clientId}".

${weekdataPerEntiteit ? GEEN_WEEKDATA_BEHALVE_CAMPAGNE : GEEN_WEEKDATA_INSTRUCTIE}

${auctionSection}

${keywordSection}

${searchTermSection}

${jaarOpJaar.sectie}`);
    }

    // Ook met alleen RSA-assets draait stap 8 (review 16 december 2026, zoals stap 12 met alleen plaatsingen).
    // Jury maandrun 19 december 2026, punt 8: stap 8 ook uit de assetgroepen en assets van Performance Max (data-die-er-is.ts).
    // Een account met alleen PMax kreeg 0 tokens en "Creative-analyse niet uitvoerbaar", met tientallen rijen assetgroepen in de database.
    const assetSectie = assetgroepenSectie(assetgroepData, pmaxAssetData, { focusMaand: analysisMonth });
    if (creativeData.length === 0 && rsaAssetData.length === 0 && !assetSectie) {
      await pushNoDataFallbackStep(buildStepNoDataFallback({
        stepNumber: 8,
        stepName: "Creative Performance",
        narrative: "Geen creative performance data beschikbaar. Advertentietekst- en RSA-signalen kunnen deze cyclus niet worden gevalideerd.",
        logEntry: "Creative performance data niet beschikbaar.",
        actionText: "Controleer creative-rapportage/sync in Google Ads",
        actionImpact: "Maakt creative-analyse in de volgende cyclus weer mogelijk.",
        stepConclusion: "Creative-analyse niet uitvoerbaar door ontbrekende data.",
      }));
    } else {
      await runNarrativeStep(8, "Creative Performance", `Analyseer de creative performance voor client "${clientId}".
${rsaAssetData.length > 0 || creativeData.length > 0 ? rsaAssetsSectie(rsaAssetData as Record<string, unknown>[], analysisMonth, { afgekapt: rsaAssetRes.afgekapt, leesfout: rsaAssetRes.leesfout, campagneTypes: feitenblad.campagneTypes }) : ""}
${creativeData.length > 0 ? `
## Creative Performance (per advertentie en campagne opgeteld, laatste 3 maanden; de ${advertentiesStap8.rijen.length} duurste van ${advertentiesStap8.totaal} in ${analysisMonth})
${advertentieStaartRegels(advertentiesStap8.staart)}
\`\`\`
${toPromptTable(advertentiesStap8.rijen)}
\`\`\`` : assetSectie ? "\nGeen advertentiecijfers (Search of Display) in de laatste 3 maanden: alleen Performance Max hieronder." : ""}${assetSectie ? `\n\n${assetSectie}` : ""}`);
    }

    // F4 fase4: stap 9 ("Doelgroep- & Geosegmenten") bundelt oud 9 (Audience) + 11 (Geo) -- beide
    // zijn "welke slice van mensen/waar" segmentanalyses met dezelfde analytische vorm (per
    // segment ROAS/CPA/CVR/spend-share, alleen significante uitschieters). Harde skip alleen als
    // BEIDE bronnen leeg zijn; is er van één van de twee wel data, dan draait de stap door met
    // wat er is (zelfde "geen harde skip bij gedeeltelijke data"-patroon als stap 1 en 7).
    // De landentabel telt niet elk campagnetype mee (in de maandrun van 8 december ontbraken de
    // Display-impressies van november 2025: -61,2% hier, -80,7% in de maandreeks). Stap 9 schreef
    // daarop "de Amerikaanse markt krimpt structureel", terwijl Search jaar op jaar +69% deed.
    const countryYoySectionEarly = countryYoyData.length > 0
      ? `\n\n## Land YoY Vergelijking (uit de landentabel, niet elk campagnetype telt mee)\nGebruik deze tabel niet voor de jaar-op-jaarbeweging van de impressies van het account of de markt: daarvoor geldt de maandreeks per campagnetype hieronder.\n\`\`\`\n${toPromptTable(countryYoyData)}\n\`\`\``
      : "";
    const regioTekst = regioSectie(regioData, analysisMonth);
    // Jury maandrun 19 december 2026, punt 8: het aanbod aan doelgroeplijsten (ads_user_lists) in stap 9 (data-die-er-is.ts). De
    // route schreef "Audience: data niet beschikbaar" voor bij tientallen lijsten in de database.
    const lijstenSectie = doelgroeplijstenSectie(doelgroeplijstData, { doelgroepRijen: audienceData.length, venster: `${maandTekst(monthsAgo(3).slice(0, 7))} t/m ${maandTekst(analysisMonth)}` });
    if (audienceData.length === 0 && countryData.length === 0 && !regioTekst && !lijstenSectie) {
      await pushNoDataFallbackStep(buildStepNoDataFallback({
        stepNumber: 9,
        stepName: "Doelgroep- & Geosegmenten",
        narrative: "Geen audience- of geografische data beschikbaar. Aanbeveling: activeer observatie-modus voor In-market en Affinity segmenten in alle Search-campagnes.",
        logEntry: "Audience- en geo-dimensies niet beschikbaar in de dataset.",
        actionText: "Activeer observatie-modus voor In-market en Affinity doelgroepen in alle Search-campagnes",
        actionImpact: "Data-beschikbaarheid voor doelgroep- en geo-analyse in de volgende cyclus.",
        stepConclusion: "Doelgroep- en geo-analyse niet uitvoerbaar door ontbrekende data.",
      }));
    } else {
      // De doelgroeptabel dekt maar een deel van een campagne; zonder de dekking ernaast werd
      // "zonder een enkele conversie" geschreven op een maand waarin de campagne er 1,93 had
      // (lib/analysis/doelgroep-dekking.ts).
      const doelgroepMaanden = [0, 1, 2].map((n) => {
        const d = new Date(Date.UTC(Number(analysisMonth.slice(0, 4)), Number(analysisMonth.slice(5, 7)) - 1 - n, 1));
        return d.toISOString().slice(0, 7);
      });
      const doelgroepDekkingTekst = doelgroepDekkingSectie(
        doelgroepDekking(audienceData as Record<string, unknown>[], campaignData as Record<string, unknown>[]),
        campaignData as Record<string, unknown>[],
        doelgroepMaanden,
      );
      const audienceSection = audienceData.length > 0
        ? `## NIVEAU 1 DATA — Audience

## Audience Performance (laatste 3 maanden)
\`\`\`
${toPromptTable(doelgroepRijenMetNaam(audienceData as Record<string, unknown>[]))}
\`\`\`${doelgroepDekkingTekst}${lijstenSectie ? `\n\n${lijstenSectie}` : ""}`
        : lijstenSectie ? `## NIVEAU 1 DATA — Audience\n\n${lijstenSectie}`
        : `## NIVEAU 1 DATA — Audience\n\nAudience data niet beschikbaar. Schrijf EXACT "Niveau 1 (Audience): data niet beschikbaar." en ga door naar Niveau 2.`;
      const geoSection = countryData.length > 0
        ? `## NIVEAU 2 DATA — Geografisch

## Land Performance (maandelijks, tot 6 maanden)
\`\`\`
${toPromptTable(countryData)}
\`\`\`${countryYoySectionEarly}${regioTekst ? `\n\n${regioTekst}` : ""}`
        : regioTekst ? `## NIVEAU 2 DATA — Geografisch\n\n${regioTekst}`
        : `## NIVEAU 2 DATA — Geografisch\n\nGeografische data niet beschikbaar. Schrijf EXACT "Niveau 2 (Geografisch): data niet beschikbaar." en ga door.`;

      await runNarrativeStep(9, "Doelgroep- & Geosegmenten", `Analyseer de doelgroep- en geografische segmenten (audience en land/regio) voor client "${clientId}".

${weekdataPerEntiteit ? GEEN_WEEKDATA_BEHALVE_CAMPAGNE : GEEN_WEEKDATA_INSTRUCTIE}

${audienceSection}${feedKoppelingSectie(feedKoppeling)}

${geoSection}${accountYoySection}${strategieTabel}`);
    }

    if (deviceData.length === 0) {
      await pushNoDataFallbackStep(buildStepNoDataFallback({
        stepNumber: 10,
        stepName: "Device & Engagement Performance",
        narrative: "Geen device performance data beschikbaar. Device-hypotheses kunnen deze cyclus niet worden getoetst.",
        logEntry: "Device performance data niet beschikbaar.",
        actionText: "Controleer device-rapportage/sync in Google Ads",
        actionImpact: "Maakt device-analyse in de volgende cyclus weer mogelijk.",
        stepConclusion: "Device-analyse niet uitvoerbaar door ontbrekende data.",
      }));
    } else {
      await runNarrativeStep(10, "Device & Engagement Performance", `Analyseer de device performance voor client "${clientId}".

## Device Performance (laatste 3 maanden)
\`\`\`
${toPromptTable(deviceData, { compact: true })}
\`\`\`
${apparaatDrempelSectie(deviceData as Record<string, unknown>[], analysisMonth)}${apparatenPerCampagneSectie(apparaatCampagneData as Record<string, unknown>[], analysisMonth, { afgekapt: apparaatCampagneRes.afgekapt, leesfout: apparaatCampagneRes.leesfout })}${strategieTabel}`);
    }

    // Live gevonden (19 aug 2026): checkout/schedule/network data ontbrak voor alle geteste demo-
    // accounts, maar stap 12 riep runNarrativeStep altijd aan -- de LLM schreef dan volle prosa
    // over drie lege databronnen, wat consequent "Verwacht 3 findings, kreeg 0" opleverde (ook ná
    // reparatie, want reconcileStep12Output filtert findings over onbeschikbare scopes er sowieso
    // uit). Zelfde harde-skip-patroon als stappen 6/8/9/10 hierboven: bij ALLE drie leeg, geen
    // LLM-call, meteen de bewijsvrije fallback.
    if (checkoutData.length === 0 && scheduleData.length === 0 && networkData.length === 0 && plaatsingData.length === 0) {
      await pushNoDataFallbackStep(buildStepNoDataFallback({
        stepNumber: 12,
        stepName: "Checkout, Schedule & Network Performance",
        narrative: "Geen checkout-, schedule- of network-data beschikbaar. Deze stap kan deze cyclus niet worden uitgevoerd.",
        logEntry: "Checkout-, schedule- en network-data niet beschikbaar.",
        actionText: "Controleer checkout-funnel-, schedule- en network-rapportage/sync in Google Ads",
        actionImpact: "Maakt checkout/schedule/network-analyse in de volgende cyclus weer mogelijk.",
        stepConclusion: "Checkout-, schedule- en network-analyse niet uitvoerbaar door ontbrekende data.",
      }));
    } else {
    const networkSection = networkData.length > 0
      ? (() => {
        // De rijen met kosten, de duurste eerst; wat erbuiten valt als regel (het blad heeft alle rijen).
        const n = netwerkRijenVoorPrompt(networkData as Record<string, unknown>[]);
        return `\n\n## Network Performance (laatste 3 maanden)\n\`\`\`\n${toPromptTable(n.rijen, { compact: true })}\n\`\`\`${n.buiten ? `\n${n.buiten}` : ""}`;
      })()
      : "\n\nGeen network data beschikbaar.";
    // Per dag en dagdeel over ALLE uurcellen, met de echte periode in de kop en een minimum aantal
    // conversies per blok. De maandrun noemde één periode van veertien maanden "de laatste 2
    // maanden" en adviseerde "zondag +20%" op twee uurcellen.
    // Jury maandrun 17 december 2026, verbeterpunt 8: over twaalf maanden met de focusmaand als eigen kolom, zodat een
    // blok de dertig conversies kan halen; zonder maandrijen over twaalf maanden de sectie van de focusmaand.
    const scheduleSection = scheduleRes.past
      ? (formatSchemaSectieJaar(scheduleRes.jaar ?? [], scheduleData as Record<string, unknown>[], { focusMaand: analysisMonth, van: scheduleRes.jaarVan ?? analysisMonth })
        ?? formatSchemaSectie(schemaSamenvatting(scheduleData as Record<string, unknown>[]), undefined, analysisMonth))
      : `\n\n${uurschemaNietInPeriode(analysisMonth, scheduleRes.beschikbaar)}`;
    // Verbeterpunt 8: zonder checkout-data geen zin erover (geen "niet beschikbaar" die het model overneemt).
    const checkoutSection = checkoutData.length > 0
      ? `\n\n## Checkout Funnel (laatste 3 maanden)\n\`\`\`\n${toPromptTable(checkoutData)}\n\`\`\``
      : "";
    // Het plaatsingenlek (video, Demand Gen, PMax; Display wordt niet per plaatsing gesynct): de plaatsingen van de focusmaand, de duurste bij naam en de staart als totaal.
    const plaatsingSection = `\n${plaatsingenSectie(plaatsingData as Record<string, unknown>[], analysisMonth, { afgekapt: plaatsingRes.afgekapt, leesfout: plaatsingRes.leesfout, campagneTypes: feitenblad.campagneTypes })}`;
    await runNarrativeStep(12, "Checkout, Schedule & Network Performance", `Analyseer checkout funnel, schedule en network performance (met de plaatsingen) voor client "${clientId}".${checkoutSection}${scheduleSection}${networkSection}${plaatsingSection}

${buildStep12AvailabilityInstruction(stepAvailabilityByStep.get(12))}${strategieTabel}`);
    }
    await runCheckpoint("Checkpoint C", [8, 9, 10, 12]);

    await updateProgressPhase(supabase, {
      jobId,
      phaseKey: "finalize_conclusion",
      message: "Synthese en sprintplanning bouwen...",
    });
    // Stap 13 krijgt alle stapacties met een id en kiest daaruit; de code neemt de gekozen tekst
    // letterlijk over (lib/analysis/stapacties.ts, maand-aanbevelingen.ts).
    const stappenZonderDataVoorSynthese = steps.filter((step) => step.model === "runtime-fallback").map((step) => step.stepNumber);
    const stapactieLijst = nummerStapacties(parsedSteps, stappenZonderDataVoorSynthese);
    // Met het oordeel van de actiepoort per actie: stap 13 hoeft niet zelf af te leiden wat de code weigert.
    const stapactieBlok = stapactieLijstVoorSynthese(stapactieLijst, nummerBevindingen(parsedSteps, stappenZonderDataVoorSynthese), (actie) => keurActie(actie, { campagnes: strategieen, gewijzigdNaPeriode: campagnesGewijzigdNa, afspraken: afsprakenVoorPoort, metingRood: metingRoodVoorPoort, eigenWijzigingen: eigenRecent }));
    const conclusion = metFeiten(await runStep({
      ...shared,
      // De synthese over alle stapconclusies: meerstaps redeneren, de acties waarop het bureau
      // stuurt. Het enige "zwaar" in de maandanalyse; de stappen ervoor draaien op "midden".
      niveau: "zwaar",
      // Stap 13 wordt getoetst, niet hersteld.
      evalControle: maandstapControle({
        parseStap: 13, kanaal: adapter.channel, kanaalregels: false,
        vorigeConclusie: conclusions.at(-1), beschikbaarheid: stepAvailabilityByStep.get(13), canoniek: canonicalMetricMap, liveTermen: liveTermSet,
        herstel: null,
      }),
      stepNumber: 13,
      stepName: "Hypotheses & Sprintplanning",
      systemPrompt: buildMonthlyStepPrompt(goalsSection, accountType, adapter.stepInstructions[13], runningContext, adapter, geheugenMetTaken, signalsSection, { normBron, sectorTabel: normTabel }),
      userMessage: `Bouw de synthese voor client "${clientId}" op basis van checkpoint C en alle voorgaande analyse-stappen.

## Checkpoints
\`\`\`
${toPromptTable(checkpointOutputs)}
\`\`\`

${accountYoySection.trim()}
${stapactieBlok ? `\n${stapactieBlok}\n` : ""}${strategieTabel}

Statussen van de stappen: ${parsedSteps.map((step) => `stap ${step.stepNumber} ${step.status}`).join(", ")}. Zet geen accountstatus naast een tegengestelde status van stap 1 zonder te zeggen waarom ze verschillen; verschillen ze, schrijf dan één zin die beide statussen noemt en zegt waarop elk slaat (bijvoorbeeld: \"Stap 1 staat OP SCHEMA op volume tegen de verwachting; het account is KRITIEK op rendement.\").

## Stapconclusies
${metEditieFeiten(`${conclusions.join("\n\n---\n\n")}${crossChannelGoogleText ? `\n\n${crossChannelGoogleText}` : ""}${godViewGoogleText ? `\n\n${godViewGoogleText}` : ""}${geoCloneGoogleText ? `\n\n${geoCloneGoogleText}` : ""}`, editieFeitenText)}${feitenbladVoorStap(13)}`,
    }));
    const conclusionPrior = conclusions.at(-1);
    const { parsed: conclusieOngetoetst, validation: conclusionValidation } = parseStructuredStepOutput(conclusion, conclusionPrior, stepAvailabilityByStep.get(13), canonicalMetricMap, liveTermSet);
    // De synthese door dezelfde cijferpoort; zijn rapport bepaalt mee of de kern te redden is.
    // Alleen de code-data van de synthese als bron (de stapconclusies in zijn prompt zijn modeltekst).
    const parsedConclusion = doorCijferpoort(conclusieOngetoetst, `${strategieTabel}${feitenbladVoorStap(13)}`);
    const synthesePoort = cijferpoortRapporten.at(-1) ?? null;
    steps.push({ ...conclusion, output: stapAlsUitvoer(parsedConclusion) });
    parsedSteps.push(parsedConclusion);
    stepValidations.push(conclusionValidation);
    if (!conclusionValidation.valid || conclusionValidation.warnings.length > 0) {
      logger.warn("[monthly] Step 13 validation", conclusionValidation);
    }

    const analysisDate = today();
    const dimensionAvailability = buildCoverageDimensionAvailability({
      campaignData: campaignData as Record<string, unknown>[],
      campaignMetaData: campaignMetaData as Record<string, unknown>[],
      adgroupData: adgroupData as Record<string, unknown>[],
      isData: isData as Record<string, unknown>[],
      searchData: searchData as Record<string, unknown>[],
      creativeData: creativeData as Record<string, unknown>[],
      audienceData: audienceData as Record<string, unknown>[],
      deviceData: deviceData as Record<string, unknown>[],
      countryData: countryData as Record<string, unknown>[],
      networkData: networkData as Record<string, unknown>[],
      scheduleData: scheduleData as Record<string, unknown>[],
      enrichment,
      preparedContext,
      // Jury maandrun 19 december 2026, punt 8: de bronnen die er naast de oude zijn (data-die-er-is.ts).
      assetgroepData: [...assetgroepData, ...pmaxAssetData],
      doelgroeplijstData,
    });

    await updateProgressPhase(supabase, {
      jobId,
      phaseKey: "structure_findings",
      message: "Step findings clusteren en SOP-coverage borgen...",
    });
    const rawStepFindings = parsedSteps.flatMap((step) => step.findings);
    const canonical = canonicalizeFindings(rawStepFindings, dimensionAvailability, { entityAliases: adapter.entityAliases, metricAliases: adapter.metricAliases, validClusters: adapter.channel === "google_ads" ? undefined : adapter.issueClusters });
    const curatedFindings = curateMonthlyStructuredFindings(canonical.findings);
    const curatedClusters = clusterFindings(curatedFindings);
    const enforcedCoverage = enforceSopCoverage(curatedClusters, dimensionAvailability);
    await updateProgressPhase(supabase, {
      jobId,
      phaseKey: "build_recommendations",
      message: "Threads, aanbevelingen en taakladder opbouwen...",
    });
    // De kosten per product (focusmaand en lopende maand): voor het effect van een productactie en welk product een actie noemt.
    const productKostenMaand = productKostenUit(enrichedProductData as Record<string, unknown>[], analysisMonth, lopendeProductRijen);
    const structured = buildStructuredMonthlyOutput({
      parsedSteps,
      extraQaRedFlags: goalsTargetsImplausible
        ? ["Ingestelde of goals-targets lijken niet realistisch geconfigureerd (zie stap 1); target-gap en toon zijn pas te vertrouwen na herijking."]
        : undefined,
      findings: curatedFindings,
      clusters: curatedClusters,
      coverage: enforcedCoverage.coverage,
      conclusionText: parsedConclusion.narrative,
      editieFeitenMarkdown: editieFeitenRapport,
      // Het evaluatievenster van de hypotheses uit de actie, de piek en de bron (jury 11 december 2026, punt 8): een offline
      // import die primair meetelt, vraagt 30 tot 45 dagen; in een piek telt het venster vanaf de datum na de piek.
      evaluatie: {
        naPiek: naPiekUitDiagnoses(diagnoses),
        offlineImport: (conversieRes.acties ?? []).some((r) => String(r.status ?? "").toUpperCase() === "ENABLED" && r.primary_for_goal === true
          && actieSoort(String(r.type ?? "")).startsWith("import")),
      },
      // Aanbevelingen uit de stapacties; stappen zonder data zijn nooit een bron.
      stapacties: {
        stappenZonderData: steps.filter((step) => step.model === "runtime-fallback").map((step) => step.stepNumber),
        campagnes: allCampaignNames,
        // Apparaat- en uuracties alleen waar de segmentdrempel het toestaat; de besparing van een
        // pauze uit de maandtabel, niet uit de verwachte impact van het model.
        segmentAdvies: {
          apparaten: apparatenMetAdvies(deviceData as Record<string, unknown>[], analysisMonth),
          // Verbeterpunt 8: het advies per blok rust op de twaalf maanden (dezelfde tabel als stap 12 kreeg).
          schemaBlokken: schemaBlokkenMetAdvies(schemaSamenvatting((scheduleRes.jaar && scheduleRes.jaar.length > 0 ? scheduleRes.jaar : scheduleData) as Record<string, unknown>[])),
        },
        kostenFocusmaand: kostenPerCampagneInMaand(campaignData as Record<string, unknown>[], analysisMonth),
        // Jury 12 december, fout b: een actie op producten krijgt alleen de kosten van die producten (focusmaand en lopende maand).
        productKosten: productKostenMaand,
        focusMaand: analysisMonth,
        // Jury 17 december, fout e: de concrete meetactie van de meetdiagnose ("waarde bruikbaar, telling gemengd").
        meetcontrole: (() => {
          const m = diagnoses.find((d) => d.detector === "meting" && d.waardeUitVerkopenSinds);
          const a = m?.gevolgen.kandidaatActies.find((k) => k.laag === "meting");
          return a ? { handeling: a.ingreep, doel: a.bijSucces } : null;
        })(),
        stapactieLijst,
        keurActie: (actie) => keurActie(actie, { campagnes: strategieen, gewijzigdNaPeriode: campagnesGewijzigdNa, afspraken: afsprakenVoorPoort, metingRood: metingRoodVoorPoort, eigenWijzigingen: eigenRecent }),
      },
      // Met dagdata per campagne (weekcampagnes.ts) zijn weekclaims per campagne gedekt; anders alleen het account.
      weekdataPerEntiteit,
    });
    const officialStepValidations = stepValidations.filter((validation) => validation.stepNumber >= 1 && validation.stepNumber <= 13);
    // Jury 19 december 2026, punt 3: de Nederlandse stapnaam, zoals onder "Per stap in het kort". Eén naam voor de
    // dekkingsregel EN voor AC-19 (die eist dat de naam van een stap zonder data in het document staat): met de Engelse naam
    // hier en de Nederlandse in de dekking zou AC-19 elke run met een lege stap tegenhouden.
    const googleNarrativeSteps = parsedSteps.map((step) => ({
      stepNumber: step.stepNumber,
      stepName: STAP_NAAM_NL[step.stepNumber] ?? step.stepName,
      output: step.narrative,
      model: steps.find((candidate) => candidate.stepNumber === step.stepNumber)?.model ?? steps[0]?.model ?? "unknown",
      tokensUsed: steps.find((candidate) => candidate.stepNumber === step.stepNumber)?.tokensUsed ?? 0,
      saved: false,
      latencyMs: steps.find((candidate) => candidate.stepNumber === step.stepNumber)?.latencyMs ?? 0,
      retries: steps.find((candidate) => candidate.stepNumber === step.stepNumber)?.retries ?? 0,
    }));
    // Stappen zonder data staan bovenaan de uitvoer, met naam (AC-19 eist het): op 19 augustus
    // noemden drie runs met elk 5 van 12 lege stappen een hoofdoorzaak zonder dat te zeggen.
    // PMax-kosten in het venster, niet alleen een actieve PMax (11 december 2026): een gestopte PMax-campagne met kosten in
    // de maanden van deze analyse hoort ook PMax-data te hebben.
    const heeftPmax = campaignMetaData.some((m: Record<string, unknown>) => String(m.campaign_type ?? "").toUpperCase().includes("PERFORMANCE_MAX"))
      || campaignData.some((c: Record<string, unknown>) => String(c.campaign_type ?? "").toUpperCase().includes("PERFORMANCE_MAX") && Number(c.cost ?? 0) > 0);
    // De invoer die op zijn limiet stopte, hoort in de dekking: "alle stappen hadden data" is anders niet waar (jury 11 december).
    // Ronde 3: de dekking volgt uit wat het BLAD las (zijn afkappingen per niveau) en uit het uurschema, plus de
    // plafonds van de prompts zelf (stap 6 krijgt de duurste producten); geen eigen lijst met limieten meer.
    const googleDekking = dekkingsRegel(googleNarrativeSteps, [
      // Met de volledigheid (de tabellen zelf) de echte gaten; zonder (demo, terugtest) het oude dimensieprofiel.
      ...(enrichment.volledigheid ? ontbrekendUitVolledigheid(enrichment.volledigheid.oordelen) : ontbrekendeDimensies(enrichment.dimensionProfile?.dimensions, { heeftPmax })),
      ...dekkingUitBlad(feitenblad.afgekapt, { uurschema: scheduleRes, focusMaand: analysisMonth }),
      // Besluit eigenaar (13 december 2026): de prompt toont de duurste producten en daaronder de totalen en de staart van
      // ALLE producten; "deels bekeken" alleen nog als de database-lezer zelf op zijn plafond stopte.
      ...(enrichedProductRes.afgekapt ? [{ naam: "productprestaties (stap 6)", reden: `deels: de lezer stopte op zijn plafond van ${MAX_PRODUCTRIJEN_ALLE} rijen; de rest niet bekeken` }] : []),
      ...(creativeRes.afgekapt ? [{ naam: "advertenties (stap 8)", reden: "deels: de lezer stopte op zijn plafond; de rest niet bekeken" }] : []),
    ]);
    // Bovenaan een samenvatting van hooguit tien regels uit berekende cijfers en de eindaanbevelingen,
    // daarna de nabewerking (geen "target" zonder ingestelde doelen, geen weekclaim zonder weekdata)
    // en de keuring van de tekst zoals de lezer hem krijgt (AC-21).
    const legeStappen = googleNarrativeSteps.filter((step) => step.model === "runtime-fallback").map((step) => ({ nummer: step.stepNumber, naam: step.stepName }));
    // Een doel is een CPA- of ROAS-doel van de klant; goalsConfig bestaat ook zonder instellingen (dan
    // allemaal 0) en telde zo altijd als "ingesteld" (GO7).
    const targetsIngesteld = doelenIngesteld || Object.keys(configuredTargets).length > 0;
    // Het vaste format bovenaan (blok B2, lib/analysis/maand-v3/format.ts): samenvatting van hooguit
    // tien regels uit code, 3 tot 5 acties met campagne, ingreep, waarom, effect, risico en wanneer,
    // de vragen, wat we niet zagen en de diagnoses; de stappen als bijlage eronder.
    // Jury maandrun 18 december 2026, punt 7: een omgebouwd campagnetype heet in de kopregel "omgebouwd", niet "daling in TYPE".
    const omgebouwd = herstructureringen(campagneMaandenUitRijen(campaignData as Record<string, unknown>[]), analysisMonth).filter(isOmgebouwd);
    const cijferregels = bouwSamenvatting({ maandreeks, types: typeYoy, aanbevelingen: [], stappenZonderData: legeStappen, valuta, omgebouwd })
      .split("\n").filter((r) => r.startsWith("- "));
    const onbesproken = onbesprokenVerliesposten(diagnoses, parsedSteps);
    // Jury maandrun 18 december 2026, verbeterpunten 1 en 5: de acties tegen de stand van het account (metadata, maandcijfers,
    // conversieacties en de catalogus die al geladen zijn: geen extra lezing), en een reden uit de stap zelf.
    const accountStand = accountStandUit({
      focusMaand: analysisMonth, meta: campaignMetaData as Record<string, unknown>[], campagneMaanden: campaignData as Record<string, unknown>[],
      campagneMaandenAfgekapt: "afgekapt" in campaignRes ? campaignRes.afgekapt === true : false,
      acties: conversieRes.acties as Record<string, unknown>[] | null, actieMaanden: conversieRes.maanden as Record<string, unknown>[] | null, catalogus: syncStand.catalogus,
    });
    const stapteksten = parsedSteps.filter((step) => !legeStappen.some((l) => l.nummer === step.stepNumber))
      .map((step) => ({ stepNumber: step.stepNumber, tekst: stapTekstVoorReden(step) }));
    // Blok C10: de stapacties die de actiepoort als verboden actie weigerde, staan onder "Wat we nu
    // bewust niet doen" met de reden; blok C9: de vaste vragen die het blad niet beantwoordt.
    // Jury 12 december, fout a: een stapactie die een recente eigen wijziging terugdraait, staat als evaluatiepunt met datum.
    // Jury 18 december, punt 9: ook één deel van een actie (de rest blijft een actie), en een evaluatiedatum die al voorbij
    // is, wordt meteen gemeten met de dagcijfers van de campagne.
    const evaluatiesRuw = stapactieLijst.flatMap((a) => {
      const p = keurActie({ handeling: a.actie, campagne: a.campagne, impact: a.verwachte_impact }, { campagnes: strategieen, gewijzigdNaPeriode: campagnesGewijzigdNa, afspraken: afsprakenVoorPoort, metingRood: metingRoodVoorPoort, eigenWijzigingen: eigenRecent });
      return (p.evaluaties ?? (p.evaluatie ? [p.evaluatie] : [])).map((e) => ({ ...e, voorgesteld: a.actie, deel: !!p.handeling }));
    });
    // Jury 18 december, punt 10: de dagcijfers per campagne van de focusmaand tot gisteren, voor "Sinds de focusmaand" en
    // de evaluaties in het verleden. Eén lezing per analyse: ads_campaign_daily (campagnes met activiteit maal dagen, vanaf
    // de vroegste evaluatiedatum min RECENT_DAGEN), begrensd op MAX_CAMPAGNE_DAGRIJEN.
    const vandaagRapport = analyseNu().toISOString().slice(0, 10);
    const dagVanaf = [`${analysisMonth}-01`, ...evaluatiesRuw.map((e) => addDays(e.wijziging.datum, -RECENT_DAGEN))].sort()[0];
    const lopendeDagRijen = vandaagRapport > addDays(periodEnd, 1) || evaluatiesRuw.some((e) => e.evaluatieOp <= vandaagRapport)
      ? await laadCampagneDagen(supabase, clientId, dagVanaf, addDays(vandaagRapport, -1))
        // Afgekapt (op MAX_CAMPAGNE_DAGRIJEN): de lezer sorteert oplopend op datum, dus juist de laatste dagen vallen weg en
        // de laatste dag is half geladen. Dan geen blok en geen meting (review 18 december 2026, punt 10), alleen de log.
        .then((r) => { if (r.afgekapt) { logger.warn("[monthly] dagcijfers voor de lopende maand afgekapt: geen blok en geen meting", { clientId, geladen: r.data.length }); return [] as Record<string, unknown>[]; } return r.data; },
          (e: unknown) => { logger.warn("[monthly] dagcijfers voor de lopende maand niet geladen", { clientId, fout: e instanceof Error ? e.message : String(e) }); return [] as Record<string, unknown>[]; })
      : [];
    const evaluatiepunten = evaluatiesRuw.map((e) => ({ ...e, ...evaluatiepuntOpDatum(e, vandaagRapport, { dagRijen: lopendeDagRijen, valuta }) }));
    // Review r11, punt 1: de bronstap per aanbeveling gaat mee (de eindaanbevelingen dragen hem niet), anders kreeg geen
    // enkele modelactie een reden uit haar stap.
    // Jury maandrun 19 december 2026, verbeterpunt 2: een budget omhoog alleen op een campagne die zelf in de focusmaand en in
    // de lopende maand boven break-even rendeert; de dagrijen hierboven en de maandrijen zijn al geladen (geen extra lezing).
    // Verbeterpunt 1: een naam tussen aanhalingstekens is alleen een product als hij in de productrijen staat.
    const breakEvenRoas = breakEven(feitenblad)?.feit.waarde ?? null;
    const budgetRendement = budgetRendementUit({ focusMaand: analysisMonth, campagneMaanden: campaignData as Record<string, unknown>[], dagRijen: lopendeDagRijen });
    const actieKeuzeModel = kiesActies({ aanbevelingen: aanbevelingenMetBronstap(structured.final_sop.recommendations, structured.bronstap_per_aanbeveling), diagnoses, onbesprokenVerliesposten: onbesproken, stand: accountStand, stapteksten,
      rendement: { breakEven: breakEvenRoas, ...budgetRendement },
      productBekend: (sleutel) => productKostenMaand.focus.has(sleutel) || !!productKostenMaand.lopend?.has(sleutel),
    });
    // Jury 19 december 2026, punt 4: elke kalenderdag tot min(gisteren, google_dag_stand.tot) (een dag zonder rij is 0), de
    // focusmaand uit de maandtabel, dezelfde dagen van vorig jaar en de verkopen per dag. Twee extra lezingen per analyse:
    // de stand van de dagopslag (leesGoogleDagStand, de lezer van de sync) en de dagrijen van dezelfde dagen een jaar eerder
    // (begrensd op MAX_CAMPAGNE_DAGRIJEN). In een terugtest geen dagstand: die is van vandaag, niet van de peildatum; dan
    // loopt de lopende maand tot de laatste dag met een rij (en is een stilstand niet te zien), zoals zonder dagstand.
    const dagStandTot = lopendeDagRijen.length > 0 && !peildatum
      ? await leesGoogleDagStand(supabase, clientId)
        .then((r) => (r.ontbreekt || r.fout ? null : r.stand.get("ads_campaign_daily")?.tot ?? null), () => null)
      : null;
    const lopendEind = (() => { const g = addDays(vandaagRapport, -1); return dagStandTot && dagStandTot < g ? dagStandTot : g; })();
    const lopendVan = addDays(periodEnd, 1);
    const dagenVorigJaar = lopendeDagRijen.length > 0 && lopendEind >= lopendVan
      ? await laadCampagneDagen(supabase, clientId, `${Number(lopendVan.slice(0, 4)) - 1}${lopendVan.slice(4)}`, `${Number(lopendEind.slice(0, 4)) - 1}${lopendEind.slice(4)}`)
        .then((r) => (r.afgekapt ? null : accountDagenUitCampagnes(r.data)), () => null)
      : null;
    const focusRijen = (campaignData as Record<string, unknown>[]).filter((r) => String(r.month ?? "").slice(0, 7) === analysisMonth);
    const conversiesPerCampagne = new Map<string, number>();
    for (const r of focusRijen) { const c = String(r.campaign_name ?? "").trim().toLowerCase(); if (c) conversiesPerCampagne.set(c, (conversiesPerCampagne.get(c) ?? 0) + (Number(r.conversions) || 0)); }
    const lopendeMaand = lopendeMaandBlok({
      focusMaand: analysisMonth, vandaag: vandaagRapport, dagen: accountDagenUitCampagnes(lopendeDagRijen), wijzigingen: eigenRecent, valuta,
      toonWaarde: !waardeVerborgen(metingRoodVoorPoort, meetLichtenUit(diagnoses)),
      dagStandTot, dagenVorigJaar,
      focusMaandTotaal: focusRijen.length > 0 ? focusRijen.reduce<{ kosten: number; conversies: number; waarde: number }>((a, r) => ({ kosten: a.kosten + (Number(r.cost) || 0), conversies: a.conversies + (Number(r.conversions) || 0), waarde: a.waarde + (Number(r.conversions_value) || 0) }), { kosten: 0, conversies: 0, waarde: 0 }) : null,
      verkopen: verkopenUit({ focusMaand: analysisMonth, acties: conversieRes.acties, actieMaanden: conversieRes.maanden }),
      verkopenVoorlopig: !!focusGroei || diagnoses.some((d) => d.detector === "meting" && d.waardeVoorlopig),
      conversiesPerCampagne, syncGroei: focusGroei,
    });
    // De stilstand wordt actie 1 en zet budget en bod op "niet nu" (metStilstand); zonder stilstand dezelfde keuze als het model.
    const actieKeuze = metStilstand(actieKeuzeModel, lopendeMaand, { valuta });
    const geweigerdeActies = stapactieLijst.flatMap((a) => {
      const p = keurActie({ handeling: a.actie, campagne: a.campagne, impact: a.verwachte_impact }, { campagnes: strategieen, gewijzigdNaPeriode: campagnesGewijzigdNa, afspraken: afsprakenVoorPoort, metingRood: metingRoodVoorPoort, eigenWijzigingen: eigenRecent });
      return p.uitkomst === "weg" && p.regel && VERBODEN_ACTIEREGELS.has(p.regel) ? [{ actie: a.actie, object: a.campagne, regel: p.regel, reden: p.reden ?? "" }] : [];
    });
    // Ronde 3: de kansenlaag (kansen.ts): een rangorde met een vraag, geen omzetbedragen op minder dan 30 verkopen; bij
    // een rode meting met lage zekerheid in plaats van weg; nooit tegen een wijziging van de laatste 14 dagen in.
    const vandaagKans = analyseNu().toISOString().slice(0, 10);
    // Vanaf de eerste dag van de focusmaand: een wijziging van de laatste 14 dagen houdt een budgetkans aan, een oudere
    // in of na de focusmaand staat in de onderbouwing (review ronde 3, klein 2).
    const recenteWijzigingen = gewijzigdNaPeriode(
      [...changeHistoryRows as unknown as Record<string, unknown>[], ...((wijzigingenNaRes.data ?? []) as Record<string, unknown>[])],
      addDays(`${analysisMonth}-01`, -1),
    );
    const kansen = bouwKansen({
      focusMaand: analysisMonth, valuta, campagnes: campaignData as Record<string, unknown>[], actieMaanden: conversieRes.maanden, acties: conversieRes.acties,
      budgetActieCampagnes: new Set(actieKeuze.rijen.filter((r) => /budget/i.test(r.ingreep)).map((r) => r.campagne.trim().toLowerCase())),
      impressieAandeel: isData as Record<string, unknown>[], campagneMeta: campaignMetaData as Record<string, unknown>[],
      catalogus: syncStand.catalogus, campagnesMetDoelgroep: await laadCampagnesMetDoelgroep(supabase, clientId, monthsAgo(3), periodEnd),
      metingRood: metingRoodVoorPoort, wijzigingen: recenteWijzigingen, vandaag: vandaagKans,
      // Jury 12 december, verbeterpunten 5 en 6: break-even uit de marge van het blad (D19), en één oordeel per campagne.
      marge: margeVoorKansen(feitenblad),
      geenSchaalkans: geenSchaalkansUit(diagnoses),
      // Jury 19 december 2026, punt 5: kansen die bij de stand en de actiekeuze passen.
      budgetGeblokkeerd: budgetKansBlokkades(actieKeuze), afspraken: afsprakenVoorPoort,
      dagKosten: dagKostenUit(lopendeDagRijen, analysisMonth, lopendeDagRijen.length > 0 ? lopendEind : null),
      stilstandSinds: lopendeMaand.stilstand?.sinds ?? null,
    });
    const samenvatting = renderKlantFormat({ cijferregels, diagnoses, acties: actieKeuze, onbesprokenVerliesposten: onbesproken, blad: feitenblad, vasteVragen: diagnoseUitslag.klantvragen ?? [], geweigerdeActies, kansen: kansenSectie(kansen), evaluatiepunten, lopendeMaand });
    // De MoM-claims in de logregels worden nagerekend op ads_campaign_monthly (label en richting).
    // De hele weken van het account in de focusmaand staan op het blad (ronde 3): een claim over zo'n week heeft een bron.
    // Met de weektabel per campagne ook die weken en dezelfde weken vorig jaar (weekcampagnes.ts): een claim over zo'n week
    // heeft een bron; een claim over een andere week (een weeknummer, een week buiten de tabel) blijft weg.
    const accountWeken = new Set([
      ...weekenInMaand(weeklyData as Record<string, unknown>[], analysisMonth).map((w) => w.start),
      ...(weekPerCampagne ? [...weekPerCampagne.weken, ...weekPerCampagne.vorigJaarGedekt] : []),
    ]);
    const nabewerking = { targetsIngesteld, weekdataPerEntiteit: false, accountWeken, momPerCampagne: momPerCampagne(campaignData as Record<string, unknown>[], analysisMonth) };
    // Ronde 3 (presentatie): het klantdocument is het berekende deel plus per stap één Nederlandse alinea. De lange
    // stappenbijlage (Engelse koppen, "Thread", "null", dubbele taken) gaat naar het technische deel (sectie
    // "technisch", vóór "full" opgeslagen), niet meer naar de klant.
    // K9 (breuktaal binnen de spreiding) met dezelfde vrijstellingen als de diagnosepoort (review 17 december 2026, punt 6).
    const poortVoorK9 = poortOordeel(diagnoses);
    const k9Ctx = { maandreeks, breukBevestigd: breukBevestigd(diagnoses), breukGedragen: (zin: string) => breukZinGedragen(zin, poortVoorK9) };
    // Review 17 december 2026, punt 1: een breukzin die uit het klantdocument gaat, staat ook in de stapconclusie, en die
    // komt in het technische deel en in de laag operating detail ("- Conclusion: ..."), die de PDF toont. Vóór het
    // weghalen blokkeerde zo'n zin de hele run; nu gaat hij overal weg, niet alleen uit het klantdocument.
    const technischBreuk = haalBreuktaalWeg(nabewerkMaandrapport([STAPPEN_KOP, structured.deliverable_markdown].filter(Boolean).join("\n\n"), nabewerking), { ...k9Ctx, vrijeBlokken: ["samenvatting", "beursedities"] });
    const technischMarkdown = technischBreuk.tekst;
    structured.deliverable_markdown = nabewerkMaandrapport(
      [berekendBovenaan([googleDekking ? zonderDatabasis(googleDekking) : googleDekking, samenvatting]), stapAlineas(parsedSteps.map((step) => ({ ...step, zonderData: legeStappen.some((l) => l.nummer === step.stepNumber) })), { metingRood: metingRoodVoorPoort, verboden: new Set(diagnoses.filter((d) => d.uitkomst !== "niet_beoordeeld").flatMap((d) => d.gevolgen.verboden)), codecijfers: codecijfersUitBlad(feitenblad) })].filter(Boolean).join("\n\n"),
      nabewerking
    );
    // Dezelfde nabewerking op de delen die de PDF los leest.
    structured.final_sop.markdown = nabewerkMaandrapport(structured.final_sop.markdown, nabewerking);
    structured.executive_markdown = structured.final_sop.markdown;
    const operatingBreuk = haalBreuktaalWeg(nabewerkMaandrapport(structured.operating_detail.markdown, nabewerking), k9Ctx);
    structured.operating_detail.markdown = operatingBreuk.tekst;
    structured.appendix_markdown = nabewerkMaandrapport(structured.appendix_markdown, nabewerking);
    // Is de kern na de cijferpoort weg (de synthese of alle acties), dan wordt er niet geleverd: AC-21
    // blokkeert, en de platformbeheerder krijgt een melding (hieronder, bij de blokkade).
    const kernOordeel = beoordeelKern({ synthese: synthesePoort, stappen: cijferpoortRapporten.filter((r) => r.stap !== 13) });
    // K9: een onterechte breukzin in de modeltekst gaat eruit (zoals de cijferpoort en de tekstpoort dat doen) en het rapport
    // wordt geleverd; alleen als er daarna geen modeltekst meer over is, blokkeert K9. Wat de code tussen de merktekens
    // schrijft (de jaarregel met de kanttekening over een meetbreuk), telt nooit (hertest 17 december 2026).
    // De tekst van vóór het weghalen gaat bij een blokkade in de metadata (review 17 december 2026, punt 2a).
    const klantdocumentVoorK9 = structured.deliverable_markdown;
    const breukWeg = haalBreuktaalWeg(structured.deliverable_markdown, k9Ctx);
    structured.deliverable_markdown = breukWeg.tekst;
    const rapportHersteld = breukWeg.weg.length > 0 && !breukWeg.kernWeg ? [breuktaalWegMelding(breukWeg.weg, false)] : [];
    // Modeltekst die de code in het berekende blok zet (ingreep, effect, geweigerde en voorgestelde acties): K9 slaat dat
    // blok over, dus hier apart; weghalen kan daar niet zonder de tabel te breken, dus blokkeert het (review, punt 3).
    const breukModelvelden = breukInModelvelden(modelveldenKlantFormat({ acties: actieKeuze, geweigerdeActies, evaluatiepunten }), k9Ctx);
    const rapportFouten = [
      ...(kernOordeel.teRedden ? [] : [`Cijferpoort: de kern is niet te redden (${kernOordeel.redenen.join("; ")})`]),
      ...(breukWeg.kernWeg ? [breuktaalWegMelding(breukWeg.weg, true)] : []),
      ...(breukModelvelden.length > 0 ? [breukModelveldenMelding(breukModelvelden)] : []),
      ...keurMaandrapport(structured.deliverable_markdown, {
        stappenZonderData: legeStappen,
        stapStatussen: parsedSteps.map((step) => ({ stap: step.stepNumber, status: step.status })),
        maandreeks,
        // Breuktaal mag als de breukdetector (diagnose.ts, A-02) hem bevestigt.
        breukBevestigd: breukBevestigd(diagnoses),
        breukGedragen: k9Ctx.breukGedragen,
        weekdataPerEntiteit: false,
        accountWeken,
        targetsIngesteld,
        eisSamenvatting: true,
        zoekImpressiesYoy: zoekImpressiesYoyFractie(typeYoy),
      }),
    ];
    const acceptanceReport = validateMonthlyAcceptance({
      stepCount: adapter.stepCount,
      expectedStepNumbers: adapter.expectedStepNumbers,
      expectedCheckpointCount: adapter.expectedCheckpointCount,
      deliverableMarkdown: structured.deliverable_markdown,
      rapportFouten,
      rapportHersteld,
      narrativeSteps: googleNarrativeSteps,
      recommendations: structured.recommendations,
      tasks: structured.tasks,
      finalSop: { recommendations: structured.final_sop.recommendations, tasks: structured.final_sop.tasks, qa_self_check: structured.final_sop.qa_self_check },
      coverage: structured.coverage,
      findings: curatedFindings,
      // F5 fase3: checkpointOutputs.length telt hoeveel checkpoints daadwerkelijk zijn
      // GESLAAGD (één push per checkpointnaam, uitsluitend bij een geslaagde parse -- zie
      // hierboven). checkpointSteps.length telde in plaats daarvan elke LLM-aanroep, dus ook een
      // geslaagde reparatiepoging bovenop de gefaalde primaire poging (1 checkpoint -> 2 pushes),
      // waardoor AC-11 zelfs een correct herstelde checkpoint liet falen. LIVE bevestigd op 19
      // augustus 2026: 5 van de 5 Google-runs faalden op "2/1 checkpoints" terwijl de checkpoint
      // zelf, na reparatie, gewoon geslaagd was.
      checkpointsRun: checkpointOutputs.length,
      stepValidations: officialStepValidations,
      // AC-22 (jury maandrun 19 december 2026, punt 8): "niet beschikbaar" of "ontbreekt" in het klantdocument, in de uitvoer van
      // een stap die met data draaide, of een bevinding ("Wasteful Spend" 0), terwijl de lijsten, de assetgroepen of de
      // PMax-zoektermen rijen hebben (data-die-er-is.ts). De assets tellen alleen als stap 8 ze kreeg (assetSectie): een PMax
      // die in het venster niets uitgaf, is geen bron waarover stap 8 iets had moeten zeggen.
      nietBeschikbaar: nietBeschikbaarMaarWelRijen(ac22Teksten(structured.deliverable_markdown, steps, GEEN_DATA_MODEL), curatedFindings, {
        doelgroeplijsten: telDoelgroeplijsten(doelgroeplijstData), assetgroepen: assetSectie ? assetgroepData.length + pmaxAssetData.length : 0, pmaxZoektermen: pmaxZoektermData.length,
        pmaxZonderConversie: pmaxStand?.zonderConversie ?? 0,
      }),
    });
    const qualityGate = buildMonthlyQualityGate({
      stepValidations: officialStepValidations,
      acceptance: acceptanceReport,
    });

    // De code schrijft hier en daar zelf nog een euroteken (monthly-structured.ts); in een ander
    // account wordt dat het eigen teken, overal in de uitvoer (rapport, bevindingen, taken).
    Object.assign(structured, zetBedragtekensOmDiep({ ...structured }, valuta));
    curatedFindings.splice(0, curatedFindings.length, ...zetBedragtekensOmDiep(curatedFindings, valuta));
    // De tekstpoort: nooit "data ontbreekt" voor wat er staat (lib/sync/volledigheid.ts, poortOntbreekt).
    // Jury maandrun 19 december 2026, punt 3: de zinnen die de code zelf schrijft over wat deze analyse niet bekeek, blijven
    // (isCodezinGeenData), en ná de poort gaat het Databasis-blok er nog één keer uit, met de codes van Google
    // (klantlaagSchoon): de poort zette het blok terug in een document dat al opgeschoond was.
    const fullOutput = klantlaagSchoon(
      bewaakUitvoer(sanitizeOutput(structured.deliverable_markdown), enrichment.volledigheid, "monthly", { vrij: isCodezinGeenData }).tekst,
      { namen: allCampaignNames },
    );
    // Het technische deel ook in structured_monthly_v2 (technisch_markdown): de PDF-export valideert en leest dat, want
    // het klantdocument heeft de koppen van final_sop en operating_detail niet meer (review ronde 3, B1).
    const technischVoorOpslag = bewaakOpslag(sanitizeOutput(zetBedragtekensOm(technischMarkdown, valuta)));

    await updateProgressPhase(supabase, {
      jobId,
      phaseKey: "save_outputs",
      message: "Analyse, findings en taken opslaan...",
    });
    const qualityGatePayload = {
      analysis_date: analysisDate,
      // Per stap wat de cijferpoort herstelde en weggooide, met de regel-ids (blok B1).
      cijferpoort: cijferpoortSamenvatting(cijferpoortRapporten, kernOordeel),
      // K9: de breukzinnen die uit de modeltekst zijn gehaald (blok hierboven), met het woord.
      breuktaal_weg: breukWeg.weg.slice(0, 12).map((w) => ({ woord: w.woord, zin: w.zin.slice(0, 240) })),
      // Dezelfde regel op het technische deel en de laag operating detail (die de PDF toont), en wat K9 in de modelvelden
      // van het berekende blok vond (blokkeert).
      breuktaal_weg_bijlage: [...technischBreuk.weg, ...operatingBreuk.weg].slice(0, 12).map((w) => ({ woord: w.woord, zin: w.zin.slice(0, 240) })),
      breuktaal_modelvelden: breukModelvelden.slice(0, 12).map((w) => ({ woord: w.woord, zin: w.zin.slice(0, 240) })),
      // De diagnoses (blok B2) met hun bewijs, wat de diagnosepoort weghaalde, en de keuze van de acties.
      diagnoses: diagnoses.map((d) => ({ id: d.id, regel: d.regel, detector: d.detector, uitkomst: d.uitkomst, label: d.label, bewijs: d.bewijs, campagnes: d.campagnes ?? [], aanname: d.aanname ?? null })),
      diagnosepoort: diagnosepoortRapporten.map((r) => ({
        stap: r.stap,
        weg: r.weg.slice(0, 12).map((w) => ({ regel: w.regel, zin: w.zin.slice(0, 240) })),
        hersteld: (r.hersteld ?? []).slice(0, 12).map((h) => ({ regel: h.regel, zin: h.zin.slice(0, 240), naar: h.naar.slice(0, 320) })),
      })),
      acties: { gekozen: actieKeuze.rijen.map((r) => ({ campagne: r.campagne, bron: r.bron, laag: r.laag })), lot: actieKeuze.lot, geweigerd: actieKeuze.geweigerd.map((g) => ({ regel: g.regel, actie: g.actie.slice(0, 160) })), onbesprokenVerliesposten: onbesproken },
      passed: qualityGate.passed,
      state: qualityGate.state,
      invalid_steps: qualityGate.invalid_steps,
      blocking_reasons: qualityGate.blocking_reasons,
      acceptance: acceptanceReport,
      step_validations: officialStepValidations,
      candidate_counts: {
        findings: canonical.findings.length,
        curated_findings: curatedFindings.length,
        recommendations: structured.recommendations.length,
        tasks: structured.tasks.length,
        threads: structured.threads.length,
      },
    };
    const { data: qualityGateRow, error: qualityGateErr } = await saveAnalysisOutputSection({
      supabase,
      row: {
        client_id: clientId,
        sop_type: adapter.sopTypeKey,
        analysis_date: analysisDate,
        period_start: periodStart,
        period_end: periodEnd,
        section: "quality_gate_monthly_v2",
        output: JSON.stringify(qualityGatePayload),
        model_used: steps[0].model,
        tokens_used: 0,
        step_number: 0,
        step_name: "quality_gate_monthly_v2",
      },
      select: "id, created_at",
      refreshCreatedAt: true,
    });
    if (qualityGateErr) {
      throw new Error(`Opslaan quality_gate_monthly_v2 mislukt: ${qualityGateErr.message}`);
    }
    const qualityGateReceipt = qualityGateRow && typeof qualityGateRow === "object" && "id" in qualityGateRow
      ? {
          id: String((qualityGateRow as { id: string }).id),
          created_at: String((qualityGateRow as { created_at?: string | null }).created_at ?? ""),
          section: "quality_gate_monthly_v2" as const,
        }
      : null;

    if (!qualityGate.passed) {
      partialOutputExists = true;
      // De kern viel weg in de cijferpoort: niets naar de klant, wel een melding aan de
      // platformbeheerder (het platformkanaal van lib/notifications.ts). Niet in een terugtest.
      if (!kernOordeel.teRedden && !peildatum) {
        await notify(supabase, {
          type: "analysis_blocked",
          clientId,
          channel: "google_ads",
          kernfeit: `Maandanalyse ${analysisMonth} niet geleverd: cijferpoort, ${kernOordeel.redenen.join("; ")}`,
        });
      }
      await markProgressFailed(supabase, {
        jobId,
        errorMessage: qualityGate.blocking_reasons.join(" | "),
        metadata: {
          analysis_date: analysisDate,
          sop_type: adapter.sopTypeKey,
          quality_gate: qualityGate,
          structured_saved: false,
          // De tekst die niet geleverd werd, met de redenen: op 17 december was niet te zien welke zin K9 tegenhield.
          geblokkeerde_tekst: geblokkeerdeTekst(klantdocumentVoorK9, qualityGate.blocking_reasons, breukWeg.weg),
        },
        partialOutputExists: true,
      });

      return Response.json({
        jobId,
        clientId,
        sopType: "monthly",
        analysisDate,
        period: { start: periodStart, end: periodEnd },
        model: steps[0].model,
        totalTokens: runTotalen(steps, machineSteps).tokens,
        totalLatencyMs: runTotalen(steps, machineSteps).latencyMs,
        qualityGate,
        steps: steps.map((step) => ({
          step: step.stepNumber,
          name: step.stepName,
          tokens: step.tokensUsed,
          latencyMs: step.latencyMs,
          retries: step.retries,
          saved: step.saved,
          output: step.output,
        })),
        internalPipeline: {
          structuredSteps: parsedSteps.length,
          checkpoints: checkpointSteps.length,
        },
        structured: {
          findings: curatedFindings.length,
          recommendations: structured.recommendations.length,
          tasks: structured.tasks.length,
          saved: false,
          findingsParseOk: parsedSteps.every((step) => Array.isArray(step.findings)),
          recsParseOk: true,
          clusters: structured.clusters.length,
          displayFindings: structured.display_findings.length,
          threads: structured.threads.length,
          coverage: structured.coverage,
          stepValidations,
          acceptance: acceptanceReport,
        },
        fullOutput: null,
      }, { status: 422 });
    }

    // Het technische deel (de stappenbijlage) vóór "full": "full" is het afrondingsteken van de run.
    const { error: technischErr } = await saveAnalysisOutputSection({
      supabase,
      row: {
        client_id: clientId, sop_type: adapter.sopTypeKey, analysis_date: analysisDate, period_start: periodStart, period_end: periodEnd,
        section: "technisch", output: technischVoorOpslag, model_used: steps[0].model, tokens_used: 0, step_number: 0, step_name: "technisch",
      },
    });
    if (technischErr) logger.warn("[monthly] technisch deel niet opgeslagen; het klantdocument gaat door", { clientId, fout: technischErr.message });

    const { data: fullRow, error: fullErr } = await saveAnalysisOutputSection({
      supabase,
      row: {
        client_id: clientId,
        sop_type: adapter.sopTypeKey,
        analysis_date: analysisDate,
        period_start: periodStart,
        period_end: periodEnd,
        section: "full",
        output: fullOutput,
        model_used: steps[0].model,
        tokens_used: runTotalen(steps, machineSteps).tokens,
        step_number: 0,
        step_name: "full",
      },
      select: "id, created_at",
      refreshCreatedAt: true,
    });

    if (fullErr) {
      throw new Error(`Opslaan full output mislukt: ${fullErr.message}`);
    }
    const analysisId = fullRow && typeof fullRow === "object" && "id" in fullRow
      ? String((fullRow as { id: string }).id)
      : null;
    const fullReceipt = fullRow && typeof fullRow === "object" && "id" in fullRow
      ? {
          id: String((fullRow as { id: string }).id),
          created_at: String((fullRow as { created_at?: string | null }).created_at ?? ""),
          section: "full" as const,
        }
      : null;
    if (!analysisId || !fullReceipt) {
      throw new Error("Opslaan full output leverde geen save receipt op.");
    }
    partialOutputExists = Boolean(analysisId);

    const { data: structuredRow, error: structuredErr } = await saveAnalysisOutputSection({
      supabase,
      row: {
        client_id: clientId,
        sop_type: adapter.sopTypeKey,
        analysis_date: analysisDate,
        period_start: periodStart,
        period_end: periodEnd,
        section: "structured_monthly_v2",
        output: bewaakOpslag(JSON.stringify({
          stats: {
            ...canonical.stats,
            curated_count: curatedFindings.length,
          },
          findings: structured.findings,
          final_sop: structured.final_sop,
          operating_detail: structured.operating_detail,
          display_findings: structured.display_findings,
          canonical_metric_snapshot: structured.canonical_metric_snapshot,
          threads: structured.threads,
          clusters: structured.clusters.map((cluster) => ({
            cluster_id: cluster.cluster_id,
            issue_cluster: cluster.issue_cluster,
            canonical_entity_name: cluster.canonical_entity_name,
            display_label: cluster.display_label,
            canonical_metric: cluster.canonical_metric,
            related_finding_ids: cluster.related_finding_ids,
            dominant_severity: cluster.dominant_severity,
            dominant_confidence: cluster.dominant_confidence,
            root_cause_summary: cluster.root_cause_summary,
            evidence_summary: cluster.evidence_summary,
            actionability: cluster.actionability,
          coverage_dimensions: cluster.coverage_dimensions,
          })),
          coverage: enforcedCoverage.coverage,
          recommendations: structured.recommendations,
          tasks: structured.tasks,
          executive_markdown: structured.executive_markdown,
          deliverable_markdown: structured.deliverable_markdown,
          technisch_markdown: technischVoorOpslag,
          coverage_markdown: structured.coverage_markdown,
          appendix_markdown: structured.appendix_markdown,
          ...(structured.editie_feiten_markdown ? { editie_feiten_markdown: structured.editie_feiten_markdown } : {}),
          checkpoints: checkpointOutputs,
          parsed_steps: parsedSteps.map((step) => ({
            stepNumber: step.stepNumber,
            stepName: step.stepName,
            narrative: step.narrative,
            log_entries: step.log_entries,
            findings: step.findings,
            status: step.status,
            actions: step.actions,
            step_conclusion: step.step_conclusion,
          })),
          step_validations: stepValidations,
          acceptance: acceptanceReport,
          quality_gate: qualityGate,
          success_next_month: structured.success_next_month,
          what_is_not_the_problem: structured.what_is_not_the_problem,
        })),
        model_used: steps[0].model,
        tokens_used: 0,
        step_number: 0,
        step_name: "structured_monthly_v2",
      },
      select: "id, created_at",
      refreshCreatedAt: true,
    });
    if (structuredErr) {
      throw new Error(`Opslaan structured_monthly_v2 mislukt: ${structuredErr.message}`);
    }
    const structuredReceipt = structuredRow && typeof structuredRow === "object" && "id" in structuredRow
      ? {
          id: String((structuredRow as { id: string }).id),
          created_at: String((structuredRow as { created_at?: string | null }).created_at ?? ""),
          section: "structured_monthly_v2" as const,
        }
      : null;
    if (!structuredReceipt) {
      throw new Error("Opslaan structured_monthly_v2 leverde geen save receipt op.");
    }

    // Jury maandrun 19 december 2026, punt 9: de aanbevelingen en taken komen uit de uiteindelijke actietabel (één bron), niet
    // uit de synthese ("Containment: ..."/"Recovery: ..." die de actiekeuze juist schrapte). Wat de synthese voorstelde en niet
    // gekozen is, staat in structured_monthly_v2 en onder "Keuze van de acties", niet als open taak.
    const uitTabel = opslagUitActietabel(actieKeuze.rijen, { vandaag: analyseNu().toISOString().slice(0, 10), namen: allCampaignNames });
    const nietGekozen = structured.tasks.length;
    if (nietGekozen > 0) logger.info(`[monthly] ${nietGekozen} taken uit de synthese niet als open taak geschreven; ${uitTabel.tasks.length} uit de actietabel`, { clientId });
    const opslag = await persistMonthlyStructuredData({
      supabase, clientId, analysisId, sopType: adapter.sopTypeKey, analysisDate,
      // Review van 19 december 2026, punt 3: ook een ingevoerd jaardoel (conversies of omzet in kpi_targets) is een doel van de klant.
      curatedFindings, structured: { recommendations: uitTabel.recommendations, tasks: uitTabel.tasks, clusters: structured.clusters },
      klantdoelIngesteld: targetsIngesteld || klantJaardoelIngevoerd(targetResult),
    });
    if (!opslag.ok) {
      return opslagMisluktAntwoord(supabase, { jobId, analysisDate, sopType: adapter.sopTypeKey, opslag });
    }
    const structuredSaved = Boolean(qualityGateReceipt && fullReceipt && structuredReceipt);

    // Fase 2 (docs/MASTERPLAN.md): eerste, bewust niet-blokkerende observatie van de negen
    // kwaliteitspoorten op deze echte run. Zie de kop van migratie 083 en
    // lib/decision/gate-observations.ts voor het waarom -- runGates() hing tot nu toe nergens aan
    // deze route. Draait op data die hierboven toch al berekend is, fire-and-forget: een fout of
    // trage observatie mag deze respons nooit vertragen of laten falen. Alleen deze functie: de
    // POST-handler stuurt meta_ads/linkedin_ads al eerder naar hun eigen handler door (regel 1268
    // e.v.), dus adapter.channel is hier altijd "google_ads".
    const laatsteMaand = (rijen: Record<string, unknown>[]): string | undefined =>
      rijen.reduce<string | undefined>((max, r) => {
        const m = String(r.month ?? "");
        return m && (!max || m > max) ? m : max;
      }, undefined);
    const isMaand = laatsteMaand(isData as Record<string, unknown>[]);
    const isRijenLaatsteMaand = isMaand ? (isData as Record<string, unknown>[]).filter((r) => String(r.month ?? "") === isMaand) : [];
    const kwMaand = laatsteMaand(keywordData as Record<string, unknown>[]);
    const kwRijenLaatsteMaand = kwMaand ? (keywordData as Record<string, unknown>[]).filter((r) => String(r.month ?? "") === kwMaand) : [];
    const accountDataChrono = accountData as Record<string, unknown>[]; // al oplopend besteld (order("month"))

    // Niet in een terugtest: beheerdata van een run die er in productie niet was.
    if (!actieveTerugtest()) void bureauVanKlant(supabase, clientId).then((agencyId) => {
      const gateInput: GateInput = {
        runId: jobId,
        agencyId: agencyId ?? "onbekend",
        accountId: clientId,
        analysisDate,
        dataQuality: accountDataChrono.length > 0 ? {
          accountMonthly: accountDataChrono as Array<{ month: string; impressions: number; clicks: number; cost: number; conversions: number; conversions_value: number; ctr?: number; avg_cpc?: number; conversion_rate?: number; cost_per_conversion?: number; roas?: number }>,
          campaignMonthly: campaignData as unknown as Array<{ campaign_name: string; month: string; cost: number; conversions: number; conversions_value: number }>,
          conversionLagDays: (settingsForLag?.conversion_lag_days as number) ?? 3,
          lastCompleteMonth,
          hasKpiTargets: !!clientCtx.goalsSection,
        } : undefined,
        rankLoss: isRijenLaatsteMaand.length > 0 ? {
          keywords: kwRijenLaatsteMaand.map((k): KeywordQsRow => ({
            cost: Number(k.cost ?? 0),
            quality_score: k.quality_score == null ? null : Number(k.quality_score),
          })),
          // Gewogen naar impressies (quality-gates.ts): het ongewogen gemiddelde liet een campagne
          // met 40 impressies even zwaar tellen als een met 40.000.
          rankLostIs: gewogenRankLostIs(isRijenLaatsteMaand) ?? 0,
        } : undefined,
        claimCheck: curatedFindings.length > 0 ? {
          stepNumber: 1,
          findings: curatedFindings,
          campaignRows: campaignData as Record<string, unknown>[],
          accountRows: accountData as Record<string, unknown>[],
          periodStart,
          periodEnd,
        } : undefined,
        kpiChain: accountDataChrono.length >= 2 ? {
          previousMonth: accountDataChrono[accountDataChrono.length - 2] as unknown as Record<string, number>,
          currentMonth: accountDataChrono[accountDataChrono.length - 1] as unknown as Record<string, number>,
          resultMetric: "conversions",
        } : undefined,
        contradiction: { recommendations: structured.recommendations, tasks: structured.tasks },
        stepValidationsReport: officialStepValidations,
        coverageReport: enforcedCoverage.coverage,
        actionGating: { findings: curatedFindings, recommendations: structured.recommendations },
        publishReport: { passed: qualityGate.passed, state: qualityGate.state, blockingReasons: qualityGate.blocking_reasons },
      };
      return recordGateObservations(supabase, gateInput);
    });

    const { tokens: totalTokens, latencyMs: totalLatency } = runTotalen(steps, machineSteps);

    await markProgressCompleted(supabase, {
      jobId,
      message: "Maandelijkse SOP-analyse gereed.",
      metadata: {
        analysis_date: analysisDate,
        sop_type: adapter.sopTypeKey,
        structured_saved: structuredSaved,
        opslag,
        save_receipts: {
          quality_gate_monthly_v2: qualityGateReceipt,
          full: fullReceipt,
          structured_monthly_v2: structuredReceipt,
        },
      },
      partialOutputExists,
    });

    logCacheSummary(callMark, `monthly ${clientId}`);

    // Faalt zacht, blokkeert nooit deze respons -- zie lib/analysis/auto-cross-channel-trigger.ts.
    // Als de kwaliteitspoort deze cyclus blokkeerde, vindt readyForSynthesis() hier gewoon geen
    // geldige structured_monthly_v2 voor dit kanaal en slaat de synthese vanzelf over -- geen
    // aparte check nodig op qualityGate.passed.
    // Via after(): draait NA het versturen van de respons, telt dus niet meer mee in de tijd die
    // de client op dit fetch-antwoord wacht. Stond hier eerst als blokkerende await vóór de
    // return -- dat telde wel mee in maxDuration, en op Google (de zwaarste van de drie kanalen,
    // met zijn eigen extra 7A/7B-stap) duwde de opgetelde tijd de client's kant van de wachttijd
    // over de 300s heen, met Vercel's platte foutpagina i.p.v. JSON als gevolg ("Unexpected token
    // 'A'...", live gezien op demo-greentech).
    // Niet in een terugtest (lib/terugtest/): de syntheses zijn extra modelaanroepen (kosten), en na
    // de respons is de klok van de terugtest niet gegarandeerd.
    if (!actieveTerugtest()) {
      vervolgNaRespons(async () => {
        await triggerCrossChannelSynthesisIfReady(supabase, clientId);
        // Idem voor cross-account: zie lib/analysis/auto-portfolio-synthesis-trigger.ts.
        await triggerPortfolioSynthesisIfReady(supabase, clientId);
      });
    }

    return Response.json({
      jobId,
      clientId,
      sopType: "monthly",
      analysisDate,
      period: { start: periodStart, end: periodEnd },
      model: steps[0].model,
      totalTokens,
      totalLatencyMs: totalLatency,
      steps: steps.map((step) => ({
        step: step.stepNumber,
        name: step.stepName,
        tokens: step.tokensUsed,
        latencyMs: step.latencyMs,
        retries: step.retries,
        saved: step.saved,
        output: step.output,
      })),
      internalPipeline: {
        structuredSteps: parsedSteps.length,
        checkpoints: checkpointSteps.length,
      },
      structured: {
        findings: curatedFindings.length,
        recommendations: structured.recommendations.length,
        tasks: structured.tasks.length,
        saved: structuredSaved,
        opslag,
        findingsParseOk: parsedSteps.every((step) => Array.isArray(step.findings)),
        recsParseOk: true,
        clusters: structured.clusters.length,
        displayFindings: structured.display_findings.length,
        threads: structured.threads.length,
        coverage: structured.coverage,
        stepValidations,
        acceptance: acceptanceReport,
        qualityGate,
        saveReceipts: {
          quality_gate_monthly_v2: qualityGateReceipt,
          full: fullReceipt,
          structured_monthly_v2: structuredReceipt,
        },
      },
      fullOutput,
    });
  } catch (err) {
    await markProgressFailed(supabase, {
      jobId,
      errorMessage: rustigeZin(err),
    });
    return rustigFoutAntwoord("api/analysis/monthly", err);
  }
  };

  if (peildatum) {
    return draaiTerugtest({ supabase, peildatum, cadans: "monthly", clientId, jobId, maxEuro, voerUit });
  }
  // Geslaagd: de analyse ook in Bestanden > SOP's (lib/analysis/sop-bestand.ts), voor elke aanroeper.
  return metSopBestand(await voerUit(supabase), { supabase, clientId, channel: adapter.channel, cadans: "monthly" });
}

/** Wat de Merchant-sync in een terugtest teruggeeft: niets, met de reden (geen aanroep). */
/** De Google Ads-credentials van het bureau van deze klant voor de live Merchant-aanvulling, of null. */
async function merchantCredentialsVanBureau(supabase: SupabaseClient, clientId: string): Promise<GoogleAdsCredentials | null> {
  const googleToegang = await googleToegangVoorKlant(supabase, clientId);
  if (!googleToegang.ok && googleToegang.toestand !== "niet_gekoppeld") {
    logger.warn("[monthly] geen Google-toegang voor Merchant", { clientId, toestand: googleToegang.toestand, reden: googleToegang.reden });
  }
  return googleToegang.ok ? googleToegang.credentials : null;
}

function merchantOvergeslagenInTerugtest(): MerchantSyncResult {
  const tekst = "Merchant-producten overgeslagen in een terugtest (live stand, na de peildatum).";
  actieveTerugtest()?.meld(tekst);
  return { tracker: "unavailable", products: [], message: tekst };
}
