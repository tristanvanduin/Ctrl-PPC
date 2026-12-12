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
| (c) synchroniseren | `planEersteSync` (`lib/sync/eerste-sync.ts`) in de POST van `/api/connections/google-ads/accounts` en in de automatische stap (`automatischNaKoppelen`, POST `/api/connections/google-ads/automatisch`); bestaande `POST /api/sync` per klant; de nachtcron | Sinds 8 december 2026 krijgt een nieuwe klant (`toegevoegd`, `gekoppeld`) vanzelf een eerste sync. Vóór het antwoord: koppeling, bureau en lopende sync gecontroleerd en de plaats vastgelegd (eerst een sync_runs-rij, dan tellen); in `after()` de syncs zelf. Hoogstens 3 per aanvraag, 3 tegelijk platformbreed (2 per aanvraag), 6 per quotumdag (vanaf de reset van Google, `quotumDagStart`) platformbreed samen met de handmatige syncs (quota: een sync van 13 maanden kost ~220 Google-operaties, Explorer 2.880 per dag), binnen de maxDuration van de route (300 s). Het antwoord noemt alleen wat echt loopt; de rest loopt mee in de nacht (stalest-first, nooit gesynct vooraan), met de reden. "Nu synchroniseren" per klant blijft (409 zolang er voor de klant al een sync loopt); "alle" alleen voor klanten die de server niet zelf inplande. |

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
- Eén klant is één Google Ads-account per bureau (`accounts.client_id` is uniek). Een nieuwe Google-klant heet
  `gads-<klantnummer>-<bureausleutel>` (klanten van vóór 11 december 2026: `gads-<klantnummer>`); de browser stuurt geen
  klant-id mee, en niemand leidt het klantnummer uit het klant-id af (het staat in `accounts.external_id`).
- De server vertrouwt alleen zijn eigen verse lijst (`niet_onder_mcc` anders); zonder MCC is dat de volledige
  lijst van Google, niet alleen de eerste 100.
- Een gesloten account (CANCELED, CLOSED) staat in de lijst maar wordt nooit toegevoegd of gekoppeld
  (`gesloten`): Google geeft op elke query `CUSTOMER_NOT_ENABLED`, de klant zou elke nacht falen (en vooraan in
  de nachtcron staan) en het account bleef voorgoed vastgelegd. "Alle nieuwe accounts toevoegen" slaat ze over,
  het kaartje toont de reden in plaats van een keuze. SUSPENDED kan wel: lezen werkt daar.
- Een account bij een ander bureau: sinds 11 december 2026 (gedeelde accounts, `docs/gedeelde-accounts.md`) is dat
  voor dit bureau gewoon `nieuw`, en toevoegen maakt een EIGEN klant met een eigen klant-id
  (`gads-<nummer>-<bureausleutel>`). Er wordt alleen naar rijen van het eigen bureau gekeken (`rijenVoorIds` filtert op
  `agency_id` in de database); de stand `ander_bureau`, de uitkomst en de teller bestaan niet meer. Niets wordt
  verplaatst. Een 23505 kan alleen nog binnen het eigen bureau ontstaan (`al_gekoppeld`), of bij een botsing van de
  bureausleutel met een ander bureau (dan een langere sleutel).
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
5. ~~**Wie het eerst komt, legt het account vast.**~~ GESLOTEN door het besluit van 11 december 2026 (gedeelde
   accounts, `docs/gedeelde-accounts.md`): niemand legt een account meer vast. Elk bureau dat het account in zijn MCC
   ziet, krijgt een eigen klant ("Ongeacht of er iets dubbel staat"), en er wordt nooit verplaatst. Een login met
   alleen leestoegang geeft dat bureau alleen wat die login bij Google ziet, nooit iets van een ander bureau.
6. **De nachtcron is platformbreed** (`maxDuration` 600, 3 tegelijk). Honderden nieuwe accounts van één
   bureau duren meerdere nachten en kunnen klanten van andere bureaus uit het venster duwen (nooit
   gesynchroniseerde klanten sorteren vooraan). Sinds 8 december 2026 hoogstens `MAX_EERSTE_SYNCS_PER_NACHT` (nu twee)
   eerste syncs per dagsync (begrensEersteSyncs, quota); een eerlijke verdeling per bureau is nog een besluit.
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
tsx --tsconfig ./tsconfig.json lib/tenancy/__google_automatisch_test.ts      # automatisch toevoegen: T-AM t/m T-AX (8 december 2026)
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

