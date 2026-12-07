# Ctrl PPC: stand van zaken (7 december 2026)

Dit document is geschreven om met andere AI-assistenten (Gemini, Copilot) en mensen te sparren over waar
Ctrl PPC staat. Het probeert eerlijk te zijn: wat werkt, wat niet, wat gemeten is en wat aangenomen.

**Hoe het tot stand kwam.** Geschreven door de AI-assistent (Claude) die het grootste deel van de code
heeft gebouwd, op basis van: de code op `main` (commit `7c7c646`), de documenten in `docs/`, de
migratiekoppen, alleen-lezen-queries op de productiedatabase (7 december 2026), en de meetrapporten van
de afgelopen weken. Elke bewering heeft een bron (bestand, query of meetdocument) in de lijst onderaan of
tussen haakjes. **Let op de belangenverstrengeling:** de schrijver is ook de bouwer. Lees de oordelen
kritisch en controleer de bronnen; de feiten zijn bedoeld om na te rekenen.

**Labels in dit document**
- **Live**: staat op `main` en draait in productie.
- **Gebouwd, uit**: de code bestaat, maar staat achter een schakelaar, is niet gepland of niet aangesloten.
- **Gemeten**: met een getal en een meetbron. Let op de steekproef.
- **Geschat / aangenomen**: geen meting; zo benoemd.
- **Ontbreekt**: bestaat niet.

---

## 1. In één alinea

Ctrl PPC is een dashboard- en AI-analyseplatform voor PPC-bureaus (Google Ads, Meta, LinkedIn, Microsoft).
Het product is **breed gebouwd en zwaar getoetst op codeniveau** (honderden tests, databasegrenzen per
bureau en klant, een back-up met geslaagde herstelproef, browsercontroles), maar **nog niet bewezen op
echte, actuele data en niet bij een betalende klant**. Er draait vandaag **geen enkele live koppeling**
met een advertentieplatform. Alle kwaliteitsmetingen van de AI-analyses zijn gedaan op **één demo-klant**
die door dezelfde hand is ontworpen als de toetsen, met kleine steekproeven (1 tot 6 runs). De
AI-kosten zijn per run gemeten en laag (€ 0,12 tot € 0,26 per analyse), maar de kosten van handmatig
gebruik en de waarde voor een bureau (bespaarde tijd, betalingsbereidheid) zijn **niet gemeten**. Prijzen
zijn nog niet besloten.

---

## 2. Waar we staan met data en klanten

| Wat | Stand | Bron |
|---|---|---|
| Live koppelingen met advertentieplatforms | **Geen.** `agency_connections` heeft 0 rijen; geen OAuth-tokens in de vault | query; `docs/platformtoegang.md` ("Er draait nog geen enkele live koppeling") |
| Betalende klanten | **Geen.** Geen verkoopgesprek gevoerd, 0 demo-aanvragen | `docs/prijsadvies-2026-12.md` §5-6; query `demo_requests` |
| Bureaus in de database | 3: het eigen bureau (licentie basis) en 2 demobureaus (licentie growth) | query `agencies` |
| Accounts / klanten | 74: **70 Google Ads-accounts van het eigen bureau** (in één keer geïmporteerd op 3 aug 2026) en **4 demo-accounts** | query `accounts` |
| Actualiteit van de echte data | De Google-data van het eigen bureau **stopt in april 2026** (laatste geslaagde sync 17 april 2026). Ruim 7 maanden oud | query `ads_account_monthly`, `sync_runs` |
| Nachtelijke sync | Draait elke nacht om 05:00 UTC en **faalt sinds 14 november voor alle 70 accounts** ("geen credentials"): 1.680 mislukte runs | query `sync_runs`; `vercel.json` |
| Meta, LinkedIn, Microsoft | Code (sync, OAuth, analyse) gebouwd, **nooit tegen een echt account gedraaid** ("built, not yet tested on a live account"). Alleen demodata | `lib/marketing/tiers.ts`; queries `*_connections` |
| Demo-data | Gezaaid door `scripts/demo/seed-demo-client.ts`: Google vanaf jan 2025, Meta en LinkedIn vanaf juni 2026, tot december 2026. De scenario's (S1-S20) zijn er bewust in gezet | seed-script |
| Gebruikers | 2, allebei admin en platformbeheerder. De andere rollen zijn nooit in de praktijk gebruikt | query `user_roles` |

