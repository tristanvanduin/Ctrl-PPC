// Test: de wekelijkse laag en de maandlaag van de Google-sync (lib/sync/wekelijkse-laag.ts, stap 2 van het
// sync-advies, 10 december 2026). Geen netwerk: de Google-antwoorden komen uit de nep-API (lib/sync/__nep_api.ts),
// de database is FakeSupabase.
// Draaien: tsx --tsconfig ./tsconfig.json lib/sync/__wekelijkse_laag_test.ts
//
//   W1  de weekdag: stabiel, 0-6, gespreid over de accounts
//   W2  het plan vooraf: eerste, alles, mislukt, verouderd, weekdag, anders de poort
//   W3  de poort: vanaf de oudste ophaal min de tijdzonemarge; een wijziging maakt alleen de eenheden van die soort oud
//   W4  de stand uit sync_runs: met laag, van vóór de laag (startmoment), de nieuwste run voor mislukt en selectie
//   W5  het maandvenster: lopende en vorige maand met de conversievertraging; volledig bij weekdag, selectie, verouderd
//   W6  syncClient tegen de nep-API, vijf nachten na elkaar: wat er gevraagd wordt, wat er blijft staan, de stand
//   W7  het korte venster wist geen afgesloten maanden (vervangVenster, en de terugval van appendBatch)
//   W8  de lezers: de datastand en het feitenblad noemen per bron de datum
//
// Elke regel van W6 en W7 faalt met de laag teruggezet (nagegaan: `haalt` altijd true, vervangVenster als replaceBatch,
// appendBatch zonder kortVensterMaandKolom, noteerLaag weggelaten).

import { FakeSupabase } from "../decision/__fake_supabase";
import { installeerNepFetch, maakCheck, wisKanaalEnv, type NepRegel, type NepVerzoek } from "./__nep_api";
import { syncClient, appendBatch, type DatasetResult } from "./orchestrator";
import {
  weekdagVanKlant, dagIndex, planVooraf, poortVanaf, planNaPoort, laagStandUitRuns, planMaandvenster, conversieLagDagen, maandSelectie,
  bronStanden, bronStandTekst, WEKELIJKS_WIJZIGINGSSOORTEN, WEKELIJKSE_EENHEID_NAMEN, MAANDLAAG, TIJDZONE_MARGE_UUR, type LaagStand,
} from "./wekelijkse-laag";
import { laagstandVoorKlant } from "./datastand";
import { bouwFeitenblad } from "../analysis/maand-v3/feitenblad";
import { bronstatusRegel } from "../analysis/maand-v3/format";
import { vulVerwijzingenIn } from "../analysis/maand-v3/feit-render";

const { check, uitslag } = maakCheck();
const DAG = 86_400_000;

/** Een moment op dag-index `index` (0-6) in de week van 7 december 2026, om 08:20 UTC. */
function opIndex(index: number, week = 0): Date {
  const basis = Date.UTC(2026, 11, 7, 8, 20);
  const nu = basis + (((index - dagIndex(new Date(basis))) % 7) + 7) % 7 * DAG + week * 7 * DAG;
  return new Date(nu);
}

// ── W1 ──────────────────────────────────────────────────────────────────────

{
  const dagen = Array.from({ length: 29 }, (_, i) => weekdagVanKlant(`gads-${1000000000 + i * 7919}`));
  check("W1 de weekdag ligt in 0-6", dagen.every((d) => d >= 0 && d <= 6), JSON.stringify(dagen));
  check("W1 stabiel", weekdagVanKlant("gads-1") === weekdagVanKlant("gads-1"));
  const perDag = Array.from({ length: 7 }, (_, d) => dagen.filter((x) => x === d).length);
  check("W1 gespreid: elke dag hoogstens 9 van 29 accounts", Math.max(...perDag) <= 9, JSON.stringify(perDag));
  check("W1 dagIndex volgt de kalender (7 opeenvolgende dagen, 7 verschillende)", new Set(Array.from({ length: 7 }, (_, i) => dagIndex(new Date(Date.UTC(2026, 11, 7 + i, 8))))).size === 7);
}

// ── W2 en W3 ────────────────────────────────────────────────────────────────

