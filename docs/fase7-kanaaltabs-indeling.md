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
| E-commerce | jaaroverzicht, maandprestaties, verdeling, campagnes, pacing, creatives | alles | zonder verdeling en creatives |
| Leadgen B2B | jaaroverzicht, pacing, verloop, campagnes, weglekken, zoektermen | zoektermen | weglekken |
| Lokaal | pacing, verloop, campagnes (met uitleg) | alles | alles |
| Beurs | pacing, beursweken, maandprestaties, geo, campagnes | maandprestaties (beursweergave) | zonder geo |
| Management | gezondheid, jaaroverzicht, pacing, verdeling (geen tabellen) | alles | zonder verdeling |

Waarom zo (review 12 december 2026). **E-commerce**: op Google is "verloop" de CPA-trend en heeft de campagnetabel
geen omzetkolom; jaaroverzicht toont omzet en ROAS alleen met een doel. Maandprestaties heeft omzet en ROAS, dus die
direct na het jaar, en de verdeling over campagnetypes (Shopping, PMax, Search) in plaats van de CPA-trend. Omzet en
ROAS in het verloop en de campagnetabel zelf is een nieuw onderdeel: **voor te leggen aan de eigenaar**. **Lokaal**:
"Markten en landen" is een wereldkaart per land, bij een lokale klant in één land een kaart met één land; regio's en
locaties bestaan nog niet als blok (geen `geo_target_region`/`city` in de sync, **een nieuw blok, voor te leggen**).
Dus wat Lokaal op Alle kanalen toont, met een uitleg dat Ctrl PPC regio's en locaties nog niet toont.

**De woorden** in de KPI-band blijven de kanaaltaal (`kanaaltaal.ts`), dezelfde regel als op Alle kanalen: met een
conversiewaarde omzet en ROAS, wat het sjabloon ook zegt; zonder Leadgen leads en CPL, E-commerce (als besluit) omzet.
Bekende grenzen: de taal volgt het OPGESLAGEN sjabloon, niet `?indeling=sjabloon:`; de blokken zelf (Jaaroverzicht,
de staven, de campagnetabel) houden Conversies en CPA, ook onder een band met Leads en CPL; en de PDF haalt zijn taal
uit het voorstel (`rapportTaal`), niet uit het gekozen sjabloon. **Leadgen B2B met conversiewaarde**: een leadklant
stuurt vaak een vaste of geschatte waarde per lead mee (bijvoorbeeld 1), en `heeftOmzetIn` telt dat als omzet; de band
toont dan omzet en ROAS. Het besluit zei "leads en CPL (zonder omzet)": of een bewust gekozen Leadgen B2B ook met
conversiewaarde de leadtaal krijgt, is **een besluit voor de eigenaar**. Tot dan zegt de uitleg "conversiewaarde",
niet "omzet".

**De rustige uitleg** (`sjabloonUitlegOpKanaal`, `data-sjabloon-uitleg` boven de blokken): Beurs zonder ingevoerde beurs,
of met beurzen maar zonder aankomende of lopende editie (een eigen zin; tijdens het laden niets, `BeursStand` uit
`useBeursStand`); Lokaal (regio's en locaties toont Ctrl PPC nog niet; geen bewering over het platform); Leadgen bij
een band die omzet toont (de klant stuurt een conversiewaarde mee); E-commerce zonder gemeten omzet terwijl de band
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
