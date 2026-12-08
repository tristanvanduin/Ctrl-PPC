# Platformbeheer: wie het is, en wat alleen zij aanzetten

Stand 7 december 2026. Niet te verwarren met `docs/platformtoegang.md`: dat gaat over de toegang tot de
advertentieplatforms (Google, Meta, LinkedIn, Microsoft).

## Wie is platformbeheerder

Alleen een lid van de tabel `platform_beheerders` (migratie 057). In de code: `AuthUser.isPlatform`, en de
poort `vereisPlatform` in `lib/auth/bureaugrens.ts`.

- **Niet** de rol `admin`. Elke bureau-admin heeft `user:manage` en `settings:write`; dat maakt hem nog geen
  platformbeheerder.
- Stand 7 december 2026: twee leden, de eigenaar en de mede-eigenaar. Er zijn op die dag twee gebruikers in
  totaal, en beide admins zijn platformbeheerder. Namen en e-mailadressen staan in de tabel, niet hier.
- Toevoegen kan alleen met SQL door de eigenaar (SQL-editor van Supabase of `scripts/supabase-sql.mjs`), altijd
  met een reden:

  ```sql
  insert into platform_beheerders (user_id, reden) values ('<uuid uit auth.users>', '<waarom>');
  ```

  Er is met opzet geen scherm voor.

Omdat vandaag iedere gebruiker platformbeheerder is, merkt niemand een gat in deze grens. Het eerste externe
bureau met een eigen admin zou het wel merken.

## De regel

Besluit eigenaar (7 december 2026, over white label, een betaalde module), letterlijk:

> "Moet niet zijn dat iemand van een agency het zelf kan aanzetten"

Een schakelaar die iets betaalds of kostendragends ontgrendelt, zet alleen een platformbeheerder **aan**. De
lijst staat in `lib/auth/betaalschakelaars.ts` (`BETAALSCHAKELAARS`); `lib/auth/__betaalschakelaars_test.ts`
houdt de routes, de generieke schrijfroute en elke nieuwe schrijver daaraan.

## De schakelaars

| Schakelaar | Wat hij ontgrendelt of kost | Waar hij gezet wordt | Door wie |
|---|---|---|---|
| `agencies.whitelabel_actief` | Whitelabel Portal (betaalde module): logo-upload, bureaukleuren | `POST /api/admin/whitelabel` (beheerscherm) | alleen platform (`vereisPlatform`) |
| `client_settings.full_branding_enabled` | Het hele dashboard in de kleuren van één klant: whitelabel per klant | `POST /api/admin/full-branding` (klantpagina, groep "merk", knop alleen zichtbaar voor het platform) | alleen platform (`vereisPlatform`, sinds 7 december 2026; daarvoor elke bureau-admin voor zijn eigen klanten) |
| `agencies.licentie` | De tier, en alles wat daarop leunt | geen route; SQL of seed met de service-rol | alleen platform |
| `accounts.sops_enabled` | Automatische analyses (AI-kosten); het account telt mee in de prijs | `POST /api/tenancy/sop-dekking` | **aanzetten** alleen platform; **uitzetten** het eigen bureau (de dekkingsbanner). Een nieuwe klant uit de Google-accountkeuze (`lib/tenancy/google-accountkeuze.ts`) krijgt altijd `false` |
| `credit_ledger` (hele tabel) | Creditsaldo, Second Opinion-trial | toekennen: de trigger `toeken_second_opinion_trial` bij een licentiewijziging; afschrijven: `recordCredit` in `lib/analysis/credit-costs.ts` (server) | alleen de service-rol |
| `agencies.llm_maandbudget_eur` | Het AI-kostenbudget per bureau (signaal in het beheer) | geen route; SQL | alleen platform |

Afgeleid van de licentie, zonder eigen kolom en dus zonder schrijfpad: God View Premium
(`lib/benchmark/god-view-tier.ts`; `app/api/agency/god-view-tier` is alleen een GET), de SOP-dekking per tier,
de chat, de eigen indeling en de Second Opinion-trial.

