# Kanalen koppelen per bureau

Besluit eigenaar, 10 december 2026: "Wat als je 35 klanten hebt allemaal met 4 kanalen ... zonder dat iemand 3 uur
kanalen aan het connecten is." Stand: gebouwd en getest tegen nep-API's; **migratie 137 GEDRAAID op 11 december 2026**; de wekelijkse
controle **niet gepland**.

## Hoe het werkt

1. **Eén koppeling per platform op bureauniveau** (Meta Business, LinkedIn, het Microsoft-manageraccount), zoals Google
   via het MCC. Dat is de bestaande bureaukoppeling (`agency_connections`, Instellingen).
2. **Accountcatalogus per bureau** (`kanaal_accountcatalogus`): per platform elk advertentieaccount dat het bureau met
   zijn eigen koppeling ziet, met de signalen voor de matcher. Gevuld door `lib/kanaal-koppelen/catalogus.ts` (knop
   "Accounts opnieuw zoeken", en de wekelijkse controle). Nooit met de sleutels van het platform (`*CredentialsVoorBureau`).
3. **Matcher** (`lib/kanaal-koppelen/matcher.ts`): per paar (klant, account) een kans.
4. **Eén-op-één toewijzen** over alle klanten en accounts tegelijk, per platform.
5. **Scherm Koppelingen** (`/settings/koppelingen`): klanten x kanalen; gekoppeld (met bewijs en "Ongedaan maken"),
   voorstel ("Bevestigen" of "Afwijzen", met bewijs), open ("Zelf kiezen" uit een zoekbare lijst). Bovenaan "Alle
   voorstellen bevestigen". Bij de klant (Instellingen van de klant) staat alleen welke kanalen er hangen, met een link.
6. **Veiligheid**: elke koppeling in het grootboek (`kanaal_koppelingen`: wie of wat, wanneer, kans, bewijs), met één klik
   ongedaan; in de database "één account bij één klant" (uniek per platform op het account-id, ook in de drie
   koppeltabellen; met migratie 142 PER BUREAU: twee bureaus mogen elk een eigen klant op hetzelfde account hebben,
   besluit eigenaar 11 december 2026, `docs/gedeelde-accounts.md`) en "alleen het eigen bureau" (trigger en functies); de wekelijkse domeincontrole zet zijn uitkomst
   per koppeling in het grootboek, en de platformbeheerder ziet afwijkingen in de meldingenbel en in Beheer, "Datastand
   per klant" (`lib/sync/platform-datastand.ts`); de melding via `notify` (alerts_log, Slack als ingesteld) noemt alleen
   het aantal, geen klant of domein. Gebruikers zien niets: het grootboek is via de API alleen voor het platform
   leesbaar (migratie 137), de app leest het met de service-rol.
7. **Automatisch koppelen staat standaard UIT** (`KANAAL_AUTOMATISCH`, `schakelaar.ts`; alleen precies `aan` zet hem
   aan). De eerste echte ronde is alleen voorstellen; een voorstel waarbij alle regels kloppen heet "zeker" en zegt in het
   scherm dat automatisch koppelen nog uit staat. Aanzetten in Vercel pas als de eigenaar de eerste voorstellen naast de
   bevestigingen heeft gelegd.

## De matcherregels

Soort en rangorde van de signalen: **eigenaar 10 december 2026**. De getallen: **eigen afleiding** (`GEWICHTEN` in
`matcher.ts`, in log-odds; kans = sigmoïde van beginwaarde + som).

| Signaal | Eigenaar | Gewicht |
|---|---|---|
| beginwaarde | | -3,0 |
| domein van de eindadressen gelijk (geregistreerd domein, eTLD+1) | zeer sterk | +4,0 |
| beide kanten hebben domeinen, geen enkel gedeeld | (afgeleid) | -2,0 |
| accountnaam, opgeschoond, gelijkenis >= 0,8 (alleen GELIJK, 1, is een tweede signaal) | sterk | +2,5 |
| accountnaam, gelijkenis >= 0,5 | (afgeleid) | +1,0 |
| merknaam (Meta-pagina; LinkedIn/Microsoft nog niet gelezen) tegen de naam of de merkzoekwoorden van de klant (alleen een GELIJKE sleutel is een tweede signaal) | sterk | +2,5 |
| merknaam tegen het label van een domein van de klant, alleen zonder gedeeld domein; nooit tweede signaal | (afgeleid) | +1,0 |
| domein van pixel/tag/merchant (nog niet gelezen) | sterk | +2,5 |
| telefoonnummer (nog niet gelezen) | middel | +1,5 |
| valuta gelijk / anders | zwak voor / zwaar tegen | +0,3 / -3,0 |
| tijdzone gelijk / anders | zwak voor / zwaar tegen | +0,2 / -2,0 |
| land in beide namen, verschillend ("Acme BE" tegen "Acme NL"; land van de klant uit de naam, anders zijn landdomein) | (afgeleid, review) | -2,0 |
| beide actief in de laatste 30 dagen | zwak | +0,3 |

