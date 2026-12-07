// De proefbank (lib/eval/proefbank.ts): dezelfde aanroep als productie, dezelfde controles als
// productie, en niets dat geld kost zonder bevestiging en plafond.
//
// Geen netwerk (nep-fetch en een geïnjecteerde aanroep), geen database (FakeSupabase), geen kosten.
// Draaien: tsx lib/eval/__proefbank_test.ts

import { FakeSupabase } from "../decision/__fake_supabase";
import { runStep } from "../analysis/helpers";
import { callProefModel } from "../analysis/llm-router";
import { niveauInstelling, proefKandidaten, redeneerruimte, MODEL_REGISTRATIE } from "../analysis/model-registratie";
import { canonicalKey } from "../analysis/claim-consistency";
import { metVerbruik, POGINGEN_PER_AANROEP, type OpenRouterResponse } from "../analysis/openrouter-client";
import type { NiveauVerzoek, ProefKeuze } from "../analysis/llm-router";
import { maandstapControle, type Controle, type VastgelegdeAanroep } from "./vastlegging";
import {
  beslis, controleer, kiesFixtures, kostenrem, laadFixturesUitDb, leesKandidaatArg, planAanroepen, schatKosten,
  speelStap, stelDeelnemersSamen, vastlegVerzoek, voerProefbankUit, maakBlindeLezing, prijsVoor, draaiProef,
  prijzenUitZdrLijst, maakKostenteller, maakRapport, rapportMarkdown, BEOORDELAAR_MAX_TOKENS,
  type Deelnemer, type ProefFixture, type Samenvatting, type ProefbankOpties, type ProefbankDeps, type PaarResultaat, type StapResultaat,
} from "./proefbank";
import { voegPaarPassesSamen, type PaarPass } from "./judge-contract";
import { USD_PER_EUR } from "../analysis/o2-targets-cost";
import { berekenWeekFeiten } from "../analysis/advies-cijferpoort";
import { OWNER_TEAM } from "../branding/brand";

let passed = 0, failed = 0;
const check = (name: string, cond: boolean, detail = "") => {
  if (cond) { passed++; console.log(`  PASS  ${name}`); }
  else { failed++; console.log(`  FAIL  ${name}  ${detail}`); }
};

process.env.LLM_BASE_URL = "https://openrouter.ai/api/v1";
delete process.env.LLM_DATABELEID;

// ── nep-fetch: legt elke request-body vast ──
const bodies: Record<string, unknown>[] = [];
let antwoord = '{"ok":true}';
global.fetch = (async (_url: string, init: { body: string }) => {
  bodies.push(JSON.parse(init.body));
  return {
    ok: true, status: 200,
    json: async () => ({ id: "x", model: "nep/antwoord-1", choices: [{ message: { content: antwoord }, finish_reason: "stop" }], usage: { prompt_tokens: 100, completion_tokens: 50, total_tokens: 150, cost: 0.002 } }),
    text: async () => "",
  };
}) as unknown as typeof fetch;

/** JSON met gesorteerde sleutels: twee bodies zijn gelijk als hun inhoud gelijk is. */
const canon = (x: unknown): string => JSON.stringify(x, (_k, v) => (v && typeof v === "object" && !Array.isArray(v) ? Object.fromEntries(Object.entries(v).sort(([a], [b]) => a.localeCompare(b))) : v));

const SCHEMA = { name: "monthly_step_output", schema: { type: "object", properties: { ok: { type: "boolean" } }, required: ["ok"], additionalProperties: false } };

function payload(extra: Partial<VastgelegdeAanroep> = {}): VastgelegdeAanroep {
  const hoofd = niveauInstelling("midden", "safety_retention").hoofd;
  return {
    versie: 2, systemPrompt: "SYS", userMessage: "BERICHT met kosten 1000", stepName: "Stap", sopType: "monthly", jsonMode: true, kind: "step",
    clientId: "demo-greentech", niveau: "midden", databeleid: "safety_retention", model: hoofd.model, redeneren: hoofd.redeneren,
    maxTokens: null, jsonSchema: null, temperature: null, label: "monthly-step-1-stap", controle: null, ...extra,
  };
}
const fix = (p: VastgelegdeAanroep, step = 1, set = "demo-greentech:job"): ProefFixture => ({ fixtureSet: set, step, payload: p });
const resp = (output: string, extra: Partial<OpenRouterResponse> = {}): OpenRouterResponse => ({
  output, model: "nep", tokensUsed: 150, promptTokens: 100, completionTokens: 50, latencyMs: 1, retries: 0, cachedPromptTokens: 0, parseStatus: "ok", kostenUsd: 0.002, aanbieder: null, ...extra,
});
const huidigMidden = (): Deelnemer => stelDeelnemersSamen({ niveaus: ["midden"], beleid: "safety_retention" }).find((d) => d.rol === "huidig")!;

