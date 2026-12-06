# Prijsadvies Ctrl PPC: wat is het waard, en welke pakketten

*Stand 6 december 2026. Gebaseerd op het onderzoek naar concurrentie, waarde, product en prijsmodellen, de drie prijsvoorstellen en de kritiek daarop. Bedragen zijn per maand en exclusief btw. Bij elke externe prijs of benchmark staat een bron. Wat een eigen aanname of keuze is, staat er ook bij. In de repo is niets gewijzigd.*

---

## In het kort

- **Een gemiddeld klantaccount (1 à 2 kanalen) is voor een bureau naar schatting €110-135 per maand waard** aan bespaarde specialistentijd. Een account met 3 à 4 kanalen is €360-550 waard, een klein account met alleen Google €25-35. Dat is niet gemeten: het zijn schattingen.
- **Een onbekende nieuwe speler zonder cases kan daar nu realistisch €20-30 per account van vragen** (1 à 2 kanalen). De huidige €37 per account bij Core is ongeveer 30% van de geschatte waarde. Dat is de bovenkant, en zonder gemeten tijdwinst niet te verdedigen.
- **Vandaag is het product alleen een betaalde pilot waard.** De Google-sync staat sinds 17 april stil, Meta, LinkedIn en Microsoft hebben alleen demodata, de analysecron staat uit en het platform kan ongeveer 28 analyses per week draaien (zo'n 16 Google-accounts op het volle ritme).
- **"2× of 3/4× €749 voor 40 klanten" werkt niet als pakketlogica.** Een bureau met 40 accounts ziet dat Growth (€1.249 voor 50) goedkoper is dan 2× Core (€1.498), en 3/4× Core (€56-75 per account) is 41-68% van de geschatte waarde en 3-6 keer wat concurrenten per account vragen. De code kent ook maar één licentie per bureau. **Meer omzet per bureau moet komen uit meer accounts (zonder prijssprongen), uit extra kanalen en uit modules.** In het voorstel hieronder betaalt een bureau met 40 accounts op 3 kanalen €1.849: meer dan 2× Core, maar dan wel voor accounts waar de waarde zit.
- **Advies:** houd de huidige pakketten en prijzen als ankers, maar haal de muren weg (een prijs per extra account in plaats van een sprong), voeg een instap toe, reken vanaf het derde kanaal een toeslag, en laat de eerste klanten instappen op een founding-tarief van 35% korting. Verlaag de lijstprijs niet voordat een pilot laat zien dat dat nodig is.

---

## 1. Wat Ctrl PPC per account per maand waard is

### De waarde: bespaarde tijd

Ctrl PPC voert niets uit (geen regels, geen bulkwijzigingen, geen pacing). Een bureau koopt het dus **naast** Optmyzr of Opteo, niet in plaats daarvan. De waarde moet komen uit analistentijd die het bespaart.

| | Klein account, alleen Google | Middenaccount, 1 à 2 kanalen | Groot account, 3 à 4 kanalen |
|---|---|---|---|
| Netto bespaarde uren per maand (na lezen en controleren van de uitvoer) | ~1 | ~2,25 | ~5,5 |
| Waarde tegen de kostprijs van een specialist (€35 / €48 / €65 per uur) | ~€35 | ~€110 | ~€360 |
| Waarde als het bureau de vrije uren verkoopt | ~€25 | ~€135 | ~€550 |
| **Bandbreedte** | **€25-35** | **€110-135** | **€360-550** |

Onderbouwing:
- **Kostprijs per uur:** bruto €3.200-4.800 per maand (https://www.mijnzzp.nl/Beroep/2018-SEA-specialist/Salaris-en-tarief, https://jobbird.com/nl/vacature/23074462-sea-specialist-e-commerce, https://recranet.com/en/jobs/sea-specialist-google-ads-marketer-mr-sr), plus 8% vakantiegeld en 20-35% werkgeverslasten (https://www.ondernemenmetpersoneel.nl/orienteren/personeelskosten/werkgeverslasten-berekenen). Het aantal declarabele uren (1.300-1.500 per jaar) is een **aanname**.
- **Extern uurtarief:** €75-175 (https://searchlab.nl/blog/wat-kost-een-online-marketing-bureau-ontdek-de-4-prijsmodellen), €80-160 (https://trustoo.nl/kosten/online-marketing-kosten/). Verkoopkans van vrije uren 30-80%: **aanname**.
- **Controle op plausibiliteit:** een Nederlandse beheerfee is €150-800 per maand (https://searchlab.nl/kosten/wat-kost-google-ads-uitbesteden, https://rudys.ai/nl/sea-uitbesteden). Bij ~€100 per uur betaalt die 4-8 uur per account, waarvan naar schatting 2-4 uur analyse, rapportage en bepalen wat te doen (**aanname**). Een besparing van ~2,25 uur past daarin.
- **De uren per taak zijn een aanname.** Data verzamelen (−70%), analyse en prioriteren (−50%), rapport (−50%), uitvoering (vrijwel 0), en een nieuwe taak: de uitvoer lezen en controleren (+0,75 uur).
- **Twee beperkingen:** wie nu geen wekelijkse analyse doet, krijgt kwaliteit terug maar geen tijd. En bespaarde uren zijn pas geld als het bureau minder mensen aanneemt of de uren aan nieuwe klanten verkoopt.
- **Niet meegeteld:** klantbehoud. Klanten vertrekken vooral om resultaten (77% noemt slechte campagnes, kleine steekproef: https://digiday.com/marketing/digiday-research-clients-leave-agencies); Ctrl PPC raakt dat hooguit indirect.
- **De eigen ROI-calculator** (`lib/marketing/roi-pakket.ts`) rekent ongeveer twee keer te hoog: hij rekent met het verkooptarief in plaats van de kostprijs, trekt geen leestijd af en gaat uit van een wekelijks ritme dat bureaus nu met de hand niet draaien. Gebruik hem niet in de verkoop tot hij is gecorrigeerd.

### Wat een nieuwe speler daarvan kan vragen

Welk deel van de waarde een klant afstaat, is geen wet. De vuistregel "10-30%" is niet tot een primair onderzoek te herleiden; gebruik hem als denkkader (https://www.tomtunguz.com/pricing-guide/index.md, https://www.paddle.com/resources/guide-to-value-based-pricing). Voor een product zonder bewijs en zonder betalende klant hoort de onderkant: **15-25%**.

| | Waarde | 15-25% daarvan | De markt per account (ter vergelijking) |
|---|---|---|---|
| Klein, alleen Google | €25-35 | €4-9 | — |
| Midden, 1 à 2 kanalen | €110-135 | **€17-34** | Optimalisatietools €7-25, rapportagetools €10-17 |
| Groot, 3 à 4 kanalen | €360-550 | **€54-138** | — |

Marktprijzen per account bij 20-50 klanten (eigen omrekening, 1 USD = €0,86, **aanname**): Optmyzr €7-25 (https://www.optmyzr.com/headless-pricing-v2/index.md), Opteo €9-22 (https://opteo.com/pricing), AgencyAnalytics ~€17 (https://agencyanalytics.com/pricing), Swydo ~€10 (https://www.swydo.com/pricing/), Two Minute Reports €9-11 (https://twominutereports.com/pricing). De goedkope status quo is Looker Studio plus zo'n rapportagetool plus ChatGPT of Claude, samen ~€10 per account; verschillende van die tools hebben al een koppeling met ChatGPT of Claude.

**Mijn oordeel:**
- **Middenaccount: €20-30 per account is wat een onbekende speler nu kan vragen.** Dat is 1,5-3 keer de markt, en dat kan alleen omdat Ctrl PPC analistenwerk vervangt in plaats van een tool te zijn. Hoger dan ~€35 voor 1 à 2 kanalen gaat niet zonder gemeten tijdwinst.
- **Accounts met 3 à 4 kanalen dragen €45-65 per account.** Daar zit de waarde, en daar zitten ook de AI-kosten (€4,90-6,50). Dit is pas verkoopbaar als die kanalen live zijn.
- **Kleine bureaus met alleen kleine Google-accounts zijn niet de doelgroep.** Voor hen is elke prijs per account die de vaste kosten dekt, al snel de hele besparing.
- **Vandaag:** een betaalde pilot. Meer niet, tot de sync werkt en er een vast analyseritme is.

---

## 2. Het aanbevolen prijsmodel en de pakketten

Gebouwd op het waardegedreven voorstel (pakketten als ankers, doorlopend daartussen), met uit het marktvoorstel de harde leverbaarheidsgrenzen en de groepsregel, en uit het groeivoorstel het idee dat kanalen de uitbreidingsomzet zijn. Verwerkt uit de kritiek: Core blijft op 20 accounts en €749 (geen prijsverlaging vóór er één gesprek is gevoerd), de kanaaltoeslag is hoger dan €10 maar geldt pas vanaf het derde kanaal en pas zodra dat kanaal live is, één telregel in plaats van "naar rato", één conversieregel die aan de gemeten tijd hangt, en geen functies op de prijslijst die niet gebouwd of niet gepland zijn.

### De regels, in drie zinnen

1. **Je betaalt per bureau een pakket; boven het aantal accounts in je pakket betaal je per extra account, en je betaalt altijd de goedkoopste route.** Er is geen sprong meer: het 21e account kost €25, niet €500.
2. **Twee kanalen per account zijn inbegrepen; elk derde en vierde kanaal kost €15 per account per maand,** pas vanaf de dag dat dat kanaal live getest is.
3. **Gebruikers zijn onbeperkt.** Een licentie geldt per juridische entiteit; stapelen (2× Core) bestaat niet.

### Pakketten

| Pakket | Prijs per maand | Accounts inbegrepen | Per extra account | Goedkoopste route tot | Wat erin zit | Leverbaar |
|---|---|---|---|---|---|---|
| **Foundation** | €0 | 0 analyses; koppelen tot 10 accounts | — | — | Kanalen koppelen en data zien, maximaal 90 dagen. Eenmalig een proef van 30 dagen met analyses op 3 accounts. Maximaal 15 licenties (`FOUNDATION_CAP`). | ja (Google, na herstel sync) |
| **Start** (nieuw) | €349 | 10 | €30 | 23 accounts | Wekelijkse, tweewekelijkse en maandelijkse analyse per kanaal, Vandaag, Klanten, Prognose, Doelen, sprintplanning. | ja, voor Google, tot de capaciteitsgrens |
| **Core** | €749 (ongewijzigd) | 20 (ongewijzigd) | €25 | 40 accounts | Alles uit Start, plus het portfolio-overzicht over alle accounts. | alleen met wachtrij boven ~15 accounts |
| **Growth** | €1.249 (ongewijzigd) | 50 | €20 | 87 accounts | Alles uit Core. | roadmap: na de wachtrij (B3) |
| **Scale** | €1.999 (ongewijzigd) | 100 | €15 | 166 accounts | Alles uit Growth, plus een vaste contactpersoon. | roadmap |
| **Professional** | €2.999 (ongewijzigd) | 200 | €15 | — | Alles uit Scale. | roadmap |
| **Groep / Enterprise** | offerte | — | nooit onder €15 per account (2 kanalen) | — | Meerdere bureaus van één eigenaar: elk een eigen werkruimte met gescheiden data. De accounts tellen samen in de ladder hierboven, plus **€99 per extra werkruimte**. Eén factuur. | na veiligheidspunten A1-A5 en A2 |

Kantelpunten (eigen berekening): Core is goedkoper dan Start vanaf 24 accounts, Growth goedkoper dan Core vanaf 41, Scale goedkoper dan Growth vanaf 88, Professional goedkoper dan Scale vanaf 167. Bij 40 accounts kosten Start, Core en Growth alle drie €1.249.

### Kanaaltoeslag

| | Prijs |
|---|---|
| 1e en 2e kanaal | inbegrepen (en daarmee de synthese over kanalen) |
| 3e kanaal | +€15 per account per maand |
| 4e kanaal | +€15 per account per maand |

- Een kanaal telt alleen mee als het account er die maand **minstens €500 advertentiebudget** op had (**aanname**, bij te stellen na de pilot). Zo betaalt een bureau niet extra voor een kleine LinkedIn-test, en is er geen reden om kanalen niet te koppelen.
- Waarom €15: de waarde van een account met 3 à 4 kanalen is €250-400 hoger dan van een middenaccount, de AI-kosten €1,90-3,50 hoger. €15 per kanaal is ~4-8% van die extra waarde; €10 was te laag om later nog te verhogen, €5 is vooral een factuurregel.
- **Zolang alleen Google live is, betaalt niemand de toeslag.** Zet hem wel nu al in de voorwaarden, zodat het later geen stille prijsverhoging is.

### Overige regels

- **Telling:** je betaalt voor het hoogste aantal accounts met automatische analyse aan (`accounts.sops_enabled`) in de maand. Geen naar-rato-berekening. Tot er een telling in de code zit: met de hand tellen op de 1e en de 15e, het hoogste getal telt.
- **Handmatige runs** blijven mogelijk (de code staat ze altijd toe), onder redelijk gebruik.
- **Deep dives:** in pilot en founding maximaal 10 per bureau per maand (**aanname**; de kosten per deep dive zijn niet gemeten). Daarna credits tegen kostprijs plus een opslag. Ter referentie: de meeste teams rekenen 30-50% opslag (https://metronome.com/blog/ai-pricing-in-practice-2025-field-report-from-leading-saas-teams); voor een premium analyse mag het hoger (**aanname**).
- **Credits van de prijspagina** tot er een prijs per credit en een gemeten verbruik is (`CREDIT_COSTS` is leeg). Een getal zonder eenheid past niet bij "elk getal herleidbaar".
- **Modules:** alleen wat gebouwd is. Second Opinion €250 per maand (ongewijzigd). Whitelabel Portal €500 per maand blijft op de lijst, maar de vraag ernaar is niet getoetst. God View, AI Council, Proof Engine, Demand (Flow) Intelligence en de bundels gaan van de prijslijst tot ze gebouwd zijn.
- **Jaarbetaling:** twee maanden gratis (16,7%), het meest gebruikte anker (https://recurly.com/research/saas-benchmarks-for-subscription-plans; Opteo doet hetzelfde: https://opteo.com/pricing). Pas na de pilot, en niet bovenop het founding-tarief.
- **Euro, exclusief btw.** EU-bureaus met een geldig btw-nummer krijgen een factuur met btw verlegd, na een VIES-controle (https://ondernemersplein.overheid.nl/diensten-leveren-binnen-de-eu/). Prijswijzigingen minstens 30 dagen vooraf aankondigen (**aanname**: gangbaar, geen juridisch advies).

---

## 3. Wat een bureau betaalt

AI-kosten per account per maand zoals gemeten op de demo: €1,40 (1 kanaal), €4,90 (3 kanalen). Tussen haakjes met 25% opslag, omdat echte accounts langere prompts hebben (**aanname**). Brutomarge alleen na AI-kosten; infrastructuur (~$70-100 per maand, **aanname**), support en ontwikkeling zitten er niet in. Lijstprijzen, zonder founding- of jaarkorting.

### 1 kanaal (alleen Google)

| Accounts | Goedkoopste route | Prijs per maand | Per account | AI-kosten | Brutomarge |
|---|---|---|---|---|---|
| 10 | Start | €349 | €34,90 | €14 (€17,50) | 96% (95%) |
| 20 | Start + 10 × €30 | €649 | €32,45 | €28 (€35) | 96% (95%) |
| 40 | Core + 20 × €25 = Growth | €1.249 | €31,23 | €56 (€70) | 96% (94%) |
| 100 | Scale | €1.999 | €19,99 | €140 (€175) | 93% (91%) |

### 3 kanalen (+€15 per account)

| Accounts | Prijs per maand | Per account | AI-kosten | Brutomarge |
|---|---|---|---|---|
| 10 | €499 | €49,90 | €49 (€61) | 90% (88%) |
| 20 | €949 | €47,45 | €98 (€123) | 90% (87%) |
| 40 | €1.849 | €46,23 | €196 (€245) | 89% (87%) |
| 100 | €3.499 | €34,99 | €490 (€613) | 86% (82%) |

Ergste geval: Professional, 200 accounts op 4 kanalen: €2.999 + 200 × €30 = €8.999, AI €1.300 (€1.625), marge 86% (82%). Op de bodem van €15 per account plus 2 × €15 toeslag is de marge met opslag nog 82% (€8,13 op €45). Met de besparingen in onderzoek (−25 tot −35%, alleen met de cron aan) stijgt elke marge enkele procentpunten.

### De vraag "2× Core of Growth" bij 40 klanten

| Route voor 40 accounts | Prijs | Per account | Deel van de middenwaarde (€110-135) |
|---|---|---|---|
| Huidige lijst: Growth | €1.249 | €31,23 | 23-28% |
| Huidige lijst: 2× Core | €1.498 | €37,45 | 28-34% |
| 3× Core / 4× Core | €2.247 / €2.996 | €56 / €75 | 41-68% |
| **Voorstel, 1 à 2 kanalen** | **€1.249** | €31,23 | 23-28% |
| **Voorstel, 3 kanalen** | **€1.849** | €46,23 | 8-13% van de bovenwaarde (€360-550) |

Wat dit laat zien:
- **Een rationeel bureau koopt geen 2× Core.** Het koopt Growth, nu en in het voorstel. Plan geen omzet op stapelen; de code kent ook geen twee licenties per bureau.
- **3/4× Core is niet te verkopen** zolang de tijdwinst niet gemeten is: het is 41-68% van de geschatte waarde en 3-6 keer de markt per account.
- **De omzet die de eigenaar met "2× 749" zoekt, zit in de kanalen.** Een bureau met 40 accounts op 3 kanalen betaalt €1.849, 23% meer dan 2× Core, en dat is nog maar 8-13% van de waarde van zulke accounts. Die omzet komt pas als Meta, LinkedIn en Microsoft live zijn.
- **De meerprijs per bureau komt verder uit accounts die anders uit bleven staan.** In de huidige ladder kost account 21 +67% (€749 naar €1.249); een bureau blijft dan op 20 staan. In het voorstel kost hij €25.

### Groep: de eigenaar van vijf bureaus

| Situatie | Huidige lijst | Voorstel |
|---|---|---|
| 5 bureaus × 20 accounts, apart | 5× Core = €3.745 | 5× (Start + 10) = €3.245 |
| Als groep (100 accounts samen) | één gedeelde Professional: €2.999 (het arbitragerisico) | Scale €1.999 + 4 × €99 = **€2.395** |
| 5 bureaus × 8 accounts, apart | 5× Core = €3.745 | 5× Start = €1.745 |
| Als groep (40 accounts samen) | — | €1.249 + 4 × €99 = **€1.645** |

Delen van één licentie mag niet (licentie per juridische entiteit); de groepsprijs is dan het aantrekkelijke alternatief.

---

## 4. Pilotaanbod en conversievoorwaarden

### Eerst af, anders geen pilot
- **Google-sync werkt weer:** de 15 ontbrekende unieke sleutels (B1/B2), dan opnieuw koppelen.
- **Veiligheid:** A1, A3, A4 en A5 af; A2 erbij als het bureau een eigen admin krijgt.
- **Een vast analyseritme.** Met de hand gepland, of met de cron. De cron aanzetten bij de eerste echte klanten is een besluit van de eigenaar (6 december 2026: pas bij echte klanten). Zonder vast ritme is er geen wekelijkse tijdwinst om te meten.
- **Alleen Google als live verkopen.**

### Het aanbod
| | |
|---|---|
| Prijs | €299 per maand, 3 maanden (12 weken), vooraf per maand: €897 totaal. Dat ligt in lijn met de ±€349 per maand of ±€900 eenmalig die de review noemde. |
| Omvang | Tot 5 accounts, alleen Google, op het volle ritme. Onbeperkt gebruikers, de 5 proefruns van Second Opinion, deep dives tot 10 per maand. |
| Capaciteit | 3 pilots × 5 accounts × ~1,73 analyses per week ≈ 26 per week, net onder de 28 die het platform aankan. Meer pilots of meer accounts vragen eerst de wachtrij (B3) of een lichter ritme. |
| Groep van vijf bureaus | Hooguit 2 van de 3 pilots uit die groep. Leg de groepsprijs na de pilot nu al schriftelijk vast (zie §3). |
| Waarom betaald | Betalingsbereidheid is de toets, niet enthousiasme (https://www.bvp.com/atlas/design-partners-the-pre-launch-edge-most-ai-founders-ignore). |

### Wat de pilot meet (in het contract)
- **Nulmeting vóór de start:** 3 weken tijdschrijven per taak zonder Ctrl PPC, onbetaald, vóór de eerste factuur. Zo betaalt het bureau niet voor weken zonder tool.
- **Daarna:** 12 weken met Ctrl PPC; de meting telt in week 5-12 (na de inwerkperiode).
- **Wie:** 2 specialisten op dezelfde 5 accounts.
- **Wat:** tijd per taak (data, analyse en prioriteren, rapport, en nieuw: uitvoer lezen en controleren), het aandeel bevindingen dat ze opvolgen, het aantal dat ze weerleggen of vals vinden, en of er een getal is dat ze niet konden herleiden.
- **Daarnaast, voor de eigenaar zelf:** founderuren aan support en onboarding per bureau, AI-kosten per echt account, het aantal kanalen per account met meer dan €500 budget.

### Conversie: één regel, vooraf getekend, met een harde datum
**De prijs per account na de pilot is nooit meer dan 25% van de gemeten waarde:** gemeten netto uren × €48 (de middenkostprijs per uur) × 25%, met het founding-tarief als bovengrens.

| Gemeten netto tijdwinst per account per maand | Gemeten waarde | Max. 25% | Uitkomst |
|---|---|---|---|
| ≥ 2 uur | ≥ €96 | ≥ €24 | Founding-tarief (Core €487 = €24,35 per account) |
| 1-2 uur | €48-96 | €12-24 | Founding-pakket tegen een lagere prijs per account, volgens de regel. Signaal dat de lijstprijs omlaag moet. |
| < 1 uur | < €48 | < €12 | Geen conversie. Dan is niet de prijs het probleem: het product haalt de waarde niet. |
| ≥ 3 uur | ≥ €144 | ≥ €36 | De lijstprijs (€37,45 per account bij Core) is dan verdedigbaar. |

Daarnaast moet ≥ 80% van de analyses door de kwaliteitspoort komen zonder dat de specialist een getal moet corrigeren. In week 12 kiest het bureau: betalen of stoppen. Geen verlenging.

### Founding-tarief (de eerste 10 betalende bureaus)
- **Jaar 1: 35% onder de lijstprijs; jaar 2: 15% eronder; daarna de lijstprijs.** Een trap in plaats van één sprong na 12 maanden. 35% valt binnen de 30-50% die voor design partners gangbaar is (https://www.saastr.com/dear-saastr-what-incentives-are-given-to-design-partners-and-other-super-early-customers).
- Voorbeelden jaar 1: Start €227, Core €487, Growth €812. Jaar 2: Start €297, Core €637, Growth €1.062.
- Een apart plan, geen coupon (https://kinde.com/learn/billing/pricing/should-you-discount-for-your-first-customers-the-trade-offs-explained/). De lijstprijs staat zichtbaar op de factuur.
- **Nooit onder €15 per account**, niet stapelbaar met jaarkorting, en bij groepen alleen op de ladder, niet op de €99 per werkruimte.
- In ruil: een case study, een referentie, en een jaar lang tijdmeting op een paar accounts.
- Het pilotbedrag wordt verrekend met de eerste founding-facturen tot het op is.

---

## 5. Wat er aan de huidige lijstprijzen moet veranderen

| Verandering | Waarom |
|---|---|
| **Core, Growth, Scale, Professional: prijs en aantal accounts ongewijzigd laten** | Niemand heeft €749 afgewezen; er is nog geen verkoopgesprek gevoerd. Een lagere lijstprijs is later bijna niet terug te draaien. Het founding-tarief vangt op dat een nieuwe speler nu minder kan vragen. |
| **Harde grenzen vervangen door een prijs per extra account** (€30 / €25 / €20 / €15) | De sprongen van +50-67% (20→21, 50→51, 100→101 accounts) remmen precies wat de eigenaar wil: zoveel mogelijk accounts per bureau. Optmyzr en Adalysis schuiven ook automatisch mee in plaats van een muur te zetten (https://www.optmyzr.com/headless-pricing-v2/index.md, https://docs.adalysis.com/product/pricing). |
| **Start toevoegen: €349 voor 10 accounts** | Een bureau met 6-10 accounts betaalt op Core nu €75-125 per account. Opteo Basic kost $129 (~€111) voor 10 (https://opteo.com/pricing); Start is ~3 keer zoveel en moet dat met tijdwinst waarmaken. Voor bureaus onder 5 accounts is er bewust geen pakket. |
| **Kanaaltoeslag vanaf het 3e kanaal, €15 per account** | De kosten (€1,40 → €6,50) en de waarde (€110 → €550) stijgen met de kanalen, de prijs nu niet. Zonder toeslag kost AI bij Professional op 4 kanalen 43% van de omzet. |
| **Licentie per juridische entiteit; groepsprijs met €99 per extra werkruimte** | Voorkomt dat vijf bureaus één Professional delen. De code kent toch maar één licentie per bureau. |
| **Credits van de prijspagina** | `CREDIT_COSTS` is leeg: er is geen prijs per credit en geen verbruik per analyse. |
| **Niet-gebouwde modules en bundels eraf** | God View, AI Council, Proof Engine, Demand (Flow) Intelligence bestaan niet. Verkopen wat niet bestaat, botst met de vertrouwensdoctrine. |
| **Foundation: koppelstap van 90 dagen plus een proef van 30 dagen op 3 accounts** | Freemium converteert slechter dan een trial (https://openviewpartners.com/2022-product-benchmarks/); de mediaan van free naar betaald is ~8% (https://chartmogul.com/reports/saas-conversion-report/). Foundation kost sync-capaciteit en API-quotum zonder omzet. Haalt hij na 6 maanden ver minder dan 8%, maak er dan alleen een trial van. |
| **Growth, Scale, Professional op de pagina als "op aanvraag, na de wachtrij"** | Eén Core-bureau met 20 Google-accounts vraagt al ~35 analyses per week; het platform draait er 28. |
| **Functies alleen noemen als ze draaien** | KPI-alerts (Code Rood) zijn niet gepland, de uitkomstmeting van het bureaugeheugen heeft nooit iets beoordeeld, de synthese gaf op de demo een 409, aanpasbare rapportage is niet gebouwd. |
| **ROI-calculator uit de verkoop tot hij is gecorrigeerd** | Rekent ongeveer twee keer te hoog (zie §1). |

---

## 6. Wat onzeker is, en hoe de pilots het moeten meten

| Onzekerheid | Gevolg als het tegenvalt | Hoe meten |
|---|---|---|
| **De tijdwinst per account** (alle uren zijn aannames) | Onder 1 uur netto is de hele ladder 2-3 keer te duur. | Nulmeting en tijdschrijven per taak, inclusief leestijd (§4). |
| **Of bureaus €25-35 per account betalen** naast Opteo of Optmyzr | Prijs per account omlaag, of het segment is te klein. | Conversie op de harde datum; welk pakket ze kiezen. |
| **AI-kosten op echte accounts** (één demoklant, elke run één keer gemeten; synthese, deep dives en Second Opinion niet gemeten; dollars) | Marges lager dan in §3. | `llm_usage` per pilotaccount, per kanaal en per deep dive. |
| **Support en founderuren** (waarschijnlijk de grootste post in de pilotfase, **aanname**) | Ook bij gezonde AI-marges verlies per bureau. | Uren per bureau bijhouden: onboarding, vragen als "waarom zegt hij dit?". |
| **Capaciteit** (28 analyses per week, sync ~70 Google-klanten per nacht) | Core en hoger zijn niet te leveren. | Runs per week per account op het echte ritme; de wachtrij (B3) is engineeringwerk, geen prijsvraag. |
| **Kanalen per account en budget per kanaal** | De drempel van €500 en de toeslag van €15 zitten ernaast. | Per pilotaccount het aantal kanalen met budget erboven. |
| **Leverbaarheid van Meta, LinkedIn, Microsoft** (Business Verification, Marketing API, live test) | De uitbreidingsomzet uit kanalen komt later of niet. | Geen pilotmeting; volg de toegangsaanvragen. |
| **Concurrentieprijzen** (deels van derden: Adalysis via Capterra, Skai, Smartly, Madgicx; kortingen boven 25 klanten niet gepubliceerd; wisselkoers niet opgezocht; PPC Signal niet bekeken, site niet bereikbaar vanuit deze sessie) | De markt is voor grote bureaus waarschijnlijk goedkoper dan de lijstprijzen. | Vraag pilotbureaus wat ze nu betalen en waarvoor. |
| **Benchmarks** voor founding-korting, jaarkorting en freemium (grotendeels Amerikaans, enquêtes en advies van leveranciers en VC's) | Kortingen kloppen niet met de Nederlandse markt. | Conversie en opzeggingen na jaar 1. |
| **Onafhankelijkheid van de steekproef** (2 van 3 pilots uit één groep) | Uitkomsten zijn niet te generaliseren. | Eén pilot buiten de groep, en die apart rapporteren. |

**Eigen keuzes, geen marktprijzen:** Start €349, de prijzen per extra account (€30/25/20/15), de kanaaltoeslag van €15 en de drempel van €500, €99 per werkruimte, de bodem van €15, €299 voor de pilot, de conversieregel van 25% × uren × €48, en de trap 35%/15%. Afgeleid uit de waarde, de kosten en de huidige lijst. Stel ze bij na de pilots.

---

## 7. Bronnen

Alle gelezen op 6 december 2026, tenzij anders vermeld.

**Concurrentie en prijsmodellen**
- Optmyzr: https://www.optmyzr.com/headless-pricing-v2/index.md
- Opteo: https://opteo.com/pricing
- Adalysis: https://docs.adalysis.com/product/pricing ; derde partij: https://www.capterra.com/p/173311/Adalysis/pricing/
- AgencyAnalytics: https://agencyanalytics.com/pricing ; derde partij: https://www.lilachbullock.com/agencyanalytics-pricing/
- Swydo: https://www.swydo.com/pricing/ ; derde partij: https://europeanpurpose.com/tool/swydo
- DashThis: https://dashthis.com/pricing
- Two Minute Reports: https://twominutereports.com/pricing
- Whatagraph: https://whatagraph.com/pricing
- Adzooma: https://www.adzooma.com/pricing
- Ryze AI: https://www.get-ryze.ai/pricing
- Skai: https://skai.io/pricing/ ; derde partij (concurrent): https://www.get-ryze.ai/blog/skai-kenshoo-pricing-2026
- Smartly (derde partij): https://superscale.ai/alternatives/smartly/pricing
- Madgicx (derde partij): https://pricingsaas.com/companies/madgicx
- groas (derde partij, concurrent): https://www.get-ryze.ai/blog/groas-pricing-2026

**Waarde: salarissen, tarieven, uren**
- https://www.mijnzzp.nl/Beroep/2018-SEA-specialist/Salaris-en-tarief
- https://jobbird.com/nl/vacature/23074462-sea-specialist-e-commerce
- https://recranet.com/en/jobs/sea-specialist-google-ads-marketer-mr-sr
- https://www.ondernemenmetpersoneel.nl/orienteren/personeelskosten/werkgeverslasten-berekenen
- https://calcforlife.com/nl/werkgeverslasten-berekenen/
- https://www.dezaak.nl/financien/payroll-en-salarisadministratie/wat-zijn-werkgeverslasten-en-hoe-bereken-je-ze/
- https://searchlab.nl/blog/wat-kost-een-online-marketing-bureau-ontdek-de-4-prijsmodellen
- https://searchlab.nl/kosten/wat-kost-google-ads-uitbesteden (verkoper)
- https://rudys.ai/nl/sea-uitbesteden en https://rudys.ai/nl/google-ads-uitbesteden (verkoper)
- https://trustoo.nl/kosten/online-marketing-kosten/
- https://www.designrush.com/agency/paid-media-pay-per-click/pricing
- https://ppc.io/blog/how-many-google-ad-accounts-one-person-manage
- https://www.groas.com/post/ppc-agency-scaled-50-clients-without-hiring-google-ads-execution-engine (verkoper)
- https://www.wordstream.com/blog/ws/2019/03/18/state-of-the-agency-report (2019)
- https://databox.com/how-many-accounts
- https://ppc.land/agencies-target-83-increase-in-client-capacity-as-automation-reshapes-adops-workflows/
- https://digiday.com/marketing/digiday-research-clients-leave-agencies
- https://www.callrail.com/blog/agency-client-retention-why-they-leave
- https://clutch.co/resources/marketing-agency-performance

**Prijsstrategie, pilots, freemium**
- https://www.tomtunguz.com/pricing-guide/index.md
- https://www.paddle.com/resources/guide-to-value-based-pricing
- https://www.simon-kucher.com/en/insights/pricing-intelligence-making-better-pricing-decisions-through-customer-value
- https://kylepoyar.substack.com/p/2025-state-of-b2b-monetization
- https://metronome.com/blog/ai-pricing-in-practice-2025-field-report-from-leading-saas-teams
- https://knowledge.hubspot.com/account-management/understand-hubspot-credits-and-billing
- https://recurly.com/research/saas-benchmarks-for-subscription-plans
- https://www.saastr.com/dear-saastr-what-incentives-are-given-to-design-partners-and-other-super-early-customers
- https://www.bvp.com/atlas/design-partners-the-pre-launch-edge-most-ai-founders-ignore
- https://kinde.com/learn/billing/pricing/should-you-discount-for-your-first-customers-the-trade-offs-explained/
- https://review.firstround.com/pricing-lessons-from-working-with-30-seed-and-series-a-b2b-startups.md
- https://chartmogul.com/reports/saas-conversion-report/
- https://openviewpartners.com/2022-product-benchmarks/

**Infrastructuur, API-toegang, btw**
- https://supabase.com/pricing ; https://vercel.com/pricing
- https://developers.google.com/google-ads/api/docs/api-policy/access-levels
- https://developers.google.com/ads/blog/posts/2026/09/new-onboarding-experience-for-google-ads-api
- https://developers.facebook.com/docs/marketing-api/get-started/authorization
- https://learn.microsoft.com/en-us/linkedin/marketing/increasing-access
- https://ondernemersplein.overheid.nl/diensten-leveren-binnen-de-eu/
- https://www.belastingdienst.nl/wps/wcm/connect/bldcontentnl/belastingdienst/zakelijk/internationaal/btw_voor_buitenlandse_ondernemers/diensten

**Intern (repo `/home/user/Ctrl-PPC`, alleen gelezen)**
- `lib/marketing/tiers.ts`, `lib/tenancy/sop-dekking.ts`, `lib/marketing/modules.ts`, `lib/marketing/foundation-cap.ts`, `lib/analysis/credit-costs.ts`, `lib/marketing/roi-pakket.ts`, `vercel.json`
- `docs/proefbank-uitslag-2026-12.md`, `docs/ai-kosten-besparing-2026-12.md`, `docs/platformtoegang.md`, het Supabase-rapport van 5 december 2026
- Onderzoeksverslagen: `/tmp/claude-0/s/961196976727/scratchpad/prijs/concurrentie.md`, `waarde.md`, `product.md`, `modellen.md`