## Automatisch toevoegen (8 december 2026)

Besluit eigenaar: "Ik vind het vervelend dat ik zelf een MCC moet kiezen en dan alle klanten aan moet zetten. Dit
moet automatisch gaan." Code: `lib/tenancy/google-automatisch.ts` (de ontdekking), `besluitMccAutomatisch` en
`voegGoogleKlantToe` in `lib/tenancy/google-accountkeuze.ts`, het geheugen in `lib/tenancy/google-geheugen.ts`,
migratie 124 (GEDRAAID op 9 december 2026). Tests: `lib/tenancy/__google_automatisch_test.ts`.

### De keten

```
OAuth-callback (ongewijzigd)        Instellingen (direct erna)                        Elk uur (per tijdzone)
  bewaarKoppeling                     POST /api/connections/google-ads/automatisch      :02 /api/cron/google-ontdekking
  bepaalMccNaKoppelen (8 s)  ──▶      MCC nog leeg? opnieuw beslissen; ontdekking;      per bureau, 00:00-01:00 lokaal:
  redirect google_mcc=<uitkomst>      eerste sync: planEersteSync, in after()            ontdekking (aanleiding nacht)
                                                                                       :07 /api/sync/cron, per account
                                                                                       01:00-03:00 lokaal
```

Het tijdstip van de ontdekking (`ONTDEKKING_SCHEMA` in `lib/sync/quotum.ts`, met de reden): sinds 11 december 2026
(taak 33, nachtsync per accounttijdzone) elk uur gepland, per bureau één keer per lokale dag in het uur vóór zijn
nachtsync (00:00-01:00 in de tijdzone van het bureau, sinds het besluit van de eigenaar later die dag om de nachtsync
op 01:00-03:00 te zetten; eerst 02:00-03:00; `ontdekkingKeuze` in `lib/sync/nacht-tijdzone.ts`). Van 9 tot 11
december om 08:05 UTC, na de reset van het Google-dagquotum en klaar vóór de toenmalige dagsync van 08:15 UTC.
Tot de merge met de quotumreparatie van main (9 december 2026) stond hij op 04:40, vóór de toenmalige nachtsync van
05:00; dat lag vóór de reset.

De callback is byte-identiek gebleven: de automatische stap is een aparte aanvraag die Instellingen zelf doet
(één keer per paginalading, na `google_mcc` = automatisch, behouden, geen of onbekend). Een fout daarin raakt de
koppeling per constructie niet. Sluit iemand de pagina eerder, dan doet de nacht het.

### Het MCC

`besluitMccAutomatisch` (puur), de eerste regel die past:

| # | Situatie | Uitkomst |
|---|---|---|
| 1 | er stond al een MCC | exact `besluitMcc`: behouden / onbekend / vorige_onbereikbaar (nooit vervangen) |
| 1b | de gebruiker koos bewust "geen MCC" (stand `mcc_bron` gebruiker, mcc null) | geen, niets schrijven |
| 2 | lijst onvolledig (afgekapt of overgeslagen) | kiezen |
| 3 | 0 managers | geen (de accounts van de login zelf) |
| 4-6 | 1 manager | automatisch (`enige`) als er geen eigen klanten zijn, of als elke eigen klant eronder hangt; anders kiezen |
| 7 | 2+ managers zonder volledige hiërarchie | kiezen |
| 8 | precies één top (een manager die onder geen andere toegankelijke manager valt) | die (`hoogste`) |
| 9 | 2+ top | meeste actieve accounts (ENABLED, geen manager, geen test), dan meeste totaal, dan laagste id (`meeste_klanten`) |
| 10 | 0 top (kring) | kiezen |
| 11 | eigen klanten en niet allemaal onder de kandidaat | kiezen |

De hiërarchie (`hierarchieOnderManager`, één Google-operatie per manager, 5 tegelijk) wordt alleen gevraagd bij
2 tot 20 managers, of bij 1 manager met eigen klanten. Instellingen toont welk MCC gekozen is en waarom, met
"Wijzig"; bij `meeste_klanten` ook hoeveel andere top-MCC's de login ziet. Een handmatige keuze (ook "geen MCC")
staat als bron `gebruiker` in de stand en wordt niet overschreven, ook niet bij een nieuwe koppeling (met 124).

### De ontdekking (tabel C)

Per account onder het MCC (zonder MCC: van de login), op id, met de stand tegen `accounts` en het geheugen:

