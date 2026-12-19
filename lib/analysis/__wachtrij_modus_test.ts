// Test: de wachtrijmodus (lib/analysis/wachtrij-modus.ts) in callOpenRouter en de router. Met een nep-fetch, geen kosten.
// Draaien: tsx lib/analysis/__wachtrij_modus_test.ts
//
// In de modus: een 429 wacht (Retry-After, begrensd op 30 s; anders 5, 15, 30 s) en herhaalt HETZELFDE model, nooit de
// terugval; het wachtbudget van 120 s per run wordt gerespecteerd; daarna een OverbelastFout met code rate_limit.
// Tegenvoorbeeld 5 uit het bouwplan: een 429 die stil op de terugval landde. En: een privacyweigering valt ook in de modus
// nog terug. Buiten de modus verandert er niets (een 429 gaat zoals altijd naar de terugval).

import { callNiveau } from "./llm-router";
import { niveauKeten, leesDatabeleid } from "./model-registratie";
import {
  MAX_RETRY_AFTER_MS, WACHTBUDGET_RUN_MS, isOverbelastFout, isOverbelastStatus, metWachtrijModus, nieuweWachtrijModus, volgendeWacht,
} from "./wachtrij-modus";
import { metWachtrijModusVoorVerzoek, vervolgNaRespons, isWachtrijVerzoek } from "./wachtrij-route";
import type { OpenRouterRequest, OpenRouterResponse } from "./openrouter-client";

let passed = 0, failed = 0;
function check(label: string, cond: boolean, detail = ""): void {
  if (cond) passed += 1;
  else { failed += 1; console.error(`  FAIL  ${label}  ${detail}`); }
}

process.env.LLM_BASE_URL = "https://openrouter.ai/api/v1";
const beleid = leesDatabeleid().beleid;
const [hoofd, terugval] = niveauKeten("midden", beleid);
const echteFetch = globalThis.fetch;

type Antwoord = { status: number; tekst?: string; retryAfter?: string };
function nepFetch(plan: (model: string, n: number) => Antwoord, log: string[]): typeof fetch {
  let n = 0;
  return (async (_u: unknown, init?: { body?: unknown }) => {
    const body = JSON.parse(String(init?.body ?? "{}")) as { model: string };
    log.push(body.model);
    const a = plan(body.model, n++);
    if (a.status !== 200) return new Response(a.tekst ?? "{\"error\":{}}", { status: a.status, headers: a.retryAfter ? { "Retry-After": a.retryAfter } : {} });
    return new Response(JSON.stringify({ model: body.model, choices: [{ message: { content: "goed" }, finish_reason: "stop" }], usage: { prompt_tokens: 10, completion_tokens: 5, total_tokens: 15, cost: 0.0001 } }), { status: 200 });
  }) as typeof fetch;
}
const verzoek = { apiKey: "nep", systemPrompt: "s", userMessage: "u", label: "test" };

