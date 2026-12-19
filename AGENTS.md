<!-- BEGIN:nextjs-agent-rules -->
# This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` before writing any code. Heed deprecation notices.
<!-- END:nextjs-agent-rules -->

# Schaal: bouw voor 100 bureaus, 2000 accounts, 500 specialisten

Besluit eigenaar (18 december 2026), letterlijk: "alles moet altijd goed schaalbaar zijn. We bouwen niet voor 1 account
of voor 1 bureau met 10 klanten. We bouwen met het doel van 100 bureaus met wel 2000 accounts erin en 500 specialisten
die inloggen en gebruik maken van de tool."

Aanvulling dezelfde dag: "Deze schaal kan altijd groter worden. Maar het is een indicatie." De getallen zijn dus een
ondergrens om mee te rekenen, geen plafond: een ontwerp dat bij 2000 precies past maar bij 5000 opnieuw moet, schaalt
niet. Liever een ontwerp dat met een instelling (plafond, aantal werkers, venster) of horizontaal meegroeit.

Dat is de ontwerpmaat voor ELK onderdeel, ook als er vandaag 26 klanten zijn. Rekenregel vóór je bouwt: wat doet dit bij
2000 accounts, 100 bureaus en 500 gelijktijdige gebruikers, per nacht en per paginaweergave? Concreet:

- **Geen werk dat lineair met het aantal accounts in één aanroep groeit.** Een cron die alle klanten in één invocatie
  afloopt, een lijst die alle accounts in de browser laadt, een lus met een query per klant (N+1): niet bouwen. Wel: een
  wachtrij met claimen en een plafond, paginering op een unieke volgorde, aggregaten in de database.
- **Elke externe grens heeft een eigen rem in onze code**, ingesteld onder de grens van de aanbieder: Google Ads-operaties
  per dag, OpenRouter (budget en 429), Supabase (verbindingen, statement time-out), Vercel (duur, gelijktijdigheid). Een
  grens van de aanbieder is nooit de plek waar het misgaat; onze rem stelt uit, met een reden, en niets faalt halverwege.
- **Onder last uitstellen, nooit inleveren op kwaliteit**: zelfde model, zelfde stappen, zelfde poorten.
- **Reken het door en zet het erbij.** Een nieuw onderdeel dat per account of per gebruiker werk doet, noemt in zijn kop
  (of in de doc) de rekensom voor 2000 accounts en 500 gebruikers, met de grens die het eerst bereikt wordt. Een getal
  dat alleen voor de huidige 26 klanten klopt (zoals "4 analyses per nacht") is een open punt, geen ontwerp.

# Poorten draaien

Gebruik `scripts/gates.sh` en niet los `npx tsc` / `node scripts/run-tests.mjs` / `npm run build`.

Waarom dat uitmaakt, ook al doet het script hetzelfde:

- **Elke stap staat onder `timeout`.** Een run die blijft hangen kost geen rekentijd die iemand
  mist, maar houdt de sessie open, en elke afronding wekt de assistent met de volledige
  gespreksgeschiedenis erbij. Dat is waar het geld in gaat zitten, niet in CPU.
- **Er kan er maar een tegelijk draaien** (`flock`). Twee gelijktijdige builds schrijven in
  dezelfde `.next` en laten elkaar half af achter; dat heeft eerder een sessie gekost aan het
  najagen van een ontbrekende `required-server-files.json` die niets met de code te maken had.

Draai hem in de achtergrond en wacht op de afronding — nooit twee runs naast elkaar, en nooit
een wachttaak die zelf weer een volgende run start.

## Roep `npx` niet aan in een lus

De testsuite duurde ruim zeven minuten en dat was vrijwel volledig opstarttijd. Gemeten:

| | |
|---|---|
| `npx tsx` op een **leeg** bestand | 2264 ms |
| het tsx-binary rechtstreeks | 409 ms |
| een echt testbestand | 573 ms |

Het rekenwerk van een test is dus ongeveer 11 ms; de rest is `npx` dat bij elke aanroep opnieuw
uitzoekt waar het pakket staat. Bij 201 bestanden is dat ruim zes minuten die nergens heen gaan.
`scripts/run-tests.mjs` zoekt het binary daarom één keer op en draait vier processen naast
elkaar: **32 seconden** in plaats van 460.

Dezelfde regel geldt overal: `npx <iets>` in een lus is bijna altijd een fout.

## Bouw nooit onder een draaiende server

`npx next build` schrijft in `.next` terwijl `next start` daaruit serveert. De draaiende server
houdt het oude manifest vast en gaat 500's geven op chunks die niet meer bestaan — wat er
uitziet als een kapotte app terwijl er niets mis is. Stop de server eerst, op **PID**: `pkill -f`
matcht zijn eigen commandoregel en sloopt zijn eigen shell (exitcode 144).

En stop het **juiste** PID. `npx next start &` geeft het PID van de npx-wrapper; die spawnt een
kindproces `next-server` dat de poort vasthoudt. Een `kill` op de wrapper laat dat kind gewoon
doorlopen, en `pgrep -f "next start"` ziet het niet, want zijn commandoregel is `next-server (v16…)`.
Zo stond er na een nieuwe build een oude server op 3190 die 500's gaf op elke chunk, terwijl de
nieuwe server met EADDRINUSE was gestopt. Controleer na het starten met `pgrep -f next-server` en
bewaar dát PID.

## De hygienepoort

`scripts/gates.sh` begint met `check-hygiene.mjs`, en die vangt drie dingen die tsc, de tests
en de build per definitie niet zien:

1. **Een tweede definitie van een gedeeld hulpje.** `median` stond acht keer in de codebase, in
   drie smaken; `safeDiv` vijf keer, in drie gedragingen. Dat is geen stijlkwestie — het
   samenvoegen bracht twee echte fouten aan het licht. De MAD in `forecast.ts` was twee keer te
   groot omdat de lokale mediaan de nul-afwijkingen wegfilterde, waardoor uitschieters niet
   werden gerepareerd. En vier van de vijf `safeDiv`-varianten gaven `0` terug bij een oneindige
   noemer, wat als een gemeten nul leest.

2. **Modules die door niets worden geimporteerd.** Er lagen er elf. De uitzonderingen staan in
   `TOEGESTANE_WEZEN` met een reden per stuk; die lijst hoort te krimpen. Groeit hij, dan is er
   iets gebouwd dat nergens op aangesloten is, en dat is het moment om te beslissen of het af
   moet of weg.

3. **Stuurtekens in de bron.** Een letterlijke NUL-byte in `asset-breakdown.ts` maakte dat
   bestand binair voor elk tekstgereedschap. `grep` sloeg het stilzwijgend over — inclusief de
   zoekopdracht waarmee ik de median-kopieen inventariseerde. De achtste vond ik pas toen deze
   controle er was.

De poort draait in een seconde. Voeg je bewust een uitzondering toe, zet er dan de reden bij:
een uitzondering zonder reden is over drie maanden niet meer van een vergissing te
onderscheiden.

## De kaartoverloop-controle (niet in de poorten)

`scripts/check-kaartoverloop.mjs` zoekt tekst die BUITEN zijn eigen kaartrand rendert. Hij staat
bewust niet in `scripts/gates.sh`: hij heeft een draaiende server en een browser nodig, en de
poorten moeten snel blijven. Draai hem na opmaakwerk aan kaarten en rasters:

```
npx next build && O1_AUTH_ENFORCED=false npx next start -p 3190     # eerst bouwen, zonder draaiende server
node scripts/check-kaartoverloop.mjs
```

**Waarom hij er is.** Op Doelen & voortgang stonden "Doel: 1.650" en "Prognose: 1.246 (-24%)"
tweeentwintig pixels onder de onderrand van hun kaart, op de pagina-achtergrond. Op alle vijf de
kaarten. Tsc zag het niet, de tests niet, de build niet: `overflow` staat op `visible`, dus het
rendert gewoon en het leest als een ontwerpkeuze.

**De onderliggende val.** Een kind met `h-full` in een RASTERCEL. Rastercellen rekken naar de
hoogste van hun rij, dus krijgt de kaart een definitieve hoogte, lost `h-full` op naar die volle
hoogte, en wordt alles wat ná dat kind komt eruit geduwd. `Kerncijfer` rendert zo'n
`flex h-full flex-col` — met goede reden, hij moet een cel kunnen vullen als hij er los in staat.
Zet je er iets ná Kerncijfer in een kaart, wikkel hem dan in een `<div>` met automatische hoogte.

**De zelftest hoort erbij.** Aan het eind zet het script de bug in de browser terug en eist dat
de detector hem vindt. Vindt hij hem niet, dan faalt het script — want dan zei "OK" hierboven
niets. Dat is geen extraatje: deze codebase heeft eerder een controle gehad die iets anders
verifieerde dan hij beweerde, en die stond er maanden groen bij.

### De kaarthoogte-meting (ook niet in de poorten)

`scripts/check-kaarthoogte.mjs` meet op 1024x768 (een laptop van 1536 px op 150%), 1280x720, 1366x768,
1536x864 en 1920x1080 elke kaart op de klantpagina (demo: elk tabblad en kanaal, oud en nieuw; plus
`gads-0000000000` voor de lege toestanden): zijn hoogte, en de hoogte die hij heeft als niets hem oprekt (elk
kind van een raster of flex-rij op `align-self: start`, `h-full` op automatisch). Het verschil is loze ruimte.
Fout: meer dan 120 px loos; hoger dan 85% van het scherm (behalve kaarten waarvan de VOLLEDIGE titel in
`TOEGESTAAN_HOOG` staat, elk met reden); een rafelige rij (twee kaarten naast elkaar in één rasterrij die meer
dan 80 px verschillen; een raster dat bewust ongelijk mag zijn, draagt `data-rij-ongelijk="<reden>"`); of een
grafiekrij (`GRAFIEKRIJEN`) hoger dan 50% van het scherm. Zelfde server als
hierboven; `ALLEEN="kanaal google"` voor een deel, `--zelftest` voor alleen de zelftest. Draai hem na
opmaakwerk aan kaarten en rasters, naast de kaartoverloop.
Elk scherm heeft een eigen tabblad en een eigen limiet (`PAGINA_TIJD_MS`, 90 s), de ronde een totaallimiet
(`TOTAAL_TIJD_MS`, 90 min): wat niet op tijd klaar is, staat er als "NIET GEMETEN (time-out)" en dan eindigt
hij op 3, niet op 0. Een volledige ronde duurt lang (vijf viewports maal ~40 schermen van 10-20 s); een
korte `timeout` eromheen leest als een hang. De zelftest legt ook een pagina neer die vastloopt en eist de
time-out (een volledige ronde bleef op 10 december eeuwig wachten op een meting).

Waarom: op het Overzicht van een klant met alleen Google Ads stond een rij van drie kaarten waarvan de
ringenkaart (twee ringen van 180 px onder elkaar) zo hoog was als een laptopscherm, en de lijn en de staven
ernaast rekten met `flex-1` mee: die ene rij vulde het scherm. De eerste reparatie (ringen van 128 px naast
elkaar, grafieken vast, raster op `items-start`) hielp vanaf 1280 px, maar op 1024 vielen de ringen in een
derde (237 px) weer onder elkaar: 597 px naast grafieken van 293, en met `items-start` was er geen loze ruimte
om te meten. Nu: tussen lg en xl twee grafieken naast elkaar en de ringenkaart over de volle breedte eronder;
vanaf xl drie op een rij die weer rekt, met een kop van twee regels (de keuze zit in de titel) en een
grafiekvlak dat hoogstens `GRAFIEK_GROEI_MAX` (64 px) meegroeit. Ring en legenda tonen hoogstens zes
segmenten (de rest als "Overig"). De zelftest zet de oude rij (ringen echt 180 px onder elkaar, geen
opgelegde hoogte) en de rij van de eerste ronde op 1024 terug en eist dat de meting ze vindt, en legt een
nep-tabel van 1000 px met en zonder vrijstelling neer.

### De uitlijningsmeting (ook niet in de poorten)

`scripts/check-uitlijning.mjs` meet op 1366x768, 1536x864 en 390x844 Vandaag, Portfolio, Klanten, God View (demo)
en elk tabblad en kanaal van de demo-klant (oud en nieuw) op vier dingen: (1) AFSTAND, de tussenruimte tussen
opeenvolgende secties in een kolom, per groep (kaarten binnen één wrapper) en per kolom (de overgangen tussen
secties), fout bij meer dan 4 px van de meest voorkomende; (2) RAND, linker- en rechterrand in een kolom (2 px);
(3) RIJ, kaarten naast elkaar: bovenkant (2 px), hoogte als de rij rekt (2 px), basislijn van kop en kerncijfer
(4 px), ook voor de tegels van de kerncijferkaart; (4) PADDING, de afstand van kaartrand tot inhoud bij kaarten
van hetzelfde soort (zelfde klassen, naast of onder elkaar; links 2 px, boven 4 px). Wrappers zonder eigen kop
worden opengelegd: hij meet de kolom zoals het oog hem ziet, niet de div-boom. Uitzonderingen alleen met een
attribuut MET reden (leeg telt niet): `data-afstand-eigen`, `data-ingesprongen`, `data-rij-ongelijk`,
`data-padding-eigen`. Zelfde server als hierboven; `ALLEEN=`, `--zelftest` (nep-pagina's met elk van de vier
fouten, een gezonde met uitzonderingen en een die hangt), `UITSLAG=pad.json` voor alle bevindingen. Exit 0, 1 of
3 (niet gemeten). Waarom: de eigenaar vroeg (11 december 2026) of tussen elke sectie dezelfde ruimte zit en of
er iets scheef of ongelijk groot staat; geen poort ziet pixels. Niet in de poorten om dezelfde reden als de
twee hierboven.

## Overgeslagen is niet groen

De vier databasepoorten (rpc-rechten, view-dekking, bureaugrens, rls-scheiding) eindigden zonder
sleutels met exitcode 0, en dan stond er "POORTEN GROEN" terwijl de scheiding tussen bureaus niet
getoetst was. Nu eindigt een poort die niet draait met **exitcode 3** (`scripts/poort-overslaan.mjs`),
noemt `scripts/gates.sh` hem bij naam in de slotregel, en eindigt de run dan zelf ook met 3:
"POORTEN NIET GROEN: 6 gedraaid zonder fout, 5 niet gedraaid: ...". Groen betekent: alles gedraaid
en alles geslaagd.

De poorten in groepen, zodat je weet wat je wel en niet gedraaid hebt:

```
scripts/gates.sh code       hygiene, datagrond, tsc, tests, demo-scenario's, build: geen database, geen server
scripts/gates.sh database   rpc, views, grens, rls, analyses: sleutels nodig
scripts/gates.sh browser    rookproef en cijfercontrole: een draaiende server nodig
scripts/gates.sh            alles = code + database; zonder sleutels dus NIET groen, en dat klopt
```

`alles` bevat de browser NIET. Bouwen mag niet onder een draaiende server en de browserpoorten hebben
er juist een nodig; toen beide in `alles` zaten, sloten ze elkaar uit en eindigde het standaardcommando
altijd op 3, ook met sleutels en een server. Een poort die altijd op 3 staat, leert je 3 te negeren.

De volledige ronde is twee runs: `scripts/gates.sh` zonder server (code en database, inclusief de
build), dan de server starten, dan `scripts/gates.sh browser`. Pas als beide groen zijn, is alles
gedraaid. De build slaat hardop over als er op `BASIS_URL` een server antwoordt.

Wie een poort toevoegt die soms niet kan draaien: gebruik `slaOver(naam, reden)` en nooit
`process.exit(0)`. Moet er opgeruimd worden (proefgebruikers), gooi dan `Overslaan` binnen de `try`
en roep `slaOver` pas na de `finally` aan: `process.exit` slaat de `finally` over, en zo bleef bij een
mislukte login een proefgebruiker met een echte rol in de database staan.

Een poort die op zijn tijd wordt gestopt, krijgt TERM en daarna `OPRUIM_TIJD` (90 s) tot KILL; moest er
een KILL komen (exit 137), dan zegt `stap` dat het opruimen mogelijk niet af is. Node stopt op TERM meteen
en slaat dan ook de `finally` over: zo bleven op 8 december 2026 drie proefgebruikers van rls-scheiding
staan. Die poort vangt TERM/INT nu af en breekt wat onderweg is af (alleen het opruimen mag daarna nog
naar buiten, elke aanroep met een eigen limiet), ruimt de gebruikers EERST op (ook op hun vaste proefadres:
een aanmaak die aan onze kant werd afgebroken, heeft geen id) en de proefrijen daarna twee keer (een query
die de server al had, kan na de eerste ronde nog landen). Eigen `RLS_TIMEOUT`: 240 s; een volle run duurt
~60 s, onder belasting meer. `lib/auth/__rls_opruimen_test.ts` draait het echte script tegen een nep-Supabase
en stopt het terwijl een aanvraag hangt. Een nieuwe poort die proefdata schrijft, doet hetzelfde.

