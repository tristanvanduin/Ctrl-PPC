# Google OAuth-verificatie: scope `adwords`

Aanvraag in Google Auth Platform, Verification Center, voor het Cloud-project van Ctrl PPC
(ctrlppc.com). Vraag NU alleen `https://www.googleapis.com/auth/adwords` aan. Google Analytics
(`analytics.readonly`) en Search Console (`webmasters.readonly`) gebruiken dezelfde client
(`lib/tenancy/oauth-providers.ts`), maar staan niet in deze aanvraag: zet ze niet bij de scopes
van het toestemmingsscherm tot ze apart worden aangevraagd, en laat de app ze in productie ook niet
aanvragen (zie blokkade 5).

Bronnen van Google: support.google.com/cloud/answer/13463817 (sensitive scope verification),
/13464321 (verification requirements: demovideo, scope-uitleg, homepage, privacybeleid, domein) en
developers.google.com/terms/api-services-user-data-policy (Limited Use). Google beoordeelt wat de app
NU doet, niet wat er gepland is.

---

## Status: nog niet indienen

Getoetst tegen de code op 8 december 2026. De flow die Deel A en de video beschrijven, voert de code
op vijf punten niet zo uit. Elk punt is óf in de code op te lossen, óf de tekst moet het weglaten;
indienen met een uitleg die niet klopt met wat de reviewer ziet, is de snelste afwijzing.

1. **"Verbinding testen" gebruikt het token van het platform, niet dat van het bureau.**
   `testGoogle` roept `/api/google-ads?action=customers` aan, en die route
   (`app/api/google-ads/route.ts` r.16) gebruikt `credentialsUitOmgeving()`: `GOOGLE_ADS_REFRESH_TOKEN`
   en `GOOGLE_ADS_MANAGER_CUSTOMER_ID` uit de env, niet het token dat de callback net in de kluis zette.
   Met die env-variabelen toont de knop de accounts van het platform-MCC; zonder verschijnt
   "Fout: Google Ads API credentials not configured". De route heeft voor `customers` bovendien geen
   bureaucontrole: elke ingelogde gebruiker kan de accountlijst van het platform-MCC opvragen.
   **Oplossing:** de route op `credentialsVoorBureau` zetten (met het bureau uit de sessie). Kan dat
   niet vóór indienen: stap 10 uit de video en punt 1 uit de scope-uitleg halen.

2. **Een MCC of account kiezen bestaat niet, en accounts komen niet vanzelf in de app.**
   De callback zet `externalId` niet (alleen `scripts/koppel-byo.ts` doet dat), dus
   `managerCustomerId` is na een OAuth-koppeling leeg en de searchStream gaat zonder
   `login-customer-id` (`lib/api/google-ads.ts` r.241); dat faalt voor accounts die alleen via een MCC
   bereikbaar zijn. Er is geen scherm om een MCC of een account per klant te kiezen
   (`KanaalKoppelingenSectie` kent alleen meta, linkedin, microsoft). De sync leest de tabel
   `accounts` (`lib/tenancy/klanten.ts`) en geen route in de app schrijft daarin, alleen de
   seed-scripts. "Beschikbaar als klanten" (`saveApiClients`, `lib/clients.ts`) schrijft naar
   localStorage en de gedeelde rij `app_settings.api_clients`; voor een bureaugebruiker geeft die
   schrijfactie een 403 (`alleenPlatform`, `write-policy.ts`). Na het koppelen toont de kaart
   "Gekoppeld via OAuth" zonder accountregel.
   **Oplossing:** de MCC- en accountkeuze bouwen (externalId zetten, accounts per bureau vastleggen),
   óf in de tekst alleen beloven wat er is. Deel A is hieronder al zonder "kiezen hun MCC" geschreven.
   **In code gebouwd op 8 december 2026** (branch `wt/google-mcc-keuze`): het MCC na koppelen, de
   accountkeuze in Instellingen (sectie Google Ads-accounts) en de eerste sync; zie
   `docs/google-accountkeuze.md`. Live nog niet bewezen met een echt bureau; tot dan blijft dit punt
   open, en Deel A en de video blijven zoals ze zijn.

