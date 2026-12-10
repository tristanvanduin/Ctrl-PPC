# /privacy, /privacy/en, /voorwaarden en /terms op de marketingsite

> **Open punt voor de eigenaar:** het privacybeleid (NL en EN) is versie 1.2, 10 december 2026 (1.0 van 8 december
> plus zelf een account aanmaken in paragraaf 2.1, de verwerkersvoorwaarden in paragraaf 1, en "alleen toegankelijk
> voor" in paragraaf 4), en de voorwaarden (NL en EN) versie 1.0, 10 december 2026 (waarden goedgekeurd door de
> eigenaar op 10 december 2026); geen van beide is **door een jurist gecontroleerd**. Dat staat bewust niet op de pagina. De overige open punten staan hieronder en in
> `OPEN_VRAGEN` (`lib/juridisch/documenten.ts`); het statusscript noemt ze.

Gebouwd op 8 december 2026 (eerste ronde: de vangrails; tweede ronde, deze tekst: de herschrijving tot een
publiceerbaar privacybeleid voor de Google-verificatie). Code: `lib/juridisch/` (gegevens, invullen, lezen),
`components/marketing/juridisch-document.tsx` en `juridische-links.tsx`, `app/(marketing)/privacy/page.tsx`,
`privacy/en/page.tsx`, `voorwaarden/page.tsx` en `terms/page.tsx`. Test: `lib/juridisch/__juridisch_test.ts` (plus
`lib/auth/__auth_roles_test.ts` voor de publieke paden). Stand: `tsx --tsconfig ./tsconfig.json scripts/juridisch-status.ts`.

Stand met de gegevens in de repo: **/privacy en /privacy/en PUBLICEERBAAR, NIET INDIENBAAR BIJ GOOGLE**;
**/voorwaarden en /terms PUBLICEERBAAR** (de eigenaar keurde de waarden goed op 10 december 2026,
`openPuntenBevestigd` op true; zie "De voorwaarden live, 10 december 2026"). Met de volgende deploy staan ze live,
met "Account aanmaken" op `/login`.

Publiceren op de site en indienen bij Google zijn twee stappen. De tekst moet eerlijk zeggen wat de code doet, en
vandaag doet de code dingen die buiten Limited Use vallen of daar dicht tegenaan liggen (God Mode met
klantnamen en cijfers, het eigen token van Ctrl PPC in een operatorscript, de homepage-teller en benchmarks; de
accountlijst-route is sinds de derde ronde dicht, de gedeelde klantenlijst `app_settings.api_clients` sinds migratie
123 op 10 december 2026). Zolang die
passages in de tekst staan, zegt `scripts/juridisch-status.ts` "PUBLICEERBAAR, NIET INDIENBAAR BIJ GOOGLE" en noemt
hij ze onder "HOUDEN HET INDIENEN BIJ GOOGLE TEGEN" (`houdtTegen: "indienen"` in `OPEN_VRAGEN`,
`indienbaarBijGoogle`). Daarnaast staat er een controle die **vóór de merge** afgevinkt moet zijn: `LLM_BASE_URL`
in Vercel Production en Preview (`houdtTegen: "merge"`, open vraag 8). En vóór het indienen: `GOOGLE_GA4_SC_KOPPELEN`
uit in Vercel (open vraag 9).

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
- **Publiceerbaar (voorwaarden)** = per taal: geen plaatshouder, geen ongeldige waarde, geen onbekende .md-link,
  niet zichtbaar onaf (dezelfde `ONAF_PATRONEN`), en de privacy is publiceerbaar (artikel 10). **NL en EN zijn
  gekoppeld** (`leesAlgemeneVoorwaarden`, `leesAlgemeneVoorwaardenEn`), zoals bij de privacy. Sinds 10 december
  2026 niet meer dicht bij rechtsvorm "natuurlijk persoon"; de regel over "statutair gevestigd" is weg (het woord
  staat niet meer in de tekst).
- **Niet publiceerbaar** = `notFound()` in `JuridischePagina` (404 met noindex), geen footerlink, niet in de
  sitemap. Elke leesfout telt als niet publiceerbaar, nooit als crash.
- `isPublicPath` laat `/privacy`, `/privacy/en` (exact), `/privacybeleid`, `/voorwaarden`, `/terms` en `/sitemap.xml` zonder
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
publicatie tegen; hij betekent nooit "natuurlijk persoon". Tot 10 december 2026 bleef /voorwaarden dicht tot er
een rechtsvorm met KvK en btw was; zie hieronder.

## De voorwaarden live, 10 december 2026

