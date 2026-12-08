# Google Ads: MCC en accounts kiezen na koppelen

Blokkade 2 uit `docs/google-verificatie-aanvraag.md` ("Status: nog niet indienen"). Een bureau dat Google
Ads via OAuth koppelde, kon daarna niets synchroniseren: de callback zette het MCC niet, er was geen scherm
om MCC en accounts te kiezen, en geen route in de app schreef naar `accounts`, terwijl de sync juist die
tabel leest (`lib/tenancy/klanten.ts`, `synckandidaten`).

Gebouwd op 8 december 2026, op basis van commit 30a0257. **In code af en getoetst zonder netwerk; live nog
niet bewezen** (zie "Alleen met server, browser of echt bureau te bewijzen").

De regels zelf staan in de kop van `lib/tenancy/google-accountkeuze.ts`. Dit document is de bouwspecificatie
in het kort, met waar en waarom de bouw ervan afwijkt, en de open vragen.

## De keten

| Stap | Waar | Wat |
|---|---|---|
| (a) na koppelen | `app/api/oauth/[provider]/callback/route.ts` -> `bepaalMccNaKoppelen` | Leest het vorige MCC vóór `bewaarKoppeling` en geeft het mee (zodat een herkoppeling het niet stil wist). Daarna, alleen voor `google_ads`, de rechtstreeks toegankelijke klanten met het NIEUWE bureautoken; het besluit (`besluitMcc`) gaat als vaste waarde in `google_mcc=` in de redirect. |
| (b) kiezen | `components/settings/google-accounts-sectie.tsx`, routes `/api/connections/google-ads/mcc` (GET, PUT) en `/api/connections/google-ads/accounts` (GET, POST) | Stap 1 het MCC (of geen MCC: een los account), stap 2 per account toevoegen als nieuwe klant, koppelen aan een bestaande rij `gads-<id>` zonder account, of overslaan. |
| (c) synchroniseren | `planEersteSync` (`lib/sync/eerste-sync.ts`) in de POST van `/api/connections/google-ads/accounts`; bestaande `POST /api/sync` per klant; de nachtcron | Sinds 8 december 2026 krijgt een nieuwe klant (`toegevoegd`, `gekoppeld`) vanzelf een eerste sync. Vóór het antwoord: koppeling, bureau en lopende sync gecontroleerd en de plaats vastgelegd (eerst een sync_runs-rij, dan tellen); in `after()` de syncs zelf. Hoogstens 3 per aanvraag, 3 tegelijk platformbreed (2 per aanvraag), 6 per UTC-dag platformbreed samen met de handmatige syncs (quota: een sync van 13 maanden kost ~220 Google-operaties, Explorer 2.880 per dag), binnen de maxDuration van de route (300 s). Het antwoord noemt alleen wat echt loopt; de rest loopt mee in de nacht (stalest-first, nooit gesynct vooraan), met de reden. "Nu synchroniseren" per klant blijft (409 zolang er voor de klant al een sync loopt); "alle" alleen voor klanten die de server niet zelf inplande. |

Nieuwe exports: `toegankelijkeKlanten` en `accountsOnderManager` in `lib/api/google-ads.ts`
(`listAccessibleCustomers` blijft ongewijzigd), `zetKoppelingExternId` in `lib/tenancy/koppelingen.ts`
(`bewaarKoppeling` blijft ongewijzigd), `googleProductsleutelsAanwezig` in `lib/tenancy/credentials.ts`, en
de teksten in `lib/tenancy/google-accountkeuze-tekst.ts` (zonder serverimports, voor de pagina).

Geen migratie: het MCC staat in `agency_connections.external_id`, de klant in `accounts`.

## Het MCC na koppelen

`googleToegangVoorBureau` (en `credentialsVoorBureau` erboven) gebruikt `external_id` als `login-customer-id` voor ALLE Google-syncs van het bureau.
De callback schrijft daarom alleen in het ene geval zonder twijfel, en wist nooit een vorig MCC:

| Situatie | Schrijft | `google_mcc=` |
|---|---|---|
| Lijst faalt, timeout (8 s), geen bureaucredentials, of een fout in database of kluis | niets | `onbekend` |
| Gebruiker in meer dan één bureau | niets (geen Google-aanroep) | `meer_bureaus` (banner: neem contact op met support; de sectie geeft hem een 409) |
| Vorige staat in de managers | niets | `behouden` |
| Vorige gezet, niet in de managers, lijst onvolledig (afgekapt of overgeslagen) | niets | `onbekend` |

"Overgeslagen" telt alleen klanten waarvan de query om een andere reden faalde dan een gesloten account:
`CUSTOMER_NOT_ENABLED` telt apart (`gesloten`) en maakt de lijst niet onvolledig, want zo'n account is
zeker geen bruikbaar MCC. Anders kwam "precies één MCC, automatisch" bijna nooit voor: een bureaulogin heeft
vaak een oud, gesloten account rechtstreeks in toegang.
| Vorige gezet, niet in de managers | niets | `vorige_onbereikbaar` (amber banner) |
| Geen vorige, lijst onvolledig | niets | `kiezen` |
| Geen vorige, 0 managers | niets (null blijft null) | `geen` |
| Geen vorige, precies 1 manager, bureau heeft nog geen eigen Google-klanten | `external_id` = die manager | `automatisch` |
| Geen vorige, anders | niets | `kiezen` |

`bepaalMccNaKoppelen` verwerpt nooit, en de callback heeft er nog een eigen try/catch omheen: een fout hier
mag nooit in de catch van de callback belanden, die `markeerKoppelingFout` aanroept (status `fout`, de sync
stopt). Na het budget start er geen schrijfactie meer, ook als de lijst later alsnog binnenkomt. Een
schrijfactie die vóór het budget begon, kan erna nog afronden; dan zegt de URL `onbekend` terwijl het MCC wel
staat. Daarom zegt de banner bij `onbekend` "kijk hieronder of het juiste MCC staat", niet "kies je MCC", en
leest de sectie de echte stand opnieuw.

Een handmatige wijziging (`wijzigMcc`, PUT) eist een manager uit de verse lijst en geeft 409 met
`nietBereikbaar` als eigen klanten onder de nieuwe keuze niet meer bereikbaar zijn, tenzij `bevestig: true`.

**Meer dan 100 rechtstreekse klanten.** `toegankelijkeKlanten` bekijkt er hoogstens 100, en Google garandeert
geen volgorde. Een MCC buiten die 100 is daarom in te typen (alleen als de lijst afgekapt is); `wijzigMcc`
eist dat het id in de VOLLEDIGE lijst van `listAccessibleCustomers` staat (`alleIds`) en vraagt het dan gericht
op (`klantGegevens`, FROM customer): alleen een manager wordt geaccepteerd. Zonder MCC doet
`verwerkAccountKeuzes` hetzelfde voor een account dat bij het opslaan buiten de bekeken 100 valt.

## Regels voor de accounts

- Recht `connection:manage` (admin, it). Viewer, beurs_manager, brand_strateeg en performance_marketeer: 403.
  Geen sessie: 401. Het bureau komt uit de sessie, nooit uit het verzoek.
- Alleen de credentials van de BUREAUKOPPELING, via `googleToegangVoorBureau` (geen terugval op de omgeving,
  `docs/google-bureautoken.md`), nooit het platformtoken. Geen rij of ingetrokken: 409 "geen bureaukoppeling";
  kapot: 409 "opnieuw verbinden"; rij niet leesbaar: 503 (`koppeling_onleesbaar`); productsleutels weg: 503,
  niet "opnieuw verbinden".
- Eén klant is één Google Ads-account (`accounts.client_id` is uniek). Een Google-klant heet altijd
  `gads-<klantnummer>`; de browser stuurt geen klant-id mee.
- De server vertrouwt alleen zijn eigen verse lijst (`niet_onder_mcc` anders); zonder MCC is dat de volledige
  lijst van Google, niet alleen de eerste 100.
