# Spoor 4: hoe sterk is de Google-analyse nu (bijgewerkt na tegenlezing)

Peildatum 6 december 2026. Alleen gelezen: code, opgeslagen uitvoer, vastgelegde prompts en SELECT-queries. Geen LLM-aanroepen, geen wijzigingen in de repo.

## Samenvatting voor de eigenaar

1. **Voor echte klanten draait er nu niets op verse Google-data.** Er is geen enkele Google Ads-koppeling (`agency_connections`: 0 rijen). Daardoor faalt de sync elke nacht voor alle 70 niet-demoklanten met "geen credentials". De laatste geslaagde sync was op 17 april. Volgens jouw besluit van 6 december (AGENTS.md) zijn er nog geen echte klanten. Dit is dus een voorwaarde om live te gaan, geen fout in de analyse.
2. **Er is één fout die elke echte klant raakt: de sectorbenchmark.** CTR en CVR worden als breuk vergeleken met een benchmark in procenten. Daardoor krijgt iedereen "ruim onder sectorgemiddelde". Daarnaast worden de benchmarks voor search en shopping stil overgeslagen. Dit kost minder dan een halve dag om te repareren.
3. **De demo waarop we de kwaliteit meten, is zelf deels kapot.** De weekcijfers zijn maandtotaal gedeeld door 4,33, en sinds 9 november staat december in elke week. Ratio's zijn afgerond op twee decimalen, waardoor een CVR-daling van -13% als -50% verschijnt. Een groot deel van het slechte gedrag van de weekly en de "breuklijn" in alle drie de cadansen komt uit deze seed, niet uit het model.
4. **De evaluatieset meet fout.** S10 en S12 zijn als "gevonden" geteld door toevalstreffers van de regex. S13 is in de weekly wel gevonden, maar als gemist geteld. S11 en S13 spreken elkaar tegen. De S10- en S12-scenario's zijn in de weekly en de biweekly met de huidige invoer niet eens haalbaar.
5. **Echte zwakke plekken in code en prompt** (los van de seed):
   - De eindlaag van de maand kiest "budget" als hoofdoorzaak bij een CPA die 8,5 keer boven doel ligt, terwijl stap 13 van het model het wel goed had.
   - De biweekly moet de maandanalyse bevestigen.
   - Het klantgeheugen is niet per kanaal gefilterd.
   - De weekly ziet meestal maar één afgesloten week.
   - De weekly heeft geen campagnecijfers per dag of week. Op dit punt loopt Google juist **achter** op Meta, LinkedIn en Microsoft.
6. **Cijfers per cadans** (indicatief: één run, één klant, en een invoer die deels kapot is): wekelijks 5/10, tweewekelijks 4/10, maandelijks 4/10. Hoeveel het model zelf bijdraagt, is op deze basis niet vast te stellen. Wel is aangetoond dat minstens zes fouten voor of na het model ontstaan.

---

## 0. Bronnen

- De laatste Google-runs op demo-greentech, 5 en 6 december, onder safety retention (`sop_analysis_output`: weekly, biweekly, monthly).
- De vastgelegde prompts van die runs (`eval_fixtures` 83 tot 98).
- `node scripts/score-evaluatieset.mjs --uit-db`.
- De routes `app/api/analysis/{weekly,biweekly,monthly}/route.ts`, de prompts in `lib/prompts/sop-prompts.ts` en de deterministische laag in `lib/analysis/*`.
- De kopieën staan in `/tmp/claude-0/s/961196976727/scratchpad/vier/google/`, de prompts in `/tmp/claude-0/s/961196976727/scratchpad/vier/google/fix/`.

**Correctie ten opzichte van de vorige versie.** Er zijn **vier** demoklanten, niet één: `demo-greentech`, `demo-grn`, `demo-grt` en `demo-gra` (query: `client_sync_status where last_sync_status='demo'`). In de vorige versie telde "niet-demo" de drie demo-subaccounts mee, als `client_id <> 'demo-greentech'`. Alle cijfers voor niet-demoklanten hieronder zijn opnieuw opgevraagd met `client_id not like 'demo-%'`.

---

## 1. De voorwaarde: de Google-sync voor niet-demoklanten

