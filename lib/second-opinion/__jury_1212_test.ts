// De Second Opinion na de jury van 12 december 2026 (5,5/10 op een Amerikaans meubelaccount dat vooral telefonisch
// verkoopt). Geen netwerk, geen database (FakeSupabase), geen model. Draaien:
//   tsx --tsconfig ./tsconfig.json lib/second-opinion/__jury_1212_test.ts
//
// WAAROM DEZE TEST BESTAAT
//
// De jury vond vier oordelen die een kenner van het account direct onderuithaalt (PMax "Goed" zonder PMax, "bewezen
// verlies" voor campagnes met verkoopwinst, een secundair gezette belactie die "kapot" heette, segmentatie "Goed" tegen
// de eigen regel) en een verbeterlijst van acht punten. Elk blok hieronder speelt er een na op VERZONNEN data in de vorm
// van dat account ("Bankwerk.com": chats als conversie, een offline import van telefonische verkopen die alleen juli
// t/m oktober telt, een GA4-belactie die in februari uit de kolom ging maar als secundaire actie doortelt, een
// CRM-import die nooit iets aanleverde). Elk blok faalt op de code van vóór deze reparatie (commit 43dceca); het citaat
// uit het juryrapport staat erbij.

import { FakeSupabase } from "../decision/__fake_supabase";
import { runSecondOpinionAudit } from "./evaluator";

let passed = 0, failed = 0;
const check = (name: string, cond: boolean, detail = "") => {
  if (cond) { passed++; console.log(`  ok  ${name}`); }
  else { failed++; console.log(`  FAIL  ${name}  ${detail}`); }
};

global.fetch = (async () => { throw new Error("geen netwerk in deze test"); }) as unknown as typeof fetch;

const KLANT = "gads-9990001212";
const VANDAAG = "2026-12-12";
const NOV = "2026-11-01";