Besluit eigenaar, letterlijk: "Zet de terms dan live met wat al wel kan." Aanleiding: Google Auth Platform heeft
als "Terms of service link" `https://ctrlppc.com/terms`, en die gaf een 404.

**Goedgekeurd door de eigenaar op 10 december 2026** ("waarden zijn goed"; niet door een jurist gecontroleerd).
`openPuntenBevestigd` staat op `true`: met de volgende deploy geven `/voorwaarden` en `/terms` een 200, noemen de
footer en de sitemap ze, en staat "Account aanmaken" op `/login` (de server, `richtBureauIn`, neemt dan aan). Tot
die goedkeuring stond de vlag op `false` (review 10 december 2026, punt 2: "met wat al wel kan" was geen akkoord op
de bedragen). Migratie 138 (`voorwaarden_aanvaardingen`) is op 10 december 2026 gedraaid.

**Wat de eigenaar nog zet vóór zelf aanmelden echt werkt** (in deze volgorde; de code kan het niet zelf):
1. Vercel: `LLM_MAAND_PLAFOND_EUR` (zonder blokkeert het maandplafond niets).
2. Supabase, Authentication: "Allow new users to sign up" aan, "Confirm email" aan (anders is "bevestigd" geen
   bevestiging), en `https://www.ctrlppc.com/auth/bevestigd` bij de Redirect URLs.

- **Twee talen**: `/voorwaarden` (`docs/juridisch/algemene-voorwaarden.md`, Nederlands, gaat voor) en `/terms`
  (`docs/juridisch/algemene-voorwaarden.en.md`, Engels). Ze linken naar elkaar en zeggen allebei dat de Nederlandse
  versie voorgaat; dezelfde sleutels, evenveel artikelen en leden (T5b, T38v). Footer: "Terms" naar `/terms` en
  "Voorwaarden (NL)" naar `/voorwaarden`, na de twee privacylinks. Sitemap en robots noemen beide.
- **Afzender**: de aanhef zoals de privacy: "Ctrl PPC, een initiatief van Tristan van Duin, gevestigd te Haarlem
  (adres: Waddenstraat 711, Haarlem; e-mail: info@ctrlppc.com)" (`[AFZENDER]`, `[VESTIGINGSPLAATS]`,
  `[VESTIGINGSADRES]`, `[E-MAILADRES]`; een natuurlijk persoon zonder KvK moet in het contract zelf te vinden zijn),
  zonder KvK- of btw-regel. `[KVK-BTW-VERMELDING]` is leeg bij een
  natuurlijk persoon (een ingevuld KvK- of btw-nummer is dan ongeldig) en ", ingeschreven bij de Kamer van
  Koophandel onder nummer ..., btw-identificatienummer ..." bij een onderneming. "statutair" is weg.
- **Tekst tegen de werkelijkheid** (groep G15 in de test): artikel 11 zegt dat het Platform kosteloos is tenzij
  een vergoeding Schriftelijk is overeengekomen, en dat er geen online betaling is (geen betaalpakket, geen
  betaalroute); artikel 4 lid 5 dat de automatische AI-analyses uit staan bij een zelf aangemaakt account
  (aanmelden zet geen licentie of `sops_enabled`); artikel 3 lid 2 dat een account aanmaken met het aanvaarden van
  de voorwaarden de overeenkomst sluit (`/login`, Account aanmaken). Verder: Microsoft Advertising bij de
  Gekoppelde Platformen, een overeenkomst voor onbepaalde tijd tenzij anders vermeld, het beëindigen van kosteloos
  gebruik met dezelfde aankondigingstermijn, overdracht bij inbreng in een rechtspersoon, en de taalregel.
- **De ingevulde waarden** (`VOORWAARDEN` in `lib/juridisch/bedrijfsgegevens.ts`, goedgekeurd door de eigenaar op
  10 december 2026): betalingstermijn 14 dagen; aankondiging tariefwijziging en beëindigen kosteloos gebruik 30
  dagen; opzegtermijn één kalendermaand; aansprakelijkheid beperkt tot het HOOGSTE van wat in de twaalf (12)
  maanden ervoor is betaald en € 1.000 (`minimumbedragEuro`, zodat de beperking bij kosteloos gebruik niet op nul
  uitkomt), met een absoluut maximum van € 10.000 per kalenderjaar; overmacht 60 dagen; aankondiging gewijzigde
  voorwaarden 30 dagen; bevoegde rechter: de rechtbank Noord-Holland (het arrondissement van Haarlem).
