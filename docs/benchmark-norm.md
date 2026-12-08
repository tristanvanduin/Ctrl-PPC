# Eén norm per analyse: sectorbenchmark of gelabelde vuistregel

Taak 10 uit de lijst van 7 december 2026. Gebouwd op 8 december 2026. Code: `bepaalNormBron` en de
benchmarkconstanten in `lib/prompts/sop-prompts.ts`; toets: `lib/prompts/__benchmark_norm_test.ts` en
blok 6 van `lib/analysis/__biweekly_vergelijking_test.ts`. Geen migratie, geen schemawijziging.

## Het probleem

De system prompt van elke Google-analyse bevatte een vast blok "Gezonde CTR / Conv. Rate / CPC" per
accounttype. In de invoer van dezelfde analyse stond (bijna altijd) de sectorbenchmarktabel uit
`benchmark_sectors`, en in de maand- en tweewekelijkse analyse ook de voorberekende sectorlabels. Die
twee spraken elkaar tegen. Met de rijen van `ecommerce_mid_ticket` (de sector van elke
ecommerce-klant zonder eigen sector):

- Search-CTR 3,0%: vast "gezond" (3%-8%), sector "slechter dan sector" (mediaan 4,5%; gelijk binnen
  4,275%-4,725%, ruim slechter vanaf 2,0%).
- Search-CPC €2,05: vast "te hoog" (€0,50-€2,00), sector "gelijk aan sector" (mediaan €2,0).

Op de demo zelf zijn de twee het toevallig eens (Search-CTR 5,27% en CPC €1,7 zijn "gezond" en
"beter dan sector"), dus een demorun liet het niet zien.

## De regel

De normbron van een analyse is `"sector"` of `"vuistregel"`, één per run (niet per stap of metriek).
`bepaalNormBron` geeft `"sector"` als de sectortabel van de verrijking niet leeg is, of als het
feitenblok minstens één sectorlabel heeft; anders `"vuistregel"`.

- **sector**: geen CTR-, conversieratio- of CPC-bereiken in de prompt; wel de alinea onder
  `### Norm voor CTR, conversieratio en CPC` die zegt dat de sectorbenchmark de enige norm is voor die
  drie KPI's, en dat een KPI zonder sectorwaarde of label alleen tegen historie en doel gaat.
- **vuistregel**: de bereiken staan er letterlijk, onder `### Algemene vuistregels voor CTR,
  conversieratio en CPC`, met de instructie ze "algemene vuistregel" te noemen, nooit "sector", en een
  vergelijking ermee nooit `benchmark_type "sector_benchmark"` te geven.
- De drempels en werkregels (PMAX-leerfase, IS-alarm, MoM-fluctuatie, CPA-schommeling, breuklijn,
  IS-target, volumegroei, maandeinde, seizoen, "Shopping en Search apart") staan er altijd.

## Gedrag per geval

| Geval | Normbron | Prompt |
|---|---|---|
| Google, tabel aanwezig | sector | geen bereiken; norm-alinea |
| Google, tabel leeg, labels > 0 (laag mislukt, labels wel) | sector | idem |
| Google, tabel aanwezig, 0 labels (bv. maand zonder klikken: alles "Niet beoordeeld") | sector | idem; er valt dan terecht niets te beoordelen, en een vuistregel naast de tabel zou weer twee normen geven |
| Google, tabel leeg, 0 labels | vuistregel | bereiken onder de gelabelde kop |
| Google weekly, laag mislukt (`failedLayers` bevat `sectorBenchmarks`) | vuistregel | idem; de tekst zegt "In de invoer van deze analyse staat geen sectorbenchmark", niet dat er geen bestaat |
| Google, sector zonder rijen of onbekende sector | vuistregel | idem |
| Aanroep zonder `normBron` (tests, legacy `buildMonthlyPrompt`) | vuistregel | idem |
| Meta, LinkedIn, Microsoft | n.v.t. | byte-gelijk aan vóór de wijziging; `normBron` en `sectorTabel` worden genegeerd |
| Maand, stappen 2-13 en herstelrondes | dezelfde als stap 1 | de normtabel (alleen CTR, conversieratio, CPC) staat in de system prompt van ELKE stap (zie onder) |

## Waar het in de routes zit

- Weekly Google (`app/api/analysis/weekly/route.ts`): `bepaalNormBron({ sectorTabel: enrichment.sectorBenchmarks })`,
  doorgegeven aan stap 1-3. De tabel staat in `sharedContext` van elke stap.
