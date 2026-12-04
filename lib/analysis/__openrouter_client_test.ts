// Test voor het lege-antwoord-gat in callOpenRouter (lib/analysis/openrouter-client.ts).
// Gevonden bij de live-test van de wekelijkse LinkedIn-SOP tegen demo-greentech: het model
// verbruikte 54k tokens maar leverde content "" op, en dat werd zonder retry of foutmelding als
// een geslaagde call opgeslagen -- een leeg rapport met "saved: true", geen enkel signaal dat er
// iets misging. Mockt global fetch, geen echte netwerkaanroep of credentials nodig.
// Draaien: npx tsx lib/analysis/__openrouter_client_test.ts

import { callOpenRouter, LLMConfigFout, verbruikVanFout } from "./openrouter-client";

let passed = 0, failed = 0;
const check = (name: string, cond: boolean, detail = "") => {
  if (cond) { passed++; console.log(`  PASS  ${name}`); }
  else { failed++; console.log(`  FAIL  ${name}  ${detail}`); }
};

const origFetch = global.fetch;
function mockFetchSequence(contents: string[]): void {
  let call = 0;
  global.fetch = (async () => {
    const content = contents[Math.min(call, contents.length - 1)];
    call += 1;
    return {
      ok: true,
      status: 200,
      json: async () => ({
        id: "x", model: "test/model-a",
        choices: [{ message: { content } }],
        usage: { prompt_tokens: 1000, completion_tokens: 8192, total_tokens: 9192 },
      }),
      text: async () => "",
    };
  }) as unknown as typeof fetch;
}

