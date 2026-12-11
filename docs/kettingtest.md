# Kettingtest: de sync met nagebootste API-antwoorden

Copilot stap 3 (plan "best of both worlds"), 7 december 2026. Vier kettingtests draaien de ECHTE
synccode per kanaal tegen een nagebootste API op `fetch`-niveau en `FakeSupabase`. Daarna lezen ze
wat de lezers van het resultaat maken: versheid, datastand en dagstand, de badge, de koppelingstand
en de syncknop. Daarnaast is er een weergavetest en een niet-admintest. Er gaat geen netwerk uit, er
wordt niets in een database geschreven en er wordt geen model aangeroepen.

## 1. Draaien

```
TSX=$(ls ~/.npm/_npx/*/node_modules/.bin/tsx | head -1)      # één keer opzoeken
$TSX --tsconfig ./tsconfig.json lib/sync/__kettingtest_google_test.ts
$TSX --tsconfig ./tsconfig.json lib/sync/__kettingtest_meta_test.ts
$TSX --tsconfig ./tsconfig.json lib/sync/__kettingtest_linkedin_test.ts
$TSX --tsconfig ./tsconfig.json lib/sync/__kettingtest_microsoft_test.ts
$TSX --tsconfig ./tsconfig.json lib/sync/__kettingtest_weergave_test.ts
$TSX --tsconfig ./tsconfig.json lib/auth/__niet_admin_routes_test.ts
```

Ze draaien vanzelf mee in `node scripts/run-tests.mjs` (naam `__*_test.ts`). De hulpen
`lib/sync/__nep_api.ts` en `lib/auth/__nep_supabase_http.ts` zijn geen test.

**Geen netwerk.** `installeerNepFetch` vervangt `globalThis.fetch` voor de rest van het proces en zet
de echte nooit terug. Een Google-run die vroeg mislukt, wijst zijn `Promise.all` af op de eerste
fout, maar de andere ophalers lopen nog door. Een teruggezette echte fetch zou die naar buiten laten
gaan. Tussen scenario's wacht de test tot er geen verzoek meer loopt (`wachtTotStil`). Elk verzoek
zonder passende regel komt in `onbekend`, en elk scenario eist dat die lijst leeg is (G/M/L/X-net).

**De nep volgt de API, niet onze aanname.** Meta en LinkedIn geven alleen de velden terug die in
`fields` gevraagd zijn (Meta plus `date_start`/`date_stop`). Een verlopen token faalt op de hele host,
niet op één endpoint. Microsoft-rapporten zijn deflated zips met een BOM en kolommen tussen
aanhalingstekens. Google-rijen zijn camelCase met int64 als tekst. Fouten komen met de HTTP-status
die het platform gebruikt: Meta 190 en 200 met 400, code 1 met 500.

## 2. Wat er getoetst is, per kanaal

Geval (a) is een leeg maar geldig antwoord, (b) verlopen toegang, (c) een gedeeltelijk mislukte sync.

| | Google Ads | Meta | LinkedIn | Microsoft |
|---|---|---|---|---|
| (a) leeg, er stond data | G-a (twee lege vormen: `[]` en een batch zonder `results`), G-d1 (dagpad) | M-a, M-backfill | L-a, L-backfill | X-a, X-backfill |
| (a) leeg, legitiem | G-a2 | M-a2 | L-a2 | X-a2 |
| (a) leeg, ander account gekoppeld (oude rijen blijven staan) | - (geen account-kolom, O12) | M-a3 | L-a3 | X-a3 |
| (b) token geweigerd bij verversen | G-b (`invalid_grant`, met bureaukoppeling; daarna ook met omgevingstoken geen credentials) | M-b0 (hele host 190, ook de preflight) | L-b1 | X-b1 |
| (b) token dood op de hele API | G-b2 (401 UNAUTHENTICATED), G-c5 (401 in de stroom) | M-b0 | L-b2 | X-b2 |
| (b) token verloopt midden in de run | - | M-b1 (create 190), M-b2 (poll 190) | L-b2m (alleen adAnalytics 401) | X-b2m (alleen Submit 401) |
| (b) storing, geen verlopen token | G-b3 (403 PERMISSION_DENIED), G-b4 (401 met CUSTOMER_NOT_FOUND, HTTP en in de stroom) | M-b3 (preflight onbereikbaar) | L-b3 (tokenendpoint 503 HTML), L-b4 (429) | X-b3 (503 HTML), X-b4 (429) |
| (c) een van twee accounts faalt | G-c1 (403 op k2), G-c1b (k2 eigen dood token) | M-c2 (code 200 op k2) | L-c2 (403 op k2) | X-c3 (403 op k2) |
| (c) halverwege afgebroken | G-c2 (afgekapte JSON, getter met catch), G-c4 (idem zonder catch), G-c5 (HTTP 200 met een `error`-batch), G-d2 (401 midden in de dagvensters) | M-c1 (pagina 2 code 1), M-c3 (pagina 2 502 HTML) | L-c1 (adCampaigns 500) | X-c1 (campagnerapport Error), X-c2 (afgekapte zip) |
| (c) een deel van een getter faalt | G-c3 (apparaten: campagnevraag 500), G-c6 (geo per maand 500) | - | - | - |
| velden van het antwoord | rijvorm REST | M-velden | L-velden | - |
| zonder developer token | G-dt (sync slaagt, geen developer-token-header, op een bureaukoppeling) | - | - | - |
| geen of ingetrokken koppeling, omgevingstoken staat er | G-ing (ingetrokken), G-geen (geen rij): geen credentials, overgeslagen, en ook als de splitsing de klant had doorgelaten geeft de credentials-laag niets, dus syncClient doet nul verzoeken (los getoetst; sinds 8 december 2026 geen terugval) | - (sinds 11 december 2026 geen terugval, O8) | - (idem) | - (idem) |

