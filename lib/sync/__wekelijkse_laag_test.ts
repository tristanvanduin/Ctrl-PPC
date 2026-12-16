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
//   W8  de lezers: de datastand en het feitenblad noemen per bron de datum; zonder Google-sync niets
//   W9  review stap "Weeklaag": maandlaag pas vers als elke maandvraag slaagde, conversievenster uit de acties,
//       NOT IN en onbekende soorten, change_event (AD), opgeslagen campagnes, jaar-op-jaar per land, de gezondheidscheck
//
// Elke regel van W6 en W7 faalt met de laag teruggezet (nagegaan: `haalt` altijd true, vervangVenster als replaceBatch,
// appendBatch zonder kortVensterMaandKolom, noteerLaag weggelaten).

import { FakeSupabase } from "../decision/__fake_supabase";
import { installeerNepFetch, maakCheck, uitsluitingenStand, wisKanaalEnv, type NepRegel, type NepVerzoek } from "./__nep_api";
import { readFileSync } from "node:fs";
import { syncClient, appendBatch, opgeslagenGepauzeerd, MAANDVENSTER_GETTERS, MAANDVENSTER_DATASETS, FETCH_SOURCE_BY_DATASET, type DatasetResult } from "./orchestrator";
import {
  weekdagVanKlant, dagIndex, planVooraf, poortVanaf, planNaPoort, laagStandUitRuns, planMaandvenster, conversieVensterDagen, maandSelectie,
  bronStanden, bronStandTekst, bronStandenVoorLezer, standRegelVoorBron, gebeurtenissenUit, WEKELIJKS_WIJZIGINGSSOORTEN,
  WIJZIGINGSSOORTEN_ZONDER_EENHEID, CHANGE_STATUS_SOORTEN_V23, WEKELIJKSE_EENHEID_NAMEN, MAANDLAAG, TIJDZONE_MARGE_UUR, heeftSignaal,
  type LaagStand, type GebeurtenisUitkomst,
} from "./wekelijkse-laag";
import { deelDatasetsIn } from "../../scripts/sync-gezondheid-datasets.mjs";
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
/** Een volledige, lege wijzigingsgeschiedenis (change_event): geen signaal. */
const geenGebeurtenis: GebeurtenisUitkomst = { signalen: [], volledigVanaf: -Infinity };
{
  const nu = gewoon();
  const gisteren = new Date(nu.getTime() - DAG).toISOString();
  check("W2 geen stand: alles 'eerste'", Object.values(planVooraf({ clientId: K, nu, volledig: false, stand: new Map() }).plan).every((b) => b.ophalen && b.reden === "eerste"));
  check("W2 volledig: alles 'alles', niets voor de poort", (() => { const p = planVooraf({ clientId: K, nu, volledig: true, stand: stand(gisteren) }); return p.teBeslissen.length === 0 && Object.values(p.plan).every((b) => b.reden === "alles"); })());
  check("W2 vorige poging mislukt: opnieuw", planVooraf({ clientId: K, nu, volledig: false, stand: stand(gisteren, true) }).plan.ads_negative_keywords.reden === "mislukt");
  check("W2 zeven dagen oud: verouderd", planVooraf({ clientId: K, nu, volledig: false, stand: stand(new Date(nu.getTime() - 7 * DAG).toISOString()) }).plan.ads_negative_keywords.reden === "verouderd");
  const v = planVooraf({ clientId: K, nu, volledig: false, stand: stand(gisteren) });
  // De eenheden zonder change_status-soort (conversieacties, doelgroeplijsten, productcatalogus, PMax-zoektermen,
  // Auto-Apply) gaan niet naar de poort.
  check("W2 gewone nacht met verse stand: alles met een signaal naar de poort, niets opgehaald", v.teBeslissen.length === WEKELIJKSE_EENHEID_NAMEN.filter(heeftSignaal).length && WEKELIJKSE_EENHEID_NAMEN.filter(heeftSignaal).length === WEKELIJKSE_EENHEID_NAMEN.length - 5 && Object.values(v.plan).every((b) => !b.ophalen));
  // Review punt 14: de conversieacties (geen soorten) gaan niet naar de poort en trekken het vanaf-moment niet terug.
  check("W2 de conversieacties gaan niet naar de poort", !v.teBeslissen.includes("ads_conversion_actions"), JSON.stringify(v.teBeslissen));
  {
    const oudeConversie: LaagStand = new Map([...stand(gisteren)].map(([e, st]) => [e, e === "ads_conversion_actions" ? { ...st, volledigOp: new Date(nu.getTime() - 5 * DAG).toISOString() } : st]));
    const pc = planVooraf({ clientId: K, nu, volledig: false, stand: oudeConversie });
    check("W2 een oudere conversielijst trekt het vanaf-moment van de poort niet terug", poortVanaf(pc.plan, pc.teBeslissen, nu) === poortVanaf(v.plan, v.teBeslissen, nu));
    check("W2 poortVanaf zelf negeert een eenheid zonder change_status-soorten (ook als de aanroeper hem meegeeft)",
      poortVanaf(pc.plan, [...pc.teBeslissen, "ads_conversion_actions"], nu) === poortVanaf(v.plan, v.teBeslissen, nu));
    const alleenConversie: LaagStand = new Map(WEKELIJKSE_EENHEID_NAMEN.map((e): [string, { volledigOp: string; laatsteMislukt: boolean }] => [e, { volledigOp: gisteren, laatsteMislukt: e !== "ads_conversion_actions" }]));
    const pa = planVooraf({ clientId: K, nu, volledig: false, stand: alleenConversie });
    check("W2 alleen de conversieacties over: geen poortverzoek", pa.teBeslissen.length === 0 && poortVanaf(pa.plan, pa.teBeslissen, nu) === null);
  }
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
  const p1 = planNaPoort(v.plan, v.teBeslissen, { signalen: [na("CAMPAIGN_CRITERION", 3)], afgekapt: false }, null, geenGebeurtenis);
  check("W3 een uitsluiting gewijzigd: alleen de uitsluitingen", p1.ads_negative_keywords.ophalen && !p1.google_ads_ad_meta.ophalen && !p1.google_ads_image_assets.ophalen && /CAMPAIGN_CRITERION/.test(p1.ads_negative_keywords.reden));
  const p2 = planNaPoort(v.plan, v.teBeslissen, { signalen: [na("CAMPAIGN", 3)], afgekapt: false }, null, geenGebeurtenis);
  check("W3 een campagne gewijzigd: alles met campagnenamen, niet de conversieacties", p2.ads_negative_keywords.ophalen && p2.google_ads_ad_meta.ophalen && p2.google_ads_image_assets.ophalen && !p2.ads_conversion_actions.ophalen);
  const p3 = planNaPoort(v.plan, v.teBeslissen, { signalen: [na("CAMPAIGN", -(TIJDZONE_MARGE_UUR + 2))], afgekapt: false }, null, geenGebeurtenis);
  check("W3 een wijziging van vóór de vorige ophaal (buiten de marge): niets", !p3.ads_negative_keywords.ophalen && !p3.google_ads_ad_meta.ophalen);
  check("W3 de poort faalde: alles wat change_status dekt opgehaald, met de reden", (() => { const p = planNaPoort(v.plan, v.teBeslissen, null, "500", geenGebeurtenis); return p.ads_negative_keywords.ophalen && /poort mislukt/.test(p.ads_negative_keywords.reden) && !p.ads_conversion_actions.ophalen; })());
  check("W3 de poort op het plafond: alles opgehaald", planNaPoort(v.plan, v.teBeslissen, { signalen: [], afgekapt: true }, null, geenGebeurtenis).google_ads_image_assets.ophalen);
  // Review punt 10: tegen de echte enumlijst (die de enumtoets weer naast zijn momentopname van de referentie legt).
  check("W3 elke soort van een eenheid bestaat in ChangeStatusResourceType (v23)", WEKELIJKS_WIJZIGINGSSOORTEN.length > 0 && WEKELIJKS_WIJZIGINGSSOORTEN.every((x) => CHANGE_STATUS_SOORTEN_V23.includes(x)), WEKELIJKS_WIJZIGINGSSOORTEN.join(","));
  check("W3 de NOT IN-lijst: bekend in v23, geen soort van een eenheid, geen UNKNOWN",
    WIJZIGINGSSOORTEN_ZONDER_EENHEID.every((x) => CHANGE_STATUS_SOORTEN_V23.includes(x) && !WEKELIJKS_WIJZIGINGSSOORTEN.includes(x)) && !WIJZIGINGSSOORTEN_ZONDER_EENHEID.includes("UNKNOWN"));
  // Review punt 4: een soort die v23 niet kent (UNKNOWN: in een latere versie bestaand, of iets nieuws) maakt alles oud.
  const p4 = planNaPoort(v.plan, v.teBeslissen, { signalen: [na("UNKNOWN", 3)], afgekapt: false }, null, geenGebeurtenis);
  check("W3 UNKNOWN in change_status: elke eenheid met soorten opgehaald", p4.ads_negative_keywords.ophalen && p4.google_ads_ad_meta.ophalen && p4.google_ads_image_assets.ophalen && /onbekende soort: UNKNOWN/.test(p4.ads_negative_keywords.reden) && !p4.ads_conversion_actions.ophalen, JSON.stringify(p4));
  check("W3 een nieuwe soort (niet in v23): ook alles", planNaPoort(v.plan, v.teBeslissen, { signalen: [na("NIEUWE_SOORT", 3)], afgekapt: false }, null, geenGebeurtenis).ads_negative_keywords.ophalen);
  check("W3 een bekende soort zonder eenheid (FEED_ITEM, CAMPAIGN_BUDGET): niets", (() => { const p = planNaPoort(v.plan, v.teBeslissen, { signalen: [na("FEED_ITEM", 3), na("CAMPAIGN_BUDGET", 3)], afgekapt: false }, null, geenGebeurtenis); return !p.ads_negative_keywords.ophalen && !p.google_ads_ad_meta.ophalen; })());
  // Review punt 9: change_event als tweede signaal; AD (een advertentie bewerkt) kent change_status niet.
  const ad = planNaPoort(v.plan, v.teBeslissen, { signalen: [], afgekapt: false }, null, { signalen: [na("AD", 3)], volledigVanaf: -Infinity });
  check("W3 change_event AD: advertenties en afbeeldingen, niet de uitsluitingen", ad.google_ads_ad_meta.ophalen && ad.google_ads_image_assets.ophalen && !ad.ads_negative_keywords.ophalen && /wijzigingsgeschiedenis\): AD/.test(ad.google_ads_ad_meta.reden), JSON.stringify(ad));
  check("W3 change_event AD van vóór de vorige ophaal: niets", !planNaPoort(v.plan, v.teBeslissen, { signalen: [], afgekapt: false }, null, { signalen: [na("AD", -(TIJDZONE_MARGE_UUR + 2))], volledigVanaf: -Infinity }).google_ads_ad_meta.ophalen);
  check("W3 change_event CAMPAIGN_CRITERION (Editor-loos pad): ook de uitsluitingen", planNaPoort(v.plan, v.teBeslissen, { signalen: [], afgekapt: false }, null, { signalen: [na("CAMPAIGN_CRITERION", 3)], volledigVanaf: -Infinity }).ads_negative_keywords.ophalen);
  check("W3 geen wijzigingsgeschiedenis meegegeven: advertenties en afbeeldingen opgehaald (AD is anders onzichtbaar)",
    (() => { const p = planNaPoort(v.plan, v.teBeslissen, { signalen: [], afgekapt: false }); return p.google_ads_ad_meta.ophalen && p.google_ads_image_assets.ophalen && !p.ads_negative_keywords.ophalen; })());
  check("W3 change_event mislukt: advertenties en afbeeldingen opgehaald", (() => { const p = planNaPoort(v.plan, v.teBeslissen, { signalen: [], afgekapt: false }, null, gebeurtenissenUit({ events: [], afgekapt: true, paginas: 0 })); return p.google_ads_ad_meta.ophalen && !p.ads_negative_keywords.ophalen; })());
  check("W3 change_event afgekapt, oudste rij NA de grens: ophalen", planNaPoort(v.plan, v.teBeslissen, { signalen: [], afgekapt: false }, null,
    gebeurtenissenUit({ events: [{ resourceType: "CAMPAIGN_BUDGET", changeDateTime: na("X", 1).op }], afgekapt: true, paginas: 5 })).google_ads_ad_meta.ophalen);
  check("W3 change_event afgekapt, oudste rij VOOR de grens: volledig genoeg, niets", !planNaPoort(v.plan, v.teBeslissen, { signalen: [], afgekapt: false }, null,
    gebeurtenissenUit({ events: [{ resourceType: "CAMPAIGN_BUDGET", changeDateTime: na("X", -(TIJDZONE_MARGE_UUR + 5)).op }], afgekapt: true, paginas: 5 })).google_ads_ad_meta.ophalen);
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
  // Review punt 1: een maandvraag mislukte (laag.mislukt), ads_account_monthly slaagde: toch laatsteMislukt.
  check("W4 de maandlaag met een mislukte maandvraag telt als mislukt", laagStandUitRuns([{ started_at: "2026-12-09T08:20:00Z", dataset_results: [
    { name: MAANDLAAG, rows: 5, success: true, laag: { soort: "maand", volledigOp: "2026-12-04T08:20:00Z", reden: "weekdag", selectie: "a|", mislukt: ["ads_keyword_performance_monthly"] } },
  ] }]).get(MAANDLAAG)?.laatsteMislukt === true);
  check("W4 een overgeslagen rij zonder laag telt niet als ophaal", laagStandUitRuns([{ started_at: "2026-12-09T08:20:00Z", dataset_results: [{ name: "x", rows: 0, success: true, overgeslagen: "x" }] }]).get("x")?.volledigOp === null);
}