**Wat nodig is om live te gaan** (alleen door de eigenaar te doen, gepland na de oprichting van de bv):
Google brand verification van het Cloud-project en daarna Basic/Standard access; Meta Business
Verification en App Review (`ads_read`); het LinkedIn Advertising API-programma; Microsoft een
Entra-app en developer token (`docs/platformtoegang.md`). De code **leest alleen**; hij schrijft naar
geen enkel advertentieplatform.

**Gevolg voor alles hieronder:** de nieuwste functies zijn alleen op de demo zichtbaar (het eigen bureau
zit op licentie basis: geen chat, geen eigen indelingen), en elke kwaliteitsmeting is een meting op de
demo.

---

## 3. Wat het product kan

### 3.1 Pagina's en functies

| Onderdeel | Stand | Opmerking |
|---|---|---|
| **Vandaag** (cross-client triage: wat is kapot, welke beslissingen wachten) | Live | Rolafhankelijk: platformbeheer krijgt een eigen weergave |
| **Portfolio** (jaarscorebord over klanten) | Live | |
| **Klanten** (klantkaarten) | Live | Volgens het eigen commentaar "niet de volledige fase 4" |
| **Klantpagina** met 11 tabbladen: Overzicht, Campagnes, Prognose, Analyseren, Bevindingen, Sprintplanning, Rapportage, Doelen & voortgang, Second Opinion, Bestanden, Instellingen | Live | Per kanaal een weergave (alleen kanalen die de klant heeft) |
| **Nieuwe weergave** van het Overzicht | Gebouwd, uit | Keuze per gebruiker; standaard staat de vertrouwde weergave aan |
| **Dashboard-indelingen** (fase 0-5, 6-7 december 2026) | Live | Zie 3.2 |
| **Sparren-knop** (chat met de cijfers van de klant) | Live vanaf licentie growth | Context bevat nu alleen Google-cijfers; verbetering in de maak (zie §9) |
| **PDF-rapporten** (analyses en klantrapport) | Live | PDF-kwaliteitscontrole: alle 12 combinaties schoon |
| **Beheer** (gebruikers, rollen, indelingen, AI-kosten) | Live | Zegt zelf "LIVE-ONGETEST" voor het gebruikersbeheer met echte bureaus |
| **Code Rood** (alarm bij acute problemen) | Gebouwd, uit | Niets roept de detectie aan; 0 meldingen |
| **God View** (anonieme benchmark over bureaus) | Gebouwd, uit | Opent pas bij minimaal 4 bureaus per cel; er is er 1 echt |
| **Onboarding** van een nieuw bureau, zelf afrekenen, aanmelden | Ontbreekt | Tabel `client_onboarding` leeg, geen UI |
| **GA4** | Ontbreekt | Staat op `gebouwd: false` |
| Rollen | Live | 6 rollen (admin, performance_marketeer, beurs_manager, brand_strateeg, it, viewer) als rechtensets, met klantscope |
| Licenties | Live (prijzen nog oud) | Basis/Foundation t/m Enterprise; ongeveer de helft van de beloofde tier-features staat in de code op `gebouwd: false` en op de site als "Coming soon" |

### 3.2 Dashboard-indelingen (gebouwd 6-7 december 2026)

- **Sjabloonvoorstel per klant** (E-commerce, Leadgen B2B, Lokaal, Beurs, Standaard, Management) met een
  reden in één regel. Meting op de 74 klanten: 36 E-commerce, 25 Standaard (waarvan 15 zonder cijfers),
  8 Leadgen B2B, 4 Lokaal, 1 Beurs. Bij 44 van de 64 klanten met instellingen ontbreekt de niche, wat
  het voorstel verzwakt.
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
  model wisselen kan alleen na een vergelijkende meting ("proefbank"). Alles loopt via OpenRouter met
  `data_collection: deny`; het standaard databeleid is "safety retention" (de aanbieder mag prompts
  tijdelijk bewaren voor misbruikcontrole).
- **Voorberekende feiten:** de code berekent waar mogelijk zelf (vergelijkingen met vorige periode,
  sectorbenchmark-labels, beursedities op gelijke afstand tot de beursdag, een creative-tabel voor Meta)
  en geeft die aan het model, zodat het minder zelf rekent.
- **Controles:** schemavalidatie met herstelronde, een kwaliteitspoort op de maandanalyse, een
  entiteitspoort, een brondata-toets die getallen terugzoekt in de data (markeert, blokkeert in de
  wekelijkse analyse niet), en een cijferpoort in de synthese.
- **Evaluatieset:** 20 demoscenario's (S1-S20) plus "stille" scenario's waar de analyse moet zwijgen,
  gescoord met regels op de tekst (gevonden / gemist / vals).
