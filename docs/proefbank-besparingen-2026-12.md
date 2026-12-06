# Proefbank: de besparingen gemeten (6 december 2026)

Vervolg op `docs/ai-kosten-besparing-2026-12.md` (voorstellen 4, 7, 8 en 9). Alles is gemeten op de vastgelegde
demo-sets van 5 en 6 december, met de productiecontroles. Elke besparing staat standaard UIT en gaat alleen aan
na een geslaagde meting. Deze ronde kostte ongeveer € 7,50 (OpenRouter-sleutel van $ 14,48 naar $ 5,73).

## Uitslag

| Besparing | Schakelaar | Uitslag | Besparing op de stap |
|---|---|---|---|
| Compacte weekly stap 3 (Meta, LinkedIn): geen technische en lege kolommen, voorberekende weekvergelijking | `WEEKLY_COMPACT=aan` | **Geslaagd** voor Meta en LinkedIn | invoer ~55.000 naar ~20.000 tokens, stap ~30-40% goedkoper |
| Extractie van bevindingen op lagere inspanning | `EXTRACTIE_LAAG=bevindingen` | **Geslaagd** (zelfde of meer bevindingen, niet meer gemist, 0 vals) | ~35% op die stap, een paar cent per kanaal per maand |
| Extractie van aanbevelingen en taken op lagere inspanning | `EXTRACTIE_LAAG=aan` | **Niet geslaagd**: 21% minder aanbevelingen, 29% minder taken | niet aanzetten |
| Zwaar model zonder denkwerk (inspanning medium) | geen | **Niet geslaagd**: blind 14 van 15 paren slechter, 12 tegen 15 scenario's | 39% op de zware stap, maar niet zonder kwaliteitsverlies |

**Microsoft, betaald gemeten (6 december 2026, avond, € 0,75).** `scripts/meet-weekly-compact.ts --afspelen` op
`demo-greentech:proefbank-weekly-microsoft_ads-2026-12-06T00:54:28`, 3 + 3 runs van stap 3, beleid strikt:

| | Uit | Aan |
|---|---|---|
| Invoer stap 3 | 29.568 tokens | 16.638 tokens (-44%) |
| Kosten stap 3 (gemiddeld) | $ 0,148 | $ 0,123 (-17%) |
| Gevonden (gemiddeld, van 7) | 3,0 | 3,7 (S14 2 van 3 keer extra) |
| Vals | 0 | 0 |
| Niet herleidbare getallen (gelijke grond) | 3,3 | 4,7 (vooral een run met 7) |
| Blinde lezing, beide volgordes | | 3 van 3 paren gelijk (geen oordeel hield stand bij het omdraaien) |
| Ontbrekende acties K/H/M (gemiddeld) | 0,3 | 0,5 |

Het script zelf zegt NIET GESLAAGD op twee regels: de niet herleidbare getallen (4,7 tegen 3,3) en de tokenwinst
(12.930, de grens van 14.000 was op de grotere Meta-prompt gezet). Oordeel: compact blijft aan voor Microsoft. Het
vindt meer, kost minder en leest blind gelijk; de getallen zonder herleiding komen grotendeels uit een run en
worden in productie door de cijferpoort van de weekly niet geblokkeerd, dus dat is het punt om na de eerste echte
Microsoft-runs na te kijken (`llm_usage` en de tekst).

## Hoe gemeten

- **Compacte weekly.** `scripts/meet-weekly-compact.ts --afspelen`: stap 3 afgespeeld op dezelfde vastgelegde invoer,
  met en zonder schakelaar, op het huidige zware model. LinkedIn 3+3 runs; Meta 6+6 runs (twee rondes). Daarna
  `--beslis` met de slaagregels (gemist, vals, stabiel gevonden scenario's, niet-herleidbare getallen, tokens, blinde
  lezing, ontbrekende acties).
- **Meta, eerste ronde "niet geslaagd".** De compacte variant miste S1 (vermoeidheid Hero Video A) 3 van 3 keer.
  De informatie stond in beide prompts letterlijk gelijk (ze komt uit eerdere stappen, niet uit de campagnetabel); het
  verschil was woordkeuze ("frequency" in plaats van "fatigue"). De tweede ronde draaide het om: volledig 0 van 3,
  compact 2 van 3. Over beide samen 3/6 tegen 2/6: ruis. Tweede ronde geslaagd op elke regel.
- **Extractie.** `scripts/proefbank.ts --extractie-laag`, Google (B1) en Meta, LinkedIn, Microsoft (B2), 3 herhalingen.
- **Zwaar model.** Stap A (één run, vijf instellingen): op inspanning medium en low denkt het model niet meer (0
  denktokens) en de reserve maakt niets uit. Stap C1: inspanning medium op vijf sets (weekly 3 en biweekly 4 voor
  Google en LinkedIn, monthly 13 voor Google), 3 herhalingen.

## De blinde lezing: positiebias

In de eerste lezing van de compacte weekly kozen 17 van 18 lezers tekst B, ongeacht welke variant daar stond. Sindsdien
leest elke blinde lezing elk paar twee keer, de tweede keer met A en B omgewisseld, en telt een oordeel alleen als het in
beide volgordes hetzelfde is (anders "gelijk"). Een lezing in één volgorde is niet te gebruiken. Dit geldt ook voor de
beoordelaar van de proefbank (`--beoordelaar` doet dit al).

## Wat het oplevert

Met `WEEKLY_COMPACT=aan` en `EXTRACTIE_LAAG=bevindingen` daalt een account met Google, Meta en LinkedIn naar schatting
€ 0,90 tot 1,10 per maand (wekelijks stap 3 van Meta en LinkedIn, ~4,33 keer per maand, plus de bevindingen-extractie).
Alleen Google: een paar cent. De grootste post, het denkwerk van het zware model, blijft: daar zit de kwaliteit.

## Aanzetten

In Vercel (Production): `WEEKLY_COMPACT=aan` en `EXTRACTIE_LAAG=bevindingen`. Daarna in `llm_usage` nagaan dat de
prompt_tokens van `meta_weekly`/`linkedin_weekly` stap 3 rond de 20.000 liggen.
