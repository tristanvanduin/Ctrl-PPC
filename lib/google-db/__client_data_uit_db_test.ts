// Test: de database-lezing van /api/google-ads/client-data en /api/google-ads/overview geeft DEZELFDE cijfers als de
// live lezing op dezelfde maanden. Draaien: tsx lib/google-db/__client_data_uit_db_test.ts
//
// Waarom. Sinds 10 december 2026 lezen beide routes uit de tabellen van de nachtsync in plaats van live bij Google
// (het dagquotum ging op aan paginaweergaven). Dat mag geen enkel cijfer verschuiven waar de database dezelfde
// gegevens heeft. Deze test voedt BEIDE vormen met dezelfde nep-data: de live vorm (wat de getters geven) gaat door
// de rekening van de oude route (hieronder letterlijk nagebouwd, uit de versie van vóór 10 december), de database-vorm
// (wat de orchestrator daarvan schrijft, zelfde kolommen) door de nieuwe bouwer. Dan moet alles gelijk zijn:
// jaren, maanden, weken (ook de week over de jaarwisseling), campagnes, de stand en het geschatte jaardoel.
//
// Tegenvoorbeelden: een database die pas in oktober vorig jaar begint (de historie nog niet ingehaald) geeft GEEN
// geschat jaardoel (regel A: vorig jaar alle twaalf maanden kosten), met de reden; en een week of maand die in de
// database ontbreekt, laat het totaal echt verschillen (de vergelijking is dus niet blind).

import type { GoogleAdsMetrics, GoogleAdsCampaignMetrics } from "@/lib/api/google-ads";
import { googleAdsMonthlyToApiData, googleAdsWeeklyByYear, googleDataUitAntwoord, type YearDataInput } from "@/lib/api/adapter";
import { googleLaadgrens } from "@/lib/use-channel-period-data";
import { googleWeekVensters } from "@/lib/api/google-weekvensters";
import { liveDataStand, gerealiseerdTotMaand } from "@/lib/api/client-data-stand";
import { schattingUitJaren } from "@/lib/analysis/standaard-jaardoel";
import { googleMaandReeks, jaarOpJaar } from "@/lib/api/google-vergelijking";
import { addDays } from "@/lib/reporting-date";
import { bouwGoogleClientData, verspildeTermenUitDb, advertentiegroepenUitDb, productenUitDb, vertoningsaandeelUitDb, conversieactiesUitDb, accountStructuurUitDb, wijzigingenUitDb, dertigDagenMaanden, type GoogleDbRijen, type DbMaandRij } from "./client-data-uit-db";
import { overzichtAccountUitDb } from "./overview-uit-db";

let passed = 0, failed = 0;
function check(label: string, cond: boolean, detail = ""): void {
  if (cond) passed += 1;
  else { failed += 1; console.error(`  FAIL  ${label}  ${detail}`); }
}
const gelijk = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

const VANDAAG = "2026-12-10";
const HUIDIG = 2026;

// ── Nep-data in de LIVE vorm ──────────────────────────────────────────────────────────────────
function metrics(date: string, i: number): GoogleAdsMetrics {
  const cost = 1000 + ((i * 137.37) % 900);
  const clicks = 300 + (i * 13) % 200;
  const impressions = clicks * 20;
  const conversions = 20 + ((i * 7.3) % 15);
  return { date, impressions, clicks, cost, conversions, conversionsValue: conversions * 61.7, ctr: clicks / impressions, avgCpc: cost / clicks, costPerConversion: cost / conversions, conversionRate: conversions / clicks };
}
const maanden: string[] = [];
for (let j = 2024; j <= 2026; j++) for (let m = 1; m <= 12; m++) {
  const d = `${j}-${String(m).padStart(2, "0")}-01`;
  if (d >= "2024-12-01" && d <= "2026-12-01") maanden.push(d);
}
const liveMaanden = maanden.map((d, i) => metrics(d, i));
const maandagen: string[] = [];
for (let d = "2024-12-02"; d <= "2026-12-07"; d = addDays(d, 7)) maandagen.push(d);
const liveWeken = maandagen.map((d, i) => metrics(d, i + 3));
const CAMPAGNES = ["Search | Brand", "Search | Generic", "PMax | Shop"];
const liveCampagnes: GoogleAdsCampaignMetrics[] = maanden.flatMap((d, i) => CAMPAGNES.map((naam, k) => ({
  ...metrics(d, i * 3 + k), campaignId: String(100 + k), campaignName: naam, campaignStatus: k === 2 && d < "2025-06-01" ? "PAUSED" : "ENABLED",
  campaignType: k === 2 ? "PERFORMANCE_MAX" : "SEARCH",
} as GoogleAdsCampaignMetrics)));

