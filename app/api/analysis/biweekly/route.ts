import { NextRequest } from "next/server";
import { metWachtrijModusVoorVerzoek, vervolgNaRespons } from "@/lib/analysis/wachtrij-route";
import { poortVoorAnalyse, bewaakUitvoer } from "@/lib/sync/volledigheid-lezen";
import { metVastlegging, vastleggingUitVerzoek, type Vastlegging } from "@/lib/eval/vastlegging";
import { buildBiWeeklyStep1Prompt, buildBiWeeklyStep2Prompt, buildBiWeeklyStep3Prompt, buildBiWeeklyStep4Prompt, BIWEEKLY_FINDINGS_SYSTEM, BIWEEKLY_RECS_SYSTEM, bepaalNormBron } from "@/lib/prompts/sop-prompts";
import {
  getSupabase,
  getOpenRouterKey,
  fetchClientContext,
  runStep,
  monthsAgo,
  fmt,
  today,
  analyseNu,
  saveAnalysisOutputSection,
  type AnalysisResult,
  type StepResult,
} from "@/lib/analysis/helpers";
import { buildEnrichmentContext } from "@/lib/analysis/enrichment";
import { computeAnalysisTargets, geenMaandtargetsTekst, maandtargetRegel, verwachtDezeMaandRegel } from "@/lib/analysis/compute-targets";
import { computeDataReliability } from "@/lib/analysis/data-reliability";
import { computeMetaReliability, computeLinkedinReliability, computeMicrosoftReliability } from "@/lib/analysis/channel-reliability";
import { sanitizeOutput } from "@/lib/analysis/sanitize";
import { checkDataFreshness } from "@/lib/sync/freshness";
import { datastandVoorKlant, datastandBlokkade } from "@/lib/sync/datastand";
import { kanaalDataOntbreekt } from "@/lib/analysis/kanaal-datapoort";
import { computePacingFacts, formatPacingFacts } from "@/lib/analysis/comparison-facts";
import { sectorTabelMetLabelverwijzing } from "@/lib/analysis/expert-layers";
import { bouwBiweeklyVergelijking, haalGoogleCampagneMaanden, haalGoogleCampagneTypen } from "@/lib/analysis/biweekly-google-vergelijking";
import { buildMonthlyHandoff } from "@/lib/analysis/monthly-handoff";
import { extractStructuredData } from "@/lib/analysis/extract-structured";
import { rondExtractieAf } from "@/lib/analysis/run-afronding";
import { toPromptTable } from "@/lib/analysis/prompt-table";
import {
  GEEN_MODEL,
  afgeslotenMaandVan,
  beoordeelImpressieaandeel,
  geenDataUitvoer,
  impressieaandeelBlok,
  stap3DataBlokken,
  stap3HeeftData,
  zoektermenLaatstePeriode,
} from "@/lib/analysis/biweekly-google-data";
import { fetchNameMap, fetchDaily as fetchMetaDaily } from "@/lib/meta/analysis-data";
import { fetchMicrosoftDaily, fetchMicrosoftNameMap } from "@/lib/microsoft/analysis-data";
import {
  createProgressJob,
  markProgressFailed,
  markProgressUitgesteld,
  updateProgressPhase,
} from "@/lib/progress/server";
import { gestartDoorUitVerzoek } from "@/lib/progress/gestart-door";
import { buildGeheugenMetTaken, alsContextBlok } from "@/lib/analysis/geheugen-grounding";
import { ALLE_SOP_CHANNELS, type SopChannel } from "@/lib/analysis/sop-channel-config";
import { metSopBestand } from "@/lib/analysis/sop-bestand";
import { magSopDraaien } from "@/lib/tenancy/sop-dekking";
import { vereisKlantToegangUitBody, weigerDemoAnalyseZonderSessie } from "@/lib/auth/server";
import { controleerPlafond, schatSopRunKosten } from "@/lib/analysis/uitgavenplafond";
import { klantVanId } from "@/lib/tenancy/klanten";
import { logger } from "@/lib/logger";
import { ruimVastgelopenRunsOp } from "@/lib/scheduler/vastgelopen-runs";
import { resolveTargets, type TargetRow } from "@/lib/analysis/o2-targets-cost";
import { triggerLiteCrossChannelSynthesisIfReady } from "@/lib/analysis/auto-cross-channel-trigger";
import { actieveTerugtest } from "@/lib/terugtest/actief";
import { leesPeildatum, leesMaxEuro, terugtestWeigering } from "@/lib/terugtest/peildatum";
import { vereisTerugtestToegang } from "@/lib/terugtest/toegang";
import { draaiTerugtest } from "@/lib/terugtest/run";
import type { SupabaseClient } from "@supabase/supabase-js";
import { rustigFoutAntwoord } from "@/lib/google-db/rustige-fout-server";
import { rustigeZin } from "@/lib/google-db/rustige-fout";

// Zelfde reden als app/api/analysis/monthly/route.ts: zonder dit valt de route terug op Vercel's
// (veel kortere) platformdefault en breekt een lange analyse af met een platte foutpagina i.p.v.
// JSON, wat de client als "Unexpected token... is not valid JSON" laat zien in plaats van een
// bruikbare foutmelding.
// 600s sinds de upgrade naar Vercel Pro (mag in code tot 1800s) -- zelfde marge-redenering
// als app/api/analysis/monthly/route.ts, waar de kale Google-hoofdanalyse al 284-313s bleek
// te duren op de oude 300s-grens.
export const maxDuration = 600;

// Gedeeld door alle drie de kanalen: elke stap sluit af met "TOP 3 BEVINDINGEN STAP N: ...",
// en die worden als beknopte samenvatting doorgegeven aan de extractie-stap (i.p.v. de volledige
// narratieve tekst nog eens te laten lezen).
function extractTopFindings(output: string): string[] {
  const topFindings: string[] = [];
  const stepMatches = output.matchAll(/TOP 3 BEVINDINGEN STAP (\d+):\s*([\s\S]*?)(?:\n\n|\n---|$)/g);
  for (const match of stepMatches) {
    topFindings.push(`Stap ${match[1]}: ${match[2].trim()}`);
  }
  return topFindings;
}

function monthText(currentMonth: number, targetResult: Awaited<ReturnType<typeof computeAnalysisTargets>>): string {
  // Zonder doel (vorig jaar niet volledig gemeten): geen lijst met nullen, wel waarom.
  const geen = geenMaandtargetsTekst(targetResult);
  if (geen) return geen;
  return targetResult
    ? `\n\n## Maandtargets (berekend door forecast engine)
${targetResult.monthlyExpected.map((t) => `- Maand ${t.month}: ${maandtargetRegel(t, undefined, { metSpend: true })}`).join("\n")}
Huidige maand: ${currentMonth} (${["Jan","Feb","Mrt","Apr","Mei","Jun","Jul","Aug","Sep","Okt","Nov","Dec"][currentMonth - 1]})
${verwachtDezeMaandRegel(targetResult.monthlyExpected[currentMonth - 1])}
BELANGRIJK: Gebruik deze maandtargets als benchmark, NIET het jaardoel.`
    : "";
}

// Een stap zonder data roept geen model aan (doorlichting december 2026, punt 9): de vaste tekst
// wordt opgeslagen als elke andere stap, met model_used "runtime-fallback" en nul tokens, zodat de
// sectie bestaat en zichtbaar is dat er niets is gedraaid.
async function vasteStap(
  supabase: SupabaseClient,
  rij: { clientId: string; sopType: string; periodStart: string; periodEnd: string; stepNumber: number; stepName: string; output: string }
): Promise<StepResult> {
  const { error } = await saveAnalysisOutputSection({
    supabase,
    row: {
      client_id: rij.clientId,
      sop_type: rij.sopType,
      analysis_date: today(),
      period_start: rij.periodStart,
      period_end: rij.periodEnd,
      section: rij.stepName,
      output: rij.output,
      model_used: GEEN_MODEL,
      tokens_used: 0,
      step_number: rij.stepNumber,
      step_name: rij.stepName,
    },
  });
  return {
    stepNumber: rij.stepNumber, stepName: rij.stepName, output: rij.output, model: GEEN_MODEL,
    tokensUsed: 0, saved: !error, latencyMs: 0, retries: 0,
  };
}