- **Verwerkersvoorwaarden** (bijlage 1 / Annex 1, beide talen): artikel 10 lid 1 verwijst er nu naar in plaats van
  naar "een tussen Partijen te sluiten verwerkersovereenkomst", ze worden met de voorwaarden aanvaard (het vinkje
  op `/login` noemt ze), en volgen artikel 28 lid 3 AVG punt voor punt (onderwerp en duur, instructies,
  geheimhouding, beveiliging, subverwerkers met algemene toestemming en melding vooraf, rechten van betrokkenen,
  bijstand en datalekken, einde, audits, doorgifte, aansprakelijkheid). Een aparte verwerkersovereenkomst gaat voor.
  Paragraaf 1 van het privacybeleid zegt hetzelfde (in beide talen; nog versie 1.1, die nergens live stond).
- **Wat open blijft** (`OPEN_VRAGEN`): de jurist (beide documenten en bijlage 1, met het minimumbedrag), of eerder uitgenodigde bureaus de
  verwerkersvoorwaarden alsnog moeten aanvaarden, en een inschrijving bij de KvK (dan rechtsvorm, `kvkNummer` en
  `btwNummer` invullen; de aanhef volgt).

## De tekst tegen de code

Elke bewering hieronder is op 8 december 2026 in de code nagegaan; de kolom "toets" laat
`lib/juridisch/__juridisch_test.ts` falen als de code verandert. Regel: wie een cookie, browseropslag, een tracker,
een databron, een Google Ads-resource, een AI-aanbieder, een zoektermtabel of een schrijfpad naar een
advertentieplatform toevoegt, laat de test falen en past eerst paragraaf 2.3, 4, 6, 7 of 10 in BEIDE talen aan.