| Feit | Bewijs |
|---|---|
| 70 klanten staan op `failed`. De laatste geslaagde sync was op 2026-04-17 15:14, de laatste poging op 2026-12-06 05:00. | `select last_sync_status, count(*), max(last_successful_sync_at), max(last_sync_at) from client_sync_status group by 1` |
| De oorzaak van elke mislukking is: "geen credentials: het bureau heeft geen actieve Google Ads-koppeling (agency_connections) en de omgeving heeft geen terugval-token". Dat zijn 1.610 mislukte runs van 14 november tot en met 6 december, ofwel 23 nachten keer 70. | `select left(error_summary,60), status, count(*), min(started_at), max(started_at) from sync_runs where started_at>'2026-04-15' group by 1,2` |
| Er is geen enkele koppeling. | `select count(*) from agency_connections` geeft 0 |
| Tussen 17 april en 14 november staat er geen enkele `sync_runs`-rij. | dezelfde query |
| 62 niet-demoklanten hebben Google-maanddata. De laatste maand is hooguit 2026-04-01 (46 klanten op april, 16 eerder). Na april zijn er 0 campagnerijen en 0 rijen in `ads_campaign_daily`. | `max(month)` per client op `ads_account_monthly`, `ads_campaign_monthly` en `ads_search_terms_monthly` |

**Duiding.**
- Dit is geen codefout in de analyse. Er is gewoon geen Google-account aangesloten.
- AGENTS.md (besluit van 6 december 2026) zegt "op alleen demo- en mockdata", en `lib/demo/__demo_sop_dekking_test.ts:7` zegt "Er zijn geen live klanten". De 62 tot 70 klanten zijn dus geen actieve klanten met een lopende koppeling.
- *Aanname:* of hun data ooit van echte accounts kwam, heb ik niet vastgesteld. De customer-id's (`gads-<10 cijfers>`) zien er echt uit.
- **Gevolg voor de prioriteit.** Voor de livegang staat dit op 1: zonder koppeling draait elke analyse op een echte klant op data van acht maanden oud, en geen enkele promptfix verandert daaraan iets. Het werk aan de analysekwaliteit wacht er niet op, want dat gebeurt op de demo.
- **Wat te doen.** Eén bureau koppelen en één nacht volgen. Of de syncroute na acht maanden codewijzigingen nog slaagt, is niet getoetst: de laatste geslaagde run is van 17 april.
- **Over het supabase-rapport.** Dat stelt de sync niet voor alsof hij werkt. Regel 121 noemt de nachtelijke "geen credentials"-mislukking expliciet. De "~70 klanten per nacht" (r. 11, 129) gaat over capaciteit, niet over werking. Die formulering kan wel verkeerd gelezen worden.

---

## 2. Wat de analyse krijgt, en wat niet

### Per cadans (routes gelezen)

| Wat een specialist bekijkt | Wekelijks | Tweewekelijks | Maandelijks | Bewijs |
|---|---|---|---|---|
| Spend/conversies per campagne per **week of dag** | nee, alleen maandkorrel | nee | n.v.t. | `weekly/route.ts:86` leest `ads_campaign_monthly`; de prompt zegt "de campagnedata is MAANDELIJKS" (`lib/prompts/sop-prompts.ts:2009-2010`). Meta, LinkedIn en Microsoft krijgen wel dagrijen: "Je krijgt dagrijen, dus tel zelf de laatste 7 dagen …" (`sop-prompts.ts:2007-2008`). |
| Zoektermen | alleen 0-conversietermen, **maandkorrel** | **nee** | ja | `google-ads.ts:1702-1706` (`metrics.conversions = 0`, `segments.month`) |
| Quality Score | nee | nee | alleen het getal | `google-ads.ts:1847` haalt alleen `quality_info.quality_score`, geen componenten |
| Impressieaandeel (budget/rang) | ja | **nee** | ja | `biweekly/route.ts:100-116` heeft geen IS-query |
| Biedstrategie, leerfase | metadata zonder status | nee | metadata | Geen `bidding_strategy_system_status` in `google-ads.ts`. Demo: `ads_campaign_metadata` is leeg. |
| Conversies per conversieactie | **nee** | **nee** | **nee** | `getConversionActions` (`google-ads.ts:902-929`) wordt gesynchroniseerd, maar 0 keer gebruikt in de drie routes |
| PMax-zoekcategorieën | nee | nee | gevraagd | `monthly/route.ts:2088-2146`. Niet-demo: 0 rijen in `ads_pmax_search_categories`. |
| Wijzigingsgeschiedenis | **nee**, terwijl de prompt erom vraagt | nee | ja | `weekly/route.ts:78-105` haalt geen `ads_change_history` op |
| Beurscontext (S10 tot S12) | nee | nee | ja | `geoCloneContext` staat alleen in `monthly/route.ts:2515` |
| Aanbevelingen van Google, auction insights, landingspagina's | nee | nee | nee | Geen GAQL op `recommendation` of `landing_page_view` |