async function main() {
  console.log("\n1. Afspelen = dezelfde aanroep als productie (de HTTP-body, veld voor veld)");
  {
    const sb = new FakeSupabase();
    bodies.length = 0;
    await runStep({
      supabase: sb as never, apiKey: "sleutel", clientId: "demo-greentech", sopType: "monthly", systemPrompt: "SYS", userMessage: "BERICHT",
      periodStart: "2026-10-01", periodEnd: "2026-10-31", stepNumber: 3, stepName: "Campagnes", jsonMode: true, maxTokens: 5000,
      jsonSchema: SCHEMA, runKey: "job-1", niveau: "midden", evalCapture: { fixtureSet: "demo-greentech:job-1" },
    });
    // En een extractiestap: json_object zonder schema, ander plafond.
    await runStep({
      supabase: sb as never, apiKey: "sleutel", clientId: "demo-greentech", sopType: "weekly", systemPrompt: "SYS2", userMessage: "BERICHT2",
      periodStart: "2026-10-01", periodEnd: "2026-10-31", stepNumber: 4, stepName: "Findings Extractie", jsonMode: true, maxTokens: 16000,
      runKey: "job-1", niveau: "midden", evalCapture: { fixtureSet: "demo-greentech:job-1" }, evalControle: { soort: "extractie_bevindingen", bronFeiten: [{ cost: 1 }] },
    });
    const productie = [...bodies];
    check("productie stuurde twee aanroepen", productie.length === 2, String(productie.length));

    const geladen = await laadFixturesUitDb(sb as never, ["demo-greentech:job-1"]);
    check("de vastgelegde set laadt (versie 2, geen afwijzing)", geladen.fixtures.length === 2 && geladen.afgewezen.length === 0, JSON.stringify(geladen.afgewezen));
    const deelnemers = stelDeelnemersSamen({ niveaus: ["midden"], beleid: "safety_retention" });
    const huidig = deelnemers.find((d) => d.rol === "huidig")!;
    for (const [i, f] of geladen.fixtures.entries()) {
      bodies.length = 0;
      antwoord = '{"ok":true}';
      await speelStap(f, huidig, 1, { roep: (k, o) => callProefModel(k, o), apiKey: "sleutel" }, { bronFeitenVanSet: null, runKey: "proef" });
      check(`stap ${f.step}: de afgespeelde body is gelijk aan die van productie (model, redeneren, max_tokens, schema, temperatuur, provider, berichten)`,
        bodies.length >= 1 && canon(bodies[0]) === canon(productie[i]), `\n    productie ${canon(productie[i])}\n    proefbank ${canon(bodies[0])}`);
    }
    const b = productie[0] as { response_format?: { type?: string }; max_tokens?: number; provider?: Record<string, unknown> };
    check("(controle op de test zelf) het schema ging strikt mee en het privacybeleid staat erin",
      b.response_format?.type === "json_schema" && b.provider?.zdr === true && b.provider?.data_collection === "deny", canon(b));

    // Een kandidaat: dezelfde body, alleen model, redeneren, overgeslagen aanbieders en de denkruimte bovenop maxTokens.
    const kand = deelnemers.find((d) => d.rol === "kandidaat")!;
    bodies.length = 0;
    await speelStap(geladen.fixtures[0], kand, 1, { roep: (k, o) => callProefModel(k, o), apiKey: "sleutel" }, { bronFeitenVanSet: null, runKey: "proef" });
    const kb = bodies[0] as Record<string, unknown>;
    const pb = productie[0] as Record<string, unknown>;
    check("kandidaat: zijn eigen model", kb.model === kand.keuze.model);
    check("kandidaat: max_tokens = zichtbaar (5000) + zijn denkruimte", kb.max_tokens === 5000 + redeneerruimte(kand.keuze), String(kb.max_tokens));
    check("kandidaat: zelfde berichten, schema en temperatuur", canon(kb.messages) === canon(pb.messages) && canon(kb.response_format) === canon(pb.response_format) && kb.temperature === pb.temperature);
  }

  console.log("\n2. De productiecontroles worden echt gedraaid");
  {
    // Maandstap: onleesbaar antwoord -> de herstelvraag van de route, dan een antwoord met een cijferclaim
    // die 5x de canonieke waarde is (validateFindingClaims).
    const controle = maandstapControle({
      parseStap: 1, kanaal: "google_ads", kanaalregels: true, vorigeConclusie: undefined, beschikbaarheid: null,
      canoniek: new Map([[canonicalKey("account", "account", "Spend"), 1000]]), liveTermen: undefined,
      herstel: { basis: "BASIS", userMessage: "BASIS\n\n## Running context\nCTX", context: "CTX" },
    });
    const goed = JSON.stringify({
      narrative: "Het account gaf deze maand 5000 euro uit, dat is fors meer dan de vorige maand door hogere biedingen.",
      log_entries: ["Account | Spend | 5000"],
      top_3_findings: [{ step: 1, issue_cluster: "uncategorized", entity_type: "account", entity_name: "account", metric: "Spend", current_value: 5000, previous_value: 900, change_pct: 455, severity: "high", insight_type: "risk", is_seasonal: false, is_structural: true, cause: "hogere biedingen", action_required: true }],
      status: "NIET OP SCHEMA", actions: [], step_conclusion: "De uitgaven liepen sterk op.",
    });
    const berichten: string[] = [];
    let n = 0;
    const roep = async (_k: ProefKeuze, o: NiveauVerzoek) => { berichten.push(o.userMessage); n += 1; return resp(n === 1 ? "dit is geen json" : goed); };
    const r = await speelStap(fix(payload({ userMessage: "BASIS\n\n## Running context\nCTX", jsonSchema: SCHEMA, controle })), huidigMidden(), 1, { roep, apiKey: "k" }, { bronFeitenVanSet: null, runKey: "p" });
    check("eerste antwoord onleesbaar: één herstelronde, twee aanroepen", r.herstelrondes === 1 && r.aanroepen === 2, `${r.herstelrondes} ${r.aanroepen}`);
    check("de herstelvraag is die van de route (buildStepRepairUserMessage op de basis, met de fout)",
      berichten[1]?.startsWith("BASIS\n\n## REPAIR FEEDBACK") && berichten[1].includes("Geen JSON-object gevonden") && berichten[1].includes("## Running context uit laatste checkpoint\nCTX"), berichten[1]?.slice(0, 200));
    check("de betere poging blijft: geldig", r.geldig === true);
    check("validateFindingClaims markeerde de cijferclaim (5000 tegen 1000)", r.gemarkeerd === 1 && r.gemarkeerdBron === "productie", `${r.gemarkeerd} ${r.meldingen.join(" | ")}`);
    check("de poort komt uit buildMonthlyQualityGate (een stap met fouten valt erdoor)", typeof r.poort === "boolean");
    const kapot = await speelStap(fix(payload({ controle: { ...controle, herstel: null } as Controle })), huidigMidden(), 1, { roep: async () => resp("geen json"), apiKey: "k" }, { bronFeitenVanSet: null, runKey: "p" });
    check("zonder herstel (stap 13, 7A/7B): onleesbaar blijft ongeldig en valt door de poort", kapot.herstelrondes === 0 && kapot.geldig === false && kapot.poort === false);

    // Extractie: Zod en de brondata-toets.
    const recs = JSON.stringify({
      recommendations: [{ finding_index: 0, source: "finding", hypothesis: "Als we het budget met 37% verlagen daalt de CPA", expected_result: "CPA lager", measurement_metric: "CPA", timeframe: "4 weken", rationale: "De kosten waren 1000 euro", ice_impact: 5, ice_confidence: 5, ice_ease: 5, ice_total: 125, action_readiness: "investigate_first" }],
      tasks: [],
    });
    const extr = controleer(payload({ controle: { soort: "extractie_aanbevelingen", bronFeiten: [{ cost: 1000 }], bevindingen: [], kanaal: "google_ads" } }), recs, { bronFeitenVanSet: null });
    check("aanbevelingen: Zod leest ze", extr.geldig === true, extr.meldingen.join(" | "));
    check("aanbevelingen: de brondata-toets markeert 37% (niet in de bron) en laat 1000 staan", extr.gemarkeerd === 1 && extr.tekst.includes("1000"), `${extr.gemarkeerd} ${extr.tekst.slice(0, 300)}`);
    const onzin = controleer(payload({ controle: { soort: "extractie_bevindingen", bronFeiten: null } }), "geen json", { bronFeitenVanSet: null });
    check("bevindingen onleesbaar: ongeldig en niet door de poort (de route breekt de run dan af)", onzin.geldig === false && onzin.poort === false);

    // Synthese: de cijferpoort.
    const syn = controleer(payload({ controle: { soort: "synthese", kanalen: ["google_ads", "meta_ads"], toegestaan: [42] } }),
      JSON.stringify({ headline: "Kop", narrative: "CPA €42, verleg 25% van het budget.", contradictions: [], synthesized_actions: [], markdown: "# Kop" }), { bronFeitenVanSet: null });
    check("synthese: de cijferpoort markeert 25 en niet 42", syn.geldig && syn.gemarkeerd === 1, String(syn.gemarkeerd));

    // Vrije tekst: geen productiecontrole; de proefbank telt met de brondata-toets en zegt dat erbij.
    const vrij = controleer(payload({ controle: null, jsonMode: false }), "De kosten waren € 1.000 en de CPA steeg 63%.", { bronFeitenVanSet: [{ cost: 1000 }] });
    check("vrije tekst: telling van de proefbank, geen poort", vrij.soort === "geen" && vrij.poort === null && vrij.gemarkeerdBron === "proefbank" && vrij.gemarkeerd === 1, `${vrij.gemarkeerd}`);

    // De kwaliteitspoort is meer dan JSON-geldigheid: leesbare JSON die validateStepOutput afkeurt,
    // is geldig en valt toch door buildMonthlyQualityGate.
    const zonderHerstel = { ...controle, herstel: null } as Controle;
    const halfLeeg = controleer(payload({ controle: zonderHerstel }), JSON.stringify({ ...JSON.parse(goed), log_entries: [], actions: [{ actie: "Optimaliseer de biedingen op merk", campagne: null, deadline: "direct", verwachte_impact: "lagere CPA" }] }), { bronFeitenVanSet: null });
    check("leesbare JSON die de stapvalidatie afkeurt: geldig, maar niet door de kwaliteitspoort", halfLeeg.geldig === true && halfLeeg.poort === false, `${halfLeeg.geldig} ${halfLeeg.poort} ${halfLeeg.meldingen.slice(0, 3).join(" | ")}`);

    // applyActionGating draait echt: direct_action zonder deterministisch bewijs gaat terug naar investigate_first.
    const direct = JSON.stringify({
      recommendations: [{ finding_index: 0, source: "finding", hypothesis: "Als we de campagne pauzeren daalt de CPA", expected_result: "CPA lager", measurement_metric: "CPA", timeframe: "4 weken", rationale: "De kosten waren 1000 euro", ice_impact: 5, ice_confidence: 5, ice_ease: 5, ice_total: 125, action_readiness: "direct_action" }],
      tasks: [],
    });
    const gegate = controleer(payload({ controle: { soort: "extractie_aanbevelingen", bronFeiten: null, bevindingen: [], kanaal: "google_ads" } }), direct, { bronFeitenVanSet: null });
    check("aanbevelingen: applyActionGating zet direct_action zonder bewijs op investigate_first", gegate.geldig && gegate.tekst.includes("investigate_first") && !gegate.tekst.includes("direct_action"), gegate.tekst.slice(0, 400));

    // De entiteitspoort draait mee, zoals in extract-structured: de Microsoft-actie van 6 december
    // tegen Google-brondata wordt gemarkeerd, de Google-actie niet.
    const lek = JSON.stringify({
      recommendations: [
        { finding_index: null, source: "finding", hypothesis: "Het pauzeren van broad match zoekwoord 'greenhouse solutions' in ad group GRT Generiek voorkomt verspilling.", expected_result: "minder kosten", measurement_metric: "kosten", timeframe: "2 weken", rationale: "r", ice_impact: 8, ice_confidence: 8, ice_ease: 9, ice_total: 8.3, action_readiness: "investigate_first" },
        { finding_index: null, source: "finding", hypothesis: "Het uitsluiten van zoekterm 'hydroponics diy home' stopt verspilling.", expected_result: "minder kosten", measurement_metric: "kosten", timeframe: "2 weken", rationale: "r", ice_impact: 8, ice_confidence: 8, ice_ease: 9, ice_total: 8.3, action_readiness: "investigate_first" },
      ],
      tasks: [],
    });
    const bronGoogle = [[{ search_term: "hydroponics diy home", campaign_name: "GRT | Search | NL", ad_group_name: "GRT Generiek", cost: 160 }]];
    const ent = controleer(payload({ controle: { soort: "extractie_aanbevelingen", bronFeiten: bronGoogle, bevindingen: [], kanaal: "google_ads" } }), lek, { bronFeitenVanSet: null });
    const entRecs = (JSON.parse(ent.tekst) as { recommendations: Array<{ hypothesis: string; ice_confidence: number }> }).recommendations;
    check("aanbevelingen: de entiteitspoort draait mee (Microsoft-zoekwoord gemarkeerd, Google-term niet)",
      entRecs[0].hypothesis.includes("'greenhouse solutions' [niet in de Google-invoer]") && entRecs[0].ice_confidence === 1
      && !entRecs[1].hypothesis.includes("[niet in de"), ent.tekst.slice(0, 500));

    // De advies-cijferpoort van de Google-weekly draait mee als de fixture weekfeiten draagt, en
    // alleen dan: een oudere fixture (zonder adviesFeiten) speelt af zoals hij altijd deed.
    const dagen = Array.from({ length: 42 }, (_, i) => new Date(Date.UTC(2026, 9, 26 + i)).toISOString().slice(0, 10))
      .map((date) => ({ date, campaign_name: "Shop", clicks: 5, cost: 10, conversions: 1 }));
    const weekFeiten = berekenWeekFeiten(dagen, { vandaag: "2026-12-07" });
    const kostenFeit = weekFeiten.feiten.find((f) => f.campagne === "Shop" && f.metric === "kosten")!;
    const tweeRecs = JSON.stringify({
      recommendations: [
        { finding_index: null, source: "finding", hypothesis: "Houd Shop zoals hij is", expected_result: "stabiele kosten", measurement_metric: "kosten", timeframe: "2 weken", rationale: "De kosten waren € 70.", ice_impact: 5, ice_confidence: 5, ice_ease: 5, ice_total: 5, feit_ids: [kostenFeit.id], observatie: "Kosten € 70.", steunt_op: "observatie" },
        { finding_index: null, source: "finding", hypothesis: "Verlaag het budget van Shop", expected_result: "lagere kosten", measurement_metric: "kosten", timeframe: "2 weken", rationale: "Verspilt € 2.400.", ice_impact: 5, ice_confidence: 5, ice_ease: 5, ice_total: 5 },
      ],
      tasks: [{ recommendation_index: 1, title: "Verlaag het budget van Shop", description: "Van € 2.400 naar minder.", action_type: "budget", owner: OWNER_TEAM, affected_campaign: "Shop", affected_adgroup: null, affected_keyword: null, current_value: null, target_value: null, priority: "high", frequency: "weekly", due_date_days: 7 }],
    });
    const metPoort = controleer(payload({ controle: { soort: "extractie_aanbevelingen", bronFeiten: null, bevindingen: [], kanaal: "google_ads", adviesFeiten: weekFeiten } }), tweeRecs, { bronFeitenVanSet: null });
    check("aanbevelingen: de advies-cijferpoort draait mee met weekfeiten (1 van 2 eerst controleren, met reden)",
      metPoort.geldig && metPoort.extractie?.eerstControleren === 1 && metPoort.meldingen.some((m) => m.includes("aanbeveling 1: eerst controleren")), JSON.stringify(metPoort.extractie) + metPoort.meldingen.join(" | "));
    const tekstPoort = JSON.parse(metPoort.tekst) as { tasks: Array<{ title: string; description: string; cijferpoort?: string }> };
    check("aanbevelingen: de scenariotekst draagt de taken zoals het model ze schreef, met alleen de status (geen redenen van de poort)",
      tekstPoort.tasks.length === 1 && tekstPoort.tasks[0].cijferpoort === "eerst_controleren" && !tekstPoort.tasks[0].title.startsWith("Eerst controleren") && !tekstPoort.tasks[0].description.includes("Niet uitvoeren"), metPoort.tekst.slice(0, 800));
    check("aanbevelingen: de taak telt nog steeds mee", metPoort.extractie?.taken === 1);
    const zonderPoort = controleer(payload({ controle: { soort: "extractie_aanbevelingen", bronFeiten: null, bevindingen: [], kanaal: "google_ads" } }), tweeRecs, { bronFeitenVanSet: null });
    check("aanbevelingen: zonder weekfeiten (oude fixture) geen poort, geen telling", zonderPoort.geldig && zonderPoort.extractie?.eerstControleren === null && !zonderPoort.tekst.includes("cijferpoort"), JSON.stringify(zonderPoort.extractie));

    // Een aanroep die gooit: ongeldig, op een maandstap niet door de poort, en wat de mislukte pogingen
    // kostten telt mee (metVerbruik, zoals callOpenRouter het aan de fout hangt).
    const gooit = async (): Promise<OpenRouterResponse> => { throw metVerbruik(new Error("afgekapt na 3 pogingen"), { kostenUsd: 0.03, promptTokens: 300, completionTokens: 900, tokensUsed: 1200, cachedPromptTokens: 0 }); };
    const foutMaand = await speelStap(fix(payload({ controle: zonderHerstel })), huidigMidden(), 1, { roep: gooit, apiKey: "k" }, { bronFeitenVanSet: null, runKey: "p" });
    check("fout op een maandstap: ongeldig en poort === false (niet null)", foutMaand.geldig === false && foutMaand.poort === false && foutMaand.fout !== null);
    check("fout: de kosten en tokens van de mislukte pogingen tellen mee", foutMaand.kostenUsd === 0.03 && foutMaand.promptTokens === 300 && foutMaand.completionTokens === 900, `${foutMaand.kostenUsd} ${foutMaand.promptTokens}`);
    const foutVrij = await speelStap(fix(payload({ controle: null, jsonMode: false })), huidigMidden(), 1, { roep: gooit, apiKey: "k" }, { bronFeitenVanSet: null, runKey: "p" });
    check("fout op vrije tekst: ongeldig, geen poort, wel als fout geteld", foutVrij.geldig === false && foutVrij.poort === null && foutVrij.fout !== null);

    // De herstelteller van de route: na meer dan 5 herstelrondes in de run alleen nog op fouten.
    // Het antwoord hieronder is geldig, maar heeft twee zware waarschuwingen (één bevinding, een cijferclaim).
    const metContext = () => fix(payload({ userMessage: "BASIS\n\n## Running context\nCTX", controle }));
    const vroeg = await speelStap(metContext(), huidigMidden(), 1, { roep: async () => resp(goed), apiKey: "k" }, { bronFeitenVanSet: null, runKey: "p", herstelTeller: { n: 0 } });
    const na6 = await speelStap(metContext(), huidigMidden(), 1, { roep: async () => resp(goed), apiKey: "k" }, { bronFeitenVanSet: null, runKey: "p", herstelTeller: { n: 6 } });
    check("alleen zware waarschuwingen: herstel bij de eerste rondes, niet meer na 5 (zoals repairCount > 5)", vroeg.herstelrondes === 1 && na6.herstelrondes === 0, `${vroeg.herstelrondes} ${na6.herstelrondes} ${vroeg.meldingen.join(" | ").slice(0, 300)}`);
    const tellerFout = { n: 6 };
    const metFout = await speelStap(metContext(), huidigMidden(), 1, { roep: async () => resp("geen json"), apiKey: "k" }, { bronFeitenVanSet: null, runKey: "p", herstelTeller: tellerFout });
    check("na 5 rondes herstelt een FOUT nog wel, en de teller loopt op", metFout.herstelrondes === 1 && tellerFout.n === 7);
  }

  console.log("\n3. De kostenrem: niets zonder bevestiging, niets boven het plafond");
  {
    const sb = new FakeSupabase();
    const p = payload({ maxTokens: 1000 });
    sb.seed("eval_fixtures", [{ fixture_set: "demo-greentech:job", run_key: "r", step: 1, payload: p }]);
    const lijst = { data: Object.keys({ ...Object.fromEntries(Object.values(MODEL_REGISTRATIE.safety_retention).flatMap((i) => [[i.hoofd.model, 1], [i.terugval.model, 1]])), }).map((id) => ({ id, pricing: { prompt: "0.000001", completion: "0.000002" } })) };
    const alleModelIds = [...new Set(Object.values(MODEL_REGISTRATIE).flatMap((b) => Object.values(b).flatMap((i) => [i.hoofd.model, i.terugval.model])).concat(proefKandidaten("midden", "safety_retention").map((k) => k.model)))];
    const zdrLijst = { data: alleModelIds.map((model_id) => ({ model_id, safety_retention: false, pricing: { prompt: "0.000001", completion: "0.000002" } })) };
    let aanroepen = 0;
    const geschreven: Record<string, string> = {};
    const deps = (): ProefbankDeps => ({
      db: sb as never, modellijst: async () => lijst, zdrLijst: async () => zdrLijst, apiKey: "k",
      roep: async () => { aanroepen += 1; return resp("antwoord met kosten 1000"); },
      schrijf: (pad, inhoud) => { geschreven[pad] = inhoud; }, log: () => undefined, datum: () => new Date("2026-12-04T10:00:00Z"),
    });
    const opties = (extra: Partial<ProefbankOpties> = {}): ProefbankOpties => ({
      sets: ["demo-greentech:job"], fixturesBestand: null, beleid: "safety_retention", niveaus: null, kandidaten: [], alleenExtra: false,
      herhalingen: 3, beoordelaar: false, maxEuro: null, bevestigd: false, uitMap: "/uit", zaad: "z", ...extra,
    });
    const alleenSchatting = await voerProefbankUit(opties(), deps());
    check("zonder --bevestig-kosten: code 2, een schatting, geen enkele aanroep", alleenSchatting.code === 2 && alleenSchatting.schatting?.bovengrensEur != null && aanroepen === 0, `${alleenSchatting.code} ${aanroepen}`);
    const zonderPlafond = await voerProefbankUit(opties({ bevestigd: true }), deps());
    check("bevestigd zonder --max-euro: niets", zonderPlafond.code === 2 && aanroepen === 0);
    const bovengrens = alleenSchatting.schatting!.bovengrensEur!;
    const teLaag = await voerProefbankUit(opties({ bevestigd: true, maxEuro: bovengrens / 2 }), deps());
    check("bevestigd met --max-euro onder de bovengrens: weigert, niets", teLaag.code === 2 && aanroepen === 0);
    const echt = await voerProefbankUit(opties({ bevestigd: true, maxEuro: bovengrens + 1 }), deps());
    const deelnemersMidden = 1 + proefKandidaten("midden", "safety_retention").length;
    check("bevestigd en binnen het plafond: draait, 3 herhalingen x elke deelnemer", echt.code === 0 && aanroepen === 3 * deelnemersMidden, `${echt.code} ${aanroepen}`);
    check("rapport in markdown en json", "/uit/rapport.md" in geschreven && "/uit/rapport.json" in geschreven);
    const blind = Object.keys(geschreven).filter((k) => k.startsWith("/uit/blind/"));
    check("blinde lezing geschreven, sleutel ernaast en niet erin", blind.length > 0 && "/uit/sleutel-blind.json" in geschreven && !blind.some((k) => k.includes("sleutel")));
    const modellen = [...new Set(Object.values(MODEL_REGISTRATIE).flatMap((b) => Object.values(b).flatMap((i) => [i.hoofd.model, i.terugval.model])))];
    check("geen modelnaam in de blinde teksten", blind.every((k) => modellen.every((m) => !geschreven[k].includes(m) && !k.includes(m))));
    check("de sleutel noemt wel de modellen", modellen.some((m) => geschreven["/uit/sleutel-blind.json"].includes(m)));

    // Een kandidaat zonder prijs: de kosten zijn niet te begrenzen, dus niets.
    aanroepen = 0;
    const zonderPrijs = await voerProefbankUit(opties({ bevestigd: true, maxEuro: 1000, kandidaten: ["midden=proef/onbekend-model@high"], alleenExtra: true }), { ...deps(), modellijst: async () => ({ data: [] }) });
    check("een model zonder endpoint onder het beleid (niet in de ZDR-lijst): weigert, niets", zonderPrijs.code === 2 && zonderPrijs.schatting?.bovengrensEur === null && aanroepen === 0);
    check("kostenrem zegt waarom", /--bevestig-kosten/.test(kostenrem({ schatting: alleenSchatting.schatting!, bevestigd: false, maxEuro: 100 }).reden));

    // Zonder fixtures: uitleg hoe je ze vastlegt, niets gedraaid.
    const leeg: string[] = [];
    const geen = await voerProefbankUit(opties({ sets: ["bestaat-niet"], bevestigd: true, maxEuro: 100 }), { ...deps(), log: (r) => leeg.push(r) });
    check("zonder fixtures: code 2 en de uitleg over vastleggen (achter --bevestig-kosten)", geen.code === 2 && leeg.join("\n").includes("--vastleggen") && leeg.join("\n").includes("--bevestig-kosten"));
  }

  console.log("\n4. De schatting is een bovengrens");
  {
    const d = stelDeelnemersSamen({ niveaus: ["midden"], beleid: "safety_retention" });
    const plan = planAanroepen({ fixtures: [fix(payload({ maxTokens: 1000, controle: maandstapControle({ parseStap: 1, kanaal: "google_ads", kanaalregels: true, vorigeConclusie: undefined, beschikbaarheid: null, canoniek: undefined, liveTermen: undefined, herstel: { basis: "B", userMessage: "B", context: "" } }) }))], deelnemers: d, herhalingen: 2, beoordelaar: d[0] });
    const stap = plan.aanroepen.filter((a) => a.wat === "stap");
    check("per herhaling per deelnemer een stap en een herstelronde", stap.length === 2 * d.length && plan.aanroepen.filter((a) => a.wat === "herstel").length === 2 * d.length);
    check("uit = zichtbaar + denkruimte van die deelnemer", stap.every((a) => a.uitTokensMax === 1000 + redeneerruimte(d.find((x) => x.id === a.deelnemer)!.keuze)));
    check("beoordelaar: 4 aanroepen (2 passes, elk een retry) per kandidaat per herhaling", plan.aanroepen.filter((a) => a.wat === "beoordelaar").length === 4 * 2 * (d.length - 1));
    check("prijs zonder ZDR-lijst: de hoogste van lijst en registratie", prijsVoor("x/y-1", { "x/y-1": { in: 1, uit: 2 } }, { "x/y-1": { in: 3, uit: 1 } })?.in === 3 && prijsVoor("x/y-1", { "x/y-1": { in: 1, uit: 2 } }, { "x/y-1": { in: 3, uit: 1 } })?.uit === 2);
    const s = schatKosten(plan, {});
    check("zonder lijst: prijzen uit de registratie, bovengrens > 0", s.bovengrensEur !== null && s.bovengrensEur > 0);

    // Elke aanroep telt al zijn HTTP-pogingen (callOpenRouter probeert opnieuw bij afkappen, leeg of onleesbaar).
    check("pogingen = aanroepen x POGINGEN_PER_AANROEP (3)", POGINGEN_PER_AANROEP === 3 && s.pogingen === 3 * s.aanroepen);
    const een = planAanroepen({ fixtures: [fix(payload({ maxTokens: 100000 }))], deelnemers: [d[0]], herhalingen: 1, beoordelaar: null });
    const prijs = { [d[0].keuze.model]: { in: 1, uit: 1 } };
    const enkel = (een.aanroepen[0].inTokens + een.aanroepen[0].uitTokensMax) / 1e6;
    const sEen = schatKosten(een, {}, prijs);
    check("de bovengrens van één aanroep is 3 pogingen vol", Math.abs((sEen.bovengrensEur ?? 0) - (3 * enkel) / USD_PER_EUR) < 0.006, `${sEen.bovengrensEur} ${(3 * enkel) / USD_PER_EUR}`);

    // De prijs onder het beleid: het DUURSTE endpoint uit de ZDR-lijst, niet de mediaan.
    const zdrRuw = { data: [
      { model_id: "x/flash", safety_retention: false, pricing: { prompt: "0.0000006", completion: "0.0000024" } },
      { model_id: "x/flash", safety_retention: false, pricing: { prompt: "0.00000017", completion: "0.00000079" } },
      { model_id: "x/flash", safety_retention: true, pricing: { prompt: "0.000002", completion: "0.00001" } },
      { model_id: "x/alleen-sr", safety_retention: true, pricing: { prompt: "0.00000135", completion: "0.00000675" } },
    ] };
    const strikt = prijzenUitZdrLijst(zdrRuw, "strikt"), sr = prijzenUitZdrLijst(zdrRuw, "safety_retention");
    check("ZDR strikt: het duurste strikte endpoint (0,60/2,40), niet dat met safety retention", Math.abs(strikt["x/flash"].in - 0.6) < 1e-9 && Math.abs(strikt["x/flash"].uit - 2.4) < 1e-9 && !("x/alleen-sr" in strikt));
    check("ZDR safety_retention: ook de endpoints met safety retention", Math.abs(sr["x/flash"].uit - 10) < 1e-9 && Math.abs(sr["x/alleen-sr"].in - 1.35) < 1e-9);
    const pz = prijsVoor("x/flash", { "x/flash": { in: 0.1, uit: 0.2 } }, { "x/flash": { in: 0.17, uit: 0.79 } }, strikt);
    check("met ZDR-lijst wint het duurste endpoint van de registratie (mediaan)", Math.abs((pz?.in ?? 0) - 0.6) < 1e-9 && Math.abs((pz?.uit ?? 0) - 2.4) < 1e-9, JSON.stringify(pz));
    check("niet in de ZDR-lijst onder het beleid: geen prijs (dus niets)", prijsVoor("x/alleen-sr", {}, { "x/alleen-sr": { in: 1, uit: 1 } }, strikt) === null);
  }

  console.log("\n5. De slagingsregels");
  {
    const basis = (extra: Partial<Samenvatting>): Samenvatting => ({
      deelnemer: "midden:huidig", naam: "h", rol: "huidig", niveau: "midden", uitRegistratie: true, stappen: 6, geldigPct: 100, poortPct: 100,
      herstelPerRun: 1, gemarkeerd: 0, scenario: { gevonden: 30, gemist: 3, vals: 0, valseIds: [], runs: 3 }, promptTokens: 0, completionTokens: 0, reasoningTokens: null, reasoningStappen: 0, extractie: null, kostenEur: 0,
      beoordelaarKostenEur: null, beoordelaarConsistentPct: null, duurMsGem: 0, fouten: 0, ...extra,
    });
    const huidig = basis({});
    const paar = (totaal: "kandidaat_beter" | "gelijk" | "huidig_beter", consistent = true): PaarResultaat => ({ fixtureSet: "s", step: 1, niveau: "midden" as const, kandidaat: "midden:kandidaat1", herhaling: 1, reden: null, kostenUsd: 0.01,
      oordeel: { totaal, perDimensie: { sop_dekking: totaal, inzicht_waarom: totaal, actionability: totaal, leesbaarheid: totaal }, consistent, version: "v" } });
    const goed = beslis(huidig, basis({ deelnemer: "midden:kandidaat1", rol: "kandidaat", herstelPerRun: 2 }), [paar("gelijk"), paar("kandidaat_beter"), paar("gelijk"), paar("gelijk"), paar("huidig_beter")]);
    check("alles binnen de regels (80% gelijk of beter, herstel = nulmeting+1): GESLAAGD", goed.uitslag === "GESLAAGD", JSON.stringify(goed.regels));
    const vals = beslis(huidig, basis({ deelnemer: "midden:kandidaat1", rol: "kandidaat", scenario: { gevonden: 30, gemist: 3, vals: 1, valseIds: ["S7"], runs: 3 } }), [paar("gelijk")]);
    check("een nieuw vals scenario: NIET GESLAAGD", vals.uitslag === "NIET GESLAAGD" && vals.regels.find((r) => r.naam === "0 nieuwe vals")?.stand === "nee");
    const gemist = beslis(huidig, basis({ deelnemer: "midden:kandidaat1", rol: "kandidaat", scenario: { gevonden: 29, gemist: 4, vals: 0, valseIds: [], runs: 3 } }), [paar("gelijk")]);
    check("meer gemist: NIET GESLAAGD", gemist.uitslag === "NIET GESLAAGD");
    const poort = beslis(huidig, basis({ deelnemer: "midden:kandidaat1", rol: "kandidaat", poortPct: 83.3 }), [paar("gelijk")]);
    check("niet 100% door de poort: NIET GESLAAGD", poort.uitslag === "NIET GESLAAGD");
    const herstel = beslis(huidig, basis({ deelnemer: "midden:kandidaat1", rol: "kandidaat", herstelPerRun: 2.5 }), [paar("gelijk")]);
    check("herstel boven nulmeting+1: NIET GESLAAGD", herstel.uitslag === "NIET GESLAAGD");
    const slechter = beslis(huidig, basis({ deelnemer: "midden:kandidaat1", rol: "kandidaat" }), [paar("gelijk"), paar("huidig_beter"), paar("huidig_beter")]);
    check("beoordelaar onder 80%: NIET GESLAAGD", slechter.uitslag === "NIET GESLAAGD");
    const zonderOordeel = beslis(huidig, basis({ deelnemer: "midden:kandidaat1", rol: "kandidaat" }), []);
    check("zonder beoordelaar: NIET VOLLEDIG GEMETEN (niet groen)", zonderOordeel.uitslag === "NIET VOLLEDIG GEMETEN");
    const gestoptGoed = beslis(huidig, basis({ deelnemer: "midden:kandidaat1", rol: "kandidaat", herstelPerRun: 2 }), [paar("gelijk"), paar("kandidaat_beter")], "Gestopt op het plafond");
    check("alles goed maar de run stopte op het plafond: NIET VOLLEDIG GEMETEN", goed.uitslag === "GESLAAGD" && gestoptGoed.uitslag === "NIET VOLLEDIG GEMETEN", JSON.stringify(gestoptGoed.regels));

    // Een stap die niet afrondt, wijst af, ook op vrije tekst zonder poort en met een beoordelaar die tevreden is.
    const metFout = beslis(huidig, basis({ deelnemer: "midden:kandidaat1", rol: "kandidaat", poortPct: null, fouten: 1, geldigPct: 90 }), Array.from({ length: 10 }, () => paar("gelijk")));
    check("1 van 10 aanroepen mislukt: NIET GESLAAGD (regel 0 fouten en 100% geldig)", metFout.uitslag === "NIET GESLAAGD" && metFout.regels.find((r) => r.naam === "0 fouten en 100% geldig")?.stand === "nee", JSON.stringify(metFout.regels));

    // Een beoordelaar met volledige positievoorkeur: in de echte samenvoeging altijd inconsistent.
    const pass1 = (): PaarPass => { const x = { beter: "1" as const, citaat: "c", motivatie: "m" }; return { sop_dekking: x, inzicht_waarom: x, actionability: x, leesbaarheid: x, totaal: "1" }; };
    const altijdEen = voegPaarPassesSamen(pass1(), pass1());
    const positieParen: PaarResultaat[] = Array.from({ length: 5 }, () => ({ ...paar("gelijk"), oordeel: altijdEen }));
    const positie = beslis(huidig, basis({ deelnemer: "midden:kandidaat1", rol: "kandidaat" }), positieParen);
    const regel = positie.regels.find((r) => r.naam.startsWith("beoordelaar"));
    check("beoordelaar die altijd positie 1 kiest: niet gemeten, niet 'ja'", regel?.stand === "niet gemeten" && positie.uitslag !== "GESLAAGD", JSON.stringify(regel));
    const half = beslis(huidig, basis({ deelnemer: "midden:kandidaat1", rol: "kandidaat" }), [paar("huidig_beter"), paar("gelijk", false), paar("gelijk", false), paar("gelijk", false), paar("kandidaat_beter"), paar("kandidaat_beter"), paar("kandidaat_beter"), paar("kandidaat_beter"), paar("kandidaat_beter"), paar("kandidaat_beter")]);
    check("alleen consistente oordelen tellen: 6 van 7 gelijk of beter, de 3 inconsistente niet als gelijk", half.regels.find((r) => r.naam.startsWith("beoordelaar"))?.toelichting.startsWith("85.7% van 7 consistente") === true, JSON.stringify(half.regels.find((r) => r.naam.startsWith("beoordelaar"))));
  }

  console.log("\n6. Paarsgewijs, posities verwisseld");
  {
    const pass = (k: "1" | "2" | "gelijk"): PaarPass => {
      const d = { beter: k, citaat: "c", motivatie: "m" };
      return { sop_dekking: d, inzicht_waarom: d, actionability: d, leesbaarheid: d, totaal: k };
    };
    const consistent = voegPaarPassesSamen(pass("2"), pass("1")); // pass 1: kandidaat op 2; pass 2: kandidaat op 1
    check("in beide passes de kandidaat: kandidaat_beter, consistent", consistent.totaal === "kandidaat_beter" && consistent.consistent);
    const positie = voegPaarPassesSamen(pass("1"), pass("1")); // steeds de eerste positie
    check("steeds positie 1 (positievoorkeur): gelijk, niet consistent", positie.totaal === "gelijk" && !positie.consistent);
    // Per dimensie dezelfde ruil: in pass 1 staat de kandidaat op 2, in pass 2 op 1.
    const d = (beter: "1" | "2" | "gelijk") => ({ beter, citaat: "c", motivatie: "m" });
    const gemengd = voegPaarPassesSamen(
      { sop_dekking: d("2"), inzicht_waarom: d("1"), actionability: d("1"), leesbaarheid: d("gelijk"), totaal: "2" },
      { sop_dekking: d("1"), inzicht_waarom: d("2"), actionability: d("1"), leesbaarheid: d("gelijk"), totaal: "1" },
    );
    check("per dimensie: kandidaat in beide passes -> kandidaat_beter; huidig in beide -> huidig_beter; mee met de positie -> gelijk",
      gemengd.perDimensie.sop_dekking === "kandidaat_beter" && gemengd.perDimensie.inzicht_waarom === "huidig_beter" && gemengd.perDimensie.actionability === "gelijk" && gemengd.perDimensie.leesbaarheid === "gelijk",
      JSON.stringify(gemengd.perDimensie));
  }

  console.log("\n7. Fixtures, kandidaten en vastleggen");
  {
    const p = payload();
    const g = kiesFixtures([
      { fixture_set: "a", step: 1, payload: p }, { fixture_set: "a", step: 1, payload: { ...p, kind: "repair" } },
      { fixture_set: "b", step: 1, payload: { systemPrompt: "s", userMessage: "u", stepName: "x", sopType: "monthly", jsonMode: true } },
      { fixture_set: "c", step: 1, payload: p }, { fixture_set: "c", step: 1, payload: p },
    ]);
    check("herstel valt eruit, een oude set (vóór versie 2) en een set met dubbele stap worden afgewezen",
      g.fixtures.length === 1 && g.fixtures[0].fixtureSet === "a" && g.afgewezen.length === 2, JSON.stringify(g.afgewezen));
    const toets = kiesFixtures([
      { fixture_set: "toets-04:job-1", step: 1, payload: p },
      { fixture_set: "vrije-naam", step: 1, payload: { ...p, clientId: "toets-09" } },
    ]);
    check("een set van de toetsset (op naam of op klant) speelt de proefbank nooit af",
      toets.fixtures.length === 0 && toets.afgewezen.length === 2 && toets.afgewezen.every((a) => a.includes("toetsset")), JSON.stringify(toets.afgewezen));
    check("vastleggen voor een toets-account: geweigerd", !vastlegVerzoek({ cadans: "weekly", kanaal: "google_ads", klant: "toets-01", basisUrl: "http://localhost:3190", geheim: "g", nu: new Date("2026-12-04T10:00:00Z"), bevestigd: true }).ok);
    let fout = "";
    try { leesKandidaatArg("zwaar=proef/model-a", "safety_retention"); } catch (e) { fout = String(e); }
    check("een ad-hockandidaat zonder redeneerinstelling wordt geweigerd", fout.includes("verwacht"));
    const k = leesKandidaatArg("zwaar=proef/model-a@budget:6000", "strikt");
    check("ad hoc: budget, onder strikt google-vertex overgeslagen, niet uit de registratie",
      k.keuze.redeneren.soort === "budget" && k.keuze.negeer?.includes("google-vertex") === true && !k.uitRegistratie);
    check("het model met alleen safety retention staat onder strikt niet tussen de kandidaten",
      (["licht", "midden", "zwaar"] as const).every((n) => proefKandidaten(n, "strikt").every((x) => !MODEL_REGISTRATIE.safety_retention.midden.hoofd.model.includes(x.model))));
    check("onder safety_retention is dat model kandidaat op zwaar",
      proefKandidaten("zwaar", "safety_retention").some((x) => x.model === MODEL_REGISTRATIE.safety_retention.midden.hoofd.model));
    const basis = { cadans: "monthly", kanaal: "google_ads", klant: "demo-greentech", basisUrl: "http://localhost:3190", geheim: "g", nu: new Date("2026-12-04T10:00:00Z") };
    check("vastleggen zonder bevestiging: geweigerd", !vastlegVerzoek({ ...basis, bevestigd: false }).ok);
    check("vastleggen buiten deze machine: geweigerd", !vastlegVerzoek({ ...basis, bevestigd: true, basisUrl: "https://voorbeeld.nl" }).ok);
    check("vastleggen voor een echte klant: geweigerd", !vastlegVerzoek({ ...basis, bevestigd: true, klant: "klant-echt" }).ok);
    const v = vastlegVerzoek({ ...basis, bevestigd: true });
    check("vastleggen: capture_fixtures naar de maandroute met een verse setnaam",
      v.ok && v.url === "http://localhost:3190/api/analysis/monthly" && v.body.capture_fixtures === true && String(v.body.fixture_set).startsWith("demo-greentech:proefbank-monthly-google_ads-"));
  }

  console.log("\n8. De blinde lezing en de scenarioscore per kandidaat");
  {
    const d = stelDeelnemersSamen({ niveaus: ["midden"], beleid: "safety_retention" });
    const stap = (deelnemer: string, tekst: string, step = 1): StapResultaat => ({ fixtureSet: "demo-greentech:job", step, stepName: "Stap", niveau: "midden" as const, deelnemer, herhaling: 1, aanroepen: 1, herstelrondes: 0, geldig: true, poort: null, gemarkeerd: null, gemarkeerdBron: null, controle: "geen" as const, promptTokens: 0, completionTokens: 0, reasoningTokens: null, kostenUsd: null, duurMs: 0, fout: null, output: tekst, tekst, meldingen: [], extractie: null });
    const u = { stappen: [stap(d[0].id, "TEKST HUIDIG"), stap(d[1].id, "TEKST KANDIDAAT")], paren: [], scenario: [] };
    const b1 = maakBlindeLezing(u, d, "zaad-1");
    const pad = Object.keys(b1.teksten)[0];
    check("één bestand, A en B elk één van beide", Object.keys(b1.teksten).length === 1 && b1.teksten[pad].includes("TEKST HUIDIG") && b1.teksten[pad].includes("TEKST KANDIDAAT"));
    const s = b1.sleutel[pad];
    const aIsHuidig = b1.teksten[pad].indexOf("TEKST HUIDIG") < b1.teksten[pad].indexOf("TEKST KANDIDAAT");
    check("de sleutel klopt met de volgorde", (s.A === `${d[0].keuze.model} (effort ${(d[0].keuze.redeneren as { inspanning: string }).inspanning})`) === aIsHuidig, JSON.stringify(s));
    check("zelfde zaad, zelfde toewijzing", JSON.stringify(maakBlindeLezing(u, d, "zaad-1").sleutel) === JSON.stringify(b1.sleutel));

    // Twee kandidaten: de tekst van het huidige model mag niet in twee bestanden staan (dan verraadt
    // hij zich). Alle deelnemers van een stap staan samen in één bestand, onder geschudde letters.
    const drie: Deelnemer[] = [...d.slice(0, 2), { ...d[1], id: "midden:kandidaat-extra", keuze: { ...d[1].keuze, model: "proef/extra-1" } }];
    const u3 = { stappen: [1, 2].flatMap((st) => [stap(drie[0].id, `HUIDIG-${st}`, st), stap(drie[1].id, `KAND1-${st}`, st), stap(drie[2].id, `KAND2-${st}`, st)]), paren: [], scenario: [] };
    const b3 = maakBlindeLezing(u3, drie, "zaad-2");
    const bestanden = Object.values(b3.teksten);
    check("twee kandidaten: één bestand per stap, met A, B en C", bestanden.length === 2 && bestanden.every((t) => t.includes("## Tekst A") && t.includes("## Tekst B") && t.includes("## Tekst C")));
    check("geen tekst staat in meer dan één bestand", ["HUIDIG-1", "KAND1-1", "KAND2-1"].every((t) => bestanden.filter((b) => b.includes(t)).length === 1));
    check("de sleutel noemt per bestand drie deelnemers", Object.values(b3.sleutel).every((k) => Object.keys(k).length === 3 && Object.values(k).some((n) => n.startsWith("proef/extra-1"))));

    // Scenarioscore: per run de huidige uitvoer, en per kandidaat de run met ZIJN uitvoer op zijn niveau.
    const zwaarP = payload({ niveau: "zwaar", label: "z", stepName: "Slot" });
    const fixturesDemo = [fix(payload(), 1), fix(zwaarP, 2)];
    const alle = stelDeelnemersSamen({ niveaus: ["midden", "zwaar"], beleid: "safety_retention" });
    const gezien: string[] = [];
    const roep = async (k: ProefKeuze) => { gezien.push(`${k.niveau}:${k.model}`); return resp(`uitvoer van ${k.niveau}`); };
    const uit = await draaiProef({ fixtures: fixturesDemo, deelnemers: alle, herhalingen: 2, beoordelaar: null, runKey: "r" }, { roep, apiKey: "k" });
    const kandidaten = alle.filter((x) => x.rol === "kandidaat").length;
    check("scenarioscore: per herhaling de nulmeting plus elke kandidaat", uit.scenario.length === 2 * (1 + kandidaten), String(uit.scenario.length));
    check("elke stap alleen tegen de deelnemers van zijn eigen niveau", uit.stappen.every((s) => s.deelnemer.startsWith(`${s.niveau}:`)) && uit.stappen.length === 2 * alle.length);
    const echteKlant = await draaiProef({ fixtures: [fix(payload({ clientId: "demo-anders" }), 1, "demo-anders:j")], deelnemers: alle, herhalingen: 1, beoordelaar: null, runKey: "r" }, { roep, apiKey: "k" });
    check("geen scenarioscore buiten demo-greentech (de set is voor die klant geschreven)", echteKlant.scenario.length === 0);
  }

  console.log("\n9. Retries en de lopende rem (nep-fetch die afkapt: elke poging afgerekend)");
  {
    const echteFetch = global.fetch;
    const echteTimeout = global.setTimeout;
    // De wachttijd tussen pogingen van callOpenRouter (2 en 4 s) is hier niet het onderwerp.
    (global as unknown as { setTimeout: (fn: () => void, ms: number) => unknown }).setTimeout = (fn: () => void) => echteTimeout(fn, 0);
    let pogingen = 0;
    global.fetch = (async () => {
      pogingen += 1;
      return { ok: true, status: 200,
        json: async () => ({ id: "x", model: "nep/afkapper", choices: [{ message: { content: '{"narr' }, finish_reason: "length" }], usage: { prompt_tokens: 100, completion_tokens: 5000, total_tokens: 5100, cost: 0.01 } }),
        text: async () => "" };
    }) as unknown as typeof fetch;
    const controle = maandstapControle({ parseStap: 1, kanaal: "google_ads", kanaalregels: true, vorigeConclusie: undefined, beschikbaarheid: null, canoniek: undefined, liveTermen: undefined, herstel: { basis: "B", userMessage: "B", context: "" } });
    const f = fix(payload({ userMessage: "B", maxTokens: 5000, controle }));
    const d = stelDeelnemersSamen({ niveaus: ["midden"], beleid: "safety_retention" });
    const plan = planAanroepen({ fixtures: [f], deelnemers: d, herhalingen: 1, beoordelaar: null });
    const s = schatKosten(plan, {});
    const uit = await draaiProef({ fixtures: [f], deelnemers: d, herhalingen: 1, beoordelaar: null, runKey: "r" }, { roep: (k, o) => callProefModel(k, o), apiKey: "k" });
    check("afgekapt: werkelijke HTTP-pogingen <= geplande pogingen", pogingen > plan.aanroepen.length && pogingen <= s.pogingen, `pogingen ${pogingen}, gepland ${plan.aanroepen.length} aanroepen / ${s.pogingen} pogingen`);
    const werkelijkUsd = uit.stappen.reduce((a, x) => a + (x.kostenUsd ?? 0), 0);
    check("het rapport telt elke afgerekende poging (0,01 per poging)", Math.abs(werkelijkUsd - pogingen * 0.01) < 1e-9, `${werkelijkUsd} ${pogingen}`);

    // De lopende rem: een plafond waar de run niet in past, stopt vóór de aanroep die erover zou kunnen gaan.
    pogingen = 0;
    const prijzen = { [d[0].keuze.model]: { in: 1, uit: 1 }, ...Object.fromEntries(d.map((x) => [x.keuze.model, { in: 1, uit: 1 }])) };
    const teller = maakKostenteller(0.05, (m) => prijzen[m] ?? null);
    const gestopt = await draaiProef({ fixtures: [f], deelnemers: d, herhalingen: 5, beoordelaar: null, runKey: "r" }, { roep: (k, o) => callProefModel(k, o), apiKey: "k", teller });
    check("de run stopt op het plafond, met een melding", typeof gestopt.gestopt === "string" && /plafond/.test(gestopt.gestopt ?? ""), String(gestopt.gestopt));
    check("besteed blijft onder --max-euro", teller.besteedUsd() <= 0.05 * USD_PER_EUR + 1e-9 && (gestopt.besteedUsd ?? 0) === teller.besteedUsd(), `${teller.besteedUsd()}`);
    check("en er zijn minder aanroepen gedaan dan de volle run", gestopt.stappen.length < 5 * d.length);
    const rapport = maakRapport({ gemaakt: "t", beleid: "safety_retention", herhalingen: 5, sets: ["s"], afgewezen: [], schatting: s, uitkomst: gestopt, deelnemers: d });
    check("een gestopte run is nooit GESLAAGD en het rapport zegt dat hij stopte", rapport.beslissingen.every((b) => b.uitslag !== "GESLAAGD") && rapportMarkdown(rapport).includes("GESTOPT"));
    global.fetch = echteFetch;
    (global as unknown as { setTimeout: typeof echteTimeout }).setTimeout = echteTimeout;

    // De beoordelaar: zijn kosten in het rapport, ook van een mislukte aanroep, en onder de rem.
    const geldigOordeel = JSON.stringify((() => { const x = { beter: "gelijk", citaat: "c", motivatie: "m" }; return { sop_dekking: x, inzicht_waarom: x, actionability: x, leesbaarheid: x, totaal: "gelijk" }; })());
    const zwaar = niveauInstelling("zwaar", "safety_retention").hoofd;
    const b: Deelnemer = { id: "beoordelaar", rol: "huidig", niveau: "zwaar", beleid: "safety_retention", keuze: zwaar, schattingUsdPer1M: zwaar.schattingUsdPer1M, uitRegistratie: true };
    const roep = async (k: ProefKeuze, o: NiveauVerzoek) => (o.label === "proefbank-beoordelaar" ? resp(geldigOordeel, { kostenUsd: 0.005 }) : resp("tekst", { kostenUsd: 0.002 }));
    const fv = fix(payload({ controle: null, jsonMode: false }));
    const metB = await draaiProef({ fixtures: [fv], deelnemers: d, herhalingen: 1, beoordelaar: b, runKey: "r" }, { roep, apiKey: "k" });
    check("beoordelaar: kosten per paar (2 passes x 0,005)", metB.paren.length === d.length - 1 && metB.paren.every((p) => Math.abs((p.kostenUsd ?? 0) - 0.01) < 1e-12), JSON.stringify(metB.paren.map((p) => p.kostenUsd)));
    const rB = maakRapport({ gemaakt: "t", beleid: "safety_retention", herhalingen: 1, sets: ["s"], afgewezen: [], schatting: s, uitkomst: metB, deelnemers: d });
    const kand = rB.samenvatting.find((x) => x.rol === "kandidaat")!;
    check("beoordelaarskosten per kandidaat in de samenvatting en in rapport.md", kand.beoordelaarKostenEur !== null && kand.beoordelaarKostenEur > 0 && rapportMarkdown(rB).includes("beoordelaar €") && /waarvan stappen .* en beoordelaar € 0\.0/.test(rapportMarkdown(rB)), rapportMarkdown(rB).split("\n").slice(0, 6).join(" / "));
    const roepFout = async (k: ProefKeuze, o: NiveauVerzoek): Promise<OpenRouterResponse> => {
      if (o.label === "proefbank-beoordelaar") throw metVerbruik(new Error("leeg na 3 pogingen"), { kostenUsd: 0.007, promptTokens: 10, completionTokens: 10, tokensUsed: 20, cachedPromptTokens: 0 });
      return resp("tekst");
    };
    const metBFout = await draaiProef({ fixtures: [fv], deelnemers: d, herhalingen: 1, beoordelaar: b, runKey: "r" }, { roep: roepFout, apiKey: "k" });
    check("mislukte beoordelaarsaanroep: geen oordeel, wel zijn kosten", metBFout.paren.every((p) => p.oordeel === null && p.kostenUsd === 0.007));
    // De stappen kosten hier niets, de beoordelaar wel: de rem moet hem tegenhouden, niet de stappen.
    const strak = maakKostenteller(0.0001, (m) => (m === "proef/beoordelaar-1" ? { in: 1, uit: 1 } : { in: 0, uit: 0 }));
    let beoordelaarGeroepen = 0;
    const telB = async (k: ProefKeuze, o: NiveauVerzoek) => { if (o.label === "proefbank-beoordelaar") beoordelaarGeroepen += 1; return resp(geldigOordeel, { kostenUsd: 0 }); };
    const remB = await draaiProef({ fixtures: [fv], deelnemers: d, herhalingen: 1, beoordelaar: { ...b, keuze: { ...b.keuze, model: "proef/beoordelaar-1", redeneren: { soort: "budget", tokens: BEOORDELAAR_MAX_TOKENS } } }, runKey: "r" }, { roep: telB, apiKey: "k", teller: strak });
    check("de rem geldt ook vóór de beoordelaar: stappen gespeeld, beoordelaar niet geroepen, run gestopt", typeof remB.gestopt === "string" && beoordelaarGeroepen === 0 && remB.stappen.length === d.length, `${remB.gestopt} ${beoordelaarGeroepen} ${remB.stappen.length}`);
    const strakStap = maakKostenteller(0.0001, () => ({ in: 1, uit: 1 }));
    const remS = await draaiProef({ fixtures: [fv], deelnemers: d, herhalingen: 1, beoordelaar: null, runKey: "r" }, { roep: telB, apiKey: "k", teller: strakStap });
    check("en vóór de eerste stap als die al niet past", typeof remS.gestopt === "string" && remS.stappen.length === 0);
  }

  console.log(`\nRESULTAAT: ${passed} geslaagd, ${failed} gefaald\n`);
  if (failed > 0) process.exit(1);
}

main().catch((e) => { console.error(e); process.exit(1); });