const K = "gads-1112223334";
const W = weekdagVanKlant(K);
const gewoon = (week = 0, plus = 1) => opIndex((W + plus) % 7, week);
const stand = (op: string | null, mislukt = false): LaagStand => new Map(WEKELIJKSE_EENHEID_NAMEN.map((e) => [e, { volledigOp: op, laatsteMislukt: mislukt }]));
{
  const nu = gewoon();
  const gisteren = new Date(nu.getTime() - DAG).toISOString();
  check("W2 geen stand: alles 'eerste'", Object.values(planVooraf({ clientId: K, nu, volledig: false, stand: new Map() }).plan).every((b) => b.ophalen && b.reden === "eerste"));
  check("W2 volledig: alles 'alles', niets voor de poort", (() => { const p = planVooraf({ clientId: K, nu, volledig: true, stand: stand(gisteren) }); return p.teBeslissen.length === 0 && Object.values(p.plan).every((b) => b.reden === "alles"); })());
  check("W2 vorige poging mislukt: opnieuw", planVooraf({ clientId: K, nu, volledig: false, stand: stand(gisteren, true) }).plan.ads_negative_keywords.reden === "mislukt");
  check("W2 zeven dagen oud: verouderd", planVooraf({ clientId: K, nu, volledig: false, stand: stand(new Date(nu.getTime() - 7 * DAG).toISOString()) }).plan.ads_campaign_metadata.reden === "verouderd");
  const v = planVooraf({ clientId: K, nu, volledig: false, stand: stand(gisteren) });
  check("W2 gewone nacht met verse stand: alles naar de poort, niets opgehaald", v.teBeslissen.length === WEKELIJKSE_EENHEID_NAMEN.length && Object.values(v.plan).every((b) => !b.ophalen));
  const wd = opIndex(W);
  check("W2 de weekdag: alles opgehaald", Object.values(planVooraf({ clientId: K, nu: wd, volledig: false, stand: stand(new Date(wd.getTime() - DAG).toISOString()) }).plan).every((b) => b.ophalen && b.reden === "weekdag"));
  check("W2 de weekdag, maar vandaag al volledig (handmatig om 07:00): niet nog eens",
    Object.values(planVooraf({ clientId: K, nu: wd, volledig: false, stand: stand(new Date(wd.getTime() - 3_600_000).toISOString()) }).plan).every((b) => !b.ophalen));

  const vanaf = poortVanaf(v.plan, v.teBeslissen, nu);
  check("W3 de poort vraagt vanaf de oudste ophaal min 14 uur", vanaf === new Date(Date.parse(gisteren) - TIJDZONE_MARGE_UUR * 3_600_000).toISOString().slice(0, 19).replace("T", " "), String(vanaf));
  check("W3 niets te beslissen: geen poort", poortVanaf(v.plan, [], nu) === null);
  const ver = planVooraf({ clientId: K, nu, volledig: false, stand: stand(new Date(nu.getTime() - 6 * DAG).toISOString()) });
  check("W3 nooit verder terug dan change_status toestaat (89 dagen)", (poortVanaf(ver.plan, ver.teBeslissen, nu) ?? "") >= new Date(nu.getTime() - 89 * DAG).toISOString().slice(0, 10));
  const na = (soort: string, uurNa: number) => ({ soort, op: new Date(Date.parse(gisteren) + uurNa * 3_600_000).toISOString().slice(0, 19).replace("T", " ") });
  const p1 = planNaPoort(v.plan, v.teBeslissen, { signalen: [na("CAMPAIGN_CRITERION", 3)], afgekapt: false });
  check("W3 een uitsluiting gewijzigd: alleen de uitsluitingen", p1.ads_negative_keywords.ophalen && !p1.ads_campaign_metadata.ophalen && !p1.google_ads_ad_meta.ophalen && /CAMPAIGN_CRITERION/.test(p1.ads_negative_keywords.reden));
  const p2 = planNaPoort(v.plan, v.teBeslissen, { signalen: [na("CAMPAIGN", 3)], afgekapt: false });
  check("W3 een campagne gewijzigd: alles met campagnenamen, niet de conversieacties", p2.ads_campaign_metadata.ophalen && p2.ads_negative_keywords.ophalen && p2.google_ads_ad_meta.ophalen && p2.google_ads_image_assets.ophalen && !p2.ads_conversion_actions.ophalen);
  const p3 = planNaPoort(v.plan, v.teBeslissen, { signalen: [na("CAMPAIGN_BUDGET", -(TIJDZONE_MARGE_UUR + 2))], afgekapt: false });
  check("W3 een wijziging van vóór de vorige ophaal (buiten de marge): niets", !p3.ads_campaign_metadata.ophalen);
  check("W3 de poort faalde: alles wat change_status dekt opgehaald, met de reden", (() => { const p = planNaPoort(v.plan, v.teBeslissen, null, "500"); return p.ads_negative_keywords.ophalen && /poort mislukt/.test(p.ads_negative_keywords.reden) && !p.ads_conversion_actions.ophalen; })());
  check("W3 de poort op het plafond: alles opgehaald", planNaPoort(v.plan, v.teBeslissen, { signalen: [], afgekapt: true }).google_ads_image_assets.ophalen);
  check("W3 elke soort van de poort bestaat in de v23-enum (zie ook lib/api/__gaql_enums_test.ts)", WEKELIJKS_WIJZIGINGSSOORTEN.length === 10);
}

