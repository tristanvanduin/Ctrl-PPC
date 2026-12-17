// De Second Opinion na de review van claude/r9-so-budget-periodes (17 december 2026). Geen netwerk, geen database
// (FakeSupabase), geen model. Draaien:
//   tsx --tsconfig ./tsconfig.json lib/second-opinion/__budget_periodes_review_test.ts
//
// WAAROM DEZE TEST BESTAAT
//
// De reparatie "budget en bieden op de echte rem" (f2b5cd1) sloeg op echte data door naar de andere kant, en liet een paar
// gaten open:
//   1. een PMax met budgetbeperking die zijn budget opmaakte, kreeg "verlaag het doel" op het verlies door ranking van
//      alleen het zoekdeel, en verloor zo zijn terechte budgetadvies;
//   2. de doel-CPA-tak toetste het doel niet: een campagne met een CPA ver boven haar doel kreeg "verhoog de doel-CPA";
//   3. het doel van nu stond naast de ROAS over twaalf maanden (en het verlies op ranking van november), terwijl de jury
//      om een toets op de laatste 1-3 maanden vroeg;
//   4. de benutting van de lopende maand rekende tegen het budget van nu, ook als dat midden in de maand veranderde, en
//      won stil van een verlies door budget in dezelfde maand;
//   5. de leadwaarden lieten precies de actie weg die bijna niets meegeeft terwijl er een standaardwaarde is ingesteld;
//   6. #18 adviseerde zoektermen van een gepauzeerde campagne uit te sluiten;
//   7. de wijzigingsgeschiedenis werd oplopend met een limiet gelezen (bij afkappen vielen de nieuwste weg), een nieuw
//      budget heette "eerst ?", en "vooral leads" stond er ook bij een kolom vol micro-acties.
//
// Elk blok speelt dat na op VERZONNEN accounts (verzonnen namen, id's en bedragen) en faalt op f2b5cd1. Geen cijfers of
// namen van een echte klant.

import { FakeSupabase } from "../decision/__fake_supabase";
import { runSecondOpinionAudit, wijzigingenUitLezing, WIJZIGING_MAX } from "./evaluator";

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

interface Maand { kosten: number; verkopen: number; waarde: number; leads?: number; bellen?: number }

interface Campagne {
  naam: string;
  id: string;
  type: "SEARCH" | "PERFORMANCE_MAX";
  strategie: string;
  doel?: number;
  budget: number;
  aanbevolen?: number;
  redenen?: string;
  maand: (m: string) => Maand | null;
  budgetVerlies?: number;
  rankVerlies?: number;
  /** De benutting in de lopende maand (december), zoals de sync haar rekent: tegen het budget van nu. */
  benutting?: number;
  /** Het verlies door budget in de lopende maand. */
  budgetVerliesNu?: number;
  gestopt?: boolean;
}

interface Account {
  klant: string;
  naam: string;
  campagnes: Campagne[];
  /** "aankoop": een webshop; "lead": alleen een formulier (geen waarde). */
  hoofd: "aankoop" | "lead";
  /** Een tweede actie in de kolom naast de aankoop: micro (winkelwagenpagina) of lead (belverzoek, 20 per stuk). */
  tweede?: "micro" | "lead";
  /** Een belactie in de kolom met een standaardwaarde van 50, die per conversie bijna niets meegeeft. */
  bellen?: boolean;
  zoektermen?: Array<{ campaign_name: string; search_term: string; cost: number; conversions: number }>;
  wijzigingen?: Array<{ campaign_name: string; change_datetime: string; resource_type: string; old_value: string; new_value: string }>;
}

const budgetJson = (n: number) => JSON.stringify({ campaignBudget: { amountMicros: String(n * 1_000_000) } });

