"use client";

// De regel "Indeling: Leadgen B2B (bureaustandaard) [Aanpassen]" op het Overzicht (ontwerp sectie 3a,
// fase 4). Alleen voor wie mag aanpassen (Growth+ en settings:write, client-dashboard.tsx): wie dat
// niet mag, ziet hier niets, ook geen uitgegrijsde knop. Onder de kerncijfers, naast de voorstelbalk,
// om dezelfde reden: erboven duwde hij de band omlaag die er al stond.

import { SlidersHorizontal } from "lucide-react";
import { SJABLOON_LABEL } from "@/lib/benchmark/sjabloon-voorstel";
import type { DashboardIndeling, IndelingBron } from "@/lib/indeling/sjablonen";
import { KANAAL_NAAM, type Kanaal } from "@/lib/kanalen/beschikbaar";

const BRON_LABEL: Record<IndelingBron | "concept", string> = {
  url: "via de adresbalk",
  keuze: "eigen keuze",
  bureau: "bureaustandaard",
  product: "standaard",
  concept: "voorbeeld, nog niet opgeslagen",
};

export function IndelingBalk({ indeling, bron, open, onOpen, omschrijving, kanaal }: {
  indeling: DashboardIndeling;
  bron: IndelingBron | "concept";
  open: boolean;
  onOpen: () => void;
  /** Op een kanaaltabblad (fase 7): wat er staat ("eigen indeling", "standaard"), in plaats van het sjabloon. */
  omschrijving?: string;
  /** Op een kanaaltabblad: het kanaal (data-kanaal), en de regel noemt het. */
  kanaal?: Kanaal;
}) {
  const eigen = indeling.blokken !== null ? "eigen indeling op basis van " : "";
  return (
    <div data-indeling-balk data-kanaal={kanaal} className="flex flex-wrap items-center gap-x-3 gap-y-1 text-meta text-muted-foreground">
      <p className="min-w-0 grow">
        {kanaal ? `Indeling ${KANAAL_NAAM[kanaal]}: ` : "Indeling: "}
        <span className="font-medium text-brand-gray">{omschrijving ?? <>{eigen}{SJABLOON_LABEL[indeling.sjabloon]}</>}</span> ({BRON_LABEL[bron]})
      </p>
      <button type="button" onClick={onOpen} aria-expanded={open}
        className="flex items-center gap-1.5 rounded-lg border border-border bg-card px-2.5 py-1 font-medium text-brand-gray hover:border-brand-blue">
        <SlidersHorizontal className="h-3.5 w-3.5" aria-hidden />
        Aanpassen
      </button>
    </div>
  );
}