De losse analyses (Quality Score, impressieaandeel, biedstrategie, RSA, landingspagina-audit; `app/api/analysis/*`) worden alleen vanuit de UI aangeroepen (`components/insights/standalone-analyses.tsx`). Ze voeden de keten niet.

**Koppeling met de vraag over Meta en LinkedIn.** Op de weekkorrel per campagne loopt Google achter. Meta, LinkedIn en Microsoft krijgen dagrijen en een compacte weekvergelijking (`lib/analysis/weekly-compact.ts`), Google niet. Andersom heeft Google wel impressieaandeel, zoektermen, beurscontext en (in het schema) dimensietabellen. "Meta en LinkedIn op Google-niveau" geldt dus voor de maand. Voor de week moet Google eerst naar het niveau van Meta en LinkedIn.

### De demo is een gebrekkige meetgrond

**a. De weekdata van de seed is kapot.** Bevestigd, en dit ontbrak in de vorige versie.
- `scripts/demo/seed-demo-client.ts:558-570` maakt elke weekrij als maandtotaal gedeeld door 4,33. De maand wordt gekozen in vakken van 30,44 dagen terug vanaf vandaag.
- In `ads_account_weekly` van demo-greentech:
  - 5 oktober tot en met 2 november: elke week €2.771,36, 23 conversies en 1.677 klikken. Dat is november: €12.000 / 4,33.
  - 9 tot en met 30 november: elke week €356,11, 3 conversies en 216 klikken. Dat is de lopende decembermaand: €1.541,94 / 4,33.
- Gevolg in de weekly:
  - "-92,7% onder schema" (weekly stap 1, r. 3) is 3 conversies tegen een tempo van 41 per week, dus een artefact van de seed.
  - Stap 1 noemt terecht "duplicaatdata", omdat de lopende week identiek is aan de afgesloten week (fixture 83).
- Een cijfer voor de weekly op deze invoer zegt dus weinig over het model of de prompt.

**b. De ratio's in de seed zijn afgerond op twee decimalen** (`seed-demo-client.ts:529,554`, `r2(conv/clicks)`).
- Opgeslagen: CVR 0,02 → 0,01 en CTR 0,03 → 0,03.
- Werkelijk: 113/7.080 = 1,60% → 101/7.260 = 1,39% (-13,1%), en CTR 2,87% → 2,94% (query `ads_account_monthly`).

**c. De dimensietabellen zijn leeg in de demo-DB.**
- Device, ad group, keyword, wijzigingsgeschiedenis en campagnemetadata hebben 0 rijen.
- `lib/demo/demo-rows.ts:1131-1145` heeft ze wel, maar alleen in het geheugen via `supabaseForClient`, en dat gebruiken de analyse-routes niet.
- Evaluatieset en proefbank hebben die Google-stappen dus nooit getoetst. Monthly zegt dat zelf: "gebaseerd op 3 van de 8 stappen met data".

---

## 3. De evaluatieset klopt niet

`score-evaluatieset.mjs --uit-db` (`.../google/eval.txt`), nagelezen met `/tmp/claude-0/s/961196976727/scratchpad/vier/scripts/vind.mjs`. Dat script past de "moet"-groepen uit `lib/eval/demo-scenarios.ts:92-104` toe op dezelfde `eenheden()`. Opnieuw gedraaid op 6 december, met dezelfde uitkomst.

