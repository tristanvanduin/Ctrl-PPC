// De bronnen van het feitenblad die de maandroute VOLLEDIG moet laden (review B1, GO4).
//
// In de run van 8 december las de route de 300 duurste zoekwoordrijen van 3.421 (over drie maanden)
// en de advertentiegroepen zonder paginering: bij 1.084 rijen stopte PostgREST op 1.000, oplopend op
// maand, zodat van november maar 75 van de 159 groepen binnenkwamen. Het feitenblad gaf die sommen
// een id ("EXACT nov 2026 kosten 9.526,61", werkelijk 12.904,71) en de cijferpoort dwong ze daarna af.
// Hier gepagineerd met alleRijen (lib/analysis/db-veilig.ts), met een vaste volgorde (maand, id).
//
// De bronnen die de route bewust met een limiet laadt omdat ze als ruwe tabel in een prompt gaan
// (advertenties 100, doelgroepen 100, netwerken 100, producten 200), meldt afkappingBijLimiet: dan
// krijgt elk feit van dat niveau status "afgekapt" (feitenblad.ts).
//
// Getest in lib/analysis/maand-v3/__bronnen_laden_test.ts met een nep-Supabase die het plafond van
// 1.000 rijen naspeelt.

import type { SupabaseClient } from "@supabase/supabase-js";
import { alleRijen } from "@/lib/analysis/db-veilig";
import { ontbreektTabel } from "@/lib/util/ontbrekende-tabel";
import { productOphalenMislukt } from "@/lib/analysis/maand-dekking";
import type { Afkapping } from "./feitenblad";
import type { ProductdataStand } from "./detectoren-blok-c-data";

type Rij = Record<string, unknown>;

/** Hoeveel rijen een maandtabel hooguit oplevert voordat hij als afgekapt telt. */
export const MAX_RIJEN_MAANDBRON = 25_000;

// Elke tabel letterlijk in zijn eigen .from(...): de terugtest leest de tabellen van de keten uit de
// bron (lib/terugtest/__tijdregels_dekking_test.ts) en geeft elke tabel zijn tijdregel.

/** Alle zoekwoordrijen van van t/m tot (ads_keyword_performance_monthly), niet de duurste 300. */
export async function laadZoekwoordenMaanden(supabase: SupabaseClient, clientId: string, van: string, tot: string, max = MAX_RIJEN_MAANDBRON): Promise<{ data: Rij[]; afgekapt: boolean }> {
  const { rijen, afgekapt } = await alleRijen<Rij>(
    (a, b) => supabase.from("ads_keyword_performance_monthly").select("*").eq("client_id", clientId).gte("month", van).lte("month", tot).order("month").order("id").range(a, b),
    "ads_keyword_performance_monthly",
    { max },
  );
  return { data: rijen, afgekapt };
}

/** Alle advertentiegroeprijen van van t/m tot (ads_adgroup_monthly), voorbij het plafond van PostgREST. */
export async function laadAdvertentiegroepenMaanden(supabase: SupabaseClient, clientId: string, van: string, tot: string, max = MAX_RIJEN_MAANDBRON): Promise<{ data: Rij[]; afgekapt: boolean }> {
  const { rijen, afgekapt } = await alleRijen<Rij>(
    (a, b) => supabase.from("ads_adgroup_monthly").select("*").eq("client_id", clientId).gte("month", van).lte("month", tot).order("month").order("id").range(a, b),
    "ads_adgroup_monthly",
    { max },
  );
  return { data: rijen, afgekapt };
}

/**
 * De duurste `aantal` rijen, zoals `.order("cost", { ascending: false }).limit(aantal)` ze gaf: voor
 * de plekken die de ruwe rijen in een prompt zetten en daar een plafond nodig hebben.
 */
export function duursteRijen(rijen: readonly Rij[], aantal: number): Rij[] {
  return [...rijen].sort((a, b) => Number(b.cost ?? 0) - Number(a.cost ?? 0)).slice(0, aantal);
}