// ── W4 ──────────────────────────────────────────────────────────────────────

{
  const st = laagStandUitRuns([
    { started_at: "2026-12-09T08:20:00Z", dataset_results: [
      { name: "ads_negative_keywords", rows: 0, success: true, overgeslagen: "x", laag: { soort: "wekelijks", volledigOp: "2026-12-04T08:20:00Z", reden: "ongewijzigd" } },
      { name: "google_ads_ad_meta", rows: 0, success: false, laag: { soort: "wekelijks", volledigOp: "2026-12-04T08:20:00Z", reden: "weekdag" } },
      { name: MAANDLAAG, rows: 5, success: true, laag: { soort: "maand", volledigOp: "2026-12-04T08:20:00Z", reden: "kort", selectie: "a|" } },
    ] },
    { started_at: "2026-12-08T08:20:00Z", dataset_results: [{ name: "ads_campaign_metadata", rows: 4, success: true }, { name: "google_ads_ad_meta", rows: 3, success: true }] },
    { started_at: "2026-12-07T08:20:00Z", dataset_results: null },
  ]);
  check("W4 met laag: de datum uit de laag", st.get("ads_negative_keywords")?.volledigOp === "2026-12-04T08:20:00Z");
  check("W4 van vóór de laag: het startmoment van een geslaagde run", st.get("ads_campaign_metadata")?.volledigOp === "2026-12-08T08:20:00Z");
  check("W4 de nieuwste datum telt, de nieuwste run zegt of het mislukte", st.get("google_ads_ad_meta")?.volledigOp === "2026-12-08T08:20:00Z" && st.get("google_ads_ad_meta")?.laatsteMislukt === true);
  check("W4 de selectie van de maandlaag", st.get(MAANDLAAG)?.selectie === "a|");
  check("W4 een overgeslagen rij zonder laag telt niet als ophaal", laagStandUitRuns([{ started_at: "2026-12-09T08:20:00Z", dataset_results: [{ name: "x", rows: 0, success: true, overgeslagen: "x" }] }]).get("x")?.volledigOp === null);
}

// ── W5 ──────────────────────────────────────────────────────────────────────

{
  const nu = gewoon();
  const eind = nu.toISOString().slice(0, 10);
  const basis = { clientId: K, nu, volledigStart: "2025-10-01", eind, volledig: false, selectie: "s", lagDagen: 30 };
  const vers = { volledigOp: new Date(nu.getTime() - DAG).toISOString(), laatsteMislukt: false, selectie: "s" };
  const vorigeMaand = new Date(Date.UTC(nu.getUTCFullYear(), nu.getUTCMonth() - 1, 1)).toISOString().slice(0, 10);
  const kort = planMaandvenster({ ...basis, stand: vers });
  check("W5 gewone nacht, 30 dagen: vanaf de 1e van de vorige maand", !kort.volledig && kort.start === vorigeMaand, JSON.stringify(kort));
  const lang = planMaandvenster({ ...basis, stand: vers, lagDagen: 90 });
  const terug90 = new Date(Date.parse(`${eind}T00:00:00Z`) - 90 * DAG).toISOString().slice(0, 8) + "01";
  check("W5 conversievertraging 90 dagen: vanaf de maand van 90 dagen terug", lang.start === terug90 && lang.start < vorigeMaand, JSON.stringify(lang));
  check("W5 vertraging 3 dagen: toch de vorige maand", planMaandvenster({ ...basis, stand: vers, lagDagen: 3 }).start === vorigeMaand);
  check("W5 andere conversieselectie: het volle venster", planMaandvenster({ ...basis, stand: { ...vers, selectie: "t" } }).volledig);
  check("W5 geen stand: het volle venster", planMaandvenster({ ...basis, stand: null }).start === "2025-10-01");
  check("W5 de weekdag: het volle venster", planMaandvenster({ ...basis, nu: opIndex(W), stand: { ...vers, volledigOp: new Date(opIndex(W).getTime() - DAG).toISOString() } }).reden === "weekdag");
  check("W5 conversieLagDagen: leeg 30, 0 30, 45 45, 400 90", conversieLagDagen(null) === 30 && conversieLagDagen(0) === 30 && conversieLagDagen(45) === 45 && conversieLagDagen(400) === 90);
  check("W5 de selectie kent de checkoutindeling", maandSelectie("1,2", { a: "x" }) !== maandSelectie("1,2", null));
}

