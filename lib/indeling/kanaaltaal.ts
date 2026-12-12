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
//   leads_waarde  Leads, Advertentiekosten, CPL, en daarnaast Conversiewaarde en ROAS (besluit eigenaar 12
//              december 2026). Alleen voor een leadtaal met omzet (Leadgen B2B, of een BEWUST gekozen Beurs
//              of Management met een leadsignaal) MET een conversiewaarde die betekenisvol is (waarde-betekenisvol.ts: de klant stuurt
//              op waarde, importeert offline waarde, of de waarde per conversie varieert echt). Een vaste
//              telwaarde (1 per lead) is geen omzet: dan "leads", zonder ROAS. Leads en CPL blijven leidend:
//              zij staan voorop, de waarde erachter.
//
// Wat als conversie telt verandert niet: dat is de conversieselectie per kanaal. Alleen het woord.
//
// "Heeft omzet" gaat over de KLANT (alle kanalen, alle geladen maanden), niet over de gekozen
// periode of het gekozen kanaal. Anders wisselde de taal mee met de kanaalkeuze: de demo heeft
// omzet op Google en niet op LinkedIn, en dan stond er op de LinkedIn-knop ineens "Leads".

import type { SjabloonId } from "@/lib/benchmark/sjabloon-voorstel";

export type Kanaaltaal = "omzet" | "conversies" | "leads" | "leads_waarde";

/** Spreekt deze taal van leads (met of zonder waarde ernaast)? */
export function isLeadtaal(taal: Kanaaltaal): boolean {
  return taal === "leads" || taal === "leads_waarde";
}

/** Toont deze taal een waarde en een ROAS? */
export function toontWaarde(taal: Kanaaltaal): boolean {
  return taal === "omzet" || taal === "leads_waarde";
}

/**
 * De taal voor deze klant.
 *
 * @param heeftOmzet  null = nog niet bekend: dan de omzettaal, want dat is wat er altijd stond, en
 *                    een klant met omzet hoort tijdens het laden niet even "Leads" te zien.
 * @param sjabloon    het gekozen of voorgestelde sjabloon; null = nog niet bekend.
 * @param leadSignaal B2B of LinkedIn-leads (heeftLeadSignaal): beslist voor Beurs en Management.
 * @param bewust      het sjabloon is een besluit (opgeslagen keuze of bureaustandaard), geen afleiding.
 * @param waardeBetekenisvol  waardeBetekenisvol(...).betekenisvol; null of weggelaten = niet bewezen. Telt
 *                    alleen bij een leadtaal met omzet: dan Leads en CPL met (true) of zonder (anders)
 *                    Conversiewaarde en ROAS ernaast.
 */
export function kiesKanaaltaal(p: { heeftOmzet: boolean | null; sjabloon: SjabloonId | null; leadSignaal: boolean; bewust: boolean; waardeBetekenisvol?: boolean | null }): Kanaaltaal {
  // Een leadklant met een conversiewaarde: de waarde staat er alleen naast als hij iets betekent. Een vaste
  // telwaarde (1 per lead) is geen omzet, en een ROAS daarop is een telling (besluit eigenaar 12 december 2026).
  // Met omzet geldt de leadtaal alleen bij Leadgen B2B (regel of keuze), of bij een BEWUST gekozen Beurs of
  // Management met leadsignaal. Een Beurs of Management uit de regels met omzet blijft omzet: het leadsignaal
  // staat bij elke klant met LinkedIn-data aan (one_click_leads zit in de standaardselectie), en een beurs met
  // ticketverkoop of een webshop las anders ineens "Leads" en "CPL" (review 12 december 2026, de demo).
  const leadtaalMetOmzet = p.sjabloon === "leadgen_b2b"
    || ((p.sjabloon === "beurs" || p.sjabloon === "management") && p.leadSignaal && p.bewust);
  if (p.heeftOmzet === true && leadtaalMetOmzet) return p.waardeBetekenisvol === true ? "leads_waarde" : "leads";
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

/**
 * Moet het waardesignaal (waarde-betekenisvol.ts) gelezen worden? Alleen als het de taal kan veranderen: een
 * klant met omzet die zonder signaal de leadtaal krijgt (dan "leads", of met een betekenisvolle waarde
 * "leads_waarde"). Het dashboard (use-indeling.ts) en het klantrapport (rapport-indeling.ts) lezen het verder niet:
 * het zijn tot twaalf maanden conversieacties (review 12 december 2026).
 */
export function waardeSignaalNodig(heeftOmzet: boolean | null, taalZonderSignaal: Kanaaltaal): boolean {
  return heeftOmzet === true && taalZonderSignaal === "leads";
}

/** Het woord voor de conversie en voor de prijs ervan, voor koppen en uitleg. */
export function conversieWoorden(taal: Kanaaltaal): { conversie: string; prijs: string } {
  return isLeadtaal(taal) ? { conversie: "Leads", prijs: "CPL" } : { conversie: "Conversies", prijs: "CPA" };
}

/**
 * De tegels van een kerncijferrij in deze taal. Werkt op labels, zodat de band, de tegels en de
 * dagtegels (drie lijsten met elk hun eigen velden) dezelfde regel delen. De omzettaal geeft de
 * lijst ONGEWIJZIGD terug, zelfde objecten en volgorde. Leads met waarde: eerst Leads, kosten en CPL,
 * daarna Omzet als "Conversiewaarde" (een leadwaarde is geen omzet) en ROAS.
 */
export function tegelsInTaal<T extends { label: string }>(tegels: readonly T[], taal: Kanaaltaal): T[] {
  if (taal === "omzet") return tegels as T[];
  const woorden = conversieWoorden(taal);
  const kern = tegels
    .filter((t) => t.label !== "Omzet" && t.label !== "ROAS")
    .map((t) => (t.label === "Conversies" ? { ...t, label: woorden.conversie }
      : t.label === "CPA" ? { ...t, label: woorden.prijs } : t));
  if (taal !== "leads_waarde") return kern;
  const waarde = tegels.filter((t) => t.label === "Omzet").map((t) => ({ ...t, label: WAARDE_LABEL }));
  return [...kern, ...waarde, ...tegels.filter((t) => t.label === "ROAS")];
}

/** Het woord voor de conversiewaarde van een leadklant: geen "Omzet". */
export const WAARDE_LABEL = "Conversiewaarde";

/** Of er in deze maanden ergens omzet is. Null zolang er nog geen enkele bron geladen is. */
export function heeftOmzetIn(bronnen: ReadonlyArray<ReadonlyArray<{ revenue?: number | null }> | null>): boolean | null {
  const geladen = bronnen.filter((b): b is ReadonlyArray<{ revenue?: number | null }> => b !== null);
  if (geladen.length === 0) return null;
  return geladen.some((b) => b.some((m) => (m.revenue ?? 0) > 0));
}