// ── De rekening van de OUDE live route (app/api/google-ads/client-data/route.ts vóór 10 december 2026) ────────
function oudeRoute(vensterJaren: number) {
  const currentYear = HUIDIG;
  const firstHistoricalYear = currentYear - vensterJaren;
  const weekVensters = googleWeekVensters(currentYear, firstHistoricalYear);
  const tussen = (van: string, tot: string) => (r: { date: string }) => r.date >= van && r.date <= tot;
  const allHistoricalMonthlyRaw = liveMaanden.filter(tussen(`${firstHistoricalYear}-01-01`, `${currentYear - 1}-12-31`));
  const allHistoricalWeeklyRaw = liveWeken.filter(tussen(weekVensters.historie.van, weekVensters.historie.tot));
  const currentYearMonthlyRaw = liveMaanden.filter(tussen(`${currentYear}-01-01`, `${currentYear}-12-31`));
  const currentYearWeeklyRaw = liveWeken.filter(tussen(weekVensters.lopend.van, weekVensters.lopend.tot));
  const campaignsPrevYearRaw = liveCampagnes.filter(tussen(`${currentYear - 1}-01-01`, `${currentYear - 1}-12-31`));
  const campaignsCurrentYearRaw = liveCampagnes.filter(tussen(`${currentYear}-01-01`, `${currentYear}-12-31`));

  const allHistoricalMonthly = googleAdsMonthlyToApiData(allHistoricalMonthlyRaw);
  const monthlyByYear = new Map<number, typeof allHistoricalMonthly>();
  for (let i = 0; i < allHistoricalMonthlyRaw.length; i++) {
    const year = parseInt(allHistoricalMonthlyRaw[i].date.split("-")[0], 10);
    if (!monthlyByYear.has(year)) monthlyByYear.set(year, []);
    monthlyByYear.get(year)!.push(allHistoricalMonthly[i]);
  }
  const weeklyByYear = googleAdsWeeklyByYear(allHistoricalWeeklyRaw);
  const historicalYearsData: YearDataInput[] = [];
  for (let y = firstHistoricalYear; y < currentYear; y++) {
    const monthly = monthlyByYear.get(y) ?? [];
    const weekly = weeklyByYear.get(y) ?? [];
    if (monthly.some((m) => m.conversions > 0 || m.adSpend > 0)) historicalYearsData.push({ year: y, monthly, weekly });
  }
  const currentYearMonthly = googleAdsMonthlyToApiData(currentYearMonthlyRaw);
  const currentYearWeekly = googleAdsWeeklyByYear(currentYearWeeklyRaw).get(currentYear) ?? [];
  const dataStand = liveDataStand(VANDAAG);
  const realizedThroughMonth = gerealiseerdTotMaand(dataStand, currentYear, currentYearMonthly.map((m) => m.month));
  const { targetCurrentYear, doelHerkomst } = schattingUitJaren(historicalYearsData, currentYear, currentYearMonthly, realizedThroughMonth);
  const mapCampaign = (c: GoogleAdsCampaignMetrics) => ({
    campaignId: c.campaignId, campaignName: c.campaignName, campaignStatus: c.campaignStatus, month: c.date,
    conversions: Math.round(c.conversions), revenue: Math.round(c.conversionsValue), adSpend: Math.round(c.cost),
    impressions: c.impressions, clicks: c.clicks, ctr: c.ctr, avgCpc: c.avgCpc, conversionRate: c.conversionRate,
  });
  return {
    currentYear, realizedThroughMonth, dataStand, targetCurrentYear, doelHerkomst, historicalYears: historicalYearsData,
    currentYearMonthly, currentYearWeekly,
    campaigns: campaignsCurrentYearRaw.map(mapCampaign), campaignsHistorical: campaignsPrevYearRaw.map(mapCampaign),
  };
}

