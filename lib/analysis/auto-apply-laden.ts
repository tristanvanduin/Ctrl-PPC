// Laadt alles wat er over Auto-Apply bekend is voor één klant (lib/analysis/auto-apply.ts, "Twee bronnen"): de
// abonnementen uit ads_auto_apply_abonnementen (migratie 141) en de Auto-Apply-wijzigingen uit ads_change_history.
// Eén lader voor de Second Opinion (#41) en de maandanalyse (AA-01), zodat beide hetzelfde zien. Gooit nooit: een
// bron die niet te lezen is, is niet gemeten (en staat in `fouten`); een ontbrekende tabel 141 zet abonnementenTabel
// op false. Een lege lezing van ads_change_history is alleen "0 wijzigingen" als geslaagde syncs het venster dekken
// (dekkingUitRuns, review 11 december 2026).

import type { SupabaseClient } from "@supabase/supabase-js";
import { ontbreektTabel } from "@/lib/util/ontbrekende-tabel";
import {
  AUTO_APPLY_CLIENT_TYPE, AUTO_APPLY_GESCHIEDENIS_DAGEN, AUTO_APPLY_SYNC_MARGE_UUR, autoApplyGeschiedenisUitRijen, autoApplyStandUitRij,
  type AutoApplyBewijs, type AutoApplyGeschiedenis, type AutoApplyStand,
} from "./auto-apply";

/**
 * Hoogstens zoveel Auto-Apply-wijzigingen per lezing. Live was het drukste account 86 in een maand (11 december 2026);
 * stuit de lezing hierop, dan zijn de aantallen een ondergrens (`afgekapt`), de bevinding blijft staan.
 */
export const MAX_AUTO_APPLY_WIJZIGINGEN = 2000;
/** Hoogstens zoveel sync_runs om de dekking uit te rekenen (een paar per dag over het venster plus 30 dagen). */
export const MAX_SYNC_RUNS_DEKKING = 500;

type RunRij = { started_at?: unknown; dataset_results?: unknown };

export interface GeschiedenisDekking {
  /** Vanaf wanneer geslaagde syncs de geschiedenis aaneengesloten dekken tot de laatste; null = niet gedekt. */
  gedektVanaf: Date | null;
  /** Een sync in het venster meldde een afgekapte ophaal. */
  afgekapt: boolean;
  /** Waarom niet gedekt (voor de log), of null. */
  reden: string | null;
}

/**
 * De dekking van de wijzigingsgeschiedenis uit sync_runs.dataset_results (review 11 december 2026): een lege lezing van
 * ads_change_history is pas "0 wijzigingen" als de sync hem ook echt ophaalde. Faalde change_event (een 429), dan schrijft
 * de sync niets en telt de dataset als mislukt; een klant die nooit synchroniseerde, ziet er in de tabel net zo uit.
 *   - De NIEUWSTE run met de dataset (tot `nu` + de marge) beslist: mislukt, of ouder dan de marge voor `nu`: niet gedekt.
 *   - Elke geslaagde ophaal dekt de dagen ervoor: 30 (sinds 9 december, het veld `afgekapt` staat erbij), daarvoor 14.
 *     Aaneengesloten geslaagde ophalen vormen een keten; een gat breekt hem. gedektVanaf is het begin van de laatste keten.
 *   - `afgekapt` als een geslaagde ophaal na `vanaf` het meldde.
 * Puur.
 */
export function dekkingUitRuns(runs: readonly RunRij[], vanaf: Date, nu: Date): GeschiedenisDekking {
  const marge = AUTO_APPLY_SYNC_MARGE_UUR * 3_600_000;
  const metDataset = runs
    .map((r) => {
      const t = Date.parse(String(r.started_at ?? ""));
      const lijst = Array.isArray(r.dataset_results) ? r.dataset_results as Array<Record<string, unknown>> : [];
      const ch = lijst.find((d) => d?.name === "ads_change_history");
      return Number.isFinite(t) && ch ? { t, ch } : null;
    })
    .filter((x): x is { t: number; ch: Record<string, unknown> } => x !== null && x.t <= nu.getTime() + marge)
    .sort((a, b) => a.t - b.t);
  const laatste = metDataset[metDataset.length - 1];
  if (!laatste) return { gedektVanaf: null, afgekapt: false, reden: "geen sync van de wijzigingsgeschiedenis gevonden" };
  if (laatste.ch.success !== true) return { gedektVanaf: null, afgekapt: false, reden: "de laatste sync van de wijzigingsgeschiedenis is mislukt" };
  if (nu.getTime() - laatste.t > marge) return { gedektVanaf: null, afgekapt: false, reden: `de laatste geslaagde sync van de wijzigingsgeschiedenis is ouder dan ${AUTO_APPLY_SYNC_MARGE_UUR} uur` };
  let begin: number | null = null;
  let vorige: number | null = null;
  let afgekapt = false;
  for (const { t, ch } of metDataset) {
    if (ch.success !== true) continue;
    // Een afgekapte ophaal bladert van nieuw naar oud en mist dus juist de OUDSTE dagen: hij dekt niets terug
    // (controle 11 december 2026; "geen wijzigingen" is dan nooit waar) en breekt zo de keten.
    const terug = ch.afgekapt === true ? 0 : (typeof ch.afgekapt === "boolean" ? AUTO_APPLY_GESCHIEDENIS_DAGEN : 14) * 86_400_000;
    if (begin === null || vorige === null || t - terug > vorige) begin = t - terug;
    // Een latere ophaal die verder terugkijkt dan het begin van de keten, verlengt hem (een oude run van 14 dagen
    // gevolgd door een van 30 gaf anders tot een maand lang "niet beoordeeld").
    else begin = Math.min(begin, t - terug);
    vorige = t;
    if (ch.afgekapt === true && t >= vanaf.getTime()) afgekapt = true;
  }
  return { gedektVanaf: begin === null ? null : new Date(begin), afgekapt, reden: null };
}

