# Terugtest met peildatum (Google weekly, biweekly, monthly)

Status: gebouwd op 8 december 2026, zonder server, database of model getoetst (zie "Wat bewezen is").
De eerste echte run kost geld en gebeurt alleen met akkoord van de eigenaar.

## Wat het is

`POST /api/analysis/{weekly|biweekly|monthly}` met `{ client_id, channel: "google_ads", peildatum: "2026-03-02" }`
draait de bestaande Google-analyse alsof het de ochtend van die dag is (na de dagsync). Er komt niets van
na de peildatum binnen, er wordt niets geschreven wat een klant of bureau ziet, en de uitvoer gaat naar
een bestand op de machine van de server. Daarnaast laat een nakijkmodus zien wat er daarna echt
gebeurde (uit de database, geen model), zodat een mens het advies kan nakijken.

Bedoeld voor de echte historische data van de `gads-*`-klanten (begin 2025 tot april 2026), waar de
gewone analyses op "nu" niets meer vinden.

**Nooit tegen productie.** De route weigert met 403 als `VERCEL` of `VERCEL_ENV` gezet is, het script
praat alleen met `http://localhost:<poort>` of `http://127.0.0.1:<poort>`.

## Wie

Alleen het `CRON_SECRET` (het script) of een platformbeheerder (`vereisPlatform`), altijd afgedwongen,
ook met `O1_AUTH_ENFORCED=false` (`lib/terugtest/toegang.ts`). Daarna de gewone klanttoegang en het
uitgavenplafond, ongewijzigd (echte klok, echt verbruik). Geweigerd (400): een ander kanaal dan
`google_ads`, `automatisch`, `capture_fixtures`, een toets-klant (`toets-*`), een `client_id` buiten
`^[A-Za-z0-9_-]{1,80}$`, en elke `job_id` in de body (een terugtest kiest zijn eigen id; het komt in een
bestandspad). `max_euro` (optioneel, > 0) zet een rem in de run.

## De vier grenzen

Uit peildatum P (`lib/terugtest/tijdgrens.ts`):

| naam | waarde | P = 2026-03-02 | regel |
|---|---|---|---|
| `dagTot` | P-1 | 2026-03-01 | `date <= dagTot` |
| `weekStartTot` | P-7 | 2026-02-23 | `week_start <= weekStartTot` (alleen volle weken) |
| `maandVoor` | eerste van de maand van P | 2026-03-01 | `month < maandVoor` |
| `momentVoor` | P 00:00 Amsterdam, met offset | 2026-03-02T00:00:00+01:00 | tijdstempel `< momentVoor` |

## Hoe

1. **De klok.** `today()` geeft P via een dagbron in `lib/reporting-date.ts` (geregistreerd door
   `lib/terugtest/context.ts`, AsyncLocalStorage per verzoek; `opDag` gaat voor). `analyseNu()` geeft
   P om 06:00 UTC; buiten een terugtest is het `new Date()`. De rekenplekken die met een Date werkten
   (periodEnd van weekly/biweekly, de maandtarget, de analysemaand en vervaldatums van de monthly, de
   vensters in expert-layers en de PMax-laag, de vervaldatum van taken in de extractie) gebruiken nu
   `analyseNu()`. De monthly rekent periodEnd als kalenderdatum (`Date.UTC`): met de lokale constructor
   gaf een machine in Europe/Amsterdam 27 in plaats van 28 februari.
2. **Lezen.** De keten krijgt `maakTerugtestClient` (`lib/terugtest/client.ts`): een Proxy om de echte
   client. Per tabel een regel uit `TIJDREGELS`; na de `select` zet hij de grensfilter erbij. Een tabel
   zonder regel gooit (fail closed). Embeds, `rpc`, `storage`, `schema` en dergelijke gooien. Kolommen
   die een terugrol nodig heeft (`nodig`) voegt hij aan de select toe en haalt hij daarna weer weg.
3. **Terugrol.** Velden die de stand van later dragen, worden leeg of herberekend:
   - `ads_campaign_monthly.campaign_status`, `quality_score`, `asset_group_status`, `performance_label`:
     leeg als de rij na P gesynct is (die tijdstempel wordt bij elke sync ververst).
   - `ads_campaign_impression_share.daily_budget`/`budget_utilization`, `ads_search_terms_wasteful.term_status`,
     de Merchant-velden van `google_ads_product_performance`: ALTIJD leeg. Hun `created_at` wordt bij een
     upsert niet ververst, dus een rij van februari kan een budget van april dragen.
   - `ads_campaign_metadata`: id, naam en type blijven (vast kenmerk; de PMax-laag, de biweekly-benchmarks
     en de kannibalisatiecheck hebben het type nodig); budget, biedstrategie en status worden leeg als
     `updated_at` na P ligt; een campagne zonder kosten in een maandrij vóór P valt weg.
   - `ads_dimension_availability`: ingekort tot de laatste volle maand vóór P (row_count evenredig).
   - `sop_tasks`, `sop_recommendations`: geen statusgeschiedenis, dus per `sop_type` de laatste run vóór P
     open en de eerdere vervangen.
   - `sprint_hypotheses`: een besluit van na P of zonder datum wordt pending; aangenomen vóór P en pas
     na P opnieuw besloten (een latere afwijzing overschrijft alleen `decided_at`) blijft "accepted" met
     `accepted_at`, alleen het latere besluit valt weg; een uitkomst van na P of zonder evaluatiedatum
     wordt leeg; "completed" zonder evaluatie vóór P wordt "accepted".
   - `client_reports`: status draft als bijgewerkt na P. `sop_hypothesis_tracking`: meting van na P leeg.
