# Spoor 1: positioneren op klanten/seats, adoptie en God View

*Stand 6 december 2026, versie 2 (na tegenlezing). Alleen gelezen: repo, database (alleen SELECT), web. Geen LLM-aanroepen, niets gewijzigd. Bedragen per maand, excl. btw. **Aanname** staat erbij waar iets niet gemeten of gelezen is.*

## Samenvatting voor de eigenaar

- Het prijsadvies maakt kleine accounts onrendabel om erin te zetten: €25-30 per extra account (`docs/prijsadvies-2026-12.md:74-75`) tegen een waarde van €25-35 (`:28`). Dat is precies het gedrag dat je wilt voorkomen.
- Advies: **prijs op analyses, niet op klanten of seats.** Een account zonder analyse (data-account) kost geen AI. Een goedkope maandstand (~€6, **aanname**) maakt kleine accounts de moeite waard. Volle analyse blijft op de ladder van het prijsadvies.
- **Maar "onbeperkt" kan nu niet.** De schaarste zit niet in AI, maar in de nachtsync. Die haalt ~70 Google-klanten per nacht, en er zijn er al 70. Meta en LinkedIn halen er 3-10 (`scratchpad/supabase-rapport.md:129-131`). Data-accounts gratis maken zonder sync-wachtrij (B3) belast juist de beperking die al vol zit. Begrens ze dus op synccapaciteit, en voorlopig alleen op Google.
- **God View wacht op bureaus, niet op accounts.** De poort is 4 bureaus per cel (`lib/benchmark/cel.ts:47`). Vandaag heeft **geen enkel echt bureau** opt-in: de twee bureaus met opt-in zijn allebei demo, en het enige echte bureau (70 accounts) heeft geen opt-in.
- **Risico van het advies: kannibalisatie.** Een bureau dat onder het prijsadvies alle 40 accounts volledig zou nemen (€1.249), kan onder model A 30 accounts op de maandstand zetten (€529). Elk verschoven account kost €19-24 omzet. Er zijn 3-4 nieuw toegevoegde maandaccounts nodig om één verschoven account goed te maken. Dat moet in de pilot gemeten worden en vraagt een vangrail (budgetregel of hogere maandprijs).
- De marges hieronder zijn **contributiemarges na AI**, geen brutomarges. Infrastructuur, betaalprovider, support en onboarding zitten er niet in.

---

## In het kort

1. **Het adoptieprobleem zit in de eigen prijslogica, niet in de positionering.** Het prijsadvies waardeert een klein Google-account op €25-35 per maand (`docs/prijsadvies-2026-12.md:28`) en vraagt €25-30 per extra account (`:74-75`). Voor een klein account is dat 70-120% van de waarde: een rationeel bureau laat die accounts eruit.
2. **Het gedrag bestaat al in de code, het product nog niet.**
   - Dekking en telling gaan alleen over accounts met automatische analyse (`accounts.sops_enabled`, `lib/tenancy/sop-dekking.ts:61-75`; prijsadvies `:97`).
   - Een account zonder analyse zit in de synclijst (`app/api/sync/cron/route.ts:79`, geen filter op `sops_enabled`).
   - God View leest alle accounts van bureaus met opt-in (`lib/benchmark/god-view-data.ts:21-24`).
   - Er is nog geen telling van data-accounts, geen fair-use-teller en geen eigen syncfrequentie. In God View telt vandaag **geen enkel echt account** mee, want het enige echte bureau heeft geen opt-in (query 2).
   - De Google-sync zelf staat sinds 17 april stil, omdat de koppeling ontbreekt (`supabase-rapport.md:120-122`, B2). Ook "synct mee" is dus code-gedrag, geen bewezen dataflow.
3. **Meer accounts per bureau opent God View niet.** De harde poort is `MIN_BUREAUS = 4` per cel (`lib/benchmark/cel.ts:47`). Er zijn 3 bureaus: 1 echt zonder opt-in, 2 demo met opt-in. "Alles erin" maakt cellen dieper en representatiever, maar de poort gaat pas open met meer echte bureaus die opt-in geven.
4. **Advies: model A, "Al je klanten erin, je betaalt voor de analyses".**
   - Data-accounts zonder meerprijs, **begrensd op synccapaciteit** en voorlopig alleen Google.
   - Een maandstand van ~€6 (**aanname**).
   - Volledig ritme op de bestaande ladder.
   - Standaardritme op budget (het mechanisme uit model C), als vangrail tegen kannibalisatie.
   - Benchmark alleen met expliciete opt-in (give-to-get).
   - Geen seats als prijsas.
5. **Wat eerst moet:**
   - **De sync (B3).** Dat is de bindende grens.
   - **De analysecron.** 28 analyses per week is een **instelling** (4 invocaties per nacht × `limit` 1 × 7) met een bekende knop: verbreed het venster (`app/api/cron/trigger-sops/route.ts:76-78`, `:119-122`). De echte grens is niet gemeten. De cron staat bovendien nog niet aan.
   - **De rijlimiet (B5).** Die gaat rond 79 Google-klanten per bureau in.
   - **Een plafond op handmatige runs.**

---

## 1. Wat de markt doet om "alles erin" te krijgen