| Stand | Geheugen | Google | Wat er gebeurt |
|---|---|---|---|
| conflict, klant_zonder_account | | | niets automatisch (handwerk) |
| gekoppeld | uitgezet | elke | niets |
| gekoppeld | geen, toegevoegd, verdwenen, niet_actief, overgeslagen | CANCELED/CLOSED | geheugen gesloten |
| gekoppeld | gesloten | CANCELED/CLOSED | niets |
| gekoppeld | verdwenen, gesloten | ENABLED/SUSPENDED | geheugen toegevoegd (hersteld) |
| gekoppeld | verdwenen, gesloten | UNKNOWN | niets |
| gekoppeld | geen (of tegenstrijdig) | ENABLED/SUSPENDED/UNKNOWN | geheugen toegevoegd (al klant) |
| nieuw | overgeslagen, uitgezet | elke | niets (een keuze blijft staan) |
| nieuw | toegevoegd, verdwenen, gesloten | elke | de rij is bewust verwijderd (vrijgeven): geheugen overgeslagen, reden verwijderd; niet opnieuw claimen |
| nieuw | anders | niet ENABLED | niet_actief (status; CANCELED/CLOSED: gesloten) |
| nieuw | anders | testaccount | niet_actief (testaccount) |
| nieuw | niet_actief (niet kostenfout), jonger dan 7 dagen gecontroleerd | ENABLED | niets |
| nieuw | anders (ook niet_actief kostenfout) | ENABLED, geen test | kostencheck: kosten > 0 in de laatste 90 dagen (tot en met gisteren, UTC) -> toevoegen; 0 -> niet_actief geen_kosten; CUSTOMER_NOT_ENABLED -> niet_actief gesloten (met datum); andere fout -> voor deze run niet gecontroleerd, de volgende run probeert opnieuw (geheugen niet_actief kostenfout met datum, alleen voor de volgorde); RESOURCE_EXHAUSTED -> stroomonderbreker, volgende keer |

De kostenchecks gaan op volgorde: nooit gecontroleerd eerst, dan de oudste controle, dan id. Zo houdt een vaste
groep accounts die steeds faalt de rest niet buiten de grens van 150: na een mislukte check staat zo'n account
achteraan, maar de volgende run probeert hem wel weer.

**Bestaande bureaus.** Er is geen overgang (besluit eigenaar 8 december 2026: "Dit moet automatisch gaan").
Een bureau dat al vóór deze bouw zelf klanten koos, houdt die klanten; de eerste run na migratie 124 en elke run
daarna voegen de actieve accounts met kosten toe die nog geen klant zijn, net als bij een nieuw bureau. Alleen
wat een mens oversloeg of uitzette (bron `gebruiker`) blijft eruit. Een account dat bij een ander bureau staat, wordt
sinds 11 december 2026 ook hier een eigen klant (gedeelde accounts); de ontdekking ziet de andere bureaus niet. Voor Tristan Performance betekent dat: de actieve accounts onder het MCC die vandaag geen klant
zijn, worden bij de eerste run na migratie 124 klant. Wie dat vooraf wil zien: de droge run
(`/api/cron/google-ontdekking?agency_id=<id>&dry_run=true`, lokaal, kost Google-operaties, schrijft niets).
(Na drie reviews is de eerdere overgangsregel weggehaald: elke ronde vond een nieuw gat, zoals een geheugenrij
vóór de eerste run, een mislukte eerste run of een half weggeschreven geheugen.)

Toevoegen gaat alleen via `voegGoogleKlantToe` (één insert, `sops_enabled: false`, 23505 opnieuw gelezen). Vlak
vóór het toevoegen leest de run het geheugen van die accounts opnieuw: klikte iemand intussen "Niet automatisch
toevoegen", dan gaat dat voor. Een automatische schrijfactie overschrijft nooit een rij met bron `gebruiker` en
stand overgeslagen of uitgezet (insert met ON CONFLICT DO NOTHING, een update met een voorwaarde).

