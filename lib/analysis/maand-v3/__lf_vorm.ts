// Nep-data in de vorm van het account van de eerste echte maandrun (november 2026, run van 8
// december): grillige waarde per conversie, gelijke kosten, een Shopping-campagne die inzakt, een
// CPA die maand op maand daalt maar ver boven het accountgemiddelde ligt. Geen klantnamen: de
// campagnes en zoektermen heten Alfa, Beta, ... De accountcijfers van oktober en november zijn die
// van de run (de foutenlijst rekent ermee), de rest is verzonnen. Gedeeld door de tests van het
// feitenblad en de cijferpoort; geen test zelf.

import type { FeitenInvoer } from "./feitenblad";
import type { DiagnoseContext } from "./diagnose";

export const ALFA = "Campagne Alfa [TOF]";
export const BETA = "Campagne Beta [BOF]";
export const GAMMA = "Shopping Gamma";
export const DELTA = "Campagne Delta [BOF Exact]";
export const OVERIG = "Campagne Overig";

type R = Record<string, unknown>;
const m = (month: string, cost: number, conversions: number, conversions_value: number, clicks: number, impressions: number, extra: R = {}): R =>
  ({ month: `${month}-01`, cost, conversions, conversions_value, clicks, impressions, ...extra });

export function lfInvoer(over: Partial<FeitenInvoer> = {}): FeitenInvoer {
  const account: R[] = [
    m("2025-10", 26000, 150, 20000, 30000, 2400000),
    m("2025-11", 27880.07, 148.18, 8990.97, 31386, 2616401),
    m("2025-12", 25000, 120, 1020, 28000, 2000000),
    m("2026-01", 24000, 110, 5500, 25000, 1800000),
    m("2026-02", 23000, 100, 4000, 24000, 1700000),
    m("2026-03", 25000, 105, 10500, 24500, 1600000),
    m("2026-04", 26000, 108, 11880, 23000, 1500000),
    m("2026-05", 27000, 100, 12000, 22000, 1400000),
    m("2026-06", 27500, 95, 6650, 21000, 1300000),
    m("2026-07", 28000, 90, 78993, 20000, 1200000),
    m("2026-08", 28500, 85, 54910, 18000, 1000000),
    m("2026-09", 29000, 75, 33315, 15000, 800000),
    // De tabel slaat een andere conversieratio op (per interactie): 0,79% tegen 0,55%. Het blad
    // gebruikt die niet; zo stond "+43,1%" naast "+40,0%" in de run.
    m("2026-10", 28217.45, 69.82, 87691.60, 12028, 610179, { conversion_rate: 0.0054987 }),
    m("2026-11", 28758.10, 80.59, 3860.86, 9915, 506094, { conversion_rate: 0.0078664 }),
  ];
  const c = (naam: string, type: string, month: string, cost: number, conv: number, waarde: number, clicks: number, impr: number) =>
    m(month, cost, conv, waarde, clicks, impr, { campaign_name: naam, campaign_type: type });
  const campagnes: R[] = [
    c(ALFA, "SEARCH", "2026-11", 7410.06, 11.166666, 1040, 1532, 4744),
    c(ALFA, "SEARCH", "2026-10", 9672.70, 10, 18685, 1700, 5000),
    c(BETA, "SEARCH", "2026-11", 2173.09, 22.689567, 373.79, 810, 4376),
    c(BETA, "SEARCH", "2026-10", 2500, 20, 400, 900, 4800),
    c(GAMMA, "SHOPPING", "2026-11", 3024.12, 2, 238.87, 5000, 150000),
    c(GAMMA, "SHOPPING", "2026-10", 4000, 10, 50000, 7000, 200000),
    c(DELTA, "SEARCH", "2026-11", 1001.71, 3, 50, 300, 1500),
    c(DELTA, "SEARCH", "2026-10", 900, 2, 40, 250, 1400),
    c(OVERIG, "SEARCH", "2026-11", 15149.12, 41.733767, 2158.2, 2273, 345474),
    c(OVERIG, "SEARCH", "2026-10", 11144.75, 27.82, 18566.6, 2178, 398979),
  ];
  const term = (search_term: string, campaign_name: string, cost: number, conversions: number) =>
    ({ month: "2026-11-01", search_term, campaign_name, cost, conversions, clicks: 10, impressions: 100 });
  return {
    focusMaand: "2026-11",
    valuta: "USD",
    account,
    campagnes,
    impressieAandeel: [
      { campaign_name: BETA, month: "2026-10-01", search_impression_share: 0.1095, search_budget_lost_is: 0.871, search_rank_lost_is: 0.02 },
      { campaign_name: BETA, month: "2026-11-01", search_impression_share: 0.1498, search_budget_lost_is: 0.825, search_rank_lost_is: 0.025 },
    ],
    zoekwoorden: [
      { month: "2026-11-01", match_type: "EXACT", keyword_text: "alfa", impressions: 10000, clicks: 2000, cost: 8000, conversions: 25 },
      { month: "2026-11-01", match_type: "EXACT", keyword_text: "beta", impressions: 5894, clicks: 1433, cost: 4904.71, conversions: 13.2 },
      { month: "2026-11-01", match_type: "PHRASE", keyword_text: "gamma", impressions: 9407, clicks: 1656, cost: 8212.94, conversions: 20.85 },
    ],
    zoektermen: [
      term("alpha leather sofa", ALFA, 830.35, 0),
      term("omega furniture store", ALFA, 600, 0),
      term("beta leather chair", BETA, 500, 0),
      term("gamma leather", ALFA, 400, 0),
      term("delta sofa set", BETA, 350, 0),
      term("zeta leather sectional", ALFA, 339.72, 0),
      term("eta recliner deal", BETA, 100, 0),
      term("kappa sectional sale", ALFA, 900, 2),
    ],
    apparaten: [
      { month: "2026-11-01", device: "MOBILE", level: "account", cost: 18823.42, conversions: 40.86, conversions_value: 2000, clicks: 7245, impressions: 413858 },
      { month: "2026-11-01", device: "DESKTOP", level: "account", cost: 9152.97, conversions: 37.04, conversions_value: 1800, clicks: 2431, impressions: 85730 },
      { month: "2026-10-01", device: "MOBILE", level: "account", cost: 18000, conversions: 35, conversions_value: 50000, clicks: 9000, impressions: 500000 },
      { month: "2026-10-01", device: "DESKTOP", level: "account", cost: 9500, conversions: 30, conversions_value: 36000, clicks: 2800, impressions: 100000 },
    ],
    ...over,
  };
}

