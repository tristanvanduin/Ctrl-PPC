// De database-kant van het invoerveld voor website en concurrenten: alleen SELECTs (de voorstellen en de open feiten).
// Schrijven gaat via klantfeiten_zet in concurrent-route-kern.ts. 0 Google-operaties, geen modelaanroep.

import type { SupabaseClient } from "@supabase/supabase-js";
import { afgeslotenMaandenTerugStart, alleRijen } from "@/lib/analysis/db-veilig";
import { logger } from "@/lib/logger";
import { websiteVoorstel, type EindadresBron, type UitsluitingRij, type VoorstelInvoer, type ZoektermRij, type ZoekwoordRij } from "./concurrent-voorstellen";
import type { FeitBron, FeitZekerheid, OpenWebsiteFeit } from "./concurrent-invoer";

const isBron = (b: unknown): b is FeitBron => b === "specialist" || b === "klant" || b === "intake";
const isZekerheid = (z: unknown): z is FeitZekerheid => z === "hoog" || z === "middel" || z === "laag";
import { WEBSITE_KLANTFEIT_SOORTEN } from "./invoer";

/** De open feiten van soort website en concurrent, met hun begindatum (voor het afsluiten). Null bij een leesfout. */
export async function leesOpenWebsiteFeiten(supabase: SupabaseClient, clientId: string): Promise<OpenWebsiteFeit[] | null> {
  const { data, error } = await supabase.from("klantfeiten")
    .select("soort, sleutel, waarde, geldig_vanaf, bron, zekerheid, ingevoerd_door")
    .eq("client_id", clientId)
    .in("soort", [...WEBSITE_KLANTFEIT_SOORTEN])
    .is("geldig_tot", null)
    .order("soort").order("sleutel")
    .limit(10);
  if (error || !Array.isArray(data)) return null;
  const uit: OpenWebsiteFeit[] = [];
  for (const r of data as Array<{ soort: string; sleutel: string; waarde: unknown; geldig_vanaf: string; bron?: string | null; zekerheid?: string | null; ingevoerd_door?: string | null }>) {
    const url = r.waarde && typeof r.waarde === "object" ? (r.waarde as { url?: unknown }).url : null;
    if ((r.soort === "website" || r.soort === "concurrent") && typeof url === "string" && url) {
      uit.push({
        soort: r.soort, sleutel: r.sleutel, url, geldigVanaf: String(r.geldig_vanaf).slice(0, 10),
        ...(isBron(r.bron) ? { bron: r.bron } : {}),
        ...(isZekerheid(r.zekerheid) ? { zekerheid: r.zekerheid } : {}),
        ...(r.ingevoerd_door !== undefined ? { ingevoerdDoor: r.ingevoerd_door } : {}),
      });
    }
  }
  return uit;
}

async function veilig<T>(naam: string, haal: () => Promise<T[]>): Promise<T[]> {
  try {
    return await haal();
  } catch (e) {
    // Een voorstel is een hulp, geen voorwaarde: een bron die niet te lezen is, levert niets op (en staat in de log).
    logger.warn("website-concurrenten: bron niet te lezen", { bron: naam, fout: e instanceof Error ? e.message : String(e) });
    return [];
  }
}

/** De invoer van maakVoorstellen uit de synctabellen. Zoektermen: de laatste twaalf afgesloten maanden. */
export async function laadVoorstelInvoer(
  supabase: SupabaseClient,
  clientId: string,
  opgegeven: { website: string | null; concurrenten: string[] },
): Promise<VoorstelInvoer> {
  const van = afgeslotenMaandenTerugStart(12);
  const [zoekwoorden, uitsluitingen, zoektermen, eindadressen] = await Promise.all([
    veilig("ads_keyword_inventaris", async () => (await alleRijen<ZoekwoordRij>((a, b) => supabase.from("ads_keyword_inventaris").select("campaign_name, ad_group_name, keyword_text, status").eq("client_id", clientId).order("keyword_id").order("ad_group_id").range(a, b), "ads_keyword_inventaris", { max: 20_000 })).rijen),
    veilig("ads_negative_keywords", async () => (await alleRijen<UitsluitingRij>((a, b) => supabase.from("ads_negative_keywords").select("level, list_name, campaign_name, ad_group_name, keyword_text").eq("client_id", clientId).order("level").order("list_name").order("campaign_name").order("ad_group_name").order("keyword_text").order("match_type").range(a, b), "ads_negative_keywords", { max: 50_000 })).rijen),
    veilig("ads_search_terms_monthly", async () => (await alleRijen<ZoektermRij>((a, b) => supabase.from("ads_search_terms_monthly").select("search_term, clicks, impressions").eq("client_id", clientId).gte("month", van).order("id").range(a, b), "ads_search_terms_monthly", { max: 50_000 })).rijen),
    leesEindadressen(supabase, clientId),
  ]);
  return { zoekwoorden, uitsluitingen, zoektermen, eindadressen, website: opgegeven.website, concurrenten: opgegeven.concurrenten };
}

/** De eindadressen van de advertenties: google_ads_ad_meta en de laatste twee maanden van ads_creative_performance. */
async function leesEindadressen(supabase: SupabaseClient, clientId: string): Promise<EindadresBron[]> {
  const [meta, creaties] = await Promise.all([
    veilig("google_ads_ad_meta", async () => (await alleRijen<EindadresBron>((a, b) => supabase.from("google_ads_ad_meta").select("final_url, status").eq("client_id", clientId).order("ad_id").range(a, b), "google_ads_ad_meta", { max: 20_000 })).rijen),
    veilig("ads_creative_performance", async () => (await alleRijen<EindadresBron>((a, b) => supabase.from("ads_creative_performance").select("final_urls").eq("client_id", clientId).gte("month", afgeslotenMaandenTerugStart(2)).order("id").range(a, b), "ads_creative_performance", { max: 20_000 })).rijen),
  ]);
  return [...meta, ...creaties];
}

/**
 * Het hoofddomein van de eindadressen: het eigen domein voor de toets in de PUT. Dezelfde bronnen als de voorstellen
 * (leesEindadressen), zodat de toets en de voorstellen hetzelfde eigen domein zien (review 17 december 2026).
 */
export async function leesEigenDomein(supabase: SupabaseClient, clientId: string): Promise<string | null> {
  return websiteVoorstel(await leesEindadressen(supabase, clientId), null)?.domein ?? null;
}
