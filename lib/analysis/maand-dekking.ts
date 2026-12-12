// Datagaten eerlijk benoemen in de maandanalyse.
//
// WAAROM
//
// In de maandrun van 8 december (Meubelvoorbeeld.com) zei stap 6 "Herstel Merchant Center
// koppeling" en "data niet beschikbaar door ontbrekende Merchant Center koppeling". Die tekst stond
// vast in de route. In november draaiden zes Shopping-campagnes met 4.782 spend (16,6%), dus de
// koppeling werkte; onze productsync leverde 0 rijen en slikte de fout in
// (`catch { /* no Shopping data */ }` in google-ads.ts). Een datagat van ons werd zo de klant
// aangerekend. En de dekkingsregel bovenaan noemde alleen de stap zonder data, niet de regio's
// (ophalen mislukt met een 400) of de checkout-funnel.

import { safeDiv } from "@/lib/util/math";
import { metValutateken } from "@/lib/format/bedrag";

const nl = (v: number, dec = 0): string =>
  new Intl.NumberFormat("nl-NL", { minimumFractionDigits: dec, maximumFractionDigits: dec }).format(v);

export interface Stap6Invoer {
  /** Kosten van Shopping- en PMax-campagnes in de focusmaand. */
  shoppingKosten: number;
  totaleKosten: number;
  /** De productsync meldde een ophaalfout (ads_dimension_availability.notes). */
  ophalenMislukt?: boolean;
  /** De valuta van het account (leesKlantValuta); onbekend of niet meegegeven: zonder teken. */
  valuta?: string | null;
}

export interface Stap6Tekst {
  narrative: string;
  log_entries: string[];
  actie: string;
  campagne: string;
  verwachte_impact: string;
  conclusie: string;
}

/**
 * De tekst van stap 6 zonder productdata. Met Shopping-spend is het een datagat aan onze kant: de
 * tekst noemt het aandeel spend dat niet bekeken is en vraagt de sync na te lopen, niet de klant
 * om een koppeling te herstellen.
 */
export function stap6ZonderData(invoer: Stap6Invoer): Stap6Tekst {
  const aandeel = safeDiv(invoer.shoppingKosten, invoer.totaleKosten);
  if (invoer.shoppingKosten > 0 && aandeel != null) {
    const pct = nl(aandeel * 100, 1);
    const kosten = metValutateken(nl(invoer.shoppingKosten), invoer.valuta);
    const reden = invoer.ophalenMislukt ? "het ophalen van de productdata mislukte in onze sync" : "onze sync leverde geen productrijen";
    return {
      narrative: `Shopping- en PMax-campagnes draaiden deze maand met ${kosten} spend (${pct}% van het totaal), maar ${reden}. Dat ${pct}% van de spend is daarom niet op productniveau bekeken. Dit is een datagat aan onze kant, geen fout in het account.`,
      log_entries: [
        `Productniveau niet bekeken: ${pct}% van de spend (${kosten}) zit in Shopping/PMax, en ${reden}.`,
      ],
      actie: "Loop de productsync na (shopping_performance_view) en draai stap 6 opnieuw zodra er productrijen zijn",
      campagne: "Productsync",
      verwachte_impact: `Maakt de productanalyse mogelijk voor de ${pct}% van de spend die nu niet bekeken is.`,
      conclusie: `Productanalyse niet uitgevoerd: ${pct}% van de spend zit in Shopping/PMax, maar ${reden}.`,
    };
  }
  return {
    narrative: "Geen Shopping- of PMax-spend en geen productdata in deze maand; een productanalyse is niet van toepassing.",
    log_entries: ["Geen Shopping- of PMax-spend in deze maand; productanalyse niet van toepassing."],
    actie: "Geen productactie: er draaide geen Shopping of PMax",
    campagne: "Productsync",
    verwachte_impact: "Geen.",
    conclusie: "Productanalyse niet van toepassing: geen Shopping- of PMax-spend in deze maand.",
  };
}

/** Shopping- en PMax-kosten in de focusmaand uit ads_campaign_monthly. */
export function shoppingKostenInMaand(rijen: readonly Record<string, unknown>[], focusMaand: string): { shopping: number; totaal: number } {
  let shopping = 0;
  let totaal = 0;
  for (const r of rijen) {
    if (String(r.month ?? "").slice(0, 7) !== focusMaand) continue;
    const kosten = Number(r.cost ?? 0) || 0;
    totaal += kosten;
    if (/SHOPPING|PERFORMANCE_MAX/i.test(String(r.campaign_type ?? ""))) shopping += kosten;
  }
  return { shopping, totaal };
}