/**
 * `nu`: het eind van het venster (in een terugtest de peildatum). `opties.vanaf`: het begin (de maandanalyse: het begin
 * van de focusmaand, review 11 december 2026); weggelaten AUTO_APPLY_GESCHIEDENIS_DAGEN voor `nu`.
 */
export async function laadAutoApplyBewijs(
  supabase: SupabaseClient, clientId: string, nu: Date, opties: { vanaf?: Date } = {},
): Promise<{ bewijs: AutoApplyBewijs; fouten: string[] }> {
  const fouten: string[] = [];
  const vanaf = opties.vanaf ?? new Date(nu.getTime() - AUTO_APPLY_GESCHIEDENIS_DAGEN * 86_400_000);
  let abonnementen: AutoApplyStand | null = null;
  let abonnementenTabel = true;
  try {
    const res = await supabase.from("ads_auto_apply_abonnementen").select("abonnementen, actieve_types, opgehaald_op").eq("client_id", clientId).limit(1);
    if (res.error) {
      if (ontbreektTabel(res.error)) abonnementenTabel = false;
      else fouten.push(`ads_auto_apply_abonnementen: ${res.error.message ?? "fout"}`);
    } else {
      const rij = Array.isArray(res.data) && res.data.length > 0 ? res.data[0] as Record<string, unknown> : null;
      abonnementen = autoApplyStandUitRij(rij, nu);
    }
  } catch (e) {
    fouten.push(`ads_auto_apply_abonnementen: ${e instanceof Error ? e.message : String(e)}`);
  }

  let geschiedenis: AutoApplyGeschiedenis | null = null;
  try {
    const marge = AUTO_APPLY_SYNC_MARGE_UUR * 3_600_000;
    const [res, runsRes] = await Promise.all([
      supabase.from("ads_change_history")
        .select("change_datetime, resource_type, change_type, old_value, new_value, changed_fields, client_type, campaign_name")
        .eq("client_id", clientId).eq("client_type", AUTO_APPLY_CLIENT_TYPE).gte("change_datetime", vanaf.toISOString()).lte("change_datetime", nu.toISOString())
        .order("change_datetime").order("id").limit(MAX_AUTO_APPLY_WIJZIGINGEN),
      supabase.from("sync_runs").select("started_at, dataset_results").eq("client_id", clientId)
        .gte("started_at", new Date(vanaf.getTime() - AUTO_APPLY_GESCHIEDENIS_DAGEN * 86_400_000).toISOString())
        .lte("started_at", new Date(nu.getTime() + marge).toISOString())
        .order("started_at", { ascending: false }).limit(MAX_SYNC_RUNS_DEKKING),
    ]);
    if (res.error) fouten.push(`ads_change_history (Auto-Apply): ${res.error.message ?? "fout"}`);
    else if (runsRes.error) fouten.push(`sync_runs (dekking van de wijzigingsgeschiedenis): ${runsRes.error.message ?? "fout"}`);
    else {
      const rijen = (Array.isArray(res.data) ? res.data : []) as Record<string, unknown>[];
      const dekking = dekkingUitRuns((Array.isArray(runsRes.data) ? runsRes.data : []) as RunRij[], vanaf, nu);
      if (dekking.reden && rijen.length === 0) {
        // Niets gelezen en niets gedekt: niet gemeten (geen "0 wijzigingen").
        fouten.push(`ads_change_history (Auto-Apply): niet gemeten, ${dekking.reden}`);
      } else {
        geschiedenis = autoApplyGeschiedenisUitRijen(rijen, nu, {
          vanaf, gedektVanaf: dekking.gedektVanaf, afgekapt: rijen.length >= MAX_AUTO_APPLY_WIJZIGINGEN || dekking.afgekapt,
        });
      }
    }
  } catch (e) {
    fouten.push(`ads_change_history (Auto-Apply): ${e instanceof Error ? e.message : String(e)}`);
  }

  return { bewijs: { abonnementen, geschiedenis, abonnementenTabel }, fouten };
}