// ── W5 ──────────────────────────────────────────────────────────────────────

{
  const nu = gewoon();
  const eind = nu.toISOString().slice(0, 10);
  const basis = { clientId: K, nu, volledigStart: "2025-10-01", eind, volledig: false, selectie: "s", vensterDagen: 30 };
  const vers = { volledigOp: new Date(nu.getTime() - DAG).toISOString(), laatsteMislukt: false, selectie: "s" };
  const vorigeMaand = new Date(Date.UTC(nu.getUTCFullYear(), nu.getUTCMonth() - 1, 1)).toISOString().slice(0, 10);
  const kort = planMaandvenster({ ...basis, stand: vers });
  check("W5 gewone nacht, 30 dagen: vanaf de 1e van de vorige maand", !kort.volledig && kort.start === vorigeMaand, JSON.stringify(kort));
  const lang = planMaandvenster({ ...basis, stand: vers, vensterDagen: 90 });
  const terug90 = new Date(Date.parse(`${eind}T00:00:00Z`) - 90 * DAG).toISOString().slice(0, 8) + "01";
  check("W5 conversievenster 90 dagen: vanaf de maand van 90 dagen terug", lang.start === terug90 && lang.start < vorigeMaand, JSON.stringify(lang));
  check("W5 venster 3 dagen: toch de vorige maand", planMaandvenster({ ...basis, stand: vers, vensterDagen: 3 }).start === vorigeMaand);
  check("W5 andere conversieselectie: het volle venster", planMaandvenster({ ...basis, stand: { ...vers, selectie: "t" } }).volledig);
  check("W5 geen stand: het volle venster", planMaandvenster({ ...basis, stand: null }).start === "2025-10-01");
  check("W5 de weekdag: het volle venster", planMaandvenster({ ...basis, nu: opIndex(W), stand: { ...vers, volledigOp: new Date(opIndex(W).getTime() - DAG).toISOString() } }).reden === "weekdag");
  // Review punt 2: het conversievenster uit de acties (migratie 127), niet client_settings.conversion_lag_days.
  const acties = [
    { conversion_action_id: "1", primary_for_goal: true, click_through_lookback_window_days: 30 },
    { conversion_action_id: "2", primary_for_goal: true, click_through_lookback_window_days: 90 },
    { conversion_action_id: "3", primary_for_goal: false, click_through_lookback_window_days: 60 },
  ];
  check("W5 conversievenster: zonder selectie het langste van de primaire acties", conversieVensterDagen(acties, undefined) === 90);
  check("W5 conversievenster: met selectie alleen de geselecteerde", conversieVensterDagen(acties, ["1", "3"]) === 60 && conversieVensterDagen(acties, ["1"]) === 30);
  check("W5 conversievenster: geen tabel, leesfout of geen waarde: 30; nooit boven 90", conversieVensterDagen(null, ["1"]) === 30 && conversieVensterDagen([], undefined) === 30
    && conversieVensterDagen([{ conversion_action_id: "9", primary_for_goal: true, click_through_lookback_window_days: null }], undefined) === 30
    && conversieVensterDagen([{ conversion_action_id: "9", primary_for_goal: true, click_through_lookback_window_days: 400 }], undefined) === 90);
  const orch = readFileSync("lib/sync/orchestrator.ts", "utf8");
  check("W5 de sync leest conversion_lag_days niet meer voor het maandvenster", !/conversion_lag_days/.test(orch.replace(/\/\/.*$/gm, "")) && /click_through_lookback_window_days/.test(orch));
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
  advertenties: (q) => /FROM ad_group_ad\b/.test(q) && /final_urls/.test(q) && !/segments\./.test(q),
  afbeeldingen: (q) => /FROM ad_group_ad_asset_view/.test(q) && /MARKETING_IMAGE/.test(q),
  uitsluitingen: (q) => /FROM (ad_group_criterion|campaign_criterion)\b/.test(q) && /negative = TRUE/.test(q) || /FROM (shared_criterion|campaign_shared_set|customer_negative_criterion)\b/.test(q),
  conversielijst: (q) => /FROM conversion_action\b/.test(q),
  // Pakket 1 (migratie 135; de nep-Supabase kent elke tabel, dus het pad MET de migratie).
  zoekwoordinventaris: (q) => /FROM ad_group_criterion\b/.test(q) && /ad_group_criterion\.type = 'KEYWORD'/.test(q) && /negative = FALSE/.test(q),
  doelgroeplijsten: (q) => /FROM user_list\b/.test(q),
  // Auto-Apply (migratie 141, besluit eigenaar 11 december 2026): wekelijks, één verzoek.
  autoApply: (q) => /FROM recommendation_subscription\b/.test(q),
};
/**
 * Het account in deze toets heeft geen Shopping of PMax met metadata: de productcatalogus en de PMax-zoektermen (sinds
 * de review van pakket 1, punt 8, een eenheid van de wekelijkse laag) worden niet gevraagd (0 operaties).
 */
