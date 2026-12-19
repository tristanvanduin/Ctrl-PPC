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
import type { AutoApplyBewijs } from "@/lib/analysis/auto-apply";
import { laadAutoApplyBewijs } from "@/lib/analysis/auto-apply-laden";

type Rij = Record<string, unknown>;

export interface SyncStand {
  catalogus: Rij[] | null;
  advertentieStatus: Rij[] | null;
  pmaxAssetStatus: Rij[] | null;
  /**
   * De PMax-assets van de laatste schrijfactie, ook als approval_status leeg is (jury maandrun 19 december 2026, punt 8: stap 8
   * en de assetdekking). pmaxAssetStatus blijft null zonder gevulde beoordeling (beleid, S-03); deze niet.
   */
  pmaxAssets: Rij[] | null;
  zoekwoordInventaris: Rij[] | null;
  doelgroeplijsten: Rij[] | null;
  /** ads_account_instellingen: één rij, of null. */
  accountInstellingen: Rij | null;
  /** De zoektermen van Performance Max (ads_pmax_search_terms_monthly) van `van` t/m `tot`. */
  pmaxZoektermen: Rij[] | null;
  /**
   * Auto-Apply: de abonnementen (ads_auto_apply_abonnementen, migratie 141; null = niet gemeten) en de Auto-Apply-
   * wijzigingen uit ads_change_history (null = niet te lezen). lib/analysis/auto-apply-laden.ts.
   */
  autoApply: AutoApplyBewijs;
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

/**
 * Een stand ouder dan dit (de nieuwste rij) is niet meer de stand van vandaag: de wekelijkse laag haalt hem elke week,
 * dus twee weken zonder verversing betekent dat de eenheid niet meer gevraagd wordt (geen Shopping of PMax meer, de
 * tabel is weg) of al twee keer faalde. Dan NIET GEMETEN, nooit "de stand van vandaag" (review pakket 1, punt 7).
 * Herkomst: eigen afleiding: twee keer de wekelijkse ophaal.
 */
export const STAND_MAX_DAGEN = 14;
/**
 * Rijen die zoveel ouder zijn dan de nieuwste rij van de klant, zaten niet in de laatste schrijfactie (punt 2). Herkomst:
 * eigen afleiding: één sync van een klant duurt minuten, zes uur is ruim daarboven en ruim onder een dag.
 */
export const STAND_ZELFDE_RUN_MS = 6 * 3_600_000;

const tijdVan = (r: Rij, kolom: string): number | null => { const t = Date.parse(String(r[kolom] ?? "")); return Number.isFinite(t) ? t : null; };

/**
 * De verse rijen van een stand (puur, getest in __sync_stand_test.ts): null als de nieuwste rij ouder is dan
 * STAND_MAX_DAGEN voor `nu`; anders alleen de rijen van de laatste schrijfactie (binnen STAND_ZELFDE_RUN_MS van de
 * nieuwste). Zo telt een advertentie die werd verwijderd (en dus niet meer terugkomt uit een vraag die REMOVED
 * uitsluit) niet als stand van vandaag, ook niet als een oudere upsert haar rij liet staan. Rijen zonder tijd (een
 * terugtest, een rij van vóór de kolom): ongemoeid. Leeg blijft leeg (gemeten en niets).
 */
export function versteRijen(rijen: Rij[] | null, kolom: string, nu: Date): Rij[] | null {
  if (!rijen || rijen.length === 0) return rijen;
  const tijden = rijen.map((r) => tijdVan(r, kolom)).filter((t): t is number => t !== null);
  if (tijden.length === 0) return rijen;
  const nieuwste = Math.max(...tijden);
  if (nu.getTime() - nieuwste > STAND_MAX_DAGEN * 86_400_000) return null;
  return rijen.filter((r) => { const t = tijdVan(r, kolom); return t === null || nieuwste - t <= STAND_ZELFDE_RUN_MS; });
}

/**
 * Een bron telt als GEMETEN voor `kolom` als minstens één rij hem gevuld heeft. Een rij met de kolom maar de waarde null
 * is na het draaien van 135 een oude rij die de wekelijkse laag nog niet ververste: zonder deze regel las "niet
 * gemeten" een week lang als "gemeten, geen afkeuring" (review pakket 1, punt 3). approval_status is voor een bestaande
 * advertentie of asset altijd gevuld. Leeg blijft leeg. Puur.
 */
export function metGevuldeKolom(rijen: Rij[] | null, kolom: string): Rij[] | null {
  if (!rijen) return null;
  if (rijen.length === 0) return rijen;
  return rijen.some((r) => r[kolom] !== null && r[kolom] !== undefined && r[kolom] !== "") ? rijen : null;
}

/**
 * Laadt de standen; gooit nooit. `van` en `tot` (YYYY-MM-DD) zijn het venster van de PMax-zoektermen; `nu` het moment
 * waartegen een stand te oud is (STAND_MAX_DAGEN). `autoApplyVenster`: het venster van de Auto-Apply-geschiedenis (AA-01), van
 * `vanaf` (het begin van de focusmaand) tot `nu` (vandaag, in een terugtest de peildatum); review 11 december 2026: met
 * "de 30 dagen voor nu" viel een maand die later werd geanalyseerd buiten AA-01, terwijl de wijzigingslijst hem noemde.
 */
export async function laadSyncStand(
  supabase: SupabaseClient, clientId: string, van: string, tot: string, nu: Date = new Date(),
  autoApplyVenster: { vanaf?: Date; nu?: Date } = {},
): Promise<SyncStand> {
  const fouten: string[] = [];
  const [catalogus, advertentieStatus, pmaxAssetStatus, zoekwoordInventaris, doelgroeplijsten, instellingen, pmaxZoektermen, autoApply] = await Promise.all([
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
    laadAutoApplyBewijs(supabase, clientId, autoApplyVenster.nu ?? nu, { vanaf: autoApplyVenster.vanaf }),
  ]);
  // Een rij van vóór migratie 135 (zonder de kolom, of met de kolom nog leeg) telt voor die bron als niet gemeten; een
  // stand van meer dan twee weken oud ook, en van de rest alleen de rijen van de laatste schrijfactie.
  const vers = (rijen: Rij[] | null, kolom: string) => versteRijen(rijen, kolom, nu);
  const instellingenVers = vers(instellingen, "opgehaald_op");
  return {
    catalogus: vers(catalogus, "opgehaald_op"),
    advertentieStatus: metGevuldeKolom(vers(advertentieStatus, "updated_at"), "approval_status"),
    pmaxAssetStatus: metGevuldeKolom(vers(pmaxAssetStatus, "synced_at"), "approval_status"),
    pmaxAssets: vers(pmaxAssetStatus, "synced_at"),
    zoekwoordInventaris: vers(zoekwoordInventaris, "opgehaald_op"),
    doelgroeplijsten: vers(doelgroeplijsten, "opgehaald_op"),
    accountInstellingen: instellingenVers && instellingenVers.length > 0 ? instellingenVers[0] : null,
    pmaxZoektermen,
    autoApply: autoApply.bewijs,
    fouten: [...fouten, ...autoApply.fouten],
  };
}