3. **Alleen de sync gebruikt het bureautoken.** `/api/sync` en `/api/sync/cron` gebruiken
   `credentialsVoorBureau`; deze routes gebruiken het env-token van het platform:
   `app/api/analysis/monthly/route.ts`, `app/api/analysis/search-terms/route.ts`,
   `app/api/google-ads/client-data/route.ts`, `app/api/google-ads/overview/route.ts`,
   `app/api/sync/merchant/route.ts`, `lib/second-opinion/evaluator.ts`. De analyses lezen voor een
   gewoon bureau dus niet via zijn eigen koppeling.
   **Oplossing:** die routes omzetten, óf in de tekst alleen zeggen wat het bureautoken voedt (de
   dagelijkse sync naar de dashboards; de analyses werken op die gesynchroniseerde data).

4. **Na ontkoppelen leest de app door via het platform.** `credentialsVoorBureau`
   (`lib/tenancy/credentials.ts` r.77) valt terug op de omgeving als een bureau geen koppeling heeft
   of een ingetrokken. Na "Ontkoppelen" loopt de sync voor dat bureau dus door op het platformtoken
   (als dat gezet is). Dat botst met "after disconnecting, Ctrl PPC no longer reads".
   Ontkoppelen trekt het token ook niet in bij Google: `trekKoppelingIn` haalt het geheim uit de
   kluis en zet de rij op ingetrokken, maar er is geen aanroep naar `oauth2.googleapis.com/revoke`;
   Ctrl PPC blijft staan onder "Third-party apps with account access". Gesynchroniseerde data blijft
   staan tot een verwijderverzoek.
   **Oplossing:** de terugval weghalen voor bureaus die een eigen koppeling hebben of hadden, en
   liefst de revoke-aanroep toevoegen. Anders moeten uitleg en privacybeleid het eerlijk zeggen.
   Deel A gebruikt de formulering die zonder revoke klopt.

5. **De app vraagt in productie al scopes aan die niet in de aanvraag staan.** De kaarten
   Google Analytics 4 (`analytics.readonly`) en Google Search Console (`webmasters.readonly`) staan
   live op `/settings` (`app/(app)/settings/page.tsx` ca. r.879 en r.899). Volgens 13463817 geven
   aangevraagde maar niet goedgekeurde scopes het waarschuwingsscherm, en "do not use them before
   approval". "Niet koppelen tijdens de opname" is niet genoeg: de reviewer kan de site zelf openen.
   **Oplossing:** beide knoppen in productie verbergen achter een vlag tot hun eigen aanvraag, of ze
   nu meenemen in de aanvraag.

Daarnaast, niet in de flow maar wel blokkerend: het privacybeleid staat nog niet op `/privacy`, en
`/privacy` en `/terms` zitten nu achter de login (zie checklist).

---

## Basis in de code

- Koppelen start op `/settings` (pagina "Instellingen"), kaart "Google Ads", knop
  "Verbinden met Google Ads" (`components/settings/koppeling-kaart.tsx`). Vereist
  `connection:manage` (rollen admin en it).
- De knop gaat naar `/api/oauth/google_ads/start`, die doorstuurt naar
  `https://accounts.google.com/o/oauth2/v2/auth` met `client_id`,
  `redirect_uri=<origin>/api/oauth/google_ads/callback` (`redirectUriFor`), `response_type=code`,
  `scope=.../auth/adwords`, `state`, `access_type=offline` en `prompt=consent`.
- Google stuurt terug naar `/api/oauth/google_ads/callback`; die controleert de state, bewaart het
  refresh token versleuteld in de kluis (`vault.secrets`) bij het bureau uit de sessie en stuurt naar
  `/settings?oauth_success=google_ads` (groene melding "Google Ads is verbonden.").
- De dagelijkse sync (`/api/sync/cron`, 05:00 UTC, de enige cron in `vercel.json`) leest per bureau
  met zijn eigen koppeling (`credentialsVoorBureau`). Geplande analyses staan uit (besluit eigenaar);
  analyses worden door de gebruiker gestart.
- "Ontkoppelen" doet POST naar `app/api/oauth/[provider]/disconnect/route.ts` (`trekKoppelingIn`):
  geheim uit de kluis, koppeling op ingetrokken. Geen revoke bij Google (blokkade 4).
