// De proefbank van het beslisniveau (beslis-proefbank.ts) en de referentielijst (zoekterm-referentie.ts).
//
// Bewaakt: de referentielijst is bruikbaar (elk label een bron, unieke sleutels, alle labels
// gedekt, de ontworpen demogevallen erin); de score klopt (precisie, recall, valse negatives ook na
// de vangrails); beide paden draaien de productiecode; de kostenrem houdt alles tegen zonder
// bevestiging en stopt op het plafond; de cascadeproef vergelijkt met en zonder.
// Geen netwerk, geen kosten: nep-aanroepen. Draaien: tsx lib/eval/__beslis_proefbank_test.ts

import { readFileSync } from "node:fs";
import { ZOEKTERM_REFERENTIE, rijSleutel } from "./zoekterm-referentie";
import {
  scoorZoektermen,
  speelZoektermen,
  speelCascade,
  zoektermFixtureUitDemo,
  leesZoektermFixture,
  voerZoektermProefUit,
  voerCascadeProefUit,
  planZoektermen,
  type ZoektermVoorspelling,
  type BeslisProefDeps,
} from "./beslis-proefbank";
import { maakKostenteller, PlafondBereikt, type Kostenteller, type ProefFixture } from "./proefbank";
import type { VastgelegdeAanroep } from "./vastlegging";
import { ZOEKTERM_LABELS, LABELVRAAG, type ZoektermLabel, type BeslisFn } from "@/lib/analysis/zoekterm-beslisser";
import { niveauInstelling, beslisInstelling } from "@/lib/analysis/model-registratie";
import type { OpenRouterResponse, BeslisRespons } from "@/lib/analysis/openrouter-client";
import type { NiveauVerzoek } from "@/lib/analysis/llm-router";

let passed = 0, failed = 0;
const check = (name: string, cond: boolean, detail = "") => {
  if (cond) { passed++; console.log(`  PASS  ${name}`); }
  else { failed++; console.log(`  FAIL  ${name}  ${detail}`); }
};

const resp = (output: string, kosten = 0.002): OpenRouterResponse => ({
  output, model: "nep/licht", tokensUsed: 150, promptTokens: 100, completionTokens: 50, latencyMs: 1, retries: 0, cachedPromptTokens: 0, parseStatus: "ok", kostenUsd: kosten, aanbieder: null,
});
const beslisResp = (keuze: string | null, zekerheid = 0.95): BeslisRespons => ({
  antwoorden: keuze ? { [LABELVRAAG]: { type: "choice", keuze, kansen: {}, zekerheid } } : {}, model: "nep/beslis", aanbieder: null, id: null,
  promptTokens: 400, completionTokens: 0, cachedPromptTokens: 0, kostenUsd: 0.0000168, latencyMs: 80, retries: 0,
});
// De gratis publieke lijsten, als nep: elk model een strikt endpoint met een kleine prijs.
const zdrLijst = () => {
  const modellen = new Set<string>([niveauInstelling("licht", "safety_retention").hoofd.model, niveauInstelling("midden", "safety_retention").hoofd.model, niveauInstelling("zwaar", "safety_retention").hoofd.model, beslisInstelling("safety_retention").hoofd.model]);
  return { data: [...modellen].map((model_id) => ({ model_id, safety_retention: false, pricing: { prompt: "0.000001", completion: "0.000002" } })) };
};

