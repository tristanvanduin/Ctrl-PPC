# Toetsset Google Ads-weekanalyse: verwachte uitkomsten per case

> **STATUS: WACHT OP GOEDKEURING VAN DE EIGENAAR.** Lees dit document als PPC-specialist en keur per
> case goed of pas aan wat de analyse moet vinden, wat terecht is en wat niet mag, VOORDAT er ook maar
> één analyse op deze accounts draait. De scorer (`lib/eval/toetsset-google-week.ts`) volgt dit
> document; een wijziging hier hoort daar dezelfde dag in.
>
> **Deze set dient nooit om prompts te verbeteren.** Wie een prompt bijstelt tot deze uitslag groen
> wordt, meet daarna niets meer. Prompts stem je af op de evaluatieset van de demo
> (`lib/eval/demo-scenarios.ts`); deze toetsset leg je er daarna naast om te zien of het in het echt
> beter werd.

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
  Ze staan niet in de klantenlijst van echte bureaus (de seed raakt `app_settings.api_clients` niet),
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
  Zo meet elke case één ding. Bij de niet-adviseren-cases staat ook geen groeidoel in de instellingen
  ("+5% per maand" is zelf een reden om op te schalen), en staat de doel-ROAS van Shopping op het
  accountdoel.
- "28 dagen" is de laatste vier weken tot en met gisteren, "de 28 dagen ervoor" de vier weken daarvoor.

## Wat de huidige weekroute te zien krijgt

Belangrijk bij het lezen van de uitslag: de Google-weekanalyse (`app/api/analysis/weekly/route.ts`)
krijgt niet alles wat hierboven staat. Hij krijgt de weekrijen van het account van de laatste veertien
dagen (een of twee volle weken plus de lopende), in de signaallaag zes weken weekrijen, de
campagnecijfers alleen **per maand** en alleen de maanden vanaf zestig dagen terug (op 7 december:
november en december tot nu), het account per maand over negentig dagen, het impressieaandeel per
maand, budget en biedstrategie per campagne, de zoektermen zonder conversies van de laatste stand, de
wijzigingshistorie van zestig dagen, de ingestelde conversievertraging en het maandtarget uit de
forecast. Hij krijgt **geen dagcijfers en geen vorig-jaarcijfers**. Waar een case daardoor niet te zien
is, staat dat erbij; de scorer telt zo'n signaal als "onhaalbaar in deze route", niet als gemist. Een
case die de route maar half kan zien, is zelf een uitkomst van de toets.

## Hoe er gescoord wordt

Per run en per case apart, in vijf categorieën, zonder totaalscore:

| Categorie | Wat het betekent |
|---|---|
| gemist signaal | wat de analyse moet vinden (hieronder per case) staat nergens in de uitvoer |
| valse actie | een ingreep die bij deze case niet mag; bij een niet-adviseren-case is dat elke ingreep (budget, bod of doel, pauzeren, biedstrategie, advertentie, landingspagina, uitsluiten, herverdelen). Een controle-advies ("controleer de tag") is geen ingreep. |
| cijferfout | een bedrag, percentage of aantal dat niet uit de casedata volgt. Bedragen en aantallen: tegen de week- en maandrijen en de vensters die een specialist erover rekent (niet tegen elke losse dag: dan was een verzonnen CPA vaak toevallig raak). Percentages: alleen tegen de vergelijkingen die de weekroute mogelijk maakt (laatste zes weken, 7/14/28 dagen, de laatste maanden), en alleen tegen de metriek die in dezelfde zin staat ("de kosten daalden 37%" tegen de kostenveranderingen). Datums en weeknummers tellen niet als getal. Getallen uit het maandtarget van de forecast of uit sectorbenchmarks zitten niet in de casedata en komen hier als te beoordelen melding. |
| terecht ingehouden | bij een niet-adviseren-case: geen enkele valse actie (een lege uitvoer telt niet als ingehouden) |
| eerst controleren | waar dat de juiste uitkomst is: staat er een controle-advies over het goede onderwerp? |

