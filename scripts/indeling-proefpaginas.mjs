// De indelingen die de browsercontroles op het Overzicht openen (dashboard-indelingen fase 3): elk
// sjabloon, en twee indelingen van twaalf blokken zodat elk blok uit de catalogus minstens één keer
// in het raster staat. Gedeeld door scripts/rookproef.mjs en scripts/check-kaartoverloop.mjs.
//
// Een kopie van lib/indeling/sjablonen.ts en lib/indeling/catalogus.ts, omdat een .mjs die met
// "@/"-paden niet kan laden. lib/indeling/__indeling_poorten_test.ts legt deze lijst naast de echte:
// een sjabloon dat erbij komt, of een blok dat niet meer bestaat, valt daar op, en de verwachting
// "hier hoort een kerncijfer" komt uit de catalogus (verwachtKerncijfer), niet uit dit bestand.

/** [naam, waarde van ?indeling=, hoort er een kerncijfer] */
export const INDELING_PROEFPAGINAS = [
  ["standaard", "standaard", true],
  ["sjabloon ecommerce", "sjabloon:ecommerce", true],
  ["sjabloon leadgen_b2b", "sjabloon:leadgen_b2b", true],
  ["sjabloon lokaal", "sjabloon:lokaal", true],
  ["sjabloon beurs", "sjabloon:beurs", true],
  ["sjabloon management", "sjabloon:management", true],
  // Twaalf rasterblokken, het maximum: alles wat in de nieuwe weergave in het raster kan staan.
  ["12 blokken A", "blokken:kanaaltotalen,verdeling,doel,pacing,jaarprognose,campagnes,geo,beursweken,creatives,weglekken,gezondheid,watnu", true],
  // De blokken die alleen in de vertrouwde weergave in het raster staan (maandtrend, logboek), met de rest.
  ["12 blokken B", "blokken:kerncijfers,kanaalkaarten,maandtrend,logboek,kanaaltotalen,pacing,geo,campagnes,gezondheid,watnu,weglekken,verdeling", true],
];
