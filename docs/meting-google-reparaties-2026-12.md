# Meting: de vijf Google-reparaties (6 december 2026)

Verse demo-runs (weekly, biweekly, monthly Google, beleid safety_retention) op de code van commit e5ca3ed,
tegen de laatste runs van vóór de reparaties (6 december, 01:24-01:33 UTC). Beide gescoord op de sectie `full`
met dezelfde scorer (`scripts/score-evaluatieset.mjs --bestand ... --kanalen google --cadans <cadans>`), na de
twee scorerreparaties hieronder. Eén run per cadans: lees verschillen van één scenario als richting, niet als bewijs.

| Cadans | Vóór (gevonden/gemist/vals) | Na | Kosten vóór → na | Duur vóór → na |
|---|---|---|---|---|
| Wekelijks | 2 / 0 / 0 | 2 / 0 / 0 | € 0,175 → € 0,162 | 162 → 158 s |
| Tweewekelijks | 0 / 2 / 0 | **1 / 1 / 0** | € 0,215 → **€ 0,155** | 191 → **152 s** |
| Maandelijks | 2 / 2 / **1** | 2 / 2 / **0** | € 0,191 → € 0,171 | 159 → 154 s |
| **Samen** | **4 / 4 / 1** | **5 / 3 / 0** | **€ 0,58 → € 0,49 (-16%)** | |

## Wat er aantoonbaar verandert

- **Tweewekelijks vindt het budgetverlies van GRT.** Het impressieaandeel komt nu mee, en de oorzaak (budget of
  rang) wordt in code bepaald. Stappen zonder data roepen geen model meer aan: 28% goedkoper, 20% sneller.
- **Maandelijks geen actie meer op GRA** (S11 vals verdwenen): GRA ligt op koers en krijgt geen ingreep.
- **Sectorbenchmark:** het oude label "ruim onder sectorgemiddelde" (dat elke klant kreeg) is weg; de tweewekelijkse
  gebruikt nu "beter/slechter dan sector".
- **Kanaalgeheugen:** de Microsoft-hypothese ("greenhouse solutions" in "GRT Generiek (import)") komt niet meer voor
  in de verse tweewekelijkse (was 6 keer) en maandelijkse. De wekelijkse noemt hem nog, omdat hij in de opgeslagen
  maandanalyse van vóór de reparatie staat; de verse maandanalyse bevat hem niet, dus de volgende wekelijkse ook niet.
  Er is geen taak voor aangemaakt.

## Wat nog niet gevonden wordt

- S10 (GRT-aanloop achter vorig jaar) en S12 (GRN eerste editie) in de maand: de beurscontext komt wel binnen, maar
  het model benoemt het niet zo. Volgende stap voor de maandprompt.
- GRT-budgetverlies in de wekelijkse en GRA-rang in de tweewekelijkse: wisselend per run.

## Scorerreparaties in deze meting

- Het stille Google-scenario (Brand gezond) telde "Geen budgetverhoging voor ... GreenTech | Brand" als actie. Een
  ontkende ingreep wordt nu geneutraliseerd, zoals bij de gezonde entiteiten van Meta en LinkedIn.
- "Het verlies zit in positie (22%) en niet in budget (4%)" telde niet als impressieaandeel-context; nu wel.
Beide met een tegenvoorbeeld in `lib/eval/__demo_scenarios_test.ts`.
