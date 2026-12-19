// De Second Opinion na de jury van de derde ronde (17 december 2026, gemiddeld 6,2): de punten waar een oordeel stond
// ZONDER echte toets. Geen netwerk, geen database (FakeSupabase), geen model. Draaien:
//   tsx --tsconfig ./tsconfig.json lib/second-opinion/__echte_toetsen_1217c_test.ts
//
// WAAROM DEZE TEST BESTAAT
//
// De jury vond: #40 "Relatief veel campagnes — controleer of structuur logisch is" (boilerplate) of "Goed, compact" bij een
// account dat zijn hoofdcampagne opnieuw opzette; #20 "Goed" op alleen een telling van RSA's en koppen; #31 "Goed" voor
// Catch-campagnes op de hoogste prioriteit die een paar cent boden en 90% op rangschikking verloren; #34 remarketing op
// één maand ("nog te weinig kosten") terwijl drie maanden een duidelijk verlies lieten zien; #35 "lees de lijstnamen"
// terwijl de namen er stonden; #13/#14 zonder één zin over exact+phrase dubbel in dezelfde groep en "zelden vertoond";
// het merk dat over de hele feed ontbrak; dubbele producten in de feed; een "aankoop" op de winkelwagenpagina; toegestane
// Auto-Apply-wijzigingen (verwijderde uitsluitingen) die nergens stonden; dezelfde zoektermen in twee zoekcampagnes;
// telefoongesprekken buiten de kolom; een GA4-gat zonder duiding; een ROAS voor een campagne van een paar tientjes in
// #23; "Google heeft nog geen oordeel" in #48 terwijl de API het label niet meer levert; en remarketing met alleen
// feed-only PMax zonder oordeel. Alles hieronder is VERZONNEN ("Zitwerk", "Vuurkorf", "Fleswerk"); geen cijfers, namen
// of domeinen van een echte klant. De audit-checks falen op de code van vóór deze reparatie (3174bdf).

import { FakeSupabase } from "../decision/__fake_supabase";
import { runSecondOpinionAudit, autoApplyOordeel } from "./evaluator";
import { autoApplyGeschiedenisUitRijen } from "../analysis/auto-apply";
import { dubbeleMatchParen, zeldenVertoond, rsaKwaliteit, campagneLopen, herstarts, korteProeven, catchCampagnes, feedDuplicaten, verdachteAankoopacties, zoektermOverlap, zonderMerk } from "./echte-toetsen";

let passed = 0, failed = 0;
const check = (name: string, cond: boolean, detail = "") => {
  if (cond) { passed++; console.log(`  ok  ${name}`); }
  else { failed++; console.log(`  FAIL  ${name}  ${detail}`); }
};

global.fetch = (async () => { throw new Error("geen netwerk in deze test"); }) as unknown as typeof fetch;

