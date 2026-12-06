# Meting: verse Meta-weekanalyse met de besparingen aan (6 december 2026)

Na het aanzetten van `WEEKLY_COMPACT=aan` en `EXTRACTIE_LAAG=bevindingen` in Vercel: verse runs van de
Meta-weekanalyse op demo-greentech, lokaal (build van 614f34a, beleid safety_retention), elk via
`scripts/proefbank.ts --vastleggen --cadans weekly --kanaal meta_ads`. Twee runs met de schakelaars aan,
direct daarna twee runs met beide uit, op dezelfde data en dezelfde context. Gescoord met
`scripts/score-evaluatieset.mjs --bestand ... --kanalen meta --cadans weekly`. Kosten uit `llm_usage`
(sinds migratie 113 met niveau, duur en `kosten_bron = openrouter`).

| | Aan, run 1 | Aan, run 2 | Uit, run 1 | Uit, run 2 |
|---|---|---|---|---|
| Invoer stap 3 (tokens) | 17.702 | 16.542 | 51.557 | 51.447 |
| Kosten stap 3 | € 0,103 | € 0,109 | € 0,142 | € 0,166 |
| Kosten hele run | € 0,148 | € 0,156 | € 0,181 | € 0,208 |
| Gevonden / gemist / vals | 1 / 3 / 0 | 1 / 3 / 0 | 1 / 3 / 0 | 1 / 3 / 1 |

**Uitkomst.** Invoer van stap 3 -67%, kosten van stap 3 -31%, kosten van de hele weekrun -22% (gemiddeld
€ 0,152 tegen € 0,195). Geen kwaliteitsverlies: beide varianten vinden alleen S2, de uit-variant gaf één
keer een valse actie op het stille scenario. De besparing per stap is kleiner dan het tokenverschil, omdat
het denkwerk en de uitvoer van het zware model gelijk blijven.

## Waarom de score lager is dan vanochtend (3 / 1 / 0)

Niet door de schakelaars: de controleruns zonder schakelaars scoren even laag. Twee dingen in de context
veranderden tussen de nulmeting (01:34) en nu, en S1, S3 en S4 (de creatives Hero Video A, Static Banner C,
Product Carousel D) kwamen vanochtend alleen via die context in de prompt van stap 3:

1. **Een nieuwe Meta-maandanalyse** (de hermeting van vandaag) met een andere hoofdlijn (LPV naar ATC
   Funnel). De creative-punten staan er niet meer in de getoonde selectie.
2. **"Nog open van je vorige runs"** (`lib/analysis/monthly-handoff.ts`) toont de eerste N aanbevelingen
   van eerdere weekruns, open eerst en dan op datum. Alle runs van vandaag hebben dezelfde datum, dus de
   volgorde daarbinnen is die van het invoegen; elke meetrun voegde punten toe ("en nog 12 andere", later
   16) en drukte de creative-punten uit beeld. In productie draait de weekanalyse eens per week, dus dit is
   vooral een meetartefact, maar het laat een zwakte zien: bij gelijke datum telt de prioriteit niet mee.

Om de weekanalyse op creatives te meten, moet de context gelijk zijn: afspelen op een vastgelegde set
(`--afspelen`), of een verse run vergelijken met een controlerun direct ernaast, zoals hier.

Kosten van deze meting: ongeveer € 0,70 (vier runs).

## Vervolg: de creative-tabel in stap 2 (6 december 2026, avond)

Stap 2 van de Meta-weekanalyse krijgt sindsdien een voorberekende creative-tabel uit de data
(`lib/analysis/meta-creative-tabel.ts`: per advertentie frequentie, CTR-trend, rankings en hook/hold rate,
met de drempels van de bestaande Meta-signaalcode), en de systeemprompt van stap 2 volgt die tabel. Twee
verse runs op dezelfde dag en dezelfde context als hierboven, schakelaars aan:

| | Run 1 | Run 2 | Ter vergelijking (aan, middag) |
|---|---|---|---|
| Gevonden / gemist / vals | **4 / 0 / 0** | **4 / 0 / 1** | 1 / 3 / 0 |
| Invoer stap 2 / stap 3 (tokens) | 9.430 / 17.752 | 9.176 / 17.235 | 8.766 / 17.702 |
| Kosten hele run | € 0,162 | € 0,151 | € 0,148 |

S1, S3 en S4 komen nu uit de data en niet uit het geheugen. De valse treffer in run 2 (GRA | Awareness US:
"houd de open taak dagbudget +25% aan" tot de conversiesprong van +150% is nagegaan) staat ook in de
controlerun van de middag zonder creative-tabel; hij komt uit de open punten van de meetruns van die dag.
Kosten van deze twee runs: ongeveer € 0,31.