async function main(): Promise<void> {
  // De pure regels.
  {
    const m = nieuweWachtrijModus();
    check("Retry-After 3 s: 3 s", volgendeWacht(m, "3", 0) === 3000);
    check("Retry-After 100 s: begrensd op 30 s", volgendeWacht(m, "100", 1) === MAX_RETRY_AFTER_MS);
    check("zonder Retry-After: 30 s bij de derde", volgendeWacht(m, null, 2) === 30_000);
    check("een vierde keer per aanroep: nee", volgendeWacht(m, null, 3) === null);
    const vol = nieuweWachtrijModus();
    vol.gewachtMs = WACHTBUDGET_RUN_MS - 4000;
    check("boven het wachtbudget van de run: nee", volgendeWacht(vol, null, 0) === null);
    check("429 is overbelasting", isOverbelastStatus(429, ""));
    check("502/503 zonder privacytekst ook", isOverbelastStatus(502, "") && isOverbelastStatus(503, "upstream overloaded"));
    check("een privacyweigering (503 routing requirements) NIET", !isOverbelastStatus(503, "There is no available model provider that meets your routing requirements"));
    check("402 van het in-flight-budget wel", isOverbelastStatus(402, JSON.stringify({ error: { metadata: { limit_source: "openrouter_in_flight_budget" } } })));
    check("een gewone 402 (tegoed op) niet", !isOverbelastStatus(402, "{\"error\":{\"message\":\"Insufficient credits\"}}"));
  }

  // In de modus: twee 429's met Retry-After, dan goed: hetzelfde model, geen terugval.
  {
    const log: string[] = [];
    const geslapen: number[] = [];
    globalThis.fetch = nepFetch((_m, n) => (n < 2 ? { status: 429, retryAfter: "3" } : { status: 200 }), log);
    const modus = nieuweWachtrijModus({ slaap: async (ms) => { geslapen.push(ms); } });
    const r = await metWachtrijModus(modus, () => callNiveau("midden", verzoek));
    check("429, 429, 200: antwoord van het hoofdmodel", r.model === hoofd.model);
    check("drie aanroepen, alle drie op het hoofdmodel (geen terugval)", log.length === 3 && log.every((m) => m === hoofd.model), log.map((m) => (m === hoofd.model ? "hoofd" : "ANDER")).join(","));
    check("gewacht met Retry-After (2 x 3 s)", geslapen.join(",") === "3000,3000");
    check("geen terugval geteld", modus.terugvallen === 0 && modus.gewachtMs === 6000);
  }

  // In de modus: de 429 houdt aan: drie keer wachten (5, 15, 30 s), dan OverbelastFout, en NOOIT de terugval.
  {
    const log: string[] = [];
    const geslapen: number[] = [];
    globalThis.fetch = nepFetch(() => ({ status: 429 }), log);
    const modus = nieuweWachtrijModus({ slaap: async (ms) => { geslapen.push(ms); } });
    let fout: unknown = null;
    try { await metWachtrijModus(modus, () => callNiveau("midden", verzoek)); } catch (e) { fout = e; }
    check("aanhoudende 429: OverbelastFout", isOverbelastFout(fout) || /OpenRouter 429/.test(String((fout as Error)?.message)), String(fout));
    check("met code rate_limit (OpenRouter 429 in de melding)", /OpenRouter 429/.test(String((fout as Error)?.message)));
    check("wachtschema 5, 15, 30 s", geslapen.join(",") === "5000,15000,30000", geslapen.join(","));
    check("tegenvoorbeeld 5: geen enkele aanroep op de terugval", log.every((m) => m === hoofd.model) && !log.includes(terugval.model));
  }

  // Het wachtbudget van 120 s per run: over meerdere aanroepen samen.
  {
    const log: string[] = [];
    let gewacht = 0;
    globalThis.fetch = nepFetch(() => ({ status: 429, retryAfter: "25" }), log);
    const modus = nieuweWachtrijModus({ slaap: async (ms) => { gewacht += ms; } });
    for (let i = 0; i < 4; i++) {
      try { await metWachtrijModus(modus, () => callNiveau("midden", verzoek)); } catch { /* verwacht */ }
    }
    check("het wachtbudget van de run (120 s) is nooit overschreden", gewacht <= WACHTBUDGET_RUN_MS && modus.gewachtMs === gewacht, String(gewacht));
    check("en het is op (de laatste aanroepen wachtten niet meer)", gewacht >= WACHTBUDGET_RUN_MS - 25_000, String(gewacht));
  }

  // Tegenvoorbeeld: een privacyweigering valt ook in de modus nog terug (bestaand gedrag, wel geteld).
  {
    const log: string[] = [];
    globalThis.fetch = nepFetch((m) => (m === hoofd.model ? { status: 503, tekst: "There is no available model provider that meets your routing requirements" } : { status: 200 }), log);
    const modus = nieuweWachtrijModus({ slaap: async () => {} });
    const r = await metWachtrijModus(modus, () => callNiveau("midden", verzoek));
    check("privacyweigering in de modus: de terugval antwoordt", r.model === terugval.model);
    check("en de terugval is geteld voor de meting", modus.terugvallen === 1);
  }
  globalThis.fetch = echteFetch;

  // Buiten de modus verandert er niets: een 429 gaat naar de terugval (met een nep-aanroeper, zonder echte wachttijd).
  {
    const gevraagd: string[] = [];
    const callFn = async (req: OpenRouterRequest): Promise<OpenRouterResponse> => {
      gevraagd.push(req.model!);
      if (req.model === hoofd.model) throw new Error("OpenRouter 429: rate limited");
      return { output: "ok", model: req.model!, tokensUsed: 1, promptTokens: 1, completionTokens: 0, latencyMs: 1, retries: 0, parseStatus: "not_json_mode" } as OpenRouterResponse;
    };
    const r = await callNiveau("midden", verzoek, callFn);
    check("buiten de modus: 429 valt terug zoals altijd", r.model === terugval.model && gevraagd.length === 2);
    const inModus: string[] = [];
    let fout: unknown = null;
    try {
      await metWachtrijModus(nieuweWachtrijModus(), () => callNiveau("midden", verzoek, async (req) => { inModus.push(req.model!); return callFn(req); }));
    } catch (e) { fout = e; }
    check("in de modus: dezelfde 429 gaat NIET naar de terugval", fout !== null && inModus.length === 1 && inModus[0] === hoofd.model);
    // Review 19 december 2026: ook een time-out en een netwerkfout niet (onder last het gewone symptoom).
    for (const [naam, melding] of [["time-out", "Request timed out after 120000ms"], ["netwerkfout", "fetch failed: ECONNRESET"]] as const) {
      const gev: string[] = [];
      let f: unknown = null;
      const faal = async (req: OpenRouterRequest): Promise<OpenRouterResponse> => {
        gev.push(req.model!);
        if (req.model === hoofd.model) throw new Error(melding);
        return callFn(req);
      };
      try { await metWachtrijModus(nieuweWachtrijModus(), () => callNiveau("midden", verzoek, faal)); } catch (e) { f = e; }
      check(`in de modus: een ${naam} gaat NIET naar de terugval`, f !== null && gev.length === 1 && gev[0] === hoofd.model, gev.join(","));
      gev.length = 0;
      const buiten = await callNiveau("midden", verzoek, faal);
      check(`buiten de modus: een ${naam} valt terug zoals altijd`, buiten.model === terugval.model && gev.length === 2);
    }
  }

  // De route-omhulling: alleen met het CRON_SECRET en wachtrij+automatisch; in de modus start vervolgNaRespons niets.
  {
    process.env.CRON_SECRET = "geheim";
    const verzoekMet = (auth: string | null, body: unknown) => {
      const r = new Request("http://x/api/analysis/monthly", { method: "POST", headers: auth ? { authorization: auth } : {}, body: JSON.stringify(body) });
      return r;
    };
    check("de knop (zonder geheim): geen wachtrijmodus", !(await isWachtrijVerzoek(verzoekMet(null, { wachtrij: true, automatisch: true }))));
    check("het oude cronpad (geen wachtrij-vlag): geen wachtrijmodus", !(await isWachtrijVerzoek(verzoekMet("Bearer geheim", { automatisch: true }))));
    check("de werker: wel", await isWachtrijVerzoek(verzoekMet("Bearer geheim", { wachtrij: true, automatisch: true })));
    let vervolgGestart = false;
    const res = await metWachtrijModusVoorVerzoek(verzoekMet("Bearer geheim", { wachtrij: true, automatisch: true }), async () => {
      vervolgNaRespons(async () => { vervolgGestart = true; });
      return Response.json({ ok: true, qualityGate: { passed: true } });
    });
    const body = await res.json() as { meting?: { terugvallen?: number; poort?: boolean } };
    check("wachtrij: true slaat de after()-triggers (synthese, portfolio) over", !vervolgGestart);
    check("het antwoord krijgt de meting erbij", body.meting?.terugvallen === 0 && body.meting?.poort === true, JSON.stringify(body));
    const zonder = await metWachtrijModusVoorVerzoek(verzoekMet(null, {}), async () => Response.json({ ok: true }));
    check("zonder modus: het antwoord ongewijzigd", JSON.stringify(await zonder.json()) === JSON.stringify({ ok: true }));
    // Review 19 december 2026: de knop (of het oude pad) voor een klant met een lopende rij in de wachtrij: 409 draait_al,
    // zonder de handler aan te roepen. De werker zelf niet (hij IS die lopende rij).
    let handlerGedraaid = false;
    const draaitAl = async (c: string | null) => c === "k1";
    const knop = await metWachtrijModusVoorVerzoek(verzoekMet(null, { client_id: "k1" }), async () => { handlerGedraaid = true; return Response.json({ ok: true }); }, { draaitAl });
    const knopBody = await knop.json() as { code?: string };
    check("knop terwijl de wachtrij de klant draait: 409 draait_al, handler niet aangeroepen", knop.status === 409 && knopBody.code === "draait_al" && !handlerGedraaid);
    const oudPad = await metWachtrijModusVoorVerzoek(verzoekMet("Bearer geheim", { client_id: "k1", automatisch: true }), async () => Response.json({ ok: true }), { draaitAl });
    check("het oude cronpad voor die klant ook: 409", oudPad.status === 409);
    const ander = await metWachtrijModusVoorVerzoek(verzoekMet(null, { client_id: "k2" }), async () => Response.json({ ok: true }), { draaitAl });
    check("een andere klant: gewoon door", ander.status === 200);
    const werker = await metWachtrijModusVoorVerzoek(verzoekMet("Bearer geheim", { client_id: "k1", wachtrij: true, automatisch: true }), async () => Response.json({ ok: true }), { draaitAl });
    check("de werker voor zijn eigen rij: gewoon door", werker.status === 200);
  }
}

main().then(() => {
  globalThis.fetch = echteFetch;
  console.log(`wachtrij-modus: ${passed} geslaagd, ${failed} gefaald`);
  process.exit(failed > 0 ? 1 : 0);
}).catch((e) => { console.error(e); process.exit(1); });