async function runGoogleBiWeeklyAnalysis(supabase: SupabaseClient, apiKey: string, clientId: string, jobId: string, triggeredBy: string): Promise<Response> {
  await createProgressJob(supabase, {
    jobId,
    clientId,
    triggeredBy,
    jobType: "biweekly_sop",
    initialMessage: "Bi-weekly analyse wordt voorbereid...",
    metadata: { sop_type: "biweekly" },
  });
  await updateProgressPhase(supabase, {
    jobId,
    phaseKey: "fetch_data",
    message: "Account-, campagne- en weekdata ophalen...",
  });
  const periodStart = monthsAgo(3);
  const periodEnd = fmt(analyseNu());

  // Phase 1: Fetch data + client context + forecast targets in parallel
  const [
    accountResult, campaignResult, weeklyResult, adgroupResult,
    monthlyOutputResult, clientCtx, targetResult, deviceResult,
    impressionShareResult, searchTermResult, campaignMetaResult,
  ] = await Promise.all([
    supabase.from("ads_account_monthly").select("*").eq("client_id", clientId).gte("month", periodStart).order("month"),
    haalGoogleCampagneMaanden(supabase, clientId, periodStart),
    supabase.from("ads_account_weekly").select("*").eq("client_id", clientId).gte("week_start", monthsAgo(1)).order("week_start"),
    supabase.from("ads_adgroup_monthly").select("*").eq("client_id", clientId).gte("month", periodStart).order("month"),
    // Beide secties, nieuwste eerst: structured_monthly_v2 draagt de hypotheses en de diagnose als
    // VELDEN, "full" is het narratieve document. buildMonthlyHandoff kiest de gestructureerde als
    // die er is en valt anders zichtbaar terug -- zie lib/analysis/monthly-handoff.ts.
    supabase.from("sop_analysis_output").select("output, analysis_date, section").eq("client_id", clientId).eq("sop_type", "monthly").in("section", ["structured_monthly_v2", "full"]).order("analysis_date", { ascending: false }).limit(6),
    fetchClientContext(supabase, clientId),
    computeAnalysisTargets(supabase, clientId),
    // Stap 4 heet "Device & Engagement" en het output-format eist waarden voor en na
    // ("[metric] steeg van [waarde] naar [waarde]"), maar de userMessage bevatte alleen de
    // conclusies van stap 1 t/m 3 -- geen enkele device-rij. Onder NUMBER_DISCIPLINE kon het model
    // daar dus alleen mee weigeren of getallen verzinnen. De monthly-route haalt deze tabel al op
    // (monthly/route.ts, ads_device_performance_monthly); de bi-weekly bevroeg hem niet.
    supabase.from("ads_device_performance_monthly").select("*").eq("client_id", clientId).gte("month", periodStart).order("month"),
    // Impressieaandeel met het verlies op budget en op rang apart (punt 9 van de doorlichting): zonder
    // dit bleef "Brand opschalen" staan bij een budgetverlies van vrijwel nul. Zelfde tabel als de
    // weekly en de maand; Meta en LinkedIn hebben geen veiling-impressieaandeel, Microsoft leest
    // zijn eigen microsoft_campaign_impression_share.
    supabase.from("ads_campaign_impression_share")
      .select("campaign_id, campaign_name, campaign_type, month, conversions, cost, search_impression_share, search_budget_lost_is, search_rank_lost_is, daily_budget, budget_utilization")
      .eq("client_id", clientId).gte("month", periodStart).order("month"),
    // Zoektermen met conversies, nieuwste maand eerst en daarbinnen op kosten: de eerste rijen zijn de
    // grote posten van de laatste afgesloten maand. De lopende maand blijft buiten de query: anders
    // kon die de limiet opeten vóór de maand die telt. zoektermenLaatstePeriode houdt alleen de
    // afgesloten maand over, of zegt dat de data verouderd is. Niet
    // ads_search_terms_wasteful: die draagt alleen termen zonder conversie en kan dus niet zeggen
    // welke termen de conversies dragen.
    supabase.from("ads_search_terms_monthly")
      .select("month, search_term, campaign_name, ad_group_name, match_type, impressions, clicks, cost, conversions, conversions_value")
      .eq("client_id", clientId).gte("month", periodStart).lte("month", `${afgeslotenMaandVan(periodEnd)}-01`)
      .order("month", { ascending: false }).order("cost", { ascending: false }).limit(1000),
    // Het campagnetype voor de Search- en Shopping-benchmarks: bij echte klanten staat het alleen
    // hier, niet op ads_campaign_monthly (zie campagneTypeRijen).
    haalGoogleCampagneTypen(supabase, clientId),
  ]);

  const { goalsSection, accountType } = clientCtx;

  const accountData = accountResult.data ?? [];
  const impressieRijen = (impressionShareResult.data ?? []) as Array<Record<string, unknown>>;
  const zoektermen = zoektermenLaatstePeriode((searchTermResult.data ?? []) as Array<Record<string, unknown>>, periodEnd);
  const adgroupRijen = (adgroupResult.data ?? []) as Array<Record<string, unknown>>;
  const deviceRijen = (deviceResult.data ?? []) as Array<Record<string, unknown>>;
  if (accountData.length === 0) {
    const freshness = await checkDataFreshness(supabase, clientId);
    await markProgressFailed(supabase, {
      jobId,
      errorMessage: rustigeZin(freshness),
    });
    return Response.json({
      error: freshness.message,
      freshnessStatus: freshness.freshnessStatus,
      lastSyncAt: freshness.lastSyncAt,
      action: "Sync de data via POST /api/sync",
    }, { status: 404 });
  }

  // Datastand-poort: rijen in het venster zijn niet genoeg, de laatste afgesloten maand moet
  // erin staan -- anders vergelijkt de bi-weekly een oude maand met zichzelf (zie
  // lib/sync/datastand.ts voor de stilstand van 2026 die dit blootlegde).
  const datastand = await datastandVoorKlant(supabase, clientId);
  const datastandFout = datastandBlokkade(datastand);
  if (datastandFout) {
    await markProgressFailed(supabase, { jobId, errorMessage: datastandFout });
    return Response.json({ error: datastandFout, datastand, action: "Sync de data via POST /api/sync, of herstel de Google Ads-koppeling van het bureau." }, { status: 409 });
  }

  // Phase 2: Build enrichment context via matrix (parallel)
  await updateProgressPhase(supabase, {
    jobId,
    phaseKey: "enrich_context",
    message: "Context, benchmarks en change history verrijken...",
  });
  const enrichment = await buildEnrichmentContext({
    supabase,
    clientId,
    accountType,
    sopType: "biweekly",
    analysisDate: periodEnd,
    channel: "google_ads",
  });
  // De volledigheid (lib/sync/volledigheid.ts): een automatische run wacht op een gat dat de sync dicht.
  const volPoort = poortVoorAnalyse(enrichment.volledigheid, triggeredBy);
  if (volPoort.weiger) {
    await markProgressUitgesteld(supabase, { jobId, reden: volPoort.weiger });
    return Response.json({ error: volPoort.weiger, uitgesteld: true }, { status: 409 });
  }

  // De overdracht uit de maandanalyse. Ging voorheen als het volledige narratieve document
  // ongetruncateerd de system prompt van alle VIER de stappen in; nu de gestructureerde vorm, met
  // de hypotheses en hun succescriteria als losse punten om tegen te toetsen.
  const monthlySecties = (monthlyOutputResult.data ?? []) as Array<{ output?: string; analysis_date?: string; section?: string }>;
  const monthlyStructured = monthlySecties.find((r) => r.section === "structured_monthly_v2");
  const monthlyNarratief = monthlySecties.find((r) => r.section === "full");
  const monthlyHandoff = buildMonthlyHandoff({
    structured: monthlyStructured?.output ?? null,
    narratief: monthlyNarratief?.output ?? null,
    analysisDate: (monthlyStructured ?? monthlyNarratief)?.analysis_date ?? null,
    cadans: "biweekly",
  });
  const previousMonthlyOutput = monthlyHandoff.tekst;

  // Format monthly targets from forecast engine (same as monthly route)
  const now = analyseNu();
  const currentMonth = now.getMonth() + 1;
  const targetText = monthText(currentMonth, targetResult);

  // Compute data reliability
  const { data: lagSettings } = await supabase.from("client_settings").select("conversion_lag_days").eq("client_id", clientId).maybeSingle();
  const biweeklyReliability = computeDataReliability({
    accountMonthly: accountData as Array<{ month: string; impressions: number; clicks: number; cost: number; conversions: number; conversions_value: number }>,
    campaignMonthly: (campaignResult.data ?? []) as Array<{ campaign_name: string; month: string; cost: number; conversions: number; conversions_value: number }>,
    conversionLagDays: (lagSettings?.conversion_lag_days as number) ?? 3,
    lastCompleteMonth: currentMonth === 1 ? 12 : currentMonth - 1,
    hasKpiTargets: !!goalsSection,
  });
  const reliabilityText = `\n\n${biweeklyReliability.promptContext}`;

  const { data: bwTargetRows } = await supabase.from("client_targets").select("channel, metric, target_value, valid_from, valid_to").eq("client_id", clientId).eq("channel", "google_ads");
  // client_targets in plaats van kpi_targets (fase 2, docs/MASTERPLAN.md): zelfde bron als
  // monthly/route.ts sinds migratie 082, zodat er geen tweede lezing van hetzelfde getal bestaat.
  const bwResolvedTargets = resolveTargets(
    (bwTargetRows ?? []).map((row): TargetRow => ({
      channel: String(row.channel),
      metric: String(row.metric),
      targetValue: Number(row.target_value),
      validFrom: String(row.valid_from),
      validTo: row.valid_to == null ? null : String(row.valid_to),
    })),
    "google_ads",
    periodEnd
  );
  // De actiekandidaat per Search-campagne met hetzelfde doel als de vergelijkingen hieronder.
  const impressieaandeel = beoordeelImpressieaandeel({
    rijen: impressieRijen,
    periodEnd,
    cpaDoel: bwResolvedTargets.cpa ?? null,
    roasDoel: bwResolvedTargets.roas ?? null,
    campagneRijen: (campaignResult.data ?? []) as Array<Record<string, unknown>>,
  });
  // Het feitenblok met de sectorlabels; de queries en de campagnetypes zitten in
  // lib/analysis/biweekly-google-vergelijking.ts, zodat een test ze op nep-rijen kan draaien.
  const { tekst: bwComparisonText, aantalSectorlabels } = await bouwBiweeklyVergelijking({
    supabase, clientId, accountType, accountData,
    campagneMaanden: campaignResult.data as Record<string, unknown>[] | null,
    campagneMetadata: campaignMetaResult.data as Record<string, unknown>[] | null,
    monthlyTargets: targetResult?.monthlyExpected ?? null,
    doelen: { roas: bwResolvedTargets.roas ?? null, cpa: bwResolvedTargets.cpa ?? null },
    now,
  });

  // De maandpacing: waar komt de LOPENDE maand uit? Voorberekend, want de preambule liet dit tot nu
  // toe door het model doen met een rechte lijn die hij twee regels later zelf moest nuanceren.
  // De MTD-stand komt uit de rij van de lopende maand in ads_account_monthly.
  const huidigeMaandSleutel = today().slice(0, 7);
  const huidigeMaandRij = (accountData as Array<Record<string, unknown>>)
    .find((r) => String(r.month ?? "").slice(0, 7) === huidigeMaandSleutel);
  const bwPacingText = huidigeMaandRij
    ? formatPacingFacts(computePacingFacts({
        mtd: {
          spend: Number(huidigeMaandRij.cost ?? 0),
          conversies: Number(huidigeMaandRij.conversions ?? 0),
          conversiewaarde: Number(huidigeMaandRij.conversions_value ?? 0),
        },
        today: today(),
        targets: targetResult?.monthlyExpected?.[Number(huidigeMaandSleutel.slice(5, 7)) - 1]
          ? {
              conversies: Number(targetResult.monthlyExpected[Number(huidigeMaandSleutel.slice(5, 7)) - 1]?.conversions ?? 0),
              conversiewaarde: Number(targetResult.monthlyExpected[Number(huidigeMaandSleutel.slice(5, 7)) - 1]?.revenue ?? 0),
            }
          : null,
      }))
    : "";

  const dimAvailText = enrichment.dimensionAvailability ? `\n\n${enrichment.dimensionAvailability}` : "";

  // Alle context die de ongesplitste versie eenmalig meegaf, gaat nu naar ELKE stap-call (masterplan
  // 17.11x) -- zie de toelichting bij weekly/route.ts voor dezelfde redenering.
  //
  // NIVEAU PER STAP (masterplan 17.111), zelfde afweging als weekly: stap 1 t/m 3 zijn
  // signaleringswerk en draaien op "midden" (hetzelfde niveau als monthly's analysestappen).
  // Stap 4 draait op "zwaar", want daar zit de Eindconclusie met maandprognose, directe acties,
  // sprintplanning-update en twee hypotheses -- formuleerwerk waar nuance telt. Welk model op welk
  // niveau draait: lib/analysis/model-registratie.ts.
  // E1-wiring voor weekly/bi-weekly: het klantgeheugen zat alleen in de monthly, terwijl juist de
  // vaakst draaiende cadans er baat bij heeft -- een weekly die niet weet wat er eerder over deze
  // klant is vastgelegd, begint 52 keer per jaar blanco. De hypotheses daarin zijn begrensd tot dit
  // kanaal (plus de kanaaloverstijgende) via de sopType hieronder: kanaalneutraal liet een
  // Microsoft-zoekwoord als actie in de Google-weekly belanden (zie lib/memory/client-memory.ts).
  //
  // Sinds migratie 104 draagt dit blok ook de TAAKSTATUS: twintig taken, begrensd tot dit kanaal.
  // De bi-weekly beoordeelt in stap 2 of uitgevoerde hypotheses al effect tonen -- zonder te weten
  // welke taken werkelijk zijn afgerond is dat een vraag zonder antwoord.
  const geheugenMetTaken = alsContextBlok(await buildGeheugenMetTaken({
    supabase, clientId, voorDatum: periodEnd, sopType: "biweekly", cadans: "biweekly",
  }));
  const sharedContext = `${geheugenMetTaken}${enrichment.strategicContext}${targetText}${dimAvailText}${reliabilityText}

${bwComparisonText}${bwPacingText}${enrichment.hypothesisTracking}${sectorTabelMetLabelverwijzing(enrichment.sectorBenchmarks, bwComparisonText)}${enrichment.changeHistory}${enrichment.geoContext}`;
  // Eén norm per analyse: staat de sectorbenchmark in sharedContext (tabel of labels), dan geen vaste
  // bereiken in de system prompt; anders de bereiken als gelabelde vuistregel. Zie bepaalNormBron.
  const normBron = bepaalNormBron({ sectorTabel: enrichment.sectorBenchmarks, sectorLabels: aantalSectorlabels });

  // De hypothese-tracking-instructie hoort specifiek bij stap 2 (zo stond het ook in de
  // ongesplitste versie: "beoordeel dan in stap 2 of het verwachte effect al zichtbaar is").
  const hypothesisInstructionForStep2 = enrichment.hypothesisTracking
    ? "\n\nAls er uitgevoerde hypotheses zijn die nog niet gemeten zijn, beoordeel dan of het verwachte effect al zichtbaar is. Formuleer: 'Hypothese [X] toont [wel/geen/te vroeg] meetbaar effect: [KPI] [steeg/daalde] met X% sinds implementatie op [datum].'"
    : "";

  await updateProgressPhase(supabase, { jobId, phaseKey: "run_step_1", message: "Stap 1: Account Performance..." });
  const step1 = await runStep({
    supabase, apiKey, clientId, sopType: "biweekly", periodStart, periodEnd,
    stepNumber: 1, stepName: "Account Performance",
    niveau: "midden", runKey: jobId,
    systemPrompt: buildBiWeeklyStep1Prompt(goalsSection, accountType, previousMonthlyOutput, "google_ads", { normBron }),
    userMessage: `Voer stap 1 (Account Performance) uit voor client "${clientId}".
Periode: ${periodStart} t/m ${periodEnd}.${sharedContext}

## Account Performance (maandelijks, laatste 3 maanden)
\`\`\`
${toPromptTable(accountData)}
\`\`\`

## Account Performance (wekelijks, laatste 30 dagen)
\`\`\`
${toPromptTable(weeklyResult.data ?? [])}
\`\`\``,
  });

  await updateProgressPhase(supabase, { jobId, phaseKey: "run_step_2", message: "Stap 2: Campagne Performance..." });
  const step2 = await runStep({
    supabase, apiKey, clientId, sopType: "biweekly", periodStart, periodEnd,
    stepNumber: 2, stepName: "Campagne Performance",
    niveau: "midden", runKey: jobId,
    systemPrompt: buildBiWeeklyStep2Prompt(goalsSection, accountType, previousMonthlyOutput, "google_ads", { normBron }),
    userMessage: `Voer stap 2 (Campagne Performance) uit voor client "${clientId}".
Periode: ${periodStart} t/m ${periodEnd}.${sharedContext}

## Conclusie stap 1 (Account Performance)
${step1.output}

## Campaign Performance (maandelijks, laatste 3 maanden)
\`\`\`
${toPromptTable(campaignResult.data ?? [])}
\`\`\`

${impressieaandeelBlok(impressieaandeel, toPromptTable)}${hypothesisInstructionForStep2}`,
  });

  // Stap 3 zonder ad groups en zonder zoektermen: geen model, een vaste tekst zonder top-3. De
  // vastgelegde run van 6 december gaf hier drie bevindingen over ad groups bij een lege tabel.
  await updateProgressPhase(supabase, { jobId, phaseKey: "run_step_3", message: "Stap 3: Ad Group & Zoektermen..." });
  const step3 = !stap3HeeftData({ adgroups: adgroupRijen, zoektermen })
    ? await vasteStap(supabase, {
        clientId, sopType: "biweekly", periodStart, periodEnd, stepNumber: 3, stepName: "Ad Group Performance",
        output: geenDataUitvoer("stap 3 (Ad Group & Zoektermen)", "ad group- en zoektermrijen"),
      })
    : await runStep({
    supabase, apiKey, clientId, sopType: "biweekly", periodStart, periodEnd,
    stepNumber: 3, stepName: "Ad Group Performance",
    niveau: "midden", runKey: jobId,
    systemPrompt: buildBiWeeklyStep3Prompt(goalsSection, accountType, previousMonthlyOutput, "google_ads", { normBron }),
    userMessage: `Voer stap 3 (Ad Group & Zoektermen) uit voor client "${clientId}".
Periode: ${periodStart} t/m ${periodEnd}.${sharedContext}

## Conclusie stap 1 (Account Performance)
${step1.output}

## Conclusie stap 2 (Campagne Performance)
${step2.output}

${stap3DataBlokken({ adgroups: adgroupRijen, zoektermen, tabel: toPromptTable })}`,
  });

  // Stap 4 zonder device-rijen: het stap-4-deel is de vaste tekst, het model schrijft alleen de
  // Eindconclusie. Die kan niet vervallen: de maandprognose, de directe acties en de twee hypotheses
  // steunen op stap 1 t/m 3, niet op de device-data.
  const stap4ZonderData = deviceRijen.length === 0;
  await updateProgressPhase(supabase, { jobId, phaseKey: "run_step_4", message: stap4ZonderData ? "Stap 4: geen device-data, eindconclusie..." : "Stap 4: Device & Engagement, eindconclusie..." });
  const step4Model = await runStep({
    supabase, apiKey, clientId, sopType: "biweekly", periodStart, periodEnd,
    stepNumber: 4, stepName: "Device Engagement",
    niveau: "zwaar", runKey: jobId,
    systemPrompt: buildBiWeeklyStep4Prompt(goalsSection, accountType, previousMonthlyOutput, "google_ads", { stap4ZonderData, normBron }),
    userMessage: `${stap4ZonderData ? "Stap 4 (Device & Engagement) heeft geen data en is al vastgelegd. Schrijf alleen de afsluitende Eindconclusie" : "Voer stap 4 (Device & Engagement) en de afsluitende Eindconclusie uit"} voor client "${clientId}".
Periode: ${periodStart} t/m ${periodEnd}.${sharedContext}

## Conclusie stap 1 (Account Performance)
${step1.output}

## Conclusie stap 2 (Campagne Performance)
${step2.output}

## Conclusie stap 3 (Ad Group & Zoektermen)
${step3.output}

${stap4ZonderData
  ? "## Device Performance\nGeen device-rijen voor deze periode. Noem geen device-cijfers."
  : `## Device Performance (maandelijks, laatste 3 maanden)
\`\`\`
${toPromptTable(deviceRijen)}
\`\`\``}

Toets de bevindingen aan de maandanalyse: welke verwachtingen houden stand, welke niet.`,
  });
  // De vaste tekst staat boven de Eindconclusie in dezelfde sectie; runStep heeft alleen de
  // modeluitvoer opgeslagen, dus de sectie wordt met de samengestelde tekst overschreven.
  const step4: StepResult = stap4ZonderData
    ? { ...step4Model, output: `${geenDataUitvoer("stap 4 (Device & Engagement)", "device-rijen")}\n\n${step4Model.output}` }
    : step4Model;
  if (stap4ZonderData) {
    const { error } = await saveAnalysisOutputSection({
      supabase,
      row: {
        client_id: clientId, sop_type: "biweekly", analysis_date: today(), period_start: periodStart, period_end: periodEnd,
        section: step4.stepName, output: step4.output, model_used: step4.model, tokens_used: step4.tokensUsed,
        step_number: step4.stepNumber, step_name: step4.stepName,
      },
    });
    step4.saved = step4Model.saved && !error;
  }

  const result: AnalysisResult = {
    clientId, sopType: "biweekly", analysisDate: today(), periodStart, periodEnd,
    model: step4.model,
    tokensUsed: step1.tokensUsed + step2.tokensUsed + step3.tokensUsed + step4.tokensUsed,
    output: sanitizeOutput(`## Stap 1: Account Performance

${step1.output}

---

## Stap 2: Campagne Performance

${step2.output}

---

## Stap 3: Ad Group & Zoektermen

${step3.output}

---

## Stap 4: Device & Engagement

${step4.output}`),
    saved: step1.saved && step2.saved && step3.saved && step4.saved,
    latencyMs: step1.latencyMs + step2.latencyMs + step3.latencyMs + step4.latencyMs,
    retries: step1.retries + step2.retries + step3.retries + step4.retries,
  };
  // De tekstpoort: nooit "data ontbreekt" voor wat er staat (lib/sync/volledigheid.ts, poortOntbreekt).
  result.output = bewaakUitvoer(result.output, enrichment.volledigheid, "biweekly").tekst;

  const extraction = await extractStructuredData({
    supabase,
    apiKey,
    runKey: jobId,
    clientId,
    sopType: "biweekly",
    analysisDate: result.analysisDate,
    periodStart,
    periodEnd,
    analysisOutput: result.output,
    findingsSystemPrompt: BIWEEKLY_FINDINGS_SYSTEM,
    recsSystemPrompt: BIWEEKLY_RECS_SYSTEM,
    stepOffset: 4, // biweekly heeft 4 analyse-stappen, findings = step 5, recs = step 6
    analysisId: null,
    reliability: biweeklyReliability,
    // Wat het model aan cijfers KREEG, voor de brondata-toets. Geen modeluitvoer: niet de
    // eerdere stappen, niet het geheugen of de maandoverdracht.
    bronFeiten: [goalsSection, targetText, dimAvailText, reliabilityText, enrichment.strategicContext, enrichment.sectorBenchmarks, enrichment.changeHistory, enrichment.geoContext, bwComparisonText, bwPacingText, accountData, weeklyResult.data, campaignResult.data, adgroupResult.data, deviceResult.data, impressieaandeel.rijen, impressieaandeel.acties, zoektermen.rijen],
    topFindings: extractTopFindings(result.output).join("\n") || undefined,
    onPhase: async (phaseKey, message) => {
      await updateProgressPhase(supabase, { jobId, phaseKey, message });
    },
  });

  // Een run telt pas als gedraaid als zijn bevindingen er staan; het afrondingsteken (section
  // "full") komt daarna. Zie lib/analysis/run-afronding.ts.
  const afgebroken = await rondExtractieAf(supabase, { jobId, result, extraction, gereedTekst: "Bi-weekly SOP-analyse gereed." });
  if (afgebroken) return afgebroken;

  // Faalt zacht, blokkeert nooit deze respons -- zie lib/analysis/auto-cross-channel-trigger.ts.
  // Via after(): draait NA het versturen van de respons, telt dus niet meer mee in de tijd die de
  // client op dit fetch-antwoord wacht -- zelfde reden als de after()-wijziging in
  // app/api/analysis/monthly/route.ts.
  // Niet in een terugtest (lib/terugtest/): de synthese is een extra modelaanroep (kosten), en na de
  // respons is de klok van de terugtest niet gegarandeerd.
  if (!actieveTerugtest()) {
    vervolgNaRespons(async () => {
      await triggerLiteCrossChannelSynthesisIfReady(supabase, clientId, "biweekly", periodStart, periodEnd);
    });
  }

  return Response.json({
    jobId,
    ...result,
    structured: {
      findings: extraction.findings.length,
      recommendations: extraction.recommendations.length,
      tasks: extraction.tasks.length,
      saved: extraction.saved,
      findingsParseOk: extraction.findingsParseOk,
      recsParseOk: extraction.recsParseOk,
      waarschuwingen: extraction.waarschuwingen,
    },
  });
}

// Sommeert dagrijen per maand (YYYY-MM) op de opgegeven numerieke velden. Geen afgeleide ratio's
// (CTR/CPA/ROAS/CPL) -- de LLM rekent die uit de sommen zelf uit, zelfde vertrouwen als weekly al
// geeft bij ruwe dagdata.
function aggregateDailyToMonthly(rows: Array<Record<string, unknown>>, sumFields: string[]): Array<Record<string, unknown>> {
  const buckets = new Map<string, Record<string, number>>();
  for (const row of rows) {
    const month = String(row.date ?? "").slice(0, 7);
    if (!month) continue;
    const bucket = buckets.get(month) ?? Object.fromEntries(sumFields.map((f) => [f, 0]));
    for (const field of sumFields) bucket[field] = (bucket[field] ?? 0) + Number(row[field] ?? 0);
    buckets.set(month, bucket);
  }
  return Array.from(buckets.entries())
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([month, sums]) => ({ month, ...sums }));
}

function withMetaNames(rows: Array<Record<string, unknown>>, names: Map<string, string>): Array<Record<string, unknown>> {
  return rows.map((row) => ({ ...row, entity_name: names.get(String(row.entity_id ?? "")) ?? row.entity_id }));
}

// De maandpacing voor de kanalen met DAGRIJEN (Meta en LinkedIn). Zij kunnen de stand tot nu toe
// exact optellen, waar de Google-tak het uit de maandrij van de lopende maand haalt. Zelfde
// voorberekende blok, andere bron -- de prompt kent maar één vorm.
function pacingUitDagrijen(
  dagrijen: Array<Record<string, unknown>>,
  velden: Record<string, string>,
  targets: Record<string, number> | null
): string {
  const maandSleutel = today().slice(0, 7);
  const dezeMaand = dagrijen.filter((r) => String(r.date ?? "").slice(0, 7) === maandSleutel);
  if (dezeMaand.length === 0) return "";
  const mtd: Record<string, number> = {};
  for (const [label, kolom] of Object.entries(velden)) {
    mtd[label] = dezeMaand.reduce((som, r) => som + Number(r[kolom] ?? 0), 0);
  }
  return formatPacingFacts(computePacingFacts({ mtd, today: today(), targets }));
}

const META_SUM_FIELDS = ["impressions", "spend", "link_clicks", "conversions", "conversion_value"];

async function runMetaBiWeeklyAnalysis(supabase: SupabaseClient, apiKey: string, clientId: string, jobId: string, triggeredBy: string): Promise<Response> {
  await createProgressJob(supabase, {
    jobId,
    clientId,
    triggeredBy,
    jobType: "biweekly_sop",
    initialMessage: "Bi-weekly Meta-analyse wordt voorbereid...",
    metadata: { sop_type: "meta_biweekly" },
  });
  await updateProgressPhase(supabase, { jobId, phaseKey: "fetch_data", message: "Meta-data ophalen..." });

  const periodStart = monthsAgo(3);
  const period30Start = monthsAgo(1);
  const periodEnd = fmt(new Date());

  const [
    accountRows, campaignRows, adsetRows,
    campaignNames, adsetNames,
    monthlyOutputResult, clientCtx, targetResult, lagSettingsResult,
  ] = await Promise.all([
    fetchMetaDaily(supabase, clientId, "meta_account_daily", periodStart, periodEnd),
    fetchMetaDaily(supabase, clientId, "meta_campaign_daily", periodStart, periodEnd),
    fetchMetaDaily(supabase, clientId, "meta_adset_daily", periodStart, periodEnd),
    fetchNameMap(supabase, clientId, "meta_campaigns", "campaign_id", "name"),
    fetchNameMap(supabase, clientId, "meta_adsets", "adset_id", "name"),
    // Beide secties, nieuwste eerst: structured_monthly_v2 draagt de hypotheses en de diagnose als
    // VELDEN, "full" is het narratieve document. buildMonthlyHandoff kiest de gestructureerde als
    // die er is en valt anders zichtbaar terug -- zie lib/analysis/monthly-handoff.ts.
    supabase.from("sop_analysis_output").select("output, analysis_date, section").eq("client_id", clientId).eq("sop_type", "meta_monthly").in("section", ["structured_monthly_v2", "full"]).order("analysis_date", { ascending: false }).limit(6),
    fetchClientContext(supabase, clientId),
    computeAnalysisTargets(supabase, clientId, "meta"),
    supabase.from("client_settings").select("conversion_lag_days").eq("client_id", clientId).maybeSingle(),
  ]);

  const { goalsSection, accountType } = clientCtx;

  if (accountRows.length === 0) {
    return kanaalDataOntbreekt(supabase, clientId, jobId, "meta");
  }

  // De overdracht uit de maandanalyse. Ging voorheen als het volledige narratieve document
  // ongetruncateerd de system prompt van alle VIER de stappen in; nu de gestructureerde vorm, met
  // de hypotheses en hun succescriteria als losse punten om tegen te toetsen.
  const monthlySecties = (monthlyOutputResult.data ?? []) as Array<{ output?: string; analysis_date?: string; section?: string }>;
  const monthlyStructured = monthlySecties.find((r) => r.section === "structured_monthly_v2");
  const monthlyNarratief = monthlySecties.find((r) => r.section === "full");
  const monthlyHandoff = buildMonthlyHandoff({
    structured: monthlyStructured?.output ?? null,
    narratief: monthlyNarratief?.output ?? null,
    analysisDate: (monthlyStructured ?? monthlyNarratief)?.analysis_date ?? null,
    cadans: "biweekly",
  });
  const previousMonthlyOutput = monthlyHandoff.tekst;

  const now = new Date();
  const currentMonth = now.getMonth() + 1;
  const targetText = monthText(currentMonth, targetResult);

  // F5 fase1.1: reliability-gating parity met Google.
  const metaReliability = computeMetaReliability({
    accountDaily: accountRows,
    campaignDaily: campaignRows,
    conversionLagDays: (lagSettingsResult.data?.conversion_lag_days as number) ?? 3,
    lastCompleteMonth: currentMonth === 1 ? 12 : currentMonth - 1,
    hasKpiTargets: !!goalsSection,
  });
  const reliabilityText = `\n\n${metaReliability.promptContext}`;

  const accountMonthly = aggregateDailyToMonthly(accountRows, META_SUM_FIELDS);
  const accountLast30 = accountRows.filter((r) => String(r.date) >= period30Start);
  const campaignMonthly = withMetaNames(aggregateMonthlyPerEntity(campaignRows, META_SUM_FIELDS), campaignNames);
  const adsetMonthly = withMetaNames(aggregateMonthlyPerEntity(adsetRows, META_SUM_FIELDS), adsetNames);
  const adsetRecent = withMetaNames(adsetRows.filter((r) => String(r.date) >= monthsAgo(1)).slice(-500), adsetNames);

  const metaPacingText = pacingUitDagrijen(
    accountRows,
    { spend: "spend", conversies: "conversions", conversiewaarde: "conversion_value" },
    targetResult?.monthlyExpected?.[Number(today().slice(5, 7)) - 1]
      ? {
          conversies: Number(targetResult.monthlyExpected[Number(today().slice(5, 7)) - 1]?.conversions ?? 0),
          conversiewaarde: Number(targetResult.monthlyExpected[Number(today().slice(5, 7)) - 1]?.revenue ?? 0),
        }
      : null
  );
  // Zelfde verrijkingslaag als het Google-pad, nu kanaalbewust (zie ALLEEN_GOOGLE in
  // lib/analysis/enrichment.ts). Voor de bi-weekly is hypothesisTracking de laag die er het meest
  // toe doet: die is echt kanaalneutraal (sop_hypothesis_tracking draagt geen kanaalkolom) en het
  // is precies wat deze cadans hoort te doen -- toetsen of doorgevoerde hypotheses effect tonen.
  //
  // De hypothese-instructie bij stap 2 hing tot nu toe alleen in de Google-tak; hij hoort bij de
  // laag, niet bij het kanaal.
  const enrichment = await buildEnrichmentContext({
    supabase, clientId, accountType, sopType: "biweekly", analysisDate: periodEnd, channel: "meta_ads",
  });
  const dimAvailText = enrichment.dimensionAvailability ? `\n\n${enrichment.dimensionAvailability}` : "";
  const hypothesisInstructionForStep2 = enrichment.hypothesisTracking
    ? "\n\nAls er uitgevoerde hypotheses zijn die nog niet gemeten zijn, beoordeel dan of het verwachte effect al zichtbaar is. Formuleer: 'Hypothese [X] toont [wel/geen/te vroeg] meetbaar effect: [KPI] [steeg/daalde] met X% sinds implementatie op [datum].'"
    : "";
  // E1-wiring voor weekly/bi-weekly: het klantgeheugen zat alleen in de monthly, terwijl juist de
  // vaakst draaiende cadans er baat bij heeft -- een weekly die niet weet wat er eerder over deze
  // klant is vastgelegd, begint 52 keer per jaar blanco. De hypotheses daarin zijn begrensd tot dit
  // kanaal (plus de kanaaloverstijgende) via de sopType hieronder: kanaalneutraal liet een
  // Microsoft-zoekwoord als actie in de Google-weekly belanden (zie lib/memory/client-memory.ts).
  //
  // Sinds migratie 104 draagt dit blok ook de TAAKSTATUS: twintig taken, begrensd tot dit kanaal.
  // De bi-weekly beoordeelt in stap 2 of uitgevoerde hypotheses al effect tonen -- zonder te weten
  // welke taken werkelijk zijn afgerond is dat een vraag zonder antwoord.
  const geheugenMetTaken = alsContextBlok(await buildGeheugenMetTaken({
    supabase, clientId, voorDatum: periodEnd, sopType: "meta_biweekly", cadans: "biweekly",
  }));
  const sharedContext = `${geheugenMetTaken}${enrichment.strategicContext}${targetText}${dimAvailText}${reliabilityText}${metaPacingText}${enrichment.hypothesisTracking}${enrichment.sectorBenchmarks}${enrichment.changeHistory}${enrichment.geoContext}`;

  await updateProgressPhase(supabase, { jobId, phaseKey: "run_step_1", message: "Stap 1: Account Performance (Meta)..." });
  const step1 = await runStep({
    supabase, apiKey, clientId, sopType: "meta_biweekly", periodStart, periodEnd,
    stepNumber: 1, stepName: "Account Performance",
    niveau: "midden", runKey: jobId,
    systemPrompt: buildBiWeeklyStep1Prompt(goalsSection, accountType, previousMonthlyOutput, "meta_ads"),
    userMessage: `Voer stap 1 (Account Performance) uit voor client "${clientId}" (Meta Ads).
Periode: ${periodStart} t/m ${periodEnd}.${sharedContext}

## Account Performance (maandelijks, laatste 3 maanden)
\`\`\`
${toPromptTable(accountMonthly)}
\`\`\`

## Account Performance (dagelijks, laatste 30 dagen)
\`\`\`
${toPromptTable(accountLast30)}
\`\`\``,
  });

  await updateProgressPhase(supabase, { jobId, phaseKey: "run_step_2", message: "Stap 2: Campagne Performance (Meta)..." });
  const step2 = await runStep({
    supabase, apiKey, clientId, sopType: "meta_biweekly", periodStart, periodEnd,
    stepNumber: 2, stepName: "Campagne Performance",
    niveau: "midden", runKey: jobId,
    systemPrompt: buildBiWeeklyStep2Prompt(goalsSection, accountType, previousMonthlyOutput, "meta_ads"),
    userMessage: `Voer stap 2 (Campagne Performance) uit voor client "${clientId}" (Meta Ads).
Periode: ${periodStart} t/m ${periodEnd}.${sharedContext}

## Conclusie stap 1 (Account Performance)
${step1.output}

## Campaign Performance (maandelijks, laatste 3 maanden)
\`\`\`
${toPromptTable(campaignMonthly)}
\`\`\`${hypothesisInstructionForStep2}`,
  });

  await updateProgressPhase(supabase, { jobId, phaseKey: "run_step_3", message: "Stap 3: Ad Set & Doelgroep Performance (Meta)..." });
  const step3 = await runStep({
    supabase, apiKey, clientId, sopType: "meta_biweekly", periodStart, periodEnd,
    stepNumber: 3, stepName: "Ad Set en Doelgroep Performance",
    niveau: "midden", runKey: jobId,
    systemPrompt: buildBiWeeklyStep3Prompt(goalsSection, accountType, previousMonthlyOutput, "meta_ads"),
    userMessage: `Voer stap 3 (Ad Set & Doelgroep Performance) uit voor client "${clientId}" (Meta Ads).
Periode: ${periodStart} t/m ${periodEnd}.${sharedContext}

## Conclusie stap 1 (Account Performance)
${step1.output}

## Conclusie stap 2 (Campagne Performance)
${step2.output}

## Ad Set Performance (maandelijks, laatste 3 maanden)
\`\`\`
${toPromptTable(adsetMonthly)}
\`\`\``,
  });

  await updateProgressPhase(supabase, { jobId, phaseKey: "run_step_4", message: "Stap 4: Frequency & Verzadiging (Meta), eindconclusie..." });
  const step4 = await runStep({
    supabase, apiKey, clientId, sopType: "meta_biweekly", periodStart, periodEnd,
    stepNumber: 4, stepName: "Frequency en Verzadiging",
    niveau: "zwaar", runKey: jobId,
    systemPrompt: buildBiWeeklyStep4Prompt(goalsSection, accountType, previousMonthlyOutput, "meta_ads"),
    userMessage: `Voer stap 4 (Frequency & Verzadiging) en de afsluitende Eindconclusie uit voor client "${clientId}" (Meta Ads).
Periode: ${periodStart} t/m ${periodEnd}.${sharedContext}

## Conclusie stap 1 (Account Performance)
${step1.output}

## Conclusie stap 2 (Campagne Performance)
${step2.output}

## Conclusie stap 3 (Ad Set en Doelgroep Performance)
${step3.output}

## Ad Set Frequency (dagelijks, laatste maand -- voor de verzadigingscheck)
\`\`\`
${toPromptTable(adsetRecent)}
\`\`\`

Koppel bevindingen terug aan de maandanalyse.`,
  });

  const result: AnalysisResult = {
    clientId, sopType: "meta_biweekly", analysisDate: today(), periodStart, periodEnd,
    model: step4.model,
    tokensUsed: step1.tokensUsed + step2.tokensUsed + step3.tokensUsed + step4.tokensUsed,
    output: sanitizeOutput(`## Stap 1: Account Performance

${step1.output}

---

## Stap 2: Campagne Performance

${step2.output}

---

## Stap 3: Ad Set & Doelgroep Performance

${step3.output}

---

## Stap 4: Frequency & Verzadiging

${step4.output}`),
    saved: step1.saved && step2.saved && step3.saved && step4.saved,
    latencyMs: step1.latencyMs + step2.latencyMs + step3.latencyMs + step4.latencyMs,
    retries: step1.retries + step2.retries + step3.retries + step4.retries,
  };

  const extraction = await extractStructuredData({
    supabase, apiKey, runKey: jobId, clientId, sopType: "meta_biweekly",
    analysisDate: result.analysisDate, periodStart, periodEnd,
    analysisOutput: result.output,
    findingsSystemPrompt: BIWEEKLY_FINDINGS_SYSTEM,
    recsSystemPrompt: BIWEEKLY_RECS_SYSTEM,
    stepOffset: 4,
    analysisId: null,
    topFindings: extractTopFindings(result.output).join("\n") || undefined,
    reliability: metaReliability,
    // Wat het model aan cijfers KREEG, voor de brondata-toets. Geen modeluitvoer: niet de
    // eerdere stappen, niet het geheugen of de maandoverdracht.
    bronFeiten: [goalsSection, targetText, dimAvailText, reliabilityText, enrichment.strategicContext, enrichment.sectorBenchmarks, enrichment.changeHistory, enrichment.geoContext, metaPacingText, accountMonthly, accountLast30, campaignMonthly, adsetMonthly, adsetRecent],
    onPhase: async (phaseKey, message) => { await updateProgressPhase(supabase, { jobId, phaseKey, message }); },
  });

  // Een run telt pas als gedraaid als zijn bevindingen er staan; het afrondingsteken (section
  // "full") komt daarna. Zie lib/analysis/run-afronding.ts.
  const afgebroken = await rondExtractieAf(supabase, { jobId, result, extraction, gereedTekst: "Bi-weekly Meta SOP-analyse gereed." });
  if (afgebroken) return afgebroken;

  // Faalt zacht, blokkeert nooit deze respons -- zie lib/analysis/auto-cross-channel-trigger.ts.
  // Via after(): draait NA het versturen van de respons, telt dus niet meer mee in de tijd die de
  // client op dit fetch-antwoord wacht -- zelfde reden als de after()-wijziging in
  // app/api/analysis/monthly/route.ts.
  vervolgNaRespons(async () => {
    await triggerLiteCrossChannelSynthesisIfReady(supabase, clientId, "biweekly", periodStart, periodEnd);
  });

  return Response.json({
    jobId,
    ...result,
    structured: {
      findings: extraction.findings.length,
      recommendations: extraction.recommendations.length,
      tasks: extraction.tasks.length,
      saved: extraction.saved,
      findingsParseOk: extraction.findingsParseOk,
      recsParseOk: extraction.recsParseOk,
      waarschuwingen: extraction.waarschuwingen,
    },
  });
}