- Biweekly Google (`app/api/analysis/biweekly/route.ts`): tabel plus `aantalSectorlabels` uit
  `bouwBiweeklyVergelijking`, doorgegeven aan stap 1-4. Tabel en labels staan in `sharedContext`.
- Maand Google (`app/api/analysis/monthly/route.ts`, `POST`): tabel plus
  `comparisonFacts?.benchmarkLabels.length`, één `const normBron` vóór de eerste stap, doorgegeven
  aan alle zes de aanroepen van `buildMonthlyStepPrompt`, samen met `sectorTabel: normTabel`
  (`formatSectorBenchmarkTabel(..., { alleenNorm: true })` op dezelfde sector en rijen als de labels).

### Maand: de normtabel in elke stap

De volledige sectortabel en de labels staan in de user message van stap 1 alleen. Zonder meer hadden
stap 2 tot en met 13 in de sectorvariant geen norm meer voor CTR, CPC of conversieratio, terwijl juist
die stappen ze per match type, zoekwoord, creative en device beoordelen; vroeger stond daar de
vuistregel. Daarom zet `buildMonthlyStepPrompt` in de sectorvariant een normtabel onder de
norm-alinea, in elke stap. Per run gelijk, dus de cache-prefix binnen een run verandert niet.

Die normtabel heeft ALLEEN de rijen voor CTR, conversieratio en CPC (`NORM_METRIEKEN` in
`lib/analysis/expert-layers.ts`), zonder de rijen voor CPA en ROAS en zonder de margezin. Een eerdere
versie zette de volledige tabel in elke stap; dan stond in stap 2 tot 13, die vroeger alleen het doel
van de klant als norm voor CPA en ROAS hadden, ook "ROAS | ≤ 2x | 3.68x | ≥ 6x", en kon een campagne
met ROAS 4x bij een doel van 5x "beter dan sector" heten. Dat waren weer twee normen, nu voor andere
KPI's. De normtabel is ook korter dan de volledige (twee rijen en de margezin minder), wat in ~13 stappen
per run plus herstelrondes meetelt; `schatSopRunKosten` rekent de tabel niet apart mee.
In stap 1 staan de CTR-, conversieratio- en CPC-rijen daardoor twee keer (system prompt en invoer);
de labels blijven alleen in stap 1, en de alinea zegt dat labels, waar ze staan, voorgaan op een eigen
lezing van de tabel. De rijen voor CPA en ROAS uit de sector staan, net als vóór deze wijziging,
alleen in de invoer van stap 1.

### Weekly en biweekly: de extractie

De stapprompts van weekly en biweekly zijn vrije tekst; `benchmark_type` zet de extractie daarna
(`WEEKLY_FINDINGS_SYSTEM`, `BIWEEKLY_FINDINGS_SYSTEM`). Die krijgen het normblok niet, dus staat daar
één vaste regel bij: een vergelijking met een "algemene vuistregel" of met een richtwaarde van Meta,
LinkedIn of Microsoft is nooit `sector_benchmark`. De richtwaarden van die kanalen heten in hun prompt
"richtwaarden" en vielen dus niet onder "algemene vuistregel"; zonder die toevoeging kon "CTR 0,9% onder
de richtwaarde van 1%" nog steeds `sector_benchmark` krijgen. Geldt voor alle kanalen: de enige
wijziging die ook Meta, LinkedIn en Microsoft raakt, en alleen in de extractie (hun stapprompts zijn
byte-gelijk). T9b eist dat de drie records "richtwaarde" blijven heten; hernoemt iemand ze (beslissing
6), dan moet deze zin mee.

## Wat er zonder vervanger wegvalt (live stand 8 december 2026)

Gelezen uit `benchmark_sectors` en `client_settings` (64 klanten, 59 zonder sector; vijf met een eigen
sector: drie ecommerce-ticketsegmenten, fysiotherapie, retail_local). De sectortabel kent
`conversion_rate` alleen op accountniveau (`TABEL_VOLGORDE` in `lib/analysis/expert-layers.ts`).

| Accounttype (terugvalsector) | Sector geeft | Weggevallen zonder sectorvervanger |
|---|---|---|
| ecommerce_roas (`ecommerce_*_ticket`) | CTR en CPC per Search/Shopping, conversieratio account | Conv. Rate per Shopping/Search (1-3% / 2-5%) |
| ecommerce_cpa (`ecommerce_*_ticket`) | idem | niets wezenlijks (CTR gesplitst, conversieratio account) |
| leadgen_cpa (`leadgen_generiek`) | CTR, CPC, conversieratio (account) | niets wezenlijks (het Search-deel is meestal het account) |
| leadgen_volume (`leadgen_generiek`) | idem | idem |
| hybrid (`hybrid`) | CTR en CPC per Search/Shopping, conversieratio account | Conv. Rate per Shopping/Search (1-3% / 2-6%) |
| eigen sector `ecommerce_general` of `b2b_software` (nu geen klant) | CTR en conversieratio account, geen CPC | CPC-bereik; CTR per Search/Shopping |

