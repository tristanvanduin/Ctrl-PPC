// Google per dag in de sync (lib/sync/google-dagen.ts): het venster per tabel, de omzetting naar de
// dagtabellen van migratie 111, dat de upsert per dag nooit iets buiten het opgehaalde venster
// aanraakt, en de lus per maandstuk met tijdbudget: een afgebroken eerste run gaat de volgende keer
// verder, een mislukt stuk schuift de stand niet op. Plus: zonder tabel slaat de sync over.
// Draaien: tsx --tsconfig ./tsconfig.json lib/sync/__google_dagen_test.ts

import {
  accountDagRijen, campagneDagRijen, checkoutDagRijen, DAG_SLEUTELS, DAG_TABELLEN, googleDagVenster, leesGoogleDagStand,
  landDagRijen, regioDagRijen, selectieSleutel, syncGoogleDagen, GOOGLE_NALOOP_DAGEN, GOOGLE_DAG_MAX_STUKKEN, GOOGLE_DAG_DIEPTE_MAANDEN, googleDagTerug, googleDagVloer,
  type DagTabel, type DagVenster, type TabelStand,
} from "./google-dagen";
import { upsertBatch } from "./orchestrator";
import { buildRegionRows } from "../geo/region-rows";
import type { GoogleAdsMetrics } from "../api/google-ads";

let passed = 0, failed = 0;
function check(label: string, cond: boolean, detail = ""): void {
  if (cond) passed += 1;
  else { failed += 1; console.error(`  FAIL  ${label}  ${detail}`); }
}

const NU = "2026-11-13T04:00:00Z";
const metriek = (date: string, cost: number, extra: Partial<GoogleAdsMetrics> = {}): GoogleAdsMetrics => ({
  date, impressions: 100, clicks: 10, cost, conversions: 2, conversionsValue: 50,
  ctr: 0.1, avgCpc: cost / 10, costPerConversion: cost / 2, conversionRate: 0.2, ...extra,
});

console.log("Het venster per tabel");
{
  const eerste = googleDagVenster(null, "2026-11-12");
  check("zonder stand: de eerste run haalt alleen de lopende maand (het nieuwste eerst)", eerste.reden === "eerste run" && eerste.since === "2026-11-01" && eerste.until === "2026-11-12" && eerste.vanaf === "2026-11-01", JSON.stringify(eerste));

  const stand: TabelStand = { vanaf: "2023-11-01", tot: "2026-11-11", selectie: "" };
  const daarna = googleDagVenster(stand, "2026-11-12");
  check(`daarna een naloopvenster van ${GOOGLE_NALOOP_DAGEN} dagen voor late conversies`, daarna.reden === "naloop" && daarna.since === "2026-10-14" && daarna.until === "2026-11-12", JSON.stringify(daarna));

  const gat = googleDagVenster({ ...stand, tot: "2026-08-31" }, "2026-11-12");
  check("stopte de vorige run eerder, dan begint het venster de dag na `tot` (geen gat)", gat.since === "2026-09-01", JSON.stringify(gat));

  const anders = googleDagVenster({ ...stand, selectie: "1,2" }, "2026-11-12", "ads_account_daily", "1");
  check("een andere conversieselectie: account begint opnieuw bij de lopende maand (niet 37 maanden in een keer)", anders.reden === "selectie gewijzigd" && anders.since === "2026-11-01" && anders.vanaf === "2026-11-01", JSON.stringify(anders));
  const land = googleDagVenster({ ...stand, selectie: "" }, "2026-11-12", "ads_country_daily", "1");
  check("landen hangen niet van de selectie af: gewoon de naloop", land.reden === "naloop");
  check("de selectie als vaste tekst, ongeacht volgorde en dubbelen", selectieSleutel(["2", "1", "2"]) === "1,2" && selectieSleutel(undefined) === "");

  check("de vloer: 24 volle maanden plus de lopende", googleDagVloer("2026-12-10") === "2024-12-01" && GOOGLE_DAG_DIEPTE_MAANDEN === 24);
  check("terug: de maand voor `vanaf`", JSON.stringify(googleDagTerug("2026-11-01", "2024-12-01")) === JSON.stringify({ since: "2026-10-01", until: "2026-10-31" }));
  check("terug: een `vanaf` midden in een maand vult eerst het begin van die maand", JSON.stringify(googleDagTerug("2026-11-14", "2024-12-01")) === JSON.stringify({ since: "2026-11-01", until: "2026-11-13" }));
  check("terug: nooit voorbij de vloer, en klaar op de vloer", googleDagTerug("2024-12-01", "2024-12-01") === null && googleDagTerug("2023-11-01", "2024-12-01") === null);
}

