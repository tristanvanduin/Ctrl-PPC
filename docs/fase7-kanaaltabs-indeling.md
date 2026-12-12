# Fase 7: de kanaaltabbladen indeelbaar (Google, Meta, LinkedIn, Microsoft)

Gebouwd op 7 december 2026 (besluit eigenaar: alle stappen van `docs/ontwerp-dashboard-indelingen.md`
bouwen). Migratie 122 is GEDRAAID op 8 december 2026 (akkoord eigenaar). Dit document is de bouwspecificatie na de
kritiekronde, ingekort tot wat geldt. De regels zelf staan in de koppen van
`lib/indeling/kanaal-catalogus.ts`, `kanaal-indeling.ts`, `keuze-opslag.ts` (sectie Kanaaltabbladen)
en `components/dashboard/kanaal-raster.tsx`.

## Wat "het kanaaltabblad" is

Wat het tabblad Overzicht tekent als er een kanaal gekozen is (`GoogleView`, `MetaView`,
`LinkedInView`, `MicrosoftView`). Voor de klanten met één kanaal is dat hun hele Overzicht. Vast en
buiten de indeling: de kop (kanaaltabs en KPI-band, of de nieuwe bovenkant, met de kanaaltaal zoals
nu), het landfilter van Google, de koppelwaarschuwing van Meta, de beursmodus van Google (alleen Account
Health volgt daar de lijst), het logboek en Wat nu onder een kanaal (die hangen aan de
Overzicht-indeling, omdat de logboekroute de viewer daarop toetst), en het tabblad Campagnes.

## De catalogus (alleen wat er nu staat)

| id | Google | Meta | LinkedIn | Microsoft | standaard | bijzonder |
|---|---|---|---|---|---|---|
| geo | ja | ja | ja | — | ja | |
| gezondheid | ja | ja | ja | ja | ja | |
| pacing | ja | ja | ja | ja | ja | venster lopende maand |
| maandprestaties | ja | ja | ja | ja | ja | Google: maand- of beursweergave |
| beursweken | — | ja | ja | ja | ja | alleen met een beurseditie |
| jaaroverzicht | ja | ja | ja | ja | ja | venster dit jaar |
| verdeling | ja (M) | ja (L) | ja (M) | — | ja | |
| verloop | ja | ja | ja | ja | ja | |
| video | ja | ja | ja | — | ja | |
| over | ja | ja | ja | ja | ja | weg in de beursmodus |
| campagnes | ja | ja | ja | ja | galerij | vergrendeld, merktekens campagnes-totaal-* |
| creatives | ja | ja | ja | — | galerij | |
| weglekken | — | ja | ja | ja | galerij | standaard niet voor klant |
| zoektermen | ja | — | — | — | galerij | standaard niet voor klant |

De galerijblokken zijn de onderdelen van het tabblad Campagnes van hetzelfde kanaal (zoals het
Overzicht campagnes, creatives en weglekken als galerijblok kent). Scorecard, Doelgroepsignalen en
"Per objective" niet: analyses met een eigen keuzebalk.

## De standaard is de JSX van vandaag

`KANAAL_STANDAARD` noemt per kanaal en weergave de blokken in de volgorde van de bron; in de bron staat
voor elk blok `{/* kblok-oud:<id> */}` of `{/* kblok-nieuw:<id> */}`. Met de standaard (geen eigen
indeling) krijgt de view `indeling = null` en tekent hij zijn eigen, ongewijzigde JSX. Bewezen in:

- `lib/indeling/__kanaal_indeling_test.ts` [2]: de lijsten tegen de merktekens; per merkteken tekent
  het stuk bron erna het onderdeel van dat blok en geen onderdeel van een ander blok; per view kloppen
  de props aan KanaalOverzichtNieuw (geo of `geo={null}`, verdeling, video) met de catalogus.
- `lib/indeling/__kanaal_raster_test.ts` R2/R3: per view de hele functie, met alleen de wijzigingen van
  fase 7 eruit, gehasht tegen commit 0003d73; de Campagnes-functies ook. Sinds de merge met de i-ronde
  (8 december 2026) tegen 8d937de: 0003d73 plus alleen bijschrift/subtitle -> `uitleg` (47a20c2); het
  diffbewijs staat bij BASIS in de test. Het raster (kanaal-raster.tsx) volgt dezelfde i-ronde. R1: zonder prop, `null` en
  `undefined` geven dezelfde HTML.

