// De maandanalyse in de valuta van het account. Geen netwerk (nep-fetch voor het model), geen
// database (FakeSupabase). Draaien: tsx --tsconfig ./tsconfig.json lib/analysis/__maand_valuta_test.ts
//
// WAAROM DEZE TEST BESTAAT
//
// De maandanalyse van 8 december 2026 op Meubelvoorbeeld.com (USD) schreef "€1.573 over twee
// maanden", "omzet €3.860,86 vs. target €831" en vergeleek de CPA met "sector mediaan €20". De
// jury: "route.ts r.2354/2371 zet het €-teken hard in de prompt. Daar komen sectorbenchmarks in
// euro bovenop." Deze test legt drie dingen vast:
//   1. runStep met de valuta van de klant: geen € naar het model, geen € terug in de uitvoer, en
//      voor een euroklant (de demo) dezelfde aanroep, byte voor byte;
//   2. de sectorbenchmarks in euro (CPA, CPC) vallen weg voor een ander of onbekend account, en
//      blijven voor de demo;
//   3. de maandroute geeft de valuta door en zet geen vast euroteken meer in zijn eigen invoer;
//   4. wat het maandspoor (claude/kwaliteit-maand) zelf aan bedragen schrijft, de samenvatting
//      bovenaan en de tekst van stap 6 zonder productdata, staat in de valuta van het account.

import { readFileSync } from "node:fs";
import { FakeSupabase } from "../decision/__fake_supabase";
import { runStep } from "./helpers";
import { formatSectorBenchmarkTabel, haalSectorBenchmarkRijen, zonderEuroBedragen } from "./expert-layers";
import { computeComparisonFacts, formatComparisonFacts } from "./comparison-facts";
import { buildMonthlyStepPrompt } from "../prompts/sop-prompts";
import { MONTHLY_V2_STEP_INSTRUCTIONS } from "../prompts/monthly-v2";
import { zetPromptInValuta } from "../format/bedrag";
import { leesCijfers } from "./brondata-toets";
import { analyseerMaandreeks } from "./maandreeks";
import { bouwSamenvatting } from "./maandrapport";
import { stap6ZonderData } from "./maand-dekking";

let passed = 0, failed = 0;
const check = (name: string, cond: boolean, detail = "") => {
  if (cond) { passed++; console.log(`  ok  ${name}`); }
  else { failed++; console.log(`  FAIL  ${name}  ${detail}`); }
};

process.env.LLM_BASE_URL = "https://openrouter.ai/api/v1";
delete process.env.LLM_DATABELEID;

// Het model antwoordt zoals op 8 december: met een euroteken bij een dollarbedrag.
const MODEL_ANTWOORD = JSON.stringify({
  narrative: "Remarketing #2 verbrandde €608.37 zonder conversies; remarketing doelgroepen verspillen €1.573.",
  conclusion: "Conversiewaarde implodeerde van €87.691,60 naar €3.860,86.",
});
const bodies: Array<{ messages: Array<{ role: string; content: string }> }> = [];
global.fetch = (async (_url: string, init: { body: string }) => {
  bodies.push(JSON.parse(init.body));
  return {
    ok: true, status: 200,
    json: async () => ({ id: "x", model: "nep/antwoord-1", choices: [{ message: { content: MODEL_ANTWOORD }, finish_reason: "stop" }], usage: { prompt_tokens: 100, completion_tokens: 50, total_tokens: 150, cost: 0.002 } }),
    text: async () => "",
  };
}) as unknown as typeof fetch;

// Echte invoer uit de run: de maandtargets en de campagnemetadata zoals route.ts ze schreef.
const SYSTEEM = buildMonthlyStepPrompt("## Doelen\n- Omzet jaardoel: €0", "ecommerce_roas", MONTHLY_V2_STEP_INSTRUCTIONS[1], "", undefined, "", "", { normBron: "vuistregel" });
const INVOER = "## Maandtargets\n- Maand 11: verwacht 62 conversies, €831 omzet, €28758 spend\n## Campaign Metadata\n- CP - Alfa Editions [TOF Exact Match] Top Locations 2025: type=SEARCH, bidding=MANUAL_CPC, target=0, budget=€425/dag, status=SERVING";