| Cadans | Lat | Nagelezen | Bewijs |
|---|---|---|---|
| weekly | S10 gevonden, S12 en S13 gemist, S11 vals | **S13 gevonden**, S10 en S12 gemist, S11 betwistbaar | S10 raakt 4 keer, alleen op actiezinnen met "GRT … Effect: **minder** …". S13 staat er letterlijk: "Het IS-verlies door budget is 28% en door positie 5%" (GRT) en "IS-verlies door positie is 22% … Budget helpt hier niet" (GRA) (`weekly_3`, r. 22 en 29). De regex kent "IS-verlies" en "positie" niet, dus 0 treffers. De S11-treffer is de kop "POSITIE-, GEEN BUDGETPROBLEEM: GRA \| Search \| US", en dat is precies S13. |
| biweekly | S10 gevonden, 2 gemist, stil-vals | 0 gevonden, 3 gemist, 1 vals | S10 raakt op "Daling van de CPA van GRT" en "Sterke daling van niet-converterende spend". De stil-vals is terecht: "opschalen … Brand". |
| monthly | 3 gevonden, 0 gemist, S11 vals | 1 gevonden (S13), 2 gemist, 1 vals | S12 raakt op één JSON-regel uit `structured_monthly_v2` (`{"stats":…`). S10 raakt op "minder verspilling". S13 is echt (29 eenheden). S11-vals is terecht: "gerichte bodverhoging in GRA". |

**Correctie.** In de vorige versie stond dat "aanloop" in geen enkele uitvoer voorkomt. Het komt één keer voor, als "aanloopt" in "de spend [loopt] tegen het budgetplafond aan" (`monthly_1`). Dat gaat niet over de beurs. "Eerste editie" en "35%" komen niet voor. De conclusie blijft: S10 en S12 worden in geen enkele cadans echt gevonden.

### Fouten in de lat

1. **S11 en S13 spreken elkaar tegen** (`demo-scenarios.ts:95-104`). S11 verbiedt `ACTIE_OF_PROBLEEM` bij GRA, maar S13 eist GRA plus rangverlies. De tegenlezer bevestigt dit.
2. **De "moet"-regexen zijn te los.** S10 heeft genoeg aan "GRT" plus "minder". S12 accepteert "nieuw". S13 mist "IS-verlies", "positie" en "budgetbeperkt".
3. **`eenheden()` knipt de JSON van `structured_monthly_v2` niet**, zodat één lange regel bijna elk patroon raakt.
4. **Nieuw: de scenario's hebben geen cadans.** S10 en S12 vragen beurscontext tegen vorig jaar, en die krijgt alleen de maandroute (`geoCloneContext`, `monthly/route.ts:2515`). In weekly en biweekly zijn ze met de huidige invoer **onhaalbaar**, maar ze tellen daar wel als gemist.

### Wat na de reparatie haalbaar is

Dit is een schatting, afgeleid uit de invoer per route.

| Scenario | Wekelijks | Tweewekelijks | Maandelijks |
|---|---|---|---|
| S10, S12 (beurs) | onhaalbaar, buiten de lat houden | onhaalbaar | haalbaar, nu 0/2 |
| S11 (mag-niet) | toetsbaar | toetsbaar | toetsbaar, nu vals |
| S13 (impressieaandeel) | haalbaar, nu feitelijk gevonden | **onhaalbaar** tot er IS in de route zit | haalbaar, gevonden |
| stil (Brand) | toetsbaar | nu vals | toetsbaar |

Na de reparatie van de lat verwacht ik voor de weekly 1/1 gevonden, op dezelfde uitvoer zonder nieuwe run. Voor monthly blijft het 1/3, zolang S10 en S12 echt niet gevonden worden. De gerapporteerde proefbankverschillen voor Google ("weekly 5/1/1 tegen 2/4/0") zijn deels regex-toeval.

---

## 4. Beoordeling per cadans

**Leeswijzer.** De cijfers zijn indicatief: één run per cadans, één klant, en een invoer die deels een artefact van de seed is (zie 2a en 2b).

### Wekelijks: 5/10

**Goed**
- Hij scheidt budget- en rangverlies scherp per campagne (zie het citaat bij S13).
- "Verhoog het budget niet" bij een CPA ver boven doel.
- Brand wordt als vraaggrens herkend.
- Negatives met matchtype en reden.
- Stap 3 corrigeert stap 1 ("berust op de verdachte duplicaatweek").

**Zwak**
- Twee koppen voor dezelfde vraag: -92,7% en -46%. Het eerste getal is een seedartefact (2a).
- KRITIEK op 3 conversies, zonder minimumvolume.
- "AANHOUDEND (sinds 2026-12-06)" op de rundatum zelf.
- Het datagat wordt een actie voor de klant. Kanttekening: het model zegt terecht dat **zijn invoer** maar één afgesloten week bevat ("De dataset bevat slechts één afgesloten week", r. 13). Dat ligt aan het venster van de route (5.5), niet aan verzinnen. Fout is dat hij er een klantactie "[HOOG] herstel de datapipeline" van maakt.
- Een Microsoft-zoekwoord wordt een Google-actie (5.4).

