// Test: de conversieacties in de sync (blok C6/D1, migratie 127, GEDRAAID op 9 december 2026).
// Draaien: tsx --tsconfig ./tsconfig.json lib/sync/__conversieacties_sync_test.ts
//
//   K1  het venster van de maandvraag: de eerste keer het hele syncvenster, daarna alleen de nieuwe maanden
//       (twee maanden naloop), nooit vóór het begin van de sync
//   K2  zonder migratie 127: geen enkele Google-vraag en geen mislukte dataset (beperkte modus)
//   K3  met 127: beide tabellen geschreven met de sleutels van de migratie; een mislukte lijst is "ophalen
//       mislukt" en houdt de maandreeks niet tegen
//   K4  de mapping van een REST-rij (camelCase, int64 als tekst) en het id uit de resourcenaam
//   K5  de vragen: alle velden die de meetdiagnose leest, en bij segments.conversion_action alleen
//       conversiemetrieken (kosten en klikken zijn daar volgens v23 niet te selecteren)
//   K6  syncClient tegen de nep-API: met de tabel twee vragen en twee geslaagde datasets; zonder de tabel nul

import { FakeSupabase } from "../decision/__fake_supabase";
import { installeerNepFetch, maakCheck, wisKanaalEnv, type NepRegel, type NepVerzoek } from "./__nep_api";
import { syncClient } from "./orchestrator";
import { CONVERSIEACTIES_NALOOP_MAANDEN, actieRijen, conversieVenster, maandRijen, syncConversieacties, type ConversieSyncDeps } from "./conversieacties";
import { conversieactieIdUitResource, conversieactieUitRij, type ConversieactieMaandRij, type GoogleAdsConversionAction } from "../api/google-ads";
import { readFileSync } from "node:fs";

const { check, uitslag } = maakCheck();

// ── K1 ──────────────────────────────────────────────────────────────────────
check("K1 de eerste keer: het hele venster", JSON.stringify(conversieVenster("2025-11-01", "2026-12-06", null)) === JSON.stringify({ vanaf: "2025-11-01", tot: "2026-12-06" }));
check("K1 daarna: twee maanden vóór de laatste opgeslagen maand", CONVERSIEACTIES_NALOOP_MAANDEN === 2 && conversieVenster("2025-11-01", "2026-12-06", "2026-12-01").vanaf === "2026-10-01");
check("K1 nooit vóór het begin van de sync", conversieVenster("2026-11-15", "2026-12-06", "2026-12-01").vanaf === "2026-11-15");

// ── K2, K3: met ingespoten I/O ───────────────────────────────────────────────
const actie = (over: Partial<GoogleAdsConversionAction> = {}): GoogleAdsConversionAction => ({
  id: "101", name: "Telefoonverkoop", category: "PURCHASE", status: "ENABLED", type: "UPLOAD_CALLS", primaryForGoal: true,
  origin: "CALL_FROM_ADS", countingType: "MANY_PER_CLICK", includeInConversionsMetric: true, defaultValue: 20, alwaysUseDefaultValue: true, ...over,
});
const maandRij = (over: Partial<ConversieactieMaandRij> = {}): ConversieactieMaandRij => ({
  maand: "2026-11-01", campaignId: "11", campaignName: "Search Kappa", conversieactieId: "101", conversieactieNaam: "Telefoonverkoop",
  conversies: 40, waarde: 800, alleConversies: 41, alleWaarde: 820, ...over,
});
function deps(over: Partial<ConversieSyncDeps> & { log?: string[] } = {}): ConversieSyncDeps & { log: string[] } {
  const log = over.log ?? [];
  return {
    clientId: "gads-1", startDate: "2025-11-01", endDate: "2026-12-06", nu: "2026-12-09T08:20:00Z",
    leesStand: async () => ({ ontbreekt: false, laatsteMaand: null }),
    google: {
      acties: async () => { log.push("acties"); return [actie()]; },
      maanden: async (vanaf, tot) => { log.push(`maanden ${vanaf}..${tot}`); return [maandRij(), maandRij({ campaignId: "12" })]; },
    },
    schrijfActies: async (rijen) => { log.push(`schrijf acties ${rijen.length}`); return rijen.length; },
    schrijfMaanden: async (rijen) => { log.push(`schrijf maanden ${rijen.length}`); return rijen.length; },
    ...over,
    log,
  };
}

