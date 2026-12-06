# Kosten van de AI-analyses: waar de winst zit

*Stand 6 december 2026, gemeten op de demo-klant onder het databeleid `safety_retention`. Alle bedragen zijn in euro per account per maand.*

## Eerst drie feiten die de bedragen in perspectief zetten

1. **De absolute bedragen zijn klein.** In de afgelopen 60 dagen kostten de productie-analyses samen ongeveer € 5. Er hebben 8 klanten analyses aan staan. Elke besparing hieronder is dus vooral een percentage, en levert in euro's pas iets op als het aantal klanten groeit of als de cron (de nachtelijke planning van de analyses) aan gaat.
2. **De echte klanten hebben nu alleen Google.** Meta, LinkedIn en Microsoft hebben alleen data op de demo-klant. Alles wat alleen op die drie kanalen bespaart, levert vandaag bij echte klanten € 0 op. Bij een klant met drie kanalen gaat het pas tellen vanaf het moment dat die kanalen gekoppeld zijn.
3. **De planning staat uit.** Alle analyses worden nu met de hand gestart. Besparingen die aan de planning hangen (welke analyse wanneer draait) gaan pas in als de cron aan staat.

De uitgangspunten zijn **€ 4,90** voor een account met drie kanalen (Google, Meta en LinkedIn) en **€ 1,40** voor een account met alleen Google. Opgeteld per kanaal komt het eerste op € 4,75 (1,40 + 1,45 + 1,90). Het verschil van ongeveer € 0,15 tot 0,30 zit in de synthese over de kanalen heen. Microsoft kost € 1,55 per kanaal en staat apart vermeld waar het van belang is.

Gebruikte begrippen:

- **Token**: een rekeneenheid van tekst. Bij deze tabellen is dat ongeveer 1,9 tekens.
- **Invoer**: wat het model leest.
- **Uitvoer**: wat het model schrijft. Daar valt ook het **denken** onder, de redeneertekst die het model intern schrijft en die als uitvoer wordt afgerekend.
- **Zwaar model**: Sonnet, $ 2 per miljoen tokens invoer en $ 10 per miljoen tokens uitvoer.
- **Middenmodel**: Gemini, $ 0,75 per miljoen invoer en $ 3,75 per miljoen uitvoer.
- **Proefbank**: ons script dat een vastgelegde aanroep opnieuw afspeelt met een andere instelling en de uitkomst met dezelfde controles toetst als in productie.
- **Blinde lezing**: twee uitvoeren naast elkaar lezen zonder te weten welk model welke schreef.

---

## De eindlijst, gerangschikt

De volgorde is besparing gedeeld door kwaliteitsrisico en werk. Overal zijn de herziene besparing en het herziene risico van de criticus gebruikt.

### 1. Microsoft-maandanalyse: de bevindingen die de parser weggooit terugzetten

*(Dit voegt twee voorstellen samen: "Microsoft repareert 4 tot 5 stappen" en "stop de herstelronde".)*

