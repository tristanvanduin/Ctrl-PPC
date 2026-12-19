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
  VERWACHT, beoordeelVolledigheid, analyseStartbesluit, databasisBlok, maandTerugVan, poortOntbreekt, profielUitTypen, afsluitOordeel,
  type Bereik, type Cadans, type PoortOpties, type DatasetOordeel, type Startbesluit, type VolledigheidInvoer,
} from "./volledigheid";
import { tijdzoneUitRun } from "./nacht-tijdzone";
import { addDays, today } from "@/lib/reporting-date";
import { logger } from "@/lib/logger";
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

/** Zoveel pagina's van 1000 rijen leest de dekkingstoets per tabel; daarboven geen toets voor die tabel (geen oordeel op een halve som). */
const DEKKING_MAX_PAGINAS = 30;

/** De kosten per maand van één tabel ("YYYY-MM-01" -> som) vanaf `vloer`; null bij een leesfout of te veel rijen. */
async function kostenPerMaand(supabase: SupabaseClient, tabel: string, kolom: string, clientId: string, vloer: string): Promise<Record<string, number> | null> {
  const uit: Record<string, number> = {};
  for (let p = 0; p < DEKKING_MAX_PAGINAS; p++) {
    const { data, error } = await supabase.from(tabel).select(`id, ${kolom}, cost`).eq("client_id", clientId).gte(kolom, vloer)
      .order("id", { ascending: true }).range(p * 1000, p * 1000 + 999);
    if (error) return null;
    const rijen = (data ?? []) as unknown as Rij[];
    for (const r of rijen) {
      const m = String(r[kolom] ?? "").slice(0, 10);
      if (m) uit[m] = (uit[m] ?? 0) + (Number(r.cost) || 0);
    }
    if (rijen.length < 1000) return uit;
  }
  return null;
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
  // De tijdzone (nieuwste run die hem draagt) en de start van de laatste (deels) geslaagde run: afsluitOordeel.
  const tijdzone = runRijen.map((r) => tijdzoneUitRun(r.dataset_results)).find((t) => !!t) ?? null;
  const laatsteSyncStart = runRijen.find((r) => r.status === "success" || r.status === "partial")?.started_at;

  const metDatum = VERWACHT.filter((v) => v.datumkolom && v.korrel !== "dag");
  const metDekking = VERWACHT.filter((v) => v.dekking && v.datumkolom);
  const [bereiken, dagRes, startRes, typeRes, settingsRes, vsRes, sommen] = await Promise.all([
    Promise.all(metDatum.map((v) => bereikVan(supabase, v.tabel, v.datumkolom, clientId))),
    supabase.from("google_dag_stand").select("tabel, vanaf, tot").eq("client_id", clientId),
    supabase.from("ads_account_monthly").select("month").eq("client_id", clientId).gt("cost", 0).order("month", { ascending: true }).limit(1),
    supabase.from("ads_campaign_monthly").select("campaign_type, month, cost").eq("client_id", clientId).gte("month", vloer).gt("cost", 0).limit(5000),
    supabase.from("client_settings").select("checkout_action_map").eq("client_id", clientId).maybeSingle(),
    supabase.from("ads_country_monthly").select("month").eq("client_id", clientId).eq("country_code", "US").gte("month", vloer).gt("cost", 0).limit(1),
    Promise.all(metDekking.map((v) => kostenPerMaand(supabase, v.tabel, v.datumkolom, clientId, vloer).catch(() => null))),
  ]);

  const aanwezig: Record<string, Bereik | null> = {};
  metDatum.forEach((v, i) => { aanwezig[v.tabel] = bereiken[i]; });
  const dagStand: Record<string, Bereik | null> = {};
  for (const r of (dagRes.error ? [] : dagRes.data ?? []) as Rij[]) {
    dagStand[String(r.tabel)] = { van: String(r.vanaf ?? "").slice(0, 10) || null, tot: String(r.tot ?? "").slice(0, 10) || null };
  }
  const typeRijen = (typeRes.error ? [] : typeRes.data ?? []) as Rij[];
  const typen = new Set(typeRijen.map((r) => String(r.campaign_type ?? "").toUpperCase()));
  // Kosten per type per maand voor de dekkingstoets; alleen als de lezing compleet was (niet afgekapt op 5000).
  const kostenPerType: Record<string, Record<string, number>> = {};
  for (const r of typeRijen) {
    const t = String(r.campaign_type ?? "").toUpperCase(), m = String(r.month ?? "").slice(0, 10);
    if (!t || !m) continue;
    (kostenPerType[t] ??= {})[m] = (kostenPerType[t][m] ?? 0) + (Number(r.cost) || 0);
  }
  const detailKosten: Record<string, Record<string, number> | undefined> = {};
  metDekking.forEach((v, i) => { detailKosten[v.tabel] = sommen[i] ?? undefined; });
  const kaart = (settingsRes.data as Rij | null)?.checkout_action_map;
  const profiel = profielUitTypen(typen, {
    checkout: !!kaart && typeof kaart === "object" && Object.keys(kaart as object).some((k) => k !== "trechter"),
    regio: ((vsRes.data ?? []) as Rij[]).length > 0,
  });
  const start = String(((startRes.data ?? []) as Rij[])[0]?.month ?? "").slice(0, 10);

  return {
    eind, accountStart: /^\d{4}-\d{2}-\d{2}$/.test(start) ? start : null,
    aanwezig, dagStand, profiel, laatsteOphaal,
    historieVan: laag?.historieVan ?? null, detailVan: laag?.detailVan ?? null, uurschemaVan: laag?.uurschemaVan ?? null,
    ...(typeRes.error || typeRijen.length >= 5000 ? {} : { kostenPerType, detailKosten }),
    tijdzone, laatsteSyncStart: typeof laatsteSyncStart === "string" ? laatsteSyncStart : null,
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
  const afsluit = afsluitOordeel(inp, cadans);
  const oordelen = [...beoordeelVolledigheid(inp), ...(afsluit ? [afsluit] : [])];
  return { oordelen, besluit: analyseStartbesluit(oordelen, cadans), blok: databasisBlok(oordelen, cadans) };
}

/**
 * De volledigheid met één oordeel erbij dat pas tijdens de analyse ontstaat (de zoektermen van vorig jaar, live gelezen:
 * zoektermenVorigJaarOordeel). Vervangt een eerder oordeel met dezelfde tabel; het besluit en het blok opnieuw. Zo'n
 * oordeel is nooit een gat, dus het besluit verandert er niet door. Zuiver.
 */
export function metExtraOordeel(v: VolledigheidVoorAnalyse, oordeel: DatasetOordeel, cadans: Cadans): VolledigheidVoorAnalyse {
  const oordelen = [...v.oordelen.filter((o) => o.tabel !== oordeel.tabel), oordeel];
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
export function bewaakUitvoer(tekst: string, v: VolledigheidVoorAnalyse | undefined, cadans: Cadans, opties: PoortOpties = {}): { tekst: string; vervangen: number } {
  if (!v) return { tekst, vervangen: 0 };
  const { tekst: schoon, vervangen } = poortOntbreekt(tekst, v.oordelen, cadans, opties);
  const regel = v.besluit.regel;
  return { tekst: regel ? `> ${regel}\n\n${schoon}` : schoon, vervangen: vervangen.length };
}

/** Het Databasis-blok en de tekstpoort voor een losse Google-analyse of de synthese (googleTekstPoort). */
export interface GoogleTekstPoort {
  /** Het Databasis-blok, of null (geen Google-sync, demo, terugtest, leesfout). */
  blok: string | null;
  /** De systeemprompt met het Databasis-blok erachter (ongewijzigd zonder blok). */
  metBlok(prompt: string): string;
  /** De tekstpoort op één uitvoertekst, met de vaste regel bovenaan bij een gat (bewaakUitvoer). */
  bewaak(tekst: string): string;
  /** De tekstpoort op elke tekst in een gestructureerde uitvoer (JSON), zonder regel bovenaan. */
  bewaakDiep<T>(waarde: T): T;
}

/** Elke tekst in een waarde door `f`, de vorm blijft. Zuiver. */
function opElkeTekst<T>(waarde: T, f: (s: string) => string): T {
  if (typeof waarde === "string") return f(waarde) as unknown as T;
  if (Array.isArray(waarde)) return waarde.map((x) => opElkeTekst(x, f)) as unknown as T;
  if (waarde && typeof waarde === "object") {
    return Object.fromEntries(Object.entries(waarde as Record<string, unknown>).map(([k, v]) => [k, opElkeTekst(v, f)])) as T;
  }
  return waarde;
}

/**
 * De tekstpoort op een opgeslagen stapuitvoer (JSON als tekst) of op het technische deel: elke tekst erin langs
 * poortOntbreekt, zonder regel bovenaan. JSON blijft geldige JSON (eerst lezen, dan elke tekst, dan weer schrijven); geen
 * JSON: de tekst zelf. Zonder volledigheid (demo, terugtest) ongewijzigd. Jury maandrun 17 december 2026, verbeterpunt 8:
 * bewaakUitvoer liep alleen over het klantdocument, niet over structured, technisch en de stappen. Zuiver.
 */
export function bewaakOpgeslagen(tekst: string, v: VolledigheidVoorAnalyse | undefined, cadans: Cadans): string {
  if (!v) return tekst;
  const poort = (s: string) => poortOntbreekt(s, v.oordelen, cadans).tekst;
  const t = tekst.trim();
  if (t.startsWith("{") || t.startsWith("[")) {
    try {
      const ruimte = /^\s*[[{]\s*\n/.test(tekst) ? 2 : undefined;
      return JSON.stringify(opElkeTekst(JSON.parse(t), poort), null, ruimte);
    } catch { /* geen JSON: als tekst */ }
  }
  return poort(tekst);
}

/** De tekstpoort zonder te lezen (voor de toets en voor googleTekstPoort). Zuiver. */
export function maakGoogleTekstPoort(v: VolledigheidVoorAnalyse | undefined, cadans: Cadans): GoogleTekstPoort {
  return {
    blok: v?.blok ?? null,
    metBlok: (prompt) => (v ? `${prompt}\n\n${v.blok}` : prompt),
    bewaak: (tekst) => bewaakUitvoer(tekst, v, cadans).tekst,
    bewaakDiep: (waarde) => (v ? opElkeTekst(waarde, (s) => poortOntbreekt(s, v.oordelen, cadans).tekst) : waarde),
  };
}

/**
 * Voor elke analyse met een Google-bron buiten weekly/biweekly/monthly/Second Opinion (review 11 december 2026: de
 * losse analyses en de synthese kregen geen Databasis-blok en geen tekstpoort, en daar kon "data ontbreekt voor een
 * volledig beeld" nog gewoon staan). Een leesfout breekt de analyse niet af: dan geen blok en geen poort, met een logregel.
 * lib/sync/__volledigheid_routes_test.ts eist hem in elke route in app/api/analysis met een Google-bron en een modelaanroep.
 */
export async function googleTekstPoort(supabase: SupabaseClient, clientId: string, cadans: Cadans): Promise<GoogleTekstPoort> {
  const v = await volledigheidVoorAnalyse(supabase, clientId, cadans).catch((e: unknown) => {
    logger.warn(`[volledigheid] ${cadans} ${clientId}: niet te lezen, geen Databasis-blok (${e instanceof Error ? e.message : String(e)})`);
    return undefined;
  });
  return maakGoogleTekstPoort(v, cadans);
}
