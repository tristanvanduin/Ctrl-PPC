// De consolidatie-checkpoint van de maandanalyse van Meta, LinkedIn en Microsoft is geschrapt.
// Hij kostte per run een aanroep op het middenniveau, zijn uitkomst werd nergens gelezen, en een
// mislukte JSON blokkeerde via AC-11 de hele maand. Deze test bewijst drie dingen:
//
//   1. Wat de klant krijgt hing er niet van af. finalizeChannelMonthlySynthesis (de echte functie
//      uit de route, met een nep-database die elke schrijfactie vastlegt) wordt twee keer gedraaid
//      op dezelfde stappen: in de oude configuratie (checkpoint gedraaid, 1 van 1, zijn uitvoer in
//      allSteps) en in de nieuwe (geen checkpoint, 0 van 0). Alles wat weggeschreven wordt (full,
//      structured_monthly_v2, quality_gate_monthly_v2, de bevindingen, aanbevelingen en taken) is
//      byte voor byte gelijk, op de tekst van AC-11 na. De uitvoer van de checkpoint komt in geen
//      enkele schrijfactie terug.
//   2. AC-11 slaagt met 0 van 0, en een mislukte checkpoint (oud: 0 van 1) blokkeerde de maand.
//   3. De route roept hem niet meer aan, en de Google-checkpoint staat er nog (die voedt stap 13).
//
// Draaien: tsx --tsconfig ./tsconfig.json lib/analysis/__kanaalcheckpoint_test.ts

import { readFileSync } from "node:fs";
import type { SupabaseClient } from "@supabase/supabase-js";
import { finalizeChannelMonthlySynthesis, curateMonthlyStructuredFindings } from "../../app/api/analysis/monthly/route";
import { canonicalizeFindings, clusterFindings } from "./canonicalize";
import { validateMonthlyAcceptance } from "./monthly-acceptance";
import type { ParsedStepOutput } from "./monthly-structured";
import type { StepResult } from "./helpers";
import type { StepValidationResult } from "./step-validator";
import type { ChannelAdapter } from "./channel-adapter";
import type { Finding } from "../schema/analysis-schema";
import { metaAdsAdapter } from "./adapters/meta-ads";
import { linkedinAdsAdapter } from "./adapters/linkedin-ads";
import { microsoftAdsAdapter } from "./adapters/microsoft-ads";
import { googleAdsAdapter } from "./adapters/google-ads";

let passed = 0, failed = 0;
function check(name: string, cond: boolean, detail = "") {
  if (cond) { passed++; console.log("  PASS  " + name); }
  else { failed++; console.log("  FAIL  " + name + "  " + detail); }
}

// ── Een nep-database die elke aanroep vastlegt ──────────────────────────────────
// Elke methode geeft dezelfde keten terug; await levert { data: [], error: null }. Zo loopt de
// echte code door zonder netwerk, en ligt elke schrijfactie met tabel en argumenten in `log`.
type Aanroep = { tabel: string; methode: string; args: unknown[] };
function nepDatabase() {
  const log: Aanroep[] = [];
  const from = (tabel: string) => {
    const keten: object = new Proxy({}, {
      get(_doel, prop) {
        if (prop === "then") {
          return (ok: (v: unknown) => unknown, fout: (e: unknown) => unknown) =>
            Promise.resolve({ data: [], error: null }).then(ok, fout);
        }
        return (...args: unknown[]) => { log.push({ tabel, methode: String(prop), args }); return keten; };
      },
    });
    return keten;
  };
  return { supabase: { from } as unknown as SupabaseClient, log };
}

// created_at is de klok van het moment van schrijven; de rest moet exact gelijk zijn.
function zonderKlok(log: Aanroep[]): string {
  return JSON.stringify(log, (k, v) => (k === "created_at" ? "<klok>" : v));
}

// ── Stappen zoals een kanaalmaandrun ze oplevert ───────────────────────────────
function bevinding(stap: number, o: Partial<Finding>): Finding {
  return {
    step: stap,
    issue_cluster: "creative_fatigue",
    entity_type: "campaign",
    entity_name: "Prospecting NL",
    metric: "CPA",
    current_value: 42,
    previous_value: 30,
    change_pct: 40,
    severity: "high",
    insight_type: "performance",
    is_seasonal: false,
    is_structural: true,
    cause: "Frequentie loopt op terwijl de CTR daalt",
    action_required: true,
    evidence_level: "deterministic",
    confidence: "high",
    benchmark_type: "previous_month",
    ...o,
  } as Finding;
}

