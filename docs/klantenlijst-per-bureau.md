# De klantenlijst per bureau, uit `accounts`

Gebouwd op 8 december 2026 (branch `wt/klantenlijst-per-bureau`, basis 7f36a4a). Dit document is de
bouwspecificatie, met bovenaan wat er in de bouw ANDERS is gegaan dan de specificatie en waarom (na twee
kritische lezingen), en de open vragen. Waar de specificatie hieronder en dit eerste deel botsen, geldt dit
eerste deel en de code.

## In het kort

- **Eén bron.** De zijbalk, de klantkiezers, Klanten, Portfolio, Vandaag, het palet, de Decision Terminal,
  het beheer en de rapportages lezen hun klanten via `GET /api/klanten` -> `klantenlijstVoor` in
  `lib/tenancy/klanten.ts`: uit `accounts`, per bureau. `app_settings.api_clients` wordt in de app niet
  meer gelezen of geschreven (alleen de demoseeds en -teardowns houden het nog gelijk, voor een
  terugdraaiing; `lib/__klantenlijst_een_bron_test.ts` bewaakt dat).
- **De regel** (`magKlantInLijst`, gelijk aan de RLS van migratie 118): toets-* nooit (ook niet bij het
  platform); platform alles; anders alleen accounts van de eigen bureau(s), en daarbinnen de scope
  (organisatiebreed = alles van het bureau; beperkte rol of viewer = `user_clients`).
- **De browser** bewaart de lijst alleen in het geheugen (`lib/clients.ts`, `useKlanten`), niet in
  localStorage; uitloggen vergeet hem (`vergeetKlanten`).
- **Migratie 123** (`app_settings` niet meer leesbaar voor `authenticated`) is GEDRAAID op 10 december 2026
  (na de deploy, met akkoord eigenaar). `api_clients` bevat alleen nog de vier demo-klanten en blijft staan: de
  demoseeds houden hem bij, niets in de app leest hem.

Tests: `lib/tenancy/__klantenlijst_test.ts` (de regel, twee bureaus, viewer, toets, fout, zichtbaarheid,
blokken), `lib/__klantenlijst_winkel_test.ts` (de winkel, generaties, hydratatie),
`lib/__klantenlijst_een_bron_test.ts` (ratel), `lib/auth/__niet_admin_routes_test.ts` (het slot van de
route).

## Afwijkingen van de specificatie, en waarom

1. **Hydratatie (useKlanten).** De specificatie liet de hook `getAllClients()` bij elke render berekenen,
   met een begintoestand uit de winkel. Op de server is `isDemoMode()` altijd false; in de browser met
   `?demo=1` niet. De eerste render in de browser zou dus de demoklant tonen en de server-HTML niet: een
   hydratatiefout (console.error), die de rookproef afkeurt. De hook gebruikt nu `useSyncExternalStore`
   met een server-snapshot (de begintoestand) en een tweede `useSyncExternalStore` als "gemount"-vlag:
   tot de mount geen klanten (de `klanten`-useMemo), daarna de winkel. Geen setState in een effect
   (lint-ratel). Getoetst met `renderToString` terwijl de winkel al gevuld is (T-B15). De stand zelf gaat
   niet langs de vlag: tijdens SSR en hydratatie geeft `useSyncExternalStore` al de server-snapshot (een
   tweede voorwaarde daar was dode code, review ronde 2).
2. **De zichtbaarheidsselectie van het platform verbergt nieuwe klanten niet meer.** Vandaag is elke live
   gebruiker platformbeheerder (`docs/platformbeheer.md`), en `visible_client_ids` (5 ids, van 21 augustus)
   filterde zijbalk, Klanten, Portfolio, Vandaag, palet en terminal. Volgens de specificatie bleef een net
   toegevoegde klant voor hen dus overal weg, terwijl het scherm "staat nu in de zijbalk" zei. Nu telt een
   account dat NA de laatste opslag van de selectie is aangemaakt (`accounts.created_at >
   app_settings.updated_at`) als zichtbaar; wie de selectie daarna opslaat, slaat hem mee op. Server-side
   in `klantenlijstVoor` (T-S15), geen schrijfactie. Live gemeten op 8 december 2026: geen enkel account is
   jonger dan de selectie, dus vandaag verandert er niets.
3. **Volgorde.** De specificatie beloofde dat de volgorde van het blob "alfabetisch, demo's achteraan" was
   en dat de zijbalk van het platform dus niet versprong. Live gemeten (8 december 2026, `with ordinality`):
   op 25 van de 74 plaatsen staat in het blob een andere klant dan bij alfabetische volgorde; het was de
   volgorde van het Google-antwoord bij "Verbinding testen". De demo's stonden wel achteraan. De lijst is nu
   alfabetisch (nl, hoofdletterongevoelig), demo's achteraan: de zijbalk van het platform springt eenmalig.
   In demo-modus zet de winkel demo-greentech VOORAAN, ook als hij van de server komt (platform met sessie
   op `?demo=1`), zoals `getAllClients` dat vroeger deed; buiten demo-modus de volgorde van de server (T-B3).
4. **Winkelregels.** Drie regels toegevoegd (de specificatie was er onvolledig of tegenstrijdig in): een
   fout wist het tijdstip van de laatste geslaagde lading (de volgende aanroep probeert opnieuw);
   `forceer` start altijd een nieuw verzoek, ook als er een loopt, en elk verzoek draagt een generatie (een
   ouder antwoord overschrijft geen nieuwer: T-B14); `vergeetKlanten` verhoogt de generatie, zodat het
   antwoord van een verzoek van de vorige gebruiker nergens meer landt (T-B13).
5. **Effecten van Vandaag en Portfolio.** Niet `stand.status` in de deps (dat herstartte het effect bij elke
   overgang, met dubbel laden en een flits van de laadstaat in demo-modus), maar de sleutel van de lijst
   (`klantenSleutel`, de inhoud als JSON) plus één boolean: bij Vandaag `wacht` (ook in demo-modus, zie
   6), bij Portfolio `klaar`. Portfolio doet bij "laden" zonder demoklant niets en blijft op "laden"
   staan in plaats van een lege, geladen tabel te tonen.
6. **De demoklant voor een bureaugebruiker.** De client-side toevoeging van demo-greentech gebeurt alleen
   ZONDER sessie (rookproef, presentatie), en pas NA de lading (geslaagd of mislukt): tijdens het laden is
   nog niet bekend of er een sessie is. Eerder stond hij er tijdens het laden wel, en zag een ingelogde
   bureaugebruiker op `?demo=1` hem even verschijnen en verdwijnen, met een demolading van Portfolio die de
   middleware weigert (403) (T-B3c, review ronde 2). Prijs: zonder sessie verschijnt de demoklant pas na
   één antwoord van `/api/klanten`. Een bureaugebruiker met sessie krijgt hem niet: de middleware
   laat hem `/client/demo-greentech` toch niet openen (`middleware.ts`), en een link die terugstuurt naar
   `/vandaag` is erger dan geen link. Het platform krijgt de demo's uit `accounts`. Bewuste wijziging: een
   bureaugebruiker zag de demo's tot nu toe via het platformblob.
7. **Lezen in blokken.** `klantenlijstVoor` leest `accounts` in blokken van 500 (`.order().range()`), met
   een harde grens: PostgREST kapt stil af op max-rows, en een afgekapte lijst leest als een volledige (T-S16).
8. **Het backfill-script** (`scripts/backfill-google-ads.ts`) eist nu `--bureau=<agency_id>`. Zonder bureau
   zou het de Google-accounts van ALLE bureaus opvragen met de credentials uit de omgeving (het MCC van het
   platform): probleem 1 uit de kop van `lib/tenancy/klanten.ts`. Het blob bevatte alleen accounts onder dat
   MCC. Een lege uitkomst stopt het script hardop, met de vermelding dat de lezing ook gefaald kan zijn
   (`synckandidaten` geeft bij een fout `[]`).
9. **Het slot van de route.** `klantenlijstVoor(` en `getSupabaseAdmin(` staan nu in de DATA-lijst van
   `lib/auth/__niet_admin_routes_test.ts` (anders stond "slot vóór de eerste data-aanroep" altijd groen),
   met een zelftest die een slot ná `klantenlijstVoor` afkeurt. T-R7 eist letterlijk `klantenlijstVoor(db,
   user)` met de variabele uit `requireCapability`, een handler zonder verzoek-argument, niets uit
   querystring, headers of cookies, en een 500 in de tak `!uit.ok`; met zelftests (bureau uit de
   querystring, platform ingeprikt, eigen query, fout als 200).
10. **Kanaalkoppelingen** leiden de gekozen klant af (`clients.some(...) ? gekozen : clients[0]`) in plaats
    van hem in een effect te zetten (lint-ratel: set-state-in-effect). De topbalk gebruikt voor `mounted`
    ook `useSyncExternalStore`.
11. **Instellingen, Klanten in sidebar.** De sectie schrijft geen eigen `visible-clients-changed` meer
    (`zetZichtbareIds` doet het, één event per klik), en toont een fout als het opslaan faalt. De regel
    "Live vanuit Google Ads" (die keek of de eerste klant source google-ads had) is weg.
12. **De route met auth uit** leest de gebruiker twee keer (`getAuthUser` en `requireCapability`); alleen
    lokaal met `O1_AUTH_ENFORCED=false`, bewust geaccepteerd zodat het slot het gewone, herkenbare slot
    blijft. Een platformbeheerder zonder `user_roles`-rij krijgt een 403 (`can(null, "client:read")`);
    live hebben beide platformbeheerders een rol (gemeten 8 december 2026).