// ── Dekking uit de beschikbaarheid ─────────────────────────────────────────

/** De dimensies die de maandanalyse leest maar die geen eigen stap hebben om "geen data" te zeggen. */
const DIMENSIE_LABELS: Record<string, string> = {
  region: "regio's",
  product_performance: "productprestaties",
  checkout_metrics: "checkout-funnel",
  asset_group: "PMax-assetgroepen",
};

export interface OntbrekendeDimensie {
  naam: string;
  reden: "ophalen mislukt" | "geen data";
}

/**
 * Welke dimensies ontbreken, uit het dimensieprofiel (ads_dimension_availability). PMax-assetgroepen
 * tellen alleen als er PMax draait: zonder PMax is "geen data" geen gat.
 */
export function ontbrekendeDimensies(
  profiel: Map<string, { isAvailable?: boolean; notes?: string | null }> | null | undefined,
  opties: { heeftPmax: boolean }
): OntbrekendeDimensie[] {
  if (!profiel) return [];
  const uit: OntbrekendeDimensie[] = [];
  for (const [dimensie, label] of Object.entries(DIMENSIE_LABELS)) {
    if (dimensie === "asset_group" && !opties.heeftPmax) continue;
    const status = profiel.get(dimensie);
    if (!status || status.isAvailable) continue;
    uit.push({ naam: label, reden: /ophalen mislukt|mislukt|error/i.test(status.notes ?? "") ? "ophalen mislukt" : "geen data" });
  }
  return uit;
}

/**
 * De gaten uit de volledigheidscontrole (lib/sync/volledigheid.ts): alleen wat de sync nog dicht (inhalen loopt), wat
 * mislukte of wat verdacht leeg is. Wat Google niet levert, wat niet van toepassing is en de bewaarregel zijn geen gat: die staan met hun reden
 * in het Databasis-blok. Zuiver.
 */
export function ontbrekendUitVolledigheid(oordelen: ReadonlyArray<{ label: string; uitkomst: string; zin: string }>): Array<{ naam: string; reden: string }> {
  return oordelen.filter((o) => o.uitkomst === "inhaal_loopt" || o.uitkomst === "mislukt" || o.uitkomst === "verdacht_leeg")
    .map((o) => ({ naam: o.label, reden: o.uitkomst === "mislukt" ? "ophalen mislukt" : o.uitkomst === "verdacht_leeg" ? "verdacht leeg" : "inhalen loopt" }));
}

export function productOphalenMislukt(profiel: Map<string, { isAvailable?: boolean; notes?: string | null }> | null | undefined): boolean {
  const notes = [profiel?.get("product_performance")?.notes, profiel?.get("product")?.notes].filter(Boolean).join(" ");
  return /ophalen mislukt|getProductPerformanceByMonth/i.test(notes);
}

// ── Invoer die op zijn limiet stopte (jury maandrun 11 december 2026, fout h) ──

export interface InvoerLimiet {
  /** Wat de lezer ziet: "productprestaties (stap 6)". */
  naam: string;
  /** Hoeveel rijen de route las. */
  geladen: number;
  /** De limiet van de query: geladen >= limiet betekent dat er meer was. */
  limiet: number;
  /** Op welke maat de rijen gesorteerd waren ("kosten"). */
  op: string;
  /** Wist de route zelf dat er meer was (een telling of een opgeteld totaal)? Dan geldt dit, niet geladen >= limiet. */
  afgekapt?: boolean;
}

/**
 * De invoer die op zijn limiet stopte, voor de dekkingsregel: de kop zei op 11 december "alle 8 stappen hadden data",
 * terwijl stap 6 de 300 duurste van 1.270 productrijen kreeg en stap 7 de 500 duurste van 894 verspillende zoektermen.
 * Een stap met een deel van de data is niet "gedekt"; hij is deels gedekt, en dat staat erbij.
 */
export function afgekapteInvoer(limieten: readonly InvoerLimiet[]): Array<{ naam: string; reden: string }> {
  return limieten.filter((l) => l.limiet > 0 && (l.afgekapt ?? l.geladen >= l.limiet))
    .map((l) => ({ naam: l.naam, reden: `deels: alleen de ${nl(l.limiet)} rijen met de hoogste ${l.op}, de rest niet bekeken` }));
}
