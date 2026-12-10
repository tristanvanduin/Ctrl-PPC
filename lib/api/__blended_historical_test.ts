// Regressietest: de blended historie (/api/blended/client-data -> Jaaroverzicht, Prognose-tabel en
// Pacing op "Alle kanalen"). Draaien: tsx lib/api/__blended_historical_test.ts
//
// Wat er misging (stap 0, items F en E):
// - Meta en LinkedIn kwamen uit fact_core-maand, waar de SQL-projectie de STANDAARDselectie inbakt.
//   Een klant die in Instellingen "alleen leads" koos, zag in de KPI-band andere conversies dan in
//   het Jaaroverzicht. Er telden ook maandrollups mee zonder dagrijen eronder (de demo-februari:
//   114 Meta-conversies die nergens anders bestonden), en Microsoft telde nooit mee.
// - realizedThroughMonth was "de hoogste maand met een rij vóór de lopende UTC-maand". Een sync die
//   op 26 augustus stopte maakte augustus gerealiseerd.
//
// De rijen hieronder gaan door de echte functie, op een in-memory nep-Supabase.

import type { SupabaseClient } from "@supabase/supabase-js";
import { fetchBlendedHistoricalData, recenteDagenVanaf, type BlendedKanaalReeks } from "./blended-historical";
import { FakeSupabase } from "../decision/__fake_supabase";
import { resolveChannelConversionConfig, sumSelectedConversions } from "../analysis/channel-conversion-config";
import { DataLaagFout } from "../analysis/db-veilig";
import { forecastRijenUitDagen, kanaalEmmersUitRijen } from "../analysis/channel-forecast-data";
import { kanaalStandUitDagen, kanaalStandUitMaanden, type MaandTotaal } from "../period/kanaal-maanden";
import { addDays } from "../reporting-date";
import { uitgeslotenMetDag, type DataStandSamen } from "../sync/datastand";
import { uitgeslotenZin } from "../../components/dashboard/period-summary";

let passed = 0, failed = 0;
function check(label: string, cond: boolean, detail = ""): void {
  if (cond) passed += 1;
  else { failed += 1; console.error(`  FAIL  ${label}  ${detail}`); }
}

type Rij = Record<string, unknown>;
type Uitkomst = Awaited<ReturnType<typeof fetchBlendedHistoricalData>>;
// Losjes getypeerd: dezelfde test moet op de oude code draaien (en daar falen), waar de functie
// geen derde parameter, geen dataStand en geen perKanaal kent.
const haal = (sb: unknown, klant: string, nu: string): Promise<Uitkomst> =>
  (fetchBlendedHistoricalData as (...a: unknown[]) => Promise<Uitkomst>)(sb as SupabaseClient, klant, nu);

const NU = "2026-11-01";
const maand = (u: Uitkomst, m: number) => u?.currentYearMonthly.find((x) => x.month === m);
const kanaal = (u: Uitkomst, k: string) => (u as { perKanaal?: { kanaal: string; maanden: { month: string; conversions: number; adSpend: number; revenue: number }[] }[] } | null)?.perKanaal?.find((x) => x.kanaal === k);

/** Een rij per dag van `van` t/m `tot`, met `maak` voor de velden. */
function dagen(van: string, tot: string, maak: (d: string) => Rij): Rij[] {
  const uit: Rij[] = [];
  for (let d = van; d <= tot; d = addDays(d, 1)) uit.push(maak(d));
  return uit;
}

// ── 1. De conversieselectie van de klant, Microsoft, en geen wees-rollups ────────────────────
//
// Klant die op Meta alleen leads telt en op LinkedIn alleen lead-formulieren. fact_core draagt de
// maandrijen zoals refresh_fact_from_legacy ze schrijft (Meta = conversions + leads, LinkedIn =
// ocl + ewc), plus een Meta-februari zonder dagrijen eronder.

function klantF(config: unknown): FakeSupabase {
  const sb = new FakeSupabase();
  sb.seed("accounts", [{ id: "acc-f", client_id: "klant-f", name: "F", source: "google_ads", external_id: "1", agency_id: "a" }]);
  sb.seed("client_settings", [{ client_id: "klant-f", channel_conversion_config: config }]);
  const fc = (channel: string, m: string, cost: number, conversions: number, conv_value: number) =>
    ({ account_id: "acc-f", channel, level: "account", grain: "month", period_start: `2026-${m}-01`, impressions: 0, clicks: 0, cost, conversions, conv_value });
  sb.seed("fact_core", [
    fc("google", "01", 1000, 10, 900),
    fc("google", "02", 500, 5, 400),
    fc("meta", "01", 200, 17, 120),
    fc("linkedin", "01", 200, 10, 0),
    fc("meta", "02", 2850, 114, 0), // de wees-rollup
  ]);
  // Google: maandbron, gesynct op 2 maart -> februari is vol.
  sb.seed("ads_account_monthly", [{ client_id: "klant-f", month: "2026-01-01" }, { client_id: "klant-f", month: "2026-02-01" }]);
  sb.seed("client_sync_status", [{ client_id: "klant-f", last_successful_sync_at: "2026-03-02T05:00:00Z" }]);
  // Elk dagkanaal heeft een (lege) rij op 28 februari: de data loopt t/m het eind van februari.
  sb.seed("meta_account_daily", [
    { client_id: "klant-f", date: "2026-01-05", entity_id: "m1", impressions: 100, link_clicks: 10, spend: 100, conversions: 7, leads: 3, conversion_value: 70 },
    { client_id: "klant-f", date: "2026-01-20", entity_id: "m1", impressions: 100, link_clicks: 10, spend: 100, conversions: 5, leads: 2, conversion_value: 50 },
    { client_id: "klant-f", date: "2026-02-28", entity_id: "m1", impressions: 0, link_clicks: 0, spend: 0, conversions: 0, leads: 0, conversion_value: 0 },
  ]);
  sb.seed("linkedin_account_daily", [
    { client_id: "klant-f", date: "2026-01-10", entity_urn: "l1", impressions: 100, clicks: 5, spend: 200, one_click_leads: 4, external_website_conversions: 6, post_click_conversions: 1, conversion_value: 0 },
    { client_id: "klant-f", date: "2026-02-28", entity_urn: "l1", impressions: 0, clicks: 0, spend: 0, one_click_leads: 0, external_website_conversions: 0, post_click_conversions: 0, conversion_value: 0 },
  ]);
  sb.seed("microsoft_account_daily", [
    { client_id: "klant-f", date: "2026-01-12", entity_id: "ms1", impressions: 50, clicks: 4, spend: 40, conversions: 2, conversion_value: 20 },
    { client_id: "klant-f", date: "2026-02-28", entity_id: "ms1", impressions: 0, clicks: 0, spend: 0, conversions: 0, conversion_value: 0 },
  ]);
  // Een kanaal-gescoopt jaardoel (client_targets), zoals de Meta-tab het las.
  sb.seed("client_targets", [{ client_id: "klant-f", channel: "meta_ads", metric: "conversions", target_value: 1000, valid_from: "2026-01-01", valid_to: null }]);
  return sb;
}

