# Google lezen alleen via de koppeling van het bureau (8 december 2026)

Bouw voor `docs/google-verificatie-aanvraag.md`, sectie "Status: nog niet indienen", blokkades 1, 3, 4
en 5. Ctrl PPC krijgt een eigen Google Cloud-project; elk bureau koppelt met zijn eigen Google-account
via OAuth. In productie staat geen `GOOGLE_ADS_REFRESH_TOKEN` meer, en `agency_connections` was op
8 december 2026 leeg (geen GA4/SC-koppelingen, geen ingetrokken rijen). Blokkade 2 (MCC- en
accountkeuze, `external_id`, `accounts` schrijven) valt buiten deze bouw; die zit in
`docs/google-accountkeuze.md` en leest ook alleen via `googleToegangVoorBureau`. Geen migratie.

## Wat er nu gebeurt

| plek | gedrag |
|---|---|
| `lib/tenancy/credentials.ts` | `googleToegangVoorBureau`/`-Klant` geven `ok` met de credentials van het bureau, of een toestand met een vaste melding: `geen_product` (500), `geen_bureau`, `niet_gekoppeld`, `ingetrokken`, `kapot` (409). Geen enkele tak leest `GOOGLE_ADS_REFRESH_TOKEN` of `GOOGLE_ADS_MANAGER_CUSTOMER_ID`. `credentialsVoorBureau`/`-Klant` zijn een dunne laag (null bij elke toestand zonder toegang) voor de cron en de aanvullingen. `credentialsUitOmgeving` alleen nog voor scripts. |
| `/api/google-ads` | `customers`: `connection:manage`, bureau = `user.agencyIds[0]` (`lib/tenancy/google-accountlijst.ts`), nooit uit de query. `status`: ingelogd, zelfde bureau. Data-acties: klantslot, dan de koppeling van het bureau van die klant. |
| overview, client-data, sync, merchant, search-terms | toegang van het bureau van de klant, ná het toegangsslot; zonder toegang `googleToegangAntwoord` (409/500). Overview per account, één `accounts`-lezing en één toegang per bureau. Search-terms weigert vóór `controleerSaldo` (geen credit, geen modelaanroep). |
| monthly, second opinion, `fetchClientContext` | niet blokkeren: zonder koppeling geen live-aanvulling (Merchant, conversieacties, auditdata). |
| nachtsync (`lib/sync/cron-koppeling.ts`) | `google.terugvalToken = null`: een bureau zonder of met een ingetrokken koppeling wordt overgeslagen, ook met omgevingstoken. De kanalen houden hun terugval (O8). |
| ontkoppelen | `ontkoppelEnTrekIn` (`lib/tenancy/koppelingen.ts`): token lezen, lokaal intrekken, dan `trekGoogleTokenIn` (`oauth2.googleapis.com/revoke`, 5 s). Mislukt de revoke: toch ontkoppeld, 200 met `waarschuwing`. |
| GA4 en Search Console | alleen met `GOOGLE_GA4_SC_KOPPELEN=aan` (precies `aan`, getrimd). Start en callback weigeren vóór de sessiecheck; ontkoppelen kent geen vlag. `/api/connections` geeft `aangeboden` (kaart tonen) en `koppelbaar` (knop Verbinden). |

## Keuzes, en waar de bouw van de eerste spec afwijkt (na kritiek)

- **Terugval helemaal weg**, geen uitzondering voor demo of platformbureau: live stond er al geen
  omgevingstoken; de demo leest uit de seed (`isSeededDemo`); het eigen bureau koppelt zoals elk ander;
  een uitzondering op bureau-id is precies het pad dat, verkeerd gezet, via het platform-MCC laat lezen.
  Nadeel: lokaal live lezen voor een niet-demoklant vraagt een echte OAuth-koppeling of het backfill-script.
- **De melding bij `kapot` draagt geen `last_error`.** Ze komt in de body van routes die ook een viewer
  of klantgebruiker aanroept; de foutteksten van de koppeling horen bij Instellingen. De reden staat
  apart (`reden`) voor de logs.
- **"Verbinding testen" slaat niets meer op** (`saveApiClients` is weg uit `testGoogle`). Met het
  bureautoken zette dat de accountlijst van een bureau in de gedeelde rij `app_settings.api_clients`,
  die elke ingelogde gebruiker leest (migratie 115).
- **Revoke overgeslagen als het bureau nog een andere Google-koppeling heeft** waarvan het token kan
  werken ('actief' of 'fout'), of die niet te lezen is (fail closed, `onleesbareGoogleKoppelingen`).
  'verlopen' telt niet mee (bewezen dood token; anders hield een dode GA4-rij de revoke van Ads voor
  altijd tegen). Google trekt per Google-account de hele toestemming voor de client in, en Google Ads,
  GA4 en Search Console delen die client: ontkoppelen van GA4 brak anders stil de Google Ads-koppeling
  (invalid_grant, 'verlopen'). Dan lokaal ingetrokken, `revoke: "overgeslagen"`, en een waarschuwing.
  Over bureaus heen is dit niet te zien (geen Google-accountnaam in de rij): twee bureaus met hetzelfde
  Google-account, dan maakt ontkoppelen bij het ene het token van het andere ongeldig. Geen datalek; dat
  bureau ziet "opnieuw koppelen". Bewust niet opgelost: het Google-account vastleggen vraagt een extra
  scope (openid/e-mail) en dus een andere toestemming dan in de verificatie.
- **Token niet leesbaar uit de kluis is geen "geen_token".** Staat er een token_ref, of faalt de lezing
  van de rij of de kluis, en komt er geen geheim, dan `revoke: "mislukt"` met de reden "het token was
  niet leesbaar uit de kluis", en de route geeft de waarschuwing met myaccount. Alleen een rij zonder
  token_ref met een leesbare, lege kluis is `geen_token`.
