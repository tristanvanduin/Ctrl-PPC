# Ctrl PPC: stand van zaken (7 december 2026)

Dit document is geschreven om met andere AI-assistenten (Gemini, Copilot) en mensen te sparren over waar
Ctrl PPC staat. Het probeert eerlijk te zijn: wat werkt, wat niet, wat gemeten is en wat aangenomen.

**Hoe het tot stand kwam.** Geschreven door de AI-assistent (Claude) die het grootste deel van de code
heeft gebouwd. Bronnen: de code op `main` (commit `7c7c646`, live in productie sinds 7 december), de
documenten in `docs/`, de migratiekoppen, alleen-lezen-queries op de productiedatabase (7 december 2026)
en de meetrapporten van de afgelopen weken. Daarna hebben twee onafhankelijke controleurs (ook AI) elk
getal tegen de bron gelegd en het geheel op volledigheid en balans gelezen; hun correcties zijn verwerkt.

**Let op de belangenverstrengeling:** de schrijver is ook de bouwer, en de controleurs zijn AI. Lees de
oordelen kritisch en controleer de bronnen; de feiten zijn bedoeld om na te rekenen. Investering, uren
en runway staan bewust niet in dit document.

**Labels**
- **Live**: staat op `main` en draait in productie.
- **Gebouwd, uit**: de code bestaat, maar staat achter een schakelaar, is niet gepland of niet aangesloten.
- **Gemeten**: met een getal en een meetbron. Let op de steekproef.
- **Geschat / aangenomen**: geen meting; zo benoemd.
- **Ontbreekt**: bestaat niet.

## Begrippen

| Begrip | Betekenis |
|---|---|
| Cadans | Hoe vaak een analyse draait: wekelijks, tweewekelijks of maandelijks, per advertentiekanaal |
| Demoscenario's S1-S20 | Twintig bewust in de demodata gelegde problemen (Meta 4, LinkedIn 2, kanaaloverstijgend 3, Google 4, Microsoft 7), plus "stille" situaties waar de analyse níets mag melden |
| Gevonden / gemist / vals | Hoeveel van die problemen een analyse noemt, mist, of ten onrechte meldt. Kleine aantallen: één scenario verschil is vaak ruis |
| Proefbank | Een opstelling die opgeslagen AI-aanroepen opnieuw afspeelt met een ander model, onder dezelfde controles als productie, om modellen en besparingen eerlijk te vergelijken |
| Blinde lezing | Twee teksten zonder naam naast elkaar laten beoordelen, in beide volgordes; alleen een oordeel dat in beide volgordes hetzelfde is, telt |
| Poort | Een automatische controle die moet slagen vóór livegang |
| RLS (row-level security) | De database zelf weigert rijen van een ander bureau of een andere klant, ook als de app een fout maakt |
| Licentie | Pakket: basis (gratis) t/m enterprise. Growth (€ 1.249 per maand op de huidige site) is het eerste pakket met chat en eigen dashboardindelingen |
| OpenRouter | Eén tussenpartij die aanroepen naar verschillende AI-aanbieders doorstuurt |
| Safety retention | De AI-aanbieder mag prompts tijdelijk bewaren voor misbruikcontrole, niet om op te trainen |

---

## 1. In één alinea

Ctrl PPC is een dashboard- en AI-analyseplatform voor PPC-bureaus (Google Ads, Meta, LinkedIn,
Microsoft), gebouwd door een eigenaar die **zelf een PPC-bureau runt**, met een AI-assistent. Het
product is **breed gebouwd en zwaar getoetst op codeniveau** (honderden tests, databasegrenzen per bureau
en klant, een back-up met geslaagde herstelproef, browsercontroles), maar **nog niet bewezen op actuele
data en niet bij een betalende klant**. Er draait vandaag **geen enkele live koppeling** met een
advertentieplatform; wel staat er **14 maanden echte Google-historie** van het eigen bureau in de
database (62 accounts, februari 2025 t/m april 2026). Alle kwaliteitsmetingen van de huidige AI-analyses
zijn gedaan op **één demo-klant** die door dezelfde hand is ontworpen als de toetsen, met kleine
steekproeven (1 tot 6 runs). De AI-kosten per analyse zijn gemeten en laag (€ 0,12 tot ongeveer € 0,30),
maar de kosten van handmatig gebruik en de **waarde voor een bureau** (bespaarde tijd,
betalingsbereidheid) zijn **niet gemeten**. Prijzen zijn nog niet besloten, en de publieke site loopt
daarin voor op het product.

