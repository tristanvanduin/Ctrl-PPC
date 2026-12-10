// PRODUCTPRIJZEN uit Google Ads (shopping_product.price_micros, v23), voor de gemiddelde productprijs van de
// maandanalyse (blok C-d, C7; aanvulling 8b van de specialist: "AOV = de gemiddelde waarde per product, de gemiddelde
// productprijs; Ctrl PPC zoekt die zelf uit de Shopping- en productdata").
//
// ── WAAROM ──────────────────────────────────────────────────────────────────
//
// google_ads_product_performance heeft een kolom mc_price, maar die kwam alleen uit Merchant Center
// (merchant_product_snapshots), en dat lezen wij niet: de scope "adwords" geeft daar geen toegang toe
// (privacytekst, paragraaf 4). Op 9 december 2026 (alleen SELECT): 183 productrijen bij 8 klanten, 0 met een prijs;
// merchant_product_snapshots leeg. De gewogen omzet per conversie is geen AOV (8b): die volgt de meting, en bij de
// gouden standaard (leads van 20 naast orders van 5k) zei hij niets over de producten.
//
// De Google Ads API heeft de prijs wel: shopping_product.price_micros met shopping_product.currency_code
// (developers.google.com/google-ads/api/fields/v23/shopping_product, gelezen 9 december 2026). Zonder filter op
// campagne is dat het "account scope": alle producten uit de gekoppelde Merchant Center-accounts, één rij per
// product. Datumsegmentatie mag daar niet (UNSUPPORTED_DATE_SEGMENTATION); de prijs is die van vandaag.
//
// ── WAT DE SYNC ERMEE DOET ──────────────────────────────────────────────────
//
// De prijs komt in mc_price van de productrijen van dezelfde sync, alleen waar Merchant Center er geen gaf, en
// alleen in de valuta van het account (een prijs in een andere valuta is geen AOV in de valuta van de cijfers).
// Het product-id van shopping_performance_view (segments.product_item_id) en shopping_product.item_id worden
// genormaliseerd zoals de Merchant-koppeling (kleine letters, zonder "online:").
//
// ── QUOTUM ──────────────────────────────────────────────────────────────────
//
// Eén verzoek (searchStream: één operatie) per account per sync, en ALLEEN als de productvraag van dezelfde sync
// productrijen MET een product-id gaf waarvan er een zonder Merchant-prijs is (moetPrijzenVragen). Op 9 december 2026
// had geen enkel account zulke rijen (de productsync kwam leeg terug; blok C-c), dus 0 per nacht. Sinds de
// sync-reparatie van 10 december (pakket 1) komen ook de PMax-producten met id binnen, en sinds de review ook die van
// gepauzeerde of verwijderde campagnes in het venster: de vraag gaat dus af voor elk account met Shopping- OF
// retail-PMax-kosten, niet alleen met een actieve Shopping-campagne. Live op 10 december 25 accounts met Shopping- of
// PMax-kosten sinds oktober 2025: tot ~25 per nacht (niet ~8; review pakket 1, punt 2), op een Explorer-quotum van
// 2.880 per dag voor alle bureaus samen (lib/sync/quotum.ts, open vraag A6). De rekenregel: één verzoek is één
// operatie, ongeacht het aantal velden of rijen.
//
// Een fout bij deze vraag laat de sync niet falen: de prijzen blijven leeg (een logregel), de maandanalyse valt
// dan terug op de omzet per conversie, en alleen bij een groene meting (diagnose-feiten.ts, aovFeiten).
//
// Zuiver (zonder IO); de vraag zelf staat in lib/api/google-ads.ts (getShoppingProductPrijzen). Getest in
// lib/sync/__productprijzen_test.ts.

export interface ShoppingProductPrijs {
  itemId: string;
  /** In de valuta van `valuta` (price_micros / 1.000.000). */
  prijs: number;
  valuta: string | null;
}

/** Het product-id zoals de Merchant-koppeling en de productrijen het vergelijken. */
export function normaliseerItemId(waarde: string | null | undefined): string {
  return String(waarde ?? "").trim().toLowerCase().replace(/^online:/, "");
}

/** Eén rij van FROM shopping_product (REST: camelCase; int64 als tekst) naar een prijs, of null. */
export function prijsUitRij(rij: Record<string, unknown>): ShoppingProductPrijs | null {
  const sp = (rij.shoppingProduct ?? rij.shopping_product ?? {}) as Record<string, unknown>;
  const itemId = normaliseerItemId(String(sp.itemId ?? sp.item_id ?? ""));
  const micros = Number(sp.priceMicros ?? sp.price_micros);
  if (!itemId || !Number.isFinite(micros) || micros <= 0) return null;
  const valuta = String(sp.currencyCode ?? sp.currency_code ?? "").trim().toUpperCase() || null;
  return { itemId, prijs: micros / 1_000_000, valuta };
}

/**
 * Per genormaliseerd product-id de prijs, alleen in de valuta van het account. Zonder bekende accountvaluta geen
 * prijzen: dan is niet te zeggen of de prijs in dezelfde munt staat als de kosten en de conversiewaarde.
 */
export function prijzenPerProduct(prijzen: readonly ShoppingProductPrijs[], accountValuta: string | null): Map<string, number> {
  const uit = new Map<string, number>();
  if (!accountValuta) return uit;
  for (const p of prijzen) if (p.valuta === accountValuta.toUpperCase() && !uit.has(p.itemId)) uit.set(p.itemId, p.prijs);
  return uit;
}

/**
 * De vraag kost een operatie: alleen als de productvraag van deze sync rijen gaf, en minstens één product geen
 * prijs uit Merchant Center heeft.
 */
export function moetPrijzenVragen(productIds: readonly string[], merchantMetPrijs: ReadonlySet<string>): boolean {
  return productIds.some((id) => !!normaliseerItemId(id) && !merchantMetPrijs.has(normaliseerItemId(id)));
}
