// =====================================================================
// Beursanalyse per geo-clone (fase 4). Deterministisch, geen LLM: de route haalt de
// campagne-maanddata, de per-beurs-instellingen (cadans/edities/doelen met account-fallback)
// en laat lib/fair/geo-clone-analysis de event-relatieve vergelijking en projectie doen.
// De uitkomst wordt per beurs opgeslagen (sectie per afkorting) en een materiele achterstand
// of gemiste doel-projectie landt als voorstel in de goedkeuringswachtrij (bron geo_clone).
// =====================================================================

import { NextRequest } from "next/server";
import type { SupabaseClient } from "@supabase/supabase-js";
import { getSupabase, saveAnalysisOutputSection } from "@/lib/analysis/helpers";
import { analyzeGeoClone, type GeoCloneAnalysisResult } from "@/lib/fair/geo-clone-analysis";
import { FAIR_GEO_CLONES, matchGeoCloneByCampaignName } from "@/lib/fair/geo-clone-catalog";
import type { DailyPoint } from "@/lib/fair/event-time-axis";
import { resolveChannelConversionConfig, sumSelectedConversions, type ChannelConversionConfig } from "@/lib/analysis/channel-conversion-config";
import { resolveEvent, resolveGoals, type Edition, type Cadence } from "@/lib/fair/geo-clone-settings";
import type { CampaignMonthlyRow } from "@/lib/fair/geo-clone-aggregate";
import { saveProposalsReplacingPending, type SprintHypothesisRow } from "@/lib/second-opinion/findings-to-hypotheses";
import { today } from "@/lib/reporting-date";
import { supabaseForClient } from "@/lib/demo/server-supabase";
import { vereisKlantToegangUitBody } from "@/lib/auth/server";
import { alleRijen, DataLaagFout } from "@/lib/analysis/db-veilig";
import { rustigeZin } from "@/lib/google-db/rustige-fout";

const SOP_TYPE = "geo_clone";
const sectionFor = (geoClone: string) => `geo_clone_${geoClone.toLowerCase()}_v1`;

// Parse-vorm van client_settings.rai_events; conversionsTarget is het EVENT-eigen doel
// (zie lib/fair/fair-weeks' FairEventCfg) — de enige toegestane account-terugval voor het
// beursdoel, nooit het jaardoel.
interface FairEventCfg { abbrev?: string; cadence?: Cadence; editions?: Edition[]; conversionsTarget?: number | null }

function parseParams(clientId: string | null, geoClone: string | null): { clientId: string; geoClone: string } | null {
  if (!clientId || !geoClone || !geoClone.trim()) return null;
  return { clientId, geoClone: geoClone.trim().toUpperCase() };
}

