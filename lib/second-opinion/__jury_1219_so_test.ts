// De Second Opinion na de jury van 19 december 2026 (ronde 6, gemiddeld 6,2), verbeterplan punt 1 tot en met 3: het merklek
// eerst tegen de eigen zoekwoorden, de stand van nu in de rem en in groeiadvies, en geen tegenspraak tussen punten. Geen
// netwerk, geen database (FakeSupabase), geen model. Draaien:
//   tsx --tsconfig ./tsconfig.json lib/second-opinion/__jury_1219_so_test.ts
//
// WAAROM DEZE TEST BESTAAT
//
// Twee nieuwe fouten van deze ronde kwamen uit de vorige ronde zelf:
//   - "zet de verwijderde uitsluitingen terug" was het letterlijke advies van de jury van 18 december, gebouwd zonder de
//     uitsluitingen naast de eigen zoekwoorden te leggen: de vijf uitsluitingen die Auto-Apply verwijderde, blokkeerden de
//     eigen groep met kortingszoekwoorden en de klantenservicezoekwoorden (precies het type dat Auto-Apply mag verwijderen),
//     en de coupontermen die de campagne zelf koopt, telden als lek. De echte bron van het generieke verkeer (zoekwoorden zonder
//     merknaam op broad in de merkcampagne) stond nergens;
//   - low_manual_bids in #33 ("verhoog die biedingen") werd toegevoegd zonder koppeling aan de Catch-opzet die #31 aanprees.
// En het venster woog zwaarder dan de stand van nu: "de rem is ranking" op een venstermaand terwijl de lopende maand ruim de
// helft door budget verloor bij een benutting boven 100%; "verhoog stapsgewijs" op één goede maand tussen een maand zonder
// conversie en een lopende maand ver onder het account, na een verhoging die al was teruggedraaid. #31 zei "houd hem" op een
// handvol verkopen, #11 "stel het doel bij naar wat haalbaar is" bij een ROAS ver onder het account (en #12 het tegendeel), en
// #11 "Goed" op een doel dat alleen met merkverkeer gehaald werd.
//
// LES: elke reparatie bracht een nieuwe fout van hetzelfde gewicht. Elk blok heeft daarom het TEGENVOORBEELD van deze en van de
// vorige ronde: een verwijderde uitsluiting die met GEEN eigen zoekwoord botst, houdt "zet terug"; niet gelezen zoekwoorden
// geven "kijk na" en nooit een kaal "zet terug"; tikfouten van het merk in de merkcampagne zijn geen niet-merkzoekwoorden; een
// couponterm die de campagne niet zelf koopt, blijft een lek; een rem op ranking met te weinig dagen in de lopende maand blijft
// ranking; een campagne die rondom het venster ook goed draait, houdt "verhoog stapsgewijs"; een Catch-opzet met genoeg
// verkopen houdt "houd hem"; low_manual_bids zonder Catch houdt het advies; een doel dat onder het doel maar boven het account
// ligt, houdt "stel het doel bij"; een PMax zonder merkverkeer houdt "Goed". De toetsen kijken naar de klanttekst.
//
// Alles is VERZONNEN: namen ("Allestuinvuur", "Leerbank", "Drinkbus"), id's, datums en bedragen. De VORM volgt de jury.

import { FakeSupabase } from "../decision/__fake_supabase";
import { runSecondOpinionAudit } from "./evaluator";
import * as rs from "./recente-stand";
import type { MerkLekInvoer } from "./recente-stand";

let passed = 0, failed = 0;
const check = (name: string, cond: boolean, detail = "") => {
  if (cond) { passed++; console.log(`  ok  ${name}`); }
  else { failed++; console.log(`  FAIL  ${name}  ${detail.slice(0, 3000)}`); }
};
/** Een functie die op de basis nog niet bestaat: dan faalt de toets, in plaats van dat het bestand niet laadt. */
const fn = <T>(naam: string): T | null => (typeof (rs as Record<string, unknown>)[naam] === "function" ? (rs as unknown as Record<string, T>)[naam] : null);

global.fetch = (async () => { throw new Error("geen netwerk in deze test"); }) as unknown as typeof fetch;

const VANDAAG = "2026-12-19";
const STAND_TOT = "2026-12-18";
const NOV = "2026-11-01";
const OKT = "2026-10-01";
const DEC = "2026-12-01";
const VERS = "2026-12-19T07:10:00Z";
const geld = (n: number) => `US$${Math.round(n)}`;

