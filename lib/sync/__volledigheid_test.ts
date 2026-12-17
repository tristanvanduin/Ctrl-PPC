// De volledigheidscontrole (lib/sync/volledigheid.ts): per dataset verwacht tegen aanwezig, wat Google niet levert, de
// poort voor een automatische analyse en de tekstpoort op "data ontbreekt". De gevallen komen uit de meting van
// 11 december 2026 (alleen SELECT, de testklant): dagopslag t/m 2026-04-30, detail 15 maanden, wijzigingen vanaf
// 2026-11-15, gestopte PMax 2025-05 t/m 2026-02.
// Draaien: tsx --tsconfig ./tsconfig.json lib/sync/__volledigheid_test.ts

import {
  VERWACHT, BENODIGD, AFGESLOTEN, beoordeelVolledigheid, beoordeelDataset, analyseStartbesluit, databasisBlok, onterechteOntbreekt, poortOntbreekt,
  databasisRedenVoorBronnen, maandTerugVan, profielUitTypen, afsluitOordeel, laatsteNodigeDag, isGat, noemtWoord,
  type VolledigheidInvoer, type DatasetOordeel, type Bereik,
} from "./volledigheid";
import { poortVoorAnalyse, bewaakUitvoer, bewaakOpgeslagen, leesVolledigheidInvoer } from "./volledigheid-lezen";
import { NACHT_VAN_UUR, NACHT_TOT_UUR } from "./nacht-tijdzone";
import { analyseVensterBesluit } from "../scheduler/sop-venster";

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
    if (x.korrel === "momentopname" && x.datumkolom) aanwezig[x.tabel] = { van: "2026-07-01", tot: "2026-12-01" };
  }
  aanwezig.ads_search_terms_monthly = { van: "2026-10-01", tot: "2026-12-01" };
  aanwezig.ads_search_terms_wasteful = { van: "2026-10-05", tot: "2026-12-07" };
  aanwezig.ads_change_history = { van: "2024-11-20", tot: "2026-12-09" };
  const dagStand: Record<string, Bereik | null> = {};
  for (const x of VERWACHT.filter((y) => y.korrel === "dag")) dagStand[x.tabel] = { van: "2023-12-01", tot: "2026-12-10" };
  return {
    eind: EIND, accountStart: "2020-01-01", aanwezig, dagStand,
    profiel: { pmax: true, video: true, shopping: true, checkout: true, regio: true, zoeken: true, zoektermen: true, vertoningsaandeel: true },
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
  // Sinds de review van 11 december 2026 alleen "niet van toepassing" als er ook geen rijen staan.
  zonder.aanwezig = { ...zonder.aanwezig, ads_asset_group_performance_monthly: null };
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
  pmaxNvt.aanwezig = { ...pmaxNvt.aanwezig, ads_asset_group_performance_monthly: null, ads_pmax_network_breakdown: null };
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
  // Jury maandrun 17 december 2026, verbeterpunt 8: de poort ook over de opgeslagen stappen, technisch en structured.
  const vol = { oordelen: o, besluit: analyseStartbesluit(o, "monthly"), blok: "" };
  const stapJson = JSON.stringify({ narrative: "Inleiding. De regio-data ontbreekt. Slot.", log_entries: ["De regio-data ontbreekt."], top_3_findings: [{ cause: "x \"y\"" }] }, null, 2);
  const bewaakt = bewaakOpgeslagen(stapJson, vol, "monthly");
  let geldig = true; try { JSON.parse(bewaakt); } catch { geldig = false; }
  check("bewaakOpgeslagen: een stap als JSON blijft geldige JSON, de onterechte zin is vervangen (ook in log_entries)", geldig && !/De regio-data ontbreekt/.test(bewaakt) && /\[Databasis:/.test(bewaakt), bewaakt);
  check("bewaakOpgeslagen: technisch als markdown", !/regio-data ontbreekt/.test(bewaakOpgeslagen("## Technisch\nDe regio-data ontbreekt.", vol, "monthly")));
  check("bewaakOpgeslagen zonder volledigheid: ongewijzigd", bewaakOpgeslagen(stapJson, undefined, "monthly") === stapJson);
  check("Second Opinion: de reden bij 'Niet beoordeeld' uit de bronnen die niet volledig zijn",
    /Google geeft de wijzigingsgeschiedenis/.test(databasisRedenVoorBronnen(["ads_change_history"], beoordeelVolledigheid({ ...compleet(), aanwezig: { ...compleet().aanwezig, ads_change_history: { van: "2026-11-15", tot: "2026-12-09" } } })) ?? "")
      && databasisRedenVoorBronnen(["ads_keyword_performance_monthly"], o) === null);
}

// ── Review 11 december 2026 (elk geval faalt op de code van vóór de review) ──
console.log("Review 11 december: week-dataset van een gestopt account");
{
  // De echte vorm: accountStart en historieVan op de vloer, weekrijen van 9 dec 2024 t/m 3 aug 2026 (gestopt).
  const gestopt = compleet();
  gestopt.accountStart = VLOER;
  gestopt.historieVan = VLOER;
  gestopt.aanwezig = { ...gestopt.aanwezig, ads_account_weekly: { van: "2024-12-09", tot: "2026-08-03" } };
  gestopt.laatsteOphaal = { ads_account_weekly: { success: true } };
  const o = beoordeelDataset(v("ads_account_weekly"), gestopt);
  check("R1 oud account dat in augustus stopte, historie tot de vloer gevraagd: volledig (was voor altijd 'inhalen loopt')", o.uitkomst === "volledig", `${o.uitkomst}: ${o.zin}`);
  gestopt.historieVan = "2025-10-01";
  check("R1 zonder volle historievraag blijft het een gat", beoordeelDataset(v("ads_account_weekly"), gestopt).uitkomst === "inhaal_loopt");
}

console.log("Review 11 december: zoektermen en vertoningsaandeel zonder Search");
{
  const shop = compleet();
  shop.profiel = profielUitTypen(new Set(["SHOPPING"]), { checkout: true, regio: true });
  check("R2 profiel: Shopping heeft zoektermen en vertoningsaandeel, geen zoekwoorden", shop.profiel.zoektermen && shop.profiel.vertoningsaandeel && !shop.profiel.zoeken);
  const o = beoordeelVolledigheid(shop);
  check("R2 vertoningsaandeel met rijen bij een Shopping-account: niet 'niet van toepassing'", oordeel(o, "ads_campaign_impression_share").uitkomst === "volledig", oordeel(o, "ads_campaign_impression_share").zin);
  const r = poortOntbreekt("Voor een volledig beeld ontbreekt data over zoektermen.", o, "monthly");
  check("R2 'ontbreekt data over zoektermen' terwijl de zoektermen er staan: vervangen", r.vervangen.length === 1, JSON.stringify(r.vervangen));
  // Zelfs met het oude profiel (zoeken=false en geen zoektermen-voorwaarde): rijen maken het nooit "niet van toepassing".
  const oudProfiel = compleet();
  oudProfiel.profiel = { ...oudProfiel.profiel, zoeken: false, zoektermen: false, vertoningsaandeel: false };
  check("R2 nooit 'niet van toepassing' als er rijen staan", beoordeelVolledigheid(oudProfiel).filter((x) => x.uitkomst === "niet_van_toepassing" && x.tabel !== "ads_region_daily" && x.tabel !== "google_ads_checkout_funnel_daily").length === 0,
    beoordeelVolledigheid(oudProfiel).filter((x) => x.uitkomst === "niet_van_toepassing").map((x) => x.tabel).join());
  const geenVsMetStand = compleet();
  geenVsMetStand.profiel = { ...geenVsMetStand.profiel, regio: false };
  check("R2 de dagopslag: een stand is geen rij, dus zonder VS-kosten blijft de regio per dag 'niet van toepassing'", oordeel(beoordeelVolledigheid(geenVsMetStand), "ads_region_daily").uitkomst === "niet_van_toepassing");
  check("R2 de bewaarregel blijft voor 'ouder dan twee maanden'", poortOntbreekt("Zoektermen ouder dan twee maanden zijn niet beschikbaar.", o, "monthly").vervangen.length === 0);
}

console.log("Review 11 december: hele woorden in de tekstpoort");
{
  const geenVs = compleet();
  geenVs.profiel = { ...geenVs.profiel, regio: false };
  geenVs.aanwezig = { ...geenVs.aanwezig, ads_region_monthly: null };
  geenVs.dagStand = { ...geenVs.dagStand, ads_region_daily: null };
  const o = beoordeelVolledigheid(geenVs);
  const r = poortOntbreekt("Het jaar-op-jaar beeld staat nog niet vast: data van vorig jaar ontbreekt.", o, "monthly");
  check("R3 'staat' noemt geen regio's meer: het jaar-op-jaar-excuus wordt vervangen", r.vervangen.length === 1, JSON.stringify(r.vervangen));
  const lp = onterechteOntbreekt("Data per landingspagina is niet beschikbaar.", o, "monthly");
  check("R3 'landingspagina' is geen land", lp.length === 1 && !lp[0].datasets.includes("ads_country_daily"), JSON.stringify(lp));
  check("R3 hele woorden: 'land' niet in 'Nederland', wel los", !noemtWoord("In Nederland daalde de CPA.", "land") && noemtWoord("Per land daalde de CPA.", "land"));
  const gemengd = onterechteOntbreekt("Regio- en accountcijfers ontbreken: geen data per regio en geen maandcijfers.", o, "monthly");
  check("R3 een zin die een echte en een volledige dataset noemt: vervangen (elke genoemde moet echt zijn)", gemengd.length === 1, JSON.stringify(gemengd));
}

console.log("Review 11 december: verdacht leeg en de dekkingstoets");
{
  const pmax = compleet();
  pmax.aanwezig = { ...pmax.aanwezig, ads_asset_group_performance_monthly: null };
  pmax.laatsteOphaal = { ads_asset_group_performance_monthly: { success: true } };
  const o = oordeel(beoordeelVolledigheid(pmax), "ads_asset_group_performance_monthly");
  check("R4 PMax-kosten en nul assetgroepen na een geslaagde vraag: verdacht leeg, een gat (was 'volledig')", o.uitkomst === "verdacht_leeg" && isGat(o) && /Performance Max-kosten/.test(o.zin), `${o.uitkomst}: ${o.zin}`);
  check("R4 een verdacht lege tabel houdt de maandanalyse tegen", !analyseStartbesluit(beoordeelVolledigheid(pmax), "monthly").automatisch);

  // Dekking: zoekwoorden missen een maand met Search-kosten.
  const kw = compleet();
  kw.laatsteOphaal = { ads_keyword_performance_monthly: { success: true }, ads_adgroup_monthly: { success: true } };
  kw.kostenPerType = { SEARCH: { "2025-10-01": 11448, "2026-03-01": 15481 }, PERFORMANCE_MAX: { "2026-03-01": 500 } };
  kw.detailKosten = { ads_keyword_performance_monthly: { "2026-03-01": 11987 }, ads_adgroup_monthly: { "2025-10-01": 9281, "2026-03-01": 15400 } };
  const ok = beoordeelVolledigheid(kw);
  check("R4 zoekwoorden zonder rijen in een maand met Search-kosten: verdacht leeg", oordeel(ok, "ads_keyword_performance_monthly").uitkomst === "verdacht_leeg" && /okt 2025/.test(oordeel(ok, "ads_keyword_performance_monthly").zin), oordeel(ok, "ads_keyword_performance_monthly").zin);
  check("R4 advertentiegroepen met 81% van de campagnekosten in een maand: verdacht leeg (som)", oordeel(ok, "ads_adgroup_monthly").uitkomst === "verdacht_leeg" && /81%/.test(oordeel(ok, "ads_adgroup_monthly").zin), oordeel(ok, "ads_adgroup_monthly").zin);
  kw.detailKosten = { ads_keyword_performance_monthly: { "2025-10-01": 9281, "2026-03-01": 11987 }, ads_adgroup_monthly: { "2025-10-01": 11400, "2026-03-01": 15400 } };
  const ok2 = beoordeelVolledigheid(kw);
  check("R4 zoekwoorden in elke maand (geen somtoets: zoekwoordloze matching) en advertentiegroepen >= 90%: volledig",
    oordeel(ok2, "ads_keyword_performance_monthly").uitkomst === "volledig" && oordeel(ok2, "ads_adgroup_monthly").uitkomst === "volledig", JSON.stringify([oordeel(ok2, "ads_keyword_performance_monthly"), oordeel(ok2, "ads_adgroup_monthly")]));
}

{
  // De PMax-assets (totaal over 13 maanden): leeg na een geslaagde vraag is alleen verdacht met PMax-kosten in die 13 maanden.
  const pa = compleet();
  pa.aanwezig = { ...pa.aanwezig, ads_pmax_asset_performance: null };
  pa.laatsteOphaal = { ads_pmax_asset_performance: { success: true } };
  pa.kostenPerType = { PERFORMANCE_MAX: { "2026-01-01": 800 } };
  check("R4 PMax-kosten in jan 2026 en geen PMax-assets: verdacht leeg", oordeel(beoordeelVolledigheid(pa), "ads_pmax_asset_performance").uitkomst === "verdacht_leeg");
  pa.kostenPerType = { PERFORMANCE_MAX: { "2025-03-01": 800 } };
  check("R4 een PMax die vóór het venster van 13 maanden stopte: niet verdacht", oordeel(beoordeelVolledigheid(pa), "ads_pmax_asset_performance").uitkomst === "volledig");
}

console.log("Review 11 december: de inventaris");
{
  const tabellen = VERWACHT.map((x) => x.tabel);
  const nieuw = ["ads_conversion_action_monthly", "ads_country_monthly", "google_ads_product_performance", "ads_pmax_asset_performance", "ads_pmax_search_terms_monthly"];
  check("R5 de tabellen die de analyses lezen staan in VERWACHT", nieuw.every((t) => tabellen.includes(t)), nieuw.filter((t) => !tabellen.includes(t)).join());
  check("R5 de Second Opinion eist de conversieacties en de PMax-assets", BENODIGD.second_opinion.includes("ads_conversion_action_monthly") && BENODIGD.second_opinion.includes("ads_pmax_asset_performance"));
  check("R5 de maandanalyse eist ze allemaal", nieuw.every((t) => BENODIGD.monthly.includes(t)));
  const pz = oordeel(beoordeelVolledigheid(compleet()), "ads_pmax_search_terms_monthly");
  check("R5 PMax-zoektermen: de bewaarregel", pz.uitkomst === "bewaarregel" || pz.uitkomst === "inhaal_loopt", pz.zin);
}

console.log("12 december: PMax-zoektermen zonder PMax in de bewaarperiode");
{
  // De meting: PMax liep mei 2025 t/m feb 2026; de PMax-zoektermen (pakket1, niet in dataset_results) stonden als
  // "nog geen rijen; de sync haalt ze op" terwijl er in de bewaarperiode (de laatste 2 maanden) niets te halen viel.
  const pmaxKosten: Record<string, number> = {};
  for (let i = 0; i < 10; i += 1) pmaxKosten[maandTerugVan("2026-02-15", i)] = 500;
  const leeg = (kpt?: VolledigheidInvoer["kostenPerType"]): VolledigheidInvoer => {
    const inp = compleet();
    return { ...inp, aanwezig: { ...inp.aanwezig, ads_pmax_search_terms_monthly: null }, laatsteOphaal: {}, ...(kpt ? { kostenPerType: kpt } : {}) };
  };
  const p1 = beoordeelDataset(v("ads_pmax_search_terms_monthly"), leeg({ PERFORMANCE_MAX: pmaxKosten, SEARCH: { "2026-12-01": 900 } }));
  check("P1 geen PMax-kosten in de bewaarperiode, geen rijen, geen ophaal: niet van toepassing", p1.uitkomst === "niet_van_toepassing" && /bewaarperiode/.test(p1.zin) && /Performance Max/.test(p1.zin) && !isGat(p1), p1.zin);
  const p2 = beoordeelDataset(v("ads_pmax_search_terms_monthly"), leeg({ PERFORMANCE_MAX: { ...pmaxKosten, "2026-11-01": 40 } }));
  check("P2 wél PMax-kosten in de bewaarperiode, geen rijen, geen ophaal: blijft inhaal_loopt", p2.uitkomst === "inhaal_loopt", p2.zin);
  const p2b = beoordeelDataset(v("ads_pmax_search_terms_monthly"), leeg({ PERFORMANCE_MAX: { "2026-12-01": 0.5 } }));
  check("P2b een kleine PMax-uitgave in de bewaarperiode telt ook (geen drempel): inhaal_loopt", p2b.uitkomst === "inhaal_loopt", p2b.zin);
  const p3 = beoordeelDataset(v("ads_pmax_search_terms_monthly"), leeg());
  check("P3 zonder kostenPerType: het oude gedrag (inhaal_loopt)", p3.uitkomst === "inhaal_loopt", p3.zin);
  const p4 = beoordeelDataset(v("ads_pmax_search_terms_monthly"), { ...leeg({ PERFORMANCE_MAX: pmaxKosten }), laatsteOphaal: { ads_pmax_search_terms_monthly: { success: false, error: "503" } } });
  check("P4 een mislukte ophaal blijft mislukt, ook zonder PMax-kosten in de bewaarperiode", p4.uitkomst === "mislukt", p4.zin);
  const p5 = beoordeelDataset(v("ads_search_terms_monthly"), { ...leeg({ SEARCH: { "2025-06-01": 100 } }), aanwezig: { ...compleet().aanwezig, ads_search_terms_monthly: null } });
  check("P5 de gewone zoektermen: geen Search/Shopping/PMax-kosten in de bewaarperiode = niet van toepassing", p5.uitkomst === "niet_van_toepassing", p5.zin);
  const p6 = beoordeelDataset(v("ads_search_terms_monthly"), { ...leeg({ SHOPPING: { "2026-11-01": 100 } }), aanwezig: { ...compleet().aanwezig, ads_search_terms_monthly: null } });
  check("P6 de gewone zoektermen met Shopping-kosten in de bewaarperiode: inhaal_loopt", p6.uitkomst === "inhaal_loopt", p6.zin);
}

console.log("Review 11 december: gisteren afgesloten in de tijdzone van het account");
{
  // Maandag 7 december 2026, 08:45 UTC (het venster van trigger-sops). Gisteren (Amsterdam) is zondag 6 december.
  const la = compleet();
  la.eind = "2026-12-06";
  la.tijdzone = "America/Los_Angeles";
  la.laatsteSyncStart = "2026-12-06T11:07:00Z"; // zondag 03:07 PST
  check("R6 de weekanalyse heeft de laatste zondag nodig, de maand de laatste dag van de vorige maand",
    laatsteNodigeDag("weekly", "2026-12-06") === "2026-12-06" && laatsteNodigeDag("weekly", "2026-12-08") === "2026-12-06" && laatsteNodigeDag("monthly", "2026-12-06") === "2026-11-30" && laatsteNodigeDag("monthly", "2026-11-30") === "2026-11-30");
  const a = afsluitOordeel(la, "weekly");
  check("R6 LA om 08:45 UTC op maandag: zondag nog niet afgesloten, een gat", !!a && a.tabel === AFGESLOTEN && a.uitkomst === "inhaal_loopt" && /America\/Los_Angeles/.test(a.zin), JSON.stringify(a));
  const oordelen = [...beoordeelVolledigheid(la), a!];
  check("R6 de automatische weekanalyse wacht", !analyseStartbesluit(oordelen, "weekly").automatisch);
  la.laatsteSyncStart = "2026-12-07T11:07:00Z"; // maandag 03:07 PST
  check("R6 na de nachtsync van maandag (lokaal): volledig", afsluitOordeel(la, "weekly")?.uitkomst === "volledig");
  const ams = { ...la, tijdzone: "Europe/Amsterdam", laatsteSyncStart: "2026-12-07T02:07:00Z" };
  check("R6 Amsterdam om 03:07 lokaal op maandag: volledig", afsluitOordeel(ams, "weekly")?.uitkomst === "volledig");
  const dinsdag = { ...la, eind: "2026-12-07", laatsteSyncStart: "2026-12-07T11:07:00Z" };
  check("R6 een dag later (dinsdag 08:45 UTC): de week tot zondag is in LA afgesloten", afsluitOordeel(dinsdag, "weekly")?.uitkomst === "volledig");
  check("R6 de zin noemt het nachtvenster van lib/sync/nacht-tijdzone.ts (01:00-03:00 sinds 11 december 2026)",
    a!.zin.includes(`(${String(NACHT_VAN_UUR).padStart(2, "0")}:00-${String(NACHT_TOT_UUR).padStart(2, "0")}:00 lokaal)`) && NACHT_VAN_UUR === 1 && NACHT_TOT_UUR === 3, a!.zin);
  // Het analysevenster (lib/scheduler/sop-venster.ts): LA synct maandag om 01:07 PST (09:07 UTC); de cron van 11:45 UTC
  // (03:45 PST) mag starten, en de poort zegt dan volledig.
  const laMaandag = { ...la, laatsteSyncStart: "2026-12-07T09:07:00Z" };
  const stand = { tijdzone: "America/Los_Angeles", laatsteGedraaid: "2026-12-07T09:07:00Z", laatstePoging: "2026-12-07T09:07:00Z" };
  check("R6 LA: het analysevenster van 03:45 lokaal na de nachtsync van 01:07 start, en de poort is dan volledig",
    analyseVensterBesluit(Date.UTC(2026, 11, 7, 11, 45), stand).mag && afsluitOordeel(laMaandag, "weekly")?.uitkomst === "volledig");
  check("R6 LA: het oude vaste tijdstip 08:45 UTC (00:45 PST) valt buiten het analysevenster",
    analyseVensterBesluit(Date.UTC(2026, 11, 7, 8, 45), stand).mag === false);
  check("R6 zonder tijdzone of sync: geen oordeel (zoals vóór de nachtsync per tijdzone)", afsluitOordeel(compleet(), "weekly") === null);
  check("R6 elke cadans eist het afsluitoordeel", (["weekly", "biweekly", "monthly", "second_opinion"] as const).every((c) => BENODIGD[c].includes(AFGESLOTEN)));
}

async function lezer() {
  console.log("Review 11 december: de lezer (nep-database)");
  // Een kleine nep-Supabase: per tabel rijen; de filters eq/gte/gt worden toegepast, order/limit/range ook.
  const tabellen: Record<string, Array<Record<string, unknown>>> = {
    sync_runs: [
      { started_at: "2026-12-07T11:07:00Z", status: "partial", dataset_results: [{ name: "ads_account_monthly", success: true, laag: { soort: "maand", tijdzone: "America/Los_Angeles", historieVan: VLOER, detailVan: VLOER } }] },
      { started_at: "2026-12-06T11:07:00Z", status: "success", dataset_results: [] },
    ],
    ads_campaign_monthly: [
      { client_id: "k", campaign_type: "SHOPPING", month: "2026-11-01", cost: 100 },
      { client_id: "k", campaign_type: "SHOPPING", month: "2026-10-01", cost: 50 },
    ],
    ads_account_monthly: [{ client_id: "k", month: "2024-12-01", cost: 5 }],
    ads_creative_performance: [{ id: 1, client_id: "k", month: "2026-11-01", cost: 40 }, { id: 2, client_id: "k", month: "2026-11-01", cost: 60 }],
  };
  const bouwer = (tabel: string) => {
    let rijen = [...(tabellen[tabel] ?? [])];
    const b: Record<string, unknown> = {};
    const terug = () => b;
    b.select = terug;
    b.eq = (k: string, w: unknown) => { if (k !== "client_id") rijen = rijen.filter((r) => r[k] === w); else rijen = rijen.filter((r) => !("client_id" in r) || r.client_id === w); return b; };
    b.gte = (k: string, w: string) => { rijen = rijen.filter((r) => String(r[k] ?? "") >= w); return b; };
    b.gt = (k: string, w: number) => { rijen = rijen.filter((r) => Number(r[k] ?? 0) > w); return b; };
    b.order = terug;
    b.limit = (n: number) => { rijen = rijen.slice(0, n); return b; };
    b.range = (a: number, z: number) => { rijen = rijen.slice(a, z + 1); return b; };
    b.maybeSingle = () => Promise.resolve({ data: null, error: null });
    b.then = (ok: (x: unknown) => unknown) => Promise.resolve({ data: rijen, error: null }).then(ok);
    return b;
  };
  const db = { from: (t: string) => bouwer(t) };
  const inp = await leesVolledigheidInvoer(db as never, "k", "2026-12-07");
  check("R6 de lezer: tijdzone uit de maandlaag en de start van de laatste (deels) geslaagde run", inp?.tijdzone === "America/Los_Angeles" && inp?.laatsteSyncStart === "2026-12-07T11:07:00Z", JSON.stringify({ tz: inp?.tijdzone, s: inp?.laatsteSyncStart }));
  check("R2 de lezer: een Shopping-account heeft zoektermen", inp?.profiel.zoektermen === true && inp?.profiel.zoeken === false);
  check("R4 de lezer: kosten per type en per maand voor de dekkingstoets", inp?.kostenPerType?.SHOPPING?.["2026-11-01"] === 100 && inp?.detailKosten?.ads_creative_performance?.["2026-11-01"] === 100, JSON.stringify({ k: inp?.kostenPerType, d: inp?.detailKosten?.ads_creative_performance }));
}

lezer().then(() => {
  console.log(`\n${passed} geslaagd, ${failed} gefaald`);
  if (failed > 0) process.exit(1);
});