4. **Schrijven.** Alles wordt opgevangen in het geheugen (geen verzoek), ook `generation_jobs`,
   `update status=vervangen` en de sprint-voorstellen. Alleen `llm_usage` gaat echt de database in, met
   `sop_type = 'terugtest'` en `call_label = 'terugtest:<P>:<oorspronkelijk>'`: het is echt geld en het
   plafond telt het. `after()` (de syntheses) en de gate-observaties draaien in een terugtest niet: de
   syntheses zijn extra modelaanroepen, en na de respons is de klok van de terugtest niet gegarandeerd.
5. **Live aanroepen.** Conversie-acties: de opgeslagen stand. Merchant: overgeslagen. GA4: overgeslagen
   (afwezig). Vangnetten die gooien in een terugtest: het OAuth-token, beide fetch-plekken van de Ads API,
   de Merchant API en GA4 (`weigerLiveInTerugtest`, `lib/terugtest/actief.ts`, een bladmodule).
6. **Kosten.** De rem `max_euro` wordt vóór elke modelaanroep getoetst (`terugtestVoorModelaanroep` in
   `callOpenRouter` en `callBeslissing`): is het bestede bedrag de grens bereikt, dan stopt de run. Het
   bestede bedrag telt elk modelantwoord meteen (`terugtestModelKosten`, `usage.cost`, ook van een
   poging die daarna herhaald wordt), niet pas via de llm_usage-insert: die is fire-and-forget en kon
   een stap achterlopen. Wat er dan nog overheen kan: één aanroep met zijn pogingen, en stappen die
   tegelijk starten (elk passeert de toets voordat een van hen antwoordt). De kosten in het rapport
   (`kosten`) zijn de geslaagde llm_usage-inserts, dus gelijk aan wat in de database staat. De schatting
   vooraf in het script is een schatting, geen bovengrens: zie het script.
7. **Caches.** `analysis_prepared_context` is de enige cache met klantdata; de monthly leest hem niet
   en in een terugtest is de tabel geblokkeerd (de keten-test eist dat er geen lezing is). De
   procescaches dragen geen data van na P (`bureauCache` alleen een bureau-id). De promptcache van de
   aanbieder geeft geen inhoud door.
8. **Uitvoer.** `${TERUGTEST_MAP ?? ./terugtest-uitvoer}/<klant>/<P>_<cadans>_<jobId>.json` (in
   `.gitignore`; het pad wordt tegen de map getoetst). Het antwoord van de route is dezelfde inhoud.
   Er komt GEEN `generation_jobs`-rij: niets in het Logboek, de slagingenpoort of `/api/generation-jobs`.

## Wat niet kan (staat ook in elk rapport)

- Conversievertraging: maandcijfers bevatten conversies die na P zijn bijgeboekt.
- Instellingen zijn de huidige stand: doelen (`client_settings.kpi_targets` en `client_targets`: die
  laatste wordt per metric in place ge-upsert, `created_at` dateert de waarde niet), conversie-acties, sector, `client_settings.rai_events`
  (beursedities, ook die na P zijn ingevoerd), `geo_clone_settings`, `benchmark_sectors`.
- Campagnenamen in de Google-maandviews zijn `fact_core.entity_name` van de laatste sync: een hernoeming
  na P staat ook bij oudere maanden.
- `sop_hypothesis_tracking` wordt op de server gefilterd (`status = implemented`, `measured_at is null`):
  een rij die na P van status veranderde of gemeten werd, valt weg. De tabel is vandaag leeg.
- Momentopnamen van na P vallen weg: negatives, syncstatus, het advertentieschema van na P.
- Bij de gads-klanten is `ads_campaign_daily` leeg: de weekfeiten van de weekly zijn leeg en elke
  weekly-aanbeveling wordt "eerst controleren".

## Commando's

Eerst bouwen zonder draaiende server, dan `O1_AUTH_ENFORCED=false npx next start -p 3190` (zonder
`VERCEL`/`VERCEL_ENV` in `.env.local`), het PID van `next-server` bewaren (AGENTS.md).