// Sommeert per entiteit (entity_id) EN per maand, i.p.v. alles plat te slaan tot een account-cijfer
// -- nodig voor campagne-/ad set-niveau waar elke entiteit zijn eigen maandreeks moet behouden.
function aggregateMonthlyPerEntity(rows: Array<Record<string, unknown>>, sumFields: string[]): Array<Record<string, unknown>> {
  const buckets = new Map<string, Record<string, unknown>>();
  for (const row of rows) {
    const month = String(row.date ?? "").slice(0, 7);
    const entityId = String(row.entity_id ?? row.entity_urn ?? "");
    if (!month || !entityId) continue;
    const key = `${entityId}::${month}`;
    const bucket = (buckets.get(key) as Record<string, number> & { entity_id: string; month: string }) ?? {
      entity_id: entityId, month, ...Object.fromEntries(sumFields.map((f) => [f, 0])),
    };
    for (const field of sumFields) (bucket as Record<string, number>)[field] = ((bucket as Record<string, number>)[field] ?? 0) + Number(row[field] ?? 0);
    buckets.set(key, bucket);
  }
  return Array.from(buckets.values()).sort((a, b) => String(a.month).localeCompare(String(b.month)));
}

async function fetchLinkedinNameMap(supabase: SupabaseClient, clientId: string, table: string, idColumn: string, nameColumn: string): Promise<Map<string, string>> {
  const { data } = await supabase.from(table).select(`${idColumn}, ${nameColumn}`).eq("client_id", clientId);
  const map = new Map<string, string>();
  for (const row of (data ?? []) as unknown as Array<Record<string, unknown>>) {
    const id = String(row[idColumn] ?? "");
    const name = String(row[nameColumn] ?? "");
    if (id && name) map.set(id, name);
  }
  return map;
}