| Tool | Prijsas | Wat onbeperkt is | Relevantie | Bron |
|---|---|---|---|---|
| **Swydo** | per databron (één advertentieaccount op één platform = 1 bron); eerste 10 in basisprijs (~$69), daarna $4,50 (11-100), $3 (101-500), $2 (501+) | klanten, gebruikers, dashboards, rapporten | De marginale prijs van een klein account is laag en daalt met volume. Inactieve koppelingen tellen wel mee. Swydo is rapportage, geen AI-analyse. | https://www.swydo.com/pricing ; https://help.swydo.com/en/articles/5385312-pricing-in-swydo ; https://help.swydo.com/en/articles/6668342-faq-billing-data-sources |
| **Whatagraph** | broncredits (1 gekoppeld account = 1 credit) | gebruikers, rapporten | Zelfde as als Swydo. Bronnen spreken elkaar tegen over bijkopen zonder upgrade. | https://whatagraph.com/pricing ; https://help.whatagraph.com/en/articles/12164618-whatagraph-plan-overview |
| **DashThis** | dashboards, sinds 2026 ook databronnen | gebruikers | In 2026 van "onbeperkt bronnen" naar een limiet per plan: onbeperkt was niet houdbaar. | https://dashthis.com/blog/new-pricing-2026/ ; https://dashthis.com/pricing |
| **AgencyAnalytics** | per klant (~$20 bij jaarbetaling, volgens derden); de officiële pagina niet kunnen bevestigen | stafgebruikers (volgens derden) | Per-klantmodel: werkt tegen "alles erin". | https://agencyanalytics.com/pricing ; https://blog.coupler.io/agencyanalytics-pricing/ |
| **Optmyzr** | **beheerd advertentiebudget** ($25k-$500k+ per maand), jaarplafond tegen seizoenspieken | accounts binnen het budget | Een klein account kost vrijwel niets extra. | https://www.optmyzr.com/headless-pricing-v2/index.md ; https://help.optmyzr.com/en/articles/11503422-subscription-overages-and-billing-faqs-new-pricing-june-2025 |
| **Opteo** | accounts én budget: Basic 10/$25k/$129, Professional 25/$100k/$299, Agency 75/$250k/$499 | — | Bij overschrijding wordt het product grotendeels geblokkeerd ("Plan Limit Exceeded"). Zo moet het niet. | https://opteo.com/docs/en/articles/11705298-understanding-opteo-plan-limits ; https://opteo.com/pricing |
| **Semrush Agency Growth Kit** | aantal klanten: 5 / 15 / 40, hard plafond (volgens een derde) | — | Harde muur, werkt tegen adoptie. | https://www.semrush.com/features/agencies/ ; https://www.activepieces.com/blog/semrush-pricing-2026-plans-add-ons-and-extra-users |
| **HubSpot** | betaalde "core seats"; **view-only seats gratis en onbeperkt** | kijkers | Seats als prijsas, met gratis kijkers voor brede adoptie. | https://www.hubspot.com/company-news/announcing-upcoming-changes-to-hubspots-pricing ; https://www.hubspot.com/pricing/suite |
| **Varos** | benchmark gratis in ruil voor gekoppelde data (give-to-get); geen officiële prijspagina gevonden | benchmarkdashboard | Het enige voorbeeld van data voor benchmark als ruil. Precies het God View-mechanisme. | https://varos.com/how-varos-works ; https://www.g2.com/products/varosai/reviews |

**Wat ertoe aanzet om alles erin te zetten:**
- **Een lage of dalende marginale prijs per klein account** (Swydo $2-4,50, Optmyzr ~0 binnen de klasse). Een vaste prijs per account (AgencyAnalytics, het prijsadvies) of een harde muur (Semrush, Opteo) werkt ertegen.
- **Gratis wat geen kosten maakt** (HubSpot: kijkers; Varos: benchmark voor data). Bij Ctrl PPC maakt een data-account geen AI-kosten, maar wel synckosten, en de sync is vol (§3).
- **Waarschuwing uit de markt:** DashThis schrapte "onbeperkt bronnen" in 2026. "Onbeperkt" heeft een grens nodig die vooraf in de voorwaarden staat. Dat sluit aan bij de eigen regel in `lib/marketing/tiers.ts:69-72`: "Unlimited" is daar op 4 december weggehaald omdat er geen voorwaarden zijn die het dragen.

**Marktbewijs voor de bedragen ontbreekt.** Er is geen bron voor de €6 maandstand, en geen bewijs dat bureaus data-accounts echt koppelen. De dichtstbijzijnde marktankers zijn Swydo $2-4,50 per bron (rapportage, zonder AI) en AgencyAnalytics ~$20 per klant. Veel prijzen komen van derden en spreken elkaar tegen. Ze zijn gebruikt voor de **vorm** van het model, niet voor de bedragen.

**Koppelwerk is ook een drempel.** Koppelen kost het bureau per klant toegang en beheer. Voor Google loopt de koppeling per bureau (`agency_connections`, `supabase-rapport.md:121`). Niet nagekeken is of één MCC-koppeling alle accounts onder dat MCC zonder extra handwerk binnenhaalt, en hoe dat voor Meta en LinkedIn gaat. Hoe groot deze drempel is, is dus onbekend.

---

## 2. Wat God View technisch nodig heeft, en wat kleine accounts bijdragen