async function stap(valuta: string | null | undefined) {
  const sb = new FakeSupabase();
  bodies.length = 0;
  const res = await runStep({
    supabase: sb as never, apiKey: "k", clientId: "gads-9990001234", sopType: "monthly", systemPrompt: SYSTEEM, userMessage: INVOER,
    periodStart: "2025-11-01", periodEnd: "2026-11-30", stepNumber: 1, stepName: "Macro", jsonMode: true, niveau: "midden",
    ...(valuta === undefined ? {} : { valuta }),
  });
  const opgeslagen = (sb.tables.sop_analysis_output ?? []).map((r) => String(r.output));
  const body = bodies[0];
  const tekstNaarModel = (body?.messages ?? []).map((m) => m.content).join("\n");
  return { res, opgeslagen, tekstNaarModel, body };
}

const SECTOR = [
  ["avg_cpc_search", "1.0", "2.0", "3.5", "5.5"],
  ["avg_cpc_shopping", "0.2", "0.45", "0.8", "1.3"],
  ["conversion_rate", "1.0", "2.5", "4.5", "7.0"],
  ["cpa", "40.0", "20.0", "12.0", "7.0"],
  ["ctr_search", "2.0", "4.5", "7.5", "11.0"],
  ["ctr_shopping", "0.4", "0.9", "1.6", "2.8"],
  ["roas", "2.0", "3.68", "6.0", "9.0"],
].map(([metric, low, median, high, top10]) => ({ sector: "ecommerce_mid_ticket", metric, low, median, high, top10, account_type: "ecommerce_roas" }));

