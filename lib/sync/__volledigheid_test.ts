// De volledigheidscontrole (lib/sync/volledigheid.ts): per dataset verwacht tegen aanwezig, wat Google niet levert, de
// poort voor een automatische analyse en de tekstpoort op "data ontbreekt". De gevallen komen uit de meting van
// 11 december 2026 (alleen SELECT, de testklant): dagopslag t/m 2026-04-30, detail 15 maanden, wijzigingen vanaf
// 2026-11-15, gestopte PMax 2025-05 t/m 2026-02.
// Draaien: tsx --tsconfig ./tsconfig.json lib/sync/__volledigheid_test.ts

import {
  VERWACHT, beoordeelVolledigheid, beoordeelDataset, analyseStartbesluit, databasisBlok, onterechteOntbreekt, poortOntbreekt,
  databasisRedenVoorBronnen, maandTerugVan, type VolledigheidInvoer, type DatasetOordeel, type Bereik,
} from "./volledigheid";
import { poortVoorAnalyse, bewaakUitvoer } from "./volledigheid-lezen";

let passed = 0, failed = 0;
function check(label: string, cond: boolean, detail = ""): void {
  if (cond) passed += 1;
  else { failed += 1; console.error(`  FAIL  ${label}  ${detail}`); }
}

const EIND = "2026-12-10";
const VLOER = "2024-12-01";
const v = (tabel: string) => VERWACHT.find((x) => x.tabel === tabel)!;

/** Een account dat alles compleet heeft: de basis waarop elk geval één ding verandert. */
function compleet(): VolledigheidInvoer {
  const aanwezig: Record<string, Bereik | null> = {};
  for (const x of VERWACHT) {
    if (x.korrel === "maand") aanwezig[x.tabel] = { van: VLOER, tot: "2026-12-01" };
    if (x.korrel === "week") aanwezig[x.tabel] = { van: "2024-11-25", tot: "2026-12-07" };
  }
  aanwezig.ads_search_terms_monthly = { van: "2026-10-01", tot: "2026-12-01" };
  aanwezig.ads_search_terms_wasteful = { van: "2026-10-05", tot: "2026-12-07" };
  aanwezig.ads_change_history = { van: "2024-11-20", tot: "2026-12-09" };
  const dagStand: Record<string, Bereik | null> = {};
  for (const x of VERWACHT.filter((y) => y.korrel === "dag")) dagStand[x.tabel] = { van: "2023-12-01", tot: "2026-12-10" };
  return {
    eind: EIND, accountStart: "2020-01-01", aanwezig, dagStand,
    profiel: { pmax: true, video: true, shopping: true, checkout: true, regio: true, zoeken: true },
    laatsteOphaal: {}, historieVan: VLOER, detailVan: VLOER,
  };
}
const oordeel = (o: DatasetOordeel[], tabel: string) => o.find((x) => x.tabel === tabel)!;

