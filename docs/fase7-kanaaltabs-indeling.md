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