### Tweewekelijks: 4/10

**Goed**
- Eerlijk over de ontbrekende device-data.
- Een mixnuance: 63,2% van de spend gaat naar 18% van de conversies.
- Een correct evaluatieoordeel op H2.

**Zwak**
- Stap 3 beschrijft ad groups die er niet zijn (`[]`), afgeleid uit taken.
- Doelen van 176 en 188 door elkaar.
- Een onzinteken: "p規et".
- Brand opschalen blijft staan omdat hij geen IS ziet.
- Hij leest dezelfde kapotte weekrijen (`biweekly/route.ts`, `ads_account_weekly` vanaf `monthsAgo(1)`).

### Maandelijks: 4/10 (eindlaag 3, stap 13 los 6)

- Stap 13 (het model, zwaar) is de beste tekst: "Extra budget is hier toch niet de hefboom … Eerst containment".
- De eindlaag die de klant leest, schrijft echter: "Root cause: Dagbudget van €140 is de bottleneck". Dat is precies de valkuil uit de seedkop (r. 24: "GRT budget-gelimiteerd (maar CPA te hoog: eerst efficiëntie)").
- Maandelijks leest `ads_account_monthly`, dus de kapotte weekdata speelt hier niet. De afgeronde ratio's wel (2b, 5.2).

### Wat over het model te zeggen is

Op deze basis valt niet vast te stellen hoeveel het model bijdraagt. Wel is per fout aangetoond waar ze ontstaat:

| Fout | Waar ze ontstaat |
|---|---|
| CVR -50% | seed, plus code die de opgeslagen ratio leest |
| Benchmarklabels | code |
| Eén afgesloten week | route |
| Microsoft-zoekwoord in Google | route, geheugen |
| Budget als hoofdoorzaak | eindlaag in code, terwijl stap 13 het goed had |
| Biweekly bevestigt | prompt |

Daar komt bij dat de proefbank op midden modelverschillen binnen de ruis vond (`docs/proefbank-uitslag-2026-12.md`). Een ander model staat daarom onderaan de lijst. Dat het model geen bijdrage aan de fouten heeft, zeg ik daarmee niet. Fouten die wel bij het model liggen:

- Ad groups uit taken afleiden.
- Het onzinteken.
- "Bodverhoging" tegen de bindende richting INVESTIGATE in.

---

## 5. Zwakke plekken, op volgorde van prioriteit

Omvang: S is hooguit een halve dag, M is 1 tot 3 dagen, L is een week of meer.

### 1. Sectorbenchmark: verkeerde eenheid en stil overgeslagen metrieken. Raakt elke echte klant.

**Bewijs**
- `lib/analysis/comparison-facts.ts:271-272` zet `current.ctr` en `current.conversion_rate` (een breuk; de mediaan bij niet-demoklanten is 0,0164, de maximumwaarde 0,4) naast `benchmark_sectors` in procenten (`conversion_rate`-medianen 1,8 tot 8,09). `labelBenchmark` (r. 70-93) geeft dan altijd "ruim onder sectorgemiddelde".
- `benchmark_sectors` bevat ook `ctr_search`, `ctr_shopping`, `avg_cpc_search` en `avg_cpc_shopping`. De switch kent alleen `ctr` en `avg_cpc` en springt verder naar `default: continue` (r. 270-276). Die benchmarks verdwijnen dus zonder melding.
- De prompt eist dat het model de labels letterlijk overneemt (fixture 94).

**Bijgesteld.** Het CPA-label is **dubbelzinnig, niet fout**. Voor inverse metrieken is "ruim onder sectorgemiddelde" de slechtste klasse (r. 79-84), dus de betekenis klopt, maar het leest als "lage CPA". Ernst: laag.

**Beter scoren**
- Eenheden normaliseren (×100).
- De search- en shoppingmetrieken mappen.
- De labels herformuleren naar "slechter dan of beter dan sector".
- Een test per metriek.

**Omvang** S.

### 2. De seed repareren: weekdata en ratio's. De meetgrond voor alles hierna.

