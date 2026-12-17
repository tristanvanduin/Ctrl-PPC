/**
 * POST /api/eval/replay (X3): speelt een gecapturede fixture-set opnieuw af met een expliciet
 * opgegeven model en scoort het resultaat.
 *
 * Isolatie (spec-eis): deze route importeert BEWUST niets van de productie-opslag
 * (saveAnalysisOutputSection en verwanten ontbreken hier); er wordt uitsluitend naar
 * eval_runs en eval_outputs geschreven.
 *
 * Auth: fail-closed op CRON_SECRET. Bewust strikter dan de sync-cron (die bij een ontbrekend
 * secret doorlaat): een eval-run kost geld, dus zonder geconfigureerd secret weigert deze
 * route.
 *
 * Kosten-rem (spec-eis): zonder confirm: true draait er niets en komt alleen de schatting
 * terug. De schatting is eerlijk null zolang MODEL_PRICES (O2) leeg is.
 *
 * Model-keuze: bewust callProefModel met het opgegeven model op temperatuur 0, NIET callNiveau:
 * de terugval zou model A stiekem model B kunnen maken en dat corrumpeert de vergelijking. Dit is
 * de proefbank: hier wordt een kandidaat gescoord VOORDAT hij in de registratie
 * (lib/analysis/model-registratie.ts) komt.
 *
 * Configuratie (sinds de registratie): geef `niveau` (licht/midden/zwaar) en eventueel
 * `databeleid` en `redeneren` mee, dan draait de kandidaat zoals de registratie hem op dat niveau
 * zou draaien: dezelfde redeneerinstelling, dezelfde overgeslagen aanbieders en de redeneerruimte
 * bovenop maxTokens (proefInstelling in llm-router.ts). Zonder niveau draait hij op zijn eigen
 * standaard, en dan staat er een waarschuwing in het antwoord: zo'n score zegt niets over een wissel.
 *
 * Kosten: elke aanroep (ook de beoordelaar) gaat in llm_usage met sop_type eval en het bedrag dat
 * OpenRouter afrekende; de scorekaart rekent met datzelfde bedrag. Zo is het proefbudget op
 * werkelijke bedragen te volgen.
 */
import { NextRequest } from "next/server";
import { getSupabase, getOpenRouterKey } from "@/lib/analysis/helpers";
import { callProefModel, proefInstelling, type ProefKeuze } from "@/lib/analysis/llm-router";
import { LLMConfigFout } from "@/lib/analysis/openrouter-client";
import { recordUsage, usageUitRespons } from "@/lib/analysis/o2-targets-cost";
import { NIVEAUS, DATABELEIDEN, type Niveau, type Databeleid, type Inspanning, type Redeneren } from "@/lib/analysis/model-registratie";
import { replayFixtures, buildRunInputFromReplay, runJudge, filterFixturesForReplay, maakProefCallFn, type EvalFixtureRecord, type JudgeCallFn } from "@/lib/eval/replay-core";
import { buildScorecard, estimateEvalCost } from "@/lib/eval/scorecard";
import { DEFAULT_REQUIRED_SECTIONS } from "@/lib/eval/output-checks";
import { scoorTegenScenarios, kanalenVanSopType, cadansVanSopType } from "@/lib/eval/demo-scenarios";
import { isToetsKlantId } from "@/lib/demo/projectie-opruimen";
import { isEindtoetsKlantId } from "@/lib/eval/echte-testset";
import { rustigFoutAntwoord } from "@/lib/google-db/rustige-fout-server";

// Bewust GEEN maxDuration-export: de monthly route heeft die ook niet, en een replay van
// een volledige stappenreeks moet dezelfde platform-limieten volgen als de run zelf.

