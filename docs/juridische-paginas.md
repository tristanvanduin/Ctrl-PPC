# /privacy, /privacy/en en /voorwaarden op de marketingsite

> **Open punt voor de eigenaar:** het privacybeleid (NL en EN) is versie 1.0, 8 december 2026, en **niet door
> een jurist gecontroleerd**. Dat staat bewust niet op de pagina. De overige open punten staan hieronder en in
> `OPEN_VRAGEN` (`lib/juridisch/documenten.ts`); het statusscript noemt ze.

Gebouwd op 8 december 2026 (eerste ronde: de vangrails; tweede ronde, deze tekst: de herschrijving tot een
publiceerbaar privacybeleid voor de Google-verificatie). Code: `lib/juridisch/` (gegevens, invullen, lezen),
`components/marketing/juridisch-document.tsx` en `juridische-links.tsx`, `app/(marketing)/privacy/page.tsx`,
`privacy/en/page.tsx` en `voorwaarden/page.tsx`. Test: `lib/juridisch/__juridisch_test.ts` (plus
`lib/auth/__auth_roles_test.ts` voor de publieke paden). Stand: `tsx --tsconfig ./tsconfig.json scripts/juridisch-status.ts`.

Stand met de gegevens in de repo: **/privacy en /privacy/en PUBLICEERBAAR, NIET INDIENBAAR BIJ GOOGLE**,
/voorwaarden NIET (geen onderneming, dus geen KvK en btw; zie "Gegevens").

Publiceren op de site en indienen bij Google zijn twee stappen. De tekst moet eerlijk zeggen wat de code doet, en
vandaag doet de code drie dingen die buiten Limited Use vallen of daar dicht tegenaan liggen (God Mode met
klantnamen en cijfers, de accountlijst-route zonder bureaucontrole, de homepage-teller en benchmarks). Zolang die
passages in de tekst staan, zegt `scripts/juridisch-status.ts` "PUBLICEERBAAR, NIET INDIENBAAR BIJ GOOGLE" en noemt
hij ze onder "HOUDEN HET INDIENEN BIJ GOOGLE TEGEN" (`houdtTegen: "indienen"` in `OPEN_VRAGEN`,
`indienbaarBijGoogle`). Daarnaast staat er een controle die **vóór de merge** afgevinkt moet zijn: `LLM_BASE_URL`
in Vercel Production en Preview (`houdtTegen: "merge"`, open vraag 7).

## Waarom

Google eist voor het OAuth-inlogscherm (Google Ads-koppeling, gevoelige scope `adwords`) een openbare
privacybeleid-URL op het eigen domein, een link ernaar vanaf de homepage (exact dezelfde URL als in Google Auth
Platform, **Branding**, "Privacy policy link"), en in het beleid een sectie over Google-gebruikersgegevens met
de letterlijke Limited Use-zin (bron: `docs/google-verificatie-aanvraag.md`, op de branch
`claude/sop-kanaal-analyse-9na6v3`; checklist "Privacybeleid live" en Deel A).

URL's: `/privacy` (Nederlands, gaat juridisch voor) en `/privacy/en` (Engels, voor de reviewer).
`/privacybeleid` stuurt naar `/privacy` (308). Beide staan in de footer van elke websitepagina ("Privacy" naar
`/privacy/en`, "Privacy (NL)" naar `/privacy`), dus elke keuze van Branding-URL staat op de homepage.
Aanbevolen Branding-URL: `https://www.ctrlppc.com/privacy/en` (open vraag hieronder).

## Hoe het werkt

- **De tekst** staat alleen in `docs/juridisch/privacy-statement.md` (NL), `docs/juridisch/privacy-statement.en.md`
  (EN) en `docs/juridisch/algemene-voorwaarden.md`. Wijzigen gebeurt daar, in BEIDE privacybronnen tegelijk.
  De `.html`-exporten ernaast zijn verouderd en worden niet gebruikt.