// ── Dezelfde data in de DATABASE-vorm: zoals de orchestrator hem schrijft ────────────────────────────
const naarRij = (m: GoogleAdsMetrics) => ({ impressions: m.impressions, clicks: m.clicks, cost: m.cost, conversions: m.conversions, conversions_value: m.conversionsValue, ctr: m.ctr, avg_cpc: m.avgCpc, cost_per_conversion: m.costPerConversion, conversion_rate: m.conversionRate });
// Supabase geeft numeric als tekst terug: de bouwer moet dat aankunnen.
const alsTekst = <T extends Record<string, unknown>>(r: T) => Object.fromEntries(Object.entries(r).map(([k, v]) => [k, typeof v === "number" ? String(v) : v])) as T;
function dbRijen(over: Partial<GoogleDbRijen> = {}, vanaf = "0000"): GoogleDbRijen {
  return {
    maanden: liveMaanden.filter((m) => m.date >= vanaf).map((m) => alsTekst({ month: m.date, ...naarRij(m) }) as DbMaandRij),
    weken: liveWeken.filter((m) => m.date >= vanaf).map((m) => alsTekst({ week_start: m.date, ...naarRij(m) })) as GoogleDbRijen["weken"],
    campagneMaanden: liveCampagnes.filter((m) => m.date >= vanaf).map((c) => ({ campaign_id: c.campaignId, campaign_name: c.campaignName, campaign_status: c.campaignStatus, campaign_type: c.campaignType, month: c.date, ...naarRij(c) })),
    vertoningsaandeel: [], conversieacties: [], campagneMeta: [], campagneDagen30: [], advertentiegroepen: [], assetgroepen: [], producten: [], verspildeTermen: [], wijzigingen: [],
    laatsteSync: `${VANDAAG}T08:21:00Z`,
    ...over,
  };
}

function som(rijen: readonly { conversions: number; adSpend: number; revenue: number }[]) {
  return rijen.reduce((s, m) => ({ conversions: s.conversions + m.conversions, adSpend: s.adSpend + m.adSpend, revenue: s.revenue + m.revenue }), { conversions: 0, adSpend: 0, revenue: 0 });
}