- **Een dood token in een leesroute** (client-data, `/api/google-ads`, overview, Verbinding testen):
  `googleLeesfout` (`lib/tenancy/google-leesfout.ts`) herkent het zoals de sync (`toegangsfout`), zet bij
  invalid_grant de koppeling op 'verlopen' en geeft de vaste 409 "koppel opnieuw" in plaats van een 500
  met de ruwe tekst van Google.
- **Een leesfout op agency_connections** geeft `niet_leesbaar` (503, "probeer het opnieuw"), niet
  `niet_gekoppeld` ("koppel Google Ads"); nog steeds zonder credentials.
- **Revoke ook als de kluis gewist is maar de rij-update faalt** (`trekKoppelingIn` geeft `kluisGewist`).
  Alleen als het kluiswissen zelf faalt, geen revoke (de rij is dan nog actief met een werkend token).
- **De waarschuwing staat in de pagina-state** (`oauthBanner`), niet in de kaart: de GA4/SC-kaart kan na
  het verversen verdwijnen, en dan ging hij mee verloren.
- **Merchant werkt met de Google Ads-koppeling niet.** Die vraagt alleen `adwords`, de Merchant API
  `content`. `scopes` gaat mee in de credentials; `syncMerchantProductSnapshots` vraagt Merchant niet live
  zonder die scope (cache of `unavailable`), `/api/sync/merchant` geeft 409 `geen_merchant_scope`. De
  terugval op `GOOGLE_MERCHANT_ACCOUNT_ID` (een platformaccount) is weg.
- **Monthly leest de toegang ná de kanaalsplitsing**, vlak vóór de Merchant-aanvulling: Meta, LinkedIn
  en Microsoft doen geen overbodige kluislezing.
- **De kaart:** bij `koppelenUit` geen knop Verbinden; Ontkoppelen bij elke rij die niet is ingetrokken,
  ook een kapotte (anders bleef een verlopen koppeling met een geheim en een toestemming bij Google
  staan zonder knop).

## Bekend, en bewust zo

- Zolang een bureau geen MCC heeft (blokkade 2: de callback zet het alleen zonder twijfel, anders kiest
  het bureau in Instellingen), gaat er geen `login-customer-id` mee en werkt live lezen alleen voor
  accounts die het gekoppelde Google-account direct ziet.
- `fetchClientContext` (weekly, biweekly, monthly, rapporten, code-rood en de andere analyses) doet voor
  een gekoppeld bureau nu een kluislezing en een live `getConversionActions`, en de analyse-invoer krijgt
  de live status erbij. Live gebeurde dat nooit (geen omgevingstoken). Niet per run bewaard.
- Bureau uit de sessie is `user.agencyIds[0]`. Sinds 8 december 2026 legt `bepaalScope` de volgorde
  vast: eerst toegevoegd eerst (`user_agencies.created_at`), bij gelijke tijd op agency_id. Dat is
  APP-BREED, niet alleen voor koppelen, testen, ontkoppelen en Instellingen: ook `/api/me`,
  `/api/credits`, de portfolio-synthese, decision-brief/agency, sop-dekking, datastand, de
  platformpagina's en admin nemen [0]. Zonder ORDER BY gaf Postgres in de praktijk meestal de
  invoegvolgorde, dus deze sortering bewaart die praktijk en maakt hem vast (een eerste versie sorteerde
  op het id en verschoof zo stil het "eigen" bureau; review ronde 3). Op 8 december 2026 had live geen
  gebruiker meer dan een bureau (`user_agencies`: 2 rijen, 2 gebruikers), dus er verschoof niets.
  Welk bureau het is, kiest de gebruiker niet: een bureaukiezer is een aparte bouw.

## Toetsen

`lib/tenancy/__credentials_test.ts` (T-C1 tot T-C11), `lib/tenancy/__google_accountlijst_test.ts` (T-L),
`lib/api/__google_routes_bureau_test.ts` (T-R, bureau B krijgt nooit de data van A of het platform),
`lib/api/__google_revoke_test.ts` (T-V), `lib/tenancy/__google_extra_koppelen_test.ts` (T-GA),
`lib/sync/__cron_koppeling_test.ts`, kettingtest G-dt, G-ing, G-geen, `lib/auth/__niet_admin_routes_test.ts`,
`lib/__uitleg_instellingen_test.ts`, `lib/api/__overview_conversieselectie_test.ts`.

## Alleen met server of browser te bewijzen

1. Bureau-admin met een echte koppeling: "Verbinding testen" toont "Verbonden: N account(s) bereikbaar
   met de Google Ads-koppeling van dit bureau." en N klopt.
2. Gebruiker van een ander bureau zonder koppeling: `GET /api/google-ads?action=customers` geeft 409
   "nog niet gekoppeld", geen accounts. Rol performance_marketeer: 403.
3. Ontkoppelen: kaart naar "Niet verbonden" zonder waarschuwing; Ctrl PPC staat niet meer in
   myaccount.google.com/permissions. Pas daarna draaiboekstap 14 aanpassen.
4. Na ontkoppelen: "Synchroniseer" op een klant van dat bureau geeft 409 "is ingetrokken. Koppel
   opnieuw"; de nachtsync schrijft `niet_gekoppeld`.
5. Zonder vlag geen GA4/SC-kaarten, wel de regel "nog niet te koppelen"; `/api/oauth/google_analytics/start`
   gaat terug naar `/settings` met `google_analytics_uitgeschakeld`.
6. Rookproef en cijfercontrole na de build: Portfolio en klantpagina's van de demo ongewijzigd.