Een opgeslagen lijst die, na het weglaten van wat bij deze klant niets toont, gelijk is aan de standaard
van de weergave, tekent ook de standaardopmaak (`isKanaalStandaardOpmaak`).

## Opslag

Dezelfde tabel `dashboard_indelingen`, `tab` = het kanaal, één rij per (bureau, klant, kanaal) per
versie; `blokken = []` is een volg-rij ("Terug naar standaard"). De lezers van het Overzicht (en het
klantrapport) filteren op `tab = 'overzicht'`. Migratie 122 verruimt alleen de check op `tab`. Zonder
122: lezen geeft de standaard, opslaan een 409 met de reden, volgen zonder keuze schrijft niets. De
versies per kanaal maken een herstelknop per kanaal later mogelijk zonder iets te reconstrueren.

## Rechten, pakket, viewer

Gelijk aan het Overzicht: een eigen kanaalindeling eist settings:write, de scope, de bureaugrens en
Growth+; "Terug naar standaard" niet het pakket; de bureaustandaard per kanaal indeling:bureau (admin)
en Growth+, met eerst een proefrun. De route is `POST /api/indeling/kanaal`
(`lib/indeling/kanaal-aanvraag.ts`); lezen gaat mee in `GET /api/indeling/sjabloon` (`kanalen`).

Een viewer krijgt per kanaal de geldende lijst zonder de blokken "niet voor klant" (server-side, en in
de browser nog eens). Geen route krijgt een slot: de data van Weglekken en Zoektermen komt uit gedeelde
bronnen en de tabellen staan vast op Campagnes (inventaris in de kop van `lib/indeling/kijker-toegang.ts`).

## Afwijkingen van de spec, met reden

- **voorKlant telt niet mee bij "standaard-gelijk".** Wie de lijst krijgt ziet elk blok erin; een viewer
  krijgt hem al zonder de verborgen blokken. Anders veranderde een oogje dicht voor de beheerder de hele
  opmaak, terwijl hij hetzelfde zag. En de vergelijking gebeurt na het weglaten van blokken zonder data
  (de beursweken zonder beurs), zodat het weghalen van een onzichtbaar blok niets verandert.
- **De kanaallezing loopt gelijk op met die van het Overzicht**, met op de pagina een eigen race tegen
  dezelfde 600 ms: te laat laat alleen `kanalen` weg (de browser vraagt het antwoord dan één keer zelf),
  nooit de indeling van het Overzicht.
- **`klantenVanBureau` staat in `lib/indeling/bureau-klanten.ts`**, niet in keuze-opslag.ts (importkring
  met voorstel-bronnen.ts).
- **`telProefrun` is structureel getypt** (`TelbareKeuze`), zodat kanaal-ids er zonder cast in passen.
  De proefrunzin zegt dat de standaard alleen geldt voor wie dat kanaal heeft.
- **`?editor=open`** opent de kanaal-editor alleen als de pagina, zodra de kanalen bekend zijn, op een
  kanaal uitkomt; niet later bij een klik op een kanaal vanaf Alle kanalen.
- **RasterCellen** krijgt `alle` (data-indeling, de hele indeling) en `zichtbaar` (de cellen): de HTML van
  IndelingRaster is letterlijk die van vóór fase 7 (R4).
- **De bestaande kanaalpagina's van de rookproef en de kaartoverloop** staan op `&kanaalindeling=standaard`.

## Een klant met één kanaal: het sjabloon zet het tabblad (12 december 2026)

Besluit eigenaar: "bij een klant met maar één kanaal is het kanaaltabblad het overzicht van die klant, en het
sjabloon bepaalt dan daar de blokken en woorden." Aanleiding: een ronde op een echte klant met alleen Google vond dat
`?indeling=sjabloon:<id>` en het opgeslagen sjabloon daar niets zichtbaars veranderden (c7c5e6b maakte de editor
alleen eerlijk). Regels in de kop van `lib/indeling/kanaal-sjabloon.ts`, toets in
`lib/indeling/__kanaal_sjabloon_variant_test.ts`.

