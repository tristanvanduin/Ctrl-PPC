# Spoor 3: Meta en LinkedIn op Google-niveau, zonder echte koppeling

## Samenvatting voor de eigenaar

1. Op de demo vinden de maandanalyses van Meta (4/0/0) en LinkedIn (2/0/0) alles. Op de cadansen die het vaakst draaien zijn ze zwak: LinkedIn wekelijks 0/2, Meta tweewekelijks 1/3. Gelijk niveau moet per cadans gelden en niet alleen maandelijks.
2. De meetlat zelf is niet betrouwbaar genoeg om "gelijk niveau" aan te tonen:
   - Meta en LinkedIn hebben geen enkele mag-niet, dus "0 vals" is daar gegarandeerd.
   - Bij Google telt de scorer een juiste bevinding als vals: een rangprobleem bij GRA botst met S11. Dezelfde regel telt die bevinding ook als gemist onder S13.
   - Dit eerst repareren (stap 0).
3. **Zonder koppeling kan nu (3 tot 6 weken [aanname]):**
   - scorer en mag-niet's;
   - een seed met 13+ maanden historie in API-vorm;
   - verrijking per kanaal;
   - een zware maandstap.

   Dat verhoogt de analysekwaliteit en maakt hem meetbaar.
4. **Voorbereiding op live (2 tot 4 weken [aanname]).** De synclaag van Meta en LinkedIn wijkt op meerdere punten af van de officiële docs. Er schrijft bijvoorbeeld niets campagnenamen, en LinkedIn-id's zijn getallen en geen URN's. Contracttests op docs-voorbeelden vangen dat vóór de eerste klant.
5. **Kosten.** Een zware maandstap voor Meta en LinkedIn kost samen +€ 0,20 tot 0,50 per account per maand, bovenop de ~€ 4,90 bij drie kanalen. Wekelijks zijn Meta (€ 0,21) en LinkedIn (€ 0,26) nu al duurder dan Google (€ 0,18).
6. **Google is geen gouden standaard.** De sync stond van 17 april tot 14 november stil. Sinds 14 november faalt hij elke nacht voor alle 70 klanten op een ontbrekende koppeling. Of de 8 gads-klanten met een maandanalyse echte klanten zijn, staat niet vast.

Het volledige verslag staat in `/tmp/claude-0/s/961196976727/scratchpad/vier/kanalen.md`. De ruwe scoreruitvoer staat in `/tmp/claude-0/s/961196976727/scratchpad/vier/score.txt`.

**Werkwijze**
- Ik las code, repo-docs en de database (alleen SELECT), plus de officiële docs van Meta en LinkedIn.
- De scores komen uit `node scripts/score-evaluatieset.mjs --uit-db`. Dat script leest alleen.
- Niets gewijzigd, geen build, geen LLM-aanroep.
- **[aanname]** staat bij wat ik afleid zonder het te meten.

## Wat de tegenlezing veranderde

