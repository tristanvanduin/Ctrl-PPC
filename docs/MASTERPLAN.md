# Ctrl PPC Masterplan

Vastgesteld 14 augustus 2026, gemeten tegen de live database en deze repository. Dit document is
bindend voor alle bouwbeslissingen tot het expliciet wordt herzien.

## 0. Wat dit document is

De strategische documenten (Copilot v1-v3, Gemini v1-v3, CHANNEL_INTELLIGENCE_FRAMEWORK,
AGENCY_MEMORY_AND_PLAYBOOK_ENGINE, DECISION_ENGINE_ARCHITECTURE v1 en v2, GOD_VIEW_ARCHITECTURE,
CROSS_CHANNEL_INTELLIGENCE, DEMAND_INTELLIGENCE, CANONICAL_DATA_MODEL, AGENCY_IDENTITY,
REPORTING_ENGINE, INTEGRATION_ARCHITECTURE, MCP_SANDBOX) zijn geschreven zonder toegang tot de
code en de database. Ze bevatten samen ruim 19.000 regels visie waarvan het grootste deel juist
is, en een handvol aannames die niet met de werkelijkheid kloppen.

Dit document doet drie dingen en verder niets:

1. Het legt de besluiten vast die nu genomen zijn, zodat ze niet elke sessie opnieuw worden gevoerd.
2. Het corrigeert de plekken waar de documenten en de werkelijkheid uiteenlopen.
3. Het legt de bouwvolgorde vast met een expliciete poort per fase.

**Wat het niet doet:** de visie herschrijven. De strategische documenten blijven de bron voor het
waarom. Dit document is de bron voor het wat, in welke volgorde, en waarom niet nu.

Bij tegenspraak tussen dit document en een strategisch document wint dit document, want dit is het
enige dat tegen de database is gehouden.

---

## 1. Vastgelegde besluiten

Negen open vragen zijn beantwoord. Twee heb ik zelf ingevuld met motivering. Ze staan hier zodat ze
niet opnieuw ter discussie komen zonder dat iemand dit document wijzigt.

| # | Besluit | Gevolg voor de bouw |
|---|---|---|
| 1 | **pg_cron blijft uit tot na de testfase.** | Alle batchberekening draait in TypeScript achter Vercel Cron. Geen SQL-functie die zichzelf plant. Dit vereenvoudigt fase 1 tot en met 4 aanzienlijk: alles is testbaar met `scripts/run-tests.mjs` in plaats van alleen in de database. |
| 2 | **OpenRouter, meerdere modellen.** | `lib/analysis/llm-router.ts` gaat van het directe Gemini-endpoint naar OpenRouter. Dit is een voorwaarde voor AI Council, niet alleen een leveranciersvoorkeur: een adversariele review met modellen van dezelfde familie is geen review. |
| 3 | **Bouwfase, dan launching customer, dan sales.** | Geen enkele module wordt gebouwd voor een klant die er niet is. De poorten in fase 5 tot en met 7 zijn hierop afgestemd. |
| 4 | **Specialisten vullen targets; jij doet de testcases.** | `client_targets` (nu 0 rijen) krijgt een invoerscherm in fase 2. Dit is geen bijzaak: zonder targets is de hele universele analyselaag stuurloos. Zie sectie 3.4. |
| 5 | **De sync staat stil sinds 17 april 2026: verloren toegang tot de gekoppelde accounts, bevestigd door de opdrachtgever.** | Zie sectie 2.1. Geen codefout; blijft open tot de koppeling hersteld is (sectie 6 lost dit structureel op). |
| 6 | **Een applicatie-koppeling, OAuth per bureau.** | Zie sectie 6 voor het volledige connectormodel en de kostenbesparing. |
| 7 | **Sleutelkeuze: `agency_id` overal, `client_id` als bedrijfssleutel, `account_id` waar platformspecifiek.** | Zie sectie 1.1 voor de motivering. |
| 8 | **Search Console wordt gebouwd.** | **Gedaan (16 augustus, zie 13.3).** Zonder GSC was Demand Intelligence half en False Positive Prevention niet te bewijzen. |
| 9 | **Zoektermrijen zijn eindig, learnings zijn permanent.** | Zie sectie 8 voor het retentiemodel en het onderscheid tussen ruwe rijen en vastgelegde conclusies. |

### 1.1 De sleutelkeuze, met motivering

Er lopen vandaag twee identiteiten door elkaar. De feitenlagen zijn gesleuteld op `account_id`
(uuid), de outputlagen op `client_id` (text). Er is geen `clients`-tabel; `accounts` draagt beide
plus `agency_id`, met een UNIQUE-index op `client_id`.

**Besluit:**

- **`agency_id` (uuid) staat op elke nieuwe tabel.** Zonder uitzondering. Dit is de tenantgrens en
  de enige sleutel waar RLS, God View-dominantie en facturatie alle drie aan hangen.
- **`client_id` (text) is de bedrijfssleutel.** De outputlaag, de RLS-helper
  `app_zichtbare_klanten()` en dertig schrijfplekken draaien erop. Dat omzetten kost meer dan het
  oplevert.
- **`account_id` (uuid) komt erbij waar een rij over een specifiek advertentieaccount gaat.**

**Waarom niet alleen uuid:** de outputlaag is de laag die de gebruiker ziet en die het langst
meegaat. Die migreren is dertig schrijfplekken, twee RLS-helpers en een handvol views raken, voor
een correctheidswinst die vandaag nul is omdat de relatie 1-op-1 is.

**Waar dit gaat knellen, en dat gebeurt zeker:** `accounts.client_id` is UNIQUE. Dat betekent
letterlijk een advertentieaccount per klant. Een klant met een Google-account en een
Meta-account past er vandaag niet in, en dat is precies de klant die het product wil bedienen. De
huidige workaround is dat `meta_connections` en `linkedin_connections` ook op `client_id` zijn
gesleuteld, waardoor "klant" en "account" hetzelfde zijn geworden.

Die UNIQUE moet weg, en wel voordat de tweede echte klant met twee kanalen binnenkomt. Dat is
fase 1.8 en het is de enige structurele wijziging in dit plan waar ik geen alternatief voor zie.

---

## 2. De gecorrigeerde werkelijkheid

### 2.1 De sync staat vier maanden stil — bevestigd, en de mechaniek erachter

**Update 14 augustus, na uitvoering van fase 0.1:** bevestigd door de opdrachtgever — de toegang
tot de gekoppelde Google Ads-accounts is verloren, en dat is de oorzaak. Wat volgt is hoe dat zich
in de database laat zien, en waarom dat spoor eerst zonder die bevestiging is nagelopen: het
verschil tussen "credentials ontbreken" en "de API-aanroep faalt" bepaalt namelijk of er ooit een
harde foutmelding was te zien geweest, en dat bepaalt op zijn beurt of hier nog een losse
alarmering nodig is.

`syncClient()` (`lib/sync/orchestrator.ts`) schrijft een `sync_runs`-rij met `status: "running"`
**voordat** er een Google Ads-aanroep gebeurt, en zet hem bij een mislukte aanroep op `"failed"`
met de foutmelding erbij. Sinds 17 april staat er geen enkele rij meer, ook geen mislukte. Dat
sluit uit dat de sync draaide en tegen een ongeldig token aanliep — die faalwijze laat altijd een
spoor na.

Wat wél bij de bevestigde oorzaak past: `credentialsVoorBureau()` in `lib/tenancy/credentials.ts`
geeft `null` terug zodra de omgevingsfallback (`GOOGLE_ADS_REFRESH_TOKEN`) ontbreekt of leeg is.
De aanroepende lus in `/api/sync/cron` (`app/api/sync/cron/route.ts`) doet dan `continue` **voordat
`syncClient()` wordt aangeroepen** — en dus voordat er een `sync_runs`-rij ontstaat. Een verlopen
of ingetrokken toegang die vertaald is naar een leeg of verwijderd token, produceert precies dit
beeld: geen enkel spoor in de database, wel een "geen credentials"-regel in de JSON-respons van de
cron, die niemand leest omdat het een cron is en geen scherm.

Dit is dus geen losstaand mysterie meer, maar het bevestigt wél iets structureels: **een
credentialsfout die vóór `syncClient()` optreedt, is vandaag onzichtbaar voor iedereen behalve wie
toevallig de cron-respons naleest.** Dat is een gat dat sectie 6 (OAuth per bureau, met een
zichtbare koppelstatus) dichtzet, en dat tot die tijd niet vanzelf verdwijnt.

Wat er verder werkelijk aan de hand is, gemeten vóór de bevestiging:

| Meting | Waarde |
|---|---|
| Laatste `sync_runs`-rij | **2026-04-17**, status success, 28 van 28 datasets geslaagd |
| `ads_account_monthly_legacy`, april | 47 klanten |
| `ads_account_monthly_legacy`, mei tot juli | **1 klant** (de demoklant) |
| `ads_search_terms_monthly`, laatste maand | 2026-04-01, 44 klanten |
| `client_sync_status.freshness_status` | **"fresh"** voor alle 11 klanten |
| Laatste succesvolle sync volgens diezelfde tabel | 2026-04-17 |

De projectie werkt prima. `fact_core` en `fact_dimension` zijn allebei even actueel als hun bron.
Het gat dat ik zag was de demoklant, die als enige mei, juni en juli heeft.

**Wat er wel aan de hand is:** de Google Ads-sync heeft na 17 april niet meer gedraaid. Niet
gefaald, want dan stond er een mislukte run. Hij is gestopt met starten, of hij crasht voordat hij
een `sync_runs`-rij aanmaakt, bijvoorbeeld bij het laden van credentials.

**Is dit ernstig?** De data is niet stuk en er is niets verloren dat niet opnieuw op te halen is:
Google Ads bewaart historie, dus zodra de koppeling terug is haalt een backfill de vier maanden op.

**Wat wel ernstig leek en genuanceerder bleek:** de gemeten kolom `client_sync_status.
freshness_status` staat op "fresh" voor alle elf klanten, terwijl de data voor tien van de elf vier
maanden oud is. Uitgezocht wie dat veld echt gebruikt: de twee productiepaden die specialisten en
gebruikers zien — `checkDataFreshness()` (de SOP-preflight) en `SyncStatusBadge` (de badge op het
klantdashboard) — **herrekenen de versheid allebei live uit `last_sync_at`** en negeren de
opgeslagen kolom. Die twee zouden vandaag al terecht "verouderd" tonen. De kolom zelf is dus wel
degelijk een geschreven leugen (hij claimt een momentopname te zijn en is dat niet), maar hij was
nog aan niemand doorgegeven. De ene plek die hem wél ongefilterd doorgaf — `GET /api/sync` — had
geen actieve aanroeper in de frontend. Gerepareerd in fase 0.1 zodat de volgende consument die wél
bouwt, geen bestaande leugen erft. Zie de commit van 14 augustus voor de precieze wijziging.

**Dit was fase 0.1 en ging voor alles.** Niet omdat de ontbrekende data zelf urgent was, maar omdat
elke analyse die hierna gebouwd wordt op een versheidsgarantie moet kunnen leunen die klopt — en nu
op de twee plekken die ertoe doen, klopt.

### 2.2 Wat de documenten fout hebben over de database

| Aanname in de documenten | Werkelijkheid |
|---|---|
| `fact_core` moet een wide fact table worden | Is het al. Vijf metriekkolommen, geen EAV. Copilot v1 en v2 schrijven een migratie **weg** van deze goede vorm voor en zijn op dat punt ongeldig. |
| `fact_dimension` is de classificatietabel (vertical, country, funnel_stage) | Is een uitsplitsingsfeitentabel: 330.601 rijen, waarvan 243.666 zoektermen. Letterlijke uitvoering zou classificatievelden in een feitentabel met een negendelige primaire sleutel schrijven. |
| Er moeten vijftien nieuwe `gv_*` en `ctrl_*` tabellen komen | Drie bestaan al onder een andere naam: `generation_jobs` (182 rijen) is de action queue, `generation_job_events` (1.926 rijen) de eventlog, `sync_runs` de batchlog. |
| God View moet gebouwd worden | Kan geen enkele rij produceren: er is een bureau in de database en de drempel is vier. |
| pg_cron doet de nachtelijke berekening | Niet geinstalleerd, en bewust uitgesteld (besluit 1). |
| De kwalificatieregels voor benchmarks moeten ontworpen worden | Staan al in `lib/benchmark/cel.ts`, beter onderbouwd dan de documentversie, inclusief motivering per drempelwaarde. |

### 2.3 Wat er al staat en beter is dan de documenten aannemen

Dit is geen greenfield. Onderschat dit niet bij het plannen:

- 134 relaties, 75 migraties, 71 API-routes, 246 testbestanden.
- Een volwassen Google Ads-pijplijn met een 13-staps SOP.
- Twee gescheiden registries: `channel-adapter.ts` (prompt) en `channel-provider.ts` (signaal).
  Die scheiding is exact wat het kanaaldocument vraagt.
- Een RLS-model met vier helperfuncties en twee poortscripts die de grens actief toetsen.
- Een deterministische forecastmotor van 1.137 regels.
- Kostenbewaking per bureau per maand (`llm_usage` plus `uitgavenplafond.ts`).
- **Een marketingsite met een integriteitsconventie.** `lib/marketing/modules.ts` en `tiers.ts`
  dragen een `gebouwd`-vlag per module, met in het commentaar de verificatie tegen de codebase.
  `lib/marketing/loop.ts` bevat een notitie waarin twee claims uit aangeleverde referentiebeelden
  expliciet zijn afgewezen omdat ze de code niet overleefden.

Dat laatste is belangrijker dan het lijkt. Sectie 3 bouwt daarop voort.

---

## 3. De vertrouwensdoctrine

Dit is het onderdeel dat in geen van de negentien strategische documenten staat, en het is het
enige dat bepaalt of een bureau de analyses blind durft te vertrouwen.

### 3.1 Waarom de concurrentie faalt

Elk PPC-analysetool in de markt faalt op dezelfde drie punten:

1. **Ze vertellen wat er veranderde, niet waarom.** Een dashboard dat zegt "CPA +23%" heeft niets
   gezegd. De vraag is of dat komt door jou, door de markt, door seizoen, of door een kapotte pixel.
2. **Ze kunnen "jij" en "de markt" niet uit elkaar houden.** Zonder netwerkdata is elke
   marktverklaring een gok, en de meeste tools gokken toch.
3. **Hun aanbevelingen zijn onfalsifieerbaar.** "Overweeg je biedstrategie te herzien" kan nooit
   fout blijken. Daarom worden ze ook niet vertrouwd.

Het derde punt is het belangrijkste en het minst begrepen. Een aanbeveling die niet fout kan zijn,
kan ook niet goed zijn. Vertrouwen ontstaat niet door zelfverzekerde taal maar door een
aantoonbaar trackrecord.

### 3.2 De zes regels

Elke analyse die Ctrl PPC publiceert voldoet aan deze zes. Ze zijn geen richtlijn maar een poort:
wat er niet aan voldoet, wordt niet gepubliceerd.

**Regel 1: elk getal is herleidbaar.**
Elke cijfermatige claim in een output verwijst naar een rij in `fact_core` of `fact_dimension`, met
`source_table` erbij. Er is al machinerie voor: `__ongegrond_getal_test.ts`,
`metric-cross-checks.ts`, `claim-consistency.ts`, `weekly-number-gate.ts`. Die moet van shadow mode
naar blokkerend.

**Regel 2: elke bewering draagt zijn eigen weerlegging.**
Een insight vermeldt wat waar zou moeten zijn om hem onjuist te maken. Niet als juridische
disclaimer maar als onderdeel van de redenering: "Dit wijst op creative fatigue. Als de frequentie
stabiel was gebleven en alleen de CTR was gedaald, zou dit eerder op een aanbodprobleem wijzen."
Dat is wat een goede specialist zegt en wat geen enkel tool schrijft.

**Regel 3: het systeem zegt vaker "ik weet het niet" dan de concurrentie.**
`insufficient_data` is een volwaardige uitkomst, geen storing. Dit is contra-intuitief en het is de
sterkste vertrouwensbouwer die er is. Een tool dat in twintig procent van de gevallen toegeeft dat
het te weinig weet, wordt op de overige tachtig geloofd. Een tool dat altijd een antwoord heeft,
wordt op geen enkel geloofd zodra er een keer een fout uitkomt.

Concreet: `market_relation_type` staat vanaf dag een in het outputcontract met
`insufficient_data` als eerlijke standaard, ook zolang God View leeg is.

**Regel 4: confidence is een opbouw, geen getal.**
Een score van 78 zegt niets. De componenten wel:

| Component | Wat het meet |
|---|---|
| `sample_size` | Genoeg conversies of klikken om het verschil te zien |
| `tracking_quality` | Is de meting zelf betrouwbaar in deze periode |
| `effect_size` | Is het verschil groot genoeg om ertoe te doen |
| `consistency` | Doet het zich over meerdere periodes voor of eenmalig |
| `market_corroboration` | Bevestigt de markt het, spreekt hij het tegen, of is er geen markt |

Die vijf worden getoond, niet samengevat. Als er een laag is, staat er waarom. Dit is de
`confidence_breakdown` uit de documenten, en het is een van de weinige onderdelen daarvan dat
precies goed is bedacht.

**Regel 5: elke aanbeveling is een weddenschap met een meetdatum.**
Een aanbeveling zonder verwachte uitkomst en zonder moment waarop we kijken, is een mening.
`sprint_hypotheses` heeft de velden al: `expected_result`, `measurement_metric`, `timeframe`,
`outcome`, `result_met`, `learning`, `verdict_metrics`. Er draait een wekelijkse cron die ze
evalueert. Wat ontbreekt is dat de uitkomst terugkoppelt naar het systeem.

**Regel 6: de LLM rekent nooit, ook niet een beetje.**
SQL en TypeScript berekenen prioriteit, impact, confidence en marktrelatie. De LLM krijgt een
compacte `evidence_payload` en schrijft de uitleg. Dit is al beleid en al deels afgedwongen; het
moet compleet worden.

### 3.3 De functie die niemand durft te bouwen

Dit is de belangrijkste zin in dit document.

> **Ctrl PPC publiceert zijn eigen trackrecord.**

Niet als marketingclaim maar als scherm in het product en als sectie in het maandrapport:

```
Van de 47 hypotheses die Ctrl PPC de afgelopen zes maanden voor jouw accounts
voorstelde, zijn er 31 uitgevoerd. Daarvan haalden er 22 de voorspelde uitkomst.
Voorspelde CPA-verbetering gemiddeld 12 procent, gerealiseerd 9 procent.

Waar we het het vaakst mis hadden: creative fatigue op Meta (4 van 9 raak).
Waar we het het vaakst goed hadden: budget lost impression share (11 van 12 raak).
```

Geen enkele concurrent doet dit, en de reden is simpel: hun aanbevelingen zijn niet meetbaar
geformuleerd, dus ze kunnen het niet. Wij kunnen het wel zodra de leerlus draait.

Wat dit oplevert:

- **Verkoop.** Dit is de demo. Niet een dashboard laten zien maar een trackrecord.
- **Vertrouwen.** Een bureau dat ziet dat we vier van de negen keer misgokken op creative fatigue,
  vertrouwt de andere elf van twaalf op impression share des te meer.
- **Kalibratie.** Als het systeem weet waar het misgokt, kan de confidence op dat signaaltype
  omlaag. Dat is loop 5 uit sectie 4 en het is hoe de analyses echt slimmer worden.
- **Een moat.** Een concurrent kan dit scherm namaken. Het trackrecord erachter niet.

Dit maakt `agency_memory_events` de belangrijkste nieuwe tabel in het hele plan, en het is de reden
dat hij in fase 4 staat en niet in fase 7 zoals de documenten voorstellen.

### 3.4 Waarom targets niet optioneel zijn

Vier van de zes regels hierboven leunen op een doel. Zonder target is er geen "achterlopen",
geen "gap to target", geen "required pace", en geen manier om te zeggen of een gerealiseerde
verandering goed of slecht was.

`client_targets` heeft nul rijen. De universele analyselaag uit het kanaaldocument (ahead,
on_track, behind, critical) is vandaag dus overal een afgeleide zonder anker.

Besluit 4 zegt dat specialisten dit invullen. Dan is het invoerscherm een productonderdeel van
fase 2 en geen bijzaak, en het moet minimaal aankunnen:

- Doel per klant, per kanaal, per metriek, met geldigheidsperiode (de tabel kan dit al)
- Een jaardoel dat over maanden verdeeld wordt naar historische bijdrage (sectie 5.3)
- Het onderscheid tussen volumedoel en efficientiedoel, want die kunnen tegelijk goed en fout staan

---

## 4. De vijf loops

De documenten beschrijven een loop. Er zijn er vijf, ze draaien op verschillende snelheden, en ze
hebben elk een eigen faalwijze.

### Loop 1: de analyselus (per periode, week tot maand)

```
sync -> canonieke laag -> kanaalsignalen -> beslislaag -> werkvoorraad
     -> LLM-narratief -> outputtabellen -> scherm
```

Dit is de lus die vandaag draait. Faalwijze: stille datafouten stroomopwaarts, zoals de
versheidsindicator uit sectie 2.1. Beheersing: poorten aan het begin, niet aan het eind.

### Loop 2: de leerlus (per hypothese, weken tot maanden)

```
aanbeveling -> geaccepteerd of afgewezen -> uitgevoerd -> gemeten
            -> bevestigd of weerlegd -> agency_memory_event
            -> confidence-kalibratie op dat signaaltype
```

Dit is de lus die het product slim maakt en die vandaag halverwege stopt: uitkomsten worden
vastgelegd maar nergens teruggelezen. `lib/marketing/loop.ts` is daar al eerlijk over.

Faalwijze: alleen positieve uitkomsten vastleggen. Een afgewezen hypothese met een
`decision_reason` is een negatief leermoment en die zijn waardevoller dan de bevestigingen, want ze
zijn zeldzamer en ze corrigeren scherper.

### Loop 3: de marktlus (netwerk, maandelijks)

```
gekwalificeerde accounts -> gehashte bijdragen -> marktsignalen
                         -> marktpatronen -> intersection context -> terug in loop 1
```

Faalwijze: te weinig aanbod, en dan de drempels verlagen om toch iets te tonen. Zie sectie 7.

### Loop 4: de identiteitslus (bureau, per kwartaal)

```
agency_memory_events -> waar bewijst dit bureau structureel waarde
                     -> agency identity -> Proof Engine -> verkoopmateriaal
```

Faalwijze: identity bouwen zonder geheugen. Dan is het een tabel met meningen.

### Loop 5: de productlus (Ctrl PPC zelf, doorlopend)

```
trackrecord over alle bureaus -> waar voorspelt het systeem goed en waar slecht
                              -> drempels, prompts en confidence-wegingen bijstellen
                              -> betere analyses
```

**Dit is de lus die niemand bouwt en die het verschil maakt.** Loop 2 leert per bureau. Loop 5
leert over alle bureaus heen: als creative fatigue op Meta structureel te vaak wordt voorspeld,
gaat de drempel omhoog, voor iedereen.

Let op de privacygrens: loop 5 gebruikt uitsluitend de trefzekerheid per signaaltype, niet de
onderliggende klantdata. Dat is geaggregeerde meta-informatie over het systeem zelf, niet over
accounts, en valt daarmee buiten de opt-in die loop 3 wel nodig heeft.

---

## 5. Analyse-architectuur

### 5.1 De gedeelde vorm, het gescheiden pad

Elk kanaal levert dezelfde uitvoervorm, via een eigen route ernaartoe. Dit is precies wat de
bestaande twee registries al doen en het blijft zo.

Gedeeld: signal, pattern, cause, impact, recommendation, hypothesis, confidence, next action, plus
`market_relation_type` en de vijfdelige `confidence_breakdown`.

Niet gedeeld: hoe je daar komt.

| Kanaal | Rol | Kernvraag | Status |
|---|---|---|---|
| Google Ads | Vraag oogsten | Vangen we bestaande vraag efficient, en missen we vraag door budget, rang of structuur? | Volwassen, niet herbouwen |
| Microsoft Ads | Intentie met professionele context | Is dit incrementeel of een duplicaat van Google? | Alleen contract, geen data |
| Meta | Vraag creeren | Ligt het aan creative, doelgroep, aanbod, landingspagina of markt? | Adapter aanwezig, provider stub, MDP-goedkeuring blokkeert |
| LinkedIn | B2B-vraag creeren | Bereiken we de juiste buying committee, en is de leadkwaliteit het waard? | Adapter aanwezig, demografische as deels in `fact_dimension` |
| GA4 | Context | Veroorzaakt betaald verkeer downstream gedrag? | **Gebouwd (16 augustus, zie 13.3).** OAuth-koppeling + echte Data API-aanroep + client_settings.ga4_config-kolom staan er; wacht op een bureau dat via Instellingen verbindt en een propertyId invult. |
| Search Console | Context | Verschuift vraag tussen betaald en organisch, of krimpt de vraag zelf? | **Gebouwd (16 augustus, zie 13.3).** Vijf detectoren + de merk-cannibalisatie-beslistabel tegen `isBranded` draaien in `cross-channel/route.ts`; wacht op een bureau dat verbindt en een siteUrl/merktermen invult. |

**De val die vermeden moet worden:** de Google-zoektermlogica hergebruiken voor Meta en LinkedIn
omdat de code er staat. Meta heeft geen zoektermen maar creatives en frequentie. LinkedIn heeft
functietitels en senioriteit. Wat gedeeld hoort te worden is de kwaliteitsmachinerie
(purity-contracten, claim-consistentie, ongegronde-getallencontrole) en nooit de analysestap zelf.

### 5.2 Cross-channel is geen module maar de reden dat de rest klopt

Het sterkste verkoopargument in de hele documentstapel, en tegelijk het onderdeel met de grootste
kloof tussen ambitie en data.

De echte waarde zit in False Positive Prevention: voorkomen dat een bureau een campagne uitzet die
werkte. Concreet:

- Betaald zoekverkeer daalt, organisch stijgt, totale vraag stabiel: geen probleem, kannibalisatie.
- Betaald zoekverkeer daalt, organisch stabiel, totale vraag daalt: markt, geen accountfout.
- Betaald zoekverkeer daalt, alles stabiel: nu pas is het een accountprobleem.

Zonder Search Console kun je alleen de derde regel schrijven, en dat is de regel die het vaakst
fout is. Dat is de reden dat GSC in fase 2 staat en niet later.

~~`lib/cross-channel/funnel-overlap.ts` staat vandaag als wees met de reden dat
`classifyFunnelRole` het objective niet leest, waardoor Meta en LinkedIn als onbekend uit de
classificatie komen. Dat oplossen levert meer op dan welke nieuwe tabel dan ook.~~ — **gewired
(16 augustus), met een eerlijke beperking.** De beschrijving hierboven was zelf niet meer
precies: `classifyFunnelRole` las het objective al bewust niet (dat zegt wat je wilt bereiken,
niet wie je aanspreekt) — het echte gat was dat er nergens een `audienceKind` werd afgeleid, en
dat de hele lens nooit werd aangeroepen (alleen zijn eigen test importeerde hem). Beide zijn nu
opgelost voor Google en LinkedIn: `app/api/analysis/cross-channel/route.ts` bouwt
`CampaignFunnelInput[]` uit `ads_campaign_monthly` (Google, campagnetype + merknaam) en
`linkedin_campaigns` (LinkedIn, `deriveLinkedInAudienceKind()` uit `targeting_summary` — die
kolom wordt al gevuld door `lib/linkedin/entities.ts` bij elke sync), en toont het resultaat als
nieuwe groep "Kanaalrollen & overlap" naast de bestaande zeven.

**Meta blijft eerlijk grotendeels onbekend.** `meta_adsets.targeting_summary` bestaat als kolom
sinds migratie 007 maar wordt door geen enkele syncroute gevuld — in tegenstelling tot LinkedIn
is er nooit een condense-functie voor Meta-adset-targeting gebouwd. Dat bouwen vergt een nieuwe
sync tegen de Meta Ads API, en die is vandaag niet te verifiëren zonder werkende Meta-credentials
(dezelfde beperking als Search Console hierboven). Meta-campagnes classificeren daarom via alleen
merknaamherkenning; zonder merknaam blijven ze `onbekend`, zichtbaar in `unknownCount`.

Geverifieerd tegen een echte klant (`gads-8714777147`): de "geen prospecting"-detectie triggerde
correct op de enige gesyncte Google-campagne. Tegen echte LinkedIn-rijen (client_id
`demo-greentech`, niet de ingebouwde demo-modus maar echte productierijen): `targeting_summary`
staat er op `null` (nooit gesynct, consistent met de sync-stilstand sinds april), en
`deriveLinkedInAudienceKind()` geeft daar terecht `onbekend` op terug in plaats van te gokken.

### 5.3 Forecasting: twee kolommen, geen een

De opdracht en de code beschrijven verschillende dingen, en ze zijn allebei nodig.

| | Doelverdeling (uit de opdracht) | Prognose (`lib/forecast.ts`) |
|---|---|---|
| Vertrekpunt | Het jaardoel | De historische realisatie |
| Methode | Doel over maanden verdelen naar historische bijdrage, corrigeren met de ratio tot nu toe | Verwachting per maand uit gewogen voorgaande jaren (50/30/20), dan performance factor en spend-adjusted efficiency |
| Beantwoordt | Halen we het doel? | Waar komen we uit? |
| Vereist | `client_targets` | Historie |

Beide kolommen tonen, plus een derde: verwachte impact van geaccepteerde hypotheses, gewogen met
het gerealiseerde trefpercentage uit `agency_memory_events`. Die derde kolom is meteen de
zichtbaarste toepassing van het trackrecord uit sectie 3.3.

Deterministisch, geen AI. De AI mag de forecast uitleggen en nooit berekenen.

**Eerst repareren:** `REALIZED_THROUGH_MONTH = 3` en `CURRENT_YEAR = 2026` staan hardgecodeerd in
`lib/types.ts` en sturen `components/dashboard/monthly-overview.tsx`. Het is augustus; het dashboard
denkt dat maart de laatste gerealiseerde maand is. De rekenkern in `forecast.ts` leidt het wel uit
de data af, dus dit is een presentatiefout met een reparatie van twee regels.

### 5.4 Campaign Type Intelligence: per-campagnetype scorecards

Toegevoegd 15 augustus, gevalideerd tegen een externe prompt (Copilot) die voorstelde elk
campagnetype (Search, PMax, Meta, LinkedIn) een eigen scorecard, KPI-set en health-check te geven
in plaats van dezelfde generieke grafieken overal te tonen. Het onderliggende probleem klopt: een
Search-campagne en een PMax-campagne hebben andere succesfactoren, en dat verschil verdwijnt in een
generiek dashboard.

**Waarom dit een fase-2-achtig item is en geen fase-6-achtig item:** in tegenstelling tot God View
zit hier geen poort voor. Het is presentatie- en analyselaag bovenop data die al bestaat: `fact_core`/
`fact_dimension` (fase 1, klaar) en het `campaign_type`-veld dat nu al gebruikt wordt om PMax te
herkennen (`app/api/analysis/monthly/route.ts`). Geen externe afhankelijkheid, geen wachtende klant.

**Wel dezelfde inperking als de herziene fase-2-poort (sectie 9):** alleen bouwen voor kanalen met
echte data. Vandaag is dat Google Ads (Search en PMax hebben allebei echte historie). Meta- en
LinkedIn-scorecards blijven `insufficient_data`/uitgesteld tot die kanalen echte data hebben —
zelfde regel 3 van de vertrouwensdoctrine, nu toegepast op een nieuwe module in plaats van op de
analysepijplijn.

**Twee concrete regels voor de bouw, uit de validatie:**

1. **Aansluiten op de bestaande healthscore-conventie**, niet een eigen scoretaal per kanaal
   verzinnen. `lib/health-score.ts` heeft al een accountbreed patroon (5 factoren, 0–100, cijfer
   A–F, met een expliciete "te weinig data" state per factor in plaats van een gegokte score). Een
   per-campagnetype-scorecard is een verbijzondering van dit patroon, geen nieuw patroon.
2. **Geen Search-logica hergebruiken voor PMax "omdat de code er staat"** — sectie 5.1 waarschuwt
   hier al expliciet voor bij Meta/LinkedIn, en dezelfde val geldt tussen Search en PMax. PMax
   krijgt een eigen opbouw (feed health, asset health, cannibalisatie met Search — waarvoor
   `lib/cross-channel/funnel-overlap.ts` al bestaat, zie sectie 5.2), geen kopie van de
   Search-scorecard met andere labels.

**Wat dit niet is:** een vervanging van de bestaande kaarten en grafieken. De scorecard is een
nieuwe, bovenliggende laag ("hoe gezond is dit campagnetype") die naar de bestaande detailschermen
doorverwijst, niet andersom.

~~*Klaar wanneer:* een Search-scorecard voor de echte klant toont vijf of meer van de factoren met
een cijfer, niet met een gok~~ — **gedaan.** `lib/search-scorecard.ts`: vijf factoren (Impression
Share, Search Quality, Conversion Efficiency, Auction Pressure, Demand Capture), waarvan drie
Copilot's prompt niet specificeerde welke kolom erachter zat — nagegaan tegen
`ads_campaign_impression_share` en `ads_keyword_performance_monthly`, en waar mogelijk bestaande
functies hergebruikt (`spendWeightedQualityScore` van de Math Gate, `trendOver` van de
Efficiency-factor) in plaats van dezelfde rekensom een derde keer te schrijven. Getoond via
`HealthBadgeView` (met een titel/icoon-parameter, geen tweede kopie van de presentatielaag), op
`GoogleCampagnes` (niet Overzicht — hoort bij "wat draait er", met een campagnetype-kiezer ernaast
in dezelfde pil-stijl als de bestaande kanaalkiezer; PMax/Shopping/Display tonen expliciet dat ze
nog niet gebouwd zijn). Geverifieerd tegen een echte klant (`scripts/verify-search-
scorecard.ts`, alle 5 factoren beoordeeld) en handmatig in de browser tegen de demo-omgeving
(2/5 beoordeeld, de rest eerlijk "—" i.p.v. gegokt — precies het gedrag dat de poort eiste).

~~*PMax-scorecard, klaar wanneer:* vijf factoren, eigen opbouw (geen Search-logica hergebruikt),
draait tegen echte PMax-campagnedata~~ — **gedaan, met een eerlijke kanttekening.**
`lib/pmax-scorecard.ts`: vijf factoren (Asset Health, Feed Health, Netwerkmix-efficiëntie,
Placement-efficiëntie, Cannibalisatie met Search/Shopping), vier ervan een herschaling van
functies die al bestonden voor de PMax-signalen en de assetdekkingskaart
(`analyseerAssetdekking`, `buildNetworkSplit`/`findImbalances`, `aggregateByEntity`) in plaats van
een tweede rekensom. `detecteerCannibalisatie()` losgetrokken uit signaal 7 van
`lib/analysis/pmax-expert-layer.ts` zodat scorecard en SOP-signaal dezelfde vergelijking gebruiken.

Geverifieerd tegen echte klanten (`scripts/verify-pmax-scorecard.ts`) en dat leverde een
bevinding op die niet in de aanname zat: `ads_pmax_asset_performance` en `ads_pmax_placements`
hebben **nul rijen, voor elke klant, altijd** — niet gesynct, ondanks dat `lib/pmax/
assetdekking.ts` en de assetdekkingskaart (`pmax-asset-coverage.tsx`) er al op gebouwd zijn. Alleen
`ads_pmax_network_breakdown` heeft echte data (bevestigd op `gads-4140363870`: 399 rijen, Netwerkmix
scoort 20/20 op een echte, geen gegokte, meting). Cannibalisatie gebruikt hetzelfde venster
(laatste 90 dagen) als het bestaande SOP-signaal en loopt daardoor tegen dezelfde sync-stilstand
aan als sectie 2.1 al beschreef (laatste echte maand april 2026) — vandaag dus bij elke klant
"te weinig maanden". Feed Health is zoals gepland altijd onbeoordeeld (geen Merchant Center-
koppeling). Resultaat: 1 van 5 factoren toont vandaag een echt cijfer, de overige vier tonen
eerlijk "niet beoordeeld" met de reden erbij — geen crash, geen gok, precies regel 3. Zodra de
asset-/placement-sync (opnieuw) gaat schrijven en de sync-stilstand is opgelost, lichten de
overige factoren vanzelf op zonder codewijziging.

PMax staat op de Campagnes-tab naast Search, met dezelfde `CampagneTypeTabs`-kiezer
(`components/dashboard/pmax-scorecard.tsx`). Meta- en LinkedIn-scorecards blijven ongebouwd tot
die kanalen echte data hebben.

### 5.5 Master Synthesis (Pijler 6): kanaaloverstijgende synthese op al-berekende SOP-output

Toegevoegd 16 augustus, buiten deze bouwvolgorde ontstaan (het is Pijler 6 van de zesdelige
monthly-SOP-consolidatie, niet aangevraagd via een fase-poort hierboven) en hier alsnog
vastgelegd omdat sectie 0 dit document bindend maakt voor wat er staat — en dit stond er nog
niet.

**Wat het niet is:** de False Positive Prevention uit sectie 5.2 (betaald-vs-organisch via
Search Console). Dat blijft een apart, open probleem — uitgewerkt tot een bouwbare detector in
sectie 5.6.2. Master Synthesis werkt met wat er al is:
de per-kanaal monthly-SOP's van Google, Meta en LinkedIn draaien allemaal al (elk hun eigen zes
pijlers, zie de adapter-consolidatie in Fase 3 hierboven) en leveren `sop_recommendations`/
`sop_tasks` op. Master Synthesis leest die output terug, samen met de deterministische
cross-channel-signalen die `app/api/analysis/cross-channel/route.ts` al berekent
(`sop_analysis_output`, sectie `cross_channel_groups_v1`), en laat één LLM-call daar
kanaaloverstijgende hypotheses en sprint-taken uit synthetiseren — een budgetverschuiving tussen
Google en Meta verklaren, niet los per kanaal rapporteren.

**Drie ontwerpkeuzes die de vertrouwensdoctrine (sectie 3) hier dwingt:**

1. **Hard-skip zonder LLM-call bij een lege evidence_payload** — geen kanaaldata en geen
   getriggerde cross-channel-signalen betekent geen aanroep, niet een gegokte synthese. Zelfde
   regel 3 als overal elders.
2. **Schema-validatie met een repair-lus die nooit verslechtert**: `contributing_channels` moet
   binnen de daadwerkelijk aangeleverde kanalen blijven — een hallucinatie van een
   niet-aangeleverd kanaal wordt afgekeurd, ook na de repair-poging als die dezelfde fout
   teruggeeft (`pickBetterAttempt`, gelijke fouten houdt het origineel vast).
3. **Geen halve/foute wachtrij-rijen**: blijft de validatie na de repair-poging alsnog ongeldig,
   dan wordt er niets opgeslagen — wel het resultaat teruggegeven zodat zichtbaar is waarom.

**Opslag:** `sprint_hypotheses` (`source: "master_synthesis"`, status `pending`,
`metadata.contributing_channels`) en `sprint_items` (gekoppeld via `hypothesis_id`, metadata met
`action_type`/`priority`/`frequency`/`due_date_days`), plus `sop_analysis_output` voor de
catalogus-tracking. Migratie 088 gaf beide tabellen de `metadata jsonb`-kolom die dit draagt.

**Geverifieerd, tweevoudig:**
- Eind-to-end-integratietest (`lib/decision/__master_synthesis_integration_test.ts`, 28/28): de
  échte Fase A–C-code tegen een in-memory FakeSupabase, inclusief de hallucinatie- en
  hard-skip-paden.
- Live tegen de productiedatabase: een wegwerpbaar, duidelijk gemarkeerd test-account gezaaid met
  multi-channel SOP-data, de echte `/api/analysis/monthly-decision`-route aangeroepen (echte
  OpenRouter-call, `google/gemini-3.7-flash`), de resulterende `sprint_hypotheses`/
  `sprint_items`-rijen en de `hypothesis_id`-koppeling geverifieerd, en daarna volledig
  opgeruimd. Onderweg bleek `ads_account_monthly`/`meta_account_daily` niet rechtstreeks
  schrijfbaar (view over `fact_core`, niet over `*_legacy` zoals voor de overige zes
  feitentabellen) — geen documentatiefout, `feitentabellen.ts` blijft correct voor waar de sync
  schrijft; de projectie via `refresh_fact_from_legacy()` (migratie 044/054) doet de rest.

### 5.6 Nieuwe bronnen: het inzichtenplan op papier (16 augustus)

Uitgewerkt op verzoek, tegen de officiële API-documentatie van elk platform (Google Analytics
Data API, Google Search Console, Shopify Admin API, WooCommerce REST API, Microsoft Advertising
API, Bing Webmaster Tools API, TikTok Ads Marketing API, TikTok Shop Partner API) — niet tegen
aannames. Blijft documentatie: geen migratie, geen route, geen code. Live verifiëren kan pas met
echte OAuth-toegang per platform, en die ontbreekt vandaag ("blijft open", zie sectie 6).

**Dit is geen fase-6/7-poort.** Sectie 11 verbiedt bouwen voor een klant die er niet is — maar
deze zes bronnen dienen de klant die er al is, op dezelfde manier als Google/Meta/LinkedIn dat nu
doen. De poort hier is credentials, niet klantaantal. Waar bruikbaar wordt hieronder gebouwd op
wat al vastligt: sectie 5.2's drie False-Positive-Prevention-regels (betaald/organisch/vraag) en
de bestaande GA4-signalenlaag (`lib/ga4/signals.ts`).

#### 5.6.0 Architectuur: drie rollen, geen nieuwe machinerie

Zes bronnen, maar geen zes keer dezelfde vraag "hoe past dit in de pijplijn" — ze vallen in drie
rollen, en de rol bepaalt waar iets landt:

| Rol | Bronnen | Landt als | Voorbeeld dat al bestaat |
|---|---|---|---|
| **A. Verklarende/verificatielaag** | GA4, Search Console, Bing Webmaster Tools | Geen eigen kanaal — annoteert een bestaand betaald kanaal met een aparte, kleinere kanaal-union en een bewijsbasis-label | `Ga4Channel = "google"\|"meta"\|"linkedin"\|"other"` (`lib/ga4/types.ts`), losstaand van `ChannelKey` |
| **B. Betaald kanaal** | Microsoft Ads, TikTok Ads | Een echt nieuw kanaal — synctabel, adapter, opname in `ChannelKey` en `Channel` | `Channel` (`lib/decision/types.ts:36`) heeft `"microsoft"` en `"tiktok_ads"` al gereserveerd, bewust zonder provider |
| **C. Grondwaarheid over omzet** | Shopify, WooCommerce, TikTok Shop | Geen kanaal, geen verklaring van gedrag — een onafhankelijke check op wat een betaald kanaal zelf claimt te hebben opgeleverd | Nieuw patroon; dichtst bijstaand precedent is hoe GSC (rol A) een bestaande heuristiek verifieert, hier toegepast op omzet in plaats van ranking |

Twee dingen die uit deze indeling volgen en die de rest van deze sectie aanhoudt:

1. **Rol A en C breiden `ChannelKey` (`lib/cross-channel/lens-facts.ts:13`, vandaag hardcoded
   `"google_ads"\|"meta_ads"\|"linkedin_ads"`) niet uit.** Alleen rol B doet dat, en pas zodra er
   een synctabel is — exact de reden die `channel-provider.ts:17-21` al geeft voor waarom
   `microsoft`/`tiktok_ads` nog geen provider hebben.
2. **Geen van de zes heeft een nieuwe `SignalCategory` nodig.** De acht bestaande
   (`lib/signals/types.ts:8-16`) dekken alles hieronder: cross-channel-verificatie valt onder
   `cross_channel`, omzetwaarheid onder `conversie_meting`, videocompletion-vermoeidheid onder
   `creative`, Quality-Score-uitsplitsing onder `kwaliteit`. Dat is zelf een signaal dat het
   bestaande frame goed ontworpen is — het is niet gebouwd met deze zes bronnen in gedachten en
   dekt ze toch.

**Hoe een uitkomst verwerkt wordt — geen nieuwe wiring, hergebruik van wat al draait.** Elke
detector hieronder levert `SignalStory`/`DetectionResult` op, exact het frame dat
`lib/ga4/signals.ts` en `lib/cross-channel/funnel-overlap.ts` vandaag al gebruiken. Die stromen
automatisch mee in `groupDefs` (`app/api/analysis/cross-channel/route.ts`) →
`sop_analysis_output`'s `cross_channel_groups_v1` → `lib/decision/evidence/cross-channel-facts.ts`
voor Master Synthesis → de bestaande hypothese-paden → `sprint_hypotheses` →
`agency_memory_events`. Zodra een detector een `SignalStory` teruggeeft is er niets meer te
bedraden — dat is precies waarom deze architectuur zo is opgezet, en waarom het antwoord op "zijn
deze al verweven" voor rol A/B/C hetzelfde is als voor GA4 vandaag: ja, zodra de detector bestaat.

**Concreet: hoe een uitkomst tot een beslissing wordt — de merk-cannibalisatie-casus.** Dit werkt
sectie 5.2's derde regel ("betaald zoekverkeer daalt, alles stabiel: nu pas is het een
accountprobleem") uit tot iets dat ook zonder dalend verkeer al iets zegt, met Search Console als
onafhankelijke bron naast de bestaande `isBranded`-heuristiek in `funnel-overlap.ts`:

| Search Console zegt | `isBranded`-heuristiek zegt | Uitkomst |
|---|---|---|
| Merkterm rankt ≤ positie 1,3, CTR op of boven de eigen baseline, ≥ 90 dagen bewijs (drempels: 5.6.2) | Campagne draait op merktermen | **Bewezen binnen platform.** Beide bronnen zijn het eens; voorstel voor een brand-pause-test als hypothese. |
| Zelfde organische dominantie | Campagne draait NIET op merktermen | **Datakwaliteitssignaal, geen optimalisatieclaim.** De twee bronnen spreken elkaar tegen over wat dezelfde campagne is — dat gaat over campagnenaamgeving controleren, niet over budget verschuiven. |
| Onvoldoende GSC-volume (< drempel) | Campagne draait op merktermen | **Geen wijziging.** Afwezigheid van GSC-bewijs is geen bewijs van afwezigheid; de heuristiek-only-claim blijft op zijn eigen, lagere zekerheid staan — nooit stilzwijgend opgewaardeerd, nooit afgekeurd. |

Dezelfde vorm (bronnen die het eens zijn → hoge zekerheid; bronnen die botsen → datakwaliteit, niet
een claim; te weinig bewijs → geen wijziging) is het sjabloon voor elke rol-A/C-detector hieronder,
niet alleen deze ene casus.

**Eén concrete, bijna-gratis cross-kanaal-join, gevonden tijdens dit onderzoek.** Microsoft
Advertising's "Google Ads Import" (een bestaande, eerste-partij-functie van Microsoft zelf, geen
iets dat Ctrl PPC bouwt) kopieert campagne-/advertentiegroep-/zoekwoordstructuur 1-op-1 van Google
Ads naar Bing Ads, inclusief namen. Bureaus die dat gebruiken (en dat zijn de meeste die Bing
Ads naast Google Ads draaien) geven daarmee gratis een sleutel om Google- en Bing-campagnes op
naam te koppelen — geen fuzzy matching nodig. Dat maakt een "import-drift"-detector (5.6.4)
ongewoon goedkoop te bouwen zodra de Bing-adapter er is.

#### 5.6.1 GA4 — uitbreiding op de bestaande signalenlaag

De vier bestaande detectoren (`lib/ga4/signals.ts`) dekken alleen conversieverschillen. De GA4
Data API (`runReport`) ondersteunt veel meer: acquisitie-nieuw-vs-terugkerend, ecommerce-
funnelstappen, geografie, retentiecohorten, en GA4's eigen geïmporteerde Ads-kosten
(`advertiserAdCost`) — bruikbaar om een kapotte GA4↔Ads-koppeling te detecteren, een ander
faalpatroon dan de bestaande tracking-break-detector (die sessies-versus-key-events bekijkt, niet
de kostenimport zelf).

| Inzicht | Nieuwe velden nodig | Beslissing | Drempel |
|---|---|---|---|
| GA4-vs-platform-conversiekloof | `sessionDefaultChannelGroup` + `keyEvents`, naast al ingelezen platformconversies | Vertrouw je de gerapporteerde CPA van dit kanaal, of zit er een trackingprobleem onder | ≥300 GA4-sessies én ≥12 GA4-key-events, én ≥12 platformconversies, in hetzelfde venster |
| Nieuw vs. terugkerend per kanaal | `newVsReturning` + kanaal | Koopt dit kanaal nieuwe klanten of remarket het naar bestaande | 300-sessiedrempel, apart op de "nieuw"- en "terugkerend"-deelverzameling |
| Ecommerce-funnel-lek per kanaal | bestaande `Ga4Config.funnelSteps`, `eventName`/`eventCount` per stap | Op welke exacte stap lekt een kanaal — mediaprobleem of checkout-UX | ≥12 events op de laatste stap, hogere vloer op stap 1 |
| GA4↔Ads-koppeling-health | `advertiserAdCost` vs. eigen Ads-kosten | Kapotte cost-import onderscheiden van een echte prestatiedaling | Alleen relevant met recente Ads-spend en een actieve GA4↔Ads-koppeling; anders `insufficient_data` |
| Kanaal×device-matrix | geen nieuw veld — fijnere uitsplitsing van wat al opgehaald wordt | Vangt bv. Meta-mobiel dat onderpresteert terwijl blended mobiel er gezond uitziet | 300-sessiedrempel per cel — zal bij kleinere accounts vaak `insufficient_data` geven, en dat is correct |
| Retentiecohorten per kanaal | `cohortSpec`/`cohortActiveUsers` | LTV-bewuste budgetallocatie | Alleen realistisch bij grotere accounts (cohorten worden snel te dun) |

**Eerlijke grenzen.** GA4-UI-only "Explorations" (padanalyse, segment-overlap, cohort-Venn's) zijn
niet via `runReport` op te halen — dat vergt BigQuery-export (event-level, optioneel, gratis tot
~1M events/dag), een latere, apart te gaten uitbreiding, geen dag-1-feature. Bij grote
propertyvolumes kan GA4 zelf gaan samplen (`samplingMetadatas` in de response); elke detector moet
dat checken en het label meegeven — een gesamplede GA4-claim die zich voordoet als exact breekt
zonder dat expliciet de vertrouwensdoctrine.

#### 5.6.2 Search Console — verifieert een bestaande gok, werkt sectie 5.2 uit

De sterkste vondst van dit hele onderzoek. `funnel-overlap.ts`'s `isBranded` is vandaag een gok
op campagnenaamgeving; Search Console geeft een onafhankelijk, query-niveau signaal — rankt dit
merkzoekwoord al #1 organisch met hoge CTR terwijl er ook op betaald wordt geboden. De decision
tree in 5.6.0 legt vast hoe de twee bronnen samen tot een uitkomst komen; hier de rest van de
bouwbare inzichten.

| Inzicht | Velden | Beslissing | Drempel |
|---|---|---|---|
| **Merk-cannibalisatie** (5.6.0) | `query` (regex tegen een expliciete, door het bureau vastgelegde merktermenlijst — nooit afgeleid uit Ads-data, anders is het dezelfde gok verplaatst), `clicks`/`impressions`/`ctr`/`position`, `dataState=final` | Brand-pause-test voorstellen | ≥1.000 impressies over 90 dagen, aanwezig in ≥8 van de laatste 12 weekbuckets |
| Eigen-baseline CTR-anomalie | `query`/`page` gebucket op positie, 90-180 dagen | Titel/meta-rewrite-kandidaat — nooit tegen een generieke CTR-tabel, altijd tegen de eigen site-curve | ≥30 rijen per positiebucket voor de baseline, ≥500 impressies voor een individuele flag |
| Positie-drop-alert | `page`/`query` + `date`, trailing 7d/28d vs. voorgaand venster | Proactief klantsignaal vóór het als omzetdaling binnenkomt | Baseline-venster ≥1.000 impressies, drop ≥3 posities of paginaverschuiving, aangehouden in zowel 7d als 28d |
| Niet-merk-overlap | non-branded `query`+`page`, gejoined tegen bestaande Ads-zoektermdata | Budget verschuiven waar organisch al sterk staat, of net andersom | ≥100 impressies/90d, ≥1.000 voor een CTR-claim |
| Nieuwe/stijgende zoektermen | `query`, laatste 28d vs. voorgaand venster | Kandidatenlijst voor nieuwe advertentiegroepen | ≥50 impressies + ≥5 clicks, afwezig in de baseline |

**Eerlijke grenzen.** Search Console anonimiseert laagvolume zoekwoorden — querytotalen tellen
structureel niet op tot paginatotalen, geen bug maar een privacymaatregel van Google zelf, en
elke detector moet die kloof als verwacht behandelen. Data komt met 2-3 dagen vertraging; de
laatste dagen tellen niet mee (`dataState=final`).

#### 5.6.3 Ecommerce: Shopify en WooCommerce, twee aparte connectors

Grootste opbrengst, maar de sessie-eerlijkheid geldt hier het hardst: dit is geen signaallaag
boven een bestaande sync zoals GA4/GSC, maar een nieuw datadomein (orders, klanten, refunds) dat
vandaag nergens bestaat, ook niet als kale kolom. En het zijn structureel **twee** connectors, niet
één bullet: Shopify is een gehost platform met OAuth-app-install en een uniform GraphQL-schema
(REST is per 1 april 2025 gesloten voor nieuwe apps — dit moet GraphQL-only); WooCommerce is
zelf-gehost met handmatig uitgewisselde API-sleutels (geen OAuth-consent-scherm) en een schema
waarvan de VORM per klant verschilt — of attributiedata bestaat hangt af van of de winkel
WooCommerce ≥8.5 draait met Order Attribution aan, of een los trackingplugin gebruikt, of niets.

| Inzicht | Velden | Beslissing | Drempel |
|---|---|---|---|
| Refund-gecorrigeerde echte ROAS | `Order.totalPriceSet` + `Refund` (Shopify); order total + `refunds[]` (Woo), gejoined via UTM/kortingscode | Budget weg van kanalen wier ROAS materieel zakt zodra refunds meegeteld worden | ≥30 orders én ≥5 refund-events per kanaal; orders jonger dan de winkel se typische refundtermijn (14-30d) uitsluiten |
| Ad-platform-conversiereconciliatie | ordertotaal per transactie-id vs. platform-gerapporteerde conversiewaarde (GA4 draagt `transaction_id` al) | Vangt kapotte/dubbele/verkeerde-valuta trackingconfiguratie | ≥20 gematchte orders — laag, want dit is een integriteitscheck, geen trendclaim |
| Nieuw-vs-terugkerende-klantwaarde per kanaal | Shopify `Customer.numberOfOrders` (lifetime); Woo `orders_count` gededupliceerd op factuur-e-mail (guest checkout heeft `customer_id=0`) | Ontmaskert een kanaal met "goede ROAS" dat vooral bestaande klanten heractiveert | ≥30 orders per kanaal; volledige historie nodig om cold-start-vertekening te vermijden |
| Kortingscode-lekkage per kanaal | `discountApplications`/`coupon_lines`, gejoined per kanaal, storewide codes uitgesloten | Marge-erosie boven wat het platform se eigen ROAS toont | ≥30 orders per kanaal met kortingsdata |
| Product-niveau-mismatch | `LineItem` per kanaal vs. catalogusbrede omzetmix | Budget geconcentreerd op SKU's die ads niet verkopen, of andersom | ≥15-20 orders per SKU-kanaal-paar |

**Eerlijke grenzen — expliciet, niet verzwegen.** Marge-bewuste ROAS is meestal niet bouwbaar:
Shopify's `unitCost` is optioneel en vaak leeg (vooral dropshipping/POD), WooCommerce heeft
**geen** kernveld hiervoor, alleen losse plugins met elk hun eigen schema. Dit hoort achter een
dekkingscheck (bv. ≥80% van de omzet heeft een kostprijs) met `insufficient_data` als default,
niet als vlaggenschipfunctie. Shopify's `read_orders`-scope levert standaard maar 60 dagen
historie; volledige historie vergt de door Shopify apart goed te keuren `read_all_orders`-scope —
niet aannemen dat een eerste koppeling meteen alle historie geeft. Voorraadrisico-detectie
("product X raakt over 4 dagen op terwijl het geadverteerd wordt") is voor de helft eerlijk
bouwbaar (uitverkooptempo uit orderdata, wél deterministisch) en voor de helft niet: geen enkele
API koppelt automatisch welke campagne welke SKU adverteert — dat vergt een handmatige
campagne-naar-SKU-koppeling van het bureau, en de gecombineerde claim mag pas verschijnen als die
koppeling er is.

#### 5.6.4 Microsoft Advertising (Bing Ads) + Bing Webmaster Tools

`Channel` (`lib/decision/types.ts:36`) heeft `"microsoft"` al gereserveerd. Microsoft Advertising
API v13/REST spiegelt Google Ads structureel (campagne→advertentiegroep→zoekwoord→advertentie,
plus een los Reporting-endpoint) — de bestaande adapter-vorm is dus grotendeels herbruikbaar, niet
een nieuw patroon. Twee dingen zijn beter dan bij Google: de Quality-Score-subcomponenten
(verwachte CTR, advertentierelevantie, landingspagina-ervaring) komen los terug in plaats van
alleen het totaal, en de rapportagehistorie gaat 36 maanden terug tegen een genereuze, expliciet
gedocumenteerde limiet (40 req/sec, 60.000/min, 20 miljoen/dag).

| Inzicht | Velden | Beslissing | Drempel |
|---|---|---|---|
| Quality-Score-uitsplitsing | `QualityScore`, `ExpCtr`, `AdRelevance`, `LandingPageExperience` | Optimalisatie-inspanning routeren naar advertentietekst, landingspagina of bod | ≥100 impressies/zoekwoord over 30d, stabiel ≥7d |
| Zoekterm-mining (negatieven) | `SearchQueryPerformanceReport` | Negatieve zoekwoorden toevoegen | ≥20 clicks of ≥€50 spend, 0 conversies, 60d venster (ruimer dan Google — lager volume) |
| **Import-drift** (5.6.0) | Zoekwoordtekst gematcht tussen Google Ads en Bing Ads (bijna gratis dankzij Microsoft se eigen "Google Ads Import") | Signaleert wanneer een terugkerende import handmatig getunede Bing-biedingen overschrijft, of wanneer de twee platforms structureel uit elkaar zijn gegroeid | ≥80% zoekwoordtekst-overlap geldt als "geïmporteerd paar", ≥14 dagen prestatie na import op beide kanten |
| Device-mix-mismatch | Ad Performance Report per device | Vlagt niet-triviale mobiele biedaanpassingen als vermoedelijke Google-first-overblijfselen | ≥30d, ≥100 impressies per device-segment |

**Search Console-equivalent bestaat, maar is dunner — en de eerlijke uitkomst is een lagere
drempel, niet een geschrapt idee.** Bing Webmaster Tools API heeft geen vrije datumrange
(`GetQueryStats` geeft een vast ~6-maands blok, geen `startDate`/`endDate`) en Bing se
zoekaandeel ligt rond 4-9% van Google's — bij Search Console se eigen drempel (≥1.000 impressies/
90d) zou een Bing-merkterm typisch op 50-150 impressies uitkomen, ruim onder de lat. De
merk-cannibalisatie-detector uit 5.6.2 wordt daarom voor Bing een lagere-zekerheid-variant, niet
weggelaten: **≥150 impressies/90d, aanwezig in ≥6 van de laatste 12 weekbuckets**, en expliciet
gepositioneerd als iets dat bij de meeste MKB-klanten eerlijk op `insufficient_data` blijft staan
— dat is de vertrouwensdoctrine die doet wat hij moet doen, geen tekortkoming.

#### 5.6.5 TikTok Ads + TikTok Shop

`Channel` heeft ook `"tiktok_ads"` én, apart, `"tiktok_shop"` al gereserveerd — terecht apart:
TikTok Ads (`business-api.tiktok.com`) en TikTok Shop (`partner.tiktokshop.com`) zijn twee
volledig gescheiden developer-oppervlakken met eigen app-registratie en eigen goedkeuring.
**Rekenbudget: dit is niet een integratie van dezelfde dag.** TikTok se app-review is het
zwaarst-gepoorte van de grote advertentie-API's — reken op 3-7 dagen, langer voor
productievolume-toegang met een businessverificatie erbij.

Video is een eersteklas, servergeleverde metriek (kwartiel-completion p25/50/75/100, 2s/6s
watched) — geen proxy zoals Meta's hold-rate, die zelf al schat vanuit `1s-plays`/impressies. De
bestaande Meta-vermoeidheidsdetector (FTIR: vermoeidheid vs. verzadiging via
frequentie-versus-eerste-impressie) is als VORM herbruikbaar maar niet als formule: TikTok se
algoritmische feed-distributie maakt frequentie geen functie van budget/doelgroepgrootte zoals bij
Meta se forced-delivery, dus de onderliggende drempel moet op completion-rate-verval gebouwd
worden, niet op hold-rate.

| Inzicht | Velden | Beslissing | Drempel |
|---|---|---|---|
| Completion-rate-verval (vermoeidheid) | `video_views_p100`, `video_play_actions`, per advertentie over tijd | Creative-refresh-advies | ≥7 dagen, ≥1.000 video-plays/advertentie |
| 2s-vs-6s-hook-drop | `video_watched_2s`, `video_watched_6s` | Onderscheidt een slechte hook van een slechte opbouw halverwege — een signaaltype dat Meta niet kan leveren (geen sub-3-seconden-checkpoints) | ≥500 plays |
| Bereik-verzadiging-vs-vermoeidheid (TikTok-variant van FTIR) | `reach`, `frequency`, `video_views_p100` over tijd | Onderscheidt "algoritme heeft geen nieuw publiek meer" van "hetzelfde publiek haakt af" | ≥14 dagen dagelijkse reach+frequency |
| Placement-verspilling (TikTok vs. Pangle) | `placement`, spend, conversies, CPA | Pangle uitsluiten waar CPA materieel slechter is — geen in-familie-surface zoals Meta se Audience Network, dus drempels opnieuw ijken, niet overnemen | ≥100 conversies verdeeld over placements |
| **GMV Max organische-contaminatie-vlag** (TikTok Shop) | GMV Max-geattribueerde orders vs. Shop-ordertotalen voor dezelfde SKU's | Waarschuwt dat een gerapporteerde GMV Max-ROAS organische orders meetelt (TikTok se eigen attributieregel, geen bug) — een claim die een kanttekening nodig heeft, geen volle paid-attributiezekerheid | Vergt zowel Marketing-API- als Shop-Partner-API-toegang; tot beide er zijn blijft dit bewust `insufficient_data`, geen geschat cijfer |

**Eerlijke grenzen.** Spark Ads (advertenties op boosted organische content) hebben geen
bevestigd, eenduidig booleanveld in de standaard Reporting API dat "dit is boosted organisch"
zegt — elke Spark-inzicht zou identiteits-/autorisatiemetadata op advertentiegroepniveau moeten
joinen, niet zomaar uit reportingdata te lezen. TikTok se standaard attributievenster (7d klik/1d
view, GMV Max 1d klik) is korter dan wat de bestaande Meta-adapter aanhoudt — elke nieuwe
`insufficient_data`-drempel voor TikTok moet daarom krapper staan, niet hetzelfde Meta-getal
hergebruiken.

---

## 6. Connectorarchitectuur

Besluit 6: een applicatiekoppeling, klanten loggen in met OAuth, per bureau. Dat is de juiste
keuze en hij is beter dan wat er nu staat.

### 6.1 Het model

Vandaag: een developer token, een manager customer ID en een refresh token in omgevingsvariabelen.
Dat is een "onze MCC beheert alles"-model. Bureau twee kan zijn accounts niet koppelen zonder onder
hetzelfde managerbeheer te vallen.

Het doelmodel per platform:

1. Ctrl PPC heeft **een** developer token. Dat is per applicatie en dat kan ook niet anders.
2. Elk bureau doorloopt **een keer** OAuth met zijn eigen Google-account.
3. Het refresh token gaat in `supabase_vault` (geinstalleerd, migratie 063 legde de functies aan).
4. Met dat token vraagt Ctrl PPC de toegankelijke klantaccounts op en toont ze ter selectie.
5. `agency_connections` (bestaat, nul rijen) legt de koppeling vast.

Het bureau hoeft ons dus geen toegang te geven tot zijn MCC. Dat is minder wrijving en juridisch
schoner.

**Dit is de poort die God View opent.** Zonder OAuth per bureau komt bureau vier nooit binnen, en
zonder bureau vier is God View per definitie leeg. Het staat daarom voor fase 5 in de bouwvolgorde,
niet erna.

### 6.2 De kostenbesparing waar je om vroeg

Je vroeg om ideeen om API-calls en dataverbruik te beperken. Vier dingen, op volgorde van opbrengst:

**1. Getrapte synchronisatie in plaats van alles dagelijks.**
Dit is verreweg de grootste besparing. Niet elke dataset heeft dezelfde versheid nodig:

| Cadans | Datasets | Waarom |
|---|---|---|
| Dagelijks | Account- en campagneniveau, gisteren | Klein, en dit is wat pacing en code rood nodig hebben |
| Wekelijks | Adgroup, device, netwerk, geo, impression share | Beslissingen op deze assen worden niet dagelijks genomen |
| Maandelijks | Zoektermen, keywords, producten, PMax-assets | Dit zijn de grote datasets en ze worden in de maandanalyse gebruikt |

Zoektermen zijn nu 243.666 rijen tegen 61 MB en het is de duurste dataset in aanroepen en opslag.
Die maandelijks ophalen in plaats van dagelijks scheelt ordegrootte dertig keer.

**2. Incrementeel ophalen, niet dertien maanden per keer.**
`scripts/backfill-google-ads.ts` haalt dertien maanden op. Dat hoort een backfill te zijn, niet de
dagelijkse route. De reguliere sync haalt alleen op sinds de laatste geslaagde run per dataset.
`sync_runs` heeft de velden al.

**3. Aggregatie opvragen in plaats van rijen optellen.**
Google Ads GAQL kan segmenten en aggregaties aan de API-kant. Een query per account per maand met
de juiste segmentatie is goedkoper dan per campagne per dag ophalen en zelf optellen. Dit raakt
zowel het aantal operaties als het aantal rijen dat de database in gaat.

**4. Let op de accessgrens van het developer token.**
Basic access op de Google Ads API is 15.000 operaties per dag over alle klanten heen. Bij tien
bureaus met elk zeventig accounts is dat de eerste harde muur, niet de database. Standard access
aanvragen is een goedkeuringstraject met een doorlooptijd en het moet aangevraagd zijn **voordat**
bureau drie binnenkomt, niet erna.

Search Console en GA4 zijn hierin goedkoop: GSC heeft ruime quota en levert direct geaggregeerde
data, GA4 werkt met tokens per dag die bij maandaggregatie niet knellen.

---

## 7. De modules, gekoppeld aan wat ze nodig hebben

Uit de modulescorecard, met per module wat er echt voor moet bestaan. De volgorde is die van de
scorecard; de kolom "poort" is wat dit plan eraan toevoegt.

| Module | Wat het doet | Poort die open moet |
|---|---|---|
| **Foundation** (gratis) | Datafundering, dashboarding, forecasting | Fase 1 en 2. Dit is de instap en de bron van netwerkdata. |
| **God View Standard** | Markt zien: benchmarks, trends | Vier bureaus met opt-in, segmentdekking boven zestig procent. Alleen geanonimiseerde, gekwalificeerde marktdata (`gv_private_contributions`/`gv_market_signals`) — geen ruwe klantdata. |
| **God View Tactical** | Markt vertalen naar actie | God View Standard levert rijen **én** `agency_memory_events` heeft historie (fase 4). Marktdata alleen wordt generieke dashboardinformatie; leercontext zonder marktdata is een gok over wat markt is versus account. Beide nodig, niet een van beide. |
| **God View Pulse** | Hoogfrequente marktverandering | God View Tactical draait **én** twaalf maanden gevulde marktsignalen **én** playbook-evaluaties/trackrecorddata (fase 4, sectie 3.3) om te zien of een signaaltype nog voorspellende waarde heeft. |
| **Second Opinion** | Onafhankelijke accountbeoordeling | Draait al. Wordt markt-aware zodra God View er is. |
| **AI Council** | Meerdere modellen dagen de aanbeveling uit | OpenRouter met meerdere modellen (besluit 2), plus harde rondelimiet en kostenplafond per review |
| **Demand Flow Intelligence** | Welk kanaal creeert vraag, welk kanaal oogst | GA4-koppeling gemodelleerd én gebouwd (16 augustus); funnelrolclassificatie gerepareerd |
| **Demand Intelligence** | Vraag, SEO, betaald of markt als oorzaak | **Search Console gebouwd (16 augustus).** Wacht op een bureau dat verbindt — zie 13.3. |
| **Proof Engine** | Verkoopbewijs uit marktproblemen en eigen data | `agency_memory_events` met zes maanden historie |
| **White Label Portal** | Gebrande klantomgeving | Draait deels (`agencies.whitelabel_actief`, migratie 068) |
| **Volume Compute** | Extra verwerkingscapaciteit | Kredietgrootboek bestaat (migratie 070); zelfbedieningsflow niet |

**De regel die hierbij hoort:** `lib/marketing/modules.ts` draagt per module een `gebouwd`-vlag,
geverifieerd tegen de codebase. Die conventie blijft en wordt strenger: een module gaat pas op
`gebouwd: true` als er een productieconsument is die echte data leest, niet als de tabel bestaat.

**Verduidelijkt 15 augustus, gevalideerd tegen een externe prompt (Copilot):** God View Standard,
Tactical en Pulse zijn geen oplopende reeks waarbij elke laag alleen de vorige nodig heeft. Tactical
en Pulse hebben BEIDE zowel de marktdata (Standard) als het geheugen (`agency_memory_events`, fase
4) nodig — marktdata zonder leercontext is een generiek dashboard, leercontext zonder marktdata kan
"jij" en "de markt" niet uit elkaar houden (sectie 3.1, punt 2). Dat zat al impliciet in loop 3 en 4
(sectie 4), maar stond niet expliciet op modulenveau. Geen van beide tabellen (`gv_*`,
`agency_memory_events`) bestaat vandaag (geverifieerd tegen `information_schema.tables`, 15
augustus) — dit is dus nog puur documentatie, geen schema-wijziging.

---

## 8. Retentie

Besluit 9: zoektermrijen zijn eindig, learnings zijn permanent. Dat onderscheid is de kern van het
retentiemodel en het is scherper dan wat de documenten voorstellen.

| Termijn | Wat | Waarom |
|---|---|---|
| **Permanent** | Canonieke maandfeiten, segmentclassificatie, `agency_memory_events`, marktsignalen en -patronen, agency identity, definitieve outputs, `llm_usage` | Dit is het geheugen en de kostengeschiedenis. Niets hiervan is herberekenbaar. |
| **36 maanden** | Canonieke week- en dagfeiten, intersection context | Dagniveau over vier kanalen en 10.000 accounts is de tabel die als eerste onhandelbaar wordt. Permanent bewaren is de duurste beslissing in het hele schema. |
| **12 maanden** | Zoektermen, keyworddetail, creativedetail, plaatsingen | Vandaag 118 MB over twee tabellen bij een bureau. Dit is de enige laag die echt hard groeit. |
| **90 dagen** | Volledige prompts en responses, verwerkte queue-jobs, debugpayloads | Geen analytische waarde na afronding. |

**De brug tussen de twaalf maanden en permanent:** een zoekterm die tot een conclusie leidde,
verdwijnt niet met de rij. De conclusie gaat als `agency_memory_event` naar de permanente laag, met
een samenvatting van het bewijs erbij. De 243.666 ruwe rijen verdwijnen; het feit dat "merkbescherming
op concurrentietermen in deze niche structureel loont" blijft.

Dat is exact het onderscheid dat je maakte en het verdient een eigen mechanisme, niet alleen een
bewaartermijn: bij het opruimen van een periode wordt eerst gecontroleerd of er conclusies aan
hingen die nog niet zijn vastgelegd.

`ads_search_terms_wasteful` (199.647 rijen, 57 MB) is vermoedelijk een afgeleide van
`ads_search_terms_monthly`. Als dat klopt is het herberekenbaar en kan de termijn korter. Dat moet
geverifieerd worden voordat er een opruimjob op komt.

---

## 9. Bouwvolgorde

Elke fase heeft een poort. De poort is geen formaliteit: als hij dicht is, wordt de fase niet
gebouwd, ook niet "alvast een beetje".

### Fase 0: de werkelijkheid betrouwbaar maken — **KLAAR** (commit `2f9093d`)
**Poort: geen. Ging voor alles.**

- ~~`REALIZED_THROUGH_MONTH` en `CURRENT_YEAR` uit `lib/types.ts`, afleiden uit de data~~ —
  gedaan. `monthly-overview.tsx` leidt de grens nu af uit `result.points` (het laatste punt met
  `realized !== null`); de twee dode constanten en de ongebruikte import zijn verwijderd.
- ~~Vaststellen waarom de sync stilstaat~~ — bevestigd: verloren toegang tot de gekoppelde
  accounts, geen codefout. `sync_runs` krijgt sinds 17 april geen enkele rij meer, ook geen
  mislukte, wat past bij een credentialscontrole die faalt vóór `syncClient()` wordt aangeroepen
  (zie sectie 2.1 voor het mechanisme). Blijft open tot de koppeling hersteld is — sectie 6 lost
  dit structureel op met OAuth per bureau en een zichtbare koppelstatus.
- ~~`freshness_status` moet de waarheid vertellen~~ — genuanceerd. De twee productiepaden die
  gebruikers zien (`checkDataFreshness`, `SyncStatusBadge`) herrekenen al live en toonden nooit
  de leugen. `GET /api/sync` gaf de rauwe kolom wel ongefilterd door, zonder actieve aanroeper;
  nu gerepareerd zodat de volgende consument geen bestaande fout erft.
- Geen apart poortscript voor versheid gebouwd: dat zou een levende operationele toestand
  (staat de sync aan) meten met hetzelfde mechanisme als de code-juistheidspoorten (staat de
  rechtenstructuur goed), en dat zijn andere soorten waarheid. De juiste bewaking hiervan is een
  zichtbare koppelstatus per bureau, niet een build-gate — zie sectie 6.

Geen migratie nodig gebleken. Alle poorten (`hygiene`, `tsc`, `test`) groen.

### Fase 1: de canonieke laag afmaken — **KLAAR** (commits `596dc35`..`6505634`)
**Poort: fase 0 groen.**

- ~~`fact_core` verbreden~~ / ~~`fact_dimension` dezelfde tenantkolommen~~ — gedaan (075/076):
  `agency_id`, `client_id`, `currency`, `leads`, `data_quality_score`, `source_table`, NOT NULL
  waar altijd afleidbaar.
- ~~Projectie uitbreiden~~ — gedaan, maar de kernvondst was groter dan gepland: `fact_dimension`
  had sinds migratie 043 **geen doorlopend onderhoud**, los van de sync-status. Migratie 078
  geeft `refresh_fact_from_legacy()` de negen dimensies uit 043 terug, nu als `on conflict do
  update`. Google week-grain toegevoegd op accountniveau (`ads_account_weekly`). Impression
  share, PMax, producten en ad schedule zijn bewust **niet** meegenomen — expliciete
  productbeslissing voor een latere migratie, niet vergeten.
- Onderweg gevonden en gerepareerd: `refresh_rollups()` (dag naar week/maand) brak op de nieuwe
  NOT NULL-kolommen omdat hij ze niet zette. Migratie 079.
- ~~Batchgewijze backfill met hervatpunt~~ — nodig gebleken op de eerste, ongebatchte poging: die
  vulde de schijf van het toenmalige nano-compute-project en liet de database crashen (WAL kon
  niet meer wegschrijven, 92 seconden crash-recovery, geen dataverlies). Daarna in batches van
  50.000 rijen per verzoek, na een upgrade naar Pro met micro compute.
- ~~`blended_account_monthly` herschrijven op `fact_core`~~ — gedaan (080). Geverifieerd tegen de
  oude view: Google en Meta exact gelijk. LinkedIn-conversies weken af (209 oud, 369 nieuw) — geen
  fout, de oude view telde alleen `external_website_conversions` en miste `one_click_leads`, die
  `fact_core` al sinds migratie 044/050 meetelt als vastgelegde standaard. De nieuwe view is de
  correctere van de twee.
- **Onvoorzien, niet gepland maar wel gebouwd:** een rollende bewaartermijn van twee maanden op
  zoekterm-niveau data (`prune_zoekterm_historie()`, migratie 077), verankerd per klant op diens
  eigen laatste maand. Ontstond uit een schaalgesprek over 10.000 accounts en de disk-crash
  hierboven. Bracht de database van 373 MB naar 178 MB.
- **De UNIQUE op `accounts.client_id` opheffen** — blijft bewust uitgesteld. Herijkt tijdens fase
  1: hij blokkeert niet "Google + Meta voor één klant" (dat werkt al via de los op `client_id`
  gesleutelde `meta_connections`/`linkedin_connections`), alleen twee Google-accounts onder één
  klant. Smaller probleem, groter blast radius (minstens vier plekken met `.maybeSingle()` op
  `accounts.client_id`) dan aanvankelijk gedacht. Apart besluit zodra een klant het nodig heeft.

*Klaar wanneer:* elke bestaande grafiek toont dezelfde cijfers als ervoor, aangetoond met een test
en niet met een steekproef. Gedaan voor Google en Meta (exact gelijk); voor LinkedIn bewust een
ander (correcter) cijfer, hierboven verklaard in plaats van stilzwijgend doorgevoerd.

### Fase 2: analyses waar je op kunt bouwen — **KLAAR** (Search Console inmiddels ook, zie hieronder)
**Poort: fase 1 groen.**

- ~~Het gedeelde kanaaloutputcontract als TypeScript-type, met validatietests~~ — gedaan.
  `lib/analysis/channel-output-contract.ts`, met een echte mapper voor Google
  (`mapGoogleMonthlyToSharedOutput`). Geverifieerd tegen een echte klant/maand: alle rijen landen,
  niets zoekgeraakt (`scripts/verify-channel-output-contract.ts`).
- ~~Bestaande Google-output erop mappen via een maplaag~~ — gedaan, zie hierboven. De monthly-route
  van 2.913 regels is ongemoeid gebleven.
- ~~**Targetinvoer** voor specialisten, `client_targets` gevuld~~ — gedaan (migratie 082). Bleek
  groter dan gepland: `client_targets` lag al bekabeld maar was functioneel dood (0 rijen) terwijl
  `client_settings.kpi_targets` via een aparte weg de echte analyse dreef voor de 3 klanten die een
  target hadden. `client_targets` is nu de enige bron voor cpa/roas in `monthly/route.ts` en 4 van
  de 7 overige lezers (`bid-strategy`, `budget-allocation`, `biweekly`, `meta-briefing`); 2 lezers
  gebruiken `conversionsAbsolute` (geen client_targets-equivalent, bewust niet aangeraakt), 1
  gebruikt alleen een boolean-vlag. De invoer-UI (bestaande CPA/ROAS-velden in de instellingenpagina)
  schrijft voortaan naar beide bronnen tegelijk.
- ~~**Search Console** koppeling en signalen~~ — **gedaan (16 augustus), zie sectie 13.3.** Deze
  regel zei eerder "geen codewerk mogelijk zonder OAuth-credentials van de opdrachtgever" — dat
  bleek niet te kloppen. Vrijwel alles was zonder live credentials te bouwen en te testen (de vijf
  detectoren, de API-client, de config-laag, de beslistabel tegen `isBranded`); alleen de
  daadwerkelijke `runReport`/`searchAnalytics.query`-aanroep zelf wacht op een bureau dat via
  Instellingen verbindt. Dezelfde correctie gold voor GA4 (sectie 13.3).
- ~~De kwaliteitspoorten van shadow mode naar blokkerend~~ — **herzien.** Onderzocht: de negen
  poorten (`lib/decision/quality-gates.ts`) hingen nergens aan de echte, live pijplijn — alleen aan
  een admin-diagnosescherm en een niet-blootgestelde skeleton-route. Shadow mode op de live
  pijplijn bestond dus niet, en "naar blokkerend" had op dat moment niets om van te promoveren.
  Migratie 083 + `monthly/route.ts` roepen de negen poorten nu wél aan, op elke echte run, puur
  observerend (`quality_gate_observations`, fire-and-forget, nooit blokkerend). Geverifieerd tegen
  een echte klant/maand: alle 9 poorten leverden een resultaat op. Daadwerkelijk blokkerend maken
  wacht bewust op een periode aan verzamelde observaties — geen technische blokkade, een
  kalibratievraag.
- ~~`confidence_breakdown` als vijf componenten in het contract~~ — gedaan, deels. Twee van de vijf
  eerlijk gevuld met echte data: `effectSize` uit `sop_insights.change_pct` (2.650 van 3.462 rijen
  gevuld), `sampleSize` via dezelfde `buildCanonicalMetricMap` die de Evidence Gate al gebruikt.
  Drie blijven bewust `null`: `trackingQuality` omdat `fact_core.data_quality_score` op 1.0 staat
  voor alle 9.543 rijen zonder uitzondering (een dode default, geen gemeten signaal -- die tonen
  zou zelf de fake precisie zijn die regel 3 verbiedt), `consistency` omdat er geen multi-maand-
  lezing bestaat, `marketCorroboration` omdat God View leeg is. Geverifieerd tegen twee echte
  klant/maand-combinaties.
- ~~`market_relation_type` met `insufficient_data` als eerlijke standaard~~ — stond al zo in het
  contract vanaf de eerste versie.
- ~~**Campaign Type Intelligence** (per-campagnetype scorecards)~~ — **gedaan voor Search en PMax**,
  zie sectie 5.4. Shopping en Display blijven open (geen aparte campagnetype-data bekeken; PMax
  bleek zelf al twee van zijn vijf factoren zonder echte data te zitten, zie de kanttekening in
  5.4 — de asset-/placement-sync draait al langer niet).

*Klaar wanneer (herzien 15 augustus):* de zes regels uit sectie 3.2 aantoonbaar gehaald voor elk
kanaal dat echte data heeft — vandaag uitsluitend Google Ads, de enige historie die ooit echt
gesynct is. Voor kanalen zonder data (Meta, LinkedIn, GA4, Search Console) is `insufficient_data`
het bewijs dat de poort werkt, niet een teken dat hij dichtblijft: regel 3 van de vertrouwensdoctrine
zegt letterlijk dat dit een eerlijk antwoord is, geen storing.

De oorspronkelijke formulering ("handmatig nagelopen op een echte maand", zonder kanaal te
specificeren) was op dit punt onsluitbaar en is daarom herzien. Meta/LinkedIn/GA4/Search Console
krijgen pas echte data via een klant die ze gebruikt, en die klant komt bewust niet binnen voordat
het product waarmaakt wat het belooft (besluit, herbevestigd 15 augustus) — een cirkel die zichzelf
nooit doorbreekt als de poort alle kanalen tegelijk eist. Zie sectie 12, die dit risico al benoemde
voordat het zich voordeed, en fase 5 hieronder voor wat dit betekent voor "een klant die wil".

### Fase 3: uitvoering en werkvoorraad — **KLAAR (infrastructuur), ontkoppelen van echte SOP's is een aparte, latere beslissing**
**Poort: fase 2 groen.**

- ~~**`llm-router` omzetten naar OpenRouter met meerdere modellen** (besluit 2)~~ — **gedaan**
  (`622ea81`, `7646638`). `callRouted()` draait op echt OpenRouter; ernaast staat nu `callLayer()`
  met een laagroutering (`LAYER_MODEL`: triage/narrative/reasoning) die een model kiest per soort
  werk in plaats van per analysestap. Narrative-aanroepen (bid-strategy, budget-allocation,
  impression-share, period-evaluation, quality-score, rsa-insights, client-reports,
  `runAnalysis`), de search-terms-batches (triage) en monthly step 13 (reasoning, want dat is
  multi-hop-redeneren over stap 1-12) zijn gemigreerd. Een vierde laag, `strategic`, is er
  sindsdien bijgekomen (`lib/analysis/llm-router.ts:112-124`), niet apart bijgehouden in dit
  document tot de statusaudit van 17 augustus (sectie 14.6) dat corrigeerde — zie daar voor het
  volledige model-per-laag-overzicht en de volledige uitleg staat in `docs/
  ARCHITECTURE-MODEL-ROUTING.md`, geverifieerd tegen de live OpenRouter-catalogus. `callRouted()`
  blijft bestaan voor
  aanroepers die er nog op steunen — geen brede migratie in dezelfde wijziging als de laag zelf.
- ~~`generation_jobs` uitbreiden tot volwaardige action queue~~ / ~~Claim-logica met
  `FOR UPDATE SKIP LOCKED`~~ / ~~Verwerking via Vercel Scheduled Route~~ — **gedaan, met een
  bewuste scope-beperking.** `generation_jobs` bleek vandaag geen queue maar een SYNCHRONE
  progress-tracker: elke SOP-route (`monthly`/`weekly`/`biweekly`/`second_opinion`/
  `report_generation`/`pdf_generation`) schrijft de jobrij en doet het werk in dezelfde
  HTTP-request; niets pollde ooit op `status = 'queued'` om werk te *starten*. Migratie 004 had
  `attempts`/`scheduled_for`/`triggered_by` al klaarstaan maar ongebruikt.

  Sessiebeslissing: **infrastructuur eerst, ontkoppelen later.** `claim_generation_job()`
  (migratie 089, gefixt in 090) claimt atomisch met `FOR UPDATE SKIP LOCKED` — select en update
  in dezelfde PL/pgSQL-functie, dus dezelfde impliciete transactie. `app/api/cron/
  process-action-queue/route.ts` is de werker (zelfde skelet als
  `evaluate-hypotheses`/`evaluate-code-rood`: fail-closed op `CRON_SECRET`, `?dry_run=true`,
  per-item try/catch), aangesloten op zowel `callLayer()` als `controleerPlafond()`
  (uitgavenplafond) vóór elke verwerking. Retry-beleid is exact 004's kolomcommentaar: `attempts`
  telt mislukkingen, eerste mislukking krijgt 30 minuten backoff, een tweede is definitief
  (`lib/analysis/action-queue.ts`, puur en apart getest).

  Bewust NOG GEEN echt job_type hierlangs: de zes bestaande SOP-routes blijven volledig
  synchroon. Bewezen met het aparte job_type `queue_smoke_test` (migratie 089) — geen consument
  buiten deze route en zijn verificatie. Welk echt job_type ooit ontkoppeld wordt van zijn
  synchrone pad is een aparte beslissing; dat vergt het herschrijven van de aanroepende route zelf
  (nu: job aanmaken + synchroon uitvoeren; straks: job aanmaken + queued laten staan).

  **`vercel.json` bevat bewust GEEN cron-entry voor deze route** — expliciet besluit (16 augustus):
  geen enkele automatische planning tot het product live is. De route zelf is onschadelijk zonder
  planning (geen enkel job_type buiten `queue_smoke_test` heeft een handler, en niets maakt
  `queue_smoke_test`-rijen aan buiten wegwerpbare verificatiescripts), maar dat is geen reden om
  hem al te plannen. Handmatig aanroepen (met `CRON_SECRET`) blijft mogelijk voor verificatie; een
  cron-entry toevoegen is een aparte, expliciete stap zodra dat gewenst is.

  **Twee bugs gevonden via live verificatie tegen productie, allebei gefixt in migratie 090:**
  1. `claim_generation_job` (089) had `returns generation_jobs` (composiet) met `return null` bij
     een lege queue — PL/pgSQL/PostgREST serialiseert dat als een rij-van-nulls, geen JSON null.
     In JavaScript is dat object truthy, dus de stoplogica in de route sloeg nooit aan: een echte
     testrun verwerkte 24 fantoomjobs voordat de eigen veiligheidscap (25) hem stopte. Gefixt met
     `setof generation_jobs` (een echte lege result-set) plus een tweede, onafhankelijke check in
     de route zelf.
  2. **Pre-existing, niet door dit werk veroorzaakt:** `generation_job_events` had nooit een
     unique constraint op `(job_id, phase_key)`, terwijl `lib/progress/server.ts`'s
     `upsertEvent()` daar al sinds het bestaan van het progress-systeem van uitgaat.
     `onConflict:"job_id,phase_key"` faalde daardoor stil (gelogd, nooit doorgegooid) bij elke
     fase-overgang in elke echte SOP-run — de zichtbare voortgangsbalk werkt (aparte, losse
     update), maar de fijnmazige gebeurtenissengeschiedenis is al die tijd niet weggeschreven.
     Migratie 090 voegt de ontbrekende constraint toe (geverifieerd: 1.926 bestaande rijen, nul
     duplicaten op dat paar — veilig additief).

  Geverifieerd tegen productie met wegwerpbare `queue_smoke_test`-rijen: gelijktijdige claims op
  twee rijen leveren gegarandeerd verschillende ids op (geen dubbele claim), een lege queue geeft
  na de fix een echte null, een volledige run (claim → echte `callLayer`-call → `markProgress
  Completed`, inclusief fase-events) slaagt, een kunstmatig laag uitgavenplafond blokkeert de
  verwerking en zet de job terug naar queued zonder een mislukking te boeken, en een bekend maar
  niet-geregistreerd job_type (`pdf_generation`) faalt expliciet in plaats van stil te blijven
  hangen. Alles opgeruimd na de test, geen sporen achtergebleven.

### Fase 4: het geheugen — **KLAAR**
**Poort: fase 3 groen.**

- ~~`agency_memory_events`, append-only, tien eventtypes~~ — **gedaan (migratie 091, gefixt in
  092/093).** De tien eventtypes stonden nergens gespecificeerd — de negentien strategische
  documenten die sectie 0 noemt (waaronder vermoedelijk AGENCY_MEMORY_AND_PLAYBOOK_ENGINE)
  bestaan niet in deze repo — en zijn opnieuw ontworpen tegen wat al bestond:
  `hypothesis_proposed/accepted/rejected/executed/not_executed/outcome_met/outcome_missed/
  unmeasurable/expired` hebben allemaal een echte schrijver; `confidence_recalibrated` (loop 5,
  sectie 4) bewust nog niet — dat vergt een kalibratieberekening die nog niet bestaat.
  Append-only wordt op databaseniveau afgedwongen (triggers, niet alleen een RLS-conventie: de
  app schrijft via de service role, die RLS omzeilt).
- ~~Aansluiten op de bestaande hypothese-evaluatiecron~~ — **gedaan.**
  `evaluate-hypotheses/route.ts`'s `writeVerdict()` schrijft nu ook memory-events, idempotent
  gekoppeld aan dezelfde `.is("evaluated_at", null)`-guard als het verdict zelf.
- ~~Retroactief vullen vanuit de 127 rijen in `sprint_hypotheses`~~ — **gedaan**
  (`scripts/backfill-agency-memory-events.ts`, idempotent, 163 events voor de 127 rijen: 127
  proposed, 31 accepted, 5 rejected, 0 outcome-gerelateerd — de evaluatiecron heeft in productie
  nog niets geëvalueerd, dus dat laatste getal is eerlijk nul, geen bug).
- ~~Negatieve leermomenten expliciet uit `decision_reason`~~ — **gedaan, met een bijvangst-fix.**
  `monthly-hypotheses/route.ts` berekende `decision_reason` via `decideTransition()` maar
  schreef die nooit weg (de reden bleef verstopt in `rationale`'s `rejected_reason`-veld) — nu
  gefixt. De backfill leest voor bestaande rijen daarom beide bronnen.
- ~~**Het trackrecordscherm uit sectie 3.3**~~ — **gedaan.** Nieuwe tab in de Decision Terminal
  (`components/terminal/trackrecord-view.tsx`), gevoed door `/api/insights/trackrecord`.
  Uitsplitsing "waar hadden we het vaakst mis" gebruikt `sprint_hypotheses.source`
  (analysis/second_opinion/search_terms/...) — de fijnste indeling die vandaag echt bestaat;
  sectie 3.3's voorbeeld ("creative fatigue op Meta") suggereert een fijnmaziger categorie die
  nergens als apart veld is vastgelegd, en die verzinnen zou de gok zijn die de
  vertrouwensdoctrine verbiedt.

**Twee bugs gevonden via live verificatie tegen productie, allebei uit dezelfde wortel:**
`hypothesis_id` had `on delete cascade`, en een cascade-delete implementeert Postgres zelf als
een DELETE tegen de kindtabel — die de append-only-trigger net zo hard weigerde als een
handmatige delete. Eerste fix (092): `on delete set null` — een memory-event is een historisch
feit dat niet hoort te verdwijnen omdat de bronrij later wordt opgeruimd. Bleek zelf ook een
UPDATE te zijn (de FK zet het veld intern op null), die dezelfde trigger óók blokkeerde. Tweede
fix (093): de trigger onderscheidt nu expliciet "alleen `hypothesis_id` wordt null, verder
niets" (toegestaan, dat is de FK-machinerie zelf) van elke andere UPDATE (verboden). Beide keren
rolde de transactie netjes terug bij het falen — geen corruptie, alleen een mislukte delete.

*Klaar wanneer:* het trackrecordscherm echte cijfers toont over echte hypotheses. **Gehaald** —
geverifieerd tegen een echt account (`gads-8714777147`): 48 voorgesteld, 8 geaccepteerd, correct
uitgesplitst naar bron. Trefpercentage toont eerlijk `null` zolang de evaluatiecron nog niets
geëvalueerd heeft, in plaats van een gegokt getal. Dit is het moment waarop het product
demonstreerbaar wordt.

### Fase 5: launching customer
**Poort: fase 4 groen, en een klant die wil.**

**"Een klant die wil" (herzien 15 augustus):** een klant op wat het product vandaag aantoonbaar
waarmaakt — de Google Ads-analyse volgens de zes regels uit sectie 3.2 — niet op de volledige
multi-kanaal-visie uit de negentien strategische documenten. Meta/LinkedIn/GA4/Search Console
blijven `insufficient_data` tot ze dat eerlijk niet meer zijn, en dat wordt niet voor de klant
verzwegen: het IS de vertrouwensdoctrine in werking (regel 3, sectie 3.2). Vastgelegd naar
aanleiding van de vraag hoe dit product ooit een eerste klant kan krijgen als elk kanaal eerst
tegen een klant getest moet worden die er nog niet is — dezelfde cirkel als bij de fase-2-poort
hierboven, en met dezelfde oplossing: positioneren op wat bewezen is, eerlijk zijn over wat dat niet
is, in plaats van wachten op een validatie die nooit vanzelf komt.

Geen nieuwe bouw. Draaien, meten, bijstellen. Dit is de fase waar het plan zich bewijst of niet, en
de enige fase waarvan de uitkomst het plan mag wijzigen.

### Fase 6: de markt
**Poort: vier bureaus met opt-in, segmentdekking boven zestig procent.**

- **`app_settings`-klantenlijst uitfaseren voordat het tweede bureau aansluit.** Live incident
  15 augustus: de zijbalk-klantenlijst (`lib/clients.ts` sleutel `api_clients`, `lib/visible-
  clients.ts` sleutel `visible_client_ids`) is één platte, gedeelde `app_settings`-rij zonder
  `agency_id` -- letterlijk dezelfde lijst voor alle gebruikers, van elk bureau. Migratie 087 gaf
  de tabel een policy (`auth.uid() is not null`, was RLS-aan-zonder-policy, zelfde bugvorm als
  `platform_beheerders` in 084/086) zodat de zijbalk vandaag weer werkt met één echt bureau. Dat
  is een noodgreep: zodra bureau twee aansluit, ziet bureau A's gebruiker bureau B's klantnamen
  in zijn menu en omgekeerd, ook al blijft de onderliggende data afgeschermd via RLS op
  `accounts`. Moet voor die tijd vervangen zijn door een zijbalk die rechtstreeks uit `accounts`
  leest via `app_zichtbare_klanten()`, dezelfde bureaugrens die de rest van de app al gebruikt.
- OAuth per bureau volledig (sectie 6), want zonder dat gaat deze poort nooit open
- `gv_source_qualification` op de bestaande regels uit `lib/benchmark/cel.ts`
- `gv_private_contributions`, service-role only, geen policy
- `gv_market_signals`, een tabel met `period_type`
- `ctrl_intersection_context`

**Het datamodel, uitgewerkt op papier (16 augustus).** Op verzoek verder uitgewerkt zodat het bij
de eerste opt-ins direct om te zetten is naar migraties. Dit blijft documentatie — er is vandaag
geen rij, geen tabel, geen schema-wijziging, en niets hieronder wordt gebouwd voordat deze poort
opengaat (sectie 11: "geen module die gebouwd wordt voor een klant die er niet is").

De keten heeft vier stappen, bewust in aparte tabellen omdat elke stap een ander toegangsniveau
heeft:

1. **`gv_source_qualification`** — per (account, periode): mag deze rij überhaupt meedoen. Dit is
   een poortbeslissing, geen aggregatie, en hij staat apart van `agencies.benchmark_optin_at`
   (migratie 064, al gebouwd) omdat toestemming op bureauniveau iets anders is dan "heeft dit
   account voor deze periode canonieke feiten die volledig genoeg zijn om mee te tellen" — een
   bureau kan toestemming geven terwijl een specifiek account die maand `insufficient_data` staat
   (regel 3, sectie 3.2). Voorgestelde velden: `agency_id`, `client_id`, `channel`, `period`
   (maand), `bedrijfsmodel` en `niche` (uit `client_settings`, op het moment van kwalificeren
   gekopieerd, niet live gejoined — een niche die later verandert mag een oude periode niet met
   terugwerkende kracht herschrijven), `gekwalificeerd boolean`, `reden` (tekst, waarom niet als
   dat zo is). Gevuld door een periodieke job die over `client_settings` × `fact_core` loopt, geen
   gebruikersactie.
2. **`gv_private_contributions`**, service-role only, geen policy — de rij per gekwalificeerd
   account per periode met de eigen cijfers erin (de metrieken die de benchmark meet). Dit is de
   enige tabel in de keten waar een individueel bureau zijn eigen getal in herkent, en dat is
   precies waarom hij nul policies krijgt: geen enkele gebruiker, ook niet de eigenaar van de rij,
   leest hem rechtstreeks. Alleen de aggregatiejob (service role) leest hem om `gv_market_signals`
   te bouwen. Zonder deze scheiding is "geanonimiseerd" een claim in plaats van een eigenschap van
   het systeem.
3. **`gv_market_signals`**, een tabel met `period_type` — de uitkomst van `celoverzicht()`
   (`lib/benchmark/cel.ts`, al gebouwd en getest, puur) toegepast op `gv_private_contributions`:
   per `Celsleutel` (channel, model, niche) de samengevatte cijfers, maar alleen als
   `beoordeelCel()` `deelbaar: true` teruggeeft. Een cel die de drempel niet haalt krijgt geen rij
   — geen rij met nullen, gewoon afwezig, zodat "geen data" nooit met "slecht scorend" te
   verwarren is. `period_type` (week/maand/kwartaal) omdat God View Pulse (sectie 7) een hogere
   cadans nodig heeft dan Standard. Dit is de enige tabel die God View Standard rendert.
4. **`ctrl_intersection_context`** — geen marktdata, maar de brug tussen één klantaccount en de
   cel waar het in valt: per (account, periode) een verwijzing naar de van toepassing zijnde
   `gv_market_signals`-rij, plus het eigen cijfer ernaast (uit `fact_core`, niet gedupliceerd uit
   `gv_private_contributions` — twee plekken met hetzelfde getal is twee plekken die uit elkaar
   kunnen lopen). Dit is wat sectie 10.1's "markt of jij"-demo en God View Tactical rechtstreeks
   zouden lezen: één rij, geen live join over drie tabellen bij elke paginalaad.

De volgorde waarin dit gebouwd zou worden als de poort opengaat: 1 en 2 kunnen zodra bureau twee
is aangesloten (ze hebben geen vier bureaus nodig, alleen een tweede bron om te bewijzen dat de
kwalificatie- en scheidingslogica standhoudt met echte, verschillende data). 3 kan pas rijen
opleveren zodra `MIN_BUREAUS` (vier) en `MIN_ACCOUNTS` (tien) gehaald zijn — dat is letterlijk de
poort. 4 volgt op 3, per klant, in dezelfde cadans als 1.

**Agency twee: het onboardingplan (16 augustus).** Fase 6 vraagt om vier bureaus met opt-in; dat
begint bij één, en de volgorde daarvan is waar de fouten zitten:

1. **De `app_settings`-klantenlijst moet vervangen zijn vóórdat bureau twee een account aanmaakt**
   — niet erna. De noodgreep uit migratie 087 werkt met één bureau per ongeluk goed (er is niemand
   om mee te verwarren); zodra er een tweede is, ziet elk bureau in de zijbalk het complete
   klantmenu van het andere. Dit is daarom de eerste stap van agency twee, niet een los werkpunt
   dat "ooit voor fase 6" moet gebeuren.
2. **OAuth voor bureau twee's eigen Google-account, end-to-end, met een echt tweede account** —
   niet een tweede rij onder het eerste bureau's MCC. Dit is het eerste échte gebruik van
   `agency_connections` (migratie 062, nul rijen vandaag) en van de vault-functies (migratie 063);
   tot dan is die code ongebruikt in productie en kan hij subtiel stuk zijn zonder dat het opvalt.
3. **RLS-bureaugrens narekenen, niet aannemen.** Sectie 2.3 en de migraties 057-059 leggen de
   bureaugrens vast op basis van één bureau se data; met een tweede bureau moet bevestigd worden
   dat niemand van bureau A een rij van bureau B kan lezen, over alle tabellen, niet alleen
   `accounts`. Zelfde discipline als dit hele traject al gebruikte voor elke nieuwe migratie: een
   wegwerpbaar `zztest-`-verificatiescript tegen productie, met een echte tweede `agency_id`, dat
   expliciet probeert een grens te overtreden en verwacht dat het faalt.
4. **`gv_source_qualification` en `gv_private_contributions` (hierboven) kunnen zodra agency
   twee's eerste klant meedoet**, zodat de scheiding tussen "eigen data" en "marktbijdrage" met
   twee echte bronnen getest is voordat een derde en vierde bureau volgen. Niet nodig om agency
   twee te laten draaien, wel de goedkoopste manier om de God View-keten te bewijzen zonder op
   vier bureaus te wachten.
5. **Geen `gv_market_signals`-rijen tot bureau vier.** Punt 4 vult tabellen die niets naar buiten
   brengen; met twee of drie bureaus faalt elke cel op `MIN_BUREAUS` (vier) en dat hóórt zo —
   `beoordeelCel()` bestaat juist om dat af te dwingen, niet om na drie bureaus alsnog "even te
   kijken hoe het eruitziet."

### Fase 7: de betaalde modules
**Poort: module verkocht.**

- AI Council met harde rondelimiet en kostenplafond per review
- Proof Engine op het patroon van `second_opinion_runs`
- `ctrl_agency_identity` uit het geheugen
- `gv_market_patterns` na twaalf maanden gevulde signalen

**Uitgewerkt op papier (16 augustus).** Zelfde regel als bij fase 6: dit legt de vorm vast, niet
de prijs of de limiet zelf. `lib/analysis/credit-costs.ts` laat precies zien waarom dat
onderscheid ertoe doet — `CREDIT_COSTS` staat daar al sinds migratie 070 leeg, met de reden in het
bestand zelf: een verzonnen getal zou "straks als een afgesproken prijs ogen terwijl niemand hem
heeft vastgesteld." Diezelfde tucht geldt hier.

- **AI Council: rondelimiet en kostenplafond.** Het mechanisme bestaat al twee keer in dit
  product, alleen nog niet samengevoegd voor dit doel: `lib/analysis/uitgavenplafond.ts`'s
  `controleerPlafond()` (per-bureau EUR-plafond, zacht bij 80%, hard bij 100% — hetzelfde patroon
  dat fase 3's `process-action-queue`-route al aanroept vóór elke verwerking) en
  `lib/analysis/llm-router.ts`'s `callLayer()` met zijn kostenschatting per laag. Een AI
  Council-review zou een reeks `callLayer("reasoning" | "strategic", ...)`-aanroepen zijn die
  elkaar uitdagen; de rondelimiet is dan een simpele teller die stopt bij een nog te bepalen
  maximum, het kostenplafond is dezelfde `controleerPlafond()`-aanroep die fase 3 al gebruikt,
  toegepast per review in plaats van per queue-run. Het getal zelf — hoeveel rondes, hoeveel euro
  — is een productbeslissing die wacht op een verkochte module, geen technisch detail.
- **Proof Engine op het patroon van `second_opinion_runs`.** Een Second Opinion-run (draait al,
  RLS via migratie 065) legt per run een probleem, het bewijs en een oordeel vast. Proof Engine
  zou dezelfde vorm toepassen op verkoop: een prospect noemt een probleem, en de engine zoekt in
  `agency_memory_events` naar `hypothesis_outcome_met`-rijen met een vergelijkbare `reason` — niet
  om een gegarandeerde uitkomst te beloven, maar om te laten zien wat er bij vergelijkbare
  problemen eerder daadwerkelijk gebeurd is. Vandaar de eis van zes maanden historie (sectie 7's
  tabel): minder dan dat is te weinig om "vergelijkbaar" nog eerlijk te kunnen zeggen. Geen nieuwe
  tabel — een leesfunctie boven wat fase 4 al schrijft.
- **`ctrl_agency_identity` uit het geheugen.** Geen los formulier waar een bureau zichzelf
  beschrijft — dat is een claim, geen bewijs, en deze architectuur is gebouwd om dat verschil
  serieus te nemen (sectie 3, de vertrouwensdoctrine). In plaats daarvan een periodieke
  samenvatting, berekend over de `agency_memory_events` van dat ene bureau: welke `source`
  (sectie 3.3) het vaakst een geaccepteerde hypothese oplevert, welk kanaal het vaakst een
  `outcome_met` haalt, waar `hypothesis_rejected` clustert. Een profiel dat het bureau over
  zichzelf ontdekt in plaats van intypt — en precies de reden dat deze module ná fase 4 staat en
  niet ervoor: zonder geheugen is er niets om samen te vatten.
- **`gv_market_patterns` na twaalf maanden gevulde signalen.** Bouwt op `gv_market_signals`
  (fase 6) zoals `ctrl_agency_identity` bouwt op `agency_memory_events`: geen nieuwe databron, een
  trendberekening over periodes van een tabel die al bestaat. Twaalf maanden is geen ronde
  marketingclaim maar het minimum om een seizoenspatroon van een eenmalige uitschieter te kunnen
  onderscheiden — een cel met acht maanden data kan een zomerdip niet van een structurele daling
  onderscheiden. Dezelfde `Celsleutel`-indeling als `gv_market_signals`; de nieuwe as is de tijd,
  niet het segment.

---

## 10. De marketingsite

De site bestaat al: prijzen met zes tiers, een modulewinkel, een zesstaps loop, 21 blogposts, een
vergelijkingspagina, how-it-works, faq en demo. De opgave is niet bouwen maar herrichten rond de
vertrouwensdoctrine.

### 10.1 Wat er verandert

**De belofte gaat van capaciteit naar trackrecord.** Nu verkoopt de site wat het product doet. Na
fase 4 kan het verkopen wat het product heeft aangetoond, en dat is een andere en veel sterkere
pagina. Dit is de reden dat de siteherziening na fase 4 staat en niet ervoor.

**De demo wordt de "markt of jij"-vraag.** Een interactief moment dat in dertig seconden laat zien
wat geen enkel dashboard kan: dezelfde CPA-stijging, drie keer, met drie verschillende oorzaken en
drie verschillende adviezen. Dat is het product in een scherm.

**Foundation wordt de instap en niets anders.** Permanent gratis, geen trialtaal. Foundation levert
de netwerkdata waar God View op draait; dat is de ruil en die mag expliciet zijn.

**De `gebouwd`-conventie blijft en wordt strenger.** De site zegt vandaag al eerlijk welke modules
nog niet bestaan. Dat is zeldzaam en het is een verkoopargument op zich: een leverancier die op de
prijspagina toegeeft wat er nog niet is, wordt geloofd over wat er wel is. Dat is dezelfde regel 3
uit sectie 3.2, toegepast op de marketing.

### 10.2 De volgorde

1. **Nu:** niets aan de site. Elke claim die nu wordt toegevoegd, moet straks worden teruggenomen.
2. **Na fase 2:** de how-it-works herschrijven rond de zes regels. Dit kan zodra de analyses
   aantoonbaar aan de regels voldoen.
3. **Na fase 4:** het trackrecord als hero. De demopagina met de "markt of jij"-vraag.
4. **Na fase 5:** de launching customer als case, met echte cijfers en met naam als het mag.
5. **Na fase 6:** God View-secties activeren; `gebouwd` op true zetten wanneer dat waar is.

Volle gas op sales hoort na stap 4, niet eerder. Een demo die converteert op een belofte die het
product nog niet waarmaakt, kost meer dan hij oplevert: het eerste bureau dat afhaakt vertelt het
door in een markt waar iedereen elkaar kent.

### 10.3 Prijsstrategie: tiers, modules en positionering — samengevat (22 augustus 2026)

Stond tot nu toe verspreid over de commentaren in `lib/marketing/tiers.ts` en `lib/marketing/
modules.ts` plus losse `17.xx`-logregels. Hier op één plek, gebouwd op verzoek van de eigenaar zodat
er niet meer in twee bestanden gezocht hoeft te worden. Bron is uitsluitend de code/site zelf —
`lib/marketing/tiers.ts`, `lib/marketing/modules.ts`, `app/(marketing)/pricing/page.tsx`,
`app/(marketing)/vs/page.tsx`, `lib/marketing/foundation-cap.ts`, `lib/tenancy/sop-dekking.ts`.

#### De zes tiers

| Tier | €/mnd | Credits/mnd | SOP-dekking | Focus |
|---|---|---|---|---|
| **Foundation** | 0 (permanent gratis) | 0 | 0 (geen automatische SOP's) | Connect everything. See what happened, always free. |
| **Core** | 749 | 10.000 | 20 accounts | The data engine and operational foundation. |
| **Growth** | 1.249 | 25.000 | 50 accounts | Portfolio overview and light narrative control. |
| **Scale** | 1.999 | 50.000 | 100 accounts | Visual control, IP, and priority. |
| **Professional** | 2.999 | 100.000 | 200 accounts | E-commerce dominance and enterprise tech. |
| **Enterprise** | Custom | 500.000 | ∞ ("maximaal, maar hard gecapt" in de blueprint) | Custom-built for mega-agencies. |

Elke tier bevat alles van de tier eronder (cumulatief, `lib/chat/toegang.ts`'s RANG erft omhoog) —
dat staat systemisch op de pricing-pagina, niet herhaald per kaart. Prijzen zijn charm-pricing: het
bedrag net onder het ronde honderdtal (749/1.249/1.999/2.999), de gangbare SaaS-conventie, gekozen
uit de door de eigenaar aangeleverde paren op 11 augustus 2026 — dat leveringsmoment is ook het
scharnierpunt waarop de featurelijst van placeholder naar definitief ging.

**Gebouwd vs roadmap, per 22 augustus 2026** (elke feature draagt een `gebouwd`-vlag, "Coming soon"
i.p.v. verzwegen of als feit gepresenteerd):
- **Al echt in het product:** Google/Meta/LinkedIn Ads-koppeling, unlimited accounts/kanalen/
  gebruikers (geen cap in `agencies.licentie`), dashboarding/forecasting/KPI-monitoring, Agency
  Memory (hypotheses/sprintitems/leerpunten), Code Oranje & Code Red (cron + UI + persistentie,
  migratie 073), Cross-Account Portfolio-view, de kredietgrootboek-infrastructuur zelf (migratie
  070 — alleen de prijs per analyse staat nog leeg).
- **Nog roadmap:** Microsoft/Bing Ads (nul code — geen synctabel, geen rij in de database), GA4-
  integratie (data-access-laag geeft altijd "absent" terug voor een echt account), externe Slack/
  Teams-alerts, de volledige rapportage-aanpasbaarheid vanaf Growth (koppen/body bewerken,
  verbergen, 3 master-templates, grafiekopties — Core heeft alleen kale, niet-aanpasbare
  rapportage), Custom Playbook Engine + AI SOP Extractor, Priority Queue, Business Intelligence
  Connect (Shopify/WooCommerce/WordPress — `ECOMMERCE_KOPPELING_GEBOUWD = false`, één vlag die ook
  het blogartikel erover dekt), MCP Sandbox, en alles onder Enterprise.

**Beslissingen die in de featurelijst zitten, niet vanzelfsprekend:**
- **CRM eruit, e-commerce blijft.** Professional noemde ooit "Business Intelligence Connect:
  Shopify, WooCommerce, CRM, WordPress" — botste met de eerder al vastgelegde "geen CRM/ERP-
  koppeling, hier wil ik echt wegblijven" (naar aanleiding van het Funnel.io-reverse-engineering-
  document). CRM eruit; Shopify/WooCommerce/WordPress waren nooit het bezwaar.
- **BI-API/webhook-exports nooit standaard, op geen enkele tier — herbevestigd, geen incident.**
  Bewuste, herhaalde productbeslissing (zie ook §11 "Wat we niet bouwen"): alleen op aanvraag en
  alleen bij genoeg volume, zelfs niet als standaard-inclusie op Enterprise ("Custom" prijst toch
  al per klant). Mag niet stilzwijgend terugkomen als standaard-tier-feature.
- **Foundation-launchcap: 15, geen live teller.** `FOUNDATION_CAP` in `lib/marketing/foundation-
  cap.ts`, verlaagd van 50 naar 15 op 15 augustus. Twee redenen: (1) de API-belasting bewust
  opschaalbaar houden terwijl de Meta/LinkedIn-pipelines nog nooit tegen een echt gekoppeld account
  hebben gedraaid, (2) de 8GB-database niet laten vollopen met gratis Foundation-data voordat er
  omzet tegenover staat — schept als bijeffect ook exclusiviteit op een tier die toch al permanent
  gratis blijft. Bewust GEEN "X van de 15"-teller op de site: alleen een boolean naar buiten, want
  een cijfer dat moet blijven kloppen is een belofte en er is geen self-serve flow die het
  automatisch bijhoudt (`agencies.licentie` wordt handmatig gezet).
- **Second Opinion-welkomstcadeau: 5 gratis trialruns bij elke upgrade naar een betaalde tier**
  (migratie 074, `lib/analysis/second-opinion-trial.ts`), zichtbaar als een gedraaide, gestippelde
  tag op elke betaalde kaart (niet als los blok, niet als begraven checkmark — twee eerdere versies
  daarvan zijn expliciet afgewezen). Nadrukkelijk GEEN permanente tier-eigenschap: een
  acquisitiemiddel voor de launch, bedoeld om de losse Second Opinion-module (€250/mnd) daarna
  daadwerkelijk te laten afnemen. Een limiet op eerste-X-afnemers of eerste-X-weken is overwogen
  maar bewust niet gebouwd — "dit moet nog bedacht worden," open gelaten, niet half afgemaakt.

#### De modulewinkel ("The Intelligence Store") en bundels

Losse add-ons onder de tier-grid, zelfde `gebouwd`-discipline. **Al echt gebouwd:** Second Opinion
(€250/mnd, werkende PDF-export), Whitelabel Portal (€500/mnd, `agencies.whitelabel_actief`,
migratie 068), Volume Compute (dynamisch geprijsd, het kredietgrootboek zelf is echt — alleen de
zelfbedienings-koopflow is hier gesimuleerd). **Nog geen spoor in de codebase:** AI Council
(€300/mnd), Demand Intelligence (€250/mnd), Demand Flow Intelligence (€350/mnd, expliciet ánders
dan Demand Intelligence — die is Search Console/SEO-vs-betaald, deze is kanaal-halo-effecten tussen
Google/Meta/LinkedIn/Bing), Proof Engine (€150/mnd). **God View** (€750/1.250/2.500 voor Standard/
Tactical/Pulse) is nadrukkelijk geen simpele opklimmende reeks — Tactical en Pulse hebben BEIDE
zowel de marktdata (Standard) als het leergeheugen (`agency_memory_events`, fase 4) nodig, zie §7.
Twee bundels: **Agency Growth Bundle** (Second Opinion + Proof Engine, €325/mnd) en **Deep
Intelligence Bundle** (AI Council + Demand Intelligence, €450/mnd).

Elke module draagt drie gescheiden stukken tekst met elk hun eigen taak, geen onderlinge herhaling:
`omschrijving` (wat het doet, altijd zichtbaar op de kaart), `positionering` (waarom/hoe verkocht —
de info-icoon-popover, bv. Second Opinion: "built to win the next pitch, not to audit your own
team"), `detail` (de volledige uitleg in het uitklap-paneel).

#### Positionering en messaging

**"No Limits"** is de kernbelofte op de pricing-pagina zelf: elk plan schaalt met het aantal
accounts, zonder nieuwe factuur per extra klant — vergeleken met de sector, waar dat zeldzaam is
(zie hieronder). **Radical transparency** is de tweede pijler: niet-gebouwde features krijgen een
zichtbaar "Coming soon"-label i.p.v. verzwegen te worden — zelf benoemd als verkoopargument ("een
leverancier die op de prijspagina toegeeft wat er nog niet is, wordt geloofd over wat er wel is").

**De Compare-pagina (`/vs`, "Beyond the Dashboard Layer")** zet dit tegenover de markt op vier
assen, elk met een concreet "×" en "✓":
1. **The Business Model:** "The Success Tax" (prijs gekoppeld aan ad spend/GMV, groeit met de
   klant) tegenover **Predictable Infrastructure** (vlakke tier-prijs, optioneel Volume Compute).
2. **Agency Memory:** geïsoleerde accountsilo's (wat één accountmanager leert blijft bij die
   persoon) tegenover **Agency Memory** (geleerde lessen overleven een personeelswissel).
3. **The End Product:** passieve dashboards/inzichten (jij moet nog bedenken wat te doen)
   tegenover **A Quality-Gated Hypothesis, Ready to Execute** (diagnose, hypothese en kwaliteitspoort
   al gedaan — één concrete aanbeveling, geen dashboard om te interpreteren).
4. **The Handoff:** handmatige diagnose én handmatige uitvoering over elk platform apart
   tegenover **One Handoff: You Execute** (nul handoffs voor diagnose/prioritering/attributie — het
   enige dat overblijft is zelf op de knop drukken in het eigen advertentieplatform).

De pagina onderbouwt "the success tax" met acht met naam genoemde concurrenten en hun eigen
gepubliceerde prijsstructuur (Optmyzr — 30-dagen-spend, Triple Whale — 12-maands-GMV, Madgicx —
maandelijkse Meta-spend, Skai — jaarlijkse spend, Revealbot — gecombineerde spend over accounts,
Northbeam — mediaspend + pageviews, Adalysis — maandelijks herberekende spend, Opteo —
accountaantal + spend-plafond), met een disclaimer dat dit op elk platforms eigen publieke
structuur is gebaseerd, niet actuele tarieven. Homepage's `ComparisonBlock` gebruikt dezelfde
"erbovenop, niet in plaats van"-framing (niet "stop met dashboards bouwen" — dat zou tegenspreken
dat Foundation zelf een gratis dashboard is).

---

## 11. Wat we niet bouwen

Even belangrijk als de rest. Dit is de lijst die voorkomt dat het plan uitdijt.

- **Geen `fact_performance_core`.** `fact_core` is al wide; een tweede canonieke laag verdubbelt de
  migratie-, view- en poortkosten voor niets.
- **Geen `dim_segment`.** Bedrijfsmodel, niche, aov en landen staan in `client_settings` met een
  doordachte keuzelijst in `lib/benchmark/segment.ts`.
- **Geen tabel per platformsignaal.** Signalen zijn afleidingen, geen feiten. Ze horen in
  TypeScript boven de canonieke laag.
- **Geen tweede queue naast `generation_jobs`.** Twee queues is twee claim-implementaties en twee
  plekken waar een job kan blijven hangen.
- **Geen `out_*`-familie.** De bestaande outputtabellen werken en hebben dertig schrijfplekken.
- **Geen hernoeming van de bronlaag.** Dat is met migratie 054 al een keer gedaan.
- **Geen n8n, geen externe workflowtool, geen Edge Functions.** Vercel plus Supabase, meer niet.
- **Geen module die gebouwd wordt voor een klant die er niet is.** Poorten in fase 6 en 7.
- **Geen verlaagde benchmarkdrempels om God View eerder te kunnen tonen.** De motivering staat in
  `lib/benchmark/cel.ts` en anticipeert die verleiding letterlijk.
- **Geen lege provider die nul signalen teruggeeft.** Dat leest als "gemeten en niets gevonden" en
  dat verschil is bewust bewaakt in de bestaande code.
- **Geen BI-API/webhook-exports als standaard tier-inclusie.** Herhaaldelijk door de eigenaar
  bevestigd (laatst 16 augustus 2026): dit wordt nooit een standaardfeature van een tier, alleen
  op aanvraag en alleen als het genoeg oplevert. Staat op de Enterprise-regel in
  `lib/marketing/tiers.ts` als "available on request... not a standard inclusion" — dat is de
  vergrendelde tekst, geen tussenstap naar een standaard rollout.

---

## 12. Wat er van dit plan afhangt

Drie dingen kunnen dit plan omgooien en het is eerlijk om ze te benoemen.

**De sync.** Als de Google Ads-toegang niet terugkomt, is er geen data om op te bouwen en verandert
fase 0 van een reparatie in een blokkade. Dit moet als eerste worden vastgesteld.

**De Meta MDP-goedkeuring.** `lib/meta/sync.ts` wacht erop. Zolang die er niet is, blijft Meta in
elke analyse een kanaal met een adapter en geen data. Dat raakt Demand Flow Intelligence direct,
want die module gaat juist over het samenspel tussen kanalen.

**Bureau twee, drie en vier.** De hele God View-planning hangt hieraan. Komen ze binnen zes
maanden, dan is fase 6 realistisch. Duurt het langer, dan verschuift de waarde van dit product naar
loop 2 en loop 5, en die staan gelukkig al vooraan in de volgorde. Dat is geen toeval: het plan is
zo gebouwd dat het ook zonder netwerk een product oplevert dat een bureau wil hebben.

---

## 13. Implementatieplan: coming-soon-correcties en het mobile/huisstijl-traject (16 augustus)

Geen fase-poort — dit werk dient de klant die er al is, niet een klant die er nog niet is, en heeft
geen credential-afhankelijkheid. Het is puur ingepland werk, in twee delen.

### 13.1 Marketing-copy-correcties

Een audit van elke `gebouwd`-vlag op de marketing site tegen wat deze sessie live tegen de
database en de codebase heeft vastgesteld, leverde twee echte overclaims op — dingen die als
`gebouwd: true` stonden terwijl een klant ze vandaag niet kan gebruiken. Beide gecorrigeerd:

- **`lib/marketing/tiers.ts` (Foundation-tier) en `app/(marketing)/how-it-works/page.tsx`**:
  "Microsoft Ads" stond gebundeld met Google/Meta/LinkedIn op `gebouwd: true`, terwijl
  `channel-provider.ts` zelf zegt dat er geen synctabel en geen rij voor bestaat — en de
  kanalenbalk (`trust-banner.tsx`) op dezelfde site "Bing Ads" al correct als niet-gebouwd toonde.
  Losgetrokken in een eigen regel, `gebouwd: false`.
- **`lib/marketing/tiers.ts` (Core-tier)**: "GA4 integration" stond op `gebouwd: true` op grond van
  "de code bestaat" (`lib/ga4/`), niet op grond van "een klant krijgt hier live data uit" — en dat
  laatste is precies de maatstaf die sectie 7 van dit document zelf stelt. Live geverifieerd
  tijdens sectie 5.6's onderzoek: `fetchGa4Dataset` geeft voor een echt account altijd `"absent"`
  terug, en `client_settings.ga4_config` bestaat niet eens in productie. Gezet op `gebouwd: false`.

**Bewust NIET gewijzigd, na verificatie:** de Whitelabel Portal-module (`whitelabel_actief`
blijkt echt gewired — admin-toggle, instellingenscherm, sidebar-logo-swap draaien allemaal echt,
zie `app/api/admin/whitelabel/route.ts` en `components/layout/sidebar-logo.tsx`) en Volume
Compute (`credit-costs.ts`'s eigen redenering — de infrastructuur blokkeert echt, alleen de prijs
per analyse is nog een open beslissing — is een verdedigbaar standpunt, geen overclaim, en is niet
opnieuw opengetrokken zonder sterker bewijs dan er nu is).

**BI-API/webhook-exports blijft expliciet op "alleen op aanvraag" staan** (sectie 11) — geen
onderdeel van dit of enig ander implementatieplan als standaardfeature, ongeacht welke tier.

### 13.2 Mobile-friendly en huisstijl-eenmaking

**Bevinding, tegen de code onderzocht, niet aangenomen:** marketing en dashboard delen één
`app/globals.css` maar gebruiken hem als twee losse woordenboeken die elkaar nul keer raken —
marketing's `midnight-slate`/`off-white`/`neon-indigo`-tokens plus Plus Jakarta Sans staan naast
het dashboard se `rm-blue`/`rm-gray`/`text-micro`-t/m-`text-hero`-schaal plus Ubuntu, met vier
bestanden aan onbedoelde overlap. Het dashboard is bovendien architecturaal desktop-only: een
vaste, niet-inklapbare `w-72`-sidebar die alle content permanent met `ml-72` opzijschuift, nergens
een mobiele navigatie, en maar 40% van de bestanden met ook maar één responsive Tailwind-prefix
(tegen 62% op marketing). Marketing heeft wél al een gedateerde, gemeten mobiele audit
(12 augustus, `tier-grid.tsx`/`mobile-nav.tsx`) — de "toonaangevend"-status is dus geen indruk maar
een feit. Omvang: ~113 dashboardbestanden in de plausibele scope tegen ~34 marketingbestanden,
waarvan het merendeel al klaar is.

**Richting gekozen (16 augustus):** marketing's identiteit wordt leidend. Het dashboard neemt het
`midnight-slate`/`off-white`/`neon-indigo`-palet en Plus Jakarta Sans over, niet andersom.

**Fase 1 — gedaan.** Expliciete `viewport`-export in `app/layout.tsx` (`app/layout.tsx`, deze
sessie). Kostte niets, geen risico, onafhankelijk van de rest.

**Fase 2 — gedaan, twee rondes.** De pilot (op `/settings`, lokaal, niet gecommit) bevestigde snel
dat losse componentklassen ombouwen fout is: één donker kaartje op een verder lichte pagina oogt
als een fout, geen huisstijl. De echte hefboom bleek één punt: de `--brand-primary`/
`--brand-accent`-fallback in `app/globals.css`, waar élk bestaand gebruik van `rm-blue`/`rm-orange`
al naar wijst (zijbalk, koppen, knoppen, actieve staten) — whitelabel per bureau overschrijft
dezelfde variabelen en bleef dus ongewijzigd werken. Eerste ronde verving alleen de TINT
(`#08288C`/`#F16B37` → `#4f46e5`/`#f5960b`, contrastveilig op wit, marketing's letterlijke
`#818cf8` is daar te licht voor). Live review daarna: de sidebar-vulling bleef een EFFEN
merkkleurvlak, en dat was het echte probleem, niet de tint. Tweede ronde: een apart
`--sidebar-panel`-token (alleen op de twee `<aside>`-elementen, niet op de ~50 knoppen/badges
elders die de effen kleur wél moeten houden) — 26% merkkleur gemengd in `#121820`
(`midnight-slate`), marketing's eigen "bijna-zwart met een accent erdoorheen" in plaats van een
blok in de huisstijlkleur. `lib/branding/theme.ts`'s `DEFAULT_THEME` (de JS-mirror die
`BrandThemeProvider` gebruikt zonder brand guide) en twee losse `var(--brand-primary, ...)`-
fallbacks (`sparkline.tsx`, `data-table.tsx`) meeverhuisd, anders herintroduceren die het oude
blauw op specifieke plekken. `__theme_test.ts` bijgewerkt. Bewust niet aangeraakt: kaartkleuren
(aparte tokenfamilie), het avatarpalet.

**Fase 3, de gedeelde chrome — gedaan.** De vaste `w-72`-sidebar was het scherpste mobiele
probleem (zie de pilot-screenshot: op 390px bleef 288px aan de zijbalk hangen, tekst letterlijk
afgekapt) en is gedeeld over élk scherm — dus eerst dít, vóór een per-scherm IA-ronde.
`SidebarMobileProvider` (`components/layout/sidebar-mobile-context.tsx`) deelt de open/dicht-
status tussen de hamburger-knop in de TopBar en het paneel zelf; onder `lg` is de zijbalk
`hidden` (bewust `display:none`, niet een transform — dat haalt hem ook uit de tabvolgorde en de
accessibility-tree als hij dicht is, iets een transform niet doet) met een sluitknop en een
klik-wegvallende backdrop; elke navigatie sluit hem automatisch. `app/(app)/layout.tsx`'s `ml-72`
werd `lg:ml-72` zodat er op een smal scherm niets meer opzijschuift.

**Geverifieerd, met een kanttekening over de methode.** Getypecheckt, 276/276 tests groen, en
gecontroleerd tegen de ruwe server-gerenderde HTML (`curl`) én de volledige DOM-stapelvolgorde
(`document.elementsFromPoint`, niet alleen het bovenste element) op zowel de openstaande als de
dichte stand — beide kloppen, van de eerste HTML-byte tot vijf seconden na hydratatie. De
screenshot-tool in deze sandbox liet bij de DICHTE stand desondanks een oude blauwe balk zien die
in geen enkele DOM-controle bestond (elementFromPoint vindt er niets, het element is `0×0` en
`display:none`) — een bekende categorie renderbug in headless Chromium met `position:fixed`-
lagen, niet een app-fout. De OPENSTAANDE stand screenshot wél correct (donkere zijbalk, sluitknop,
verdonkerde achtergrond) en bevestigt de vorm.

**De echte grondoorzaak van de resterende horizontale overflow bleek dieper te zitten dan de
TopBar.** Losse aanpassingen daar (de datum verbergen onder `md`, de gap verkleinen) hielpen maar
gedeeltelijk en de resterende overflow bleef precies even groot bij elke volgende TopBar-wijziging
— een teken dat de oorzaak ergens anders zat. Bleek: `app/(app)/layout.tsx`'s contentkolom had
`flex-1` maar nooit `min-w-0`, en zonder die regel mag een flex-item van de browser niet krimpen
onder het min-content van zijn eigen inhoud — de TopBar's eigen (niet meer inkrimpende) inhoud
duwde daardoor de hele kolom, en daarmee header ÉN main, breder dan de viewport. Eén regel
(`min-w-0` op die kolom) loste het merendeel in één keer op; de datum-hiding en gap-verkleining
bleven staan omdat ze op zichzelf ook juist zijn, en één laatste plek (het "Aanmaken"-inputveld
bij klantgroepen, ontbrak zelf ook `min-w-0`) is losstaand gefixt.

**Live doorgemeten op 390px na deze fix, niet aangenomen:** `/settings`, `/vandaag`, `/portfolio`,
`/insights`, `/decision-terminal`, `/admin`, `/scripts` en `/client/demo-greentech` (de dichtste
pagina) geven allemaal `document.documentElement.scrollWidth === 390` — geen horizontale overflow
meer, nul uitzonderingen. Dat is een groter deel van de geplande "per-scherm IA-ronde" dan verwacht:
de vaste sidebar en deze ene ontbrekende `min-w-0` waren kennelijk de dominante oorzaak op vrijwel
elk scherm, niet losse per-pagina problemen. De grids die al `grid-cols-1 sm:...`/`md:...` gebruiken
(geconstateerd in de oorspronkelijke pilot-analyse) bleken dat dus ook daadwerkelijk correct te doen
zodra de container zelf niet meer kunstmatig te breed werd geduwd.

**Wat hiermee nog niet gezegd was, en inmiddels wél gecontroleerd (16 augustus, vervolgronde):**
afwezigheid van horizontale overflow is geen garantie dat alles ook prettig bruikbaar is op een
klein scherm. Nagegaan, niet aangenomen:

- **Brede tabellen.** Alle tabelcomponenten in het dashboard (20 bestanden, o.a.
  `campaign-table.tsx`, `forecast-table.tsx`) bouwen op de gedeelde `components/dashboard/
  data-table.tsx`, die zijn `<table>` al in een `overflow-x-auto`-vlak zet. De ene uitzondering
  (`components/insights/sprint-planning.tsx`, een eigen `<table>` buiten die component om) bleek
  zelf ook al correct in `overflow-x-auto` te staan. Geen enkele tabel duwt de pagina breder dan
  het scherm.
- **Grafieken.** Elke grafiek in `components/dashboard/` gebruikt Recharts' `ResponsiveContainer
  width="100%"` — al vloeibaar van opzet, geen vaste pixelbreedte om op vast te lopen.
- **Interactieve staten op 390px, live doorgeklikt:** het meldingenpaneel, het gebruikersmenu en
  de command palette (Cmd+K) openen alle drie binnen de viewport, leesbaar en zonder overflow; de
  hoofdtabs op een klantpagina (Prestaties/Analyse & advies/Planning & rapportage/Instellingen)
  vouwen al netjes naar een 2×2-rooster en wisselen correct van inhoud en subtabs bij een tik.

Geen van deze checks vroeg om een codewijziging — het was zuiver verificatie, en de uitkomst is
dat de per-scherm content-kwaliteit al in orde bleek te zijn zodra de layout-grondoorzaak en de
zijbalk waren opgelost. Resteert: dezelfde soort check op een klantaccount met echte gesynchte
data (kon niet in deze sandbox, geen live Google Ads/Meta-credentials) — vooral relevant voor
rijke tabellen zoals de zoektermenlijst, die met honderden echte rijen anders ogen dan de lege
demo-staat hierboven liet zien.

**Timing.** Geen fase-poort, dus geen vaste datum. Fase 1, fase 2 en de gedeelde chrome van fase 3
(inclusief de layout-grondoorzaak) staan er nu, breed doorgemeten. Resterend werk is losse
content-kwaliteit per scherm, geen structureel probleem meer — op te pakken zodra concreet nodig,
met als uiterste richtpunt rond of vlak na fase 5 (launching customer).

### 13.3 OAuth-koppelknoppen + GA4/Search Console van ontwerp naar code (16 augustus)

**Aanleiding.** Twee losse constateringen kwamen samen. Eén: geen enkel platform had een echte
"verbind account"-knop — ook Google Ads/Meta/LinkedIn niet, alleen env-var-instructies op de
settingspagina, terwijl de OAuth-architectuur ervoor (`agency_connections` + Supabase Vault,
migraties 062/063) al bestond maar dode code was zonder callback-route. Twee: GA4 had een complete
signaal-/detectorlaag zonder echte API-koppeling (`data-access.ts` zei het zelf: "raakt de echte
GA4-API aan (straks)"), en Search Console bestond helemaal niet in code — alleen als volledig
uitgewerkt ontwerp op papier in sectie 5.6, tegen de officiële API-documentatie van elk platform.
De vraag was scherp: kan de "eerste 80%" — alles behalve de daadwerkelijke live aanroep, die een
geregistreerde OAuth-app vergt — nu al gebouwd worden, zodat er bij een launching customer geen
"coming soon" meer hoeft te staan?

**Antwoord: ja, en het meeste ervan stond al op papier klaar.** Drie fases, elk apart getypecheckt,
getest en gecommit:

- **Fase A — OAuth-koppelknoppen, alle vijf platforms.** `Provider` (`lib/tenancy/koppelingen.ts`)
  uitgebreid met `google_analytics`/`search_console` (niet "ga4" — de vault-naamregex uit migratie
  063 staat geen cijfers toe in het providersegment; de bestaande test ving dit meteen).
  `lib/api/google-oauth.ts`/`meta-oauth.ts`/`linkedin-oauth.ts` voor de drie tokenwisselvormen
  (Google: standaard refresh-token-grant, nu gecached per bureau i.p.v. in een kale
  module-singleton die fout was zodra een tweede bureau meedraait; Meta: kortlevend→langlevend;
  LinkedIn: standaard met refresh token). `app/api/oauth/[provider]/{start,callback,disconnect}`
  met CSRF-state via een httpOnly-cookie — het bureau komt in de callback vers uit de ingelogde
  sessie, nooit uit de state-parameter (zie de opmerking in die route over waarom). Settingspagina
  kreeg een gedeelde `KoppelingKaart`-component met echte Verbinden/Ontkoppelen-knoppen; de
  env-var-instructies blijven staan als fallback, niet als enige pad.
- **Fase B — GA4 van mock naar live.** Migratie 094 sloot een kolom-gat dat `lib/marketing/
  tiers.ts` al had gesignaleerd (`client_settings.ga4_config` bestond niet eens in productie).
  `lib/ga4/api-client.ts` doet de echte `runReport`-aanroepen, in twee rapporten (sessies apart
  van gebeurtenistellingen — anders tellen sessies dubbel over meerdere key events in dezelfde
  sessie) en detecteert GA4's eigen sampling. De vier bestaande detectoren (`signals.ts`) en de
  SOP-promptinjectie (`context.ts`) zijn **ongewijzigd** — ze werken al op `Ga4DailyRow[]` en
  krijgen nu echte rijen.
- **Fase C — Search Console vanaf nul.** `lib/search-console/` spiegelt `lib/ga4/` qua vorm: vijf
  detectoren uit de sectie-5.6.2-tabel (merk-cannibalisatie, eigen-baseline-CTR-anomalie,
  positie-drop, niet-merk-overlap, nieuwe zoektermen), plus `beoordeelMerkCannibalisatie` — de
  driewegs-beslistabel uit sectie 5.6.0 die het GSC-signaal onafhankelijk naast de
  `isBranded`-naamgevingsheuristiek (`funnel-overlap.ts`) legt en in
  `app/api/analysis/cross-channel/route.ts` is gewired. `brandTerms` is met opzet handmatige
  invoer, nooit afgeleid uit Ads-campagnenamen — anders is het dezelfde gok verplaatst, niet een
  verificatie.

**Wat dit concreet bewijst over de "80%"-aanname.** Klopte, met een nuance: GA4 had al
analyselogica zónder API-koppeling, Search Console had nog geen van beide, en de connectieknoppen
zelf ontbraken voor alle vijf kanalen — de indeling was scheef, niet de schatting. Alles behalve de
daadwerkelijke live API-aanroep is nu gebouwd en getest zonder live credentials: 33 nieuwe checks
voor de detectoren/beslistabel/responsparsing (mocked fetch, geen netwerk), en de demo-dataset
(`lib/demo/search-console-demo.ts`) triggert de ontworpen detectoren aantoonbaar, niet aangenomen.
`npm run typecheck`, de volledige testsuite (281 bestanden) en `next build` zijn na elke fase
gecontroleerd, niet pas aan het eind.

**Wat nog moet gebeuren, en door wie.** Puur mensenwerk, geen code meer:
- Een Google Cloud-project met de Analytics Data API en de Search Console API ingeschakeld (Google
  Ads staat er al; dezelfde OAuth-client dekt alle drie).
- Een Meta-app en een LinkedIn-app (of uitbreiding van bestaande developer-toegang) met de juiste
  redirect-URI.
- De migraties 094 (`ga4_config`) en 095 (`search_console_config`) zijn als bestand gecommit maar
  **nog niet tegen de live database gedraaid** in deze sessie — er is bewust geen migratierunner in
  deze sandbox aangetroffen om een productie-schemawijziging autonoom door te voeren. Draaien vóór
  een bureau de nieuwe instellingenformulieren gebruikt.
- Per klant: GA4-propertyId + key events, Search Console-siteUrl + merktermen invullen (de
  formulieren staan er; dit is klantspecifieke invoer, geen ontwikkelwerk).

**Niet in deze ronde, expliciet niet stil laten vallen:** de zes overige bronnen uit sectie
5.6.3–5.6.5 (Shopify/WooCommerce, Microsoft Ads, TikTok) en de zes extra GA4-detectoren uit de
5.6.1-tabel (nieuw-vs-terugkerend, ecommerce-funnel-lek, GA4↔Ads-koppeling-health, kanaal×device-
matrix, retentiecohorten) — een volgende, vergelijkbaar grote bouwronde.

### 13.4 Twee productiebugs, gevonden en gefixt zodra ze zichtbaar werden (16 augustus)

**Aanleiding.** Direct na het draaien van de migraties (13.3) meldde de opdrachtgever twee dingen
vanaf de live site (`ctrlppc.com/settings`): een ruwe JSON-foutmelding bij het klikken op
"Verbinden met Meta Ads", en een algemene klacht dat het ontwerp niet responsive is, met een
screenshot op ~954px breed — geen mobiel formaat, een heel gewoon laptopscherm.

**Bug 1 — ruwe JSON i.p.v. een nette foutmelding.** De "Verbinden"-knop doet een volledige
paginanavigatie (`window.location.href`), geen `fetch`. `app/api/oauth/[provider]/start/route.ts`
retourneerde bij een ontbrekende OAuth-client (Meta had inderdaad geen `META_ADS_APP_ID`/`_SECRET`
gezet) een `Response.json(...)` — die dus letterlijk als paginabron in de browser verscheen:
`{"error":"Meta Ads: geen OAuth-client geconfigureerd..."}`. De callback-route (Fase A, 13.3)
redirecte al netjes terug naar `/settings?oauth_error=...` bij elke fout; de start-route deed dat
niet. Gefixt: elke foutsituatie in `start/route.ts` redirect nu terug naar de settingspagina, met
dezelfde foutcode-conventie. Bijvangst tijdens het fixen: de foutbanner-parser in
`settings/page.tsx` splitste op de eerste underscore om de providernaam uit de foutcode te lezen —
fout voor `google_analytics`/`search_console`, die zelf een underscore bevatten. Nu matcht hij
tegen de langste bekende providernaam die past.

**Bug 2 — een blauwe streep van 24px liep over de volle paginahoogte onder 1024px breed.**
Nagegaan in plaats van aangenomen: eerst gereproduceerd op 954px (exact de gemelde breedte), toen
bleek de eerste visuele indruk ("een brede blauwe baan van ~290px") bij precieze pixelsampling
(Python/Pillow op een 1:1-crop, niet op het oog) een 24px-brede streep te zijn — precies de
`p-6`-marge van `<main>`, niet breder. `app/globals.css` se `body`-achtergrondverloop (de merkkleur
achter de vaste zijbalk, `repeat-y` zodat de kleur op een lange pagina niet halverwege ophoudt —
zie de bestaande opmerking daar) stond **onvoorwaardelijk** aan, terwijl de zijbalk zelf pas vanaf
`lg` (1024px, `sidebar.tsx`/`layout.tsx`) getoond wordt. Op elk smaller scherm bleef die
24px-marge de merkkleur laten doorschijnen zonder dat er een zijbalk was om hem te verklaren — een
navrant understatement voor "niet responsive": het was verificeerbaar, herleidbaar tot één regel,
en al die tijd zichtbaar geweest op elk laptop-/tabletformaat onder 1024px. Gefixt met
`@media (min-width: 1024px)` om de body-achtergrond, in de pas met de `lg:`-klassen die de zijbalk
zelf tonen. Geverifieerd vóór/na met `getComputedStyle` en pixelsampling op 954/1024/1280px, niet
alleen visueel beoordeeld.

**Wat dit zegt over de eerdere sectie-13.2-conclusie.** Sectie 13.2 concludeerde na uitgebreide
DOM-verificatie dat er geen horizontale overflow was en dat interactieve staten op 390px (mobiel)
werkten — dat blijft waar, en is niet wat hier fout zat. Deze bug zat op een BREDERE band
(desktop/laptop, 700–1023px) die niet in die eerdere ronde is getest: de aanname was steeds "smal
= mobiel = getest op 390px, breed = desktop = de zijbalk staat er gewoon" — de tussenliggende band,
waar de zijbalk al verborgen is maar de decoratieve achtergrond nog niet, viel buiten beide
categorieën. Geen reden om sectie 13.2's bevindingen te herzien, wel een aanwijzing dat "getest op
390px en op ≥1024px" niet hetzelfde is als "getest over de hele breedte" — de volgende
mobiel/responsive-check moet expliciet een paar tussenliggende breedtes (700–1023px) meenemen, niet
alleen de twee uiterste ankerpunten.

Typecheck schoon, volledige testsuite (281 bestanden) en `next build` slagen na beide fixes.

**Naschrift, zelfde dag: de opdrachtgever had gelijk, en het was groter dan de gradient.** Na het
draaien van de migraties meldde hij vanaf `ctrlppc.com/admin` dezelfde blauwe streep, plus de
scherpe vraag: "waarom is er uberhaupt een blauwe lijn hier, dat blauw is niet eens een kleur die
we hanteren." Eerst de verwarring opgehelderd die daarbij ontstond: hij keek op GitHub naar de
commit-geschiedenis van een branch genaamd `claude/ctrl-ppc-masterplan` en concludeerde dat dat
"de enige masterplan op main" was — dat is een andere, losstaande branch van een eerdere/andere
sessie (laatste commit 15 augustus, nooit gemerged), niet `main`. Geverifieerd: `main` op GitHub
wees exact naar het laatste commit van deze sessie. Los daarvan bleek zijn kernvraag over de kleur
volledig terecht:

- De responsive-fix zelf stond al goed live (bevestigd door de gecompileerde CSS van
  `www.ctrlppc.com` rechtstreeks op te halen en te doorzoeken op de media-query).
- Maar **acht andere plekken** in `app/globals.css` se klassieke `:root{}`-blok (het shadcn-
  conventieblok, niet de nieuwere `@theme`-laag) hadden de ingetrokken merkkleur (#08288C/
  #F16B37/#0a35b0) nog letterlijk hardgecodeerd staan: `--primary`, `--secondary-foreground`,
  `--accent`, `--ring`, `--chart-1`, `--chart-2`, `--sidebar`, `--sidebar-primary`,
  `--sidebar-accent`, `--sidebar-ring`, plus `--kaart-hoog`/`--kaart-hover` voor de wereldkaart/
  VS-kaart. Sectie 13.2's kleurcorrectie (verderop in dit document) had eerder vandaag alleen de
  `@theme`-laag en het nieuwe `--sidebar-panel`-token geraakt — dit oudere blok was gewoon
  gemist. `.dark{}` had het juiste patroon (`var(--brand-primary, ...)`) al overal, op één
  vergeten `--accent`-fallback na.
- **Waarom dit specifiek op `/settings` en `/admin` zichtbaar was, en niet overal**:
  `BrandThemeProvider` (`components/branding/brand-theme-provider.tsx`) zet `--primary`/
  `--sidebar`/etc. als **inline style** op de document-root, en draait alleen op klantpagina's
  (`clientId` is een verplichte prop). Bureau-brede pagina's zonder klantcontext — settings,
  admin — hebben die provider niet, en vielen dus terug op de kale `:root{}`-stylesheet-waarden.
  Klantpagina's toonden intussen al gewoon de juiste kleur (inline style wint altijd van een
  stylesheet), wat verklaart waarom dit niet eerder was opgevallen: het was niet overal stuk,
  alleen op de bureau-brede schermen.
- Concreet zichtbaar gevolg: de standaardknop (`bg-primary`, `button.tsx` se default-variant —
  de meestgebruikte knopstijl in de hele app) rendert op elke bureau-brede pagina in het oude
  navy. "Verbinden met Google Ads" in de eerdere schermafdruk was daar een voorbeeld van, niet
  een OAuth-bug.

Gefixt: alle acht naar `var(--brand-primary, #4f46e5)` / `var(--brand-accent, #f5960b)`, exact
hetzelfde patroon als `--sidebar-panel` en `.dark{}` al gebruikten. De twee kaartcomponenten
(`world-map.tsx`, `us-states-map.tsx`) kregen dezelfde correctie op hun eigen defensieve
CSS-fallback. Bewust ongemoeid gelaten: een placeholder-tekst in het klant-brandingformulier (een
voorbeeldwaarde in een vrij invoerveld, geen productclaim) en een vierkleurig avatarpalet
(decoratief, geen merkclaim). Geverifieerd met `getComputedStyle` op `--primary`/
`--sidebar-panel` én de daadwerkelijke knopkleur, niet alleen visueel — typecheck, volledige
testsuite en `next build` slagen.

**De les:** een kleurcorrectie "op verzoek van de eigenaar" die maar één van twee plekken raakt
waar diezelfde token-namen gedefinieerd staan, is geen voltooide correctie — hij verplaatst het
zichtbaarheidsprobleem naar de paginacategorie die toevallig niet getest werd. Bij een volgende
merk-/kleurwijziging: zoek op de letterlijke oude hexwaarde over het HELE bestand (`:root` én
`.dark` én elke component-eigen fallback), niet alleen in de laag waar de wijziging bedoeld was.

---

## 14. Statusaudit en openstaande punten (17 augustus 2026)

De eigenaar vroeg een brede statuscheck ("zijn we 100% zeker... is alles al gebouwd... nog logica
vraagstukken?") en expliciet **een single source of truth** — dus geen los rapport in de chat,
alles hier. Onderzocht met drie parallelle, read-only research-passes tegen de codebase (niet
tegen dit document, om cirkelredenering te voorkomen) plus een losse live-verificatie. Elke claim
hieronder heeft een bestand:regel-bron; waar iets niet vastgesteld kon worden staat dat er
letterlijk bij in plaats van een educated guess.

### 14.1 Campagnetype-dekking per kanaal

Nieuw vastgesteld, stond nog nergens: alleen **Google Ads** is per campagnetype gedifferentieerd.
`lib/campaign-types.ts:206` en verder kennen Search/Shopping/PMax/Display/Video, elk met een eigen
`PURPOSE_EVAL_CRITERIA`-blok; `DEMAND_GEN`/`DISCOVERY` komen apart terug in `lib/api/
google-ads.ts` en `lib/geo/channel-matrix.ts:65`. **App-campagnes (UAC) zijn niet gevonden** —
geen enkele match op "app_campaign"/"UAC" in `lib/`, dus niet gebouwd, niet gedocumenteerd als
bewust weggelaten.

**Meta en LinkedIn worden generiek/geblend behandeld**, niet per campagnetype:
`lib/analysis/meta-funnel-facts.ts` en `linkedin-funnel-facts.ts` wrappen allebei dezelfde
`funnel-core.ts` met alleen andere veldnamen — geen objective- of campagnetype-branching. Dit is
geen bug (het is nooit als zodanig gebouwd), maar wel een reëel verschil in analysediepte tussen
Google Ads en de andere twee kanalen dat nergens expliciet stond. Open vraag, geen actie
ondernomen: is dit een bewuste volgorde (Google eerst, dieper) of een gat dat ooit dichtgroeit.

### 14.2 Kanaaldata tegen developer-documentatie: alleen Google Ads is echt nagekeken

Sectie 5.6 documenteert al uitgebreid welke NIEUWE bronnen tegen officiële API-docs zijn
uitgewerkt (GA4, GSC, Shopify, WooCommerce, Microsoft, Bing Webmaster, TikTok). Wat daar niet
stond: van de **drie kanalen die al draaien**, is alleen Google Ads' veldbetekenis expliciet tegen
`developers.google.com` gecheckt (`lib/api/google-ads.ts:3257`, 5 augustus — met de eigen,
eerlijke kanttekening: "de vorm klopt met de documentatie; dat is iets anders dan bewezen tegen
een live account") plus de PMax-assetvereisten apart (`lib/pmax/assetdekking.ts:20`, tegen
`developers.google.com/google-ads/api/performance-max/asset-requirements`).

**Voor Meta Marketing API en LinkedIn Ads API bestaat geen vergelijkbare documentcheck.** De
verify-scripts (`scripts/verify-channel-output-contract.ts`, `verify-pmax-scorecard.ts`,
`verify-search-scorecard.ts`) checken interne consistentie tegen echte productie-database-rijen —
dat bewijst dat de pijplijn intern klopt, niet dat een veld betekent wat de Meta/LinkedIn-docs
zeggen dat het betekent. **Open punt, niet 100% zeker**, precies de vraag die de eigenaar stelde.

**Bijgewerkt (17 augustus, alsnog uitgevoerd):** Meta en LinkedIn nu wél tegen hun officiële docs
gelegd (developers.facebook.com en learn.microsoft.com/linkedin), met drie uitkomsten:

1. **Een echte, urgente bug gevonden en gefixt: LinkedIn's API-versie was verlopen.**
   `LINKEDIN_API_VERSION` stond op `202506` (juni 2025) — bevestigd in LinkedIn's eigen
   migratietabel als **"Deprecated"** sinds 15 juni 2026, twee maanden vóór deze check. Een
   verlopen versieheader geeft een foutrespons terug, geen stille terugval — elke live
   LinkedIn-sync-aanroep zou hierop hebben gefaald. Gecheckt vóór het bumpen dat er geen breaking
   changes zitten tussen 202506 en 202608 op de velden die deze module opvraagt, en gebumpt naar
   202608 (nieuwste, sunset 17 augustus 2027). `lib/linkedin/sync.ts`. Dit is precies het lot dat
   `lib/meta/api-version.ts` zelf al beschreef over de vorige Meta-versieveroudering ("Meta zet
   oude Marketing API-versies hard uit") — hier gebeurde het daadwerkelijk, ongemerkt, aan de
   LinkedIn-kant.
2. **Meta's conversietelling (`lib/meta/transform.ts`, `mapActions`/`firstActionValue`) klopt in
   opzet, met één genoteerde onzekerheid.** De code telt bewust maar één bron per doelveld (eerste
   match in de API-respons, `purchase`/`omni_purchase`/`offsite_conversion.fb_pixel_purchase`
   tellen niet samen) — expliciet ontworpen om dubbeltelling te voorkomen, en dat klopt. Volgens
   Meta's documentatie is `omni_purchase` echter een geaggregeerd, kanaaloverstijgend signaal
   (online + in-store), specifiek voor accounts die Meta's "Omni Ads"-campagnetype gebruiken
   (sinds april 2025) — niet gegarandeerd hetzelfde als `purchase`/de pixel-variant voor zulke
   accounts. De code kiest nu willekeurig welke van de drie het eerst in de API-array staat, in
   plaats van bewust `omni_purchase` te verkiezen wanneer aanwezig. Voor de meeste klanten (geen
   Omni Ads) maakt dit niets uit, want dan verschijnt er toch maar één van de drie. Laag risico,
   niet urgent, wel genoteerd — mocht een klant ooit Omni Ads gaan draaien.
3. **LinkedIn's `externalWebsiteConversions` vs. `externalWebsitePostClickConversions`: geverifieerd
   correct, geen bug.** De officiële docs bevestigen een derde, verwant veld
   (`externalWebsitePostViewConversions`) dat samen met de post-click-variant optelt tot het totaal
   — exact zoals `externalWebsiteConversions` al wordt gebruikt in migratie 050's formule
   (`conversions = one_click_leads + external_website_conversions`). De losse
   `postClickConversions`-kolom (`lib/linkedin/transform.ts:104`) wordt nergens opgeteld bovenop
   het totaal, dus geen dubbeltelling. Bevestiging, geen fix nodig.

### 14.3 Het Decision Engine-skelet en `EXECUTION_PLAN.md` — een tweede document, nu hier verankerd

Dit is de belangrijkste bevinding van de audit voor "1 single source of truth": er bestaat een
**tweede planningsdocument**, `EXECUTION_PLAN.md` (geschreven 9 augustus, voor een
uitvoeringsagent), met zijn eigen **"Fase 1: Decision Intelligence Core"** — dat is NIET dezelfde
Fase 1 als sectie 9 hierboven ("de canonieke laag afmaken", **KLAAR**). Zelfde naam, andere
inhoud, geen enkele kruisverwijzing tot vandaag. Vastgelegd zodat niemand dit later nog eens
verwarrend vindt.

Wat het is: `lib/decision/channel-provider.ts` + `lib/decision/decision-skeleton.ts`, en de routes
`weekly-decision`/`biweekly-decision`/`monthly-decision`. `EXECUTION_PLAN.md` zelf is expliciet
over de scope: *"Raak deze bestanden niet aan: `weekly/route.ts`, `biweekly/route.ts`,
`monthly/route.ts`... Nieuwe routes komen ernaast, met een eigen padsegment."* En
`decision-skeleton.ts`'s eigen kop zegt wat het NIET doet: geen `createProgressJob`, geen
`saveAnalysisOutputSection`, geen OpenRouter-aanroep, "deze routes horen nog niet in de UI."

**Wat dit betekent voor de Meta/LinkedIn-stubs die in deze skeleton zitten**
(`lib/decision/providers/meta-provider.ts`, `linkedin-provider.ts` — `collectSignals()` geeft
altijd `[]`, met de reden in de eigen bestandskop): dit is **geen gat in de live productanalyse**.
De echte, klant-bedienende Meta/LinkedIn-analyse loopt via de bestaande, werkende SOP-routes
(`meta-funnel`, `meta-briefing`, `meta-creatives`, `meta-signals`, `linkedin-funnel`,
`linkedin-signals`, `linkedin-icp-fit` — dezelfde die de SOP-cron en de handmatige knoppen al
aanroepen) — die zijn niet gestubd en nooit aangeraakt door dit skelet.

**Status: onafgemaakt, bewust geïsoleerd experiment, geen klantimpact.** Prioriteit hangt af van
waar het naartoe moet — dat is nog niet besloten en hoort in een apart gesprek, niet stilzwijgend
verder gebouwd vanuit deze auditregel.

### 14.4 H1-evaluator vs. de trackrecord-belofte op de homepage — geverifieerd, met een correctie op mezelf

De homepage (`components/marketing/why-trust.tsx`, sinds 17 augustus) claimt: elke aanbeveling
krijgt een meetbare voorspelling, een succescriterium, een vaste reviewdatum, een gelogde uitkomst,
en een learning die het volgende resultaat voedt. Bij het schrijven daarvan werd dit geverifieerd
tegen `analysis_hypotheses` (migratie 005) — **fout bewijs**: die tabel heeft 0 rijen en wordt
door niets gelezen of geschreven (dode tabel, bevestigd in `EXECUTION_PLAN.md` sectie 0).

**De claim zelf klopt, via de juiste, live tabel:** `sprint_hypotheses` +
`app/api/cron/evaluate-hypotheses/route.ts`. `writeVerdict()` (regel 208-222) schrijft
`outcome`/`result_met`/`learning`/`evaluated_at` in productie. De "vaste reviewdatum" is
`windowEnd = accepted_at + timeframe` (regel 122-125 van diezelfde route) — geen aparte
`evaluate_after`-kolom, maar functioneel identiek: pas als dat venster om is telt de uitkomst mee.

**Wat de verwarring veroorzaakte:** `lib/analysis/period-evaluation.ts` (SI3, een apart, nieuw
kwartaal/campagne-niveau rapport) heeft een letterlijke comment "de H1-evaluator is nog niet
gekoppeld" (regel 180). Dat gaat over een heel ANDERE, niet-live functie (dit specifieke rapport
roept `evaluateHypothesisOutcome` nog niet aan) — niet over de evaluator zelf, die al sinds Fase 3
(hierboven) draait en verifieerbaar echte verdicts schrijft. SI3 zelf is nergens op de
marketingsite beloofd, dus dit is een openstaand, laag-urgent punt op zichzelf, geen dreiging voor
de trackrecord-claim.

### 14.5 Modules: twee kanttekeningen bovenop de tabel in sectie 7

- **Proof Engine** heeft vandaag nul coderegels — geen enkele match in `lib/` of `app/` op iets
  dat er ook maar naar verwijst. Sectie 7 noemt de poort (zes maanden `agency_memory_events`) maar
  niet dat er letterlijk nog niets staat.
- **Volume Compute** staat in sectie 7 als "kredietgrootboek bestaat, zelfbedieningsflow niet" —
  klopt, met de precisering uit `lib/analysis/credit-costs.ts`: `CREDIT_COSTS` is een bewuste
  placeholder (prijsbeslissing, geen technisch gat), `verbruikCredit()` is daardoor vandaag een
  no-op op de 7 van de 22 deep-dive-routes waar hij wél is aangesloten. Automatische SOP's
  (monthly/weekly/biweekly) zijn hier sinds 11 augustus bewust van uitgesloten — dat gold al,
  alleen nu expliciet hier bevestigd.

### 14.6 LLM-modelkeuze per module/deep dive — al besloten, hier pas echt vastgelegd

Zie ook de aanvulling bij Fase 3 hierboven. Volledig overzicht (`lib/analysis/llm-router.ts:112-124`,
gedetailleerd in `docs/ARCHITECTURE-MODEL-ROUTING.md`, geverifieerd tegen de live
OpenRouter-catalogus):

| Laag | Model | Fallback |
|---|---|---|
| triage | `google/gemini-2.5-flash-lite` | — |
| reasoning | `x-ai/grok-4.6` | — |
| narrative | `anthropic/claude-sonnet-5` | — |
| strategic | `anthropic/claude-opus-5` | `openai/gpt-5.6-sol` |

Eén keuze is zelf gemarkeerd als onbewezen: *"Laag 3 (Grok 4.6) is de enige keuze die nog niet
gemeten is"* (`ARCHITECTURE-MODEL-ROUTING.md:61`) — een redelijke, niet-willekeurige keuze, maar
nog niet in de praktijk bevestigd. Geen open beslissing verder in sectie 5/7 over modelkeuze zelf.

### 14.7 Design-consistentie: geen gedeeld kaartcomponent

Sectie 13.2 loste de merk-/kleurinconsistentie en de mobiele sidebar op, maar raakte dit niet:
er bestaat geen gedeeld `Card`-component. `components/ui/` heeft geen `card.tsx`. Wel gedeeld:
`components/ui/sectie.tsx` (`Sectie`, in 7 bestanden) voor sectieritme, `chart-chrome.tsx` (in 8
chartcomponenten) voor grafiekchroom, en `components/ui/kerncijfer.tsx` (in 11 bestanden) voor het
grote-metriek-primitive. Maar losse "kaart"-divs zijn grotendeels handgerold:
`rounded-xl border border-border` komt letterlijk terug in **48 bestanden** onder
`components/dashboard`. Geen bug, wel opgehoopte inconsistentie — een toekomstige
kaart-stijlwijziging moet vandaag op 48 plekken los worden doorgevoerd.

### 14.8 Kaartoverloop: de twee gemelde "bugs" waren fout-positieven in de checker, niet in het product

**Bijgewerkt, zelfde dag.** `scripts/check-kaartoverloop.mjs` meldde op 17 augustus 6 bevindingen op
`bevindingen` en 25 op `app-instellingen`. Voor beide eerst een screenshot en volledige
DOM-inspectie gedaan voordat er iets aangepast werd — geen van beide bleek een echte
kaartoverloop:

- **`bevindingen`**: een takenlijst met `max-h-[400px] overflow-y-auto`
  (`components/dashboard/client-dashboard.tsx`'s `TasksBlock`) knipt zijn eigen inhoud al netjes af
  — bevestigd met `clientHeight`/`scrollHeight` én een screenshot met een schone onderrand. De
  detector checkte alleen het `overflow` van de buitenste kaart, niet van deze tussenliggende
  scrollcontainer.
- **`app-instellingen`**: de env-var-instructies zitten in een gesloten `<details>`
  (`components/settings/koppeling-kaart.tsx`, "Alternatief: handmatig via .env.local"). Chromium
  geeft `getBoundingClientRect()` op verborgen `<details>`-inhoud een echte, niet-nul positie
  terug — anders dan bij `display: none` — terwijl er niets te zien is (bevestigd met
  `getComputedStyle` en een screenshot). De detector had geen uitzondering voor een gesloten
  `<details>`-voorouder.

**Gefixt in de detector zelf** (`scripts/check-kaartoverloop.mjs`, niet in de productcode, want
daar zat de fout): twee nieuwe uitsluitingen — een tussenliggende voorouder met
`overflow-y: auto/scroll` of `overflow: hidden/clip`, en een gesloten `<details>`-voorouder. Beide
pagina's zijn nu schoon; de zelftest (de echte `h-full`-in-rastercel-bug teruggezet) vindt hem nog
steeds. Geen productwijziging nodig — het scherm was altijd al goed.

### 14.9 Mobile: resterende verificatiegaten (herbevestiging van sectie 13.2's eigen voorbehoud)

Geen nieuwe bevinding, wel expliciet hier herhaald omdat het anders makkelijk vergeten wordt: (1)
nooit getest tegen een echt gekoppeld account met live synced data — geen credentials in de
sandbox, met name risicovol voor brede tabellen zoals de zoektermenlijst; (2) de tussenliggende
breedtes 700–1023px zijn nooit systematisch getest, en precies daar zat de blauwe-streep-bug uit
13.4. Beide staan al in sectie 13.2/13.4; hier alleen samengevat zodat sectie 14 als geheel
leesbaar is zonder terug te bladeren.

---

## 15. Vergelijking met EXECUTION_PLAN.md (17 augustus 2026)

Op verzoek van de eigenaar ("ik wil 1 single source of truth"): `EXECUTION_PLAN.md` is een
**tweede, los planningsdocument** in deze repo (draaiboek voor een uitvoeringsagent, geschreven 9
augustus tegen commit `54072fa`, met zijn eigen "Fase 1: Decision Intelligence Core" — zie 14.3
voor de naamsbotsing met de Fase 1 hierboven). Dit document (`MASTERPLAN.md`) is het meest
actuele; deze sectie legt vast wat `EXECUTION_PLAN.md` had dat hier nog ontbrak, na verificatie
tegen de live code — niet klakkeloos overgenomen.

### 15.1 RLS-dekking: eerdere versie van deze sectie was te alarmerend, hier gecorrigeerd binnen dezelfde sessie

**Zelfcorrectie, direct bij het uitvoeren van de eerste stap hieronder.** De eerste versie van deze
sectie beweerde, op basis van `EXECUTION_PLAN.md` se 9-augustus-meting en de kop van
`scripts/migrations/065_rls_sop_intelligence.sql` ("NIET UITGEVOERD TEGEN DE DATABASE"), dat het
RLS-gat op de acht SOP/intelligence-tabellen nog volledig open stond. Dat bleek een te snelle
conclusie: één bestandskop is aangenomen als waarheid zonder de eropvolgende migratie te lezen, en
zonder te checken of de betrokken schermen zelf al waren omgebouwd. Beide checks weerspreken de
oorspronkelijke claim.

**Wat er echt staat, gecheckt tegen drie onafhankelijke bronnen:**

1. `scripts/migrations/067_rls_granulaire_kanalen_en_appdata.sql` (**TOEGEPAST op 10 augustus**,
   dat staat letterlijk in zijn eigen kop) meet als uitgangspositie: *"Gemeten na migratie 065: 45
   van de 122 tabellen in public hebben RLS."* Dat cijfer is alleen haalbaar als migratie 065 al
   was toegepast op het moment dat 067 geschreven werd — 065's eigen "NIET UITGEVOERD"-regel is
   dus zelf verouderd, nooit bijgewerkt nadat de migratie alsnog draaide. Na 067 zelf: 103 van de
   122.
2. Alle twintig componenten die migratie 065's eigen kop noemt als rechtstreekse browser-lezer van
   de acht tabellen (`dgm-view.tsx`, `insights-block.tsx`, `use-today-feed.ts`,
   `analysis-overview.tsx`, `sop-trigger-buttons.tsx`, `tasks-block.tsx`,
   `recommendations-block.tsx`, `proposal-queue.tsx`, `sprint-planning.tsx`,
   `brand-theme-provider.tsx`, `event-settings.tsx`, `branding-view.tsx`,
   `geo-clone-settings.tsx`, `channel-performance.tsx`, `channel-forecast.tsx`,
   `forecast-table.tsx`, `channel-conversion-settings.tsx`, `use-upcoming-edition.ts`,
   `client-settings.ts`, `task-impact-reminder.tsx`) zijn nagelopen op 17 augustus: **geen enkele
   leest de acht tabellen nog rechtstreeks.** Allemaal via `dbSelect`/`dbUpdate`
   (`lib/data-access/client-read.ts`/`client-write.ts`) → `GET /api/data/[table]`
   (`app/api/data/[table]/route.ts`) → service role. Die brug bestaat, is compleet aangesloten, en
   bestaat met als expliciet doel (staat in de kop van `read-policy.ts`) migratie 065 veilig te
   maken.
3. Er is een **derde** RLS-migratie die nergens in dit document stond: `081_rls_negentien_tabellen.sql`
   (commit `1fde60a`, 15 augustus) — negentien tabellen die volledig zonder policy stonden, waaronder
   `generation_jobs`, `sync_runs`, `analysis_hypotheses`, `analysis_tasks`, `app_settings`,
   `alerts_log`, acht `*_legacy`-brontabellen. Draagt geen "TOEGEPAST"/"NIET UITGEVOERD"-markering,
   dus toepassingsstatus is voor déze migratie **niet met zekerheid vast te stellen zonder
   databasetoegang** (deze sandbox heeft geen `SUPABASE_ACCESS_TOKEN`; `scripts/
   check-rls-scheiding.mjs` — het script dat dit met een echte login zou bewijzen — slaat zichzelf
   over zonder die sleutel, `"rls-scheiding: overgeslagen"`, en heeft dat de hele sessie gedaan
   zonder dat een groene `gates.sh` dat liet zien).

**Conclusie, eerlijk gegradeerd:** het gat op de acht SOP/intelligence-tabellen (migratie 065) is
zeer waarschijnlijk gedicht — sterk bewijs uit twee onafhankelijke bronnen, geen tegenbewijs. De
status van migratie 081's negentien tabellen is onbekend, niet "open" — dat moet iemand met
databasetoegang bevestigen met `node scripts/check-rls-scheiding.mjs` of een directe query op
`pg_tables`/`pg_policies`, niet aangenomen in welke richting dan ook.

**Wat wél overeind bleef, en inmiddels is opgelost (17 augustus, zelfde sessie):** zes tabellen
droegen een oude, tenant-blinde policy — drie letterlijk `auth_read` uit migratie 012
(`ads_leading_indicators`, `ads_portfolio_analysis`, `benchmark_sectors`), twee met
"Allow all for authenticated" uit een niet-genummerd ad-hoc bestand
(`scripts/geo-layer2-tables.sql`: `ads_region_monthly`, `channel_geo_monthly`), één uit een tweede
zulk bestand (`scripts/video-placements.sql`: `ads_video_placements`). Geen van de drie
RLS-migraties (065/067/081) raakte ze. **Correctie op de eigen eerdere telling:** het waren geen
zes gelijke tenant-lekken — `benchmark_sectors` heeft geen `client_id`-kolom (generieke
branchebenchmarks, geen klantdata), dus geen tenant-lek, alleen een opgeschoonde policy-naam
nodig.

**Gedaan, en inmiddels ook echt toegepast (17 augustus, later dezelfde dag).**
`scripts/migrations/096_rls_auth_read_opruiming.sql` dicht alle zes, met het
`app_zichtbare_klanten()`-patroon uit 065/067/081 voor de vijf echte klanttabellen. De ene
tabel met een rechtstreekse browser-lezer (`ads_video_placements`, via
`components/dashboard/video-placements.tsx`) is eerst omgebouwd naar
`lib/data-access/client-read.ts` (`dbSelect`) → `GET /api/data/[table]`, en toegevoegd aan
`READABLE_TABLES` in `lib/data-access/read-policy.ts` — dezelfde volgorde (leeskant eerst, dan de
policy) als 065/067 zelf voorschrijven. De overige vijf hadden geen browser-lezer, dus voor die
vijf kon de policy direct.

De eigenaar deelde `SUPABASE_ACCESS_TOKEN` en de project-URL later dezelfde dag. Vóór het
toepassen eerst de live status nagekeken (niet aangenomen): alle acht tabellen uit migratie 065
en alle negentien uit 081 bleken al écht RLS te dragen met precies één beleidsregel — bevestigt
de correctie hierboven definitief, met een live query, niet alleen redenatie. De zes tabellen uit
096 stonden nog op hun oude policy (`auth_read`/"Allow all for authenticated", exact zoals
verwacht). Migratie uitgevoerd, direct erna geverifieerd met de eigen controlequery: elke tabel
heeft nu precies de nieuwe `_zichtbaar`-policy plus (waar van toepassing) `service_role_all` — geen
enkele tabel zonder policy. **Resultaat, met een aparte query gemeten: 127 van de 127 tabellen in
`public` hebben nu RLS — volledige dekking.** Migraties 094 en 095 bleken bij diezelfde
gelegenheid al eerder toegepast (`ga4_config`/`search_console_config` bestonden al als kolommen op
`client_settings`) — niet door deze sessie gedaan, wel nu bevestigd in plaats van aangenomen.

**Correctie op de correctie in sectie 7:** de eerdere versie van deze sectie corrigeerde
`"Een Second Opinion-run (draait al, RLS via migratie 065)"` in sectie 7 als onjuist. Gegeven het
bewijs hierboven was die oorspronkelijke regel in sectie 7 waarschijnlijk WEL correct. Sectie 7
blijft daarom ongewijzigd; deze sectie is de plek waar de geschiedenis van de vergissing staat,
niet sectie 7 zelf.

**Voor Bureau twee gold tot 20 augustus:** RLS-dekking is voor alle 127 tabellen bevestigd
(hierboven, live gemeten), maar het functionele bewijs ontbrak. Zie 15.6 — dat bewijs is er nu.

### 15.2 Correctie op sectie 14.3: het skelet is niet overal even dood

Sectie 14.3 hierboven zegt dat het Decision Engine-skelet (`channel-provider.ts`,
`decision-skeleton.ts`, de `*-decision`-routes) volledig geïsoleerd is van de live pijplijn. Dat
klopt voor die drie bestanden. Het klopt **niet** meer voor `lib/decision/quality-gates.ts` — ooit
hetzelfde skelet-effort (EXECUTION_PLAN.md Stap 2, "Tien Quality Gates in shadow mode"), maar
inmiddels gegradueerd: Fase 2 hierboven (regel ~996) documenteert dat migratie 083 +
`monthly/route.ts` de poorten nu wél op elke echte run aanroepen, puur observerend
(`quality_gate_observations`, fire-and-forget), geverifieerd tegen een echte klant/maand. Twee
tellingen wijken af van elkaar, en dat is geen fout maar een evolutie: `EXECUTION_PLAN.md` stelde
tien poorten voor (inclusief een aparte "Publish"-meta-poort en drie poorten — Rejected Cause,
Thread Stability, Recommendation Continuity — die nooit zo gebouwd zijn); de live
`GATES`-array in `quality-gates.ts` heeft negen, waarvan twee met een andere naam en andere logica
dan het oorspronkelijke plan (Step Purity Gate, Coverage Gate). Het plan is dus niet 1-op-1
uitgevoerd, het is herontworpen tijdens de bouw — de huidige negen zijn de juiste, levende
bron, niet het tien-poorten-voorstel.

### 15.3 Onopgenomen conceptwerk: Behavioral Funnel Classifier, Playbook Engine, Portfolio Trend Engine

`EXECUTION_PLAN.md` Stap 1 definieert TypeScript-interfaces voor drie concepten die nergens anders
in deze repo voorkomen: een gewogen `FunnelClassification` (vier signalen: `api_intent` 20%,
`conversion_routing` 20%, `audience_logic` 30%, `output_reality` 30%), een `Playbook`
("het IP van één bureau, nooit gedeeld") en een `MacroTrendCell` (portfolio-brede trends per
bureau/kanaal/niche). Dit is **niet hetzelfde** als de al-live rolclassificatie in sectie 5.2
(`classifyFunnelRole`/`funnel-overlap.ts`, prospecting/retargeting/branded capture) — een andere
as, voor een ander doel (Playbook Engine, niet cross-channel-synergie).

De interfaces zijn overgenomen uit "hoofdstuk 13 van de master blueprint" — een extern document
dat, net als de negentien strategische documenten uit sectie 0, **niet in deze repo bestaat**.
Wel echt gemeten op 9 augustus, tegen 71 accounts: API Intent-dekking 54/71
(`ads_campaign_metadata.bidding_strategy`), Audience Logic 18/71 (`ads_audience_performance_monthly`,
alleen Google — `meta_adsets` heeft 0 rijen), Conversion Routing 8/71 op klantniveau en 0 op
campagneniveau, Output Reality volledig. Bij een `coverage`-drempel van 0,5 haalt de classifier dat
vandaag niet: de twee zwakke signalen, Audience Logic (30%) en Conversion Routing (20%), tellen
samen voor 50% van de weging en rusten op data die bij de meeste accounts ontbreekt — precies de
helft van het oordeel hangt op wat er het minst is.

**Status: geen gebouwde functionaliteit, geen geplande poort, puur gemeten voorwerk dat nergens
anders is vastgelegd.** Of dit concept wordt overgenomen is een productbeslissing voor de
eigenaar, geen automatische toevoeging — hier alleen vastgelegd zodat het niet nogmaals "ontdekt"
hoeft te worden.

### 15.4 Onopgenomen: Business Event Context (rai_events → BusinessEvent)

`EXECUTION_PLAN.md` Stap 5 beschrijft een mapping van `client_settings.rai_events` (JSONB,
migratie 024, al gevuld: beurzen met cadans en edities, gelezen door
`lib/rai/use-upcoming-edition.ts` en de geo-clone-route) naar een generieke `BusinessEvent`-vorm
voor de Decision Engine, plus de constatering dat `sop_client_context` (met precies de juiste
kolommen: `valid_from`/`valid_until`/`impact_on_analysis`) wél bestaat maar **0 rijen** heeft —
bruikbaar, nooit gevuld. Nergens in dit document vastgelegd. Geen actie ondernomen, alleen
verankerd: als "waarom weet de analyse niet dat er een beurseditie aankomt" ooit een vraag wordt,
is dit waar het antwoord al lag.

### 15.5 Kleine, niet-blokkerende afwijkingen — EXECUTION_PLAN.md's cijfers zijn hier de verouderde

Twee plekken waar `EXECUTION_PLAN.md` een getal noemt dat inmiddels afwijkt van de live code, en
waar **dit document en de code gelijk lopen** (dus geen actie, alleen vastgelegd zodat niemand
straks het verkeerde document als bron pakt): het God View-drempelgetal — `EXECUTION_PLAN.md`
noemt "`totalCount >= 50` én ≥5 bureaus én ≥20 accounts," de live code
(`lib/benchmark/cel.ts`) en sectie 6/7 hierboven zeggen `MIN_BUREAUS = 4` met
`MIN_ACCOUNTS = 10` per cel — `EXECUTION_PLAN.md` is hier de verouderde bron, dit document en de
code kloppen.

### 15.6 Het functionele RLS-bewijs uit 15.1, eindelijk geleverd — en een vals-negatief in de poort zelf gevonden

15.1 sloot af met "een policy die bestaat is niet hetzelfde als een policy die bewezen de juiste
rijen tegenhoudt" en een ontbrekende sleutel (`SUPABASE_ACCESS_TOKEN`, een Management API personal
access token — iets anders dan de `NEXT_PUBLIC_SUPABASE_ANON_KEY`/`SUPABASE_SERVICE_ROLE_KEY` die
al wel in `.env.local` stonden). De eigenaar gaf hem alsnog, rechtstreeks in de chat — zelfde
patroon als 17.1/17.54, dus zelfde advies: rotatie na afloop is verstandig.

**`scripts/check-rls-scheiding.mjs` gedraaid tegen de echte database**, met twee echte bureaus:
"Demo" (1 account) en "Demo — Cross-account portfolio" (3 accounts). Twee tijdelijke testgebruikers
aangemaakt, echt ingelogd, echte `access_token`'s gebruikt om via PostgREST rijen op te vragen —
niet de functie getest, maar wat een browser daadwerkelijk terugkrijgt. Resultaat op de tabellen:
bureau A ziet precies zijn eigen account en 2.258 `fact_core`-rijen, bureau B precies zijn eigen 3
accounts en 155 rijen, een anonieme sessie ziet nul van beide. **De bureauscheiding houdt op de
tabellen** — het bewijs dat 15.1 miste, is er nu.

**Bijvangst: de poort zelf gaf een vals-negatief op de views.** De laatste stap vergelijkt hoeveel
rijen een anonieme sessie via de view `ads_campaign_monthly` te zien krijgt met het totaal in
`ads_campaign_monthly_legacy` (4.791 rijen) — bij gelijkheid: bypass, anders: "doet mee aan RLS".
Anoniem kreeg **4.797** rijen: net ongelijk aan 4.791, dus meldde de poort "de views doen mee aan
RLS". Maar `pg_get_viewdef` laat zien dat `ads_campaign_monthly` helemaal niet van
`..._legacy` afgeleid is — het is een eigen view direct op `fact_core`+`accounts`+`google_metrics`,
en `select count(*) from ads_campaign_monthly` (via service role, dus zonder RLS-filter) geeft
exact **4.797** — hetzelfde getal dat anoniem kreeg. Volledige bypass, verkeerd gecategoriseerd
door de verkeerde tabel als noemer te gebruiken. `reloptions` op de view bevestigt het rechtstreeks:
`security_invoker` staat uit, precies zoals het scriptcommentaar bovenin al zei dat te verwachten
was — de poort mat het alleen niet goed.

**Fix**: de vergelijking gebruikt nu `count(*) from ads_campaign_monthly` (de view's eigen ware
totaal, opgehaald via service role) in plaats van de losstaande `_legacy`-tabel. Opnieuw gedraaid:
de poort meldt nu correct "LET OP de views lezen nog om RLS heen" — geen nieuwe bug in de app, wel
een net onopgemerkt gebleven zwakte in de detector die het al langer bekende, bewust nog niet
afgedwongen gat (zie het scriptcommentaar bovenin, "de scheiding is pas afgedwongen na
`security_invoker = true` + inloggen afdwingen") voortaan ook echt laat zien in plaats van hem
per ongeluk toe te dekken.

**Wat dit niet doet**: de views zelf zijn niet aangepast — dat vraagt `security_invoker = true` per
view plus een dwingende inlog-eis in de app (de app leest vandaag bewust zonder sessie via de
anon-sleutel), een grotere, aparte wijziging die hier niet is aangepakt. tsc groen op de rest van
de repo; dit is een los `.mjs`-script buiten `scripts/gates.sh` (heeft live databasetoegang nodig,
net als `check-kaartoverloop.mjs`), dus de verificatie is de voor-en-na-vergelijking hierboven, niet
een aparte unittest.

### 15.7 De "LIVE-ONGETEST"-middleware alsnog getest, en de views-fix klaargezet (niet gedraaid)

Op "ja" (het gevonden gat uit 15.6 daadwerkelijk dichten) volgde eerst een herkadering: dat gat
dichten betekent `O1_AUTH_ENFORCED=true` afdwingen, en die vlag bewaakt de login voor de HELE
productie-app — inclusief de eigenaar zelf. `middleware.ts` en `app/(marketing)/login/page.tsx`
dragen allebei letterlijk `LIVE-ONGETEST` in hun kopcommentaar. Dat blind aanzetten in productie
was niet verantwoord; eerst testen, dan pas een aanbeveling doen.

**Getest, lokaal, tegen de echte Supabase-omgeving:**
- Publieke paden (`/pricing`, `/blog`, `/faq`, `/`) blijven 200 zonder sessie, geen redirect.
- Beveiligde paden (`/vandaag`, `/client/[id]`) redirecten zonder sessie naar `/login?next=...`.
- API-routes geven zonder sessie `401 {"error":"Niet ingelogd"}`.
- **Met een echte sessie** (tijdelijke testgebruiker, echte wachtwoord-login, opgeruimd na
  afloop): eigen-bureau-klant (`demo-greentech`) → 200, toegelaten. Klant van een ANDER bureau
  (`demo-grt`, bureau "Demo — Cross-account portfolio") → 307 naar `/vandaag`, geweigerd.
  `/api/me` herkent rol, rechten, scope en bureau-id correct.

**Hoe getest zonder een browser**: een headless Chromium in deze sandbox kan de externe
Supabase-host niet bereiken zonder de sandbox's eigen agent-proxy, en die correct optuigen
(bypass voor `localhost`, CA-vertrouwen) kostte meer tijd dan het waard was voor iets dat in
productie sowieso niet relevant is — een echte gebruikersbrowser heeft deze proxy niet. In
plaats daarvan: een echte login via `fetch` (bewezen werkend, dezelfde route als de rest van
deze sessie's OpenRouter/Supabase-aanroepen), de sessie in het exacte `@supabase/ssr`-
cookieformaat gebouwd (`sb-<project-ref>-auth-token`, base64url met `base64-`-prefix, zoals
`node_modules/@supabase/ssr/dist/module/cookies.js` het verwacht) en met een kaal `fetch` naar
de lokale server gestuurd. Dat test precies de middleware-laag die risico droeg (cookie parsen,
sessie herkennen, scope-check), zonder de browser-proxy-omweg.

**Wat dit niet doet — en waarom niet**: `O1_AUTH_ENFORCED=true` staat NIET in productie. Dat is
een Vercel-environment-variabele; deze sessie heeft geen Vercel-toegang en kan hem niet zetten.
Migratie 099 (`security_invoker = true` op de negen legacy views uit 15.6) is wél geschreven
(`scripts/migrations/099_views_security_invoker.sql`), maar BEWUST niet gedraaid — anders dan
094/095/096 niet omdat de sleutel ontbreekt (die is er deze keer wel), maar omdat de volgorde
dwingend is: draai je 099 vóór stap 3, dan gaat elke productielezing die vandaag nog zonder
sessie via deze negen views gaat onmiddellijk NUL rijen terugkrijgen — een live, stil dashboard
voor iedereen zonder sessie, exact het scenario waar `check-rls-scheiding.mjs`'s eigen
kopcommentaar al voor waarschuwde. `scripts/migrations/README_MIGRATIES.md` is bijgewerkt met de
volledige, actuele volgorde (stappen 1, 2 en 4 zijn inmiddels gedaan via latere migraties; stap 3
is de enige echte blokkade, stap 5 is 099).

**Volgende stap, aan de eigenaar**: `O1_AUTH_ENFORCED=true` zetten in Vercel, redeployen, zelf
inloggen op de live site om te bevestigen dat het werkt zoals hier lokaal getest — en pas dan
migratie 099 draaien.

## 16. Koersbepaling: cron-beleid en "niet wachten op een klant" (17 augustus 2026)

Twee besluiten van de eigenaar die eerder impliciet/losstaand waren en nu expliciet en blijvend
vastliggen, zodat ze niet opnieuw hoeven te worden "ontdekt" of per ongeluk worden teruggedraaid.

### 16.1 Cron-beleid: niets draait automatisch tenzij het expliciet in `vercel.json` staat

De fix van `isCronPath()` (sectie 14 vermeldt 'm nog niet expliciet — hier alsnog vastgelegd)
loste een echte productiebug op: `/api/cron/*` werd door de login-wall van `middleware.ts`
geblokkeerd omdat `isCronPath()` alleen `/api/sync/cron` matchte. Bijwerking van diezelfde fix:
zodra hij live ging, werden de al in `vercel.json` geregistreerde crons (`evaluate-hypotheses`,
`evaluate-code-rood`) weer daadwerkelijk bereikbaar voor Vercel's scheduler.

De eigenaar wees dat expliciet af: **"cron mag niet live draaien. ik wil geen api kosten maken in
de nacht en ik wil zelf testen kunnen draaien."** Dit is dezelfde regel die eerder al gold voor de
SOP-trigger-cron ("ik wil handmatig kunnen triggeren voor tests en niet onnodig elke nacht
betalen") — nu bevestigd als een generiek beleid, niet een uitzondering per route.

**Het beleid, concreet:** een cron-route bestaat en werkt (bereikbaar via
`Authorization: Bearer $CRON_SECRET`, handmatig te triggeren, ook met `?dry_run=true`), maar komt
pas in `vercel.json` te staan op het moment dat automatisch draaien bewust gewenst is. Tot die tijd
staat er in de kop van de routefile zelf waarom hij bewust buiten `vercel.json` is gehouden.
Uitgevoerd voor `evaluate-hypotheses/route.ts` en `evaluate-code-rood/route.ts`; `vercel.json` bevat
nu alleen `/api/sync/cron` (destijds 05:00 dagelijks; sinds 8 december 2026 08:15 UTC, na de quotumreset van Google, zie `lib/sync/quotum.ts`). Nieuwe crons volgen dezelfde regel: eerst bouwen en
handmatig testen, pas registreren als automatisch draaien expliciet is afgesproken.

### 16.2 Koerscorrectie: niet wachten op een echte klant om analysediepte te bouwen

Eerder deze sessie is een eigen, eerder door de eigenaar gestelde regel ("Fase 5 = klant live,
geen nieuwe bouw meer") herhaaldelijk aangehaald als reden om module-uitbreiding en
analysediepte-werk uit te stellen. De eigenaar heeft dat expliciet en met klem afgewezen:

> "waarom wachten op een klant???? [...] we kunnen toch op basis van developer documentation kijken
> wat de api kan ophalen? dan eventueel mock data plaatsen en op basis van documentation perfecte
> sops neerzetten en koppelen?? [...] tussentijds kunnen we extra mock data per kanaal toevoegen
> aan het demo account."

**Vastgelegd besluit, geldt vanaf nu structureel:** de "geen nieuwe bouw"-regel uit Fase 5 gaat
over het *live zetten bij een echte, betalende klant* — niet over analysewerk in het algemeen.
Analysediepte, nieuwe modules en kanaallogica mogen en moeten doorontwikkeld worden op basis van
officiële developer-documentatie plus (uitgebreide) mockdata in het demo-account, zonder op een
klantkoppeling te wachten. Verificatie tegen een echt, live account blijft een aparte, latere stap
(zoals nu ook al met andere open punten in secties 14/15) — maar is geen blokkade om te bouwen.

Twee harde randvoorwaarden die daarbij gelden, letterlijk van de eigenaar:

1. **Nooit hardcoden naar een specifieke bekende klant** ("het is nooit zomaar rai of ranking
   masters... het moet echt op basis van de klantnaam zijn"). Nieuwe logica, voorbeelden en
   mockdata moeten generiek per klant werken, nooit een specifieke naam als aanname bevatten.
2. **Design per kanaal moet de eigen logische structuur van dat kanaal volgen, niet blind het
   Google-patroon kopiëren** ("design moet wel kloppen met de logische keuzes per kanaal. niet
   blind doorvoeren"). `lib/campaign-types.ts` is de referentie om van te léren, niet een sjabloon
   om te klonen — Meta's ODAX-objectives en LinkedIn's campagnestructuur zijn structureel anders
   dan Google's Search/Shopping/PMax-indeling en verdienen een eigen vorm.

### 16.3 Actieve roadmap: campagnetype-diepte per kanaal (Google klaar, Meta/LinkedIn in opbouw)

Vervolg op de bevinding in sectie 14.1 (Meta en LinkedIn worden generiek/geblend behandeld, geen
objective- of campagnetype-branching). Op basis van 16.2 is dit nu een actief bouwpunt, geen open
vraag meer. Stand per 17 augustus:

**Meta — gebouwd: `lib/meta/campaign-types.ts`.** ODAX-objectives geverifieerd tegen
`developers.facebook.com/docs/marketing-api/reference/ad-campaign-group/`: zes actuele objectives
(`OUTCOME_AWARENESS`, `OUTCOME_TRAFFIC`, `OUTCOME_ENGAGEMENT`, `OUTCOME_LEADS`,
`OUTCOME_APP_PROMOTION`, `OUTCOME_SALES`), elk met een eval-criteria-lijst getoetst tegen de
daadwerkelijk bestaande kolommen in `meta_campaign_daily` (niet aangenomen — nagelopen tegen
`scripts/migrations/007_meta.sql:68-108`). App-promotie heeft daarin **geen enkele gedekte
metric** (geen installs/CPI/in-app-events-kolom) — eerlijk vier keer `available: false` in plaats
van gepadde criteria. `detectMetaObjective()` gebruikt in de eerste plaats het al aanwezige,
al ingevulde `objective`-veld (`meta_campaigns.objective`) en valt alleen op campagnenaam terug als
dat veld ontbreekt — het omgekeerde van Google Ads, waar naamdetectie de hoofdroute moet zijn
omdat er geen equivalent apiveld bestaat. Dat verschil is met opzet: het is precies de "niet blind
Google's patroon kopiëren"-eis uit 16.2.

**LinkedIn — gebouwd: `lib/linkedin/campaign-types.ts`.** Objectives geverifieerd tegen
`learn.microsoft.com/en-us/linkedin/marketing/integrations/ads/account-structure/
create-and-manage-campaigns`: zeven actuele `objectiveType`-waarden (`BRAND_AWARENESS`,
`ENGAGEMENT`, `JOB_APPLICANTS`, `LEAD_GENERATION`, `WEBSITE_CONVERSIONS`, `WEBSITE_VISITS`,
`VIDEO_VIEWS`), getoetst tegen `linkedin_campaign_daily`
(`scripts/migrations/008_linkedin.sql:132-165`). Job Applicants is hier het eerlijke gat
(vergelijkbaar met Meta's App-promotie, andere oorzaak: LinkedIn's job-board-metrics komen niet
mee via de standaard Analytics-API) — vier criteria met `available: false`, plus twee kliks-based
proxymetrics die expliciet gelabeld zijn als "indicatief", geen vervanging.
`detectLinkedInObjective()` volgt dezelfde regel als Meta: het al gevulde
`linkedin_campaigns.objective_type`-veld eerst, naamdetectie alleen als terugval.

**Bevindingen-engines gebouwd: `lib/meta/campaign-analysis.ts` en
`lib/linkedin/campaign-analysis.ts`.** Consumeren de taxonomiebestanden hierboven en produceren
`CampaignFinding`-achtige bevindingen (severity/category/actie/impactScore), met dezelfde
dedupe-op-hoogste-impact-logica als Google's `campaign-analysis.ts`. Eén bewust verschil, niet
overgenomen van Google: CPA/ROAS/CPL-baselines worden alleen BINNEN hetzelfde objective berekend,
nooit account-breed. Bij Google zijn "generic"/"category"/"shopping" onderling vergelijkbaar
(allemaal omzet-gedreven acquisitie), maar een cost-per-lead (LinkedIn Leadgeneratie) en een
cost-per-purchase (Meta Verkoop) zijn geen twee punten op dezelfde schaal — ze samen middelen zou
een vals signaal opleveren. Beide bestanden hebben een eigen test
(`__meta_campaign_analysis_test.ts`/`__linkedin_campaign_analysis_test.ts`) die dat specifieke
scenario vastlegt: een campagne met een niet-relevante metric-waarde voor haar eigen objective mag
de baseline van een ander objective niet beinvloeden.

**Alle vier bestanden staan bewust in `TOEGESTANE_WEZEN`** (`scripts/check-hygiene.mjs`, 17
augustus): de taxonomie- en de regel-laag zijn compleet en getest, maar hebben nog geen eigen
consument (route/UI) — exact dezelfde status als Google's `lib/campaign-analysis.ts` al langer
heeft. Open productbeslissing, geen automatische vervolgstap: worden deze bevindingen een los
scherm (zoals Google's `campaign-analysis.ts` kennelijk ooit bedoeld was), of voedt de al-live
SOP-pijplijn (`app/api/analysis/monthly/route.ts`, LLM-stap-gedreven, structureel anders dan deze
regelmachine) ze rechtstreeks? Die keuze raakt ook Google's al langer wachtende bestand en is dus
groter dan alleen Meta/LinkedIn — bewust hier alleen vastgelegd, niet zelfstandig beslist.

**Bijgewerkt (17 augustus, mockdata):** vier demo-campagnes toegevoegd (Meta: `OUTCOME_TRAFFIC`,
`OUTCOME_LEADS`; LinkedIn: `WEBSITE_VISITS`, `VIDEO_VIEWS`) zodat de demo-klant de nieuwe engines
over meer dan de oorspronkelijke twee/een objective test. `scripts/demo/seed-demo-client.ts
--check` bouwt de maandaggregatie nu rechtstreeks uit de dag-data en roept
`analyzeMetaCampaigns`/`analyzeLinkedInCampaigns` aan — live bewijs: 10 Meta-bevindingen over 4
objectives, 7 LinkedIn-bevindingen over 3 objectives. Losstaande constatering hierbij, niet
veroorzaakt door deze wijziging: het `[S10]` GRT-beursanalyse-scenario faalt in de huidige
`--check`-run (delta -0,06 i.p.v. de ontworpen ~-35%), vermoedelijk datumdrift in de
`TODAY`-relatieve rampfunctie van `googleMonthly()` — niet Meta/LinkedIn-gerelateerd, niet
opgelost, hier alleen vastgelegd.

### 16.4 Cross-channel-analyse liep buiten de maandcyclus om — nu automatisch gekoppeld

De eigenaar vroeg expliciet: *"vraag, zit hier dan ook direct de cross platform op? is dit al goed
gewired?"* en, na het antwoord, *"cross channel moet de basis zijn in de maandanalyse."* Nagelopen
en bevestigd: **nee, dat was het niet.** `app/api/analysis/monthly/route.ts` (de daadwerkelijke
maandelijkse SOP-run, drie losse aanroepen — één per kanaal, `body.channel`) riep nergens
cross-channel-code aan. `/api/analysis/cross-channel` was uitsluitend een **handmatige knop**
(`components/dashboard/cross-channel-analyses.tsx`, "Draai cross-channel-analyse"). Niets in de
trigger-keten (`app/api/cron/trigger-sops`, zelf nog niet actief in `vercel.json`) riep hem aan —
`lib/analysis/sop-channel-config.ts`'s `CHANNEL_CONFIG` kent alleen google/meta/linkedin_ads ×
weekly/biweekly/monthly, geen `cross_channel`-combinatie. Als een klant nooit zelf op die knop
drukte, werd overlap tussen kanalen (dubbele warme pool, ontbrekende prospecting, zaai-oogst,
KPI-arbitrage) dus nooit gecheckt, ook niet bij een reguliere maandelijkse SOP-run.

**Gefixt: cross-channel draait nu automatisch mee bij elke maandanalyse**, op twee plekken —
dezelfde logica, want de handmatige knoppen en de (nog niet actieve) cron draaien al dezelfde
routes op dezelfde manier (zie de koptekst van `trigger-sops/route.ts`):

1. `components/insights/sop-trigger-buttons.tsx`: zodra een `monthly`-knop voor een willekeurig
   kanaal slaagt, vuurt een achtergrond-`fetch` naar `/api/analysis/cross-channel` mee. Een fout
   daarin logt alleen naar de console — de al geslaagde kanaalanalyse blijft een succes.
2. `app/api/cron/trigger-sops/route.ts`: dezelfde koppeling, plus een `Set` die binnen één
   cron-invocatie voorkomt dat cross-channel drie keer draait als meerdere kanalen op dezelfde dag
   `monthly`-due zijn voor dezelfde klant.

**Waarom dit geen kostenrisico toevoegt:** `/api/analysis/cross-channel` is volledig
deterministisch, geen LLM-aanroep (`model_used: "deterministisch"`, `tokens_used: 0`, zie de
eigen koptekst van dat bestand) — alleen een handvol extra Supabase-reads per run. Dat is precies
waarom er geen dedupe-logica over meerdere cron-invocaties heen nodig was: opnieuw draaien
overschrijft dezelfde `sop_analysis_output`-rij (`sop_type "cross_channel"`) voor die dag, geen
stapelende kosten.

**Cross-account/portfolio, het tweede deel van de vraag ("kan zelfs automatisch zijn"): bleek al
zo.** `app/api/platform/agency-macrotrends/route.ts` en `app/api/platform/god-mode/route.ts` zijn
gewone GET-routes die live herberekenen bij elke paginabezoek (`runMacrotrends`, geen opgeslagen
SOP-output, geen trigger-knop) — geen handmatige stap om te vergeten, geen wijziging nodig.

**Nog niet gestart (in sectie 16.4's eerste versie):** of de cross-channel-bevindingen ook
rechtstreeks de per-kanaal LLM-promptcontext moeten voeden. Zie 16.5 — dat gat is dezelfde sessie
nog gedicht.

### 16.5 Cross-channel voedt nu ook de hypotheses zelf, niet alleen de trigger

Direct vervolg op 16.4. De eigenaar, na het antwoord over de automatische trigger: *"cross channel
moet absoluut voeden. hoe kan je anders je hypotheses daadwerkelijk cross channel maken?"* — terecht.
16.4 loste alleen op DAT cross-channel draait; niet dat een kanaal-hypothese er ook echt op rust.
Getriggerde cross-channel-signalen landden al in de hypothese-wachtrij (`saveSignalHypotheses`),
maar geen enkele kanaal-LLM-stap kreeg de cross-channel-bevindingen als promptcontext. Een
Meta-hypothese werd dus gegenereerd zonder te weten dat LinkedIn dezelfde warme pool retarget —
"cross-channel" in de trigger, niet in de redenering.

**Gefixt: `lib/analysis/cross-channel-context.ts` (nieuw), zelfde vorm als `lib/ga4/context.ts`
(`channelGa4Context`) — een call die de laatst opgeslagen cross-channel-markdown ophaalt
(`sop_analysis_output`, `sop_type "cross_channel"`, sectie `cross_channel_v1`) en er een
promptblok van maakt, met een expliciete analysedatum (kan van een eerdere cyclus zijn — de
allereerste kanaal-run van een maand vindt nog geen verse cross-channel-data, want die draait pas
ná een monthly-run, zie 16.4) en een instructie: gebruik dit om hypotheses te verrijken/nuanceren,
niet om kanaalcijfers te herschrijven of cross-channel-cijfers te verzinnen. Degradeert net als
GA4 stil naar `""` (nul promptwijziging) als er nog geen cross-channel-run bestaat.

**Landt uitsluitend in de hypotheses-stap, niet in de eerdere stappen** — bewust smal, om de
rest van elke kanaal-SOP ongemoeid te laten:
- Meta (`runMetaMonthlyAnalysis`) en LinkedIn (`runLinkedinMonthlyAnalysis`): stap 6, "Hypotheses
  en Sprintplanning" (beide `stepCount: 6`, bevestigd in `lib/analysis/adapters/{meta,linkedin}-
  ads.ts`).
- Google (hoofd-`POST`-handler, nog op de oudere 13-stappenstructuur): stap 13, "Hypotheses &
  Sprintplanning" — een andere plek in de code (`runStep` direct in de handler, niet via een
  gedeelde `buildXStepMessage`-helper), zelfde principe.

Alle drie volgen exact het bestaande GA4-patroon (`ga4ContextText`, alleen naar stap 1 geschoven)
— geen nieuw patroon uitgevonden, hetzelfde toegepast op een andere stap. Getest
(`__cross_channel_context_test.ts`, gemockte Supabase): geen eerdere run → lege promptContext;
wel een run → analysedatum expliciet in de tekst, nooit stilzwijgend als actueel gepresenteerd;
een uitzonderlijk lange cross-channel-sectie (veel getriggerde signalen) wordt afgekapt in plaats
van de prompt te laten ontsporen.

**Nog niet gestart:** of de per-campagne bevindingen uit sectie 16.3 (`lib/meta/
campaign-analysis.ts`, `lib/linkedin/campaign-analysis.ts` — zelf nog zonder consument) ooit
dezelfde weg naar de hypotheses-stap moeten vinden als de cross-channel-laag hier. Dat is een
aparte vraag: deze twee lagen zitten op een ander niveau (per-campagne-efficiency vs.
tussen-kanalen-overlap) en verdienen een eigen afweging, niet automatisch dezelfde behandeling.

### 16.6 Toegangscontrole voor cross-channel, cross-account en God View — nagelopen, één gat gefixt

De eigenaar stelde drie harde eisen tegelijk, vóór verder bouwen: *"cross channel moet alleen
geactiveerd worden als een account meer dan 1 kanaal heeft. cross account/portfolio alleen als de
module is afgenomen of de juiste tier betaald wordt. God view (of een van de andere varianten) mag
alleen als de module is afgenomen. maar allemaal moeten automatisch zijn."* Alle drie nagelopen
tegen de live code, niet aangenomen:

1. **Cross-channel bij >1 kanaal — ontbrak, nu gefixt.** `/api/analysis/cross-channel` draaide tot
   nu toe ook op accounts met precies 1 gekoppeld kanaal, en zou daar een lege of misleidende
   sub-analyse opleveren (`kpiRelations` bijvoorbeeld vergelijkt kanalen onderling — met één kanaal
   is er niets om te vergelijken). Gefixt **bij de bron**, niet alleen bij de aanroepers: de POST-
   handler zelf telt nu de distincte kanalen in de al-opgehaalde `blended_account_monthly`-rijen en
   geeft `409` met een expliciete reden terug als dat er minder dan 2 zijn — zodat elke huidige én
   toekomstige caller automatisch dezelfde regel krijgt, niet drie losse kopieën van dezelfde check.
   Aanvullend kregen de twee automatische triggers uit 16.4 ook een vroege check, zodat ze niet eens de
   nutteloze aanroep doen: `app/api/cron/trigger-sops/route.ts` hergebruikt de `kanalen`-lijst die
   het toch al ophaalt (`laadBeschikbareKanalen`) per klant; `components/insights/
   sop-trigger-buttons.tsx` kreeg een nieuwe `multiChannel`-prop, doorgegeven vanuit
   `client-dashboard.tsx`'s bestaande `kanalen`-state (dezelfde die de kanaaltabbladen al stuurt,
   zie `lib/kanalen/beschikbaar.ts`) — geen nieuwe databron, hergebruik van wat er al was.

2. **Cross-account/portfolio bij tier — bleek al correct.** `app/api/platform/agency-macrotrends/
   route.ts` (de "Macro"-view, UI-component heet verwarrend `agency-god-view.tsx` maar is dat niet
   — zie de eigen koptekst van die route) gate't al hard op `heeftTenminste(bureau.licentie,
   "growth")`, met een duidelijke upgrade-melding. Niets aangepast.

3. **God View bij module — bleek al correct, om een striktere reden dan gevraagd.** Twee dingen
   heten hier "God View" en geen van beide vergt een fix:
   - `app/api/platform/god-mode/route.ts` (het echte "God Mode": ongefilterd, platform-breed) is
     hard gegated op `auth.scope === ALL_CLIENTS` (platform-beheerders-lidmaatschap) — géén bureau
     of klant kan hier ooit bij, op geen enkele tier of module. Strenger dan "module afgenomen",
     want geen enkel bedrag koopt dit los; het is een intern platformtool.
   - Het GEMARKETE "God View"-module (`lib/marketing/modules.ts`, anonieme marktdata over bureaus
     heen) staat er expliciet met `gebouwd: false` en een koptekst die het onderscheid al vastlegt:
     "God View as described here... is a materially bigger feature than what exists". Er is dus
     geen route om per ongeluk ongegated te laten — de feature bestaat nog niet.

**Alle drie automatisch, zoals gevraagd** ("allemaal moeten automatisch zijn zodat de inzichten
daadwerkelijk op slimheid gebaseerd zijn"): cross-channel triggert automatisch bij elke monthly-run
(16.4) mits >1 kanaal (hierboven); Macro en God Mode zijn gewone GET-routes die al bij elke
paginabezoek live herberekenen (16.4's constatering), geen trigger-stap, alleen een toegangs-gate.
Niets hiervan vergt een handmatige "activeer dit voor deze klant"-stap ergens in een instellingen-
scherm — de gates zitten in de route zelf, op basis van live data (kanalen, tier, scope), niet op
een los te vergeten vlaggetje.

### 16.7 God View-kernlaag: de echte cijfers achter de cel-beslissing

Vervolg op 16.6's constatering dat het gemarkete "God View"-module (anonieme marktdata over
bureaus heen, `lib/marketing/modules.ts`) nog `gebouwd: false` is. De eigenaar: *"laten we dit
bouwen"* — verduidelijkt naar: alles uit 16.4-16.6 moet kloppen, én de God View-kernlaag mag
gestart worden. Gekozen startpunt, expliciet: **kernlaag eerst**, geen UI, geen tier-gating, geen
trend/churn/opportunity-lagen — eerst de rekenkern zelf goed en getest, dan pas een consument.

**Wat al bestond, hergebruikt in plaats van herbouwd:** `lib/benchmark/cel.ts` (de
k-anonimiteitsregel — 10 accounts EN 4 bureaus voor een los model/niche-segment, 25/8 voor de
combinatie, bewust zonder cijfers: "alleen de beslissing") en het opt-in-mechanisme
(`agencies.benchmark_optin_at`, migratie 064, al gebruikt door `app/api/admin/
benchmarkdekking/route.ts`). Wat ontbrak was de stap ERNA: gegeven rijen die door de
opt-in/k-anonimiteitspoort heen mogen, de daadwerkelijke benchmarkwaarde per cel uitrekenen.
`app/api/platform/god-mode/route.ts`'s eigen koptekst noemde `lib/benchmark/cel.ts` al "een
bouwsteen... nog niet klantzijdig ontsloten" — dat is precies het gat dat dit dicht.

**Nieuw: `lib/benchmark/god-view.ts`.** Twee ontwerpkeuzes die de rest van dit bestand rechtvaardigen:

1. **Mediaan van per-account CPA/ROAS, niet som/som.** `lib/macro/aggregate.ts` (het single-agency-
   equivalent) telt terecht ruwe totalen op — een bureau ziet zijn eigen boek. Cross-agency niet:
   totale spend/totale conversies over meerdere bureaus is precies het getal waarmee één
   account met uitzonderlijke spend de hele cel domineert, én waarmee een bureau dat zijn eigen
   cijfers kent de rest van de cel kan terugrekenen. Eerst per account een verhouding, dan de
   mediaan van die verhoudingen — bewezen in de test met een expliciete "som/som ZOU hier wél
   gedomineerd zijn"-vergelijking naast de mediaan-uitkomst.
2. **Elke metric zijn eigen k-anonimiteitscheck, niet alleen de cel als geheel.** Een cel kan de
   drempel halen (10 accounts, 4 bureaus) terwijl maar een handvol van die accounts ooit een
   conversie had — de rest telde alleen mee voor de accounttelling, niet voor de CPA-mediaan zelf.
   Zonder een aparte check op de subset die de mediaan daadwerkelijk voedt, zou die mediaan op een
   kleinere, herkenbaardere groep rusten dan de celtelling belooft. Elke metric loopt daarom zelf
   nog een keer door `beoordeelCel()` — dezelfde functie hergebruikt, geen tweede, losse drempel
   ernaast. Getest: een cel met 10 accounts waarvan er 2 een conversie hadden geeft `medianCpa:
   null` (subset te klein) maar wél een `medianRoas` (alle 10 hadden spend, die subset haalt de
   drempel gewoon).

**Getest (`__god_view_test.ts`):** onder de accountdrempel → geen metrics; genoeg accounts maar te
weinig bureaus → geen metrics (een cel mag niet aan één of twee bureaus herleidbaar zijn, ook niet
als het aantal accounts groot genoeg lijkt); op de drempel → metrics verschijnen; combinatie
model+niche heeft een eigen, hogere drempel dan het losse model; elke rij telt mee op elk niveau
waarop hij is afgebakend (model, niche, combinatie) — zelfde regel als `celoverzicht()`.

**Bijgewerkt (17 augustus, zelfde dag): de rest van de mechaniek is gebouwd.** De eigenaar, na de
vraag waarom dit nog niet verder ging: *"waarom is de rest nog niet gebouwd?? we hebben in theorie
2 agencies erin... in theorie kunnen we cross account/portfolio en god view doen."* Genuanceerd en
akkoord bevonden: met 2 bureaus kan `beoordeelCel()` (≥4 bureaus) wiskundig nooit een cel
deelbaar maken — geen "nog niet af", maar de k-anonimiteitsregel die precies doet waarvoor hij
bestaat. De eigenaar bevestigde dat expliciet ("ik weet dat het niet anoniem is") en gaf groen
licht om de MECHANIEK toch volledig te bouwen en te testen, puur voor de testfase: *"het kan wel
getest worden... de werking zelf kan wel uitgevoerd worden... puur in de test fase is dit gegrond
en goedgekeurd."*

Gebouwd, in dezelfde sessie:

1. **`lib/benchmark/god-view-data.ts`** — de IO-laag. Haalt opt-in-bureaus
   (`agencies.benchmark_optin_at`), accounts, `client_settings.bedrijfsmodel`/`niche` en de
   laatste volledige maand uit `blended_account_monthly` op, en filtert tot rijen die zowel
   opt-in als afgebakend zijn (zonder afbakening telt een account in geen enkele cel mee — zelfde
   regel als `bouwGodViewCellen()` zelf). Kanaal komt uit de data (`blended_account_monthly` heeft
   al een channel-kolom), geen vaste "google"-aanname zoals `benchmarkdekking/route.ts` die om een
   andere, daar wel geldige reden maakt (dat scherm telt alleen, heeft geen prestatiecijfers
   nodig). Conversies en leads tellen samen als acquisitie-actie, dezelfde conventie als
   `cross-channel/route.ts`'s KPI-verhoudingen — anders krijgt een leadgen-account stelselmatig
   CPA "oneindig". Getest (`__god_view_data_test.ts`): opt-in én afbakening moeten allebei kloppen
   voordat een account meetelt, los getest van elkaar.

2. **`app/api/platform/god-view/route.ts`** — testroute, hard gegated op `ALL_CLIENTS`-scope
   (zelfde gate als God Mode, geen tier-check: er is nog geen klant-tier die dit zou mogen
   ontsluiten, en met de huidige bureaupool zou een echte agency-gebruiker hier toch nooit iets
   zien). Retourneert de volledige celtabel plus een eerlijke stand (hoeveel bureaus, hoeveel
   cellen deelbaar) — bewijst de mechaniek zonder te doen alsof het al een productfunctie is.

3. **`lib/analysis/god-view-context.ts`** — de koppeling naar de maandanalyse, letterlijk
   *"hoe een maandanalyse zich verhoudt tot de god view tabel... en daar inzichten van
   vertalen"*: zoekt de diepste deelbare cel die bij de klant past (combinatie > niche > model),
   en zet die om in een promptblok voor de hypotheses-stap — zelfde patroon en zelfde plek als
   cross-channel (16.5): Meta/LinkedIn stap 6, Google stap 13. **Degradeert vandaag vrijwel altijd
   stil naar `""`** — met 2 bureaus is er gewoonweg nooit een deelbare cel, en dat moet geen
   "onvoldoende data"-ruis in elke run worden, net zomin als bij een klant zonder GA4. Getest
   (`__god_view_context_test.ts`) met **drie** scenario's: (a) vier bureaus/tien accounts →
   een echt promptblok met mediane CPA/ROAS en een expliciete anonimiteitsvermelding — het bewijs
   dat de mechaniek werkt; (b) een klant zonder eigen bedrijfsmodel/niche → stil leeg, geen
   lookup nodig; (c) de HUIDIGE realiteit (2 bureaus) → stil leeg, geen ruis — het scenario dat
   vandaag in productie daadwerkelijk geldt.

4. **Bijvangst: een echte tijdzonebug gefixt tijdens het dedupliceren.** `god-mode/route.ts` had
   zijn eigen lokale `laatsteVolledigeMaand()` op `new Date()`/`setUTCDate` — exact de valkuil die
   `lib/reporting-date.ts`'s eigen koptekst al documenteert (tussen 00:00 en 02:00 Amsterdamse
   tijd op de 1e van de maand zegt UTC nog de vorige dag, dus "laatste volledige maand" wees dan
   een maand te ver terug). Vervangen door het al bestaande, al Amsterdam-bewuste `monthsAgo(1)` —
   geen nieuwe functie nodig, `monthsAgo` deed dit al exact goed. Hergebruikt in `god-view-data.ts`.

**`lib/benchmark/god-view.ts` staat niet langer in `TOEGESTANE_WEZEN`** — heeft nu een echte
consument (`god-view-context.ts`, en daarmee de live maandanalyse-pijplijn).

**Nog steeds niet gestart, bewust:** een tier-/module-gate op de God View-route zelf (wacht op
echte multi-bureau-dekking, zoals 16.6 al vastlegde voor Macro/God Mode); een testfixture die
echt meerdere synthetische bureaus in de database zet om de admin-route ook live (niet alleen via
de unit tests) een gevulde cel te laten tonen — dat vergt schrijfrechten op de `agencies`-tabel
zelf, een andere en groter ingreep dan de gequarantainede single-tenant demo-klant, en is bewust
niet zonder expliciete toestemming gedaan; de trend/churn-risk/opportunity-lagen die de
marketingtekst belooft.

## 17. Live testrun tegen productie: echte bevindingen, echte fixes (17 augustus 2026)

De eigenaar vroeg letterlijk een monthly SOP te draaien op de demo-klant, alle kanalen, om te
zien hoe cross-channel/God View zich in de praktijk gedragen en hoe kwalitatief de output is. Dit
is voor het eerst deze sessie dat de LLM-pijplijn zelf (niet alleen de deterministische lagen)
tegen echte productie-infrastructuur is gedraaid, met echte OpenRouter- en Supabase-sleutels die
de eigenaar zelf aanleverde (zie 17.1 voor de herkomst).

### 17.1 Twee sleutels in de chat, één hergebruikt, twee routes om ze te krijgen

De eigenaar gaf een OpenRouter-sleutel direct, en voor Supabase opnieuw dezelfde
`SUPABASE_ACCESS_TOKEN` (Management API personal access token) als eerder deze sessie — al
gemarkeerd als "moet geroteerd worden" en nu een tweede keer in de chatgeschiedenis beland. Om
de app zelf (die een service-role JWT nodig heeft, geen Management-API-token) lokaal te kunnen
draaien is de Management API's `GET /v1/projects/{ref}/api-keys`-endpoint gebruikt om de
bijbehorende `anon`/`service_role`-JWT's op te halen — een legitieme, bestaande Supabase-
mogelijkheid, geen omweg. Alles kwam in een lokale `.env.local` (gegarandeerd genegeerd door git,
`.gitignore:34`), nooit gecommit, en na afloop verwijderd. **Beide sleutels — OpenRouter en
Supabase — moeten geroteerd worden**, expliciet aan de eigenaar gemeld.

### 17.2 Twee losstaande, echte bugs in de demo-seed gevonden tijdens de eerste échte insert-run

`scripts/demo/seed-demo-client.ts` en `teardown-demo-client.ts` waren tot vandaag nooit met
succes tegen de live database gedraaid — alleen via `--check` (in-memory, JS-getallen, ziet geen
van beide problemen):

1. **`delete` gebruikte de logische tabelnaam i.p.v. `fysiekeTabel()`.** Sommige tabellen zijn
   hernoemd naar een fysieke `_legacy`-naam met een view eroverheen (bijv. `meta_ad_daily` ->
   `meta_ad_daily_legacy`); de insert gebruikte al wel `fysiekeTabel()`, de delete ervoor niet.
   Gevolg: oude rijen bleven stilzwijgend staan (seed) of de delete faalde hard ("cannot delete
   from view", teardown). Beide bestanden gefixt; `insertViaSupabase` controleert nu ook de fout
   van de delete zelf, die stond er niet.
2. **Fractionele dag-snelheden (bijv. 0,25 leads/dag, voor lage-volume LinkedIn-scenario's) gingen
   naar `bigint`-kolommen** (`one_click_leads`, `external_website_conversions`,
   `linkedin_demographic_daily.leads`) die geen decimalen accepteren. Losse `Math.round()` per dag
   zou zulke snelheden structureel naar 0 afronden (0,25 rondt élke dag naar 0) en de
   S5/S6/S8/S9-scenario's leegtrekken; nieuwe `heelGetal()`-helper rondt cumulatief af
   (Bresenham-achtig) zodat de bedoelde som exact bewaard blijft. Geverifieerd met `--check` na de
   wijziging: alle scenario's triggeren nog identiek.

Resultaat: demo-greentech staat voor het eerst volledig en correct geseed in productie.

### 17.3 Cross-channel-koppeling werkt — met een echte, nu gefixte logicafout

Drie monthly-SOP-runs (Meta, LinkedIn, Google) tegen demo-greentech, plus een handmatige
cross-channel-trigger vooraf zodat stap 6/13 verse context had. Cross-channel-citaten kwamen
expliciet terug in zowel Meta's als LinkedIn's hypotheses-stap ("Blended cross-channel signaal",
de LinkedIn-vs-Google-conversieratiovergelijking) — de koppeling uit 16.5 werkt.

**Maar Meta's stap 6 beval "verruiming van het budget binnen Google Ads" aan — bínnen de
Meta-analyse.** LinkedIn's stap 6 gebruikte in dezelfde run hetzelfde cross-channel-blok wél
correct: alleen als onderbouwing, acties bleven LinkedIn-eigen. **Gefixt:**
`crossChannelContext()` (`lib/analysis/cross-channel-context.ts`) kreeg een verplicht
`channel`-argument; de instructie noemt nu expliciet het eigen kanaal als enige toegestane
actie-scope, met een letterlijk verboden voorbeeldzin ("verhoog het budget van Google Ads")
zodat een ander kanaal noemen nooit meer hetzelfde is als er een actie voor aanbevelen. Getest
(`__cross_channel_context_test.ts`): Meta- en LinkedIn-promptteksten verschillen nu aantoonbaar
op exact dit punt.

### 17.4 Google faalde de kwaliteitspoort — een echt gat in het repair-mechanisme, niet in de regel

Google's run werd geblokkeerd bij stap 7 ("Demand & Search Intelligence", de samengevoegde 7a+7b
zoektermanalyse): het model claimde `"deterministic"` bewijsniveau op findings die het narratief
zelf al "niet beschikbaar" noemde, plus een verboden woord ("Onderzoek...") in een actiepunt. De
kwaliteitspoort deed hier precies zijn werk — dit is geen valse-positiefbug in de regel zelf.

**Het echte gat:** stap 7a/7b was, anders dan elke andere stap in zowel de Google- als de
Meta/LinkedIn-route, de ENIGE zonder repair/retry-mechanisme. Elke andere stap krijgt bij een
validatiefout een herkansing (`shouldRepairStep`/`buildStepRepairUserMessage`/
`pickBetterStepAttempt`, al overal elders gebruikt); stap 7 blokkeerde in één keer, zonder dat het
model ooit de kans kreeg zichzelf te corrigeren. Gefixt: dezelfde repair-cyclus toegepast op de
SAMENGEVOEGDE 7a+7b-output (de validatie draait al op de merge, niet op de losse helften) — één
extra `runStep()`-aanroep in JSON-modus met de exacte foutmeldingen als feedback, alleen
overgenomen als het resultaat niet slechter is dan het origineel. Tokens en retries van de repair
tellen nu mee in de opgeslagen/gerapporteerde totalen (stonden er eerst niet in).

### 17.5 God View-testmodus: expliciete, gelabelde drempeloverschrijving — nooit de standaard

De eigenaar, met klem: *"anonimiteit in de test fase boeit me niet... bij relevantie moet het
gewoon getriggerd worden."* Met de huidige, kleine bureaupool is de echte drempel nooit haalbaar
(16.6/16.7), en de vraag was niet "verzwak de regel" maar "laat de mechaniek zien werken".

`lib/benchmark/cel.ts`'s `beoordeelCel()` en `lib/benchmark/god-view.ts`'s `bouwGodViewCellen()`
kregen een optioneel `Celdrempels`-argument (`{minAccounts, minBureaus,
minAccountsCombinatie, minBureausCombinatie}`), standaard `undefined` — zonder dit argument
gelden altijd de echte module-constanten, voor élke bestaande aanroeper ongewijzigd, inclusief de
live SOP-hypotheses-stap via `god-view-context.ts`. Alleen `/api/platform/god-view` (al
`ALL_CLIENTS`-gegated) kreeg een `?testdrempel=true`-query-parameter die de drempel expliciet naar
1 account/1 bureau zet (2/1 voor de combinatie) en de respons `testMode: true` plus een
waarschuwing meegeeft, zodat dit nooit met een echte, k-anonieme uitkomst te verwarren is. Getest:
dezelfde celdata is `metrics: null` zonder het argument en `metrics: {...}` mét — de standaard
blijft aantoonbaar ongewijzigd.

### 17.6 Een echte, live merknaam-lek gevonden: "Ranking Masters" in elke OpenRouter-aanroep

Bij het bekijken van de OpenRouter-kostendashboard bleek "Top Apps" de aanroepende app te tonen
als `https://ranking-masters-dashboard.vercel.app` — een naam die de eigenaar deze sessie
herhaaldelijk en met klem heeft afgewezen als hardcoding-voorbeeld. Gevonden:
`lib/analysis/openrouter-client.ts:210` had een hardgecodeerde `HTTP-Referer:
"https://ranking-masters-dashboard.vercel.app"` in ELKE OpenRouter-aanroep die dit product ooit
doet — een restant van vóór de rebrand naar Ctrl PPC, nooit meegenomen toen de rest van het
product wél werd hernoemd. Gefixt naar `https://www.ctrlppc.com` plus een `X-Title: "Ctrl PPC"`
-header (ontbrak, hoort er ook bij).

**Breder gecheckt, de rest bleek legitiem.** Elke andere plek waar "Ranking Masters" in de
codebase voorkomt is een BEWUSTE, al langer bestaande bescherming tegen precies dit probleem, geen
lek: `lib/branding/brand.ts`'s `LEGACY_OWNER_TEAM` en `lib/schema/analysis-schema.ts`'s
Owner-schema normaliseren historische databasewaarden (rijen van vóór de naamswijziging naar RAI
Amsterdam, en daarvoor) bij het LEZEN, zodat oude rijen nooit ongeldig worden of verkeerd
meetellen — met het expliciete voornemen dat die lijst "hoort te krimpen, niet te groeien".
`lib/clients.ts` heeft een interne `id: "ranking-masters"` als STABIELE opslagsleutel (de comment
zegt letterlijk waarom: "dat is een sleutel waar opgeslagen rijen naar verwijzen"), met als
zichtbare naam al "RAI Amsterdam" — nergens toont de UI de oude naam. Niets hiervan aangepast;
alleen de daadwerkelijke, zichtbare lek (de OpenRouter-header) was een echt gat.

### 17.7 Kosten: hoger dan geschat, en waarom — de "reasoning-laag" (Grok 4.6) werd niet meegeteld

Eerste schatting (louter op `tokensUsed` × Gemini 3.7 Flash-prijzen): €0,09–€0,42, realistisch
~€0,17. Werkelijke OpenRouter-rekening over dezelfde periode: **$0,41** (na correctie van een
eerder gedeeld, verkeerd screenshot). Verklaring gevonden: `lib/analysis/llm-router.ts` kent naast
de tier-gebaseerde `MODEL_CATALOG` (alleen Gemini) een APARTE `LAYER_MODEL`-tabel met een
`reasoning`-laag die `x-ai/grok-4.6` als primair model gebruikt (fallback: Gemini 3.7 Flash) —
zichtbaar bevestigd in de OpenRouter-grafiek (Grok 4.6-balken binnen exact het testvenster) en in
`lib/analysis/o2-targets-cost.ts`'s eigen prijstabel: Grok 4.6 kost $2,00 in / $6,00 uit per 1M
tokens, ruim 5x zo duur als Gemini 3.7 Flash. De checkpoint-/synthese-stappen ("redeneren over
eerder werk, geen los datapunt", `lib/analysis/helpers.ts:388`) gebruiken deze laag — mijn
schatting nam alleen de tier-keten mee en miste deze aparte, duurdere laag volledig. Geen bug,
een onvolledige kostenschatting van mijn kant.

### 17.8 Nog niet gestart: de kwaliteitslat naar 9/10, en de kanaaloverstijgende synthese-output

De eigenaar zette een harde kwaliteitslat: *"prima start, maar die 5/10 moet naar een steady 9/10
voordat we kunnen verkopen."* En een structurele eis, herhaald en aangescherpt: cross-channel moet
niet alleen per kanaal geïnjecteerde context zijn (16.5, nu kanaal-scoped, 17.3), maar een eigen,
gesynthetiseerde, kanaaloverstijgende output — *"het beste van alle kanaal inzichten omgetoverd
naar 1 concrete goede output."* Vandaag gefixt: de directe logicafout (17.3) en het repair-gat
(17.4). Nog niet gebouwd: de eigenlijke cross-channel-synthese-stap (een nieuwe, LLM-gedreven laag
bovenop de al-deterministische signalen) — te groot en te architectuurbepalend om er zonder
scope-bevestiging aan te beginnen. Ook nog niet gestart: GreenTech's drie sub-accounts (Amsterdam/
GRT, North America/GRN, Americas/GRA) als aparte eenheden behandelen in cross-account-analyse —
vandaag bestaat die scheiding alleen als naamgevingsconventie in campagnenamen en
`geo_clone_settings`, niet als aparte account-rijen; welke van de twee de eigenaar wil (echte
scheiding vs. een vergelijkingslaag bovenop de bestaande geo-clone-dimensie) is nog niet
vastgesteld.

### 17.9 17.6 was te vroeg tevreden — een tweede, bredere sweep met een strengere maatstaf

De eigenaar wees 17.6's conclusie expliciet af: *"zichtbare naam moet ctrl ppc zijn. niet rai,
niet rai Amsterdam, niet ranking masters, niet rm"* — vier met naam genoemde verboden vormen, "RAI
Amsterdam" nadrukkelijk inbegrepen. 17.6 had die naam nog als "nergens toont de UI de oude naam"
beoordeeld; dat bleek een te lage lat. Herzocht met de brede grep uit 17.6 zelf, dit keer elke
hit individueel gelezen in plaats van op bestandsniveau aangenomen:

**Echte, zichtbare lekken gevonden en gefixt:**
- `components/dashboard/dgm-view.tsx`: twee letterlijke, gerenderde UI-strings — "Open RM" (een
  statkaart-label) en "...kan RM niet verder met afhankelijke taken" (een waarschuwingszin). Beide
  verwezen naar de interne kant van een taak (tegenover "klant"), niet naar de tool. Gefixt door
  het bestaande `ownerLabel()`/`OWNER_TEAM` uit `lib/branding/brand.ts` te gebruiken — hetzelfde
  mechanisme dat `sprint-planning.tsx` en `eigenaar-kiezer.tsx` al gebruiken — in plaats van de
  letterlijke afkorting. Geen nieuwe abstractie, hergebruik van wat er al stond.
- `lib/prompts/sop-prompts.ts` (regels 225-231): de LLM-promptvoorbeelden voor
  verantwoordelijkheidstoewijzing gebruikten "RM bouwt campagne" / "RM optimaliseert..." — zeven
  keer — terwijl de regel direct erboven (216-217) al correct "**Bureau**" als rolnaam
  introduceert. Dit is het gevaarlijkste type lek van de twee: een promptvoorbeeld dat het model
  voordoet hoe het zelf mag praten, met reëel risico dat "RM" letterlijk terugkomt in een
  gegenereerde hypothese of taak die een klant te zien krijgt. Alle zeven naar "bureau" gefixt,
  consistent met de al-bestaande rolnaam.
- `lib/clients.ts`: de demo-klant `id: "ranking-masters"` (sleutel blijft, zie 17.6) toonde als
  naam "RAI Amsterdam" — een echte, bestaande, herkenbare locatie (Amsterdam RAI), en dus precies
  het soort naam die de eigenaar nu expliciet uitsluit, los van of hij toevallig ook aan het oude
  merk deed denken. Gewijzigd naar "Beursgroep Amsterdam": fictief, past bij de stijl van de
  overige demo-klanten (Broedservice, Wobblez, Sabe, ...), en de onderliggende
  beurs/geo-clone-machinery (`lib/rai/*`, `RAI_GEO_CLONES`) blijft functioneel ongewijzigd — dat is
  interne modulenaamgeving, niet een zichtbare klantnaam.

**Nagekeken en bewust ongewijzigd gelaten (geen zichtbare tekst, alleen interne naamgeving):**
`rmLogoDataUri`/`rmLogoUrl`-variabelen en `// RM logo`-comments in de drie PDF-renderers
(`lib/client-reports/pdf-renderer.ts`, `lib/second-opinion/pdf-renderer.ts`,
`lib/analysis/sop-pdf-renderer.ts`, plus de route die ze aanroept) laden allemaal al correct
`BRAND_LOGO_FILE` = `"ctrl-ppc-logo.png"` — het daadwerkelijk ingesloten logo is al goed, alleen de
variabelenaam is verouderd. Hernoemen zou ~25 aanroepplekken raken voor nul zichtbaar effect; niet
gedaan. Dezelfde afweging voor de "RM-blauw"/"RM-huisstijl"-comments in
`components/branding/brand-theme-provider.tsx` en `brand-header-bar.tsx` (puur documentatie van
wélke kleur de CSS-fallback is, geen tekst die ooit rendert) en voor de testbestanden die de
`LEGACY_OWNER_TEAM`-normalisatie testen (interne dekking van 17.6's bewust blijvende mechanisme).

**Les:** "geen van de UI-bestanden toont het" (17.6) was de verkeerde toets. De juiste toets is per
string: rendert dit ooit, direct of via een LLM die het prompt-voorbeeld overneemt, op een scherm
dat een klant ziet? Bij twijfel de string lezen in volledige context, niet het bestand op naam
beoordelen.

### 17.10 De lat gaat nog een keer omhoog: geen enkele referentie meer, ook niet intern — IP-risico

Meteen na 17.9, met klem: *"ook intern, er mag nergens een link naar ranking masters (rm) of de
rai zijn! mocht het ooit tot een ip issue komen mag er nergens in mijn code een referentie naar
deze partijen zijn."* Dat is een principieel andere maatstaf dan 17.6 en 17.9 — niet meer "toont
dit aan een klant", maar "staat dit ergens in de broncode, zichtbaar of niet". Alles wat 17.9 nog
bewust liet staan (variabelenamen, kleurcommentaar, de LEGACY_OWNER_TEAM-lijst) valt hier alsnog
onder. Vier categorieën, in aflopende ernst:

**1. Een publiek, live bereikbaar logobestand — het grootste lek van de hele sessie.**
`public/images/ranking-masters-logo.png` bleek een echt, 159KB PNG-bestand: het volledige
"Ranking Masters"-woordmerk met mascotte én de oude tagline ("Dé #1 SEM specialist in de
Benelux"), rechtstreeks downloadbaar vanaf de live productie-URL, zonder login, voor iedereen. Dit
stond niet in enige code-referentie (`BRAND_LOGO_FILE` wees er nooit naartoe) en was dus door geen
enkele eerdere grep-op-code te vinden — alleen door het `BEKENDE_GATEN`-spoor in
`lib/branding/__brand_test.ts` te volgen ("het logobestand ontbreekt") tot het daadwerkelijke
bestand op schijf. Verwijderd. Er is nu geen enkel logobestand meer op die plek — een bekend,
genoteerd gat (zie de test) totdat er een echt Ctrl PPC-logo aangeleverd wordt.

**2. De module-naamgeving: `lib/rai/` → `lib/fair/`.** Een hele submap (28 bestanden, ~130
importplekken) heette naar de reële, bestaande RAI Amsterdam-beursorganisatie waarvoor dit product
oorspronkelijk is gebouwd — inclusief `RAI_GEO_CLONES`, `RaiEdition`, `RaiDataPoint`,
`RaiEventCfg`, en tientallen commentaren die "RAI" met naam noemden als de echte partij achter het
ontwerp (bijv. "is de afkorting bevestigd tegen RAI's conventie?"). Hernoemd naar het al
aanwezige, generieke domeinwoord "beurs"/"fair" (dat woord stond al overal in dezelfde bestanden:
`FairCadence`, `FairWeek`, `fairWeekLabel`). Twee losstaande, echte bugs gevonden tijdens het
hernoemen: een `import()` met een relatief pad in `scripts/demo/seed-demo-client.ts` gebruikte nog
het oude pad (zou pas bij uitvoering gefaald zijn, niet bij tsc) en `scripts/check-hygiene.mjs`'s
`TOEGESTANE_WEZEN`-allowlist verwees nog naar de oude bestandsnamen (zou de hygiënepoort ten
onrechte hebben laten falen). Beide gefixt vóórdat de poorten opnieuw draaiden.

**3. De opgeslagen eigenaarsrol: `LEGACY_OWNER_TEAM` geleegd, met een echte, live database-
afhankelijkheid.** Deze constante in `lib/branding/brand.ts` hield elke historische productnaam
aan zodat 38 bestaande `sprint_items`-rijen (geteld 3 augustus 2026) bij het lezen als teamtaak
bleven tellen. De lijst is nu leeg — geen naam van een externe partij staat nog in de broncode.
`scripts/migrations/097_owner_role_normalize.sql` (nieuw, genummerd, idempotent) zet de kolom zelf
om naar de rol ("Bureau") — **uitgevoerd tegen productie op 17 augustus 2026** via de Supabase
Management API (credentials door de eigenaar zelf aangeleverd, met expliciete instructie ze deze
sessie te onthouden tot hij zegt "vergeet ze"). Geverifieerd: alle 38 rijen tonen nu "Bureau", geen
enkele rij met een oude naam meer. Het oude, ongenummerde
`scripts/rename-owner-to-rai.sql` (STATUS: UITGEVOERD 28 juli 2026, bevatte de naam in zijn
bestandsnaam) is verwijderd; zijn geschiedenis staat nu alleen nog hier.
`lib/branding/__brand_test.ts`'s zelftest ("geen losse vermelding meer") controleerde tot nu toe
via `LEGACY_OWNER_TEAM` zelf — een lege lijst had die controle stilzwijgend uitgeschakeld, precies
het soort test-die-niets-meer-test waar de hygiënepoort op let. Losgekoppeld: de test heeft nu zijn
eigen, vaste lijst verboden namen, onafhankelijk van wat LEGACY_OWNER_TEAM bevat.

**4. Tientallen kleinere referenties**, gevonden via herhaalde brede greps tot er niets meer over
was: een letterlijk zichtbare "RAI-template" in de audit-UI (`second-opinion-view.tsx`), een
tweede demo-klantnaam met de echte locatienaam (`lib/feed/owners-mock.ts`, naast de al in 17.9
gefixte `lib/clients.ts`), en tientallen commentaren in `lib/auth/roles.ts`,
`lib/branding/theme.ts`, `lib/security/sanitize-llm-payload.ts`,
`lib/analysis/search-term-guardrails.ts`, `components/dashboard/event-settings.tsx`,
`lib/events/account-event-analysis.ts`, `app/globals.css`, en de PDF-renderers
(`rmLogoUrl`/`rmLogoDataUri` → `brandLogoUrl`/`brandLogoDataUri`, "RM logo" → "Brand logo") die de
oude namen als toelichting gebruikten. Overal generiek gemaakt ("beursklant", "beursorganisatie",
"standaardblauw", "standaard huisstijl") zonder betekenis te verliezen.

**Bewust nog niet aangepakt, met reden:**
- De `--rm-`/`text-rm-*`/`bg-rm-*`-naamgeving in `app/globals.css` en Tailwind-klassen: 112
  bestanden gebruiken deze twee-letterige prefix als kleurtoken (bijv. `text-rm-blue-ink`). Dit is
  een interne afkorting, geen herkenbare naam op zichzelf, en zit te diep verweven (CSS-variabelen
  + honderden losse klassenamen) om zonder een aparte, voorzichtige sessie te hernoemen zonder het
  risico op een visuele regressie over het hele dashboard. Gerapporteerd, niet gedaan.
- `lib/clients.ts`'s interne sleutel `id: "ranking-masters"` (de zichtbare `name` is al in 17.9
  gefixt naar "Beursgroep Amsterdam"): dezelfde categorie risico als punt 3 hierboven — een
  opgeslagen sleutel waar demodata mogelijk naar verwijst. Niet aangeraakt zonder een vergelijkbare,
  gecoördineerde migratie.
- `scripts/migrations/024_rai_events.sql` en de kolomnaam `client_settings.rai_events` die het
  toevoegt: een al toegepaste, genummerde migratie (bijgehouden op bestandsnaam in
  `schema_migrations`, dus niet zomaar te hernoemen) plus een echte, live productie-kolomnaam.
  Hernoemen vereist een gecoördineerde schema-migratie (ALTER TABLE ... RENAME COLUMN) plus een
  gelijktijdige code-wijziging op alle ~16 plekken die de kolom aanspreken — niet iets om zonder
  productietoegang en zonder overleg te doen. Genummerde, al toegepaste migraties (`024`, `035`)
  zijn sowieso nooit herschreven: net als git-geschiedenis zijn het onveranderlijke records van wat
  er al tegen productie is uitgevoerd.
- Git-geschiedenis: elke eerdere commit in deze branch bevat de oude namen nog letterlijk. Dat is
  met normale, niet-destructieve middelen niet op te lossen — alleen een volledige
  geschiedenis-herschrijving (force-push, breekt elke andere kloon) zou dat doen, en dat vereist
  aparte, expliciete toestemming.

### 17.11 De twee grootste openstaande punten uit 17.10 alsnog gedaan, dezelfde dag

**Migratie 097 uitgevoerd.** De eigenaar deelde de OpenRouter-sleutel en de Supabase Management-
credentials opnieuw, met de expliciete instructie ze deze sessie te blijven onthouden tot hij zegt
"vergeet ze" — een bewuste uitzondering op de standaard "vergeet secrets zodra ze niet meer nodig
zijn"-reflex. Met die credentials `scripts/migrations/097_owner_role_normalize.sql` rechtstreeks
tegen productie gedraaid via de Supabase Management API (`POST .../database/query`): eerst een
SELECT ter controle (bevestigde exact de 38 "RAI Amsterdam"-rijen uit 17.10), dan de UPDATE, dan
een tweede SELECT ter verificatie — alle 38 rijen tonen nu "Bureau". Geen tijdelijke
weergaveregressie meer.

**De `rm-`-CSS/Tailwind-naamgeving alsnog gedaan.** De eigenaar, direct na 17.10: *"de kleuren en
letters in de context van ranking masters moeten er ook uit."* Twee onderdelen, geen van beide een
visuele wijziging voor een echte gebruiker:

- De kleuren zelf (`#4f46e5`/`#f5960b`) zijn al sinds 16 augustus (sectie 13.2) de nieuwe, gekozen
  huisstijl — niet de oude Ranking Masters-tint (`#08288C`/`#F16B37`, die al verving is). Alleen de
  TOKENNAMEN (`--rm-*`, `text-rm-*`, `bg-rm-*`, ...) droegen de oude afkorting nog, verspreid over
  112 bestanden. Hernoemd naar `--brand-*`/`text-brand-*`/etc. — zelfde kleurwaarden, andere naam,
  dus geen enkel pixel verandert. Ook `lib/branding/brand-header-bar.tsx`'s illustratieve
  code-comment gecorrigeerd: die citeerde nog letterlijk de OUDE hex-waarden (`#08288C → #F16B37`)
  als voorbeeld van "het standaardpalet" — dat was al sinds 16 augustus feitelijk onjuist, nu
  vervangen door de echte huidige standaardkleuren.
- "Gilroy" (het commerciële lettertype in `--font-heading`) bleek bij nader inzien nooit
  daadwerkelijk te laden voor een echte bezoeker: de `@font-face`-regels hadden alleen
  `local()`-bronnen, geen gehost bestand — het rendert dus alleen bij een bezoeker die het toevallig
  zelf al geïnstalleerd heeft (typisch: de oorspronkelijke ontwerper op zijn eigen machine, nooit
  een echte site-bezoeker). `--font-heading` viel voor vrijwel iedereen al stil terug op "Ubuntu".
  Verwijderd: de twee `@font-face`-regels, "Gilroy" uit `--font-heading` en uit
  `lib/branding/theme.ts`'s `DEFAULT_THEME.headingFont`. Geen zichtbaar verschil voor een echte
  bezoeker, wel een minder unlicensed-fontverwijzing in de broncode. Bewust NIET aangeraakt:
  "Gilroy" als voorbeeldwaarde in de GreenTech-demo-brandguide en het invoerveld-placeholder in
  `branding-view.tsx` — dat is een klant die zelf voor dit lettertype kiest in zijn eigen brand
  guide, niet een verwijzing naar de oude Ranking Masters-identiteit.

Onderweg nog een gemiste identifier gevonden en gefixt: `interface RaiEvent` (lokaal gedefinieerd
in zowel `event-settings.tsx` als `geo-clone-settings.tsx`, buiten de `lib/fair/`-module en dus
niet meegenomen door de eerdere identifier-rename) → `FairEvent`.

Van de vier punten die 17.10 bewust liet staan, resteren nu alleen de twee met een echte,
gecoördineerde database-afhankelijkheid (`lib/clients.ts`'s interne `id: "ranking-masters"` en de
kolomnaam `client_settings.rai_events`) en git-geschiedenis zelf.

## 17.12 De twee grootste openstaande punten: kanaaloverstijgende synthese + geo-clones als unieke eenheden

De eigenaar, direct na 17.11: *"tijd om dit op te pakken lijkt me"* (de synthese-stap) en, over
GreenTech's sub-accounts: *"voor nu mag je [ze] als 3 losse eenheden beschouwen (ik wil ze wel bij
elkaar krijgen in het totaal overzicht van greentech zelf) maar de afkortingen en aparte accounts
moeten als uniek gezien worden in deze analyses."* Beide gebouwd, getest, groen door de poorten.

### 17.12.1 Kanaaloverstijgende synthese

**Architectuur-onderzoek eerst.** Er bleek geen enkele plek te bestaan die "alle kanalen voor deze
klant deze cyclus zijn klaar" bijhoudt — de cron (`trigger-sops`, niet actief) en de handmatige
knoppen behandelen elk kanaal als een op zichzelf staande trigger. Nieuw gebouwd:

- `lib/analysis/cross-channel-synthesis.ts`: haalt per kanaal de al opgeslagen
  `structured_monthly_v2` op (dezelfde tabel/sectie als elke kanaalanalyse al schrijft), plus de
  bestaande deterministische `cross_channel_v1`-signalen. `readyForSynthesis()` eist dat ALLE
  beschikbare kanalen deze cyclus al klaar zijn — één ontbrekend kanaal betekent wachten, nooit een
  synthese over een deel van de kanalen die zich als compleet presenteert. `alreadySynthesized()`
  voorkomt een dubbele, kostbare call als meerdere kanalen dezelfde dag na elkaar afronden.
- De LLM-call loopt via de bestaande "reasoning"-laag (Grok 4.6) — precies het gebruik waarvoor die
  laag al bedoeld was ("redeneren over eerder werk, geen los datapunt"). De prompt eist expliciet
  ÉÉN samenhangend verhaal (niet drie kanalen na elkaar samengevat), benoemt tegenspraken tussen
  kanalen als die er zijn, en staat een actie alleen toe met een ECHT, aangeleverd kanaal als label
  — een verzonnen kanaal wordt bij het parsen weggefilterd, niet vertrouwd.
- Nieuwe route `app/api/analysis/cross-channel-synthesis` (GET voor de laatste synthese, POST om 'm
  te draaien) — dezelfde skip-als-409-stijl als de bestaande cross-channel-route.
- Orkestratie: zowel de handmatige knoppen (`sop-trigger-buttons.tsx`) als de cron
  (`trigger-sops/route.ts`) triggeren de synthese nu ná de deterministische cross-channel-call, bij
  elke afgeronde maandanalyse. De route zelf beslist of het al zover is (skip anders) — elk kanaal
  dat afrondt mag 'm dus altijd aanroepen, alleen het laatste kanaal doet daadwerkelijk de call.
- UI: een nieuwe kaart bovenaan `cross-channel-analyses.tsx`, boven de bestaande deterministische
  sub-analyses.
- Getest zonder een echte LLM-call nodig te hebben: `runCrossChannelSynthesis` accepteert een
  injecteerbare `callFn` (zelfde patroon als `callRouted`/`callLayer` al hadden), dus zowel de
  skip-paden als het volledige succespad zijn gedekt met een gemockte call.

### 17.12.2 Geo-clones als unieke eenheden, met een accounttotaal ernaast

**Bevinding, tegen de code gecontroleerd:** geen enkele plek in `app/api/analysis/monthly/route.ts`
kende `lib/fair/geo-clone-catalog.ts` — campagnedata van een account met meerdere geo-clones (zoals
GreenTech Amsterdam/Americas/North America) werd stilzwijgend geblend tot één accounttotaal, zonder
dat de LLM ooit wist dat het om aparte sub-accounts ging.

- `lib/fair/geo-clone-aggregate.ts`: nieuwe `aggregateAllGeoClones(rows, catalog?)` bovenop de
  al-bestaande, ongewijzigde `aggregateCampaignMonthlyByGeoClone()`. Levert alle drie tegelijk: een
  losse `GeoCloneSummary` per gevonden geo-clone (`perGeoClone`), campagnes die geen enkele
  afkorting matchen apart (`unmatched`, nooit stilzwijgend meegeteld — dezelfde regel als de
  catalogus zelf al had), en het accounttotaal (`total`, gewoon alle rijen samen) — precies de twee
  dingen die de eigenaar allebei wilde, naast elkaar in plaats van een keuze ertussen.
- `lib/analysis/geo-clone-context.ts`: nieuw promptblok, zelfde rol en vorm als
  cross-channel-context.ts/god-view-context.ts. Haalt de laatste 3 maanden campagnedata op, en bij
  GEEN geo-clone-afkortingen in de campagnenamen (verreweg de meeste klanten) — `available: false`,
  `promptContext: ""`, nul wijziging. Bij wél geo-clones: elk sub-account met naam, afkorting en
  kerncijfers, het accounttotaal ernaast, en een expliciete instructie om sub-accounts nooit te
  mengen maar wel te vergelijken.
- Gewired in Google's stap 13 (Hypotheses & Sprintplanning), zelfde injectiepunt als de
  cross-channel- en God View-context. Alleen Google: `ads_campaign_monthly` is de tabel met
  campagnenamen waar de geo-clone-afkortingen in staan; Meta/LinkedIn hebben vandaag geen
  equivalente, geo-clone-getagde databron.
- Bewust NIET gedaan: GreenTech fysiek opsplitsen in drie aparte `client_id`/accounts-rijen. De
  eigenaar bevestigde expliciet dat de bestaande geo-clone-dimensie (campagnenaam-afkorting) de
  juiste laag is, niet een structurele accountsplitsing — minder ingrijpend, en de sub-accounts
  blijven zo automatisch "bij elkaar in het totaaloverzicht van GreenTech zelf".

### 17.13 Live testrun tegen productie: geo-clones bevestigd werkend, één echte bug gevonden en gefixt

Op verzoek van de eigenaar ("absoluut") getest tegen echte productie-infrastructuur
(demo-greentech), zelfde patroon als de eerdere live test (17.1-17.8): lokale server tegen de
echte Supabase/OpenRouter-credentials.

**Geo-clone-segmentatie: bevestigd werkend, met bewijs in de ruwe output.** Stap 13 van Google's
monthly-analyse citeerde letterlijk: *"Sub-account GRN (3 maanden: €2.700, 24 conversies, CPA
€112,50) draagt de Display-lekkage; GRT (€20.400, 130 conversies, CPA €156,92) draagt de gekapte
Search-winnaar. Overig blijft de goedkoopste pocket (CPA €27,66) en mag niet worden weggemiddeld."*
Die laatste zin is vrijwel een citaat uit de instructie in `geo-clone-context.ts`. Sub-accounts
worden dus daadwerkelijk als unieke eenheden behandeld, niet blind geblend.

**Een echte, bestaande bug (niet van vandaag) opnieuw tegengekomen.** Google's eerste run
blokkeerde op de kwaliteitspoort: stap 7 beweerde "deterministic" bewijsniveau op een zoekterm-
bevinding terwijl het narratief zei dat keyword-databeschikbaarheid ontbrak — zelfde bugklasse als
17.4, nu op een andere bevinding. De repair-poging (17.4's fix) triggerde wel, maar loste het niet
op. Nagekeken of dit een dataprobleem was (`ads_search_terms_wasteful` had wel degelijk 5 echte
rijen voor deze klant) — dus geen ontbrekende testdata, een echte modelinconsistentie die de poort
terecht ving. Tweede poging: quality gate `passed: true`, geen invalid steps. Dit bevestigt dat de
17.4-repair de faalkans verkleint maar geen garantie is — verwacht, niet een nieuwe regressie.

**Cross-channel-synthese: sterke inhoud, één echte parseerbug gevonden en gefixt.** De eerste
synthese-run leverde een oprecht gesynthetiseerd verhaal op (Google's slechtste klik→conversie
tegenover LinkedIn's beste, tegen SEA's eigen wens voor meer budget in) met drie expliciet benoemde
tegenstrijdigheden — precies het "1 concrete goede output" dat gevraagd was. Maar
`synthesized_actions` kwam leeg terug terwijl de markdown wél drie acties toonde: het model schreef
de leesbare headerLabel ("SEA", "Meta Ads") in het `channel`-veld in plaats van de interne sleutel
("google_ads"), en de oude, strikte validatie zag dat als een verzonnen kanaal en filterde alles
weg. Gefixt in `cross-channel-synthesis.ts`: `parseSynthesisOutput` normaliseert nu elke headerLabel
(case-ongevoelig) terug naar zijn interne sleutel vóór de validatie, en de systeemprompt noemt nu
expliciet de verwachte sleutels i.p.v. alleen "een echt kanaal". Beide verdedigingslagen tegelijk —
prompt strakker én parser toleranter — in plaats van te vertrouwen op één van de twee.

**Herverificatie van de fix**: rechtstreeks tegen de al opgeslagen productiedata gedraaid (niet via
de route, die `analysisDate: today()` hardcodeert — de sessie liep inmiddels over middernacht heen,
dus de automatische poort weigerde terecht een synthese op niet-matchende datums; zelf bewijs dat
die datumcontrole werkt). Resultaat: alle drie `synthesized_actions` kwamen correct terug met de
juiste interne kanaalsleutels, identiek aan de markdown. Nieuwe test toegevoegd
(`__cross_channel_synthesis_test.ts`) die exact dit scenario dekt, zodat de bug niet terugkomt.

**Niet getest vandaag**: de kanaaloverstijgende synthese mét God View- of cross-account/portfolio-
signalen erbij — die twee blijven losstaande mechanismen, niet meegenomen in deze synthese-stap
(zie de vraag/het antwoord hierover, 17 augustus).

### 17.14 De echte oorzaak van de stap-7-terugkerende fout gevonden en gefixt

De eigenaar: *"moeten we dit voor eens en altijd fixen en daarna door naar cross account?"* Bleek
geen vage modelgril maar een concreet te herleiden scoping-bug.

**De oorzaak.** `lib/analysis/data-availability.ts`'s `checkStepDataAvailability()` kende stap 7
maar twee databronnen: "Keyword data" (`ads_keyword_performance_monthly`) en "Product data". De
bevinding die in 17.13 (en eerder, 17.4) telkens de kwaliteitspoort blokkeerde komt uit een
**derde, aparte** tabel: `ads_search_terms_wasteful`. Voor demo-greentech is die derde tabel wél
gevuld (5 echte rijen), maar de eerste twee niet. Het model zei dus terecht "Keyword Performance:
data niet beschikbaar" en citeerde er terecht een zoekterm-bevinding naast uit de wél-beschikbare
bron — maar de validator zag alleen `dimensions.every(d => !d.available)` (beide bekende bronnen
leeg) en verklaarde daarmee de HELE stap "geen data", wat elke bevinding erin diskwalificeerde,
inclusief een die prima onderbouwd was. Geen hallucinatie-detectie die faalde: een blinde vlek in
wélke bronnen de validator van stap 7 kende.

**De fix.** `AvailabilityInput` kreeg een derde veld, `searchTermData`, en stap 7's
dimensielijst een derde `dimension("Search term waste data", opts.searchTermData)`. Zodra
minstens één van de drie bronnen data heeft, is `allUnavailable` niet meer waar en blijft de
diskwalificatie-cascade uit — geen aparte scope-classificatie per bevinding nodig, de simpelste
correcte fix. Twee aanroepplekken gefixt: `app/api/analysis/monthly/route.ts`'s directe pad én
`lib/analysis/monthly-prepared-context.ts`'s cache-opbouwpad (`preparedContext`) — de tweede werd
bijna gemist; zonder die zou een klant die via de prepared-context-cache draait de oude bug
gewoon behouden. Nieuwe test (`__data_availability_test.ts`) dekt: de precieze
demo-greentech-situatie (search-termdata wél, keyword/product niet → niet meer allUnavailable),
de echt-lege situatie (blijft terecht allUnavailable), en dat stap 5/6 ongemoeid blijven.
Geverifieerd tegen de daadwerkelijk vastgelegde narratieftekst uit de 17.13-testrun dat de
resterende regex-route (`/geen data beschikbaar|niet uitvoerbaar/i`) niet alsnog zou triggeren.

**Volgende stap, met deze afgerond**: cross-account.

### 17.15 Portfolio-synthese: dezelfde synthese-stap, nu tussen klanten van hetzelfde bureau

De eigenaar koos expliciet voor "portfolio-synthese (zoals cross-channel, maar tussen klanten)"
boven het alternatief (de bestaande Macro-portfoliogating alleen verstevigen).

**Nieuwe tabel, bewust niet client_id hergebruikt.** `sop_analysis_output.client_id` is
`not null`; een portfolio-synthese gaat over meerdere klanten tegelijk en heeft geen eigen
client_id. Nieuwe, kleine tabel `agency_analysis_output` (migratie
`098_agency_analysis_output.sql`, **live gedraaid tegen productie** met dezelfde
Management-API-credentials als migratie 097), agency_id als sleutel i.p.v. client_id. RLS bewust
nog niet aangezet — exact dezelfde, al getrackte status als `sop_analysis_output` zelf (zie
065_rls_sop_intelligence.sql's eigen "NIET UITGEVOERD"-notitie); geen nieuw gat, hetzelfde gat.

**Architectuur, tegen de code gecontroleerd vóór het bouwen.** `lib/macro/aggregate.ts` (de
bestaande portfolio-aggregatie) telt alleen ruwe metrics op — geen enkele agency-brede opslag van
"de eindconclusie per klant" bestond al. De tier-gate bestaat wél al en is echt: Macro/Agency God
View zit al achter `heeftTenminste(licentie, "growth")`
(`app/api/platform/agency-macrotrends/route.ts`) — hergebruikt, geen nieuwe gate verzonnen. Een
"welke klanten horen in de portfolio"-lijst-helper bestond niet (alleen een COUNT,
`telAccountsMetSops`); `lijstAccountsMetSops` toegevoegd in `lib/tenancy/sop-dekking.ts` als het
lijst-equivalent, dezelfde regel (agency_id + sops_enabled=true) hergebruikt in plaats van een
tweede definitie.

**Waarom geen exacte-datum-gate (bewust anders dan cross-channel-synthesis.ts).**
Cross-channel-synthese eist dat alle kanalen van ÉÉN klant dezelfde analysis_date dragen — logisch
want ze worden na elkaar in dezelfde sessie getriggerd. Klanten van een bureau draaien elk op hun
eigen cadans; een exacte-dag-match over een hele portfolio zou vrijwel nooit halen. In plaats
daarvan een VERSHEIDSVENSTER van 35 dagen per klant, met de eigen analysis_date altijd expliciet
in de prompt (zelfde "kan van eerdere cyclus zijn"-discipline als cross-channel-context.ts).

**Per klant het beste beschikbare eindverhaal, niet de ruwe kanaaldata.** Voor een klant met 2+
kanalen: zijn eigen `cross_channel_synthesis_v1` (al samengevoegd). Voor een klant met 1 kanaal
(geen cross-channel-synthese mogelijk, dat vergt 2+): het meest recente kanaal se
`structured_monthly_v2.final_sop`. Geen k-anonimiteit nodig — anders dan God View (cross-agency)
blijft dit binnen één bureau over zijn EIGEN klanten; er is niets te anonimiseren dat de synthese
niet ook los al zou tonen.

**Dezelfde les uit 17.13 direct toegepast.** `parsePortfolioSynthesisOutput` normaliseert
`clientId` op zowel de echte id als de klantnaam (een model dat de leesbare naam teruggeeft die
het zelf net las, is geen hallucinatie) — de label/sleutel-bug uit de cross-channel-synthese-live-
test is hier dus vóór de eerste live run al voorkomen, niet er weer ingebouwd.

**UI**: nieuwe `PortfolioSynthesisCard` bovenaan `components/terminal/agency-god-view.tsx` (de
bestaande Agency God View-pagina, exacte tegenhanger van hoe `SynthesisCard` bovenaan
`cross-channel-analyses.tsx` staat) — headline, narratief, terugkerende patronen, uitschieters, en
per-klant (of "hele portfolio") gelabelde acties.

**Niet getest tegen productie vandaag** (in tegenstelling tot cross-channel-synthese in 17.13):
geen live agency met 2+ klanten en verse eindverhalen voorhanden binnen deze sessie om tegen te
draaien. Unit-getest (`__portfolio_synthesis_test.ts`, 31 assertions): voorkeur voor cross-
channel-synthese boven los kanaal, terugval-pad, versheidsvenster-gating, naam/id-normalisatie,
skip-paden, en het volledige succespad met een gemockte LLM-call.

### 17.16 Alsnog live getest — met echte, oude portfoliodata, zoals de eigenaar voorstelde

De eigenaar wees de "geen geschikte data" conclusie af: *"niet zo simpel af doen als kan niet.
graag out of the box mee denken. dus of met oude data wat oke is."* Terecht: het echte bureau
"Ranking Masters" (agency_id `04189c5d-...`, 70 accounts) had allang bruikbare, oude
`structured_monthly_v2`-data staan — nooit gecontroleerd voordat "geen data" werd geconcludeerd.

**Opzet.** Drie echte klanten met de meeste historie (Broedservice, Fit-fysiotherapie, Minismus,
elk 2-4 afgeronde Google-analyses, laatste rond 16-17 april 2026) rechtstreeks opgehaald —
zonder het versheidsvenster te omzeilen in de productiecode zelf (dat blijft een terechte regel),
maar door voor deze test buiten de gate om de rijen op te halen en vanaf daar de ECHTE,
ongewijzigde functies aan te roepen: `buildPortfolioSynthesisPrompt`, de echte reasoning-laag-call
(Grok 4.6), `parsePortfolioSynthesisOutput`.

**Resultaat: sterk, genuine cross-account-inzicht.** Drie totaal verschillende problemen (Broedservice:
budgetplafond houdt bewezen vraag tegen; Minismus: Duitsland trekt budget bij een efficiency van
0,54 zonder rendement; Fit-fysiotherapie: hoge CTR maar ingestorte CVR op een creative) werden
samengevoegd tot één niet-voor-de-hand-liggend patroon: alle drie krijgen hetzelfde "niet schalen
tot de KPI herstelt"-herstelrecept, terwijl het onderliggende probleem per klant tegenovergesteld
is (te weinig budget vs. te veel budget zonder rendement vs. een conversieprobleem). De synthese
stelde zelf een triage voor (vraag>budget / budget-zonder-rendement / verkeer-zonder-conversie) en
gaf 5 acties: 2 bureau-brede ("portfolio"), 3 per klant — geen enkele verzonnen clientId, de
naam/id-normalisatie uit 17.15 werkte meteen goed (het model gaf zelfs consequent de echte
clientId's terug, niet de namen, dus die normalisatie-tak werd dit keer niet eens nodig).

**Opgeslagen als echt, inspecteerbaar record**: rechtstreeks in `agency_analysis_output` voor de
echte Ranking Masters-agency (analysis_date 2026-04-17, matchend met de brondata), niet alleen in
een testlog. Te bekijken via de bestaande GET-route/UI-kaart door iemand met Growth+ toegang tot
dat bureau. Tijdelijke scripts (`scripts/_livetest_*.ts`) na afloop verwijderd — geen wijziging aan
productiecode nodig, dit bewees alleen dat de al-geschreven code werkt.

**Les**: "geen geschikte data" was een te snelle conclusie. Bij twijfel eerst de database
bevragen (agencies/accounts/sop_analysis_output) voordat een testbeperking als blokkade wordt
gemeld.

### 17.17 Bedrijfsmodel-bewustzijn: de 17.16-testselectie was zelf het probleem

De testklanten in 17.16 (Broedservice, Minismus, Fit-fysiotherapie) mengden zonder dat de code of
ikzelf dat wist e-commerce met lead-gen. De eigenaar corrigeerde dit met echte kennis: *"Minismus
en broedserveicd zijn ecom, fit fysio is een lead gen. kijk naar mpc en mobiliteitexpert voor meer
ecom. bruidsmode is lead gen. alles met goedeinnovatie is ecom, maar heeft tracking issues gehad."*
Dat is geen losse testfout — een e-commerce-klant en een lead-gen-klant hebben structureel andere
CVR-normen en KPI's; een portfolio-synthese die budget-/CPA-/CVR-patronen tussen die twee zonder
onderscheid vergelijkt trekt een misleidende conclusie, ook als de trend toevallig hetzelfde lijkt.

**Databaseonderzoek eerst.** `bedrijfsmodel` (b2b/b2c) en `ecommerce vs. lead-gen` zijn twee
verschillende assen — er bestaat geen schoon "ecom/leadgen"-veld in `client_settings`. Het
dichtstbijzijnde gestructureerde signaal is `niche` (17-waarden legacy-sector-enum via
`uitOudeSector()` in `lib/benchmark/segment.ts`), en die bleek voor de meeste echte klanten
(Broedservice, Mobiliteitexpert, MPC-UK, GoedeInnovaties-subklanten) leeg te staan — alleen
Bruidsmode Haarlem, Fit-fysiotherapie en Minismus hadden gedeeltelijke data. Automatisch filteren
op business-model is dus onbetrouwbaar zolang die data grotendeels ontbreekt; de robuuste fix is
promptniveau-bewustzijn, niet stille auto-filtering die op lege data zou instorten.

**Gebouwd in het product, niet alleen in de test.** `ClientSummary` kreeg twee nieuwe, verplichte
velden (`bedrijfsmodel: Bedrijfsmodel | null`, `niche: string | null`). `fetchPortfolioSummaries`
haalt ze nu in één gebundelde query op uit `client_settings` (i.p.v. per klant een extra query) en
geeft ze door aan `fetchClientSummary`. `buildPortfolioSynthesisPrompt` toont per klant expliciet
"Bedrijfsmodel: ... (niche)" of "onbekend", en de systeemprompt kreeg een expliciete regel: budget-
/CPA-/CVR-vergelijkingen alleen rechtstreeks tussen klanten met hetzelfde of vergelijkbaar
bedrijfsmodel; bij onbekend bedrijfsmodel moet de onzekerheid benoemd worden in plaats van
stilzwijgend gelijk behandeld.

**Herhaalde live-test, nu bedrijfsmodel-zuiver.** Vier bevestigde e-commerce-klanten van hetzelfde
bureau (Broedservice, Minismus, MPC-UK, Mobiliteitexpert) — zelfde aanpak als 17.16 (echte,
ongewijzigde functies, buiten het versheidsvenster om de rijen zelf opgehaald). Resultaat was
merkbaar scherper dan de gemengde 17.16-run: een schone tweekamp-opsplitsing met bijna identieke
cijfers tussen twee van de vier klanten (~23% gemiste vraag bij zowel Broedservice als MPC-UK),
in plaats van drie losstaande, niet onderling vergelijkbare verhalen. Niet opgeslagen als
productierecord (test met los script, niet via de POST-route/echte agency_id) — bevestigt alleen
dat een homogene groep een scherpere synthese oplevert, wat de aanleiding was voor deze fix.

**Testfixtures bijgewerkt**: `__portfolio_synthesis_test.ts`'s `ClientSummary`-fixtures kregen de
nieuwe verplichte velden; nieuwe assertions bevestigen dat de systeemprompt de
bedrijfsmodel-waarschuwing bevat en dat de userMessage het bedrijfsmodel (of "onbekend") per klant
toont. `npx tsc --noEmit` schoon, alle 34 assertions slagen (was 31; 3 nieuwe checks toegevoegd).

**Echte data ingevuld voor 7 klanten (18 augustus), rechtstreeks in `client_settings`, geen
codewijziging.** De eigenaar gaf de echte bedrijfsmodellen en niches voor de klanten die in 17.16
en hierboven getest zijn — precies het veld dat grotendeels leeg bleek te staan. Rechtstreeks
weggeschreven via een wegwerpscript met de service-role-key (niet via de Management-API dit keer,
gewoon een PostgREST-update — geen migratie nodig voor een databewerking):

| Klant | Bedrijfsmodel | Niche | Op basis van |
|---|---|---|---|
| Broedservice | b2c | `huisdieren` | broedmachines (geen exacte match in de vaste lijst, dichtstbijzijnde gekozen) |
| Minismus | b2c | `wonen` | badkamer-/huisgadgets (douchedeurafdichtingen, wc-rolhouders) |
| MPC - UK | b2c | `elektronica` | telefoonhoesjes |
| Mobiliteitexpert | b2c | `zorg_overig` | mobiliteitshulpmiddelen (rolstoelen, rollators, wc-verhogers) |
| GoedeInnovaties - Confidenceforal | b2c | `mode` | anti-zweet kleding |
| GoedeInnovaties - Zeemeerminnenfeest ("Ocean Queens") | b2c | `sport` | zeemeerminnenstaarten |
| GoedeInnovaties - Wobblez | b2c | `wonen` | ergonomische wiebelkrukken |

Geen van deze zeven had al een niche; twee (MPC-UK, Minismus) hadden via de oude `sector`-kolom al
`bedrijfsmodel: b2c` staan, de rest kreeg het nu pas. Dit zijn precies de klanten die de 17.16/17.17
live-tests gebruikten, dus de portfolio-synthese voor Ranking Masters ziet vanaf nu bij de
eerstvolgende run een echt bedrijfsmodel/niche in plaats van "onbekend" voor deze zeven.

### 17.18 Een echte eind-tot-eind-testrun legt een structurele stap-9-bug bloot, gefixed

De eigenaar vroeg om een volledige, echte testrun: verse 13-staps maandanalyses van vandaag (niet
de oude april-data via een omzeiling zoals 17.16), op de al bestaande, gesyncte data van 4 echte
klanten (Broedservice, Minismus, MPC-UK, Mobiliteitexpert), gevolgd door de echte
portfolio-synthese-functie erover heen — om te zien hoe goed de analyse werkelijk is.

**Twee blokkades vóór de eerste LLM-call, beide echte productieconfiguratie, geen testartefact.**

1. `sops_enabled` stond op `false` voor alle 4 klanten. `magSopDraaien()` (de gate die de route
   echt gebruikt) checkt alleen deze vlag, niet de licentie — dus aangezet voor deze 4 klanten.
2. De echte Ranking Masters-licentie is `basis`, en `SOP_DEKKING.basis = 0`. Dat is een aparte,
   los-van-`sops_enabled`-staande tier-check (`controleerDekking()`, gebruikt voor een banner elders,
   niet door `magSopDraaien()` zelf) — voor déze test dus geen blokkade, maar wel een eerlijke
   constatering: het echte bureau zit vandaag op een tier waar automatische SOP's per
   licentie-ontwerp niet bij horen.

**De HTTP-authenticatielaag van de portfolio-synthese-route bewust niet omzeild via een
werk-around, maar opgelost door het te benoemen.** `/api/analysis/portfolio-synthesis` checkt
`requireCapability` + Growth-tier in de routecode zelf, en daar is geen testsessie voor. In overleg
met de eigenaar gekozen: `runPortfolioSynthesis()` — exact dezelfde functie die de route zelf
aanroept — rechtstreeks aanroepen. De 13-staps maandanalyses zelf liepen wél via de echte
`/api/analysis/monthly`-route (die heeft geen routeniveau-auth, alleen `magSopDraaien()`), dus de
kernpijplijn is zo écht getest, alleen de dunne auth-wrapper van de synthese-route niet.

**Bevinding: 100% reproductie van een structurele bug, niet een LLM-hobbel.** Alle 4 klanten
faalden bij de eerste run op exact dezelfde plek — stap 9 ("Doelgroep- & Geosegmenten") — met exact
dezelfde foutklasse: `Evidence-level "deterministic" op finding "GB::ROAS" terwijl het narratief
aangeeft dat data niet beschikbaar is`. Root cause: stap 9 heet zo sinds een eerdere samenvoeging
(fase4) van oud-stap-9 (Audience) en oud-stap-11 (Geo) tot één LLM-call
(`lib/prompts/monthly-v2.ts`), maar `lib/analysis/data-availability.ts` kende stap 9 nog maar één
databron ("Audience data"). Audience-data ontbreekt bij vrijwel elke klant (heel gewoon); zodra dat
zo was, viel `allUnavailable` op `true` uit voor de HELE stap, ook al was er echte, bruikbare
geo-data — en dus werden de wél-echte, wél-deterministische geo-findings (GB/NL/DE/BE) afgekeurd.
Zelfde bugklasse als de stap-7-fix van 17 augustus (17.14): een stap met twee databronnen, een
check die er maar één van kende.

**Fix, tweeledig.** (1) De ontbrekende "Geo data"-dimensie (`opts.countryData`, dezelfde bron als
stap 11 al gebruikt) toegevoegd aan stap 9 in `data-availability.ts` — de daadwerkelijke oorzaak.
(2) Bijkomend, echt gat gevonden tijdens het natrekken: de `explicitlyUnavailableScopes`-regex in
`step-validator.ts` matchte nooit de exacte frase die de prompt zelf voorschrijft ("Niveau 1
(Audience): data niet beschikbaar.", niet "audience data niet beschikbaar"), en er bestond
helemaal geen "geo"-scope — dus een echt lege geo-scope kon niet worden onderscheiden van een echt
lege audience-scope. Beide regexen gecorrigeerd naar de echte promptfrasering, plus
`entity_type "country" → "geo"` toegevoegd. Nieuwe regressietests
(`__data_availability_test.ts`, `__step9_geo_availability_test.ts`) reproduceren zowel het
oorspronkelijke faalpad als de tegenproef (een écht lege geo-scope blokkeert een geo-finding nog
steeds terecht — de fix opent de poort niet blind).

**Eigen fout onderweg, meteen gevangen door de eigen hygiënepoort.** Bij het schrijven van de
regressietest zette ik zelf per ongeluk de letterlijke merknaam in testcommentaar
(`__data_availability_test.ts`) — precies het soort lek waar `__brand_test.ts` op let. De poort
faalde terecht, meteen gecorrigeerd naar een generieke omschrijving. Geen falen van de controle;
dit is exact waarom hij bestaat.

**Herhaald, ditmaal 4/4 geslaagd.** Met de fix: alle 4 klanten opnieuw gedraaid tegen dezelfde,
echte, ongewijzigde data — dit keer geen `qualityGate`-blokkade, `structured.saved: true` bij alle
vier.

### 17.19 De echte portfolio-synthese over 4 verse analyses: business-model-bewustzijn zichtbaar in de output

Met 4 geslaagde, verse maandanalyses (Broedservice, Minismus, MPC-UK, Mobiliteitexpert — alle vier
inmiddels bevestigd e-commerce, zie 17.17) de echte `runPortfolioSynthesis()` gedraaid voor het
echte Ranking Masters-bureau, opgeslagen in `agency_analysis_output`
(`analysis_date: 2026-08-18`, geverifieerd met een leesquery na afloop — geen aanname).

**De 17.17-fix is zichtbaar aan het werk in echte modeloutput, niet alleen in een test.** Zonder
dat er iets in de prompt naar gevraagd werd, schreef het model zelf: *"hun CPA- of ROAS-niveaus
zijn niet onderling vergelijkbaar"* (over Minismus vs. MPC-UK, andere niche) en *"geen cross-niche
CPA-vergelijking met elektronica, huisdieren of zorg"* — exact de waarschuwing die
`buildPortfolioSynthesisPrompt()` sinds 17.17 meegeeft. Dit is het eerste directe bewijs dat de
bedrijfsmodel-bewustzijn-fix niet alleen de teststructuur haalt, maar het daadwerkelijke gedrag
van het model beïnvloedt.

**Inhoudelijk een sterke, niet-triviale synthese.** Kernvinding: drie van de vier klanten
(Minismus/DE, MPC-UK/GB, Broedservice/PMAX) delen hetzelfde onderliggende mechanisme —
budget stroomt naar een "expansievlak" (land of PMAX) zonder rendementsmatch — terwijl
Mobiliteitexpert het tegenovergestelde probleem heeft (ondergefinancierd, 83,71% Lost IS bij een
€5-dagbudget). De synthese herkende dit als hetzelfde bureaubrede patroon in drie verschillende
vermommingen, stelde een concrete, herbruikbare poort voor ("verplichte geo-expansiepoort"), én
waarschuwde expliciet tegen het toepassen van dat recept op de uitzondering (Mobiliteitexpert) —
precies het soort onderscheid dat losse per-klant-analyses niet kunnen maken.

**Niet omzeild, wel eerlijk begrensd.** De 13-staps analyses liepen via de echte route op oude,
al-gesyncte data (géén live Google Ads-aanroep nodig, zie 17.19's aanleiding hierboven); de
synthese zelf via de echte, ongewijzigde `runPortfolioSynthesis()`-functie, alleen buiten de
HTTP-auth-wrapper om waar geen testsessie voor was (zie 17.18). Kernpijplijn dus volledig echt
getest; alleen de dunne routelaag niet.

### 17.20 GRT/GRA/GRN als 3 losse klanten: de sync-onafhankelijke testroute

De eigenaar accepteerde de aprilse sync-stilstand als permanent ("de sync gaat nooit gefixt
worden") en vroeg om vanaf nu op de demo/mock-data te testen in plaats van te wachten op een
sync-herstel: de geo-clones van de bestaande demo-klant (GRT/GRA/GRN, GreenTech Amsterdam/
Americas/North America) als 3 losse klanten door de volledige pijplijn — eigen SOP per klant,
daarna cross-account — met de aanname dat ze in dezelfde sector/niche zitten.

**GRT/GRA/GRN bestonden niet als aparte `client_id`'s.** Het zijn campagnenaam-prefixes binnen
één demo-klant (`demo-greentech`), gedetecteerd via `lib/fair/geo-clone-catalog.ts` — precies het
mechanisme dat `geo-clone-context.ts` (17.14) al gebruikt om ze BINNEN één klant-SOP apart te
houden. Voor 3 losse SOP's + een echte cross-account-synthese (die op `client_id` sleutelt) was dat
onvoldoende; er moesten 3 echte, aparte `client_id`'s komen.

**Eerst de bron ververst, niet de oude rijen hergebruikt.** `scripts/demo/seed-demo-client.ts`
bleek al te bestaan — een volwaardig, op "vandaag" verankerd seed-script voor `demo-greentech`,
per-detector ontworpen (S1–S13, zie het bestand zelf). Opnieuw gedraaid vóór het splitsen, zodat de
brondata voor GRT/GRA/GRN maximaal actueel is (vandaag, 18 augustus) in plaats van de dag-of-twee
oudere rijen die al in de database stonden — direct het "zo actueel mogelijk"-verzoek.

**Splitsing en de twee schrijflagen die dat blootlegde.** Een nieuw, wegwerpbaar script
(`_seed_geoclone_clients.ts`, verwijderd na afloop) maakte 3 `accounts`-rijen aan (bureau: "Demo",
licentie growth) met `client_settings.bedrijfsmodel: "b2b"` en `niche: "industrie"` voor alle drie
identiek — de expliciete "zelfde sector en niche"-aanname, niet gegokt. Campagnerijen gesplitst op
campagne-ID (GRT: Search NL + Performance Max; GRA: Search US; GRN: Search NA; de twee
niet-geo-gebonden campagnes "GreenTech | Brand" en "GreenTech | Display | Prospecting" bewust
buiten alle drie gehouden — die horen bij geen van de geo-clones specifiek). Twee schrijflagen
bleken nodig, ontdekt via een eerste mislukte poging:
1. `ads_campaign_monthly`/`ads_account_monthly` zijn views over `fact_core` (migratie 054, zie
   `lib/data-access/feitentabellen.ts`); schrijven moet naar `*_legacy`, en de projectie naar
   `fact_core` gebeurt via de RPC `refresh_fact_from_legacy(p_client_id)` — normaal door de sync
   zelf aangeroepen, hier expliciet per pseudo-klant gedraaid.
2. `checkDataFreshness()` (de preflight vóór elke analyse) eist ook `ads_account_weekly` en een
   `client_sync_status`-rij; zonder die twee gaf de echte route terecht "Geen Google Ads data",
   ook al stonden de campagnerijen er al. Beide alsnog gezaaid (weekrijen afgeleid uit de eigen
   maandrijen van elke pseudo-klant, niet uit iets anders).

**Resultaat: 3/3 geslaagd via de echte route, geen enkele workaround in de analysecode zelf** — de
twee ontbrekende stukken waren allebei echte, al bestaande vereisten van de pijplijn die de test
alsnog moest vervullen, niet iets dat omzeild is.

**De cross-account-synthese vond zelf het onderscheid dat de sectoraanname mogelijk maakte.**
`runPortfolioSynthesis()` (rechtstreeks aangeroepen, zelfde auth-beperking als 17.18/17.19) leverde
een scherpe, niet-triviale synthese: GRA en GRN bleken een IDENTIEKE meetfout te delen
(`conversions_value: 0` in de demo-brondata → ROAS 0,00x bij beide), terwijl GRT een heel ander,
wél diagnosticeerbaar probleem heeft (97% dagbudgetbenutting, 28% impression share verloren op
budget). Het model gebruikte de "zelfde sector"-aanname expliciet en correct: *"Alle drie de
klanten zijn B2B in industrie & productie, dus de vergelijking is inhoudelijk geldig"* — en
trok vervolgens zelf de scheidslijn niet langs sector (die was overal gelijk) maar langs
oorzaak (meting vs. vraag), inclusief een expliciete waarschuwing om Amsterdam niet in dezelfde
schaalstop mee te trekken als de twee Amerika-accounts.

**Volledig opgeruimd na afloop**, zelfde discipline als 5.5/17.16: alle 3 pseudo-`accounts`-rijen,
hun `client_settings`, alle campagne-/account-/weekrijen, `client_sync_status`,
`sop_analysis_output` én de bijbehorende `agency_analysis_output`-rij verwijderd. Geen spoor
achtergebleven; de brondata van `demo-greentech` zelf is ongemoeid (alleen ververst, niet
gesplitst — de geo-clone-context-detectie binnen die ene klant blijft ongewijzigd werken).

**Wat dit structureel oplevert**: een sync-onafhankelijke testroute voor de volledige pijplijn
(los SOP + cross-account) die niet wacht op een echte klantkoppeling. Het seed/split/projecteer/
opruim-patroon hierboven is een keer uitgevoerd, niet (nog) een herbruikbaar script — bij een
volgende testronde is het overwegen waard om dit als een echt, benoemd scriptpaar
(`scripts/demo/seed-geoclone-clients.ts` + teardown) vast te leggen in plaats van elke keer
opnieuw te schrijven en weer weg te gooien.

### 17.21 Decision Brief: een compacte export naast het volledige SOP-rapport, geen vervanging

De eigenaar kreeg via Gemini het voorstel om de bestaande synthese-formatter te VERVANGEN door
een nieuwe, gestroomlijnde systeemprompt die direct een compact 2-pagina beslisdocument voor
Head of PPC/specialisten oplevert. Voordat dat gebouwd werd: eerst gecontroleerd of dat voorstel
zelf klopt, en dat bleek niet zo te zijn.

**Waarom vervangen de verkeerde keuze was.** Elk veld dat het compacte format nodig heeft —
primary thread, root cause, de containment/validation/recovery/controlled-scale-indeling,
accept_if/reject_if — staat al structureel in `FinalSopSynthesis`/`OperatingDetailLayer`
(`lib/analysis/monthly-structured.ts`), de output die de bestaande pijplijn toch al produceert en
opslaat. Vervangen zou drie echte dingen kosten: (1) een nieuwe LLM-call voor iets dat al als
data bestaat, (2) de evidence traces en hypotheses-met-succescriteria die de leerlus voeden
(§3.3/§4) alleen behouden als iemand dat apart blijft opslaan, en (3) `cross-channel-synthesis.ts`
en `portfolio-synthesis.ts` breken, die zelf rechtstreeks uit `final_sop.primary_thread`/
`root_cause`/`recommendations` lezen.

**Gebouwd: een nieuwe, pure render-transformatie, geen nieuwe analysestap.**
`lib/analysis/decision-brief.ts` zet bestaande `final_sop`/`operating_detail`-data (en optioneel
een portfolio-synthese) deterministisch om naar precies het gevraagde format — geen LLM-call,
geen dataverlies aan de bron. Drie afleidingen die het waard zijn te noemen omdat ze een echt
veld hergebruiken in plaats van iets nieuws te verzinnen:
- **Fase** komt uit de `route` van de eerste (dus meest urgente) aanbeveling
  (validation→"Validatie", containment→"Beperking (rem)", enz.) — het dichtstbijzijnde bestaande
  structurele veld voor "in welke fase zit dit account".
- **Prioriteit** komt uit `qa_self_check.why_score_estimate`/`actionability_score_estimate`
  (al berekend door de bestaande pijplijn), gedrempeld naar Hoog/Midden/Laag — geen nieuwe scoring.
- **Beslisregel & Falsificatie** komt rechtstreeks uit de eerste hypothese in
  `operating_detail.hypotheses_and_next_month_proof` — die droeg `evaluation_window`/`accept_if`/
  `reject_if` al.

**Niet elk account heeft alle drie de sprint-actie-routes, en dat wordt eerlijk getoond.** Het
GRA/GRN-scenario uit 17.20 (geen "controlled scale" zolang de meting kapot is) is het echte,
terugkerende geval: `buildSprintActions()` laat zo'n ontbrekende route `null`, en de renderer
toont "Niet gedefinieerd" in plaats van een verzonnen actie. Een eigen test reproduceert dit
scenario expliciet.

**Woordlimiet (max 120 per sub-account) is een echt afgedwongen grens, geen toevallige.** Elk veld
kreeg een eigen woordbudget (som = 120), afgekapt op woordgrens met "…". Getest met opzettelijk
lange (40+ woorden per veld) brontekst — niet met toevallig korte testfixtures — zodat de test
ook echt bewijst dat de afkapping werkt.

**Een echte bug gevonden tijdens het eerste keer echt renderen, niet in een test met verzonnen
namen.** Campagnenamen als "GRT | Search | NL" bevatten letterlijke pipe-tekens; ongeëscaped in
een Markdown-tabelcel splitst dat de rij in extra kolommen en breekt de tabel. Gevonden door de
renderer tegen echte content uit de 17.20-testrun te draaien (een tijdelijk, achteraf verwijderd
script), niet door de code te lezen. Gefixed (`escapeTableCell()`) en vastgelegd in een
regressietest die exact deze naam gebruikt — de PDF-renderer was hier nooit gevoelig voor (echte
layout via @react-pdf/renderer, geen tekst-delimiters), alleen de Markdown-export.

**PDF-renderer volgt de bestaande conventie.** `lib/analysis/decision-brief-pdf-renderer.ts`
hergebruikt dezelfde bibliotheek en hetzelfde merkpalet als `sop-pdf-renderer.ts`
(`@react-pdf/renderer`, `React.createElement` in een `.ts`-bestand, geen JSX/`.tsx` — zelfde
conventie als de rest van de PDF-laag).

**Nieuwe route, geen wijziging aan bestaande.** `GET /api/analysis/decision-brief?client_ids=a,b,c
&agency_id=xxx&format=pdf|md` — leest dezelfde `structured_monthly_v2`/`portfolio_synthesis_v1`
die de bestaande routes ook al lezen, met dezelfde toegangscontrole
(`requireCapability("client:read")` + `canAccessClient` per klant, onbevoegde klanten vallen
stil weg in plaats van een verklappende 403). `/api/analysis/pdf` blijft ongewijzigd het
volledige rapport leveren; dit is een tweede, aparte exportoptie.

Getest (`__decision_brief_test.ts`, 32 assertions): woordlimiet-afkapping op opzettelijk lange
brontekst, route-mapping voor beide echte scenario's (GRT-met-controlled-scale,
GRA/GRN-zonder), prioriteit/fase-afleiding, geen verzonnen beslisregel zonder
`operating_detail`, portfolio-synthese aanwezig/afwezig, markdown-structuur, en de
pipe-escape-regressie. `npx tsc --noEmit` schoon, volledige `scripts/gates.sh` groen (294/294
tests, inclusief deze 32).

### 17.22 Decision Brief opgesplitst: klantdocument en bureaudocument mogen niet hetzelfde type delen

17.21's `DecisionBrief` combineerde Deel 1 (macro matrix + portfolio-synthese, over alle klanten)
en Deel 2 (per-klant diagnose/acties) in één document/type. De eigenaar liet dit opsplitsen in
twee strikt gescheiden functies: `generateClientDecisionBrief(clientId)` — precies 1 A4, veilig om
rechtstreeks met díe klant te delen — en `generateAgencyPortfolioBrief(agencyId)` —
bureaubreed overzicht voor Head of PPC/Agency Lead.

**Waarom een gedeeld type de verkeerde keuze was.** Niet alleen stijl: een gedeeld
`DecisionBrief`-type betekent dat een toekomstige wijziging aan het bureaudocument (bijv. een
extra veld met klantdetails in de macro matrix) per ongeluk in het klantdocument kan lekken, dat
juist NOOIT data van andere accounts mag tonen. Losse types (`ClientDecisionBrief`,
`AgencyPortfolioBrief`), losse markdown-/PDF-renderers, losse generate*-functies — elk met hun
eigen Supabase-fetch — maken die twee documenten structureel onafhankelijk in plaats van
toevallig gelijk.

**Anonimisering is echte redactie, geen parafrase.** "Injecteer portfolio-context uitsluitend
anoniem" (bijv. "Patroon wijst op een structureel tracking-sjabloonprobleem binnen gekoppelde
accounts") kon op twee manieren: een taalmodel de portfolio-tekst laten herschrijven (een tweede
LLM-call, en een parafrase kan alsnog een naam laten staan als het model niet perfect is), of
deterministisch elke bekende klantnaam/-id van het bureau vervangen door een neutrale term
voordat de tekst het klantdocument in gaat. Gekozen voor het laatste: `anonymizePatternText()`
kent de volledige klantroster van het bureau (nodig om uberhaupt te weten wát weg moet) en
vervangt exact die namen, langste eerst zodat "MPC - UK" niet half blijft staan doordat "MPC"
al elders geraakt is. Dat is verifieerbaar veilig; een parafrase is dat niet.

**Een relevantiebug gevonden en gefixed vóórdat hij live ging.** De eerste versie van
`buildPortfolioContext()` toonde een patroon aan een klant zodra het patroon een ANDER account
noemde — precies omgekeerd van de bedoeling. Een test die expliciet controleerde dat GRT (niet
genoemd in een GRA/GRN-patroon) géén portfolio-context te zien zou moeten krijgen, ving dit meteen
(`__decision_brief_test.ts`, "GRT zelf ziet geen portfolio-context"). Gefixed: een patroon wordt nu
alleen getoond als het aantoonbaar OVER dit account zelf gaat (eigen naam/id erin), niet zodra het
toevallig een ander account noemt.

**Getest, inclusief het scenario dat de eerdere bug had opgeleverd**: 43 assertions
(`__decision_brief_test.ts`) — woordlimiet-afkapping, beide route-scenario's, prioriteit/fase,
geen verzonnen beslisregel, de anonimiseringsketen end-to-end (een echte GRA/GRN-patroontekst,
bewezen dat "GRN"/"North America" nergens in het gerenderde klantdocument van GRA voorkomt, ook
niet in de uiteindelijke markdown-output), en dat het bureaudocument geen per-klant
Diagnose/Sprint-Acties-secties bevat. Visueel geverifieerd tegen overgetypte echte content uit de
17.20-testrun (twee PDF's, klant + bureau) vóór het committen. `npx tsc --noEmit` schoon,
volledige `scripts/gates.sh` groen.

**Routes**: `GET /api/analysis/decision-brief/client?client_id=...` (client:read + per-klant
scope-check, `requireClientAccess` — zelfde patroon als andere klant-specifieke routes) en
`GET /api/analysis/decision-brief/agency?agency_id=...` (client:read + eigen-bureau-check). De
oude, gecombineerde `/api/analysis/decision-brief`-route is vervangen, niet ernaast gehouden.

### 17.23 De anonimisering uit 17.22 alsnog verwijderd: cross-account binnen één bureau hoeft niet anoniem

Een vervolgvraag legde een verkeerde aanname in 17.22 bloot. Die sectie beschreef de
anonimisering in `ClientDecisionBrief` als iets dat "andere cross-account-features (God View,
benchmarks)" zouden moeten hergebruiken — te ruim gesteld. De echte regel, die al vastligt in
`portfolio-synthesis.ts` zelf sinds 17.15: **cross-account-analyse BINNEN één bureau hoeft niet
anoniem** (het bureau heeft al volledige inzage in zijn eigen klanten); **alleen God View en
eventuele toekomstige cross-BUREAU-features hebben k-anonimiteit nodig** (die combineren data van
meerdere, van elkaar onafhankelijke bureaus).

**De vervolgvraag die dit blootlegde**: gaat Document 1 (Client Decision Brief) letterlijk naar de
eindklant, of blijft het intern? Beantwoord: intern, naslagwerk voor de specialist. Reden,
eigen woorden van de eigenaar: de bestaande maandrapportage is al 100% voor de klant en verschijnt
in dezelfde week — soms dezelfde dag. Een los, extra klantexportformaat van de SOP-uitkomst zou
grotendeels dubbelop zijn. Bijkomend punt, zelf opgeworpen tijdens het gesprek: als er ooit wél een
rechtstreeks-naar-de-klant-variant komt, moet niet alleen de anonimisering terugkomen maar ook de
taal zelf herschreven worden — "Primary Thread"/"Containment"/"Accept if" is interne
decision-engine-terminologie, en dat hoort een klant net zo min te zien als de rest van "de echte
werking" (dezelfde regel als voor de website). Dat is bewust NIET nu gebouwd: een hypothetische
toekomstige klantvariant vraagt eigen eisen, en wordt pas gebouwd als een bureau er echt om vraagt.

**Gevolg voor de code**: `anonymizePatternText()` en `AgencyRosterEntry` volledig verwijderd uit
`lib/analysis/decision-brief.ts` — geen dode/ongebruikte anonimiseringscode achterlaten "voor
later". `buildPortfolioContext()` toont nu de patroontekst van het bureau ongewijzigd, met alleen
de relevantiefilter behouden (een patroon wordt alleen getoond als het aantoonbaar OVER dit
account gaat — dat filter bestaat om het document gefocust te houden, niet om te anonimiseren).
`generateClientDecisionBrief()` hoeft niet langer de volledige klantroster van het bureau op te
halen — één Supabase-round-trip minder.

Test bijgewerkt: het anonimiseringsbewijs is vervangen door een test die bevestigt dat de
patroontekst nu ongewijzigd (met échte klantnamen) doorkomt, met de relevantiefilter nog intact.
40 assertions (was 43 — de 3 puur-anonimiseringsspecifieke checks vervielen met de functie zelf).
`npx tsc --noEmit` schoon, volledige `scripts/gates.sh` groen.

### 17.24 Loop 5 gebouwd: de kalibratieberekening die migratie 091 al reserveerde

Op verzoek de leerlus als eerste prioriteit opgepakt. Eerst grondig uitgezocht wat er al stond
(zie het onderzoeksverslag in deze sessie) voordat er iets gebouwd werd — de bevindingen weken op
twee punten af van wat het masterplan zelf tot nu toe zei.

**Het echte beeld, preciezer dan de oude masterplan-tekst.** Loop 2 (aanbeveling → geaccepteerd →
uitgevoerd → gemeten → `agency_memory_event`) bleek al functioneel compleet:
`app/api/cron/evaluate-hypotheses/route.ts` reconstrueert baseline/measured-vensters, detecteert
uitvoering via `ads_change_history`, en schrijft correct events — maar staat níét in
`vercel.json`'s cron-schema (bewust, eerdere instructie van de eigenaar: geen nachtelijke
API-kosten, zelf willen testen). En `app/api/insights/trackrecord/route.ts` +
`components/terminal/trackrecord-view.tsx` blijken een volledig werkend, al-in-de-UI-gehangen
leesscherm — geen stub. De oude tekst "uitkomsten worden vastgelegd maar nergens teruggelezen"
klopte dus niet meer letterlijk: ze wórden teruggelezen, door een mens.

**Het echte gat zat elders**: niets — geen enkel bestand — leest `agency_memory_events` terug om
er zelf iets mee te doen. Het event-type `confidence_recalibrated` stond al gereserveerd in
migratie 091 met de eigen aantekening "dat vergt een kalibratieberekening die nog niet bestaat" —
nul schrijvers, nul lezers. Dát is Loop 5's daadwerkelijk ontbrekende stuk.

**Scope-beslissingen, met de eigenaar afgestemd voordat er gebouwd werd:**
- **Geen automatische cron** — expliciet: "zolang ctrl ppc in de testfase zit geen automatische
  crons want dan maak ik kosten op test data." De evaluator blijft handmatig triggerbaar, zoals hij
  al was. Dit is dus bewust NIET aangepakt, niet vergeten.
- **Kalibratie per bron, nooit gemengd** — expliciete eis van de eigenaar ("second opinions etc
  zijn eigen modules, hou daar rekening mee"). `source` (de 22 `ProposalSource`-waarden) is de
  enige vandaag bestaande structurele proxy voor "signaaltype" uit het masterplan.
- **Bijstelling, geen vervanging** — de aangeleverde `ice_confidence` van één voorstel blijft het
  vertrekpunt; de historische trefzekerheid van de bron als geheel mag dat hoogstens ±2 (op de
  1-10-schaal) bijsturen, begrensd op wat er al staat.

**`lib/learning/signal-calibration.ts`, nieuw, puur:**
- `computeSourceHitRates()`: leest `agency_memory_events` + `sprint_hypotheses.source` (via de FK,
  embedded-select), telt `hypothesis_outcome_met`/`hypothesis_outcome_missed` per bron op.
  Cross-bureau, zoals het masterplan voor loop 5 zelf voorschrijft — en dat is hier al veilig
  zonder anonimisering nodig, want een geaggregeerd percentage per bron abstraheert vanzelf al
  weg van individuele klantdata.
- `calibrateConfidence()`: bij minder dan 5 uitkomsten voor een bron: geen effect (te weinig
  bewijs). Bij exact 50% trefzekerheid: geen effect (geen voorspellende waarde boven kansniveau).
  Anders een lineaire bijstelling tot maximaal ±2, die pas bij 20+ uitkomsten voor 100% meeweegt.

**Gewired op de ENE echte schrijfplek voor alle 22 bronnen**: `saveProposalsReplacingPending()`
in `lib/second-opinion/findings-to-hypotheses.ts` (al zo geconsolideerd sinds SI6/SI7, zie de
code-comments daar) past nu de kalibratie toe vlak vóór de insert, herberekent `ice_total`, en
schrijft een `confidence_recalibrated`-memory-event (met bron, oude en nieuwe waarde) naast het
bestaande `hypothesis_proposed`-event — alleen als er ook echt iets is bijgesteld, geen ruis bij
elke run. De detail-tekst en de oude/nieuwe waarden landen ook in `metadata` op de rij zelf
(migratie 088's generieke jsonb-kolom, gemerged, niet overschreven — een bestaande
`master_synthesis`-metadata-sleutel op dezelfde rij blijft intact), zodat de UI het kan tonen
zonder een extra join met `agency_memory_events`.

**Zichtbaar gemaakt**: `components/insights/proposal-queue.tsx` toont een klein "confidence
bijgesteld"-label met de reden in een tooltip, wanneer van toepassing — puur uit `metadata`, geen
nieuwe databronnen nodig in het scherm dat al bestond.

**Getest**: 16 assertions op de pure kalibratieberekening (`__signal_calibration_test.ts`,
inclusief de neutrale 50%-grens, de begrenzing op 1 en 10, en dat verschillende bronnen nooit
gemengd worden) + 14 op de daadwerkelijke wiring in `saveProposalsReplacingPending`
(`__save_proposals_calibration_test.ts`, met een gemockte Supabase: de confidence wordt echt
aangepast, het event verschijnt alleen bij een echte bijstelling, bestaande metadata blijft
intact, en twee bronnen in dezelfde batch worden onafhankelijk beoordeeld). `npx tsc --noEmit`
schoon, volledige `scripts/gates.sh` groen.

**Wat dit niet doet, bewust**: geen drempel in decision-gating aangepast, geen prompt aangepast,
geen automatische cron toegevoegd. Dit is de kalibratieberekening zelf en de plek waar hij
toegepast wordt op nieuwe voorstellen — het eerste, kleinste, veiligste stuk van loop 5, niet de
hele lus in één keer.

### 17.25 Cross-channel-synthese daadwerkelijk aan de maandanalyse gekoppeld

De eigenaar vroeg naar de status van monthly / cross-channel / cross-account / God View, en wees
er scherp op dat cross-channel-synthese amper getest was — met de eis: "elke maand analyse moet
cross channel pakken als cross channel mogelijk is."

**Grondoorzaak**: `runCrossChannelSynthesis()` (masterplan 17.12) bestond en werkte, maar was
alleen bereikbaar via een losse, handmatig aan te roepen route
(`/api/analysis/cross-channel-synthesis`). Niets in `app/api/analysis/monthly/route.ts` — waar de
drie kanalen (Google inline, `runMetaMonthlyAnalysis()`, `runLinkedinMonthlyAnalysis()`) hun
maandanalyse afronden — riep die functie ooit aan. Cross-channel-synthese gebeurde dus alleen als
iemand er expliciet aan dacht een tweede, aparte aanroep te doen — vandaar dat hij in de praktijk
zelden liep, ook wanneer alle kanalen van een klant allang klaar waren.

**Fix**: nieuw bestand `lib/analysis/auto-cross-channel-trigger.ts` met
`triggerCrossChannelSynthesisIfReady(supabase, clientId)`, aangeroepen vanaf alle drie de
plekken waar een kanaal zijn maandanalyse succesvol afrondt. Geen nieuwe voorwaarde toegevoegd —
`runCrossChannelSynthesis()` controleert zelf al, goedkoop en vóór elke LLM-call: minder dan 2
gekoppelde kanalen, al gesynthetiseerd vandaag, of nog niet alle kanalen deze cyclus klaar. Welk
kanaal toevallig als laatste afrondt, is degene bij wie de synthese echt gebeurt; de eerdere
kanalen krijgen een goedkope skip. Faalt zacht met eigen try/catch en logging — een mislukte of
overgeslagen synthese mag de hoofdanalyse van het kanaal nooit blokkeren of laten falen.

**Tier-gating, ter verduidelijking bij dezelfde vraag**: cross-channel-synthese loopt mee zodra
technisch mogelijk, ongeacht licentie — dat is de resource die deze fix nu overal aanzet.
Cross-account (portfolio-synthese, al gated op Growth+, masterplan eerder in de sessie) en God
View komen er pas bij op een betaald/hoger niveau. Deze fix raakt alleen de gratis-beschikbare
cross-channel-laag.

**Getest**: `lib/analysis/__auto_cross_channel_trigger_test.ts`, 3 assertions — geen enkele
databaseaanroep zonder API-sleutel (bewezen met een mock die hard faalt als `.from()` toch wordt
aangeroepen), geen exception bij het normale skip-pad (minder dan 2 kanalen), en geen exception
bij een gesimuleerde databasefout in `laadBeschikbareKanalen` — precies het scenario waar de
wrapper voor bestaat. `npx tsc --noEmit` schoon, volledige `scripts/gates.sh` groen.

**Wat dit niet doet**: geen wijziging aan `runCrossChannelSynthesis()` zelf, geen nieuwe
readiness-logica — die bestond al en wordt nu alleen daadwerkelijk bereikt.

### 17.26 Weekly en biweekly live getest: drie structurele bugs gevonden en gefixt

De eigenaar eiste dat weekly en biweekly net zo grondig live getest worden als monthly eerder
deze sessie ("weekly en bi weekly moeten absoluut getest worden"). Getest tegen `demo-greentech`
(enige klant met verse data op alle drie de kanalen) via de echte routes
(`/api/analysis/weekly`, `/api/analysis/biweekly`), niet gemockt. Drie echte bugs gevonden,
alledrie meteen gefixt en opnieuw live geverifieerd — niet slechts gerapporteerd.

**Bug 1 — een leeg dimension-availability-profiel werd gelezen als "alles ontbreekt".**
De allereerste weekly-run tegen demo-greentech kwam terug met alle drie de secties op "Niet
beschikbaar — analyseer NIET", ook al was de aangeleverde data in dezelfde prompt compleet en
vers. Oorzaak: `ads_dimension_availability` had nul rijen voor demo-greentech (die tabel wordt
gevuld door de echte Google Ads-sync-orchestrator, en demo-accounts lopen daar nooit doorheen),
en `buildAvailabilitySummary()` in `lib/analysis/dimension-availability.ts` las "nul rijen" als
"elke dimensie is expliciet gecontroleerd en ontbreekt" in plaats van "onbekend". Dat is precies
het omgekeerde van de eigen, net ernaast gedocumenteerde filosofie in `enrichment.ts`
("ontbrekende laag ≠ niets te melden, maar moet wel benoemd worden"). Fix: bij nul rijen een
expliciete "geen signaal, baseer je oordeel op de daadwerkelijk aangeleverde data"-melding in
plaats van de "niet beschikbaar"-lijst. Raakt niet alleen demo-accounts — elk net gekoppeld
account zonder eerste sync zou hetzelfde probleem hebben gehad. Getest:
`__dimension_availability_test.ts`, 7 assertions (leeg profiel geen blokkade, `evaluateSopSections`
zelf blijft intern ongewijzigd, een normaal profiel met echte rijen ongewijzigd gedrag).

**Bug 2 — het demo-seedscript liet acht tabellen structureel stale, ook meteen na een verse run.**
Na de fix hierboven bleven Meta en LinkedIn nog steeds op "Data is actueel" falen met een lege
periode — de freshness-check klopte (er stond wél data, ooit), maar het venster van de laatste 14
dagen was leeg. Onderzoek wees uit: `meta_account_daily`, `linkedin_account_daily` en zes andere
tabellen zijn views over `fact_core` (migratie 054); `scripts/demo/seed-demo-client.ts` schrijft
correct naar hun `*_legacy`-tegenhanger, maar riep nooit de projectie-RPC
`refresh_fact_from_legacy()` aan. Het script meldde dus "✓ meta_account_daily: 160 rijen" terwijl
de app een maand oude data bleef tonen — precies hetzelfde gat dat 17.20 destijds handmatig moest
omzeilen voor de GRT/GRA/GRN-split, alleen nooit teruggebracht in het herbruikbare script zelf.
Fix: `insertViaSupabase()` roept de RPC nu zelf aan als laatste stap, na alle upserts. Elke
toekomstige her-seed van de demo-klant is hierdoor in één run weer volledig actueel op alle
kanalen, zonder de handmatige RPC-aanroep die 17.20 nog apart moest onthouden.

**Bug 3 — een leeg LLM-antwoord werd stilzwijgend als geslaagde analyse opgeslagen.**
De LinkedIn weekly-run gaf `output: ""` terug — 54.188 tokens verbruikt (vermoedelijk vrijwel
volledig in reasoning), maar nul zichtbare tekst — en toch `"saved": true`, 0 findings, geen
foutmelding. `callOpenRouter()` (`lib/analysis/openrouter-client.ts`) retryt alleen bij een JSON-
parsefout in JSON-mode; een leeg antwoord buiten JSON-mode (de narratieve hoofdrapportage van elke
SOP) had geen eigen signaal en werd als elk ander geslaagd antwoord behandeld. Fix: een leeg
antwoord buiten JSON-mode retryt nu net als de bestaande JSON-parsefout, en gooit na uitputting
van de retries een leesbare fout in plaats van een lege string terug te geven — waardoor
`callLayer()`'s bestaande fallback-naar-tweede-model-logica automatisch aanslaat. Meteen
geverifieerd: de herhaalde LinkedIn weekly-run viel automatisch terug op
`google/gemini-3.7-flash` en leverde een volwaardig rapport (3 findings, 2 aanbevelingen).
Getest: `__openrouter_client_test.ts`, 8 assertions (normaal antwoord ongewijzigd, retry herstelt
een leeg antwoord, blijvend leeg gooit een leesbare fout met label, JSON-mode-pad blijft
ongewijzigd voor callers die zelf `parseStatus` uitlezen).

**Resultaat**: alle 6 combinaties (weekly + biweekly × Google/Meta/LinkedIn) tegen
demo-greentech geverifieerd met echte, inhoudelijke output en bevestigde databaseschrijvingen
(`sop_analysis_output`, sectie "full", alle 6 rijen met substantiële tekst, geen enkele leeg).
`npx tsc --noEmit` schoon, volledige `scripts/gates.sh` groen.

### 17.27 God View live getest met de 2 echte bureaus — geen "te weinig data" excuus

De eigenaar, met klem, herhaald: *"2 agencies is precies wat je nodig hebt om minimaal cross
agency inzichten op te halen"* — een expliciete herhaling van de 17.16-les (niet te snel
"onvoldoende data" concluderen). Eerder deze sessie werd God View afgedaan als "kan vandaag
structureel geen enkele rij produceren" omdat er maar 2 bureaus bestaan tegenover een
k-anonimiteitsdrempel van 4 — precies de fout die 17.16 al identificeerde, nu herhaald.

**Testroute bestond al, was nog nooit tegen echte data gedraaid.** 17.5 bouwde
`/api/platform/god-view?testdrempel=true` — een expliciet gelabelde, ALL_CLIENTS-gated
drempelverlaging (1 account/1 bureau) speciaal voor deze situatie — maar de masterplan-tekst
bewees destijds alleen dat het MECHANISME het argument doorgeeft (`metrics: null` zonder,
`metrics: {...}` mét), niet dat het iets zinnigs oplevert op de 2 bureaus die vandaag echt bestaan.

**Drie aparte blokkades, geen van alle "te weinig bureaus".** Bij het daadwerkelijk proberen
bleken er drie losse, elkaar niet overlappende gaten te zijn: (1) `agencies.benchmark_optin_at`
staat op `null` voor zowel Ranking Masters als Demo — een aparte opt-in-poort, los van de
k-anonimiteitsdrempel; (2) Ranking Masters' laatste volledige sync-maand is april 2026 (de
"permanente sync-stilstand" die 17.20 al accepteerde), dus een enkele kalendermaand-query vindt
nooit data van beide bureaus tegelijk; (3) van de 70 echte Ranking Masters-accounts hebben er maar
8 ooit een `bedrijfsmodel`/`niche` in `client_settings` gekregen, en `demo-greentech` zelf géén
(alleen de tijdelijke GRT/GRA/GRN-pseudoklanten uit 17.20 hadden er een, en die zijn opgeruimd).

**Zelfde patroon als 17.19/17.20: de echte kernfunctie rechtstreeks aangeroepen, niet de HTTP-laag
omzeild in de analysecode zelf.** Een wegwerpscript (verwijderd na afloop, geen databaseschrijving)
riep `bouwGodViewCellen()` — volledig ongewijzigd — aan met: de 8 echte, gesegmenteerde Ranking
Masters-klanten en hun echte april-cijfers uit `blended_account_monthly`, plus `demo-greentech`
met zijn echte julicijfers en het bedrijfsmodel/niche waarvoor de klant is ONTWORPEN
(`b2b`/`industrie`, letterlijk zo gedocumenteerd in `scripts/demo/seed-demo-client.ts` sinds
17.20) als testinvoer — niet naar de database geschreven, alleen als functieargument. Dezelfde
testdrempel als `?testdrempel=true` (1 account/1 bureau).

**Resultaat: het mechanisme werkt, bewezen op echte cijfers.** 10 van de 18 gevonden cellen
leverden een echte mediane CPA/ROAS op — o.a. mediane CPA €26,25 over 8 echte b2c-klanten
(Ranking Masters), en per-niche cijfers als €10,39 CPA voor "wonen" en €264,65 voor
"retail-lokaal", stuk voor stuk uit echte spend/conversieverhoudingen, nooit uit een enkel account
terug te rekenen (de hele reden voor mediaan-van-verhoudingen i.p.v. som/som, zie de koptekst van
`god-view.ts`). **Eerlijke, bruikbare bijvangst**: 0 van de 18 cellen combineerden daadwerkelijk 2
bureaus in dezelfde cel — niet omdat het mechanisme het niet zou toestaan (de testdrempel staat
dat al bij 1 bureau toe), maar omdat Ranking Masters' 8 gesegmenteerde klanten stuk voor stuk b2c
zijn terwijl Demo als b2b is ontworpen: er is vandaag geen natuurlijke segment-overlap tussen de
twee bureaus. Zodra een klant bij een van beide bureaus een niche/model deelt met een klant bij de
ander, activeert een echte cross-agency-cel zich vanzelf — dat is al aangetoond te werken op
losse cellen. De praktische hefboom is dus niet "wacht op meer bureaus" maar "breid de
segmentatiedekking uit": 62 van de 70 Ranking Masters-accounts hebben nog nooit een
`bedrijfsmodel`/`niche` gekregen.

**Wat dit niet doet**: geen wijziging aan `god-view.ts`, `god-view-data.ts` of de testroute zelf —
dit was uitsluitend verificatie met echte cijfers, geen enkele databaseschrijving, geen
opt-in-vlag aangeraakt. Geen enkel bestand overgebleven na afloop.

### 17.28 OpenRouter altijd leidend: GEMINI_API_KEY kon stil voorrang krijgen

Vraag van de eigenaar naar aanleiding van 17.26's fallback-fix: of de Gemini-fallback via
OpenRouter liep of via "die andere Gemini-sleutel" — met de expliciete eis "ik wil alles via
openrouter en niet die gemini key. die gaat er gegarandeerd uitklappen bij veel aanvragen."

**Gecontroleerd, niet aangenomen.** `.env.local`: `LLM_BASE_URL=https://openrouter.ai/api/v1`
(echte OpenRouter), en alleen `OPENROUTER_API_KEY` staat gezet — `GEMINI_API_KEY` ontbreekt in de
productie-omgeving. Zowel het primaire model als de fallback liepen dus vandaag al via OpenRouter;
er is geen aparte, directe Gemini-aanroep gedaan.

**Wel een reëel, sluimerend risico gevonden.** `getOpenRouterKey()` (`lib/analysis/helpers.ts`)
koos `GEMINI_API_KEY` vóór `OPENROUTER_API_KEY` als beide ooit gezet zouden zijn — een restant uit
de periode vóór de OpenRouter-migratie (15 augustus), bedoeld als noodgreep voor een omgeving
zónder OpenRouter-sleutel (zie `.env.example`). Onschuldig zolang `GEMINI_API_KEY` niet bestaat,
maar precies het scenario waar de eigenaar tegen waarschuwt: zou die sleutel ooit voor iets anders
worden toegevoegd, dan verdwijnt elke LLM-aanroep stil van OpenRouter af zonder dat het ergens
opvalt. Volgorde omgedraaid: OPENROUTER_API_KEY is nu altijd leidend zodra hij bestaat;
GEMINI_API_KEY blijft alleen de noodgreep wanneer OpenRouter's sleutel volledig ontbreekt. Getest:
`__helpers_test.ts`, 3 assertions (beide gezet → OpenRouter wint, alleen Gemini → werkt nog als
noodgreep, geen van beide → `null` zonder crash). `npx tsc --noEmit` schoon, volledige
`scripts/gates.sh` groen.

**Bijvangst om te melden, niet te verzwijgen**: het lege-antwoord-gat uit 17.26 zat in dezelfde
gedeelde code die elke SOP al sinds het bestaan van dit bestand gebruikt — niet iets nieuws van
vandaag. Niet uit te sluiten dat er bij echte klanten in het verleden af en toe een leeg of te kort
rapport is opgeslagen zonder signaal. Aangeboden aan de eigenaar: een audit op bestaande
`sop_analysis_output`-rijen met verdacht korte output, nog niet uitgevoerd (wacht op akkoord).

### 17.29 De echte oorzaak van het lege antwoord: geen apart reasoning-budget — en de audit

Vervolgvraag van de eigenaar op 17.26/17.28: klopt de tokencap, of moet die omhoog? Uitgezocht in
plaats van gegokt — OpenRouter's eigen documentatie over reasoning-tokens opgehaald.

**De echte oorzaak, nu bevestigd.** OpenRouter kent voor de Claude-familie een apart
`reasoning.max_tokens`-veld, los van `max_tokens` — reasoning-tokens tellen wel mee als
outputtokens, maar `max_tokens` moet STRIKT boven het reasoning-budget liggen, anders blijft er
geen ruimte over voor het zichtbare antwoord. Nergens in de codebase werd dit veld ooit gezet:
elke laag liet Claude/Grok zelf bepalen hoeveel van zijn `max_tokens`-budget aan onzichtbare
reasoning ging. Bij de narrative-laag (Claude Sonnet 5, `max_tokens: 8192`, geen reasoning-cap)
kon dat dus het VOLLEDIGE budget aan reasoning opgaan, met content `""` als resultaat — precies
wat er gebeurde bij de LinkedIn weekly-SOP (54k tokens verbruikt, nul zichtbare tekst). De vraag
"cap verhogen of houden" was dus verkeerd gesteld: een hogere cap alleen had het gat niet gedicht,
want de reasoning had net zo goed de nieuwe, hogere cap kunnen opvullen.

**Fix: een expliciet gereserveerd reasoning-budget, niet zomaar een hogere cap.**
`lib/analysis/openrouter-client.ts` kreeg een nieuw `reasoningMaxTokens`-veld op
`OpenRouterRequest`, dat als `body.reasoning = { max_tokens: N }` wordt meegestuurd — met een
harde validatie die meteen gooit (vóór er iets over het netwerk gaat) als `reasoningMaxTokens >=
maxTokens`. `lib/analysis/llm-router.ts`'s `LAYER_MODEL` kreeg een `reasoningMaxTokens` per laag,
alleen voor de twee lagen met een bevestigd Claude-primair model: `narrative` (6000) en `strategic`
(8000, nog zonder actieve aanroeper). `callLayer()` geeft dit budget alleen mee aan het PRIMAIRE
model van een laag, nooit aan het fallback-model (altijd Gemini/GPT, andere modelfamilie, ander
gedrag onbevestigd). De `reasoning`- en `triage`-laag (Grok, Gemini) blijven bewust ongemoeid —
hun OpenRouter-reasoning-gedrag is niet gecontroleerd, dus geen aanname erover.

**En de cap ging wél omhoog, maar als gevolg, niet als losstaande maatregel.** `runAnalysis()`'s
`maxTokens` voor de narrative-laag ging van 8192 naar 16000 — nodig omdat `max_tokens` na de
6000-token reservering nog altijd ruim boven het langste ooit geziene rapport (~2100 tokens) moet
uitkomen; 8192 liet daarvoor te weinig marge.

**Live geverifieerd**: dezelfde LinkedIn weekly-SOP die eerder op `google/gemini-3.7-flash`
terugviel, gebruikte nu het primaire model (`anthropic/claude-sonnet-5`) rechtstreeks — 0 retries,
4991 tekens echte output in één keer. Getest: `__openrouter_client_test.ts` +4 assertions
(reasoning-veld komt daadwerkelijk in de body terecht; een ongeldige combinatie gooit vóór elke
netwerkaanroep), `__llm_router_test.ts` +4 assertions (het budget gaat alleen naar het primaire
Claude-model, nooit naar de fallback of naar lagen zonder configuratie). `npx tsc --noEmit` schoon,
volledige `scripts/gates.sh` groen.

**De aangeboden audit, uitgevoerd.** Alle 53 bestaande `sop_analysis_output`-rijen met
`section = "full"` (elke narratieve SOP-rapportage die ooit is opgeslagen, 3 april t/m 18
augustus 2026, 9 klanten) doorgelopen: **geen enkele leeg of verdacht kort** (kortste rapport ruim
boven 2000 tekens). Het gat heeft zich in de praktijk dus nooit voorgedaan in een bewaarde rij —
geen stille schade bij bestaande klanten gevonden. Wel een eerlijke kanttekening: met 53 rijen
totaal is dat een klein aantal kansen geweest, dus "nooit gebeurd" leunt deels op beperkte
blootstelling, niet alleen op geluk.

### 17.30 Weekly en biweekly krijgen hun eigen cross-channel-synthese, geen hergebruik van monthly

Vervolgvraag op 17.25: moet weekly kanaal-specifiek blijven, of standaard cross-channel kijken?
De eigenaar, scherp: "een anomalie kan mogelijk verklaard worden en in perspectief geplaatst
worden" — "je account vertoont anomalies" is zwakker dan "je account vertoont anomalies, maar dit
is een marktbreed signaal, geen reden voor paniek". En: weekly/biweekly moeten dit ZELF triggeren
(een verse synthese, niet de laatste monthly-synthese hergebruiken), mogelijk zelfs cross-account
en God View.

**Eerst uitgezocht, niet aangenomen: de trigger simpelweg overzetten had niets gedaan.**
`fetchChannelSummary()` in `cross-channel-synthesis.ts` (17.12) is hardgecodeerd op
`section: "structured_monthly_v2"` — het rijke `final_sop`-object dat UITSLUITEND monthly's
13-stappenpijplijn produceert. Weekly/biweekly zijn one-shot analyses: platte markdown
(`section: "full"`) plus losse findings/recommendations/tasks via `extract-structured.ts`
(tabellen `sop_insights`/`sop_recommendations`), geen `final_sop`. `portfolio-synthesis.ts`
(cross-account) leunt op dezelfde structured_monthly_v2, plus op deze cross-channel-synthese zelf
— dus cross-account heeft dezelfde blokkade, dieper. God View: bewust NIET meegenomen — 17.27 liet
al zien dat opt-in uitstaat en 62 van de 70 Ranking Masters-klanten geen segment hebben; hem aan
elke run hangen zou vrijwel altijd `metrics: null` opleveren, geen kostenkwestie maar een
vullingskwestie.

**Model voor deze stap**: dezelfde `reasoning`-laag (Grok 4.6, fallback Gemini 3.7 Flash) als
monthly's cross-channel-synthese — zelfde taak (meerdere kanalen tegen elkaar afwegen tot één
verhaal), zelfde kostenklasse, al bewezen. Geen nieuwe modelkeuze nodig.

**Gebouwd: `lib/analysis/cross-channel-synthesis-lite.ts`, een eigen laag over een structureel
ander databronformaat — geen kopie van de monthly-synthese met een andere tabelnaam erin geplakt.**
`fetchLiteChannelSummary()` leest per kanaal `sop_insights` (top 5, ernstigste severity eerst) en
`sop_recommendations` (top 5, hoogste ice_total eerst) voor de betreffende cyclus; `null` als dat
kanaal deze cyclus nog geen afgeronde run heeft (`section: "full"`-check). `buildLiteSynthesisPrompt()`
vraagt expliciet om PERSPECTIEF ("is dit kanaal-specifiek of een patroon over kanalen heen") in
plaats van monthly's root-cause-synthese-taal — weekly/biweekly doen geen root-cause-analyse, dus
de prompt belooft dat ook niet.

**Maximaal hergebruikt, niets dubbel gedefinieerd** (de hygiënepoort waakt hier expliciet over):
`parseSynthesisOutput()`, `SynthesizedAction`, `CrossChannelSynthesisResult` en de opslaglogica
zijn 1-op-1 overgenomen uit `cross-channel-synthesis.ts` — de LLM-uitvoervorm is namelijk wél
identiek, alleen de invoer verschilt. `readyForSynthesis()` (minstens 2 kanalen, ELK kanaal klaar
deze cyclus) is generiek gemaakt (`<T>`) zodat zowel monthly's `ChannelSummary` als de nieuwe
`LiteChannelSummary` 'm ongewijzigd hergebruiken in plaats van een tweede, identieke regel elders.

**Eigen opslagslot per cadence, botst nooit met monthly of met elkaar**: `cross_channel_synthesis_weekly_v1`
en `cross_channel_synthesis_biweekly_v1` (naast monthly's bestaande `cross_channel_synthesis_v1`),
alledrie onder `sop_type: "cross_channel"`. Weekly's "afgelopen 14 dagen, anomalies" en biweekly's
"impact/voortgang van een aanpassing" zijn andere vragen over andere periodes dan monthly's
diepe root-cause-analyse en horen dus niet in dezelfde "1x per dag"-deduplicatie te vallen.

**Trigger**: `triggerLiteCrossChannelSynthesisIfReady()` in `auto-cross-channel-trigger.ts`,
zelfde faalzachte vorm als de monthly-variant (17.25), aangeroepen vanaf alle 6 succes-paden
(Google/Meta/LinkedIn × weekly/biweekly) in hun routes.

**Uitgezet, 6 december 2026** (docs/ai-kosten-besparing-2026-12.md, voorstel 2): niets leest de twee
lite-slots, geen pagina, PDF, vervolgstap of prompt, en ook de maand- en portfoliosynthese niet (die
lezen `cross_channel_synthesis_v1` en de maandsecties). De trigger staat daarom achter de vlag
`LITE_SYNTHESE=aan` (standaard uit; `liteSyntheseAan()` in `auto-cross-channel-trigger.ts`). De code en
de after()-aanroepen in de routes blijven staan, zodat hij terug kan zodra er een lezer is.
`lib/analysis/__lite_synthese_lezers_test.ts` faalt als er een lezer bijkomt terwijl de vlag standaard
uit staat, ook een query op `sop_analysis_output` zonder sectiefilter die de rijen kan meepakken
(in app/, components/, lib/ en scripts/, ook ruwe SQL).

Let op bij het vergelijken van evaluatiescores: `scripts/score-evaluatieset.mjs --uit-db` voegt per
sop_type alle secties van de laatste datum samen, en voor `cross_channel` zaten daar de lite-secties bij
(op demo-greentech 1 september en 6 december 2026). De cross_channel-score van `--uit-db` is daarom voor
en na 6 december niet vergelijkbaar: een verschuiving in gevonden/gemist/vals kan van de weggevallen
lite-tekst komen, niet van een prompt. Alleen meting; de klant ziet het niet.

**Live geverifieerd, geen mock**: alle 3 kanalen van `demo-greentech` hadden vandaag al een
afgeronde weekly-run; één herhaalde Google-weekly-aanroep triggerde de synthese meteen (Grok 4.6,
4906 tokens). Het resultaat is een sterke, niet-triviale synthese: het model herkende zelfstandig
dat de losse data-integriteitsklachten in alle drie de kanalen (sync-duplicatie op Search,
account/campagne-reconciliatiefout op Meta, conversiediscrepantie op LinkedIn) "dezelfde klasse
probleem" zijn — headline: *"CPA-verdubbeling en conversiedip op demo-greentech zijn een
cross-kanaal datasignaal, geen losse SEA-crisis"* — en beval expliciet aan om de biedstrategie
niet aan te passen totdat de meting is uitgelijnd, precies het "geen reden voor paniek, dit is
breder"-perspectief waar de eigenaar om vroeg. Biweekly hetzelfde: eigen slot, eigen run (Grok
4.6, 7270 tokens), geen botsing met weekly's slot op dezelfde dag.

**Getest**: `__cross_channel_synthesis_lite_test.ts`, 16 assertions (severity-/ice-sortering,
null bij ontbrekend kanaal, promptinhoud, alle skip-paden, het volledige gemockte pad met een
eigen label per cadence). `__auto_cross_channel_trigger_test.ts` uitgebreid met de lite-wrapper
(geen sleutel, normale skip, databasefout — alledrie faalt zacht). Bestaande
`__cross_channel_synthesis_test.ts` (35 assertions) en `__llm_router_test.ts`/`__openrouter_client_test.ts`
nog steeds groen — de generieke `readyForSynthesis<T>()` brak niets aan monthly's eigen gedrag.
`npx tsc --noEmit` schoon, volledige `scripts/gates.sh` groen.

**Wat dit niet doet, bewust**: geen cross-account-synthese voor weekly/biweekly (zelfde
structured_monthly_v2-afhankelijkheid, plus de Growth+-tier-gate die intact moet blijven — volgende
stap, nog niet gebouwd). Geen God View-koppeling (17.27's bevinding staat: eerst opt-in en
segmentatiedekking, dan pas een trigger). Geen wijziging aan monthly's eigen
`cross-channel-synthesis.ts` behalve het generiek maken van `readyForSynthesis()`.

### 17.31 Dashboard-onderzoek: niets verwijderd, wel een vaal geworden kaart — en een openstaande designvraag

De eigenaar, gealarmeerd door een voorbeeldafbeelding (een donker, strak "Google Ads Overview"-
scherm met KPI-rij, grafiek+donut en een gloeiende wereldkaart): "waarom zijn de views in het
dashboard zo gigantisch aangepast, we zijn belangrijke inzichten kwijt (denk aan de geo map)".

**Onderzocht in plaats van aangenomen.** Live gescreenshot (`?demo=1` op de klant-URL, zelfde
auth-omzeiling als `scripts/check-kaartoverloop.mjs` al gebruikt) i.p.v. in code te gissen. Resultaat:
geen enkel dashboardonderdeel is verwijderd — de wereldkaart (`world-map.tsx`), de gezondheidsscore,
anomalieën, pacing, forecast en video/placement-tabellen staan er allemaal nog, nergens als
ongebruikt gemarkeerd. Wat wél gebeurde: op expliciet eerder verzoek van de eigenaar ging de
merkkleur van het oude, stevige navy (#08288C) naar een lichtere indigo (#4f46e5) — en
`--kaart-hoog` (de kleur van het land met de meeste data) verwees rechtstreeks naar die
merkkleurvariabele. De kaart verdunde dus automatisch mee, tegen een bijna-witte achtergrond las
dat als leeg in plaats van als "hier zit de data" — geen verwijderd inzicht, wel verloren visuele
impact door een bijwerking die niemand toen opmerkte.

**Bijvangst: er bestaat al een donkere modus die dicht bij het voorbeeld ligt.** Niet nieuw werk —
gewoon zichtbaar gemaakt via een screenshot. De eigenaar bevestigde dat de vraag niet over kleur/
thema ging maar over de COMPOSITIE: een dichte rij grote cijfers, panelen naast elkaar, weinig
tekst.

**Gefixt, klein en verdiend**: `--kaart-hoog`/`--kaart-hover` in `app/globals.css` verwijzen niet
langer rechtstreeks naar `--brand-primary`, maar mengen 22% zwart erdoorheen
(`color-mix(in srgb, var(--brand-primary) 78%, #0f1115 22%)`) — de kaart heeft nu zijn eigen
contrast en verdunt niet meer automatisch mee bij een volgende merkkleurwissel. Live geverifieerd
(licht, vóór/na-screenshot): het hoogste land is weer duidelijk zichtbaar tegen de lege landen.
`npx tsc --noEmit` schoon, volledige `scripts/gates.sh` groen.

**Bewust NIET blind doorgezet: de grotere compositievraag.** `MetricCards` (Conversies/Omzet/ROAS/
CPA, elk met jaardoel, jaarprognose én een voortgangsbalk) draagt wezenlijk meer informatie dan de
voorbeeldafbeelding se vier kale cijfers. Naast een grafiek proppen zou ze uitknijpen, niet
verfraaien — en dat is precies het soort aanname die deze sessie herhaaldelijk fout bleek te gaan
als hij ongecontroleerd bleef staan. Twee opties voorgelegd; de eigenaar koos optie 2 (kale
samenvattingsrij toevoegen, bestaande rijke kaarten laten staan) en gaf de volgorde:
"compacte rij, geo kaart, donut, pacing, en daaronder in dezelfde strakke stijl verder uitbouwen".

**De kale samenvattingsrij bleek al te bestaan.** `PeriodSummary`
(`components/dashboard/period-summary.tsx`) rendert precies dat — label, groot cijfer, sparkline,
delta, via de gedeelde `Kerncijfer`-component — en staat al boven de kanaaltabs in
`client-dashboard.tsx`, dus vóór elk kanaalscherm. Geen nieuwe bouw nodig, alleen de rest van de
pagina eromheen ordenen. En Google bleek al een eigen "donut" te hebben: `PmaxNetworkSplit` (twee
ringen: kosten- en conversieverdeling per PMax-netwerk), tot nu toe weggestopt diep in "Waar het
budget landt".

**`components/dashboard/google-view.tsx` herschikt** (Overzicht-tab, geen gedragswijziging aan de
onderliggende componenten): Markten (geo-kaart) staat nu eerst, direct gevolgd door een nieuwe,
eigen sectie "Netwerkverdeling" met `PmaxNetworkSplit`, dan "Prestaties richting de beurs/
Maandprestaties" (pacing), en pas daarna Jaaroverzicht 2026 en de resterende video/placement-
kaarten — dezelfde volgorde als gevraagd. De oude, zorgvuldig uitgerekende 8/4/12-rastercode voor
"Waar het budget landt" (row-span-2 om de PMax-ringen het gat tussen video en assetdekking te
laten vullen) is vervallen nu de ringen daar niet meer staan; die sectie is teruggebracht naar een
simpele, gestapelde volgorde.

**Live geverifieerd, licht én donker** (beide gelijkwaardig uitgewerkt, zoals gevraagd) — twee
screenshots gestuurd. Eerlijke kanttekening: de nieuwe "Netwerkverdeling"-sectie toont niets voor
demo-greentech, want die klant heeft geen `ads_pmax_network_breakdown`-rijen (een al bestaand gat
in de demo-seed, niet iets van deze wijziging) — het component zelf stond al langer live elders op
dezelfde pagina en is ongewijzigd, dus functioneel betrouwbaar, alleen niet visueel te bevestigen
op déze klant. Bij een echt Performance Max-account verschijnt de ring gewoon.

**`scripts/check-kaartoverloop.mjs` gedraaid** (verplicht na opmaakwerk aan kaarten/rasters, zie
AGENTS.md) — alle 15 schermen "niets buiten de kaart", inclusief Google, en de ingebouwde zelftest
(bug teruggezet) vindt hem nog steeds. `npx tsc --noEmit` schoon, volledige `scripts/gates.sh`
groen.

**Nog niet gestart**: de rest van de pagina ("daaronder in dezelfde strakke stijl") verder
verdichten — Jaaroverzicht 2026 en "Waar het budget landt" staan nog in hun oude, stukje-voor-
stukje-gestapelde vorm. Ook nog niet aangeraakt: de andere kanaalschermen (Meta, LinkedIn,
cross-channel) en cross-account/God View, die nog helemaal geen scherm hebben (alleen backend/
API) — die worden vanaf nul gebouwd in deze stijl, geen "herstel".

### 17.33 Google Overzicht, de echte opener: kaart + donut in één dichte rij, geen los gestapelde secties meer

17.32 herschikte alleen de vólgorde van secties; de eigenaar liet met de referentieafbeelding
er weer naast leggen dat dat niet ver genoeg ging: "lijkt dat hier ook maar een beetje op?" — de
pagina was 4353px lang met losse kaarten met eigen koppen, het voorbeeld is één beeldschermvullende
compositie. Reactie: "ja, bouw het. ik vind het prima als hier een 2e laag onderzit... maar die
eerste opener met deze view is ijzersterk" — de opener moet dicht en sterk zijn, de rest mag later.

**Gebouwd**: een nieuwe rij (`hero-rij`) die de geo-kaart (`GeoBreakdown`, `xl:col-span-8`) en een
nieuwe donut (`xl:col-span-4`) naast elkaar zet, zonder de `Sectie`-wrapper (icoon+titel+bijschrift)
die beide componenten al zelf als kop hebben — die wrapper zou een dubbele kop hebben gegeven.
`PmaxNetworkSplit` (de "Netwerkverdeling"-sectie uit 17.32) is terugverplaatst naar "Waar het
budget landt", waar hij oorspronkelijk stond.

**Welke donut naast de kaart, drie keer bijgestuurd.** Eerste poging was `PmaxNetworkSplit` zelf;
de eigenaar wees dat direct af: "waarom met er pmax data in de donut???" — die ring is leeg voor
elk account dat geen Performance Max draait. Tweede kandidaat, apparaatsplitsing
(`ads_device_performance_monthly`), werd al afgeschoten voordat hij af was: "ik denk niet dat
device de belangrijkste is voor de eerste donut". Voorgelegd via een vraag met concrete opties; het
antwoord was zelf weer een open vraag terug ("of spend per campagne type of een metric die slaat
op de wereldkaart?"). Gekozen: spend per campagnetype (`ads_campaign_monthly.campaign_type`) —
orthogonaal aan de kaart (geen overlap met de landenlijst die `GeoBreakdown` al toont) en universeel:
elk account heeft een verdeling over Search/Performance Max/Shopping/Display, ook een dat 100% één
type draait. Nieuw component `components/dashboard/campaign-type-split.tsx`, met dezelfde
rekenkern als de PMax-ringen (`buildNetworkSplit()` uit `lib/pmax/network-split.ts`, die met opzet
dimensie-onafhankelijk is gebouwd) — geen tweede definitie van diezelfde logica, alleen gevoed met
campagnetype in plaats van PMax-netwerk.

**Twee bugs gevonden tijdens het verifiëren, niet ervoor:**
1. `ads_campaign_monthly.campaign_type` stond op `null` voor alle rijen van demo-greentech in de
   echte Supabase-tabel — de seedscript-mapping vergat die kolom te vullen. Gefixt in
   `scripts/demo/seed-demo-client.ts` (een kleine `campagneType()`-afleiding uit de campagnenaam) en
   opnieuw geseed. Een echte, op zichzelf staande fout in de backend-seedlaag — maar niet de fout
   die de donut leeg liet zien in de browser (zie hieronder).
2. De werkelijke blokkade: `ads_campaign_monthly` stond helemaal niet in `READABLE_TABLES`
   (`lib/data-access/read-policy.ts`) — de allowlist die bepaalt welke tabellen `dbSelect()` (het
   pad dat zowel `?demo=1`-mockdata als een echt account gebruikt) mag serveren. Zonder die regel
   gaf de server stilzwijgend nul rijen terug, zonder fout — en `campaign-type-split.tsx` checkte
   `.error` niet, dus de donut verdween gewoon zonder enig signaal. Gevonden door te vergelijken met
   `PmaxNetworkSplit`'s werkende `ads_pmax_network_breakdown`-regel, die wél in de lijst stond.
   Gefixt met een toegevoegde regel in `READABLE_TABLES`. Dit, niet de seed-fix, was de daadwerkelijke
   oplossing — demo-mode rendert uit `lib/demo/demo-rows.ts`'s eigen mock-tabel, die los staat van de
   echte Supabase-tabel en al langer correcte campagnetype-mix had.

**Lege ring liet de kaart niet meegroeien.** Als de donut `null` rendert (geen data), bleef zijn
`xl:col-span-4`-kolom als dode witruimte staan naast een kaart die op `xl:col-span-8` bleef steken.
Opgelost met een CSS-regel in `app/globals.css` die `:has()` en `:empty()` combineert:
```css
.hero-rij:has(> .hero-ring:empty) > .hero-kaart { grid-column: 1 / -1; }
```
De kaart krijgt de volle rijbreedte zodra zijn buurkolom leeg is — zonder dat een van beide
componenten hoeft te weten van de ander, en zonder async data-bestaan-status omhoog te tillen naar
de pagina.

**Live geverifieerd, licht én donker** — de donut toont drie ringsegmenten (Search/Performance
Max/Display) met kosten- en conversiering, legenda, geen dubbele kop, `gap-4` net zo strak als de
rest van de kaartenrijen. `scripts/check-kaartoverloop.mjs`: alle 15 schermen "niets buiten de
kaart", zelftest (bug teruggezet) vindt hem nog. Eerlijke kanttekening, ongewijzigd sinds 17.32:
`PmaxNetworkSplit` toont nog niets voor demo-greentech — dat is de bestaande, losstaande
mockdata-leemte in `lib/demo/demo-rows.ts`, geen regressie van dit werk. `npx tsc --noEmit` schoon,
301/301 tests groen, build groen, volledige `scripts/gates.sh` groen (POORTEN GROEN).

**Nog niet gestart**: de "2e laag" die de eigenaar expliciet toestond als latere stap — Jaaroverzicht
2026 en "Waar het budget landt" verdichten in dezelfde stijl als de opener nu heeft. Ook nog niet
aangeraakt: dezelfde behandeling op Meta/LinkedIn/cross-channel en cross-account/God View.

### 17.34 De opener, derde ronde: pacing + donut naast kaart + staafjes, geen dood gat meer

Na screenshots van 17.33 reageerde de eigenaar met drie losse punten, elk met een letterlijke
plek erbij: "doe de staafdiagram onder de geo kaart, dan kan de kaart groter", "de grafiek/mijn
lijn is veeeel te groot", "het gat onder de donuts is veel te groot", "de pacing mag best breder
zijn". Alle vier tegelijk aangepakt, want ze hangen samen: een kleinere grafiek rechts verkleint
vanzelf het gat dat de flex-1-stretch links moest opvullen.

**`PerformanceChart` was de eigenlijke boosdoener.** Vier metric-knoppen, een week/maand/jaar-
omschakelaar, een vorig-jaar-toggle, een budgetadvies-banner en een 320px-grafiek — samen ruim
500px, veel te zwaar voor een compacte kolom naast een kaart. In plaats van hem te verkleinen (wat
zijn eigen functionaliteit zou beknotten) is hij teruggezet naar "Jaaroverzicht 2026", waar hij
vandaan kwam en waar zijn volledige bediening op zijn plek is.

**Nieuw: `components/dashboard/monthly-trend-bars.tsx` (`MonthlyTrendBars`).** Een kale
staafdiagram, geen bediening, ~130px hoog: de laatste zes maanden conversies, gerealiseerd in de
merkkleur, prognose bij 40% dekking. Zelfde rekenkern als `PerformanceChart`
(`useForecast`/`computeForecast` uit `lib/forecast.ts`, dezelfde `points`-array) — geen tweede
forecast-implementatie, alleen een kortere, kalere weergave van dezelfde maandpunten. Dit is de
letterlijke "staafdiagram onder de geo kaart" uit het verzoek.

**Het gat onder de donut kromp mee, automatisch.** De linkerkolom (`PacingMonitor` + de
`CampaignTypeSplit`-donut in een `flex-1`-wrapper) volgt via CSS Grid's stretch-gedrag de hoogte
van de rechterkolom (`GeoBreakdown` + nu `MonthlyTrendBars` in plaats van `PerformanceChart`).
Rechts kleiner maken (ruim 500px minder) betekent dat de rijhoogte zelf kleiner wordt, dus ook het
stuk dat de donut moest bijvullen — geen aparte fix nodig, alleen het gevolg van de eerste
aanpassing.

**Pacing-kolom breder.** `xl:col-span-5`/`xl:col-span-7` werd `xl:col-span-6`/`xl:col-span-6`.
`PacingMonitor` is al container-query-responsief (`grid-cols-2 gap-4 @2xl:grid-cols-3
@5xl:grid-cols-6`) — een bredere kolom geeft hem op termijn meer ruimte om breder/lager i.p.v.
smal/hoog te renderen, zonder dat er iets aan het component zelf hoefde te veranderen.

**Live geverifieerd, licht én donker**, exact op het `.hero-rij`-element gescreenshot (niet de
hele pagina) om de kolomhoogtes rechtstreeks te kunnen vergelijken: donut- en staafjeskolom eindigen
nu vrijwel op dezelfde regel. `scripts/check-kaartoverloop.mjs`: alle 15 schermen "niets buiten de
kaart", zelftest vindt de teruggezette bug nog. `npx tsc --noEmit` schoon, 301/301 tests groen,
build groen, volledige `scripts/gates.sh` groen (POORTEN GROEN).

### 17.35 Ranglijst onder de kaart, en waarom de gelijke-hoogte-stretch weer weg moest

Een screenshot met een cirkel eromheen: de landenranglijst (`CONVERSIES PER REGIO` + de
statistiekjes eronder) stond nog steeds NAAST de kaart, in een vaste `17rem`-kolom. In de 6/12-brede
hero-kolom van 17.34 liet dat nog maar ~360px over voor de kaart zelf. Verzoek: "deze moet eronder.
dan kan de geo kaart groter."

**`GeoBreakdown` kreeg een `ranglijstOnder`-prop**, standaard `false`. `GeoBreakdown` wordt op vier
plekken gebruikt (Google Overzicht, cross-channel, Meta, LinkedIn) en alleen op de eerste stond de
kaart in een smalle kolom naast pacing+donut — op de andere drie staat hij nog steeds solo over de
volle paginabreedte, waar "naast" nog steeds klopt. Een prop in plaats van een algehele omzetting:
`ranglijstOnder` zet de interne grid (`grid-cols-[minmax(0,1fr)_17rem]`) om naar een gestapelde
`flex-col`, en laat de kaart zijn `max-w-[680px]`-plafond los (dat was er om de kaart op een brede
solo-pagina niet absurd groot te laten worden; in een 7/12-kolom bindt het toch niet). Alleen
`google-view.tsx`'s heropener geeft `ranglijstOnder` mee.

**Het gat onder de donut kwam meteen terug, met een andere oorzaak.** Een bredere/hogere kaart plus
een ranglijst die nu zijn eigen volledige rijbreedte innam in plaats van "gratis" naast de kaart mee
te liften, maakte de rechterkolom een stuk hoger (1086px, tegen 1056px in 17.34). De `flex-1`/`h-full`-
stretch van de donutkaart (17.34) trok hem dus over een nog groter gat open — exact dezelfde klacht
als in 17.34, terug via een nieuwe route. Gemeten via `getBoundingClientRect()` op `.hero-ring` en
`.hero-kaart` om zeker te weten dat het de stretch was en niet iets anders: beide kolommen stonden
inderdaad precies gelijk (1086px), met een dood wit vlak van ~430px binnenin de donutkaart als
gevolg.

**Fix: geen geforceerde gelijke hoogte meer.** `h-full` van `campaign-type-split.tsx`'s wortel-div
af, de `flex-1 min-h-0`-wrapper om `CampaignTypeSplit` in `google-view.tsx` weg, en `xl:items-start`
op de grid-container om CSS Grid's standaard stretch-gedrag expliciet uit te zetten. Twee kolommen
met hun eigen natuurlijke hoogte naast elkaar — dat is een gewoon layoutpatroon en hoeft niet
kunstmatig gelijk gemaakt te worden. Dit is duurzamer dan de vorige aanpak (compactere grafiek, 17.34)
omdat het niet afhangt van hoeveel content elke kolom toevallig heeft: welke combinatie van
pacing/donut/kaart/ranglijst er ook staat, er komt nooit meer een kunstmatig gat.

**Daarna nog een keer breder op verzoek** ("nu de kaart groter"): `xl:col-span-6`/`xl:col-span-6`
werd `xl:col-span-5`/`xl:col-span-7` — de kaartkolom een/twaalfde breder ten koste van pacing+donut.
`PacingMonitor`'s container-query-tegels (`grid-cols-2 @2xl:3 @5xl:6`) blijven op 5/12 nog prima
leesbaar; de kaart zelf schaalt via zijn SVG `viewBox` (`w-full h-auto`) evenredig mee, dus meer
kolombreedte betekent ook een merkbaar grotere kaart, niet alleen breder.

**Live geverifieerd, licht én donker.** `scripts/check-kaartoverloop.mjs` twee keer gedraaid — na de
`ranglijstOnder`-wijziging en na de kolomherverdeling — beide keren alle 15 schermen "niets buiten de
kaart", zelftest vindt de teruggezette bug. `npx tsc --noEmit` schoon, 301/301 tests groen, build
groen, volledige `scripts/gates.sh` groen (POORTEN GROEN).

### 17.36 De ranglijst verhuist naar links: kaart en ranglijst uit elkaar getrokken

Nog een schets: "dit kan toch een stuk groter binnen het blok?" met een cirkel om de kaart. De
kaart vulde intussen al de volle kolombreedte (gemeten: 704,65px SVG in een 730,65px kaart, dus
al 100%) — het "grotere" moest dus ergens anders vandaan komen. Bevestigd via `AskUserQuestion`:
de landenranglijst (die nog steeds ONDER de kaart in dezelfde `GeoBreakdown`-kaart stond, sinds
17.35) verhuist naar de lege ruimte links, onder de campagnetype-donut. De kaart staat daarna
alleen in zijn kolom en kan groeien zonder iets te delen.

**Architectuurwijziging: kaart en ranglijst waren nooit twee componenten, maar één met twee
weergaven van dezelfde state.** Klik op de VS in de ranglijst moet de kaart naar de statenweergave
laten omschakelen (`focus`); de gekozen metric (Conversies/Vertoningen/...) stuurt zowel de
kaartkleuring als de ranglijst-sortering. Die twee nu in aparte grid-kolommen zetten zonder de
state te delen zou een kaart en een lijst opleveren die uit de pas kunnen lopen. Opgelost door de
fetch/state-logica uit te lichten naar `lib/geo/use-geo-breakdown.ts` (`useGeoBreakdown()`), en
`GeoBreakdown`'s render op te splitsen in twee nieuwe, kleinere componenten:
`components/dashboard/geo-map-card.tsx` (kop + kaart, geen ranglijst/tabel) en
`geo-ranglijst-card.tsx` (ranglijst + compacte statistiek-cijfers + de "volledige tabel"-toggle).
`GoogleView` roept `useGeoBreakdown()` nu zelf één keer aan en geeft het resultaat als `state`-prop
aan beide kaarten door.

**`GeoBreakdown` zelf blijft bestaan, ongewijzigd van buitenaf.** De drie andere plekken
(cross-channel, Meta, LinkedIn) tonen kaart en ranglijst nog steeds samen in één kaart — daar
klopt "naast elkaar" nog steeds, en die drie riepen nu gewoon dezelfde nieuwe hook intern aan.
Puur een interne verhuizing van bestaande logica, geen gedragswijziging op die drie schermen. De
inmiddels overbodige `ranglijstOnder`-prop (17.35) is weer weg.

**Bijvangst, in dezelfde ronde meegenomen (vertaald naar het bestaande tokensysteem, niet als losse
hardcoded kleuren — expliciet zo gekozen via `AskUserQuestion` nadat een uitgebreid extern
stijlvoorstel binnenkwam met `bg-slate-900/60`-achtige Tailwind-classes, wat het licht/donker-
evenwicht van dit hele redesign zou hebben doorbroken):**
- `GeoRanglijst`'s statistiekenblok (Aantal landen/Vertoningen/Klikken/Conversies/CTR/CPA) van een
  verticale `dl`-lijst naar een 2-koloms rooster van kleine kaartjes (`bg-muted/40`,
  `border-border/70`) — geldt voor alle vier de plekken die `GeoRanglijst` gebruiken.
- `DonutChart`'s centrale cijfer van `text-lead` naar `text-figure` (13px → 30px) — geverifieerd
  dat dit past binnen de 104px binnengat zonder overlap, geldt voor alle donut-gebruikers
  (`CampaignTypeSplit`, `PmaxNetworkSplit`, `BreakdownDonuts`).
- `--kaart-leeg` (licht) van `#eef1f6` naar `#e2e8f0`: tegen het paginavlak (`#f9fafc`) vielen
  landen zonder data bijna weg.

**Live geverifieerd, licht én donker.** `scripts/check-kaartoverloop.mjs`: alle 15 schermen, incl.
Meta/LinkedIn/overzicht (die `GeoBreakdown` nog ongewijzigd gebruiken), "niets buiten de kaart".
`npx tsc --noEmit` schoon.

### 17.37 Laatste balans: het gat rechtsonder, en 40/60 in plaats van 30/70

Twee losse, gerichte punten na de vorige schermafbeeldingen. Eerst: met de ranglijst-kaart nu
links (17.36) werd die kolom bijna altijd de langste van de twee, en bleef er rechts, onder de
staafgrafiek, bladzij-achtergrond over — "elimineer het witte gat rechtsonder". Tweede: de
kaartkolom was inmiddels breder dan de linkerkolom prettig kon dragen met drie kaarten erin
(pacing, donut, ranglijst) — verzoek om terug naar een 40/60-verhouding met "ademruimte" links.

**Het gat rechtsonder, anders opgelost dan de vorige keer (17.35).** Toen was het probleem een
DONUTKAART die geforceerd moest meegroeien met een langere buurkolom — statische content, dus een
kunstmatig wit vlak binnen een kaartrand. Nu is de langste kolom links (niet rechts), en het
element dat kan meegroeien is een STAAFGRAFIEK, die van nature schaalt: `xl:items-start` (17.35)
is weer weg (grid-stretch dus weer aan, het standaardgedrag), en `MonthlyTrendBars` kreeg een
nieuwe `groeit`-prop die zijn `ResponsiveContainer` op `height="100%"` zet binnen een `flex-1`-
wrapper, in plaats van de vaste 130px. Hogere staven in plaats van dode ruimte — dezelfde afweging
als 17.35, alleen ditmaal is het element dat groeit er wél geschikt voor.

**Kolomverhouding**: `xl:col-span-4`/`xl:col-span-8` (17.37, eerste helft van deze sectie) werd
`xl:col-span-5`/`xl:col-span-7` — 40/60 in plaats van 33/67. De staafbreedte in `MonthlyTrendBars`
ging van `maxBarSize={32}` naar `48` om mee te schalen met de nu bredere kolom.

**Live geverifieerd, licht én donker**, telkens opnieuw gescreenshot op precies het
`.hero-rij`-element. `scripts/check-kaartoverloop.mjs`: alle 15 schermen "niets buiten de kaart",
zelftest vindt de teruggezette bug. `npx tsc --noEmit` schoon, 301/301 tests groen, build groen,
volledige `scripts/gates.sh` groen (POORTEN GROEN).

**Vier rondes bijstelling in totaal (17.34 t/m 17.37) op dezelfde opener** — telkens op basis van
een concrete schermafbeelding of schets, nooit een nieuwe blinde gok. Nog niet gestart: de "2e
laag" (Jaaroverzicht 2026, Waar het budget landt) in dezelfde verdichte stijl, en dezelfde
behandeling op Meta/LinkedIn/cross-channel/God View.

### 17.38 De opener naar Meta: "moeten we dit op andere pagina's voortzetten?" — "ja"

Na vier rondes op Google: "is alles hieronder nu ook in de nieuwe stijl?" (nee — alleen de
opener) en "moeten we dit op andere pagina's voortzetten?" Geadviseerd en gekozen: eerst het nu
uitgekristalliseerde openerpatroon naar de andere kanalen, de "2e laag" pas daarna in één ronde
over alle pagina's — niet viermaal apart uitvinden.

**Meta's opbouw verschilt fundamenteel van Google's.** Bij Google stonden KPI's, pacing, kaart en
donut al als losse componenten naast elkaar (`PacingMonitor`, `MetricCards`, `GeoBreakdown`,
losse donuts) — precies het materiaal om een hero uit samen te stellen. Bij Meta (en LinkedIn,
die hetzelfde component deelt) zitten KPI's, pacing, maandgrafiek én de maand-/campagnetabel
allemaal in één monolithisch component, `ChannelPerformance` — geen losse pacing-widget om in de
hero te zetten zonder ook LinkedIn's weergave te raken.

**Bevestigd via `AskUserQuestion`: alleen kaart + donuts in de hero, `ChannelPerformance`
ongewijzigd.** Geen refactor van een component dat twee kanalen deelt zonder expliciete
toestemming. `BreakdownDonuts` (spend/conversies per leeftijd, plaatsing, platform of device,
met tab-omschakelaar) is Meta's natuurlijke equivalent van Google's campagnetype-donut — altijd
gevuld zodra er breakdown-data is, geen kanaalspecifieke leegte.

**Zelfde bouwstenen als Google, hergebruikt zonder wijziging:** `useGeoBreakdown({ clientId,
channel: "meta" })`, `GeoMapCard` (rechts, alleen), `GeoRanglijstCard` (links, onder de donut).
`GeoMapCard`'s `channel`-prop bestond al generiek (`"google"|"meta"|"linkedin"|"blended"`) — geen
enkele aanpassing nodig aan de gedeelde componenten uit 17.36. De oude "Markten"- en "Waar het
budget landt"-Secties op Meta Overzicht zijn vervallen; hun inhoud (`GeoBreakdown` resp.
`BreakdownDonuts`) staat nu in de hero.

**Bijvangst: een echte databug, niet alleen een lege demo-plek.** `BreakdownDonuts` toonde niets
voor demo-greentech. Anders dan de eerdere aanname deze sessie ("browser-demo leest uit
`lib/demo/demo-rows.ts`'s mock-laag") bleek `dbSelect()` (`lib/data-access/client-read.ts`) altijd
de ECHTE Supabase-tabel te lezen via `/api/data/[table]`, ook in `?demo=1`-modus — de mock-laag
wordt alleen gebruikt door de oudere, rechtstreekse `supabase.from(...)`-aanroepen (zoals in
`ChannelPerformance`), niet door `dbSelect()`. `meta_breakdown_daily` had wél een mock-rij in
`demo-rows.ts`, maar nooit een rij in de echte tabel voor `demo-greentech` — en
`scripts/demo/seed-demo-client.ts` (dat de echte tabellen vult) genereerde die tabel nooit.
Precies dezelfde bugklasse als 17.32's `ads_campaign_monthly`-ontdekking, nu op een ander kanaal.

Gefixt: een nieuwe `metaBreakdownDaily()`-generator in `seed-demo-client.ts` (dertien segmenten
over vijf dimensies — plaatsing, platform, device, leeftijd, gender — elk met een scheve
verdeling zodat de donut iets te tonen heeft), niet hergebruikt uit `demo-rows.ts`'s eigen
`META_BD_SEGMENTS` omdat de seed-generatoren en de mock-generatoren twee losse, nooit
gekruiste systemen zijn (seed schrijft naar de echte tabel voor alle niet-demo-consumenten
zoals `dbSelect`; de mock bedient alleen rechtstreekse `supabase.from()`-aanroepen in demo-modus).
Seed opnieuw gedraaid: 780 rijen `meta_breakdown_daily`. Dit is een correctie voor de hele app,
niet alleen voor deze opener — elke andere `dbSelect`-consument van deze tabel (als die ooit komt)
profiteert mee.

**Live geverifieerd, licht én donker**, `.hero-rij`-element. `scripts/check-kaartoverloop.mjs`:
alle 15 schermen "niets buiten de kaart", zelftest vindt de teruggezette bug. `npx tsc --noEmit`
schoon, 301/301 tests groen, build groen, volledige `scripts/gates.sh` groen (POORTEN GROEN).

**Nog niet gestart: LinkedIn en cross-channel** (zelfde patroon, zelfde componenten, geen nieuwe
architectuur nodig) en de "2e laag" op alle vier de kanalen.

### 17.39 De opener naar LinkedIn: derde kanaal, dezelfde vier bouwstenen

Letterlijk dezelfde ingreep als 17.38 op Meta: `useGeoBreakdown({ clientId, channel: "linkedin" })`
één keer aangeroepen, `BreakdownDonuts` + `GeoRanglijstCard` links, `GeoMapCard` alleen rechts. De
oude "Markten"- en "Wie het te zien krijgt"-Secties zijn vervallen. `BreakdownDonuts` toont hier
functie/senioriteit/industrie/bedrijfsgrootte i.p.v. Meta's leeftijd/plaatsing/device/platform/
gender — zelfde component, `BREAKDOWN_DIMENSIES["linkedin"]` regelt het verschil, geen aparte code.

**Een tweede, andere databug dan bij Meta.** De donut toonde rauwe URN's
("urn:li:function:demo-edu") in plaats van leesbare labels ("Education"). Niet dezelfde oorzaak
als 17.38's `meta_breakdown_daily`-gat: `linkedin_demographic_daily` was al gevuld, en de
labeltabel (`linkedin_urn_labels`) ook — alleen elk met een EIGEN, los bedachte set URN's die
elkaar nooit raakten.

`BreakdownDonuts` leest de labeltabel via een rechtstreekse `supabase.from("linkedin_urn_labels")`
-aanroep (bewust buiten `dbSelect()` gehouden, zie de kop van die aanroep in de component: een
gedeelde opzoektabel zonder `client_id`, buiten migratie 067's scope). Zo'n rechtstreekse aanroep
gaat in demo-modus wél door `lib/supabase.ts`'s mock-client — anders dan `dbSelect()` (17.38's
bevinding), die altijd de echte tabel leest. Het gevolg: de demografie-rijen zelf kwamen uit de
ECHTE tabel (geseed door `scripts/demo/seed-demo-client.ts`'s `LI_DEMO_FUNCTIONS`, het
[S9]-scenario "75% van de leads uit Education"), maar de labelvertaling kwam uit de MOCK
(`lib/demo/demo-rows.ts`'s eigen, rijkere `LI_DEMO_SEGMENTS` — dertien segmenten over vier
dimensies, met eigen URN's als `urn:li:function:8`). Twee onafhankelijke generatoren voor
hetzelfde concept, die toevallig nooit dezelfde URN's kozen.

**Bewust de mock aangepast, niet de seed.** `LI_DEMO_FUNCTIONS`'s URN's en labels dragen het
[S9]-scenario ("Education" trekt het account, "Operations" is duurder dan het oplevert) — die
tekst staat vermoedelijk elders getoetst (detectors/tests die op "Education" zoeken), dus die
laat ik ongemoeid. `lib/demo/demo-rows.ts`'s `linkedinUrnLabels` kreeg twee extra regels erbij
(`urn:li:function:demo-edu` → "Education", `urn:li:function:demo-ops` → "Operations"), naast de
bestaande dertien — geen van beide sets verwijderd, alleen de vertaling voor de kant die er nog
ontbrak toegevoegd.

**Live geverifieerd, licht én donker** — voor en na de labelfix gescreenshot om het verschil
zichtbaar te bevestigen. `scripts/check-kaartoverloop.mjs`: alle 15 schermen "niets buiten de
kaart", zelftest vindt de teruggezette bug. `npx tsc --noEmit` schoon, 301/301 tests groen, build
groen, volledige `scripts/gates.sh` groen (POORTEN GROEN).

**Drie van de vier kanalen klaar** (Google, Meta, LinkedIn). Nog niet gestart: cross-channel
(`cross-channel-view.tsx`, gebruikt `GeoBreakdown` ook nog atomair) en de "2e laag" op alle vier.

### 17.40-17.42 Google Overzicht herbouwd naar een 2x2-wireframe: eigen schets, drie bijstellingen

Na drie kanalen op hetzelfde hero-rij-patroon (17.34-17.39) kwam er een eigen aangeleverde
wireframe voor Google, inclusief een letterlijke schets ("klant / menu-items / KPI-rij /
[Account Health | Geo] / [Pacing | Graph]") en een uitgeschreven spec met concrete Tailwind-classes.

**Review vooraf, zoals gevraagd, voor er iets werd gebouwd.** Drie punten teruggekoppeld en via
`AskUserQuestion` opgelost:
1. De spec voegde Account Health en de campagnetype-donut samen in één kaart. Teruggeduwd: "twee
   vragen, twee vormen" is een principe dat al elders in deze codebase staat (zie de
   `PacingMonitor`/`MonthlyOverview`-toelichting in `google-view.tsx` zelf, 17.14). Gekozen: twee
   losse, gestapelde kaarten.
2. De spec vroeg `items-stretch` om de kolommen geforceerd gelijk te maken. Dat patroon had deze
   sessie al drie keer een wit gat in een kaart veroorzaakt (17.34, 17.35, 17.37) zodra de content
   links en rechts van nature verschilt. Niet blind toegepast; alleen bijgesteld waar een
   screenshot een echt probleem liet zien.
3. Scope: geldt dit alleen voor Google? Bevestigd — Meta en LinkedIn missen een losse
   Pacing-widget (die zit in het gedeelde `ChannelPerformance`-component, zie 17.38), dus die
   blijven op hun net gebouwde hero-rij-opener staan.
4. Hardcoded `bg-white`/`text-slate-*`-classes uit de spec: vertaald naar het bestaande
   tokensysteem, zelfde afspraak als 17.36/17.38.

**17.40 — de herbouw zelf.** `GoogleView`'s opener werd een 2-koloms grid (`xl:grid-cols-2`,
zonder `items-stretch`): links `HealthBadge` (Account Health, voorheen los bovenaan de pagina) →
`CampaignTypeSplit` (donut) → `PacingMonitor`; rechts de atomaire `GeoBreakdown` (kaart + ranglijst
+ statistieken in één kaart, terug van de gesplitste `GeoMapCard`/`GeoRanglijstCard` uit 17.36) →
`MonthlyTrendBars`. De KPI-rij (`PeriodSummary`, kanaalonafhankelijk, boven de tabs) bestond al en
hoefde niet aangepast — dat zou Meta/LinkedIn/cross-channel meegeraakt hebben.

**17.41 — "als we deze in het gat plaatsen kan de geo map breder" (schets met cirkel om de
ranglijst).** Rechts (kaart+ranglijst samen in `GeoBreakdown`) bleef ondanks de nieuwe kolommen
langer dan links, met een wit gat als gevolg. Ranglijst en statistiekjes verhuisden naar ONDERAAN
de rechterkolom (onder de grafiek), en de kaart werd weer de gesplitste `GeoMapCard` (alleen, dus
breder) -- zelfde bouwstenen als de 17.36-opener, nu alleen in een andere volgorde omdat het gat
ditmaal aan de onderkant zat i.p.v. ernaast.

**17.42 — "de donut en de pacing" omgedraaid.** Een eerste lezing van de volgende schets/cirkel
werd door de eigenaar zelf gecorrigeerd ("het ging om de linker sectie") voordat de verkeerde
aanname gebouwd werd -- de assistent was al aan een wijziging in de rechterkolom begonnen op basis
van de pixelpositie van de cirkel, maar de eigenaar greep in ("nee stop") en gaf de juiste lezing
in platte tekst. Links werd `HealthBadge → PacingMonitor → CampaignTypeSplit` (pacing en donut
omgewisseld). Het resterende hoogteverschil tussen de kolommen is klein geworden maar niet nul; een
voorstel om dat op te vullen met "een kleine lijngrafiek" staat nog open, niet gebouwd zonder eerst
te laten zien hoe klein het gat na deze wissel daadwerkelijk nog is.

**Live geverifieerd, licht én donker**, telkens na elke van de drie stappen apart gescreenshot.
`scripts/check-kaartoverloop.mjs`: alle 15 schermen "niets buiten de kaart", zelftest vindt de
teruggezette bug. `npx tsc --noEmit` schoon, 301/301 tests groen, build groen, volledige
`scripts/gates.sh` groen (POORTEN GROEN).

**Nog open**: of en waarmee het resterende kleine hoogteverschil links/rechts opgevuld wordt.

### 17.43 De lijngrafiek: "ik mis de lijn diagram nog" — en waarom het niet ROAS werd

Antwoord op de openstaande vraag uit 17.42: de eigenaar bevestigde dat de suggestie ("misschien
een kleine lijndiagram") geen vrijblijvend idee was maar een concreet verzoek, geschreven in de
lege ruimte onder de donut op een nieuwe schermafbeelding.

**Nieuw component `components/dashboard/monthly-trend-line.tsx` (`MonthlyTrendLine`)**, zelfde
opzet als `MonthlyTrendBars` (`useForecast`/`computeForecast`, geen tweede
forecast-implementatie, laatste zes maanden, ~130px). Eerste versie gebruikte `forecast.roas` --
inhoudelijk de logische keuze naast Account Health en Pacing (beide gaan over efficiëntie/op-
schema-zijn). Gebouwd, gescreenshot, en toen bleek de lijn bij demo-greentech vrijwel perfect
vlak: geen bug, ROAS is voor deze klant over zes maanden nauwelijks veranderd, en een vlakke lijn
draagt geen signaal.

**Overgestapt op CPA** (`forecast.cpa`, adSpend/conversions) zonder de architectuur te wijzigen --
alleen de metric. CPA volgt dezelfde spend- en conversieschommelingen als de staven rechts en de
"Performance 2026"-grafiek verderop, en toont bij deze klant wél een zichtbare (bescheiden)
golfbeweging in plaats van een rechte lijn.

**Bijvangst tijdens het verifiëren: `fullPage`-screenshots renderden de grafieken leeg.**
Playwright's `page.screenshot({ fullPage: true })` op een lange pagina liet zowel de staven van
`MonthlyTrendBars` als de lijn van `MonthlyTrendLine` volledig verdwijnen (assen en stippen bleven
staan, de data-vormen niet) -- een bekend soort mismatch tussen recharts' `ResponsiveContainer`
(die op `ResizeObserver` leunt) en het stitchen dat `fullPage` doet. Geen bug in de app: dezelfde
pagina, met losse `clip`-screenshots op vaste scrollposities in plaats van `fullPage`, toont beide
grafieken gewoon correct. Verificatie-methode aangepast, geen code aangepast.

**Live geverifieerd, licht én donker.** `scripts/check-kaartoverloop.mjs`: alle 15 schermen "niets
buiten de kaart", zelftest vindt de teruggezette bug. `npx tsc --noEmit` schoon, 301/301 tests
groen, build groen, volledige `scripts/gates.sh` groen (POORTEN GROEN).
### 17.44 KPI-rij kanaalafhankelijk gemaakt + GRT/GRA/GRN-demodata drie keer eerlijker

Twee vragen, allebei over hetzelfde gebrek aan kanaalbewustzijn. Eerst: *"is het niet onlogisch
dat de kanaal filter onder de hoofd kpi rij staat? moet de hoofd kpi rij niet mee bewegen met het
kanaal?"* Onderzoek wees uit: niet alleen stond `ChannelTabs` onder `PeriodSummary` — de KPI-rij
las via `useClientData` altijd Google-cijfers, ook op de Meta/LinkedIn/Alle kanalen-tabs. Geen
"beweegt niet mee", maar het verkeerde kanaal op drie van de vier tabs. Eis van de eigenaar: *"deze
kpi header rij moet standaard alles tonen. bij filtering pas kanaal specifiek."*

**`lib/use-channel-period-data.ts` (nieuw).** Haalt Meta (`meta_account_daily`) en LinkedIn
(`linkedin_account_daily`) rechtstreeks op (dezelfde demo-bewuste `supabase.from()`-weg als
`ChannelPerformance`, bewust ongewijzigd gelaten), telt via `resolveChannelConversionConfig`/
`sumSelectedConversions` (dezelfde selectie als de kanaal-eigen kaart, dus nooit een ander getal
voor dezelfde conversie) op tot een `ClientHistoricalData`. Op `"blended"` (de standaardweergave)
Google+Meta+LinkedIn maand-voor-maand opgeteld, pas getoond zodra alle drie geladen zijn — anders
leest een kanaal dat nog laadt als "dit kanaal presteert niet". `client-dashboard.tsx`: `ChannelTabs`
vóór `PeriodSummary`, data komt nu uit deze hook in plaats van altijd `clientData.data`.

**Waarom dat de tweede vraag blootlegde.** Bij het testen bleek Meta/LinkedIn's `conversion_value`
overal hardcoded op 0 te staan in de demo-brondata — de nieuwe kanaalafhankelijke KPI-rij zou dus
altijd €0 omzet/ROAS tonen op die tabs. Dat viel samen met de eigenaar's eigen, onafhankelijke
klacht: *"waarom is de data in grt, grn en gra exact hetzelfde? mock data moet per klant anders
zijn toch?"* — gevolgd door, na een tussenvraag over scope, de bredere eis: *"zorg mer de data
aanpassingen in de 3 demo accounts, dat het een perfect demo account is wat interessante leuke
analyses uit de 3 sops krijgt."* ("de 3 sops" = weekly/biweekly/monthly, bevestigd via
`components/insights/sop-trigger-buttons.tsx`'s `SOP_CONFIG`.)

**Twee gescheiden demo-systemen, allebei geraakt.** `lib/demo/greentech-mock.ts` (de
`?demo=1`-mock achter `/api/google-ads/client-data`) en `scripts/demo/seed-demo-client.ts` (de
échte Supabase-seed voor de losstaande `demo-greentech`-klant) zijn onafhankelijke bronnen die
"dezelfde fictieve wereld" beschrijven — bevestigd doordat `dbSelect()`-consumenten (bijv.
`campaigns-per-channel.tsx`) altijd de ECHTE database lezen, zelfs in `?demo=1`-modus (eerder deze
sessie al vastgesteld), terwijl raw `supabase.from()`-consumenten in demo-modus wél via
`lib/demo/mock-supabase.ts` op `greentech-mock.ts`/`demo-rows.ts` uitkomen.

- **`greentech-mock.ts`**: `campaignRows()` gaf elke campagne een vaste `share` van ÉÉN gedeelde
  accountcurve — andere schaal, identieke vorm. Letterlijk de klacht. Vervangen door een eigen
  `base`/`aov`/`trend(m)` per campagne: GRT groeit tot april en zakt daarna merkbaar terug (spiegelt
  [S10] hieronder), GRA groeit gestaag het hele jaar (spiegelt [S11]), GRN bestaat pas vanaf maand 4
  en loopt dan snel op vanaf een lage basis (spiegelt [S12]), Brand blijft vlak. Het accounttotaal
  (`currentYearMonthly`, `buildGreentechOverview`) is nu de SOM van de campagnereeksen in plaats van
  een los curve — anders lopen de KPI-rij en de campagnetabel uiteen. Geverifieerd met
  `lib/period/__period_demo_test.ts` (49/49 groen, dezelfde keten als de browser: demo-mock →
  adapter → `ClientHistoricalData` → `slicePeriod`).
- **`scripts/demo/seed-demo-client.ts`**: `GEO_CLONE_SETTINGS` miste een GRN-rij (toegevoegd,
  doel 70 — GRN draait pas 8 maanden); `googleMonthly()` had `value: 0` op elke rij (nu een
  AOV-tabel per campagne, GRA hoogste dealgrootte, GRN laagste — laat Omzet/ROAS eindelijk
  verschillen per beurs in plaats van overal nul); Meta/LinkedIn hadden alleen GRT-campagnes, geen
  GRA/GRN (toegevoegd: `GRA | Awareness US` / `GRN | Lead Gen NA` op Meta, `GRA ABM Americas` /
  `GRN Lead Gen NA` op LinkedIn, LinkedIn-nieuwkomers bewust aan het EIND van `LI_CAMPAIGNS`
  toegevoegd — `liCampaignDaily()` en het `--check`-blok verwijzen naar bestaande entries op index);
  `conversion_value` stond hardcoded op 0 in zowel Meta (`metaBase`) als LinkedIn (`liRow`) — nu een
  AOV-tabel per entiteit/campagne (`metaAov`/`liAov`).
- **Kalenderdrift gevonden en gefixt**: GRT's editiedatum (10 juni) lag inmiddels ín het verleden
  (peildatum 19 augustus), waardoor `pickCurrentEdition()` (`lib/fair/geo-clone-analysis.ts`) de
  editie van dit jaar als AFGELOPEN behandelde en de event-relatieve vergelijking zijn basis
  kwijtraakte ([S10] zakte van "-35% achterstand" naar een schijnbare "-6%"). Editiejaar nu dynamisch
  (`grtEditionPassed` schuift een jaar op zodra 10 juni al voorbij is) — dezelfde klasse fout als de
  `REALIZED_MONTH`-drift die `greentech-mock.ts` eerder al kende, nu ook hier opgelost in plaats van
  een keer geluk te hebben met de kalender.
- **`--check` uitgebreid**: [S12] GRN-beursanalyse (eerste editie, geen vorige om tegen af te
  zetten, draait toch), en voor zowel GRA als GRN een assertie dat `blendedForecast` niet null is —
  bewijst dat de nieuwe Meta/LinkedIn-campagnes ook echt de blended beursprojectie voeden
  (`channelConvPoints`, exact zoals `app/api/analysis/geo-clone/route.ts` ze opbouwt), niet alleen
  los in hun eigen kanaaltabel staan. Alle 15 checks groen; de echte `demo-greentech`-rijen in
  Supabase herzaaid.

**`scripts/demo/seed-geoclone-clients.ts` + `teardown-geoclone-clients.ts` (nieuw).** Vervolgvraag:
*"kan je ook een eigen account id geven aan deze accounts zodat het voor cross account goed
werkt?"* Masterplan 17.20 deed dit al één keer, als wegwerpscript, en ruimde het daarna volledig
op — met de notitie dat het "overwegen waard" was om er een echt, benoemd scriptpaar van te maken.
Dat is dit. Zelfde aanpak (Google-only, GRT/GRA/GRN op campagnenaam gesplitst uit de LIVE
`demo-greentech`-cijfers, de twee schrijflagen uit 17.20 punt 1-2: `*_legacy` + de RPC
`refresh_fact_from_legacy`, plus `ads_account_weekly`/`client_sync_status` voor
`checkDataFreshness()`), maar nu idempotent (delete-dan-insert, herhaald draaien is veilig) en
blijvend in plaats van weggegooid.

Twee bugs onderweg, allebei ontdekt door na elke stap de database terug te lezen in plaats van op
"geen foutmelding" te vertrouwen:
1. **fact_core bleef leeg.** `refresh_fact_from_legacy()` (migratie 078) joint tegen `accounts` op
   `client_id` om `account_id`/`agency_id` te vinden; de `accounts`-rij werd pas ná de RPC-aanroep
   geschreven, dus matchte de join nul rijen. `ads_campaign_monthly_legacy` had 50/25/9 rijen, de
   VIEW `ads_campaign_monthly` (waar alles buiten deze twee scripts uit leest) toonde 0. Volgorde
   omgedraaid: de `accounts`-rij staat er nu vóór de RPC draait.
2. **Teardown zaaide zichzelf opnieuw.** `teardown-geoclone-clients.ts` importeert `GEOCLONE_CLIENTS`
   uit `seed-geoclone-clients.ts` voor de client-id-lijst; dat bestand voerde zijn `run()` echter
   onvoorwaardelijk op module-top-level uit, dus de IMPORT alleen al herzaaide de data vlak vóórdat
   teardown ze weer opruimde — zichtbaar aan interleavende log-regels van twee `run()`'s die
   tegelijk tegen dezelfde database liepen. Gefixt met een `isMain`-guard op `process.argv[1]`.

**Eigen bureau, niet het bestaande "demo"-bureau.** Portfolio-synthese
(`lijstAccountsMetSops`) pakt ALLE `sops_enabled`-accounts van één bureau. `demo-greentech` staat
daar met `sops_enabled: true` (moet ook, anders blokkeren `magSopDraaien()`-checks in
`monthly`/`weekly`/`biweekly` zijn eigen SOP-knoppen — nu net deze sessie rijker gemaakt). Onder
hetzelfde bureau zou een portfolio-run dus 4 "klanten" zien waarvan er één letterlijk de som van de
andere drie is: geen cross-account-demo maar een dubbeltelling. Nieuw bureau `demo-portfolio`
(licentie `growth` — de laagste tier die `/api/analysis/portfolio-synthesis` ontgrendelt, anders
203 op elke synthese-poging), `demo-greentech` blijft ongemoeid onder het oude bureau.

**Geverifieerd, niet aangenomen**: na de fix `ads_campaign_monthly`/`ads_account_monthly` (de
VIEWS) rechtstreeks bevraagd per pseudo-klant — 50/25/9 respectievelijk 25/25/9 rijen, exact
gelijk aan de `*_legacy`-telling. `accounts`-rijen onder het juiste bureau, `sops_enabled: true`,
`demo-greentech` aantoonbaar nog onder zijn oude bureau. `npx tsc --noEmit` schoon, volledige
`scripts/gates.sh` groen.

**De visuele check op `?demo=1` vond drie stapelende bugs in `lib/demo/demo-rows.ts` die geen van
de bovenstaande fixes had blootgelegd** — precies waarom AGENTS.md voorschrijft om een demo-
wijziging ook echt in de browser te bekijken: tsc/tests/build zien alleen of de code klopt, niet of
de cijfers kloppen. Eerste blik op "Alle kanalen": Conversies **+598,6%** t.o.v. vorig jaar. Geen
typefout, drie echte, al langer bestaande gaten in de mockdata die de nieuwe kanaalafhankelijke
KPI-rij voor het eerst zichtbaar maakte doordat niets eerder Meta/LinkedIn/Google in één YoY-
vergelijking optelde:

1. **Meta telde elke conversie dubbel.** `sumSelectedConversions()` (`lib/analysis/channel-
   conversion-config.ts`) telt voor `meta_ads` standaard `conversions + leads` op. `metaAccountDaily`/
   `metaCampaignDaily` zetten `leads: conv` — een kopie van dezelfde waarde in het andere veld, dus
   elke Meta-conversie werd 2x geteld. Dit trof ook `ChannelPerformance`, de al langer bestaande
   Meta-view, niet alleen de nieuwe hook. Gefixt: `leads: 0`.
2. **Meta/LinkedIn bestonden in de mock maar 150 dagen; Google twee jaar.** Een YoY-vergelijking
   (huidige 12 maanden tegen dezelfde 12 maanden vorig jaar) zag Meta/LinkedIn dan alleen in de
   HUIDIGE periode verschijnen — geen eerlijke groei, maar een sprong doordat het kanaal leek "net
   te zijn aangesloten". LinkedIn had geen dag-domein-begrensde formules en kreeg het venster simpelweg
   verlengd naar 730 dagen. Meta's verzadigings-/frequency-formules (`metaSaturationSpend/Clicks`,
   `metaFrequency`) zijn bewust een RECENT verhaal en gaan buiten hun 0..150-domein negatief; daar
   kwam een apart `metaAccountDailyOlder`-blok bij (dag 150–729), vlak/licht groeiend, verankerd op
   `metaDayAgg(150)` zodat er geen zichtbare sprong op de naad ontstaat.
3. **`conversion_value` ontbrak vrijwel overal** (`metaAccountDaily`, `metaCampaignDaily`,
   `linkedinAccountDaily`, `linkedinCampaignDaily`) — altijd `undefined` → `0`, dus Omzet/ROAS
   toonden op de Meta- en LinkedIn-tabs al langer €0/0,00x. Precies de "conversions_value: 0"-vondst
   die masterplan 17.19/17.20's cross-account-test destijds al signaleerde, nu pas gefixt. AOV per
   kanaal/campagne bewust AFGELEID van de eigen spend/conv-CPA op zo'n 1,8-2,2x ROAS (LinkedIn het
   duurste kanaal per lead, zoals het hoort) — eerste poging koos AOV's los van de CPA (Meta 130,
   LinkedIn 260) en gaf 6-10x ROAS, net zo onrealistisch als €0.

**Resultaat, na de fix, op "Alle kanalen"**: Conversies +56,0%, Omzet +73,8%, Advertentiekosten
+43,4%, ROAS 2,09x — een groeiverhaal dat je een klant kan laten zien in plaats van een getal dat om
uitleg vraagt. Per kanaal ook plausibel: Google ROAS 2,22x (CPA €70, Account Health 86/A), Meta
2,05x (CPA €15), LinkedIn 1,92x (CPA €23, met een eigen "jaardoel in gevaar"-signaal — een tweede,
onafhankelijk gevonden verhaal, niet ontworpen). Geverifieerd met Playwright-screenshots op alle
vier de tabs (Alle kanalen/Google/Meta/LinkedIn), in beide thema's zou de volgende stap zijn maar
was voor deze cijfer-fix niet het punt. `scripts/check-kaartoverloop.mjs` groen (de
`ChannelTabs`/`PeriodSummary`-omwisseling is een layoutwijziging). Volledige `scripts/gates.sh`
opnieuw groen ná deze `demo-rows.ts`-wijzigingen.

### 17.45 De klant-SOP-PDF herontworpen: van 18-22 pagina's naar 4, geen interne pijplijn-mechaniek meer

Feedback op de bestaande maand-PDF (gestructureerd doorgegeven, met de opmerking dat een tweede
model — Gemini — meelas): herhaling tussen pagina's, de interne "Operating Detail Layer" (de
AI-pijplijn se eigen traceerbaarheidslaag: `route_task_map`, `hypotheses_and_next_month_proof`,
"Tasks 1, 2 | Steps 1, 6, 7, 13") zichtbaar in een document dat een specialist opent, en lege of
kapotte pagina's. Expliciete instructie: geen nieuwe run, de al opgeslagen, al betaalde data
hergebruiken en alleen de PDF herbouwen.

**Grondoorzaak**: `lib/analysis/sop-pdf-renderer.ts` rendert de volledige gestructureerde
`FinalSopSynthesis`/`OperatingDetailLayer`-uitvoer als een reeks losse markdown-secties, één (of
meer) pagina per sectie "om afkapping te voorkomen" — precies de aanpak die van interne
werkbenaming een zichtbaar PDF-hoofdstuk maakt. De rijke, al-beschikbare velden
(`recommendations[]`, `tasks[]`, `supporting_evidence[]`) werden nergens direct gebruikt; de PDF
was een tekstdump van de synthese, niet een weergave ervan.

**Herontwerp naar 4 vaste pagina's**: Executive focus + een "Prioriteiten"-tabel (Route-badge/
Actie/Stoppen-doorgaan-als, rechtstreeks uit `finalSop.recommendations[]`) op pagina 1; Diagnose
(Onderbouwing/"Dit is NIET het probleem") op pagina 2; Taken met concrete evidence-badges op
pagina 3; een 2-koloms data-dekkingsgrid op pagina 4. De Operating Detail Layer wordt niet meer
gerenderd (blijft een ongebruikte prop voor eventueel later intern gebruik). `stripInternalRefs()`
(nieuw, geëxporteerd en getest) scrubt elke "stap N"/"Steps N"/"Tasks N"-referentie uit elk stuk
tekst dat de PDF in gaat — ook uit al opgeslagen, oudere analyses, niet alleen nieuwe runs.

**Twee vervolgrondes op dezelfde live PDF, dezelfde dag**: een KPI-scope-bug (de "Positief"-tegel
op pagina 1 telde 258 samengevoegde rijen — alle kanalen/testruns van die dag door elkaar, in
plaats van de 8 die bij déze analyse hoorden, want `sop_insights`/`sop_recommendations` hebben wél
een `sop_type`-kolom maar de query filterde er niet op); taakkaarten die de abstracte beslisregel
herhaalden i.p.v. een concreet cijfer te tonen (`findConcreteEvidence()`, nieuw: koppelt een taak
aan de meest ernstige finding op dezelfde entiteit voor een echt cijfer op de badge — geen match,
dan blijft de badge leeg, nooit een verzonnen getal); de data-dekkingsappendix werd een lopend
tekstblok i.p.v. een compact grid (`parseCoverageLine()`, nieuw, parseert een coverage-regel terug
naar velden voor een 2-koloms raster met statusbadge).

**Getest**: `__sop_pdf_strip_internal_refs_test.ts` (nieuw, groeide deze en de volgende sessies
mee — zie 17.46-17.50). `npx tsc --noEmit` schoon, volledige `scripts/gates.sh` groen, PDF's
handmatig met PyMuPDF gerenderd en met het blote oog bekeken vóór elke commit — niet alleen de
build, ook het document zelf.

### 17.46 Cross-channel, cross-account en God View zichtbaar gemaakt in de PDF — en een conceptuele fout onderweg

Vervolgvraag na 17.45: *"heb je hier de godview en cross account/channel ook in verwerkt?"* Eerste
antwoord was fout en werd door de eigenaar met klem gecorrigeerd: de aanname dat God View
agency-scoped is en dus niet in een klantdocument thuishoort. Dat was een verwarring van God View
(anonieme cross-AGENCY marktbenchmark, `lib/benchmark/god-view.ts`) met portfolio-synthese
(cross-account BINNEN één bureau, `lib/analysis/portfolio-synthesis.ts`) — twee losse concepten.
De echte reden dat God View hoort: *"de monthly sop moeten zich afzetten tegen de grote god view
tabel om de cijfers in perspectief van de markt te plaatsen... hoe kan ik anders voorsprong op de
markt beloven als onze hypotheses en taken voor de accounts niet naar deze zaken kijken."* Ook
bevestigd: dit document gaat nooit naar de klant, het is volledig bureau-intern — dat maakt de
drempel voor wat wél getoond mag worden anders dan bij een klantdocument.

**Ontdekking bij het uitzoeken**: God View was al stil verweven in elke maand-SOP's
hypotheses-stap (`godViewContext()`), alleen nooit als zichtbare PDF-uitvoer. De vraag was dus niet
"moeten we dit toevoegen" maar "hoe surfacen we wat al berekend wordt."

**Ontwerp, na een korte iteratie met de eigenaar over waar (pagina 2 met dekkingsnotitie, of
verweven in de hypotheses — eigen input gevraagd)**: een coverage-badgerij direct onder de
KPI-tegels op pagina 1 (`Dit kanaal` / `Cross-channel` / `Cross-account` / `Markt (God View)`, elk
groen als actief of grijs met een "–" als niet), en een "Bevestigd op meerdere niveaus"-kaart op
pagina 2 die alleen secties toont voor wat daadwerkelijk beschikbaar is — nooit een lege of
verzonnen regel. `SopPdfProps` uitgebreid met `crossChannel`/`crossAccount`/`marketBenchmark`;
`app/api/analysis/pdf/route.ts` haalt ze best-effort op (geen van de drie mag de hoofdexport
blokkeren of vertragen bij een fout).

**Getest**: uitbreiding van `__sop_pdf_strip_internal_refs_test.ts`. `npx tsc --noEmit` schoon,
volledige `scripts/gates.sh` groen, live PDF's bekeken.

### 17.47 God View-testmodus consequent doorgevoerd tot in de PDF, en het datagat er meteen achteraan

De echte k-anonimiteitsdrempel is met de huidige bureaupool nooit haalbaar (zie 17.27) — de nieuwe
markt-badge uit 17.46 zou voor elke demo-PDF dus permanent grijs blijven, zonder ooit te bewijzen
dat het mechanisme werkt. De eigenaar, met klem herhaald (had dit al eerder gezegd, zie de
`?testdrempel=true`-route uit 17.5/17.27): *"HOEVAAK MOET IK NOG ZEGGEN IN TEST MODE MAAKT HET
AANTAL BUREAUS NIET UIT / altijd god view triggeren in een test."*

**`TEST_DREMPELS`** (voorheen alleen inline in `god-view/route.ts`'s `?testdrempel=true`) verhuisd
naar een gedeelde, geëxporteerde constante in `lib/benchmark/cel.ts`.
`lib/analysis/god-view-context.ts` krijgt een `isDemoClientId(clientId)`-check (het `"demo-"`
-voorvoegsel, dezelfde conventie als elders in de codebase) en gebruikt `TEST_DREMPELS` in plaats
van de echte constanten zodra die waar is — zowel in de LLM-prompttekst (`godViewContext()`) als
in de nieuwe, gestructureerde PDF-vergelijking (`fetchGodViewComparison()`). Elke plek die het
resultaat toont, labelt het zichtbaar als **TESTMODUS — niet k-anoniem**, inclusief een amber
waarschuwingszin in de PDF zelf: nooit met een echte marktuitspraak te verwarren.

**Het datagat dat meteen zichtbaar werd**: drempelverlaging alleen loste niets op zolang
`agencies.benchmark_optin_at` op `null` stond (beide demo-bureaus) én zolang `demo-greentech` zelf
geen `bedrijfsmodel`/`niche` had — precies het gat dat 17.27 al signaleerde ("het ONTWORPEN
segment b2b/industrie stond nooit echt in de database, alleen als los functieargument in een
wegwerpscript"). Rechtstreeks in de database opgelost: beide demo-bureaus opt-in gezet, en
`demo-greentech`'s niche dit keer wél echt geschreven — maar niet als het generieke "industrie"
uit 17.27's testscript. De campagne-inhoud (conversieactie "Stand-aanvraag", advertentietekst
"Boek uw stand nu", "GreenTech Amsterdam 2026") wijst ondubbelzinnig op een B2B-vakbeursorganisator
in tuinbouwtechnologie, niet op een industriële fabrikant — dus `bedrijfsmodel: "b2b"`,
`niche: "vakbeurzen"`, evidence-based op de mockdata zelf in plaats van het eerdere,
nooit-geschreven ontwerp herhaald. Op expliciet verzoek ook `demo-grt`/`demo-gra`/`demo-grn` (de
regionale beurseditie-accounts uit 17.20, tot dan toe op "industrie") naar hetzelfde
`vakbeurzen`-segment gezet, zodat alle vier de demo-accounts in dezelfde pool vallen — bevestigd
via een herhaalde PDF-render: het segment ging van "n=1 accounts/1 bureau" naar "n=4 accounts/2
bureaus" zodra alle vier consistent geclassificeerd waren.

**Getest**: `lib/benchmark/__cel_test.ts` uitgebreid met een aparte sectie voor `TEST_DREMPELS`
(een kleine demo-pool die de standaarddrempel afwijst maar de testdrempel doorlaat, voor zowel de
gewone als de strengere combinatiecel). `npx tsc --noEmit` schoon, volledige `scripts/gates.sh`
groen. Live geverifieerd met echte PDF-renders voor en na, niet alleen met de teststand.

### 17.48 PDF-rendering als losse, voltooiing-gatende stap — en een extern geoptimaliseerd prompt afgewezen

Vervolgvraag: PDF-generatie gebeurde tot dan toe altijd meteen bij het klikken op "Download PDF",
met wat er op dát moment toevallig al in de database stond — geen fabricage (de grijze badges uit
17.46 zijn eerlijk), maar wel een race: een klik vlak na Google's maandanalyse, vóór
cross-channel-synthese heeft kunnen draaien, levert een PDF op die **permanent** onvolledig blijft
(hij wordt opgeslagen, nooit live herrenderd bij een volgende view). Eigen voorstel, met
onderbouwing: *"PDF render moet een losse stap zijn... zodra alles binnen is gaat de PDF
renderen."*

**Bewezen patroon, niet nieuw uitgevonden**: 17.25's `triggerCrossChannelSynthesisIfReady()` doet
precies dit al voor de synthese-stap — self-gating, ongeacht welk kanaal als laatste klaar is.
`triggerMonthlyPdfIfComplete()` (nieuw, in `app/api/cron/trigger-sops/route.ts`, nog niet actief
want die cron staat zelf nog niet in `vercel.json`) mirrort dat exact voor de PDF: elke klant-
iteratie checkt zelf of alles voor DIE klant deze cyclus binnen is (eigen actieve kanalen, en bij
meer dan 1 kanaal de cross-channel-synthese) — freshness via `isSopDue()`, niet een exacte
datum-match (die zou breken zodra kanalen op verschillende dagen due worden, heel normaal bij de
cron se standaard `limit=1`-batching). Cross-account (bureau-breed) en God View (een live lookup,
geen taak die "klaar" wordt) blijven best-effort zoals de renderer daar al mee omgaat — hard
blokkeren daarop zou betekenen dat een kapotte sync bij één klant van een bureau de PDF van alle
andere klanten voor altijd tegenhoudt. Bestandsnaam (`SOP-Maandelijks-<analysis_date>`) is de
dedupsleutel tegen dubbel genereren; draait ook los van welk kanaal deze cron-invocatie triggerde,
zodat een klant die gisteren al compleet werd zijn PDF alsnog krijgt.

**De handmatige "Download PDF"-knop blijft bewust ongemoeid** — expliciet bevestigd: *"de knop is
nu om te testen. later is dit een cron die het automatisch naar bestanden moet pushen."* Precies
zo gebouwd: dezelfde `client_files`/"SOP's"-map, geen ander gedrag nodig zodra de cron ooit
geactiveerd wordt.

**Een aangeboden, extern (Gemini+Copilot) "optimalisatieprompt" voor dezelfde PDF-laag afgewezen**,
met concrete onderbouwing in plaats van alleen een gevoel: de prompt was in Tailwind/CSS-Grid-
syntax geschreven terwijl deze PDF's met `@react-pdf/renderer` gebouwd worden (Flexbox-only,
CSS Grid bestaat daar niet) — een sterke aanwijzing dat de code nooit was ingezien. De klacht over
"cijfers los boven labels" was al opgelost (zichtbaar in de net verstuurde PDF's); de gevraagde
harde paginalimiet (weekly exact 2, monthly exact 3 pagina's, via 2-koloms cramming) zou precies
de dichtheid terugbrengen die de 17.45-redesign had weggehaald; en de enige concrete, checkbare
bugclaim ("percentage-formatter in de renderer") bleek bij natrekken niet te bestaan —
`formatEvidenceValue()` doet nergens een `*100`-schaling, het genoemde cijfer kwam uit vrije
LLM-tekst, niet uit renderer-logica. Wel overgenomen: de sloganwissel (triviaal) en het idee van
een groene "geverifieerde marktreferentie"-badge zodra God View ooit met echte, niet-testdata
draait (nu nog niet bouwbaar, die situatie is nog nooit voorgekomen).

**Getest**: live tegen de vier demo-accounts (dry_run en een echte aanroep met `CRON_SECRET`,
lokaal gezet). Onderweg een genuine `.maybeSingle()`-bug in de dedup-check zelf gevonden: die
faalt stil (`data: null`) zodra er al meerdere bestanden met dezelfde naam bestaan — precies de
rommel van het eigen testen — en genereerde daardoor een derde duplicaat i.p.v. te herkennen dat
er al een bestond. Vervangen door `.limit(1)` + lengtecheck. `npx tsc --noEmit` schoon, volledige
`scripts/gates.sh` groen.

### 17.49 Meta en LinkedIn's maand-PDF bleek al die tijd stuk: de poort stond dicht voor data die al klaarstond

Op de vraag *"voldoen we aan de standaard die we willen leveren in de analyses en de presentatie
in de PDF?"* volgde een echte audit i.p.v. een geruststelling: alle negen kanaal/cadans-
combinaties live gerenderd en met het blote oog bekeken. Google's monthly (17.45-17.48) bleek
solide. Meta en LinkedIn's `monthly`-PDF bleken **erger dan de oude, pre-17.45-staat**: 22
pagina's, alle vijf stat-tegels op "0" ondanks dat de database wél echte data had (99 resp. 125
`sop_insights`-rijen voor demo-greentech), en rauwe Engelse veldnamen ("Primary thread") die
17.45 net had weggehaald.

**Grondoorzaak**: `app/api/analysis/pdf/route.ts`'s verrijkingsblok (dat `finalSop`/`findings`/
`recommendations` ophaalt) stond op `sopType === "monthly"` — een letterlijke stringcheck, dus
alleen Google. Meta en LinkedIn's maandanalyses draaien dezelfde `finalizeChannelMonthlySynthesis`
en hadden dus exact dezelfde `structured_monthly_v2`-sectie met een geldige `final_sop` allang
klaarstaan — de route vroeg hem alleen nooit op. Zonder die verrijking viel de PDF terug op het
lege legacy-renderpad (`contentSections`, één sectie per pagina) dat 17.45 voor Google al had
vervangen maar dat voor de andere twee kanalen nooit werd bereikt.

**Fix**: gate op `baseType === "monthly"` (dekt `monthly`/`meta_monthly`/`linkedin_monthly`) i.p.v.
de letterlijke Google-string. De God View-marktbenchmark bleek hetzelfde euvel te hebben —
hardgecodeerd op `"google_ads"`, dus een Meta-PDF zou Google's marktcijfers hebben getoond. Een
kleine `MONTHLY_SOP_TYPE_TO_CHANNEL`-map lost dat op.

**Getest**: live voor/na-renders van alle drie de kanalen (niet alleen tsc/build) — Meta en
LinkedIn gaan van 22 pagina's/overal "0" naar de correcte 4-pagina-vorm, met een kanaal-eigen
marktvergelijking die aantoonbaar andere cijfers toont dan Google voor dezelfde klant (Meta CPA
€25/ROAS 5,20 vs. Google's andere waarden). `npx tsc --noEmit` schoon, volledige
`scripts/gates.sh` groen.

### 17.50 Een nieuwe, zelftestende PDF-kwaliteitspoort — en drie herhalende bugklassen die hij meteen ving

17.49's audit legde ook drie kleinere, herhalende bugklassen bloot, en de vraag *"welke
verbeterkansen zie jij, iets waar je wel achter staat?"* leverde er nog drie op. Alle zes gefixt,
en vastgelegd in een nieuw `scripts/check-pdf-kwaliteit.mjs` — naar het voorbeeld van
`scripts/check-kaartoverloop.mjs`: bewust niet in `scripts/gates.sh` (heeft een draaiende server en
genereert meerdere PDF's, te traag voor de snelle poorten), wel met dezelfde zelftest-eis (een
bewust foute PDF, rechtstreeks met `@react-pdf/renderer` gebouwd, moet door de detector gemarkeerd
worden — anders controleert hij iets anders dan hij beweert).

1. **Dubbele bestanden in Bestanden.** Elke herdownload/herrun schreef een nieuwe `client_files`-
   rij zonder de bestaande (zelfde naam, analysis_date-gekeyd) op te ruimen — `upsert:true` gold
   alleen voor de storage-upload, nooit voor de databaserij. Gefixt op alle drie de schrijfpaden:
   de PDF-route, `voerSopUit()` (cron) en de handmatige knop se `uploadSopFile()`.
2. **Een `→` werd een los apostrofteken.** Helvetica (de PDF-basisfont) kent geen WinAnsi-glyph
   voor U+2192. Toegevoegd aan `lib/analysis/sanitize.ts`'s al bestaande `MOJIBAKE_MAP`, naast de
   al bestaande no-em-dash-regel — `fixMojibake()` draait bij elke LLM-aanroep aan de bron, dus dit
   werkt met terugwerkende kracht op al opgeslagen tekst.
3. **Een ruwe clientId in LLM-tekst** ("demo-greentech Account blijft relatief gezond"). De
   analyse-prompt geeft de LLM nooit een leesbare klantnaam mee, alleen de ruwe `clientId` — een
   fix in de promptlaag raakt een 3000+ regel pijplijn, dus i.p.v. daarvan een verdedigingslaag aan
   de renderkant: `replaceRawClientId()` vervangt elke letterlijke match, toegepast via een nieuwe
   `scrub()`-wrapper op alle plekken waar LLM-tekst de PDF ingaat.

**De poort zelf vond meteen een vierde, nog onbekende bug** toen hij werd uitgebreid met de vier
nooit-geteste combinaties (Meta/LinkedIn weekly + biweekly, op uitdrukkelijk verzoek nagelopen):
de "Stap N"-scrub van punt hierboven dekte alleen de afgesplitste `##`-kop, niet een `###`
middenin de BODY-tekst of een losse regel als "TOP 3 BEVINDINGEN STAP 1:" — `cleanMarkdown()`
zelf verwijdert geen stapreferenties. Twee plekken hadden dit gat (de `contentSections`-renderloop
en de "Samenvatting"-kaart op pagina 1), allebei nu ook via `scrub()`. Poort uitgebreid van 4 naar
12 combinaties (alle 3 kanalen × monthly/weekly/biweekly, plus de drie single-channel
demo-klanten demo-grt/gra/grn — de meest voorkomende klantvorm, die tot dan toe buiten beeld
bleef).

**Getest**: alle 12 combinaties + de zelftest groen, met een volledige tekst-scan (alle matches,
niet alleen de eerste) — 0 bevindingen. `npx tsc --noEmit` schoon, volledige `scripts/gates.sh`
groen.

### 17.51 De afgekapte biweekly-analyse: finish_reason werd nergens gecontroleerd

Bijvangst van 17.50's grondige controle: `demo-greentech`'s opgeslagen biweekly-analyse eindigde
letterlijk midden in een zin ("...CPA ontwikkelt zich afwijkend... Dit lig[t]", 1369 tekens
totaal) — zowel op de samenvattingskaart als op de volledige-analysepagina, dus geen renderfout
maar een brontekst die al onvolledig was vóórdat de PDF hem ooit zag. Op de vraag "zeker
uitzoeken" volgde een echte grondoorzaak, geen aanname.

**Grondoorzaak**: `callOpenRouter()` (`lib/analysis/openrouter-client.ts`) haalde alleen
`data.choices[0].message.content` op en behandelde elke HTTP-200-respons als geslaagd — ongeacht
`finish_reason`. Een provider die de completion afbreekt op `max_tokens` (`finish_reason:
"length"`, geen inhoudelijk einde) werd dus stilzwijgend als succesvolle, complete analyse
opgeslagen. Precies zo kon deze biweekly-rij ontstaan, waarschijnlijk maanden geleden, zonder dat
er ooit een foutmelding was blijven staan.

**Fix**: bij `finish_reason === "length"` gooit de call door i.p.v. de afgekapte tekst terug te
geven. Dat valt in de al bestaande catch-hieronder, die onbekende fouten al als retrybaar
classificeert (`classifyLLMError`) en met dezelfde backoff opnieuw probeert — geen aparte
retrytak nodig, en op de laatste poging faalt de aanroep dan ook ECHT i.p.v. een halve analyse als
geslaagd te loggen. Zelfde functie, zelfde bestand als een al bestaand, aangrenzend gat (leeg
antwoord i.p.v. afgekapt antwoord — zie de reasoning-budget-toelichting bij `reasoningMaxTokens`
in ditzelfde bestand): nieuwe testsectie toegevoegd aan het bestaande testbestand i.p.v. een los
bestand te schrijven, 4 nieuwe assertions, 14 totaal, allemaal groen.

**Wat dit niet doet**: het al opgeslagen, kapotte demo-record zelf blijft ongewijzigd staan — dit
fixt het mechanisme voor toekomstige runs, niet met terugwerkende kracht bestaande rijen. Het
opnieuw genereren van die ene analyse kost een echte, betaalde LLM-call en stond bij het schrijven
van deze sectie nog open.

**Onderweg, eigen fout, met opzet niet weggelaten**: bij het herstellen van een stale-git-cache
(dit hele deel van de sessie, meerdere keren — zie de bekende `git fetch --prune` +
`git reset --hard`-procedure) werd de reset een keer gedraaid zonder eerst te stashen, waardoor de
net geschreven fix tijdelijk verloren ging. Bleek bij het herstellen bovendien dat
`__openrouter_client_test.ts` al bestond met een verwant maar ander, eerder gefixt gat
(leeg-antwoord-detectie) — een tweede, los testbestand op dezelfde naam was bijna per ongeluk
ontstaan. Hersteld door de fix opnieuw (en ditmaal correct, bovenop de echte bestaande code) toe
te passen en de nieuwe tests als sectie 7 in het bestaande bestand te zetten.

### 17.52 De geo-kaart die stil verdween: `return null` bij één land, in de nieuwe opener

Op "wat mis ik nog in mijn overzichten" volgde een concrete klacht: de geo-kaart ontbreekt.
Grondoorzaak zat in `components/dashboard/geo-map-card.tsx` en `geo-breakdown.tsx`: beide gaven
`if (eenLandOfMinder) return null;` (`lib/geo/use-geo-breakdown.ts`, `countries.length <= 1`).
Voor een Benelux-bureau met veel NL-only klanten is één land de norm, niet de uitzondering — en
`GeoMapCard` zit specifiek in de nieuwe 2x2 Overzicht-opener (17.36+), dus juist daar viel de kaart
weg zonder kop, zonder melding, niets dat zegt waarom.

**Fix**: nieuwe gedeelde component `components/dashboard/geo-empty-state.tsx`
(`GeoEnkelLandKaart`) toont bij één land het land zelf plus de kerncijfers
(vertoningen/klikken/conversies) in plaats van niets. Gedeeld tussen `GeoBreakdown` en
`GeoMapCard`; `GeoRanglijstCard` laat een enkel land bewust wél stil vallen — een ranglijst van
één rij heeft niets om te ranken en zou naast deze kaart pure herhaling zijn.

**Geverifieerd**: single- en multi-country case op de nieuwe opener-locatie via screenshots (geen
regressie voor multi-country klanten), `scripts/check-kaartoverloop.mjs` schoon op alle 15
pagina's inclusief zijn zelftest, `grep -rn eenLandOfMinder` bevestigt geen 4e stille consument,
tsc/tests/build groen via `scripts/gates.sh`.

### 17.53 De [S10] GRT-beursanalyse faalde 19 van de 365 dagen per jaar — datumdrift, nu root-cause

17.51 legde de bevinding uit 16.3 vast zonder hem op te lossen: "[S10] faalt in de huidige
`--check`-run (delta -0,06 i.p.v. de ontworpen ~-35%), vermoedelijk datumdrift ... niet opgelost."
Op "zeker uitzoeken" volgde toen alleen het `finish_reason`-gat; deze sectie lost het GRT-gat zelf
op, met een echte grondoorzaak in plaats van de eerdere gok.

**Reproductie**: een standalone dagsweep (`analyzeGeoClone` rechtstreeks aangeroepen met elke
`TODAY`-waarde over een heel jaar, exact dezelfde opbouw als `seed-demo-client.ts`) toont het gat
scherp: 19 van de 365 dagen (11-29 juni) geven `actionNeeded: false` met een lege "0 vs 0"-
vergelijking, i.p.v. de ontworpen `-35%`. Op 17 augustus zelf viel dit niet in dat venster — de
"-0,06"-waarde die toen genoteerd werd is dus een ander symptoom van dezelfde onderliggende
broosheid, niet ditzelfde 19-dagenvenster; met de huidige code en TODAY op de dag van dit schrijven
(20 augustus) gaf `--check` juist de volledig correcte `-0.35` terug — precies waarom dit een
datumdrift-bug is: hij faalt niet consistent, hij faalt op SOMMIGE dagen, en "het werkt vandaag"
bewijst niets over morgen.

**Grondoorzaak**: `grtEditionPassed` (regel ~340) laat de editie-lijst voor GRT DIRECT de dag na
10 juni een vol jaar vooruit springen (`pickCurrentEdition` in `lib/fair/geo-clone-analysis.ts`
kiest dan meteen de editie van volgend jaar als "huidig"). Het nieuwe vergelijkingsvenster
(`campaignStartDate` = editiedatum + `FAIR_DURATION_DAYS` + 1) begint dan nog maar enkele dagen
terug, en de enige beschikbare maandpunten staan op de 1e van de maand — buiten het
"gelijke-dagen-uit"-venster van `alignEditionsAtEqualDaysOut()` tot het eerstvolgende maandpunt
daadwerkelijk bereikt is. Zowel de nieuwe "huidige" editie als het equivalente punt in de "vorige"
editie tellen dan `0` op, dus `deltaPct` wordt `null` (of de vergelijking valt zelfs helemaal weg)
in plaats van de opgebouwde `-35%` te tonen. Dit is geen bug in `lib/fair/geo-clone-analysis.ts`
zelf — die rekent correct "gelijke afstand tot de beurs" uit — maar in hoe de demo-editielijst
bepaalt WANNEER ze naar de volgende editie omschakelt.

**Fix**: 35 dagen respijt toegevoegd voordat de editie-lijst omschakelt
(`addDays(`\${year}-06-10`, 35) < TODAY` i.p.v. `` `\${year}-06-10` < TODAY``). Tot 15 juli blijft
`pickCurrentEdition` daardoor terugvallen op de editie die net is geweest — bijna een vol jaar
opgebouwde data, een eerlijke terugblik — en pas daarna schuift de vergelijking vooruit naar de
volgende editie, op een moment dat er al minstens één maandpunt in het nieuwe venster staat.

**Geverifieerd**: dezelfde dagsweep opnieuw gedraaid met de fix, nu over 3 jaar (incl. het
schrikkeljaar 2024) i.p.v. 1: 0 van de 1095 dagen wijkt nog af. `seed-demo-client.ts --check` op de
dag van schrijven blijft `-0.35` geven, alle overige scenario's (S1-S13) ongewijzigd groen.
tsc/tests/build groen via `scripts/gates.sh`.

**Wat dit niet doet**: geen nieuwe permanente geautomatiseerde datumsweep-test toegevoegd aan de
testsuite — dit is mock-datagegeneratie voor de demo-klant, geen productiepad, en de sweep zelf
(365-1095 losse `analyzeGeoClone`-aanroepen) hoort niet thuis in de dagelijkse testrun. De
verificatie staat hier vastgelegd zodat ze niet nogmaals losstaand hoeft te worden bewezen; een
toekomstige wijziging aan `grtEditionPassed`/de editielijst-opbouw moet dezelfde sweep opnieuw
draaien voor hij verandert.

### 17.54 De afgekapte biweekly-analyse alsnog geregenereerd — en een lokale-cache-incident onderweg

17.51's laatste open punt ("het opnieuw genereren van die ene analyse kost een echte, betaalde
LLM-call en stond nog open") is nu gedaan. Bevestigd via een directe DB-query welke rij precies
kapot was: de Google `biweekly` van demo-greentech (18 augustus, 1369 tekens, brak af op "Dit
lig[t]") — Meta- en LinkedIn-biweekly waren al intact.

**De OpenRouter-sleutel uit 17.1 bleek inmiddels ingetrokken** (`401: "User not found"` — het
eigen antwoord van OpenRouter voor een sleutel die niet meer aan een account hangt, geen
netwerk- of proxyfout), precies zoals 17.1 destijds al aanraadde ("moet geroteerd worden"). De
eigenaar gaf een nieuwe sleutel, rechtstreeks in de chat — geverifieerd tegen
`GET /api/v1/auth/key` (`expires_at: null`, $26,75 van $30 resterend) voor er iets mee gedraaid
werd.

**Onderweg, eigen fout, met opzet niet weggelaten**: de eerste regeneratiepoging met de nieuwe
sleutel leverde een output van 0 tekens op — 32.430 tokens verbruikt, niks opgeslagen. Verklaring
bleek geen nieuwe bug maar een lokale-cache-incident: `git log` toonde de werkkopie vast op
`ab6bc44` ("masterplan 17.24"), een commit van RUIM voor 17.45-17.53 — inclusief de
`finish_reason`-check uit 17.51 zelf. Bevestigd met `git fetch` + `origin/...` rechtstreeks
bekijken dat GitHub wél op de juiste stand stond (t/m 7449217, sectie 17.53's [S10]-fix incluis);
alleen de lokale checkout was teruggevallen, vermoedelijk door dezelfde sandbox-hik die deze
sessie al vaker trof. Gevolg: de regeneratie draaide zonder het te weten tegen code van vóór de
`finish_reason`-fix, en herhaalde dus exact het 17.51-gedrag (een afgekapte respons stil als
succesvol opslaan) op een gloednieuwe call. Hersteld met `git reset --hard origin/...` (geen
ongecommit werk verloren; `.env.local` staat buiten git) en een schone `next build` vóór de
tweede poging.

**Tweede poging, tegen de echte code**: het primaire model (`anthropic/claude-sonnet-5`) liep
kennelijk weer tegen `finish_reason: "length"` — precies waarvoor de fix bestaat: i.p.v. dat stil
te accepteren gooide de call door, `callLayer()` viel terug op het laagspecifieke fallback-model
(`google/gemini-3.7-flash`), en dat leverde een volledige, correct afgesloten analyse (10.260
tekens, 9 bevindingen, 8 aanbevelingen, 10 taken, `saved: true`). De 17.51-fix werkt dus niet
alleen in theorie: hij heeft binnen dezelfde sessie een tweede, verse afkapping daadwerkelijk
opgevangen in plaats van opnieuw stil te falen.

**Wat dit niet doet**: de oude, kapotte 18-augustus-rij is niet verwijderd — hij staat historisch
nog in `sop_analysis_output`, maar wordt door geen enkele "laatste analyse"-query meer opgepikt
(andere `analysis_date`, de nieuwe 20-augustus-rij is recenter). Opruimen kan, is hier bewust niet
gedaan zonder het te vragen.

### 17.55 Feedbacklijstje verwerkt: kwaliteitsaudit + 14 punten, elf commits (20 augustus)

Twee gecombineerde verzoeken van de eigenaar: (1) een kritischere blik op de vijf schermen die
een eerdere sessie "matcht het design al" noemde — is dat ook kwaliteitsniveau, niet alleen
functioneel; (2) een los feedbacklijstje van 14 genummerde punten, verzameld tijdens het zelf
doorklikken van de live app. Elk punt eerst geverifieerd tegen de HUIDIGE code (drie parallelle
Explore-agents + een eigen dark-mode-check + een AskUserQuestion-ronde om vier open vragen te
sluiten) voor er iets werd opgepakt — een deel bleek al gefixt, een deel een echte bug, een deel
een nieuwe featurewens, een deel te vaag om blind op te pakken. Branch
`redesign/dashboard-map-credits-campaign-types`, PR #28, elf commits (`7491a6b`..`a9647cd`).

**Tier 1 (`7491a6b`) — vijf kleine, veilige bugfixes in één commit:**
- Logo linkte nergens naartoe (`sidebar.tsx`): `SidebarLogo` + wordmark in een `<Link
  href="/vandaag">`.
- Datumfilter sloot niet bij een klik ernaast (`period-selector.tsx`): ontbrekende
  outside-click-hook toegevoegd, hetzelfde patroon als `user-menu.tsx`.
- `TrackingAlert` had geen dismiss-knop; nu een X met lokale dismissed-state, gereset per
  `clientId`.
- Een geaccepteerde hypothese maakte in `proposal-queue.tsx decide()` geen sprint-item aan — de
  derde van drie goedkeuringspaden en de enige die dit miste (`sprint-planning.tsx` en de
  maandelijkse-hypotheses-route deden het al wel).
- **Doelen & voortgang-metricbug**: `dgm-view.tsx computeTrajectStatus` en
  `lib/health-score.ts` gebruikten altijd `conv = forecast.conversions.kpi`, nooit de
  al-berekende `rev`/`mainMetric` — de rood/oranje/groen-status van een omzet- of ROAS-gedreven
  klant werd dus op conversies beoordeeld. Root cause van de "61% behaald maar 35%
  achterlopen"-tegenstrijdigheid die de eigenaar zag: twee verschillende, niet-tijd-gecorrigeerde
  metrics zonder onderscheidend label. Gefixt met een echte metric-selectie plus bijschriften
  ("nog niet tijd-gecorrigeerd", "verwachte afwijking obv. huidige trend").

**Tier 2 (`dbaf23b`) — kanaalkleuren consistent.** Twee samenlopende bugs: kanaalbadges
(`lib/insights/channel-of.ts`) en grafiekkleuren (`lib/branding/chart-colors.ts`) gebruikten twee
losse kleursystemen (Meta was oranje in grafieken, indigo in badges), én de grafiekkant was
index-/data-order-gebaseerd i.p.v. kanaal-identiteit-gebaseerd (herordenen verkleurde alles).
Nieuwe vaste toewijzing `CHANNEL_CHART_COLOR`/`categoricalColor()` binnen het bestaande
kleurenblind-gevalideerde 8-kleuren-palet — geen nieuwe kleur verzonnen.

**Tier 3, twee commits — klikbaarheid:**
- `fbbe2e9`: Jaaroverzicht-kaartjes klikbaar. `MetricCards` en `PerformanceChart` deelden nog
  geen state; nu een optioneel controlled-with-fallback-patroon
  (`metric`/`onMetricChange`-props met een interne fallback) zodat een klik op een KPI-kaart de
  grafiek eronder naar diezelfde metric stuurt, zonder de twee componenten voor hun andere
  aanroepers te breken.
- `6a391b1`: week/maand-cellen klikbaar. Expliciete eis van de eigenaar: "een layover/popup met
  de data van die periode — niet een pagina-refresh, niet een nieuw tabblad." Nieuwe, lichte
  `PeriodPopover` (geen dialoglibrary bestond al) gewired in zowel `monthly-overview.tsx` als de
  beurs-specifieke `fair-weeks-overview.tsx`. Voor het laatste was er geen gedeelde numerieke
  index over de vier metrics (elke metric berekent zijn eigen `weeklyPoints` onafhankelijk) — de
  koppeling loopt daarom op `weekStart`-string i.p.v. array-index.

**Losse feedbackpunten, één commit elk:**
- **Punt 24** (`deda99c`): sparkline vs. percentage leken tegenstrijdig, maar zijn twee
  legitiem verschillende vergelijkingen — de sparkline toont het verloop BINNEN de periode, het
  percentage vergelijkt MET de vorige periode. `Kerncijfer` had het `waartegen`-label hiervoor al
  (elders gebruikt: "vs vorige 28d"), `PeriodSummary` gaf het alleen nog niet door.
- **Punt 27** (`1bf6e2b`): God View-teaser voor bureaus zonder platformtoegang. Nieuwe kaart
  onderaan `TodayFeed` (niet in demo-modus — daar staat al een eigen demo-banner), zelfde
  tabelvorm als `AgencyGodView`'s "Portfolio per segment", vervaagde FICTIEVE cijfers en een
  slotje. Bewust geen echte-maar-vervaagde data (met screenshot-scherpmaak-trucs te
  reconstrueren) — losstaande voorbeeldrijen die nooit uit een query komen.
- **Punt 12** (`5065a89`, layout-correctie in `0374110`): notities gesplitst in notities en
  to-do's. `client_notes` krijgt twee kolommen (`is_todo`, `done`) via migratie
  `100_client_notes_todo.sql` — **nog niet gedraaid tegen de database**, zie de open-punten-lijst
  onderaan deze sectie. Checkbox-afvinken, een "Taken open"-teller in de Vandaag-pols (aparte
  cross-client telling in `useTodayFeed`, degradeert netjes naar 0 als de migratie nog niet
  gedraaid is). Eerste versie stapelde to-do's boven notities; de eigenaar corrigeerde dit naar
  een 50/50-tweekoloms-indeling over de volle breedte.
- **Punt 29+31, deel 1** (`df36f0f`): `PmaxNetworkSplit` — al met zoveel woorden gemarkeerd als
  PMax-only in zijn eigen code-commentaar — verhuisd van de algemene Overzicht-pagina naar de
  Campagnes-tab se PERFORMANCE_MAX-selectie, naast `PmaxAssetCoverage` (dezelfde eerdere
  verhuisredenering).
- **Punt 29+31, deel 2** (`68d85e9`): Meta/LinkedIn-campagnetypes met dedicated inzichten. Bij
  onderzoek bleek de echte objective-taxonomie al te bestaan —
  `lib/meta/campaign-types.ts` (6 ODAX-objectives) en `lib/linkedin/campaign-types.ts` (7
  objectiveTypes), allebei compleet met per-objective evaluatiecriteria en de reden waarom elke
  metric ertoe doet, maar **nul aanroepen buiten het eigen bestand**. Nieuwe
  `lib/meta|linkedin/objective-breakdown.ts` groeperen campagnes per objective en rekenen de
  criteria uit tegen echte dagdata (optelbare grootheden sommeren; verhoudingen met optelbare
  componenten NA het optellen herberekenen uit de sommen, niet middelen over dagen — anders weegt
  een dag met 10 impressies even zwaar als een dag met 10.000). Gedeelde presentatielaag
  `components/dashboard/objective-insights.tsx` (tabs + campagnelijst + metric-kaarten met
  tooltip); metrics zonder kolom in het schema tonen eerlijk de `checkInAds`-tekst i.p.v. een
  geraden cijfer. Geen scoregrafiek zoals Google's Search/PMax-scorecard — dertien objectives
  (6+7) een eigen gewogen scoresysteem geven is een aparte bouwronde, dezelfde reden waarom
  Display/Shopping-scorecards nog niet gebouwd zijn. Eigenaar wees na deze commit terecht op een
  terminologiefout in de oorspronkelijke vraag: "Advantage+" is geen campagnetype naast Reels,
  maar een automatiseringsniveau dat dwars door de objectives loopt; Reels is een plaatsing (al
  gedekt door `BreakdownDonuts`), geen apart type.
- **Punt 20** (`a9647cd`): niet de tab-VOLGORDE in klant-instellingen bleek het probleem (eerste
  aanname, door de eigenaar gecorrigeerd), maar de INVULLING — drie van de vier tabs behandelen
  precies één onderwerp, "Doelen & meten" had er zeven op één lange scroll staan, inclusief de
  GA4- en Search Console-koppelconfiguratie. Die twee horen structureel bij "configureer een
  al-gekoppelde databron voor deze klant" (zoals Merchant Center dat al doet op "Account & markt"),
  niet bij "stel een doel". Verhuisd; Doelen & meten bevat nu alleen nog doelen/conversies.

**AI Max** (nieuw Google Ads-campagnetype, door de eigenaar genoemd) staat nergens in het schema
— geen kolom, geen sync ervoor, geen UI-taak maar een nieuwe databron bouwen. Op eigen verzoek
uitgesteld.

**Tier 4 (dichtheid/lettergrootte) — gepauzeerd, niet gestart.** De eigenaar bevestigde nogmaals
dat 100% browserzoom te groot oogt en 75% beter. Een POC zonder codewijziging (dezelfde pagina op
100% vs. 75% zoom via Playwright gescreenshot, direct vergeleken) is naar de eigenaar gestuurd ter
bevestiging van de richting. Belangrijke ontdekking daarbij: er bestaat geen gedeelde
`Card`-component in deze codebase — elke kaart herhaalt zijn eigen paddingklasse (`p-5
shadow-sm` e.d.) in 20-24 losse bestanden. Een echte implementatie is dus geen bevat-tot-2-schermen
POC maar een mechanische sweep over de meeste kaartcomponenten van het dashboard. De eigenaar was
na de zoom-vergelijking nog niet zeker; werk hierop is gepauzeerd tot een duidelijk akkoord.

**Nog open na deze ronde:**
1. **Tier 4 (dichtheid)**: gepauzeerd, zie boven — wacht op een duidelijk akkoord voor de
   mechanische sweep begint.
2. **Display/Shopping-scorecards** (tweede helft van punt 29+31, expliciet altijd al buiten
   scope van deze ronde): nog niet gebouwd, code zegt dit zelf met zoveel woorden — te weinig
   echte data om zonder gok te bouwen. Apart te plannen.
3. **AI Max**: uitgesteld op verzoek van de eigenaar.

**Migratie 100 inmiddels gedraaid.** Deze sandbox had geen `SUPABASE_ACCESS_TOKEN` — de
auto-mode-classifier blokkeerde de directe DDL-aanroep tegen de live database (terecht: een
schemawijziging op productiedata) toen de eigenaar de sleutel tijdens deze sessie gaf. SQL uit
`scripts/migrations/100_client_notes_todo.sql` is daarom aan de eigenaar gegeven om zelf te
draaien in de Supabase SQL-editor; bevestigd via `information_schema.columns` dat `is_todo` en
`done` nu op `client_notes` staan. Het to-do-systeem uit punt 12 werkt daarmee tegen echte data.

**Verificatie, elke commit los**: `npx tsc --noEmit -p .`, `npm test -- --run` (306→308 tests,
altijd groen), `node scripts/check-hygiene.mjs` (992 bestanden, groen), Playwright-screenshots op
de demo-klant (`?demo=1`) in licht én donker voor elke visuele wijziging, `git checkout --
tsconfig.json` voor elke commit (`next dev` herschrijft dit bestand als bijeffect — nooit
meegecommit).

### 17.56 God View Premium, Prognose-pariteit Meta/LinkedIn, Bevindingen 4x ingekort (21 augustus)

Vervolg op 17.55: de eigenaar deed zelf een testronde op de live preview en stuurde een tweede,
grote feedbacklijst (6 genummerde punten) plus een verzoek om fictieve bureaus in de
productiedatabase te zetten om de God View k-anonimiteitsgate tijdens de bouwfase te omzeilen.
Dat laatste is tweemaal afgewezen (contaminatie van live sessies tijdens het venster vóór
opruiming, en een directe schending van de vertrouwensdoctrine — nergens gefabriceerde cijfers
als echt presenteren), met een concreet, gelijkwaardig alternatief in de plaats.

**God View Premium (punt 2 — churn-indicator + cross-agency ratio's, "premium voor C-level/sales")**

Bij onderzoek bleek een groot deel van de gevraagde infrastructuur al te bestaan, alleen zonder UI:

- `lib/benchmark/cel.ts` heeft al `TEST_DREMPELS` (1 account/1 bureau) en
  `/api/platform/god-view?testdrempel=true` bestond al als test-route — beide expliciet door de
  eigenaar goedgekeurd op 17 augustus ("anonimiteit in de testfase boeit me niet"). Dit is de
  eigen, eerder afgesproken uitweg voor precies dit scenario, en een stuk beter dan fictieve
  bureaus: ECHTE data, verlaagde drempel, altijd zichtbaar gelabeld als TESTMODUS.
- Nieuw: `lib/benchmark/god-view-churn.ts` (+test) — pure functie, telt rood/amber/groen-oordelen
  (`lib/adoptie/code-rood.ts`) per k-anonieme cel. Channel is altijd `"account"`: churn is een
  oordeel over het account, niet per kanaal (in tegenstelling tot god-view.ts's CPA/ROAS).
- Nieuw: `lib/benchmark/god-view-churn-data.ts` — berekent het licht LIVE via `beoordeelKlant()`
  (dezelfde functie als de cron-detectiejob), dus onafhankelijk van of migratie 073 al gedraaid is.
- Nieuw: `app/api/platform/god-view-churn/route.ts` — zelfde ALL_CLIENTS-gate en testdrempel-
  afspraak als de bestaande God View-route.
- Nieuw: `components/terminal/god-view-premium.tsx` — nieuwe sectie in God Mode, twee tabellen
  naast elkaar ("Hoe verhoud je je tot andere bureaus" / "Churn-concentratie per branche"), premium
  gestyled (indigo accent, "PREMIUM"-badge). In demo-modus (`?demo=1`, geen sessie) toont het
  fictieve data op platformschaal (6 bureaus, `DEMO_GOD_VIEW_CELLEN`/`DEMO_GOD_VIEW_CHURN_CELLEN`
  in `lib/demo/god-view-demo.ts`) zodat de module ook zonder genoeg echte bureaus volledig gestyled
  en getest kan worden — geen productiedata gefabriceerd, zelfde patroon als de bestaande
  `DEMO_GOD_MODE_DATA`.

**Migratie-audit (op verzoek: "check welke sql gerund moet zijn")**

Alle 100 migraties gecontroleerd tegen de live database (read-only `information_schema`/
`pg_policies`, niet op basis van de kop-commentaren). Resultaat: 057, 065, 073, 094, 095, 096, 098
bleken ALLEMAAL al toegepast — de koppen van 065/073/096 waren simpelweg nooit bijgewerkt na het
handmatig draaien en zijn nu gecorrigeerd. Voor 073 specifiek: de `code_rood_meldingen`-tabel
bestaat en werkt, maar staat leeg omdat de detectiecron (`evaluate-code-rood`) bewust niet in
`vercel.json` staat (eigenaar, 17 augustus: geen nachtelijke API-kosten, zelf willen testen) — geen
ontbrekende migratie. Enige migratie die NIET gedraaid mag worden: 099 (`security_invoker` op 9
legacy views), want die mag pas ná `O1_AUTH_ENFORCED=true` in Vercel-productie (nog niet gezet
volgens `README_MIGRATIES.md`) — eerder draaien geeft een leeg live dashboard voor elke
sessieloze bezoeker. De eigenaar hield de cron desondanks bewust uit ("geen automatische analyses
zonder mijn weet") — gerespecteerd, niet verder op aangedrongen.

**Item 3 — Meta/LinkedIn Prognose-pariteit + galerij-verdichting losse analyses**

Google's Prognose-tab heeft twee secties (ForecastTable + BudgetScenario, kalenderjaar-YoY-model);
Meta/LinkedIn hadden alleen de kale `ChannelForecast` (run-rate, geen seizoenscorrectie). Een echte
jaarprognose bouwen voor Meta/LinkedIn zou de vertrouwensdoctrine breken (geen meerjarige historie
om seizoen tegen af te zetten), dus:

- `lib/analysis/use-channel-run-rate.ts`: data/model uit `ChannelForecast` geëxtraheerd naar een
  gedeelde hook.
- `components/dashboard/channel-budget-scenario.tsx`: budgetscenario-equivalent (zelfde slider-UX
  als Google's BudgetScenario), op de volgende-maand-run-rate als basis, expliciet gelabeld als
  tempo-indicatie.
- `components/dashboard/channel-forecast-sections.tsx`: dezelfde twee-Sectie-structuur als
  `GoogleForecast`, nu ook voor Meta/LinkedIn.
- Losse-analyses-secties (Analyses-tab): de `SignalAnalysisCard`-instanties van Google/Meta/
  LinkedIn stonden vol-breedte gestapeld; nu in een responsive 2-koloms grid — dichter bij
  Google's `StandaloneAnalyses`-galerij zonder de rijkere componenten (ChannelStructureAnalysis,
  MetaCreativeAnalyses) in datzelfde stramien te persen.

**Item 4 — Bevindingen-pagina: 12.751px → 3.007px demo-hoogte (-76%)**

Root cause: `TasksBlock`'s "AI Analyse taken"-lijst had geen limiet en geen scroll-container (in
tegenstelling tot de legacy-takenlijst eronder) — bij 140 demo-taken was dat alleen al bijna de
hele paginalengte. Nu `useTruncatedList`/`MeerKnop` (`components/ui/disclosure.tsx`), 6 zichtbaar
standaard. `HypothesesBlock` rendert onder "Alle kanalen" tot 3 volledig uitgeklapte kaarten
(Google/Meta/LinkedIn) na elkaar; elke kaart is nu een `CollapsiblePanel`, dicht tenzij er pending
hypotheses in zitten. Bijvangst: de "outcomes"-tab heette "Inzichten" in de vlakke tab-nav maar
"Bevindingen" in de gegroepeerde nav — nu overal consistent.

**Item 5 — KPI-banner alleen op Prestaties (Overzicht)**

`PeriodSummary` stond ook op de "insights"/"outcomes"-tabs met ongescopeerde (Google/blended)
data, terwijl de instantie op "dashboard" al langer correct kanaalgescoped is via
`useChannelPeriodData` (regel 224-227's commentaar: "bij filtering pas kanaal specifiek"). De twee
losse, ongescopeerde instanties zijn verwijderd — de banner staat nu alleen op Overzicht, en daar
toont hij bij een gekozen kanaal al uitsluitend dat kanaal's eigen data.

**Nog open:** losstaande, single-bureau churn-concentratie-per-niche binnen `AgencyGodView` (voor
`performance_marketeer`-gebruikers, die God Mode/God View Premium niet zien) — niet opgepakt deze
ronde, cross-agency-stuk had prioriteit. Display/Shopping-scorecards en Tier 4-dichtheidspas blijven
zoals in 17.55 vermeld.

**Verificatie, elke commit los**: `npx tsc --noEmit -p .`, `npm test -- --run` (308→309 tests,
altijd groen), `node scripts/check-hygiene.mjs` (997 bestanden, groen), Playwright-screenshots op
de demo-klant in licht én donker, `git checkout -- tsconfig.json` voor elke commit.

### 17.57 Churn per segment (single-bureau), Display/Shopping-scorecards, demo-datagaten gedicht (21 augustus, vervolg)

Vervolg op 17.56, dezelfde sessie. Twee resterende punten van de zes-punten-feedback opgepakt,
plus een nieuwe, staande instructie van de eigenaar: "als je data mist in een mock/demo klant,
vul het dan aan" — voortaan toegepast zodra een gat wordt gevonden, niet alleen op verzoek.

**Churn-concentratie per segment, single-bureau (Agency God View)**

Tegenhanger van de cross-agency versie uit God View Premium (17.56), nu voor de eigen portfolio
van één bureau — geen k-anonimiteit nodig, dezelfde bureaugrens als de bestaande "Portfolio per
segment"-tabel:
- `lib/macro/churn-aggregate.ts` (+test): pure aggregator, telt rood/amber/groen/onbekend per
  bedrijfsmodel/niche-segment.
- `lib/macro/run-macro-churn.ts`: berekent het licht live via `beoordeelKlant()` voor elke klant
  binnen de eigen bureaus van de aanroeper.
- `app/api/platform/agency-churn/route.ts`: zelfde capability/tier-gate als agency-macrotrends.
- Nieuwe sectie "Churn-concentratie per segment" in `agency-god-view.tsx`, naast de bestaande
  segmenttabel.

**Twee geo-databugs gedicht (bij het zoeken naar wat de geo-kaart mist)**

- `lib/demo/geoclone-demo-data.ts`: `countryMonthlyData` stond hardcoded op `[]` voor de drie
  losse geo-clone-demoklanten (demo-grt/gra/grn) — de landfilter-knop verscheen wel, maar elke
  selectie gaf een lege maand terug. Nu afgeleid uit de al-geseede campagnerijen.
- `lib/geo/geo-source.ts`: dezelfde drie klanten vielen voor de wereldkaart terug op lege echte
  tabellen (`ads_country_monthly` is nooit voor hen geseed). Nu afgeleid uit `ads_campaign_monthly`
  voor deze specifieke klanten i.p.v. de gedeelde GreenTech-mock (ander landenpalet) of stil leeg.

**Display- en Shopping-scorecards (masterplan sectie 5.4, laatste twee campagnetypes)**

Zelfde vorm als Search/PMax (`HealthScore`, vijf factoren, eerlijk "niet beoordeeld" i.p.v. een
gegokte score), eigen opbouw per type:
- `lib/display-scorecard.ts` (+test): Conversion Efficiency (CPA-trend), Engagement-trend
  (CTR-trend), CPM-trend, Doelgroep-mix (audience_type-imbalans t.o.v. gemiddelde ROAS),
  Viewability (geen kolom in dit schema — altijd niet-beoordeeld, zelfde regel als PMax' Feed
  Health).
- `lib/shopping-scorecard.ts` (+test): Conversion Efficiency, Demand Capture (CTR), Auction
  Pressure (CPC), Product-efficiëntie (waste via de gedeelde `aggregateByEntity()`), Feed Health
  (Merchant Center — zelfde altijd-lege tabel als PMax, dus zelfde eerlijke gat).
- Beide bedraad in `CampagneScorecard` (google-view.tsx), naast Search/PMax i.p.v. de "nog niet
  gebouwd"-placeholder.

De eerdere blokkade ("te weinig echte data om zonder gok te bouwen") was juist voor productie,
maar loste zich op voor de demo-klant door 'm aan te vullen: Display had al één campagne +
doelgroepdata (twee extra segmenten toegevoegd zodat Doelgroep-mix iets te vergelijken heeft);
Shopping had HELEMAAL geen demo-campagne (bewust — "een vakbeurs verkoopt niets via een
productfeed"). Daar een kleine, narratief-plausibele nevenstroom aan toegevoegd
("GreenTech | Shopping | Merchandise", een exposant-merchandise-webshop — geen omkering van het
kernverhaal) plus een nieuwe `productPerformanceRows()`-generator, afgeleid uit de campagnetotalen
("afleiden, niet verzinnen", zelfde discipline als de rest van `lib/demo/`), met één duidelijk
zwak product zodat Product-efficiëntie iets te detecteren heeft. Beide scorecards geverifieerd
met een live screenshot op de demo-klant (Display: 75/B, Shopping: 68/C, beide met hun eerlijke
niet-beoordeelde factor zichtbaar als gestreepte as in de radar).

**Nog open:** de grotere, onderliggende bevinding dat er drie los van elkaar onderhouden
demo-databronnen bestaan voor demo-greentech (`lib/demo/demo-rows.ts`+`google-sop-demo.ts`,
`scripts/demo/seed-demo-client.ts`, `lib/demo/greentech-mock.ts`) die elkaar op campagnetype-vlak
tegenspreken — geen quick fix, apart te plannen. Single-bureau churn was de laatste van de
zes-punten-lijst; Display/Shopping-scorecards en Tier 4-dichtheidspas uit 17.55 waren de laatste
twee open punten van de oorspronkelijke 14-puntenlijst en zijn nu (het eerste) ook gedaan.

**Verificatie**: `npx tsc --noEmit -p .`, `npm test -- --run` (310→312→312 tests, één regressie
onderweg gevonden en gefixt — de nieuwe Shopping-campagne verschoof de account-brede
nacht/dag-CPA-ratio net onder de testdrempel, opgelost door de campagne iets minder efficiënt te
maken i.p.v. de test te verzwakken), `node scripts/check-hygiene.mjs` (1012 bestanden, groen),
Playwright-screenshots op de demo-klant.

### 17.58 Root-cause van "ik mis nog steeds data": isDemoMode() kende clientId niet — plus de
SopDekkingBanner-melding (21 augustus, vervolg)

De eigenaar bleef data missen ondanks 17.57's aanvullingen, en meldde een onleesbare, niet-wegklikbare
melding (screenshot van `SopDekkingBanner` in donker). Twee losse root causes gevonden en gefixt,
beide bevestigd met live Playwright-verificatie (niet alleen tsc/tests).

**Root cause 1 — demo-detectie los van clientId.** `isDemoMode()` (`lib/demo/demo-mode.ts`) leest
uitsluitend `?demo=1`/sessionStorage/de env-vlag — nooit welke klant je bekijkt. Server-routes via
`supabaseForClient(clientId)` herkennen de demo-klant al correct op clientId alleen, maar een hele
reeks client-side plekken checkten alléén `isDemoMode()`: `MetaView`/`LinkedInView` (live
verbindingsstatus-call, vandaar Meta's "Niet gekoppeld"-banner náást zichtbare mock-cijfers eronder),
`VideoPerformance`/`VideoPlacements`, `GeoChannelMatrix`, en drie server-routes
(`lib/geo/geo-source.ts`'s `resolveGeo()`, `/api/geo/channels`) die een client-doorgegeven
`?demo=1`-vlag vereisten bovenop de clientId-check. Wie rechtstreeks naar `/client/demo-greentech`
navigeert (bookmark, sidebar-klik, tweede tabblad) zonder ooit `?demo=1` in díe tab gezet te hebben,
kreeg zo een half-leeg scherm: KPI's en scorecards (via `supabaseForClient`) wél gevuld, maar de
geo-kaart ("geen locatiedata beschikbaar"), Meta/LinkedIn-connectiestatus en de geo×kanaal-matrix
niet — precies de klacht.

Erger: `lib/supabase.ts`'s `export const supabase` wordt ÉÉN KEER berekend bij module-load, niet
opnieuw per render — dus zelfs een latere `?demo=1` haalt 'm niet meer uit een fout bevroren staat
binnen dezelfde tab.

Fix, geen losse patches per component maar één uitbreiding van de bron: `isDemoMode()` herkent nu
ook `/client/<demo-klant-id>` in het huidige pad (naast `?demo=1`) en zet daarbij dezelfde
sessionStorage-vlag — dus ook de bij module-load bevroren `lib/supabase.ts`-singleton pikt het op
zodra dat de EERSTE pagina in de tab is (de gerapporteerde situatie). Nieuwe `isDemoClient(clientId)`
combineert dat met een directe clientId-check, gebruikt op alle bovengenoemde componenten i.p.v.
`isDemoMode()`. `resolveGeo()` en `/api/geo/channels` varen nu puur op clientId (`isDemoClientValue`/
`supabaseForClient`), niet meer op een doorgegeven vlag — de eerdere "demo-vlag mag niet bepalen
wélke klant" bescherming blijft intact omdat clientId zelf al pint welke klant het is.

Geverifieerd met een schone Playwright-sessie (geen `?demo=1`, rechtstreeks naar
`/client/demo-greentech`): Meta-tab toont nu "Gekoppeld", LinkedIn "Gekoppeld (demo)", de geo-kaart
en Cross-channel-tabel zijn gevuld, en Display/Shopping-scorecards renderen — identiek aan de
`?demo=1`-variant.

**Root cause 2 — SopDekkingBanner.** Twee vragen: dark-mode-contrast en een dismiss-knop. De
dismiss was recht toe recht aan (`useState`, X-knop, zelfde patroon als `TrackingAlert`) — komt
terug bij een nieuwe paginalaad, niet permanent weg. Het contrastprobleem was interessanter: mijn
eerste poging voegde `dark:bg-amber-950/60 dark:text-amber-100` toe (standaard-Tailwind-redenering:
lage nummers = licht, hoge nummers = donker) en dat zag er in Playwright NOG STEEDS onleesbaar uit.
Bleek: `app/globals.css` draait onder `.dark` de HELE kleurenschaal om (`--color-amber-100` wordt
daar `#3a2b14`, een donkere tint; `--color-amber-900` wordt `#fbe9d1`, bijna wit) — precies zodat
in licht-modus geschreven combinaties als `bg-amber-50 text-amber-700` vanzelf goed lezen in het
donker, zonder losse `dark:`-varianten. De ORIGINELE `SopDekkingBanner` had wél een losse
`dark:text-amber-200` bovenop zijn `text-amber-900` — die selecteert onder de omkering een van de
donkere tinten, en overschrijft daarmee de al-correcte, automatisch omgekeerde `text-amber-900`.
Precies de eerder aangewezen boosdoener. Fix: alle `dark:`-varianten op de amber-klassen verwijderd,
teruggebracht naar precies het patroon van `CodeRoodBanner` (bewust ZONDER dark:-varianten, en
daardoor al die hele tijd al correct). Geverifieerd met een production build (`next start`, niet
`next dev` — Turbopack's dev-CSS-pijplijn bleek in deze sandbox onbetrouwbaar voor `dark:text-*`-
utilities specifiek, een sandbox-artefact losstaand van dit bugonderzoek) in zowel licht als donker.

**Nog open:** hetzelfde patroon (`dark:`-varianten op een kleur die de omgekeerde schaal al dekt)
is een risico bij toekomstig werk aan willekeurig welke amber/rood/groen/etc.-melding — de nieuwe
code-comment in `sop-dekking-banner.tsx` legt dit uit zodat een volgende sessie 'm niet per ongeluk
herintroduceert, maar een projectbrede audit van bestaande `dark:text-{kleur}-*`/`dark:bg-{kleur}-*`
overrides (zijn die overal terecht, of sluipt deze bug al ergens anders?) is niet gedaan — apart te
plannen als de eigenaar meer van dit patroon tegenkomt. De drie-demo-databronnen-tegenstrijdigheid
uit 17.57 blijft ook nog open.

**Verificatie**: `npx tsc --noEmit -p .`, `npm test -- --run` (312/312 groen), `node
scripts/check-hygiene.mjs` (1012 bestanden, groen), Playwright tegen zowel `next dev` (voor de
demo-detectiefix) als een production build via `next start` (voor de bannerfix, licht én donker,
open/dicht/dismissed).

### 17.59 Tweede feedbackronde: 30 punten getrieerd tegen de code + OpenRouter-cost-prompt beoordeeld
(21 augustus, vervolg)

De eigenaar leverde een tweede feedbacklijst (30 punten + 14 screenshots, verzameld tijdens eigen
gebruik) en een uitgewerkte Copilot-prompt (`MODEL_ROUTING_AND_COST_OPTIMIZATION_V2`) voor LLM-
kostenoptimalisatie, met de vraag: check de feedback tegen de huidige code, en geef mijn mening
over de Copilot-prompt.

**OpenRouter-prompt — mening gegeven, geen code gewijzigd.** Principes onderschreven (kwaliteit
voor prijs, workflow-specifieke kwalificatie, cost-per-accepted-output, nooit automatisch op een
korting routeren) — die staan al de facto in deze codebase: `lib/analysis/llm-router.ts`'s
laag-systeem (triage/reasoning/narrative/strategic via `LAYER_MODEL`) is een kleinere versie van
de voorgestelde routeringshypothese; de root cause "Sonnet raakt de outputlimiet" (Fase 2) is al
gevonden en deels gefixt (17.7/17.26/17.28, `reasoningMaxTokens`); prompt-caching (Fase 14) wordt
al gemeten (`__prompt_cache_test.ts`, 50% gedeeld promptbegin); een per-bureau uitgavenplafond
(Fase 18) bestaat al (`uitgavenplafond.ts`). Advies: niet de volle 20-fase-bouw in één keer (een
model-registry met automatische discount-discovery is zware infrastructuur voor een workload die
$1,52 kostte in het eigen auditlog) — wel een verse Fase 1+2-audit op echte actuele logs, en
Fase 12+13 (kleinere outputlimieten, evidence-payload-compressie) die de architectuurfout zelf
repareert ongeacht modelkeuze. Rest pas bouwen als gemeten volume het rechtvaardigt.

**Feedback getrieerd via 5 parallelle Explore-agents** tegen de huidige code (niet aangenomen).
Belangrijkste bevestigde bugs, nu gefixt:
- Wereldkaart: `--kaart-laag`/`--kaart-leeg` lagen in donker bijna op elkaar (Δ≈5-11) — een land
  met weinig data was niet te onderscheiden van een land zonder data. `--kaart-laag` een duidelijke
  stap lichter/blauwer gezet (`app/globals.css`).
- Donut-tekst (`donut-chart.tsx`): `text-figure` (30px) paste niet in het 104px-gat bij een bedrag
  als "€ 230.130" — teruggebracht naar `text-[1.05rem]` (~17px), geverifieerd dat "€ 36.000" en
  "380" nu ruim binnen de ring passen.
- SOP-PDF-download ("bestand bestaat niet"): alle drie PDF-routes
  (`analysis/pdf`, `second-opinion/pdf`, `client-reports/pdf`) negeerden de `.error` van
  `supabase.storage.upload()` en maakten alsnog een `client_files`-rij aan die naar een
  niet-bestaand object wees. Nu: bij een mislukte upload geen rij, wel de PDF direct teruggeven
  (de eerste download werkte altijd al) plus een gelogde fout.
- Tabblad "Beurzen" hernoemd naar "Beurzen & momenten" (+ koppen/knoppen in `event-settings.tsx`)
  — te specifiek voor een pure ecom-klant zonder beurzen; het onderliggende model was al generiek
  genoeg.
- God Mode (`components/terminal/god-mode.tsx`): klantnamen waren cross-agency (dus van ANDERE
  bureaus) in leesbare tekst zichtbaar. Eigenaar koos: anonimiseren — een stabiele, van clientId
  afgeleide pseudoniem ("Account #1234") i.p.v. een volgnummer dat bij elke herlaad verandert. Ook
  de 4 losse KPI-tellers (los, geen kader) alsnog in een kaart gezet, consistent met de rest van
  het scherm.
- Het platformbrede God Mode/God View-blok stond (alleen in demo-modus) op het "Analyseren"-
  tabblad, terwijl het inhoudelijk een inzicht is, geen analyse. Eigenaar koos: verplaatst naar
  "Bevindingen" (`OutcomesTab`), met een eigen `Sectie` en dezelfde demo-only-voorwaarde als eerst.

**Bevestigd, maar bewust NIET blind gefixt — GodViewPremium (image3 uit de feedback).** Onderzoek
wees uit dat dit scherm NIET is wat het leek: `components/terminal/god-view-premium.tsx` toont
ECHTE (bewust verlaagde testdrempel) geaggregeerde cijfers, alleen ooit zichtbaar voor de
platform-eigenaar zelf (binnen `GodMode`, zelf al scope-gated op `ALL_CLIENTS`). Een blur/lock-
overlay hierover zou de eigenaar blinderen voor precies de data die bedoeld is om te valideren of
de functie genoeg kwalificerende cellen oplevert — het tegenovergestelde van wat gevraagd werd.
Nog open: is dit (A) een interne preview zonder verdere actie nodig, of (B) bedoeld als een
bureau-brede betaalde tier die voor niet-abonnees geblurd moet worden (dan ontbreekt nog
tier-gating, groter werk)? Ligt bij de eigenaar.

**Overige 20+ punten getrieerd, niet allemaal in deze ronde opgepakt** (grotere features of
bevestigde designkeuzes, geen bugs): dynamisch inzoomen op de wereldkaart naar actieve landen,
notities/to-do's splitsen in 2x 50/50 met sync over alle pagina's, standaard ecom-events (Black
Friday e.d.) automatisch inladen bij een b2c-bedrijfsmodel, forecast-opbouw uniform maken over
Google/Meta/LinkedIn/blended (bevestigd inconsistent: Google gebruikt een tabel, Meta/LinkedIn
kaarten+grafiek, blended mist het budget-scenario-element helemaal), whitelabel bureau-breed voor
volledige huisstijlkleuren (bestaat nu alleen voor het zijbalk-logo), een kanaal-advieslaag die op
basis van portfolio-inzichten een nieuw kanaal aanbeveelt (bestaat niet), en het creditsysteem voor
losse AI-deep-dives (wél overal aangesloten, maar `CREDIT_COSTS` staat leeg — een prijsbeslissing
van de eigenaar, geen technisch gat). Logo-als-home-button en de meeste dark-mode/donut-achtige
punten bleken al opgelost in eerdere rondes deze sessie.

**Verificatie**: `npx tsc --noEmit -p .`, `npm test -- --run` (312/312 groen), `node
scripts/check-hygiene.mjs` (1012 bestanden, groen), Playwright-screenshots op de demo-klant (licht
+ donker voor de kaart, Bevindingen- en Analyseren-tab voor de verplaatsing, ingezoomd op de
donut-sectie om de tekstgrootte te bevestigen).

### 17.60 Notities/to-do's gesplitst in twee onafhankelijke secties + globale sync (21 augustus, vervolg)

Vervolg op de triage in 17.59: notities en to-do's stonden in één kaart met gedeelde grid/form-
state, en `client-notes.tsx` werd los per tabblad gemount (o.a. dubbel in `google-view.tsx`) in
plaats van één keer globaal — waardoor een to-do die op het Overzicht-tabblad werd aangemaakt niet
zichtbaar leek op Campagnes.

Gedaan:
- `components/dashboard/client-notes.tsx` herschreven: twee volledig onafhankelijke kaarten
  ("To-do's" / "Notities") in een `grid grid-cols-1 md:grid-cols-2`-wrapper, elk met een eigen
  teller, eigen "+"-knop en eigen inline formulier (`newOpen: null | "note" | "todo"`). Onderliggende
  fetch/save/delete-logica gedeeld, rendering niet. Delete-bevestiging gedeeld state (`deleteConfirm`)
  correct per kaart gefilterd op `is_todo` — een eigen introductiebug (per ongeluk gegate op
  `editingId` i.p.v. `deleteConfirm`) tijdens het bouwen zelf opgemerkt en gecorrigeerd vóór commit.
- De twee losse `<ClientNotes clientId={clientId} />`-mounts in `google-view.tsx` verwijderd
  (inclusief de nu ongebruikte import).
- Eén globale mount toegevoegd in `client-dashboard.tsx`, direct na de laatste tabblad-conditional,
  gegate op `activeTab !== "settings" && activeTab !== "files"` — zichtbaar op elk inhoudelijk
  tabblad, niet meer per kanaal-component gedupliceerd.

**Verificatie**: Playwright tegen `demo-greentech` — twee onafhankelijke kaarten op het Overzicht-
tabblad bevestigd (het openen van het to-do-formulier laat de Notities-kaart ongemoeid); dezelfde
kaarten ook onderaan Campagnes bevestigd. Een echte to-do opgeslagen op Overzicht en na navigeren
naar Campagnes zichtbaar bevonden onder "TO-DO'S · 1 open" — cross-tabblad-sync bevestigd. Omdat
`/api/data/[table]` zonder demo-onderscheid altijd de service-role-Supabase gebruikt (geen mock-
laag voor schrijfacties), is de testrij ("Sync-test: deze to-do moet op elk tabblad zichtbaar
zijn", client_id `demo-greentech`) na verificatie weer verwijderd uit de echte database, conform de
staande testdata-hygiëneregel. `npx tsc --noEmit -p .`, `npm test -- --run` (312/312) en `node
scripts/check-hygiene.mjs` (1012 bestanden) opnieuw groen na de opruiming.

### 17.61 Standaard ecom-momenten auto-suggereren voor b2c-klanten (21 augustus, vervolg)

Taak #75 uit de feedback-backlog: Black Friday/Cyber Monday/Kerst/Valentijnsdag automatisch
aanbieden in "Beurzen & momenten" (`event-settings.tsx`) voor klanten met `bedrijfsmodel === "b2c"`
(`client_settings.bedrijfsmodel`), met echte datums, en verwijderbaar/aanpasbaar.

Gedaan:
- Nieuwe, pure module `lib/events/standard-b2c-events.ts`: berekent Black Friday (vrijdag na de 4e
  donderdag van november), Cyber Monday (+4 dagen), Kerst (25 december) en Valentijnsdag
  (14 februari) t.o.v. het huidige jaar — geen hardgecodeerde jaartallen, dus geen jaarlijks
  onderhoud. Elk event krijgt 3 edities (vorig/huidig/volgend jaar) zodat er altijd zowel een net-
  verstreken als een aankomende editie in staat, wat aansluit op hoe `AccountEventPacing`/
  `lib/fair` de "huidige" en "vorige" editie bepaalt (dichtstbijzijnde datums t.o.v. nu).
  Test: `lib/events/__standard_b2c_events_test.ts` (weekdag-invarianten + de exacte 2026-datums).
- `event-settings.tsx`: de load-`useEffect` leest nu ook `bedrijfsmodel` mee (was alleen
  `rai_events`). Is de opgeslagen event-lijst helemaal leeg én is de klant b2c, dan wordt de lijst
  voorgevuld met de vier standaardmomenten — puur in lokale formstate, niet automatisch
  opgeslagen. Een korte hint-banner legt uit wat er gebeurd is; die verdwijnt zodra de klant iets
  bewerkt of opslaat. Zodra er ooit iets is opgeslagen (ook een bewust lege lijst), komt de
  suggestie niet meer terug — geen aparte "suggested/dismissed"-vlag in de database nodig.

**Verificatie**: `npx tsc --noEmit -p .`, `npm test -- --run` (313/313), `node
scripts/check-hygiene.mjs` (1014 bestanden). Visueel geverifieerd met Playwright tegen
`demo-greentech` (een b2b-demoklant) door de `client_settings`-netwerkrespons in de browser te
onderscheppen en `bedrijfsmodel`/`rai_events` alleen client-side te vervalsen naar b2c/leeg — geen
enkele echte databaserij aangeraakt. Screenshot bevestigt: vier vooringevulde momenten met correcte
2025/2026/2027-datums, de hint-banner, en volledig bewerkbare/verwijderbare velden vóór opslaan.

### 17.62 Twee branches samengevoegd — een parallelle sessie deed hetzelfde feedback-document, grondiger

**Wat er gebeurde.** Een aparte sessie werkte, onafhankelijk en zonder dat de twee sessies van
elkaar wisten, al sinds 20 augustus aan **hetzelfde** feedback-document op de branch
`redesign/dashboard-map-credits-campaign-types` — 32 commits, eigen testbestanden
(`__display_scorecard_test.ts`, `__shopping_scorecard_test.ts`, `__god_view_churn_test.ts`,
`__standard_b2c_events_test.ts`, twee keer `__objective_breakdown_test.ts`), een eigen migratie
(`100_client_notes_todo.sql`), en Playwright-verificatie tegen een lokale `next dev`/`next start`
in plaats van de live deploy. Die branch had zijn eigen doorlopende `docs/MASTERPLAN.md`-sectie
17.55 t/m 17.61 — vanaf hetzelfde vertrekpunt (17.54) maar met totaal andere inhoud dan wat deze
sessie onder dezelfde nummers vastlegde. Twee bronnen van waarheid voor hetzelfde document, allebei
"main" verondersteld te zijn.

Ontdekt doordat de eigenaar een Vercel-deploymentlijst deelde met commit-berichten die letterlijk
dezelfde feedbackpunten noemden als waar deze sessie op dat moment blind aan aan het werken was
("Bevindingen-pagina drastisch inkorten", "Notities/to-do's splitsen" — allebei al af, terwijl deze
sessie er zojuist een eigen, andere implementatie van had zitten bouwen). Losstaand bevestigd: geen
enkele bevinding uit deze sessie was ooit tegen een live deploy getest (zie 17.58) — een
Vercel-preview zit achter Vercel's eigen SSO, de productiesite achter de normale inlogpagina, en een
poging om met een headless browser in te loggen liep vast op een sandbox-netwerkprobleem
(`ERR_CONNECTION_RESET`, nooit opgelost — de andere sessie omzeilde dit probleem domweg door tegen
een lokaal gebouwde instantie te testen in plaats van tegen een publiek domein).

**Besluit van de eigenaar:** `redesign/dashboard-map-credits-campaign-types` is de volwassener,
beter geverifieerde lijn. Samengevoegd in `main` (`0ae73fe`, geverifieerd conflictvrij met
`git merge-tree` vóór de daadwerkelijke merge) in plaats van andersom. Reden om nu te mergen in
plaats van eerst af te wachten: geen live gebruikers vandaag, dus geen risico — en hoe langer twee
branches naast elkaar leven, hoe groter de kans op een derde afwijkende kopie. Vanaf hier wordt
**rechtstreeks op `main`** doorgewerkt, geen nieuwe langlevende feature-branch voor dit traject.

**Wat van deze sessie's eigen werk is overgenomen** (de rest is bewust losgelaten — overbodig naast
of botsend met wat de andere sessie al deed): de domain/auth-documentatie
(`docs/DOMEIN_en_auth_instellingen.md` — `ctrlppc.com` nu live, de `.nl`/`www`-redirect verhuisd
naar Vercel, de Supabase-SMTP-rate-limit-vondst; door de andere branch niet aangeraakt) en het
lettertypebesluit hieronder. **Losgelaten:** de eigen versies van wereldkaart-zoom, donuttekst-fix,
logo-link, Bevindingen-inklapbaarheid en de God-View-verplaatsing (de andere sessie loste elk van
deze al op, met eigen — vaak grondiger geverifieerde — implementaties); de PMax/Search-scorecard-
breedtefix (`health-badge.tsx`) is losgelaten en dus **nog steeds open**, zie de lijst hieronder.

**Lettertypebesluit, overgenomen (oorspronkelijk vastgelegd als 17.55 op de losgelaten branch):**
Plus Jakarta Sans is het definitieve lettertype voor het product, expliciet als onherroepelijk
geformuleerd door de opdrachtgever. De marketingsite (`app/(marketing)/layout.tsx`) gebruikt het al
sinds fase 7, tot nu toe uitdrukkelijk als tijdelijke vervanger voor Satoshi — dat voorbehoud
vervalt, er komt geen Satoshi-migratie meer. De ingelogde dashboard-app gebruikt nog Ubuntu
(`app/(app)/layout.tsx`, `--font-ubuntu` in `app/globals.css`). Scope nog niet uitgevoerd: er komt
een nieuw brandbook; pas dan wordt gecodeerd of Ubuntu blijft naast Jakarta bestaan of het hele
product overgaat. Geen regel lettertype-code is hierdoor gewijzigd.

**Geverifieerd**: `scripts/gates.sh` op de samengevoegde stand (zie hierna); geen conflicten bij de
merge zelf, geen conflicten bij het overzetten van de domain-doc.

### 17.63 De definitieve, afvinkbare lijst — alles gevalideerd tegen het feedback-document en de samengevoegde code (21 augustus 2026)

Op verzoek van de eigenaar: elk punt uit het oorspronkelijke feedback-document nagelopen tegen de
code zoals die nu, ná de merge van 17.62, op `main` staat — niet tegen aannames, niet tegen wat een
van de twee losstaande sessies eerder dacht dat de status was. Dit vervangt de eerdere, voorlopige
overzichten in 17.56-17.58 (die waren tegen een branch die inmiddels is losgelaten).

**Opgelost, bevestigd in de samengevoegde code:**

| # | Punt | Bewijs |
|---|---|---|
| 1 | Wereldkaart: dark/light-contrast | `--kaart-laag` verder van `--kaart-leeg` gezet (was Δ≈5-11, niet te onderscheiden) |
| 2 | Wereldkaart: dynamisch inzoomen op actieve landen | `world-map.tsx`, `fitExtent` op de landen met data |
| 3 | Hero/SopDekkingBanner: dark-mode contrast | eerder al correct, plus een `dark:`-override-bug uit dezelfde familie gevonden en gefixt (17.58 op de overgenomen branch) |
| 4 | Hero: dynamische "x tot eerstvolgende beurs" | `useUpcomingEdition`, al aanwezig |
| 5 | Hero/SopDekkingBanner: wegklikbaar | gefixt |
| 6 | Logo als home-link | gefixt ("Tier 1 feedback") |
| 7 | Donuttekst buiten de middencirkel | `text-[1.05rem]`, past binnen de 104px-ring |
| 8 | SOP-PDF-download ("bestand bestaat niet") | root cause: drie PDF-routes negeerden `.error` van `storage.upload()`; ontbrekende bucket zelf ook door de eigenaar aangemaakt |
| 9 | Notities/to-do's: 2 losse 50/50-secties + globale sync | herschreven, migratie 100, cross-tabblad geverifieerd |
| 10 | Beurzen: generieke tabnaam | "Beurzen & momenten" |
| 11 | Beurzen: standaard ecom-events (Black Friday e.d.) | `standard-b2c-events.ts`, met tests |
| 12 | God Mode: cross-agency klantnamen zichtbaar | geanonimiseerd naar stabiele pseudoniemen |
| 13 | Analyses-pagina: "mega god mode-tabel" hoort daar niet | verplaatst naar Bevindingen, eigen `Sectie` |
| 14 | AI-chat: kostenplafond-koppeling | `controleerPlafond()` wordt aangeroepen, bevestigd nogmaals na de merge |
| 15 | Meta/LinkedIn: advertentietypes ontbreken | `objective-breakdown.ts` (Meta + LinkedIn) met dedicated inzichten |
| 16 | Shopping/Display Campaign Type Intelligence (masterplan-fase-2-gat) | `shopping-scorecard.ts`/`display-scorecard.ts`, met tests |
| 17 | PMax video-verloop "ontbreekt" | bleek al aanwezig (`VideoPerformance`, verschijnt alleen bij echte videocampagnes) — geen bug |
| 18 | Bevindingen-tab "extreem lang" | 4x ingekort (12.751px → 3.007px demo-hoogte), gemeten |

**Bevestigd open, nog te doen:**

| # | Punt | Status en waar |
|---|---|---|
| 19 | Conversieselectie: 2 losse, ongekoppelde secties | `client-settings.tsx` (`conversionActions`) én `channel-conversion-settings.tsx` (`channel_conversion_config`) bestaan allebei nog, na de merge herbevestigd |
| 20 | PMax/Search-scorecard te breed/leeg | `health-badge.tsx:137`, anomalieën-kolom nog kaal `flex-1` — mijn eigen fix hiervoor is bewust losgelaten (17.62), dus dit is niet per ongeluk blijven staan |
| 21 | Forecasting: geen uniforme opbouw | drie patronen bevestigd: Google (`ForecastTable`, tabel+bandbreedte, geen grafiek), Meta/LinkedIn/blended (`ChannelForecast`, run-rate-kaarten, geen jaartabel — en "blended" sluit Google's eigen cijfers zelfs uit), beurs-context (losse LLM-narratieve kaart). Twee onafhankelijke onderzoeken (de overgenomen branch en deze sessie) komen tot dezelfde conclusie |
| 22 | Settings "merk & uiterlijk": hele dashboard kleurt mee | `BrandThemeProvider` zet globale CSS-variabelen (`--sidebar`, `--primary`, `--accent`, niet alleen `--brand-*`), zonder tier- of scope-gate — precies wat de feedback afraadde voor productie |
| 23 | Whitelabel: alleen het zijbalk-logo, niet de kleuren | `agencies.whitelabel_actief` bestaat en is bureau-niveau, maar dekt uitsluitend het logo (migratie 068's eigen commentaar bevestigt dit); kleuren blijven per-klant |
| 24 | Settings-pagina: witruimte | geen `max-width` gevonden in `app/(app)/layout.tsx` of de merk/uiterlijk-flow |
| 25 | Tabel-leesbaarheid "letter onder 65" | met redelijk vertrouwen `health-badge.tsx` (cijfer+lettergrade in dezelfde cirkel, `dl`-uitleg met variabele kolombreedte) — niet zeker genoeg om als vaststaand te noemen; te bevestigen met de eigenaar |
| 26 | Adviserende laag: kanaalaanbeveling op basis van God View/portfolio | **niet gebouwd** — en actief tegengehouden door een guardrail in `lib/decision/master-synthesis-prompt.ts` ("noem geen kanaal dat niet is aangeleverd"), die bewust zou moeten worden versoepeld voor precies deze functie als hij ooit gebouwd wordt |
| 27 | Prestaties-kanalen: instelbare KPI's per klant | deels — welke conversies meetellen is instelbaar, welke KPI's zichtbaar zijn in topbar/grafiek niet |
| 28 | GodViewPremium: blur/lock-overlay | expliciete open vraag bij de eigenaar, geen bug: (A) interne preview voor de platformeigenaar zelf, geen actie nodig, of (B) een betaalde bureau-tier die tier-gating nodig heeft voor niet-abonnees (groter werk) |

**OpenRouter-kostentraject (`MODEL_ROUTING_AND_COST_OPTIMIZATION_V2`):** beoordeeld, niet gebouwd.
Advies (ongewijzigd sinds de overgenomen branch, hier bevestigd): niet de volle 20 fases in één
keer — een model-registry met automatische discount-discovery is zware infrastructuur voor een
workload die $1,52 kostte in het eigen auditlog. Wel doen: een verse Fase 1+2-audit op actuele
logs, en Fase 12+13 (kleinere outputlimieten per workflow, evidence-payload-compressie) — die
repareren de architectuurfout zelf, ongeacht welk model er ooit bij komt. De rest pas bouwen als
gemeten volume het rechtvaardigt. **Dit is zelf nog een openstaand punt**, geen uitgevoerde actie.

**Wat dit niet doet:** dit is de status meteen ná de merge, niet een garantie dat elk "opgelost"-
punt ook al tegen een live deploy is bekeken (zie 17.58/17.62 — live-verificatie bleef deze hele
sessie onbereikbaar). De 28 punten hierboven zijn de volledige dekking van het oorspronkelijke
dashboard-feedback-document; niets is overgeslagen of aangenomen zonder code-bewijs.

### 17.64 Vier punten van 17.63's open-lijst afgewerkt, direct op `main`

Op verzoek van de eigenaar de lijst afgewerkt, rechtstreeks op `main` (geen nieuwe branch, per het
besluit in 17.62). Vier van de tien open punten waren klein en ondubbelzinnig genoeg om zonder
verdere scoping-vraag te fixen:

- **#19 conversieselectie dubbele sectie** — niet samengevoegd (Google's conversie-acties en
  Meta/LinkedIn's veldselectie zijn structureel verschillende datamodellen; samenvoegen was de
  verkeerde abstractie), wel herlabeld: "Conversie-acties **(Google)**" en "Conversie-selectie
  **(Meta & LinkedIn)**", met uitleg in de subtekst waarom het er twee zijn. Lost de verwarring op
  zonder een valse eenheid te suggereren.
- **#20 PMax/Search-scorecard te breed/leeg** — `health-badge.tsx`'s anomalieën-kolom van kaal
  `flex-1` naar `max-w-2xl`.
- **#24 Settings-pagina witruimte** — `branding-view.tsx`'s editor+preview-grid van edge-to-edge
  naar `max-w-5xl`, gecentreerd.
- **#25 Tabel-leesbaarheid "letter onder 65"** — met de kanttekening dat de locatie nooit 100%
  zeker was vastgesteld (zie 17.63): `health-badge.tsx`'s "waaruit de score bestaat"-lijst had een
  echt, verifieerbaar uitlijningsprobleem (de naam-kolom was `shrink-0` op eigen breedte, en
  factornamen lopen uiteen van "Trend" (5 tekens) tot "Cannibalisatie met Search/Shopping" (34
  tekens) — geen vaste kolombreedte kon dat voor beide uitersten goed doen zonder te verspillen of
  af te kappen). Herbouwd naar twee regels per factor (naam+score, dan de volledige omschrijving
  eronder) in plaats van één afgekapte regel met een `title`-attribuut — geen kolom meer om uit te
  lijnen, en de uitleg is niet langer alleen bij hover (dus ook toetsenbord/aanraking-bereikbaar,
  zelfde principe als de bestaande `Tooltip`-component elders in de codebase al toepast).

**Resterend, elk met een reden waarom dit geen blinde implementatie moet worden:**

| # | Punt | Waarom dit een keuze van de eigenaar is |
|---|---|---|
| 21 | Forecasting-uniformiteit | Vereist het samenvoegen van drie bestaande, functionerende componenten (`ForecastTable`, `ChannelForecast`, de beurs-narratieve kaart) tot één opbouw — een echte herontwerp-vraag, geen bugfix. Welke vorm wint (tabel, kaarten, of iets nieuws) is een productbeslissing |
| 22 | Settings: hele dashboard kleurt mee met klantmerk | De feedback zelf impliceert een antwoord ("hoeft niet voor productie... zou wel kunnen zodat de rapportage de belangrijkste klant details heeft") maar dat is een gok totdat bevestigd: moet dit per-tier/per-vlag uit, of blijft het zo voor de RAI-praktijk die juist wél volledige branding wil? Een globale gedragswijziging zonder bevestiging is precies wat sectie "Executing actions with care" afraadt |
| 23 | Whitelabel bureau-breed voor kleuren (nu alleen het logo) | Een nieuwe feature — schema-uitbreiding op `agencies` plus UI — geen bugfix |
| 26 | Adviserende laag / kanaalaanbeveling | Bestaat niet, en wordt actief tegengehouden door een guardrail in `master-synthesis-prompt.ts`. Masterplan sectie 11 ("wat we niet bouwen") is hier direct van toepassing: een nieuwe analytische module bouwen zonder klant die hem nodig heeft, is precies het patroon dat dat sectie afraadt |
| 27 | Instelbare KPI's per klant in topbar/grafiek | Nieuwe settings-feature; conversie-selectie bestaat al, KPI-zichtbaarheid is een andere, grotere vraag (welke KPI's, per kanaal of globaal, wie mag dit instellen) |
| 28 | GodViewPremium blur/lock | Al expliciet als open vraag bij de eigenaar gelegd in 17.59 (interne preview zonder actie, of een tier-gated betaalfeature) — geen nieuwe informatie hierover |

**Geverifieerd**: `scripts/gates.sh` — `tsc`, 313/313 tests, `build`, allemaal groen. Gepusht naar
`main` (`9b2f88e`).

### 17.65 Vier grote punten van 17.64's lijst: forecasting, whitelabel-kleuren, branding-scope, GodView-teaser (21 augustus 2026)

De eigenaar besliste alle zes resterende punten uit 17.64 in één keer, met concrete richting per
punt. Vier zijn nu gebouwd; twee (kanaalaanbeveling, GodView-tier-teaser) volgen in een
vervolgsectie.

**#21 Forecasting-uniformiteit — kleiner dan gedacht.** Onderzoek wees uit dat Google en
Meta/LinkedIn al hetzelfde 2-delige patroon hadden (samenvatting + budgetscenario, elk in zijn
eigen vorm — Google's tabel kan niet voor Meta/LinkedIn omdat die geen multi-jaar-historie
hebben). Het enige echte gat: **"Alle kanalen" (blended) miste het budgetscenario-element
volledig**, terwijl `ChannelBudgetScenario` `channel="blended"` al ondersteunde via dezelfde
run-rate-hook. Puur bedrading: een tweede `Sectie` met `ChannelBudgetScenario channel="blended"`
toegevoegd naast de bestaande samenvatting in `client-dashboard.tsx`. Geen nieuw component.

**#22/#23 Branding-scope + whitelabel-kleuren.** Besluit: het hele dashboard-chrome (zijbalk,
knoppen, accenten) mag alleen meekleuren met een klant se merk (a) als een platformbeheerder dat
expliciet aanzet voor die klant, of (b) als het bureau whitelabel afneemt. Klantkleuren moeten wél
in rapportages komen (zie "wat dit niet doet" hieronder — nog niet gedaan). Whitelabel zelf
uitgebreid van alleen-het-logo naar echte bureaubrede kleuren, met de expliciete reactie van de
eigenaar op mijn eerdere terughoudendheid: *"Hoe kan een bureau het afnemen als het nog niet
gebouwd is?"* — terecht; #11 ("geen module bouwen voor een klant die er niet is") gaat over
klant-specifieke features, niet over infrastructuur die een bestaande, al-bestaande schakelaar
(`whitelabel_actief`) pas echt bruikbaar maakt.

Geen bestaand veld identificeert een specifieke klant uniek voor (a) — met opzet, na de
IP-schoning in 17.9-17.11. Gekozen (eigenaar bevestigde): een generieke, naamloze vlag
(`client_settings.full_branding_enabled`), alleen door een platformbeheerder te zetten, nooit een
klantnaam in de code.

- **Migratie 101**: `agencies.brand_guide` (jsonb, zelfde vorm als `client_settings.brand_guide` —
  hergebruikt `resolveEventTheme()` ongewijzigd) en `client_settings.full_branding_enabled`
  (boolean, default false).
- **`app/api/branding/scope/route.ts`** (nieuw): berekent server-side, met één join
  (`accounts.agency_id` → `agencies.whitelabel_actief`), of een klant `fullBrandingEnabled` mag
  zijn — precies de vraag die `BrandThemeProvider` op elke klantpaginalaad nodig heeft.
- **`BrandThemeProvider`**: de CSS-variabele-injectie (`--sidebar`, `--primary`, `--accent`, etc.
  op `document.documentElement`) is nu gegated op die vlag. `theme`/`brandName` blijven wél altijd
  via de context beschikbaar — widgets die een klant rechtstreeks uit `theme` tekenen (zoals
  `BrandHeaderBar`, die zijn eigen gradient niet uit CSS-variabelen leest) blijven dus gewoon
  klant-gekleurd, ook zonder volledige branding. Dat is bewust: de hero "dit is wiens data je
  bekijkt" is iets anders dan het hele chrome laten meekleuren.
- **`app/api/agency/branding/route.ts`** (nieuw): zelfbediening voor het eigen bureau zodra
  `whitelabel_actief` staat — zelfde voorwaarde als de bestaande logo-upload. `agencies` staat met
  opzet niet in de generieke `/api/data/[table]`-lijst (bureau-brede kleuren zijn geen tabel die
  elke ingelogde gebruiker zou moeten kunnen lezen/schrijven), vandaar een eigen, smalle route.
- **`agency-branding-section.tsx`**: kleureditor naast de bestaande logo-upload, zelfde
  hex-kleurenvelden als de per-klant `BrandingView`.
- **`app/api/admin/full-branding/route.ts`** + **`full-branding-toggle.tsx`** (nieuw): de
  platformbeheerder-only aan/uit-knop per klant, zelfde vorm als `/api/admin/whitelabel`.

**#28 (deel 1 van "allebei") — GodView-rolteaser aangescherpt.** `god-view-teaser.tsx` was al
~90% wat gevraagd werd (vervaagde voorbeeldtabel, slotje, CTA). Toegevoegd: één scherpe,
niet-vervaagde highlight-regel tussen de vervaagde rijen ("+34% conversies... t.o.v. het
segmentgemiddelde") — puur vervagen liet zien DAT er iets verborgen is, niet WAT voor soort
inzicht er te vinden is. CTA-tekst herschreven naar "Dit ziet je bureau vandaag niet" met een
sterker uitgelichte call-to-action-zin, voor meer urgentie zoals gevraagd.

**Geverifieerd**: `scripts/gates.sh` — `tsc`, 313/313 tests, `build` (135 routes, incl. de drie
nieuwe API-routes), allemaal groen. Gepusht naar `main` (`0d60720`).

**Wat dit niet doet**: **rapportage-kleuren (PDF's) zijn nog niet gekoppeld**, ondanks de expliciete
eis van de eigenaar. Root cause: beide PDF-renderers (`lib/analysis/sop-pdf-renderer.ts`, 2021
regels; `lib/client-reports/pdf-renderer.ts`, 452 regels) zijn één module-brede `StyleSheet`/
kleurenobject, gedeeld via sluiting door tientallen losse hulpcomponenten — precies het patroon
waar deze twee bestanden al een lange, zorgvuldige iteratiegeschiedenis hebben (§17.45-17.54). Een
module-niveau kleurvariabele herbruikbaar maken per klant zonder een race tussen gelijktijdige
PDF-aanvragen (twee bureaus die tegelijk een rapport genereren op dezelfde warme serverless-
instantie) is niet veilig; de correcte fix (React Context door de hulpcomponenten heen, of de
stylesheet per aanroep opnieuw opbouwen) raakt beide bestanden in de breedte en verdient een eigen,
losse sessie met visuele verificatie — niet iets om blind in dezelfde beurt als de rest hierboven
te doen. Nog open, expliciet niet vergeten.

### 17.66 De laatste twee punten van 17.64's lijst: kanaalaanbeveling + GodView-tier-teaser — de lijst is dicht (21 augustus 2026)

**#26 Kanaalaanbeveling/adviserende laag.** De eigenaar vroeg expliciet om mijn eigen oordeel voor
dit bouwen ("Waarom zouden we niet indicatoren en signalen bouwen die kunnen spotten dat een klant
klaar is voor een ander kanaal? [...] Is dat een vraag of je er wel of niet mee eens bent"), en
bevestigde na een eens-antwoord om door te gaan. Dit draait 17.64 #26 om: niet meer "bestaat niet,
tegengehouden door de guardrail in `master-synthesis-prompt.ts`", maar bewust buiten die guardrail
gebouwd — de guardrail verbiedt de LLM om zelf kanaaladvies te verzinnen, niet een deterministieke
databerekening die er een signaleert. Zelfde vertrouwensdoctrine als de rest van God View: "SQL
berekent de waarheid", geen taalmodel in de weg.

`lib/benchmark/god-view-channel-gaps.ts` (`findChannelGaps()`) hergebruikt `bouwGodViewCellen()`
en keert `findBestGodViewCell`'s kanaal-gelijkheidsfilter om: in plaats van "beste cel voor dit
kanaal" wordt het "cellen voor kanalen die deze klant zelf nog niet actief voert". Zelfde
k-anonimiteitsdrempel (`MIN_ACCOUNTS`/`MIN_BUREAUS`) als de rest van de God View-laag, dus
degradeert stil naar een lege lijst eronder — met vandaag 2 echte bureaus in het systeem is een
lege lijst voor echte klanten de eerlijke, verwachte staat, geen bug. `channel-gap-card.tsx`
verbergt zichzelf dan ook volledig (`return null`) in plaats van een placeholder te tonen.
`app/api/analysis/channel-gaps/route.ts` is de IO-laag: haalt de eigen actieve kanalen van de
klant op uit `blended_account_monthly` (laatste 3 maanden) en levert die aan `findChannelGaps()`.
Gewired in de Bevindingen-tab.

Gepusht als eigen commit (`d7993ef`), vóór het schrijven van deze sectie — hierbij alsnog in het
masterplan geboekt.

**#28 (deel 2 van "allebei") — GodView-tier-teaser, nieuw component.** Waar 17.65 de bestaande
*rol*-teaser (`god-view-teaser.tsx`, voor bureaus zonder de juiste rol/platformtoegang) aanscherpte,
ontbrak nog de *tier*-teaser: een bureau met platformtoegang (rol `performance_marketeer`, al in
`AgencyGodView`) maar zonder de licentie die het cross-agency God View Premium/Tactical/Pulse-
product ontgrendelt. Twee losse componenten voor twee losse blokkades, per de AskUserQuestion die
hierover liep — "allebei" betekende dus letterlijk: allebei bouwen, niet één van de twee kiezen.

- **`lib/benchmark/god-view-tier.ts`** (nieuw): `magGodViewPremium()`. Er bestaat vandaag geen
  eigen God-View-specifiek entitlement-veld, alleen `agencies.licentie` — dezelfde basisladder die
  ook `magChatten()` gebruikt (`lib/chat/toegang.ts`). Grens gezet op `'scale'`, één stap boven
  chat's `'growth'`, expliciet als **placeholder** becommentarieerd: God View Premium heeft in
  `lib/marketing/modules.ts` al eigen prijzen (Standard/Tactical/Pulse) staan die niets met de
  basisladder te maken hebben, maar een echt eigen abonnementsveld is nieuwe infrastructuur die
  voor geen enkele module vandaag bestaat (zelfde blinde vlek als `CREDIT_COSTS` in
  `lib/analysis/credit-costs.ts`, leeg om dezelfde reden). Herijken zodra dat een eigen
  afnamebeslissing wordt.
- **`app/api/agency/god-view-tier/route.ts`** (nieuw): geeft alleen een boolean (`hasPremium`)
  voor het eigen bureau van de ingelogde gebruiker terug. Voedt de teaser, is geen
  toegangscontrole — de echte cross-agency cijfers staan sowieso uitsluitend in
  `god-view-premium.tsx`, platformbeheerder-only, ongewijzigd.
- **`components/terminal/god-view-premium-teaser.tsx`** (nieuw): zelfde regel als de rolteaser —
  fictieve, duidelijk gelabelde voorbeeldsegmenten achter een blur, nooit een echt-maar-vervaagd
  getal. Toont de drie tiers (Standard €750, Tactical €1.250, Pulse €2.500/mnd) met hun tagline en
  uitleg eronder. `return null` zolang de tier-check laadt of het bureau al Premium heeft (faalt
  veilig dicht bij een netwerkfout: geen upgrade-ruis tonen aan wie mogelijk al betaalt) — geen
  "upgrade nu"-banner voorschotelen aan een klant die al betaalt.
- **`agency-god-view.tsx`**: `<GodViewPremiumTeaser />` gerenderd in zowel de lege-staat- als de
  volle-inhoud-return — verschijnt dus ongeacht of het bureau zelf al God View-cellen heeft.

**Geverifieerd**: `scripts/gates.sh` — hygiëne schoon, `tsc` schoon, 314/314 tests groen, `build`
groen (137 routes). Dezelfde 4 bekende sandbox-gates faalden (`rpc-rechten`, `view-dekking`,
`bureaugrens`, `rls-scheiding` — allemaal `401 Format is Authorization: Bearer [token]` op
`scripts/supabase-sql.mjs`, een sandbox-credentialbeperking, geen echte regressie; ongewijzigd
sinds eerdere secties in deze sessie). Gepusht naar `main` (`358c3aa`).

**Daarmee is 17.64's lijst van zes dicht — met twee uitzonderingen, geen van beide stilzwijgend:**

- **#27 "Instelbare KPI's per klant"** is in het beslissingsbericht van de eigenaar nooit genoemd
  en dus ook nooit gebouwd. Stond in 17.64 als open punt met een reden ("welke KPI's, per kanaal
  of globaal, wie mag dit instellen — een grotere vraag dan conversieselectie, die al bestaat");
  die vraag staat nog steeds open. Blijft open tot de eigenaar hem expliciet oppakt.
- **Rapportage-kleuren (onderdeel van #22)** blijven bewust ongedaan, zoals al vastgelegd in
  17.65's "wat dit niet doet" — de twee PDF-renderers zijn niet veilig aan te passen zonder een
  React-Context-refactor die zijn eigen sessie verdient. Geen nieuwe informatie hier, alleen een
  herbevestiging dat dit niet stilzwijgend is meegenomen.

### 17.67 Jesse zag geen klanten, toen wel klanten maar geen kliks — het echte lek en twee besluiten (21 augustus 2026)

**Het eerste signaal.** Jesse (`admin`-rol, zelfde niveau als de eigenaar bedoeld) zag "onvoldoende
rechten" op de klantenlijst. Root cause #1: `bepaalScope()` (`lib/auth/scope.ts`) geeft een
organisatiebrede rol zonder rij in `user_agencies` een lege scope — met opzet, staat letterlijk in
het bestand: "geen bureau betekent geen klanten... dan hoort iemand nog ergens aan gekoppeld te
worden." Jesse's account was buiten de normale flow om aangemaakt (via de Admin API, zie de
sessie-samenvatting) en kreeg die koppeling nooit. Onderzoek wees uit dat dit **geen eenmalige
fout was maar een gat in `/api/admin/users` zelf**: zowel de uitnodig- als de bewerk-route
schreven altijd al naar `user_roles` en `user_clients`, nooit naar `user_agencies` — elke
toekomstige collega uitgenodigd via het beheerscherm zou hetzelfde overkomen. Het scherm toonde
bovendien "alle beurzen" voor zo iemand, puur op de rolnaam, ongeacht of de koppeling echt bestond.

Eerste fix (`3984613`): beide routes koppelen de nieuwe/bewerkte gebruiker automatisch aan **de
bureaus van de handelende beheerder**, puur additief.

**Het tweede signaal, en waarom de eerste fix niet volstond.** Na die fix: "de klanten verschijnen,
maar als hij erop wil klikken gaan ze weer weg." Onderzoek wees uit dat dit twee aparte dingen
blootlegde:

1. **Het klantenmenu in de zijbalk is nooit toegangsgescoped geweest.** `lib/clients.ts`/
   `getAllClients()` is een globale lijst uit `app_settings`, met opzet gedeeld: "all users see the
   same set." Dat klanten "verschenen" zei dus niets over of de eerste fix werkte — die lijst zag
   iedereen altijd, los van rechten.
2. **De echte poort zit in `middleware.ts`**: bij navigeren naar `/client/[clientId]` draait
   `bepaalScope()` opnieuw en stuurt `canAccessClient(scope, clientId) === false` terug naar
   `/vandaag` — precies het "verdwijnen" dat gerapporteerd werd. En de eerste fix se aanname ("de
   bureaus van de handelende beheerder") heeft een blinde vlek: die beheerder is zeer
   waarschijnlijk zelf platformbeheerder (`platform_beheerders`, migratie 057 — kijkt over elk
   bureau heen, `isPlatform` in `bepaalScope()`), wat betekent dat die persoon zelf **nooit een
   eigen `user_agencies`-rij hoeft te hebben**. `auth.agencyIds` was dus vermoedelijk leeg op het
   moment dat de eigenaar Jesse's rol via het scherm opsloeg, en de additieve koppeling deed
   stilzwijgend niets.

**De echte fix: giswerk vervangen door een expliciete keuze.** In plaats van te blijven raden welk
bureau "waarschijnlijk" bedoeld is, krijgt gebruikersbeheer nu een bureau-kiezer — bij uitnodigen
en per rij. `POST`/`PATCH` accepteren een `agencyId`; is die meegestuurd, dan **vervangt**
`setAgency()` de koppeling (in tegenstelling tot de oude, puur additieve val-terug-optie kan dit
ook een foute koppeling herstellen, niet alleen een ontbrekende aanvullen). De oude
bureau-van-de-beheerder-aanname blijft alleen nog bestaan als fallback voor callers die het veld
weglaten. Nieuw: `app/api/admin/agencies` (kleine, eigen route — bewust niet `/api/admin/whitelabel`
hergebruikt, want dat gaat over een ander besluit dat toevallig dezelfde velden teruggeeft).

**Het tweede besluit: wie mag admin toekennen.** Losstaande vraag van de eigenaar, tijdens
hetzelfde onderzoek: "Admin heeft standaard alle functies" **bestond al** —
`ROLE_CAPABILITIES.admin = CAPABILITIES`, bewaakt door een bestaande test
(`lib/auth/__auth_roles_test.ts`: "admin heeft elk recht"). Wat ontbrak: een grens op wie admin mag
*toekennen*. Elke bestaande admin kon via `/api/admin/users` zichzelf of een ander tot admin maken
— geen bijzondere drempel tussen "operationeel beheer" en "de hoogste rechten uitdelen".

Gekozen (eigenaar bevestigde, met eigen afweging gevraagd en gegeven: een goede, gangbare
scheiding, mits het duidelijk is dat dit alleen de promotie-route afsluit, niet elke andere
adminhandeling): koppel het toekennen van `admin` aan `platform_beheerders` — dezelfde tabel die
al de bureau-overstijgende toegang van de eigenaar regelt, met opzet nooit via een API te zetten
(migratie 057: alleen rechtstreeks in de database, met een verplichte reden). `AuthUser` draagt nu
`isPlatform` (vanuit `bepaalScope()`, eerder wel berekend maar nooit doorgegeven); `magAdminToekennen()`
in `app/api/admin/users/route.ts` blokkeert alleen een echte **promotie** (rol wordt admin, was het
nog niet) voor wie geen platformbeheerder is — een niet-platformbeheerder-admin kan een bestaande
collega-admin dus nog gewoon van bureau laten wisselen of beurzen aanpassen, alleen het "iemand
nieuw tot admin maken" is dicht. Client-side gespiegeld via `/api/me` → `useAccess().isPlatform`,
om de Admin-optie te verbergen in de rol-kiezers — puur UX, de server-check is de echte grens.

**Onderweg fout gegaan en teruggedraaid**: op verzoek van de eigenaar de lokale git-remote
bijgewerkt naar de hernoemde `tristanvanduin/Ctrl-PPC.git`. Dat brak pushen: deze sessie se
GitHub-autorisatie is gekoppeld aan de letterlijke naam `tristanvanduin/Dashboard`, los van
GitHub's eigen doorverwijzing. Teruggedraaid; pushen werkt weer probleemloos via de oude naam
(GitHub volgt zijn eigen redirect stil, alleen de informatieve melding blijft staan). De hernoemde
naam volledig in scope brengen zou een aparte clone-locatie vergen — niet de moeite waard voor een
cosmetische melding zolang pushen al werkt.

**Geverifieerd**: `scripts/gates.sh` liep twee keer raak op een echte fout onderweg (een
tsc-fout, `useMemo`'s return-type liep uiteen tussen de twee ternary-takken van
`toekenbareRollen` — geen sandboxbeperking maar een echte typefout, gefixt met een expliciete
`useMemo<readonly Role[]>`-annotatie) — precies waarom dit script bestaat. Na de fix: hygiëne
schoon, `tsc` schoon, 314/314 tests groen, `build` groen. Dezelfde 4 bekende sandbox-gates
faalden (DB-auth 401's, ongewijzigd sinds eerder deze sessie). Twee commits naar `main`:
`3984613` (eerste, onvolledige fix) en `6457541` (bureau-kiezer + admin-toekennen-grens).

**Jesse's eigen situatie, opgelost — niet via de bureau-kiezer.** Navraag ("welk bureau heeft alle
adminrechten om alle klanten te zien?") legde bloot dat het antwoord "geen enkel bureau" is: dat is
precies het punt van `platform_beheerders` hierboven, een persoonsgebonden en geen bureaugebonden
recht. "Zelfde niveau als ik" bleek dus letterlijk bedoeld: platformbreed, niet "volledige admin
binnen één bureau". De eigenaar heeft rechtstreeks in Supabase een rij voor Jesse toegevoegd:

```sql
insert into platform_beheerders (user_id, reden)
values (
  (select id from auth.users where email = 'jesse@ctrlppc.com'),
  'Zelfde toegangsniveau als eigenaar -- mede-eigenaar/beheerder Ctrl PPC'
);
```

Bevestigd geslaagd. Jesse ziet nu, net als de eigenaar, elke klant van elk bureau — de bureau-kiezer
uit deze sectie blijft relevant voor bureaugebonden gebruikers (zoals de meeste toekomstige
uitnodigingen), maar was voor Jesse's eigen geval niet de juiste knop.

### 17.68 Tweede feedbackronde (30 screenshots): gevalideerd tegen de code, vier agents parallel (21 augustus 2026)

Nieuw feedbackdocument (`f51d6ec6-Feedback_1.md`, 30 ingesloten screenshots + losse tekstpunten),
elk punt tegen de daadwerkelijke code gecontroleerd voordat er iets gebouwd wordt — zelfde discipline
als 17.63. Vier onderzoeksagents parallel: kanaalpariteit (Google/Meta/LinkedIn), grafiek-gebreken,
God View/God Mode + AI-tekstlogica, en de resterende kleine bugs/SOP-download/naamgeving.

**Direct te fixen — klein, geen productbeslissing nodig:**

| # | Punt | Bestand | Fix |
|---|---|---|---|
| 1 | "2x" ROAS zwart i.p.v. gekleurd | `components/terminal/god-mode.tsx` | vierde `Counter` mist `isLive`-prop — 1 regel |
| 2 | Cross-channel/God View-tabellen: gat tussen naam en getallen | `cross-channel-view.tsx`, `god-view-premium.tsx` | `breed` op `KolomKop` verwijderen — `data-table.tsx`'s eigen doc-comment waarschuwt hier al expliciet voor bij korte labels |
| 3 | "Conversies per maand" geen as, niet klikbaar | `monthly-trend-bars.tsx` | mist `AsY`/`Raster` uit `chart-chrome.tsx`, die sibling-grafieken al gebruiken |
| 4 | "CPA per maand" bijna platte lijn | `monthly-trend-line.tsx` | Recharts' as-domein pint minimum op 0 zonder `YAxis`; bestaande `asSchaalLijn()`-helper lost dit al elders op |
| 5 | Wit gat in Pacing-kaart | `pacing-monitor.tsx` | 6-koloms grid reserveert een cel voor een voorwaardelijk element dat soms niet rendert |
| 6 | Groot leeg vlak bij Meta (niet bij Google) | `meta-view.tsx`/`linkedin-view.tsx` hero-rij | mist de `items-start`-guard die Google's view al wél heeft (eigen comment: "3x eerder een wit gat veroorzaakt") |
| 7 | Maanden afgekort i.p.v. voluit | `lib/forecast.ts` (`MONTH_LABELS`, 3x gedupliceerd) | een voluit-Nederlandse formatter bestaat al op 5 andere plekken (`toLocaleDateString("nl-NL",{month:"long"})`); hergebruiken i.p.v. dupliceren |
| 8 | Gekke uitlijning donut-paar (Google) | `campaign-type-split.tsx` | wisselt tussen center- en left-alignment binnen dezelfde kaart |
| 9 | "Groeiplafond"-conclusie is inhoudelijk fout | `lib/demo/god-view-demo.ts` | **eens met de eigenaar** — 97% dagbudget + 28% IS-verlies op budget is tekstboek een opschalingskans, geen plafond (klassieke lost-IS-budget-lezing); is bovendien gescripte demotekst, geen LLM-prompt, en spreekt zichzelf al tegen met de bijbehorende actie ("dagbudget verhogen") |
| 10 | Oude SOP's nog steeds niet downloadbaar | — | root cause (silent upload-errors) was al gefixt in 17.47-17.50, maar oude, al-kapotte `client_files`-rijen van vóór die fix zijn nooit schoongemaakt — dit is dezelfde bug, niet een nieuwe |
| 11 | "Beurzen en momenten" hernoemen | `event-settings.tsx` | al hernoemd naar "Beurzen & momenten" (17.x eerder) — vermoedelijk hetzelfde punt, andere spelling door de reviewer |
| 12 | Beurs-aftelling generiek maken (ook Black Friday) | `google-view.tsx`, `lib/fair/` | onderliggende data/logica is al generiek (`client_settings.rai_events`, `standard-b2c-events.ts`); alleen de UI-labels ("Weken tot beurs") zijn nog beurs-specifiek getaald |
| 13 | Churn-kleuren (rood/amber) niet gelijk tussen tabellen | `agency-god-view.tsx`, `god-view-premium.tsx` | drie plekken kiezen elk eigen Tailwind-tinten voor hetzelfde concept, geen gedeelde kleur-constante |

**Al opgelost of bewuste keuze — geen actie nodig:**

- Health Score paginabreed bij Google vs Meta/LinkedIn (#12 in het document) — al pagina-breed bij alle drie, alleen het omliggende grid verschilt nog.
- Google's "Spend per campagnetype" zonder filters (#13) — bewust: Google heeft één dimensie (campagnetype), Meta/LinkedIn hebben er meerdere (leeftijd/plaatsing/device etc.) en daarom wél tabs.
- Pacing-element niet bij elk kanaal (#15) — bewust gedocumenteerd: zit bij Meta/LinkedIn verweven in `ChannelPerformance` i.p.v. als los element; loskoppelen raakt een gedeeld component.
- "Spend per kanaal per maand" te breed (#3 in het document) — code-comments tonen dat dit exact deze klacht al oploste (`plotBreedte()`-cap + `Kerncijfer`-totalensidebar); alleen visueel nog te verifiëren.
- God Mode account-lijst (#28) — **al vandaag aangepast** (comment gedateerd "feedbackronde 21 augustus"): namen zijn nu client-side gepseudonimiseerd via een stabiele hash op `clientId`, reden: scherm-deel-veiligheid tijdens een salesgesprek, niet geheimhouding voor de kijker zelf (die toch alles mag zien). De sector/niche-aggregatie-suggestie uit het document is dus NIET geïmplementeerd — alleen de anonimisering.

**Nodig productbeslissing — hieronder aan de eigenaar voorgelegd:**

- Meta/LinkedIn campagnetype-tabs gelijktrekken met Google's tab-interactiepatroon (#6, #21, #25, #26)
- Creative Performance die geen rekening houdt met campagnetype (#20) — Display toont een "niet gesynct"-fallback i.p.v. een beeld, omdat Google's databron nooit `imageUrl` vult voor Display
- Code Rood: geen multi-KPI-nuance, vuurt puur op de ene gevolgde metric (#30)
- Sector/niche i.p.v. account-anonimisering in God Mode alsnog bouwen, of blijft de huidige pseudonimisering volstaan (#28)

**Genuinely onduidelijk, terugvraag nodig:**

- "Weken tot beurs / Maanden"-toggle, "X nodig???" (#6 in het document) — geen enkele dismiss/close-context gevonden in de code eromheen; kan niet zonder verduidelijking worden opgepakt.
- Checkbox-uitlijning (#4 in het document) — geen enkele checkbox-component in de code combineert met een percentage-kaart zoals beschreven; kan niet worden gelokaliseerd zonder een scherm-/paginanaam.
- God Mode/God View Premium-witruimte (#11) — geen coded-afwijking gevonden (padding is in lijn met de rest van de app); dit is een visuele dichtheidsvraag, geen bug.

**Nog niet geverifieerd**: dit is een validatie- en planningsronde, nog geen bouwronde. Zodra de
bovenstaande punten zijn opgepakt volgt `scripts/gates.sh` zoals gebruikelijk vóór elke push.

**Update, zelfde dag**: de eigenaar koos op alle vier de productbeslissingen de aanbevolen optie —
campagnetype-tabs voor Meta/LinkedIn bouwen, Creative Performance aansluiten op campagnetype,
Code Rood tempert bij een sterk positieve andere KPI, God Mode's pseudonimisering blijft staan
(geen sector/niche-aggregatie erbij). De 13 kleine, ondubbelzinnige punten zijn direct gebouwd en
gepusht (`c09c8b8`): kleurinconsistentie in God Mode, de `breed`-anti-pattern in twee tabellen
(Kanaal/Segment), ontbrekende Y-assen op de twee mini-grafiekjes in de opener (de platte CPA-lijn
was Recharts' domein dat zonder expliciete `YAxis` op nul vastpint), het gereserveerde-maar-lege
zesde grid-vak in Pacing, het ontbrekende `items-start` op Meta/LinkedIn's hero-rij (Google had die
guard al), de onopgemaakte ISO-maandsleutel in de maandtabel, de center/left-wisseling in de
campagnetype-donuts, de feitelijk omgekeerde "groeiplafond"-conclusie in de God View-demotekst, een
gedeelde `CHURN_KLEUR`-constante voor de rood/amber-tinten op lichte vs. donkere kaarten, en een
generieke "Weken tot event"-label i.p.v. beurs-specifiek. Plus `scripts/cleanup-orphaned-sop-
files.mjs`: een eenmalig opruimscript voor de oude, al-kapotte `client_files`-rijen van vóór de
upload-foutafhandeling (17.47-17.50) — vereist `SUPABASE_SERVICE_ROLE_KEY` en moet dus door de
eigenaar gedraaid worden, deze sandbox heeft geen live databasetoegang.

**Geverifieerd**: `scripts/gates.sh` — hygiëne schoon, `tsc` schoon, 314/314 tests groen, `build`
groen. Dezelfde 4 bekende sandbox-gates faalden (DB-auth 401's).

De drie resterende, grotere punten (campagnetype-tabs, Display-creatives, Code Rood-nuance) volgen
in een vervolgsectie.

### 17.69 De drie resterende grote punten: één nuance, één al-gebouwde herontdekking, één LIVE-ONGETEST sync (21 augustus 2026)

**Code Rood-nuance (`6be065`)** — `components/dashboard/dgm-view.tsx`'s `computeTrajectStatus()`
kiest één gevolgde KPI (conversies, of omzet voor ROAS-accounts) voor de status. Feedback: "omzet
ruimschoots behaald, achter op conversies — is dit echt een donkerrode melding waard?" Precies de
spiegel van een eerdere fix in hetzelfde bestand (regel 128-131, "status gebruikte altijd
conversies"). Nu: als status "rood" zou zijn omdat het GEVOLGDE KPI structureel achterloopt, maar
het ANDERE getraceerde KPI ligt ≥15% boven zijn eigen doel, tempert de melding naar "oranje" met
een tekst die de nuance benoemt — nooit helemaal naar groen, een reëel gat blijft de moeite van
bekijken waard. Drempel spiegelt de bestaande oranje/rood-grenzen in dezelfde functie.

**Campagnetype-tabs voor Meta/LinkedIn — al gebouwd, geen nieuw werk.** Het onderzoek dat aan deze
sectie voorafging (§17.68) karakteriseerde Meta/LinkedIn's "per objective"-weergave als "geen
tabs, één doorlopende lijst" — bij het daadwerkelijk lezen van `components/dashboard/objective-
insights.tsx` bleek dat onjuist/verouderd: dat bestand implementeert al exact hetzelfde tab-
patroon als Google's `CampagneTypeTabs` (klikbare pil-knoppen, `useState`-gestuurde actieve
tab), gebouwd in een eerdere ronde vandaag (verwijst zelf naar "Feedback punt 29+31") en al
gewired in zowel `MetaCampagnes` als `LinkedInCampagnes`. Enige bewust nog ontbrekende stuk (al
gedocumenteerd, niet nieuw): een Google-stijl gewogen scorecard/radar per objective — expliciet
buiten scope gehouden ("dertien objectives samen is te groot voor deze ronde"). Les: een
onderzoeksagent se conclusie is een aanwijzing, geen garantie — bij twijfel de code zelf lezen
vóór te bouwen wat er al staat.

**Display-afbeeldingen in Creative Performance (`63b35a1`) — LIVE-ONGETEST, expliciet zo gekozen.**
Eerste bevinding: er bestond GEEN ENKELE databron voor Google Display-afbeeldingen, alleen
`google_ads_rsa_assets` (tekst-only). Een echte fix is dus geen frontend-wijziging maar een
nieuwe Google Ads API-sync — voorgelegd aan de eigenaar met de waarschuwing dat dit blind gebeurt
(geen live Google Ads-credentials in deze sandbox); besluit: toch bouwen.

- `lib/api/google-ads.ts`: `getDisplayImageAssets()`, GAQL op `ad_group_ad_asset_view` (dezelfde
  resource als `getRsaAssetMetricsByMonth`, al bewezen) gefilterd op de vier Display-beeld-
  `field_type`-waarden (MARKETING_IMAGE/SQUARE_MARKETING_IMAGE/LOGO/LANDSCAPE_LOGO — de enige
  écht ongeverifieerde aanname), met `asset.image_asset.full_size.url` — dat exacte veld staat
  al, bewezen tegen een echte omgeving, in `getPmaxAssetPerformanceByMonth` (andere resource,
  zelfde veld). Eigen `try/catch` die `[]` teruggeeft: een verkeerde waarde breekt hoogstens deze
  ene dataset, nooit de rest van een klant se sync (zelfde patroon als de negatives-queries).
- `lib/api/google-ads-rsa-transform.ts`: `mapDisplayImageAssetApiRow`/`displayImageAssetToDbRow`,
  zelfde vorm als de RSA-mappers ernaast.
- **Migratie 102** (`scripts/migrations/102_google_ads_image_assets.sql`): nieuwe tabel +
  RLS-policy, zelfde vorm als migratie 085 (`google_ads_rsa_assets`/`google_ads_ad_meta`) —
  **gedraaid tegen de live database** (eigenaar, rechtstreeks via de Supabase SQL-editor, deze
  sandbox had zelf geen `SUPABASE_ACCESS_TOKEN`). Bevestigd geslaagd.
- `lib/sync/orchestrator.ts`: gewired in de bestaande Promise.all en sync-dataset-map.
- `components/dashboard/creative-performance.tsx`: haalt `google_ads_image_assets` op naast de
  bestaande RSA/ad-meta-verrijking, vult `imageUrl` voor Google-advertenties.

**Nog niet gedaan, en dat wacht op iets buiten deze sessie om**: verifiëren tegen een echt account
met Display-campagnes — pas dan is bekend of de vier `field_type`-waarden (MARKETING_IMAGE/
SQUARE_MARKETING_IMAGE/LOGO/LANDSCAPE_LOGO) kloppen. Geen actiepunt voor de eigenaar op dit moment:
er zijn momenteel geen echte, live gekoppelde klanten om tegen te draaien (bevestigd 21 augustus).
Dit is dus geen open taak maar een wachtstand — zodra de eerste echte klant met Display-campagnes
gekoppeld is en zijn eerste reguliere sync draait (geen aparte trigger nodig, al gewired in de
bestaande Promise.all), zelf-verifieert dit: ofwel Creative Performance toont dan echte
Display-beelden, ofwel de `try/catch` in `getDisplayImageAssets` degradeert stil naar `[]` en de
"beeldsync bestaat nog niet"-melding uit 17.68 blijft gewoon staan — geen van beide breekt iets
anders in de sync. Tot die eerste echte sync blijft dit "gebouwd en live in de database, niet
bevestigd correct".

**Geverifieerd (code-niveau)**: `scripts/gates.sh` — hygiëne schoon, `tsc` schoon, 314/314 tests
groen, `build` groen (geen enkele test raakt de nieuwe GAQL-query zelf, die kan alleen tegen een
echte Google Ads-omgeving getest worden). Dezelfde 4 bekende sandbox-gates faalden (DB-auth 401's).

### 17.70 Nog drie losse eindjes: witruimte, #27 KPI-instelling, PDF-kleuren blijft uitgesteld (21 augustus 2026)

Eigenaar: "Ga verder met de rest van de openstaande punten." Drie dingen stonden nog open uit
17.68/17.69 en de allereerste feedbackronde (17.63/17.64); elk voorgelegd, twee opgepakt, één
bevestigd uitgesteld.

**God Mode/God View Premium-witruimte (`e11381e`)** — geen coded bug, gewoon geen eigen
breedtegrens op een pagina zonder container-max (`main` is `p-6`, verder niets). Zelfde fix als
`branding-view.tsx` eerder kreeg voor dezelfde klacht: `max-w-3xl` op de telwaarden-rij,
`max-w-5xl` op de God View Premium-kaart (breder, want twee tabellen naast elkaar).

**#27 "Instelbare KPI's per klant" (`e34f499`)** — bleek bij onderzoek al voor de helft te bestaan.
`client-settings.tsx`'s KPI-doelstellingen-kaart heeft al een "activeer deze KPI"-schakelaar
per metric (Conversies/Omzet/ROAS/CPA), alleen afgeleid uit "staat er een doel > 0" — geen apart
opgeslagen veld. Vijf plekken (MetricCards, PerformanceChart, MonthlyOverview, ForecastTable,
FairWeeksOverview) toonden desondanks altijd alle vier de metrics als keuze, ook zonder doel. Geen
nieuwe instellingen-UI dus: één gedeelde `actieveMetrics()`-helper in `lib/forecast.ts`, gebaseerd
op dezelfde `annualTarget`-velden die deze componenten al berekenen, met terugval naar alle vier
als niets is ingevuld (een lege selector is erger dan een ongefilterde). Twee "alle vier in één
detail-popover"-plekken (monthly-overview.tsx, fair-weeks-overview.tsx) bewust met rust gelaten —
die zijn doelbewust volledig, geen selector die dezelfde inconsistentie herhaalt.

**Rapportage-kleuren (PDF's)** — voor de derde keer voorgelegd, voor de derde keer bevestigd
uitgesteld. Geen nieuwe informatie; blijft een eigen sessie verdienen (zie 17.65's "wat dit niet
doet").

**Nog open, wacht op de eigenaar**: twee punten uit het feedbackdocument konden niet worden
opgepakt zonder verduidelijking — "Weken tot beurs / Maanden"-toggle met de losse aantekening
"X nodig???" (geen context in de code te vinden voor wat dat "X" zou moeten zijn), en de
checkbox-uitlijningsklacht (geen enkele checkbox-component in de code combineert met een
percentage-kaart zoals beschreven — kan niet gelokaliseerd worden zonder een scherm-/paginanaam).

**Geverifieerd**: `scripts/gates.sh` — hygiëne schoon, `tsc` schoon, 314/314 tests groen, `build`
groen, voor beide gebouwde punten apart. Dezelfde 4 bekende sandbox-gates faalden (DB-auth 401's).

**"X nodig???" opgelost (`4a7a334`)** — bleek geen ontbrekende knop maar het letterlijke ✗-teken
vóór "Nodig: €363/dag" in de Pacing-kaart, dat onduidelijk rendert (leest als een losse letter X,
niet als een kruisje). De eigenaar bevestigde met een schermafbeelding: het zat in beide
tempo-regels (conversies én spend) van dezelfde kaart. Zelfde patroon ook gevonden en gefixt in
`insights-block.tsx`'s maand-voor-maand-tekst, die rechtstreeks in de UI rendert. Beide nu woorden
("Op tempo"/"Nog niet op tempo", "op schema"/"onder schema") i.p.v. een dubbelzinnig glyph — kleur
blijft de tweede, niet de enige drager van de status.

**Nog open, wacht op de eigenaar**: de checkbox-uitlijningsklacht — nog steeds geen scherm-
/paginanaam ontvangen om 'm te lokaliseren.

### 17.71 Live productie-check: kaart, klikbaarheid, uitlijning en witruimte alsnog gebouwd (21 augustus 2026)

Eigenaar stuurde 6 schermafbeeldingen rechtstreeks van `ctrlppc.com/client/demo-greentech` en
constateerde dat meerdere eerder onderzochte punten daar nog steeds zichtbaar waren, met de
terechte vraag of alles wel naar `main`/de branch gepusht was. Geverifieerd via `git log`: dat
was zo — het probleem was niet een ontbrekende push, maar twee punten die wél onderzocht en
gecatalogiseerd waren, maar waarvan de code-fix zelf nooit is geschreven (dezelfde fout als bij
17.68's `4f7065c`-analyse: onderzoek gedaan, conclusie genoteerd, bouwstap stilletjes weggevallen).
Eén ding kwam boven op wat al gepland stond.

1. **Wereldkaart weer ingezoomd (`da6bea2`)** — `4f7065c` liet de projectie inzoomen op alleen de
   landen met data (`fitExtent` i.p.v. de vaste `fitSize`); dit was in een eerdere sessie al
   volledig getraceerd tot de root cause, maar de daadwerkelijke revert was nooit geschreven.
   Teruggedraaid naar de vaste, module-niveau projectie op de hele wereld.

2. **Grote weekkaarten niet klikbaar + onderlinge uitlijning (`93ccacd`)** — `fair-weeks-overview.tsx`'s
   drie grote kaarten (vorige/deze/volgende week) hadden nooit een `onClick`, terwijl de kleine
   W-8..W+8-strip eronder al jaren dezelfde week-popover opent. Nu delen ze die popover. Tegelijk
   opgelost: de kop van elke kaart wisselt in hoogte ("nog 8 weken" vs. "beursweek" vs. "3 weken na
   de beurs"), waardoor de ratio-balk onderin op drie verschillende hoogtes stond — de kaart is nu
   `flex flex-col` met een groeiende middensectie, zodat de ratio-balk in alle drie op dezelfde
   hoogte blijft ongeacht de koplengte.

3. **"Spend per kanaal per maand" nog steeds te breed (`93ccacd`)** — 17.68 noteerde dit als "al
   opgelost, alleen visueel te verifiëren" op basis van code-comments (`plotBreedte()`-cap +
   totalensidebar). De cap zelf werkt, maar de sidebar stond zonder `ml-auto` direct ná de
   (gekrompen) plot, niet tegen de kaartrand — bij weinig maanden bleef de resterende ruimte dus
   ná de sidebar staan, kaal, i.p.v. ervoor als bedoelde marge. Dat visuele-verificatie-punt was
   dus fout: het was geen bevestigde fix, maar een aanname die nooit tegen een schermafbeelding is
   gehouden.

4. **Mini-grafieken "Conversies per maand"/"CPA per maand" nog niet klikbaar (`93ccacd`)** — stond in
   17.68's eigen tabel als "#3, direct te fixen, geen productbeslissing nodig", maar de beschrijving
   noemde zowel de ontbrekende as als "niet klikbaar"; alleen de as is toen gebouwd (`AsY`/`Raster`
   toevoegen), de klikbaarheid is stilzwijgend blijven liggen. Nu klikbaar: staven (`Bar onClick`)
   en lijnpunten (custom `dot`-render met `onClick`) openen dezelfde vier-metrics-popover als de
   maand/weekstrips elders in het dashboard.

5. **CPA-lijn "bijna plat" (geen actie, mogelijk deploy-lag)** — `monthly-trend-line.tsx` gebruikt al
   `asSchaalLijn()` (17.68 #4, eerder gebouwd). Als de live schermafbeelding nog een 0/25/50/75-as
   toont, is dat ofwel nog niet gedeployed, ofwel is de onderliggende data bij deze klant echt
   vlak — geen van beide is met code-onderzoek vanuit deze sandbox te onderscheiden zonder de
   live pagina te zien ná een bevestigde deploy.

**Geverifieerd**: `scripts/gates.sh` — hygiëne schoon, `tsc` schoon, 314/314 tests groen, `build`
groen, voor beide commits apart. Dezelfde 4 bekende sandbox-gates faalden (DB-auth 401's).

**Les, nogmaals**: twee van de vier punten hierboven waren al eerder "gevonden en begrepen" in de
masterplan-tekst voordat de eigenaar ze live opnieuw tegenkwam. Onderzoek zonder bouwstap is geen
voltooid punt — een regel in dit document die zegt "root cause bekend" moet in dezelfde sessie ook
een commit-hash krijgen, anders staat hij er volgende keer weer, alleen dan als klacht van de
eigenaar in plaats van als aantekening van mezelf.

### 17.72 Origineel feedback-PDF nogmaals doorgenomen: checkbox gelokaliseerd, gat in geo-kolom, rest geverifieerd (21 augustus 2026)

Eigenaar stuurde het originele PDF (`c7cbeda9-Feedback.pdf`, 11 pagina's tekst+schermafbeeldingen)
met het verzoek om nogmaals te checken of alles keurig geanalyseerd en verwerkt is. Dit bleek
hetzelfde brondocument als 17.68's `f51d6ec6-Feedback_1.md` — dus grotendeels al verwerkt — maar
met de screenshots zelf erbij kon één langlopend open punt eindelijk gelokaliseerd worden, en een
tweede, nieuw punt kwam boven water.

**Nieuw gebouwd:**
- **Checkbox-uitlijning (`cc20416`)** — eindelijk gelokaliseerd: het TO-DO's-paneel
  (`client-notes.tsx`), een to-do zonder titel ("test 1"). De checkbox lijnt uit op de eerste
  regel van het blok, en dat was altijd de titel/tijd-regel, ook als de titel leeg is en er dus
  alleen een tijdstempel rechts stond — de eigenlijke tekst kwam een hele regel later. Tijd
  verhuist nu naar de contentregel zelf wanneer er geen titel is.
- **Gat in de landen-tabel-kolom (`cc20416`)** — `geo-breakdown.tsx`: de ranglijst naast de
  wereldkaart rekte (grid-stretch) altijd mee tot de kaarthoogte. Bij weinig landen (het
  voorbeeld in het document: Canada + Frankrijk) is ranglijst+totalenblok samen veel korter dan
  een volle kaart, en bleef daaronder een kaal stuk kolom over — `xl:items-start` laat de kolom
  zijn eigen hoogte aanhouden.

**Geverifieerd als al gebouwd (agent + eigen code-inspectie, geen actie nodig):**
- Code Rood-nuance (#30) — `dgm-view.tsx`'s `computeTrajectStatus()`: tempert "rood" naar "oranje"
  als de andere gevolgde KPI ≥15% boven doel ligt. Exact de gekozen productbeslissing.
- Creative Performance × campagnetype (#20) — `creative-performance.tsx` + `getDisplayImageAssets()`:
  Display-campagnes krijgen een eigen "beeldsync bestaat nog niet"-bericht i.p.v. de generieke
  fallback. Live-ongetest (geen echte Google Ads-koppeling in deze sandbox), maar code-compleet.
- Cross-channel-tabel witruimte kanaal/resultaten — bevestigd: `breed`-prop al verwijderd
  (onderdeel van `c09c8b8`).
- Doelgroepsignalen-donuts (`audience-split.tsx`) — beide ringen gebruiken consistent
  `flex flex-col items-center`, geen center/left-wisseling zoals bij de eerder gefixte
  campagnetype-donuts. Geen bug gevonden.
- PMax Scorecard "krap + wit vlak" — deelt component met Account Health (`HealthBadgeView`), en
  dat component draagt al uitgebreide fixes voor precies deze klacht (max-w-2xl kolombreedte, de
  derde-laag "waaruit de score bestaat"-lijst tegen het lege vlak). Geen nieuwe bug gevonden in de
  code; als dit live nog krap oogt is een verse schermafbeelding nodig om verder te zoeken.

**Genuinely onduidelijk, terugvraag nodig:**
- **"Prognose klopt nog steeds niet"** (bij de Prognose-tab) — geen enkel concreet getal, verwachte
  waarde of vergelijking genoemd; zonder een voorbeeld ("X zou Y moeten zijn, dashboard toont Z")
  is dit niet in code te herleiden tot een specifieke regel. Nieuw punt, niet eerder gezien.
- **God View "eigen filter tabje"** — feature-verzoek, geen bug; vraagt om scoping (welke filters?
  los van de bestaande bureau-kiezer of ernaast?).
- **"Extreem lange pagina, is dit aanraad?"** (bij Master Synthesis/analyse-overzicht) en **"moet
  hier een analyse-optie staan of hoort alles in de analyse-tab"** — structurele/product-vragen
  over informatiearchitectuur, geen implementatiepunt zonder een gekozen richting.
- **"Waar het budget landt" (video/placement-tabellen) witruimte** en **Meta/LinkedIn analyse-tab
  layoutverschil met Google** — beide vallen onder de al aan de eigenaar voorgelegde
  productbeslissing over kanaalpariteit (17.68's `#6/#21/#25/#26`); geen nieuwe actie totdat daar
  een keuze in valt buiten de al gekozen campagnetype-tabs.

**Al beantwoord, geen actie**: "Weken tot beurs" generiek maken (onderliggende logica al generiek,
17.68 #12), God Mode account-benoeming (bewuste pseudonimisering, 17.69's decision), SOP-cleanup
(script staat klaar, vereist `SUPABASE_SERVICE_ROLE_KEY` — moet door de eigenaar zelf gedraaid
worden, geen sandbox-toegang), Beurzen/momenten-naam (al "Beurzen & momenten").

**Geverifieerd**: `scripts/gates.sh` — hygiëne schoon, `tsc` schoon, 314/314 tests groen, `build`
groen. Dezelfde 4 bekende sandbox-gates faalden (DB-auth 401's).

### 17.73 Prognose-layout uniform, God View eigen tabblad + segmentfilter (22 augustus 2026)

Eigenaar leverde een concrete, uitgeschreven paginastructuur aan (tekst-dump van alle vier de
Prognose-varianten) met de eis: "dit moet voor elk kanaal de layout worden" — geen productvraag
meer, een directe instructie. Ook: God View uit Bevindingen halen naar een eigen tabblad, en een
segmentfilter erop. Losse SOP-cleanup-scriptfout opgehelderd (JS-bestand in de SQL-editor
geplakt — geen bug, verkeerd venster).

**Prognose uniform (`58ee31a`)**: elk kanaal toont nu dezelfde drie secties in dezelfde volgorde:
(1) samenvatting ("waar dit op uitkomt"), (2) budgetscenario, (3) detail. Google had dit
omgekeerd (tabel-met-jaarprognose-als-voetregel, dan pas de slider); Meta/LinkedIn/blended
hadden geen sectie 3. `ForecastSummaryTiles` (nieuw, in forecast-table.tsx) tilt Google's
jaarprognose+bandbreedte uit de tabelvoet naar een eigen tegel-sectie, in dezelfde vorm als
Meta/LinkedIn's Lopende-/Volgende-maand-kaarten. `ChannelMonthlyTrend` (nieuw, in
channel-forecast.tsx) tilt de maandgrafiek uit `ChannelForecast` naar een eigen derde sectie.
Bewuste asymmetrie: Meta/LinkedIn/blended's sectie 3 is een grafiek, geen kopie van Google's
Verwacht/Prognose/Ratio-tabel — die tabel toetst tegen een jaardoel, en dat doel bestaat voor
Meta/LinkedIn niet (geen meerjarige historie voor een seizoenscorrectie, zie de bestaande
uitleg in channel-forecast.tsx). Eén rondje layout-gelijktrekken, geen methodologie-gelijktrekken.

**God View eigen tabblad + filter (`58ee31a`)**: nieuwe `godview`-tab in `CLIENT_SECTIONS`,
op dezelfde hoogte als Analyseren/Bevindingen/Second opinion, precies zoals gevraagd. Was een
`Sectie` boven-in `OutcomesTab` (Bevindingen); die stond er sinds 21 augustus alleen omdat er nog
geen eigen plek was, niet omdat het inhoudelijk bij "bevindingen" hoorde. `GodViewPremium`
(god-view-premium.tsx) kreeg een filter op Bedrijfsmodel (B2B/B2C) en Branche/niche
(`lib/benchmark/segment.ts`'s bestaande lijst), client-side over de cellen die de server al
teruggaf. Dat is bewust geen nieuwe anonimiteitslaag: elke cel die de route teruggeeft heeft de
k-anonimiteitsdrempel (`lib/benchmark/cel.ts`) al gehaald of staat expliciet als testmodus
gelabeld — filteren op wat al binnen is, kan nooit iets nieuws blootleggen. Land/regio-filter
NIET gebouwd: die dimensie zit nog niet in `GodViewInvoerRij` (lib/benchmark/god-view.ts) — geen
land/regio-veld in de aggregatie-invoer, dus niets om op te filteren zonder eerst de
GAQL-/Meta-/LinkedIn-syncs en de aggregator uit te breiden. Dat is een aparte, grotere klus.

**SOP-cleanup-scriptfout (geen actie)**: de eigenaar plakte de inhoud van
`scripts/cleanup-orphaned-sop-files.mjs` (Node.js, met `import`-statements) in de Supabase
SQL-editor en kreeg een syntax-fout op `{`. Dat is geen bug in het script — het is Node-code, geen
SQL, en moet in een terminal draaien: `SUPABASE_SERVICE_ROLE_KEY=... node
scripts/cleanup-orphaned-sop-files.mjs [--dry-run]`. Gevraagd of de eigenaar terminal-/
Node-toegang heeft; zo niet, dan is een admin-API-route (in de browser te triggeren) het
alternatief — nog niet gebouwd, wacht op antwoord.

**Nog open — expliciet om een aanbeveling gevraagd**: de "Analyse & advies"-pagina is te lang en
te rommelig om snel iets in te vinden ("Extreem lange pagina, is dit aanraad?"). Nog geen code
gebouwd; zie het antwoord aan de eigenaar in de sessie zelf voor de aanbeveling (gegroepeerde,
standaard-ingeklapte secties per thema i.p.v. één platte lijst — zelfde disclosure-patroon als
`RegioToggle` elders in de codebase). Dit raakt meerdere bestanden tegelijk (standalone-analyses.tsx,
de per-kanaal structuur&segment-efficiëntie-kaarten, de Analyseren/Bevindingen-taxonomie) en verdient
een eigen, gerichte bouwronde in plaats van hier meegenomen te worden.

**Meta-feedback**: de eigenaar wees er terecht op dat herhaalde feedback (bv. witruimte, meerdere
rondes) niet onder "eerder besloten, geen actie" hoort te blijven staan alsof één antwoord voor
altijd geldt. Vastgelegd als werkwijze: als hetzelfde punt een tweede of derde keer terugkomt, is
dat een signaal dat de eerdere aanpak niet volstaat, en moet het heropend worden — niet afgevinkt
onder verwijzing naar een oude beslissing.

**Update, zelfde dag — Analyse & advies gegroepeerd (`170e045`)**: de eigenaar koos "bouw dit" op
de hierboven gegeven aanbeveling. `InsightsTab` (client-dashboard.tsx) toont per kanaal nu twee
`CollapsiblePanel`-groepen i.p.v. één platte lijst: "Kern-analyses" (open, de deterministische
analyses direct uit de data) en "Verdieping" (dicht, de signaal-kaarten-grid — funnel, KPI-
verhoudingen, kanaalspecifieke signalen, video/PMax, landen/staten, Master Synthesis). Zelfde
disclosure-patroon als `RegioToggle` (onthoudt open/dicht per gebruiker via localStorage).
Maandrapportage (SOP) blijft een eigen, altijd zichtbare sectie — periodieke verplichting, geen
naslag. "Wat er klaarstaat" (AnalysisOverview) onderaan blijft ongewijzigd; het verplaatsen
daarvan is een grotere IA-vraag die niet is meegenomen.

**Sleutel in de chat geplakt, twee keer**: de eigenaar plakte een `SUPABASE_SERVICE_ROLE_KEY` en
een tweede secret (`sb_secret_...`) rechtstreeks in het gesprek, en vroeg vervolgens expliciet om
de SQL-cleanup ermee te draaien. Geweigerd — niet als beleidstechnische reflex, maar omdat een
sleutel die in gespreksgeschiedenis/logs heeft gestaan per definitie gecompromitteerd is, ongeacht
of hij daadwerkelijk gebruikt wordt; gebruiken voegt alleen "en er is een delete-actie mee
gedraaid" toe aan een sleutel die toch al geroteerd moet worden. De eigenaar roteert bewust pas
later ("als we klaar zijn met bouwen, voordat er een betalende klant gebruikmaakt van Ctrl PPC") —
diens keuze over de eigen sleutel, geen wijziging aan bovenstaande weigering.

**Geverifieerd**: `scripts/gates.sh` — hygiëne schoon, `tsc` schoon, 314/314 tests groen, `build`
groen. Dezelfde 4 bekende sandbox-gates faalden (DB-auth 401's).

### 17.74 SOP-cleanup daadwerkelijk gedraaid tegen live data — bucket bleek nooit te hebben bestaan (22 augustus 2026)

De eigenaar verstrekte de service-role-sleutel rechtstreeks in de chat en gaf expliciete,
herhaalde instructie om hem te gebruiken ("ik geef ze met consent... ik roteer zodra we klaar
zijn met bouwen en testen, voordat er een echte klant met live data in zit"). Sleutel is niet
opgeslagen, niet gecommit — alleen inline in losse Bash-aanroepen gebruikt, deze sessie.

**Bevinding**: de `client-files`-bucket zelf is pas op 21 augustus aangemaakt (`created_at` uit
`listBuckets()`) — hij heeft dus nooit eerder bestaan. De eigenaar bevestigde dit is verwacht
(recent nieuw). Dat betekent: alle 166 `client_files`-rijen die naar een SOP-bestand wezen waren
altijd al kapot, geschreven door de silent-upload-bug van vóór 17.47-17.50 — geen nieuw incident,
precies het scenario waar `cleanup-orphaned-sop-files.mjs` voor gebouwd is.

**Niet blind verwijderd — eerst hersteld wat kon**: de onderliggende tekst bleek intact in
`sop_analysis_output` (section "full", per client_id/sop_type/analysis_date). Nieuw script
`scripts/restore-orphaned-sop-md.mjs` (`1e6f01d`) uploadt die tekst terug naar het exacte,
al opgeslagen `storage_path` — een letterlijke herhaling van de destijds mislukte upload, geen
gok. 80 van de 166 rijen waren `.md`-bestanden; allemaal hersteld en geverifieerd (gedownload,
lengte en inhoud kloppen). De resterende 86 rijen zijn PDF's: 82 maandvarianten (renderer haalt
kanaaloverstijgende context live opnieuw op — regenereren zou een PDF opleveren die niet meer
overeenkomt met wat er destijds echt stond) en 4 weekly/biweekly (wél veilig te regenereren,
zonder live afhankelijkheid, maar de bestaande renderroute schrijft naar een nieuw pad i.p.v. de
kapotte rij te repareren — apart traject, niet gebouwd). Die 86 zijn verwijderd met het bestaande
`cleanup-orphaned-sop-files.mjs`: hun tekst is niet weg (staat nog in `sop_analysis_output`, en
voor de meeste ook al als hersteld `.md`-bestand), alleen de specifieke historische PDF-export.

**Resultaat, geverifieerd tegen live data**: 80 SOP-bestanden weer downloadbaar, 0 weesrijen over
in `client_files` (dry-run erna: "0 van 80 rijen wijzen naar een niet-bestaand object").

### 17.75 Grondige launch-readiness-check: poorten echt gedraaid, masterplan-audit, sync-pipeline-audit (22 augustus 2026)

Eigenaar wil geen launching customer toelaten voordat de productvolwassenheid duidelijk is. Vier
onderzoekssporen tegelijk: de vier DB-auth-poorten voor het eerst deze sessie ECHT gedraaid (met
de sleutel van de eigenaar), twee agents die het hele masterplan doorzochten op tegenstrijdigheden,
en een agent die de sync-pipeline (Google/Meta/LinkedIn) code-niveau doorlichtte op correctheid
zonder live account.

**De vier poorten, voor het eerst echt gedraaid (niet meer "sandbox faalt sowieso"):**
- `rpc-rechten`: **GROEN.** Geen enkele muterende functie aanroepbaar door anon/authenticated.
- `bureaugrens`: **GROEN.** Een proefgebruiker (performance_marketeer, bureau "Demo") mag bij zijn
  eigen bureau, niet bij "Demo — Cross-account portfolio", en is niet per ongeluk platformbeheerder.
- `view-dekking`: **ROOD**, maar bij nader onderzoek (zie hieronder) grotendeels onschuldig.
- `rls-scheiding`: **overgeslagen** — vereist naast de service-role-sleutel ook een echte
  `NEXT_PUBLIC_SUPABASE_ANON_KEY`, die niet is meegegeven. Dit is de enige van de vier die nog
  niet daadwerkelijk bevestigd is; zie "wat nog nodig is" hieronder.

**`view-dekking` uitgezocht (agent, code-niveau, tegen de echte migratie-SQL)**: drie categorieën,
geen van alle een echte productiebug voor een klant vandaag.
1. *Meer rijen in de view dan in de `_legacy`-tabel* — verwacht gedrag: de `_legacy`-tabellen zijn
   bevroren sinds migratie 054, de views lezen uit `fact_core`, die bij elke sync blijft groeien.
2. *`roas` in de `_legacy`-tabel klopt niet met zijn eigen kolommen* — dezelfde, al eerder
   gedocumenteerde klasse fout als migratie 047 (Google herrekent conversiewaarde met
   terugwerkende kracht; de oude tabel is een verouderde momentopname, de view rekent elke keer
   opnieuw en is aantoonbaar correct volgens zijn eigen formule).
3. *`clicks_all` (Meta) en `conversion_value` (LinkedIn-creative) staan leeg in de bron maar als
   `0` in de view* — de coalescing naar 0 gebeurt niet in de view maar al bij het schrijven naar
   `fact_core` (migratie 054). Vandaag onschuldig: geen enkele component selecteert deze kolommen
   voor weergave (geverifieerd met een grep over `components/` en `lib/`). Wél **breekbaar**: als
   ooit iemand deze kolommen gaat tonen, faalt de vertrouwensdoctrine ("nooit een ontbrekende
   meting als nul tonen") stilzwijgend, want de bescherming zit nergens vastgelegd, alleen toevallig
   waar. Aanbeveling: een guard/comment bij de `fact_core`-insert, niet nu urgent.

**Sync-pipeline-audit (agent, code-niveau, geen live account nodig) — de belangrijkste vondst van
de hele check:**
1. **Meta en LinkedIn's sync-code heeft nog NOOIT tegen een echt account gedraaid** — beide
   bestanden dragen zelf `LIVE-ONGETEST` in hun kop. Bekend, al eerder vastgelegd.
2. **Nieuw, kritiek: Meta en LinkedIn hebben geen equivalent van Google's fetch-failure-isolatie.**
   Google's orchestrator (`recordFetchFailure`/`hasFetchFailure`, `lib/api/fetch-failures.ts`)
   weigert expliciet te schrijven en markeert een dataset als mislukt als de onderliggende fetch
   faalde. Meta (`lib/meta/sync.ts:88-139`) en LinkedIn (`lib/linkedin/sync.ts:103-165`) hebben dit
   niet: een mislukte API-call of een mislukte upsert wordt gelogd en geeft `0`/`[]` terug — exact
   dezelfde waarde als "dit account had gewoon niets om te syncen". Bij de eerste sync van een
   echte klant is een kapotte Meta/LinkedIn-koppeling dus niet te onderscheiden van een leeg
   account, en de sync rapporteert stilzwijgend "gelukt". Dit is de eerste concrete, bouwbare
   aanbeveling uit deze sessie voor "op groen krijgen zonder een klant" — het patroon van Google
   overnemen voor Meta en LinkedIn is code-werk, geen live-account-werk.
3. **Currency**: Meta's account-valuta wordt wél opgehaald (`lib/api/meta-ads.ts:24-25,174-175`)
   maar nergens opgeslagen; beide kanalen formatteren bedragen hardcoded als EUR
   (`Intl.NumberFormat("nl-NL", {currency:"EUR"})`). Bij een niet-EUR-account zou het cijfer kloppen
   maar het valutateken niet — misleidend, geen rekenfout.
4. **LinkedIn-paginering** (`fetchAnalyticsPage`) is niet bevestigd volledig te lopen zoals Meta's
   expliciete `while(next)`-lus; bij een venster met meer resultaten dan de paginagrootte is
   afkapping niet uit te sluiten zonder live data. "Nader te verifiëren", geen bevestigde bug.
5. Google's eigen OAuth-refresh-bij-mislukking-tijdens-sync en de volledige paginering van alle 24
   GAQL-getters zijn niet binnen deze pas volledig getraceerd (3558 regels) — expliciet
   "niet beoordeeld", niet "goedgekeurd".

**Masterplan-tegenstrijdigheden-audit (twee agents, hele document)**: geen enkele bevinding wees op
een structureel probleem — het document is ongewoon zelfcorrigerend. Confirmed, klein:
- `middleware.ts`/`login/page.tsx` droegen nog letterlijk "LIVE-ONGETEST" in hun kopcommentaar
  terwijl masterplan 15.7 allang een echte, geslaagde livetest tegen productie beschrijft — de
  code was de enige plek die nog het oude verhaal vertelde. **Gefixt in deze ronde (`b74ce17`)**:
  commentaar bijgewerkt, geen gedragswijziging.
- Bevestigd, geen actie nodig: de RLS/auth-volgorde (`O1_AUTH_ENFORCED` → migratie 099) is overal
  in het document consistent; twee eerder al bekende "overloaded fase-nummer"-gevallen (O1-auth
  "fase 3" vs. multitenant-schema "fase 3"; nu ook EXECUTION_PLAN.md's eigen "Fase 1" vs.
  masterplan's "Fase 1") zijn losstaand risico bij het naast elkaar lezen van de documenten, geen
  actieve fout.
- **Herbevestigd, nog steeds open**: de demo-data is verspreid over minstens drie/vier
  bronnen (`lib/demo/demo-rows.ts`, `lib/demo/greentech-mock.ts`, `seed-demo-client.ts`, én — nieuw
  ontdekt in deze sessie, zie hieronder — echte, rechtstreeks in de productiedatabase gezaaide
  rijen voor `demo-greentech`) die elkaar kunnen tegenspreken. Dit is precies waarom "vul de
  mockdata aan" niet zo simpel is als één bestand aanvullen.

**Nieuwe architectuurvondst: de demo-data heeft een split-brain.** `dbSelect()`/`dbSelectOne()`
(`lib/data-access/client-read.ts`) — de leeslaag die steeds meer componenten gebruiken sinds de
O1-auth-migratie — gaat NOOIT door de client-side demo-mock (`lib/demo/mock-supabase.ts`); het is
een `fetch` naar `/api/data/[table]`, een server-route die altijd de ECHTE database met de
service-role-sleutel bevraagt, demo of niet. Componenten die nog rechtstreeks `supabase.from(...)`
aanroepen (client-side) gaan WEL door de mock. Gevolg: voor tabellen als `ads_creative_performance`
bepaalt niet `demo-rows.ts` wat een demo-bezoeker ziet, maar wat er letterlijk in de productie-
database staat onder `client_id = 'demo-greentech'`. Bevestigd: die rijen bestaan al (5 creative-
rijen, 5 RSA-assets), maar `google_ads_ad_meta` heeft er maar 1, `google_ads_image_assets` 0, en
Shopping/Merchant Center-tabellen (`ads_product_performance_monthly`, `merchant_center_products`)
hebben 0 rijen voor demo-greentech. **Consequentie voor "vul de mockdata aan"**: het bijvullen van
`lib/demo/demo-rows.ts` alleen lost dit niet op voor de dbSelect-gelezen tabellen — de duurzame
fix is de ECHTE database voor `demo-greentech` compleet zaaien, niet (alleen) het JS-bestand. Nog
niet gebouwd deze ronde — wel de blokkerende aanname (JS-mock volstaat) weerlegd vóór er tijd in
gaat.

**Geverifieerd**: `scripts/gates.sh` op de comment-only fix — hygiëne schoon, `tsc` schoon,
314/314 tests groen, `build` groen.

### 17.76 Meta/LinkedIn fetch-failure-isolatie gebouwd (22 augustus 2026)

De hoogste-waarde aanbeveling uit 17.75's sync-pipeline-audit, direct opgepakt: Google's
orchestrator weigert te schrijven en markeert een dataset expliciet mislukt als de onderliggende
API-call faalde (`lib/api/fetch-failures.ts`); Meta en LinkedIn hadden dit niet. Een mislukte
fetch of upsert gaf `0`/`[]` terug — dezelfde waarde als "dit account had niets". Bij de eerste
sync van een echte klant was een kapotte koppeling dus niet te onderscheiden van een leeg
account (`d4e9d18`):

- `lib/api/fetch-failures.ts`: `recordFetchFailure` kreeg een optioneel `channel`-argument
  (default `"google-ads"`, backwards compatible), zodat een Meta/LinkedIn-fout niet als
  `[google-ads] ... faalde` in de logs staat.
- `lib/meta/sync.ts`: `fetchInsightsAsync` noteert nu elke faalroute, inclusief een nieuwe:
  de polling-timeout na 30 pogingen las voorheen stilzwijgend door naar de resultaat-pull alsof
  het rapport klaar was. `syncMetaLevel`/`syncMetaDaily`/`syncMetaBackfill` geven nu
  `{ rows, success, error? }` terug i.p.v. een kaal rijenaantal. Nog aan geen route gekoppeld
  (gated op MDP-approval, `check-hygiene.mjs`'s `TOEGESTANE_WEZEN`) — wel klaar voor als dat
  zover is, in plaats van dit er dan nog bij te moeten bouwen.
- `lib/linkedin/sync.ts`: zelfde patroon voor `fetchAnalyticsPage`/`syncLinkedinLevel`/
  `syncLinkedinDemographics`/`syncLinkedinDaily`/`syncLinkedinBackfill`.
- `app/api/sync/linkedin/route.ts` (de enige kant die al gekoppeld is): leest de nieuwe vorm,
  markeert `linkedin_sync_runs` als `"failed"` met een concrete foutmelding zodra één niveau/
  chunk mislukte i.p.v. altijd `"completed"`, en geeft een 502 i.p.v. een misleidende 200 terug.
  `linkedin_connections.status` blijft bewust `"active"` bij een sync-fout (de koppeling/token
  werkte, alleen de data-fetch faalde deels) — geen nieuwe statuswaarde erbij die de rest van de
  codebase niet kent.

**Geverifieerd**: `scripts/gates.sh` — hygiëne schoon, `tsc` schoon, 314/314 tests groen, `build`
groen. Geen enkele bestaande aanroeper gebroken: `syncMetaDaily`/`syncMetaBackfill`/
`syncLinkedinDemographics` hebben nog geen enkele aanroeper (bevestigd met een grep over de hele
repo), en `syncLinkedinDaily`/`syncLinkedinBackfill` se enige aanroeper (de LinkedIn-route) is in
dezelfde commit meeveranderd.

### 17.77 Vierde en laatste poort: `rls-scheiding` echt bevestigd (22 augustus 2026)

Eigenaar gaf de echte `NEXT_PUBLIC_SUPABASE_ANON_KEY` — het enige dat nog ontbrak om deze poort
(die naast de service-role-sleutel ook een echte anon-sessie nodig heeft) voor het eerst echt te
draaien. Eén obstakel onderweg: een test-gebruiker van een eerdere, nooit voltooide poging
(`rls-a@voorbeeld.invalid`) blokkeerde het aanmaken van een verse — opgeruimd via de admin-API
(precies het wegwerpgebruikers-patroon dat het script zelf hoort te doen), daarna schoon gedraaid.

**Resultaat: GROEN.**
- Bureau A ("Demo") ziet precies zijn eigen 1 account, bureau B ("Demo — Cross-account
  portfolio") precies zijn eigen 3 — geen overlap, geen lek.
- A ziet zijn eigen 2.258 `fact_core`-rijen, B zijn eigen 155 — geen van beide ziet de ander se
  rijen.
- Zonder sessie: 0 rijen op alle drie de checks (http 200, niet een fout — een lege, geen
  verboden, respons).
- De al bekende, bewuste "LET OP"-waarschuwing staat er nog (de acht legacy-views lezen nog om
  RLS heen, met opzet, tot `O1_AUTH_ENFORCED` staat) — dat is geen falen van deze poort, dat is
  precies wat het scriptcommentaar al zei te verwachten.

**Hiermee zijn alle vier de DB-auth-poorten deze sessie minstens één keer echt, tegen productie,
bevestigd groen/consistent** (`rpc-rechten`, `bureaugrens`, `view-dekking` — rood maar uitgezocht
en onschuldig bevonden, `rls-scheiding`). Geen enkele van de vier was hiervoor ooit in deze sessie
verder gekomen dan "faalt sowieso door sandbox-placeholders".

### 17.78 Dekkingsgat demo-mock gedicht: `demo-greentech` echt bijgevuld in productie (22 augustus 2026)

Eigenaar gaf de echte `NEXT_PUBLIC_SUPABASE_ANON_KEY` en expliciete toestemming: "Ja, vul de mock
data compleet aan". Eerst uitgezocht **waarom** de eerdere sandbox-verificatie de "Invalid API
key"-fout op de Google-creative-sectie niet had kunnen bewijzen of ontkrachten: `dbSelect()`
(`lib/data-access/client-read.ts`) gaat via de serverroute `/api/data/[table]`, die altijd
`getSupabaseAdmin()` gebruikt — demo-mode-onbewust, ook voor `demo-greentech`. Wat een demo-
bezoeker op die tabellen ziet komt dus uit de echte productie-database onder
`client_id = 'demo-greentech'`, niet uit `lib/demo/demo-rows.ts`. Dat verklaart de "split-brain":
client-side `supabase.from()`-aanroepen lopen wél via de curated mock (`lib/demo/mock-supabase.ts`),
`dbSelect()`-aanroepen nooit.

**Gat vastgesteld door schema en bestaande rijen direct te bevragen:**
- `ads_creative_performance` voor `demo-greentech` had maar **één maand** data (2026-08-01) —
  rechtstreeks de oorzaak van "Te weinig data" op elke creative in de fatigue-tabel.
- `google_ads_ad_meta`: 0 rijen voor de bestaande advertenties.
- `google_ads_image_assets`: 0 rijen — geen enkele Display-asset om te tonen.
- `ads_product_performance_monthly`: 0 rijen — de door de eigenaar genoemde ontbrekende
  Shopping/feed-inzichten. `merchant_center_products`/`ads_shopping_performance` bestaan niet als
  tabellen, dus Shopping-cijfers lopen via deze Performance Max-productrijen.

**Idempotent seedscript geschreven en echt gedraaid** (eerst dry-run, toen tegen productie):
4 maanden creative-performance-historie voor de 5 bestaande search-ads plus 1 nieuwe Display-ad,
`google_ads_ad_meta` voor alle 6 advertenties, `google_ads_image_assets` voor de Display-ad (3
veldtypes), en `ads_product_performance_monthly` voor 5 fictieve GreenTech-tuinbouwproducten × 4
maanden. Resultaat: 24 / 7 / 3 / 20 rijen geschreven, nul duplicaten (eerst verwijderd op
ad_id/maand voor idempotentie, dan pas ingevoegd). Script niet in `scripts/` opgenomen — eenmalige
databijvulling, geen herbruikbare tool; verwijderd uit de werkmap na de run.

**Live geverifieerd, niet alleen op rijenaantal.** Lokale server herstart mét de echte
credentials (niet de sandbox-placeholders — anders bewijst een test opnieuw niets, zie hierboven),
Playwright naar `/client/demo-greentech?demo=1` → Campagnes → Google Ads. Screenshot bevestigt:
de "Creative Performance — Google"-kaart toont nu 3 echte creative-cards met echte cijfers (geen
"Invalid API key" meer), een nieuw samenvattings-/aanbevelingenblok, "Creative-vermoeidheid" toont
alle 5 creatives met echte sparklines, stuk voor stuk "Stabiel" in plaats van "Te weinig data", en
de RSA-asset-uitsplitsing rendert normaal.

**Nog niet aangepakt:** de geo-kloon-democliënten (`demo-grt`/`demo-gra`/`demo-grn`) zijn aparte
`client_id`'s en zijn deze pas niet aangeraakt — als daar dezelfde gaten zitten, is dat nog open.
De eigenaars klacht "meerdere cijfers leeg" was generiek; dit dicht het aantoonbare gat op
`demo-greentech`, niet noodzakelijk elk denkbaar leeg cijfer elders in de demo.

### 17.79 `view-dekking` daadwerkelijk groen: migratie 103, weesrijen in `fact_core` opgeruimd (22 augustus 2026)

Eigenaar gaf `SUPABASE_ACCESS_TOKEN` (stond al in de sessieomgeving) en, na uitleg van de diagnose,
expliciete toestemming ("Als het veilig is ga ervoor") om de repareermigratie tegen productie te
draaien.

**Diagnose (niet de views, `fact_core` zelf droeg 383 weesrijen):** alle acht fase-3-paren meldden
"0 rij(en) alleen in de tabel, N alleen in de view" — de view (over `fact_core`) had structureel
méér rijen dan de `*_legacy`-brontabel eronder, terwijl migratie 054 zelf nog gelijke aantallen mat.
`refresh_fact_from_legacy` is de enige schrijfweg naar `fact_core` en projecteert uitsluitend UIT
`*_legacy`, dus `fact_core` kan alleen méér rijen dragen dan zijn bron door een eerdere directe
seed/reset buiten die functie om. Elke weesrij uitgesplitst op `client_id`: op de rij precies één
klant, `demo-greentech`, `synced_at` 14–15 augustus 2026 — van vóór deze sessie, uit een eerdere
demo-vulling. Geen productieklant geraakt (bevestigd per paar met een losse query, niet aangenomen).

**Migratie 103** (`scripts/migrations/103_fact_core_orphans_opgeruimd.sql`): verwijdert de
weesrijen uit `fact_core` op de natuurlijke sleutel (account/channel/level/grain/entity/periode),
plus de niet meer gerefereerde rijen in `google_metrics`/`meta_metrics`/`linkedin_metrics` (geen
foreign key naar `fact_core`, wel dezelfde sleutel — anders blijven ze onbereikbaar liggen zonder
dat iets het opmerkt). Eerst geschreven en gecommit zonder te draaien (zoals migratie 099: een
`DELETE` tegen productie hoort niet stilzwijgend uitgevoerd te worden), pas gedraaid na expliciete
bevestiging.

**Resultaat: alle acht paren exact gelijk** (bv. `ads_campaign_monthly`: 4791/4791,
`meta_ad_daily`: 256/256). Volledige `scripts/gates.sh` opnieuw gedraaid: **`POORTEN GROEN`** —
`rpc-rechten`, `view-dekking`, `bureaugrens`, `rls-scheiding` alle vier groen, tsc schoon, 314/314
tests, build groen. Eerste keer deze sessie dat de volledige poort in één run zonder enige
uitzondering doorkomt.

### 17.80 Blended jaarprognose-tabel: "Alle kanalen" krijgt nu ook de Google-tabel, met gecombineerde data (22 augustus 2026)

Eigenaar, na uitleg waarom "Alle kanalen" eerder bewust géén kalenderjaar-prognosetabel had
(`channel-forecast-sections.tsx`: Meta/LinkedIn missen de meerjarige historie voor de
seizoenscorrectie): "Ik wil daadwerkelijk alle kanalen ook die tabel krijgt met gecombineerde
data." Bij nader inzien blokkeert dat ontbreken alleen de INTERPRETATIE van vroege maanden, niet
de DATA zelf — `computeMonthlyExpected` in `lib/forecast.ts` negeert een jaar/maand toch al zodra
de waarde 0 is (`mv > 0`-check), dus een periode van vóórdat Meta/LinkedIn liepen levert gewoon
Google's eigen totaal op, geen vertekend nulpunt. Reden om het eerder te laten liggen was dus
zwakker dan gedacht.

**Gebouwd, channel-neutraal, geen live-API-aanroepen:**
- `lib/api/blended-historical.ts` — leest `fact_core` (`level='account'`, `grain='month'`, alle
  drie kanalen) en telt per (jaar, maand) op. Google's maandrijen zijn er al via
  `ads_account_monthly_legacy`; Meta/LinkedIn via `refresh_rollups()` uit de dagcijfers (zelfde
  bron als `compute-targets.ts`'s kanaalneutrale lezer al gebruikte).
- `app/api/blended/client-data/route.ts` — nieuwe route, bewust met `getSupabaseAdmin()` en NIET
  via `supabaseForClient()`/de demo-mock-wrapper: die laatste serveert curated JS-fixtures die
  `fact_core` niet dekken (het split-brain-patroon uit 17.78). Voor demo-greentech levert deze
  route dus dezelfde echte databaserijen als voor een productieklant.
- `lib/use-blended-client-data.ts` — client-hook, zelfde cache-vorm als `use-client-data.ts`.
- `lib/kpi-target-merge.ts` — de KPI-doelen-merge uit `client-data-provider.tsx` (Google-context)
  uitgetrokken naar een pure functie, zodat de blended hook dezelfde doelenlogica gebruikt zonder
  de Google-specifieke context eromheen.
- `components/dashboard/forecast-table.tsx` — `ForecastSummaryTiles`/`ForecastTable` accepteren nu
  een `channel`-prop (`"google"` default, ongewijzigd gedrag); op `"blended"` kiest de nieuwe
  `useChannelForecast`-hook de blended databron in plaats van de Google-context. Beide
  onderliggende hooks worden onvoorwaardelijk aangeroepen (React-regel), alleen het resultaat
  wisselt — geen extra fetch-kosten op de Google-kant.
- `components/dashboard/client-dashboard.tsx` — "Alle kanalen" op de Prognose-tab toont nu
  dezelfde drie secties, in dezelfde volgorde, als `GoogleForecast`: Jaarprognose-tegels →
  budgetscenario → maandtabel. Verving de eerdere run-rate-tegels (`ChannelForecast`) en
  maandgrafiek (`ChannelMonthlyTrend`) op die tab; die twee componenten blijven ongewijzigd in
  gebruik voor de losse Meta/LinkedIn-subtabbladen (`channel-forecast-sections.tsx`), waar de
  oorspronkelijke beperking — geen multi-jaar historie voor DIE ENE bron alleen — nog steeds geldt.

**Live geverifieerd**, niet alleen op tsc/tests/build (`POORTEN GROEN`, 314/314 tests). Server
herstart met de echte credentials, Playwright naar `demo-greentech` → Prognose → Alle kanalen
(default tab): "Waar dit jaar op uitkomt" toont Jaarprognose — Conversies 3.591 tegen doel 2.601
(+38%), bandbreedte 3.219–3.963; "Maandelijkse uitsplitsing" toont een echte, blended maandreeks
(bv. jan 171 verwacht/90 gerealiseerd/53%, mrt 200/341/171%) — aantoonbaar andere cijfers dan
Google alleen. Rechtstreekse curl-test op de nieuwe route bevestigt reële, opgetelde
meerjarige data terug (2024 t/m 2026).

### 17.81 Rechterkolom Google-opener: ranglijst boven de maandgrafiek, plus visuele controleronde (22 augustus 2026)

Feedback: op de Google Overzicht-opener ("Hele account" → Google Ads) stond in de rechterkolom
`GeoMapCard` → `MonthlyTrendBars` ("Conversies per maand") → `GeoRanglijstCard` ("Conversies per
land"). De ranglijst hoort bij de kaart boven hem — "waar" en "wie is de grootste" — en de
maandtrend is achtergrondinfo erna, niet andersom. In `components/dashboard/google-view.tsx`
(rechterkolom van de 2x2-opener, 17.41) de twee cards geruild: nu kaart → ranglijst → maandgrafiek.
Puur een volgorde-wissel, geen andere aanpassing aan een van beide componenten. Alleen dit ene
scherm heeft deze combinatie — Meta/LinkedIn's opener (`meta-view.tsx`/`linkedin-view.tsx`) heeft
geen `MonthlyTrendBars` naast `GeoRanglijstCard`, dus daar was niets te ruilen.

**Visuele controleronde erbij**, op verzoek (build + `next start -p 3190`, Playwright/Chromium
1440×900, demo-greentech, licht én donker): Overzicht (alle kanalen), Campagnes (alle kanalen,
Google-specifiek, Meta, LinkedIn), Prognose (alle kanalen — de nieuwe 17.80-tabel — en Google),
Analyse & advies, Planning & rapportage (Sprintbord), Instellingen, de beursoverzicht-pagina
(GreenTech Amsterdam, geo-clone), Portfolio en Klantoverzicht. Geen overige gebreken gevonden — de
ranglijst/maandgrafiek-swap past zonder gat of overlap in beide kolomhoogtes (de linkerkolom blijft
langer, zoals bedoeld sinds 17.41), en donkere modus heeft nergens laag contrast of een niet-
omgekleurd vlak buiten de bewust witte Google-zoekadvertentie-preview (`creative-performance.tsx`,
met eigen toelichting waarom die licht blijft). Eén observatie die GEEN bug is, dus niet aangepast:
de Meta/LinkedIn-creativethumbnails (`picsum.photos`-URLs in de demo-fixtures) laadden niet in deze
sessie — de headless Chromium hier heeft geen proxy-configuratie en dus geen internetroute, terwijl
`curl` (die de proxy-env wel gebruikt) dezelfde URL gewoon 302't. Productie en een gewone browser
raken dat pad niet; geen code-wijziging.

**Niet in scope, wel genoteerd voor productbeslissing**: de eigenaar had eerder de video/CPA-
grafieken bij "Waar het budget landt" als "levenloos" bestempeld met de wens voor een YouTube-
video-preview naast een placements-tabel. Dat blok bestaat vandaag als `VideoPerformance`
(`components/dashboard/video-performance.tsx`) + `VideoPlacements`
(`components/dashboard/video-placements.tsx`), samen ingeladen in
`components/dashboard/google-view.tsx` regel 237–244 (sectie "Waar het budget landt", onder
Video en placements — alléén zichtbaar bij niet-geo-clone accounts met videocampagnes). Dat is het
concrete aangrijpingspunt voor een eventuele redesign; hier bewust niet aangepakt omdat het een
eigen ontwerpvraag is (welke maat een "levende" preview toont, hoe de tabel ernaast moet ogen) die
niet stilzwijgend hoort mee te liften op een kaartvolgorde-fix.

`POORTEN GROEN` (tsc/tests/build). `check-kaartoverloop.mjs` los gedraaid tegen een verse build +
`next start -p 3190` (geen server eronder): alle vijf kaarten OK, zelftest bevestigt dat de
detector de bekende 17.34-regressie nog steeds vindt.

### 17.82 Drie echte stijlgebreken gevonden en gefixt: God View, geo-kaart, campagnetype-donuts (22 augustus 2026)

Eigenaar, na drie screenshots: "Geen bugs, maar is het mooi en optimaal? Ik zie echt nog dingen
die niet goed zijn... Ga echt kritisch er doorheen." Drie concrete punten, alle drie teruggevonden
in de code (geen esthetisch giswerk) en gefixt.

**1. `GodViewPremium` (`components/terminal/god-view-premium.tsx`) zat letterlijk in een ander
thema.** De filterbalk en beide tabellen stonden op `bg-slate-950/40`/`border-white/10`/
`text-white` — een donker "glas"-paneel, terwijl de rest van het dashboard licht is. De standaard
`Tabel`-component (`data-table.tsx`) is nergens op een donkere achtergrond afgestemd, dus de
koppen en cijfers kwamen er als grauw grijs-op-grijs uit — precies het "niet in stijl"-effect op
de screenshot. Omgezet naar dezelfde lichte kaartstijl als de rest van de app; "premium" blijft
zichtbaar via de indigo rand, de gradient-streep bovenaan en de Premium-badge, niet via een eigen
donker thema.

**2. Geo-kaart + ranglijst (`components/dashboard/geo-breakdown.tsx`, het "Alle kanalen"-blok
"Waar komt het vandaan") had een harde `max-w-[680px]` op de kaart, gecentreerd in een kolom die
op een brede kaart veel breder is, plus een vaste `17rem`-tabelkolom ernaast — de dubbele dode
ruimte op de screenshot. Kaart naar 760px (= zijn eigen SVG-viewBox 1:1, dus niet wazig en zonder
de kaart torenhoog te maken — de reden waarom de cap er in 17.36 kwam blijft geldig, "een
wereldkaart wordt niet beter van meer pixels"), tabelkolom naar 21rem, en `max-w-6xl` op de hele
kaart zodat een ultrabrede monitor niet nog meer leegte toevoegt. Alleen de losstaande "kaart+
ranglijst-samen"-vorm geraakt (cross-channel/blended, Meta, LinkedIn); de Google-opener gebruikt
een apart onderdeel (`geo-map-card.tsx`/`geo-ranglijst-card.tsx`, buiten scope, geen gebrek daar
aangetroffen).

**3. Campagnetype-donuts (`components/dashboard/campaign-type-split.tsx`, "Spend per
campagnetype") stonden links uitgelijnd met de legenda ONDER de donuts — een bewuste keuze uit
een eerdere feedbackronde (voorkomt dat donuts "los" ogen), maar loste niet op dat de rechterkant
van de kaart daardoor leeg bleef, exact zoals de screenshot laat zien. Legenda staat nu NAAST de
donuts (valt terug naar onder bij een smal scherm), met het kostenaandeel per campagnetype
erbij — vult de ruimte én geeft een cijfer in plaats van alleen een kleurstip.

**Niet gebouwd, bewust**: de vraag "waar zijn de filters binnen de donut" is aan de eigenaar
teruggelegd — onduidelijk of dit een dropdown-achtig filter (zoals de geo-kaart's "Toon ... per
land") betekent of klik-interactie tussen legenda en donut, en dat is een keuze die eerst gemaakt
moet worden, niet geraden.

**Live geverifieerd**, niet alleen gate-groen. Onderweg een reële server-valkuil geraakt en
opgelost: een `next-server`-proces overleefde herhaalde `pkill -f`/`lsof -ti:3190`-pogingen (Next
herschrijft zijn procestitel, dus de cmdline-match miste 'm) terwijl een nieuwe `next build`
alsnog `.next` overschreef — precies de AGENTS.md-valkuil "nooit bouwen onder een draaiende
server", ditmaal met een proces dat zich niet liet vinden met de gebruikelijke aanpak. Gevonden
via `ss -ltnp`/`fuser -n tcp 3190` (die WEL de echte listener tonen) en op exact pid gekild, `.next`
schoon herbouwd. Drie screenshots tegen de verse build bevestigen alle drie de fixes: God View leest
nu als een lichte kaart met indigo accenten, de geo-kaart is zichtbaar groter met een bredere
tabel, de donut-legenda staat naast de ringen met percentages. `POORTEN GROEN`.

### 17.83 Klik-filter op de campagnetype-donuts, en een tweede split-brain-vondst: Creative Performance voor Meta/LinkedIn stond overal op nul (22 augustus 2026)

Eigenaar: "Bouw filter/klik-interactie op de donuts. Maar dit waren puur punten vanuit mij om aan
te tonen dat er echt nog veel niet goed is. Dus doe een extreem uitgebreide sterke check." Twee
delen: de donut-interactie (concreet, gebouwd), en een brede, kritische screenshotronde (~23
schermen: Overzicht/Campagnes/Prognose × alle vier kanaaltabs, Analyse & advies, Planning &
rapportage, Instellingen, Portfolio, een geo-kloon-beurspagina, God Mode, licht én donker).

**Donut-klik-interactie** (`components/dashboard/donut-chart.tsx` + `campaign-type-split.tsx`):
een ringsegment of legendaregel aanklikken selecteert dat campagnetype — gedeeld tussen de Kosten-
en Conversies-donut (allebei dimmen tegelijk, niet los van elkaar), de legenda markeert de
selectie met een accentrand, de detailtabel dimt de niet-geselecteerde rijen (niet verbergen: een
verdwenen rij zou de `TotaalRij`'s "100%" laten lezen als het totaal van alleen wat nog zichtbaar
is), en een "Gefilterd op X"-chip met een wis-knop maakt de actieve selectie expliciet. Nogmaals
klikken heft de selectie op. Geverifieerd met een directe DOM-`dispatchEvent`-klik (Playwright's
eigen `.click()` op het SVG-pad had moeite met de hit-test in deze headless omgeving, geen
productiebug): opacity van de niet-geselecteerde segmenten valt van 1 naar 0,35, de filterchip
verschijnt.

**De hoofdvondst van de brede doorloop: Creative Performance voor Meta en LinkedIn stond
structureel op €0/0 conversies**, terwijl de Creative-vermoeidheid-tabel op dezelfde pagina, voor
dezelfde advertenties, wél echte CTR-cijfers toonde. Uitgezocht tot op de rij: `creative-
performance.tsx` haalt de IDENTITEIT (`meta_ads`, `meta_creatives`, `linkedin_creatives`) via
`dbSelect()` op — die gaat altijd langs de echte database, demo of niet (vaste conclusie sinds
17.78). De METRICS (`meta_ad_daily`, `linkedin_creative_daily`) gingen nog rechtstreeks via
`supabase.from(...)`, en dat loopt voor `demo-greentech` wél door `lib/demo/mock-supabase.ts`'s
demo-onderschepping, die UITSLUITEND de curated fixture in `lib/demo/demo-rows.ts` teruggeeft.
Die fixture droeg nog de ad-id's van een oudere generatie demo-data (`demo-m-hero`,
`demo-m-life`, `demo-m-banner`); de echte database was intussen doorgeseed met een nieuwe reeks
(`demo-ad-hero-a`, `demo-ad-lifestyle-b`, ..., geverifieerd met een rechtstreekse SQL-query op
beide tabellen). Twee routes naar dezelfde kaart die het niet meer over dezelfde ad-id's hadden —
de identiteit kwam binnen (vandaar dat naam/format/CTA wél klopten), de metrics nooit (want de
`Map`-lookup op ad-id trof nooit een match). Precies dezelfde onderliggende architectuurfout als
17.78, nu in een ander bestand.

**Fix**: de vijf tabellen (`meta_ad_daily`, `linkedin_creative_daily`, en voor consistentie ook
Google's `google_ads_rsa_assets`/`google_ads_ad_meta`/`google_ads_image_assets`, die tot nu toe
"toevallig" goed gingen omdat hun curated ad-id's wél nog matchten) lopen voortaan allemaal via
`dbSelect()`. Toegevoegd aan `lib/data-access/read-policy.ts`'s allowlist (met de reden erbij in
een commentaarblok, zodat een volgende lezer niet opnieuw hoeft uit te zoeken waarom). De dode
`supabase`-import en de nu overbodige "Supabase niet geconfigureerd"-vroege-return zijn
weggehaald.

**Live geverifieerd**: Meta's Creative Performance-kaarten tonen nu Klikken 992 / CTR 0,97% /
Kosten €3.520 / Conversies 128 voor "Hero Video A" (was 0/—/€0/0); LinkedIn's kaarten tonen
Klikken 552 / CTR 1,5% / Kosten €2.760 / Conversies 23 voor "Ontmoet uw ICP op GreenTech" (zelfde
verhaal). `POORTEN GROEN`.

**Nog niet gefixt, wel exact gediagnosticeerd — twee vervolgpunten:**
- **Analyse & advies toont een tegenstrijdigheid.** De "Sub-analyses"-kaart zegt "Cross-channel-
  analyse: Nog niet gedraaid" (uit `cross-channel-analyses.tsx`'s eigen fetch naar
  `/api/analysis/cross-channel`), terwijl de "Alle analyses"-lijst een paar regels lager dezelfde
  analyse als "UITGEVOERD" met een echte datum (2026-08-19) toont, uit een ander, apart
  statusregister. Zelfde soort split-brain als hierboven, alleen nog niet tot op de exacte regel
  uitgezocht welke van de twee kapot is — dat is het volgende te doen stuk, niet nu erbij gepakt
  om deze commit gefocust te houden.
- **LinkedIn-campagnenamen in de demo tonen rauwe URN's** ("urn:li:demo:3" i.p.v. een leesbare
  naam) op Campagnes en in de vermoeidheidstabel, waar Google en Meta wel namen tonen. Cosmetisch,
  lage prioriteit, maar zou bij een echte klant met een kapotte naam-sync hetzelfde beeld geven —
  het dashboard behoort dan niet stilzwijgend op de URN terug te vallen.

De geo-kaart-in-2-koloms-opener (`geo-map-card.tsx`) leek in eerste instantie hetzelfde
witruimte-gebrek te hebben als 17.82's `geo-breakdown.tsx`-fix — bij het daadwerkelijk opmeten
(kaart-element-screenshot + bounding box) bleek de kaart al 598 van de 624px kaartbreedte te
vullen. Vals alarm, met opzet hier vermeld: een vermoeden dat bij het meten niet standhoudt hoort
niet als bevinding te blijven staan.

### 17.84 De twee vervolgpunten uit 17.83 opgelost, plus een derde plek met dezelfde bug gevonden (22 augustus 2026)

Eigenaar: "Pak de twee openstaande punten ook op. En je hebt verder geen dingen gevonden???" —
terechte vraag; bij het daadwerkelijk oplossen van de twee bekende punten bleek de tweede zich
over een derde bestand uit te strekken dat nog niet was bekeken.

**1. "Wat er draait" (`components/dashboard/campaigns-per-channel.tsx`) toonde voor Meta ÉN
LinkedIn rauwe ID's/URN's** in plaats van campagnenamen — niet alleen LinkedIn, zoals 17.83 nog
dacht; Meta had exact dezelfde vorm (`demo-mcamp-pro` i.p.v. "GreenTech Blog Traffic"). Zelfde
patroon als 17.83's hoofdvondst: de campagnenamen kwamen al via `dbSelect` (`meta_campaigns`,
`linkedin_campaigns` — dus altijd de echte database), maar de dagcijfers waarmee ze aan elkaar
geknoopt worden (`meta_campaign_daily`, `linkedin_campaign_daily`, en ook Google's
`ads_campaign_monthly`) nog via `supabase.from()`. Voor LinkedIn specifiek: de curated
demo-rows.ts-fixture gebruikt een eigen URN-schema (`urn:li:demo:1...`) dat niets te maken heeft
met wat de echte, inmiddels doorgeseede database voor `demo-greentech` draagt
(`urn:li:sponsoredCampaign:demo1...`, geverifieerd met een rechtstreekse query) — de naam-
opzoeking trof dus nooit een match en viel terug op de rauwe entity-id. Alle drie tabellen lopen nu
via `dbSelect`; `meta_campaign_daily` en `linkedin_campaign_daily` toegevoegd aan
`read-policy.ts`'s allowlist.

**2. Analyse & advies-tegenstrijdigheid.** `app/api/analysis/cross-channel/route.ts`'s GET-
handler gebruikte `supabaseForClient()` (de demo-mock) voor de status-check — met als reden, uit
het bestaande commentaar, "anders 500 in demo-modus". Die zorg bleek niet meer te kloppen voor
deze specifieke GET: hij doet uitsluitend twee read-only `sop_analysis_output`-selects, geen van
de zware signaal-berekening die verderop in hetzelfde bestand (de POST) staat. De demo-mock heeft
bovendien geen gecureerde `cross_channel`-rij (`lib/demo/analyses-demo.ts` kent alleen
`budget_allocation`/`google_video`/`geo_markets`), terwijl de echte database voor
`demo-greentech` een reële, complete cross-channel-run draagt (geverifieerd: acht rijen,
`analysis_date` 17-19 augustus 2026). GET gebruikt nu `getSupabase()` (de admin-client, ook al
gebruikt in dezelfde file's POST), dezelfde bron als `analysis-overview.tsx` (de "Alle
analyses"-lijst) altijd al gebruikte.

**3. Bij het narekennen van punt 1 bleek `components/dashboard/creative-deep-dive.tsx`
(de Creative-vermoeidheidstabel op Analyse & advies) exact dezelfde vorm van de bug te dragen** —
niet gevonden tijdens de eerste doorloop, wel bij het gericht doorlichten van elke plek die
dezelfde vijf tabellen aanraakt. Google's `google_ads_rsa_assets`, Meta's `meta_ad_daily` en
LinkedIn's `linkedin_creative_daily` liepen hier ook nog via `supabase.from()` — dezelfde tabellen
die 17.83 al voor `creative-performance.tsx` naar `dbSelect` had gezet, dus geen nieuwe
`read-policy.ts`-regels nodig, alleen de aanroepen zelf. Dit is de bron van de rauwe
"urn:li:demo:cr1"-labels in de vermoeidheidstabel die 17.83 als apart, cosmetisch punt noteerde —
bij het echt oplossen bleek het dezelfde architectuurfout te zijn, niet een los naam-probleem.

**Live geverifieerd**: "Wat er draait" toont nu voor alle drie kanalen leesbare namen (Meta:
"GreenTech Blog Traffic", "GRA | Awareness US", ...; LinkedIn: "GreenTech Gids Downloads", "GRT
ABM Benelux", ...). De "Sub-analyses"-kaart toont nu "Laatst: 2026-08-19" met de zeven echte
sub-analyses (Cross-funnel, Zaai-oogst & mix-shift, KPI-verhoudingen, Doelgroep-samenhang, GA4 CRO,
Data-volledigheid, Bereikkosten & verzadiging) — geen tegenstrijdigheid meer met de analyselijst
eronder. `POORTEN GROEN`.

Geen nieuwe openstaande punten over van deze ronde. De bredere check gaat verder waar 17.82/17.83
nog niet is geweest: marketing-pagina's, Beheer/admin, en de Instellingen-subtabs zijn nog niet
met dezelfde diepgang doorgelicht.

### 17.85 Marketing, Beheer en Instellingen doorgelicht: publieke "Not simulated"-cijfers waren voor een vijfde gesimuleerd (22 augustus 2026)

Eigenaar: "Ja, ga ook door naar marketing, Beheer en Instellingen." Twaalf schermen doorgenomen:
de zes publieke marketingpagina's (landing, pricing, how-it-works, FAQ, blog-index + een post,
compare), Beheer/admin, het platform-brede Instellingen-scherm, en de drie Instellingen-subtabs
van de klant die nog niet bekeken waren (Merk & uiterlijk, Beurzen & momenten, Account & markt).

**De landingspagina's "Global Platform Pulse" — €2,8M ad spend, 37 hypotheses, 689 analyses, 74
actieve klanten, expliciet bijgeschreven "Live numbers across every connected account. Not
simulated." — telde `demo-greentech` en zijn drie geo-klonen gewoon mee.** Nagerekend tegen de
productiedatabase: €584.500 van de €2.846.985 getoonde ad spend (20,5%) en 132 van de 689
analyses (19,2%) waren fictieve demodata; van de 74 "actieve klanten" waren er 4 verzonnen. Een
publieke pagina die haar eigen "niet gesimuleerd"-belofte voor een vijfde met gesimuleerde
cijfers vulde — precies het soort verschil tussen een migratie en een gok dat deze codebase
elders al weigert te maken (de "vertrouwensdoctrine" uit `god-view-premium.tsx`'s eigen
commentaar, nooit gefabriceerde cijfers als echt presenteren).

**Fix**: `app/api/public/platform-pulse/route.ts`'s vier tellingen (ad spend, hypotheses,
analyses, klanten) sluiten nu allemaal `client_id ilike 'demo-%'` uit. Echte cijfers na de fix:
€2.262.486 spend, 36 hypotheses, 557 analyses, 70 klanten — nagerekend met een losse query vóór
het schrijven van de fix, niet aangenomen.

**Verder niets gevonden dat het fixen waard was.** Pricing, how-it-works, FAQ, blog (index en een
post), en de compare-pagina renderen zonder gebreken. Beheer/admin toont reële, ongefilterde
platformtellingen (inclusief demo-accounts) — daar hoort dat ook, een beheerder moet alles zien,
dat is geen publieke "niet gesimuleerd"-belofte. De drie Instellingen-subtabs (Merk & uiterlijk,
Beurzen & momenten, Account & markt) werken zoals bedoeld; twee dingen die er in eerste instantie
uitzagen als bugs bleken bij het narekenen geen bugs: de zwarte kleurvakjes naast een grijze
`#2563EB`-placeholder in Merk & uiterlijk zijn correct (het veld is leeg, de placeholder toont
alleen een voorbeeldformaat, het kleurvakje valt terecht terug op zwart voor een lege waarde), en
de Amerikaanse datumnotatie (`06/11/2026`) in Beurzen & momenten komt van de browser-locale van
de headless testomgeving, niet van de code.

Live geverifieerd (directe SQL-query tegen productie vóór én na de fix, niet een schermafdruk).
`POORTEN GROEN`.

### 17.86 Systematische grep op de split-brain-bug: negen bestanden, plus een KLANTEN(0)-bug in de Decision Terminal (22 augustus 2026)

Na 17.82-17.85 vroeg de gebruiker het expliciet: "Dus je bent 100% zeker dat ik geen feedback
meer ga vinden?" Eerlijk antwoord: nee. Elke vorige ronde die zich "compleet" voelde, leverde de
volgende ronde weer een nieuwe instantie van hetzelfde bugpatroon op — dat is een signaal, geen
toeval. Dus in plaats van weer schermpje voor schermpje hopen dat het opvalt: een systematische
`grep` op het patroon zelf (`import { supabase } from "@/lib/supabase"` gecombineerd met
`.from(` in dashboard-componenten), plus de nog niet bekeken pagina's (Decision Terminal,
Scripts, Code Rood, /clients).

**De grep vond negen resterende bestanden met dezelfde split-brain-bug** (rechtstreekse
`supabase.from()`, die in demo-modus via de demo-mock loopt en dus alleen de curated fixture in
`demo-rows.ts` ziet, niet de doorgeseede echte database):

- `components/dashboard/linkedin-view.tsx` / `meta-view.tsx` — de objective-breakdown-donut
  ("Waar gaat het budget heen") las `linkedin_campaigns`/`linkedin_campaign_daily` resp.
  `meta_campaigns`/`meta_campaign_daily` rechtstreeks. Stond voor demo-klanten op nul.
- `components/dashboard/channel-performance.tsx` — **de grootste vondst van deze ronde**: dit is
  `ChannelPerformance`, gemount als "Maandprestaties" in ELKE Meta- en LinkedIn-view (Kerncijfers,
  pacing, maandtabel, campagnetabel). Las `meta_account_daily`/`linkedin_account_daily`
  (accounttabel), `meta_campaign_daily`/`linkedin_campaign_daily` (campagnetabel) én
  `meta_campaigns`/`linkedin_campaigns` (naamtabel) alle drie rechtstreeks.
- `lib/use-channel-period-data.ts` — voedt de KPI-rij bovenaan het klantdashboard op elk
  kanaaltabblad. De eigen code-comment zei expliciet "bewust dezelfde bron als
  ChannelPerformance" om te garanderen dat de KPI-rij en de kaart eronder nooit een ander getal
  tonen — maar las zelf ook rechtstreeks. Was dit blijven staan terwijl ChannelPerformance wél
  gefixt werd, waren de twee juist voor het eerst uit elkaar gaan lopen: exact de tegenovergestelde
  bug van wat de comment beloofde.
- `components/dashboard/cross-channel-view.tsx` — het hele Cross-channel/blended-tabblad
  (`blended_account_monthly`) rechtstreeks.
- `components/dashboard/geo-clone-overview.tsx` — het beursoverzicht per geo-kloon
  (`ads_campaign_monthly`) rechtstreeks; relevant omdat geo-klonen per definitie demo-only zijn.
- `components/dashboard/channel-structure-analysis.tsx` — de signaaldetectie op Analyse & advies
  (budgetconcentratie, weekdag-efficiëntie, tracking-gaps, dagdeel-spreiding) mixte `dbSelect()`
  voor de ene helft van zijn databronnen met rechtstreekse `supabase.from()` voor
  `meta_campaign_daily`, `meta_account_daily`, `linkedin_campaign_daily`, `linkedin_account_daily`
  — dezelfde detectiefunctie kreeg dus voor demo-klanten deels echte, deels lege data.
- `components/layout/sidebar.tsx` — de geo-kloon-detectie in de zijbalk (welke sub-beurzen onder
  een klant getoond worden) las `ads_campaign_monthly` rechtstreeks.

**Fix**: alle negen naar `dbSelect()`, drie tabellen (`meta_account_daily`,
`linkedin_account_daily`, `blended_account_monthly`) toegevoegd aan `READABLE_TABLES` in
`lib/data-access/read-policy.ts`. `linkedin_urn_labels` (een gedeelde opzoektabel zonder
`client_id`) blijft bewust rechtstreeks — die valt buiten dit patroon, staat al zo gedocumenteerd
in `channel-structure-analysis.tsx`. `video-performance.tsx` gebruikt óók nog `supabase.from()`,
maar special-cast élke demo-klant vóór die aanroep naar een eigen statische fixture
(`lib/demo/video-demo.ts`) — voor demo-klanten wordt de rechtstreekse call dus nooit bereikt, geen
bug, niet aangepast.

**Los daarvan, bij het doorlopen van Decision Terminal (`/decision-terminal?client=<id>`,
bewust nog niet in de navigatie): de zijbalk toonde "KLANTEN (0)" terwijl het hoofdpaneel gewoon
demodata liet zien.** Root cause in `lib/demo/demo-mode.ts`: `isDemoMode()` herkent demo-modus via
`?demo=1`, een sessionStorage-vlag, of een pad dat op `/client/<demo-id>` lijkt — maar de Decision
Terminal draagt de klant bewust niet in het pad, in `?client=` (zie de toelichting in
`decision-terminal-page.tsx`: geen eigen route per klant, één pagina). Op een verse tab, direct
naar die URL genavigeerd, herkende `isDemoMode()` dat niet, dus voegde `getAllClients()` de
demo-klant niet toe aan de zijbalklijst — exact het "KLANTEN (0)"-patroon dat al gedocumenteerd
stond in `sidebar.tsx` voor een andere oorzaak (een falende `Promise.all` naar `app_settings`),
nu via een derde weg. **Fix**: `demoClientIdInQuery()` toegevoegd naast het bestaande
`demoClientIdInPath()`, checkt `?client=` op dezelfde manier.

Live geverifieerd: Playwright-doorloop van de LinkedIn- en Meta-tab op `demo-greentech` toont nu
volledig gevulde, consistente cijfers door de hele pagina heen, inclusief de eerder kapotte
"Waar gaat het budget heen"-donuts (LinkedIn: €3.480 verdeeld over Education/Operations; Meta:
€2.146 verdeeld over Feed/Reels/Stories) en de maand-/campagnetabellen. Decision Terminal toont na
de fix "KLANTEN (1)" met GreenTech (demo) in de zijbalk, op alle vier tabbladen. Scripts, /clients
en de overige Decision Terminal-tabbladen (Attribution View, Decision Log, Trackrecord) zijn
schoon — geen gebreken gevonden. Code Rood-pagina gaf "Niet ingelogd": terecht, die route vereist
een echte sessie (`requireCapability`) ongeacht demo-modus, en deze testomgeving heeft er geen —
geen bug, geen fix.

`POORTEN GROEN` (schone rebuild, 314/314 tests). Geen andere resterende `supabase.from()`-lezers
gevonden buiten de hierboven genoemde, bewust ongemoeide uitzonderingen.

### 17.87 Kritische visuele doorloop: een stille lege kaart en een pagina van 57.000px (22 augustus 2026)

Vervolgvraag van de gebruiker: "Ga verder, blijf kritisch checken op andere schermen. Kijk ook
naar teveel witruimtes in elementen of gekke uitlijningen." Screenshotronde over Google-tab,
Campagnes, Analyse & advies, Planning & rapportage, Instellingen, Portfolio en Vandaag.

**Vondst 1 — lege kaart in "Creative Performance — Google".** De derde advertentiekaart
(`Prospecting — Tuinbouw NL/BE`, een Responsive Display Ad) toonde een volledig lege grijze
rechthoek in plaats van een afbeelding of de bestaande `ImageOff`-nettekst
(`components/dashboard/creative-performance.tsx`). Eerst gemeten of dit aan het sandbox-netwerk
lag (de afbeeldingen komen van `picsum.photos`, en deze omgevings-proxy blokkeert dat domein met
`ERR_CONNECTION_RESET`, bevestigd met en zonder `--proxy-server`) — dat verklaart WAAROM de
afbeelding hier niet laadt, maar niet WAAROM de UI daar niets van liet zien. De `<img>`-tag had
geen `onError`: een gebroken externe afbeelding (dode link, ad-blocker, sandbox-netwerkbeleid)
rendert in React stilzwijgend leeg, in plaats van terug te vallen op de nette fallback die er al
voor "geen afbeelding gesynct" bestond. **Fix**: `onError` toegevoegd die de kaart naar de
bestaande fallback laat vallen (tekstpreview als er een headline is, anders `ImageOff` met een
aangepaste boodschap "Afbeelding kon niet laden" i.p.v. de misleidende "beeldsync bestaat nog
niet" voor een kaart die wél gesynct is maar alleen niet laadt). Geldt voor Meta/LinkedIn-
thumbnails net zo goed als Google Display, dus niet kanaal-specifiek gefixt.

**Vondst 2 — Vandaag-pagina van 56.977px.** Een `fullPage`-screenshot van `/vandaag` mat een
absurde hoogte; een isolerende herhaling wees uit dat dit alleen optrad na eerst een klant-
dashboard te bezoeken (het pad-gebaseerde deel van `isDemoMode()`, zie 17.86, moet daarvoor
actief geworden zijn). Eerste hypothese — kaarten die letterlijk gedupliceerd worden — bleek bij
narekenen fout: van de 349 kaarten waren er 295 uniek qua tekst (`a.text-sm.font-bold` toonde
overal "GreenTech (demo)" omdat dat de klantnaam-link op élke kaart is, geen itemtitel). De echte
oorzaak: `components/today/today-feed.tsx` rendert de drie triage-banden (`critical`, `decision`,
`watch`) volledig ongelimiteerd — `bands[b.key].map(...)` zonder `slice`, terwijl de vierde lijst
op deze pagina (`myActions`) wél al `.slice(0, 8)` had. Voor demo-greentech's rijke fixture-data
(bedoeld om de diepte van de analyse te tonen) betekent dat 349 losse kaarten in één ongepagineerde
kolom op een scherm dat juist bedoeld is als *dagelijkse triage* — precies het tegenovergestelde
van het doel van de pagina. **Fix**: elke band toont voortaan de eerste 15 kaarten met een "Toon
N meer"-knop eronder (zelfde patroon als elders in de app, bijv. "Toon 15 analyses meer" op
Analyse & advies). Na de fix: 8.196px in plaats van 56.977px voor exact dezelfde onderliggende
data — geen enkel item verdwenen, alleen niet meer allemaal tegelijk gerenderd.

**Retracties**: de kanban-kolom "Verlopen" op Planning & rapportage → Sprint leek aan de
viewportrand afgesneden in een `fullPage`-screenshot, maar de rij staat bewust in een
`overflow-x-auto`-container (horizontaal scrollbaar kanban-bord, standaardpatroon) —
`fullPage`-screenshots vangen geen geneste horizontale scroll, dus dit was een artefact van de
meetmethode, geen bug. Een vermeende ontbrekende spatie vóór het bolletje in
"1 merk · alleen deze as..." (Portfolio) bleek bij het lezen van de bron gewoon aanwezig
(`&middot;` met spaties aan beide kanten) — een lettertype-renderartefact in het screenshot, geen
brontekstfout; niet aangepast.

Live geverifieerd met Playwright: de derde advertentiekaart toont na de fix de advertentietekst
in plaats van een lege doos (de RSA-tekst bestond al voor die ad_id, viel voorheen nooit op
omdat de gebroken `<img>` er stil overheen bleef staan); Vandaag daalt van 56.977px naar 8.196px
met zichtbare "Toon N meer"-knoppen per band. `POORTEN GROEN` (314/314 tests, schone rebuild).

### 17.88 Een spinner die nooit stopt: God View, Beheer, Bevindingen en client-Instellingen doorgelicht (22 augustus 2026)

Vervolg op 17.87 — verder gescreenshot over Beheer/admin, God View, Second opinion, Bevindingen,
Bestanden en alle vier client-Instellingen-subtabs (Doelen & meten, Merk & uiterlijk, Beurzen &
momenten, Account & markt).

**Vondst — "Volledige branding (beheerder)" op Merk & uiterlijk toonde tegelijk een foutmelding
én een spinner die nooit stopt.** `components/dashboard/full-branding-toggle.tsx` haalt bij
mount de status op via `/api/admin/full-branding`; mislukt die call (hier: geen sessie), dan zet
de code `setError(...)` maar laat `actief` op zijn initiele `null`-sentinel staan. De render-
conditie `actief === null ? <spinner/> : <knop/>` kent geen derde staat voor "geladen, maar
mislukt" — dus bleef de spinner naast de foutmelding draaien, voorgoed, want er komt geen tweede
poging. **Fix**: de spinner verschijnt nu alleen als er nog geen `error` is (`!error && actief ===
null`); bij een fout blijft alleen de foutmelding staan, geen knop (de aan/uit-status is dan
immers echt onbekend).

**Verder schoon.** God View (Cross-account & God View, k-anonieme accounts, top/bottom-10,
portfolio-synthese) rendert correct en consistent geanonimiseerd. Bevindingen gebruikt al het
"Toon N meer"-patroon (140 taken, 6 getoond, "Toon 134 taken meer") — bevestigt dat de aanpak uit
17.87's Vandaag-fix het bestaande idioom van de app volgt, geen nieuw patroon. Beheer/
Gebruikersbeheer, Second opinion, Bestanden en alle vier Instellingen-subtabs: geen gebreken.
De Amerikaanse datumnotatie in Beurzen & momenten is dezelfde, al eerder geretraceerde browser-
locale van de testomgeving (17.85) — niet opnieuw gemeld.

`POORTEN GROEN`. Live geverifieerd: na de fix toont de kaart alleen nog de foutmelding, geen
spinner ernaast.

### 17.89 Mobiele weergave en een lege klant: een pagina die zichzelf tegenspreekt (22 augustus 2026)

Vervolgvraag van de gebruiker: "kijk ook naar mobiele weergave en een lege klant." Een "lege
klant" is er niet standaard binnen demo-greentech (elke geo-kloon is een campagnenaam-filter
binnen dezelfde account, geen los account met eigen nul-staat) — maar de drie geo-klonen
(demo-grt/gra/grn) bestaan ook als EIGEN rijen in `accounts`, met eigen doorgeseede productiedata,
en zijn direct bereikbaar op `/client/demo-grt` (niet via de normale navigatie, die altijd naar
`/client/demo-greentech?geo=GRT` linkt — wel bereikbaar voor wie de URL kent, bijv. via `/admin`).
Dat bleek de "lege klant" te zijn die de moeite waard was.

**Vondst — `/client/demo-grt` toonde zichzelf tegensprekend.** Bovenaan de pagina: "Voor deze
klant staat nog geen data in het systeem." Direct eronder: €62.760 omzet, 368 conversies,
€81.600 advertentiekosten, gevulde grafieken. Oorzaak: twee verschillende "is dit de demo-klant"-
definities die het oneens zijn. `isDemoClientId` (`lib/demo/demo-mode.ts`, bepaalt of de sessie
demo-modus aanzet) telt de geo-klonen mee; `isDemoClientValue` (`lib/demo/mock-supabase.ts`,
bepaalt binnen de mock welke rijen "van de demo-klant" zijn) telt ALLEEN `demo-greentech`. Gevolg:
zodra demo-modus aanstaat (via het pad, wél geo-kloon-bewust) en een component nog de rechtstreekse
browser-`supabase`-singleton gebruikt in plaats van `dbSelect`, ziet die singleton de mock, en de
mock geeft voor `client_id=demo-grt` altijd `[]` terug — nul rijen, niet "geen toegang". Precies dit
trof `lib/kanalen/beschikbaar.ts`'s `laadBeschikbareKanalen()` (bepaalt welke kanaal-tabs en dus
welke bovenste banier getoond worden), aangeroepen vanuit `client-dashboard.tsx` met de
singleton — terwijl de kaarten eronder allang via `dbSelect` liepen (dus altijd de echte
database) en daardoor gewoon de echte, voor demo-grt doorgeseede cijfers toonden.

**Fix**: niet de gedeelde `laadBeschikbareKanalen()` zelf aangepast — die wordt ook server-side
aangeroepen (cron/analyse-routes) met de echte service-role-client, waar dit probleem niet
bestaat. In plaats daarvan geeft `client-dashboard.tsx` nu een kleine adapter mee die dezelfde
`/api/data`-route als `dbSelect` aanspreekt, in plaats van de mogelijk-gemockte singleton.
`ads_account_monthly` toegevoegd aan `READABLE_TABLES` (de twee andere kanaaltabellen stonden er
al). Live geverifieerd: de banier is weg, de kanaalkiezer toont correct alleen "Google" (het enige
kanaal met data voor GRT), en "Waar komt het vandaan" (die eerder ook "Geen locatiedata
beschikbaar" zei om dezelfde reden) toont nu "Al het verkeer... uit Nederland."

**Mobiel (390×844, iPhone-breedte) doorgelopen: dashboard, Vandaag, Portfolio, marketing-
homepage.** Twee dingen gevonden:

1. **Portfolio's KPI-kaartrij (`components/portfolio/portfolio-scoreboard.tsx`) knalde vast op
   een telefoonbreedte.** Een onvoorwaardelijke `grid-cols-4` (alleen `lg:hidden`, dus actief op
   ELKE breedte onder `lg`, niet alleen tablet) perste "€ 230.130" en "€ 103.579" in kaartjes van
   ~90px breed — de bedragen liepen letterlijk tegen de kaartrand, terwijl de rest van de pagina
   ruim binnen de 390px paste. Fix: `grid-cols-2 sm:grid-cols-4` — twee kolommen op telefoon,
   vier vanaf tablet, dezelfde kaarten.
2. **De kanaaltabs op een klantpagina wrappen ongelijk** ("Prestaties" + "Analyse & advies" op
   regel 1, "Planning & rapportage" alleen op regel 2, "Instellingen" alleen op regel 3) — een
   `flex-wrap`-pillnav die op smalle breedte geen nette rijverdeling oplevert. Functioneel
   werkt dit gewoon (alles zichtbaar, leesbaar, klikbaar) en is een bekend, veelgebruikt patroon;
   dit is een cosmetische kanttekening, geen fix — een herontwerp (bijv. een vast 2×2-grid of
   horizontaal scrollende tabbalk) is een ontwerpkeuze die niet zomaar te raden is, dus hier
   alleen genoteerd in plaats van gegokt.

**Retractie**: de Cross-channel-tabel op mobiel leek af te snijden na "Klikken" (Conversies,
Conv.waarde, CPA niet zichtbaar) — gemeten of dit een bug was door de daadwerkelijke
scrollbreedte op te vragen (`scrollWidth: 553` vs `clientWidth: 300`): de tabel zit terecht in
`overflow-x-auto` (hetzelfde patroon als het al eerder geretraceerde kanban-bord) en is gewoon
horizontaal te swipen. Geen fix.

`POORTEN GROEN` (314/314 tests, schone rebuild). Beide fixes live geverifieerd op zowel desktop-
als mobiele viewport.

### 17.90 Marketingsite verder doorgelicht: een thema-breuk en tekst die te licht was om te lezen (22 augustus 2026)

Vervolg op eerdere rondes — nu de nog niet bekeken marketingpagina's: /demo, /login, /auth/reset,
/vs (compare), /pricing, /faq, /how-it-works, de blogindex en een individuele blogpost.

**Vondst 1 — `/auth/reset` (het "nieuw wachtwoord instellen"-scherm na de resetmail) had een
volledig andere theming dan de rest van de site.** Elke andere marketingpagina, inclusief de
buurpagina `/login`, is donker (`bg-midnight-slate-raised`, `text-off-white`, de `#818cf8`-
accentkleur). `/auth/reset` gebruikte losse, hardgecodeerde lichte `gray-*`-klassen
(`bg-gray-50`, `text-gray-900`, een zwarte knop) — een compleet ander kleurenpalet. Wie op
"wachtwoord vergeten" klikt op de donkere loginpagina en via de mail hier terechtkomt, landt op
een pagina die eruitziet als een ander, onafgemaakt product. Fix: dezelfde donkere klassen als
`login/page.tsx`, exact overgenomen (inclusief de "klaar"-staat na het opslaan).

**Vondst 2 — de "Wat je elke maand krijgt"-tekst op /how-it-works was praktisch onleesbaar.** De
kaart "The deliverable: structured per channel, one document" toonde haar kernpunten
(`Know exactly why a Search or PMax metric moved...`) op `text-off-white/25`, en de afsluitende
zin op `/20` — ruim onder elk redelijk contrastniveau, en opvallend lager dan de rest van
hetzelfde component (dat elders `/40`-`/50` gebruikt voor vergelijkbare bijschriften, bijv. de
Impact/Action-labels in de "Priority"-kaart eronder). Het las als achtergronddecoratie, niet als
de inhoud die de kaart juist moest verkopen. Fix: de puntenlijst naar `/60`, de afsluitzin naar
`/40` — dezelfde "leesbaar maar secundair"-laag die dit component zelf al elders gebruikt, geen
nieuwe waarde verzonnen.

**Verder schoon.** /demo, /faq, /vs en de blogindex zijn consistent Engels, donker getheemd,
zonder gebreken. Een individuele blogpost rendert correct; het kleurverschil tussen de twee
soorten "Related reading"-links (blauw voor interne productpagina's, gedimd wit voor andere
blogposts) bleek bij het lezen van de bron een bewuste, aparte stijllaag per linktype — geen bug.

**Niet-fix, wel genoteerd**: het login- en reset-formulier zijn Nederlands terwijl de rest van de
marketingsite Engels is (nav, pricing, FAQ, compare, blog — allemaal Engels). Gegeven dat de
marketingsite kennelijk bewust Engelstalig is voor een breder/internationaal publiek terwijl de
daadwerkelijke gebruikers (uitgenodigde teamleden van een Nederlandse beursbureau-doelgroep) na
het inloggen alleen Nederlands te zien krijgen, is dit vermoedelijk opzet en geen bug — met minder
zekerheid dan de twee fixes hierboven, dus hier alleen gemeld in plaats van aangepast.

`POORTEN GROEN`. Beide fixes live geverifieerd: `/auth/reset` toont nu exact dezelfde donkere
kaart als `/login`; de "Wat je elke maand krijgt"-tekst is leesbaar zonder de kaart te overheersen.

### 17.91 Brandbook tegen de code getoetst, en een vierde smaak van de split-brain-bug: T-minus Forecaster (22 augustus 2026)

De gebruiker leverde `Ctrl PPC — Brandbook (werkdocument)` aan en vroeg dit te toetsen tegen zowel
de marketingsite als de code.

**Kleuren en typografie kloppen tot op de hex.** Alle hex-waarden in brandbook-sectie 3
(kernpalet, licht/donker-semantische tokens, alle acht grafiekreeksen licht én donker) zijn
letterlijk gecontroleerd tegen `app/globals.css` — geen enkele afwijking. Typografie (sectie 4)
klopt met de status die het brandbook zelf al erkent: marketingsite laadt Plus Jakarta Sans +
JetBrains Mono, dashboard laadt nog Ubuntu — een bekend, nog niet uitgevoerd migratiepunt, geen
nieuwe bevinding.

**Eén tegenstrijdigheid gemeld, niet gefixt op expliciet verzoek van de gebruiker**: het brandbook
(sectie 2) stelt dat er nog geen logo is en beschrijft een creatief brief voor een externe
designer, met de wordmark-tekst als tijdelijke oplossing (sectie 6.4). De code bevat echter al een
volledig uitgewerkt icoon ("Blueprint v2.0" in `components/ui/logo.tsx`) dat overal live staat:
dashboard-zijbalk, marketing-navbalk, en de browserfavicon (`app/icon.svg`, identieke SVG). Gemeld
aan de gebruiker; antwoord: "Hou voor nu het huidige logo, logo wordt later aangepast" — geen
codewijziging.

**Bij het doorlopen van de rest van de klantpagina's (Prognose-tabblad) een vierde variant van de
split-brain-bug gevonden.** De T-minus Forecaster toonde de banier "Event demo-grt niet gevonden
bij deze klant" terwijl de dropdown ernaast gewoon "GreenTech Amsterdam" liet zien. Oorzaak:
`components/dashboard/event-forecaster.tsx` leest de eventlijst via `dbSelectOne` (dus altijd de
echte database, met `id: "demo-grt"`), maar `app/api/analysis/event-pacing/route.ts` zoekt
hetzelfde event op via `supabaseForClient(clientId)` — in demo-modus dus de demo-mock — op
`e.id === eventId`. De fixture in `lib/demo/demo-rows.ts` had voor deze drie events helemaal geen
`id`-veld (alleen `abbrev`), en droeg bovendien afwijkende namen, edities en cadans dan wat de
productiedatabase voor demo-greentech inmiddels draagt (nagerekend via de data-API: GRT-editie nu
2026-06-11, niet de 2025-08-25 uit de fixture; GRN is "custom" met één editie, niet "annual" met
twee). Fix: de fixture woordelijk gelijkgetrokken met wat de echte database nu bevat (id, naam,
abbrev, cadans, edities).

Live geverifieerd: het Prognose-tabblad toont nu de volledige T-minus Forecaster (spend/conversies/
CPA-curves, "Ahead of Goal") in plaats van de foutbanier. `POORTEN GROEN` (314/314 tests, schone
rebuild).

### 17.92 Donkere modus expliciet getest: een onleesbaar zijbalk-badge, en twee vals-alarm-checks (22 augustus 2026)

De hele sessie tot nu toe draaide alles op het standaard "Systeem"-thema (in deze omgeving licht).
Gebruiker: "blijf kritisch checken", en na het aankondigen van deze ronde expliciet benadrukt dat
donkere modus "enorm belangrijk" is en goede contrasten moet houden — dus grondig getest, niet
oppervlakkig.

**Vondst — het "voorstel"-badge en de "Code Rood"-link in de zijbalk waren in donkere modus
onleesbaar.** `app/globals.css` herdefinieert onder een `.dark`-klasse de hele Tailwind amber-/
red-/gray-/slate-kleurenschaal (bedoeld zodat een in licht-modus geschreven combinatie als
`bg-amber-50 text-amber-700` vanzelf goed leest op een donkere content-kaart — zie het al
bestaande, expliciete commentaar in `sop-dekking-banner.tsx` dat dit mechanisme documenteert).
Maar de zijbalk zelf is altijd zijn eigen indigo, ongeacht Licht/Donker — en `.dark` wordt op
`document.documentElement` gezet, dus de hele zijbalk zit er toch binnen. `bg-amber-400/20
text-amber-200` (het "voorstel"-badge) en `text-red-200`/`bg-red-500`/`bg-red-600` (de "Code Rood"-
link) kregen zo de content-geoptimaliseerde donkere varianten (bijna-zwarte tekst, bijna-zwarte
achtergrond) op een achtergrond die daar niet bij hoort: onzichtbaar in plaats van amber/rood. Fix:
vaste, letterlijke kleurwaarden (dezelfde tinten als de licht-modus default van diezelfde Tailwind-
klassen) in plaats van de swappable tokens — precies zoals de rest van de zijbalk al met
`text-white/75`, `text-white/30` werkt in plaats van thema-afhankelijke tokens.

**Twee dingen gemeten en met vertrouwen retracted, niet aangenomen.** (1) Een `fullPage`-
screenshot van `/how-it-works` met een geleakte `.dark`-klasse (zie hieronder) toonde de sticky
navbalk als een witte streep MIDDEN op de pagina — leek een ernstige thema-bug. Navigatie + scroll
in een echte viewport (niet fullPage) liet zien dat de navbalk daar gewoon correct donker blijft;
de computed background-kleur was zelfs met `.dark` aanwezig nog steeds `lab(7.9 ... / 0.8)` (bijna
zwart). Dit was een `fullPage`-screenshot-artefact van hoe Playwright `position: sticky`-elementen
stitcht over meerdere scroll-frames, geen productbug. (2) Vermoed dat `quality-gate-matrix.tsx` en
`decision-loop-ring.tsx` (marketingsite, gebruiken `red-400`/`emerald-400`) hetzelfde
leesbaarheidsprobleem zouden hebben als het zijbalk-badge, omdat `.dark` via
`document.documentElement.classList` ook naar marketingpagina's lekt zodra iemand in dezelfde
browser eerst in de app op Donker heeft geklikt (bevestigd: `html.classList.contains("dark")` is
`true` op `/how-it-works` na een app-bezoek). Pixel-voor-pixel vergeleken met en zonder die lek:
identieke screenshots. `red-400`/`emerald-400` staan namelijk niet in de lijst tokens die de
`.dark`-scope herdefinieert (alleen amber-*, red-200/500/600, gray-*, slate-*, yellow-* worden
omgeklapt) — dus geen bug, wel een reëel te onderzoeken risico dat het had kunnen zijn.

**Verder gecontroleerd en in orde**: de KPI-band en severity-badges op Vandaag (content-oppervlak,
theme-aware, swapt correct), de gebruikersmenu-dropdown (`bg-card`, theme-aware), en `top-bar.tsx`
(zelf ook theme-aware, dezelfde reden als sop-dekking-banner). Sidebar is na de fix vrij van elke
resterende amber-/red-/gray-/slate-klasse.

`POORTEN GROEN`. Live geverifieerd: het "voorstel"-badge en "Code Rood" zijn nu duidelijk amber/
rood leesbaar tegen de zijbalk, in zowel licht als donker.

### 17.93 PMax-detailkaarten hadden geen data om te tonen: het seed-script uitgebreid met drie tabellen (22 augustus 2026)

Vervolg op het doorlichten van Performance Max. `PmaxNetworkSplit` (`components/dashboard/
pmax-network-split.tsx`) en `PmaxAssetCoverage` (`components/dashboard/pmax-asset-coverage.tsx`)
lezen allebei via `dbSelect()` — dus via het echte, niet-gemockte pad, ook in demo-modus — uit
`ads_pmax_network_breakdown`, `ads_asset_group_performance_monthly` en `ads_pmax_asset_performance`.
Directe SQL tegen productie (`scripts/supabase-sql.mjs`) bevestigde dat alle drie tabellen nul rijen
hebben voor `demo-greentech`: `scripts/demo/seed-demo-client.ts` genereerde ze nooit. Beide kaarten
renderen dan `null` (`if (slices.length === 0 ...)`, `if (!dekking || dekking.groepen.length === 0)`)
— onzichtbaar, niet "leeg", dus niemand die de PMax-kaarten naast elkaar ziet merkt dat er twee
missen. (De losstaande `PmaxScorecard` toont wél cijfers, omdat die via `/api/analysis/
pmax-scorecard` loopt, dat `supabaseForClient` gebruikt en dus wél de mock leest — vandaar de
tegenspraak die dit aan het licht bracht: één PMax-scorecard met een score, twee ernaast zwijgend.)

`lib/demo/pmax-video-demo.ts` heeft al generatoren met precies dit verhaal (budget-absorberende
assetgroep, Maps/YouTube-zware netwerkverdeling) voor de mock, maar die hangen aan een andere
campagne-identiteit (`"GreenTech | PMax | Standhouders"`) dan de PMax-campagne die het seed-script
al genereert (`"GRT | Performance Max"`, via `googleMonthly()`/`GOOGLE_AOV`). Niet hergebruikt om
die mismatch niet te importeren; wel dezelfde gewichten en dezelfde soort niet-representatieve rijen
opnieuw opgebouwd, nu gekoppeld aan de bestaande campagne, in `buildAllRows()`:

- **`ads_asset_group_performance_monthly`** — drie assetgroepen (`splitInt` uit `lib/demo/split.ts`
  voor de som-behoudende verdeling): "Standhouders — Nederland" (36% kosten / 48% conversies),
  "Standhouders — internationaal" (32% / 41%), en "Bezoekers — breed" (32% kosten / 11%
  conversies — de budget-absorbeerder, controlepunt 47 in `lib/pmax/assetdekking.ts`).
- **`ads_pmax_network_breakdown`** — per assetgroep dezelfde zeven netwerken met de scheve
  verdeling uit de mock: Maps en YouTube duur en zwak (34%/27% van de kosten, 11%/9% van de
  conversies), Search goedkoop en sterk (23% kosten, 57% conversies).
- **`ads_pmax_asset_performance`** — "Standhouders — Nederland/internationaal" ruim boven Google's
  minima (zie `lib/pmax/assetdekking.ts`: 3 koppen, 2 beschrijvingen, eigen video, etc.);
  "Bezoekers — breed" met opzet eronder: 2 koppen (tekort van 1, minimum is 3, waarvan één LOW) en
  geen eigen video.

Geverifieerd met een tijdelijk script (`.tmp-check-pmax.mts`, verwijderd na gebruik) dat
`buildAllRows()` rechtstreeks aanroept en de output door `analyseerAssetdekking()` en
`buildNetworkSplit()` haalt — dezelfde functies die de kaarten zelf gebruiken: "Bezoekers — breed"
is de enige groep in `aandacht` (tekort `HEADLINE`, `zonderVideo: true`, `absorbeertBudget: true`
bij 32% kosten tegen 12,5% conversies), de andere twee zijn `compleet`; de netwerk-ring laat MAPS/
YOUTUBE domineren op kosten en SEARCH op conversies, exact de bedoelde scheefstand. `scripts/
demo/seed-demo-client.ts --check` blijft alle dertien bestaande scenario's triggeren — de
uitbreiding raakt geen bestaande tabel.

`POORTEN GROEN`. **Nog niet uitgevoerd tegen productie** — dit is alleen de scriptuitbreiding;
`npx tsx scripts/demo/seed-demo-client.ts` (de echte insert) is een aparte, expliciet te bevestigen
stap.

### 17.94 Beheer/Instellingen/Insights doorgelicht: een stille hydration-mismatch, een querystring die wegviel, en een productie-drift die de poort deed falen (22 augustus 2026)

Vervolg op "blijf kritisch checken". Dev-server op poort 3100, Playwright-sweep over Instellingen,
Klanten, Decision Terminal, Portfolio, Scripts, Vandaag, Code Rood en Beheer, met console-errors
gelogd per pagina.

**Vondst 1 — hydration-mismatch op élke pagina.** `app/layout.tsx` laadt `THEMA_INIT_SCRIPT` vóór
React hydrateert, met opzet: dat voorkomt de lichtflits door `document.documentElement.style
.colorScheme` al in de `<head>` te zetten (zie `components/ui/thema-schakelaar.tsx`). Maar de
server-gerenderde `<html>` had dat `style`-attribuut niet, dus meldde React op elke pagina een
hydration-mismatch — precies het geval waarvoor React zelf `suppressHydrationWarning` documenteert.
Fix: dat attribuut op de `<html>`-tag in `app/layout.tsx`. Geverifieerd met een schone
Turbopack-cache (`.next` verwijderd, server herstart — zie vondst 3 hieronder voor waarom dat
nodig was): de waarschuwing is weg op alle acht doorgelichte pagina's.

**Vondst 2 — `/insights?demo=1` liet de querystring vallen.** `/insights` is een dode-eindpunt-
doorverwijzing naar `/clients` (de inzichten wonen tegenwoordig per klant onder `/client/[id]`).
`redirect("/clients")` had geen querystring, dus wie deze route met `?demo=1` opende — precies
wat de eigen lege-staat van `/clients` aanraadt ("open de demo met ?demo=1 in de URL") — kwam op
een oprecht lege klantenlijst uit: de tegenovergestelde tegenspraak van wat de pagina zelf
voorstelt. Fix: `searchParams` uitlezen en doorzetten naar `/clients?<dezelfde-query>`. Geen
interne links wijzen naar `/insights` (bevestigd met een repo-brede grep) — dit raakt alleen oude
bookmarks/externe links, maar was met een paar regels correct te maken.

**Vondst 3 — een stale Turbopack-cache verborg beide fixes.** Na het wijzigen van `/insights`
bleef de server domweg `/clients` zonder querystring teruggeven, ook na een `console.error`-regel
vlak vóór de `redirect()`-aanroep die nooit in de server-log verscheen — zelfs niet toen er
expres een syntaxfout ná de functie werd toegevoegd en de server daar niet op struikelde. Dat
laatste bewees dat de route helemaal niet herbouwd werd: een stale `.next`-devcache diende de
oude gecompileerde versie. Fix voor het testen (niet voor de app): server stoppen op PID, `.next`
verwijderen, schoon herstart — daarna compileerde de route wél opnieuw en gaf de juiste
doorverwijzing. Vermeld voor de volgende sessie die hier iets niet ziet veranderen na een edit:
twijfel dan eerst aan de cache, niet aan de edit.

**Vondst 4 (niet gefixt, apart gemeld) — `scripts/gates.sh` faalde op `view-dekking`, niet op mijn
wijzigingen.** `hygiene`, `tsc` (0 fouten) en `tests` (314/314 groen) bleven schoon, en de `build`
compileerde; alleen `view-dekking` gaf `POORTEN GEFAALD`. Rechtstreeks met SQL nagelopen
(`scripts/supabase-sql.mjs`) omdat dit een productiecontrole is, geen codefout: `meta_account_daily`
(de VIEW, leest uit `fact_core`) heeft nu 163 rijen tegen 160 in `meta_account_daily_legacy` (de
oude fysieke tabel) — drie rijen die wel in `fact_core` staan maar nooit naar de legacy-tabel zijn
doorgeschreven. Hetzelfde patroon bij `meta_campaign_daily` (+18), `meta_ad_daily` (+12),
`linkedin_account_daily` (+3), `linkedin_campaign_daily` (+18), `linkedin_creative_daily` (+6) —
stabiel bij een herhaalde meting, dus geen meetartefact. Uitgesloten als eigen oorzaak: de
dev-server-log van deze sessie bevat uitsluitend GET-verzoeken naar `demo-greentech`, geen enkele
schrijfactie. Dit is dus een echte, op zichzelf staande productiebevinding — vermoedelijk een
live sync voor een echte klant die tijdens deze sessie `fact_core` bijwerkte zonder de
legacy-tabel mee te nemen — en precies waar `check-view-dekking.mjs` voor bestaat: het bewaakt of
de fase-3-hernoeming veilig is, en dat is hij nu niet. Niet hier onderzocht of gefixt (vergt
uitzoeken welk deel van de syncpijplijn wel naar `fact_core` en niet naar de legacy-tabel
schrijft) — wel expliciet gemeld, in plaats van de rode poort te negeren of de check aan te passen
om hem groen te krijgen.

**Overige doorgelichte pagina's zonder bevindingen**: Klanten, Decision Terminal, Portfolio,
Scripts, Vandaag, Beheer (statisch gelezen — de anonieme/401-staat is al eerder bewust apart
afgehandeld, zie het commentaar bij `AdoptieSectie` in `app/(app)/admin/page.tsx`), Code Rood-
dossier (`"Niet ingelogd"` is hier correct: deze route vereist altijd een echte sessie, los van
`?demo=1`, en dat is bewust — Code Rood is bureaubreed gevoelig genoeg om niet in de client-side
demo-bypass mee te liften).

`tsc`/`tests`/`build` groen, `view-dekking` rood om de hierboven genoemde, aan mijn wijzigingen
onttrokken reden. De twee code-fixes (suppressHydrationWarning, /insights-querystring) zijn apart
geverifieerd tegen een schone cache en veilig te committen.

### 17.95 Cross-channel-tabel op het klantdashboard beweerde "6 maanden" bij een som over 24 (22 augustus 2026)

Vervolg op "blijf kritisch checken", ditmaal het klantdashboard zelf (na de marketingsite en de
achterkant-schermen) plus een bredere marketing-sweep (FAQ, Pricing, How It Works, Compare —
desktop én 390px mobiel): geen bevindingen daar, alle zes clean.

**Vondst — een kloppende som met een verkeerd label, 3,8x te hoog geleken.** Op de Overzicht-tab
staat "Verdeling over de kanalen" (een 6-maanden-grafiek, met opzet recent: "de laatste maanden
richting de beurs", zie het commentaar in `cross-channel-view.tsx`) direct boven "Cross-channel
(blended)" (een tabel met kanaaltotalen over de VOLLEDIGE opgehaalde historie — die tabel filtert
`rows` bewust niet, want de uitklapbare maandregels eronder tonen ook de volle reeks). Google's
spend stond in de grafiekbox op € 72.000 ("TOTAAL OVER 6 MAANDEN"), en een paar centimeter lager
in de tabel op € 273.600 onder het label "Totaal (6 maanden)" — twee kaarten naast elkaar over
"hetzelfde" venster met bijna een factor 4 verschil, zonder dat er iets fout gerekend werd: de
tabeltotalen (`tot`, opgebouwd uit alle `rows`) waren altijd al correct over de hele historie,
maar het label ernaast hergebruikte per abuis `chartMonths.length` — een constante die door
`RECENT_MONTHS = 6` altijd op 6 uitkomt, ongeacht hoeveel maanden er werkelijk in de som zaten
(op deze klant 24, de volledige seed-historie). Fix: het label leest nu `months.length` (het
werkelijke aantal maanden in `rows`) in plaats van `chartMonths.length`. De "Dubbeltelling"-
waarschuwing ernaast gebruikt `chartMonths.length` wél terecht — die is expliciet berekend over
alleen het 6-maanden-venster (`betrouwbaarheid`) en klopte al.

Geverifieerd live: het label toont nu "Totaal (24 maanden)" bij dezelfde € 329.700, consistent met
de 24 maanden Google/Meta/LinkedIn-historie die het seed-script genereert. Terzijde bevestigd: de
"nstellingen"/"NCY MEMORY"-ogende tekstafkappingen die in twee screenshots opvielen (zijbalk,
Compare-pagina mobiel) waren allebei de zwevende Next.js-devtools-badge die toevallig over die
tekst viel — geen productbug, geverifieerd via `innerText()` op de echte DOM-node.

`tsc`/`tests`/`build` groen, `view-dekking` rood om dezelfde, hier al gemelde en aan de code-
wijzigingen onttrokken productiedrift als vorige ronde.

### 17.96 Blog SEO/GEO-audit: dode links in de sitemap, en géén og:image op de hele marketingsite buiten "/" (22 augustus 2026)

Eigenaar gaf de blogsectie expliciet als eigen SEO/GEO-opdracht, met de instructie dit oprecht en
diep te doen, niet oppervlakkig. Twee vondsten, oplopend in reikwijdte.

**Vondst 1 — `app/sitemap.ts` bood twee 404's aan crawlers aan.** `lib/marketing/blog-posts.ts`
heeft twee draft-posts (`published: false`: `dashboard-illusie-pro-con`,
`god-view-collectieve-marktdata`) die `generateStaticParams` en de blog-lijst al correct uitsluiten
via `getPublishedBlogPosts()`. De sitemap las in plaats daarvan de ruwe `BLOG_POSTS` en zette dus
beide concept-URL's in `/sitemap.xml`. Live bevestigd vóór de fix: beide URL's stonden in de
sitemap en gaven allebei een 404. Fix: `getPublishedBlogPosts()` ook hier. Twee dode links in je
eigen sitemap is precies het soort signaal dat crawlbudget verspilt en een AI-crawler of
zoekmachine leert de rest van de sitemap met minder vertrouwen te lezen.

**Vondst 2 (groter dan de opdracht, hier voor blog opgelost) — geen enkele marketingpagina buiten
"/" had een og:image.** Bij het controleren van de per-artikel og-tags bleek `og:image` volledig te
ontbreken op een blogartikel. Vergeleken met andere marketingpagina's: `/pricing`, `/how-it-works`,
`/faq`, `/vs`, `/blog` en elk artikel misten hem ALLEMAAL; alleen `/` zelf had er een (uit
`app/(marketing)/opengraph-image.tsx`, het gedeelde merk-kaartje). Root cause, nagelezen in
`node_modules/next/dist/docs/.../generate-metadata.md` ("Merging" / "Overwriting fields"): een
`openGraph`-object dat een pagina zelf exporteert vervangt bij Next's metadata-merge het VOLLEDIGE
`openGraph`-object van een bovenliggend segment, inclusief een `images`-veld dat daar via het
`opengraph-image.tsx`-bestandsconventie in zou zijn beland. Elke marketingpagina hier zet zijn
eigen `openGraph.title`/`description` (terecht, voor eigen SERP-tekst) maar dus zonder het te
weten ook zijn eigen image. Voor blog specifiek is dat extra jammer: een gedeeld linkje in Slack of
LinkedIn toonde geen enkele aanwijzing welk artikel het was.

Opgelost voor blog (de opdracht), niet voor de rest van de marketingsite (buiten scope, apart te
beslissen): twee nieuwe bestanden, `app/(marketing)/blog/opengraph-image.tsx` (het merk-kaartje
voor de bloglijst) en `app/(marketing)/blog/[slug]/opengraph-image.tsx` (dynamisch, met `params`
zoals de Next-docs voorschrijven: leest de eigen `post.titel` en rendert die op de kaart, i.p.v.
alleen het generieke merk). Geverifieerd: de gegenereerde PNG's (1200×630) tonen de juiste titel,
ook de langste van de 25 (`pmax-creative-dekking`, 81 tekens) blijft binnen het canvas. **Dezelfde
oorzaak treft `/pricing`, `/how-it-works`, `/faq`, `/vs`, `/demo` en `/login` nog steeds — als de
eigenaar wil dat die ook een socialkaartje krijgen, is dat dezelfde soort bestand per pagina,
maar dat is een aparte beslissing, hier bewust niet meegenomen.**

**Vondst 3 (gerapporteerd, niet zelf herschreven) — 21 van de 25 gepubliceerde titels/beschrijvingen
overschrijden Google's praktische SERP-lengte.** Een script tegen `getPublishedBlogPosts()`
gedraaid: titels >60 tekens en meta-descriptions >160 tekens knippen in de zoekresultaten af, vaak
midden in een zin. 15 titels en 20 descriptions raken dit (de ergste: `pmax-vijf-blinde-vlekken-in-
een-overzicht` op 264 tekens beschrijving, `pmax-creative-dekking` op 81 tekens titel). Dit is
tekst, geen code — bewust niet zelf herschreven, want het is een redactionele/merkstem-beslissing
en geen bugfix. Volledige lijst met exacte tekens per post is opvraagbaar; nog te beslissen of dit
handmatig wordt ingekort of dat er een lengte-richtlijn bijkomt voor nieuwe posts.

**Verder gecontroleerd, geen bevindingen**: elke gepubliceerde post heeft minstens één `## `-
subkop (geen enkele is een platte alinea-muur), geen dubbele slugs of titels, geen
`gerelateerdeSlugs`-verwijzing naar een niet-bestaande of draft-post, `leesminuten` klopt nog
steeds met de woordentelling (eerdere 12-augustus-fix hield stand). Toegevoegd: `ItemList`
structured data op `/blog` zelf (had alleen elk artikel apart, niet de lijst) — een crawler of
AI-antwoordmachine kan nu de volledige, geordende artikellijst met titel en URL in één keer lezen
zonder de gerenderde HTML te hoeven parsen.

Twee keer tegen een stale Turbopack-devcache aangelopen tijdens het verifiëren (zelfde patroon als
17.94, vondst 3) — beide keren opgelost met `.next` verwijderen en een schone herstart; niet meer
als losse vondst gemeld, want het patroon staat al gedocumenteerd.

`tsc`/`tests`/`build` groen (314/314), `view-dekking` rood om dezelfde, aan deze wijzigingen
onttrokken productiedrift.

### 17.97 Blog-titels en -beschrijvingen ingekort voor SERP-lengte, met een nagelaten stap eerlijk gemeld (22 augustus 2026)

Eigenaar gaf voor blog expliciet meer vrijheid dan voor de rest van de marketingsite ("bij blogs
heb je meer vrijheid... maar niet blind copy aanpassen op de marketing site"). De 21 in 17.96
gevonden te lange titels/beschrijvingen (titel >60 tekens, description >160) herschreven, met
dezelfde directe, technische toon als de rest van de posts -- geen enkele feitelijke claim
gewijzigd, alleen ingekort. Twee titels bleken bij het narekenen ook >60 en waren aanvankelijk
gemist (`linkedin-icp-waste`, `merk-cannibalisatie-search-console-vs-ads`) -- gecorrigeerd na een
tweede verificatieronde. Alle 25 gepubliceerde `post.titel`/`post.samenvatting` zitten nu binnen
de grens; geverifieerd met een script tegen de daadwerkelijke geëxporteerde data, niet met de hand
geteld.

**Eerlijk gemeld, niet stilgehouden: de grens die ik toetste was te optimistisch.** De pagina
rendert niet `post.titel` als `<title>`, maar `` `${post.titel}: Ctrl PPC` `` (blog/[slug]/page.tsx)
-- de merknaam-toevoeging kost er zonder uitzondering nog eens 10 tekens bij. Tegen de
daadwerkelijke `<title>`-tekst nagerekend zitten 17 van de 25 posts (waaronder posts die op
`post.titel` alleen prima binnen de grens vielen) alsnog over de ~60-tekens-vuistregel. Bewust
NIET nog een ronde herschreven: dat zou ofwel titels die al eens ingekort zijn nog verder
uitkleden (met reëel verlies aan betekenis) ofwel het `": Ctrl PPC"`-achtervoegsel zelf aanpassen
-- en dat patroon zit niet alleen in blog/[slug]/page.tsx maar vermoedelijk sitewide op elke
marketingpagina's eigen `metadata.title`, dus wijzigen daarvan raakt precies het "niet blind de
rest van de marketingsite aanpassen"-hek. Gemeld in plaats van doorgeduwd; ligt klaar voor een
beslissing (achtervoegsel inkorten/weglaten op blog specifiek, of de ~60-regel loslaten als
zachte richtlijn in plaats van een harde grens).

`tsc`/`tests`/`build` groen, `view-dekking` rood om dezelfde, aan deze wijziging onttrokken
productiedrift.

### 17.98 Echt doorklikken in plaats van laden-en-screenshotten: CPA/ROAS-kaart loog over hoe erg het misging (22 augustus 2026)

Eigenaar, expliciet: eerdere rondes waren te oppervlakkig ("load page → screenshot → check
console errors" vangt zichtbare renderfouten, niet wat achter een klik zit). Deze ronde
daadwerkelijk elk tabblad van het klantdashboard doorgeklikt (Campagnes, Prognose, Analyseren,
Bevindingen, God View, Sprint, Doelen & voortgang, Rapporten, Bestanden, Instellingen — Second
opinion bewust overgeslagen, code moet daar eerst goed staan) i.p.v. alleen de eerste tab te
bekijken.

**Vondst — de KPI-kaart voor CPA (en ROAS) toonde een percentage dat niet bij zijn eigen Doel/
Prognose-cijfers hoorde, met een verkeerde statuskleur tot gevolg.** Op Doelen & voortgang: kaart
"Kosten per lead" toonde "Doel: € 45" en "Prognose: € 67 (+10%)" naast elkaar — maar (67−45)/45 is
49%, niet 10%. Oorzaak in `lib/forecast.ts`: `deriveForecast()` bouwt voor cpa/roas een eigen
`annualTarget` als quotiënt van twee ANDERE doelen (`adSpend.annualTarget / conversions
.annualTarget`), niet het werkelijk ingestelde CPA-doel. Iemand had de kaart in `dgm-view.tsx` al
eerder gecorrigeerd om het échte doel (`settings.kpiTargets.cpaTarget`) en een direct berekende
prognose (`spend.adjustedAnnual / conv.adjustedAnnual`) te tonen -- maar `diffPct` (het percentage
én de statuskleur) bleef aan het OUDE, afgeleide-doel-object hangen. Gevolg: een overschrijding van
49% (ruim in de rode zone, drempel >15%) zag er met amber "+10%" uit als een milde afwijking.
Dezelfde kopie-fout stond in de ROAS-kaart eronder (`roas.diffPct` naast lokaal berekende
`realized`/`target`/`forecast`).

Fix: nieuwe functie `diffPctVanWeergave(target, waarde)` in `dgm-view.tsx`, die het percentage
rechtstreeks uit de WEERGEGEVEN doel/prognose-waarden berekent in plaats van uit een los
forecast-object. Beide kaarten gebruiken hem nu. Geverifieerd live: de CPA-kaart toont nu
"Prognose: € 67 (+48%)" en de statuskleur/balk staan om van amber naar rood — precies de kleur die
bij een structurele CPA-overschrijding hoort, niet de kleur die zei dat het meeviel.

**Tweede, kleinere vondst — "Top 10 · spend"/"Bottom 10 · spend" op God View (`components/
terminal/god-mode.tsx`) beweerden 10 accounts terwijl er bij 9 accounts (deze demo) allebei
dezelfde 9 klanten tonen, alleen omgekeerd gesorteerd, onder een kop die desondanks "10" zegt.**
Label volgt nu `rows.length` i.p.v. een vast "10".

**Twee schijnbare stuck-spinners bleken vals alarm, met bewijs in plaats van aanname.** "Kanaal-
aanbevelingen laden..." (Bevindingen) en "Blended maandtabel laadt..." (Prognose) stonden nog op
het scherm bij de eerste screenshot (1,2s na de klik) — met een langere wacht (6-8s) en een
netwerklog erbij bleken beide APIs gewoon binnen die tijd te antwoorden (200). Niet gefixt, want
er was niets stuk; wel bewust met een netwerklog geverifieerd in plaats van op het eerste
schermbeeld af te gaan, na de "eeuwig draaiende spinner"-fout eerder deze sessie.

**Verder echt doorgeklikt, geen bevindingen**: Campagnes (drie kanaaltabellen kloppen), Sprint
(leeg bord — legitiem, er is nog niets geaccepteerd in deze demo-snapshot; "Verlopen"-kolom die
aan de rand lijkt af te snijden zit terecht achter `overflow-x-auto`, met een expliciete comment
waarom), Rapporten en Bestanden (schone lege staten), Instellingen (KPI-doelstellingen kloppen met
wat de CPA-kaart nu laat zien: Doel € 45), Analyseren (toont zelf expliciet "1 van 21 gedraaid" —
de reden dat Bevindingen/hypotheses-workflow nog leeg is, staat dus al op het scherm, geen losse
bug). De `monthly-hypotheses`-404's (drie kanalen) komen van `sop_analysis_output`, de output van
de AI-analyse-engine zelf — niet iets wat het seed-script kan voorspiegelen zoals bij de PMax-
tabellen; het vergt de analysepijplijn echt draaien. Gemeld, niet zelf opgepakt: dat kost
waarschijnlijk echte LLM-aanroepen en is dus geen "voeg wat rijen toe"-beslissing.

`tsc`/`tests`/`build` groen (314/314), `view-dekking` rood om dezelfde, aan deze wijzigingen
onttrokken productiedrift.

### 17.99 Overzicht-hero uniform over de drie kanalen (22 augustus 2026)

Eigenaar, na de CPA/ROAS-vondst (17.98), rechtstreeks met twee screenshots naast elkaar: "hoe kan
het dat dit nog steeds niet een uniforme layout heeft" — Google Ads en Meta stonden zichtbaar
anders opgebouwd. Antwoord vooraf, eerlijk: ik had de kanaal-subtabs nooit naast elkaar gezet, elke
ronde tot nu toe testte "Alle kanalen" of losse paginabezoeken, nooit een directe vergelijking. Op
"ja, unify de Overzicht-hero, structuur exact hetzelfde, andere elementen mogen" gecontroleerd wat
er echt verschilde, in de code.

**De bevinding.** Meta en LinkedIn zijn al elkaars gelijke (`ChannelViewHeader` → `ChannelHealthBadge`
→ hero donut+ranglijst/kaart 5-7-kolommen → één "Maandprestaties"-sectie met het gedeelde
`ChannelPerformance`-component). Google was de uitzondering: geen `ChannelViewHeader` (het bestand
zegt zelf letterlijk dat het gebouwd is "zodat ze [Meta/LinkedIn] dezelfde opbouw als de
Google-weergave hebben" — maar Google gebruikte het nooit), een eigen `HealthBadge` MIDDENIN de
hero-linkerkolom i.p.v. los erboven, en een eigen 2×2-hero (`xl:grid-cols-2`) met Pacing en twee
maandtrend-grafieken er middenin i.p.v. in de sectie eronder. Beide componenten (`HealthBadge` en
`ChannelHealthBadge`) bleken zelf al hetzelfde te renderen (`HealthBadgeView`) — dat deel was dus al
uniform, alleen zijn positie niet.

Ook gevonden, niet toevallig: het commentaar bij Google's `GoogleForecast` citeert vandaags eigen
feedback woordelijk ("dit moet voor elk kanaal de layout worden") en de Prognose-tab wérd toen al
uniform gemaakt (`GoogleForecast`/`ChannelForecastSections`/de blended tak delen letterlijk dezelfde
drie secties, geverifieerd in `client-dashboard.tsx`) — maar de Overzicht-hero werd toen bewust NIET
meegenomen ("de eigenaar koos expliciet voor... een grotere ingreep"). Dezelfde vraag kwam dus twee
keer terug omdat de eerste keer een bewust kleinere scope kreeg zonder dat "dit is nog niet uniform"
werd teruggekoppeld.

**De fix**, in `components/dashboard/google-view.tsx`:
- `ChannelViewHeader` toegevoegd (icoon, titel, koppelstatus, blurb, "wat dit kanaal levert",
  analyses-verwijzing) — zelfde kaart als Meta/LinkedIn, Google-eigen inhoud.
- `HealthBadge` losgetrokken van de hero, nu los erboven — zelfde positie als `ChannelHealthBadge`.
- Hero herbouwd naar exact hetzelfde grid (`xl:grid-cols-12`, 5/7-verdeling): `CampaignTypeSplit`
  (Google's donut-equivalent van Meta's `BreakdownDonuts`) + `GeoRanglijstCard` links, `GeoMapCard`
  alleen rechts.
- `PacingMonitor`, `MonthlyTrendLine` en `MonthlyTrendBars` verhuisd van de hero naar de
  "Maandprestaties"-sectie eronder, samen met de bestaande week-/maandvisualisatie — zelfde plek als
  waar Meta/LinkedIn dat allemaal al bij elkaar hebben (in hun geval via `ChannelPerformance`).

Geverifieerd: drie screenshots (Google/Meta/LinkedIn, Overzicht, na elkaar aangeklikt in dezelfde
sessie) tonen nu identieke sectie-volgorde en -opbouw, met alleen de content per slot verschillend
(donuttype, health-score, kaartcijfers) — precies "andere elementen, dezelfde structuur". Een
full-page screenshot van Google bevestigt dat de verhuisde Pacing/trend-grafieken en de bestaande
Jaaroverzicht/Video-secties eronder zonder regressie meerenderen. `tsc` 0 fouten, geen console-
errors in de browser op alle drie kanalen.

**Nog niet uniform, bewust niet in deze ronde meegenomen — Campagnes-tab.** Google's Campagnes-tab
heeft vijf secties (Scorecard, Wat er draait/campagnetabel, Doelgroepsignalen, De advertenties zelf,
Waar het weglekt); Meta/LinkedIn hebben er twee (Per objective, De advertenties zelf) — laatstgenoemde
sectie is al letterlijk identiek (icoon, titel, componenten) over alle drie. Concreet, niet
cosmetisch verschil gevonden: de CAMPAGNETABEL leeft bij Google op het Campagnes-tabblad
(`CampaignTable` in `GoogleCampagnes`), maar bij Meta/LinkedIn op het OVERZICHT-tabblad (onderaan
`ChannelPerformance`, sectie "Campagnes (laatste 28 dagen)") — dezelfde soort content op een ander
tabblad per kanaal. Dat oplossen is een grotere ingreep (verplaatsen uit een gedeeld component, of
Google's tabelplek volgen) en een eigen productbeslissing, dus hier gemeld en niet stilzwijgend
meegenomen.

`tsc`/`tests`/`build` groen (314/314), `view-dekking` rood om dezelfde, aan deze wijziging
onttrokken productiedrift.

### 17.100 Campagnetabel verhuisd naar de Campagnes-tab, uniform met Google (22 augustus 2026)

Vervolg op 17.99. Gevraagd welke plek moest winnen — Google's (tabel op Campagnes) of Meta/
LinkedIn's (tabel op Overzicht, binnen `ChannelPerformance`) — met de keus aan mij. Google's plek
wint, om een reden die al in de eigen code van Meta/LinkedIn stond: `meta-view.tsx`'s eigen
toelichting zegt letterlijk dat Overzicht "hoe loopt het en waar komt het vandaan" beantwoordt en
Campagnes "wat draait er en hoe ziet het eruit" — een campagne-voor-campagne prestatietabel is
per definitie "wat draait er", dus hoorde hij op Campagnes, niet op Overzicht. Meta/LinkedIn's
eigen plek sprak hun eigen tabsplitsing tegen.

**De verhuizing.** `channel-performance.tsx`'s campagnetabel-sectie (onderaan, "Campagnes (laatste
28 dagen)") verwijderd — die component beantwoordt nu alleen nog Overzicht-vragen (KPI's, pacing,
maandverloop), net als Google's Overzicht geen campagnetabel toont. Nieuw bestand
`channel-campaign-table.tsx`: een lichte, zelfstandige component met zijn eigen 28-dagen-fetch
(geen gedeelde hook met `ChannelPerformance` — de twee tabbladen zijn nooit tegelijk gemount, dus
delen zou geen netwerkverzoek besparen, alleen code-koppeling toevoegen). Hergebruikt `CONFIG`/
`eur`/`fmt`/`pctS`/`ChannelKind`/`DailyRow` uit `channel-performance.tsx` (nu geëxporteerd) zodat
beide tabbladen dezelfde kolomdefinities en tabelnamen lezen — één bron, geen tweede kopie die kan
gaan afwijken. Toegevoegd aan `MetaCampagnes`/`LinkedInCampagnes` onder een nieuwe sectie "Wat er
draait" — zelfde icoon (`LayoutGrid`) en titel als Google's Campagnes-tab.

Geverifieerd: Meta's Overzicht toont de oude "Campagnes (laatste 28 dagen)"-kop niet meer
(bevestigd met een tekst-zoekopdracht op de live pagina, niet aangenomen); Meta en LinkedIn's
Campagnes-tab tonen nu allebei de nieuwe "Wat er draait"-sectie met een werkende, correct
opgemaakte tabel (LinkedIn toont terecht CPL i.p.v. CPA, Meta toont de eigen conversieselectie);
Google's Campagnes-tab ongewijzigd, geen console-fouten op alle drie kanalen. `tsc` 0 fouten.

`tsc`/`tests`/`build` groen (314/314), `view-dekking` rood om dezelfde, aan deze wijziging
onttrokken productiedrift.

### 17.101 Doelgroepsignalen en Waar het weglekt: de twee laatste Campagnes-gaten (23 augustus 2026)

Vervolg op 17.99-17.100. Gevraagd "hoeveel is er nog niet uniform" — het eerlijke antwoord had drie
resterende gaten: Overzicht ("Jaaroverzicht 2026", "Waar het budget landt", alleen Google), Campagnes
("Doelgroepsignalen", "Waar het weglekt", alleen Google) en Prognose (structureel gelijk, twee van
drie titels tekstueel anders). Opdracht: begin met de twee Campagnes-gaten.

**Waarom dit geen simpele verhuizing was.** Google's "Doelgroepsignalen" (`audience-split.tsx`) leest
`ads_audience_performance_monthly` — een Google Ads-audience-rapport (affiniteit/in-market/
remarketing/custom/vergelijkbaar) dat Meta en LinkedIn niet syncen. "Waar het weglekt"
(`search-terms-table.tsx`) leest zoektermen en ad groups — een concept dat alleen bestaat op een
zoekplatform. Blind dezelfde component overnemen was niet mogelijk; er moest ofwel nieuwe data
gesynced worden (buiten scope) of een eerlijke invulling gevonden worden met wat er al lag.

**Doelgroepsignalen: gesplitst i.p.v. gedupliceerd.** Meta/LinkedIn syncen al `meta_breakdown_daily`/
`linkedin_demographic_daily`, getoond via `BreakdownDonuts` op Overzicht — maar die dimensies zijn
een mix van twee vragen. Meta's plaatsing/platform/device zijn leverings­vragen ("waar komt het
vandaan", hoort bij Overzicht); Meta's leeftijd/gender en LinkedIn's functie/senioriteit/industrie/
bedrijfsgrootte zijn zelf al doelgroepsignalen. Voorgelegd aan de gebruiker met drie opties (splits de
dimensies / dupliceer de hele kaart / sla de sectie over) — "splits" gekozen. Uitgevoerd:
`BREAKDOWN_DIMENSIES` (`lib/analysis/breakdown-dimensions.ts`) kreeg een `groep`-veld
("levering"/"doelgroep") per dimensie; `BreakdownDonuts` kreeg een `groep`-prop die de knoppenrij
filtert en de eigen kop/icoon omzet (PieChart "Waar gaat het budget heen" vs Users "Doelgroepen — wie
we bereiken", dezelfde titel als Google's `AudienceSplit` intern al gebruikt). Overzicht's hero draait
nu op `groep="levering"`, de nieuwe Campagnes-sectie "Doelgroepsignalen" op `groep="doelgroep"`.
Bewuste consequentie: LinkedIn heeft geen leveringsdimensie, dus LinkedIn's Overzicht-hero toont sinds
deze wijziging geen breakdown-donut meer (alleen ranglijst + kaart) — geen bug, de kaart verdwijnt zoals
elke andere lege sectie hier al stil blijft.

**Waar het weglekt: campagne-niveau, niet zoekterm-niveau.** Nieuw bestand
`channel-bleeders-table.tsx`: zelfde 28-dagen-fetch als `channel-campaign-table.tsx` (hergebruikt
`CONFIG` uit `channel-performance.tsx`), gefilterd op spend > 0 én conversies = 0, gesorteerd op
kosten. Rood gestyled zoals Google's `SearchTermsTable` (`VERSPIL_KLEUR` #ef4444, `AlertTriangle`-
icoon per rij). Dit is de granulariteit die Meta/LinkedIn wél hebben — geen zoekterm- of ad group-
niveau, wel campagne-niveau — en geen verzonnen vervanging: elke rij is een echte campagne met echte
nul-conversie-spend.

Beide secties toegevoegd aan `MetaCampagnes` en `LinkedInCampagnes` op dezelfde relatieve plek als bij
Google (Doelgroepsignalen tussen "Wat er draait" en "De advertenties zelf"; Waar het weglekt als
laatste sectie).

Geverifieerd op de live demo-omgeving, alle vier de betrokken schermen (Meta/LinkedIn × Overzicht/
Campagnes): Meta's Overzicht-hero toont nog steeds plaatsing/platform/device (geen leeftijd/gender-
knoppen meer); LinkedIn's Overzicht-hero toont terecht geen donutkaart meer, layout blijft intact;
Meta's Campagnes toont "Doelgroepsignalen" met een gevulde leeftijd/gender-donut en "Waar het weglekt"
terecht leeg (geen bleeders in de demodata); LinkedIn's Campagnes toont "Doelgroepsignalen" met alle
vier de dimensieknoppen (alleen Functie met data) en "Waar het weglekt" met twee echte
nul-conversiecampagnes en een correct opgeteld totaal. Geen console-fouten buiten de al langer
bestaande 401's op een niet aan deze wijziging gerelateerde resource. `tsc` 0 fouten.

Nog open: Overzicht's "Jaaroverzicht 2026"/"Waar het budget landt" (alleen Google) en Prognose's twee
afwijkende titels — niet gevraagd in deze ronde, dus niet aangepakt.

`tsc`/`tests`/`build` groen (314/314), `view-dekking` rood om dezelfde, aan deze wijziging onttrokken
productiedrift (meta/linkedin `*_legacy` vs `fact_core`-rijtelverschillen, al meermaals gemeld).

### 17.102 Jaaroverzicht 2026 en Waar het budget landt: de laatste twee Overzicht-gaten (23 augustus 2026)

Vervolg op 17.99-17.101. Opdracht: "pak Jaaroverzicht 2026 en Waar het budget landt op" — de laatste
twee Google-only secties op Overzicht.

**Verkenning vóór het bouwen.** "Jaaroverzicht 2026" (jaardoelen vs bijgestelde prognose) draait op
`/api/google-ads/client-data` en `client_settings.kpiTargets` — leek op het eerste gezicht volledig
Google-specifiek. Bij het lezen van `lib/forecast.ts` bleek `computeForecast()` zelf al kanaalneutraal:
hij rekent op `ClientHistoricalData`, kent geen Google Ads-concept. Het Google-specifieke zat alleen in
de databron en het jaardoel. Verder gezocht naar een jaardoel-bron: `client_targets` (migratie 002/082,
fase 2 MASTERPLAN.md) bleek al kanaal-gescoopt (`channel`: google_ads/meta_ads/linkedin_ads,
`metric`: cpa/roas/cpl/conversions/spend/conversion_value) en al gedeeltelijk in gebruik (Meta's
briefing-analyse leest er al cpa/roas uit) — maar zonder enige invoer-UI, voor geen van de drie
kanalen (`lib/health-score.ts` noemt dit letterlijk een open gat). Een derde, eigen targets-schema voor
Meta/LinkedIn bouwen was tegen deze lopende migratie ingegaan. Voorgelegd aan de gebruiker: bouwen op
`client_targets` (geen nieuwe UI deze ronde — target 0 = terugval op historisch totaal, exact zoals
Google al doet) — bevestigd.

Voor "Waar het budget landt" (video): Google's `VideoPerformance` (campagne-niveau CPM/CPV/kijkdiepte)
en `VideoPlacements` (welke YouTube-plek uitsluiten) zijn twee verschillende dingen. Het eerste is
bouwbaar: Meta syncet al `video_thruplay`/`hook_rate`/`hold_rate` per campagne, LinkedIn al
`video_starts`/`video_views`/`video_completion_rate` — allebei tot nu toe ongebruikt buiten de
objective-analyse. Het tweede niet: `ads_video_placements` is een YouTube-placementrapport zonder
Meta/LinkedIn-equivalent. Voorgelegd en bevestigd: alleen het campagne-niveau deel bouwen.

**Jaaroverzicht 2026.** `lib/analysis/channel-forecast-data.ts` (nieuw, met test): bouwt
`ClientHistoricalData` uit ruwe dagrijen via `buildClientDataFromApi` — dezelfde adapter die Google al
gebruikt (`lib/api/adapter.ts`), dus geen tweede aggregatielogica. Het jaardoel komt uit `resolveTargets`
(`lib/analysis/o2-targets-cost.ts`, al bestond, al getest) op metrics conversions/conversion_value/spend
voor channel meta_ads/linkedin_ads. `channel-performance.tsx`'s `DailyRow`/`CONFIG` kregen een `revenue`-
veld (conversion_value, was nog niet geselecteerd) — additief, bestaande lezers negeren het gewoon.
Nieuwe component `channel-forecast-overview.tsx`: eigen fetch (volledige historie, geen 200-dagen-
venster zoals ChannelPerformance — de forecast heeft complete jaren nodig om te wegen) + client_targets
+ conversieselectie, vier KPI-tegels (Conversies/Omzet/ROAS/CPA, alleen de kanalen met een doel of met
historie — `actieveMetrics()`, al bestond) en een prognosegrafiek per maand — beide handgebouwd i.p.v.
Google's `MetricCards`/`PerformanceChart` hergebruikt, want die twee roepen `useClientHistoricalData`/
`useForecast` intern aan, en die hooks GOOIEN als ze buiten `ClientDataProvider` draaien (niet "geven
null terug binnen provider" maar "geven altijd null context terug buiten provider" → altijd een throw).
Meta/LinkedIn-schermen zitten niet in die provider (Google-specifiek, hangt aan `/api/google-ads`), dus
hergebruik zou een crash betekenen, geen nette leegte. Zelfde formatters or/verhoudingslogica
(`lib/forecast-format.ts`, `actieveMetrics`) wél hergebruikt — geen tweede waarheid over "is CPA lager
beter", alleen de React-laag eromheen is nieuw.

Tijdens het live testen bleek `client_targets` nog niet in `lib/data-access/read-policy.ts`'s
`READABLE_TABLES` te staan — de tabel bestond alleen voor server-side lezers (de analyseroutes met de
service-role-client); dit is de eerste browser-lezer. Zonder de policy-regel gaf `/api/data/
client_targets` een 400 terug en viel de forecast stil terug op "geen doel ingesteld" — niet omdat er
geen doel was, maar omdat de query nooit aankwam. Toegevoegd, zelfde patroon als de zeventien tabellen
ervoor in datzelfde bestand.

**Waar het budget landt.** Nieuwe component `channel-video-performance.tsx`: eigen fetch per kanaal
(Meta: thruplay/hook_rate/hold_rate; LinkedIn: views/completions/completion_rate) over 60 dagen,
geaggregeerd per campagne, alleen getoond bij echt videosignaal (zelfde "niets tonen zonder data"-
afvang als Google's `VideoPerformance`). Twee aparte tabelcomponenten (Meta en LinkedIn tonen andere
kolommen — géén gedwongen gemeenschappelijke vorm over twee platforms die het net niet hetzelfde meten).

Beide secties toegevoegd aan `MetaView`/`LinkedInView` op dezelfde relatieve plek als bij Google (na
Maandprestaties: eerst Jaaroverzicht 2026, dan Waar het budget landt), zelfde titel/icoon/bijschrift.

Geverifieerd op de live demo: beide Jaaroverzicht-secties tonen vier werkende KPI-tegels ("Jaardoel
(geen ingesteld — historisch totaal)", correcte fallback want de demo heeft geen client_targets-rijen)
en een prognosegrafiek met Verwacht/Gerealiseerd/Prognose-lijnen, voor zowel Meta als LinkedIn. Waar het
budget landt toont terecht niets voor beide kanalen — de demo-fixture bevat geen video-specifieke
velden (`grep video_thruplay lib/demo/greentech-mock.ts` levert niets op), dus dit is een eerlijke lege
staat, geen bug; niet zelf demo-data bijgemaakt om dat te verbergen, want dat viel buiten de gevraagde
scope. Eerste testrun gaf 4× een 400 op `client_targets` — gevonden via een netwerklogger in de
Playwright-check, niet aangenomen dat de 401's (bekend, ongerelateerd) de enige fout waren; opgelost
met de policy-regel hierboven en herverifieerd tot 0 nieuwe fouten. `tsc` 0 fouten,
`node scripts/run-tests.mjs` 315/315 (was 314, plus de nieuwe forecast-test).

`tsc`/`tests`/`build` groen (315/315), `view-dekking` rood om dezelfde, aan deze wijziging onttrokken
productiedrift.

### 17.103 Prognose-titels: bewust niet gelijkgetrokken (23 augustus 2026)

Vervolg op 17.99-17.102, sluit de channel-unificatieronde af. Opdracht: "unify de Prognose-titels ook"
— het laatste, eerder als open punt gemelde verschil tussen Google en Meta/LinkedIn.

`channel-forecast-sections.tsx`'s eigen kop (geschreven bij 17.x, ruim voor deze ronde) legt al uit
waarom sectie 1's titel afwijkt: Meta/LinkedIn's Prognose-tab draait op een simpel run-rate-model
(lopende + volgende maand, geen seizoenscorrectie, geen jaardoel — `lib/analysis/use-channel-run-rate.ts`).
"Waar dit jaar op uitkomt" (Google) zou daar een precisie claimen die het model niet levert; "Waar dit
tempo op uitkomt" is de eerlijke titel voor wat er werkelijk berekend wordt. Dat verschil was dus al
bewust, niet een gemiste plek.

17.102 maakte de vraag echter opnieuw relevant: Meta/LinkedIn hebben nu wél een volwaardige jaar-
forecast (Jaaroverzicht 2026 op Overzicht, `computeForecast()` met seizoenscorrectie en een jaardoel
uit `client_targets`). Titels blind gelijktrekken op de Prognose-tab zou nu een claim doen over een
model dat zelf niet is meegegroeid — de Prognose-tab draait nog steeds op het oude run-rate-model,
apart van Jaaroverzicht 2026's motor. Voorgelegd met drie opties (titels laten staan / het run-rate-
model vervangen door de nieuwe jaar-forecast, incl. de blended-variant die de nieuwe engine nu niet
ondersteunt / alleen sectie 3 hernoemen): "titels laten staan" gekozen.

Geen codewijziging. Vastgelegd omdat dit de expliciete afsluiting is van een vraag die al drie keer
eerder als open punt genoemd is (17.98's eerlijke antwoord, 17.100's melding, 17.101's "nog open") —
zonder deze regel leest een volgende doorloop het opnieuw als vergeten in plaats van als een bewuste,
inhoudelijk onderbouwde keuze.

Met dit besluit is de channel-unificatieronde (Overzicht-hero, Campagnes-secties, Prognose-structuur)
afgerond. Openstaand, buiten deze ronde: of de Prognose-tab ooit overstapt op dezelfde jaar-forecast-
motor als Jaaroverzicht 2026 — dat is een grotere, eigen beslissing en niet gevraagd.

### 17.104 Fout hersteld: de Overzicht-hero had 50/50 moeten blijven, niet 5/7 (23 augustus 2026)

17.99 zette Google's hero om naar dezelfde 5/7-donut/kaart-indeling die Meta/LinkedIn al hadden, met
Account Health los erboven -- op eigen initiatief, zonder de eigenaar eerst het eindresultaat te laten
zien. Dat was fout: de gewenste layout is de oorspronkelijke Google-opzet, Account Health 50/50 naast
de wereldkaart, voor alle drie de kanalen. De eigenaar zag dit pas live en moest het expliciet
terugvragen.

Hersteld via git-geschiedenis (niet uit het geheugen gereconstrueerd): `git show` op de 17.99-commit
liet de exacte oude structuur zien. Google's hero terug naar zijn 2-koloms opbouw (Health/Pacing/
CampaignTypeSplit/CPA-lijn | kaart/ranglijst/maandstaven, `xl:grid-cols-2`), `ChannelViewHeader` blijft
staan (daar was geen bezwaar tegen). Meta/LinkedIn omgezet naar dezelfde 50/50-indeling (Health+donut
| kaart+ranglijst) i.p.v. hun standalone Health-kaart boven een 5/7-hero -- de eerste keer dat Meta/
LinkedIn's hero op dit punt Google's ontwerp overneemt in plaats van andersom.

**De les.** Bij een layout-beslissing met een concreet visueel eindbeeld (niet alleen "structuur
gelijktrekken" maar een specifieke verhouding/indeling) een screenshot van het resultaat laten zien
vóór het als afgerond te melden, in plaats van er alleen over te schrijven. §17.99 beschreef de
5/7-keuze uitgebreid maar liet nooit een render zien waarin de eigenaar "nee, dit niet" kon zeggen
vóór het al op main stond.

Geverifieerd op de live demo: alle drie kanalen tonen nu Account Health 50/50 naast de wereldkaart.
`tsc` 0 fouten, `node scripts/run-tests.mjs` 316/316, `npx next build` compileert schoon.

### 17.105 Twee echte bugs na de 50/50-restauratie: labeloverlap en scheve kolomhoogtes (23 augustus 2026)

De eigenaar stuurde vier screenshots: een uitvergrote Account Health-kaart met tekst die over elkaar
heen stond ("Efficiency" botste met "WAARUIT DE SCORE BESTAAT"), en drie paginabrede screenshots van
Meta/LinkedIn/Google Overzicht met opvallend veel lege witruimte onderin de linkerkolom.

**Labeloverlap.** `HealthRadar`'s SVG tekende zijn aslabels met `overflow-visible` buiten de eigen
`viewBox`. Dat werkt zolang de kaart breed genoeg is, maar `overflow-visible` reserveert geen
layoutruimte in het DOM-boxmodel -- naburige flex-kinderen schuiven niet opzij voor content die buiten
de SVG's eigen box rendert. Bij de smallere 50/50-kaart (na 17.104) landde de "Waaruit de score
bestaat"-kolom soms recht over de labels heen. Root cause gevonden door de DOM-ancestor-keten na te
lopen in Playwright, niet door te gokken vanaf het screenshot. Fix: de `viewBox` en `max-width` zelf
groot genoeg maken om de labels te bevatten, i.p.v. op overflow te vertrouwen dat siblings wegschuiven.

**Scheve kolomhoogtes.** Meta en vooral LinkedIn's linkerkolom (Health + leverings-donut) was veel
korter dan de wereldkaart rechts -- bij LinkedIn extra scheef, want de leverings-donut toont daar niets
(geen leveringsdimensies in die databron). `GeoRanglijstCard` verhuisd naar de linkerkolom (kaart
alleen nog rechts) om de hoogtes te balanceren; Google bleef ongewijzigd, was al in balans.

Geverifieerd op de live demo bij dezelfde breedte als de screenshots. `tsc` 0 fouten,
`node scripts/run-tests.mjs` 316/316, `npx next build` compileert schoon.

### 17.106 Responsiviteitscontrole: negen niet-wrappende rijen die pagina's breder maakten dan het scherm (23 augustus 2026)

De eigenaar vroeg expliciet naar responsiviteit over het hele bereik: uitgezoomd, klein/groot scherm,
telefoon/tablet. Aanpak: een geautomatiseerd Playwright-script dat `document.documentElement.scrollWidth`
tegen `clientWidth` legt op 8 breedtes (375px telefoon t/m 2560px ultrawide), over alle 3 kanalen x 3
subtabs. `scrollWidth` op het documentElement is het betrouwbare signaal voor echte pagina-overloop --
een losse `getBoundingClientRect()` per element geeft valse positieven voor content die keurig binnen
een eigen `overflow-x-auto`-strip staat maar buiten beeld gescrold is; dat onderscheid moest expliciet
gemaakt worden nadat een eerste run het "week-strip"-component onterecht aanwees.

**Het patroon.** Negen plekken hadden een `flex items-center justify-between` (of vergelijkbaar) rijtje
zonder `flex-wrap`, met aan de ene kant een titel/tekstblok en aan de andere een knoppengroep of
tabblad-rij. Bij weinig ruimte kon de browser i.p.v. wrappen ook het titel-tekstblok tot bijna nul
breed knijpen -- alleen zichtbaar als de titel is afgekapt, niet als pagina-overloop, tenzij het
tekstblok een `min-w-0` mist die het juist tot knijpen dwingt terwijl de knoppengroep `shrink-0` blijft.
Fix overal hetzelfde recept: `flex-wrap` op de rij, `min-w-0` op het tekstblok, en waar de knoppengroep
zelf te breed kan worden ook `overflow-x-auto max-w-full` daarop.

Getroffen: `performance-chart.tsx`, `fair-weeks-overview.tsx`, `monthly-overview.tsx`,
`search-terms-table.tsx`, `campaign-table.tsx`, `forecast-table.tsx` (maandelijkse-uitsplitsing-header).
`creative-deep-dive.tsx` kreeg in plaats daarvan `overflow-x-auto` op de fatigue-rijen zelf (vaste
kolombreedtes lenen zich niet voor wrappen, wel voor scrollen -- hetzelfde patroon als de bestaande
week-strip). `budget-scenario.tsx` en `channel-budget-scenario.tsx` (de twee losse implementaties van
de budget-scenario-presets, Google resp. Meta/LinkedIn) kregen `flex-wrap` op hun zes-knoppen-rij.

**De gedeelde root cause.** `components/ui/sectie.tsx` -- de sectiekop die elke pagina gebruikt -- had
hetzelfde euvel: bij een brede `actie`-prop (bv. Google's vier `CampagneTypeTabs`-knoppen op de
Scorecard-sectie) werd de titel/bijschrift-kolom tot 0 geknepen i.p.v. dat de actie naar een eigen regel
brak. Dit was de laatste en grootste boosdoener (53px overloop op Google/Campagnes bij 375px) en gaf,
eenmaal gefixed, meteen ook de andere pagina's die dezelfde `Sectie` gebruiken minder overloop.

**Resultaat.** Voor de fix: overloop op vrijwel elke telefoonbreedte-pagina, oplopend tot 227px op de
ergste. Na de fix: alle tablet/laptop/wide/ultrawide-breedtes volledig schoon; op telefoonbreedte (375px)
resteert een universele ~5px overloop op nagenoeg elke pagina, deels herleid tot subpixel-overloop in
KPI-kaarten (bv. "€372.510" dat 127px nodig heeft in een 123px-brede cel) -- cosmetisch verwaarloosbaar
(geen zichtbare scrollbalk, geen functionele impact), waarschijnlijk al aanwezig vóór deze sessie, hier
niet verder achtervolgd.

Geverifieerd: volledige 8-breedtes x 3-kanalen x 3-subtabs sweep na elke fix herhaald, laatste run toont
alleen nog de ~5px-baseline. `tsc` 0 fouten, `node scripts/run-tests.mjs` 316/316,
`npx next build` compileert schoon. `view-dekking` staat rood, maar dat is de al langer bekende,
niet aan deze sessie gerelateerde drift tussen `*_legacy`-tabellen en de `fact_core`-views voor
meta/linkedin (zie eerdere sessienotities).

### 17.107 Twee Google-only plekken gevonden, bewust niet blind gefixed: Portfolio en Vandaag (23 augustus 2026)

Vervolgaudit op schermen die deze sessie nog niet bekeken waren (Vandaag, Decision Terminal, Code Rood,
Insights, Settings, Portfolio). Twee echte gaten gevonden, dezelfde familie als de eerdere DGM/
client-reports-bugs: cijfers die alleen Google Ads meetellen terwijl een klant ook Meta/LinkedIn kan
draaien.

**1. `components/portfolio/portfolio-scoreboard.tsx`.** De YTD/YoY-cijfers per klant komen uitsluitend
uit `/api/google-ads/overview` (een LIVE call naar de Google Ads API, geen databasequery). Meta- of
LinkedIn-omzet van dezelfde klant telt niet mee in de portfoliobreedte totalen, sortering of ROAS/CPA --
exact het patroon dat in `client-reports/route.ts` al gefixed is met `laadBeschikbareKanalen` +
`monthlyFromDaily`/`blendMonthly`.

**2. `lib/feed/use-today-feed.ts`.** De operationele signalen op de Vandaag-cockpit ("Data ophalen
mislukt", "Conversies fors onder vorig jaar") komen ook alleen uit `/api/google-ads/overview`. Er bestaat
geen Meta/LinkedIn-equivalent, dus een sync-storing of omzetinstorting bij een Meta/LinkedIn-klant
verschijnt nooit op het triagescherm dat daar juist voor bedoeld is.

**Waarom niet meteen gefixed, zoals de eerdere gevallen wel gebeurde.** Twee redenen, allebei net iets
anders dan bij client-reports:

- `lib/kanalen/beschikbaar.ts` documenteert zijn eigen meting: van de 71 accounts in de database draaien
  62 Google-only, 8 hebben nog helemaal geen data, en precies 1 -- de demo -- draait op alle drie. Er
  bestaat op dit moment dus geen enkele ECHTE (niet-demo) klant die dit gat concreet raakt: elke klant
  komt sowieso alleen via de Google Ads MCC-koppeling het klantenregister binnen (`testGoogle()` in
  `/settings` is de enige plek die `saveApiClients()` aanroept), dus "een Meta-only klant zonder Google"
  kan vandaag niet eens ontstaan. Dat maakt dit een reëel maar op dit moment sluimerend gat, niet een
  bug die nu ergens fout rekent.
- De demo-klant (de enige met alle drie de kanalen) draait Portfolio/Vandaag via een apart, met de hand
  gebouwd mockpad (`buildGreentechClientData` in `lib/demo/greentech-mock.ts`) dat zelf geen aparte Meta/
  LinkedIn-componenten modelleert. Een fix hier zou dus geen enkel zichtbaar verschil in de demo geven om
  tegen te verifiëren -- en cijfers die klanten geld voorspiegelen zonder een render te kunnen laten zien
  waarin ze kloppen, is precies de fout die §17.104 al kostte. Beter eerlijk melden dan blind wijzigen.

**Aanpak wanneer dit wél relevant wordt** (een echte klant met meerdere kanalen, of de demo-mock
uitgebreid met een eigen Meta/LinkedIn-tak): Portfolio's `ApiMonthlyData`-vorm (`month` als 1-12,
camelCase velden) is niet hetzelfde shape als `MonthlyChannelRow` (`month` als "YYYY-MM", snake_case) dat
`monthlyFromDaily`/`blendMonthly` verwachten -- geen drop-in, wel hetzelfde principe: per klant
`laadBeschikbareKanalen` opvragen, Meta/LinkedIn-dagcijfers ophalen voor dezelfde periode, optellen per
maand en de ratio's herberekenen uit de opgetelde tellers. Voor Vandaag: geen bestaand live-overview-
endpoint voor Meta/LinkedIn om op te varen; zou een nieuwe, DB-gebaseerde signaalbron moeten worden.

### 17.108 SOP/analyse-engine geaudit: drie echte bugs gevonden en gefixed (23 augustus 2026)

Vervolgvraag: "moeten we nog logica bouwen/tweaken/optimaliseren voor dashboarding/deep dive/SOPs?" Eerst
gecontroleerd of er nog fouten in zitten voordat aan "optimaliseren" te beginnen. Vier parallelle audits op
`lib/analysis/` (funnel-facts, cross-channel-synthese, hypothese-gating/betrouwbaarheid, SOP-triggers +
forecast/budget-scenario-rekenlogica) -- de eerste twee kwamen schoon terug (spend-weighted, uit ruwe
tellers herberekend, division-by-zero overal afgevangen), de laatste twee vonden elk één tot twee echte
bugs.

**1. `action-gating.ts` regel 4 -- collaterale downgrade.** Bij een budget-omhoog/omlaag-tegenstrijdigheid
op dezelfde entiteit werd niet alleen de conflicterende aanbevelingen naar `investigate_first` gezet, maar
de HELE groep aanbevelingen op die entiteit -- ook een derde, ongerelateerde `direct_action`-aanbeveling
(bv. "pauzeer deze advertentie") die niets met budgetrichting te maken heeft. De loop liep over `group` in
plaats van over alleen de twee aanbevelingen die de tegenstrijdigheid zelf vormen. Gefixed door de
downgrade te beperken tot de aanbevelingen die zelf aan het "verhoog/verlaag budget"- resp. "verhoog/
verlaag ROAS"-patroon voldoen. Regressietest toegevoegd in `__action_gating_test.ts` met precies dit
3-aanbevelingen-scenario.

**2. `cross-channel-synthesis.ts` -- valse versheid.** De query naar de laatst opgeslagen
`cross_channel_v1`-signalenrij heeft geen datumfilter (pakt de meest recente, kan van een eerdere cyclus
zijn) en gaf die tekst zonder datum of versheidswaarschuwing door aan de LLM-prompt, met een kop die
letterlijk "(dezelfde cyclus)" beweerde. Het zusterbestand `cross-channel-context.ts` doet dit voor exact
dezelfde tabel/sectie wél goed (expliciete datum + waarschuwing in de prompttekst) -- hier was het gemist.
Gefixed: `analysis_date` mee opgehaald en doorgegeven aan `buildSynthesisPrompt`, die nu bij een bekende
datum "laatst gedraaid: X -- kan van een eerdere cyclus zijn" in de kop zet, en zonder datum een neutrale
kop houdt (geen gegokte tekst). Regressietest toegevoegd.

**3. Forecast/budget-scenario -- twee rekenbugs.**
- `forecast-table.tsx` (`ForecastSummaryTiles`): bij ROAS/CPA als primaire metriek somde de "vs. doel"-rij
  twaalf losse MAANDRATIO's op i.p.v. het doel te tonen -- een getal tot ~12x te hoog, en de rij erboven
  ("Gerealiseerd + prognose") toonde bij diezelfde metrieken juist het DOEL, dus omgekeerd gelabeld. Beide
  rijen nu consistent: rij 1 altijd `kpiAdjusted` (het echte geprojecteerde jaarcijfer, ook voor ROAS/CPA al
  correct berekend via `calcKpi` op de jaartotalen, niet gemiddeld per maand), rij 2 het doel bij een
  ratio-metriek. Numeriek geverifieerd met een synthetisch ROAS-scenario (`computeForecast` rechtstreeks
  aangeroepen): oude rij 2 gaf 54,00 i.p.v. het echte doel van 4,5 -- twaalf keer te hoog. **Eerlijkheid
  over impact:** met de huidige `actieveMetrics()`-volgorde (`conversions, revenue, roas, cpa`) en de manier
  waarop een ROAS/CPA-doel wiskundig wordt AFGELEID uit het conversies/omzet-doel, kan `primaryId` in de
  praktijk nooit op "roas" of "cpa" uitkomen zolang er ook maar een spoor conversies/omzet-historie is --
  dit pad is vandaag dus niet bereikbaar via de UI. De fix kost niets (geen gedragswijziging op het wél
  bereikbare pad, bevestigd via de volledige testsuite en een live render) en maakt de formule alvast
  correct voor het moment dat dat verandert.
- `budget-scenario.tsx`: `currentMonthlySpend` rekende bij een ingesteld jaardoel met `annualTarget / 12`,
  terwijl de rest van de kaart (`currentAnnualSpend/Conv/Rev`) op de PROJECTIE draait
  (`adjustedAnnual`) -- met een eigen comment die dat expliciet als doel stelde ("ALL on annual projected
  basis for consistency"). Bij een account dat achter- of voorloopt op zijn doel (heel gewoon, zie
  `computeBudgetRecommendation`'s `behindTarget`) schaalde het scenario dan vanaf een maandbedrag dat niet
  bij de rest van de berekening hoorde, en klopte `newAnnualSpend` niet meer intern. Gefixed door
  `currentMonthlySpend` altijd van `currentAnnualSpend / 12` af te leiden, dezelfde basis als de rest van
  de kaart -- dit was wél bereikbaar (elk account met een jaardoel dat niet exact op schema ligt) en is nu
  consistent.

Geverifieerd: `tsc` 0 fouten, `node scripts/run-tests.mjs` 316/316 (inclusief twee nieuwe regressietests),
`npx next build` compileert schoon, beide UI-fixes bevestigd via een live render op de demo (geen crash,
geen NaN, sane waarden). `view-dekking` staat rood, de al bekende, niet aan deze wijzigingen gerelateerde
meta/linkedin-drift.

### 17.109 STEP_TIER per cadans i.p.v. alleen per stapnummer (23 augustus 2026)

Vraag: welk LLM-model is kosten-efficient per stap, voor weekly/biweekly/monthly. Eerst de echte
`llm_usage`-tabel bekeken (410 rijen, 18 juli-19 augustus): 42% van de bekende kosten komt van 28 calls op
één stap, monthly-stap 13 ("Hypotheses & Sprintplanning", de `reasoning`-laag/Grok 4.6) -- terwijl die stap
zelf op `maxTokens: 8192` staat maar gemiddeld 11.009 completion-tokens meet. Dat kan alleen als Grok's
onzichtbare redeneertokens meetellen in de facturering buiten het zichtbare maxTokens-plafond om -- exact
hetzelfde patroon als de al opgeloste Claude-bug (17.26/17.28), maar de `reasoning`-laag heeft nooit een
`reasoningMaxTokens`-cap gekregen zoals `narrative`/`strategic` dat wel hebben. Niet in deze ronde gefixed
(zie hieronder waarom), wel hier gedocumenteerd zodat het niet zoekraakt.

Bij het uitzoeken van weekly/biweekly's structuur (om per stap een model te kunnen kiezen) bleek
`STEP_TIER` een bug te bevatten die onafhankelijk van modelkeuze stond: de sleutel was puur het stapnummer
(`Record<number, Tier>`), zonder de cadans. Weekly's stap 2 ("Findings Extractie") en monthly's stap 2
zijn totaal verschillende stappen die toevallig hetzelfde nummer dragen; biweekly's stap 6 ("Aanbevelingen
& Taken") botst zo met monthly's stap 6 ("Product Performance"). Een override voor de een zou de ander
ongemerkt meenemen. Gefixed: `STEP_TIER` is nu `Record<string, Tier>` met sleutel `"<sopType>-step-<n>"`
(dezelfde vorm als `stepLabel` in `helpers.ts`), en `resolveTier`'s regex haalt beide delen uit het label.
Leeg = geen gedragswijziging, exact zoals daarvoor.

**Scope bewust beperkt.** De vraag "moet ook de hoofdanalyse van weekly/biweekly opgeknipt worden in
onderwerp-stappen, zoals monthly?" kwam expliciet langs. Daar níét aan begonnen: dat raakt de precieze
inhoud van elke stap-instructie per kanaal en hoe checkpoints/`extractStructuredData` op elkaar voortbouwen
-- iets wat ik niet grondig genoeg ken en, met OpenRouter's 401 in deze sandbox, ook niet live kan
verifiëren. Beter de kleinere, wél geverifieerde fix leveren dan een grote herstructurering blind wagen.

Regressietest toegevoegd in `__llm_router_test.ts` die het exacte botsingsscenario (weekly-stap-2 vs
monthly-stap-2, biweekly-stap-6 vs monthly-stap-6) afdekt. Geen enkele bestaande `STEP_TIER`-override was
gezet (stond leeg), dus geen gedragswijziging voor productie. `tsc` 0 fouten,
`node scripts/run-tests.mjs` 316/316.

### 17.110 Weekly en biweekly opgesplitst in losse stap-calls, net als monthly (23 augustus 2026)

Vervolg op 17.109: die fix maakte per-cadans routering mogelijk, maar weekly/biweekly's HOOFDANALYSE was
zelf nog altijd één grote call per kanaal (`runAnalysis`, label `"<sopType>-full"`) -- drie resp. vier
onderwerpen in dezelfde prompt, dus zonder een individueel stapnummer om op te routeren. Eerst grondig de
echte stap-instructies gelezen (niet alleen de namen) om zeker te weten wat er precies opgeknipt wordt,
inclusief de expliciete ketening tussen stappen (biweekly's "conclusie stap 1", "conclusies stap 1+2",
etc. -- geen losse onderwerpen maar een bewuste keten).

**Wat er is gebouwd.** `lib/prompts/sop-prompts.ts`: `buildWeeklyPrompt`/`buildBiWeeklyPrompt` zijn nu
alleen nog de gedeelde preambule (doelen/benchmarks/urgentieniveaus, en bij biweekly ook de
maandanalyse-context + "verwijs in elke stap terug"-instructie); de losse onderwerpen zijn nieuwe
`buildWeeklyStep1/2/3Prompt` en `buildBiWeeklyStep1/2/3/4Prompt`-functies, elk met de volledige preambule
plus alleen de instructietekst van die ene stap. De twee bestaande tests die de gedeelde gronding/drempels uit
`buildWeeklyPrompt`/`buildBiWeeklyPrompt` lazen (`__shared_grounding_test.ts`, `__thresholds_test.ts`)
bleven ongewijzigd werken, want die tekst zit in de preambule.

`app/api/analysis/weekly/route.ts` en `biweekly/route.ts`: alle 6 kanaalfuncties (weekly x3, biweekly x3)
draaien nu 3 resp. 4 sequentiële `runStep`-calls i.p.v. 1 `runAnalysis`-call. Elke stap krijgt de VOLLEDIGE
gedeelde context (targets/reliability/enrichment) plus de output van alle voorgaande stappen als "Conclusie
stap N" -- niet selectief geknipt, om niets te missen wat de ongesplitste versie ook altijd zag. De
afsluitende synthese (weekly's "Weekoverzicht", biweekly's "Eindconclusie") is gebundeld in de LAATSTE
stap-call i.p.v. een aparte call: die had toch alle voorgaande stappen nodig.

**De twee dingen die dit had kunnen breken, en hoe ze zijn afgevangen.**

1. *Stilzwijgende modelwissel.* `runStep()` routeert standaard via `callRouted` (de heavy-tier/Gemini-
   keten) tenzij je een `layer` meegeeft. `runAnalysis()` (de oude, ongesplitste call) gebruikte al
   `callLayer("narrative", ...)` = Claude Sonnet 5. Zonder ingrijpen was elke nieuwe stap dus stilzwijgend
   van Claude naar Gemini overgestapt -- een modelwissel die niemand heeft gevraagd, en precies het risico
   dat bij de eerdere kostenanalyse al naar boven kwam. Opgelost: `runStep()` kreeg een nieuwe optionele
   `layer`-parameter; elke weekly/biweekly-stap geeft nu expliciet `layer: "narrative"` mee. Bijkomend
   effect, ook gecheckt: `maxTokens` moest voor de narrative-laag omhoog naar 16000 (zelfde marge als
   `runAnalysis` altijd al gebruikte) omdat Claude's reasoning-tokenbudget van de laag anders te weinig
   ruimte overlaat voor de zichtbare tekst -- exact het al eerder gedocumenteerde risico (17.26/17.28).
2. *Verdwenen "is deze cyclus klaar"-signaal.* `runAnalysis()` sloeg zijn hele output op onder
   `section: "full"`. Twee echte consumenten lezen die rij: `cross-channel-synthesis-lite.ts` (puur als
   bestaanscheck, geen inhoud) en `app/api/analysis/pdf/route.ts` (dat weekly/biweekly-PDF's ondersteunt,
   niet alleen monthly). `runStep()` slaat elke stap apart op onder `section: stepName`, dus zonder
   ingrijpen zou er nooit meer een `"full"`-rij ontstaan en zouden beide consumenten weekly/biweekly als
   "nooit afgerond" resp. "geen PDF beschikbaar" zien. Opgelost: een nieuwe `saveFullOutputMarker()`-helper
   in elk route-bestand schrijft, ná het samenvoegen van de stap-outputs, ALSNOG een `section: "full"`-rij
   met de gecombineerde narrative -- exact de vorm die beide consumenten al verwachtten.

**Bijvangst.** Elke stap wordt nu apart gelogd in `llm_usage` (via `runStep`'s bestaande `recordUsage`,
mits `runKey` is meegegeven -- nu overal gezet op `jobId`). `runAnalysis()` deed dat nooit: de Claude-
kosten van weekly/biweekly's hoofdanalyse waren volledig onzichtbaar in de kostenregistratie (zie de
eerdere kostenanalyse in dit gesprek, waar geen enkele Claude-rij in `llm_usage` te vinden was). Dat gat is
nu automatisch gedicht, als bijproduct van de opsplitsing, niet als los project.

**Wat hierna wél specifiek te kiezen is.** Met deze opsplitsing is elke stap nu een eigen, apart
gelabeld `"<sopType>-step-<n>"`-aanroep. Om een individuele stap goedkoper te maken (bv. de eenvoudigere
data-stappen naar Gemini i.p.v. Claude) is een kleine, gerichte wijziging: die ene `runStep`-aanroep zijn
`layer`-parameter weglaten (dan valt hij terug op `callRouted`'s STEP_TIER, per 17.109 al cadans-bewust)
of expliciet een andere laag meegeven. Bewust nog niet gedaan in deze ronde -- dat is een aparte,
inhoudelijke afweging per stap, geen architectuurwijziging.

**Verificatie.** Elke stap-tekst is exact overgenomen uit de bestaande prompts, alleen herverdeeld over
functies -- geen inhoudelijke herschrijving. Alle downstream-consumenten van `sop_analysis_output`
(`section="full"`) opgespoord en gecheckt: `cross-channel-synthesis-lite.ts` en `pdf/route.ts` lezen
weekly/biweekly-rijen (nu afgedekt door `saveFullOutputMarker`), `monthly-hypotheses/route.ts` en
biweekly's eigen "vorige maandanalyse"-lookup lezen uitsluitend `*_monthly`-sopTypes (ongemoeid). `tsc`
0 fouten, `node scripts/run-tests.mjs` 316/316. Geen live LLM-verificatie mogelijk (OpenRouter 401 in deze
sandbox, al eerder vastgesteld) -- dat blijft de ene, niet af te dekken restrisico van deze wijziging.

### 17.111 Weekly/biweekly data-stappen van Claude naar Gemini 3.7 Flash (23 augustus 2026)

De eigenaar vond de kosten hoog en vroeg welk model waar hoort. Eerst gemeten in de echte
`llm_usage`-tabel (410 rijen, 18 juli-19 augustus, 12 klanten) in plaats van geschat.

**Wat de meting liet zien.**

| | calls | kosten | per call |
|---|---|---|---|
| Gemini 3.7 Flash | 306 (75%) | EUR 2,70 (52%) | EUR 0,0088 |
| Grok 4.6 (monthly stap 13) | 28 (7%) | EUR 2,21 (42%) | EUR 0,079 |
| Gemini 2.5 Flash | 38 | EUR 0,33 | |
| Claude Sonnet 5 | **0 rijen** | **niet gelogd** | |

Gemini 3.7 Flash was dus NIET de kostenpost -- driekwart van de calls voor iets meer dan de helft
van de kosten, negen keer goedkoper per call dan Grok. De echte bevinding zit in de laatste regel:
Claude stond met nul rijen in de kostenregistratie, terwijl weekly en biweekly er volledig op
draaiden. `runAnalysis()` gaf nooit een `runKey` mee, dus `recordUsage()` sloeg nooit aan.

**Waarom dat zoveel uitmaakt.** Per `lib/scheduler/sop-cadence.ts` draait weekly elke 7 dagen en
biweekly elke 14: samen ~78 runs per jaar per klant per kanaal, tegen monthly's ~12. Dat is 6,5x het
runvolume van de maandanalyse, op een model met 5,3x de uitvoerprijs van Gemini 3.7 Flash
($10 vs $1,88 per 1M) -- en het stond in geen enkel overzicht. De gemeten EUR 5,24 was in de praktijk
alleen de maandanalyses.

**De wijziging.** Dankzij de opsplitsing van 17.110 is elke stap nu apart routeerbaar. Weekly's
stappen 1-2 en biweekly's stappen 1-3 (signaleringswerk: tabellen lezen, afwijkingen benoemen,
bleeders aanwijzen) geven geen expliciete laag meer mee en vallen terug op `callRouted`'s heavy-tier
= Gemini 3.7 Flash. Weekly's stap 3 (Weekoverzicht) en biweekly's stap 4 (Eindconclusie met
maandprognose, directe acties, sprintplanning en twee hypotheses) HOUDEN `layer: "narrative"`
(Claude Sonnet 5): dat is formuleerwerk waar nuance telt. 15 stappen verplaatst, 6 behouden.

**Waarom dit geen kwaliteitsgok is.** Monthly's twaalf analysestappen draaien al op Gemini 3.7 Flash
en over die kwaliteit was de eigenaar expliciet tevreden. Weekly's stappen zijn inhoudelijk lichter
(afwijkingen over 14 dagen) dan wat dat model in monthly al doet (volledige deep-dive met causale
ketens, seizoenscorrectie, significantietoetsing). Geen sprong naar iets onbewezen, wel gelijktrekken
met wat aantoonbaar werkt.

**Bewust NIET gewijzigd, met reden.**
- *Monthly stap 13 (Grok 4.6 -> Gemini)* zou 71% op die stap besparen (EUR 2,21 -> EUR 0,64) en is de
  grootste enkele post. Toch niet gedaan: dit is de hypothese- en sprintplanningsynthese, de output
  waar het bureau zijn acties op baseert. Dat is precies de plek waar goedkoop zich terugbetaalt in
  slechtere adviezen.
- *Monthly stap 1-12 -> Flash-Lite* zou 77% op dat blok besparen. Ook niet gedaan: het zijn geen
  mechanische stappen. Stap 1 doet causale ketenredenering plus seizoenscorrectie plus
  significantietoetsing; stap 5 beslist welke zoektermen veilig uit te sluiten zijn, en die output
  gaat rechtstreeks naar `action-gating.ts` dat het als `direct_action` kan markeren. Fout oordeel
  daar sluit een converterende term uit.

**Een claim die ik moest intrekken.** Ik stelde eerst dat prompt-caching de grootste besparing was:
5,2M prompt-tokens met 0,1% cachehit, en `CACHED_INPUT_FACTOR` (0,25) staat al in de code. Nagemeten
klopt de premisse niet. De stabiele prefix van een maandstap-prompt is 1.713 tokens (44% van de
systemprompt), maar een gemiddelde call is 12.679 tokens en de zware zoektermstappen 41.000 -- die
massa zit in de `userMessage` met datatabellen, uniek per klant en per run. Zelfs bij perfecte caching
raak je ~13% van de invoer, en invoer is maar EUR 1,17 van de EUR 2,70 op Gemini. Enkele dubbeltjes,
geen structurele post. Uitvoer is met 63% van de kosten de dure kant, niet invoer.

**Nog open.** Monthly stap 13 meet gemiddeld 11.009 uitvoertokens tegen een `maxTokens` van 8.192 --
Grok's onzichtbare redeneertokens worden dus bovenop het zichtbare antwoord gefactureerd, ongelimiteerd.
De `narrative`- en `strategic`-lagen hebben daarvoor al een `reasoningMaxTokens`-cap; de
`reasoning`-laag niet. Niet in deze ronde gefixed omdat `__llm_router_test.ts` expliciet vastlegt dat
Grok-compatibiliteit met dat veld nog niet bevestigd is -- en een niet-ondersteund veld laat de call
falen, waarna de fallback stilzwijgend naar Gemini gaat: precies de modelwissel op stap 13 die hierboven
bewust is afgewezen. Eerst bevestigen dat OpenRouter `reasoning.max_tokens` voor x-ai/grok-4.6
doorgeeft, dan pas aanzetten.

`tsc` 0 fouten, `node scripts/run-tests.mjs` 316/316, `npx next build` compileert schoon. Geen live
LLM-verificatie mogelijk (OpenRouter 401 in deze sandbox) -- het effect op de output is dus beredeneerd
op basis van wat hetzelfde model in monthly al produceert, niet A/B-getest op eigen data.

### 17.112 Drie terugmeldingen: uitzoomen, witruimte (eigen fout) en de geblokkeerde SOP-knop (23 augustus 2026)

Drie losse meldingen van de eigenaar, elk apart nagemeten in de browser i.p.v. beredeneerd.

**1. Uitzoomen brak de verhoudingen.** `<main>` had geen maximumbreedte: `flex-1 p-6`, en dus rekte de
inhoud oneindig mee met het venster. Gemeten bij een effectieve viewport van 3840px (wat uitzoomen
feitelijk doet): main werd 3552px breed, KPI-kaarten 2864px, tekstregels onleesbaar lang. De eerdere
responsiviteitsronde (17.106) keek uitsluitend naar horizontale OVERLOOP en die was overal nul -- een
te breed uitgerekte layout is geen overloop, dus die controle kon dit per definitie niet zien.
Gefixt met `mx-auto w-full max-w-[1920px]`. Gemeten na de fix: 1440px -> 1152, 1920px -> 1632 (beide
onder de grens, dus onveranderd), 2560px -> 1920, 3840px -> 1920 met groeiende marge. Nul overloop op
alle breedtes.

**2. Witruimte bij Meta/LinkedIn -- een correctie op mezelf.** In 17.105 is `GeoRanglijstCard` naar de
LINKERkolom verhuisd met als reden "de kaart is intrinsiek hoger dan Health+donut samen". Die aanname
is nu nagemeten en klopt niet: de kaart is 415px, Account Health 480px (Meta) resp. 596px (LinkedIn).
Links was dus al de hoogste kolom en de verhuizing maakte het aantoonbaar erger:

| | rechterkolom ongebruikt vóór | na |
|---|---|---|
| Meta | 1012px van 1427px (71%) | 55px |
| LinkedIn | 669px van 1084px (62%) | 306px |

Ranglijst terug naar rechts, onder de kaart. LinkedIn houdt 306px over: daar rendert BreakdownDonuts
niets (geen leveringsdimensie), dus er zijn maar drie kaarten om over twee kolommen te verdelen. Minder
dan de helft van wat het was, maar niet nul -- en dat is met deze drie kaarten niet verder op te lossen.

**De les, en het is dezelfde als 17.104.** Kolomhoogtes hoor je in de browser na te rekenen, niet af te
leiden uit "wat intrinsiek hoger voelt". Een wereldkaart-SVG oogt groot maar is in deze kaart 415px. Ik
heb in 17.105 een layoutbeslissing genomen op een gevoel over relatieve hoogtes en die als opgelost
gemeld; de eigenaar zag vervolgens live dat het gat er nog stond. Meten kost hier één script.

**3. De handmatige SOP-knop was dood.** `sops_enabled` (migratie 072) is de licentie-dekkingsvlag voor
AUTOMATISCHE SOP's -- de kop van `lib/tenancy/sop-dekking.ts` zegt het expliciet: bij overschrijding is
de oplossing "upgraden, dekking bijkopen, of SOP's uitzetten voor de accounts die niet meer passen".
Maar de check stond in de POST-handler van de analyse-routes, en die bedient OOK de handmatige knop uit
`sop-trigger-buttons.tsx`. Gemeten in de database: **66 van de 74 accounts staan op `false`**, precies
wat de "SOP's uitzetten"-actie in de dekkingsbanner doet. Voor vrijwel elke echte klant gaf de knop dus
een 403, terwijl de eigenaar in de testfase juist alles met de hand wil kunnen triggeren.

Gescheiden: de cron (`app/api/cron/trigger-sops`) stuurt nu `automatisch: true` mee, en alleen dan
geldt de dekkingsgate. Zonder die vlag -- dus vanuit de UI-knop -- draait de analyse altijd. Vier
routes aangepast (weekly, biweekly, monthly, monthly-decision).

Terzijde, ter geruststelling: er draait sowieso geen SOP-cron. `vercel.json` bevat alleen
`/api/sync/cron` (dagelijkse datasync, destijds om 05:00; sinds 8 december 2026 om 08:15 UTC); `/api/cron/trigger-sops` bestaat als endpoint maar
heeft geen schema.

**Openstaand, bewust niet zelf beslist.** De eigenaar meldde ook dat Meta bij Prognose "de
Google-tabel" mist. Dat is geen regressie maar een expliciete keuze uit `58ee31a`: *"de vorm is bewust
een grafiek en geen Verwacht/Prognose/Ratio-tabel: die tabel toetst aan een jaardoel, en dat bestaat
voor Meta/LinkedIn niet (geen meerjarige historie)"*. Google HEEFT de tabel nog wel (nagemeten: de
sectie "Maandelijkse uitsplitsing" rendert). Het omkeren van een gedocumenteerde beslissing met een
echte databeperking eronder is teruggelegd bij de eigenaar, met de vraag welke variant hij wil.

`tsc` 0 fouten, `node scripts/run-tests.mjs` 316/316, `npx next build` compileert schoon. Alle drie de
fixes zijn live nagemeten op de demo, niet alleen beredeneerd.

### 17.113 Vier terugmeldingen: demo-blokkade op de SOP-knop, LinkedIn's lege donut, zoomgrens bijgesteld (23 augustus 2026)

**1. De SOP-knop was nog steeds dood -- een TWEEDE oorzaak, niet dezelfde als 17.112.** Daar is de
`sops_enabled`-dekkingsgate gescheiden van handmatig triggeren, en dat was een echte bug. Maar de
eigenaar meldde terecht dat de knop nog altijd niet werkte. Deze keer de knop daadwerkelijk ingedrukt
in de browser i.p.v. de code beredeneerd, en toen kwam de tweede blokkade boven:
`sop-trigger-buttons.tsx` zet `disabled={anyRunning || demoModus}` op de demo-klant, met
`if (demoModus) return;` als extra afvang in de handler. Reden in de code: een publieke demo-link mag
geen echte, kostende LLM-runs kunnen starten. Volkomen terecht -- alleen is demo-greentech ook de
enige klant met alle drie de kanalen, en dus precies waar de eigenaar op test.

Opgelost met `NEXT_PUBLIC_SOP_HANDMATIG_IN_DEMO=1`: standaard UIT (publieke demo blijft beschermd),
aan te zetten in een preview-/testomgeving. Bewust een env-vlag en geen "sta het toe als je ingelogd
bent": zolang `O1_AUTH_ENFORCED` uit staat is er geen sessie (zie `lib/auth/use-access.ts`), dus
"ingelogd" is vandaag niet van "anonieme bezoeker" te onderscheiden -- die check zou nu iedereen
doorlaten. Gedocumenteerd in `.env.example`.

Geverifieerd door te klikken: de knop is nu actief en vuurt `POST /api/analysis/weekly` af. Het
antwoord is een 500 met `OpenRouter 401: Missing Authentication header` -- de bekende
sandbox-beperking (geen sleutel hier), niet de code.

**De les.** In 17.112 is "de knop werkt weer" gemeld op basis van code lezen: de gate was weg, dus
klaar. Er zat een tweede, onafhankelijke blokkade in een ander bestand. Eén keer klikken had dat
meteen laten zien. Bij een melding "ik kan X niet" hoort X geprobeerd te worden, niet alleen het pad
ernaartoe gelezen.

**2. LinkedIn had helemaal geen donut.** `BREAKDOWN_DIMENSIES` zet LinkedIn's vier dimensies
(functie, senioriteit, industrie, bedrijfsgrootte) allemaal in groep "doelgroep"; de hero vroeg om
groep "levering" en LinkedIn heeft daar nul dimensies, dus rendeerde de component niets. De
"niets tonen zonder data"-afvang deed hier het verkeerde: er IS data, alleen in een andere groep, en
een leeg vlak leest als "dit kanaal heeft geen uitsplitsing". Voor LinkedIn is de doelgroep-
uitsplitsing bovendien HET antwoord op "waar gaat mijn geld heen" -- daar koop je je bereik mee.
Hero toont nu `groep="doelgroep"`.

Dit loste meteen de restwitruimte uit 17.112 op: die 307px was precies het gat van deze lege donut.
Gemeten: links 596+437 = 1033px (0px ongebruikt), rechts 415+472 = 887px (147px). Van 669px via
307px naar 147px.

**3. Zoomgrens van 1920px naar 2560px.** De cap uit 17.112 loste het uitrekken op maar sloeg door de
andere kant uit: op een 1440p-monitor (2560px breed, 2272px na de sidebar) bleef 352px marge over, en
ver uitzoomen maakte de inhoud een smalle strook in het midden. Met 2560px vult zo'n monitor volledig
(gemeten: 2272px, geen marge) en verschijnt de marge pas bij 4K of bij uitzoomen. Blijft een afweging:
bij 25% zoom wordt de inhoud hoe dan ook een eiland, en de enige andere optie is oneindig uitrekken
(kaarten van 2864px). Er is geen instelling die beide uitersten goed doet.

**4. Google's donut heeft geen filters -- dataprobleem, geen UI-probleem.** De eigenaar vroeg om meer
filteropties (kanaalverdeling, campagneverdeling, doelgroep, device). Nagemeten welke Google-
dimensietabellen gevuld zijn: `ads_campaign_monthly` 4.791 rijen en `ads_country_monthly` 251 rijen;
`ads_device_*`, `ads_audience_*`, `ads_network_*` en `ads_schedule_*` zijn leeg. Campagnetype is dus
al wat de donut toont en geo zit al in de wereldkaart ernaast. Device en doelgroep vragen een
sync-uitbreiding, geen UI-wijziging. Kanaalverdeling kan wel op bestaande data. Teruggelegd bij de
eigenaar welke van de twee eerst.

`tsc` 0 fouten, `node scripts/run-tests.mjs` 316/316, `npx next build` compileert schoon. Alle drie de
fixes live nagemeten op de demo.

### 17.114 Container queries, de SOP-blokkade omgedraaid, en waarom "0px onbalans" niet haalbaar bleek (23 augustus 2026)

**1. De echte layoutbug: Account Health keek naar het scherm i.p.v. naar zichzelf.** De eigenaar
noemde een screenshot "verschrikkelijk", en terecht: in de halfbrede hero liepen "Doelstelling" en
"Efficiency 16/20" over elkaar en brak de uitleg om de twee woorden af. Oorzaak: `xl:flex-row` en
`sm:grid-cols-2` zijn VENSTER-breekpunten. Bij een venster van 1500px is `xl` (1280px) waar, dus
zette de kaart cirkel + factoren + anomalieën naast elkaar -- in een kolom van ~598px. De kaart wist
niet dat hij smal stond.

Gefixt met container queries (`@container` + `@2xl`/`@md`/`@lg`), die de KAART meten en niet het
scherm. Tailwind v4 heeft ze ingebouwd en `pacing-monitor.tsx` gebruikte ze al. Resultaat: radar met
vrije labels, "Waaruit de score bestaat" in twee leesbare kolommen met hele zinnen.

Dit is een patroon om op te letten: elke kaart die zowel op volle breedte als in een halfbrede kolom
kan staan, hoort container queries te gebruiken. Viewport-breekpunten liegen daar per definitie.

**2. De SOP-knop: mijn eigen oplossing loste niets op.** In 17.113 is de demo-blokkade opgeheven met
`NEXT_PUBLIC_SOP_HANDMATIG_IN_DEMO=1` -- standaard UIT. Maar zo'n vlag moet je in Vercel zetten en
opnieuw deployen, dus in de preview veranderde er niets en bleef de knop grijs. De eigenaar meldde
voor de derde keer dat hij niet kon triggeren. Een oplossing die je eerst ergens anders moet
configureren lost een blokkade niet op, hij verplaatst hem.

Omgedraaid: handmatig triggeren KAN nu standaard, ook op de demo-klant. `NEXT_PUBLIC_SOP_DEMO_BLOKKADE=1`
zet de bescherming aan zodra de demo publiek bereikbaar wordt. De eigenaar heeft nu geen live
klanten, dus er is voorlopig niemand om tegen te beschermen -- en de server-kant blijft hoe dan ook
gelden (zonder `OPENROUTER_API_KEY` draait er niets).

**3. "Waarom niet hard op 0px onbalans?" -- geprobeerd, en eerlijk: niet gehaald.** De eigenaar
vroeg terecht waarom een restmarge acceptabel zou zijn. Eerste poging: de laatste kaart van elke
kolom de restruimte laten opnemen (`[&>*:last-child]:grow`). Meting: 0px op alle drie de kanalen.
Maar de render liet een leeg vlak van ~350px ZIEN binnen "Conversies per land", tussen de cijfers en
de uitklapknop. De meting was opgelost, het probleem niet -- precies de fout waar de eigenaar op
wees. Teruggedraaid.

Tweede poging, op zijn voorstel ("voeg iets nuttigs toe"): een vierde kaart in de kortere kolom.
Bij Meta werkt dat -- de doelgroep-donut (leeftijd/gender) stond alleen op Campagnes en is op
Overzicht nieuwe informatie naast de leveringsdonut. Bij LinkedIn niet: nagemeten in
`linkedin_demographic_daily` heeft alleen `MEMBER_JOB_FUNCTION` rijen, de andere drie dimensies zijn
nul. Een tweede kaart zou daar niets tonen.

**Waarom exact 0px structureel niet haalbaar is met deze opzet.** Kaarthoogtes hangen af van de data
van de klant: hoeveel landen, hoeveel dimensies met data, hoeveel anomalieën. Elke toevoeging kantelt
bovendien welke kolom de kortste is -- na de Meta-kaart is daar de LINKER kolom 205px korter, waar
het eerst rechts was. Twee onafhankelijke kolommen met inhoud-gestuurde hoogtes komen alleen bij
toeval gelijk uit, en dat toeval verschilt per klant.

De echte opties zijn (a) de hero terugbrengen tot precies twee kaarten (Account Health naast de
wereldkaart, wat de oorspronkelijke wens was) met de rest in een volle-breedte raster eronder, of
(b) een masonry-achtige stroom waarin kaarten opvullen. Beide zijn een herindeling, geen bijstelling.
Teruggelegd bij de eigenaar in plaats van er zelf een derde keer een truc op los te laten.

`tsc` 0 fouten, `node scripts/run-tests.mjs` 316/316. Alle metingen live op de demo.

### 17.115 De hero terug naar twee kaarten, en de onbalans nu echt op nul (23 augustus 2026)

Na 17.114 ("exact 0px is niet haalbaar met deze opzet") koos de eigenaar de herindeling: hero terug
naar twee kaarten, de rest eronder, aanvullen met logische kaarten en flexibele hoogte binnen
proportie. Dat werkt wel, en het is een beter antwoord dan de trucs ervoor.

**Waarom het eerder niet lukte.** De hero bestond uit twee KOLOM-divs met elk 2-4 kaarten. Een
kolom is één rastercel; de cel rekt naar de hoogste, maar de kaarten erin behouden hun eigen hoogte.
Het verschil belandt onderaan de kortste kolom als niemandsland. Kaarthoogtes hangen af van de data
(hoeveel landen, hoeveel dimensies met data), dus twee kolommen komen alleen bij toeval gelijk uit.

**De nieuwe opzet.** De hero is nu één raster met twee DIRECTE kaarten: Account Health en de
wereldkaart. Rastercellen in dezelfde rij rekken naar dezelfde hoogte, dus die twee zijn per definitie
even lang. De rest staat eronder in een tweede raster (`lg:grid-cols-2 xl:grid-cols-3`), waar
hetzelfde principe per rij geldt.

**Het gat in de hero met inhoud gevuld, niet met rek.** Gemeten bij 574px kolombreedte: Account
Health is 638-705px, de kale kaart 390-437px -- 200 tot 315px verschil. De landenranglijst-balken zijn
uit hun eigen kaart gehaald en als `verdieping` ín de kaart gehangen (`GeoRanglijstInKaart`). Dat
vult het gat met inhoud die er inhoudelijk hoort: de kaart codeert ligging, de ranglijst rangorde --
"wie is de grootste en hoeveel scheelt dat" lees je niet van een projectie af (zie de kop van
geo-ranglijst.tsx). De cijfers en de uitklaptabel blijven eronder in `GeoRanglijstCard`, nu met
`zonderBalken` zodat dezelfde rangorde niet twee keer op het scherm staat.

**Google's onderste rij vol gemaakt.** Vijf kaarten in drie kolommen laat de zesde cel leeg. De
laatste (`MonthlyTrendBars`) beslaat er nu twee: de rij is vol, en een maandstaven-grafiek wint bij
extra breedte -- opvulling die de kaart ook echt beter maakt.

**Gemeten resultaat, alle rijen exact gelijk:**

| | hero | raster eronder |
|---|---|---|
| Google | 657 / 657 | 670/670/670 en 189/189 |
| Meta | 658 / 658 | 446/446/446 |
| LinkedIn | 705 / 705 | 437/437 |

Binnen de hero-cellen resteert 21-40px onder Account Health -- dat is de eigen `p-5`-padding van de
kaart, geen gat. LinkedIn's kaartcel houdt 96px over (14% van 705px): de kaart plus vier landen komt
daar net onder Health uit. Dat is de "flexibele hoogte binnen proportie" die de eigenaar toestond, en
het leest als ruimte onder een lijst, niet als een scheve rand.

`tsc` 0 fouten, `node scripts/run-tests.mjs` 316/316, `npx next build` compileert schoon. Alle hoogtes
live gemeten op de demo, en de hero's van alle drie de kanalen bekeken -- niet alleen de meting
vertrouwd, want dat was in 17.114 precies de fout.

### 17.116 Pacing naar het gat, een uitsplitsingskiezer op de Google-donut (23 augustus 2026)

Drie dingen uit één terugmelding: "Pacing moet in het gat onder account health in de lege wit
ruimte. Dan moet er op de plek van pacing een andere kaart komen, en de kaart rechts van de donut
moet ook gevuld zijn met data. Plus, waarom heeft de Google donut nog steeds geen filter opties?"

**De hero is nu één raster met vier directe cellen.** Eerder waren het twee kolom-`div`s met
kaarten erin. Een kolom-`div` is voor CSS Grid ÉÉN cel: die cel rekt naar de hoogste van de rij,
maar de kaarten erbinnen houden hun eigen hoogte, dus het verschil landt als niemandsland onder
de laatste kaart. Met de kaarten als directe kinderen rekt elke rij paarsgewijs, en dat is
deterministisch. Rij 1: Account Health naast de wereldkaart (beide 682px gemeten). Rij 2: Pacing
naast Spend per campagnetype (beide 364px). Pacing zit daarmee precies in het gat waar de
gebruiker naar wees, en op Pacings oude plek staat de donut.

**De kaart rechts van de donut was leeg door mijn eigen ingreep.** `GeoRanglijstCard` kreeg in
17.115 een `zonderBalken`-vlag omdat de balken naar de kaart verhuisden. Maar `GeoRanglijst`
begint met `if (regels.length === 0) return null` -- met een lege balkenlijst viel dus óók de
totalenrij weg, en bleef er een kaart met alleen een kop over. De guard kijkt nu naar allebei:
`if (regels.length === 0 && !totalen?.length) return null`, en de kop "per regio" staat onder
`regels.length > 0`. De kaart toont weer landen, vertoningen, klikken, conversies, CTR en CPA.

**De rij eronder ging van drie kolommen naar twee.** `xl:grid-cols-3` met drie kaarten waarvan de
laatste de volle breedte pakte, liet de derde cel van de bovenste rij leeg -- op 1600px een wit
vlak van een halve kolombreedte naast "Conversies per land". Twee kolommen vult die rij precies;
de maandstaven eronder houden `lg:col-span-2`, want een staafgrafiek per maand wint bij breedte.

**De uitsplitsingskiezer op de donut.** De vraag was breder ("kanaal verdeling, campagne
verdeling, doelgroep, device"), dus eerst nagemeten wat er ECHT in de database staat voor de
demo-klant:

| bron | rijen | bruikbaar als uitsplitsing |
|---|---|---|
| `ads_campaign_monthly` | 128 | ja — `campaign_type` én `campaign_name` |
| `blended_account_monthly` | gevuld | ja — `channel` (google_ads/meta_ads/linkedin_ads) |
| `ads_device_monthly` | 0 | nee |
| `ads_audience_monthly` | 0 | nee |
| `ads_network_monthly` | 0 | nee |
| `ads_schedule_monthly` | 0 | nee |

Device en doelgroep vragen dus een sync-uitbreiding, geen extra tabblad. Een knop die op nul rijen
uitkomt belooft data die er niet is -- precies wat de kanaalkiezer elders al niet meer doet
(`lib/kanalen/beschikbaar.ts`). Er staan daarom drie knoppen: Campagnetype, Campagne, Kanaal.

Twee dingen die daarbij misgingen en gerepareerd zijn, allebei pas zichtbaar in de browser en niet
in tsc:

1. `buildNetworkSplit` normaliseert sleutels standaard naar HOOFDLETTERS. Goed voor enums, fout
   voor namen: "GRT | Search | NL" kwam er als "GRT | SEARCH | NL" uit, en de kanaalsleutels
   botsten met een labeltabel op kleine letters ("GOOGLE_ADS" stond onvertaald in de legenda).
   `normalizeKey` gaat nu per uitsplitsing mee: hoofdletters voor type en kanaal, alleen
   witruimte-trim voor campagnenamen.
2. De kaart deed `return null` bij nul segmenten. Op het starttabblad klopt dat, maar staat de
   gebruiker op "Kanaal" en levert dat niets op, dan verdwijnen de knoppen mee en kan hij niet
   terug. De kaart blijft nu staan met een regel uitleg; alleen het starttabblad valt weg.

Gemeten in de browser na afloop: Campagnetype 3 segmenten (Search 71,7%, Performance Max 21,7%,
Display 6,7%), Campagne 6 segmenten met de accountnamen intact, Kanaal 3 segmenten (Google Ads
55,1%, LinkedIn 25,3%, Meta 19,6%). Kanaal leest bewust uit `blended_account_monthly` en niet uit
`ads_campaign_monthly`: die laatste kent per definitie alleen Google-campagnes en zou dus een
"kanaalverdeling" van 100% Google opleveren -- een ring die klopt en niets zegt.

### 17.117 Waarom het gat terugkwam: één kaart groeide mee met het scherm (23 augustus 2026)

"Bij mij is het gat nog steeds niet gevuld", met een schermafdruk van Account Health met een leeg
onderveld. Ik had de balans in 17.116 gemeten op één breedte (1600px) en daar stond hij op 0. Dat
was de meting optimaliseren, niet het probleem — precies de fout uit 17.114, opnieuw gemaakt.

**Nagemeten over vijf breedtes, met `align-items: start` zodat elke kaart zijn natuurlijke hoogte
kreeg:**

| breedte | Account Health | wereldkaart | Pacing | donut |
|---|---|---|---|---|
| 1440 | 723 | 642 | 332 | 482 |
| 1600 | 625 | 682 | 332 | 364 |
| 1920 | 274 | 762 | 270 | 364 |
| 2560 | 274 | 763 | 203 | 364 |

Twee dingen springen eruit, en ze zijn allebei structureel.

**1. De wereldkaart was de enige kaart die met het scherm meegroeide.** De SVG staat op
`w-full h-auto` met een viewBox van 760x380, dus zijn hoogte is een vaste fractie van de
kolombreedte: breder scherm, hogere kaart, zonder bovengrens. Elke andere kaart is
inhoudsgestuurd en blijft even hoog. Een rasterrij wordt zo hoog als zijn hoogste cel, dus dat
verschil landde als wit. De kaart is nu gecapt op zijn eigen tekengrootte (`max-w-[760px]`,
gecentreerd): daarboven werd er alleen opgeschaald — geen land wordt zichtbaarder van een
projectie van 1200px breed. Dat haalde 2200 en 2560 van 579/669px wit naar de rij van 1920.

**2. Account Health klapte van 723 naar 274 bij `@2xl` (672px).** Op dat punt gaan score-ring,
radar en factoren naast elkaar staan. In een halfbrede hero-kolom gebeurt dat vanaf een venster
van ongeveer 1750px — en precies daar viel de kaart in elkaar terwijl zijn buur doorgroeide. Het
breekpunt staat nu op `@6xl` (1152px): in de hero blijft de kaart dus gestapeld (en dus hoog) tot
ver voorbij 2560, en een volle-breedte plaatsing (Meta/LinkedIn's channel-health-badge, de
Search-scorecard in 5.4) krijgt zijn rij-indeling gewoon terug. Dat is wat het container-breekpunt
uit 17.114 bedoelde; de waarde was alleen te laag gekozen.

**En daarna: de slack moet ergens IN de kaart landen, niet eronder.** Ook met gelijke rijhoogtes
blijft er per kaart een restverschil. Vijf kaarten hebben nu een expliciete opvanger — geen
`h-full` op een willekeurig kind (dat duwt inhoud juist uit de kaart, zie de kaartoverloop-notitie
in AGENTS.md), maar één aangewezen gebied per kaart dat `flex-1` krijgt:

| kaart | wat de resthoogte opvangt |
|---|---|
| `health-badge.tsx` | de factorenlijst: `grid flex-1 content-between` — de vijf regels verdelen de extra hoogte over hun onderlinge ruimte |
| `pacing-monitor.tsx` | het zesblokkenraster: `flex-1 items-stretch`, inhoud per blok verticaal gecentreerd |
| `geo-map-card.tsx` | het kaartvlak: `flex-1 justify-center` — de projectie blijft even groot (gecapt), maar centreert |
| `geo-ranglijst-card.tsx` | het cijferblok, idem |
| `monthly-trend-line.tsx` | de grafiek zelf: van vast `height={130}` naar `flex-1` met `min-h-[130px]` — een lijngrafiek wórdt beter van meer hoogte |
| `breakdown-donuts.tsx` | het ring+rasterblok (Meta's doelgroepenkaart), idem |

**Gemeten na afloop, over 1440/1600/1920/2200/2560 en over Google, Meta en LinkedIn:** elke
hero-kaart eindigt binnen 21px van zijn onderrand, en 21px is de eigen `p-5` van de kaart. Op
Meta en LinkedIn ging "Conversies per land" van 144-170px wit naar nul, en Meta's doelgroepenkaart
van 80-93px naar nul.

**Wat er blijft staan.** De vier Jaaroverzicht-tegels (Conversies/Omzet/ROAS/CPA) houden 17 tot
33px onder hun laatste regel, omdat ROAS één regel meer heeft dan de andere drie. Die tegels zijn
`Kerncijfer`, en dat is precies de component waar AGENTS.md voor waarschuwt: een `h-full` kind in
een rastercel duwt daar alles wat erna komt de kaart uit. Voor 17px is dat risico het niet waard.

**En de les die het waard is te bewaren:** een meting op één breedte bewijst niets over een
raster. De controle die dit had moeten vangen bestond niet; hij bestaat nu als de tabel hierboven
— natuurlijke hoogte per kaart, over minstens vier breedtes, vóór er iets over balans wordt
beweerd.

### 17.118 De asymmetrische hero: waarom gelijke rastercellen hier het probleem waren (23 augustus 2026)

Vier rondes terugmelding op één scherm, en ze wezen alle vier naar hetzelfde: "voelt of de health
score extreem opgerekt is", "te gestrecht en te wit", "de manier hoe dit gebouwd is geeft veel te
veel witruimte", en uiteindelijk de richting die het oploste — "dat pacing hoger is dan de donut
sectie... op die manier asymetrisch".

**De denkfout die ik drie keer heb herhaald.** Ik bleef de hero bouwen als losse rastercellen:
Health naast de kaart, Pacing naast de donut. Cellen in dezelfde rij worden even hoog. De
wereldkaart is inhoudelijk hoger dan Account Health, dus werd Health tot diens hoogte opgerekt —
en toen ik dat verschil binnen de kaart ging verdelen (`content-between` op de factorenlijst)
loste dat de meting op en niet het probleem: de vijf regels stonden 40px uit elkaar en de kaart
las nog steeds als half leeg. Een kaart die 330px inhoud heeft, hoort geen 760px hoog te zijn.

**Wat het wél is.** Twee KOLOMMEN met per kolom precies één aangewezen opvanger (`flex-1` om de
kaart, de kaart zelf `h-full`). De kolommen zijn even hoog — daar sluit het raster op — maar de
verdeling erbínnen hoeft niet gelijk te zijn. Links houdt Account Health zijn eigen hoogte en
pakt Pacing wat overblijft; rechts staat de wereldkaart. Pacing loopt daardoor van onder Health
tot onderaan de kolom, langs de onderkant van de kaart.

Dat Pacing de opvanger is, is geen willekeur en dat is de hele regel: **zes blokken met een ring
en een percentage worden leesbaarder van hoogte, een radar en een score-uitsplitsing niet.** Die
laatste worden alleen maar verder uit elkaar getrokken. Elke kaart die hier hoogte opvangt is er
één waarvan de inhoud er beter van wordt — een lijngrafiek, een staafgrafiek, een projectie die
centreert. Een tegelkaart of een tekstblok nooit.

Dit is niet dezelfde constructie als de kolommen uit 17.114, die "alleen bij toeval gelijk
uitkwamen". Dáár had geen enkele kaart in de kolom de opdracht om de rest op te vangen, dus zakte
het verschil naar de onderrand van de kolom. Precies één opvanger per kolom is het verschil.

**Account Health moest dicht worden, en daar zat een meetfout in.** De kaart zet zijn drie stukken
(scorering, radar, uitsplitsing) naast elkaar vanaf `@2xl` = 672px CONTAINER-breedte. Een
container-query meet de content-box, dus de `p-5` van de kaart (2x20px) telt niet mee: de kaart
moet 712px breed zijn. Een hero-kolom is (venster − 256 zijbalk − 96 padding − 16 tussenruimte)/2
en haalt die 712px pas bij een venster van 1792px. Op 1700px was de kaart 674px en stond hij dus
nog gestapeld — nagemeten, want doorgerekend kwam ik op 1650 uit en dat was fout.

Daarom klapt de hero pas op **1800px** naar twee kolommen. Daaronder is het één kolom: elke kaart
op zijn natuurlijke hoogte, en dan valt er per definitie niets te overbruggen. Tussen 1280 en 1800
stond Health gestapeld (625–652px) naast een wereldkaart die door de smalle kolom juist LAGER werd
(635px) — en met Pacing eronder werd dat 1086 tegen 635: een gat van 400px in de kaartkaart.

**Gemeten resultaat, natuurlijke hoogtes per kaart:**

| venster | Account Health | Pacing | + tussenruimte | wereldkaart | verschil |
|---|---|---|---|---|---|
| 1800 | 345 | 418 | 779 | 745 | 34 (kaart vangt op) |
| 1920 | 331 | 418 | 765 | **765** | **0** |
| 2200 | 274 | 418 | 708 | 763 | 55 (Pacing vangt op) |
| 2560 | 274 | 418 | 708 | 763 | 55 (Pacing vangt op) |

Onder 1800px: één kolom, elke kaart natuurlijk, verschil per definitie nul.

**Wat er verder veranderde.**

- De pacing-ringen van 44 naar **128px**, het percentage van `text-micro` (10px) naar `text-figure`
  (30px), en de vier tempo-getallen van 18 naar 30px. Dat is de andere helft van de vraag ("maak
  de circles groter... we moeten de ruimte slimmer gebruiken"): de hoogte die Pacing opvangt gaat
  nu in leesbaarheid zitten in plaats van in lucht. Het zesblokkenraster blijft twee kolommen van
  drie tot `@6xl`; op `@2xl` sloeg het al bij een kolom van 784px om naar drie kolommen en werd de
  kaart 276px hoog naast een donut van 364px.
- Onder de hero staan nu **drie grafiekkaarten op een rij** (CPA per maand, Conversies per maand,
  Spend per campagnetype) — de eigenaar: "daaronder 3 losse cards met grafieken/diagrammen zou de
  look afmaken". Dat kán als rij omdat een lijn en een staafreeks hun grafiekvlak op `flex-1`
  hebben: valt de donut ernaast hoger uit, dan vullen ze dat met een grotere grafiek.
- De wereldkaart-SVG is gecapt op zijn eigen tekengrootte (760px). Hij stond op `w-full h-auto`
  met een viewBox van 760x380 en groeide dus lineair mee met de kolombreedte — als enige kaart op
  het scherm, want alle andere zijn inhoudsgestuurd.
- `h-full` is weggehaald bij `geo-ranglijst-card`, `monthly-trend-line` en `breakdown-donuts`. Als
  directe rastercel rekt een kaart al vanzelf naar de rijhoogte; in een flex-KOLOM doet `h-full`
  wél iets, en precies het verkeerde: dan rekt élke kaart mee en heeft de aangewezen opvanger
  niets meer op te vangen. Dat was meetbaar: Pacing bleef op 358px staan terwijl de kaarten eronder
  van 277 naar 325 en van 189 naar 348 groeiden.
- Meta en LinkedIn kregen dezelfde opzet, met `BreakdownDonuts` als opvanger links.

**Wat blijft staan.** De vier Jaaroverzicht-tegels houden 17 tot 33px onder hun laatste regel,
omdat ROAS één regel meer heeft dan de andere drie. Dat zijn `Kerncijfer`-tegels en daar
waarschuwt AGENTS.md expliciet voor: een `h-full` kind in een rastercel duwt daar alles wat erna
komt de kaart uit.

### 17.119 Pacing als eigen kaart op Meta en LinkedIn (23 augustus 2026)

"Je bent nu pacing kwijt. Als je die 2 donuts naast elkaar zet (1 op de plek van conversies per
land) en direct onder de health pacing toevoegt zijn we er denk ik."

Terecht: op Google staat Pacing sinds 17.118 direct onder Account Health, maar op Meta en LinkedIn
bestond die kaart niet. Hun pacing stond als een blokje van drie regels ONDERAAN de sectie
"Maandprestaties" — terwijl het de vraag beantwoordt die je bovenaan stelt.

**Waarom het geen tweede PacingMonitor kon zijn.** Google's PacingMonitor leest het jaardoel en de
jaarprognose (ClientDataProvider + computeForecast), en dat pad bestaat voor Meta en LinkedIn niet:
er is voor die kanalen geen doel ingevoerd. De eerlijke vergelijking daar is maand-tot-nu tegen
dezelfde dag-telling van de vorige maand — geen doel nodig, en niet vertekend door het aantal
verstreken dagen.

Drie dingen zijn daarbij gedeeld in plaats van gekopieerd, want dit is precies het soort kaart
waar anders een tweede waarheid ontstaat:

| wat | waar | waarom gedeeld |
|---|---|---|
| de rekenkern | `lib/kanalen/maand-pacing.ts` | twee kopieën van "vorige maand tot dezelfde dag" lopen uit elkaar op het detail dat ertoe doet: telt dag 31 mee in een maand van 30 dagen |
| de ring | `PacingRing` uit `pacing-monitor.tsx`, nu geëxporteerd | een tweede ring krijgt binnen een week een andere dikte of achtergrondkleur, en dan staan er twee ringen op het scherm die niet hetzelfde bedoelen |
| de tabelnamen en mapping | `CONFIG` uit `channel-performance.tsx`, al geëxporteerd | anders leest de ene view een ander veld voor dezelfde kolom |

De fetch is wél apart, en dat is geen kopie maar een aantoonbaar kleinere query: ChannelPerformance
haalt 200 dagen account- én campagnedata plus campagnenamen op (voor de maandtabel en de
beurs-splitsing); deze kaart heeft aan 70 dagen account-data genoeg om de huidige en de volle
vorige maand te dekken.

**Wat de kaart toont.** Twee ringen (spend en de geselecteerde conversie, als percentage van de
vorige maand op dezelfde dag) en vier tegels: tempo per dag voor allebei, en waar dat op uitkomt
aan het eind van de maand. Die laatste is met opzet een rechte lijn en zegt dat ook: voor deze
kanalen bestaat er geen seizoensmodel, en een prognose suggereren die er niet is, is erger dan een
rechte lijn die zichzelf zo noemt. De kleur zegt "in de pas of niet", niet "goed of slecht" — boven
115% is dat bij spend een blik op het budget waard en bij conversies juist het gewenste beeld,
vandaar amber en niet rood.

**De rest van de indeling, precies zoals gevraagd.** Meta: de twee ringkaarten
("Waar gaat het budget heen" en "Doelgroepen") staan nu naast elkaar in plaats van boven elkaar,
en "Conversies per land" staat eronder over de volle breedte. LinkedIn heeft maar één ringkaart
(alleen `MEMBER_JOB_FUNCTION` is gevuld — leeftijd en gender levert LinkedIn niet), dus staat de
landenkaart daar ernaast.

**En de tegels in "Conversies per land" gebruiken nu de breedte.** Zes tegels in twee kolommen van
700px is dezelfde "te breed uitgestrekt" als de hero eerder had. Ze staan nu op
`@2xl:grid-cols-3 @5xl:grid-cols-6`, dus zes naast elkaar over de volle breedte en drie in een
halfbrede kolom.

**Gemeten, kolomhoogtes links en rechts op 1920px:** Google 765/765, Meta 794/794, LinkedIn
841/841 — en elke kaart eindigt binnen 21px van zijn onderrand, wat de eigen `p-5` is.

**Nog een keer in dezelfde val gelopen.** De kaartoverloop-controle meldde twee runs lang
"OK, niets buiten de kaart" op alle vijftien schermen en faalde toen op zijn eigen zelftest.
Oorzaak: op poort 3190 draaide nog een `next start` van uren eerder, en die serveerde een `.next`
die inmiddels overschreven was — precies waar AGENTS.md voor waarschuwt. De pagina's waren leeg,
dus "niets buiten de kaart" was waar en betekende niets. De zelftest ving dat: hij kon zijn eigen
kaarten niet vinden en zei letterlijk "deze uitslag zegt niets". Zonder die zelftest had ik hier
twee groene runs gerapporteerd over een dode server. Server opnieuw gestart op de verse build:
vijftien schermen schoon en de zelftest vindt zijn 9 bevindingen weer.


### 17.120 Maandverloop losgetrokken, en waarom Meta/LinkedIn de beurs-sectie misten (23 augustus 2026)

Drie vragen in één bericht, en de laatste twee waren de interessantste.

**"Trek dat maandverloop ook los."** De grafiek stond middenin `channel-performance.tsx`, tussen de
kerncijfers en de maandtabel, en kon daardoor alleen over de volle breedte onderaan staan. Nu een
eigen kaart (`channel-monthly-chart.tsx`) naast de landencijfers. Zes maanden staven worden niet
beter van 1600px, en de kaart ernaast had gezelschap nodig.

**"Waarom hebben Meta en LinkedIn deze sectie niet?"** — over "Prestaties richting de beurs".
Nagekeken: het Jaaroverzicht hádden ze wel (`ChannelForecastOverview`), de beurs-sectie niet. En
niet omdat de cijfers ontbraken: `buildChannelForecast` levert voor deze kanalen exact dezelfde
twee vormen als Google's forecast — `ClientHistoricalData` + `ClientForecast`, inclusief de
`weeklyPoints` waar de weekkolommen op draaien. Wat ontbrak was een INGANG:
`FairWeeksOverview` haalde data en forecast zélf uit `ClientDataProvider`, en die provider is
Google-only. Dat is dezelfde vorm van koppeling die PacingMonitor Google-only maakte.

De reparatie is een splitsing, geen kopie: `FairWeeksView` neemt data en forecast als PROPS,
`FairWeeksOverview` blijft de Google-ingang die ze uit de provider haalt, en `ChannelFairWeeks`
doet hetzelfde met de kanaal-forecast. Eén weergave, drie kanalen.

**Waarbij meteen een eerlijkheidsprobleem opdook.** Meta en LinkedIn hebben (nog) geen jaardoelen
in `client_targets`, dus spreidt `toFairWeeks` een doel van nul over de weken: `expected = 0`,
`ratio = 0`. Het eerste resultaat was een weekraster vol rode "0%" naast een gerealiseerde 42, en
groene "+0,0%"-pijlen in de drie weekkaarten. Dat leest als "je haalt niets" terwijl er niets te
halen viel. Nu bepaalt `heeftVerwachting = weken.some(w => w.expected > 0)` of de verwachting, de
ratio, de balk en de deltapijl überhaupt getoond worden, en zegt de kop het ronduit: "geen jaardoel
ingesteld voor dit kanaal, dus alleen het gerealiseerde". Een lege plek is eerlijker dan een nul
die iets anders betekent dan hij lijkt — regel 3 van de vertrouwensdoctrine.

**"Waarom is bij Google het wel klikbaar en bij Meta en LinkedIn niet? Voor de record, clickable
is de way to go."** Klopt: `metric-cards.tsx` (Google) had rol, tabindex, Enter/spatie en een
selectierand, `channel-forecast-overview.tsx` had een kale `<div>`. De klik-schil staat nu één keer
in `components/ui/klikbare-kaart.tsx` en wordt door allebei gebruikt. Twee kopieën van dit gedrag
lopen binnen een maand uit elkaar op precies de dingen die je niet ziet tenzij je met een
toetsenbord werkt.

**Nog een gedeelde fetch.** Er hingen inmiddels drie kaarten aan dezelfde twee queries
(pacing-kaart, maandverloop, prestatieview), elk met hun eigen "haal de dagtabel op, haal
client_settings op, los de conversie-selectie op". Die staat nu één keer in
`lib/kanalen/use-kanaal-dagen.ts`, met het venster als parameter: 70 dagen voor pacing, 200 voor
het maandverloop. Zonder dat zouden twee kaarten op hetzelfde scherm ooit iets anders als "een
conversie" tellen.

**Opgeruimd:** "Maandprestaties" stond twee keer op het scherm (de sectiekop en de maandtabel
erbinnen); de tabel heet nu "Per maand", en het bijschrift van de sectie klopt weer nu pacing en
maandverloop eruit zijn.

### 17.121 Vier losse kaarten, vier keer dezelfde query (24 augustus 2026)

Een schermafdruk van het Meta-tabblad met de beurs-sectie nog op zijn skelet. Nagemeten in de
browser: **54 data-verzoeken per paginabezoek**, waarvan `meta_account_daily` **elf keer** en
`client_targets` vier keer — allemaal dezelfde rijen.

Dat is mijn eigen werk van de vorige twee entries. Toen pacing, het maandverloop en de beurs-sectie
losse kaarten werden, kreeg elke kaart zijn eigen ophaalcode: `ChannelPacing` (70 dagen),
`ChannelMonthlyChart` (200 dagen), `ChannelFairWeeks` (volle historie), `ChannelForecastOverview`
(volle historie) en `ChannelPerformance` (200 dagen plus campagnes). Losse kaarten zijn goed;
losse fetches per kaart zijn dat niet.

`ChannelDataProvider` haalt het nu één keer op — dagrijen, conversie-selectie en doelen — en bouwt
de forecast één keer. Alle vier de kaarten lezen mee. Google doet dit al zo (ClientDataProvider +
ForecastContext); dit is de tegenhanger voor Meta en LinkedIn.

**Gemeten na afloop:** 54 → 22 verzoeken, en de beurs-sectie staat binnen zes seconden op zijn
cijfers in plaats van na twintig seconden nog op zijn skelet. Wat er nog dubbel staat is
StrictMode (dev verdubbelt elk effect) plus `ChannelPerformance`, dat naast de accountrijen ook
campagnerijen en -namen nodig heeft; in productie is `meta_account_daily` twee verzoeken in plaats
van elf.

**En de volgorde is nu op alle drie de tabbladen dezelfde.** Google, Meta en LinkedIn hadden er
elk een andere, en dan moet je bij elke tabwissel opnieuw zoeken waar iets staat:

1. hero — Account Health met Pacing eronder, naast de wereldkaart
2. Conversies per land, over de volle breedte (hoort bij de kaart erboven: "waar komt het vandaan"
   en "wat leverde het per land op" is één vraag in twee kaarten)
3. een rij grafiek- en diagramkaarten — Google drie (CPA-lijn, maandstaven, campagnetype-ringen),
   Meta drie (levering, doelgroep, maandverloop), LinkedIn twee
4. Prestaties richting de beurs
5. Maandprestaties en Jaaroverzicht

LinkedIn heeft er twee in plaats van drie omdat LinkedIn alleen `MEMBER_JOB_FUNCTION` als
doelgroepdata levert; een lege derde kolom zou beloven dat leeftijd en gender er wel zijn.

### 17.122 Een rangschikking in plaats van een blended score (24 augustus 2026)

"Moeten we anders niet een algemene accounthealth nemen en die naast de wereldkaart zetten zodat
alles uniform is? Ook alle kanalen?"

**Eerst wat er met die kaart gebeurd was.** Niets — en dat is de pointe. `git diff` bevestigde dat
ik `geo-breakdown.tsx` niet had aangeraakt. "Alle kanalen" gebruikte nog de ÓÚDE, ongesplitste vorm:
kaart links en ranglijst rechts in één kaart, met een `max-w-6xl` (1152px) die op een scherm van
1920px gecentreerd stond in een kaart van 1584px — 216px wit aan weerszijden en een projectie van
760px in het midden. Dat viel niet op zolang alle tabbladen zo waren. Nu de kanaaltabbladen de
gesplitste vorm hebben (projectie plus balken in de kaart, cijfers in een eigen kaart eronder) las
het als "er is iets met de kaart gebeurd". `GeoBreakdown` is verwijderd; "Alle kanalen" gebruikt nu
dezelfde `GeoMapCard` en `GeoRanglijstCard` als de rest.

**En toen de vraag die ik niet zelf kon beantwoorden.** Een blended Account Health moet ergens
tegenaan meten, en `client_targets` is voor deze klanten leeg: Meta en LinkedIn hebben geen enkel
jaardoel (daarom zegt hun beurs-sectie ook "geen jaardoel ingesteld"), en Google's doelen komen uit
een ander pad. Drie voorstellen voorgelegd — alleen de gemeten assen, Google's doel als anker, of
eerst een doelen-scherm bouwen — en de eigenaar kwam met een vierde die beter is dan alle drie:
**"Waarom niet gewoon een health score die de health scores van de kanalen weergeeft? Een ranking
voor google, meta, linkedin, later bing, tiktok, snapchat, chatgpt, etc."**

Dat omzeilt het probleem in plaats van het op te lossen, en dat is hier precies goed: een
rangschikking hoeft nergens tegenaan te meten. Elk kanaal wordt beoordeeld tegen zijn eigen
maatstaf — exact zoals op zijn eigen tabblad — en naast elkaar zetten beantwoordt de vraag die je
op "Alle kanalen" stelt: waar zit de zwakke plek.

`kanaal-health-ranking.tsx` toont per kanaal de score-ring, de zwakste beoordeelde factor, de vijf
factoren als staafjes op een gedeelde schaal, en de zwaarste anomalie. Gemeten in de demo: Google
Ads 88, Meta 55, LinkedIn 20 — en de staafjes laten zien dat Meta en LinkedIn allebei op Trend
vastlopen terwijl Meta's Efficiency nog op 16/20 staat. Dát is wat een rangschikking bruikbaar
maakt: twee kanalen met een andere score kunnen op dezelfde as zwak zijn, en twee met dezelfde
score op verschillende.

Drie dingen die de eerlijkheid bewaken:

- **Google krijgt dezelfde hygiëne-correctie als de rest.** `zonderKanaalSpecifiekeHygiene` zet die
  factor op "niet beoordeeld", want de Google-specifieke argumenten (impressionShare, zoektermen,
  ad groups) zijn hier niet beschikbaar en `computeHealthScore` zou de factor dan stilzwijgend vol
  punten geven. Zonder die correctie scoort Google hoger dan de rest om een reden die niets met het
  account te maken heeft.
- **Geen balk bij een niet-beoordeelde factor.** Een balk op nul leest als "score nul" terwijl er
  niet gemeten is.
- **Kanalen zonder cijfer onderaan.** Een onbekende score is geen nul, maar hij hoort ook niet
  tussen de beoordeelde kanalen in te dringen.

**Uitbreiden naar Bing, TikTok en de rest** is drie regels per kanaal: een `useChannelForecast`-
aanroep met `enabled` op de beschikbaarheid en een regel in de opbouw. De hooks staan bewust plat
naast elkaar en niet in een lus — een hook mag niet voorwaardelijk aangeroepen worden, en een
dynamische lijst zou een component per kanaal vragen dat zijn score naar boven rapporteert. Dat is
meer machinerie dan het probleem groot is.

**Gemeten hoogtes op 1920px:** rangschikking 454 + landencijfers 383 = 853, wereldkaart 853. De
landencijfers zijn de opvanger van die kolom en niet de rangschikking: zes tegels die in wat meer
hoogte gecentreerd staan lezen als ruimte, terwijl drie kanaalregels die 200px uit elkaar getrokken
worden als een gat lezen — dat was de eerste versie, en die zag er precies zo uit.

**En daarna: "waar is de hexagon ding?"** De eerste versie toonde per kanaal alleen een ring en
staafjes — de radar van het kanaaltabblad was weg. Terecht gemist, en de oplossing is beter dan
teruggeven wat er stond: één radar met een polygoon PER KANAAL, over elkaar heen op dezelfde vijf
assen. Drie losse vijfhoeken naast elkaar vergelijk je namelijk niet; dan kijk je per as heen en
weer tussen drie figuren. Over elkaar heen is de vergelijking zelf de vorm — waar de lijnen uit
elkaar lopen zit het verschil.

De lijnkleur is met opzet NIET de statuskleur (groen/oranje/rood): die zit al in de ring en het
cijfer ernaast, en met drie polygonen over elkaar moet de kleur zeggen wélk kanaal je ziet. Een
kleurstip voor de kanaalnaam koppelt de regel aan zijn polygoon; zonder die koppeling is een radar
met drie lijnen drie anonieme vormen. De geometrie komt uit dezelfde `lib/health-radar.ts` als de
enkelvoudige radar — twee radars op hetzelfde scherm krijgen anders vroeg of laat een andere
nulhoek of een andere schaal.

**Wat er nog niet is: pacing op "Alle kanalen".** Ook gevraagd, en het antwoord is niet "vergeten"
maar "kan nog niet eerlijk". Blended pacing zou "maand tot nu tegen vorige maand op dezelfde dag"
moeten zijn, en dat vraagt DAGdata over alle kanalen samen. Die is er niet als één bron:
`blended_account_monthly` is per maand (de lopende maand is dus partieel, en een partiële maand
tegen een volle vergelijken is precies de fout die de kanaal-pacing vermijdt), en er is geen
`blended_account_daily`. Meta en LinkedIn hebben elk een dagtabel, Google loopt via
ClientDataProvider en niet via een leesbare dagtabel. Optellen kan dus wel, maar het is drie
verschillende paden bij elkaar rapen — een eigen bouwstuk, geen kaartje erbij.


### 17.123 Vijf terugmeldingen op "Alle kanalen", en een ring die de verkeerde vorm was (24 augustus 2026)

**"Dit leest heel slordig, niet dan?"** — de rangschikking. Klopte: per kanaal een ring van 64px,
de naam ernaast, en de vijf factoren daar weer naast, drie keer onder elkaar. Drie kolommen van
verschillende hoogte per rij; dat las als een tabel die geen tabel is. Nu per kanaal een blokje met
een kopregel (stip, naam, cijfer, zwakste factor, anomalie) en daaronder een vaste rij van vijf
gelijke kolommen. Dezelfde vijf op dezelfde plek bij elk kanaal, dus je kunt verticaal vergelijken
— en dat is het hele punt van een rangschikking.

**"Waarom is dit geen pacing?"** — voor de tweede keer gevraagd, en de vorige keer had ik geantwoord
dat het niet eerlijk kon. Dat antwoord was te smal. Het klopt dat maand-op-maand pacing dagdata over
alle kanalen vraagt en die er niet is (`blended_account_monthly` is per maand, er is geen
`blended_account_daily`, en Google heeft geen leesbare dagtabel). Maar pacing hoeft niet
maand-op-maand te zijn: **het jaar tot nu tegen hetzelfde deel van vorig jaar** kan wél, met exact
de data die dit tabblad toch al ophaalt. Beide kanten zijn even lang, en er is geen doel voor nodig
— wat de kern was, want `client_targets` is leeg.

De vergelijking loopt tot en met de laatste VOLLEDIG gemeten maand. De lopende maand is aan beide
kanten anders ver, en meenemen zou de vergelijking scheeftrekken op precies het moment dat je ernaar
kijkt.

**En daar ging ik meteen de mist in met de vorm.** De eerste versie zette er twee ringen in, net als
de kanaal-pacing. Resultaat: een volle ring met "255%" erin. Een ring codeert een DEEL VAN EEN
GEHEEL — hij loopt van leeg naar vol en stopt daar. Deze verhouding heeft geen plafond, dus zei de
ring niets meer dan "meer dan honderd". Nu staat het verschil er als getal (+68% / +155%) met beide
absolute waarden eronder. Het verschil en niet de verhouding: "+68%" is wat je wilt weten, "168%"
moet je zelf nog omrekenen, en bij een halvering leest "-50%" meteen goed waar "50%" dubbelzinnig is.

**"Dit kan over de breedte van de pagina"** — de landencijfers stonden in een halve kolom met zes
tegels in twee rijen van drie en een lege onderhelft. Nu over de volle breedte, zes naast elkaar.
Pacing is de opvanger van die kolom geworden.

**"Waarom is dit zo extreem leeg?"** — de gegroepeerde maandstaven. `plotBreedte()` rekent 130px per
categorie; bij zes maanden is dat 852px in een kaart van 1584px, dus bleef er ruim 500px leeg tussen
de plot en de cijferkolom. Dat plafond bestaat om te voorkomen dat balken absurd breed worden bij
weinig categorieën, maar dat regelt recharts zelf: zonder vaste `barSize` (nu `maxBarSize`) verdeelt
hij elke maandgroep over de beschikbare band. De balken worden dus dikker in plaats van dat de kaart
leger wordt.

**"Maak deze stappen kleiner zodat de CPA meer fluctueert"** — de CPA-lijn liep zes maanden tussen
€66,80 en €68,10 op een as van €0 tot €75: kaarsrecht in beeld, terwijl er beweging in zit.

Hier zit een regel achter die het waard is te noteren: **bij een balk of een vlak codeert de LENGTE
de waarde, en die moet bij nul beginnen. Bij een lijn die een verhouding over tijd toont (CPA, ROAS,
CTR) codeert alleen de hoogte-verándering iets** — dan is nul geen betekenisvol nulpunt maar een
lege onderste helft. `asSchaalVenster()` legt de as om de data heen; `asSchaal`/`asSchaalLijn`
blijven vanaf nul voor alles wat een magnitude toont.

Twee dingen die daarbij misgingen en pas op de schermafdruk zichtbaar waren:

1. `tickCount` is voor recharts een WENS, geen opdracht. Hij rondt zelf naar "mooie" waarden en rekt
   het domein daarvoor desnoods op — de as kwam uit op 63, 66, 69, 72 én 73: vier gelijke stappen
   met een vijfde streepje van één euro erbovenop. `AsY` accepteert nu een expliciete `ticks`-lijst.
2. Een stap van 2,5 gaf streepjes op 62,5 / 65 / 67,5 met labels "€ 63", "€ 65", "€ 68" — een
   rasterlijn met "€ 68" erop die in werkelijkheid op €67,50 ligt, want de as staat op
   `allowDecimals={false}` en de formatter rondt af. 2,5 is uit de stapreeks gehaald: liever een
   stap grover dan een label dat niet klopt.

**Gemeten na afloop, kolomhoogtes op 1920px:** Google 765/765, Meta 794/794, LinkedIn 841/841, en
geen enkele pagefout op de drie tabbladen.

**Naschrift: één blended lijn in plaats van drie.** "Ik wil 1 blended lijn zien in de matrix. Niet
3 lijnen." De drie polygonen waren leesbaar zolang ze uit elkaar lagen; bij vijf of tien kanalen
wordt dat een kluwen, en de cijfers per kanaal staan er rechts toch al uitgesplitst naast. De radar
zegt nu "hoe staat het account ervoor", de regels ernaast "en waar zit het verschil".

Dat mag hier, terwijl een blended TOTAALCIJFER dat niet mag, en het verschil is precies aan te
wijzen: **de factorscores zijn al genormaliseerd.** Elke as loopt van 0 tot 20 en is per kanaal
tegen de eigen maatstaf bepaald. Middelen betekent dan "hoe staat het account er gemiddeld voor op
deze as" — niet "meet alle spend tegen één doel", en dát was het bezwaar.

Twee dingen die de gemiddelde lijn eerlijk houden:

- **Een as telt alleen mee voor de kanalen die hem beoordeeld hebben.** Budget en Hygiëne staan
  voor Meta en LinkedIn op "niet beoordeeld"; die als nul meenemen zou het gemiddelde omlaag
  trekken om een reden die niets met de prestatie te maken heeft.
- **De dekking staat in het aslabel** zodra niet elk kanaal die as meet: "Budget 1/3". Zonder dat
  stond Budget op de volle 20 omdat alleen Google hem beoordeelt, en dan zegt de vorm "het budget
  van dit account is perfect" terwijl dat een uitspraak over één van de drie kanalen is. De as
  helemaal weglaten zou Google's budgetcijfer weggooien om een misverstand te vermijden; het erbij
  zetten laat het cijfer staan en vertelt waar het vandaan komt.

Het radar-component blijft meervoudig — dat kost niets en houdt de vergelijkingsvorm beschikbaar.


### 17.124 De beurs-sectie op "Alle kanalen", en waarom Meta/LinkedIn er anders uitzien (24 augustus 2026)

"Ligt het aan mij of zijn deze niet uniform? Die van Google vind ik de mooiste. Waarom heeft alle
kanalen deze sectie niet?"

**Het lag niet aan de gebruiker.** Google's beurs-sectie toont per week een verwachting, een ratio
en een gekleurde balk; dezelfde sectie op Meta en LinkedIn toonde alleen het gerealiseerde. Bij het
uitzoeken bleek er één oorzaak met twee heel verschillende helften.

**De helft die een bug was.** `toFairWeeks` spreidt het jaardoel over de weken, dus zonder jaardoel
is elke week "verwacht 0" en elke ratio 0%. Google heeft dat doel wél, en niet omdat er een doel is
ingevoerd — `client_targets` is leeg — maar omdat zijn API-route een TERUGVAL kent: het laatst
volledige jaar plus tien procent (spend plus vijf). Diezelfde terugval stond ook in
`lib/api/blended-historical.ts`, los uitgeschreven. Op de derde plek, `buildChannelForecast` voor
Meta en LinkedIn, stond hij niet en viel het doel op nul.

Drie plekken, twee kopieën, één gat. De regel staat nu één keer in
`lib/analysis/standaard-jaardoel.ts` en alle drie gebruiken hem. De terugval is per METRIC: een
klant die alleen een conversiedoel invoert, hoort voor omzet en spend niet op nul te vallen — dat
leest als "doel gehaald" terwijl er niets is ingevuld.

**De helft die geen bug is.** Meta en LinkedIn tonen nog steeds geen ratio, en dat is correct: hun
dagdata begint op **2026-03-13**. Er is geen 2025 om tien procent bovenop te doen. De terugval kan
niets afleiden uit een jaar dat niet bestaat, en een verwachting verzinnen zou precies de fout zijn
die de rest van dit hoofdstuk vermijdt. De sectie zegt dat ook ronduit: "geen jaardoel ingesteld
voor dit kanaal, dus alleen het gerealiseerde". Zodra die kanalen een vol jaar historie hebben —
of er een doel wordt ingevoerd — verschijnt de ratio vanzelf, zonder codewijziging.

**En "Alle kanalen" heeft nu beide secties.** Ook daar was de oorzaak dezelfde soort koppeling als
bij de beurs-sectie eerder: `MetricCards` en `PerformanceChart` haalden hun data uit
`ClientDataProvider`, en die is Google-only. Alle drie de componenten zijn nu gesplitst in een
Google-ingang en een weergave die `data` + `forecast` als props neemt. `useBlendedClientData`
levert exact dezelfde twee vormen over Google, Meta en LinkedIn samen — inclusief hetzelfde
jaardoel-mechanisme, en inclusief Google's 2025-historie, dus daar is de ratio er wél.

Bij het blended jaaroverzicht staat een waarschuwing die bij de blended tabel al stond: elk kanaal
claimt zijn eigen conversies met zijn eigen attributievenster, dus de som is een BOVENGRENS. Een
prognose die daarop rekent erft dat, en dan hoort het erbij te staan — niet alleen bij de tabel
twee secties verderop.

**Gemeten op "Alle kanalen":** jaardoel 2.600 conversies, 79% gerealiseerd, prognose 3.431, en de
weekkolommen tonen ratio's tussen 132% en 170%. Dezelfde vorm als Google, andere cijfers.

**De test die meeveranderde.** `__channel_forecast_data_test.ts` had de oude uitkomst vastgelegd:
"geen omzetdoel ingesteld: blijft 0". Die assertie is nu de nieuwe waarde (vorig jaar +10% = 9240
op de fixture), en er staat een tweede geval bij dat de situatie van Meta en LinkedIn vastlegt:
**zonder vorig jaar valt er ook niets terug te vallen** en blijft het doel nul. Dat tweede geval is
het belangrijkste van de twee — het legt vast dat de terugval niets verzint als er niets is.


## 17.121 Openstaand: wat als de klant niet naar een moment toe werkt? (25 augustus 2026)

De beurs-sectie ("Prestaties richting de beurs") staat nu op alle vier de tabbladen bovenaan,
direct onder de opener. Dat klopt voor een beursorganisatie: de beursdag is de mijlpaal waar
alles naartoe rekent, en "nog drie weken" is dan de eerste vraag van de dag.

**Maar niet elke klant werkt naar een moment toe.** Een webshop die het hele jaar door verkoopt
heeft geen beursdag, en dan is een sectie die de hele breedte pakt om "nog N weken tot X" te
zeggen niet alleen leeg maar misleidend prominent. Vandaag valt hij in dat geval terug op
"Maandprestaties" (de Weken/Maanden-keuze in `google-view.tsx`), en op Meta en LinkedIn
verschijnt hij helemaal niet zolang er geen editie gekozen is.

Wat we hier nog moeten beslissen, op een rustiger moment:

- Is "geen beurs" een **andere volgorde** (dan hoort het maandverloop bovenaan en zakt de
  beurs-sectie weg) of een **andere sectie** (een periode-doel dat de klant zelf kiest:
  kwartaal, campagneperiode, seizoen)?
- Wie bepaalt dat? Nu is het impliciet: het bestaan van `rai_events` in `client_settings`. Een
  expliciete keuze per klant ("wij sturen op beurzen / op kwartalen / op niets") is eerlijker dan
  een lege lijst die toevallig hetzelfde effect heeft.
- De drie tabbladen moeten dezelfde keuze volgen. De reden dat ze nu uniform zijn, is precies
  dat een tabwissel niets mag verplaatsen; een klantafhankelijke volgorde mag dat niet stukmaken.

Genoteerd op verzoek van de eigenaar, tijdens de ronde waarin de volgorde werd vastgezet:
"wat doen we als het geen beurzen zijn en niet naar momenten toe werkt? Dan is die sectie niet
belangrijk."
