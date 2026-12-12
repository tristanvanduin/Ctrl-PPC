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
  // Maandtrend (alleen in de vertrouwde weergave in het raster) en het logboek (sinds 7 december 2026
  // in beide weergaven in het raster), met de rest.
  ["12 blokken B", "blokken:kerncijfers,kanaalkaarten,maandtrend,logboek,kanaaltotalen,pacing,geo,campagnes,gezondheid,watnu,weglekken,verdeling", true],
];

// De editor van de indeling (fase 4) open, via ?editor=open (lib/indeling/indeling-url.ts): het paneel
// hoort op 390 px (de rookproef) en op 1600 px (de kaartoverloop) te openen zonder zijwaartse scroll
// en zonder tekst buiten zijn kaart. Hij opent alleen voor wie mag aanpassen: op de demo (Growth) en
// met O1_AUTH_ENFORCED=false wel. Daarom eisen beide scripts dat het paneel er ook echt staat: een
// pagina zonder paneel zou anders "OK" geven over een editor die niet getoetst is.
/** [naam, extra zoekparameters, selector die er moet staan] */
export const EDITOR_PROEFPAGINA = ["editor open", "editor=open", "[data-indeling-editor]"];

// De KANAALTABBLADEN (fase 7), via ?kanaalindeling= (lib/indeling/kanaal-indeling.ts, alleen voor het
// getoonde kanaal). Per kanaal samen elk blok uit zijn catalogus (lib/indeling/kanaal-catalogus.ts),
// en geen enkele gelijk aan de standaard: anders tekende de pagina de standaardopmaak en was het raster
// niet getoetst. lib/indeling/__indeling_poorten_test.ts legt dit naast de catalogus. Een kerncijfer
// staat er altijd: de KPI-band hoort bij de kop, niet bij de indeling.
/** [kanaal, naam, waarde van ?kanaalindeling=] */
export const KANAAL_PROEFPAGINAS = [
  ["google", "alle blokken", "blokken:geo,gezondheid,pacing,maandprestaties,jaaroverzicht,verdeling,verloop,video,over,campagnes,creatives,zoektermen"],
  ["meta", "blokken A", "blokken:geo,gezondheid,pacing,beursweken,jaaroverzicht,verdeling,verloop,maandprestaties,video,over,campagnes,creatives"],
  ["meta", "blokken B", "blokken:weglekken,gezondheid"],
  ["linkedin", "blokken A", "blokken:geo,gezondheid,pacing,beursweken,jaaroverzicht,verdeling,verloop,maandprestaties,video,over,campagnes,creatives"],
  ["linkedin", "blokken B", "blokken:weglekken,gezondheid"],
  ["microsoft", "alle blokken", "blokken:gezondheid,pacing,beursweken,jaaroverzicht,verloop,maandprestaties,over,campagnes,weglekken"],
];

// De editor van een kanaaltabblad open: ?editor=open met een kanaal gekozen. Zelfde eis als hierboven:
// het paneel moet er echt staan.
/** [naam, extra zoekparameters (zonder het kanaal), selector die er moet staan] */
export const KANAAL_EDITOR_PROEFPAGINA = ["kanaal editor open", "editor=open", "[data-kanaal-indeling-editor]"];

// Een klant met ÉÉN kanaal (besluit eigenaar 12 december 2026): daar is het kanaaltabblad het Overzicht,
// en zet het sjabloon de blokken (lib/indeling/kanaal-sjabloon.ts). De demo heeft vier kanalen; met
// ?demokanaal=<kanaal> doet een demo-klant (en alleen die) alsof hij er één heeft. Per sjabloon eist de
// proef het merkteken data-kanaal-sjabloon op het tabblad (Standaard: zonder merkteken, het tabblad van
// altijd, ook ?indeling=sjabloon:standaard), en op Microsoft met Lokaal de rustige uitleg (regio's en
// locaties toont Ctrl PPC nog niet). De test legt elke selector naast het merkteken dat de pagina afleidt.
// lib/indeling/__indeling_poorten_test.ts eist elk sjabloon in deze lijst.
/** [kanaal, sjabloon, selector die er moet staan] */
export const EEN_KANAAL_PROEFPAGINAS = [
  ["google", "standaard", '[data-tabblad-kanaal="google"]:not([data-kanaal-sjabloon])'],
  ["google", "ecommerce", '[data-tabblad-kanaal="google"][data-kanaal-sjabloon="ecommerce"]'],
  ["google", "leadgen_b2b", '[data-tabblad-kanaal="google"][data-kanaal-sjabloon="leadgen_b2b"]'],
  ["google", "lokaal", '[data-tabblad-kanaal="google"][data-kanaal-sjabloon="lokaal"]'],
  ["google", "beurs", '[data-tabblad-kanaal="google"][data-kanaal-sjabloon="beurs"]'],
  ["google", "management", '[data-tabblad-kanaal="google"][data-kanaal-sjabloon="management"]'],
  ["microsoft", "lokaal", '[data-sjabloon-uitleg="lokaal"]'],
];