console.log("Verwacht tegen aanwezig");
{
  check("de vloer: 24 volle maanden plus de lopende", maandTerugVan(EIND, 24) === VLOER);
  const alles = beoordeelVolledigheid(compleet());
  check("een compleet account: alles volledig, of Google levert het niet / bewaarregel", alles.every((o) => ["volledig", "google_levert_niet", "bewaarregel"].includes(o.uitkomst)),
    JSON.stringify(alles.filter((o) => !["volledig", "google_levert_niet", "bewaarregel"].includes(o.uitkomst))));

  // De gemeten dagopslag: t/m 2026-04-30 (oud naar nieuw gevuld). Dat las tot 11 december als "per dag, nul rijen".
  const achter = compleet();
  achter.dagStand = { ...achter.dagStand, ads_campaign_daily: { van: "2023-12-01", tot: "2026-04-30" } };
  const o1 = oordeel(beoordeelVolledigheid(achter), "ads_campaign_daily");
  check("dagopslag die achterloopt: inhalen loopt, met de periode en wat verwacht wordt", o1.uitkomst === "inhaal_loopt" && /t\/m 30 apr 2026/.test(o1.zin) && /verwacht t\/m 9 dec 2026/.test(o1.zin), o1.zin);

  // Het detail op 15 maanden (vanaf 2025-10) zonder geslaagde detailvraag: een gat.
  const detail = compleet();
  detail.aanwezig = { ...detail.aanwezig, ads_keyword_performance_monthly: { van: "2025-10-01", tot: "2026-12-01" } };
  detail.detailVan = null;
  const o2 = oordeel(beoordeelVolledigheid(detail), "ads_keyword_performance_monthly");
  check("detail 15 maanden zonder detailvraag: inhalen loopt (verwacht vanaf dec 2024)", o2.uitkomst === "inhaal_loopt" && /verwacht vanaf dec 2024/.test(o2.zin), o2.zin);
  // Met een geslaagde detailvraag tot de vloer: wat er staat is wat Google gaf (geen zoekwoorden vóór 2025-10).
  detail.detailVan = VLOER;
  detail.laatsteOphaal = { ads_keyword_performance_monthly: { success: true } };
  const o3 = oordeel(beoordeelVolledigheid(detail), "ads_keyword_performance_monthly");
  check("detail na een geslaagde 24-maandenvraag: volledig, 'daarbuiten gaf Google geen rijen'", o3.uitkomst === "volledig" && /daarbuiten gaf Google geen rijen/.test(o3.zin), o3.zin);

  // De gestopte PMax: assetgroepen 2025-05 t/m 2026-02. Met de detailvraag tot de vloer is dat alles.
  const pmax = compleet();
  pmax.aanwezig = { ...pmax.aanwezig, ads_asset_group_performance_monthly: { van: "2025-05-01", tot: "2026-02-01" } };
  pmax.laatsteOphaal = { ads_asset_group_performance_monthly: { success: true } };
  check("gestopte PMax met de volle detailvraag: volledig", oordeel(beoordeelVolledigheid(pmax), "ads_asset_group_performance_monthly").uitkomst === "volledig");
  pmax.detailVan = null;
  check("gestopte PMax zonder volle detailvraag: inhalen loopt", oordeel(beoordeelVolledigheid(pmax), "ads_asset_group_performance_monthly").uitkomst === "inhaal_loopt");

  const zonder = compleet();
  zonder.profiel = { ...zonder.profiel, pmax: false };
  const o4 = oordeel(beoordeelVolledigheid(zonder), "ads_asset_group_performance_monthly");
  check("geen PMax-kosten in 24 maanden: niet van toepassing, met de reden", o4.uitkomst === "niet_van_toepassing" && /geen Performance Max-kosten/.test(o4.zin), o4.zin);

  // De wijzigingsgeschiedenis: gemeten vanaf 2026-11-15. Google geeft 30 dagen terug, ouder is niet in te halen.
  const wijz = compleet();
  wijz.aanwezig = { ...wijz.aanwezig, ads_change_history: { van: "2026-11-15", tot: "2026-12-09" } };
  const o5 = oordeel(beoordeelVolledigheid(wijz), "ads_change_history");
  check("wijzigingen vanaf 15 nov 2026: Google levert het niet verder terug, met 'bewaard sinds'", o5.uitkomst === "google_levert_niet" && /bewaard sinds 15 nov 2026/.test(o5.zin) && /30 dagen/.test(o5.zin), o5.zin);
  wijz.aanwezig = { ...wijz.aanwezig, ads_change_history: { van: "2026-12-01", tot: "2026-12-09" } };
  const o5b = oordeel(beoordeelVolledigheid(wijz), "ads_change_history");
  check("wijzigingen pas sinds 1 dec 2026 (binnen de 30 dagen van Google): geen gat, en dat staat erbij", o5b.uitkomst === "google_levert_niet" && /daarvoor geen wijzigingen/.test(o5b.zin), o5b.zin);

  const pp = oordeel(beoordeelVolledigheid(compleet()), "ads_pmax_placements");
  check("PMax-plaatsingen (group_placement_view): Google levert het niet", pp.uitkomst === "google_levert_niet" && /geen plaatsingen/.test(pp.zin), pp.zin);
  const zt = oordeel(beoordeelVolledigheid(compleet()), "ads_search_terms_monthly");
  check("zoektermen: bewaarregel van 2 maanden, met de privacyverklaring", zt.uitkomst === "bewaarregel" && /laatste 2 maanden/.test(zt.zin), zt.zin);

  const mis = compleet();
  mis.laatsteOphaal = { ads_region_monthly: { success: false, error: "ophalen mislukt: getRegionPerformanceByMonth (400)" } };
  check("een mislukte laatste ophaal: mislukt, met de fout", oordeel(beoordeelVolledigheid(mis), "ads_region_monthly").uitkomst === "mislukt");

  const jong = compleet();
  jong.accountStart = "2026-03-01";
  jong.aanwezig = { ...jong.aanwezig, ads_account_monthly: { van: "2026-03-01", tot: "2026-12-01" } };
  const o6 = beoordeelDataset(v("ads_account_monthly"), jong);
  check("een account van maart 2026: account jonger, met het begin", o6.uitkomst === "account_jonger" && /begon in mrt 2026/.test(o6.zin), o6.zin);
}