13. **Gebruiker zonder bureau** (review ronde 2). Een beperkte rol zonder `user_agencies`-rij krijgt een
    lege lijst (T-S7, de RLS van 118), terwijl de middleware hem zijn `user_clients` wel laat openen. Live
    op 8 december 2026: zulke gebruikers zijn er niet (`user_clients` except `user_agencies` is leeg).
    Drie sloten: `POST /api/admin/users` weigert een uitnodiging die zonder bureau zou eindigen (400,
    `uitnodigingZonderBureau`; alleen nog bereikbaar voor een platformbeheerder zonder eigen bureau); de
    route geeft `zonderBureau: true` en Klanten zegt "je account hangt nog aan geen bureau" in plaats van
    "aan geen klant gekoppeld"; en het beheerscherm toont bij een gebruiker zonder bureau geen keuzes meer
    (alleen zijn bestaande toewijzingen, met "koppel eerst een bureau"): een lege bureaulijst is niet
    "alle" (`lib/auth/beurs-opties.ts`). Alleen `null` (nog geen bureau gekozen bij uitnodigen) is alle.
14. **De route met een echte sessie** (`lib/__klantenlijst_route_test.ts`): de echte handler, met de
    gebruiker uit een sessiecookie via de request-opslag van Next en de nagebootste Supabase van de
    middlewaretest. Gads-9 (alleen in accounts, bureau N) komt bij bureau N en niet bij A; de viewer, de
    viewer met een rij naar een ander bureau en de gebruiker zonder bureau ernaast. Geen testnaad in de
    productiecode.
