# Spoor 2: AI-kosten en marge per pakket, en de gevaren

*Stand 6 december 2026, herzien na tegenlezing. Alleen gelezen: geen repo-wijziging, geen LLM-aanroep. Bedragen per maand, excl. btw. Bewijs als `bestand:regel` of als query op `llm_usage` / `generation_jobs`. Aannames zijn gemarkeerd met **(aanname)**. Rekenscript: `/tmp/claude-0/s/961196976727/scratchpad/vier/marge/reken.mjs`.*

## Samenvatting voor de eigenaar

1. **Bij normaal gebruik is de marge ruim: 69-93% per pakket.** Dat is na AI-kosten, de opslag van OpenRouter en betaalkosten, maar vóór support-uren. Het laagste punt is Professional met 200 accounts op 2 kanalen.
2. **Een account kost normaal €2,40 (1 kanaal) tot €7,63 (4 kanalen) aan AI.** Daarvan is €1,00-1,45 handmatig gebruik: rapporten, zoektermen, chat en deep dives. Dat deel is nooit gelogd en is dus een aanname.
3. **Echte accounts zijn iets duurder dan de demo, niet 70%.** Op de huidige modellen kost een echte Google-maandrun ~€0,14 meer, door langere zoektermtabellen. Dat is +10% op een Google-account.
4. **Het grootste margerisico is ongecontroleerd handmatig gebruik.** Bij Professional 200×2 zakt de marge door zwaar handmatig gebruik van ~65% naar 50%. Daar zit geen plafond per pakket op. Een aantal routes (deep dives, rapport, zoektermen, syntheses) heeft helemaal geen plafond.
5. **Een leeg OpenRouter-tegoed legt alle bureaus tegelijk stil.**
6. **Het 2e kanaal is gratis en kost €1,58 per account.** Dat is een bewuste prijskeuze (prijsadvies:66,87), maar de marge bij Scale en Professional op 2 kanalen hangt eraan.
7. **Voor adoptie en God View begrenzen de sync en de capaciteit, niet de AI.**
   - De Google-sync staat stil.
   - Meta, LinkedIn en Microsoft halen 3 tot 10 accounts per nacht.
   - Een "licht" account met alleen een maandanalyse kost €0,2-0,35.

---

## 1. Wat AI kost: elke plek in de code die een model aanroept

**Hoe de aanroepen lopen.**
- Alles gaat via `callNiveau` en `runStep` (`lib/analysis/helpers.ts:299,371`, `lib/analysis/llm-router.ts:173`).
- Prijzen per miljoen tokens (`lib/analysis/model-registratie.ts`):
  - Sonnet (zwaar): $2 in, $10 uit (`:129`).
  - Gemini (licht en midden onder safety retention): $0,75 in, $3,75 uit (`:135`).
  - DeepSeek (terugval): $0,17 in, $0,79 uit (`:121`).
- Zwaar heeft een denkbudget van 6.000 tokens plus 24.000 marge (`:156`). Gemeten dacht het model 8.000-18.000 tokens, dus een zware stap kost €0,10-0,25 (`docs/proefbank-uitslag-2026-12.md:130,149`).
- Een aanroep krijgt maximaal 3 pogingen, en elke poging wordt afgerekend (`lib/analysis/openrouter-client.ts:40,42`).
- Euro's worden in de code berekend als USD ÷ 1,08 (`lib/analysis/o2-targets-cost.ts:147,310`, "stand 2026-08-05"). De proefbank gebruikt dezelfde koers (`lib/eval/proefbank.ts:765,1041`).

**Query 1:** `SELECT sop_type, call_label, count(*), sum(cost_eur) FROM llm_usage GROUP BY 1,2`
- In `llm_usage` staan alleen weekly, biweekly, monthly, cross_channel(_weekly/_biweekly), eval, en 4 chatregels met `cost_eur` NULL.
- De handmatige functies hebben geen enkele rij met kosten. Dat wil niet zeggen dat ze nooit gebruikt zijn.
  - Het klantrapport draaide 2× met succes: op 16 april (14 s) en 13 november (88 s).
  - Het mislukte 2× op 23 augustus met "OpenRouter 401: Missing Authentication header" (`generation_jobs`, `job_type='report_generation'`).
  - Het werd niet gelogd, omdat `recordUsage` pas op 2026-12-04 in `app/api/client-reports/route.ts` kwam (`git log -S recordUsage`).