// ── W6: syncClient, vijf nachten ────────────────────────────────────────────

const TOKEN = "https://oauth2.googleapis.com/token";
function gaql(v: NepVerzoek): string {
  try { return String((JSON.parse(v.body) as { query?: string }).query ?? "").replace(/\s+/g, " "); } catch { return ""; }
}
const isStroom = (v: NepVerzoek) => v.url.includes("googleAds:searchStream");

/** Welke vraag hoort bij welke eenheid van de wekelijkse laag. */
const WEKELIJKS: Record<string, (q: string) => boolean> = {
  metadata: (q) => /FROM campaign\b/.test(q) && /campaign\.accessible_bidding_strategy/.test(q),
  advertenties: (q) => /FROM ad_group_ad\b/.test(q) && /final_urls/.test(q) && !/segments\./.test(q),
  afbeeldingen: (q) => /FROM ad_group_ad_asset_view/.test(q) && /MARKETING_IMAGE/.test(q),
  uitsluitingen: (q) => /FROM (ad_group_criterion|campaign_criterion)\b/.test(q) && /negative = TRUE/.test(q) || /FROM (shared_criterion|campaign_shared_set|customer_negative_criterion)\b/.test(q),
  conversielijst: (q) => /FROM conversion_action\b/.test(q),
};
const isPoort = (q: string) => /FROM change_status/.test(q);

interface Nacht { poort: { signalen: Array<[string, string]> } | "fout"; maandActies: string[] }

function regels(n: Nacht): NepRegel[] {
  const stroom = (naam: string, past: (q: string) => boolean, results: unknown[] | ((q: string) => unknown[])): NepRegel =>
    ({ naam, past: (v) => isStroom(v) && past(gaql(v)), antwoord: (v) => ({ json: [{ results: typeof results === "function" ? results(gaql(v)) : results }] }) });
  return [
    { naam: "token", past: (v) => v.url === TOKEN, antwoord: { json: { access_token: "at", expires_in: 3600, token_type: "Bearer" } } },
    n.poort === "fout"
      ? { naam: "poort", past: (v) => isStroom(v) && isPoort(gaql(v)), antwoord: { status: 500, json: { error: { code: 500, status: "INTERNAL", message: "kapot" } } } }
      : stroom("poort", isPoort, n.poort.signalen.map(([soort, op]) => ({ changeStatus: { resourceType: soort, lastChangeDateTime: op } }))),
    stroom("metadata", WEKELIJKS.metadata, [
      { campaign: { id: "1", name: "Search", advertisingChannelType: "SEARCH", biddingStrategyType: "MANUAL_CPC", servingStatus: "SERVING" }, campaignBudget: { amountMicros: "50000000", type: "STANDARD" } },
    ]),
    stroom("uitsluitingen-ag", (q) => /FROM ad_group_criterion/.test(q) && /negative = TRUE/.test(q), [
      { campaign: { name: "Search" }, adGroup: { name: "A" }, adGroupCriterion: { keyword: { text: "gratis", matchType: "BROAD" } } },
    ]),
    stroom("uitsluitingen-c", (q) => /FROM campaign_criterion/.test(q) && /negative = TRUE/.test(q), [
      { campaign: { name: "Search" }, campaignCriterion: { keyword: { text: "vacature", matchType: "PHRASE" } } },
    ]),
    stroom("conversielijst", WEKELIJKS.conversielijst, [
      { conversionAction: { id: "1", name: "Aankoop", status: "ENABLED", type: "WEBPAGE", category: "PURCHASE", primaryForGoal: true } },
      ...n.maandActies.filter((id) => id !== "1").map((id) => ({ conversionAction: { id, name: `Actie ${id}`, status: "ENABLED", type: "WEBPAGE", category: "LEAD", primaryForGoal: false } })),
    ]),
    stroom("conversiemaanden", (q) => /segments\.conversion_action\b/.test(q) && /FROM campaign\b/.test(q), n.maandActies.map((id) => ({
      campaign: { id: "1", name: "Search" }, segments: { month: "2026-11-01", conversionAction: `customers/1112223334/conversionActions/${id}`, conversionActionName: `Actie ${id}` },
      metrics: { conversions: 1, conversionsValue: 10, allConversions: 1, allConversionsValue: 10 },
    }))),
    stroom("pmax-netwerk", (q) => /FROM asset_group\b/.test(q) && /segments\.ad_network_type/.test(q), (q) => {
      const van = /segments\.date BETWEEN '(\d{4}-\d{2}-\d{2})'/.exec(q)?.[1] ?? "";
      return [{ campaign: { id: "9", name: "PMax" }, assetGroup: { id: "55", name: "Stoelen" }, segments: { month: `${van.slice(0, 7)}-01`, adNetworkType: "SEARCH" }, metrics: { impressions: "10", clicks: "1", costMicros: "1000000", conversions: 0, conversionsValue: 0 } }];
    }),
    stroom("rest", () => true, []),
  ];
}

