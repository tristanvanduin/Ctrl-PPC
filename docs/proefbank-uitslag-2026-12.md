# Proefbank: uitslag december 2026

Proef van 4 en 5 december 2026 op de demo-klant (demo-greentech). De vragen waren:

- welk model per niveau;
- onder welk databeleid;
- of het beslismodel (zoektermen) en de geverifieerde cascade iets opleveren.

Op 6 december volgde een volledige demomaand, onder beide beleiden (zie "Een volledige demomaand").

De proefbank kostte werkelijk **€ 6,45**, uit `llm_usage`. De maandmeting kostte € 5,70 en de nameting van de reparatie € 0,69 (beide uit `llm_usage`), plus ~€ 0,78 aan vier losse naspeelaanroepen die niet in `llm_usage` staan. Samen ~€ 13,60, binnen het budget van € 25. De proefbank per model:

| Model | Kosten |
|---|---|
| Sonnet | € 4,22 |
| DeepSeek | € 1,17 |
| Haiku | € 0,76 |
| Gemini | € 0,29 |
| Jev | € 0,01 |

De opzet volgt AGENTS.md, onder "De proefbank": aanroepen vastgelegd uit volledige demo-runs en afgespeeld met dezelfde body en dezelfde productiecontroles, 2 herhalingen per stap (de standaard is 3). Na de eerste versie keken twee onafhankelijke nakijkers elk getal en elke conclusie na. Die correcties staan hierin verwerkt.

## Advies

| onderdeel | advies | kern |
|---|---|---|
| zwaar | **Sonnet 5.5 houden** | Op de wekelijkse en tweewekelijkse zware stap is Sonnet duidelijk beter dan DeepSeek op max. Op de maandelijkse sprintplanning is er geen verschil. Haiku op high valt af. |
| beleid | **Safety retention houden** (besluit eigenaar, bevestigd door de maandmeting) | Strikt houdt geen gegevens vast en is ~25% goedkoper. Maar in de volledige maand duurde elke run onder strikt anderhalf tot twee keer zo lang, ging de Microsoft-maandrun weer over de 600 s van de route (647 s), en keurde de kwaliteitspoort de Google-maandrun af. Onder safety retention bleef alles onder de 600 s, behalve de twee runs met de fout hieronder. |
| zwaar, ruimte | **Marge van 24.000 tokens bovenop het denkbudget** (doorgevoerd) | Het zware model behandelt zijn denkbudget als richtwaarde. Op stap 4 van tweewekelijks LinkedIn en Microsoft liep het in 3 van 3 runs vol, onder beide beleiden. Zie "Een volledige demomaand". |
| midden onder strikt | **DeepSeek houden, Haiku blijft terugval** (registratie ongewijzigd) | Haiku vond in de eerste rondes evenveel of meer (39 tegen 36 gevonden over zes sets), maar breekt reproduceerbaar af op biweekly stap 2, ook met een vast denkbudget (zie onder). Een hoofdmodel dat een stap structureel niet afmaakt, valt af. |
| midden onder safety retention | Gemini 3.7 Flash, **geen aangetoond kwaliteitsverschil** | Op twee Google-sets vond Gemini evenveel als Haiku (weekly) of het minst (biweekly), met 0 tot 3 vals. DeepSeek vond meer, maar kreeg op weekly een nieuw vals scenario (S11). Dat zijn twee sets, dus ruis. Gemini is 3 tot 5 keer sneller per stap. |
| licht | niet vergeleken | Alleen de zoektermtaak is gemeten (zie onder). |
| beslissen | **Jev niet aanzetten** voor zoektermen | 60% juist tegen 80% voor het modelpad, en 15 gemiste negatives tegen 5. De besparing is € 0,0002 per 25 termen. |
| cascade | **Uit laten** (1 run) | Zie hieronder. |

### Zwaar: Sonnet tegen DeepSeek op max

Beide modellen zijn 100% geldig en komen door de poort. Ze vinden ongeveer dezelfde scenario's:

| Model | Gevonden | Gemist | Vals | Kosten (6 runs) |
|---|---|---|---|---|
| Sonnet | 6 | 12 | 3 | € 0,62 |
| DeepSeek op max | 6 | 12 | 9 | € 0,03 |

Die score onderscheidt op zwaar weinig, want hij komt grotendeels uit de andere stappen. In een eerdere ronde miste DeepSeek op max op weekly een scenario meer.

**Blinde lezing.** Beoordelaars zonder modelnamen keken naar 6 paren, elk op drie punten: bruikbaarheid, juistheid en helderheid. Elk paar is twee keer gelezen, de tweede keer met de posities A en B omgewisseld. Alleen een oordeel dat in beide volgordes hetzelfde uitvalt, telt mee.

