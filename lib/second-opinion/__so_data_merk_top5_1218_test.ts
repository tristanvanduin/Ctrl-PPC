// De Second Opinion na de jury van 18 december 2026 (ronde 5, gemiddeld 6,0): de structurele punten naast de recente stand,
// het bieden en de website. Geen netwerk, geen database (FakeSupabase), geen model. Draaien:
//   tsx --tsconfig ./tsconfig.json lib/second-opinion/__so_data_merk_top5_1218_test.ts
//
// WAAROM DEZE TEST BESTAAT
//
// De jury vond op drie echte accounts: een lege top 5 (alleen bewezen verspilling telde); een merkvariant met een spelfout die
// niet als merk telde (en zo een PMax-campagne "zonder merk" op ~4x in plaats van ~2,6x); feedmerken en een tikfout van een
// feedmerk als generieke zoekterm; een brede zoekcampagne die meer uitgaf aan de termen van een andere campagne dan die
// campagne zelf, met "zo is broad match bedoeld"; dezelfde zoektermen in Search en PMax zonder één zin in #27; de
// uitsluitingen op PMax ongelezen (bron "leeg"); de doelgroeplijsten ongelezen (#35 "Niet beoordeeld"); verwijderde
// Auto-Apply-uitsluitingen alleen in #41; micro-acties zonder waarde die "de biedingen sturen" bij bieden op waarde; een
// GA4-verhouding als dekking gelezen in plaats van tegen de eigen norm; heropgestarte campagnes als "nieuw"; een herbouw van
// PMax per merk die niet als herstart telde; een splitsing als "budget al verlaagd"; een pin-noemer op de assetrijen; "1%"
// zelden vertoond bij 63%; een Catch-opzet zonder voor/na; budgetten die heen en weer gingen zonder toets.
//
// LES UIT DE VORIGE RONDE: drie reparaties schoten door. Elke toets hier heeft daarom ook het TEGENVOORBEELD: wat niet mag
// veranderen (een kort merk telt nooit als variant, een product zonder feedwoord ook niet; bieden op CONVERSIES met micro-acties
// blijft Onvoldoende; een budget dat alleen omhoog ging is niet "heen en weer"; een nieuwe campagne met een ander voorvoegsel
// is geen splitsing; een GA4-gat onder de eigen norm blijft een gat). Alles is VERZONNEN ("Kopkuip", "Vuurmerk", "Slofo");
// geen cijfers, namen of domeinen van een echte klant.

import { FakeSupabase } from "../decision/__fake_supabase";
import * as kansen from "./kansen";
import * as toetsen from "./echte-toetsen";
import * as zoektermen from "./zoektermen";
import * as typen from "./types";
import { runSecondOpinionAudit } from "./evaluator";
import type { AuditRowResult } from "./types";

let passed = 0, failed = 0;
const check = (name: string, cond: boolean, detail = "") => {
  if (cond) { passed++; console.log(`  ok  ${name}`); }
  else { failed++; console.log(`  FAIL  ${name}  ${detail.slice(0, 1500)}`); }
};
/** Een functie uit een module die op de basis nog niet bestaat: dan faalt de toets, in plaats van dat het bestand niet laadt. */
const fn = <T>(mod: unknown, naam: string): T | null => (typeof (mod as Record<string, unknown>)[naam] === "function" ? (mod as Record<string, T>)[naam] : null);

global.fetch = (async () => { throw new Error("geen netwerk in deze test"); }) as unknown as typeof fetch;

