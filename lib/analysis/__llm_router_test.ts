// De router: een aanroeper kiest een niveau, de router kiest het model uit de registratie.
// Geen netwerk, geen sleutels, geen kosten: de modelaanroep is een nep-callFn of een nep-fetch.
// Draaien: tsx lib/analysis/__llm_router_test.ts

import { callNiveau, callProefModel, actiefDatabeleid, verzoekVoorKeuze, proefInstelling } from "./llm-router";
import { LLMConfigFout, metVerbruik, verbruikVanFout, type OpenRouterRequest, type OpenRouterResponse } from "./openrouter-client";
import { MODEL_REGISTRATIE, NIVEAUS, DATABELEIDEN, leesDatabeleid, niveauKeten, redeneerruimte, type Niveau } from "./model-registratie";

let passed = 0, failed = 0;
function check(name: string, cond: boolean, detail = "") {
  if (cond) { passed++; console.log("  PASS  " + name); }
  else { failed++; console.log("  FAIL  " + name + "  " + detail); }
}
function nepRespons(model: string): OpenRouterResponse {
  return { output: "ok", model, tokensUsed: 1, promptTokens: 1, completionTokens: 0, latencyMs: 1, retries: 0, cachedPromptTokens: 0, parseStatus: "not_json_mode", kostenUsd: 0.001, aanbieder: "nep" };
}
const verzoek = { apiKey: "x", systemPrompt: "s", userMessage: "u", label: "test" };