// ── De vorm voor de diagnoselaag (blok B2) ──────────────────────────────────

export const CATCH = "Shopping Catch Theta";
export const DISPLAY = "Display Epsilon";
export const c = (naam: string, type: string, month: string, cost: number, conversions: number, conversions_value: number, clicks: number, impressions: number): R =>
  ({ month: `${month}-01`, campaign_name: naam, campaign_type: type, cost, conversions, conversions_value, clicks, impressions });

/** De vorm van de run: L + S + G, meting rood, schommeling, mix in Shopping, aanbodkrimp, catch doet niet mee. */
export function lfDiagnoseInvoer(over: Partial<FeitenInvoer> = {}): FeitenInvoer {
  const basis = lfInvoer();
  const campagnes = (basis.campagnes as R[]).map((r) =>
    // De catch-campagne geeft centen uit; Overig levert die af, zodat campagnes en account blijven kloppen (R14).
    r.campaign_name === "Campagne Overig" && String(r.month).startsWith("2026-11") ? { ...r, cost: 15149.12 - 0.46, impressions: 345474 - 3 } : r);
  campagnes.push(
    c(CATCH, "SHOPPING", "2026-11", 0.46, 0, 0, 0, 3),
    // November 2025 per type (de som is het account van november 2025): Shopping 88,4 conversies, Display 6,84, Search 52,94.
    c("Campagne Overig", "SEARCH", "2025-11", 15627, 52.94, 3000, 4110, 15932),
    c(DISPLAY, "DISPLAY", "2025-11", 910, 6.84, 200, 5739, 1310000),
    c(GAMMA, "SHOPPING", "2025-11", 11343.07, 88.4, 5790.97, 21537, 1290469),
  );
  const is = (naam: string, month: string, impressions: number, s: number, b: number, rank: number): R =>
    ({ campaign_name: naam, month: `${month}-01`, impressions, search_impression_share: s, search_budget_lost_is: b, search_rank_lost_is: rank });
  return {
    ...basis,
    campagnes,
    impressieAandeel: [
      ...(basis.impressieAandeel as R[]),
      // Shopping: de geschikte vertoningen (vertoningen / IS) krompen 71% terwijl de IS steeg naar 92% (#36, #74).
      is(GAMMA, "2026-08", 700000, 0.55, 0, 0.45),
      is(GAMMA, "2026-09", 661988, 0.539, 0, 0.46),
      is(GAMMA, "2026-10", 394898, 0.64, 0, 0.36),
      is(GAMMA, "2026-11", 324456, 0.922, 0, 0.078),
      // De catch-campagne: IS op de vloer (0,0999 is "< 10%"), 90% verloren op rang.
      is(CATCH, "2026-11", 3, 0.0999, 0, 0.9001),
    ],
    zoekwoorden: [
      // Leads van 20 of 0 in Search, en een paar orders van meer dan 1.000 per conversie (A-03, #35).
      { month: "2026-11-01", match_type: "EXACT", keyword_text: "alfa chairs", cost: 3000, conversions: 30, conversions_value: 600, clicks: 900, impressions: 9000 },
      { month: "2026-10-01", match_type: "EXACT", keyword_text: "alfa sofa", cost: 2000, conversions: 20, conversions_value: 0, clicks: 600, impressions: 6000 },
      { month: "2026-11-01", match_type: "PHRASE", keyword_text: "beta sectional", cost: 2500, conversions: 2, conversions_value: 3600, clicks: 500, impressions: 5000 },
      { month: "2026-09-01", match_type: "PHRASE", keyword_text: "beta recliner", cost: 1500, conversions: 1, conversions_value: 1350, clicks: 300, impressions: 3000 },
    ],
    ...over,
  };
}