- **Planning:** **uit.** Alle analyses zijn met de hand gestart (besluit eigenaar: pas aan met echte
  klanten).

---

## 5. Hoe goed zijn de analyses?

**Eerst de beperking, want die weegt het zwaarst.** Alle metingen hieronder zijn op **demo-greentech**:
een demo-klant waarvan de scenario's door dezelfde hand zijn ontworpen als de toetsen die ze vinden.
Meestal **1 run per cadans**, soms 2 tot 6 herhalingen. Blinde vergelijkingen zijn gelezen door
taalmodellen, niet door mensen. Een hoge demoscore zegt dus vooral dat de analyse vindt wat erin is gelegd;
over echte accounts zegt hij weinig. Weekly en biweekly hebben **nooit op een echt account gedraaid**;
maandanalyses wel, op 8 accounts van het eigen bureau (juli-augustus 2026, oudere modellen, data tot april).

| Meting | Uitkomst (gevonden / gemist / vals) | Steekproef | Bron |
|---|---|---|---|
| Google, alle drie de cadansen, vóór → na vijf reparaties | 4/4/1 → 5/3/0; kosten € 0,58 → € 0,49 | 1 run per cadans ("richting, niet bewijs") | `docs/meting-google-reparaties-2026-12.md` |
| Google-doorlichting (vóór de reparaties) | Wekelijks 5/10, tweewekelijks 4/10, maandelijks 4/10 (oordeel van de doorlichting) | 1 run, deels kapotte demo-seed | `docs/onderzoek-2026-12/google-analyse-doorlichting.md` |
| Meta wekelijks met creative-tabel (nieuw, 6 december) | 4/0/0 en 4/0/1, tegen 1/3/0 zonder | 2 + 2 runs | `docs/meting-weekly-compact-meta-2026-12.md` |
| LinkedIn wekelijks | 0/2/0 | 1 run | `docs/onderzoek-2026-12/meta-linkedin-naar-google-niveau.md` |
| Microsoft maandelijks | 7/0/0 | 1 run | idem |
| Zwaar model, twee kandidaten vergeleken | Gelijk aantal gevonden, 3 tegen 9 vals; blinde lezing (beide volgordes) 6-0 en 6-0 voor het huidige model | 6 runs | `docs/proefbank-uitslag-2026-12.md` |
| Zoektermen (25 gelabelde demotermen) | Modelpad 60 van 75 juist, 0 valse negatives; een goedkoper beslismodel 45 van 75 (niet aangezet) | 3 runs | idem |
| Slagingspercentage maandruns | ~80% (133 afgerond, 33 mislukt; ~21 mislukten ná betaalde stappen) | alle tijd | query `generation_jobs` |

**Wat sterk is (op de demo):**
- Google: de meeste scenario's gevonden, sinds de reparaties geen valse acties op de "stille" scenario's.
- Meta wekelijks: van 1 naar 4 van de 4 scenario's met een voorberekende creative-tabel. Dat laat zien
  dat **data voorberekenen** meer oplevert dan aan de prompt draaien.
- Drie echte fouten zijn via de proefbank gevonden en gerepareerd (afkappen van het zware model, een
  schemafout, zoektermen die onder het strikte beleid niets opleverden).

**Wat zwak of onbewezen is:**
- **Meta, LinkedIn en Microsoft zijn dunner dan Google:** geen zware maandstap, zeven verrijkingslagen
  alleen voor Google, en hun synclaag wijkt op punten af van de officiële API-documentatie en is nooit
  tegen een echte respons getoetst.
- **Getallen zonder herleiding** komen voor (de wekelijkse analyse blokkeert ze niet; bij Microsoft
  gemeten 3 tot 7 per tekst).
- De **zelfscore** van de maandeindlaag (begint op 9,2 en trekt af) is geen meting.
- Niet gemeten: ketengedrag (een fout die door de stappen werkt), de syntheses, chat, deep dives, het
  klantrapport, en **alles op echte, actuele data**.
- De scorer zelf is een foutbron gebleken (juiste zinnen afgerekend; voor Meta en LinkedIn weinig
  "mag-niet"-regels).

---

## 6. Kosten en marge

