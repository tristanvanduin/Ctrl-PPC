# Gedeelde accounts tussen bureaus

## Het besluit (eigenaar, 11 december 2026)

Eerste besluit: "Als meer bureaus toegang hebben tot 1 account mogen alle bureaus die klant zien, maar alleen met de
data die in dat bureau is opgehaald. Stel het account is al 3 jaar bij bureau A, dan zijn er al 3 jaar analyses gedraaid
en data. Dan mag bureau B deze history niet zien, die moet van dag 1 de analyses doen."

De open vragen daarna, letterlijk beantwoord:

- "als het account in je mcc zit mag je de google data ophalen, maar je mag niet de inzichten die ctrl ppc heeft voor
  dat specifieke account bij bureau a zien."
- "Mag B weten dat het gedeeld is? Nee zeker niet."
- "Elk bureau betaalt voor zijn eigen klanten. Maakt niet uit of er dubbele klanten tussen staan."
- "Het platform verplaatst geen accounts. Als je via google de data binnenhaalt is dat waar jouw account op ctrl ppc
  toegang tot hebt... nooit verplaatsen, alleen de API uitlezen waar dat MCC toegang tot heeft. Ongeacht of er iets
  dubbel staat."
- "Alle learnings gaan ook niet over van bureau A naar bureau B... Dat is gewoon privé en is op bureau niveau
  opgeslagen, niet op klant niveau."

## Hoe het werkt (gebouwd 11 december 2026)

**Een klant is (bureau, extern account).** Bureau B krijgt voor een Google-account dat al bij A staat een EIGEN klant:
een eigen `client_id`, een eigen rij in `accounts`, eigen syncdata (met het token en het MCC van B), eigen analyses,
taken, notities, klantfeiten, indelingen, bestanden en imports, vanaf dag 1. Alles in Ctrl PPC hangt aan `client_id`
(syncdata, analyses, geheugen, bestanden in storage onder `<client_id>/`, instellingen); onder het id van B is nooit iets
van A geschreven. De scheiding zit in de sleutel, niet in een filter dat iemand kan vergeten.

### Het klant-id

| Klant | Klant-id |
|---|---|
| Van vóór 11 december 2026 | `gads-<klantnummer>`, ongewijzigd (geen datamigratie) |
| Elke nieuwe Google-klant, elk bureau, gedeeld of niet | `gads-<klantnummer>-<bureausleutel>` |

De bureausleutel is het begin van het bureau-id (8 hex-tekens; bij een botsing met een ander bureau 12, dan 32).
Deterministisch, en niets wat B niet al weet. Eén bouwfunctie: `googleKlantIdVoorNieuweKlant` in
`lib/tenancy/google-klant-id.ts`; daar staat ook het patroon (`GOOGLE_KLANT_ID_RE`) voor de tekstfilters.

Waarom ELKE nieuwe klant en niet alleen het tweede bureau: het klant-id staat in elke URL (`/client/<id>`). Kreeg alleen
een tweede bureau een achtervoegsel, dan zag B aan zijn eigen id dat het account al ergens anders stond. Waarom geen
willekeurig id: de herkenning (tekstfilters, demo, toetsset, eindtoets) leunt op het voorvoegsel `gads-`.