const venster: DagVenster = { since: "2026-11-01", until: "2026-11-12" };

console.log("De omzetting per dag");
{
  const acc = accountDagRijen([
    metriek("2026-11-02", 10), metriek("2026-11-03", 20), metriek("2026-11-03", 25),
    metriek("2026-10-31", 99), metriek("2026-11-13", 99), metriek("2026-11", 99),
  ], "k1", venster, NU);
  check("een dag per rij; een dag die twee keer terugkomt telt één keer (de laatste)",
    acc.length === 2 && acc.find((r) => r.date === "2026-11-03")?.cost === 25, JSON.stringify(acc));
  check("een dag buiten het opgehaalde venster wordt niet geschreven", acc.every((r) => String(r.date) >= "2026-11-01" && String(r.date) <= "2026-11-12"));
  check("de kolommen van ads_account_daily", Object.keys(acc[0]).sort().join(",") === "clicks,client_id,conversions,conversions_value,cost,date,impressions,synced_at");

  const camp = campagneDagRijen([
    { date: "2026-11-02", campaignId: "1", campaignName: "Brand", campaignType: "SEARCH", impressions: 5, clicks: 1, cost: 3, conversions: 1, conversionsValue: 9 },
    { date: "2026-11-02", campaignId: "", campaignName: "?", campaignType: "", impressions: 5, clicks: 1, cost: 3, conversions: 1, conversionsValue: 9 },
  ], "k1", venster, NU);
  check("campagne per dag, zonder campagne-id geen rij", camp.length === 1 && camp[0].campaign_type === "SEARCH" && camp[0].campaign_name === "Brand");

  const geo = (date: string, land: string, cost: number) => ({
    date, campaignId: "1", campaignName: "c", countryCode: land, locationType: "AREA_OF_INTEREST", impressions: 10, clicks: 2, cost,
    conversions: 1, conversionsValue: 5, ctr: 0, avgCpc: 0, costPerConversion: 0, conversionRate: 0,
  });
  const land = landDagRijen([geo("2026-11-02", "nl", 3), geo("2026-11-02", "NL", 4), geo("2026-11-02", "", 7), geo("2026-11-03", "DE", 1)] as never, "k1", venster, NU);
  check("per land per dag opgeteld over de campagnes", land.rijen.length === 2 && land.rijen.find((r) => r.country_code === "NL")?.cost === 7);
  check("een rij zonder land valt af, maar wordt geteld", land.zonderLand === 1);

  const regio = regioDagRijen(buildRegionRows(
    [{ month: "2026-11-02", campaignId: "1", campaignName: "c", geoTargetState: "geoTargetConstants/21137", impressions: 10, clicks: 1, cost: 2, conversions: 1, conversionsValue: 3 }],
    new Map([["geoTargetConstants/21137", { name: "California", canonicalName: "California,United States", countryCode: "US", targetType: "State" }]]) as never,
  ), "k1", venster, NU);
  check("regio per dag: de dag uit buildRegionRows wordt `date`", regio.length === 1 && regio[0].date === "2026-11-02" && regio[0].region_code === "CA", JSON.stringify(regio));

}

