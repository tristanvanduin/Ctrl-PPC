// De Second Opinion na de jury van drie accounts van 17 december 2026 (gemiddeld 5,2), verbeterplan punt 8 (eerlijke status
// en de juiste bronnen), 9 (merkverkeer in PMax en overlap) en 10 (kansen concreet). Geen netwerk, geen database
// (FakeSupabase), geen model. Draaien:
//   tsx --tsconfig ./tsconfig.json lib/second-opinion/__status_kansen_1217_test.ts
//
// WAAROM DEZE TEST BESTAAT
//
// De jury vond onder meer: een mislukte bron die als "geen plaatsingscijfers" las (#36), "Niet beoordeeld" waar het
// campagnetype er niet was (#13-#20, #33), "geen remarketing" bij een account dat in mei remarketing draaide en alleen PMax
// heeft (#34), "Onvoldoende" op broad onder slim bieden (#13) en op PRESENCE_OR_INTEREST terwijl alle kosten in het land
// vielen (#43), de ruwe waarde "UNKNOWN" (#41), een PMax die vooral op de eigen merknaam draaide met "via Google Support"
// als advies (#23), "Goed" op twee PMax-campagnes met dezelfde producten en een ander doel (#27), en de kansen die niet in
// het rapport stonden: hele merken in geen campagne, low_manual_bids, een gepauzeerde campagne met een ROAS boven het
// account, rommelplaatsingen, een groep van tientallen zoekwoorden die op de homepage landt, en de zoekwoorden met een lage
// QS bij naam. Elk blok speelt er een na op VERZONNEN data (twee winkels: "Zonnebeker", alleen PMax; "Tuinvuur", Search
// met Demand Gen). Geen cijfers, namen of domeinen van een echte klant. De audit-checks falen op de code van vóór deze
// reparatie (5ae3399).

import { FakeSupabase } from "../decision/__fake_supabase";
import { runSecondOpinionAudit } from "./evaluator";
import { autoApplyLijst } from "../analysis/auto-apply";
import { eigenMerken, isMerkterm, merkAandeelPmax, productOverlap, nergensPerMerk, spellingVarianten, feedProblemenPerType, rommelSoort, isHomepage, eindadressen, zwaksteQsComponent } from "./kansen";

let passed = 0, failed = 0;
const check = (name: string, cond: boolean, detail = "") => {
  if (cond) { passed++; console.log(`  ok  ${name}`); }
  else { failed++; console.log(`  FAIL  ${name}  ${detail}`); }
};

global.fetch = (async () => { throw new Error("geen netwerk in deze test"); }) as unknown as typeof fetch;

const VANDAAG = "2026-12-17";
const NOV = "2026-11-01";
const VERS = "2026-12-17T07:10:00Z";