## Lokaal zonder login: `O1_AUTH_ENFORCED=false`

De toegangscontrole staat altijd aan (`lib/auth/afdwingen.ts`), ook als de vlag leeg is. De enige
uitzondering is precies `O1_AUTH_ENFORCED=false` buiten Vercel. De browserpoorten (rookproef,
cijfercontrole, kaartoverloop) en de meetscripts `check-pdf-kwaliteit.mjs` en `meet-overzicht.mjs`
loggen niet in. Zet de vlag dus op de lokale server, anders eindigt elke pagina op `/login` en geeft
elke API-route een 401 (wat bij de PDF-controle leest als een kapotte route). Dat geldt voor elk
`npx next start -p 3190` hieronder:

```
O1_AUTH_ENFORCED=false npx next start -p 3190     # of in .env.local
```

Een `.env.local` uit `vercel env pull` bevat `VERCEL="1"` en `VERCEL_ENV="development"`, en met een
van beide telt `false` niet: haal beide regels weg. De proefbank en `score-evaluatieset.mjs --vers` hebben de vlag niet nodig: zij sturen het
CRON_SECRET mee. Ontbreekt de Supabase-configuratie, dan geeft de middleware een 503 op elk beveiligd
pad (behalve met `false`).

## "Niet voor klant" en de API: een route dicht, de data niet

Besluit eigenaar (7 december 2026): een meekijker (rol viewer) hoort de data van een blok dat voor hem
verborgen is ook via de API niet te krijgen. Een route waarvan de data alleen bij zo'n blok hoort, roept
`kijkerBesluit` en `weigeringVerborgenBlok` aan (`lib/indeling/kijker-toegang.ts`, 403) en staat in
`VERBORGEN_BLOK_ROUTES`; vandaag alleen `/api/overzicht/logboek` (Logboek en Wat nu).

**Dat is een slot op de route, geen datagrens.** Van de zes bronnen van het logboek leest een viewer er
vijf ook elders met `client:read`: notities en to-do's (`client_notes`: ClientNotes onder elk tabblad,
`/api/data/client_notes`), voorstellen en hypothesen (`sprint_hypotheses`: Bevindingen, Sprintplanning,
`/api/data/sprint_hypotheses`), de syncruns (`GET /api/sync[/kanaal]`) en Code Rood
(`/api/adoptie/code-rood`). Alleen de analyseruns (`generation_jobs`) zitten er echt achter. Wat nu leest
dus niets wat de viewer niet elders krijgt. `LOGBOEK_BRONNEN_ELDERS` houdt dat per bron bij en de test
legt elke regel tegen de code. Een echte datagrens is eerst een besluit over de rol. De tabel blok ->
routes, en waarom de andere blokken (gedeelde bronnen) niet geblokt zijn, staat in de kop van dat bestand.

De test bewaakt de route en de aggregerende functie, niet de tabellen: een nieuwe route die `leesLogboek`
(of een andere bron in `VERBORGEN_BLOK_BRONNEN`) aanroept zonder in de lijst te staan, laat
`lib/indeling/__kijker_toegang_test.ts` falen; een `dbSelect("client_notes")` in een nieuw onderdeel niet.

## Betaalschakelaars: alleen de platformbeheerder

Besluit eigenaar (7 december 2026): "Moet niet zijn dat iemand van een agency het zelf kan aanzetten." Een
schakelaar die iets betaalds of kostendragends ontgrendelt (whitelabel, volledige branding, licentie,
automatische analyses aan, credits, AI-budget) zet alleen een platformbeheerder: een lid van
`platform_beheerders`, niet elke admin. De lijst staat in `lib/auth/betaalschakelaars.ts`; elke schrijfroute
roept `vereisPlatform` als eerste aan (sops: `sopsSchakelBesluit` vóór de schrijfactie; aanzetten alleen platform,
uitzetten het bureau zelf), en `/api/data`
weigert die kolommen met een 403 (`NIET_SCHRIJFBARE_KOLOMMEN` in `lib/data-access/write-policy.ts`), ook voor
het platform, zonder te strippen. `lib/auth/__betaalschakelaars_test.ts` houdt dat vast en faalt op een nieuwe
schrijver in app/, lib/ of components/ die niet in de lijst staat, ook met een payload via een tussenvariabele
(T2g: elke directe schrijfactie op agencies, accounts, client_settings en credit_ledger staat in een vaste lijst).
Nieuwe schakelaar: eerst in de lijst.
Uitleg, wie platformbeheerder is, de open vragen en de databasekant (migratie 120, GEDRAAID op 7 december 2026):
`docs/platformbeheer.md`.

## De klantenlijst: één bron, per bureau

Sinds 8 december 2026 komt elke klantenlijst in de app (zijbalk, klantkiezers, Klanten, Portfolio, Vandaag,
palet, Decision Terminal, beheer, rapportages) uit `accounts` via `GET /api/klanten` (`klantenlijstVoor` in
`lib/tenancy/klanten.ts`): platform alles, anders de eigen bureau(s) en daarbinnen de scope (viewer:
`user_clients`); toets-* nooit, ook niet bij het platform. De browser bewaart hem alleen in het geheugen
(`lib/clients.ts`, `useKlanten`; uitloggen roept `vergeetKlanten`), nooit in localStorage. Lees of schrijf
nooit meer `app_settings.api_clients`: `lib/__klantenlijst_een_bron_test.ts` faalt erop (alleen de vier
demoseeds en -teardowns staan erin, met reden). Een nieuwe klantkiezer gebruikt `useKlanten`, niet een eigen
query. Migratie 123 (app_settings dicht voor `authenticated`) is GEDRAAID op 10 december 2026; `api_clients` bevat
alleen nog de vier demo-klanten en blijft staan (de demoseeds houden hem bij, niets in de app leest hem).
Uitleg, afwijkingen en open vragen: `docs/klantenlijst-per-bureau.md`.

## Zelf een account aanmaken

Sinds 10 december 2026 (besluit eigenaar: "meteen alleen op uitnodiging weg") kan iemand op `/login` zelf een
account aanmaken: e-mail en wachtwoord en het vinkje voor de voorwaarden (`supabase.auth.signUp`, met
e-mailbevestiging; `zelf_aangemeld` en de aanvaarde versie van de voorwaarden in `user_metadata`; de bureaunaam niet
meer, zie "Uitnodigen en aansluiten"). Na de bevestiging (`/auth/bevestigd`) of bij de eerste login beslist
`POST /api/aanmelden/bureau` (`beslisAanmelding`, `lib/tenancy/aansluiten.ts`) wat er nodig is; komt er een eigen
bureau, dan richt `richtBureauIn` (`lib/tenancy/aanmelden.ts`) het in met de gebruiker als admin, en landt hij op
Instellingen bij Google Ads; Vandaag toont een
bureau zonder klanten die eerste stap (de knop alleen met `connection:manage`). Regels: alleen met een bevestigd
adres; alleen als de voorwaarden live staan (anders staat "Account aanmaken" er niet en weigert de server); de
aanvaarde versie moet `VOORWAARDEN.versie` zijn en wordt server-side vastgelegd in `voorwaarden_aanvaardingen`
(migratie 138, GEDRAAID op 10 december 2026; zonder die tabel geen bureau) vóór er een bureau komt; de slug komt uit het
gebruikers-id, nooit uit de naam; wie al een rol of bureau heeft krijgt er geen bij; de insert op agencies noemt
alleen slug en name (licentie `basis`); niet boven de Foundation-limiet (`FOUNDATION_CAP` bureaus op basis); hoogstens
`MAX_AANMELDINGEN_PER_DAG` per UTC-dag, op te heffen of te verlagen met `AANMELDINGEN_PER_DAG` in Vercel (0 = dicht;
tellen en aanmaken zijn twee stappen, gelijktijdig kan het er één meer worden). Bij een aanmeldbureau staan de
AI-analyses dicht tot het platform het vrijgeeft (`lib/tenancy/ai-vrijgave.ts`, in `requireCapability` bij
`analysis:run` en in de rapportroute; vrijgeven = de licentie omzetten), en voegt google-automatisch hoogstens
`MAX_GOOGLE_KLANTEN_AANMELDBUREAU` klanten toe. De middleware laat alleen de vier paden van `SESSIE_ZONDER_ROL_API`
met alleen een sessie door (deze, `/api/aanmelden/aansluiten`, `/api/uitnodiging`, `/api/bureau/actief`). Toets:
`lib/tenancy/__aanmelden_test.ts`, `__ai_vrijgave_test.ts`, `__lidmaatschap_test.ts`.

**Harde voorwaarde in Supabase: "Confirm email" AAN.** Staat het uit, dan zet GoTrue `email_confirmed_at` meteen
en is "bevestigd" geen bevestiging meer; de code kan dat niet zien.

**Een adres met een eigen bureau kan met migratie 139 gewoon door een ander bureau worden uitgenodigd** (het wordt lid
van een tweede bureau, zie hieronder). Zonder 139 geldt de oude weigering nog: `/api/admin/users` weigert dan een
bestaand account zonder dat bureau ("alleen van het platform").

**Stand op 10 december 2026.** In de code staat alles klaar: migratie 123 en 138 zijn GEDRAAID (10 december 2026,
met akkoord), en de eigenaar keurde de waarden in de voorwaarden goed (`openPuntenBevestigd` op true; niet door
een jurist gecontroleerd). Met de volgende deploy staan `/voorwaarden`, `/terms` en "Account aanmaken" op `/login`
live; de server neemt aanmeldingen aan zodra Supabase ze doorlaat.

**Wat de eigenaar nog zet** (Supabase-signup is een instelling in het dashboard, de code kan hem niet tegenhouden;
elke aangemelde gebruiker is `authenticated` en leest alles wat een policy `to authenticated using (true)`
openzet, ook zonder bureau):

1. In Vercel: `LLM_MAAND_PLAFOND_EUR` (het plafond blokkeert anders niets).
2. In Supabase (Authentication): "Allow new users to sign up" aan, "Confirm email" aan, en
   `https://www.ctrlppc.com/auth/bevestigd` bij de Redirect URLs.

Nog open naast die instellingen (geen voorwaarde in de code): één keer alle policies `to authenticated using (true)` /
`auth.uid() is not null` nalopen (017, 081, 096, 115) en `scripts/gates.sh database` (rls-scheiding, bureaugrens)
draaien met een vers aangemelde gebruiker zonder klanten.

Voor de demovideo van de Google-verificatie hoeft signup niet open: het platform nodigt een nieuwe gebruiker uit voor
een nieuw bureau, en de koppelflow is daarna dezelfde.

## De scriptbibliotheek: uit

Besluit eigenaar (11 december 2026): "Disable scriptbibliotheek voor nu." Dat beantwoordt de open vraag over `scripts`
(leesbaar voor elke ingelogde, ook een vers aangemeld account zonder bureau, migratie 115). De vlag
`SCRIPTBIBLIOTHEEK_AAN` in `lib/scripts/beschikbaar.ts` staat op false: geen ingang in zijbalk of palet, `/scripts`
geeft een 404, `POST /api/data/scripts` een 404 (vóór de rechtencontrole, dus ook voor het platform). Migratie 140
(GEDRAAID op 11 december 2026) trekt het leesrecht van anon en authenticated in en haalt `scripts_lezen` weg; de tabel (0 rijen)
blijft. Niets anders in de app gebruikt de tabel. `lib/scripts/__scriptbibliotheek_uit_test.ts` faalt op een ingang of
route naar `/scripts` die niet achter de vlag staat. Weer aanzetten: de vlag, de terugweg van 140 en die test.

## Uitnodigen en aansluiten bij een bureau

Besluit eigenaar (10 december 2026), het ontwerp dat hij goedkeurde. Regels in `lib/tenancy/lidmaatschap.ts`
(uitnodigingen, aansluitverzoeken, de productie-`LidDb`) en `lib/tenancy/aansluiten.ts` (wat er na het bevestigen
gebeurt); opslag in **migratie 139 (GEDRAAID op 11 december 2026)**. Zonder 139 (`LidDb.beschikbaar()` false) werkt alles zoals
vóór deze bouw: uitnodigen met `inviteUserByEmail` en meteen rol en bureau, geen link, geen aansluitverzoek, geen
rol per bureau; alleen de naamvraag na het bevestigen werkt ook zonder.

- **Uitnodigen** (Beheer, `POST /api/admin/users`, hetzelfde formulier en dezelfde rollen): met 139 maakt de route
  een uitnodiging (rol, klanten bij een rol per klant, wie, 7 dagen geldig) en geeft hij de link
  `/auth/uitnodiging?t=<token>` terug, één keer (in de database alleen `sha256(token)`). Een nieuw adres krijgt ook
  de uitnodigingsmail van Supabase (redirect naar die link; het account bestaat dan, zonder wachtwoord, rol of
  bureau); een bestaand account krijgt geen mail (Supabase stuurt die niet) maar ziet de uitnodiging na het inloggen
  (in de popup, zie hieronder). Het antwoord is voor beide gelijk: de beheerder leert niet of een
  adres elders een account heeft. Een bestaand account met een eigen bureau mag nu ook: het wordt lid van een tweede
  bureau. Admin toekennen blijft alleen het platform (`magAdminToekennen`, ongewijzigd).
- **Accepteren** (`POST /api/uitnodiging`, token of id): alleen met een sessie waarvan het BEVESTIGDE adres gelijk
  is aan dat van de uitnodiging; eenmalig (EERST `geaccepteerd_op` voorwaardelijk, dan het lidmaatschap: intrekken
  wint), niet verlopen, niet ingetrokken, en alleen zolang wie uitnodigde dat bureau nog beheert. Het lidmaatschap krijgt de rol in `user_agencies.rol`, met `uitgenodigd_door` en `via`; `user_roles` alleen als
  die nog leeg is; klanten alleen die nu bij dat bureau horen. Intrekken: `DELETE /api/admin/uitnodigingen`. Het
  scherm noemt wie uitnodigde (zijn adres, ook bij de link) met een waarschuwing, en accepteren maakt het bureau NIET
  het actieve (geen cookie; wie al ergens werkt, wisselt zelf bovenin).
