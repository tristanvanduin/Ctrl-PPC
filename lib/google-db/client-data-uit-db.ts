// Het antwoord van /api/google-ads/client-data voor een ECHTE Google-klant, uit de database die de
// nachtsync vult. Geen enkele Google-operatie.
//
// WAAROM (10 december 2026). Het Overzicht van een Google-klant gaf "Google Ads API error (429):
// RESOURCE_EXHAUSTED ... retry 61211s" met de ruwe JSON eronder. De route las bij ELKE paginaweergave
// 17 operaties live (vijf jaar maanden en weken, campagnes, vertoningsaandeel, conversieacties,
// structuur, zoektermen, advertentiegroepen, producten, wijzigingen), en de meldingenbel in de
// topbalk nog eens 2 per account voor alle klanten. Met Explorer-toegang zijn er 2.880 per dag voor
// het hele platform, en de nachtsync gebruikt er ~1.450. De rest ging op aan paginaweergaven.
// Besluit eigenaar: "Wel even fixen dus dat we niet elke keer live calls doen."
//
// DEZELFDE VORM, DEZELFDE OMZETTING. De rijen komen uit de tabellen die de orchestrator schrijft
// (lib/sync/orchestrator.ts: ads_account_monthly, ads_account_weekly, ads_campaign_monthly, met
// DEZELFDE conversieselectie uit client_settings.conversion_actions), worden terug in de vorm van de
// live getters gezet (GoogleAdsMetrics) en gaan door dezelfde adapter als de live route
// (googleAdsMonthlyToApiData, googleAdsWeeklyByYear). Op dezelfde maanden geven ze dus dezelfde
// totalen; lib/google-db/__client_data_uit_db_test.ts legt dat vast met nep-data die beide voedt.
//
// WAT ANDERS IS DAN LIVE (bewust, en per veld te zien):
//   - De historie is wat de database heeft: 24 maanden (lib/sync/wekelijkse-laag.ts, planHistorie),
//     niet vijf jaar. Voor de prognose betekent dat: de seizoenscorrectie (lib/forecast.ts) ziet
//     hoogstens één volledig vorig jaar plus het lopende, waar hij er vroeger tot vijf zag. Een
//     seizoenspatroon rust dan op één jaar in plaats van een gemiddelde over meerdere: een uitschieter
//     in dat ene jaar telt zwaarder. Het geschatte jaardoel (regel A in lib/analysis/standaard-jaardoel.ts:
//     vorig jaar in alle twaalf maanden kosten) werkt met 24 maanden gewoon; tot de historie is
//     ingehaald (de database begint voor de meeste klanten in oktober 2025) is vorig jaar niet
//     compleet en is de schatting "geen", met die reden erbij. Dat is eerlijk: de cijfers ervoor
//     zijn er niet.
//   - De lopende maand loopt tot de laatste geslaagde sync (dataStand uit client_sync_status: de dag ervoor),
//     niet tot gisteren. Na de nachtsync (per accounttijdzone 01:00-03:00 lokaal, lib/sync/nacht-tijdzone.ts) is dat hetzelfde. Een maand zonder rij in dat venster is
//     een echte nul, zoals live (syncbronDataStand).
//   - "Laatste 30 dagen" (advertentiegroepen, producten, verspilde zoektermen) is in de database een
//     maandkorrel: de lopende maand plus de vorige zolang de 30 dagen daarin vallen (dertigDagenMaanden).
//     De campagnestructuur telt de kosten van 30 dagen uit ads_campaign_daily (dagkorrel, zoals live).
//   - Het vertoningsaandeel is per maand opgeslagen; hier de laatste maand per campagne met
//     vertoningen (live: één totaal over 90 dagen).
//   - De tellingen in de accountstructuur (advertentiegroepen, assetgroepen, productgroepen) zijn de
//     eenheden met verkeer in de laatste maand, niet "alle ingeschakelde": de database bewaart geen
//     lijst van lege groepen.
//
// Een klant zonder gesynchroniseerde data (net gekoppeld, de eerste sync loopt: planEersteSync in
// lib/sync/eerste-sync.ts) krijgt dezelfde vorm met lege reeksen en `laadgrens: null`; geen live
// terugval die het quotum opmaakt.