| Opmerking | Getoetst | Uitkomst |
|---|---|---|
| Google-sync faalde niet zeven maanden lang | `select status,count(*),min(started_at),max(started_at) from sync_runs where started_at>'2026-04-17' group by 1`: 4 keer success op 17 april, daarna niets tot 14 november; daarna 1.610 keer failed (14 november tot 6 december), 70 verschillende klanten | **Klopt, verwerkt** |
| De vals-score van Google komt deels uit de scorer | Uitvoer van de scorer, `lib/eval/demo-scenarios.ts:96-106` | **Klopt voor weekly, verwerkt**; monthly en biweekly zie hieronder |
| L5 gelegd tegen de verkeerde API-versie | `lib/linkedin/sync.ts:39`: `LINKEDIN_API_VERSION = "202608"` | **Klopt.** Zekerheid verlaagd; stap "versie toetsen of ophogen" toegevoegd |
| `meta_campaigns` is niet leeg | `select count(*) from meta_campaigns` = 6 (seed) | **Klopt, verwerkt**: de demo verbergt M2 |
| Er ontbreekt een splitsing tussen "zonder koppeling" en "live" | De vraag van de gebruiker | **Klopt.** Het stappenplan is gesplitst |
| De weekly- en biweeklyscores ontbreken | Scorer, 6 december | **Klopt, toegevoegd** |
| De kosten van pariteit zijn niet opgeteld | `docs/proefbank-uitslag-2026-12.md:145-147` | **Klopt, toegevoegd** |
| Dat de 8 Google-klanten echt zijn, staat niet vast | `select client_id,max(created_at) from sop_analysis_output where sop_type='monthly' group by 1` | **Klopt, verwerkt** |
| De betrouwbaarheid van de scorer is een risico | Zie de S11/S13-botsing | **Klopt.** Nu stap 0 |
| Wat nodig is om het niveau aan te tonen | — | **Klopt, toegevoegd** |
| L1 "hoog" is te stellig | Gelegd tegen een docs-voorbeeld, niet tegen een echte respons | **Klopt.** Verlaagd naar "waarschijnlijk" |
| M4 "13 jobs" zonder telling | `lib/meta/sync.ts:186` (4 niveaus), `:274-281` (7 breakdowns), `:225` (2 jobs voor de periode) | **Weerlegd: 13 klopt**, mits migratie 110 gedraaid is; anders 11. Telling toegevoegd |
| "14 / 4 / 3 routes" zonder bron | `ls app/api/analysis/` | **Deels.** De bron staat er nu bij; als kwaliteitsmaat geschrapt |
| Totale omvang ontbreekt | — | **Klopt, toegevoegd** |
| De claim over Meta Standard Access is niet onderbouwd | Geen passage geciteerd | **Klopt.** Nu **[aanname, te verifiëren]** |

## Kernoordeel

### 1. "Google-niveau" betekent vooral dat Google echte data heeft gezien. Ook dat staat op losse schroeven.

- **Maandanalyses.** Er zijn 8 gads-klanten met een maandanalyse:
  - 4 van 18 augustus;
  - de andere 4 van 8 april, 17 april (twee keer) en 18 juli.

  Of dit echte klanten zijn, staat niet vast. AGENTS.md (besluit van 6 december) spreekt van "alleen demo- en mockdata". **[open vraag voor de eigenaar]**
- **Google-sync:**
  - op 17 april 4 geslaagde runs;
  - van 17 april tot 14 november niets gestart;
  - sinds 14 november 1.610 mislukte runs over 70 klanten, ongeveer elke nacht allemaal. De melding is "geen credentials: het bureau heeft geen actieve Google Ads-koppeling" (`sync_runs.error_summary`).

  De sync stond dus stil en faalt nu op de koppeling. Hij faalde niet zeven maanden lang.
- **Meta en LinkedIn:**
  - 0 syncruns (`meta_sync_runs` en `linkedin_sync_runs` zijn leeg);
  - de enige koppelingen zijn de demokoppelingen, en die staan op `disabled`;
  - `docs/platformtoegang.md:3`: er draait geen enkele live koppeling.

### 2. Demoscores per cadans (laatste run per type, 6 december, gevonden/gemist/vals)

| Cadans | Google | Meta | LinkedIn | Microsoft (ter vergelijking) |
|---|---|---|---|---|
| wekelijks | 1/2/1 | 3/1/0 | **0/2/0** | 2/5/0 |
| tweewekelijks | 1/2/1 | **1/3/0** | 2/0/0 | 5/2/0 |
| maandelijks | 3/0/1 | 4/0/0 | 2/0/0 | 7/0/0 |
| scenario's in bereik | 5 | 4 (S1-S4) | 2 (S5-S6) | 7 |

Bron: `/tmp/claude-0/s/961196976727/scratchpad/vier/score.txt`.

Kanttekeningen:

- **Eén run per type.** Een verschil van één scenario is ruis **[aanname: geen herhaalde meting]**.
- **Meta en LinkedIn hebben geen mag-niet.** Voor S1-S6 bestaat er geen enkele (`lib/eval/demo-scenarios.ts`), dus "0 vals" kan daar niet anders uitkomen. S9 (Education buiten het ICP) staat onder `kanaal: "cross"` (`:91`) en telt dus niet mee voor `linkedin_*`.
- **De vals-score van Google komt deels uit de scorer:**
  - **Weekly.** S11 is als vals afgerekend op "**[MEDIUM] POSITIE-, GEEN BUDGETPROBLEEM: GRA | Search | US**". Dat is inhoudelijk de bevinding die S13 verwacht ("bij GRA op rang verloren", `:102-103`). De mag-niet van S11 (`:96`, GRA plus `ACTIE_OF_PROBLEEM`) rekent hem af. In dezelfde run telt S13 als gemist, omdat de regex van S13 "positie" niet kent (`:103`: alleen impressieaandeel, impression share, lost IS, budgetbeperking en rang). Eén juiste zin kost dus twee punten.
  - **Monthly.** Het geciteerde fragment van de S11-val gaat over "€550 zoektermverspilling in GRT | Search | NL". Of GRA verderop in die zin staat, is uit de uitvoer niet te zien. Ik heb het niet vastgesteld als scorerfout.
  - **Biweekly.** De vals hoort bij het stille scenario: "Het gecontroleerd opschalen van het budgetaandeel van GreenTech | Brand…". Dat is een actie op een gezonde campagne en volgens de definitie terecht vals.
  - Conclusie: "Google is op de demo zwak" is op de weekly-vals niet te bouwen. Op de gemiste S12 en S13 in weekly en biweekly wel.

### 3. De synclaag van Meta en LinkedIn wijkt af van de officiële docs

Vergeleken met de Microsoft-controle in fase 9, die 3 fouten ving. De fouten zijn op de demo onzichtbaar, omdat de seed de tabellen rechtstreeks vult. Een deel is zeker vanuit de code (M1, M2, L2, L3, L6). De rest is gelegd tegen documentatievoorbeelden, niet tegen een echte respons.

### 4. Het gat in de diepte van de analyse

- **Geen zware maandstap.** De maandanalyse van Meta en LinkedIn heeft 6 pijlers op midden, zonder zware synthese of sprintplanning: `finalizeChannelMonthlySynthesis` roept geen model aan (`app/api/analysis/monthly/route.ts:979-1060`). Google heeft wel een zware stap 13 (`:3434-3439`). Kosten per maandrun: € 0,12 tegen € 0,19 (`docs/proefbank-uitslag-2026-12.md:145-147`).
- **Verrijking alleen voor Google.** Zeven lagen draaien alleen daar (`ALLEEN_GOOGLE`, `lib/analysis/enrichment.ts:50-58`): benchmarks, wijzigingshistorie, leading indicators, geo, pmax, dimensiebeschikbaarheid en portfolio.
- **Specialistische routes** (`ls app/api/analysis/`):
  - Meta 4: meta-briefing, -creatives, -funnel, -signals;
  - LinkedIn 3: linkedin-funnel, -icp-fit, -signals;
  - Google 11 die op naam duidelijk Google-specifiek zijn: bid-strategy, display-scorecard, google-funnel, google-video, impression-share, pmax-scorecard, quality-score, rsa-insights, search-scorecard, search-terms, shopping-scorecard;
  - nog een paar die kanaalloos of twijfelachtig zijn (event-pacing, geo-*, landing-audit).

  Dit is een maat voor breedte, niet voor kwaliteit.