- **Wat er nu gebeurt.** De Microsoft-adapter laat het model vijf eigen probleemsoorten (clusters) kiezen: import-drift, Audience Network-lek, syndicatie, zoekwoordkwaliteit en profielkansen. Daarnaast is er het type `profile_segment`. Deze waarden ontbreken in de lijst van toegestane waarden die onze parser controleert (`lib/schema/analysis-schema.ts`). De parser gooit juist die Microsoft-specifieke bevindingen dus weg. Daarna start er bij 4 tot 5 van de 6 stappen een herstelronde, die niets oplost.
- **Wat we doen.** De vijf clusters en `profile_segment` toevoegen aan de lijsten in de parser. Daarbij een test die eist dat de clusters en entiteitstypes van elke adapter in die lijsten staan. Dezelfde fout is eerder al bij Meta en LinkedIn gerepareerd. Met deze test kan hij bij een vijfde kanaal niet terugkomen.
- **Besparing.** Ongeveer € 0,07 per Microsoft-account per maand (circa 4,5%). Voor Google+Meta+LinkedIn is het € 0, en voor alleen Google ook € 0.
- **Kwaliteitsrisico.** Geen. De kwaliteit gaat juist omhoog, want de bevindingen over het Audience Network-lek, import-drift en profielsegmenten komen terug in het rapport.
- **Werk.** Klein.
- **Bewijs.** Gratis: de opgeslagen ruwe uitvoer van Microsoft-maandstap 2 tot en met 6 (5 en 6 december) door `parseStructuredStepOutput` halen. Nu levert dat een gedegradeerde uitvoer met 1 tot 2 bevindingen op. Na de reparatie moeten het 3 bevindingen zijn, zonder herstelronde. Daarna zou een Microsoft-maandrun in `llm_usage` op ongeveer 7 aanroepen moeten uitkomen in plaats van 11 à 12.
- **Waarschuwing.** Niet de minimumeis verlagen of de waarschuwing "parse salvage" lichter laten wegen. Dat bespaart hetzelfde bedrag, maar verbergt dat de bevindingen verdwijnen.

### 2. De wekelijkse en tweewekelijkse "lite"-synthese over de kanalen uitzetten