- Alleen lezen: `googleAds:searchStream` en `customers:listAccessibleCustomers` in
  `lib/api/google-ads.ts`, geen `:mutate` of upload (`docs/platformtoegang.md`, "Schrijft de code").
  `getChangeHistory` leest alleen.

---

## Deel A: teksten voor het formulier (Engels, plakken)

Geschreven zodat ze kloppen zodra blokkade 1 en 4 zijn opgelost (of stap 10 vervallen is). De
Nederlandse UI-labels staan tussen haakjes, zodat de reviewer ze in de video herkent.

### App description

> Ctrl PPC is a reporting and analysis platform for PPC agencies. An agency signs in with its own
> Google account and connects Google Ads on the Settings (Instellingen) page. Ctrl PPC then reads
> campaign performance data (spend, clicks, conversions, conversion value, search terms) of the
> Google Ads accounts that Google account can access, and turns it into dashboards, forecasts and
> written performance analyses for the agency's own clients. Ctrl PPC only reads data; it never
> creates, changes or deletes anything in a Google Ads account. Data is stored in the EU (Ireland)
> and OAuth tokens are stored encrypted.

### Scope justification: `https://www.googleapis.com/auth/adwords`

> **Why we need it.** Ctrl PPC uses the Google Ads API to read the performance data of the Google
> Ads accounts an agency manages. The `adwords` scope is the only OAuth scope the Google Ads API
> accepts; without it no Google Ads API call is possible.
>
> **Which feature uses it.** After the agency clicks "Verbinden met Google Ads" (Connect Google Ads)
> on the Settings (Instellingen) page and grants consent, Ctrl PPC:
> 1. lists the Google Ads accounts the signed-in Google account can access
>    (`customers:listAccessibleCustomers`), shown with "Verbinding testen" (Test connection);
> 2. runs a daily read-only sync with `googleAds:searchStream` (GAQL queries on campaigns, ad
>    groups, keywords, search terms and conversion actions);
> 3. shows this data in the client dashboard (tabs Overview (Overzicht), Campaigns (Campagnes),
>    Forecast (Prognose)), the portfolio view across all clients, and in written performance
>    analyses (Analyseren / Bevindingen, i.e. Analyze / Findings) that the agency starts itself or
>    that run periodically, based on the synced data.
>
> **Why no narrower scope.** Google Ads does not offer a read-only or reporting-only OAuth scope.
> `https://www.googleapis.com/auth/adwords` is the single scope for the whole Google Ads API, so
> there is no narrower alternative we could request.
>
> **Read-only use.** Although the scope technically permits changes, Ctrl PPC never writes to Google
> Ads. The application only calls `googleAds:searchStream` and `customers:listAccessibleCustomers`;
> there are no `mutate` calls in the codebase. Recommendations from our analyses are shown to the
> agency, who applies them manually in Google Ads if they choose.
>
> **Data handling.** The refresh token is stored encrypted and is only used server-side for the
> connected agency. Data is stored in the EU (Ireland) and is only visible to users of that agency
> and the client users it invites. Data is not sold and not used for advertising, and is only shared
> with service providers (hosting, database and processing subprocessors, including a
> text-generation service that writes the analyses) that are needed to provide these features,
> under data-processing agreements. Ctrl PPC staff only view Google user data with the user's
> consent, for security purposes or to comply with the law, and the data is not used to train
> general models. Ctrl PPC's use and transfer of information received from Google APIs to any other
> app will adhere to the Google API Services User Data Policy, including the Limited Use
> requirements. An agency can disconnect at any time on the Settings (Instellingen) page with
> "Ontkoppelen" (Disconnect): the stored token is then deleted from our systems. Users can also
> revoke access at myaccount.google.com/permissions. Synced data is deleted on request.

Let op bij die laatste alinea:

- "only visible to users of that agency": klopt pas als blokkade 1 is opgelost (nu kan elke
  ingelogde gebruiker via `action=customers` de accountlijst van het platform-MCC opvragen).
- "the stored token is deleted": klopt (kluis). Zeg niet "access is revoked" zolang er geen
  revoke-aanroep is, en niet "Ctrl PPC stops reading" zolang de terugval op het platformtoken er is.