| Wat | Waarde | Soort | Bron |
|---|---|---|---|
| AI-kosten per analyserun | € 0,12 tot € 0,26 (uitschieter € 0,67 door een inmiddels gerepareerde afkapfout) | Gemeten, 1 meting per type, demo | `docs/proefbank-uitslag-2026-12.md` |
| Per account per maand, alleen de cadansen | ~€ 1,40 (alleen Google), ~€ 3 (Google + Meta), ~€ 6,50 (vier kanalen) | Afgeleid uit de metingen | idem |
| Inclusief handmatig gebruik (rapport, chat, deep dives, zoektermen) | € 2,40 tot € 7,63 normaal, € 4,79 tot € 11,35 ongunstig | **Aanname**: handmatig gebruik is nooit gemeten | `docs/onderzoek-2026-12/ai-kosten-en-marge.md` |
| Besparingen die aan staan | Compacte weekstap (Meta-weekrun −22%, kwaliteit gelijk tegen een controlerun) en lichtere extractie | Gemeten | `docs/proefbank-besparingen-2026-12.md` |
| Totaal AI-verbruik tot nu toe | € 32,37 (juli-december), waarvan € 14,80 meetwerk | Gemeten | query `llm_usage` |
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
| Datascheiding | 150 tabellen, **allemaal met row-level security**. Bureau- en klantgrens in de database (migraties 114-119, gedraaid 6-7 december na een eigen veiligheidsonderzoek van 5 december). De toegangscontrole staat altijd aan |
| Rechten | 6 rollen als rechtensets plus klantscope; een test eist dat elke beheerroute de bureaugrens toetst |
| Back-up | Elke nacht versleuteld (pg_dump, GPG), 35 dagen bewaard bij GitHub; maandelijkse **herstelproef in een lege database met zelftest**. Eén keer volledig geslaagd (6 december), de nachtelijke dump draait sinds 7 december |
| Niet in de back-up | Bestanden in storage (91 objecten: rapport-PDF's, logo's) en de vault. Bewaring staat alleen bij GitHub |
| Poorten | Code (hygiëne, typecheck, ~509 testbestanden, demoscenario's, build), database (rechten, RLS-scheiding tussen bureaus en klanten, unieke sleutels), browser (rookproef op 390 px, cijfercontrole tussen pagina's, kaartoverloop, PDF-controle). Een poort die niet draait telt als **niet groen** |
| CI | Draait alleen op pull requests, en er is **sinds augustus geen pull request geweest**: alle 79+ commits sinds november staan rechtstreeks op `main`. De poorten zijn wel steeds lokaal gedraaid vóór elke livegang, maar CI heeft in de praktijk nooit iets tegengehouden |
| Codekwaliteit | 199 lintfouten als basislijn (vooral React-hooks-regels); een "ratel" laat er geen bijkomen |
| Privacy | Subverwerkers gedocumenteerd (`docs/subverwerkers.md`); klant- en campagnenamen gaan mee naar de AI-aanbieders (alleen geheimen en e-mailadressen worden gemaskeerd); concept-AV en privacyverklaring, nog niet juridisch getoetst |
| Staging | **Geen aparte testdatabase**: proefgebruikers van de poorten worden in productie aangemaakt en opgeruimd |
| Ontwikkeling | Eén eigenaar met een AI-assistent; alle commits van de assistent |

---

## 8. Gemaakte keuzes

**Product en richting**
- Ctrl PPC **leest alleen** en voert niets uit op advertentieplatforms; het staat naast tools als Optmyzr
  of Opteo, niet in plaats daarvan.
- **Geen CRM-koppeling.** E-commerce (Shopify, WooCommerce) staat op de roadmap.
- **Geen Looker Studio-achtige vrijheid** in het dashboard: vaste blokken, sjablonen en een beperkte
  editor in plaats van vrije grafieken (besluit eigenaar, december).
- **Bouwen op documentatie en demodata** zonder op een klant te wachten; nooit hardcoden op een klant.
- **Geen launching customer** voordat de productvolwassenheid duidelijk is (augustus).

**AI en kosten**
- Een model wisselt **alleen na een vergelijkende meting**, een controle van het databeleid en akkoord
  van de eigenaar.
- **Geplande analyses uit** tot er echte klanten zijn ("op demo is elke geplande analyse weggegooid geld").
- Besparingen alleen aan na een geslaagde meting; twee voorstellen zijn na meting afgewezen.
- Een goedkoper beslismodel voor zoektermen is gebouwd maar **niet aangezet** (scoorde slechter).

**Dashboard (december)**
- Sjablonen en kanaaltaal voor iedereen; eigen indeling, "niet voor klant" en bureaustandaard vanaf
  licentie growth (advies, door de eigenaar overgenomen).
- Lokaal-sjabloon alleen bij een echt lokale niche, en vóór de omzetregel tenzij een webshopsignaal.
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
2. **De meetgrond is smal en door de bouwer zelf ontworpen.** Eén demo-klant, scenario's en toetsen van
   dezelfde hand, kleine steekproeven, AI-lezers in plaats van mensen. De kwaliteit op echte accounts is
   onbekend.