async function main() {
  console.log("\n1. De referentielijst");
  {
    const sleutels = ZOEKTERM_REFERENTIE.map((r) => rijSleutel(r.rij));
    check("sleutels uniek (zelfde term in een andere campagne is een eigen rij)", new Set(sleutels).size === sleutels.length);
    check("elk item heeft een bron en een toelichting", ZOEKTERM_REFERENTIE.every((r) => r.bron.length > 10 && r.toelichting.length > 3));
    // De zoekterm staat letterlijk (als stringliteral) in het bestand dat het item als bron noemt.
    const bestanden = new Map<string, string>();
    const nietGevonden = ZOEKTERM_REFERENTIE.filter((r) => {
      if (!bestanden.has(r.bronbestand)) bestanden.set(r.bronbestand, readFileSync(r.bronbestand, "utf8"));
      const inhoud = bestanden.get(r.bronbestand)!;
      return ![`"${r.rij.searchTerm}"`, `'${r.rij.searchTerm}'`, `\`${r.rij.searchTerm}\``].some((x) => inhoud.includes(x));
    }).map((r) => `${r.rij.searchTerm} (${r.bronbestand})`);
    check("elke term staat letterlijk in zijn bronbestand", nietGevonden.length === 0, nietGevonden.join("; "));
    check("de bron-tekst noemt het bronbestand (of zijn naam)", ZOEKTERM_REFERENTIE.every((r) => r.bron.includes(r.bronbestand.split("/").pop()!)));
    check("elk label komt voor", ZOEKTERM_LABELS.every((l) => ZOEKTERM_REFERENTIE.some((r) => r.label === l)), ZOEKTERM_LABELS.filter((l) => !ZOEKTERM_REFERENTIE.some((r) => r.label === l)).join(","));
    const label = (t: string) => ZOEKTERM_REFERENTIE.find((r) => r.rij.searchTerm === t)?.label;
    check("S20: greenhouse jobs is een negative", label("greenhouse jobs") === "irrelevant_negatief");
    check("hydroponics diy home is een negative", label("hydroponics diy home") === "irrelevant_negatief");
    check("S19: kas kopen tweedehands is te vroeg (twijfel), geen negative", label("kas kopen tweedehands") === "twijfel");
    check("een term met conversies is nooit een negative", ZOEKTERM_REFERENTIE.filter((r) => r.rij.conversions > 0).every((r) => r.label !== "irrelevant_negatief"));
    const fx = zoektermFixtureUitDemo(new Date("2026-12-04T00:00:00Z"));
    check("de demo-set heeft elke term met zijn label", fx.rijen.length === ZOEKTERM_REFERENTIE.length && Object.keys(fx.referentie).length === ZOEKTERM_REFERENTIE.length);
    check("de demo-set heeft de systeemprompt van productie", /SEA-specialist/.test(fx.systemPrompt));
    check("een vastgelegde set leest terug", leesZoektermFixture(JSON.parse(JSON.stringify(fx))).rijen.length === fx.rijen.length);
    let fout = "";
    try { leesZoektermFixture({ ...fx, referentie: { x: "onzin" } }); } catch (e) { fout = (e as Error).message; }
    check("een onbekend label wordt geweigerd", /onbekend label/.test(fout));
  }

  console.log("\n2. De score");
  {
    const ref: Record<string, ZoektermLabel> = { a: "irrelevant_negatief", b: "relevant", c: "twijfel", d: "merk", e: "irrelevant_negatief" };
    const v = (label: ZoektermLabel, negatiefNaVangrails = false): ZoektermVoorspelling => ({ label, negatiefNaVangrails, via: "model" });
    const perfect = scoorZoektermen(ref, new Map(Object.entries(ref).map(([k, l]) => [k, v(l, l === "irrelevant_negatief")])));
    check("alles goed: 5/5, precisie en recall 100%", perfect.juist === 5 && perfect.perLabel.irrelevant_negatief.precisie === 1 && perfect.perLabel.irrelevant_negatief.recall === 1);
    check("alles goed: geen valse negatives", perfect.valseNegatives.length === 0 && perfect.valseNegativesNaVangrails.length === 0);
    const s = scoorZoektermen(ref, new Map([
      ["a", v("irrelevant_negatief", true)],
      ["b", v("irrelevant_negatief", false)], // goede term als negative; de vangrail redde hem
      ["c", v("irrelevant_negatief", true)], // en deze niet
      ["d", v("relevant")],
      // e ontbreekt
    ]));
    check("juist 1 van 5", s.juist === 1 && s.totaal === 5, `${s.juist}/${s.totaal}`);
    check("valse negatives: b en c", s.valseNegatives.length === 2, JSON.stringify(s.valseNegatives));
    check("na de vangrails alleen c", s.valseNegativesNaVangrails.join() === "c", JSON.stringify(s.valseNegativesNaVangrails));
    check("irrelevant_negatief: precisie 1/3, recall 1/2", Math.abs((s.perLabel.irrelevant_negatief.precisie ?? 0) - 1 / 3) < 1e-9 && s.perLabel.irrelevant_negatief.recall === 0.5);
    check("gemist: e (ook een gemiste negative)", s.gemist.join() === "e" && s.gemisteNegatives.includes("e"));
    check("merk: recall 0, precisie n.v.t. (nooit voorspeld)", s.perLabel.merk.recall === 0 && s.perLabel.merk.precisie === null);
    check("relevant: fp 1 (d), fn 1 (b)", s.perLabel.relevant.fp === 1 && s.perLabel.relevant.fn === 1);
  }

  console.log("\n3. Beide paden op de demo-set, met nep-aanroepen");
  {
    const fx = zoektermFixtureUitDemo(new Date());
    // Het modelpad: een nep-model dat elk woord "jobs" negatief zet en de rest keep.
    let berichten = 0;
    const roepLicht = async (opts: NiveauVerzoek) => {
      berichten++;
      const regels = fx.rijen.map((r) => ({
        searchTerm: r.searchTerm, campaignName: r.campaignName, adGroupName: r.adGroupName, relevanceScore: 3, reason: "nep",
        verdict: /jobs|vacature|banen/.test(r.searchTerm) ? "irrelevant" : "relevant",
        recommendedAction: /jobs|vacature|banen/.test(r.searchTerm) ? "negative_exact" : "keep",
        ...(/greentech (amsterdam|beurs)/.test(r.searchTerm) ? { intentType: "branded_own" } : {}),
      }));
      check("modelpad: de systeemprompt van de set gaat mee", opts.systemPrompt === fx.systemPrompt);
      return resp(JSON.stringify(regels));
    };
    const model = await speelZoektermen(fx, "model", 0, { roepLicht, beslis: async () => { throw new Error("niet op het modelpad"); }, apiKey: "k", beleid: "safety_retention", runKey: "t" });
    check("modelpad: één batch, één aanroep", berichten === 1 && model.modelAanroepen === 1);
    check("modelpad: elke term voorspeld", model.voorspellingen.size === fx.rijen.length, String(model.voorspellingen.size));
    const sm = scoorZoektermen(fx.referentie, model.voorspellingen);
    check("modelpad: de intentie uit de ruwe uitvoer geeft merk", model.voorspellingen.get(rijSleutel(fx.rijen.find((r) => r.searchTerm === "greentech amsterdam")!))?.label === "merk");
    check("modelpad: kosten geteld", model.kostenUsd === 0.002);
    check("modelpad: geen valse negatives met dit nep-model", sm.valseNegatives.length === 0, JSON.stringify(sm.valseNegatives));

    // Het beslismodelpad: zegt overal irrelevant_negatief, behalve een weigering op één term.
    const weiger = "greenhouse gas emissions";
    const beslis: BeslisFn = async (o) => {
      const t = (o.state as { search_term: { text: string } }).search_term.text;
      return t === weiger ? beslisResp(null) : beslisResp("irrelevant_negatief");
    };
    let terugvalBatch = 0;
    const roepTerugval = async (opts: NiveauVerzoek) => {
      terugvalBatch++;
      check("terugval: alleen de geweigerde term gaat naar het modelpad", opts.userMessage.includes(weiger) && !opts.userMessage.includes("hydroponics diy home"));
      return resp(JSON.stringify([{ searchTerm: weiger, relevanceScore: 1, verdict: "irrelevant", recommendedAction: "negative_exact", reason: "x" }]));
    };
    const b = await speelZoektermen(fx, "beslismodel", 0, { roepLicht: roepTerugval, beslis, apiKey: "k", beleid: "safety_retention", runKey: "t" });
    check("beslismodel: één verzoek per term", b.beslisAanroepen === fx.rijen.length, String(b.beslisAanroepen));
    check("beslismodel: één term via de terugval", b.terugval === 1 && terugvalBatch === 1 && b.voorspellingen.get(rijSleutel(fx.rijen.find((r) => r.searchTerm === weiger)!))?.via === "terugval");
    const sb = scoorZoektermen(fx.referentie, b.voorspellingen);
    check("beslismodel overal negatief: de goede termen zijn valse negatives", sb.valseNegatives.length === ZOEKTERM_REFERENTIE.filter((r) => r.label !== "irrelevant_negatief").length, String(sb.valseNegatives.length));
    check("na de vangrails blijven de termen met conversies en in de merkcampagne staan", !sb.valseNegativesNaVangrails.some((x) => /kassenbouw offerte aanvragen|greentech amsterdam|greentech beurs amsterdam/.test(x)), JSON.stringify(sb.valseNegativesNaVangrails));
    check("na de vangrails telt S19 (kas kopen tweedehands) nog als valse negative: de vangrails redden hem niet", sb.valseNegativesNaVangrails.some((x) => /kas kopen tweedehands/.test(x)));
    check("beslismodel: kosten van beslissingen en terugval opgeteld", Math.abs((b.kostenUsd ?? 0) - ((fx.rijen.length) * 0.0000168 + 0.002)) < 1e-9, String(b.kostenUsd));
  }

  console.log("\n4. De kostenrem");
  {
    const fx = zoektermFixtureUitDemo(new Date());
    let aanroepen = 0;
    const deps: BeslisProefDeps = {
      roepNiveau: async () => { aanroepen++; return resp("[]"); },
      beslis: async () => { aanroepen++; return beslisResp("relevant"); },
      apiKey: "k", modellijst: async () => ({ data: [] }), zdrLijst: async () => zdrLijst(),
      schrijf: () => {}, log: () => {}, datum: () => new Date(),
    };
    const zonder = await voerZoektermProefUit(fx, ["model", "beslismodel"], { beleid: "safety_retention", herhalingen: 1, maxEuro: 5, bevestigd: false, uitMap: "/x" }, deps);
    check("zonder --bevestig-kosten: code 2, geen aanroep", zonder.code === 2 && aanroepen === 0);
    const zonderPlafond = await voerZoektermProefUit(fx, ["model"], { beleid: "safety_retention", herhalingen: 1, maxEuro: null, bevestigd: true, uitMap: "/x" }, deps);
    check("zonder --max-euro: code 2, geen aanroep", zonderPlafond.code === 2 && aanroepen === 0);
    const geenEndpoint = await voerZoektermProefUit(fx, ["beslismodel"], { beleid: "safety_retention", herhalingen: 1, maxEuro: 5, bevestigd: true, uitMap: "/x" }, { ...deps, zdrLijst: async () => ({ data: [] }) });
    check("een model zonder endpoint onder het beleid: code 2, geen aanroep", geenEndpoint.code === 2 && aanroepen === 0);
    const plan = planZoektermen(fx, ["beslismodel"], 2, "safety_retention");
    check("de bovengrens telt per term een beslissing en de volle terugval", plan.filter((a) => a.model === beslisInstelling("safety_retention").hoofd.model).length === 2 * fx.rijen.length && plan.some((a) => a.model === niveauInstelling("licht", "safety_retention").hoofd.model));
    const geschreven: Record<string, string> = {};
    const goed = await voerZoektermProefUit(fx, ["beslismodel"], { beleid: "safety_retention", herhalingen: 1, maxEuro: 5, bevestigd: true, uitMap: "/uit" }, { ...deps, schrijf: (p, i) => { geschreven[p] = i; } });
    check("bevestigd en onder het plafond: gedraaid, rapport geschreven", goed.code === 0 && !!geschreven["/uit/zoektermen.md"] && /precisie/.test(geschreven["/uit/zoektermen.md"]));
    // De lopende rem: een plafond van bijna niets stopt vóór de eerste beslissing.
    const teller = maakKostenteller(0.000001, () => ({ in: 1000, uit: 1000 }));
    let fout: Error | null = null;
    try { await speelZoektermen(fx, "beslismodel", 0, { roepLicht: async () => resp("[]"), beslis: async () => beslisResp("relevant"), apiKey: "k", beleid: "safety_retention", runKey: "t", teller }); }
    catch (e) { fout = e as Error; }
    check("de lopende rem stopt de proef (niet stil terugvallen)", fout?.name === "PlafondBereikt", fout?.message);
  }

  console.log("\n5. De cascade: met en zonder op dezelfde vastgelegde stap");
  {
    const hoofd = niveauInstelling("midden", "safety_retention").hoofd;
    const p: VastgelegdeAanroep = {
      versie: 2, systemPrompt: "SYS", userMessage: "De kosten waren 120 euro.", stepName: "Signalering", sopType: "weekly", jsonMode: false, kind: "step",
      clientId: "demo-greentech", niveau: "midden", databeleid: "safety_retention", model: hoofd.model, redeneren: hoofd.redeneren,
      maxTokens: null, jsonSchema: null, temperature: null, label: "weekly-step-1", controle: null,
    };
    const fixtures: ProefFixture[] = [{ fixtureSet: "demo-greentech:job", step: 1, payload: p }, { fixtureSet: "demo-greentech:job", step: 2, payload: { ...p, niveau: "licht" } }];
    const niveaus: string[] = [];
    const r = await speelCascade(fixtures, {
      roepNiveau: async (n) => { niveaus.push(n); return resp(`antwoord ${n}`, n === "licht" ? 0.001 : 0.01); },
      beslis: async (o) => ({ ...beslisResp(null), antwoorden: { [Object.keys(o.questions)[0]]: { type: "choice", keuze: "voldoet", kansen: {}, zekerheid: 0.9 } } }),
      apiKey: "k", beleid: "safety_retention", runKey: "t",
    });
    check("de stap op licht doet niet mee", r.every((x) => x.step === 1) && r.length === 2);
    check("zonder: alleen midden", r[0].variant === "zonder" && r[0].route === "uit" && r[0].niveau === "midden");
    check("met: licht goedgekeurd", r[1].variant === "met" && r[1].route === "goedkoop_geaccepteerd" && r[1].niveau === "licht");
    check("de aanroepen: midden (zonder), licht (met)", niveaus.join(",") === "midden,licht", niveaus.join(","));
    check("kosten: met is goedkoper, en de controle staat apart", (r[1].kostenUsd ?? 1) < (r[0].kostenUsd ?? 0) && (r[1].beslisKostenUsd ?? 0) > 0);
    check("de productiecontrole draaide op beide (geldig)", r.every((x) => x.geldig));
    let aanroepen = 0;
    const geweigerd = await voerCascadeProefUit(fixtures, { beleid: "safety_retention", herhalingen: 1, maxEuro: 5, bevestigd: false, uitMap: "/x" }, {
      roepNiveau: async () => { aanroepen++; return resp("x"); }, beslis: async () => { aanroepen++; return beslisResp(null); },
      apiKey: "k", modellijst: async () => ({ data: [] }), zdrLijst: async () => zdrLijst(), schrijf: () => {}, log: () => {}, datum: () => new Date(),
    });
    check("cascadeproef zonder bevestiging: niets gedraaid", geweigerd.code === 2 && aanroepen === 0);

    // De lopende rem op de controle: is het plafond na de chataanroep op licht bereikt, dan mag de
    // beslisaanroep NIET meer gebeuren, en stopt de proef (niet stil doorgaan).
    let beslisAanroepen = 0;
    let besteed = 0;
    const teller: Kostenteller = {
      voorAanroep: (model) => { if (besteed >= 1) throw new PlafondBereikt(`plafond bereikt vóór ${model}`); },
      na: (_m, v) => { besteed += v.kostenUsd ?? 0; },
      besteedUsd: () => besteed,
    };
    let plafondFout: Error | null = null;
    try {
      await speelCascade(fixtures, {
        // zonder: midden kost bijna niets; met: licht kost het hele plafond.
        roepNiveau: async (n) => resp(`antwoord ${n}`, n === "licht" ? 5 : 0.0001),
        beslis: async (o) => { beslisAanroepen++; return { ...beslisResp(null), antwoorden: { [Object.keys(o.questions)[0]]: { type: "choice", keuze: "voldoet", kansen: {}, zekerheid: 0.9 } } }; },
        apiKey: "k", beleid: "safety_retention", runKey: "t", teller,
      });
    } catch (e) { plafondFout = e as Error; }
    check("cascade: plafond na de chataanroep stopt vóór de controle", plafondFout instanceof PlafondBereikt && beslisAanroepen === 0, `${plafondFout?.message} / controles: ${beslisAanroepen}`);

    // Hetzelfde door voerCascadeProefUit, met de echte teller uit --max-euro: gestopt, code 1.
    beslisAanroepen = 0;
    const rapporten: Record<string, string> = {};
    const gestopt = await voerCascadeProefUit(fixtures, { beleid: "safety_retention", herhalingen: 1, maxEuro: 1, bevestigd: true, uitMap: "/c" }, {
      roepNiveau: async (n) => resp(`antwoord ${n}`, n === "licht" ? 50 : 0.0001),
      beslis: async (o) => { beslisAanroepen++; return { ...beslisResp(null), antwoorden: { [Object.keys(o.questions)[0]]: { type: "choice", keuze: "voldoet", kansen: {}, zekerheid: 0.9 } } }; },
      apiKey: "k", modellijst: async () => ({ data: [] }), zdrLijst: async () => zdrLijst(), schrijf: (pad, inhoud) => { rapporten[pad] = inhoud; }, log: () => {}, datum: () => new Date(),
    });
    check("cascadeproef: de lopende rem stopt hem (code 1), zonder controle-aanroep", gestopt.code === 1 && beslisAanroepen === 0 && /GESTOPT OP HET PLAFOND/.test(rapporten["/c/cascade.md"] ?? ""), `code ${gestopt.code}, controles ${beslisAanroepen}`);
  }

  console.log(`\nRESULTAAT: ${passed} geslaagd, ${failed} gefaald\n`);
  if (failed > 0) process.exit(1);
}

main().catch((e) => { console.error(e); process.exit(1); });