---

## 2. Waar we staan met data en klanten

| Wat | Stand | Bron |
|---|---|---|
| Live koppelingen met advertentieplatforms | **Geen.** `agency_connections` heeft 0 rijen; geen OAuth-tokens in de vault | query; `docs/platformtoegang.md` ("Er draait nog geen enkele live koppeling") |
| Betalende klanten | **Geen.** Geen verkoopgesprek gevoerd, 0 demo-aanvragen | `docs/prijsadvies-2026-12.md` §5-6; query `demo_requests` |
| Bureaus in de database | 3: het eigen bureau (licentie basis) en 2 demobureaus (licentie growth) | query `agencies` |
| Accounts / klanten | 74: **70 Google Ads-accounts van het eigen bureau** (in één keer geïmporteerd op 3 aug 2026) en **4 demo-accounts** | query `accounts` |
| Historische echte data | **62 accounts met maanddata van februari 2025 t/m april 2026, samen ~€ 2,3 mln advertentiebudget.** Niet actueel, wel echt | query `ads_account_monthly` |
| Waarom de data in april stopt | De **toegang tot de gekoppelde Google Ads-accounts ging in april verloren** (bevestigd door de eigenaar); geen codefout. Van 17 april tot 14 november draaide geen sync | `docs/MASTERPLAN.md` (sectie 2.1); query `sync_runs` |
| Nachtelijke sync | Draait sinds 14 november elke nacht om 05:00 UTC en **faalt voor alle 70 accounts** ("geen credentials"): 1.680 mislukte runs. Ruis, geen schade | query `sync_runs`; `vercel.json` |
| Meta, LinkedIn, Microsoft | Code (sync, OAuth, analyse) gebouwd, **nooit tegen een echt account gedraaid** ("built, not yet tested on a live account"). Alleen demodata | `lib/marketing/tiers.ts`; queries `*_connections` |
| Demo-data | Gezaaid door `scripts/demo/seed-demo-client.ts`: Google vanaf jan 2025, Microsoft vanaf okt 2025, Meta en LinkedIn vanaf juni 2026, tot december 2026. De scenario's zijn er bewust in gezet | seed-script |
| Gebruikers | 2, allebei admin en platformbeheerder. De andere rollen zijn nooit in de praktijk gebruikt | query `user_roles` |

**Wat nodig is om live te gaan** (alleen door de eigenaar te doen, gepland na de oprichting van de bv):
Google brand verification van het Cloud-project en daarna Basic/Standard access; Meta Business
Verification en App Review (`ads_read`); het LinkedIn Advertising API-programma; Microsoft een
Entra-app en developer token (`docs/platformtoegang.md`).

**Lezen en schrijven.** De code **leest alleen** en schrijft naar geen enkel advertentieplatform. Let op:
Google en Microsoft kennen geen toestemming die alleen leesrecht geeft, dus een bureau geeft daar
technisch schrijfrecht; dat er niets geschreven wordt, is een eigenschap van de code. Meta (`ads_read`)
en LinkedIn vragen alleen leesrecht (`docs/platformtoegang.md`).

**Gevolg voor alles hieronder:** het eigen bureau zit op licentie basis (geen chat, geen eigen
indelingen), dus de nieuwste functies zijn alleen op de demo te zien, en elke recente kwaliteitsmeting is
een meting op de demo.

---

## 3. Wat het product kan

### 3.1 Pagina's en functies

