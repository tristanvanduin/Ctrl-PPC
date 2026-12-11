// De lezer van de volledigheidscontrole (lib/sync/volledigheid.ts): alleen SELECTs, per klant.
//
// WAT HIJ LEEST. Per tabel uit VERWACHT de vroegste en laatste datum (twee kleine SELECTs op een geindexeerde
// (client_id, datum)-kolom), google_dag_stand voor de dagopslag, de eerste maand met kosten (het begin van het
// account), wat het account heeft (de campagnetypes met kosten in de laatste 24 maanden, de checkoutkaart, kosten in
// de VS) en de laatste ophaal per dataset uit sync_runs. NIET ads_dimension_availability: die zei tot 11 december 2026
// voor elke dataset "13 maanden" ongeacht wat er stond.
//
// WANNEER NIETS. Een klant zonder enige Google-sync (demo- en toets-klanten worden geseed) krijgt undefined: geen
// Databasis-blok en geen poort, zodat de evaluatieset en de toetsset niet veranderen (zelfde regel als
// bronStandenVoorLezer in lib/sync/wekelijkse-laag.ts). In een terugtest ook niet: de stand is die van vandaag.

import type { SupabaseClient } from "@supabase/supabase-js";
import { laagStandUitRuns, MAANDLAAG, LAAG_STAND_RUNS } from "./wekelijkse-laag";
import {
  VERWACHT, beoordeelVolledigheid, analyseStartbesluit, databasisBlok, maandTerugVan, poortOntbreekt,
  type Bereik, type Cadans, type DatasetOordeel, type Startbesluit, type Voorwaarde, type VolledigheidInvoer,
} from "./volledigheid";
import { addDays, today } from "@/lib/reporting-date";
import { actieveTerugtest } from "@/lib/terugtest/actief";

type Rij = Record<string, unknown>;

/** Vroegste en laatste waarde van een datumkolom; null zonder rijen of bij een leesfout (ontbrekende tabel). */
async function bereikVan(supabase: SupabaseClient, tabel: string, kolom: string, clientId: string): Promise<Bereik | null> {
  const een = async (oplopend: boolean): Promise<string | null> => {
    const { data, error } = await supabase.from(tabel).select(kolom).eq("client_id", clientId).order(kolom, { ascending: oplopend }).limit(1);
    if (error) return null;
    const v = (data as unknown as Rij[] | null)?.[0]?.[kolom];
    return v ? String(v).slice(0, 10) : null;
  };
  const [van, tot] = await Promise.all([een(true), een(false)]);
  return van && tot ? { van, tot } : null;
}

/** Leest de invoer van de volledigheidscontrole voor één klant. undefined: geen Google-sync (demo/toets). */
export async function leesVolledigheidInvoer(supabase: SupabaseClient, clientId: string, nu: string = today()): Promise<VolledigheidInvoer | undefined> {
  const eind = addDays(nu, -1);
  const vloer = maandTerugVan(eind, 24);

  const { data: runs, error: runFout } = await supabase.from("sync_runs").select("dataset_results, started_at, status")
    .eq("client_id", clientId).order("started_at", { ascending: false }).limit(LAAG_STAND_RUNS);
  if (runFout) throw new Error(`sync_runs: ${runFout.message}`);
  const runRijen = (runs ?? []) as Array<{ dataset_results?: unknown; started_at?: unknown; status?: unknown }>;
  if (runRijen.length === 0) return undefined;

  // De laatste ophaal per dataset: de nieuwste run die hem noemt, een overgeslagen eenheid telt als geslaagd.
  const laatsteOphaal: Record<string, { success: boolean; error?: string | null }> = {};
  for (const run of runRijen) {
    if (run.status === "running") continue;
    for (const r of (Array.isArray(run.dataset_results) ? run.dataset_results : []) as Rij[]) {
      const naam = typeof r.name === "string" ? r.name : "";
      if (!naam || laatsteOphaal[naam]) continue;
      laatsteOphaal[naam] = { success: r.success === true, error: typeof r.error === "string" ? r.error : null };
    }
  }
  const laag = laagStandUitRuns(runRijen).get(MAANDLAAG);

  const metDatum = VERWACHT.filter((v) => v.datumkolom && v.korrel !== "dag");
  const [bereiken, dagRes, startRes, typeRes, settingsRes, vsRes] = await Promise.all([
    Promise.all(metDatum.map((v) => bereikVan(supabase, v.tabel, v.datumkolom, clientId))),
    supabase.from("google_dag_stand").select("tabel, vanaf, tot").eq("client_id", clientId),
    supabase.from("ads_account_monthly").select("month").eq("client_id", clientId).gt("cost", 0).order("month", { ascending: true }).limit(1),
    supabase.from("ads_campaign_monthly").select("campaign_type").eq("client_id", clientId).gte("month", vloer).gt("cost", 0).limit(5000),
    supabase.from("client_settings").select("checkout_action_map").eq("client_id", clientId).maybeSingle(),
    supabase.from("ads_country_monthly").select("month").eq("client_id", clientId).eq("country_code", "US").gte("month", vloer).gt("cost", 0).limit(1),
  ]);

  const aanwezig: Record<string, Bereik | null> = {};
  metDatum.forEach((v, i) => { aanwezig[v.tabel] = bereiken[i]; });
  const dagStand: Record<string, Bereik | null> = {};
  for (const r of (dagRes.error ? [] : dagRes.data ?? []) as Rij[]) {
    dagStand[String(r.tabel)] = { van: String(r.vanaf ?? "").slice(0, 10) || null, tot: String(r.tot ?? "").slice(0, 10) || null };
  }
  const typen = new Set(((typeRes.data ?? []) as Rij[]).map((r) => String(r.campaign_type ?? "").toUpperCase()));
  const kaart = (settingsRes.data as Rij | null)?.checkout_action_map;
  const profiel: Record<Voorwaarde, boolean> = {
    pmax: typen.has("PERFORMANCE_MAX"),
    video: typen.has("VIDEO") || typen.has("DEMAND_GEN") || typen.has("PERFORMANCE_MAX"),
    shopping: typen.has("SHOPPING") || typen.has("PERFORMANCE_MAX"),
    zoeken: typen.has("SEARCH"),
    checkout: !!kaart && typeof kaart === "object" && Object.keys(kaart as object).some((k) => k !== "trechter"),
    regio: ((vsRes.data ?? []) as Rij[]).length > 0,
  };
  const start = String(((startRes.data ?? []) as Rij[])[0]?.month ?? "").slice(0, 10);

  return {
    eind, accountStart: /^\d{4}-\d{2}-\d{2}$/.test(start) ? start : null,
    aanwezig, dagStand, profiel, laatsteOphaal,
    historieVan: laag?.historieVan ?? null, detailVan: laag?.detailVan ?? null,
  };
}