import type { SupabaseClient } from "@supabase/supabase-js";
import type { GoogleAdsMetrics, CampaignStructure, ChangeEvent } from "@/lib/api/google-ads";
import { detectPurposeFromApi, detectBucketLabel, detectAccountStrategy } from "@/lib/api/google-ads";
import { googleAdsMonthlyToApiData, googleAdsWeeklyByYear, type YearDataInput } from "@/lib/api/adapter";
import { schattingUitJaren } from "@/lib/analysis/standaard-jaardoel";
import { syncbronDataStand, gerealiseerdTotMaand } from "@/lib/api/client-data-stand";
import { eis, alleRijen } from "@/lib/analysis/db-veilig";
import { today, addDays } from "@/lib/reporting-date";
import { logger } from "@/lib/logger";

/** Hoogstens zoveel rijen per tabel per klant (PostgREST geeft er per pagina 1.000). */
const MAX_RIJEN = 20_000;

// ── De rijen zoals de sync ze schrijft ──────────────────────────────────────

export interface DbMaandRij {
  month: string; impressions: number | string; clicks: number | string; cost: number | string;
  conversions: number | string; conversions_value: number | string;
  ctr?: number | string | null; avg_cpc?: number | string | null; cost_per_conversion?: number | string | null; conversion_rate?: number | string | null;
}
export interface DbWeekRij extends Omit<DbMaandRij, "month"> { week_start: string }
export interface DbCampagneMaandRij extends DbMaandRij {
  campaign_id: string; campaign_name: string; campaign_status: string | null; campaign_type?: string | null;
}
export interface DbVertoningsaandeelRij {
  campaign_id: string; campaign_name: string; campaign_type: string | null; month: string;
  impressions?: number | string | null; cost: number | string; conversions: number | string;
  search_impression_share: number | string | null; search_budget_lost_is: number | string | null; search_rank_lost_is: number | string | null;
  daily_budget: number | string | null; budget_utilization: number | string | null;
}
export interface DbConversieactieRij {
  conversion_action_id: string; name: string | null; category: string | null; status: string | null; type: string | null; primary_for_goal: boolean | null;
}
export interface DbCampagneMetaRij { campaign_id: string; campaign_name: string | null; campaign_type: string | null; bidding_strategy: string | null; serving_status?: string | null }
export interface DbCampagneDagRij { campaign_id: string; campaign_name: string | null; campaign_type: string | null; date: string; impressions: number | string; cost: number | string; conversions: number | string; conversions_value?: number | string | null }
export interface DbAdvertentiegroepRij { campaign_name: string; ad_group_id: string; ad_group_name: string; month: string; impressions: number | string; clicks: number | string; cost: number | string; conversions: number | string; conversions_value: number | string }
export interface DbAssetgroepRij { campaign_id: string; asset_group_id: string; month: string; asset_group_status?: string | null }
export interface DbProductRij { campaign_name: string; campaign_type?: string | null; product_title: string | null; product_id: string | null; month: string; impressions: number | string; clicks: number | string; cost: number | string; conversions: number | string; conversions_value: number | string }
export interface DbVerspildeTermRij { search_term: string; campaign_name: string | null; ad_group_name: string | null; week_start: string; impressions: number | string; clicks: number | string; cost: number | string; term_status: string | null }
export interface DbWijzigingRij { change_datetime: string; resource_type: string | null; change_resource_name: string | null; campaign_name: string | null; change_type: string | null; old_value: string | null; new_value: string | null; user_email: string | null; changed_fields?: string | null; client_type?: string | null }

export interface GoogleDbRijen {
  maanden: DbMaandRij[];
  weken: DbWeekRij[];
  campagneMaanden: DbCampagneMaandRij[];
  vertoningsaandeel: DbVertoningsaandeelRij[];
  conversieacties: DbConversieactieRij[];
  campagneMeta: DbCampagneMetaRij[];
  campagneDagen30: DbCampagneDagRij[];
  advertentiegroepen: DbAdvertentiegroepRij[];
  assetgroepen: DbAssetgroepRij[];
  producten: DbProductRij[];
  verspildeTermen: DbVerspildeTermRij[];
  wijzigingen: DbWijzigingRij[];
  laatsteSync: string | null;
}