| Onderdeel | Stand | Opmerking |
|---|---|---|
| **Vandaag** (cross-client triage: wat is kapot, welke beslissingen wachten) | Live | Rolafhankelijk: platformbeheer krijgt een eigen weergave |
| **Portfolio** (jaarscorebord over klanten) | Live | |
| **Klanten** (klantkaarten) | Live | Volgens het eigen commentaar "niet de volledige fase 4" |
| **Klantpagina** met 11 tabbladen: Overzicht, Campagnes, Prognose, Analyseren, Bevindingen, Sprintplanning, Rapportage, Doelen & voortgang, Second Opinion, Bestanden, Instellingen | Live | Per kanaal een weergave (alleen kanalen die de klant heeft) |
| **Nieuwe weergave** van het Overzicht | Gebouwd, standaard aan (16 december 2026) | Keuze per gebruiker; zonder keuze de nieuwe weergave, wie zelf "oud" koos houdt die |
| **Dashboard-indelingen** (fase 0-5) | Live | Zie 3.2 |
| **Sparren-knop** (chat met de cijfers van de klant) | Live vanaf licentie growth | De context bevat nu alleen Google-cijfers; verbetering in de bouw (zie §11) |
| **PDF's van de analyses** | Live | PDF-controle laatst gedraaid op 6 december: 12 combinaties (Google, Meta, LinkedIn op de demo) schoon; Microsoft en het klantrapport zitten niet in die controle |
| **Klantrapport** | Live | 28 rapporten in de database (laatste 13 november) |
| **Beheer** (gebruikers, rollen, indelingen, AI-kosten) | Live | Zegt zelf "LIVE-ONGETEST" voor het gebruikersbeheer met echte bureaus |
| **Code Rood** (alarm bij acute problemen) | Gebouwd, uit | Niets roept de detectie aan; 0 meldingen |
| **God View** (anonieme benchmark over bureaus) | Gebouwd, uit | Opent pas bij minimaal 4 bureaus per cel; er is er 1 echt |
| **Onboarding** van een nieuw bureau, zelf afrekenen, aanmelden | Ontbreekt | Tabel `client_onboarding` leeg, geen UI |
| **GA4** | Ontbreekt | Staat op `gebouwd: false` |
| Rollen | Live | 6 rollen (admin, performance_marketeer, beurs_manager, brand_strateeg, it, viewer) als rechtensets, met klantscope |
| Licenties | Live (prijzen oud) | Basis t/m Enterprise; ongeveer de helft van de beloofde tier-features staat in de code op `gebouwd: false` en op de site als "Coming soon" |

### 3.2 Dashboard-indelingen (gebouwd 6 december, live sinds 7 december 2026)

- **Sjabloonvoorstel per klant** (E-commerce, Leadgen B2B, Lokaal, Beurs, Standaard, Management) met een
  reden in één regel. Meting op 6 december, na de laatste regelwijziging (`scripts/meet-sjabloonvoorstel.ts`):
  36 E-commerce, 25 Standaard (waarvan 15 zonder cijfers), 8 Leadgen B2B, 4 Lokaal, 1 Beurs. Bij 44 van
  de 64 klanten met instellingen ontbreekt de niche, wat het voorstel verzwakt.
- **Kanaaltaal:** een klant zonder omzet ziet Leads/CPL of Conversies/CPA in plaats van "Omzet € 0".
- **Bulklijst "Indelingen"** in het beheer.
- **Blokken-renderer** (16 blokken, migratie 119). Standaard is ongewijzigd ten opzichte van het oude
  Overzicht; de cijfercontrole bewaakt dat.
- **Editor** (licentie growth en hoger): blokken aan/uit, slepen, metric per blok, "niet voor klant".
- **Bureaustandaard** (alleen admin) met proefrun.
- **Nog geen gebruik:** de tabel `dashboard_indelingen` heeft 0 rijen.

---

## 4. De AI-analyses: hoe ze werken

- **Cadansen per kanaal:** wekelijks, tweewekelijks en maandelijks voor Google, Meta, LinkedIn en
  Microsoft. Daarnaast een cross-channel-synthese, portfoliosynthese, master-synthese, klantrapport,
  zoektermanalyse, chat en 30+ losse deep-dive-routes.
- **Modelkeuze via niveaus:** elke aanroep kiest licht, midden of zwaar; welk model daarachter zit (met
  een terugval bij een andere aanbieder) staat op één plek (`lib/analysis/model-registratie.ts`). Een
  model wisselen kan alleen na een vergelijkende meting (proefbank). Alles loopt via OpenRouter met
  `data_collection: deny`; het standaard databeleid is safety retention.
- **Voorberekende feiten:** de code berekent waar mogelijk zelf (vergelijkingen met de vorige periode,
  sectorbenchmark-labels, beursedities op gelijke afstand tot de beursdag, een creative-tabel voor Meta)
  en geeft die aan het model, zodat het minder zelf rekent.
