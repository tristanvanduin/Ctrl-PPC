# Kanalen koppelen per bureau

Besluit eigenaar, 10 december 2026: "Wat als je 35 klanten hebt allemaal met 4 kanalen ... zonder dat iemand 3 uur
kanalen aan het connecten is." Stand: gebouwd en getest tegen nep-API's; **migratie 137 NIET GEDRAAID**; de wekelijkse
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
   koppeltabellen) en "alleen het eigen bureau" (trigger en functies); de wekelijkse domeincontrole meldt de
   platformbeheerder (Slack via `notify`), gebruikers zien niets.

## De matcherregels

Soort en rangorde van de signalen: **eigenaar 10 december 2026**. De getallen: **eigen afleiding** (`GEWICHTEN` in
`matcher.ts`, in log-odds; kans = sigmoïde van beginwaarde + som).

| Signaal | Eigenaar | Gewicht |
|---|---|---|
| beginwaarde | | -3,0 |
| domein van de eindadressen gelijk (geregistreerd domein, eTLD+1) | zeer sterk | +4,0 |
| beide kanten hebben domeinen, geen enkel gedeeld | (afgeleid) | -2,0 |
| accountnaam, opgeschoond, gelijkenis >= 0,8 | sterk | +2,5 |
| accountnaam, gelijkenis >= 0,5 | (afgeleid) | +1,0 |
| merknaam (Meta-pagina; LinkedIn/Microsoft nog niet gelezen) tegen naam en domeinlabel | sterk | +2,5 |
| domein van pixel/tag/merchant (nog niet gelezen) | sterk | +2,5 |
| telefoonnummer (nog niet gelezen) | middel | +1,5 |
| valuta gelijk / anders | zwak voor / zwaar tegen | +0,3 / -3,0 |
| tijdzone gelijk / anders | zwak voor / zwaar tegen | +0,2 / -2,0 |
| beide actief in de laatste 30 dagen | zwak | +0,3 |

Wat dat geeft: domein + naam 0,97; domein alleen 0,73; naam alleen 0,38; half gelijke naam 0,12; naam gelijk maar
domein anders 0,08; domein + naam met andere valuta 0,62; domein met andere valuta 0,12.

**Automatisch** (eigenaar, bindend) alleen als alles klopt: domein exact gelijk; een tweede signaal (naam >= 0,8 of
merknaam); de tweede kandidaat ligt minstens **AUTO_MARGE = 0,25** lager, aan beide kanten; geen tweede account en geen
tweede klant op hetzelfde domein (landen); geen andere valuta of tijdzone (eigen afleiding: "zwaar tegen" houdt ook
automatisch tegen); en kans >= **AUTO_MIN_KANS = 0,9** (eigen afleiding, vangrail). Hoogstens 100 per ronde.
**Voorstel**: kans >= **VOORSTEL_DREMPEL = 0,3** (eigen afleiding). Daaronder: open.

Toewijzen is gulzig van hoog naar laag met een vaste volgorde: uitlegbaar per vakje. Waar een optimale toewijzing anders
zou kiezen, liggen twee paren dicht bij elkaar, en dan houdt de marge automatisch tegen.

## Zonder migratie 137 (beperkte modus)

Het scherm zegt dat koppelen per bureau nog niet aan staat en toont een gemarkeerd voorbeeld met verzonnen klanten (door
de echte matcher). Elke schrijfactie: 503, zonder platformaanroep. De domeincontrole doet niets. De oude weg per klant
(`/api/kanaal-koppeling`, Instellingen) werkt zoals vandaag.

## Open

- **Live-ongetest**: elke aanvraag bij Meta, LinkedIn en Microsoft (`catalogus.ts`). Met een echt account te toetsen:
  de vorm van `/me/adaccounts` en `/act_x/adcreatives` (en of `object_story_spec` onder `ads_read` de link geeft), of de
  paginanaam (`?ids=`) zonder extra toestemming leesbaar is, `adAccounts/{id}/creatives` bij LinkedIn (en waar de
  landingspagina in het antwoord staat), `Account/Query` en `Ads/QueryByAdGroupId` bij Microsoft (paden van de REST-API).
- **Niet gelezen**: telefoonnummers, pixel- en Insight-tagdomeinen, de LinkedIn-bedrijfspagina (vraagt een andere
  scope), de Microsoft-bedrijfsnaam. De matcher kent de signalen; de catalogus vult ze leeg. Elk nieuw veld eerst in de
  privacytekst (2.2, beide talen) en in G16 van `lib/juridisch/__juridisch_test.ts`.
- **Klantkant**: de domeinen komen uit `google_ads_ad_meta` (de nachtsync). Een klant zonder Google-advertenties heeft
  geen domein en krijgt dus hoogstens een voorstel op naam. Tijdzone en telefoon van de klant zijn niet bekend.
- **Geen volledige Public Suffix List** (`domein.ts`): een suffix die niet in de korte lijst staat, geeft een te kort
  domein. Twee klanten die daardoor "gelijk" lijken, maken het nooit automatisch (gedeeld domein), maar wel een voorstel.
- **De oude weg** (`/api/kanaal-koppeling`) schrijft buiten het grootboek; die koppelingen staan in de matrix als
  "buiten dit scherm gekoppeld", zonder "Ongedaan maken". De unieke indexen van 137 gelden ook daar.
- **Plannen**: de wekelijkse controle (`/api/cron/kanaal-domeincontrole`) staat niet in `vercel.json`; de regel staat
  in de kop van de route. Pas na 137 en met akkoord.
- **Automatisch na het koppelen van een platform**: de eerste zoekronde start nu met de knop "Accounts opnieuw zoeken"
  (of de wekelijkse ronde); de OAuth-callback van Meta, LinkedIn en Microsoft roept hem (nog) niet aan.
- **De domeincontrole** kijkt alleen naar koppelingen in het grootboek, niet naar koppelingen van de oude weg.
- **De gewichten** zijn niet geijkt op echte bureaus; na de eerste echte ronde de voorstellen naast de bevestigingen
  leggen (het grootboek heeft kans en bewijs per koppeling).
