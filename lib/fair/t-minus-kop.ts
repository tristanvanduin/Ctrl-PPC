// De kop van de T-minus-pacing, één regel voor de kaart (components/dashboard/account-event-pacing.tsx)
// en de analysetekst (lib/events/account-event-analysis.ts). Puur, zonder React.

/**
 * "T-12 tot <beurs>", "Vandaag: <beurs>" of "<beurs> is voorbij (87 dagen geleden)".
 * Hier stond `T-{daysToFair}`, en bij een afgelopen editie zonder volgende werd dat "T--87".
 */
export function tMinusKop(daysToFair: number | null, eventName: string): string | null {
  if (daysToFair == null || !Number.isFinite(daysToFair)) return null;
  if (daysToFair > 0) return `T-${daysToFair} tot ${eventName}`;
  if (daysToFair === 0) return `Vandaag: ${eventName}`;
  const n = -daysToFair;
  return `${eventName} is voorbij (${n} ${n === 1 ? "dag" : "dagen"} geleden)`;
}

/** De zin bij een afgelopen editie: geen vergelijking "op hetzelfde punt", wel wat er nodig is. */
export const EDITIE_AFGELOPEN_ZIN =
  "er is geen aanloop meer om tegen de vorige editie te leggen. Voer de volgende editie in om de aanloop daarnaartoe te volgen.";
