// De beurzen (klanten) die het beheerscherm als keuze toont bij een gebruiker of een uitnodiging.
//
// Per bureau: een gebruiker van bureau N krijgt alleen de klanten van bureau N als keuze (de server
// weigert een klant van een ander bureau toch). Een klant zonder bureau (de client-side demoklant) valt
// bij een filter weg. Beurzen die aan iemand zijn toegewezen maar niet (meer) in de lijst staan, blijven
// zichtbaar: anders verdwijnt een toewijzing stilletjes uit beeld terwijl hij nog geldt.
//
// `bureaus`:
//   null  geen bureau gekozen (het uitnodigingsformulier vóór de keuze): alle klanten in de lijst.
//   []    een gebruiker die aan GEEN bureau hangt: GEEN keuzes, alleen zijn bestaande toewijzingen.
//         Hiervoor gold [] als "alle", en voor de platformbeheerder zijn dat de klanten van elk bureau:
//         hij kon zo iemand zonder bureau een klant van bureau N toewijzen die daarna nooit in diens
//         lijst verschijnt (klantenlijstVoor toont niets zonder bureau), terwijl de middleware hem wel
//         toegang gaf. Eerst een bureau koppelen.
//   [..]  alleen de klanten van die bureaus.

export interface BeursKeuze { id: string; name: string }

export function beursOpties(
  lijst: readonly { id: string; name: string; agencyId?: string | null }[],
  bureaus: readonly string[] | null,
  toewijzingen: readonly string[],
): BeursKeuze[] {
  const filter = bureaus === null ? null : new Set(bureaus);
  const bekend = new Map(
    lijst.filter((c) => !filter || (c.agencyId != null && filter.has(c.agencyId))).map((c) => [c.id, c.name]),
  );
  const naam = new Map(lijst.map((c) => [c.id, c.name]));
  for (const id of toewijzingen) if (!bekend.has(id)) bekend.set(id, naam.get(id) ?? `${id} (onbekend)`);
  return [...bekend.entries()].map(([id, name]) => ({ id, name }));
}