async function zuiver() {
  const zonder = deps({ leesStand: async () => ({ ontbreekt: true }) });
  const u0 = await syncConversieacties(zonder);
  check("K2 zonder 127: overgeslagen met de reden", "overgeslagen" in u0 && /migratie 127/.test(u0.overgeslagen));
  check("K2 zonder 127: geen enkele Google-vraag", zonder.log.length === 0, zonder.log.join(","));

  const met = deps({ leesStand: async () => ({ ontbreekt: false, laatsteMaand: "2026-11-01" }) });
  const u1 = await syncConversieacties(met);
  check("K3 met 127: twee geslaagde datasets", "resultaten" in u1 && u1.resultaten.every((r) => r.success) && u1.resultaten.map((r) => r.name).join() === "ads_conversion_actions,ads_conversion_action_monthly", JSON.stringify(u1));
  check("K3 alleen de nieuwe maanden gevraagd", met.log.includes("maanden 2026-09-01..2026-12-06"), met.log.join(","));

  const fout = deps({ google: { acties: async () => { throw new Error("Google Ads API error (429): RESOURCE_EXHAUSTED quotaError.RESOURCE_EXHAUSTED"); }, maanden: async () => [maandRij()] } });
  const u2 = await syncConversieacties(fout);
  const [lijst, reeks] = "resultaten" in u2 ? u2.resultaten : [];
  check("K3 een mislukte lijst is 'ophalen mislukt', met de kern van de fout", lijst?.success === false && /^ophalen mislukt: getConversionActions \(.*429/.test(lijst?.error ?? ""), JSON.stringify(lijst));
  check("K3 de maandreeks gaat toch door", reeks?.success === true && reeks.rows === 1, JSON.stringify(reeks));

  const schrijfFout = deps({ schrijfMaanden: async () => { throw new Error("ads_conversion_action_monthly: 1 van de 1 chunk(s) mislukt"); } });
  const u3 = await syncConversieacties(schrijfFout);
  check("K3 een mislukte schrijfactie is een mislukte dataset", "resultaten" in u3 && u3.resultaten[1].success === false && /chunk/.test(u3.resultaten[1].error ?? ""));

  const rijen = actieRijen([actie(), actie({ id: "" })], "gads-1", "nu");
  check("K3 de actierij: de kolommen van de migratie, zonder first_seen_at (die zet de database)", rijen.length === 1
    && ["client_id", "conversion_action_id", "name", "status", "type", "origin", "category", "primary_for_goal", "include_in_conversions_metric", "counting_type", "default_value", "always_use_default_value", "attribution_model", "click_through_lookback_window_days", "ga4_event_name", "synced_at"].every((k) => k in rijen[0])
    && !("first_seen_at" in rijen[0]), JSON.stringify(rijen[0]));
  const dubbel = maandRijen([maandRij(), maandRij({ conversies: 2, waarde: 40, alleConversies: 2, alleWaarde: 40 })], "gads-1", "nu");
  check("K3 dezelfde sleutel twee keer: opgeteld, één rij", dubbel.length === 1 && dubbel[0].conversions === 42 && dubbel[0].conversions_value === 840, JSON.stringify(dubbel));
  const mig = readFileSync("scripts/migrations/127_google_conversieacties.sql", "utf8");
  // Pakket 1 (migratie 135): het laatste signaal van een actie (last_request_at, last_conversion_date) als kolommen.
  const mig135 = readFileSync("scripts/migrations/135_google_sync_pakket1.sql", "utf8");
  const heeftKolom = (k: string) => new RegExp(`\\n\\s+${k}\\s`).test(mig) || new RegExp(`alter table ads_conversion_actions add column if not exists ${k}\\s`).test(mig135);
  check("K3 de migratie heeft elke kolom die de sync schrijft", [...Object.keys(rijen[0]), ...Object.keys(dubbel[0])].every(heeftKolom),
    [...Object.keys(rijen[0]), ...Object.keys(dubbel[0])].filter((k) => !heeftKolom(k)).join(","));
  check("K3 de migratie: GEDRAAID, RLS aan, alleen een leespolicy", /STATUS: GEDRAAID op 9 december 2026/.test(mig) && /enable row level security/.test(mig) && /for select using \(client_id in \(select app_zichtbare_klanten\(\)\)\)/.test(mig) && !/for (?:insert|update|delete|all)\b/i.test(mig));
  check("K3 de unieke sleutels van de migratie zijn die van de upserts", /primary key \(client_id, conversion_action_id\)/.test(mig) && /unique \(client_id, month, campaign_id, conversion_action_id\)/.test(mig));

  // K4
  const rest = conversieactieUitRij({ conversionAction: {
    id: "555", name: "GA4 aankoop", category: "PURCHASE", status: "ENABLED", type: "GOOGLE_ANALYTICS_4_PURCHASE", primaryForGoal: true,
    origin: "WEBSITE", countingType: "ONE_PER_CLICK", includeInConversionsMetric: true,
    valueSettings: { defaultValue: 1, alwaysUseDefaultValue: false },
    attributionModelSettings: { attributionModel: "GOOGLE_SEARCH_ATTRIBUTION_DATA_DRIVEN" }, clickThroughLookbackWindowDays: "30",
    googleAnalytics4Settings: { eventName: "purchase" },
  } });
  check("K4 de REST-rij: alle velden", rest.id === "555" && rest.primaryForGoal && rest.origin === "WEBSITE" && rest.countingType === "ONE_PER_CLICK" && rest.includeInConversionsMetric === true
    && rest.defaultValue === 1 && rest.alwaysUseDefaultValue === false && rest.clickThroughLookbackWindowDays === 30 && rest.ga4EventName === "purchase", JSON.stringify(rest));
  check("K4 zonder de nieuwe velden blijft de oude vorm werken", conversieactieUitRij({ conversionAction: { id: "1", name: "x", category: "LEAD", status: "ENABLED", type: "WEBPAGE", primaryForGoal: "false" } }).primaryForGoal === false);
  check("K4 het id uit de resourcenaam", conversieactieIdUitResource("customers/123/conversionActions/456") === "456" && conversieactieIdUitResource("789") === "789");
}

// ── K5, K6: de echte vragen, tegen de nep-API ───────────────────────────────

const TOKEN = "https://oauth2.googleapis.com/token";
const gaql = (v: NepVerzoek) => { try { return String((JSON.parse(v.body) as { query?: string }).query ?? "").replace(/\s+/g, " "); } catch { return ""; } };
const isStroom = (v: NepVerzoek) => v.url.includes("googleAds:searchStream");
const isLijst = (q: string) => /FROM conversion_action\b/.test(q);
const isReeks = (q: string) => /FROM campaign\b/.test(q) && /segments\.conversion_action\b/.test(q) && /segments\.month/.test(q);

const regels: NepRegel[] = [
  { naam: "token", past: (v) => v.url === TOKEN, antwoord: { json: { access_token: "at", expires_in: 3600, token_type: "Bearer" } } },
  { naam: "lijst", past: (v) => isStroom(v) && isLijst(gaql(v)), antwoord: { json: [{ results: [{ conversionAction: { id: "101", name: "Telefoonverkoop", category: "PURCHASE", status: "ENABLED", type: "UPLOAD_CALLS", primaryForGoal: true, includeInConversionsMetric: true, valueSettings: { defaultValue: 20, alwaysUseDefaultValue: true } } }] }] } },
  { naam: "reeks", past: (v) => isStroom(v) && isReeks(gaql(v)), antwoord: { json: [{ results: [{ campaign: { id: "11", name: "Search Kappa" }, segments: { month: "2026-11-01", conversionAction: "customers/1112223334/conversionActions/101", conversionActionName: "Telefoonverkoop" }, metrics: { conversions: 40, conversionsValue: 800, allConversions: 41, allConversionsValue: 820 } }] }] } },
  { naam: "rest", past: isStroom, antwoord: { json: [] } },
];

async function metNep() {
  wisKanaalEnv();
  const nep = installeerNepFetch(regels);
  const run = async (metTabel: boolean, token: string) => {
    await nep.wachtTotStil();
    nep.zet(regels);
    const sb = new FakeSupabase({ upsertOpSleutel: true });
    sb.faalOp("google_dag_stand", "Could not find the table 'public.google_dag_stand' in the schema cache");
    if (!metTabel) sb.faalOp("ads_conversion_action_monthly", "Could not find the table 'public.ads_conversion_action_monthly' in the schema cache");
    const res = await syncClient({ supabase: sb as never, credentials: { clientId: "a", clientSecret: "b", refreshToken: token, developerToken: "d" },
      clientId: "gads-1112223334", customerId: "1112223334", syncType: "manual", startDate: "2025-11-01", endDate: "2026-12-06" });
    await nep.wachtTotStil();
    const vragen = nep.verzoeken.filter(isStroom).map(gaql);
    return { sb, res, vragen, onbekend: nep.onbekend.length };
  };

  const met = await run(true, "rt-conv-met");
  const lijst = met.vragen.find(isLijst) ?? "";
  const reeks = met.vragen.find(isReeks) ?? "";
  // K5: de velden van v23 (developers.google.com/google-ads/api/fields/v23/conversion_action, 9 december 2026).
  const VELDEN = ["id", "name", "category", "status", "type", "primary_for_goal", "origin", "counting_type", "include_in_conversions_metric",
    "value_settings.default_value", "value_settings.always_use_default_value", "attribution_model_settings.attribution_model",
    "click_through_lookback_window_days", "google_analytics_4_settings.event_name"];
  check("K5 de lijst vraagt elk veld dat de meetdiagnose leest", VELDEN.every((v) => lijst.includes(`conversion_action.${v}`)), VELDEN.filter((v) => !lijst.includes(`conversion_action.${v}`)).join(","));
  check("K5 de reeks: alleen conversiemetrieken bij segments.conversion_action", /metrics\.conversions\b/.test(reeks) && /metrics\.all_conversions\b/.test(reeks) && !/cost_micros|metrics\.clicks|metrics\.impressions/.test(reeks), reeks);
  check("K5 de reeks vraagt het venster van de sync (eerste keer)", /BETWEEN '2025-11-01' AND '2026-12-06'/.test(reeks), reeks);
  // K6
  const dsNamen = met.res.datasetResults.filter((d) => d.name.startsWith("ads_conversion")).map((d) => `${d.name}:${d.success}:${d.rows}`);
  check("K6 met de tabel: twee geslaagde datasets", dsNamen.join() === "ads_conversion_actions:true:1,ads_conversion_action_monthly:true:1", dsNamen.join());
  const rij = (met.sb.tables.ads_conversion_actions ?? [])[0];
  check("K6 de actie staat erin met primair, telling en waarde", rij?.name === "Telefoonverkoop" && rij.primary_for_goal === true && rij.always_use_default_value === true && rij.default_value === 20, JSON.stringify(rij));
  const mrij = (met.sb.tables.ads_conversion_action_monthly ?? [])[0];
  check("K6 de maandrij: id uit de resourcenaam", mrij?.conversion_action_id === "101" && mrij.conversions === 40 && mrij.month === "2026-11-01", JSON.stringify(mrij));
  check("K6 precies twee conversievragen", met.vragen.filter((q) => isLijst(q) || isReeks(q)).length === 2);
  check("K6 geen verzoek zonder regel", met.onbekend === 0);

  const zonder = await run(false, "rt-conv-zonder");
  check("K6 zonder de tabel: geen conversievraag", zonder.vragen.filter((q) => isLijst(q) || isReeks(q)).length === 0);
  check("K6 zonder de tabel: geen (mislukte) conversiedataset", !zonder.res.datasetResults.some((d) => d.name.startsWith("ads_conversion")));
}

zuiver().then(metNep).then(() => {
  const { passed, failed } = uitslag();
  console.log(`\nconversieacties sync: ${passed} geslaagd, ${failed} gefaald`);
  if (failed > 0) process.exit(1);
}, (e: unknown) => { console.error(e); process.exit(1); });