function withLinkedinNames(rows: Array<Record<string, unknown>>, names: Map<string, string>): Array<Record<string, unknown>> {
  return rows.map((row) => ({ ...row, entity_name: names.get(String(row.entity_urn ?? "")) ?? row.entity_urn }));
}

const LINKEDIN_SUM_FIELDS = ["impressions", "clicks", "spend", "one_click_leads", "external_website_conversions", "conversion_value"];

async function runLinkedinBiWeeklyAnalysis(supabase: SupabaseClient, apiKey: string, clientId: string, jobId: string, triggeredBy: string): Promise<Response> {
  await createProgressJob(supabase, {
    jobId,
    clientId,
    triggeredBy,
    jobType: "biweekly_sop",
    initialMessage: "Bi-weekly LinkedIn-analyse wordt voorbereid...",
    metadata: { sop_type: "linkedin_biweekly" },
  });
  await updateProgressPhase(supabase, { jobId, phaseKey: "fetch_data", message: "LinkedIn-data ophalen..." });

  const periodStart = monthsAgo(3);
  const period30Start = monthsAgo(1);
  const periodEnd = fmt(new Date());
  // De eerste van de LOPENDE maand: stap 4 kijkt naar pacing binnen de maand die nu loopt, en
  // daarvoor zijn dagrijen nodig -- uit een maandtotaal is niet af te lezen of een dagbudget al op
  // de tiende op was.
  //
  // Afgeleid van today() en niet van periodEnd: periodEnd is fmt(new Date()), dus de UTC-datum,
  // terwijl today() de Amsterdamse is. Op 1 augustus om 01:00 Amsterdamse tijd zegt UTC nog
  // 31 juli, en dan zou dit filter een hele maand te vroeg beginnen en de "lopende maand" met de
  // vorige vullen. lib/reporting-date.ts schrijft die regel expliciet voor.
  const huidigeMaandStart = `${today().slice(0, 7)}-01`;

  const fetchLinkedinDaily = async (table: string): Promise<Array<Record<string, unknown>>> => {
    const { data } = await supabase.from(table).select("*").eq("client_id", clientId).gte("date", periodStart).lte("date", periodEnd);
    return (data ?? []) as Array<Record<string, unknown>>;
  };

  const [
    accountRows, campaignRows, creativeRows,
    campaignNames, creativeFormats,
    monthlyOutputResult, clientCtx, targetResult, lagSettingsResult, campaignMetaResult,
  ] = await Promise.all([
    fetchLinkedinDaily("linkedin_account_daily"),
    fetchLinkedinDaily("linkedin_campaign_daily"),
    fetchLinkedinDaily("linkedin_creative_daily"),
    fetchLinkedinNameMap(supabase, clientId, "linkedin_campaigns", "campaign_urn", "name"),
    fetchLinkedinNameMap(supabase, clientId, "linkedin_creatives", "creative_urn", "format"),
    // Beide secties, nieuwste eerst: structured_monthly_v2 draagt de hypotheses en de diagnose als
    // VELDEN, "full" is het narratieve document. buildMonthlyHandoff kiest de gestructureerde als
    // die er is en valt anders zichtbaar terug -- zie lib/analysis/monthly-handoff.ts.
    supabase.from("sop_analysis_output").select("output, analysis_date, section").eq("client_id", clientId).eq("sop_type", "linkedin_monthly").in("section", ["structured_monthly_v2", "full"]).order("analysis_date", { ascending: false }).limit(6),
    fetchClientContext(supabase, clientId),
    computeAnalysisTargets(supabase, clientId, "linkedin"),
    supabase.from("client_settings").select("conversion_lag_days").eq("client_id", clientId).maybeSingle(),
    // Stap 4 heet "Bidding & Pacing" en vraagt of een campagne vroeg leegloopt dan wel
    // onderbesteed blijft, en of een CPL-stijging op een te laag bod wijst. Zonder dagbudget,
    // eenheidsprijs en biedstrategie is geen van beide vragen te beantwoorden -- en tot nu toe
    // kreeg de stap alleen maandaggregaten, waaruit een pacingcurve per definitie niet af te
    // lezen is. Deze kolommen bestaan al in linkedin_campaigns (lib/linkedin/entities.ts:107-110
    // vult ze bij elke sync); ze werden alleen nergens geselecteerd.
    supabase.from("linkedin_campaigns").select("campaign_urn, name, daily_budget, unit_cost, bid_strategy, cost_type").eq("client_id", clientId),
  ]);

  const { goalsSection, accountType } = clientCtx;

  if (accountRows.length === 0) {
    return kanaalDataOntbreekt(supabase, clientId, jobId, "linkedin");
  }

  // De overdracht uit de maandanalyse. Ging voorheen als het volledige narratieve document
  // ongetruncateerd de system prompt van alle VIER de stappen in; nu de gestructureerde vorm, met
  // de hypotheses en hun succescriteria als losse punten om tegen te toetsen.
  const monthlySecties = (monthlyOutputResult.data ?? []) as Array<{ output?: string; analysis_date?: string; section?: string }>;
  const monthlyStructured = monthlySecties.find((r) => r.section === "structured_monthly_v2");
  const monthlyNarratief = monthlySecties.find((r) => r.section === "full");
  const monthlyHandoff = buildMonthlyHandoff({
    structured: monthlyStructured?.output ?? null,
    narratief: monthlyNarratief?.output ?? null,
    analysisDate: (monthlyStructured ?? monthlyNarratief)?.analysis_date ?? null,
    cadans: "biweekly",
  });
  const previousMonthlyOutput = monthlyHandoff.tekst;

  const now = new Date();
  const currentMonth = now.getMonth() + 1;
  const targetText = monthText(currentMonth, targetResult);

  // F5 fase1.1: reliability-gating parity met Google.
  const linkedinReliability = computeLinkedinReliability({
    accountDaily: accountRows,
    campaignDaily: campaignRows,
    conversionLagDays: (lagSettingsResult.data?.conversion_lag_days as number) ?? 3,
    lastCompleteMonth: currentMonth === 1 ? 12 : currentMonth - 1,
    hasKpiTargets: !!goalsSection,
  });
  const reliabilityText = `\n\n${linkedinReliability.promptContext}`;

  const accountMonthly = aggregateDailyToMonthly(accountRows, LINKEDIN_SUM_FIELDS);
  const accountLast30 = accountRows.filter((r) => String(r.date) >= period30Start);
  const campaignMonthly = withLinkedinNames(aggregateMonthlyPerEntity(campaignRows, LINKEDIN_SUM_FIELDS), campaignNames);
  const creativeMonthly = withLinkedinNames(aggregateMonthlyPerEntity(creativeRows, LINKEDIN_SUM_FIELDS), creativeFormats);

  // LinkedIn rekent in leads, niet in conversiewaarde: CPL leidt (zie LINKEDIN_BENCHMARKS).
  const linkedinPacingText = pacingUitDagrijen(
    accountRows,
    { spend: "spend", leads: "one_click_leads", conversies: "external_website_conversions" },
    targetResult?.monthlyExpected?.[Number(today().slice(5, 7)) - 1]
      ? { conversies: Number(targetResult.monthlyExpected[Number(today().slice(5, 7)) - 1]?.conversions ?? 0) }
      : null
  );
  // Zelfde verrijkingslaag als het Google-pad, nu kanaalbewust (zie ALLEEN_GOOGLE in
  // lib/analysis/enrichment.ts). Voor de bi-weekly is hypothesisTracking de laag die er het meest
  // toe doet: die is echt kanaalneutraal (sop_hypothesis_tracking draagt geen kanaalkolom) en het
  // is precies wat deze cadans hoort te doen -- toetsen of doorgevoerde hypotheses effect tonen.
  //
  // De hypothese-instructie bij stap 2 hing tot nu toe alleen in de Google-tak; hij hoort bij de
  // laag, niet bij het kanaal.
  const enrichment = await buildEnrichmentContext({
    supabase, clientId, accountType, sopType: "biweekly", analysisDate: periodEnd, channel: "linkedin_ads",
  });
  const dimAvailText = enrichment.dimensionAvailability ? `\n\n${enrichment.dimensionAvailability}` : "";
  const hypothesisInstructionForStep2 = enrichment.hypothesisTracking
    ? "\n\nAls er uitgevoerde hypotheses zijn die nog niet gemeten zijn, beoordeel dan of het verwachte effect al zichtbaar is. Formuleer: 'Hypothese [X] toont [wel/geen/te vroeg] meetbaar effect: [KPI] [steeg/daalde] met X% sinds implementatie op [datum].'"
    : "";
  // E1-wiring voor weekly/bi-weekly: het klantgeheugen zat alleen in de monthly, terwijl juist de
  // vaakst draaiende cadans er baat bij heeft -- een weekly die niet weet wat er eerder over deze
  // klant is vastgelegd, begint 52 keer per jaar blanco. De hypotheses daarin zijn begrensd tot dit
  // kanaal (plus de kanaaloverstijgende) via de sopType hieronder: kanaalneutraal liet een
  // Microsoft-zoekwoord als actie in de Google-weekly belanden (zie lib/memory/client-memory.ts).
  //
  // Sinds migratie 104 draagt dit blok ook de TAAKSTATUS: twintig taken, begrensd tot dit kanaal.
  // De bi-weekly beoordeelt in stap 2 of uitgevoerde hypotheses al effect tonen -- zonder te weten
  // welke taken werkelijk zijn afgerond is dat een vraag zonder antwoord.
  const geheugenMetTaken = alsContextBlok(await buildGeheugenMetTaken({
    supabase, clientId, voorDatum: periodEnd, sopType: "linkedin_biweekly", cadans: "biweekly",
  }));
  const sharedContext = `${geheugenMetTaken}${enrichment.strategicContext}${targetText}${dimAvailText}${reliabilityText}${linkedinPacingText}${enrichment.hypothesisTracking}${enrichment.sectorBenchmarks}${enrichment.changeHistory}${enrichment.geoContext}`;

  await updateProgressPhase(supabase, { jobId, phaseKey: "run_step_1", message: "Stap 1: Account Performance (LinkedIn)..." });
  const step1 = await runStep({
    supabase, apiKey, clientId, sopType: "linkedin_biweekly", periodStart, periodEnd,
    stepNumber: 1, stepName: "Account Performance",
    niveau: "midden", runKey: jobId,
    systemPrompt: buildBiWeeklyStep1Prompt(goalsSection, accountType, previousMonthlyOutput, "linkedin_ads"),
    userMessage: `Voer stap 1 (Account Performance) uit voor client "${clientId}" (LinkedIn Ads).
Periode: ${periodStart} t/m ${periodEnd}.${sharedContext}

## Account Performance (maandelijks, laatste 3 maanden)
\`\`\`
${toPromptTable(accountMonthly)}
\`\`\`

## Account Performance (dagelijks, laatste 30 dagen)
\`\`\`
${toPromptTable(accountLast30)}
\`\`\``,
  });

  await updateProgressPhase(supabase, { jobId, phaseKey: "run_step_2", message: "Stap 2: Campagne Performance (LinkedIn)..." });
  const step2 = await runStep({
    supabase, apiKey, clientId, sopType: "linkedin_biweekly", periodStart, periodEnd,
    stepNumber: 2, stepName: "Campagne Performance",
    niveau: "midden", runKey: jobId,
    systemPrompt: buildBiWeeklyStep2Prompt(goalsSection, accountType, previousMonthlyOutput, "linkedin_ads"),
    userMessage: `Voer stap 2 (Campagne Performance) uit voor client "${clientId}" (LinkedIn Ads).
Periode: ${periodStart} t/m ${periodEnd}.${sharedContext}

## Conclusie stap 1 (Account Performance)
${step1.output}

## Campaign Performance (maandelijks, laatste 3 maanden -- wordt ook gebruikt voor de pacing-check in stap 4)
\`\`\`
${toPromptTable(campaignMonthly)}
\`\`\`${hypothesisInstructionForStep2}`,
  });

  await updateProgressPhase(supabase, { jobId, phaseKey: "run_step_3", message: "Stap 3: Creative Performance (LinkedIn)..." });
  const step3 = await runStep({
    supabase, apiKey, clientId, sopType: "linkedin_biweekly", periodStart, periodEnd,
    stepNumber: 3, stepName: "Creative Performance",
    niveau: "midden", runKey: jobId,
    systemPrompt: buildBiWeeklyStep3Prompt(goalsSection, accountType, previousMonthlyOutput, "linkedin_ads"),
    userMessage: `Voer stap 3 (Creative Performance) uit voor client "${clientId}" (LinkedIn Ads).
Periode: ${periodStart} t/m ${periodEnd}.${sharedContext}

## Conclusie stap 1 (Account Performance)
${step1.output}

## Conclusie stap 2 (Campagne Performance)
${step2.output}

## Creative Performance (maandelijks, laatste 3 maanden; entity_name is het formaat -- LinkedIn-creatives hebben geen eigen naam)
\`\`\`
${toPromptTable(creativeMonthly)}
\`\`\``,
  });

  await updateProgressPhase(supabase, { jobId, phaseKey: "run_step_4", message: "Stap 4: Bidding & Pacing (LinkedIn), eindconclusie..." });
  const step4 = await runStep({
    supabase, apiKey, clientId, sopType: "linkedin_biweekly", periodStart, periodEnd,
    stepNumber: 4, stepName: "Bidding en Pacing",
    niveau: "zwaar", runKey: jobId,
    systemPrompt: buildBiWeeklyStep4Prompt(goalsSection, accountType, previousMonthlyOutput, "linkedin_ads"),
    userMessage: `Voer stap 4 (Bidding & Pacing) en de afsluitende Eindconclusie uit voor client "${clientId}" (LinkedIn Ads).
Periode: ${periodStart} t/m ${periodEnd}.${sharedContext}

## Conclusie stap 1 (Account Performance)
${step1.output}

## Conclusie stap 2 (Campagne Performance)
${step2.output}

## Conclusie stap 3 (Creative Performance)
${step3.output}

## Campaign Performance (maandelijks, laatste 3 maanden)
\`\`\`
${toPromptTable(campaignMonthly)}
\`\`\`

## Campagne-instellingen (dagbudget, biedstrategie, eenheidsprijs)
\`\`\`
${toPromptTable(campaignMetaResult.data ?? [])}
\`\`\`

## Dagelijkse spend per campagne, lopende maand (voor de pacing-curve -- uit maandtotalen is niet te zien of een budget vroeg opraakt)
\`\`\`
${toPromptTable(withLinkedinNames(campaignRows.filter((r) => String(r.date ?? "") >= huidigeMaandStart), campaignNames))}
\`\`\`

Koppel bevindingen terug aan de maandanalyse.`,
  });

  const result: AnalysisResult = {
    clientId, sopType: "linkedin_biweekly", analysisDate: today(), periodStart, periodEnd,
    model: step4.model,
    tokensUsed: step1.tokensUsed + step2.tokensUsed + step3.tokensUsed + step4.tokensUsed,
    output: sanitizeOutput(`## Stap 1: Account Performance

${step1.output}

---

## Stap 2: Campagne Performance

${step2.output}

---

## Stap 3: Creative Performance

${step3.output}

---

## Stap 4: Bidding & Pacing

${step4.output}`),
    saved: step1.saved && step2.saved && step3.saved && step4.saved,
    latencyMs: step1.latencyMs + step2.latencyMs + step3.latencyMs + step4.latencyMs,
    retries: step1.retries + step2.retries + step3.retries + step4.retries,
  };

  const extraction = await extractStructuredData({
    supabase, apiKey, runKey: jobId, clientId, sopType: "linkedin_biweekly",
    analysisDate: result.analysisDate, periodStart, periodEnd,
    analysisOutput: result.output,
    findingsSystemPrompt: BIWEEKLY_FINDINGS_SYSTEM,
    recsSystemPrompt: BIWEEKLY_RECS_SYSTEM,
    stepOffset: 4,
    analysisId: null,
    topFindings: extractTopFindings(result.output).join("\n") || undefined,
    reliability: linkedinReliability,
    // Wat het model aan cijfers KREEG, voor de brondata-toets. Geen modeluitvoer: niet de
    // eerdere stappen, niet het geheugen of de maandoverdracht.
    bronFeiten: [goalsSection, targetText, dimAvailText, reliabilityText, enrichment.strategicContext, enrichment.sectorBenchmarks, enrichment.changeHistory, enrichment.geoContext, linkedinPacingText, accountMonthly, accountLast30, campaignMonthly, creativeMonthly, campaignMetaResult.data, campaignRows],
    onPhase: async (phaseKey, message) => { await updateProgressPhase(supabase, { jobId, phaseKey, message }); },
  });

  // Een run telt pas als gedraaid als zijn bevindingen er staan; het afrondingsteken (section
  // "full") komt daarna. Zie lib/analysis/run-afronding.ts.
  const afgebroken = await rondExtractieAf(supabase, { jobId, result, extraction, gereedTekst: "Bi-weekly LinkedIn SOP-analyse gereed." });
  if (afgebroken) return afgebroken;

  // Faalt zacht, blokkeert nooit deze respons -- zie lib/analysis/auto-cross-channel-trigger.ts.
  // Via after(): draait NA het versturen van de respons, telt dus niet meer mee in de tijd die de
  // client op dit fetch-antwoord wacht -- zelfde reden als de after()-wijziging in
  // app/api/analysis/monthly/route.ts.
  vervolgNaRespons(async () => {
    await triggerLiteCrossChannelSynthesisIfReady(supabase, clientId, "biweekly", periodStart, periodEnd);
  });

  return Response.json({
    jobId,
    ...result,
    structured: {
      findings: extraction.findings.length,
      recommendations: extraction.recommendations.length,
      tasks: extraction.tasks.length,
      saved: extraction.saved,
      findingsParseOk: extraction.findingsParseOk,
      recsParseOk: extraction.recsParseOk,
      waarschuwingen: extraction.waarschuwingen,
    },
  });
}