export const diagnoseContext = (over: Partial<DiagnoseContext> = {}): DiagnoseContext => ({
  accounttypeIngesteld: false,
  doelenIngesteld: false,
  conversieactiesBekend: false,
  // De herstructurering van 1 december: een budget van 425 naar 65, en een instelling van een campagne.
  wijzigingen: [
    { change_datetime: "2026-12-01T07:50:00", resource_type: "CAMPAIGN_BUDGET", change_type: "UPDATE", campaign_name: ALFA, old_value: "425", new_value: "65", user_email: "x@bureau" },
    { change_datetime: "2026-12-01T07:42:00", resource_type: "CAMPAIGN_CRITERION", change_type: "CREATE", campaign_name: ALFA, old_value: "", new_value: "", user_email: "x@bureau" },
    { change_datetime: "2026-12-01T07:45:00", resource_type: "CAMPAIGN", change_type: "UPDATE", campaign_name: BETA, old_value: "", new_value: "", user_email: "x@bureau" },
  ],
  vandaag: "2026-12-09",
  ...over,
});

// ── De vorm voor blok C-b (structuur, overlap, remarketing, uitsluitingen, orderwaarde) ────────────
//
// Zes volle maanden (juni t/m november 2026) per campagne, in de verhoudingen van het account van de
// gouden standaard, geanonimiseerd: merken Kappa, Lambda en Mu. Conversies over juli t/m november zoals
// de specialist ze telde (27,2, 20,8, 11,4, 11,2, 9,5 en 8,0 onder de dertig), drie catch-campagnes van
// een paar cent, een Demand Gen-remarketingcampagne die vrijwel alles op "All visitors" zet, TOF en BOF
// van hetzelfde merk die dezelfde zoektermen krijgen (rond 6% van de Search-zoektermkosten), leads van
// 20 naast orders van rond 5k, en de uitsluitingen van de hertelling (~76k los, de lijsten apart).

export const KAPPA_TOF = "Search Kappa [TOF Exact Match] Top Locations";
export const KAPPA_BOF = "Search Kappa [BOF Style Exact Match] Top Locations";
export const LAMBDA_TOF = "Search Lambda [TOF Exact Match]";
export const LAMBDA_BOF = "Search Lambda [BOF Exact Match] Style Names";
export const MU_TOF = "Search Mu [TOF] Combined";
export const MU_BOF = "Search Mu [BOF] High Conv.";
export const SHOP_KAPPA = "Shopping | Kappa";
export const SHOP_LAMBDA = "Shopping | Lambda";
export const SHOP_MU = "Shopping | Mu";
// Met "#2" zoals de echte naam: een "#" tussen werkwoord en partikel ontsnapte aan de afspraakpoort (review C-d, punt 2).
export const REMARKETING = "Remarketing Nu #2";
export const CATCHES = ["Shopping | Kappa | Catch non-brand", "Shopping | Lambda | Catch non-brand", "Shopping | Mu | Catch non-brand"];

