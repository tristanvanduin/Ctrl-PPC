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