console.log("De poort voor een automatische analyse");
{
  const achter = compleet();
  achter.dagStand = { ...achter.dagStand, ads_campaign_daily: { van: "2023-12-01", tot: "2026-04-30" } };
  const o = beoordeelVolledigheid(achter);
  const week = analyseStartbesluit(o, "weekly");
  check("weekly met een achterlopende ads_campaign_daily: niet automatisch, met de regel", !week.automatisch && week.gaten.length === 1 && /Nog niet compleet: campagnes per dag/.test(week.regel ?? ""), JSON.stringify(week));
  check("biweekly leest geen dagdata: mag automatisch", analyseStartbesluit(o, "biweekly").automatisch);
  const vol = { oordelen: o, besluit: week, blok: databasisBlok(o, "weekly") };
  check("poortVoorAnalyse: cron wordt geweigerd", !!poortVoorAnalyse(vol, "cron").weiger);
  check("poortVoorAnalyse: handmatig mag, met de regel", !poortVoorAnalyse(vol, "handmatig").weiger && !!poortVoorAnalyse(vol, "handmatig").regel);
  check("poortVoorAnalyse zonder volledigheid (demo): niets", poortVoorAnalyse(undefined, "cron").weiger === null);
  const blok = databasisBlok(o, "weekly");
  check("Databasis-blok: per benodigde dataset een regel met de uitkomst", /## Databasis/.test(blok) && /\[inhalen loopt\]/.test(blok) && /\[bewaarregel\]/.test(blok) && !/RSA-assets/.test(blok), blok);
}

console.log("De tekstpoort");
{
  const o = beoordeelVolledigheid(compleet());
  const fout = onterechteOntbreekt("De regio-data ontbreekt, dus geen conclusie per staat. Kosten per plaatsing zijn niet beschikbaar.", o, "monthly");
  check("'regio-data ontbreekt' terwijl de regio's volledig zijn: vervangen", fout.length === 1 && fout[0].datasets.includes("ads_region_monthly"), JSON.stringify(fout));
  check("'kosten per plaatsing niet beschikbaar' (Google levert dat niet voor PMax): mag", !fout.some((f) => /plaatsing/.test(f.zin)));
  const algemeen = onterechteOntbreekt("Er is onvoldoende data; data ontbreekt voor een volledig beeld.", o, "monthly");
  check("een algemene 'data ontbreekt'-zin zonder dataset: altijd vervangen", algemeen.length === 1 && /aanwezig|niet van toepassing|Google|bewaarregel/.test(algemeen[0].reden), JSON.stringify(algemeen));
  const achter = compleet();
  achter.dagStand = { ...achter.dagStand, ads_region_daily: { van: "2023-12-01", tot: "2025-05-31" } };
  achter.aanwezig = { ...achter.aanwezig, ads_region_monthly: { van: "2025-10-01", tot: "2026-12-01" } };
  achter.detailVan = null;
  const oa = beoordeelVolledigheid(achter);
  const regio = onterechteOntbreekt("Er is geen data voor regio's.", oa, "monthly");
  check("'geen data voor regio's' bij inhalen loopt: mag niet (er staat een deel), vervangen door de Databasis-regel", regio.length === 1 && /de sync haalt dit in/.test(regio[0].reden), JSON.stringify(regio));
  const zt = onterechteOntbreekt("Zoektermen ouder dan twee maanden zijn niet beschikbaar.", o, "monthly");
  check("'zoektermen ouder dan twee maanden niet beschikbaar': waar (bewaarregel), mag", zt.length === 0, JSON.stringify(zt));
  const pmaxNvt = compleet();
  pmaxNvt.profiel = { ...pmaxNvt.profiel, pmax: false };
  check("'geen PMax-data' zonder PMax-kosten: waar, mag", onterechteOntbreekt("Er is geen data voor Performance Max.", beoordeelVolledigheid(pmaxNvt), "monthly").length === 0);
  check("'not available' (Engels) over zoekwoorden die er staan: vervangen", onterechteOntbreekt("Keyword data is not available for this period.", o, "monthly").length === 1);
  check("een zin zonder ontbreekt-claim blijft staan", onterechteOntbreekt("De CPA steeg 12% door de regio Noord.", o, "monthly").length === 0);
  const { tekst, vervangen } = poortOntbreekt("Inleiding. De regio-data ontbreekt. Slot.", o, "monthly");
  check("poortOntbreekt vervangt de zin door de Databasis-regel", vervangen.length === 1 && /\[Databasis: .*regio's per maand: dec 2024 t\/m dec 2026\.\]/.test(tekst) && /Inleiding\./.test(tekst) && /Slot\./.test(tekst), tekst);
  check("een vervangen zin wordt niet nog eens vervangen", onterechteOntbreekt(tekst, o, "monthly").length === 0);
  const metGat = { oordelen: oa, besluit: analyseStartbesluit(oa, "monthly"), blok: "" };
  const bew = bewaakUitvoer("Tekst.", metGat, "monthly");
  check("bewaakUitvoer: bij een gat de vaste regel bovenaan", bew.tekst.startsWith("> Nog niet compleet:"), bew.tekst);
  check("bewaakUitvoer zonder volledigheid (demo, terugtest): ongewijzigd", bewaakUitvoer("Data ontbreekt.", undefined, "monthly").tekst === "Data ontbreekt.");
  check("Second Opinion: de reden bij 'Niet beoordeeld' uit de bronnen die niet volledig zijn",
    /Google geeft de wijzigingsgeschiedenis/.test(databasisRedenVoorBronnen(["ads_change_history"], beoordeelVolledigheid({ ...compleet(), aanwezig: { ...compleet().aanwezig, ads_change_history: { van: "2026-11-15", tot: "2026-12-09" } } })) ?? "")
      && databasisRedenVoorBronnen(["ads_keyword_performance_monthly"], o) === null);
}

console.log(`\n${passed} geslaagd, ${failed} gefaald`);
if (failed > 0) process.exit(1);