/** Naam, type, biedstrategie, conversies over juli t/m november, kosten per maand (en in november, als die afwijkt). */
export const BLOK_C_CAMPAGNES: ReadonlyArray<{ naam: string; type: string; strategie: string; conv5: number; kosten: number; kostenNov?: number; vanaf?: string }> = [
  { naam: KAPPA_TOF, type: "SEARCH", strategie: "MANUAL_CPC", conv5: 27.2, kosten: 7410 },
  { naam: KAPPA_BOF, type: "SEARCH", strategie: "MANUAL_CPC", conv5: 20.8, kosten: 5407 },
  { naam: LAMBDA_TOF, type: "SEARCH", strategie: "MAXIMIZE_CONVERSIONS", conv5: 46.2, kosten: 2173 },
  { naam: LAMBDA_BOF, type: "SEARCH", strategie: "MAXIMIZE_CONVERSIONS", conv5: 11.4, kosten: 1002 },
  { naam: MU_TOF, type: "SEARCH", strategie: "MANUAL_CPC", conv5: 71.9, kosten: 4741 },
  { naam: MU_BOF, type: "SEARCH", strategie: "TARGET_CPA", conv5: 37.5, kosten: 2636 },
  { naam: SHOP_KAPPA, type: "SHOPPING", strategie: "TARGET_SPEND", conv5: 86.9, kosten: 3024 },
  // Teruggeschroefd in november: over het venster telt hij wel (C1 telt het deel van de kosten over vijf maanden).
  { naam: SHOP_LAMBDA, type: "SHOPPING", strategie: "TARGET_SPEND", conv5: 8.0, kosten: 1300, kostenNov: 197 },
  { naam: SHOP_MU, type: "SHOPPING", strategie: "MANUAL_CPC", conv5: 11.2, kosten: 1560 },
  // Begon in augustus, zoals in het echte account (geen rij voor juni en juli): vier van de vijf maanden in
  // het venster. Hij hoort bij de zes van de specialist (review C-b, punt 4).
  { naam: REMARKETING, type: "DEMAND_GEN", strategie: "MAXIMIZE_CONVERSIONS", conv5: 9.5, kosten: 608, vanaf: "2026-08" },
  ...CATCHES.map((naam, i) => ({ naam, type: "SHOPPING", strategie: "MANUAL_CPC", conv5: i === 2 ? 1 : 0, kosten: 0.3 })),
];

/** De waarde per conversie per maand: grillig (A-01 rood), zoals de reeks van juni tot november. */
const BLOK_C_AOV: Record<string, number> = { "2026-06": 10, "2026-07": 760, "2026-08": 570, "2026-09": 440, "2026-10": 1250, "2026-11": 50 };
export const BLOK_C_MAANDEN = Object.keys(BLOK_C_AOV);

/** ads_campaign_metadata van de vorm (alle campagnes actief). */
export const blokCMeta = (): R[] => BLOK_C_CAMPAGNES.map((c) => ({ campaign_name: c.naam, campaign_type: c.type, bidding_strategy: c.strategie, bidding_strategy_target: 0, budget_amount: 100, serving_status: "SERVING" }));

const rond2 = (x: number) => Math.round(x * 100) / 100;