const VANDAAG = "2026-12-18";
const MAANDEN = Array.from({ length: 24 }, (_, i) => {
  const d = new Date(Date.UTC(2024, 11 + i, 1));
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}-01`;
});
const NOV = "2026-11-01";

// ── 1. #20: de pin-noemer ──

function blokPins() {
  console.log("1. #20 vastpinnen: de noemer is het aantal koppen in de advertentie");
  const koppen15 = JSON.stringify(Array.from({ length: 15 }, (_, i) => `Kop ${i + 1}`));
  const koppen4 = JSON.stringify(["A", "B", "C", "D"]);
  const q = toetsen.rsaKwaliteit(
    [{ ad_id: "1", impressions: 800, headlines: koppen15 }, { ad_id: "2", impressions: 600, headlines: koppen4 }, { ad_id: "3", impressions: 40, headlines: koppen4 }],
    [],
    [
      // Advertentie 1: twee assetrijen met vertoningen, één vast op positie 1 (jury: telde als "de helft vast").
      { ad_id: "1", field_type: "HEADLINE", pinned_field: "HEADLINE_1" }, { ad_id: "1", field_type: "HEADLINE", pinned_field: null },
      // Advertentie 2 (tegenvoorbeeld): vier koppen, twee vast: dat IS de helft.
      { ad_id: "2", field_type: "HEADLINE", pinned_field: "HEADLINE_1" }, { ad_id: "2", field_type: "HEADLINE", pinned_field: "HEADLINE_2" },
      { ad_id: "2", field_type: "HEADLINE", pinned_field: null }, { ad_id: "2", field_type: "HEADLINE", pinned_field: null },
      // Advertentie 3: alles vast, maar 40 vertoningen: te weinig om de rotatie te beoordelen.
      { ad_id: "3", field_type: "HEADLINE", pinned_field: "HEADLINE_1" }, { ad_id: "3", field_type: "HEADLINE", pinned_field: "HEADLINE_2" },
    ],
  ) as ReturnType<typeof toetsen.rsaKwaliteit> & { alleenPositie1?: number };
  check("P1 een RSA met 15 koppen en 1 vast is niet zwaar gepind; 2 van 4 wel; onder 100 vertoningen niet", q.zwaarGepind === 1, JSON.stringify(q));
  check("P2 pins alleen op positie 1 worden apart geteld (gangbaar)", q.alleenPositie1 === 1, JSON.stringify(q));
}

// ── 2. Merk en zoektermen ──

function blokMerk() {
  console.log("2. Merkvarianten, feedmerken, vreemde termen, Search en PMax");
  const categorieWoorden = fn<(p: Array<{ title: string }>, m: string[]) => Set<string>>(kansen, "categorieWoorden");
  const cat = categorieWoorden ? categorieWoorden([
    { title: "Kopkuip Drinkfles 1L - Zwart" }, { title: "Kopkuip Drinkfles 600ml - Blauw" }, { title: "Kopkuip Lunchbox Groot" }, { title: "Kopkuip Lunchbox Klein - Zwart" },
  ], ["kopkuip"]) : new Set<string>();
  const isMerk = kansen.isMerkterm as unknown as (t: string, m: string[], b?: Set<string>, c?: Set<string>) => boolean;
  check("M1 een spelvariant met een productsoort uit de eigen feed telt als merk ('kopkiup drinkfles')", isMerk("kopkiup drinkfles", ["kopkuip"], new Set(), cat), [...cat].join(","));
  check("M2 ook in meervoud en met een verwisselde letter ('kopkuyp lunchboxs')", isMerk("kopkuyp lunchboxs", ["kopkuip"], new Set(), cat));
  check("M3 TEGENVOORBEELD: een spelvariant zonder productsoort uit de feed is geen merk ('kopkiup slippers')", !isMerk("kopkiup slippers", ["kopkuip"], new Set(), cat));
  check("M4 TEGENVOORBEELD: een kleur uit de feed telt niet als productsoort ('kopkiup zwart')", !isMerk("kopkiup zwart", ["kopkuip"], new Set(), cat));
  check("M5 TEGENVOORBEELD: een kort merk krijgt geen varianten ('fan drinkfles' bij merk 'fun')", !isMerk("fan drinkfles", ["fun"], new Set(), new Set(["drinkfles"])));
  check("M6 TEGENVOORBEELD (17c): een beschrijvend merk telt alleen met het domein, ook geen variant", !isMerk("teak tuinmeubels", ["tuinmeubelen"], new Set(["tuinmeubelen"]), new Set(["teak"])));

  const isFeed = fn<(w: string[], m: Set<string>) => boolean>(zoektermen, "isFeedMerkTerm");
  const feed = new Set(["slofo", "omnira"]);
  check("F1 een feedmerk in de term is geen generieke term ('slofo bank')", !!isFeed && isFeed(["slofo", "bank"], feed));
  check("F2 een tikfout van een feedmerk ook niet ('omnir leren bank')", !!isFeed && isFeed(["omnir", "leren", "bank"], feed));
  check("F3 TEGENVOORBEELD: een gewone term blijft generiek ('leren hoekbank')", !!isFeed && !isFeed(["leren", "hoekbank"], feed));
  const soort = zoektermen.soortZoekterm as unknown as (t: string, c: string, m: Set<string>, f?: Set<string>) => string;
  check("F4 soortZoekterm: 'slofo bank' in een campagne zonder dat woord is geen 'overig' meer", soort("slofo bank", "Zoek | Banken", new Set(), feed) !== "overig");

  const vreemd = fn<typeof toetsen.vreemdeTermen>(toetsen, "vreemdeTermen");
  const termen = [
    { search_term: "vuurmerk tafel", campaign_name: "Zoek | Beton", cost: 400 },
    { search_term: "vuurmerk gas tafel", campaign_name: "Zoek | Beton", cost: 300 },
    { search_term: "betonnen vuurtafel", campaign_name: "Zoek | Beton", cost: 2000 },
    { search_term: "vuurmerk tafel", campaign_name: "Zoek | Vuurmerk Tafels", cost: 350 },
  ];
  const thema = (n: string) => zoektermen.themaWoorden(n);
  const v = vreemd ? vreemd(termen, new Set(["Zoek | Beton"]), ["Zoek | Beton", "Zoek | Vuurmerk Tafels"], new Set(["vuurmerk"]), thema) : [];
  check("V1 een brede campagne die de merktermen van een andere campagne koopt (meer dan die campagne zelf), met beide bedragen", v.length === 1 && v[0].kosten === 700 && v[0].eigenaarKosten === 350 && v[0].woord === "vuurmerk", JSON.stringify(v));
  const v2 = vreemd ? vreemd(termen, new Set(["Zoek | Vuurmerk Tafels"]), ["Zoek | Beton", "Zoek | Vuurmerk Tafels"], new Set(["vuurmerk"]), thema) : [{}];
  check("V2 TEGENVOORBEELD: de eigen campagne van het merk koopt haar eigen woord", v2.length === 0, JSON.stringify(v2));
  const v3 = vreemd ? vreemd([...termen.slice(2), { search_term: "vuurmerk tafel", campaign_name: "Zoek | Beton", cost: 10 }, termen[3]], new Set(["Zoek | Beton"]), ["Zoek | Beton", "Zoek | Vuurmerk Tafels"], new Set(["vuurmerk"]), thema) : [{}];
  check("V3 TEGENVOORBEELD: een paar dollar aan zulke termen is geen bevinding", v3.length === 0, JSON.stringify(v3));

  const ov = fn<typeof toetsen.searchPmaxOverlap>(toetsen, "searchPmaxOverlap");
  const o = ov ? ov(
    [{ search_term: "vuurtafel", campaign_name: "Zoek | Beton", cost: 100, conversions_value: 500 }, { search_term: "alleen zoek", campaign_name: "Zoek | Beton", cost: 50, conversions_value: 0 }],
    [{ search_term: "Vuurtafel", campaign_name: "PMax | Alles", cost: 80, conversions_value: 640 }, { search_term: "alleen pmax", campaign_name: "PMax | Alles", cost: 30, conversions_value: 0 }],
    new Set(["Zoek | Beton"]),
  ) : null;
  check("O1 dezelfde zoekterm in Search en PMax, met kosten en waarde aan beide kanten", !!o && o.termen === 1 && o.search.kosten === 100 && o.pmax.kosten === 80 && o.pmax.waarde === 640, JSON.stringify(o));
}

// ── 3. Herkomst en budgetgeschiedenis ──

function blokHerkomst() {
  console.log("3. Herstarts op inhoud, ketens, splitsingen en heen-en-weer");
  const loop = (naam: string, type: string, eerste: string, laatste: string, kosten: number, waarde = 0): toetsen.CampagneLoop => ({ naam, type, eerste, laatste, maanden: 2, kosten, waarde } as toetsen.CampagneLoop);
  const lopen = [
    loop("PMax: Smart Shopping - Vuurmerk Tafels", "PERFORMANCE_MAX", "2025-12-01", "2026-09-01", 100000, 800000),
    loop("Vuurmerk - Pmax - Feed Only", "PERFORMANCE_MAX", "2026-09-01", "2026-10-01", 4000, 10000),
    loop("Vuurmerk - PMax - Feed Only (US) - doel 640", "PERFORMANCE_MAX", "2026-10-01", "2026-11-01", 30000, 270000),
    loop("Tuinmerk - PMax - Feed Only", "PERFORMANCE_MAX", "2026-10-01", "2026-11-01", 3000, 9000),
  ];
  const her = (toetsen.herstarts as unknown as (l: toetsen.CampagneLoop[], b: string, e: string, m?: Set<string>) => Array<{ oud: toetsen.CampagneLoop; nieuw: toetsen.CampagneLoop }>)(lopen, "2025-12-01", NOV, new Set(["vuurmerk", "tuinmerk"]));
  check("H1 een herbouw met hetzelfde merk uit de feed in beide namen telt als herstart", her.some((h) => h.oud.naam.startsWith("PMax: Smart Shopping") && h.nieuw.naam === "Vuurmerk - Pmax - Feed Only"), JSON.stringify(her.map((h) => [h.oud.naam, h.nieuw.naam])));
  check("H2 TEGENVOORBEELD: een ander merk is geen herstart van die campagne", !her.some((h) => h.nieuw.naam.startsWith("Tuinmerk")), JSON.stringify(her.map((h) => [h.oud.naam, h.nieuw.naam])));
  const ketens = fn<typeof toetsen.herstartKetens>(toetsen, "herstartKetens");
  const k = ketens ? ketens(her as never) : [];
  check("H3 de herstarts als keten: Smart Shopping naar Feed Only naar het nieuwe doel", k.length === 1 && k[0].length === 3, JSON.stringify(k.map((x) => x.map((l) => l.naam))));
  const herOud = toetsen.herstarts([loop("PMax - Decor", "PERFORMANCE_MAX", "2025-12-01", "2026-05-01", 100), loop("PMax - Market", "PERFORMANCE_MAX", "2026-06-01", "2026-11-01", 100)], "2025-12-01", NOV);
  check("H4 TEGENVOORBEELD (17c): 'PMax - Decor' en 'PMax - Market' zijn geen herstart", herOud.length === 0);

  const reeksen = fn<typeof toetsen.budgetReeksen>(toetsen, "budgetReeksen");
  const r = reeksen ? reeksen([
    { campagne: "Zoek | Vuurmerk", datum: "2026-11-25", oud: 125, nieuw: 380 },
    { campagne: "Zoek | Vuurmerk", datum: "2026-12-02", oud: 380, nieuw: 150 },
    { campagne: "Zoek | Vuurmerk", datum: "2026-12-06", oud: 150, nieuw: 380 },
    { campagne: "Zoek | Vuurmerk", datum: "2026-12-13", oud: 150, nieuw: 190 },
    { campagne: "Zoek | Stijgend", datum: "2026-12-01", oud: 50, nieuw: 60 },
    { campagne: "Zoek | Stijgend", datum: "2026-12-05", oud: 60, nieuw: 70 },
    { campagne: "Zoek | Stijgend", datum: "2026-12-09", oud: 70, nieuw: 80 },
  ], VANDAAG) : [];
  const vm = r.find((x) => x.campagne === "Zoek | Vuurmerk");
  const st = r.find((x) => x.campagne === "Zoek | Stijgend");
  check("B1 vier wijzigingen in 30 dagen, deels teruggedraaid: heen en weer", !!vm && vm.instabiel, JSON.stringify(r));
  check("B2 een reeks met een stap die niet in de geschiedenis staat (380, daarna 'van 150'): een gat", !!vm && vm.gaten.length === 1 && vm.gaten[0].voor.datum === "2026-12-13", JSON.stringify(vm));
  check("B3 TEGENVOORBEELD: drie verhogingen op rij zijn geen heen en weer, en sluiten aan (geen gat)", !!st && !st.instabiel && st.gaten.length === 0, JSON.stringify(st));

  const split = fn<typeof toetsen.splitsingen>(toetsen, "splitsingen");
  const camp = [
    { campaign_name: "ZK - Merk Edities [TOF Exact] 2025", campaign_type: "SEARCH", start_date_time: "2025-02-26 16:03:25", budget_amount: 65 },
    { campaign_name: "ZK - Merk Edities [Hoekbank Exact] Dec 2026", campaign_type: "SEARCH", start_date_time: "2026-12-01 07:40:49", budget_amount: 80 },
    { campaign_name: "ZK - Merk Edities [Bank Exact] Dec 2026", campaign_type: "SEARCH", start_date_time: "2026-12-01 07:42:41", budget_amount: 40 },
    { campaign_name: "ZK - Ander Merk [TOF] 2026", campaign_type: "SEARCH", start_date_time: "2026-12-01 08:00:00", budget_amount: 30 },
  ];
  const sp = split ? split([{ campagne: "ZK - Merk Edities [TOF Exact] 2025", datum: "2026-12-01", oud: 425, nieuw: 65 }], camp) : [];
  check("S1 een verlaging op de dag dat twee campagnes met hetzelfde voorvoegsel starten, is een splitsing", sp.length === 1 && sp[0].naar.length === 2 && sp[0].naar.every((n) => n.naam.startsWith("ZK - Merk Edities")), JSON.stringify(sp));
  const sp2 = split ? split([{ campagne: "ZK - Merk Edities [TOF Exact] 2025", datum: "2026-11-15", oud: 425, nieuw: 65 }], camp) : [{}];
  check("S2 TEGENVOORBEELD: dezelfde verlaging twee weken eerder is geen splitsing (en een ander voorvoegsel telt nooit)", sp2.length === 0, JSON.stringify(sp2));
}

// ── 4. Doelgroeplijsten ──

function blokLijsten() {
  console.log("4. #35: het aanbod aan doelgroeplijsten");
  const aanbod = fn<typeof toetsen.lijstAanbod>(toetsen, "lijstAanbod");
  const l = (name: string, type: string, display: number, search = 0, membership_status = "OPEN") => ({ name, type, size_for_display: display, size_for_search: search, membership_status, account_user_list_status: "ENABLED" });
  const a = aanbod ? aanbod([
    l("All visitors (AdWords)", "RULE_BASED", 4500, 6700), l("All visitors (AdWords) (system-defined)", "RULE_BASED", 4500, 6700),
    l("Bank en hoekbank bekeken 30d niet gekocht", "REMARKETING", 1200), l("Winkelwagen of afrekenen niet gekocht 30d", "REMARKETING", 150),
    l("Klantenlijst 1", "CRM_BASED", 1000), l("Shopping cart abandoners (Retail) (AdWords)", "RULE_BASED", 0), l("Similar to All visitors", "SIMILAR", 0),
    l("Oude lijst", "RULE_BASED", 900, 0, "CLOSED"),
  ]) : null;
  check("L1 lijsten op intentie (ook 'niet gekocht'), klantlijsten en algemene apart; dubbele systeemlijst één keer", !!a && a.gericht.length === 2 && a.klanten.length === 1 && a.algemeen.length === 1, JSON.stringify(a));
  check("L2 lege lijsten op winkelgedrag apart (ontbrekende e-commercegebeurtenissen); vergelijkbare en gesloten lijsten tellen niet", !!a && a.leegWinkel.length === 1 && !a.gericht.some((x) => /Oude/.test(x.naam)), JSON.stringify(a));
}

// ── 5. De top 5 met kansen ──

function blokTop5() {
  console.log("5. Top 5: kansen met een bandbreedte, en nooit een lege pagina");
  const rij = (templateId: number, score: string, extra: Partial<AuditRowResult> = {}): AuditRowResult => ({ templateId, section: "Bieding / Budget", controlPoint: `Punt ${templateId}`, impact: "Hoog", complexity: "Laag", score, comments: "x", supportStatus: "supported", evidenceSources: [], confidence: "medium", method: "deterministic", ...extra } as AuditRowResult);
  const rows = [
    rij(12, "Onvoldoende", { kans: { laag: 4000, hoog: 6500, actie: "Meer budget voor X" } } as Partial<AuditRowResult>),
    rij(40, "Voldoende", { kans: { laag: 5000, hoog: 10000, actie: "Zet Y weer aan" } } as Partial<AuditRowResult>),
    rij(29, "Niet beoordeeld", { kans: { laag: 1, hoog: 99999, actie: "niet" } } as Partial<AuditRowResult>),
    rij(23, "Onvoldoende"),
  ];
  const kansenLijst = fn<(r: AuditRowResult[]) => Array<{ templateId: number; hoog: number }>>(typen, "kansenLijst");
  const k = kansenLijst ? kansenLijst(rows) : [];
  check("K1 kansen op bovengrens, niet uit een punt dat niet beoordeeld is", k.length === 2 && k[0].templateId === 40 && k[1].templateId === 12, JSON.stringify(k));
  const sam = typen.computeExecutiveSummary(rows) as ReturnType<typeof typen.computeExecutiveSummary> & { kansen?: unknown[]; topLeeg?: string | null };
  check("K2 zonder bewezen verspilling staat er een vaste zin met een verwijzing, en de kansen staan in de samenvatting", sam.topActies.length === 0 && typeof sam.topLeeg === "string" && /kansen/.test(sam.topLeeg!) && (sam.kansen ?? []).length === 2, JSON.stringify({ topLeeg: sam.topLeeg, kansen: sam.kansen }));
  const sam2 = typen.computeExecutiveSummary([rij(23, "Onvoldoende"), rij(9, "Onvoldoende")]) as typeof sam;
  check("K3 zonder kansen en zonder bedrag verwijst de zin naar de onvoldoende punten", typeof sam2.topLeeg === "string" && /#23/.test(sam2.topLeeg!), String(sam2.topLeeg));
  const sam3 = typen.computeExecutiveSummary([rij(18, "Onvoldoende", { geldwaarde: 500, actie: "Termen uitsluiten" })]) as typeof sam;
  check("K4 TEGENVOORBEELD: met een bewezen bedrag geen lege-zin", sam3.topActies.length === 1 && !sam3.topLeeg, JSON.stringify(sam3.topLeeg));
}

// ── 6. De audit op een verzonnen PMax-webshop (Kopkuip) ──

const K = "gads-9990061218";
const PA = "PMax | Kopkuip Alles";
const PB = "PMax | Bekers";
const RM = "Remarketing | Kopkuip";

async function kopkuip(strategie: string) {
  const sb = new FakeSupabase();
  sb.seed("accounts", [{ client_id: K, name: "Kopkuip", source: "google-ads", external_id: "9990061218", agency_id: null, currency: "EUR" }]);
  const meta = (naam: string, budget: number) => ({
    client_id: K, campaign_id: naam, campaign_name: naam, campaign_type: "PERFORMANCE_MAX", bidding_strategy: strategie, bidding_strategy_target: strategie === "MAXIMIZE_CONVERSION_VALUE" ? 5 : 0, bidding_target_bron: "campagne", budget_amount: budget,
    serving_status: "SERVING", primary_status: "ELIGIBLE", primary_status_reasons: null, geo_target_positive: "PRESENCE", geo_target_negative: "PRESENCE",
    start_date_time: "2025-01-01 00:00:00", experiment_type: "BASE", updated_at: "2026-12-18T07:10:00Z", shopping_merchant_id: "777",
  });
  const rm = { ...meta(RM, 20), campaign_type: "DEMAND_GEN", bidding_strategy: "MAXIMIZE_CONVERSIONS", bidding_strategy_target: 0, shopping_merchant_id: null };
  sb.seed("ads_campaign_metadata", [meta(PA, 100), meta(PB, 50), rm]);
  const ACTIES = [
    { conversion_action_id: "aank", name: "Webwinkel aankoop", category: "PURCHASE", status: "ENABLED", type: "WEBPAGE", ga4_event_name: null, primary_for_goal: true, include_in_conversions_metric: true, last_request_at: null },
    { conversion_action_id: "ww", name: "Kopkuip (web) winkelwagen", category: "ADD_TO_CART", status: "ENABLED", type: "GOOGLE_ANALYTICS_4_CUSTOM", ga4_event_name: "winkelwagen", primary_for_goal: true, include_in_conversions_metric: true, last_request_at: null },
  ];
  sb.seed("ads_conversion_actions", ACTIES.map((a) => ({ client_id: K, origin: "WEBSITE", ...a })));
  // Per campagne per maand: 120 aankopen (waarde 6000) en 300 winkelwagens (waarde 3 samen) op PA; 40 en 100 op PB.
  const actieRij = (month: string, c: string, id: string, n: number, w: number) => ({ client_id: K, month, campaign_id: c, campaign_name: c, conversion_action_id: id, conversion_action_name: ACTIES.find((a) => a.conversion_action_id === id)!.name, conversions: n, conversions_value: w, all_conversions: n });
  sb.seed("ads_conversion_action_monthly", MAANDEN.flatMap((m) => [actieRij(m, PA, "aank", 120, 6000), actieRij(m, PA, "ww", 300, 3), actieRij(m, PB, "aank", 40, 1600), actieRij(m, PB, "ww", 100, 1)]));
  sb.seed("ads_campaign_monthly", MAANDEN.flatMap((m) => [
    { client_id: K, month: m, campaign_id: PA, campaign_name: PA, campaign_type: "PERFORMANCE_MAX", cost: 1200, conversions: 420, conversions_value: 6003 },
    { client_id: K, month: m, campaign_id: PB, campaign_name: PB, campaign_type: "PERFORMANCE_MAX", cost: 500, conversions: 140, conversions_value: 1601 },
    { client_id: K, month: m, campaign_id: RM, campaign_name: RM, campaign_type: "DEMAND_GEN", cost: 100, conversions: 0, conversions_value: 0 },
  ]));
  sb.seed("ads_account_monthly", MAANDEN.map((m) => ({ client_id: K, month: m, cost: 1800, conversions: 560, conversions_value: 7604 })));
  // De feed: drinkflessen en lunchboxen van het eigen merk.
  sb.seed("ads_shopping_products", Array.from({ length: 8 }, (_, i) => ({ client_id: K, item_id: `kk-${i}`, title: i % 2 ? `Kopkuip Drinkfles ${i}00ml - Zwart` : `Kopkuip Lunchbox ${i}`, brand: "kopkuip", price: 20, availability: "IN_STOCK", status: "ELIGIBLE", issues: null, issue_severity: null })));
  sb.seed("ads_product_performance_monthly", Array.from({ length: 8 }, (_, i) => ({ client_id: K, month: NOV, campaign_name: i < 4 ? PA : PB, campaign_type: "PERFORMANCE_MAX", product_id: `kk-${i}`, product_title: `Product ${i}`, cost: 50 + i, conversions: i === 7 ? 0 : 20, conversions_value: i === 7 ? 0 : 900, impressions: 1000, clicks: 50 })));
  // PMax-zoektermen in november: het merk, een spelvariant met productsoort, een spelvariant zonder, en generiek.
  sb.seed("ads_pmax_search_terms_monthly", [
    { client_id: K, month: NOV, campaign_name: PB, search_term: "kopkuip drinkfles", cost: 100, conversions: 10, conversions_value: 900 },
    { client_id: K, month: NOV, campaign_name: PB, search_term: "kopkiup drinkfles", cost: 60, conversions: 6, conversions_value: 500 },
    { client_id: K, month: NOV, campaign_name: PB, search_term: "kopkiup slippers", cost: 20, conversions: 0, conversions_value: 0 },
    { client_id: K, month: NOV, campaign_name: PB, search_term: "rvs drinkfles", cost: 120, conversions: 4, conversions_value: 300 },
  ]);
  // Uitsluitingen op de PMax-campagnes (alleen PMax: de bron stond hier op "leeg").
  sb.seed("ads_negative_keywords", [
    ...Array.from({ length: 30 }, (_, i) => ({ client_id: K, level: "campaign", campaign_name: PA, ad_group_name: null, list_name: null, match_type: "PHRASE", keyword_text: i < 2 ? `kopkuip ${i}` : `gratis ${i}` })),
    ...Array.from({ length: 5 }, (_, i) => ({ client_id: K, level: "campaign", campaign_name: PB, ad_group_name: null, list_name: null, match_type: "EXACT", keyword_text: `goedkoop ${i}` })),
  ]);
  sb.seed("ads_user_lists", [
    { client_id: K, user_list_id: "1", name: "All visitors (AdWords)", type: "RULE_BASED", size_for_search: 9000, size_for_display: 5000, membership_status: "OPEN", account_user_list_status: "ENABLED" },
    { client_id: K, user_list_id: "2", name: "Drinkfles bekeken 30d", type: "REMARKETING", size_for_search: 2000, size_for_display: 800, membership_status: "OPEN", account_user_list_status: "ENABLED" },
    { client_id: K, user_list_id: "3", name: "Klanten", type: "CRM_BASED", size_for_search: 1500, size_for_display: 900, membership_status: "OPEN", account_user_list_status: "ENABLED" },
  ]);
  const run = await runSecondOpinionAudit(sb as never, K, "full", undefined, { vandaag: VANDAAG, koppeling: null, website: null });
  return { rij: (id: number) => run.rows.find((r) => r.templateId === id)!, run };
}

async function blokAudit() {
  console.log("6. De audit op een verzonnen PMax-webshop");
  const a = await kopkuip("MAXIMIZE_CONVERSION_VALUE");
  const r23 = a.rij(23), r9 = a.rij(9), r21 = a.rij(21), r26 = a.rij(26);
  const bron = a.run.context?.bronnen.find((b) => b.sleutel === "uitsluitingen");
  check("A1 de uitsluitingen op PMax worden gelezen: de bron staat op 'geladen'", bron?.status === "geladen", JSON.stringify(bron));
  check("A2 #23 noemt hoeveel uitsluitingen er op PMax al staan, en hoeveel met de merknaam", /35 uitsluitingszoekwoorden/.test(r23.comments) && /2 met de eigen merknaam/.test(r23.comments), r23.comments);
  check("A3 #23 telt de spelvariant met productsoort als merk (160 van 300), niet die zonder", r23.comments.includes("(53%)") && /spelvariant 'kopkiup'/.test(r23.comments), r23.comments);
  check("A4 #9: bij bieden op waarde en micro-acties zonder waarde geen 'de biedingen mee', geen Onvoldoende op die grond", r9.score !== "Onvoldoende" && !/de biedingen mee/.test(r9.comments) && /niet de biedingen/.test(r9.comments), `${r9.score}: ${r9.comments}`);
  check("A5 #21 zegt niet 'stuurt dan op die acties' en adviseert geen aankoopdoel", !/stuurt dan op die acties/.test(r21.comments) && !/Overweeg een aankoopactie/.test(r21.comments), r21.comments);
  check("A6 #26 rekent de drempel met de kosten per aankoop, niet per winkelwagen", /kosten per aankoop van het type/.test(r26.comments), r26.comments);
  const r35 = a.rij(35);
  check("A7 #35 leest de doelgroeplijsten (ads_user_lists): een oordeel met de lijsten op intentie en de klanten", r35.score !== "Niet beoordeeld" && r35.score !== "Niet van toepassing" && /Drinkfles bekeken 30d/.test(r35.comments) && /Klanten/.test(r35.comments), `${r35.score}: ${r35.comments}`);

  // TEGENVOORBEELD: hetzelfde account op Conversies maximaliseren: daar sturen de winkelwagens de biedingen wel.
  const b = await kopkuip("MAXIMIZE_CONVERSIONS");
  const b9 = b.rij(9), b21 = b.rij(21);
  check("A8 TEGENVOORBEELD: bij bieden op conversies sturen micro-acties de biedingen mee (Onvoldoende)", b9.score === "Onvoldoende" && /de biedingen mee/.test(b9.comments), `${b9.score}: ${b9.comments}`);
  check("A9 TEGENVOORBEELD: #21 waarschuwt dan wel dat het doel op die acties stuurt", /stuurt dan op die acties/.test(b21.comments), b21.comments);
}


// ── 7. De audit op een verzonnen Search + PMax-webshop (Tuinvuur, met het feedmerk Vuurmerk) ──

const T = "gads-9990071218";
const BETON = "Zoek | Beton";
const VM = "Zoek | Vuurmerk Tafels";
const MERK = "Zoek | Merk";
const HEROP = "Zoek | Oude Actie";
const PM = "PMax | Alles";

async function tuinvuur() {
  const sb = new FakeSupabase();
  sb.seed("accounts", [{ client_id: T, name: "Tuinvuur", source: "google-ads", external_id: "9990071218", agency_id: null, currency: "EUR" }]);
  const meta = (naam: string, type: string, start: string, budget: number) => ({
    client_id: T, campaign_id: naam, campaign_name: naam, campaign_type: type, bidding_strategy: "MAXIMIZE_CONVERSION_VALUE", bidding_strategy_target: 4, bidding_target_bron: "campagne", budget_amount: budget,
    serving_status: "SERVING", primary_status: "ELIGIBLE", primary_status_reasons: null, geo_target_positive: "PRESENCE", geo_target_negative: "PRESENCE",
    start_date_time: `${start} 09:00:00`, experiment_type: "BASE", updated_at: "2026-12-18T07:10:00Z", shopping_merchant_id: type === "PERFORMANCE_MAX" ? "888" : null,
  });
  sb.seed("ads_campaign_metadata", [meta(BETON, "SEARCH", "2026-10-26", 100), meta(VM, "SEARCH", "2015-04-02", 190), meta(MERK, "SEARCH", "2015-04-04", 50), meta(HEROP, "SEARCH", "2020-03-01", 40), meta(PM, "PERFORMANCE_MAX", "2024-01-01", 300)]);
  const kosten: Record<string, (m: string) => number> = {
    [BETON]: (m) => (m >= "2026-10-01" ? 3000 : 0), [VM]: () => 2000, [MERK]: () => 300, [HEROP]: (m) => (m >= "2026-06-01" ? 200 : 0), [PM]: () => 6000,
  };
  const type = (c: string) => (c === PM ? "PERFORMANCE_MAX" : "SEARCH");
  const hist = MAANDEN.flatMap((m) => Object.entries(kosten).filter(([, f]) => f(m) > 0).map(([c, f]) => ({ client_id: T, month: m, campaign_id: c, campaign_name: c, campaign_type: type(c), cost: f(m), conversions: f(m) / 100, conversions_value: f(m) * 5 })));
  sb.seed("ads_campaign_monthly", hist);
  sb.seed("ads_account_monthly", MAANDEN.map((m) => { const r = hist.filter((h) => h.month === m); return { client_id: T, month: m, cost: r.reduce((t, h) => t + h.cost, 0), conversions: r.reduce((t, h) => t + h.conversions, 0), conversions_value: r.reduce((t, h) => t + h.conversions_value, 0) }; }));
  // Aankoop in de kolom; de GA4-aankoop secundair: normaal ~65% van de aankopen, in november 50%.
  sb.seed("ads_conversion_actions", [
    { client_id: T, origin: "WEBSITE", conversion_action_id: "a", name: "Aankoop", category: "PURCHASE", status: "ENABLED", type: "WEBPAGE", ga4_event_name: null, primary_for_goal: true, include_in_conversions_metric: true, last_request_at: null },
    { client_id: T, origin: "WEBSITE", conversion_action_id: "g", name: "Tuinvuur (web) purchase", category: "PURCHASE", status: "ENABLED", type: "GOOGLE_ANALYTICS_4_PURCHASE", ga4_event_name: "purchase", primary_for_goal: false, include_in_conversions_metric: false, last_request_at: null },
  ]);
  sb.seed("ads_conversion_action_monthly", hist.flatMap((h) => [
    { client_id: T, month: h.month, campaign_id: h.campaign_name, campaign_name: h.campaign_name, conversion_action_id: "a", conversion_action_name: "Aankoop", conversions: h.conversions, conversions_value: h.conversions_value, all_conversions: h.conversions },
    { client_id: T, month: h.month, campaign_id: h.campaign_name, campaign_name: h.campaign_name, conversion_action_id: "g", conversion_action_name: "Tuinvuur (web) purchase", conversions: 0, conversions_value: 0, all_conversions: h.conversions * (h.month === NOV ? 0.5 : 0.65) },
  ]));
  // De feed: het merk Vuurmerk (Search en PMax verkopen het).
  sb.seed("ads_shopping_products", Array.from({ length: 6 }, (_, i) => ({ client_id: T, item_id: `v-${i}`, title: `Vuurmerk Gas Vuurtafel ${i}`, brand: "Vuurmerk", price: 1500, availability: "IN_STOCK", status: "ELIGIBLE", issues: null, issue_severity: null })));
  // Zoekwoorden: Beton alleen broad, de merkcampagne vrijwel alleen broad, Vuurmerk exact.
  const kw = (c: string, n: number, mt: string, pre: string) => Array.from({ length: n }, (_, i) => ({ client_id: T, campaign_name: c, ad_group_id: `${c}-g`, ad_group_name: "Groep", keyword_id: `${c}-${i}`, keyword_text: `${pre} ${i}`, match_type: mt, campaign_status: "ENABLED", ad_group_status: "ENABLED", status: "ENABLED", quality_score: 7, primary_status_reasons: null }));
  sb.seed("ads_keyword_inventaris", [...kw(BETON, 10, "BROAD", "beton vuurtafel"), ...kw(MERK, 5, "BROAD", "tuinvuur"), ...kw(MERK, 1, "EXACT", "tuinvuur winkel"), ...kw(VM, 2, "EXACT", "vuurmerk tafel")]);
  sb.seed("ads_keyword_performance_monthly", [{ id: 1, client_id: T, month: NOV, keyword_text: "beton vuurtafel 0", campaign_name: BETON, ad_group_name: "Groep", match_type: "BROAD", impressions: 1000, clicks: 100, cost: 3000, conversions: 30, quality_score: 7 }]);
  sb.seed("ads_search_terms_monthly", [
    { search_term: "vuurmerk tafel", campaign_name: BETON, cost: 400, conversions: 2, conversions_value: 1000 },
    { search_term: "vuurmerk gas tafel", campaign_name: BETON, cost: 300, conversions: 1, conversions_value: 500 },
    { search_term: "beton vuurtafel", campaign_name: BETON, cost: 2000, conversions: 20, conversions_value: 10000 },
    { search_term: "vuurmerk tafel", campaign_name: VM, cost: 350, conversions: 3, conversions_value: 1500 },
    { search_term: "tuinvuur", campaign_name: MERK, cost: 100, conversions: 3, conversions_value: 1500 },
  ].map((r, i) => ({ id: i + 1, client_id: T, month: NOV, clicks: 10, ctr: 0.1, conversion_rate: 0.1, ...r })));
  sb.seed("ads_pmax_search_terms_monthly", [
    { search_term: "beton vuurtafel", campaign_name: PM, cost: 900, conversions: 8, conversions_value: 7200 },
    { search_term: "gas vuurtafel", campaign_name: PM, cost: 500, conversions: 3, conversions_value: 2500 },
  ].map((r) => ({ client_id: T, month: NOV, ...r })));
  sb.seed("ads_negative_keywords", [BETON, VM, MERK, HEROP].map((c, i) => ({ client_id: T, level: "campaign", campaign_name: c, ad_group_name: null, list_name: null, match_type: "PHRASE", keyword_text: `gratis ${i}` })));
  // Budget van de Vuurmerk-campagne: heen en weer, met een stap die niet in de geschiedenis staat.
  const bud = (datum: string, oud: number, nieuw: number) => ({ client_id: T, id: datum, campaign_name: VM, change_datetime: `${datum}T10:00:00Z`, resource_type: "CAMPAIGN_BUDGET", change_type: "UPDATE", client_type: "GOOGLE_ADS_WEB_CLIENT", old_value: JSON.stringify({ campaignBudget: { amountMicros: String(oud * 1e6) } }), new_value: JSON.stringify({ campaignBudget: { amountMicros: String(nieuw * 1e6) } }) });
  sb.seed("ads_campaign_impression_share", [BETON, VM, MERK].map((c) => ({ client_id: T, month: NOV, campaign_name: c, campaign_type: "SEARCH", search_impression_share: 0.6, search_budget_lost_is: 0.05, search_rank_lost_is: 0.35, budget_utilization: 0.9 })));
  sb.seed("ads_change_history", [bud("2026-11-25", 125, 380), bud("2026-12-02", 380, 150), bud("2026-12-06", 150, 380), bud("2026-12-13", 150, 190)]);
  const run = await runSecondOpinionAudit(sb as never, T, "full", undefined, { vandaag: VANDAAG, koppeling: null, website: null });
  return (id: number) => run.rows.find((r) => r.templateId === id)!;
}

async function blokTuinvuur() {
  console.log("7. De audit op een verzonnen Search + PMax-webshop");
  const r = await tuinvuur();
  const r13 = r(13), r27 = r(27), r40 = r(40), r12 = r(12), r44 = r(44);
  check("T1 #13: geen 'zo is broad match bedoeld' als de brede campagne de termen van een andere campagne koopt, met beide bedragen", !/zo is broad match bedoeld/.test(r13.comments) && /Zoek \| Beton gaf €700 uit aan 2 termen met 'vuurmerk'/.test(r13.comments) && /tegen €350 in Zoek \| Vuurmerk Tafels zelf/.test(r13.comments), `${r13.score}: ${r13.comments}`);
  check("T2 #13 meldt de brede merkzoekwoorden in de merkcampagne", /In de merkcampagne Zoek \| Merk \(5 van 6 zoekwoorden op broad\)/.test(r13.comments), r13.comments);
  check("T3 #27 noemt dezelfde zoektermen in Search en PMax met kosten en ROAS aan beide kanten", /Dezelfde zoektermen in Search en in PMax/.test(r27.comments) && /in Search €2\.000/.test(r27.comments) && /in PMax €900/.test(r27.comments), `${r27.score}: ${r27.comments}`);
  check("T4 #40 telt een campagne van 2020 die weer kosten kreeg als heropgestart, niet als nieuw", /1 heropgestart \(eerder aangemaakt: Zoek \| Oude Actie, start 2020\)/.test(r40.comments), r40.comments);
  check("T5 #12 meldt het heen en weer schuiven en de stap die niet in de geschiedenis staat", /Budgetten gaan heen en weer/.test(r12.comments) && /ontbreekt een stap/.test(r12.comments) && /bijvoorbeeld via Editor/.test(r12.comments), `${r12.score}: ${r12.comments}`);
  check("T6 #44 legt de GA4-verhouding tegen de eigen norm (toeschrijving, niet 'ziet maar' en geen 'bovengrens')", /tegen normaal ~65%/.test(r44.comments) && /toeschrijving/.test(r44.comments) && !/als bovengrens/.test(r44.comments), r44.comments);
}

// ── 8. #31: de Catch-opzet voor en na ──

const C = "gads-9990081218";
const SH = "Shopping | Alles";
const CA = "Shopping | Catch generiek";

/** Een Shopping-account met een Catch-campagne vanaf oktober; `naKosten` en `naWaarde`: de Shopping-cijfers per maand erna. */
async function catchAccount(naKosten: number, naWaarde: number) {
  const sb = new FakeSupabase();
  sb.seed("accounts", [{ client_id: C, name: "Bankwerk", source: "google-ads", external_id: "9990081218", agency_id: null, currency: "EUR" }]);
  const meta = (naam: string, prio: number, start: string) => ({
    client_id: C, campaign_id: naam, campaign_name: naam, campaign_type: "SHOPPING", bidding_strategy: "MANUAL_CPC", bidding_strategy_target: 0, bidding_target_bron: "geen", budget_amount: 100,
    serving_status: "SERVING", primary_status: "ELIGIBLE", primary_status_reasons: null, geo_target_positive: "PRESENCE", geo_target_negative: "PRESENCE",
    start_date_time: `${start} 00:00:00`, experiment_type: "BASE", updated_at: "2026-12-18T07:10:00Z", shopping_merchant_id: "55", shopping_priority: prio,
  });
  sb.seed("ads_campaign_metadata", [meta(SH, 0, "2024-01-01"), meta(CA, 2, "2026-10-01")]);
  const hist = MAANDEN.flatMap((m) => [
    { client_id: C, month: m, campaign_id: SH, campaign_name: SH, campaign_type: "SHOPPING", cost: m >= "2026-10-01" ? naKosten : 6000, conversions: 30, conversions_value: m >= "2026-10-01" ? naWaarde : 15000 },
    ...(m >= "2026-10-01" ? [{ client_id: C, month: m, campaign_id: CA, campaign_name: CA, campaign_type: "SHOPPING", cost: 2, conversions: 0, conversions_value: 0 }] : []),
  ]);
  sb.seed("ads_campaign_monthly", hist);
  sb.seed("ads_account_monthly", MAANDEN.map((m) => { const r = hist.filter((h) => h.month === m); return { client_id: C, month: m, cost: r.reduce((t, h) => t + h.cost, 0), conversions: 30, conversions_value: r.reduce((t, h) => t + h.conversions_value, 0) }; }));
  sb.seed("ads_conversion_actions", [{ client_id: C, origin: "WEBSITE", conversion_action_id: "a", name: "Aankoop", category: "PURCHASE", status: "ENABLED", type: "WEBPAGE", ga4_event_name: null, primary_for_goal: true, include_in_conversions_metric: true, last_request_at: null }]);
  sb.seed("ads_conversion_action_monthly", hist.filter((h) => h.conversions > 0).map((h) => ({ client_id: C, month: h.month, campaign_id: h.campaign_name, campaign_name: h.campaign_name, conversion_action_id: "a", conversion_action_name: "Aankoop", conversions: h.conversions, conversions_value: h.conversions_value, all_conversions: h.conversions })));
  sb.seed("ads_campaign_impression_share", [
    { client_id: C, month: NOV, campaign_name: SH, search_budget_lost_is: 0, search_rank_lost_is: 0.2, daily_budget: 100 },
    { client_id: C, month: NOV, campaign_name: CA, search_budget_lost_is: 0, search_rank_lost_is: 0.9, daily_budget: 10 },
  ]);
  sb.seed("ads_network_performance_monthly", [
    { client_id: C, month: NOV, campaign_name: CA, network_type: "SEARCH", impressions: 900, clicks: 60, cost: 2, conversions: 0 },
    { client_id: C, month: NOV, campaign_name: SH, network_type: "SEARCH", impressions: 90000, clicks: 3000, cost: naKosten, conversions: 30 },
  ]);
  const run = await runSecondOpinionAudit(sb as never, C, "full", undefined, { vandaag: VANDAAG, koppeling: null, website: null });
  return run.rows.find((r) => r.templateId === 31)!;
}

async function blokCatch() {
  console.log("8. #31: de Catch-opzet voor en na");
  const snijdt = await catchAccount(3000, 15000);
  check("C1 kosten gehalveerd en verkoopwaarde gelijk: 'snijdt verspilling', geen kaal 'verhoog het bod'", /De opzet lijkt verspilling te snijden/.test(snijdt.comments) && /-50%/.test(snijdt.comments) && !/verhoog het bod/i.test(snijdt.comments) && snijdt.score !== "Goed", `${snijdt.score}: ${snijdt.comments}`);
  const kost = await catchAccount(3000, 7000);
  check("C2 TEGENVOORBEELD: daalt de verkoopwaarde mee, dan het bedrag per maand en wel 'verhoog het Catch-bod'", /De verkoopwaarde daalde mee/.test(kost.comments) && /Verhoog het Catch-bod/.test(kost.comments), `${kost.score}: ${kost.comments}`);
}

async function main() {
  for (const blok of [blokPins, blokMerk, blokHerkomst, blokLijsten, blokTop5, blokAudit, blokTuinvuur, blokCatch]) {
    try { await blok(); } catch (e) { failed++; console.log(`  FAIL  ${blok.name} gooide: ${e instanceof Error ? e.message : String(e)}`); }
  }
  console.log(`\n${passed} geslaagd, ${failed} gefaald`);
  if (failed > 0) process.exit(1);
}
main();