Elk scenario toetst de run (status, reden), wat er geschreven is (rijen voor en na), de
koppelings- of statusrij (`last_sync_at`/`last_successful_sync_at`, `status`, `last_error`) en daarna
de lezer.

## 3. De keten tot de lezers

| Na | Wat de lezer zegt |
|---|---|
| G-a (leeg) | `client_sync_status` partial/partial, `last_successful_sync_at` blijft oud; `checkDataFreshness` partial "onvolledig"; datastand houdt de oude geslaagde sync en `dataTotVanMaandbron` telt de lopende maand niet als gemeten; badge amber "Cijfers actueel, laatste sync onvolledig". |
| G-b, G-b2 (toegang) | statusrij `toegang_verlopen`; `checkDataFreshness` stale "Koppel Google Ads opnieuw via Instellingen"; badge rood "Opnieuw koppelen" (niet bij een klant zonder Google-kanaal en zonder Google-rijen). Bij `invalid_grant` met bureaucredentials ook de bureaukoppeling op `verlopen`; daarna geeft `credentialsVoorBureau` null, ook met een omgevingstoken, en schrijft de cron elke nacht "staat op 'verlopen' ...; opnieuw koppelen" (toegang_verlopen). |
| G-b3, G-c4 (mislukt) | statusrij failed/stale; versheid "is mislukt"; badge amber "Laatste sync mislukt". |
| G-c2/c3/c5/c6 (deels) | dataset failed, niets van die dataset geschreven, run partial. |
| M/L/X-a | run failed, `last_sync_at` oud, `last_error` gezet; de dagstand rekent vanaf de oude geslaagde sync en zegt nooit "actueel" door deze run. |
| M/L/X-b | koppeling `expired`; `leesKanaalKoppelingen` geeft `opnieuwKoppelen: true`; Instellingen toont "Opnieuw koppelen" (amber) in plaats van groen "Gekoppeld". |
| M/L/X-c | het mislukte niveau of rapport is failed met de reden, de rest staat er; de koppeling blijft active met `last_error`. |
| knop (POST /api/sync) | failed: 502, rood met de reden; partial of een mislukte dataset: amber "Deels gesynchroniseerd". |

**Wat de analyses er NIET van zien (open punt O9).** Weekly, biweekly en monthly roepen
`checkDataFreshness` alleen aan als er geen data is. Monthly blokkeert verder alleen op de datastand.
Na G-a of G-b staat de data er nog en is de datastand "actueel", dus de analyse draait zonder melding
over de mislukte of onvolledige laatste sync. De kanaalanalyses kijken alleen naar dag- en maandstand
(O6). Wel gerepareerd: de melding die `checkDataFreshness` geeft, klopt nu ook in die tak.

## 4. Gevonden en gerepareerd

Elke reparatie heeft een test die op de ongewijzigde code faalde. "Op 508fa55" geeft de check en
de uitkomst van de eerste run zonder reparatie. Totalen op 508fa55: Google 51 van 98 checks rood,
Meta 23 van 48, LinkedIn 19 van 38, Microsoft 14 van 38. De weergavetest draaide niet, omdat de
modules die hij toetst nog niet bestonden.

R14 tot en met R17 komen uit de review van de eerste ronde. Hun kolom "Op 508fa55" geeft de uitkomst
op 3cb19f5, de commit van die ronde. Met de tests van nu en de code van 3cb19f5 faalden: Google 5
checks, Meta 2, LinkedIn 1, Microsoft 1, weergave 6 en credentials 2.

R18 komt uit de review van de tweede ronde. Met de test van nu en de code van da08265 faalden in
lib/tenancy/__kanaal_credentials_test.ts 12 checks: per kanaal (Meta, LinkedIn, Microsoft) en per
status (`verlopen`, `fout`) de credentials en de stand in Instellingen.

