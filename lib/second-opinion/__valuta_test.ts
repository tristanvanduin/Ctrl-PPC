// De Second Opinion schrijft bedragen in de valuta van het account. Geen netwerk, geen database
// (FakeSupabase). Draaien: tsx --tsconfig ./tsconfig.json lib/second-opinion/__valuta_test.ts
//
// WAAROM DEZE TEST BESTAAT
//
// De audit van 8 december 2026 op Meubelvoorbeeld.com (USD) schreef "Display netwerk: €169 spend,
// 0 conversies" en "446 zoektermen geanalyseerd (€3751 totale spend). 439 termen zonder conversies
// (€3238 waste)". De jury: "Het € is hard gecodeerd in evaluator.ts:561, 566, 604-607, 912-913,
// 950-951, 962", en "Een Amerikaanse prospect ziet € in elk bedrag". Hier draait de echte audit op
// dezelfde soort data: een USD-klant krijgt nergens een €, en de demo (EUR) precies wat hij had.
// Na de merge met het auditspoor schrijven #17 en #18 andere zinnen ("kosten" in plaats van
// "spend", "zonder geregistreerde conversie" in plaats van "waste"), maar via dezelfde bedrag(ctx, v).
// Sinds 11 december 2026 met duizendtalscheiding: "US$3.751", niet "US$3751" (jury: "US$323318").

import { FakeSupabase } from "../decision/__fake_supabase";
import { runSecondOpinionAudit } from "./evaluator";

let passed = 0, failed = 0;
const check = (name: string, cond: boolean, detail = "") => {
  if (cond) { passed++; console.log(`  ok  ${name}`); }
  else { failed++; console.log(`  FAIL  ${name}  ${detail}`); }
};

// Geen enkele Google-aanroep: deze klanten hebben geen bureaukoppeling.
let fetches = 0;
global.fetch = (async () => { fetches++; throw new Error("geen netwerk in deze test"); }) as unknown as typeof fetch;

const MAAND = "2026-11-01";

/** De data van een klant, met de bedragen uit de audit van 8 december. */
function zaai(sb: FakeSupabase, clientId: string, valuta: string | undefined) {
  sb.seed("accounts", [{ client_id: clientId, name: clientId, source: "google-ads", external_id: "9990001234", agency_id: null, ...(valuta ? { currency: valuta } : {}) }]);
  sb.seed("ads_account_monthly", [{ client_id: clientId, month: MAAND, cost: 28758.1, conversions: 80.59 }]);
  sb.seed("ads_campaign_metadata", [
    { client_id: clientId, campaign_id: "1", campaign_name: "Remarketing #2", campaign_type: "DEMAND_GEN", bidding_strategy: "MAXIMIZE_CONVERSIONS", bidding_strategy_target: 0, budget_amount: 50, serving_status: "SERVING" },
    { client_id: clientId, campaign_id: "2", campaign_name: "Performance Max - Bravo Shops (01/2026)", campaign_type: "PERFORMANCE_MAX", bidding_strategy: "MAXIMIZE_CONVERSION_VALUE", bidding_strategy_target: 0, budget_amount: 40, serving_status: "SERVING" },
    { client_id: clientId, campaign_id: "3", campaign_name: "Shopping | Alfa - USA", campaign_type: "SHOPPING", bidding_strategy: "TARGET_SPEND", bidding_strategy_target: 0, budget_amount: 100, serving_status: "SERVING" },
    // Sinds het auditspoor (claude/kwaliteit-audit) kijken #17 en #18 alleen naar Search-campagnes.
    { client_id: clientId, campaign_id: "4", campaign_name: "Alfa TOF", campaign_type: "SEARCH", bidding_strategy: "MAXIMIZE_CONVERSIONS", bidding_strategy_target: 0, budget_amount: 120, serving_status: "SERVING" },
    { client_id: clientId, campaign_id: "5", campaign_name: "Delta TOF", campaign_type: "SEARCH", bidding_strategy: "MAXIMIZE_CONVERSIONS", bidding_strategy_target: 0, budget_amount: 60, serving_status: "SERVING" },
  ]);
  sb.seed("ads_network_performance_monthly", [
    { client_id: clientId, month: MAAND, network_type: "CONTENT", campaign_name: "Alfa TOF", impressions: 40000, clicks: 300, cost: 169.2, conversions: 0 },
  ]);
  sb.seed("ads_search_terms_monthly", [
    { client_id: clientId, month: MAAND, search_term: "alfa leather sectional", campaign_name: "Alfa TOF", clicks: 120, cost: 3238, conversions: 0, conversions_value: 0, ctr: 0.05, conversion_rate: 0 },
    { client_id: clientId, month: MAAND, search_term: "alfa editions sofa", campaign_name: "Alfa TOF", clicks: 40, cost: 170, conversions: 2, conversions_value: 2700, ctr: 0.05, conversion_rate: 0.05 },
    { client_id: clientId, month: MAAND, search_term: "leather recliner", campaign_name: "Delta TOF", clicks: 30, cost: 343, conversions: 1, conversions_value: 0, ctr: 0.05, conversion_rate: 0.03 },
  ]);
  sb.seed("ads_asset_group_performance_monthly", [
    { client_id: clientId, month: MAAND, campaign_name: "Performance Max - Bravo Shops (01/2026)", asset_group_name: "Bravo", impressions: 9000, cost: 1041, conversions: 0 },
  ]);
  sb.seed("ads_pmax_placements", [{ client_id: clientId, placement: "youtube.com/kids", cost: 250, conversions: 0 }]);
  sb.seed("ads_product_performance_monthly", [
    { client_id: clientId, month: MAAND, campaign_name: "Shopping | Alfa - USA", campaign_type: "SHOPPING", product_title: "Alfa Re-vive", cost: 612, conversions: 0, roas: 0 },
  ]);
}

