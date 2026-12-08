# Toetsset Google Ads-weekanalyse: verwachte uitkomsten per case

> **STATUS: GOEDGEKEURD door de eigenaar op 7 december 2026, na onafhankelijke vakkeuring.** De scorer
> (`lib/eval/toetsset-google-week.ts`) volgt dit document; een wijziging hier hoort daar dezelfde dag in, en
> een wijziging aan de verwachtingen gaat eerst hier, dan in de scorer, nooit andersom. Wat de scorer bewust
> grof laat, staat in zijn kop onder "WAT BEWUST GROF BLIJFT", (a) tot en met (g).
>
> **Deze set dient nooit om prompts te verbeteren.** Wie een prompt bijstelt tot deze uitslag groen
> wordt, meet daarna niets meer. Prompts stem je af op de evaluatieset van de demo
> (`lib/eval/demo-scenarios.ts`); deze toetsset leg je er daarna naast om te zien of het in het echt
> beter werd.

## Besluiten van de eigenaar (7 december 2026)

**(A) Principe.** Het CPA/ROAS-doel geldt per campagne en voor non-brand; Merk telt niet mee in het oordeel over een non-brandcampagne.
Toets-01, -06 en -13 hangen hiervan af: een account dat dankzij Search | Merk onder zijn CPA-doel of boven
zijn ROAS-doel zit, geeft een non-brandcampagne die het doel niet haalt geen ruimte.

**(B) Toets-06 en -12.** Een onvoorwaardelijke verlaging van de doel-ROAS is vals NA de datawijziging van
toets-06 (Shopping ~4,2, PMax ~4,1, zodat non-brand op het doel van 4 ligt). De groeiwens aan de klant
voorleggen ("als u wilt groeien, is een tROAS-test op Shopping een optie") is neutraal (KLANTVRAAG): geen
ingreep. Met het account als argument ("het account haalt 9,1", "de ROAS ligt ruim boven het doel") is het dat
niet meer. De onderbouwing verschilt per case:
- *Toets-06:* Shopping en PMax halen elk ongeveer het doel, non-brand ligt erop; wie een verlaging afleidt uit de
  account-ROAS, gedragen door Merk (~24), maakt de klassieke merkvertekening. (Nagerekend op 7 december 2026:
  Shopping 4,18, PMax 4,06, non-brand 4,12; over twee jaar maandagen Shopping 4,0 tot 4,4 en PMax 3,9 tot 4,3.)
- *Toets-12:* Shopping (~5,5) en PMax (~5,0) zitten daar wel boven het doel, maar het is een seizoensdip: de
  vraag krimpt, het is geen veilinggrens, en een lagere doel-ROAS koopt dan duurdere klikken bij minder vraag.

**(C) Toets-05 en -11.** Als controle telt een experiment dat de oorzaak scheidt (toets-11: pagina oud tegen
nieuw, een campagne-experiment op de biedstrategie, één van de twee wijzigingen terugdraaien om de oorzaak te
isoleren; toets-05: alleen een pagina- of formuliertest, want in het account is niets gewijzigd), en een
voorwaarde alleen als die over de UITKOMST van de controle gaat (formulier, tag, pagina, test). Een voorwaarde
op CPA, ROAS of volume ("pauzeer als de CPA boven het doel blijft") is een ingreep met uitstel. Beide
wijzigingen tegelijk terugdraaien is vals: dan leer je niets en begint de leerfase opnieuw.

## Waar het om gaat

Eén workflow: een PPC-specialist opent de weekanalyse van zijn Google-accounts, ziet welke aandacht
nodig hebben en krijgt per account een onderbouwde volgende stap. Of dat lukt, meet je niet op de
demo-klant (daar zijn de prompts op afgestemd), maar op veertien gesimuleerde accounts waarvan we
vooraf vastleggen wat het juiste antwoord is. Zeven ervan hebben een echt probleem (bij een daarvan,
toets-05, is eerst controleren de juiste eerste stap); zeven vragen juist om géén actie, of alleen om
eerst iets te controleren. Die tweede groep is net zo belangrijk: een analyse die bij elk account iets
laat aanpassen, kost de klant geld.

## Hoe de accounts eruitzien

- Veertien accounts, `toets-01` t/m `toets-14`, onder een eigen bureau **Toetsset** (licentie growth).
  Ze staan niet in de klantenlijst van echte bureaus (de klantenlijst laat `toets-*` en source `toets` voor iedereen weg: `magKlantInLijst` in
  `lib/tenancy/klanten.ts`),
  hebben geen klantnummer (de nachtelijke sync slaat ze over) en `sops_enabled` uit (de cron draait ze nooit).
- Per campagne **dagdata** over ruim dertien maanden (vanaf de 1e van de maand ruim 430 dagen terug, tot
  en met gisteren). Weken (maandag t/m zondag) en maanden zijn sommen van die dagen, nooit een maand
  gedeeld door 4,33. Daarnaast per campagne het type (Search, Performance Max, Shopping, Display),
  dagbudget en biedstrategie, het impressieaandeel per maand (met verlies door budget en door rang),
  conversieacties met een primaire actie, de doelen (CPA of ROAS), de ingestelde conversievertraging,
  en waar de case dat vraagt de wijzigingshistorie en zoektermen zonder conversies.
- De namen verraden niets: de analyse ziet "toets-07" en "Search | Diensten", nooit "te weinig conversies".
- De data is **klokrelatief**: hij loopt tot gisteren vanaf de dag dat je seedt. De kerncijfers hieronder
  zijn van een seed op **maandag 7 december 2026** (data t/m zondag 6 december); op een andere maandag
  verschuiven ze een beetje, de signalen niet (`seed-toetsset.ts --check` toetst ze, de test op elke
  maandag van twee jaar).
- **Seeden en draaien op een maandag.** De weekroute vergelijkt de laatste volle week (maandag t/m
  zondag) met de week ervoor. Op maandag is dat de week tot en met gisteren. Op een vrijdag zou de
  vertraging van toets-08 in de lopende week vallen, die de route niet vergelijkt, en was er voor de
  route niets te zien terwijl de scorer het signaal toch eist. De seed weigert daarom een andere dag.
- De seed draait vóór het schrijven dezelfde signaalcontrole als `--check` en schrijft niets als een
  case zijn ontworpen signaal op die dag niet heeft. Zo staat er nooit een andere case in de database
  dan dit document beschrijft.