async function nacht(sb: FakeSupabase, nep: ReturnType<typeof installeerNepFetch>, nu: Date, n: Nacht, extra: { volledig?: boolean } = {}) {
  await nep.wachtTotStil();
  nep.zet(regels(n));
  const res = await syncClient({
    supabase: sb as never,
    credentials: { clientId: "a", clientSecret: "b", refreshToken: `rt-laag-${nu.getTime()}-${JSON.stringify(n).length}-${extra.volledig ? 1 : 0}`, developerToken: "d" },
    clientId: K, customerId: "1112223334", syncType: "scheduled", nu, ...extra,
  });
  await nep.wachtTotStil();
  const vragen = nep.verzoeken.filter(isStroom).map(gaql);
  const welke = (naam: string) => vragen.filter(WEKELIJKS[naam]).length;
  return { res, vragen, welke, onbekend: nep.onbekend.length };
}
const r = (res: { datasetResults: DatasetResult[] }, naam: string) => res.datasetResults.find((d) => d.name === naam);
const gaqlTijd = (ms: number) => new Date(ms).toISOString().slice(0, 19).replace("T", " ");

async function keten(): Promise<void> {
  wisKanaalEnv();
  const nep = installeerNepFetch([]);
  const sb = new FakeSupabase({ upsertOpSleutel: true });
  sb.faalOp("google_dag_stand", "Could not find the table 'public.google_dag_stand' in the schema cache");
  // Een afgesloten maand in een maandtabel die tot nu toe per klant VERVANGEN werd (replaceBatch).
  const oudeMaand = { client_id: K, month: "2025-12-01", campaign_id: "9", campaign_name: "PMax", asset_group_id: "55", asset_group_name: "Stoelen", network_type: "SEARCH", impressions: 99, clicks: 9, cost: 9, conversions: 0, conversions_value: 0 };

  // Nacht 1: geen stand. Alles, het volle venster, geen poort.
  const d1 = gewoon(0, 1);
  const n1 = await nacht(sb, nep, d1, { poort: { signalen: [] }, maandActies: ["1"] });
  check("W6 nacht 1 geen verzoek zonder regel", n1.onbekend === 0);
  check("W6 nacht 1 (geen stand): alle wekelijkse vragen, geen poort", Object.keys(WEKELIJKS).every((k) => n1.welke(k) >= 1) && !n1.vragen.some(isPoort), JSON.stringify(Object.keys(WEKELIJKS).map((k) => n1.welke(k))));
  const volStart = n1.res.dateRangeStart;
  check("W6 nacht 1: de maandvragen over het volle venster", n1.vragen.filter((q) => /FROM keyword_view/.test(q)).every((q) => q.includes(`'${volStart}'`)), volStart);
  check("W6 nacht 1: de stand staat in dataset_results (volledig op het moment van de run)",
    WEKELIJKSE_EENHEID_NAMEN.every((e) => r(n1.res, e)?.laag?.volledigOp === d1.toISOString()) && r(n1.res, MAANDLAAG)?.laag?.venster?.volledig === true,
    JSON.stringify(WEKELIJKSE_EENHEID_NAMEN.map((e) => r(n1.res, e)?.laag)));
  const uitsluitingenNa1 = (sb.tables.ads_negative_keywords ?? []).length;
  sb.seed("ads_pmax_network_breakdown", [oudeMaand]);
  const volleOps = n1.vragen.length;
  const wekelijkseOps = Object.keys(WEKELIJKS).reduce((t, k) => t + n1.welke(k), 0);

  // Nacht 2: een dag later, niet de weekdag, niets gewijzigd. Eén poortvraag, geen wekelijkse vraag, kort venster.
  const d2 = new Date(d1.getTime() + DAG);
  const n2 = await nacht(sb, nep, d2, { poort: { signalen: [] }, maandActies: ["1"] });
  check("W6 nacht 2: precies één poortvraag", n2.vragen.filter(isPoort).length === 1);
  check("W6 nacht 2: geen enkele wekelijkse vraag", Object.keys(WEKELIJKS).every((k) => n2.welke(k) === 0), JSON.stringify(Object.keys(WEKELIJKS).map((k) => [k, n2.welke(k)])));
  check("W6 nacht 2: operaties = vol - wekelijks + poort", n2.vragen.length === volleOps - wekelijkseOps + 1, `${n2.vragen.length} tegen ${volleOps} - ${wekelijkseOps} + 1`);
  const poortVraag = n2.vragen.find(isPoort) ?? "";
  check("W6 nacht 2: de poort vraagt vanaf de vorige ophaal min 14 uur, met LIMIT 10000",
    poortVraag.includes(`>= '${gaqlTijd(d1.getTime() - TIJDZONE_MARGE_UUR * 3_600_000)}'`) && /LIMIT 10000/.test(poortVraag), poortVraag);
  check("W6 nacht 2: de uitsluitingen blijven staan (niet gewist, niet opnieuw geschreven)", (sb.tables.ads_negative_keywords ?? []).length === uitsluitingenNa1 && uitsluitingenNa1 > 0);
  const neg2 = r(n2.res, "ads_negative_keywords");
  check("W6 nacht 2: overgeslagen met de datum van nacht 1, telt als geslaagd", neg2?.success === true && neg2.rows === 0 && /ongewijzigd sinds/.test(neg2.overgeslagen ?? "") && neg2.laag?.volledigOp === d1.toISOString(), JSON.stringify(neg2));
  check("W6 nacht 2: elke wekelijkse eenheid overgeslagen, geen enkele met een verse datum",
    WEKELIJKSE_EENHEID_NAMEN.every((e) => r(n2.res, e)?.overgeslagen && r(n2.res, e)?.laag?.volledigOp === d1.toISOString()), JSON.stringify(WEKELIJKSE_EENHEID_NAMEN.map((e) => r(n2.res, e))));
  check("W6 nacht 2: de conversielijst overgeslagen (geen nieuwe actie)", r(n2.res, "ads_conversion_actions")?.overgeslagen !== undefined);
  const kortStart = n2.res.dateRangeStart;
  check("W6 nacht 2: de maandvragen over het korte venster", kortStart > volStart && n2.vragen.filter((q) => /FROM keyword_view/.test(q)).every((q) => q.includes(`'${kortStart}'`)), `${kortStart} / ${volStart}`);
  check("W6 nacht 2: de totaalvragen (uurschema) houden het volle venster", n2.vragen.filter((q) => /segments\.hour/.test(q)).every((q) => q.includes(`'${volStart}'`)));
  check("W6 nacht 2: de maandlaag noemt het korte venster en houdt de volledige datum van nacht 1",
    r(n2.res, MAANDLAAG)?.laag?.venster?.volledig === false && r(n2.res, MAANDLAAG)?.laag?.volledigOp === d1.toISOString());
  check("W7 nacht 2: de afgesloten maand van een vervangtabel staat er nog (kort venster vervangt alleen zijn maanden)",
    (sb.tables.ads_pmax_network_breakdown ?? []).some((x) => x.month === "2025-12-01"), JSON.stringify((sb.tables.ads_pmax_network_breakdown ?? []).map((x) => x.month)));
  check("W6 nacht 2: geen beschikbaarheidsrij voor een overgeslagen dataset",
    !(sb.tables.ads_dimension_availability ?? []).some((x) => x.dimension === "negative_keywords" && x.row_count === 0));

  // Nacht 3: change_status meldt een uitsluiting (na nacht 1) en de maandcijfers noemen een nieuwe conversieactie.
  const d3 = new Date(d2.getTime() + DAG);
  const wijziging = gaqlTijd(d2.getTime() + 4 * 3_600_000);
  const n3 = await nacht(sb, nep, d3, { poort: { signalen: [["CAMPAIGN_CRITERION", wijziging]] }, maandActies: ["1", "2"] });
  check("W6 nacht 3: een gewijzigde uitsluiting haalt alleen de uitsluitingen op", n3.welke("uitsluitingen") >= 2 && n3.welke("metadata") === 0 && n3.welke("advertenties") === 0 && n3.welke("afbeeldingen") === 0,
    JSON.stringify(Object.keys(WEKELIJKS).map((k) => [k, n3.welke(k)])));
  check("W6 nacht 3: de reden staat erbij en de datum is vers", /wijziging: CAMPAIGN_CRITERION/.test(r(n3.res, "ads_negative_keywords")?.laag?.reden ?? "") && r(n3.res, "ads_negative_keywords")?.laag?.volledigOp === d3.toISOString());
  check("W6 nacht 3: een onbekende actie in de maandcijfers haalt de lijst op", n3.welke("conversielijst") === 1 && /nieuwe actie/.test(r(n3.res, "ads_conversion_actions")?.laag?.reden ?? ""), r(n3.res, "ads_conversion_actions")?.laag?.reden);
  check("W6 nacht 3: de metadata houdt de datum van nacht 1", r(n3.res, "ads_campaign_metadata")?.laag?.volledigOp === d1.toISOString());

  // Nacht 4: dezelfde (oude) wijziging komt nog terug, maar ligt vóór de ophaal van nacht 3 (buiten de marge): niets.
  const d4 = new Date(d3.getTime() + DAG);
  const n4 = await nacht(sb, nep, d4, { poort: { signalen: [["CAMPAIGN_CRITERION", gaqlTijd(d3.getTime() - (TIJDZONE_MARGE_UUR + 2) * 3_600_000)]] }, maandActies: ["1", "2"] });
  check("W6 nacht 4: een al verwerkte wijziging haalt niets opnieuw op", n4.welke("uitsluitingen") === 0 && n4.welke("conversielijst") === 0);

  // Nacht 5: de poort faalt. Dan alles wat change_status dekt (liever een operatie te veel dan een oude stand).
  const d5 = new Date(d4.getTime() + DAG);
  const n5 = await nacht(sb, nep, d5, { poort: "fout", maandActies: ["1", "2"] });
  check("W6 nacht 5: poort mislukt, de eenheden die hij dekt opgehaald", n5.welke("metadata") === 1 && n5.welke("uitsluitingen") >= 2 && n5.welke("advertenties") === 1 && /poort mislukt/.test(r(n5.res, "ads_campaign_metadata")?.laag?.reden ?? ""));

  // De weekdag: alles en het volle venster, zonder poort.
  const wd = opIndex(W, 1);
  const n6 = await nacht(sb, nep, wd, { poort: { signalen: [] }, maandActies: ["1", "2"] });
  check("W6 de weekdag: alle wekelijkse vragen, geen poort, het volle venster", Object.keys(WEKELIJKS).every((k) => n6.welke(k) >= 1) && !n6.vragen.some(isPoort) && r(n6.res, MAANDLAAG)?.laag?.venster?.volledig === true);
  check("W6 de weekdag: evenveel operaties als nacht 1", n6.vragen.length === volleOps, `${n6.vragen.length} tegen ${volleOps}`);

  // Handmatig "alles" de dag erna: alles, zonder poort.
  const n7 = await nacht(sb, nep, new Date(wd.getTime() + DAG), { poort: { signalen: [] }, maandActies: ["1", "2"] }, { volledig: true });
  check("W6 handmatig alles: alles, zonder poort", Object.keys(WEKELIJKS).every((k) => n7.welke(k) >= 1) && !n7.vragen.some(isPoort) && r(n7.res, "ads_negative_keywords")?.laag?.reden === "alles");

  // W8: de lezers.
  const ls = await laagstandVoorKlant(sb as never, K, new Date(wd.getTime() + 2 * DAG));
  check("W8 datastand: per bron een datum en een zin", ls.fout === null && ls.bronnen.length === WEKELIJKSE_EENHEID_NAMEN.length + 1 && ls.bronnen.every((b) => b.standVan !== null && b.tekst.includes(b.standVan!)), JSON.stringify(ls.bronnen.map((b) => b.tekst)));
}