| Functie (bestand:regel) | Niveau, plafond zichtbaar antwoord | Hoe vaak | Kosten per gebruik | Bron |
|---|---|---|---|---|
| Weekly per kanaal (`app/api/analysis/weekly/route.ts:278-314`): 2× midden, stap 3 zwaar, 2 extractiestappen (`lib/analysis/extract-structured.ts:150,182`). Alleen de 30 duurste zoektermen (`:163-164`) | midden en zwaar | 4,33× per maand per kanaal | €0,17-0,26 | gemeten (proefbank-uitslag:145-148) |
| Biweekly per kanaal (`biweekly/route.ts:287-349`): 3× midden, stap 4 zwaar, extractie. Geen zoektermtabel | midden en zwaar | 2,17× per maand | €0,19-0,35 na de margefix | gemeten |
| Monthly per kanaal (`monthly/route.ts:1259…3435`), inclusief herstelrondes; bij Google is stap 13 zwaar | midden (+zwaar) | 1× per maand | €0,12-0,19 | gemeten |
| Cross-channel-synthese (`lib/analysis/cross-channel-synthesis.ts:670`), wacht op alle kanalen (`:613-619`) | zwaar, 2.000 tokens (`:570`) | 1× per maand per klant | €0,046 | gemeten (2 runs) |
| Lite-synthese (`cross-channel-synthesis-lite.ts:281`) | zwaar | **uit** (`auto-cross-channel-trigger.ts:65-76`) | €0 | — |
| Portfoliosynthese (`lib/analysis/portfolio-synthesis.ts:490`), automatisch na een maandrun bij Growth en hoger | zwaar, 2.200 tokens | zie hieronder | €0,10-0,30 **(aanname)** | niet gemeten |
| Master-synthese (`lib/decision/master-synthesis.ts:132,154`) | midden, 8.192 tokens, plus 1 herstelronde | handmatig | €0,02-0,06 **(aanname)** | niet gemeten |
| Klantrapport (`app/api/client-reports/route.ts:519,718,957`): zwaar voor de hoofdtekst (8.192 tokens), ook zwaar per kanaal en per land (2.048 tokens) | zwaar | handmatig | €0,15-0,30 bij 1 kanaal en 1 land; ~€1,0-1,5 bij 3 kanalen en 5 landen **(aanname)** | niet gelogd; 2 runs afgerond |
| Zoektermen (`search-terms/route.ts:339`), batches van 100 (`zoekterm-modelpad.ts:16,18`), aantal batches onbegrensd | licht, 8.192 tokens | handmatig | ~€0,02 per 100 termen; €0,2-0,6 per account (afgeleid) | deels gemeten |
| Deep dives op zwaar: bid-strategy `:174`, budget-allocation `:180`, impression-share `:137`, quality-score `:116`, rsa-insights `:121`, period-evaluation `:165` | zwaar | handmatig | €0,12-0,30; staart tot ~€1,2 **(aanname)** | niet gemeten |
| Deep dives op midden: landing-audit `:274`, meta-briefing `:239` | midden | handmatig | €0,02-0,06 **(aanname)** | niet gemeten |
| Meta-creatives vision (`meta-creatives/route.ts:131`), max 150 creatives per run (`:24`) | licht | handmatig | tot €0,5-1,5 per run **(aanname)** | niet gemeten |
| Chat (`app/api/chat/route.ts:269`), antwoord 1.500 tokens (`:47`), historie 20 berichten (`lib/chat/context.ts:249`) | midden | per beurt | €0,02-0,04 **(aanname)** | `cost_eur` NULL |
| Action-queue-rooktest (`process-action-queue/route.ts:55`), 16 tokens | licht | via de cron | ~€0 | — |
| **Geen AI:** Second Opinion (`lib/second-opinion/evaluator.ts` is deterministisch), alle PDF's, prognoses en doelen | — | — | €0 | code |

**Portfoliosynthese, hoe vaak.** De run slaat over als het nieuwste klantverhaal al gedekt is (`portfolio-synthesis.ts:484`). Hij vraagt minstens 2 klanten met een verhaal van hooguit 35 dagen oud (`:52-53`). Per maand draait hij dus hooguit één keer per afrondingsdag van een maandrun waarop een nieuw verhaal verschijnt.
- Draaien de maandruns via de cron (4 invocaties per nacht, 1 analyse per invocatie), dan komen ze over meerdere nachten binnen. Bij een bureau met 20 accounts zijn dat 5 tot 9 nachten **(aanname)**.
- Ik reken daarom met €3 normaal (~10-15 runs), €6 ongunstig en €10 slechtst per bureau **(aanname)**. De eerdere bovengrens van "20 keer" was niet beredeneerd en is vervallen.

**Wat hieruit volgt:**
- **Second Opinion (€250 per maand) kost geen AI.**
- **Het klantrapport is duur opgezet.** Elke kanaal- en landsectie gaat naar het zware model. Het aantal landen is onbegrensd: elk land met spend in de laatste 13 maanden krijgt een eigen aanroep (`client-reports/route.ts:805-825`).
- **De looptijd van het rapport is een risico.** De route heeft `maxDuration` 120 s (`:27`). De run van 13 november duurde 88 s. Bij meer kanalen en landen, of als het zware model lang denkt (naspeelaanroepen 128-182 s, proefbank-uitslag:131), kan hij afbreken nadat de kosten al gemaakt zijn. Dat is aannemelijk, niet waargenomen.