async function run() {
  console.log("\n1. Normaal, niet-leeg antwoord: geen retry, geen fout");
  {
    mockFetchSequence(["# Wekelijkse Health Check\n\nAlles normaal."]);
    const result = await callOpenRouter({ apiKey: "test", model: "test/model-a", systemPrompt: "sys", userMessage: "msg", label: "test-normal" });
    check("output komt door", result.output.includes("Health Check"), result.output);
    check("geen retries", result.retries === 0, String(result.retries));
  }

  console.log("\n2. Leeg antwoord, daarna wel content: retry lost het op");
  {
    mockFetchSequence(["", "# Wekelijkse Health Check\n\nHersteld na retry."]);
    const result = await callOpenRouter({ apiKey: "test", model: "test/model-a", systemPrompt: "sys", userMessage: "msg", label: "test-retry-herstel" });
    check("uiteindelijke output is niet leeg", result.output.length > 0, result.output);
    check("retries geteld", result.retries === 1, String(result.retries));
  }

  console.log("\n3. Blijvend leeg antwoord: gooit een leesbare fout i.p.v. stil 'saved: true'");
  {
    mockFetchSequence(["", "", ""]);
    let threw = false;
    let message = "";
    try {
      await callOpenRouter({ apiKey: "test", model: "test/model-a", systemPrompt: "sys", userMessage: "msg", label: "test-blijvend-leeg" });
    } catch (e) {
      threw = true;
      message = e instanceof Error ? e.message : String(e);
    }
    check("gooit een fout in plaats van een lege string terug te geven", threw);
    check("de foutmelding noemt 'leeg antwoord'", message.includes("leeg antwoord"), message);
    check("de foutmelding noemt het label voor traceerbaarheid", message.includes("test-blijvend-leeg"), message);
  }

  console.log("\n4. JSON-mode met leeg antwoord: bestaand parseStatus-pad blijft ongewijzigd (geen throw, callers checken parseStatus zelf)");
  {
    mockFetchSequence(["", ""]);
    const result = await callOpenRouter({ apiKey: "test", model: "test/model-a", systemPrompt: "sys", userMessage: "msg", label: "test-json-leeg", jsonMode: true });
    check("geen throw in JSON-mode (bestaand gedrag: caller leest parseStatus)", result.parseStatus === "failed", result.parseStatus);
  }

  console.log("\n5. reasoningMaxTokens: stuurt OpenRouter's reasoning.max_tokens daadwerkelijk mee in de body");
  {
    let capturedBody: Record<string, unknown> | null = null;
    global.fetch = (async (_url: string, init: { body: string }) => {
      capturedBody = JSON.parse(init.body);
      return {
        ok: true, status: 200,
        json: async () => ({ id: "x", model: "test/model-a", choices: [{ message: { content: "ok" } }], usage: { prompt_tokens: 100, completion_tokens: 10, total_tokens: 110 } }),
        text: async () => "",
      };
    }) as unknown as typeof fetch;
    await callOpenRouter({ apiKey: "test", model: "test/model-a", systemPrompt: "sys", userMessage: "msg", label: "test-reasoning-budget", maxTokens: 16000, reasoningMaxTokens: 6000 });
    check("body.reasoning.max_tokens staat op de gevraagde waarde", (capturedBody as unknown as { reasoning?: { max_tokens?: number } })?.reasoning?.max_tokens === 6000, JSON.stringify(capturedBody));
  }

  console.log("\n6. reasoningMaxTokens >= maxTokens: gooit meteen (geen ruimte over voor het zichtbare antwoord), geen netwerkaanroep");
  {
    let fetchAangeroepen = false;
    global.fetch = (async () => { fetchAangeroepen = true; return { ok: true, status: 200, json: async () => ({}), text: async () => "" }; }) as unknown as typeof fetch;
    let threw = false;
    let message = "";
    try {
      await callOpenRouter({ apiKey: "test", model: "test/model-a", systemPrompt: "sys", userMessage: "msg", label: "test-reasoning-te-groot", maxTokens: 4000, reasoningMaxTokens: 4000 });
    } catch (e) {
      threw = true;
      message = e instanceof Error ? e.message : String(e);
    }
    check("gooit voordat er iets over het netwerk gaat", threw && !fetchAangeroepen, `threw=${threw} fetch=${fetchAangeroepen} msg=${message}`);
  }

  // 20 augustus 2026: een AANGRENZEND, maar apart gat in dezelfde functie -- niet leeg, wel
  // afgekapt. finish_reason "length" betekent dat de provider de completion afbrak op max_tokens,
  // geen inhoudelijk einde. Zonder deze check kwam zo'n halve tekst er gewoon doorheen als
  // "success: true": demo-greentech's biweekly-analyse eindigde letterlijk midden in een zin
  // ("...CPA ontwikkelt zich afwijkend... Dit lig[t]") en niets had dat ooit opgemerkt.
  console.log("\n7. finish_reason 'length': gooit door i.p.v. de afgekapte tekst als succes terug te geven");
  {
    function mockFinishReason(content: string, finishReason: string) {
      return {
        ok: true, status: 200,
        json: async () => ({
          id: "x", model: "test/model-a",
          choices: [{ message: { content }, finish_reason: finishReason }],
          usage: { prompt_tokens: 100, completion_tokens: 50, total_tokens: 150 },
        }),
        text: async () => "",
      };
    }

    global.fetch = (async () => mockFinishReason("Alles compleet.", "stop")) as unknown as typeof fetch;
    const okResult = await callOpenRouter({ apiKey: "test", model: "test/model-a", systemPrompt: "sys", userMessage: "msg", label: "test-finish-stop" });
    check("finish_reason 'stop': output komt gewoon door", okResult.output === "Alles compleet.", okResult.output);

    global.fetch = (async () => mockFinishReason("Halverwege afgeka", "length")) as unknown as typeof fetch;
    let threw = false, message = "";
    try {
      await callOpenRouter({ apiKey: "test", model: "test/model-a", systemPrompt: "sys", userMessage: "msg", label: "test-finish-length" });
    } catch (e) {
      threw = true;
      message = e instanceof Error ? e.message : String(e);
    }
    check("finish_reason 'length': gooit een fout i.p.v. de afgekapte tekst terug te geven", threw);
    check("de foutmelding noemt de afkapping", /afgekapt|max_tokens/i.test(message), message);

    let call = 0;
    global.fetch = (async () => {
      call += 1;
      return call === 1 ? mockFinishReason("Afgekapt op poging 1", "length") : mockFinishReason("Complete tekst op poging 2.", "stop");
    }) as unknown as typeof fetch;
    const retryResult = await callOpenRouter({ apiKey: "test", model: "test/model-a", systemPrompt: "sys", userMessage: "msg", label: "test-finish-length-retry-herstelt" });
    check("een afgekapte eerste poging herstelt via retry", retryResult.output === "Complete tekst op poging 2.", retryResult.output);
  }

  console.log("\n8. Werkelijke kosten en aanbieder uit de respons (usage.cost, routeringsmetadata)");
  {
    let headers: Record<string, string> = {};
    let body: Record<string, unknown> = {};
    global.fetch = (async (_url: string, init: { body: string; headers: Record<string, string> }) => {
      headers = init.headers;
      body = JSON.parse(init.body);
      return {
        ok: true, status: 200,
        json: async () => ({
          id: "x", model: "test/model-a",
          choices: [{ message: { content: "ok" }, finish_reason: "stop" }],
          usage: { prompt_tokens: 1000, completion_tokens: 200, total_tokens: 1200, cost: 0.00123 },
          openrouter_metadata: { endpoints: { available: [{ provider: "Eerste", selected: false }, { provider: "Gekozen", selected: true }] } },
        }),
        text: async () => "",
      };
    }) as unknown as typeof fetch;
    const r = await callOpenRouter({ apiKey: "test", model: "test/model-a", systemPrompt: "sys", userMessage: "msg", label: "test-kosten" });
    check("usage.cost komt als kostenUsd door", r.kostenUsd === 0.00123, String(r.kostenUsd));
    check("de gekozen aanbieder uit de metadata", r.aanbieder === "Gekozen", String(r.aanbieder));
    check("de metadata-header wordt gevraagd", headers["X-OpenRouter-Metadata"] === "enabled", JSON.stringify(headers));
    check("geen verouderde usage.include in de body (heeft geen effect meer)", !("usage" in body), JSON.stringify(body));

    global.fetch = (async () => ({
      ok: true, status: 200,
      json: async () => ({ id: "x", model: "test/model-a", provider: "Oud", choices: [{ message: { content: "ok" }, finish_reason: "stop" }], usage: { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 } }),
      text: async () => "",
    })) as unknown as typeof fetch;
    const zonder = await callOpenRouter({ apiKey: "test", model: "test/model-a", systemPrompt: "sys", userMessage: "msg", label: "test-zonder-kosten" });
    check("zonder usage.cost: kostenUsd null (geen verzonnen nul)", zonder.kostenUsd === null, String(zonder.kostenUsd));
    check("het oudere top-level provider-veld werkt ook", zonder.aanbieder === "Oud", String(zonder.aanbieder));
  }

  console.log("\n9. Redeneerinspanning en aanbieders overslaan gaan in de body");
  {
    const vorige = process.env.LLM_BASE_URL;
    process.env.LLM_BASE_URL = "https://openrouter.ai/api/v1";
    let body: Record<string, unknown> = {};
    global.fetch = (async (_url: string, init: { body: string }) => {
      body = JSON.parse(init.body);
      return { ok: true, status: 200, json: async () => ({ id: "x", model: "test/model-a", choices: [{ message: { content: "ok" }, finish_reason: "stop" }] }), text: async () => "" };
    }) as unknown as typeof fetch;
    await callOpenRouter({ apiKey: "test", model: "test/model-a", systemPrompt: "s", userMessage: "u", label: "test-effort", reasoningEffort: "none", negeerAanbieders: ["google-vertex"] });
    const prov = body.provider as { ignore?: string[]; zdr?: boolean } | undefined;
    check("reasoning.effort staat in de body", (body.reasoning as { effort?: string } | undefined)?.effort === "none", JSON.stringify(body.reasoning));
    check("provider.ignore staat in de body", prov?.ignore?.[0] === "google-vertex", JSON.stringify(prov));
    check("en het privacybeleid staat er nog steeds bij", prov?.zdr === true, JSON.stringify(prov));
    if (vorige === undefined) delete process.env.LLM_BASE_URL; else process.env.LLM_BASE_URL = vorige;

    let gegooid: unknown = null;
    try {
      await callOpenRouter({ apiKey: "test", model: "test/model-a", systemPrompt: "s", userMessage: "u", label: "test-beide", maxTokens: 9000, reasoningMaxTokens: 100, reasoningEffort: "low" });
    } catch (e) { gegooid = e; }
    check("budget en inspanning samen: een configuratiefout", gegooid instanceof LLMConfigFout, String(gegooid));

    let zonderModel: unknown = null;
    try {
      await callOpenRouter({ apiKey: "test", model: "", systemPrompt: "s", userMessage: "u", label: "test-geen-model" });
    } catch (e) { zonderModel = e; }
    check("zonder model geen standaardmodel maar een configuratiefout", zonderModel instanceof LLMConfigFout, String(zonderModel));
  }

  console.log("\n10. Ook een afgekapte (en dus wel afgerekende) poging telt in de kosten");
  {
    // Een afgekapt antwoord wordt gefactureerd en daarna opnieuw geprobeerd. Vroeger meldde de
    // respons alleen de geslaagde poging: 0,001 terwijl er 0,051 afgerekend was.
    let n = 0;
    const antwoord = (eerste: boolean) => ({
      ok: true, status: 200,
      json: async () => ({
        id: "x", model: "test/model-a",
        choices: [{ message: { content: eerste ? "afgek" : "ok antwoord" }, finish_reason: eerste ? "length" : "stop" }],
        usage: { prompt_tokens: 1000, completion_tokens: eerste ? 8000 : 100, total_tokens: eerste ? 9000 : 1100, cost: eerste ? 0.05 : 0.001 },
      }),
      text: async () => "",
    });
    global.fetch = (async () => { n += 1; return antwoord(n === 1); }) as unknown as typeof fetch;
    const r = await callOpenRouter({ apiKey: "test", model: "test/model-a", systemPrompt: "s", userMessage: "u", label: "test-kosten-herhaal" });
    check("twee pogingen", n === 2, String(n));
    check("kostenUsd is de som van beide pogingen (0,051), niet alleen de geslaagde", Math.abs((r.kostenUsd ?? 0) - 0.051) < 1e-9, String(r.kostenUsd));
    check("verlorenKostenUsd is de afgekapte poging (0,05)", Math.abs((r.verlorenKostenUsd ?? 0) - 0.05) < 1e-9, String(r.verlorenKostenUsd));
    check("de tokens van beide pogingen tellen mee", r.promptTokens === 2000 && r.completionTokens === 8100 && r.tokensUsed === 10100, `${r.promptTokens}/${r.completionTokens}/${r.tokensUsed}`);

    // Faalt hij op elke poging, dan hangt het afgerekende verbruik aan de fout.
    global.fetch = (async () => antwoord(true)) as unknown as typeof fetch;
    let fout: unknown = null;
    try { await callOpenRouter({ apiKey: "test", model: "test/model-a", systemPrompt: "s", userMessage: "u", label: "test-kosten-alles-afgekapt" }); } catch (e) { fout = e; }
    const v = verbruikVanFout(fout);
    check("drie afgekapte pogingen: de fout draagt 0,15 aan verbruik", fout instanceof Error && Math.abs((v.kostenUsd ?? 0) - 0.15) < 1e-9 && v.completionTokens === 24000, JSON.stringify(v));

    // Een geslaagde eerste poging: niets verloren, hetzelfde als vroeger.
    global.fetch = (async () => antwoord(false)) as unknown as typeof fetch;
    const enkel = await callOpenRouter({ apiKey: "test", model: "test/model-a", systemPrompt: "s", userMessage: "u", label: "test-kosten-enkel" });
    check("één poging: kostenUsd is die poging, niets verloren", enkel.kostenUsd === 0.001 && !enkel.verlorenKostenUsd && enkel.promptTokens === 1000, JSON.stringify({ k: enkel.kostenUsd, v: enkel.verlorenKostenUsd }));
  }

  global.fetch = origFetch;
  console.log(`\nRESULTAAT: ${passed} geslaagd, ${failed} gefaald\n`);
  if (failed > 0) process.exit(1);
}

run();