export function lfBlokCInvoer(over: Partial<FeitenInvoer> = {}, opts: { conversieFactor?: number; campagnes?: typeof BLOK_C_CAMPAGNES } = {}): FeitenInvoer {
  const factor = opts.conversieFactor ?? 1;
  const lijst = opts.campagnes ?? BLOK_C_CAMPAGNES;
  const campagnes: R[] = [];
  for (const maand of BLOK_C_MAANDEN) {
    for (const k of lijst) {
      if (k.vanaf && maand < k.vanaf) continue;
      // conv5 is de som over het venster: verdeeld over de maanden waarin de campagne draaide.
      const maandenInVenster = BLOK_C_MAANDEN.filter((x) => x >= "2026-07" && (!k.vanaf || x >= k.vanaf)).length;
      const conv = rond2((k.conv5 / maandenInVenster) * factor);
      const kosten = maand === "2026-11" && k.kostenNov !== undefined ? k.kostenNov : k.kosten;
      campagnes.push(c(k.naam, k.type, maand, kosten, conv, rond2(conv * BLOK_C_AOV[maand]), Math.round(kosten / 3), Math.round(kosten * 20)));
    }
  }
  // Het account is de som van de campagnes (R14).
  const account: R[] = BLOK_C_MAANDEN.map((maand) => {
    const rijen = campagnes.filter((r) => String(r.month).startsWith(maand));
    const som = (k: string) => rond2(rijen.reduce((a, r) => a + Number(r[k]), 0));
    return { month: `${maand}-01`, cost: som("cost"), conversions: som("conversions"), conversions_value: som("conversions_value"), clicks: som("clicks"), impressions: som("impressions") };
  });
  const term = (search_term: string, campaign_name: string, cost: number, conversions = 0) =>
    ({ month: "2026-11-01", search_term, campaign_name, cost, conversions, clicks: 5, impressions: 50 });
  const doelgroep = (audience_name: string, cost: number) =>
    ({ month: "2026-11-01", campaign_name: REMARKETING, ad_group_name: "Website Visitors", audience_name, cost, conversions: 0, clicks: 10, impressions: 1000 });
  const kw = (month: string, keyword_text: string, conversions: number, conversions_value: number) =>
    ({ month: `${month}-01`, match_type: "EXACT", keyword_text, cost: 1000, conversions, conversions_value, clicks: 100, impressions: 1000 });
  return {
    focusMaand: "2026-11",
    valuta: "USD",
    account,
    campagnes,
    zoektermen: [
      // TOF en BOF van hetzelfde merk krijgen dezelfde termen (naam tegen inhoud, C13).
      term("kappa houston", KAPPA_TOF, 120), term("kappa houston", KAPPA_BOF, 80),
      term("kappa sofa", KAPPA_TOF, 60), term("kappa sofa", KAPPA_BOF, 30),
      term("lambda recliners", LAMBDA_TOF, 25), term("lambda recliners", LAMBDA_BOF, 15),
      term("lambda chairs", LAMBDA_TOF, 20), term("lambda chairs", LAMBDA_BOF, 10),
      // De rest staat in één campagne.
      term("sectional couch", KAPPA_TOF, 2600), term("sofa set deal", KAPPA_BOF, 1500),
      term("power recliner", LAMBDA_TOF, 700), term("recliner chair", MU_TOF, 1200), term("modern sofa", MU_BOF, 900),
      // Shopping telt niet mee voor de overlap tussen Search-campagnes.
      term("kappa sofa", SHOP_KAPPA, 300), term("kappa sofa", SHOP_LAMBDA, 40),
    ],
    doelgroepen: [
      doelgroep("All visitors (AdWords)", 600),
      doelgroep("Kappa product viewers 30d", 8),
      doelgroep("Sofa and sectional viewers 30d not purchased", 0),
      doelgroep("Mu product viewers 30d", 0),
    ],
    zoekwoorden: [
      // Leads van 20 en orders van rond 5k (A-03, C7).
      kw("2026-11", "kappa sofa", 30, 600), kw("2026-10", "kappa chair", 20, 400), kw("2026-09", "lambda chair", 25, 500),
      kw("2026-11", "kappa sectional", 1, 5200), kw("2026-10", "kappa recliner", 1, 4800), kw("2026-09", "mu sofa", 2, 10000),
      kw("2026-11", "lambda sectional", 1, 1350), kw("2026-10", "mu sectional", 1, 9300), kw("2026-09", "kappa set", 1, 6100),
    ],
    uitsluitingen: {
      campagnes: BLOK_C_CAMPAGNES.length,
      rijen: { campaign: { EXACT: 25229, PHRASE: 2904, BROAD: 372 }, ad_group: { EXACT: 22878, PHRASE: 24583, BROAD: 230 }, shared_set: { EXACT: 68214, PHRASE: 2283, BROAD: 78 } },
      uniekLos: 28164, uniekInLijsten: 30238, lijsten: 16, losOokInLijst: 14545, conflictenNaTeKijken: 8, bron: "functie",
    },
    ...over,
  };
}

/**
 * Productrijen met een prijs (google_ads_product_performance, zoals laadProductLabels ze laadt) voor de AOV van C7
 * (8b: de gemiddelde productprijs). Eén rij per product in november, met kosten, in de Shopping-campagne van Kappa.
 * De vorm zelf heeft geen productrijen: bij het account van de gouden standaard kwam de productsync leeg terug.
 */
export const lfProductPrijzen = (prijzen: readonly number[], opts: { maand?: string; kosten?: number; campagne?: string } = {}): R[] =>
  prijzen.map((mc_price, i) => ({
    date: `${opts.maand ?? "2026-11"}-15`, campaign_name: opts.campagne ?? SHOP_KAPPA, product_item_id: `sofa-${i + 1}`, mc_price, cost: opts.kosten ?? 40,
  }));

/** De prijzen van de vorm: gemiddeld 5.000 (de specialist: "AOV 5k+"). */
export const LF_PRIJZEN = [4800, 5200, 5000, 6000, 4000, 5000];
