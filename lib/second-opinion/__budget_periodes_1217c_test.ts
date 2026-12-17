// De Second Opinion na de derde jury van 17 december 2026 (gemiddeld 6,2): BUDGET EN BIEDEN en PERIODES EN CAMPAGNESETS.
// Geen netwerk, geen database (FakeSupabase), geen model. Draaien:
//   tsx --tsconfig ./tsconfig.json lib/second-opinion/__budget_periodes_1217c_test.ts
//
// WAAROM DEZE TEST BESTAAT
//
// Op elk van de drie accounts stond een budget- of biedadvies dat geld kost als iemand het opvolgt, en beweringen die een
// andere periode of een andere set campagnes gebruikten dan ze noemden:
//   - "verhoog stapsgewijs" bij een merkcampagne die haar doel-ROAS ruim haalde, 0% op budget en 26% op ranking verloor, en
//     haar budget deze maand maar voor de helft opmaakte (ranking en doel waren de rem, de Google-status zei "budget");
//   - een campagne van twee maanden "boven het account", omdat haar twee maanden naast twaalf maanden account stonden;
//   - een pad naar doel-ROAS voor een campagne met 12 "conversies" (chatstarts en leads) en één verkoop per maand;
//   - kosten per apparaat onder het label "conversiewaarde";
//   - #42 noemde de campagne van vandaag als bron van plaatsingen van een gestopte campagne, #36 zei "als er weer campagnes
//     komen" terwijl er al een draaide;
//   - #18 telde de zoektermen van een gepauzeerde campagne niet, haar kosten wel; #19 noemde haar zoekwoorden; #9 zei over
//     dezelfde kosten iets anders dan #11;
//   - het doel van nu stond naast de prestatie van november, en "haalt haar doel" bij 561% tegen 600%;
//   - een meetbreuk door conversiedoelen op campagneniveau werd toegeschreven aan een kolomwissel van een andere actie.
//
// Elk blok speelt dat na op VERZONNEN accounts (verzonnen namen, id's en bedragen) en faalt op de code van vóór deze
// reparatie (3174bdf). Geen cijfers of namen van een echte klant.

import { FakeSupabase } from "../decision/__fake_supabase";
import { doelInVenster, leesDoelWijziging, runSecondOpinionAudit } from "./evaluator";
import { campagneDoelBreuken, type ActieInfo, type ActieMaandRij } from "./conversiemix";
import { meetcontrole, type MaandRij } from "./meetcontrole";

let passed = 0, failed = 0;
const check = (name: string, cond: boolean, detail = "") => {
  if (cond) { passed++; console.log(`  ok  ${name}`); }
  else { failed++; console.log(`  FAIL  ${name}  ${detail.slice(0, 2500)}`); }
};

global.fetch = (async () => { throw new Error("geen netwerk in deze test"); }) as unknown as typeof fetch;

const VANDAAG = "2026-12-17";
const NOV = "2026-11-01";
const DEC = "2026-12-01";
const VERS = "2026-12-17T07:10:00Z";