R19 komt uit de review van de derde ronde. Met de tests van nu en de code van ae556aa faalden in
lib/tenancy/__kanaal_credentials_test.ts 24 checks voor R19 (per kanaal vier gevallen, telkens de
credentials en de stand in Instellingen; daarnaast 6 checks op het nieuwe veld `opnieuwKoppelen` bij
`verlopen`/`fout`, dat er toen nog niet was), in lib/tenancy/__credentials_test.ts 5 en in
lib/sync/__cron_koppeling_test.ts 1.

| # | Wat | Test | Op 508fa55 | Reparatie |
|---|---|---|---|---|
| R1 | Google: leeg antwoord op de accountmaanden telde als geslaagde sync | G-a | run success, `last_successful_sync_at` = nu, dataTot t/m gisteren, badge groen | `lib/sync/leeg-antwoord.ts`; `voorafFout` in `syncClient` (lib/sync/orchestrator.ts) |
| R1b | Google-dagpad: leeg antwoord schoof de dagstand op | G-d1 | `ads_account_daily` geslaagd, `tot` naar 2026-12-06 | leeg-regel in de `haal` van `syncGoogleDagen` (orchestrator.ts) |
| R2 | `checkDataFreshness` zei "Data is actueel" na een mislukte, onvolledige of geweigerde run | W-fresh-1..3, G-a, G-b, G-b3 | "Data is 61 uur oud" / "Data is actueel" | drie blokken in lib/sync/freshness.ts op `last_sync_status` |
| R3 | Google: het vroege pad (verlopen token) liet `client_sync_status` op success/fresh | G-b, G-b2, G-b3, G-c4 | statusrij ongewijzigd success/fresh, badge groen | upsert in het vroege pad, `toegangsfout` in het resultaat, samenvatting "opnieuw koppelen" |
| R3b | Google: het eindpad herkende een toegangsfout nooit (de melding stond niet in de datasetfout) | G-c5 (401 in de stroom) | toegangsfout leeg | `syncDataset` neemt de geregistreerde melding op |
| R3c | De bureaukoppeling bleef `actief` na `invalid_grant` | G-b, W-markeer-1..4 | `actief` | `verwerkGoogleToegang` + `markeerKoppelingVerlopen`, aangeroepen in de route en de cron |
| R4 | Google: `getDevicePerformanceByMonth` slikte fouten stil | G-c3 | 1 rij geschreven, dataset geslaagd | `recordFetchFailure` in beide catches (lib/api/google-ads.ts) |
| R4b | Google: geo en regio per maand noteerden hun fout niet | G-c6 | geo en vier landtabellen "geslaagd, 0 rijen", run success | `recordFetchFailure` ook bij `segment === "month"` |
| R4c | Google: een stroom die halverwege brak (HTTP 200, laatste batch `{error}`) telde als volledig | G-c5 | run success, halve data geschreven | `queryGoogleAds` gooit op een `error`-batch, met de code in de tekst |
| R5 | POST /api/sync gaf 200 bij failed; de knop werd groen, ook bij partial | W-knop-1..6, W-bedrading | altijd 200, groen | `lib/sync/sync-knop.ts`; 502 bij failed; knop amber "Deels gesynchroniseerd" |
| R6 | Meta: paginering die brak telde als volledig, een poll-fout werd genegeerd (30 keer doorpollen), de foutcode viel weg, een netwerkfout of HTML-body brak de hele run af | M-c1, M-b2, M-b1, M-c3 | pagina 1 geschreven; 330 polls voor 11 pulls; geen `(code 190)`; SyntaxError | lib/meta/sync.ts: `graphFout`, try/catch om de hele pull, poll- en paginacontrole |
| R6b | Meta: het entiteits-id werd niet gevraagd, dus `entity_id` was in het echt null | M-velden | `entity_id` null op alle niveaus | `ID_VELD` per niveau in `fields` |
| R7 | Meta/LinkedIn/Microsoft: een token dat midden in de run verliep, zette de koppeling terug op `active` | M-b1, M-b2, L-b2, L-b2m, X-b2, X-b2m | `active` | `schrijfConnectie`: `expired` bij `eersteToegangsfout(failed)` (lib/sync/kanaal-runs.ts) |
| R8 | LinkedIn: een mislukte entiteitenlijst las als "geen campagnes", upsertfouten werden genegeerd, een lege lijst werd toch opgevraagd | L-c1, L-b2 | geen fout; CAMPAIGN en CREATIVE toch opgevraagd | `getJson` registreert (lib/linkedin/entities.ts); entiteitenblok in `withFetchFailures`; `syncLinkedinLevel` slaat lege entiteiten over |
| R8b | LinkedIn: `dateRange` en `pivotValues` werden niet gevraagd, dus datum en entiteit waren null | L-velden, L-c1 | `date` en `entity_urn` null | beide velden in elke veldenset |
| R9 | Meta/LinkedIn/Microsoft: leeg antwoord op accountniveau telde als geslaagd, ook in de backfill | M-a, L-a, X-a, M/L/X-backfill | completed, `last_sync_at` nieuw, dagstand "actueel" | leeg-regel in `syncMetaLevel`, `syncLinkedinLevel`, `syncMicrosoftDagen` |
| R10 | Google-nachtcron: "opnieuw koppelen" stond alleen in sync_runs | W-spoor-1/2, W-bedrading | statusrij failed/stale | `noteerOvergeslagenSync(..., toestand)`; de cron geeft `syncStatusVoorReden(reden)` mee |
| R11 | Meta: een netwerkfout op de preflight liet geen run-rij na | M-b3 | geen rij | try/catch met `noteerKanaalRunMislukt`, daarna doorgooien |
| R12 | Instellingen toonde groen "Gekoppeld" bij `expired` | M-b0, L-b2, X-b2, W-bedrading | geen `opnieuwKoppelen` | `KanaalKoppelingStand.opnieuwKoppelen`; kop "Opnieuw koppelen" (amber) |
| R13 | LinkedIn/Microsoft: een storing op het tokenendpoint (429, 5xx, HTML) zette de koppeling op `expired` | L-b3, L-b4, X-b3, X-b4 | `expired` (LinkedIn bij 429; bij 503 HTML zelfs geen run-rij) | `refreshAccessToken`/`refreshMicrosoftToken` geven alleen null bij 400/401 en gooien anders; de kanaalrun boekt een failed-run "tokenendpoint ... (geen verlopen token)" en gooit door |
| R14 | Google: na R3c viel een bureau met een koppeling op `verlopen` (of `fout`) stil terug op het omgevingstoken en het MCC van het platform. De melding "opnieuw koppelen" verdween dan na één nacht. Dit pad ontstond pas door R3c. | G-b, credentials-test | `bron: "omgeving"` | `credentialsVoorBureau` geeft null bij een rij op `verlopen` of `fout`; de terugval blijft alleen voor een bureau zonder rij of met een ingetrokken koppeling (lib/tenancy/credentials.ts). De route zegt bij null wat er te doen is. |
| R15 | De leeg-regel telde de rijen van de klant, niet van het account. Na een herkoppeling naar een ander account keurden de rijen van het oude account elke lege sync van het nieuwe af. | M-a3, L-a3, X-a3, W-leeg-6 | run failed "leeg antwoord" | `leegTerwijlDataBestond` neemt een verplicht `account` (Meta `entity_id` zonder `act_`, LinkedIn `entity_urn`, Microsoft `entity_id`; Google `null`, O12) |
| R16 | Badge zonder datastand: een partial run werd binnen 24 uur "fresh", dus groen | W-her-5, W-badge-8, W-badge-9 | `{basis: "fresh"}` | `herrekendeFreshness` geeft na partial `partial`/`stale`; `badgeToestand` zonder datastand laat failed/partial vóór een "fresh" gaan |
| R17 | Google: 401 UNAUTHENTICATED met `CUSTOMER_NOT_FOUND` (fout customer_id) las als "opnieuw koppelen" | G-b4, W-tf | toegangsfout `geweigerd`, statusrij `toegang_verlopen` | uitzondering in `toegangsfout`; de stroomfout neemt de `details` mee (lib/api/google-ads.ts). `NOT_ADS_USER` blijft `geweigerd`: daar is opnieuw koppelen met het goede account de oplossing. |
| R18 | Meta/LinkedIn/Microsoft: R14 gold alleen voor Google. Een bureaukoppeling op `verlopen` of `fout` viel stil terug op het platformtoken (`META_ADS_ACCESS_TOKEN`, `LINKEDIN_REFRESH_TOKEN`, `MICROSOFT_ADS_*`), de nachtsync draaide die klanten op de sleutels van het platform, en Instellingen noemde het kanaal bruikbaar (bron omgeving), dus zonder "opnieuw koppelen" | kanaal-credentials-test (R18) | `bron: "omgeving"`; `bruikbaar: true` | `geheimVoorKlant` meldt een kapotte rij (`isKapotteKoppeling`) en de drie `*CredentialsVoorKlant` geven dan null (lib/tenancy/kanaal-credentials.ts); `bureauKoppelingStand` telt de omgeving dan niet mee (lib/sync/kanaal-koppeling.ts). De cron slaat zo'n klant niet over (lib/sync/cron-koppeling.ts houdt `fout` en `verlopen` in de lijst), dus hij krijgt een failed-run; de melding noemt nu ook "opnieuw koppelen" (lib/sync/kanaal-runs.ts). |
| R19 | Alle vier de kanalen: een bureaukoppeling op `actief` zonder bruikbaar token (token_ref leeg, of token_ref gezet maar `lees_oauth_geheim` gaf niets of witruimte; bij Meta/LinkedIn/Microsoft ook een JSON-geheim zonder `refreshToken`) viel na R14/R18 nog stil terug op het omgevingstoken. De cron sloeg zo'n bureau niet over (lib/sync/cron-koppeling.ts noemt het al een kapotte koppeling), dus de run draaide, maar op de sleutels van het platform; Instellingen noemde het kanaal bruikbaar (bron omgeving), of bij een lege kluis zelfs "verbonden via OAuth" | credentials-test, kanaal-credentials-test (R19), cron-koppeling-test | `bron: "omgeving"`; `bruikbaar: true` | Eén regel voor alle kanalen: `leesBureauToken` (lib/tenancy/koppelingen.ts) geeft `geen` (geen rij, of `ingetrokken`: terugval mag), `kapot` (`verlopen`, `fout`, of `actief` zonder bruikbaar token: geen terugval) of `bruikbaar`. `credentialsVoorBureau` en `geheimVoorKlant` geven bij `kapot` null; `bureauKoppelingStand` leest de kluis mee en zet `opnieuwKoppelen` met de reden (kanaalsectie in Instellingen); `/api/connections` zet `opnieuwKoppelen` per koppeling en `KoppelingKaart` toont dan amber "Opnieuw koppelen" in plaats van "Verbonden" of "Niet verbonden". De failed-run noemt het: Meta/LinkedIn/Microsoft met de vaste melding in lib/sync/kanaal-runs.ts ("'actief' zonder bruikbaar token in de kluis ...: opnieuw koppelen"), Google in de cron met `redenZonderCredentials` ("staat op 'actief', maar de kluis geeft geen bruikbaar token; opnieuw koppelen", toestand `toegang_verlopen`) als de product-sleutels er zijn; ontbreken die, dan de oude neutrale reden zonder "opnieuw koppelen". `isKapotteKoppeling` (alleen de status) is vervallen. |