function stappen(): ParsedStepOutput[] {
  const namen = ["Account en doelen", "Campagnes", "Creatives", "Doelgroepen", "Plaatsingen", "Budget en schaal"];
  const per: Array<Partial<Finding>[]> = [
    [{ issue_cluster: "volume_shortfall", entity_type: "account", entity_name: "Account", metric: "Conversies", current_value: 80, previous_value: 110, change_pct: -27 }],
    [{ issue_cluster: "creative_fatigue" }, { issue_cluster: "performance_winner", entity_name: "Retargeting NL", metric: "ROAS", current_value: 4.2, previous_value: 3.1, change_pct: 35, severity: "medium", action_required: false }],
    [{ issue_cluster: "creative_fatigue", entity_type: "creative", entity_name: "Video kas 15s", metric: "CTR", current_value: 0.6, previous_value: 1.1, change_pct: -45 }],
    [{ issue_cluster: "audience_overlap", entity_type: "audience", entity_name: "Lookalike 1%", metric: "Frequentie", current_value: 5.1, previous_value: 3.2, change_pct: 59 }],
    [{ issue_cluster: "placement_waste", entity_type: "placement", entity_name: "Audience Network", metric: "Kosten", current_value: 900, previous_value: 400, change_pct: 125 }],
    [{ issue_cluster: "budget_constraint", entity_name: "Retargeting NL", metric: "Budgetbenutting", current_value: 100, previous_value: 98, change_pct: 2, severity: "medium" }],
  ];
  return namen.map((naam, i) => ({
    stepNumber: i + 1,
    stepName: naam,
    narrative: `Analyse van ${naam.toLowerCase()} over de afgelopen dertien maanden.`,
    log_entries: [`${naam}: gecontroleerd tegen vorige maand en vorig jaar.`],
    findings: per[i].map((o) => bevinding(i + 1, o)),
    status: i === 1 ? "KRITIEK" : "NIET OP SCHEMA",
    actions: [{ actie: `Pas ${naam.toLowerCase()} aan op basis van de bevinding.`, campagne: "Prospecting NL", deadline: "deze_week", verwachte_impact: "Lagere CPA" }],
    step_conclusion: `${naam}: de CPA stijgt door creatieve vermoeidheid in Prospecting NL.`,
  }));
}

function stapResultaten(parsed: ParsedStepOutput[]): StepResult[] {
  return parsed.map((p) => ({ stepNumber: p.stepNumber, stepName: p.stepName, output: JSON.stringify(p), model: "stapmodel", tokensUsed: 1000, saved: true, latencyMs: 1, retries: 0 }));
}

const validaties = (parsed: ParsedStepOutput[]): StepValidationResult[] =>
  parsed.map((p) => ({ stepNumber: p.stepNumber, valid: true, warnings: [], errors: [] }));

// Een checkpoint-uitvoer zoals de route hem vroeger in allSteps zette (stapnummer 200), met een
// merkteken dat nergens anders voorkomt.
const MERKTEKEN = "CHECKPOINT-UITVOER-7f3a";
function checkpointStap(naam: string): StepResult {
  return {
    stepNumber: 200, stepName: naam,
    output: JSON.stringify({ consolidated_findings: [{ finding: MERKTEKEN }], primary_thread: MERKTEKEN, running_context: MERKTEKEN }),
    model: "middenmodel", tokensUsed: 5000, saved: true, latencyMs: 1, retries: 0,
  };
}