- **Controles:** schemavalidatie met herstelronde, een kwaliteitspoort op de maandanalyse, een
  entiteitspoort, een brondata-toets die getallen terugzoekt in de data, en een cijferpoort in de
  synthese. De brondata-toets **markeert** in de wekelijkse analyse maar **blokkeert niet**, en is grof:
  volgens zijn eigen meting komt ~70% van verzonnen bedragen onder € 100 erdoor, en 41% van ronde bedragen
  tussen € 500 en € 5.000 (`lib/analysis/brondata-toets.ts`). Een tekst zonder markering is dus geen
  bewijs dat alle getallen kloppen.
- **Evaluatieset:** de demoscenario's, gescoord met regels op de tekst.
- **Planning:** **uit.** Alle analyses zijn met de hand gestart (besluit eigenaar: pas aan met echte
  klanten).

---

## 5. Hoe goed zijn de analyses?

**Eerst de beperking, want die weegt het zwaarst.** Alle recente metingen zijn op **demo-greentech**: een
demo-klant waarvan de scenario's door dezelfde hand zijn ontworpen als de toetsen die ze vinden. Meestal
**1 run per cadans**, soms 2 tot 6 herhalingen. Blinde vergelijkingen zijn gelezen door taalmodellen,
niet door mensen. Een hoge demoscore zegt vooral dat de analyse vindt wat erin gelegd is; over echte
accounts zegt hij weinig.

**Op echte accounts:** in april 2026 draaiden wekelijkse en tweewekelijkse analyses op 5 accounts van het
eigen bureau en maandanalyses van april t/m augustus op 8 accounts, op toen nog actuele data maar met
**oudere modellen en prompts**. Die zijn niet tegen een scenarioset gescoord en de kosten van april zijn
niet gelogd. **Op de huidige versie heeft geen enkele analyse op een echt account gedraaid**
(`sop_analysis_output`).

| Meting | Uitkomst (gevonden / gemist / vals) | Steekproef | Bron |
|---|---|---|---|
| Google, drie cadansen samen, vóór → na vijf reparaties | 4/4/1 → 5/3/0; kosten € 0,58 → € 0,49 | 1 run per cadans ("richting, niet bewijs") | `docs/meting-google-reparaties-2026-12.md` |
| Google-doorlichting (vóór de reparaties) | Oordeel van de doorlichting: wekelijks 5/10, tweewekelijks 4/10, maandelijks 4/10 | 1 run, deels kapotte demo-seed | `docs/onderzoek-2026-12/google-analyse-doorlichting.md` |
| Meta wekelijks met creative-tabel | 4/0/0 en 4/0/1. Zonder tabel: 3/1/0 (ochtend) en 1/3/0 (middag; de lagere score kwam door context van eerdere meetruns) | 2 + 2 runs | `docs/meting-weekly-compact-meta-2026-12.md` |
| LinkedIn wekelijks | 0/2/0 | 1 run | `docs/onderzoek-2026-12/meta-linkedin-naar-google-niveau.md` |
| Microsoft maandelijks | 7/0/0 | 1 run | idem |
| Cross-channel (lichte variant) | 1/18/0, niet uitgezocht; de volledige synthese weigerde op de demo | 1 run | idem; `docs/proefbank-uitslag-2026-12.md` |
| Zwaar model, twee kandidaten vergeleken | Gelijk aantal gevonden, 3 tegen 9 vals. Blinde lezing: wekelijks en tweewekelijks 6-0 voor het huidige model, maandelijkse sprintplanning 2-2-2 (geen verschil); 16 van 18 oordelen hielden stand bij het omwisselen | 6 runs | `docs/proefbank-uitslag-2026-12.md` |
| Zoektermen (25 gelabelde demotermen) | Modelpad 60 van 75 juist, 0 valse negatives; een goedkoper beslismodel 45 van 75 (niet aangezet) | 3 runs | idem |
| Slagingspercentage analyseruns (alle tijd, vrijwel alleen demo) | Maandelijks ~80% (133/33; ~21 mislukt ná betaalde stappen), wekelijks 85% (33/6), tweewekelijks 87% (26/4). Sinds 1 november: wekelijks 17/0, tweewekelijks 12/0, maandelijks 29/7 | | query `generation_jobs` |

**Wat sterk is (op de demo):**
- Google vindt de meeste scenario's, en sinds de reparaties zonder valse acties op de stille scenario's.
- Meta wekelijks vindt met de creative-tabel 4 van de 4 scenario's uit de **data** in plaats van uit
  context van eerdere runs. Hoeveel de tabel oplevert, is met 2 runs niet hard te zeggen; de richting
  (data voorberekenen werkt beter dan aan de prompt draaien) komt in meerdere metingen terug.