// Assembleert de data (Google-maanden + Meta/LinkedIn-dagpunten, edities/doel met account-
// fallback) en draait de deterministische event-relatieve analyse. Gedeeld door POST (opslaan +
// wachtrij) en de live-pacing-GET (alleen lezen). Puur verplaatst; geen gedragswijziging.
async function runGeoCloneAnalysis(
  supabase: SupabaseClient,
  clientId: string,
  geoClone: string,
): Promise<{ result: GeoCloneAnalysisResult; rows: CampaignMonthlyRow[]; fairLabel: string } | { error: string; status: number }> {
  // De campagnemaanden in pagina's (alleRijen): sinds de sync 24 maanden bewaart (lib/sync/wekelijkse-laag.ts,
  // planHistorie) is deze lezing zonder datumfilter ongeveer twee keer zo groot, en een enkele lezing kapt stil af op
  // het rijenplafond van PostgREST: dan vielen de NIEUWSTE maanden weg (oplopend gesorteerd). Op maand en campagne-id
  // gesorteerd, zodat de pagina's elkaar niet overlappen (review historie, punt 5).
  const campagneMaanden = alleRijen<CampaignMonthlyRow>((van, tot) => supabase
    .from("ads_campaign_monthly")
    .select("campaign_name, month, impressions, clicks, cost, conversions, conversions_value")
    .eq("client_id", clientId)
    .order("month", { ascending: true })
    .order("campaign_id", { ascending: true })
    .range(van, tot), "ads_campaign_monthly (geo-clone)")
    .then((r) => ({ rijen: r.rijen, afgekapt: r.afgekapt, fout: null as string | null }))
    .catch((e: unknown) => ({ rijen: [] as CampaignMonthlyRow[], afgekapt: false, fout: e instanceof DataLaagFout ? e.message : String(e) }));
  const [rowsRes, settingsRes, gcRes, metaCampRes, metaDailyRes, liCampRes, liDailyRes] = await Promise.all([
    campagneMaanden,
    supabase.from("client_settings").select("rai_events, kpi_targets, channel_conversion_config").eq("client_id", clientId).maybeSingle(),
    supabase.from("geo_clone_settings").select("goals, event").eq("client_id", clientId).eq("geo_clone", geoClone).maybeSingle(),
    supabase.from("meta_campaigns").select("campaign_id, name").eq("client_id", clientId),
    supabase.from("meta_campaign_daily").select("entity_id, date, conversions, leads").eq("client_id", clientId),
    supabase.from("linkedin_campaigns").select("campaign_urn, name").eq("client_id", clientId),
    supabase.from("linkedin_campaign_daily").select("entity_urn, date, one_click_leads, external_website_conversions, post_click_conversions").eq("client_id", clientId),
  ]);

  if (rowsRes.fout) {
    // Geen ruwe databasetekst in het antwoord (lib/google-db/rustige-fout.ts); de melding naar de log.
    console.error(`[geo-clone] campagne-maanddata ${clientId}: ${rowsRes.fout}`);
    return { error: rustigeZin(rowsRes.fout), status: 500 };
  }
  if (rowsRes.afgekapt) return { error: "Te veel campagne-maandrijen om volledig te lezen; de analyse zou de nieuwste maanden missen", status: 500 };
  const rows = rowsRes.rijen;
  if (rows.length === 0) return { error: "Geen campagne-maanddata voor deze klant", status: 404 };

  const variant = FAIR_GEO_CLONES.find((v) => v.abbreviation === geoClone) ?? null;
  const fairLabel = variant ? `${variant.brand} ${variant.location}` : geoClone;

  const events = ((settingsRes.data?.rai_events as { events?: FairEventCfg[] } | null)?.events ?? []);
  const accountEvent = events.find((e) => (e.abbrev ?? "").trim().toUpperCase() === geoClone) ?? null;
  const kpi = (settingsRes.data?.kpi_targets ?? null) as Record<string, unknown> | null;

  const event = resolveEvent(
    { cadence: accountEvent?.cadence ?? variant?.cadence ?? null, editions: accountEvent?.editions ?? [] },
    (gcRes.data?.event as { cadence?: Cadence | null; editions?: Edition[] | null } | null) ?? null
  );
  // De account-terugval draagt alleen VERHOUDINGS-doelen (CPA/ROAS gelden op elke
  // tijdschaal), en het event-eigen conversiedoel uit rai_events als dat er is. Het
  // JAARdoel (kpi_targets.conversionsAbsolute) is bewust geen terugval meer: een
  // beursaanloop tegen een jaardoel afmeten gaf vrijwel altijd "MIST het doel", mét
  // wachtrij-gevolg (sloop-audit 1 sep 2026).
  const goals = resolveGoals(
    {
      conversionsAbsolute: typeof accountEvent?.conversionsTarget === "number" && accountEvent.conversionsTarget > 0
        ? accountEvent.conversionsTarget
        : null,
      cpaTarget: typeof kpi?.cpaTarget === "number" && kpi.cpaTarget > 0 ? kpi.cpaTarget : null,
      roasTarget: typeof kpi?.roasTarget === "number" && kpi.roasTarget > 0 ? kpi.roasTarget : null,
    },
    (gcRes.data?.goals as { conversionsAbsolute?: number | null } | null) ?? null
  );

  const convConfig: ChannelConversionConfig = resolveChannelConversionConfig(
    (settingsRes.data?.channel_conversion_config ?? null) as Partial<ChannelConversionConfig> | null
  );
  const buildPoints = (
    campaigns: { id: unknown; name: unknown }[],
    daily: { entity: unknown; date: unknown; value: number }[],
  ): DailyPoint[] => {
    const matching = new Set(
      campaigns
        .filter((c) => matchGeoCloneByCampaignName(String(c.name ?? ""))?.abbreviation === geoClone)
        .map((c) => String(c.id)),
    );
    if (matching.size === 0) return [];
    const byDate = new Map<string, number>();
    for (const r of daily) {
      if (!matching.has(String(r.entity))) continue;
      const date = String(r.date).slice(0, 10);
      byDate.set(date, (byDate.get(date) ?? 0) + r.value);
    }
    return [...byDate.entries()].map(([date, value]) => ({ date, value }));
  };

  const metaPoints = buildPoints(
    (metaCampRes.data ?? []).map((c) => ({ id: c.campaign_id, name: c.name })),
    (metaDailyRes.data ?? []).map((r) => ({ entity: r.entity_id, date: r.date, value: sumSelectedConversions(r as Record<string, unknown>, "meta_ads", convConfig) })),
  );
  const liPoints = buildPoints(
    (liCampRes.data ?? []).map((c) => ({ id: c.campaign_urn, name: c.name })),
    (liDailyRes.data ?? []).map((r) => ({ entity: r.entity_urn, date: r.date, value: sumSelectedConversions(r as Record<string, unknown>, "linkedin_ads", convConfig) })),
  );

  // Het begin van de kanaaldata van het hele account, niet van de beurscampagnes (zie analyzeGeoClone).
  const eersteDatum = (rijen: { date: unknown }[] | null): string | null =>
    (rijen ?? []).map((r) => String(r.date ?? "").slice(0, 10)).filter(Boolean).sort()[0] ?? null;
  const channelConvPoints: { channel: string; points: DailyPoint[]; target?: number | null; historyStart?: string | null }[] = [];
  if (metaPoints.length > 0) channelConvPoints.push({ channel: "meta_ads", points: metaPoints, target: null, historyStart: eersteDatum(metaDailyRes.data) });
  if (liPoints.length > 0) channelConvPoints.push({ channel: "linkedin_ads", points: liPoints, target: null, historyStart: eersteDatum(liDailyRes.data) });

  const asOfDate = today();
  const result = analyzeGeoClone({
    geoClone,
    fairLabel,
    rows,
    cadence: (event.effective.cadence ?? "annual") as Cadence,
    editions: event.effective.editions ?? [],
    conversionsTarget: goals.effective.conversionsAbsolute ?? null,
    asOfDate,
    channelConvPoints,
  });

  return { result, rows, fairLabel };
}

