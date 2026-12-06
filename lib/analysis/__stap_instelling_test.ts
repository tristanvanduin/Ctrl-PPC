// De stapinstelling van de extractie (STAP_OVERRIDES in model-registratie.ts, voorstel 8): STANDAARD
// UIT, alleen aan met EXTRACTIE_LAAG, alleen onder safety_retention, en dan verandert alleen de
// redeneerinspanning van het hoofdmodel van midden, niet het model, niet de terugval en niet de ruimte.
//
// Waarom deze test: de besparing mag productie niet stil veranderen. Een typefout in de schakelaar,
// een override die per ongeluk een ander model kiest, of een override die onder strikt meeloopt, zou
// zonder meting de extractie van elke klant raken.
//
// Geen netwerk (nep-fetch), geen database (FakeSupabase), geen kosten.
// Draaien: tsx lib/analysis/__stap_instelling_test.ts

import { readFileSync } from "node:fs";
import { execSync } from "node:child_process";
import { FakeSupabase } from "../decision/__fake_supabase";
import { callNiveau, type StapInstelling } from "./llm-router";
import { runStep } from "./helpers";
import {
  DATABELEIDEN, EXTRACTIE_LAAG_ENV, NIVEAUS, STAP_INSTELLINGEN, STAP_OVERRIDES, alleModellen, leesExtractieLaag,
  niveauInstelling, niveauKeten, redeneerruimte, stapKeten,
} from "./model-registratie";
import { laadFixturesUitDb } from "../eval/proefbank";

let passed = 0, failed = 0;
const check = (name: string, cond: boolean, detail = "") => {
  if (cond) { passed++; console.log(`  PASS  ${name}`); }
  else { failed++; console.log(`  FAIL  ${name}  ${detail}`); }
};

process.env.LLM_BASE_URL = "https://openrouter.ai/api/v1";
delete process.env.LLM_DATABELEID;
delete process.env[EXTRACTIE_LAAG_ENV];

const bodies: Array<Record<string, unknown>> = [];
let faalModel: string | null = null;
global.fetch = (async (_url: string, init: { body: string }) => {
  const body = JSON.parse(init.body) as Record<string, unknown>;
  bodies.push(body);
  if (faalModel && body.model === faalModel) {
    return { ok: false, status: 400, json: async () => ({}), text: async () => "bad request voor de test" };
  }
  return {
    ok: true, status: 200,
    json: async () => ({ id: "x", model: String(body.model), choices: [{ message: { content: '{"ok":true}' }, finish_reason: "stop" }], usage: { prompt_tokens: 10, completion_tokens: 5, total_tokens: 15, cost: 0.0001 } }),
    text: async () => "",
  };
}) as unknown as typeof fetch;

const canon = (x: unknown): string => JSON.stringify(x, (_k, v) => (v && typeof v === "object" && !Array.isArray(v) ? Object.fromEntries(Object.entries(v).sort(([a], [b]) => a.localeCompare(b))) : v));

async function body(stap: StapInstelling | undefined): Promise<Record<string, unknown>> {
  bodies.length = 0;
  await callNiveau("midden", { apiKey: "k", systemPrompt: "S", userMessage: "U", jsonMode: true, maxTokens: 16000, label: "weekly-step-4-findings-extractie", ...(stap ? { stapInstelling: stap } : {}) });
  return bodies[0];
}
const inspanning = (b: Record<string, unknown>) => (b.reasoning as { effort?: string } | undefined)?.effort;

