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
import { leveringsStand, benuttingOpLeverdagen, laatsteVolleDag, merkLek, merkLekTekst, seizoensZin, type MerkLekInvoer } from "./recente-stand";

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
  /**
   * google_dag_stand zoals de sync hem schrijft (review 18 december 2026): `tot` is de einddatum van de sync (vandaag in de
   * tijdzone van het account), `bijgewerkt_at` het moment van de sync, `tijdzone` de tijdzone op de run (sync_runs). Ontbreekt:
   * tot = STAND_TOT, zonder bijgewerkt_at en zonder run.
   */
  dagStand?: { tot: string; bijgewerkt_at?: string; tijdzone?: string | null };
  /** Tabellen waarvan elke lezing faalt (FakeSupabase.faalOp). */
  faal?: string[];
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
    const st = a.dagStand;
    sb.seed("google_dag_stand", ["ads_account_daily", "ads_campaign_daily"].map((tabel) => ({
      client_id: a.klant, tabel, vanaf: "2024-12-01", tot: st?.tot ?? STAND_TOT, conversie_selectie: "", ...(st?.bijgewerkt_at ? { bijgewerkt_at: st.bijgewerkt_at } : {}),
    })));
    if (st?.tijdzone) {
      sb.seed("sync_runs", [{ id: "r1", client_id: a.klant, started_at: st.bijgewerkt_at ?? VERS, status: "success", dataset_results: [{ name: "ads_account_monthly", rows: 1, success: true, laag: { tijdzone: st.tijdzone } }] }]);
    }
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
  for (const t of a.faal ?? []) sb.faalOp(t, "statement timeout");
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
    // November: 1.176 op een budget van 40 per dag (98%), Google meldt budgetbeperking; 55% verlies door ranking, doel 550%.
    // (Verzonnen waarden, bewust anders dan op de echte accounts: review 18 december 2026.)
    {
      naam: VERKOOP, id: "81", type: "PERFORMANCE_MAX", strategie: "MAXIMIZE_CONVERSION_VALUE", doel: 5.5, budget: 40, aanbevolen: 90,
      redenen: o.status === false ? undefined : "BUDGET_CONSTRAINED", budgetVerlies: 0.33, rankVerlies: 0.55, benutting: 0.55,
      maand: (m) => m === DEC ? { kosten: 400, verkopen: 28, waarde: 1700, micro: 19.5 } : { kosten: (o.venster ?? 1176) * vorigJaarPiek(m), verkopen: 175, waarde: 8400 * vorigJaarPiek(m), micro: 300 },
      dag: (d) => d <= "2026-12-10" ? 38.5 : d === "2026-12-11" ? 16 : null,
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
const haardplaats = (o: { lek?: boolean; deur?: boolean } = {}): Account => {
  const lek = o.lek !== false;
  /** De deur staat open (verwijderde uitsluitingen, brede merkzoekwoorden), ook als de termen (nog) geen lek tonen. */
  const deur = lek || o.deur === true;
  return {
    klant: "gads-9990008002", naam: "Haardplaats",
    campagnes: [
      // Venster: ROAS 50; december tot nu 7,5 (met lek) of 50 (zonder). Budget op 17 december van 95 naar 45, Google meldt
      // budgetbeperking; 2% verlies door budget, 24% door ranking.
      {
        naam: MERK, id: "91", type: "SEARCH", strategie: "MAXIMIZE_CONVERSION_VALUE", doel: 20, budget: 45, aanbevolen: 120, redenen: "BUDGET_CONSTRAINED", systeem: "LIMITED_BY_BUDGET",
        budgetVerlies: 0.02, rankVerlies: 0.24,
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
    zoekwoorden: deur
      ? [{ campaign_name: MERK, keyword_text: "haardplaats", match_type: "BROAD" }, { campaign_name: MERK, keyword_text: "haardplaats korting", match_type: "BROAD" }, { campaign_name: MERK, keyword_text: "haardplaats", match_type: "EXACT" }]
      : [{ campaign_name: MERK, keyword_text: "haardplaats", match_type: "EXACT" }],
    wijzigingen: [
      { campaign_name: MERK, change_datetime: "2026-12-13T03:49:26Z", resource_type: "CAMPAIGN_BUDGET", old_value: budgetJson(70), new_value: budgetJson(95) },
      { campaign_name: MERK, change_datetime: "2026-12-17T03:49:26Z", resource_type: "CAMPAIGN_BUDGET", old_value: budgetJson(95), new_value: budgetJson(45) },
    ],
    autoApply: deur ? ["kortingscode", "promo", "korting", "coupon", "actiecode"].map((tekst) => ({ campaign_name: MERK, change_datetime: "2026-12-07T05:00:00Z", tekst })) : [],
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
  const b = benuttingOpLeverdagen([...datums("2026-12-01", "2026-12-10").map((date) => ({ date, cost: 38.5 })), { date: "2026-12-11", cost: 16 }], () => 40, VANDAAG);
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
  check("#50 rekent de kosten per dag van december over de dagen met levering", /per dag met levering, 11 van de 17 dagen/.test(t50), t50);
  // Jury 19 december 2026: de laatste leverdag (11 december) ligt zes dagen voor de sync, dus GEEN "missen nog aankopen" meer,
  // wel de zin dat de vertraging dit niet verklaart (__stilval_ontleding_1219_test.ts houdt het tegenvoorbeeld: levering tot de sync).
  check("#50 zegt bij de aankopen per dag dat de conversievertraging het niet verklaart (laatste leverdag 6 dagen voor de sync)", /Aankopen per dag[^]*conversievertraging verklaart dit niet/.test(t50) && !/missen nog aankopen door de conversievertraging/.test(t50), t50);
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
  const b = bidonwinkel({ status: false, venster: 960 });
  delete b.accountDag;
  b.campagnes[0].dag = undefined;
  const tb = (await run(b)).rij(12).comments;
  check("zonder budgetstatus en met 80% benutting in het venster blijft 'verlaag het doel'", tb.includes(`${VERKOOP} (budget 33%, ranking 55%): de doel-ROAS van nu (550%) remt`), tb);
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
  check("#12 geeft de volgorde: eerst het lek, dan het budget terug (US$95), dan het doel", /eerst het lek/i.test(t) && t.includes("budget terug naar US$95") && /het doel pas/.test(t), t);

  // Tegenvoorbeeld van de vorige ronde: dezelfde merkcampagne zonder lek (geen verwijderde uitsluitingen, alleen exacte
  // merkzoekwoorden, alleen merktermen en een gewone ROAS in december) houdt "verlaag het doel".
  const z = (await run(haardplaats({ lek: false }))).rij(12).comments;
  check("zonder lek houdt de merkcampagne 'verlaag het doel stapsgewijs'", z.includes(`${MERK} (budget 2%, ranking 24%): de doel-ROAS van nu (2.000%) remt`) && z.includes("verlaag het doel stapsgewijs"), z);

  console.log("   #50: de venstermaand tegen dezelfde maand vorig jaar, de lopende maand tegen de seizoensnorm");
  const t50 = rij(50);
  check("#50 noemt november ROAS 6,00× tegen 8,60× vorig jaar", t50.comments.includes("ROAS 6,00×") && t50.comments.includes("ROAS 8,60×"), t50.comments);
  check("#50 noemt de CPA US$256 tegen US$193", t50.comments.includes("CPA US$256") && t50.comments.includes("CPA US$193"), t50.comments);
  check("#50 noemt december tot nu tegen december vorig jaar (4,02× tegen 4,40×)", t50.comments.includes("ROAS 4,02× tegen 4,40× in heel december 2025"), t50.comments);
  check("#50 noemt de campagne die de verschuiving draagt", t50.comments.includes(BETON), t50.comments);
  check("#50 is hoogstens Voldoende", t50.score !== "Goed", t50.score);
  // Op de echte tekst ("het account levert niet meer", "Levering:"); de vorige versie zocht op woorden die nooit voorkomen.
  check("#51 ziet geen stilval en geen uitval bij een account dat elke dag levert", !/levert niet meer|Levering:/.test(rij(51).comments), rij(51).comments);
  check("#12 noemt geen seizoen bij een account zonder seizoenspiek", !t.includes("Seizoen"), t);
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


// ── Review 18 december 2026 ─────────────────────────────────────────────────────────────────────────────────────────────

async function blokLaatsteVolleDag() {
  console.log("6. De laatste VOLLE dag: google_dag_stand.tot is de einddatum van de sync, geen volle dag");
  // Puur: de kleinste van tot, de lokale datum van de sync min één, en vandaag min één.
  check("tot op de dag na Amsterdam (Chicago, sync om 01:08 lokaal): de dag vóór de sync", laatsteVolleDag("2026-12-19", "2026-12-19 07:08:25.173+00", "America/Chicago", VANDAAG) === "2026-12-17");
  check("tot = vandaag in Phoenix, de audit een dag later: de dag vóór de sync", laatsteVolleDag("2026-12-18", "2026-12-18 08:07:58.9+00", "America/Phoenix", "2026-12-19") === "2026-12-17");
  check("zonder tijdzone rekent hij met UTC-12 (de vroegste lokale datum)", laatsteVolleDag("2026-12-18", "2026-12-18T07:10:00Z", null, "2026-12-19") === "2026-12-16");
  check("een onbekende tijdzone telt als geen tijdzone", laatsteVolleDag("2026-12-18", "2026-12-18T07:10:00Z", "Nergens/Zone", "2026-12-19") === "2026-12-16");
  check("een oudere stand blijft de grens", laatsteVolleDag("2026-12-12", "2026-12-13T01:00:00Z", "Europe/Amsterdam", "2026-12-19") === "2026-12-12");
  check("zonder bijgewerkt_at: hoogstens gisteren", laatsteVolleDag("2026-12-19", null, null, VANDAAG) === STAND_TOT);
  check("zonder tot: geen stand", laatsteVolleDag(null, "2026-12-18T07:10:00Z", "Europe/Amsterdam", VANDAAG) === null);

  // Een gezond account (Haardplaats zonder lek levert elke dag), met de stand zoals de sync hem schrijft en zonder rijen voor
  // de laatste twee dagen van `tot`: geen stilval, geen uitval, en #12 houdt zijn advies.
  const gezond = (o: { tot: string; bijgewerkt_at: string; tijdzone: string | null; rijenTot: string }): Account => ({
    ...haardplaats({ lek: false }),
    accountDag: (d) => (d <= o.rijenTot ? { kosten: 900, vertoningen: 20000 } : null),
    dagStand: { tot: o.tot, bijgewerkt_at: o.bijgewerkt_at, tijdzone: o.tijdzone },
  });
  for (const [naam, o] of [
    ["tot = vandaag, zonder tijdzone", { tot: VANDAAG, bijgewerkt_at: "2026-12-18 07:10:00+00", tijdzone: null, rijenTot: "2026-12-16" }],
    ["tot = vandaag + 1 (een account ten oosten van Amsterdam)", { tot: "2026-12-19", bijgewerkt_at: "2026-12-18T20:00:00Z", tijdzone: "Pacific/Auckland", rijenTot: STAND_TOT }],
  ] as const) {
    const { rij } = await run(gezond(o));
    check(`#51 ziet geen stilval en geen uitval (${naam})`, !/levert niet meer|Levering:/.test(rij(51).comments), rij(51).comments);
    check(`#12 houdt zijn advies (${naam})`, !rij(12).comments.includes("levering herstellen") && rij(12).comments.includes("verlaag het doel stapsgewijs"), rij(12).comments);
  }
  // De echte stilval blijft, ook met de stand zoals de sync hem schrijft (tot = vandaag, sync om 02:10 lokaal).
  const stil = await run({ ...bidonwinkel(), dagStand: { tot: VANDAAG, bijgewerkt_at: "2026-12-18 07:10:00+00", tijdzone: "America/New_York" } });
  check("de stilval van Bidonwinkel blijft (sinds 12 december, laatste kosten 11 december)", stil.rij(51).score === "Onvoldoende" && stil.rij(51).comments.includes("12 december") && stil.rij(51).comments.includes("11 december"), stil.rij(51).comments);
}

// ── Account 4: "Tuinkussen", een Search-campagne die haar budget in het venster opmaakte, zonder enige wijziging. ──
const KUSSEN = "Zoek | Kussens - tROAS";
const KLEED = "Zoek | Kleden";
const tuinkussen = (o: { vol?: number; wijziging?: boolean } = {}): Account => ({
  klant: "gads-9990008004", naam: "Tuinkussen",
  campagnes: [
    // Budget 40 per dag; in november `vol` van 40 x 30 besteed, Google meldt budgetbeperking; 22% verlies door budget en 45%
    // door ranking; doel-ROAS 500%, gehaald 460% (tussen 0,8 x het doel en het doel), onder het account. De opgeslagen
    // benutting van december is 0,6 terwijl de campagne elke dag levert.
    {
      naam: KUSSEN, id: "41", type: "SEARCH", strategie: "TARGET_ROAS", doel: 5, budget: 40, redenen: "BUDGET_CONSTRAINED",
      budgetVerlies: 0.22, rankVerlies: 0.45, benutting: 0.6,
      maand: (m) => {
        const k = m === DEC ? 39 * 17 : 40 * 30 * (o.vol ?? 0.97);
        return { kosten: k, verkopen: Math.round(k / 30), waarde: k * 4.6 };
      },
      dag: () => 39,
    },
    { naam: KLEED, id: "42", type: "SEARCH", strategie: "MAXIMIZE_CONVERSION_VALUE", budget: 200, maand: () => ({ kosten: 3000, verkopen: 120, waarde: 24000 }), dag: () => 100 },
  ],
  accountDag: () => ({ kosten: 140, vertoningen: 5000 }),
  wijzigingen: o.wijziging ? [
    { campaign_name: KUSSEN, change_datetime: "2026-11-10T09:00:00Z", resource_type: "CAMPAIGN_BUDGET", old_value: budgetJson(40), new_value: budgetJson(44) },
    { campaign_name: KUSSEN, change_datetime: "2026-11-20T09:00:00Z", resource_type: "CAMPAIGN_BUDGET", old_value: budgetJson(44), new_value: budgetJson(40) },
  ] : [],
});

async function blokBudgetVol() {
  console.log("7. De 95%-regel los: budget op in het venster, budgetbeperking, geen wijziging, elke dag levering");
  const t = (await run(tuinkussen())).rij(12).comments;
  check("geen 'verlaag het doel' voor een campagne die haar budget opmaakte", !t.includes("verlaag het doel") && !/Kussens - tROAS[^;]*remt/.test(t), t);
  check("geen 'De rem is ranking' voor die campagne", !/De rem is ranking[^.]*Kussens/.test(t), t);
  check("en geen 'Rendabel genoeg voor meer budget' zonder rendement dat het draagt (ROAS onder het account en het doel)", !/Rendabel genoeg voor meer budget[^.]*Kussens/.test(t), t);
  // Tegenvoorbeelden, elk met één verschil: 85% opgemaakt, of een budgetwijziging in het venster. Dan geldt de regel niet en
  // remt het doel wel.
  const minder = (await run(tuinkussen({ vol: 0.85 }))).rij(12).comments;
  check("met 85% opgemaakt blijft 'verlaag het doel'", minder.includes(`${KUSSEN} (budget 22%, ranking 45%): de doel-ROAS van nu (500%) remt`), minder);
  const gewijzigd = (await run(tuinkussen({ wijziging: true }))).rij(12).comments;
  check("met een budgetwijziging in het venster blijft 'verlaag het doel'", gewijzigd.includes("de doel-ROAS van nu (500%) remt"), gewijzigd);
}

function blokMerkLekGrenzen() {
  console.log("8. Het merklek: niet te vroeg, hele woorden, hele verwijderde uitsluitingen, niet gelezen is niet 'geen lek'");
  const basis = (o: Partial<MerkLekInvoer>): MerkLekInvoer => ({
    campagne: MERK, merken: ["haardplaats"], termenLopend: [], verwijderd: [{ datum: "2026-12-07", aantal: 1, voorbeelden: ["vuurtafel hoes"] }],
    bredeMerk: 2, roasVenster: 40, roasLopend: 35, lopend: { kosten: 300, waarde: 10500, dagen: 10, maand: DEC }, dagbudget: 30, vensterKort: "november 2026", ...o,
  });
  const vroeg = merkLek(basis({ termenLopend: [{ search_term: "haardplaats", cost: 17 }, { search_term: "gas vuurtafel", cost: 3 }], lopend: { kosten: 20, waarde: 700, dagen: 2, maand: DEC } }));
  check("op de 2e van de maand is US$3 generiek op US$20 geen lek", vroeg === null, JSON.stringify(vroeg));
  const laat = merkLek(basis({ termenLopend: [{ search_term: "haardplaats", cost: 230 }, { search_term: "gas vuurtafel", cost: 70 }] }));
  check("op de 10e met twee dagbudgetten generiek is het wel een lek", !!laat && laat.generiek.length === 1, JSON.stringify(laat));
  const weinig = merkLek(basis({ termenLopend: [{ search_term: "haardplaats", cost: 230 }, { search_term: "gas vuurtafel", cost: 40 }] }));
  check("onder twee dagbudgetten aan lekkosten geen lek via het aandeel", weinig === null, JSON.stringify(weinig));
  const dealer = merkLek(basis({ termenLopend: [{ search_term: "haardplaats", cost: 200 }, { search_term: "haardplaats dealer", cost: 100 }] }));
  check("'haardplaats dealer' is geen couponterm (hele woorden)", dealer === null || !dealer.coupon.some((c) => c.term.includes("dealer")), JSON.stringify(dealer));
  const deals = merkLek(basis({ termenLopend: [{ search_term: "haardplaats", cost: 200 }, { search_term: "haardplaats deals", cost: 100 }] }));
  check("'haardplaats deals' is wel een couponterm", !!deals && deals.coupon.some((c) => c.term === "haardplaats deals"), JSON.stringify(deals));
  const hoes = merkLek(basis({ termenLopend: [{ search_term: "haardplaats", cost: 150 }, { search_term: "haardplaats vuurtafel", cost: 90 }, { search_term: "haardplaats vuurtafel hoes", cost: 70 }] }));
  check("een verwijderde 'vuurtafel hoes' laat 'haardplaats vuurtafel hoes' binnen, niet 'haardplaats vuurtafel'", !!hoes && hoes.heropend.map((x) => x.term).join() === "haardplaats vuurtafel hoes" && hoes.coupon.length === 0, JSON.stringify(hoes));
  const hoesTekst = hoes ? merkLekTekst(hoes, basis({}), geld, null) : "";
  check("de tekst noemt ze 'termen die de verwijderde uitsluitingen weer binnenlaten'", hoesTekst.includes("termen die de verwijderde uitsluitingen weer binnenlaten: 'haardplaats vuurtafel hoes'"), hoesTekst);
  const niet = merkLek(basis({ termenLopend: null }));
  const nietTekst = niet ? merkLekTekst(niet, basis({}), geld, null) : "";
  check("niet gelezen met de deur open: geen doeladvies, met de reden", !!niet && niet.nietGelezen && nietTekst.includes("geen doeladvies") && nietTekst.includes("zoektermen van december 2026 zijn niet gelezen"), nietTekst);
  check("niet gelezen met de deur dicht en een gewone ROAS: geen lek", merkLek(basis({ termenLopend: null, verwijderd: [], bredeMerk: 0 })) === null);
}

async function blokZoektermenNietGelezen() {
  console.log("9. Haardplaats met de deur open: zoektermen niet gelezen is geen 'geen lek'");
  const niet = (await run({ ...haardplaats({ lek: false, deur: true }), faal: ["ads_search_terms_monthly"] })).rij(12).comments;
  check("zonder gelezen zoektermen geen 'verlaag het doel' voor de merkcampagne", !niet.includes("verlaag het doel") && !/Merk - tROAS[^;]*remt/.test(niet), niet);
  check("en de reden: de zoektermen van december zijn niet gelezen", niet.includes("zoektermen van december 2026 zijn niet gelezen"), niet);
  // Tegenvoorbeeld (vorige ronde): dezelfde deur open, maar de termen gelezen en alleen merk: geen lek, het doel remt.
  const wel = (await run(haardplaats({ lek: false, deur: true }))).rij(12).comments;
  check("met gelezen zoektermen zonder lek blijft 'verlaag het doel stapsgewijs'", wel.includes("verlaag het doel stapsgewijs") && !wel.includes("niet gelezen"), wel);
}

function blokSeizoen() {
  console.log("10. Seizoen: alleen met een piek vorig jaar");
  const vlak = new Map(MAANDEN.map((m) => [m, 3000] as [string, number]));
  check("een account zonder seizoenspiek krijgt geen seizoenszin", seizoensZin(vlak, NOV, DEC, 50, geld) === null);
  const piek = new Map(vlak); piek.set("2025-12-01", 7000);
  check("met een piek in december vorig jaar boven de budgetten van nu wel", (seizoensZin(piek, NOV, DEC, 50, geld) ?? "").startsWith("Seizoen:"));
}

async function main() {
  blokLevering();
  await blokStilval();
  await blokBenutting();
  await blokMerkLek();
  blokMeetbreuk();
  await blokLaatsteVolleDag();
  await blokBudgetVol();
  blokMerkLekGrenzen();
  await blokZoektermenNietGelezen();
  blokSeizoen();
  console.log(`\n${passed} geslaagd, ${failed} gefaald`);
  process.exit(failed > 0 ? 1 : 0);
}

main().catch((e) => { console.error(e); process.exit(1); });
