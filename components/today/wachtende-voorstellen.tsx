"use client";

// "Welke beslissingen wachten", per klant, op de Vandaag-pagina (besluit eigenaar 7 december 2026).
//
// Per klant het aantal voorstellen dat op een oordeel wacht en het zwaarste (titel, ICE), met een
// link naar het Overzicht van die klant, waar "Wat nu" de volledige lijst heeft. Dezelfde bron en
// dezelfde regels als "Wat nu" (lib/overzicht/wachtende-voorstellen.ts): het aantal hier is het
// aantal dat daar onder "In totaal wachten er" staat, en het zwaarste voorstel is wat daar bovenaan
// staat. Beslissen gebeurt hier niet; dat blijft in Bevindingen.

import Link from "next/link";
import { ArrowRight, Lightbulb } from "lucide-react";
import { KANAAL_NAAM } from "@/lib/kanalen/beschikbaar";
import { LOGBOEK_DAGEN } from "@/lib/overzicht/logboek";
import type { WachtendeStand } from "@/lib/feed/use-today-feed";
import { toonAnalyseTitel } from "@/lib/weergave/analysetekst";

/** Hoeveel klanten er staan voor "toon alle". */
export const WACHTEND_ZICHTBAAR = 8;

const ICE = new Intl.NumberFormat("nl-NL", { maximumFractionDigits: 1 });

export function WachtendeVoorstellenPerKlant({ stand, alles = false, onAlles }: {
  stand: WachtendeStand;
  alles?: boolean;
  onAlles?: () => void;
}) {
  const lijst = alles ? stand.perKlant : stand.perKlant.slice(0, WACHTEND_ZICHTBAAR);
  const totaal = stand.perKlant.reduce((s, k) => s + k.aantal, 0);
  return (
    <section aria-labelledby="wachtend-kop" data-wachtend-per-klant={stand.perKlant.length}>
      <div className="mb-2.5 flex flex-wrap items-center gap-x-2.5 gap-y-1">
        <Lightbulb className="h-4 w-4 text-brand-blue-ink" aria-hidden />
        <h2 id="wachtend-kop" className="text-sm font-bold text-brand-gray">Voorstellen die wachten, per klant</h2>
        <span className="rounded-full bg-brand-blue/10 px-2 py-0.5 text-meta font-bold tabular-nums text-brand-blue-ink">{stand.afgekapt ? `${totaal}+` : totaal}</span>
        <span className="ml-auto text-right text-meta text-muted-foreground">zoals &lsquo;Wat nu&rsquo; op het Overzicht · alle kanalen</span>
      </div>
      {lijst.length === 0 ? (
        <p className="rounded-lg border border-border bg-card px-4 py-3 text-body text-muted-foreground">Bij geen enkele klant wacht een voorstel op een oordeel.</p>
      ) : (
        <ul className="divide-y divide-border/60 rounded-xl border border-border bg-card shadow-sm">
          {lijst.map((k) => (
            <li key={k.clientId} data-wachtend-klant={k.clientId} data-wachtend-aantal={k.aantal} className="flex flex-wrap items-start gap-x-3 gap-y-1 px-4 py-2.5">
              <div className="min-w-0 flex-1">
                <p className="text-lead font-semibold text-brand-gray">
                  {k.clientName}
                  <span className="ml-2 text-meta font-normal text-muted-foreground">
                    {k.aantal} {k.aantal === 1 ? "voorstel wacht" : "voorstellen wachten"}{stand.afgekapt ? " (minstens)" : ""}
                  </span>
                </p>
                {k.zwaarste ? (
                  <p className="text-body text-brand-gray">
                    <span className="text-muted-foreground">Zwaarste: </span>{toonAnalyseTitel(k.zwaarste.titel)}
                    <span className="ml-1.5 whitespace-nowrap text-meta text-muted-foreground">
                      {k.zwaarste.ice !== null ? `ICE ${ICE.format(k.zwaarste.ice)}` : "geen ICE"}{k.zwaarste.kanaal ? ` · ${KANAAL_NAAM[k.zwaarste.kanaal]}` : ""}
                    </span>
                  </p>
                ) : (
                  <p className="text-body text-muted-foreground">Geen nieuw voorstel in de laatste {LOGBOEK_DAGEN} dagen; de oudere staan in Bevindingen.</p>
                )}
              </div>
              <Link href={`/client/${encodeURIComponent(k.clientId)}`}
                className="inline-flex min-h-11 items-center gap-1 self-center rounded-md px-2 text-meta font-medium text-brand-blue-ink hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-blue-ink sm:min-h-8">
                Naar het Overzicht <ArrowRight className="h-3.5 w-3.5" aria-hidden />
              </Link>
            </li>
          ))}
        </ul>
      )}
      {!alles && stand.perKlant.length > WACHTEND_ZICHTBAAR && onAlles && (
        <button type="button" onClick={onAlles} className="mt-1.5 px-1 text-meta font-medium text-brand-blue-ink hover:underline">
          Toon alle {stand.perKlant.length} klanten
        </button>
      )}
    </section>
  );
}