- Drie echte fouten zijn via de proefbank gevonden en gerepareerd (afkappen van het zware model, een
  schemafout, zoektermen die onder het strikte beleid niets opleverden).

**Wat zwak of onbewezen is:**
- **Meta, LinkedIn en Microsoft zijn dunner dan Google:** geen zware maandstap, zeven verrijkingslagen
  alleen voor Google, en hun synclaag wijkt op punten af van de officiële API-documentatie en is nooit
  tegen een echte respons getoetst.
- **Getallen zonder herleiding** komen voor (bij Microsoft gemeten 3 tot 7 per tekst), en de toets erop
  is grof (zie §4).
- De **zelfscore** van de maandeindlaag (begint op 9,2 en trekt af) is geen meting.
- Niet gemeten: ketengedrag (een fout die door de stappen werkt), de syntheses, chat, deep dives, het
  klantrapport, en **alles op echte, actuele data met de huidige versie**.
- De scorer zelf is een foutbron gebleken (juiste zinnen afgerekend; voor Meta en LinkedIn weinig
  "mag-niet"-regels).

---

## 6. Kosten en marge

| Wat | Waarde | Soort | Bron |
|---|---|---|---|
| AI-kosten per analyserun | € 0,12 tot ~€ 0,30; met een inmiddels gerepareerde afkapfout liepen twee tweewekelijkse runs op tot € 0,64-0,67 | Gemeten, 1 meting per type, demo (de ~€ 0,30 is herrekend zonder de fout) | `docs/proefbank-uitslag-2026-12.md` |
| Per account per maand, alleen de cadansen | ~€ 1,40 (alleen Google), ~€ 3 (Google + Meta), ~€ 6,50 (vier kanalen) | Afgeleid uit de metingen | idem |
| Inclusief handmatig gebruik (rapport, chat, deep dives, zoektermen) | € 2,40 tot € 7,63 normaal, € 4,79 tot € 11,35 ongunstig | **Aanname**: handmatig gebruik is nooit gemeten | `docs/onderzoek-2026-12/ai-kosten-en-marge.md` |
| Besparingen | Compacte weekstap: Meta-weekrun −22% met gelijke kwaliteit tegen een controlerun; Microsoft compact gemeten −17% op de stap, maar het meetscript gaf "niet geslaagd" op twee regels (zie §8). Lichtere extractie geslaagd | Gemeten (lokaal) | `docs/proefbank-besparingen-2026-12.md`, `docs/meting-weekly-compact-meta-2026-12.md` |
| Aan in productie | Volgens de eigenaar en de Vercel-instellingen aan sinds 6 december; in productie nog niet nagemeten | | |
| Totaal AI-verbruik tot nu toe | € 32,37 gelogd (augustus-december). Alleen de 37 rijen sinds 6 december (€ 1,76) komen uit de afrekening van OpenRouter; de rest is tokens × lijstprijs. Chat heeft geen bedrag, vóór 18 juli is niets gelogd. Vrijwel alle december-uitgaven zijn meet- en demowerk | Gelogd, grotendeels geschat | query `llm_usage` |
| Marge na AI-kosten | 69-93% bij normaal gebruik, slechtst 33% | **Geschat**; support- en founderuren niet begroot | `ai-kosten-en-marge.md` |
| Kostenplafond | Eén globale grens, standaard uit; geen plafond per pakket of op handmatige routes | Feit | `lib/analysis/uitgavenplafond.ts` |
| Risico | Een leeg OpenRouter-tegoed legt alle bureaus tegelijk stil | Feit | idem |

**De waarde voor een bureau is geschat, niet gemeten:** € 25-35 per maand voor een klein Google-account,
€ 110-135 voor een middenaccount, € 360-550 voor 3 à 4 kanalen (aannames over uren per taak). Het eigen
prijsadvies oordeelt: *"vandaag is het product alleen een betaalde pilot waard."*

---

## 7. Techniek, beveiliging, bedrijfsvoering

