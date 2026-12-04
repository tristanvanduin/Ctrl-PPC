// Privacybeleid op elke modelaanroep (lib/analysis/llm-privacy.ts).
//
// Wat hier bewaakt wordt: geen enkele aanroep naar OpenRouter verlaat het proces zonder
// `provider: { data_collection: "deny", zdr: true }` in de body. Zonder dat kiest OpenRouter
// elke aanbieder van het model, ook een die prompts bewaart of erop traint, en dat is klantdata.
//
// Twee kanten:
//   - gedrag: fetch gemockt, de body van ELKE aanroep geïnspecteerd, via de client, de
//     tier-keten en de lagen, met en zonder JSON-schema, afbeelding en denkbudget;
//   - bron: een tweede plek in app/, lib/, components/ of scripts/ die openrouter.ai of
//     /chat/completions aanroept zonder via callOpenRouter te gaan, laat deze test falen.
//
// Geen netwerk, geen sleutels, geen kosten. Draaien: tsx lib/analysis/__llm_privacy_test.ts

import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { OPENROUTER_PRIVACYBELEID, metPrivacybeleid, isOpenRouterBasis, isGeenPrivacyAanbieder } from "./llm-privacy";
import { classifyLLMError } from "./llm-error";

let passed = 0, failed = 0;
const check = (name: string, cond: boolean, detail = "") => {
  if (cond) { passed++; console.log(`  PASS  ${name}`); }
  else { failed++; console.log(`  FAIL  ${name}  ${detail}`); }
};

type Vastgelegd = { url: string; body: Record<string, unknown> };
const origFetch = global.fetch;

function okAntwoord(model: string) {
  return {
    ok: true, status: 200,
    json: async () => ({ id: "x", model, choices: [{ message: { content: "{\"ok\":true}" }, finish_reason: "stop" }], usage: { prompt_tokens: 10, completion_tokens: 5, total_tokens: 15 } }),
    text: async () => "",
  };
}
function weigering(status: number, tekst: string) {
  return { ok: false, status, json: async () => ({}), text: async () => tekst };
}

/** Mockt fetch; `antwoord` beslist per aanroep wat terugkomt. Geeft de vastgelegde aanroepen. */
function mockFetch(antwoord: (body: Record<string, unknown>) => unknown): Vastgelegd[] {
  const log: Vastgelegd[] = [];
  global.fetch = (async (url: string, init: { body: string }) => {
    const body = JSON.parse(init.body) as Record<string, unknown>;
    log.push({ url: String(url), body });
    return antwoord(body);
  }) as unknown as typeof fetch;
  return log;
}

const heeftBeleid = (b: Record<string, unknown>) => {
  const p = b.provider as Record<string, unknown> | undefined;
  return !!p && p.data_collection === "deny" && p.zdr === true;
};

const OPENROUTER = "https://openrouter.ai/api/v1";
// Beide teksten zijn aannames (de werkelijke weigering is niet geverifieerd, llm-privacy.ts). De
// 503 volgt de foutenpagina (https://openrouter.ai/docs/api-reference/errors) letterlijk.
const WEIGERING_503 = '{"error":{"message":"There is no available model provider that meets your routing requirements","code":503}}';
const WEIGERING_404 = '{"error":{"message":"No endpoints found matching your data policy (Zero data retention). Configure: https://openrouter.ai/settings/privacy","code":404}}';