/** "2024-12-01" t/m "2026-11-01". */
const MAANDEN = Array.from({ length: 24 }, (_, i) => {
  const d = new Date(Date.UTC(2024, 11 + i, 1));
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}-01`;
});
const LAATSTE12 = MAANDEN.slice(12);

const TOF = "Zoek | Banken TOF";
const BOF = "Zoek | Banken BOF";
const KLEIN = "Zoek | Klein";
const SHOP = "Shopping | Alles";
const RM2 = "Remarketing 2";
const RM_OUD = "Remarketing";

const ACTIES = [
  { conversion_action_id: "1", name: "Chat", category: "CONTACT", status: "ENABLED", type: "WEBPAGE", origin: "WEBSITE", primary_for_goal: true, include_in_conversions_metric: true },
  { conversion_action_id: "2", name: "Telefoonverkoop", category: "PURCHASE", status: "ENABLED", type: "UPLOAD_CLICKS", origin: "WEBSITE", primary_for_goal: true, include_in_conversions_metric: true },
  // In februari 2026 uit de conversiekolom gehaald; telt daarna door als secundaire conversie (all_conversions).
  { conversion_action_id: "3", name: "Bel GA4", category: "PHONE_CALL_LEAD", status: "ENABLED", type: "GOOGLE_ANALYTICS_4_CUSTOM", origin: "WEBSITE", primary_for_goal: false, include_in_conversions_metric: false },
  // Ingeschakeld, maar de import leverde in 24 maanden nooit iets aan.
  { conversion_action_id: "4", name: "CRM Verkoop", category: "PURCHASE", status: "ENABLED", type: "UPLOAD_CALLS", origin: "WEBSITE", primary_for_goal: false, include_in_conversions_metric: false },
  { conversion_action_id: "5", name: "Lokaal - route", category: "GET_DIRECTIONS", status: "ENABLED", type: "GOOGLE_HOSTED", origin: "GOOGLE_HOSTED", primary_for_goal: false, include_in_conversions_metric: false },
];

/** Per maand: [actie-id, campagne, conversies, waarde, all_conversions]. */
function actieRijen(maand: string, o: Opties): Array<[string, string, number, number, number]> {
  const r: Array<[string, string, number, number, number]> = [
    ["1", TOF, 10, 0, 10], ["1", BOF, maand === NOV ? 1 : 5, 0, maand === NOV ? 1 : 5], ["1", SHOP, 20, 0, 20], ["1", KLEIN, 3, 0, 3],
  ];
  // De belactie telde in de kolom t/m januari 2026; daarna 0 in de kolom, wel 32 secundair per maand.
  r.push(["3", TOF, maand <= "2026-01-01" ? 30 : 0, 0, maand <= "2026-01-01" ? 30 : 32]);
  // De telefonische verkopen: alleen juli t/m oktober 2026 (november leeg).
  if (o.metVerkoop && maand >= "2026-07-01" && (maand <= "2026-10-01" || o.verkoopInNov)) r.push(["2", TOF, 3, 7500, 3], ["2", BOF, 1, 2700, 1]);
  // De verkoopactie levert de waarde, telt in de kolom t/m februari 2026 en is daarna uit de kolom gehaald: secundair
  // telt hij door (all_conversions), zonder waarde in de kolom.
  if (o.verkoopUitKolom) r.push(["2", TOF, maand <= "2026-02-01" ? 4 : 0, maand <= "2026-02-01" ? 10000 : 0, 4]);
  return r;
}

/** metVerkoop: de import van telefonische verkopen bestaat; verkoopInNov: hij leverde ook november aan (geen stop). */
interface Opties { metVerkoop: boolean; verkoopInNov?: boolean; verkoopUitKolom?: boolean }

const kosten = { [TOF]: 5000, [BOF]: 3000, [SHOP]: 4000, [KLEIN]: 700 } as Record<string, number>;

function zaai(sb: FakeSupabase, o: Opties) {
  sb.seed("accounts", [{ client_id: KLANT, name: "Bankwerk.com", source: "google-ads", external_id: "9990001212", agency_id: null, currency: "USD" }]);
  const rmKosten = (m: string) => (m >= "2025-12-01" && m <= "2026-08-01" ? 1000 : 0) + (m >= "2026-08-01" ? 800 : 0);
  sb.seed("ads_account_monthly", [...MAANDEN, "2026-12-01"].map((month) => {
    const r = month === "2026-12-01" ? [] : actieRijen(month, o);
    const k = month === "2026-12-01" ? 3000 : 12700 + rmKosten(month);
    return { client_id: KLANT, month, cost: k, conversions: r.reduce((s, x) => s + x[2], 0), conversions_value: r.reduce((s, x) => s + x[3], 0) };
  }));
  sb.seed("ads_conversion_actions", ACTIES.filter((a) => o.metVerkoop || (a.conversion_action_id !== "2" && a.conversion_action_id !== "4")).map((a) => ({ client_id: KLANT, ...a })));
  sb.seed("ads_conversion_action_monthly", MAANDEN.flatMap((month) => actieRijen(month, o).map(([id, campaign_name, conversions, conversions_value, all_conversions]) => ({
    client_id: KLANT, month, campaign_id: campaign_name, campaign_name, conversion_action_id: id, conversion_action_name: ACTIES.find((a) => a.conversion_action_id === id)!.name, conversions, conversions_value, all_conversions,
  }))));
  const camp = (campaign_name: string, campaign_type: string, bidding_strategy: string, extra: Record<string, unknown> = {}) => ({
    client_id: KLANT, campaign_id: campaign_name, campaign_name, campaign_type, bidding_strategy, bidding_strategy_target: 0, budget_amount: 100, serving_status: "SERVING",
    primary_status: "ELIGIBLE", primary_status_reasons: null, geo_target_positive: "PRESENCE", geo_target_negative: "PRESENCE", ...extra,
  });
  // Geen PMax in de metadata: de PMax-campagnes zijn verwijderd. De oude remarketing ook.
  sb.seed("ads_campaign_metadata", [
    camp(TOF, "SEARCH", "MANUAL_CPC"), camp(BOF, "SEARCH", "MANUAL_CPC"), camp(KLEIN, "SEARCH", "MANUAL_CPC"),
    camp(SHOP, "SHOPPING", "MANUAL_CPC", { shopping_merchant_id: "555", shopping_priority: 0 }),
    camp(RM2, "DEMAND_GEN", "MAXIMIZE_CONVERSIONS"),
  ]);
  // Campagnecijfers over twaalf maanden (ook de oude remarketing, Display, december t/m augustus).
  const hist: Record<string, unknown>[] = [];
  for (const month of LAATSTE12) {
    const r = actieRijen(month, o);
    for (const c of [TOF, BOF, SHOP, KLEIN]) {
      const rc = r.filter((x) => x[1] === c);
      hist.push({ client_id: KLANT, month, campaign_id: c, campaign_name: c, campaign_type: c === SHOP ? "SHOPPING" : "SEARCH", cost: kosten[c], conversions: rc.reduce((s, x) => s + x[2], 0), conversions_value: rc.reduce((s, x) => s + x[3], 0) });
    }
    if (month <= "2026-08-01") hist.push({ client_id: KLANT, month, campaign_id: RM_OUD, campaign_name: RM_OUD, campaign_type: "DISPLAY", cost: 1000, conversions: 12, conversions_value: 0 });
    if (month >= "2026-08-01") hist.push({ client_id: KLANT, month, campaign_id: RM2, campaign_name: RM2, campaign_type: "DEMAND_GEN", cost: 800, conversions: month === "2026-08-01" ? 2 : 0, conversions_value: 0 });
  }
  sb.seed("ads_campaign_monthly", hist);
  sb.seed("ads_campaign_impression_share", [[TOF, 0.6], [BOF, 0.5], [KLEIN, 0.3]].map(([campaign_name, search_budget_lost_is]) => ({ client_id: KLANT, month: NOV, campaign_name, search_budget_lost_is, search_rank_lost_is: 0.1, daily_budget: 100 })));
  // Zoekwoorden met verkeer in november: 12 over 6 groepen. De inventaris: 3 groepen met elk 40 actieve zoekwoorden
  // (30 met QS 3), plus gepauzeerde.
  sb.seed("ads_keyword_performance_monthly", Array.from({ length: 12 }, (_, i) => ({
    client_id: KLANT, month: NOV, keyword_text: `bank ${i}`, match_type: "EXACT", campaign_name: TOF, ad_group_name: `groep ${i % 6}`, impressions: 100, clicks: 5, cost: 50, conversions: 0, quality_score: 8,
  })));
  sb.seed("ads_keyword_inventaris", [
    ...Array.from({ length: 120 }, (_, i) => ({ client_id: KLANT, campaign_name: TOF, campaign_status: "ENABLED", ad_group_id: `g${i % 3}`, ad_group_status: "ENABLED", keyword_id: `k${i}`, keyword_text: `bank ${i}`, match_type: i % 2 ? "PHRASE" : "EXACT", status: "ENABLED", quality_score: i < 30 ? 3 : 8 })),
    ...Array.from({ length: 50 }, (_, i) => ({ client_id: KLANT, campaign_name: TOF, campaign_status: "ENABLED", ad_group_id: `p${i}`, ad_group_status: "PAUSED", keyword_id: `q${i}`, keyword_text: `oud ${i}`, match_type: "BROAD", status: "ENABLED", quality_score: null })),
  ]);
  // Zoektermen november: de CPA binnen het rapport (US$2.250) is ruim drie keer die van de Search-campagnes (US$800).
  sb.seed("ads_search_terms_monthly", [
    { search_term: "leren bank kopen", campaign_name: TOF, clicks: 100, cost: 2000, conversions: 2 },
    { search_term: "gratis bank ophalen", campaign_name: BOF, clicks: 120, cost: 2500, conversions: 0 },
  ].map((t, i) => ({ id: i + 1, client_id: KLANT, month: NOV, conversions_value: 0, ...t })));
  // Producten: CPA binnen de productcijfers US$500, die van de Shopping-campagnes US$200.
  sb.seed("ads_product_performance_monthly", Array.from({ length: 40 }, (_, i) => ({ id: i + 1, client_id: KLANT, month: NOV, campaign_name: SHOP, campaign_type: "SHOPPING", product_id: `p${i}`, product_title: `Bank ${i}`, cost: 50, conversions: i < 4 ? 1 : 0, roas: 0 })));
  // Merchant Center: 60 van de 100 producten in geen enkele campagne, met een fout; geen custom labels.
  sb.seed("ads_shopping_products", Array.from({ length: 100 }, (_, i) => ({
    client_id: KLANT, item_id: `p${i}`, status: i < 60 ? "NOT_ELIGIBLE" : "ELIGIBLE", issues: i < 60 ? "landing_page_error,not_eligible_in_any_campaign" : null, issue_severity: i < 60 ? "ERROR" : null,
    custom_label_0: null, custom_label_1: null, custom_label_2: null, custom_label_3: null, custom_label_4: null,
  })));
  // Uitsluitingen: één lijst van 50 woorden aan drie campagnes (150 koppelingen); 5 losse op TOF, en 10 op een
  // verwijderde campagne die niet meer meetelt.
  sb.seed("ads_negative_keywords", [
    ...[SHOP, TOF, BOF].flatMap((campaign_name) => Array.from({ length: 50 }, (_, i) => ({ client_id: KLANT, level: "shared_set", campaign_name, list_name: "Algemeen", keyword_text: `woord ${i}`, match_type: "PHRASE" }))),
    ...Array.from({ length: 5 }, (_, i) => ({ client_id: KLANT, level: "campaign", campaign_name: TOF, list_name: null, keyword_text: `los ${i}`, match_type: "EXACT" })),
    ...Array.from({ length: 10 }, (_, i) => ({ client_id: KLANT, level: "campaign", campaign_name: "Oud | Verwijderd", list_name: null, keyword_text: `oud ${i}`, match_type: "EXACT" })),
  ]);
  // PMax-netwerkrijen van een PMax die er niet meer is (juni 2025).
  sb.seed("ads_pmax_network_breakdown", [
    { client_id: KLANT, month: "2025-06-01", asset_group_name: "AG", network_type: "SEARCH", cost: 900, conversions: 2, conversions_value: 0 },
    { client_id: KLANT, month: "2025-06-01", asset_group_name: "AG", network_type: "YOUTUBE", cost: 100, conversions: 0, conversions_value: 0 },
  ]);
  // Doelgroepen en plaatsingen van de huidige remarketing.
  sb.seed("ads_audience_performance_monthly", ["2026-09-01", "2026-10-01", NOV].flatMap((month) => ["Bezoekers 30d", "Winkelwagen 7d", "Klanten 180d", "Productpagina 14d"].map((audience_name, i) => ({
    client_id: KLANT, month, campaign_name: RM2, audience_name, audience_type: "REMARKETING", cost: 100 + i * 20, conversions: 0,
  }))));
  sb.seed("ads_video_placements", [
    { client_id: KLANT, month: "2026-10-01", campaign_name: RM2, placement: "weerapp.example", display_name: "weerapp.example", cost: 90, conversions: 0 },
    { client_id: KLANT, month: NOV, campaign_name: RM2, placement: "weerapp.example", display_name: "weerapp.example", cost: 60, conversions: 0 },
    { client_id: KLANT, month: NOV, campaign_name: RM2, placement: "nieuws.example", display_name: "nieuws.example", cost: 80, conversions: 1 },
  ]);
  sb.seed("ads_geo_performance_monthly", [{ client_id: KLANT, month: NOV, country_code: "US", cost: 13500 }]);
}

/**
 * De functie van migratie 133 (uitsluitingen_inventaris) op de gezaaide rijen: per niveau en matchtype, uniek los, uniek
 * in lijsten en het aantal lijsten, alleen in de opgegeven campagnes.
 */
function metUitsluitingenFunctie(sb: FakeSupabase) {
  const orig = sb.rpc.bind(sb);
  (sb as unknown as { rpc: (n: string, a?: Record<string, unknown>) => Promise<unknown> }).rpc = async (naam, args) => {
    if (naam !== "uitsluitingen_inventaris") return orig(naam, args);
    const campagnes = new Set((args?.p_campagnes as string[]) ?? []);
    const n = (sb.tables.ads_negative_keywords ?? []).filter((r) => r.client_id === args?.p_client_id && campagnes.has(String(r.campaign_name)));
    const per = new Map<string, number>();
    for (const r of n) per.set(`${r.level}|${r.match_type}`, (per.get(`${r.level}|${r.match_type}`) ?? 0) + 1);
    const rijen: Array<{ soort: string; niveau: string | null; match_type: string | null; aantal: number }> = [...per].map(([k, aantal]) => ({ soort: "rijen", niveau: k.split("|")[0], match_type: k.split("|")[1], aantal }));
    const los = n.filter((r) => r.level !== "shared_set");
    const lijst = n.filter((r) => r.level === "shared_set");
    rijen.push(
      { soort: "uniek_los", niveau: null, match_type: null, aantal: new Set(los.map((r) => `${r.keyword_text}|${r.match_type}`)).size },
      { soort: "uniek_lijsten", niveau: null, match_type: null, aantal: new Set(lijst.map((r) => `${r.list_name}|${r.keyword_text}|${r.match_type}`)).size },
      { soort: "lijsten", niveau: null, match_type: null, aantal: new Set(lijst.map((r) => r.list_name)).size },
      { soort: "los_ook_in_lijst", niveau: null, match_type: null, aantal: 0 },
      { soort: "conflict_na_te_kijken", niveau: null, match_type: null, aantal: 0 },
    );
    return { data: rijen, error: null };
  };
}

async function run(o: Opties, aanpas?: (sb: FakeSupabase) => void) {
  const sb = new FakeSupabase();
  zaai(sb, o);
  aanpas?.(sb);
  metUitsluitingenFunctie(sb);
  // Het eind van het Auto-Apply-venster: wat de audit als `lte("change_datetime", ...)` vraagt.
  const lteWijzigingen: string[] = [];
  const origFrom = sb.from.bind(sb);
  (sb as unknown as { from: (t: string) => unknown }).from = (t: string) => {
    const b = origFrom(t) as { lte: (c: string, v: unknown) => unknown };
    if (t === "ads_change_history") {
      const echt = b.lte.bind(b);
      b.lte = (c: string, v: unknown) => { if (c === "change_datetime") lteWijzigingen.push(String(v)); return echt(c, v); };
    }
    return b;
  };
  const result = await runSecondOpinionAudit(sb as never, KLANT, "full", undefined, { vandaag: VANDAAG, koppeling: null });
  const rij = (id: number) => result.rows.find((r) => r.templateId === id)!;
  return { result, rij, lteWijzigingen };
}

const datumNL = (iso: string) => new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Amsterdam", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date(iso));

async function main() {
  const { result, rij, lteWijzigingen } = await run({ metVerkoop: true });
  const ctx = result.context!;

  console.log("1. PMax: alleen de venstermaand, en de verdeling getoetst");
  // Jury: "#46: PMAX 'Goed' zonder PMax. evaluator.ts:629 leest ads_pmax_network_breakdown zonder filter op maand."
  check("#46 zonder PMax en zonder rijen in de venstermaand: Niet van toepassing", rij(46).score === "Niet van toepassing", `${rij(46).score}: ${rij(46).comments}`);
  check("#46 zegt nergens 'proportioneel verdeeld'", !/proportioneel/.test(rij(46).comments), rij(46).comments);

  console.log("2. #12: geen 'bewezen verlies' en geen 'rendabel' zonder complete verkoopwaarde");
  // Jury: "'bewezen verlies' voor [twee zoekcampagnes] ... waardeCompleet zet alleen de ROAS uit. Het verlieslabel blijft staan."
  const r12 = rij(12).comments;
  check("#12 noemt geen bewezen verlies", !r12.includes("bewezen verlies"), r12);
  check("#12 noemt niets 'rendabel genoeg'", !r12.includes("Rendabel genoeg"), r12);
  check("#12 geeft de verkoopwaarde per campagne uit de maanden met meting", r12.includes("in de maanden met meting (jul 2026 t/m okt 2026)") && r12.includes(`${TOF}: US$30.000 verkoopwaarde op US$20.000 kosten`), r12);
  check("#12 geeft geen bedrag voor de top 5", rij(12).geldwaarde == null, String(rij(12).geldwaarde));
  // Jury: "'rendabel' (:1176) krijgt geen eis voor volume: [een campagne met een handvol leads] heet 'rendabel genoeg voor meer budget'."
  const lead = await run({ metVerkoop: false });
  const l12 = lead.rij(12).comments;
  check("leadaccount: een campagne met 3 leads en kosten onder 3x de CPA is niet 'rendabel genoeg'", !new RegExp(`Rendabel genoeg voor meer budget:[^.]*${KLEIN.replace(/[|]/g, "\\|")}`).test(l12), l12);

  // Na de jury kwam november van de import alsnog binnen (een SELECT op de echte data, 16 december): dan is de waarde
  // compleet, maar de kolom telt nog steeds vooral leads, en kreeg dezelfde campagne weer "bewezen verlies" op de lead-CPA.
  const compleet = await run({ metVerkoop: true, verkoopInNov: true });
  const c12 = compleet.rij(12).comments;
  // Jury 17 december 2026: met de verkoopactie IN de kolom en een complete verkoopwaarde wordt de verkoop-ROAS beoordeeld (niet
  // meer "niet te beoordelen"); op de lead-CPA nog steeds geen verlies.
  check("gemengd account met complete verkoopwaarde: nog steeds geen 'bewezen verlies' op de lead-CPA", !c12.includes("bewezen verlies") && c12.includes("Beoordeeld op de verkopen, niet op de CPA per lead"), c12);
  check("en wel de verkoopwaarde per campagne (jul t/m nov)", c12.includes("in de maanden met meting (jul 2026 t/m nov 2026)") && c12.includes(`${BOF}: US$13.500 verkoopwaarde op US$15.000 kosten`), c12);

  console.log("3. Een actie die uit de kolom is gehaald, is niet kapot; acties die nooit telden apart");
  // Jury: "[de GA4-belactie] 'telt niets meer sinds februari 2026'. De actie is in februari uit de conversiekolom gehaald.
  // Daarna bleef all_conversions [elke maand doortellen]."
  check("#10 noemt 'Bel GA4' niet als stop", !/'Bel GA4'[^;.]*telt niets meer/.test(rij(10).comments), rij(10).comments);
  check("#10 zegt dat 'Bel GA4' uit de kolom is gehaald en secundair doortelt", /'Bel GA4'[^;]*uit de conversiekolom gehaald en telt nog als secundaire conversie/.test(rij(10).comments), rij(10).comments);
  check("#50 noemt 'Bel GA4' niet als meetbreuk", !/Meetbreuk[^.]*'Bel GA4'/.test(rij(50).comments), rij(50).comments);
  // Jury: "Ingeschakelde acties die in 24 maanden nooit iets telden: [imports van een belkoppeling en een CRM] ... Het advies 'activeer de import' ontbreekt."
  check("#10 noemt de import die nooit iets aanleverde", rij(10).comments.includes("nooit één conversie") && rij(10).comments.includes("CRM Verkoop") && rij(10).comments.includes("activeer"), rij(10).comments);
  check("#10 noemt de lokale actie van Google daar niet", !/nooit één conversie[^.]*Lokaal/.test(rij(10).comments), rij(10).comments);

  console.log("4. Structuur en QS uit de inventaris");
  // Jury: "#13, #14, #19: de zoekwoorden met verkeer gelezen als de inventaris ... [ruim 30] per groep. De regel >30 ->
  // Onvoldoende wordt zo nooit geraakt."
  check("#13 telt de 120 actieve zoekwoorden uit de inventaris, niet de 12 met verkeer", rij(13).comments.startsWith("120 actieve zoekwoorden"), rij(13).comments);
  check("#14: 120 over 3 groepen (40 per groep) is Onvoldoende", rij(14).score === "Onvoldoende" && rij(14).comments.includes("over 3 advertentiegroepen (gem. 40 per groep)"), `${rij(14).score}: ${rij(14).comments}`);
  check("#14 zegt welke telling het is", rij(14).comments.includes("inventaris") && rij(14).comments.includes("Met verkeer in november 2026: 12 zoekwoorden"), rij(14).comments);
  check("#19 noemt de lage QS uit de inventaris", rij(19).comments.includes("waarvan 30 onder 5"), rij(19).comments);

  console.log("5. De feed: Merchant Center-producten");
  // Jury: "[ruim de helft van de] producten NOT_ELIGIBLE ... Toch staat #29 op 'Niet beoordeeld' en #44 op 'Goed'."
  check("#29 ziet 60 van de 100 producten in geen enkele campagne", rij(29).score === "Onvoldoende" && rij(29).comments.includes("60 van de 100 producten"), `${rij(29).score}: ${rij(29).comments}`);
  check("#29 wijst de feedfout aan", rij(29).comments.includes("landing_page_error"), rij(29).comments);
  check("#44 is niet 'Goed' met 60% van de producten in de fout en zonder custom labels", rij(44).score === "Voldoende" && rij(44).comments.includes("Feed: 0 van de 100 producten met een feedfout") && rij(44).comments.includes("geen enkel product met een custom label"), `${rij(44).score}: ${rij(44).comments}`);

  console.log("6. Uitsluitingen uniek en alleen in actieve campagnes");
  // Jury: "[de] 'via lijsten' zijn koppelingen van lijst maal campagne ... [bijna drie keer zoveel] campagnes [als er] bestaan."
  const r18 = rij(18).comments;
  check("#18 telt de lijstwoorden uniek, met de koppelingen apart", r18.includes("50 unieke termen in 1 uitsluitingslijst(en) (150 koppelingen van lijst maal campagne)"), r18);
  check("#18 telt de losse uitsluitingen van de verwijderde campagne niet mee", r18.includes("5 unieke losse uitsluitingen (5 op campagne-") && !r18.includes("15 op campagne"), r18);
  check("#18 heet de koppelingen geen 'via uitsluitingslijsten'", !r18.includes("via uitsluitingslijsten"), r18);

  console.log("7. Eén CPA per type, uit de campagnecijfers");
  // Jury: "#30 [en] #33 noemen [twee verschillende bedragen]. #18 noemt voor Search [een CPA ver boven de werkelijke]."
  // Search in november: (5.000 + 3.000 + 700) / (10 + 1 + 3) = US$621. Shopping: 4.000 / 20 = US$200.
  check("#18: de drempel op de CPA van de Search-campagnes (US$621), niet die van het zoektermrapport", /drempel US\$1\.862: 3x de CPA van het type \(US\$621\) uit de campagnecijfers/.test(r18), r18);
  check("#18: met die lat is 'gratis bank ophalen' (US$2.500, 0 conversies) een kandidaat", r18.includes("1 term(en) zonder geregistreerde conversie met bewijs") && r18.includes("gratis bank ophalen"), r18);
  check("#33: de drempel als bedrag, op dezelfde CPA van het type (US$200)", rij(33).comments.includes("drempel US$599: 3x de CPA van het type (US$200)"), rij(33).comments);

  console.log("8. Remarketing in de tijd, doelgroepen, plaatsingen, locatieoptie, venster #41, bronnen");
  // Jury: "De breuk bij de overstap naar [de nieuwe remarketing]: de oude campagne haalde [ruim tien] conversies per maand, de nieuwe [hooguit twee]."
  check("#34 ziet de gestopte remarketing en de breuk", rij(34).comments.includes(`${RM_OUD} (gestopt)`) && rij(34).comments.includes("viel het resultaat weg"), rij(34).comments);
  // Jury: "Het budget per lijst (ads_audience_performance_monthly) ontbreekt."
  check("#35 leest de doelgroeplijsten met budget", rij(35).comments.includes("4 doelgroeplijst(en)") && rij(35).comments.includes("Klanten 180d"), `${rij(35).score}: ${rij(35).comments}`);
  check("#35 is geen 'Onvoldoende: slechts 1 remarketing campagne' bij vier lijsten", !rij(35).comments.includes("Slechts 1 remarketing campagne"), rij(35).comments);
  // Jury: "Plaatsingen zonder conversie staan in ads_video_placements, maar #36 zegt 'niet gesynchroniseerd'."
  check("#36 noemt de plaatsing zonder conversie met bedrag", rij(36).score !== "Niet beoordeeld" && rij(36).comments.includes("weerapp.example (US$150)") && !rij(36).comments.includes("nieuws.example"), `${rij(36).score}: ${rij(36).comments}`);
  // Jury: "PRESENCE voor #43 is ook zonder live-lezing uit ads_campaign_metadata te halen."
  check("#43 leest de locatieoptie uit de metadata", rij(43).score === "Goed" && rij(43).comments.includes("PRESENCE"), `${rij(43).score}: ${rij(43).comments}`);
  // Jury: "Het venster van #41 eindigt op 13 december, een dag na de run (evaluator.ts:582, T23:59:59Z)."
  check("#41: het venster eindigt op de dag van de run (Nederlandse tijd)", lteWijzigingen.length > 0 && lteWijzigingen.every((v) => datumNL(v) === VANDAAG), lteWijzigingen.join(", "));
  // Jury: "Bij #9-#12 staat client_settings.* als bron, terwijl er voor deze klant geen rij in client_settings staat."
  for (const id of [9, 10, 12]) check(`#${id} noemt geen client_settings als bron zonder rij`, !rij(id).evidenceSources.some((s) => s.startsWith("client_settings")), JSON.stringify(rij(id).evidenceSources));
  check("#9 noemt de tabel waar de conversieacties uit komen", rij(9).evidenceSources.includes("ads_conversion_actions"), JSON.stringify(rij(9).evidenceSources));
  check("#14 noemt de inventaris als bron", rij(14).evidenceSources.includes("ads_keyword_inventaris"), JSON.stringify(rij(14).evidenceSources));

  console.log("9. De kopregel: geen ROAS over twaalf maanden als feit bij een waarde die maar vier maanden gemeten is");
  // Jury: "'ROAS [onder 1], dekt de kosten niet' staat bovenaan, terwijl de waarde maar 4 van de 12 maanden gemeten is
  // ([en in die maanden ruim boven 1])."
  const kop = ctx.kopregel ?? "";
  check("de kopregel noemt dat de waarde alleen in jul t/m okt gemeten is", kop.includes("alleen gemeten in jul 2026 t/m okt 2026"), kop);
  check("de kopregel geeft de ROAS in de maanden met meting", kop.includes("mengt maanden met en zonder die meting; in jul 2026 t/m okt 2026"), kop);
  check("#50 zegt niet dat de waarde de kosten niet dekt", !rij(50).comments.includes("dekt de advertentiekosten") && rij(50).comments.includes("is over twaalf maanden niet te zeggen"), rij(50).comments);

  console.log("10. Review 16 december");
  // Review: "#44 telt 'not_eligible_in_any_campaign' als feedfout": die code is zelf ERROR, dus elk product in geen campagne
  // las als feedfout (551 tegen de 4 van #29).
  const feedEcht = await run({ metVerkoop: true }, (sb) => {
    sb.tables.ads_shopping_products = Array.from({ length: 100 }, (_, i) => ({
      client_id: KLANT, item_id: `p${i}`, status: i < 60 ? "NOT_ELIGIBLE" : "ELIGIBLE",
      // 50 alleen 'in geen campagne' (ERROR van die code zelf); 6 in geen campagne met nog een WARNING; 4 in een campagne
      // met een echte fout; de rest schoon. Wel custom labels.
      issues: i < 50 ? "not_eligible_in_any_campaign" : i < 56 ? "not_eligible_in_any_campaign,missing_gtin" : i < 60 ? "landing_page_error" : null,
      issue_severity: i < 60 ? "ERROR" : null,
      custom_label_0: "marge", custom_label_1: null, custom_label_2: null, custom_label_3: null, custom_label_4: null,
    }));
  });
  const f44 = feedEcht.rij(44).comments;
  check("R1 #44 telt alleen de echte feedfouten (4), niet de producten in geen campagne", f44.includes("Feed: 4 van de 100 producten met een feedfout") && f44.includes("landing_page_error 4x") && !f44.includes("not_eligible_in_any_campaign 5"), f44);
  check("R1 #44 noemt het andere issue van de producten in geen campagne zonder het een fout te noemen", f44.includes("hebben er 6 nog een ander issue (missing_gtin 6x), ernst per issue niet opgeslagen"), f44);
  const f29 = feedEcht.rij(29).comments;
  check("R1 #29 noemt een WARNING naast 'in geen campagne' geen feedfout", !f29.includes("ligt het aan de feed, niet aan het filter") && f29.includes("6 nog een ander issue") && f29.includes("wordt per issue niet opgeslagen"), f29);

  // Review: "#36 beoordeelt Display-campagnes op plaatsingsdata waarin Display niet zit."
  const metDisplay = await run({ metVerkoop: true }, (sb) => {
    sb.tables.ads_campaign_metadata.push({ ...sb.tables.ads_campaign_metadata.find((c) => c.campaign_name === RM2)!, campaign_id: "Display | Apps", campaign_name: "Display | Apps", campaign_type: "DISPLAY" });
    sb.tables.ads_campaign_monthly.push({ client_id: KLANT, month: NOV, campaign_id: "Display | Apps", campaign_name: "Display | Apps", campaign_type: "DISPLAY", cost: 5000, conversions: 0, conversions_value: 0 });
    sb.tables.ads_video_placements = sb.tables.ads_video_placements.filter((r) => r.placement !== "weerapp.example");
  });
  const d36 = metDisplay.rij(36);
  check("R2 #36 geeft geen 'Goed' als Display (zonder plaatsingscijfers) meedraait", d36.score === "Niet beoordeeld" && d36.comments.includes("Display | Apps") && d36.comments.includes("alleen voor Video en Demand Gen"), `${d36.score}: ${d36.comments}`);

  // Review: "#36 zet een bedrag over drie maanden in de top 5 ... en telt geld dubbel met #34."
  // Sinds de jury van 17 december 2026 zet #34 alleen een bedrag in de top 5 met bewijs; dan telt #36 het niet nog eens, en
  // anders wel (en noemt #36 #34 niet).
  // Beide takken apart (review 17 december 2026, punt 9: een of-of slaagde in elke tak).
  // Sinds de derde ronde (17 december 2026) toetst #34 ook over drie maanden: met 800 per maand en 0 conversies sinds
  // september is dat bewijs. Onder de drempel dus ook over drie maanden: september en oktober goedkoop.
  const rmGoedkoop = await run({ metVerkoop: true }, (sb) => {
    for (const r of sb.tables.ads_campaign_monthly) if (r.campaign_name === RM2 && (r.month === "2026-09-01" || r.month === "2026-10-01")) r.cost = 50;
  });
  check("R3a onder de bewijsdrempel: #34 zet geen bedrag, #36 wel (US$60) en noemt #34 niet", rmGoedkoop.rij(34).geldwaarde == null && rmGoedkoop.rij(36).geldwaarde === 60 && !rmGoedkoop.rij(36).comments.includes("#34"), `${rmGoedkoop.rij(36).geldwaarde} / ${rmGoedkoop.rij(34).geldwaarde}: ${rmGoedkoop.rij(36).comments}`);
  const rmDuur = await run({ metVerkoop: true }, (sb) => {
    for (const r of sb.tables.ads_campaign_monthly) if (r.campaign_name === RM2 && r.month === NOV) r.cost = 6000;
  });
  check("R3b boven de bewijsdrempel: #34 zet het bedrag, #36 telt het niet nog eens en verwijst naar #34", rmDuur.rij(34).geldwaarde != null && rmDuur.rij(36).geldwaarde == null && rmDuur.rij(36).comments.includes("#34"), `${rmDuur.rij(36).geldwaarde} / ${rmDuur.rij(34).geldwaarde}: ${rmDuur.rij(36).comments}`);
  const rmMetConversie = await run({ metVerkoop: true }, (sb) => {
    for (const r of sb.tables.ads_campaign_monthly) if (r.campaign_name === RM2 && r.month === NOV) r.conversions = 3;
    // Een plaatsing die alleen in september kosten had: kan intussen zijn uitgesloten.
    sb.tables.ads_video_placements.push({ client_id: KLANT, month: "2026-09-01", campaign_name: RM2, placement: "mail.example", display_name: "mail.example", cost: 150, conversions: 0 });
  });
  const m36 = rmMetConversie.rij(36);
  check("R4 #36: het bedrag in de top 5 is dat van de venstermaand (US$60), niet van drie maanden (US$150)", m36.geldwaarde === 60, `${m36.geldwaarde}: ${m36.comments}`);
  check("R4 #36 meldt een plaatsing zonder kosten in de venstermaand niet als 'niet uitgesloten'", !m36.comments.includes("mail.example"), m36.comments);

  // Review: "Een aankoopactie die de meeste waarde levert en uit de kolom wordt gehaald, verliest het voorbehoud bij ROAS en tekort."
  const uit = await run({ metVerkoop: false, verkoopUitKolom: true });
  const uKop = uit.result.context!.kopregel ?? "";
  check("R5 de kopregel zegt dat de waarde alleen in de kolom telde t/m feb", uKop.includes("alleen in de conversiekolom in dec 2025 t/m feb 2026") && uKop.includes("mengt maanden met en zonder die meting"), uKop);
  check("R5 #50 zegt niet dat de waarde de kosten niet dekt, en zet geen tekort in de top 5", !uit.rij(50).comments.includes("dekt de advertentiekosten") && uit.rij(50).geldwaarde == null, `${uit.rij(50).geldwaarde}: ${uit.rij(50).comments}`);
  // Review 17 december 2026, punt 7: een waarde die maar een deel van het venster gemeten is, is een signaal (Voldoende), geen
  // Onvoldoende; en "geen conversieactie die stopt" zegt erbij dat er wel een actie uit de kolom ging (anders tegenspraak).
  check("R5 #50: waarde alleen deels gemeten is Voldoende, geen Onvoldoende", uit.rij(50).score === "Voldoende", `${uit.rij(50).score}: ${uit.rij(50).comments}`);
  check("R5 #50 noemt bij 'geen actie die stopt' de actie die uit de kolom ging", uit.rij(50).comments.includes("Meting: geen conversieactie gevonden die stopt; wel een actie die uit de conversiekolom ging"), uit.rij(50).comments);

  console.log(`\n${passed} geslaagd, ${failed} gefaald`);
  process.exit(failed > 0 ? 1 : 0);
}

main().catch((e) => { console.error(e); process.exit(1); });