| Bewering (paragraaf) | Waar de code het waarmaakt | Toets |
|---|---|---|
| Toegangscontrole staat altijd aan (8) | `lib/auth/afdwingen.ts` `afdwingStand` | G3 |
| Microsoft Advertising is een bron (1, 2.2, 3) | `lib/microsoft/sync.ts` | G6 |
| Merchant Center wordt niet gelezen: geen provider vraagt de scope `content`; met alleen `adwords` slaat de sync over (2.2, 3, 4, 6) | `merchantScopeOntbreekt`, `syncMerchantProductSnapshots` (gedragstoets met nep-fetch: nul aanroepen), `app/api/sync/merchant/route.ts` (409 `geen_merchant_scope`), `koppelingen.ts` (`scopes ?? []`, gedragstoets op `googleToegangVoorBureau`) | G6 |
| Scope `adwords`; GA4 en Search Console alleen lezen en standaard uit (`GOOGLE_GA4_SC_KOPPELEN`, precies `aan`) (4) | `lib/tenancy/oauth-providers.ts` (`providerAangeboden`), start- en callback-route | G5, G5b |
| Alleen lezen (2.2, 4) | `lib/api/google-ads.ts`: alleen `googleAds:searchStream` en `customers:listAccessibleCustomers`; geen `:mutate`; twee lijstpaden (`listAccessibleCustomers`, `toegankelijkeKlanten`), alleen gebruikt door `google-accountlijst.ts` en `google-accountkeuze.ts` | G2 |
| Het Platform valt niet terug op een eigen koppeling of token van Ctrl PPC (4) | `googleToegangVoorBureau`/`-Klant`; het omgevingstoken alleen in `credentialsUitOmgeving` (`lib/tenancy/credentials.ts`); nachtsync `terugvalToken: null`; GA4 en Search Console lezen uit de omgeving alleen de OAuth-client. Scripts met het omgevingstoken (`backfill-google-ads.ts`, `get-refresh-token.ts`) moeten in de open vraag staan | G2 |
| Welke Google Ads-gegevens, incl. plaatsingen, assets, gedeelde uitsluitingslijsten, PMax-zoektermcategorieën, wijzigingsgeschiedenis 14 dagen (4) | de `FROM`-resources in `google-ads.ts` (vaste lijst) | G12 |
| Koppelen en ontkoppelen door Admin en IT (`connection:manage`), knoppen "Verbinden met Google Ads" en "Ontkoppelen" (4) | `components/settings/koppeling-kaart.tsx`, `lib/auth/roles.ts` | G8, G13 |
| Ontkoppelen wist het token, daarna revoke bij Google; overgeslagen bij een andere Google-koppeling, kan mislukken (dan waarschuwing); kluiswissen mislukt = geen revoke; een lopende sync kan afronden (4) | `ontkoppelEnTrekIn`, `trekKoppelingIn` (`rpc("wis_oauth_geheim")`), `trekGoogleTokenIn` (`REVOKE_URL`), disconnect-route | G8 |
| AI via OpenRouter met `data_collection: deny`, `zdr: true`; e-mail en geheimen gemaskeerd (2.3) | `lib/analysis/llm-privacy.ts`, `lib/security/sanitize-llm-payload.ts`, `openrouter-client.ts` | G4 |
| Gebruiksstatistiek AI zonder prompttekst (7) | `buildUsageRow` | G10 |
| Benchmarks alleen boven een drempel (2.4) | `lib/benchmark/cel.ts` | G11 |
| Zoektermrapporten automatisch tot twee maanden; de rest (zoektermanalyses, voorstellen, PMax-categorieën, Microsoft, Search Console) valt onder "overige" (4, 7) | `scripts/migrations/077_zoekterm_retentie.sql` (drie tabellen), `orchestrator.ts` | G7 (elke tabel met zoektermen staat in 077 of als uitzondering in de tekst) |
| Adviesgeschiedenis append-only, verwijdering pas bij einde overeenkomst (4, 7) | migraties 091 en 093 | G14 |
| Database EU, back-ups bij GitHub in de VS, 35 dagen; GitHub verwerkt de gegevens (sleutel als repo-secret) (4, 6, 7) | `.github/workflows/backup.yml` | G9, G14 |
| Platformbeheerders zien alle bureaus, ook een intern overzicht met klantnamen (4, 8) | `lib/auth/scope.ts` (ALL_CLIENTS alleen bij `isPlatform`), `app/api/platform/god-mode/route.ts` | G13 |
| "Alleen toegankelijk voor" (sinds 10 december 2026, versie 1.2; daarvoor "bestemd voor"): niets in de app leest of schrijft `app_settings.api_clients` en `authenticated` leest `app_settings` niet meer (migratie 123, gedraaid 10 december 2026); accountlijst en MCC-keuze alleen met de eigen koppeling en `connection:manage` (4) | `lib/tenancy/klanten.ts`, migratie 123; `app/api/google-ads/route.ts`, `google-accountlijst.ts`, `google-accountkeuze.ts` | G13 (zonder voorwaarde: elk bestand met `api_clients` en `app_settings` zet de tekst terug op "bestemd voor" met open vraag; anders eist G13 123 als GEDRAAID en de sterkere zin) |
| Website zonder cookies, trackers en iframes; lettertypen zelf gehost (2.5, 10) | geen trackerpakket; niets in `app/(marketing)`, `components/marketing` | G1 |
| Platform: cookies sessie, OAuth-state (10 min), drie voorkeuren (1 jaar); browseropslag met voorkeuren en een kopie van accountlijst, klantinstellingen, taken (10) | `middleware.ts`, OAuth-start, `lib/use-weergave.ts`, `lib/period/period-context.tsx`, `client-dashboard.tsx`; `setItem` in een vaste lijst van 15 bestanden | G1 |
| Limited Use-zin letterlijk, met link, in beide talen (4) | `LIMITED_USE_ZIN`, `USER_DATA_POLICY_URL` | T35 |
| NL en EN gelijk van opbouw | koppen, tabellen, lijsten, links | T38 |

Wat de toetsen NIET zien: of `LLM_BASE_URL` in Vercel Production en Preview op OpenRouter staat (zonder faalt elke
analyse op Vercel dicht, `directeTerugvalGeweigerd`; controle VÓÓR de merge, open vraag 8), of
`GOOGLE_GA4_SC_KOPPELEN` in Vercel uit staat (staat hij aan, dan klopt §4 niet meer; open vraag 9), of er
Merchant-snapshots zijn opgeslagen (`merchant_product_snapshots`; "lezen wij niet" rust op 0 rijen; open vraag 14), de bewaartermijn van logs bij Vercel en Supabase, en of de verwerkersvoorwaarden zijn
aanvaard. Die staan als open vraag hieronder.

## Open vragen voor de eigenaar

Ook in `OPEN_VRAGEN` (`lib/juridisch/documenten.ts`). Geen ervan houdt publicatie op de site tegen; punten 2, 4, 5,
9 en 14 houden het **indienen bij Google** tegen en punt 8 de **merge** (het statusscript zet ze apart en hardop).
Een vraag met een tekstfragment geldt zolang de passage in de Nederlandse OF de Engelse tekst staat (`fragmentEn`).

1. **Jurist**: versie 1.0 (NL en EN) is niet door een jurist gecontroleerd. Daarbij: past een afzender zonder
   onderneming (natuurlijk persoon, geen KvK) bij de facturatie, de AWR-bewaarplicht en de
   verwerkersovereenkomst die de tekst noemt, of komt er een inschrijving (dan rechtsvorm eenmanszaak en KvK)?