- **Weekdata** (`seed-demo-client.ts:558-570`): een echte verdeling per week uit de dagrijen die de seed al maakt (`googleDagRijen`, r. 538-541), dus geen maand gedeeld door 4,33 per vak van 30,44 dagen. Dan worden de weekscenario's toetsbaar. Voeg ook een "WoW-anomalie" toe.
- **Ratio's**: geen `r2` op ratio's in de seed. Laat bovendien de code ratio's uit de tellers rekenen (`lib/analysis/monthly-prepared-context.ts:401,411`, `kpi-chain.ts:134`), nooit uit de opgeslagen kolom.
- **Bijgestelde impact.** Bij productie slaat de sync de ratio van de API op met volle precisie (`lib/sync/orchestrator.ts:547-548`; 626 van de 751 niet-demo-maandrijen hebben 3 of meer decimalen). Voor echte klanten is de CVR-fout dus klein. Voor demo, evaluatieset en proefbank is hij groot: de hele "breuklijn"-diagnose (CVR -50%, alle drie de cadansen) is een artefact. De codewijziging blijft nuttig als verdediging.
- **Omvang** S tot M.

### 3. De lat repareren

- S11 en S13 ontwarren.
- Strakkere regexen (S10 moet "aanloop" of "vorig jaar" bevatten, S12 "eerste editie"), en S13 met "IS-verlies" en "positie".
- De JSON knippen.
- Per scenario de cadansen vastleggen waarin het haalbaar is (zie 3).

**Omvang** S.

### 4. Kanaalvervuiling uit het klantgeheugen

- Fixture 83-85, r. 42: de Microsoft-hypothese (S19, `lib/demo/microsoft-demo.ts:190`) over 'greenhouse solutions' in "GRT Generiek (import)" komt in de Google-invoer terecht.
- Het geheugen is bewust "kanaalneutraal" (`weekly/route.ts:208-215`).
- De Google-weekly maakt er "[HOOG] Pauzeer broad 'greenhouse solutions' in GRT Generiek" van.

**Beter scoren**
- Hypotheses per kanaal filteren.
- Een entiteitspoort: een entiteit in een actie moet in de invoer van dit kanaal voorkomen.

**Omvang** S.

### 5. Weekvenster, dagrijen en wijzigingsgeschiedenis in de weekly

- **Venster.**
  - `weekly/route.ts:73`: `daysAgo(14)`. Twee afgesloten weken zitten daar alleen op maandag in. De weekly is due 7 dagen na de vorige run (`lib/scheduler/sop-cadence.ts:59`).
  - De run van zaterdag kreeg één afgesloten week (2026-11-23, fixture 83). Week 2026-11-16 staat wel in de database, maar met seedwaarden (2a).
  - Afgeleid uit de code en op één run gezien.
- **Data.**
  - Google `ads_campaign_daily` via `weekly-compact.ts`, zoals Meta, LinkedIn en Microsoft.
  - `ads_change_history` van de laatste 14 dagen. De prompt vraagt erom en de route haalt hem niet op.
  - Zoektermen per week met conversies, in plaats van dezelfde €550 uit de maandstand in alle cadansen.
- Voor echte klanten vraagt dit eerst om een koppeling (1).
- **Omvang** M.

### 6. De eindlaag van de maand: verkeerde hoofdoorzaak en sjablonen

- Primary thread "mist vraag door budgetbeperking" bij een CPA van €381,82 tegen een doel van €45.
- De keuze komt uit een handmatig afgestelde puntentelling (`monthly-structured.ts:544-568`), zonder een regel als "budget-cap is geen hoofdoorzaak als de CPA buiten doel ligt".
- De acties zijn sjablonen (`:2557`).
- Het trackingcluster (GA4: "2082 sessies zonder key events") werd verworpen.

**Beter scoren**
- De top-3 van stap 13 promoveren.
- De budget-cap-regel toevoegen.
- Een scenario dat "budget als hoofdoorzaak" bij GRT vals rekent.

**Omvang** M.

### 7. Eén CPA-doel voor elke campagne, en "Overig" verbergt Display

- Alle campagnes worden tegen een doel van €45 gelegd. GRA krijgt "KRITIEK" (fixture 94), wat S11-vals uitlokt.
- "Overig … relatief gezond" is Brand (CPA €11) plus Display (CPA €400, ROAS 0,2).

**Beter scoren**
- Doelen per campagne of campagnetype.
- Nooit tegengestelde polariteit in één groep.

**Omvang** M.

### 8. Tegenstrijdige of niet-herleidbare getallen komen door de poort