- "stored in the EU (Ireland)": Supabase staat in Ierland. `vercel.json` zet geen `regions` en geen
  route zet `preferredRegion`; controleer in het Vercel-dashboard dat de functies in Dublin (dub1)
  draaien. Verwerking door dienstverleners buiten de EU niet ontkennen; het privacybeleid noemt die.

---

## Deel B: voor de eigenaar (Nederlands)

### Draaiboek demovideo

Upload als YouTube-video met zichtbaarheid **Niet vermeld**. Engels als taal van het Google-scherm,
geen geluid nodig; eventueel korte Engelse tekstregels in beeld. Neem het hele scherm op, inclusief
de adresbalk. Duur: 2 tot 4 minuten. Neem pas op als blokkade 1 tot en met 5 zijn opgelost (of de
betreffende stappen geschrapt).

Vooraf:

1. Chrome-profiel zonder andere Google-sessies, taal van het Google-account op **English (US)**
   (myaccount.google.com, Personal info, Language). De taal stel je bovendien op het Google-scherm
   zelf in (stap 5/7).
2. In myaccount.google.com, Security, "Third-party apps with account access": een eerdere
   toegang van Ctrl PPC verwijderen. Niet strikt nodig (door `prompt=consent` komt het
   toestemmingsscherm toch elke keer), wel onschuldig.
3. Een Google-account met toegang tot een **echt (klein) Google Ads-account**, onder een developer
   token met minstens **Basic access**. Een testaccount heeft geen prestatiedata, en een developer
   token met alleen testtoegang leest geen echte accounts.
4. Inloggen op https://www.ctrlppc.com (met www, zie redirect-URI in de checklist) met een gebruiker
   die de koppeling mag beheren (rol met `connection:manage`, admin van het bureau).