15. **Commentaar** bijgewerkt dat onwaar werd: `lib/data-access/write-policy.ts` (localStorage, "negeren de
    403"), `lib/indeling/__indeling_rechten_test.ts` (app_settings leesbaar, tot 123),
    `lib/tenancy/google-accountkeuze.ts`, `docs/google-accountkeuze.md` (open vraag 1 OPGELOST),
    `docs/toetsset-google-week.md`, `scripts/toets/seed-toetsset.ts`. De kop van migratie 123 noemt alle
    lezers van `app_settings` (ook `kijker-toegang.ts` en `voorstel-bronnen.ts`).

## Open vragen (besluit eigenaar)

1. **Nieuwe accounts onder het MCC van het platform.** "Verbinding testen" schrijft het blob niet meer.
   Tot nu toe kwam een nieuw account onder het omgevings-MCC via die knop in de zijbalk; nu alleen nog als
   iemand hem via Instellingen > Google Ads-accounts (de accountkeuze) aan het platformbureau toevoegt.
   Standaard in deze bouw: alleen via de accountkeuze.
2. **Cijfers in Portfolio en de meldingen voor een bureau met een eigen koppeling.** Beide halen hun
   cijfers via `/api/google-ads/overview`, en die route gebruikt alleen `credentialsUitOmgeving()` (het MCC
   van het platform). Een klant die een bureau onder zijn eigen OAuth en MCC toevoegt, staat na deze bouw
   wel als rij in Portfolio, maar krijgt een foutrij of geen cijfers (en geen meldingen in de topbalk).
   Staat het account toevallig ook onder het MCC van het platform, dan komen de cijfers via de credentials
   van het platform. Dat is een eigen bouwstap: overview per bureau met `credentialsVoorBureau`. Niet in
   deze bouw. Tot die er is, kan de rij op Portfolio een eigen label krijgen ("cijfers via eigen koppeling
   nog niet beschikbaar") in plaats van een kale foutrij; ook dat hoort bij die bouwstap.
3. **Zichtbaarheid per bureau.** De selectie "Klanten in sidebar" is één globale platformrij; een
   bureaugebruiker ziet al zijn klanten en krijgt de sectie niet. Een eigen selectie per bureau of per
   gebruiker is een eigen bouwstap.
4. **Het blob zelf weghalen.** De demoseeds en -teardowns houden `app_settings.api_clients` nog bij voor een
   terugdraaiing. Weghalen (en de vier uitzonderingen in T-R1 schrappen) kan na een paar weken zonder
   terugdraaiing.

## Alleen met een server, browser of database te bewijzen

Zie hoofdstuk 6 van de specificatie hieronder, met deze aanvullingen: de Portfolio-rij van een klant van een
bureau met een eigen koppeling bekijken (open vraag 2: foutrij of lege cijfers is verwacht); bij de
platformbeheerder een net toegevoegd account in zijbalk en Klanten zien (afwijking 2); de eenmalig
alfabetische volgorde in de zijbalk van het platform (afwijking 3).

---

# Bijlage: de bouwspecificatie (zoals gegeven)

### Bouwspecificatie: de klantenlijst per bureau, uit `accounts`

Basis: commit 7f36a4a. Alle bestand:regel-verwijzingen gelden voor die commit. AGENTS.md geldt volledig
(gates niet los draaien in de hoofdsessie; hier alleen tsc, hygiene, run-tests en losse tests met het
tsx-binary). Geen modelaanroepen, geen build, geen server, geen databaseschrijfacties. De migratie in
stap 3.11 wordt alleen GESCHREVEN, met status NIET GEDRAAID.

### 0. Samenvatting in vijf regels

1. Nieuwe serverfunctie `klantenlijstVoor(db, gebruiker)` in `lib/tenancy/klanten.ts`: de klanten die
   deze gebruiker ziet, uit `accounts`, met naam, kanaal (source), status, bureau en is_primary.
   Platform: alle; anders alleen accounts van zijn bureaus en daarbinnen zijn scope (viewer = user_clients).
   Toets-accounts nooit.
2. Nieuwe route `GET /api/klanten` (dunne schil, service-role, sessie verplicht als de auth aan staat).
3. `lib/clients.ts` wordt een in-memory winkel (geen localStorage meer) met `laadKlanten`,
   `getAllClients`, `useKlanten`, `vergeetKlanten`; `lib/visible-clients.ts` leest de zichtbaarheid uit
   hetzelfde antwoord in plaats van uit `app_settings`.
4. Alle lezers (zijbalk, Klanten, Portfolio, Vandaag, palet, Decision Terminal, topbalk, beheer,
   instellingen, rapportage) gaan via `useKlanten`/de winkel; `saveApiClients`, `getApiClients`,
   `clearApiClients`, `loadApiClients`, `loadVisibleClientIds` verdwijnen. "Verbinding testen" schrijft
   het blob niet meer. `app_settings.api_clients` wordt door niets in de app meer gelezen of geschreven.
5. Migratie 123 (GEDRAAID op 10 december 2026) haalt het leesrecht van `authenticated` op `app_settings` weg: daarmee is
   het lek "elke login leest de platformlijst" ook buiten de app dicht. Draaien pas NA de deploy.

---

### 1. Inventaris van de bestaande code

#### 1.1 De bron vandaag

| Plek | Wat |
|---|---|
| `lib/clients.ts:9-16` | `interface Client { id; name; googleAdsCustomerId?; source: "demo" \| "google-ads" \| "meta-ads" }` |
| `lib/clients.ts:19-33` | `DEMO_CLIENTS` (hardgecodeerd, door niets gebruikt; blijft ongemoeid) |
| `lib/clients.ts:41-42` | sleutels `rm-dashboard-api-clients` (localStorage) en `api_clients` (app_settings) |
| `lib/clients.ts:45-58` | `saveApiClients`: localStorage + `dbUpsert("app_settings", …)` + event `clients-changed` |
| `lib/clients.ts:61-68` | `getApiClients`: leest localStorage (per BROWSER, niet per gebruiker) |
| `lib/clients.ts:71-85` | `loadApiClients`: leest `app_settings.api_clients` met de browsersessie (supabase singleton) |
| `lib/clients.ts:88-96` | `clearApiClients` (geen aanroepers) |
| `lib/clients.ts:104-110` | `getAllClients`: localStorage-lijst, in demo-modus `demo-greentech` vooraan |
| `lib/visible-clients.ts:11-12` | sleutels `rm-dashboard-visible-clients` (localStorage) en `visible_client_ids` (app_settings) |
| `lib/visible-clients.ts:17-37` | `getVisibleClientIds`: cache, anders localStorage, anders alles |
| `lib/visible-clients.ts:39-54` | `setVisibleClientIds`: localStorage + `dbUpsert("app_settings")` (write-policy: `alleenPlatform`, `lib/data-access/write-policy.ts:127-133`) |
| `lib/visible-clients.ts:60-75` | `loadVisibleClientIds`: leest `app_settings.visible_client_ids` met de browsersessie |
| `lib/visible-clients.ts:77-81` | `getVisibleClients` |
| `lib/migrate-to-supabase.ts:24-38` | stap 1 kopieert localStorage `rm-dashboard-api-clients` naar `app_settings.api_clients` |
| `lib/tenancy/klanten.ts:1-40` | kop: de serverkant is al om naar `accounts`; "de BROWSERKANT ... hoort in één keer weg, met de schermen erbij" |
| `lib/tenancy/klanten.ts:42-80` | `Klant`, `naarKlant`, `KOLOMMEN` |
| `lib/tenancy/google-accountkeuze.ts:93-99` | "WAT HIER BEWUST NIET GEBEURT": schrijft niet naar het blob; nieuwe klant alleen via link |
| `scripts/migrations/087_app_settings_policy.sql:1-19` | noodgreep; "hoort te worden uitgefaseerd ten gunste van een zijbalk die uit accounts leest" |
| `scripts/migrations/115_app_settings_scripts_alleen_lezen.sql:30-55` | lezen blijft voor authenticated; punt 2: "dat lek hoort weg door de klantenlijst uit accounts te lezen" |
| `scripts/migrations/118_klantgrens_binnen_bureau.sql:176-222` | RLS op `accounts`: platform alles, anders `client_id in app_zichtbare_klanten()` (bureau én, voor beperkte rollen, user_clients) |
| `lib/auth/scope.ts:55-84` | `bepaalScope`: platform -> `ALL_CLIENTS`; org-brede rol -> client_ids van accounts van zijn bureaus; anders user_clients |
| `lib/auth/server.ts:18-69` | `AuthUser { id, email, role, scope, capabilities, agencyIds, isPlatform }`, `getAuthUser` |

Live nagemeten (alleen lezen, 8 december 2026): `accounts` 74 rijen: bureau Ranking Masters 70
(`google-ads`), bureau "Demo — Cross-account portfolio" 3 (`demo-grt/gra/grn`, source `demo`), bureau
"Demo" 1 (`demo-greentech`, source `demo`). `app_settings.api_clients` 74 entries, 0 die niet in
`accounts` staan en dezelfde namen. `app_settings.visible_client_ids` = `["gads-3853096192","demo-grt",
"demo-gra","demo-greentech","demo-grn"]` (laatst gewijzigd 21 augustus 2026). Geen toets-accounts live
(seed nog niet gedraaid; de seed schrijft `source: "toets"`, `scripts/toets/seed-toetsset.ts:281-284`).
`accounts` heeft de kolommen id, agency_id (NOT NULL), client_id, name (NOT NULL), source, external_id,
created_at, is_primary (NOT NULL), sops_enabled. `client_settings` heeft GEEN naamkolom: de naam komt dus
alleen uit `accounts.name`.

#### 1.2 Alle lezers en schrijvers (volledig, uit `git grep`)

| # | Bestand:regel | Wat het doet | Lek/fout vandaag |
|---|---|---|---|
| L1 | `components/layout/sidebar.tsx:7-8, 196-213, 225-240` | `loadApiClients` + `loadVisibleClientIds` + `getVisibleClients()`; luistert naar `clients-changed`/`visible-clients-changed` | toont het platformblob aan elke login; nieuwe bureauklant ontbreekt |
| L2 | `components/layout/sidebar.tsx:243-258` | aparte `dbSelect("accounts", is_primary)` voor back-upaccounts | extra query, vervalt |
| L3 | `components/layout/sidebar.tsx:491` | `Klanten (${totalCount})` | |
| L4 | `app/(app)/clients/page.tsx:18-19, 40-58, 100-107` | Klanten-pagina: `getVisibleClients`, `loadApiClients`, lege staat | idem L1 |
| L5 | `app/(app)/settings/page.tsx:13-14, 57-102` | `ClientVisibilitySection` (alle klanten + zichtbaarheidstoggles) | toont platformblob; schrijven 403 voor niet-platform |
| L6 | `app/(app)/settings/page.tsx:256, 279-289, 434, 576` | `ClientGroupsSection`: `getAllClients` voor groepsleden | idem |
| L7 | `app/(app)/settings/page.tsx:694-717` | `testGoogle`: `/api/google-ads?action=customers` (omgevings-MCC) -> `saveApiClients` | schrijft localStorage (ook voor niet-platform: lek per browser) en blob |
| L8 | `components/settings/kanaal-koppelingen-sectie.tsx:15, 57-58, 101-104` | klantkiezer voor Meta/LinkedIn/Microsoft-koppeling | bureaugebruiker ziet platformlijst; nieuwe klant niet te kiezen |
| L9 | `components/layout/top-bar.tsx:6, 34-97, 110-120` | meldingen (overview voor alle `gads-*`) en paginatitel | |
| L10 | `components/layout/command-palette.tsx:6, 66-75` | klanten in het palet | |
| L11 | `components/terminal/decision-terminal-page.tsx:6, 13-16` | klantkiezer Decision Terminal | |
| L12 | `components/portfolio/portfolio-scoreboard.tsx:7, 291-343` | Portfolio: `getVisibleClients()` eenmalig in effect | leest lege lijst als de cache nog niet geladen is |
| L13 | `lib/feed/use-today-feed.ts:7, 104-247` | Vandaag: `getVisibleClients()` eenmalig in effect (deps `[tick, demoMode]`) | idem |
| L14 | `app/(app)/admin/page.tsx:14, 552, 594-601, 611-617` | beheer: beurzen om aan gebruikers toe te wijzen | toont platformlijst aan bureau-admin |
| L15 | `components/dashboard/client-reporting.tsx:12, 104` | klantnaam bij rapport | |
| L16 | `components/dashboard/report-export.tsx:9, 53` | klantnaam bij export | |
| L17 | `components/insights/sop-trigger-buttons.tsx:8, 323` | klantnaam bij PDF (in klikhandler) | |
| L18 | `lib/use-client-data.ts:4` | importeert `getAllClients`/`Client`, gebruikt ze niet | |
| L19 | `lib/migrate-to-supabase.ts:24-38` | kopieert oude localStorage-lijst naar het blob | kan het blob overschrijven met een oude lijst |
| L20 | `components/settings/google-accounts-sectie.tsx:442-451` | tekst "Nieuwe klanten staan nog niet in de zijbalk ..." | wordt onwaar |
| L21 | `scripts/backfill-google-ads.ts:708-721` | serverscript leest `api_clients` voor de backfill | enige serverlezer die er nog stond |
| S1 | `scripts/demo/seed-demo-client.ts:896-900, 946-952` | schrijft demo-greentech in het blob | blijft (zie 7.10) |
| S2 | `scripts/demo/seed-geoclone-clients.ts:211-217` | schrijft geo-klonen in het blob (accounts-rij al op 170-174) | blijft |
| S3 | `scripts/demo/teardown-demo-client.ts:34, 60-63`, `teardown-geoclone-clients.ts:27-42` | haalt ze uit het blob | blijft |

Niet geraakt (nagekeken): God View (`app/(app)/god-view/page.tsx`, `/api/platform/*`) leest geen
klantenlijst uit het blob of `getAllClients`; de sync, cron, analyses en second opinion lezen al
`accounts` (`lib/tenancy/klanten.ts`); `lib/feed/owners-mock.ts:45` heeft een eigen lokale demolijst;
`lib/indeling/keuze-opslag.ts` leest andere `app_settings`-sleutels met de service-role.

#### 1.3 Bestaande vangnetten die meedoen

- `lib/__uitleg_instellingen_test.ts:72-73` eist de tekst "Selecteer welke klanten zichtbaar zijn in het
  menu." in `app/(app)/settings/page.tsx`; `:114-116` eist de oude zijbalkteksten van de Google-sectie.
- `lib/__uitleg_bevindingen_godview_test.ts:77` eist "Kies een account om het dashboard te openen" op Klanten.
- `lib/auth/__niet_admin_routes_test.ts`: RIJEN (`:52-...`), N-statisch (`:111-218`), N-route (`:266-293`).
- `scripts/check-hygiene.mjs:56-61`: GEDEELD-lijst met de klantfuncties van `lib/tenancy/klanten.ts`.
- `scripts/rookproef.mjs:164-165`: Portfolio en Klanten op `?demo=1`; Portfolio eist een kerncijfer.
- `scripts/check-cijfers-gelijk.mjs:357, 436-438`: Portfolio-rij van demo-greentech op zijn link.

---

### 2. Gedrag per geval

#### 2.1 Wie ziet welke klanten (de regel)

`klantenlijstVoor(db, g)` met `g = { isPlatform: boolean; agencyIds: readonly string[]; scope: ClientScope }`
(een `AuthUser` voldoet). Een accountrij `r` hoort in de lijst als en alleen als:

1. `r` is geen toetsaccount: `r.source !== "toets"` EN `!isToetsKlantId(r.client_id)`
   (`lib/demo/projectie-opruimen.ts:38`). Geldt voor IEDEREEN, ook het platform.
2. EN één van:
   - `g.isPlatform` (ongeacht bureau en scope); of
   - `r.agency_id ∈ g.agencyIds` EN `canAccessClient(g.scope, r.client_id)` (`lib/auth/roles.ts:147`).

Dat is precies de RLS van 118 (`app_zichtbare_accounts`): bureau als eerste slot, binnen het bureau de
scope uit `bepaalScope` (org-brede rol = alle accounts van zijn bureaus; beperkte rol/viewer =
user_clients). Een user_clients-rij naar een klant van een ANDER bureau geeft niets (slot 1).

| Gebruiker | Uitkomst |
|---|---|
| platformbeheerder | alle accounts van alle bureaus behalve toets-*; demo-accounts (demo-greentech, demo-grt/gra/grn) dus ook, zoals nu |
| admin / performance_marketeer / it / specialist (org-breed) van bureau A | alle accounts van bureau A |
| beperkte rol (beurs_manager, brand_strateeg, viewer) met user_clients [x] in bureau A | alleen x, mits x bij bureau A hoort |
| beperkte rol zonder user_clients | leeg |
| lid van twee bureaus (org-breed) | accounts van beide |
| geen bureau, niet platform | leeg (geen query) |
| ingelogd zonder rol | middleware weigert `/api/klanten` met 403 (client:read ontbreekt) -> winkel status `fout` |

#### 2.2 Wat een rij bevat (wire-formaat)

```ts
export type KlantStatus = "demo" | "gekoppeld" | "zonder_account";
export interface KlantInLijst {
  id: string;                    // accounts.client_id (zoals Client.id nu)
  name: string;                  // accounts.name, getrimd; leeg -> client_id
  source: string;                // accounts.source verbatim ("google-ads", "demo", "meta", ...); null -> "onbekend"
  googleAdsCustomerId?: string;  // alleen als source === "google-ads" en external_id niet leeg (trim)
  agencyId: string;              // accounts.agency_id
  status: KlantStatus;           // "demo" als source === "demo"; anders "gekoppeld" als external_id (trim) niet leeg; anders "zonder_account"
  isPrimary: boolean;            // accounts.is_primary (null/ontbrekend -> true)
}
```

Volgorde: eerst alle rijen met `source !== "demo"` op `name` (`localeCompare(b, "nl", { sensitivity: "base" })`,
gelijk -> op `id`), daarna de demo-rijen op dezelfde manier. Dat is de volgorde van het blob vandaag
(alfabetisch, demo's achteraan), dus de zijbalk van het platform verspringt niet. [BIJ DE BOUW ONJUIST GEBLEKEN: zie afwijking 3 bovenaan.]

#### 2.3 Zichtbaarheid ("Klanten in sidebar")

- Platform: de route leest `app_settings` sleutel `visible_client_ids` met de service-role. Is het een
  array van strings: `zichtbareIds` = die array (ongefilterd; de browser filtert tegen de lijst). Ontbreekt de rij,
  is de waarde geen array of geeft de lezing een fout: `zichtbareIds = null` (= alles zichtbaar). Een
  leesfout op deze sleutel maakt de route NIET kapot.
- Niet-platform: `zichtbareIds = null` altijd, zonder `app_settings` te lezen. Een bureaugebruiker ziet al
  zijn klanten; de selectie is een platformcuratie (alleen het platform mag hem schrijven, write-policy).
- [Bij de bouw gewijzigd: zie afwijking 2 bovenaan.] Gevolg dat zo blijft als nu: het platform ziet in de zijbalk alleen de 5 geselecteerde klanten; een nieuwe
  klant van een bureau staat voor het platform alleen in de toggles tot hij aangezet wordt.

#### 2.4 De route `GET /api/klanten`

Volgorde in de handler (exact):

1. `if (!authAfgedwongen()) { const u = await getAuthUser(); if (!u) return Response.json({ sessie: false, isPlatform: false, zichtbareIds: null, klanten: [] }, { headers: GEEN_CACHE }); }`
   (lokaal zonder login; de browserpoorten draaien zo; 200, geen consolefout, geen data).
2. `const user = await requireCapability("client:read");` gevolgd door `if (user instanceof Response) return user;`
   (zonder sessie met auth aan: 401; dit is het slot dat `__niet_admin_routes_test.ts` herkent).
3. `const db = getSupabaseAdmin(); if (!db) return Response.json({ error: "SUPABASE_SERVICE_ROLE_KEY ontbreekt server-side" }, { status: 503, headers: GEEN_CACHE });`
4. `const uit = await klantenlijstVoor(db, user);` bij `!uit.ok`: `500 { error: "Klantenlijst niet te lezen" }`
   (geen databasetekst naar de browser; `console.error` met de echte fout). NOOIT een lege lijst bij een
   fout: leeg leest als "dit bureau heeft geen klanten".
5. `200 { sessie: true, isPlatform: user.isPlatform, zichtbareIds: uit.zichtbareIds, klanten: uit.klanten }`.

`GEEN_CACHE = { "Cache-Control": "no-store" }`. Geen POST/PATCH/DELETE. Lees vóór het schrijven de
route-handlergids in `node_modules/next/dist/docs/` (AGENTS.md): handler zonder argumenten is toegestaan,
`cookies()` maakt hem dynamisch. Geen `export const dynamic` tenzij de gids dat voor Next 16 eist.

Middleware: geen nieuwe regel in `API_RULES` (`lib/auth/roles.ts:230-255`): de standaard voor GET is
`client:read`, en dat heeft elke rol (viewer: `lib/auth/roles.ts:114`).

#### 2.5 De browserwinkel (`lib/clients.ts`, herschreven)

Stand, in een module-variabele (NIET in localStorage of sessionStorage: die zijn per browser, niet per
gebruiker; na uitloggen en inloggen als een ander zag die de lijst van de vorige tot de load klaar was):

```ts
export interface KlantenStand {
  status: "laden" | "klaar" | "fout";
  klanten: Client[];            // de serverlijst, ZONDER de demo-toevoeging
  isPlatform: boolean;
  sessie: boolean;
  zichtbareIds: string[] | null;
  fout: string | null;
}
```

Begintoestand: `{ status: "laden", klanten: [], isPlatform: false, sessie: false, zichtbareIds: null, fout: null }`.

- `laadKlanten(opties?: { forceer?: boolean }): Promise<KlantenStand>`
  - Server (geen `window`): geeft de huidige stand terug, geen fetch.
  - Eén lopend verzoek tegelijk (module-promise, zoals `haalMe` in `lib/auth/use-access.ts:79-96`).
    TTL 5 minuten na een GESLAAGDE lading; binnen de TTL en zonder `forceer` geen nieuw verzoek.
  - `fetch("/api/klanten", { cache: "no-store" })`. Bij `res.ok` en een geldig antwoord (object met
    `klanten` array): stand = `{ status: "klaar", klanten, isPlatform, sessie, zichtbareIds, fout: null }`.
    Elementen zonder string-`id` en string-`name` worden weggelaten.
  - Bij netwerkfout, niet-ok of ongeldig antwoord: `status: "fout"`, `fout` = `payload.error ?? "HTTP <status>"`
    (of de netwerkfoutmelding), `klanten` en de rest BLIJVEN wat ze waren (een eerdere goede lading in
    dezelfde sessie blijft zichtbaar). Een mislukte lading wordt niet bewaard: de volgende aanroep probeert opnieuw.
  - Na elke afgeronde lading (goed of fout): `window.dispatchEvent(new Event("clients-changed"))`.
  - Eerste aanroep in de module: één keer `try { localStorage.removeItem("rm-dashboard-api-clients") } catch {}`
    (oude kopie van de platformlijst opruimen). De sleutel `rm-dashboard-visible-clients` NIET weghalen
    (stap 2 van `migrate-to-supabase.ts` leest hem nog en draait vóór de zijbalk laadt).
  - In demo-modus WORDT er ook geladen (de sessie bepaalt wat er terugkomt; zonder sessie is het leeg). Zie 7.3.
- `klantenStand(): KlantenStand` - synchrone momentopname.
- `getAllClients(): Client[]` - `stand.klanten`, met in demo-modus (`isDemoMode()`) `{ id: DEMO_GREENTECH_ID,
  name: DEMO_GREENTECH_NAME, source: "demo", status: "demo", isPrimary: true }` vooraan als die id er nog niet
  in staat. Ongewijzigde handtekening, zodat klikhandlers (L17) hem kunnen blijven gebruiken.
- `vergeetKlanten(): void` - terug naar de begintoestand, lopend verzoek vergeten. Aangeroepen bij uitloggen
  (`components/layout/user-menu.tsx:28-34`, naast `vergeetToegang()`), en in tests.
- `useKlanten(): { stand: KlantenStand; klanten: Client[]; zichtbaar: Client[]; herlaad: () => Promise<void> }`
  - `"use client"`-vrij bestand blijven (zoals `lib/data-access/client-read.ts`): de hook gebruikt alleen
    `useState`/`useEffect` uit react; zet bovenaan `lib/clients.ts` GEEN "use client" als het bestand dat nu
    niet heeft (het heeft het nu niet) - de hook werkt in client components.
  - State geïnitialiseerd uit `klantenStand()`; effect: `laadKlanten()` en luisteren naar `clients-changed`
    en `visible-clients-changed` (bij elk event `setStand({ ...klantenStand() })`). Opruimen bij unmount.
  - `klanten = getAllClients()`, `zichtbaar = getVisibleClients()` (beide berekend bij render uit de stand).
  - `herlaad = () => laadKlanten({ forceer: true }).then(() => undefined)`.
- `Client` wordt:
  ```ts
  export interface Client {
    id: string; name: string; googleAdsCustomerId?: string;
    /** accounts.source. "demo" en "google-ads" zijn de waarden waar de UI op beslist. */
    source: string;
    agencyId?: string | null; status?: KlantStatus; isPrimary?: boolean;
  }
  ```
  `KlantStatus` importeren als type uit `lib/tenancy/klanten.ts` (`import type`, geen runtime-afhankelijkheid).
- WEG uit `lib/clients.ts`: `saveApiClients`, `getApiClients`, `loadApiClients`, `clearApiClients`,
  de constanten `API_CLIENTS_KEY`/`SUPABASE_CLIENTS_KEY`, de imports van `supabase`, `dbDelete`, `dbUpsert`,
  en de dode export `clients` (`:116-118`; nagekeken met git grep: niets importeert hem). `DEMO_CLIENTS` blijft.

#### 2.6 Zichtbaarheid in de browser (`lib/visible-clients.ts`, herschreven)

- `getVisibleClientIds(): string[]`: `const alle = getAllClients(); const z = klantenStand().zichtbareIds;`
  `z === null` -> alle ids; anders `alle.filter(c => z.includes(c.id) || c.id === DEMO_GREENTECH_ID && isDemoMode() && !klantenStand().klanten.some(k => k.id === c.id)).map(c => c.id)`.
  Kort: de client-side toegevoegde demoklant is in demo-modus altijd zichtbaar; elke serverklant volgt de lijst.
  Geen localStorage meer.
- `getVisibleClients()`: `getAllClients()` gefilterd op `getVisibleClientIds()`; volgorde van `getAllClients()`.
- `setVisibleClientIds(ids)`: zet `zichtbareIds` in de winkel (exporteer daarvoor `zetZichtbareIds(ids)` uit
  `lib/clients.ts`, die ook `visible-clients-changed` dispatcht), en `await dbUpsert("app_settings", null,
  { key: "visible_client_ids", value: ids, updated_at })` zoals nu (`:47-53`). Geen localStorage.
  Geeft de upsert een fout (`dbUpsert` geeft een `WriteResult` terug, `lib/data-access/client-write.ts:56-62`; lees het foutveld uit dat type),
  dan `await laadKlanten({ forceer: true })` zodat de UI de werkelijke stand toont, en de fout gooien zodat
  de sectie hem kan melden.
- `loadVisibleClientIds` WEG (callers: L1, L4, omgezet).

#### 2.7 Per scherm

| Scherm | Laden | Klaar, leeg | Fout |
|---|---|---|---|
| Zijbalk (L1-L3) | lijst leeg; kop `Klanten` zonder telling | `Klanten (0)`, geen klantlinks (zoals nu) | `Klanten` zonder telling + één regel `text-micro text-white/60`: "Klantenlijst niet geladen." met knop "Opnieuw" (`herlaad`) |
| Klanten (L4) | skeletten (zoals nu, `klanten === null`) | zie onder | kaart: "De klantenlijst kon niet worden geladen ({fout})." + knop "Opnieuw"; zijn er toch klanten (demo of eerdere lading), dan de lijst eronder |
| Portfolio (L12) | demo-rij direct (demo-modus), echte rijen pas bij klaar | zoals nu (geen rijen) | de bestaande rijen blijven; geen nieuwe fetch voor echte klanten |
| Vandaag (L13) | in demo-modus meteen (demo-feed); anders `rawItems === null` (laden) | `clientCount 0`, zoals nu | `error = "Klantenlijst niet geladen: {fout}"`, `rawItems = []` |
| Instellingen: zichtbaarheid (L5) | sectie toont "Laden..." | "0 van 0 zichtbaar." | foutregel in de sectie |
| Kanaalkoppelingen (L8) | select uitgeschakeld, "Laden..." | bestaande tekst "Geen echte klanten bekend. ..." (`:101-104`) | foutregel |

Lege staat Klanten (klaar, 0 klanten), afhankelijk van `useAccess()`:
- `access.can("connection:manage")` of `access.unrestricted`: de bestaande tekst ongewijzigd (`:101-106`).
- anders: "Je bent nog aan geen klant gekoppeld." / kleine regel: "Vraag een beheerder van je bureau om je
  toegang te geven." (geen verwijzing naar Instellingen: een viewer kan daar niets koppelen).

Kaart Klanten, regel onder de naam (vervangt `:127-129`): `source === "demo"` -> "demodata" (zoals nu);
`status === "zonder_account"` -> "geen account gekoppeld"; anders niets.

---

### 3. Welke bestanden veranderen, en hoe

#### 3.1 `lib/tenancy/klanten.ts` (uitbreiden; bestaande functies ongewijzigd)

- Kop (`:34-40`, "WAT HIER BEWUST NIET GEBEURT") vervangen door een korte sectie "DE BROWSERKANT" die zegt:
  sinds deze bouw leest de browser zijn lijst via `GET /api/klanten` -> `klantenlijstVoor`; `app_settings.api_clients`
  wordt in de app niet meer gelezen of geschreven (alleen nog door de demoseeds, zie 7.6).
- Toevoegen, in deze volgorde:
  - `export type KlantStatus` en `export interface KlantInLijst` (2.2).
  - `export interface LijstGebruiker { isPlatform: boolean; agencyIds: readonly string[]; scope: ClientScope }`
    (`ClientScope` als type uit `@/lib/auth/roles`; `import { canAccessClient } from "@/lib/auth/roles"`).
  - `export function magKlantInLijst(g: LijstGebruiker, r: { client_id: string; agency_id: string | null; source: string | null }): boolean` - de regel van 2.1, puur.
  - `export function naarKlantInLijst(r): KlantInLijst` en een interne `sorteerKlanten`.
  - `const LIJST_KOLOMMEN = "client_id, name, source, external_id, agency_id, is_primary";`
  - `export async function klantenlijstVoor(db: SupabaseClient, g: LijstGebruiker): Promise<{ ok: true; klanten: KlantInLijst[]; zichtbareIds: string[] | null } | { ok: false; fout: string }>`:
    - niet platform en `agencyIds.length === 0`: `{ ok: true, klanten: [], zichtbareIds: null }` zonder query.
    - query: `db.from("accounts").select(LIJST_KOLOMMEN)`; niet-platform: `.in("agency_id", [...g.agencyIds])`.
      Geen `.in("client_id", scope)`: de scope kan honderden ids zijn (URL-lengte); filteren gebeurt in geheugen.
    - fout of throw -> `{ ok: false, fout: <message> }`.
    - rijen -> `filter(magKlantInLijst)` (ook voor het platform: dat haalt toets-* eruit en is het tweede slot
      bovenop de query) -> `map(naarKlantInLijst)` -> sorteren.
    - zichtbareIds: platform -> `db.from("app_settings").select("value").eq("key", "visible_client_ids").maybeSingle()`;
      array van strings -> die array, anders `null`; fout/throw -> `null`. Niet-platform -> `null` zonder query.
- `import { isToetsKlantId } from "@/lib/demo/projectie-opruimen";` (pure functie; die module importeert alleen een type).

#### 3.2 `app/api/klanten/route.ts` (nieuw)

Exact de volgorde van 2.4. Imports: `getAuthUser`, `requireCapability` uit `@/lib/auth/server`,
`authAfgedwongen` uit `@/lib/auth/afdwingen`, `getSupabaseAdmin` uit `@/lib/supabase-admin`,
`klantenlijstVoor` uit `@/lib/tenancy/klanten`. Kopcommentaar (Nederlands): waarom deze route bestaat
(het blob kende geen bureau), dat hij de RLS-regel van 118 in code herhaalt en waarom service-role
(dezelfde reden als `/api/data`: de browser leest niet zelf met de sessie; de regel staat in één functie die
getest is), en dat een fout nooit een lege lijst is.

#### 3.3 `lib/clients.ts` (herschreven volgens 2.5)

Kop vervangen: wat de winkel is, waarom geen localStorage (per browser, niet per gebruiker), waarom één
verzoek per 5 minuten, waarom de demoklant client-side vooraan blijft.

#### 3.4 `lib/visible-clients.ts` (herschreven volgens 2.6)

Kop: "Persisted in Supabase so all users see the same set" vervangen door: de selectie is een platformcuratie;
de server geeft hem alleen aan het platform; een bureaugebruiker ziet al zijn klanten.

#### 3.5 Lezers omzetten

| # | Bestand | Wijziging |
|---|---|---|
| L1-L3 | `components/layout/sidebar.tsx` | imports `loadApiClients`, `loadVisibleClientIds` weg; `const { stand, zichtbaar, herlaad } = useKlanten();` en `visibleClients` = `zichtbaar.map(c => ({ id: c.id, name: c.name }))` (geen eigen state meer voor de lijst). `refreshData` laadt alleen nog `loadClientGroups()` (+ `setGroups`); het `useEffect` op `:215-241` houdt `migrateLocalStorageToSupabase` vóór `refreshData`, luistert alleen nog naar `groups-changed` (de klantevents doet de hook). Het effect `:243-258` (dbSelect accounts is_primary) WEG; `backupClientIds` = `new Set(zichtbaar.filter(c => c.isPrimary === false).map(c => c.id))` via `useMemo`. Kop `:491`: `Klanten{mounted && stand.status !== "laden" ? \` (${totalCount})\` : ""}`; foutregel uit 2.7 direct onder de kop. Commentaar `:185-213` bijwerken (de redenering over allSettled geldt nu voor de groepen). |
| L4 | `app/(app)/clients/page.tsx` | `useKlanten()` + `useAccess()`; `klanten` = `stand.status === "laden" && zichtbaar.length === 0 ? null : zichtbaar` (demo-modus toont de demoklant meteen); lege staat en fout volgens 2.7; kaartregel volgens 2.7; comment `:43-51` bijwerken. Tekst "Kies een account om het dashboard te openen." blijft. |
| L5 | `app/(app)/settings/page.tsx` `ClientVisibilitySection` | `useKlanten()`; render `null` als `!stand.isPlatform` (de sectie schrijft een platformrij; voor een bureau zou elke klik 403 geven). `allClients` = `stand.klanten` (zonder demo-toevoeging), `visibleIds` = `getVisibleClientIds()` herberekend bij elke render; toggles roepen `setVisibleClientIds` en tonen een fout als die gooit. Listener op `clients-changed` (`:62-72`) weg (de hook doet het). Tekst "Selecteer welke klanten zichtbaar zijn in het menu." blijft letterlijk staan. |
| L6 | idem `ClientGroupsSection` | `allClients` uit `useKlanten().stand.klanten`; `setAllClients(getAllClients())` in `refresh` weg. |
| L7 | idem `testGoogle` (`:694-717`) | `saveApiClients` en de `Client`-mapping weg. Melding bij succes: `` `Verbonden! ${n} account(s) gevonden onder het MCC uit de omgeving. Klanten van je bureau voeg je toe onder Google Ads-accounts.` `` Import van `saveApiClients`/`Client` weg (Client blijft nodig als type voor L5/L6? alleen als dat nog nodig is). |
| L8 | `components/settings/kanaal-koppelingen-sectie.tsx` | `const { stand, klanten: alle } = useKlanten(); const clients = alle.filter(c => c.source !== "demo");` `clientId` start `""`; `useEffect`: is `clientId` leeg of niet meer in `clients`, zet hem op `clients[0]?.id ?? ""`. Laden/fout volgens 2.7. |
| L9 | `components/layout/top-bar.tsx` | `const { klanten } = useKlanten();` `gadsSleutel = klanten.filter(c => c.id.startsWith("gads-")).map(c => c.id).join(",")`; meldingen-effect hangt aan `[gadsSleutel]` en doet niets bij een lege sleutel; titel uit `klanten.find(...)`. `setMounted(true)` naar een eigen effect met `[]`. |
| L10 | `components/layout/command-palette.tsx` | `const { zichtbaar } = useKlanten();` en `useMemo` deps `[godView, zichtbaar]` (gebruik `zichtbaar` i.p.v. `getVisibleClients()`). |
| L11 | `components/terminal/decision-terminal-page.tsx` | `ClientKiezer`: `const { zichtbaar } = useKlanten();` en filter daarop. |
| L12 | `components/portfolio/portfolio-scoreboard.tsx` | `const { stand, zichtbaar } = useKlanten(); const klantenSleutel = zichtbaar.map(c => \`${c.id}:${c.name}\`).join("|");` Het effect `:291-343` gebruikt `zichtbaar` (via een ref of door `zichtbaar` in de effect-body uit de closure te lezen) en krijgt `klantenSleutel` en `stand.status` erbij in de deps. Echte klanten (`gads-*`) pas fetchen als `stand.status !== "laden"`; de demo-tak blijft direct. Bij `stand.status === "laden"`: `setClients(zichtbaar)` en alleen de demo ophalen. |
| L13 | `lib/feed/use-today-feed.ts` | `const { stand, zichtbaar } = useKlanten();` sleutel als L12; effect `:104-247` gebruikt `zichtbaar`, deps `[tick, demoMode, klantenSleutel, stand.status]`. Aan het begin van de body: `if (!demoMode && stand.status === "laden") return;` (rawItems blijft null = laden). Bij `stand.status === "fout"` en geen klanten en niet demoMode: `setError(\`Klantenlijst niet geladen: ${stand.fout}\`); setRawItems([]); return;`. Let op: `demoMode` wordt in een eerder effect gezet (`:101`); de eerste run met `demoMode=false` en laden doet dus niets, de tweede draait. |
| L14 | `app/(app)/admin/page.tsx` | `setBeurzen(getAllClients())` weg; `const { klanten: beurzen } = useKlanten();` (state `:552` weg). `beursOpties` krijgt een parameter: `beursOptiesVoor(bureaus: readonly string[] \| null)` = beurzen met `agencyId` in `bureaus` (bij `null` of lege lijst: alle), plus de bestaande "(onbekend)"-aanvulling uit de toewijzingen van de getoonde gebruiker(s). Uitnodigen: `beursOptiesVoor(inviteAgencyId ? [inviteAgencyId] : null)`. Per gebruikersrij (`:888`): `beursOptiesVoor(user.agencyIds)`; de "(onbekend)"-aanvulling daar alleen met die gebruiker zijn eigen `clients`. Een klant zonder `agencyId` (de demo-toevoeging) valt bij een filter weg. |
| L15 | `components/dashboard/client-reporting.tsx:104` | `const { klanten } = useKlanten(); const clientName = klanten.find(...)?.name ?? clientId;` |
| L16 | `components/dashboard/report-export.tsx:53` | idem. |
| L17 | `components/insights/sop-trigger-buttons.tsx:323` | ongewijzigd (`getAllClients()` in een klikhandler leest de geladen stand). |
| L18 | `lib/use-client-data.ts:4` | ongebruikte import weg. |
| L19 | `lib/migrate-to-supabase.ts:24-38` | stap 1 weg (en de nummering in commentaar bijwerken). Stap 2 en verder ongewijzigd. |
| L20 | `components/settings/google-accounts-sectie.tsx:445-451` | na opslaan met minstens één `toegevoegd`/`gekoppeld` (`:224-228`): `void laadKlanten({ forceer: true })`. Tekst: zichtbaar "Nieuwe klanten staan nu in de zijbalk en onder Klanten." met `Uitleg` (label "Uitleg bij de zijbalk"): "Ze verschijnen bij iedereen van je bureau die alle klanten ziet. Een meekijker ziet een klant pas als een beheerder hem eraan koppelt." |
| L21 | `scripts/backfill-google-ads.ts:708-721` | `synckandidaten(supabase, { bron: "google-ads" })` uit `lib/tenancy/klanten.ts` (relatieve import zoals de andere scripts) en mappen naar `{ id: k.clientId, name: k.naam, googleAdsCustomerId: k.externId!, source: "google-ads" }`; foutmelding "Geen Google Ads-klanten in accounts". `SINGLE_CLIENT`-filter blijft. Het lokale type `Client` in het script aanpassen als het uit `lib/clients` kwam. |
| - | `components/layout/user-menu.tsx:28-34` | `vergeetKlanten()` naast `vergeetToegang()`. |

#### 3.6 Commentaar bijwerken (geen gedrag)

- `lib/tenancy/google-accountkeuze.ts:93-99`: sectie vervangen door één alinea: de navigatie leest sinds deze
  bouw `accounts` (via `/api/klanten`), dus een toegevoegde klant staat na opslaan meteen in de zijbalk.
- `lib/demo/demo-mode.ts:60`: "die via getAllClients()/isDemoMode() loopt" blijft waar; niet aanraken.
- `docs/google-accountkeuze.md:127-133` (open vraag 1): markeren als OPGELOST met datum en verwijzing naar
  `/api/klanten`; de zin over KanaalKoppelingenSectie ook.
- `docs/toetsset-google-week.md:50`: "(de seed raakt `app_settings.api_clients` niet)" vervangen door
  "(de klantenlijst laat `toets-*` en source `toets` voor iedereen weg: `magKlantInLijst` in
  `lib/tenancy/klanten.ts`)". Ook `scripts/toets/seed-toetsset.ts:16-17` in dezelfde zin bijwerken.

#### 3.7 `scripts/check-hygiene.mjs` (GEDEELD, `:56-61`)

Toevoegen, met de bestaande toelichting uitgebreid ("...en sinds de klantenlijst per bureau ook de browserkant"):
`klantenlijstVoor: "lib/tenancy/klanten.ts"`, `magKlantInLijst: "lib/tenancy/klanten.ts"`,
`laadKlanten: "lib/clients.ts"`, `useKlanten: "lib/clients.ts"`.

#### 3.8 `AGENTS.md`

Korte sectie na "Betaalschakelaars", titel "## De klantenlijst: één bron, per bureau", inhoud:
de lijst komt uit `accounts` via `GET /api/klanten` (`klantenlijstVoor`); platform alles, anders eigen
bureau(s) en daarbinnen de scope; toets-* nooit; de browser bewaart hem alleen in het geheugen; nooit
meer `app_settings.api_clients` lezen of schrijven (`lib/__klantenlijst_een_bron_test.ts` faalt erop);
migratie 123 pas na de deploy.

#### 3.9 Tests: zie hoofdstuk 5.

#### 3.10 `lib/__uitleg_instellingen_test.ts:114-116`

Oude teksten vervangen door de nieuwe uit L20: uitleg `"Ze verschijnen bij iedereen van je bureau"`,
zichtbaar `"Nieuwe klanten staan nu in de zijbalk en onder Klanten."`. De rest van de rij ongewijzigd.

#### 3.11 `scripts/migrations/123_app_settings_niet_voor_de_browser.sql` (nieuw, NIET GEDRAAID)

Kop in de stijl van 115/118:
- `STATUS: NIET GEDRAAID.` Draaien pas NA de deploy van deze bouw, met akkoord van de eigenaar. Vóór de deploy
  draaien maakt de zijbalk van de oude code leeg (oude `loadApiClients` leest met de sessie).
- Waarom: na deze bouw leest geen browsercode `app_settings` nog (nagekeken: alleen service-role-lezers in
  `lib/indeling/keuze-opslag.ts` via `getSupabaseAdmin()` in `app/api/indeling/{sjabloon,bureau}/route.ts` en
  `lib/indeling/indeling-server.ts:244`, en `/api/klanten`). Het leesrecht van `authenticated` gaf elke login,
  van elk bureau, buiten de app om de platformklantenlijst (`api_clients`), de zichtbaarheidsselectie en de
  indelingskeuzes per klant (`indeling_keuze:*`). Lost punt 2 van 115 op.
- Wat er voor wie verandert: authenticated: niets meer lezen op `app_settings`; anon: niets (zoals nu);
  service_role: niets (omzeilt RLS). `scripts` ongemoeid.
- Terugdraaien: `grant select on table app_settings to authenticated; create policy app_settings_lezen on app_settings for select to authenticated using (auth.uid() is not null);`
- Nakijken: `select relacl::text from pg_class where relname = 'app_settings' and relnamespace = 'public'::regnamespace;` (verwacht: geen `authenticated=`); `select policyname from pg_policies where tablename = 'app_settings';` (verwacht: geen rijen); daarna `node scripts/check-rls-aan.mjs` (RLS blijft aan: groen).

```sql
begin;
revoke all on table app_settings from anon, authenticated;
drop policy if exists app_settings_lezen on app_settings;
drop policy if exists app_settings_ingelogd on app_settings;
alter table app_settings enable row level security;
commit;
```

Zet hem ook in `scripts/migrations/README_MIGRATIES.md`, na de regel van 122 (`:98`), in dezelfde vorm:
`- 123 app_settings_niet_voor_de_browser: NIET GEDRAAID (klaargezet 8 december 2026; pas na de deploy van de klantenlijst per bureau, met akkoord eigenaar).`

---

### 4. Wat ONGEWIJZIGD moet blijven, en hoe dat bewezen wordt

| Wat | Bewijs |
|---|---|
| Platform ziet dezelfde 74 klanten in dezelfde volgorde, met dezelfde namen; zijbalk dezelfde 5 | T-S3, T-S11 (volgorde demo achteraan), T-B7; live-vergelijking 6.2 |
| Demo-modus zonder sessie: demo-greentech staat direct in zijbalk, Klanten, Portfolio, Vandaag, palet | T-B2, T-B9; rookproef (6.1) |
| Demo-modus met sessie: eigen lijst + demo-greentech vooraan, geen dubbele | T-B3 |
| toets-* staat nergens in een lijst, ook niet bij het platform | T-S5 |
| De sync/cron/analyses (`synckandidaten`, `klantVanId`, `externAccountId`) | ongewijzigde code; bestaande `lib/tenancy/__klanten_test.ts` blijft groen |
| RLS-poorten | geen RLS-wijziging in deze bouw (123 is niet gedraaid); `check-rls-scheiding` raakt `app_settings` niet |
| Schrijven van `visible_client_ids` alleen platform | write-policy ongewijzigd; `lib/data-access/__write_policy_test.ts` blijft groen |
| Uitlegteksten op Instellingen en Klanten | `lib/__uitleg_*_test.ts` (met de aanpassing 3.10) |
| Cijfercontrole Portfolio-rij demo-greentech | `check-cijfers-gelijk.mjs` (6.1) |
| Geen browsercode leest nog `app_settings`/het blob | T-R1..T-R4 |

---

### 5. Testlijst

Alle tests in de stijl van de codebase (`check(label, cond, detail)`, `process.exit(1)` bij een fout, eerst
een zelftest waar een detector in zit). Draaien met het tsx-binary: `<tsx> --tsconfig ./tsconfig.json <bestand>`.

#### 5.1 `lib/tenancy/__klantenlijst_test.ts` (nieuw) - de regel en de serverfunctie

Nep-Supabase in de vorm van `lib/tenancy/__klanten_test.ts:35-53`, uitgebreid met `.in(kolom, waarden)` en
een tweede tabel `app_settings` (`.select().eq("key", k).maybeSingle()`); hij legt elke `from`/`in`/`eq` vast
in `gebruikt`, en kan per tabel een fout geven.

Rijen (A = bureau Ranking Masters-achtig, N = nieuw bureau, T = Toetsset, D = demobureau):

```
gads-1  "Beta"          google-ads  ext "1"    A  primary
gads-2  "alfa"          google-ads  ext "2"    A  primary false
gads-9  "Nieuwe Klant"  google-ads  ext "9"    N  primary          <- staat ALLEEN in accounts
gads-8  "Zonder id"     google-ads  ext null   N  primary
demo-greentech "DEMO — GreenTech (fictief)" demo null D
demo-grt "DEMO — GreenTech Amsterdam (GRT)"  demo null D
toets-01 "Toets een"    toets       null       T
toets-02 "Toets twee"   google-ads  null       T   (source-afwijking: id telt ook)
meta-3  "Meta N"        meta        "act_3"    N
```

| Id | Invoer | Verwachting |
|---|---|---|
| T-S1 (faalt zonder de wijziging) | admin bureau N: `{ isPlatform: false, agencyIds: ["N"], scope: ["gads-9","gads-8","meta-3"] }` | ids exact `["meta-3","gads-9","gads-8"]` (op naam: "Meta N", "Nieuwe Klant", "Zonder id"); bevat dus `gads-9`, de klant die alleen in `accounts` staat |
| T-S2 (faalt zonder de wijziging) | admin bureau A: `{ agencyIds: ["A"], scope: ["gads-1","gads-2"] }` | `["gads-2","gads-1"]` ("alfa" vóór "Beta", hoofdletterongevoelig); bevat GEEN `gads-9`, `gads-8`, `meta-3` |
| T-S3 | platform: `{ isPlatform: true, agencyIds: [], scope: "all" }` | alle niet-toets rijen: eerst niet-demo op naam (`gads-2, gads-1, meta-3, gads-9, gads-8`), dan demo op naam (`demo-greentech`, `demo-grt`); geen `.in(` in `gebruikt` voor accounts |
| T-S4 | viewer bureau A met user_clients `["gads-1"]`: `{ agencyIds: ["A"], scope: ["gads-1"] }` | precies `["gads-1"]` |
| T-S5 | platform; en admin bureau T `{ agencyIds:["T"], scope:["toets-01","toets-02"] }` | `toets-01` en `toets-02` in geen van beide; bureau T krijgt `[]` |
| T-S6 | viewer bureau A met scope `["gads-9"]` (klant van N) | `[]` (bureauslot) |
| T-S7 | niet-platform zonder bureau `{ agencyIds: [], scope: ["gads-1"] }` | `[]` en `gebruikt` is leeg (geen query) |
| T-S8 | lid van A en N, org-breed `{ agencyIds:["A","N"], scope:["gads-1","gads-2","gads-9","gads-8","meta-3"] }` | 5 rijen, geen demo/toets |
| T-S9 | accounts-lezing geeft een fout | `{ ok: false }` (niet `ok: true` met `[]`) |
| T-S10 | mapping | `gads-1`: `status "gekoppeld"`, `googleAdsCustomerId "1"`, `isPrimary true`, `agencyId "A"`; `gads-2`: `isPrimary false`; `gads-8`: `status "zonder_account"`, geen `googleAdsCustomerId`; `meta-3`: `source "meta"`, `status "gekoppeld"`, geen `googleAdsCustomerId`; `demo-grt`: `status "demo"`; met een aparte nepclient (platform) met drie extra rijen in bureau A: rij met `name "  "` -> `name` = client_id; rij met `is_primary null` -> `true`; rij met `source null` -> `"onbekend"` |
| T-S11 | zichtbaarheid platform, `visible_client_ids = ["gads-1","demo-grt"]` | `zichtbareIds` = die array |
| T-S12 | zichtbaarheid platform, rij ontbreekt / waarde `{}` / lezing faalt | `null` in alle drie, en `ok: true` |
| T-S13 | zichtbaarheid niet-platform | `null` en `app_settings` niet in `gebruikt` |
| T-S14 | `magKlantInLijst` los: platform + toets -> false; platform + ander bureau -> true; admin A + rij met `agency_id null` -> false | zoals genoemd |


#### 5.2 `lib/__klantenlijst_winkel_test.ts` (nieuw) - de browserwinkel

Stub `globalThis.window` met `location` (`search`, `pathname`), `sessionStorage`, `localStorage` (Map),
`addEventListener`/`removeEventListener`/`dispatchEvent` (tel events per naam), en `globalThis.fetch`
(telt aanroepen, antwoord per test instelbaar, en kan een verzoek openhouden). Patroon:
`lib/auth/__use_access_dedupe_test.ts`. Import `lib/clients.ts` dynamisch NA het stubben. `vergeetKlanten()`
tussen de gevallen.

| Id | Invoer | Verwachting |
|---|---|---|
| T-B1 (faalt zonder de wijziging) | localStorage `rm-dashboard-api-clients` = platformlijst met `gads-1`; fetch -> `{ sessie: true, isPlatform: false, zichtbareIds: null, klanten: [gads-9 van N] }` | vóór laden: `getAllClients()` = `[]` (de oude localStorage wordt NIET gelezen); na `laadKlanten()`: `["gads-9"]`; de localStorage-sleutel is verwijderd; `fetch` is `/api/klanten` |
| T-B2 | demo-modus (`location.search = "?demo=1"`), fetch -> `{ sessie: false, klanten: [] }` | vóór en na laden: `getAllClients()` = `[demo-greentech]`; `getVisibleClients()` idem |
| T-B3 | demo-modus, fetch -> klanten `[demo-greentech (server), gads-1]` | `getAllClients()` ids = `["demo-greentech","gads-1"]` (geen dubbele) |
| T-B4 | drie gelijktijdige `laadKlanten()` | 1 fetch; alle drie dezelfde stand |
| T-B5 | binnen de TTL nog een `laadKlanten()`; daarna `laadKlanten({ forceer: true })` | 0 extra fetches; dan 1 |
| T-B6 | eerste lading goed (`gads-1`), tweede (`forceer`) HTTP 500 `{ error: "stuk" }` | status `fout`, `fout = "stuk"`, `getAllClients()` nog `["gads-1"]`; volgende `laadKlanten()` zonder forceer doet WEL een fetch (fout wordt niet bewaard) |
| T-B7 | `zichtbareIds = ["gads-1"]`, klanten `gads-1, gads-2` | `getVisibleClientIds()` = `["gads-1"]`; met `zichtbareIds null`: beide |
| T-B8 | demo-modus, `zichtbareIds = ["gads-1"]`, klanten `gads-1, gads-2` | zichtbaar = `["demo-greentech","gads-1"]` (client-side demo altijd zichtbaar) |
| T-B9 | `vergeetKlanten()` na een lading | stand = begintoestand, `getAllClients()` = `[]` (niet demo) |
| T-B10 | ongeldig antwoord `{ klanten: "x" }` en elementen zonder id/naam | status `fout` resp. die elementen weggelaten |
| T-B11 | events | na elke afgeronde lading precies één `clients-changed`; `zetZichtbareIds` geeft `visible-clients-changed` |
| T-B12 | server (zonder `window`) | `laadKlanten()` doet geen fetch; `getAllClients()` = `[]` |

#### 5.3 `lib/__klantenlijst_een_bron_test.ts` (nieuw) - ratel op de bron

Leest broncode zonder commentaar (zelfde regex als `lib/auth/__god_view_route_test.ts:32`) van alle `.ts`,
`.tsx`, `.mjs` onder `app/`, `components/`, `lib/`, `scripts/` (sla `node_modules`, `.next` en testbestanden
`__*_test.ts` over).

| Id | Verwachting |
|---|---|
| T-R1 | De letterlijke sleutel `api_clients` (in quotes) komt alleen voor in de toegestane bestanden: `scripts/demo/seed-demo-client.ts`, `scripts/demo/seed-geoclone-clients.ts`, `scripts/demo/teardown-demo-client.ts`, `scripts/demo/teardown-geoclone-clients.ts` - elk met een reden in een `TOEGESTAAN`-object ("houdt het oude blob gelijk voor terugdraaien; nergens meer gelezen"). |
| T-R2 | `rm-dashboard-api-clients` alleen in `lib/clients.ts` (het opruimen). |
| T-R3 | De namen `saveApiClients`, `getApiClients`, `loadApiClients`, `clearApiClients`, `loadVisibleClientIds` komen nergens meer voor. |
| T-R4 | `lib/clients.ts` en `lib/visible-clients.ts` bevatten geen `.from(` en geen `localStorage.getItem(`. |
| T-R5 | Elk van deze bestanden roept `useKlanten(` aan: `components/layout/sidebar.tsx`, `app/(app)/clients/page.tsx`, `app/(app)/settings/page.tsx`, `components/settings/kanaal-koppelingen-sectie.tsx`, `components/layout/top-bar.tsx`, `components/layout/command-palette.tsx`, `components/terminal/decision-terminal-page.tsx`, `components/portfolio/portfolio-scoreboard.tsx`, `lib/feed/use-today-feed.ts`, `app/(app)/admin/page.tsx`, `components/dashboard/client-reporting.tsx`, `components/dashboard/report-export.tsx`. |
| T-R6 | In `portfolio-scoreboard.tsx` en `use-today-feed.ts` staat `klantenSleutel` in een deps-array (regex `\[[^\]]*klantenSleutel[^\]]*\]`). |
| T-R7 | `app/api/klanten/route.ts` roept `klantenlijstVoor(` aan en bevat geen `.from(` (de regel staat op één plek). |
| T-R8 | `components/layout/user-menu.tsx` roept `vergeetKlanten()` aan. |
| T-R0 zelftest | Een verzonnen bron `const x = await db.from("app_settings").select("value").eq("key", "api_clients")` in een niet-toegestaan pad wordt door de detector van T-R1 afgekeurd; met een commentaarregel `// api_clients` niet. |

#### 5.4 `lib/auth/__niet_admin_routes_test.ts` (uitbreiden)

- RIJEN: `{ pad: "/api/klanten", methode: "GET", mw: "client:read", route: "client:read", bestand: "app/api/klanten/route.ts" }`.
  Daarmee eisen N-puur en N-statisch het slot `requireCapability("client:read")` vóór de eerste data-aanroep,
  met `if (user instanceof Response) return user;`.
- N-route: `await status("GET /api/klanten", (await import("../../app/api/klanten/route")).GET());` -> 401, en de
  bestaande check "geen enkel verzoek naar database of API" blijft gelden (`verzoeken.length === 0`).
- N-mw (als de rijen daar automatisch langs de echte middleware gaan): viewer krijgt geen 403 op `GET /api/klanten`.

#### 5.5 Bestaande tests die moeten blijven slagen (zonder inhoudelijke wijziging)

`lib/tenancy/__klanten_test.ts`, `lib/tenancy/__google_accountkeuze_test.ts`, `lib/data-access/__write_policy_test.ts`,
`lib/auth/__scope_test.ts`, `lib/auth/__god_view_route_test.ts`, `lib/auth/__use_access_dedupe_test.ts`,
`lib/__uitleg_bevindingen_godview_test.ts`, `lib/__uitleg_instellingen_test.ts` (na 3.10), en de volledige
`node scripts/run-tests.mjs`. Plus `timeout 300 npx tsc --noEmit -p .` en `node scripts/check-hygiene.mjs`.

#### 5.6 Volgorde voor de bouwer

1. 5.1 schrijven en zien falen (module-export ontbreekt) -> 3.1 -> groen.
2. 5.2 schrijven, zien falen -> 3.3, 3.4 -> groen.
3. 3.2 + 5.4 -> groen.
4. 3.5 per regel; dan 5.3 -> groen.
5. 3.6-3.11; tsc, hygiene, run-tests.

---

### 6. Alleen met een server of browser te bewijzen (voor de hoofdsessie)

1. Rookproef en cijfercontrole (`O1_AUTH_ENFORCED=false`): `node scripts/rookproef.mjs` (Vandaag, Portfolio
   met kerncijfer, Klanten, alle klanttabbladen op `?demo=1`) en `node scripts/check-cijfers-gelijk.mjs`
   (Portfolio-rij demo-greentech). Verwacht: groen zoals vóór de bouw; `/api/klanten` geeft daar 200 met
   `sessie: false` en dus geen consolefout. Ook `node scripts/check-kaartoverloop.mjs` niet nodig (geen kaartopmaak),
   wel als de foutregel in de zijbalk opmaak raakt.
2. Ingelogd als platformbeheerder tegen de echte database (lokaal, auth aan): `/api/klanten` geeft 74 rijen,
   dezelfde ids en namen als `app_settings.api_clients` (vergelijk met
   `select e->>'id', e->>'name' from app_settings, jsonb_array_elements(value) e where key='api_clients'`),
   `zichtbareIds` = de 5. Zijbalk: dezelfde 5 als vóór de bouw.
3. Een tweede bureau met een admin en een viewer (de proefgebruikers van `check-rls-scheiding.mjs` of een
   eigen proefbureau, met opruimen): admin van het nieuwe bureau voegt via Instellingen > Google Ads-accounts
   een account toe (of een `accounts`-rij via SQL met akkoord) -> verschijnt na opslaan in zijbalk, Klanten,
   palet, Kanaalkoppelingen; bij de admin van bureau A niet; de viewer met één user_clients-rij ziet precies die
   ene. Leg `/api/klanten` per gebruiker naast een RLS-telling met zijn token
   (`GET /rest/v1/accounts?select=client_id` met de sessie): zelfde ids, op toets-* na.
4. Uitloggen en als een andere gebruiker inloggen in hetzelfde tabblad: de zijbalk toont nooit (ook niet kort)
   de lijst van de vorige gebruiker.
5. Na de deploy, met akkoord: migratie 123 draaien, daarna `check-rls-aan`, `check-rls-scheiding`, en de
   nakijkqueries uit de migratiekop; de zijbalk van het platform blijft gevuld.

---

### 7. Beslissingen die ik nam, met reden

1. **Een route met service-role en de regel in code, niet een browserlezing met de sessie onder RLS.** De
   codebase leest sinds Fase 3A alles via de server (`/api/data`); de demo-modus vervangt de browser-supabase
   door een mock die `accounts` niet kent; en een pure functie is met twee bureaus en een viewer te testen
   zonder database. De RLS van 118 blijft het tweede slot voor wie de tabel rechtstreeks leest. De regel herhaalt
   118 bewust letterlijk (bureau, daarbinnen `canAccessClient(scope)`), en 6.3 legt beide naast elkaar.
2. **`/api/data` niet hergebruiken.** Die eist `clientIds` vooraf (`read-policy.ts:262-264`), en die ids zijn
   juist de vraag.
3. **Demo-modus laadt ook.** Vandaag zag een ingelogde platformgebruiker in een demotab (de demovlag blijft
   per tabblad plakken) zijn lijst uit de localStorage-kopie. Zonder laden zou hij na één klik op
   demo-greentech alleen nog de demo zien. Zonder sessie is het antwoord leeg en 200, dus de rookproef ziet
   hetzelfde als nu (alleen demo-greentech) en er gaat geen echte data een demotab in die er nu niet ook al kwam.
4. **Geen localStorage/sessionStorage-cache.** Opslag per browser lekt tussen gebruikers op dezelfde machine.
   De prijs: bij elke volledige paginalading even "laden"; daarom tonen zijbalk en Klanten dan geen "0".
5. **Toets-* uitsluiten in de lijst, ook voor het platform.** "toets-* nergens in echte bureaulijsten"; het
   platform heeft de toetsset niet in de navigatie nodig (de scripts en `/client/toets-01` werken los van de lijst).
   Op twee kenmerken (source en id), zodat een seed met een andere source er niet doorheen glipt.
6. **Zichtbaarheidsselectie alleen voor het platform.** De rij is globaal en alleen het platform mag hem schrijven;
   op een bureaugebruiker toegepast zou hij diens klanten verbergen (de 5 ids zijn van het platform). De sectie
   verdwijnt voor niet-platform. Per-bureau zichtbaarheid is een eigen bouwstap (zie Open vragen bovenaan).
7. **"Verbinding testen" schrijft het blob niet meer.** Een lijst uit het omgevings-MCC bepaalt niet meer wie
   klant is; klanten komen in `accounts` via de accountkeuze. Dat raakt het platformbureau (zie Open vragen bovenaan).
8. **Volgorde: niet-demo op naam, demo achteraan.** Zo blijft de volgorde van het blob (alfabetisch, demo's
   achteraan) en verspringt de zijbalk van het platform niet. [Onjuist: zie afwijking 3 bovenaan.]
9. **is_primary uit het antwoord** in plaats van een tweede `dbSelect("accounts")` in de zijbalk: één query minder,
   dezelfde bron.
10. **Seeds en teardowns blijven het blob bijwerken.** Ze draaien met de service-role, lezen niets voor de UI, en
    houden een terugdraaiing mogelijk; T-R1 staat ze met reden toe. Het blob zelf weghalen is een latere stap.
11. **Status afgeleid** (`demo`/`gekoppeld`/`zonder_account`): `accounts` heeft geen statuskolom en
    `client_settings` geen naam; een nieuwe kolom is voor deze opdracht niet nodig.
12. **Migratie 123 geschreven, niet gedraaid**, en pas na de deploy: de oude code leest het blob nog met de sessie.
13. **`scripts/backfill-google-ads.ts` mee om**: het was de laatste serverlezer van het blob; `synckandidaten`
    bestaat er al voor.