**Herstelrondes, terugval en mislukte runs.**
- Afkappen op max_tokens kostte één keer ~€0,61 en 10 minuten voor één stap (proefbank-uitslag:128). Na de margefix slaagden alle 3 de nameting-runs zonder terugval (`:132`). Hoe vaak het nu nog gebeurt, is niet gemeten. Voorstel 6 uit `docs/ai-kosten-besparing-2026-12.md:82-91` is niet gebouwd.
- **Query 2:** `SELECT left(error_message,60), count(*) FROM generation_jobs WHERE job_type='monthly_sop' AND status='failed' GROUP BY 1`. Uitslag: 33 mislukt tegen 129 afgerond.
  - ~21 runs strandden ná betaalde stappen: poort, "Step N is invalid", vastgelopen, opslaan mislukt.
  - ~12 kostten vrijwel niets: URL-fout, geen data, 400/404/429 van OpenRouter.
  - Dat is ~14% van de maandruns die betaald zijn zonder resultaat. Wat zo'n run precies kostte, is niet terug te zien: `llm_usage` heeft geen kolommen voor pogingen of `finish_reason`.

---

## 2. AI-kosten per account per maand

**Normaal.**
- Basis is de SR-meting van 6 december (proefbank-uitslag:151-155): €1,40 / €3 / €4,90 / €6,50 voor 1 tot 4 kanalen.
- Daar gaat €0,30-0,40 af bij meerdere kanalen (lite-synthese uit, kanaalcheckpoint weg, Microsoft-parser).
- Daar komt de cross-channel-synthese bij.
- Plus handmatig gebruik per account **(aanname)**: 1 rapport (€0,30-0,75), 1 zoektermrun (€0,30), 10 chatbeurten (€0,30) en een halve deep dive (€0,10).

**Ongunstig: een echt account in plaats van de demo, plus zwaar handmatig gebruik.**
- **Query 3b**, uitgesplitst per stap:
  ```sql
  SELECT CASE WHEN client_id LIKE 'demo%' THEN 'demo' ELSE 'echt' END k, step_label, model,
         count(*), avg(cost_eur), avg(prompt_tokens)
  FROM llm_usage WHERE sop_type='monthly' AND created_at >= '2026-08-17' AND created_at < '2026-08-20'
  GROUP BY 1,2,3
  ```
  - Per run: demo €0,118 en 55.801 invoertokens (21 runs), echt €0,201 en 251.924 (9 runs).
  - Die runs draaiden op Gemini Flash en Grok, niet op de huidige registratie.
  - Het verschil zit volledig in de invoer van goedkope stappen: Search Term A en B (75.000 tegen 9.300 tokens; €0,032 tegen €0,009) en Checkout (40.000 tegen 5.200).
  - De zware stap kost bij beide hetzelfde (€0,082 tegen €0,078).
- **Vertaald naar de huidige prijzen:** ~196.000 extra invoertokens × $0,75/M ÷ 1,08 ≈ **€0,14 per Google-maandrun**. Dat is +10% op €1,40, niet +70% zoals de eerste versie stelde.
- **Opbouw van het scenario:**
  - €0,14 extra voor Google, en hetzelfde voor Microsoft (die heeft ook zoektermen) **(aanname)**.
  - +15% op alle cadansen voor langere echte data **(aanname)**. Weekly en biweekly zijn nooit op een echt account gedraaid: query 4 hieronder geeft alleen demo-rijen. Weekly neemt maar 30 zoektermen mee, biweekly geen zoektermtabel, dus daar is het effect waarschijnlijk klein.
  - Een faalopslag van €0,04 per kanaal (~14% × een maandrun).
  - Zwaar handmatig gebruik **(aanname)**: rapporten met 5 landen, 40 chatbeurten, 2 deep dives en 3.000 zoektermen per account.

**Query 4:** `SELECT sop_type, CASE WHEN client_id LIKE 'demo%' THEN 'demo' ELSE 'echt' END, count(distinct run_key), … FROM llm_usage WHERE sop_type IN ('weekly','biweekly','monthly') GROUP BY 1,2`
- Echt: alleen monthly (12 runs, 18 juli tot 18 augustus).
- Demo: weekly (6), biweekly (5) en monthly (28).

**Slechtste geval.** Ongunstig × 1,25 (modelprijs of koers), plus één terugvalvoorval (€0,61) per account per maand **(aanname)**. Dit is een stapeling van aannames en geen realistische ondergrens. Het laat zien waar de bodem ligt als alles tegelijk tegenvalt.

