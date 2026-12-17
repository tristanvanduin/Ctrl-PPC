// =====================================================================
// SI3: de standalone periode-evaluatie. De maand-SOP concludeert per maand; deze route
// rekent een HELE periode (kwartaal, campagne, beurseditie) af tegen zijn plan over de tijd.
// De rekenlaag is volledig deterministisch (lib/analysis/period-evaluation.ts); de LLM
// FORMULEERT alleen. LIVE-ONGETEST: vergt gesyncte maanddata en vastgelegde targets.
//
// De H1-seam: zolang de hypothese-evaluator niet gewired is, levert deze route geen
// outcomes mee en zegt de evaluatie zelf dat de beloftes niet afgerekend zijn. Dat is de
// eerlijke stand, en de dag dat H1 wel draait hoeft hier alleen de outcomes-map gevuld.
// =====================================================================

import { NextRequest } from "next/server";
import { getOpenRouterKey, fetchClientContext, saveAnalysisOutputSection } from "@/lib/analysis/helpers";
import { callNiveau } from "@/lib/analysis/llm-router";
import { googleTekstPoort } from "@/lib/sync/volledigheid-lezen";
import { recordUsage, usageUitRespons } from "@/lib/analysis/o2-targets-cost";
import { buildPeriodEvaluation, renderPeriodEvaluationSection, type PeriodHypothesis, type PeriodMonthRow } from "@/lib/analysis/period-evaluation";
import { today as vandaag } from "@/lib/reporting-date";
import { lastCompleteMonth, addMonths } from "@/lib/period/period-range";
import { supabaseForClient } from "@/lib/demo/server-supabase";
import { verbruikCredit, controleerSaldo } from "@/lib/analysis/credit-costs";
import { vereisKlantToegangUitBody, weigerDemoAnalyseZonderSessie } from "@/lib/auth/server";
import { rustigFoutAntwoord } from "@/lib/google-db/rustige-fout-server";

const SECTION = "period_evaluation_v1";
const SOP_TYPE = "period_evaluation";

// GET: de laatst opgeslagen periode-evaluatie.
export async function GET(request: NextRequest) {
  const clientId = new URL(request.url).searchParams.get("client_id");
  if (!clientId) return Response.json({ error: "client_id is verplicht" }, { status: 400 });
  // Demo-rijen voor de demo-klant, de echte client voor de rest. Zonder dit gaf deze route in
  // demo-modus een 500 en bleef het bijbehorende tabblad leeg.
  const supabase = supabaseForClient(clientId);
  if (!supabase) return Response.json({ error: "Supabase is niet geconfigureerd" }, { status: 500 });

  const { data } = await supabase
    .from("sop_analysis_output")
    .select("output, model_used, analysis_date, period_start, period_end")
    .eq("client_id", clientId)
    .eq("sop_type", SOP_TYPE)
    .eq("section", SECTION)
    .order("analysis_date", { ascending: false })
    .limit(1)
    .maybeSingle();

  return Response.json({ evaluation: data ?? null });
}