| Onderwerp | Stand |
|---|---|
| Stack | Next.js 16, React 19, Supabase (PostgreSQL 17), Vercel, OpenRouter |
| Datascheiding | 150 tabellen, **allemaal met RLS**. Bureau- en klantgrens in de database (migraties 114-118, gedraaid 6 december na een eigen veiligheidsonderzoek van 5 december; dat rapport zelf staat niet in de repo). De toegangscontrole staat altijd aan |
| Rechten | 6 rollen als rechtensets plus klantscope; een test eist dat elke beheerroute de bureaugrens toetst |
| Back-up | Gepland elke nacht om 03:00 UTC (GitHub voert het soms uren later uit): versleuteld (pg_dump, GPG), 35 dagen bewaard bij GitHub; maandelijkse **herstelproef in een lege database met zelftest**. Eerste echte geplande dump op 7 december; de herstelproef is één keer volledig geslaagd (6 december, gestart via een push) |
| Niet in de back-up | Bestanden in storage (91 objecten: rapport-PDF's, logo's) en de vault. Alles staat bij GitHub; een kopie daarbuiten is beschreven maar niet ingericht. Zonder de privésleutel, die offline bewaard moet worden, is elke dump onbruikbaar |
| Poorten | Code (hygiëne, typecheck, ~509 testbestanden, demoscenario's, build), database (rechten, RLS-scheiding tussen bureaus en klanten, unieke sleutels), browser (rookproef op 390 px, cijfercontrole tussen pagina's). Kaartoverloop en PDF-controle zijn losse controles. Een poort die niet draait telt als **niet groen**; de databaseset eindigt daardoor structureel op "niet groen", omdat de analysepoort zonder geplande analyses niet draait |
| Werkwijze vóór livegang | In de sessies van 6-7 december zijn code-, browser- en databasepoorten, kaartoverloop en PDF-controle vóór elke livegang lokaal gedraaid (logs in de werkmap van de assistent, niet in de repo). Voor eerdere livegangen is dat niet na te gaan |
| CI | Draait alleen op pull requests, en de laatste pull request is van 20 augustus: alle 104 commits sinds 1 november staan rechtstreeks op `main`. CI heeft in de praktijk nooit iets tegengehouden |
| Codekwaliteit | 199 lintfouten als basislijn (vooral React-hooks-regels); een "ratel" laat er geen bijkomen |
| Documentatie | Delen lopen achter: de kop van `lib/auth/roles.ts` beschrijft nog de toestand zonder databasegrens; het masterplan stopt in augustus. Voor de datascheiding zijn migraties 114-119 de bron |
| Privacy | Subverwerkers gedocumenteerd (`docs/subverwerkers.md`); klant- en campagnenamen gaan mee naar de AI-aanbieders (alleen geheimen en e-mailadressen worden gemaskeerd) |
| Rechtsvorm | De bv is nog niet opgericht; de platformtoegang wacht daarop. Concept-AV en privacyverklaring hebben plaatshouders (KvK, btw) en zijn niet juridisch getoetst |
| Staging | **Geen aparte testdatabase**: proefgebruikers van de poorten worden in productie aangemaakt en opgeruimd |
| Ontwikkeling | Eén eigenaar met een AI-assistent; alle commits van de assistent; veel parallelle werkkopieën |

---

## 8. Gemaakte keuzes

**Product en richting**
- Ctrl PPC **leest alleen** en voert niets uit op advertentieplatforms; het staat naast tools als Optmyzr
  of Opteo, niet in plaats daarvan.
- **Geen CRM-koppeling.** E-commerce (Shopify, WooCommerce) staat op de roadmap.
- **Geen Looker Studio-achtige vrijheid** in het dashboard: vaste blokken, sjablonen en een beperkte
  editor in plaats van vrije grafieken (besluit eigenaar, december; mondeling, nog niet in de repo
  vastgelegd).
- **Bouwen op documentatie en demodata** zonder op een klant te wachten; nooit hardcoden op een klant
  (augustus).
- **Geen launching customer** voordat de productvolwassenheid duidelijk is (augustus). Zie §9 punt 2 voor
  de spanning die dit oplevert.

**AI en kosten**
- Een model wisselt **alleen na een vergelijkende meting**, een controle van het databeleid en akkoord
  van de eigenaar.
