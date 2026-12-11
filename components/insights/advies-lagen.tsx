"use client";

// De drie lagen van een advies uit de Google-weekanalyse, en het label "Eerst controleren" met de
// reden. Gedeeld door Aanbevelingen (sop_recommendations, de lagen staan in de onderbouwing) en de
// Goedkeuringswachtrij (sprint_hypotheses, de lagen staan in metadata.cijferpoort). Waar de poort
// niet draaide (andere kanalen, oudere runs) is er niets om te tonen en rendert dit niets.
// Zie lib/analysis/advies-cijferpoort.ts.

import { AlertTriangle } from "lucide-react";
import { toonAnalyseTekst } from "@/lib/weergave/analysetekst";

export function EerstControlerenLabel({ redenen }: { redenen: readonly string[] }) {
  return (
    <div data-advies-status="eerst-controleren" className="mt-1.5 rounded-md border border-amber-300 bg-amber-50 px-2 py-1.5 text-meta text-amber-900 dark:border-amber-700 dark:bg-amber-950/40 dark:text-amber-100">
      <p className="flex items-center gap-1.5 font-semibold">
        <AlertTriangle className="h-3.5 w-3.5 shrink-0" aria-hidden /> Eerst controleren
      </p>
      {redenen.length > 0 && (
        <ul className="mt-0.5 list-disc space-y-0.5 pl-5">
          {redenen.map((r) => <li key={r}>{toonAnalyseTekst(r)}</li>)}
        </ul>
      )}
      <p className="mt-0.5 text-micro opacity-80">Geen uitvoerbare actie: ga dit eerst na. De volgende analyse beoordeelt het opnieuw.</p>
    </div>
  );
}

/** Observatie (gemeten), mogelijke verklaring (onzeker) en advies, gescheiden. */
export function AdviesLagen({ observatie, verklaringen, advies }: {
  observatie: string | null;
  verklaringen: readonly string[];
  advies: string;
}) {
  return (
    <dl data-advies-lagen className="mt-1 grid grid-cols-[auto_1fr] gap-x-2 gap-y-0.5 text-meta">
      <dt className="font-medium text-brand-gray">Observatie</dt>
      <dd className="text-muted-foreground">{observatie ? toonAnalyseTekst(observatie) : "niet apart vastgelegd"}</dd>
      <dt className="font-medium text-brand-gray">Mogelijke verklaring</dt>
      <dd className="text-muted-foreground">
        {verklaringen.length > 0 ? <>{verklaringen.map((v) => toonAnalyseTekst(v)).join(" · ")} <span className="italic">(onzeker)</span></> : "geen genoemd"}
      </dd>
      <dt className="font-medium text-brand-gray">Advies</dt>
      <dd className="text-brand-gray">{toonAnalyseTekst(advies)}</dd>
    </dl>
  );
}