Een KPI zonder sectorwaarde krijgt in de sectorvariant geen norm, alleen historie en doel (beslissing
1 hieronder). Wil de eigenaar de conversieratio per Search/Shopping wél normeren, dan hoort dat in
`benchmark_sectors` (rijen `conversion_rate_search`/`_shopping` plus `TABEL_VOLGORDE` en de labels),
niet terug als vuistregel naast de sector.

## Beslissingen, met reden

1. **Eén normbron per analyse, niet per metriek.** Per metriek terugvallen zou weer twee normsoorten in
   één prompt zetten en botsen met "Staat een KPI onder Niet beoordeeld, noem dan geen
   sectorvergelijking".
2. **Sector = tabel OF labels.** Beide zijn de sectorbenchmark in de invoer.
3. **Maand: één beslissing voor de hele run**, met de normtabel (CTR, conversieratio, CPC) in elke stap. Dat houdt ook de cache-prefix
   tussen stappen gelijk; de toets eist één declaratie en dezelfde argumenten in alle zes de aanroepen.
4. **Alleen de CTR-, conversieratio- en CPC-bereiken verdwijnen**; drempels en werkregels blijven.
5. **Standaard is "vuistregel"** voor elke aanroep zonder `normBron`, en dan met label. Dat een
   Google-route de parameter vergeet, vangt de routetoets (T10) af.
6. **Meta, LinkedIn, Microsoft byte-gelijk.** Ze hebben nooit een sectorbenchmark (de laag is alleen
   voor Google), dus geen tegenspraak. Hun blokken heten "richtwaarden", niet "algemene vuistregel".
   Dat wijkt af van de letter van de opdracht ("de vaste bereiken alleen als terugval, en dan
   expliciet gelabeld als algemene vuistregel"): **voor te leggen aan de eigenaar.** Relabelen is één
   zin per adapterrecord (`META_BENCHMARKS`, `LINKEDIN_BENCHMARKS`, `MICROSOFT_BENCHMARKS`) en T6 moet
   dan mee.
7. **Bereikregels letterlijk behouden** (ook kort tegen lang, zoals hybrid Search Conv. Rate 2-5% tegen
   2-6%), met één uitzondering: "afhankelijk van sector" achter de leadgen-CPC (€1,00 - €5,00) is weg,
   want onder de kop "algemene vuistregel" wees het juist weer naar een sector.
8. **Geen nieuwe module**: alles in `sop-prompts.ts`.
9. **Geen import van `SECTOR_LABELBLOK_KOP` in `sop-prompts.ts`**: de promptmodule importeert niets uit
   de rekenlaag; de toets (T9) legt de letterlijke kop ernaast.
10. **`buildMonthlyPrompt` niet verwijderd**, hoewel zonder aanroeper; hij krijgt de gelabelde vuistregel.
11. **Geen nieuwe waarde voor `benchmark_type`**: de prompt verbiedt alleen `sector_benchmark` bij een
    vuistregel-vergelijking; `null` blijft mogelijk.
12. **Het normblok kiest op het kanaal, niet op de referentie van het record**: een kopie van
    `MONTHLY_BENCHMARKS` met kanaal Google krijgt hetzelfde blok (getoetst), zonder kanaal is het Google.

## Bewijs en wat open is

- Eenmalige vergelijking vóór en na (niet gecommit): voor elk accounttype, kanaal en elke builder de
  prompts vóór en na, met de eisen: niet-Google byte-gelijk; Google-vuistregel = oud plus de kop, de
  inleidingszin en een lege regel; Google-sector = oud min de bereikregels plus kop, alinea en lege
  regel; zonder optie = vuistregel; extractie = oud plus de ene regel. 387 prompts vóór, 1067 na,
  1182 vergelijkingen, 0 fouten.
- Of het MODEL nu één norm hanteert, is alleen met een echte run te zien (geld, akkoord). Vóór de
  deploy kosteloos een nulmeting bewaren: `node scripts/score-evaluatieset.mjs --uit-db` (alleen
  lezen). De toetsset van de Google-weekanalyse is hier niet voor gebruikt en hoort dat niet te worden.
- Vastgelegde fixtures van vóór deze wijziging bevatten de oude system prompt; een proefbankvergelijking
  daarop meet deze wijziging niet.
