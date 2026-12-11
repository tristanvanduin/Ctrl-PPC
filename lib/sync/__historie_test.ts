// Test: 24 maanden historie voor de maandreeksen per account en campagne, en het eenmalig inhalen
// (lib/sync/wekelijkse-laag.ts, planHistorie; besluit eigenaar 10 december 2026, vragenlijst vraag 14).
// Geen netwerk: de Google-antwoorden komen uit de nep-API (lib/sync/__nep_api.ts), de database is FakeSupabase.
// Draaien: tsx --tsconfig ./tsconfig.json lib/sync/__historie_test.ts
//
//   H1  puur: historieStart, planHistorie, de stand (historieVan), historieNa
//   H2  syncClient, een klant met 14 maanden opgeslagen (de stand van vóór deze bouw): de eerstvolgende gewone nacht
//       vraagt precies de drie historievragen over 24 maanden, de rest blijft kort, 0 operaties extra; de nacht erna
//       niet meer; de beschikbaarheid zegt 24 maanden
//   H3  een mislukte inhaalvraag: geen historie genoteerd, de maandlaag niet vers, de volgende nacht opnieuw
//   H4  een klant met al 24 maanden: geen inhaalvraag
//   H5  het quotum: 26 klanten die tegelijk inhalen, blijven onder de Explorer-grens (2.880 per dag)
//   H6  de producttoets kijkt naar het venster van de productvraag: een ENABLED Shopping-campagne met alleen kosten 24
//       maanden terug geeft op de inhaalnacht en de weekdag geen "ophalen mislukt" (review historie, punt 1)
//   H7  de accountlijst wordt uitgevouwen over de campagnes van 14 maanden, ook op een 24-maandennacht (punt 4)
//   H8  de beschikbaarheid: een jong account vanaf zijn eigen begin, een mislukte historievraag laat hem staan (punt 3)
//
// Elke regel van H2-H4 faalt met de historie teruggedraaid (de drie getters weer op maandStart): dan vraagt geen
// enkele vraag historieStart.

import { FakeSupabase } from "../decision/__fake_supabase";
import { installeerNepFetch, maakCheck, uitsluitingenStand, wisKanaalEnv, type NepRegel, type NepVerzoek } from "./__nep_api";
import { readFileSync } from "node:fs";
import { syncClient, historieNa, type DatasetResult } from "./orchestrator";
import {
  historieStart, planHistorie, laagStandUitRuns, weekdagVanKlant, dagIndex, MAANDLAAG, HISTORIE_DATASETS, HISTORIE_GETTERS, HISTORIE_MAANDEN,
  vanafMaand, historieBeschikbaarheid,
  type MaandBesluit,
} from "./wekelijkse-laag";
import { maandagVanWeek } from "../api/google-weekvensters";
import { GOOGLE_DAGQUOTA, OPERATIES_PER_NACHTSYNC } from "../tenancy/google-accountkeuze-tekst";

const { check, uitslag } = maakCheck();
const DAG = 86_400_000;

// ── H1 ──────────────────────────────────────────────────────────────────────

