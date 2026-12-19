// De Second Opinion na de jury van 19 december 2026 (ronde 6, gemiddeld 6,2), verbeterplan punt 8 en 9: data die al in de
// database stond maar niet gelezen werd. Geen netwerk, geen database (FakeSupabase), geen model. Draaien:
//   tsx --tsconfig ./tsconfig.json lib/second-opinion/__so_data_ernaast_1219_test.ts
//
// WAT DE JURY VOND, EN WAT ER NA DE INVENTARIS VAN DE DRIE ACCOUNTS VAN OVERBLEEF
//
//   - #24, #34, #35: de doelgroeplijsten werden niet gebruikt ("Niet van toepassing", "Niet beoordeeld"), en #34 raadde
//     remarketing aan op "winkelwagenverlaters" terwijl alle winkelwagenlijsten op 0 stonden. Inventaris: bij één account
//     staan ALLE winkelwagenlijsten op 0 (dan een meetbevinding), bij de andere twee heeft een winkelwagenlijst wel leden (een
//     eigen lijst naast een lege Retail-lijst): daar mag de meetbevinding NIET staan. Dat is het tegenvoorbeeld.
//   - #15: AI Max stond in de zoektermen (match_source) en werd niet gelezen. Inventaris: in één campagne zonder conversie
//     boven de bewijsdrempel, in een andere gemengd met conversies: die mag NIET als verlies heten.
//   - #14: advertenties die op de zoekresultaatpagina van de site landen. Inventaris: op de CPA duurder dan de
//     categoriepagina's, maar op de WAARDE beter; alleen tegen de productpagina's op beide slechter. Het advies rust daarom op
//     de productpagina's, en de zin noemt de CPA en de ROAS naast elkaar.
//   - #48: "Niet beoordeeld" terwijl er kosten en conversies per asset stonden.
//   - #29: "ernst per issue onbekend" bij een uitverkocht product met kosten; een merk zonder brand in de feed.
//
// Alles is VERZONNEN: namen ("Gloedhaard", "Vuurmerk", "Kustbeker"), bedragen en lijsten. De VORM volgt de jurybevindingen.

import { FakeSupabase } from "../decision/__fake_supabase";
import * as D from "./data-ernaast";
import { feedProblemenPerType } from "./kansen";
import * as AA from "../analysis/auto-apply";
import { runSecondOpinionAudit } from "./evaluator";

let passed = 0, failed = 0;
const check = (name: string, cond: boolean, detail = "") => {
  if (cond) { passed++; console.log(`  ok  ${name}`); }
  else { failed++; console.log(`  FAIL  ${name}  ${detail.slice(0, 1800)}`); }
};
const fn = <T>(mod: unknown, naam: string): T | null => (typeof (mod as Record<string, unknown>)[naam] === "function" ? (mod as Record<string, T>)[naam] : null);

global.fetch = (async () => { throw new Error("geen netwerk in deze test"); }) as unknown as typeof fetch;

