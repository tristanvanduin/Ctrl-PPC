// Het uurschema per maand en de benodigde tabellen van de maandanalyse (jury maandrun 12 december 2026, punten 9 en h).
//
// "De uurschemaregel ('geen venster binnen 2026-11') spreekt zichzelf tegen. De volledigheidscontrole toetst die tabel
// niet, en meldt toch 0 gaten." Het uurschema stond als één totaal over het hele venster (period_start 14 maanden terug,
// period_end vandaag), dus vond de maandanalyse nooit een uurschema binnen de focusmaand. Dat lag aan onze uitvraag: de
// resource campaign levert segments.day_of_week en segments.hour ook naast segments.month. Elke regel hieronder met een
// U-nummer faalt op de code van vóór 16 december 2026.
//
//   U1  de vraag selecteert segments.month (naast dag en uur, FROM campaign) en de rij draagt zijn maand
//   U2  de nep-API weigert een verboden combinatie (uur naast vertoningsaandeel) en laat onze vraag door
//   U3  de orchestrator vraagt het uurschema met een eigen stand (uurschemaVan) en schrijft per maand
//   U4  schrijfUurschema: het hele venster vervangt alles (ook het oude totaal), een kort venster alleen zijn maanden
//   U5  de stand: noteerLaag noteert uurschemaVan, laagStandUitRuns leest hem, planHistorie haalt in zonder
//   U6  VERWACHT kent het uurschema; een oud totaal is een gat, maanden tot het begin zijn volledig
//   U7  de maandanalyse leest elke tabel die ze eist (BENODIGD.monthly) met een lezer die de route AANROEPT; de rest
//       staat met reden in MAAND_LEEST_NIET (review 16 december 2026: alleen een .from in de importketen was een loze toets)
//   U8  een geweigerde uurschemavraag (queryError) maakt de run niet partial; een storing wel (review 16 december 2026)
//
// Alleen de nep-API (lib/sync/__nep_api.ts) en een nep-Supabase, geen netwerk. Bedragen en namen verzonnen.
// Draaien: tsx --tsconfig ./tsconfig.json lib/sync/__uurschema_maand_test.ts

import { readFileSync, existsSync, statSync, mkdtempSync, mkdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, dirname, resolve } from "node:path";
import { installeerNepFetch, wisKanaalEnv, type NepVerzoek } from "./__nep_api";
import { getAdSchedulePerformance, uurschemaVraag } from "../api/google-ads";
import { withFetchFailures } from "../api/fetch-failures";
import { planHistorie, historieStart, laagStandUitRuns, uurschemaPeriodeEinde, UURSCHEMA_GETTER, DETAIL_GETTERS } from "./wekelijkse-laag";
import { noteerLaag, schrijfUurschema, syncClient, runStatusUit, isVraagWeigering, MAANDVENSTER_GETTERS, UURSCHEMA_STAND_DATASETS, DETAIL_DATASETS, VRAAGWEIGERING_BUITEN_STATUS, type SyncResult } from "./orchestrator";
import { VERWACHT, BENODIGD, MAAND_LEEST_NIET, AFGESLOTEN, ZOEKTERMEN_VORIG_JAAR, beoordeelDataset, type VolledigheidInvoer } from "./volledigheid";
import { FakeSupabase } from "../decision/__fake_supabase";

let passed = 0, failed = 0;
function check(label: string, cond: boolean, detail = ""): void {
  if (cond) passed += 1;
  else { failed += 1; console.error(`  FAIL  ${label}  ${detail}`); }
}

const gaql = (v: NepVerzoek) => { try { return String((JSON.parse(v.body) as { query?: string }).query ?? "").replace(/\s+/g, " "); } catch { return ""; } };
const CRED = { clientId: "a", clientSecret: "b", refreshToken: "rt-uurschema", developerToken: "d" };

/**
 * Wat de nep-API als Google weigert. Niet live nagekeken (deze bouw doet geen live vragen); de regels volgen wat Google
 * per uur niet levert: het vertoningsaandeel is in Google Ads niet per uur te segmenteren, en een vraag met twee
 * datumsegmenten naast het uur (segments.week en segments.month) is geen maandvraag meer. De fout heeft de vorm van de
 * echte (zie de PMax-fout in lib/sync/__datavolledig_sync_test.ts).
 */