**Nooit afleiden.** Het klantnummer staat in `accounts.external_id` (`externAccountId`, `klantVanId`; in de browser
`KlantInLijst.googleAdsCustomerId`). `/api/google-ads/client-data` neemt `client_id`, `/api/google-ads/overview` neemt
`clientIds` (en elk account in het antwoord draagt zijn `clientId`), de zoektermanalyse alleen `client_id`. Topbalk,
feed en scorebord kiezen Google-klanten op `googleAdsCustomerId`, niet op het voorvoegsel.
`lib/__geen_klantid_afleiding_test.ts` faalt op een nieuwe afleiding (`` `gads-${ ``, `replace("gads-")`,
`startsWith("gads-")`) buiten de lijst met reden.

### Toevoegen: handmatig en automatisch

`rijenVoorIds` en `standVan` (`lib/tenancy/google-accountkeuze.ts`) kijken alleen naar rijen van het EIGEN bureau; het
filter staat in de database-query, zodat ook het aantal lezingen niet verschilt. Een account dat bij een ander bureau
staat, is voor dit bureau `nieuw`. De stand en de uitkomst `ander_bureau`, de teller `anderBureau` van de ontdekking,
de zin ", N bij een ander bureau", het waarschuwingsblok in Instellingen en de bevestiging "kan een ander bureau daarna
niet meer toevoegen" zijn weg. De automatische ontdekking (`lib/tenancy/google-automatisch.ts`) voegt toe wat het MCC
van het bureau ziet, ongeacht A. Er wordt nooit iets verplaatst. `google_ontdekking_stand.ander_bureau` (124) wordt
niet meer geschreven of gelezen (default 0).

### Meta, LinkedIn en Microsoft

"Bezet" geldt alleen binnen het eigen bureau: met migratie 142 leest `leesKoppelRijen` alleen de koppelingen van de
eigen klanten (anders ontbrak het account van A in de lijst "vrij" en in de voorstellen van B: een signaal door
afwezigheid), en de oude koppelweg (`oudeWegGeblokkeerd`) weigert alleen op het grootboek van het eigen bureau. In de
database maakt migratie 142 de unieke indexen van 137 per bureau (zie hieronder). Zonder 142 (`perBureauKoppelen`
false) leest `leesKoppelRijen` nog over alle bureaus, zie "Migratie 142".

**Eigen syncdata, ook bij de kanalen.** De entiteittabellen die de sync vult (campagnes, campagnegroepen, advertentie-
groepen, ads, creatives, leadformulieren, de beeldanalyse van Meta-creatives) hadden een primaire sleutel op het id van
het platform alleen. Twee klanten op hetzelfde account deelden dan één rij, en de upsert zette die op de klant die het
laatst synct: A verloor door de sync van B zijn campagnenamen en budgetten, en B zag aan het verdwijnen dat er een
tweede eigenaar was (review 11 december 2026). Migratie 142 zet client_id in die sleutels (punt 0), en de code upsert
op de primaire sleutel, zonder onConflict (`lib/sync/kanaal-runs.ts`, `lib/microsoft/sync.ts`, de beeldanalyse), zodat
dezelfde code vóór en na 142 klopt. Bewust gedeeld: `linkedin_urn_labels` (namen van LinkedIn-taxonomieën, geen
accountdata). De metriektabellen `meta_metrics` en `linkedin_metrics` hangen aan `accounts.id` en zijn al per klant. Voor
Google speelde het niet: elke Google-sleutel bevat client_id. Toets: `lib/sync/__entiteit_per_klant_test.ts`, eis 14
van `scripts/proef-142`.

### Geen signaal

B krijgt geen enkel signaal dat het account elders staat: geen "ander bureau", geen 409 "bezet" (met 142), geen andere
tekst, volgorde of timing. Getoetst: T-L4 en T-K14 (`lib/tenancy/__google_accountkeuze_test.ts`: hetzelfde antwoord en
evenveel lezingen met en zonder de klant van A), T-AO1b (`__google_automatisch_test.ts`: dezelfde ontdekking), X1 tot
X6 en OW3b (`lib/kanaal-koppelen/__kanalen_route_test.ts`).

### De sync en het quotum

Per klant, met het token en het MCC van het bureau van die klant (`googleToegangVoorKlant`, zo was het al). Twee bureaus
op één account zijn twee syncs, twee keer de operaties, twee keer de eerste historie bij Google (elk met de eigen
toegang; dat is geen data van A, B ziet die historie ook zelf in Google Ads). Bewust geen ontdubbeling: gedeelde ruwe
data zou precies de scheiding breken. "Elk bureau betaalt voor zijn eigen klanten."

### Tellingen over bureaus heen

| Plek | Wat | Waarom |
|---|---|---|
| God View (`lib/benchmark/god-view-data.ts`), de churn per segment, de benchmarkdekking | een account telt één keer (`lib/benchmark/gedeeld.ts`): per kanaal (Google, Meta, LinkedIn, Microsoft) en extern account het oudste exemplaar, na het filter op opt-in en afbakening | anders twee keer in de mediaan en als twee bureaus in de k-anonimiteitsdrempel |
| God View-context in de analyses (ook de PDF), de kanaalgaten | de pool volgt het BUREAU van de klant (`poolVoorBureau`): voor een account dat dat bureau zelf heeft alleen zijn eigen exemplaren (ook als het zelf niet meedoet), voor de rest het oudste | elke klant van B ziet dezelfde celtelling, gelijk aan die zonder A; de analyse van B leest nooit de kopie van A. Review 11 december 2026: per vragende KLANT kiezen gaf twee klanten van B in één segment een andere telling ("n accounts / n bureaus"), en dat verschil verraadde het gedeelde account |
| De publieke platformteller (`/api/public/platform-pulse`, `lib/marketing/platform-pulse.ts`) | alles per klant, dus per bureau: actieve klanten, spend, analyses, getoetste hypotheses | een bureau kan dit getal zelf waarnemen (publiek, zonder sessie, live). Eén keer tellen verraadde het: voegt B een account toe dat A al heeft, dan stijgt de teller na de eerste sync niet (delta 0 in plaats van +1 en de eigen spend), en stopt A, dan daalt hij niet (review 11 december 2026). De klant van B is een echte, eigen klant ("Elk bureau betaalt voor zijn eigen klanten"). Eén adverteerder tellen kan alleen na een besluit van de eigenaar, en afronden of vertragen dekt een delta van 0 niet af |
| Code Rood, kosten (`llm_usage`), uitgavenplafond, quotum, macrotrends en churn per bureau, datastand, God Mode, segmentatie | per bureau (dubbel) | elk bureau synct, analyseert en betaalt zijn eigen klant |
| De leerlaag (`agency_memory_events`, `sprint_hypotheses`, trackrecord, `agency_analysis_output`, portfolio-synthese) | per klant of per bureau; niets gaat van A naar B | "Dat is gewoon privé en is op bureau niveau opgeslagen" |

De anonieme cross-bureau laag (God View, macrotrends) blijft toegestaan ("altijd aan, anoniem"): een cel toont alleen
een mediaan boven de drempels, nooit een account.

### Migratie 142 (GEDRAAID op 12 december 2026)

`scripts/migrations/142_gedeelde_accounts.sql`, in gewone taal:

0. (vóór de rest, in dezelfde transactie) De elf entiteittabellen van Meta, LinkedIn en Microsoft krijgen client_id in
   hun primaire sleutel, zie "Eigen syncdata, ook bij de kanalen".
1. In `accounts` kan een extern account binnen één bureau en bron maar één keer voorkomen; tussen bureaus mag het.
2. De drie koppeltabellen (Meta, LinkedIn, Microsoft) krijgen een kolom met het bureau van de klant. Een trigger vult
   hem altijd uit `accounts` (wat de aanroeper meegeeft telt niet), en verandert het bureau van een klant, dan volgt
   hij mee.
3. "Een account bij een klant" geldt daarna per bureau, in de koppeltabellen en in het grootboek.
4. Geen bestaande rij in `accounts` verandert. Idempotent, één transactie, met de terugweg in de kop.

**Volgorde: eerst de deploy van deze code, dan 142.** Niet andersom: de oude code upsert de LinkedIn- en
Microsoft-entiteiten (sync) en `meta_creative_visual_features` (beeldanalyse) met onConflict op het platform-id alleen,
en na punt 0 past daar geen sleutel meer bij (42P10). De code van deze bouw werkt met en zonder 142. **Na 142 niet
terugrollen** naar een deploy van vóór deze bouw (ook geen instant rollback in Vercel): draai eerst punt 0 terug (alleen
als geen id bij twee klanten staat), of rol alleen de database terug en laat de code staan.

Zonder 142 (de beperkte modus): Google werkt volledig (het eigen klant-id botst niet tussen bureaus). Bij de andere
kanalen houdt de index van 137 een tweede bureau op hetzelfde account tegen, en daarom leest de code de koppelingen dan
nog over alle bureaus, zoals vóór deze bouw (`perBureauKoppelen` in `lib/kanaal-koppelen/opslag.ts`, herkend aan de kolom
agency_id; review 11 december 2026). Per bureau gelezen bood het scherm B het account van A eerst aan en weigerde het
daarna met "Dit account is al aan een andere klant gekoppeld": een sterker signaal dan vroeger. Wat zonder 142 overblijft,
is het signaal van vóór deze bouw: het account van A ontbreekt in de lijst "vrij" en in de voorstellen van B. Daarom kort
na de deploy draaien. Live hingen er op 11 december 2026 geen actieve kanaalkoppelingen. Proef:
`bash scripts/proef-142/proef.sh` (wegwerp-Postgres, 137 en dan 142 twee keer, met twee zelftesten: met de indexen van
137 moet hij falen op eis 4, en 142 zonder punt 0 op eis 14). Toets van de code zonder 142: X5 en X7 in
`lib/kanaal-koppelen/__kanalen_route_test.ts`.

### Toetsen

- `lib/tenancy/__gedeelde_accounts_test.ts`: B krijgt een eigen klant, A ongemoeid en voor A verandert niets; geen
  lezing met het id van B (dashboard, logboek met analyses, voorstellen, hypothesen, notities, Code Rood en syncruns,
  klantfeiten) geeft iets van A; de klantenlijst en de scope van B noemen A niet; de sync draait voor beide met elk het
  eigen bureautoken; het klant-id.
- `lib/tenancy/__google_accountkeuze_test.ts` (T-K2, T-K5a, T-K14, T-L3, T-L4), `__google_automatisch_test.ts` (T-AO1,
  T-AO1b), `lib/kanaal-koppelen/__kanalen_route_test.ts` (X1 tot X6, OW3b), `lib/benchmark/__gedeeld_test.ts`,
  `lib/eval/__echte_testset_test.ts` (een kopie van een eindtoets-account is ook eindtoets), `lib/sync/__entiteit_per_klant_test.ts`,
  `lib/__platform_pulse_test.ts` (P-G1 tot P-G4),
  `lib/__geen_klantid_afleiding_test.ts`, `scripts/proef-142/proef.sh`.

## Wat open blijft

- **Migratie 142 draaien** (akkoord eigenaar), kort na de deploy (niet ervoor, zie "Migratie 142").
- **rls-scheiding met twee bureaus op één account.** De databasepoort (`scripts/gates.sh database`) maakt proefgebruikers
  in twee bureaus; een geval met hetzelfde account bij beide is nog niet toegevoegd. De RLS-grens zelf
  (`app_zichtbare_klanten()`) is per `client_id` en verandert niet.
- **Een markering "gedeeld" voor de platformbeheerder** in God Mode en de datastand is niet gebouwd (optioneel; per
  bureau tellen is daar juist).
- **Ontkoppelen bij A en hetzelfde Google-login bij B** (`lib/tenancy/koppelingen.ts`): koppelen twee bureaus met
  DEZELFDE Google-login en ontkoppelt A, dan trekt Google het token in, ook voor B. Dat gaat over de login, niet over
  het advertentieaccount; een bekende beperking.
- **`ads_change_history`** toont in B's dashboard ook wijzigingen van de mensen van A ("nieuwe gebruiker" in Code Rood).
  Dat is Google-data uit B's eigen MCC (toegestaan), en B ziet het ook in Google Ads zelf.

## Het lek dat er was (gerepareerd 11 december 2026, in twee rondes)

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