- **Korte demohistorie.** Meta en LinkedIn hebben 160 dagen (`scripts/demo/seed-demo-client.ts:251`, `ACCOUNT_DAGEN`), Google 23 maanden (`:114`). Pijler 1 vraagt een "13-maands trend", en op 160 dagen kan dat niet.
- **Lege demotabellen.** `meta_adsets`, `meta_adset_daily`, `meta_hourly_performance` en `meta_creative_patterns` hebben 0 rijen. `meta_campaigns` heeft er 6, uit de seed.

## Fouten in de synclaag, tegen de officiële docs

### Meta

| # | Bevinding | Bewijs | Zekerheid |
|---|---|---|---|
| M1 | `INSIGHTS_FIELDS` vraagt geen `campaign_id`, `adset_id` of `ad_id`. Volgens de Meta-docs komen id's niet mee als je een `fields`-lijst opgeeft. `entity_id` wordt dan null, en de dedupe laat per niveau per dag één rij over. | `lib/meta/sync.ts:43-52`, `lib/meta/transform.ts:94` | Hoog (code zeker, gedrag volgens de docs) |
| M2 | Niets in de app schrijft `meta_campaigns`, `meta_adsets`, `meta_ads` of `meta_creatives`; alleen de seed (`seed-demo-client.ts:610-611, 678-679`). Live heten campagnes dus hun kale id, zonder objective, budget of learning stage. De weekly leest `meta_adsets` (`app/api/analysis/weekly/route.ts:461`). **De demo verbergt dit**: daar staan 6 campagnes met naam. Al gemeld in de audit van augustus. | grep op schrijvers; `select count(*) from meta_campaigns` = 6 | Zeker |
| M3 | Een rapportjob mag maximaal 60 s duren (30 × 2 s). Meta noemt "up to an hour". | `lib/meta/sync.ts:109-125` | Hoog |
| M4 | Er wordt geen throttle-header (`x-fb-ads-insights-throttle`) gelezen en er is geen retry. Per account per nacht zijn het 13 async-jobs (11 zonder migratie 110), op het Limited-tier. | `lib/meta/sync.ts:94-142`, telling hieronder | Hoog |
| M5 | Het attributievenster staat niet vast. Sinds 12 januari 2026 geeft Meta `7d_view` en `28d_view` niet meer terug. | Meta-blog 16-10-2025 | Zeker over de API, impact **[aanname]** |
| M6 | Alleen purchase en lead tellen als conversie; custom conversions vallen erbuiten. | `lib/meta/transform.ts:25-37` | Hoog |

Telling bij M4, voor de dagrun (`lib/sync/kanaal-runs.ts:212-230`):
- `syncMetaDaily`: 4 niveaus (account, campaign, adset, ad) (`lib/meta/sync.ts:186`);
- `syncMetaBreakdowns`: 7 dimensies (`:274-281`);
- `syncMetaPeriodReach`: "twee async-jobs per run" (`:225`), maar alleen als `meta_period_reach` bestaat.

Samen 4 + 7 + 2 = 13.

### LinkedIn