**Verdwenen.** Alleen met een volledige lijst met minstens één account: een eigen klant die er niet meer in
staat, wordt `verdwenen` (zonder MCC: een gesloten account dat Google als CUSTOMER_NOT_ENABLED teruggeeft,
`gesloten`). Massarem: meer dan 2 en meer dan de helft van de eigen klanten die nog in de sync staan (niet al
uitgezet, verdwenen of gesloten; anders kwam na een MCC-wissel een halve lijst door de rem) -> niets markeren,
`verdachtVerdwenen` (Instellingen zegt het, met de weg: uitzetten; het getal staat ook in de stand,
`verdacht_verdwenen`, zodat het na een nachtrun en na een herlading zichtbaar blijft). Een bevestigde MCC-wissel (`wijzigMcc` met
`bevestig`) markeert de klanten die de gebruiker zag meteen als verdwenen (bron gebruiker), zodat de rem niet
blijft hangen. Een rij in `accounts` wordt nooit verwijderd of gewijzigd. Gemarkeerd (uitgezet, verdwenen,
gesloten) betekent: blijft in de zijbalk, maar `synckandidaten({ alleenActief: true })` laat hem weg uit de
nachtsync, de datastandbanner en Code Rood. De knop "Nu synchroniseren" werkt wel.

### De beperkte modus (zonder migratie 124)

| Waar | Met 124 | Zonder |
|---|---|---|
| na koppelen | volledig | alleen met een verse koppeling (10 minuten) en hoogstens eens per 10 minuten per serverproces; alleen toevoegen als het bureau nog geen Google-klant had; anders niets (`beperkt: geen_geheugen`) |
| Opnieuw zoeken, MCC gewijzigd | volledig, met de rem | niets (`geen_geheugen`): geen rem in de database, dus geen Google-operaties (quota) |
| nacht | volledig | niets toevoegen, niets markeren, geen Google-operaties (`geen_geheugen`) |
| synckandidaten | filter | geen filter (het gedrag van daarvoor) |
| overslaan / uitzetten | onthouden | overslaan zoals vroeger; uitzetten "Uitzetten kan nog niet: de database mist migratie 124." |
| Instellingen | samenvatting, ook na een herlading (uit de stand) | de samenvatting van die run, zonder "vannacht verder", plus de melding dat onthouden en 's nachts bijhouden pas na de aanpassing kan |

Een leesfout op het geheugen die geen ontbrekende tabel is, telt als "zonder" (fail closed), met
`database_fout`.

### Quota (Explorer: 2.880 operaties per dag, platformbreed)

Gemeten met de nep-API van de kettingtest (T-AQ1): een eerste sync (13 maanden, dagpad) kost 220 searchStream-
verzoeken plus 2 per actieve PMax-campagne; een gewone nachtsync 44 plus 2 per PMax-campagne. Sinds de
quotumreparatie van main (9 december 2026) meet de eerste sync 188 (begrensde regio-inhaalslag; 220 blijft de
bovengrens: 219 tot 11 december 2026, +1 voor de Auto-Apply-abonnementen, migratie 141) en kost een PMax-campagne twee verzoeken in plaats van één (de zoekcategorieën, 1 + 2N per account).
Met migratie 127 (de conversieacties, blok C6 van de maandanalyse) komen er per sync twee verzoeken bij: de
nachtsync meet dan 46; met de afronding blijft `OPERATIES_PER_NACHTSYNC` gelijk. Met marge en 20 aangenomen PMax-campagnes: `OPERATIES_PER_SYNC` 304, `OPERATIES_PER_NACHTSYNC` 100 (waren 284 en
80); sinds 12 december 2026 328 en 124: de PMax-plaatsingen vragen per maand, op een volle nacht tot 25 vragen per PMax-account (`OPERATIES_PMAX_PLAATSINGEN_EXTRA` 24). Daaruit:

- **De eerste sync overdag: één mechanisme.** Na automatisch toevoegen gaat de server via dezelfde
  `planEersteSync` als na handmatig toevoegen (`lib/sync/eerste-sync.ts`, sinds de merge van 8 december 2026; de
  eerdere reeks in de browser, hoogstens 2 na elkaar, is weg). `automatischNaKoppelen` geeft de toegevoegde
  klanten, de duurste eerst (`eersteSyncVolgorde`); planEersteSync start er per aanvraag hoogstens 3, platformbreed
  3 tegelijk en `OVERDAG_SYNCS_PER_DAG` = 6 per quotumdag samen met de handmatige syncs, in `after()` van de route
  (maxDuration 400 s; de ontdekking krijgt de eerste 100 s, en daarna blijft er net als in de accounts-route
  minstens 120 s over om na de marge van 130 s nog een sync te starten: met 300 s ging de derde klant na twee
  syncs van een paar minuten stil naar de nacht, terwijl het scherm al "loopt" had gezegd). Wat niet past, gaat met de reden naar de nacht; het
  blok Automatisch zegt het met `eersteSyncTekst`. 's Nachts en bij een droge run plant de ontdekking geen eerste
  sync: de nachtsync per accounttijdzone neemt ze mee (tot 11 december 2026 de dagsync van 08:15 UTC).
