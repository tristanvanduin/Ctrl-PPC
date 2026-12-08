# Google OAuth-verificatie: scope `adwords`

Aanvraag in Google Auth Platform, Verification Center, voor het Cloud-project van Ctrl PPC
(ctrlppc.com). Vraag NU alleen `https://www.googleapis.com/auth/adwords` aan. Google Analytics
(`analytics.readonly`) en Search Console (`webmasters.readonly`) gebruiken dezelfde client
(`lib/tenancy/oauth-providers.ts`), maar staan niet in deze aanvraag: zet ze niet bij de scopes
van het toestemmingsscherm tot ze apart worden aangevraagd.

Basis in de code:

- Koppelen start op `/settings` (pagina "Instellingen"), kaart "Google Ads", knop
  "Verbinden met Google Ads" (`components/settings/koppeling-kaart.tsx`).
- De knop gaat naar `/api/oauth/google_ads/start`, die doorstuurt naar
  `https://accounts.google.com/o/oauth2/v2/auth` met `client_id`, `scope=.../auth/adwords`,
  `access_type=offline` en `prompt=consent`.
- Google stuurt terug naar `/api/oauth/google_ads/callback`; die bewaart het refresh token bij het
  bureau en stuurt naar `/settings?oauth_success=google_ads` (groene melding "Google Ads is verbonden.").
- Daarna op dezelfde kaart "Verbinding testen": roept `/api/google-ads?action=customers` aan
  (`listAccessibleCustomers`, of de klantaccounts onder het MCC) en meldt
  "Verbonden! N account(s) gevonden en beschikbaar als klanten."
- Alleen lezen: `googleAds:searchStream` en `customers:listAccessibleCustomers` in
  `lib/api/google-ads.ts`, geen `:mutate` (`docs/platformtoegang.md`, "Schrijft de code").

---

## Deel A: teksten voor het formulier (Engels, plakken)

### App description

> Ctrl PPC is a reporting and analysis platform for PPC agencies. An agency signs in with its own
> Google account and connects the Google Ads manager (MCC) or advertiser accounts it already
> manages. Ctrl PPC then reads campaign performance data (spend, clicks, conversions, conversion
> value, search terms) for those accounts and turns it into dashboards, forecasts and periodic
> performance analyses for the agency's own clients. Ctrl PPC only reads data; it never creates,
> changes or deletes anything in a Google Ads account. Data is stored in the EU (Ireland) and
> OAuth tokens are stored encrypted.

### Scope justification: `https://www.googleapis.com/auth/adwords`