2. **God Mode en Limited Use** (HOUDT HET INDIENEN BIJ GOOGLE TEGEN): de tekst zegt nu wat de code doet:
   platformbeheerders zien in God Mode per klant naam, kosten, conversies, conversiewaarde en ROAS (alle kanalen,
   dus ook Google Ads), niet geanonimiseerd en zonder aanleiding. Dat valt buiten de vier gevallen waarin Limited
   Use lezen door mensen toestaat. Anonimiseren of Google Ads eruit (code); daarna de passage in beide talen
   terugbrengen tot de vier gevallen.
3. **Gedeelde klantenlijst `app_settings.api_clients`**: OPGELOST op 10 december 2026 en uit `OPEN_VRAGEN` gehaald.
   De app leest en schrijft de rij niet meer (klantenlijst per bureau, 8 december 2026), migratie 123 is gedraaid
   (`authenticated` leest `app_settings` niet meer), en de rij bevat alleen nog de vier demo-klanten, die de
   demoseeds bijhouden (besluit eigenaar: niet leegmaken). §4 zegt nu "alleen toegankelijk voor" (versie 1.2).
4. **Eigen token van Ctrl PPC** (HOUDT HET INDIENEN TEGEN): het Platform valt niet terug op een platformtoken (G2),
   maar `credentialsUitOmgeving` leest nog `GOOGLE_ADS_REFRESH_TOKEN` en `GOOGLE_ADS_MANAGER_CUSTOMER_ID`,
   `scripts/backfill-google-ads.ts` leest daarmee met het MCC van het platform Google Ads-data voor de klanten uit
   `app_settings.api_clients` en schrijft die weg, en `scripts/get-refresh-token.ts` maakt zo'n token aan. §4 zegt
   daarom alleen dat het Platform niet terugvalt. Besluit: het script naar `googleToegangVoorKlant` omzetten en
   `credentialsUitOmgeving` weghalen, of het platformtoken intrekken en uit `.env.local` en Vercel halen.
5. **Homepage-teller en benchmarks en Limited Use** (HOUDT HET INDIENEN TEGEN tot het besluit): Google Ads-cijfers tellen mee in de
   publieke totalen (zonder minimumaantal) en in de benchmarks die andere bureaus zien (met drempel).
6. **Adviesgeschiedenis**: verwijderen kan alleen met de trigger tijdelijk uit; draaiboek of code.
7. **Doorgifte buiten de EER**: gelden de SCC's/DPF in de voorwaarden van Supabase, Vercel, OpenRouter, Google
   Cloud, AWS en GitHub, en is de verwerkersovereenkomst van OpenRouter aanvaard? De locatie van OpenRouter
   ("buiten de EER, onder meer de Verenigde Staten") komt uit de voorwaarden van OpenRouter Inc., niet uit de repo.
8. **`LLM_BASE_URL` vóór de merge** (HOUDT DE MERGE TEGEN): op Vercel weigert `callOpenRouter` sinds deze ronde elke
   aanroep buiten OpenRouter (`directeTerugvalGeweigerd`; `lib/analysis/__llm_privacy_test.ts` sectie 6). Dat maakt
   §2.3 "bij elke aanroep" waar, maar waar `LLM_BASE_URL` in Production of Preview niet op
   `https://openrouter.ai/api/v1` staat, falen alle analyses, de zoektermbeoordeling en de chat, die vroeger via de
   directe terugval werkten. Controleren vóór de merge met `vercel env ls` (of het dashboard), niet aannemen;
   afvinken = de vraag uit `OPEN_VRAGEN` halen.
9. **`GOOGLE_GA4_SC_KOPPELEN` uit** (HOUDT HET INDIENEN TEGEN tot de controle): §4 zegt dat GA4 en Search Console
   "op dit moment uit" staan. Controleren met `vercel env ls` dat de variabele in Production en Preview niet op
   `aan` staat; anders §4 in beide talen aanpassen. Afvinken = de vraag weghalen.