Nieuwe modules: `lib/sync/toegangsfout.ts`, `lib/sync/leeg-antwoord.ts`, `lib/sync/badge-toestand.ts`
(puur, client-veilig) en `lib/sync/sync-knop.ts`. `FakeSupabase` kreeg upsert-op-sleutel als opt-in
(`new FakeSupabase({ upsertOpSleutel: true })`; zonder de optie blijft het gedrag gelijk, zie W-fake-1).
De badge-keuze is uit de component gehaald. W-badge-regressie legt alle 720 oude combinaties naast
een letterlijke kopie van de oude logica.

Er is geen migratie nodig. `client_sync_status.last_sync_status` en `freshness_status` hebben geen
CHECK; `expired` mag al in `meta_connections` en `microsoft_connections`.

## 5. Open punten (niet in deze stap gebouwd)

| # | Punt | Waar | Waarom niet klein |
|---|---|---|---|
| O1 | Een mislukte of lege dataset zet `ads_dimension_availability.is_available` op false en `months_available` op 0, terwijl de oude rijen blijven staan. De analyse zegt dan "dimensie niet beschikbaar" in plaats van "sync mislukt". R1 en R4 raken dit vaker, want account en device komen nu ook op failed. In G-a staat `notes` wel op de leeg-melding. | lib/sync/orchestrator.ts:977-990; lezer lib/analysis/dimension-availability.ts | verandert wat de maandanalyse meeneemt; vergt een besluit over `is_partial` en een toets op de analyse-uitvoer |
| O2 | **GEREPAREERD (8 en 9 december 2026).** `getProductPerformanceByMonth` slikte fouten stil (twee vragen); sinds 8 december registreert hij ze. De toets van 9 december liet zien dat het erger was: de Shopping-vraag gaf bij elk account 0 rijen ZONDER fout (achttien accounts met Shopping-kosten sinds oktober 2025, waarvan acht van campagnes die nu actief zijn; geen enkele Shopping-productrij), en de run boekte "geslaagd, 0 rijen". Nu (blok C-c): leeg naast Shopping-kosten in dezelfde run is "ophalen mislukt" met een peilvraag zonder filters (`lib/sync/product-dekking.ts`, `peilShoppingView`), en `campaign.status` staat in de SELECT (segmenterende resource, zoals bij O13). Of dat laatste de oorzaak was, zegt de peilvraag bij de eerstvolgende sync. Een account zonder Shopping-kosten van ACTIEVE campagnes blijft geslaagd met 0 rijen: geen valse partial (de productvraag filtert op `campaign.status = 'ENABLED'`, de controle telt dus ook alleen actieve campagnes; review C-c punt 1). | lib/api/google-ads.ts (`getProductPerformanceByMonth`), lib/sync/orchestrator.ts | getest in lib/sync/__productsync_leeg_test.ts |
| O3 | LinkedIn geeft `campaigns=<account-urn>` mee voor de ACCOUNT-pivot. | lib/linkedin/sync.ts:135 | alleen tegen de echte API te bewijzen of dat 400 geeft of genegeerd wordt |
| O4 | LinkedIn-entiteiten zonder paginering; de paden `adCampaignGroups?q=search`, `adCampaigns?q=search` en `creatives?q=criteria&campaign=` volgen niet de versie-API (`/rest/adAccounts/{id}/...`, creatives met `campaigns=List(...)`). | lib/linkedin/entities.ts:145-180 | alleen live vast te stellen. Gevolg van R8: is een pad fout, dan is elke LinkedIn-run rood (failed, `last_sync_at` bevroren) terwijl de accountcijfers wel binnenkomen. Bewust zo gelaten: een kanaalrun kent alleen completed en failed, en een mislukt campagneniveau maakt bij Meta, LinkedIn en Microsoft de run ook failed. Zonder R8 zou een fout pad stil en groen nooit campagnecijfers opleveren. Live (gelezen 7 december 2026): `linkedin_sync_runs` is leeg en de enige `linkedin_connections`-rij is de demo, op `disabled`. Er is dus geen klant die van groen naar rood gaat. **Bij de eerste echte LinkedIn-koppeling eerst één run nalezen** (`linkedin_sync_runs.error`). |
| O5 | LinkedIn- en Microsoft-tabblad tonen geen koppelwaarschuwing (Meta wel). | components/dashboard/linkedin-view.tsx, microsoft-view.tsx; voorbeeld meta-view.tsx:96-104 | hoort bij Fase 7 (kanaaltabs indelen) |
| O6 | Kanaalanalyses kijken niet naar de laatste run: een run die het campagneniveau miste, levert een analyse op actuele accountcijfers en verouderde campagnecijfers, zonder melding. | lib/analysis/kanaal-datapoort.ts:29-45 | raakt de analyse-uitvoer en de prompt; eigen meting nodig |
| O7 | Meta: code 190 zet alleen de klantkoppeling op `expired`, niet de bureaukoppeling (het token is per bureau). | lib/sync/kanaal-runs.ts:208 en `schrijfConnectie` | bureaubrede gevolgen; zelfde besluit als vraag 2 hieronder, maar dan voor Meta |
| O8 | GESLOTEN voor alle kanalen. Google: sinds 8 december 2026 geen terugval meer, ook niet zonder rij of na intrekken (`googleToegangVoorBureau` in lib/tenancy/credentials.ts; kettingtest G-ing en G-geen). Meta, LinkedIn, Microsoft: sinds 11 december 2026 ook niet (review C1, docs/gedeelde-accounts.md: met de terugval las een bureau na het intrekken van de eigen koppeling elk account dat het aan een klant had gehangen met het platformtoken; toets lib/sync/__kanaal_geen_omgevingsterugval_test.ts). De geschiedenis hieronder: Opgelost in R14 (Google), R18 (Meta, LinkedIn, Microsoft) en R19 (alle vier): een bureau met een koppeling op `verlopen` of `fout`, of op `actief` zonder bruikbaar token (token_ref leeg of de kluis leeg), valt niet meer terug op de omgeving. Wat blijft: een bureau ZONDER rij, of met een ingetrokken koppeling, valt nog wel terug op het omgevingstoken. Dat is de oorspronkelijke terugval (live is `agency_connections` leeg, gelezen 7 december 2026). Ook een LEESFOUT op `agency_connections` leest daar (bij de kanalen) als "geen rij" (`leesKoppeling` geeft dan null) en valt dus terug; voor Google is dat sinds 8 december 2026 `niet_leesbaar` (503, geen credentials, geen terugval); een leesfout op de kluis (`lees_oauth_geheim` met een fout) leest als een lege kluis en is dus kapot, zonder terugval. | lib/tenancy/koppelingen.ts (`leesBureauToken`, toestand `geen`); de terugval zelf in lib/tenancy/credentials.ts (`credentialsUitOmgeving()` onderaan `credentialsVoorBureau`) en lib/tenancy/kanaal-credentials.ts (de `envToken`-takken van de drie `*CredentialsVoorKlant`) | een besluit over de terugval zelf, niet over deze keten |
| O9 | Google-analyses (weekly, biweekly, monthly) melden een mislukte of onvolledige laatste sync niet als er nog data staat (zie sectie 3). | app/api/analysis/weekly/route.ts:142-149; biweekly/route.ts:189-207; monthly/route.ts:2191-2192 en :2237-2238 | een melding in de analyse-invoer verandert de prompt (evaluatieset en proefbank opnieuw, kost geld); een veld in het antwoord ziet niemand zonder UI. Eerst kiezen waar de melding hoort. |
| O10 | Meta/LinkedIn-backfill: `hasFetchFailure(meta:<niveau>)` blijft over de hele backfill staan. Faalt maandstuk 3, dan tellen alle latere stukken van dat niveau ook als mislukt en worden niet geschreven. | lib/meta/sync.ts:201 met :394; lib/linkedin/sync.ts (`syncLinkedinBackfillRun`) | per stuk een eigen verzamelaar is een kleine wijziging, maar het verandert wat een backfill schrijft na een fout; met eigen test, apart |
| O12 | Google: `ads_account_monthly` en `ads_account_daily` hebben geen account-kolom (gelezen 7 december 2026, opnieuw nagelezen in de review van de tweede ronde: alleen `client_id`). De leeg-regel telt daar dus per klant. Koppel je een klant aan een ander customer_id, dan keuren de rijen van het oude account een lege sync van het nieuwe af ("leeg antwoord"), tot het nieuwe account besteedt of het venster voorbij is. | lib/sync/orchestrator.ts:540 en :1048 (`account: null`) | vergt een kolom `customer_id` (migratie) en een backfill van de bestaande rijen; bij Meta, LinkedIn en Microsoft wel opgelost (R15) |
| O13 | **GEREPAREERD (8 december 2026, branch claude/sync-quotum): `ads_region_monthly` en `ads_region_daily`.** De sync van 8 december (na de leesbare foutkern) liet de oorzaak zien: `queryError.EXPECTED_REFERENCED_FIELD_IN_SELECT_CLAUSE: The following field must be present in SELECT clause: 'campaign.status'` (request-id uTM4NaLOxblBt9TkrDuWbQ en andere). In de v23-veldreferentie van `geographic_view` is `campaign` alleen een segmenterende resource (de enige attributed resource is `customer`); een veld daarvan in de WHERE moet ook in de SELECT. `campaign.status` (en `geographic_view.location_type`, zoals in de geslaagde geo-query op dezelfde view) staat nu in de SELECT. Kettingtest G-e1 geeft de live fout op de oude vorm en toetst dat de nieuwe slaagt. Andere queries die op `campaign.status` filteren zonder hem te selecteren slaagden in dezelfde runs (daar is campaign een attributed resource of de resource zelf); die zijn niet gewijzigd. Dezelfde vorm heeft alleen `shopping_performance_view` (`getProductGroupPerformance`, `getProductPerformanceByMonth`; de laatste "slaagde" live 35/35, maar met alleen PMax-rijen: de Shopping-vraag gaf bij elk account 0 rijen, zie blok C-c hieronder): campaign.status staat daar sinds 9 december ook in de SELECT. De regio-inhaalslag (37 maanden) is begrensd op 6 maandstukken per run en de staatnamen worden per run één keer opgezocht (kop van lib/sync/quotum.ts). Live te bevestigen in de eerstvolgende sync. | lib/api/google-ads.ts (`regionPerformance`) | de eis volgt uit campaign als segmenterende resource; alleen de echte foutkern liet hem zien |
| O11 | Microsoft: een afgekapte CSV in een geldige zip (een rij met een ander veldental) wordt stil overgeslagen. | lib/microsoft/transform.ts:19-21 | of het voorkomt, is alleen live te zien; de regel is bewust gekozen tegen voetteksten |

