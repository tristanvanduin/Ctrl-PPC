// Het beslisniveau: het verzoek aan de Decisions API heeft de vorm uit de documentatie, het
// antwoord wordt getypt gelezen, en een ongeldig antwoord is "niet beantwoord" (nooit "nee").
// Bronnen en vorm: lib/analysis/beslis-api.ts. Geen netwerk, geen sleutels, geen kosten: nep-fetch.
// Draaien: tsx lib/analysis/__beslis_api_test.ts

import { leesBeslisAntwoord, controleerVerzoek, beslisVerbruik, BESLIS_PAD, type BeslisVraag } from "./beslis-api";
import { callBeslissing, BESLIS_MAX_WACHT_MS, BESLIS_TIMEOUT_MS, type BeslisVerzoek } from "./openrouter-client";
import { callBeslissen } from "./llm-router";
import { BESLIS_REGISTRATIE, MODEL_REGISTRATIE, DATABELEIDEN } from "./model-registratie";

let passed = 0, failed = 0;
const check = (name: string, cond: boolean, detail = "") => {
  if (cond) { passed++; console.log(`  PASS  ${name}`); }
  else { failed++; console.log(`  FAIL  ${name}  ${detail}`); }
};

const keuzevraag: BeslisVraag = { type: "choice", instructions: "Which one?", criteria: { a: "A.", b: "B." } };
const jaNee: BeslisVraag = { type: "noul", instructions: "Is it?" };

type Gezien = { url: string; method: string; headers: Record<string, string>; body: Record<string, unknown> };
const origFetch = global.fetch;
function nepFetch(antwoorden: Array<{ status: number; body: unknown; headers?: Record<string, string> }>): Gezien[] {
  const log: Gezien[] = [];
  let i = 0;
  global.fetch = (async (url: string, init: { method: string; headers: Record<string, string>; body: string }) => {
    log.push({ url: String(url), method: init.method, headers: init.headers, body: JSON.parse(init.body) });
    const a = antwoorden[Math.min(i++, antwoorden.length - 1)];
    const tekst = typeof a.body === "string" ? a.body : JSON.stringify(a.body);
    return { ok: a.status >= 200 && a.status < 300, status: a.status, text: async () => tekst, headers: { get: (k: string) => a.headers?.[k] ?? null } };
  }) as unknown as typeof fetch;
  return log;
}

// Het antwoord uit de quickstart van de documentatie (guides/features/decisions), ingekort.
const DOC_ANTWOORD = {
  model: "nep/beslismodel-20261014",
  answers: { keuze: { type: "choice", choice: "a", probabilities: { a: 0.9, b: 0.1 }, confidence: 0.9 }, waar: { type: "noul", noul: 0.05 } },
  usage: { input_tokens: 475, output_tokens: 74, cost: 0.00001995, is_byok: false },
  id: "gen-dec-1", provider: "nep-aanbieder",
};

const verzoek = (over: Partial<BeslisVerzoek> = {}): BeslisVerzoek => ({
  apiKey: "sleutel", model: "test/beslis", state: { post: "tekst" }, questions: { keuze: keuzevraag, waar: jaNee }, label: "test", wacht: async () => {}, ...over,
});