async function main() {
  const origBeleid = process.env.LLM_DATABELEID;

  console.log("\n1. Het databeleid uit de omgeving");
  check("leeg is safety_retention (voorlopig; alleen het hoofdmodel van midden bleef daarmee gelijk)", leesDatabeleid({}).beleid === "safety_retention");
  check("strikt", leesDatabeleid({ LLM_DATABELEID: "strikt" }).beleid === "strikt");
  check("safety_retention", leesDatabeleid({ LLM_DATABELEID: "safety_retention" }).beleid === "safety_retention");
  const typo = leesDatabeleid({ LLM_DATABELEID: "safety-retentoin" });
  check("een typefout wordt strikt, nooit ruimer", typo.beleid === "strikt" && typo.onleesbaar === "safety-retentoin", JSON.stringify(typo));
  check("actiefDatabeleid leest dezelfde regel", actiefDatabeleid({ LLM_DATABELEID: "strikt" }) === "strikt");

  console.log("\n2. Elk niveau: hoofdmodel eerst, bij een fout de terugval bij een andere aanbieder");
  for (const beleid of DATABELEIDEN) {
    process.env.LLM_DATABELEID = beleid;
    for (const niveau of NIVEAUS) {
      const [hoofd, terugval] = niveauKeten(niveau, beleid);
      const gezien: string[] = [];
      const faaltEerst = async (req: OpenRouterRequest) => {
        gezien.push(req.model);
        if (req.model === hoofd.model) throw new Error("OpenRouter 500: hoofdmodel faalt");
        return nepRespons(req.model);
      };
      const r = await callNiveau(niveau, verzoek, faaltEerst);
      check(`${beleid}/${niveau}: eerst ${hoofd.model}, daarna ${terugval.model}`, gezien.join(",") === `${hoofd.model},${terugval.model}`, gezien.join(","));
      check(`${beleid}/${niveau}: de respons zegt niveau en beleid`, r.niveau === niveau && r.databeleid === beleid, `${r.niveau}/${r.databeleid}`);
      check(`${beleid}/${niveau}: terugval bij een andere aanbieder`, hoofd.model.split("/")[0] !== terugval.model.split("/")[0]);
      const goed: string[] = [];
      await callNiveau(niveau, verzoek, async (req) => { goed.push(req.model); return nepRespons(req.model); });
      check(`${beleid}/${niveau}: zonder fout alleen het hoofdmodel`, goed.length === 1 && goed[0] === hoofd.model, goed.join(","));
    }
  }

  console.log("\n3. Strikt: geen model dat alleen met safety retention draait, en die aanbieder overgeslagen");
  for (const niveau of NIVEAUS) {
    for (const keuze of niveauKeten(niveau, "strikt")) {
      // Google-modellen op Vertex hebben sinds 18 oktober 2026 alleen safety-retention-endpoints.
      check(`strikt/${niveau}: ${keuze.model} is geen Google-model`, !keuze.model.startsWith("google/"));
      if (keuze.model.startsWith("deepseek/")) {
        check(`strikt/${niveau}: ${keuze.model} slaat google-vertex over (zijn enige safety-retention-endpoint)`, keuze.negeer?.includes("google-vertex") === true, JSON.stringify(keuze.negeer));
      }
    }
  }
  for (const niveau of NIVEAUS) {
    for (const keuze of niveauKeten(niveau, "safety_retention")) {
      check(`safety_retention/${niveau}: ${keuze.model} slaat niets over`, !keuze.negeer || keuze.negeer.length === 0);
    }
  }
  check("safety_retention: licht en midden draaien het model dat midden vóór de registratie draaide (Google)",
    MODEL_REGISTRATIE.safety_retention.licht.hoofd.model.startsWith("google/") && MODEL_REGISTRATIE.safety_retention.midden.hoofd.model.startsWith("google/"));

  console.log("\n4. Redeneren: budget of inspanning, en maxTokens is het zichtbare antwoord PLUS de redeneerruimte");
  for (const beleid of DATABELEIDEN) {
    for (const niveau of NIVEAUS) {
      const inst = MODEL_REGISTRATIE[beleid][niveau];
      for (const keuze of [inst.hoofd, inst.terugval]) {
        const req = verzoekVoorKeuze(keuze, { ...verzoek, maxTokens: 2048 }, inst.maxTokens);
        check(`${beleid}/${niveau}/${keuze.model}: maxTokens = 2048 + redeneerruimte`, req.maxTokens === 2048 + redeneerruimte(keuze), String(req.maxTokens));
        if (keuze.redeneren.soort === "budget") {
          check(`  budget gaat als reasoningMaxTokens, kleiner dan maxTokens`, req.reasoningMaxTokens === keuze.redeneren.tokens && req.reasoningMaxTokens! < req.maxTokens! && req.reasoningEffort === undefined);
        } else {
          check(`  inspanning gaat als reasoningEffort`, req.reasoningEffort === keuze.redeneren.inspanning && req.reasoningMaxTokens === undefined);
        }
        const standaard = verzoekVoorKeuze(keuze, verzoek, inst.maxTokens);
        check(`  zonder maxTokens: de standaard van het niveau`, standaard.maxTokens === inst.maxTokens + redeneerruimte(keuze), String(standaard.maxTokens));
        check(`  temperatuur 0 tenzij de aanroeper iets zegt`, standaard.temperature === 0 && verzoekVoorKeuze(keuze, { ...verzoek, temperature: 0.3 }, 1).temperature === 0.3);
      }
    }
  }

  // Maandmeting 6 december 2026: het zware hoofdmodel dacht over zijn budget heen en de hele
  // max_tokens raakte op (afgekapt, drie pogingen, terugval van 10 minuten). De marge gaat in
  // max_tokens, niet in het denkbudget, en een budgetmodel zonder marge houdt zijn oude ruimte.
  for (const beleid of DATABELEIDEN) {
    const zwaar = MODEL_REGISTRATIE[beleid].zwaar;
    const r = zwaar.hoofd.redeneren;
    if (r.soort !== "budget") continue;
    const req = verzoekVoorKeuze(zwaar.hoofd, verzoek, zwaar.maxTokens);
    check(`${beleid}/zwaar: ruimte voor zichtbaar antwoord, budget en een marge van minstens 16000`,
      (r.marge ?? 0) >= 16000 && req.maxTokens === zwaar.maxTokens + r.tokens + (r.marge ?? 0) && req.reasoningMaxTokens === r.tokens, String(req.maxTokens));
  }
  check("budget zonder marge: ruimte is alleen het budget", redeneerruimte({ redeneren: { soort: "budget", tokens: 6000 } }) === 6000);

  console.log("\n5. De narrative-fout: een kort antwoord op het zware niveau draait op het hoofdmodel, niet stil op de terugval");
  {
    // Vroeger: maxTokens 2048 met een denkbudget van 6000 -> callOpenRouter gooide, de laag ving dat
    // en nam zonder melding het reservemodel. Nu door de echte client met een nep-fetch.
    const origFetch = global.fetch;
    const origBasis = process.env.LLM_BASE_URL;
    process.env.LLM_BASE_URL = "https://openrouter.ai/api/v1";
    for (const beleid of DATABELEIDEN) {
      process.env.LLM_DATABELEID = beleid;
      const bodies: Record<string, unknown>[] = [];
      global.fetch = (async (_url: string, init: { body: string }) => {
        const body = JSON.parse(init.body) as Record<string, unknown>;
        bodies.push(body);
        return { ok: true, status: 200, json: async () => ({ id: "x", model: body.model, choices: [{ message: { content: "{}" }, finish_reason: "stop" }], usage: { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2, cost: 0.0001 } }), text: async () => "" };
      }) as unknown as typeof fetch;
      const r = await callNiveau("zwaar", { ...verzoek, maxTokens: 2048, jsonMode: true, label: "channel-report-test" });
      const hoofd = MODEL_REGISTRATIE[beleid].zwaar.hoofd;
      check(`${beleid}: één aanroep, op het hoofdmodel`, bodies.length === 1 && r.model === hoofd.model, `${bodies.length} ${r.model}`);
      const b = bodies[0] as { max_tokens?: number; reasoning?: { max_tokens?: number; effort?: string } };
      if (b.reasoning?.max_tokens !== undefined) {
        check(`${beleid}: max_tokens ligt boven het denkbudget, met 2048 (plus de marge) over voor het antwoord`, b.max_tokens === 2048 + redeneerruimte(hoofd) && b.reasoning.max_tokens < b.max_tokens! - 2048, JSON.stringify(b));
      }
      check(`${beleid}: de werkelijke kosten komen mee`, r.kostenUsd === 0.0001);
    }
    global.fetch = origFetch;
    if (origBasis === undefined) delete process.env.LLM_BASE_URL; else process.env.LLM_BASE_URL = origBasis;
  }

  console.log("\n6. Een configuratiefout valt NIET terug op het reservemodel");
  {
    process.env.LLM_DATABELEID = "strikt";
    const gezien: string[] = [];
    let fout: unknown = null;
    try {
      await callNiveau("zwaar", verzoek, async (req) => { gezien.push(req.model); throw new LLMConfigFout("verkeerd ingesteld"); });
    } catch (e) { fout = e; }
    check("de fout komt door", fout instanceof LLMConfigFout, String(fout));
    check("alleen het hoofdmodel is geprobeerd", gezien.length === 1, gezien.join(","));
  }

  console.log("\n7. callProefModel (alleen de proefbank): precies het opgegeven model, geen terugval");
  {
    const gezien: string[] = [];
    let fout: unknown = null;
    try {
      await callProefModel("proef/kandidaat-1", verzoek, async (req) => { gezien.push(req.model); throw new Error("OpenRouter 500: kapot"); });
    } catch (e) { fout = e; }
    check("één poging op het opgegeven model", gezien.join(",") === "proef/kandidaat-1", gezien.join(","));
    check("de fout komt door, geen ander model", fout instanceof Error);
    const r = await callProefModel("proef/kandidaat-1", verzoek, async (req) => { check("temperatuur 0", req.temperature === 0); return nepRespons(req.model); });
    check("het antwoord komt van het opgegeven model", r.model === "proef/kandidaat-1");
  }

  console.log("\n7b. De proefbank draait een kandidaat zoals de registratie hem op een niveau zou draaien");
  {
    // Een kandidaat die al op het niveau staat: dezelfde redeneerinstelling, dezelfde overgeslagen
    // aanbieders en de redeneerruimte bovenop maxTokens, precies als callNiveau.
    for (const beleid of DATABELEIDEN) for (const niveau of NIVEAUS) {
      const [hoofd] = niveauKeten(niveau, beleid);
      let proefVerzoek: OpenRouterRequest | null = null;
      await callProefModel({ model: hoofd.model, niveau, beleid }, { ...verzoek, maxTokens: 4096 }, async (req) => { proefVerzoek = req; return nepRespons(req.model); });
      const echt = verzoekVoorKeuze(hoofd, { ...verzoek, maxTokens: 4096 }, MODEL_REGISTRATIE[beleid][niveau].maxTokens);
      const p = proefVerzoek as OpenRouterRequest | null;
      check(`${beleid}/${niveau}: proef = productie (model, maxTokens, redeneren, negeer)`,
        p !== null && p.model === echt.model && p.maxTokens === echt.maxTokens && p.reasoningEffort === echt.reasoningEffort &&
        p.reasoningMaxTokens === echt.reasoningMaxTokens && JSON.stringify(p.negeerAanbieders ?? []) === JSON.stringify(echt.negeerAanbieders ?? []),
        JSON.stringify({ p, echt }));
    }
    // Het zware hoofdmodel heeft een vast denkbudget; zonder de ruimte erbovenop at het denken de
    // 4096 tokens van de replay op en eindigde de proef op length.
    const zwaar = MODEL_REGISTRATIE.strikt.zwaar.hoofd;
    let zwaarVerzoek: OpenRouterRequest | null = null;
    await callProefModel({ model: zwaar.model, niveau: "zwaar", beleid: "strikt" }, { ...verzoek, maxTokens: 4096 }, async (req) => { zwaarVerzoek = req; return nepRespons(req.model); });
    check("het denkbudget komt bovenop de 4096 zichtbare tokens", (zwaarVerzoek as OpenRouterRequest | null)?.maxTokens === 4096 + redeneerruimte(zwaar), String((zwaarVerzoek as OpenRouterRequest | null)?.maxTokens));

    let fout: unknown = null;
    try { proefInstelling({ model: "proef/nieuw-1", niveau: "midden", beleid: "strikt" }); } catch (e) { fout = e; }
    check("een nieuwe kandidaat op een niveau zonder redeneerinstelling: een configuratiefout", fout instanceof LLMConfigFout, String(fout));
    const nieuw = proefInstelling({ model: "proef/nieuw-1", niveau: "midden", beleid: "strikt", redeneren: { soort: "inspanning", inspanning: "high", reserve: 8000 } });
    check("onder strikt slaat een nieuwe kandidaat standaard google-vertex over", JSON.stringify(nieuw.keuze.negeer) === JSON.stringify(["google-vertex"]) && nieuw.bron === "opgegeven", JSON.stringify(nieuw));
    const sr = proefInstelling({ model: "proef/nieuw-1", niveau: "midden", beleid: "safety_retention", redeneren: { soort: "inspanning", inspanning: "low", reserve: 2000 } });
    check("onder safety_retention niet", sr.keuze.negeer === undefined, JSON.stringify(sr));
    check("alleen een model-id: modelstandaard, en dat staat erbij", proefInstelling("proef/beoordelaar-1").bron === "modelstandaard");
    let kaal: OpenRouterRequest | null = null;
    await callProefModel("proef/beoordelaar-1", verzoek, async (req) => { kaal = req; return nepRespons(req.model); });
    check("een beoordelaar zonder niveau krijgt geen redeneerinstelling", (kaal as OpenRouterRequest | null)?.reasoningEffort === undefined && (kaal as OpenRouterRequest | null)?.reasoningMaxTokens === undefined);
  }

  console.log("\n7c. De kosten van een mislukt hoofdmodel tellen bij de terugval op");
  {
    process.env.LLM_DATABELEID = "strikt";
    const [hoofd, terugval] = niveauKeten("midden", "strikt");
    const r = await callNiveau("midden", verzoek, async (req) => {
      if (req.model === hoofd.model) {
        // Afgekapt op elke poging: afgerekend, maar geen antwoord.
        throw metVerbruik(new Error("OpenRouter-respons afgekapt op max_tokens"), { kostenUsd: 0.04, promptTokens: 3000, completionTokens: 9000, tokensUsed: 12000, cachedPromptTokens: 0 });
      }
      return { ...nepRespons(req.model), kostenUsd: 0.002, promptTokens: 1000, completionTokens: 100, tokensUsed: 1100 };
    });
    check("de terugval bediende", r.model === terugval.model);
    check("kostenUsd = terugval + mislukt hoofdmodel (0,042)", Math.abs((r.kostenUsd ?? 0) - 0.042) < 1e-9, String(r.kostenUsd));
    check("verlorenKostenUsd = het mislukte hoofdmodel (0,04)", Math.abs((r.verlorenKostenUsd ?? 0) - 0.04) < 1e-9, String(r.verlorenKostenUsd));
    check("de tokens tellen ook op", r.promptTokens === 4000 && r.completionTokens === 9100, `${r.promptTokens}/${r.completionTokens}`);

    let fout: unknown = null;
    try {
      await callNiveau("midden", verzoek, async () => { throw metVerbruik(new Error("OpenRouter 500: kapot"), { kostenUsd: 0.01, promptTokens: 1, completionTokens: 1, tokensUsed: 2, cachedPromptTokens: 0 }); });
    } catch (e) { fout = e; }
    check("faalt de hele keten, dan draagt de fout het verbruik van beide (0,02)", Math.abs((verbruikVanFout(fout).kostenUsd ?? 0) - 0.02) < 1e-9, JSON.stringify(verbruikVanFout(fout)));
  }

  console.log("\n8. Elk niveau heeft een zinnige standaard en een schattingsprijs");
  for (const beleid of DATABELEIDEN) for (const niveau of NIVEAUS as readonly Niveau[]) {
    const i = MODEL_REGISTRATIE[beleid][niveau];
    check(`${beleid}/${niveau}: maxTokens > 0`, i.maxTokens > 0);
    for (const k of [i.hoofd, i.terugval]) {
      check(`${beleid}/${niveau}/${k.model}: schattingsprijs > 0`, k.schattingUsdPer1M.in > 0 && k.schattingUsdPer1M.uit > 0);
      check(`${beleid}/${niveau}/${k.model}: aanbieder benoemd`, k.aanbieder.length > 0);
    }
  }

  if (origBeleid === undefined) delete process.env.LLM_DATABELEID; else process.env.LLM_DATABELEID = origBeleid;
  console.log("\nRESULTAAT: " + passed + " geslaagd, " + failed + " gefaald\n");
  if (failed > 0) process.exit(1);
}
main().catch((e) => { console.error(e); process.exit(1); });
