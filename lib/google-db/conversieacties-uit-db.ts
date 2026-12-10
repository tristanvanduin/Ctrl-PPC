// De conversieacties van een Google-klant uit ads_conversion_actions (de sync vult hem: wekelijks en direct bij
// een onbekende actie in de maandcijfers, lib/sync/conversieacties.ts), in de vorm van de live getter
// (GoogleAdsConversionAction). Vervangt sinds 10 december 2026 de live getConversionActions van de analyses,
// rapporten, Code Rood, God View (fetchClientContext in lib/analysis/helpers.ts) en de Second Opinion: elk
// daarvan kostte een Google-operatie per aanroep.

import type { SupabaseClient } from "@supabase/supabase-js";
import type { GoogleAdsConversionAction } from "@/lib/api/google-ads";

export interface ConversieactieTabelRij {
  conversion_action_id: string; name: string | null; category: string | null; status: string | null; type: string | null;
  primary_for_goal: boolean | null; origin?: string | null; counting_type?: string | null; include_in_conversions_metric?: boolean | null;
  default_value?: number | string | null; always_use_default_value?: boolean | null; attribution_model?: string | null;
  click_through_lookback_window_days?: number | null; ga4_event_name?: string | null; last_request_at?: string | null;
}

/** Eén opgeslagen rij terug in de vorm van de getter. */
export function conversieactieUitTabel(r: ConversieactieTabelRij): GoogleAdsConversionAction {
  const getalOfNull = (v: unknown) => (v === null || v === undefined || v === "" || !Number.isFinite(Number(v)) ? null : Number(v));
  return {
    id: String(r.conversion_action_id),
    name: r.name ?? "",
    category: r.category ?? "",
    status: (r.status ?? "ENABLED") as GoogleAdsConversionAction["status"],
    type: r.type ?? "",
    primaryForGoal: r.primary_for_goal === true,
    origin: r.origin ?? undefined,
    countingType: r.counting_type ?? undefined,
    includeInConversionsMetric: r.include_in_conversions_metric === true,
    defaultValue: getalOfNull(r.default_value),
    alwaysUseDefaultValue: r.always_use_default_value === true,
    attributionModel: r.attribution_model ?? null,
    clickThroughLookbackWindowDays: getalOfNull(r.click_through_lookback_window_days),
    ga4EventName: r.ga4_event_name ?? null,
    laatsteVerzoekOp: r.last_request_at ?? null,
  };
}

/**
 * De opgeslagen conversieacties van een klant. `null` als de tabel niet te lezen is (de aanroeper houdt dan zijn
 * eigen stand, zoals hij vroeger deed bij een mislukte live aanroep); een lege lijst als er (nog) niets
 * gesynchroniseerd is.
 */
export async function leesConversieactiesUitDb(sb: SupabaseClient, clientId: string): Promise<{ acties: GoogleAdsConversionAction[] | null; fout: string | null }> {
  const { data, error } = await sb.from("ads_conversion_actions")
    .select("conversion_action_id, name, category, status, type, primary_for_goal, origin, counting_type, include_in_conversions_metric, default_value, always_use_default_value, attribution_model, click_through_lookback_window_days, ga4_event_name, last_request_at")
    .eq("client_id", clientId)
    .order("name")
    .limit(2000);
  if (error || !Array.isArray(data)) return { acties: null, fout: error?.message ?? "geen rijen terug" };
  return { acties: (data as ConversieactieTabelRij[]).map(conversieactieUitTabel), fout: null };
}