console.log("Upsert per dag: niets buiten het venster wordt aangeraakt, niets gewist");
async function upsertProef() {
  // Een tabel in het geheugen die upsert op de conflictsleutel doet zoals Postgres, en delete telt.
  const tabel = new Map<string, Record<string, unknown>>();
  let wissen = 0;
  const sleutel = (r: Record<string, unknown>) => DAG_SLEUTELS.ads_account_daily.split(",").map((k) => String(r[k])).join("|");
  const sb = {
    from: () => ({
      upsert: (rows: Record<string, unknown>[], opts: { onConflict: string }) => {
        if (opts.onConflict !== DAG_SLEUTELS.ads_account_daily) throw new Error("verkeerde sleutel");
        for (const r of rows) tabel.set(sleutel(r), r);
        return Promise.resolve({ error: null });
      },
      delete: () => { wissen++; return { eq: () => Promise.resolve({ error: null }) }; },
    }),
  };
  // Eerder geschreven: oktober (ver voor het venster) en 5 november (erin).
  for (const [date, cost] of [["2025-10-05", 1], ["2026-11-05", 1]] as const) tabel.set(`k1|${date}`, { client_id: "k1", date, cost });
  const rijen = accountDagRijen([metriek("2026-11-05", 8), metriek("2026-11-06", 9)], "k1", venster, NU);
  await upsertBatch(sb as never, "ads_account_daily", rijen, DAG_SLEUTELS.ads_account_daily);
  check("een oude dag buiten het venster blijft staan (eigen geschiedenis)", tabel.get("k1|2025-10-05")?.cost === 1);
  check("een dag in het venster wordt overschreven, niet verdubbeld", tabel.get("k1|2026-11-05")?.cost === 8 && tabel.size === 3);
  check("er wordt niets gewist", wissen === 0);
}

console.log("Zonder tabel: overslaan");
async function standProef() {
  const sb = (antwoord: { data: unknown; error: unknown }) => ({
    from: (t: string) => {
      if (t !== "google_dag_stand") throw new Error(`verkeerde tabel ${t}`);
      const q = { select: () => q, eq: () => Promise.resolve(antwoord) };
      return q;
    },
  });
  const weg = await leesGoogleDagStand(sb({ data: null, error: { code: "42P01", message: 'relation "google_dag_stand" does not exist' } }) as never, "k1");
  check("een ontbrekende tabel: ontbreekt, geen fout", weg.ontbreekt === true);
  const leeg = await leesGoogleDagStand(sb({ data: [], error: null }) as never, "k1");
  check("nog geen stand: de eerste run", !leeg.ontbreekt && leeg.stand.size === 0 && leeg.fout === null);
  const stand = await leesGoogleDagStand(sb({ data: [{ tabel: "ads_account_daily", vanaf: "2023-11-01", tot: "2026-11-11", conversie_selectie: "1" }, { tabel: "iets_anders", vanaf: "2023-11-01", tot: "2026-11-11" }], error: null }) as never, "k1");
  check("met een stand: per tabel, onbekende tabellen genegeerd", !stand.ontbreekt && stand.stand.size === 1 && stand.stand.get("ads_account_daily")?.tot === "2026-11-11" && stand.stand.get("ads_account_daily")?.selectie === "1");
  const fout = await leesGoogleDagStand(sb({ data: null, error: { code: "57014", message: "timeout" } }) as never, "k1");
  check("een andere fout: geen venster te bepalen, dus deze run overslaan", !fout.ontbreekt && fout.fout === "timeout");
}

