# Platformtoegang: wat er nodig is om live te gaan

Stand 4 december 2026. Er draait nog geen enkele live koppeling. Dit document zegt per kanaal welke
toestemming het product vraagt, of de code ergens schrijft, en wat de eigenaar zelf moet regelen
voordat een bureau kan koppelen. Doorlooptijden staan er alleen bij als de officiele documentatie ze
noemt; anders staat er dat ze niet gevonden zijn. Elke bewering over een platform heeft een bron-URL.

## Samenvatting

| Kanaal | Scope die het product vraagt | Schrijft de code? | Wat de eigenaar moet aanvragen | Doorlooptijd (bron) |
|---|---|---|---|---|
| Google Ads | `adwords` (er is geen alleen-lezen-scope) | Nee | Brand verification van het Google Cloud-project, dan Basic, dan Standard access | Basic: minuten na brand verification; Standard: ongeveer 10 werkdagen |
| Meta | `ads_read` (was: `ads_read,ads_management`) | Nee | Business Verification, App Review voor Advanced Access op `ads_read` en het Marketing API Access Tier | App Review: "binnen een week"; Business Verification: niet gevonden |
| LinkedIn | `r_ads,r_ads_reporting` | Nee | Advertising API-programma (Development tier volstaat voor alleen lezen) | Niet gevonden |
| Microsoft | `msads.manage offline_access` (er is geen alleen-lezen-scope) | Nee | App-registratie in Entra ID, universele developer token | Niet gevonden |

## Schrijft de code naar een advertentieplatform?

Nagelopen op 4 december 2026, op elke `fetch` naar een platform-API in `lib/` en `app/`:

- **Meta.** De enige POST is `POST /act_<id>/insights` in `lib/meta/sync.ts`: dat maakt een
  asynchroon rapport aan en is lezen (valt onder `ads_read`). Verder alleen GET's
  (`/me/adaccounts`, insights, `/me` in de koppelflow). Geen schrijfpad, ook geen ongebruikt.
- **Google Ads.** Alleen `googleAds:searchStream` en `customers:listAccessibleCustomers`
  (`lib/api/google-ads.ts`). Geen `:mutate`-aanroep in de codebase.
- **LinkedIn.** Alleen GET's op `api.linkedin.com/rest` (`lib/linkedin/sync.ts`,
  `lib/linkedin/entities.ts`); de POST in `lib/linkedin/auth.ts` is de tokenwissel.
- **Microsoft.** De POST's gaan naar `GenerateReport/Submit` en `/Poll`, `Campaigns/QueryByAccountId`,
  `AdGroups/QueryByCampaignId` en `AccountsInfo/Query` (`lib/microsoft/api.ts`): allemaal lezen,
  de Microsoft REST-API gebruikt POST ook voor queries. Plus de tokenwissel.

De action-queue (`app/api/cron/process-action-queue`) praat met geen enkel advertentieplatform.

Wie later wel iets wil wijzigen (een bod, een budget), heeft bij Meta `ads_management` nodig met een
eigen App Review, en bij LinkedIn `rw_ads` met het Standard tier. Bij Google en Microsoft geeft de
huidige scope dat recht al; daar is "alleen lezen" een eigenschap van de code, niet van de toestemming.

## Google Ads

**Scope.** `https://www.googleapis.com/auth/adwords` is de enige scope van de Google Ads API en geeft
ook schrijfrecht. Er bestaat geen alleen-lezen-variant. GA4 (`analytics.readonly`) en Search Console
(`webmasters.readonly`) vragen wel alleen lezen.

**Wat er sinds september 2026 anders is.** Google heeft de developer token uitgefaseerd. Het
toegangsniveau hoort nu bij het Google Cloud-project waarmee de OAuth-gegevens gemaakt zijn; een
meegestuurde developer token wordt genegeerd, en Google kondigt aan hem in een toekomstige major
versie te weigeren. Aanvragen gaat via de pagina *Google Ads API Overview* in de Cloud Console, niet
meer via het API Center. Nieuwe aanvragen voor Basic en Standard vereisen **brand verification** van
het Cloud-project. Een project met Test Account-toegang krijgt op productieaccounts vanaf v25
`CLOUD_PROJECT_NOT_APPROVED_FOR_PRODUCTION`.
Bron: https://developers.google.com/ads/blog/posts/2026/09/new-onboarding-experience-for-google-ads-api