// Compacte, altijd-live pacing-uitlezing: event-relatief (opbouw tot nu vs hetzelfde punt vóór de
// vorige editie, op gelijke afstand tot de beursdag). Geen opslag, geen wachtrij.
function pacingSummary(geoClone: string, fairLabel: string, result: GeoCloneAnalysisResult) {
  const c = result.conversions;
  return {
    geoClone,
    fairLabel,
    daysToFair: result.forecast?.daysToFairNow ?? null,
    currentEditionId: result.currentEditionId,
    previousEditionId: result.previousEditionId,
    comparable: c?.comparable ?? false,
    currentCumulative: c?.currentCumulative ?? null,
    previousCumulative: c?.previousCumulativeAtSameDaysOut ?? null,
    deltaPct: c?.deltaPct ?? null,
    costDeltaPct: result.cost?.deltaPct ?? null,
    actionNeeded: result.actionNeeded,
    degradations: result.degradations,
  };
}

export async function GET(request: NextRequest) {
  const url = new URL(request.url);
  const params = parseParams(url.searchParams.get("client_id"), url.searchParams.get("geo_clone"));
  if (!params) return Response.json({ error: "client_id en geo_clone zijn verplicht" }, { status: 400 });
  // Demo-rijen voor de demo-klant, de echte client voor de rest.
  const supabase = supabaseForClient(params.clientId);
  if (!supabase) return Response.json({ error: "Supabase is niet geconfigureerd" }, { status: 500 });

  // Live pacing-uitlezing: draai de deterministische analyse en geef alleen de pacing terug.
  if (url.searchParams.get("live") === "1") {
    const run = await runGeoCloneAnalysis(supabase, params.clientId, params.geoClone);
    if ("error" in run) return Response.json({ error: run.error }, { status: run.status });
    return Response.json({ pacing: pacingSummary(params.geoClone, run.fairLabel, run.result) });
  }

  const { data } = await supabase
    .from("sop_analysis_output")
    .select("output, model_used, analysis_date, period_start, period_end")
    .eq("client_id", params.clientId)
    .eq("sop_type", SOP_TYPE)
    .eq("section", sectionFor(params.geoClone))
    .order("analysis_date", { ascending: false })
    .limit(1)
    .maybeSingle();

  return Response.json({ analysis: data ?? null });
}