async function run() {
  // Vóór de import: de client leest LLM_BASE_URL per aanroep, maar de modules mogen bij het
  // laden niets aannemen.
  const origBasis = process.env.LLM_BASE_URL;
  process.env.LLM_BASE_URL = OPENROUTER;
  const { callOpenRouter } = await import("./openrouter-client");
  const { callRouted, callLayer, LAYER_MODEL } = await import("./llm-router");

  console.log("\n1. Het beleid zelf");
  check("data_collection staat op deny", OPENROUTER_PRIVACYBELEID.data_collection === "deny");
  check("zdr staat aan", OPENROUTER_PRIVACYBELEID.zdr === true);
  check("het beleid is bevroren", Object.isFrozen(OPENROUTER_PRIVACYBELEID));
  const overschreven = metPrivacybeleid({ model: "m", provider: { zdr: false, data_collection: "allow", order: ["a"] } });
  check("een aanroeper kan zdr/data_collection niet uitzetten", heeftBeleid(overschreven), JSON.stringify(overschreven));
  check("andere provider-velden blijven staan", (overschreven.provider as { order?: string[] }).order?.[0] === "a");
  check("openrouter.ai is OpenRouter", isOpenRouterBasis(OPENROUTER));
  check("een host die openrouter.ai alleen bevat is het niet", !isOpenRouterBasis("https://openrouter.ai.example.com/v1"));
  check("de directe Gemini-endpoint is het niet", !isOpenRouterBasis("https://generativelanguage.googleapis.com/v1beta/openai"));

  console.log("\n2. callOpenRouter: elke vorm van aanroep draagt het beleid");
  {
    const log = mockFetch((b) => okAntwoord(String(b.model)));
    await callOpenRouter({ apiKey: "t", systemPrompt: "s", userMessage: "u", label: "privacy-tekst", model: "test/model-a" });
    await callOpenRouter({ apiKey: "t", systemPrompt: "s", userMessage: "u", label: "privacy-json", model: "test/model-a", jsonMode: true, jsonSchema: { name: "x", schema: { type: "object" } } });
    await callOpenRouter({ apiKey: "t", systemPrompt: "s", userMessage: "u", label: "privacy-beeld", model: "test/model-a", imageBase64: "AAAA" });
    await callOpenRouter({ apiKey: "t", systemPrompt: "s", userMessage: "u", label: "privacy-denken", model: "test/model-a", maxTokens: 16000, reasoningMaxTokens: 6000 });
    check("vier aanroepen gingen over de lijn", log.length === 4, String(log.length));
    check("elke body heeft provider.data_collection deny en provider.zdr true", log.every((c) => heeftBeleid(c.body)), JSON.stringify(log.map((c) => c.body.provider)));
    check("elke aanroep ging naar OpenRouter", log.every((c) => c.url.startsWith(OPENROUTER)), log.map((c) => c.url).join(","));
    check("require_parameters staat er niet in (zou de ZDR-endpoints zonder temperature uitsluiten)", log.every((c) => !c.body.provider || !("require_parameters" in (c.body.provider as object))));
  }

  console.log("\n3. De keten en de lagen: ook het reservemodel draagt het beleid");
  {
    // Elke eerste poging per model faalt hard (400, niet retrybaar), zodat de keten doorschuift.
    const gezien = new Set<string>();
    const log = mockFetch((b) => {
      const m = String(b.model);
      if (!gezien.has(m)) { gezien.add(m); return weigering(400, "eerste poging per model weigert"); }
      return okAntwoord(m);
    });
    await callRouted({ apiKey: "t", systemPrompt: "s", userMessage: "u", label: "monthly-step-3-privacy" }).catch(() => undefined);
    for (const laag of Object.keys(LAYER_MODEL) as (keyof typeof LAYER_MODEL)[]) {
      await callLayer(laag, { apiKey: "t", systemPrompt: "s", userMessage: "u", label: `privacy-${laag}`, maxTokens: 20000 }).catch(() => undefined);
    }
    check("er gingen aanroepen over de lijn voor meerdere modellen", gezien.size >= 3, [...gezien].join(","));
    check("geen enkele aanroep zonder het beleid", log.every((c) => heeftBeleid(c.body)), JSON.stringify(log.filter((c) => !heeftBeleid(c.body)).map((c) => c.body.model)));
  }

  console.log("\n4. Geen aanbieder onder het beleid: duidelijke fout, geen herhaling, model genoemd");
  {
    check("de 404 van OpenRouter wordt herkend", isGeenPrivacyAanbieder(`OpenRouter 404: ${WEIGERING_404}`));
    check("de 503 van de foutenpagina wordt herkend", isGeenPrivacyAanbieder(`OpenRouter 503: ${WEIGERING_503}`));
    check("een gewone 404 niet", !isGeenPrivacyAanbieder('OpenRouter 404: {"error":{"message":"Not Found"}}'));
    check("de 404 voor een onbekend model niet ('No endpoints found for ...')", !isGeenPrivacyAanbieder('OpenRouter 404: {"error":{"message":"No endpoints found for google/x.","code":404}}'));
    check("een gewone 503 zonder routeringstekst niet", !isGeenPrivacyAanbieder('OpenRouter 503: {"error":{"message":"Service Unavailable"}}'));
    const k503 = classifyLLMError(new Error(`OpenRouter 503: ${WEIGERING_503}`));
    check("de 503-weigering: eigen type, niet retrybaar", k503.type === "geen_privacy_aanbieder" && !k503.retryable, JSON.stringify(k503));
    const kOnbekend = classifyLLMError(new Error('OpenRouter 404: {"error":{"message":"No endpoints found for google/x.","code":404}}'));
    check("de 404 voor een onbekend model blijft bad_request", kOnbekend.type === "bad_request", JSON.stringify(kOnbekend));
    check("een 500 met dezelfde woorden niet", !isGeenPrivacyAanbieder(`OpenRouter 500: ${WEIGERING_404}`));
    const k = classifyLLMError(new Error(`OpenRouter 404: ${WEIGERING_404}`));
    check("eigen type, niet retrybaar", k.type === "geen_privacy_aanbieder" && !k.retryable, JSON.stringify(k));

    const log = mockFetch(() => weigering(404, WEIGERING_404));
    let fout: (Error & { llmError?: { type: string } }) | null = null;
    try {
      await callOpenRouter({ apiKey: "t", systemPrompt: "s", userMessage: "u", label: "privacy-weigering", model: "test/zonder-zdr" });
    } catch (e) { fout = e as Error & { llmError?: { type: string } }; }
    check("gooit", fout !== null);
    check("één poging: een weigering op beleid herhalen heeft geen zin", log.length === 1, String(log.length));
    check("de melding noemt het model", !!fout?.message.includes("test/zonder-zdr"), fout?.message);
    check("de melding zegt dat het om bewaring/training gaat", /niet bewaart en er niet op traint/.test(fout?.message ?? ""), fout?.message);
    check("de getypeerde classificatie hangt eraan", fout?.llmError?.type === "geen_privacy_aanbieder", JSON.stringify(fout?.llmError));

    const log503 = mockFetch(() => weigering(503, WEIGERING_503));
    let fout503: (Error & { llmError?: { type: string } }) | null = null;
    try {
      await callOpenRouter({ apiKey: "t", systemPrompt: "s", userMessage: "u", label: "privacy-weigering-503", model: "test/zonder-zdr-503" });
    } catch (e) { fout503 = e as Error & { llmError?: { type: string } }; }
    check("503-weigering: één poging, geen zes in twaalf seconden", log503.length === 1, String(log503.length));
    check("503-weigering: de melding noemt het model", !!fout503?.message.includes("test/zonder-zdr-503"), fout503?.message);
    check("503-weigering: geen 'serverfout, opnieuw proberen'", fout503?.llmError?.type === "geen_privacy_aanbieder", JSON.stringify(fout503?.llmError));
  }

  console.log("\n5. De keten: primair valt buiten het beleid, het reservemodel neemt over; beide eruit = beide genoemd");
  {
    const primair = LAYER_MODEL.triage.primary, reserve = LAYER_MODEL.triage.fallback;
    mockFetch((b) => (b.model === primair ? weigering(404, WEIGERING_404) : okAntwoord(String(b.model))));
    const r = await callLayer("triage", { apiKey: "t", systemPrompt: "s", userMessage: "u", label: "privacy-keten" });
    check("het reservemodel beantwoordde", r.model === reserve, r.model);

    mockFetch(() => weigering(404, WEIGERING_404));
    let fout: Error | null = null;
    try { await callLayer("triage", { apiKey: "t", systemPrompt: "s", userMessage: "u", label: "privacy-keten-leeg" }); }
    catch (e) { fout = e as Error; }
    check("gooit als geen model bruikbaar is", fout !== null);
    check("de fout noemt het primaire model", !!fout?.message.includes(primair), fout?.message);
    check("de fout noemt het reservemodel", !!fout?.message.includes(reserve), fout?.message);
    check("alleen privacyweigeringen: type geen_privacy_aanbieder",
      (fout as (Error & { llmError?: { type: string } }) | null)?.llmError?.type === "geen_privacy_aanbieder");
  }

  console.log("\n5b. Gemengde keten: de andere fout bepaalt type en begin, de privacyweigering staat erachter");
  {
    type Getypeerd = Error & { llmError?: { type: string; retryable: boolean } };
    const privacyFout = (m: string) => new Error(`Model ${m} heeft op OpenRouter geen aanbieder (OpenRouter 404: ${WEIGERING_404})`);
    const tegoedFout = () => new Error('Het OpenRouter-tegoed is op: vul het tegoed aan op openrouter.ai en start de analyse opnieuw. (OpenRouter 402: {"error":{"code":402}})');
    const limietFout = () => new Error('OpenRouter 429: {"error":{"message":"Rate limit exceeded","code":429}}');
    const vang = async (laag: keyof typeof LAYER_MODEL, fouten: Record<"primary" | "fallback", () => Error>) => {
      const { primary } = LAYER_MODEL[laag];
      try {
        await callLayer(laag, { apiKey: "t", systemPrompt: "s", userMessage: "u", label: "privacy-gemengd" },
          async (req) => { throw (req.model === primary ? fouten.primary : fouten.fallback)(); });
      } catch (e) { return e as Getypeerd; }
      return null;
    };

    // A: primair op privacy geweigerd, reserve zonder tegoed.
    const a = await vang("triage", { primary: () => privacyFout(LAYER_MODEL.triage.primary), fallback: tegoedFout });
    check("A: het tegoed staat vooraan", !!a?.message.startsWith("Het OpenRouter-tegoed is op"), a?.message.slice(0, 120));
    check("A: type credits, niet retrybaar", a?.llmError?.type === "credits" && a.llmError.retryable === false, JSON.stringify(a?.llmError));
    check("A: de privacyweigering van het primaire model staat erachter", !!a?.message.includes(LAYER_MODEL.triage.primary));

    // B: primair zonder tegoed, reserve op privacy geweigerd.
    const b = await vang("narrative", { primary: tegoedFout, fallback: () => privacyFout(LAYER_MODEL.narrative.fallback) });
    check("B: het tegoed staat vooraan", !!b?.message.startsWith("Het OpenRouter-tegoed is op"), b?.message.slice(0, 120));
    check("B: type credits", b?.llmError?.type === "credits", JSON.stringify(b?.llmError));

    // C: primair tijdelijk gelimiteerd, reserve op privacy geweigerd.
    const c = await vang("narrative", { primary: limietFout, fallback: () => privacyFout(LAYER_MODEL.narrative.fallback) });
    check("C: type rate_limit en retrybaar (geen privacy)", c?.llmError?.type === "rate_limit" && c.llmError.retryable === true, JSON.stringify(c?.llmError));
    check("C: de rate limit staat vooraan", !!c?.message.startsWith("OpenRouter 429"), c?.message.slice(0, 120));
    check("C: de privacyweigering wordt genoemd", !!c?.message.includes("privacybeleid") && !!c?.message.includes(LAYER_MODEL.narrative.fallback));
  }

  console.log("\n6. Buiten OpenRouter (directe Gemini-terugval): geen provider-veld, dat kent die endpoint niet");
  {
    delete process.env.LLM_BASE_URL;
    const log = mockFetch((b) => okAntwoord(String(b.model)));
    await callOpenRouter({ apiKey: "t", systemPrompt: "s", userMessage: "u", label: "privacy-direct", model: "test/model-a" });
    check("de aanroep ging niet naar OpenRouter", !log[0].url.includes("openrouter.ai"), log[0].url);
    check("en droeg geen provider-veld", !("provider" in log[0].body));
  }
  if (origBasis === undefined) delete process.env.LLM_BASE_URL; else process.env.LLM_BASE_URL = origBasis;
  global.fetch = origFetch;

  console.log("\n7. Bron: geen tweede plek die OpenRouter aanroept buiten callOpenRouter");
  {
    const WORTELS = ["app", "lib", "components", "scripts"];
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
    for (const w of WORTELS) loop(w);
    // Commentaar telt niet: o2-targets-cost.ts noemt de catalogus-URL als bron van zijn prijzen.
    const zonderCommentaar = (src: string) => src.replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:"'`])\/\/.*$/gm, "$1");
    // llm-privacy.ts noemt de lijst met ZDR-endpoints in zijn foutmelding; aanroepen doet hij
    // niets, en dat wordt hieronder apart geëist.
    const BELEID = "lib/analysis/llm-privacy.ts";
    const overtreders = bestanden.filter((f) => {
      if (f === CLIENT || f === BELEID || /__.*_test\.ts$/.test(f)) return false;
      const code = zonderCommentaar(readFileSync(f, "utf8"));
      return /openrouter\.ai\/api|chat\/completions/.test(code);
    });
    check("niemand anders spreekt openrouter.ai of /chat/completions aan", overtreders.length === 0, overtreders.join(", "));

    // Een tweede aanroeper die het pad in stukken opbouwt, ontloopt de tekstcontrole hierboven;
    // de configuratie lezen kan hij dan niet zonder deze controle te raken.
    const LEZERS = new Set([CLIENT, "lib/analysis/helpers.ts"]);
    const envLezers = bestanden.filter((f) => {
      if (LEZERS.has(f) || /__.*_test\.ts$/.test(f)) return false;
      const code = zonderCommentaar(readFileSync(f, "utf8"));
      return /process\.env(\.|\[\s*["'`])(LLM_BASE_URL|OPENROUTER_API_KEY)\b/.test(code);
    });
    check("alleen de client en helpers.ts lezen LLM_BASE_URL of OPENROUTER_API_KEY", envLezers.length === 0, envLezers.join(", "));

    check("llm-privacy.ts roept zelf niets aan", !/\bfetch\(/.test(zonderCommentaar(readFileSync(BELEID, "utf8"))));
    const client = zonderCommentaar(readFileSync(CLIENT, "utf8"));
    const fetches = client.match(/\bfetch\(/g) ?? [];
    check("de client heeft precies één fetch", fetches.length === 1, String(fetches.length));
    check("en die fetch verstuurt de body met het beleid", /metPrivacybeleid\(body\)/.test(client) && /body:\s*JSON\.stringify\(verzendBody\)/.test(client));
    check("bestanden gescand", bestanden.length > 100, String(bestanden.length));
  }

  console.log(`\nRESULTAAT: ${passed} geslaagd, ${failed} gefaald\n`);
  if (failed > 0) process.exit(1);
}

run().catch((e) => { console.error(e); process.exit(1); });