## 6. Rechten

`lib/auth/__niet_admin_routes_test.ts` toetst drie lagen. De **echte middleware** draait met een echte
`@supabase/ssr`-client en een sessiecookie per rol, tegen een nagebootste Supabase op HTTP-niveau.
Een zelftest stopt alles als de nep-sessie niet herkend wordt. De **rechtentabel** is gedragsmatig
getoetst. Wat elke **route-handler** zelf eist, is statisch getoetst, plus het gedrag zonder sessie
(401 of de redirect met `oauth_error`, zonder enig verzoek). Statisch betekent: het slot staat vóór
de eerste data-aanroep, EN de weigering wordt teruggegeven (`if (x) return x`, of een tak met een
return). Een zelftest keurt een slot zonder return af. De twee routes zonder eigen slot
(`/api/connections`, `/api/health/client`) zijn statisch getoetst op hun databronnen: alleen
`leesKoppelingen(supabase, user.agencyIds[0])`, of elke lezing gefilterd op de `clientId` uit de
querystring, die de middleware op scope toetst. Ook daar keurt een zelftest een query zonder filter
af. Wat statisch niet te zien is (een return die een verkeerde waarde teruggeeft, een slot dat zelf
fout beslist), is het gedrag met een echte sessie hieronder.

Effectief, middleware en route samen:

| pad | middleware | route | viewer, brand_strateeg, beurs_manager | performance_marketeer | it | admin |
|---|---|---|---|---|---|---|
| POST /api/sync, /sync/meta, /linkedin, /microsoft, /merchant | sync:run | sync:run | nee | ja | ja | ja |
| GET /api/connections | connection:manage | - | nee | nee | ja | ja |
| GET/POST/DELETE /api/kanaal-koppeling | connection:manage | connection:manage | nee | nee | ja | ja |
| GET /api/oauth/{p}/start en /callback | client:read | connection:manage | nee | nee | ja | ja |
| POST /api/oauth/{p}/disconnect | settings:write | connection:manage | nee | nee | **nee** | ja |
| /api/admin/users (GET/POST/PATCH/DELETE), /admin/agencies, /admin/full-branding | user:manage | user:manage | nee | nee | nee | ja |
| /api/admin/whitelabel, /admin/segmentatie, /api/platform/god-view | user:manage of client:read | platform | nee | nee | nee | alleen platformbeheerder |
| /api/health, /api/eval, /api/generation-jobs | system:ops | - | nee | nee | ja | ja |
| PATCH /api/agency/branding | settings:write | lid van het bureau | nee | **ja** | nee | ja |

Alleen met een echte sessie te bewijzen: de route-laag MET een rol. `cookies()` werkt alleen binnen
een Next-verzoek, en een testnaad om een gebruiker in te prikken komt er niet. Te doen: inloggen als
viewer en als performance_marketeer en POST /api/sync, POST /api/oauth/google_ads/disconnect en GET
/api/admin/users proberen. Verwacht voor de viewer 403/403/403, voor de marketeer het sync-pad/403/403.

