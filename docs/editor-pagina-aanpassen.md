# De knop "Pagina aanpassen" en het aanpaspaneel in drie stappen

Besluit eigenaar (7-8 december 2026): "De plek waar sjabloon aanpassen staat is onoverzichtelijk; de
aanpassingen moeten overzichtelijker en duidelijker", en "ik vertrouw op jou" voor optie A van de schets
(de knop in de paginakop). De schetsen (desktop, 390 px en de drie plaatsingsopties) bepaalden het
uiterlijk, niet de code en niet de teksten waar die feitelijk niet klopten (zie "Afwijkingen").

**Alleen plek, opbouw, woorden en opmaak.** Opslaan, validatie, rechten, viewer, concept en live
voorbeeld, herstelknop, AI-voorstel, kanaal-opslag (een 409 zolang migratie 122 niet gedraaid is) en de
bureaustandaard met proefrun zijn ongewijzigd. `lib/indeling/__pagina_aanpassen_test.ts` hasht de
handlers van beide editors (`opslaan`, `terugNaarStandaard`, `bureau`, `laadVersies`, `wisselVersies`,
`kiesDoel`, `bekijkVersie`, `vraagVoorstel`, `bureauNaarStandaard`, `wijzig`) tegen de stand van vóór
het herontwerp (commit 2d9c67c). Verandert er een, dan faalt de test.

## Waar wat staat

| Onderdeel | Bestand |
|---|---|
| Wie de knop ziet, de woorden van "Weergave:", de hint | `lib/indeling/pagina-aanpassen.ts` |
| Groepen, buur bij verplaatsen, het ⋯-menu | `lib/indeling/editor-staat.ts` (`blokGroepen`, `buurIndex`, `blokMenuActies`) |
| Eén zin per sjabloon en per blok | `SJABLOON_UITLEG` (`sjablonen.ts`), `omschrijving` in `catalogus.ts` en `kanaal-catalogus.ts`, `MAAT_TEKST` |
| De knop, de weergaveregel, de link | `components/dashboard/pagina-aanpassen.tsx` |
| De opmaak van het paneel (gedeeld) | `components/dashboard/aanpas-paneel.tsx` (geen fetch, geen staat over de indeling) |
| De editors | `indeling-editor.tsx` (Overzicht), `kanaal-indeling-editor.tsx` (kanaal) |
| Plaatsing op de pagina | `client-dashboard.tsx` (`aanpasDoel`, `openPaneel`, `weergaveRegel`, `aanpasKnop`) |

De oude balk `indeling-balk.tsx` ("Indeling: Management (eigen keuze) [Aanpassen]") is weg.

## Wie ziet wat

Geen nieuwe rechtenregel. `magAanpassen = indeling.rechten.eigen && !kijker` (Overzicht, Alle kanalen) en
`magAanpassenKanaal = ... && indeling.kanalenGelezen` (kanaaltabblad), zoals voor de balk.
`paginaAanpassenDoel` maakt daar `"overzicht"`, `"kanaal"` of `null` van; bij `null` staat er niets: geen
knop, geen "Weergave:", geen link, geen hint, ook geen uitgegrijsde knop.

- viewer, en zolang de rol onbekend is (`kijkerVoorPagina` valt dicht): niets;
- Basis (ook admin): niets (de voorstelbalk voor een sjabloonkeuze blijft, die hangt aan `settings:write`);
- Growth+ zonder `indeling:bureau`: knop, regel, link; in de voet alleen "Deze klant";
- Growth+ met `indeling:bureau`: idem, plus "Alle klanten van het bureau" in de voet (niet op een telefoon).

## De pagina

- **De knop** "Pagina aanpassen" (potlood plus tekst). Vanaf een tablet in de bovenbalk links van
  Sparren (portal naar `#topbalk-acties`, zoals de knop Sparren). Op een telefoon in de kopregel van het
  dashboard, naast de schakelaar: in de bovenbalk was naast titel, Sparren, thema en bel geen ruimte voor
  een knop met tekst (hij duwde de balk breder dan 390 px), en de schets zegt "met tekst én icoon, niet
  alleen een icoon". Zonder bovenbalk (een andere layout) staat hij op elk scherm in de kopregel. De
  telefoonvariant staat er al bij de server-render; de bovenbalkvariant komt pas als bekend is of de
  bovenbalk er is (`useSyncExternalStore`, serverwaarde `undefined`), zodat er niets springt.
  Op het Overzicht opent hij de Overzicht-editor, op een kanaaltabblad de kanaal-editor.