10. **Logs**: de bewaartermijn bij Vercel en Supabase uit de dashboards halen.
11. **Google-verificatie**: de Branding-URL moet exact een footerlink zijn (aanbevolen `https://www.ctrlppc.com/privacy/en`);
    de Limited Use-zin op de homepage of in de FAQ is een aparte, nog open stap. De checklist in
    `docs/google-verificatie-aanvraag.md` (r. 216-245 en 334-382) noemt nog `/privacy` als niet-bestaande
    pagina en zegt (r. 222, toelichting r. 237) dat "only visible to users of that agency" klopt; punt 3 is dicht (de tekst zegt nu "only accessible to"), maar
    God Mode (punt 2) en de platformbeheerders blijven de uitzondering die §4 noemt.
    Bijwerken: Branding-URL `/privacy/en`; pagina live, publiek, Limited Use-zin en footerlink afvinken; punten 2
    tot en met 5, 9 en 14 als voorwaarde voor het indienen opnemen.
12. `vercel.json` zet geen `regions` (Dublin staat alleen in het dashboard); het adres is zonder postcode opgegeven.
13. Voorwaarden: het maximumbedrag (zoals in de eerste ronde); "statutair gevestigd" is sinds 10 december 2026 weg.
    De waarden zijn op 10 december 2026 door de eigenaar goedgekeurd. Open: de jurist (ook bijlage 1 en het
    minimumbedrag van artikel 13 lid 1) (zie "De voorwaarden live, 10 december 2026").
14. **Merchant-snapshots** (HOUDT HET INDIENEN TEGEN tot de telling): "Productgegevens uit Google Merchant Center lezen wij niet" (2.2, 4) klopt alleen zolang
    `merchant_product_snapshots` leeg is: `syncMerchantProductSnapshots` geeft opgeslagen snapshots door, ook zonder
    Merchant-scope (`stale_cache`), aan de nachtsync, de maandanalyse en de zoektermanalyse. Gelezen op 8 december
    2026: 0 rijen; zonder scope komen er geen bij. Vóór het indienen opnieuw tellen; structureel de cache niet meer
    teruggeven zonder scope. Afvinken = na een telling van 0 rijen de vraag weghalen. Houdt het indienen
    tegen om dezelfde reden als punt 9: de zin rust op een feit buiten de repo, en staan er rijen, dan gaan die naar de analyses en dus naar het model. G6
    eist deze vraag, met `houdtTegen: "indienen"`, zolang de sync dat doet.

Opgelost en uit `OPEN_VRAGEN` gehaald (derde ronde): **ontkoppelen** (de code trekt nu in bij Google, G8) en
**Merchant Center met het platformtoken** (Merchant wordt niet gelezen, G6). `AGENTS.md` noemt nog "God Mode en de
accountlijst-route tegenover Limited Use" als open punt: de accountlijst-route is dicht, wat blijft is
`app_settings.api_clients` (punt 3) en het eigen token (punt 4). `AGENTS.md` is ook in de review-ronde niet aangepast:
het is projectinstructie (via `CLAUDE.md`), en die wijzigt de eigenaar. Voorstel voor de zin daar: "Open punt: versie
1.0 is niet door een jurist gecontroleerd; verder God Mode, de gedeelde klantenlijst `app_settings.api_clients`, het
eigen Google-token van Ctrl PPC (backfill-script), de homepage-teller en de benchmarks, en de vlag
`GOOGLE_GA4_SC_KOPPELEN` in Vercel; de actuele lijst geeft `scripts/juridisch-status.ts`."

Review-ronde (8 december 2026), elk met een toets die zonder de reparatie faalt:
- **G2** toetst het platformtoken op een deelverzameling: is het token helemaal weg (de oplossing van punt 4), dan
  faalt G2 niet meer met "een terugval"; de else-tak eist dan dat punt 4 weg is.
- **Ontkoppelen**: de nachtsync bewaart de credentials per bureau voor de hele run (`credPerBureau`, maxDuration
  600 s) en start daarna nog klanten van een ontkoppeld bureau. De tekst zegt nu "tot hooguit tien minuten na het
  ontkoppelen", met de nachtelijke ronde bij naam; G8 eist die woorden, dat elke route die Google-credentials
  ophaalt hooguit 600 s loopt, dat trigger-sops (800 s) er zelf geen ophaalt en dat `vercel.json` geen duur verlengt.
- **Merchant-snapshots**: punt 14 (G6, gedragstoets met een oude snapshotrij).
- **fragmentEn alleen bij het privacybeleid**: `openVraagGeldt` kijkt alleen bij een privacyvraag naar de Engelse
  tekst (OV7).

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
  toont klantnamen. De tekst zegt dat; "alleen zichtbaar voor" werd "bestemd voor" (de accountlijst-route had
  toen geen bureaucontrole; sinds de Google-koppeling per bureau is hij afgeschermd, wat blijft is
  `app_settings.api_clients`, zie open vraag 3). Beide als open vraag; G13.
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

## Derde ronde (8 december 2026): na de Google-koppeling per bureau

