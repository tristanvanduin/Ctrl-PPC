// Vastleggen voor de proefbank (lib/eval/vastlegging.ts): de VOLLEDIGE aanroep, alleen voor demo-klanten.
//
// Waarom: tot nu toe legde alleen de maandroute vast, met alleen de prompts. Schema, maxTokens,
// niveau en de invoer van de productiecontroles ontbraken, dus een afgespeelde stap was een andere
// aanroep dan die in productie; herstelpogingen kwamen als gewone stap in de set (dubbele stappen);
// en een echte klant kon met capture_fixtures zijn hele prompt in eval_fixtures krijgen.
//
// Geen netwerk (nep-fetch), geen database (FakeSupabase). Draaien: tsx lib/eval/__vastlegging_test.ts

import { readFileSync } from "node:fs";
import { FakeSupabase } from "../decision/__fake_supabase";
import { runStep } from "../analysis/helpers";
import { niveauInstelling } from "../analysis/model-registratie";
import { runCrossChannelSynthesis, SYNTHESE_FIXTURE_STAP } from "../analysis/cross-channel-synthesis";
import type { OpenRouterResponse } from "../analysis/openrouter-client";
import {
  FIXTURE_VERSIE, magVastleggen, maandstapControle, metVastlegging, vastleggingUitVerzoek, legAanroepVast, type VastgelegdeAanroep,
} from "./vastlegging";

let passed = 0, failed = 0;
const check = (name: string, cond: boolean, detail = "") => {
  if (cond) { passed++; console.log(`  PASS  ${name}`); }
  else { failed++; console.log(`  FAIL  ${name}  ${detail}`); }
};

process.env.LLM_BASE_URL = "https://openrouter.ai/api/v1";
delete process.env.LLM_DATABELEID;

let fetchAanroepen = 0;
global.fetch = (async () => {
  fetchAanroepen += 1;
  return {
    ok: true, status: 200,
    json: async () => ({ id: "x", model: "nep/antwoord-1", choices: [{ message: { content: '{"ok":true}' }, finish_reason: "stop" }], usage: { prompt_tokens: 10, completion_tokens: 5, total_tokens: 15, cost: 0.001 } }),
    text: async () => "",
  };
}) as unknown as typeof fetch;

const SCHEMA = { name: "monthly_step_output", schema: { type: "object", properties: { ok: { type: "boolean" } } } };
const stap = (sb: FakeSupabase, clientId: string, extra: Partial<Parameters<typeof runStep>[0]> = {}) => runStep({
  supabase: sb as never, apiKey: "test", clientId, sopType: "monthly", systemPrompt: "SYS", userMessage: "BERICHT",
  periodStart: "2026-10-01", periodEnd: "2026-10-31", stepNumber: 4, stepName: "Bieden", jsonMode: true,
  maxTokens: 5000, jsonSchema: SCHEMA, runKey: "job-1", niveau: "midden", ...extra,
});
const fixtures = (sb: FakeSupabase) => (sb.tables["eval_fixtures"] ?? []) as Array<{ fixture_set: string; run_key: string; step: number; payload: VastgelegdeAanroep }>;