**Gevolg voor de code (aangepast op 8 december 2026).** De developer token is optioneel. Compleet is:
`GOOGLE_ADS_CLIENT_ID` en `GOOGLE_ADS_CLIENT_SECRET` (plus een refresh token van het bureau of uit de
omgeving), in `productDeel()` (`lib/tenancy/credentials.ts`) en in `productCompleet`
(`lib/sync/cron-koppeling.ts`), beide met dezelfde regel: gezet is niet leeg na trim. Zonder
`GOOGLE_ADS_DEVELOPER_TOKEN` stuurt `lib/api/google-ads.ts` geen `developer-token`-header mee
(`developerTokenHeader`), ook geen lege; staat hij wel in de omgeving, dan gaat hij nog mee en negeert
Google hem. Instellingen toont hem als "Optioneel, door Google uitgefaseerd", en de vlag `configured` van
`/api/connections` is `googleProductGeconfigureerd()` (sinds 8 december 2026: de OAuth-client staat er,
koppelen kan; een refresh token in de omgeving telt niet meer mee), dus dezelfde regel als `productDeel()`
(id of secret van alleen witruimte telt als leeg). Dat de twee lijsten van `productDeel()` en `productCompleet` gelijk blijven,
toetst `lib/sync/__cron_koppeling_test.ts` (K-pariteit) over een reeks omgevingen. `lib/analysis/helpers.ts` had een eigen kopie van de
omgevingscredentials die de token eiste; die gebruikt sinds 8 december 2026 `credentialsVoorKlant` (de
koppeling van het bureau van de klant, geen terugval op de omgeving).
Toetsen: `lib/api/__google_ads_developer_token_test.ts`, `lib/tenancy/__credentials_test.ts`,
`lib/sync/__cron_koppeling_test.ts`, `lib/api/__overview_conversieselectie_test.ts`, kettingtest G-dt.

Haal de token uit de omgeving zodra de nieuwe client werkt; dan is de code al klaar voor de dag dat
Google de header weigert. **Wie `API_VERSION` in `lib/api/google-ads.ts` ophoogt**, controleert of die
versie de header weigert; zo ja, dan moet `GOOGLE_ADS_DEVELOPER_TOKEN` eerst uit elke omgeving (de
constante draagt dezelfde waarschuwing).

**De wissel naar het nieuwe Cloud-project is meer dan twee variabelen.** Een refresh token hoort bij de
OAuth-client die hem uitgaf. Met een nieuwe `GOOGLE_ADS_CLIENT_ID`/`_SECRET` wisselen de bestaande tokens
niet meer om: `GOOGLE_ADS_REFRESH_TOKEN` in de omgeving (sinds 8 december 2026 alleen nog voor scripts
zonder bureaucontext, zoals `scripts/backfill-google-ads.ts`; de app leest hem niet meer) moet opnieuw
gegenereerd worden (`scripts/get-refresh-token.ts`, met de nieuwe client), en elk bureau moet opnieuw koppelen (Instellingen,
"Verbinden met Google Ads"). Wat de nachtsync in de tussentijd schrijft, hangt af van Googles antwoord op
de tokenwissel, en dat is niet live gezien:
- `invalid_grant`: `toegangsfout` herkent het als `token_ingetrokken`, de run wordt `toegang_verlopen`
  en een actieve bureaukoppeling gaat op `verlopen` met de melding (kettingtest G-b). De aanwijzing
  "opnieuw koppelen" klopt dan.
- `unauthorized_client` (of een andere tekst): geen patroon in `lib/sync/toegangsfout.ts` past, dus een
  gewone `failed` met "Google OAuth2 token refresh failed: ..." in de melding, ZONDER "opnieuw koppelen".
  Ook dan is opnieuw koppelen de oplossing.