async function draai(adapter: ChannelAdapter, opts: { checkpoint: "geen" | "geslaagd" | "mislukt" }) {
  const { supabase, log } = nepDatabase();
  const parsed = stappen();
  const allSteps = stapResultaten(parsed);
  // Oude configuratie: de adapter verwachtte 1 checkpoint en zijn stap stond achteraan in allSteps.
  const oudeAdapter: ChannelAdapter = { ...adapter, expectedCheckpointCount: 1 };
  if (opts.checkpoint !== "geen") allSteps.push(checkpointStap(`Checkpoint ${adapter.channel}`));
  const canonical = canonicalizeFindings(parsed.flatMap((s) => s.findings), {}, {
    entityAliases: adapter.entityAliases, metricAliases: adapter.metricAliases, validClusters: adapter.issueClusters,
  });
  const curatedFindings = curateMonthlyStructuredFindings(canonical.findings);
  const resultaat = await finalizeChannelMonthlySynthesis({
    supabase,
    adapter: opts.checkpoint === "geen" ? adapter : oudeAdapter,
    clientId: "test-klant", periodStart: "2025-11-01", periodEnd: "2026-11-30", analysisDate: "2026-12-06",
    parsedSteps: parsed, allSteps, canonical, curatedFindings, curatedClusters: clusterFindings(curatedFindings),
    conclusionText: parsed[parsed.length - 1].step_conclusion,
    stepValidations: validaties(parsed),
    // Precies zoals de route het vroeger meegaf; de nieuwe kanaalpaden geven niets mee (dus 0).
    ...(opts.checkpoint === "geen" ? {} : { checkpointsRun: opts.checkpoint === "geslaagd" ? 1 : 0 }),
  });
  return { resultaat, log };
}

const secties = (log: Aanroep[]) => log
  .filter((a) => a.tabel === "sop_analysis_output" && a.methode === "upsert")
  .map((a) => a.args[0] as { section: string; output: string });