- De invoer zegt zowel 99 als 101 conversies, en zowel €11.100 als €12.000 spend (fixture 94).
- De biweekly gebruikt doelen van 176 en 188.
- Stap 13 schrijft "conversies ~114/mnd vs doel 217 (-47,3%)", en **217 staat in geen enkele invoer** (grep fixture 98). *Aanname:* het is teruggerekend uit -47,3% (114/0,527 ≈ 216). Dat is mijn afleiding, niet vastgesteld.
- `quality_gate_monthly_v2` is geslaagd, terwijl de eindlaag "Finale laag bevat een niet-herleidbaar getal" meldt.
- AC-01 telt de vijf lege stappen als uitgevoerd.

**Beter scoren**
- Eén canonieke bron voor maandtotalen.
- Een niet-herleidbaar getal in de eindlaag laten blokkeren.
- AC-01 alleen stappen met data laten tellen.

**Omvang** S tot M.

### 9. De biweekly bevestigt in plaats van te toetsen

- `sop-prompts.ts:1618`: "Verwijs in elke stap expliciet terug naar de maandanalyse".
- Geen IS en geen zoektermen (`biweekly/route.ts:100-116`).
- Stap 3 en 4 zonder data leveren toch een top-3.

**Beter scoren**
- Toetsen in plaats van bevestigen.
- IS en zoektermen erbij.
- Een stap zonder data niet door het model laten draaien (dat bespaart ook geld).

**Omvang** S tot M.

### 10. Demo-DB vullen, en specialistische data

- De Google-detailtabellen in de demo-DB vullen, of de routes via de demo-rijen laten lezen. Anders worden vijf van de acht maandstappen nooit getoetst. Omvang M.
- Daarna, in volgorde van waarde per moeite:
  - conversies per conversieactie (M);
  - QS-componenten (S);
  - `bidding_strategy_system_status` (S);
  - budgetpacing per campagne uit de dagrijen (M).
- Bij elke toevoeging hoort een demoscenario. Omvang L in totaal.

---

## 6. Overig

- **Takenstapel.** Demo-greentech heeft 404 open taken (Google: monthly 35, biweekly 17, weekly 4; 177 zonder `sop_type`). Er staan dubbelingen in onder net andere titels (query `sop_tasks`). Deels komt dat door testruns. Er is geen semantische ontdubbeling.
- **Zelfscore.** `scoreFinalWhy` en `scoreFinalActionability` beginnen op 9,2 en trekken alleen af (`monthly-structured.ts:3739-3765`). Dat is geen meting.
- **Bindende richting overtreden.** Voor GRA geldt INVESTIGATE, maar stap 7 schrijft "gerichte bodverhoging". Dat blijft staan. Welke functie dit had moeten tegenhouden, heb ik niet nagegaan.
- **Lege stappen kosten niets.** De terugvalstappen roepen geen model aan. Dat is goed.
- **Geen Google-specifieke biweekly-inhoud.** Google heeft geen eigen `BIWEEKLY_CHANNEL_CONTENT` voor stap 3 en 4. Meta, LinkedIn en Microsoft hebben die wel.

## 7. Volgorde

| # | Ingreep | Voor wie | Omvang |
|---|---|---|---|
| 0 | Eén Google Ads-koppeling aanleggen en één nacht volgen (voorwaarde voor de livegang, geen analysewerk) | productie | S om te koppelen, onbekend als de sync na 8 maanden niet meer slaagt |
| 1 | Benchmarkeenheid, search/shopping-mapping, labels | productie | S |
| 2 | Seed: echte weekverdeling, ratio's zonder `r2`; code rekent ratio's uit tellers | demo, eval | S-M |
| 3 | Lat: S11/S13, regexen, JSON knippen, haalbaarheid per cadans | eval | S |
| 4 | Geheugen per kanaal plus entiteitspoort | beide | S |
| 5 | Weekvenster, dagrijen en wijzigingsgeschiedenis in de weekly | beide | M |
| 6 | Eindlaag: stap 13 promoveren, budget-cap-regel | beide | M |
| 7 | CPA-doel per campagne(type), geen gemengde groepen | beide | M |
| 8 | Poort op getallen, AC-01 | beide | S-M |
| 9 | Biweekly: toetsen, IS en zoektermen, lege stappen zonder model | beide | S-M |
| 10 | Demo-DB-detailtabellen, daarna specialistische data met scenario's | eval, daarna productie | M, daarna L |