const getal = (v: unknown): number => {
  const n = typeof v === "number" ? v : Number(v ?? 0);
  return Number.isFinite(n) ? n : 0;
};

/** Een opgeslagen maand- of weekrij terug in de vorm van de live getter (GoogleAdsMetrics). De afgeleide
 *  velden komen uit de rij zelf (de sync schreef ze uit dezelfde getter); ontbreken ze, dan herrekend. */
export function metricsUitDbRij(datum: string, r: Omit<DbMaandRij, "month">): GoogleAdsMetrics {
  const impressions = getal(r.impressions), clicks = getal(r.clicks), cost = getal(r.cost), conversions = getal(r.conversions);
  const metStandaard = (v: unknown, terug: number) => (v === null || v === undefined || v === "" ? terug : getal(v));
  return {
    date: String(datum).slice(0, 10),
    impressions, clicks, cost, conversions,
    conversionsValue: getal(r.conversions_value),
    ctr: metStandaard(r.ctr, impressions > 0 ? clicks / impressions : 0),
    avgCpc: metStandaard(r.avg_cpc, clicks > 0 ? cost / clicks : 0),
    costPerConversion: metStandaard(r.cost_per_conversion, conversions > 0 ? cost / conversions : 0),
    conversionRate: metStandaard(r.conversion_rate, clicks > 0 ? conversions / clicks : 0),
  };
}

/** De maanden (YYYY-MM-01) die "de laatste 30 dagen" in een maandtabel benaderen: de maand van 30 dagen
 *  terug t/m de lopende. Live was dat LAST_30_DAYS; de database heeft voor deze tabellen alleen maanden. */
export function dertigDagenMaanden(vandaag: string): string {
  return `${addDays(vandaag, -30).slice(0, 7)}-01`;
}

const jaarNummer = (d: string) => Number(String(d).slice(0, 4));

/**
 * De pure bouwer: rijen in, het antwoord van de route uit. Dezelfde stappen als de live route had
 * (app/api/google-ads/client-data/route.ts vóór 10 december 2026), alleen met de rijen uit de database.
 */