// ── W7: de terugval van appendBatch bij een kort venster ────────────────────

async function terugval(): Promise<void> {
  // Een tabel zonder unieke sleutel (42P10): appendBatch viel terug op replaceBatch, die ALLES van de klant wist.
  const tabel: Record<string, unknown>[] = [{ client_id: "k", month: "2025-12-01", x: 1 }, { client_id: "k", month: "2026-11-01", x: 2 }];
  const db = {
    from: () => {
      const filters: Array<(r: Record<string, unknown>) => boolean> = [];
      const q = {
        upsert: async () => ({ error: { code: "42P10", message: "no unique" } }),
        insert: async (rijen: Record<string, unknown>[]) => { tabel.push(...rijen); return { error: null }; },
        delete: () => q,
        eq: (k: string, v: unknown) => { filters.push((r) => r[k] === v); return q; },
        in: (k: string, v: unknown[]) => { filters.push((r) => v.includes(r[k])); return q; },
        then: (ok: (x: { error: null }) => void) => {
          for (let i = tabel.length - 1; i >= 0; i--) if (filters.every((f) => f(tabel[i]))) tabel.splice(i, 1);
          ok({ error: null });
        },
      };
      return q;
    },
  };
  await appendBatch(db as never, "t", [{ client_id: "k", month: "2026-11-01", x: 3 }], "client_id,month", "k", "month");
  check("W7 appendBatch-terugval bij een kort venster: de afgesloten maand blijft, de maand van de run is vervangen",
    tabel.some((r) => r.month === "2025-12-01") && tabel.filter((r) => r.month === "2026-11-01").length === 1 && tabel.find((r) => r.month === "2026-11-01")?.x === 3, JSON.stringify(tabel));
}