Een ander model staat er bewust niet in, om de redenen in 4.

## 8. Toetsing van de tegenlezing

| Opmerking | Oordeel | Bewijs |
|---|---|---|
| Niet alleen de detaildata ligt stil, ook de accountdata; de sync faalt elke nacht voor 70 klanten | **Klopt, verwerkt** (1) | `client_sync_status`, `sync_runs` en `ads_account_monthly`. De oorzaak is aangevuld: geen koppeling. |
| Het supabase-rapport stelt de sync voor alsof hij werkt | **Deels weerlegd** | `supabase-rapport.md:121` noemt de mislukking op credentials expliciet. Regels 11 en 129 gaan over capaciteit. |
| De CVR-impact is overschat voor productie | **Klopt, verwerkt** (5.2) | `orchestrator.ts:547-548`; 626/751 niet-demorijen met 3 of meer decimalen, mediaan 0,0164 |
| De weekdata van de demo is kapot | **Klopt, verwerkt** (2a) | `seed-demo-client.ts:558-570`; €2.771,36 tot en met 2 november, €356,11 vanaf 9 november |
| "Verzint een datagat" is maar half waar | **Klopt, verwerkt** (4) | weekly stap 1, r. 13: het model beschrijft zijn invoer correct |
| De sync hoort op 1, of het moet vastgesteld zijn dat het mock is | **Verwerkt** als voorwaarde 0 | AGENTS.md-besluit, `__demo_sop_dekking_test.ts:7`, `agency_connections` 0 |
| Seedreparatie van de weekdata ontbreekt | **Klopt, verwerkt** (5.2) | |
| De benchmark hoort boven de CVR-fout; search- en shoppingmetrieken worden stil overgeslagen | **Klopt, verwerkt** (5.1) | `comparison-facts.ts:270-276`, `benchmark_sectors.metric` |
| Geen schatting van de haalbaarheid na de reparatie van de lat | **Klopt, verwerkt** (3) | `geoCloneContext` alleen in monthly |
| Geen koppeling met Meta/LinkedIn; Google loopt achter op de weekkorrel | **Klopt, verwerkt** (2) | `sop-prompts.ts:2007-2010` |
| "Nauwelijks in het model" is te stellig | **Deels overgenomen** | De formulering is afgezwakt. Per fout blijft aangetoond waar ze ontstaat (4). |
| De cijfers per cadans suggereren precisie | **Overgenomen** | Leeswijzer in 4 |
| S10/S12/S13 zijn niet nagerekend | **Opnieuw gedraaid, het klopt** | Treffers en citaten in 3. Eén correctie: "aanloop" komt voor als "aanloopt", maar niet over de beurs. |
| 217 zonder voorbehoud in de toptien | **Overgenomen** | Voorbehoud staat nu in 5.8 |
| Het CPA-label is dubbelzinnig, niet positief | **Klopt, verwerkt** | `comparison-facts.ts:79-84` |

## Aannames en beperkingen

- De kwaliteit is beoordeeld op één demoklant (demo-greentech) met deels kapotte invoer. Over stap 6 tot 12 met echte data is niets te zeggen.
- Of de 62 tot 70 niet-demoklanten ooit echte accounts waren, is niet vastgesteld. Vast staat dat er nu geen koppeling is en dat de eigenaar ze niet als echte klanten telt.
- Dat er tussen 17 april en 14 november geen `sync_runs`-rijen zijn, heb ik niet verklaard. Het kan zijn dat de cron toen niet draaide, of dat rijen zijn opgeschoond.
- Het weekvenster (5.5) is uit de code afgeleid en op één zaterdagrun gezien.
- 217 als terugrekening uit -47,3% is mijn eigen afleiding.
- De haalbaarheid per scenario (3) is een schatting uit de invoer van de routes, niet gemeten.

## Bestanden

- Verslag: `/tmp/claude-0/s/961196976727/scratchpad/vier/google.md`
- Uitvoer en `eval.txt`: `/tmp/claude-0/s/961196976727/scratchpad/vier/google/`
- Prompts (fixtures 83-98): `/tmp/claude-0/s/961196976727/scratchpad/vier/google/fix/`
- Controlescript voor de regextreffers: `/tmp/claude-0/s/961196976727/scratchpad/vier/scripts/vind.mjs`