- `MAX_EERSTE_SYNCS_PER_NACHT` = 2 (30% van 2.880 gedeeld door 304; was 3 met 284): de dagsync neemt platformbreed
  hoogstens twee NOOIT GEPROBEERDE
  klanten mee (`begrensEersteSyncs`, geen `last_successful_sync_at` en geen `last_sync_at`); de rest staat de
  volgende nacht weer vooraan. Een klant die al eens geprobeerd is maar nooit slaagde (of alleen deels: partial
  zet `last_successful_sync_at` niet) telt niet mee, anders namen dezelfde falende klanten elke nacht alle
  plaatsen in en kwam een nieuwe klant nooit aan de beurt.
- **Gedragswijziging van het handmatige scherm.** `syncBelofte` en "Nu synchroniseren (alle n)" (alleen nog voor
  klanten die de server niet zelf inplande) volgen deze grenzen: de knop voor alle nieuwe klanten staat er tot
  `OVERDAG_SYNCS_PER_DAG` = 6 (was 10), en vanaf 3 klanten belooft de tekst niet meer "de volgende dagelijkse synchronisatie" maar
  "de komende dagen" (was 20; ook in `eersteSyncTekst`). Bewust: anders belooft het scherm wat de quota niet
  toelaat. Boven het maximum zegt de tekst "alle na elkaar kan tot 6" (de reeks loopt na elkaar).
- `MAX_KOSTENCHECKS_PER_NACHT` = 150 (platformbreed), 150 per run per bureau; een RESOURCE_EXHAUSTED stopt de
  kostenchecks meteen.
- `MAX_ONTDEK_OPERATIES_PER_NACHT` = 300: alle Google-operaties van de nachtelijke ontdekking samen, de lijsten
  (met MCC 1 per bureau, zonder MCC 1 plus 1 per bekeken account, tot `LIJST_MAX_OPERATIES` = 101) plus de
  kostenchecks. Een bureau start alleen als zijn duurste lijst nog past; de rest is "doorgeschoven". De volgorde
  is de oudste run of poging eerst; ook een bureau dat 's nachts op "MCC kiezen" blijft staan, legt een poging
  vast (fout "eerst een MCC kiezen") en schuift zo achteraan. Zonder die poging namen twee zulke bureaus met een
  grote login elke nacht als eerste het budget en kwam een bureau erachter nooit aan de beurt.
- `BESTAANDE_KLANTEN_BINNEN_QUOTA` = 1 (was 0 met 3 eerste syncs per nacht, 14 met de browserreeks van 2 per
  koppeling): wat er na 6 syncs overdag, 2 eerste syncs per dagsync en de ontdekking overblijft voor de gewone
  dagsync van bestaande klanten, conservatief gerekend (304 per eerste sync, 100 per dagsync). Met de gemeten aantallen zonder PMax (meting van 9 december 2026: 219 en 44)
  is het ongeveer 13. Tristan Performance heeft er al 29. **Besluit nodig**, zie open vraag A6.
- De rem: een run (koppelen, MCC gewijzigd, Opnieuw zoeken) hoogstens eens per 10 minuten per bureau, voor elke
  aanleiding. De aanleiding komt uit de body; alleen wat de server zelf kan bewijzen gaat erlangs: `koppelen` als
  de koppeling vers is (`connected_at` of `last_refreshed_at` binnen 10 minuten) en er sinds die koppeling nog geen
  run was, `mcc_gewijzigd` als de MCC-keuze verschilt van die van de laatste poging: het MCC
  (`laatste_poging_mcc`) of de bron van de keuze (`laatste_poging_mcc_bron`). Zo gaat bewust "geen MCC" (PUT
  `/mcc` met null, bron gebruiker) erlangs na een poging zonder MCC die op "MCC kiezen" bleef staan; hetzelfde
  MCC nog eens opslaan niet. Zonder migratie 124 fail closed (zie de beperkte modus). Na de derde review telt
  elke POGING (`laatste_poging_at`), niet alleen een geslaagde run: de poging wordt vastgelegd vóór er iets naar
  Google gaat, dus ook een uitkomst die niets wegschrijft (MCC kiezen, geen accountlijst) en een tweede klik
  tegelijk vallen onder de rem.

### Open vragen voor de eigenaar (met de standaard die nu geldt)