// POST: draai een nieuwe periode-evaluatie. Body: client_id plus from en to (YYYY-MM), of
// months (een aantal maanden terug vanaf de laatste volle maand).
export async function POST(request: NextRequest) {
  let body: { client_id?: string; from?: string; to?: string; months?: number; label?: string };
  try {
    body = await request.json();
  } catch {
    return Response.json({ error: "Verwacht JSON-body" }, { status: 400 });
  }
  const clientId = typeof body.client_id === "string" ? body.client_id : "";
  if (!clientId) return Response.json({ error: "client_id is verplicht" }, { status: 400 });

  const geweigerd = await vereisKlantToegangUitBody(request, "analysis:run", clientId);
  if (geweigerd) return geweigerd;
  // Op de demo zonder sessie geen modelaanroep (lib/auth/server.ts).
  const demoSlot = await weigerDemoAnalyseZonderSessie(request, clientId);
  if (demoSlot) return demoSlot;

  // Demo-bewust, net als de GET.
  const supabase = supabaseForClient(clientId);
  if (!supabase) return Response.json({ error: "Supabase is niet geconfigureerd" }, { status: 500 });
  const apiKey = getOpenRouterKey();
  if (!apiKey) return Response.json({ error: "OPENROUTER_API_KEY niet geconfigureerd" }, { status: 500 });

  const creditOordeel = await controleerSaldo(supabase, { clientId, label: SOP_TYPE });
  if (creditOordeel.blokkeert) {
    return Response.json({ error: creditOordeel.tekst }, { status: 402 });
  }

  // De periode: expliciet from en to, of een aantal maanden terug (default een kwartaal).
  // De maandgrens via de rapportage-tijdzone, niet server-UTC: rond de maandwissel om
  // middernacht Amsterdamse tijd week toMonth anders af van de rest van de app.
  const toMonth = typeof body.to === "string" && /^\d{4}-\d{2}$/.test(body.to) ? body.to : lastCompleteMonth();
  let fromMonth: string;
  if (typeof body.from === "string" && /^\d{4}-\d{2}$/.test(body.from)) {
    fromMonth = body.from;
  } else {
    const count = typeof body.months === "number" && body.months > 0 ? Math.floor(body.months) : 3;
    fromMonth = addMonths(toMonth, -(count - 1));
  }
  if (fromMonth > toMonth) return Response.json({ error: "from ligt na to" }, { status: 400 });

  const periodStart = `${fromMonth}-01`;
  // De maandkolom is een DATE die altijd op de 1e valt; de inclusieve bovengrens is dus
  // gewoon de 1e van de eindmaand. De oude bovengrens "${toMonth}-31" was in maanden met
  // minder dan 31 dagen een ongeldige datum: Postgres weigerde hem en elke run in maart,
  // mei, juli, oktober en december eindigde in een 500 (sloop-audit 1 sep 2026).
  const periodEindeMaandStart = `${toMonth}-01`;
  // Voor created_at (timestamp) is de exclusieve bovengrens de 1e van de vólgende maand.
  const volgendeMaandStart = `${addMonths(toMonth, 1)}-01`;

  const [monthlyRes, hypothesisRes, clientCtx] = await Promise.all([
    supabase
      .from("ads_account_monthly")
      .select("month, cost, conversions, conversions_value")
      .eq("client_id", clientId)
      .gte("month", periodStart)
      .lte("month", periodEindeMaandStart)
      .order("month"),
    supabase
      .from("sprint_hypotheses")
      .select("id, hypothesis, measurement_metric, status, created_at, accepted_at")
      .eq("client_id", clientId)
      .gte("created_at", periodStart)
      .lt("created_at", volgendeMaandStart),
    fetchClientContext(supabase, clientId),
  ]);

  if (monthlyRes.error) return rustigFoutAntwoord("api/analysis/period-evaluation (Maanddata laden faalde)", monthlyRes.error);
  if (hypothesisRes.error) return rustigFoutAntwoord("api/analysis/period-evaluation (Hypotheses laden faalde)", hypothesisRes.error);
  const months: PeriodMonthRow[] = (monthlyRes.data ?? []).map((r) => ({
    month: String(r.month).slice(0, 7),
    cost: Number(r.cost ?? 0),
    conversions: Number(r.conversions ?? 0),
    conversionsValue: Number(r.conversions_value ?? 0), // Google: conversions_value (meervoud)
  }));
  if (months.length === 0) {
    return Response.json({ error: `Geen maanddata tussen ${fromMonth} en ${toMonth} voor deze klant` }, { status: 404 });
  }

  const hypotheses: PeriodHypothesis[] = (hypothesisRes.data ?? []).map((h) => ({
    id: String(h.id),
    hypothesis: String(h.hypothesis ?? ""),
    measurementMetric: (h.measurement_metric as string | null) ?? null,
    status: (h.status as string | null) ?? null,
    createdAt: (h.created_at as string | null) ?? null,
    acceptedAt: (h.accepted_at as string | null) ?? null,
  }));

  const goals = (clientCtx.goalsConfig ?? {}) as { cpaTarget?: number; roasTarget?: number };
  const evaluation = buildPeriodEvaluation({
    periodLabel: typeof body.label === "string" && body.label ? body.label : `${fromMonth} tot ${toMonth}`,
    months,
    targets: { cpaTarget: goals.cpaTarget ?? null, roasTarget: goals.roasTarget ?? null },
    hypotheses,
    // De H1-seam blijft leeg tot de evaluator gewired is; de kern zegt dat er eerlijk bij.
  });

  const factsSection = renderPeriodEvaluationSection(evaluation);
  const systemPrompt = `Je bent een senior performance-strateeg. Je schrijft de EINDEVALUATIE van een periode voor de klant: hoe deed deze periode het ten opzichte van wat er beloofd en gepland was.

## Klantdoelen en context
${clientCtx.goalsSection}

## Dekking van de cijfers
De kosten en conversies hieronder komen UITSLUITEND uit Google Ads (bron: ads_account_monthly). Spend op Meta, LinkedIn of Microsoft valt buiten dit periodebeeld; presenteer het oordeel dus als Google-oordeel, niet als totaalbeeld van de klant.

${factsSection}

## Regels
1. Gebruik ALLEEN de cijfers hierboven. Herbereken niets en verzin niets.
2. Dit is een PERIODE-oordeel, geen maandmomentopname: schrijf over de ontwikkeling binnen de periode (de trend tussen de helften), niet alleen over het eindpunt.
3. Neem de verdict-labels letterlijk over. Bij geen_target of te_weinig_volume vel je GEEN oordeel; benoem dan expliciet dat het niet af te rekenen viel en wat er nodig is om dat volgende periode wel te kunnen.
4. Als hypotheses niet afgerekend zijn, benoem dat als een gat in het proces, niet als een succes of een mislukking.
5. Benoem de Google-dekking uit de dekkingssectie expliciet in het oordeel.
6. Schrijf in het Nederlands, mobiel leesbaar, conclusies boven datadumps.

## Gevraagde output
Kort: (1) het oordeel over de periode in twee zinnen, (2) wat het plan was en wat ervan terechtkwam, (3) de ontwikkeling binnen de periode, (4) wat dit betekent voor de volgende periode, (5) wat er ontbrak om scherper te kunnen oordelen.`;

  // De volledigheid (lib/sync/volledigheid-lezen.ts, review 11 december 2026): het Databasis-blok in de prompt en
  // de tekstpoort op de uitvoer, zodat "data ontbreekt" alleen staat waar het waar is.
  const poort = await googleTekstPoort(supabase, clientId, "period_evaluation");
  const response = await callNiveau("zwaar", {
    apiKey,
    systemPrompt: poort.metBlok(systemPrompt),
    userMessage: `Schrijf de eindevaluatie voor client "${clientId}" over de periode ${evaluation.periodLabel}.`,
    maxTokens: 4096,
    temperature: 0,
    label: "period-evaluation",
  });

  const analysisDate = vandaag();
  void recordUsage(supabase, {
    runKey: `period-evaluation-${clientId}-${analysisDate}`,
    clientId,
    channel: "google_ads",
    sopType: SOP_TYPE,
    stepLabel: "Periode-evaluatie",
    ...usageUitRespons(response),
  });

  const { error: saveError } = await saveAnalysisOutputSection({
    supabase,
    row: {
      client_id: clientId,
      sop_type: SOP_TYPE,
      analysis_date: analysisDate,
      period_start: periodStart,
      period_end: `${toMonth}-01`,
      section: SECTION,
      output: poort.bewaak(response.output),
      model_used: response.model,
      tokens_used: response.tokensUsed,
      step_number: 1,
      step_name: "Periode-evaluatie",
    },
  });
  if (saveError) return Response.json({ error: "Opslaan mislukt", detail: saveError }, { status: 500 });

  await verbruikCredit(supabase, { clientId, label: SOP_TYPE, runKey: `period-evaluation-${clientId}-${analysisDate}` });

  return Response.json({ evaluation: poort.bewaak(response.output), facts: evaluation });
}