> **Why we need it.** Ctrl PPC uses the Google Ads API to read the performance data of the Google
> Ads accounts an agency manages. The `adwords` scope is the only OAuth scope the Google Ads API
> accepts; without it no Google Ads API call is possible.
>
> **Which feature uses it.** After the agency clicks "Verbinden met Google Ads" (Connect Google Ads)
> on the Settings page and grants consent, Ctrl PPC:
> 1. lists the accounts the user can access (`customers:listAccessibleCustomers`, or the client
>    accounts under the agency's manager account) so the agency's clients appear in the app;
> 2. runs a daily read-only sync with `googleAds:searchStream` (GAQL queries on campaigns, ad
>    groups, keywords, search terms and conversion actions);
> 3. shows this data in the client dashboard (Overview, Campaigns, Forecast tabs), the portfolio
>    view across all clients, and in periodic written performance analyses for the agency.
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
> connected agency. Data is stored in the EU (Ireland), is only visible to users of that agency, is
> not sold or shared with third parties, and is not used for advertising. An agency can disconnect
> at any time on the Settings page, after which the token is removed.

(De laatste zin klopt met de code: "Ontkoppelen" roept `app/api/oauth/[provider]/disconnect/route.ts`
aan, die het geheim uit de kluis haalt en de koppeling op ingetrokken zet.)

---

## Deel B: voor de eigenaar (Nederlands)

### Draaiboek demovideo

Upload als YouTube-video met zichtbaarheid **Niet vermeld**. Engels als taal van het Google-scherm,
geen geluid nodig; eventueel korte Engelse tekstregels in beeld. Neem het hele scherm op, inclusief
de adresbalk. Duur: 2 tot 4 minuten.

Vooraf:

1. Chrome-profiel zonder andere Google-sessies, taal van het Google-account op **English (US)**
   (myaccount.google.com, Personal info, Language). Of voeg `&hl=en` toe; het makkelijkst is het
   account op Engels.
2. In myaccount.google.com, Security, "Third-party apps with account access": een eerdere
   toegang van Ctrl PPC verwijderen, zodat het toestemmingsscherm volledig verschijnt.
3. Een Google-account dat toegang heeft tot een (test)MCC of advertentieaccount.
4. Inloggen op https://www.ctrlppc.com met een gebruiker die de koppeling mag beheren
   (rol met `connection:manage`, admin van het bureau).

Opname, per klik:

1. **Startpagina.** Open `https://www.ctrlppc.com`. Laat de link naar het privacybeleid onderaan
   zien (zie checklist: die link moet er dan zijn).
2. **Inloggen** in de app; je komt op **Vandaag**.
3. **Instellingen.** Ga naar `https://www.ctrlppc.com/settings`. Scrol naar de kaart
   **Google Ads** ("Campagnedata van het gekoppelde Google Ads-account of MCC.").
4. Klik **"Verbinden met Google Ads"**.
5. **Google-inlogscherm.** Pauzeer hier 3 seconden en zoom in op de adresbalk: daarin moet
   `client_id=<jullie client-id>.apps.googleusercontent.com` leesbaar zijn. Klik zo nodig in de
   adresbalk en scrol door de URL tot de `client_id` en `scope=https://www.googleapis.com/auth/adwords`
   in beeld staan. Laat ook zien dat het scherm **"Sign in to continue to Ctrl PPC"** zegt
   (de app-naam uit de branding).
6. Kies het Google-account.
7. **Toestemmingsscherm (Engels).** Laat in beeld: de app-naam **Ctrl PPC**, het domein, en de
   regel voor de scope ("See, edit, create and delete your Google Ads accounts and data").
   Klik op het info-icoon of "Learn more" als die er is, zodat de scope zichtbaar uitgeklapt staat.
   Pauzeer 3 seconden.
8. Klik **Continue / Allow**.
9. **Terug in de app.** Je komt op `/settings?oauth_success=google_ads` met de groene melding
   **"Google Ads is verbonden."** Laat de adresbalk zien.
10. Klik op de Google Ads-kaart **"Verbinding testen"**. Laat de melding
    **"Verbonden! N account(s) gevonden en beschikbaar als klanten."** zien: dit is
    `listAccessibleCustomers`.
11. **Hoe de data gebruikt wordt.** Ga naar **Portfolio** (`/portfolio`): de klanten met hun
    kosten en conversies. Open een klant (`/client/<id>`) en laat de tabbladen **Overzicht**,
    **Campagnes** en **Prognose** zien: kosten, klikken en conversies uit Google Ads. Toon één
    analyse onder **Analyseren** of **Bevindingen** en zeg (tekst in beeld): "Recommendations are
    shown to the agency; Ctrl PPC never changes anything in Google Ads."
12. **Optioneel, sterk:** laat in Google Ads zelf (ads.google.com) zien dat er niets gewijzigd is
    (Change history leeg voor de periode), of zet alleen de tekstregel "Read-only: no changes are
    made in Google Ads" in beeld.
13. **Intrekken.** Terug naar `/settings`, kaart Google Ads, **"Ontkoppelen"**.

Geen andere Google-scopes in beeld: koppel tijdens de opname NIET Google Analytics 4 of
Google Search Console.

Geen echte klantnamen of bedragen in beeld als het geen testaccount is; gebruik een testaccount of
de demo-klant voor stap 11 alleen als die de Google Ads-data van dat account echt toont (Google
wil zien wat er met de data van deze koppeling gebeurt).

### Checklist vóór indienen

- [ ] **App in production.** Publishing status "In production" (staat al zo).
- [ ] **Domein geverifieerd.** `ctrlppc.com` als domein-property in Google Search Console,
      met hetzelfde Google-account dat eigenaar is van het Cloud-project (gedaan: domein-property).
      In Branding staat `ctrlppc.com` onder Authorized domains.
- [ ] **Privacybeleid live op `https://www.ctrlppc.com/privacy`.** Die pagina bestaat nog NIET in
      de code (geen `app/(marketing)/privacy`). De tekst ligt klaar in
      `docs/juridisch/privacy-statement.md`. Moet erin staan, in gewone taal: welke Google-gebruikers-
      data je leest (Google Ads-prestatiedata), waarvoor (dashboards en analyses voor het eigen
      bureau), dat je niets wijzigt, opslag in de EU (Ierland), versleutelde tokens, niet verkopen
      of delen, hoe je ontkoppelt en verwijdering vraagt, en de zin over de
      **Google API Services User Data Policy, including the Limited Use requirements**.
- [ ] **Link naar het privacybeleid op de homepage.** De voettekst in
      `app/(marketing)/layout.tsx` heeft nu alleen How It Works, Pricing, Compare, FAQ, Blog, Demo:
      voeg "Privacy" toe (en "Terms", de voorwaarden staan in `docs/juridisch/algemene-voorwaarden.md`).
- [ ] **Branding ingevuld en geverifieerd.** App-naam **Ctrl PPC** (gelijk aan de site), logo,
      support-e-mail, homepage `https://www.ctrlppc.com`, privacy policy-link
      `https://www.ctrlppc.com/privacy`, terms-link. Brand verification afgerond (groen in
      Verification Center) vóór de scope-aanvraag.
- [ ] **Homepage noemt de app en zijn doel** en is zonder inloggen te bekijken (`/`).
- [ ] **Scopes op het toestemmingsscherm:** alleen `.../auth/adwords` (plus de niet-gevoelige
      basis-scopes als die er staan). Analytics en Search Console eruit tot later.
- [ ] **Redirect-URI** in de OAuth-client: `https://www.ctrlppc.com/api/oauth/google_ads/callback`
      (zelfde host als waar je opneemt).
- [ ] **Video** staat op YouTube als Niet vermeld; link werkt in een privévenster.
- [ ] **Teksten uit Deel A** geplakt; geen modelnamen of AI-aanbieders genoemd.