export function bouwGoogleClientData(customerId: string, rijen: GoogleDbRijen, vandaag: string = today()) {
  const currentYear = jaarNummer(vandaag);

  const maandMetrics = [...rijen.maanden]
    .sort((a, b) => String(a.month).localeCompare(String(b.month)))
    .map((r) => metricsUitDbRij(r.month, r));
  const weekMetrics = rijen.weken.map((r) => metricsUitDbRij(r.week_start, r));

  // Per jaar, zoals de live route: de historie vóór het lopende jaar, alleen jaren met kosten of conversies.
  const weekPerJaar = googleAdsWeeklyByYear(weekMetrics);
  const jaren = [...new Set(maandMetrics.map((m) => jaarNummer(m.date)))].filter((j) => j < currentYear).sort((a, b) => a - b);
  const historicalYears: YearDataInput[] = [];
  for (const y of jaren) {
    const monthly = googleAdsMonthlyToApiData(maandMetrics.filter((m) => jaarNummer(m.date) === y));
    if (monthly.some((m) => m.conversions > 0 || m.adSpend > 0)) {
      historicalYears.push({ year: y, monthly, weekly: weekPerJaar.get(y) ?? [] });
    }
  }
  const currentYearMonthly = googleAdsMonthlyToApiData(maandMetrics.filter((m) => jaarNummer(m.date) === currentYear));
  const currentYearWeekly = weekPerJaar.get(currentYear) ?? [];

  // De stand: t/m de dag vóór de laatste geslaagde sync, nooit later dan gisteren (syncbronDataStand in
  // lib/api/client-data-stand.ts). Niet begrensd op de nieuwste maandrij: een maand zonder rij in het venster van
  // de sync is een echte nul (gepauzeerd account), zoals hij live ook was.
  const laatsteMaand = maandMetrics.length > 0 ? maandMetrics[maandMetrics.length - 1].date.slice(0, 7) : null;
  const dataStand = syncbronDataStand(laatsteMaand, rijen.laatsteSync, vandaag);
  const realizedThroughMonth = gerealiseerdTotMaand(dataStand, currentYear, currentYearMonthly.map((m) => m.month));
  const { targetCurrentYear, doelHerkomst } = schattingUitJaren(historicalYears, currentYear, currentYearMonthly, realizedThroughMonth);

  const campagne = (c: DbCampagneMaandRij) => {
    const m = metricsUitDbRij(c.month, c);
    return {
      campaignId: String(c.campaign_id),
      campaignName: c.campaign_name,
      campaignStatus: c.campaign_status ?? "",
      month: m.date,
      conversions: Math.round(m.conversions),
      revenue: Math.round(m.conversionsValue),
      adSpend: Math.round(m.cost),
      impressions: m.impressions,
      clicks: m.clicks,
      ctr: m.ctr,
      avgCpc: m.avgCpc,
      conversionRate: m.conversionRate,
    };
  };
  const campagneMaanden = [...rijen.campagneMaanden].sort((a, b) => String(a.month).localeCompare(String(b.month)) || String(a.campaign_id).localeCompare(String(b.campaign_id)));
  const campaigns = campagneMaanden.filter((c) => jaarNummer(c.month) === currentYear).map(campagne);
  const campaignsHistorical = campagneMaanden.filter((c) => jaarNummer(c.month) === currentYear - 1).map(campagne);

  return {
    customerId,
    currentYear,
    realizedThroughMonth,
    dataStand,
    targetCurrentYear,
    doelHerkomst,
    historicalYears,
    currentYearMonthly,
    currentYearWeekly,
    campaigns,
    campaignsHistorical,
    impressionShare: vertoningsaandeelUitDb(rijen.vertoningsaandeel),
    conversionActions: conversieactiesUitDb(rijen.conversieacties),
    accountStructure: accountStructuurUitDb(rijen),
    wastefulSearchTerms: verspildeTermenUitDb(rijen.verspildeTermen),
    ...advertentiegroepenUitDb(rijen.advertentiegroepen),
    ...productenUitDb(rijen.producten),
    changeHistory: wijzigingenUitDb(rijen.wijzigingen),
    /** De eerste maand in de database: wat ervóór ligt is onbekend, niet leeg (googleLaadgrens). */
    laadgrens: maandMetrics.length > 0 ? maandMetrics[0].date.slice(0, 7) : null,
  };
}

/** Het nieuwste opgeslagen vertoningsaandeel per campagne (maand met vertoningen), in de vorm van de live route. */
export function vertoningsaandeelUitDb(rows: readonly DbVertoningsaandeelRij[]) {
  const laatste = new Map<string, DbVertoningsaandeelRij>();
  for (const r of rows) {
    if (r.impressions !== undefined && r.impressions !== null && getal(r.impressions) <= 0) continue;
    const eerder = laatste.get(r.campaign_id);
    if (!eerder || String(r.month) > String(eerder.month)) laatste.set(r.campaign_id, r);
  }
  return [...laatste.values()]
    .sort((a, b) => getal(b.cost) - getal(a.cost))
    .map((r) => ({
      campaignId: String(r.campaign_id),
      campaignName: r.campaign_name,
      campaignType: r.campaign_type ?? "UNKNOWN",
      cost: Math.round(getal(r.cost)),
      conversions: Math.round(getal(r.conversions)),
      searchImpressionShare: getal(r.search_impression_share),
      searchBudgetLostIS: getal(r.search_budget_lost_is),
      searchRankLostIS: getal(r.search_rank_lost_is),
      dailyBudget: Math.round(getal(r.daily_budget)),
      budgetUtilization: parseFloat(getal(r.budget_utilization).toFixed(2)),
    }));
}

/** ads_conversion_actions in de vorm die het instellingenpaneel kent; verwijderde acties niet (zoals live). */
export function conversieactiesUitDb(rows: readonly DbConversieactieRij[]) {
  return rows
    .filter((a) => a.status !== "REMOVED")
    .map((a) => ({
      id: String(a.conversion_action_id),
      name: a.name ?? "",
      category: a.category ?? "",
      status: (a.status ?? "ENABLED") as "ENABLED" | "REMOVED" | "HIDDEN",
      type: a.type ?? "",
      primaryForGoal: a.primary_for_goal === true,
    }))
    .sort((a, b) => a.name.localeCompare(b.name));
}

