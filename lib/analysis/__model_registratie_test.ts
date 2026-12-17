// De modelregistratie is de ENIGE plek met model-id's, en geen aanroeper kiest zelf een model.
//
// Waarom een brontoets: vóór de registratie stonden er model-id's op zeven plekken (de router,
// de prijstabel, de zoektermroute, de action-queue, de client, het plafond, een env-variabele voor
// beeldherkenning). Een model wisselen was zeven plekken nalopen, en twee daarvan wezen al maanden
// naar een model dat niet meer bestond. Deze test faalt zodra er weer een tweede plek ontstaat.
//
// Geen netwerk, geen kosten. Draaien: tsx lib/analysis/__model_registratie_test.ts

import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { alleModellen, BEELD_REGISTRATIE, beeldKeten, BESLIS_REGISTRATIE, DATABELEIDEN, MODEL_REGISTRATIE, NIVEAUS, PROEF_KANDIDATEN, niveauKeten, type Databeleid } from "./model-registratie";

let passed = 0, failed = 0;
const check = (name: string, cond: boolean, detail = "") => {
  if (cond) { passed++; console.log(`  PASS  ${name}`); }
  else { failed++; console.log(`  FAIL  ${name}  ${detail}`); }
};

const REGISTRATIE = "lib/analysis/model-registratie.ts";
const ROUTER = "lib/analysis/llm-router.ts";
const CLIENT = "lib/analysis/openrouter-client.ts";

const bestanden: string[] = [];
const loop = (dir: string) => {
  for (const e of readdirSync(dir)) {
    if (e === "node_modules" || e === ".next") continue;
    const p = join(dir, e);
    if (statSync(p).isDirectory()) loop(p);
    else if (/\.(ts|tsx|js|mjs|cjs)$/.test(e)) bestanden.push(relative(process.cwd(), p));
  }
};
for (const w of ["app", "lib", "components", "scripts"]) loop(w);
const isTest = (f: string) => /__.*_test\.ts$|\.test\.ts$/.test(f);
const zonderCommentaar = (src: string) => src.replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:"'`])\/\/.*$/gm, "$1");

// Een OpenRouter-model-id: aanbieder/naam met minstens één cijfer (google/cpc is geen model).
const MODEL_ID = /\b(google|anthropic|x-ai|openai|deepseek|z-ai|qwen|mistralai|meta-llama|moonshotai|minimax|nvidia|tencent|amazon|cohere|perplexity|typesafe)\/[a-z][a-z0-9.:_-]*\d[a-z0-9.:_-]*/gi;
// Een modelnaam met versie, ook in commentaar en in tekst ("Gemini 3.7", "claude-sonnet-5").
const MODELNAAM = /\b(gemini|claude|sonnet|haiku|opus|grok|gpt|deepseek|glm|qwen|kimi|minimax|llama|jev)[ -]?v?\d/gi;

console.log("\n1. Geen model-id en geen modelnaam met versie buiten de registratie (ook niet in commentaar of tests)");
{
  const treffers: string[] = [];
  for (const f of bestanden) {
    if (f === REGISTRATIE || f === "lib/analysis/__model_registratie_test.ts") continue;
    const tekst = readFileSync(f, "utf8");
    for (const m of tekst.matchAll(MODEL_ID)) treffers.push(`${f}: ${m[0]}`);
    for (const m of tekst.matchAll(MODELNAAM)) treffers.push(`${f}: ${m[0]}`);
  }
  check("nergens anders een model", treffers.length === 0, treffers.slice(0, 20).join(" | "));
}