export interface VolledigheidVoorAnalyse {
  oordelen: DatasetOordeel[];
  besluit: Startbesluit;
  /** Het Databasis-blok voor de prompt. */
  blok: string;
}

/**
 * De volledigheid voor een analyse van deze cadans. undefined: geen Google-sync of een terugtest (dan geen blok en
 * geen poort). Een leesfout gooit niet: dan undefined met een logregel bij de aanroeper (de analyse gaat door zoals
 * vóór deze controle).
 */
export async function volledigheidVoorAnalyse(supabase: SupabaseClient, clientId: string, cadans: Cadans): Promise<VolledigheidVoorAnalyse | undefined> {
  if (actieveTerugtest()) return undefined;
  const inp = await leesVolledigheidInvoer(supabase, clientId);
  if (!inp) return undefined;
  const oordelen = beoordeelVolledigheid(inp);
  return { oordelen, besluit: analyseStartbesluit(oordelen, cadans), blok: databasisBlok(oordelen, cadans) };
}

/** De tekst van een weigering van een automatische run (409), voor generation_jobs en trigger-sops. */
export function uitstelreden(besluit: Startbesluit): string {
  return `Automatische analyse uitgesteld tot de data compleet is. ${besluit.regel ?? ""}`.trim();
}

/**
 * De poort vóór een analyse. Een AUTOMATISCHE run (triggeredBy "cron", lib/progress/gestart-door.ts) start niet zolang
 * een benodigde dataset een gat heeft dat de sync dicht: `weiger` is dan de reden (409). Een handmatige run mag, met
 * `regel` bovenaan de uitvoer. Zuiver.
 */
export function poortVoorAnalyse(v: VolledigheidVoorAnalyse | undefined, triggeredBy: string): { weiger: string | null; regel: string | null } {
  if (!v || v.besluit.automatisch) return { weiger: null, regel: null };
  if (triggeredBy === "cron") return { weiger: uitstelreden(v.besluit), regel: null };
  return { weiger: null, regel: v.besluit.regel };
}

/**
 * De tekstpoort op de uitvoer van een analyse: elke "data ontbreekt"-zin over iets dat er wel staat wordt vervangen door
 * de regel uit het Databasis-blok (poortOntbreekt), en bij een handmatige run met een gat staat de vaste regel bovenaan.
 * Zonder volledigheid (demo, terugtest) ongewijzigd. Zuiver.
 */
export function bewaakUitvoer(tekst: string, v: VolledigheidVoorAnalyse | undefined, cadans: Cadans): { tekst: string; vervangen: number } {
  if (!v) return { tekst, vervangen: 0 };
  const { tekst: schoon, vervangen } = poortOntbreekt(tekst, v.oordelen, cadans);
  const regel = v.besluit.regel;
  return { tekst: regel ? `> ${regel}\n\n${schoon}` : schoon, vervangen: vervangen.length };
}