- **Na het inloggen: een popup** (besluit eigenaar 11 december 2026: "Als je inlogt een popup met de uitnodiging om
  te accepteren"). Wie al lid is van een bureau en een open uitnodiging heeft (`niet_nodig` met `openUitnodigingen`),
  landt gewoon in de app: `naSessie` zet het merkteken `?uitnodigingen=1` op het vervolg (`metPopupMerkteken`), en
  `components/layout/uitnodiging-popup.tsx` (in `app/(app)/layout.tsx`, Dialog van Base UI) haalt het merkteken uit
  het adres, leest `GET /api/uitnodiging` en toont per uitnodiging bureau, rol, wie uitnodigde met de waarschuwing,
  Accepteren (`POST { id }`) en Later. Alleen met het merkteken, dus niet per pagina. Later/Escape sluit hem tot de
  volgende login (buiten de popup tikken niet; sluiten terwijl Accepteren loopt ook niet); er wordt niets bewaard
  (geen sessionStorage, privacy 10). De focus begint op de titel, niet op Accepteren. Na Accepteren: "nu lid, wissel
  bovenin" (het actieve bureau verandert niet); sluiten laadt de pagina opnieuw zodat de wissel het bureau kent.
  Weigeringen (400, 401, 403, 404, 409) staan rustig onder de uitnodiging; bij een netwerkfout, 429 of 5xx blijft de
  knop staan. De beslissingen (StrictMode-veilig laden, uitkomst, sluiten, datum) staan in
  `lib/tenancy/uitnodiging-popup.ts`; een renderfout blijft binnen de popup (`OnderdeelGrens`). Wie nog GEEN bureau heeft (`uitnodiging_open`), gaat naar
  `/auth/uitnodiging`, net als de link uit de mail of Beheer. Toets: `lib/tenancy/__uitnodiging_popup_test.ts`.
  Wie al ingelogd was toen de uitnodiging kwam, ziet hem pas bij de volgende login (of op `/auth/uitnodiging`).
- **Een bureau dat het platform nog niet vrijgaf** (zelf aangemeld, licentie `basis`, `nietVrijgegeven`) haalt geen
  BESTAAND account binnen: een account dat al bestond toen de uitnodiging werd gemaakt (`created_at`, met
  `ACCOUNT_KLOK_MARGE_MS`), krijgt die uitnodiging niet voorgelegd en kan hem niet accepteren (403). Tweede controle
  10 december 2026: iemand meldt zich aan als "Ctrl PPC Ondersteuning", nodigt een bestaand account als IT uit, en
  een Google-koppeling daarna zette diens accounts in zijn bureau. Bij het uitnodigen verandert niets (het antwoord
  blijft voor nieuw en bestaand gelijk); nieuwe collega's (account uit de uitnodigingsmail) kunnen wel. Vrijgeven =
  de licentie omzetten.
- **Aanmelden met een open uitnodiging**: `beslisAanmelding` stuurt een vers account (geen rol, geen bureau) met een
  open uitnodiging naar `/auth/uitnodiging` (`uitnodiging_open`): bureau en rol, Accepteren met één klik, geen
  domeinvraag en geen naamvraag. NIET stil aangenomen (review 10 december 2026: iedereen kan zelf een bureau starten
  en elk adres uitnodigen); een zelf aangemaakt account kan daar ook "eigen bureau maken" kiezen. Ter bevestiging
  van de eigenaar: het besluit zei "wordt gekoppeld", dit is die koppeling met één klik ervoor. Een bestaand account
  neemt niets vanzelf aan; de route telt ze (`openUitnodigingen`). "Nee, nieuw bureau" en "eigen bureau maken"
  onthoudt de route in `app_metadata.nieuw_bureau_gekozen` (de vraag komt niet terug).
- **Aansluitverzoek op e-maildomein**: bij een zakelijk domein (`lib/tenancy/maildomein.ts`, `GRATIS_DOMEINEN`;
  gratis aanbieders nooit) en precies één bureau met een beheerder (rol admin in dat bureau, bevestigd adres, geen
  platformbeheerder) op EXACT dat domein, vraagt `/auth/welkom` "Hoor je bij <bureau>? Vraag toegang aan" of "Nee,
  nieuw bureau". Het bureau rekent de server uit (`POST /api/aanmelden/aansluiten` leest geen body). De beheerder
  ziet het in de meldingenbel en in Beheer (`/api/admin/aansluitverzoeken`) en keurt goed met een rol uit
  `ROLLEN_VIA_VERZOEK` (geen meekijker, geen admin) of af; de bel en Beheer tonen de verzoeken en uitnodigingen
  van ALLE bureaus waar hij beheerder is (`beheerBureaus`). Toegang vragen kan alleen een zelf aangemaakt account met
  de voorwaarden van nu. "Zelf aangemaakt" is `isZelfAangemeld` (`lib/tenancy/aanmelden.ts`): de vlag in
  `user_metadata` EN geen `invited_at` (die zet Supabase bij een uitnodiging; `user_metadata` zet de gebruiker zelf).
  Gedeactiveerde of verwijderde beheerders tellen niet voor het domein. Het domein vergelijkt de database (`app_bureaus_op_beheerdersdomein`, alleen service-rol). Nooit automatisch; tot goedkeuring geen lidmaatschap. Na
  een afwijzing komt dat bureau niet meer als vraag terug.
- **Meekijkers** (klanten van een bureau) komen alleen via een uitnodiging (`ROLLEN_VIA_VERZOEK` zonder viewer; open
  aanmelden geeft een eigen bureau als admin). `user_clients` blijft de grens binnen het bureau.
- **Bureaunaam** (`/auth/welkom`): alleen als er een eigen bureau komt en de naam nog niet bekend is (een account van
  vóór deze bouw heeft hem in `user_metadata`). Voorgevuld uit het domein (`bureaunaamUitDomein`: naam@bureauxyz.nl
  -> "Bureauxyz"; gratis domein leeg), één klik Verder; te wijzigen in Instellingen (`/api/agency/naam`, alleen
  `user:manage`, alleen de kolom name). Niet bij een uitnodiging, een open uitnodiging of een aansluitverzoek.
- **Meer bureaus, één actief** (`lib/auth/scope.ts`): rol, klanten en `agencyIds` volgen het ACTIEVE bureau (cookie
  `ctrl_bureau`, alleen gezet door `POST /api/bureau/actief` (Secure op https), bij elk verzoek tegen de eigen
  lidmaatschappen gelegd; zonder cookie het eerst gekoppelde). Gekozen boven "over alle eigen bureaus": de rol kan
  per bureau verschillen, en een vereniging gaf een beheerder van A in B (waar hij meekijker is) beheerdersrechten.
  Voor wie geen platformbeheerder is, is `agencyIds` dus precies één bureau; elke lezing die `agencyIds[0]` of
  `klantenlijstVoor` gebruikt, volgt de wissel vanzelf. De wissel staat in het gebruikersmenu, alleen bij meer dan
  één bureau. De database (139) toetst per lidmaatschap: `app_bureaus_heel()`, `app_bureaus_beheer()`; de
  bureau-loze `app_ziet_hele_bureau()` is bij gemengde rollen streng (false).
- **Rol wijzigen in Beheer** (`PATCH /api/admin/users`): het doel moet helemaal binnen je eigen bureaus vallen, OOK
  als je het zelf bent (`doelHeelBinnenEigenBureaus`; review B1: admin in A en lid van B kon zich anders in B admin
  maken). De rol geldt in één bureau (`rolBureau`, uit GET); `user_roles` alleen bij hoogstens één lidmaatschap, of
  als hij daar admin is en na de wijziging in geen bureau meer (dan de nieuwe rol: anders bleef `app_role()` admin).
  Deactiveren toetst de laatste admin in elk bureau waar hij admin is, ook per lidmaatschap (`bureausWaarAdmin`). Het
  scherm stuurt `agencyId` alleen vanuit de bureau-kiezer, en die verwijdert nooit een lidmaatschap van een ander
  bureau en laat een bestaand lidmaatschap met zijn herkomst staan (B2); alleen het platform verplaatst iemand met
  precies één bureau. GET geeft van een collega alleen de klanten en bureaus binnen je eigen bureau.
- **Klantscope**: met een bureau altijd alleen de toegewezen klanten (`user_clients`) van het ACTIEVE bureau, ook bij
  één lidmaatschap (`bepaalScope`).
- **Grenzen**: `MAX_UITNODIGINGEN_PER_BUREAU_PER_DAG` (30; een zelf aangemeld bureau dat het platform nog niet
  vrijgaf: `MAX_UITNODIGINGEN_AANMELDBUREAU_PER_DAG`, 10, besluit eigenaar 11 december 2026),
  `MAX_VERZOEKEN_PER_GEBRUIKER_PER_DAG` (3); een token is 32 willekeurige bytes (raden is geen aanval, dus geen teller
  op foute tokens). Waarop de uitnodigingsgrenzen rusten: alle mail van het platform (bevestigingen, wachtwoordherstel,
  uitnodigingen) deelt de Supabase-grens van 30 mails per uur via de eigen SMTP (Gmail); de grens is een rem op
  misbruik van die gedeelde pool en de afzenderreputatie, geen kostenpost.
- **Privacy** 1.3 (NL en EN, 2.1, 7, 10; sinds 1.4 ook de Auto-Apply-instellingen in 4) noemt de uitnodigingen, de verzoeken, de domeinvergelijking en de cookie van
  het gekozen bureau.

**De SQL-proef**: `bash scripts/proef-139/proef.sh` (wegwerp-Postgres 16, niet in `scripts/gates.sh`; 0 geslaagd, 1
gefaald, 3 geen Postgres). 139 twee keer, dezelfde zichtbaarheid vóór en na voor wie één bureau heeft (op het bedoelde
verschil na), de eisen per lidmaatschap en voor de domeinfunctie, en een zelftest die twee bekende fouten terugzet.
Draai hem na elke wijziging aan 139 of de RLS-functies.

**Stand 11 december 2026**: migratie 139 GEDRAAID (akkoord eigenaar); de Redirect URLs in Supabase staan op
`https://www.ctrlppc.com/**` en dekken `/auth/uitnodiging`. **Wat de eigenaar nog kan zetten**: eventueel de tekst van de uitnodigingsmail in Supabase (Authentication, Email Templates, Invite user).

## Google-accounts automatisch

Sinds 8 december 2026 (besluit eigenaar) kiest de app na het koppelen van Google Ads zelf het MCC
(`besluitMccAutomatisch`: de enige manager, anders de hoogste, anders die met de meeste actieve accounts; nooit
over een vorig MCC heen) en voegt hij elk actief account (ENABLED, geen manager of test, kosten in de laatste 90
dagen) toe als klant van het eigen bureau: direct na de callback via `POST /api/connections/google-ads/automatisch`
(de callback zelf is ongewijzigd) en één keer per dag per bureau via `/api/cron/google-ontdekking` (elk uur gepland,
`ONTDEKKING_SCHEMA` in `lib/sync/quotum.ts`; per bureau in het uur vóór zijn nachtsync, 00:00-01:00 in de tijdzone van
het bureau, zie "Nachtsync per accounttijdzone"; tot 11 december 2026 om 08:05 UTC). Alles in
`lib/tenancy/google-automatisch.ts`; de enige insert blijft `voegGoogleKlantToe` (`sops_enabled: false`).
Gesloten of verdwenen klanten worden gemarkeerd, nooit verwijderd; overgeslagen of uitgezet door een mens blijft
zo. Het geheugen staat in migratie 124 (GEDRAAID op 9 december 2026); zonder die tabellen draait de code in de beperkte modus
(na koppelen alleen toevoegen bij een bureau zonder Google-klanten, 's nachts niets). De nachtsync, de datastand en
Code Rood gebruiken `synckandidaten({ alleenActief: true })` (zonder 124: geen filter), en de nachtsync neemt
hoogstens `MAX_EERSTE_SYNCS_PER_NACHT` nooit geprobeerde klanten mee (Google-quota). Er is geen overgang voor
bureaus van vóór deze bouw (besluit eigenaar 8 december 2026): bestaande klanten blijven, en elke run voegt de
actieve accounts toe die nog geen klant zijn, behalve wat een mens oversloeg of uitzette. De eerste sync overdag
heeft één ingang, `planEersteSync` (`lib/sync/eerste-sync.ts`), na handmatig én automatisch toevoegen; de browser
start geen eigen reeks. Een account dat al bij een ANDER bureau staat, wordt sinds 11 december 2026 gewoon een eigen
klant van dit bureau (gedeelde accounts, hieronder): de ontdekking en de accountlijst kijken alleen naar rijen van het
eigen bureau, er is geen `ander_bureau` meer. Uitleg, beslistabellen en de open vragen (A6: de quota laat conservatief gerekend geen
ruimte meer voor bestaande klanten op Explorer-toegang; met Basic sinds 11 december 2026 opgelost, `BESTAANDE_KLANTEN_BINNEN_QUOTA`
68; 86 vóór de PMax-plaatsingen per maand van 12 december 2026): `docs/google-accountkeuze.md`, "Automatisch toevoegen".

## Auto-Apply: bijna alles uit

Besluit eigenaar (11 december 2026): van de automatisch toegepaste aanbevelingen van Google mogen alleen
geoptimaliseerde advertentierotatie en het verwijderen van conflicterende uitsluitingszoekwoorden aan staan. De regel
staat in `lib/analysis/auto-apply.ts`; de sync leest `recommendation_subscription` wekelijks (één verzoek per account,
eenheid `ads_auto_apply_abonnementen` van de wekelijkse laag) in de tabel van migratie 141 (GEDRAAID op 11 december 2026; zonder 141:
0 operaties). Elk ander actief type is een bevinding: Second Opinion #41 (Settings) Onvoldoende met de lijst, en in de
maandanalyse diagnose AA-01 (oranje) met de vraag of de klant dit bewust aan heeft. **Tweede bron** (review 11 december
2026): de wijzigingsgeschiedenis (`ads_change_history`, client_type `GOOGLE_ADS_RECOMMENDATIONS_SUBSCRIPTION`, 30
dagen, geen quotum): elke Auto-Apply-wijziging die geen verwijderde uitsluiting (negative=true) en geen
advertentierotatie is, is ook een bevinding, wat het abonnement ook zegt (live stonden er 86 verwijderde POSITIEVE
zoekwoorden door Auto-Apply). "Goed" alleen met beide bronnen gemeten en niets ongewensts; anders niet beoordeeld, nooit
goed. Eén lader voor beide (`lib/analysis/auto-apply-laden.ts`). Zonder tabel 141 en zonder bevinding uit de
geschiedenis laat de maandanalyse AA-01 weg (geen ruis). De enumnaam van de conflicterende uitsluitingen is niet live
nagekeken (elk type met NEGATIVE en CONFLICT in de naam telt als toegestaan; de sync logt onbekende typen). Bij de
eerste echte stand: de twee klanten met Auto-Apply-wijzigingen in de geschiedenis naast hun abonnementen leggen voordat
"Goed" vertrouwd wordt. Toets: `lib/analysis/__auto_apply_test.ts`.

## Kanalen koppelen per bureau

Sinds 10 december 2026 (besluit eigenaar) koppelt een bureau Meta, LinkedIn en Microsoft één keer op bureauniveau, en
zoekt `lib/kanaal-koppelen/` per klant het account: een accountcatalogus per bureau (`catalogus.ts`, alleen met de eigen
bureaukoppeling, `*CredentialsVoorBureau`), een matcher op kans (`matcher.ts`: domein zeer sterk, naam en merk sterk,
valuta, tijdzone en land zwaar tegen), één-op-één toewijzen, de rest voorstel of handmatig op `/settings/koppelingen`.
Elke koppeling in het grootboek, met één klik ongedaan. **Automatisch koppelen staat standaard UIT**
(`KANAAL_AUTOMATISCH=aan` zet hem aan, `schakelaar.ts`): de eerste echte ronde is alleen voorstellen. Ook aan alleen bij
een gedeeld HOOFDDOMEIN plus tweede signaal (naam, of merk tegen naam of merkzoekwoorden, nooit tegen het domeinlabel),
marge, en zonder twijfel (gedeeld domein, land, een andere klant of een ander account met een sterk gelijkende naam,
eerder ongedaan gemaakt). Nieuw tegenvoorbeeld: eerst in `__matcher_test.ts`, dan de regels. Migratie 137 is GEDRAAID
op 11 december 2026 (nagekeken: de tabellen en de drie indexen `*_een_klant_per_account` staan live; zonder 137: beperkte
modus, scherm met voorbeeld, 503 op schrijven); de proef ertegen: `bash scripts/proef-137/proef.sh`
(wegwerp-Postgres, met zelftest; niet in de poorten). Het grootboek is via de API alleen voor het platform leesbaar; de
domeincontrole ziet het platform in de bel en in Beheer, "Datastand per klant". Met 137 weigert de oude weg per klant
(`/api/kanaal-koppeling`) een koppeling uit het grootboek van het EIGEN bureau (409). "Bezet" geldt sinds 11 december
2026 alleen binnen het bureau (gedeelde accounts, hieronder): `leesKoppelRijen` leest alleen de eigen klanten; de
database doet dat pas met migratie 142 (GEDRAAID op 12 december 2026); daarvoor hield de index van 137 een tweede bureau op hetzelfde
account tegen. De wekelijkse domeincontrole
(`/api/cron/kanaal-domeincontrole`) staat niet in `vercel.json`. Een nieuw gelezen veld bij een platform: eerst
paragraaf 2.2 in beide talen, dan G16 in `lib/juridisch/__juridisch_test.ts` (op gedrag: wat bewaard wordt). Regels,
drempels en open punten: `docs/kanalen-koppelen.md`.

## Gedeelde accounts tussen bureaus

Besluit eigenaar (11 december 2026), letterlijk: "als het account in je mcc zit mag je de google data ophalen, maar je
mag niet de inzichten die ctrl ppc heeft voor dat specifieke account bij bureau a zien." "Mag B weten dat het gedeeld
is? Nee zeker niet." "Elk bureau betaalt voor zijn eigen klanten." "nooit verplaatsen, alleen de API uitlezen waar dat
MCC toegang tot heeft. Ongeacht of er iets dubbel staat." Learnings zijn privé, per bureau.

GEBOUWD (11 december 2026). Bureau B krijgt voor een Google-account dat al bij A staat een EIGEN klant: eigen
`client_id`, eigen rij in `accounts`, eigen syncdata met B's eigen token, eigen analyses vanaf dag 1. De scheiding zit
in de sleutel: alles hangt aan `client_id`, en onder B's id is nooit iets van A geschreven.

- **Het klant-id**: elke NIEUWE Google-klant (elk bureau, gedeeld of niet) heet `gads-<nummer>-<bureausleutel>`
  (`lib/tenancy/google-klant-id.ts`; de sleutel is het begin van het bureau-id). Bestaande klanten houden
  `gads-<nummer>` (geen datamigratie). Een achtervoegsel alleen bij het tweede bureau zou zelf het signaal zijn: het
  id staat in elke URL.
- **Nooit afleiden**: het klantnummer staat in `accounts.external_id` (`externAccountId`, `klantVanId`; in de browser
  `googleAdsCustomerId`). `client-data` neemt `client_id`, de overview `clientIds`, de zoektermanalyse alleen
  `client_id`. `lib/__geen_klantid_afleiding_test.ts` faalt op `` `gads-${ ``, `replace("gads-")`, `startsWith("gads-")`
  buiten de lijst met reden.
- **Geen signaal**: de accountlijst en de ontdekking lezen alleen rijen van het eigen bureau (in de database), dus
  hetzelfde antwoord, dezelfde volgorde en evenveel lezingen of A het account heeft of niet. Bij Meta, LinkedIn en
  Microsoft is "bezet" alleen binnen het bureau (`leesKoppelRijen`, `oudeWegGeblokkeerd`). Toetsen: T-L4 en T-K14 in
  `__google_accountkeuze_test.ts`, T-AO1b in `__google_automatisch_test.ts`, X1-X6 in `__kanalen_route_test.ts`, en
  `lib/tenancy/__gedeelde_accounts_test.ts` (eigen klant, geen lezing van A, sync per bureautoken).
- **Platformbreed tellen**: God View, de churn per segment en de benchmarkdekking tellen een account één keer
  (`lib/benchmark/gedeeld.ts`: het oudste exemplaar; voor de analyse van een klant zijn eigen exemplaar). Per bureau
  (Code Rood, kosten, quotum, macrotrends, datastand) bewust dubbel: elk bureau synct en betaalt zijn eigen klant.
- **Migratie 142** (GEDRAAID op 12 december 2026, `scripts/migrations/142_gedeelde_accounts.sql`): uniek (agency_id, source,
  external_id) op accounts, `agency_id` in de drie koppeltabellen (trigger uit accounts), de indexen "een account bij
  een klant" van 137 per bureau. Zonder 142 werkt alles, behalve dat de database bij Meta, LinkedIn en Microsoft een
  tweede bureau op hetzelfde account nog tegenhoudt ("bezet"). Proef: `bash scripts/proef-142/proef.sh`.

**Geen terugval op het token van het platform, ook niet voor Meta, LinkedIn en Microsoft** (11 december 2026, review
C1). `*CredentialsVoorKlant` geeft zonder bruikbare bureaukoppeling null, de nachtsync slaat zo'n klant over
(`terugvalToken: null` voor elke bron), koppelen in `/api/kanaal-koppeling` eist dat het account in de lijst van het
bureau staat (`accountInLijstBesluit`), en `/api/meta-ads` (het platformtoken) is alleen voor de platformbeheerder.
Daarvoor kon een bureau elk account-id aan een eigen klant hangen en via de terugval of `/api/meta-ads` de cijfers van
een account van het platform of van een ander bureau lezen. Toets: `lib/sync/__kanaal_geen_omgevingsterugval_test.ts`.
Een nieuwe plek die een kanaaltoken gebruikt, neemt dat van het bureau van de klant, nooit uit de omgeving. Huidige
stand, ontwerp en open punten: `docs/gedeelde-accounts.md`.

## Syncen en syncstatus: alleen de platformbeheerder

Besluit eigenaar (10 december 2026): "ik wil niet dat gebruikers zelf kunnen syncen", en de meldingen boven de
tabbladen ("Live data uit Google Ads", "Conversielag: 3 dagen", "Cijfers actueel, laatste sync onvolledig ... Sync")
"geven onrust". Dus:

- `POST /api/sync` weigert iedereen behalve een platformbeheerder met 403 (`lib/sync/sync-recht.ts`), altijd, ook
  lokaal zonder login; het CRON_SECRET blijft een doorgang. De eerste sync na koppelen (`planEersteSync`) en de
  nachtsync roepen `syncClient` rechtstreeks aan en gaan niet langs de route. De knoppen ("Sync" op de klantpagina,
  "Nu synchroniseren" in Instellingen, "Alle klanten inhalen" in Beheer) staan alleen bij `isPlatform`.
- De statusrij (`components/dashboard/status-rij.tsx`) rendert alleen voor een bevestigde platformbeheerder,
  compact; een gebruiker ziet geen rij, ook niet bij een mislukte sync. De conversielag staat in de uitleg (i) bij de
  kerncijfers (`conversielagZin`). Lokaal met `O1_AUTH_ENFORCED=false` is `isPlatform` false: de browserpoorten
  toetsen dus de gebruikersweergave.
- De platformbeheerder ziet problemen (Google-run mislukt of onvolledig, of >36 uur geen geslaagde sync van Google of
  een kanaal) in de meldingenbel en in Beheer, "Datastand per klant" (`GET /api/admin/datastand`,
  `lib/sync/platform-datastand.ts`, uit `client_sync_status`, `sync_runs` en de kanaalkoppelingen; geen nieuwe tabel).
- Toets: `lib/sync/__sync_alleen_platform_test.ts`.

## Google-cijfers: uit de database, nooit live bij een paginaweergave

Sinds 10 december 2026 (besluit eigenaar: "Wel even fixen dus dat we niet elke keer live calls doen") leest geen
paginaweergave, tabbladwissel of periodewissel nog live bij Google. Het dashboard (`/api/google-ads/client-data`), de
meldingenbel, Vandaag en Portfolio (`/api/google-ads/overview`), de zoektermanalyse, de analyses, rapporten, Code Rood
en God View (`fetchClientContext`) lezen de tabellen die de nachtsync vult (`lib/google-db/`). De reden: Explorer-toegang
geeft 2.880 operaties per dag voor het hele platform, de nachtsync gebruikt er ~1.450, en de rest ging op aan
paginaweergaven; de gebruiker zag daarna de ruwe 429.

- Wat nog live gaat (Verbinding testen, de accountlijsten van Instellingen bij openen, vier audit-instellingen van de
  Second Opinion) valt onder één dagplafond (`LIVE_PLAFOND_PER_QUOTUMDAG` in `lib/sync/quotum.ts`, teller in
  `alerts_log` via `lib/sync/live-plafond.ts`). Sinds 11 december 2026 is er geen voorrangsvenster van de nachtsync meer
  (de nachtsync draait per accounttijdzone, verspreid over de dag); `nietNuWanneer` noemt alleen nog de volgende
  quotumdag (09:00 Nederlandse tijd). Koppelen, MCC kiezen,
  accounts toevoegen en de syncs hebben hun eigen rem.
- **Het plafond is geen harde grens.** Reserveren gebeurt vooraf met een schatting; de accountlijst zonder MCC
  reserveert 1 + het aantal accounts dat het geheugen van de ontdekking kent (hoogstens 100) en zet na afloop het
  echte aantal (1 + de bekeken accounts) in de teller. Heeft een bureau meer accounts dan het geheugen kent, dan kan
  de som achteraf boven het plafond uitkomen, en bij gelijktijdige bureaus is dat verschil per bureau. Klein naast de
  2.880, maar wie het plafond verlaagt of de lijst duurder maakt, rekent dit mee. "Eens per dag" (de audit-
  instellingen) telt NA de eigen reservering: twee gelijktijdige lezingen kunnen elkaar allebei weigeren, nooit
  allebei lezen.
- De Second Opinion zet een onderdeel dat vandaag niet live gelezen kon worden op "Niet beoordeeld" met één vaste
  zin (`INSTELLING_NIET_OPGEHAALD`): geen Google-tekst en geen quotumstatus, ook niet in de audit, de PDF of
  `second_opinion_runs.context`. De echte reden staat in de log.
- `lib/google-db/__geen_live_lezing_test.ts` faalt op een live getter uit `lib/api/google-ads.ts` buiten de lijst
  `TOEGESTAAN`. Een nieuwe plek die Google-cijfers toont, leest de database; moet er echt iets live, dan via
  `metLivePlafond` en met een reden in die lijst.
- Een Google- of databasefout bereikt een gebruiker nooit als ruwe tekst: `lib/google-db/rustige-fout.ts` (een
  platformbeheerder krijgt een korte technische regel, de rest staat in de log).
- De historie is wat de database heeft (24 maanden). Tot de historie is ingehaald begint hij voor de meeste klanten in
  oktober 2025: dan is vorig jaar niet compleet en geeft het geschatte jaardoel (regel A) "geen", met de reden.
  **Deze bouw gaat dus samen met (of na) de historie-inhaal live**, anders ontbreekt tot de eerste nachtsync het
  jaardoel en het jaar-op-jaar vóór oktober 2025.
- De eerste maand in de database is de laadgrens (client-data `laadgrens`, en dezelfde regel in
  `overzichtAccountUitDb`): valt een vergelijkingsperiode (deels) vóór die grens, dan is jaar-op-jaar NIET GEMETEN
  (null). De paarregel las die maand anders als de start van het account.
- Elke gepagineerde lezing in `lib/google-db/` heeft een UNIEKE volgorde (met `id`, of de unieke sleutel van de
  tabel); afgekapt staat in de log.
- Een gewijzigde conversieselectie (Instellingen) staat pas na de volgende sync in de cijfers: de sync schrijft de
  tabellen met de selectie. Het paneel zegt dat na het opslaan in één rustige regel; er wordt geen sync gepland.

## Datavolledigheid van Google: geen "data ontbreekt" voor wat er staat

Besluit eigenaar (11 december 2026): de hertest van de analyses komt pas "als de fix gemaakt is waardoor we geen excuses in
de analyse kunnen hebben dat er data ontbreekt voor een volledig beeld". Google Ads API-toegang is sinds die dag **Basic**
(15.000 operaties per dag, `GOOGLE_DAGQUOTA`; was Explorer 2.880). Gemeten die dag (alleen SELECT): de dagopslag liep voor
20 van de 26 klanten maanden achter, het detail per maand stond op 15 maanden tegen 25 voor account en campagne, de
videoplaatsingen stonden allemaal onder één maand, en `ads_dimension_availability` zei voor elke dataset "13 maanden".

- **Dagopslag nieuwste eerst** (`lib/sync/google-dagen.ts`): eerst vooruit tot gisteren (per tabel, account en campagne
  eerst), daarna terug tot 24 maanden (`GOOGLE_DAG_DIEPTE_MAANDEN`). Invariant: `[vanaf, tot]` in `google_dag_stand` is
  doorlopend gevuld. Een andere conversieselectie begint opnieuw bij de lopende maand. Regio: 24 stukken per run. De
  inhaalslag loopt binnen het tijdbudget per klant over enkele nachten (eenmalig ~160 + ~530 maandstukken over 29 klanten).
- **Detail 24 maanden** (`DETAIL_GETTERS` in `lib/sync/wekelijkse-laag.ts`): dezelfde regel als de historie, met een eigen
  stand `detailVan` (eenmalig inhalen op een gewone nacht, 0 operaties extra). De zoektermen NIET: hun bewaarregel (2
  maanden, migratie 077/135, privacy 2.3 en 7) verlengen is een besluit over een bewaartermijn; dan eerst de migratie (als
  bestand), dan privacy in beide talen, dan G7.
- **Geen statusfilter** meer in de maandvragen over een venster (`campaign.status = 'ENABLED'` of `IN ('ENABLED','PAUSED')`):
  gestopte en verwijderde campagnes hoorden in het detail; een gestopte PMax gaf lege PMax-tabellen. Momentopnamen
  (instellingen, uitsluitingen, structuur) houden hun filter. Videoplaatsingen per maand (`segments.month`), de
  PMax-zoekcategorieën voor elke PMax-campagne met vertoningen. `ads_dimension_availability` schrijft de maanden die echt
  kwamen (geen "13 maanden" voor een momentopname). Toets: `lib/sync/__datavolledig_sync_test.ts`.
- **Uurschema per maand** (sinds 16 december 2026; jury maandrun 12 december 2026): `getAdSchedulePerformance` vraagt
  `segments.month` naast dag en uur (FROM campaign, nog steeds één operatie) en de sync schrijft per maand (`period_start` de
  1e, `period_end` de laatste dag of de einddatum; geen migratie). Een EIGEN stand `uurschemaVan` (niet in het detail of de
  maandlaag: een weigering van deze ene vraag houdt alleen die stand open); de eerste nacht haalt 24 maanden in en ruimt het
  oude totaal op. Tot dan staat het uurschema in de volledigheidscontrole als "inhalen loopt". Toets:
  `lib/sync/__uurschema_maand_test.ts`. Wat de maandanalyse niet leest, staat met reden in `MAAND_LEEST_NIET` (niet in
  `BENODIGD.monthly`), ook een tabel waarvan de lezer klaarstaat maar die de route nog niet aanroept; de toets (U7) telt
  alleen een `.from` in code die vanaf de maandroute AANGEROEPEN wordt en faalt zodra een aangesloten tabel nog in die lijst
  staat. Een vraag die Google WEIGERT (queryError) op het uurschema maakt de run niet partial (`VRAAGWEIGERING_BUITEN_STATUS`
  in de orchestrator; anders wachtte elke Google-analyse op `nachtsync_onvolledig`); een storing wel. De vraag met uur naast
  maand is niet live nagekeken: kijk na de eerste nacht `sync_runs.dataset_results` na voor `ads_ad_schedule_performance`.
- **De volledigheidscontrole** (`lib/sync/volledigheid.ts`, zuiver; lezer `lib/sync/volledigheid-lezen.ts`): per klant en
  dataset verwacht tegen aanwezig, met als uitkomst volledig, account jonger, niet van toepassing, Google levert het niet
  (met de vaste zin), bewaarregel, inhalen loopt of ophalen mislukt. Bron: de tabellen zelf en `google_dag_stand`, niet
  `ads_dimension_availability`. Geen Google-sync (demo, toets) of een terugtest: niets (geen blok, geen poort).
- **In de analyses** (weekly, biweekly en monthly van Google via `buildEnrichmentContext`, de Second Opinion): een blok
  "Databasis" in de prompt; een AUTOMATISCHE run (`triggeredBy` cron) met een gat in een benodigde dataset (`BENODIGD`)
  krijgt 409 en wacht; een handmatige run krijgt de regel "Nog niet compleet: ..." bovenaan; de tekstpoort
  (`poortOntbreekt`) vervangt elke "data ontbreekt"-zin over iets dat er staat (of zonder dataset) door de regel uit de
  Databasis; de Second Opinion zet bij "Niet beoordeeld" de reden erbij. Tegenvoorbeelden: `lib/sync/__volledigheid_test.ts`,
  voeg er een toe als je een nieuwe vindt.

**De controle draaien** (alleen lezen, NIET in `scripts/gates.sh`: hij zegt iets over de stand van de sync, niet over de code):

```
node scripts/check-datavolledig.mjs                  # alle Google-klanten met een sync
node scripts/check-datavolledig.mjs --klant <id> --alles
node scripts/check-datavolledig.mjs --json pad.json
```

Exit 0 volledig, 1 een gat (met klant en dataset), 3 niet gemeten. Draai hem na een nacht met de nieuwe sync en vóór de
hertest van de analyses: pas bij 0 is er geen excuus meer.

## Nachtsync per accounttijdzone

Besluit eigenaar (11 december 2026, taak 33, met Basic-toegang): elk Google-account synct 's nachts in zijn EIGEN
tijdzone (`customer.time_zone`), zodat gisteren daar afgesloten is. Automatisch, geen keuze voor de gebruiker. Eerst
03:00-05:00; dezelfde dag (besluit eigenaar: "Kunnen we 01:00 tot 03:00 doen? Dan is er ook nog tijd om later in de nacht
de cron op alle accounts te hebben voor de analyses zodat die al klaar staan voor de dag begint.") **01:00-03:00**, met
daarna per account het analysevenster 03:00-07:00 voor Google (Meta, LinkedIn en Microsoft na de kanaalronde; zie "De cron aanzetten"). Regels en voorbeelden in de kop van
`lib/sync/nacht-tijdzone.ts` (zuiver); de lezer `lib/sync/nacht-stand-lezen.ts` (alleen SELECTs).

- **Elk uur.** `/api/sync/cron` staat op `"7 * * * *"` (`NACHTSYNC_SCHEMA`, vercel.json; was `"15 8 * * *"`). Per uurrun
  doet een klant mee als het lokaal 01:00-03:00 is (`NACHT_VAN_UUR`/`NACHT_TOT_UUR`) en hij voor de lokale datum van
  vandaag nog geen geslaagde (of deels geslaagde) run heeft (twee kansen per nacht, 01:07 en 02:07), daarna dezelfde dag
  via de INHAAL, of via het VANGNET: meer dan 27 uur geen geslaagde run en de laatste poging minstens 6 uur geleden.
- **Zomertijd.** De wissel valt om 02:00 of 03:00 lokaal, midden in het venster. Daarom telt het venster UREN SINDS DE
  LOKALE MIDDERNACHT (`sindsLokaleMiddernachtMs`), niet het uur op de klok: elke nacht precies twee kansen (vooruit:
  01:07 en 03:07 zomertijd; terug: twee keer 01:07 in Los Angeles, eerst PDT en dan PST, of 01:07 en 02:07 zomertijd in
  Amsterdam, waar de tweede 02:07, wintertijd, erbuiten valt) en per lokale datum precies één geslaagde run. N7 in de toets speelt de wisselnachten van Amsterdam en Los Angeles uur voor uur af. Een onleesbare stand: geen Google-klant (anders viel iedereen onder het vangnet).
  Handmatig iedereen tegelijk: `?alle=true`.
- **De tijdzone** komt uit de maandvraag FROM customer (0 operaties) en staat op de rij van de maandlaag in
  `sync_runs.dataset_results` (`laag.tijdzone`): geen migratie. Zonder bekende tijdzone `Europe/Amsterdam`. De sync rekent
  "vandaag" (de einddatum, `getDateRange13Months`) in die tijdzone; de eerste sync van een account nog in UTC.
- **Quotum per quotumdag van Google** (middernacht Pacific, `quotumDagStart`): na een 429 op het dagquotum deze quotumdag
  start er tot de reset geen Google-klant (`quotumOpDezeQuotumdag`), en de cron start niet meer dan
  `NACHTSYNC_OPERATIES_PER_QUOTUMDAG` (15.000 - overdag - ontdekking - live plafond - live analyses = 12.432, sinds 18 december 2026; 12.632 daarvoor; sinds 12 december 2026 met tot 25 maandvragen voor de PMax-plaatsingen op een volle nacht; geschat uit de cronruns
  sinds de reset, `begrensOpQuotumdag`). `MAX_EERSTE_SYNCS_PER_NACHT` geldt per quotumdag.
- **De kanaalronde** (Meta, LinkedIn, Microsoft) één keer per dag, in de uurrun van 10:07 UTC (`KANAAL_UUR_UTC`). De
  niet-gekoppelden krijgen hun statusrij ook alleen dan.
- **De ontdekking** elk uur gepland (`"2 * * * *"`), per bureau één keer per lokale dag in het uur vóór de nachtsync
  (00:00-01:00 in de bureautijdzone: de meest voorkomende accounttijdzone van zijn klanten), zelfde vangnet.
- **Code Rood** staat nog steeds niet in vercel.json. Wie hem plant: elk uur na de nachtsync (bijvoorbeeld `"50 * * * *"`)
  met `?na_nachtsync=true` (alleen de klanten die het afgelopen uur synchroniseerden).
- **Live lezingen**: geen voorrangsvenster meer (`nachtsyncVenster` is weg); alleen het dagplafond.
- **Overgang** zonder dubbele of gemiste dag: de sleutel is de lokale datum (Amsterdam ~16 uur na de laatste run van
  08:15 UTC; vanaf de TWEEDE nacht Los Angeles ~25 uur en Tokio 8 uur: de eerste nacht kent nog geen run een tijdzone en
  draait iedereen in het Amsterdamse venster); de vensters van de sync zijn zelfherstellend (30 dagen naloop).
- **Datum van de sync in UTC.** `dataTotVanMaandbron` (`lib/sync/datastand.ts`) leest de sync op zijn UTC-datum. Een
  Nederlands account synct in de zomer om 01:07 CEST = 23:07 UTC, de UTC-datum van gisteren: de maandbron zegt dan een dag
  te vroeg "t/m" (de veilige kant). Met de tijdzone van het account erbij is dat op te lossen; nog niet gedaan.
- Toets: `lib/sync/__nacht_tijdzone_test.ts` (ook syncClient tegen de nep-API). Na de eerste nacht na te kijken met een
  SELECT: `nachtplanning` in het antwoord van de cron (Vercel-logs), en per klant een run om 01:07 of 02:07 lokaal.

## Eén kanaal: het sjabloon zet het kanaaltabblad

Besluit eigenaar (12 december 2026): bij een klant met maar één kanaal (geen tabblad Alle kanalen) is het kanaaltabblad
het Overzicht, en het sjabloon (opgeslagen, of `?indeling=sjabloon:`) bepaalt daar de blokken: een kanaalvariant per
sjabloon uit de bestaande kanaalcatalogus (`KANAAL_SJABLOON_BLOKKEN` in `lib/indeling/kanaal-sjabloon.ts`). Een eigen
kanaalindeling van de klant wint; klanten met meer kanalen (en de demo) veranderen niet. De woorden in de band blijven de
kanaaltaal (met conversiewaarde omzet en ROAS); wat een sjabloon vraagt en de klant niet heeft (beurs of beurseditie,
regio's, leads, omzet) staat als rustige uitleg boven de blokken (zonder verwijzing naar Instellingen voor een
meekijker). "Niet voor klant" van het bureau en van het Overzicht gaat mee naar de variant; de server geeft een viewer
een bureaulijst daarom als `bureaustandaard` met de verborgen blokken als alleen `{ id, voorKlant: false }`. De PDF
volgt met zijn opbouw het sjabloon al los van het aantal kanalen (zijn taal komt uit het voorstel).
`?demokanaal=<kanaal>` maakt alleen van een demo-klant een klant met één kanaal (de rookproef,
`EEN_KANAAL_PROEFPAGINAS`). Toets: `lib/indeling/__kanaal_sjabloon_variant_test.ts`; uitleg en tabel:
`docs/fase7-kanaaltabs-indeling.md`, "Een klant met één kanaal".

Besluiten eigenaar (12 december 2026, na de review):

- **Leadgen met een conversiewaarde** ("waarom niet en roas en cpa laten zien?"): bij een leadtaal blijven leads en
  CPL leidend; Conversiewaarde en ROAS staan erachter (taal `leads_waarde` in `lib/indeling/kanaaltaal.ts`) alleen als
  de waarde BETEKENISVOL is, anders `leads` zonder ROAS. Met omzet is de leadtaal alleen Leadgen B2B (regel of keuze)
  of een BEWUST gekozen Beurs of Management (keuze of bureaustandaard) met leadsignaal; een Beurs of Management uit de
  regels met omzet blijft omzet (review 12 december 2026: het leadsignaal staat bij elke klant met LinkedIn-data aan,
  `one_click_leads` zit in de standaardselectie, en de demo verloor zo Omzet en ROAS). Eén pure functie:
  `waardeBetekenisvol` in `lib/indeling/waarde-betekenisvol.ts`. Per actie eerst geen waarde, telwaarde of echte
  waarde. Betekenisvol is (1) campagnes met MAXIMIZE_CONVERSION_VALUE of TARGET_ROAS dragen minstens 25% van de kosten
  EN er is echte waarde (Max Conversion Value op 1 per lead is Max Conversions; zonder enige actiemaand telt de
  biedstrategie alleen), of (2) een offline of geïmporteerde conversieactie (UPLOAD_CLICKS, UPLOAD_CALLS, Salesforce,
  winkelverkopen, ...) brengt waarde boven een telling, of (3) de waarde per conversie van een actie varieert echt; bij
  (2) en (3) moet die echte waarde minstens de helft van alle conversiewaarde zijn. Telwaarde: 0, hoogstens 1 per
  conversie, "altijd de standaardwaarde", en (niet offline) een reeks die de standaardwaarde verklaart (hoogste maand
  op de standaardwaarde, of elke maand een geheel aantal keer de standaardwaarde) of een TRAP (hoogstens twee niveaus,
  elk aaneengesloten, met hoogstens één overgangsmaand: een vaste leadwaarde die één keer is aangepast). Echte waarden
  onder een ruime standaardwaarde zijn geen telwaarde. Grens: met alleen maandgemiddelden zijn conversiewaarderegels
  op een vaste leadwaarde niet van echte waarde te onderscheiden. Niet te lezen = niet bewezen = geen ROAS. De invoer
  komt uit de synctabellen (`lib/google-db/waarde-signaal.ts`, alleen SELECTs) en wordt alleen gelezen als hij de taal
  kan veranderen (`waardeSignaalNodig`: omzet en zonder signaal `leads`): de band vraagt
  `/api/google-ads/client-data?client_id=..&alleen=waarde` (Alle kanalen en het kanaaltabblad), de PDF leest hem in
  `rapport-indeling.ts`. De uitleg boven de blokken volgt de reden (`waardeReden`): alleen bij `telwaarde` "een vaste
  waarde per conversie"; niet te lezen of geen waarde geeft een neutrale zin. Toets:
  `lib/indeling/__waarde_betekenisvol_test.ts` (met de tegenvoorbeelden: 1 per lead, 0, mix van waarde en geen
  waarde, tROAS op 5% van de kosten, Max Conversion Value op 1 per lead, waarde onder de standaardwaarde, een
  aangepaste vaste leadwaarde); een nieuw tegenvoorbeeld komt daar eerst bij.
- **E-commerce**: omzet en ROAS ook in het verloop (Google: omzet per maand en ROAS per maand; de andere kanalen:
  spend en omzet, ROAS bij de kerncijfers) en in de campagnetabel (kolommen Omzet en ROAS), binnen de kanaalvariant
  (`OmzetInBlokken`, regels in `lib/indeling/omzet-beeld.ts`). Zonder gemeten omzet: geen kolommen en geen reeks
  nullen, de grafiek zegt het in één zin en de bestaande uitleg boven de blokken blijft. Toets:
  `lib/indeling/__omzet_beeld_test.ts`.
- **Lokaal**: geen blok voor regio's en locaties ("later"); de uitleg boven de blokken blijft.

Open voor de eigenaar (review 12 december 2026), bij leads met waarde:

- **Alleen Google levert het waardesignaal.** Een leadklant met alleen Meta, LinkedIn of Microsoft en echte offline-
  of CRM-waarde (bijvoorbeeld aankopen via de Conversions API) krijgt nooit een ROAS, ook niet op zijn enige
  kanaaltabblad. Ervoor nodig: per kanaal de conversieacties met hun waarde in de sync.
- **De som over kanalen.** Bij `leads_waarde` telt de band de conversiewaarde van ALLE kanalen op, terwijl alleen Google
  beoordeeld is: een vaste 1 per lead op LinkedIn komt zo mee in "Conversiewaarde" en in de ROAS. Keuze: zo laten, of
  bij `leads_waarde` de waarde en ROAS alleen over Google tonen.
- Na deze reparatie de rookproef en `check-cijfers-gelijk.mjs` op de demo draaien zodra bouwen weer mag (de demo moet
  Omzet en ROAS houden).

## De nieuwe weergave is de standaard

Besluit eigenaar (16 december 2026, met Jesse): "de nieuwe weergave moet de standaard worden." `STANDAARD_WEERGAVE` in
`lib/weergave.ts` staat op `"nieuw"`; de serverpagina (cookie) en het script in de `<head>` (`lib/weergave-init.ts`)
lezen dezelfde constante, dus zonder keuze is de eerste verf meteen de nieuwe chrome. Wie zelf "oud" koos (localStorage
of cookie) houdt die keuze, en `?weergave=` gaat voor. Een script dat een klantpagina opent, zet ALTIJD `?weergave=`
(oud of nieuw): zonder meet een "vertrouwde" pagina stil de nieuwe. `lib/__weergave_standaard_scripts_test.ts` faalt
op een klant-url zonder weergave in de meetscripts. De kaartoverloop meet de vaste tabbladen in BEIDE weergaven (alleen
hij ziet tekst buiten de kaartrand). Wat van de oude uitrollijst nog open is (de meting van 12 november haalde 13 normen
niet, de proef met twee mensen, het eerste bezoek aan een echte klant met meer kanalen): `docs/overzicht-nieuwe-weergave.md`,
"Voor de schakelaar standaard aan kan". Terug: de constante, en de tests van de standaard mee
(`docs/overzicht-nieuwe-weergave.md`, "Terugdraaien").

## Website-analyse (Second Opinion #1-8)

Besluit eigenaar (17 december 2026: "Van mij mag het in vercel als dat jouw advies is. Ik heb geen voorkeur"): de browser draait in Vercel zelf (`@sparticuz/chromium` 152.0.0, alleen in de functie van
`/api/analysis/website-audit` via `outputFileTracingIncludes`), geen externe renderdienst; het beeldoordeel staat achter
`WEBSITE_BEELDOORDEEL=aan` en heeft nog geen model (`BEELD_REGISTRATIE` is `null`, eerst de proefbank met akkoord). Alles in
`lib/website/`; de Second Opinion meet zonder verse meting (30 dagen) eerst de website via een interne aanroep. Regels:
Chromium alleen in `lib/website/renderer-playwright.ts`; elk verzoek langs `veiligAdres`, elke navigatie langs robots.txt
van de origin van dat adres (`magOphalen`), doorverwijzingen haalt de route zelf op (de browser stuurt ze niet langs
`context.route`); bekende trackers tegengehouden (`isTracker`; de lader van GTM bewust niet); een poging waarin geen
enkele pagina van de klant laadde, telt nooit als verse meting en kost geen credit (`isMislukteMeting`); de website-JSON
(sop_type `website_audit`) hoort niet als "laatste SOP" in een prompt of in de publieke teller; nooit klikken of invullen; geen schermafbeelding of volledige paginatekst opgeslagen (G17 in de juridische
test). "Goed" alleen met bewijs voor elk vereist signaal. Browsercontrole (niet in de poorten):
`tsx --tsconfig ./tsconfig.json scripts/check-website-extractie.ts --zelftest`. Migratie 144 (website en concurrenten als
klantfeit) is GEDRAAID op 17 december 2026 (akkoord eigenaar); een invoerveld in Instellingen is er nog niet. Uitleg, drempels en open punten: `docs/website-analyse.md`.

## De browser-rookproef

`scripts/rookproef.mjs` opent op 390 px elke hoofdpagina van de demo-klant: Vandaag, God View (demo en
upsell), Portfolio, Klanten, en per klant elk tabblad in de vertrouwde en de nieuwe weergave en elk kanaal. Hij faalt op
een pageerror, een consolefout, een antwoord van 500 of hoger, de foutpagina van Next of een melding
van een van onze error-grenzen (`data-foutgrens`), een pagina zonder een enkel kerncijfer waar er een
hoort, zijwaartse scroll, en een tabbladknop die niet te vinden is.

Sinds 7 december 2026 ("God view mag nooit de standaard zijn") is `/vandaag?demo=1` zonder sessie de
cockpit in demomodus en eist de proef daar het blok "Voorstellen die wachten, per klant"
(`[data-wachtend-per-klant]`, alleen aanwezigheid). Dat blok hangt af van de lezingen van de hook
(`lib/feed/use-today-feed.ts`, firstErr): zonder service-sleutel op de server staat het er niet. God
View staat op `/god-view`: met `?demo=1` de demo (GodViewDemo), zonder de upsell.

**Wanneer:** na elke wijziging aan een pagina, een tabblad, een datahook of de opmaak, en altijd voor
een merge. tsc, de tests en de build zien geen van deze fouten: een renderfout in een onderdeel haalde
de hele klantpagina onderuit terwijl alles groen stond.

```
npx next build && O1_AUTH_ENFORCED=false npx next start -p 3190      # eerst bouwen, zonder draaiende server
node scripts/rookproef.mjs                     # of scripts/gates.sh browser
node scripts/rookproef.mjs --zelftest          # alleen de zelftest, geen server nodig
ALLEEN="nieuw kanaal" node scripts/rookproef.mjs   # alleen pagina's waarvan de naam dit bevat
```

De zelftest serveert een reeks bewust kapotte pagina's via `page.route` op een nep-adres en eist dat
elk om de juiste reden wordt afgekeurd, en dat een gezonde pagina wordt goedgekeurd. Faalt de
zelftest, dan faalt het script.

De kanaaltabbladen opent hij op `&kanaalindeling=standaard` (dashboard-indelingen fase 7: een eigen
kanaalindeling op de demo verandert die pagina's dan niet), en daarnaast per kanaal de proefindelingen
uit `KANAAL_PROEFPAGINAS` (`?kanaalindeling=blokken:...`) en de kanaal-editor (`&kanaal=<k>&editor=open`).
`?indeling=standaard` zet ook elk kanaaltabblad op de standaard.

Welke pagina's een kerncijfer moeten tonen staat in `schermen()` in het script. Die lijst is gemaakt
uit de code en nog niet tegen een draaiende server gelegd; de eerste echte run kan dus een pagina
afkeuren die terecht geen groot getal toont. Pas dan de lijst aan, met een reden erbij, en niet de
detector.

## Privacy en voorwaarden op de site

`/privacy` (Nederlands, gaat voor) en `/privacy/en` (Engels) renderen `docs/juridisch/privacy-statement.md` en
`privacy-statement.en.md`; ze gaan samen live of geen van beide (ze linken naar elkaar). Footer: "Privacy" naar
`/privacy/en`, "Privacy (NL)" naar `/privacy`; de Branding-URL in Google Auth Platform moet exact een van beide
zijn. `/privacybeleid` stuurt door. `/voorwaarden` (Nederlands, gaat voor) en `/terms` (Engels; de "Terms of service
link" in Google Auth Platform) staan klaar als initiatief van een natuurlijk persoon, zonder KvK- of btw-regel
(besluit eigenaar: "Zet de terms dan live met wat al wel kan"), met de verwerkersvoorwaarden als bijlage 1; ook die
twee gaan samen live of geen van beide, en de footer heeft dan "Terms" en "Voorwaarden (NL)". De ingevulde termijnen
en bedragen zijn goedgekeurd door de eigenaar op 10 december 2026 (`VOORWAARDEN.openPuntenBevestigd` op true; niet
door een jurist gecontroleerd): met de volgende deploy staan beide live. Een gewijzigde waarde of tekst is een nieuwe
versie (`VOORWAARDEN.versie` en `datum`). Open: de jurist en de KvK (dan rechtsvorm, KvK- en btw-nummer invullen, de
aanhef volgt). De gegevens staan alleen in
`lib/juridisch/bedrijfsgegevens.ts`.

Tekst wijzigen: in BEIDE `.md`'s (privacy of voorwaarden), daarna `lib/juridisch/__juridisch_test.ts`. Die faalt op een plaatshouder, op
zichtbaar onaf ("te bevestigen", "TBD", ...), op een ontbrekende of gewijzigde Limited Use-zin (letterlijk, met
link), op ongelijke opbouw NL/EN, en op een bewering die de code niet meer waarmaakt (groep G: cookies,
browseropslag, trackers, bronnen, Google Ads-resources, alleen lezen, AI-privacybeleid, zoektermretentie,
ontkoppelen, back-ups, toegang van platformbeheerders). Nieuwe cookie, `setItem`, tracker, AI-aanbieder, databron,
zoektermtabel of GAQL-resource: eerst paragraaf 2.3, 4, 6, 7 of 10 in beide talen, dan de lijst in de test.
Stand en open vragen: `tsx --tsconfig ./tsconfig.json scripts/juridisch-status.ts`. Open punt: privacy 1.2 en
voorwaarden 1.0 zijn niet door een jurist gecontroleerd; verder, vóór het indienen bij Google, God Mode, het eigen
Google-token van Ctrl PPC, de homepage-teller en de benchmarks tegenover Limited Use; de actuele lijst geeft het
statusscript (`docs/juridische-paginas.md`).

## De error-grenzen

`app/(app)/foutgrens.tsx` heeft de melding en `OnderdeelGrens` (Next's `unstable_catchError`). Er zijn
drie lagen: om de inhoud van een klanttabblad (kop, navigatie en andere tabbladen blijven werken),
`error.tsx` per routegroep (de zijbalk blijft), en `app/global-error.tsx` voor een kapotte
root-layout. De melding zegt wat er misging, waar, de foutcode voor de serverlogs, en heeft een knop
om opnieuw te proberen. Een nieuw zelfstandig onderdeel dat eigen data ophaalt, kan in een eigen
`<OnderdeelGrens onderdeel="...">`.

## Het AI-voorstel voor een indeling (fase 8)

"Stel een indeling voor" in de editor (`lib/indeling/ai-voorstel.ts`, route `/api/indeling/voorstel`)
STAAT UIT: alleen met `INDELING_AI=aan` (de blokkenstap ook `INDELING_AI_BLOKKEN=aan`), en ook dan
alleen voor demo-klanten; die tweede grens staat in code (`magIndelingAiVoorKlant`), niet achter een vlag.
Stap 1 is het beslisniveau (sjabloon uit een vaste set zonder Management, drempel 0,8; eronder GEEN
voorstel); bij een fout of ongeldig antwoord de regels van `stelSjabloonVoor`, nooit een ander model.
Naar het model gaan alleen kenmerken (`AiKenmerken`): geen bedragen, namen of ids. De AI slaat nooit
op: het voorstel is een concept, alleen Opslaan schrijft. Dagplafond 20 per bureau per UTC-dag via
migratie 121 (GEDRAAID op 8 december 2026; zonder die tabel: 503 en geen modelaanroep, fail closed), plus het maandplafond.
Elke aanroep in `llm_usage` (sop_type `indeling`). Toets: `lib/indeling/__indeling_ai_test.ts`, met
nep-beslis en nep-niveau; een echte proefbankronde is een aparte stap met akkoord. Spec: `docs/fase8-indeling-ai.md`.

## De cijfercontrole

`scripts/check-cijfers-gelijk.mjs` leest dezelfde cijfers op meerdere pagina's af, allemaal op
`?periode=last_12m`: Overzicht oud tegen nieuw, de kanaalkaarten opgeteld tegen de totaaltegel,
Overzicht tegen Campagnes, Prognose tegen Doelen (het jaardoel), Portfolio tegen het Overzicht.
Elk verschil groter dan de afronding van de minst precieze weergave is een fout, met beide plekken
erbij. Een cijfer dat op een van de twee plekken niet af te lezen is, is NIET GEMETEN (exit 3).
Draai hem na elke wijziging aan een totaal, een venster of een conversieselectie. Ook met
`--zelftest`.

De rij van de klant op Portfolio wordt gekozen op de link naar `/client/<id>`, niet op de tekst: het
scorebord toont de naam, het id staat alleen in de href. Wat niet als tegel staat, leest hij op een
merkteken dat de pagina zelf zet: `data-cijfer="jaardoel"` met `data-kpi` en `data-reeks` (Prognose en
Doelen; alleen dezelfde reeks wordt vergeleken), en
`data-cijfer="kanaaltotaal-conversies"`/`"kanaaltotaal-kosten"` op de totaalrij van de kanaaltotalen
(Campagnes, alleen in de nieuwe weergave). Haal zo'n merkteken niet weg; `lib/__cijfer_merktekens_test.ts`
bewaakt ze. Alles staat in de zelftest met een nep-pagina die goed-, af- of niet-gemeten wordt.

Op Campagnes (nieuwe weergave, Alle kanalen) legt hij ook per kanaal de rij in de kanaaltotalen
(`data-cijfer="kanaalrij-kosten"`/`"-conversies"` met `data-kanaal`) naast de totaalrij van de
campagnetabel van dat kanaal (`data-cijfer="campagnes-totaal-kosten"`/`"-conversies"`, zelfde
`data-kanaal`), op `last_12m` en op een periode PER DAG (de 1e t/m de 20e van de vorige maand). Die
tweede is nodig: op hele maanden kan een kanaalrij die maanden telt niet van een telling per dag
verschillen, midden in een maand wel.

Beide kanten tellen dezelfde dagen uit dezelfde sync (`lib/campagnes/campagne-periode.ts`):

- Een periode die niet als maandkeuze kan: de kanaalrijen per dag, met de telling van de kerncijfers
  (`useDagTelling`, `kanaalTotalenUitDagTelling`); de campagnetabellen per dag uit de `*_campaign_daily`
  tabellen, Google uit `ads_campaign_daily` met voor het deel vóór de dagopslag hele maanden en het
  label van `splitsOpDagOpslag`.
- Hele maanden: de kanaalrijen uit de maandrijen, en Google in de campagnetabel uit
  `ads_campaign_monthly`, niet uit de dagrijen. Dag- en maandrijen komen uit twee syncmomenten: op de
  demo telt november 2026 per dag € 5.579 en 49 conversies, per maand (en in `fact_core`) € 5.576,66 en
  47,12. Ze tellen dus NIET overal hetzelfde op; de lopende maand is het verschil.

Alleen GEMERKTE totaalrijen tellen: de campagnetabellen in de vertrouwde weergave hebben een vast
venster en geen merkteken, en met een gekozen beurs dragen ze er ook geen (dan is het de som van de
beurs, niet van het kanaal). Een kanaal dat aan maar een kant staat, is NIET GEMETEN met de kant die
ontbreekt; geen enkel merkteken op Campagnes ook. De Google-campagnetabel op het tabblad Google
(`campaign-table.tsx`) volgt in de nieuwe weergave dezelfde regels en merktekens; hij staat niet op
dezelfde pagina als de kanaalrijen en wordt dus niet vergeleken.

In de demo-seed is het account van Meta en LinkedIn de som van zijn campagnes, per dag, vanaf
dezelfde eerste dag (`accountUitCampagnes` in `scripts/demo/seed-demo-client.ts`, bewaakt door
`lib/demo/__seed_samenhang_test.ts`). Een verschil tussen kanaaltotaal en campagnetabel is daar dus
een fout in de code, geen seedprobleem.

De verandering per campagne staat er alleen waar hij eerlijk is: beide periodes op dezelfde korrel,
exact, en allebei op of na de eerste campagnerij van de bron (`bronStart`). Begint een periode
eerder, dan geen percentage en ook geen "nieuw" of "gestopt", met de reden boven de tabel: op de demo
begint `microsoft_campaign_daily` op 11 okt 2025, en twaalf maanden tegen vorig jaar was zonder die
regel 21 dagen tegen 365 (+1.638%).

## De evaluatieset van de analyses

`lib/eval/demo-scenarios.ts` legt per demoscenario (S1 tot S20 uit de kop van
`scripts/demo/seed-demo-client.ts`, plus het stille scenario) vast welke bevinding een analyse hoort
te geven en waar hij moet zwijgen (GRA op koers, Inkoop onder de volumegrens, "kas kopen
tweedehands" te vroeg, de gezonde brandcampagne). `scripts/score-evaluatieset.mjs` scoort een
uitvoer daartegen: gevonden, gemist, vals, per scenario. Wat tussen `<!-- berekend:<naam> -->` en
`<!-- /berekend:<naam> -->` staat (de sectie Beursedities die de code in de maanddeliverable zet) knipt
`scoorTegenScenarios` vóór het scoren weg, zodat alleen modeltekst telt; haal die merktekens dus niet weg.

```
node scripts/score-evaluatieset.mjs --bestand analyse.md     # opgeslagen uitvoer, geen model
node scripts/score-evaluatieset.mjs --uit-db                 # laatste analyses van de demo (alleen lezen)
node scripts/score-evaluatieset.mjs --vers --bevestig-kosten # VERSE run: kost geld, alleen localhost
```

Draai hem na elke wijziging aan een prompt, een poort of de modelroutering, en vergelijk met de
vorige uitslag.

De mag-niet's toetsen op actie of de SLECHTE richting (kosten omhoog, opbrengst omlaag), niet op
"stijgt" of "daalt" los: een eerdere versie rekende "GRA stijgt +10% in conversies", precies de
ontworpen uitkomst, als vals af. Een lat die juiste uitvoer afrekent, stuurt prompts de verkeerde
kant op. Elke tegenvoorbeeldzin staat in `lib/eval/__demo_scenarios_test.ts`; voeg er een toe als
je een nieuwe vindt. Een verse run legt zijn prompts vast in `eval_fixtures`; `/api/eval/replay` speelt
ze af tegen een ander model en zet voor een fixture-set van demo-greentech de scenarioscore in de
scorekaart.

### De toetsset van de Google-weekanalyse

Naast de evaluatieset staat een TOETSSET: veertien gesimuleerde Google-accounts (`toets-01` t/m
`toets-14`, eigen bureau **Toetsset**, licentie growth) met dagdata per campagne over ruim dertien
maanden, waarop vooraf is vastgelegd wat de weekanalyse moet vinden, wat terecht is, wat NIET mag, en
waar "niets adviseren" of "eerst controleren" de juiste uitkomst is. De verwachtingen in gewone taal
staan in `docs/toetsset-google-week.md` (eerst door de eigenaar goed te keuren), de data in
`lib/eval/toetsset-google-week-data.ts`, de scorer in `lib/eval/toetsset-google-week.ts`.

**De toetsset dient nooit om prompts af te stemmen.** De evaluatieset stuurt prompts bij; de toetsset
meet daarna of het in het echt beter werd. Wie een prompt bijstelt tot de toetsset groen wordt, heeft
geen toetsset meer. Daarom is hij overal uitgesloten: `capture_fixtures` weigert een toets-account
(`magVastleggen`), de proefbank en `/api/eval/replay` spelen geen set van een toets-account af,
`score-evaluatieset.mjs` weigert `--klant toets-*`, en de scorer leent geen regels van
`demo-scenarios.ts`. Uit de lijsten van echte bureaus blijft hij vanzelf: eigen bureau, geen klantnummer
(de sync slaat hem over), `sops_enabled` uit, en de seed raakt `app_settings.api_clients` niet.

```
tsx --tsconfig ./tsconfig.json scripts/toets/seed-toetsset.ts --check          # signalen in de data, geen database
tsx --tsconfig ./tsconfig.json scripts/toets/seed-toetsset.ts --droog          # wat er zou gebeuren, alleen lezen
tsx --tsconfig ./tsconfig.json scripts/toets/seed-toetsset.ts --wis-analyses   # schrijven (alleen Toetsset en toets-*)
node scripts/score-toetsset.mjs --uit-db --bewaar runs/r1                      # laatste weekly per toets-account
node scripts/score-toetsset.mjs --runs runs/r1,runs/r2,runs/r3                 # runs naast elkaar
```

De data is klokrelatief (tot gisteren): seed en draai op dezelfde MAANDAG (de seed weigert een andere
dag: de route vergelijkt de laatste volle week, en alleen op maandag valt die tot en met gisteren), en
seed opnieuw met `--wis-analyses` voor elke volgende run, anders leest de weekly zijn eigen open punten
van de vorige run mee. De seed draait vóór het schrijven dezelfde signaalcontrole als `--check` en
schrijft niets als een case zijn signaal niet heeft; er is geen vlag om dat te omzeilen. De scorer rapporteert per run en per case apart (gemist signaal, valse actie, cijferfout,
terecht ingehouden, eerst controleren) en geeft met opzet geen totaal: een run die bij kapotte tracking
budget laat verhogen is geen "93%". Een signaal dat de huidige route niet kan zien (geen dag- en geen
vorig-jaarcijfers) staat er als onhaalbaar, niet als gemist. Een cijferfout is een bedrag of aantal
buiten de week- en maandrijen en de vensters erover, of een percentage buiten de vergelijkingen die de
route mogelijk maakt, getoetst tegen de metriek in dezelfde zin; ook dan is een verzonnen percentage
nog ongeveer een op vier keer toevallig raak, dus "cijfer 0" is een ondergrens, geen bewijs. Een
ontkende, afgeraden of beschreven ingreep telt niet als actie; de tegenvoorbeelden staan in
`lib/eval/__toetsset_google_week_test.ts`, voeg er een toe als je een nieuwe vindt. Een wijziging aan de
verwachtingen gaat eerst in het document, dan in de scorer, nooit andersom.

## Slagingspercentage van de analyses

`scripts/check-analyse-slagingen.mjs` (ook `scripts/gates.sh analyses`) leest uit `generation_jobs`
per cadans hoeveel runs afrondden, mislukten of vastliepen (running zonder update na
`STALE_RUNNING_MINUTES`), en faalt onder de grens (standaard 80%, `--grens`). Alleen lezen. Een
vastgelopen run telt als mislukt: hij leverde niets op en zei dat niet.

Hij faalt ook als er in het venster **niets** gestart is (dan noemt hij per cadans de datum van de
laatste afgeronde run), en als een vaste cadans langer dan zijn termijn niet afrondde
(`MAX_DAGEN_ZONDER_AFRONDING` in `lib/eval/analyse-slagingen.ts`). Een keten die stilvalt, levert geen
mislukkingen op maar stilte; een lege tabel mag niet als in orde lezen.

Staat er in `vercel.json` geen cron voor `/api/cron/trigger-sops`, dan zijn de analyses **niet gepland**
en zegt de poort dat, in plaats van "de keten staat stil": stilte is dan verwacht. Hij eindigt dan op
**3** (niet gedraaid, dus niet groen), behalve als het percentage van wat wel met de hand gestart is
onder de grens zit: dat blijft rood. Zet je de cron aan, dan geldt de termijnregel vanzelf weer. Let
op: de poort leest de repo, niet het Vercel-dashboard.

Per cadans staat erachter wie de runs startte: `gepland` (`generation_jobs.triggered_by = 'cron'`),
`handmatig` (de knoppen, scripts, een gebruikers-id) en `onbekend` (rijen van voor 14 november 2026,
toen het veld nog leeg bleef). Alleen weergave: de beslisregels kijken er niet naar. Gepland is het
CRON_SECRET **en** de vlag `automatisch` (`lib/progress/gestart-door.ts`): het geheim alleen dragen ook
handmatige aanroepen, zoals `score-evaluatieset.mjs --vers`. Een handmatige curl naar trigger-sops
zonder `dry_run` telt wel als gepland, want die draait het geplande pad. `createProgressJob` eist
`triggeredBy`.

**De cron aanzetten.** Klaar, maar nog niet gepland. Besluit eigenaar (6 december 2026): pas aanzetten als er echte klanten in zitten; op alleen demo- en mockdata is elke geplande analyse weggegooid geld; en (11 december 2026) pas na betaling en voor de klanten die hij noemt. Zet hem dus niet aan zonder dat akkoord. Het is deze ene regel in
`crons` van `vercel.json`:

```
{ "path": "/api/cron/trigger-sops", "schedule": "45 * * * *" }
```

Elk uur op minuut 45 (`ANALYSE_CRON_SCHEMA` in `lib/scheduler/sop-venster.ts`), elk een analyse (`limit` 1). Sinds 11
december 2026 volgt het analysevenster per account zijn tijdzone (besluit eigenaar, zie "Nachtsync per accounttijdzone"):
het venster geldt PER KANAAL van een klant. Een Google-analyse start alleen lokaal tussen 03:00 en 07:00
(`ANALYSE_VAN_UUR`/`ANALYSE_TOT_UUR`) en pas na een VOLLEDIG geslaagde nachtsync van die nacht (`analyseVensterBesluit`:
een run met status success op de lokale datum; na twee deels geslaagde runs stopt de nachtsync wel, maar wacht de analyse
als `nachtsync_onvolledig` op de volgende nacht). Per tijdzone zijn dat vier invocaties (03:45-06:45 lokaal; in een zone
die om 03:00 wisselt, zoals Helsinki, in de wisselnachten drie of vijf); de laatste is na hoogstens 800 s om 06:58:20
klaar. Meta, LinkedIn en Microsoft hebben geen nachtsync per tijdzone (de kanaalronde draait om 10:07 UTC,
`KANAAL_UUR_UTC`); hun analyses starten tussen 11:00 en 15:00 UTC (`KANAAL_ANALYSE_VAN_UUR_UTC`/`_TOT_`) en pas na een
geslaagde run van dat kanaal (status completed) met een UTC-startdatum na de laatste dag die de cadans nodig heeft
(`kanaalVensterBesluit`, anders `wacht_op_kanaalsync`; review 11 december 2026: in het nachtvenster las elke
kanaalanalyse een half gisteren, en die kanalen hebben geen volledigheidspoort). Die zijn dus niet vóór de werkdag klaar.
Het overzicht noemt per kanaal `buiten_venster`, `wacht_op_nachtsync`, `nachtsync_onvolledig` of `wacht_op_kanaalsync`
(met tijdzone en lokaal uur); een onleesbare stand start niets van dat kanaal (`nachtstand_onleesbaar`). De datum van de
analyse blijft Amsterdam (`isSopDue` op de UTC-datum, de routes op "vandaag" in Amsterdam): vanaf ~UTC+4 wordt de
maandanalyse een dag later due (kop van `lib/scheduler/sop-venster.ts`). Daarna eist de analyse-route nog de volledigheidspoort (`afsluitOordeel`, 409 met `uitgesteld`,
hier `due_deferred` met uitstelreden `data`). Handmatig testen buiten het venster: `?negeer_venster=true` (ook met
`dry_run`). Van 8 tot 11 december 2026 stond hier `45 8-11` (vier vaste invocaties na de nachtsync van 08:15 UTC), tot 8
december `20 5-8`, na de dagsync van toen (05:00). De route heeft
`maxDuration` 800 (het maximum van Vercel Pro met Fluid Compute; het plan staat niet in de repo, maar
`/api/sync/cron` draait al met 600 en dat deployt niet op Hobby), omdat hij wacht op analyse-routes met
600; een invocatie duurt dus korter dan het uur tot de volgende, en twee overlappen nooit. En hij wacht niet meer met `fetch`: undici geeft het na 300 s zonder headers op, wat de
`maxDuration` ook is, en de analyse-routes sturen pas aan het eind headers. Alle aanroepen uit de cron
gaan via `interneAanroep` (`lib/scheduler/interne-aanroep.ts`, node:http met een eigen deadline). Van de
51 afgeronde knop- en testruns sinds augustus duurden er 7 langer dan 300 s (biweekly tot 508 s); dat
de oude cron daar zou afbreken is een verwachting, want hij was nooit gepland. Een analyse start alleen
als zijn volle 600 s plus upload nog in de invocatie past (`lib/scheduler/sop-tijdbudget.ts`); wat niet
past komt terug als `due_deferred` met een `uitstelreden`.

**Met de analysewachtrij** (18 december 2026, klaargezet, NIET aan: migratie 145 niet gedraaid, `ANALYSE_WACHTRIJ` niet
"aan"). Doel eigenaar: ~150 maandanalyses per nacht, "slim en veilig, zonder dat Vercel, Supabase of OpenRouter overvraagd
wordt en de kwaliteit afneemt". Met de vlag en 145 verdeelt trigger-sops alleen (geen wachten): vullen, budget verversen en
werkers starten (`/api/cron/sop-werker`, elk één analyse in after(), maxDuration 800, claim van 900 s). De database dwingt een
plafond op gelijktijdige analyses af (`claim_analyse`, rijlock op `analyse_capaciteit`; standaard 8, 0-32, 0 = pauze; knop-runs
tellen mee), het budget per bureau (`LLM_MAAND_PLAFOND_EUR`) en de sleutel zitten IN de claim (reservering per run), een 429 of
overbelasting halveert de rem en de analyse wacht op HETZELFDE model (`lib/analysis/wachtrij-modus.ts`; nooit de terugval, nooit
minder stappen), een fout krijgt één herkansing en daarna de volgende nacht, en maandanalyses spreiden over de 1e-3e (vaste dag
per klant). Capaciteit met 8 tegelijk (alles in Amsterdam): ~1.800 plaats-minuten per nacht; gespreid ~470 nodig (klaar rond
04:05), ongespreid ~1.140 (rond 05:30), en met de rem op 4 past ongespreid niet. Het plafond stelt de platformbeheerder in
Beheer, "Analysewachtrij" (`PATCH /api/admin/analyse-wachtrij`, betaalschakelaar `analyse-plafond`); daar en in de bel staan
lopend, wachtend en waarom, de rem, het budget en de kwaliteit onder last. De analyses lezen Google live onder een eigen teller
(`LIVE_ANALYSE_PER_QUOTUMDAG` 200; de nachtsync heeft er 200 minder, 12.432). Zonder vlag of 145 verandert er niets. Het
schema met de wachtrij is `"5,20,35,50 * * * *"` (`ANALYSE_WACHTRIJ_CRON_SCHEMA`), ook niet in vercel.json. Aanzetten in
zeven stappen (GET /key nakijken, rookproef after() 700 s, 145 na `bash scripts/proef-145/proef.sh`, quotum, plafond in euro,
vlag met plafond 2 en één nacht met de hand, dan 4 en 8 en pas na betaling de cronregel) en de open punten: de kop van
`app/api/cron/trigger-sops/route.ts`, WACHTRIJ. Bewijs: `lib/scheduler/__wachtrij_simulatie_test.ts` (150 maandruns, nepklok,
nep-OpenRouter achter de echte router) en de SQL-proef met 40 parallelle claims en een zelftest zonder de lock. Kwaliteit onder
last per nacht: `node scripts/check-analyse-belasting.mjs` (alleen lezen, niet in de poorten; 0, 1 of 3).

Reken op twee pieken. Bij het aanzetten is alles due (de laatste runs zijn van augustus en september):
ongeveer 33 items (~24 Google in de vier nachtinvocaties, ~9 kanaal in de vier middaginvocaties: ~6 nachten
achterstand). En op de 1e van elke maand worden alle maandanalyses tegelijk due; de laatste komt dan uiterlijk op de 7e
tot 9e. Capaciteit: hoogstens één analyse per uur-invocatie (`limit` 1) voor ALLE tijdzones en kanalen samen; tijdzones
met overlappende vensters delen die (Amsterdam en Londen delen er drie, Parijs, Berlijn en Amsterdam alle vier; vier
due maandanalyses in Amsterdam en vier in Londen zijn samen vijf invocaties, niet acht), de laagste klant-id gaat voor.
Met alle klanten in Nederland: vier Google-analyses per nacht, zoals voorheen, plus vier kanaalanalyses na de
kanaalronde. Eerder nodig: verbreed het venster (`ANALYSE_TOT_UUR`), niet `limit`. Kosten,
geschat uit `llm_usage.cost_eur`: ~0,12 euro per run, ~19 runs per week voor de 8 klanten met
`sops_enabled`, dus ~0,33 euro per dag en hooguit ~0,90 per nacht voor Google en ~1,80 per dag met de kanalen (zo in de
pieken). Het volume volgt de due klanten, niet het aantal invocaties: een uur zonder klant in zijn venster kost niets. De
harde bovengrens is 24 analyses per dag (~2,90 euro gemiddeld, ~5,30 tegen de duurste run), alleen met due klanten in
zoveel tijdzones dat hun vensters samen elk uur dekken. De steekproef
voor weekly en biweekly is klein en onvolledig (niet elke run logt in `llm_usage`), en de synthese zit
er niet in. De volledige onderbouwing staat in de kop van `app/api/cron/trigger-sops/route.ts`.

## Back-up met herstelproef

`.github/workflows/backup.yml`: elke nacht om 03:00 UTC `scripts/backup/dump.sh` (pg_dump van public plus
`auth.users` en `auth.identities`, een schemabestand, de storage-bestanden met hun buckets en een manifest,
samen EEN gpg-versleuteld bestand), bewaard als Actions-artifact voor 35 dagen. De 1e van de maand herstelt `scripts/backup/restore-test.sh`
de nieuwste dump in een postgres-service-container en eist dat rijen, tabellen, RLS, views, functies,
triggers, policies, constraints, indexen en rechten kloppen met het manifest (`verifyInventaris` in
`lib/backup/policy.ts`; beide kanten tellen met `scripts/backup/inventaris.sql`). Daarna beschadigt hij
het herstel in een teruggedraaide transactie (een policy, een tabel, RLS, een GRANT, een constraint, een
index, en met storage een bestand) en eist dat de controle dat afkeurt. Niet gecontroleerd: sequencewaarden,
default ACL's, kolomrechten en rechten van andere rollen dan anon/authenticated/service_role/PUBLIC (kop van
`inventaris.sql`).

**Storage gaat mee sinds 7 december 2026, mits de secrets er zijn.** Met `SUPABASE_URL` en
`SUPABASE_SERVICE_ROLE_KEY` haalt `scripts/backup/storage-dump.mjs` alle objecten van alle buckets op via de
Storage-API (live: `agency-logos` publiek, `client-files` privé, samen 91 objecten; `meta-creatives` zodra die
bucket bestaat), met `buckets.json` (publiek/privé, grenzen) en de policies op `storage.objects` als tekst,
en eist per bucket evenveel bestanden als `storage.objects` telt. Aantallen en bytes per bucket staan in
`manifest.storage`; de herstelproef telt de uitgepakte bestanden na (`verifyStorage`), exact, zonder iets
te uploaden. Zonder de secrets gaat de databasedump door zonder bestanden (notice, `storage.meegenomen:
false`) en eindigt de herstelproef op "GESLAAGD (ZONDER STORAGE)" met een waarschuwing: dan zijn de
bestanden NIET bewaard. Zijn de secrets er en de buckets leeg, dan zegt hij "(STORAGE MEEGENOMEN, 0
OBJECTEN)". Elke download wordt bij de dump tegen `metadata.size` van Storage gelegd; korter is een
mislukte dump, want het manifest telt wat er gedownload is en zou een afgebroken bestand anders goedkeuren.

Wat niet meegaat of niet getest is:

- De vault (OAuth-tokens): elders onleesbaar; na een herstel koppelen bureaus opnieuw.
- Het terugzetten van storage in een ander project: buckets aanmaken volgens `buckets.json`, policies uit
  `policies.json`, bestanden uploaden. Handwerk, niet geautomatiseerd en niet geoefend; de herstelproef
  bewijst alleen dat de bestanden compleet in de back-up zitten.

**Melding bij falen.** Een mislukte dump of herstelproef opent een GitHub-issue (label
`backup-dump-mislukt` of `backup-herstelproef-mislukt`, `scripts/backup/meld-issue.sh`, job `melding` met
als enige `issues: write`) met de link naar de run en de eerste foutregel; ook een job die op zijn
`timeout-minutes` stopt (die staat als `cancelled`, niet als `failure`). Staat er al een open issue met
dat label, dan komt er een reactie bij. De eerstvolgende geslaagde run van dezelfde soort sluit het met een
reactie. GitHub mailt de eigenaar daarover zoals over elk issue in een repo die hij volgt. De POST naar
`NOTIFY_URL` blijft daarnaast (dat secret staat nog niet).

**Wat de eigenaar zet** (Settings, Secrets and variables, Actions), uitgelegd in de kop van backup.yml:

- `DATABASE_URL`: Supabase, Connect, **Session pooler** (`postgres.<ref>@aws-0-<regio>.pooler.supabase.com:5432`).
  Niet de directe verbinding: die is IPv6 en GitHub-runners hebben geen IPv6. Niet de transaction pooler
  (6543): daar werkt pg_dump niet.
- `GPG_PRIVATE_KEY`: de private sleutel, zonder wachtwoordzin. De publieke staat sinds 6 december 2026 in
  de repo (`scripts/backup/backup-publiek.asc`, vingerafdruk `03A6 60B4 ... 9226 96A0`); een secret
  `GPG_RECIPIENT` mag nog en gaat dan voor.
  Maken met `gpg --quick-generate-key` plus `--quick-add-key ... cv25519 encr`; de private sleutel ook
  offline bewaren (kluis van het bedrijf, en op papier of USB in een kluis). Zonder die sleutel is elke
  dump waardeloos, en een repo-secret is niet terug te lezen.
- `SUPABASE_URL` en `SUPABASE_SERVICE_ROLE_KEY` (optioneel, voor storage): dezelfde waarden als in Vercel.
  De sleutel omzeilt RLS; alleen de dumpstap krijgt hem.

**Eerste run:** elke push naar main die `backup.yml` of `scripts/backup/` raakt, draait `beide`; met de
hand kan ook (Actions, backup, Run workflow, taak `beide`). Zonder `DATABASE_URL`/`GPG_RECIPIENT` slaan
beide jobs over met een notice (niet ingericht is geen fout); staan ze er wel, dan faalt alles hard,
ook een herstelproef zonder `GPG_PRIVATE_KEY` of zonder dump van hooguit drie dagen oud.

Lokaal: `DOEL_URL=<lege wegwerp-database> BESTAND=<.tar.gpg> TSX=<pad naar tsx> bash scripts/backup/restore-test.sh`.
tsx staat niet in package.json; zonder werkende `TSX` stopt het script vooraf met exit 2. Het script
weigert een doel met tabellen in public. Nooit tegen de productiedatabase.

## Modellen kiezen

Een aanroep kiest een **niveau**, nooit een model: `callNiveau("licht" | "midden" | "zwaar", ...)` uit
`lib/analysis/llm-router.ts`, of `runStep({ ..., niveau })`. Welk model daarachter zit, met een terugval
bij een andere aanbieder, staat op één plek: `lib/analysis/model-registratie.ts`, per databeleid
(`LLM_DATABELEID`: `strikt` of `safety_retention`, leeg = `safety_retention`). Bij `strikt` hoort ook
"ZDR only" in het OpenRouter-account: per aanroep is safety retention niet helemaal uit te sluiten.
`lib/analysis/__model_registratie_test.ts` faalt op een model-id of modelnaam met versie buiten de
registratie (ook in commentaar), op `callOpenRouter` buiten de router en op een env-variabele die een
model kiest. Schrijf ook in commitberichten geen modelnamen.

**Een model wisselen gebeurt alleen na de proefbank**, dan de endpoints onder het beleid nakijken
(`GET https://openrouter.ai/api/v1/endpoints/zdr`), dan één regel in de registratie. Een proefrun met
echte aanroepen kost geld: alleen met akkoord van de eigenaar. De stappen staan in
`docs/ARCHITECTURE-MODEL-ROUTING.md` sectie 4.

### Het beslisniveau

Naast licht, midden en zwaar is er een vierde niveau, `beslissen`: een beslismodel dat geen tekst
schrijft maar een GETYPT oordeel geeft (een label uit een vaste set met kansen en een zekerheid, of
een ja/nee-kans) via de Decisions API van OpenRouter (`POST /api/alpha/decisions`, "alpha"). Welk
beslismodel het is, met zijn endpoint en databeleid, staat alleen in `BESLIS_REGISTRATIE` in de
registratie (en de aanbieder in `docs/subverwerkers.md`); de terugval is het licht-model van het beleid. Omdat dat een
ander protocol is, valt de AANROEPER terug: bij een fout, een weigering of een antwoord dat niet bij
de vraag past, draait hij zijn bestaande pad op `callNiveau("licht")`. `callBeslissen` (router) en
`callBeslissing` (client, de tweede en laatste fetch naar OpenRouter) doen geen terugval zelf.

- Vorm van verzoek en antwoord, met de bronnen en wat NIET gedocumenteerd is: `lib/analysis/beslis-api.ts`.
  Er komt geen reden mee ("Decisions models do not emit ... explanations"). Alles wat niet precies
  klopt is `ongeldig`, nooit "nee". De drempel is 0,8 (cascaderecept); onder de drempel volgt de
  code het label niet.
- **Zoektermen** (`lib/analysis/zoekterm-beslisser.ts`): `ZOEKTERMEN_BESLISSER=beslismodel` laat per
  zoekterm een label kiezen uit `relevant`, `irrelevant_negatief`, `merk`, `concurrent`, `twijfel`
  (per term, zoals het classificatierecept, niet per batch), met een vast oordeel per label; daarna
  draaien de vangrails en de rest van de route ongewijzigd. Leeg, `model` of een typefout: het
  huidige modelpad (`lib/analysis/zoekterm-modelpad.ts`, uit de route gehaald, ongewijzigd). De keuze
  per batch is `beoordeelZoektermBatch`; standaard roept die alleen het modelpad aan, met de hele batch.
  Het beslispad blijft binnen de `maxDuration` van de route: één poging per term met 5 s time-out,
  een totaalbudget per run (`BESLIS_BUDGET_MS`, 60 s, gedeeld door alle batches) en een
  stroomonderbreker (na 3 mislukte beslissingen op rij, of meteen bij 401/403/402-tegoed): daarna gaat
  alles van die run via het modelpad. Retry-After is begrensd op 10 s (`BESLIS_MAX_WACHT_MS`).
- **Geverifieerde cascade** (`lib/analysis/geverifieerde-cascade.ts`): `draaiMetCascade` draait een
  stap op een goedkoop niveau, laat het beslismodel toetsen aan een getypt criterium
  (`CASCADE_CRITERIA`: alleen getallen uit de invoer, beantwoordt de vraag) en draait alleen bij iets
  anders dan een expliciete goedkeuring (>= 0,8) het hogere niveau. Alleen met `LLM_CASCADE=aan`;
  standaard één aanroep op het hogere niveau, zoals vandaag. Geen stap in productie gebruikt hem nog.
- **llm_usage**: een beslissing logt met `usageUitBeslissing`, `call_label` `beslissen` en `niveau`
  LEEG: de check `llm_usage_niveau_check` (migratie 113) kent alleen licht/midden/zwaar, en een insert
  met `beslissen` zou stil falen. Wil je het als niveau zien: eerst die check verruimen.
- **Endpoints**: `lib/analysis/__model_registratie_test.ts` legt elk model uit de registratie (ook
  `beslissen`, terugvallen en proefkandidaten) tegen `lib/analysis/zdr-momentopname.json`, een
  uitsnede van `GET https://openrouter.ai/api/v1/endpoints/zdr`. Nieuw model: eerst die lijst, dan de
  momentopname bijwerken (alleen de modellen uit de registratie, per aanbieder `safety_retention`).
- Subverwerker: de aanbieder van het beslismodel staat in `docs/subverwerkers.md`. Pas aanzetten na
  de proefbank en een besluit.

### De proefbank

`scripts/proefbank.ts` (kern in `lib/eval/proefbank.ts`) legt per niveau een kandidaat naast het huidige
hoofdmodel, op DEZELFDE invoer en met DEZELFDE controles als productie.

```
tsx --tsconfig ./tsconfig.json scripts/proefbank.ts --sets <set>                       # alleen de schatting
tsx --tsconfig ./tsconfig.json scripts/proefbank.ts --sets <set> --bevestig-kosten --max-euro 5
tsx --tsconfig ./tsconfig.json scripts/proefbank.ts --vastleggen --cadans monthly --kanaal google_ads --bevestig-kosten
```

**Vastleggen.** `capture_fixtures: true` op weekly, biweekly, monthly (elk kanaal) en de
cross-channel-synthese schrijft per stap de VOLLEDIGE aanroep naar `eval_fixtures` (`lib/eval/vastlegging.ts`,
payload versie 2): prompts, strikt schema, maxTokens zoals de aanroeper hem gaf, temperatuur, label,
niveau, databeleid, het hoofdmodel met zijn redeneerinstelling (de nulmeting), de klant, en wat de
productiecontrole daarna nodig heeft (canonieke cijfers, databeschikbaarheid, live termen en
herstelcontext van een maandstap; de brondata van de extractie; de toegestane cijfers van de synthese).
**Alleen voor demo-klanten**: een vastgelegde aanroep bevat de hele prompt met de cijfers van de klant;
voor een echte klant geeft de route een 400 en weigert `legAanroepVast` zelf ook. Herstelpogingen
heten `repair`, checkpoints `checkpoint`; de proefbank speelt alleen `step` af. Payload is jsonb, dus
geen migratie. Een set van vóór versie 2 wordt geweigerd: die mist schema, maxTokens en controle.

**Afspelen.** De body naar OpenRouter is die van productie, veld voor veld (`lib/eval/__proefbank_test.ts`
legt de body van `runStep` naast die van de proefbank); alleen model, redeneren, `provider.ignore` en
de denkruimte bovenop maxTokens volgen de deelnemer. Op elke uitkomst draaien de productiefuncties
zelf: `parseStructuredStepOutput` (salvage, `validateStepOutput`, `validateFindingClaims`), de
herstelronde van de route (`shouldRepairStep`, `buildStepRepairUserMessage`, `pickBetterStepAttempt`)
en het stapdeel van `buildMonthlyQualityGate`; `parseFindings`/`parseRecommendations`,
`applyActionGating` en de brondata-toets; `parseSynthesisOutput` en de cijferpoort; daarna
`scoorTegenScenarios`. Vrije tekst (de signalerings- en slotstappen van weekly/biweekly) heeft in
productie geen eigen toets; daar telt de proefbank met de brondata-toets en zegt dat erbij. Per
deelnemer en stap: geldig, poort, herstelrondes, gemarkeerde getallen, scenario gevonden/gemist/vals,
tokens, werkelijke kosten (`usage.cost`, ook van mislukte pogingen), duur. Standaard 3 herhalingen.

**Kandidaten** staan in de registratie (`PROEF_KANDIDATEN`, per beleid en niveau, nagekeken tegen de
ZDR-lijst); `--kandidaat zwaar=aanbieder/model@high` (of `@budget:6000`) voegt er een toe, en het rapport
meldt dat die niet is nagekeken. `--beoordelaar` laat het zware hoofdmodel paarsgewijs oordelen
(`runPaarsgewijs`, twee passes met de posities verwisseld). Alleen een oordeel dat in beide passes
hetzelfde antwoord aanwijst telt; een oordeel dat met de positie meedraait, telt niet als "gelijk of
beter" maar helemaal niet, en onder 70% consistente oordelen is de regel niet gemeten (een beoordelaar
die altijd positie 1 kiest, liet hem anders leeg slagen). Is de beoordelaar ook deelnemer (op zwaar is hij
het huidige model), dan beoordeelt hij daar zijn eigen tekst; het script meldt dat, lees die paren blind mee.

**Kosten vooraf.** De schatting is een BOVENGRENS: elk zichtbaar antwoord en elke denkruimte vol, elke
herstelronde en elke beoordelaarsretry meegeteld, en elke aanroep maal `POGINGEN_PER_AANROEP` (3):
`callOpenRouter` probeert opnieuw bij een afgekapt, leeg of onleesbaar antwoord, en elke poging wordt
afgerekend. De prijs is die van het DUURSTE endpoint onder het beleid uit
`GET https://openrouter.ai/api/v1/endpoints/zdr` (`--zdrlijst pad.json` voor een opgeslagen kopie), en
nooit lager dan de lijst- of registratieprijs: de registratie noemt de mediaan, en de routering kiest
geen vast endpoint. Een model dat onder het beleid geen endpoint heeft, heeft geen prijs, en dan draait
er niets. De invoer is geschat (2,5 tekens per token, krap); alleen de uitvoer is een harde grens.
Er draait niets zonder `--bevestig-kosten` en een `--max-euro` waar de bovengrens onder blijft. Tijdens
de run telt een lopende rem (`maakKostenteller`) de werkelijke bedragen van stappen, herstelrondes en
beoordelaar (ook van mislukte pogingen) en weigert een aanroep die met al zijn pogingen vol boven
`--max-euro` zou kunnen komen; de run stopt dan met exit 1 en een rapport van wat er gemeten is, en geen
kandidaat is daarmee geslaagd. Elke aanroep gaat in `llm_usage` met `sop_type` eval.

**Uitkomst.** `rapport.md` en `rapport.json` met per niveau een tabel kandidaat tegen huidig (ook de
kosten van de beoordelaar per kandidaat en het aandeel consistente oordelen) en de slagingsregels: 0
fouten en 100% geldig (een stap die niet afrondt, wijst af, ook vrije tekst zonder poort), niet meer
gemist, 0 nieuwe vals, 100% door de kwaliteitspoort, herstelrondes ≤ nulmeting + 1, beoordelaar ≥ 80%
gelijk of beter. GESLAAGD alleen als elke regel ja is; een regel die niet gemeten is (geen beoordelaar,
geen scenarioset, gestopt op het plafond) maakt het NIET VOLLEDIG GEMETEN, niet groen. In `blind/` staat
per stap en herhaling één bestand met ALLE deelnemers van dat niveau onder geschudde letters (A, B, C)
zonder modelnaam: per paar een bestand liet de tekst van het huidige model in elk paar terugkomen. De
sleutel staat ernaast in `sleutel-blind.json`. Lees de blinde map vóór het rapport, want `rapport.json`
noemt de deelnemers.

**Het beslisniveau op de proefbank** (`lib/eval/beslis-proefbank.ts`, zelfde kostenrem en lopende rem):

```
tsx --tsconfig ./tsconfig.json scripts/proefbank.ts --zoektermen-vastleggen /tmp/zoektermen.json   # geen kosten
tsx --tsconfig ./tsconfig.json scripts/proefbank.ts --zoektermen [--zoektermen-fixture pad.json] [--deelnemers model,beslismodel] --bevestig-kosten --max-euro 1
tsx --tsconfig ./tsconfig.json scripts/proefbank.ts --cascade --sets <set> --bevestig-kosten --max-euro 5
```

De zoektermproef legt het modelpad en het beslismodelpad (met zijn terugval) op dezelfde termen en
scoort tegen `lib/eval/zoekterm-referentie.ts`: gelabelde demo-termen met een bron per label (S20
zoektermvervuiling, S19 "kas kopen tweedehands" = twijfel, de verspillende termen zoals "hydroponics
diy home", de goede en de merktermen ernaast). Per label precisie en recall, VALSE NEGATIVES (een term
die geen negative hoort te zijn als `irrelevant_negatief`), ook NA de vangrails, gemiste negatives,
kosten en duur. De demo-context is een reconstructie (de route leest Google Ads live); een set uit
een echte run in dezelfde vorm kan via `--zoektermen-fixture`. De cascadeproef speelt vastgelegde
stappen (niet op licht) zonder en met cascade af en legt de productiecontrole en de kosten naast
elkaar. Een term die bij het beslismodel terugvalt, telt mee in de kosten van het beslismodel.

**Wat hij niet meet.** Elke stap krijgt de vastgelegde prompt, dus de uitkomst van de eerdere stappen uit
de oorspronkelijke run: ketengedrag (een fout die doorwerkt) is niet gemeten. De acceptatie van de hele
maandrun, het herstel van de samengevoegde stap 7 en de checkpoints worden niet afgespeeld. De
herstelronde volgt de teller van de route (na meer dan 5 herstelrondes in een run alleen nog op fouten),
maar de volgorde van die rondes kan afwijken van een echte run.

`/api/eval/replay` speelt een fixture van versie 2 af met de maxTokens die de aanroeper gaf, en zonder
die (de vrije-tekststappen van weekly en biweekly) met de standaard van het niveau onder het vastgelegde
beleid (`zichtbaarVanVastgelegd`), zoals productie; niet met het vaste plafond van de replay.

Wat een aanroep kost komt uit de OpenRouter-respons (`usage.cost`) en gaat met niveau, aanbieder en
duur in `llm_usage` (`recordUsage(..., ...usageUitRespons(response))`); de prijzen in de registratie
zijn alleen de schatting vooraf voor het uitgavenplafond. Ook afgekapte, lege of onleesbare pogingen
en een mislukt hoofdmodel vóór de terugval worden afgerekend; die tellen in de respons mee
(`verlorenKostenUsd`). Een rij zonder `kosten_bron = 'openrouter'` is in het beheer een schatting.
Een nieuwe plek die een model aanroept, logt dus ook, met een test die de insert eist. De kosten per bureau, niveau en stap staan in het beheer onder "Kosten AI-verbruik".

## CI

`.github/workflows/pr-poorten.yml` draait op elke pull request **en op elke push naar main en naar
`claude/**`** (sinds 7 december 2026) hygiene, datagrond, tsc, de tests, de lint-ratel en de
detectorcontrole van de demo (`seed-demo-client.ts --check`).
Dat houdt een push naar main NIET tegen: Vercel deployt main meteen, de run zegt achteraf of het groen
was. Tegenhouden kan met een ruleset op main met de verplichte check `poorten` (zonder verplichte pull
request): dan eerst naar een `claude/**`-branch pushen, groen afwachten, en dezelfde commit naar main.
Dat zet de eigenaar zelf in GitHub (kop van `pr-poorten.yml`); het staat nog niet aan.
Op main heeft elke commit een eigen concurrency-groep (een wachtende run vervalt anders zodra er een
nieuwere binnenkomt, ook zonder `cancel-in-progress`). Een push naar `claude/**` met een open pull request
draait twee keer; bewust, want een overgeslagen check `poorten` telt bij GitHub als geslaagd.
Niet de build (geheimen), niet de databasepoorten (echte database), niet de browserpoorten (server);
dat staat in de samenvatting van elke run, zodat groen daar niet gelezen wordt als "alle poorten groen".

Lint draait als **ratel**: `node scripts/check-lint-ratchet.mjs` faalt op elke lintfout die er per
bestand en regel bij komt ten opzichte van `scripts/lint-basislijn.json` (199 fouten op 6 december
2026, vooral React-hooks-regels van Next 16). Los je fouten op, verlaag de lijst dan met `--bijwerken`;
verhogen weigert het script. Hij zit niet in `scripts/gates.sh`: eslint over de hele code duurt minuten.