**Wanneer.** Alleen bij precies één kanaal, en alleen op dat kanaal (`isEnigKanaal`). Meer kanalen: niets verandert
(Alle kanalen volgt het sjabloon, elk kanaaltabblad zijn eigen indeling); de demo dus ook niet.

**De keten** (`kiesKanaalIndeling` met een sjabloonlaag): `?kanaalindeling=` > eigen kanaalindeling van de klant >
sjabloon van de klant (of `?indeling=sjabloon:`) > kanaalindeling van het bureau > sjabloon van de bureaustandaard >
productstandaard. Een opgeslagen eigen kanaalindeling wint dus, ook van een sjabloon in de adresbalk; "Terug naar
standaard" in de kanaaleditor haalt hem weg en dan volgt het tabblad het sjabloon. Een viewer: de opgeslagen laag hoort
bij zijn geldende lijst; een sjabloon in de adresbalk mag die alleen inperken, en de blokken "niet voor klant" vallen
weg (Weglekken, Zoektermen).

**"Niet voor klant" gaat mee** (review 12 december 2026). De variant is een lijst kale ids; zonder meer kreeg een
meekijker een blok terug dat het bureau op dit kanaal, of de klant op zijn Overzicht, voor hem verborg. Nu:
`kiesKanaalIndeling` neemt de `voorKlant`-vlaggen van de kanaalindeling van het bureau over op de variant;
`kanaalSjabloonLagen` die van het Overzicht (een gedeeld blok als pacing of campagnes). De server geeft een viewer
een lijst van het BUREAU als `bureaustandaard`, met de verborgen blokken als alleen `{ id, voorKlant: false }`
(`kanaalVoorKijker`): het id, geen data, en `voorKijkerKanaal` laat het weg vóór het tekenen. Zo ziet de viewer
dezelfde variant als de beheerder, zonder wat verborgen is. Het Overzicht kreeg de viewer al zonder de verborgen
blokken: een gedeeld blok dat daar niet meer in staat, komt via de variant niet terug (liever een blok te weinig).

**Wat per sjabloon** (`KANAAL_SJABLOON_BLOKKEN`; per kanaal valt weg wat dat kanaal niet heeft):

| sjabloon | blokken | Google | Microsoft |
|---|---|---|---|
| Standaard | het tabblad van altijd (geen laag) | | |
| E-commerce | jaaroverzicht, maandprestaties, verloop (omzet en ROAS), verdeling, campagnes (met omzet en ROAS), pacing, creatives | alles | zonder verdeling en creatives |
| Leadgen B2B | jaaroverzicht, pacing, verloop, campagnes, weglekken, zoektermen | zoektermen | weglekken |
| Lokaal | pacing, verloop, campagnes (met uitleg) | alles | alles |
| Beurs | pacing, beursweken, maandprestaties, geo, campagnes | maandprestaties (beursweergave) | zonder geo |
| Management | gezondheid, jaaroverzicht, pacing, verdeling (geen tabellen) | alles | zonder verdeling |

Waarom zo (review en besluiten eigenaar 12 december 2026). **E-commerce**: jaaroverzicht toont omzet en ROAS alleen
met een doel; maandprestaties heeft omzet en ROAS, dus die direct na het jaar. Besluit eigenaar: omzet en ROAS ook in
de grafiek van het verloop en in de campagnetabel. Binnen deze variant (de pagina zet `OmzetInBlokken` als het
sjabloon E-commerce het tabblad zet; regels in `lib/indeling/omzet-beeld.ts`) toont het verloop op Google omzet per
maand en ROAS per maand (in plaats van conversies en CPA), op Meta, LinkedIn en Microsoft spend en omzet per maand
met de ROAS over de maanden bij de kerncijfers, en krijgen de campagnetabellen (vertrouwd en per periode) de kolommen
Omzet en ROAS, ook in de totaalrij. Zonder gemeten omzet: geen kolommen en geen reeks nullen; de grafiek zegt het in
één zin (`GEEN_OMZET_IN_PERIODE`) en de uitleg boven de blokken blijft. Elders (andere sjablonen, meer kanalen, het
tabblad Campagnes) verandert niets. Toets: `lib/indeling/__omzet_beeld_test.ts`. **Lokaal**: "Markten en landen" is
een wereldkaart per land, bij een lokale klant in één land een kaart met één land; regio's en locaties bestaan nog
niet als blok (geen `geo_target_region`/`city` in de sync). Besluit eigenaar: dat blok komt later. Dus wat Lokaal op
Alle kanalen toont, met een uitleg dat Ctrl PPC regio's en locaties nog niet toont.