```
tsx --tsconfig ./tsconfig.json scripts/terugtest.ts --klant gads-3853096192 --peildatum 2026-03-02 --cadans monthly            # alleen de schatting
tsx --tsconfig ./tsconfig.json scripts/terugtest.ts --klant gads-3853096192 --peildatum 2026-03-02 --cadans monthly --bevestig-kosten --max-euro 2
tsx --tsconfig ./tsconfig.json scripts/terugtest.ts --nakijken --klant gads-3853096192 --peildatum 2026-03-02 --weken 6         # gratis, alleen lezen, geen server
```

Het script schrijft `<uit>/<klant>/<P>_<cadans>_<jobId>.md` (het rapport), `..._antwoord.json` (het
antwoord; het `.json` van de server overschrijft het niet) en, tenzij `--zonder-nakijken`,
`<P>_nakijken_<weken>w.md`. Exitcodes: 0 klaar of alleen een schatting, 1 status >= 400, 2 invoer of
geweigerd.

Gratis eerste proef (geen model): `--peildatum 2025-03-01 --cadans monthly --bevestig-kosten` op
`gads-3853096192` eindigt op 409 (geen maand vóór maart 2025) vóór elke modelaanroep.

Controle na een echte run (alleen lezen, `scripts/supabase-sql.mjs`): per klant ongewijzigde aantallen in
`sop_analysis_output`, `sop_insights`, `sop_recommendations`, `sop_tasks`, `sprint_hypotheses`,
`generation_jobs`, `generation_job_events`, `quality_gate_observations`, `analysis_prepared_context`,
`eval_fixtures`, `ads_portfolio_analysis`, `ads_leading_indicators`; nieuwe `llm_usage`-rijen met
`sop_type = 'terugtest'`.

## Tests

`lib/terugtest/__*_test.ts`, zonder model, netwerk of database (een nagebootste PostgREST,
`lib/terugtest/__nep_postgrest.ts`, met een echte supabase-js-client):

- klok en zomertijd (`__peildatum_klok_test`), het verzoek (`__peildatum_test`), de grenzen en de terugrol
  (`__tijdgrens_test`), de client per soort met de letterlijke selects uit de routes
  (`__terugtest_client_test`), geen live aanroepen (`__terugtest_live_test`), toegang en broncontrole
  (`__terugtest_toegang_test`), de dekking van TIJDREGELS met een importwandeling
  (`__tijdregels_dekking_test`), rapport, nakijken en script.
- `__terugtest_keten_test`: de ECHTE routes (weekly, biweekly, monthly) als terugtest op een database met
  gemerkte rijen van na P: geen merkteken en geen datum van na P in een prompt, alleen `llm_usage`
  geschreven, elke lezing met grens, geen Google, het bestand met de opgevangen analyse. En de weekly
  zonder peildatum: echte schrijfacties en geen grens. Die run eindigt op 500 omdat `after()` buiten een
  Next-verzoek gooit; getoetst wordt wat er binnenkwam en wegging, niet de status.

## Afwijkingen van de bouwspecificatie (en waarom)

- Toestandskolommen zonder ververste tijdstempel zijn altijd leeg in plaats van "leeg als created_at na P"
  (criticus: `created_at` wordt bij een upsert niet ververst).
- `ads_campaign_metadata` krijgt een terugrol in plaats van de momentopnameregel (rij weg): het
  campagnetype is nodig voor de PMax-laag, de biweekly-benchmarks en de kannibalisatiecheck.
- Een `job_id` in de body wordt geweigerd; het pad wordt daarnaast tegen de map getoetst.
- `max_euro` gaat als body-veld mee en remt de run; het script noemt zijn bedrag vooraf een schatting en
  geeft een ruime schatting (zwaar niveau, dubbele tokens, maal het aantal pogingen) erbij.
- De run wacht vóór het wegschrijven op lopende verbruiksinserts (fire-and-forget in `runStep`).
- `draaiTerugtest` weigert vooraf als de klok of het vangnet de peildatum niet volgt.
- Het script schrijft `_antwoord.json` naast het `.json` van de server, niet eroverheen.
- T12(b) toetst alleen datums die in de nepdataset op rijen van na P staan, niet elke datum na P (de
  keten maakt legitieme latere datums, zoals een maandeinde of een vervaldatum).
- T14 faalt ook op een niet-letterlijke `.from(`, behalve een lijst met reden; de mogelijke waarden
  daarvan worden ook tegen de regels gelegd.

## Open vragen (standaard gekozen, besluit eigenaar)

1. Weigeren op Vercel (403): standaard ja. Een terugtest op de live omgeving zou de uitvoer op een
   wegwerpschijf zetten en draait op productiesleutels.
2. Momentopnamen van na P (negatives, schema, syncstatus) weglaten: standaard ja; liever geen stand dan
   een stand van later.
3. Doelen en instellingen = de huidige stand: standaard ja, met de melding in het rapport.
4. Een korte sectie in AGENTS.md: aan de eigenaar of de hoofdsessie.
