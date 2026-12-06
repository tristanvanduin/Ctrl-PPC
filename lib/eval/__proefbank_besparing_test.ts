// De proefbank voor voorstel 8 en 9 (docs/ai-kosten-besparing-2026-12.md): denktokens in het rapport,
// een kandidaat met dezelfde redeneerruimte als het hoofdmodel, "huidig@medium", en de stapinstelling
// van de extractie als deelnemer op alleen de extractiestappen.
//
// Waarom: zonder denktokens is niet te zien of een lagere inspanning iets bespaart; zonder dezelfde
// ruimte meet de proef het afkappen van de kandidaat in plaats van zijn kwaliteit; en een extractie-
// variant die ook op de analysestappen speelt, meet iets dat in productie nooit draait.
//
// Geen netwerk (nep-fetch en een geïnjecteerde aanroep), geen database (FakeSupabase), geen kosten.
// Draaien: tsx lib/eval/__proefbank_besparing_test.ts

import { FakeSupabase } from "../decision/__fake_supabase";
import { callProefModel, type NiveauVerzoek, type ProefKeuze } from "../analysis/llm-router";
import { metVerbruik, type OpenRouterRequest, type OpenRouterResponse } from "../analysis/openrouter-client";
import { niveauInstelling, redeneerruimte, STAP_OVERRIDES, MODEL_REGISTRATIE, proefKandidaten } from "../analysis/model-registratie";
import type { VastgelegdeAanroep } from "./vastlegging";
import {
  deelnemerNaam, extractieLaagDeelnemers, extractieRegels, kandidaatRedeneren, leesKandidaatArg, maakRapport, rapportMarkdown, speelStap,
  stelDeelnemersSamen, vatSamen, voerProefbankUit,
  type Deelnemer, type ProefFixture, type ProefbankDeps, type ProefbankOpties, type StapResultaat, type Samenvatting,
} from "./proefbank";

let passed = 0, failed = 0;
const check = (name: string, cond: boolean, detail = "") => {
  if (cond) { passed++; console.log(`  PASS  ${name}`); }
  else { failed++; console.log(`  FAIL  ${name}  ${detail}`); }
};

process.env.LLM_BASE_URL = "https://openrouter.ai/api/v1";
delete process.env.LLM_DATABELEID;
delete process.env.EXTRACTIE_LAAG;

// ── nep-fetch: legt elke body vast en meldt denktokens zoals OpenRouter ──
const bodies: Record<string, unknown>[] = [];
global.fetch = (async (_url: string, init: { body: string }) => {
  bodies.push(JSON.parse(init.body));
  return {
    ok: true, status: 200,
    json: async () => ({
      id: "x", model: "nep/antwoord-1", choices: [{ message: { content: '{"ok":true}' }, finish_reason: "stop" }],
      usage: { prompt_tokens: 100, completion_tokens: 500, total_tokens: 600, cost: 0.004, completion_tokens_details: { reasoning_tokens: 420 } },
    }),
    text: async () => "",
  };
}) as unknown as typeof fetch;

function payload(extra: Partial<VastgelegdeAanroep> = {}): VastgelegdeAanroep {
  const hoofd = niveauInstelling("zwaar", "safety_retention").hoofd;
  return {
    versie: 2, systemPrompt: "SYS", userMessage: "Kosten 1000 euro", stepName: "Narrative", sopType: "weekly", jsonMode: false, kind: "step",
    clientId: "demo-greentech", niveau: "zwaar", databeleid: "safety_retention", model: hoofd.model, redeneren: hoofd.redeneren,
    maxTokens: null, jsonSchema: null, temperature: null, label: "weekly-step-3-narrative", controle: null, ...extra,
  };
}
const fix = (p: VastgelegdeAanroep, step = 3, set = "demo-greentech:proefbank-weekly-google_ads-x"): ProefFixture => ({ fixtureSet: set, step, payload: p });
const resp = (output: string, extra: Partial<OpenRouterResponse> = {}): OpenRouterResponse => ({
  output, model: "nep", tokensUsed: 150, promptTokens: 100, completionTokens: 50, latencyMs: 1, retries: 0, cachedPromptTokens: 0, parseStatus: "ok", kostenUsd: 0.002, aanbieder: null, ...extra,
});

