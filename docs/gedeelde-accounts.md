# Gedeelde accounts tussen bureaus

Besluit eigenaar (11 december 2026): "Als meer bureaus toegang hebben tot 1 account mogen alle bureaus die klant zien,
maar alleen met de data die in dat bureau is opgehaald. Stel het account is al 3 jaar bij bureau A, dan zijn er al 3 jaar
analyses gedraaid en data. Dan mag bureau B deze history niet zien, die moet van dag 1 de analyses doen." De kans is
klein; dit document legt vast hoe het nu werkt, wat het risico is, en hoe het moet worden. Gebouwd is alleen de
reparatie van het lek dat er wel was (zie "Het lek dat er was"); de rest is ontwerp.

## Huidige stand (11 december 2026)

**Eén Google Ads-account is één klant, platformbreed.** Een Google-klant krijgt `client_id = 'gads-<customer id>'`
(`klantIdVanGoogleKlant`, `lib/tenancy/google-accountkeuze.ts`). `accounts.client_id` is uniek
(`accounts_client_id_key`), en een klant hoort bij precies één bureau (`accounts.agency_id`). Alle data hangt aan
`client_id`: de syncdata (`ads_*`, `google_ads_*`, de dagtabellen), de analyses (`generation_jobs`, `sop_*`,
`second_opinion_runs`), het geheugen (`klantfeiten`, `client_notes`, `sprint_hypotheses`), de bestanden
(`client_files`, de map `<client_id>/` in storage) en de instellingen (`client_settings`). Elke lezing toetst de klant
tegen de scope van de gebruiker (`vereisKlantToegang*`, `canAccessClient`; RLS via `app_zichtbare_klanten()`), en de
scope volgt het actieve bureau (`lib/auth/scope.ts`).

**Wat er gebeurt als bureau B hetzelfde Google-account toevoegt.** Wie het eerst komt, legt het account vast.
- Handmatig (Instellingen): `standVan` vindt een rij met `client_id` `gads-<id>` of `external_id` `<id>` bij een ander
  bureau en geeft `ander_bureau`; `voegGoogleKlantToe` doet niets. Botsen twee bureaus tegelijk op de unieke sleutel
  (23505), dan leest de server de rij opnieuw en geeft hetzelfde. De melding noemt het andere bureau niet.