export async function POST(request: NextRequest) {
  const cronSecret = process.env.CRON_SECRET;
  if (!cronSecret) {
    return Response.json({ error: "CRON_SECRET is niet geconfigureerd; deze route weigert zonder secret (fail-closed, een eval-run kost geld)" }, { status: 503 });
  }
  if (request.headers.get("authorization") !== `Bearer ${cronSecret}`) {
    return Response.json({ error: "Unauthorized" }, { status: 401 });
  }

  const supabase = getSupabase();
  if (!supabase) return Response.json({ error: "Supabase niet geconfigureerd" }, { status: 500 });
  const apiKey = getOpenRouterKey();
  if (!apiKey) return Response.json({ error: "OpenRouter niet geconfigureerd" }, { status: 500 });

  let body: {
    fixture_set?: string; model?: string; judge_model?: string; benchmark?: string; confirm?: boolean;
    include_kinds?: Array<"step" | "checkpoint" | "repair">;
    niveau?: string; databeleid?: string;
    /** { effort: "none" | ... | "max" } of { budget: aantal tokens }. */
    redeneren?: { effort?: string; budget?: number };
    negeer?: string[];
  };
  try {
    body = await request.json();
  } catch {
    return Response.json({ error: "Verwacht JSON-body" }, { status: 400 });
  }
  const fixtureSet = typeof body.fixture_set === "string" ? body.fixture_set.trim() : "";
  const model = typeof body.model === "string" ? body.model.trim() : "";
  if (!fixtureSet || !model) {
    return Response.json({ error: "Verwacht: { fixture_set: string, model: string, judge_model?, benchmark?, confirm? }" }, { status: 400 });
  }
  // De toetsset (toets-NN) dient nooit om prompts of modellen af te stemmen; vastleggen weigert hem al,
  // dit houdt een set die er toch zou staan buiten de replay. Zie lib/eval/toetsset-google-week-data.ts.
  if (isToetsKlantId(fixtureSet.split(":")[0])) {
    return Response.json({ error: `"${fixtureSet}" hoort bij de toetsset; die wordt niet afgespeeld (hij dient nooit om prompts af te stemmen).` }, { status: 400 });
  }
  if (isEindtoetsKlantId(fixtureSet.split(":")[0])) {
    return Response.json({ error: `"${fixtureSet}" hoort bij de eindtoets van de echte testset; die wordt niet afgespeeld (hij dient nooit om prompts af te stemmen).` }, { status: 400 });
  }
  // De configuratie waarin de kandidaat gescoord wordt. Een fout hier is een fout in het verzoek.
  let proef: ProefKeuze;
  let proefBron: ReturnType<typeof proefInstelling>["bron"];
  try {
    proef = leesProefKeuze(model, body);
    proefBron = proefInstelling(proef).bron;
  } catch (e) {
    if (e instanceof LLMConfigFout || e instanceof TypeError) return Response.json({ error: e.message }, { status: 400 });
    throw e;
  }
  const waarschuwing = proefBron === "modelstandaard"
    ? "Gescoord zonder niveau: het model draaide op zijn eigen redeneerstandaard, niet in de configuratie van de registratie. Geef niveau (en voor een nieuwe kandidaat redeneren) mee voor een score die iets zegt over een wissel."
    : null;
  const wantsJudge = typeof body.judge_model === "string" && body.judge_model.trim().length > 0 && typeof body.benchmark === "string" && body.benchmark.trim().length > 0;

  const { data: fixtureRows, error: fixtureError } = await supabase
    .from("eval_fixtures")
    .select("step, payload")
    .eq("fixture_set", fixtureSet)
    .order("step", { ascending: true });
  if (fixtureError) return rustigFoutAntwoord("api/eval/replay (Fixtures laden faalde)", fixtureError);
  if (!fixtureRows || fixtureRows.length === 0) {
    return Response.json({ error: `Geen fixtures gevonden voor fixture_set "${fixtureSet}"; draai eerst een analyse met capture_fixtures: true` }, { status: 404 });
  }

  const allFixtures: EvalFixtureRecord[] = fixtureRows.map((row) => ({ step: row.step as number, payload: row.payload as EvalFixtureRecord["payload"] }));
  const includeKinds = Array.isArray(body.include_kinds) && body.include_kinds.length > 0 ? body.include_kinds : (["step"] as const);
  const { fixtures: playable, excluded, duplicateSteps } = filterFixturesForReplay(allFixtures, [...includeKinds]);
  if (playable.length === 0) {
    return Response.json({ error: `De fixture_set bevat geen speelbare fixtures van soort ${includeKinds.join(", ")} (${excluded} uitgesloten)` }, { status: 400 });
  }
  if (duplicateSteps.length > 0) {
    return Response.json({ error: `De fixture_set bevat duplicaten voor stap(pen) ${duplicateSteps.join(", ")}; dat maakt de vergelijking dubbelzinnig. Gebruik een verse fixture_set per capture-run.` }, { status: 400 });
  }

  const plannedCalls = playable.length + (wantsJudge ? 2 : 0);

  // De kosten-rem: zonder expliciete bevestiging draait er niets.
  if (body.confirm !== true) {
    const estimate = estimateEvalCost({ fixtureSets: 1, models: 1, callsPerRun: plannedCalls, avgCostPerCallEur: null });
    return Response.json({
      dry_run: true,
      fixture_set: fixtureSet,
      model,
      fixtures: playable.length,
      niveau: proef.niveau ?? null,
      configuratie: proefBron,
      waarschuwing,
      excluded_non_step: excluded,
      planned_calls: plannedCalls,
      estimated_cost_eur: estimate.estimatedCostEur,
      cost_note: estimate.note,
      instruction: "Stuur dezelfde body met confirm: true om de replay echt te draaien.",
    });
  }

  const sopType = playable[0]?.payload?.sopType ?? "monthly";
  const requiredSections = DEFAULT_REQUIRED_SECTIONS[sopType] ?? [];

  const { data: runRow, error: runInsertError } = await supabase
    .from("eval_runs")
    .insert({ fixture_set: fixtureSet, model, judge_model: wantsJudge ? body.judge_model : null, judge_prompt_version: null })
    .select("id")
    .single();
  if (runInsertError || !runRow) return rustigFoutAntwoord("api/eval/replay (eval_runs insert faalde)", runInsertError);
  const runId = runRow.id as number;

  const runKey = `eval-replay:${runId}`;
  const callFn = maakProefCallFn({
    call: (opts) => callProefModel(proef, opts),
    registreer: (rij) => recordUsage(supabase, rij),
    apiKey,
    runKey,
    label: `eval-replay-${model}`,
    maxTokens: (jsonMode) => (jsonMode ? 8192 : 4096),
  });

  try {
    const run = await replayFixtures({ fixtures: playable, model, callFn });

    for (const stepResult of run.stepResults) {
      const { error: outputError } = await supabase
        .from("eval_outputs")
        .insert({ eval_run_id: runId, step: stepResult.step, output: stepResult.output });
      if (outputError) console.warn(`[eval] eval_outputs insert faalde voor stap ${stepResult.step}: ${outputError.message}`);
    }

    // Een fixture-set van de demo-klant krijgt ook de scenarioscore: welke van S1 tot S20 de
    // replay terugvindt, welke hij mist en waar hij een valse bevinding geeft (lib/eval/demo-scenarios.ts).
    // Fixture-sets heten standaard "<klant>:<job>", dus het voorvoegsel zegt van welke klant de prompts zijn.
    const scorecard = {
      ...buildScorecard(buildRunInputFromReplay({ model, fixtureSet, run, requiredSections })),
      ...(fixtureSet.startsWith("demo-greentech:")
        ? { scenarios: scoorTegenScenarios(run.combinedDeliverable, { kanalen: kanalenVanSopType(sopType), cadans: cadansVanSopType(sopType) }) }
        : {}),
    };

    let judge: Awaited<ReturnType<typeof runJudge>> | null = null;
    if (wantsJudge) {
      const judgeCallFn: JudgeCallFn = async ({ system, user }) => {
        const response = await callProefModel(body.judge_model!.trim(), {
          apiKey,
          systemPrompt: system,
          userMessage: user,
          maxTokens: 4096,
          jsonMode: true,
          temperature: 0,
          label: "eval-judge",
        });
        await recordUsage(supabase, { runKey, sopType: "eval", stepLabel: "judge", callLabel: "eval-judge", ...usageUitRespons(response) });
        return { output: response.output };
      };
      judge = await runJudge({ callFn: judgeCallFn, deliverable: run.combinedDeliverable, benchmark: body.benchmark!.trim() });
    }

    await supabase
      .from("eval_runs")
      .update({
        finished_at: new Date().toISOString(),
        scorecard,
        judge_result: judge,
        judge_prompt_version: judge?.promptVersion ?? null,
      })
      .eq("id", runId);

    return Response.json({ run_id: runId, fixture_set: fixtureSet, model, niveau: proef.niveau ?? null, configuratie: proefBron, waarschuwing, scorecard, judge });
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e);
    await supabase.from("eval_runs").update({ finished_at: new Date().toISOString(), scorecard: { error: message } }).eq("id", runId);
    return rustigFoutAntwoord("api/eval/replay (Replay faalde)", e, 500, { extra: { run_id: runId } });
  }
}

