// De geverifieerde cascade (geverifieerde-cascade.ts), achter LLM_CASCADE, standaard uit.
//
// Bewaakt: uit = precies één aanroep op het hogere niveau en geen beslissing (het gedrag van
// vóór de hulpfunctie); aan = goedkoop, controle, en alleen bij een expliciete goedkeuring met
// zekerheid >= 0,8 blijft het goedkope antwoord staan. Alles wat geen goedkeuring is (afwijzing,
// twijfel, onder de drempel, weigering, fout) schaalt op: fail closed.
// Geen netwerk, geen kosten. Draaien: tsx lib/analysis/__geverifieerde_cascade_test.ts

import { draaiMetCascade, leesCascade, CASCADE_CRITERIA, type CascadeStap } from "./geverifieerde-cascade";
import type { BeslisFn } from "./zoekterm-beslisser";
import type { BeslisRespons, OpenRouterResponse } from "./openrouter-client";
import type { BeslisAntwoord } from "./beslis-api";
import type { Niveau } from "./model-registratie";

let passed = 0, failed = 0;
const check = (name: string, cond: boolean, detail = "") => {
  if (cond) { passed++; console.log(`  PASS  ${name}`); }
  else { failed++; console.log(`  FAIL  ${name}  ${detail}`); }
};

const chat = (niveau: Niveau): OpenRouterResponse => ({
  output: `antwoord van ${niveau}`, model: `nep/${niveau}`, tokensUsed: 10, promptTokens: 8, completionTokens: 2, latencyMs: 1, retries: 0,
  cachedPromptTokens: 0, parseStatus: "not_json_mode", kostenUsd: niveau === "licht" ? 0.001 : 0.02, aanbieder: "nep", niveau,
});
const beslisRespons = (sleutel: string, a: BeslisAntwoord | undefined): BeslisRespons => ({
  antwoorden: a ? { [sleutel]: a } : {}, model: "nep/beslis", aanbieder: "nep", id: null, promptTokens: 50, completionTokens: 0, cachedPromptTokens: 0, kostenUsd: 0.000002, latencyMs: 1, retries: 0,
});

function stap(log: Niveau[], faaltGoedkoop = false): CascadeStap {
  return {
    goedkoop: "licht", hoger: "zwaar", invoer: "De kosten waren 120 euro.", criterium: CASCADE_CRITERIA.alleenInvoergetallen,
    draai: async (n) => { log.push(n); if (faaltGoedkoop && n === "licht") throw new Error("afgekapt"); return chat(n); },
  };
}

async function main() {
  console.log("\n1. De instelling");
  check("leeg: uit", leesCascade({}) === false);
  check("aan: aan", leesCascade({ LLM_CASCADE: "Aan" }) === true);
  check("een typefout: uit", leesCascade({ LLM_CASCADE: "ja" }) === false);

  console.log("\n2. Uit (standaard): één aanroep op het hogere niveau, geen beslissing");
  {
    const log: Niveau[] = [];
    let beslist = 0;
    const r = await draaiMetCascade(stap(log), { beslis: async () => { beslist++; throw new Error("mag niet"); }, apiKey: "k", label: "t", aan: false });
    check("alleen zwaar", log.join(",") === "zwaar", log.join(","));
    check("geen beslisaanroep", beslist === 0);
    check("route uit, antwoord van zwaar", r.route === "uit" && r.respons.output === "antwoord van zwaar");
    const orig = process.env.LLM_CASCADE;
    delete process.env.LLM_CASCADE;
    const log2: Niveau[] = [];
    await draaiMetCascade(stap(log2), { beslis: async () => { throw new Error("mag niet"); }, apiKey: "k", label: "t" });
    check("zonder `aan` en zonder omgeving: uit", log2.join(",") === "zwaar");
    if (orig !== undefined) process.env.LLM_CASCADE = orig;
  }

  console.log("\n3. Aan: het verzoek aan de controle");
  {
    const gezien: Parameters<BeslisFn>[0][] = [];
    const sleutel = CASCADE_CRITERIA.alleenInvoergetallen.naam;
    await draaiMetCascade(stap([]), { beslis: async (o) => { gezien.push(o); return beslisRespons(sleutel, { type: "choice", keuze: "voldoet", kansen: {}, zekerheid: 0.95 }); }, apiKey: "k", label: "t", aan: true });
    const q = gezien[0].questions[sleutel];
    check("één choice-vraag met voldoet, voldoet_niet en twijfel", q?.type === "choice" && JSON.stringify(Object.keys(q.criteria)) === JSON.stringify(["voldoet", "voldoet_niet", "twijfel"]));
    const st = gezien[0].state as { input: string; output: string };
    check("state: de invoer en de uitkomst van het goedkope niveau", st.input === "De kosten waren 120 euro." && st.output === "antwoord van licht");
  }

  console.log("\n4. Aan: alleen een expliciete goedkeuring boven de drempel houdt het goedkope antwoord");
  const gevallen: Array<[string, BeslisAntwoord | "gooi" | undefined, string]> = [
    ["voldoet 0,95", { type: "choice", keuze: "voldoet", kansen: {}, zekerheid: 0.95 }, "licht"],
    ["voldoet precies 0,8", { type: "choice", keuze: "voldoet", kansen: {}, zekerheid: 0.8 }, "licht"],
    ["voldoet 0,79 (onder de drempel)", { type: "choice", keuze: "voldoet", kansen: {}, zekerheid: 0.79 }, "licht,zwaar"],
    ["voldoet_niet", { type: "choice", keuze: "voldoet_niet", kansen: {}, zekerheid: 1 }, "licht,zwaar"],
    ["twijfel", { type: "choice", keuze: "twijfel", kansen: {}, zekerheid: 1 }, "licht,zwaar"],
    ["weigering", { type: "ongeldig", reden: "refusal" }, "licht,zwaar"],
    ["geen antwoord", undefined, "licht,zwaar"],
    ["de beslissing faalt", "gooi", "licht,zwaar"],
  ];
  for (const [naam, a, verwacht] of gevallen) {
    const log: Niveau[] = [];
    const sleutel = CASCADE_CRITERIA.alleenInvoergetallen.naam;
    const r = await draaiMetCascade(stap(log), {
      beslis: async () => { if (a === "gooi") throw new Error("OpenRouter 503"); return beslisRespons(sleutel, a); },
      apiKey: "k", label: "t", aan: true,
    });
    check(`${naam}: ${verwacht}`, log.join(",") === verwacht, log.join(","));
    const eind = verwacht === "licht" ? "licht" : "zwaar";
    check(`${naam}: het antwoord komt van ${eind}`, r.respons.output === `antwoord van ${eind}` && r.niveau === eind);
    if (verwacht !== "licht") check(`${naam}: alle chatresponsen (ook de afgewezen) zijn er voor de kosten`, r.responsen.length === 2 && r.route === "opgeschaald");
  }

  console.log("\n5. Aan: een fout op het goedkope niveau schaalt op");
  {
    const log: Niveau[] = [];
    const r = await draaiMetCascade(stap(log, true), { beslis: async () => beslisRespons("x", undefined), apiKey: "k", label: "t", aan: true });
    check("licht faalde, zwaar antwoordde", log.join(",") === "licht,zwaar" && r.respons.output === "antwoord van zwaar");
    check("het oordeel zegt dat de stap faalde", /de stap faalde/.test(r.oordelen[0].reden ?? ""));
  }

  console.log(`\nRESULTAAT: ${passed} geslaagd, ${failed} gefaald\n`);
  if (failed > 0) process.exit(1);
}

main().catch((e) => { console.error(e); process.exit(1); });