async function main() {
  console.log("De adapters");
  for (const a of [metaAdsAdapter, linkedinAdsAdapter, microsoftAdsAdapter]) {
    check(`${a.channel}: verwacht geen checkpoint`, a.expectedCheckpointCount === 0, String(a.expectedCheckpointCount));
  }
  check("google_ads: verwacht nog steeds zijn checkpoint (C, voedt stap 13)", googleAdsAdapter.expectedCheckpointCount === 1, String(googleAdsAdapter.expectedCheckpointCount));

  for (const adapter of [metaAdsAdapter, linkedinAdsAdapter, microsoftAdsAdapter]) {
    console.log(`\n${adapter.channel}: met en zonder checkpoint`);
    const oud = await draai(adapter, { checkpoint: "geslaagd" });
    const nieuw = await draai(adapter, { checkpoint: "geen" });

    check("oud en nieuw komen allebei door de poort", !oud.resultaat.geblokkeerd && !nieuw.resultaat.geblokkeerd,
      JSON.stringify([oud.resultaat.qualityGate.blocking_reasons, nieuw.resultaat.qualityGate.blocking_reasons]));
    const s = secties(nieuw.log).map((r) => r.section);
    check("de deliverable wordt weggeschreven (full, structured_monthly_v2, poort)", ["quality_gate_monthly_v2", "full", "structured_monthly_v2"].every((x) => s.includes(x)), s.join(","));

    const full = (log: Aanroep[]) => secties(log).find((r) => r.section === "full")?.output;
    check("full: byte voor byte gelijk", full(oud.log) !== undefined && full(oud.log) === full(nieuw.log));

    const structured = (log: Aanroep[]) => JSON.parse(secties(log).find((r) => r.section === "structured_monthly_v2")!.output) as Record<string, unknown>;
    const zonderAcceptatie = (o: Record<string, unknown>) => JSON.stringify({ ...o, acceptance: null, quality_gate: null });
    check("structured_monthly_v2: byte voor byte gelijk buiten de acceptatie", zonderAcceptatie(structured(oud.log)) === zonderAcceptatie(structured(nieuw.log)));
    check("structured_monthly_v2: dezelfde bevindingen", JSON.stringify(structured(oud.log).findings) === JSON.stringify(structured(nieuw.log).findings)
      && JSON.stringify(structured(oud.log).display_findings) === JSON.stringify(structured(nieuw.log).display_findings));

    const schrijf = (log: Aanroep[], tabel: string) => zonderKlok(log.filter((a) => a.tabel === tabel));
    for (const tabel of ["sop_insights", "sop_recommendations", "sop_tasks"]) {
      check(`${tabel}: dezelfde schrijfacties`, schrijf(oud.log, tabel) === schrijf(nieuw.log, tabel));
    }
    check("er worden wel bevindingen weggeschreven (anders zegt de vergelijking niets)", nieuw.log.some((a) => a.tabel === "sop_insights" && a.methode === "insert"));

    // De hele schrijflog: het enige verschil mag de tekst van AC-11 zijn.
    const ac = (r: typeof oud.resultaat) => r.acceptanceReport.criteria.find((c) => c.id === "AC-11")!;
    const oudAc11 = JSON.stringify(ac(oud.resultaat));
    const nieuwAc11 = JSON.stringify(ac(nieuw.resultaat));
    // AC-11 staat zowel los als binnen een opgeslagen JSON-tekst (dan met escapes) in de log.
    const vervang = (t: string, van: string, naar: string) => t.split(van).join(naar);
    const esc = (t: string) => JSON.stringify(t).slice(1, -1);
    const oudGenormaliseerd = vervang(vervang(zonderKlok(oud.log), esc(oudAc11), esc(nieuwAc11)), oudAc11, nieuwAc11);
    check("AC-11 verschilt echt tussen oud en nieuw (anders zegt de vervanging niets)", oudAc11 !== nieuwAc11 && zonderKlok(oud.log).includes(esc(oudAc11)));
    check("de hele schrijflog is gelijk, op AC-11 na", oudGenormaliseerd === zonderKlok(nieuw.log));
    check("de uitvoer van de checkpoint komt in geen enkele schrijfactie terug", !zonderKlok(oud.log).includes(MERKTEKEN));
    check("de poortuitslag is gelijk", oud.resultaat.qualityGate.passed === nieuw.resultaat.qualityGate.passed
      && oud.resultaat.qualityGate.state === nieuw.resultaat.qualityGate.state
      && oud.resultaat.acceptanceReport.passed === nieuw.resultaat.acceptanceReport.passed);

    check("AC-11 slaagt met 0 van 0", ac(nieuw.resultaat).passed === true && ac(nieuw.resultaat).detail === "0/0 checkpoints", nieuwAc11);
    check("AC-11 zegt dat er geen checkpoint voorzien is, niet dat er 0 uitgevoerd zijn", ac(nieuw.resultaat).label === "Geen checkpoint voorzien", ac(nieuw.resultaat).label);

    const mislukt = await draai(adapter, { checkpoint: "mislukt" });
    check("oud: een mislukte checkpoint blokkeerde de hele maand", mislukt.resultaat.geblokkeerd === true
      && !secties(mislukt.log).some((r) => r.section === "full"));
  }

  console.log("\nAC-11 los");
  {
    const basis = { narrativeSteps: [], recommendations: [], tasks: [], coverage: [], findings: [], stepCount: 0 };
    const nul = validateMonthlyAcceptance({ ...basis, checkpointsRun: 0, expectedCheckpointCount: 0 }).criteria.find((c) => c.id === "AC-11")!;
    check("0 van 0 slaagt", nul.passed && nul.detail === "0/0 checkpoints");
    const google = validateMonthlyAcceptance({ ...basis, checkpointsRun: 0, expectedCheckpointCount: 1 }).criteria.find((c) => c.id === "AC-11")!;
    check("Google: 0 van 1 faalt nog steeds", !google.passed && google.label === "1 checkpoints uitgevoerd");
    const teveel = validateMonthlyAcceptance({ ...basis, checkpointsRun: 1, expectedCheckpointCount: 0 }).criteria.find((c) => c.id === "AC-11")!;
    check("een kanaal dat toch een checkpoint draait, valt op (1 van 0 faalt)", !teveel.passed);
  }

  console.log("\nDe route");
  {
    const bron = readFileSync(new URL("../../app/api/analysis/monthly/route.ts", import.meta.url), "utf8");
    const code = bron.replace(/\/\/[^\n]*/g, "");
    check("geen runChannelCheckpoint meer", !/runChannelCheckpoint/.test(code));
    for (const naam of ["Checkpoint Meta", "Checkpoint LinkedIn", "Checkpoint Microsoft"]) {
      check(`geen "${naam}" meer`, !code.includes(naam));
    }
    check("de kanaalpaden geven geen checkpointsRun mee", !/checkpointsRun:\s*\w+CheckpointsRun/.test(code));
    check("de Google-checkpoints staan er nog (runCheckpoint, Checkpoint C)", /async function runCheckpoint\(|const runCheckpoint = /.test(code) && code.includes("\"Checkpoint C\""));
  }

  console.log(`\n${passed} geslaagd, ${failed} mislukt`);
  if (failed > 0) process.exit(1);
}

main().catch((e) => { console.error(e); process.exit(1); });