const FINDING = { step: 1, issue_cluster: "uncategorized", entity_type: "account", entity_name: "account", metric: "Spend", current_value: 1000, previous_value: 900, change_pct: 11, severity: "high", insight_type: "risk", is_seasonal: false, is_structural: true, cause: "hogere biedingen", action_required: true };
const rec = (finding_index: number) => ({ finding_index, source: "finding", hypothesis: "Als we het bod verlagen daalt de CPA", expected_result: "CPA lager", measurement_metric: "CPA", timeframe: "4 weken", rationale: "De kosten waren 1000 euro", ice_impact: 5, ice_confidence: 5, ice_ease: 5, ice_total: 5, action_readiness: "investigate_first" });

async function main() {
  console.log("\n1. reasoning_tokens per aanroep, in de stap, de samenvatting en het rapport (voorstel 9a)");
  {
    const huidig = stelDeelnemersSamen({ niveaus: ["zwaar"], beleid: "safety_retention", alleenExtra: true })[0];
    bodies.length = 0;
    const r = await speelStap(fix(payload()), huidig, 1, { roep: (k, o) => callProefModel(k, o), apiKey: "k" }, { bronFeitenVanSet: null, runKey: "p" });
    check("de stap neemt usage.completion_tokens_details.reasoning_tokens over", r.reasoningTokens === 420 && r.completionTokens === 500, `${r.reasoningTokens} ${r.completionTokens}`);

    // Een mislukte aanroep (afgekapt na 3 pogingen) heeft ook gedacht, en dat is afgerekend.
    const gooit = async (): Promise<OpenRouterResponse> => { throw metVerbruik(new Error("afgekapt"), { kostenUsd: 0.3, promptTokens: 300, completionTokens: 30000, tokensUsed: 30300, cachedPromptTokens: 0, reasoningTokens: 29000 }); };
    const fout = await speelStap(fix(payload()), huidig, 1, { roep: gooit, apiKey: "k" }, { bronFeitenVanSet: null, runKey: "p" });
    check("ook de denktokens van een mislukte aanroep tellen", fout.reasoningTokens === 29000 && fout.fout !== null);
    const zonder = await speelStap(fix(payload()), huidig, 1, { roep: async () => resp("tekst"), apiKey: "k" }, { bronFeitenVanSet: null, runKey: "p" });
    check("niet gemeld is null, geen nul", zonder.reasoningTokens === null);

    const uitkomst = { stappen: [r, fout, zonder], paren: [], scenario: [] };
    const [s] = vatSamen(uitkomst, [huidig]);
    check("samenvatting: som en het aantal stappen dat het meldde", s.reasoningTokens === 29420 && s.reasoningStappen === 2 && s.stappen === 3, `${s.reasoningTokens} ${s.reasoningStappen}`);
    const rapport = maakRapport({ gemaakt: "t", beleid: "safety_retention", herhalingen: 1, sets: ["s"], afgewezen: [], schatting: { bovengrensEur: 1, perDeelnemerEur: {}, zonderPrijs: [], aanroepen: 3, pogingen: 9, inTokens: 0, uitTokensMax: 0 }, uitkomst, deelnemers: [huidig] });
    const md = rapportMarkdown(rapport);
    check("rapport.md heeft de kolom 'waarvan denken' met de som en het aandeel", md.includes("waarvan denken") && md.includes("29420 (") && md.includes("2 van 3 stappen"), md.split("\n").find((l) => l.includes("huidig")) ?? "");
    const json = JSON.parse(JSON.stringify(rapport)) as { uitkomst: { stappen: StapResultaat[] }; samenvatting: Samenvatting[] };
    check("rapport.json heeft reasoningTokens per aanroep (stap) en per deelnemer", json.uitkomst.stappen[0].reasoningTokens === 420 && json.samenvatting[0].reasoningTokens === 29420);
  }

  console.log("\n2. Een kandidaat krijgt minstens de redeneerruimte van het hoofdmodel (voorstel 9c)");
  {
    const hoofd = niveauInstelling("zwaar", "safety_retention").hoofd;
    const ruimte = redeneerruimte(hoofd);
    check("(uitgangspunt) het hoofdmodel van zwaar heeft een budget met marge", hoofd.redeneren.soort === "budget" && (hoofd.redeneren.marge ?? 0) > 0, JSON.stringify(hoofd.redeneren));

    const medium = leesKandidaatArg("zwaar=huidig@medium", "safety_retention");
    const low = leesKandidaatArg("zwaar=huidig@low", "safety_retention");
    check("zwaar=huidig@medium: het huidige hoofdmodel, op medium", medium.keuze.model === hoofd.model && medium.keuze.redeneren.soort === "inspanning" && medium.keuze.redeneren.inspanning === "medium");
    check("zwaar=huidig@low: het huidige hoofdmodel, op low", low.keuze.model === hoofd.model && low.keuze.redeneren.soort === "inspanning" && low.keuze.redeneren.inspanning === "low");
    check("huidig@medium en @low: dezelfde redeneerruimte als het hoofdmodel (niet de vaste 4000)", redeneerruimte(medium.keuze) === ruimte && redeneerruimte(low.keuze) === ruimte, `${redeneerruimte(medium.keuze)} ${ruimte}`);
    check("huidig@...: telt als nagekeken model (het staat in de registratie), met een eigen id", medium.uitRegistratie && medium.id !== low.id && !medium.id.includes(hoofd.model));
    check("huidig@...: de schattingsprijs uit de registratie", medium.schattingUsdPer1M !== null);
    const budget = leesKandidaatArg("zwaar=huidig@budget:2000", "safety_retention");
    check("@budget:2000: denkbudget 2000, en de ruimte van het hoofdmodel (geen kaal budget dat afkapt)",
      budget.keuze.redeneren.soort === "budget" && budget.keuze.redeneren.tokens === 2000 && redeneerruimte(budget.keuze) === ruimte, JSON.stringify(budget.keuze.redeneren));
    const groot = kandidaatRedeneren({ budget: 20000 }, hoofd);
    check("@budget boven het hoofdbudget: zijn eigen budget plus de marge van het hoofdmodel", groot.soort === "budget" && redeneerruimte({ redeneren: groot }) === 20000 + (hoofd.redeneren.soort === "budget" ? hoofd.redeneren.marge ?? 0 : 0));
    check("@none: denkt niet, geen reserve", redeneerruimte({ redeneren: kandidaatRedeneren({ inspanning: "none" }, hoofd) }) === 0);
    const ander = leesKandidaatArg("midden=proef/model-a@high", "safety_retention");
    check("op midden: de standaardreserve van high (8000) blijft, want die is groter dan de ruimte van het hoofdmodel", ander.keuze.redeneren.soort === "inspanning" && ander.keuze.redeneren.reserve === Math.max(8000, redeneerruimte(niveauInstelling("midden", "safety_retention").hoofd)));
    check("een onbekend model blijft 'niet nagekeken'", !ander.uitRegistratie);
    let fout = "";
    try { leesKandidaatArg("zwaar=huidig", "safety_retention"); } catch (e) { fout = String(e); }
    check("huidig zonder redeneerinstelling: weigert", fout.includes("huidig@effort"));

    // De vergelijkingsdeelnemer van stap A: dezelfde inspanning, maar met de standaardreserve in plaats
    // van de ruimte van het hoofdmodel. Zo is te zien of max_tokens het denken stuurt.
    const kaalMedium = leesKandidaatArg("zwaar=huidig@medium:reserve:4000", "safety_retention");
    check("huidig@medium:reserve:4000: effort medium met precies 4000 reserve (niet de ruimte van het hoofdmodel)",
      kaalMedium.keuze.model === hoofd.model && kaalMedium.keuze.redeneren.soort === "inspanning" && kaalMedium.keuze.redeneren.inspanning === "medium" && redeneerruimte(kaalMedium.keuze) === 4000, JSON.stringify(kaalMedium.keuze.redeneren));
    check("huidig@medium met en zonder reserve: verschillende id's en namen (anders vielen ze in het rapport samen)",
      kaalMedium.id !== medium.id && deelnemerNaam(kaalMedium) !== deelnemerNaam(medium) && deelnemerNaam(medium).includes(`reserve ${ruimte}`) && !deelnemerNaam(kaalMedium).includes("reserve"), `${deelnemerNaam(medium)} | ${deelnemerNaam(kaalMedium)}`);
    const anderReserve = leesKandidaatArg("midden=proef/model-a@low:reserve:12000", "safety_retention");
    check("@low:reserve:12000 op een ad-hocmodel: precies 12000, niet nagekeken", anderReserve.keuze.redeneren.soort === "inspanning" && anderReserve.keuze.redeneren.reserve === 12000 && !anderReserve.uitRegistratie);
    let foutNone = "";
    try { leesKandidaatArg("zwaar=huidig@none:reserve:4000", "safety_retention"); } catch (e) { foutNone = String(e); }
    check("@none:reserve:N: weigert (none denkt niet)", foutNone.includes("none"));
    let foutBudget = "";
    try { leesKandidaatArg("zwaar=huidig@budget:2000:reserve:4000", "safety_retention"); } catch (e) { foutBudget = String(e); }
    check("@budget:N:reserve:M: weigert (een budget heeft een marge, geen reserve)", foutBudget.includes("verwacht"));

    // De body: zelfde max_tokens als het hoofdmodel, alleen het redeneren anders.
    const huidig = stelDeelnemersSamen({ niveaus: ["zwaar"], beleid: "safety_retention", alleenExtra: true })[0];
    bodies.length = 0;
    await speelStap(fix(payload()), huidig, 1, { roep: (k, o) => callProefModel(k, o), apiKey: "k" }, { bronFeitenVanSet: null, runKey: "p" });
    await speelStap(fix(payload()), medium, 1, { roep: (k, o) => callProefModel(k, o), apiKey: "k" }, { bronFeitenVanSet: null, runKey: "p" });
    await speelStap(fix(payload()), budget, 1, { roep: (k, o) => callProefModel(k, o), apiKey: "k" }, { bronFeitenVanSet: null, runKey: "p" });
    const [bh, bm, bb] = bodies as Array<{ model: string; max_tokens: number; reasoning: Record<string, unknown> }>;
    check("body huidig@medium: zelfde model en max_tokens als het hoofdmodel, effort medium", bm.model === bh.model && bm.max_tokens === bh.max_tokens && bm.reasoning.effort === "medium", `${bm.max_tokens} ${bh.max_tokens} ${JSON.stringify(bm.reasoning)}`);
    check("body @budget:2000: zelfde max_tokens, reasoning.max_tokens 2000", bb.max_tokens === bh.max_tokens && bb.reasoning.max_tokens === 2000, `${bb.max_tokens} ${JSON.stringify(bb.reasoning)}`);

    // Wat er misging zonder: een model dat op deze stap 20.000 tokens denkt, kapt af bij een kaal budget
    // van 2000 (max_tokens 12.000) en niet met de ruimte van het hoofdmodel.
    const denktVeel = async (req: OpenRouterRequest): Promise<OpenRouterResponse> => {
      if (req.maxTokens! < 10000 + 20000) throw new Error("OpenRouter-respons afgekapt op max_tokens (nep)");
      return resp("Een volledige analyse.");
    };
    const roep = (k: ProefKeuze, o: NiveauVerzoek) => callProefModel(k, o, denktVeel);
    const kaal: Deelnemer = { ...budget, id: "zwaar:kaal", keuze: { ...budget.keuze, redeneren: { soort: "budget", tokens: 2000 } } };
    const metKaal = await speelStap(fix(payload()), kaal, 1, { roep, apiKey: "k" }, { bronFeitenVanSet: null, runKey: "p" });
    const metRuimte = await speelStap(fix(payload()), budget, 1, { roep, apiKey: "k" }, { bronFeitenVanSet: null, runKey: "p" });
    check("zonder marge: afgekapt, dus ongeldig (de proef mat het afkappen)", metKaal.geldig === false && metKaal.fout !== null);
    check("met de ruimte van het hoofdmodel: geldig (de proef meet de kwaliteit)", metRuimte.geldig === true && metRuimte.fout === null);
  }

  console.log("\n3. De stapinstelling van de extractie als deelnemer, alleen op de extractiestappen (voorstel 8)");
  {
    const laag = extractieLaagDeelnemers("safety_retention");
    const override = STAP_OVERRIDES.safety_retention.extractie_bevindingen!;
    check("één deelnemer (beide stappen hebben dezelfde instelling), op midden, uit de registratie",
      laag.length === 1 && laag[0].niveau === "midden" && laag[0].keuze === override.hoofd && laag[0].uitRegistratie && laag[0].rol === "kandidaat", JSON.stringify(laag.map((d) => d.id)));
    check("onder strikt: geen deelnemer", extractieLaagDeelnemers("strikt").length === 0);

    // Een weekly-set zoals in eval_fixtures: vrije tekst 1-2 (midden), 3 (zwaar), 4-5 extractie (midden).
    const midden = niveauInstelling("midden", "safety_retention").hoofd;
    const p = (step: number, extra: Partial<VastgelegdeAanroep>): Record<string, unknown> => ({
      fixture_set: "demo-greentech:proefbank-weekly-google_ads-x", run_key: "r", step,
      payload: payload({ niveau: "midden", model: midden.model, redeneren: midden.redeneren, label: `weekly-step-${step}`, ...extra }),
    });
    const bevindingen = [FINDING, { ...FINDING, entity_name: "Campagne B" }];
    const sb = new FakeSupabase();
    sb.seed("eval_fixtures", [
      p(1, { stepName: "Signalering" }), p(2, { stepName: "Signalering 2" }),
      { ...p(3, {}), payload: payload() },
      p(4, { stepName: "Findings Extractie", jsonMode: true, maxTokens: 16000, controle: { soort: "extractie_bevindingen", bronFeiten: [{ cost: 1000 }] } }),
      p(5, { stepName: "Aanbevelingen & Taken", jsonMode: true, maxTokens: 16000, controle: { soort: "extractie_aanbevelingen", bronFeiten: [{ cost: 1000 }], bevindingen: bevindingen as never, kanaal: "google_ads" } }),
    ]);
    const gespeeld: Array<{ model: string; effort: string | undefined; label: string | undefined }> = [];
    const lijst = { data: [{ id: midden.model, pricing: { prompt: "0.00000075", completion: "0.00000375" } }] };
    const zdr = { data: [{ model_id: midden.model, safety_retention: true, pricing: { prompt: "0.00000075", completion: "0.00000375" } }] };
    const log: string[] = [];
    const geschreven: Record<string, string> = {};
    const deps = (): ProefbankDeps => ({
      db: sb as never, modellijst: async () => lijst, zdrLijst: async () => zdr, apiKey: "k",
      roep: async (k, o) => {
        gespeeld.push({ model: k.model, effort: k.redeneren?.soort === "inspanning" ? k.redeneren.inspanning : undefined, label: o.label });
        return resp(o.label?.includes("step-4") ? JSON.stringify({ findings: bevindingen }) : JSON.stringify({ recommendations: [rec(0), rec(1)], tasks: [] }));
      },
      schrijf: (pad, inhoud) => { geschreven[pad] = inhoud; }, log: (r) => log.push(r), datum: () => new Date("2026-12-06T10:00:00Z"),
    });
    const opties = (extra: Partial<ProefbankOpties> = {}): ProefbankOpties => ({
      sets: ["demo-greentech:proefbank-weekly-google_ads-x"], fixturesBestand: null, beleid: "safety_retention", niveaus: null, kandidaten: [],
      alleenExtra: true, extractieLaag: true, herhalingen: 3, beoordelaar: false, maxEuro: null, bevestigd: false, uitMap: "/uit", zaad: "z", ...extra,
    });

    const schatting = await voerProefbankUit(opties(), deps());
    check("zonder --bevestig-kosten: alleen de schatting, geen aanroep", schatting.code === 2 && schatting.schatting?.bovengrensEur != null && gespeeld.length === 0);
    check("de schatting telt alleen de extractiestappen: 3 herhalingen x 2 stappen x 2 deelnemers", schatting.schatting?.aanroepen === 12, String(schatting.schatting?.aanroepen));
    check("de log zegt dat alleen de extractiestappen spelen", log.some((l) => l.includes("Alleen de extractiestappen: 2 van de 5")));

    const echt = await voerProefbankUit(opties({ bevestigd: true, maxEuro: schatting.schatting!.bovengrensEur! + 1 }), deps());
    check("bevestigd: draait 12 aanroepen", echt.code === 0 && gespeeld.length === 12, `${echt.code} ${gespeeld.length}`);
    check("alleen stap 4 en 5 gespeeld", gespeeld.every((g) => /step-(4|5)/.test(g.label ?? "")), gespeeld.map((g) => g.label).join(","));
    check("de helft op medium (huidig), de helft op low (de override), steeds hetzelfde model",
      gespeeld.filter((g) => g.effort === "medium").length === 6 && gespeeld.filter((g) => g.effort === "low").length === 6 && gespeeld.every((g) => g.model === midden.model));
    const md = geschreven["/uit/rapport.md"] ?? "";
    check("rapport: de extractietabel en de twee extractieregels", md.includes("| deelnemer | extractiestappen | bevindingen | aanbevelingen | taken") && md.includes("extractie: aantallen ±10%") && md.includes("extractie: finding_index gelijk aan de nulmeting"));
    const besl = echt.rapport!.beslissingen[0];
    check("gelijke uitvoer: beide extractieregels ja", besl.regels.filter((r) => r.naam.startsWith("extractie")).every((r) => r.stand === "ja"), JSON.stringify(besl.regels));
    check("zonder beoordelaar en met vrije tekst buiten beeld: NIET VOLLEDIG GEMETEN, niet groen", besl.uitslag === "NIET VOLLEDIG GEMETEN", besl.uitslag);

    const strikt = await voerProefbankUit(opties({ beleid: "strikt" }), { ...deps(), log: (r) => log.push(r) });
    check("onder strikt: niets te meten, code 2", strikt.code === 2 && log.some((l) => l.includes("geen stapinstelling")));

    // --alleen-extractie zonder --extractie-laag: de standaardkandidaten op alleen de extractie.
    const n0 = gespeeld.length;
    const alleen = await voerProefbankUit(opties({ extractieLaag: false, alleenExtra: false, alleenExtractie: true }), deps());
    check("--alleen-extractie: de standaardkandidaten van midden op 2 stappen", alleen.schatting?.aanroepen === 3 * 2 * (1 + proefKandidaten("midden", "safety_retention").length) && gespeeld.length === n0);
  }

  console.log("\n4. De extractieregels: aantallen ±10% en dezelfde finding_index als de nulmeting");
  {
    const sv = (deelnemer: string, rol: Deelnemer["rol"], e: Samenvatting["extractie"]): Samenvatting => ({
      deelnemer, naam: deelnemer, rol, niveau: "midden", uitRegistratie: true, stappen: 6, geldigPct: 100, poortPct: 100, herstelPerRun: 0, gemarkeerd: 0,
      scenario: null, promptTokens: 0, completionTokens: 0, reasoningTokens: null, reasoningStappen: 0, extractie: e, kostenEur: 0,
      beoordelaarKostenEur: null, beoordelaarConsistentPct: null, duurMsGem: 0, fouten: 0,
    });
    const stap = (deelnemer: string, herhaling: number, idx: number[] | null, buiten = 0): StapResultaat => ({
      fixtureSet: "s", step: 5, stepName: "Aanbevelingen & Taken", niveau: "midden", deelnemer, herhaling, aanroepen: 1, herstelrondes: 0, geldig: true, poort: true,
      gemarkeerd: 0, gemarkeerdBron: "productie", controle: "extractie_aanbevelingen", promptTokens: 0, completionTokens: 0, reasoningTokens: null, kostenUsd: null,
      duurMs: 0, fout: null, output: "", tekst: "", meldingen: [], extractie: { bevindingen: 0, aanbevelingen: idx?.length ?? 0, taken: 0, findingIndexen: idx, buitenBereik: buiten },
    });
    const e = (b: number, a: number, t: number, buiten = 0) => ({ stappen: 6, bevindingen: b, aanbevelingen: a, taken: t, buitenBereik: buiten });
    const h = sv("midden:huidig", "huidig", e(30, 20, 10));
    const regel = (naam: string, k: Samenvatting, st: StapResultaat[]) => extractieRegels(h, k, st).find((r) => r.naam.includes(naam))?.stand;
    const gelijk = [stap("midden:huidig", 1, [0, 1, 2]), stap("k", 1, [0, 1, 2])];
    check("binnen 10%: ja", regel("aantallen", sv("k", "kandidaat", e(28, 22, 10)), gelijk) === "ja");
    check("aanbevelingen 25% minder: nee", regel("aantallen", sv("k", "kandidaat", e(30, 15, 10)), gelijk) === "nee");
    check("zelfde gekoppelde bevindingen: ja", regel("finding_index", sv("k", "kandidaat", e(30, 20, 10)), gelijk) === "ja");
    check("een bevinding minder gekoppeld: nee", regel("finding_index", sv("k", "kandidaat", e(30, 20, 10)), [stap("midden:huidig", 1, [0, 1, 2]), stap("k", 1, [0, 1])]) === "nee");
    check("de herhalingen samen: [0,1] en [2] is gelijk aan [0,1,2]", regel("finding_index", sv("k", "kandidaat", e(30, 20, 10)), [stap("midden:huidig", 1, [0, 1, 2]), stap("k", 1, [0, 1]), stap("k", 2, [2])]) === "ja");
    check("een finding_index buiten bereik: nee", regel("finding_index", sv("k", "kandidaat", e(30, 20, 10, 1)), gelijk) === "nee");
    check("geen extractie bij beide: geen regels", extractieRegels(sv("a", "huidig", null), sv("b", "kandidaat", null), []).length === 0);
  }

  console.log("\n5. Productie verandert niet: de registratie houdt zijn hoofdmodellen");
  {
    check("midden draait standaard nog op medium", (() => { const r = MODEL_REGISTRATIE.safety_retention.midden.hoofd.redeneren; return r.soort === "inspanning" && r.inspanning === "medium"; })());
  }

  console.log(`\nRESULTAAT: ${passed} geslaagd, ${failed} gefaald\n`);
  if (failed > 0) process.exit(1);
}

main().catch((e) => { console.error(e); process.exit(1); });