- **De hint** "Nieuw: pas deze pagina aan voor deze klant": eenmalig, weg na een klik op de knop of op
  het kruisje, onthouden per gebruiker in `localStorage` (`ctrl-ppc:hint:pagina-aanpassen:v1:<email>`, elke
  lees- en schrijfactie in try/catch, met een geheugen als terugval). Alleen met een echte sessie: de
  browserpoorten (zonder login) zien hem nooit. Op een telefoon hangt hij `absolute` onder de kopregel
  (`data-kopregel`, relative) over de volle breedte en scrolt hij mee, onder de bovenbalk (z-30); het
  kruisje is daar 44 px.
- **"Weergave: <naam>"** als platte tekst, voor wie mag aanpassen. Rechts in de tabrij waar die er is: in
  de vertrouwde weergave naast de kanaaltabs (`ChannelTabs rechts=`, ook naast hun gereserveerde plek
  tijdens het laden), in de nieuwe naast de tabnavigatie, op dezelfde rij zonder wrap. Zonder kanaaltabs
  (vertrouwde weergave, een klant met één kanaal: de gewone situatie, 62 van de 71 accounts) links in de
  kopregel naast periodekiezer en schakelaar (`weergaveRegelPlek`, reviewronde 3). Die rij staat er al
  vóór de rechten binnen zijn en de regel heeft daar basis 0, dus hij maakt de rij niet hoger en duwt de
  band niet omlaag; ronde 2 liet hem daar weg, waardoor ook "voorbeeld, nog niet opgeslagen" bij een open
  paneel nergens stond. Komen de kanalen later binnen met meer dan één kanaal (zonder herinnering aan
  een balk), dan verhuist de tekst van de kopregel naar de tabrij die dan verschijnt; de band schuift
  daarbij niet meer dan hij door de tabs zelf al deed. In de tabrij kapt vanaf een tablet alleen de
  herkomst af (de naam niet), in de kopregel de herkomst eerst; de volle tekst staat in de `title`. Op een
  telefoon staat hij er niet: hij kneep de tabs tot de helft en werd zelf onleesbaar (de mobiele schets
  heeft hem ook niet; de naam staat in stap 1 van het paneel).
  Zonder regel (viewer, Basis) is de markup precies die van vroeger. Op een kanaal heet een eigen lijst van het bureau "Aangepast ·
  bureaustandaard" (niet "Eigen indeling · bureaustandaard").
- **"Mist er iets? Voeg een blok toe"** onderaan het Overzicht (Alle kanalen en elk kanaal): opent het
  paneel bij "Blok toevoegen", met de kop in beeld en in focus. Staat het paneel al open, dan doet de klik
  dat direct (`toonToevoegStap`), zonder nieuw effect in de editor.

## Het paneel

Rechts 440 px, op een telefoon het hele scherm; geen donkere overlay (links staat het live voorbeeld).
Kop "Pagina aanpassen" met "Overzicht van deze klant" of "<kanaal> van deze klant", schuifvlak, vaste voet.

1. **Kies een sjabloon** (alleen Overzicht): kaartjes met naam, "Huidig" en één zin uitleg; op een
   telefoon een keuzelijst met de uitleg eronder, en bij een aangepaste indeling "Terug naar de blokken
   van ..." (een keuzelijst kan hetzelfde sjabloon niet opnieuw kiezen; dit is de oude chipklik). Het
   AI-voorstel als knop hier (alleen met `rechten.ai`).