console.log("1. client-data: database = live op dezelfde maanden");
{
  const live = oudeRoute(5);
  const db = bouwGoogleClientData("123", dbRijen(), VANDAAG);
  check("dezelfde historische jaren", gelijk(live.historicalYears.map((j) => j.year), db.historicalYears.map((j) => j.year)), `${live.historicalYears.map((j) => j.year)} / ${db.historicalYears.map((j) => j.year)}`);
  check("dezelfde maanden per historisch jaar", gelijk(live.historicalYears.map((j) => j.monthly), db.historicalYears.map((j) => j.monthly)));
  check("dezelfde weken per historisch jaar (ook de week over de jaarwisseling)", gelijk(live.historicalYears.map((j) => j.weekly), db.historicalYears.map((j) => j.weekly)));
  check("dezelfde maanden van dit jaar", gelijk(live.currentYearMonthly, db.currentYearMonthly));
  check("dezelfde weken van dit jaar", gelijk(live.currentYearWeekly, db.currentYearWeekly), `${live.currentYearWeekly.length} / ${db.currentYearWeekly.length}`);
  check("dezelfde campagnes dit jaar", gelijk(live.campaigns, db.campaigns));
  check("dezelfde campagnes vorig jaar", gelijk(live.campaignsHistorical, db.campaignsHistorical));
  check("dezelfde gerealiseerde maand", live.realizedThroughMonth === db.realizedThroughMonth, `${live.realizedThroughMonth} / ${db.realizedThroughMonth}`);
  check("dezelfde laatste volle maand", live.dataStand.laatsteVolleMaand === db.dataStand.laatsteVolleMaand);
  check("hetzelfde geschatte jaardoel", gelijk(live.targetCurrentYear, db.targetCurrentYear) && gelijk(live.doelHerkomst, db.doelHerkomst), JSON.stringify(db.doelHerkomst));
  check("het jaardoel is er (regel A: vorig jaar compleet in 24 maanden)", db.doelHerkomst.conversions.soort !== "geen", JSON.stringify(db.doelHerkomst.conversions));
  const totLive = som([...live.historicalYears.flatMap((j) => j.monthly), ...live.currentYearMonthly]);
  const totDb = som([...db.historicalYears.flatMap((j) => j.monthly), ...db.currentYearMonthly]);
  check("dezelfde totalen over alle maanden", gelijk(totLive, totDb), `${JSON.stringify(totLive)} / ${JSON.stringify(totDb)}`);
  check("de laadgrens is de eerste maand in de database", db.laadgrens === "2024-12", String(db.laadgrens));
  const metGrens = googleDataUitAntwoord("gads-123", db as unknown as Record<string, unknown>);
  check("de band ziet die grens (googleLaadgrens), niet vijf jaar terug", googleLaadgrens(metGrens) === "2024-12", String(googleLaadgrens(metGrens)));
  const zonderGrens = googleDataUitAntwoord("gads-123", { ...db, laadgrens: undefined } as unknown as Record<string, unknown>);
  check("tegenvoorbeeld: een antwoord zonder grens houdt de oude (HISTORIE_JAREN terug)", googleLaadgrens(zonderGrens) === "2021-01", String(googleLaadgrens(zonderGrens)));
}

console.log("2. Tegenvoorbeelden: wat ontbreekt, verschilt echt");
{
  const live = oudeRoute(5);
  const minder = bouwGoogleClientData("123", dbRijen({}, "2025-10-01"), VANDAAG);
  check("database vanaf oktober 2025: vorig jaar is drie maanden", minder.historicalYears.length === 1 && minder.historicalYears[0].monthly.length === 3);
  check("en dan GEEN geschat jaardoel, met de reden (regel A)", minder.doelHerkomst.conversions.soort === "geen", JSON.stringify(minder.doelHerkomst.conversions));
  check("en de totalen verschillen van live (de vergelijking is niet blind)", !gelijk(som(live.historicalYears.flatMap((j) => j.monthly)), som(minder.historicalYears.flatMap((j) => j.monthly))));
  const zonderWeek = dbRijen();
  zonderWeek.weken = zonderWeek.weken.filter((w) => w.week_start !== "2026-03-09");
  const db2 = bouwGoogleClientData("123", zonderWeek, VANDAAG);
  check("een ontbrekende week laat de weken van dit jaar verschillen", !gelijk(live.currentYearWeekly, db2.currentYearWeekly));
  const leeg = bouwGoogleClientData("123", dbRijen({ maanden: [], weken: [], campagneMaanden: [], laatsteSync: null }), VANDAAG);
  check("geen gesynchroniseerde data: lege reeksen en laadgrens null, geen fout", leeg.laadgrens === null && leeg.historicalYears.length === 0 && leeg.currentYearMonthly.length === 0 && leeg.campaigns.length === 0);
}