| Stap | Sonnet | DeepSeek | Wisselend |
|---|---|---|---|
| Wekelijks (stap 3) | 6 | 0 | 0 |
| Tweewekelijks (stap 4) | 6 | 0 | 0 |
| Maandelijks sprintplanning (stap 13) | 2 | 2 | 2 |

Met de posities omgewisseld koos 16 van 18 voor Sonnet, dus positie verklaart het niet. De lezers waren taalmodellen en geen mensen.

Wat de lezers bij DeepSeek vonden:
- Brand eerst onbetrouwbaar noemen en daar daarna budget heen sturen.
- Een -50% conversieratio uit afgeronde waarden (0,02 naar 0,01), terwijl de eigen cijfers op ongeveer -13% wijzen.
- Onbewezen claims.

Sonnet had ook fouten: een verzonnen label en door elkaar gehaalde perioden.

De beoordelaar van de proefbank (het zware hoofdmodel zelf) koos 5 van 5 consistente oordelen voor Sonnet. Hij beoordeelt zijn eigen tekst, dus dat telt hier niet als bewijs.

**Afweging.** Overal DeepSeek op zwaar scheelt ongeveer € 0,10 per zware stap. Het kwaliteitsverlies is precies waar de klant het leest: de wekelijkse en tweewekelijkse samenvatting. Alleen de maandelijkse sprintplanning op DeepSeek zetten, scheelt ~€ 0,10 per kanaal per maand. Dat is mogelijk, maar gemeten op één stap met twee herhalingen.

### Midden: waarom Haiku geen hoofdmodel wordt

Haiku wordt op biweekly stap 2 (campagne-performance) afgekapt op max_tokens: in beide eerste
rondes, en in een herhaling met een VAST denkbudget van 4000 tokens (in plaats van een inspanning,
die bij Anthropic een deel van max_tokens wordt) alle 3 de keren (0, 2455 en 4530 tekens). Daar
vond Haiku ook minder (5/4/4 tegen 8/1/5 over 3 runs) en was hij trager (79 tegen 54 s per stap).
Als terugval blijft hij bruikbaar: de schemafout is opgelost, en een terugval draait alleen als
DeepSeek faalt. Op Google maandelijks kwam DeepSeek vaker door de poort (5 van 6 tegen 3 van 6),
op LinkedIn andersom; over alle maandsets vrijwel gelijk (40 tegen 39 van 42).

### Doorlooptijd onder strikt

Generation_jobs van 5 december, lokaal met strikt beleid, tegen het gemiddelde van juli tot november onder safety retention:

| Run | Safety retention, gemiddeld | Safety retention, langste | Strikt, 5 december |
|---|---|---|---|
| Wekelijks | 121 s | 303 s | 293 s |
| Tweewekelijks | 242 s | 508 s | 451 s |
| Maandelijks | 190 s | 390 s | 262 tot 639 s |

De twee Microsoft-maandruns duurden 615 en 639 s. Op Vercel stopt de route bij 600 s.

Per stap op midden:

| Model | Seconden per stap |
|---|---|
| DeepSeek | 43 tot 93 |
| Haiku | 31 tot 95 |
| Gemini | 15 tot 21 |

De runs liepen deels tegelijk op één lokale server. De tijd zit vooral in het wachten op het model.

### Cascade

| | Kosten | Door de poort | Gemarkeerde getallen |
|---|---|---|---|
| Zonder cascade | € 0,41 | 20 | 61 |
| Met cascade | € 0,22 | 21 | 31 |

Van die 61 komen er 31 uit één Sonnet-tekst (weekly stap 3).

De besparing komt bijna helemaal van de twee zware vrije-tekststappen die op licht zijn goedgekeurd. Op midden schaalt de cascade 14 van de 18 keer op, en dan is hij in 13 van de 14 gevallen duurder dan zonder.

Uitlaten is voorzichtig. Of de lichte tekst op die zware stappen slechter leest, is niet gemeten: de blinde lezing vergeleek Sonnet met DeepSeek op max, niet met het lichte model. Het controlecriterium (alleen getallen uit de invoer, beantwoordt de vraag) ziet schrijfkwaliteit niet. Wie de cascade wil, meet eerst die twee stappen blind.

## Een volledige demomaand (6 december)

Per beleid op een verse lokale server (`LLM_DATABELEID`), per kanaal na elkaar: wekelijks, tweewekelijks en maandelijks, voor Google, Meta, LinkedIn en Microsoft. Daarna de synthese. Elke run één keer, en nooit twee tegelijk. De kosten komen uit `llm_usage`, de duur uit `generation_jobs`.

**Doorlooptijd in seconden**

| Run | Safety retention | Strikt |
|---|---|---|
| Wekelijks | 130 tot 162 | 229 tot 268 |
| Tweewekelijks, Google en Meta | 189 en 191 | 264 en 369 |
| Tweewekelijks, LinkedIn en Microsoft | **833** en 587 (fout, zie onder) | **973** en **894** (fout) |
| Maandelijks | 148 tot 251 | 292 tot **647**; Google afgekeurd |