**Wat er is** (gelezen):
- Poort per cel: ≥10 accounts én ≥4 bureaus voor model óf niche; ≥25/≥8 voor de combinatie (`lib/benchmark/cel.ts:38-57`). Een cel zonder afbakening is nooit deelbaar (`:126-133`).
- Rekenkern: per account eerst CPA/ROAS, dan de mediaan. Elke metriek moet op de eigen subset opnieuw door de poort (`lib/benchmark/god-view.ts:81-90`, `:140-143`). CPA telt alleen accounts met conversies > 0, ROAS alleen accounts met spend > 0 (`:140-141`).
- Data: opt-in-bureaus (`agencies.benchmark_optin_at`, migratie `064_segment_en_optin.sql`), accounts, `client_settings.bedrijfsmodel/niche`, één maand uit `blended_account_monthly` (`lib/benchmark/god-view-data.ts:21-24`). **Geen AI en geen analyse nodig.**
- Nog niet gebouwd: `gv_source_qualification`, `gv_private_contributions`, `gv_market_signals` (`docs/MASTERPLAN.md:1176-1230`), en een productrecht voor God View (`lib/benchmark/god-view-tier.ts`: placeholder 'scale').

**Stand van de database** (queries 1 en 2):

| Bureau | Accounts | Met analyse | Opt-in |
|---|---|---|---|
| Ranking Masters (echt) | 70 | 4 | **nee** |
| Demo — Cross-account portfolio | 3 | 3 | ja |
| Demo | 1 | 1 | ja |

- 63 van de 74 accounts hebben een bedrijfsmodel of niche.
- In `blended_account_monthly` heeft alleen Google breedte: 66 klanten, tegen 1 voor Meta en 1 voor LinkedIn (de demo).
- Een cel bevat dus vandaag hooguit accounts van 2 demobureaus. Er is geen enkele echte bijdrage.

**Wat kleine accounts bijdragen:**
- **Aantallen.** Elk account telt één keer in de mediaan, ongeacht zijn budget. Kleine accounts vullen dus net zo hard naar 10, en naar de 25 voor combinatiecellen.
- **Representativiteit.** Zet een bureau alleen zijn grote accounts erin, dan beschrijft de benchmark alleen grote adverteerders. Een klein account wordt dan vergeleken met een andere populatie. Dat is het sterkste inhoudelijke argument voor "alles erin".
- **Beperking 1: ruis.** De code filtert op conversies > 0 en spend > 0, maar heeft **geen minimum daarboven** (`god-view.ts:140-141`). Een account van €200 met één conversie geeft een CPA van €200 en telt even zwaar als een account van €20.000. De mediaan dempt dat, maar heft het niet op. **Advies (niet gebouwd):** een kwaliteitsdrempel per metriek, bijvoorbeeld CPA alleen bij ≥5 conversies in de maand (**aanname**, te toetsen).
- **Beperking 2: niet de poort.** Méér accounts van dezelfde bureaus brengen geen enkele cel over `MIN_BUREAUS = 4`.
- **Vereiste: afbakening.** Een account zonder bedrijfsmodel of niche telt in geen enkele cel mee. Bij onboarding moet dat veld verplicht of voorgesteld zijn.

**Wat God View van de prijs vraagt:**
1. Een lage drempel per extra account binnen een bureau.
2. Een lage drempel voor nieuwe bureaus.
3. Opt-in als expliciete, aparte handeling.

Migratie 064 verwerpt bewust een toestemming die meelift op een ander veld, omdat het bureau toestemming geeft over de data van zijn klant (`064_segment_en_optin.sql`, kop). Give-to-get betekent dus een zichtbare ruil, "benchmarktoegang ↔ opt-in", en niet een opt-in die in de algemene voorwaarden zit. **Juridisch te toetsen**; dit is geen juridisch advies. De eerste concrete stap is overigens geen prijs maar een gesprek: het enige echte bureau heeft vandaag geen opt-in.

---

## 3. Wat "alles erin" kost

### AI per account per maand (safety retention, één demoklant, elke run één keer gemeten)

| Stand van het account | Wat draait | AI | +25% voor echte accounts (**aanname**, prijsadvies `:109`) | Bron |
|---|---|---|---|---|
| **Data** | sync, dashboard, prognose, doelen, benchmark | €0 | €0 | prognose en doelen roepen geen model aan (geen `callNiveau`/`runStep` in forecast-, doel- of target-code; grep) |
| **Maandelijks, alleen Google** | 1 maandrun | €0,19 | €0,24 | `docs/proefbank-uitslag-2026-12.md:145` |
| **Maandelijks, Google + Meta** | 2 maandruns + cross-channel | ≈ €0,35-0,40 | ~€0,45-0,50 | `:145-146`, `:139` |
| **Volledig, alleen Google** | 4,33 weekly + 2,17 biweekly + 1 monthly | ~€1,40 | €1,75 | `:160` |
| **Volledig, Google + Meta** | idem per kanaal + cross-channel | ~€3 (min €0,3-0,4 door wat sindsdien live is) | €3,75 | `:161` en de taaktekst |