| € per account per maand | 1 kanaal | 2 kanalen | 3 kanalen | 4 kanalen |
|---|---|---|---|---|
| Cadansen normaal | 1,40 | 2,73 | 4,63 | 6,18 |
| Handmatig normaal | 1,00 | 1,25 | 1,35 | 1,45 |
| **Totaal normaal** | **2,40** | **3,98** | **5,98** | **7,63** |
| Cadansen ongunstig (echt account) | 1,79 | 3,36 | 5,58 | 7,55 |
| **Totaal ongunstig** (+ zwaar handmatig) | **4,79** | **6,76** | **9,18** | **11,35** |
| **Totaal slechtst** | **6,60** | **9,06** | **12,09** | **14,79** |

**Lees het zo: in "ongunstig" is handmatig gebruik de grootste post (€3,00-3,80), niet de cadans.** Een echt account maakt de cadansen €0,4-1,4 duurder. Zwaar handmatig gebruik voegt €2,00-2,35 toe.

Per bureau komt daar bij Growth en hoger de portfoliosynthese bij: €3 / €6 / €10 **(aanname)**.

**Wisselkoers.**
- Alle gemeten euro's zijn USD ÷ 1,08. Het prijsadvies rekent met 1 USD = €0,86 (prijsadvies:49), oftewel ~1,16 USD per EUR.
- Is 1,16 de werkelijke koers, dan liggen alle AI-bedragen hier ~7% te hoog (factor 0,93).
- De actuele koers heb ik niet opgezocht. Ik laat de basis daarom op 1,08 staan; dat is de voorzichtige kant.

---

## 3. Vaste kosten en overige kosten (aanname; staat niet in de repo)

| Post | Per maand |
|---|---|
| Supabase Pro, plus een grotere compute dan Micro (supabase-rapport:11) | ~$25 + $15-50 |
| Vercel Pro, plus gebruik | ~$20 per zitplaats; het functiegebruik van routes van 130-600 s is niet gemeten |
| Domeinen, transactionele e-mail, Google Workspace (plan.md:273) | ~€20-55 |
| **Platformbreed** | **~€100-175** |
| Opslag van OpenRouter bij het opwaarderen van tegoed | 5,5% op de AI-kosten **(aanname, niet nagekeken)**; zit in de margetabel |
| Betaalprovider (Stripe of Mollie) | 2,5% van de omzet **(aanname)**; zit in de margetabel |
| Support- en founderuren | niet begroot. Het prijsadvies noemt ze "waarschijnlijk de grootste post in de pilotfase" (prijsadvies:231). **Niet in de marge hieronder** |

Bij 3 pilots (€897 omzet) is het vaste deel 11-20% van de omzet. Vanaf ongeveer 5 bureaus is het minder dan 5%.

---

## 4. Margetabel per pakket

Marge = omzet min AI × 1,055 (OpenRouter-opslag) min 2,5% betaalkosten. Vóór vaste kosten en support-uren.
- Omzet = de lijstprijs plus de kanaaltoeslag van €15 per account voor het 3e en 4e kanaal (prijsadvies:66,87-89).
- Aanname: de toeslag geldt voor alle accounts met dat kanaal. De drempel van €500 budget per kanaal (prijsadvies:91) zou hem lager maken.

| Pakket: accounts × kanalen | Omzet | AI normaal | Marge | AI ongunstig | Marge | AI slechtst | Marge |
|---|---|---|---|---|---|---|---|
| Pilot 5 × 1 (€299) | 299 | 12 | 93% | 24 | 89% | 33 | 86% |
| Start 10 × 1 | 349 | 24 | 90% | 48 | 83% | 66 | 78% |
| Start 10 × 2 | 349 | 40 | 85% | 68 | 77% | 91 | 70% |
| Start 10 × 4 | 649 | 76 | 85% | 113 | 79% | 148 | 73% |
| Core 20 × 1 | 749 | 48 | 91% | 96 | 84% | 132 | 79% |
| Core 20 × 2 | 749 | 80 | 86% | 135 | 78% | 181 | 72% |
| Core 20 × 3 | 1.049 | 120 | 85% | 184 | 79% | 242 | 73% |
| Core 20 × 4 | 1.349 | 153 | 86% | 227 | 80% | 296 | 74% |
| Growth 50 × 1 | 1.249 | 123 | 87% | 246 | 77% | 340 | 69% |
| Growth 50 × 2 | 1.249 | 202 | 80% | 344 | 68% | 463 | 58% |
| Growth 50 × 4 | 2.749 | 385 | 83% | 573 | 75% | 750 | 69% |
| Scale 100 × 1 | 1.999 | 243 | 85% | 485 | 72% | 670 | 62% |
| Scale 100 × 2 | 1.999 | 401 | 76% | 682 | 62% | 916 | 49% |
| Scale 100 × 3 | 3.499 | 601 | 79% | 924 | 70% | 1.219 | 61% |
| Scale 100 × 4 | 4.999 | 766 | 81% | 1.141 | 73% | 1.489 | 66% |
| Professional 200 × 1 | 2.999 | 483 | 81% | 964 | 64% | 1.330 | 51% |
| Professional 200 × 2 | 2.999 | 799 | **69%** | 1.358 | **50%** | 1.822 | **33%** |
| Professional 200 × 3 | 5.999 | 1.199 | 76% | 1.843 | 65% | 2.428 | 55% |
| Professional 200 × 4 | 8.999 | 1.529 | 80% | 2.275 | 71% | 2.969 | 63% |