const VANDAAG = "2026-12-18";
const NOV = "2026-11-01";
const MAANDEN = Array.from({ length: 24 }, (_, i) => {
  const d = new Date(Date.UTC(2024, 11 + i, 1));
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}-01`;
});

const lijst = (name: string, type: string, display: number, search = 0, membership_status = "OPEN") => ({ user_list_id: name, name, type, size_for_display: display, size_for_search: search, membership_status, account_user_list_status: "ENABLED", eligible_for_search: true, eligible_for_display: true });

// Drie lijstsets, naar de vorm van de drie accounts.
/** Alle winkelwagenlijsten leeg, een klantenlijst op 0, wel productbekijkers. */
const LIJSTEN_LEEG = [
  lijst("Product Viewers (new)", "RULE_BASED", 5400, 12000), lijst("Gloedhaard bekeken (30 dagen)", "RULE_BASED", 1100, 3000), lijst("All visitors", "RULE_BASED", 3900, 9600),
  lijst("All Converters", "RULE_BASED", 470, 1000), lijst("Purchasers - GA4", "REMARKETING", 210, 960),
  lijst("Shopping cart abandoners", "RULE_BASED", 0), lijst("Abandoned Cart - GA4", "REMARKETING", 0), lijst("Checkout Not Complete", "REMARKETING", 0), lijst("Cart Viewers", "RULE_BASED", 0),
  lijst("Cart Abandoners", "RULE_BASED", 0, 0, "CLOSED"), lijst("Klantenlijst", "CRM_BASED", 0), lijst("Similar to All visitors", "SIMILAR", 0), lijst("Similar to Cart Viewers", "SIMILAR", 0),
];
/** TEGENVOORBEELD: een lege Retail-winkelwagenlijst naast een eigen winkelwagenlijst met leden. */
const LIJSTEN_EIGEN_WAGEN = [
  lijst("Product viewers (Retail) (AdWords)", "RULE_BASED", 35000, 880), lijst("Bank bekeken 30d niet gekocht", "REMARKETING", 1200, 3100),
  lijst("Winkelwagen of afrekenen niet gekocht 30d", "REMARKETING", 72, 170), lijst("Shopping cart abandoners (Retail) (AdWords)", "RULE_BASED", 0),
  lijst("Klantenlijst 1", "CRM_BASED", 1000, 1300), lijst("Past buyers (Retail) (AdWords)", "RULE_BASED", 0), lijst("Purchasers - GA4", "REMARKETING", 8, 58),
];
/** TEGENVOORBEELD: een winkelwagenlijst met duizenden leden, een lege GA4-kopers-lijst naast een Retail-kopers-lijst, en een lege klantenlijst. */
const LIJSTEN_MANDJE = [
  lijst("All Users of Kustbeker", "REMARKETING", 10000, 25000), lijst("Product viewers (Retail) (AdWords)", "RULE_BASED", 15000, 440),
  lijst("Shopping basket abandoners (Retail) (AdWords)", "RULE_BASED", 2500, 72), lijst("Past buyers (Retail) (AdWords)", "RULE_BASED", 1500, 48),
  lijst("Purchasers of Kustbeker", "REMARKETING", 0), lijst("Kustbeker Customers - edm", "CRM_BASED", 0), lijst("Similar to All Converters", "SIMILAR", 0),
];

// ── 1. De lijstmeting (puur) ──

function blokLijstMeting() {
  console.log("1. De meting op de doelgroeplijsten");
  const meting = fn<typeof D.lijstMeting>(D, "lijstMeting");
  if (!meting) { check("lijstMeting bestaat", false); return; }
  const a = meting(LIJSTEN_LEEG);
  check("L1 alle open winkelwagenlijsten leeg, geen winkelwagenlijst met leden; de gesloten lijst telt niet", a.leegWinkelwagen.length === 4 && a.winkelwagenMetLeden.length === 0 && !a.leegWinkelwagen.includes("Cart Abandoners"), JSON.stringify(a));
  check("L2 de lege klantenlijst en de 'Similar to'-lijsten", a.crmLeeg.length === 1 && a.similar === 2, JSON.stringify(a));
  const b = meting(LIJSTEN_EIGEN_WAGEN);
  check("L3 TEGENVOORBEELD: een eigen winkelwagenlijst met leden naast een lege Retail-lijst ('not purchased' is winkelwagen, geen kopers)", b.winkelwagenMetLeden.length === 1 && b.leegWinkelwagen.length === 1 && b.kopersMetLeden.length === 1 && b.crmLeeg.length === 0, JSON.stringify(b));
  const c = meting(LIJSTEN_MANDJE);
  check("L4 TEGENVOORBEELD: winkelwagen en kopers met leden; alleen de klantenlijst is leeg", c.leegWinkelwagen.length === 0 && c.winkelwagenMetLeden.length === 1 && c.kopersMetLeden.length === 1 && c.crmLeeg.length === 1, JSON.stringify(c));
}

// ── 2. AI Max, landingspagina's, assets, feed (puur) ──

function blokPuur() {
  console.log("2. AI Max, zoekpagina's, assets en feed: de rekenkern");
  const ai = fn<typeof D.aiMaxPerCampagne>(D, "aiMaxPerCampagne");
  if (ai) {
    const t = (term: string, campaign_name: string, cost: number, conversions: number, match_source: string, match_type = "BROAD") => ({ search_term: term, campaign_name, cost, conversions, conversions_value: conversions * 1000, match_type, match_source });
    const r = ai([
      t("gloedhaard tafel", "A", 600, 0, "AI_MAX_KEYWORDLESS", "AI_MAX"), t("vuurmerk vuurtafel", "A", 61, 0, "AI_MAX_KEYWORDLESS", "AI_MAX"), t("gas vuurtafel", "A", 220, 0, "ADVERTISER_PROVIDED_KEYWORD,AI_MAX_KEYWORDLESS"),
      t("eigen term", "A", 400, 5, "ADVERTISER_PROVIDED_KEYWORD", "EXACT"), t("x", "Buiten", 999, 0, "AI_MAX_KEYWORDLESS", "AI_MAX"),
    ], new Set(["A"]));
    check("A1 zuiver en gemengd apart; een eigen zoekwoord telt niet; een andere campagne ook niet", r.length === 1 && r[0].zuiver.kosten === 661 && r[0].gemengd.kosten === 220 && r[0].duurste[0].term === "gloedhaard tafel", JSON.stringify(r));
  } else check("aiMaxPerCampagne bestaat", false);
  const soort = fn<typeof D.landingSoort>(D, "landingSoort");
  check("Z1 /search?q= en ?q= zijn een zoekpagina, /collections/ een categorie, /products/ een product", !!soort && soort("https://x.example/search?type=product&q=title%3AMerk") === "zoekpagina" && soort("https://x.example/collections/banken") === "categorie" && soort("https://x.example/products/bank-a") === "product" && soort("https://x.example/") === "overig");
  const zq = fn<typeof D.zoekopdrachtVan>(D, "zoekopdrachtVan");
  check("Z2 de zoekopdracht leesbaar", !!zq && zq("https://x.example/search?type=product&q=title%3AMerk%20title%3AModel%20title%3AC12") === "Merk Model C12");
  const as = fn<typeof D.assetsZonderConversie>(D, "assetsZonderConversie");
  if (as) {
    const z = as([
      { asset_id: "1", asset_type: "HEADLINE", asset_text: "Sterke kop", campaign_name: "P", cost: 900, conversions: 90 },
      { asset_id: "2", asset_type: "HEADLINE", asset_text: "Zwakke kop", campaign_name: "P", cost: 90, conversions: 0 },
      { asset_id: "3", asset_type: "HEADLINE", asset_text: "Kleine kop", campaign_name: "P", cost: 10, conversions: 0 },
    ]);
    check("AS1 zwak: kosten boven 2x de CPA van de assetcijfers (10) en nul conversies; onder de drempel niet", !!z && z.zwak.length === 1 && z.zwak[0].tekst === "Zwakke kop", JSON.stringify(z));
    check("AS2 TEGENVOORBEELD: zonder kosten of conversies in de rijen niets te meten", as([{ asset_id: "1", asset_type: "HEADLINE", cost: 0, conversions: 0 }]) === null);
  } else check("assetsZonderConversie bestaat", false);
  const af = fn<typeof D.afgekeurdMetKosten>(D, "afgekeurdMetKosten");
  if (af) {
    const a = af([
      { title: "Kustbeker 1.6L", cost: 284, status: "ELIGIBLE", issues: null },
      { title: "Kids Bidon - Draak", cost: 212, conversions_value: 777, status: "NOT_ELIGIBLE", issues: "not_eligible_out_of_stock" },
      { title: "Nergens", cost: 50, status: "NOT_ELIGIBLE", issues: "not_eligible_in_any_campaign" },
      { title: "Teenslipper", cost: 0.8, status: "NOT_ELIGIBLE", issues: "price_mismatch" },
    ]);
    check("F1 het afgekeurde product met kosten bij naam, met zijn plaats (2) in de feed; 'in geen campagne' is geen afkeuring", a.length === 2 && a[0].titel === "Kids Bidon - Draak" && a[0].rang === 2 && !a.some((p) => p.titel === "Nergens"), JSON.stringify(a));
    // TEGENVOORBEELD (naspel op de echte feed): een product met een paar cent kosten ver onder in de feed is geen verkoper die wegvalt.
    const lang = af([...Array.from({ length: 40 }, (_, i) => ({ title: `Bidon ${i}`, cost: 100 - i, status: "ELIGIBLE", issues: null })), { title: "Teenslipper", cost: 0.8, status: "NOT_ELIGIBLE", issues: "price_mismatch" }]);
    check("F1b een afgekeurd product op plaats 41 met minder dan 1% van de feedkosten telt niet", lang.length === 0, JSON.stringify(lang));
  } else check("afgekeurdMetKosten bestaat", false);
  const mt = fn<typeof D.merkUitTitel>(D, "merkUitTitel");
  if (mt) {
    const feed = [
      ...Array.from({ length: 12 }, (_, i) => ({ title: `Vuurmerk Bank ${i}`, brand: "", cost: i < 9 ? 20 : 0 })),
      ...Array.from({ length: 11 }, (_, i) => ({ title: `Haardhuis Stoel ${i}`, brand: null, cost: 0 })),
      ...Array.from({ length: 5 }, (_, i) => ({ title: `Haardhuis Leder ${i}`, brand: "haardhuis leder" })),
      ...Array.from({ length: 15 }, (_, i) => ({ title: `Leather Sofa ${i}`, brand: "" })),
      ...Array.from({ length: 4 }, (_, i) => ({ title: `Zeldzaam ${i}`, brand: "" })),
    ];
    const r = mt(feed);
    check("F2 het merk uit de titel (12 en 11 producten), met de spelling uit de feed; een productsoortwoord en een kleine groep niet", r.length === 2 && r[0].woord === "vuurmerk" && r[0].metKosten === 9 && r[1].feedMerk === "haardhuis leder" && !r.some((x) => x.woord === "leather" || x.woord === "zeldzaam"), JSON.stringify(r));
  } else check("merkUitTitel bestaat", false);
  const per = feedProblemenPerType([
    { status: "NOT_ELIGIBLE", issues: "not_eligible_out_of_stock", issue_severity: "ERROR" } as never,
    { status: "NOT_ELIGIBLE", issues: "availability_mismatch,not_eligible_out_of_stock", issue_severity: "ERROR" } as never,
    { status: "ELIGIBLE", issues: "low_manual_bids", issue_severity: "WARNING" } as never,
  ]);
  check("F3 een not_eligible-code is een fout, ook naast een ander issue; een losse waarschuwing blijft waarschuwing; availability_mismatch naast een ander issue blijft onbekend (vorige ronde)",
    per.find((p) => p.code === "not_eligible_out_of_stock")?.ernst === "fout" && per.find((p) => p.code === "low_manual_bids")?.ernst === "waarschuwing" && per.find((p) => p.code === "availability_mismatch")?.ernst === "onbekend", JSON.stringify(per));
}

// ── 3. Een volle audit: een vuurtafelwinkel met Search, AI Max, zoekpagina's, PMax en een feed ──

const W = "gads-9990011219";
const ZV = "Zoek | Gloedhaard Vuurtafels";
const ZB = "Zoek | Beton Vuurschalen";
const PM = "PMax | Alles - Feed Only";
const PMA = "PMax | Bekers";

async function winkel(o: { lijsten: ReturnType<typeof lijst>[]; aiVerlies: boolean; assets: "cijfers" | "zonder_cijfers" | "geen"; afgekeurdWaarde?: number }) {
  const sb = new FakeSupabase();
  sb.seed("accounts", [{ client_id: W, name: "Haardwinkel", source: "google-ads", external_id: "9990011219", agency_id: null, currency: "USD" }]);
  const meta = (naam: string, type: string) => ({
    client_id: W, campaign_id: naam, campaign_name: naam, campaign_type: type, bidding_strategy: "MAXIMIZE_CONVERSION_VALUE", bidding_strategy_target: 4, bidding_target_bron: "campagne", budget_amount: 300,
    serving_status: "SERVING", primary_status: "ELIGIBLE", primary_status_reasons: null, geo_target_positive: "PRESENCE", geo_target_negative: "PRESENCE",
    start_date_time: "2024-01-01 00:00:00", experiment_type: "BASE", updated_at: "2026-12-18T07:10:00Z", shopping_merchant_id: type === "PERFORMANCE_MAX" ? "777" : null,
  });
  sb.seed("ads_campaign_metadata", [meta(ZV, "SEARCH"), meta(ZB, "SEARCH"), meta(PM, "PERFORMANCE_MAX"), meta(PMA, "PERFORMANCE_MAX")]);
  const rij = (m: string, c: string, type: string, cost: number, conversions: number, value: number) => ({ client_id: W, month: m, campaign_id: c, campaign_name: c, campaign_type: type, cost, conversions, conversions_value: value });
  const hist = MAANDEN.flatMap((m) => [rij(m, ZV, "SEARCH", 3000, 12, 30000), rij(m, ZB, "SEARCH", 4000, 20, 40000), rij(m, PM, "PERFORMANCE_MAX", 6000, 30, 60000), rij(m, PMA, "PERFORMANCE_MAX", 2000, 10, 20000)]);
  sb.seed("ads_campaign_monthly", hist);
  sb.seed("ads_account_monthly", MAANDEN.map((m) => { const r = hist.filter((h) => h.month === m); return { client_id: W, month: m, cost: r.reduce((t, h) => t + h.cost, 0), conversions: r.reduce((t, h) => t + h.conversions, 0), conversions_value: r.reduce((t, h) => t + h.conversions_value, 0) }; }));
  sb.seed("ads_conversion_actions", [{ client_id: W, origin: "WEBSITE", conversion_action_id: "a", name: "Aankoop", category: "PURCHASE", status: "ENABLED", type: "WEBPAGE", ga4_event_name: null, primary_for_goal: true, include_in_conversions_metric: true, last_request_at: "2026-12-17 10:00:00" }]);
  sb.seed("ads_conversion_action_monthly", hist.map((h) => ({ client_id: W, month: h.month, campaign_id: h.campaign_name, campaign_name: h.campaign_name, conversion_action_id: "a", conversion_action_name: "Aankoop", conversions: h.conversions, conversions_value: h.conversions_value, all_conversions: h.conversions })));
  // Zoektermen november: de CPA van Search is (3000+4000)/(12+20) = 219, de bewijsdrempel 3x = 656.
  const term = (id: number, c: string, search_term: string, cost: number, conversions: number, match_type: string, match_source: string) => ({ id, client_id: W, month: NOV, campaign_id: c, campaign_name: c, ad_group_name: "Groep", search_term, clicks: 10, cost, conversions, conversions_value: conversions * 2500, match_type, match_source });
  sb.seed("ads_search_terms_monthly", [
    term(1, ZV, "gloedhaard vuurtafel", 1500, 12, "EXACT", "ADVERTISER_PROVIDED_KEYWORD"),
    term(2, ZV, "haardmerk vuurtafels", o.aiVerlies ? 610 : 100, 0, "AI_MAX", "AI_MAX_KEYWORDLESS"),
    term(3, ZV, "concurrent vuurtafel", o.aiVerlies ? 61 : 10, 0, "AI_MAX", "AI_MAX_KEYWORDLESS"),
    term(4, ZV, "gas vuurtafel rond", o.aiVerlies ? 225 : 40, 0, "BROAD", "ADVERTISER_PROVIDED_KEYWORD,AI_MAX_KEYWORDLESS"),
    term(5, ZB, "betonnen vuurschaal", 2000, 15, "BROAD", "ADVERTISER_PROVIDED_KEYWORD"),
    term(6, ZB, "vuurschaal beton", 148, 1, "AI_MAX", "AI_MAX_KEYWORDLESS"),
    term(7, ZB, "beton vuurschaal groot", 815, 4.7, "BROAD", "ADVERTISER_PROVIDED_KEYWORD,AI_MAX_KEYWORDLESS"),
  ]);
  // Zoekwoorden met verkeer in november (de structuur van #14).
  sb.seed("ads_keyword_performance_monthly", [ZV, ZB].flatMap((c, j) => Array.from({ length: 6 }, (_, i) => ({ id: j * 10 + i + 1, client_id: W, month: NOV, campaign_id: c, campaign_name: c, ad_group_id: `${c}-g${i % 3}`, ad_group_name: `Groep ${i % 3}`, keyword_text: `woord ${j}-${i}`, match_type: "EXACT", impressions: 500, clicks: 20, cost: 100, conversions: 1, quality_score: 7 }))));
  // Advertenties november: landen op de zoekpagina, een categorie en producten.
  const adv = (id: number, c: string, url: string, cost: number, conversions: number, value: number) => ({ id: `ad${id}`, client_id: W, month: NOV, ad_id: `ad${id}`, campaign_id: c, campaign_name: c, ad_group_id: "g", ad_group_name: "Groep", ad_type: "RESPONSIVE_SEARCH_AD", headlines: JSON.stringify(["Kop 1", "Kop 2", "Kop 3"]), descriptions: JSON.stringify(["Tekst 1", "Tekst 2"]), final_urls: JSON.stringify([url]), impressions: 1000 + id, clicks: 50, cost, conversions, conversions_value: value });
  sb.seed("ads_creative_performance", [
    adv(1, ZV, "https://www.haardwinkel.example/search?type=product&q=title%3AGloedhaard%20title%3AOrion", 900, 1.5, 2000),
    adv(2, ZV, "https://www.haardwinkel.example/search?type=product&q=title%3AGloedhaard%20title%3AVega", 800, 1.5, 1500),
    adv(3, ZV, "https://www.haardwinkel.example/products/gloedhaard-orion", 500, 3, 6000),
    adv(4, ZB, "https://www.haardwinkel.example/collections/vuurschalen", 3000, 10, 3500),
  ]);
  sb.seed("ads_user_lists", o.lijsten.map((l) => ({ client_id: W, ...l })));
  // PMax-assets (een inventaris onder de maand van de laatste sync), zonder label.
  const asset = (i: number, text: string, cost: number, conversions: number, campaign = PMA) => ({ id: `as${i}`, client_id: W, month: "2026-12-01", campaign_id: campaign, campaign_name: campaign, asset_group_id: `${campaign}-g`, asset_group_status: "ENABLED", asset_group_name: "Groep", asset_id: `a${i}`, asset_type: "HEADLINE", asset_text: text, performance_label: "UNSPECIFIED", ...(o.assets === "cijfers" ? { cost, conversions, conversions_value: conversions * 30 } : {}) });
  // "geen": alleen een asset van een gestopte campagne in de inventaris (de lopende PMax zijn feed-only, zoals bij de jury).
  if (o.assets === "geen") sb.seed("ads_pmax_asset_performance", [asset(9, "Oude kop", 0, 0, "PMax | Oud")]);
  else sb.seed("ads_pmax_asset_performance", [asset(1, "Bekers die warm houden", 2600, 480), asset(2, "Veilige bekers voor kinderen", 1450, 240), asset(3, "Bekers uit Kustland", 98, 0), asset(4, "Sterke bekers", 8, 0)]);
  sb.seed("ads_asset_group_performance_monthly", [{ client_id: W, month: NOV, campaign_id: PMA, campaign_name: PMA, asset_group_id: `${PMA}-g`, asset_group_status: "ENABLED", asset_group_name: "Groep", impressions: 1000, cost: 2000, conversions: 10 }]);
  // De feed: een uitverkochte topverkoper met kosten, en een merklijn zonder brand.
  const prod = (i: number, title: string, brand: string, cost: number, status = "ELIGIBLE", issues: string | null = null, value = 0) => ({ client_id: W, item_id: `p${i}`, feed_label: "US", merchant_center_id: "777", title, brand, price: 900, availability: status === "ELIGIBLE" ? "IN_STOCK" : "OUT_OF_STOCK", status, issues, issue_severity: issues ? "ERROR" : null, cost, conversions_value: value });
  sb.seed("ads_shopping_products", [
    prod(1, "Haardmerk Vuurtafel Orion", "haardmerk", 284),
    prod(2, "Kustbeker Kids - Draak", "kustbeker", 212, "NOT_ELIGIBLE", "not_eligible_out_of_stock", o.afgekeurdWaarde ?? 777),
    ...Array.from({ length: 12 }, (_, i) => prod(10 + i, `Gloedhaard Vuurtafel ${i}`, "", i < 9 ? 30 : 0)),
    ...Array.from({ length: 20 }, (_, i) => prod(40 + i, `Haardmerk Stoel ${i}`, "haardmerk", 5)),
  ]);
  const run = await runSecondOpinionAudit(sb as never, W, "full", undefined, { vandaag: VANDAAG, koppeling: null, website: null });
  return (id: number) => run.rows.find((r) => r.templateId === id)!;
}

async function blokAudit() {
  console.log("3. Een volle audit: lijsten, AI Max, zoekpagina's, assets en feed in de klanttekst");
  const r = await winkel({ lijsten: LIJSTEN_LEEG, aiVerlies: true, assets: "cijfers" });
  const r15 = r(15), r14 = r(14), r24 = r(24), r34 = r(34), r35 = r(35), r48 = r(48), r29 = r(29);
  // #15
  check("S1 #15 Onvoldoende met de campagne, het bedrag en 0 conversies (zuiver en gemengd apart)", r15.score === "Onvoldoende" && /Zoek \| Gloedhaard Vuurtafels: zonder eigen zoekwoord US\$\s?671 \(2 termen\), 0 conversies; samen met een eigen zoekwoord US\$\s?225 \(1 term\)/.test(r15.comments) && /\(verlies\)/.test(r15.comments), `${r15.score}: ${r15.comments}`);
  check("S2 #15 TEGENVOORBEELD: de campagne waar AI Max gemengd converteert, heet geen verlies en mag blijven", /Zoek \| Beton Vuurschalen: zonder eigen zoekwoord [^;]*; samen met een eigen zoekwoord US\$\s?815 \(1 term\), 4,7 conversies/.test(r15.comments) && !/Beton Vuurschalen[^.]*\(verlies\)/.test(r15.comments) && /in Zoek \| Beton Vuurschalen levert AI Max wel conversies op/.test(r15.comments), r15.comments);
  check("S3 #15 noemt de duurste AI Max-termen zonder conversie, en heeft een bedrag voor de top 5", /'haardmerk vuurtafels' \(US\$\s?610\)/.test(r15.comments) && r15.geldwaarde === 896, `${r15.geldwaarde}: ${r15.comments}`);
  check("S4 #15 geen 'alleen een optie' meer als AI Max er al staat", !/alleen een optie/.test(r15.comments), r15.comments);
  // #14
  check("S5 #14 noemt de zoekresultaatpagina met bedrag, CPA en ROAS naast product- en categoriepagina's", /Landt op de zoekresultaatpagina van de site: US\$\s?1\.700, 3 conversies \(CPA US\$\s?567\), ROAS 2,1/.test(r14.comments) && /productpagina's US\$\s?500, 3 conversies \(CPA US\$\s?167\), ROAS 12/.test(r14.comments) && /categoriepagina's US\$\s?3\.000, 10 conversies \(CPA US\$\s?300\), ROAS 1,2/.test(r14.comments), r14.comments);
  check("S6 #14 het advies rust op de productpagina's (beter op CPA EN waarde), met de duurste zoekopdracht", /De productpagina's doen het op CPA en op waarde beter/.test(r14.comments) && /'Gloedhaard Orion' \(US\$\s?900\)/.test(r14.comments), r14.comments);
  // #24, #34, #35 (#34 op een account met alleen feed-only PMax, zoals bij de jury)
  const f = await winkel({ lijsten: LIJSTEN_LEEG, aiVerlies: true, assets: "geen" });
  const f34 = f(34);
  check("S7 #34 geen 'winkelwagenverlaters' als doel zolang die lijsten 0 zijn; wel de productbekijkers met grootte", !/op productbekijkers en winkelwagenverlaters/.test(f34.comments) && /'Product Viewers \(new\)' \(~5\.400\)/.test(f34.comments), f34.comments);
  check("S8 #34 verwijst naar de lege winkelwagenlijsten; #35 heeft de meetbevinding en de lege klantenlijst (één keer de lange uitleg)", /De winkelwagenlijsten staan op 0 leden \(zie #35\)/.test(f34.comments) && /Alle lijsten op de winkelwagen staan op 0 leden/.test(r35.comments) && /De klantenlijst 'Klantenlijst' staat op 0 leden/.test(r35.comments) && /Lege of verouderde lijsten: zie #35/.test(r34.comments), `${f34.comments} || ${r34.comments}`);
  check("S9 #35 niet 'Niet van toepassing' zonder remarketingcampagne: een oordeel op de lijsten", r35.score !== "Niet van toepassing" && r35.score !== "Niet beoordeeld" && /Product Viewers \(new\)/.test(r35.comments) && /Klantenlijst' staat op 0 leden/.test(r35.comments), `${r35.score}: ${r35.comments}`);
  check("S10 #24 niet 'Niet beoordeeld' met lijsten: de lijsten op intentie en de verwijzing naar de lege lijsten; #35 noemt de 'Similar to'-lijsten als op te ruimen", r24.score !== "Niet beoordeeld" && /Product Viewers \(new\)/.test(r24.comments) && /vul eerst de lege lijsten \(zie #35\)/.test(r24.comments) && /2 'Similar to'-lijst\(en\)/.test(r35.comments), `${r24.score}: ${r24.comments}`);
  // #48
  check("S11 #48 op de kosten per asset zonder label: niet 'Niet beoordeeld', de zwakke kop bij naam", r48.score !== "Niet beoordeeld" && /'Bekers uit Kustland' \(headline, PMax \| Bekers, US\$\s?98\)/.test(r48.comments) && !/Sterke bekers/.test(r48.comments), `${r48.score}: ${r48.comments}`);
  // #29
  check("S12 #29 het uitverkochte product met kosten bij naam en bedrag, als fout", /'Kustbeker Kids - Draak' \(US\$\s?212 kosten, US\$\s?777 waarde, nummer 2 op kosten in de feed; not_eligible_out_of_stock\)/.test(r29.comments) && /not_eligible_out_of_stock 1x \(fout/.test(r29.comments) && !/not_eligible_out_of_stock[^;]*ernst per issue onbekend/.test(r29.comments), r29.comments);
  // Review ronde 12: "producten die verkochten" alleen met waarde; zonder waarde "die kosten maakten".
  check("S12b #29 met waarde: 'producten die verkochten'", /Dat zijn producten die verkochten en nu wegvallen/.test(r29.comments), r29.comments);
  const z29 = (await winkel({ lijsten: LIJSTEN_LEEG, aiVerlies: true, assets: "cijfers", afgekeurdWaarde: 0 }))(29).comments;
  check("S12c #29 zonder waarde: niet 'verkochten' maar 'kosten maakten'", !/verkochten/.test(z29) && /Dat zijn producten die kosten maakten en nu wegvallen/.test(z29), z29);
  check("S13 #29 het merk uit de titel bij een lege brand, met de campagne die het merk draagt", /'gloedhaard' in de titel van 12 producten \(9 met kosten, samen US\$\s?270\), het merk van de campagne Zoek \| Gloedhaard Vuurtafels/.test(r29.comments), r29.comments);

  // Tegenvoorbeelden: een account met een eigen winkelwagenlijst met leden, en zonder bewezen AI Max-verlies, zonder assetcijfers.
  const t = await winkel({ lijsten: LIJSTEN_EIGEN_WAGEN, aiVerlies: false, assets: "zonder_cijfers" });
  const t15 = t(15), t34 = t(34), t35 = t(35), t48 = t(48);
  check("T1 TEGENVOORBEELD: een eigen winkelwagenlijst met leden: geen 'Alle lijsten op de winkelwagen staan op 0', wel de lege Retail-lijst apart", !/Alle lijsten op de winkelwagen/.test(`${t34.comments} ${t35.comments}`) && /'Shopping cart abandoners \(Retail\) \(AdWords\)' staat op 0 leden, terwijl 'Winkelwagen of afrekenen niet gekocht 30d' \(~72\) wel leden heeft/.test(t35.comments), `${t34.comments} || ${t35.comments}`);
  check("T2 TEGENVOORBEELD: AI Max onder de drempel is Voldoende, geen verlies en geen bedrag", t15.score === "Voldoende" && !/\(verlies\)/.test(t15.comments) && !t15.geldwaarde, `${t15.score} ${t15.geldwaarde}: ${t15.comments}`);
  check("T3 TEGENVOORBEELD (vorige ronde): zonder cijfers per asset blijft #48 'Niet beoordeeld' met de uitleg over het label", t48.score === "Niet beoordeeld" && /prestatielabel per asset levert de Google Ads API niet meer/.test(t48.comments), `${t48.score}: ${t48.comments}`);

  const c = await winkel({ lijsten: LIJSTEN_MANDJE, aiVerlies: false, assets: "geen" });
  const c35 = c(35), c34 = c(34);
  check("T4 TEGENVOORBEELD: winkelwagen- en kopers-lijsten met leden: geen meetbevinding op winkelwagen of kopers, wel de lege klantenlijst", !/Alle lijsten op de winkelwagen|kopers-lijsten staan op 0/.test(`${c34.comments} ${c35.comments}`) && /'Kustbeker Customers - edm' staat op 0 leden/.test(c35.comments), `${c34.comments} || ${c35.comments}`);
}

// ── 4. Klein: #41 telt de onbenoemde typen ──

function blokAutoApply() {
  console.log("4. #41: twee onbenoemde Auto-Apply-typen heten twee");
  const nu = new Date("2026-12-18T12:00:00Z");
  const rij = (typen: Array<[string, string]>) => ({ opgehaald_op: "2026-12-18T08:00:00Z", abonnementen: typen.map(([type, status]) => ({ type, status })) });
  const twee = AA.autoApplyStandUitRij(rij([["UNKNOWN", "ENABLED"], ["UNKNOWN", "ENABLED"], ["UNKNOWN", "PAUSED"], ["RESPONSIVE_SEARCH_AD", "ENABLED"]]), nu);
  check("AA1 de stand telt twee actieve onbenoemde typen (een gepauzeerd telt niet)", twee?.onbenoemdAantal === 2 && twee.actief.length === 2, JSON.stringify(twee));
  const lijst = AA.autoApplyLijst(twee!.actief, twee!.onbenoemdAantal ?? 1);
  check("AA2 de lijst noemt '2 typen die Google in de API niet benoemt', één keer", /2 typen die Google in de API niet benoemt/.test(lijst) && (lijst.match(/niet benoemt/g) ?? []).length === 1, lijst);
  const een = AA.autoApplyStandUitRij(rij([["UNKNOWN", "ENABLED"], ["KEYWORD", "ENABLED"]]), nu);
  check("AA3 TEGENVOORBEELD (vorige ronde): één onbenoemd type blijft 'een type', zonder code", een?.onbenoemdAantal === undefined && /een type dat Google/.test(AA.autoApplyLijst(een!.actief)) && !/UNKNOWN/.test(AA.autoApplyLijst(een!.actief)), JSON.stringify(een));
}

async function main() {
  for (const blok of [blokLijstMeting, blokPuur, blokAudit, blokAutoApply]) {
    try { await blok(); } catch (e) { failed++; console.log(`  FAIL  ${blok.name} gooide: ${e instanceof Error ? e.stack ?? e.message : String(e)}`); }
  }
  console.log(`\n${passed} geslaagd, ${failed} gefaald`);
  if (failed > 0) process.exit(1);
}
main();