console.log("\n2. Geen aanroeper kiest een model");
{
  // Alleen de router mag callOpenRouter aanroepen; de rest gaat via callNiveau (een niveau) of,
  // voor de proefbank, callProefModel.
  const directeClient = bestanden.filter((f) => {
    if (f === ROUTER || f === CLIENT || isTest(f)) return false;
    const code = zonderCommentaar(readFileSync(f, "utf8"));
    return /\bcallOpenRouter\b/.test(code);
  });
  check("callOpenRouter alleen in de router", directeClient.length === 0, directeClient.join(", "));

  const proef = bestanden.filter((f) => {
    if (f === ROUTER || isTest(f)) return false;
    return /\bcallProefModel\b/.test(zonderCommentaar(readFileSync(f, "utf8")));
  });
  // De proefbank: de replay-route en het afspeelscript (dat een kandidaat zonder terugval moet draaien).
  // scripts/meet-weekly-compact.ts speelt weekly stap 3 af met twee prompts op het HUIDIGE hoofdmodel
  // (huidigeDeelnemer, uit de registratie): het kiest geen model, maar moet het vastpinnen zodat een
  // terugval niet de helft van de paren op een ander model laat draaien.
  const isProefbank = (f: string) => f.startsWith("app/api/eval/") || f === "scripts/proefbank.ts" || f === "scripts/meet-weekly-compact.ts";
  check("callProefModel alleen in de proefbank (app/api/eval, scripts/proefbank.ts, scripts/meet-weekly-compact.ts)", proef.length > 0 && proef.every(isProefbank), proef.join(", "));

  // Een model in het verzoek aan callNiveau (bv. via een spread die het type ontloopt).
  const metModel = bestanden.filter((f) => {
    if (isTest(f)) return false;
    const code = zonderCommentaar(readFileSync(f, "utf8"));
    return /callNiveau\(\s*["'`]\w+["'`]\s*,\s*\{[^}]*\bmodel\s*:/.test(code);
  });
  check("geen callNiveau met een model in het verzoek", metModel.length === 0, metModel.join(", "));

  // Een omgevingsvariabele die een model kiest, buiten de registratie om (zo deed de
  // beeldherkenning het met META_VISION_MODEL).
  const envModel = bestanden.filter((f) => {
    if (isTest(f)) return false;
    return /process\.env(\.|\[\s*["'`])[A-Z0-9_]*MODEL\b/.test(zonderCommentaar(readFileSync(f, "utf8")));
  });
  check("geen omgevingsvariabele die een model kiest", envModel.length === 0, envModel.join(", "));

  // De oude ingangen bestaan niet meer.
  const oud = bestanden.filter((f) => {
    if (f === "lib/analysis/__model_registratie_test.ts") return false;
    return /\b(callRouted|callLayer|MODEL_CATALOG|LAYER_MODEL|STEP_TIER)\b/.test(zonderCommentaar(readFileSync(f, "utf8")));
  });
  check("callRouted, callLayer, MODEL_CATALOG, LAYER_MODEL en STEP_TIER zijn weg", oud.length === 0, oud.join(", "));
}

console.log("\n3. De registratie zelf");
{
  const modellen = alleModellen();
  check("er staan modellen in", modellen.length >= 3, modellen.join(", "));
  check("elk model-id heeft de vorm aanbieder/naam", modellen.every((m) => /^[a-z0-9-]+\/[a-z0-9.:_-]+$/.test(m)), modellen.join(", "));
  const registratieTekst = readFileSync(REGISTRATIE, "utf8");
  check("de registratie noemt dat wisselen pas na de proefbank gebeurt", /proefbank/.test(registratieTekst));
  check("bestanden gescand", bestanden.length > 100, String(bestanden.length));
}

console.log("\n4. Stappen die op een vast niveau horen");
{
  // De landingspagina-audit draaide vóór de registratie op het sterke standaardmodel met zijn
  // standaardinspanning, net als de andere stappen op midden. Op licht zakte zijn inspanning en
  // onder strikt draaide hij zonder redeneren.
  const code = zonderCommentaar(readFileSync("app/api/analysis/landing-audit/route.ts", "utf8"));
  const niveaus = [...code.matchAll(/callNiveau\(\s*["'](\w+)["']/g)].map((m) => m[1]);
  check("landing-audit draait op midden", niveaus.length > 0 && niveaus.every((n) => n === "midden"), niveaus.join(","));
}

console.log("\n5. Elk model in de registratie heeft een endpoint onder zijn beleid (momentopname van de ZDR-lijst)");
{
  // lib/analysis/zdr-momentopname.json: uit GET https://openrouter.ai/api/v1/endpoints/zdr, alleen de
  // modellen uit de registratie. Onder strikt telt alleen een endpoint ZONDER safety retention, en
  // niet bij een aanbieder die de keuze overslaat (negeer). Een nieuw model in de registratie dat
  // hier niet in staat, laat deze test falen: eerst de lijst nakijken, dan de momentopname bijwerken.
  const moment = JSON.parse(readFileSync("lib/analysis/zdr-momentopname.json", "utf8")) as {
    opgehaald: string; modellen: Record<string, Array<{ aanbieder: string; safety_retention: boolean }>>;
  };
  const heeftEndpoint = (model: string, beleid: Databeleid, negeer: readonly string[] = []) =>
    (moment.modellen[model] ?? []).some((e) => !negeer.includes(e.aanbieder) && (beleid === "safety_retention" || e.safety_retention === false));
  const zonder: string[] = [];
  for (const beleid of DATABELEIDEN) {
    for (const n of NIVEAUS) {
      for (const k of [...niveauKeten(n, beleid), ...PROEF_KANDIDATEN[beleid][n]]) if (!heeftEndpoint(k.model, beleid, k.negeer)) zonder.push(`${beleid}/${n}: ${k.model}`);
    }
    const b = BESLIS_REGISTRATIE[beleid];
    if (!heeftEndpoint(b.hoofd.model, beleid, b.hoofd.negeer)) zonder.push(`${beleid}/beslissen: ${b.hoofd.model}`);
    if (!heeftEndpoint(b.terugval.model, beleid, b.terugval.negeer)) zonder.push(`${beleid}/beslissen (terugval): ${b.terugval.model}`);
  }
  check(`elk model heeft een endpoint onder zijn beleid (momentopname ${moment.opgehaald})`, zonder.length === 0, zonder.join(" | "));
  check("elk model uit de registratie staat in de momentopname", alleModellen().every((m) => m in moment.modellen), alleModellen().filter((m) => !(m in moment.modellen)).join(", "));
  // De toets zelf: een model met alleen safety retention mag onder strikt niet, wel onder safety_retention.
  const alleenSr = Object.entries(moment.modellen).find(([, e]) => e.length > 0 && e.every((x) => x.safety_retention))?.[0];
  check("de toets werkt: een model met alleen safety retention valt onder strikt af", !!alleenSr && !heeftEndpoint(alleenSr, "strikt") && heeftEndpoint(alleenSr, "safety_retention"), String(alleenSr));
  check("de toets werkt: een onbekend model heeft nergens een endpoint", !heeftEndpoint("onbekend/model-1", "safety_retention"));
}

console.log("\n6. Het beslisniveau");
{
  for (const beleid of DATABELEIDEN) {
    const b = BESLIS_REGISTRATIE[beleid];
    check(`${beleid}: de terugval is het licht-model van het beleid`, b.terugval === MODEL_REGISTRATIE[beleid].licht.hoofd);
    check(`${beleid}: terugval bij een andere aanbieder`, b.hoofd.model.split("/")[0] !== b.terugval.model.split("/")[0]);
    check(`${beleid}: een vaste versie, geen alias die verschuift`, !b.hoofd.model.startsWith("~") && !/latest/.test(b.hoofd.model), b.hoofd.model);
    check(`${beleid}: uitvoer gratis in de schatting`, b.hoofd.schattingUsdPer1M.uit === 0);
  }
  check("het beslismodel staat in alleModellen", alleModellen().includes(BESLIS_REGISTRATIE.strikt.hoofd.model));
}

console.log("\n7. Het beeldmodel (website-analyse, achter WEBSITE_BEELDOORDEEL)");
{
  // Elk model in BEELD_REGISTRATIE draagt beeldinvoer, heeft een endpoint onder zijn beleid en staat in de momentopname
  // als model met beeldinvoer (`beeld`, uit GET /api/v1/models, architecture.input_modalities). Nu voor beide beleiden
  // null: dan toetst dit niets, en dat staat erbij.
  const moment = JSON.parse(readFileSync("lib/analysis/zdr-momentopname.json", "utf8")) as {
    modellen: Record<string, Array<{ aanbieder: string; safety_retention: boolean }>>; beeld?: Record<string, boolean>;
  };
  check("de momentopname heeft een lijst met beeldinvoer", !!moment.beeld && typeof moment.beeld === "object");
  for (const beleid of DATABELEIDEN) {
    const keten = beeldKeten(BEELD_REGISTRATIE[beleid]);
    if (keten.length === 0) { console.log(`  INFO  ${beleid}: geen beeldmodel geregistreerd (het beeldoordeel doet dan geen aanroep)`); continue; }
    for (const k of keten) {
      check(`${beleid}: ${k.model} draagt beeldinvoer`, k.beeldinvoer === true);
      check(`${beleid}: ${k.model} accepteert beelden volgens de momentopname`, moment.beeld?.[k.model] === true);
      check(`${beleid}: ${k.model} heeft een endpoint onder het beleid`, (moment.modellen[k.model] ?? []).some((e) => !(k.negeer ?? []).includes(e.aanbieder) && (beleid === "safety_retention" || e.safety_retention === false)));
      check(`${beleid}: ${k.model} staat in alleModellen`, alleModellen().includes(k.model));
    }
  }
}

console.log(`\nRESULTAAT: ${passed} geslaagd, ${failed} gefaald\n`);
if (failed > 0) process.exit(1);
