/**
 * De duiding van een pacing-verhouding: welk woord en welke kleur bij "nu tegen toen".
 *
 * Waarom een eigen module (visuele ronde 11 december 2026, #34 en #51): blended-pacing en
 * channel-pacing hadden elk een eigen `kleurVan` en `tekstVan`, en daarin las
 * - conversies -8% tegen vorig jaar als GROEN "Gelijk aan vorig jaar" (de band 85-115% heette gelijk);
 * - "Loopt achter" groen bij spend en oranje bij conversies: hetzelfde woord, twee tonen.
 *
 * De regels hier:
 * - Eén label heeft één toon, wat de grootheid ook is (de test legt dat over alle verhoudingen).
 * - "Vrijwel gelijk" (jaar) en "In de pas" (maand) alleen binnen ±5%; daarbuiten "iets" (5-15%) of
 *   zonder bijwoord (>15%).
 * - Meer of minder uitgeven is geen oordeel: kosten zijn neutraal, behalve ruim meer dan toen
 *   (amber: daar hoort een blik op het budget bij). Groen is voorbehouden aan conversies die
 *   gelijk blijven of stijgen. Rood bestaat hier niet (dat is voor kosten zonder conversie).
 */

export type PacingGrootheid = "kosten" | "conversies";
export type PacingVergelijking = "jaar" | "maand";
export type PacingToon = "goed" | "let_op" | "neutraal" | "geen";

/** De kleuren als hex: de pacing tekent ze ook in een SVG-ring (stroke), waar een klasse niet werkt. */
export const PACING_KLEUR: Record<PacingToon, string> = {
  goed: "#22c55e",
  let_op: "#f59e0b",
  neutraal: "#64748b",
  geen: "#9ca3af",
};

export const VRIJWEL_GELIJK = 0.05;
export const DUIDELIJK = 0.15;

export interface PacingDuiding {
  tekst: string;
  toon: PacingToon;
  kleur: string;
}

function maak(tekst: string, toon: PacingToon): PacingDuiding {
  return { tekst, toon, kleur: PACING_KLEUR[toon] };
}

export function pacingDuiding(
  ratio: number | null | undefined,
  grootheid: PacingGrootheid,
  vergelijking: PacingVergelijking,
): PacingDuiding {
  if (ratio == null || !Number.isFinite(ratio)) {
    return maak(vergelijking === "jaar" ? "Geen vergelijking" : "Geen vorige maand", "geen");
  }
  const d = ratio - 1;

  if (vergelijking === "maand") {
    // Op dezelfde dag van de vorige maand: het tempo. "In de pas" alleen binnen ±5%, zoals
    // "vrijwel gelijk" op jaarniveau (review visueel #12): conversies -14% heetten hier groen "In de
    // pas". Tussen 5 en 15% "iets"; conversies die iets achterlopen zijn amber, niet groen.
    if (grootheid === "conversies") {
      if (d >= DUIDELIJK) return maak("Loopt voor", "goed");
      if (d >= VRIJWEL_GELIJK) return maak("Loopt iets voor", "goed");
      if (d > -VRIJWEL_GELIJK) return maak("In de pas", "goed");
      if (d > -DUIDELIJK) return maak("Loopt iets achter", "let_op");
      return maak("Loopt achter", "let_op");
    }
    if (d >= DUIDELIJK) return maak("Besteedt meer dan vorige maand", "let_op");
    if (d >= VRIJWEL_GELIJK) return maak("Besteedt iets meer dan vorige maand", "neutraal");
    if (d > -VRIJWEL_GELIJK) return maak("In de pas", "goed");
    if (d > -DUIDELIJK) return maak("Besteedt iets minder dan vorige maand", "neutraal");
    return maak("Besteedt minder dan vorige maand", "neutraal");
  }

  // Jaar tot nu tegen dezelfde maanden vorig jaar.
  if (Math.abs(d) < VRIJWEL_GELIJK) {
    return maak("Vrijwel gelijk aan vorig jaar", "neutraal");
  }
  if (grootheid === "conversies") {
    if (d >= DUIDELIJK) return maak("Hoger dan vorig jaar", "goed");
    if (d > 0) return maak("Iets hoger dan vorig jaar", "goed");
    if (d > -DUIDELIJK) return maak("Iets lager dan vorig jaar", "let_op");
    return maak("Lager dan vorig jaar", "let_op");
  }
  if (d >= DUIDELIJK) return maak("Meer besteed dan vorig jaar", "let_op");
  if (d > 0) return maak("Iets meer besteed dan vorig jaar", "neutraal");
  if (d > -DUIDELIJK) return maak("Iets minder besteed dan vorig jaar", "neutraal");
  return maak("Minder besteed dan vorig jaar", "neutraal");
}

/**
 * De kleur van een gerealiseerd-tegen-verwacht-verhouding in een maandtabel (C25, #60): 81-88%
 * stond in alarmrood. Dezelfde drempels als de pacing: vanaf 85% in de pas (groen), 70-85% amber,
 * daaronder rood. Bij een omgekeerde metriek (CPA: lager is beter) telt de omgekeerde verhouding.
 */
export function ratioKlasse(ratio: number, omgekeerd = false): "text-green-600" | "text-amber-600" | "text-red-500" {
  const r = omgekeerd ? (ratio > 0 ? 1 / ratio : Infinity) : ratio;
  if (r >= 1 - DUIDELIJK) return "text-green-600";
  if (r >= 0.7) return "text-amber-600";
  return "text-red-500";
}