De tekst was getoetst vóór de Google-koppeling per bureau (`docs/google-bureautoken.md`, `docs/google-accountkeuze.md`)
en de peildatum (`docs/terugtest.md`). Daarna faalden G2 (een tweede `listAccessibleCustomers`-pad,
`toegankelijkeKlanten`), G6 (Merchant leest niet meer met het platformtoken) en G8 (de disconnect-route roept
`ontkoppelEnTrekIn` aan, met revoke bij Google). Wat er veranderde, in beide talen:

1. **Geen terugval** (§4): "Het Platform leest Google-gegevens alleen met de koppeling van het bureau zelf en valt
   niet terug op een eigen koppeling of token van Ctrl PPC." Bewust over het Platform en niet "er is geen token van
   Ctrl PPC": dat token bestaat nog (backfill-script, open vraag 4). G2 eist dat elk script met het omgevingstoken in
   die vraag staat, en dat GA4 en Search Console uit de omgeving alleen de OAuth-client lezen.
2. **Merchant Center** (§2.2, §3, §4, §6): "lezen wij niet". De scope `adwords` dekt Merchant niet, geen
   OAuth-provider vraagt `auth/content`, en met een bureaukoppeling slaat de sync over (`merchantScopeOntbreekt`,
   409 `geen_merchant_scope` in de route; de cron, zoektermen, maandanalyse en orchestrator gaan door
   `syncMerchantProductSnapshots`, dat vóór elke live lezing de scope toetst). Live op 8 december 2026 (alleen
   lezen): 0 rijen in `merchant_product_snapshots`, twee `google_ads`-koppelingen met alleen `adwords`. G6 toetst
   dat GEDRAG: een koppelrij met `scopes: null` geeft via `googleToegangVoorBureau` een lege lijst (dus
   "ontbreekt"), en de sync doet met alleen `adwords` nul fetch-aanroepen, met een tegenproef die met de
   Merchant-scope de Merchant API wel ziet (anders slaagde "nul aanroepen" leeg).
3. **Ontkoppelen** (§4): token gewist, daarna geen nieuwe synchronisatie of opvraging via die koppeling. Een sync
   die al loopt, kan afronden: de nachtsync bewaart de credentials per bureau voor de hele run (`credPerBureau` in
   `app/api/sync/cron/route.ts`) en `exchangeRefreshToken` bewaart access tokens tot ze verlopen. Daarna revoke bij
   Google, niet als een andere Google-koppeling nog kan werken of niet te lezen is, en het kan mislukken.
   "Als het ontkoppelen in Ctrl PPC zelf lukt" staat erbij: wist de kluis wel maar faalt het bijwerken van de rij,
   dan geeft de route een 500 die alleen zegt dat het token uit de kluis is, niet of Google is ingetrokken.
   Mislukt het kluiswissen, dan geen revoke. G8.
4. **GA4 en Search Console** (§4): kan apart, alleen lezen, maar staat op dit moment uit (`GOOGLE_GA4_SC_KOPPELEN`).
   G5b toetst `providerAangeboden` en de routes; of de vlag in Vercel uit staat, is open vraag 9.
5. **Accountlijst en MCC-keuze** (§4 "Met wie"): alleen met de koppeling van het eigen bureau en voor
   `connection:manage`. G13 toetst nu zonder voorwaarde op een constante: elk bestand met `api_clients` en
   `app_settings` houdt "bestemd voor" en open vraag 3 vast (is er geen meer, dan moet de vraag weg), elke schrijver
   moet in die vraag staan, en `saveApiClients` wordt per aanroep geteld, ook binnen `lib/clients.ts`.
6. **Open vragen per taal** (`fragmentEn`, R3): een open vraag met een fragment lette alleen op de Nederlandse
   tekst, zodat een passage die alleen nog in de Engelse tekst stond het indienen niet meer tegenhield, terwijl de
   Engelse pagina de Branding-URL is. Nu geldt een vraag zolang de passage in een van beide talen staat. OV1-OV6 en
   R3a-e; met `geldendeOpenVragen` terug op alleen Nederlands falen R3a (vier keer) en R3e.

Mutatieproeven (gedaan, daarna teruggezet): `scopes: koppeling.scopes.length ? koppeling.scopes : undefined` in
`credentials.ts` laat G6 (koppelrij null) falen; `if (false && merchantScopeOntbreekt(credentials))` laat G6 (sync,
nul aanroepen) falen; een `saveApiClients`-aanroep in `loadApiClients` laat G13 falen; een nieuw script met
`credentialsUitOmgeving()` of een nieuw bestand dat `api_clients` in `app_settings` upsert, laat G2 of G13 falen;
de constante `SUPABASE_CLIENTS_KEY` hernoemen houdt G13 groen EN draaiend; de oude Engelse G2-zin terug laat G2 en
OV3 falen.

