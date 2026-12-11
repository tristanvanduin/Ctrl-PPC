// Kleine weergavestukken bij de opmaaklaag voor analysetekst (lib/weergave/analysetekst.ts).

import { Uitleg } from "@/components/ui/uitleg";
import { bevatOnbekendGetal, ONBEKEND_GETAL_UITLEG } from "@/lib/weergave/analysetekst";

/** De vlag "[niet herleidbaar]" uit een titel, als rustige badge in plaats van als tekst. */
export function NietHerleidbaarBadge() {
  return (
    <span
      className="inline-block text-micro font-medium px-1.5 py-0.5 rounded bg-gray-100 text-gray-600"
      title="Het kerngetal komt niet voor in de data die de analyse kreeg."
    >
      Niet herleidbaar
    </span>
  );
}

/**
 * Een (i) als een van de teksten een plaatshouder had ("[bedrag niet uit data]", op het scherm
 * "(bedrag onbekend)"). Niet binnen een <button> zetten: de (i) is zelf een knop.
 */
export function OnbekendGetalUitleg({ teksten, className = "" }: { teksten: Array<string | null | undefined>; className?: string }) {
  if (!bevatOnbekendGetal(...teksten)) return null;
  return (
    <Uitleg label="Uitleg bij een onbekend getal" className={className}>
      {ONBEKEND_GETAL_UITLEG}
    </Uitleg>
  );
}
