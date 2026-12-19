// De Second Opinion na de jury van 18 december 2026 (ronde 5, gemiddeld 6,0): de RECENTE STAND, #12 zonder "verlaag het
// doel" zonder bewijs, en #50 met de juiste richting en het juiste moment. Geen netwerk, geen database (FakeSupabase), geen
// model. Draaien:
//   tsx --tsconfig ./tsconfig.json lib/second-opinion/__recente_stand_1218_test.ts
//
// WAAROM DEZE TEST BESTAAT
//
// Op elk van de drie accounts miste de audit het grootste feit van de laatste weken, en drie reparaties uit de vorige ronde
// schoten door:
//   - een account dat sinds een week NIETS levert (en op de drukste koopdag van het jaar een handvol vertoningen had), kreeg #51
//     "Voldoende, beperkt door budget" en in #12 "verlaag de doel-ROAS" voor een campagne die haar budget in de venstermaand
//     helemaal opmaakte: de benutting van de lopende maand deelde door alle dagen, ook die zonder levering;
//   - een merkcampagne waarvan de ROAS in de lopende maand op een fractie van het venster stond, na door Auto-Apply verwijderde uitsluitingen
//     en met brede merkzoekwoorden, kreeg "verlaag het doel" (meer generiek verkeer), in plaats van eerst het lek dichten;
//   - de venstermaand stond nergens naast dezelfde maand vorig jaar (veel lagere ROAS bij veel meer kosten), en de lopende maand niet
//     naast de seizoensnorm;
//   - #50 gaf "zet de campagne terug op de accountdoelen" voor een campagnedoel dat al maanden hersteld was, schreef de
//     CPA-stijging "deels" aan de meting toe terwijl de kolom in de laatste maanden juist MEER van alle conversies telde, en
//     miste dat een geïmporteerde belactie halveerde terwijl de GA4-belactie stabiel bleef;
//   - "vanaf december telt de kolom ze niet meer" terwijl de micro-acties in december nog telden.
//
// Elk blok speelt dat na op VERZONNEN accounts (verzonnen namen, id's en bedragen, .example) en houdt het tegenvoorbeeld van
// de vorige ronde ernaast: een PMax die haar budget NIET opmaakt en zonder budgetstatus, en een merkcampagne zonder lek,
// houden "verlaag het doel" (lib/second-opinion/__budget_periodes_1217c_test.ts en __budget_periodes_review_test.ts).

import { FakeSupabase } from "../decision/__fake_supabase";
import { runSecondOpinionAudit } from "./evaluator";
import { type ActieInfo, type ActieMaandRij } from "./conversiemix";
import { meetcontrole, type MaandRij } from "./meetcontrole";
import { leveringsStand, benuttingOpLeverdagen } from "./recente-stand";

let passed = 0, failed = 0;
const check = (name: string, cond: boolean, detail = "") => {
  if (cond) { passed++; console.log(`  ok  ${name}`); }
  else { failed++; console.log(`  FAIL  ${name}  ${detail.slice(0, 3000)}`); }
};

global.fetch = (async () => { throw new Error("geen netwerk in deze test"); }) as unknown as typeof fetch;

const VANDAAG = "2026-12-18";
const STAND_TOT = "2026-12-17";
const NOV = "2026-11-01";
const DEC = "2026-12-01";
const VERS = "2026-12-18T07:10:00Z";