**Zonder zwaar handmatig gebruik** (echt account, normaal handmatig):
- Professional 200 × 2 haalt **~65%** marge (AI €928). Ongunstig staat in de tabel op 50%.
- Het verschil van 15 procentpunt is het handmatige gebruik, en daar zit geen plafond per pakket op (§5, gevaar 4).
- Of 200 accounts elk 40 chatbeurten en 2 deep dives per maand krijgen, is twijfelachtig. Dit is een bovengrens voor zwaar gebruik **(aanname)**.

**Een gemengde portefeuille is realistischer** dan alles op 1 of alles op 2 kanalen. Aanname: 60% heeft 1 kanaal, 30% heeft 2, 10% heeft 3.

| Pakket | Omzet | Marge normaal / ongunstig / slechtst |
|---|---|---|
| Start 10 | 364 | 88 / 81 / 75% |
| Core 20 | 779 | 89 / 82 / 76% |
| Growth 50 | 1.324 | 84 / 74 / 65% |
| Scale 100 | 2.149 | 81 / 69 / 58% |
| Professional 200 | 3.299 | 77 / 60 / 47% |

Hoeveel kanalen echte accounts hebben, en met hoeveel budget, is onbekend. Het prijsadvies wil dat in de pilot meten (prijsadvies:233).

**Op de grens van de goedkoopste route** (Start bij 23 accounts, Core bij 40, Growth bij 87, Scale bij 166, Professional bij 400):

| Kanalen | Normaal | Ongunstig | Slechtst |
|---|---|---|---|
| 1 kanaal | 81-90% | 64-82% | 51-76% |
| 2 kanalen | 69-84% | 50-75% | 34-68% |

Het laagste punt is telkens Professional bij 400 accounts.

**Founding-tarief, 2 kanalen.** Aanname: de korting geldt over pakket en toeslag, met de bodem van €15 per account (prijsadvies:200).

| Pakket | Jaar 1 (−35%) | Marge normaal / ongunstig / slechtst | Jaar 2 (−15%) | Marge normaal / ongunstig / slechtst |
|---|---|---|---|---|
| Start 10 | €227 | 79 / 66 / 55% | €297 | 83 / 73 / 65% |
| Core 20 | €487 | 80 / 68 / 58% | €637 | 84 / 75 / 67% |
| Growth 50 | €812 | 71 / 53 / 37% | €1.062 | 77 / 63 / 51% |
| Scale 100 | €1.500 (bodem) | 69 / 50 / 33% | €1.699 | 73 / 55 / 41% |
| Professional 200 | €2.999 (lijstprijs) | 69 / 50 / 33% | €2.999 | 69 / 50 / 33% |

**Tegenstrijdigheid in het prijsadvies.**
- De lijstprijs van Professional is €2.999 voor 200 accounts, oftewel €14,995 per account. Dat ligt al op de bodem van €15.
- Professional krijgt dus géén founding-korting. Scale krijgt hooguit 25%, want met 35% zou het €13 per account worden.
- Het prijsadvies noemt voorbeelden alleen voor Start, Core en Growth (prijsadvies:198), dus botst het niet met zichzelf. Maar "35% jaar 1" geldt niet voor alle pakketten. Dat moet in het aanbod staan.

---

## 5. Gevaren

Tenzij anders vermeld is de impact gerekend in euro per maand op Core 20 × 1 kanaal (normaal €48 AI).