Wat dat geeft: domein + naam 0,97; domein alleen 0,73; naam alleen 0,38; half gelijke naam 0,12; naam gelijk maar
domein anders 0,08; domein + naam met andere valuta 0,62; domein met andere valuta 0,12.

**Automatisch** (eigenaar, bindend; aangescherpt na de review van 10 december 2026) alleen als alles klopt, en alleen
met `KANAAL_AUTOMATISCH=aan`:

1. het domein is exact gelijk, en het is aan BEIDE kanten het **hoofddomein** (minstens de helft van de eindadressen,
   `domeinProfiel`): een partnerdomein waar een klant ook naar linkt, telt niet;
2. een tweede signaal dat **precies** klopt: de accountnaam is na de opschoning gelijk aan de klantnaam (zelfde sleutel),
   of een merknaam van het account is gelijk aan de **naam of een merkzoekwoord** van de klant (niet het domeinlabel:
   dat is hetzelfde bewijs als het domein). Een naam die er alleen in past, met woorden meer of minder ("Acme Shop
   Outlet" bij Acme Shop, "Snackbar Keten Zwolle" bij Snackbar Keten, "Franchise" bij Franchise Utrecht), weegt mee in
   de kans maar houdt automatisch tegen, met de reden "heeft woorden die de klant niet heeft" of "mist woorden van de
   klant": vaak een andere vestiging, een outlet of het hoofdkantoor op hetzelfde domein (tweede controle). Dat geldt
   voor de accountnaam en de paginanaam tegen de klantNAAM; tegen de merkzoekwoorden niet (die zijn vaak langer dan het
   merk, "acme shop openingstijden");
3. de tweede kandidaat ligt minstens **AUTO_MARGE = 0,25** lager, aan beide kanten;
4. geen tweede account en geen tweede klant op hetzelfde domein (landen);
5. geen ANDERE klant van het bureau met een naam (of merkzoekwoord) die sterk (>= 0,8, of in hele woorden) op het
   account lijkt, op de accountnaam **of een paginanaam** (moederbedrijf en outlet; een account zonder naam met de pagina
   van een andere klant);
6. geen ANDER account met een naam die sterk op de klant lijkt (een tweeling zonder gelezen signalen, of van een ander
   land);
7. geen land-twijfel: noemt het account een land en is het land van de klant niet bekend (naam of landdomein), dan geen
   automatisch; noemen beide een ander land, dan is dat hard tegen;
8. geen andere valuta, tijdzone of land (hard tegen);
9. niet eerder ongedaan gemaakt: een ongedaan gemaakte koppeling komt hooguit als voorstel terug (`ongedaan` in
   `matcherInvoer`);
10. kans >= **AUTO_MIN_KANS = 0,9** (vangrail). Hoogstens 100 per ronde.

**Voorstel**: kans >= **VOORSTEL_DREMPEL = 0,3** (eigen afleiding). Daaronder: open. Elke regel die automatisch
tegenhoudt staat als reden bij het voorstel.

De tegenvoorbeelden uit de review staan als eigen geval in `lib/kanaal-koppelen/__matcher_test.ts` (TV-a t/m TV-d);
alle vier gingen onder de vorige regels automatisch:

| Geval | Vorige uitkomst | Nu |
|---|---|---|
| (a) moederbedrijf: klant Acme Shop (acme.nl) en klant Acme Outlet zonder Google; account "Acme Outlet" op acme.nl, pagina "Acme" | automatisch naar Acme Shop (0,992) | voorstel (0,909): geen tweede signaal, een andere klant lijkt sterk op het account |
| (b) partnerdomein: reisbureau met 20% van zijn adressen naar tui.nl; account "TUI Nederland", pagina "TUI" | automatisch (0,978) | voorstel (0,786): tui.nl is niet het hoofddomein van de klant, geen tweede signaal |
| (c) klant Acme (acme.com), account "Acme Belgie" op acme.com | automatisch (0,978) | voorstel (0,978): het account noemt een land, van de klant is het niet bekend |
| (d) klant Acme NL; "Acme BE" met signalen, "Acme NL" zonder | automatisch naar BE (0,978) | voorstel (0,858): ander land, een ander account lijkt sterk op de klant |

De tweede controle (10 december 2026) vond er nog vijf; ook die staan als eigen geval in de matchertest (F3, O1, F4,
F1, C1). Alle met valuta EUR aan beide kanten:

| Geval | Vorige uitkomst | Nu |
|---|---|---|
| F3 klant Bakkerij Jansen (jansen.nl) en klant Bakkerij Jansen Catering zonder Google; account zonder naam (of "Ad account 123") op jansen.nl, pagina "Bakkerij Jansen Catering" | automatisch naar Bakkerij Jansen (0,984) | voorstel (0,978): geen tweede signaal, de pagina heeft een woord meer (catering), een andere klant lijkt op de pagina |
| O1 klant Acme Shop (acmeshop.nl); account "Acme Shop Outlet" op acmeshop.nl, de outlet is geen klant | automatisch (0,984) | voorstel (0,978): woorden die de klant niet heeft (outlet) |
| F4 HQ-klant Snackbar Keten (snackketen.nl); account "Snackbar Keten Zwolle" op het gedeelde domein | automatisch (0,999) | voorstel (0,978): woorden die de klant niet heeft (zwolle) |
| F1 klant Franchise Utrecht; HQ-account "Franchise" op franchise.nl (ook als "franchise" een merkzoekwoord van de klant is) | automatisch (0,999) | voorstel (0,978): mist woorden van de klant (utrecht) |
| C1 klant Bakkerij de Vries (devries.nl); account "BAKKERIJ DE VRIES" | voorstel (0,891), "Ander land: DE" | automatisch (0,978): in een naam helemaal in hoofdletters telt een landcode alleen als laatste woord van een deel ("ACME NL", "ACME - NL - ADS") |

Bij F3 gaat het voorstel naar Bakkerij Jansen (de hoogste kans, door het domein), niet naar de cateringklant: de mens
kiest. Een "exacter merk wint"-regel is bewust niet gebouwd; regel 5 en de afwijkende naam houden het al tegen.

**Signalen per ronde** (`SignaalVoorrang` in `catalogus.ts`): hoogstens 80 accounts per platform krijgen hun signalen.
Bij "Accounts opnieuw zoeken" slaan we accounts over die al vastliggen (grootboek of koppeltabel) en gaan accounts
zonder signalen voor, dan die met de oudste lezing of POGING (`signalen_at`, `signalen_poging_at`). Een account waarvan
het lezen faalt (geen rechten op de creaties) krijgt de poging vastgelegd (`signalen_mislukt`, de oude signalen blijven)
en schuift zo achteraan; anders stond het elke ronde vooraan en kwamen de andere nooit aan de beurt (tweede controle). De wekelijkse domeincontrole doet het omgekeerd: eerst de
gekoppelde accounts (die worden gecontroleerd), oudste eerst.

Toewijzen is gulzig van hoog naar laag met een vaste volgorde: uitlegbaar per vakje. Waar een optimale toewijzing anders
zou kiezen, liggen twee paren dicht bij elkaar, en dan houdt de marge automatisch tegen.

## Zonder migratie 137 (beperkte modus)

Het scherm zegt dat koppelen per bureau nog niet aan staat en toont een gemarkeerd voorbeeld met verzonnen klanten (door
de echte matcher). Elke schrijfactie: 503, zonder platformaanroep. De domeincontrole doet niets. De oude weg per klant
(`/api/kanaal-koppeling`, Instellingen) werkt zoals vandaag.

## De oude weg per klant

Met migratie 137 weigert `/api/kanaal-koppeling` (Instellingen van de klant) met 409 een koppeling die in het
grootboek staat te ontkoppelen of te wijzigen, en een account uit het grootboek bij een andere klant te zetten
(`oudeWegGeblokkeerd`); dat gaat via het scherm Koppelingen. De melding verwijst naar "een beheerder van het bureau
(iemand die alle klanten ziet)", niet naar het scherm zelf: dat scherm is alleen voor wie het hele bureau ziet
(`toegangKoppelscherm`), en wie connection:manage heeft voor een deel van de klanten kan er niet in. Een account dat al bij een andere klant hangt (de unieke
index, 23505; in de code alleen een klant van het eigen bureau, in de database met 142 ook, zonder 142 nog over alle
bureaus) is een rustige 409 ("Dit account is al aan een andere klant gekoppeld."), geen databasemelding. Een
koppeling van vóór die blokkade die uit de pas loopt, markeert de matrix (`uitDePas`).

## Een klant verwijderen

`client_id` in het grootboek is `on delete cascade`: met de klant verdwijnt zijn grootboek, zoals zijn koppelingen en
de rest van zijn gegevens (privacyverklaring, paragraaf 4 en 7: verwijderen is alles van de klant). Bewust niet
`set null` of archiveren: een grootboek met de account-id's van een verwijderde klant bewaren is bewaren zonder doel, en
een rij zonder klant zou het account in de unieke index vasthouden. Wie de geschiedenis wil houden, archiveert de klant.

## Open

- **Live-ongetest**: elke aanvraag bij Meta, LinkedIn en Microsoft (`catalogus.ts`). Met een echt account te toetsen:
  de vorm van `/me/adaccounts` en `/act_x/adcreatives` (en of de veldselectie `META_CREATIE_VELDEN` onder `ads_read` de
  link geeft), of de paginanaam (`?ids=`) zonder extra toestemming leesbaar is, `adAccounts/{id}/creatives` bij LinkedIn
  (en waar de landingspagina in het antwoord staat), `Account/Query` en `Ads/QueryByAdGroupId` bij Microsoft (paden van
  de REST-API). LinkedIn en Microsoft kennen geen veldselectie: hun antwoord kan advertentieteksten bevatten; wij houden
  alleen de webadressen over (getoetst in G16 van `lib/juridisch/__juridisch_test.ts`).
- **Niet gelezen (ontwerp eigenaar, nog niet gebouwd)**: pixel-, Insight-tag- en merchantdomeinen, telefoonnummers aan
  de kant van het account, de LinkedIn-bedrijfspagina (vraagt een andere scope), de Microsoft-bedrijfsnaam. De matcher
  kent de signalen; de catalogus vult ze leeg. Elk nieuw veld eerst in de privacytekst (2.2, beide talen) en in G16.
- **Klantkant**: de domeinen en het hoofddomein komen uit `google_ads_ad_meta`, de merknamen uit de zoekwoorden van de
  merkcampagnes (`ads_keyword_inventaris`, `isMerkCampagne`, zonder campagnes op concurrenten: "Concurrenten",
  "Competitor", "Conquest"), de valuta uit `accounts`. NIET: de **tijdzone** van de klant
  (sinds 11 december 2026, taak 33, bewaart de sync de tijdzone van het Google-account in `sync_runs.dataset_results`,
  `laag.tijdzone` op de rij van de maandlaag, te lezen met `leesNachtStand` in `lib/sync/nacht-stand-lezen.ts`; de
  matcher leest hem nog niet) en zijn **telefoonnummer** (geen bron in de database). Tot dan telt tijdzone alleen als
  beide kanten hem hebben, dus nooit. Een klant zonder Google-advertenties heeft geen domein en krijgt hoogstens een
  voorstel op naam.
- **Geen volledige Public Suffix List** (`domein.ts`): er staat geen PSL-pakket in de dependencies; de korte lijst is
  aangevuld (bouwers en winkelplatforms met een subdomein per klant, co.nl, com.de). Een suffix die er niet in staat,
  geeft een te kort domein; dat maakt hooguit een voorstel (twee klanten op één domein is nooit automatisch).
- **Gedeelde accounts tussen bureaus (open vraag voor de eigenaar)**: een account dat twee bureaus allebei zien
  (bijvoorbeeld een adverteerder die van bureau wisselde en de oude toegang niet introk), kan het bureau dat het eerst
  koppelt claimen. De weigering bij het tweede (409 "al aan een andere klant gekoppeld") verraadt dat het account elders
  hangt, zonder te zeggen waar. Te beslissen: mag dat, of moet een claim over de bureaugrens heen door het platform?
- **Plannen**: de wekelijkse controle (`/api/cron/kanaal-domeincontrole`) staat niet in `vercel.json`; de regel staat
  in de kop van de route. Pas na 137 en met akkoord.
- **Automatisch na het koppelen van een platform**: de eerste zoekronde start nu met de knop "Accounts opnieuw zoeken"
  (of de wekelijkse ronde); de OAuth-callback van Meta, LinkedIn en Microsoft roept hem (nog) niet aan.
- **De domeincontrole** kijkt alleen naar koppelingen in het grootboek, niet naar koppelingen van de oude weg.
- **Vestigingen met een eigen account en een gelijke naam**: een franchisenemer die zijn account "Snackbar Keten" noemt
  (zonder plaats) op het gedeelde domein, bij een HQ-klant met dezelfde naam, gaat nog wel automatisch als hij het
  enige account op dat domein is. Zichtbaar wordt dat pas met echte accounts (regel 4 vangt het zodra twee vestigingen
  op het domein adverteren).
- **LinkedIn-tokenrefresh**: `ensureFreshToken` en `refreshDueConnections` slaan een uitgezette of ongedaan gemaakte
  koppeling (status disabled) over en zetten haar nooit terug op active of op expired
  (`lib/linkedin/__linkedin_auth_uitgezet_test.ts`). De refresh-cron is nog niet aangesloten.
- **De gewichten** zijn niet geijkt op echte bureaus; na de eerste echte ronde (met automatisch uit) de voorstellen naast
  de bevestigingen leggen (het grootboek heeft kans en bewijs per koppeling), en pas dan `KANAAL_AUTOMATISCH=aan`.
- **De SQL-proef van 137** (`scripts/proef-137/`) draait de migratie echt tegen een wegwerp-Postgres; hij zit niet in
  `scripts/gates.sh` (hij heeft een lokale Postgres nodig).