- Een gesloten account (CANCELED, CLOSED) staat in de lijst maar wordt nooit toegevoegd of gekoppeld
  (`gesloten`): Google geeft op elke query `CUSTOMER_NOT_ENABLED`, de klant zou elke nacht falen (en vooraan in
  de nachtcron staan) en het account bleef voorgoed vastgelegd. "Alle nieuwe accounts toevoegen" slaat ze over,
  het kaartje toont de reden in plaats van een keuze. SUSPENDED kan wel: lezen werkt daar.
- Een account bij een ander bureau: `ander_bureau`, geen schrijfactie, geen naam of id van dat bureau.
  Botsen twee bureaus tegelijk op de unieke sleutel (23505), dan leest de server opnieuw.
- Elke nieuwe rij: `sops_enabled: false` (letterlijk; T2h). Geen maximum aantal accounts: dat bestaat niet.
- Geen antwoord bevat een token of een ruwe Google-fout (`veiligeGoogleFout`, witte lijst).

## Afwijkingen van de specificatie, met reden

Twee critici toetsten de specificatie. Wat klopte, is verwerkt:

1. **Het MCC-besluit (§2a) is strenger.** De specificatie wiste een vorig MCC bij 0 of 2+ managers en koos
   automatisch een ander MCC als het vorige niet in de lijst stond. Een vorig MCC dat alleen via een hoger MCC
   bereikbaar is, staat per definitie niet in de rechtstreekse lijst; zo'n wissel zou de sync van alle
   bestaande klanten breken zonder de `nietBereikbaar`-bescherming van `wijzigMcc`. Nu: nooit wissen, nooit
   overschrijven, nieuwe uitkomst `vorige_onbereikbaar`; automatisch alleen zonder vorige, met een volledige
   lijst en zonder eigen Google-klanten. `besluitMcc` krijgt daarvoor `heeftKlanten` en `onvolledig`.
2. **`bepaalMccNaKoppelen` verwerpt nooit**, en de callback heeft een eigen try/catch (T-N6 t/m T-N9, T-CB6).
3. **Na het budget wordt niets geschreven** (T-N3 wacht de trage lijst af en eist een ongewijzigde rij).
4. **Meer dan één bureau: 409** in `toegangGoogleAccountkeuze`, en de callback slaat de MCC-stap over.
   `bepaalScope` leest `user_agencies` zonder volgorde; "het eerste" bureau kan per verzoek een ander zijn, en
   hier volgen blijvende inserts uit. Live op 8 december 2026 zit geen gebruiker in meer dan één bureau.
5. **Productsleutels apart** (503 `geen_productsleutels`) vóór de koppelingsrij.
6. **Standen**: een vijfde stand `conflict` (een eigen rij `gads-<id>` met een ANDER account; tegen de
   invariant, alleen met de hand te herstellen) in plaats van die stilzwijgend als `klant_zonder_account` te tonen.
7. **UI**: geen tweede MCC-regel in de Google-kaart (de kaart toont al "Account: <id>"); alleen een link
   "MCC en accounts kiezen" en een uitleg dat "Verbinding testen" de platformkoppeling gebruikt en geen klanten
   van het bureau maakt. De banner heeft een link "Naar accounts kiezen", en `replaceState` bewaart de hash.
   Bij `klant_zonder_account` staat de keuze standaard op Overslaan (de spec zei "Koppelen (standaard)"):
   koppelen raakt een bestaande klant en gebeurt alleen op een keuze; de stand komt vandaag niet voor (open
   vraag 2). Een zoekveld boven de MCC-lijst vanaf 11 managers, en een filter "Alleen nieuwe". "Alle nieuwe
   accounts toevoegen" vraagt eerst een bevestiging met het aantal. Bij 0 accounts zegt het scherm wat te doen:
   zonder gekozen MCC maar met MCC's in de login "kies hierboven je MCC"; anders opnieuw verbinden met de login
   van het MCC (`legeAccountsTekst`).
8. **De sync-belofte hangt af van het aantal**: tot 20 "vannacht", daarboven "de komende nachten"; "Nu
   synchroniseren (alle n)" alleen tot 10.