/** De verrijkte velden van een kanaalreeks, losjes getypeerd: de test moet ook op de oude code draaien. */
const reeks = (u: Uitkomst, k: string) => (u as { perKanaal?: BlendedKanaalReeks[] } | null)?.perKanaal?.find((x) => x.kanaal === k);
const doelen = (u: Uitkomst) => (u as { clientTargets?: { channel: string; metric: string; target_value: number }[] } | null)?.clientTargets;
/** De maandreeks van de route in de vorm die kanaalStandUitMaanden verwacht. */
const alsMaandTotalen = (maanden: BlendedKanaalReeks["maanden"]): MaandTotaal[] =>
  maanden.map((m) => ({ year: Number(m.month.slice(0, 4)), month: Number(m.month.slice(5, 7)), conversions: m.conversions, revenue: m.revenue, adSpend: m.adSpend }));

async function main() {
  console.log("Conversieselectie: het Jaaroverzicht telt wat de KPI-band telt");
  {
    const opgeslagen = { meta_ads: ["leads"], linkedin_ads: ["one_click_leads"] };
    const sb = klantF(opgeslagen);
    const uit = await haal(sb, "klant-f", NU);
    const cfg = resolveChannelConversionConfig(opgeslagen);
    // Wat de KPI-band per kanaal optelt: sumSelectedConversions met de opgeslagen selectie.
    const som = (tabel: string, ch: "meta_ads" | "linkedin_ads" | "microsoft_ads", c = cfg) =>
      (sb.tables[tabel] ?? []).filter((r) => String(r.date).startsWith("2026-01")).reduce((s, r) => s + sumSelectedConversions(r, ch, c), 0);
    const verwacht = 10 + som("meta_account_daily", "meta_ads") + som("linkedin_account_daily", "linkedin_ads") + som("microsoft_account_daily", "microsoft_ads");
    check("januari: de opgeslagen selectie telt (10 + 5 leads + 4 lead-formulieren + 2 Microsoft = 21)",
      verwacht === 21 && maand(uit, 1)?.conversions === 21, `kreeg ${maand(uit, 1)?.conversions}, verwacht ${verwacht}`);
    check("januari: kosten = Google + de dagkosten per kanaal, Microsoft inbegrepen (1.440)",
      maand(uit, 1)?.adSpend === 1000 + 200 + 200 + 40, `kreeg ${maand(uit, 1)?.adSpend}`);
    check("februari: de Meta-rollup zonder dagrijen telt niet mee (alleen Google: 5 / 500)",
      maand(uit, 2)?.conversions === 5 && maand(uit, 2)?.adSpend === 500, JSON.stringify(maand(uit, 2)));
    check("Microsoft staat erin, als eigen kanaal", kanaal(uit, "microsoft")?.maanden.find((m) => m.month === "2026-01")?.conversions === 2,
      JSON.stringify(kanaal(uit, "microsoft")));
    const meta = kanaal(uit, "meta");
    check("perKanaal Meta: januari 5 (alleen leads), 200 kosten, 120 waarde; februari 0",
      meta?.maanden.find((m) => m.month === "2026-01")?.conversions === 5
        && meta?.maanden.find((m) => m.month === "2026-01")?.adSpend === 200
        && meta?.maanden.find((m) => m.month === "2026-01")?.revenue === 120
        && meta?.maanden.find((m) => m.month === "2026-02")?.conversions === 0,
      JSON.stringify(meta));
    check("perKanaal Google uit fact_core: januari 10, februari 5",
      JSON.stringify(kanaal(uit, "google")?.maanden.map((m) => [m.month, m.conversions])) === JSON.stringify([["2026-01", 10], ["2026-02", 5]]),
      JSON.stringify(kanaal(uit, "google")));

    // ── Stap 3 (fase 1): het verrijkte antwoord, additief ──
    //
    // De tellers per kanaal-maand (de tab en de kanaaltabel tonen ze; de route gooide ze weg).
    const metaJan = meta?.maanden.find((m) => m.month === "2026-01") as { impressions?: number; clicks?: number } | undefined;
    check("perKanaal Meta januari draagt ook impressions 200 en clicks 20", metaJan?.impressions === 200 && metaJan?.clicks === 20, JSON.stringify(metaJan));
    const msJan = kanaal(uit, "microsoft")?.maanden.find((m) => m.month === "2026-01") as { impressions?: number; clicks?: number } | undefined;
    check("perKanaal Microsoft januari: impressions 50, clicks 4", msJan?.impressions === 50 && msJan?.clicks === 4, JSON.stringify(msJan));
    const googleJan = kanaal(uit, "google")?.maanden.find((m) => m.month === "2026-01") as { impressions?: number; clicks?: number } | undefined;
    check("perKanaal Google draagt de tellers uit fact_core (hier 0)", googleJan?.impressions === 0 && googleJan?.clicks === 0, JSON.stringify(googleJan));

    // De emmers per dagkanaal: precies wat de tab uit de dagrijen haalde, met de selectie van de
    // klant -- en ze overleven Response.json (geen Map).
    for (const [k, tabel, ch] of [["meta", "meta_account_daily", "meta_ads"], ["linkedin", "linkedin_account_daily", "linkedin_ads"], ["microsoft", "microsoft_account_daily", "microsoft_ads"]] as const) {
      const verwacht = kanaalEmmersUitRijen(forecastRijenUitDagen(sb.tables[tabel] ?? [], ch, cfg));
      const gekregen = JSON.parse(JSON.stringify(reeks(uit, k)?.emmers ?? null));
      check(`emmers ${k} == kanaalEmmersUitRijen(forecastRijenUitDagen(dagrijen, selectie)), ook na JSON`,
        JSON.stringify(gekregen) === JSON.stringify(verwacht), JSON.stringify([gekregen, verwacht]));
    }
    check("emmers Meta tellen de selectie (januari 5 leads), niet de standaard (17)",
      reeks(uit, "meta")?.emmers?.jaren.find((j) => j.jaar === 2026)?.monthly.find((m) => m.month === 1)?.conversions === 5,
      JSON.stringify(reeks(uit, "meta")?.emmers));
    check("emmers Meta: laatsteDag 28 februari, eersteDag 5 januari", reeks(uit, "meta")?.emmers?.laatsteDag === "2026-02-28" && reeks(uit, "meta")?.emmers?.eersteDag === "2026-01-05",
      JSON.stringify(reeks(uit, "meta")?.emmers));
    check("Google heeft geen emmers en geen recente dagen (maandbron)", reeks(uit, "google")?.emmers === undefined && reeks(uit, "google")?.recenteDagen === undefined && reeks(uit, "google")?.laatsteDag === null,
      JSON.stringify(reeks(uit, "google")));
    check("perKanaal Meta: laatsteDag is de nieuwste rij, 28 februari", reeks(uit, "meta")?.laatsteDag === "2026-02-28", String(reeks(uit, "meta")?.laatsteDag));
    // Op 1 november begint het venster op 6 september (56 dagen terug, vroeger dan 1 oktober):
    // januari en februari zijn geen recente dagen.
    check("recenteDagen: op 1 november begint het venster op 6 september, dus hier leeg per dagkanaal",
      recenteDagenVanaf(NU) === "2026-09-06" && ["meta", "linkedin", "microsoft"].every((k) => Array.isArray(reeks(uit, k)?.recenteDagen) && reeks(uit, k)!.recenteDagen!.length === 0),
      JSON.stringify([recenteDagenVanaf(NU), ["meta", "linkedin", "microsoft"].map((k) => reeks(uit, k)?.recenteDagen?.length)]));
    // De doelen komen door, zoals de tab ze las.
    check("clientTargets komt door: de Meta-conversiedoelrij", doelen(uit)?.length === 1 && doelen(uit)?.[0].channel === "meta_ads" && doelen(uit)?.[0].metric === "conversions" && doelen(uit)?.[0].target_value === 1000,
      JSON.stringify(doelen(uit)));

    // De band uit de route == de band uit de dagrijen (kanaalStandUitMaanden is de wortel van
    // kanaalStandUitDagen; de route telt met dezelfde kanaalMaandenUitDagen en dezelfde selectie).
    for (const [k, tabel] of [["meta", "meta_account_daily"], ["linkedin", "linkedin_account_daily"], ["microsoft", "microsoft_account_daily"]] as const) {
      const r = reeks(uit, k)!;
      const uitRoute = kanaalStandUitMaanden("klant-f", alsMaandTotalen(r.maanden), r.laatsteDag ?? null, r.vanaf, 2026);
      const uitDagen = kanaalStandUitDagen("klant-f", sb.tables[tabel] ?? [], k, cfg, 2026);
      check(`band ${k} uit de route == band uit de dagrijen (data, laatsteDag, vanaf)`,
        JSON.stringify(uitRoute) === JSON.stringify(uitDagen), JSON.stringify([uitRoute, uitDagen]));
    }

    const std = resolveChannelConversionConfig(null);
    const zonder = await haal(klantF(null), "klant-f", NU);
    const verwachtStd = 10 + som("meta_account_daily", "meta_ads", std) + som("linkedin_account_daily", "linkedin_ads", std) + som("microsoft_account_daily", "microsoft_ads", std);
    check("zonder opgeslagen selectie: de standaard aan beide kanten (10 + 17 + 10 + 2 = 39)",
      verwachtStd === 39 && maand(zonder, 1)?.conversions === 39, `kreeg ${maand(zonder, 1)?.conversions}, verwacht ${verwachtStd}`);
  }

  console.log("Tot welke maand: data t/m 25/26 augustus, bekeken op 1 november");
  {
    const sb = new FakeSupabase();
    sb.seed("accounts", [{ id: "acc-1", client_id: "c1", name: "C1", source: "google_ads", external_id: null, agency_id: null }]);
    sb.seed("client_settings", [{ client_id: "c1", channel_conversion_config: null }]);
    sb.seed("fact_core", Array.from({ length: 8 }, (_, i) => ({
      account_id: "acc-1", channel: "google", level: "account", grain: "month",
      period_start: `2026-${String(i + 1).padStart(2, "0")}-01`, impressions: 0, clicks: 0, cost: 100, conversions: 10, conv_value: 0,
    })));
    sb.seed("ads_account_monthly", Array.from({ length: 8 }, (_, i) => ({ client_id: "c1", month: `2026-${String(i + 1).padStart(2, "0")}-01` })));
    sb.seed("client_sync_status", [{ client_id: "c1", last_successful_sync_at: "2026-08-26T06:44:34Z" }]);
    // Eén Meta-conversie per dag, 13 maart t/m 26 augustus: de vorm van de demo-Meta-reeks.
    sb.seed("meta_account_daily", dagen("2026-03-13", "2026-08-26", (d) => ({
      client_id: "c1", date: d, entity_id: "m1", impressions: 0, link_clicks: 0, spend: 10, conversions: 1, leads: 0, conversion_value: 0,
    })));
    sb.seed("meta_connections", [{ client_id: "c1", last_sync_at: "2026-08-26T06:44:34Z" }]);

    const uit = await haal(sb, "c1", NU);
    const stand = (uit as { dataStand?: { laatsteVolleMaand: string | null; partieel: { maand: string; tmDag: number } | null; dataTot: string | null; uitgesloten: string[] } | null } | null)?.dataStand;
    check("gerealiseerd t/m juli, niet augustus (realizedThroughMonth 7)", uit?.realizedThroughMonth === 7, String(uit?.realizedThroughMonth));
    check("dataStand: laatste volle maand juli, augustus partieel t/m 25 (Google: dag vóór de sync)",
      stand?.laatsteVolleMaand === "2026-07" && stand?.partieel?.maand === "2026-08" && stand?.partieel?.tmDag === 25 && stand?.dataTot === "2026-08-25",
      JSON.stringify(stand));
    check("augustus staat niet in currentYearMonthly, juli wel",
      maand(uit, 8) === undefined && maand(uit, 7)?.conversions === 10 + 31, JSON.stringify(uit?.currentYearMonthly.map((m) => [m.month, m.conversions])));
    const meta = kanaal(uit, "meta");
    check("perKanaal Meta: maart 19, april 30, ..., en de partiële augustus 26 (het venster is aan de lezer)",
      JSON.stringify(meta?.maanden.map((m) => m.conversions)) === JSON.stringify([19, 30, 31, 30, 31, 26]), JSON.stringify(meta?.maanden));
    check("perKanaal Google: acht maanden van 10", kanaal(uit, "google")?.maanden.length === 8
      && kanaal(uit, "google")!.maanden.every((m) => m.conversions === 10), JSON.stringify(kanaal(uit, "google")));
    // De eerste rij op 13 maart: maart is negen-tiende gemeten en paart niet tegen een volle maart
    // een jaar later (review [0], [35]). Google is een maandbron zonder dagen: geen vanaf.
    const vanaf = (k: string) => (kanaal(uit, k) as { vanaf?: string | null } | undefined)?.vanaf;
    check("perKanaal Meta: de eerste volle maand is april", vanaf("meta") === "2026-04", String(vanaf("meta")));
    check("perKanaal Google: geen vanaf (de eerste maand met data is de start)", vanaf("google") === null, String(vanaf("google")));
    // En de eerste dag zelf: het tempo zonder doel rekent dan over de dagen dat het kanaal liep, als
    // die partiële maand de laatste gerealiseerde is (forecastCoreMetric).
    const eersteDag = (k: string) => (kanaal(uit, k) as { eersteDag?: string | null } | undefined)?.eersteDag;
    check("perKanaal Meta: de eerste dag is 13 maart", eersteDag("meta") === "2026-03-13", String(eersteDag("meta")));
    check("perKanaal Google: geen eerste dag", eersteDag("google") === null, String(eersteDag("google")));
    check("het jaar komt uit `nu` (Amsterdam), niet uit de serverklok", uit?.currentYear === 2026, String(uit?.currentYear));
  }

  console.log("Terug na een pauze: de eerste dag van de huidige loop, en vanaf blijft de start");
  {
    // Meta januari-maart, april-juni stil, terug op 20 juli. De eerste dag ging naar het tempo zonder
    // doel (forecastCoreMetric): met 1 januari spreidde dat de 12 dagen juli over 31.
    const sb = new FakeSupabase();
    sb.seed("accounts", [{ id: "acc-1", client_id: "c1", name: "C1", source: "google_ads", external_id: null, agency_id: null }]);
    sb.seed("client_settings", [{ client_id: "c1", channel_conversion_config: null }]);
    sb.seed("fact_core", Array.from({ length: 8 }, (_, i) => ({
      account_id: "acc-1", channel: "google", level: "account", grain: "month",
      period_start: `2026-${String(i + 1).padStart(2, "0")}-01`, impressions: 0, clicks: 0, cost: 100, conversions: 10, conv_value: 0,
    })));
    sb.seed("ads_account_monthly", Array.from({ length: 8 }, (_, i) => ({ client_id: "c1", month: `2026-${String(i + 1).padStart(2, "0")}-01` })));
    sb.seed("client_sync_status", [{ client_id: "c1", last_successful_sync_at: "2026-08-26T06:44:34Z" }]);
    const metaDag = (d: string) => ({ client_id: "c1", date: d, entity_id: "m1", impressions: 0, link_clicks: 0, spend: 10, conversions: 1, leads: 0, conversion_value: 0 });
    sb.seed("meta_account_daily", [...dagen("2026-01-01", "2026-03-31", metaDag), ...dagen("2026-07-20", "2026-08-26", metaDag)]);
    sb.seed("meta_connections", [{ client_id: "c1", last_sync_at: "2026-08-26T06:44:34Z" }]);
    const uit = await haal(sb, "c1", NU);
    const meta = kanaal(uit, "meta") as { vanaf?: string | null; eersteDag?: string | null } | undefined;
    check("terug op 20 juli: de eerste dag is 20 juli", meta?.eersteDag === "2026-07-20", String(meta?.eersteDag));
    check("terug op 20 juli: vanaf blijft januari (de historie van vóór de pauze telt)", meta?.vanaf === "2026-01", String(meta?.vanaf));
  }

  console.log("Een gepauzeerd kanaal met een gezonde sync remt de rest niet af");
  {
    const sb = new FakeSupabase();
    sb.seed("accounts", [{ id: "acc-2", client_id: "c2", name: "C2", source: "google_ads", external_id: null, agency_id: null }]);
    sb.seed("client_settings", [{ client_id: "c2", channel_conversion_config: null }]);
    sb.seed("fact_core", Array.from({ length: 10 }, (_, i) => ({
      account_id: "acc-2", channel: "google", level: "account", grain: "month",
      period_start: `2026-${String(i + 1).padStart(2, "0")}-01`, impressions: 0, clicks: 0, cost: 100, conversions: 10, conv_value: 0,
    })));
    sb.seed("ads_account_monthly", Array.from({ length: 10 }, (_, i) => ({ client_id: "c2", month: `2026-${String(i + 1).padStart(2, "0")}-01` })));
    sb.seed("client_sync_status", [{ client_id: "c2", last_successful_sync_at: "2026-11-01T05:00:00Z" }]);
    // LinkedIn stopte eind maart; de sync draait wel (gisteren geslaagd, op de echte klok, want
    // dagstandVoorKlant beoordeelt de sync tegen vandaag).
    sb.seed("linkedin_account_daily", dagen("2026-03-01", "2026-03-31", (d) => ({
      client_id: "c2", date: d, entity_urn: "l1", impressions: 0, clicks: 0, spend: 5, one_click_leads: 1, external_website_conversions: 0, post_click_conversions: 0, conversion_value: 0,
    })));
    // Op de peildag van de route (NU), niet op de echte klok: de standlezers krijgen `nu` nu mee.
    sb.seed("linkedin_connections", [{ client_id: "c2", last_sync_at: "2026-10-31T05:00:00Z" }]);
    const uit = await haal(sb, "c2", NU);
    const stand = (uit as { dataStand?: { laatsteVolleMaand: string | null; uitgesloten: string[] } | null } | null)?.dataStand;
    check("de stand volgt Google (oktober), LinkedIn staat als uitgesloten genoemd",
      stand?.laatsteVolleMaand === "2026-10" && JSON.stringify(stand?.uitgesloten) === JSON.stringify(["linkedin"]), JSON.stringify(stand));
    check("realizedThroughMonth 10", uit?.realizedThroughMonth === 10, String(uit?.realizedThroughMonth));
  }

  // ── Een kanaal dat niet meer bijkomt, houdt de rest niet tegen (review [9], [36]) ───────────
  //
  // Google t/m oktober, sync vandaag. Daarnaast een LinkedIn die maar een tijdje liep. Onbegrensd
  // remde die het hele "Alle kanalen" op zijn laatste dag: het Jaaroverzicht projecteerde Google's
  // gemeten maanden erna als toekomst, en de band zei "Data t/m ..." zonder te zeggen door wie.
  const stand = (u: Uitkomst) => (u as { dataStand?: { laatsteVolleMaand: string | null; partieel: unknown; dataTot: string | null; uitgesloten: string[]; bronnen?: { bron: string; dataTot: string | null; syncDraait: boolean }[] } | null } | null)?.dataStand;
  const googleTotOktober = (id: string): FakeSupabase => {
    const sb = new FakeSupabase();
    sb.seed("accounts", [{ id: `acc-${id}`, client_id: id, name: id, source: "google_ads", external_id: null, agency_id: null }]);
    sb.seed("client_settings", [{ client_id: id, channel_conversion_config: null }]);
    const maanden = Array.from({ length: 10 }, (_, i) => `2026-${String(i + 1).padStart(2, "0")}`);
    sb.seed("fact_core", maanden.map((m) => ({ account_id: `acc-${id}`, channel: "google", level: "account", grain: "month", period_start: `${m}-01`, impressions: 0, clicks: 0, cost: 100, conversions: 10, conv_value: 0 })));
    sb.seed("ads_account_monthly", maanden.map((m) => ({ client_id: id, month: `${m}-01` })));
    sb.seed("client_sync_status", [{ client_id: id, last_successful_sync_at: "2026-11-01T05:00:00Z" }]);
    return sb;
  };
  const linkedinRij = (id: string) => (d: string) => ({ client_id: id, date: d, entity_urn: "l1", impressions: 0, clicks: 0, spend: 5, one_click_leads: 1, external_website_conversions: 0, post_click_conversions: 0, conversion_value: 0 });

  console.log("Een ontkoppeld of nooit gekoppeld kanaal remt niet");
  {
    const sb = googleTotOktober("los");
    sb.seed("linkedin_account_daily", dagen("2026-03-01", "2026-04-30", linkedinRij("los")));
    const uit = await haal(sb, "los", NU);
    check("geen koppelingsrij: oktober, LinkedIn uitgesloten",
      stand(uit)?.laatsteVolleMaand === "2026-10" && stand(uit)?.uitgesloten.join(",") === "linkedin", JSON.stringify(stand(uit)));
    check("geen koppelingsrij: realizedThroughMonth 10, mei t/m oktober gerealiseerd",
      uit?.realizedThroughMonth === 10 && uit?.currentYearMonthly.length === 10, `${uit?.realizedThroughMonth} ${uit?.currentYearMonthly.map((m) => m.month)}`);

    // Via Instellingen ontkoppeld op 16 mei: de rij blijft staan met status "disabled", en
    // kanaal-runs.ts slaat hem daarna altijd over. Ook dicht bij de rest: er komt niets meer bij.
    const sb2 = googleTotOktober("uit");
    sb2.seed("linkedin_account_daily", dagen("2026-01-01", "2026-09-20", linkedinRij("uit")));
    sb2.seed("linkedin_connections", [{ client_id: "uit", last_sync_at: "2026-09-21T05:00:00Z", status: "disabled" }]);
    const uit2 = await haal(sb2, "uit", NU);
    check("status disabled (een maand achter): remt niet, LinkedIn uitgesloten",
      stand(uit2)?.laatsteVolleMaand === "2026-10" && stand(uit2)?.uitgesloten.join(",") === "linkedin", JSON.stringify(stand(uit2)));

    // Ontkoppeld (of de sync dood) direct na de sync van 15 mei 05:00, die een rij voor 15 mei
    // schreef. De route zet LinkedIn t/m 14 mei (de rij van de syncdag is een deel van die dag), en
    // de zin over het uitgesloten kanaal zei "geen data na 14 mei", terwijl de rij van 15 mei in
    // het meitotaal staat en de laatste data is die er komt. De zin noemt de rij; het venster niet.
    for (const status of ["disabled", "active"]) {
      const id = `syncdag-${status}`;
      const sb3 = googleTotOktober(id);
      sb3.seed("linkedin_account_daily", dagen("2026-01-01", "2026-05-15", linkedinRij(id)));
      sb3.seed("linkedin_connections", [{ client_id: id, last_sync_at: "2026-05-15T05:00:12Z", status }]);
      const u = await haal(sb3, id, NU);
      const s = stand(u) as (DataStandSamen | null | undefined);
      check(`laatste rij op de syncdag (${status}): het venster blijft oktober en LinkedIn t/m 14 mei`,
        s?.laatsteVolleMaand === "2026-10" && s?.bronnen?.find((b) => b.bron === "linkedin")?.dataTot === "2026-05-14", JSON.stringify(s));
      const zin = uitgeslotenZin(uitgeslotenMetDag(s));
      check(`laatste rij op de syncdag (${status}): de zin noemt 15 mei`, zin !== null && zin.includes("geen data na 15 mei 2026"), String(zin));
    }
  }

  console.log("Een gekoppeld kanaal waarvan de sync al lang faalt, remt hooguit tot de grens");
  {
    // Token verlopen: de rij staat nog op actief, maar de laatste geslaagde sync is van april 2025.
    const sb = googleTotOktober("dood");
    sb.seed("linkedin_account_daily", dagen("2025-02-01", "2025-03-20", linkedinRij("dood")));
    sb.seed("linkedin_connections", [{ client_id: "dood", last_sync_at: "2025-04-02T05:00:00Z", status: "active" }]);
    const uit = await haal(sb, "dood", NU);
    check("anderhalf jaar achter: oktober, realizedThroughMonth 10, LinkedIn uitgesloten",
      stand(uit)?.laatsteVolleMaand === "2026-10" && uit?.realizedThroughMonth === 10 && stand(uit)?.uitgesloten.join(",") === "linkedin", JSON.stringify(stand(uit)));

    // Eén maand achter met een falende sync: dat is de storing die de rest hoort tegen te houden.
    const sb2 = googleTotOktober("hapert");
    sb2.seed("linkedin_account_daily", dagen("2026-01-01", "2026-09-20", linkedinRij("hapert")));
    sb2.seed("linkedin_connections", [{ client_id: "hapert", last_sync_at: "2026-09-21T05:00:00Z", status: "active" }]);
    const uit2 = await haal(sb2, "hapert", NU);
    check("een maand achter en gekoppeld: remt (augustus vol, september t/m de 20e)",
      stand(uit2)?.laatsteVolleMaand === "2026-08" && stand(uit2)?.dataTot === "2026-09-20" && stand(uit2)?.uitgesloten.length === 0, JSON.stringify(stand(uit2)));
  }

  console.log("Een gezonde sync na de laatste rij: de dag ervoor is gemeten (review [10])");
  {
    // Microsoft levert alleen op werkdagen; 31 oktober 2026 is een zaterdag. Sync vannacht.
    const sb = googleTotOktober("wk");
    const werkdag = (d: string) => { const w = new Date(`${d}T12:00:00Z`).getUTCDay(); return w !== 0 && w !== 6; };
    sb.seed("microsoft_account_daily", dagen("2026-01-01", "2026-10-31", (d) => ({ client_id: "wk", date: d, entity_id: "ms1", impressions: 10, clicks: 1, spend: 5, conversions: 1, conversion_value: 0 })).filter((r) => werkdag(String(r.date))));
    sb.seed("microsoft_connections", [{ client_id: "wk", last_sync_at: "2026-11-01T05:10:00Z", status: "active" }]);
    const uit = await haal(sb, "wk", NU);
    check("laatste rij vrijdag 30 okt, sync 1 nov: oktober is vol, realizedThroughMonth 10",
      stand(uit)?.laatsteVolleMaand === "2026-10" && stand(uit)?.partieel === null && stand(uit)?.dataTot === "2026-10-31" && uit?.realizedThroughMonth === 10, JSON.stringify(stand(uit)));
    // De invoer per bron gaat mee: de KPI-band leest Google live en kan <kanaal>_connections niet
    // lezen, en hoort dezelfde regel over zijn eigen bronnen te draaien (review [3], [12]).
    const ms = stand(uit)?.bronnen?.find((b) => b.bron === "microsoft");
    check("dataStand.bronnen draagt de dataTot per kanaal, met de sync erin verwerkt",
      ms?.dataTot === "2026-10-31" && ms?.syncDraait === false && stand(uit)?.bronnen?.find((b) => b.bron === "google")?.dataTot === "2026-10-31",
      JSON.stringify(stand(uit)?.bronnen));
  }

  console.log("De rij van de syncdag is een deel van die dag");
  {
    // De dagsync (hier 05:00 UTC, sinds 8 december 2026 08:15) haalt dagrijen t/m vandaag op. Meta slaagde voor het laatst op
    // 31 oktober; de rij van die dag is zo'n zes uur. De dag van de sync zelf telde hier als
    // gemeten, en dan was oktober "vol" op Alle kanalen, in het Jaaroverzicht en de Pacing.
    const sb = googleTotOktober("syncdag");
    sb.seed("meta_account_daily", dagen("2026-09-01", "2026-10-31", (d) => ({ client_id: "syncdag", date: d, entity_id: "m1", impressions: 0, link_clicks: 0, spend: 10, conversions: 1, leads: 0, conversion_value: 0 })));
    sb.seed("meta_connections", [{ client_id: "syncdag", last_sync_at: "2026-10-31T05:00:00Z", status: "active" }]);
    const uit = await haal(sb, "syncdag", NU);
    const meta = stand(uit)?.bronnen?.find((b) => b.bron === "meta");
    check("Meta: dataTot 30 oktober, de dag vóór de sync", meta?.dataTot === "2026-10-30", JSON.stringify(stand(uit)?.bronnen));
    check("samen: september vol, oktober partieel, realizedThroughMonth 9",
      stand(uit)?.laatsteVolleMaand === "2026-09" && stand(uit)?.dataTot === "2026-10-30" && uit?.realizedThroughMonth === 9, JSON.stringify(stand(uit)));
  }

  console.log("Alles gepauzeerd met gezonde syncs: de laatste dag telt (review [11])");
  {
    // Google gestopt eind april, Meta liep door tot 15 september; beide syncs slagen vandaag.
    const sb = new FakeSupabase();
    const id = "stil";
    sb.seed("accounts", [{ id: `acc-${id}`, client_id: id, name: id, source: "google_ads", external_id: null, agency_id: null }]);
    sb.seed("client_settings", [{ client_id: id, channel_conversion_config: null }]);
    const maanden = ["2026-01", "2026-02", "2026-03", "2026-04"];
    sb.seed("fact_core", maanden.map((m) => ({ account_id: `acc-${id}`, channel: "google", level: "account", grain: "month", period_start: `${m}-01`, impressions: 0, clicks: 0, cost: 100, conversions: 10, conv_value: 0 })));
    sb.seed("ads_account_monthly", maanden.map((m) => ({ client_id: id, month: `${m}-01` })));
    sb.seed("client_sync_status", [{ client_id: id, last_successful_sync_at: "2026-11-01T05:00:00Z" }]);
    sb.seed("meta_account_daily", dagen("2026-01-01", "2026-09-15", (d) => ({ client_id: id, date: d, entity_id: "m1", impressions: 0, link_clicks: 0, spend: 10, conversions: 1, leads: 0, conversion_value: 0 })));
    sb.seed("meta_connections", [{ client_id: id, last_sync_at: "2026-11-01T05:00:00Z", status: "active" }]);
    const uit = await haal(sb, id, NU);
    check("Meta's gemeten mei t/m september blijven gerealiseerd (eerst: t/m april)",
      (uit?.realizedThroughMonth ?? 0) >= 9 && maand(uit, 6)?.conversions === 30 && maand(uit, 9)?.conversions === 15,
      `${uit?.realizedThroughMonth} ${JSON.stringify(uit?.currentYearMonthly.map((m) => [m.month, m.conversions]))}`);
    check("Google, dat eerder ophoudt, wordt genoemd", stand(uit)?.uitgesloten.includes("google") === true, JSON.stringify(stand(uit)));
  }

  console.log("Recente dagen: vanaf de 1e van de vorige maand of 56 dagen terug, wat het vroegst is");
  {
    check("recenteDagenVanaf op 1 november: 6 september (56 dagen terug ligt vóór 1 oktober)", recenteDagenVanaf("2026-11-01") === "2026-09-06", recenteDagenVanaf("2026-11-01"));
    check("recenteDagenVanaf op 20 oktober: 25 augustus (56 dagen terug ligt vóór 1 september)", recenteDagenVanaf("2026-10-20") === "2026-08-25", recenteDagenVanaf("2026-10-20"));
    check("recenteDagenVanaf op 3 maart: 6 januari (56 dagen terug ligt vóór 1 februari)", recenteDagenVanaf("2026-03-03") === "2026-01-06", recenteDagenVanaf("2026-03-03"));
    check("recenteDagenVanaf op 28 februari: 1 januari (de 1e van de vorige maand ligt vóór 3 januari)", recenteDagenVanaf("2026-02-28") === "2026-01-01", recenteDagenVanaf("2026-02-28"));
    const sb = new FakeSupabase();
    sb.seed("accounts", [{ id: "acc-r", client_id: "recent", name: "R", source: "google_ads", external_id: null, agency_id: null }]);
    sb.seed("client_settings", [{ client_id: "recent", channel_conversion_config: null }]);
    // Meta 1 juli t/m 31 oktober; bekeken op 1 november: alles vanaf 6 september hoort erbij, niets ervoor.
    sb.seed("meta_account_daily", dagen("2026-07-01", "2026-10-31", (d) => ({ client_id: "recent", date: d, entity_id: "m1", impressions: 1, link_clicks: 1, spend: 10, conversions: 1, leads: 0, conversion_value: 0 })));
    sb.seed("meta_connections", [{ client_id: "recent", last_sync_at: "2026-11-01T05:00:00Z" }]);
    const uit = await haal(sb, "recent", "2026-11-01");
    const recent = reeks(uit, "meta")?.recenteDagen ?? [];
    const dagenErin = recent.map((r) => String(r.date)).sort();
    check("recenteDagen: alleen de rijen vanaf de grens (6 september t/m 31 oktober = 56 rijen)",
      dagenErin.length === 56 && dagenErin[0] === "2026-09-06" && dagenErin[dagenErin.length - 1] === "2026-10-31", `${dagenErin.length} ${dagenErin[0]} ${dagenErin.at(-1)}`);
    check("recenteDagen dragen de dagkolommen zoals gelezen (date, spend, de conversievelden)",
      recent.every((r) => "date" in r && "spend" in r && "conversions" in r && "leads" in r), JSON.stringify(recent[0]));
    // De emmers zijn de hele historie, niet alleen de recente dagen.
    check("emmers dekken de hele reeks (juli t/m oktober, vier maanden)",
      reeks(uit, "meta")?.emmers?.jaren.find((j) => j.jaar === 2026)?.monthly.map((m) => m.month).join(",") === "7,8,9,10", JSON.stringify(reeks(uit, "meta")?.emmers?.jaren));
    check("zonder client_targets-rijen: een lege lijst, geen fout", Array.isArray(doelen(uit)) && doelen(uit)!.length === 0, JSON.stringify(doelen(uit)));
  }

  console.log("Pagineren langs de 1000-rijengrens van PostgREST");
  {
    const sb = new FakeSupabase();
    sb.seed("accounts", [{ id: "acc-3", client_id: "c3", name: "C3", source: "google_ads", external_id: null, agency_id: null }]);
    sb.seed("client_settings", [{ client_id: "c3", channel_conversion_config: null }]);
    // Twee Meta-accounts, 600 dagen: 1.200 dagrijen.
    const rijen = ["m1", "m2"].flatMap((e) => dagen("2025-03-01", addDays("2025-03-01", 599), (d) => ({
      client_id: "c3", date: d, entity_id: e, impressions: 0, link_clicks: 0, spend: 1, conversions: 1, leads: 0, conversion_value: 0,
    })));
    sb.seed("meta_account_daily", rijen);
    sb.seed("meta_connections", [{ client_id: "c3", last_sync_at: "2026-10-23T05:00:00Z" }]);
    const uit = await haal(metPlafond(sb), "c3", NU);
    const totaal = (kanaal(uit, "meta")?.maanden ?? []).reduce((s, m) => s + m.conversions, 0);
    check("alle 1.200 dagrijen tellen mee, niet de eerste 1.000", totaal === 1200, String(totaal));
  }

  console.log("Een kapotte query is een fout, geen 'geen data'");
  {
    const sb = klantF(null);
    sb.faalOp("client_settings", "column channel_conversion_config does not exist");
    let fout: unknown = null;
    try { await haal(sb, "klant-f", NU); } catch (e) { fout = e; }
    check("client_settings faalt -> DataLaagFout, niet stil de standaardselectie", fout instanceof DataLaagFout, String(fout));

    const sb2 = klantF(null);
    sb2.faalOp("microsoft_account_daily");
    let fout2: unknown = null;
    try { await haal(sb2, "klant-f", NU); } catch (e) { fout2 = e; }
    check("een dagtabel faalt -> DataLaagFout met de tabelnaam", fout2 instanceof DataLaagFout && String((fout2 as DataLaagFout).context).includes("microsoft_account_daily"), String(fout2));

    const sbT = klantF(null);
    sbT.faalOp("client_targets", "permission denied");
    let foutT: unknown = null;
    try { await haal(sbT, "klant-f", NU); } catch (e) { foutT = e; }
    check("client_targets faalt -> DataLaagFout, niet stil zonder doelen", foutT instanceof DataLaagFout && String((foutT as DataLaagFout).context).includes("client_targets"), String(foutT));

    // De standlezer van een kanaal faalt: het kanaal valt terug op zijn eigen nieuwste dag in
    // plaats van uit de rem te verdwijnen.
    const sb3 = klantF(null);
    sb3.faalOp("meta_connections");
    const uit3 = await haal(sb3, "klant-f", NU);
    const stand3 = (uit3 as { dataStand?: { dataTot: string | null } | null } | null)?.dataStand;
    check("standlezer faalt -> terugval op de eigen rijen, de stand blijft februari", stand3?.dataTot === "2026-02-28" && uit3?.realizedThroughMonth === 2, JSON.stringify(stand3));
  }

  // ── Ongelijke diepte per kanaal: Google 24 maanden, Meta 13 (review historie, punt 2) ─────────
  //
  // Sinds de Google-sync 24 maanden bewaart (lib/sync/wekelijkse-laag.ts, planHistorie) en Meta 13, had de SOM van
  // de kanalen elke maand van 2025 kosten (regel A geslaagd), terwijl januari tot oktober alleen Google was. Het doel
  // werd dan "Google alleen plus drie maanden alle kanalen, keer 1,10". Een kanaal dat midden in vorig jaar begint,
  // maakt vorig jaar onvolledig (metKanaalregel).
  console.log("Google 24 maanden naast Meta 13: geen geschat jaardoel");
  {
    const maak = (metMeta: boolean, metaVan = "2025-11-01"): FakeSupabase => {
      const sb = new FakeSupabase();
      sb.seed("accounts", [{ id: "acc-h", client_id: "klant-h", name: "H", source: "google_ads", external_id: "1", agency_id: "a" }]);
      sb.seed("client_settings", [{ client_id: "klant-h", channel_conversion_config: null }]);
      const maanden: string[] = [];
      for (let d = new Date(Date.UTC(2024, 11, 1)); d < new Date(Date.UTC(2026, 11, 1)); d.setUTCMonth(d.getUTCMonth() + 1)) maanden.push(d.toISOString().slice(0, 10));
      sb.seed("fact_core", maanden.map((m) => ({ account_id: "acc-h", channel: "google", level: "account", grain: "month", period_start: m, impressions: 0, clicks: 0, cost: 1000, conversions: 10, conv_value: 3000 })));
      sb.seed("ads_account_monthly", maanden.map((m) => ({ client_id: "klant-h", month: m })));
      sb.seed("client_sync_status", [{ client_id: "klant-h", last_successful_sync_at: "2026-12-10T08:20:00Z" }]);
      if (metMeta) sb.seed("meta_account_daily", dagen(metaVan, "2026-12-09", (d) => ({ client_id: "klant-h", date: d, entity_id: "m1", impressions: 10, link_clicks: 1, spend: 50, conversions: 1, leads: 0, conversion_value: 100 })));
      return sb;
    };
    const herkomst = (u: Uitkomst) => (u as { doelHerkomst?: Record<string, { soort: string; reden?: { soort: string; kanaal?: string; vanaf?: string | null } }> } | null)?.doelHerkomst;
    const metMeta = await haal(maak(true), "klant-h", "2026-12-10");
    const h = herkomst(metMeta);
    check("Google 24 + Meta vanaf november 2025: geen geschat jaardoel, met Meta als reden",
      ["conversions", "revenue", "adSpend"].every((k) => h?.[k]?.soort === "geen" && h?.[k]?.reden?.soort === "vorig-jaar-onvolledig" && h?.[k]?.reden?.kanaal === "meta" && h?.[k]?.reden?.vanaf === "2025-11"),
      JSON.stringify(h));
    const alleenGoogle = herkomst(await haal(maak(false), "klant-h", "2026-12-10"));
    check("dezelfde klant zonder Meta: het geschatte jaardoel (Google heeft heel 2025)", alleenGoogle?.conversions?.soort === "standaard" && alleenGoogle?.revenue?.soort === "standaard", JSON.stringify(alleenGoogle));
    const metaVanJanuari = herkomst(await haal(maak(true, "2025-01-01"), "klant-h", "2026-12-10"));
    check("Meta vanaf januari 2025: wel een geschat jaardoel (beide kanalen het hele jaar)", metaVanJanuari?.conversions?.soort === "standaard", JSON.stringify(metaVanJanuari));
    const metaDitJaar = herkomst(await haal(maak(true, "2026-03-01"), "klant-h", "2026-12-10"));
    check("Meta pas dit jaar: buiten deze regel (de open beslissing over de kanaalmix blijft staan)", metaDitJaar?.conversions?.soort === "standaard", JSON.stringify(metaDitJaar));
  }

  console.log("Geen account of geen data: null");
  {
    const sb = new FakeSupabase();
    check("onbekende klant -> null", (await haal(sb, "bestaat-niet", NU)) === null);
    sb.seed("accounts", [{ id: "acc-4", client_id: "c4", name: "C4", source: "google_ads", external_id: null, agency_id: null }]);
    sb.seed("client_settings", [{ client_id: "c4", channel_conversion_config: null }]);
    check("account zonder rijen -> null", (await haal(sb, "c4", NU)) === null);
  }

  console.log(`\n${passed} geslaagd, ${failed} mislukt`);
  if (failed > 0) process.exit(1);
}

/**
 * De nep-Supabase met de PostgREST-cap: een query zonder .range() krijgt hooguit 1000 rijen terug,
 * zoals de echte API stil doet.
 */
function metPlafond(sb: FakeSupabase): unknown {
  return {
    rpc: sb.rpc.bind(sb),
    from(tabel: string) {
      const b = sb.from(tabel);
      let gepagineerd = false;
      const proxy: unknown = new Proxy(b, {
        get(doel, prop) {
          if (prop === "then") {
            return (res: (v: unknown) => unknown, rej?: (e: unknown) => unknown) =>
              doel.then((r: { data: unknown }) => res(!gepagineerd && Array.isArray(r.data) ? { ...r, data: r.data.slice(0, 1000) } : r), rej);
          }
          const v = doel[prop];
          if (typeof v !== "function") return v;
          return (...args: unknown[]) => {
            if (prop === "range") gepagineerd = true;
            const uit = v.apply(doel, args);
            return uit === doel ? proxy : uit;
          };
        },
      });
      return proxy;
    },
  };
}

main().catch((e) => { console.error(e); process.exit(1); });