/** Een bron die precies zijn limiet opleverde, is (waarschijnlijk) afgekapt. */
export function afkappingBijLimiet(bron: string, rijen: readonly unknown[], limiet: number): Afkapping | null {
  return rijen.length >= limiet ? { bron, geladen: rijen.length, limiet } : null;
}

/**
 * Alle productrijen van van t/m tot (google_ads_product_performance) met alleen wat het labelfeit nodig heeft
 * (C5): niet de 300 duurste die stap 6 krijgt. Bij een webshop met duizenden producten ging het aandeel met een
 * custom label anders over die 300, terwijl de basis "de Shopping-producten" beloofde en de grens van de helft
 * (bucketing ja of nee) erop besliste (review C-c, punt 6). Stopt hij op `max`, dan zegt `afgekapt` dat, en
 * krijgt het feit een basis die "de geladen rijen" noemt. Ook het product-id en de prijs (mc_price): de gemiddelde
 * productprijs van C7 (8b, diagnose-feiten.ts) rekent over dezelfde rijen.
 */
export async function laadProductLabels(supabase: SupabaseClient, clientId: string, van: string, tot: string, max = MAX_RIJEN_MAANDBRON * 2): Promise<{ data: Rij[]; afgekapt: boolean }> {
  const { rijen, afgekapt } = await alleRijen<Rij>(
    (a, b) => supabase.from("google_ads_product_performance").select("id,date,campaign_name,cost,product_item_id,mc_price,custom_label_0,custom_label_1,custom_label_2,custom_label_3,custom_label_4").eq("client_id", clientId).gte("date", van).lte("date", tot).order("date").order("id").range(a, b),
    "google_ads_product_performance",
    { max },
  );
  return { data: rijen, afgekapt };
}

/**
 * De conversieacties uit de sync (blok C6, migratie 127): de instellingen per actie en de conversies per actie
 * per campagne per maand van van t/m tot. Zonder migratie 127 (of bij een leesfout) null: dan kent de analyse
 * de acties niet en vraagt ze ernaar, zoals vóór 127. Nooit een stil lege lijst: leeg is "geen acties", null
 * is "niet gesynct".
 */
export async function laadConversieacties(supabase: SupabaseClient, clientId: string, van: string, tot: string): Promise<{ acties: Rij[] | null; maanden: Rij[] | null; fout: string | null }> {
  const acties = await supabase.from("ads_conversion_actions").select("*").eq("client_id", clientId).limit(1000);
  if (acties.error) return { acties: null, maanden: null, fout: ontbreektTabel(acties.error) ? null : acties.error.message };
  try {
    const { rijen } = await alleRijen<Rij>(
      (a, b) => supabase.from("ads_conversion_action_monthly").select("*").eq("client_id", clientId).gte("month", van).lte("month", tot).order("month").order("campaign_id").order("conversion_action_id").range(a, b),
      "ads_conversion_action_monthly",
    );
    return { acties: (acties.data ?? []) as Rij[], maanden: rijen, fout: null };
  } catch (e) {
    const melding = e instanceof Error ? e.message : String(e);
    return { acties: (acties.data ?? []) as Rij[], maanden: null, fout: ontbreektTabel({ message: melding }) ? null : melding };
  }
}

/**
 * De stand van de productdata voor S-01 (C5): de Shopping-productrijen in de geladen maanden, en of de sync
 * "ophalen mislukt" meldde (ads_dimension_availability, lib/sync/product-dekking.ts). Zuiver: de route geeft
 * de rijen en het dimensieprofiel.
 */
export function productdataStand(productRijen: readonly Rij[], dimensies: readonly Rij[]): ProductdataStand {
  const profiel = new Map(dimensies.map((d) => [String(d.dimension ?? ""), { notes: d.notes === null || d.notes === undefined ? null : String(d.notes) }] as const));
  return {
    shoppingRijen: productRijen.filter((r) => String(r.campaign_type ?? "").toUpperCase() === "SHOPPING").length,
    mislukt: productOphalenMislukt(profiel),
  };
}