Afwijkingen van de spec van deze ronde, met reden (twee critici): de G2-zin gaat over het Platform, niet "geen
token van Ctrl PPC" (dat token bestaat; open vraag 4 in plaats van een verwijzing naar een vraag die niet bestond);
de MCC-zin noemt "van het bureau of van Ctrl PPC" (Ctrl PPC heeft zelf een MCC met adverteerderstoegang); twee
extra open vragen die het indienen tegenhouden (eigen token, `GOOGLE_GA4_SC_KOPPELEN`); vraag 3 noemt de migratie
en `clearApiClients` als schrijvers, met het herstel in vier stappen; G6 en G13 als gedragstoets of zonder
voorwaarde; "kan nog afronden" en "als het ontkoppelen zelf lukt" in de ontkoppelalinea. Daardoor zegt het
statusscript nu 6 punten "niet indienbaar" (5 indienen + 1 merge) in plaats van 4. Niet overgenomen: een
attributieregel met modelnaam (AGENTS.md: geen modelnamen in commitberichten) en `scripts/gates.sh` (in deze ronde
niet toegestaan; tsc, hygiene en de tests apart gedraaid).

## Alleen met een server, browser of Vercel te bewijzen (niet gedaan)

1. `npx next build` (zonder draaiende server): `/privacy` en `/privacy/en` statisch (○).
2. `O1_AUTH_ENFORCED=false npx next start -p 3190` (vlag op true sinds 10 december 2026): `/privacy`, `/privacy/en`,
   `/voorwaarden` en `/terms` 200; `/privacybeleid` 308; `/sitemap.xml` met alle vier; footer op `/`, `/pricing`,
   `/vs` en `/login` met "Privacy", "Privacy (NL)", "Terms" en "Voorwaarden (NL)"; op `/login` "Account aanmaken".
   Vóór het akkoord: `/voorwaarden` en `/terms` 404, geen "Terms" in de footer, geen "Account aanmaken".
   Na de deploy BEIDE adressen controleren: `https://ctrlppc.com/terms` (zonder www, zo staat hij in Google Auth
   Platform) moet 200 geven of met een 301/308 naar `https://www.ctrlppc.com/terms` doorsturen, en die 200.
3. Met de toegangscontrole AAN en zonder sessie: `/privacy`, `/privacy/en`, `/sitemap.xml` nooit 307 naar `/login`.
4. 390 px: `ALLEEN=privacy node scripts/rookproef.mjs` (de rookproef kent beide pagina's nu, met `article[lang=nl|en]`).
5. In de browser: Limited Use-zin zichtbaar met werkende link; de taalwissellinks werken; `<link rel="alternate" hreflang>`
   en canonical in de `<head>`.
6. VÓÓR de merge: `LLM_BASE_URL` in Vercel Production en Preview op OpenRouter (open vraag 8; anders falen de
   analyses dicht). Op Vercel na de merge: beide 200 (bewijst dat beide `.md`'s in de functie zitten); functieregio
   Dublin (dub1). De gekozen URL pas in Google Auth Platform, Branding, als het statusscript niet meer "NIET
   INDIENBAAR BIJ GOOGLE" zegt.
7. **Ontkoppelen, live** (alleen met akkoord van de eigenaar: het is een echte intrekking): kaart naar "Niet
   verbonden" zonder waarschuwing; Ctrl PPC staat niet meer in myaccount.google.com/permissions. Daarna opnieuw koppelen.
8. **Vercel**: `GOOGLE_GA4_SC_KOPPELEN` in Production en Preview niet op `aan` (open vraag 9); `GOOGLE_ADS_REFRESH_TOKEN`
   staat er niet (`docs/google-bureautoken.md` zegt dat; niet aannemen).
9. **Database** (alleen lezen, `scripts/supabase-sql.mjs`): `merchant_product_snapshots` heeft 0 rijen (8 december
   2026: 0). Zijn het er meer, dan klopt "lezen wij niet" niet meer en moeten §2.2 en §4 de opgeslagen gegevens noemen
   (of de rijen gewist worden); bij 0 open vraag 14 weghalen, eerder is het niet indienbaar.
   `app_settings.api_clients` (8 december 2026: 74, waarvan 70 Google Ads; 10 december 2026: alleen de vier
   demo-klanten, open vraag 3 is weg).