- **A1. Wie het eerst komt** (open vraag 5 hierboven): GESLOTEN op 11 december 2026 (gedeelde accounts). Er wordt
  niets meer vastgelegd tegen andere bureaus: elk bureau krijgt een eigen klant op wat zijn MCC ziet. De teller
  `anderBureau` en de kolom `google_ontdekking_stand.ander_bureau` (124) worden niet meer geschreven of gelezen. Een
  verwijderde rij wordt nog steeds niet automatisch opnieuw toegevoegd (reden `verwijderd`).
- **A2. De overgang**: besloten (8 december 2026), er is er geen. Zie "Bestaande bureaus" hierboven.
- **A3. Demobureaus** (slug `demo` of `demo-...`, zoals het bureau met slug `demo-portfolio` dat live een actieve
  koppeling zonder MCC heeft): daar gebeurt niets automatisch, na koppelen niet en 's nachts niet.
- **A4. De rol `it`** (open vraag 4 hierboven) mag ook nu klanten laten toevoegen, uitzetten en aanzetten.
- **A5. Een account dat steeds faalt bij de kostencheck**: voor die run "niet gecontroleerd", de volgende run
  probeert opnieuw; de datum (`niet_actief` reden `kostenfout`) zet hem alleen achter de accounts die nog nooit of
  langer geleden gecontroleerd zijn. Een klant die al eens geprobeerd is maar nooit slaagde, telt niet meer als
  eerste sync in de nacht.
- **A6. De quota.** De meting is met nep-data; een echt account met veel PMax-campagnes kost meer. Sinds de
  merge met de eerste sync van main (dagplafond 6 syncs overdag, per quotumdag, platformbreed) staat het overdag
  per dag in de rekensom, niet meer per koppeling. Conservatief gerekend blijft er dan op Explorer-toegang GEEN
  ruimte over voor de gewone dagsync van bestaande klanten (`BESTAANDE_KLANTEN_BINNEN_QUOTA` = 1); met de
  gemeten aantallen zonder PMax ongeveer 13, en Tristan Performance heeft er al 29. Richtingen: Basic-toegang,
  het dagplafond overdag verlagen (`OVERDAG_SYNCS_PER_DAG`), of minder eerste syncs per nacht
  (`EERSTE_SYNC_NACHT_AANDEEL`). Na de eerste nacht het verbruik in de Cloud Console naast 2.880 leggen. NIET in
  de rekensom: (b) overdag per run tot 2 x 101 lijstoperaties (zonder MCC vraagt het MCC-besluit de lijst nog
  eens), 20 hiërarchievragen en 150 kostenchecks, door de rem hoogstens eens per 10 minuten per bureau; (c) GET
  mcc en GET accounts zonder MCC: tot 101 per keer (open vraag 7 hierboven).

### Alleen met server, browser of database te bewijzen

1. Migratie 124 draaien (met akkoord), dan lezen: beide tabellen, RLS aan, geen rechten voor authenticated;
   `scripts/gates.sh database` (rls-aan) groen.
2. Een echte OAuth-ronde (Tristan Performance: `behouden`): POST automatisch na de redirect, de samenvatting
   klopt met Google; eerst de droge run hierboven om te zien wat er toegevoegd, gemarkeerd en overgeslagen zou
   worden.
3. De GAQL live: `customer_client` zonder WHERE onder een MCC met sub-MCC's, en `metrics.cost_micros FROM
   customer` met `segments.date BETWEEN` onder het MCC en rechtstreeks.
4. Hiërarchie live: een sub-MCC onder een hoofd-MCC (`hoogste`), twee losse (`meeste_klanten`).
5. De eerste sync na automatisch toevoegen: in de Vercel-logs `[eerste-sync] bureau ...` na de POST automatisch,
   en `sync_runs` met `triggered_by = 'eerste_sync'` voor hoogstens 3 klanten (de duurste), binnen de 400 s van
   de route.
6. De ontdekking in de Vercel-logs in het uur vóór de nacht van het bureau (00:xx lokaal), daarna de nachtsync van
   01:07 lokaal met de uitgestelde eerste syncs (`nachtplanning` in het antwoord van de cron).
7. 390 px op `/settings` met de lijsten "Niet actief", "Overgeslagen" en "Gemarkeerd"; `check-kaartoverloop.mjs` en de lint-ratel. Stap 2 (de handmatige keuze) toont geen accounts die
   al in "Niet actief" of "Overgeslagen" staan; het MCC staat alleen in het blok Automatisch.