- **Plaatshouders** in de privacy (NL en EN dezelfde set, 16 voorkomens per bron): `[VERSIENUMMER]`, `[DATUM]`
  (nl "8 december 2026", en "8 December 2026"), `[AFZENDER]`, `[VESTIGINGSADRES]`, `[KVK-VERMELDING]` (leeg
  bij een natuurlijk persoon, anders ", KvK-nummer ..." / ", Dutch Chamber of Commerce (KvK) number ..."),
  `[E-MAILADRES]`, `[SUPABASE-REGIO]` (constante per taal) en `[VERCEL-REGIO]`.
- **Plaatshouder** (de definitie) = na het weghalen van markdownlinks elke `[`, `]`, `{`, `}`, `(…)`, `(...)`, en
  de woorden PLACEHOLDER, TODO, XXX, BEVESTIGEN, AANVULLEN in hoofdletters; HTML-tekenverwijzingen eerst
  gedecodeerd. Streng met opzet: een gemiste plaatshouder staat live bij Google.
- **Publiceerbaar (privacy, per taal)** = bron leesbaar, nul plaatshouders na invullen, geen ongeldige waarde,
  geen link naar een onbekende `.md`, niet **zichtbaar onaf** (`ONAF_PATRONEN`: "te bevestigen", "nog in te
  vullen", "nader te bepalen", "to be confirmed/determined", "TBD", "TBC"), en de **Limited Use-zin** staat er
  letterlijk in (`LIMITED_USE_ZIN`, rechte apostrof, gezocht zonder linkopmaak en met samengevoegde witruimte)
  met de link naar `USER_DATA_POLICY_URL`. **NL en EN zijn gekoppeld**: ze linken naar elkaar, dus beide
  publiceerbaar of geen van beide (`leesPrivacyStatement`, `leesPrivacyStatementEn`; de reden noemt de andere
  taal).
- **Geen slotnotitie meer bij de privacy**, en geen `openPuntenBevestigd`, `cookiesoorten` of `cookieIntrekken`:
  de hercontrole die de notitie vroeg is deze herschrijving, en de bewaking zit nu in de toetsen van groep G.
  De voorwaarden houden hun slotnotitie en `openPuntenBevestigd`.
- **Publiceerbaar (voorwaarden)** = zoals voorheen, plus: de privacy is publiceerbaar (artikel 10), niet
  eenmanszaak met "statutair gevestigd", en niet rechtsvorm "natuurlijk persoon".
- **Niet publiceerbaar** = `notFound()` in `JuridischePagina` (404 met noindex), geen footerlink, niet in de
  sitemap. Elke leesfout telt als niet publiceerbaar, nooit als crash.
- `isPublicPath` laat `/privacy`, `/privacy/en` (exact), `/privacybeleid`, `/voorwaarden` en `/sitemap.xml` zonder
  sessie door. `robots.ts` (prefix `/privacy`) en de tracing-glob (`./docs/juridisch/*.md`) dekken de EN-versie al.
- De pagina's zijn `force-static`; `<article lang>` volgt de taal, het tabelkader heeft een label in die taal;
  metadata met `alternates.languages` `{ nl: "/privacy", en: "/privacy/en" }` op beide.
- `statusTekst()` in `documenten.ts` maakt de tekst van het statusscript (te toetsen; geen aparte module).

## Gegevens

`lib/juridisch/bedrijfsgegevens.ts`, ingevuld op 8 december 2026 met wat de eigenaar gaf (akkoord met publicatie
van adres en e-mail): handelsnaam "Ctrl PPC", rechtsvorm **"natuurlijk persoon"**, `natuurlijkPersoon`
"Tristan van Duin", geen KvK, vestigingsadres "Waddenstraat 711, Haarlem" (zonder postcode, zo opgegeven),
`info@ctrlppc.com`, versie 1.0, datum 2026-12-08, Vercel-regio "EU: Dublin (dub1)". Supabase: EU, AWS eu-west-1
(Ierland), als constante.

Op de pagina: "Ctrl PPC, een initiatief van Tristan van Duin (Waddenstraat 711, Haarlem; hierna ...)". Een
natuurlijk persoon zonder onderneming heeft geen KvK-nummer: een ingevuld nummer bij die rechtsvorm is
**ongeldig** (wijst op een vergeten rechtsvormwissel). Een lege rechtsvorm blijft "niet ingevuld" en houdt
publicatie tegen; hij betekent nooit "natuurlijk persoon". De algemene voorwaarden vragen een ingeschreven
onderneming: /voorwaarden blijft dicht tot er een rechtsvorm met KvK en btw is.

## De tekst tegen de code

Elke bewering hieronder is op 8 december 2026 in de code nagegaan; de kolom "toets" laat
`lib/juridisch/__juridisch_test.ts` falen als de code verandert. Regel: wie een cookie, browseropslag, een tracker,
een databron, een Google Ads-resource, een AI-aanbieder, een zoektermtabel of een schrijfpad naar een
advertentieplatform toevoegt, laat de test falen en past eerst paragraaf 2.3, 4, 6, 7 of 10 in BEIDE talen aan.

| Bewering (paragraaf) | Waar de code het waarmaakt | Toets |
|---|---|---|
| Toegangscontrole staat altijd aan (8) | `lib/auth/afdwingen.ts` `afdwingStand` | G3 |
| Microsoft Advertising is een bron (1, 2.2, 3) | `lib/microsoft/sync.ts` | G6 |
| Merchant Center via een eigen koppeling van Ctrl PPC (2.2, 3, 4) | `app/api/sync/merchant/route.ts` (`credentialsUitOmgeving`) | G6 |
| Scope `adwords`; GA4 en Search Console alleen lezen (4) | `lib/tenancy/oauth-providers.ts` | G5 |
| Alleen lezen (2.2, 4) | `lib/api/google-ads.ts`: alleen `googleAds:searchStream` en `customers:listAccessibleCustomers`; geen `:mutate` | G2 |
| Welke Google Ads-gegevens, incl. plaatsingen, assets, gedeelde uitsluitingslijsten, PMax-zoektermcategorieën, wijzigingsgeschiedenis 14 dagen (4) | de `FROM`-resources in `google-ads.ts` (vaste lijst) | G12 |
| Koppelen en ontkoppelen door Admin en IT (`connection:manage`), knoppen "Verbinden met Google Ads" en "Ontkoppelen" (4) | `components/settings/koppeling-kaart.tsx`, `lib/auth/roles.ts` | G8, G13 |
| Ontkoppelen wist het token direct; geen intrekking bij Google beloofd (4) | `trekKoppelingIn` (`rpc("wis_oauth_geheim")`); geen revoke in de code | G8 |
| AI via OpenRouter met `data_collection: deny`, `zdr: true`; e-mail en geheimen gemaskeerd (2.3) | `lib/analysis/llm-privacy.ts`, `lib/security/sanitize-llm-payload.ts`, `openrouter-client.ts` | G4 |
| Gebruiksstatistiek AI zonder prompttekst (7) | `buildUsageRow` | G10 |
| Benchmarks alleen boven een drempel (2.4) | `lib/benchmark/cel.ts` | G11 |
| Zoektermrapporten automatisch tot twee maanden; de rest (zoektermanalyses, voorstellen, PMax-categorieën, Microsoft, Search Console) valt onder "overige" (4, 7) | `scripts/migrations/077_zoekterm_retentie.sql` (drie tabellen), `orchestrator.ts` | G7 (elke tabel met zoektermen staat in 077 of als uitzondering in de tekst) |
| Adviesgeschiedenis append-only, verwijdering pas bij einde overeenkomst (4, 7) | migraties 091 en 093 | G14 |
| Database EU, back-ups bij GitHub in de VS, 35 dagen; GitHub verwerkt de gegevens (sleutel als repo-secret) (4, 6, 7) | `.github/workflows/backup.yml` | G9, G14 |
| Platformbeheerders zien alle bureaus, ook een intern overzicht met klantnamen (4, 8) | `lib/auth/scope.ts` (ALL_CLIENTS alleen bij `isPlatform`), `app/api/platform/god-mode/route.ts` | G13 |
| "Bestemd voor" (niet "alleen zichtbaar voor") het bureau (4) | `app/api/google-ads/route.ts` (customers zonder bureaucontrole) | G13 |
| Website zonder cookies, trackers en iframes; lettertypen zelf gehost (2.5, 10) | geen trackerpakket; niets in `app/(marketing)`, `components/marketing` | G1 |
| Platform: cookies sessie, OAuth-state (10 min), drie voorkeuren (1 jaar); browseropslag met voorkeuren en een kopie van accountlijst, klantinstellingen, taken (10) | `middleware.ts`, OAuth-start, `lib/use-weergave.ts`, `lib/period/period-context.tsx`, `client-dashboard.tsx`; `setItem` in een vaste lijst van 15 bestanden | G1 |
| Limited Use-zin letterlijk, met link, in beide talen (4) | `LIMITED_USE_ZIN`, `USER_DATA_POLICY_URL` | T35 |
| NL en EN gelijk van opbouw | koppen, tabellen, lijsten, links | T38 |

Wat de toetsen NIET zien: of `LLM_BASE_URL` in Vercel Production en Preview op OpenRouter staat (zonder faalt elke
analyse op Vercel dicht, `directeTerugvalGeweigerd`; controle VÓÓR de merge, open vraag 7), welke scope het
platformtoken heeft, de bewaartermijn van logs bij Vercel en Supabase, en of de verwerkersvoorwaarden zijn
aanvaard. Die staan als open vraag hieronder.

## Open vragen voor de eigenaar

Ook in `OPEN_VRAGEN` (`lib/juridisch/documenten.ts`). Geen ervan houdt publicatie op de site tegen; punten 2, 3
en 4 houden het **indienen bij Google** tegen en punt 7 de **merge** (het statusscript zet ze apart en hardop).

1. **Jurist**: versie 1.0 (NL en EN) is niet door een jurist gecontroleerd. Daarbij: past een afzender zonder
   onderneming (natuurlijk persoon, geen KvK) bij de facturatie, de AWR-bewaarplicht en de
   verwerkersovereenkomst die de tekst noemt, of komt er een inschrijving (dan rechtsvorm eenmanszaak en KvK)?
2. **God Mode en Limited Use** (HOUDT HET INDIENEN BIJ GOOGLE TEGEN): de tekst zegt nu wat de code doet:
   platformbeheerders zien in God Mode per klant naam, kosten, conversies, conversiewaarde en ROAS (alle kanalen,
   dus ook Google Ads), niet geanonimiseerd en zonder aanleiding. Dat valt buiten de vier gevallen waarin Limited
   Use lezen door mensen toestaat. Anonimiseren of Google Ads eruit (code); daarna de passage in beide talen
   terugbrengen tot de vier gevallen.
3. **Accountlijst-route** (HOUDT HET INDIENEN TEGEN) (blokkade 1 in `docs/google-verificatie-aanvraag.md`): `GET /api/google-ads?action=customers`
   heeft geen bureaucontrole. Afschermen vóór indienen; daarna mag "bestemd voor" sterker.
4. **Homepage-teller en benchmarks en Limited Use** (HOUDT HET INDIENEN TEGEN tot het besluit): Google Ads-cijfers tellen mee in de
   publieke totalen (zonder minimumaantal) en in de benchmarks die andere bureaus zien (met drempel).
5. **Adviesgeschiedenis**: verwijderen kan alleen met de trigger tijdelijk uit; draaiboek of code.
6. **Doorgifte buiten de EER**: gelden de SCC's/DPF in de voorwaarden van Supabase, Vercel, OpenRouter, Google
   Cloud, AWS en GitHub, en is de verwerkersovereenkomst van OpenRouter aanvaard? De locatie van OpenRouter
   ("buiten de EER, onder meer de Verenigde Staten") komt uit de voorwaarden van OpenRouter Inc., niet uit de repo.
7. **`LLM_BASE_URL` vóór de merge** (HOUDT DE MERGE TEGEN): op Vercel weigert `callOpenRouter` sinds deze ronde elke
   aanroep buiten OpenRouter (`directeTerugvalGeweigerd`; `lib/analysis/__llm_privacy_test.ts` sectie 6). Dat maakt
   §2.3 "bij elke aanroep" waar, maar waar `LLM_BASE_URL` in Production of Preview niet op
   `https://openrouter.ai/api/v1` staat, falen alle analyses, de zoektermbeoordeling en de chat, die vroeger via de
   directe terugval werkten. Controleren vóór de merge met `vercel env ls` (of het dashboard), niet aannemen;
   afvinken = de vraag uit `OPEN_VRAGEN` halen.
8. **Merchant Center**: met welke scope is `GOOGLE_ADS_REFRESH_TOKEN` uitgegeven, en valt Merchant onder de aanvraag?
9. **Logs**: de bewaartermijn bij Vercel en Supabase uit de dashboards halen.
10. **Google-verificatie**: de Branding-URL moet exact een footerlink zijn (aanbevolen `https://www.ctrlppc.com/privacy/en`);
    de Limited Use-zin op de homepage of in de FAQ is een aparte, nog open stap. De checklist in
    `docs/google-verificatie-aanvraag.md` (andere branch, r. 265-303) noemt nog `/privacy` als niet-bestaande
    pagina: na het samenvoegen bijwerken (Branding-URL `/privacy/en`; pagina live, publiek, Limited Use-zin en
    footerlink afvinken), en punt 2 hierboven als voorwaarde voor het indienen opnemen.
11. `vercel.json` zet geen `regions` (Dublin staat alleen in het dashboard); het adres is zonder postcode opgegeven.
12. Voorwaarden: "statutair gevestigd" en het maximumbedrag (zoals in de eerste ronde).

## Besloten in deze ronde

- **Zichtbaar onaf houdt elke privacytekst tegen, permanent** (`ONAF_PATRONEN`, fail closed), in beide talen.
  Het open besluit van de eerste ronde ("blokkeert te bevestigen") vervalt daarmee; `blokkeert` en `patroon`
  bestaan niet meer.
- **De Limited Use-zin is een publicatie-eis**: zonder de zin letterlijk en met link gaat geen van beide pagina's live.
- **NL en EN gekoppeld**, route `/privacy/en` (geen `/en/privacy`, geen extra redirect).
- **Natuurlijk persoon is een expliciete rechtsvorm**, niet `""`.
- **Geen modelnamen en geen open-modelaanbieders bij naam**; wel Google Cloud (Vertex AI) en AWS (Bedrock) uit
  `lib/analysis/model-registratie.ts`. Het beslismodel staat er niet in: het draait standaard nergens.
- **Back-ups: alleen "van de database"**: storage gaat alleen mee als de secrets er zijn, en dat is vanuit de repo
  niet te zien.

## Afwijkingen van de bouwspec, met reden

Eerste ronde (blijft): plaatshouders en waarden strenger dan de spec; T13 op segmenten; `outputFileTracingIncludes`
met `/*`; extra veld `ontbrekend`; T17 met een lege `vercelRegio`; eenmanszaak + "statutair gevestigd" niet publiceerbaar.

Tweede ronde (spec `spec-privacy-tekst.md`, 8 december 2026; de teksten in de spec heetten "letterlijk over te
nemen", maar twee critici vonden beweringen die de code niet waarmaakt; die zijn in BEIDE talen aangepast):

- **Zoektermen** (§4, §7): niet "maximaal twee maanden" voor alle zoektermen. 077 snoeit drie tabellen;
  `search_term_analysis`, `ads_pmax_search_categories`, `microsoft_search_terms_monthly` en voorstellen
  (`sprint_hypotheses`) niet, en na het laatste synchroniseren blijven de laatste twee maanden staan. G7 eist nu
  dat elke tabel met zoektermen in 077 of in de tekst als uitzondering staat.
- **Wie ziet de data** (§4, §8): platformbeheerders hebben toegang tot alle bureaus (ALL_CLIENTS) en God Mode
  toont klantnamen. De tekst zegt dat; "alleen zichtbaar voor" werd "bestemd voor" (de accountlijst-route heeft
  geen bureaucontrole). Beide als open vraag; G13.
- **Back-ups** (§4, §6): niet "alleen Ctrl PPC heeft de sleutel" en niet "voor GitHub niet leesbaar": de
  private sleutel staat als repo-secret en de dump en de herstelproef draaien op GitHub-runners. §4 zegt nu
  "database in de EU; back-ups bij GitHub in de VS". G9 en G14. De wijziging "sleutel niet bij GitHub" aan
  `docs/subverwerkers.md` uit de spec is daarom NIET gedaan; de GitHub-rij zegt wat de workflow doet.
- **OpenRouter-locatie**: "Buiten de EER, onder meer de Verenigde Staten" in plaats van "Verenigde Staten" (niet uit
  de repo te bepalen).
- **Verwijderen** (§4, §7): uitzondering voor de adviesgeschiedenis (append-only), verwijderd bij het einde van de
  overeenkomst; "bevat geen persoonsgegevens" geschrapt (vrije tekst). Open vraag 5.
- **Wat Google Ads levert** (§4): plaatsingen, assets met hun adressen, gedeelde uitsluitingslijsten,
  PMax-zoektermcategorieën erbij; Search Console-zoekopdrachten erbij. G12 legt de `FROM`-lijst vast.
- **§2.3**: chatvragen en eerdere chatberichten en de wijzigingsgeschiedenis erbij. **§7**: regels voor
  gebruikersaccounts, chat, notities, taken, bestanden en logs.
- **Rollen**: "een gebruiker van het bureau met het recht om koppelingen te beheren (de rollen Admin en IT)";
  §8 "admin, marketeer, IT en meekijker" (de rollen in `lib/auth/roles.ts`).
- **Merchant Center**: "met een eigen koppeling van Ctrl PPC (niet via de koppeling van het bureau)", plus open vraag.
- **§10**: "Cookies en lokale opslag"; de browseropslag bevat ook een kopie van de accountlijst, klantinstellingen
  en taken, niet alleen weergavevoorkeuren. G1 legt de `setItem`-bestanden vast, en zoekt cookieschrijvers ook als
  `cookieStore.set(` en `(await cookies()).set(`.
- **Intrekken alleen bij Google**: zin erbij dat het token dan niet meer werkt en bij ontkoppelen of op verzoek weg gaat
  (`markeerKoppelingFout` laat het geheim staan).
- **T35** zoekt de zin met een eigen normalisatie (tags weg zonder spatie); de bestaande `tekst()` maakt van
  "Policy</a>, including" "Policy , including".
- **G2**: "geen ander niet-testbestand" (de kettingtest noemt de host ook).
- **OPEN_VRAGEN** bevat meer dan de spec (God Mode, accountlijst-route, adviesgeschiedenis, LLM_BASE_URL, Merchant,
  logs, benchmarks naast de homepage-teller, de natuurlijk-persoonvraag aan de jurist, Branding-URL en homepage-zin).
  De spec-vraag over Supabase/Vercel-regio's en de link vanuit de app zijn opgelost (EU en Dublin; §11 zegt "elke
  pagina van de website, ook de inlogpagina").

## Alleen met een server, browser of Vercel te bewijzen (niet gedaan)

1. `npx next build` (zonder draaiende server): `/privacy` en `/privacy/en` statisch (○).
2. `O1_AUTH_ENFORCED=false npx next start -p 3190`: `/privacy` en `/privacy/en` 200; `/voorwaarden` 404 met noindex;
   `/privacybeleid` 308; `/sitemap.xml` met `/privacy` en `/privacy/en`, zonder `/voorwaarden`; footer op `/`,
   `/pricing`, `/vs` en `/login` met "Privacy" en "Privacy (NL)", zonder "Terms".
3. Met de toegangscontrole AAN en zonder sessie: `/privacy`, `/privacy/en`, `/sitemap.xml` nooit 307 naar `/login`.
4. 390 px: `ALLEEN=privacy node scripts/rookproef.mjs` (de rookproef kent beide pagina's nu, met `article[lang=nl|en]`).
5. In de browser: Limited Use-zin zichtbaar met werkende link; de taalwissellinks werken; `<link rel="alternate" hreflang>`
   en canonical in de `<head>`.
6. VÓÓR de merge: `LLM_BASE_URL` in Vercel Production en Preview op OpenRouter (open vraag 7; anders falen de
   analyses dicht). Op Vercel na de merge: beide 200 (bewijst dat beide `.md`'s in de functie zitten); functieregio
   Dublin (dub1). De gekozen URL pas in Google Auth Platform, Branding, als het statusscript niet meer "NIET
   INDIENBAAR BIJ GOOGLE" zegt.
