// Omzet en ROAS in het verloop en de campagnetabel van het sjabloon E-commerce (besluit eigenaar 12 december
// 2026: "omzet en ROAS ook in de grafiek van het verloop en in de campagnetabel, niet alleen in de
// kerncijfers en maandprestaties").
//
// WAAR. Op het kanaaltabblad van een klant met één kanaal, als het sjabloon E-commerce de blokken zet
// (kanaalSjabloonMerkteken === "ecommerce"). De dashboardpagina zet dan de context OmzetInBlokken
// (components/dashboard/omzet-in-blokken.tsx) om het tabblad, en het raster (kanaal-raster.tsx) geeft het
// door aan de grafieken en de tabellen. Elders (andere sjablonen, meer kanalen, het tabblad Campagnes)
// verandert niets.
//
// WAT. Het verloop op Google: omzet per maand (staven, waar het conversies waren) en ROAS per maand (lijn,
// waar het de CPA was). Op Meta, LinkedIn en Microsoft: spend en omzet per maand, met de ROAS over de
// maanden bij de kerncijfers. De campagnetabellen: twee kolommen Omzet en ROAS, ook in de totaalrij.
//
// GEEN RIJ NULLEN. Is er in de periode (of bij de campagnes) nergens omzet gemeten, dan geen omzetgrafiek en
// geen omzetkolommen: de grafiek zegt in één rustige zin waarom, de tabel blijft zoals hij was, en de uitleg
// boven de blokken (sjabloonUitlegOpKanaal, E-commerce zonder gemeten omzet) zegt het al voor de klant.
// Zuiver, voor de test.

import type { SjabloonId } from "@/lib/benchmark/sjabloon-voorstel";

/** Tonen het verloop en de campagnetabel van dit sjabloon omzet en ROAS? */
export function omzetInBlokken(sjabloon: SjabloonId | null | undefined): boolean {
  return sjabloon === "ecommerce";
}

/** Is er in deze rijen ergens omzet gemeten? */
export function heeftGemetenOmzet(rijen: ReadonlyArray<{ revenue?: number | null }>): boolean {
  return rijen.some((r) => (r.revenue ?? 0) > 0);
}

/** De ROAS van een omzet op kosten; null zonder kosten (niet te berekenen is geen nul). */
export function roasVan(omzet: number, kosten: number): number | null {
  return kosten > 0 && Number.isFinite(omzet) ? omzet / kosten : null;
}

/**
 * De punten van het omzetverloop van Google: omzet per maand en ROAS per maand. Null als er in deze maanden
 * nergens omzet is: dan GEEN reeks nullen, maar de zin GEEN_OMZET_IN_PERIODE.
 */
export function omzetVerloop(maanden: ReadonlyArray<{ revenue: number; adSpend: number }>): { omzet: number[]; roas: (number | null)[] } | null {
  if (!heeftGemetenOmzet(maanden)) return null;
  return { omzet: maanden.map((m) => m.revenue), roas: maanden.map((m) => roasVan(m.revenue, m.adSpend)) };
}

/**
 * De ROAS over een reeks maanden uit de ONAFGERONDE sommen (de grafiek rondt per maand af voor de staven; een
 * ROAS uit afgeronde maanden kon in de laatste decimaal van die in de band verschillen). Null zonder kosten.
 */
export function roasOverMaanden(maanden: ReadonlyArray<{ spend: number; lijn: number }>): number | null {
  const kosten = maanden.reduce((t, m) => t + (Number.isFinite(m.spend) ? m.spend : 0), 0);
  const omzet = maanden.reduce((t, m) => t + (Number.isFinite(m.lijn) ? m.lijn : 0), 0);
  return roasVan(omzet, kosten);
}

export const GEEN_OMZET_IN_PERIODE = "Geen maand met omzet in deze periode, dus geen omzet of ROAS om te tonen.";

/** Krijgt de campagnetabel de kolommen Omzet en ROAS? Alleen in het omzetbeeld en met ergens gemeten omzet. */
export function omzetKolommen(aan: boolean, campagnes: ReadonlyArray<{ waarde?: number | null }>): boolean {
  return aan && campagnes.some((c) => (c.waarde ?? 0) > 0);
}