/** "2024-12-01" t/m "2026-11-01". */
const MAANDEN = Array.from({ length: 24 }, (_, i) => {
  const d = new Date(Date.UTC(2024, 11 + i, 1));
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}-01`;
});

const AANKOOP = { conversion_action_id: "1", name: "Aankoop", category: "PURCHASE", status: "ENABLED", type: "WEBPAGE", origin: "WEBSITE", ga4_event_name: null, primary_for_goal: true, include_in_conversions_metric: true };

function camp(klant: string, campaign_name: string, campaign_type: string, bidding_strategy: string, extra: Record<string, unknown> = {}) {
  return {
    client_id: klant, campaign_id: campaign_name, campaign_name, campaign_type, bidding_strategy, bidding_strategy_target: 0, bidding_target_bron: "geen", budget_amount: 100,
    serving_status: "SERVING", primary_status: "ELIGIBLE", primary_status_reasons: null, geo_target_positive: "PRESENCE", geo_target_negative: "PRESENCE",
    start_date_time: "2025-01-01 00:00:00", experiment_type: "BASE", updated_at: VERS, ...extra,
  };
}

/** Per campagne per maand: [kosten, conversies, waarde]. */
type Reeks = Record<string, (m: string) => [number, number, number] | null>;

function zaaiBasis(sb: FakeSupabase, klant: string, naam: string, reeks: Reeks, metadata: Record<string, unknown>[]) {
  sb.seed("accounts", [{ client_id: klant, name: naam, source: "google-ads", external_id: klant.replace("gads-", ""), agency_id: null, currency: "EUR" }]);
  sb.seed("ads_conversion_actions", [{ client_id: klant, ...AANKOOP }]);
  const hist: Record<string, unknown>[] = [];
  const actie: Record<string, unknown>[] = [];
  for (const month of MAANDEN) {
    for (const [c, f] of Object.entries(reeks)) {
      const r = f(month);
      if (!r) continue;
      const meta = metadata.find((m) => m.campaign_name === c);
      const type = String(meta?.campaign_type ?? (c.startsWith("Remarketing") ? "DISPLAY" : c.startsWith("PMax") ? "PERFORMANCE_MAX" : "SEARCH"));
      hist.push({ client_id: klant, month, campaign_id: c, campaign_name: c, campaign_type: type, cost: r[0], conversions: r[1], conversions_value: r[2] });
      if (r[1] > 0) actie.push({ client_id: klant, month, campaign_id: c, campaign_name: c, conversion_action_id: "1", conversion_action_name: "Aankoop", conversions: r[1], conversions_value: r[2], all_conversions: r[1] });
    }
  }
  sb.seed("ads_campaign_monthly", hist);
  sb.seed("ads_conversion_action_monthly", actie);
  sb.seed("ads_account_monthly", MAANDEN.map((month) => {
    const rij = hist.filter((h) => h.month === month);
    return { client_id: klant, month, cost: rij.reduce((s, h) => s + Number(h.cost), 0), conversions: rij.reduce((s, h) => s + Number(h.conversions), 0), conversions_value: rij.reduce((s, h) => s + Number(h.conversions_value), 0) };
  }));
  sb.seed("ads_campaign_metadata", metadata);
}

/** De functie van migratie 133 (uitsluitingen_inventaris) op de gezaaide rijen (zoals in __jury_1212_test.ts). */
function metUitsluitingenFunctie(sb: FakeSupabase) {
  const orig = sb.rpc.bind(sb);
  (sb as unknown as { rpc: (n: string, a?: Record<string, unknown>) => Promise<unknown> }).rpc = async (naam, args) => {
    if (naam !== "uitsluitingen_inventaris") return orig(naam, args);
    const campagnes = new Set((args?.p_campagnes as string[]) ?? []);
    const n = (sb.tables.ads_negative_keywords ?? []).filter((r) => r.client_id === args?.p_client_id && campagnes.has(String(r.campaign_name)));
    const per = new Map<string, number>();
    for (const r of n) per.set(`${r.level}|${r.match_type}`, (per.get(`${r.level}|${r.match_type}`) ?? 0) + 1);
    const rijen: Array<{ soort: string; niveau: string | null; match_type: string | null; aantal: number }> = [...per].map(([k, aantal]) => ({ soort: "rijen", niveau: k.split("|")[0], match_type: k.split("|")[1], aantal }));
    rijen.push(
      { soort: "uniek_los", niveau: null, match_type: null, aantal: new Set(n.map((r) => `${r.keyword_text}|${r.match_type}`)).size },
      { soort: "uniek_lijsten", niveau: null, match_type: null, aantal: 0 },
      { soort: "lijsten", niveau: null, match_type: null, aantal: 0 },
      { soort: "los_ook_in_lijst", niveau: null, match_type: null, aantal: 0 },
      { soort: "conflict_na_te_kijken", niveau: null, match_type: null, aantal: 0 },
    );
    return { data: rijen, error: null };
  };
}

// ── Zonnebeker: alleen PMax, een gestopte zoekcampagne, remarketing in mei ──

const Z = "gads-9990017001";
const PA = "PMax | Alles";
const PB = "PMax | Flessen";
const PRISMA = "PMax | Prisma";
const PASEN = "Zoek | Pasen";
const RMEI = "Remarketing mei";

async function zonnebeker() {
  const sb = new FakeSupabase();
  zaaiBasis(sb, Z, "Zonnebeker", {
    [PA]: (m) => (m >= "2025-12-01" ? (m === NOV ? [1500, 60, 9000] : [1000, 40, 6000]) : null),
    [PB]: (m) => (m >= "2025-12-01" ? (m === NOV ? [1500, 50, 7500] : [1000, 30, 4000]) : null),
    // Gepauzeerd na november, met een ROAS ruim boven het account.
    [PRISMA]: (m) => (m === "2026-10-01" || m === NOV ? [900, 5, 10000] : null),
    [PASEN]: (m) => (m === "2026-04-01" ? [400, 4, 900] : null),
    // Remarketing in mei en juni: kosten, conversies (micro), geen waarde.
    [RMEI]: (m) => (m === "2026-05-01" || m === "2026-06-01" ? [550, 15, 0] : null),
  }, [
    camp(Z, PA, "PERFORMANCE_MAX", "MAXIMIZE_CONVERSION_VALUE", { bidding_strategy_target: 6, geo_target_positive: "PRESENCE_OR_INTEREST", shopping_merchant_id: "77" }),
    camp(Z, PB, "PERFORMANCE_MAX", "MAXIMIZE_CONVERSION_VALUE", { bidding_strategy_target: 3.5, shopping_merchant_id: "77" }),
    camp(Z, PASEN, "SEARCH", "MAXIMIZE_CONVERSION_VALUE", { serving_status: "ENDED" }),
  ]);
  // PMax-zoektermen in november: PMax | Alles draait vooral op de eigen merknaam.
  sb.seed("ads_pmax_search_terms_monthly", [
    [PA, "zonnebeker", 700, 6000], [PA, "zonnebeker fles", 300, 2600], [PA, "drinkfles", 200, 400],
    [PB, "drinkfles staal", 400, 1200], [PB, "zonne beker", 100, 800],
  ].map(([campaign_name, search_term, cost, conversions_value]) => ({ client_id: Z, month: NOV, campaign_id: campaign_name, campaign_name, search_term, impressions: 100, clicks: 10, cost, conversions: 1, conversions_value })));
  // Producten in november: PMax | Flessen bewerkt dezelfde 8 producten als PMax | Alles.
  sb.seed("ads_product_performance_monthly", [
    ...Array.from({ length: 10 }, (_, i) => ({ campaign_name: PA, product_id: `p${i}` })),
    ...Array.from({ length: 8 }, (_, i) => ({ campaign_name: PB, product_id: `p${i}` })),
  ].map((p, i) => ({ id: i + 1, client_id: Z, month: NOV, campaign_type: "PERFORMANCE_MAX", product_title: p.product_id, cost: 100, conversions: 2, roas: 5, ...p })));
  // De feed: het eigen merk in campagnes (4 met een te laag bod), een heel merk in geen campagne, een merk in twee spellingen.
  const nergens = "not_eligible_in_any_campaign";
  sb.seed("ads_shopping_products", [
    ...Array.from({ length: 20 }, (_, i) => ({ brand: "Zonnebeker", issues: i < 4 ? "low_manual_bids" : null, issue_severity: i < 4 ? "WARNING" : null })),
    ...Array.from({ length: 6 }, () => ({ brand: "Kampeermerk", issues: `${nergens},image_too_small`, issue_severity: "ERROR" })),
    ...Array.from({ length: 2 }, () => ({ brand: "Omnio", issues: nergens, issue_severity: "ERROR" })),
    ...Array.from({ length: 5 }, () => ({ brand: "Omnio Leder", issues: nergens, issue_severity: "ERROR" })),
    ...Array.from({ length: 3 }, () => ({ brand: null, issues: nergens, issue_severity: "ERROR" })),
  ].map((p, i) => ({ client_id: Z, item_id: `i${i}`, feed_label: "NL", merchant_center_id: "77", title: `Product ${i}`, price: 25, availability: "IN_STOCK", status: p.issues === nergens ? "NOT_ELIGIBLE" : "ELIGIBLE",
    custom_label_0: null, custom_label_1: null, custom_label_2: null, custom_label_3: null, custom_label_4: null, ...p })));
  // Alle kosten van beide PMax-campagnes in Nederland.
  sb.seed("ads_geo_performance_monthly", [PA, PB].map((campaign_name) => ({ client_id: Z, month: NOV, campaign_name, country_code: "NL", cost: 1500 })));
  sb.seed("ads_campaign_impression_share", [{ client_id: Z, month: NOV, campaign_name: PA, search_budget_lost_is: 0.4, search_rank_lost_is: 0.05, daily_budget: 50 }]);
  const result = await runSecondOpinionAudit(sb as never, Z, "full", undefined, { vandaag: VANDAAG, koppeling: null });
  return (id: number) => result.rows.find((r) => r.templateId === id)!;
}

// ── Tuinvuur: Search met broad onder slim bieden, een brede groep op de homepage, Demand Gen met rommelplaatsingen ──

const T = "gads-9990017002";
const VT = "Zoek | Vuurtafels";
const MERK = "Zoek | Merk";
const DG = "Demand | Bezoekers";

async function tuinvuur(o: { plaatsingenFalen?: boolean } = {}) {
  const sb = new FakeSupabase();
  zaaiBasis(sb, T, "Tuinvuur", {
    [VT]: (m) => (m >= "2025-12-01" ? (m === NOV ? [4000, 40, 20000] : [3000, 30, 15000]) : null),
    [MERK]: (m) => (m >= "2025-12-01" ? [100, 10, 3000] : null),
    [DG]: (m) => (m >= "2026-09-01" ? [900, 0, 0] : null),
  }, [
    camp(T, VT, "SEARCH", "MAXIMIZE_CONVERSION_VALUE", { geo_target_positive: "PRESENCE_OR_INTEREST" }),
    camp(T, MERK, "SEARCH", "MAXIMIZE_CONVERSION_VALUE"),
    camp(T, DG, "DEMAND_GEN", "MAXIMIZE_CONVERSIONS"),
  ]);
  metUitsluitingenFunctie(sb);
  // 40 brede zoekwoorden in één groep (89% broad), 5 phrase in de merkcampagne.
  sb.seed("ads_keyword_inventaris", [
    ...Array.from({ length: 40 }, (_, i) => ({ campaign_name: VT, ad_group_id: "g1", ad_group_name: "Groep 1", keyword_id: `k${i}`, keyword_text: `vuurtafel ${i}`, match_type: "BROAD", quality_score: i < 3 ? 3 : 7 })),
    ...Array.from({ length: 5 }, (_, i) => ({ campaign_name: MERK, ad_group_id: "g2", ad_group_name: "Merk", keyword_id: `m${i}`, keyword_text: `tuinvuur ${i}`, match_type: "PHRASE", quality_score: 9 })),
  ].map((k) => ({ client_id: T, campaign_status: "ENABLED", ad_group_status: "ENABLED", status: "ENABLED", ...k })));
  sb.seed("ads_keyword_performance_monthly", [
    ...Array.from({ length: 40 }, (_, i) => ({ keyword_text: `vuurtafel ${i}`, campaign_name: VT, ad_group_name: "Groep 1", match_type: "BROAD", cost: i < 3 ? 300 - i * 10 : 97, quality_score: i < 3 ? 3 : 7,
      search_predicted_ctr: i < 3 ? "BELOW_AVERAGE" : "AVERAGE", creative_quality: "AVERAGE", post_click_quality: i < 3 ? "BELOW_AVERAGE" : "ABOVE_AVERAGE" })),
    ...Array.from({ length: 5 }, (_, i) => ({ keyword_text: `tuinvuur ${i}`, campaign_name: MERK, ad_group_name: "Merk", match_type: "PHRASE", cost: 20, quality_score: 9 })),
  ].map((k, i) => ({ id: i + 1, client_id: T, month: NOV, impressions: 500, clicks: 20, conversions: 1, ...k })));
  // Uitsluitingen in beide zoekcampagnen.
  sb.seed("ads_negative_keywords", [VT, MERK].flatMap((campaign_name) => Array.from({ length: 5 }, (_, i) => ({ client_id: T, level: "campaign", campaign_name, list_name: null, keyword_text: `gratis ${i}`, match_type: "PHRASE" }))));
  // Zoektermen met conversies: geen bewijs van verspilling.
  sb.seed("ads_search_terms_monthly", Array.from({ length: 10 }, (_, i) => ({ id: i + 1, client_id: T, month: NOV, search_term: `vuurtafel kopen ${i}`, campaign_name: VT, clicks: 30, cost: 300, conversions: 3, conversions_value: 1500 })));
  // De advertenties van Vuurtafels landen op de homepage.
  sb.seed("ads_creative_performance", [
    { campaign_name: VT, ad_group_name: "Groep 1", final_urls: JSON.stringify(["https://www.tuinvuur.example/"]), cost: 4000, impressions: 9000 },
    { campaign_name: MERK, ad_group_name: "Merk", final_urls: JSON.stringify(["https://www.tuinvuur.example/"]), cost: 100, impressions: 800 },
  ].map((a, i) => ({ id: i + 1, client_id: T, month: NOV, ad_type: "RESPONSIVE_SEARCH_AD", headlines: JSON.stringify(["a", "b", "c", "d", "e"]), descriptions: JSON.stringify(["a", "b", "c"]), ...a })));
  // Vuurtafels: 10% van de kosten buiten Nederland.
  sb.seed("ads_geo_performance_monthly", [
    { campaign_name: VT, country_code: "NL", cost: 3600 }, { campaign_name: VT, country_code: "BE", cost: 400 }, { campaign_name: MERK, country_code: "NL", cost: 100 },
  ].map((g) => ({ client_id: T, month: NOV, ...g })));
  // Plaatsingen van Demand Gen in november: vijf gewone zonder conversie en drie rommelplaatsingen.
  sb.seed("ads_video_placements", [
    ["mobileapp::2-com.weer.vandaag", 150, 0], ["a.example", 140, 0], ["b.example", 130, 0], ["c.example", 120, 0], ["d.example", 110, 0],
    ["spelletjes.xyz", 100, 0], ["e.example", 90, 0], ["mail.portaal.example", 60, 0], ["nieuws.example", 300, 2],
  ].map(([placement, cost, conversions], i) => ({ id: i + 1, client_id: T, month: NOV, campaign_name: DG, placement, display_name: placement, cost, conversions })));
  if (o.plaatsingenFalen) sb.faalOp("ads_video_placements", "canceling statement due to statement timeout");
  const result = await runSecondOpinionAudit(sb as never, T, "full", undefined, { vandaag: VANDAAG, koppeling: null });
  return (id: number) => result.rows.find((r) => r.templateId === id)!;
}

async function main() {
  console.log("1. De rekenregels (kansen.ts)");
  check("eigenMerken: domein en naam compact", JSON.stringify(eigenMerken(["Tuinvuur.com", "https://www.tuin-vuur.nl/winkel", "Ab"])) === JSON.stringify(["tuinvuur"]), JSON.stringify(eigenMerken(["Tuinvuur.com", "https://www.tuin-vuur.nl/winkel", "Ab"])));
  check("isMerkterm op de compacte vorm", isMerkterm("Zonne Beker fles", ["zonnebeker"]) && !isMerkterm("beker", ["zonnebeker"]));
  const m = merkAandeelPmax([{ campaign_name: "A", search_term: "zonnebeker", cost: 80, conversions_value: 800 }, { campaign_name: "A", search_term: "fles", cost: 20, conversions_value: 40 }], ["zonnebeker"]);
  check("merkAandeelPmax: aandeel en waarde per campagne", m.length === 1 && m[0].aandeel === 0.8 && m[0].merkWaarde === 800, JSON.stringify(m));
  const ov = productOverlap([{ campaign_name: "A", product_id: "1", cost: 1 }, { campaign_name: "A", product_id: "2", cost: 1 }, { campaign_name: "B", product_id: "2", cost: 1 }, { campaign_name: "B", product_id: "3", cost: 0 }], new Set(["A", "B"]));
  check("productOverlap: gedeeld als deel van de kleinste (producten zonder kosten tellen niet)", ov.length === 1 && ov[0].gedeeld === 1 && ov[0].kleinste === 1 && ov[0].aandeel === 1, JSON.stringify(ov));
  const feed = [
    { brand: "Omnio", issues: "not_eligible_in_any_campaign", issue_severity: "ERROR", availability: "IN_STOCK" },
    { brand: "Omnio Leder", issues: "not_eligible_in_any_campaign", issue_severity: "ERROR", availability: "OUT_OF_STOCK" },
    { brand: "Omnio Leder", issues: null, issue_severity: null, availability: "IN_STOCK" },
    { brand: "", issues: "not_eligible_in_any_campaign", issue_severity: "ERROR", availability: "IN_STOCK" },
    { brand: "Kamp", issues: "low_manual_bids", issue_severity: "WARNING", availability: "IN_STOCK" },
  ];
  const n = nergensPerMerk(feed);
  check("nergensPerMerk: per merk, heel merk, voorraad, zonder merk", n.merken.length === 2 && n.heelMerk.map((x) => x.merk).join() === "omnio" && n.zonderMerk === 1 && n.merken.find((x) => x.merk === "omnio leder")!.nergensOpVoorraad === 0, JSON.stringify(n));
  check("spellingVarianten: 'omnio' en 'omnio leder'", JSON.stringify(spellingVarianten(feed).map((v) => [v.kort, v.lang])) === JSON.stringify([["omnio", "omnio leder"]]));
  check("feedProblemenPerType: een losse waarschuwing heet waarschuwing; 'in geen campagne' telt niet", JSON.stringify(feedProblemenPerType(feed)) === JSON.stringify([{ code: "low_manual_bids", aantal: 1, ernst: "waarschuwing" }]), JSON.stringify(feedProblemenPerType(feed)));
  check("rommelSoort: app, mail, weer, spel, wegwerpdomein; een gewone site niet", rommelSoort("mobileapp::2-com.x") === "app" && rommelSoort("mail.example.com") === "mailportaal" && rommelSoort("1weerapp.example") === "weer" && rommelSoort("go.puzzle.example") === "spel" && rommelSoort("abc.flr.xyz") === "wegwerpdomein" && rommelSoort("www.nieuws.example") === null);
  check("isHomepage en eindadressen", isHomepage("https://www.x.example/?utm=1") && !isHomepage("https://x.example/collections/a") && eindadressen("[\"https://x.example/\"]").length === 1);
  check("zwaksteQsComponent: onder het gemiddelde eerst", zwaksteQsComponent({ search_predicted_ctr: "BELOW_AVERAGE", creative_quality: "AVERAGE", post_click_quality: "ABOVE_AVERAGE" }) === "verwachte CTR onder het gemiddelde");

  console.log("2. #41: geen ruwe UNKNOWN aan de klant");
  // Jury Cheeki: "#41 toont de ruwe waarde UNKNOWN aan de klant (lib/analysis/auto-apply.ts:166)."
  const lijst = autoApplyLijst(["KEYWORD", "UNKNOWN"]);
  check("autoApplyLijst vertaalt UNKNOWN en zet de code er niet achter", !lijst.includes("UNKNOWN") && lijst.includes("niet benoemt"), lijst);

  const z = await zonnebeker();
  console.log("3. Alleen PMax: 'Niet van toepassing' waar het campagnetype er niet is");
  // Jury: "#13, #14, #17, #19, #20 en #33 staan op 'Niet beoordeeld' in plaats van 'Niet van toepassing'".
  for (const id of [13, 14, 17, 19, 20, 33]) check(`#${id} is Niet van toepassing zonder actieve Search/Shopping`, z(id).score === "Niet van toepassing", `${z(id).score}: ${z(id).comments}`);

  console.log("4. #23: het merkverkeer in PMax");
  // Jury: "Het merk draagt twee derde van de PMax-kosten (ROAS 8,6x tegen 4,0x zonder merk). #23 verwijst nog naar 'Google Support'."
  const r23 = z(23);
  check("#23 is Onvoldoende bij 83% merkkosten in PMax | Alles", r23.score === "Onvoldoende" && r23.comments.includes(`${PA}: 83% merk`), `${r23.score}: ${r23.comments}`);
  check("#23 noemt de ROAS met en zonder merk", r23.comments.includes("ROAS 8,60× met merk, 2,00× zonder"), r23.comments);
  check("#23 zegt niet 'via Google Support' en adviseert een merkuitsluiting en een merkcampagne", !r23.comments.includes("Google Support") && r23.comments.includes("merkuitsluiting") && r23.comments.includes("merkcampagne in Search"), r23.comments);

  console.log("5. #27: overlap in producten tussen de PMax-campagnes");
  // Jury: "grote productoverlap tussen twee PMax-campagnes met doel-ROAS 6,0 tegen 3,69, en toch staat #27 op 'Goed'".
  const r27 = z(27);
  check("#27 is niet Goed en noemt de overlap met beide doelen", r27.score !== "Goed" && r27.comments.includes("8 van de 8 producten") && r27.comments.includes("doel-ROAS 600%") && r27.comments.includes("doel-ROAS 350%"), `${r27.score}: ${r27.comments}`);

  console.log("6. #29: producten in geen campagne per merk, ook met alleen PMax");
  // Jury: "Producten in geen campagne per merk, met voorraad, ook als er alleen PMax is"; "low_manual_bids wordt niet gelezen".
  const r29 = z(29);
  check("#29 beoordeelt de feed ook met alleen PMax", r29.score === "Onvoldoende", `${r29.score}: ${r29.comments}`);
  check("#29 noemt het hele merk in geen campagne", r29.comments.includes("kampeermerk 6 (het hele merk)") && r29.comments.includes("Hele merken op voorraad"), r29.comments);
  check("#29 noemt de twee spellingen van een merk", r29.comments.includes("'omnio' (2) en 'omnio leder' (5)"), r29.comments);
  check("#29 noemt de waarschuwing low_manual_bids", r29.comments.includes("low_manual_bids 4x (waarschuwing"), r29.comments);
  // Jury AllBackyardFun: "Vervang de kapotte '(zie #29)'": #44 verwees naar #29, dat met alleen PMax "Niet van toepassing" was.
  check("#44 verwijst niet naar een #29 dat er niets over zegt", !z(44).comments.includes("(zie #29)") && z(44).comments.includes("uitgesplitst in #29") && z(29).score !== "Niet van toepassing", z(44).comments);

  console.log("7. #34: remarketing in de historie, en PMax");
  // Jury: "#34 'Geen remarketing': dit klopt niet. Remarketing_1_may ... Het advies om remarketing op te zetten past ook niet
  // bij een account met alleen PMax."
  const r34 = z(34);
  check("#34 is niet Onvoldoende bij een actieve PMax", r34.score !== "Onvoldoende", `${r34.score}: ${r34.comments}`);
  check("#34 noemt de remarketing van mei met kosten en waarde", r34.comments.includes(RMEI) && r34.comments.includes("€1.100 kosten") && r34.comments.includes("€0 waarde"), r34.comments);

  console.log("8. #40: een gepauzeerde campagne met een ROAS boven het account");
  // Jury: "Prism (gepauzeerd met een hoge ROAS) ontbreekt."
  const r40 = z(40);
  check("#40 noemt de gestopte campagne met haar ROAS", r40.comments.includes(`${PRISMA} (€900, ROAS 11,11×)`) && r40.score !== "Goed", `${r40.score}: ${r40.comments}`);

  console.log("9. #43: PRESENCE_OR_INTEREST zonder kosten buiten het land");
  // Jury: "#43 is Onvoldoende op PRESENCE_OR_INTEREST, terwijl alle kosten in de US vallen" (eindoordeel: Voldoende, lage prioriteit).
  const r43 = z(43);
  check("#43 is Voldoende, niet Onvoldoende, als niets buiten het land valt", r43.score === "Voldoende" && r43.comments.includes("buiten NL: nu geen lek") && r43.comments.includes("lage prioriteit"), `${r43.score}: ${r43.comments}`);

  console.log("10. #12: voorbehoud bij een PMax die vooral op merk draait");
  const r12 = z(12);
  // Jury Cheeki: "'rendabel genoeg voor meer budget' steunt op een gemengde ROAS die vooral uit merkverkeer komt."
  check("#12 zet het merkvoorbehoud bij PMax | Alles, met de ROAS zonder merk", r12.comments.includes(`Rendabel genoeg voor meer budget: ${PA}`) && r12.comments.includes(`Voorbehoud merkverkeer (#23): ${PA} haalt 83%`) && r12.comments.includes("2,00× zonder"), r12.comments);

  const t = await tuinvuur();
  console.log("11. #13: broad onder slim bieden met uitsluitingen");
  // Jury: "#13 is altijd Onvoldoende bij meer dan 80% broad".
  check("#13 is Voldoende bij broad onder slim bieden, met uitsluitingen en zonder verspilling", t(13).score === "Voldoende" && t(13).comments.includes("slim bieden"), `${t(13).score}: ${t(13).comments}`);

  console.log("12. #14: een te brede groep met de meeste kosten, en de homepage als landingspagina");
  // Jury: "Concrete (61% van de Search-kosten) landt op de homepage en heeft één advertentiegroep met 46 broad-zoekwoorden."
  const r14 = t(14);
  check("#14 is Onvoldoende en noemt de brede groep", r14.score === "Onvoldoende" && r14.comments.includes(`${VT} / Groep 1: 40 zoekwoorden met verkeer`), `${r14.score}: ${r14.comments}`);
  check("#14 noemt de zoekcampagne die op de homepage landt (de merkcampagne niet)", r14.comments.includes(`Landt op de homepage: ${VT} (98% van de Search-kosten)`) && !r14.comments.includes(`homepage: ${MERK}`), r14.comments);

  console.log("13. #19: de zoekwoorden met een lage QS bij naam, met het zwakste onderdeel");
  const r19 = t(19);
  check("#19 noemt het duurste zoekwoord met QS < 5 en zijn zwakste onderdeel", r19.comments.includes("'vuurtafel 0' (QS 3, €300; verwachte CTR en ervaring op de landingspagina onder het gemiddelde)"), r19.comments);

  console.log("14. #36 en #42: plaatsingen");
  const r36 = t(36);
  check("#36 noemt de vijf duurste plaatsingen zonder conversie", r36.comments.includes("d.example (€110)") && r36.comments.includes("+3 meer"), r36.comments);
  const r42 = t(42);
  // Jury: "Rommelplaatsingen (#36, #42) worden niet benoemd"; "#42 is niet meer vast 'Niet beoordeeld'".
  check("#42 is niet vast Niet beoordeeld en noemt de rommelplaatsingen", r42.score !== "Niet beoordeeld" && r42.comments.includes("spelletjes.xyz") && r42.comments.includes("app") && r42.comments.includes("mailportaal"), `${r42.score}: ${r42.comments}`);

  console.log("15. #43: PRESENCE_OR_INTEREST met kosten buiten het land");
  check("#43 is Onvoldoende als 10% buiten het hoofdland valt, en noemt het land", t(43).score === "Onvoldoende" && t(43).comments.includes("10% (€400) buiten NL") && t(43).comments.includes("BE €400"), `${t(43).score}: ${t(43).comments}`);

  console.log("16. #36: een mislukte plaatsingenbron is geen 'geen plaatsingscijfers'");
  // Jury LeatherFurniture: "In context.bronnen staat bij videoPlaatsingen: 'mislukt: canceling statement due to statement
  // timeout' ... #36 zegt 'geen plaatsingscijfers'."
  const tf = await tuinvuur({ plaatsingenFalen: true });
  const f36 = tf(36);
  check("#36 staat op Niet beoordeeld met de bronfout", f36.score === "Niet beoordeeld" && f36.comments.includes("bron mislukt: plaatsingen per maand") && f36.comments.includes("statement timeout") && !f36.comments.includes("geen plaatsingscijfers"), `${f36.score}: ${f36.comments}`);

  console.log(`\n${passed} geslaagd, ${failed} gefaald`);
  process.exit(failed > 0 ? 1 : 0);
}

main().catch((e) => { console.error(e); process.exit(1); });
