// llm_usage krijgt de WERKELIJKE kosten uit de OpenRouter-respons, en de code werkt ook zolang
// migratie 113 (niveau, aanbieder, duur, kostenbron) niet gedraaid is.
//
// Waarom: cost_eur was een schatting uit een prijstabel in de code. Die tabel rekende het
// middenmodel tegen de helft van zijn prijs, kende de redeneertokens niet apart, en gaf null bij
// elk model dat er niet in stond. Het plafond telde dus te laag, en niemand kon dat zien.
//
// Geen netwerk, geen database. Draaien: tsx lib/analysis/__llm_usage_werkelijk_test.ts

import {
  buildUsageRow, usageUitRespons, recordUsage, isOntbrekendeKolom, zonderKolommen113,
  vergeetKolommen113, KOLOMMEN_MIGRATIE_113, USD_PER_EUR, computeCallCost, MODEL_PRICES,
} from "./o2-targets-cost";
import { MODEL_REGISTRATIE } from "./model-registratie";
import type { OpenRouterResponse } from "./openrouter-client";

let passed = 0, failed = 0;
const check = (name: string, cond: boolean, detail = "") => {
  if (cond) { passed++; console.log(`  PASS  ${name}`); }
  else { failed++; console.log(`  FAIL  ${name}  ${detail}`); }
};

const model = MODEL_REGISTRATIE.strikt.midden.hoofd.model;

console.log("\n1. De werkelijke kosten winnen van de schatting");
{
  const rij = buildUsageRow({ runKey: "r", model, promptTokens: 10_000, completionTokens: 2_000, kostenUsd: 0.0108, niveau: "midden", databeleid: "strikt", aanbieder: "Fireworks", duurMs: 1234.4 });
  check("cost_eur is usage.cost omgerekend naar euro", rij.cost_eur === Math.round((0.0108 / USD_PER_EUR) * 1_000_000) / 1_000_000, String(rij.cost_eur));
  check("cost_usd bewaart het exacte bedrag", rij.cost_usd === 0.0108, String(rij.cost_usd));
  check("kosten_bron = openrouter", rij.kosten_bron === "openrouter");
  check("niveau, beleid, aanbieder en duur staan erin", rij.niveau === "midden" && rij.databeleid === "strikt" && rij.aanbieder === "Fireworks" && rij.duur_ms === 1234, JSON.stringify(rij));
  const schatting = computeCallCost(model, 10_000, 2_000, MODEL_PRICES);
  check("en dat is niet de schatting", rij.cost_eur !== schatting, `${rij.cost_eur} vs ${schatting}`);
}

console.log("\n1b. Een goedkope aanroep wordt niet op vier decimalen weggerond");
{
  // Een lichte aanroep kost $0,00005 tot $0,001. Op vier decimalen werd $0,00005 nul.
  const rij = buildUsageRow({ runKey: "r", model, promptTokens: 100, completionTokens: 16, kostenUsd: 0.00005 });
  check("cost_eur van $0,00005 is niet 0", rij.cost_eur === Math.round((0.00005 / USD_PER_EUR) * 1_000_000) / 1_000_000 && (rij.cost_eur as number) > 0, String(rij.cost_eur));
}

console.log("\n2. Zonder usage.cost: de schatting, en dat staat erbij");
{
  const rij = buildUsageRow({ runKey: "r", model, promptTokens: 10_000, completionTokens: 2_000, kostenUsd: null });
  check("cost_eur is de schatting uit de registratieprijzen", rij.cost_eur === computeCallCost(model, 10_000, 2_000, MODEL_PRICES), String(rij.cost_eur));
  check("kosten_bron = schatting", rij.kosten_bron === "schatting");
  check("cost_usd blijft leeg", rij.cost_usd === null);
  const onbekend = buildUsageRow({ runKey: "r", model: "proef/kandidaat", promptTokens: 1, completionTokens: 1 });
  check("onbekend model zonder usage.cost: null, geen verzonnen bedrag", onbekend.cost_eur === null);
  const gratis = buildUsageRow({ runKey: "r", model: "proef/kandidaat", promptTokens: 1, completionTokens: 1, kostenUsd: 0 });
  check("een echte nul uit OpenRouter blijft nul (geen schatting)", gratis.cost_eur === 0 && gratis.kosten_bron === "openrouter");
}