Er is geen `client_settings.sops_enabled`; de vlag staat alleen op `accounts`.

### Bewust geen betaalschakelaar

- `agencies.benchmark_optin_at/_by/_versie`: toestemming van het bureau om mee te doen in de benchmarkpool. Geen
  betaalde module; die geeft het bureau zelf. Vandaag geen schrijfpad in de app.
- `agencies.brand_guide`: inhoud, geen schakelaar. Schrijven vereist al `whitelabel_actief`
  (`app/api/agency/branding/route.ts`).
- `client_settings.brand_guide`, `geo_clone_settings.branding`: merkgegevens van de klant; ontgrendelen niets.
- `client_settings.analysis_schedule` (migratie 004): wordt nergens gelezen of geschreven.
- `linkedin_campaigns.offsite_delivery_enabled`: gesyncte advertentiedata.
- `app_settings` (klantenlijst): platform-only via `alleenPlatform` in de write-policy, maar geen betaalde schakelaar.
- De modules uit `lib/marketing/modules.ts`: Whitelabel Portal = `whitelabel_actief`; Volume Compute = het
  creditgrootboek; Second Opinion zie hieronder. God View als product, AI Council, Proof Engine en Demand (Flow)
  Intelligence hebben geen kolom en geen schakelaar.
- **Second Opinion** heeft na de proefperiode (5 runs) geen aan-schakelaar. Ontgrendelen kan vandaag alleen met
  een handmatige insert in `credit_ledger` door het platform (SQL). Een eigen kolom of route is een open
  beslissing voor de eigenaar, geen onderdeel van deze bouw.

## Drie verdedigingslinies

1. **De route.** De schrijfroutes van whitelabel en volledige branding roepen `vereisPlatform` aan, als eerste,
   vóór het lezen van de body. De sops-route (`POST /api/tenancy/sop-dekking`) leest eerst de body en het account
   (het besluit hangt af van `enabled` en van het bureau van het account) en roept `sopsSchakelBesluit` aan vóór
   de schrijfactie. Altijd afgedwongen, ook met `O1_AUTH_ENFORCED=false`.
2. **`/api/data`.** `NIET_SCHRIJFBARE_KOLOMMEN` in `lib/data-access/write-policy.ts` (afgeleid uit dezelfde lijst)
   weigert een schrijfactie die zo'n kolom bevat met een 403 en een melding die de kolom noemt. Niet stil gestript:
   wie hem meestuurt, probeert hem te zetten. Ook `false` of `null` weigert, en het geldt ook voor het platform
   (één schrijfweg per schakelaar). Geldt ook zonder login (lokaal). De gewone instellingenopslag stuurt een
   vaste kolomlijst (`saveClientSettings`, getoetst in `lib/__client_settings_opslag_kolommen_test.ts`).
3. **De database.** Op `agencies`, `client_settings`, `accounts` en `credit_ledger` staan alleen SELECT-policies,
   dus RLS houdt elke schrijfactie met de anon- of sessiesleutel tegen. De tabelrechten staan wel nog op alles
   (de standaard van Supabase). Migratie `scripts/migrations/120_betaalschakelaars_schrijfrechten.sql` trekt die
   in (SELECT blijft). **Status: NIET GEDRAAID**, alleen met akkoord van de eigenaar. De poort `rls-scheiding`
   (`scripts/check-rls-scheiding.mjs`, regels in `lib/auth/schakelaar-schrijfproef.ts`) probeert met een sessie van
   een bureau te schrijven, vóór en na 120:
   - **UPDATE** van `whitelabel_actief`, `licentie`, `sops_enabled` en `full_branding_enabled` op een rij van het
     eigen bureau, met dezelfde waarde (er verandert niets);
   - **INSERT** op alle vier de tabellen, ook `credit_ledger` (een toekenning) en `client_settings` voor een ECHTE
     klant van het bureau zonder rij (niet een verzonnen id: een policy die alleen eigen klanten toelaat, weigert die
     en dan zegt de proef niets), met een bewust ongeldige waarde (een NOT NULL-kolom op null, `amount` 0). Postgres toetst RLS
     vóór de constraints: komt de foutcode van die waarde terug, dan liet RLS hem door, en dat is rood. Zo schrijft
     de proef nooit iets.
   - **DELETE niet**: een doorgelaten delete gooit een echte rij weg (een afschrijving weg is tegoed erbij). Zonder
     delete-policy filtert RLS hem tot nul rijen, en migratie 120 trekt ook het DELETE-recht in.

   Geweigerd is alleen een 401/403 met code 42501, of een lege lijst op de UPDATE. Elk ander antwoord (een 400 om
   een hernoemde kolom, een 500) en een proef waarvan de rij ontbreekt, is NIET GEMETEN (exit 3), niet groen.