## 7. Vragen aan de eigenaar (voorlopig antwoord zoals gebouwd)

1. **"Een rol lager dan admin kan geen sync starten."** De rechtentabel geeft performance_marketeer en
   it `sync:run`, en it ook `connection:manage` en `system:ops` (lib/auth/roles.ts:96-112). Voorlopig is
   dat zo gelaten en vastgelegd in N-puur. Een sync door een marketeer kan via `verwerkGoogleToegang`
   de bureaukoppeling op `verlopen` zetten. Dat is een systeemmarkering op grond van een bewezen
   `invalid_grant`, geen gebruikersactie, en het geheim verandert niet.
2. **Bureaukoppeling bij een toegangsfout.** Alleen `invalid_grant` bij de tokenwissel van Google zet
   de bureaukoppeling op `verlopen`. Dat is de enige melding die zeker over het bureautoken gaat. Een
   401 op een API-aanroep laat hem staan. Een koppeling op `verlopen` of `fout` valt niet terug op het
   omgevingstoken (R14 voor Google, R18 voor Meta, LinkedIn en Microsoft), en een koppeling op `actief`
   zonder bruikbaar token ook niet (R19, alle vier). Of Meta code 190 ook de
   bureaukoppeling op `verlopen` zet (O7), wacht op hetzelfde besluit.