2. **Blokken op deze pagina**, met de teller "X van 12 blokken" (alle blokken: de grens van 12 geldt ook
   voor die bovenaan; de schets telde ze niet mee). Per blok naam, "Volle/Halve breedte", "Klant ziet dit"
   (= `voorKlant`, het oude oog), een i met de uitleg (vergrendeld, "gaat samen met", "nu leeg") en een
   ⋯-menu met Omhoog, Omlaag en Verwijderen; op een telefoon ook een omhoog-knop. Slepen kan nog. De
   metric-keuze blijft een compacte keuzelijst in de rij ("Cijfer:"), niet in het menu: zo zie je wat er
   gekozen is, en een keuzelijst in een menu is lastig op een telefoon.
   - **Altijd bovenaan**: alleen de kerncijfers en de kanaalkaarten (`AlleenKopBlokId`): hun plek in de
     lijst verandert niets op het scherm, in het rapport of in de PDF. Geen slepen, geen verplaatsen,
     wel weghalen en verbergen. "Verloop per maand" hoort er NIET bij, ook al staat hij in de nieuwe
     weergave in de kop: in de vertrouwde weergave en in de PDF bepaalt zijn plek waar hij staat.
   - Het slotje staat alleen bij een blok dat hier echt vast zit (`isVast`/`isVastKanaal`), zoals de
     kanaal-editor al deed; een blok dat merktekens draagt maar weg mag, krijgt dat in de i.
   - Op een kanaal staat bovenaan één vaste regel "De kop met de kerncijfers".
3. **Blok toevoegen**: per blok de naam, één zin wat het laat zien, "Standaard niet zichtbaar voor de
   klant" waar dat zo is, en "+ Toevoegen". De stap staat er altijd, met een lege staat.
4. **Geschiedenis** (alleen Overzicht, `rechten.eigen`): "Eerdere versie terugzetten", ingeklapt onder
   stap 3; letterlijk dezelfde sectie als voorheen (lijst, Bekijken, banner, meldingen).

**De voet**, altijd in beeld: "Opslaan voor: Deze klant / Alle klanten van het bureau" (twee echte radio's
als pillen, alleen met `indeling:bureau`, niet op een telefoon, met de uitleg achter een i; daaronder bij
"bureau" het vinkje "Ook toepassen ...", de proefrun en op een kanaal "Bureau terug naar de standaard"),
dan de fout- of validatiemelding (naast de knop die uit staat), dan "Terug naar standaard" als tekstlink,
Annuleren en Opslaan (of Proefrun/Bevestigen).

**Toetsenbord**: echte knoppen met aria-labels; bij openen de focus in het paneel (of op "Blok
toevoegen"); Tab en Shift+Tab blijven in het paneel en slaan verborgen varianten over; Escape sluit het
paneel, behalve in het ⋯-menu (sluit alleen het menu, focus terug op ⋯) en bij een open i-bubbel (ook
één die met de muis opende); bij sluiten de focus terug op de knop.

**Telefoon (390 px)**: raakdoelen 44 px (`min-h-11`, `h-11 w-11`, de i via `Uitleg raakvlak="groot"`),
voet vast, rijen `min-w-0` en afgekapt.

## Afwijkingen van de schets, met reden

- Titel "Pagina aanpassen" in plaats van "Weergave aanpassen": dezelfde woorden als de knop die hem opent.
- Eigen sjabloonzinnen: "per vestiging of regio" (Lokaal) en "LinkedIn prominent" (Leadgen) bestaan in de
  blokken niet; Leadgen spreekt alleen bij een klant zonder omzet van leads (`kiesKanaaltaal`).
- Geen donkere overlay: links staat het live voorbeeld.
- "Hele bureau" op de telefoon: de bureaukeuze blijft daar verborgen, zoals ontwerp sectie 3d zegt.
- Kanaal zonder sjabloonstap: een kanaal kent geen sjabloon.

## Open, alleen in de browser te bewijzen

Rookproef en kaartoverloop met het paneel open (beide weergaven, elk kanaal, 390 en 1280 px), de
cijfercontrole als regressie, de knop links van Sparren, Escape/Tab-gedrag, de voet in beeld bij
scrollen, 44 px raakvlakken, de hint met een echte login (ook scrollen op 390 px), en de breedte van de
weergaveregel tussen 640 en 1024 px.

Aan de eigenaar voor te leggen: het woord "Weergave:" in de tabrij botst met de schakelaar "Nieuwe
weergave" in de kopregel. Het staat zo in de goedgekeurde schets en is daarom niet eigenmachtig veranderd;
alternatieven zijn "Indeling: <naam>" of "Sjabloon: <naam>".