Op Vercel stopt een analyse-route bij 600 s; vetgedrukt komt daar overheen.

**De fout: het zware model liep vol.** Stap 4 van tweewekelijks LinkedIn en Microsoft draait op zwaar. In alle drie de runs (strikt LinkedIn en Microsoft, safety retention LinkedIn) kapte het zware model af op max_tokens, één keer met 0 tekens zichtbaar. Daarna volgden drie pogingen en de terugval op DeepSeek op max: ~10 minuten en ~€ 0,61 voor die ene stap. Ook de tweede keer onder safety retention (Microsoft, 587 s) draaide de terugval.

- **Oorzaak.** Max_tokens was 10.000 zichtbaar plus 6.000 denkbudget. Nagespeeld met dezelfde prompt dacht het model 8.208, 11.257, 11.927 en 17.898 tokens. Het budget is voor dit model dus een richtwaarde.
- **Reparatie.** Er is een `marge` van 24.000 bovenop het budget, alleen in max_tokens en niet in het denkbudget (`lib/analysis/model-registratie.ts`). Met 32.000 ruimte slaagden drie van drie naspeelaanroepen in 128 tot 182 s, voor $ 0,21 tot 0,28. Ruimte die niet gebruikt wordt, kost niets; het zwaarste geval met 40.000 kost ~$ 0,40.
- **Van begin tot eind nagemeten** op een nieuwe build onder safety retention. Tweewekelijks LinkedIn duurde 323 s (was 833) en Microsoft 294 s (was 587), allebei zonder terugval. Stap 4 kostte € 0,27 en € 0,22, de hele run ~€ 0,35.
- **Bewaakt door** `lib/analysis/__llm_router_test.ts`.

**Overige uitkomsten**

- **Strikt, Google maandelijks.** Afgekeurd op stap 13 ("Step 13 is invalid"): een bevinding met bewijsniveau "deterministic" waarvan de eigen tekst zegt dat de data ontbreekt. De poort deed zijn werk.
- **Strikt, Microsoft maandelijks.** 647 s zonder terugval: te traag voor de route, net als op 5 december.
- **De synthese is op de demo niet te meten.** De route leest voor een demo-klant de vaste demodata uit het geheugen (`supabaseForClient`), en daar staat geen recente maandanalyse per kanaal. Hij weigerde dus met een 409 ("nu 0 kanalen"). Dat is een beperking van de demo, geen productiefout. De lichte cross-channel-samenvattingen na de runs draaiden wel (€ 0,03 tot 0,06 per keer).

**Kosten per run, in euro**

| Kanaal | Wekelijks (SR / strikt) | Tweewekelijks (SR / strikt) | Maandelijks (SR / strikt) |
|---|---|---|---|
| Google | 0,18 / 0,13 | 0,22 / 0,12 | 0,19 / 0,11 |
| Meta | 0,21 / 0,20 | 0,19 / 0,14 | 0,12 / 0,03 |
| LinkedIn | 0,26 / 0,25 | 0,67 / 0,64 (met de fout; ~0,30 / ~0,22 zonder) | 0,12 / 0,03 |
| Microsoft | 0,17 / 0,13 | 0,64 / 0,63 (met de fout; ~0,30 / ~0,22 zonder) | 0,19 / 0,04 |

"Zonder" is de gemeten run, met de terugval van stap 4 vervangen door ~€ 0,20, de prijs van het zware model op die stap in de naspeelaanroepen. Elke run is één keer gemeten. Het zware model dacht op dezelfde prompt 8.000 tot 18.000 tokens, dus een zware stap kost € 0,10 tot 0,25.

## Kosten bij schaal

Wekelijks, tweewekelijks en maandelijks draaien **per kanaal** (`app/api/cron/trigger-sops`). Per maand is dat ~4,33 keer wekelijks, ~2,17 keer tweewekelijks en 1 keer maandelijks, plus bij meer dan één kanaal de cross-channel en de synthese.

Uit de maandmeting, met de reparatie verrekend:

| Klant | Safety retention | Strikt |
|---|---|---|
| Alleen Google | ~€ 1,40 | ~€ 0,90 |
| Google en Meta | ~€ 3 | ~€ 2,20 |
| Vier kanalen | ~€ 6,50 | ~€ 5 |

Daar zit de cross-channel bij (€ 0,10 tot 0,25 per maand). De synthese niet: die is niet gemeten, en is één zware aanroep van hooguit 2.000 tokens zichtbaar, dus ~€ 0,05 tot 0,10.