const GEEN_CATALOGUS = (e: string) => e !== "ads_shopping_products" && e !== "ads_pmax_search_terms_monthly";
const isPoort = (q: string) => /FROM change_status/.test(q);
/** De campagne-instellingen: elke nacht (niet in de wekelijkse laag, review punt 3). */
const isMetadata = (q: string) => /FROM campaign\b/.test(q) && /campaign\.accessible_bidding_strategy/.test(q);
const isKeyword = (q: string) => /FROM keyword_view/.test(q);

interface Nacht {
  poort: { signalen: Array<[string, string]> } | "fout";
  maandActies: string[];
  /** change_event-rijen [soort, tijd]. */
  gebeurtenissen?: Array<[string, string]>;
  /** De maandvraag van de zoekwoorden faalt (400). */
  kwFout?: boolean;
}

function regels(n: Nacht): NepRegel[] {
  const stroom = (naam: string, past: (q: string) => boolean, results: unknown[] | ((q: string) => unknown[])): NepRegel =>
    ({ naam, past: (v) => isStroom(v) && past(gaql(v)), antwoord: (v) => ({ json: [{ results: typeof results === "function" ? results(gaql(v)) : results }] }) });
  return [
    { naam: "token", past: (v) => v.url === TOKEN, antwoord: { json: { access_token: "at", expires_in: 3600, token_type: "Bearer" } } },
    n.poort === "fout"
      ? { naam: "poort", past: (v) => isStroom(v) && isPoort(gaql(v)), antwoord: { status: 500, json: { error: { code: 500, status: "INTERNAL", message: "kapot" } } } }
      : stroom("poort", isPoort, n.poort.signalen.map(([soort, op]) => ({ changeStatus: { resourceType: soort, lastChangeDateTime: op } }))),
    ...(n.kwFout ? [{ naam: "keyword-fout", past: (v: NepVerzoek) => isStroom(v) && isKeyword(gaql(v)), antwoord: { status: 400, json: { error: { code: 400, status: "INVALID_ARGUMENT", message: "te groot" } } } } as NepRegel] : []),
    stroom("wijzigingsgeschiedenis", (q) => /FROM change_event/.test(q), (n.gebeurtenissen ?? []).map(([soort, op]) => ({
      changeEvent: { changeDateTime: op, changeResourceType: soort, changeResourceName: `customers/1112223334/x/${soort}-${op}`, resourceChangeOperation: "UPDATE", userEmail: "" }, campaign: { name: "Search" },
    }))),
    // Een accountlijst met inhoud, gekoppeld aan het account (customer_negative_criterion): het uitvouwen over de campagnes.
    stroom("accountlijst", (q) => /FROM shared_criterion/.test(q), [
      { sharedSet: { id: "7", name: "Account", type: "ACCOUNT_LEVEL_NEGATIVE_KEYWORDS" }, sharedCriterion: { keyword: { text: "klachten", matchType: "PHRASE" } } },
    ]),
    stroom("accountkoppeling", (q) => /FROM customer_negative_criterion/.test(q), [
      { customerNegativeCriterion: { type: "NEGATIVE_KEYWORD_LIST", negativeKeywordList: { sharedSet: "customers/1112223334/sharedSets/7" } } },
    ]),
    // Landcijfers per maand (geographic_view, niet de staten): de maand van het begin van het venster, NL.
    stroom("land", (q) => /FROM geographic_view/.test(q) && /segments\.month/.test(q) && !/geo_target_state/.test(q), (q) => {
      const van = /segments\.date BETWEEN '(\d{4}-\d{2}-\d{2})'/.exec(q)?.[1] ?? "";
      return [{ campaign: { id: "1", name: "Search", status: "ENABLED" }, geographicView: { countryCriterionId: "2528", locationType: "LOCATION_OF_PRESENCE" }, segments: { month: `${van.slice(0, 7)}-01` }, metrics: { impressions: "100", clicks: "10", costMicros: "20000000", conversions: 2, conversionsValue: 40 } }];
    }),
    stroom("metadata", isMetadata, [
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
  // Opgeslagen campagnes (review punt 5): een gepauzeerde zonder recente cijfers hoort de accountlijst te krijgen; een
  // verwijderde (opgeslagen ENABLED, niet meer in de verse metadata) en een oude rij in ads_campaign_metadata niet.
  sb.seed("ads_campaign_monthly_legacy", [
    { client_id: K, campaign_id: "2", campaign_name: "Pauze", campaign_type: "SEARCH", campaign_status: "PAUSED", month: "2026-02-01", cost: 5 },
    { client_id: K, campaign_id: "3", campaign_name: "Weg", campaign_type: "SEARCH", campaign_status: "ENABLED", month: "2026-03-01", cost: 5 },
  ]);
  sb.seed("ads_campaign_metadata", [{ client_id: K, campaign_id: "4", campaign_name: "Oud", campaign_type: "SEARCH", updated_at: "2025-01-01T00:00:00Z" }]);
  // Een afgesloten maand in een maandtabel die tot nu toe per klant VERVANGEN werd (replaceBatch).
  const oudeMaand = { client_id: K, month: "2025-12-01", campaign_id: "9", campaign_name: "PMax", asset_group_id: "55", asset_group_name: "Stoelen", network_type: "SEARCH", impressions: 99, clicks: 9, cost: 9, conversions: 0, conversions_value: 0 };

  // Nacht 1: geen stand. Alles, het volle venster, geen poort.
  const d1 = gewoon(0, 1);
  const n1 = await nacht(sb, nep, d1, { poort: { signalen: [] }, maandActies: ["1"] });
  check("W6 nacht 1 geen verzoek zonder regel", n1.onbekend === 0);
  check("W6 nacht 1: de campagne-instellingen", n1.vragen.filter(isMetadata).length === 1);
  check("W6 nacht 1 (geen stand): alle wekelijkse vragen, geen poort", Object.keys(WEKELIJKS).every((k) => n1.welke(k) >= 1) && !n1.vragen.some(isPoort), JSON.stringify(Object.keys(WEKELIJKS).map((k) => n1.welke(k))));
  const volStart = n1.res.dateRangeStart;
  // Het detail (zoekwoorden e.a., DETAIL_GETTERS) vraagt op de volle maandlaag 24 maanden (detailVan), sinds 11 december 2026.
  const detStart = r(n1.res, MAANDLAAG)?.laag?.detailVan ?? "";
  check("W6 nacht 1: de maandvragen over het volle venster, het detail over 24 maanden", !!detStart && detStart < volStart && n1.vragen.filter((q) => /FROM keyword_view/.test(q)).every((q) => q.includes(`'${detStart}'`)), `${volStart} ${detStart}`);
  check("W6 nacht 1: de stand staat in dataset_results (volledig op het moment van de run)",
    WEKELIJKSE_EENHEID_NAMEN.filter(GEEN_CATALOGUS).every((e) => r(n1.res, e)?.laag?.volledigOp === d1.toISOString()) && !r(n1.res, "ads_shopping_products") && r(n1.res, MAANDLAAG)?.laag?.venster?.volledig === true,
    JSON.stringify(WEKELIJKSE_EENHEID_NAMEN.map((e) => r(n1.res, e)?.laag)));
  const uitsluitingenNa1 = uitsluitingenStand(sb).length;
  sb.seed("ads_pmax_network_breakdown", [oudeMaand]);
  // Jaar-op-jaar per land (review punt 11): vorig jaar van de maand die het korte venster van nacht 2 vraagt.
  const vorigeMaandVan = (d: Date) => new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() - 1, 1)).toISOString().slice(0, 10);
  const maandKort = vorigeMaandVan(new Date(d1.getTime() + DAG));
  const maandVorigJaar = `${Number(maandKort.slice(0, 4)) - 1}${maandKort.slice(4)}`;
  sb.seed("ads_country_monthly", [{ client_id: K, country_code: "NL", month: maandVorigJaar, impressions: 50, clicks: 5, cost: 10, conversions: 1, conversions_value: 20, ctr: 0.1, avg_cpc: 2, conversion_rate: 0.2, roas: 2, cost_per_conversion: 10 }]);
  // De beschikbaarheid (review punt 1): een kort venster schrijft earliest_month en months_available niet over.
  const dimPmax = (sb.tables.ads_dimension_availability ?? []).find((x) => x.dimension === "pmax_network_breakdown");
  if (dimPmax) Object.assign(dimPmax, { earliest_month: "2026-01-01", months_available: 5 });
  const volleOps = n1.vragen.length;
  const wekelijkseOps = Object.keys(WEKELIJKS).reduce((t, k) => t + n1.welke(k), 0);

  // Nacht 2: een dag later, niet de weekdag, niets gewijzigd. Eén poortvraag, geen wekelijkse vraag, kort venster.
  const d2 = new Date(d1.getTime() + DAG);
  const n2 = await nacht(sb, nep, d2, { poort: { signalen: [] }, maandActies: ["1"] });
  check("W6 nacht 2: precies één poortvraag", n2.vragen.filter(isPoort).length === 1);
  check("W6 nacht 2: de campagne-instellingen toch (elke nacht)", n2.vragen.filter(isMetadata).length === 1);
  check("W6 nacht 2: geen enkele wekelijkse vraag", Object.keys(WEKELIJKS).every((k) => n2.welke(k) === 0), JSON.stringify(Object.keys(WEKELIJKS).map((k) => [k, n2.welke(k)])));
  check("W6 nacht 2: operaties = vol - wekelijks + poort", n2.vragen.length === volleOps - wekelijkseOps + 1, `${n2.vragen.length} tegen ${volleOps} - ${wekelijkseOps} + 1`);
  const poortVraag = n2.vragen.find(isPoort) ?? "";
  check("W6 nacht 2: de poort vraagt vanaf de vorige ophaal min 14 uur, met LIMIT 10000",
    poortVraag.includes(`>= '${gaqlTijd(d1.getTime() - TIJDZONE_MARGE_UUR * 3_600_000)}'`) && /LIMIT 10000/.test(poortVraag), poortVraag);
  check("W6 nacht 2: de uitsluitingen blijven staan (niet gewist, niet opnieuw geschreven)", uitsluitingenStand(sb).length === uitsluitingenNa1 && uitsluitingenNa1 > 0);
  const neg2 = r(n2.res, "ads_negative_keywords");
  check("W6 nacht 2: overgeslagen met de datum van nacht 1, telt als geslaagd", neg2?.success === true && neg2.rows === 0 && /ongewijzigd sinds/.test(neg2.overgeslagen ?? "") && neg2.laag?.volledigOp === d1.toISOString(), JSON.stringify(neg2));
  check("W6 nacht 2: elke wekelijkse eenheid overgeslagen, geen enkele met een verse datum",
    WEKELIJKSE_EENHEID_NAMEN.filter(GEEN_CATALOGUS).every((e) => r(n2.res, e)?.overgeslagen && r(n2.res, e)?.laag?.volledigOp === d1.toISOString()), JSON.stringify(WEKELIJKSE_EENHEID_NAMEN.map((e) => r(n2.res, e))));
  check("W6 nacht 2: de conversielijst overgeslagen (geen nieuwe actie)", r(n2.res, "ads_conversion_actions")?.overgeslagen !== undefined);
  const kortStart = n2.res.dateRangeStart;
  check("W6 nacht 2: de maandvragen over het korte venster", kortStart > volStart && n2.vragen.filter((q) => /FROM keyword_view/.test(q)).every((q) => q.includes(`'${kortStart}'`)), `${kortStart} / ${volStart}`);
  // Het uurschema staat sinds 16 december 2026 per maand met een eigen stand (uurschemaVan, genoteerd in nacht 1): op
  // nacht 2 het korte venster, zoals de maandvragen (lib/sync/__uurschema_maand_test.ts).
  const uurVragen2 = n2.vragen.filter((q) => /segments\.hour/.test(q));
  check("W6 nacht 2: het uurschema per maand over het korte venster (eigen stand uit nacht 1)", uurVragen2.length === 1 && uurVragen2.every((q) => q.includes(`'${kortStart}'`) && /segments\.month/.test(q)), uurVragen2.join(" | "));
  check("W6 nacht 2: de maandlaag noemt het korte venster en houdt de volledige datum van nacht 1",
    r(n2.res, MAANDLAAG)?.laag?.venster?.volledig === false && r(n2.res, MAANDLAAG)?.laag?.volledigOp === d1.toISOString());
  check("W7 nacht 2: de afgesloten maand van een vervangtabel staat er nog (kort venster vervangt alleen zijn maanden)",
    (sb.tables.ads_pmax_network_breakdown ?? []).some((x) => x.month === "2025-12-01"), JSON.stringify((sb.tables.ads_pmax_network_breakdown ?? []).map((x) => x.month)));
  check("W1 nacht 1 heeft een beschikbaarheidsrij voor de PMax-netwerkverdeling (voorwaarde voor de volgende regel)", !!dimPmax);
  const dimPmax2 = (sb.tables.ads_dimension_availability ?? []).find((x) => x.dimension === "pmax_network_breakdown");
  check("W6 nacht 2: het korte venster laat earliest_month en months_available staan", dimPmax2?.earliest_month === "2026-01-01" && dimPmax2?.months_available === 5 && dimPmax2?.synced_at === d2.toISOString(), JSON.stringify(dimPmax2));
  const yoy = (sb.tables.ads_country_yoy ?? []).find((x) => x.country_code === "NL" && x.month === maandKort);
  check("W6 nacht 2: jaar-op-jaar per land uit de opgeslagen maand van vorig jaar", !!yoy && yoy.cost_yoy_pct === 100, JSON.stringify(sb.tables.ads_country_yoy));
  check("W6 nacht 2: geen beschikbaarheidsrij voor een overgeslagen dataset",
    !(sb.tables.ads_dimension_availability ?? []).some((x) => x.dimension === "negative_keywords" && x.row_count === 0));

  // Nacht 3: change_status meldt een uitsluiting (na nacht 1) en de maandcijfers noemen een nieuwe conversieactie.
  const d3 = new Date(d2.getTime() + DAG);
  const wijziging = gaqlTijd(d2.getTime() + 4 * 3_600_000);
  const n3 = await nacht(sb, nep, d3, { poort: { signalen: [["CAMPAIGN_CRITERION", wijziging]] }, maandActies: ["1", "2"] });
  check("W6 nacht 3: een gewijzigde uitsluiting haalt alleen de uitsluitingen op", n3.welke("uitsluitingen") >= 2 && n3.welke("advertenties") === 0 && n3.welke("afbeeldingen") === 0,
    JSON.stringify(Object.keys(WEKELIJKS).map((k) => [k, n3.welke(k)])));
  check("W6 nacht 3: de reden staat erbij en de datum is vers", /wijziging: CAMPAIGN_CRITERION/.test(r(n3.res, "ads_negative_keywords")?.laag?.reden ?? "") && r(n3.res, "ads_negative_keywords")?.laag?.volledigOp === d3.toISOString());
  check("W6 nacht 3: een onbekende actie in de maandcijfers haalt de lijst op", n3.welke("conversielijst") === 1 && /nieuwe actie/.test(r(n3.res, "ads_conversion_actions")?.laag?.reden ?? ""), r(n3.res, "ads_conversion_actions")?.laag?.reden);
  check("W6 nacht 3: de advertenties houden de datum van nacht 1", r(n3.res, "google_ads_ad_meta")?.laag?.volledigOp === d1.toISOString());
  const accountlijst = uitsluitingenStand(sb).filter((x) => x.keyword_text === "klachten").map((x) => String(x.campaign_name)).sort();
  check("W6 nacht 3 (kort venster): de accountlijst over de actieve en de opgeslagen gepauzeerde campagne, niet over een verwijderde of een oude metadatarij",
    JSON.stringify(accountlijst) === JSON.stringify(["Pauze", "Search"]), JSON.stringify(accountlijst));

  // Nacht 4: dezelfde (oude) wijziging komt nog terug, maar ligt vóór de ophaal van nacht 3 (buiten de marge): niets.
  const d4 = new Date(d3.getTime() + DAG);
  const n4 = await nacht(sb, nep, d4, { poort: { signalen: [["CAMPAIGN_CRITERION", gaqlTijd(d3.getTime() - (TIJDZONE_MARGE_UUR + 2) * 3_600_000)]] }, maandActies: ["1", "2"] });
  check("W6 nacht 4: een al verwerkte wijziging haalt niets opnieuw op", n4.welke("uitsluitingen") === 0 && n4.welke("conversielijst") === 0);

  // Nacht 5: de poort faalt. Dan alles wat change_status dekt (liever een operatie te veel dan een oude stand).
  const d5 = new Date(d4.getTime() + DAG);
  const n5 = await nacht(sb, nep, d5, { poort: "fout", maandActies: ["1", "2"] });
  check("W6 nacht 5: poort mislukt, de eenheden die hij dekt opgehaald", n5.welke("uitsluitingen") >= 2 && n5.welke("advertenties") === 1 && /poort mislukt/.test(r(n5.res, "ads_negative_keywords")?.laag?.reden ?? ""));

  // Nacht 5b: change_status meldt niets, change_event meldt een bewerkte advertentie (AD). Review punt 9.
  const d5b = new Date(d5.getTime() + DAG);
  const n5b = await nacht(sb, nep, d5b, { poort: { signalen: [] }, maandActies: ["1", "2"], gebeurtenissen: [["AD", gaqlTijd(d5.getTime() + 3 * 3_600_000)]] });
  check("W6 nacht 5b: een bewerkte advertentie (change_event AD) haalt advertenties en afbeeldingen op, niet de uitsluitingen",
    n5b.welke("advertenties") === 1 && n5b.welke("afbeeldingen") === 1 && n5b.welke("uitsluitingen") === 0 && /AD/.test(r(n5b.res, "google_ads_ad_meta")?.laag?.reden ?? ""),
    JSON.stringify(Object.keys(WEKELIJKS).map((k) => [k, n5b.welke(k)])));
  check("W6 nacht 5b: de wijzigingsgeschiedenis wordt één keer gevraagd (vóór het plan) en geschreven", n5b.vragen.filter((q) => /FROM change_event/.test(q)).length === 1 && r(n5b.res, "ads_change_history")?.success === true);

  // De weekdag: alles en het volle venster, zonder poort. De maandvraag van de zoekwoorden faalt (review punt 1).
  const wd = opIndex(W, 1);
  const n6 = await nacht(sb, nep, wd, { poort: { signalen: [] }, maandActies: ["1", "2"], kwFout: true });
  check("W6 de weekdag: alle wekelijkse vragen, geen poort, het volle venster", Object.keys(WEKELIJKS).every((k) => n6.welke(k) >= 1) && !n6.vragen.some(isPoort) && r(n6.res, MAANDLAAG)?.laag?.venster?.volledig === true);
  check("W6 de weekdag: evenveel operaties als nacht 1 (de zoekwoorden buiten beschouwing)",
    n6.vragen.filter((q) => !isKeyword(q)).length === volleOps - n1.vragen.filter(isKeyword).length, `${n6.vragen.length} tegen ${volleOps}`);
  check("W6 de weekdag: de zoekwoorden mislukt, de accountmaanden geslaagd", r(n6.res, "ads_keyword_performance_monthly")?.success === false && r(n6.res, MAANDLAAG)?.success === true);
  check("W6 de weekdag met een mislukte maandvraag: de maandlaag is NIET vers en noemt de dataset",
    r(n6.res, MAANDLAAG)?.laag?.volledigOp !== wd.toISOString() && (r(n6.res, MAANDLAAG)?.laag?.mislukt ?? []).includes("ads_keyword_performance_monthly"), JSON.stringify(r(n6.res, MAANDLAAG)?.laag));

  // De nacht erna (gewoon): het volle venster, want de maandlaag mislukte.
  const n6b = await nacht(sb, nep, new Date(wd.getTime() + DAG), { poort: { signalen: [] }, maandActies: ["1", "2"] });
  check("W6 na een mislukte maandvraag: de volgende gewone nacht vraagt het volle venster",
    r(n6b.res, MAANDLAAG)?.laag?.venster?.volledig === true && r(n6b.res, MAANDLAAG)?.laag?.reden === "mislukt"
      && n6b.res.dateRangeStart === volStart && n6b.vragen.filter(isKeyword).length > 0 && n6b.vragen.filter(isKeyword).every((q) => q.includes(`'${detStart}'`)),
    JSON.stringify(r(n6b.res, MAANDLAAG)?.laag));
  check("W6 en daarna is de maandlaag weer vers", r(n6b.res, MAANDLAAG)?.laag?.volledigOp === new Date(wd.getTime() + DAG).toISOString());

  // Handmatig "alles" de dag erna: alles, zonder poort.
  const n7 = await nacht(sb, nep, new Date(wd.getTime() + 2 * DAG), { poort: { signalen: [] }, maandActies: ["1", "2"] }, { volledig: true });
  check("W6 handmatig alles: alles, zonder poort", Object.keys(WEKELIJKS).every((k) => n7.welke(k) >= 1) && !n7.vragen.some(isPoort) && r(n7.res, "ads_negative_keywords")?.laag?.reden === "alles");

  // W8: de lezers.
  const ls = await laagstandVoorKlant(sb as never, K, new Date(wd.getTime() + 3 * DAG));
  check("W8 datastand: per bron een datum en een zin", ls.fout === null && ls.bronnen.length === WEKELIJKSE_EENHEID_NAMEN.filter(GEEN_CATALOGUS).length + 1 && ls.bronnen.every((b) => b.standVan !== null && b.tekst.includes(b.standVan!)), JSON.stringify(ls.bronnen.map((b) => b.tekst)));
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
  check("W8 een bron zonder ophaal: 'stand onbekend', nooit stil vers", /stand onbekend/.test(bronStandTekst(standen.find((b) => b.dataset === "google_ads_ad_meta")!)));
  const invoer = { focusMaand: "2026-11", valuta: "EUR", account: [{ month: "2026-11-01", cost: 10, conversions: 1, conversions_value: 20, clicks: 5, impressions: 50 }], campagnes: [] };
  const blad = bouwFeitenblad({ ...invoer, bronStanden: standen });
  const b = blad.bronnen.find((x) => x.bron === "ads_negative_keywords");
  check("W8 het feitenblad: een B-feit per bron met de datum", blad.bronnen.filter((x) => x.status === "stand").length === standen.length && !!b && b.standVan === "2026-12-07" && b.tekst.includes("2026-12-07"), JSON.stringify(blad.bronnen));
  check("W8 de verwijzing {B..} wordt de datum", vulVerwijzingenIn(`Uitsluitingen {${b?.id}}.`, blad).tekst.includes("stand van 2026-12-07"), vulVerwijzingenIn(`Uitsluitingen {${b?.id}}.`, blad).tekst);
  check("W8 de bronregel noemt de oudste en de nieuwste datum, en 'deels onbekend' zolang er een ontbreekt", /deels onbekend/.test(bronstatusRegel(blad)), bronstatusRegel(blad));
  const onbekend = bouwFeitenblad({ ...invoer, bronStanden: null });
  check("W8 de stand niet te lezen: één B-feit 'onbekend'", onbekend.bronnen.some((x) => x.status === "stand" && x.standVan === null && /onbekend/.test(x.tekst)));
  check("W8 zonder bronStanden (oude aanroep): niets erbij", bouwFeitenblad(invoer).bronnen.every((x) => x.status !== "stand"));

  // Review punt 7: zonder enige Google-sync (demo, toets-*: geen sync_runs) geen B-feit "stand onbekend".
  const nu = new Date("2026-12-10T09:00:00Z");
  check("W8 geen sync_runs (demo, toets-*): geen B-feit", bronStandenVoorLezer({ stand: new Map(), fout: null }, nu) === undefined
    && bouwFeitenblad({ ...invoer, bronStanden: bronStandenVoorLezer({ stand: new Map(), fout: null }, nu) }).bronnen.every((x) => x.status !== "stand"));
  check("W8 terugtest (geen lezing): geen B-feit", bronStandenVoorLezer(null, nu) === undefined);
  check("W8 een leesfout: null (één B-feit 'onbekend')", bronStandenVoorLezer({ stand: new Map(), fout: "kapot" }, nu) === null);
  check("W8 met een stand: per bron", (bronStandenVoorLezer({ stand: st, fout: null }, nu) ?? []).length === standen.length);
  check("W8 de campagne-instellingen staan niet meer tussen de wekelijkse bronnen (elke nacht)", !standen.some((b) => b.dataset === "ads_campaign_metadata"));
  // Review punt 8: de landingspagina-audit noemt de stand van de eindadressen.
  check("W8 standregel eindadressen: met datum, onbekend bij een leesfout, niets zonder sync",
    /advertenties .*stand van|stand onbekend/.test(standRegelVoorBron(standen, "google_ads_ad_meta") ?? "") && /stand onbekend/.test(standRegelVoorBron(null, "google_ads_ad_meta") ?? "") && standRegelVoorBron(undefined, "google_ads_ad_meta") === null);
  const audit = readFileSync("app/api/analysis/landing-audit/route.ts", "utf8");
  check("W8 de landingspagina-audit geeft de standregel aan de markdown", /standRegelVoorBron\(bronStandenVoorLezer\(await leesLaagStand\(supabase, clientId\)/.test(audit) && /renderAuditMarkdown\(results, latestMonth, assetsMaand, eindadresStand\)/.test(audit));
  const week = readFileSync("app/api/analysis/weekly/route.ts", "utf8");
  check("W8 de weekprompt zegt geen 'stand onbekend' meer over de campagne-instellingen (die zijn elke nacht vers)", !/leesLaagStand|bronStandTekst/.test(week));
  const maand = readFileSync("app/api/analysis/monthly/route.ts", "utf8");
  check("W8 de maandroute gebruikt bronStandenVoorLezer", /bronStandenVoorLezer\(laagStandRes, analyseNu\(\)\)/.test(maand));
  const badge = readFileSync("components/dashboard/sync-status-badge.tsx", "utf8");
  check("W8 de knop Synchroniseren op het dashboard stuurt alles: true (review punt 6)", /JSON\.stringify\(\{ client_id: clientId, alles: true \}\)/.test(badge));
}

// ── W9: de rest van de review ────────────────────────────────────────────────

{
  // Punt 1: de lijst van maandvragen ligt naast de aanroepen met maandStart in de orchestrator.
  const orch = readFileSync("lib/sync/orchestrator.ts", "utf8");
  // De drie historievragen vragen `historieVan` (het venster van de maandlaag, of 24 maanden; planHistorie).
  // Het detail (DETAIL_GETTERS, 24 maanden sinds 11 december 2026) vraagt `detailVan`, met dezelfde regel.
  const metMaandStart = [...new Set([...orch.matchAll(/\b(get[A-Za-z]+)\(credentials, customerId, (?:maandStart|historieVan|detailVan|maandagVanWeek\((?:maandStart|historieVan)\))/g)].map((m) => m[1]))].sort();
  check("W9 MAANDVENSTER_GETTERS is precies de lijst getters die maandStart, historieVan of detailVan vragen", JSON.stringify(metMaandStart) === JSON.stringify([...MAANDVENSTER_GETTERS].sort()), `${metMaandStart} / ${MAANDVENSTER_GETTERS}`);
  check("W9 elke maandgetter voedt een dataset", MAANDVENSTER_GETTERS.every((g) => Object.values(FETCH_SOURCE_BY_DATASET).some((b) => b.includes(g))));
  check("W9 de maanddatasets: o.a. zoekwoorden, zoektermen, landen; niet het uurschema of de metadata",
    ["ads_keyword_performance_monthly", "ads_search_terms_monthly", "ads_country_monthly", "ads_account_monthly"].every((d) => MAANDVENSTER_DATASETS.includes(d))
    && !MAANDVENSTER_DATASETS.includes("ads_ad_schedule_performance") && !MAANDVENSTER_DATASETS.includes("ads_campaign_metadata"));

  // Punt 5: opgeslagen campagnes.
  const opg = opgeslagenGepauzeerd([
    { campaign_name: "Pauze", campaign_type: "SEARCH", campaign_status: "PAUSED", month: "2026-02-01" },
    { campaign_name: "Weg", campaign_type: "SEARCH", campaign_status: "ENABLED", month: "2026-03-01" },
    { campaign_name: "Later weg", campaign_type: "SEARCH", campaign_status: "PAUSED", month: "2026-01-01" },
    { campaign_name: "Later weg", campaign_type: "SEARCH", campaign_status: "REMOVED", month: "2026-04-01" },
    { campaign_name: "Vers", campaign_type: "SEARCH", campaign_status: "PAUSED", month: "2026-02-01" },
  ], ["Vers"]);
  check("W9 opgeslagenGepauzeerd: alleen gepauzeerd volgens de nieuwste maand, niet wat de verse data al kent",
    JSON.stringify(opg.map((c) => c.campaignName)) === JSON.stringify(["Pauze"]), JSON.stringify(opg));

  // Punt 15: de gezondheidscheck telt een overgeslagen dataset niet als "0 rijen".
  const deel = deelDatasetsIn([
    { name: "ads_negative_keywords", rows: 0, success: true, overgeslagen: "x", laag: { volledigOp: "2026-12-04T08:20:00Z" } },
    { name: "ads_pmax_placements", rows: 0, success: true },
    { name: "ads_account_monthly", rows: 5, success: true },
    { name: "ads_keyword_performance_monthly", rows: 0, success: false, error: "x" },
  ]);
  check("W9 de gezondheidscheck: overgeslagen apart, niet bij de lege datasets",
    deel.leeg.map((d: { name: string }) => d.name).join() === "ads_pmax_placements" && deel.overgeslagen.length === 1 && deel.failed.length === 1 && deel.okCount === 3);
  check("W9 verify-sync-health gebruikt de uitsplitsing", /deelDatasetsIn\(run\.dataset_results\)/.test(readFileSync("scripts/verify-sync-health.mjs", "utf8")));
}

async function main() {
  await terugval();
  await keten();
  const { passed, failed } = uitslag();
  console.log(`\nwekelijkse-laag: ${passed} geslaagd, ${failed} gefaald`);
  if (failed > 0) process.exit(1);
}

main().catch((e: unknown) => { console.error(e); process.exit(1); });