function verbodenMetUur(q: string): string | null {
  if (!/segments\.hour/.test(q)) return null;
  if (/metrics\.\w*impression_share/.test(q)) return "PROHIBITED_METRIC_IN_SELECT_OR_WHERE_CLAUSE";
  if (/segments\.week/.test(q) && /segments\.month/.test(q)) return "PROHIBITED_SEGMENT_WITH_METRIC_IN_SELECT_OR_WHERE_CLAUSE";
  if (!/FROM campaign\b/.test(q)) return "PROHIBITED_SEGMENT_IN_SELECT_OR_WHERE_CLAUSE";
  return null;
}
const weigering = (code: string) => ({ status: 400, json: { error: { code: 400, status: "INVALID_ARGUMENT", message: "Request contains an invalid argument.", details: [{ errors: [{ errorCode: { queryError: code }, message: "Cannot select the following segment or metric together with segments.hour." }] }] } } });

async function main(): Promise<void> {
  const nep = installeerNepFetch([]);
  const tokenRegel = { naam: "token", past: (v: NepVerzoek) => v.url.includes("oauth2"), antwoord: { json: { access_token: "at", expires_in: 3600, token_type: "Bearer" } } };
  const verbodenRegel = { naam: "verboden", past: (v: NepVerzoek) => verbodenMetUur(gaql(v)) !== null, antwoord: (v: NepVerzoek) => weigering(verbodenMetUur(gaql(v))!) };
  nep.zet([
    tokenRegel,
    verbodenRegel,
    { naam: "uurschema", past: (v) => /segments\.hour/.test(gaql(v)), antwoord: { json: [{ results: [
      { campaign: { id: "11", name: "Zoeken merk" }, segments: { month: "2026-11-01", dayOfWeek: "MONDAY", hour: 9 }, metrics: { impressions: "120", clicks: "8", costMicros: "4500000", conversions: 1, conversionsValue: 50 } },
      { campaign: { id: "11", name: "Zoeken merk" }, segments: { month: "2026-10-01", dayOfWeek: "MONDAY", hour: 9 }, metrics: { impressions: "90", clicks: "5", costMicros: "3000000", conversions: 0, conversionsValue: 0 } },
      { campaign: { id: "12", name: "Shopping alles" }, segments: { month: "2026-11-01", dayOfWeek: "SUNDAY", hour: 21 }, metrics: { impressions: "400", clicks: "20", costMicros: "9000000", conversions: 2, conversionsValue: 300 } },
    ] }] } },
  ]);

  // ── U1: per maand ──
  const rijen = await getAdSchedulePerformance(CRED, "1112223334", "2024-12-01", "2026-12-15");
  await nep.wachtTotStil();
  const vragen = nep.verzoeken.map(gaql).filter((q) => /segments\.hour/.test(q));
  const q = vragen[0] ?? "";
  check("U1 één vraag (één operatie), zoals voorheen", vragen.length === 1, vragen.join(" | "));
  check("U1 de vraag: FROM campaign met segments.month, segments.day_of_week en segments.hour", /FROM campaign\b/.test(q) && /segments\.month/.test(q) && /segments\.day_of_week/.test(q) && /segments\.hour/.test(q), q);
  check("U1 de vraag: het hele venster en alleen rijen met vertoningen", q.includes("BETWEEN '2024-12-01' AND '2026-12-15'") && /metrics\.impressions > 0/.test(q), q);
  check("U1 elke rij draagt de maand van Google", rijen.length === 3 && rijen.map((r) => r.month).sort().join() === "2026-10-01,2026-11-01,2026-11-01", JSON.stringify(rijen));
  check("U1 de bedragen uit micros en getallen uit tekst", rijen.find((r) => r.campaignId === "12")?.cost === 9 && rijen.find((r) => r.campaignId === "12")?.impressions === 400, JSON.stringify(rijen));
  check("U1 de exporteerde vraag is de vraag die de getter stelt", uurschemaVraag("2024-12-01", "2026-12-15").replace(/\s+/g, " ").trim() === q.trim(), q);

  // ── U2: de nep-API weigert een verboden combinatie, onze vraag niet ──
  check("U2 onze vraag valt onder geen enkele weigering van de nep-API", verbodenMetUur(q) === null, q);
  check("U2 geen vertoningsaandeel en geen tweede datumsegment in de vraag", !/impression_share/.test(q) && !/segments\.(week|date)\b(?!\s+BETWEEN)/.test(q.replace(/WHERE.*$/, "")), q);
  nep.zet([tokenRegel, verbodenRegel]);
  const verboden = await withFetchFailures(async () => {
    const r = await fetch("https://googleads.googleapis.com/v23/customers/1112223334/googleAds:searchStream", { method: "POST", body: JSON.stringify({ query: "SELECT campaign.id, segments.month, segments.hour, metrics.search_impression_share FROM campaign WHERE segments.date BETWEEN '2026-11-01' AND '2026-11-30'" }) });
    return { status: r.status, tekst: await r.text() };
  });
  await nep.wachtTotStil();
  check("U2 (zelftest) de nep-API weigert uur naast vertoningsaandeel zoals Google", verboden.result.status === 400 && /PROHIBITED_METRIC_IN_SELECT_OR_WHERE_CLAUSE/.test(verboden.result.tekst), JSON.stringify(verboden.result));
  // Weigert Google onze vraag toch: een ophaalfout (de dataset faalt, de oude rijen blijven), geen lege geslaagde lijst.
  nep.zet([tokenRegel, { naam: "alles-weigeren", past: (v) => /segments\.hour/.test(gaql(v)), antwoord: weigering("PROHIBITED_SEGMENT_IN_SELECT_OR_WHERE_CLAUSE") }]);
  const geweigerd = await withFetchFailures(() => getAdSchedulePerformance(CRED, "1112223334", "2026-11-01", "2026-11-30"));
  await nep.wachtTotStil();
  check("U2 een weigering van Google: ophaalfout op de getter, geen rijen", geweigerd.result.length === 0 && geweigerd.failures.some((f) => f.source === UURSCHEMA_GETTER), JSON.stringify(geweigerd));

  // ── U3: de orchestrator ──
  const orch = readFileSync("lib/sync/orchestrator.ts", "utf8");
  check("U3 de getter vraagt het venster van de eigen stand (uurschemaVan), niet startDate", /getAdSchedulePerformance\(credentials, customerId, uurschemaVan, endDate\)/.test(orch) && !/getAdSchedulePerformance\(credentials, customerId, startDate/.test(orch));
  check("U3 de eigen stand komt uit planHistorie met de sleutel uurschemaVan", /planHistorie\(\{ maand: maandPlan, eind: endDate, stand: maandStand \}, "uurschemaVan"\)/.test(orch));
  check("U3 de sync schrijft period_start = de maand van de rij en period_end = het einde van die maand", /period_start: s\.month, period_end: uurschemaPeriodeEinde\(s\.month, endDate\)/.test(orch) && /schrijfUurschema\(supabase, clientId, uurschemaPlan\.historie,/.test(orch));
  check("U3 niet in het detail en niet in de maandlaag: een weigering houdt alleen de eigen stand open",
    !DETAIL_GETTERS.includes(UURSCHEMA_GETTER) && !MAANDVENSTER_GETTERS.includes(UURSCHEMA_GETTER) && !DETAIL_DATASETS.includes("ads_ad_schedule_performance") && UURSCHEMA_STAND_DATASETS.includes("ads_ad_schedule_performance"));
  check("U3 period_end: de laatste dag, of de einddatum in de lopende maand", uurschemaPeriodeEinde("2026-11-01", "2026-12-15") === "2026-11-30" && uurschemaPeriodeEinde("2026-12-01", "2026-12-15") === "2026-12-15" && uurschemaPeriodeEinde("2024-02-01", "2026-12-15") === "2024-02-29");

  // ── U4: schrijven ──
  const oudTotaal = Array.from({ length: 5 }, (_, i) => ({ client_id: "k1", period_start: "2025-10-01", period_end: "2026-12-11", campaign_id: "11", day_of_week: "MONDAY", hour_of_day: i, cost: 10 }));
  const oktober = { client_id: "k1", period_start: "2026-10-01", period_end: "2026-10-31", campaign_id: "11", day_of_week: "MONDAY", hour_of_day: 9, cost: 3 };
  const ander = { client_id: "k2", period_start: "2026-11-01", period_end: "2026-11-30", campaign_id: "99", day_of_week: "MONDAY", hour_of_day: 9, cost: 1 };
  const nieuwNov = { client_id: "k1", period_start: "2026-11-01", period_end: "2026-11-30", campaign_id: "11", day_of_week: "MONDAY", hour_of_day: 9, cost: 4.5 };
  const sbHeel = new FakeSupabase();
  sbHeel.seed("ads_ad_schedule_performance", [...oudTotaal, oktober, ander]);
  await schrijfUurschema(sbHeel as never, "k1", true, [nieuwNov]);
  const heel = sbHeel.tables.ads_ad_schedule_performance ?? [];
  check("U4 het hele venster: het oude totaal en de oude maanden van de klant weg, de andere klant blijft", heel.filter((r) => r.client_id === "k1").length === 1 && heel.some((r) => r.client_id === "k2"), JSON.stringify(heel));
  const sbKort = new FakeSupabase();
  sbKort.seed("ads_ad_schedule_performance", [oktober, { ...nieuwNov, cost: 1 }]);
  await schrijfUurschema(sbKort as never, "k1", false, [nieuwNov]);
  const kort = sbKort.tables.ads_ad_schedule_performance ?? [];
  check("U4 een kort venster: alleen november vervangen, oktober blijft", kort.length === 2 && kort.some((r) => r.period_start === "2026-10-01") && kort.find((r) => r.period_start === "2026-11-01")?.cost === 4.5, JSON.stringify(kort));
  const sbLeeg = new FakeSupabase();
  sbLeeg.seed("ads_ad_schedule_performance", [oktober]);
  await schrijfUurschema(sbLeeg as never, "k1", true, []);
  check("U4 niets binnengekregen: niets aangeraakt", (sbLeeg.tables.ads_ad_schedule_performance ?? []).length === 1);

  // ── U5: de stand ──
  const eind = "2026-12-15";
  const doel = historieStart(eind);
  const kortPlan = { start: "2026-10-01", volledig: false, reden: "gewone nacht" };
  const standZonder = { volledigOp: "2026-12-14T01:07:00Z", laatsteMislukt: false, historieVan: doel, detailVan: doel };
  const p1 = planHistorie({ maand: kortPlan, eind, stand: standZonder }, "uurschemaVan");
  check("U5 historie en detail compleet, nog geen uurschema per maand: die nacht 24 maanden", p1.inhalen && p1.historie && p1.start === doel, JSON.stringify(p1));
  const p2 = planHistorie({ maand: kortPlan, eind, stand: { ...standZonder, uurschemaVan: doel } }, "uurschemaVan");
  check("U5 met uurschemaVan: het korte venster", !p2.inhalen && !p2.historie && p2.start === "2026-10-01", JSON.stringify(p2));
  const plan = new Proxy({}, { get: () => ({ ophalen: true, reden: "test", vorigeVolledigOp: null }) }) as never;
  const resultaten = (uurOk: boolean) => [
    { name: "ads_account_monthly", rows: 1, success: true },
    { name: "ads_ad_schedule_performance", rows: uurOk ? 3 : 0, success: uurOk, ...(uurOk ? {} : { error: "ophalen mislukt: getAdSchedulePerformance (400)" }) },
  ];
  const noteer = (r: ReturnType<typeof resultaten>, vorige: string | null) => {
    try {
      noteerLaag(r as never, plan, kortPlan, null, "s", "2026-12-15T01:07:00Z", eind, undefined, undefined, { besluit: p1, doel, vorige });
    } catch { /* de wekelijkse eenheden zonder plan: niet relevant voor de maandrij */ }
    return (r.find((x) => x.name === "ads_account_monthly") as { laag?: { uurschemaVan?: string | null } }).laag;
  };
  check("U5 geslaagd: uurschemaVan is het begin van de vraag", noteer(resultaten(true), null)?.uurschemaVan === doel);
  check("U5 mislukt: uurschemaVan blijft de vorige (null)", noteer(resultaten(false), null)?.uurschemaVan === null);
  const stand = laagStandUitRuns([
    { started_at: "2026-12-15T01:07:00Z", dataset_results: [{ name: "ads_account_monthly", success: true, laag: { soort: "maand", volledigOp: null, reden: "x", uurschemaVan: doel } }] },
  ]).get("ads_account_monthly");
  check("U5 laagStandUitRuns leest uurschemaVan", stand?.uurschemaVan === doel, JSON.stringify(stand));

  // ── U6: de volledigheid ──
  const v = VERWACHT.find((x) => x.tabel === "ads_ad_schedule_performance");
  check("U6 VERWACHT kent het uurschema per maand (24 maanden, eigen stand)", !!v && v.korrel === "maand" && v.diepte === 24 && v.stand === "uurschemaVan" && v.datumkolom === "period_end");
  check("U6 de maandanalyse eist het uurschema", BENODIGD.monthly.includes("ads_ad_schedule_performance"));
  if (v) {
    const basis: VolledigheidInvoer = {
      eind, accountStart: "2022-01-01", aanwezig: {}, dagStand: {},
      profiel: { pmax: false, video: false, shopping: true, checkout: false, regio: false, zoeken: true, zoektermen: true, vertoningsaandeel: true },
      laatsteOphaal: { ads_ad_schedule_performance: { success: true } }, historieVan: doel, detailVan: doel,
    };
    // Het patroon van 12 december: één totaal van 2025-10-01 t/m 2026-12-11 (period_end als datumkolom: alleen de 11e).
    const totaal = beoordeelDataset(v, { ...basis, aanwezig: { ads_ad_schedule_performance: { van: "2026-12-11", tot: "2026-12-11" } } });
    check("U6 alleen het oude totaal: een gat (inhalen loopt), niet volledig", totaal.uitkomst === "inhaal_loopt", JSON.stringify(totaal));
    const maanden = beoordeelDataset(v, { ...basis, uurschemaVan: doel, aanwezig: { ads_ad_schedule_performance: { van: "2024-12-31", tot: "2026-12-15" } } });
    check("U6 maanden van december 2024 t/m nu: volledig, gelezen als maanden", maanden.uitkomst === "volledig" && maanden.aanwezig.van === "2024-12-01" && maanden.aanwezig.tot === "2026-12-01", JSON.stringify(maanden));
    const zonderStand = beoordeelDataset(v, { ...basis, aanwezig: { ads_ad_schedule_performance: { van: "2026-10-31", tot: "2026-12-15" } } });
    check("U6 alleen recente maanden en geen uurschemaVan (detailVan telt niet): inhalen loopt", zonderStand.uitkomst === "inhaal_loopt", JSON.stringify(zonderStand));
    const jongerVraag = beoordeelDataset(v, { ...basis, uurschemaVan: doel, aanwezig: { ads_ad_schedule_performance: { van: "2025-06-30", tot: "2026-12-15" } } });
    check("U6 de vraag ging tot het doel terug en Google gaf pas vanaf juni 2025: geen gat", jongerVraag.uitkomst === "volledig", JSON.stringify(jongerVraag));
    const mislukt = beoordeelDataset(v, { ...basis, uurschemaVan: doel, laatsteOphaal: { ads_ad_schedule_performance: { success: false, error: "ophalen mislukt: getAdSchedulePerformance (400)" } }, aanwezig: { ads_ad_schedule_performance: { van: "2024-12-31", tot: "2026-12-15" } } });
    check("U6 een geweigerde vraag: mislukt", mislukt.uitkomst === "mislukt", JSON.stringify(mislukt));
  }

  // ── U8: een geweigerde uurschemavraag maakt de run niet partial (review 16 december 2026) ──
  await u8();

  // ── U7: de maandanalyse leest wat ze eist, en roept de lezer ook AAN (review 16 december 2026) ──
  // Telt alleen een .from("x") in code die vanaf de route BEREIKT wordt: de route zelf, en (vast punt) elke functie op het
  // hoogste niveau van een bestand in de importketen waarvan de naam in bereikte code als aanroep staat. Een lezer die
  // alleen geïmporteerd of geëxporteerd is, telt niet: de vorige U7 telde elke .from in de keten en slaagde zo op vijf
  // lezers die de route nooit aanriep.
  const MAANDROUTE = "app/api/analysis/monthly/route.ts";
  const gelezen = tabellenBereikt(process.cwd(), MAANDROUTE);
  const geeist = BENODIGD.monthly.filter((t) => t !== AFGESLOTEN && t !== ZOEKTERMEN_VORIG_JAAR);
  const ongelezen = geeist.filter((t) => !gelezen.has(t));
  check("U7 elke tabel die de maandanalyse eist, leest ze ook: een .from in code die vanaf de route aangeroepen wordt", ongelezen.length === 0, ongelezen.join(", "));
  check("U7 de tabellen die ze niet leest, staan met reden in MAAND_LEEST_NIET en niet in BENODIGD.monthly",
    Object.entries(MAAND_LEEST_NIET).every(([t, reden]) => reden.length > 20 && !BENODIGD.monthly.includes(t) && VERWACHT.some((x) => x.tabel === t)));
  // De ratel: sluit het maandonderdeel een lezer aan, dan faalt dit tot de tabel weer uit MAAND_LEEST_NIET is (en dus
  // weer in BENODIGD.monthly staat). Zo kan een tabel niet stil buiten de poort blijven nadat de analyse hem leest.
  check("U7 MAAND_LEEST_NIET bevat geen tabel die de route wel leest (aangesloten: haal hem uit de lijst)",
    Object.keys(MAAND_LEEST_NIET).every((t) => !gelezen.has(t)), Object.keys(MAAND_LEEST_NIET).filter((t) => gelezen.has(t)).join(", "));
  // Zelftest van de detector op een nep-keten: een lezer die de route aanroept telt (ook via een tweede functie), een lezer
  // die alleen geïmporteerd wordt niet, en een aanroep in commentaar ook niet.
  {
    const wortel = mkdtempSync(join(tmpdir(), "u7-"));
    mkdirSync(join(wortel, "lib"), { recursive: true });
    mkdirSync(join(wortel, "app"), { recursive: true });
    writeFileSync(join(wortel, "lib/lezers.ts"), [
      "export async function laadA(db: any) {",
      "  return db.from(\"tabel_a\").select(\"*\");",
      "}",
      "",
      "export async function laadB(db: any) {",
      "  return db.from(\"tabel_b\").select(\"*\");",
      "}",
      "",
      "export async function laadC(db: any) {",
      "  return db.from(\"tabel_c\").select(\"*\");",
      "}",
      "",
      "export async function samen(db: any) {",
      "  return laadC(db);",
      "}",
      "",
    ].join("\n"));
    writeFileSync(join(wortel, "app/route.ts"), [
      "import { laadA, laadB, samen } from \"../lib/lezers\";",
      "// laadB(db) wordt hier niet aangeroepen",
      "export async function POST(db: any) {",
      "  await laadA(db);",
      "  await samen(db);",
      "  void laadB;",
      "}",
      "",
    ].join("\n"));
    const nep = tabellenBereikt(wortel, "app/route.ts");
    check("U7 (zelftest) een aangeroepen lezer telt, ook via een tweede functie", nep.has("tabel_a") && nep.has("tabel_c"), [...nep].join(","));
    check("U7 (zelftest) een lezer die alleen geïmporteerd is (of in commentaar staat), telt niet", !nep.has("tabel_b"), [...nep].join(","));
    check("U7 (zelftest) de echte maandroute leest de kerntabellen", ["ads_account_monthly", "ads_campaign_monthly"].every((t) => gelezen.has(t)), [...gelezen].join(","));
  }
  // Lezers van punt 9 die de route nog niet aanroept. Drie daarvan staan als tabel in MAAND_LEEST_NIET (de ratel hierboven);
  // laadApparatenCampagne en laadFeedKoppeling lezen een tabel die de route al via een andere lezer leest, dus alleen een melding.
  const route = zonderCommentaarTs(readFileSync(MAANDROUTE, "utf8"));
  const open = ["laadVideoPlaatsingen", "laadRsaAssets", "laadApparatenCampagne", "laadFeedKoppeling", "laadCampagneDagen"].filter((f) => !new RegExp(`\\b${f}\\(`).test(route));
  if (open.length > 0) console.log(`  (nog aan te sluiten in de maandroute: ${open.join(", ")})`);
}

const zonderCommentaarTs = (code: string) => code.replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:"'`\\])\/\/.*$/gm, "$1");

/** Een run van syncClient tegen de nep-API waarin de uurschemavraag `antwoord` krijgt; de rest leeg. */
async function syncMetUurschema(antwoord: { status?: number; json: unknown } | null): Promise<SyncResult> {
  wisKanaalEnv();
  const nep = installeerNepFetch([]);
  const isStroom = (v: NepVerzoek) => v.url.includes("googleAds:searchStream");
  nep.zet([
    { naam: "token", past: (v: NepVerzoek) => v.url.includes("oauth2"), antwoord: { json: { access_token: "at", expires_in: 3600, token_type: "Bearer" } } },
    ...(antwoord ? [{ naam: "uurschema", past: (v: NepVerzoek) => isStroom(v) && /segments\.hour/.test(gaql(v)), antwoord }] : []),
    { naam: "rest", past: (v: NepVerzoek) => isStroom(v), antwoord: { json: [{ results: [] }] } },
  ]);
  const sb = new FakeSupabase({ upsertOpSleutel: true });
  sb.faalOp("google_dag_stand", "Could not find the table 'public.google_dag_stand' in the schema cache");
  const res = await syncClient({
    supabase: sb as never,
    credentials: { clientId: "a", clientSecret: "b", refreshToken: `rt-u8-${Math.random()}`, developerToken: "d" },
    clientId: "gads-5556667778", customerId: "5556667778", syncType: "scheduled", triggeredBy: "cron", nu: new Date("2026-12-14T01:07:00Z"),
  });
  await nep.wachtTotStil();
  return res;
}

async function u8(): Promise<void> {
  const basis = await syncMetUurschema(null);
  const weiger = await syncMetUurschema(weigering("PROHIBITED_SEGMENT_IN_SELECT_OR_WHERE_CLAUSE"));
  const storing = await syncMetUurschema({ status: 503, json: { error: { code: 503, status: "UNAVAILABLE", message: "backend" } } });
  const rij = (r: SyncResult) => r.datasetResults.find((d) => d.name === "ads_ad_schedule_performance");
  check("U8 (zelftest) zonder weigering slaagt de run en het uurschema", basis.status === "success" && rij(basis)?.success === true, `${basis.status} ${JSON.stringify(basis.datasetResults.filter((d) => !d.success))}`);
  check("U8 Google weigert de uurschemavraag: de dataset mislukt, met de queryError erbij", rij(weiger)?.success === false && /PROHIBITED_SEGMENT_IN_SELECT_OR_WHERE_CLAUSE/.test(rij(weiger)?.error ?? ""), JSON.stringify(rij(weiger)));
  check("U8 ... maar de run blijft success (analyseVensterBesluit wacht anders elke nacht op nachtsync_onvolledig)", weiger.status === "success" && Boolean(rij(weiger)?.buitenStatus), `${weiger.status} ${JSON.stringify(rij(weiger))}`);
  check("U8 ... en de foutsamenvatting en datasets_failed noemen hem wel", weiger.datasetsFailed === 1 && /ads_ad_schedule_performance/.test(weiger.errorSummary ?? ""), `${weiger.datasetsFailed} ${weiger.errorSummary}`);
  check("U8 ... en uurschemaVan wordt niet genoteerd (de eigen stand blijft open)", !weiger.datasetResults.some((d) => d.laag?.uurschemaVan), JSON.stringify(weiger.datasetResults.filter((d) => d.laag?.uurschemaVan).map((d) => d.name)));
  check("U8 een storing (503) op dezelfde vraag is geen weigering: de run is partial zoals altijd", storing.status === "partial" && !rij(storing)?.buitenStatus, `${storing.status} ${JSON.stringify(rij(storing))}`);
  check("U8 runStatusUit: een weigering op een andere dataset telt wel (alleen VRAAGWEIGERING_BUITEN_STATUS)",
    runStatusUit([{ name: "ads_account_monthly", rows: 1, success: true }, { name: "ads_keyword_performance_monthly", rows: 0, success: false, error: "ophalen mislukt: x (queryError.PROHIBITED_SEGMENT_IN_SELECT_OR_WHERE_CLAUSE: ...)" }]) === "partial"
      && VRAAGWEIGERING_BUITEN_STATUS.join() === "ads_ad_schedule_performance");
  check("U8 isVraagWeigering: alleen een queryError, niet een quotum-, toegangs- of netwerkfout",
    isVraagWeigering("ophalen mislukt: getAdSchedulePerformance (queryError.PROHIBITED_SEGMENT_IN_SELECT_OR_WHERE_CLAUSE: x)")
      && !isVraagWeigering("Google Ads API error (429): RESOURCE_EXHAUSTED quotaError.RESOURCE_EXHAUSTED") && !isVraagWeigering("authorizationError.USER_PERMISSION_DENIED") && !isVraagWeigering("fetch failed") && !isVraagWeigering(undefined));
  check("U8 alleen de weigering valt buiten de status: als alles anders ook mislukt, is de run failed", runStatusUit([{ name: "a", rows: 0, success: false, error: "x" }, { name: "ads_ad_schedule_performance", rows: 0, success: false, error: "queryError.X" }]) === "failed");
}

/**
 * De tabellen met een letterlijke .from("x") in code die vanaf `start` BEREIKT wordt. Bestanden: de importketen (zoals
 * lib/terugtest/__tijdregels_dekking_test.ts). Code: `start` helemaal, en daarna tot een vast punt elk blok op het hoogste
 * niveau (vanaf een regel die in kolom 0 met export, function, async, const of let begint, tot de volgende) waarvan de
 * naam als aanroep `naam(` in al bereikte code staat. Commentaar telt niet. Grof (namen zijn niet per bestand gescheiden),
 * maar het telt geen lezer die nergens aangeroepen wordt.
 */
function tabellenBereikt(wortel: string, start: string): Set<string> {
  const los = (spec: string, van: string): string | null => {
    let basis: string;
    if (spec.startsWith("@/")) basis = join(wortel, spec.slice(2));
    else if (spec.startsWith(".")) basis = resolve(dirname(van), spec);
    else return null;
    for (const k of [basis, `${basis}.ts`, `${basis}.tsx`, join(basis, "index.ts")]) if (existsSync(k) && statSync(k).isFile()) return k;
    return null;
  };
  const zonderCommentaar = (code: string) => code.replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:"'`\\])\/\/.*$/gm, "$1");
  const bezocht = new Set<string>();
  const startPad = join(wortel, start);
  const stapel = [startPad];
  const blokken: Array<{ naam: string; code: string }> = [];
  let bereikt = "";
  while (stapel.length > 0) {
    const f = stapel.pop()!;
    if (bezocht.has(f) || /\/__[^/]*$/.test(f)) continue;
    bezocht.add(f);
    const code = zonderCommentaar(readFileSync(f, "utf8"));
    for (const m of code.matchAll(/(?:from\s+|import\s*\(\s*|import\s+)["']([^"']+)["']/g)) {
      const doel = los(m[1], f);
      if (doel && !bezocht.has(doel)) stapel.push(doel);
    }
    if (f === startPad) { bereikt += code; continue; }
    const regels = code.split("\n");
    let huidig: { naam: string; code: string } | null = null;
    for (const r of regels) {
      const kop = /^(?:export\s+)?(?:default\s+)?(?:async\s+)?(?:function\*?\s+|const\s+|let\s+)([A-Za-z_$][\w$]*)/.exec(r);
      if (kop) { huidig = { naam: kop[1], code: "" }; blokken.push(huidig); }
      else if (/^\S/.test(r) && !/^[}\])]/.test(r)) huidig = null;
      if (huidig) huidig.code += `${r}\n`;
    }
  }
  const gedaan = new Set<number>();
  for (let veranderd = true; veranderd;) {
    veranderd = false;
    blokken.forEach((b, i) => {
      if (gedaan.has(i) || !new RegExp(`(^|[^\\w$.])${b.naam.replace(/\$/g, "\\$")}\\s*\\(`).test(bereikt)) return;
      gedaan.add(i);
      bereikt += b.code;
      veranderd = true;
    });
  }
  return new Set([...bereikt.matchAll(/\.from\(\s*["']([a-z_0-9]+)["']/g)].map((m) => m[1]));
}

main().then(() => {
  console.log(`\n${passed} geslaagd, ${failed} gefaald`);
  if (failed > 0) process.exit(1);
}).catch((e) => { console.error(e); process.exit(1); });