console.log("\n3. usageUitRespons neemt alles uit de respons over");
{
  const r: OpenRouterResponse = {
    output: "x", model, tokensUsed: 12, promptTokens: 10, completionTokens: 2, latencyMs: 777, retries: 0,
    cachedPromptTokens: 4, parseStatus: "ok", kostenUsd: 0.5, aanbieder: "DeepInfra", niveau: "licht", databeleid: "strikt",
  };
  const u = usageUitRespons(r);
  check("alle velden", u.model === model && u.promptTokens === 10 && u.completionTokens === 2 && u.cachedPromptTokens === 4 &&
    u.kostenUsd === 0.5 && u.aanbieder === "DeepInfra" && u.niveau === "licht" && u.databeleid === "strikt" && u.duurMs === 777, JSON.stringify(u));
}

console.log("\n4. Migratie 113 nog niet gedraaid: de rij gaat er alsnog in, zonder de nieuwe kolommen");
async function main() {
  check("PGRST204 herkend", isOntbrekendeKolom({ code: "PGRST204", message: "Could not find the 'niveau' column of 'llm_usage' in the schema cache" }));
  check("42703 herkend", isOntbrekendeKolom({ code: "42703", message: 'column "niveau" of relation "llm_usage" does not exist' }));
  check("een andere fout niet", !isOntbrekendeKolom({ code: "23505", message: "duplicate key" }));
  const kaal = zonderKolommen113({ a: 1, niveau: "x", aanbieder: "y", cost_usd: 1, kosten_bron: "z", duur_ms: 1, databeleid: "s" });
  check("zonderKolommen113 haalt precies die kolommen weg", Object.keys(kaal).join(",") === "a", JSON.stringify(kaal));

  const nepDb = (ontbreekt: boolean) => {
    const inserts: Record<string, unknown>[] = [];
    return {
      inserts,
      from: (_t: string) => ({
        insert: async (rij: Record<string, unknown>) => {
          inserts.push(rij);
          if (ontbreekt && KOLOMMEN_MIGRATIE_113.some((k) => k in rij)) {
            return { error: { code: "PGRST204", message: "Could not find the 'aanbieder' column of 'llm_usage' in the schema cache" } };
          }
          return { error: null };
        },
      }),
    };
  };
  const invoer = { runKey: "r", agencyId: "bureau-a", model, promptTokens: 1, completionTokens: 1, kostenUsd: 0.01, niveau: "licht" as const };

  vergeetKolommen113();
  const met = nepDb(false);
  await recordUsage(met as never, invoer);
  check("met migratie 113: één insert, met de nieuwe kolommen", met.inserts.length === 1 && met.inserts[0].niveau === "licht", JSON.stringify(met.inserts));

  vergeetKolommen113();
  const zonder = nepDb(true);
  await recordUsage(zonder as never, invoer);
  check("zonder: eerst geprobeerd, dan zonder de kolommen", zonder.inserts.length === 2 && !("niveau" in zonder.inserts[1]), JSON.stringify(zonder.inserts));
  check("en de werkelijke kosten staan er dan nog steeds in", zonder.inserts[1].cost_eur === Math.round((0.01 / USD_PER_EUR) * 1_000_000) / 1_000_000, String(zonder.inserts[1].cost_eur));
  await recordUsage(zonder as never, invoer);
  check("daarna meteen zonder (één insert per call, niet twee)", zonder.inserts.length === 3 && !("niveau" in zonder.inserts[2]), String(zonder.inserts.length));
  vergeetKolommen113();

  // Een waarde die een check weigert (23514): de rij alsnog, zonder de kolommen, en niet onthouden.
  const geweigerd: Record<string, unknown>[] = [];
  const checkDb = {
    from: (_t: string) => ({
      insert: async (rij: Record<string, unknown>) => {
        geweigerd.push(rij);
        if (rij.niveau === "beslissen") return { error: { code: "23514", message: 'new row violates check constraint "llm_usage_niveau_check"' } };
        return { error: null };
      },
    }),
  };
  await recordUsage(checkDb as never, { ...invoer, niveau: "beslissen" as never });
  check("check geweigerd: daarna zonder de kolommen, met de kosten", geweigerd.length === 2 && !("niveau" in geweigerd[1]) && typeof geweigerd[1].cost_eur === "number", JSON.stringify(geweigerd));
  await recordUsage(checkDb as never, invoer);
  check("en de volgende geldige rij gaat weer met de kolommen", geweigerd.length === 3 && geweigerd[2].niveau === "licht", JSON.stringify(geweigerd[2]));
  vergeetKolommen113();

  console.log(`\nRESULTAAT: ${passed} geslaagd, ${failed} gefaald\n`);
  if (failed > 0) process.exit(1);
}
main().catch((e) => { console.error(e); process.exit(1); });
