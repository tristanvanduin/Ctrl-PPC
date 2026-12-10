// De STANDEN van pakket 1 van het sync-advies (10 december 2026; lib/sync/pakket1.ts, migratie 135) voor de
// maandanalyse: wat de sync erbij leest, geladen voor het feitenblad (diagnose-feiten.ts, syncStandFeiten) en de
// detectoren (detectoren-sync-stand.ts).
//
// Elke bron is null als hij NIET GEMETEN is: de tabel ontbreekt (migratie 135 niet gedraaid), de kolommen ontbreken
// (dan leest de detector een rij zonder het veld), of een leesfout. Leeg is gemeten en niets. Zo wordt een datagat
// nooit "niets gevonden" (GO7). Elke tabel letterlijk in zijn eigen .from(...): de terugtest leest de tabellen van de
// keten uit de bron (lib/terugtest/__tijdregels_dekking_test.ts) en heeft voor elk een tijdregel.
//
// Bestaande tabellen met nieuwe kolommen worden met select("*") gelezen: de datagrondpoort (scripts/check-datagrond.mjs)
// kent de kolommen van 135 pas na het draaien, en een kolom die ontbreekt, ontbreekt dan gewoon in de rij.

import type { SupabaseClient } from "@supabase/supabase-js";
import { alleRijen } from "@/lib/analysis/db-veilig";
import { ontbreektTabel } from "@/lib/util/ontbrekende-tabel";

type Rij = Record<string, unknown>;

export interface SyncStand {
  catalogus: Rij[] | null;
  advertentieStatus: Rij[] | null;
  pmaxAssetStatus: Rij[] | null;
  zoekwoordInventaris: Rij[] | null;
  doelgroeplijsten: Rij[] | null;
  /** ads_account_instellingen: één rij, of null. */
  accountInstellingen: Rij | null;
  /** De zoektermen van Performance Max (ads_pmax_search_terms_monthly) van `van` t/m `tot`. */
  pmaxZoektermen: Rij[] | null;
  /** Wat niet te lezen was (geen ontbrekende tabel: die is gewoon "niet gemeten"). */
  fouten: string[];
}

/** Hoogstens zoveel rijen per stand (een account met tienduizenden zoekwoorden of producten). */
export const MAX_RIJEN_STAND = 50_000;

async function veilig<T>(fouten: string[], naam: string, fn: () => Promise<T>): Promise<T | null> {
  try {
    return await fn();
  } catch (e) {
    const melding = e instanceof Error ? e.message : String(e);
    if (!ontbreektTabel({ message: melding })) fouten.push(`${naam}: ${melding}`);
    return null;
  }
}

const ofFout = <T>(res: { data: T | null; error: { message?: string; code?: string } | null }, naam: string): T => {
  if (res.error) throw new Error(`${naam}: ${res.error.message ?? res.error.code ?? "fout"}`);
  return (res.data ?? []) as T;
};

/** Laadt de standen; gooit nooit. `van` en `tot` (YYYY-MM-DD) zijn het venster van de PMax-zoektermen. */
export async function laadSyncStand(supabase: SupabaseClient, clientId: string, van: string, tot: string): Promise<SyncStand> {
  const fouten: string[] = [];
  const [catalogus, advertentieStatus, pmaxAssetStatus, zoekwoordInventaris, doelgroeplijsten, instellingen, pmaxZoektermen] = await Promise.all([
    veilig(fouten, "ads_shopping_products", async () => (await alleRijen<Rij>(
      (a, b) => supabase.from("ads_shopping_products").select("*").eq("client_id", clientId).order("item_id").range(a, b), "ads_shopping_products", { max: MAX_RIJEN_STAND })).rijen),
    veilig(fouten, "google_ads_ad_meta", async () => (await alleRijen<Rij>(
      (a, b) => supabase.from("google_ads_ad_meta").select("*").eq("client_id", clientId).order("ad_id").range(a, b), "google_ads_ad_meta", { max: MAX_RIJEN_STAND })).rijen),
    veilig(fouten, "ads_pmax_asset_performance", async () => (await alleRijen<Rij>(
      (a, b) => supabase.from("ads_pmax_asset_performance").select("*").eq("client_id", clientId).order("id").range(a, b), "ads_pmax_asset_performance", { max: MAX_RIJEN_STAND })).rijen),
    veilig(fouten, "ads_keyword_inventaris", async () => (await alleRijen<Rij>(
      (a, b) => supabase.from("ads_keyword_inventaris").select("*").eq("client_id", clientId).order("keyword_id").range(a, b), "ads_keyword_inventaris", { max: MAX_RIJEN_STAND })).rijen),
    veilig(fouten, "ads_user_lists", async () => ofFout<Rij[]>(await supabase.from("ads_user_lists").select("*").eq("client_id", clientId).limit(5000), "ads_user_lists")),
    veilig(fouten, "ads_account_instellingen", async () => ofFout<Rij[]>(await supabase.from("ads_account_instellingen").select("*").eq("client_id", clientId).limit(1), "ads_account_instellingen")),
    veilig(fouten, "ads_pmax_search_terms_monthly", async () => (await alleRijen<Rij>(
      (a, b) => supabase.from("ads_pmax_search_terms_monthly").select("*").eq("client_id", clientId).gte("month", van).lte("month", tot).order("month").order("search_term").range(a, b),
      "ads_pmax_search_terms_monthly", { max: MAX_RIJEN_STAND })).rijen),
  ]);
  // Een rij van vóór migratie 135 (zonder de kolom) telt voor die bron als niet gemeten.
  const metKolom = (rijen: Rij[] | null, kolom: string) => (rijen && (rijen.length === 0 || rijen.some((r) => kolom in r)) ? rijen : null);
  return {
    catalogus,
    advertentieStatus: metKolom(advertentieStatus, "approval_status"),
    pmaxAssetStatus: metKolom(pmaxAssetStatus, "approval_status"),
    zoekwoordInventaris,
    doelgroeplijsten,
    accountInstellingen: instellingen && instellingen.length > 0 ? instellingen[0] : null,
    pmaxZoektermen,
    fouten,
  };
}