export async function POST(request: NextRequest) {
  const supabase = getSupabase();
  if (!supabase) return Response.json({ error: "Supabase is niet geconfigureerd" }, { status: 500 });

  let params: { clientId: string; geoClone: string } | null = null;
  try {
    const body = await request.json();
    params = parseParams(body.client_id ?? null, body.geo_clone ?? null);
  } catch { /* onder afgehandeld */ }
  if (!params) return Response.json({ error: "client_id en geo_clone zijn verplicht" }, { status: 400 });
  const { clientId, geoClone } = params;
  // De klant uit de body: zonder deze toets kon iemand de geo-clone-analyse en de voorstellen van
  // een klant van een ander bureau overschrijven.
  const geweigerd = await vereisKlantToegangUitBody(request, "analysis:run", clientId);
  if (geweigerd) return geweigerd;

  const run = await runGeoCloneAnalysis(supabase, clientId, geoClone);
  if ("error" in run) return Response.json({ error: run.error }, { status: run.status });
  const { result, rows, fairLabel } = run;
  const asOfDate = today();

  const months = rows.map((r) => r.month).sort();
  const { error: saveError } = await saveAnalysisOutputSection({
    supabase,
    row: {
      client_id: clientId,
      sop_type: SOP_TYPE,
      analysis_date: asOfDate,
      period_start: months[0].slice(0, 10),
      period_end: months[months.length - 1].slice(0, 10),
      section: sectionFor(geoClone),
      output: result.markdown,
      model_used: "deterministisch",
      tokens_used: 0,
      step_number: 1,
      step_name: `Beursanalyse ${geoClone}`,
    },
  });
  if (saveError) return Response.json({ error: "Opslaan mislukt", detail: saveError }, { status: 500 });

  // Wachtrij: alleen bij een materiele achterstand of gemiste doel-projectie. Per beurs een
  // eigen "vervang mijn pending"-scope zou per abbreviation moeten; we houden de bron
  // geo_clone en zetten de beurs in de hypothese, zodat een nieuwe run de oude ververst.
  const proposals: SprintHypothesisRow[] = result.actionNeeded
    ? [{
        client_id: clientId,
        analysis_id: null,
        hypothesis: `Beursaanloop ${fairLabel} (${geoClone}) vraagt bijsturing richting editie ${result.currentEditionId}`,
        expected_result: "De aanloop komt terug op het tempo van de vorige editie en de projectie haalt het doel.",
        measurement_metric: "Editie-over-editie-delta en doel-projectie in de volgende beursanalyse.",
        timeframe: "2 weken",
        rationale: [
          result.conversions?.comparable && result.conversions.deltaPct != null
            ? `Conversie-opbouw ${Math.round(result.conversions.deltaPct * 100)}% t.o.v. de vorige editie op gelijke afstand tot de beurs.`
            : null,
          result.forecast?.willHitTarget === false && result.forecast.projectedVsTargetPct != null
            ? `Projectie komt uit op ${Math.round(result.forecast.projectedVsTargetPct * 100)}% van het doel (${result.forecast.method}, zekerheid ${result.forecast.confidence}).`
            : null,
        ].filter(Boolean).join(" "),
        ice_impact: 7,
        ice_confidence: result.forecast?.confidence === "hoog" ? 8 : 5,
        ice_ease: 5,
        ice_total: Math.round(((7 + (result.forecast?.confidence === "hoog" ? 8 : 5) + 5) / 3) * 10) / 10,
        status: "pending",
        source: "geo_clone",
      }]
    : [];
  await saveProposalsReplacingPending(supabase, clientId, "geo_clone", proposals);

  return Response.json({
    analysis: result.markdown,
    actionNeeded: result.actionNeeded,
    currentEdition: result.currentEditionId,
    previousEdition: result.previousEditionId,
    blended: result.blendedForecast,
    channels: result.perChannelForecast.map((c) => ({ channel: c.channel, projectedFinal: c.forecast.projectedFinal, confidence: c.forecast.confidence })),
    degradations: result.degradations,
  });
}
