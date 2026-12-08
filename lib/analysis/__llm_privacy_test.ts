// Privacybeleid op elke modelaanroep (lib/analysis/llm-privacy.ts).
//
// Wat hier bewaakt wordt: geen enkele aanroep naar OpenRouter verlaat het proces zonder
// `provider: { data_collection: "deny", zdr: true }` in de body. Zonder dat kiest OpenRouter
// elke aanbieder van het model, ook een die prompts bewaart of erop traint, en dat is klantdata.
//
// Twee kanten:
//   - gedrag: fetch gemockt, de body van ELKE aanroep geïnspecteerd, via de client en elk niveau
//     onder beide databeleiden, met en zonder JSON-schema, afbeelding en denkbudget;
//   - bron: een tweede plek in app/, lib/, components/ of scripts/ die openrouter.ai of
//     /chat/completions aanroept zonder via callOpenRouter te gaan, laat deze test falen.
//
// Geen netwerk, geen sleutels, geen kosten. Draaien: tsx lib/analysis/__llm_privacy_test.ts

import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { OPENROUTER_PRIVACYBELEID, metPrivacybeleid, isOpenRouterBasis, isGeenPrivacyAanbieder } from "./llm-privacy";
import { classifyLLMError } from "./llm-error";
import { DATABELEIDEN, NIVEAUS, MODEL_REGISTRATIE, type Niveau } from "./model-registratie";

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
  const { callNiveau } = await import("./llm-router");
  const origBeleid = process.env.LLM_DATABELEID;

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

  console.log("\n2b. Het beslisniveau (Decisions API): ook die body draagt het beleid");
  {
    const { callBeslissing } = await import("./openrouter-client");
    const log: Vastgelegd[] = [];
    global.fetch = (async (url: string, init: { body: string }) => {
      log.push({ url: String(url), body: JSON.parse(init.body) as Record<string, unknown> });
      return { ok: true, status: 200, text: async () => JSON.stringify({ model: "nep", answers: { k: { type: "noul", noul: 0.5 } }, usage: { input_tokens: 1, output_tokens: 0, cost: 0 } }), headers: { get: () => null } };
    }) as unknown as typeof fetch;
    await callBeslissing({ apiKey: "t", model: "test/beslis-a", state: { x: "y" }, questions: { k: { type: "noul", instructions: "?" } }, label: "privacy-beslis", negeerAanbieders: ["een-aanbieder"] });
    check("de beslissing ging naar OpenRouter", log.length === 1 && log[0].url.startsWith("https://openrouter.ai/"), log[0]?.url);
    check("de body heeft provider.data_collection deny en provider.zdr true", heeftBeleid(log[0].body), JSON.stringify(log[0].body.provider));
    check("een overgeslagen aanbieder blijft naast het beleid staan", (log[0].body.provider as { ignore?: string[] }).ignore?.[0] === "een-aanbieder");
  }

  console.log("\n3. Elk niveau onder beide beleiden: ook de terugval draagt het beleid");
  {
    // Het hoofdmodel van elk niveau faalt hard (400, niet retrybaar), zodat de keten doorschuift.
    // Hoofd- en terugvalmodel kunnen per niveau hetzelfde model zijn als op een ander niveau, dus
    // de nep-fetch weigert op de EERSTE aanroep van elke callNiveau, niet op modelnaam.
    const gezien = new Set<string>();
    let eersteVanNiveau = true;
    const log = mockFetch((b) => {
      gezien.add(String(b.model));
      if (eersteVanNiveau) { eersteVanNiveau = false; return weigering(400, "hoofdmodel weigert"); }
      return okAntwoord(String(b.model));
    });
    for (const beleid of DATABELEIDEN) {
      process.env.LLM_DATABELEID = beleid;
      for (const niveau of NIVEAUS) {
        eersteVanNiveau = true;
        await callNiveau(niveau, { apiKey: "t", systemPrompt: "s", userMessage: "u", label: `privacy-${beleid}-${niveau}` }).catch(() => undefined);
      }
    }
    check("per niveau twee aanroepen (hoofd geweigerd, terugval)", log.length === DATABELEIDEN.length * NIVEAUS.length * 2, String(log.length));
    check("er gingen aanroepen over de lijn voor meerdere modellen", gezien.size >= 3, [...gezien].join(","));
    check("geen enkele aanroep zonder het beleid", log.length > 0 && log.every((c) => heeftBeleid(c.body)), JSON.stringify(log.filter((c) => !heeftBeleid(c.body)).map((c) => c.body.model)));
    const strikt = log.filter((c) => (c.body.provider as { ignore?: string[] } | undefined)?.ignore?.includes("google-vertex"));
    check("onder strikt slaat een model met een safety-retention-endpoint die aanbieder over", strikt.length > 0);
    process.env.LLM_DATABELEID = origBeleid ?? "";
    if (origBeleid === undefined) delete process.env.LLM_DATABELEID;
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

  console.log("\n5. De keten: hoofdmodel valt buiten het beleid, de terugval neemt over; beide eruit = beide genoemd");
  {
    // Het geval van "ZDR only" onder safety_retention: het Google-model wordt geweigerd.
    process.env.LLM_DATABELEID = "safety_retention";
    const primair = MODEL_REGISTRATIE.safety_retention.licht.hoofd.model, reserve = MODEL_REGISTRATIE.safety_retention.licht.terugval.model;
    mockFetch((b) => (b.model === primair ? weigering(404, WEIGERING_404) : okAntwoord(String(b.model))));
    const r = await callNiveau("licht", { apiKey: "t", systemPrompt: "s", userMessage: "u", label: "privacy-keten" });
    check("de terugval beantwoordde", r.model === reserve, r.model);

    mockFetch(() => weigering(404, WEIGERING_404));
    let fout: Error | null = null;
    try { await callNiveau("licht", { apiKey: "t", systemPrompt: "s", userMessage: "u", label: "privacy-keten-leeg" }); }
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
    const inst = (n: Niveau) => MODEL_REGISTRATIE.safety_retention[n];
    const vang = async (niveau: Niveau, fouten: Record<"hoofd" | "terugval", () => Error>) => {
      const hoofd = inst(niveau).hoofd.model;
      try {
        await callNiveau(niveau, { apiKey: "t", systemPrompt: "s", userMessage: "u", label: "privacy-gemengd" },
          async (req) => { throw (req.model === hoofd ? fouten.hoofd : fouten.terugval)(); });
      } catch (e) { return e as Getypeerd; }
      return null;
    };

    // A: hoofdmodel op privacy geweigerd, terugval zonder tegoed.
    const a = await vang("licht", { hoofd: () => privacyFout(inst("licht").hoofd.model), terugval: tegoedFout });
    check("A: het tegoed staat vooraan", !!a?.message.startsWith("Het OpenRouter-tegoed is op"), a?.message.slice(0, 120));
    check("A: type credits, niet retrybaar", a?.llmError?.type === "credits" && a.llmError.retryable === false, JSON.stringify(a?.llmError));
    check("A: de privacyweigering van het hoofdmodel staat erachter", !!a?.message.includes(inst("licht").hoofd.model));

    // B: hoofdmodel zonder tegoed, terugval op privacy geweigerd.
    const b = await vang("zwaar", { hoofd: tegoedFout, terugval: () => privacyFout(inst("zwaar").terugval.model) });
    check("B: het tegoed staat vooraan", !!b?.message.startsWith("Het OpenRouter-tegoed is op"), b?.message.slice(0, 120));
    check("B: type credits", b?.llmError?.type === "credits", JSON.stringify(b?.llmError));

    // C: hoofdmodel tijdelijk gelimiteerd, terugval op privacy geweigerd.
    const c = await vang("zwaar", { hoofd: limietFout, terugval: () => privacyFout(inst("zwaar").terugval.model) });
    check("C: type rate_limit en retrybaar (geen privacy)", c?.llmError?.type === "rate_limit" && c.llmError.retryable === true, JSON.stringify(c?.llmError));
    check("C: de rate limit staat vooraan", !!c?.message.startsWith("OpenRouter 429"), c?.message.slice(0, 120));
    check("C: de privacyweigering wordt genoemd", !!c?.message.includes("privacybeleid") && !!c?.message.includes(inst("zwaar").terugval.model));
    if (origBeleid === undefined) delete process.env.LLM_DATABELEID; else process.env.LLM_DATABELEID = origBeleid;
  }

  console.log("\n6. Buiten OpenRouter (directe Gemini-terugval): geen provider-veld, dat kent die endpoint niet");
  {
    const origVercel = process.env.VERCEL, origVercelEnv = process.env.VERCEL_ENV;
    delete process.env.VERCEL; delete process.env.VERCEL_ENV;
    delete process.env.LLM_BASE_URL;
    const log = mockFetch((b) => okAntwoord(String(b.model)));
    await callOpenRouter({ apiKey: "t", systemPrompt: "s", userMessage: "u", label: "privacy-direct", model: "test/model-a" });
    check("de aanroep ging niet naar OpenRouter", !log[0].url.includes("openrouter.ai"), log[0].url);
    check("en droeg geen provider-veld", !("provider" in log[0].body));
    // Op Vercel (VERCEL of VERCEL_ENV) faalt hij dicht: het privacybeleid belooft zdr bij elke aanroep.
    for (const [naam, waarde] of [["VERCEL", "1"], ["VERCEL_ENV", "production"], ["VERCEL_ENV", "preview"]] as const) {
      delete process.env.VERCEL; delete process.env.VERCEL_ENV;
      process.env[naam] = waarde;
      const opVercel = mockFetch((b) => okAntwoord(String(b.model)));
      let fout: unknown = null;
      try { await callOpenRouter({ apiKey: "t", systemPrompt: "s", userMessage: "u", label: "privacy-vercel", model: "test/model-a" }); } catch (e) { fout = e; }
      check(`op Vercel (${naam}=${waarde}) zonder LLM_BASE_URL: geweigerd, geen fetch`, fout instanceof Error && fout.name === "LLMConfigFout" && opVercel.length === 0, String(fout));
    }
    process.env.LLM_BASE_URL = OPENROUTER;
    process.env.VERCEL = "1";
    const viaOr = mockFetch((b) => okAntwoord(String(b.model)));
    await callOpenRouter({ apiKey: "t", systemPrompt: "s", userMessage: "u", label: "privacy-vercel-or", model: "test/model-a" });
    check("op Vercel via OpenRouter: gewoon, met het beleid", viaOr.length === 1 && heeftBeleid(viaOr[0].body));
    if (origVercel === undefined) delete process.env.VERCEL; else process.env.VERCEL = origVercel;
    if (origVercelEnv === undefined) delete process.env.VERCEL_ENV; else process.env.VERCEL_ENV = origVercelEnv;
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
      // De publieke catalogus (GET /api/v1/models en /api/v1/endpoints, zonder sleutel en zonder
      // klantdata) mag wel: de proefbank haalt er de prijzen voor zijn kostenschatting uit.
      return /openrouter\.ai\/api(?!\/v1\/(models|endpoints)\b)|chat\/completions/.test(code);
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
    // Drie: de chataanroep (callOpenRouter), de beslissing (callBeslissing, de Decisions API) en de
    // sleutelstand (haalSleutelStand: GET /key, zonder body, dus zonder klantdata).
    check("de client heeft precies drie fetches (chat, beslissing, sleutelstand)", fetches.length === 3, String(fetches.length));
    const sleutelFetch = client.slice(client.indexOf("export async function haalSleutelStand"));
    check("de sleutelstand is een GET naar /key zonder body", /fetch\(`\$\{llmBasis\(\)\}\/key`, \{ method: "GET"/.test(sleutelFetch) && !/body:/.test(sleutelFetch.slice(0, sleutelFetch.indexOf("finally"))));
    check("en elke fetch verstuurt de body met het beleid",
      (client.match(/metPrivacybeleid\(body\)/g) ?? []).length === 2 && (client.match(/body:\s*JSON\.stringify\(verzendBody\)/g) ?? []).length === 2);
    check("bestanden gescand", bestanden.length > 100, String(bestanden.length));
  }

  console.log(`\nRESULTAAT: ${passed} geslaagd, ${failed} gefaald\n`);
  if (failed > 0) process.exit(1);
}

run().catch((e) => { console.error(e); process.exit(1); });