Plan de wissel dus samen met het opnieuw koppelen, niet ervoor.

Wie de echte proef doet met een project op Test-toegang tegen een productieaccount: op v23 (de versie
van de code) is de melding volgens Google `ACTION_NOT_PERMITTED`, vanaf v25
`CLOUD_PROJECT_NOT_APPROVED_FOR_PRODUCTION`. Welke HTTP-status dat geeft en hoe `toegangsfout` hem
indeelt (een 403 is een gewone `failed`, een 401 wordt "geweigerd" en zegt "opnieuw koppelen", wat hier
de verkeerde aanwijzing zou zijn), is bij die proef vast te leggen (docs/kettingtest.md §8).

**Niveaus.** Explorer: tot 2.880 operaties per dag op productieaccounts. Basic: 15.000 per dag.
Standard: onbeperkt. Explorer gaat meestal automatisch.
Bron: https://developers.google.com/google-ads/api/docs/api-policy/access-levels

**RMF.** De Required Minimum Functionality geldt alleen voor projecten met Standard access, en ook
voor reporting-only tools (dan alleen het rapportagedeel, per accountniveau dat de tool toont).
Alleen tools zonder derde gebruikers zijn vrijgesteld. Ctrl PPC is een tool voor bureaus, dus niet
vrijgesteld. Een RMF-overtreding kan tot kosten leiden.
Bron: https://developers.google.com/google-ads/api/docs/api-policy/rmf

**Stappen voor de eigenaar.**

1. Een Google Cloud-project voor het product (dezelfde OAuth-client als `GOOGLE_ADS_CLIENT_ID`).
2. De IAM-eigenaar- en editor-e-mailadressen van dat project bijwerken: daar stuurt Google de
   verplichte service-aankondigingen heen.
3. Brand verification van het project afronden.
4. Op *Google Ads API Overview*: upgraden naar Basic. Volgens Google beoordeeld "binnen minuten na
   brand verification en indienen".
5. Daarna upgraden naar Standard: een handmatige audit, met uitleg over hoe de tool werkt en wie hem
   gebruikt, en mogelijk een demo-login. Daarvoor de RMF-eisen voor reporting-only tools nalopen.

**Doorlooptijd.** Basic: minuten na brand verification (bron: blogpost hierboven). Standard: "about
10 business days" (bron: access-levels-pagina hierboven); een andere Google-pagina zegt "enkele
werkdagen of soms weken" (https://developers.google.com/google-ads/api/docs/productionize/access-levels).
Hoe lang brand verification zelf duurt: niet gevonden.

Of Basic (15.000 operaties per dag) voor de pilot volstaat, hangt af van het aantal accounts en
dagelijkse syncs; dat is niet nagerekend.

## Meta

**Scope.** Alleen `ads_read`. `ads_management` is per 4 december 2026 uit de consent-URL gehaald
(`lib/tenancy/oauth-providers.ts`), en uit de handleiding voor het handmatige token op het
instellingenscherm. `business_management` is niet nodig: de accountlijst komt uit
`/me/adaccounts`, en niets vraagt `/{business-id}/owned_ad_accounts` of `client_ad_accounts` op.
Wordt dat ooit nodig (bureaus die via Business Manager werken zonder persoonlijke rol op het
account), dan komt `business_management` erbij, met een eigen App Review.

**API-versie.** De hele koppelflow (consent-URL, tokenwissel, langlevend token, `/me`) gebruikt nu
`lib/meta/api-version.ts`. Daarvoor stonden de consent-URL en de tokenwissel los op v21.0, terwijl
v24.0 sinds 9 juni 2026 de oudste werkende versie is. `lib/meta/__api_version_test.ts` faalt zodra
er in `app/`, `lib/` of `components/` ergens anders een Graph-versie staat.

**Wat Meta eist.** Advanced Access op `ads_read`, aan te vragen via App Review per permissie, plus
de feature *Marketing API Access Tier* (nu "Full Access"). Om Advanced Access te houden: minstens
500 Marketing API-aanroepen in de laatste 15 dagen, met minder dan 15% fouten over de laatste 500.
Bron: https://developers.facebook.com/docs/marketing-api/get-started/authorization