async function main() {
  console.log("\n1. De schakelaar: standaard uit, een typefout is uit");
  {
    check("leeg: niets aan", leesExtractieLaag({}).aan.length === 0 && leesExtractieLaag({}).onleesbaar === null);
    check("uit: niets aan", leesExtractieLaag({ [EXTRACTIE_LAAG_ENV]: "uit" }).aan.length === 0);
    check("bevindingen: alleen de bevindingen", canon(leesExtractieLaag({ [EXTRACTIE_LAAG_ENV]: "bevindingen" }).aan) === canon(["extractie_bevindingen"]));
    check("aan en beide: beide extractiestappen", canon(leesExtractieLaag({ [EXTRACTIE_LAAG_ENV]: "aan" }).aan) === canon(STAP_INSTELLINGEN) && canon(leesExtractieLaag({ [EXTRACTIE_LAAG_ENV]: " Beide " }).aan) === canon(STAP_INSTELLINGEN));
    const typo = leesExtractieLaag({ [EXTRACTIE_LAAG_ENV]: "aaan" });
    check("typefout: niets aan, en gemeld als onleesbaar", typo.aan.length === 0 && typo.onleesbaar === "aaan");
    check("de schakelaar heet niet naar een model (de registratietest weigert *MODEL in een env-naam)", !/MODEL/.test(EXTRACTIE_LAAG_ENV));
  }

  console.log("\n2. De override kiest geen model: alleen een andere inspanning van het hoofdmodel van zijn niveau");
  {
    for (const beleid of DATABELEIDEN) {
      for (const [stap, o] of Object.entries(STAP_OVERRIDES[beleid])) {
        if (!o) continue;
        const hoofd = niveauInstelling(o.niveau, beleid).hoofd;
        check(`${beleid}/${stap}: zelfde model als het hoofdmodel van ${o.niveau}`, o.hoofd.model === hoofd.model);
        check(`${beleid}/${stap}: zelfde overgeslagen aanbieders`, canon(o.hoofd.negeer ?? []) === canon(hoofd.negeer ?? []));
        check(`${beleid}/${stap}: een lagere inspanning, niet dezelfde`, o.hoofd.redeneren.soort === "inspanning" && hoofd.redeneren.soort === "inspanning" && o.hoofd.redeneren.inspanning !== hoofd.redeneren.inspanning, canon(o.hoofd.redeneren));
        check(`${beleid}/${stap}: dezelfde redeneerruimte (de proef meet de inspanning, niet een krappere ruimte)`, redeneerruimte(o.hoofd) === redeneerruimte(hoofd));
        const { keten, override } = stapKeten(o.niveau, beleid, stap as StapInstelling, STAP_INSTELLINGEN);
        check(`${beleid}/${stap}: aan geeft de override met de terugval van het niveau`, override && keten[0] === o.hoofd && keten[1] === niveauKeten(o.niveau, beleid)[1]);
        for (const ander of NIVEAUS.filter((n) => n !== o.niveau)) {
          check(`${beleid}/${stap}: op ${ander} geen override`, !stapKeten(ander, beleid, stap as StapInstelling, STAP_INSTELLINGEN).override);
        }
        check(`${beleid}/${stap}: uit geeft de keten van het niveau`, !stapKeten(o.niveau, beleid, stap as StapInstelling, []).override);
      }
    }
    check("onder strikt staat geen override (daar draait midden op een ander model; niets gemeten)", Object.keys(STAP_OVERRIDES.strikt).length === 0);
    check("onder safety_retention staan beide extractiestappen", STAP_INSTELLINGEN.every((s) => STAP_OVERRIDES.safety_retention[s]));
    check("de modellen van de overrides staan in alleModellen (en dus tegen de ZDR-momentopname getoetst)", Object.values(STAP_OVERRIDES.safety_retention).every((o) => o && alleModellen().includes(o.hoofd.model)));
  }

  console.log("\n3. De aanroep: zonder schakelaar byte voor byte als vandaag");
  {
    delete process.env[EXTRACTIE_LAAG_ENV];
    const zonder = await body(undefined);
    const bev = await body("extractie_bevindingen");
    const aanb = await body("extractie_aanbevelingen");
    check("uit: de body met stapInstelling is gelijk aan die zonder", canon(bev) === canon(zonder) && canon(aanb) === canon(zonder), `\n    ${canon(zonder)}\n    ${canon(bev)}`);
    check("uit: inspanning medium (het huidige middenniveau)", inspanning(zonder) === "medium", String(inspanning(zonder)));
    check("stapInstelling gaat niet mee naar OpenRouter", !("stapInstelling" in bev) && !JSON.stringify(bev).includes("extractie_"));

    process.env[EXTRACTIE_LAAG_ENV] = "bevindingen";
    const bevLaag = await body("extractie_bevindingen");
    const aanbNog = await body("extractie_aanbevelingen");
    const anderStap = await body(undefined);
    check("bevindingen: de bevindingen op low", inspanning(bevLaag) === "low", String(inspanning(bevLaag)));
    check("bevindingen: zelfde model en zelfde max_tokens als vandaag", bevLaag.model === zonder.model && bevLaag.max_tokens === zonder.max_tokens, `${bevLaag.model} ${bevLaag.max_tokens} ${zonder.max_tokens}`);
    check("bevindingen: alleen het redeneren verschilt", canon({ ...bevLaag, reasoning: null }) === canon({ ...zonder, reasoning: null }));
    check("bevindingen: de aanbevelingen blijven op medium", inspanning(aanbNog) === "medium");
    check("bevindingen: een stap zonder stapInstelling blijft op medium", inspanning(anderStap) === "medium");

    process.env[EXTRACTIE_LAAG_ENV] = "aan";
    check("aan: beide extractiestappen op low", inspanning(await body("extractie_bevindingen")) === "low" && inspanning(await body("extractie_aanbevelingen")) === "low");

    process.env[EXTRACTIE_LAAG_ENV] = "aaan";
    check("typefout: medium, zoals vandaag", inspanning(await body("extractie_bevindingen")) === "medium");

    process.env[EXTRACTIE_LAAG_ENV] = "aan";
    process.env.LLM_DATABELEID = "strikt";
    const striktZonder = await (async () => { delete process.env[EXTRACTIE_LAAG_ENV]; return body(undefined); })();
    process.env[EXTRACTIE_LAAG_ENV] = "aan";
    const striktAan = await body("extractie_bevindingen");
    check("strikt met de schakelaar aan: dezelfde body als strikt zonder (geen override onder strikt)", canon(striktAan) === canon(striktZonder), `\n    ${canon(striktZonder)}\n    ${canon(striktAan)}`);
    delete process.env.LLM_DATABELEID;

    // De terugval blijft die van midden: faalt het hoofdmodel, dan draait de terugval van het niveau.
    faalModel = niveauInstelling("midden", "safety_retention").hoofd.model;
    bodies.length = 0;
    const r = await callNiveau("midden", { apiKey: "k", systemPrompt: "S", userMessage: "U", jsonMode: true, maxTokens: 16000, label: "t", stapInstelling: "extractie_bevindingen" });
    faalModel = null;
    const terugval = niveauInstelling("midden", "safety_retention").terugval;
    check("aan, hoofdmodel faalt: de terugval van midden, met zijn eigen redeneerinstelling", r.model === terugval.model && bodies.at(-1)?.model === terugval.model && canon(bodies.at(-1)?.reasoning) === canon({ effort: (terugval.redeneren as { inspanning: string }).inspanning }), `${r.model} ${canon(bodies.at(-1)?.reasoning)}`);
    delete process.env[EXTRACTIE_LAAG_ENV];
  }

  console.log("\n4. De vastlegging zegt wat er werkelijk draaide (de nulmeting van de proefbank)");
  {
    const stap = async (sb: FakeSupabase, n: number) => runStep({
      supabase: sb as never, apiKey: "k", clientId: "demo-greentech", sopType: "weekly", systemPrompt: "S", userMessage: "U",
      periodStart: "2026-11-01", periodEnd: "2026-11-30", stepNumber: n, stepName: "Findings Extractie", jsonMode: true, maxTokens: 16000,
      runKey: `job-${n}`, niveau: "midden", stapInstelling: "extractie_bevindingen", evalCapture: { fixtureSet: `demo-greentech:job-${n}` },
      evalControle: { soort: "extractie_bevindingen", bronFeiten: null },
    });
    const sbUit = new FakeSupabase();
    await stap(sbUit, 4);
    process.env[EXTRACTIE_LAAG_ENV] = "bevindingen";
    const sbAan = new FakeSupabase();
    await stap(sbAan, 4);
    delete process.env[EXTRACTIE_LAAG_ENV];
    const uit = (await laadFixturesUitDb(sbUit as never, ["demo-greentech:job-4"])).fixtures[0]?.payload;
    const aan = (await laadFixturesUitDb(sbAan as never, ["demo-greentech:job-4"])).fixtures[0]?.payload;
    check("uit: vastgelegd op medium", uit?.redeneren.soort === "inspanning" && uit.redeneren.inspanning === "medium", canon(uit?.redeneren));
    check("aan: vastgelegd op low, zelfde model", aan?.redeneren.soort === "inspanning" && aan.redeneren.inspanning === "low" && aan.model === uit?.model, canon(aan?.redeneren));
  }

  console.log("\n5. De extractie geeft de stapinstelling mee (en verder geen stap)");
  {
    const code = readFileSync("lib/analysis/extract-structured.ts", "utf8");
    check("Findings Extractie draagt extractie_bevindingen", /stepName: "Findings Extractie",[\s\S]{0,200}stapInstelling: "extractie_bevindingen"/.test(code));
    check("Aanbevelingen & Taken draagt extractie_aanbevelingen", /stepName: "Aanbevelingen & Taken",[\s\S]{0,200}stapInstelling: "extractie_aanbevelingen"/.test(code));
    const elders = ["app", "lib"].flatMap((w) => {
      return execSync(`grep -rl "stapInstelling: \\"extractie_" ${w} --include=*.ts || true`, { encoding: "utf8" }).split("\n").filter(Boolean);
    }).filter((f) => !/__.*_test\.ts$/.test(f));
    check("alleen extract-structured.ts zet een stapInstelling", elders.length === 1 && elders[0] === "lib/analysis/extract-structured.ts", elders.join(", "));
  }

  console.log(`\nRESULTAAT: ${passed} geslaagd, ${failed} gefaald\n`);
  if (failed > 0) process.exit(1);
}

main().catch((e) => { console.error(e); process.exit(1); });