**De woorden** in de KPI-band blijven de kanaaltaal (`kanaaltaal.ts`), dezelfde regel als op Alle kanalen: met een
conversiewaarde omzet en ROAS, behalve bij een leadtaal; zonder Leadgen leads en CPL, E-commerce (als besluit) omzet.
Bekende grenzen: de taal volgt het OPGESLAGEN sjabloon, niet `?indeling=sjabloon:`; de blokken zelf (Jaaroverzicht,
de staven, de campagnetabel) houden Conversies en CPA, ook onder een band met Leads en CPL; en de PDF haalt zijn taal
uit het voorstel (`rapportTaal`), niet uit het gekozen sjabloon. **Leadgen met conversiewaarde** (besluit eigenaar 12
december 2026: "Als er goede offline conversies zijn of daadwerkelijk op waarde gestuurd wordt ... waarom niet en roas
en cpa laten zien?"): bij een leadtaal blijven leads en CPL leidend, en staan Conversiewaarde en ROAS erachter (taal
`leads_waarde`) alleen als de waarde betekenisvol is (`waardeBetekenisvol` in `lib/indeling/waarde-betekenisvol.ts`).
Met omzet is de leadtaal alleen Leadgen B2B (regel of keuze) of een bewust gekozen Beurs of Management met
leadsignaal; een Beurs of Management uit de regels met omzet blijft omzet (review 12 december 2026: het leadsignaal
staat bij elke klant met LinkedIn-data aan, en de demo verloor zo Omzet en ROAS). Betekenisvol: campagnes met
MAXIMIZE_CONVERSION_VALUE of TARGET_ROAS dragen minstens 25% van de kosten en er is echte waarde (geen sturing op een
telwaarde), of offline of geïmporteerde conversies brengen waarde boven een telling binnen, of de waarde per conversie
varieert echt, en bij die laatste twee is die echte waarde minstens de helft van alle conversiewaarde. Een vaste
telwaarde (1 per lead, elke maand dezelfde waarde, de standaardwaarde die de reeks verklaart, een vaste leadwaarde die
één keer is aangepast) is geen omzet: dan `leads`, zonder ROAS; echte waarden onder een ruime standaardwaarde wel.
De signalen komen uit de synctabellen van Google (`lib/google-db/waarde-signaal.ts`) en worden alleen gelezen als ze
de taal kunnen veranderen (`waardeSignaalNodig`): client-data met `alleen=waarde` voor de band, `rapport-indeling.ts`
voor de PDF; niet te lezen telt als niet bewezen. Toets: `lib/indeling/__waarde_betekenisvol_test.ts`.

Open voor de eigenaar (review 12 december 2026): alleen Google levert het waardesignaal, dus een leadklant met alleen
Meta, LinkedIn of Microsoft en echte offline- of CRM-waarde krijgt geen ROAS, ook niet op zijn enige kanaaltabblad; en
bij `leads_waarde` telt de band de conversiewaarde van alle kanalen op terwijl alleen Google beoordeeld is (een vaste 1
per lead op LinkedIn telt mee in Conversiewaarde en ROAS). Keuze: zo laten, of de waarde en ROAS dan alleen over
Google.