**Hoe hard deze cijfers zijn:**
- Er is **geen spreiding gemeten**. Elke run is één keer gemeten (`proefbank:149`), en het zware model dacht op dezelfde prompt 8.000 tot 18.000 tokens. Dat is een factor 2 in de kosten van een zware stap (`:149`).
- Ter gevoeligheid: bij een verdubbeling van alle AI-kosten zakt de contributiemarge van model A (€529) van 92% naar 83%. De conclusies hieronder hangen dus niet aan de precieze AI-bedragen.
- **Maandstand, twee open punten.**
  - De €0,19 is gemeten in een keten waarin dezelfde klant ook wekelijkse en tweewekelijkse runs had. De maandroute leest zijn eigen ruwe data (o.a. `ads_account_weekly`, `app/api/analysis/monthly/route.ts:2066`) en het geheugen met taken van eerdere cycli (`:1187-1189`). Niet nagegaan is of een maandanalyse zonder voorafgaande weekly/biweekly even goed of even goedkoop is.
  - De sprintplanning zit niet in de kostenmeting. Als de maandstand haar belooft (zoals in model A hieronder), zijn die kosten onbekend.

Met die voorbehouden kost een maandstand ~1/7 van het volle ritme. Dat is het belangrijkste stuurmiddel.

### Analysecapaciteit: een instelling, geen plafond
- **28 analyses per week is de voorgestelde cronconfiguratie.** Vier invocaties per nacht (05:20-08:20 UTC; sinds 8 december 2026 voorgesteld als `45 8-11 * * *`, na de dagsync van 08:15 UTC), elk `limit` 1 (`app/api/cron/trigger-sops/route.ts:76-78`, `:98-101`; AGENTS.md "De cron aanzetten"). Die cron staat nog **niet** aan (besluit eigenaar).
- **De knop is bekend:** "verbreed het venster ... in plaats van `limit` te verhogen" (`route.ts:119-122`).
  - Met `20 5-10 * * *` zijn het 6 per nacht, dus 42 per week (momentopname; met het nieuwe voorstel `45 8-13 * * *`).
  - Elk extra uur geeft er 7 per week bij. Per invocatie past meestal maar één analyse: maxDuration 800 s, en een analyse krijgt tot 600 s (`:85-87`).
- **De echte grens is niet gemeten.** Dat gaat om de Vercel-concurrency, het OpenRouter-tegoed en de vraag of invocaties overdag de gebruikers raken. Een bovengrens van 24 invocaties per dag, dus ~168 per week, is theorie (**aanname**, niet getoetst).
- Wat de rekenvoorbeelden vragen:
  - Volledig ritme: ~7,5 runs per kanaal per maand ≈ 1,73 per week (prijsadvies `:173`). Maandelijks: ~0,23 per week.
  - Een **bureau van 40** (10 groot op Google + Meta, 30 klein op Google; **aanname**) vraagt volledig voor allemaal 10×2×1,73 + 30×1,73 ≈ **86 per week**.
  - Met de kleine accounts op maandelijks is dat 34,6 + 6,9 ≈ **41 per week**: met een cronvenster van 6 uur (42) net haalbaar, mits er geen andere bureaus zijn.
- Conclusie: voor één bureau van 40 is de cron op te rekken. Voor meerdere bureaus is een wachtrij nodig (B3). Data-accounts vragen geen analysecapaciteit.

### Sync: de bindende grens
- **De sync zit vol.** Eén cron-invocatie van 10 minuten voor alle bureaus. Google krijgt 330 s, en dat is genoeg voor ~70 klanten per nacht, "en er zijn er nu 70" (`supabase-rapport.md:129`). Meta, LinkedIn en Microsoft halen er 3 tot 10 per nacht (`:131`).
- **De cron maakt geen onderscheid** tussen data-accounts en analyse-accounts (`app/api/sync/cron/route.ts:79-95`, stalest-first).
- **Een gratis data-account kost dus precies de schaarse middelen.**
  - Eén bureau met 40 Google-accounts gebruikt ~57% van de nachtcapaciteit van het hele platform.
  - "Tot 200 data-accounts per bureau" (versie 1 van dit verslag) zou bij dagelijkse sync bijna drie nachten vergen. Dat advies trek ik in.
- **Meta en LinkedIn:** met 3-10 per nacht zijn data-accounts op die kanalen niet leverbaar. Dat raakt ook de Meta/LinkedIn-vraag van de eigenaar: elk Meta- of LinkedIn-account dat erbij komt, concurreert om dezelfde paar plekken per nacht.
- **Stuurmiddel (niet gebouwd):** data-accounts wekelijks syncen. God View gebruikt de laatste volle maand (`god-view-data.ts:24`), dus dagelijkse verversing is daarvoor niet nodig.
  - Een wekelijks gesynct data-account kost ~1/7 van een nachtplek (**aanname**: synctijd ongeveer gelijk per klant; kleine accounts hebben waarschijnlijk minder rijen).
  - Ook dan is er vandaag nul ruimte: de 70 dagelijkse plekken zijn op.
  - Ruimte komt pas met de wachtrij en incrementele sync uit B3 (`supabase-rapport.md:134-137`).