| # | Bevinding | Bewijs | Zekerheid |
|---|---|---|---|
| L1 | De paden wijken af van de docs. De docs noemen `/rest/adAccounts/{id}/adCampaigns` en `/rest/adAccounts/{id}/creatives?q=criteria&campaigns=List(...)`; de code gebruikt `adCampaigns?q=search&search=(account:…)` en `creatives?q=criteria&campaign=`. | `lib/linkedin/entities.ts:163-169` | Waarschijnlijk; één Postman-call beslist |
| L2 | Een campagne-`id` is een getal (docs: `"id": 145282384`). De code gebruikt `String(c.id ?? c.urn)` als URN, dus de join met `pivotValues` valt stil weg. De test gebruikt een URN als id. | `lib/sync/kanaal-runs.ts:313`, `lib/linkedin/__linkedin_entities_test.ts:41` | Zeker over de code; het getal komt uit het docs-voorbeeld |
| L3 | Elk niveau krijgt de `campaigns=`-facet, ook ACCOUNT (met een account-URN) en CREATIVE (met creative-URN's). | `lib/linkedin/sync.ts:123-131`, `restli.ts:57-60`, `kanaal-runs.ts:324-328` | Hoog |
| L4 | `fields` mist `dateRange` en `pivotValues`. Alle voorbeelden in de docs nemen ze expliciet op; zonder worden datum en entiteit null. | `lib/linkedin/sync.ts:60-66` | Waarschijnlijk; één Postman-call beslist |
| L5 | `MEMBER_REGION` en `MEMBER_COUNTRY` staan niet in de pivotlijst van de huidige docs (lms-2026-11); daar staan alleen `_V2`-varianten. De code draait op `LINKEDIN_API_VERSION = "202608"` (`:39`), en die versie heb ik niet nagekeken. | `lib/linkedin/sync.ts:70-73` | Waarschijnlijk; tegen 202608 te toetsen, of de versie ophogen |
| L6 | Geen paginering op de entiteiten (standaard 100 per pagina, cursor met `pageToken`). adAnalytics heeft een plafond van 15.000 elementen, en een lange URN-lijst geeft 414. | `lib/linkedin/entities.ts:143-157` | Zeker bij meer dan 100 campagnes |
| L7 | De demografie wordt per dag opgehaald en opgeteld, terwijl de waarden benaderd zijn (drempel van 3 events, top-100 per dag). Live vertaalt niets de URN's naar labels: alleen de seed vult `linkedin_urn_labels`, dus "Education" (S9) verschijnt live als een code. | `lib/linkedin/sync.ts:180-221` | Zeker over de API, impact **[aanname]** |

LinkedIn levert ook velden die de code niet vraagt:
- `approximateMemberReach` en `audiencePenetration` (bij hooguit 92 dagen). Daarmee zijn frequentie en verzadiging te berekenen, terwijl de prompt zegt dat ze ontbreken.
- `externalWebsitePostViewConversions`, `qualifiedLeads`, `averageDwellTime`.
- De pivots `PLACEMENT_NAME`, `IMPRESSION_DEVICE_TYPE` en `CONVERSION`.

## Goedkeuringen volgens de repo

- **Live koppelingen.** Er draait er geen (`docs/platformtoegang.md:3`). Ik vond geen bewijs dat er iets is ingediend.
- **Meta, nog te regelen:**
  - Business Verification;
  - App Review voor Advanced Access op `ads_read`;
  - het Marketing API Access Tier "Full".
- **Verwijdercallback.** De Meta-verwijdercallback is gebouwd, maar migratie 112 is niet gedraaid (`meta_app_gebruikers` bestaat niet), dus de route geeft een 503.
- **Naamverwarring.** `docs/MASTERPLAN.md:377,1498` spreekt van "Meta MDP-goedkeuring". MDP is een LinkedIn-term; bij Meta heet het App Review.
- **LinkedIn.** De Advertising API moet nog aangevraagd worden; het Development tier volstaat voor alleen lezen. De doorlooptijd is niet gevonden.
- **[aanname, te verifiëren]** Met Meta Standard Access kan de app zonder App Review het adaccount lezen van wie een rol op de app heeft. Dan is de sync nu al op één eigen account te toetsen. Ik heb daar geen exacte passage voor geciteerd; eerst nalezen in de Authorization-doc.

## Stappenplan

Omvang: S ≤ 1 dag, M 2 tot 4 dagen, L 1 tot 2 weken (**[aanname]**).

### A. Zonder koppeling: verhoogt de analysekwaliteit nu en maakt hem meetbaar

| # | Stap | Omvang | Wat het aantoonbaar verbetert |
|---|---|---|---|
| A0 | **De scorer repareren.** Scenario's die elkaar uitsluiten vinden (S11 tegen S13: "GRA op rang" is een verwachte bevinding, geen actie bij een gezonde beurs), en synoniemen toevoegen (positie bij S13). Tegenvoorbeeldzinnen in `lib/eval/__demo_scenarios_test.ts`. | S-M | Geen juiste uitvoer meer als vals; voorkomt dat prompts de verkeerde kant op sturen (AGENTS.md) |
| A1 | **Mag-niet's voor Meta en LinkedIn**, pas na A0. De gezonde campagnes "Lifestyle Video B" en "GreenTech Lead Gen EU", plus 4 tot 6 scenario's per kanaal op basis van de docs. S9 laten meetellen voor `linkedin_*`. | M | Valse meldingen worden meetbaar; LinkedIn krijgt meer dan 2 scenario's |
| A2 | **Een seed in API-vorm**, door de echte transform, met 13+ maanden historie en gevulde adsets-, hourly- en campaign-groups-tabellen. Bij voorkeur zijn de scenario's niet door dezelfde hand ontworpen als de detectoren (`demo-scenarios.ts:3`). | L | De 13-maandstrend wordt toetsbaar; seed en sync kunnen niet uit elkaar lopen |
| A3 | **Wekelijks en tweewekelijks repareren.** LinkedIn weekly 0/2 (S5 form drop-off, S6 CPL-druk), Meta biweekly 1/3. Eerst kijken waarom de maandrun ze wel vindt en de wekelijkse niet. **[aanname: venster of prompt]** | M | Gelijk niveau op de cadans die de klant het meest leest |
| A4 | **Verrijking per kanaal** (benchmarks voor social, leading indicators), zodat `ALLEEN_GOOGLE` krimpt. | M | Minder "context ontbreekt" in de prompts |
| A5 | **Een zware synthese en sprintplanning** in de maandanalyse van Meta en LinkedIn, via de proefbank. | S-M | Gelijk aan stap 13 van Google |
| A6 | **UI-pariteit**: budgetscenario, jaaroverzicht, objective-scorecard. | M | Browserpoort groen |
| A7 | **Het niveau aantonen**: proefbank met 3 herhalingen per type (in plaats van één run), Meta en LinkedIn naast Google, op de gerepareerde scorer. | S plus LLM-kosten (alleen met akkoord) | "Gelijk niveau" wordt een meting in plaats van een indruk |

Totaal A: ongeveer 13 tot 30 werkdagen, 3 tot 6 weken **[aanname]**.

### B. Voorbereiding op live: levert pas iets op met een koppeling, maar voorkomt dat de eerste klant breekt

| # | Stap | Omvang | Wat het verbetert |
|---|---|---|---|
| B1 | Contracttests op de voorbeeldresponsen uit de docs, eerst rood; L5 tegen de versie die draait of na een bump. | S | Vangt M1, L1-L6 vóór de eerste koppeling |
| B2 | De synclaag repareren tot B1 groen is. | M | Echte rijen per entiteit in plaats van één rij per dag of niets |
| B3 | Een entiteitensync voor Meta en URN-labels voor LinkedIn. | M | Namen, objective, ad sets en ICP-labels live beschikbaar |
| B4 | Meta: pollen met backoff, de throttle-header lezen, retry, minder jobs. | S-M | Minder mislukte runs op grote accounts |
| B5 | Ontbrekende velden: LinkedIn reach, post-view en qualifiedLeads; bij Meta het attributievenster expliciet en custom conversions selecteerbaar. | M | Frequentie op LinkedIn; een conversiedefinitie gelijk aan die van Google |
| B6 | Eén live toets op een eigen Meta-account (geen LLM-kosten; akkoord van de eigenaar, en eerst de aanname over Standard Access verifiëren). | S | Meta van "LIVE-ONGETEST" naar één keer bewezen |
| B7 | De eigenaar vraagt toegang aan, parallel: migratie 112, Business Verification en App Review bij Meta, de Advertising API bij LinkedIn. | extern | Pas daarna kunnen klantaccounts koppelen |

Totaal B (zonder B7): ongeveer 9 tot 18 werkdagen, 2 tot 4 weken **[aanname]**.

Volgorde: A0 en A1 eerst, want zonder betrouwbare meetlat is elke andere verbetering niet aan te tonen. B1 is goedkoop en kan parallel.

## Kosten van pariteit tegen de marge

Gemeten per run, SR-beleid, één meting per type (`docs/proefbank-uitslag-2026-12.md:145-147`):

| Kanaal | wekelijks | tweewekelijks | maandelijks |
|---|---|---|---|
| Google | 0,18 | 0,22 | 0,19 |
| Meta | 0,21 | 0,19 | 0,12 |
| LinkedIn | 0,26 | ~0,30 zonder de fout van stap 4 (0,67 gemeten) | 0,12 |

- **Wekelijks** zijn Meta en LinkedIn al duurder dan Google. Over een maand (× 4,33) is dat ongeveer € 0,91 voor Meta en € 1,13 voor LinkedIn, tegen € 0,78 voor Google.
- **A5 (zware maandstap):** +€ 0,10 tot 0,25 per kanaal per maand. Een zware stap kost € 0,10 tot 0,25 (`:149`). Voor een account met Meta en LinkedIn is dat +€ 0,20 tot 0,50 bovenop ~€ 4,90, dus +4 tot 10%.
- **A4 (verrijking):** meer invoertokens per run. Ongemeten **[aanname: enkele centen per run]**.
- **A3:** kan de wekelijkse prompt langer of korter maken. De compacte weekly-prompt (stap 3 van Meta en LinkedIn, -65% invoer, achter een schakelaar) werkt de andere kant op, maar zit nog in meting.
- **Totaal [aanname]:** +€ 0,25 tot 0,70 per account per maand met Meta en LinkedIn. Te meten op de proefbank (A7) vóór het besluit.

## Kan pas met echte data

- de werkelijke attributieafwijking tussen kanalen;
- Advantage+ (velden niet geverifieerd);
- de kwaliteit van leadformulieren;
- de duur van async-jobs en throttling op echte accounts;
- de dekking van de LinkedIn-demografie;
- hoe streng de poorten zijn op echte ruis.

**Kanttekening.** Op een demo waarvan elk scenario per detector is ontworpen (`lib/eval/demo-scenarios.ts:3`), zegt 4/0/0 weinig over echte accounts. A2 en A7 verkleinen dat gat, maar sluiten het niet.

## Niet uitgezocht

- De score van `cross_channel` (1/18/0); dat hoort bij een ander spoor.
- De Meta-endpoint voor de activiteitenlog en de rate limits van het LinkedIn Development tier.
- Of de S11-val in de Google-monthly ook een scorerfout is (het fragment noemt GRT).
- De pivotlijst van LinkedIn-versie 202608.

**Bronnen**
- [LinkedIn Ads Reporting](https://learn.microsoft.com/en-us/linkedin/marketing/integrations/ads-reporting/ads-reporting)
- [LinkedIn Ads Reporting schema](https://learn.microsoft.com/en-us/linkedin/marketing/integrations/ads-reporting/ads-reporting-schema)
- [LinkedIn Create and Manage Campaigns](https://learn.microsoft.com/en-us/linkedin/marketing/integrations/ads/account-structure/create-and-manage-campaigns)
- [LinkedIn Create and Manage Creatives](https://learn.microsoft.com/en-us/linkedin/marketing/integrations/ads/account-structure/create-and-manage-creatives)
- [Meta Insights API](https://developers.facebook.com/docs/marketing-api/insights/)
- [Meta Insights best practices](https://developers.facebook.com/docs/marketing-api/insights/best-practices/)
- [Meta: ads insights api metric availability updates (16-10-2025)](https://developers.facebook.com/blog/post/2025/10/16/ads-insights-api-metric-availability-updates/)
- [Meta Authorization](https://developers.facebook.com/docs/marketing-api/get-started/authorization)