console.log("De lus: eerst vooruit tot gisteren, dan terug tot de vloer, met tijdbudget");
async function lusProef() {
  // Een nep-wereld: een klok die per opgehaald stuk een seconde verder loopt, tabellen en een stand.
  function wereld(opties: { faalt?: (t: DagTabel, s: DagVenster) => boolean } = {}) {
    let klok = 0;
    const gevraagd: { tabel: DagTabel; stuk: DagVenster }[] = [];
    const geschreven = new Map<DagTabel, string[]>();
    const stand = new Map<DagTabel, TabelStand>();
    return {
      gevraagd, geschreven, stand,
      io: {
        haal: async (tabel: DagTabel, stuk: DagVenster) => {
          klok += 1000;
          gevraagd.push({ tabel, stuk });
          if (opties.faalt?.(tabel, stuk)) return { rijen: [], fout: "getStoring" };
          // Account heeft elke dag een rij; regio nooit (een klant zonder VS); een rij buiten het stuk telt niet.
          if (tabel === "ads_region_daily") return { rijen: [], fout: null };
          return { rijen: [{ date: stuk.since }, { date: stuk.until }, { date: "1999-01-01" }], fout: null };
        },
        schrijf: async (tabel: DagTabel, rijen: Record<string, unknown>[]) => {
          geschreven.set(tabel, [...(geschreven.get(tabel) ?? []), ...rijen.map((r) => String(r.date))]);
          return rijen.length;
        },
        bewaarStand: async (tabel: DagTabel, st: TabelStand) => { stand.set(tabel, st); },
        nuMs: () => klok,
      },
    };
  }
  const doorlopend = (st: TabelStand | undefined) => !!st && st.vanaf <= st.tot;

  // De eerste run: eerst de lopende maand voor alle vijf, dan terug. Het budget laat 25 stukken toe (5 maanden).
  const w = wereld();
  const eerste = await syncGoogleDagen(w.io, new Map(), "2026-11-12", "", 24_500);
  check("het budget stopt de run netjes, zonder fout", eerste.every((u) => u.success && u.onaf), JSON.stringify(eerste.map((u) => [u.name, u.onaf])));
  check("nieuwste eerst: het eerste stuk is de lopende maand, tot gisteren", w.gevraagd[0].stuk.since === "2026-11-01" && w.gevraagd[0].stuk.until === "2026-11-12", JSON.stringify(w.gevraagd[0]));
  check("daarna terug: oktober, september, ...", w.gevraagd[5].stuk.since === "2026-10-01" && w.gevraagd[10].stuk.since === "2026-09-01", JSON.stringify(w.gevraagd.slice(5, 11).map((g) => g.stuk.since)));
  const acc = w.stand.get("ads_account_daily");
  check("de stand is [vanaf, tot] doorlopend: tot gisteren, vanaf het oudste geschreven stuk", acc?.tot === "2026-11-12" && acc?.vanaf === "2026-07-01" && doorlopend(acc), JSON.stringify(acc));
  check("een rij buiten het opgehaalde stuk wordt niet geschreven", !(w.geschreven.get("ads_account_daily") ?? []).includes("1999-01-01"));
  check("ook een tabel zonder rijen (regio) schuift op", w.stand.get("ads_region_daily")?.tot === "2026-11-12");

  // De volgende run (een dag later): eerst de naloop vooruit, dan verder terug vanaf `vanaf`.
  w.gevraagd.length = 0;
  await syncGoogleDagen(w.io, new Map(w.stand), "2026-11-13", "", 19_500);
  const vooruit = w.gevraagd.filter((g) => g.stuk.until >= "2026-11-12");
  check("de volgende run: eerst vooruit (naloop tot de nieuwe gisteren)", w.gevraagd[0].stuk.until === "2026-10-31" || w.gevraagd[0].stuk.until === "2026-11-13", JSON.stringify(w.gevraagd[0]));
  check("en daarna verder terug vanaf `vanaf` (juni)", w.gevraagd.some((g) => g.stuk.since === "2026-06-01") && vooruit.length >= 5, JSON.stringify(w.gevraagd.map((g) => g.stuk.since)));
  check("tot schuift mee naar de nieuwe gisteren", w.stand.get("ads_account_daily")?.tot === "2026-11-13");

  // Volledig gevuld tot de vloer: daarna alleen de naloop, ook voor de regio die nooit een rij had.
  w.gevraagd.length = 0;
  const vol = await syncGoogleDagen(w.io, new Map(DAG_TABELLEN.map((t) => [t, { vanaf: "2023-11-01", tot: "2026-11-11", selectie: "" }])), "2026-11-12", "", 60_000);
  check("gevuld: alleen het naloopvenster, per tabel", vol.every((u) => u.success && !u.onaf) && w.gevraagd.every((g) => g.stuk.since >= "2026-10-14"), JSON.stringify(w.gevraagd.map((g) => g.stuk)));

  // DE GEMETEN ACHTERSTAND (11 december 2026): vanaf 2023-12, tot 2026-04-30. Oud-naar-nieuw liet mei t/m december
  // leeg; nu is het gat aan het eind het eerste werk, en de stand blijft doorlopend.
  const a = wereld();
  const achter = new Map<DagTabel, TabelStand>(DAG_TABELLEN.map((t) => [t, { vanaf: "2023-12-01", tot: "2026-04-30", selectie: "" }]));
  const inhaal = await syncGoogleDagen(a.io, achter, "2026-12-10", "", 600_000, GOOGLE_DAG_MAX_STUKKEN);
  check("achterstand: in één ruime run tot gisteren gevuld", DAG_TABELLEN.every((t) => a.stand.get(t)?.tot === "2026-12-10" && a.stand.get(t)?.vanaf === "2023-12-01") && inhaal.every((u) => u.success && !u.onaf), JSON.stringify([...a.stand]));
  check("achterstand: niets terug (de opslag gaat al voorbij de vloer)", a.gevraagd.every((g) => g.stuk.since >= "2026-05-01"));

  // Krap budget bij dezelfde achterstand plus een regio die anderhalf jaar achterloopt: eerst het gat van de account- en
  // campagnedagen (wat de weekanalyse leest), niet de oude regiomaanden.
  const k = wereld();
  const krap = new Map<DagTabel, TabelStand>(DAG_TABELLEN.map((t) => [t, { vanaf: "2023-12-01", tot: t === "ads_region_daily" ? "2025-05-31" : "2026-04-30", selectie: "" }]));
  await syncGoogleDagen(k.io, krap, "2026-12-10", "", 15_500, GOOGLE_DAG_MAX_STUKKEN);
  check("krap budget: account en campagne eerst tot gisteren", k.stand.get("ads_account_daily")?.tot === "2026-12-10" && k.stand.get("ads_campaign_daily")?.tot === "2026-12-10", JSON.stringify([...k.stand]));
  check("krap budget: de regio komt pas daarna", k.gevraagd.slice(0, 16).every((g) => g.tabel === "ads_account_daily" || g.tabel === "ads_campaign_daily"), JSON.stringify(k.gevraagd.slice(0, 16).map((g) => g.tabel)));

  // Een mislukt stuk: die tabel schuift niet op en gaat deze run niet verder; de andere wel.
  const f = wereld({ faalt: (t, st) => t === "ads_country_daily" && st.since === "2026-10-01" });
  const mis = await syncGoogleDagen(f.io, new Map(), "2026-11-12", "", 14_500);
  const land = mis.find((u) => u.name === "ads_country_daily")!;
  check("een mislukt stuk boekt de tabel als mislukt", !land.success && !!land.error?.includes("getStoring"));
  check("en de stand blijft voor dat stuk staan", f.stand.get("ads_country_daily")?.vanaf === "2026-11-01" && (f.stand.get("ads_account_daily")?.vanaf ?? "") < "2026-10-01", JSON.stringify([...f.stand]));

  // Het stukkenplafond: de regio heeft geen stand en de andere tabellen wel.
  const r = wereld();
  const gevuld = new Map<DagTabel, TabelStand>(DAG_TABELLEN.filter((t) => t !== "ads_region_daily").map((t) => [t, { vanaf: "2023-11-01", tot: "2026-11-11", selectie: "" }]));
  const ruim = 600_000;
  const plaf = await syncGoogleDagen(r.io, new Map(gevuld), "2026-11-12", "", ruim, GOOGLE_DAG_MAX_STUKKEN);
  const regio = r.gevraagd.filter((g) => g.tabel === "ads_region_daily");
  check("GOOGLE_DAG_MAX_STUKKEN: alleen de regio, 24 stukken", GOOGLE_DAG_MAX_STUKKEN.ads_region_daily === 24 && Object.keys(GOOGLE_DAG_MAX_STUKKEN).join() === "ads_region_daily");
  check("regio-inhaalslag: hoogstens 24 maandstukken per run, de nieuwste eerst", regio.length === 24 && regio[0].stuk.since === "2026-11-01" && regio[23].stuk.since === "2024-12-01", JSON.stringify(regio.map((g) => g.stuk.since)));
  check("regio: op de vloer klaar (24 volle maanden + de lopende = 25 stukken), dus nog net onaf", plaf.find((u) => u.name === "ads_region_daily")?.onaf === true && r.stand.get("ads_region_daily")?.vanaf === "2024-12-01" && r.stand.get("ads_region_daily")?.tot === "2026-11-12");
  check("de andere tabellen draaien hun naloop gewoon", plaf.filter((u) => u.name !== "ads_region_daily").every((u) => u.success && !u.onaf) && r.gevraagd.some((g) => g.tabel === "ads_account_daily"));
  const zonder = wereld();
  await syncGoogleDagen(zonder.io, new Map(gevuld), "2026-11-12", "", ruim);
  check("zonder plafond haalt de regio tot de vloer: de lopende maand + 24 terug", zonder.gevraagd.filter((g) => g.tabel === "ads_region_daily").length === 25, String(zonder.gevraagd.filter((g) => g.tabel === "ads_region_daily").length));

  // Een andere conversieselectie: account opnieuw vanaf de lopende maand, dan terug; land loopt gewoon door.
  const s2 = wereld();
  const oud = new Map<DagTabel, TabelStand>(DAG_TABELLEN.map((t) => [t, { vanaf: "2024-11-01", tot: "2026-11-11", selectie: "" }]));
  await syncGoogleDagen(s2.io, oud, "2026-11-12", "9", 9_500);
  check("selectie gewijzigd: account begint bij de lopende maand en gaat terug", s2.stand.get("ads_account_daily")?.selectie === "9" && (s2.stand.get("ads_account_daily")?.vanaf ?? "") >= "2026-01-01" && s2.stand.get("ads_account_daily")?.tot === "2026-11-12", JSON.stringify(s2.stand.get("ads_account_daily")));
  check("selectie gewijzigd: landen houden hun opslag", s2.stand.get("ads_country_daily")?.vanaf === "2024-11-01");
}

