// De namen die dit kanaal voor deze klant in zijn EIGEN tabellen heeft: campagnes,
// advertentiegroepen, zoekwoorden en zoektermen. Voor de entiteitspoort (lib/analysis/entiteitspoort.ts).
//
// Waarom naast de brondata van de run: die bevat niet altijd elke tabel. De Google-biweekly van
// 5 december kreeg geen advertentiegroepdata, en de weekly krijgt alleen zoektermen, campagnes en
// impressieaandeel. Een taak op de echte Google-groep "GRT Generiek" stond dan als "niet in de
// invoer" gemarkeerd. Het lek dat de poort moet vangen is een naam uit een ANDER kanaal; die staat
// niet in de tabellen van dit kanaal. Een naam die dit kanaal wel kent, mag dus door.
//
// Alleen tabellen met data uit de sync, nooit modeluitvoer (open punten, maandoverdracht,
// hypotheses): de vervuilde Google-taak van 6 december staat onder sop_type "weekly" en zou zichzelf
// anders goedkeuren.
//
// Alleen namen, geen getallen: dit gaat NIET naar de brondata-toets, die op getallen toetst.
//
// Meta en LinkedIn: geen tabellen hier. De replay van 5 en 6 december markeerde daar niets onterecht,
// en hun brondata bevat de campagnes en ad sets al.

import type { SupabaseClient } from "@supabase/supabase-js";
import { channelOfSopType } from "@/lib/insights/channel-of";

interface Bron { tabel: string; kolommen: string; orde: "month" | "created_at" }

const BRONNEN: Partial<Record<ReturnType<typeof channelOfSopType>, Bron[]>> = {
  google: [
    { tabel: "ads_campaign_monthly", kolommen: "campaign_name", orde: "month" },
    { tabel: "ads_adgroup_monthly", kolommen: "campaign_name, ad_group_name", orde: "month" },
    { tabel: "ads_keyword_performance_monthly", kolommen: "campaign_name, ad_group_name, keyword_text", orde: "month" },
    { tabel: "ads_search_terms_monthly", kolommen: "campaign_name, ad_group_name, search_term", orde: "month" },
    { tabel: "ads_search_terms_wasteful", kolommen: "campaign_name, ad_group_name, search_term", orde: "created_at" },
    { tabel: "ads_creative_performance", kolommen: "campaign_name, ad_group_name", orde: "month" },
  ],
  microsoft: [
    { tabel: "microsoft_keyword_monthly", kolommen: "campaign_name, ad_group_name, keyword_text", orde: "month" },
    { tabel: "microsoft_search_terms_monthly", kolommen: "campaign_name, ad_group_name, search_term", orde: "month" },
  ],
};

/**
 * Hoeveel rijen per tabel, nieuwste eerst. De standaardgrens van de API; een groot account
 * (12.666 zoekwoordrijen) valt er dus deels buiten, en dan blijft de oudste naam gemarkeerd. Dat is
 * de veilige kant: liever één blik te veel dan een ander kanaal dat doorglipt.
 */
const MAX_RIJEN = 1000;

/**
 * De namen uit de eigen tabellen van het kanaal van deze sop_type. Een tabel die niet te lezen is,
 * telt niet mee: de poort valt dan terug op de brondata van de run en markeert eerder te veel dan
 * te weinig.
 */
export async function haalKanaalEntiteiten(supabase: SupabaseClient, clientId: string, sopType: string): Promise<string[]> {
  const bronnen = BRONNEN[channelOfSopType(sopType)] ?? [];
  const uitkomsten = await Promise.all(bronnen.map(async (b) => {
    try {
      const { data, error } = await supabase.from(b.tabel).select(b.kolommen).eq("client_id", clientId)
        .order(b.orde, { ascending: false }).limit(MAX_RIJEN);
      if (error || !Array.isArray(data)) return [];
      return namenUitRijen(data as unknown as Array<Record<string, unknown>>);
    } catch {
      return [];
    }
  }));
  return [...new Set(uitkomsten.flat())];
}

/** De tekstwaarden uit de rijen, zonder lege en zonder dubbele. */
export function namenUitRijen(rijen: Array<Record<string, unknown>>): string[] {
  const uit = new Set<string>();
  for (const r of rijen) for (const v of Object.values(r)) if (typeof v === "string" && v.trim() !== "") uit.add(v);
  return [...uit];
}