const BEEINDIGD = new Set(["ENDED", "REMOVED", "SUSPENDED"]);

/** De accountstructuur van de live route (getAccountStructure) uit de opgeslagen tabellen; zie de kop voor de verschillen. */
export function accountStructuurUitDb(rijen: Pick<GoogleDbRijen, "campagneMeta" | "campagneDagen30" | "campagneMaanden" | "advertentiegroepen" | "assetgroepen" | "producten">) {
  // De status per campagne: die van de nieuwste maandrij. Live: alleen ENABLED-campagnes met verkeer in 30 dagen.
  const status = new Map<string, { maand: string; status: string }>();
  for (const c of rijen.campagneMaanden) {
    const s = status.get(c.campaign_id);
    if (!s || String(c.month) > s.maand) status.set(c.campaign_id, { maand: String(c.month), status: c.campaign_status ?? "" });
  }
  const dertig = new Map<string, { naam: string; type: string; cost: number; conversions: number; impressions: number; value: number }>();
  for (const d of rijen.campagneDagen30) {
    const t = dertig.get(d.campaign_id) ?? { naam: d.campaign_name ?? "", type: d.campaign_type ?? "", cost: 0, conversions: 0, impressions: 0, value: 0 };
    t.cost += getal(d.cost); t.conversions += getal(d.conversions); t.impressions += getal(d.impressions); t.value += getal(d.conversions_value);
    dertig.set(d.campaign_id, t);
  }
  const meta = new Map(rijen.campagneMeta.map((m) => [m.campaign_id, m]));
  const laatsteMaand = (rows: readonly { month: string }[]) => rows.reduce((m, r) => (String(r.month) > m ? String(r.month) : m), "");
  const agMaand = laatsteMaand(rijen.advertentiegroepen);
  const asMaand = laatsteMaand(rijen.assetgroepen);
  const prMaand = laatsteMaand(rijen.producten);
  const tel = <T>(rows: readonly T[], sleutel: (r: T) => string | null, eenheid: (r: T) => string) => {
    const m = new Map<string, Set<string>>();
    for (const r of rows) {
      const k = sleutel(r);
      if (!k) continue;
      if (!m.has(k)) m.set(k, new Set());
      m.get(k)!.add(eenheid(r));
    }
    return m;
  };
  const adGroups = tel(rijen.advertentiegroepen.filter((r) => String(r.month) === agMaand), (r) => r.campaign_name, (r) => r.ad_group_id);
  const assetGroups = tel(rijen.assetgroepen.filter((r) => String(r.month) === asMaand && (r.asset_group_status ?? "ENABLED") === "ENABLED"), (r) => r.campaign_id, (r) => r.asset_group_id);
  const producten = tel(rijen.producten.filter((r) => String(r.month) === prMaand && r.product_id), (r) => r.campaign_name, (r) => String(r.product_id));

  const campaigns: CampaignStructure[] = [...dertig.entries()]
    .filter(([id]) => (status.get(id)?.status ?? "ENABLED") === "ENABLED" && !BEEINDIGD.has(String(meta.get(id)?.serving_status ?? "")))
    .sort((a, b) => b[1].cost - a[1].cost)
    .map(([id, t]) => {
      const m = meta.get(id);
      const name = m?.campaign_name || t.naam;
      const type = m?.campaign_type || t.type || "UNKNOWN";
      const productGroupCount = producten.get(name)?.size ?? 0;
      return {
        id, name, type,
        biddingStrategy: m?.bidding_strategy || "UNKNOWN",
        purpose: detectPurposeFromApi(name, type),
        bucketLabel: detectBucketLabel(name),
        adGroupCount: adGroups.get(name)?.size ?? 0,
        assetGroupCount: assetGroups.get(id)?.size ?? 0,
        hasFeed: type === "PERFORMANCE_MAX" && productGroupCount > 0,
        productGroupCount,
        cost30d: t.cost,
        conversions30d: t.conversions,
        impressions30d: t.impressions,
        value30d: t.value,
      };
    });
  return { campaigns, detectedStrategy: detectAccountStrategy(campaigns) };
}

/** Verspilde zoektermen (kosten, 0 conversies) over de maanden van de laatste 30 dagen, opgeteld per term;
 *  de 500 duurste, zoals live (LIMIT 500). */