9. **Teksten**: bij een MCC-wissel "de synchronisatie van deze klanten gaat dan elke nacht mis" (de rijen
   blijven, de sync faalt), niet "worden niet meer gesynchroniseerd".
10. **`maxDuration` 120** op de accounts-route (een verse lijst plus tot 200 inserts); 60 op de MCC-route.
11. **Extra tests** boven de lijst: T-M8 t/m T-M14 (o.a. `besluitMcc("999", ["222"])`), T-N6 t/m T-N12,
    T-T11, T-C5, T-C6, T-L5 t/m T-L7, T-K13, T-K14 (hetzelfde account bij twee bureaus), T-W5, T-F3 t/m
    T-F5, T-CB5 t/m T-CB9, T-X1 t/m T-X8. T-CB4 heet in de specificatie twee dingen; hier is T-CB4 "alleen
    in de google_ads-tak" en T-CB5 "agencyId alleen uit user.agencyIds[0]".

## Open vragen voor de eigenaar

De specificatie verwees naar vier open vragen die er niet in stonden. Per vraag de keuze die deze bouw nu maakt:

1. **OPGELOST op 8 december 2026** (klantenlijst per bureau, `GET /api/klanten`, `docs/klantenlijst-per-bureau.md`):
   de navigatie en `KanaalKoppelingenSectie` lezen nu `accounts`, per bureau; een nieuwe klant staat na
   opslaan in de zijbalk en onder Klanten. De oorspronkelijke tekst, voor de geschiedenis:
   **Een nieuwe klant staat nog niet in de zijbalk, de klantenkiezer en de pagina Klanten.** Die lezen
   `getAllClients()` = `app_settings.api_clients` (platformbreed, zonder bureau), niet `accounts`. Er is geen
   tabel `clients`: `accounts` is de klantentabel. Deze bouw schrijft NIET naar `api_clients` (dat zou klanten
   naar andere bureaus lekken, en "Verbinding testen" overschrijft dat blob). De sectie zegt het na opslaan en
   linkt naar `/client/gads-<id>`. Ook een Meta- of LinkedIn-account eraan hangen (`KanaalKoppelingenSectie`)
   kan pas als die lijst uit `accounts` leest. **Besluit nodig:** de navigatie uit `accounts` laten lezen is
   een eigen bouwstap; hij hoort vóór een echt bureau live gaat.
2. **"Koppelen aan bestaande klant" verschijnt vandaag nooit.** Alleen een eigen rij `gads-<id>` zonder
   `external_id` komt ervoor in aanmerking; alle 70 live rijen hebben er een, en een nieuw bureau heeft geen
   rijen. Gebouwd omdat de opdracht erom vroeg en voor een rij die het platform zo aanmaakt. Weghalen kan.
3. **`sops_enabled` false voor een nieuwe klant.** Een nieuwe klant draait geen geplande analyses en zit niet
   in de portfoliosynthese tot het platform aanzet; handmatige analyses werken wel. Volgt uit "aanzetten alleen
   het platform" (7 december 2026). Er is nog geen platformknop om aan te zetten (`docs/platformbeheer.md`).
4. **De rol `it` mag klanten toevoegen** (hij heeft `connection:manage`, net als admin). Dat recht heet
   "koppelingen", niet klantbeheer, en `roles.ts` beschrijft `it` als "zijwaarts: de techniek eromheen".
   Er bestaat geen recht voor klantbeheer; dit volgt uit de spec en is geen lek (het eigen bureau blijft
   gegarandeerd, `sops_enabled` blijft uit). **Besluit nodig:** mag `it` klanten aanmaken? Zo niet: in
   `toegangGoogleAccountkeuze` voor de schrijfhandelingen (POST accounts, PUT mcc) daarnaast `user:manage` of de
   rol admin eisen, met een test "it -> 403 op POST".