- **Google API-quotum:** Basic is 15.000 operaties per dag, en een SearchStream-verzoek telt als één operatie (https://developers.google.com/google-ads/api/docs/api-policy/access-levels ; https://developers.google.com/google-ads/api/docs/best-practices/quotas). De orchestrator heeft ~34 `syncDataset`-aanroepen per klant (`lib/sync/orchestrator.ts`, grep). **Alleen als** elke dataset ongeveer één verzoek is (**aanname**, niet nagekeken), komt dat op ~440 klanten per dag op Basic. Het quotum knelt dan pas na de sync. Is het niet zo, dan kan het quotum eerder knellen. Dit is niet vastgesteld.
- **Rijlimiet B5:** bureaubrede overzichten breken vanaf ~79 Google-klanten per bureau (`supabase-rapport.md:144`). Het enige echte bureau zit op 70.

### Opslag
Geen kostenpost: 150 klanten op alleen Google ≈ 0,9 GB per jaar, binnen de ~8 GB van Supabase Pro (`supabase-rapport.md:230-235`).

### Een lek: handmatige runs op data-accounts
`sops_enabled` geldt alleen voor automatische runs (`app/api/analysis/weekly/route.ts:1281`, ook in biweekly `:1462` en monthly `:1989`: `if (automatisch && !magSopDraaien(...))`). Handmatig kan elk account geanalyseerd worden, ook een data-account. Met veel data-accounts wordt dat een AI-kostenlek (~€0,18-0,26 per run, proefbank `:145`). Nodig: een maandbudget voor handmatige runs per bureau, of credits (nu leeg: `lib/analysis/credit-costs.ts`).

### Wat er niet in de marges zit
Alle marges in §4 zijn **contributiemarges na AI**. Niet meegeteld:
- infrastructuur (Supabase, Vercel Pro met Fluid Compute en de functieduur van sync en analyses; het prijsadvies schat ~$70-100 per maand, **aanname**, `:109`);
- betaalprovider;
- support en onboarding;
- ontwikkeling.

Daarvan is niets per bureau gemeten. De functieduur van de analyses (tot 600 s per run) is op Vercel een variabele kostenpost die met het aantal analyses meegroeit. Die is niet becijferd.

### Zo beheers je het
| Hefboom | Effect | Bouw |
|---|---|---|
| Ritme per account: `volledig` / `maandelijks` / `uit` in plaats van de boolean `sops_enabled` | AI en analysecapaciteit voor kleine accounts −85% | **middel** (zie hieronder) |
| Standaardritme op budget (bijv. ≥€1.500 per maand volledig, €300-1.500 maandelijks, <€300 data; **aanname**), afgedwongen of alleen als voorstel | voorspelbare kosten, vangrail tegen kannibalisatie | klein bovenop het ritme: spend staat in `blended_account_monthly` |
| "Alleen bij afwijking": een maandaccount krijgt een extra analyse als een KPI uit de band loopt | kwaliteit bij weinig kosten | middel: de detectie bestaat (`lib/adoptie/detecteer-code-rood.ts`), maar niets roept hem aan (`lib/marketing/tiers.ts:60-67`) |
| Data-accounts wekelijks syncen | ~÷7 synclast per data-account | middel: prioriteit in `lib/sync/cron-planning.ts`; helpt pas echt met B3 |
| Plafond op handmatige runs | dicht het lek | klein |
| Grens op data-accounts, gekoppeld aan synccapaciteit | geen open einde | voorwaarden plus een teller |

**Waarom het ritme per account "middel" is en niet "klein".** `sops_enabled` is een boolean uit migratie `072_accounts_sops_enabled.sql`. Buiten tests gebruiken 13 bestanden hem (grep): de vier analyseroutes, `trigger-sops` (3×), `lib/tenancy/sop-dekking.ts` (telling en `magSopDraaien`, 8×), de dekkingsroute en -banner, `lib/scheduler/sop-cron-stappen.ts`, `lib/analysis/decision-brief.ts`, `auto-portfolio-synthesis-trigger.ts`, `portfolio-synthesis` en `lib/progress/gestart-door.ts`. Een derde stand vraagt:
- een migratie;
- een nieuwe telregel (wat telt voor de factuur: alleen `volledig`, of `maandelijks` apart);
- `magSopDraaien` per cadans;
- een filter per cadans in de cronlus (`trigger-sops/route.ts:261` en `:277-278`);
- aangepaste dekkingsmelding en tests.

De telregel in het prijsadvies (`:97`, "het hoogste aantal accounts met `sops_enabled`") moet dan ook herschreven worden.

---

## 4. Drie modellen

Rekenvoorbeeld voor elk model: **bureau met 40 accounts, 10 groot (Google + Meta, gem. €6.000 spend per maand) en 30 klein (alleen Google, gem. €800 per maand)**. Die verdeling is een **aanname**. De database geeft een mediaan van €2.384 per maand en 26 van 58 accounts onder €2.000 (query 3), maar dat zijn demo- en mockdata (AGENTS.md, besluit cron 6 december). Het is dus geen marktbewijs. AI-cijfers uit §3, zonder en met 25% opslag. "Marge" betekent overal contributiemarge na AI.

**Vergelijkingsbasis, het prijsadvies zoals het is:**
- Alle 40 met analyse: €1.249 (`prijsadvies:117`). AI is dan 10×€3 + 30×€1,40 = €72 (€90), en de vraag ~86 runs per week.
- **Wat de eigenaar vreest:** het bureau zet alleen de 10 grote op analyse. Dan betaalt het €349 (Start) en blijven 30 accounts buiten beeld.
- Volgens de telregel (`:97`) mogen die 30 er zonder meerprijs in, maar de prijslijst zegt het niet. Foundation beperkt koppelen tot 10 accounts en 90 dagen (`:73`).

### Model A: "Al je klanten erin, je betaalt voor de analyses" (accountstanden)

| Onderdeel | Prijs |
|---|---|
| Data-account (sync, dashboard, prognose, doelen, benchmark bij opt-in) | **€0**, alleen Google, tot een grens die meegroeit met de synccapaciteit (bijv. ≤ het aantal analyse-accounts tot B3 af is; **aanname**) |
| Maandaccount (maandanalyse, 1×/maand per kanaal) | **€6 per account** (**aanname**, geen marktbewijs; ~25× de gemeten AI, onder de €25-35 waarde van een klein account). Sprintplanning alleen erbij als de kosten daarvan gemeten zijn. |
| Volledig account | ladder uit het prijsadvies, goedkoopste route: Start €349 (10, extra €30), Core €749 (20, extra €25), Growth €1.249 (50, extra €20) |
| Kanaaltoeslag 3e/4e kanaal | €15 per volledig account (ongewijzigd); maandaccounts geen toeslag |
| Gebruikers | onbeperkt (ongewijzigd) |
| Benchmark (zodra God View rijen heeft) | alleen voor bureaus met opt-in |

| Bureau van 40 | Prijs | AI (met opslag) | Contributiemarge na AI | Analyses per week |
|---|---|---|---|---|
| 10 volledig + 30 maandelijks | €349 + 30×€6 = **€529** | €35,70 (€44,60) | 93% (92%) | ~41 |
| 10 volledig + 30 data | **€349** | €30 (€37,50) | 91% (89%) | ~35 |
| 20 volledig + 20 maandelijks | Start €349 + 10×€30 + 20×€6 = **€769** | €47,80 (€59,80) | 94% (92%) | ~57 |

*Correctie op versie 1:* de laatste rij stond op €869 (Core €749 + 20×€6). Start met 10 extra accounts is tot 23 accounts goedkoper dan Core (`prijsadvies:74`): €649 + €120 = €769.

- **Adoptie:** een klein account kost €0 of €6, nooit €25-30. Of bureaus de accounts ook echt koppelen, hangt mede aan het koppelwerk (§1) en is onbewezen.
- **God View:** alle accounts van een bureau met opt-in tellen mee. Het werft niet zelf extra bureaus.
- **Omzet:** hoger dan het gevreesde gedrag (€349) zodra er maandaccounts bij komen. Lager dan "alle 40 volledig" (€1.249). Zie de kannibalisatie hieronder.
- **Bouw:** middel. De factureereenheid is al het account met analyse (`sop-dekking.ts`). Nieuw zijn de derde stand, de telregel, de grens op data-accounts en het plafond op handmatige runs.

#### Kannibalisatie: het scenario dat versie 1 miste
Versie 1 rekende alleen de gewenste verdeling door. Het risico zit in de andere kant: accounts die onder het prijsadvies volledig betaald zouden worden, schuiven naar de maandstand.

| Scenario, bureau van 40 | Prijsadvies | Model A | Verschil |
|---|---|---|---|
| Bureau zou alle 40 volledig nemen, kiest onder A 10 volledig + 30 maand | €1.249 | €529 | **−€720** |
| Bureau zou alleen de 10 groten nemen (gevreesd), neemt onder A 30 maandaccounts erbij | €349 | €529 | **+€180** |
| Bureau zou 20 volledig nemen, schuift onder A 10 naar maand en voegt 20 nieuwe maandaccounts toe | €649 | €349 + 30×€6 = €529 | **−€120** |

**De regel:**
- Elk account dat van volledig naar maand verschuift, kost €19 (Core-extra €25 − €6) tot €24 (Start-extra €30 − €6).
- Elk nieuw toegevoegd maandaccount brengt €6.
- Per verschoven account zijn dus **3-4 nieuwe maandaccounts** nodig om quitte te spelen.
- Of bureaus vooral verschuiven of vooral toevoegen, is onbekend. Dat is precies wat de pilot moet meten.

**Vangrails** (één kiezen; elk met een eigen nadeel):
1. **Budgetregel afdwingen:** de maandstand alleen voor accounts onder een spendgrens (bijv. €1.500; **aanname**). Nadeel: spend schommelt, en een seizoensaccount wisselt van stand.
2. **Hogere maandprijs** (€10-12): het quittepunt zakt naar ~1,5-2 nieuwe accounts per verschoven account. Nadeel: minder trek voor echt kleine accounts.
3. **Inhoudelijk onderscheid:** de maandstand mist de wekelijkse signalering, en die is voor een middenaccount de eigenlijke waarde. Dat moet dan wel zichtbaar zijn in het product. Nadeel: niet afdwingbaar, het bureau beslist zelf.

### Model B: seats, accounts onbeperkt

| Onderdeel | Prijs |
|---|---|
| Bureaulicentie | €199 |
| Analist-seat (bewerken, analyses starten, chat) | €129 per seat, inclusief 10 volledige accounts per seat |
| Kijker-seat (alleen lezen) | gratis, onbeperkt (zoals HubSpot) |
| Data- en maandaccounts | binnen fair use |

| Bureau van 40, 3 analisten (**aanname**) | Prijs | AI (met opslag) | Contributiemarge na AI | Analyses per week |
|---|---|---|---|---|
| 30 volledig (10 groot + 20 klein) + 10 maandelijks | €199 + 3×€129 = **€586** | €59,90 (€74,90) | 90% (87%) | ~73 |

- **Adoptie:** "onbeperkt klanten" is een sterke zin. Seats zelf worden gedeeld: bureaus delen logins, en dat is niet te controleren.
- **Gevaren:**
  1. De code kent geen seats: gebruikers zijn onbeperkt en niets telt ze (prijsadvies `:67`).
  2. Omzet en kosten lopen uit elkaar. AI, analyses en sync groeien met accounts en kanalen, de prijs met mensen. Een bureau met 2 analisten en 60 accounts vraagt meer capaciteit dan het betaalt.
  3. Het gaat in tegen de eigen positionering. Analistenwerk vervangen betekent minder analisten, dus minder seats: hoe beter het product werkt, hoe minder omzet.

### Model C: per bureau op beheerd advertentiebudget

| Totaal maandbudget van alle gekoppelde accounts (3-maandsgemiddelde) | Prijs |
|---|---|
| t/m €50.000 | €349 |
| t/m €150.000 | €749 |
| t/m €400.000 | €1.249 |
| t/m €1.000.000 | €1.999 |
| daarboven | offerte |

Accounts en gebruikers onbeperkt. Het ritme volgt het budget per account: ≥€1.500 volledig, €300-1.500 maandelijks, <€300 data (**aanname**). Geen blokkade bij overschrijding. De klassegrenzen en prijzen zijn **eigen keuzes**, niet afgeleid uit data.

| Bureau van 40 | Totaal budget | Prijs | AI (met opslag) | Contributiemarge na AI | Analyses per week |
|---|---|---|---|---|---|
| 10 × €6.000 + 30 × €800 | €84.000 | **€749** | €35,70 (€44,60) | 95% (94%) | ~41 |

- **Adoptie:** een klein account verschuift de klasse nauwelijks (€800 op €84.000). Dat is gunstig voor "alles erin". Maar of C beter scoort dan A, hangt aan de gekozen klassegrenzen. Met een grens op €80.000 viel dit bureau in de klasse €1.249. De rangorde tussen de modellen is dus een gevolg van aannames, niet van data.
- **Gevaren:**
  1. De waarde volgt uren en accounts, niet budget (prijsadvies §1). Een bureau met 5 accounts van €40.000 betaalt €1.249 voor 5 analyses.
  2. Seizoen en groei geven klassesprongen.
  3. Het voelt als een belasting op groei (**aanname**).
  4. Bij een klein budget is niet gegarandeerd dat de AI-kosten van 4 kanalen gedekt zijn.
  5. Nieuwe bouw: spend over kanalen in euro tellen.
  6. Data-accounts drukken ook hier op de volle sync.

### Vergelijking

| | Prijsadvies (alle 40 volledig) | Prijsadvies (gevreesd: 10) | **A** | B | C |
|---|---|---|---|---|---|
| Prijs bureau van 40 | €1.249 | €349 | €349-769 (basis €529) | €586 | €749 |
| AI (met opslag) | €90 | €37,50 | €37,50-59,80 | €74,90 | €44,60 |
| Kleine accounts erin? | ja, maar duur | nee | **ja** | ja | **ja** |
| Kannibalisatierisico | — | — | **ja**, vangrail nodig | ja (accounts los van prijs) | laag (budget telt) |
| Werft extra bureaus? | nee | nee | alleen met gratis instap | idem | idem |
| Prijs volgt de kosten? | ja | ja | **ja** | nee | grotendeels |
| Prijs volgt de waarde (uren)? | ja | ja | **ja** | nee | nee |
| Nieuwe bouw | — | — | middel (standen, telregel) | middel (seats) | middel (spendtelling) |
| Analyses per week | ~86 | ~35 | ~35-57 | ~73 | ~41 |
| Sync van data-accounts | — | — | knelt (§3) | knelt | knelt |

Alle modellen staan of vallen met dezelfde twee voorwaarden: een sync-wachtrij (B3) en een ruimer cronvenster of een analysewachtrij. Het prijsmodel lost geen capaciteitsprobleem op.

---

## 5. Advies

1. **Kies model A, met het budgetmechanisme van C als standaardritme en als vangrail tegen kannibalisatie.** Positionering: *"Al je klanten erin. Je betaalt alleen voor de analyses die je draait."* Dat klopt inhoudelijk, want data-accounts maken geen AI-kosten. Het onderscheidt zich van AgencyAnalytics (per klant) en Semrush (harde muur). De ladder van het prijsadvies blijft staan; er komen twee standen bij en een nieuwe telregel.
2. **Geen seats als prijsas.** Wel "onbeperkt gebruikers" op de pagina; dat is al zo (prijsadvies `:67`).
3. **Give-to-get voor God View, expliciet:** benchmarktoegang alleen bij opt-in, als aparte keuze met tekstversie (migratie 064). Juridisch laten toetsen. Begin bij het enige echte bureau: dat heeft vandaag geen opt-in.
4. **Méér bureaus is de echte God View-hefboom** (`MIN_BUREAUS = 4`). Een gratis data-instap voor nieuwe bureaus helpt alleen als hun data blijft. Data die na 90 dagen verdwijnt, vult geen benchmark. Dat botst met prijsadvies `:73` en `:217`, dat Foundation juist om sync- en quotumkosten wil begrenzen. **Keuze voor de eigenaar:** conversie naar betaald (~8% mediaan, `:217`) tegen data voor God View. Zonder B3 kan dat overigens niet: elk gratis bureau gaat van dezelfde 70 nachtplekken af.
5. **Zet "onbeperkt" niet op de pagina.** Gebruik een grens die meegroeit met de capaciteit, in deze volgorde:
   1. Google-koppeling herstellen en een week echte synctijden meten (B2, `supabase-rapport.md:120-136`).
   2. Ritme per account en plafond op handmatige runs.
   3. B5.
   4. Sync-wachtrij en incrementele sync (B3).
   5. Wekelijkse sync voor data-accounts.

   Tot B3 af is: data-accounts alleen Google en hooguit evenveel als analyse-accounts (**aanname**, te herzien met de gemeten synctijd). Daarna een vast getal dat uit de gemeten capaciteit volgt.
6. **Kwaliteitsdrempel voor kleine accounts in de benchmark** (minimum aantal conversies per metriek, boven de huidige > 0) voordat God View rijen naar buiten geeft.
7. **In de pilot meten:**
   - hoe bureaus hun accounts over de standen verdelen, en vooral hoeveel er van volledig naar maand verschuiven (kannibalisatie);
   - de AI per maandaccount zonder voorafgaande weekly/biweekly, met meerdere metingen;
   - de kosten van de sprintplanning;
   - de synctijd per klein versus groot account;
   - het koppelwerk per data-account.

**Wat onzeker is:**
- **Aannames en eigen keuzes:** de €6, de budgetgrenzen, de klassegrenzen van C, de grens op data-accounts en de verdeling groot/klein.
- **AI-cijfers:** één demoklant, elke run één keer gemeten, zonder spreiding. De maandstand is niet los gemeten.
- **Capaciteit:** de analysecapaciteit is een configuratie; de echte grens is niet gemeten. De synccapaciteit komt uit een meting van september, niet uit live data (`supabase-rapport.md:133`).
- **Marges:** contributiemarges na AI, geen brutomarges.
- **Marktprijzen:** komen deels van derden en spreken elkaar tegen.

---

## Bewijs: queries (alleen SELECT, 6 december 2026)

1. `select (select count(*) from agencies) bureaus, (select count(*) from agencies where benchmark_optin_at is not null) optin, (select count(*) from accounts) accounts, (select count(*) from accounts where sops_enabled) met_sops, (select count(*) from client_settings where bedrijfsmodel is not null or niche is not null) afgebakend, (select max(month) from blended_account_monthly)` → 3 / 2 / 74 / 8 / 63 / 2026-12-01
2. `select ag.name, ag.benchmark_optin_at is not null as optin, count(a.*) accounts, count(*) filter (where a.sops_enabled) met_sops from agencies ag left join accounts a on a.agency_id=ag.id group by 1,2 order by 3 desc` → Ranking Masters 70/4/geen opt-in; Demo — Cross-account portfolio 3/3/opt-in; Demo 1/1/opt-in
3. Gemiddelde maandspend per account, dec 2025-nov 2026, uit `blended_account_monthly`: n=58; <€500: 13; €500-2.000: 13; €2.000-10.000: 28; ≥€10.000: 4; mediaan €2.384 (demo- en mockdata)
4. `select channel, count(distinct client_id) from blended_account_monthly group by 1` → google_ads 66, meta_ads 1, linkedin_ads 1

## Verwerking tegenlezing

| Opmerking | Oordeel | Verwerkt |
|---|---|---|
| €869 moet €769 zijn | klopt (`prijsadvies:74`: Start goedkoopste route tot 23) | §4, vergelijking €349-769 |
| Opt-in alleen bij demobureaus | klopt (query 2) | samenvatting, In het kort 2-3, §2 |
| "28 per week" is configuratie | klopt (`trigger-sops/route.ts:76-78`, `:119-122`) | §3 analysecapaciteit, In het kort 5 |
| Sync is de schaarste, gratis data-accounts belasten die | klopt (`supabase-rapport.md:128-131`) | §3 sync, advies 5; "tot 200" ingetrokken |
| Marge is alleen AI | klopt (prijsadvies `:109` zegt het zelf) | overal "contributiemarge na AI", §3 |
| Maandstand €0,19 gemeten in keten; sprintplanning niet gemeten | klopt; de maandroute leest geheugen met taken (`monthly/route.ts:1187-1189`), effect onbekend | §3, model A, advies 7 |
| Kannibalisatie ontbreekt | klopt | nieuw scenario en vangrails in §4 |
| Telregel/boolean, "klein" niet onderbouwd | klopt (13 bestanden, migratie 072) | bouw verhoogd naar middel, §3 |
| Geen marktbewijs €6, koppelwerk, Foundation | klopt | §1, advies 4 |
| "Data-account bestaat al" te stellig | klopt | "het gedrag bestaat, het product niet", plus de stilstaande sync (B2) |
| Quotum-conclusie te stellig | klopt | voorwaardelijk geformuleerd |
| Rangorde C hangt aan aannames | klopt | expliciet bij model C |
| god-view.ts filtert wel op > 0 | klopt (`:140-141`) | "geen minimum boven nul" |
| AI zonder bandbreedte | klopt; er is geen spreiding gemeten | gevoeligheid bij 2× AI toegevoegd |