## Een nieuwe schakelaar

Eerst in `lib/auth/betaalschakelaars.ts`, met reden en schrijfroute; dan de route met `vereisPlatform` als eerste
aanroep. Een route of een lib-functie die een schakelaarkolom schrijft zonder in de lijst te staan, laat
`lib/auth/__betaalschakelaars_test.ts` falen. Twee vangers: T2d ziet de kolom als sleutel in een object-literal
in de schrijfactie (ook buiten deze vier tabellen), T2g ziet ELKE directe schrijfactie (`.from("<tabel>")` gevolgd
door insert, update, upsert of delete, of een losgemaakte query) op `agencies`, `accounts`, `client_settings` en
`credit_ledger`, wat de payload ook is, ook via een tussenvariabele of spread. Zo'n schrijver moet met een reden
in `SCHRIJVERS_SCHAKELTABELLEN` staan; een `.from(tabel)` met een variabele (de generieke schrijfroute) ziet hij
niet, die toetst de write-policy.

## Gedragswijzigingen van 7 december 2026

- Een bureau-admin ziet de kaart "Volledige branding (beheerder)" niet meer en krijgt op de route een 403.
- `sops_enabled`: een bureau dat zelf automatische analyses uitzette, kan ze niet zelf weer aanzetten, ook niet
  na een upgrade. Dat is een bewuste regressie. Weer aanzetten kan vandaag alleen het platform: via
  `POST /api/tenancy/sop-dekking` met `enabled: true` (er is geen knop voor) of met SQL
  (`update accounts set sops_enabled = true where id = '...'`).
- Een platformbeheerder mag `sops_enabled` nu van elk bureau zetten; daarvoor eiste de route ook voor hem een
  eigen bureau. De GET van die route toont nog steeds alleen het eerste eigen bureau.

## Open vragen voor de eigenaar

1. **Weer aanzetten binnen de dekking.** Nu: aanzetten alleen het platform, ook na een upgrade. Alternatief: het
   bureau mag zelf weer aanzetten zolang het binnen de dekking van zijn tier blijft. Een platformknop om aan te
   zetten bestaat ook nog niet.
2. **De standaardwaarde van `accounts.sops_enabled` is `true`** (migratie 072). Een nieuw account staat dus
   meteen aan en telt mee in de prijs. Accounts maakt vandaag alleen het platform aan (SQL, seeds; er is geen
   insert op `accounts` in de app), dus het is geen bureaupad, maar de standaard zegt "aan" zonder besluit.
   Uitzondering sinds 8 december 2026: een nieuwe klant uit de Google-accountkeuze
   (`lib/tenancy/google-accountkeuze.ts`, een bureau-admin of it) krijgt altijd `sops_enabled: false`, met de
   letterlijke waarde in de insert (bewaakt door T2h in `lib/auth/__betaalschakelaars_test.ts`).
3. **Second Opinion na de proefperiode**: een kolom of route om de module aan te zetten, of blijft het een insert
   in `credit_ledger`.
4. **Migratie 120 draaien.**