console.log("3. De stand: tot de laatste sync, niet tot gisteren");
{
  const rijen = dbRijen({ laatsteSync: "2026-11-15T08:20:00Z" });
  rijen.maanden = rijen.maanden.filter((m) => m.month <= "2026-11-01");
  const oud = bouwGoogleClientData("123", rijen, VANDAAG);
  check("laatste sync half november: november telt niet als gerealiseerd", oud.realizedThroughMonth === 10, String(oud.realizedThroughMonth));
  // Een account dat na augustus stilviel (geen rijen meer), met een verse sync: september t/m november zijn echte
  // nullen, net als live (gisteren). Met de grens van de demo (de nieuwste rij) was dat augustus en een prognose
  // over maanden die al voorbij waren.
  const stil = dbRijen();
  stil.maanden = stil.maanden.filter((m) => m.month <= "2026-08-01");
  const s = bouwGoogleClientData("123", stil, VANDAAG);
  check("gepauzeerd sinds augustus, verse sync: gerealiseerd t/m november, zoals live", s.realizedThroughMonth === 11 && s.dataStand.laatsteVolleMaand === "2026-11", `${s.realizedThroughMonth} ${s.dataStand.laatsteVolleMaand}`);
  const zonderSync = bouwGoogleClientData("123", { ...stil, laatsteSync: null }, VANDAAG);
  check("tegenvoorbeeld: zonder geslaagde sync de nieuwste rij (augustus)", zonderSync.realizedThroughMonth === 8, String(zonderSync.realizedThroughMonth));
}

console.log("4. overview: database = live (zelfde periode, zelfde paarregel)");
{
  const periode = { start: "2026-01", end: "2026-11", cmpStart: "2025-01", cmpEnd: "2025-11" } as const;
  // De oude route: twee live aanroepen, de periode en de historie (5 jaar terug t/m de vergelijking).
  const binnen = (van: string, tot: string) => (r: GoogleAdsMetrics) => r.date.slice(0, 7) >= van && r.date.slice(0, 7) <= tot;
  const monthlyRaw = liveMaanden.filter(binnen(periode.start, periode.end));
  const historieRaw = liveMaanden.filter(binnen("2021-01", periode.cmpEnd));
  const monthly = googleAdsMonthlyToApiData(monthlyRaw);
  const yoyLive = jaarOpJaar(googleMaandReeks("google", [...historieRaw.filter((r) => !binnen(periode.start, periode.end)(r)), ...monthlyRaw]),
    { start: periode.start, end: periode.end }, { start: periode.cmpStart, end: periode.cmpEnd });
  const db = overzichtAccountUitDb("123", dbRijen().maanden, periode);
  check("dezelfde conversies, omzet en kosten", db.ytd.conversions === som(monthly).conversions && db.ytd.adSpend === som(monthly).adSpend && db.ytd.revenue === som(monthly).revenue, JSON.stringify(db.ytd));
  check("hetzelfde jaar-op-jaar", gelijk(db.yoy, yoyLive), `${JSON.stringify(db.yoy)} / ${JSON.stringify(yoyLive)}`);
  check("dezelfde maandreeks", gelijk(db.monthlyConversions, monthly.map((m) => m.conversions)));
  const leeg = overzichtAccountUitDb("123", [], periode);
  check("een account zonder rijen: nullen, geen fout", leeg.ytd.adSpend === 0 && leeg.lastMonth === null && leeg.yoy.convChange === null);
  // Tegenvoorbeeld: zonder de vergelijkingsmaanden geen percentage (de paarregel), niet "oneindig".
  const zonderVorig = overzichtAccountUitDb("123", dbRijen({}, "2026-01-01").maanden, periode);
  check("zonder vorig jaar: geen jaar-op-jaar", zonderVorig.yoy.convChange === null, JSON.stringify(zonderVorig.yoy));
  // Tegenvoorbeeld (review 444566d, punt 1): de database begint in 2025-10. De paarregel zag dat als de start van het
  // account en gaf okt-nov 2026 tegen okt-nov 2025 als jaar-op-jaar over 2026. Nu: niet gemeten.
  const vanafOktober = overzichtAccountUitDb("123", dbRijen({}, "2025-10-01").maanden, periode);
  const paarOktNov = jaarOpJaar(googleMaandReeks("google", liveMaanden.filter(binnen("2025-10", "2026-11"))),
    { start: periode.start, end: periode.end }, { start: periode.cmpStart, end: periode.cmpEnd });
  check("tegenvoorbeeld: zonder grens gaf de paarregel een getal", paarOktNov.convChange !== null, JSON.stringify(paarOktNov));
  check("database vanaf 2025-10: jaar-op-jaar over 2026 niet gemeten (null)", vanafOktober.yoy.convChange === null && vanafOktober.yoy.spendChange === null && vanafOktober.yoy.revChange === null, JSON.stringify(vanafOktober.yoy));
  check("database vanaf 2025-10: de periode zelf ongewijzigd", vanafOktober.ytd.adSpend === db.ytd.adSpend, `${vanafOktober.ytd.adSpend} / ${db.ytd.adSpend}`);
  const okNov = overzichtAccountUitDb("123", dbRijen({}, "2025-10-01").maanden, { start: "2026-10", end: "2026-11", cmpStart: "2025-10", cmpEnd: "2025-11" });
  check("database vanaf 2025-10: okt-nov tegen okt-nov wel gemeten", okNov.yoy.convChange !== null, JSON.stringify(okNov.yoy));
}

