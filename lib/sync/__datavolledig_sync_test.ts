// De sync-kant van de datavolledigheid (besluit eigenaar 11 december 2026: "geen excuses in de analyse dat er data
// ontbreekt"). Elke regel faalt op de code van vóór die dag:
//   D1  geen campaign.status-filter meer in de maandvragen over een venster (gestopte en verwijderde campagnes
//       vielen uit het detail, PMax-tabellen bleven leeg bij een gestopte PMax)
//   D2  de videoplaatsingen per maand (segments.month), niet één totaal onder de eerste maand van het venster
//   D3  de PMax-zoekcategorieën voor elke PMax-campagne met vertoningen in de opgehaalde maanden, niet alleen ENABLED
//   D4  het detail haalt eenmalig 24 maanden in met een eigen stand (detailVan), ook als de historie al compleet is
//   D5  de conversieacties halen mee in op een detailnacht
//   D6  geen statusfilter op zoekwoord, advertentie of advertentiegroep in de maandvragen (review 11 december 2026)
//   D7  detailVan wacht ook op de maandreeks van de conversieacties (review 11 december 2026)
//   D8  de PMax-plaatsingen per maand ZONDER segments.month: performance_max_placement_view weigert dat segment
//       (handmatige sync van een echt account, 12 december 2026: de hele dataset ads_video_placements mislukte, en
//       daarmee bleef detailVan ongenoteerd). Eén vraag per PMax-maand, een mislukte maand = mislukte dataset.
// Alleen de nep-API (lib/sync/__nep_api.ts), geen netwerk.
// Draaien: tsx --tsconfig ./tsconfig.json lib/sync/__datavolledig_sync_test.ts

import { readFileSync } from "node:fs";
import { installeerNepFetch, type NepVerzoek } from "./__nep_api";
import { getVideoPlacementsByMonth, getPmaxPlacementViewByMonth, getPmaxSearchCategoriesByMonth, pmaxPlaatsingVensters, PLAATSINGEN_LIMIET } from "../api/google-ads";
import { withFetchFailures } from "../api/fetch-failures";
import { DETAIL_GETTERS, HISTORIE_GETTERS, planHistorie, historieStart, pmaxMaandenVoorPlaatsingen } from "./wekelijkse-laag";
import { DETAIL_DATASETS, DETAIL_STAND_DATASETS, MAANDVENSTER_GETTERS, noteerLaag } from "./orchestrator";
import { conversieVenster } from "./conversieacties";

let passed = 0, failed = 0;
function check(label: string, cond: boolean, detail = ""): void {
  if (cond) passed += 1;
  else { failed += 1; console.error(`  FAIL  ${label}  ${detail}`); }
}

const gaql = (v: NepVerzoek) => { try { return String((JSON.parse(v.body) as { query?: string }).query ?? "").replace(/\s+/g, " "); } catch { return ""; } };
const CRED = { clientId: "a", clientSecret: "b", refreshToken: "rt-datavolledig", developerToken: "d" };

