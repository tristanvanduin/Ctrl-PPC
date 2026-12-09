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
import type { Afkapping } from "./feitenblad";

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