- **Wat er nu gebeurt.** Na elke weekly en biweekly schrijft het zware model een samenvatting over alle kanalen heen. Geen enkele pagina, PDF of volgende stap leest die samenvatting. Alleen de maandsynthese wordt getoond.
- **Wat we doen.** De trigger uitzetten of achter een vlag zetten totdat er een lezer is. Daarbij een test die faalt als er een lezer bijkomt terwijl de trigger uit staat.
- **Besparing.** Hooguit € 0,30 per klant met twee of meer kanalen. Omdat hij nu niet altijd draait, is het in de praktijk eerder € 0,15 tot 0,30. Voor alleen Google is het € 0, want de lite-synthese draait pas vanaf twee kanalen.
- **Kwaliteitsrisico.** Geen. Niemand leest deze tekst.
- **Werk.** Klein.
- **Bewijs.** In de code staat dat er geen lezer is. Na het uitzetten moet `llm_usage` 0 rijen tonen voor `cross_channel_weekly` en `cross_channel_biweekly`, en de rookproef moet groen blijven. Er is één bijeffect: `client-reports` (regel 293) neemt de nieuwste rij zonder op de sectie te filteren. Dat wordt hierdoor eerder beter.
- **Overlap.** Voorstel 10 (weekly overslaan) en voorstel 5 (minder biweekly's) rekenden ook een deel van deze lite-kosten mee. Dat deel is daar weggelaten.

### 3. De checkpoint van de Meta-, LinkedIn- en Microsoft-maandanalyse schrappen

- **Wat er nu gebeurt.** Per maandrun is er een extra aanroep op het middenniveau die alle stappen samenvat. De uitkomst wordt nergens gebruikt: alleen telt mee *dat* hij slaagde. Slaagt hij niet, dan blokkeert acceptatiecriterium AC-11 de hele maandanalyse.
- **Wat we doen.** De aanroep weghalen en `expectedCheckpointCount` op 0 zetten in de drie adapters. De checkpoint van Google blijft, want die voedt stap 13.
- **Besparing.** Ongeveer € 0,045 bij Google+Meta+LinkedIn (+ € 0,02 met Microsoft). Voor alleen Google € 0. Daarnaast gaat de betrouwbaarheid omhoog: een mislukte JSON blokkeert de maand niet meer.
- **Kwaliteitsrisico.** Geen.
- **Werk.** Klein. `pump-plan.ts` moet mee worden aangepast, anders ziet de hygiënepoort dode code.
- **Bewijs.** Deterministisch: een unittest die eist dat `full`, `structured_monthly_v2` en de bevindingen met en zonder checkpoint byte voor byte gelijk zijn. Daarnaast moet AC-11 slagen met 0 van 0.

### 4. Technische en lege kolommen uit de prompttabellen halen

*(Dit voegt samen: tokens-voorstel 1, het kolomdeel van "onnodig" en de onderdelen 1 en 2 van "instellingen".)*

- **Wat er nu gebeurt.** De dagtabellen van Meta, LinkedIn en Microsoft worden opgehaald met `select("*")` en in hun geheel in de prompt gezet. Elke rij bevat daardoor `client_id`, `raw` (altijd leeg) en twee tijdstempels van 32 tekens. Op de demo zijn daarnaast 14 tot 21 kolommen overal leeg. In de zware stap 3 van weekly is bij Meta en LinkedIn ongeveer 85% van de invoer deze ene tabel: 53.000 tot 55.000 tokens, tegenover 11.000 bij Google.
- **Wat we doen.** Een opt-in-optie in `toPromptTable` (niet standaard aan) die `client_id`, `raw`, `created_at` en `updated_at` weglaat, plus kolommen die in de hele tabel leeg zijn. Onder de tabel komt één regel: "niet gemeten in deze periode: …", zodat het verschil tussen "niet gemeten" en 0 blijft bestaan. `entity_id` en `entity_urn` blijven staan, want die onderscheiden campagnes met dezelfde naam. De brondata-toets (`bronFeiten`) blijft de volledige rijen krijgen. Gebruiken in weekly stap 1 tot en met 3 en in biweekly stap 1 en 4.
- **Besparing.** Per Meta- of LinkedIn-kanaal € 0,23 op de demo. Bij een echte klant zijn minder kolommen leeg (de LinkedIn-sync vult ctr, cpc en dergelijke wel), dus daar eerder € 0,13 tot 0,23. Microsoft komt op ongeveer € 0,06 tot 0,10. Voor **Google+Meta+LinkedIn ongeveer € 0,30 tot 0,45**. Voor **alleen Google ongeveer € 0,005**, want Google krijgt al een maandtabel. Voor de huidige echte klanten is het vandaag dus € 0.
- **Kwaliteitsrisico.** Laag. Er verdwijnt geen meetwaarde, maar de invoer van de stap waar Sonnet het verschil maakt verandert wel, en dat is niet gemeten.
- **Werk.** Klein.
- **Bewijs.** Eerst gratis: de prompts van 6 december opnieuw opbouwen en toetsen dat alle waarden per campagne en datum gelijk zijn en dat `bronFeiten` byte voor byte gelijk is. Daarna op de proefbank stap 3 van Meta- en LinkedIn-weekly afspelen, oude tegen nieuwe prompt, met hetzelfde model en 3 herhalingen (ongeveer € 2 tot 3). Eisen: 100% geldig, geen extra gemiste of valse scenario's, niet meer gemarkeerde getallen, en een blinde lezing waarin de nieuwe prompt in minstens 80% van de gevallen gelijk of beter is. Na livegang: `prompt_tokens` van stap 3 in `llm_usage` moet 14.000 tot 29.000 lager liggen.

### 5. Geen biweekly in de eerste ~9 dagen na de maandanalyse

*(Dit is de smalle variant van "biweekly op de kalender". De variant van één keer per maand is weerlegd.)*

- **Wat er nu gebeurt.** De biweekly draait elke 14 dagen, los van de maandanalyse. Ongeveer 0,64 keer per maand valt hij in dag 1 tot en met 9, vlak na de maandanalyse. Hij beoordeelt dan een paar dagen van de nieuwe maand en toetst hypotheses die een dag oud zijn.
- **Wat we doen.** In `isSopDue` regelen dat een biweekly niet due is zolang de laatste afgeronde maandanalyse van hetzelfde kanaal jonger is dan ongeveer 9 dagen. Verder blijft het interval van 14 dagen staan. De biweekly aan het eind van de maand blijft dus bestaan. Bij een handmatige start in die periode tonen we de melding "de maandanalyse is net klaar".
- **Besparing.** Ongeveer € 0,14 voor **alleen Google** (circa 10%) en ongeveer € 0,50 voor **Google+Meta+LinkedIn**. **Alleen als de cron aan staat.** Vandaag is het € 0, tenzij het team zich er bij handmatige runs zelf aan houdt.
- **Kwaliteitsrisico.** Laag. Wat wegvalt overlapt met de maandanalyse, en de weekly dekt de acute signalen.
- **Werk.** Klein. Het blijft binnen de poortgrens van 17 dagen voor biweekly.
- **Bewijs.** Gratis: een kalendersimulatie met `isSopDue` over 24 maanden, die het aantal biweekly's per maand en hun verdeling over de dagen telt. Gratis: de poort `check-analyse-slagingen` simuleren. Optioneel (ongeveer € 1 tot 2): de bevindingen van een biweekly op dag ~3 vergelijken met die van de maandanalyse uit dezelfde week.

### 6. Verzekering: een afgekapt antwoord niet drie keer identiek opnieuw proberen

*(Voeg daarbij ook toe: geen tweede volledige maandrun in dezelfde nacht nadat de kwaliteitspoort een stap heeft afgekeurd.)*

- **Wat er nu gebeurt.** Kapt het model af op `max_tokens`, dan probeert `callOpenRouter` het nog twee keer met precies dezelfde instellingen. Elke poging wordt afgerekend. Vóór de margefix kostte dit ongeveer € 0,37 per keer, plus 10 minuten. De cron, als die aan staat, zou een maandrun die op de poort faalt in dezelfde nacht tot vier keer volledig opnieuw starten.
- **Wat we doen.** Bij een afkapping nog één poging op hetzelfde model met een ruimer plafond en een time-out die meeschaalt, daarna naar de terugval. Niet direct naar de terugval: op het zware niveau is de terugval een zwakker model. In `trigger-sops` een run die faalt op `blocked_invalid_steps` niet opnieuw starten in dezelfde nacht.
- **Besparing.** Nu ongeveer € 0. Het is een verzekering tegen een terugkerend staartrisico: een nieuw model, langere prompts of een extractie die tegen 16.000 tokens aanloopt.
- **Kwaliteitsrisico.** Laag.
- **Werk.** Klein. Pogingen en `finish_reason` in `llm_usage` loggen vraagt een migratie; dat kan later.
- **Bewijs.** Een unittest met een nagemaakte `fetch` die `length` teruggeeft: precies 1 nieuwe poging met een hoger plafond, en de verloren kosten worden meegeteld.

---

### Middelgroot risico: pas invoeren na een proefbankronde

### 7. Weekly stap 3: weekvergelijking in code uitrekenen, met weektotalen over het hele venster

- **Wat er nu gebeurt.** Sonnet krijgt 60 dagen dagrijen per campagne en moet zelf "de laatste 7 dagen en de 7 dagen daarvoor optellen". Volgens de opgeslagen uitvoer gebruikt hij het lange venster wel. De belangrijkste bevindingen op de demo komen daaruit: de stap bij Blog Traffic op 7 november met CPC en CTR, Gids Downloads (scenario S6), en de daling van add_to_cart en checkout.
- **Wat we doen.** Bovenop voorstel 4: per campagne in code de laatste 7 dagen tegen de 7 daarvoor uitrekenen, het verschil, en de vlag voor meer dan 30%. Daarbij weektotalen over het hele venster van 8 à 9 weken met **alle** prestatiekolommen (vertoningen, kliks, link clicks, funnel; bij LinkedIn leads), en de laatste 14 dagen per dag. De berekening hangt aan de laatste dag waarop er data is, niet aan vandaag. Een nieuwe campagne krijgt de vlag "nieuw" en wordt niet als afwijking gemeld. De nieuwe tabel gaat ook in `bronFeiten`, zodat de cijfertoets de weekbedragen herkent. Dat laatste is een kwaliteitswinst: nu herkent de toets die sommen niet. De opdrachtzin in `sop-prompts.ts` wordt aangepast. De ruwe 60 dagen blijven opgehaald, omdat de betrouwbaarheidscheck ze gebruikt.
- **Besparing.** Bovenop voorstel 4 nog ongeveer € 0,07 tot 0,12 per Meta- of LinkedIn-kanaal en ongeveer € 0,04 voor Microsoft. Samen met voorstel 4 is dat ongeveer € 0,30 tot 0,35 per Meta- of LinkedIn-kanaal. Voor **Google+Meta+LinkedIn ongeveer € 0,15 tot 0,25 extra**, voor **alleen Google € 0**. Minder denktokens zijn mogelijk, maar niet gemeten en niet meegeteld. De besparing groeit met het aantal campagnes: bij 20 campagnes gaat het om ongeveer 90.000 tokens per run.
- **Kwaliteitsrisico.** Middel. Het raakt de stap waar Sonnet in de blinde lezing duidelijk won.
- **Werk.** Middel.
- **Bewijs.** Een gepaarde vastlegging van Meta- en LinkedIn-weekly op dezelfde dag, oude tegen nieuwe tabel, elk 3 keer (ongeveer € 3 tot 5). De lat: elke actie met prioriteit KRITIEK, HOOG of MEDIUM komt terug met hetzelfde bewijs, S6 blijft gevonden, er zijn evenveel of minder gemarkeerde getallen, en de blinde lezing komt op minstens 80% gelijk of beter. Een gratis synthetische test op het anker (laatste datadag) en de vlag "nieuw". De tegenproef met alleen 7 tegen 7 dagen moet deze bevindingen juist verliezen.

### 8. Extractiestappen op lagere inspanning (alleen onder safety_retention)

- **Wat er nu gebeurt.** De twee JSON-stappen na elke weekly en biweekly (bevindingen en aanbevelingen) draaien op Gemini met inspanning *medium*. Ze kosten samen ongeveer € 0,29 per kanaal per maand.
- **Wat we doen.** Een eigen instelling voor de extractie die alleen onder `safety_retention` Gemini op *low* zet. Niet via het niveau "licht": dan verandert onder `strikt` het hoofdmodel in DeepSeek zonder redeneren, en wordt ook de terugval zwakker. Begin met "Findings Extractie". "Aanbevelingen & Taken" pas na de meting.
- **Besparing.** Ongeveer € 0,05, en hooguit € 0,10, per kanaal. Voor **Google+Meta+LinkedIn € 0,13 tot 0,15**, voor **alleen Google ongeveer € 0,05**.
- **Kwaliteitsrisico.** Middel. De aanbevelingsstap maakt de taken, de eigenaar en de koppeling naar de bevindingen (`finding_index`) die de specialist te zien krijgt.
- **Werk.** Klein tot middel, want er is een override-pad per stap nodig.
- **Bewijs.** Proefbank op de vastgelegde weekly- en biweekly-sets van alle vier de kanalen, 3 herhalingen, alleen de extractiestappen (minder dan € 0,50). Eisen: 100% geldig, evenveel bevindingen, aanbevelingen en taken (±10%), elke `finding_index` gelijk aan de nulmeting, en geen extra gemiste of valse scenario's.

### 9. Het denken van het zware model beperken (inspanning in plaats van een budget dat niet wordt gehonoreerd)

*(Dit voegt samen: "denkbudget omlaag" en "stuur op effort".)*

- **Wat er nu gebeurt.** Sonnet krijgt een denkbudget van 6.000 tokens, maar denkt er 8.000 tot 18.000. Volgens de documentatie accepteert Sonnet 5.5 geen vast budget; OpenRouter zet het dus op een of andere manier om. Hoe, dat weten we niet. Naar schatting gaat 55 tot 88% van de uitvoer van Sonnet naar denken.
- **Wat we doen.** Eerst meten, niets wijzigen:
  - (a) Neem `reasoning_tokens` uit de respons op in het proefbankrapport. Dat vraagt geen migratie; de live `llm_usage` mist zelfs de kolommen van migratie 113 nog.
  - (b) Doe één proefaanroep met de huidige instelling, met *high* en met *medium*.
  - (c) Leer de proefbank een marge of reserve: `@budget:2000` zonder marge kapt af, en `@medium` heeft een vaste reserve van 4.000. Zonder die aanpassing meet de proef het afkappen en niet de kwaliteit.
  - Begin daarna met maandstap 13, waar we geen kwaliteitsverschil hebben gemeten. Die levert wel weinig op (ongeveer € 0,02).
- **Besparing.** Onzeker: € 0 tot 0,15 voor **alleen Google** en € 0 tot 0,70 voor **Google+Meta+LinkedIn**. Mogelijk draait Sonnet nu al op een lage inspanning, en dan levert *medium* niets op of kost het zelfs meer.
- **Kwaliteitsrisico.** Middel. Het raakt weekly stap 3 en biweekly stap 4, de eindconclusies die de klant leest.
- **Werk.** Klein om te meten. Middel om per stap in te stellen.
- **Bewijs.** Zie "Wat niet zeker is", punt 1.

### 10. In de week van de biweekly geen losse weekly (alleen als vervolg op voorstel 7)

- **Wat er nu gebeurt.** Om de week draaien weekly en biweekly allebei voor hetzelfde kanaal, elk met een eigen zware eindstap en een eigen extractie.
- **Wat we doen.** De weekly is pas due 7 dagen na de laatste weekly **of** de laatste biweekly die afgerond is met sectie `full`. De voorgestelde regel "niet als biweekly vandaag due is" bespaart niets: de weekly loopt dan gewoon een dag later. Biweekly stap 4 krijgt de voorberekende weektabel uit voorstel 7, plus een bleederstap op het middenniveau. De poortgrens voor weekly (10 dagen) moet mee aangepast worden.
- **Besparing.** Netto ongeveer € 0,14 tot 0,22 per kanaal per gemiste weekly, maal 2,17 per maand. Dat is ongeveer € 0,30 voor **alleen Google** en ongeveer € 1,15 voor **Google+Meta+LinkedIn**, berekend op de huidige weekly-kosten. Na voorstel 4 en 7 is de weekly goedkoper en daalt dit naar ongeveer € 0,95. Alleen met de cron aan.
- **Kwaliteitsrisico.** Middel. Twee vragen komen in één eindstap ("loopt de maand" en "wat moet er deze week"), precies op de plek waar Sonnet zijn meerwaarde heeft. Ook de doorlooptijd van de biweekly loopt op: de 90e percentiel is nu 410 s, met een grens van 600 s.
- **Werk.** Middel tot groot.
- **Bewijs.** Een proefbankrun van de samengevoegde biweekly tegen het huidige paar, alle vier de kanalen, 3 herhalingen (ongeveer € 5 tot 10). De scenario's van het weekly-type (bleeders, pieken in de spend) moeten even vaak gevonden worden. Blinde lezing van beide delen: minstens 80% gelijk of beter. Doorlooptijd onder de 450 s.

---

## Overlap en uitsluiting

- **4 en 7** stapelen: 7 rekent vanaf de tabel die na 4 overblijft. Andere voorstellen (tokens 2, "dubbel" weekly stap 3, "onnodig" kolommen, instellingen 60-dagentabel) zijn hierin opgegaan en worden niet apart geteld.
- **4, 7 en 9 tegen 10**: voorstel 10 schrapt de helft van de weekly-runs, en daarmee daalt de winst van 4, 7 en 9 op weekly evenredig.
- **5 en 10**: voorstel 5 haalt biweekly's weg. Weken waarin een biweekly vervalt, kunnen niet ook nog worden samengevoegd. Met beide komt de besparing van 10 iets lager uit.
- **2 tegen 5 en 10**: het deel lite-synthese is uit 5 en 10 gehaald, omdat 2 die synthese al uitzet.
- **8 tegen flex**: zou flex later blijken te werken (Gemini voor de halve prijs), dan halveert de winst van 8.
- **1** geldt alleen voor Microsoft en overlapt met niets.

## Totaal na de pakketten (doorgerekend, niet percentages opgeteld)

| | 3 kanalen (G+M+L) | Alleen Google |
|---|---|---|
| Nu | **€ 4,90** | **€ 1,40** |
| Pakket **zonder kwaliteitsrisico** (1, 2, 3) | 4,90 − 0,30 (lite) − 0,045 (checkpoint) ≈ **€ 4,55** (−7%) | **€ 1,40** (0%) |
| + pakket **met laag risico** (4, 5, 6) | 4,55 − 0,30 tot 0,45 (kolommen) − 0,50 (biweekly, met cron) ≈ **€ 3,60 – 3,75** (−23 tot −26%) | 1,40 − 0,005 − 0,14 (met cron) ≈ **€ 1,25** (−10%) |
| Indicatief, als 7 en 8 de proefbank halen | ≈ **€ 3,30 – 3,50** (−29 tot −33%) | ≈ **€ 1,20** (−14%) |
| Bovengrens met 9 en 10 als ook die standhouden | ≈ **€ 2,5 – 3,0** | ≈ **€ 0,85 – 1,05** |

Bij de tabel:

- Zonder de cron vallen voorstel 5 en 10 weg. Het pakket met laag risico komt dan voor drie kanalen op ongeveer € 4,10 tot 4,25 en voor alleen Google op € 1,40.
- Voor de huidige echte klanten (alleen Google, cron uit) verandert het pakket zonder risico en met laag risico vandaag **niets** aan de kosten. De winst voor hen zit in voorstel 5 (na het aanzetten van de cron), 8 en 9.
- Een Microsoft-account bespaart daarnaast ongeveer € 0,07 (voorstel 1), € 0,02 (voorstel 3) en € 0,06 tot 0,10 (voorstel 4).

## Weerlegd door de criticus

- **Rustige weken op het middenmodel.** Gemeten is maar 5 tot 15% van de echte weken rustig, niet 50%. De poort zou vrije tekst moeten parsen, en weekly stap 3 heeft geen controle die zwakkere uitvoer opvangt. Opbrengst ongeveer € 0,04 tot 0,15.
- **Alleen de afgekeurde maandstap opnieuw draaien.** De latere stappen bouwen voort op de afgekeurde stap, dus wie het correct doet moet alles vanaf die stap opnieuw draaien. Dat levert minder dan € 0,01 per maand op, tegen groot werk in de duurste route. In plaats daarvan: voorstel 6.
- **Biweekly naar één keer per maand.** Dat schrapt ook de biweekly aan het eind van de maand, de laatste kans om bij te sturen. Het is een productbesluit en geen ontdubbeling. In plaats daarvan: voorstel 5.
- **Weekly overslaan "als de biweekly vandaag due is".** Die regel bespaart niets: de weekly loopt dan een dag later. Hij breekt bovendien de poort van 10 dagen. In plaats daarvan: voorstel 10, met een gecorrigeerde regel.
- **Microsoft: minimaal aantal bevindingen verlagen of "salvage" niet zwaar laten tellen.** Dat verbergt dat de parser bevindingen weggooit. In plaats daarvan: voorstel 1.
- **Weekly stap 3 met alleen 7 tegen 7 dagen of alleen 14 dagrijen.** Daarmee verdwijnen de beste bevindingen, die juist van buiten het weekvenster komen. In plaats daarvan: voorstel 7, met weektotalen.
- **Extractie naar het niveau "licht".** Dat verandert onder `strikt` ongemerkt het model en zwakt de terugval af. In plaats daarvan: voorstel 8, als eigen instelling.
- **Gemini via het flex-tarief als besparing.** Vandaag € 0, want de cron staat uit. Niet aangetoond dat OpenRouter flex doorgeeft, en een trage stap kan een run over de 600 s duwen. Wel het onderzoeken waard (zie hieronder).
- **Prompt caching** houdt stand als advies om het **niet** te doen. Bij Sonnet wordt het eerder duurder, bij Gemini levert het hooguit € 0,05 per kanaal op.
- **DeepSeek op het middenniveau** houdt stand als advies om het **niet** te doen. Het levert € 0,10 tot 0,19 per kanaal op, kost 3 tot 4 keer zoveel tijd per stap, en gaf één nieuw vals scenario. De dure DeepSeek-aanroepen in de onderbouwing waren overigens de zware terugval, niet het middenniveau.

## Wat niet zeker is, en hoe we het meten

Een proefrun met echte aanroepen kost geld en draait alleen met akkoord van de eigenaar.

1. **Hoeveel Sonnet echt denkt, en wat een lagere inspanning doet** (voorstel 9). Eerst `reasoning_tokens` opnemen in het rapport (gratis). Dan één proefaanroep met budget, *high* en *medium* (€ 0,10 tot 0,30). Als de huidige instelling al ongeveer even veel denkt als *medium*, stoppen we daar. Gaat het verder, dan na de reparatie van de marge in de proefbank weekly 3, biweekly 4 en monthly 13 voor Google en LinkedIn, 3 herhalingen met beoordelaar en blinde lezing (€ 10 tot 15).
2. **Kolommen en weekvergelijking in weekly stap 3** (voorstel 4 en 7). Eerst gratis de prompts herbouwen en tellen. Daarna een gepaarde vastlegging plus proefbank voor Meta en LinkedIn (€ 3 tot 5, beide voorstellen samen).
3. **Extractie op low** (voorstel 8). Proefbank, alleen de extractiestappen van alle vier de kanalen (minder dan € 0,50).
4. **Microsoft-parser** (voorstel 1). Gratis unittest op de opgeslagen uitvoer. Optioneel een replay van de maandset (€ 0,20 tot 0,50).
5. **Biweekly-ritme** (voorstel 5 en 10). Gratis kalendersimulatie. De samenvoeging van voorstel 10 op de proefbank kost € 5 tot 10.
6. **Flex-tarief van Gemini.** Gratis de endpointlijst van OpenRouter nakijken op een flex-variant. Bestaat die, dan een paar proefaanroepen (ongeveer € 0,10) om te zien of de prijs echt halveert en hoe lang het duurt. Alleen zinvol als de cron aan gaat. Mogelijke opbrengst: € 0,15 tot 0,25 voor alleen Google en € 0,5 tot 0,7 over drie kanalen.
7. **Herhalingen meetbaar maken.** Het aantal pogingen, `finish_reason` en `reasoning_tokens` per rij in `llm_usage` vraagt een migratie. De live tabel mist bovendien de kolommen van migratie 113 (niveau, aanbieder, kosten_bron), terwijl AGENTS.md en het kostenoverzicht in het beheer ervan uitgaan dat die er zijn. Dat moet eerst rechtgezet worden.

Alles samen, inclusief de grootste proefrondes: ongeveer **€ 25 tot 35**.

## Losse bevindingen, geen kostenpost

- **Device-data loopt niet meer.** `ads_device_performance_monthly` stopt voor alle echte Google-klanten op 2026-04-01. De zware biweekly stap 4 ("Device & Engagement") krijgt daardoor een lege tabel. Dit is een databug die apart opgelost moet worden.
- **`client-reports` pakt een willekeurige rij.** Regel 293 neemt de nieuwste rij van `sop_analysis_output` zonder op de sectie te filteren, en dat kan een lite- of checkpointrij zijn.
