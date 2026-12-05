# Proefbank: uitslag december 2026

Proef van 4 en 5 december 2026 op de demo-klant (demo-greentech): welk model per niveau, onder
welk databeleid, en of het beslismodel (zoektermen) en de geverifieerde cascade iets opleveren.
Werkelijke kosten van de hele proef, uit `llm_usage`: **€ 6,45**, binnen het budget van € 25.
Daarvan ging € 4,22 naar het zware hoofdmodel, € 1,17 naar DeepSeek, € 0,76 naar Haiku, € 0,29 naar
Gemini en € 0,01 naar Jev.

Opgezet zoals AGENTS.md "De proefbank" beschrijft: vastgelegde aanroepen uit volledige demo-runs,
afgespeeld met dezelfde body en dezelfde productiecontroles, 2 herhalingen per stap.

## Advies per niveau

| niveau | advies | waarom |
|---|---|---|
| licht | **DeepSeek V4.1 Flash houden** (strikt) | Zoektermen na de promptreparatie 80% juist, 0 valse negatives. Jev is niet beter (zie onder). |
| midden | **DeepSeek V4.1 Flash houden**, Haiku 5.5 als terugval | Even veel of iets minder scenario's dan Haiku, 1,5 tot 2,5 keer goedkoper, en op Google maandelijks vaker door de poort (83% tegen 50%). Haiku heeft minder herstelrondes en werkt sinds de schemareparatie als terugval. |
| zwaar | **Sonnet 5.5 houden** | DeepSeek op max is geldig en vindt dezelfde scenario's voor ~1/20 van de prijs, maar schrijft aantoonbaar slechtere tekst: blind 14 van 18 oordelen voor Sonnet, de beoordelaar 5 van 5. Haiku op high valt af (afgekapt op max_tokens, vaak met 0 tekens). |
| beleid | **Over naar strikt** (besluit eigenaar) | Onder safety retention is Gemini 3.7 Flash het middenmodel; dat vond het minst (weekly 2 van 6, biweekly 1 van 6 scenario's) en was het duurst (2 tot 4 keer DeepSeek). Strikt is dus beter, goedkoper en houdt geen gegevens vast. |
| beslissen | **Jev niet aanzetten** voor zoektermen | 60% juist tegen 80% voor het modelpad, 15 gemiste negatives tegen 5; de besparing is € 0,0002 per 25 termen. |
| cascade | **Uit laten** | Halveert de kosten, maar vrijwel alleen door de twee zware vrije-tekststappen naar licht te sturen. Dat zijn precies de stappen waar de blinde lezing Sonnet duidelijk beter vond; het cascadecriterium (alleen getallen uit de invoer, beantwoordt de vraag) ziet dat verschil niet. Op midden schaalt hij 15 van de 19 keer op en is hij dan duurder dan zonder. |

Om naar strikt te gaan: `LLM_DATABELEID=strikt` in Vercel, en in het OpenRouter-account "ZDR only"
aan (zie "Modellen kiezen" in AGENTS.md).

## Kosten bij schaal (strikt beleid, huidige keuze)

Uit de gemeten bedragen: een wekelijkse of tweewekelijkse run ~€ 0,11 tot 0,12 (de zware stap is
~€ 0,10 daarvan), een Google-maandrun ~€ 0,13, een maandrun voor Meta, LinkedIn of Microsoft
~€ 0,02 tot 0,04. Met 4 wekelijkse runs, 2 tweewekelijkse en 4 maandkanalen per klant is dat
ruwweg **€ 0,90 per klant per maand**; 150 klanten zijn ~€ 135 per maand. Ongeveer 85% daarvan
is het zware model. Een schatting: per klant hangt het af van het aantal kanalen en de cadansen.

## Twee echte fouten gevonden en live gerepareerd

1. **Zoektermen onder strikt gaven nul oordelen** (7d8754f). Het uitvoervoorbeeld toonde per
   keuzeveld een waarde; DeepSeek verzon de rest ("out_of_scope", "account_wide"), het schema wees
   elk item af en de route gaf niets, zonder foutmelding. De prompt noemt nu de toegestane waarden
   uit het schema; `lib/prompts/__zoekterm_waarden_test.ts`.
2. **Elk Claude-model kreeg een 400 op de maandstappen** (799d654). `benchmark_type` was een enum
   naast `type: ["string","null"]`; Anthropic wijst die combinatie af. Onder strikt is Haiku de
   terugval van midden, dus een terugval zou daar altijd mislukken. Nu een `anyOf`, met de waarden
   uit Zod (de lijst miste ook "annual_goal"); `lib/prompts/__step_output_json_schema_test.ts`.

## Wat gemeten is

Midden (scenario's gevonden/gemist/vals over 2 runs, kosten in euro over 2 runs):

| set | DeepSeek (huidig strikt) | Haiku | Gemini (huidig SR) |
|---|---|---|---|
| weekly Google | 5/1/1, € 0,028 | 5/1/2, € 0,035 | 2/4/0, € 0,091 |
| biweekly Google | 4/2/3, € 0,047 | 5/1/4, € 0,104 (90% geldig) | 1/5/3, € 0,198 |
| monthly Google | 4/2/4, poort 83%, € 0,016 | 5/1/4, poort 50%, € 0,044 | - |
| monthly Meta | 7/1/0, herstel 2, € 0,046 | 8/0/0, herstel 0,5, € 0,071 | - |
| monthly LinkedIn | 2/2/0, poort 92%, € 0,040 | 2/2/0, poort 100%, € 0,076 | - |
| monthly Microsoft | 14/0/1, € 0,061 | 14/0/0, € 0,156 | - |

De Gemini-kolom komt uit een aparte run onder safety retention op dezelfde sets; DeepSeek en Haiku
haalden daar 5/1/2 en 2/4/1 (weekly) en 3/3/2 en 3/3/2 (biweekly), dus de spreiding tussen runs is
groot ten opzichte van de verschillen.

Zwaar: Sonnet en DeepSeek op max beide 100% geldig en door de poort, dezelfde scenario's
(6/12/3 tegen 6/12/9 over 6 runs, dus DeepSeek met meer vals), € 0,62 tegen € 0,03. Beoordelaar
(het zware hoofdmodel, posities verwisseld): 83% consistent, 0 van 5 consistente oordelen voor
DeepSeek. Blinde lezing door onafhankelijke beoordelaars zonder modelnamen, drie lenzen per paar
(bruikbaarheid, juistheid, helderheid): 14 van 18 voor Sonnet (5 duidelijk), 4 licht voor DeepSeek,
alleen bij de maandelijkse sprintplanning. Bij DeepSeek genoemd: tegenstrijdigheden (Brand eerst
onbetrouwbaar, dan budget erheen), conclusies op afgeronde waarden, onbewezen claims.

Zoektermen (25 gelabelde demo-termen, 3 runs): modelpad 60/75 juist, 0 valse negatives, 5 gemiste
negatives, € 0,0013 per run; Jev 45/75, 0 valse negatives, 15 gemist, € 0,0011 per run.

Cascade (21 stappen, 1 run): zonder € 0,41, met € 0,22; met cascade 21 door de poort tegen 20 en
31 gemarkeerde getallen tegen 61. Goedkoop geaccepteerd: 6 stappen, waarvan de twee zware.

## Beperkingen

- Eén demo-klant, 2 herhalingen; de scenariotellingen zijn klein en springen tussen runs (zie de
  Gemini-run). Verschillen van een scenario zijn ruis.
- Elke stap krijgt de vastgelegde prompt: ketengedrag is niet gemeten (AGENTS.md).
- De beoordelaar op zwaar is ook deelnemer; daarom de blinde lezing ernaast.
- De kostenschatting per klant gaat uit van de cadansen hierboven en gemeten demo-runs.

Rapporten (niet in de repo): per ronde `rapport.md`/`rapport.json` uit de proefbank, met de
blinde teksten en sleutels.