async function main() {
  console.log("1. runStep: wat naar het model gaat en wat terugkomt");
  {
    const zonder = await stap(undefined);
    check("(controle) zonder valuta staat het euroteken er, zoals op 8 december", zonder.tekstNaarModel.includes("€831") && zonder.res.output.includes("€608.37"));

    const eur = await stap("EUR");
    check("EUR (de demo): exact dezelfde body naar het model als zonder valuta", JSON.stringify(eur.body) === JSON.stringify(zonder.body));
    check("EUR: exact dezelfde uitvoer", eur.res.output === zonder.res.output && JSON.stringify(eur.opgeslagen) === JSON.stringify(zonder.opgeslagen));

    const usd = await stap("USD");
    check("USD: geen € in de instructies en invoer naar het model", !usd.tekstNaarModel.includes("€"), usd.tekstNaarModel.match(/.{40}€.{20}/)?.[0] ?? "");
    check("USD: het model hoort de valuta (valutablok)", usd.tekstNaarModel.includes("## Valuta") && usd.tekstNaarModel.includes("USD"));
    check("USD: de targets en het budget in dollars", usd.tekstNaarModel.includes("US$831 omzet") && usd.tekstNaarModel.includes("budget=US$425/dag"));
    check("USD: geen € in de teruggegeven uitvoer", !usd.res.output.includes("€"), usd.res.output);
    check("USD: geen € in wat is opgeslagen", usd.opgeslagen.length === 1 && !usd.opgeslagen[0].includes("€"), usd.opgeslagen.join(" | "));
    check("USD: de bedragen zelf blijven (US$608.37, US$1.573)", usd.res.output.includes("US$608.37") && usd.res.output.includes("US$1.573"));
    check("USD: de uitvoer is nog geldige JSON", (() => { try { JSON.parse(usd.res.output); return true; } catch { return false; } })());

    const onbekend = await stap(null);
    check("onbekend: geen € en geen $ naar het model", !/[€$]/.test(onbekend.tekstNaarModel));
    check("onbekend: geen € en geen $ in de uitvoer", !/[€$]/.test(onbekend.res.output), onbekend.res.output);
  }

  console.log("2. Elke maandstap: geen euroteken meer voor een dollaraccount");
  for (const [nr, instructie] of Object.entries(MONTHLY_V2_STEP_INSTRUCTIONS)) {
    const p = buildMonthlyStepPrompt("## Doelen", "ecommerce_roas", instructie, "", undefined, "", "", { normBron: "vuistregel" });
    const usd = zetPromptInValuta({ systemPrompt: p, userMessage: "" }, "USD");
    check(`stap ${nr}: geen € in de instructies`, !usd.systemPrompt.includes("€"), usd.systemPrompt.match(/.{40}€.{20}/)?.[0] ?? "");
    check(`stap ${nr}: geen eurodrempel als dollar (">US$10 spend", ">US$50")`, !/[<>]\s?US\$\d/.test(usd.systemPrompt), usd.systemPrompt.match(/.{30}[<>]\s?US\$\d.{10}/)?.[0] ?? "");
  }

  console.log("3. De sectorbenchmarks in euro: alleen voor een euroaccount");
  {
    check("zonderEuroBedragen USD: geen cpa en geen avg_cpc*", zonderEuroBedragen(SECTOR, "USD").every((r) => !/^(cpa|avg_cpc)/.test(r.metric)));
    check("zonderEuroBedragen USD: de verhoudingen blijven (ctr, conversieratio, roas)", zonderEuroBedragen(SECTOR, "USD").length === 4);
    check("zonderEuroBedragen onbekend: ook weg (onbekend is geen euro)", zonderEuroBedragen(SECTOR, null).length === 4);
    check("zonderEuroBedragen EUR: alles", zonderEuroBedragen(SECTOR, "EUR").length === SECTOR.length);

    const sb = new FakeSupabase();
    sb.seed("client_settings", [
      { client_id: "gads-9990001234", sector: "ecommerce_mid_ticket", aov_segment: null },
      { client_id: "demo-greentech", sector: "ecommerce_mid_ticket", aov_segment: null },
    ]);
    sb.seed("benchmark_sectors", SECTOR);
    sb.seed("accounts", [
      { client_id: "gads-9990001234", source: "google-ads", external_id: "9990001234", currency: "USD" },
      { client_id: "demo-greentech", source: "google-ads", external_id: "demo" },
    ]);
    const usd = await haalSectorBenchmarkRijen(sb as never, "ecommerce_roas", "gads-9990001234");
    const demo = await haalSectorBenchmarkRijen(sb as never, "ecommerce_roas", "demo-greentech");
    check("USD-klant: de CPA- en CPC-rijen komen niet uit de lezing", usd.rijen.length === 4 && !usd.rijen.some((r) => r.metric === "cpa"), usd.rijen.map((r) => r.metric).join(","));
    check("demo (EUR door constructie): alle rijen, zoals altijd", demo.rijen.length === SECTOR.length);
    // Een echte euroklant zonder migratie 126 (geen kolom currency, of nog niet door de sync gevuld):
    // gelijk aan main. De eerste versie maakte hem onbekend en haalde dan de CPA/CPC-benchmarks weg
    // in weekly, biweekly, monthly en de Google-vergelijking, voor alle 29 euro-accounts.
    const nlKlant = new FakeSupabase();
    nlKlant.seed("client_settings", [{ client_id: "gads-1234567890", sector: "ecommerce_mid_ticket", aov_segment: null }]);
    nlKlant.seed("benchmark_sectors", SECTOR);
    nlKlant.seed("accounts", [{ client_id: "gads-1234567890", source: "google-ads", external_id: "1234567890" }]);
    const nlRijen = await haalSectorBenchmarkRijen(nlKlant as never, "ecommerce_roas", "gads-1234567890");
    check("euroklant zonder valutakolom: alle rijen, gelijk aan main", nlRijen.rijen.length === SECTOR.length, nlRijen.rijen.map((r) => r.metric).join(","));
    const metaKlant = new FakeSupabase();
    metaKlant.seed("client_settings", [{ client_id: "meta-55", sector: "ecommerce_mid_ticket", aov_segment: null }]);
    metaKlant.seed("benchmark_sectors", SECTOR);
    metaKlant.seed("accounts", [{ client_id: "meta-55", source: "meta", external_id: "55" }]);
    check("klant met alleen Meta (de sync schrijft nooit een valuta): ook gelijk aan main", (await haalSectorBenchmarkRijen(metaKlant as never, "ecommerce_roas", "meta-55")).rijen.length === SECTOR.length);

    const tabelUsd = formatSectorBenchmarkTabel(usd.sector!, usd.rijen, "ecommerce_roas");
    const tabelDemo = formatSectorBenchmarkTabel(demo.sector!, demo.rijen, "ecommerce_roas");
    check("USD: geen € in de rijen van de benchmarktabel", tabelUsd.split("\n").filter((r) => r.startsWith("|")).every((r) => !r.includes("€")), tabelUsd);
    // Zoals runStep hem naar het model stuurt: ook de AOV-grens van de sectornaam ("AOV €50-€250") eruit.
    const naarModel = zetPromptInValuta({ systemPrompt: tabelUsd, userMessage: tabelUsd }, "USD");
    check("USD: geen € en geen eurogrens als dollar in de tabel naar het model",
      !`${naarModel.systemPrompt}${naarModel.userMessage}`.includes("€") && !/AOV\s?US\$/.test(`${naarModel.systemPrompt}${naarModel.userMessage}`) && naarModel.userMessage.includes("E-commerce (mid ticket)"), naarModel.userMessage.slice(0, 120));
    check("demo: de tabel is byte-gelijk aan die van alle rijen", tabelDemo === formatSectorBenchmarkTabel("ecommerce_mid_ticket", SECTOR as never, "ecommerce_roas"));

    // De labels die het model letterlijk overneemt: "CPA ... (sector mediaan: €20)".
    const maand = { month: "2026-11-01", impressions: 100000, clicks: 5000, cost: 28758.1, conversions: 80.59, conversions_value: 3860.86, ctr: 0.05, avg_cpc: 5.75, conversion_rate: 0.016, cost_per_conversion: 356.84 };
    const vorige = { ...maand, month: "2026-10-01", cost: 28222, conversions: 69.8, conversions_value: 87691.6, cost_per_conversion: 404.3 };
    const feiten = (rijen: typeof SECTOR) => formatComparisonFacts(computeComparisonFacts({
      accountData: [vorige, maand], monthlyTargets: null, kpiTargets: { roasTarget: 0, cpaTarget: 0 },
      sectorBenchmarks: rijen as never, lastCompleteMonth: 11, accountType: "ecommerce_roas",
    }));
    check("(controle) met de eurorijen staat de CPA tegen \"sector mediaan: €20\"", feiten(SECTOR).includes("sector mediaan: €20"));
    check("USD: geen sectormediaan in euro in de voorberekende vergelijkingen", !feiten(usd.rijen as never).includes("sector mediaan: €"), feiten(usd.rijen as never).match(/.{60}sector mediaan: €.{10}/)?.[0] ?? "");
  }

  console.log("3b. De cijferpoort leest een dollarbedrag als bedrag (anders toetst hij het tegen de aantallen)");
  {
    const bedragen = (t: string) => leesCijfers(t).filter((c) => c.soort === "bedrag").map((c) => c.getal.waarde);
    check("(controle) €1.573 is een bedrag", JSON.stringify(bedragen("remarketing doelgroepen verspillen €1.573 zonder conversies")) === "[1573]");
    check("US$1.573 is een bedrag", JSON.stringify(bedragen("remarketing doelgroepen verspillen US$1.573 zonder conversies")) === "[1573]", JSON.stringify(leesCijfers("verspillen US$1.573")));
    check("$ 608,37 is een bedrag", JSON.stringify(bedragen("Remarketing #2 verbrandde $ 608,37")) === "[608.37]", JSON.stringify(leesCijfers("verbrandde $ 608,37")));
    check("1.650 USD is een bedrag", JSON.stringify(bedragen("bespaar 1.650 USD per maand")) === "[1650]", JSON.stringify(leesCijfers("bespaar 1.650 USD per maand")));
    check("een kaal getal blijft geen bedrag", bedragen("80,59 conversies").length === 0);
  }

  console.log("4. De maandroute geeft de valuta door");
  {
    const route = readFileSync("app/api/analysis/monthly/route.ts", "utf8");
    const google = route.slice(route.indexOf("// Format monthly targets from forecast engine") - 400);
    check("de route leest de valuta van de klant", google.includes("const valuta = await leesKlantValuta(supabase, clientId);"));
    check("shared (elke Google-stap) draagt de valuta", /const shared = \{[^\n]*channel: "google_ads"[^\n]*\bvaluta\b/.test(route));
    check("geen vast euroteken meer in de maandtargets, de campagnemetadata en de zoektermset (r.2354/2371/2950)",
      !/€\$\{t\.revenue\}|€\$\{t\.adSpend\}|budget=€\$\{|Hoogste cost in set: €/.test(route));
    check("het rapport en de bevindingen gaan door zetBedragtekensOmDiep voor ze worden opgeslagen",
      route.indexOf("zetBedragtekensOmDiep({ ...structured }, valuta)") > 0
      && route.indexOf("zetBedragtekensOmDiep({ ...structured }, valuta)") < route.indexOf("const fullOutput = bewaakUitvoer(sanitizeOutput(structured.deliverable_markdown)"));
  }

  console.log("5. De samenvatting en stap 6 van het maandspoor: bedragen in de valuta van het account");
  {
    // ads_account_monthly van Meubelvoorbeeld.com, oktober en november 2026; de Shopping-spend van
    // november (4.782 van 28.758, 16,6%) uit de run van 8 december.
    const reeks = analyseerMaandreeks([
      { month: "2026-10-01", cost: 28217.45, conversions: 69.82, conversions_value: 87691.6 },
      { month: "2026-11-01", cost: 28758.1, conversions: 80.59, conversions_value: 3860.86 },
    ], "2026-11");
    const samenvatting = (valuta: string | null) => bouwSamenvatting({ maandreeks: reeks, aanbevelingen: [], stappenZonderData: [], valuta });
    const usd = samenvatting("USD");
    check("samenvatting USD: kosten en waarde in dollars", usd.includes("kosten US$28.758") && usd.includes("conversiewaarde US$3.861"), usd);
    check("samenvatting USD: geen €", !usd.includes("€"), usd);
    const eur = samenvatting("EUR");
    check("samenvatting EUR: met het euroteken", eur.includes("kosten €28.758"), eur);
    const onbekend = samenvatting(null);
    check("samenvatting onbekend: geen teken, wel de zin over de valuta van het account",
      !/[€$]/.test(onbekend) && onbekend.includes("kosten 28.758") && onbekend.includes("(bedragen in de valuta van het account)"), onbekend);

    const stap6 = (valuta: string | null) => stap6ZonderData({ shoppingKosten: 4781.8, totaleKosten: 28758.1, valuta });
    const s6 = stap6("USD");
    check("stap 6 USD: de Shopping-spend in dollars", s6.narrative.includes("met US$4.782 spend (16,6%") && s6.log_entries[0].includes("(US$4.782)"), s6.narrative);
    check("stap 6 onbekend: zonder teken", stap6(null).narrative.includes("met 4.782 spend") && !/[€$]/.test(JSON.stringify(stap6(null))));

    const route = readFileSync("app/api/analysis/monthly/route.ts", "utf8");
    check("de route geeft de valuta aan de samenvatting", /bouwSamenvatting\(\{[^\n]*\bvaluta\b[^\n]*\}\)/.test(route));
    const fallback = route.slice(route.indexOf("const productFallback = buildStep6NoDataFallback({"));
    check("de route geeft de valuta aan stap 6 zonder productdata", /^[^]*?\bvaluta,\s*\}\);/.test(fallback.slice(0, 400)), fallback.slice(0, 400));
  }

  console.log(`\n${passed} geslaagd, ${failed} gefaald`);
  process.exit(failed > 0 ? 1 : 0);
}

main().catch((e) => { console.error(e); process.exit(1); });