/** "2024-12-01" t/m "2026-11-01". */
const MAANDEN = Array.from({ length: 24 }, (_, i) => {
  const d = new Date(Date.UTC(2024, 11 + i, 1));
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}-01`;
});
const datums = (van: string, tot: string) => {
  const uit: string[] = [];
  for (let t = Date.parse(`${van}T00:00:00Z`); t <= Date.parse(`${tot}T00:00:00Z`); t += 86_400_000) uit.push(new Date(t).toISOString().slice(0, 10));
  return uit;
};

// ── De zoekwoorden van een verzonnen merkcampagne, in de vorm van de jurybevinding ──

const MERKNAAM = "allestuinvuur";
type Zw = { tekst: string; groep: string; match: string };
const KORTING: Zw[] = [
  { tekst: "+alles +tuin +vuur +coupon", groep: "Kortingscode", match: "BROAD" },
  { tekst: "allestuinvuur coupon", groep: "Kortingscode", match: "BROAD" },
  { tekst: "allestuinvuur promo code", groep: "Kortingscode", match: "PHRASE" },
];
const ALGEMEEN: Zw[] = [
  { tekst: "allestuinvuur", groep: "Algemeen", match: "BROAD" },
  { tekst: "alles tuin vuur", groep: "Algemeen", match: "BROAD" },
  { tekst: "allestuinvuur klantenservice telefoonnummer", groep: "Algemeen", match: "EXACT" },
  { tekst: "alles tuin vuur discount codes", groep: "Algemeen", match: "EXACT" },
  // Tikfouten en volgordes van het merk: bewust in een merkcampagne, geen niet-merkzoekwoord.
  { tekst: "alles tuinvur", groep: "Algemeen", match: "BROAD" },
  { tekst: "allestuin vuur com", groep: "Algemeen", match: "BROAD" },
  { tekst: "allestuinvuurcom", groep: "Algemeen", match: "BROAD" },
  { tekst: "vuur alles tuin", groep: "Algemeen", match: "BROAD" },
  { tekst: "alle tuinvuur winkel", groep: "Algemeen", match: "BROAD" },
  // De echte bron van generiek verkeer: zonder merknaam, op broad.
  { tekst: "vuurvlam", groep: "Algemeen", match: "BROAD" },
  { tekst: "buiten vuurkorf sets opruiming", groep: "Algemeen", match: "BROAD" },
];
const VERWIJDERD = ["telefoonnummer", "klantenservice", "discount", "coupon", "promo"];
const TERMEN_DEC = [
  { search_term: "allestuinvuur", cost: 180, conversions_value: 4000 },
  { search_term: "allestuinvuur coupons", cost: 40, conversions_value: 0 },
  { search_term: "allestuinvuur promo code", cost: 16, conversions_value: 0 },
  { search_term: "gas vuurtafel", cost: 32, conversions_value: 0 },
  { search_term: "vuurtafel", cost: 17, conversions_value: 0 },
  { search_term: "propaan vuurkorf", cost: 15, conversions_value: 0 },
];

function blokMerkLekPuur() {
  console.log("1. Het merklek eerst tegen de eigen zoekwoorden (puur)");
  const invoer = (o: Partial<MerkLekInvoer>): MerkLekInvoer => ({
    campagne: "Zoek | Merk - tROAS", merken: [MERKNAAM], termenLopend: TERMEN_DEC,
    verwijderd: [{ datum: "2026-12-09", aantal: 5, voorbeelden: VERWIJDERD.slice(0, 3), teksten: VERWIJDERD }],
    bredeMerk: 6, eigenZoekwoorden: [...KORTING, ...ALGEMEEN], roasVenster: 50, roasLopend: 8, lopend: { kosten: 800, waarde: 6400, dagen: 18, maand: DEC },
    dagbudget: 50, vensterKort: "november 2026", ...o,
  });
  const l = rs.merkLek(invoer({}));
  const t = l ? rs.merkLekTekst(l, invoer({}), geld, null) : "";
  check("M1 de campagne lekt nog (generieke termen), maar geen couponterm telt als lek", !!l && (l.coupon ?? []).length === 0, JSON.stringify(l));
  check("M2 de kortingstermen die onder de eigen zoekwoorden vallen, staan als bewust", t.includes("kortingstermen die onder uw eigen zoekwoorden vallen (bewust, geen lek): 'allestuinvuur coupons'"), t);
  check("M3 'terugzetten' komt nergens voor", !/terug(zet|zetten)|uitsluitingen? terug|zet (die|ze|de [^.;]*uitsluiting[^.;]*) terug/.test(t), t);
  check("M4 alle vijf verwijderde uitsluitingen blokkeerden een eigen zoekwoord, met de groep 'Kortingscode' erbij", t.includes("Alle 5 verwijderde uitsluitingen blokkeerden uw eigen actieve zoekwoorden") && t.includes("groep 'Kortingscode'") && t.includes("laat het zo"), t);
  check("M5 de zoekwoorden zonder merknaam staan erbij: 'vuurvlam' en 'buiten vuurkorf sets opruiming'", t.includes("'vuurvlam' (BROAD)") && t.includes("'buiten vuurkorf sets opruiming' (BROAD)") && /haal de zoekwoorden zonder merknaam uit de merkcampagne/i.test(t), t);
  check("M6 TEGENVOORBEELD: tikfouten en volgordes van het merk zijn geen zoekwoorden zonder merknaam", !!l && (l.nietMerk ?? []).map((z) => z.tekst).sort().join("|") === "buiten vuurkorf sets opruiming|vuurvlam", JSON.stringify(l?.nietMerk));

  // Tegenvoorbeeld van deze ronde: een uitsluiting die met GEEN eigen zoekwoord botst, mag terug (en de couponterm is een lek).
  const alleenMerk = [{ tekst: "allestuinvuur", groep: "Algemeen", match: "EXACT" }];
  const o = rs.merkLek(invoer({ eigenZoekwoorden: alleenMerk }));
  const ot = o ? rs.merkLekTekst(o, invoer({ eigenZoekwoorden: alleenMerk }), geld, null) : "";
  // Review ronde 12: Auto-Apply verwijdert alleen botsende uitsluitingen, dus eerst nakijken welk zoekwoord ze blokkeerden; het
  // terugzetten blijft, als tweede stap.
  check("M7 TEGENVOORBEELD: zonder botsend eigen zoekwoord: eerst nakijken, dan 'zet ze dan terug', en de couponterm is een lek", /Kijk na welk zoekwoord de 5 verwijderde uitsluitingen die met geen eigen actief zoekwoord botsen \([^)]*\) blokkeerden[^.]*zet ze dan terug/.test(ot) && ot.includes("coupontermen: 'allestuinvuur coupons'"), ot);
  // Tegenvoorbeeld van de vorige ronde: niet gelezen zoekwoorden zijn niet "geen botsing": eerst nakijken.
  const n = rs.merkLek(invoer({ eigenZoekwoorden: null }));
  const nt = n ? rs.merkLekTekst(n, invoer({ eigenZoekwoorden: null }), geld, null) : "";
  check("M8 TEGENVOORBEELD: zoekwoorden niet gelezen: 'kijk na of ze een eigen zoekwoord blokkeerden', nooit een kaal 'zet de verwijderde uitsluitingen terug'", nt.includes("Kijk na of de verwijderde uitsluitingen een eigen zoekwoord blokkeerden") && !/Zet de verwijderde uitsluitingen terug/.test(nt), nt);
  // De zoektermen niet gelezen: geen doeladvies, en ook dan geen terugzetten van botsende uitsluitingen.
  const ng = rs.merkLek(invoer({ termenLopend: null }));
  const ngt = ng ? rs.merkLekTekst(ng, invoer({ termenLopend: null }), geld, null) : "";
  check("M9 zoektermen niet gelezen, zoekwoorden wel: geen doeladvies, de zoekwoorden zonder merknaam als deur, geen terugzetten", ngt.includes("geen doeladvies") && ngt.includes("'vuurvlam'") && !/zet (de|ze) [^.;]*terug/.test(ngt), ngt);

  console.log("   de toetsen eronder");
  const lijkt = fn<(t: string, m: string) => boolean>("lijktOpMerk");
  check("M10 tikfouten lijken op het merk; generieke termen met een stukje merk niet", !!lijkt && ["alles tuinvur", "allestuin vuur com", "vuur alles tuin", "alle tuinvuur winkel", "allestuinvuurcom"].every((x) => lijkt(x, MERKNAAM)) && !["vuurvlam", "buiten vuurkorf sets opruiming", "tuin vuur spelletjes", "vuurtafel"].some((x) => lijkt(x, MERKNAAM)));
  const bots = fn<(u: string, e: readonly Zw[]) => Zw | null>("botstMetEigenZoekwoord");
  check("M11 een uitsluiting botst alleen op een aaneengesloten woordgroep in een eigen zoekwoord ('promo' wel, 'promo actie' niet)", !!bots && bots("promo", KORTING)?.tekst === "allestuinvuur promo code" && bots("promo actie", KORTING) === null && bots("coupons", KORTING) !== null);
}

// ── Een verzonnen account met een flexibele vulling ──

interface Maand { kosten: number; conversies: number; waarde: number }
interface Campagne {
  naam: string; id: string; type: "SEARCH" | "PERFORMANCE_MAX" | "SHOPPING"; strategie: string; doel?: number; budget: number; aanbevolen?: number;
  status?: boolean; prioriteit?: number; start?: string;
  maand: (m: string) => Maand | null;
  is?: Record<string, { budget: number; rank: number; benutting?: number | null }>;
  klikkenNov?: number;
  /** Kosten per dag in de lopende maand (ads_campaign_daily). */
  dag?: (d: string) => number | null;
}
interface Account {
  klant: string; naam: string; campagnes: Campagne[];
  zoekwoorden?: Array<{ campaign_name: string } & Zw>;
  zoektermenDec?: Array<{ campaign_name: string; search_term: string; cost: number; conversions_value: number }>;
  autoApplyVerwijderd?: Array<{ campaign_name: string; tekst: string }>;
  budgetWijzigingen?: Array<{ campaign_name: string; datum: string; van: number; naar: number }>;
  producten?: Array<Record<string, unknown>>;
  pmaxTermen?: Array<{ campaign_name: string; search_term: string; cost: number; conversions_value: number }>;
  /** Leads naast de aankopen (gemengd): telling per maand per campagne. */
  leads?: (campagne: string, m: string) => number;
}

const budgetJson = (n: number) => JSON.stringify({ campaignBudget: { amountMicros: String(n * 1_000_000) } });

function zaai(sb: FakeSupabase, a: Account) {
  const alle = [...MAANDEN, DEC];
  sb.seed("accounts", [{ client_id: a.klant, name: a.naam, source: "google-ads", external_id: a.klant.replace("gads-", ""), agency_id: null, currency: "USD" }]);
  const per = (m: string) => a.campagnes.map((c) => c.maand(m)).filter((x): x is Maand => !!x);
  sb.seed("ads_account_monthly", alle.map((month) => { const xs = per(month); return { client_id: a.klant, month, cost: xs.reduce((s, x) => s + x.kosten, 0), conversions: xs.reduce((s, x) => s + x.conversies, 0), conversions_value: xs.reduce((s, x) => s + x.waarde, 0) }; }));
  const acties: Array<Record<string, unknown>> = [{ client_id: a.klant, conversion_action_id: "1", name: "Webwinkel aankoop", category: "PURCHASE", status: "ENABLED", type: "WEBPAGE", origin: "WEBSITE", ga4_event_name: null, primary_for_goal: true, include_in_conversions_metric: true }];
  if (a.leads) acties.push({ client_id: a.klant, conversion_action_id: "2", name: "Belverzoek", category: "PHONE_CALL_LEAD", status: "ENABLED", type: "WEBPAGE", origin: "WEBSITE", ga4_event_name: null, primary_for_goal: true, include_in_conversions_metric: true });
  sb.seed("ads_conversion_actions", acties);
  sb.seed("ads_conversion_action_monthly", alle.flatMap((month) => a.campagnes.flatMap((c) => {
    const x = c.maand(month);
    if (!x) return [];
    const r: Array<Record<string, unknown>> = [{ client_id: a.klant, month, campaign_id: c.id, campaign_name: c.naam, conversion_action_id: "1", conversion_action_name: "Webwinkel aankoop", conversions: x.conversies, conversions_value: x.waarde, all_conversions: x.conversies }];
    const l = a.leads?.(c.naam, month) ?? 0;
    if (l > 0) r.push({ client_id: a.klant, month, campaign_id: c.id, campaign_name: c.naam, conversion_action_id: "2", conversion_action_name: "Belverzoek", conversions: l, conversions_value: 0, all_conversions: l });
    return r;
  })));
  sb.seed("ads_campaign_metadata", a.campagnes.map((c) => ({
    client_id: a.klant, campaign_id: c.id, campaign_name: c.naam, campaign_type: c.type, bidding_strategy: c.strategie, bidding_strategy_target: c.doel ?? 0,
    bidding_target_bron: c.doel ? "campagne" : "geen", bidding_strategy_system_status: c.status ? "LIMITED_BY_BUDGET" : "ENABLED",
    budget_amount: c.budget, budget_recommended: c.aanbevolen ?? null, budget_period: "DAILY",
    serving_status: "SERVING", primary_status: c.status ? "LIMITED" : "ELIGIBLE", primary_status_reasons: c.status ? "BUDGET_CONSTRAINED" : null,
    geo_target_positive: "PRESENCE", geo_target_negative: "PRESENCE", start_date_time: `${c.start ?? "2024-01-01"} 00:00:00`, experiment_type: "BASE", updated_at: VERS,
    shopping_merchant_id: c.type === "SEARCH" ? null : "55", ...(c.prioriteit != null ? { shopping_priority: c.prioriteit } : {}),
  })));
  sb.seed("ads_campaign_monthly", alle.flatMap((month) => a.campagnes.flatMap((c) => {
    const x = c.maand(month);
    return x ? [{ client_id: a.klant, month, campaign_id: c.id, campaign_name: c.naam, campaign_type: c.type, cost: x.kosten, conversions: x.conversies + (a.leads?.(c.naam, month) ?? 0), conversions_value: x.waarde }] : [];
  })));
  sb.seed("ads_campaign_impression_share", a.campagnes.flatMap((c) => Object.entries(c.is ?? {}).map(([month, v]) => ({
    client_id: a.klant, month, campaign_name: c.naam, campaign_type: c.type, search_budget_lost_is: v.budget, search_rank_lost_is: v.rank, daily_budget: c.budget, budget_utilization: v.benutting ?? null,
  }))));
  sb.seed("ads_network_performance_monthly", a.campagnes.filter((c) => c.klikkenNov != null).map((c) => ({ client_id: a.klant, month: NOV, campaign_name: c.naam, network_type: "SEARCH", impressions: c.klikkenNov! * 20, clicks: c.klikkenNov, cost: c.maand(NOV)?.kosten ?? 0, conversions: c.maand(NOV)?.conversies ?? 0 })));
  sb.seed("google_dag_stand", ["ads_account_daily", "ads_campaign_daily"].map((tabel) => ({ client_id: a.klant, tabel, vanaf: "2024-12-01", tot: STAND_TOT, conversie_selectie: "" })));
  sb.seed("ads_campaign_daily", a.campagnes.flatMap((c) => c.dag ? datums(DEC, STAND_TOT).flatMap((date) => {
    const k = c.dag!(date);
    return k == null ? [] : [{ client_id: a.klant, date, campaign_id: c.id, campaign_name: c.naam, campaign_type: c.type, impressions: 100, clicks: 10, cost: k, conversions: 0, conversions_value: 0 }];
  }) : []));
  if (a.zoektermenDec) sb.seed("ads_search_terms_monthly", a.zoektermenDec.map((r, i) => ({ id: i + 1, client_id: a.klant, month: DEC, clicks: 10, conversions: r.conversions_value > 0 ? 1 : 0, ctr: 0.1, conversion_rate: 0, ...r })));
  if (a.zoekwoorden) sb.seed("ads_keyword_inventaris", a.zoekwoorden.map((z, i) => ({ client_id: a.klant, ad_group_id: `g-${z.groep}`, keyword_id: `k${i}`, ad_group_name: z.groep, campaign_name: z.campaign_name, keyword_text: z.tekst, match_type: z.match, campaign_status: "ENABLED", ad_group_status: "ENABLED", status: "ENABLED", quality_score: 8 })));
  const aa = (a.autoApplyVerwijderd ?? []).map((r, i) => ({
    id: `aa${i}`, client_id: a.klant, client_type: "GOOGLE_ADS_RECOMMENDATIONS_SUBSCRIPTION", change_type: "REMOVE", resource_type: "CAMPAIGN_CRITERION",
    campaign_name: r.campaign_name, change_datetime: "2026-12-09T14:21:00Z", changed_fields: "",
    old_value: JSON.stringify({ campaignCriterion: { keyword: { matchType: "PHRASE", text: r.tekst }, status: "ENABLED", negative: true } }), new_value: JSON.stringify({ campaignCriterion: {} }),
  }));
  const bw = (a.budgetWijzigingen ?? []).map((w, i) => ({ id: `w${i}`, client_id: a.klant, client_type: "GOOGLE_ADS_WEB_CLIENT", change_type: "UPDATE", resource_type: "CAMPAIGN_BUDGET", campaign_name: w.campaign_name, change_datetime: `${w.datum}T15:00:00Z`, old_value: budgetJson(w.van), new_value: budgetJson(w.naar) }));
  if (aa.length + bw.length > 0) sb.seed("ads_change_history", [...aa, ...bw]);
  if (a.producten) sb.seed("ads_shopping_products", a.producten.map((p, i) => ({ client_id: a.klant, item_id: `p${i}`, feed_label: "US", merchant_center_id: "55", status: "ELIGIBLE", issue_severity: p.issues ? "WARNING" : null, ...p })));
  if (a.producten) sb.seed("ads_product_performance_monthly", a.campagnes.filter((c) => c.type === "SHOPPING" && c.maand(NOV)).flatMap((c) => Array.from({ length: 10 }, (_, i) => ({ id: `${c.id}-${i}`, client_id: a.klant, month: NOV, campaign_name: c.naam, campaign_type: c.type, product_id: `p${i}`, product_title: `Leerbank model ${i}`, cost: c.maand(NOV)!.kosten / 10, conversions: c.maand(NOV)!.conversies / 10, conversions_value: c.maand(NOV)!.waarde / 10, roas: null, impressions: 1000, clicks: 50 }))));
  if (a.pmaxTermen) sb.seed("ads_pmax_search_terms_monthly", a.pmaxTermen.map((r) => ({ client_id: a.klant, month: NOV, campaign_id: r.campaign_name, ...r })));
}

async function run(a: Account) {
  const sb = new FakeSupabase();
  zaai(sb, a);
  const result = await runSecondOpinionAudit(sb as never, a.klant, "full", undefined, { vandaag: VANDAAG, koppeling: null, website: null });
  return (id: number) => result.rows.find((r) => r.templateId === id)!;
}

// ── Account 1: een webshop met een merkcampagne die eigen kortingszoekwoorden koopt, een kleine PMax met één goede maand, en
//    een zoekcampagne die haar doel niet haalt en onder het account zit. ──

const MERK = "Zoek | Merk - tROAS";
const GROOT = "PMax | Vuurtafels - tROAS 6";
const NOORD = "PMax | Noordkaap - tROAS 10";
const ZOEK = "Zoek | Vuurtafels - tROAS 5";
const STEEN = "Zoek | Haardstenen - tROAS 12";

const tuinvuur = (o: { noordGoed?: boolean; botsing?: boolean } = {}): Account => ({
  klant: "gads-9990001219", naam: "Allestuinvuur",
  campagnes: [
    { naam: MERK, id: "1", type: "SEARCH", strategie: "MAXIMIZE_CONVERSION_VALUE", doel: 20, budget: 50, aanbevolen: 100, status: true,
      maand: (m) => m === DEC ? { kosten: 800, conversies: 6, waarde: 6400 } : { kosten: 600, conversies: 20, waarde: 30000 }, is: { [NOV]: { budget: 0, rank: 0.26 } } },
    { naam: GROOT, id: "2", type: "PERFORMANCE_MAX", strategie: "MAXIMIZE_CONVERSION_VALUE", doel: 6, budget: 1500,
      maand: (m) => m === DEC ? { kosten: 15000, conversies: 50, waarde: 66000 } : m === OKT ? { kosten: 16000, conversies: 120, waarde: 200000 } : { kosten: 40000, conversies: 150, waarde: 240000 } },
    // Noordkaap: november goed (ROAS ~11,6), oktober 0 conversies en december tot nu ROAS ~0,07; de verhoging van 3 december is
    // op 8 december teruggedraaid. Met `noordGoed` zijn oktober en december ook goed (het tegenvoorbeeld).
    { naam: NOORD, id: "3", type: "PERFORMANCE_MAX", strategie: "MAXIMIZE_CONVERSION_VALUE", doel: 6, budget: 20, aanbevolen: 40, status: true,
      maand: (m) => m === NOV ? { kosten: 450, conversies: 3, waarde: 5200 }
        : m === OKT ? (o.noordGoed ? { kosten: 160, conversies: 2, waarde: 2400 } : { kosten: 160, conversies: 0, waarde: 0 })
        : m === DEC ? (o.noordGoed ? { kosten: 260, conversies: 2, waarde: 2600 } : { kosten: 260, conversies: 0.2, waarde: 19 })
        : m >= "2026-10-01" ? null : null },
    // Haalt haar doel (500%) niet en zit ver onder het account (ROAS 3,0 tegen ~6).
    { naam: ZOEK, id: "4", type: "SEARCH", strategie: "MAXIMIZE_CONVERSION_VALUE", doel: 5, budget: 200,
      maand: () => ({ kosten: 4000, conversies: 9, waarde: 12000 }), is: { [NOV]: { budget: 0.1, rank: 0.2 } } },
    // Tegenvoorbeeld: haalt haar doel (1.200%) niet, maar zit BOVEN het account (ROAS 8): daar mag "stel het doel bij".
    { naam: STEEN, id: "5", type: "SEARCH", strategie: "MAXIMIZE_CONVERSION_VALUE", doel: 12, budget: 100,
      maand: () => ({ kosten: 3000, conversies: 12, waarde: 24000 }) },
  ],
  zoekwoorden: (o.botsing === false ? [{ tekst: MERKNAAM, groep: "Algemeen", match: "EXACT" }] : [...KORTING, ...ALGEMEEN]).map((z) => ({ campaign_name: MERK, ...z })),
  zoektermenDec: TERMEN_DEC.map((t) => ({ campaign_name: MERK, ...t })),
  autoApplyVerwijderd: VERWIJDERD.map((tekst) => ({ campaign_name: MERK, tekst })),
  budgetWijzigingen: [
    { campaign_name: NOORD, datum: "2026-12-03", van: 20, naar: 60 },
    { campaign_name: NOORD, datum: "2026-12-08", van: 60, naar: 20 },
  ],
});

async function blokMerkLekAudit() {
  console.log("2. De audit: #12 en #13 leggen de verwijderde uitsluitingen eerst tegen de eigen zoekwoorden");
  const r = await run(tuinvuur());
  const t12 = r(12).comments, t13 = r(13).comments, t41 = r(41).comments;
  const terug = /uitsluiting(en)?[^.]*terug|zet (die|ze) terug|terugzet/;
  check("A1 #12 zegt nergens 'zet de verwijderde uitsluitingen terug'", !terug.test(t12.replace(/het budget terug naar[^.]*\./g, "")), t12);
  check("A2 #13 zegt nergens 'zet die terug'", !terug.test(t13), t13);
  check("A3 #12 telt geen couponterm als lek en noemt de kortingstermen als bewust", !t12.includes("couponterm") && t12.includes("kortingstermen die onder uw eigen zoekwoorden vallen"), t12);
  check("A4 #12 noemt de zoekwoorden zonder merknaam: 'vuurvlam' en 'buiten vuurkorf sets opruiming'", t12.includes("'vuurvlam'") && t12.includes("'buiten vuurkorf sets opruiming'"), t12);
  check("A5 #13 noemt dezelfde zoekwoorden zonder merknaam, met de naam van de merkcampagne", /In de merkcampagne Zoek \| Merk - tROAS staan 2 actieve zoekwoorden zonder de merknaam: 'vuurvlam' \(BROAD\), 'buiten vuurkorf sets opruiming' \(BROAD\)/.test(t13), t13);
  check("A6 #12 en #13 noemen de groep 'Kortingscode' en 'het type dat Auto-Apply mag verwijderen'", t12.includes("groep") && t12.includes("'Kortingscode'") && t13.includes("het type dat Auto-Apply mag verwijderen"), `${t12}\n${t13}`);
  check("A7 #12 geeft geen 'koop- en kortingsverkeer' als gevolg van uitsluitingen die eigen zoekwoorden blokkeerden", !t12.includes("koop- en kortingsverkeer"), t12);
  check("A8 #41 zegt nergens 'terugzetten'", !/terugzet|zet (die|ze) terug/.test(t41), t41);
  // Tegenvoorbeeld: dezelfde verwijderde uitsluitingen in een merkcampagne zonder die zoekwoorden: dan wel terugzetten.
  const z = await run(tuinvuur({ botsing: false }));
  const z12 = z(12).comments, z13 = z(13).comments;
  check("A9 TEGENVOORBEELD: zonder botsende eigen zoekwoorden blijft het advies 'zet ... terug', en de couponterm is een lek", /Kijk na welk zoekwoord de 5 verwijderde uitsluitingen die met geen eigen actief zoekwoord botsen[^.]*zet ze dan terug/.test(z12) && z12.includes("coupontermen: 'allestuinvuur coupons'") && /kijk na welk zoekwoord ze blokkeerden[^.]*zet ze dan terug als ze bewust stonden/.test(z13), `${z12}\n${z13}`);
}

async function blokGroei() {
  console.log("3. #12: geen verhoging op één goede maand; een eerdere verhoging die is teruggedraaid, staat erbij");
  const t = (await run(tuinvuur()))(12).comments;
  check("G1 Noordkaap krijgt geen 'verhoog stapsgewijs'", !/verhoog stapsgewijs[^.]*Noordkaap/.test(t), t);
  check("G2 de tekst noemt oktober (0 conversies), november (3 conversies) en december (ROAS 0,07)", /PMax \| Noordkaap - tROAS 10 \(oktober 2026 [^;]*0 conversies; november 2026 [^;]*3 conversies, ROAS [^;]*; december 2026 tot nu [^;]*ROAS 0,07×/.test(t), t);
  check("G3 de verhoging van 3 december die op 8 december is teruggedraaid, staat erbij", /de verhoging van 3 dec \(US\$20 naar US\$60\) is op 8 dec teruggedraaid naar US\$20/.test(t), t);
  check("G4 Noordkaap staat niet ook onder 'Nog niet te beoordelen'", !/Nog niet te beoordelen[^.]*Noordkaap/.test(t), t);
  // Tegenvoorbeeld: oktober en december bevestigen november: dan wel stapsgewijs verhogen (met de teruggedraaide verhoging erbij).
  const g = (await run(tuinvuur({ noordGoed: true })))(12).comments;
  check("G5 TEGENVOORBEELD: rondom het venster ook goed: 'verhoog stapsgewijs' blijft, met de vraag naar de teruggedraaide verhoging", /verhoog stapsgewijs richting het aanbevolen budget en volg het rendement: PMax \| Noordkaap - tROAS 10 \(de verhoging van 3 dec \(US\$20 naar US\$60\) is op 8 dec teruggedraaid naar US\$20: vraag eerst waarom\)/.test(g), g);
}

async function blokDoel11() {
  console.log("4. #11: 'stel het doel bij' alleen op of boven het account");
  const t = (await run(tuinvuur()))(11).comments;
  check("D1 een campagne onder haar doel EN onder het account krijgt 'verlaag het doel hier niet', geen 'bijstellen naar haalbaar'", /Verlaag het doel hier niet/.test(t) && /Zoek \| Vuurtafels - tROAS 5 \(ROAS 3,00× tegen [\d,]+× voor het account\)/.test(t) && !/Haalt het eigen doel niet \(minder dan 80% ervan\): [^.]*Vuurtafels/.test(t), t);
  check("D2 met de verwijzing naar dezelfde rolkeuze (#12, #13 en #27)", /#13 en #27/.test(t) && /#12/.test(t), t);
  check("D3 TEGENVOORBEELD: een campagne onder haar doel maar boven het account houdt 'stel het doel bij naar wat haalbaar is'", /Haalt het eigen doel niet \(minder dan 80% ervan\): Zoek \| Haardstenen - tROAS 12\. [^.]*stel het doel bij naar wat haalbaar is/.test(t), t);
}

// ── Account 2: een meubelzaak met een Shopping-campagne waarvan het budget NU de rem is, en een Catch-opzet. ──

const SH = "Shopping | Leerbank | 2020";
const CA = "Shopping | Leerbank | Catch generiek";
const leerbank = (o: { dagenDec?: number; budgetDec?: number; verkopen?: number; catch?: boolean; vertoond?: boolean; productMerk?: string } = {}): Account => {
  const v = o.verkopen ?? 2;
  return {
    klant: "gads-9990002219", naam: "Leerbank",
    campagnes: [
      { naam: SH, id: "11", type: "SHOPPING", strategie: "MANUAL_CPC", budget: 90, aanbevolen: 180, status: true, prioriteit: 0, klikkenNov: 700,
        maand: (m) => m >= OKT ? { kosten: m === DEC ? 1500 : 1600, conversies: v, waarde: v * 2300 } : { kosten: 3200, conversies: v, waarde: v * 1700 },
        is: { [NOV]: { budget: 0, rank: 0.3 }, [DEC]: { budget: o.budgetDec ?? 0.55, rank: 0.12, benutting: 1.02 } },
        dag: (d) => Number(d.slice(8, 10)) <= (o.dagenDec ?? 18) ? 85 : null },
      ...(o.catch === false ? [] : [{ naam: CA, id: "12", type: "SHOPPING" as const, strategie: "MANUAL_CPC", budget: 25, prioriteit: 2, start: "2026-10-01", klikkenNov: 13,
        maand: (m: string) => m >= OKT ? { kosten: 0.65, conversies: 0, waarde: 0 } : null, is: { [NOV]: { budget: 0, rank: 0.85 } } }]),
    ],
    leads: (c, m) => (c === SH ? (m >= OKT ? 12 : 18) : 0),
    producten: Array.from({ length: 20 }, (_, i) => ({ title: `Leerbank model ${i}`, brand: o.productMerk ?? "leerbank meubel", price: 2500, availability: "IN_STOCK", issues: "low_manual_bids", impressions: o.vertoond === false ? 0 : i === 0 ? 0 : 60 })),
  };
};

async function blokNuBudget() {
  console.log("5. #12: de stand van nu weegt mee in de rem");
  const t = (await run(leerbank()))(12).comments;
  check("N1 geen 'De rem is ranking' voor een campagne die nu 55% op budget verliest bij 102% benutting", !/De rem is ranking[^.]*Shopping \| Leerbank \| 2020/.test(t), t);
  check("N2 wel 'nu is het budget de rem', met december en november naast elkaar en het aanbevolen budget US$180", /Nu is het budget de rem, niet de ranking/.test(t) && /in december 2026 tot nu \(18 dagen met levering\) 55% verlies door budget en 12% door ranking, benutting 102%/.test(t) && /in november 2026 0% door budget en 30% door ranking/.test(t) && t.includes("aanbevolen US$180"), t);
  // Tegenvoorbeelden: te weinig dagen in de lopende maand, of een budgetverlies onder de alarmgrens: dan blijft ranking de rem.
  const kort = (await run(leerbank({ dagenDec: 6 })))(12).comments;
  check("N3 TEGENVOORBEELD: 6 dagen met levering in december: ranking blijft de rem", /De rem is ranking[^.]*Shopping \| Leerbank \| 2020/.test(kort) && !/Nu is het budget de rem/.test(kort), kort);
  const laag = (await run(leerbank({ budgetDec: 0.15 })))(12).comments;
  check("N4 TEGENVOORBEELD: 15% budgetverlies in december (onder de alarmgrens): ranking blijft de rem", /De rem is ranking[^.]*Shopping \| Leerbank \| 2020/.test(laag), laag);
}

async function blokCatch() {
  console.log("6. #31 en #33: geen tegenspraak over de Catch-opzet");
  const r = await run(leerbank());
  const t31 = r(31).comments, t33 = r(33).comments;
  check("C1 #31 zegt geen 'Houd hem' op 4 tegen 4 verkopen", !/Houd hem/.test(t31) && /te weinig verkopen \(4 tegen 4; een oordeel vanaf 30 per periode\)/.test(t31), t31);
  check("C2 #31 zet de leads ernaast", /Leads in de kolom: 36 naar 24 \(-33%\)/.test(t31), t31);
  check("C3 #33 zegt niet 'verhoog die biedingen' bij bewuste Catch-biedingen", !/verhoog (die|het) bi?ed/i.test(t33) && /bewuste Catch-biedingen \(#31: Shopping \| Leerbank \| Catch generiek, gemiddeld US\$0,05 per klik op de hoogste prioriteit\): niet verhogen/.test(t33), t33);
  check("C4 #33 noemt hoeveel producten met de melding wel vertoningen kregen, en het ene zonder", /19 van de 20 kregen in de laatste 30 dagen wel vertoningen/.test(t33) && /Alleen het ene product zonder één vertoning mist echt de veiling/.test(t33), t33);
  // Tegenvoorbeelden: genoeg verkopen houdt het oordeel; zonder Catch houdt low_manual_bids het advies (alleen waar het raakt).
  const veel = (await run(leerbank({ verkopen: 20 })))(31).comments;
  check("C5 TEGENVOORBEELD: 40 tegen 40 verkopen: 'Houd hem' blijft", /Houd hem/.test(veel), veel);
  const zonder = (await run(leerbank({ catch: false, vertoond: false })))(33);
  // Review ronde 12: het merk van de producten staat in geen Catch-naam (geen koppeling product-campagne): dan geen "bewuste
  // Catch-biedingen", maar het advies per product.
  const anderMerk = (await run(leerbank({ productMerk: "zitcomfort" })))(33).comments;
  check("C7 producten van een merk buiten de Catch-namen krijgen geen 'bewuste Catch-biedingen: niet verhogen'", !/bewuste Catch-biedingen/.test(anderMerk) && /het lage bod kost die producten alleen een deel van de veilingen|verhoog het bod van/.test(anderMerk), anderMerk);
  check("C6 TEGENVOORBEELD: zonder Catch en zonder vertoningen: verhoog het bod van de 20 producten zonder één vertoning, hoogstens Voldoende", /verhoog het bod van de 20 producten zonder één vertoning/.test(zonder.comments) && zonder.score !== "Goed", `${zonder.score}: ${zonder.comments}`);
}

// ── Account 3: een webshop met een PMax die zijn doel alleen met de eigen merknaam haalt. ──

const DB = "PMax | Drinkbus - tROAS 5";
const drinkbus = (merk: number): Account => ({
  klant: "gads-9990003219", naam: "Drinkbus",
  campagnes: [{ naam: DB, id: "21", type: "PERFORMANCE_MAX", strategie: "MAXIMIZE_CONVERSION_VALUE", doel: 5, budget: 60,
    maand: () => ({ kosten: 1000, conversies: 200, waarde: 4800 }) }],
  pmaxTermen: [
    { campaign_name: DB, search_term: "drinkbus", cost: merk, conversions_value: merk * 7.5 },
    { campaign_name: DB, search_term: "waterfles kind", cost: 1000 - merk, conversions_value: (1000 - merk) * 3.2 },
  ],
});

async function blokMerkDoel() {
  console.log("7. #11: een doel dat alleen met merkverkeer gehaald wordt");
  const m = (await run(drinkbus(750)))(11);
  check("B1 #11 is hoogstens Voldoende en noemt de ROAS zonder merk tegen het doel (3,20× tegen 5,00×)", m.score === "Voldoende" && /'PMax \| Drinkbus - tROAS 5' zonder merk 3,20× tegen doel 5,00×/.test(m.comments), `${m.score}: ${m.comments}`);
  const z = (await run(drinkbus(200)))(11);
  check("B2 TEGENVOORBEELD: met 20% merkverkeer geen merkvoorbehoud en 'Goed' blijft", z.score === "Goed" && !/Zonder de eigen merknaam/.test(z.comments), `${z.score}: ${z.comments}`);
}

async function main() {
  blokMerkLekPuur();
  await blokMerkLekAudit();
  await blokGroei();
  await blokDoel11();
  await blokNuBudget();
  await blokCatch();
  await blokMerkDoel();
  console.log(`\n${passed} geslaagd, ${failed} gefaald`);
  process.exit(failed > 0 ? 1 : 0);
}

main().catch((e) => { console.error(e); process.exit(1); });
