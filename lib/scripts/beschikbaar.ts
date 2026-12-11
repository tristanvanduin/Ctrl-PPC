// De SCRIPTBIBLIOTHEEK staat UIT (besluit eigenaar 11 december 2026: "Disable scriptbibliotheek voor nu").
//
// Waarom: de tabel `scripts` (migratie 081/115) is gedeeld over alle bureaus en was leesbaar voor elke ingelogde
// gebruiker, ook voor een vers aangemeld account zonder bureau (open vraag in AGENTS.md, "Zelf een account aanmaken").
// Zolang de bibliotheek uit staat:
//   - geen ingang in de zijbalk en het palet (components/layout/sidebar.tsx, command-palette.tsx);
//   - /scripts geeft een 404 (app/(app)/scripts/page.tsx, notFound());
//   - POST /api/data/scripts geeft een 404 (app/api/data/[table]/route.ts), ook voor het platform;
//   - migratie 140 (NIET GEDRAAID) trekt het leesrecht van anon en authenticated in; de service-rol houdt alles.
// De rijen blijven staan: weer aanzetten is deze vlag op true, de terugweg van 140, en de test
// lib/scripts/__scriptbibliotheek_uit_test.ts bijwerken (die faalt op een ingang of route die opengaat zonder vlag).
//
// Een codevlag en geen omgevingsvariabele: de zijbalk is een clientonderdeel, en een besluit van de eigenaar hoort
// niet stil in een Vercel-instelling om te kunnen draaien.

export const SCRIPTBIBLIOTHEEK_AAN: boolean = false;

/** De zin voor wie er toch komt (de API). Rustig, zonder uitleg over rechten. */
export const SCRIPTBIBLIOTHEEK_UIT_TEKST = "De scriptbibliotheek is op dit moment niet beschikbaar.";
