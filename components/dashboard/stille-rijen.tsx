"use client";

// Campagnes zonder kosten standaard dicht (visuele ronde 11 december 2026, B2).
//
// Op Campagnes van een klant met een lange historie stonden dertig en meer campagnes van € 0 tussen
// de actieve: gepauzeerde, oude beurscampagnes, proefjes. Wie wil weten wat er draait, moest erdoor
// scrollen. Nu staan ze achter één knop onder de tabel, met het aantal erbij.
//
// DE TOTAALRIJ BLIJFT OVER ALLE RIJEN TELLEN. Een campagne zonder kosten en zonder vertoningen voegt
// aan de som niets toe, maar de regel is principieel: de lijst is ingekort, de som niet (de
// cijfercontrole legt de gemerkte totaalrij naast het kanaaltotaal). De teller "Totaal (n)" ook.
// De openstand wordt niet bewaard: geen browseropslag.

import { useState } from "react";
import { ChevronDown } from "lucide-react";

/** Stil: in de periode geen kosten, geen vertoningen en geen conversies. */
export function isStil(r: { spend: number; impressions?: number | null; conversions?: number | null }): boolean {
  return !(r.spend > 0) && !((r.impressions ?? 0) > 0) && !((r.conversions ?? 0) > 0);
}

/**
 * De rijen om te tonen en het aantal dat dicht staat. `behoud`: een stille rij die toch moet staan
 * (een campagne die "gestopt" is ten opzichte van de vergelijkingsperiode: dat is een verandering).
 */
export function splitsStil<T extends { spend: number; impressions?: number | null; conversions?: number | null }>(
  rijen: readonly T[],
  open: boolean,
  behoud: (r: T) => boolean = () => false,
): { zichtbaar: T[]; stil: number } {
  const stil = rijen.filter((r) => isStil(r) && !behoud(r)).length;
  if (open || stil === 0) return { zichtbaar: [...rijen], stil };
  return { zichtbaar: rijen.filter((r) => !isStil(r) || behoud(r)), stil };
}

/**
 * Welke rijen niet onder de inkorting tot de duurste twintig vallen (review 11 december 2026). De rijen
 * staan op kosten aflopend, dus een gestopte of stille campagne (weinig of geen kosten) stond achter de
 * twintigste: bij meer dan twintig actieve campagnes waren de gestopte rijen (die B2 bewust laat staan)
 * standaard onzichtbaar, en veranderde "campagnes zonder kosten tonen" niets zichtbaars, alleen het getal
 * achter "Toon nog N campagnes". Nu staan die rijen ONDER de twintig, buiten de inkorting.
 */
export function buitenInkorting(r: { spend: number; impressions?: number | null; conversions?: number | null }, stilleOpen: boolean, gestopt: boolean): boolean {
  return gestopt || (stilleOpen && isStil(r));
}

/** De ingekorte lijst plus de rijen buiten de inkorting eronder; uitgeklapt alles in de oorspronkelijke volgorde. */
export function metRijenBuitenInkorting<T>(alle: readonly T[], ingekort: readonly T[], uitgeklapt: boolean, buiten: (r: T) => boolean): T[] {
  if (uitgeklapt) return [...alle];
  return [...ingekort, ...alle.filter(buiten)];
}

export function useStilleRijen() {
  const [open, setOpen] = useState(false);
  return { open, toggle: () => setOpen((v) => !v) };
}

/** De knop onder de tabel. Niets als er geen stille rijen zijn. */
export function StilleRijenKnop({ stil, open, onToggle }: { stil: number; open: boolean; onToggle: () => void }) {
  if (stil === 0) return null;
  return (
    <button
      type="button"
      onClick={onToggle}
      aria-expanded={open}
      data-stille-rijen={stil}
      className="w-full px-5 py-2.5 text-meta font-medium text-brand-blue-ink hover:bg-gray-50 border-t border-border flex items-center justify-center gap-1.5 transition-colors"
    >
      <ChevronDown className={`w-3.5 h-3.5 transition-transform ${open ? "rotate-180" : ""}`} aria-hidden />
      {open
        ? `Verberg de ${stil === 1 ? "campagne" : `${stil} campagnes`} zonder kosten`
        : `${stil === 1 ? "1 campagne" : `${stil} campagnes`} zonder kosten tonen`}
    </button>
  );
}