// ── D1: geen statusfilter in de maandvragen over een venster ──
{
  const bron = readFileSync("lib/api/google-ads.ts", "utf8");
  const lichaam = (naam: string): string => {
    const m = new RegExp(`(?:export )?(async )?function ${naam}\\(`).exec(bron);
    if (!m) return "";
    const j = bron.indexOf("\nexport ", m.index + 10);
    return bron.slice(m.index, j < 0 ? undefined : j);
  };
  // De GAQL-vragen in een functie (template literals), zonder commentaar.
  const vragenIn = (body: string): string[] => [...body.split("\n").map((r) => r.replace(/^\s*\/\/.*$/, "")).join("\n").matchAll(/`([^`]*)`/g)].map((m) => m[1]).filter((q) => /\bFROM\b/.test(q));
  // getGeo-, getRegion- en getCheckoutFunnelByMonth zijn omhulsels; de vragen staan in de gedeelde helpers.
  const metVenster = [...DETAIL_GETTERS, "geoPerformance", "regionPerformance", "getCheckoutFunnel", "getPmaxAssetPerformanceByMonth", "getPmaxPlacementsByMonth", "getAdSchedulePerformance", "getSearchTermsByMonth", "getPmaxSearchCategoriesByMonth"];
  // Alleen de vragen met een datumvenster (segments.date): een tekstopzoeking van advertenties is een momentopname.
  const metFilter = metVenster.filter((g) => vragenIn(lichaam(g)).some((q) => /segments\.date/.test(q) && /campaign\.status\s*(=|IN\s*\()/.test(q)));
  check("D1 geen campaign.status = / IN (...) in de vragen over een venster", metFilter.length === 0, metFilter.join(", "));
  check("D1 (zelftest) de vragen worden gevonden", metVenster.every((g) => vragenIn(lichaam(g)).length > 0 || ["getGeoPerformanceByMonth", "getRegionPerformanceByMonth", "getCheckoutFunnelByMonth"].includes(g)), metVenster.filter((g) => vragenIn(lichaam(g)).length === 0).join(", "));
  check("D1 (zelftest) elke getter is gevonden", metVenster.every((g) => lichaam(g).length > 0), metVenster.filter((g) => !lichaam(g)).join(", "));
  check("D1 (zelftest) de momentopnamen houden hun filter (uitsluitingen, instellingen)", /campaign\.status/.test(lichaam("getCampaignNegatives")) && /campaign\.status = 'ENABLED'/.test(lichaam("getCampaignMetadata")));
}

// ── D6: geen statusfilter op zoekwoord, advertentie of advertentiegroep ──
{
  const bron = readFileSync("lib/api/google-ads.ts", "utf8");
  const lichaam = (naam: string): string => {
    const m = new RegExp(`export async function ${naam}\\(`).exec(bron);
    if (!m) return "";
    const j = bron.indexOf("\nexport ", m.index + 10);
    return bron.slice(m.index, j < 0 ? undefined : j).split("\n").map((r) => r.replace(/^\s*\/\/.*$/, "")).join("\n");
  };
  // Alleen de vragen over een venster (segments.date); een tekstopzoeking van advertenties is een momentopname.
  const vensterVragen = (g: string) => [...lichaam(g).matchAll(/`([^`]*)`/g)].map((m) => m[1]).filter((q) => /segments\.date/.test(q));
  const getters = ["getKeywordPerformanceByMonth", "getCreativePerformanceByMonth", "getAdGroupPerformanceByMonth"];
  const metFilter = getters.filter((g) => vensterVragen(g).some((q) => /(ad_group_criterion|ad_group_ad|ad_group)\.status\s*(=|IN\s*\()/.test(q)));
  check("D6 geen statusfilter op zoekwoord, advertentie of advertentiegroep in de maandvragen", metFilter.length === 0, metFilter.join(", "));
  check("D6 (zelftest) de getters zijn gevonden en vragen een venster", getters.every((g) => vensterVragen(g).length > 0));
}

// ── D7: detailVan wacht op de conversieacties ──
{
  check("D7 de conversiereeks hoort bij de detailstand", DETAIL_STAND_DATASETS.includes("ads_conversion_action_monthly") && DETAIL_DATASETS.every((d) => DETAIL_STAND_DATASETS.includes(d)));
  const besluit = { historie: true, start: "2024-12-01", reden: "inhalen" } as never;
  const resultaten = () => [
    { name: "ads_account_monthly", rows: 1, success: true },
    ...DETAIL_DATASETS.map((name) => ({ name, rows: 1, success: true })),
    { name: "ads_conversion_action_monthly", rows: 0, success: false, error: "ophalen mislukt: getConversieactiesPerMaand (503)" },
  ];
  // Elke wekelijkse eenheid "ophalen" zonder eigen rij: noteerLaag slaat ze over (niet relevant voor de maandrij).
  const plan = new Proxy({}, { get: () => ({ ophalen: true, reden: "test", vorigeVolledigOp: null }) }) as never;
  const r1 = resultaten();
  try {
    noteerLaag(r1 as never, plan, { start: "2024-12-01", volledig: true, reden: "test" }, null, "s", "2026-12-11T03:00:00Z", "2026-12-10",
      { besluit, doel: "2024-12-01", vorige: null }, { besluit, doel: "2024-12-01", vorige: "2025-10-01" });
  } catch { /* de wekelijkse eenheden zonder plan: niet relevant voor de maandrij */ }
  const laag = (r1.find((x) => x.name === "ads_account_monthly") as { laag?: { detailVan?: string } }).laag;
  check("D7 een mislukte conversiereeks: detailVan blijft de vorige", laag?.detailVan === "2025-10-01", JSON.stringify(laag));
  const r2 = resultaten().map((x) => x.name === "ads_conversion_action_monthly" ? { ...x, success: true, error: undefined } : x);
  try {
    noteerLaag(r2 as never, plan, { start: "2024-12-01", volledig: true, reden: "test" }, null, "s", "2026-12-11T03:00:00Z", "2026-12-10",
      { besluit, doel: "2024-12-01", vorige: null }, { besluit, doel: "2024-12-01", vorige: "2025-10-01" });
  } catch { /* idem */ }
  const laag2 = (r2.find((x) => x.name === "ads_account_monthly") as { laag?: { detailVan?: string } }).laag;
  check("D7 alles geslaagd: detailVan is het begin van de vraag", laag2?.detailVan === "2024-12-01", JSON.stringify(laag2));
}

async function main() {
  const nep = installeerNepFetch([]);

  // ── D2: videoplaatsingen per maand ──
  // De nep-API weigert segments.month op performance_max_placement_view met de fout van Google (D8: komt nooit terug).
  const PMAX_FOUT = { status: 400, json: { error: { code: 400, status: "INVALID_ARGUMENT", message: "Request contains an invalid argument.", details: [{ errors: [{ errorCode: { queryError: "PROHIBITED_SEGMENT_IN_SELECT_OR_WHERE_CLAUSE" }, message: "Cannot select or filter on the following segments: 'segments.month' (could not support requested resources: 'PERFORMANCE_MAX_PLACEMENT_VIEW')." }] }] } } };
  const pmaxRij = (placement: string, n: string) => ({ campaign: { id: "9", name: "PMax" }, performanceMaxPlacementView: { placement, placementType: "MOBILE_APPLICATION" }, metrics: { impressions: n } });
  const tokenRegel = { naam: "token", past: (v: NepVerzoek) => v.url.includes("oauth2"), antwoord: { json: { access_token: "at", expires_in: 3600, token_type: "Bearer" } } };
  const pmaxFoutRegel = { naam: "pmax-segment", past: (v: NepVerzoek) => /FROM performance_max_placement_view/.test(gaql(v)) && /segments\.month/.test(gaql(v)), antwoord: PMAX_FOUT };
  nep.zet([
    tokenRegel,
    { naam: "video", past: (v) => /FROM detail_placement_view/.test(gaql(v)), antwoord: { json: [{ results: [
      { campaign: { id: "1", name: "YT" }, detailPlacementView: { placement: "kanaal-a", displayName: "A", placementType: "YOUTUBE_CHANNEL" }, segments: { month: "2026-11-01" }, metrics: { impressions: "10", clicks: "1", costMicros: "2000000" } },
      { campaign: { id: "1", name: "YT" }, detailPlacementView: { placement: "kanaal-a", displayName: "A", placementType: "YOUTUBE_CHANNEL" }, segments: { month: "2025-12-01" }, metrics: { impressions: "5", clicks: "0", costMicros: "1000000" } },
    ] }] } },
    pmaxFoutRegel,
    { naam: "pmax-jan", past: (v) => /FROM performance_max_placement_view/.test(gaql(v)) && /BETWEEN '2026-01-01' AND '2026-01-31'/.test(gaql(v)), antwoord: { json: [{ results: [pmaxRij("app-x", "50")] }] } },
    { naam: "pmax-dec", past: (v) => /FROM performance_max_placement_view/.test(gaql(v)) && /BETWEEN '2026-12-01' AND '2026-12-10'/.test(gaql(v)), antwoord: { json: [{ results: [pmaxRij("app-y", "7")] }] } },
    { naam: "pmax-rest", past: (v) => /FROM performance_max_placement_view/.test(gaql(v)), antwoord: { json: [{ results: [] }] } },
  ]);
  const video = await getVideoPlacementsByMonth(CRED, "1112223334", "2024-12-01", "2026-12-10");
  const pv = await getPmaxPlacementViewByMonth(CRED, "1112223334", "2024-12-01", "2026-12-10", ["2026-01", "2026-12", "2027-03"]);
  await nep.wachtTotStil();
  const vragen = nep.verzoeken.map(gaql).filter(Boolean);
  const videoVragen = vragen.filter((q) => /FROM detail_placement_view/.test(q));
  const pmaxVragen = vragen.filter((q) => /FROM performance_max_placement_view/.test(q));
  check("D2 de videovraag selecteert segments.month en een ruim plafond", videoVragen.length === 1 && videoVragen.every((q) => /segments\.month/.test(q) && q.includes(`LIMIT ${PLAATSINGEN_LIMIET}`)), vragen.join(" | "));
  check("D2 elke videoplaatsing per maand, met de maand van Google", video.length === 2 && video.map((x) => x.month).sort().join() === "2025-12-01,2026-11-01", JSON.stringify(video));
  check("D8 de PMax-vraag noemt segments.month nergens, met het plafond per maand", pmaxVragen.length > 0 && pmaxVragen.every((q) => !/segments\.month/.test(q) && q.includes(`LIMIT ${PLAATSINGEN_LIMIET}`)), pmaxVragen.join(" | "));
  check("D8 één vraag per PMax-maand, alleen de gevraagde maanden binnen het venster", pmaxVragen.length === 2 && /BETWEEN '2026-01-01' AND '2026-01-31'/.test(pmaxVragen.join("|")) && /BETWEEN '2026-12-01' AND '2026-12-10'/.test(pmaxVragen.join("|")), pmaxVragen.join(" | "));
  check("D8 month is het maandbegin van de vraag", pv.length === 2 && pv.find((x) => x.placement === "app-x")?.month === "2026-01-01" && pv.find((x) => x.placement === "app-y")?.month === "2026-12-01" && pv.every((x) => x.source === "pmax" && !x.metricsComplete), JSON.stringify(pv));

  // Zonder maanden: elke maand van het venster (hier drie), de randen begrensd op het venster.
  nep.zet([tokenRegel, pmaxFoutRegel, { naam: "pmax-rest", past: (v) => /FROM performance_max_placement_view/.test(gaql(v)), antwoord: { json: [{ results: [pmaxRij("app-z", "3")] }] } }]);
  const alle = await getPmaxPlacementViewByMonth(CRED, "1112223334", "2026-10-15", "2026-12-10");
  await nep.wachtTotStil();
  const alleVragen = nep.verzoeken.map(gaql).filter((q) => /FROM performance_max_placement_view/.test(q));
  check("D8 zonder maanden: elke maand van het venster, begrensd op start en eind", alleVragen.length === 3 && /BETWEEN '2026-10-15' AND '2026-10-31'/.test(alleVragen.join("|")) && /BETWEEN '2026-11-01' AND '2026-11-30'/.test(alleVragen.join("|")) && /BETWEEN '2026-12-01' AND '2026-12-10'/.test(alleVragen.join("|")) && alle.map((x) => x.month).sort().join() === "2026-10-01,2026-11-01,2026-12-01", alleVragen.join(" | "));

  // Een mislukte maand: mislukte dataset (recordFetchFailure, geen gedeeltelijke rijen).
  nep.zet([
    tokenRegel, pmaxFoutRegel,
    { naam: "pmax-nov-503", past: (v) => /FROM performance_max_placement_view/.test(gaql(v)) && /BETWEEN '2026-11-01'/.test(gaql(v)), antwoord: { status: 503, json: { error: { code: 503, status: "UNAVAILABLE", message: "backend" } } } },
    { naam: "pmax-rest", past: (v) => /FROM performance_max_placement_view/.test(gaql(v)), antwoord: { json: [{ results: [pmaxRij("app-z", "3")] }] } },
  ]);
  const { result: deels, failures } = await withFetchFailures(() => getPmaxPlacementViewByMonth(CRED, "1112223334", "2026-10-01", "2026-12-10"));
  await nep.wachtTotStil();
  check("D8 een mislukte maand: de getter noteert een ophaalfout en geeft geen gedeeltelijke rijen", deels.length === 0 && failures.some((f) => f.source === "getPmaxPlacementViewByMonth"), JSON.stringify({ deels, failures }));

  // Zelftest: de nep-API weigert de oude vraag met de fout van Google.
  nep.zet([tokenRegel, pmaxFoutRegel]);
  const oud = await withFetchFailures(async () => {
    const r = await fetch("https://googleads.googleapis.com/v23/customers/1112223334/googleAds:searchStream", { method: "POST", body: JSON.stringify({ query: "SELECT performance_max_placement_view.placement, segments.month, metrics.impressions FROM performance_max_placement_view WHERE segments.date BETWEEN '2026-01-01' AND '2026-01-31'" }) });
    return { status: r.status, tekst: await r.text() };
  });
  await nep.wachtTotStil();
  check("D8 (zelftest) de nep-API weigert segments.month op de PMax-view zoals Google", oud.result.status === 400 && /PROHIBITED_SEGMENT_IN_SELECT_OR_WHERE_CLAUSE/.test(oud.result.tekst), JSON.stringify(oud.result));

  // De zuivere hulpjes.
  check("D8 vensters: schrikkeljaar en jaarwissel", JSON.stringify(pmaxPlaatsingVensters("2023-12-20", "2024-02-29").map((v) => [v.van, v.tot])) === JSON.stringify([["2023-12-20", "2023-12-31"], ["2024-01-01", "2024-01-31"], ["2024-02-01", "2024-02-29"]]));
  const camp = [
    { campaignType: "PERFORMANCE_MAX", date: "2025-05-01", impressions: 10, cost: 1 },
    { campaignType: "PERFORMANCE_MAX", date: "2025-06-01", impressions: 0, cost: 0 },
    { campaignType: "SEARCH", date: "2025-07-01", impressions: 99, cost: 9 },
    { campaignType: "PERFORMANCE_MAX", date: "2026-02-01", impressions: 0, cost: 2 },
  ];
  check("D8 alleen maanden met PMax-vertoningen of -kosten", pmaxMaandenVoorPlaatsingen(camp, "2024-12-01", "2024-12-01", "2026-12-10").join() === "2025-05,2026-02");
  check("D8 maanden vóór de historie van de run zijn onbekend en gaan mee", pmaxMaandenVoorPlaatsingen(camp, "2025-06-01", "2025-03-01", "2026-12-10").join() === "2025-03,2025-04,2025-05,2026-02");
  check("D8 de orchestrator geeft de PMax-maanden mee uit de campagnemaanden van dezelfde run", /getPmaxPlacementViewByMonth\(credentials, customerId, detailVan, endDate,\s*pmaxMaandenVoorPlaatsingen\(c, historieVan, detailVan, endDate\)\)/.test(readFileSync("lib/sync/orchestrator.ts", "utf8")));
  const orch = readFileSync("lib/sync/orchestrator.ts", "utf8");
  check("D2 de sync schrijft de maand van de rij (niet startDate) en vervangt per venster", /syncDataset\("ads_video_placements", \(\) => vervangVenster\("ads_video_placements"/.test(orch) && /month: p\.month \?\? inventarisMaand\(endDate\)/.test(orch));

  // ── D3: PMax-zoekcategorieën ook voor een gestopte campagne met vertoningen ──
  nep.zet([
    { naam: "token", past: (v) => v.url.includes("oauth2"), antwoord: { json: { access_token: "at", expires_in: 3600, token_type: "Bearer" } } },
    { naam: "pmax-lijst", past: (v) => /SELECT campaign\.id, campaign\.name FROM campaign\b/.test(gaql(v)), antwoord: { json: [{ results: [{ campaign: { id: "77", name: "PMax gestopt" } }] }] } },
    { naam: "insight", past: (v) => /FROM campaign_search_term_insight/.test(gaql(v)), antwoord: { json: [{ results: [{ campaignSearchTermInsight: { categoryLabel: "stoelen" }, metrics: { impressions: "9", clicks: "1" } }] }] } },
  ]);
  const cats = await getPmaxSearchCategoriesByMonth(CRED, "1112223334", "2024-12-01", "2026-12-10");
  await nep.wachtTotStil();
  const lijst = nep.verzoeken.map(gaql).find((q) => /SELECT campaign\.id, campaign\.name FROM campaign\b/.test(q)) ?? "";
  check("D3 de campagnelijst vraagt PMax met vertoningen in de maanden, zonder status", !/campaign\.status/.test(lijst) && /metrics\.impressions > 0/.test(lijst) && /segments\.date BETWEEN/.test(lijst), lijst);
  check("D3 de gestopte campagne krijgt zijn categorieën", cats.length > 0 && cats.every((c) => c.campaignName === "PMax gestopt"), JSON.stringify(cats));
}

// ── D4: het detail met een eigen stand ──
{
  const eind = "2026-12-10";
  const doel = historieStart(eind);
  const kort = { start: "2026-11-01", volledig: false, reden: "gewone nacht" };
  const stand = { volledigOp: "2026-12-09T08:20:00Z", laatsteMislukt: false, historieVan: doel };
  const h = planHistorie({ maand: kort, eind, stand }, "historieVan");
  const d = planHistorie({ maand: kort, eind, stand }, "detailVan");
  check("D4 de historie is compleet: geen inhaalvraag voor account en campagne", !h.inhalen && h.start === "2026-11-01");
  check("D4 het detail heeft nog geen stand: die nacht 24 maanden", d.inhalen && d.start === doel, JSON.stringify(d));
  check("D4 met detailVan: het detail ook kort", !planHistorie({ maand: kort, eind, stand: { ...stand, detailVan: doel } }, "detailVan").inhalen);
  check("D4 DETAIL_GETTERS en HISTORIE_GETTERS overlappen niet, en het detail zit in de maandlaag", DETAIL_GETTERS.every((g) => !HISTORIE_GETTERS.includes(g) && MAANDVENSTER_GETTERS.includes(g)));
  check("D4 de zoektermen horen niet bij het detail (bewaarregel van 2 maanden)", !DETAIL_GETTERS.some((g) => /SearchTerm/i.test(g)) && !DETAIL_DATASETS.includes("ads_search_terms_monthly"));
  check("D4 de detaildatasets: o.a. zoekwoorden, regio's, videoplaatsingen, landen", ["ads_keyword_performance_monthly", "ads_region_monthly", "ads_video_placements", "ads_country_monthly", "ads_campaign_impression_share"].every((x) => DETAIL_DATASETS.includes(x)), DETAIL_DATASETS.join(","));
}

// ── D5: conversieacties op een detailnacht ──
check("D5 inhalen: het hele venster, ook met een opgeslagen maand", conversieVenster("2024-12-01", "2026-12-10", "2026-12-01", true).vanaf === "2024-12-01");
check("D5 zonder inhalen: de naloop zoals voorheen", conversieVenster("2024-12-01", "2026-12-10", "2026-12-01").vanaf === "2026-10-01");

main().then(() => {
  console.log(`\n${passed} geslaagd, ${failed} gefaald`);
  if (failed > 0) process.exit(1);
}).catch((e) => { console.error(e); process.exit(1); });