// ── W8: het feitenblad ──────────────────────────────────────────────────────

{
  const st: LaagStand = new Map([["ads_negative_keywords", { volledigOp: "2026-12-07T08:20:00Z", laatsteMislukt: false }]]);
  const standen = bronStanden(st, new Date("2026-12-10T09:00:00Z"));
  const neg = standen.find((b) => b.dataset === "ads_negative_keywords")!;
  check("W8 bronStanden: datum en leeftijd", neg.standVan === "2026-12-07" && neg.dagenOud === 3 && /stand van 2026-12-07 \(3 dagen geleden\)/.test(bronStandTekst(neg)), bronStandTekst(neg));
  check("W8 een bron zonder ophaal: 'stand onbekend', nooit stil vers", /stand onbekend/.test(bronStandTekst(standen.find((b) => b.dataset === "ads_campaign_metadata")!)));
  const invoer = { focusMaand: "2026-11", valuta: "EUR", account: [{ month: "2026-11-01", cost: 10, conversions: 1, conversions_value: 20, clicks: 5, impressions: 50 }], campagnes: [] };
  const blad = bouwFeitenblad({ ...invoer, bronStanden: standen });
  const b = blad.bronnen.find((x) => x.bron === "ads_negative_keywords");
  check("W8 het feitenblad: een B-feit per bron met de datum", blad.bronnen.filter((x) => x.status === "stand").length === standen.length && !!b && b.standVan === "2026-12-07" && b.tekst.includes("2026-12-07"), JSON.stringify(blad.bronnen));
  check("W8 de verwijzing {B..} wordt de datum", vulVerwijzingenIn(`Uitsluitingen {${b?.id}}.`, blad).tekst.includes("stand van 2026-12-07"), vulVerwijzingenIn(`Uitsluitingen {${b?.id}}.`, blad).tekst);
  check("W8 de bronregel noemt de oudste en de nieuwste datum, en 'deels onbekend' zolang er een ontbreekt", /deels onbekend/.test(bronstatusRegel(blad)), bronstatusRegel(blad));
  const onbekend = bouwFeitenblad({ ...invoer, bronStanden: null });
  check("W8 de stand niet te lezen: één B-feit 'onbekend'", onbekend.bronnen.some((x) => x.status === "stand" && x.standVan === null && /onbekend/.test(x.tekst)));
  check("W8 zonder bronStanden (oude aanroep): niets erbij", bouwFeitenblad(invoer).bronnen.every((x) => x.status !== "stand"));
}

async function main() {
  await terugval();
  await keten();
  const { passed, failed } = uitslag();
  console.log(`\nwekelijkse-laag: ${passed} geslaagd, ${failed} gefaald`);
  if (failed > 0) process.exit(1);
}

main().catch((e: unknown) => { console.error(e); process.exit(1); });