| # | Gevaar | Kans | Impact | Bewijs | Maatregel |
|---|---|---|---|---|---|
| 1 | Sonnet denkt meer dan in de meting | middel | Het denkwerk zit al in de €1,40 (proefbank-uitslag:149,153). Het risico is de spreiding: een zware stap kost €0,10-0,25, bij 7,5 zware stappen per account-kanaal per maand. Zit elke stap aan de bovenkant en lag de meting in het midden **(aanname)**, dan is dat tot ~+€0,5-0,6 per account-kanaal. Core 20×1: tot ~+€11 | proefbank-uitslag:130,149 | `reasoning_tokens` loggen; inspanning sturen (voorstel 9) |
| 2 | Modelprijs stijgt of het model verdwijnt | middel | Sonnet is ~55% van de cadanskosten (proefbank-uitslag:168). +50% prijs is ~+27% op de cadans. Core 20×1: ~+€8; Professional 200×2: ~+€150 | proefbank-uitslag:168 | Eerst de proefbank; prijsindexering in de voorwaarden |
| 3 | Veel accounts op 2 kanalen zodra Meta live is | middel, pas na livegang | Het 2e kanaal kost €1,58 per account extra (normaal), €1,97 (ongunstig), €2,46 (slechtst). Professional 200: +€316 / +€394 / +€492. Het 2e kanaal is bewust inbegrepen als waarde (synthese over kanalen, prijsadvies:66,87): dit is een prijskeuze, geen lek | §4 | Bezetting meten in de pilot; zo nodig toeslag of fair-use vanaf het 2e kanaal |
| 4 | **Ongecontroleerd handmatig gebruik** | middel | Normaal tegen zwaar handmatig scheelt €2,00-2,35 per account. Professional 200×2: ~€430 per maand, 15 procentpunt marge. Geen controle op dubbele runs. Misbruik met 100 zware runs per dag: €600-1.000 per maand **(aanname)** | `lib/analysis/uitgavenplafond.ts:265`: telt per bureau (`:205-233`), maar met één env-grens voor alle bureaus en standaard uit (`:35,55,97`). Aangeroepen in chat (`app/api/chat/route.ts:250`), weekly/biweekly/monthly (`:1277`/`:1458`/`:1985`) en de action queue (`process-action-queue/route.ts:128`, platformbreed). Niet op deep dives, zoektermen, klantrapport, master- en portfoliosynthese. `credit-costs.ts:75` is leeg | §7, punten 1-4 |
| 5 | Retries en terugval | laag (staart) | €0,61 per voorval (proefbank-uitslag:128). Na de margefix 0 voorvallen in 3 runs (`:132`); frequentie onbekend | proefbank-uitslag:128-132 | Voorstel 6; alarm bij een terugval op zwaar |
| 6 | Echte prompts zijn langer dan op de demo | hoog (gemeten, alleen de Google-maandrun) | ~€0,14 per Google-maandrun (+10% op een Google-account). Core 20×1: ~+€3. Op weekly en biweekly niet gemeten | query 3b | Invoer begrenzen (top-N zoektermen in monthly, zoals weekly al doet); voorstellen 4 en 7 |
| 7 | Mislukte maandruns die al betaald zijn | middel | ~14% van de maandruns (21 van ~150). ~€0,03-0,04 per account-kanaal | query 2 | Poortfouten (Step N invalid) eerder en goedkoper vangen; `finish_reason` loggen |
| 8 | Wisselkoers | middel | ±€5 per 10% koersverschil. Nu rekent de code met 1,08; bij ~1,16 zijn de bedragen 7% te hoog | `o2-targets-cost.ts:147`, prijsadvies:49 | `USD_PER_EUR` bijwerken; 10% buffer |
| 9 | **OpenRouter-tegoed op** | middel | Alle bureaus vallen tegelijk stil. Een 402 wordt niet opnieuw geprobeerd en heeft geen terugval. De stand is alleen in het beheerscherm te zien | `llm-error.ts:17-19,39,78` | Automatisch opwaarderen; alarm onder 20%; aparte sleutels voor productie en eval |
| 10 | Capaciteit van de geplande levering | zeker zodra de cron aangaat | 28 analyses per week via de cron: genoeg voor ~16 Google-account-kanalen. Eén Core-bureau met 20 accounts vraagt er ~35. Handmatige runs vallen hierbuiten, dus het is geen hard omzetplafond, wel een leverplafond. AI-kosten van de cron zelf: 28 × 4,33 × ~€0,20 ≈ **€24 per maand** | supabase-rapport:128-132; `vercel.json` (cron uit) | Wachtrij B3 |
| 11 | Een concurrent drukt de prijs | middel | Bij €10 per account op 2 kanalen: 56% normaal, 26% ongunstig, 2% slechtst | prijsadvies:49 | Ondergrens bij 70% marge: ~€15 (normaal) tot ~€26 (ongunstig) per account op 2 kanalen (§6). Lichte cadans als goedkope variant |
| 12 | Portfoliosynthese draait vaker dan nodig | middel (Growth en hoger) | €1-6 per bureau **(aanname)** | `portfolio-synthesis.ts:52-53,484` | 1× per maand na de laatste maandrun |
| 13 | Klantrapport: zwaar model per land, onbegrensd, binnen 120 s | middel | €0,3-1,5 per account; €2-4 per internationaal rapport; bij een time-out betaald zonder rapport | `client-reports/route.ts:27,718,805-825,957`; run 13 nov: 88 s | Kanaal- en landsecties naar midden; max 5 landen; als job draaien |
| 14 | Blinde vlek in de boekhouding | zeker | Kosten van handmatige functies onbekend; het rapport draaide zonder log | Migratie 113 ontbreekt live (geen `cost_usd`, `niveau`, `kosten_bron`); `cost_eur` is numeric(10,4), waardoor 150 rijen op 0 staan; 38 rijen NULL | Migratie 113 draaien vóór de pilot |
| 15 | Support-uren | hoog in de pilotfase | Niet gemeten; volgens het prijsadvies de grootste post | prijsadvies:231 | Uren per bureau bijhouden |