3. **De badge bij actuele cijfers en een mislukte laatste sync** is amber ("Laatste sync mislukt" of
   "laatste sync onvolledig"), niet groen. De cijfers kloppen, maar groen naast een mislukte run is de
   stille groene badge waar deze test naar zocht.
4. **PATCH /api/agency/branding**: een performance_marketeer kan de brand_guide van het hele bureau
   wijzigen (middleware `settings:write`, route alleen lid van het bureau). Zo gelaten en vastgelegd.
   Moet dat `user:manage` worden?
5. **it kan een bureaukoppeling maken maar niet ontkoppelen** (disconnect valt in de middleware onder
   `settings:write`, en dat recht heeft it niet). Dat is strenger dan bedoeld, geen lek. Zo gelaten.

## 8. Alleen met een echte koppeling te bewijzen

- De exacte foutteksten bij een verlopen token: Google `invalid_grant` en 401 `UNAUTHENTICATED` (ook
  in de stroom), Meta code 190 in de poll en op een resultatenpagina, LinkedIn 401 op adAnalytics en
  de entiteiten, Microsoft 401 met `AuthenticationTokenExpired`. Geeft Microsoft REST een 200 met een
  foutbody, dan valt dat nu NIET onder de toegangsfout en blijft de koppeling active.
- Welke velden de API's werkelijk teruggeven. De reparaties R6b en R8b gaan uit van de documentatie:
  alleen wat in `fields` staat.
- De vorm van Meta's paginering (`paging.next`) en van een fout halverwege.
- De paden van de LinkedIn-entiteiten en hun paginering (O3, O4).
- Of een leeg antwoord ooit legitiem is voor een venster waarin wij al rijen hebben. De leeg-regel
  gaat ervan uit dat dat niet zo is.
- `refresh_fact_from_legacy`: dat een ongewijzigde legacy-tabel ongewijzigde views geeft. Hier is dat
  nagebootst met `nepProjectie`.
- Welke `AuthenticationError`-subcodes van Google Ads met 401 UNAUTHENTICATED komen, en welke echt om
  opnieuw koppelen vragen. Gebouwd: `CUSTOMER_NOT_FOUND` niet (fout customer_id), `NOT_ADS_USER` wel
  (ander Google-account nodig). Andere subcodes vallen onder "geweigerd".
- Of LinkedIn en Microsoft bij een ingetrokken refresh token 400 of 401 geven. R13 rekent beide als
  geweigerd.
- De cron-volgorde onder echte tijdsdruk (`maxDuration`).

## 9. Wat de nep-API niet is

Geen contracttest. De antwoorden volgen de documentatie van de platforms en onze eigen parsers, niet
een opname van echt verkeer. Een groene kettingtest bewijst dat de keten klopt GEGEVEN deze
antwoorden: dat een lege, geweigerde of halve sync niet als vers en volledig gemeld wordt. Hij bewijst
niet dat de platforms zo antwoorden. Dat is sectie 8.

Ook niet getoetst in tsx, wel nodig na deze wijziging: de rookproef (de badge-component en de
koppelingskop zijn omgebouwd), en de knop en de koppen in de browser met een server.