Business Verification is verplicht voor apps die Advanced Access vragen of andere bedrijven toegang
tot hun eigen data geven; beide gelden hier.
Bron: https://developers.facebook.com/docs/development/release/business-verification

App Review vraagt per permissie een schermopname (1080p, zonder geluid) die laat zien hoe een
gebruiker de permissie geeft en hoe de app hem gebruikt, een privacybeleid-URL, een app-icoon van
1024x1024, toegang voor de reviewers (met hun eigen testaccounts) en een geslaagde API-aanroep per
permissie.
Bron: https://developers.facebook.com/documentation/resp-plat-initiatives/individual-processes/app-review/submission-guide

**De verwijdercallback.** Meta eist in de basisinstellingen OF een URL met instructies voor het
verwijderen van gegevens OF een callback-URL. De callback krijgt een POST met `signed_request`
(HMAC-SHA256 over de payload met het app-geheim, base64url) met daarin het app-scoped `user_id`, en
moet `{ url, confirmation_code }` teruggeven.
Bron: https://developers.facebook.com/docs/development/create-an-app/app-dashboard/data-deletion-callback

Die was er niet. Nu wel: `app/api/public/meta-gegevensverwijdering` (logica en tests in
`lib/meta/gegevensverwijdering.ts`). Hij controleert de handtekening met `META_ADS_APP_SECRET`
(en weigert een verzoek waarvan `expires` voorbij is, tegen het opnieuw afspelen van een oud
verzoek), trekt de Meta-koppeling in met dezelfde logica als de ontkoppelknop (`trekKoppelingIn`:
token uit de kluis, rij op `ingetrokken`) en geeft de gevraagde JSON terug.

Om het `user_id` aan een bureau te verbinden, bewaart de OAuth-callback een Meta-token alleen
samen met het id van wie toestemming gaf (`bewaarMetaKoppeling`, tabel `meta_app_gebruikers`,
migratie 112, klaargezet, niet gedraaid). Geeft Meta's `/me` geen id, dan wordt het token niet
bewaard; mislukt het vastleggen, dan gaat de koppeling meteen weer dicht.

Een bevestigingscode komt er ALLEEN als er echt verwijderd is. Geen code (maar 500 of 503) als:
migratie 112 niet gedraaid is; de kluis het token niet wiste; er een Meta-token in de kluis staat
waarvan geen id vastligt (gekoppeld vóór de migratie: dat token kan van deze persoon zijn); er een
handmatig `META_ADS_ACCESS_TOKEN` in de omgeving staat (niet te wissen door de code, herkomst
onbekend); of de code zelf niet op te slaan is. De statuspagina (`?code=`) meldt alleen een code die
in `meta_verwijderbevestigingen` staat als afgerond; een verzonnen code krijgt 404. Daar staat
alleen de code (een HMAC over het verzoek), geen user id en geen bureau.

Ontkoppelen met de knop wist bij Meta nu ook het vastgelegde id van dat bureau.

Wat het verzoek NIET verwijdert: de gesyncte advertentiecijfers. Die zijn van het advertentieaccount
van de klant van het bureau, niet van de persoon die de app weghaalt. Of dat juridisch klopt voor
het privacybeleid, is een vraag voor de eigenaar.

Niet gebouwd: de *Deauthorize Callback* (Meta meldt dan alleen dat de app is weggehaald). Niet
verplicht; een ingetrokken token valt bij de volgende sync vanzelf als fout op.

**Stappen voor de eigenaar.**

1. Een Meta-app van het type Business, gekoppeld aan het Business-account van het product.
2. Business Verification van dat Business-account.
3. In de app-instellingen: privacybeleid-URL, app-icoon, en als callback voor gegevensverwijdering
   `https://<domein>/api/public/meta-gegevensverwijdering`. Eerst migratie 112 draaien, en daarna
   de controlequery in de kop van die migratie: Meta-koppelingen zonder vastgelegd id moeten
   opnieuw koppelen, anders blijft elk verwijderverzoek op 503.
