// De lezer voor de nachtsync per accounttijdzone (lib/sync/nacht-tijdzone.ts): alleen SELECTs op sync_runs en
// client_sync_status, geen Google-verzoek. De cron (app/api/sync/cron) en de ontdekking (app/api/cron/google-ontdekking)
// lezen hier elk uur hun stand.
//
// WAAROM UIT sync_runs EN GEEN EIGEN TABEL. De tijdzone van een account komt uit de maandvraag FROM customer
// (customer.time_zone, 0 operaties) en staat op de rij van de maandlaag in sync_runs.dataset_results (`laag.tijdzone`),
// naast historieVan en detailVan: geen migratie. De laatste geslaagde run en de laatste poging staan in dezelfde rijen.
// Gemeten 11 december 2026 (SELECT): 146 runs in 8 dagen, gemiddeld 1,3 kB dataset_results per run; tien dagen terug
// lezen is dus klein, ook elk uur.

import type { SupabaseClient } from "@supabase/supabase-js";
import { bureauTijdzone, nachtStandUitRuns, type NachtKlantStand } from "./nacht-tijdzone";
import { quotumDagStart, dagquotumInRuns, QUOTUM_OP } from "./quotum";

/** Zoveel dagen terug leest de stand. Wie langer niet gedraaid heeft, is voor het vangnet "nooit" (doet dus mee). */
export const NACHT_STAND_DAGEN = 10;
const PAGINA = 1000;
const MAX_PAGINAS = 20;
const IDS_PER_VRAAG = 100;

export async function leesNachtStand(
  db: SupabaseClient,
  clientIds: readonly string[],
  nuMs: number = Date.now(),
): Promise<{ standen: Map<string, NachtKlantStand>; fout: string | null }> {
  const ids = [...new Set(clientIds)];
  if (ids.length === 0) return { standen: new Map(), fout: null };
  const vanaf = new Date(nuMs - NACHT_STAND_DAGEN * 86_400_000).toISOString();
  const rijen: Array<{ client_id?: unknown; started_at?: unknown; status?: unknown; dataset_results?: unknown }> = [];
  try {
    for (let i = 0; i < ids.length; i += IDS_PER_VRAAG) {
      const deel = ids.slice(i, i + IDS_PER_VRAAG);
      for (let p = 0; p < MAX_PAGINAS; p++) {
        const { data, error } = await db.from("sync_runs")
          .select("id, client_id, started_at, status, dataset_results")
          .in("client_id", deel)
          .gte("started_at", vanaf)
          .order("started_at", { ascending: false })
          .order("id", { ascending: true })
          .range(p * PAGINA, p * PAGINA + PAGINA - 1);
        if (error) return { standen: new Map(), fout: error.message };
        const lijst = (data ?? []) as typeof rijen;
        rijen.push(...lijst);
        if (lijst.length < PAGINA) break;
        if (p === MAX_PAGINAS - 1) return { standen: new Map(), fout: `sync_runs afgekapt na ${MAX_PAGINAS * PAGINA} rijen` };
      }
    }
  } catch (e) {
    return { standen: new Map(), fout: e instanceof Error ? e.message : String(e) };
  }
  return { standen: nachtStandUitRuns(rijen), fout: null };
}

/** sync_runs.sync_type van een EERSTE sync die de cron start (nooit geprobeerde klant): zo telt de teller hem apart. */
export const CRON_EERSTE_SYNC_TYPE = "backfill";

/**
 * Hoeveel runs de cron deze quotumdag al startte (sync_runs, triggered_by 'cron', sinds quotumDagStart), en hoeveel
 * daarvan een eerste sync waren (sync_type CRON_EERSTE_SYNC_TYPE). De route rekent een eerste sync als
 * OPERATIES_PER_SYNC, de rest als OPERATIES_PER_NACHTSYNC (review 11 december 2026: alles als 100 onderschatte een uur
 * vol eerste syncs met een factor ~3).
 */
export async function leesCronRunsDezeQuotumdag(db: SupabaseClient, nuMs: number = Date.now()): Promise<{ aantal: number; eerste: number; fout: string | null }> {
  try {
    const { data, error } = await db.from("sync_runs").select("id, sync_type").eq("triggered_by", "cron")
      .gte("started_at", new Date(quotumDagStart(nuMs)).toISOString()).limit(10_000);
    if (error) return { aantal: 0, eerste: 0, fout: error.message };
    const rijen = (data ?? []) as Array<{ sync_type?: unknown }>;
    return { aantal: rijen.length, eerste: rijen.filter((r) => r.sync_type === CRON_EERSTE_SYNC_TYPE).length, fout: null };
  } catch (e) {
    return { aantal: 0, eerste: 0, fout: e instanceof Error ? e.message : String(e) };
  }
}