async function main() {
  console.log("\n1. runStep legt de volledige aanroep vast");
  {
    const sb = new FakeSupabase();
    const controle = maandstapControle({
      parseStap: 4, kanaal: "google_ads", kanaalregels: true, vorigeConclusie: "vorige", beschikbaarheid: null,
      canoniek: new Map([["account::cost", 1200]]), liveTermen: ["kas"], herstel: { basis: "BER", userMessage: "BERICHT", context: "ctx" },
    });
    await stap(sb, "demo-greentech", { evalCapture: { fixtureSet: "demo-greentech:job-1" }, evalControle: controle });
    const f = fixtures(sb);
    check("één fixture", f.length === 1, String(f.length));
    const p = f[0]?.payload;
    const hoofd = niveauInstelling("midden", "safety_retention").hoofd;
    check("versie 2", p?.versie === FIXTURE_VERSIE);
    check("het strikte schema staat erin", JSON.stringify(p?.jsonSchema) === JSON.stringify(SCHEMA));
    check("maxTokens zoals de aanroeper hem gaf", p?.maxTokens === 5000);
    check("niveau en databeleid", p?.niveau === "midden" && p?.databeleid === "safety_retention", `${p?.niveau} ${p?.databeleid}`);
    check("het hoofdmodel met zijn redeneerinstelling (de nulmeting)", p?.model === hoofd.model && JSON.stringify(p?.redeneren) === JSON.stringify(hoofd.redeneren));
    check("de klant en het label", p?.clientId === "demo-greentech" && p?.label === "monthly-step-4-bieden", p?.label);
    check("de controle-invoer gaat mee (canoniek als paren, herstelbasis als lengte)",
      p?.controle?.soort === "maandstap" && JSON.stringify(p.controle.canoniek) === '[["account::cost",1200]]' && p.controle.herstel?.basisLengte === 3,
      JSON.stringify(p?.controle));
    check("soort stap", p?.kind === "step");
  }

  console.log("\n2. Alleen demo-klanten");
  {
    const sb = new FakeSupabase();
    const voor = fetchAanroepen;
    await stap(sb, "klant-echt-bv", { evalCapture: { fixtureSet: "x:1" } });
    check("geen fixture voor een echte klant, ook niet als de route het doorliet", fixtures(sb).length === 0);
    check("de analyse zelf draait gewoon door", fetchAanroepen === voor + 1);
    check("magVastleggen: GreenTech, geo-kloon-voorvoegsel, demo-*", magVastleggen("demo-greentech") && magVastleggen("gads-demo-greentech") && magVastleggen("demo-test") && !magVastleggen("klant-echt-bv"));
    check("magVastleggen: nooit een account van de toetsset", !magVastleggen("toets-01") && !magVastleggen("toets-14"));
    check("vastleggingUitVerzoek: een toets-account geeft een fout", vastleggingUitVerzoek({ capture_fixtures: true }, "toets-03", "job").fout !== null);
    const echt = vastleggingUitVerzoek({ capture_fixtures: true }, "klant-echt-bv", "j");
    check("het verzoek voor een echte klant geeft een fout (de route maakt er een 400 van)", echt.vastlegging === null && /alleen voor een demo-klant/.test(echt.fout ?? ""));
    const demo = vastleggingUitVerzoek({ capture_fixtures: true }, "demo-greentech", "j9");
    check("demo: standaardnaam <klant>:<job>", demo.vastlegging?.fixtureSet === "demo-greentech:j9" && demo.fout === null);
    check("zonder capture_fixtures: niets", vastleggingUitVerzoek({}, "demo-greentech", "j").vastlegging === null);
    const ok = await legAanroepVast(sb as never, { fixtureSet: "x" }, { runKey: "r", step: 1, payload: { clientId: "klant-echt-bv" } as never });
    check("legAanroepVast weigert zelf ook een echte klant", ok === false && fixtures(sb).length === 0);
  }

  console.log("\n3. De vastlegging om een hele run (weekly/biweekly)");
  {
    const sb = new FakeSupabase();
    await metVastlegging({ fixtureSet: "demo-greentech:w1" }, () => stap(sb, "demo-greentech", { sopType: "weekly", stepNumber: 1 }));
    check("runStep zonder evalCapture legt vast binnen metVastlegging", fixtures(sb).length === 1 && fixtures(sb)[0].fixture_set === "demo-greentech:w1");
    await stap(sb, "demo-greentech", { sopType: "weekly", stepNumber: 2 });
    check("en daarbuiten niet", fixtures(sb).length === 1);
    await metVastlegging(null, () => stap(sb, "demo-greentech", { sopType: "weekly", stepNumber: 3 }));
    check("metVastlegging(null) legt niets vast", fixtures(sb).length === 1);
  }

  console.log("\n4. De routes: herstel als repair, controle bij elke maandstap, capture in weekly/biweekly/synthese");
  {
    const zonder = (s: string) => s.replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:"'`])\/\/.*$/gm, "$1");
    const maand = zonder(readFileSync("app/api/analysis/monthly/route.ts", "utf8"));
    // Elke runStep-aanroep als object (tot de sluitende "});" op dezelfde inspringing).
    const aanroepen = [...maand.matchAll(/await runStep\(\{([\s\S]*?)\n\s*\}\);|await runStep\(\{([^\n]*)\}\);/g)].map((m) => m[1] ?? m[2]);
    const herstel = aanroepen.filter((a) => /userMessage:\s*repairMessage/.test(a));
    check("de maandroute heeft herstelaanroepen", herstel.length >= 5, String(herstel.length));
    check("elke herstelaanroep is evalKind repair (anders een dubbele stap in de set)", herstel.every((a) => /evalKind:\s*"repair"/.test(a)), herstel.filter((a) => !/evalKind/.test(a)).join(" || ").slice(0, 300));
    const hoofdstappen = aanroepen.filter((a) => !/evalKind/.test(a));
    check("elke maandstap draagt zijn controle mee", hoofdstappen.length >= 6 && hoofdstappen.every((a) => /evalControle:\s*maandstapControle/.test(a)), `${hoofdstappen.length}: ${hoofdstappen.filter((a) => !/evalControle/.test(a)).map((a) => a.slice(0, 80)).join(" || ")}`);
    check("de maandroute weigert vastleggen voor een echte klant", /vastleggingUitVerzoek\(body, clientId, jobId\)/.test(maand) && /if \(vastlegFout\) return Response\.json/.test(maand));
    for (const f of ["app/api/analysis/weekly/route.ts", "app/api/analysis/biweekly/route.ts", "app/api/analysis/cross-channel-synthesis/route.ts"]) {
      const code = zonder(readFileSync(f, "utf8"));
      check(`${f}: capture_fixtures via vastleggingUitVerzoek en metVastlegging`, /vastleggingUitVerzoek\(/.test(code) && /metVastlegging\(vastlegging,/.test(code) && /if \(vastlegFout\) return Response\.json/.test(code));
    }
    const extractie = zonder(readFileSync("lib/analysis/extract-structured.ts", "utf8"));
    check("de extractie legt de brondata vast bij beide stappen",
      /soort: "extractie_bevindingen", bronFeiten/.test(extractie) && /soort: "extractie_aanbevelingen", bronFeiten: bronFeiten \?\? null, bevindingen: findings/.test(extractie));
  }

  console.log("\n5. De slotsynthese legt vast met de grond van de cijferpoort");
  {
    const sb = new FakeSupabase();
    const rij = (sopType: string, datum: string, thread: string) => ({
      client_id: "demo-greentech", sop_type: sopType, section: "structured_monthly_v2", analysis_date: datum,
      output: JSON.stringify({ final_sop: { primary_thread: thread, root_cause: "oorzaak", recommendations: [{ handeling: "verhoog tCPA" }] }, executive_markdown: `# ${thread}` }),
    });
    sb.seed("sop_analysis_output", [rij("monthly", "2026-08-30", "CPA loopt op naar €42"), rij("meta_monthly", "2026-08-29", "Frequency te hoog")]);
    const callFn = async (): Promise<OpenRouterResponse> => ({
      output: JSON.stringify({ headline: "Kop", narrative: "De CPA van €42.", contradictions: [], synthesized_actions: [], markdown: "# Kop" }),
      model: "nep", tokensUsed: 1, promptTokens: 1, completionTokens: 1, latencyMs: 1, retries: 0, cachedPromptTokens: 0, parseStatus: "ok", kostenUsd: 0, aanbieder: null,
    });
    await metVastlegging({ fixtureSet: "demo-greentech:synthese" }, () => runCrossChannelSynthesis({
      supabase: sb as never, apiKey: "x", clientId: "demo-greentech", beschikbareKanalen: ["google", "meta"],
      analysisDate: "2026-09-01", periodStart: "2026-08-01", periodEnd: "2026-08-31", callFn,
    }));
    const f = fixtures(sb);
    check("één fixture, op het eigen stapnummer", f.length === 1 && f[0].step === SYNTHESE_FIXTURE_STAP, JSON.stringify(f.map((x) => x.step)));
    const c = f[0]?.payload.controle;
    check("controle synthese met kanalen en toegestane cijfers", c?.soort === "synthese" && c.kanalen.length === 2 && c.toegestaan.includes(42), JSON.stringify(c));
    check("niveau zwaar, maxTokens en label", f[0]?.payload.niveau === "zwaar" && f[0]?.payload.maxTokens === 2000 && f[0]?.payload.label === "cross-channel-synthesis-demo-greentech");
  }

  console.log(`\nRESULTAAT: ${passed} geslaagd, ${failed} gefaald\n`);
  if (failed > 0) process.exit(1);
}

main().catch((e) => { console.error(e); process.exit(1); });