- **Geplande analyses uit** tot er echte klanten zijn ("op demo is elke geplande analyse weggegooid
  geld").
- Besparingen gaan in principe alleen aan na een geslaagde meting; twee voorstellen zijn na meting
  afgewezen. **Eén uitzondering:** de compacte weekstap staat ook voor Microsoft aan, hoewel het
  meetscript daar op twee regels "niet geslaagd" gaf (meer niet-herleidbare getallen: 4,7 tegen 3,3;
  kleinere tokenwinst). Hij vond wel meer en las blind gelijk. Na de eerste echte Microsoft-runs wordt dat
  nagekeken.
- Een goedkoper beslismodel voor zoektermen is gebouwd maar **niet aangezet** (scoorde slechter).

**Dashboard (december)**
- Sjablonen en kanaaltaal voor iedereen; eigen indeling, "niet voor klant" en bureaustandaard vanaf
  licentie growth.
- Lokaal-sjabloon alleen bij een echt lokale niche, en vóór de omzetregel tenzij er een webshopsignaal is.
- De nieuwe Overzicht-weergave staat nog standaard uit.

**Bedrijf**
- **API-koppelingen pas na de oprichting van de bv** (besluit eigenaar, december; nog niet in de repo
  vastgelegd).
- **Prijzen worden nog besproken.** Op de site staat de oude ladder (€ 0 / € 749 / € 1.249 / € 1.999 /
  € 2.999 / maatwerk) met credits die in de code niet bestaan. Het prijsadvies van 6 december (Start
  € 349, prijs per extra account, pilot € 299 per maand) en een alternatief uit het
  positioneringsonderzoek (betalen per analyse) zijn **niet doorgevoerd en niet besloten**.

---

## 9. Grootste risico's en wat onbewezen is

Op volgorde van gewicht, naar het oordeel van de schrijver:

1. **Geen live data en geen klant.** Alles is gebouwd en getoetst zonder dat er actuele data
   binnenstroomt. De eerste echte koppeling zal fouten blootleggen die op de demo onzichtbaar zijn (de
   Meta/LinkedIn-synclaag is daar het duidelijkste voorbeeld van). De platformgoedkeuringen hebben
   doorlooptijden die niet in eigen hand zijn.
2. **Waarde en prijs zijn niet getoetst.** Geen enkel gesprek met een bureau; tijdwinst en
   betalingsbereidheid zijn aannames. Dit botst met het besluit van augustus om geen launching customer te
   nemen voordat de productvolwassenheid duidelijk is: zonder klant komt dat bewijs er niet.
3. **De meetgrond is smal en door de bouwer zelf ontworpen.** Eén demo-klant, scenario's en toetsen van
   dezelfde hand, kleine steekproeven, AI-lezers in plaats van mensen. De kwaliteit van de huidige versie
   op echte accounts is onbekend.
4. **Multichannel is ongelijk.** De belofte is vier kanalen; de diepte zit vooral bij Google.
5. **De publieke site loopt voor op het product:** een oude prijsladder, credits die niet bestaan,
   "Coming soon"-functies en een ROI-calculator op de homepage die volgens het eigen prijsadvies ongeveer
   twee keer te hoog rekent. Wie vandaag de site bekijkt, krijgt een rooskleuriger beeld dan dit document.
6. **Kostenbeheersing:** geen plafond per pakket of op handmatige routes; één leeg tegoed raakt iedereen.
7. **Schaal:** de nachtsync haalt ongeveer 70 Google-accounts per nacht en 3-10 voor Meta/LinkedIn,
   zonder wachtrij; het eerste bureau van formaat zit daar al tegenaan. De analysecron (nog uit) is
   ingesteld op 28 analyses per week; dat is te verruimen, maar de echte grens is niet gemeten.
8. **Eén advertentieaccount per klant:** `accounts.client_id` is uniek. Nodig vóór de eerste echte
   multichannelklant; een begrensde bouwtaak.
9. **Bedrijfsvoering:** geen staging-database, CI die in de praktijk niet draait (geen pull requests),
   storage niet in de back-up, één ontwikkelaar met een AI-assistent, achterlopende documentatie.
10. **Ruis in productie:** de nachtelijke sync faalt elke nacht 70 keer; 1.355 open taken in de database
    (op de demo met dubbelingen).

---

## 10. Open besluiten voor de eigenaar

- Prijzen en pakketten (oude ladder, prijsadvies of het alternatieve model), pilotvoorwaarden, en of
  credits blijven. En wanneer de site daarop wordt aangepast.
- Wanneer de platformtoegang wordt aangevraagd (na de bv) en met welk kanaal eerst.
- Of de 70 accounts van het eigen bureau de eerste echte testgrond worden zodra Google weer gekoppeld is,
  en of de bestaande historie (14 maanden, 62 accounts) al eerder als teruggetoetste meetgrond dient.
- De nieuwe Overzicht-weergave standaard aan of niet.
- Of en wanneer de geplande analyses aangaan (nu: pas met echte klanten).
- Een kostenplafond per pakket.

---

## 11. Waar nu aan gewerkt wordt (7 december 2026)

- **Meekijkers** (rol viewer) krijgen de data van blokken die voor hen verborgen zijn ook via de API niet
  meer (in de bouw).
- **Overzicht en sparren-knop:** gelijke omlijning in "Bijdrage per kanaal", een rustiger logboek dat
  lager staat, Gezondheid en pacing hoger, Wat nu ook op Vandaag, en een sparren-knop die alle kanalen,
  de laatste bevindingen, de beursstatus en de open voorstellen kent (in de bouw).
- Daarna voorgesteld: storage in de back-up, een melding bij een mislukte back-up, de echte bugs uit de
  lintfouten, de nachtelijke sync niet laten draaien voor accounts zonder koppeling, een cijfercontrole
  op de vrije tekst van de wekelijkse analyses, en Meta/LinkedIn/Microsoft verder op Google-niveau.

---

## 12. Vragen om met Gemini en Copilot te bespreken

1. Gegeven dat er geen live data is: wat is de **snelste route naar bewijs** (het eigen bureau als eerste
   gebruiker, één kanaal, een betaalde pilot), en kan de bestaande historie (14 maanden, 62 accounts) al
   als teruggetoetste meetgrond dienen voordat er nieuwe API-toegang is?
2. Is de **meetaanpak** (demoscenario's, regels op tekst, proefbank met blinde AI-lezers) goed genoeg om
   modelkeuzes en besparingen op te baseren, en hoe maak je hem onafhankelijker van de bouwer?
3. Welk **prijsmodel** past bij een product dat nog geen bewezen tijdwinst heeft: lage pilot, per
   account, of per analyse? En wat moet er van de site af tot dat besloten is?
4. Moet de focus eerst op **Google-diepte** (waar de kwaliteit nu zit) of op **multichannel-breedte**
   (de belofte)?
5. Welke **bedrijfsvoeringsrisico's** (geen staging, CI zonder pull requests, één ontwikkelaar met AI)
   moeten opgelost zijn vóór de eerste betalende klant?
6. Is het besluit "geen launching customer voordat het product volwassen is" nog houdbaar, of is een
   eerste klant juist de manier om volwassenheid te bepalen?
7. Wat ontbreekt in dit beeld? Welke vraag zou een kritische investeerder of bureau-eigenaar stellen die
   hier niet beantwoord wordt?

---

## Bronnen

- Code: `main` op commit `7c7c646` (`app/`, `lib/`, `components/`, `scripts/`), `AGENTS.md`.
- Migraties en database: `scripts/migrations/114-119_*.sql` (koppen), alleen-lezen-queries op productie
  (7 december 2026) op `agencies`, `accounts`, `agency_connections`, `*_connections`, `sync_runs`,
  `client_sync_status`, `ads_account_monthly`, `fact_core`, `sop_analysis_output`, `generation_jobs`,
  `llm_usage`, `dashboard_indelingen`, `user_roles`, `sop_tasks`, `storage.objects`.
- Metingen: `docs/proefbank-uitslag-2026-12.md`, `docs/proefbank-besparingen-2026-12.md`,
  `docs/meting-google-reparaties-2026-12.md`, `docs/meting-weekly-compact-meta-2026-12.md`.
- Onderzoek: `docs/onderzoek-2026-12/google-analyse-doorlichting.md`,
  `docs/onderzoek-2026-12/meta-linkedin-naar-google-niveau.md`,
  `docs/onderzoek-2026-12/ai-kosten-en-marge.md`, `docs/onderzoek-2026-12/positionering-adoptie.md`.
- Bedrijf: `docs/prijsadvies-2026-12.md`, `lib/marketing/tiers.ts`, `docs/platformtoegang.md`,
  `docs/subverwerkers.md`, `docs/MASTERPLAN.md` (§1, §2.1, §11, §16, §17; laatste sectie augustus 2026).
- Back-up: `.github/workflows/backup.yml`, GitHub Actions-runs van 6 en 7 december 2026.