/**
 * Raakte een run deze quotumdag het DAGquotum, ook een deels geslaagde (review 11 december 2026)? Een 429 op het
 * dagquotum die alleen partial runs gaf, schreef nergens QUOTUM_OP (de orchestrator doet dat alleen bij failed, de cron
 * alleen voor klanten die hij niet meer startte), en de volgende uurrun liep er opnieuw tegenaan. Alleen een SELECT op
 * sync_runs (elke trigger) sinds quotumDagStart.
 */
export async function leesDagquotumRunsDezeQuotumdag(db: SupabaseClient, nuMs: number = Date.now()): Promise<{ op: boolean; fout: string | null }> {
  try {
    const { data, error } = await db.from("sync_runs").select("started_at, dataset_results").not("error_summary", "is", null)
      .gte("started_at", new Date(quotumDagStart(nuMs)).toISOString()).limit(2000);
    if (error) return { op: false, fout: error.message };
    return { op: dagquotumInRuns((data ?? []) as Array<{ started_at?: unknown; dataset_results?: unknown }>, nuMs), fout: null };
  } catch (e) {
    return { op: false, fout: e instanceof Error ? e.message : String(e) };
  }
}

/** De statusrijen die op QUOTUM_OP staan (voor quotumOpDezeQuotumdag in lib/sync/quotum.ts). */
export async function leesQuotumOpRijen(db: SupabaseClient): Promise<{ rijen: Array<{ last_sync_status: unknown; updated_at: unknown }>; fout: string | null }> {
  try {
    const { data, error } = await db.from("client_sync_status").select("last_sync_status, updated_at").eq("last_sync_status", QUOTUM_OP).limit(5000);
    if (error) return { rijen: [], fout: error.message };
    return { rijen: (data ?? []) as Array<{ last_sync_status: unknown; updated_at: unknown }>, fout: null };
  } catch (e) {
    return { rijen: [], fout: e instanceof Error ? e.message : String(e) };
  }
}

/**
 * Voor de ontdekking per bureau-tijdzone: per bureau met een actieve Google-koppeling de tijdzone (bureauTijdzone over de
 * accounttijdzones van zijn klanten) en de laatste run en poging uit google_ontdekking_stand (migratie 124). Alleen
 * SELECTs. Een leesfout geeft `fout` (de route ontdekt dan niets: dicht bij twijfel).
 */
export async function leesOntdekPlanning(db: SupabaseClient, nuMs: number = Date.now()): Promise<{
  bureaus: Array<{ agencyId: string; tijdzone: string | null; laatsteRun: string | null; laatstePoging: string | null }>;
  fout: string | null;
}> {
  try {
    const kop = await db.from("agency_connections").select("agency_id, status").eq("provider", "google_ads").eq("status", "actief");
    if (kop.error) return { bureaus: [], fout: kop.error.message };
    const ids = [...new Set(((kop.data ?? []) as { agency_id: unknown }[]).map((r) => String(r.agency_id)))];
    if (ids.length === 0) return { bureaus: [], fout: null };
    const acc = await db.from("accounts").select("agency_id, client_id").eq("source", "google-ads").in("agency_id", ids).limit(10_000);
    if (acc.error) return { bureaus: [], fout: acc.error.message };
    const klantenPer = new Map<string, string[]>();
    for (const r of (acc.data ?? []) as { agency_id: unknown; client_id: unknown }[]) {
      const a = String(r.agency_id);
      klantenPer.set(a, [...(klantenPer.get(a) ?? []), String(r.client_id)]);
    }
    const stand = await leesNachtStand(db, [...klantenPer.values()].flat(), nuMs);
    if (stand.fout) return { bureaus: [], fout: stand.fout };
    const ont = await db.from("google_ontdekking_stand").select("agency_id, laatste_run_at, laatste_poging_at");
    // Zonder migratie 124 geen stand: dan telt elk bureau als "nooit" (de ontdekking zelf draait dan in de beperkte modus).
    const ontStand = new Map<string, { run: string | null; poging: string | null }>();
    if (!ont.error) for (const r of (ont.data ?? []) as Record<string, unknown>[]) {
      ontStand.set(String(r.agency_id), { run: r.laatste_run_at ? String(r.laatste_run_at) : null, poging: r.laatste_poging_at ? String(r.laatste_poging_at) : null });
    }
    return {
      fout: null,
      bureaus: ids.map((agencyId) => ({
        agencyId,
        tijdzone: bureauTijdzone((klantenPer.get(agencyId) ?? []).map((c) => stand.standen.get(c)?.tijdzone ?? null)),
        laatsteRun: ontStand.get(agencyId)?.run ?? null,
        laatstePoging: ontStand.get(agencyId)?.poging ?? ontStand.get(agencyId)?.run ?? null,
      })),
    };
  } catch (e) {
    return { bureaus: [], fout: e instanceof Error ? e.message : String(e) };
  }
}