5. **Wie het eerst komt, legt het account vast.** Ook een login met alleen leestoegang kan dat (een freelancer
   die ook voor een ander bureau werkt). Het bureau dat het account echt beheert, krijgt daarna `ander_bureau`
   en kan niet synchroniseren. Vrijgeven is een platformhandeling: de rij van het verkeerde bureau verwijderen
   met SQL (met zijn klantdata); er is geen knop, en in de UI is het niet terug te draaien. Geaccepteerd risico
   in deze bouw; de UI vraagt een bevestiging vóór "Alle nieuwe accounts toevoegen". **Besluit nodig**, twee
   richtingen: (a) een vrijgeef- of verplaatsroute alleen voor de platformbeheerder (`vereisPlatform`), of
   (b) vóór het toevoegen de toegang van de login tot het account controleren (`customer_user_access` of
   `access_role`) en alleen beheertoegang laten vastleggen.
6. **De nachtcron is platformbreed** (`maxDuration` 600, 3 tegelijk). Honderden nieuwe accounts van één
   bureau duren meerdere nachten en kunnen klanten van andere bureaus uit het venster duwen (nooit
   gesynchroniseerde klanten sorteren vooraan). Niet gewijzigd; een eerlijke verdeling per bureau is een besluit.
7. **Google-quota bij veel rechtstreekse accounts.** Zonder MCC haalt elke paginalading de rechtstreekse lijst
   twee keer op (GET mcc en GET accounts, elk tot 1 + 100 Google-verzoeken, 5 tegelijk), en elk POST-blok nog
   eens (de server vertrouwt alleen een verse lijst). Bij 100 rechtstreekse accounts is één keer Vernieuwen
   ongeveer 202 verzoeken. Niet gewijzigd: meten bij de live proef; samenvoegen in één antwoord kan daarna.
8. **"Verbinding testen" en `saveApiClients`** staan nog in dezelfde kaart (blokkade 1, een eigen opdracht).
   Er staat nu een regel bij dat die knop de platformkoppeling gebruikt; verbergen zolang de bureaukoppeling
   actief is, kan ook.

## Bewijs in code

```
tsx --tsconfig ./tsconfig.json lib/tenancy/__google_accountkeuze_test.ts      # T-M, T-N, T-T, T-C, T-L, T-V, T-K, T-W, T-F, T-R, T-CB, T-X
tsx --tsconfig ./tsconfig.json lib/api/__google_accountkeuze_api_test.ts      # T-G1 t/m T-G6 (nep-fetch)
tsx --tsconfig ./tsconfig.json lib/__google_accounts_sectie_weergave_test.ts  # het kaartje per stand (render) en de sectie (bron)
```

Plus de bestaande `lib/auth/__betaalschakelaars_test.ts` (met T2h), `lib/__klanttoegang_routes_test.ts`,
`lib/tenancy/__koppelingen_test.ts`, `lib/tenancy/__credentials_test.ts`, `lib/meta/__gegevensverwijdering_test.ts`,
`lib/tenancy/__oauth_scopes_test.ts`, `lib/api/__google_ads_developer_token_test.ts` en
`lib/sync/__kettingtest_google_test.ts`.

## Alleen met server, browser of echt bureau te bewijzen

1. De echte OAuth-ronde met een echt bureau: `google_mcc` klopt met het aantal MCC's van die login en
   `agency_connections.external_id` staat goed (lezen met `scripts/supabase-sql.mjs`).
2. Of `customer.manager`/`customer.status`/`customer.test_account` en `customer_client.*` met dit Cloud-project
   zonder fout terugkomen, en of `login-customer-id` = gekozen MCC werkt voor accounts op dieper niveau (sub-MCC).
3. De eerste sync van een nieuwe klant binnen 120 s (`/api/sync`); een groot account kan daar overheen.
4. `/client/gads-<id>` voor een klant die niet in `api_clients` staat: rendert de pagina, klopt de naam.
5. 390 px met 0, 1 en 50 accounts: geen zijwaartse scroll, Uitleg opent op tik. Lokaal zonder login toont
   `/settings` de sectie niet (geen sessie, geen koppeling): dat vergt een ingelogde admin met een actieve
   koppeling, of een nep via `page.route` op `/api/connections` en `/api/connections/google-ads/*`.
6. `scripts/check-kaartoverloop.mjs` na de opmaak, en de lint-ratel als geheel vóór een merge.
