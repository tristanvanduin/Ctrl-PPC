// WEEKLY_COMPACT afspelen: stap 3 op vaste invoer met de oude en de compacte prompt. Geen
// modelaanroep: een nep-roep geeft vaste teksten terug.
// Draaien: tsx --tsconfig ./tsconfig.json lib/eval/__weekly_compact_afspelen_test.ts
//
// Wat hier bewaakt wordt, is wat de meting eerlijk maakt: beide varianten krijgen dezelfde
// vastgelegde context (stap 1, stap 2, open punten, maandoverdracht) en verschillen alleen in het
// campagnedeel en de opdrachtzin; uit is de vastgelegde aanroep zelf; de volgorde wisselt; een set
// met open punten van de dag zelf wordt herkend; en de beslissing wordt nooit groen zonder blinde
// oordelen.

import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { OpenRouterResponse } from "@/lib/analysis/openrouter-client";
import type { AccountType } from "@/lib/prompts/sop-prompts";
import type { Stap3Kanaal } from "@/lib/analysis/weekly-compact";
import { PlafondBereikt, type Kostenteller, type StapResultaat } from "./proefbank";
import type { VastgelegdeAanroep } from "./vastlegging";
import type { EvaluatieUitslag } from "./demo-scenarios";
import {
  bereidPaarVoor,
  huidigeDeelnemer,
  planVoorAfspelen,
  afspeelVolgorde,
  speelAf,
  beslisAfspelen,
  afspeelRapport,
  telOpenPuntenVanDag,
  MIN_TOKENBESPARING,
  type AfspeelPaar,
  type AfspeelRun,
} from "./weekly-compact-afspelen";

let passed = 0, failed = 0;
function check(label: string, cond: boolean, detail = ""): void {
  if (cond) passed += 1;
  else { failed += 1; console.error(`  FAIL  ${label}  ${detail}`); }
}

interface Vastgelegd {
  fixtureSet: string;
  kanaal: Stap3Kanaal;
  accountType: AccountType;
  systemPrompt: string;
  userMessage: string;
  goalsSection: string;
  campagnes: { kolommen: string[]; rijen: unknown[][] };
  instellingen: Record<string, unknown>[];
  impressieaandeel: Record<string, unknown>[] | null;
}

const SOP: Record<Stap3Kanaal, string> = { meta_ads: "meta_weekly", linkedin_ads: "linkedin_weekly", microsoft_ads: "microsoft_weekly" };
const deelnemer = huidigeDeelnemer("zwaar", "strikt");

/** De vastgelegde stap 3 als payload van versie 2, met de brondata zoals de route hem geeft. */
function uitVastgelegd(v: Vastgelegd): { s3: VastgelegdeAanroep; bron: unknown[] } {
  const rijen = v.campagnes.rijen.map((r) => Object.fromEntries(v.campagnes.kolommen.flatMap((k, i) => (r[i] === "__ontbreekt__" ? [] : [[k, r[i]]]))));
  const bron: unknown[] = [];
  bron[0] = v.goalsSection;
  const idx = v.kanaal === "microsoft_ads" ? 13 : 12;
  bron[idx] = rijen;
  bron[idx + 1] = v.instellingen;
  if (v.impressieaandeel) bron[idx + 2] = v.impressieaandeel;
  const s3: VastgelegdeAanroep = {
    versie: 2, clientId: "demo-greentech", niveau: "zwaar", databeleid: "strikt",
    model: deelnemer.keuze.model, redeneren: deelnemer.keuze.redeneren,
    maxTokens: null, jsonSchema: null, temperature: null, label: `${SOP[v.kanaal]}-step-3`, controle: null,
    systemPrompt: v.systemPrompt, userMessage: v.userMessage, stepName: "Budget & Spend Anomalies", sopType: SOP[v.kanaal], jsonMode: false, kind: "step",
  };
  return { s3, bron };
}

const resp = (output: string, promptTokens: number): OpenRouterResponse => ({
  output, model: "nep", tokensUsed: promptTokens + 50, promptTokens, completionTokens: 50, latencyMs: 1, retries: 0, cachedPromptTokens: 0, parseStatus: "not_json_mode", kostenUsd: 0.01, aanbieder: null,
} as OpenRouterResponse);