console.log("5. De aanvullingen in de vorm van de live route");
{
  check("dertig dagen in maanden: 10 december -> vanaf 1 november", dertigDagenMaanden("2026-12-10") === "2026-11-01");
  check("dertig dagen in maanden: 31 december -> vanaf 1 december", dertigDagenMaanden("2026-12-31") === "2026-12-01");
  const termen = verspildeTermenUitDb([
    { search_term: "gratis bank", campaign_name: "A", ad_group_name: "x", week_start: "2026-11-01", impressions: "100", clicks: "10", cost: "40.5", term_status: "NONE" },
    { search_term: "gratis bank", campaign_name: "A", ad_group_name: "x", week_start: "2026-12-01", impressions: 50, clicks: 5, cost: 20, term_status: "NONE" },
    { search_term: "bank diy", campaign_name: "A", ad_group_name: "x", week_start: "2026-12-01", impressions: 50, clicks: 5, cost: 90, term_status: "NONE" },
  ]);
  check("verspilde termen: per term opgeteld, duurste eerst", termen.length === 2 && termen[0].searchTerm === "bank diy" && Math.abs(termen[1].cost - 60.5) < 1e-9 && termen[1].clicks === 15, JSON.stringify(termen));
  const ag = advertentiegroepenUitDb([
    { campaign_name: "A", ad_group_id: "1", ad_group_name: "g1", month: "2026-11-01", impressions: 10, clicks: 5, cost: 30, conversions: 0, conversions_value: 0 },
    { campaign_name: "A", ad_group_id: "2", ad_group_name: "g2", month: "2026-11-01", impressions: 10, clicks: 5, cost: 50, conversions: 2, conversions_value: 200 },
  ]);
  check("advertentiegroepen: bleeder alleen zonder conversies en > 10 kosten", ag.adGroupBleeders.length === 1 && ag.adGroupBleeders[0].adGroupId === "1" && ag.adGroupPerformance[0].adGroupId === "2");
  const pr = productenUitDb([{ campaign_name: "S", product_title: "Bank", product_id: "p1", month: "2026-12-01", impressions: 1, clicks: 1, cost: 20, conversions: 1, conversions_value: 10 }]);
  check("producten: waarde onder de kosten is een bleeder", pr.productBleeders.length === 1 && pr.productPerformance[0].productId === "p1");
  const is = vertoningsaandeelUitDb([
    { campaign_id: "1", campaign_name: "A", campaign_type: "SEARCH", month: "2026-11-01", impressions: 100, cost: 10, conversions: 1, search_impression_share: 0.5, search_budget_lost_is: 0.2, search_rank_lost_is: 0.3, daily_budget: null, budget_utilization: null },
    { campaign_id: "1", campaign_name: "A", campaign_type: "SEARCH", month: "2026-12-01", impressions: 0, cost: 0, conversions: 0, search_impression_share: 0, search_budget_lost_is: 0, search_rank_lost_is: 0, daily_budget: 50, budget_utilization: 0.1 },
  ]);
  check("vertoningsaandeel: de laatste maand MET vertoningen", is.length === 1 && is[0].searchImpressionShare === 0.5, JSON.stringify(is));
  const ca = conversieactiesUitDb([
    { conversion_action_id: "9", name: "Aankoop", category: "PURCHASE", status: "ENABLED", type: "WEBPAGE", primary_for_goal: true },
    { conversion_action_id: "8", name: "Oud", category: "LEAD", status: "REMOVED", type: "WEBPAGE", primary_for_goal: false },
  ]);
  check("conversieacties: verwijderde niet, zoals live", ca.length === 1 && ca[0].id === "9" && ca[0].primaryForGoal === true);
  const st = accountStructuurUitDb({
    campagneMeta: [{ campaign_id: "1", campaign_name: "Brand NL", campaign_type: "SEARCH", bidding_strategy: "TARGET_CPA", serving_status: "SERVING" }, { campaign_id: "2", campaign_name: "Oud", campaign_type: "SEARCH", bidding_strategy: "MANUAL_CPC", serving_status: "ENDED" }],
    campagneDagen30: [
      { campaign_id: "1", campaign_name: "Brand NL", campaign_type: "SEARCH", date: "2026-12-01", impressions: 100, cost: 10, conversions: 1 },
      { campaign_id: "1", campaign_name: "Brand NL", campaign_type: "SEARCH", date: "2026-12-02", impressions: 100, cost: 15, conversions: 2 },
      { campaign_id: "2", campaign_name: "Oud", campaign_type: "SEARCH", date: "2026-12-02", impressions: 10, cost: 1, conversions: 0 },
    ],
    campagneMaanden: [{ campaign_id: "1", campaign_name: "Brand NL", campaign_status: "ENABLED", month: "2026-12-01", impressions: 0, clicks: 0, cost: 0, conversions: 0, conversions_value: 0 }],
    advertentiegroepen: [{ campaign_name: "Brand NL", ad_group_id: "a", ad_group_name: "a", month: "2026-12-01", impressions: 1, clicks: 1, cost: 1, conversions: 0, conversions_value: 0 }],
    assetgroepen: [], producten: [],
  });
  check("structuur: 30 dagen opgeteld, beeindigde campagne niet, doel uit de naam", st.campaigns.length === 1 && st.campaigns[0].cost30d === 25 && st.campaigns[0].purpose === "brand" && st.campaigns[0].adGroupCount === 1 && st.detectedStrategy.includes("Brand campagne actief"), JSON.stringify(st));
  const w = wijzigingenUitDb([{ change_datetime: "2026-12-01T10:00:00Z", resource_type: "CAMPAIGN", change_resource_name: "r", campaign_name: "A", change_type: "UPDATE", old_value: null, new_value: null, user_email: "x" }, { change_datetime: "2026-12-05T10:00:00Z", resource_type: "AD", change_resource_name: "r2", campaign_name: "A", change_type: "CREATE", old_value: null, new_value: null, user_email: "y" }]);
  check("wijzigingen: nieuwste eerst", w[0].resourceType === "AD" && w.length === 2);
}

console.log(`\n${passed} geslaagd, ${failed} mislukt`);
if (failed > 0) process.exit(1);