export function verspildeTermenUitDb(rows: readonly DbVerspildeTermRij[]) {
  const perTerm = new Map<string, { searchTerm: string; campaignName: string; adGroupName: string; impressions: number; clicks: number; cost: number; conversions: number; status: string }>();
  for (const r of rows) {
    const k = `${r.search_term}|${r.campaign_name ?? ""}|${r.ad_group_name ?? ""}`;
    const t = perTerm.get(k) ?? { searchTerm: r.search_term, campaignName: r.campaign_name ?? "", adGroupName: r.ad_group_name ?? "", impressions: 0, clicks: 0, cost: 0, conversions: 0, status: r.term_status ?? "" };
    t.impressions += getal(r.impressions); t.clicks += getal(r.clicks); t.cost += getal(r.cost);
    perTerm.set(k, t);
  }
  return [...perTerm.values()].filter((t) => t.cost > 0).sort((a, b) => b.cost - a.cost).slice(0, 500);
}

/** Advertentiegroepen over de maanden van de laatste 30 dagen, opgeteld; bleeders zoals de live route. */
export function advertentiegroepenUitDb(rows: readonly DbAdvertentiegroepRij[]) {
  const perGroep = new Map<string, { campaignName: string; adGroupName: string; adGroupId: string; impressions: number; clicks: number; cost: number; conversions: number; conversionsValue: number; cpa: number; roas: number }>();
  for (const r of rows) {
    const t = perGroep.get(r.ad_group_id) ?? { campaignName: r.campaign_name, adGroupName: r.ad_group_name, adGroupId: String(r.ad_group_id), impressions: 0, clicks: 0, cost: 0, conversions: 0, conversionsValue: 0, cpa: 0, roas: 0 };
    t.impressions += getal(r.impressions); t.clicks += getal(r.clicks); t.cost += getal(r.cost);
    t.conversions += getal(r.conversions); t.conversionsValue += getal(r.conversions_value);
    perGroep.set(r.ad_group_id, t);
  }
  const groepen = [...perGroep.values()]
    .filter((g) => g.cost > 0)
    .map((g) => ({ ...g, cpa: g.conversions > 0 ? g.cost / g.conversions : g.cost, roas: g.cost > 0 ? g.conversionsValue / g.cost : 0 }))
    .sort((a, b) => b.cost - a.cost)
    .slice(0, 200);
  return {
    adGroupBleeders: groepen.filter((ag) => ag.conversions === 0 && ag.cost > 10),
    adGroupPerformance: groepen.slice(0, 50),
  };
}

/** Producten (Shopping en PMax) over de gegeven maanden, opgeteld per campagne en product, duurste eerst. */
export function productLijstUitDb(rows: readonly DbProductRij[]) {
  const perProduct = new Map<string, { campaignName: string; productTitle: string; productId: string; impressions: number; clicks: number; cost: number; conversions: number; conversionsValue: number }>();
  for (const r of rows) {
    const k = `${r.campaign_name}|${r.product_id ?? ""}|${r.product_title ?? ""}`;
    const t = perProduct.get(k) ?? { campaignName: r.campaign_name, productTitle: r.product_title || "(onbekend)", productId: r.product_id ?? "", impressions: 0, clicks: 0, cost: 0, conversions: 0, conversionsValue: 0 };
    t.impressions += getal(r.impressions); t.clicks += getal(r.clicks); t.cost += getal(r.cost);
    t.conversions += getal(r.conversions); t.conversionsValue += getal(r.conversions_value);
    perProduct.set(k, t);
  }
  return [...perProduct.values()].filter((p) => p.cost > 0).sort((a, b) => b.cost - a.cost);
}

/** Producten (Shopping en PMax) over de maanden van de laatste 30 dagen; bleeders zoals de live route. */
export function productenUitDb(rows: readonly DbProductRij[]) {
  const lijst = productLijstUitDb(rows);
  return {
    productBleeders: lijst.filter((p) => p.cost > 10 && (p.conversions === 0 || p.conversionsValue < p.cost)),
    productPerformance: lijst.slice(0, 50),
  };
}