async function main(): Promise<void> {
  const vastgelegd = JSON.parse(readFileSync(join(__dirname, "..", "analysis", "__weekly_compact_vastgelegd.json"), "utf8")) as Vastgelegd[];

  console.log("bereidPaarVoor: zelfde context, alleen het campagnedeel verschilt");
  const paren: AfspeelPaar[] = [];
  for (const v of vastgelegd) {
    const { s3, bron } = uitVastgelegd(v);
    const p = bereidPaarVoor(v.fixtureSet, s3, bron);
    if ("fout" in p) { check(`${v.kanaal}: voorbereid`, false, p.fout); continue; }
    paren.push(p);
    check(`${v.kanaal}: uit is de vastgelegde aanroep zelf`, p.uit.payload === s3);
    const kop = v.userMessage.indexOf("## Campaign Performance (laatste 60 dagen");
    check(`${v.kanaal}: aan heeft dezelfde context tot het campagnedeel`, p.aan.payload.userMessage.slice(0, kop) === v.userMessage.slice(0, kop));
    check(`${v.kanaal}: aan heeft de weekvergelijking`, p.aan.payload.userMessage.includes("## Weekvergelijking per campagne"));
    check(`${v.kanaal}: aan heeft de compacte opdrachtzin`, p.aan.payload.systemPrompt.includes("tel niet zelf opnieuw op") && p.aan.payload.systemPrompt !== s3.systemPrompt);
    check(`${v.kanaal}: verder dezelfde aanroep (niveau, model, label, maxTokens)`, p.aan.payload.niveau === s3.niveau && p.aan.payload.model === s3.model && p.aan.payload.label === s3.label && p.aan.payload.maxTokens === s3.maxTokens);
    check(`${v.kanaal}: brondata uit = die van de route, aan = plus de twee weektabellen`, p.bronUit === bron && p.bronAan.length === bron.length + 2);
  }
  check("drie paren", paren.length === 3);

  // De Meta-set in de testfixture is de tweede run van die dag en heeft acht open punten van de
  // eerste; daarom speelt het meetplan standaard de set van 00:09.
  const meta = paren.find((p) => p.kanaal === "meta_ads")!;
  check("de Meta-set van 01:33 heeft open punten van dezelfde dag", meta.openPuntenVanDag === 8, String(meta.openPuntenVanDag));

  console.log("bereidPaarVoor weigert een uit die niet de vastgelegde prompt is");
  {
    const { s3, bron } = uitVastgelegd(vastgelegd[0]);
    const kapot = bereidPaarVoor(vastgelegd[0].fixtureSet, { ...s3, userMessage: s3.userMessage.replace("Focus alleen", "Focus vooral") }, bron);
    check("andere userMessage: fout", "fout" in kapot && kapot.fout.includes("wijkt af"), JSON.stringify(kapot).slice(0, 200));
    const geenKanaal = bereidPaarVoor("x", { ...s3, sopType: "weekly" }, bron);
    check("Google-weekly: fout", "fout" in geenKanaal);
  }

  console.log("open punten van de dag zelf");
  check("telt regels met de datum van de set", telOpenPuntenVanDag("\n- [2026-12-06] a\n- [2026-09-01] b\n- [2026-12-06] c", "2026-12-06") === 2);
  check("zonder datum: 0", telOpenPuntenVanDag("- [2026-12-06] a", null) === 0);

  console.log("plan en volgorde");
  {
    const plan = planVoorAfspelen(paren, deelnemer, 3);
    check("plan: paren x 2 x herhalingen aanroepen", plan.aanroepen.length === paren.length * 2 * 3, String(plan.aanroepen.length));
    check("plan: alleen het huidige model", plan.aanroepen.every((a) => a.model === deelnemer.keuze.model));
    const v = afspeelVolgorde(paren, 3, "zaad");
    check("volgorde: elk paar per herhaling uit en aan direct na elkaar", v.every((x, i) => i % 2 === 1 || (v[i + 1].paar === x.paar && v[i + 1].herhaling === x.herhaling && v[i + 1].variant !== x.variant)));
    check("volgorde: niet altijd uit eerst", new Set(v.filter((_, i) => i % 2 === 0).map((x) => x.variant)).size === 2);
    check("volgorde: vast bij hetzelfde zaad", JSON.stringify(afspeelVolgorde(paren, 3, "zaad").map((x) => x.variant)) === JSON.stringify(v.map((x) => x.variant)));
  }

  console.log("speelAf: de juiste prompt en brondata per variant");
  {
    const gezien: Array<{ user: string; system: string }> = [];
    const { runs, gestopt } = await speelAf({ paren: [meta], deelnemer, herhalingen: 2, zaad: "z", runKey: "t" }, {
      apiKey: "k",
      roep: async (_k, o) => {
        gezien.push({ user: o.userMessage, system: o.systemPrompt });
        const aan = o.userMessage.includes("## Weekvergelijking per campagne");
        // Een getal dat alleen als weeksom bestaat: herleidbaar op gelijke grond, en bij uit niet op de productiegrond.
        return resp(aan ? "AAN\n[HOOG]: verlaag budget, spend € 9.876.543,21" : "UIT\n[KRITIEK]: pauzeer X", aan ? 20000 : 55000);
      },
    });
    check("geen stop", gestopt === null);
    check("4 runs", runs.length === 4);
    check("uit kreeg precies de vastgelegde prompt", gezien.some((g) => g.user === meta.uit.payload.userMessage && g.system === meta.uit.payload.systemPrompt));
    check("aan kreeg de compacte prompt", gezien.some((g) => g.user === meta.aan.payload.userMessage && g.system === meta.aan.payload.systemPrompt));
    const aan = runs.find((r) => r.variant === "aan")!, uit = runs.find((r) => r.variant === "uit")!;
    check("tekst per variant", aan.resultaat.output.startsWith("AAN") && uit.resultaat.output.startsWith("UIT"));
    check("acties geteld", aan.acties.HOOG === 1 && uit.acties.KRITIEK === 1);
    check("gelijke grond is geteld", aan.nietHerleidbaarGelijkeGrond !== null && uit.nietHerleidbaarGelijkeGrond !== null);
    check("prompt_tokens per variant", aan.resultaat.promptTokens === 20000 && uit.resultaat.promptTokens === 55000);
  }

  console.log("speelAf: het plafond stopt de run en geeft wat er was");
  {
    let n = 0;
    const teller: Kostenteller = {
      voorAanroep: () => { if (++n > 3) throw new PlafondBereikt("plafond"); },
      na: () => {},
      besteedUsd: () => 0,
    };
    const { runs, gestopt } = await speelAf({ paren: [meta], deelnemer, herhalingen: 3, zaad: "z", runKey: "t" }, { apiKey: "k", teller, roep: async () => resp("x", 1) });
    check("gestopt met de melding", gestopt === "plafond");
    check("drie runs bewaard", runs.length === 3, String(runs.length));
    const b = beslisAfspelen(runs, null, null, 3);
    check("een gestopte meting is niet volledig gemeten", b.every((x) => x.uitslag !== "GESLAAGD"), JSON.stringify(b.map((x) => x.uitslag)));
  }

  console.log("de beslissing");
  {
    const scen = (status: Record<string, string>, gemist: number): EvaluatieUitslag => ({
      scenarios: Object.entries(status).map(([id, st]) => ({ id, titel: id, kanaal: "meta", status: st as "gevonden", gevonden: [], gemist: [], vals: [] })),
      gevonden: 0, gemist, vals: 0, inBereik: Object.keys(status).length,
    });
    const run = (variant: "uit" | "aan", h: number, opts: { tokens?: number; s2?: string; gemist?: number; nh?: number } = {}): AfspeelRun => ({
      fixtureSet: "set", kanaal: "meta_ads", sopType: "meta_weekly", variant, herhaling: h,
      resultaat: { geldig: true, fout: null, promptTokens: opts.tokens ?? (variant === "uit" ? 55000 : 20000), completionTokens: 1, kostenUsd: 0.1, gemarkeerd: 0, output: "t" } as unknown as StapResultaat,
      nietHerleidbaarGelijkeGrond: opts.nh ?? 2,
      scenarios: scen({ S2: opts.s2 ?? "gevonden", S3: "gemist" }, opts.gemist ?? 1),
      acties: { KRITIEK: 0, HOOG: 1, MEDIUM: 0 },
    });
    const goed = [1, 2, 3].flatMap((h) => [run("uit", h), run("aan", h)]);
    const sleutel = { "meta_ads-paar-1.md": { A: "aan (x)", B: "uit (x)" }, "meta_ads-paar-2.md": { A: "uit (x)", B: "aan (x)" }, "meta_ads-paar-3.md": { A: "aan (x)", B: "uit (x)" } };
    const oordelen = {
      "meta_ads-paar-1.md": { beter: "gelijk" as const, ontbrekendInA: 0, ontbrekendInB: 0 },
      "meta_ads-paar-2.md": { beter: "B" as const, ontbrekendInA: 1, ontbrekendInB: 0 },
      "meta_ads-paar-3.md": { beter: "A" as const, ontbrekendInA: 0, ontbrekendInB: 1 },
    };
    const zonder = beslisAfspelen(goed, sleutel, null, 3);
    check("zonder oordelen: NIET VOLLEDIG GEMETEN", zonder[0].uitslag === "NIET VOLLEDIG GEMETEN", zonder[0].uitslag);
    const met = beslisAfspelen(goed, sleutel, oordelen, 3);
    check("met oordelen en alles goed: GESLAAGD", met[0].uitslag === "GESLAAGD", JSON.stringify(met[0].regels.filter((r) => r.stand !== "ja")));
    const halfOordeel = beslisAfspelen(goed, sleutel, { "meta_ads-paar-1.md": oordelen["meta_ads-paar-1.md"] }, 3);
    check("een deel van de paren beoordeeld: NIET VOLLEDIG GEMETEN", halfOordeel[0].uitslag === "NIET VOLLEDIG GEMETEN");

    const slechter = { ...oordelen, "meta_ads-paar-1.md": { beter: "B" as const, ontbrekendInA: 0, ontbrekendInB: 0 }, "meta_ads-paar-2.md": { beter: "A" as const, ontbrekendInA: 0, ontbrekendInB: 0 } };
    check("blind: 1 van 3 gelijk of beter is NIET GESLAAGD", beslisAfspelen(goed, sleutel, slechter, 3)[0].uitslag === "NIET GESLAAGD");
    const actiesKwijt = { ...oordelen, "meta_ads-paar-1.md": { beter: "gelijk" as const, ontbrekendInA: 4, ontbrekendInB: 0 } };
    check("acties: aan mist er 4, uit 2: NIET GESLAAGD", beslisAfspelen(goed, sleutel, actiesKwijt, 3)[0].regels.find((r) => r.regel.startsWith("acties"))?.stand === "nee");

    const s2Weg = [1, 2, 3].flatMap((h) => [run("uit", h), run("aan", h, { s2: h === 1 ? "gevonden" : "gemist", gemist: 1 })]);
    const r2 = beslisAfspelen(s2Weg, sleutel, oordelen, 3)[0];
    check("een stabiel gevonden scenario dat bij aan wegvalt: NIET GESLAAGD", r2.uitslag === "NIET GESLAAGD" && r2.regels.some((r) => r.stand === "nee" && r.detail.includes("S2")), JSON.stringify(r2.regels));
    const weinigBesparing = [1, 2, 3].flatMap((h) => [run("uit", h), run("aan", h, { tokens: 55000 - MIN_TOKENBESPARING + 1 })]);
    check("te weinig besparing: NIET GESLAAGD", beslisAfspelen(weinigBesparing, sleutel, oordelen, 3)[0].uitslag === "NIET GESLAAGD");
    const meerVerzonnen = [1, 2, 3].flatMap((h) => [run("uit", h), run("aan", h, { nh: 5 })]);
    check("meer niet-herleidbare getallen: NIET GESLAAGD", beslisAfspelen(meerVerzonnen, sleutel, oordelen, 3)[0].uitslag === "NIET GESLAAGD");
    const rapport = afspeelRapport(goed, met, ["kop"]);
    check("rapport noemt de uitslag en elke run", rapport.includes("## meta_ads: GESLAAGD") && (rapport.match(/\| meta_ads-(uit|aan)-\d/g) ?? []).length === 6);
  }

  console.log(`\n${passed} geslaagd, ${failed} mislukt`);
  if (failed > 0) process.exit(1);
}

main().catch((e) => { console.error(e); process.exit(1); });
