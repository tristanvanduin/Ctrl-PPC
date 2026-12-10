// De kwaliteitsscore als STAND MET DATUM, en een eigen historie vanaf de eerste sync met migratie 134.
//
// WAAROM (10 december 2026). Google geeft de kwaliteitsscore alleen als stand van vandaag:
// ad_group_criterion.quality_info.quality_score is Category ATTRIBUTE, ook naast segments.month
// (https://developers.google.com/google-ads/api/fields/v23/ad_group_criterion). De sync schreef hem in elke
// maandrij van ads_keyword_performance_monthly, zodat de "maandreeks" overal dezelfde stand was: 0 van 1.355
// zoekwoorden varieerde, en de detector "QS-erosie" (lib/analysis/quality-score-facts.ts) kon nooit afgaan.
//
// WAT NU.
//   ads_keyword_performance_monthly.quality_score   blijft (de lezers gebruiken hem als "de QS van nu"), en is de
//                                                   stand op synced_at van die rij. Geen reeks.
//   ads_keyword_quality_stand (migratie 134)        per zoekwoord en MAAND de laatste stand die de sync in die maand
//                                                   zag, met de peildatum, de QS en de drie onderdelen. Elke nacht
//                                                   wordt de rij van de lopende maand bijgewerkt; een afgesloten maand
//                                                   houdt zijn laatste stand. Dat is de historie, vanaf nu.
//
// QUOTUM: 0 operaties. De stand komt uit de zoekwoordvraag die we al stellen (getKeywordPerformanceByMonth, met
// de drie onderdelen erbij: ATTRIBUTE van dezelfde resource). Alleen zoekwoorden met vertoningen in het
// syncvenster (de filter van die vraag).
//
// ZONDER MIGRATIE 134 (beperkte modus, zoals 127): de schrijfstap ziet de ontbrekende tabel, schrijft niets en
// meldt geen mislukte dataset (één logregel); de lezer geeft [] en de QS-analyse zegt dat er geen trend is.
//
// PRIVACY: zoekwoorden en hun prestaties staan in paragraaf 4; geen nieuwe resource of segment.

import type { SupabaseClient } from "@supabase/supabase-js";
import type { KeywordPerformanceRow } from "@/lib/api/google-ads";
import type { KeywordQsStand } from "@/lib/analysis/quality-score-facts";
import { ontbreektTabel } from "@/lib/util/ontbrekende-tabel";
import { logger } from "@/lib/logger";

export const KWALITEITSSTAND_TABEL = "ads_keyword_quality_stand";

/** De eerste van de maand van een datum (YYYY-MM-DD). */
const maandVan = (datum: string): string => `${datum.slice(0, 7)}-01`;

/**
 * Eén rij per zoekwoord (advertentiegroep + criterium-id) voor de maand van `peildatum`. De zoekwoordvraag geeft
 * een rij per maand met overal dezelfde stand; we nemen er één. Zonder QS en zonder onderdelen geen rij. Puur.
 */
export function standRijen(rijen: readonly KeywordPerformanceRow[], clientId: string, peildatum: string, nu: string): Record<string, unknown>[] {
  const per = new Map<string, Record<string, unknown>>();
  for (const k of rijen) {
    if (!k.keywordId || !k.adGroupId) continue;
    if (k.qualityScore == null && !k.creativeQuality && !k.postClickQuality && !k.searchPredictedCtr) continue;
    per.set(`${k.adGroupId}|${k.keywordId}`, {
      client_id: clientId,
      maand: maandVan(peildatum),
      peildatum,
      campaign_id: k.campaignId || null,
      campaign_name: k.campaignName || null,
      ad_group_id: k.adGroupId,
      ad_group_name: k.adGroupName || null,
      keyword_id: k.keywordId,
      keyword_text: k.keywordText,
      match_type: k.matchType || null,
      quality_score: k.qualityScore,
      creative_quality: k.creativeQuality,
      post_click_quality: k.postClickQuality,
      search_predicted_ctr: k.searchPredictedCtr,
      synced_at: nu,
    });
  }
  return [...per.values()];
}

export type StandSchrijf = { ontbreekt: true } | { ontbreekt: false; rijen: number; fout?: string };

let ontbrekendGemeld = false;

/** Upsert de standen; zonder migratie 134 niets (ontbreekt) en één logregel per proces. */
export async function schrijfKwaliteitsstand(supabase: SupabaseClient, rijen: readonly Record<string, unknown>[]): Promise<StandSchrijf> {
  if (rijen.length === 0) return { ontbreekt: false, rijen: 0 };
  const CHUNK = 500;
  let geschreven = 0;
  for (let i = 0; i < rijen.length; i += CHUNK) {
    const { error } = await supabase.from("ads_keyword_quality_stand").upsert(rijen.slice(i, i + CHUNK), { onConflict: "client_id,ad_group_id,keyword_id,maand", ignoreDuplicates: false });
    if (error) {
      if (ontbreektTabel(error)) {
        if (!ontbrekendGemeld) { ontbrekendGemeld = true; logger.info(`[sync] ${KWALITEITSSTAND_TABEL} bestaat nog niet (migratie 134 niet gedraaid): geen QS-historie.`); }
        return { ontbreekt: true };
      }
      return { ontbreekt: false, rijen: geschreven, fout: error.message };
    }
    geschreven += Math.min(CHUNK, rijen.length - i);
  }
  return { ontbreekt: false, rijen: geschreven };
}

/** De standen van een klant vanaf `vanaf` (YYYY-MM-DD), voor de QS-analyse. Zonder tabel (of bij een leesfout) []. */
export async function leesKwaliteitsstanden(supabase: SupabaseClient, clientId: string, vanaf: string): Promise<KeywordQsStand[]> {
  const { data, error } = await supabase
    .from("ads_keyword_quality_stand")
    .select("maand, peildatum, campaign_name, ad_group_name, keyword_text, quality_score")
    .eq("client_id", clientId)
    .gte("maand", vanaf)
    .order("maand", { ascending: true })
    .limit(50_000);
  if (error) {
    if (!ontbreektTabel(error)) logger.warn(`[qs] standen van ${clientId} niet gelezen: ${error.message}`);
    return [];
  }
  return ((data ?? []) as Record<string, unknown>[]).map((r) => ({
    maand: String(r.maand ?? ""),
    peildatum: String(r.peildatum ?? ""),
    campaign_name: (r.campaign_name as string | null) ?? null,
    ad_group_name: (r.ad_group_name as string | null) ?? null,
    keyword_text: String(r.keyword_text ?? ""),
    quality_score: r.quality_score == null ? null : Number(r.quality_score),
  }));
}