/** De wijzigingen van de laatste 14 dagen (nieuwste eerst, hoogstens 200), in de vorm van de live getter. */
export function wijzigingenUitDb(rows: readonly DbWijzigingRij[]): ChangeEvent[] {
  return [...rows]
    .sort((a, b) => String(b.change_datetime).localeCompare(String(a.change_datetime)))
    .slice(0, 200)
    .map((r) => ({
      changeDateTime: r.change_datetime,
      resourceType: r.resource_type ?? "",
      changeResourceName: r.change_resource_name ?? "",
      campaignName: r.campaign_name ?? "",
      changeType: r.change_type ?? "",
      oldValue: r.old_value ?? "",
      newValue: r.new_value ?? "",
      userEmail: r.user_email ?? "",
      changedFields: r.changed_fields ?? null,
      clientType: r.client_type ?? null,
    }));
}

// ── Lezen ───────────────────────────────────────────────────────────────────

/** Een tabel die bij een klant (nog) niet bestaat of niet leesbaar is, mag de hoofdreeks niet breken: de
 *  hoofdreeksen (maanden, weken, campagnes) gooien bij een fout (eis), de aanvullingen worden leeg met een logregel. */
async function aanvulling<T>(p: PromiseLike<{ rijen: T[] }>, naam: string, fouten: string[]): Promise<T[]> {
  try {
    return (await p).rijen;
  } catch (e) {
    fouten.push(`${naam}: ${e instanceof Error ? e.message : String(e)}`);
    return [];
  }
}

/**
 * Alle rijen voor één klant uit de database. Gepagineerd waar een klant meer dan 1.000 rijen kan hebben
 * (PostgREST geeft er anders stil 1.000). Gooit alleen als een HOOFDreeks faalt; de fouten van de
 * aanvullingen staan in `fouten` (voor de log, niet voor de gebruiker).
 */