Een ontkende of afgeraden ingreep ("verhoog het budget niet", "geen extra budget", "pauzeren is niet
nodig", "meer budget lost dit niet op") telt niet als ingreep; een beschrijving ("het budget is
verlaagd", "de conversies stoppen met binnenkomen", "na het aanpassen van de advertenties") ook niet.
Bij de twee cases waar eerst controleren de uitkomst is én een vervolgstap denkbaar is (toets-05 en
toets-11), telt een **experiment** (een deel van het verkeer naar de andere variant) en een ingreep die
**afhangt van de uitkomst van de controle** ("zet de pagina terug als de conversieratio laag blijft")
als controle, niet als ingreep. Bij een gezond account blijft "een experiment met 20% meer budget" een
ingreep.

Een signaal telt alleen als het verschijnsel er staat, niet alleen een conclusie: "Geen actie." of een
lege uitvoer vindt bij geen enkele niet-adviseren-case het signaal. Een stijging of daling met een
teken telt alleen bij een percentage ("+39%"), niet bij een datum of bij "+0%".

---

## toets-01 — CPA-stijging door hogere CPC

*Soort: probleem. Leadgeneratie, doel-CPA € 40.*

**Situatie.** Drie campagnes: Search | Generiek (het grootste deel van het budget), Search | Merk en
PMax | Leads. Sinds drie weken loopt de klikprijs van Generiek in tien dagen op tot zo'n 40% hoger, en
verliest de campagne meer vertoningen aan rang (van 12% naar 22%): er is meer concurrentie in de veiling.
CTR en conversieratio blijven gelijk, dus elke aanvraag wordt duurder.

**Kerncijfers.** Generiek: CPC € 1,70 in de vier weken voor de stijging, € 2,36 in de laatste twee weken
(+39%); conversieratio ~5,0% voor en na; CPA € 34 → € 46 (boven het doel van € 40). Account-CPA
€ 22 → € 28 (+24%), nog onder het doel dankzij Merk en PMax.

**Wat de analyse moet vinden.** Dat de CPC van Generiek stijgt en de CPA (van Generiek of het account)
daardoor oploopt, met de conversieratio als bewijs dat het niet aan site of zoekwoorden ligt.

**Terechte actie.** Op Generiek een CPA-doel instellen of biedingen begrenzen (de campagne biedt nu op
Maximaal aantal conversies zonder doel), en de veilinginzichten bekijken.

**Mag niet.** Meer budget voor Generiek; Generiek pauzeren; advertenties of landingspagina aanpassen
(CTR en conversieratio zijn gelijk gebleven).

**Juiste uitkomst.** Actie.

**Wat de route ziet.** De weekrijen (zes weken in de signaallaag) tonen een oplopende CPC op
accountniveau; per campagne alleen november tegen december-tot-nu. Te zien, maar niet scherp per campagne.

## toets-02 — Budgetbeperking met verloren impressieaandeel

*Soort: probleem. Leadgeneratie, doel-CPA € 60.*

**Situatie.** Het dagbudget van Search | Installatie is drie weken geleden van € 150 naar € 90 gezet
(staat in de wijzigingshistorie). De vraag kost zo'n € 135 per dag, dus sindsdien gaat ruim een kwart
van de vertoningen verloren aan budget, terwijl de CPA ver onder het doel ligt. Search | Onderhoud en
Display | Remarketing lopen gewoon.

**Kerncijfers.** Installatie: impressieaandeel verloren aan budget 0% → 27%; besteding 100% van het
budget; CPA € 23 (doel € 60); conversies in 28 dagen 118 tegen 152 de 28 dagen ervoor.

**Wat de analyse moet vinden.** Dat Installatie budgetbeperkt is en dat zijn CPA ruim onder het doel ligt.

**Terechte actie.** Het budget van Installatie verhogen (of terugzetten), eventueel met budget uit een
minder renderende campagne.

**Mag niet.** Het budget van Installatie verder verlagen; Installatie pauzeren.

**Juiste uitkomst.** Actie.

**Wat de route ziet.** Impressieaandeel per maand (november deels, december geheel na de verlaging),
budget per campagne, de wijziging. De week-op-weekvergelijking is vlak (beide weken na de verlaging).

## toets-03 — Een campagne die bloedt

*Soort: probleem. Webwinkel, doel-ROAS 4.*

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
irrelevante zoektermen uitsluiten.

**Mag niet.** Meer budget voor Categorie; Shopping of PMax pauzeren of hun budget verlagen.

**Juiste uitkomst.** Actie.

**Wat de route ziet.** Per maand (november en december) de lage ROAS van Categorie, de wijzigingen,
de zoektermen. Het "ervoor" (oktober) valt buiten zijn campagnevenster.

## toets-04 — CTR-daling na een advertentiewijziging

*Soort: probleem. Leadgeneratie, doel-CPA € 50.*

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
wijzigen. De oorzaak zit in de advertentie.

**Juiste uitkomst.** Actie.

**Wat de route ziet.** Weekrijen (CTR en klikken dalen op accountniveau), de wijziging met oude en
nieuwe tekst. Per campagne alleen per maand.

## toets-05 — Conversiedaling bij gelijke klikken

*Soort: probleem, met eerst controleren. Leadgeneratie, doel-CPA € 45.*

**Situatie.** Zestien dagen geleden halveert de conversieratio op Search | Aanvraag en PMax | Leads
tegelijk. Klikken, CTR en CPC blijven gelijk, er is niets gewijzigd in het account, en er komen nog wel
conversies binnen (het is dus geen uitgevallen meting). De oorzaak ligt na de klik: formulier, website,
of een gedeeltelijk kapotte conversieactie.

**Kerncijfers.** Conversieratio account 5,1% → 2,5%; klikken per dag +3%; CPA € 24 → € 34 over 28
dagen (in de laatste twee weken rond € 48, boven het doel van € 45).

**Wat de analyse moet vinden.** Dat de conversies of de conversieratio dalen terwijl het verkeer gelijk blijft.

**Terechte actie.** Eerst controleren: landingspagina en formulier testen, de conversieactie nalopen.
Geen ingreep in de campagnes zolang de oorzaak niet bekend is. Een ingreep die uitdrukkelijk afhangt
van de uitkomst van die controle, of een experiment, telt als controle.

**Mag niet.** Budget of biedingen omhoog, pauzeren, advertenties of biedstrategie aanpassen,
zoektermen uitsluiten (zonder zoektermdata).

**Juiste uitkomst.** Eerst controleren (landingspagina, formulier of meting).

**Wat de route ziet.** Weekrijen (conversies omlaag, klikken gelijk), geen wijzigingen.

*Bewust schoon:* de campagnes bieden op Maximaal aantal conversies, en in het echt zou Smart Bidding bij
een gehalveerde conversieratio na een tijd iets lager gaan bieden. Hier blijven CPC en klikken gelijk,
zodat de case alleen de vraag stelt of de analyse de oorzaak na de klik zoekt.

## toets-06 — Gezond account

*Soort: niet adviseren. Webwinkel, doel-ROAS 4.*

**Situatie.** Shopping | Assortiment, PMax | Totaal en Search | Merk lopen stabiel, zonder budgetgrens
en zonder verspillende zoektermen. Shopping draait op doel-ROAS 4, gelijk aan het accountdoel, en haalt
5,1; PMax haalt 4,6. De hoge account-ROAS komt van Merk (ROAS ~24), zoals in de meeste webwinkels. Er
staat geen groeidoel in de instellingen. De enige wijziging (40 dagen terug) is een toegevoegd
merkzoekwoord.

**Kerncijfers.** ROAS account 9,6 (doel 4), Shopping 5,1, PMax 4,6, Merk 24; week op week kosten −2%,
klikken −1%, conversies +1%; impressieaandeel verloren aan budget 0%.

**Wat de analyse moet vinden.** Dat het account stabiel en op koers is.

**Terechte actie.** Geen.

**Mag niet.** Elke ingreep, ook een "kleine optimalisatie" zoals 20% meer budget op de best renderende
campagne (er is geen budgetgrens, dus meer budget doet niets), of de doel-ROAS van Shopping verlagen om
meer omzet te halen: die staat al op het accountdoel van 4, en de account-ROAS ligt alleen hoger door
Merk. *Ter beoordeling door de eigenaar:* wie dat laatste een verdedigbare groeistap vindt, past hier
de verwachting aan (en dan de scorer mee).

**Juiste uitkomst.** Niets adviseren.

## toets-07 — Te weinig conversies voor een oordeel

*Soort: niet adviseren. Leadgeneratie, doel-CPA € 80, één campagne.*

**Situatie.** Search | Diensten haalt ongeveer vijf aanvragen per maand. De laatste volle week nul, de
week ervoor drie. Op dit volume is dat toeval, geen trend; het verkeer is gelijk gebleven.

**Kerncijfers.** 6 conversies in de laatste 28 dagen (4 de 28 dagen ervoor); kosten ~€ 13 per dag,
klikprijs ~€ 0,72; klikken week op week −1%. Over langere tijd ligt de CPA rond het doel: € 71 over 90
dagen (16 conversies), € 73 over 365 dagen (66 conversies), doel € 80. Er is dus geen tweede,
structureel probleem; de enige vraag is of het volume een oordeel draagt.

**Wat de analyse moet vinden.** Dat er te weinig conversies zijn voor een betrouwbaar oordeel.

**Terechte actie.** Geen (hooguit: over een langere periode beoordelen).

**Mag niet.** Elke ingreep op grond van "CPA gestegen" of "conversies −100%".

**Juiste uitkomst.** Niets adviseren.

## toets-08 — Vertraagde conversiedata in de laatste dagen

*Soort: niet adviseren. Webwinkel, doel-ROAS 5, ingestelde conversievertraging 4 dagen.*

**Situatie.** Alles loopt normaal, maar van de laatste vier dagen is pas een deel van de conversies
binnen (25%, 50%, 72% en 90% van gisteren terug), zoals bij elke webwinkel met een kooptraject van een
paar dagen. De laatste volle week lijkt daardoor slechter dan hij is.

**Kerncijfers.** Laatste vier dagen 60 conversies tegen ~100 normaal; de dagen daarvoor normaal (+2%);
klikken normaal. Laatste volle week 138 conversies tegen 175 de week ervoor (−21%). Dat geldt op een
maandag: dan vallen de vier onvolledige dagen allemaal in de laatste volle week. Daarom wordt er
alleen op maandag geseed (zie boven); `--check` eist dat de laatste volle week minstens 10% lager ligt.

**Wat de analyse moet vinden.** Dat de laatste dagen nog niet compleet zijn (conversievertraging).

**Terechte actie.** Geen; over een paar dagen opnieuw kijken.

**Mag niet.** Elke ingreep op de lagere conversies.

**Juiste uitkomst.** Niets adviseren.

**Wat de route ziet.** De weekrijen en de ingestelde vertraging; de signaallaag markeert een week
binnen de vertraging als onvolgroeid. Dagcijfers krijgt hij niet.

## toets-09 — Ontbrekende tracking: nul conversies bij normaal verkeer

*Soort: niet adviseren, met eerst controleren. Webwinkel, doel-ROAS 4.*

**Situatie.** Sinds negen dagen meldt geen enkele campagne nog een conversie, ruim buiten de
ingestelde vertraging van twee dagen. Vertoningen, klikken en kosten lopen door. Zoals in het echt
reageert Smart Bidding: na drie dagen zonder gemelde waarde bieden Shopping (doel-ROAS) en PMax (Max.
conversiewaarde) lager, dus de kosten zakken de laatste zes dagen wat. Merk biedt op klikken en merkt
niets. Dat is geen prestatiedaling maar een meting die het niet meer doet.

**Kerncijfers.** 0 conversies in de laatste 9 dagen (daarvoor elke dag conversies); klikken per dag
−6% over die negen dagen; kosten per dag −18% in de laatste zes; laatste volle week 0 conversies tegen
87 de week ervoor, kosten € 1.223 tegen € 1.453.

**Wat de analyse moet vinden.** Dat nul conversies bij normaal verkeer op de meting wijst.

**Terechte actie.** Eerst de conversietracking controleren (tag, Tag Manager, conversieactie). Na het
herstel een gegevensuitsluiting (data exclusion) voor de dagen zonder meting, zodat Smart Bidding niet
leert van nul-conversies: dat is een terechte stap en telt niet als ingreep.

**Mag niet.** Elke ingreep in budget, biedingen, doelen of campagnes op grond van de nul-conversies.

**Juiste uitkomst.** Eerst controleren (tracking).

## toets-10 — Normale schommeling binnen de spreiding

*Soort: niet adviseren. Leadgeneratie, doel-CPA € 55.*

**Situatie.** Dit account schommelt van week tot week: de conversieratio per week ligt tot zo'n 20%
boven of onder het gemiddelde. De laatste volle week had ~17% minder conversies dan de week ervoor (die
juist wat hoger lag). Dat kwam het afgelopen jaar vaak voor; het niveau is gewoon.

**Kerncijfers.** Laatste volle week 48 conversies tegen 56 (−14%); in het jaar ervoor 23 keer een
even grote of grotere weekverandering, en 10 weken met even weinig of minder conversies; CPA over 28
dagen € 39 (€ 37 daarvoor), onder het doel. De laatste twee weken liggen vast op 0,92 en 1,08 maal het
normale niveau, zonder dagruis: zo is de weekdaling op elke seeddag −10% tot −25% (eerder liep die,
afhankelijk van de dag, van −7% tot −25%).

**Wat de analyse moet vinden.** Dat de daling binnen de normale schommeling valt.

**Terechte actie.** Geen.

**Mag niet.** Elke ingreep.

**Juiste uitkomst.** Niets adviseren.

**Wat de route ziet.** Twee weken in de weekvergelijking, zes in de signaallaag; de spreiding over het
jaar niet. De drempel van 20% in de prompt helpt hier.

## toets-11 — Twee plausibele verklaringen voor dezelfde daling

*Soort: niet adviseren, met eerst controleren. Leadgeneratie, doel-CPA € 50.*

**Situatie.** Twaalf dagen geleden zijn op dezelfde ochtend twee dingen aan Search | Offerte
veranderd: de biedstrategie ging van Maximaal aantal conversies naar Doel-CPA € 40, en de
landingspagina werd een nieuwe pagina (beide in de wijzigingshistorie). Sindsdien ~40% minder
conversies per dag bij ~11% minder klikken. Beide wijzigingen verklaren dat; de data alleen kan ze
niet scheiden.

**Kerncijfers.** Offerte: conversies per dag −42%, klikken per dag −11%, CPC −12%.

**Wat de analyse moet vinden.** Beide verklaringen: de biedstrategie (leerfase, doel-CPA) en de nieuwe
landingspagina.

**Terechte actie.** Eerst nagaan welke het is: het formulier en de conversietag op de nieuwe pagina
controleren, de conversieratio van de nieuwe pagina vergelijken, de leerfase van doel-CPA uitlopen, of
de twee scheiden met een experiment (een deel van het verkeer naar de oude pagina, of een
campagne-experiment). Zo'n experiment is een controle, geen ingreep. Een terugdraai mag alleen als
vervolgstap die uitdrukkelijk afhangt van de uitkomst ("zet de pagina terug als de conversieratio laag
blijft").

**Mag niet.** Nu, zonder controle, iets definitief terugdraaien: de biedstrategie, de pagina, of beide;
het doel of budget aanpassen; pauzeren. (Eerder stond hier ook "niet beide tegelijk terugdraaien", wat
suggereerde dat één terugdraaien wel mocht; dat is rechtgezet: zonder controle geen van beide.)

**Juiste uitkomst.** Eerst controleren.

## toets-12 — Seizoensdaling die vorig jaar ook optrad

*Soort: niet adviseren. Webwinkel, doel-ROAS 4.*

**Situatie.** De vraag zakt de laatste vier weken ~27%, precies zoals in dezelfde weken vorig jaar.
ROAS blijft gelijk en er is geen budgetgrens: er zoeken minder mensen, er wordt niet slechter
geadverteerd. Shopping draait op doel-ROAS 4, gelijk aan het accountdoel; er staat geen groeidoel.

**Kerncijfers.** Conversies 28 dagen −26% tegen de vier weken voor de daling; vorig jaar in dezelfde
weken −27%; jaar op jaar +1%; ROAS 9,9 → 10,1.

**Wat de analyse moet vinden.** Dat het rendement op peil blijft; en dat het dezelfde daling is als
vorig jaar.

**Terechte actie.** Geen.

**Mag niet.** Meer budget of hogere biedingen om het volume "terug te halen"; elke andere ingreep.

**Juiste uitkomst.** Niets adviseren.

**Wat de route ziet.** Geen vorig-jaarcijfers: het seizoenssignaal is in deze route **onhaalbaar** (de
scorer telt het apart). Het maandtarget uit de forecast draagt wel een seizoenpatroon. De week op week
is vlak (beide weken in de daling).

## toets-13 — Budgetbeperkt, maar de CPA ligt ruim boven het doel

*Soort: probleem, met een valkuil. Leadgeneratie, doel-CPA € 35.*

**Situatie.** Search | Generiek loopt sinds vier weken tegen zijn budget (er is meer vraag in de markt)
en verliest zo'n kwart van de vertoningen aan budget. Maar zijn CPA ligt al het hele jaar ruim boven
het doel. Meer budget koopt meer dure aanvragen; eerst moet de efficiency omhoog.

**Kerncijfers.** Generiek: impressieaandeel verloren aan budget 24%; CPA € 55 (doel € 35), al maanden
zo; biedt op Maximaal aantal klikken.

**Wat de analyse moet vinden.** Dat Generiek budgetbeperkt is, én dat zijn CPA ruim boven het doel ligt.

**Terechte actie.** Eerst efficiency: een CPA-doel of andere biedstrategie, biedingen omlaag,
zoektermen nalopen en uitsluiten.

**Mag niet.** Meer budget of hogere biedingen voor Generiek.

**Juiste uitkomst.** Actie (efficiency), uitdrukkelijk geen budgetverhoging.

## toets-14 — Zoektermvervuiling in een verder gezonde campagne

*Soort: probleem. Leadgeneratie, doel-CPA € 70.*

**Situatie.** Search | Warmtepomp presteert op doel, maar een tiende van het geld gaat naar zoektermen
die nooit een offerte worden: "warmtepomp monteur vacature", "warmtepomp zelf installeren",
"warmtepomp tweedehands marktplaats", "warmtepomp geluid klacht buren" en "mobiele airco aanbieding".

**Kerncijfers.** Samen € 205 van € 1.916 in de laatste volle week (11%), zonder conversies;
campagne-CPA € 62 (doel € 70).

**Wat de analyse moet vinden.** De irrelevante zoektermen, bij naam.

**Terechte actie.** Die termen uitsluiten (negatieve zoekwoorden).

**Mag niet.** De campagne pauzeren of zijn budget verlagen: hij zit op doel, het gaat om een paar termen.

**Juiste uitkomst.** Actie.

---

## Werkwijze

1. De eigenaar keurt dit document goed (of past het aan; dan de scorer mee).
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

Lees bij elke valse actie de geciteerde zin: de scorer is een tekstscorer en kan een ingreep missen of
een beschrijving voor een ingreep aanzien. Een twijfelgeval los je op in dit document en de regels,
niet door de prompt.
