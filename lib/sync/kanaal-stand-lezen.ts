// De laatste GESLAAGDE kanaalrun per klant en kanaal (Meta, LinkedIn, Microsoft), voor het analysevenster van die kanalen
// (kanaalVensterBesluit in lib/scheduler/sop-venster.ts, de cron /api/cron/trigger-sops). Alleen SELECTs op
// <kanaal>_sync_runs. Geslaagd is status "completed": een run met een mislukt deel (ophalen, invariant, projectie) staat
// op "failed" (lib/sync/kanaal-runs.ts, schrijfRun).

import type { SupabaseClient } from "@supabase/supabase-js";
import { KANAAL_TABELLEN, type SyncKanaal } from "./kanaal-runs";

/** Zoveel dagen terug: een maandanalyse heeft hoogstens een run van na de laatste dag van de vorige maand nodig. */
export const KANAAL_STAND_DAGEN = 40;
const IDS_PER_VRAAG = 100;
const MAX_RIJEN = 5000;

export type KanaalStand = Map<string, Partial<Record<SyncKanaal, string>>>;

/** Uit rijen van één runs-tabel (elke volgorde): per klant de nieuwste started_at met status completed. Puur. */
export function laatsteGeslaagdUitRijen(
  kanaal: SyncKanaal,
  rijen: ReadonlyArray<{ client_id?: unknown; started_at?: unknown; status?: unknown }>,
  uit: KanaalStand = new Map(),
): KanaalStand {
  for (const r of rijen) {
    if (r.status !== "completed" || typeof r.client_id !== "string" || typeof r.started_at !== "string") continue;
    const t = Date.parse(r.started_at);
    if (!Number.isFinite(t)) continue;
    const s = uit.get(r.client_id) ?? {};
    const huidig = s[kanaal];
    if (!huidig || t > Date.parse(huidig)) s[kanaal] = r.started_at;
    uit.set(r.client_id, s);
  }
  return uit;
}

/** Leest de stand. Een leesfout of een afgekapte lezing geeft `fout` (de route start dan geen kanaalanalyse). */
export async function leesKanaalStand(
  db: SupabaseClient,
  clientIds: readonly string[],
  nuMs: number = Date.now(),
): Promise<{ standen: KanaalStand; fout: string | null }> {
  const ids = [...new Set(clientIds)];
  const standen: KanaalStand = new Map();
  if (ids.length === 0) return { standen, fout: null };
  const vanaf = new Date(nuMs - KANAAL_STAND_DAGEN * 86_400_000).toISOString();
  try {
    for (const kanaal of Object.keys(KANAAL_TABELLEN) as SyncKanaal[]) {
      for (let i = 0; i < ids.length; i += IDS_PER_VRAAG) {
        const { data, error } = await db.from(KANAAL_TABELLEN[kanaal].runs)
          .select("client_id, started_at, status")
          .in("client_id", ids.slice(i, i + IDS_PER_VRAAG))
          .eq("status", "completed")
          .gte("started_at", vanaf)
          .order("started_at", { ascending: false })
          .limit(MAX_RIJEN);
        if (error) return { standen: new Map(), fout: `${KANAAL_TABELLEN[kanaal].runs}: ${error.message}` };
        const rijen = (data ?? []) as Array<{ client_id?: unknown; started_at?: unknown; status?: unknown }>;
        if (rijen.length >= MAX_RIJEN) return { standen: new Map(), fout: `${KANAAL_TABELLEN[kanaal].runs} afgekapt na ${MAX_RIJEN} rijen` };
        laatsteGeslaagdUitRijen(kanaal, rijen, standen);
      }
    }
  } catch (e) {
    return { standen: new Map(), fout: e instanceof Error ? e.message : String(e) };
  }
  return { standen, fout: null };
}