/** "2024-12-01" t/m "2026-11-01". */
const MAANDEN = Array.from({ length: 24 }, (_, i) => {
  const d = new Date(Date.UTC(2024, 11 + i, 1));
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}-01`;
});

/** Alle datums van `van` t/m `tot` (YYYY-MM-DD). */
function datums(van: string, tot: string): string[] {
  const uit: string[] = [];
  for (let t = Date.parse(`${van}T00:00:00Z`); t <= Date.parse(`${tot}T00:00:00Z`); t += 86_400_000) uit.push(new Date(t).toISOString().slice(0, 10));
  return uit;
}

interface Maand { kosten: number; verkopen: number; waarde: number; micro?: number }

interface Campagne {
  naam: string;
  id: string;
  type: "SEARCH" | "PERFORMANCE_MAX";
  strategie: string;
  doel?: number;
  budget: number;
  aanbevolen?: number;
  redenen?: string;
  systeem?: string;
  /** Cijfers per maand (ook de lopende maand, DEC); null: geen kosten. */
  maand: (m: string) => Maand | null;
  budgetVerlies?: number;
  rankVerlies?: number;
  /** De opgeslagen benutting van de lopende maand (ads_campaign_impression_share, de sync deelt door alle dagen). */
  benutting?: number;
  /** Kosten per dag in de lopende maand (ads_campaign_daily); null: geen rij. */
  dag?: (d: string) => number | null;
}

interface Account {
  klant: string;
  naam: string;
  campagnes: Campagne[];
  /** Een micro-actie in de kolom (een winkelwagenpagina) die nu op secundair staat. */
  micro?: boolean;
  /** Kosten van het account per dag (ads_account_daily) t/m STAND_TOT; null: geen rij. Ontbreekt: geen dagdata. */
  accountDag?: (d: string) => { kosten: number; vertoningen: number } | null;
  zoektermenLopend?: Array<{ campaign_name: string; search_term: string; cost: number; conversions_value: number }>;
  zoekwoorden?: Array<{ campaign_name: string; keyword_text: string; match_type: string }>;
  wijzigingen?: Array<{ campaign_name: string; change_datetime: string; resource_type: string; old_value: string; new_value: string }>;
  autoApply?: Array<{ campaign_name: string; change_datetime: string; tekst: string }>;
}

const budgetJson = (n: number) => JSON.stringify({ campaignBudget: { amountMicros: String(n * 1_000_000) } });

function zaai(sb: FakeSupabase, a: Account) {
  sb.seed("accounts", [{ client_id: a.klant, name: a.naam, source: "google-ads", external_id: a.klant.replace("gads-", ""), agency_id: null, currency: "USD" }]);
  const per = (m: string) => a.campagnes.map((c) => c.maand(m)).filter((x): x is Maand => !!x);
  sb.seed("ads_account_monthly", [...MAANDEN, DEC].map((month) => {
    const xs = per(month);
    return { client_id: a.klant, month, cost: xs.reduce((s, x) => s + x.kosten, 0), conversions: xs.reduce((s, x) => s + x.verkopen + (x.micro ?? 0), 0), conversions_value: xs.reduce((s, x) => s + x.waarde + (x.micro ?? 0) * 0.05, 0) };
  }));
  const acties: Array<Record<string, unknown>> = [{ client_id: a.klant, conversion_action_id: "1", name: "Webwinkel aankoop", category: "PURCHASE", status: "ENABLED", type: "WEBPAGE", origin: "WEBSITE", ga4_event_name: null, primary_for_goal: true, include_in_conversions_metric: true }];
  // De micro-actie telde t/m (een deel van) december in de kolom en staat nu op secundair.
  if (a.micro) acties.push({ client_id: a.klant, conversion_action_id: "2", name: "Winkel (web) winkelwagen_pagina", category: "DEFAULT", status: "ENABLED", type: "GOOGLE_ANALYTICS_4_CUSTOM", origin: "WEBSITE", ga4_event_name: "winkelwagen_pagina", primary_for_goal: false, include_in_conversions_metric: false });
  sb.seed("ads_conversion_actions", acties);
  sb.seed("ads_conversion_action_monthly", [...MAANDEN, DEC].flatMap((month) => a.campagnes.flatMap((c) => {
    const x = c.maand(month);
    if (!x) return [];
    const r = [{ client_id: a.klant, month, campaign_id: c.id, campaign_name: c.naam, conversion_action_id: "1", conversion_action_name: "Webwinkel aankoop", conversions: x.verkopen, conversions_value: x.waarde, all_conversions: x.verkopen }];
    if (a.micro && x.micro) r.push({ client_id: a.klant, month, campaign_id: c.id, campaign_name: c.naam, conversion_action_id: "2", conversion_action_name: "Winkel (web) winkelwagen_pagina", conversions: x.micro, conversions_value: x.micro * 0.05, all_conversions: month === DEC ? x.micro * 4 : x.micro });
    return r;
  })));
  sb.seed("ads_campaign_metadata", a.campagnes.map((c) => ({
    client_id: a.klant, campaign_id: c.id, campaign_name: c.naam, campaign_type: c.type, bidding_strategy: c.strategie, bidding_strategy_target: c.doel ?? 0,
    bidding_target_bron: c.doel ? "campagne" : "geen", bidding_strategy_system_status: c.systeem ?? "ENABLED",
    budget_amount: c.budget, budget_recommended: c.aanbevolen ?? null, budget_period: "DAILY",
    serving_status: "SERVING", primary_status: c.redenen ? "LIMITED" : "ELIGIBLE", primary_status_reasons: c.redenen ?? null,
    geo_target_positive: "PRESENCE", start_date_time: "2024-01-01 00:00:00", experiment_type: "BASE", updated_at: VERS,
  })));
  sb.seed("ads_campaign_monthly", [...MAANDEN, DEC].flatMap((month) => a.campagnes.flatMap((c) => {
    const x = c.maand(month);
    return x ? [{ client_id: a.klant, month, campaign_id: c.id, campaign_name: c.naam, campaign_type: c.type, cost: x.kosten, conversions: x.verkopen + (x.micro ?? 0), conversions_value: x.waarde + (x.micro ?? 0) * 0.05 }] : [];
  })));
  sb.seed("ads_campaign_impression_share", [
    ...a.campagnes.filter((c) => c.budgetVerlies != null || c.rankVerlies != null).map((c) => ({
      client_id: a.klant, month: NOV, campaign_name: c.naam, campaign_type: c.type, search_budget_lost_is: c.budgetVerlies ?? 0, search_rank_lost_is: c.rankVerlies ?? 0.1, daily_budget: null, budget_utilization: null,
    })),
    ...a.campagnes.filter((c) => c.benutting != null).map((c) => ({
      client_id: a.klant, month: DEC, campaign_name: c.naam, campaign_type: c.type, search_budget_lost_is: 0.1, search_rank_lost_is: 0.5, daily_budget: c.budget, budget_utilization: c.benutting,
    })),
  ]);
  if (a.accountDag) {
    sb.seed("ads_account_daily", datums("2026-09-01", STAND_TOT).flatMap((date) => {
      const x = a.accountDag!(date);
      return x ? [{ client_id: a.klant, date, cost: x.kosten, impressions: x.vertoningen, clicks: 0, conversions: 0, conversions_value: 0 }] : [];
    }));
    sb.seed("google_dag_stand", [
      { client_id: a.klant, tabel: "ads_account_daily", vanaf: "2024-12-01", tot: STAND_TOT, conversie_selectie: "" },
      { client_id: a.klant, tabel: "ads_campaign_daily", vanaf: "2024-12-01", tot: STAND_TOT, conversie_selectie: "" },
    ]);
  }
  sb.seed("ads_campaign_daily", a.campagnes.flatMap((c) => c.dag ? datums(DEC.slice(0, 10), STAND_TOT).flatMap((date) => {
    const k = c.dag!(date);
    return k == null ? [] : [{ client_id: a.klant, date, campaign_id: c.id, campaign_name: c.naam, campaign_type: c.type, impressions: 100, clicks: 10, cost: k, conversions: 0, conversions_value: 0 }];
  }) : []));
  if (a.zoektermenLopend) sb.seed("ads_search_terms_monthly", a.zoektermenLopend.map((r, i) => ({ id: i + 1, client_id: a.klant, month: DEC, clicks: 10, conversions: r.conversions_value > 0 ? 1 : 0, ctr: 0.1, conversion_rate: 0, ...r })));
  if (a.zoekwoorden) sb.seed("ads_keyword_inventaris", a.zoekwoorden.map((r, i) => ({ client_id: a.klant, ad_group_id: "g1", keyword_id: `k${i}`, ad_group_name: "Merk", campaign_status: "ENABLED", ad_group_status: "ENABLED", status: "ENABLED", quality_score: 8, ...r })));
  const wijz = (a.wijzigingen ?? []).map((r, i) => ({ id: `w${i}`, client_id: a.klant, client_type: "GOOGLE_ADS_WEB_CLIENT", change_type: "UPDATE", ...r }));
  const aa = (a.autoApply ?? []).map((r, i) => ({
    id: `aa${i}`, client_id: a.klant, client_type: "GOOGLE_ADS_RECOMMENDATIONS_SUBSCRIPTION", change_type: "REMOVE", resource_type: "AD_GROUP_CRITERION",
    campaign_name: r.campaign_name, change_datetime: r.change_datetime, changed_fields: "",
    old_value: JSON.stringify({ adGroupCriterion: { negative: true, keyword: { text: r.tekst, matchType: "PHRASE" } } }), new_value: "",
  }));
  if (wijz.length + aa.length > 0) sb.seed("ads_change_history", [...wijz, ...aa]);
}

async function run(a: Account) {
  const sb = new FakeSupabase();
  zaai(sb, a);
  const result = await runSecondOpinionAudit(sb as never, a.klant, "full", undefined, { vandaag: VANDAAG, koppeling: null });
  const rij = (id: number) => result.rows.find((r) => r.templateId === id)!;
  return { result, rij };
}

// ── Account 1: "Bidonwinkel", een webshop die sinds 12 december niets levert. ──
const VERKOOP = "Verkoop PMax";
const FLES = "Flessen PMax";
/** Vorig jaar december en januari waren de piek (seizoen); dit jaar budgetten van samen 100 per dag. */
const vorigJaarPiek = (m: string) => m === "2025-12-01" ? 2.3 : m === "2026-01-01" ? 3 : 1;
const bidonwinkel = (o: { stil?: boolean; status?: boolean; venster?: number } = {}): Account => ({
  klant: "gads-9990008001", naam: "Bidonwinkel", micro: true,
  campagnes: [
    // November: 1.470 op een budget van 50 per dag (98%), Google meldt budgetbeperking; 57% verlies door ranking, doel 600%.
    {
      naam: VERKOOP, id: "81", type: "PERFORMANCE_MAX", strategie: "MAXIMIZE_CONVERSION_VALUE", doel: 6, budget: 50, aanbevolen: 100,
      redenen: o.status === false ? undefined : "BUDGET_CONSTRAINED", budgetVerlies: 0.35, rankVerlies: 0.57, benutting: 0.55,
      maand: (m) => m === DEC ? { kosten: 500, verkopen: 28, waarde: 1700, micro: 19.5 } : { kosten: (o.venster ?? 1470) * vorigJaarPiek(m), verkopen: 175, waarde: 8400 * vorigJaarPiek(m), micro: 300 },
      dag: (d) => d <= "2026-12-10" ? 48 : d === "2026-12-11" ? 20 : null,
    },
    {
      naam: FLES, id: "82", type: "PERFORMANCE_MAX", strategie: "MAXIMIZE_CONVERSION_VALUE", budget: 50,
      maand: (m) => m === DEC ? { kosten: 510, verkopen: 15, waarde: 850, micro: 11.5 } : { kosten: 1480 * vorigJaarPiek(m), verkopen: 85, waarde: 6000 * vorigJaarPiek(m), micro: 155 },
      dag: (d) => d <= "2026-12-10" ? 49 : d === "2026-12-11" ? 20 : null,
    },
  ],
  // Normaal ~100 per dag; op 30 november (een maandag) een handvol vertoningen; 11 december een halve dag; daarna niets.
  accountDag: (d) => o.stil === false
    ? { kosten: 100, vertoningen: 4000 }
    : d === "2026-11-30" ? { kosten: 0.05, vertoningen: 9 } : d === "2026-12-11" ? { kosten: 40, vertoningen: 2700 } : d > "2026-12-11" ? null : { kosten: d.endsWith("5") ? 90 : 100, vertoningen: 4000 },
});

// ── Account 2: "Haardplaats", een webshop met een merkcampagne die lekt en een november onder vorig jaar. ──
const MERK = "Zoek | Merk - tROAS";
const BETON = "Zoek | Betonvuur";
const PMAX = "PMax | Vuurtafels - tROAS 7";
const haardplaats = (o: { lek?: boolean } = {}): Account => {
  const lek = o.lek !== false;
  return {
    klant: "gads-9990008002", naam: "Haardplaats",
    campagnes: [
      // Venster: ROAS 50; december tot nu 7,5 (met lek) of 50 (zonder). Budget op 17 december van 100 naar 50, Google meldt
      // budgetbeperking; 0% verlies door budget, 26% door ranking.
      {
        naam: MERK, id: "91", type: "SEARCH", strategie: "MAXIMIZE_CONVERSION_VALUE", doel: 20, budget: 50, aanbevolen: 130, redenen: "BUDGET_CONSTRAINED", systeem: "LIMITED_BY_BUDGET",
        budgetVerlies: 0, rankVerlies: 0.26,
        maand: (m) => m === DEC ? (lek ? { kosten: 800, verkopen: 5, waarde: 6000 } : { kosten: 400, verkopen: 12, waarde: 20000 }) : m === NOV ? { kosten: 600, verkopen: 20, waarde: 30000 } : m === "2025-11-01" ? { kosten: 700, verkopen: 15, waarde: 22000 } : { kosten: 600, verkopen: 15, waarde: 24000 },
      },
      // De campagne die november droeg: van 900 (november 2025) naar 16.000 kosten.
      {
        naam: BETON, id: "92", type: "SEARCH", strategie: "MAXIMIZE_CLICKS", budget: 30,
        maand: (m) => m === NOV ? { kosten: 16000, verkopen: 40, waarde: 60000 } : m === "2025-11-01" ? { kosten: 900, verkopen: 4, waarde: 5000 } : m === DEC ? { kosten: 3000, verkopen: 8, waarde: 10000 } : { kosten: 900, verkopen: 4, waarde: 5000 },
      },
      {
        naam: PMAX, id: "93", type: "PERFORMANCE_MAX", strategie: "MAXIMIZE_CONVERSION_VALUE", doel: 7, budget: 1000,
        maand: (m) => m === NOV ? { kosten: 29400, verkopen: 120, waarde: 186000 } : m === "2025-11-01" ? { kosten: 34000, verkopen: 165, waarde: 279000 }
          : m === "2025-12-01" ? { kosten: 20111, verkopen: 50, waarde: 66088 } : m === DEC ? { kosten: 11870, verkopen: 33, waarde: 47000 } : { kosten: 20000, verkopen: 100, waarde: 180000 },
      },
    ],
    accountDag: () => ({ kosten: 900, vertoningen: 20000 }),
    zoektermenLopend: lek ? [
      { campaign_name: MERK, search_term: "haardplaats", cost: 360, conversions_value: 6000 },
      { campaign_name: MERK, search_term: "haardplaats kortingscode", cost: 44, conversions_value: 0 },
      { campaign_name: MERK, search_term: "haard plaats promo", cost: 18, conversions_value: 0 },
      { campaign_name: MERK, search_term: "gas vuurtafel", cost: 35, conversions_value: 0 },
      { campaign_name: MERK, search_term: "vuurtafel kopen", cost: 19, conversions_value: 0 },
      { campaign_name: MERK, search_term: "propaan vuurkorf", cost: 12, conversions_value: 0 },
    ] : [{ campaign_name: MERK, search_term: "haardplaats", cost: 400, conversions_value: 20000 }],
    zoekwoorden: lek
      ? [{ campaign_name: MERK, keyword_text: "haardplaats", match_type: "BROAD" }, { campaign_name: MERK, keyword_text: "haardplaats korting", match_type: "BROAD" }, { campaign_name: MERK, keyword_text: "haardplaats", match_type: "EXACT" }]
      : [{ campaign_name: MERK, keyword_text: "haardplaats", match_type: "EXACT" }],
    wijzigingen: [
      { campaign_name: MERK, change_datetime: "2026-12-13T03:49:26Z", resource_type: "CAMPAIGN_BUDGET", old_value: budgetJson(75), new_value: budgetJson(100) },
      { campaign_name: MERK, change_datetime: "2026-12-17T03:49:26Z", resource_type: "CAMPAIGN_BUDGET", old_value: budgetJson(100), new_value: budgetJson(50) },
    ],
    autoApply: lek ? ["kortingscode", "promo", "korting", "coupon", "actiecode"].map((tekst) => ({ campaign_name: MERK, change_datetime: "2026-12-07T05:00:00Z", tekst })) : [],
  };
};

function blokLevering() {
  console.log("1. De leveringsstand (puur)");
  const reeks = (f: (d: string) => number | null, van = "2026-09-01", tot = STAND_TOT) => datums(van, tot).flatMap((date) => {
    const k = f(date);
    return k == null ? [] : [{ date, cost: k, impressions: k > 0 ? 1000 : 0 }];
  });
  const stilval = leveringsStand(reeks((d) => d === "2026-11-30" ? 0.05 : d === "2026-12-11" ? 40 : d > "2026-12-11" ? null : 100), STAND_TOT);
  check("een account dat sinds 12 december niets levert, staat stil sinds 12 december", stilval?.stil?.sinds === "2026-12-12" && stilval.stil.dagen === 6, JSON.stringify(stilval));
  check("de laatste dag met kosten is 11 december", stilval?.stil?.laatste?.datum === "2026-12-11", JSON.stringify(stilval?.stil));
  check("30 november (een handvol vertoningen) is een uitval", (stilval?.uitval ?? []).some((u) => u.datum === "2026-11-30"), JSON.stringify(stilval?.uitval));
  check("de halve dag van 11 december is geen uitval", !(stilval?.uitval ?? []).some((u) => u.datum === "2026-12-11"), JSON.stringify(stilval?.uitval));

  // Een advertentieschema op werkdagen: elk weekend nul. Geen stilval, geen uitval (17 december 2026 is een donderdag, dus
  // eindig op een zondag).
  const werkdagen = (d: string) => { const w = new Date(`${d}T00:00:00Z`).getUTCDay(); return w === 0 || w === 6 ? null : 120; };
  const ws = leveringsStand(reeks(werkdagen, "2026-09-01", "2026-12-13"), "2026-12-13");
  check("een account dat elk weekend uit staat, staat op zondag niet stil", !!ws && ws.stil === null && ws.uitval.length === 0, JSON.stringify(ws));
  // Eén lege dag aan het eind is nog geen stilval (de sync van die dag kan onvolledig zijn).
  const een = leveringsStand(reeks((d) => d === STAND_TOT ? null : 100), STAND_TOT);
  check("één dag zonder kosten aan het eind is geen stilval", !!een && een.stil === null, JSON.stringify(een));
  // Een account dat al vijf weken stilstaat: de datum klopt nog (de norm komt van vóór de stilval).
  const lang = leveringsStand(reeks((d) => d >= "2026-11-10" ? null : 100), STAND_TOT);
  check("een stilval van ruim vijf weken heeft de juiste begindatum", lang?.stil?.sinds === "2026-11-10", JSON.stringify(lang?.stil));
  check("zonder stand (tot onbekend) geen oordeel", leveringsStand(reeks(() => 100), null) === null);

  console.log("   de benutting over de dagen met levering");
  const b = benuttingOpLeverdagen([...datums("2026-12-01", "2026-12-10").map((date) => ({ date, cost: 48 })), { date: "2026-12-11", cost: 20 }], () => 50, VANDAAG);
  check("een campagne die tot 11 december haar budget opmaakte en daarna stilviel, heeft een benutting rond 0,91 (niet 0,55)", b != null && b > 0.9 && b < 1, String(b));
}

async function blokStilval() {
  console.log("2. Bidonwinkel: #51 ziet de stilval, #12 geeft dan geen budget- of doeladvies");
  const { rij } = await run(bidonwinkel());
  const t51 = rij(51);
  check("#51 is Onvoldoende", t51.score === "Onvoldoende", `${t51.score}: ${t51.comments}`);
  check("#51 noemt de laatste dag met kosten (11 december) en sinds wanneer niets", t51.comments.includes("11 december") && t51.comments.includes("12 december"), t51.comments);
  check("#51 noemt de uitval van 30 november", t51.comments.includes("30 november"), t51.comments);
  check("#51 vraagt om betaling en accountstatus na te kijken", /betaling/.test(t51.comments) && /accountstatus/.test(t51.comments), t51.comments);
  const t12 = rij(12).comments;
  check("#12 geeft geen 'verlaag het doel'", !t12.includes("verlaag het doel"), t12);
  check("#12 noemt eerst het herstel van de levering", /levering herstellen/.test(t12) && t12.indexOf("levering herstellen") < 400, t12);
  check("#12 raadt geen extra budget aan zolang niets levert", !/kandidaat voor meer budget[^.]*Verkoop PMax/.test(t12) && !/Rendabel genoeg voor meer budget/.test(t12), t12);
  check("#12 noemt het seizoen: vorig jaar december en januari tegen de budgetten van nu", t12.includes("Seizoen") && t12.includes("december 2025") && t12.includes("januari 2026"), t12);

  console.log("   #50: de wissel van de micro-actie viel in december, met de aankopen per dag");
  const t50 = rij(50).comments;
  check("#50 zegt niet 'vanaf december telt de kolom ze niet meer'", !/Vanaf december 2026 telt de kolom (hem|ze) niet meer/.test(t50), t50);
  check("#50 zegt dat hij in december nog telde (31)", t50.includes("nog 31 conversies") && /wissel viel in december 2026/.test(t50), t50);
  check("#50 legt de aankopen per dag naast elkaar (8,7 tegen 3,9)", t50.includes("Aankopen per dag: 8,7 in november 2026 tegen 3,9 in december 2026"), t50);
  check("#50 schrapt 'zonder dat de vraag verandert'", !t50.includes("zonder dat de vraag verandert"), t50);
  check("#50 heeft een recente stand met de venstermaand tegen dezelfde maand vorig jaar", t50.includes("Recente stand") && t50.includes("november 2025"), t50);
}

async function blokBenutting() {
  console.log("3. #12 zonder stilvalvlag: een maand die halverwege stilvalt, en een budget dat in het venster op was");
  // Zonder dagstand van het account (geen leveringsoordeel), maar met de campagnedagen: de benutting telt alleen de dagen met
  // levering, en de campagne die in november 99% van haar budget opmaakte met budgetbeperking, krijgt geen "verlaag het doel".
  const a = bidonwinkel();
  delete a.accountDag;
  const t = (await run(a)).rij(12).comments;
  check("geen 'verlaag het doel' voor de PMax die haar budget opmaakte", !/Verkoop PMax[^;]*remt/.test(t) && !t.includes("verlaag het doel"), t);
  check("geen 'het budget van nu wordt niet opgemaakt' (de dagen zonder levering tellen niet)", !/niet opgemaakt[^.]*Verkoop PMax/.test(t), t);

  // Tegenvoorbeeld van de vorige ronde: dezelfde PMax zonder budgetstatus, die in november maar 80% van haar budget
  // opmaakte: daar remt het doel wel.
  const b = bidonwinkel({ status: false, venster: 1200 });
  delete b.accountDag;
  b.campagnes[0].dag = undefined;
  const tb = (await run(b)).rij(12).comments;
  check("zonder budgetstatus en met 80% benutting in het venster blijft 'verlaag het doel'", tb.includes(`${VERKOOP} (budget 35%, ranking 57%): de doel-ROAS van nu (600%) remt`), tb);
}

async function blokMerkLek() {
  console.log("4. Haardplaats: eerst het lek in de merkcampagne, dan budget, dan het doel");
  const { rij } = await run(haardplaats());
  const t = rij(12).comments;
  check("de merkcampagne krijgt geen 'verlaag het doel'", !/Zoek \| Merk - tROAS[^;]*remt/.test(t) && !t.includes("verlaag het doel"), t);
  check("#12 noemt de ROAS van december tegen november (7,50× tegen 50,00×)", t.includes("ROAS 7,50×") && t.includes("tegen 50,00×"), t);
  check("#12 noemt generieke termen in de merkcampagne ('gas vuurtafel')", t.includes("'gas vuurtafel'"), t);
  check("#12 noemt de couponterm ('haardplaats kortingscode')", t.includes("'haardplaats kortingscode'"), t);
  check("#12 noemt de verwijderde uitsluitingen van 7 december", t.includes("7 december") && t.includes("uitsluitingen"), t);
  check("#12 noemt de brede merkzoekwoorden", /brede merkzoekwoorden|merkzoekwoorden op exact/.test(t), t);
  check("#12 geeft de volgorde: eerst het lek, dan het budget terug (US$100), dan het doel", /eerst het lek/i.test(t) && t.includes("US$100") && /het doel pas/.test(t), t);

  // Tegenvoorbeeld van de vorige ronde: dezelfde merkcampagne zonder lek (geen verwijderde uitsluitingen, alleen exacte
  // merkzoekwoorden, alleen merktermen en een gewone ROAS in december) houdt "verlaag het doel".
  const z = (await run(haardplaats({ lek: false }))).rij(12).comments;
  check("zonder lek houdt de merkcampagne 'verlaag het doel stapsgewijs'", z.includes(`${MERK} (budget 0%, ranking 26%): de doel-ROAS van nu (2.000%) remt`) && z.includes("verlaag het doel stapsgewijs"), z);

  console.log("   #50: de venstermaand tegen dezelfde maand vorig jaar, de lopende maand tegen de seizoensnorm");
  const t50 = rij(50);
  check("#50 noemt november ROAS 6,00× tegen 8,60× vorig jaar", t50.comments.includes("ROAS 6,00×") && t50.comments.includes("ROAS 8,60×"), t50.comments);
  check("#50 noemt de CPA US$256 tegen US$193", t50.comments.includes("CPA US$256") && t50.comments.includes("CPA US$193"), t50.comments);
  check("#50 noemt december tot nu tegen december vorig jaar (4,02× tegen 4,40×)", t50.comments.includes("ROAS 4,02× tegen 4,40× in heel december 2025"), t50.comments);
  check("#50 noemt de campagne die de verschuiving draagt", t50.comments.includes(BETON), t50.comments);
  check("#50 is hoogstens Voldoende", t50.score !== "Goed", t50.score);
  check("#51 ziet geen stilval bij een account dat elke dag levert", !/levert niets|geen kosten meer/.test(rij(51).comments), rij(51).comments);
}

// ── Account 3: "Bankstel", een meubelzaak die vooral belt; alleen de meetcontrole (puur). ──
const N = (m: string, campagne: string, actie: string, conv: number, alle: number, waarde = 0): ActieMaandRij => ({ month: m, campaign_name: campagne, conversion_action_id: actie, conversion_action_name: actie, conversions: conv, conversions_value: waarde, all_conversions: alle });
const geld = (n: number) => `US$${Math.round(n).toLocaleString("nl-NL")}`;

function bankstel(o: { doelTot?: string; zusterDaalt?: boolean } = {}) {
  const acties: ActieInfo[] = [
    { id: "bel", name: "Belimport", category: "CONTACT", status: "ENABLED", type: "UPLOAD_CLICKS", primaryForGoal: true, includeInConversionsMetric: true },
    { id: "ga4", name: "Bellen GA4", category: "PHONE_CALL_LEAD", status: "ENABLED", type: "GOOGLE_ANALYTICS_4_CUSTOM", primaryForGoal: false, includeInConversionsMetric: false, ga4EventName: "bellen" },
    { id: "chat", name: "Chatlead", category: "CONTACT", status: "ENABLED", type: "GOOGLE_ANALYTICS_4_CUSTOM", primaryForGoal: true, includeInConversionsMetric: true, ga4EventName: "chat_lead" },
  ];
  const doelTot = o.doelTot ?? "2026-08-01";
  const rijen: ActieMaandRij[] = [];
  const kosten = new Map<string, number>();
  for (const m of MAANDEN) {
    // Campagne B en C tellen de belimport van februari t/m `doelTot` niet als conversie (campagnedoelen), wel in alle conversies.
    const doel = m >= "2026-02-01" && m <= doelTot;
    // Vanaf september halveert de import; de GA4-belactie blijft stabiel (of daalt mee: dan is het de vraag).
    const half = m >= "2026-09-01";
    const [a, b, c] = half ? [15, 12, 6] : [30, 25, 12];
    rijen.push(N(m, "Zoek A", "bel", a, a), N(m, "Zoek B", "bel", doel ? 0 : b, b), N(m, "Zoek C", "bel", doel ? 0 : c, c));
    const ga4 = half && o.zusterDaalt ? 15 : 30;
    rijen.push(N(m, "Zoek A", "ga4", m < "2026-02-01" ? ga4 : 0, ga4));
    rijen.push(N(m, "Zoek A", "chat", 40, 40));
    kosten.set(m, m >= "2026-09-01" ? 34000 : 28000);
  }
  const maandRijen: MaandRij[] = MAANDEN.map((m) => ({ month: m, cost: kosten.get(m)!, conversions: rijen.filter((r) => r.month === m).reduce((s, r) => s + Number(r.conversions), 0), conversions_value: 0 }));
  return meetcontrole(maandRijen, NOV, false, geld, { acties, rijen }, { vandaag: VANDAAG });
}

function blokMeetbreuk() {
  console.log("5. Bankstel: #50 met de juiste richting en het juiste moment");
  const mc = bankstel();
  const t = mc.comments;
  check("geen 'zet de campagne terug op de accountdoelen' voor een campagnedoel dat sinds september hersteld is", !t.includes("zet de campagne terug op de accountdoelen"), t);
  check("#50 zegt dat het campagnedoel hersteld is, sinds september 2026", /sinds september 2026[^.]*hersteld|hersteld[^.]*sinds september 2026/i.test(t), t);
  check("#50 noemt de campagnedoelen nog wel (de breuk in de historie)", t.includes("conversiedoelen op campagneniveau") && t.includes("Zoek B"), t);
  check("geen 'deels door de meting' bij de CPA: de kolom telde in de laatste maanden juist meer van alle conversies", !/steeg van[^.]*deels door de meting/.test(t), t);
  check("de CPA op alle conversies staat erbij", /alle conversies[^.]*van US\$[\d.]+ naar US\$[\d.]+/.test(t), t);
  check("#50 ziet de importbreuk: de belimport halveerde, de GA4-belactie bleef stabiel", /'Belimport'[^.]*(halveerde|gehalveerd)/.test(t) && /'Bellen GA4'[^.]*stabiel/.test(t), t);

  // Tegenvoorbeelden: (1) een campagnedoel dat tot en met november loopt, houdt het advies; (2) daalt de GA4-belactie mee,
  // dan is het de vraag en geen importbreuk.
  const open = bankstel({ doelTot: NOV });
  check("een campagnedoel dat nog loopt, houdt 'zet de campagne terug op de accountdoelen'", open.comments.includes("zet de campagne terug op de accountdoelen"), open.comments);
  const vraag = bankstel({ zusterDaalt: true });
  check("daalt de zusteractie mee, dan geen importbreuk", !/'Belimport'[^.]*(halveerde|gehalveerd)/.test(vraag.comments), vraag.comments);

  // (3) Daalt het deel van alle conversies dat de kolom telt WEL, dan blijft "deels door de meting".
  const acties: ActieInfo[] = [
    { id: "x", name: "Offerteformulier", category: "SUBMIT_LEAD_FORM", status: "ENABLED", type: "WEBPAGE", primaryForGoal: true, includeInConversionsMetric: true },
    { id: "y", name: "Bellen GA4", category: "PHONE_CALL_LEAD", status: "ENABLED", type: "GOOGLE_ANALYTICS_4_CUSTOM", primaryForGoal: true, includeInConversionsMetric: true, ga4EventName: "bellen" },
    { id: "z", name: "Bellen oud", category: "PHONE_CALL_LEAD", status: "ENABLED", type: "WEBPAGE", primaryForGoal: false, includeInConversionsMetric: false },
  ];
  const rijen: ActieMaandRij[] = [];
  for (const m of MAANDEN) {
    // Vanaf september telt het formulier in campagne B niet meer in de kolom (wel in alle conversies); 'Bellen oud' ging in
    // september uit de kolom (de wissel die de sprong markeert).
    const laat = m >= "2026-09-01";
    rijen.push(N(m, "Zoek A", "x", 30, 30), N(m, "Zoek B", "x", laat ? 0 : 30, 30), N(m, "Zoek A", "y", 40, 40), N(m, "Zoek A", "z", laat ? 0 : 25, 25));
  }
  const mr: MaandRij[] = MAANDEN.map((m) => ({ month: m, cost: m >= "2026-09-01" ? 33000 : 30000, conversions: rijen.filter((r) => r.month === m).reduce((s, r) => s + Number(r.conversions), 0), conversions_value: 0 }));
  const deels = meetcontrole(mr, NOV, false, geld, { acties, rijen }, { vandaag: VANDAAG });
  check("telt de kolom in de laatste maanden minder van alle conversies, dan blijft 'deels door de meting'", /steeg van[^.]*deels door de meting/.test(deels.comments), deels.comments);
}

async function main() {
  blokLevering();
  await blokStilval();
  await blokBenutting();
  await blokMerkLek();
  blokMeetbreuk();
  console.log(`\n${passed} geslaagd, ${failed} gefaald`);
  process.exit(failed > 0 ? 1 : 0);
}

main().catch((e) => { console.error(e); process.exit(1); });