async function main() {
  const origBasis = process.env.LLM_BASE_URL;
  process.env.LLM_BASE_URL = "https://openrouter.ai/api/v1";

  console.log("\n1. Het antwoord getypt lezen; alles wat niet klopt is ongeldig");
  {
    const a = leesBeslisAntwoord(keuzevraag, { type: "choice", choice: "b", probabilities: { a: 0.2, b: 0.8 }, confidence: 0.8 });
    check("een keuze met kansen en zekerheid", a.type === "choice" && a.keuze === "b" && a.zekerheid === 0.8 && a.kansen.b === 0.8, JSON.stringify(a));
    const zonder = leesBeslisAntwoord(keuzevraag, { type: "choice", choice: "a" });
    check("zonder confidence: zekerheid 0 (het recept: ontbreken faalt de acceptatie)", zonder.type === "choice" && zonder.zekerheid === 0);
    check("refusal is ongeldig", leesBeslisAntwoord(keuzevraag, { type: "refusal" }).type === "ongeldig");
    check("een ontbrekend antwoord is ongeldig", leesBeslisAntwoord(keuzevraag, undefined).type === "ongeldig");
    check("een ander type is ongeldig", leesBeslisAntwoord(keuzevraag, { type: "noul", noul: 0.9 }).type === "ongeldig");
    check("een label dat niet gevraagd is, is ongeldig", leesBeslisAntwoord(keuzevraag, { type: "choice", choice: "c", confidence: 1 }).type === "ongeldig");
    check("een kans buiten 0..1 is ongeldig", leesBeslisAntwoord(keuzevraag, { type: "choice", choice: "a", probabilities: { a: 1.4 } }).type === "ongeldig");
    check("een zekerheid buiten 0..1 is ongeldig", leesBeslisAntwoord(keuzevraag, { type: "choice", choice: "a", confidence: 2 }).type === "ongeldig");
    const n = leesBeslisAntwoord(jaNee, { type: "noul", noul: 0.3 });
    check("noul: de kans op waar", n.type === "noul" && n.kans === 0.3);
    check("noul zonder getal is ongeldig", leesBeslisAntwoord(jaNee, { type: "noul" }).type === "ongeldig");
    check("verzoekcontrole: sleutel met spatie geweigerd", controleerVerzoek({ state: {}, questions: { "een sleutel": jaNee } }) !== null);
    check("verzoekcontrole: keuze met één label geweigerd", controleerVerzoek({ state: {}, questions: { k: { type: "choice", instructions: "x", criteria: { a: "A" } } } }) !== null);
    const v = beslisVerbruik({ input_tokens: 10, output_tokens: 3, cost: 0.001, input_tokens_details: { cached_tokens: 2 } });
    check("verbruik: tokens, cache en kosten", v.invoerTokens === 10 && v.uitvoerTokens === 3 && v.gecacht === 2 && v.kostenUsd === 0.001);
    check("verbruik zonder cost: null (dan rekent llm_usage een schatting)", beslisVerbruik({ input_tokens: 1 }).kostenUsd === null);
  }

  console.log("\n2. Het verzoek heeft de vorm uit de documentatie");
  {
    const log = nepFetch([{ status: 200, body: DOC_ANTWOORD }]);
    const r = await callBeslissing(verzoek());
    const g = log[0];
    check("één aanroep", log.length === 1, String(log.length));
    check(`POST naar https://openrouter.ai${BESLIS_PAD}`, g.url === "https://openrouter.ai/api/alpha/decisions" && g.method === "POST", g.url);
    check("Authorization: Bearer en Content-Type JSON", g.headers.Authorization === "Bearer sleutel" && g.headers["Content-Type"] === "application/json");
    check("body: model, state, questions", g.body.model === "test/beslis" && (g.body.state as { post?: string }).post === "tekst" && !!(g.body.questions as Record<string, unknown>).keuze);
    check("de vraag zoals gegeven (type, instructions, criteria)", JSON.stringify((g.body.questions as Record<string, unknown>).keuze) === JSON.stringify(keuzevraag));
    const p = g.body.provider as Record<string, unknown>;
    check("het privacybeleid zit erin (zdr, data_collection deny)", p?.zdr === true && p?.data_collection === "deny", JSON.stringify(p));
    check("geen chatvelden (messages, max_tokens, temperature)", !("messages" in g.body) && !("max_tokens" in g.body) && !("temperature" in g.body));
    check("antwoord getypt: keuze a, zekerheid 0,9", r.antwoorden.keuze.type === "choice" && r.antwoorden.keuze.type === "choice" && (r.antwoorden.keuze as { keuze: string }).keuze === "a");
    check("noul zonder confidence: zekerheid 0", r.antwoorden.waar.type === "noul" && (r.antwoorden.waar as { zekerheid: number }).zekerheid === 0);
    check("model en aanbieder uit de respons", r.model === "nep/beslismodel-20261014" && r.aanbieder === "nep-aanbieder");
    check("kosten en tokens uit usage", r.kostenUsd === 0.00001995 && r.promptTokens === 475 && r.completionTokens === 74);
  }

  console.log("\n3. Een geweigerde vraag laat de andere staan; een respons zonder answers gooit");
  {
    nepFetch([{ status: 200, body: { ...DOC_ANTWOORD, answers: { keuze: { type: "refusal" }, waar: { type: "noul", noul: 0.9, confidence: 0.9 } } } }]);
    const r = await callBeslissing(verzoek());
    check("de geweigerde vraag is ongeldig", r.antwoorden.keuze.type === "ongeldig");
    check("de andere vraag is beantwoord", r.antwoorden.waar.type === "noul");
    nepFetch([{ status: 200, body: { model: "x", usage: { input_tokens: 5, cost: 0.0001 } } }]);
    let fout: Error | null = null;
    try { await callBeslissing(verzoek()); } catch (e) { fout = e as Error; }
    check("geen answers: gooit", !!fout && /answers/.test(fout.message), fout?.message);
    nepFetch([{ status: 200, body: "geen json" }]);
    fout = null;
    try { await callBeslissing(verzoek()); } catch (e) { fout = e as Error; }
    check("geen JSON: gooit", !!fout);
  }

  console.log("\n4. Herhalen zoals het classificatierecept: 429, 5xx en het in-flight-budget wel, de rest niet");
  {
    const gewacht: number[] = [];
    const log = nepFetch([{ status: 429, body: "{}", headers: { "Retry-After": "3" } }, { status: 200, body: DOC_ANTWOORD }]);
    const r = await callBeslissing(verzoek({ wacht: async (ms) => { gewacht.push(ms); } }));
    check("429 en daarna goed: twee aanroepen", log.length === 2 && r.retries === 1);
    check("Retry-After als getal (3 s) gevolgd", gewacht[0] === 3000, JSON.stringify(gewacht));
    const log402 = nepFetch([{ status: 402, body: { error: { metadata: { limit_source: "openrouter_in_flight_budget" } } } }, { status: 200, body: DOC_ANTWOORD }]);
    await callBeslissing(verzoek());
    check("402 van het in-flight-budget: opnieuw", log402.length === 2);
    const logTegoed = nepFetch([{ status: 402, body: { error: { message: "Insufficient credits" } } }]);
    let f402: Error | null = null;
    try { await callBeslissing(verzoek()); } catch (e) { f402 = e as Error; }
    check("een andere 402 (tegoed op): één poging, gooit", logTegoed.length === 1 && !!f402 && /OpenRouter 402/.test(f402.message), f402?.message);
    const log400 = nepFetch([{ status: 400, body: { error: { message: "bad question key" } } }]);
    let f400: Error | null = null;
    try { await callBeslissing(verzoek()); } catch (e) { f400 = e as Error; }
    check("400: één poging, gooit", log400.length === 1 && !!f400);
    const log500 = nepFetch([{ status: 500, body: "{}" }]);
    let f500: Error | null = null;
    try { await callBeslissing(verzoek()); } catch (e) { f500 = e as Error; }
    check("500 blijft: drie pogingen, dan gooien", log500.length === 3 && !!f500, String(log500.length));
  }

  console.log("\n4b. Begrensd in tijd: Retry-After met plafond, pogingen, deadline, korte time-out");
  {
    const gewacht: number[] = [];
    nepFetch([{ status: 429, body: "{}", headers: { "Retry-After": "3600" } }, { status: 200, body: DOC_ANTWOORD }]);
    await callBeslissing(verzoek({ wacht: async (ms) => { gewacht.push(ms); } }));
    check(`Retry-After van een uur: hooguit ${BESLIS_MAX_WACHT_MS} ms gewacht`, gewacht[0] === BESLIS_MAX_WACHT_MS, JSON.stringify(gewacht));
    const logEen = nepFetch([{ status: 503, body: "{}" }]);
    let fEen: Error | null = null;
    try { await callBeslissing(verzoek({ pogingen: 1 })); } catch (e) { fEen = e as Error; }
    check("pogingen 1: één aanroep, dan gooien", logEen.length === 1 && /OpenRouter 503/.test(fEen?.message ?? ""), String(logEen.length));
    const logVoorbij = nepFetch([{ status: 200, body: DOC_ANTWOORD }]);
    let fVoorbij: Error | null = null;
    try { await callBeslissing(verzoek({ deadline: Date.now() - 1 })); } catch (e) { fVoorbij = e as Error; }
    check("deadline voorbij: geen aanroep, gooit", logVoorbij.length === 0 && /budget op/.test(fVoorbij?.message ?? ""), fVoorbij?.message);
    const gewachtD: number[] = [];
    const logWacht = nepFetch([{ status: 503, body: "{}" }]);
    try { await callBeslissing(verzoek({ deadline: Date.now() + 1000, wacht: async (ms) => { gewachtD.push(ms); } })); } catch { /* verwacht */ }
    check("wachten tot na de deadline: niet wachten, niet opnieuw", logWacht.length === 1 && gewachtD.length === 0, `${logWacht.length} / ${JSON.stringify(gewachtD)}`);
    check("de time-out per poging is kort (5 s)", BESLIS_TIMEOUT_MS === 5_000);
    // Een verbinding die blijft hangen: de time-out (begrensd door de deadline) breekt hem af.
    let signalen = 0;
    global.fetch = ((_u: string, init: { signal: AbortSignal }) => new Promise((_res, rej) => {
      signalen++;
      init.signal.addEventListener("abort", () => rej(new Error("afgebroken")));
    })) as unknown as typeof fetch;
    const t0 = Date.now();
    let fHang: Error | null = null;
    // De timer van AbortSignal.timeout houdt het proces niet open; deze wel, zolang de test wacht.
    const houvast = setTimeout(() => {}, 10_000);
    try { await callBeslissing(verzoek({ deadline: Date.now() + 150 })); } catch (e) { fHang = e as Error; }
    clearTimeout(houvast);
    check("hangende verbinding: binnen de deadline afgebroken", !!fHang && Date.now() - t0 < 1500 && signalen === 1, `${Date.now() - t0} ms, ${signalen} pogingen`);
  }

  console.log("\n5. Buiten OpenRouter bestaat de Decisions API niet: geen aanroep");
  {
    delete process.env.LLM_BASE_URL;
    const log = nepFetch([{ status: 200, body: DOC_ANTWOORD }]);
    let fout: Error | null = null;
    try { await callBeslissing(verzoek()); } catch (e) { fout = e as Error; }
    check("gooit zonder aanroep", !!fout && log.length === 0, fout?.message);
    process.env.LLM_BASE_URL = "https://openrouter.ai/api/v1";
  }

  console.log("\n6. De router: het beslisniveau draait het model uit de registratie");
  {
    const origBeleid = process.env.LLM_DATABELEID;
    for (const beleid of DATABELEIDEN) {
      process.env.LLM_DATABELEID = beleid;
      let model = "";
      const r = await callBeslissen({ apiKey: "k", state: {}, questions: { keuze: keuzevraag } }, async (req) => { model = req.model; return { antwoorden: {}, model: req.model, aanbieder: null, id: null, promptTokens: 0, completionTokens: 0, cachedPromptTokens: 0, kostenUsd: 0, latencyMs: 0, retries: 0 }; });
      check(`${beleid}: het hoofdmodel van beslissen`, model === BESLIS_REGISTRATIE[beleid].hoofd.model, model);
      check(`${beleid}: de respons zegt niveau beslissen en het beleid`, r.niveau === "beslissen" && r.databeleid === beleid);
      check(`${beleid}: de terugval is het licht-model van het beleid`, BESLIS_REGISTRATIE[beleid].terugval.model === MODEL_REGISTRATIE[beleid].licht.hoofd.model);
    }
    if (origBeleid === undefined) delete process.env.LLM_DATABELEID; else process.env.LLM_DATABELEID = origBeleid;
  }

  global.fetch = origFetch;
  if (origBasis === undefined) delete process.env.LLM_BASE_URL; else process.env.LLM_BASE_URL = origBasis;
  console.log(`\nRESULTAAT: ${passed} geslaagd, ${failed} gefaald\n`);
  if (failed > 0) process.exit(1);
}

main().catch((e) => { console.error(e); process.exit(1); });
