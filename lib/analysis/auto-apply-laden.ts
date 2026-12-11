// Laadt alles wat er over Auto-Apply bekend is voor één klant (lib/analysis/auto-apply.ts, "Twee bronnen"): de
// abonnementen uit ads_auto_apply_abonnementen (migratie 141) en de Auto-Apply-wijzigingen uit ads_change_history.
// Eén lader voor de Second Opinion (#41) en de maandanalyse (AA-01), zodat beide hetzelfde zien. Gooit nooit: een
// bron die niet te lezen is, is niet gemeten (en staat in `fouten`); een ontbrekende tabel 141 zet abonnementenTabel
// op false.

import type { SupabaseClient } from "@supabase/supabase-js";
import { ontbreektTabel } from "@/lib/util/ontbrekende-tabel";
import {
  AUTO_APPLY_CLIENT_TYPE, AUTO_APPLY_GESCHIEDENIS_DAGEN, autoApplyGeschiedenisUitRijen, autoApplyStandUitRij,
  type AutoApplyBewijs, type AutoApplyGeschiedenis, type AutoApplyStand,
} from "./auto-apply";

/**
 * Hoogstens zoveel Auto-Apply-wijzigingen per lezing. Live was het drukste account 86 in een maand (11 december 2026);
 * stuit de lezing hierop, dan zijn de aantallen een ondergrens (`afgekapt`), de bevinding blijft staan.
 */
export const MAX_AUTO_APPLY_WIJZIGINGEN = 2000;

export async function laadAutoApplyBewijs(
  supabase: SupabaseClient, clientId: string, nu: Date,
): Promise<{ bewijs: AutoApplyBewijs; fouten: string[] }> {
  const fouten: string[] = [];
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
    const vanaf = new Date(nu.getTime() - AUTO_APPLY_GESCHIEDENIS_DAGEN * 86_400_000).toISOString();
    const res = await supabase.from("ads_change_history")
      .select("change_datetime, resource_type, change_type, old_value, new_value, changed_fields, client_type")
      .eq("client_id", clientId).eq("client_type", AUTO_APPLY_CLIENT_TYPE).gte("change_datetime", vanaf)
      .order("change_datetime").order("id").limit(MAX_AUTO_APPLY_WIJZIGINGEN);
    if (res.error) fouten.push(`ads_change_history (Auto-Apply): ${res.error.message ?? "fout"}`);
    else {
      const rijen = (Array.isArray(res.data) ? res.data : []) as Record<string, unknown>[];
      geschiedenis = autoApplyGeschiedenisUitRijen(rijen, nu, { afgekapt: rijen.length >= MAX_AUTO_APPLY_WIJZIGINGEN });
    }
  } catch (e) {
    fouten.push(`ads_change_history (Auto-Apply): ${e instanceof Error ? e.message : String(e)}`);
  }

  return { bewijs: { abonnementen, geschiedenis, abonnementenTabel }, fouten };
}