function zaai(sb: FakeSupabase, a: Account) {
  sb.seed("accounts", [{ client_id: a.klant, name: a.naam, source: "google-ads", external_id: a.klant.replace("gads-", ""), agency_id: null, currency: "USD" }]);
  const per = (m: string) => a.campagnes.map((c) => c.maand(m)).filter((x): x is Maand => !!x);
  const tweedeWaarde = a.tweede === "micro" ? 0.01 : 20;
  const kolom = (x: Maand) => x.verkopen + (x.leads ?? 0) + (x.bellen ?? 0);
  const kolomWaarde = (x: Maand) => x.waarde + (x.leads ?? 0) * tweedeWaarde + (x.bellen ?? 0) * 0.5;
  sb.seed("ads_account_monthly", [...MAANDEN, DEC].map((month) => {
    const xs = per(month === DEC ? NOV : month);
    const f = month === DEC ? 0.5 : 1;
    return { client_id: a.klant, month, cost: f * xs.reduce((s, x) => s + x.kosten, 0), conversions: f * xs.reduce((s, x) => s + kolom(x), 0), conversions_value: f * xs.reduce((s, x) => s + kolomWaarde(x), 0) };
  }));
  const acties: Array<Record<string, unknown>> = [a.hoofd === "aankoop"
    ? { client_id: a.klant, conversion_action_id: "1", name: "Aankoop", category: "PURCHASE", status: "ENABLED", type: "WEBPAGE", origin: "WEBSITE", ga4_event_name: null, primary_for_goal: true, include_in_conversions_metric: true }
    : { client_id: a.klant, conversion_action_id: "1", name: "Offerteformulier", category: "SUBMIT_LEAD_FORM", status: "ENABLED", type: "WEBPAGE", origin: "WEBSITE", ga4_event_name: null, primary_for_goal: true, include_in_conversions_metric: true }];
  const micro = a.tweede === "micro";
  const tweedeNaam = micro ? "Winkel (web) winkelwagen_pagina" : "Belverzoek";
  if (a.tweede) acties.push({ client_id: a.klant, conversion_action_id: "2", name: tweedeNaam, category: micro ? "DEFAULT" : "PHONE_CALL_LEAD", status: "ENABLED", type: micro ? "GOOGLE_ANALYTICS_4_CUSTOM" : "WEBPAGE", origin: "WEBSITE", ga4_event_name: micro ? "winkelwagen_pagina" : null, primary_for_goal: true, include_in_conversions_metric: true });
  if (a.bellen) acties.push({ client_id: a.klant, conversion_action_id: "3", name: "Telefoontje", category: "PHONE_CALL_LEAD", status: "ENABLED", type: "CLICK_TO_CALL", origin: "CALL_FROM_ADS", ga4_event_name: null, primary_for_goal: true, include_in_conversions_metric: true, default_value: 50, always_use_default_value: false });
  sb.seed("ads_conversion_actions", acties);
  sb.seed("ads_conversion_action_monthly", MAANDEN.flatMap((month) => a.campagnes.flatMap((c) => {
    const x = c.maand(month);
    if (!x) return [];
    const r = [{ client_id: a.klant, month, campaign_id: c.id, campaign_name: c.naam, conversion_action_id: "1", conversion_action_name: String(acties[0].name), conversions: x.verkopen, conversions_value: x.waarde, all_conversions: x.verkopen }];
    if (a.tweede && x.leads) r.push({ client_id: a.klant, month, campaign_id: c.id, campaign_name: c.naam, conversion_action_id: "2", conversion_action_name: tweedeNaam, conversions: x.leads, conversions_value: x.leads * tweedeWaarde, all_conversions: x.leads });
    if (a.bellen && x.bellen) r.push({ client_id: a.klant, month, campaign_id: c.id, campaign_name: c.naam, conversion_action_id: "3", conversion_action_name: "Telefoontje", conversions: x.bellen, conversions_value: x.bellen * 0.5, all_conversions: x.bellen });
    return r;
  })));
  sb.seed("ads_campaign_metadata", a.campagnes.filter((c) => !c.gestopt).map((c) => ({
    client_id: a.klant, campaign_id: c.id, campaign_name: c.naam, campaign_type: c.type, bidding_strategy: c.strategie, bidding_strategy_target: c.doel ?? 0,
    bidding_target_bron: c.doel ? "campagne" : "geen", bidding_strategy_system_status: "ENABLED",
    budget_amount: c.budget, budget_recommended: c.aanbevolen ?? null, budget_period: "DAILY",
    serving_status: "SERVING", primary_status: c.redenen ? "LIMITED" : "ELIGIBLE", primary_status_reasons: c.redenen ?? null,
    geo_target_positive: "PRESENCE", start_date_time: "2024-01-01 00:00:00", experiment_type: "BASE", updated_at: VERS,
  })));
  sb.seed("ads_campaign_monthly", MAANDEN.slice(12).flatMap((month) => a.campagnes.flatMap((c) => {
    const x = c.maand(month);
    return x ? [{ client_id: a.klant, month, campaign_id: c.id, campaign_name: c.naam, campaign_type: c.type, cost: x.kosten, conversions: kolom(x), conversions_value: kolomWaarde(x) }] : [];
  })));
  sb.seed("ads_campaign_impression_share", [
    ...a.campagnes.filter((c) => c.budgetVerlies != null || c.rankVerlies != null).map((c) => ({
      client_id: a.klant, month: NOV, campaign_name: c.naam, campaign_type: c.type, search_budget_lost_is: c.budgetVerlies ?? 0, search_rank_lost_is: c.rankVerlies ?? 0.1, daily_budget: null, budget_utilization: null,
    })),
    ...a.campagnes.filter((c) => c.benutting != null).map((c) => ({
      client_id: a.klant, month: DEC, campaign_name: c.naam, campaign_type: c.type, search_budget_lost_is: c.budgetVerliesNu ?? 0.1, search_rank_lost_is: 0.5, daily_budget: c.budget, budget_utilization: c.benutting,
    })),
  ]);
  if (a.zoektermen) sb.seed("ads_search_terms_monthly", a.zoektermen.map((r, i) => ({ id: i + 1, client_id: a.klant, month: NOV, clicks: 10, conversions_value: 0, ...r })));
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

// ── 1. "Noordlicht": een kleine PMax met budgetbeperking die haar budget opmaakt, ver boven haar doel. ──
const KAAP = "Kaap PMax - tROAS 10";
const BREED = "Zoek | Breed";
const noordlicht = (kaap: Partial<Campagne> = {}): Account => ({
  klant: "gads-9990006001", naam: "Noordlicht", hoofd: "aankoop",
  campagnes: [
    { naam: KAAP, id: "61", type: "PERFORMANCE_MAX", strategie: "MAXIMIZE_CONVERSION_VALUE", doel: 6, budget: 20, aanbevolen: 32, redenen: "BUDGET_CONSTRAINED", maand: elke({ kosten: 600, verkopen: 4, waarde: 7000 }), benutting: 0.98, ...kaap },
    { naam: BREED, id: "62", type: "SEARCH", strategie: "MAXIMIZE_CONVERSION_VALUE", doel: 4, budget: 900, maand: elke({ kosten: 25000, verkopen: 200, waarde: 150000 }), budgetVerlies: 0.05, rankVerlies: 0.3 },
  ],
});

async function blokBudgetIsDeRem() {
  console.log("1. #12: geen 'verlaag het doel' als het budget (ook) de rem is");
  // In november 0% verlies door budget en 73% door ranking (alleen het zoekdeel), Google meldt nu budgetbeperking, en de
  // benutting van december is 98%.
  const a = noordlicht({ budgetVerlies: 0, rankVerlies: 0.73 });
  const t = (await run(a)).rij(12).comments;
  check("de PMax die haar budget opmaakt, krijgt geen 'verlaag het doel'", !t.includes(`${KAAP} (budget 0%, ranking 73%): de doel-ROAS`) && !/Kaap PMax[^;]*remt/.test(t), t);
  check("en houdt haar budgetadvies (stapsgewijs richting het aanbevolen budget, of rendabel)", /(stapsgewijs richting het aanbevolen budget|Rendabel genoeg voor meer budget)[^.]*Kaap PMax/.test(t), t);

  // Dezelfde PMax, maar de benutting is onbekend (het budget ging deze maand omhoog en weer omlaag): Google meldt
  // budgetbeperking, dus ook dan geen "verlaag het doel".
  const b = noordlicht({ budgetVerlies: 0, rankVerlies: 0.73 });
  b.wijzigingen = [
    { campaign_name: KAAP, change_datetime: "2026-12-02T09:00:00Z", resource_type: "CAMPAIGN_BUDGET", old_value: budgetJson(20), new_value: budgetJson(60) },
    { campaign_name: KAAP, change_datetime: "2026-12-06T03:00:00Z", resource_type: "CAMPAIGN_BUDGET", old_value: budgetJson(60), new_value: budgetJson(20) },
  ];
  const tb = (await run(b)).rij(12).comments;
  check("een PMax met budgetbeperking en een onbekende benutting krijgt geen 'verlaag het doel'", !/Kaap PMax[^;]*remt/.test(tb), tb);
  check("en geen 'het budget van nu wordt niet opgemaakt' (de benutting zegt niets over het budget van nu)", !/niet opgemaakt[^.]*Kaap PMax/.test(tb), tb);

  // Een zoekcampagne met budgetbeperking die haar budget opmaakt: ook geen "verlaag het doel".
  const c: Account = { ...noordlicht(), klant: "gads-9990006002", campagnes: [{ ...noordlicht().campagnes[0], naam: "Zoek | Kaap", type: "SEARCH", budgetVerlies: 0.05, rankVerlies: 0.6 }, noordlicht().campagnes[1]] };
  const tc = (await run(c)).rij(12).comments;
  check("een zoekcampagne met budgetbeperking en benutting 98% krijgt geen 'verlaag het doel'", !/Zoek \| Kaap[^;]*remt/.test(tc), tc);

  // Tegenvoorbeeld de andere kant op: dezelfde PMax die haar budget NIET opmaakt (61%), en via het vertoningsaandeel in de
  // lijst staat: dan remt het doel wel.
  const d = noordlicht({ redenen: undefined, budgetVerlies: 0.3, rankVerlies: 0.57, benutting: 0.61 });
  const td = (await run(d)).rij(12).comments;
  check("een PMax die haar budget niet opmaakt en 57% op ranking verliest, krijgt 'verlaag het doel'", td.includes(`${KAAP} (budget 30%, ranking 57%): de doel-ROAS van nu (600%) remt`), td);
}

// ── 2. "Offertehuis": leads zonder waarde, een campagne op doel-CPA ver boven haar doel. ──
const DUUR = "Zoek | Offertes tCPA";
const offertehuis = (cpaKosten: number): Account => ({
  klant: "gads-9990006003", naam: "Offertehuis", hoofd: "lead",
  campagnes: [
    // 100 leads; kosten cpaKosten x 100. Doel-CPA 50. 30% verlies door budget, 45% door ranking.
    { naam: DUUR, id: "71", type: "SEARCH", strategie: "TARGET_CPA", doel: 50, budget: cpaKosten * 100 / 30, maand: elke({ kosten: cpaKosten * 100, verkopen: 100, waarde: 0 }), budgetVerlies: 0.3, rankVerlies: 0.45 },
    { naam: "Zoek | Merk", id: "72", type: "SEARCH", strategie: "MAXIMIZE_CONVERSIONS", budget: 400, maand: elke({ kosten: 10000, verkopen: 400, waarde: 0 }) },
  ],
});

async function blokDoelCpa() {
  console.log("2. #12: de doel-CPA-tak toetst het doel");
  const t = (await run(offertehuis(100))).rij(12).comments;
  check("een CPA van 2x het doel krijgt geen 'verhoog de doel-CPA'", !t.includes("verhoog hem stapsgewijs") && !/Offertes tCPA[^;]*remt/.test(t), t);
  check("en het bod-advies (eerst de doel-CPA) blijft staan", /Eerst het bod[^.]*Offertes tCPA: verlaag eerst de doel-CPA/.test(t), t);
  const g = (await run(offertehuis(52))).rij(12).comments;
  check("een CPA vlak bij het doel (52 tegen 50) met 45% verlies door ranking krijgt wel 'de doel-CPA remt', met periode", g.includes("de doel-CPA van nu (US$50) remt: gehaald US$52 in november 2026, 45% verlies door ranking in november 2026"), g);
}

// ── 3. "Glashuis": gemengd (winkelwagenpagina's), een campagne die over twaalf maanden haar doel nadert, maar de laatste
// drie maanden ver eronder zit (en omgekeerd). ──
const GLAS = "Zoek | Glas tROAS";
const glashuis = (zwakEind: boolean): Account => ({
  klant: zwakEind ? "gads-9990006004" : "gads-9990006005", naam: "Glashuis", hoofd: "aankoop", tweede: "micro",
  campagnes: [
    // Doel-ROAS 600%. Zwak eind: dec 2025 t/m aug 2026 ROAS 7, sep t/m nov 4 (twaalf maanden ~6,25). Sterk eind: andersom
    // 4 en dan 6 (twaalf maanden ~4,5, onder 80% van het doel).
    { naam: GLAS, id: "81", type: "SEARCH", strategie: "MAXIMIZE_CONVERSION_VALUE", doel: 6, budget: 50, maand: (m) => ({ kosten: 1000, verkopen: 40, waarde: zwakEind ? (m >= "2026-09-01" ? 4000 : 7000) : (m >= "2026-09-01" ? 6000 : 4000), leads: 200 }), budgetVerlies: 0.3, rankVerlies: 0.57 },
    { naam: "Zoek | Vazen", id: "82", type: "SEARCH", strategie: "MAXIMIZE_CONVERSION_VALUE", doel: 3, budget: 300, maand: elke({ kosten: 5000, verkopen: 200, waarde: 20000, leads: 600 }) },
  ],
});

async function blokRecentePeriode() {
  console.log("3. #12 en #11: het doel getoetst op de laatste maanden met meting, met het bereik erbij");
  const zwak = await run(glashuis(true));
  const t = zwak.rij(12).comments;
  check("twaalf maanden ~625% maar de laatste drie 400%: geen 'het doel remt' (dan haalt ze het doel niet)", !/Glas tROAS[^;]*remt/.test(t), t);
  const e = zwak.rij(11).comments;
  check("#11 toetst op sep t/m nov: 'gehaald 400% (sep 2026 t/m nov 2026): haalt het doel niet'", e.includes(`'${GLAS}': doel-ROAS 600%, gehaald 400% (sep 2026 t/m nov 2026): haalt het doel niet`), e);
  // De omgekeerde kant: zo stond er twaalf maanden ROAS naast het doel van nu.
  const sterk = await run(glashuis(false));
  const s = sterk.rij(12).comments;
  check("twaalf maanden onder het doel maar de laatste drie op 600%: 'het doel remt', met het bereik van de ROAS en van de ranking", s.includes("de doel-ROAS van nu (600%) remt: gehaald 600% in sep 2026 t/m nov 2026, 57% verlies door ranking in november 2026"), s);
}

// ── 4. De benutting van de lopende maand. ──
const STOEL = "Zoek | Stoelen";
async function blokBenutting() {
  console.log("4. #12: de benutting bij een budgetwijziging in de maand en bij een tegenstrijdig verlies door budget");
  const basis = (c: Partial<Campagne>, wijzigingen?: Account["wijzigingen"]): Account => ({
    klant: "gads-9990006006", naam: "Stoelenland", hoofd: "aankoop",
    campagnes: [
      { naam: STOEL, id: "91", type: "SEARCH", strategie: "MAXIMIZE_CONVERSION_VALUE", budget: 100, aanbevolen: 150, maand: elke({ kosten: 3000, verkopen: 60, waarde: 30000 }), budgetVerlies: 0.4, rankVerlies: 0.05, ...c },
      { naam: "Zoek | Tafels", id: "92", type: "SEARCH", strategie: "MAXIMIZE_CONVERSION_VALUE", budget: 300, maand: elke({ kosten: 9000, verkopen: 100, waarde: 40000 }) },
    ],
    wijzigingen,
  });
  // Verhoogd en weer verlaagd (100 -> 300 -> 100): 60% tegen 100 zegt niets over het budget van nu.
  const a = await run(basis({ benutting: 0.6 }, [
    { campaign_name: STOEL, change_datetime: "2026-12-02T09:00:00Z", resource_type: "CAMPAIGN_BUDGET", old_value: budgetJson(100), new_value: budgetJson(300) },
    { campaign_name: STOEL, change_datetime: "2026-12-06T09:00:00Z", resource_type: "CAMPAIGN_BUDGET", old_value: budgetJson(300), new_value: budgetJson(100) },
  ]));
  const ta = a.rij(12).comments;
  check("een budget dat deze maand hoger was dan nu: geen 'wordt niet opgemaakt'", !ta.includes("Het budget van nu wordt niet opgemaakt"), ta);
  // Tegenstrijdig: 60% benutting, maar 80% verlies door budget in dezelfde maand.
  const b = await run(basis({ benutting: 0.6, budgetVerliesNu: 0.8 }));
  const tb = b.rij(12).comments;
  check("benutting 60% naast 80% verlies door budget in dezelfde maand: geen 'meer budget verandert dan niets'", !tb.includes("Het budget van nu wordt niet opgemaakt"), tb);
  // Zonder tegenspraak en zonder wijziging blijft de regel staan.
  const c = await run(basis({ benutting: 0.6, budgetVerliesNu: 0.05 }));
  const tc = c.rij(12).comments;
  check("zonder tegenspraak blijft 'wordt niet opgemaakt' staan", tc.includes(`Het budget van nu wordt niet opgemaakt (stand van nu, niet over november 2026): ${STOEL} (benutting 60%`), tc);
  // Een nieuw ingesteld budget (geen oude waarde) heet niet "?".
  const d = await run(basis({}, [{ campaign_name: STOEL, change_datetime: "2026-11-20T09:00:00Z", resource_type: "CAMPAIGN_BUDGET", old_value: "{}", new_value: budgetJson(100) }]));
  const td = d.rij(12).comments;
  check("een budget zonder oude waarde heet 'ingesteld op', niet '?'", td.includes("(gewijzigd: 20 nov ingesteld op US$100)") && !td.includes("? naar"), td);
}

// ── 5 en 7. "Bankstel": gemengd met leads, een belactie met standaardwaarde 50 die per conversie bijna niets meegeeft. ──
async function blokLeadwaarden() {
  console.log("5. #11: de leadwaarde die afwijkt van de standaardwaarde staat erbij");
  const a: Account = {
    klant: "gads-9990006007", naam: "Bankstel", hoofd: "aankoop", tweede: "lead", bellen: true,
    campagnes: [
      { naam: "Zoek | Banken", id: "101", type: "SEARCH", strategie: "MANUAL_CPC", budget: 200, maand: elke({ kosten: 6000, verkopen: 1, waarde: 9000, leads: 6, bellen: 8 }), budgetVerlies: 0.05, rankVerlies: 0.05 },
      { naam: "Zoek | Fauteuils", id: "102", type: "SEARCH", strategie: "MAXIMIZE_CONVERSIONS", budget: 100, maand: elke({ kosten: 2000, verkopen: 1, waarde: 6000, leads: 10 }) },
    ],
  };
  const t = (await run(a)).rij(11).comments;
  check("de belactie met standaardwaarde 50 en minder dan 1 per conversie staat erbij, met de standaardwaarde", t.includes("Telefoontje minder dan US$1 (ingestelde standaardwaarde US$50"), t);
  check("de gewone leadwaarde blijft erbij", t.includes("Belverzoek US$20"), t);

  console.log("7. #11: 'vooral leads' alleen bij leads");
  const m: Account = {
    klant: "gads-9990006008", naam: "Flessenhoek", hoofd: "aankoop", tweede: "micro",
    campagnes: [
      { naam: "Zoek | Flessen", id: "111", type: "SEARCH", strategie: "MANUAL_CPC", budget: 200, maand: elke({ kosten: 6000, verkopen: 1, waarde: 9000, leads: 300 }) },
      { naam: "Zoek | Kurken", id: "112", type: "SEARCH", strategie: "MAXIMIZE_CONVERSION_VALUE", budget: 100, maand: elke({ kosten: 2000, verkopen: 1, waarde: 6000, leads: 300 }) },
    ],
  };
  const tm = (await run(m)).rij(11).comments;
  check("een kolom vol winkelwagenpagina's heet niet 'vooral leads'", tm.includes("conversies in de kolom zijn vooral micro-acties") && !tm.includes("zijn vooral leads"), tm);
}

// ── 6. #18: geen uitsluitingsadvies voor een campagne die uit staat. ──
async function blokGepauzeerd() {
  console.log("6. #18: zoektermen van een gepauzeerde campagne niet in het uitsluitingsadvies");
  const ZOEK = "Zoek | Tuinsets";
  const KERST = "Zoek | Kerstverlichting";
  const a: Account = {
    klant: "gads-9990006009", naam: "Tuinhoek", hoofd: "aankoop",
    campagnes: [
      { naam: ZOEK, id: "121", type: "SEARCH", strategie: "MAXIMIZE_CONVERSION_VALUE", budget: 300, maand: elke({ kosten: 8000, verkopen: 80, waarde: 40000 }) },
      { naam: KERST, id: "122", type: "SEARCH", strategie: "MAXIMIZE_CONVERSION_VALUE", budget: 100, gestopt: true, maand: elke({ kosten: 2000, verkopen: 20, waarde: 8000 }) },
    ],
    zoektermen: [
      { campaign_name: ZOEK, search_term: "tuinset aluminium", cost: 5000, conversions: 70 },
      // CPA van het type ~100, drempel ~300: deze term in de gepauzeerde campagne heeft bewijs.
      { campaign_name: KERST, search_term: "lichtslinger gratis", cost: 900, conversions: 0 },
    ],
  };
  const r = await run(a);
  const t = r.rij(18).comments;
  check("de term van de gepauzeerde campagne is geen uitsluitingskandidaat", t.includes("0 term(en) zonder geregistreerde conversie met bewijs") && !/Grootste: "lichtslinger gratis"/.test(t), t);
  check("en staat apart, met 'geen uitsluiting nodig zolang die uit staan'", t.includes("Daarnaast 1 term(en) met bewijs in campagnes die nu niet meer aan staan (US$900)"), t);
  check("geen geldbedrag 'zoektermen uitsluiten' in de top-acties", !(r.rij(18) as { geldwaarde?: unknown }).geldwaarde, JSON.stringify(r.rij(18)));
}

// ── 8. De wijzigingsgeschiedenis: een volle lezing telt als niet gelezen, en twee wijzigingen op één dag blijven op volgorde. ──
function blokWijzigingen() {
  console.log("8. ads_change_history: afgekapt is niet gelezen");
  const rij = (i: number) => ({ campaign_name: "A", change_datetime: `2026-12-${String(1 + (i % 16)).padStart(2, "0")}T00:00:00Z`, resource_type: "CAMPAIGN_BUDGET", old_value: budgetJson(10), new_value: budgetJson(11) });
  check("een lezing van WIJZIGING_MAX rijen geeft null (mogelijk afgekapt)", wijzigingenUitLezing({ data: Array.from({ length: WIJZIGING_MAX }, (_, i) => rij(i)), error: null }) === null);
  // Nieuwste eerst gelezen (zoals de query nu doet): terug naar oplopend.
  const w = wijzigingenUitLezing({ data: [
    { campaign_name: "B", change_datetime: "2026-11-24T15:00:00Z", resource_type: "CAMPAIGN_BUDGET", old_value: budgetJson(200), new_value: budgetJson(220) },
    { campaign_name: "B", change_datetime: "2026-11-24T09:00:00Z", resource_type: "CAMPAIGN_BUDGET", old_value: budgetJson(150), new_value: budgetJson(200) },
  ], error: null });
  check("twee wijzigingen op één dag komen oplopend terug", !!w && w.length === 2 && w[0].oud === 150 && w[1].nieuw === 220, JSON.stringify(w));
}

async function main() {
  await blokBudgetIsDeRem();
  await blokDoelCpa();
  await blokRecentePeriode();
  await blokBenutting();
  await blokLeadwaarden();
  await blokGepauzeerd();
  blokWijzigingen();
  console.log(`\n${passed} geslaagd, ${failed} gefaald`);
  process.exit(failed > 0 ? 1 : 0);
}

main().catch((e) => { console.error(e); process.exit(1); });