**Dat is ongeveer twee keer de eerdere raming** (€ 0,80 voor alleen Google, € 3 voor vier kanalen, € 250 tot 400 voor 150 klanten). Die raming had twee fouten. Ze nam voor Meta, LinkedIn en Microsoft de goedkope maandrun als maatstaf, terwijl hun wekelijkse runs net zo veel kosten als die van Google. En ze ging uit van ~€ 0,11 per Google-run, terwijl het zware model in deze meting langer dacht.

Voor 150 klanten met gemiddeld twee à drie kanalen is dat nu **€ 450 tot 750 per maand** onder safety retention. Ruim de helft is het zware model (~55%), de rest vrijwel helemaal het middenmodel (Gemini, ~45%).

Tegen de omzet: Core is € 749 voor 20 accounts. Bij alleen Google is dat ~€ 28 aan AI (~4%), bij twee à drie kanalen € 60 tot 100 (8 tot 13%). De marge blijft ruim, maar is niet "centen per analyse".

Strikt is ~25% goedkoper, vooral op midden: DeepSeek tegen Gemini. Dat weegt niet op tegen de doorlooptijd hierboven.

## Drie echte fouten gevonden en gerepareerd

De derde, het volle zware model, staat onder "Een volledige demomaand".

1. **Zoektermen onder strikt gaven nul oordelen** (7d8754f).
   - Oorzaak: het uitvoervoorbeeld toonde per keuzeveld één waarde. DeepSeek vulde de rest zelf in ("out_of_scope", "account_wide"). Het schema wees elk item af en de route gaf niets terug, zonder foutmelding.
   - Reparatie: de prompt noemt nu de toegestane waarden uit het schema.
   - Bewaakt door `lib/prompts/__zoekterm_waarden_test.ts`.
2. **Elk Claude-model kreeg een 400 op de midden-maandstappen** (799d654). Het ging om de stappen met het stapuitvoerschema.
   - Oorzaak: `benchmark_type` was een enum naast `type: ["string","null"]`, en Anthropic wijst die combinatie af. Onder strikt is Haiku de terugval van midden, dus daar mislukte de terugval altijd.
   - Reparatie: nu een `anyOf`, met de waarden uit Zod. De lijst miste ook "annual_goal".
   - Bewaakt door `lib/prompts/__step_output_json_schema_test.ts`.

## Wat gemeten is: midden

Scenario's gevonden/gemist/vals over 2 runs, met de kosten in euro over 2 runs:

| set | DeepSeek | Haiku | Gemini (aparte run, safety retention) |
|---|---|---|---|
| weekly Google | 5/1/1, € 0,028 | 5/1/2, € 0,035 | 2/4/0, € 0,091 |
| biweekly Google | 4/2/3, € 0,047 | 5/1/4, € 0,104 (90% geldig) | 1/5/3, € 0,198 |
| monthly Google | 4/2/4, poort 83%, € 0,016 | 5/1/4, poort 50%, € 0,044 | - |
| monthly Meta | 7/1/0, herstel 2, € 0,046 | 8/0/0, herstel 0,5, € 0,071 | - |
| monthly LinkedIn | 2/2/0, poort 92%, € 0,040 | 2/2/0, poort 100%, € 0,076 | - |
| monthly Microsoft | 14/0/1, herstel 5, € 0,061 | 14/0/0, herstel 5, € 0,156 | - |

In de run met Gemini haalden DeepSeek en Haiku andere scores:

| Set | DeepSeek | Haiku |
|---|---|---|
| Weekly | 5/1/2 | 2/4/1 |
| Biweekly | 3/3/2 | 3/3/2 |

De spreiding tussen runs is dus even groot als de verschillen tussen modellen.

## Wat gemeten is: zoektermen

25 gelabelde demo-termen, 3 runs:

| | Juist | Valse negatives | Gemiste negatives | Kosten per run |
|---|---|---|---|---|
| Modelpad (DeepSeek) | 60 van 75 | 0 | 5 | € 0,0013 |
| Jev | 45 van 75 | 0 | 15 | € 0,0011 |

## Beperkingen

- **Steekproef.** Eén demo-klant en 2 herhalingen. De cascade draaide 1 keer. Een verschil van één scenario is ruis, en de adviezen op midden zijn daarom geformuleerd als "geen aangetoond verschil".
- **Ketengedrag.** Elke stap krijgt de vastgelegde prompt, dus ketengedrag is niet gemeten. De doorlooptijd van een hele run komt uit de vastleggingsruns, niet uit de proefbank.
- **Licht.** Licht is buiten de zoektermtaak niet vergeleken.
- **Niet gemeten kosten.** De synthese: op de demo leest de route de vaste demodata. De maandmeting is één run per cadans en kanaal.

De rapporten staan niet in de repo. Per ronde zijn er `rapport.md` en `rapport.json` uit de proefbank, met de blinde teksten en de sleutels.