export async function leesGoogleDbRijen(sb: SupabaseClient, clientId: string, vandaag: string = today()): Promise<{ rijen: GoogleDbRijen; fouten: string[] }> {
  const fouten: string[] = [];
  const dertig = dertigDagenMaanden(vandaag);
  // Gepagineerd op een UNIEKE volgorde (review 444566d, punt 2): alleen op `month` of `week_start` kan PostgREST bij
  // gelijke waarden tussen twee pagina's rijen dubbel geven of overslaan. Daarom altijd een tiebreaker (`id`, of bij
  // ads_campaign_daily, dat geen id heeft, de unieke sleutel date + campaign_id). Afgekapt op `max`: in de log.
  const alle = async <T>(tabel: string, select: string, bouw: (q: unknown) => unknown, volgorde: readonly string[]) => {
    type Q = { order: (k: string) => Q; range: (a: number, b: number) => PromiseLike<{ data: T[] | null; error: { message: string } | null }> };
    const uit = await alleRijen<T>((van, tot) => {
      let q = bouw(sb.from(tabel).select(select).eq("client_id", clientId)) as Q;
      for (const k of volgorde) q = q.order(k);
      return q.range(van, tot);
    }, tabel, { max: MAX_RIJEN });
    if (uit.afgekapt) {
      fouten.push(`${tabel}: afgekapt op ${MAX_RIJEN} rijen`);
      logger.warn(`[google-db] ${tabel} (${clientId}) afgekapt op ${MAX_RIJEN} rijen; de som is niet compleet`);
    }
    return uit;
  };
  const zelf = (q: unknown) => q;

  const [maanden, weken, campagneMaanden, sync] = await Promise.all([
    alle<DbMaandRij>("ads_account_monthly", "month, impressions, clicks, cost, conversions, conversions_value, ctr, avg_cpc, cost_per_conversion, conversion_rate", zelf, ["month", "id"]),
    alle<DbWeekRij>("ads_account_weekly", "week_start, impressions, clicks, cost, conversions, conversions_value, ctr, avg_cpc, cost_per_conversion, conversion_rate", zelf, ["week_start", "id"]),
    alle<DbCampagneMaandRij>("ads_campaign_monthly", "campaign_id, campaign_name, campaign_status, campaign_type, month, impressions, clicks, cost, conversions, conversions_value, ctr, avg_cpc, cost_per_conversion, conversion_rate", zelf, ["month", "id"]),
    sb.from("client_sync_status").select("last_successful_sync_at").eq("client_id", clientId).limit(1),
  ]);
  const syncRows = eis(sync, "client_sync_status") as { last_successful_sync_at?: unknown }[];

  const gte = (kolom: string, waarde: string) => (q: unknown) => (q as { gte: (k: string, v: string) => unknown }).gte(kolom, waarde);
  const [vertoningsaandeel, conversieacties, campagneMeta, campagneDagen30, advertentiegroepen, assetgroepen, producten, verspildeTermen, wijzigingen] = await Promise.all([
    aanvulling(alle<DbVertoningsaandeelRij>("ads_campaign_impression_share", "campaign_id, campaign_name, campaign_type, month, impressions, cost, conversions, search_impression_share, search_budget_lost_is, search_rank_lost_is, daily_budget, budget_utilization", gte("month", `${addDays(vandaag, -92).slice(0, 7)}-01`), ["month", "id"]), "ads_campaign_impression_share", fouten),
    aanvulling(alle<DbConversieactieRij>("ads_conversion_actions", "conversion_action_id, name, category, status, type, primary_for_goal", zelf, ["conversion_action_id"]), "ads_conversion_actions", fouten),
    aanvulling(alle<DbCampagneMetaRij>("ads_campaign_metadata", "campaign_id, campaign_name, campaign_type, bidding_strategy, serving_status", zelf, ["campaign_id", "id"]), "ads_campaign_metadata", fouten),
    aanvulling(alle<DbCampagneDagRij>("ads_campaign_daily", "campaign_id, campaign_name, campaign_type, date, impressions, cost, conversions, conversions_value", gte("date", addDays(vandaag, -30)), ["date", "campaign_id"]), "ads_campaign_daily", fouten),
    aanvulling(alle<DbAdvertentiegroepRij>("ads_adgroup_monthly", "campaign_name, ad_group_id, ad_group_name, month, impressions, clicks, cost, conversions, conversions_value", gte("month", dertig), ["month", "id"]), "ads_adgroup_monthly", fouten),
    aanvulling(alle<DbAssetgroepRij>("ads_asset_group_performance_monthly", "campaign_id, asset_group_id, month, asset_group_status", gte("month", dertig), ["month", "id"]), "ads_asset_group_performance_monthly", fouten),
    aanvulling(alle<DbProductRij>("ads_product_performance_monthly", "campaign_name, campaign_type, product_title, product_id, month, impressions, clicks, cost, conversions, conversions_value", gte("month", dertig), ["month", "id"]), "ads_product_performance_monthly", fouten),
    aanvulling(alle<DbVerspildeTermRij>("ads_search_terms_wasteful", "search_term, campaign_name, ad_group_name, week_start, impressions, clicks, cost, term_status", gte("week_start", dertig), ["week_start", "id"]), "ads_search_terms_wasteful", fouten),
    aanvulling(alle<DbWijzigingRij>("ads_change_history", "change_datetime, resource_type, change_resource_name, campaign_name, change_type, old_value, new_value, user_email, changed_fields, client_type", gte("change_datetime", `${addDays(vandaag, -14)}T00:00:00Z`), ["change_datetime", "id"]), "ads_change_history", fouten),
  ]);

  // Zonder ads_campaign_daily (nog niet bij elke klant) de kosten van 30 dagen uit de maandrijen van dezelfde maanden.
  const dagen = campagneDagen30.length > 0 ? campagneDagen30 : campagneMaanden.rijen
    .filter((c) => String(c.month) >= dertig)
    .map((c) => ({ campaign_id: c.campaign_id, campaign_name: c.campaign_name, campaign_type: c.campaign_type ?? null, date: c.month, impressions: c.impressions, cost: c.cost, conversions: c.conversions, conversions_value: c.conversions_value }));

  return {
    rijen: {
      maanden: maanden.rijen,
      weken: weken.rijen,
      campagneMaanden: campagneMaanden.rijen,
      vertoningsaandeel, conversieacties, campagneMeta,
      campagneDagen30: dagen,
      advertentiegroepen, assetgroepen, producten, verspildeTermen, wijzigingen,
      laatsteSync: syncRows[0]?.last_successful_sync_at ? String(syncRows[0].last_successful_sync_at) : null,
    },
    fouten,
  };
}