4. `META_ADS_APP_ID` en `META_ADS_APP_SECRET` in de productieomgeving zetten, en
   `META_ADS_ACCESS_TOKEN` daar NIET (zolang dat handmatige token er staat, geeft de verwijderroute
   geen bevestigingscode).
5. App Review: Advanced Access op `ads_read` en het Marketing API Access Tier, met schermopname en
   testtoegang.
6. Na goedkeuring: genoeg verkeer (500 aanroepen per 15 dagen) om Advanced Access te houden.

**Doorlooptijd.** App Review: "binnen een week" na indienen (bron: submission-guide hierboven).
Business Verification: niet gevonden in de ontwikkelaarsdocumentatie.

## LinkedIn

**Scope.** `r_ads` (accounts lezen) en `r_ads_reporting` (rapportage). Geen `rw_ads`.

**Toegangsniveaus.** Het Advertising API-programma heeft een Development en een Standard tier. Het
Development tier geeft al onbeperkt LEZEN op advertentieaccounts die de gebruiker beheert; Standard
is bedoeld voor campagnebeheer (onbeperkt wijzigen) en vraagt een video van hoe het platform
campagnes aanmaakt of wijzigt. Voor een product dat alleen leest, lijkt Development dus genoeg.
Bron: https://learn.microsoft.com/en-us/linkedin/marketing/increasing-access

**Stappen voor de eigenaar.**

1. Een LinkedIn-pagina voor het bedrijf.
2. Een ontwikkelaarsapp in de Developer Portal, gekoppeld aan die pagina.
3. De lijst met beperkte gebruiksdoelen nalopen.
4. Onder *Products* de Advertising API aanvragen en het formulier invullen.
5. `LINKEDIN_CLIENT_ID` en `LINKEDIN_CLIENT_SECRET` in de productieomgeving zetten.

Bron: https://learn.microsoft.com/en-us/linkedin/marketing/quick-start

**Doorlooptijd.** Niet gevonden. LinkedIn noemt alleen voor de beperkte API's (Audience Insights,
Media Planning) dat er "geen vaste termijn" is.

**Let op.** LinkedIn zet Marketing-versie 202601 op 15 januari 2027 uit (bron: beide pagina's
hierboven). De code staat op 202608 (`lib/linkedin/sync.ts`), dus niet direct geraakt; wel een
teken dat LinkedIn-versies ongeveer een jaar meegaan.

## Microsoft Advertising

**Scope.** `https://ads.microsoft.com/msads.manage` plus `offline_access`. Microsoft documenteert
geen alleen-lezen-scope; msads.manage is de scope voor toegang tot Microsoft Advertising.
Bron: https://learn.microsoft.com/en-us/advertising/guides/authentication-oauth-consent

**Wat er nodig is.** Een app-registratie in Microsoft Entra ID (Azure portal, App registrations) en
een developer token. De universele developer token vraagt een Super Admin aan in het Developer
Portal van Microsoft Advertising (sinds 31 mei 2025 op https://ads.microsoft.com/cc/Settings/DevSettings);
een token voor alle gebruikers van de app. De token geeft zelf geen extra rechten: de gebruiker
ziet via de API dezelfde accounts als in de webapp.
Bron: https://learn.microsoft.com/en-us/advertising/guides/get-started

**Stand in de code.** De OAuth-flow van het product voor Microsoft is er niet: de callback weigert
expliciet (`oauth_error=microsoft_ads_flow_niet_beschikbaar`). De koppelroute is bring your own key
via `scripts/koppel-byo.ts`. Live gaan met een eigen app vraagt dus eerst code, niet alleen
aanvragen.

**Stappen voor de eigenaar.**

1. Een Microsoft Advertising-account met Super Admin-rol.
2. Een developer token aanvragen in het Developer Portal.
3. Een app registreren in Entra ID (multitenant, met de redirect-URI van het product).
4. De product-OAuth-flow voor Microsoft laten afbouwen, of bij BYO blijven.

**Doorlooptijd.** Niet gevonden in de documentatie.
