// Een leeg productantwoord terwijl Shopping kosten had: "ophalen mislukt", niet "geslaagd, 0 rijen".
//
// WAAROM (toets van 9 december 2026, alleen SELECT). In ads_product_performance_monthly en
// google_ads_product_performance stond bij geen enkel account één Shopping-productrij, terwijl elf accounts
// Shopping-kosten hadden; één daarvan had zes Shopping-campagnes en 4.782 kosten in november. Elke sync
// boekte beide datasets als geslaagd met 0 rijen, en de dimensie "product_performance" als "geen data". De
// maandanalyse van 8 december maakte daar "herstel de Merchant Center-koppeling" van: een datagat van ons,
// de klant aangerekend. De lege catch was op 8 december al weg (recordFetchFailure in
// getProductPerformanceByMonth); de vraag kwam dus LEEG terug, zonder fout, en niemand legde dat naast de
// Shopping-kosten van dezelfde run.
//
// DE REGEL. Een Shopping-campagne met kosten in het venster heeft productrijen in shopping_performance_view
// (een klik op een Shopping-advertentie IS een klik op een product). Geeft de productvraag voor zo'n venster
// geen enkele Shopping-rij, dan is het antwoord niet te vertrouwen: de dataset is mislukt, met de reden en
// de uitkomst van een peilvraag zonder onze filters (peilShoppingView in lib/api/google-ads.ts). De rijen die
// wel kwamen (Performance Max uit asset_group_product_group_view) worden gewoon geschreven.
//
// De melding begint met "ophalen mislukt" en noemt getProductPerformanceByMonth: zo lezen de maandanalyse
// (productOphalenMislukt, ontbrekendeDimensies in lib/analysis/maand-dekking.ts) en de diagnose S-01 het als
// mislukt, niet als leeg.
//
// Zuiver en zonder IO; getest in lib/sync/__productsync_leeg_test.ts.

/**
 * Onder dit bedrag (valuta van het account) aan Shopping-kosten in het hele venster toetsen we niet: een
 * catch-campagne van een paar cent kan in Google afgerond op een product vallen dat de view niet toont. Eén
 * hele eenheid is ver boven die afronding en ver onder elke Shopping-campagne die echt draait.
 */
export const PRODUCTTOETS_MIN_SHOPPING_KOSTEN = 1;

export interface ShoppingZonderProducten {
  /** Shopping-campagnes met kosten in het venster. */
  campagnes: number;
  /** Hun kosten samen, in de valuta van het account. */
  kosten: number;
}

/**
 * Shopping-kosten in het venster en geen enkele Shopping-productrij: de campagnes en hun kosten. Null als
 * er productrijen zijn, of geen (noemenswaardige) Shopping-kosten.
 */
export function shoppingZonderProductrijen(
  productRijen: readonly { campaignType?: string | null }[],
  campagneRijen: readonly { campaignType?: string | null; campaignName?: string | null; campaignId?: string | null; cost?: number | null }[],
): ShoppingZonderProducten | null {
  const isShopping = (t: string | null | undefined) => String(t ?? "").toUpperCase() === "SHOPPING";
  if (productRijen.some((r) => isShopping(r.campaignType))) return null;
  const campagnes = new Set<string>();
  let kosten = 0;
  for (const r of campagneRijen) {
    const k = Number(r.cost ?? 0);
    if (!isShopping(r.campaignType) || !(k > 0)) continue;
    kosten += k;
    campagnes.add(String(r.campaignId || r.campaignName || ""));
  }
  if (kosten < PRODUCTTOETS_MIN_SHOPPING_KOSTEN) return null;
  return { campagnes: campagnes.size, kosten };
}

const NL = new Intl.NumberFormat("nl-NL", { maximumFractionDigits: 0 });

/** De melding voor sync_runs en ads_dimension_availability.notes. */
export function productLeegMelding(leeg: ShoppingZonderProducten, peil: { rijen: number } | { fout: string } | null): string {
  const kern = `ophalen mislukt: getProductPerformanceByMonth gaf 0 Shopping-productrijen terwijl ${leeg.campagnes} Shopping-campagne(s) in dit venster samen ${NL.format(leeg.kosten)} kostten (leeg antwoord, geen fout); productniveau niet opgehaald`;
  if (!peil) return `${kern}.`;
  if ("fout" in peil) return `${kern}. Peilvraag zonder filters faalde ook: ${peil.fout.slice(0, 300)}`;
  return peil.rijen > 0
    ? `${kern}. Peilvraag zonder filters (geen campaign.status, geen kosten > 0, geen productsegmenten) gaf wel rijen: onze productvraag maakt de view leeg`
    : `${kern}. Peilvraag zonder filters gaf ook 0 rijen: shopping_performance_view is leeg voor dit account (Google of de Merchant Center-koppeling), niet onze vraag`;
}