// Microsoft-daily's dragen entity_id net als Meta -- zelfde naamverrijking, ander kanaal.
const withMicrosoftNames = withMetaNames;

const MICROSOFT_SUM_FIELDS = ["impressions", "clicks", "spend", "conversions", "conversion_value"];

// Microsoft bi-weekly (Bing): dezelfde vierstappenvorm als Meta/LinkedIn, met de search-inhoud uit
// MICROSOFT_BIWEEKLY (lib/prompts/biweekly-channel-content.ts): stap 3 toetst de keywords en ad
// groups uit de maandanalyse, stap 4 de netwerk/device-assen en het impressieaandeel -- de twee
// plekken waar dit kanaal structureel lekt (Audience Network) of klem zit (budget- vs.
// positieverlies). LIVE-ONGETEST: pas met een echt Microsoft-account te verifieren.
async function runMicrosoftBiWeeklyAnalysis(supabase: SupabaseClient, apiKey: string, clientId: string, jobId: string, triggeredBy: string): Promise<Response> {
  await createProgressJob(supabase, {
    jobId,
    clientId,
    triggeredBy,
    jobType: "biweekly_sop",
    initialMessage: "Bi-weekly Microsoft Ads-analyse wordt voorbereid...",
    metadata: { sop_type: "microsoft_biweekly" },
  });
  await updateProgressPhase(supabase, { jobId, phaseKey: "fetch_data", message: "Microsoft-data ophalen..." });

  const periodStart = monthsAgo(3);
  const period30Start = monthsAgo(1);
  const periodEnd = fmt(new Date());

  const [
    accountRows, campaignRows, adgroupRows, breakdownRows,
    campaignNames, adgroupNames, keywordResult, impressionShareResult, campaignMetaResult,
    monthlyOutputResult, clientCtx, targetResult, lagSettingsResult,
  ] = await Promise.all([
    fetchMicrosoftDaily(supabase, clientId, "microsoft_account_daily", periodStart, periodEnd),
    fetchMicrosoftDaily(supabase, clientId, "microsoft_campaign_daily", periodStart, periodEnd),
    fetchMicrosoftDaily(supabase, clientId, "microsoft_adgroup_daily", periodStart, periodEnd),
    // De netwerk- en device-splitsing voor stap 4 -- long format, per dag; hieronder per maand en
    // per segment samengevat.
    fetchMicrosoftDaily(supabase, clientId, "microsoft_breakdown_daily", periodStart, periodEnd),
    fetchMicrosoftNameMap(supabase, clientId, "microsoft_campaigns", "campaign_id"),
    fetchMicrosoftNameMap(supabase, clientId, "microsoft_adgroups", "adgroup_id"),
    // Keywords zijn maandkorrel (hoge kardinaliteit): de duurste 120 over de analyseperiode is
    // genoeg om de maandanalyse-keywords terug te vinden zonder de prompt te verdrinken.
    supabase.from("microsoft_keyword_monthly").select("keyword_text, match_type, campaign_name, ad_group_name, month, impressions, clicks, cost, conversions, quality_score").eq("client_id", clientId).gte("month", periodStart).order("cost", { ascending: false }).limit(120),
    // Impressieaandeel met budget- en positieverlies apart: die vragen tegengestelde ingrepen.
    supabase.from("microsoft_campaign_impression_share").select("campaign_name, month, impression_share, budget_lost_is, rank_lost_is, daily_budget, budget_utilization").eq("client_id", clientId).gte("month", periodStart).order("month"),
    // Campagne-instellingen mét import_source: een verschuiving vlak na een verversde import is
    // een eigen wortelooorzaak (import-drift, zie pijler 2 van de maandanalyse).
    supabase.from("microsoft_campaigns").select("campaign_id, name, campaign_type, daily_budget, bid_strategy, import_source, serving_status").eq("client_id", clientId),
    // Beide secties, nieuwste eerst: structured_monthly_v2 draagt de hypotheses en de diagnose als
    // VELDEN, "full" is het narratieve document. buildMonthlyHandoff kiest de gestructureerde als
    // die er is en valt anders zichtbaar terug -- zie lib/analysis/monthly-handoff.ts.
    supabase.from("sop_analysis_output").select("output, analysis_date, section").eq("client_id", clientId).eq("sop_type", "microsoft_monthly").in("section", ["structured_monthly_v2", "full"]).order("analysis_date", { ascending: false }).limit(6),
    fetchClientContext(supabase, clientId),
    computeAnalysisTargets(supabase, clientId, "microsoft"),
    supabase.from("client_settings").select("conversion_lag_days").eq("client_id", clientId).maybeSingle(),
  ]);

  const { goalsSection, accountType } = clientCtx;

  if (accountRows.length === 0) {
    return kanaalDataOntbreekt(supabase, clientId, jobId, "microsoft");
  }

  // De overdracht uit de maandanalyse. Zelfde gestructureerde vorm als Meta/LinkedIn, met de
  // hypotheses en hun succescriteria als losse punten om tegen te toetsen.
  const monthlySecties = (monthlyOutputResult.data ?? []) as Array<{ output?: string; analysis_date?: string; section?: string }>;
  const monthlyStructured = monthlySecties.find((r) => r.section === "structured_monthly_v2");
  const monthlyNarratief = monthlySecties.find((r) => r.section === "full");
  const monthlyHandoff = buildMonthlyHandoff({
    structured: monthlyStructured?.output ?? null,
    narratief: monthlyNarratief?.output ?? null,
    analysisDate: (monthlyStructured ?? monthlyNarratief)?.analysis_date ?? null,
    cadans: "biweekly",
  });
  const previousMonthlyOutput = monthlyHandoff.tekst;

  const now = new Date();
  const currentMonth = now.getMonth() + 1;
  const targetText = monthText(currentMonth, targetResult);

  // Zelfde reliability-gating als de andere kanalen, genormaliseerd naar de Microsoft-kolomnamen
  // (clicks/spend/conversions) via computeMicrosoftReliability().
  const microsoftReliability = computeMicrosoftReliability({
    accountDaily: accountRows,
    campaignDaily: campaignRows,
    conversionLagDays: (lagSettingsResult.data?.conversion_lag_days as number) ?? 3,
    lastCompleteMonth: currentMonth === 1 ? 12 : currentMonth - 1,
    hasKpiTargets: !!goalsSection,
  });
  const reliabilityText = `\n\n${microsoftReliability.promptContext}`;

  const accountMonthly = aggregateDailyToMonthly(accountRows, MICROSOFT_SUM_FIELDS);
  const accountLast30 = accountRows.filter((r) => String(r.date) >= period30Start);
  const campaignMonthly = withMicrosoftNames(aggregateMonthlyPerEntity(campaignRows, MICROSOFT_SUM_FIELDS), campaignNames);
  const adgroupMonthly = withMicrosoftNames(aggregateMonthlyPerEntity(adgroupRows, MICROSOFT_SUM_FIELDS), adgroupNames);
  // Netwerk- en device-segmenten per maand: hergebruik van aggregateMonthlyPerEntity via een
  // samengestelde sleutel, zodat "network=Audience" en "device=Desktop" elk hun eigen maandreeks
  // houden -- stap 4 vergelijkt aandelen over de maanden heen.
  // level="account": zonder dit filter telt de som dubbel zodra een sync ook campagne-level
  // breakdowns schrijft (de unieke sleutel van de tabel draagt een level-kolom).
  const netwerkDeviceMonthly = aggregateMonthlyPerEntity(
    // Alleen netwerk en apparaat: sinds de kaart per dag staan er ook land en staat in dezelfde tabel
    // (lib/microsoft/sync.ts, syncMicrosoftGeo), en die horen niet in stap 4.
    breakdownRows.filter((r) => String(r.level) === "account" && (r.breakdown_type === "network" || r.breakdown_type === "device"))
      .map((r) => ({ ...r, entity_id: `${r.breakdown_type}=${r.breakdown_value}` })),
    MICROSOFT_SUM_FIELDS
  ).map(({ entity_id, ...rest }) => ({ segment: entity_id, ...rest }));

  const microsoftPacingText = pacingUitDagrijen(
    accountRows,
    { spend: "spend", conversies: "conversions", conversiewaarde: "conversion_value" },
    targetResult?.monthlyExpected?.[Number(today().slice(5, 7)) - 1]
      ? {
          conversies: Number(targetResult.monthlyExpected[Number(today().slice(5, 7)) - 1]?.conversions ?? 0),
          conversiewaarde: Number(targetResult.monthlyExpected[Number(today().slice(5, 7)) - 1]?.revenue ?? 0),
        }
      : null
  );
  // Zelfde verrijkingslaag als de andere kanalen; hypothesisTracking is voor de bi-weekly de laag
  // die er het meest toe doet -- toetsen of doorgevoerde hypotheses effect tonen.
  const enrichment = await buildEnrichmentContext({
    supabase, clientId, accountType, sopType: "biweekly", analysisDate: periodEnd, channel: "microsoft_ads",
  });
  const dimAvailText = enrichment.dimensionAvailability ? `\n\n${enrichment.dimensionAvailability}` : "";
  const hypothesisInstructionForStep2 = enrichment.hypothesisTracking
    ? "\n\nAls er uitgevoerde hypotheses zijn die nog niet gemeten zijn, beoordeel dan of het verwachte effect al zichtbaar is. Formuleer: 'Hypothese [X] toont [wel/geen/te vroeg] meetbaar effect: [KPI] [steeg/daalde] met X% sinds implementatie op [datum].'"
    : "";
  // Sinds migratie 104 draagt dit blok ook de TAAKSTATUS: twintig taken, begrensd tot dit kanaal --
  // zonder te weten welke taken werkelijk zijn afgerond is "toont hypothese X al effect" een vraag
  // zonder antwoord.
  const geheugenMetTaken = alsContextBlok(await buildGeheugenMetTaken({
    supabase, clientId, voorDatum: periodEnd, sopType: "microsoft_biweekly", cadans: "biweekly",
  }));
  const sharedContext = `${geheugenMetTaken}${enrichment.strategicContext}${targetText}${dimAvailText}${reliabilityText}${microsoftPacingText}${enrichment.hypothesisTracking}${enrichment.sectorBenchmarks}${enrichment.changeHistory}${enrichment.geoContext}`;

  await updateProgressPhase(supabase, { jobId, phaseKey: "run_step_1", message: "Stap 1: Account Performance (Microsoft)..." });
  const step1 = await runStep({
    supabase, apiKey, clientId, sopType: "microsoft_biweekly", periodStart, periodEnd,
    stepNumber: 1, stepName: "Account Performance",
    niveau: "midden", runKey: jobId,
    systemPrompt: buildBiWeeklyStep1Prompt(goalsSection, accountType, previousMonthlyOutput, "microsoft_ads"),
    userMessage: `Voer stap 1 (Account Performance) uit voor client "${clientId}" (Microsoft Ads).
Periode: ${periodStart} t/m ${periodEnd}.${sharedContext}

## Account Performance (maandelijks, laatste 3 maanden)
\`\`\`
${toPromptTable(accountMonthly)}
\`\`\`

## Account Performance (dagelijks, laatste 30 dagen)
\`\`\`
${toPromptTable(accountLast30)}
\`\`\``,
  });

  await updateProgressPhase(supabase, { jobId, phaseKey: "run_step_2", message: "Stap 2: Campagne Performance (Microsoft)..." });
  const step2 = await runStep({
    supabase, apiKey, clientId, sopType: "microsoft_biweekly", periodStart, periodEnd,
    stepNumber: 2, stepName: "Campagne Performance",
    niveau: "midden", runKey: jobId,
    systemPrompt: buildBiWeeklyStep2Prompt(goalsSection, accountType, previousMonthlyOutput, "microsoft_ads"),
    userMessage: `Voer stap 2 (Campagne Performance) uit voor client "${clientId}" (Microsoft Ads).
Periode: ${periodStart} t/m ${periodEnd}.${sharedContext}

## Conclusie stap 1 (Account Performance)
${step1.output}

## Campaign Performance (maandelijks, laatste 3 maanden)
\`\`\`
${toPromptTable(campaignMonthly)}
\`\`\`

## Campagne-instellingen (dagbudget, biedstrategie, import_source -- een verschuiving vlak na een verversde import is een eigen wortelooorzaak)
\`\`\`
${toPromptTable(campaignMetaResult.data ?? [])}
\`\`\`${hypothesisInstructionForStep2}`,
  });

  await updateProgressPhase(supabase, { jobId, phaseKey: "run_step_3", message: "Stap 3: Keyword & Ad Group-ontwikkeling (Microsoft)..." });
  const step3 = await runStep({
    supabase, apiKey, clientId, sopType: "microsoft_biweekly", periodStart, periodEnd,
    stepNumber: 3, stepName: "Keyword en Ad Group-ontwikkeling",
    niveau: "midden", runKey: jobId,
    systemPrompt: buildBiWeeklyStep3Prompt(goalsSection, accountType, previousMonthlyOutput, "microsoft_ads"),
    userMessage: `Voer stap 3 (Keyword & Ad Group-ontwikkeling) uit voor client "${clientId}" (Microsoft Ads).
Periode: ${periodStart} t/m ${periodEnd}.${sharedContext}

## Conclusie stap 1 (Account Performance)
${step1.output}

## Conclusie stap 2 (Campagne Performance)
${step2.output}

## Ad Group Performance (maandelijks, laatste 3 maanden)
\`\`\`
${toPromptTable(adgroupMonthly)}
\`\`\`

## Keyword Performance (maandkorrel, duurste 120 -- noem bij elk oordeel de absolute aantallen: op dit volume is twee weken vaak te kort voor een hard oordeel)
\`\`\`
${toPromptTable((keywordResult.data ?? []) as Array<Record<string, unknown>>)}
\`\`\``,
  });

  await updateProgressPhase(supabase, { jobId, phaseKey: "run_step_4", message: "Stap 4: Netwerk & Device (Microsoft), eindconclusie..." });
  const step4 = await runStep({
    supabase, apiKey, clientId, sopType: "microsoft_biweekly", periodStart, periodEnd,
    stepNumber: 4, stepName: "Netwerk en Device",
    niveau: "zwaar", runKey: jobId,
    systemPrompt: buildBiWeeklyStep4Prompt(goalsSection, accountType, previousMonthlyOutput, "microsoft_ads"),
    userMessage: `Voer stap 4 (Netwerk & Device) en de afsluitende Eindconclusie uit voor client "${clientId}" (Microsoft Ads).
Periode: ${periodStart} t/m ${periodEnd}.${sharedContext}

## Conclusie stap 1 (Account Performance)
${step1.output}

## Conclusie stap 2 (Campagne Performance)
${step2.output}

## Conclusie stap 3 (Keyword & Ad Group-ontwikkeling)
${step3.output}

## Netwerk- en device-segmenten (per maand, laatste 3 maanden -- Audience Network-aandeel en desktop/mobile-verhouding)
\`\`\`
${toPromptTable(netwerkDeviceMonthly)}
\`\`\`

## Impressieaandeel per campagne (per maand; budget_lost_is en rank_lost_is apart -- die vragen tegengestelde ingrepen)
\`\`\`
${toPromptTable((impressionShareResult.data ?? []) as Array<Record<string, unknown>>)}
\`\`\`

Koppel bevindingen terug aan de maandanalyse.`,
  });

  const result: AnalysisResult = {
    clientId, sopType: "microsoft_biweekly", analysisDate: today(), periodStart, periodEnd,
    model: step4.model,
    tokensUsed: step1.tokensUsed + step2.tokensUsed + step3.tokensUsed + step4.tokensUsed,
    output: sanitizeOutput(`## Stap 1: Account Performance

${step1.output}

---

## Stap 2: Campagne Performance

${step2.output}

---

## Stap 3: Keyword & Ad Group-ontwikkeling

${step3.output}

---

## Stap 4: Netwerk & Device

${step4.output}`),
    saved: step1.saved && step2.saved && step3.saved && step4.saved,
    latencyMs: step1.latencyMs + step2.latencyMs + step3.latencyMs + step4.latencyMs,
    retries: step1.retries + step2.retries + step3.retries + step4.retries,
  };

  const extraction = await extractStructuredData({
    supabase, apiKey, runKey: jobId, clientId, sopType: "microsoft_biweekly",
    analysisDate: result.analysisDate, periodStart, periodEnd,
    analysisOutput: result.output,
    findingsSystemPrompt: BIWEEKLY_FINDINGS_SYSTEM,
    recsSystemPrompt: BIWEEKLY_RECS_SYSTEM,
    stepOffset: 4,
    analysisId: null,
    topFindings: extractTopFindings(result.output).join("\n") || undefined,
    reliability: microsoftReliability,
    // Wat het model aan cijfers KREEG, voor de brondata-toets. Geen modeluitvoer: niet de
    // eerdere stappen, niet het geheugen of de maandoverdracht.
    bronFeiten: [goalsSection, targetText, dimAvailText, reliabilityText, enrichment.strategicContext, enrichment.sectorBenchmarks, enrichment.changeHistory, enrichment.geoContext, microsoftPacingText, accountMonthly, accountLast30, campaignMonthly, campaignMetaResult.data, adgroupMonthly, keywordResult.data, netwerkDeviceMonthly, impressionShareResult.data],
    onPhase: async (phaseKey, message) => { await updateProgressPhase(supabase, { jobId, phaseKey, message }); },
  });

  // Een run telt pas als gedraaid als zijn bevindingen er staan; het afrondingsteken (section
  // "full") komt daarna. Zie lib/analysis/run-afronding.ts.
  const afgebroken = await rondExtractieAf(supabase, { jobId, result, extraction, gereedTekst: "Bi-weekly Microsoft SOP-analyse gereed." });
  if (afgebroken) return afgebroken;

  // Faalt zacht, blokkeert nooit deze respons -- zie lib/analysis/auto-cross-channel-trigger.ts.
  // Via after(): draait NA het versturen van de respons, telt dus niet meer mee in de tijd die de
  // client op dit fetch-antwoord wacht -- zelfde reden als de after()-wijziging in
  // app/api/analysis/monthly/route.ts.
  vervolgNaRespons(async () => {
    await triggerLiteCrossChannelSynthesisIfReady(supabase, clientId, "biweekly", periodStart, periodEnd);
  });

  return Response.json({
    jobId,
    ...result,
    structured: {
      findings: extraction.findings.length,
      recommendations: extraction.recommendations.length,
      tasks: extraction.tasks.length,
      saved: extraction.saved,
      findingsParseOk: extraction.findingsParseOk,
      recsParseOk: extraction.recsParseOk,
      waarschuwingen: extraction.waarschuwingen,
    },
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
  let channel = "google_ads";
  let vastlegging: Vastlegging | null = null;
  let vastlegFout: string | null = null;
  let ruweBody: Record<string, unknown> = {};
  try {
    const body = await request.json();
    ruweBody = body ?? {};
    automatisch = body.automatisch === true;
    clientId = body.client_id;
    jobId = body.job_id || crypto.randomUUID();
    channel = body.channel || "google_ads";
    if (!clientId) throw new Error("missing");
    // Vastleggen voor de proefbank (capture_fixtures): alleen voor een demo-klant. De vastlegging
    // staat om de hele run heen; runStep legt elke stap en de extractie vast (lib/eval/vastlegging.ts).
    ({ vastlegging, fout: vastlegFout } = vastleggingUitVerzoek(body, clientId, jobId));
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
    const reden = terugtestWeigering({ kanaal: channel, automatisch, vastleggen: vastlegging !== null || ruweBody.capture_fixtures === true, clientId, jobIdUitBody: ruweBody.job_id, env: process.env });
    if (reden) return Response.json({ error: reden.tekst }, { status: reden.status });
    if (maxEuroFout) return Response.json({ error: maxEuroFout }, { status: 400 });
    jobId = crypto.randomUUID();
  }

  // Een onbekend kanaal viel stilzwijgend terug op de volledige Google-analyse, op Google-tabellen.
  // Een typefout in body.channel gaf dus geen fout maar een verkeerd antwoord, en de monthly-route
  // doet dit al wél streng via getAdapter(). ALLE_SOP_CHANNELS is de ene lijst die ook de knoppen
  // en de cron gebruiken.
  if (!ALLE_SOP_CHANNELS.includes(channel as SopChannel)) {
    return Response.json(
      { error: `Onbekend kanaal "${channel}". Geldig: ${ALLE_SOP_CHANNELS.join(", ")}.` },
      { status: 400 }
    );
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
  const plafond = await controleerPlafond(supabase, schatSopRunKosten("biweekly"), new Date(), (await klantVanId(supabase, clientId))?.agencyId ?? null);
  // code en bron: de wachtrij (lib/scheduler/wachtrij-kern.ts, beslisUitkomst) leest hieraan dat het plafond van dit
  // bureau dicht is (wachten, geen poging), los van een 429 van OpenRouter (overbelasting).
  if (plafond.blokkeert) return Response.json({ error: plafond.tekst, code: "ai_budget", bron: "plafond" }, { status: 429 });
  if (plafond.toestand === "bijna") logger.warn(`[plafond] ${plafond.tekst}`);

  if (automatisch && !(await magSopDraaien(supabase, clientId))) {
    return Response.json({ error: "Automatische SOP's staan uit voor dit account (dekking). Handmatig triggeren kan wel." }, { status: 403 });
  }

  // Een terugtest: de Google-analyse op de terugtestclient, de uitvoer als bestand. Geen opruimen
  // van vastgelopen runs (dat schrijft in generation_jobs).
  if (peildatum) {
    return draaiTerugtest({
      supabase, peildatum, cadans: "biweekly", clientId, jobId, maxEuro,
      voerUit: (db) => runGoogleBiWeeklyAnalysis(db, apiKey, clientId, jobId, "terugtest"),
    });
  }

  // Wat van een eerdere run van deze klant nog op "running" staat zonder update na een uur, is
  // vastgelopen: afsluiten met de reden, zodat hij niet als lopend of gedraaid blijft gelden.
  await ruimVastgelopenRunsOp(supabase, { clientId });

  // Gepland (CRON_SECRET en de vlag automatisch, zie lib/progress/gestart-door.ts) of handmatig: naar
  // generation_jobs.triggered_by, zodat het slagingspercentage en het logboek die twee uit elkaar
  // kunnen houden.
  const triggeredBy = gestartDoorUitVerzoek(request.headers, automatisch);

  try {
    const antwoord = await metVastlegging(vastlegging, async () => {
      if (channel === "meta_ads") {
        return await runMetaBiWeeklyAnalysis(supabase, apiKey, clientId, jobId, triggeredBy);
      }
      if (channel === "linkedin_ads") {
        return await runLinkedinBiWeeklyAnalysis(supabase, apiKey, clientId, jobId, triggeredBy);
      }
      if (channel === "microsoft_ads") {
        return await runMicrosoftBiWeeklyAnalysis(supabase, apiKey, clientId, jobId, triggeredBy);
      }
      return await runGoogleBiWeeklyAnalysis(supabase, apiKey, clientId, jobId, triggeredBy);
    });
    // Geslaagd: de analyse ook in Bestanden > SOP's (lib/analysis/sop-bestand.ts), voor elke aanroeper.
    return await metSopBestand(antwoord, { supabase, clientId, channel: channel as SopChannel, cadans: "biweekly" });
  } catch (err) {
    await markProgressFailed(supabase, {
      jobId,
      errorMessage: rustigeZin(err),
    });
    return rustigFoutAntwoord("api/analysis/biweekly", err);
  }
}