3. **Waarde en prijs zijn niet getoetst.** Geen enkel gesprek met een bureau; tijdwinst en
   betalingsbereidheid zijn aannames; de prijslijst op de site loopt achter op het eigen advies.
4. **Multichannel is ongelijk.** De belofte "vier kanalen" staat; de diepte is er vooral voor Google.
5. **Eén accountregel per klant.** `accounts.client_id` is uniek: een klant met meerdere
   advertentieaccounts per kanaal past nog niet. Nodig vóór de eerste echte multichannelklant.
6. **Kostenbeheersing:** geen plafond per pakket of op handmatige routes; één leeg tegoed raakt iedereen.
7. **Bedrijfsvoering:** geen staging-database, CI die in de praktijk niet draait (geen pull requests),
   storage niet in de back-up, één ontwikkelaar met een AI-assistent.
8. **Ruis in productie:** de nachtelijke sync faalt elke nacht 70 keer; 1.355 open taken in de database
   (op de demo met dubbelingen).

---

## 10. Open besluiten voor de eigenaar

- Prijzen en pakketten (oude ladder, prijsadvies of het alternatieve model), pilotvoorwaarden, of credits
  blijven.
- Wanneer de platformtoegang wordt aangevraagd (na de bv) en met welk kanaal eerst.
- Of de 70 accounts van het eigen bureau als "echte klant" en testgrond gaan dienen zodra Google weer
  gekoppeld is (dat zou de meetgrond in één keer verbreden).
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
  lintfouten, de nachtelijke sync niet laten draaien voor accounts zonder koppeling, cijfercontrole op
  de vrije tekst van de wekelijkse analyses, en Meta/LinkedIn/Microsoft verder op Google-niveau.

---

## 12. Vragen om met Gemini en Copilot te bespreken

1. Gegeven dat er geen live data is: wat is de **snelste route naar bewijs** (één bureau, één kanaal,
   een betaalde pilot) en welke metingen moeten daar dan als eerste in?
2. Is de **meetaanpak** (demo-scenario's, regels op tekst, proefbank met blinde AI-lezers) goed genoeg om
   modelkeuzes en besparingen op te baseren, en hoe maak je hem onafhankelijker van de bouwer?
3. Welk **prijsmodel** past bij een product dat nog geen bewezen tijdwinst heeft: lage pilot, per
   account, of per analyse?
4. Moet de focus eerst op **Google-diepte** (waar de kwaliteit nu zit) of op **multichannel-breedte**
   (de belofte)?
5. Welke **bedrijfsvoeringsrisico's** (geen staging, CI zonder pull requests, één ontwikkelaar met AI)
   moeten opgelost zijn vóór de eerste betalende klant?
6. Wat ontbreekt in dit beeld? Welke vraag zou een kritische investeerder of bureau-eigenaar stellen die
   hier niet beantwoord wordt?

---

## Bronnen

- Code: `main` op commit `7c7c646` (Next.js-app, `lib/`, `app/`, `scripts/`), `AGENTS.md`.
- Migraties en database: `scripts/migrations/114-119_*.sql` (koppen), alleen-lezen-queries op productie
  (7 december 2026) op `agencies`, `accounts`, `agency_connections`, `*_connections`, `sync_runs`,
  `client_sync_status`, `ads_account_monthly`, `fact_core`, `generation_jobs`, `llm_usage`,
  `dashboard_indelingen`, `user_roles`, `sop_tasks`, `storage.objects`.
- Metingen: `docs/proefbank-uitslag-2026-12.md`, `docs/proefbank-besparingen-2026-12.md`,
  `docs/meting-google-reparaties-2026-12.md`, `docs/meting-weekly-compact-meta-2026-12.md`.
- Onderzoek: `docs/onderzoek-2026-12/google-analyse-doorlichting.md`,
  `docs/onderzoek-2026-12/meta-linkedin-naar-google-niveau.md`,
  `docs/onderzoek-2026-12/ai-kosten-en-marge.md`, `docs/onderzoek-2026-12/positionering-adoptie.md`.
- Bedrijf: `docs/prijsadvies-2026-12.md`, `lib/marketing/tiers.ts`, `docs/platformtoegang.md`,
  `docs/subverwerkers.md`, `docs/MASTERPLAN.md` (§1, §11, §16, §17; laatste sectie augustus 2026, loopt
  achter).
- Back-up: `.github/workflows/backup.yml`, GitHub Actions-runs van 6 en 7 december 2026.