const INSPANNINGEN: readonly Inspanning[] = ["none", "minimal", "low", "medium", "high", "xhigh", "max"];

/** Leest niveau, databeleid, redeneren en negeer uit het verzoek. Gooit een TypeError bij onzin. */
function leesProefKeuze(
  model: string,
  body: { niveau?: string; databeleid?: string; redeneren?: { effort?: string; budget?: number }; negeer?: string[] }
): ProefKeuze {
  const proef: ProefKeuze = { model };
  if (body.niveau !== undefined) {
    if (!NIVEAUS.includes(body.niveau as Niveau)) throw new TypeError(`niveau moet ${NIVEAUS.join(", ")} zijn`);
    proef.niveau = body.niveau as Niveau;
  }
  if (body.databeleid !== undefined) {
    if (!DATABELEIDEN.includes(body.databeleid as Databeleid)) throw new TypeError(`databeleid moet ${DATABELEIDEN.join(" of ")} zijn`);
    proef.beleid = body.databeleid as Databeleid;
  }
  if (body.redeneren !== undefined) {
    const r = body.redeneren;
    let redeneren: Redeneren;
    if (typeof r?.budget === "number" && Number.isInteger(r.budget) && r.budget > 0) redeneren = { soort: "budget", tokens: r.budget };
    else if (typeof r?.effort === "string" && INSPANNINGEN.includes(r.effort as Inspanning)) {
      // Dezelfde ruimte als de registratie voor die inspanning aanhoudt; none heeft er geen nodig.
      const reserve = r.effort === "none" ? 0 : r.effort === "max" || r.effort === "xhigh" ? 16000 : r.effort === "high" ? 8000 : 4000;
      redeneren = { soort: "inspanning", inspanning: r.effort as Inspanning, reserve };
    } else throw new TypeError(`redeneren moet { effort: ${INSPANNINGEN.join("|")} } of { budget: aantal tokens } zijn`);
    proef.redeneren = redeneren;
  }
  if (body.negeer !== undefined) {
    if (!Array.isArray(body.negeer) || !body.negeer.every((a) => typeof a === "string")) throw new TypeError("negeer moet een lijst aanbieders zijn");
    proef.negeer = body.negeer;
  }
  return proef;
}