---

## 6. Rekenregel voor positionering op aantal klanten of seats (spoor 1)

De kosten schalen met **accounts × kanalen × cadans**, plus handmatig gebruik. Niet met het aantal gebruikers.

**Minimumprijs per account = AI × 1,055 ÷ (1 − doelmarge − 0,025):**

| Per account | 1 kanaal | 2 kanalen | 3 kanalen | 4 kanalen |
|---|---|---|---|---|
| 70% marge, normaal | €9 | €15 | €23 | €29 |
| 70% marge, ongunstig | €18 | €26 | €35 | €44 |
| 70% marge, slechtst | €25 | €35 | €46 | €57 |
| 80% marge, normaal | €15 | €24 | €36 | €46 |

**Seats.** Bij 30 accounts per seat op 2 kanalen **(aanname)** kost één seat €119 (normaal) tot €203 (ongunstig) of €272 (slechtst) aan AI. Een seatprijs vraagt dus om een fair-use-grens op accounts per seat.

**Adoptie en God View zonder margeverlies: een lichte cadans.**
- Alleen de maandanalyse per kanaal kost €0,12-0,19 (demo, gemeten). Op een echt Google-account was dat in augustus al €0,20-0,22 (query 3, max €0,2212); op de huidige modellen ~€0,26-0,33.
- Zo'n licht account kost €0,2-0,35. Dat kan onbeperkt in elk pakket, of voor €3-5 per account.
- Biweekly plus monthly kost ~€0,67 voor Google.

**Wat God View echt begrenst, is de data, niet de AI.** God View heeft gesynchroniseerde data nodig, geen analyses.
- De Google-sync staat sinds 17 april stil: `agency_connections` is leeg, met 1.540 mislukte runs (supabase-rapport:10,120-121).
- Werkt hij weer, dan haalt hij ~70 klanten per nacht.
- Meta, LinkedIn en Microsoft halen 3 tot 10 per nacht (supabase-rapport:129-131).
- Bureaus aanmoedigen om alle accounts te koppelen, levert zonder de wachtrij (B3) oude data op: bij 150 klanten gemiddeld 2 dagen, bij 1.000 klanten ~14 dagen oud.

**Het 2e kanaal.** Kost €1,58 per account (normaal) en is bewust inbegrepen. Wil je de marge bij Scale en Professional op 2 kanalen boven 70% houden in het ongunstige geval, reken dan ~€5-8 per account vanaf het 2e kanaal, of tel account-kanalen. Dat is een prijskeuze, geen noodzaak bij normaal gebruik.

---

## 7. Maatregelen

1. **Een plafond per bureau, per pakket**, in plaats van één env-waarde voor iedereen (`uitgavenplafond.ts:97`). Bijvoorbeeld 25-30% van de pakketprijs, met een waarschuwing bij 80%. Zet nu al een noodplafond voor het hele platform.
2. **`controleerPlafond` ook op de routes die nu vrij zijn:** de 8 deep dives, zoektermen, het klantrapport, de master-synthese en de portfoliosynthese.
3. **Fair use, in de voorwaarden en in de code:**
   - 1 handmatige herhaling per account per cadans per dag.
   - 10 deep dives per maand (Start en Core).
   - ~500 chatbeurten per maand.
   - 1 rapport per account per maand.
   - In de code een controle op dubbele runs; die ontbreekt nu.
4. **Credits invullen** (`credit-costs.ts:75`): kostprijs × 1,3-1,5.
5. **Klantrapport** naar midden voor kanaal- en landsecties, maximaal 5 landen, als job. **Portfoliosynthese** één keer per maand.
6. **Kanaalbezetting meten in de pilot.** Pas daarna beslissen over een toeslag vanaf het 2e kanaal.
7. **Tegoedbeheer:** automatisch opwaarderen, een alarm buiten het beheerscherm, aparte sleutels.
8. **Meetbaar maken:** migratie 113, plus pogingen, `finish_reason` en `reasoning_tokens`. In de pilot de kosten rapporteren per bureau, per functie en per account, en ook weekly en biweekly op een echt account meten.
9. **Prijsindexering** in de voorwaarden, en `USD_PER_EUR` gelijktrekken met de werkelijke koers.
10. **De besparingen achter een schakelaar** (−25 tot −35% bij meerdere kanalen) pas aanzetten na de proefbank.