async function audit(clientId: string, valuta: string | undefined) {
  const sb = new FakeSupabase();
  zaai(sb, clientId, valuta);
  const run = await runSecondOpinionAudit(sb as never, clientId, "full");
  return run.rows.map((r) => ({ id: r.templateId, tekst: r.comments ?? "" }));
}

async function main() {
  console.log("1. Een USD-account (Meubelvoorbeeld.com)");
  const usd = await audit("gads-9990001234", "USD");
  const metBedrag = usd.filter((r) => /US\$\d/.test(r.tekst));
  check("geen enkel controlepunt met een €", usd.every((r) => !r.tekst.includes("€")), usd.filter((r) => r.tekst.includes("€")).map((r) => `#${r.id}: ${r.tekst}`).join(" | "));
  check("#17 Display netwerk in dollars", usd.some((r) => r.id === 17 && r.tekst.includes("Display netwerk: US$169 kosten")), usd.find((r) => r.id === 17)?.tekst ?? "");
  check("#18 de zoektermtotalen in dollars", usd.some((r) => r.id === 18 && r.tekst.includes("US$3.751 kosten") && r.tekst.includes("US$3.238")), usd.find((r) => r.id === 18)?.tekst ?? "");
  check("en de PMax- en productbedragen ook (minstens vier controlepunten met US$)", metBedrag.length >= 4, metBedrag.map((r) => r.id).join(","));
  check("geen enkele Google-aanroep", fetches === 0, String(fetches));
  check("bedragen met duizendtalscheiding, nergens vier cijfers aaneen na het teken", usd.every((r) => !/US\$\d{4}/.test(r.tekst)), usd.filter((r) => /US\$\d{4}/.test(r.tekst)).map((r) => `#${r.id}: ${r.tekst}`).join(" | "));

  console.log("2. Valuta onbekend (migratie 126 nog niet gedraaid): het gedrag van main, in euro");
  // De eerste versie liet dan elk teken weg, ook voor de 29 Nederlandse euroklanten. Onbekend is nu
  // de terugval (VALUTA_TERUGVAL, EUR): gelijk aan main tot de sync de valuta heeft gezet.
  const onbekend = await audit("gads-9990001234", undefined);
  check("geen $", onbekend.every((r) => !/\$/.test(r.tekst)), onbekend.filter((r) => /\$/.test(r.tekst)).map((r) => `#${r.id}: ${r.tekst}`).join(" | "));
  check("#17 in euro, zoals op main", onbekend.some((r) => r.id === 17 && r.tekst.includes("Display netwerk: €169 kosten")), onbekend.find((r) => r.id === 17)?.tekst ?? "");

  console.log("3. De demo (EUR door constructie): zoals de audit altijd schreef");
  const demo = await audit("demo-greentech", undefined);
  check("#17 met het euroteken, zonder spatie, zoals voorheen", demo.some((r) => r.id === 17 && r.tekst.includes("Display netwerk: €169 kosten")), demo.find((r) => r.id === 17)?.tekst ?? "");
  check("#18 zoals voorheen", demo.some((r) => r.id === 18 && r.tekst.includes("€3.751 kosten") && r.tekst.includes("(€3.238)")), demo.find((r) => r.id === 18)?.tekst ?? "");
  check("dezelfde tekst als het USD-account met € in plaats van US$",
    JSON.stringify(demo.map((r) => r.tekst)) === JSON.stringify(usd.map((r) => r.tekst.replace(/US\$/g, "€"))));

  console.log(`\n${passed} geslaagd, ${failed} gefaald`);
  process.exit(failed > 0 ? 1 : 0);
}

main().catch((e) => { console.error(e); process.exit(1); });