5. Op `/settings` staan zolang er niets gekoppeld is de demobanner ("Dashboard draait op demo data,
   Configureer de API keys in .env.local", `page.tsx` r.752) en de inklapbare sectie "Alternatief:
   handmatig via .env.local" (OAuth Playground, `GOOGLE_ADS_REFRESH_TOKEN`). Die horen niet in de
   video: verberg beide voor productiegebruikers, of laat de sectie in elk geval dicht.

Opname, per klik:

1. **Startpagina.** Open `https://www.ctrlppc.com`. Laat zien dat de homepage de app en zijn doel
   noemt en geen inlogpagina is, en laat de link naar het privacybeleid onderaan zien (zie
   checklist: die link moet er dan zijn).
2. **Inloggen** in de app; je komt op **Vandaag**.
3. **Instellingen.** Ga naar `https://www.ctrlppc.com/settings`. Scrol naar de kaart
   **Google Ads** en klik op de **i** naast Google Ads: de omschrijving staat achter dat icoon.
4. Klik **"Verbinden met Google Ads"**.
5. **Google-inlogscherm.** Zet de taal **linksonder** op het scherm op **English** (eis uit
   13464321). Pauzeer 3 seconden en zoom in op de adresbalk: daarin moet
   `client_id=<jullie client-id>.apps.googleusercontent.com` leesbaar zijn. Klik zo nodig in de
   adresbalk en scrol door de URL tot de `client_id` en `scope=https://www.googleapis.com/auth/adwords`
   in beeld staan. Laat ook de app-naam **Ctrl PPC** zien ("to continue to Ctrl PPC"; beloof de
   tekst niet letterlijk).
6. Kies het Google-account.
7. **Waarschuwing "Google hasn't verified this app".** Zolang de scope niet geverifieerd is,
   verschijnt dit scherm. Laat het in beeld, klik **"Advanced"** en dan **"Go to ctrlppc.com
   (unsafe)"**.
8. **Toestemmingsscherm (Engels).** Controleer linksonder dat de taal op English staat. Laat in
   beeld: de app-naam **Ctrl PPC**, het domein, en de regel voor Google Ads (citeer die niet
   letterlijk in tekstregels: Google kan de tekst wijzigen). Klik op het info-icoon als die er is.
   Pauzeer 3 seconden.
9. Klik **Continue / Allow**.
10. **Terug in de app.** Je komt op `/settings?oauth_success=google_ads` met de groene melding
    **"Google Ads is verbonden."** Laat de adresbalk zien.
11. **Alleen als blokkade 1 is opgelost:** klik op de Google Ads-kaart **"Verbinding testen"**.
    Laat de melding met het aantal gevonden accounts zien: dit is `listAccessibleCustomers` met het
    token van deze koppeling. Laat de klant-id zien en houd hem in beeld bij stap 12. Is blokkade 1
    niet opgelost: deze stap schrappen.
12. **Hoe de data gebruikt wordt** (alleen als blokkade 2 en 3 zijn opgelost, anders toont dit
    data uit de env-koppeling of de demo-seed en niet van dit account). Ga naar **Portfolio**
    (`/portfolio`): de klanten met hun kosten en conversies. Open de klant van dit account
    (`/client/<id>`) en laat zien dat de klant-id gelijk is aan het account uit stap 11. Laat de
    tabbladen **Overzicht**, **Campagnes** en **Prognose** zien: kosten, klikken en conversies uit
    Google Ads. Toon één analyse onder **Analyseren** of **Bevindingen** met de tekstregel
    "Recommendations are shown to the agency; Ctrl PPC never changes anything in Google Ads."
13. **Read-only aantonen.** Laat in Google Ads zelf (ads.google.com) de **Change history** zien:
    leeg voor de periode. Liefst echt, niet alleen een tekstregel.
14. **Intrekken.** Terug naar `/settings`, kaart Google Ads, **"Ontkoppelen"** (Disconnect). Open
    daarna myaccount.google.com/permissions en laat Ctrl PPC daar zien (en verwijder hem daar, zolang
    de app zelf het token niet bij Google intrekt).

Geen andere Google-scopes in beeld: koppel tijdens de opname NIET Google Analytics 4 of Google
Search Console (en zie blokkade 5: die knoppen horen in productie weg te zijn).

Geen echte klantnamen of bedragen van derden in beeld; gebruik een eigen klein account. De
demo-klant is geen vervanging: Google wil zien wat er met de data van déze koppeling gebeurt.

### Checklist vóór indienen

- [x] **App in production.** Publishing status "In production" (staat al zo, bevestigd door de
      eigenaar).
- [x] **Domein geverifieerd.** `ctrlppc.com` als domein-property in Google Search Console, met
      hetzelfde Google-account dat eigenaar is van het Cloud-project (bevestigd door de eigenaar).
      In Branding staat `ctrlppc.com` onder Authorized domains.
- [ ] **Blokkade 1 tot en met 5** hierboven opgelost, of de bijbehorende tekst en videostappen
      geschrapt.
- [ ] **GA4- en Search Console-knoppen** in productie verborgen (vlag) of meegenomen in de aanvraag
      (blokkade 5).
- [ ] **Developer token heeft Basic access** (`docs/platformtoegang.md` noemt dat al als stap).
- [ ] **100-gebruikerslimiet.** Zonder verificatie kunnen hooguit 100 nieuwe gebruikers de
      gevoelige scope toestaan. Die limiet geldt over de hele levensduur van het project en is niet
      te resetten (13463817): wees zuinig met testkoppelingen.
- [ ] **Privacybeleid live op `https://www.ctrlppc.com/privacy`.** Die pagina bestaat nog NIET
      (geen `app/(marketing)/privacy`). De tekst ligt in `docs/juridisch/privacy-statement.md`, maar
      moet eerst nog:
  - r.73 herschrijven: daar staat dat Google Ads-toegang loopt via "één technische koppeling op
    accountniveau van Ctrl PPC (een manageraccount), niet via een los token per Opdrachtgever". Dat
    spreekt de aangevraagde OAuth-flow tegen; een reviewer leest het beleid naast de video.
  - de Limited Use-zin letterlijk opnemen (komt er nu niet in voor): "Ctrl PPC's use and transfer
    of information received from Google APIs to any other app will adhere to the Google API
    Services User Data Policy, including the Limited Use requirements."
  - een eigen paragraaf **"Google user data"** (Google leest brede formuleringen als van toepassing
    op gevoelige data): welke velden (accountnamen en -id's, campagne-, advertentiegroep- en
    zoekwoordprestaties, zoektermen, conversieacties); waarvoor; dat er niets geschreven wordt;
    opslag in de EU; versleutelde tokens; bewaartermijnen (zoektermen twee maanden staat er al, de
    rest ontbreekt); wat er bij ontkoppelen met al gesynchroniseerde data gebeurt; hoe je
    verwijdering aanvraagt; dat doorgeven alleen gebeurt aan dienstverleners die nodig zijn voor de
    functies (niet verkopen, niet voor advertenties); dat medewerkers Google-data alleen inzien met
    toestemming van de gebruiker, voor beveiliging of wettelijke plicht; en dat de data niet
    gebruikt wordt om algemene modellen te trainen (zonder dat laatste eist Google volgens 13464321
    een toestemmingsflow in de video).
  - als ontkoppelen het token niet bij Google intrekt en de sync terugvalt op het platformtoken
    (blokkade 4): dat eerlijk beschrijven, of eerst in de code oplossen.
  - placeholders invullen: [HANDELSNAAM], [VESTIGINGSPLAATS], [KVK-NUMMER], [E-MAILADRES],
    [E-MAILADRES PRIVACY/CONTACT], [REGIO BEVESTIGEN] / [REGIO/SCC'S BEVESTIGEN] en het slotblok.
  - een Engelse versie (of Engelse tekst naast de Nederlandse): de reviewer moet de passage over
    Google-data kunnen lezen.
  - §5 noemt nu modelaanbieders bij naam. Of dat live mag, is een besluit van de eigenaar; de
    aanvraag zelf noemt ze niet.
- [ ] **`/privacy` en `/terms` zonder login bereikbaar.** `isPublicPath` in `lib/auth/roles.ts`
      laat alleen `/`, `/login`, `/auth/*`, `/pricing`, `/faq`, `/how-it-works`, `/vs`, `/demo`,
      `/blog*` en een paar API-paden door; een nieuwe pagina gaat anders naar `/login` en Google kan
      hem niet lezen. Toevoegen, met een test in `lib/auth/__auth_roles_test.ts`.
- [ ] **Limited Use-zin ook op de homepage of in de FAQ** (13463817 noemt dat als geldige plek).
- [ ] **Link naar het privacybeleid op de homepage.** De voettekst in
      `app/(marketing)/layout.tsx` heeft nu alleen How It Works, Pricing, Compare, FAQ, Blog, Demo:
      voeg "Privacy" toe (en "Terms", de voorwaarden staan in `docs/juridisch/algemene-voorwaarden.md`).
      De link moet **exact dezelfde URL** zijn als de privacy policy-link in Branding (13464321).
- [ ] **Branding ingevuld en geverifieerd.** App-naam **Ctrl PPC** (gelijk aan de site), logo,
      support-e-mail, homepage `https://www.ctrlppc.com`, privacy policy-link
      `https://www.ctrlppc.com/privacy`, terms-link. Brand verification afgerond (groen in
      Verification Center) vóór de scope-aanvraag.
- [ ] **Support-e-mail ingevuld en gelezen.** Google stelt zijn vragen per e-mail; een onbeantwoorde
      vraag stopt de review.
- [ ] **Homepage noemt de app en zijn doel** en is zonder inloggen te bekijken (`/`).
- [ ] **Scopes op het toestemmingsscherm:** alleen `.../auth/adwords` (plus de niet-gevoelige
      basis-scopes als die er staan). Analytics en Search Console eruit tot later.
- [ ] **Redirect-URI** in de OAuth-client. De code bouwt hem uit de `origin` van het verzoek
      (`redirectUriFor`), dus www en apex geven elk een andere URI. Registreer beide
      (`https://www.ctrlppc.com/api/oauth/google_ads/callback` en
      `https://ctrlppc.com/api/oauth/google_ads/callback`), of stuur apex door naar www vóór de
      OAuth-start. Neem op via `https://www.ctrlppc.com`, anders volgt `redirect_uri_mismatch`.
- [ ] **EU-opslag bevestigd:** Supabase-regio Ierland, en in het Vercel-dashboard de functieregio
      Dublin (dub1); `vercel.json` zet er geen.
- [ ] **Video** staat op YouTube als Niet vermeld; link werkt in een privévenster.
- [ ] **Teksten uit Deel A** geplakt; geen modelnamen of AI-aanbieders genoemd.