{
  check("H1 historieStart: 24 volle maanden terug plus de lopende", historieStart("2026-12-10") === "2024-12-01" && historieStart("2027-01-01") === "2025-01-01" && historieStart("2026-02-28") === "2024-02-01");
  check("H1 januari 2027: het hele vorige jaar (2026) en het jaar ervoor zitten erin", historieStart("2027-01-15") <= "2025-01-01");
  const kort: MaandBesluit = { start: "2026-11-01", volledig: false, reden: "lopende en vorige maand" };
  const vol: MaandBesluit = { start: "2025-10-01", volledig: true, reden: "weekdag" };
  const eind = "2026-12-10";
  const zonder = planHistorie({ maand: kort, eind, stand: { volledigOp: "2026-12-09T08:20:00Z", laatsteMislukt: false } });
  check("H1 gewone nacht zonder historie: inhalen vanaf 2024-12-01", zonder.inhalen && zonder.historie && zonder.start === "2024-12-01", JSON.stringify(zonder));
  check("H1 gewone nacht zonder stand: inhalen", planHistorie({ maand: kort, eind, stand: null }).inhalen);
  const met = planHistorie({ maand: kort, eind, stand: { volledigOp: "x", laatsteMislukt: false, historieVan: "2024-12-01" } });
  check("H1 gewone nacht met historie: het korte venster", !met.inhalen && !met.historie && met.start === "2026-11-01", JSON.stringify(met));
  check("H1 een maand later blijft de oude historie genoeg (het doel schuift mee naar voren)",
    !planHistorie({ maand: { ...kort, start: "2026-12-01" }, eind: "2027-01-10", stand: { volledigOp: "x", laatsteMislukt: false, historieVan: "2024-12-01" } }).inhalen);
  const teKort = planHistorie({ maand: kort, eind, stand: { volledigOp: "x", laatsteMislukt: false, historieVan: "2025-10-01" } });
  check("H1 historie korter dan het doel: inhalen", teKort.inhalen && teKort.start === "2024-12-01" && /vanaf 2025-10-01/.test(teKort.reden));
  const volPlan = planHistorie({ maand: vol, eind, stand: { volledigOp: "x", laatsteMislukt: false, historieVan: "2024-12-01" } });
  check("H1 volle maandlaag: altijd 24 maanden (ook met historie, zodat een andere conversieselectie ook het oude deel herrekent)",
    volPlan.historie && !volPlan.inhalen && volPlan.start === "2024-12-01" && /weekdag; 24 maanden/.test(volPlan.reden), JSON.stringify(volPlan));

  // De stand: het vroegste begin over de gelezen runs; een run zonder historie wist hem niet.
  const runs = [
    { started_at: "2026-12-11T08:20:00Z", dataset_results: [{ name: MAANDLAAG, success: true, laag: { soort: "maand", volledigOp: "2026-12-05T08:20:00Z", reden: "kort" } }] },
    { started_at: "2026-12-10T08:20:00Z", dataset_results: [{ name: MAANDLAAG, success: true, laag: { soort: "maand", volledigOp: "2026-12-05T08:20:00Z", reden: "kort", historieVan: "2024-12-01" } }] },
    { started_at: "2026-12-09T08:20:00Z", dataset_results: [{ name: MAANDLAAG, success: true, laag: { soort: "maand", volledigOp: "2026-12-05T08:20:00Z", reden: "kort", historieVan: "kapot" } }] },
  ];
  check("H1 de stand neemt historieVan uit een oudere run als de nieuwste hem niet noemt", laagStandUitRuns(runs).get(MAANDLAAG)?.historieVan === "2024-12-01", JSON.stringify(laagStandUitRuns(runs).get(MAANDLAAG)));
  check("H1 zonder historie in de runs: geen historieVan", laagStandUitRuns(runs.slice(0, 1)).get(MAANDLAAG)?.historieVan === undefined);

  const ok = (namen: readonly string[], mis: string[] = []): DatasetResult[] => namen.map((name) => ({ name, rows: 1, success: !mis.includes(name) }));
  const besluit = { start: "2024-12-01", historie: true, inhalen: true, reden: "inhalen" };
  check("H1 historieNa: alle drie geslaagd, dan het begin", historieNa(ok(HISTORIE_DATASETS), { besluit, doel: "2024-12-01", vorige: null }) === "2024-12-01");
  check("H1 historieNa: één mislukt, dan de vorige waarde (null)", historieNa(ok(HISTORIE_DATASETS, ["ads_campaign_monthly"]), { besluit, doel: "2024-12-01", vorige: null }) === null);
  check("H1 historieNa: één ontbreekt, dan de vorige waarde", historieNa(ok(["ads_account_monthly", "ads_account_weekly"]), { besluit, doel: "2024-12-01", vorige: "2024-11-01" }) === "2024-11-01");
  check("H1 historieNa: een kort venster noteert niets nieuws", historieNa(ok(HISTORIE_DATASETS), { besluit: { start: "2026-11-01", historie: false, inhalen: false, reden: "" }, doel: "2024-12-01", vorige: "2024-12-01" }) === "2024-12-01");
  check("H1 historieNa: het vroegste begin blijft staan", historieNa(ok(HISTORIE_DATASETS), { besluit: { ...besluit, start: "2025-01-01" }, doel: "2025-01-01", vorige: "2024-12-01" }) === "2024-12-01");

  // vanafMaand en historieBeschikbaarheid (review historie, punten 1, 3 en 4).
  const rijen = [{ date: "2024-12-01" }, { date: "2025-09-01" }, { date: "2025-10-01" }, { date: "2026-11-01" }];
  check("H1 vanafMaand: op maand, ook als het venster midden in een maand begint",
    JSON.stringify(vanafMaand(rijen, "2025-10-15").map((x) => x.date)) === JSON.stringify(["2025-10-01", "2026-11-01"]) && vanafMaand(rijen, "2024-12-01").length === 4);
  check("H1 historieBeschikbaarheid: de oudste maand die kwam, en de volle maanden tot de maand van eind",
    JSON.stringify(historieBeschikbaarheid(["2024-12-01", "2026-12-01", "2025-06-01"], "2026-12-10")) === JSON.stringify({ earliest_month: "2024-12-01", months_available: 24 }));
  check("H1 historieBeschikbaarheid: een jong account telt vanaf zijn eigen begin",
    JSON.stringify(historieBeschikbaarheid(["2026-03-01", "2026-12-01"], "2026-12-10")) === JSON.stringify({ earliest_month: "2026-03-01", months_available: 9 }));
  check("H1 historieBeschikbaarheid: weken worden maanden, nooit meer dan 24", historieBeschikbaarheid(["2024-11-25"], "2026-12-10").earliest_month === "2024-11-01" && historieBeschikbaarheid(["2024-11-25"], "2026-12-10").months_available === 24);
  check("H1 historieBeschikbaarheid: zonder rijen alleen 0 maanden (de oudste maand blijft staan)", JSON.stringify(historieBeschikbaarheid([], "2026-12-10")) === JSON.stringify({ months_available: 0 }));

  // De drie getters met historieVan in de orchestrator zijn precies HISTORIE_GETTERS, en de lijsten horen bij elkaar.
  const orch = readFileSync("lib/sync/orchestrator.ts", "utf8");
  const metHistorie = [...new Set([...orch.matchAll(/\b(get[A-Za-z]+)\(credentials, customerId, (?:historieVan|maandagVanWeek\(historieVan\))/g)].map((m) => m[1]))].sort();
  check("H1 HISTORIE_GETTERS is precies de lijst getters die historieVan vragen", JSON.stringify(metHistorie) === JSON.stringify([...HISTORIE_GETTERS].sort()), metHistorie.join(","));
  check("H1 zoektermen, zoekwoorden, producten en de dagtabellen vragen geen historieVan",
    !/(getSearchTermsByMonth|getWastefulSearchTermsByMonth|getKeywordPerformanceByMonth|getProductPerformanceByMonth|getCampaignImpressionShareByMonth)\(credentials, customerId, historieVan/.test(orch));
}

// ── H2-H4: syncClient tegen de nep-API ──────────────────────────────────────

const TOKEN = "https://oauth2.googleapis.com/token";
function gaql(v: NepVerzoek): string {
  try { return String((JSON.parse(v.body) as { query?: string }).query ?? "").replace(/\s+/g, " "); } catch { return ""; }
}
const isStroom = (v: NepVerzoek) => v.url.includes("googleAds:searchStream");
const van = (q: string) => /segments\.date BETWEEN '(\d{4}-\d{2}-\d{2})'/.exec(q)?.[1] ?? "";
const isAccountMaand = (q: string) => /FROM customer\b/.test(q) && /segments\.month/.test(q) && /customer\.currency_code/.test(q);
const isAccountWeek = (q: string) => /FROM customer\b/.test(q) && /segments\.week/.test(q);
const isCampagneMaand = (q: string) => /FROM campaign\b/.test(q) && /segments\.month/.test(q) && /campaign\.advertising_channel_type/.test(q)
  && /ORDER BY metrics\.cost_micros DESC/.test(q) && !/impression_share/.test(q) && !/conversion_action/.test(q);
/** Een vraag met een datumbereik dat op of vóór `doel` begint. */
const lang = (q: string, doel: string) => van(q) !== "" && van(q) <= doel;
const isHistorieVraag = (q: string) => isAccountMaand(q) || isAccountWeek(q) || isCampagneMaand(q);
const isZoekterm = (q: string) => /FROM search_term_view/.test(q);

/** De maanden van `start` t/m de maand van `eind` ("YYYY-MM-01"). */
function maanden(start: string, eind: string): string[] {
  const uit: string[] = [];
  const d = new Date(`${start.slice(0, 7)}-01T00:00:00Z`);
  while (d.toISOString().slice(0, 7) <= eind.slice(0, 7)) { uit.push(d.toISOString().slice(0, 10)); d.setUTCMonth(d.getUTCMonth() + 1); }
  return uit;
}

interface NachtOpties {
  campagneFout?: boolean;
  volledig?: boolean;
  /** Twee campagnes met kosten ALLEEN in de oudste maand van een 24-maandenvraag: een ENABLED Shopping en een PAUSED Search. */
  oud?: boolean;
  /** Een accountlijst met uitsluitingen (ACCOUNT_LEVEL_NEGATIVE_KEYWORDS), gekoppeld aan het account. */
  accountlijst?: boolean;
  /** Een jong account: account- en campagnemaanden pas vanaf deze maand. */
  vanaf?: string;
}

function regels(opties: NachtOpties = {}): NepRegel[] {
  const eindVan = (q: string) => /AND '(\d{4}-\d{2}-\d{2})'/.exec(q)?.[1] ?? "";
  const stroom = (naam: string, past: (q: string) => boolean, results: (q: string) => unknown[]): NepRegel =>
    ({ naam, past: (v) => isStroom(v) && past(gaql(v)), antwoord: (v) => ({ json: [{ results: results(gaql(v)) }] }) });
  const metrics = { impressions: "100", clicks: "10", costMicros: "20000000", conversions: 2, conversionsValue: 40 };
  const vanafJong = (lijst: string[]) => (opties.vanaf ? lijst.filter((m) => m >= opties.vanaf!) : lijst);
  const oudeCampagnes = (q: string) => opties.oud && lang(q, historieStart(eindVan(q)))
    ? [
      { campaign: { id: "2", name: "Oud Shopping", status: "ENABLED", advertisingChannelType: "SHOPPING" }, segments: { month: van(q) }, metrics },
      { campaign: { id: "3", name: "Oud Search", status: "PAUSED", advertisingChannelType: "SEARCH" }, segments: { month: van(q) }, metrics },
    ]
    : [];
  return [
    { naam: "token", past: (v) => v.url === TOKEN, antwoord: { json: { access_token: "at", expires_in: 3600, token_type: "Bearer" } } },
    ...(opties.accountlijst ? [
      stroom("accountlijst", (q) => /FROM shared_criterion/.test(q), () => [{ sharedSet: { id: "9", name: "Merk uit", type: "ACCOUNT_LEVEL_NEGATIVE_KEYWORDS" }, sharedCriterion: { keyword: { text: "gratis", matchType: "BROAD" } } }]),
      stroom("accountlijst-koppeling", (q) => /FROM customer_negative_criterion/.test(q), () => [{ customerNegativeCriterion: { type: "NEGATIVE_KEYWORD_LIST", negativeKeywordList: { sharedSet: "customers/5556667778/sharedSets/9" } } }]),
    ] : []),
    // De accountmaanden: één rij per maand van het gevraagde venster (een leeg antwoord terwijl er maanden staan,
    // telt als mislukt: lib/sync/leeg-antwoord.ts).
    stroom("accountmaanden", isAccountMaand, (q) => vanafJong(maanden(van(q), eindVan(q))).map((month) => ({ customer: { currencyCode: "EUR" }, segments: { month }, metrics }))),
    stroom("accountweken", isAccountWeek, (q) => [{ segments: { week: maandagVanWeek(van(q)) }, metrics }]),
    opties.campagneFout
      ? { naam: "campagnefout", past: (v) => isStroom(v) && isCampagneMaand(gaql(v)), antwoord: { status: 500, json: { error: { code: 500, status: "INTERNAL", message: "kapot" } } } }
      : stroom("campagnemaanden", isCampagneMaand, (q) => [
        ...vanafJong(maanden(van(q), eindVan(q))).map((month) => ({ campaign: { id: "1", name: "Search", status: "ENABLED", advertisingChannelType: "SEARCH" }, segments: { month }, metrics })),
        ...oudeCampagnes(q),
      ]),
    stroom("rest", () => true, () => []),
  ];
}

const K = "gads-5556667778";
const W = weekdagVanKlant(K);
/** Een gewone nacht (niet de weekdag van K) in de week van 7 december 2026, 08:20 UTC. */
function gewoneNacht(plus: number): Date {
  const basis = Date.UTC(2026, 11, 7, 8, 20);
  let t = basis + plus * DAG;
  while (dagIndex(new Date(t)) === W) t += DAG;
  return new Date(t);
}

async function nacht(sb: FakeSupabase, nep: ReturnType<typeof installeerNepFetch>, nu: Date, opties: NachtOpties = {}) {
  await nep.wachtTotStil();
  nep.zet(regels(opties));
  const res = await syncClient({
    supabase: sb as never,
    credentials: { clientId: "a", clientSecret: "b", refreshToken: `rt-historie-${nu.getTime()}-${JSON.stringify(opties)}`, developerToken: "d" },
    clientId: K, customerId: "5556667778", syncType: "scheduled", nu, ...(opties.volledig ? { volledig: true } : {}),
  });
  await nep.wachtTotStil();
  return { res, vragen: nep.verzoeken.filter(isStroom).map(gaql), onbekend: nep.onbekend.length };
}
const r = (res: { datasetResults: DatasetResult[] }, naam: string) => res.datasetResults.find((d) => d.name === naam);

/** Zet de stand terug naar die van vóór deze bouw: geen historieVan in de opgeslagen runs. */
function zonderHistorie(sb: FakeSupabase): void {
  for (const run of sb.tables.sync_runs ?? []) {
    for (const d of (run.dataset_results as Array<{ laag?: Record<string, unknown> }> | undefined) ?? []) if (d.laag) delete d.laag.historieVan;
  }
}

async function keten(): Promise<void> {
  wisKanaalEnv();
  const nep = installeerNepFetch([]);

  // ── H2: 14 maanden opgeslagen, de stand van vóór deze bouw ──
  {
    const sb = new FakeSupabase({ upsertOpSleutel: true });
    sb.faalOp("google_dag_stand", "Could not find the table 'public.google_dag_stand' in the schema cache");
    const d0 = gewoneNacht(0);
    // Nacht 0 (de stand opbouwen) met het volle venster, daarna de historie uit de stand halen: zo staat een klant er
    // na de deploy voor (sync_runs zonder historieVan, maandlaag vers, de tabel vanaf oktober 2025).
    const n0 = await nacht(sb, nep, d0);
    zonderHistorie(sb);
    sb.tables.ads_account_monthly_legacy = (sb.tables.ads_account_monthly_legacy ?? []).filter((x) => String(x.month) >= "2025-10-01");
    sb.tables.ads_campaign_monthly_legacy = (sb.tables.ads_campaign_monthly_legacy ?? []).filter((x) => String(x.month) >= "2025-10-01");
    check("H2 voorwaarde: 14 maanden opgeslagen (oktober 2025 t/m november 2026) plus de lopende", (sb.tables.ads_account_monthly_legacy ?? []).length === 15, String((sb.tables.ads_account_monthly_legacy ?? []).length));
    check("H2 voorwaarde: nacht 0 vroeg alles zonder onbekend verzoek", n0.onbekend === 0);

    const d1 = gewoneNacht(1);
    const eind = d1.toISOString().slice(0, 10);
    const doel = historieStart(eind);
    const n1 = await nacht(sb, nep, d1);
    const historie = n1.vragen.filter((q) => lang(q, doel));
    check("H2 nacht 1: precies drie vragen over 24 maanden: accountmaanden, accountweken, campagnemaanden",
      historie.length === 3 && historie.filter(isAccountMaand).length === 1 && historie.filter(isAccountWeek).length === 1 && historie.filter(isCampagneMaand).length === 1,
      JSON.stringify(historie.map((q) => q.slice(0, 120))));
    check("H2 nacht 1: de maandvragen vanaf de 1e, de weekvraag vanaf de maandag van die week",
      historie.filter((q) => !isAccountWeek(q)).every((q) => van(q) === doel) && van(historie.find(isAccountWeek) ?? "") === maandagVanWeek(doel), doel);
    check("H2 nacht 1: de maandlaag zelf blijft kort (gewone nacht)", r(n1.res, MAANDLAAG)?.laag?.venster?.volledig === false && n1.res.dateRangeStart > "2026-01-01", n1.res.dateRangeStart);
    check("H2 nacht 1: de zoektermen en alle andere vragen met een datumbereik blijven op het korte venster",
      n1.vragen.filter((q) => van(q) && !isHistorieVraag(q) && !/segments\.hour|asset_group_asset|group_placement_view|detail_placement_view|performance_max_placement_view|campaign_search_term_insight|segments\.conversion_action/.test(q)).every((q) => van(q) >= n1.res.dateRangeStart)
        && n1.vragen.filter(isZoekterm).every((q) => van(q) === n1.res.dateRangeStart),
      JSON.stringify(n1.vragen.filter((q) => van(q) && van(q) < n1.res.dateRangeStart && !isHistorieVraag(q)).map((q) => q.slice(0, 100))));
    const n2Ref = n1.vragen.length;
    check("H2 nacht 1: de maandreeksen staan nu 24 maanden terug", (sb.tables.ads_account_monthly_legacy ?? []).some((x) => x.month === doel)
      && (sb.tables.ads_campaign_monthly_legacy ?? []).some((x) => x.month === doel) && (sb.tables.ads_account_monthly_legacy ?? []).length === HISTORIE_MAANDEN + 1,
      String((sb.tables.ads_account_monthly_legacy ?? []).length));
    check("H2 nacht 1: de historie genoteerd op de rij van de maandlaag", r(n1.res, MAANDLAAG)?.laag?.historieVan === doel, JSON.stringify(r(n1.res, MAANDLAAG)?.laag));
    const dim = (naam: string) => (sb.tables.ads_dimension_availability ?? []).find((x) => x.dimension === naam);
    check("H2 nacht 1: de beschikbaarheid van account en campagne zegt 24 maanden vanaf het begin",
      dim("account")?.earliest_month === doel && dim("account")?.months_available === HISTORIE_MAANDEN && dim("campaign")?.earliest_month === doel && dim("campaign")?.months_available === HISTORIE_MAANDEN,
      JSON.stringify([dim("account"), dim("campaign")]));

    const d2 = gewoneNacht(2);
    const n2 = await nacht(sb, nep, d2);
    check("H2 nacht 2: geen 24-maandenvraag meer", !n2.vragen.some((q) => lang(q, historieStart(d2.toISOString().slice(0, 10)))), JSON.stringify(n2.vragen.filter((q) => van(q) !== "" && van(q) < "2026-01-01").map((q) => q.slice(0, 100))));
    check("H2 nacht 2: de historievragen op het korte venster", n2.vragen.filter(isHistorieVraag).length === 3 && n2.vragen.filter((q) => isAccountMaand(q) || isCampagneMaand(q)).every((q) => van(q) === n2.res.dateRangeStart), JSON.stringify(n2.vragen.filter(isHistorieVraag).map((q) => [q.slice(0, 60), van(q)])) + n2.res.dateRangeStart);
    check("H2 nacht 2: de historie blijft genoteerd", r(n2.res, MAANDLAAG)?.laag?.historieVan === doel);
    check("H2 nacht 2: de oude maanden blijven staan (upsert, niet vervangen)", (sb.tables.ads_account_monthly_legacy ?? []).some((x) => x.month === doel) && (sb.tables.ads_campaign_monthly_legacy ?? []).some((x) => x.month === doel));
    check("H5 inhalen kost 0 operaties extra: nacht 1 (inhalen) evenveel verzoeken als nacht 2 (gewoon)", n2Ref === n2.vragen.length, `${n2Ref} tegen ${n2.vragen.length}`);
    check("H2 geen verzoek zonder regel", n1.onbekend === 0 && n2.onbekend === 0);

    // De volle maandlaag (de weekdag van K): 24 maanden voor de drie, de rest het venster van de maandlaag.
    let wd = Date.UTC(2026, 11, 14, 8, 20);
    while (dagIndex(new Date(wd)) !== W) wd += DAG;
    const n3 = await nacht(sb, nep, new Date(wd));
    const doel3 = historieStart(new Date(wd).toISOString().slice(0, 10));
    // Sinds 11 december 2026 vraagt ook het detail (DETAIL_GETTERS) op de weekdag 24 maanden; de zoektermen niet.
    check("H2 weekdag: de drie historievragen over 24 maanden, de zoektermen over 14",
      r(n3.res, MAANDLAAG)?.laag?.venster?.volledig === true && n3.vragen.filter((q) => lang(q, doel3) && isHistorieVraag(q)).length === 3 && n3.vragen.filter(isZoekterm).every((q) => van(q) === n3.res.dateRangeStart && van(q) > doel3),
      JSON.stringify(n3.vragen.filter((q) => lang(q, doel3)).map((q) => q.slice(0, 80))));
    // De beschikbaarheid is eerlijk (11 december 2026): een momentopname of de wijzigingsgeschiedenis krijgt geen
    // "13 maanden vanaf startDate" meer, een maandtabel de maanden die echt kwamen.
    const dimW = (naam: string) => (sb.tables.ads_dimension_availability ?? []).find((x) => x.dimension === naam);
    check("H2b weekdag: campagne-instellingen en wijzigingen zonder maandreeks (geen 13 maanden)",
      !!dimW("campaign_metadata") && !!dimW("change_history") && dimW("campaign_metadata")?.months_available == null && dimW("campaign_metadata")?.earliest_month == null && dimW("change_history")?.months_available == null,
      JSON.stringify([dimW("campaign_metadata"), dimW("change_history")]));
  }

  // ── H3: de inhaalvraag mislukt ──
  //   a. Google weigert de campagnevraag (500): de getter gooit, de hele run faalt (zoals vóór deze bouw), de stand
  //      verandert niet, de volgende nacht vraagt opnieuw 24 maanden.
  //   b. Het schrijven van de campagnemaanden faalt: de run is partial, de maandlaag niet vers, geen historie genoteerd,
  //      en de volgende nacht (volle maandlaag wegens "mislukt") vraagt opnieuw 24 maanden.
  {
    const sb = new FakeSupabase({ upsertOpSleutel: true });
    sb.faalOp("google_dag_stand", "Could not find the table 'public.google_dag_stand' in the schema cache");
    await nacht(sb, nep, gewoneNacht(0));
    zonderHistorie(sb);
    const stand0 = laagStandUitRuns((sb.tables.sync_runs ?? []) as never).get(MAANDLAAG);
    const d1 = gewoneNacht(1);
    const n1 = await nacht(sb, nep, d1, { campagneFout: true });
    check("H3a Google weigert de inhaalvraag: de run faalt en de drie vragen gingen over 24 maanden",
      n1.res.status === "failed" && n1.vragen.filter((q) => lang(q, historieStart(d1.toISOString().slice(0, 10)))).filter(isHistorieVraag).length === 3, n1.res.status);
    const stand1 = laagStandUitRuns([...((sb.tables.sync_runs ?? []) as Array<{ started_at?: unknown }>)].sort((x, y) => String(y.started_at).localeCompare(String(x.started_at))) as never).get(MAANDLAAG);
    check("H3a de stand is onveranderd: geen historie, maandlaag niet vers", !stand1?.historieVan && stand1?.volledigOp === stand0?.volledigOp, JSON.stringify([stand0, stand1]));
    const d2 = gewoneNacht(2);
    const n2 = await nacht(sb, nep, d2);
    const doel2 = historieStart(d2.toISOString().slice(0, 10));
    check("H3a de nacht erna: opnieuw de drie vragen over 24 maanden, nu genoteerd",
      n2.vragen.filter((q) => lang(q, doel2)).filter(isHistorieVraag).length === 3 && r(n2.res, MAANDLAAG)?.laag?.historieVan === doel2, JSON.stringify(r(n2.res, MAANDLAAG)?.laag));
  }
  {
    const sb = new FakeSupabase({ upsertOpSleutel: true });
    sb.faalOp("google_dag_stand", "Could not find the table 'public.google_dag_stand' in the schema cache");
    await nacht(sb, nep, gewoneNacht(0));
    zonderHistorie(sb);
    const vers0 = laagStandUitRuns([...((sb.tables.sync_runs ?? []) as Array<{ started_at?: unknown }>)].sort((x, y) => String(y.started_at).localeCompare(String(x.started_at))) as never).get(MAANDLAAG)?.volledigOp;
    sb.faalOp("ads_campaign_monthly_legacy", "schrijven mislukt");
    const d1 = gewoneNacht(1);
    const n1 = await nacht(sb, nep, d1);
    check("H3b het schrijven van de campagnemaanden faalt: dataset mislukt na een 24-maandenvraag",
      r(n1.res, "ads_campaign_monthly")?.success === false && n1.vragen.filter((q) => lang(q, historieStart(d1.toISOString().slice(0, 10)))).filter(isHistorieVraag).length === 3, JSON.stringify(r(n1.res, "ads_campaign_monthly")));
    check("H3b geen historie genoteerd", (r(n1.res, MAANDLAAG)?.laag?.historieVan ?? null) === null, JSON.stringify(r(n1.res, MAANDLAAG)?.laag));
    check("H3b de maandlaag niet vers (de datum van de vorige volle ophaal) en de dataset genoemd",
      r(n1.res, MAANDLAAG)?.laag?.volledigOp === vers0 && (r(n1.res, MAANDLAAG)?.laag?.mislukt ?? []).includes("ads_campaign_monthly"), JSON.stringify(r(n1.res, MAANDLAAG)?.laag));
    delete sb.fouten.ads_campaign_monthly_legacy;
    const d2 = gewoneNacht(2);
    const n2 = await nacht(sb, nep, d2);
    const doel2 = historieStart(d2.toISOString().slice(0, 10));
    check("H3b de nacht erna: opnieuw de drie vragen over 24 maanden, en genoteerd",
      n2.vragen.filter((q) => lang(q, doel2)).filter(isHistorieVraag).length === 3 && r(n2.res, MAANDLAAG)?.laag?.historieVan === doel2, JSON.stringify(r(n2.res, MAANDLAAG)?.laag));
  }

  // ── H4: al 24 maanden ──
  {
    const sb = new FakeSupabase({ upsertOpSleutel: true });
    sb.faalOp("google_dag_stand", "Could not find the table 'public.google_dag_stand' in the schema cache");
    const n0 = await nacht(sb, nep, gewoneNacht(0));
    check("H4 voorwaarde: de eerste sync (geen stand, volledig) haalt de historie meteen mee", typeof r(n0.res, MAANDLAAG)?.laag?.historieVan === "string");
    const d1 = gewoneNacht(1);
    const n1 = await nacht(sb, nep, d1);
    check("H4 een klant met 24 maanden: geen inhaalvraag", !n1.vragen.some((q) => lang(q, historieStart(d1.toISOString().slice(0, 10)))) && n1.vragen.filter(isHistorieVraag).length === 3);
    // De handmatige "alles"-sync (de knop van de platformbeheerder) vraagt de historie ook.
    const n2 = await nacht(sb, nep, gewoneNacht(2), { volledig: true });
    check("H4 handmatig alles: de drie vragen over 24 maanden", n2.vragen.filter((q) => lang(q, historieStart(gewoneNacht(2).toISOString().slice(0, 10)))).filter(isHistorieVraag).length === 3);
  }

  // ── H6: de producttoets ziet het venster van de productvraag, niet de 24 maanden (review historie, punt 1) ──
  //   Een ENABLED Shopping-campagne met kosten alleen 24 maanden terug, en geen productrijen: op de inhaalnacht en op
  //   de weekdag geen "ophalen mislukt" (en geen peilvraag), want de productvraag kijkt niet zo ver terug.
  {
    const sb = new FakeSupabase({ upsertOpSleutel: true });
    sb.faalOp("google_dag_stand", "Could not find the table 'public.google_dag_stand' in the schema cache");
    await nacht(sb, nep, gewoneNacht(0));
    zonderHistorie(sb);
    const d1 = gewoneNacht(1);
    const n1 = await nacht(sb, nep, d1, { oud: true });
    const peil = (vragen: string[]) => vragen.filter((q) => /FROM shopping_performance_view/.test(q) && !/segments\.product_item_id/.test(q)).length;
    check("H6 voorwaarde: de inhaalnacht vroeg 24 maanden en kreeg de oude Shopping-campagne",
      r(n1.res, MAANDLAAG)?.laag?.historieVan === historieStart(d1.toISOString().slice(0, 10)) && (sb.tables.ads_campaign_monthly_legacy ?? []).some((x) => x.campaign_name === "Oud Shopping"),
      JSON.stringify(r(n1.res, MAANDLAAG)?.laag));
    check("H6 inhaalnacht: beide productdatasets geslaagd, geen peilvraag",
      r(n1.res, "ads_product_performance_monthly")?.success === true && r(n1.res, "google_ads_product_performance")?.success === true && peil(n1.vragen) === 0,
      JSON.stringify([r(n1.res, "ads_product_performance_monthly"), r(n1.res, "google_ads_product_performance"), peil(n1.vragen)]));
    let wd = Date.UTC(2026, 11, 14, 8, 20);
    while (dagIndex(new Date(wd)) !== W) wd += DAG;
    const n2 = await nacht(sb, nep, new Date(wd), { oud: true });
    // Sinds 11 december 2026 vraagt de productvraag op de weekdag ook 24 maanden (het detail, DETAIL_GETTERS), dus de toets
    // ziet nu terecht de oude Shopping-campagne: zelfde venster als de vraag. De nep geeft geen productrijen, dus "leeg
    // terwijl er kosten waren" met de peilvraag, precies zoals bij een korte nacht met een recente campagne.
    const doelWd = historieStart(new Date(wd).toISOString().slice(0, 10));
    const productVragen = n2.vragen.filter((q) => /FROM shopping_performance_view/.test(q) && /segments\.product_item_id/.test(q));
    check("H6 weekdag: de productvraag en de producttoets kijken even ver terug (24 maanden)",
      r(n2.res, MAANDLAAG)?.laag?.venster?.volledig === true && productVragen.length > 0 && productVragen.every((q) => van(q) === doelWd)
        && r(n2.res, "ads_product_performance_monthly")?.success === false && peil(n2.vragen) === 1,
      JSON.stringify([r(n2.res, "ads_product_performance_monthly"), peil(n2.vragen), productVragen.map(van)]));
  }

  // ── H7: de accountlijst wordt uitgevouwen over de campagnes van 14 maanden, ook op een 24-maandennacht (punt 4) ──
  {
    const sb = new FakeSupabase({ upsertOpSleutel: true });
    sb.faalOp("google_dag_stand", "Could not find the table 'public.google_dag_stand' in the schema cache");
    const n = await nacht(sb, nep, gewoneNacht(0), { oud: true, accountlijst: true, volledig: true });
    const namen = [...new Set(uitsluitingenStand(sb).map((x) => String(x.campaign_name)))].sort();
    check("H7 voorwaarde: de nacht vroeg 24 maanden en schreef de uitsluitingen", r(n.res, "ads_negative_keywords")?.success === true && namen.length > 0,
      JSON.stringify([r(n.res, "ads_negative_keywords"), namen]));
    check("H7 de accountlijst geldt voor de campagne uit het venster, niet voor de gepauzeerde van 24 maanden terug",
      namen.includes("Search") && !namen.includes("Oud Search") && !namen.includes("Oud Shopping"), namen.join(","));
  }

  // ── H8: de beschikbaarheid na een historievraag (punt 3) ──
  //   a. Een jong account: de oudste maand die kwam, niet het begin van de vraag.
  {
    const sb = new FakeSupabase({ upsertOpSleutel: true });
    sb.faalOp("google_dag_stand", "Could not find the table 'public.google_dag_stand' in the schema cache");
    const d0 = gewoneNacht(0);
    await nacht(sb, nep, d0, { vanaf: "2026-03-01" });
    const dim = (naam: string) => (sb.tables.ads_dimension_availability ?? []).find((x) => x.dimension === naam);
    const verwacht = (Number(d0.toISOString().slice(0, 4)) - 2026) * 12 + Number(d0.toISOString().slice(5, 7)) - 3;
    check("H8a jong account: vanaf maart 2026, zoveel maanden als er zijn",
      dim("account")?.earliest_month === "2026-03-01" && dim("account")?.months_available === verwacht && dim("campaign")?.earliest_month === "2026-03-01" && dim("campaign")?.months_available === verwacht,
      JSON.stringify([dim("account"), dim("campaign"), verwacht]));
  }
  //   b. Een historievraag die mislukt, laat de kolommen van de vorige ophaal staan.
  {
    const sb = new FakeSupabase({ upsertOpSleutel: true });
    sb.faalOp("google_dag_stand", "Could not find the table 'public.google_dag_stand' in the schema cache");
    await nacht(sb, nep, gewoneNacht(0));
    zonderHistorie(sb);
    const dim = (naam: string) => (sb.tables.ads_dimension_availability ?? []).find((x) => x.dimension === naam);
    const voor = { earliest_month: dim("campaign")?.earliest_month, months_available: dim("campaign")?.months_available };
    sb.faalOp("ads_campaign_monthly_legacy", "schrijven mislukt");
    const n1 = await nacht(sb, nep, gewoneNacht(1));
    check("H8b voorwaarde: de campagnemaanden mislukten op de inhaalnacht", r(n1.res, "ads_campaign_monthly")?.success === false);
    check("H8b de beschikbaarheid van de campagnes blijft die van de vorige ophaal (niet 0 maanden vanaf het begin van de vraag)",
      typeof voor.earliest_month === "string" && Number(voor.months_available ?? 0) > 0 && dim("campaign")?.earliest_month === voor.earliest_month && dim("campaign")?.months_available === voor.months_available && dim("campaign")?.is_available === false,
      JSON.stringify([voor, dim("campaign")]));
    delete sb.fouten.ads_campaign_monthly_legacy;
  }

  // ── H5: het quotum als alle 26 Google-klanten tegelijk inhalen ──
  {
    // 0 extra per klant (H2: evenveel verzoeken), dus de nacht kost wat hij al kostte: 26 x het plafond per nachtsync.
    check("H5 26 klanten die tegelijk inhalen: onder de Explorer-grens", 26 * OPERATIES_PER_NACHTSYNC < GOOGLE_DAGQUOTA, `${26 * OPERATIES_PER_NACHTSYNC} tegen ${GOOGLE_DAGQUOTA}`);
  }
}

keten().then(() => {
  const { passed, failed } = uitslag();
  console.log(`\nhistorie: ${passed} geslaagd, ${failed} gefaald`);
  process.exit(failed > 0 ? 1 : 0);
}).catch((e) => { console.error(e); process.exit(1); });