const VANDAAG = "2026-12-17";
const NOV = "2026-11-01";
const VERS = "2026-12-17T07:10:00Z";
const MAANDEN = Array.from({ length: 24 }, (_, i) => {
  const d = new Date(Date.UTC(2024, 11 + i, 1));
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}-01`;
});

function camp(klant: string, campaign_name: string, campaign_type: string, bidding_strategy: string, extra: Record<string, unknown> = {}) {
  return {
    client_id: klant, campaign_id: campaign_name, campaign_name, campaign_type, bidding_strategy, bidding_strategy_target: 0, bidding_target_bron: "geen", budget_amount: 100,
    serving_status: "SERVING", primary_status: "ELIGIBLE", primary_status_reasons: null, geo_target_positive: "PRESENCE", geo_target_negative: "PRESENCE",
    start_date_time: "2025-01-01 00:00:00", experiment_type: "BASE", updated_at: VERS, ...extra,
  };
}

type Reeks = Record<string, (m: string) => [number, number, number] | null>;

const AANKOOP = { conversion_action_id: "1", name: "Aankoop", category: "PURCHASE", status: "ENABLED", type: "WEBPAGE", origin: "WEBSITE", ga4_event_name: null, primary_for_goal: true, include_in_conversions_metric: true };

function zaai(sb: FakeSupabase, klant: string, naam: string, reeks: Reeks, metadata: Record<string, unknown>[], typeVan: (c: string) => string) {
  sb.seed("accounts", [{ client_id: klant, name: naam, source: "google-ads", external_id: klant.replace("gads-", ""), agency_id: null, currency: "EUR" }]);
  const hist: Record<string, unknown>[] = [];
  const actie: Record<string, unknown>[] = [];
  for (const month of MAANDEN) {
    for (const [c, f] of Object.entries(reeks)) {
      const r = f(month);
      if (!r) continue;
      hist.push({ client_id: klant, month, campaign_id: c, campaign_name: c, campaign_type: typeVan(c), cost: r[0], conversions: r[1], conversions_value: r[2] });
      if (r[1] > 0) actie.push({ client_id: klant, month, campaign_id: c, campaign_name: c, conversion_action_id: "1", conversion_action_name: "Aankoop", conversions: r[1], conversions_value: r[2], all_conversions: r[1] });
    }
  }
  sb.seed("ads_campaign_monthly", hist);
  sb.seed("ads_account_monthly", MAANDEN.map((month) => {
    const rij = hist.filter((h) => h.month === month);
    return { client_id: klant, month, cost: rij.reduce((s, h) => s + Number(h.cost), 0), conversions: rij.reduce((s, h) => s + Number(h.conversions), 0), conversions_value: rij.reduce((s, h) => s + Number(h.conversions_value), 0) };
  }));
  sb.seed("ads_campaign_metadata", metadata);
  return actie;
}

// ── Zitwerk: Search (herstart), Shopping met Catch op de hoogste prioriteit, Demand Gen-remarketing, een feed ──

const Z = "gads-9990017101";
const BANK1 = "Zoek | Banken";
const BANK2 = "Zoek | Banken #2";
const STOEL = "Zoek | Stoelen";
const SHOP = "Shopping | Alles";
const CATCH = "Shopping | Catch generiek";
const RM = "Remarketing | Bezoekers";

async function zitwerk() {
  const sb = new FakeSupabase();
  const actie = zaai(sb, Z, "Zitwerk", {
    // De oude zoekcampagne stopte in juli, de nieuwe met bijna dezelfde naam begon in september (een herstart).
    [BANK1]: (m) => (m >= "2025-12-01" && m <= "2026-07-01" ? [3000, 30, 15000] : null),
    [BANK2]: (m) => (m >= "2026-09-01" ? [3000, 30, 15000] : null),
    [STOEL]: (m) => (m >= "2025-12-01" ? [1000, 10, 5000] : null),
    [SHOP]: (m) => (m >= "2025-12-01" ? [3000, 30, 15000] : null),
    [CATCH]: (m) => (m >= "2026-10-01" ? [2, 0, 0] : null),
    // Remarketing: in november weinig kosten (één maand zegt niets), over drie maanden veel kosten en twee conversies.
    [RM]: (m) => (m === "2026-09-01" || m === "2026-10-01" ? [1500, 1, 100] : m === NOV ? [150, 0, 0] : null),
  }, [
    camp(Z, BANK2, "SEARCH", "MAXIMIZE_CONVERSION_VALUE", { start_date_time: "2026-09-01 00:00:00" }),
    camp(Z, STOEL, "SEARCH", "MAXIMIZE_CONVERSION_VALUE"),
    camp(Z, SHOP, "SHOPPING", "MANUAL_CPC", { shopping_priority: 0, shopping_merchant_id: "55" }),
    camp(Z, CATCH, "SHOPPING", "MANUAL_CPC", { shopping_priority: 2, shopping_merchant_id: "55", start_date_time: "2026-10-01 00:00:00" }),
    camp(Z, RM, "DEMAND_GEN", "MAXIMIZE_CONVERSIONS"),
  ], (c) => (c.startsWith("Zoek") ? "SEARCH" : c.startsWith("Shopping") ? "SHOPPING" : "DEMAND_GEN"));
  // Conversieacties: de echte aankoop in de kolom, een "aankoop" op de winkelwagenpagina erbuiten (vijf keer zoveel), een
  // GA4-aankoop die maar 40% ziet, en telefoongesprekken uit advertenties alleen secundair.
  sb.seed("ads_conversion_actions", [
    { client_id: Z, ...AANKOOP },
    { client_id: Z, conversion_action_id: "2", name: "Purchase (Page load zitwerk.test/cart)", category: "PURCHASE", status: "ENABLED", type: "WEBPAGE_CODELESS", origin: "WEBSITE", ga4_event_name: null, primary_for_goal: false, include_in_conversions_metric: false },
    { client_id: Z, conversion_action_id: "3", name: "Zitwerk GA4 purchase", category: "PURCHASE", status: "ENABLED", type: "GOOGLE_ANALYTICS_4_PURCHASE", origin: "WEBSITE", ga4_event_name: "purchase", primary_for_goal: false, include_in_conversions_metric: false },
    { client_id: Z, conversion_action_id: "4", name: "Gesprekken uit advertenties", category: "PHONE_CALL_LEAD", status: "ENABLED", type: "AD_CALL", origin: "GOOGLE_HOSTED", ga4_event_name: null, primary_for_goal: false, include_in_conversions_metric: false },
  ]);
  const novAankoop = actie.filter((a) => a.month === NOV).reduce((s, a) => s + Number(a.conversions), 0);
  sb.seed("ads_conversion_action_monthly", [
    ...actie,
    { client_id: Z, month: NOV, campaign_id: SHOP, campaign_name: SHOP, conversion_action_id: "2", conversion_action_name: "Purchase (Page load zitwerk.test/cart)", conversions: 0, conversions_value: 0, all_conversions: novAankoop * 5 },
    { client_id: Z, month: NOV, campaign_id: SHOP, campaign_name: SHOP, conversion_action_id: "3", conversion_action_name: "Zitwerk GA4 purchase", conversions: 0, conversions_value: 0, all_conversions: novAankoop * 0.4 },
    { client_id: Z, month: NOV, campaign_id: STOEL, campaign_name: STOEL, conversion_action_id: "4", conversion_action_name: "Gesprekken uit advertenties", conversions: 0, conversions_value: 0, all_conversions: 18 },
  ]);
  // Zoekwoorden: elke term als exact én als phrase in dezelfde groep, de helft "zelden vertoond".
  sb.seed("ads_keyword_inventaris", Array.from({ length: 20 }, (_, i) => [
    { ad_group_id: "g1", keyword_id: `e${i}`, keyword_text: `bank ${i}`, match_type: "EXACT", primary_status_reasons: i % 2 === 0 ? "AD_GROUP_CRITERION_RARELY_SERVED" : null },
    { ad_group_id: "g1", keyword_id: `p${i}`, keyword_text: `Bank ${i}`, match_type: "PHRASE", primary_status_reasons: i % 2 === 0 ? "AD_GROUP_CRITERION_RARELY_SERVED" : null },
  ]).flat().map((k) => ({ client_id: Z, campaign_name: BANK2, ad_group_name: "Banken", campaign_status: "ENABLED", ad_group_status: "ENABLED", status: "ENABLED", quality_score: 7, ...k })));
  sb.seed("ads_keyword_performance_monthly", Array.from({ length: 10 }, (_, i) => ({ id: i + 1, client_id: Z, month: NOV, keyword_text: `bank ${i}`, campaign_name: BANK2, ad_group_name: "Banken", match_type: "EXACT", impressions: 100, clicks: 10, cost: 300, conversions: 3, quality_score: 7 })));
  // Zoektermen: dezelfde termen in beide zoekcampagnes.
  sb.seed("ads_search_terms_monthly", [
    ...["bank kopen", "leren bank", "hoekbank"].flatMap((t, i) => [
      { search_term: t, campaign_name: BANK2, cost: 400, conversions: 4, conversions_value: 2000 },
      { search_term: t, campaign_name: STOEL, cost: 300, conversions: 3, conversions_value: 1500 },
    ].map((r, j) => ({ id: i * 2 + j + 1, ...r }))),
    { id: 99, search_term: "bureaustoel", campaign_name: STOEL, cost: 100, conversions: 1, conversions_value: 500 },
  ].map((r) => ({ client_id: Z, month: NOV, clicks: 10, ctr: 0.1, conversion_rate: 0.1, ...r })));
  // RSA's: allemaal compleet (15 koppen, 4 beschrijvingen), maar met sterkte "slecht" en vastgepinde koppen.
  const koppen = JSON.stringify(Array.from({ length: 15 }, (_, i) => `Kop ${i}`));
  const beschr = JSON.stringify(["Een", "Twee", "Drie", "Vier"]);
  sb.seed("ads_creative_performance", [1, 2, 3].map((n) => ({ client_id: Z, month: NOV, ad_id: `a${n}`, campaign_name: BANK2, ad_group_name: "Banken", ad_type: "RESPONSIVE_SEARCH_AD", headlines: koppen, descriptions: beschr, impressions: 1000, cost: 100, final_urls: "[]" })));
  sb.seed("google_ads_ad_meta", [1, 2, 3].map((n) => ({ client_id: Z, ad_id: `a${n}`, ad_type: "RESPONSIVE_SEARCH_AD", ad_strength: n === 3 ? "GOOD" : "POOR" })));
  sb.seed("google_ads_rsa_assets", [1, 2, 3].flatMap((n) => Array.from({ length: 15 }, (_, i) => ({ client_id: Z, month: NOV, ad_id: `a${n}`, asset_id: `${n}-${i}`, field_type: "HEADLINE", pinned_field: n === 1 && i < 10 ? "HEADLINE_1" : null }))));
  // Catch: een paar euro aan klikken van een paar cent, 90% verloren op rangschikking.
  sb.seed("ads_campaign_impression_share", [
    { client_id: Z, month: NOV, campaign_name: SHOP, search_budget_lost_is: 0, search_rank_lost_is: 0.2, daily_budget: 100 },
    { client_id: Z, month: NOV, campaign_name: CATCH, search_budget_lost_is: 0, search_rank_lost_is: 0.9, daily_budget: 10 },
  ]);
  sb.seed("ads_network_performance_monthly", [
    { client_id: Z, month: NOV, campaign_name: CATCH, network_type: "SEARCH", impressions: 900, clicks: 60, cost: 2, conversions: 0 },
    { client_id: Z, month: NOV, campaign_name: SHOP, network_type: "SEARCH", impressions: 90000, clicks: 3000, cost: 3000, conversions: 30 },
  ]);
  // Doelgroepen van de remarketing: bijna alles op "All visitors".
  sb.seed("ads_audience_performance_monthly", [
    { id: 1, month: "2026-09-01", audience_name: "All visitors (AdWords)", cost: 600, conversions: 0 },
    { id: 2, month: "2026-10-01", audience_name: "All visitors (AdWords)", cost: 500, conversions: 0 },
    { id: 3, month: NOV, audience_name: "Productbekijkers 30 dagen", cost: 20, conversions: 0 },
  ].map((r) => ({ client_id: Z, campaign_name: RM, audience_type: "REMARKETING", ...r })));
  // De feed: 30 producten, 12 zonder merk, en vier producten twee keer (oude feed naast de Shopping-app).
  sb.seed("ads_shopping_products", [
    ...Array.from({ length: 26 }, (_, i) => ({ item_id: `zw-${i}`, title: `Bank model ${i}`, brand: i < 12 ? null : "Zitwerk", price: 500 + i })),
    ...Array.from({ length: 4 }, (_, i) => ({ item_id: `shopify_nl_${1000 + i}_${2000 + i}`, title: `Bank model ${i}`, brand: "Zitwerk", price: 500 + i })),
  ].map((p) => ({ client_id: Z, feed_label: "NL", merchant_center_id: "55", status: "ELIGIBLE", issues: null, issue_severity: null, availability: "IN_STOCK", custom_label_0: "x", custom_label_1: null, custom_label_2: null, custom_label_3: null, custom_label_4: null, ...p })));
  sb.seed("ads_product_performance_monthly", [{ id: 1, client_id: Z, month: NOV, campaign_name: SHOP, campaign_type: "SHOPPING", product_id: "zw-1", product_title: "Bank model 1", cost: 3000, conversions: 30, roas: 5 }]);
  const result = await runSecondOpinionAudit(sb as never, Z, "full", undefined, { vandaag: VANDAAG, koppeling: null });
  return { rij: (id: number) => result.rows.find((r) => r.templateId === id)!, alle: result.rows };
}

// ── Vuurkorf: alleen feed-only PMax, een gestopte merk-PMax, een kleine PMax met merkzoektermen ──

const V = "gads-9990017102";
const VA = "PMax | Vuurkorven";
const VB = "PMax | Gloed";
const VKLEIN = "PMax | Klein";

async function vuurkorf() {
  const sb = new FakeSupabase();
  const actie = zaai(sb, V, "Vuurkorf", {
    [VA]: (m) => (m >= "2025-12-01" ? [2000, 20, 12000] : null),
    // Het merk Gloed zat in een eigen PMax die in november stopte.
    [VB]: (m) => (m >= "2026-06-01" && m <= NOV ? [500, 5, 4000] : null),
    [VKLEIN]: (m) => (m === NOV ? [10, 1, 400] : null),
  }, [
    camp(V, VA, "PERFORMANCE_MAX", "MAXIMIZE_CONVERSION_VALUE", { shopping_merchant_id: "66" }),
  ], () => "PERFORMANCE_MAX");
  sb.seed("ads_conversion_actions", [{ client_id: V, ...AANKOOP }]);
  sb.seed("ads_conversion_action_monthly", actie);
  // Feed-only: de assetinventaris kent alleen een groep van een gestopte campagne.
  sb.seed("ads_pmax_asset_performance", [{ client_id: V, campaign_id: VB, campaign_name: VB, asset_group_id: "ag9", asset_group_status: "ENABLED", asset_group_name: "Oud", asset_id: "x1", asset_type: "HEADLINE", performance_label: "UNSPECIFIED", month: "2026-12-01" }]);
  sb.seed("ads_pmax_search_terms_monthly", [
    [VA, "vuurkorf kopen", 900, 5000], [VA, "vuurkorf", 100, 900], [VKLEIN, "vuurkorf winkel", 8, 400],
  ].map(([campaign_name, search_term, cost, conversions_value]) => ({ client_id: V, month: NOV, campaign_id: campaign_name, campaign_name, search_term, impressions: 100, clicks: 10, cost, conversions: 1, conversions_value })));
  sb.seed("ads_shopping_products", [
    ...Array.from({ length: 10 }, (_, i) => ({ brand: "Vuurkorf", issues: null })),
    ...Array.from({ length: 6 }, () => ({ brand: "Gloed Design", issues: "not_eligible_in_any_campaign" })),
  ].map((p, i) => ({ client_id: V, item_id: `v${i}`, feed_label: "NL", merchant_center_id: "66", title: `Korf ${i}`, price: 200 + i, availability: "IN_STOCK", status: p.issues ? "NOT_ELIGIBLE" : "ELIGIBLE", issue_severity: p.issues ? "ERROR" : null,
    custom_label_0: "a", custom_label_1: null, custom_label_2: null, custom_label_3: null, custom_label_4: null, ...p })));
  sb.seed("ads_product_performance_monthly", [{ id: 1, client_id: V, month: NOV, campaign_name: VA, campaign_type: "PERFORMANCE_MAX", product_id: "v1", product_title: "Korf 1", cost: 2000, conversions: 20, roas: 6 }]);
  const result = await runSecondOpinionAudit(sb as never, V, "full", undefined, { vandaag: VANDAAG, koppeling: null });
  return (id: number) => result.rows.find((r) => r.templateId === id)!;
}

// ── Fleswerk: PMax met assets, maar zonder label (de API levert het niet meer) ──

const F = "gads-9990017103";
const FP = "PMax | Flessen";

async function fleswerk() {
  const sb = new FakeSupabase();
  const actie = zaai(sb, F, "Fleswerk", { [FP]: (m) => (m >= "2025-12-01" ? [1000, 10, 5000] : null) }, [camp(F, FP, "PERFORMANCE_MAX", "MAXIMIZE_CONVERSION_VALUE", { shopping_merchant_id: "77" })], () => "PERFORMANCE_MAX");
  sb.seed("ads_conversion_actions", [{ client_id: F, ...AANKOOP }]);
  sb.seed("ads_conversion_action_monthly", actie);
  sb.seed("ads_pmax_asset_performance", ["HEADLINE", "HEADLINE", "HEADLINE", "LONG_HEADLINE", "DESCRIPTION", "DESCRIPTION", "MARKETING_IMAGE", "SQUARE_MARKETING_IMAGE"].map((asset_type, i) => ({
    client_id: F, campaign_id: FP, campaign_name: FP, asset_group_id: "ag1", asset_group_status: "ENABLED", asset_group_name: "Groep", asset_id: `f${i}`, asset_type, performance_label: "UNSPECIFIED", month: "2026-12-01",
  })));
  const result = await runSecondOpinionAudit(sb as never, F, "full", undefined, { vandaag: VANDAAG, koppeling: null });
  return (id: number) => result.rows.find((r) => r.templateId === id)!;
}

async function main() {
  console.log("Pure toetsen (echte-toetsen.ts)");
  {
    const d = dubbeleMatchParen([
      { ad_group_id: "g1", match_type: "EXACT", keyword_text: "Bank" }, { ad_group_id: "g1", match_type: "PHRASE", keyword_text: "bank" },
      // Een andere groep is geen paar, en broad telt niet.
      { ad_group_id: "g2", match_type: "PHRASE", keyword_text: "stoel" }, { ad_group_id: "g3", match_type: "EXACT", keyword_text: "stoel" },
      { ad_group_id: "g4", match_type: "BROAD", keyword_text: "tafel" }, { ad_group_id: "g4", match_type: "EXACT", keyword_text: "tafel" },
    ]);
    check("P1 exact+phrase in dezelfde groep is één paar; andere groep of broad niet", d.paren === 1 && d.groepen === 1 && d.zoekwoorden === 2, JSON.stringify(d));
    check("P2 zelden vertoond uit de redenen", zeldenVertoond([{ primary_status_reasons: "CAMPAIGN_ENDED,AD_GROUP_CRITERION_RARELY_SERVED" }, { primary_status_reasons: null }]) === 1);
    const q = rsaKwaliteit([{ ad_id: "1", impressions: 900 }, { ad_id: "2", impressions: 100 }, { ad_id: "3", impressions: 0 }], [{ ad_id: "1", ad_strength: "POOR" }, { ad_id: "2", ad_strength: "PENDING" }], []);
    check("P3 sterkte gewogen op vertoningen, PENDING telt als onbekend, nul vertoningen telt niet", q.rsas === 2 && q.perSterkte.POOR === 900 && Math.abs(q.dekking - 0.9) < 1e-9 && !q.assetsGelezen, JSON.stringify(q));
    const lopen = campagneLopen([
      { campaign_name: "Remarketing", campaign_type: "DISPLAY", month: "2026-01-01", cost: 10 }, { campaign_name: "Remarketing", campaign_type: "DISPLAY", month: "2026-07-01", cost: 10 },
      { campaign_name: "Remarketing #2", campaign_type: "DISPLAY", month: "2026-08-01", cost: 10 },
      { campaign_name: "Zoek | Tafels", campaign_type: "SEARCH", month: "2026-01-01", cost: 10 }, { campaign_name: "Zoek | Tafels", campaign_type: "SEARCH", month: "2026-03-01", cost: 10 }, { campaign_name: "Zoek | Tafels", campaign_type: "SEARCH", month: "2026-05-01", cost: 10 },
      { campaign_name: "Zoek | Stoelen", campaign_type: "SEARCH", month: "2026-04-01", cost: 10 },
    ]);
    const her = herstarts(lopen, "2025-12-01", "2026-11-01");
    check("P4 'Remarketing' naar 'Remarketing #2' is een herstart; een andere naam niet", her.length === 1 && her[0].oud.naam === "Remarketing" && her[0].nieuw.naam === "Remarketing #2", JSON.stringify(her.map((h) => [h.oud.naam, h.nieuw.naam])));
    check("P5 een korte proef binnen de periode, de herstart niet", korteProeven(lopen, "2025-12-01", "2026-11-01", new Set(["Remarketing", "Remarketing #2"])).map((l) => l.naam).join() === "Zoek | Stoelen");
    const vang = catchCampagnes([{ campaignName: "A", priority: 0 }, { campaignName: "C", priority: 2 }], new Map([["A", 3000], ["C", 2]]), new Map([["C", 60]]), new Map([["C", 0.9]]));
    check("P6 Catch: hoogste prioriteit, minder dan 2% van de kosten, 90% op rangschikking", vang.length === 1 && vang[0].naam === "C" && Math.abs((vang[0].cpc ?? 0) - 2 / 60) < 1e-9);
    check("P7 geen Catch zonder lagere prioriteit", catchCampagnes([{ campaignName: "C", priority: 2 }, { campaignName: "D", priority: 2 }], new Map([["C", 1], ["D", 3000]]), new Map(), new Map([["C", 0.9]])).length === 0);
    const dup = feedDuplicaten([
      { item_id: "ab1", title: "Fles 1L", price: 30 }, { item_id: "shopify_au_1_2", title: "Fles 1L", price: 30 },
      // Varianten met dezelfde titel en ids van dezelfde soort zijn één product in meerdere uitvoeringen, geen duplicaat.
      { item_id: "ph-1-a", title: "Tafel", price: 900 }, { item_id: "ph-1-b", title: "Tafel", price: 900 },
    ]);
    check("P8 duplicaat alleen tussen een app-id en een eigen id; varianten niet", dup.groepen === 1 && dup.voorbeelden[0] === "Fles 1L", JSON.stringify(dup));
    check("P9 zonder merk", zonderMerk([{ brand: "" }, { brand: null }, { brand: "X" }]) === 2);
    const v = verdachteAankoopacties([
      { id: "1", name: "Aankoop", category: "PURCHASE", status: "ENABLED", includeInConversionsMetric: true },
      { id: "2", name: "Purchase (Page load shop.test/cart)", category: "PURCHASE", status: "ENABLED", includeInConversionsMetric: false },
      { id: "3", name: "Purchase (Page load shop.test/checkouts)", category: "PURCHASE", status: "ENABLED", includeInConversionsMetric: false },
    ], new Map([["1", 100], ["2", 600], ["3", 150]]), { id: "1", telling: 100 });
    check("P10 een aankoop op /cart is verdacht; /checkouts onder 2x niet", v.length === 1 && v[0].reden === "winkelwagen", JSON.stringify(v));
    const ov = zoektermOverlap([{ search_term: "A", campaign_name: "X", cost: 10 }, { search_term: "a", campaign_name: "Y", cost: 5 }, { search_term: "b", campaign_name: "X", cost: 3 }], new Set(["X", "Y"]));
    check("P11 zoektermoverlap per campagne", ov.termen === 1 && ov.perCampagne[0].campagne === "X" && ov.perCampagne[0].kosten === 10);
  }

  console.log("Zitwerk");
  const z = await zitwerk();
  const r13 = z.rij(13), r14 = z.rij(14), r18 = z.rij(18), r20 = z.rij(20), r31 = z.rij(31), r34 = z.rij(34), r35 = z.rij(35), r40 = z.rij(40), r29 = z.rij(29), r44 = z.rij(44), r10 = z.rij(10);
  check("Z1 #13 noemt exact+phrase dubbel en is Onvoldoende boven 30%", r13.score === "Onvoldoende" && /exact én als phrase/.test(r13.comments), `${r13.score}: ${r13.comments}`);
  check("Z2 #14 noemt 'zelden vertoond'", /zelden vertoond/.test(r14.comments), r14.comments);
  // Review 17 december 2026, punt 9: "zelden vertoond" is weinig zoekvolume, en de dubbele zoekwoorden van #13 tellen hier
  // niet nog eens (hier staan alle zelden vertoonde in een exact/phrase-paar).
  // Jury 18 december 2026: #14 opent met het TOTAAL (hier 20 van 40, 50%), de paren in een bijzin naar #13; het oordeel telt
  // de paren nog steeds niet mee (hier geen losse zelden vertoonde, dus niet Onvoldoende op die grond). Tot 18 december eiste
  // deze regel dat het totaal er NIET stond; dat las als "1%" bij 63%.
  check("Z2b #14 legt 'zelden vertoond' niet uit als 'gaat naar een ander zoekwoord' en verwijst de paren naar #13", !/naar een ander zoekwoord/.test(r14.comments) && /vallen onder #13/.test(r14.comments) && /20 van de 40 actieve zoekwoorden \(50%\) staan bij Google op "zelden vertoond"/.test(r14.comments) && /los staat er geen/.test(r14.comments), r14.comments);
  check("Z3 #20 is nooit Goed op een telling; slechte sterkte is Onvoldoende; extensies niet gemeten", r20.score === "Onvoldoende" && /sterkte/.test(r20.comments) && /extensies/.test(r20.comments) && /vastgepind/.test(r20.comments), `${r20.score}: ${r20.comments}`);
  check("Z4 #31 Catch op de hoogste prioriteit is geen Goed, met de vraag erbij", r31.score === "Voldoende" && /Vraag na/.test(r31.comments) && /CPC/.test(r31.comments), `${r31.score}: ${r31.comments}`);
  // Review 17 december 2026, punt 7: catchCampagnes toetst per campagne, dus "elk", niet "samen".
  check("Z4b #31 zegt 'elk minder dan 2%', niet 'samen'", /elk minder dan 2% van de Shopping-kosten/.test(r31.comments) && !/samen minder dan/.test(r31.comments), r31.comments);
  check("Z5 #34 over drie maanden: Onvoldoende, met het bedrag over drie maanden", r34.score === "Onvoldoende" && /sep 2026 t\/m nov 2026/.test(r34.comments), `${r34.score}: ${r34.comments}`);
  // Onder 80% dekking (hier 36%) geen oordeel (review 17 december 2026, punt 2), maar de namen staan wel in de tekst.
  check("Z6 #35 leest de lijstnamen in plaats van 'lees de lijstnamen', zonder oordeel onder 80% dekking", r35.score === "Niet beoordeeld" && /algemene lijst/.test(r35.comments) && !/lees de lijstnamen/.test(r35.comments), `${r35.score}: ${r35.comments}`);
  check("Z7 #40 ziet de herstart en is niet Goed", r40.score !== "Goed" && /Opnieuw opgezet/.test(r40.comments) && r40.comments.includes(BANK1), `${r40.score}: ${r40.comments}`);
  check("Z8 nergens nog 'controleer of structuur logisch is'", !z.alle.some((r) => /controleer of structuur logisch/i.test(r.comments)));
  // Review 17 december 2026, punt 10: "delen vertoningen en historie" was niet getoetst.
  check("Z9b #29 beweert niet dat de dubbele producten vertoningen en historie delen", !/delen vertoningen/.test(r29.comments) && /twee producten/.test(r29.comments), r29.comments);
  check("Z9 #29 noemt het merk over de hele feed en de dubbele producten", /geen merk \(brand\)/.test(r29.comments) && /twee keer in de feed/.test(r29.comments) && r29.score !== "Goed", `${r29.score}: ${r29.comments}`);
  check("Z10 #44 meldt de 'aankoop' op de winkelwagenpagina en duidt het GA4-gat", /Verkeerd ingedeeld als aankoop/.test(r44.comments) && /winkelwagen/.test(r44.comments) && /GA4 ziet maar 40%/.test(r44.comments) && r44.score !== "Goed", `${r44.score}: ${r44.comments}`);
  check("Z11 #18 noemt dezelfde zoektermen in twee zoekcampagnes", /Dezelfde zoektermen in meer dan één/.test(r18.comments) && r18.comments.includes(STOEL), r18.comments);
  check("Z12 #10 noemt de telefoongesprekken buiten de kolom", /Telefoongesprekken uit advertenties: 18/.test(r10.comments), r10.comments);

  console.log("Vuurkorf");
  const v = await vuurkorf();
  const v34 = v(34), v29 = v(29), v23 = v(23);
  check("V1 #34 met alleen feed-only PMax: een oordeel met kans, niet 'Niet beoordeeld'", v34.score === "Voldoende" && /feed-only/.test(v34.comments) && /Kans:/.test(v34.comments), `${v34.score}: ${v34.comments}`);
  check("V2 #29 legt het verband tussen een heel merk in geen campagne en de gestopte PMax", /gloed design stond in PMax \| Gloed/.test(v29.comments), v29.comments);
  check("V3 #23 geeft geen ROAS voor een campagne van een paar euro", !/PMax \| Klein:/.test(v23.comments) && /kleine campagne/.test(v23.comments), v23.comments);

  console.log("Fleswerk");
  const f = await fleswerk();
  const f48 = f(48);
  check("F1 #48 schrijft het ontbrekende label niet aan Google toe", !/Google heeft nog geen enkel oordeel/.test(f48.comments) && /levert de Google Ads API niet meer/.test(f48.comments), f48.comments);

  console.log("#41: toegestane Auto-Apply-wijzigingen");
  {
    const nu = new Date("2026-12-17T08:00:00Z");
    const rijen = ["coupon", "promo", "korting"].map((t, i) => ({
      client_type: "GOOGLE_ADS_RECOMMENDATIONS_SUBSCRIPTION", change_datetime: "2026-12-07 10:00:00", resource_type: "CAMPAIGN_CRITERION", change_type: "REMOVE", campaign_name: "Zoek | Merk",
      old_value: JSON.stringify({ campaignCriterion: { negative: true, keyword: { text: t, matchType: "PHRASE" } } }), new_value: "", changed_fields: "", id: i,
    }));
    const g = autoApplyGeschiedenisUitRijen(rijen, nu, { dagen: 30 });
    const o = autoApplyOordeel({ abonnementen: { actief: [], opgehaaldOp: "2026-12-16T08:00:00Z" } as never, geschiedenis: g, abonnementenTabel: true });
    check("A1 #41 noemt de toegestane verwijderde uitsluitingen met campagne en dag", /Toegestane wijzigingen die Auto-Apply deed: 3x uitsluitingszoekwoord \(PHRASE\) verwijderd in Zoek \| Merk op 7 december/.test(o.comments), o.comments);
  }

  console.log(`\n${passed} geslaagd, ${failed} gefaald`);
  if (failed > 0) process.exit(1);
}

main().catch((e) => { console.error(e); process.exit(1); });