- Automatisch (`lib/tenancy/google-automatisch.ts`, na koppelen en 's nachts): telt het account als `anderBureau` en
  claimt het nooit.
- Vrijgeven is handwerk van het platform (de rij van het verkeerde bureau verwijderen, met zijn klantdata).

**Meta, LinkedIn en Microsoft.** Migratie 137 zet een unieke index op het account in het grootboek
(`kanaal_koppelingen_een_klant_per_account`: `(platform, account_id) where stand = 'gekoppeld'`) en in de koppeltabellen
per klant (`meta_connections`, `linkedin_connections`, `microsoft_connections`). Een account dat al bij een klant hangt
(ook van een ander bureau), is voor B "bezet": de matcher biedt het niet aan (`accountBezet` in
`lib/kanaal-koppelen/matrix.ts`), de oude weg per klant weigert met `AccountBezetFout` ("al aan een andere klant
gekoppeld", zonder te zeggen welke). De catalogus komt alleen uit de eigen bureaukoppeling (`*CredentialsVoorBureau`).

**Google-credentials.** Per bureau, zonder terugval op het platform sinds 8 december 2026 (`googleToegangVoorKlant`):
de sync van een klant gebruikt het token van het bureau van die klant.

## Het risico: lekt er nu iets?

**De historie van A: nee.** B krijgt het account niet: geweigerd (`ander_bureau`, of "bezet"). Er is geen weg waarop B
een klant krijgt die naar de `client_id` van A wijst, en alle data, analyses en bestanden staan onder die `client_id`.
De Second Opinion, de analyses en de exports toetsen de klant tegen de scope. Nagelopen op 11 december 2026: geen
lezing van syncdata op een account-id in plaats van een `client_id` (alleen `accounts.id`, ook per klant).

**Wat B wel leert:** dat het account elders in Ctrl PPC staat (het bestaan, niet bij wie en niet wat). Dat hoort bij
"wie het eerst komt" en verdwijnt met het ontwerp hieronder.

**Het gevolg voor B is dus geen lek maar een blokkade:** B kan een klant die het met A deelt helemaal niet in Ctrl PPC
krijgen. Dat is wat het besluit wil veranderen.

### Het lek dat er was (gerepareerd 11 december 2026, in twee rondes)

Niet via Google, maar via de **omgevingsterugval van de andere kanalen**: het token van het platform in Vercel
(`META_ADS_ACCESS_TOKEN`, `LINKEDIN_REFRESH_TOKEN`, `MICROSOFT_ADS_REFRESH_TOKEN`). Dat token ziet de
advertentieaccounts van het platform en van iedereen die het platform toegang gaf, ook accounts die in Ctrl PPC aan
niemand (meer) gekoppeld zijn: de unieke index van 137 geldt alleen koppelingen die niet `disabled` zijn, dus een
account dat A ontkoppelde is weer vrij. Drie wegen:

1. **De oude koppelroute** (`POST /api/kanaal-koppeling`) toetste alleen de VORM van het account-id. Ook een bureau met
   een eigen koppeling kon zo elk id aan een eigen klant hangen.
2. **`/api/meta-ads`** haalde met het platformtoken de maand-, week- en campagnecijfers (met historie) op van elk account
   dat bij een eigen klant stond (`vereisKlantToegangVoorMetaAccount` toetst alleen dat).
3. **De nachtsync** viel voor een klant van een bureau zonder (of met een ingetrokken) koppeling terug op het
   platformtoken (`geheimVoorKlant` gaf dan null, en `*CredentialsVoorKlant` nam de omgeving). B hoefde na stap 1 dus
   alleen zijn eigen koppeling in te trekken.

De eerste reparatie (commit 841997e) sloot alleen de accountlijst en het koppelen ZONDER eigen koppeling, voor wie
geen platformbeheerder is; de review van 11 december 2026 (C1) liet zien dat wegen 1 tot 3 open bleven. De tweede
reparatie:

- **Geen terugval op het platformtoken meer**, voor niemand en voor geen enkele klant: `metaCredentialsVoorKlant`,
  `linkedinCredentialsVoorKlant` en `microsoftCredentialsVoorKlant` geven zonder bruikbare bureaukoppeling null
  (`lib/tenancy/kanaal-credentials.ts`), de nachtsync slaat zo'n klant over (`terugvalToken: null` in
  `lib/sync/cron-koppeling.ts`), en Instellingen noemt het kanaal dan niet bruikbaar. Zelfde besluit als Google op
  8 december, zonder uitzondering voor een bureau (een uitzondering op bureau-id is een extra pad dat, verkeerd gezet,
  precies dit lek terugzet). Het APP-deel (client id en secret, developer token) mag nog uit de omgeving: zonder token
  van het bureau geeft dat geen toegang.
- **Koppelen eist dat het account in de lijst van het bureau staat** (`accountInLijstBesluit` in
  `lib/sync/kanaal-koppeling.ts`, vóór `koppelKanaal`). Bij Microsoft haalt de route de lijst op onder het
  customer-id uit het verzoek (dat leest de sync straks), anders dat uit de kluis; zonder beide is er geen lijst en
  weigert hij met 422. Tot 11 december 2026 liet "handmatig" elk id door; met de unieke index van migratie 137 kon een
  bureau zo testen of een Microsoft-account bij een ander bureau hangt (409), of het vooraf bezetten.
- **`/api/meta-ads`**: alles behalve de status (die uit de database komt) alleen voor een platformbeheerder, vóór het
  token wordt gelezen.

Toets: `lib/sync/__kanaal_geen_omgevingsterugval_test.ts` (een account buiten de lijst, de credentials met een
omgevingstoken zonder of na intrekken van de bureaukoppeling, de nachtsync, en de poort van `/api/meta-ads`). Live
stonden er op 11 december 2026 geen actieve kanaalkoppelingen (twee rijen, één in `meta_connections` en één in
`linkedin_connections`, allebei `disabled` en van de demo; SELECT op de drie koppeltabellen) en alleen
Google-koppelingen in `agency_connections`: er valt niets weg wat werkte en er is niets op te ruimen.

## Ontwerp: elk bureau een eigen klant per gedeeld account

### Het principe

Een klant is voortaan **(bureau, extern account)**, niet het extern account alleen. Deelt B een Google-account met A,
dan krijgt B een **eigen `client_id`** met eigen syncdata, eigen analyses, eigen geheugen en eigen bestanden, vanaf
dag 1. Niets van A is onder B's `client_id` te vinden, omdat het er nooit onder geschreven is: de scheiding zit in de
sleutel, niet in een filter dat iemand kan vergeten.

### De sleutel

- `client_id` blijft de primaire sleutel van alles. Bestaande klanten houden `gads-<id>` (geen migratie van data).
- Een TWEEDE bureau op hetzelfde account krijgt `gads-<id>-<korte bureausleutel>` (bijvoorbeeld de eerste 8 tekens van
  `agencies.id`), uniek en stabiel. Alternatief: elke nieuwe klant een willekeurig id; dan geldt het
  "nooit afleiden" hieronder overal tegelijk.
- `accounts`: unieke sleutel `(agency_id, source, external_id)` erbij; `accounts_client_id_key` blijft.
- **Nooit meer het customer id uit de `client_id` afleiden.** Plekken die dat nu doen en mee moeten (grep op `gads-`,
  11 december 2026): `lib/api/adapter.ts` (`replace("gads-", "")`), `lib/auth/klanttoegang.ts` (`^gads-`),
  `lib/feed/use-today-feed.ts` (bouwt `gads-<id>` uit de overviewlijst), `lib/google-db/landen-uit-db.ts`,
  `lib/tenancy/google-automatisch.ts` (de toegevoegde id), en de tekstfilters die `gads-\d+` wegpoetsen
  (`maand-v3/format.ts`, `canonicalize.ts`, `entity-identity.ts`, `eval/cijfercontrole.ts`: die moeten ook
  `gads-\d+-\w+` kennen). Het customer id komt uit `accounts.external_id` (`externAccountId`).

### Wat het raakt

| Onderdeel | Wat er verandert |
|---|---|
| Toevoegen (`google-accountkeuze.ts`, `google-automatisch.ts`) | `ander_bureau` wordt "nieuw voor dit bureau": een eigen klant met de nieuwe sleutel. `standVan` kijkt alleen nog naar rijen van het eigen bureau. De melding "staat bij een ander bureau" verdwijnt (en daarmee ook wat B nu leert). |
| Sync (`lib/sync/orchestrator.ts`) | Per klant, met het token van het bureau van die klant (zo is het al). Twee bureaus op één account = twee syncs = twee keer de operaties. De historie in de eerste sync van B komt van Google met B's eigen toegang (zie open punt 1), niet uit de tabellen van A. |
| Quotum (`lib/sync/quotum.ts`, `google-accountkeuze-tekst.ts`) | Elk gedeeld account telt per bureau mee in de nachtsom en de eerste syncs (`MAX_EERSTE_SYNCS_PER_NACHT`). Geen deduplicatie: dezelfde ruwe data delen zou precies de scheiding breken die het besluit vraagt. |
| Wekelijkse laag, Auto-Apply, pakket 1 | Per `client_id`: niets te doen. |
| Kanalen koppelen (137) | De unieke index op het account wordt per bureau: `(agency_id, platform, account_id) where stand = 'gekoppeld'` in `kanaal_koppelingen`, en in de drie koppeltabellen per klant een index die het bureau meeneemt (die tabellen hebben geen `agency_id`: via `accounts`, of een kolom erbij). `accountBezet` in de matcher alleen nog binnen het eigen bureau; `leesKoppelRijen` leest dan alleen de eigen klanten. `AccountBezetFout` alleen binnen het bureau. |
| Geheugen van de ontdekking (124) | Al per bureau (`agency_id, customer_id`): niets te doen. |
| Imports en bestanden (`client_files`, klantfeiten, notities, hypothesen, uploads in storage) | Al per `client_id`: B begint leeg. Een import die op een extern id matcht in plaats van op de klant (nu geen), moet het bureau meenemen. |
| Analyses, Second Opinion, rapporten, Code Rood | Per `client_id`: B begint op dag 1. De trial van de Second Opinion telt per bureau (`bureauVanKlant`): klopt al. |
| God View en benchmarks (`MIN_ACCOUNTS`, `MIN_BUREAUS`) | Een gedeeld account mag niet twee keer meetellen: dedupliceren op `(source, external_id)` vóór het tellen en middelen, en het account bij één bureau rekenen (of bij geen van beide) voor de drempel op het aantal bureaus. |
| Platformoverzichten (Beheer: datastand, kosten, de klantenlijst van het platform) | Twee rijen voor één account, elk met zijn bureau; een zichtbare markering "gedeeld" helpt de platformbeheerder. |
| Privacy | Elk bureau is zelf opdrachtgever; Ctrl PPC verwerkt per bureau apart. Paragraaf 2.2/4 hoeven niet te veranderen; een zin over "hetzelfde account bij twee bureaus wordt apart verwerkt en is niet onderling zichtbaar" maakt het expliciet. |
| Back-up en terugtest | Per `client_id`: niets te doen. |

### Volgorde als het ooit gebouwd wordt

1. Alle afleidingen van het customer id uit `client_id` vervangen door `accounts.external_id` (los nuttig, geen gedrag
   anders).
2. Migratie: `accounts (agency_id, source, external_id)` uniek; de indexen van 137 per bureau.
3. `standVan`/`voegGoogleKlantToe`/de automatische ontdekking: een tweede bureau krijgt een eigen klant.
4. God View/benchmarks dedupliceren; Beheer markeert gedeeld.
5. Een toets met twee bureaus op één account: B ziet nul rijen van A in elke tabel met `client_id`, ook via de API en
   RLS (`scripts/gates.sh database`, rls-scheiding, uitbreiden).

## Open punten voor de eigenaar

1. **Historie van Google voor B.** B's eerste sync haalt, zoals bij elke nieuwe klant, 13 tot 24 maanden historie bij
   Google op met B's eigen toegang. Dat is geen data van A (B ziet die historie ook zelf in Google Ads), maar het is wel
   historie. "Van dag 1" lezen wij als: geen data en analyses uit Ctrl PPC van A. Moet B ook geen Google-historie
   krijgen (alleen vanaf de koppeldatum)? Dat maakt de analyses van B de eerste maanden zwak.
2. **Mag B weten dat het account gedeeld is?** In het ontwerp niet (geen melding). Alleen het platform ziet het.
3. **Kosten.** Twee bureaus op één account kosten twee keer quotum en twee keer analyses; rekent het platform dat per
   bureau, zoals nu?
4. **Vrijgeven.** Blijft het verplaatsen van een klant van A naar B (wisselt het account van bureau) een
   platformhandeling? Met het ontwerp is het zelden nodig: B begint gewoon een eigen klant.
5. **De omgevingsterugval voor Meta, LinkedIn en Microsoft** is weg (11 december 2026). Wil het platform zelf een
   Meta-, LinkedIn- of Microsoft-account in Ctrl PPC, dan koppelt het platformbureau dat zoals elk bureau. De
   omgevingsvariabelen met een token (`META_ADS_ACCESS_TOKEN`, `LINKEDIN_REFRESH_TOKEN`, `MICROSOFT_ADS_REFRESH_TOKEN`)
   gebruikt alleen nog de verbindingstest van Meta in Instellingen (platformbeheerder); ze kunnen uit Vercel zodra die
   test niet meer nodig is.