/** "2024-12-01" t/m "2026-11-01". */
const MAANDEN = Array.from({ length: 24 }, (_, i) => {
  const d = new Date(Date.UTC(2024, 11 + i, 1));
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}-01`;
});

interface Maand { kosten: number; verkopen: number; waarde: number; leads?: number }

interface Campagne {
  naam: string;
  id: string;
  type: "SEARCH" | "SHOPPING" | "PERFORMANCE_MAX" | "DEMAND_GEN";
  strategie: string;
  doel?: number;
  budget: number;
  aanbevolen?: number;
  redenen?: string;
  /** Cijfers per maand; een maand zonder cijfers: geen kosten. */
  maand: (m: string) => Maand | null;
  budgetVerlies?: number;
  rankVerlies?: number;
  /** De benutting van het budget in de lopende maand (ads_campaign_impression_share, december). */
  benutting?: number;
  start?: string;
  /** Zonder metadata: de campagne staat nu niet meer aan (en haar strategie is onbekend). */
  gestopt?: boolean;
  /** Met een verouderde metadatarij (een eerdere sync): nu niet meer ingeschakeld, strategie wel bekend. */
  metaOud?: boolean;
}

interface Account {
  klant: string;
  naam: string;
  campagnes: Campagne[];
  /** Een tweede actie in de kolom naast de aankoop (een gemengd account): een belverzoek (lead) of een winkelwagenpagina (micro). */
  metLeads?: boolean | "micro";
  apparaten?: Array<{ device: string; cost: number; conversions: number; conversions_value: number }>;
  plaatsingen?: Array<{ campaign_name: string; placement: string; month: string; cost: number; conversions: number }>;
  zoektermen?: Array<{ campaign_name: string; search_term: string; cost: number; conversions: number }>;
  zoekwoorden?: Array<{ campaign_name: string; keyword_text: string; quality_score: number; cost: number }>;
  wijzigingen?: Array<{ campaign_name: string; change_datetime: string; resource_type: string; old_value: string; new_value: string }>;
}

function zaai(sb: FakeSupabase, a: Account) {
  sb.seed("accounts", [{ client_id: a.klant, name: a.naam, source: "google-ads", external_id: a.klant.replace("gads-", ""), agency_id: null, currency: "USD" }]);
  const per = (m: string) => a.campagnes.map((c) => c.maand(m)).filter((x): x is Maand => !!x);
  sb.seed("ads_account_monthly", [...MAANDEN, DEC].map((month) => {
    const xs = per(month === DEC ? NOV : month);
    const f = month === DEC ? 0.5 : 1;
    return { client_id: a.klant, month, cost: f * xs.reduce((s, x) => s + x.kosten, 0), conversions: f * xs.reduce((s, x) => s + x.verkopen + (x.leads ?? 0), 0), conversions_value: f * xs.reduce((s, x) => s + x.waarde, 0) };
  }));
  const acties = [{ client_id: a.klant, conversion_action_id: "1", name: "Aankoop", category: "PURCHASE", status: "ENABLED", type: "WEBPAGE", origin: "WEBSITE", ga4_event_name: null, primary_for_goal: true, include_in_conversions_metric: true }];
  const micro = a.metLeads === "micro";
  const tweede = micro ? "Winkel (web) winkelwagen_pagina" : "Belverzoek";
  const perTweede = micro ? 0.01 : 20;
  if (a.metLeads) acties.push({ client_id: a.klant, conversion_action_id: "2", name: tweede, category: micro ? "DEFAULT" : "PHONE_CALL_LEAD", status: "ENABLED", type: micro ? "GOOGLE_ANALYTICS_4_CUSTOM" : "WEBPAGE", origin: "WEBSITE", ga4_event_name: (micro ? "winkelwagen_pagina" : null) as never, primary_for_goal: true, include_in_conversions_metric: true });
  sb.seed("ads_conversion_actions", acties);
  sb.seed("ads_conversion_action_monthly", MAANDEN.flatMap((month) => a.campagnes.flatMap((c) => {
    const x = c.maand(month);
    if (!x) return [];
    const r = [{ client_id: a.klant, month, campaign_id: c.id, campaign_name: c.naam, conversion_action_id: "1", conversion_action_name: "Aankoop", conversions: x.verkopen, conversions_value: x.waarde, all_conversions: x.verkopen }];
    if (a.metLeads && x.leads) r.push({ client_id: a.klant, month, campaign_id: c.id, campaign_name: c.naam, conversion_action_id: "2", conversion_action_name: tweede, conversions: x.leads, conversions_value: x.leads * perTweede, all_conversions: x.leads });
    return r;
  })));
  sb.seed("ads_campaign_metadata", a.campagnes.filter((c) => !c.gestopt || c.metaOud).map((c) => ({
    client_id: a.klant, campaign_id: c.id, campaign_name: c.naam, campaign_type: c.type, bidding_strategy: c.strategie, bidding_strategy_target: c.doel ?? 0,
    bidding_target_bron: c.doel ? "campagne" : "geen", bidding_strategy_system_status: "ENABLED",
    budget_amount: c.budget, budget_recommended: c.aanbevolen ?? null, budget_period: "DAILY",
    serving_status: "SERVING", primary_status: c.redenen ? "LIMITED" : "ELIGIBLE", primary_status_reasons: c.redenen ?? null,
    geo_target_positive: "PRESENCE", start_date_time: c.start ?? "2024-01-01 00:00:00", experiment_type: "BASE", updated_at: c.metaOud ? "2026-12-01T07:10:00Z" : VERS,
  })));
  sb.seed("ads_campaign_monthly", MAANDEN.slice(12).flatMap((month) => a.campagnes.flatMap((c) => {
    const x = c.maand(month);
    return x ? [{ client_id: a.klant, month, campaign_id: c.id, campaign_name: c.naam, campaign_type: c.type, cost: x.kosten, conversions: x.verkopen + (x.leads ?? 0), conversions_value: x.waarde + (x.leads ?? 0) * (a.metLeads === "micro" ? 0.01 : 20) }] : [];
  })));
  sb.seed("ads_campaign_impression_share", [
    ...a.campagnes.filter((c) => c.budgetVerlies != null || c.rankVerlies != null).map((c) => ({
      client_id: a.klant, month: NOV, campaign_name: c.naam, campaign_type: c.type, search_budget_lost_is: c.budgetVerlies ?? 0, search_rank_lost_is: c.rankVerlies ?? 0.1, daily_budget: null, budget_utilization: null,
    })),
    ...a.campagnes.filter((c) => c.benutting != null).map((c) => ({
      client_id: a.klant, month: DEC, campaign_name: c.naam, campaign_type: c.type, search_budget_lost_is: 0.1, search_rank_lost_is: 0.5, daily_budget: c.budget, budget_utilization: c.benutting,
    })),
  ]);
  if (a.apparaten) sb.seed("ads_device_performance_monthly", a.apparaten.map((r) => ({ client_id: a.klant, month: NOV, level: "account", ...r })));
  if (a.plaatsingen) sb.seed("ads_video_placements", a.plaatsingen.map((r, i) => ({ id: i + 1, client_id: a.klant, display_name: null, ...r })));
  if (a.zoektermen) sb.seed("ads_search_terms_monthly", a.zoektermen.map((r, i) => ({ id: i + 1, client_id: a.klant, month: NOV, clicks: 10, conversions_value: 0, ...r })));
  if (a.zoekwoorden) sb.seed("ads_keyword_performance_monthly", a.zoekwoorden.map((r, i) => ({ id: i + 1, client_id: a.klant, month: NOV, match_type: "EXACT", ad_group_name: "Groep", impressions: 100, clicks: 10, conversions: 0, ...r })));
  if (a.wijzigingen) sb.seed("ads_change_history", a.wijzigingen.map((r, i) => ({ id: `w${i}`, client_id: a.klant, ...r })));
}

async function run(a: Account) {
  const sb = new FakeSupabase();
  zaai(sb, a);
  const result = await runSecondOpinionAudit(sb as never, a.klant, "full", undefined, { vandaag: VANDAAG, koppeling: null });
  const rij = (id: number) => result.rows.find((r) => r.templateId === id)!;
  return { result, rij };
}

const elke = (m: Maand) => () => m;

// ── Account 1: "Haardhuis", een webshop met een merkcampagne en een PMax. ──
const MERK = "Zoek | Merk - tROAS";
const SCHAAL = "Zoek | Schalen";
const GESTOPT_ZOEK = "Zoek | Kussens Kerst";
const haardhuis: Account = {
  klant: "gads-9990005001", naam: "Haardhuis",
  campagnes: [
    // Google meldt nu budgetbeperking; in november 0% verlies door budget en 26% door ranking; doel-ROAS 20, gehaald ~50;
    // en deze maand gebruikt hij maar 46% van zijn budget.
    { naam: MERK, id: "11", type: "SEARCH", strategie: "MAXIMIZE_CONVERSION_VALUE", doel: 20, budget: 100, aanbevolen: 130, redenen: "BUDGET_CONSTRAINED", maand: elke({ kosten: 1000, verkopen: 40, waarde: 50000 }), budgetVerlies: 0, rankVerlies: 0.26, benutting: 0.46 },
    // Budgetbeperkt in november, rendabel, maar ranking verliest meer: het kopje moet de ranking noemen.
    { naam: SCHAAL, id: "12", type: "SEARCH", strategie: "MAXIMIZE_CONVERSION_VALUE", doel: 5, budget: 400, maand: elke({ kosten: 9000, verkopen: 60, waarde: 60000 }), budgetVerlies: 0.24, rankVerlies: 0.67 },
    // Een gepauzeerde zoekcampagne (geen metadata meer) met kosten, zoektermen en de duurste lage-QS-zoekwoorden in november.
    { naam: GESTOPT_ZOEK, id: "13", type: "SEARCH", strategie: "MAXIMIZE_CONVERSION_VALUE", budget: 50, gestopt: true, maand: elke({ kosten: 1500, verkopen: 3, waarde: 2000 }) },
  ],
  apparaten: [
    { device: "MOBILE", cost: 6000, conversions: 50, conversions_value: 70000 },
    { device: "DESKTOP", cost: 5000, conversions: 50, conversions_value: 40000 },
    { device: "TABLET", cost: 500, conversions: 3, conversions_value: 2000 },
  ],
  zoektermen: [
    { campaign_name: SCHAAL, search_term: "schaal beton", cost: 4000, conversions: 20 },
    { campaign_name: GESTOPT_ZOEK, search_term: "kerstkussen buiten", cost: 1200, conversions: 1 },
  ],
  zoekwoorden: [
    { campaign_name: GESTOPT_ZOEK, keyword_text: "kerstkussen", quality_score: 2, cost: 800 },
    { campaign_name: SCHAAL, keyword_text: "betonschaal rond", quality_score: 4, cost: 300 },
    { campaign_name: SCHAAL, keyword_text: "schaal tuin", quality_score: 8, cost: 3000 },
    { campaign_name: MERK, keyword_text: "haardhuis", quality_score: 10, cost: 900 },
  ],
  wijzigingen: [
    // Het doel van de schalencampagne ging in november van 6 naar 5,4 en staat nu op 5 (na het venster).
    { campaign_name: SCHAAL, change_datetime: "2026-11-26T04:12:06Z", resource_type: "CAMPAIGN", old_value: JSON.stringify({ campaign: { maximizeConversionValue: { targetRoas: 6 } } }), new_value: JSON.stringify({ campaign: { maximizeConversionValue: { targetRoas: 5.4 } } }) },
    { campaign_name: SCHAAL, change_datetime: "2026-12-05T10:00:00Z", resource_type: "CAMPAIGN", old_value: JSON.stringify({ campaign: { maximizeConversionValue: { targetRoas: 5.4 } } }), new_value: JSON.stringify({ campaign: { maximizeConversionValue: { targetRoas: 5 } } }) },
    { campaign_name: MERK, change_datetime: "2026-12-13T03:49:26Z", resource_type: "CAMPAIGN_BUDGET", old_value: JSON.stringify({ campaignBudget: { amountMicros: "75000000" } }), new_value: JSON.stringify({ campaignBudget: { amountMicros: "100000000" } }) },
  ],
};

// ── Account 2: "Flessenwinkel", gemengd (winkelwagenpagina's naast aankopen), een jonge campagne in een zwak jaar. ──
const JONG = "Flessen PMax nieuw";
const OUD = "Verkoop PMax";
const flessen: Account = {
  klant: "gads-9990005002", naam: "Flessenwinkel", metLeads: "micro",
  campagnes: [
    // Alleen oktober en november; ROAS 3,9. Het account deed in die twee maanden ~4,8, over twaalf maanden ~3,4 (door een
    // oude, zwakke campagne die in september stopte).
    { naam: JONG, id: "21", type: "PERFORMANCE_MAX", strategie: "MAXIMIZE_CONVERSION_VALUE", doel: 3.7, budget: 50, aanbevolen: 100, maand: (m) => m >= "2026-10-01" ? { kosten: 1500, verkopen: 95, waarde: 5850, leads: 300 } : null, budgetVerlies: 0.68, rankVerlies: 0.28 },
    // Het hele jaar ROAS ~5,7 tegen een doel van 6, en 57% verlies door ranking.
    { naam: OUD, id: "22", type: "PERFORMANCE_MAX", strategie: "MAXIMIZE_CONVERSION_VALUE", doel: 6, budget: 50, aanbevolen: 100, maand: elke({ kosten: 1400, verkopen: 200, waarde: 8000, leads: 400 }), budgetVerlies: 0.35, rankVerlies: 0.57 },
    { naam: "Flessen PMax oud", id: "23", type: "PERFORMANCE_MAX", strategie: "MAXIMIZE_CONVERSION_VALUE", budget: 100, gestopt: true, maand: (m) => m <= "2026-09-01" ? { kosten: 3000, verkopen: 100, waarde: 6000, leads: 300 } : null },
  ],
};

// ── Account 3: "Bankenhal", een meubelzaak die vooral leads telt en weinig verkoopt, op handmatige CPC. ──
const BANK_TOF = "Zoek | Banken TOF";
const bankenhal: Account = {
  klant: "gads-9990005003", naam: "Bankenhal", metLeads: true,
  campagnes: [
    // 12 conversies per maand in de kolom, waarvan 1 verkoop.
    { naam: BANK_TOF, id: "31", type: "SEARCH", strategie: "MANUAL_CPC", budget: 200, maand: elke({ kosten: 6000, verkopen: 1, waarde: 9000, leads: 11 }), budgetVerlies: 0.05, rankVerlies: 0.05 },
    { naam: "Zoek | Banken BOF", id: "32", type: "SEARCH", strategie: "MAXIMIZE_CONVERSIONS", budget: 100, maand: elke({ kosten: 2000, verkopen: 1, waarde: 6000, leads: 15 }) },
  ],
};

// ── Account 4: "Bioscoopstoel", plaatsingen van een gestopte Demand Gen-campagne; nu draait een nieuwe. ──
const RM_OUD = "Remarketing Twee";
const RM_NIEUW = "Remarketing Drie";
const stoel: Account = {
  klant: "gads-9990005004", naam: "Bioscoopstoel",
  campagnes: [
    { naam: "Zoek | Stoelen", id: "41", type: "SEARCH", strategie: "MAXIMIZE_CONVERSION_VALUE", budget: 300, maand: elke({ kosten: 8000, verkopen: 30, waarde: 40000 }) },
    { naam: RM_OUD, id: "42", type: "DEMAND_GEN", strategie: "MAXIMIZE_CONVERSIONS", budget: 50, gestopt: true, metaOud: true, maand: (m) => m >= "2026-09-01" ? { kosten: 1500, verkopen: 1, waarde: 900 } : null },
    { naam: RM_NIEUW, id: "43", type: "DEMAND_GEN", strategie: "MAXIMIZE_CONVERSIONS", budget: 50, start: "2026-12-08 00:00:00", maand: () => null },
  ],
  plaatsingen: [
    { campaign_name: RM_OUD, placement: "weerapp.example", month: "2026-10-01", cost: 200, conversions: 0 },
    { campaign_name: RM_OUD, placement: "weerapp.example", month: NOV, cost: 150, conversions: 0 },
    { campaign_name: RM_OUD, placement: "mail.portaal.example", month: NOV, cost: 60, conversions: 0 },
    { campaign_name: RM_OUD, placement: "nieuws.example", month: NOV, cost: 300, conversions: 1 },
  ],
};

async function blokBudget() {
  console.log("1. #12: budgetadvies alleen als het budget de rem is");
  const h = await run(haardhuis);
  const t = h.rij(12).comments;
  check("de merkcampagne krijgt geen 'verhoog stapsgewijs' en geen 'rendabel genoeg'", !/(stapsgewijs richting het aanbevolen budget|Rendabel genoeg voor meer budget)[^.]*Zoek \| Merk/.test(t), t);
  check("de merkcampagne krijgt het advies het doel stapsgewijs te verlagen, met het verlies door ranking", t.includes(`${MERK} (budget 0%, ranking 26%): de doel-ROAS van nu (2.000%) remt`) && t.includes("verlaag het doel stapsgewijs"), t);
  check("de kop van een campagne noemt ook het verlies door ranking", t.includes(`${SCHAAL} (24% verlies door budget, 67% door ranking`), t);
  check("het budget van nu heet zo, met de wijziging uit de geschiedenis", t.includes("budget nu US$100 per dag (gewijzigd: 13 dec US$75 naar US$100)"), t);

  // Zonder rankingprobleem, maar met een budget dat deze maand maar voor 46% opgaat: geen advies om te verhogen. (Sinds de
  // review van 17 december 2026 tegen het budget dat op elke dag gold: 75 tot de 13e, daarna 100, dus 56%.)
  const onder: Account = { ...haardhuis, klant: "gads-9990005011", campagnes: [{ ...haardhuis.campagnes[0], doel: undefined, rankVerlies: 0.05, budgetVerlies: 0.3 }, haardhuis.campagnes[1]] };
  const o = (await run(onder)).rij(12).comments;
  check("een budget dat nu niet opgaat (46%) krijgt geen 'meer budget'", !/(stapsgewijs richting het aanbevolen budget|Rendabel genoeg voor meer budget)[^.]*Zoek \| Merk/.test(o) && o.includes("Het budget van nu wordt niet opgemaakt") && o.includes("benutting 56%"), o);
}

async function blokPeriodes() {
  console.log("2. #12 en #11: campagne en account over dezelfde maanden");
  const f = await run(flessen);
  const t = f.rij(12).comments;
  check("de jonge campagne is geen kandidaat 'boven het account' (twee maanden tegen twee maanden)", !/Boven het account[^.]*Flessen PMax nieuw/.test(t), t);
  check("de tekst zegt over welke maanden en noemt het account in dezelfde maanden", t.includes("verkoop-ROAS 3,90× uit 190 verkopen in okt 2026 t/m nov 2026, account in dezelfde maanden 4,78×"), t);
  check("de campagne die 57% op ranking verliest bij een doel dat ze nadert, krijgt 'verlaag het doel'", t.includes(`${OUD} (budget 35%, ranking 57%): de doel-ROAS van nu (600%) remt`), t);
  check("winkelwagenpagina's heten geen 'lead'", !t.includes("CPA per lead") && !t.includes("niet de leads") && t.includes("inclusief micro-acties"), t);
  check("geen voorbehoud 'per campagne zijn het er weinig' bij honderden verkopen", !t.includes("per campagne zijn het er weinig"), t);
  const e = f.rij(11).comments;
  check("#11 zet het eigen bereik bij de jonge campagne", /Flessen PMax nieuw': doel-ROAS 370%, gehaald [\d.]+% \(okt 2026 t\/m nov 2026\)/.test(e), e);
}

async function blokWaardebieden() {
  console.log("3. #11: bieden op waarde telt verkopen, niet leads");
  const b = await run(bankenhal);
  const t = b.rij(11).comments;
  check("12 conversies met 1 verkoop per maand krijgen geen pad naar een doel-ROAS op 'conversies'", !t.includes("een doel-ROAS zodra hij rond 15 conversies per maand haalt") && t.includes("verkopen per maand"), t);
  check("de vaste volgorde: eerst de kolom, dan de leadwaarden, dan het bieden", t.includes("(1) de conversiekolom op orde (#9)") && t.includes("(2) de leads een waarde") && t.includes("(3) dan pas Conversiewaarde maximaliseren"), t);
  check("de huidige leadwaarde staat erbij", t.includes("Belverzoek US$20"), t);
}

async function blokApparaat() {
  console.log("4. #11 per apparaat: kosten heten kosten");
  const h = await run(haardhuis);
  const t = h.rij(11).comments;
  const deel = t.slice(t.indexOf("Per apparaat"));
  check("elk apparaat noemt kosten en waarde apart", /mobiel US\$6\.000 kosten, US\$70\.000 waarde \(ROAS/.test(deel) && /desktop US\$5\.000 kosten, US\$40\.000 waarde/.test(deel), deel);
  check("geen bedrag per apparaat zonder woord erbij", !/(mobiel|desktop) US\$[\d.]+ \(/.test(deel), deel);
}

async function blokPlaatsingen() {
  console.log("5. #42 en #36: plaatsingen uit het venster, de campagne van nu apart");
  const s = await run(stoel);
  const t42 = s.rij(42).comments;
  check("#42 noemt de gestopte campagne als bron van de plaatsingen", t42.includes(`op ${RM_OUD} (staat nu niet meer aan)`), t42);
  check("#42 noemt de nieuwe campagne apart, als stand van vandaag", t42.includes(`Nu actief met plaatsingen (stand van vandaag, nog niet in dat venster): ${RM_NIEUW}`), t42);
  check("#42 schrijft de plaatsingen niet toe aan de nieuwe campagne", !t42.startsWith(`1 campagne(s) met plaatsingen (${RM_NIEUW}`), t42);
  const t36 = s.rij(36).comments;
  check("#36 zegt niet 'als er weer campagnes op plaatsingen komen' terwijl er een draait, en noemt die campagne", !t36.includes("als er weer campagnes op plaatsingen komen") && t36.includes(`${RM_NIEUW} draait nu wel op plaatsingen`), t36);
}

async function blokCampagneset() {
  console.log("6. #18, #19, #9: één campagneset");
  const h = await run(haardhuis);
  const t18 = h.rij(18).comments;
  check("#18 telt de zoektermen van de gepauzeerde campagne mee in de teller (dekking over dezelfde set als de noemer)", t18.includes("(Search, 2 termen") && t18.includes(`ook de campagne die nu niet meer aan staat (${GESTOPT_ZOEK})`), t18);
  const t19 = h.rij(19).comments;
  check("#19 noemt geen zoekwoord van de gepauzeerde campagne bij de laagste QS", !t19.includes("'kerstkussen'") && t19.includes("'betonschaal rond'"), t19);
  check("#19 zegt dat de gepauzeerde campagne niet meetelt", t19.includes(`Niet meegeteld: de zoekwoorden van 1 campagne(s) die nu niet meer aan staan (${GESTOPT_ZOEK})`), t19);
  const t9 = h.rij(9).comments;
  check("#9 zegt over de kosten van de gepauzeerde campagne hetzelfde als #11, zonder 'sturen niet'", t9.includes("zat op campagnes die nu niet meer aan staan") && !t9.includes("zonder bekende strategie"), t9);
}

async function blokDoelVenster() {
  console.log("7. #11: het doel van het venster naast het doel van nu, en drie standen");
  const h = await run(haardhuis);
  const t = h.rij(11).comments;
  check("het doel van nu heet zo, met het doel in november erbij", t.includes(`'${SCHAAL}': doel-ROAS nu 500% (in november 2026 eerst 600%, vanaf 26 nov 540%; daarna op 5 dec naar 500%)`), t);
  const f = await run(flessen);
  const e = f.rij(11).comments;
  check("'haalt haar doel' niet bij een ROAS onder het doel", !/Elke campagne met kosten biedt op conversies en haalt haar doel/.test(e) || !/gehaald (5\d\d)%[^;]*Verkoop PMax|Verkoop PMax': doel-ROAS 600%, gehaald 5\d\d%/.test(e), e);
  check("binnen 20% onder het doel staat er met naam", !/Verkoop PMax': doel-ROAS 600%, gehaald 5\d\d%/.test(e) || e.includes("binnen 20% onder het doel"), e);

  console.log("   en de lezer van de wijzigingsgeschiedenis");
  const w = leesDoelWijziging({ campaign_name: "A", change_datetime: "2026-11-26T04:12:06Z", resource_type: "CAMPAIGN", old_value: '{"campaign":{"targetRoas":{"targetRoas":4}}}', new_value: '{"campaign":{"targetRoas":{"targetRoas":3.5}}}' });
  check("doel-ROAS onder targetRoas", !!w && w.soort === "roas" && w.oud === 4 && w.nieuw === 3.5 && w.datum === "2026-11-26", JSON.stringify(w));
  const c = leesDoelWijziging({ campaign_name: "B", change_datetime: "2026-11-02T00:00:00Z", resource_type: "CAMPAIGN", old_value: '{"campaign":{"maximizeConversions":{"targetCpaMicros":"45000000"}}}', new_value: '{"campaign":{"maximizeConversions":{"targetCpaMicros":"40000000"}}}' });
  check("doel-CPA in micros", !!c && c.soort === "cpa" && c.oud === 45 && c.nieuw === 40, JSON.stringify(c));
  check("een statuswijziging is geen doel", leesDoelWijziging({ campaign_name: "C", change_datetime: "2026-11-13T00:00:00Z", resource_type: "CAMPAIGN", old_value: '{"campaign":{"status":"ENABLED"}}', new_value: '{"campaign":{"status":"PAUSED"}}' }) === null);
  const iv = doelInVenster([w!], "A", "roas", "2026-11-01", "2026-11-30");
  check("in het venster gold 4 het langst (25 dagen tegen 5)", !!iv && iv.meest === 4 && iv.begin === 4 && iv.eind === 3.5, JSON.stringify(iv));
}

const N = (m: string, campagne: string, actie: string, conv: number, alle: number): ActieMaandRij => ({ month: m, campaign_name: campagne, conversion_action_id: actie, conversion_action_name: actie, conversions: conv, conversions_value: 0, all_conversions: alle });

function blokCampagnedoelen() {
  console.log("8. #50: conversiedoelen op campagneniveau");
  const acties: ActieInfo[] = [
    { id: "bel", name: "Belimport", category: "CONTACT", status: "ENABLED", type: "UPLOAD_CLICKS", primaryForGoal: true, includeInConversionsMetric: true },
    { id: "ga4", name: "Bellen GA4", category: "PHONE_CALL_LEAD", status: "ENABLED", type: "GOOGLE_ANALYTICS_4_CUSTOM", primaryForGoal: false, includeInConversionsMetric: false, ga4EventName: "bellen" },
    { id: "vk", name: "Verkoop", category: "PURCHASE", status: "ENABLED", type: "UPLOAD_CLICKS", primaryForGoal: true, includeInConversionsMetric: true },
  ];
  const rijen: ActieMaandRij[] = [];
  for (const m of MAANDEN) {
    const na = m >= "2026-02-01" && m <= "2026-08-01";
    // Campagne A telt de belactie gewoon; B en C vanaf februari niet meer in de kolom, wel in alle conversies.
    rijen.push(N(m, "Zoek A", "bel", 30, 31));
    rijen.push(N(m, "Zoek B", "bel", na ? 0 : 25, 25));
    rijen.push(N(m, "Zoek C", "bel", na ? 0 : 12, 12));
    rijen.push(N(m, "Zoek A", "ga4", m < "2026-02-01" ? 30 : 0, 30));
    rijen.push({ ...N(m, "Zoek A", "vk", 5, 5), conversions_value: 20000 });
  }
  const d = campagneDoelBreuken(rijen, acties, (m) => m >= "2025-12-01" && m <= NOV);
  check("de belactie heeft conversiedoelen op campagneniveau in B en C, niet in A", d.length === 1 && d[0].naam === "Belimport" && d[0].campagnes.map((c) => c.campagne).sort().join(",") === "Zoek B,Zoek C", JSON.stringify(d));
  check("het moment is februari 2026", d[0]?.van === "2026-02-01" && d[0]?.tot === "2026-08-01", JSON.stringify(d[0]));

  // Een kolomwissel op accountniveau raakt elke campagne tegelijk: dat is geen campagnedoel.
  const overal = rijen.map((r) => r.conversion_action_id === "bel" && r.month >= "2026-02-01" && r.month <= "2026-08-01" ? { ...r, conversions: 0 } : r);
  check("een actie die in elke campagne tegelijk stopt met tellen, is geen campagnedoel", campagneDoelBreuken(overal, acties, (m) => m >= "2025-12-01" && m <= NOV).length === 0);

  // In de meetcontrole: de sprong krijgt de juiste oorzaak, en 'volledig' als alle conversies vlak bleven.
  const kosten = new Map<string, number>();
  const maandRijen: MaandRij[] = MAANDEN.map((m) => {
    kosten.set(m, 20000);
    const conv = rijen.filter((r) => r.month === m && r.conversion_action_id !== "ga4").reduce((s, r) => s + Number(r.conversions), 0);
    return { month: m, cost: 20000, conversions: conv, conversions_value: 100000 } as MaandRij;
  });
  const mc = meetcontrole(maandRijen, NOV, true, (n) => `$${Math.round(n)}`, { acties, rijen });
  check("#50 noemt de campagnes en 'conversiedoelen op campagneniveau'", mc.comments.includes("conversiedoelen op campagneniveau") && mc.comments.includes("Zoek B") && mc.comments.includes("Zoek C"), mc.comments);
  check("#50 schrijft de sprong niet alleen toe aan de wissel van de andere actie", !/Belimport' telde rond [a-z]+ 2026 van gemiddeld [\d,]+ naar [\d,]+ per maand \([^)]*\), in de maand waarin 'Bellen GA4'/.test(mc.comments), mc.comments);
}

async function main() {
  await blokBudget();
  await blokPeriodes();
  await blokWaardebieden();
  await blokApparaat();
  await blokPlaatsingen();
  await blokCampagneset();
  await blokDoelVenster();
  blokCampagnedoelen();
  console.log(`\n${passed} geslaagd, ${failed} gefaald`);
  process.exit(failed > 0 ? 1 : 0);
}

main().catch((e) => { console.error(e); process.exit(1); });