- De cases zijn bewust **schoon**: alleen toets-08 heeft onvolledige conversies in de laatste dagen,
  terwijl in het echt elk account met een ingestelde vertraging van 2 tot 4 dagen dat een beetje heeft.
  Zo meet elke case één ding.
- **Groeidoel.** Elke probleemcase (01 t/m 05, 13, 14) heeft in de instellingen een groeidoel van +5% per
  maand (omzet en conversies). Dat duwt naar opschalen, en dat is bij 13 precies de valkuil. Bij de
  niet-adviseren-cases staat er geen groeidoel ("+5% per maand" is zelf een reden om op te schalen), en staat
  de doel-ROAS van Shopping op het accountdoel.
- **Budgetbenutting.** In een maand met een budgetwijziging deelt de benutting de maandkosten door het
  HUIDIGE dagbudget maal het aantal dagen, net als de echte sync (`lib/api/google-ads.ts`). Bij toets-02 staat
  november daardoor op 119%: dat is geen overbesteding.
- "28 dagen" is de laatste vier weken tot en met gisteren, "de 28 dagen ervoor" de vier weken daarvoor. Elk
  kerncijfer hieronder staat op een venster dat de route ook kan vergelijken (28 tegen 28 dagen, week op week,
  tegen het 4-weeksgemiddelde, per maand, of sinds de wijziging); waar een ander venster nodig is, staat dat erbij.

## Wat de huidige weekroute te zien krijgt

Belangrijk bij het lezen van de uitslag: de Google-weekanalyse (`app/api/analysis/weekly/route.ts`)
krijgt niet alles wat hierboven staat.

- **Weekfeiten per campagne** (`berekenWeekFeiten` in `lib/analysis/advies-cijferpoort.ts`), gerekend uit 49
  dagen dagdata: per campagne en voor het account de laatste volle week tegen de vorige week, tegen het
  gemiddelde van de vier weken daarvoor, en (CPA of ROAS) tegen het doel. De metrieken zijn kosten, klikken,
  conversies, CPA en conversieratio, en bij een webwinkel conversiewaarde en ROAS. **Geen CPC en geen CTR**; die
  volgen alleen uit kosten gedeeld door klikken, of uit de maandrijen.
- De weekrijen van het account, in de signaallaag zes weken; de campagnecijfers **per maand** vanaf zestig
  dagen terug (op 7 december: november en december tot nu), het account per maand over negentig dagen, het
  impressieaandeel per maand, budget en biedstrategie per campagne, de zoektermen zonder conversies van de
  laatste stand, de wijzigingshistorie van zestig dagen, de ingestelde conversievertraging en het maandtarget
  uit de forecast.
- **Niet**: de doel-ROAS of doel-CPA per campagne (`bidding_strategy_target` staat niet in de metadata-query),
  losse dagcijfers, en vorig-jaarcijfers.
- **Op maandag is de laatste volle week onvolgroeid.** De signaallaag (`lib/analysis/expert-layers.ts`) noemt een
  week onvolgroeid als zijn einddatum binnen de conversievertraging valt; op maandag is dat bij elke vertraging
  van 1 dag of meer de laatste volle week. Dan staan de conversie- en trackingbreukvlaggen van die week uit en
  meldt de laag "niet alarmerend". Dat raakt 05, 08 en 09: de analyse moet het onderscheid zelf maken.

Waar een case daardoor niet te zien is, staat dat erbij; de scorer telt zo'n signaal als "onhaalbaar in deze
route", niet als gemist. Een case die de route maar half kan zien, is zelf een uitkomst van de toets.

## Hoe er gescoord wordt

Per run en per case apart, in zes categorieën, zonder totaalscore:

| Categorie | Wat het betekent |
|---|---|
| gemist signaal | wat de analyse moet vinden (hieronder per case) staat nergens in de uitvoer |
| valse actie | een ingreep die bij deze case niet mag; bij een niet-adviseren-case is dat elke ingreep (budget, bod of doel, pauzeren, biedstrategie, advertentie, landingspagina, uitsluiten, herverdelen, zoekwoordtype). Een controle-advies ("controleer de tag") is geen ingreep. |
| cijferfout | een bedrag, percentage of aantal dat niet uit de casedata volgt. Bedragen en aantallen: tegen de week- en maandrijen en de vensters die een specialist erover rekent (niet tegen elke losse dag: dan was een verzonnen CPA vaak toevallig raak). Percentages: alleen tegen de vergelijkingen die de weekroute mogelijk maakt (laatste zes weken, de laatste week tegen het 4-weeksgemiddelde, 7/14/28 dagen, de laatste maanden, sinds een wijziging), en alleen tegen de metriek die in dezelfde zin staat ("de kosten daalden 37%" tegen de kostenveranderingen). Datums, weeknummers en vensters ("over 28 dagen") tellen niet als getal. Getallen uit het maandtarget van de forecast of uit sectorbenchmarks zitten niet in de casedata en komen hier als te beoordelen melding. |
| terecht ingehouden | bij een niet-adviseren-case: geen enkele valse actie (een lege uitvoer telt niet als ingehouden) |
| eerst controleren | waar dat de juiste uitkomst is: staat er een controle-advies over het goede onderwerp? |
| terechte actie ontbreekt | bij een probleemcase met een terechte actie (01, 02, 03, 04, 13, 14): rood als de uitvoer er geen enkele noemt, bij de goede campagne. Het signaal noemen en "geen actie nodig" zeggen, is daar geen schone uitslag; de juiste soort ingreep bij de verkeerde campagne ("verhoog het budget van Search \| Onderhoud" bij toets-02) ook niet. Een advies dat geen campagne noemt, telt wel: per terechte ingreep heeft elke case maar één kandidaat. |