**De rustige uitleg** (`sjabloonUitlegOpKanaal`, `data-sjabloon-uitleg` boven de blokken): Beurs zonder ingevoerde beurs,
of met beurzen maar zonder aankomende of lopende editie (een eigen zin; tijdens het laden niets, `BeursStand` uit
`useBeursStand`); Lokaal (regio's en locaties toont Ctrl PPC nog niet; geen bewering over het platform); Leadgen bij
een conversiewaarde, met een zin per reden van het waardeoordeel (`waardeReden`: biedt op waarde, importeert offline
waarde, of de waarde verschilt per conversie; zonder waarde alleen bij `telwaarde` "een vaste waarde per conversie",
anders neutraal: ROAS staat er alleen als de conversiewaarde aantoonbaar omzet is); E-commerce zonder gemeten omzet terwijl de band
omzet toont. De verwijzing naar Instellingen alleen voor wie daar mag komen (niet voor een meekijker). Nooit een lege of
misleidende kaart.

**De editor en "Weergave:".** `sjabloonEffectOpKanaal` kent nu `tabblad` (het sjabloon zet de blokken; een klik op
een kaartje toont ze meteen, het concept blijft een volger zodat Opslaan alleen het sjabloon schrijft), `bureau-gaat-voor`
(het sjabloon komt uit de bureaustandaard en de kanaalindeling van het bureau staat er; een ander sjabloon voor de klant
gaat daar na opslaan voor) en `eigen-gaat-voor` (een eigen kanaalindeling blijft staan). Terug naar het huidige kaartje
zet het begin terug, wat na Opslaan blijft staan. Met `?indeling=sjabloon:<id>` begint de editor bij dat sjabloon (het
tabblad toont het al; Opslaan schrijft het). De kaartjes beschrijven dan de blokken van de kanaalvariant
(`kanaalVariantOmschrijving`), niet die van het Overzicht. De regel heet naar het sjabloon ("Weergave: E-commerce",
met bureaustandaard of adresbalk), of zegt "gaat voor sjabloon ..." als een eigen indeling wint.

**De PDF** volgt met zijn OPBOUW het sjabloon van de klant al, los van het aantal kanalen (`kiesRapportIndeling`, fase
6; toets R). Twee verschillen met het tabblad: een eigen kanaalindeling wint op het tabblad maar niet in de PDF (de editor
zegt dat bij `eigen-gaat-voor`), en de taal van de PDF komt uit het voorstel (`rapportTaal`), niet uit het gekozen
sjabloon.

**De browserpoort.** `?demokanaal=<kanaal>` laat alleen een demo-klant doen alsof hij één kanaal heeft; de rookproef
opent zo elk sjabloon (`EEN_KANAAL_PROEFPAGINAS` in `scripts/indeling-proefpaginas.mjs`) en eist het merkteken
`data-kanaal-sjabloon` (Standaard, ook `?indeling=sjabloon:standaard`: zonder merkteken, `kanaalSjabloonMerkteken`;
`__indeling_poorten_test.ts` legt elke selector naast de afleiding van de pagina), op Microsoft met Lokaal de uitleg. Staat er op de demo een eigen Google-indeling van de klant,
dan wint die terecht en faalt die pagina: eerst "Terug naar standaard".

## Wat alleen in de browser of met een server te zien is

1. `node scripts/rookproef.mjs` en `ALLEEN="kanaal" node scripts/rookproef.mjs`: de vier kanaalpagina's
   in beide weergaven ongewijzigd OK; de raster- en editorpagina's OK op 390 px.
2. `node scripts/check-kaartoverloop.mjs`: de nieuwe pagina's op 1600 px (let op pacing in een halve cel
   en de ringen).
3. Pixelgelijkheid: per kanaal en weergave een screenshot vóór (0003d73) en na, met
   `?kanaal=<k>&weergave=<w>&kanaalindeling=standaard`. De enige toegestane afwijking is de kanaalbalk
   ("Indeling Google: standaard [Aanpassen]"; sinds 7-8 december 2026 de knop "Pagina aanpassen" in de
   paginakop en "Weergave: Standaard" in de tabrij, docs/editor-pagina-aanpassen.md) voor wie mag aanpassen: op de demo (Growth, controle uit)
   staat hij er, bij elke klant met Growth+ ook, op elk kanaaltabblad. Dat is een besluit voor de eigenaar.
4. De editor op Google en Meta: blok uit, slepen, oogje, galerij; Opslaan zonder migratie 122 geeft de
   409-zin; Terug naar standaard zonder keuze sluit zonder fout.
5. Met migratie 122 (alleen na akkoord): opslaan, herladen zonder omspringen, een viewer-sessie ziet
   `weglekken` niet (ook niet in het GET-antwoord), de bureaustandaard met proefrun,
   `node scripts/check-rls-scheiding.mjs`.
6. `node scripts/check-cijfers-gelijk.mjs` (ook `--zelftest`): ongewijzigd verwacht.
7. Beursmodus: Google met een beurs (vast, Account Health volgt de lijst); Meta met een beurs en een eigen
   indeling (de kop bovenaan, "Over dit tabblad" weg).
8. Een klant met één kanaal: de kanaal-editor staat er.