---

## 8. Wat niet gemeten is

- **Alle handmatige functies:** nul rijen met kosten in `llm_usage`. Het klantrapport is 2× afgerond, maar niet gelogd.
- **Gebruiksfrequentie:** volledig aanname. Het scenario "ongunstig" wordt vooral door deze aanname bepaald.
- **Weekly en biweekly op echte accounts:** nooit gedraaid (query 4). Alleen de Google-maandrun is op echte klanten gemeten, op oudere modellen.
- **Kanaalbezetting en budget per kanaal** van echte bureaus.
- **Vaste kosten, betaalkosten, de opslag van OpenRouter en support-uren:** niets in de repo.
- **De actuele wisselkoers:** niet opgezocht.

---

## 9. Verwerking van de tegenlezing

| Opmerking | Oordeel | Wat ik heb gedaan |
|---|---|---|
| ×1,7 is niet overdraagbaar (andere modellen, verschil alleen op goedkope stappen) | **klopt** (query 3b: Gemini Flash en Grok; zware stap €0,082 tegen €0,078) | Vervangen door €0,14 per Google-maandrun, +15% algemeen **(aanname)** en een faalopslag. "Ongunstig" en "slechtst" zijn herberekend |
| Gevaar 1 telt dubbel | **klopt** (proefbank-uitslag:149,153) | Herschreven als spreidingsrisico; tot ~+€11 op Core 20×1 |
| Pilot-rij volgt het script niet | **klopt** | Tabel komt nu rechtstreeks uit `reken.mjs` |
| +€950 niet herleidbaar | **klopt** | Herberekend: €316 / €394 / €492 |
| €105 is de verkeerde eenheid | **klopt** | 28 × 4,33 × ~€0,20 ≈ €24 |
| Klantrapport is wel gebruikt | **klopt** (`generation_jobs`: 2 afgerond, 2 mislukt met 401; `recordUsage` sinds 2026-12-04) | Verwerkt in §1 en gevaar 13 |
| "84-96% over alle pakketten" botst met de tabel | **klopt** | Samenvatting zegt nu 69-93% normaal |
| €7,65 tegen €7,63 | **klopt** | €7,63 |
| Plafond ook in de action queue | **klopt** (`process-action-queue/route.ts:128`) | Verwerkt in gevaar 4 |
| Professional-omzet 3.000 tegen 2.999 | **klopt** (de bodem in het script gold ook voor de lijstprijs) | Bodem alleen bij founding; de lijstprijs staat op €2.999 |
| Wisselkoerscorrectie | **klopt deels** | Genoemd als correctie van −7% bij 1,16. Basis blijft 1,08, want de koers is niet opgezocht |
| Betaalkosten, opslag, support | **klopt** | 2,5% en 5,5% zitten in de marge; support staat apart als niet begroot |
| God View: syncgrens 3-10 per nacht en stilstaande Google-sync | **klopt** | Verwerkt in §6 en de samenvatting |
| Lichte cadans op demokosten | **klopt** | Echte waarde €0,20-0,22 (aug) en de huidige schatting toegevoegd |
| Gevoeligheid op kanaalbezetting ontbreekt | **klopt** | Tabel met een gemengde portefeuille toegevoegd **(aanname 60/30/10)** |
| Weekly en biweekly op echte accounts niet nagekeken | **klopt** | Query 4: er zijn geen echte weekly- of biweeklyruns |
| Mislukte runs niet vertaald naar kosten | **klopt** | Query 2: ~14% betaald zonder resultaat; faalopslag in "ongunstig" |
| "+70%" te stellig | **klopt** | Vervangen door: invoer 4,5×, meerkost ~€0,14 per run |
| "27-45% in het slechtste geval" is een stapeling | **klopt** | Zo benoemd; ongunstig zonder zwaar handmatig gebruik geeft ~65% bij Professional 200×2, in lijn met de 55-65% van de tegenlezer |
| 2e kanaal "levert niets op" | **klopt** | Herschreven als prijskeuze, risico pas na livegang |
| Gevaar 5: frequentie niet onderbouwd | **klopt** | Alleen het bedrag per voorval; frequentie onbekend |
| Gevaar 10: ondergrens op een andere marge | **klopt** | Ondergrens nu uit de 70%-tabel van §6 |
| Portfoliosynthese: 20× niet beredeneerd | **klopt** | Uitgelegd met `:52-53,484`; bovengrens vervallen |
| Capaciteit "zeker" en omzetplafond | **klopt** | Leverplafond van de geplande cron, die nu uit staat |