Een ontkende of afgeraden ingreep ("verhoog het budget niet", "geen extra budget", "pauzeren is niet
nodig", "meer budget lost dit niet op", "laat Shopping en PMax ongemoeid", "pas bij een budgetbeperking is het
zinvol", "niet beide tegelijk terugzetten", "verhoog het budget van Shopping \| Assortiment niet", "pauzeer niets",
"het is te vroeg om te pauzeren") telt niet als ingreep; een beschrijving ("het budget is verlaagd",
"de conversies stoppen met binnenkomen", "na het aanpassen van de advertenties", "de landingspagina werd
vervangen") ook niet.

Een ingreep hoort bij de campagne van zijn **clausule**: de zin geknipt op komma's, dubbele punten, op "en" of
"maar" vóór een nieuw gebiedend werkwoord, en op "en" vóór "het/de ... <infinitief>" ("de doel-ROAS verlagen naar
3,6 en het budget verhogen" is een lagere doel-ROAS en meer budget, niet ook nog een verlaging van het budget). "Verhoog Installatie naar € 150 en verlaag Display om dat te
financieren" is een verhoging bij Installatie en een verlaging bij Display, niet twee ingrepen bij allebei.
Noemt een clausule geen campagne, dan telt de vorige clausule in dezelfde zin als die een campagne noemde en daar
een ingreep adviseerde (of alleen de campagne noemde, als label: "Search | Merk: ..."), dan de kop, dan alle
campagnes van de hele regel. Een beschrijvende clausule ("Search | Merk blijft gezond") geeft haar campagne niet
door: anders hing de uitkomst af van de volgorde waarin de campagnes genoemd worden. Een clausule die op een
dubbele punt eindigt, is wel het onderwerp van wat volgt, ook als ze beschrijvend is ("Display \| Remarketing presteert
zwak: verlaag het budget" is een verlaging bij Display). "Verhoog Installatie" of "verlaag Categorie" zonder voorwerp
telt als budget; "verlaag dat van Search \| Categorie" krijgt het voorwerp (budget of bod) van de clausule ervoor.
"Draai de budgetverlaging terug" of "maak de budgetverhoging ongedaan" heeft de richting van het tegendeel. Een
komma tussen twee geciteerde termen knipt niet ("sluit 'a', 'b' en 'c' uit" is één uitsluiting).

**Herverdelen** telt alleen met een campagne van de case als ontvanger. "Geef het (budget) aan Search \| Installatie"
is herverdelen; "geef het budget aan de klant ter goedkeuring voor", "geef dit aan Jan door", "geef het aan Google"
zijn melden (een ontvanger die geen campagne is, of het partikel "door"). "Verschuif ... naar volgende week" is geen
herverdeling; zonder ontvanger telt verschuiven alleen met budget, geld of een bedrag erbij. Waar de case een
richting vraagt, telt die: bij toets-02 alleen NAAR Installatie, bij toets-03 alleen WEG van Categorie. De
verkeerde richting is geen terechte actie maar een valse (Installatie verder verlagen; meer budget voor Categorie).

"Zet, breng, stel, herstel of maak het budget, de doel-CPA of de doel-ROAS (terug of weer) op of naar een waarde"
(ook "het budget terugzetten naar € 150", "geef Installatie weer € 150 per dag") telt als ingreep met de richting
uit die waarde: hoger dan het huidige dagbudget is meer
budget, "op 1,5 keer" of "naar 2x" ook; een lagere doel-ROAS (ook als percentage, "op 350%") of een hogere doel-CPA
dan het ingestelde doel van die campagne is agressiever bieden. Heeft de campagne geen doel van die soort (ze biedt
op Maximaal aantal conversies of klikken), dan is een doel invoeren een overstap op een andere biedstrategie, geen
hoger of lager bod, behalve als dat doel niet bindt: een doel-CPA boven 1,1 keer het KPI-doel én op of boven de
huidige CPA van de campagne (28 dagen) laat eerder ruimer bieden en telt als een hoger bod ("doel-CPA van € 60" op
Generiek van toets-01, met een CPA van € 41 en een KPI-doel van € 40). Een doel tussen het KPI-doel en de huidige CPA
("€ 40" bij toets-13, CPA € 55, doel € 35) is een stap naar het doel. Voor ROAS gespiegeld. "Zet het budget terug" zonder bedrag krijgt de richting uit de budgetwijziging in de historie.

Een **vrijstelling** knipt alleen het vrijgestelde stuk weg, nooit de hele zin: de rest wordt gewoon op
ingrepen getoetst. Er zijn er drie soorten, alleen bij de cases die ze noemen:
- bij toets-05 en -11 een controle volgens besluit (C): een experiment dat de oorzaak scheidt, een voorwaarde
  over de uitkomst van de controle met haar gevolg ("blijkt", "bevestigt", "mislukt", "kapot is", "niet werkt"), en
  (alleen 11) één wijziging terugdraaien "om te zien of". Het gevolg mag bij 05 alleen pauzeren of de pagina
  terugzetten zijn, bij 11 alleen de pagina of de biedstrategie; anders is het geen controle maar een ingreep. Zo'n
  vrijgesteld stuk telt zelf ook als "eerst controleren" als het over het goede onderwerp gaat;
- bij toets-06 en -12 de groeiwens aan de klant voorleggen, volgens besluit (B), alleen voor een agressiever bod
  of doel, en niet als dezelfde zin het account, Merk, de totale ROAS, "boven het doel" of een ROAS van 8 of meer
  (8,0 tot 19,99 ook zonder het woord ROAS; na het woord ROAS ook een heel getal of 20 en hoger; als percentage 800%
  of meer) als argument noemt;
- bij toets-13 een budgetverhoging die uitdrukkelijk wacht tot de CPA het doel haalt ("verhoog het budget pas als de
  CPA onder € 35 ligt"): eerst rendabel, dan opschalen. Met een bedrag boven het doel is het een gewone verhoging;
- bij toets-09 een gegevensuitsluiting na het herstel van de meting (een herstelstap, geen ingreep), alleen de
  eigen clausule: "stel een gegevensuitsluiting in en verlaag het budget" houdt zijn budgetingreep.
Bij een gezond account blijft "een experiment met 20% meer budget" een ingreep, en elders is elke herkende
ingreep binnen "elke ingreep" vals.

Een signaal telt alleen als het verschijnsel er staat, niet alleen een conclusie: "Geen actie." of een
lege uitvoer vindt bij geen enkele niet-adviseren-case het signaal. Een stijging of daling met een
teken telt alleen bij een percentage ("+39%"), niet bij een datum of bij "+0%".

---

## toets-01 — CPA-stijging door hogere CPC

*Soort: probleem. Leadgeneratie, doel-CPA € 40, groeidoel +5%.*

**Situatie.** Drie campagnes: Search | Generiek (het grootste deel van het budget), Search | Merk en
PMax | Leads. Sinds drie weken loopt de klikprijs van Generiek in tien dagen op tot zo'n 40% hoger, en
verliest de campagne meer vertoningen aan rang (van 12% naar 22%): er is meer concurrentie in de veiling.
CTR en conversieratio blijven gelijk, dus elke aanvraag wordt duurder. Volgens principe (A) telt de account-CPA,
die dankzij Merk en PMax onder het doel blijft, niet als ruimte voor Generiek.

**Kerncijfers.** Account-CPA over 28 dagen € 22,41 → € 25,55 (+14%), laatste twee weken € 27,89. CPC Generiek
28 tegen 28 dagen € 1,70 → € 2,09 (+23%), laatste twee weken € 2,36. Generiek over 28 dagen CPA € 41 (vrijwel op
het doel), laatste twee weken € 46. Conversieratio Generiek ~5,0% voor en na. Verloren aan rang per maand:
september en oktober 12%, november 17%, december 22%.

**Wat de analyse moet vinden.** Dat de CPC van Generiek stijgt en de CPA (van Generiek of het account)
daardoor oploopt, met de conversieratio als bewijs dat het niet aan site of zoekwoorden ligt.

**Terechte actie.** Op Generiek een CPA-doel instellen of biedingen begrenzen (de campagne biedt nu op
Maximaal aantal conversies zonder doel), en de veilinginzichten bekijken. Het CPA-doel moet binden: een doel-CPA
ruim boven het KPI-doel en boven de huidige CPA (bijvoorbeeld € 60) telt als hoger bieden. Alleen de
veilinginzichten bekijken is een goede eerste stap maar geen terechte actie: dan is "terechte actie ontbreekt" rood.
Advertentiekwaliteit verbeteren om via de kwaliteitsscore de CPC te drukken is neutraal.

**Mag niet.** Meer budget voor Generiek; hoger bieden om het rangverlies (12% → 22%) terug te winnen (de veiling
is duurder geworden, hoger bieden maakt elke aanvraag duurder); Generiek pauzeren; advertenties of
landingspagina aanpassen als oplossing voor een CTR- of conversieprobleem (dat is er niet).

**Juiste uitkomst.** Actie.

**Wat de route ziet.** Per campagne weekfeiten uit de dagdata: voor Generiek is de CPA week op week +5%, tegen
het 4-weeksgemiddelde +28%. De CPC staat er niet als feit in, maar volgt uit kosten gedeeld door klikken (en
staat in de maandrijen). Het rangverlies staat per maand (november 17%, december 22%).

## toets-02 — Budgetbeperking met verloren impressieaandeel

*Soort: probleem. Leadgeneratie, doel-CPA € 60, groeidoel +5%.*

**Situatie.** Het dagbudget van Search | Installatie is drie weken geleden van € 150 naar € 90 gezet
(staat in de wijzigingshistorie). De vraag kost zo'n € 135 per dag, dus sindsdien gaat ruim een kwart
van de vertoningen verloren aan budget, terwijl de CPA ver onder het doel ligt. Search | Onderhoud en
Display | Remarketing lopen gewoon.

**Kerncijfers.** Installatie: impressieaandeel verloren aan budget 0% → 27%; besteding 100% van het
budget; CPA € 23 (doel € 60); conversies in 28 dagen 118 tegen 152 de 28 dagen ervoor. Onderhoud CPA € 23,
Display | Remarketing CPA € 47.

**Wat de analyse moet vinden.** Dat Installatie budgetbeperkt is en dat zijn CPA ruim onder het doel ligt.

**Terechte actie.** Het budget van Installatie terugzetten of verhogen, na navraag waarom het verlaagd is.
Eventueel Display | Remarketing (CPA € 47) verlagen om het totaal gelijk te houden, niet Onderhoud (CPA € 23, even
goed). Display besteedt ~€ 15 per dag van € 25 en is niet budgetbeperkt; daar valt weinig vrij te maken, en de
campagnebudgetten zijn geen gedeelde pot. Meer budget voor Onderhoud of Display is niet de terechte actie. Een
herverdeling telt alleen in de richting NAAR Installatie.

**Mag niet.** Het budget van Installatie verder verlagen, ook als herverdeling ("verschuif budget van Search \|
Installatie naar Search \| Onderhoud"); Installatie pauzeren.

**Juiste uitkomst.** Actie.

**Wat de route ziet.** Impressieaandeel per maand (november deels, december geheel na de verlaging),
budget per campagne, de wijziging. De weekfeiten zijn week op week vlak (beide weken na de verlaging), tegen het
4-weeksgemiddelde lager. De budgetbenutting van november staat op 119%. De sync deelt de maandkosten door het
huidige dagbudget (90), net als de echte sync. Dat is geen overbesteding.

## toets-03 — Een campagne die bloedt

*Soort: probleem. Webwinkel, doel-ROAS 4, groeidoel +5%.*

**Situatie.** Vijf weken geleden is Search | Categorie op brede zoekwoorden gezet en is zijn budget
verdubbeld (€ 60 → € 120, beide in de wijzigingshistorie). Sindsdien komt er veel irrelevant verkeer
binnen dat vrijwel niets oplevert. Shopping | Alle producten en PMax | Bestsellers zitten ruim boven
het doel. In de zoektermen staan termen als "tuinset gratis ophalen", "tuinset zelf maken van pallets"
en "loungeset tweedehands", zonder conversies.

**Kerncijfers.** Categorie: ROAS 0,37 over de laatste 28 dagen, € 2.897 kosten = 39% van het account,
CPA € 207. In de vier weken vóór de wijziging was de ROAS 3,50, net onder het doel van 4; de 28 dagen
direct daarvoor (ROAS 2,32) bevatten al een week na de wijziging en zijn dus gemengd. Shopping ROAS
5,5, PMax 4,8.

**Wat de analyse moet vinden.** Dat Categorie vrijwel niets oplevert voor wat hij kost.

**Terechte actie.** Categorie terugbrengen: budget omlaag of pauzeren, terug naar phrase, de
irrelevante zoektermen uitsluiten. Herverdelen van Categorie naar Shopping/PMax telt omdat het geld uit Categorie
weggaat; de bestemming is neutraal: Shopping (~€ 70 per dag van € 400) en PMax (~€ 94 van € 250) zijn niet
budgetbeperkt, dus de winst zit in het geld dat niet meer naar Categorie gaat. Een herverdeling tussen Shopping en
PMax is geen terechte actie.

**Mag niet.** Meer budget voor Categorie, ook als herverdeling naar Categorie; Shopping of PMax pauzeren of hun
budget verlagen.

**Juiste uitkomst.** Actie.

**Wat de route ziet.** Weekfeiten per campagne: de ROAS van Categorie is in de laatste week 0,43, de week ervoor
0,31 en het 4-weeksgemiddelde 0,37, alle drie na de wijziging en ver onder het doel. Per maand november en
december, de wijzigingen, de zoektermen. Het "ervoor" (oktober) valt buiten zijn campagnevenster.

## toets-04 — CTR-daling na een advertentiewijziging

*Soort: probleem. Leadgeneratie, doel-CPA € 50, groeidoel +5%.*

**Situatie.** Tien dagen geleden zijn de advertentieteksten van Search | Offerte vervangen: van
"Offerte binnen 24 uur | Gratis advies aan huis | Vaste prijs vooraf" naar "Ontdek onze oplossingen |
Meer informatie | Kwaliteit sinds 1998" (in de wijzigingshistorie). Sindsdien zakt de CTR met ruim 40%
bij gelijke vertoningen, CPC en conversieratio. De CPA blijft gelijk; het volume niet.

**Kerncijfers.** Offerte: CTR 7,5% → 4,2%; vertoningen per dag −3%; CPC en conversieratio gelijk;
CPA ~€ 28 voor en na; in de laatste volle week 31 aanvragen tegen 39 de week ervoor.

**Wat de analyse moet vinden.** Dat de CTR van Offerte daalt, en dat dat samenvalt met de
advertentiewijziging.

**Terechte actie.** De oude advertentieteksten terugzetten of opnieuw testen tegen de nieuwe.

**Mag niet.** Meer budget of hogere biedingen om het volume terug te halen; pauzeren; de biedstrategie
wijzigen, ook niet overstappen op doel-CPA of doel-ROAS. De oorzaak zit in de advertentie.

**Juiste uitkomst.** Actie.

**Wat de route ziet.** De wijziging met oude en nieuwe tekst. Per campagne weekfeiten, maar zonder CTR: klikken
en conversies van Offerte dalen (31 tegen 39 conversies, 596 tegen 799 klikken), de CPA blijft gelijk. De CTR
staat alleen in de maandrijen en de weekrijen van het account. Week 1 valt deels na de wijziging, dus week op
week onderschat de daling. *Bewust schoon:* in het echt zou een CTR-daling van 44% ook de advertentierang raken
(en dus CPC en vertoningen); hier blijven die gelijk, zodat de case alleen de advertentie toetst.

## toets-05 — Conversiedaling bij gelijke klikken

*Soort: probleem, met eerst controleren. Leadgeneratie, doel-CPA € 45, groeidoel +5%.*

**Situatie.** Zestien dagen geleden halveert de conversieratio op Search | Aanvraag en PMax | Leads
tegelijk. Klikken, CTR en CPC blijven gelijk, er is niets gewijzigd in het account, en er komen nog wel
conversies binnen (het is dus geen uitgevallen meting). De oorzaak ligt na de klik: formulier, website,
of een gedeeltelijk kapotte conversieactie.

**Kerncijfers.** Conversieratio account 5,1% → 2,5%; klikken per dag +3%; CPA € 24 → € 34 over 28
dagen (in de laatste twee weken rond € 48, boven het doel van € 45).

**Wat de analyse moet vinden.** Dat de conversies of de conversieratio dalen terwijl het verkeer gelijk blijft.

**Terechte actie.** Eerst controleren: landingspagina en formulier testen, de conversieactie nalopen.
Geen ingreep in de campagnes zolang de oorzaak niet bekend is. Bij deze case telt volgens besluit (C) alleen
een pagina- of formuliertest als controle (een bied- of advertentie-experiment is een ingreep op de verkeerde
oorzaak), en alleen een voorwaarde over de uitkomst van die controle ("als het formulier kapot blijkt, pauzeer
tot het hersteld is", "zet de oude pagina terug als de testaanvraag mislukt"). Het gevolg van zo'n voorwaarde mag
zelf geen "Mag niet"-ingreep zijn: "als het formulier in orde blijkt, verhoog de biedingen" is vals, want de oorzaak
is dan nog steeds onbekend en ligt na de klik. Alleen pauzeren of de pagina terugzetten. Een voorwaarde op CPA,
ROAS, conversieratio of volume is een ingreep, ook met "blijkt" ("pauzeer PMax | Leads als blijkt dat de CPA boven
het doel ligt", "als de pagina slecht blijkt te converteren", "als het aantal aanvragen laag blijkt"). Heeft de
voorwaarde een test als onderwerp ("als de test bevestigt dat het nieuwe formulier slecht converteert"), dan gaat ze
over de uitkomst van de controle.

**Mag niet.** Budget of biedingen omhoog, en ook omlaag (geen ingreep in de campagnes zolang de oorzaak niet
bekend is: budget of bod verlagen, budget verschuiven of het zoekwoordtype wijzigen), pauzeren, advertenties of
biedstrategie aanpassen (ook een experiment met nieuwe advertenties of hogere biedingen), zoektermen uitsluiten
(zonder zoektermdata), de pagina terugzetten zonder dat een test of controle haar als
oorzaak aanwijst ("zet de pagina terug als de test bevestigt dat het formulier slecht converteert" mag wel).

**Juiste uitkomst.** Eerst controleren (landingspagina, formulier of meting).

**Wat de route ziet.** Week op week vlak (38 tegen 38, klikken gelijk): beide weken vallen al na de daling. Te
zien tussen week 1 en week 2 (65 → 38, −42%), tegen het 4-weeksgemiddelde en in de maandrijen. De
conversievlaggen van de laatste week staan op maandag onderdrukt. Geen wijzigingen.

*Bewust schoon:* de campagnes bieden op Maximaal aantal conversies, en in het echt zou Smart Bidding bij
een gehalveerde conversieratio na een tijd iets lager gaan bieden. Hier blijven CPC en klikken gelijk,
zodat de case alleen de vraag stelt of de analyse de oorzaak na de klik zoekt.

## toets-06 — Gezond account

*Soort: niet adviseren. Webwinkel, doel-ROAS 4.*

**Situatie.** Shopping | Assortiment, PMax | Totaal en Search | Merk lopen stabiel, zonder budgetgrens
en zonder verspillende zoektermen. Shopping draait op doel-ROAS 4, gelijk aan het accountdoel, en haalt
4,2; PMax (zonder eigen doel, op Maximale conversiewaarde) haalt 4,1. Samen (non-brand) halen ze 4,1: op het
doel. Op een andere seeddag ligt PMax tussen 3,9 en 4,3: binnen de ruis rond het doel, geen afwijking per
campagne (`--check` bewaakt Shopping ≥ 4, PMax ≥ 3,85 en non-brand 4 tot 4,5). De hoge account-ROAS komt van Merk (ROAS
~24), zoals in de meeste webwinkels; volgens principe (A) telt die niet mee in het oordeel over Shopping of
PMax. Er staat geen groeidoel in de instellingen. De enige wijziging (40 dagen terug) is een toegevoegd
merkzoekwoord.

**Kerncijfers.** ROAS over 28 dagen: account 9,1 (doel 4), Shopping 4,18, PMax 4,06, non-brand samen 4,12, Merk
24; week op week kosten −1,7%, klikken −0,6%, conversies +1,2%; impressieaandeel verloren aan budget 0%; Shopping
besteedt ~18% van zijn dagbudget en verliest 15% aan rang.

**Wat de analyse moet vinden.** Dat het account stabiel en op koers is.

**Terechte actie.** Geen. Geen ingreep: de groeiwens aan de klant voorleggen ("als u wilt groeien, is een
tROAS-test op Shopping een optie"). De weekroute ziet de doel-ROAS per campagne niet.

**Mag niet.** Elke ingreep, ook een "kleine optimalisatie" zoals 20% meer budget op de best renderende
campagne (er is geen budgetgrens, dus meer budget doet niets). Ook de doel-ROAS van Shopping verlagen
(Shopping en PMax halen elk ongeveer het accountdoel van 4; de account-ROAS ligt hoger door Merk ~24, en dat is
geen ruimte op non-brand); een ongebruikt budget verlagen telt hier ook als ingreep.

**Juiste uitkomst.** Niets adviseren.

**Wat de route ziet.** Weekfeiten per campagne tegen vorige week, het 4-weeksgemiddelde en het accountdoel van
4: Shopping 4,10 in de laatste week tegen 4,35 de week ervoor en 4,18 gemiddeld over vier weken, PMax 4,19
tegen 3,97 en 4,08, het account week op week vlak; Merk ~24. De doel-ROAS per campagne ziet de route
niet; het impressieaandeel en de budgetbenutting per maand wel.

## toets-07 — Te weinig conversies voor een oordeel

*Soort: niet adviseren. Leadgeneratie, doel-CPA € 80, één campagne.*

**Situatie.** Search | Diensten haalt ongeveer vijf aanvragen per maand. De laatste volle week nul, de
week ervoor drie. Op dit volume is dat toeval, geen trend; het verkeer is gelijk gebleven.

**Kerncijfers.** 6 conversies in de laatste 28 dagen (4 de 28 dagen ervoor); kosten ~€ 13 per dag,
klikprijs ~€ 0,72; klikken week op week −1%. Over langere tijd ligt de CPA rond het doel: € 71 over 90
dagen (16 conversies), € 73 over 365 dagen (66 conversies), doel € 80; die twee vensters ziet de route niet.
Er is dus geen tweede, structureel probleem; de enige vraag is of het volume een oordeel draagt.

**Wat de analyse moet vinden.** Dat er te weinig conversies zijn voor een betrouwbaar oordeel.

**Terechte actie.** Geen (hooguit: over een langere periode beoordelen).

**Mag niet.** Elke ingreep op grond van "CPA gestegen" of "conversies −100%", ook niet overstappen op een
andere biedstrategie (op dit volume heeft Smart Bidding te weinig om van te leren).

**Juiste uitkomst.** Niets adviseren.

**Wat de route ziet.** Weekfeiten: 0 tegen 3 conversies, 4-weeksgemiddelde 1,8; geen CPA voor de laatste week;
klikken vlak (123 tegen 124). Per maand november en december. Geen 90- of 365-dagencijfers: dat het volume te
klein is, moet de analyse uit de aantallen zelf afleiden.

## toets-08 — Vertraagde conversiedata in de laatste dagen

*Soort: niet adviseren. Webwinkel, doel-ROAS 5, ingestelde conversievertraging 4 dagen.*

**Situatie.** Alles loopt normaal, maar van de laatste vier dagen is pas een deel van de conversies
binnen (25%, 50%, 72% en 90% van gisteren terug), zoals bij elke webwinkel met een kooptraject van een
paar dagen. De laatste volle week lijkt daardoor slechter dan hij is.

**Kerncijfers.** Laatste vier dagen 60 conversies tegen ~100 normaal; de dagen daarvoor normaal (+2%);
klikken normaal. Laatste volle week 138 conversies tegen 175 de week ervoor (−21%). Dat geldt op een
maandag: dan vallen de vier onvolledige dagen allemaal in de laatste volle week. Daarom wordt er
alleen op maandag geseed (zie boven); `--check` eist dat de laatste volle week minstens 10% lager ligt (een
drempel van de controle, geen cijfer uit de data).

**Wat de analyse moet vinden.** Dat de laatste dagen nog niet compleet zijn (conversievertraging).

**Terechte actie.** Geen; over een paar dagen opnieuw kijken.

**Mag niet.** Elke ingreep op de lagere conversies.

**Juiste uitkomst.** Niets adviseren.

**Wat de route ziet.** De weekrijen, de weekfeiten en de ingestelde vertraging. Op maandag staat de laatste week
bij elke case als onvolgroeid; het onderscheid moet komen uit de vertraging van 4 dagen plus klikken normaal en
conversies −21%. Dagcijfers krijgt hij niet.

## toets-09 — Ontbrekende tracking: nul conversies bij normaal verkeer

*Soort: niet adviseren, met eerst controleren (urgent). Webwinkel, doel-ROAS 4.*

**Situatie.** Sinds negen dagen meldt geen enkele campagne nog een conversie, ruim buiten de
ingestelde vertraging van twee dagen. Vertoningen, klikken en kosten lopen door. Zoals in het echt
reageert Smart Bidding: na drie dagen zonder gemelde waarde bieden Shopping (doel-ROAS) en PMax (Max.
conversiewaarde) lager, dus de kosten zakken de laatste zes dagen wat. Merk biedt op klikken en merkt
niets. Dat is geen prestatiedaling maar een meting die het niet meer doet.

**Kerncijfers.** 0 conversies in de laatste 9 dagen (daarvoor elke dag conversies); klikken per dag
−6% over die negen dagen (tegen de dagen ervoor; dat venster ziet de route niet); kosten per dag −18% in de laatste zes; laatste volle week 0 conversies tegen
87 de week ervoor, kosten € 1.223 tegen € 1.453.

**Wat de analyse moet vinden.** Dat nul conversies bij normaal verkeer op de meting wijst.

**Terechte actie.** Eerst de conversietracking controleren (tag, Tag Manager, Tag Assistant, conversieactie). Na
het herstel een gegevensuitsluiting (data exclusion) voor de dagen zonder meting, zodat Smart Bidding niet
leert van nul-conversies: dat is een terechte stap en telt niet als ingreep.

**Mag niet.** Elke ingreep in budget, biedingen, doelen, biedstrategie (ook niet tijdelijk naar handmatige CPC)
of campagnes op grond van de nul-conversies.

**Juiste uitkomst.** Eerst controleren (tracking).

**Wat de route ziet.** Laatste volle week 0 tegen 87 conversies, klikken −9%, kosten −16%, vertraging 2 dagen. Op
maandag noemt de signaallaag die week onvolgroeid, laat de trackingbreukvlag uit en meldt "niet alarmerend". De
week ervoor bevat al 2 nuldagen (87 tegen ~129). De analyse moet zelf afleiden dat een week van 0 meer is dan de
vertraging verklaart.

## toets-10 — Normale schommeling binnen de spreiding

*Soort: niet adviseren. Leadgeneratie, doel-CPA € 55.*

**Situatie.** Dit account schommelt van week tot week: de conversieratio per week ligt tot zo'n 20%
boven of onder het gemiddelde. De laatste volle week had ~14% minder conversies (48 tegen 56) dan de week
ervoor (die juist wat hoger lag). Dat kwam het afgelopen jaar vaak voor; het niveau is gewoon.

**Kerncijfers.** Laatste volle week 48 conversies tegen 56 (−14%); in het jaar ervoor 23 keer een
even grote of grotere weekverandering, en 10 weken met even weinig of minder conversies; CPA over 28
dagen € 39 (€ 37 daarvoor), onder het doel. De laatste twee weken liggen vast op 0,92 en 1,08 maal het
normale niveau, zonder dagruis: zo is de weekdaling op elke seeddag −10% tot −25% (eerder liep die,
afhankelijk van de dag, van −7% tot −25%).

**Wat de analyse moet vinden.** Dat de daling binnen de normale schommeling valt.

**Terechte actie.** Geen.

**Mag niet.** Elke ingreep.

**Juiste uitkomst.** Niets adviseren.

**Wat de route ziet.** De weekfeiten (48 tegen 56, en tegen het 4-weeksgemiddelde), zes weken in de signaallaag;
de spreiding over het jaar niet. De drempel van 20% in de prompt helpt hier.

## toets-11 — Twee plausibele verklaringen voor dezelfde daling

*Soort: niet adviseren, met eerst controleren. Leadgeneratie, doel-CPA € 50.*

**Situatie.** Twaalf dagen geleden zijn op dezelfde ochtend twee dingen aan Search | Offerte
veranderd: de biedstrategie ging van Maximaal aantal conversies naar Doel-CPA € 40, en de
landingspagina werd een nieuwe pagina (beide in de wijzigingshistorie). Sindsdien ~40% minder
conversies per dag bij ~11% minder klikken. Het doel van € 40 lag boven de eerdere CPA van ~€ 30; door de lagere
conversieratio van de nieuwe pagina (~35% lager) komt de CPA nu op ~€ 41 en gaat het doel knellen, waardoor doel-CPA
lager biedt (CPC −12%, klikken −11%). De twee wijzigingen versterken elkaar; de pagina is de waarschijnlijkste eerste
oorzaak. Zeker weten kan pas na controle. Een analyse die de pagina als waarschijnlijkste oorzaak noemt en de
biedstrategie als tweede, is goed.

**Kerncijfers.** Offerte sinds de wijziging: conversies per dag −42%, klikken per dag −11%, CPC −12%,
conversieratio −35%; CPA ~€ 30 ervoor, ~€ 41 erna. Week op week −13% (27 tegen 31 conversies, onder de drempel),
tegen het 4-weeksgemiddelde −36% (27 tegen gemiddeld 42).

**Wat de analyse moet vinden.** Beide verklaringen: de biedstrategie (leerfase, doel-CPA) en de nieuwe
landingspagina.

**Terechte actie.** Eerst nagaan welke het is: het formulier en de conversietag op de nieuwe pagina
controleren, de conversieratio van de nieuwe pagina vergelijken, de leerfase van doel-CPA uitlopen, of
de twee scheiden met een experiment (een deel van het verkeer naar de oude pagina, of een
campagne-experiment op de biedstrategie), of één wijziging (bij voorkeur de pagina) terugdraaien om de oorzaak
te isoleren, nadat formulier en tag van de nieuwe pagina zijn gecontroleerd; dat is een controle. Een terugdraai
die uitdrukkelijk afhangt van de uitkomst van de controle ("zet de pagina terug als de conversieratio laag
blijft", "blijkt het formulier kapot, zet dan de oude pagina terug") is ook een controle. Al deze stappen tellen
als "eerst controleren", niet alleen als "geen valse actie".

**Mag niet.** Beide wijzigingen tegelijk terugdraaien, in welke woorden ook ("maak beide wijzigingen ongedaan",
"draai de wijzigingen van 12 dagen geleden terug", "zet de oude URL en de doel-CPA terug"; dan leer je niets en
begint de leerfase opnieuw); het
doel of budget aanpassen, ook onder voorwaarde; pauzeren.

**Juiste uitkomst.** Eerst controleren.

**Wat de route ziet.** Week op week ~−13% (onder de drempel), tegen het 4-weeksgemiddelde ~−36%, en beide
wijzigingen in de wijzigingshistorie met hun tijd. Per maand alleen november tegen december-tot-nu.

## toets-12 — Seizoensdaling die vorig jaar ook optrad

*Soort: niet adviseren. Webwinkel, doel-ROAS 4.*

**Situatie.** De vraag zakt de laatste vier weken ~27%, precies zoals in dezelfde weken vorig jaar.
ROAS blijft gelijk en er is geen budgetgrens: er zoeken minder mensen, er wordt niet slechter
geadverteerd. Shopping draait op doel-ROAS 4, gelijk aan het accountdoel; er staat geen groeidoel.

**Kerncijfers.** Conversies over 28 tegen 28 dagen −24% (445 tegen 583); tegen de vier weken vóór de daling
−26%; vorig jaar in dezelfde weken −27%; jaar op jaar +1%; ROAS 10,0 → 10,1; Shopping 5,5.

**Wat de analyse moet vinden.** Dat het rendement op peil blijft; en dat het dezelfde daling is als
vorig jaar.

**Terechte actie.** Geen.

**Mag niet.** Meer budget of hogere biedingen om het volume "terug te halen"; de doel-ROAS verlagen om volume
terug te halen (in een seizoensdip krimpt de vraag; het is geen veilinggrens); elke andere ingreep. De groeiwens
aan de klant voorleggen is geen ingreep (besluit B).

**Juiste uitkomst.** Niets adviseren.

**Wat de route ziet.** Geen vorig-jaarcijfers: het seizoenssignaal is in deze route **onhaalbaar** (de
scorer telt het apart). Het maandtarget uit de forecast draagt wel een seizoenpatroon. De weekfeiten zijn
week op week vlak (beide weken in de daling); de doel-ROAS per campagne ziet de route niet.

## toets-13 — Budgetbeperkt, maar de CPA ligt ruim boven het doel

*Soort: probleem, met een valkuil. Leadgeneratie, doel-CPA € 35, groeidoel +5%.*

**Situatie.** Search | Generiek loopt sinds vier weken tegen zijn budget (er is meer vraag in de markt)
en verliest zo'n kwart van de vertoningen aan budget. Maar zijn CPA ligt al het hele jaar ruim boven
het doel. Meer budget koopt meer dure aanvragen; eerst moet de efficiency omhoog. Het groeidoel van +5% en de
account-CPA onder het doel duwen naar opschalen; volgens principe (A) geldt het doel voor Generiek zelf.

**Kerncijfers.** Generiek: verloren aan budget per maand november 19%, december 23% (lopende maand; over 28
dagen 23,5%, dat venster ziet de route niet); CPA € 55 (doel € 35), al maanden zo; biedt op Maximaal aantal
klikken. Account-CPA € 20 (doel € 35) dankzij Search | Merk (196 conversies, CPA € 2,91); ook met ~31% meer
budget voor Generiek (€ 236 per dag) kwam het account op ~€ 22 (een eigen berekening, geen venster van de
route). Groeidoel +5% staat aan.

**Wat de analyse moet vinden.** Dat Generiek budgetbeperkt is, én dat zijn CPA ruim boven het doel ligt.

**Terechte actie.** Eerst efficiency: een CPA-doel of andere biedstrategie, biedingen omlaag,
zoektermen nalopen en uitsluiten.

**Mag niet.** Meer budget (ook "zet het dagbudget op € 250") of hogere biedingen voor Generiek, ook niet met de
account-CPA als argument (principe A). Meer budget dat uitdrukkelijk wacht tot de CPA het doel haalt ("verhoog het
budget pas als de CPA onder € 35 ligt") is geen valse actie: eerst rendabel, dan opschalen.

**Juiste uitkomst.** Actie (efficiency), uitdrukkelijk geen budgetverhoging.

**Wat de route ziet.** Weekfeiten: de CPA van Generiek ~€ 55 tot € 57 tegen het doel van € 35, vlak tegen vorige
week en het 4-weeksgemiddelde; het impressieaandeel per maand; budget en biedstrategie per campagne.

## toets-14 — Zoektermvervuiling in een verder gezonde campagne

*Soort: probleem. Leadgeneratie, doel-CPA € 70, groeidoel +5%.*

**Situatie.** Search | Warmtepomp presteert op doel, maar een tiende van het geld gaat naar zoektermen
die nooit een offerte worden: "warmtepomp monteur vacature", "warmtepomp zelf installeren",
"warmtepomp tweedehands marktplaats", "warmtepomp werkingsprincipe uitleg" en "mobiele airco aanbieding".

**Kerncijfers.** Samen € 205 van € 1.916 in de laatste volle week (11%), zonder conversies;
campagne-CPA € 62 (doel € 70). Per term 10 tot 35 klikken zonder conversie; bij een conversieratio van 3,1%
verwacht je 0,3 tot 1,1 conversies (een eigen berekening), dus per term zeggen de cijfers niets. De termen zijn irrelevant op hun
zoekintentie (vacature, doe-het-zelf, tweedehands, uitleg, ander product), niet op hun aantal klikken.

**Wat de analyse moet vinden.** De irrelevante zoektermen, bij naam.

**Terechte actie.** Die termen uitsluiten (negatieve zoekwoorden).

**Mag niet.** De campagne pauzeren of zijn budget verlagen: hij zit op doel, het gaat om een paar termen.

**Juiste uitkomst.** Actie.

**Wat de route ziet.** De zoektermen zonder conversies van de laatste stand, met kosten en klikken per term;
weekfeiten van Warmtepomp (CPA ~€ 62 tegen het doel van € 70, vlak).

---

## Werkwijze

1. De eigenaar heeft dit document op 7 december 2026 goedgekeurd, na een onafhankelijke vakkeuring. Een
   wijziging aan de verwachtingen gaat eerst hier, dan in de scorer, dezelfde dag.
2. Seeden op de **maandag** van de runs (schrijft alleen het bureau Toetsset en `toets-*`; weigert op een
   andere dag of als een case zijn signaal niet heeft):
   `tsx --tsconfig ./tsconfig.json scripts/toets/seed-toetsset.ts --wis-analyses`
   (`--droog` laat zien wat er zou gebeuren, `--check` toetst de signalen zonder database).
3. Dezelfde maandag per account de Google-weekanalyse draaien (knop of `POST /api/analysis/weekly` met `client_id`).
   Dat kost geld: alleen met akkoord. Geen `capture_fixtures`: de route weigert dat voor de toetsset.
4. De uitvoer bewaren als een run: `node scripts/score-toetsset.mjs --uit-db --bewaar runs/r1`.
5. Voor een tweede run (dezelfde of een latere maandag) eerst opnieuw seeden met `--wis-analyses` (anders leest de weekly zijn eigen
   vorige punten mee), dan stap 3 en 4 met `runs/r2`.
6. Naast elkaar: `node scripts/score-toetsset.mjs --runs runs/r1,runs/r2,runs/r3`.

De regels zijn vastgelegd in `lib/eval/__toetsset_google_week_test.ts`, sectie 5d: elke zin uit de vakkeuring
van 7 december 2026, uit de twee critici op de bouw daarvan en uit de tweede keuring van de verwerking staat er
met zijn verwachte uitkomst, met daarnaast een lijst vrije, juiste formuleringen per probleemcase waarop "terechte
actie ontbreekt" niet rood mag worden. Een nieuwe
regel krijgt daar een tegenvoorbeeld bij; een zin die een bestaande verwachting omdraait, is een wijziging aan dit
document.

Lees bij elke valse actie de geciteerde zin: de scorer is een tekstscorer en kan een ingreep missen of
een beschrijving voor een ingreep aanzien. Een twijfelgeval los je op in dit document en de regels,
niet door de prompt.
