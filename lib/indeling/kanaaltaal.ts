// De kanaaltaal: in welke woorden de kerncijfers van een klant staan.
//
// ── WAAROM ──────────────────────────────────────────────────────────────────
//
// Het Overzicht toonde elke klant dezelfde vijf cijfers: Conversies, Omzet, Advertentiekosten, ROAS
// en CPA. Een leadklant (geen omzet) las daar "Omzet € 0" en "ROAS 0,00" of "—": twee van de vijf
// grote getallen zeggen dan niets, en "€ 0" leest als een gemeten nul in plaats van "meten we niet".
//
// ── DE REGEL ────────────────────────────────────────────────────────────────
//
//   omzet      de vijf cijfers zoals ze altijd waren. Ook voor elke klant MET omzet, wat het sjabloon
//              ook zegt: zo ziet een klant met omzet precies wat hij zag, en blijft de cijfercontrole
//              (die op de demo met omzet leest) ongewijzigd.
//   conversies Conversies, Advertentiekosten, CPA.
//   leads      Leads, Advertentiekosten, CPL: hetzelfde getal onder het woord dat de klant gebruikt.
//
// Wat als conversie telt verandert niet: dat is de conversieselectie per kanaal. Alleen het woord.
//
// "Heeft omzet" gaat over de KLANT (alle kanalen, alle geladen maanden), niet over de gekozen
// periode of het gekozen kanaal. Anders wisselde de taal mee met de kanaalkeuze: de demo heeft
// omzet op Google en niet op LinkedIn, en dan stond er op de LinkedIn-knop ineens "Leads".

import type { SjabloonId } from "@/lib/benchmark/sjabloon-voorstel";

export type Kanaaltaal = "omzet" | "conversies" | "leads";

/**
 * De taal voor deze klant.
 *
 * @param heeftOmzet  null = nog niet bekend: dan de omzettaal, want dat is wat er altijd stond, en
 *                    een klant met omzet hoort tijdens het laden niet even "Leads" te zien.
 * @param sjabloon    het gekozen of voorgestelde sjabloon; null = nog niet bekend.
 * @param leadSignaal B2B of LinkedIn-leads (heeftLeadSignaal): beslist voor Beurs en Management.
 * @param bewust      het sjabloon is een besluit (opgeslagen keuze of bureaustandaard), geen afleiding.
 */
export function kiesKanaaltaal(p: { heeftOmzet: boolean | null; sjabloon: SjabloonId | null; leadSignaal: boolean; bewust: boolean }): Kanaaltaal {
  if (p.heeftOmzet !== false) return "omzet";
  switch (p.sjabloon) {
    // E-commerce zonder omzet: alleen als het bureau dat BESLOOT de omzet in beeld, ook als hij nul
    // is (dan ontbreekt de tracking, en dat hoort op te vallen). Uit de regels (een Merchant
    // Center-account, een orderwaarde-segment, een e-commercesector) is het een gok, en dan las een
    // leadklant weer "Omzet € 0" en een lege ROAS: precies wat de kanaaltaal moest weghalen.
    case "ecommerce": return p.bewust ? "omzet" : "conversies";
    case "leadgen_b2b": return "leads";
    case "beurs":
    case "management": return p.leadSignaal ? "leads" : "conversies";
    default: return "conversies";
  }
}

/** Het woord voor de conversie en voor de prijs ervan, voor koppen en uitleg. */
export function conversieWoorden(taal: Kanaaltaal): { conversie: string; prijs: string } {
  return taal === "leads" ? { conversie: "Leads", prijs: "CPL" } : { conversie: "Conversies", prijs: "CPA" };
}

/**
 * De tegels van een kerncijferrij in deze taal. Werkt op labels, zodat de band, de tegels en de
 * dagtegels (drie lijsten met elk hun eigen velden) dezelfde regel delen. De omzettaal geeft de
 * lijst ONGEWIJZIGD terug, zelfde objecten en volgorde.
 */
export function tegelsInTaal<T extends { label: string }>(tegels: readonly T[], taal: Kanaaltaal): T[] {
  if (taal === "omzet") return tegels as T[];
  const woorden = conversieWoorden(taal);
  return tegels
    .filter((t) => t.label !== "Omzet" && t.label !== "ROAS")
    .map((t) => (t.label === "Conversies" ? { ...t, label: woorden.conversie }
      : t.label === "CPA" ? { ...t, label: woorden.prijs } : t));
}

/** Of er in deze maanden ergens omzet is. Null zolang er nog geen enkele bron geladen is. */
export function heeftOmzetIn(bronnen: ReadonlyArray<ReadonlyArray<{ revenue?: number | null }> | null>): boolean | null {
  const geladen = bronnen.filter((b): b is ReadonlyArray<{ revenue?: number | null }> => b !== null);
  if (geladen.length === 0) return null;
  return geladen.some((b) => b.some((m) => (m.revenue ?? 0) > 0));
}