function checkoutProef() {
  const v = { since: "2026-11-01", until: "2026-11-30" };
  const r = (date: string, device: string, atc: number) => ({ date, campaignId: "c1", campaignName: "C", device, addToCartCount: atc, addToCartValue: 0, beginCheckoutCount: 1, beginCheckoutValue: 0, purchaseCount: 1, purchaseValue: 10 });
  const rijen = checkoutDagRijen([r("2026-11-03", "MOBILE", 4), r("2026-11-03", "MOBILE", 2), r("2026-11-03", "DESKTOP", 1), r("2026-10-31", "MOBILE", 9)], "k", v, "nu");
  check("checkout per dag: buiten het stuk niet geschreven", rijen.every((x) => x.date !== "2026-10-31"));
  const mob = rijen.find((x) => x.device === "MOBILE");
  check("checkout per dag: dubbele sleutel opgeteld", rijen.length === 2 && mob?.add_to_cart_count === 6 && mob?.purchase_value === 20, JSON.stringify(rijen));
  check("checkout per dag: zit in de lus en heeft de sleutel van migratie 111", (DAG_TABELLEN as readonly string[]).includes("google_ads_checkout_funnel_daily") && DAG_SLEUTELS.google_ads_checkout_funnel_daily === "client_id,date,campaign_id,device");
}

(async () => {
  checkoutProef();
  await upsertProef();
  await standProef();
  await lusProef();
  console.log(`\n${passed} geslaagd, ${failed} gefaald`);
  if (failed > 0) process.exit(1);
})().catch((e) => { console.error(e); process.exit(1); });
