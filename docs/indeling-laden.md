# Geen standaardindeling vóór de eigen indeling (taak 6, 8 december 2026)

Code: `lib/indeling/use-indeling.ts` (`indelingLaadStaat`, `wachtOpOverzicht`, `overzichtVoorPagina`, `KIJKER_DICHT`, `wachtOpKanaal`,
`indelingStandUit`, `INDELING_WACHT_MS`), `components/dashboard/client-dashboard.tsx` (`overzichtWacht`,
`tabbladWacht`, `indelingStand`, `grafiekWacht`, `GEEN_KIJKERBLOKKEN`), `components/dashboard/overzicht-bovenkant.tsx`
(`grafiekWacht`). Test: `lib/indeling/__indeling_laden_test.ts`.

## De oorzaak

De klantpagina leest de indeling op de server alleen bij het documentverzoek
(`app/(app)/client/[clientId]/page.tsx`, `isDocumentVerzoek`). Bij een navigatie binnen de app
(klantenlijst, Portfolio, zijbalk, Vandaag, Code Rood naar `/client/<id>`) is `indelingVanServer` dus
`null`. Het dashboard wordt bij een andere `clientId` opnieuw gemount (de router van Next sleutelt het
paginasegment op de waarde van het dynamische segment), `useIndeling` begint zonder stand, `klantIndeling`
is `undefined`, en `kiesIndeling` geeft dan de productstandaard. Het Overzicht tekende dus de standaard tot
`/api/indeling/sjabloon` antwoordde, en sprong daarna om. Op de kanaaltabbladen net zo
(`kanaalLijstVoorPagina` geeft een niet-viewer de standaard zolang `kanaalKeuze[k]` `undefined` is). Het
viel het meest op bij een klant die je eerder opende: dan staat de Google-route in de cache en rendert het
tabblad meteen.

## De reparatie

Een neutrale laadtoestand in de browser. Zolang de eerste lezing van deze klant er niet is en er geen
beginwaarde van de server is, tekent het tabblad Overzicht (Alle kanalen en elk kanaaltabblad) hetzelfde
laadvlak als de datapoort (`<div data-indeling-laadt aria-busy="true"><PaginaLaadvlak metBand={false} /></div>`),
binnen `OnderdeelGrens` en binnen de tab-div. De wacht is begrensd: `INDELING_WACHT_MS` = 2000 ms, daarna
de standaard zoals vroeger (en bij een later antwoord springt hij alsnog om). De serverlezing is
ongewijzigd: alleen bij het documentverzoek.

Het merkteken `data-indeling-stand` op de tab-div zegt wat het tabblad tekent: `laadt`, `standaard`,
`indeling`, of `leeg` (een leeg raster: een viewer voor wie alles verborgen is, of wiens kanaalrijen na de
wacht niet gelezen zijn). Het volgt dezelfde tekst die het tabblad krijgt (`rasterTekst`, `kanaalTekst`).

## Het gedrag per geval

### Alle kanalen

| Geval | Eerste frame | Daarna |
|---|---|---|
| Documentverzoek, server las de indeling binnen `LEES_MS` | de indeling (eigen of standaard) | ongewijzigd, geen laadvlak |
| Documentverzoek, server te traag (`antwoord: null`) | laadvlak | de geldende indeling; na 2000 ms zonder antwoord de standaard, en bij een later antwoord alsnog omspringen |
| **Navigatie binnen de app naar een klant met eigen indeling** (de bug) | **laadvlak** | eigen indeling, nooit eerst de standaard |
| Navigatie naar een klant zonder keuze | laadvlak | standaard |
| Eerste lezing mislukt (500, netwerkfout), nieuwe poging slaagt | laadvlak | eigen indeling (het Overzicht wacht op de nieuwe poging: zie hieronder) |
| Beide pogingen mislukt | laadvlak | standaard (keuze `undefined`, zoals vroeger na een fout); een viewer: alleen kerncijfers met een melding (zie hieronder) |
| Viewer (of nog onbekende rol), geen antwoord na 2000 ms | laadvlak | laadvlak tot het antwoord er is; GEEN standaard na de grens (zie hieronder) |
| `?indeling=...` in de adresbalk (rookproef, poorten) | de indeling uit de adresbalk, geen laadvlak | ongewijzigd |
| Editor open met concept | concept, geen laadvlak | ongewijzigd |
| Beursklik (`?geo=`, zelfde klant, geen remount) | de stand blijft, geen laadvlak | ongewijzigd |
| Na opslaan of `herlees` | de laatste stand blijft, geen laadvlak | ongewijzigd (`voegLezingSamen`) |
| Lokaal zonder sleutels (`opslag: false`) | standaard (het antwoord is gelezen) | ongewijzigd |
| Hetzelfde gemounte dashboard krijgt een andere `clientId` | laadvlak | als bij navigatie (versie en wacht beginnen opnieuw, ook bij een terugkeer A > B > A) |

Tijdens het laadvlak op Alle kanalen:

- **Wat nu** staat er niet los onder (`standaardOpmaak` is false tijdens het wachten). Anders verscheen hij
  eerst los en sprong hij daarna het raster in.
- **De grafiek in de bovenkant** staat er als laadvlak op zijn eigen hoogte (`grafiekWacht`), niet als
  grafiek. Niet elk sjabloon heeft `maandtrend`: het beurssjabloon niet (`sjablonen.ts`, `SJABLOON_BLOKKEN.beurs`),
  en een eigen lijst kan hem weglaten. Met de grafiek er eerst stond hij bij zo'n klant even en verdween
  hij daarna: precies de sprong die deze taak weghaalt, nu in de bovenkant. Nu wordt het vlak de grafiek,
  of verdwijnt er een laadvlak. Een verschuiving blijft dus mogelijk bij beurs en eigen lijsten zonder
  grafiek, maar dan van een laadvlak, niet van inhoud die er niet hoort.
- Kerncijfers, kanaalkaarten en de taal van de kerncijfers: ongewijzigd (die hangen niet van de indeling
  af; de taal volgt zijn eigen regel in de kop van `use-indeling.ts`).
- Weergaveregel, "Pagina aanpassen", "Voeg een blok toe": staan er niet, zoals vroeger (zonder lezing
  `GEEN_RECHTEN`).

**Een viewer op Alle kanalen** (`kijkerVoorPagina` true: een bekende viewer, of een rol die nog nergens
bekend is) krijgt de productstandaard niet zolang het Overzicht-deel van zijn indeling niet gelezen is
(`overzichtVoorPagina` in de hook, `overzichtGelezen`/`overzichtMislukt` uit de hook). De productstandaard
markeert zelf geen blok als "niet voor klant"; wat het bureau voor deze klant verborg (pacing, geo, het
logboek in de standaardopmaak) kent de browser alleen uit de gelezen indeling. Vóór deze regel stond dat
na de grens van 2000 ms voor de viewer op het scherm, en na twee mislukte lezingen blijvend. Nu:

- zolang een poging loopt: het laadvlak, ook na de grens (geen tijdslimiet: een fetch die nooit antwoordt,
  houdt het laadvlak staan; dat is de fail-closed kant);
- zijn de pogingen op: `KIJKER_DICHT` (alleen kerncijfers, het minimum van `voorKijker`) met een melding
  "De indeling van dit overzicht is nu niet te laden" en "Opnieuw proberen" (`data-overzicht-indeling-melding`),
  zoals het kanaaltabblad (`kanalenMislukt`);
- na "Opnieuw proberen": de melding blijft staan tot het Overzicht-deel gelezen is, zonder laadvlak
  ertussen (`overzichtMisluktUit`: een nieuwe lezing, versie >= 1, blijft mislukt zolang het deel niet
  gelezen is; de teller van die lezing staat na de eerste mislukte poging weer op 1, en daarvoor gaf dat
  melding, laadvlak, melding);
- met `?indeling=` of een concept: ongewijzigd (de adresbalk door `voorKijker`).

Een niet-viewer krijgt na de grens de standaard, zoals hierboven.

### Kanaaltabblad

| Geval | Eerste frame | Daarna |
|---|---|---|
| Beginwaarde met `kanalen` (gelezen) | het tabblad | ongewijzigd |
| Beginwaarde zonder `kanalen`-sleutel, of met `kanalen: null` | laadvlak | na de eigen lezing (of de tweede poging) de kanaalindeling |
| Navigatie zonder beginwaarde | laadvlak | als hierboven |
| Niet-viewer met `?kanaalindeling=...` of `?indeling=standaard` | de lijst uit de adresbalk | ongewijzigd |
| Viewer, of rol nog onbekend (`kijkerVoorPagina` true), met een adresbalkparameter | laadvlak (de adresbalk mag bij hem alleen inperken wat gelezen is) | ongewijzigd na lezen |
| Viewer, na "Opnieuw proberen" | de melding blijft, geen laadvlak | ongewijzigd tot de kanaalrijen gelezen zijn (`kanalenMisluktUit` met de versie; daarvoor verdween de melding tot ook de tweede poging mislukte) |
| Wacht voorbij zonder kanaalrijen | niet-viewer de standaard, viewer een leeg raster (`leeg`) | de melding pas als ook de tweede poging mislukt |

Tijdens het laadvlak op een kanaaltabblad blijven het logboek en Wat nu voor niet-viewers onder het
laadvlak staan (hun voorwaarden zijn ongewijzigd; bestaande tests zetten ze letterlijk vast). Als de view
het laadvlak vervangt, schuiven ze naar de hoogte van de echte view. Dat is een verschuiving onder een
laadvlak dat al ongeveer een scherm hoog is; zie Controle E.

**Een bekende viewer** (`kijkerZeker`) krijgt het logboek en Wat nu op een kanaal pas als het
Overzicht-deel van zijn indeling gelezen is, en **ook na de wacht niet** zolang het niet gelezen is
(`indeling.klantIndeling === undefined` geeft `GEEN_KIJKERBLOKKEN`). Dat is fail-closed: vroeger gaf de
productstandaard ze hem na een mislukte lezing, waarna de route met een 403 weigerde. Een onbekende rol
volgt de bestaande regel (`kijkerZeker` is dan false; zie de kop van die regel in het dashboard).

### Andere tabbladen

Ongewijzigd. De poort staat alleen in de tak `activeTab === "dashboard"`.

## De regels in de hook

`indelingLaadStaat(stand, wachtVoorbij)`, met `stand` de stand van deze klant (`bijKlant`):

- Wacht voorbij: niets laadt.
- Geen stand: beide laden.
- Het **Overzicht** laadt bij de eerste laad (`versie === 0`) zolang zijn deel niet te lezen was
  (`keuze`/`klant` `undefined`) EN de nieuwe poging nog loopt (`!kanalenKlaar`). Na een mislukte eerste
  lezing zet `voegLezingSamen` `kanalenGevraagd` en `kanaalPogingen` 1, en vraagt het fetch-effect de hele
  route opnieuw; slaagt die, dan vervangt hij het Overzicht. Zonder deze regel was het verloop bij een
  tijdelijke fout: laadvlak, standaard, eigen indeling.
- De **kanalen** laden bij de eerste laad zolang ze niet gelezen en niet mislukt zijn.

De **versie telt per klant** (`versieStaat` met `clientId`): met één teller voor alle klanten kreeg klant B,
na een opslag bij klant A in hetzelfde gemounte dashboard, nooit het laadvlak op een kanaaltabblad. Bij
elke wissel van `clientId` gaan de versie en de wacht terug naar het begin (`klantNu`, tijdens het
renderen): anders gaf A > B > A bij de terugkeer de versie (na een opslag 1, dus geen laadvlak op een
kanaaltabblad zolang de tweede poging liep) en de verlopen wacht (A laadde eerder langer dan 2 s, dus meteen
de standaard) van het eerste bezoek. In de app mount een andere `[clientId]` de pagina opnieuw, dus dit
pad is zeldzaam; verloop g en h in de test zetten het vast.

De **klok** loopt vanaf het moment dat deze klant in de hook staat (de mount), dus ook tijdens de datapoort
van het dashboard (`clientData.loading`, en het wachtvlak van `ClientDataProvider`). Laadt de Google-route
lang, dan is het laadvlak van de indeling kort of afwezig: dat is geen fout, de indelingsroute liep
parallel. De klok loopt alleen zolang er iets laadt; eenmaal voorbij blijft voorbij zolang deze klant in de
hook staat (per bezoek).

## Resterend (bekend, niet in deze taak)

- **De kanaaltaal kan nog omspringen.** De bovenkant (kerncijfers, band) blijft tijdens het laadvlak staan en
  krijgt `indeling.taal`. Zolang de keuze `undefined` is, rekent `kiesKanaaltaal` zonder sjabloon: een klant
  zonder omzet met een eigen sjabloon `leadgen_b2b` ziet eerst "Conversies"/"CPA" en na de lezing
  "Leads"/"CPL". Geen standaardindeling, wel tekst die verspringt; dit zat er al vóór taak 6. Opties: de band
  zijn laadvlak laten houden zolang `overzichtLaadt`, of de taal pas doorgeven als het Overzicht-deel gelezen is.
- **Terug/vooruit in de browser kan een oude beginwaarde terugbrengen** (niet in een browser nagelopen). Next
  hergebruikt bij terug/vooruit de RSC-payload uit de router-cache, met de `indelingVanServer` van het
  oorspronkelijke documentverzoek. Is die volledig, dan vraagt de hook niets opnieuw; wie bij A (volledige
  laad) een andere indeling opslaat, wegnavigeert en terug gaat, kan de oude indeling zien tot een herlaad.
  Eerst nalopen (open A met een volledige laad, sla iets anders op, ga naar B en terug); klopt het, dan een
  aparte taak (na een opslag `router.refresh()`, of de beginwaarde laten vervallen na een eigen lezing).
- **Een bekende viewer zonder leesbaar Overzicht-deel** krijgt op een kanaaltabblad geen logboek en geen Wat
  nu (`GEEN_KIJKERBLOKKEN`), ook als de keuze wel bestaat maar in de browser niet door `leesIndeling` komt.
  Bewust zo gelaten: de server stuurt alleen keuzes die `leesIndeling` al haalden (`rijTeltAlsKeuze` in
  `keuze-opslag.ts`, en `voorKijker` laat nooit een lege lijst over), dus dat kan alleen bij een verschil in
  versie tussen server en browser. Een aparte vlag "gelezen maar ongeldig" bestaat niet: `indelingenUitAntwoord`
  geeft in beide gevallen `undefined`. Op Alle kanalen is het niet stil: daar staat dan de melding van
  `KIJKER_DICHT`. Fail-closed, geen lek.
- **De bedrading in het dashboard staat alleen met regexen vast** (sectie [6] van de test). Een herformattering
  kan ze vals-rood maken, en een groene regex zegt niets over het gedrag van `ClientDashboard` zelf. Ze blijven
  als vangnet; de browsercontrole hieronder (A tot en met D, plus de viewer) hoort vóór de merge te draaien en
  staat nog niet als script in de repo.

## Afwijkingen van de bouwspecificatie, en waarom

De specificatie (scratch, niet in de repo) werd door twee critici gelezen. Wat klopte is verwerkt:

1. **De grafiek**: de spec hield hem tijdens het wachten staan met de bewering dat elk sjabloon `maandtrend`
   heeft. Het beurssjabloon heeft hem niet, en de demo is een beursklant. Nu het laadvlak van de grafiek.
2. **Mislukte eerste lezing**: de spec zei dat de hook dan niet opnieuw vraagt. Dat doet hij wel; het
   Overzicht wacht nu op die poging (regel hierboven, rijen 9-12 in de test, verloop c).
3. **Versie per klant**: de spec rekende op een remount per klant. De versie is nu per klant, zodat het ook
   klopt als het dashboard blijft staan (verloop f in de test).
4. **Viewer fail-closed**: de spec gaf de lege set alleen tijdens het laden; na de wacht viel hij terug op
   de productstandaard. Nu ook na de wacht, zolang het Overzicht-deel niet gelezen is.
5. **`leeg`** als vierde waarde van het merkteken, voor een leeg raster.
6. **Test in de tijd**: naast het eerste frame (server-render) een verloop met `react-dom/client` en een
   nep-fetch die op commando antwoordt (laadt > indeling; de grens van 2 s; tijdelijke fout; herlees;
   andere klant). De beslisregel in de test gebruikt dezelfde functies als het dashboard
   (`wachtOpOverzicht`, `indelingStandUit`, `rasterBlokken`), maar het dashboard zelf wordt niet gerenderd:
   de bedrading daar staat alleen met regexen vast.

## Waarom niet op de server, en niet met de klantenlijst

1. **Geen afgewachte serverlezing bij de navigatie.** Elke beursklik (`?geo=`, zelfde klant) zou tot 600 ms
   trager worden, en een beursklik is van een klantwissel alleen te onderscheiden via interne kopteksten
   van de router van Next. Zonder `loading.tsx` blijft bij een trage serverlezing ook de vorige pagina
   staan.
2. **Geen niet-afgewachte belofte als zaad** (zoals `blendedVanServer`). Dat hoeft niet af te wachten en
   zou de extra rondgang naar `/api/indeling/sjabloon` besparen, maar de server leest dan bij elke
   beursklik toch, het stroomgedrag van een belofte als prop is in deze Next bij een client-side navigatie
   niet getoetst, en het laadvlak blijft nodig zolang de belofte loopt. Wie het later wil: het laadvlak
   hier is daarvoor de basis.
3. **Niet meeladen met de klantenlijst.** Minstens zes plekken linken naar `/client/<id>`; elk zou de
   indeling, de rol en de kijkerfilter per klant moeten meeleveren, en een viewer mag geen ongefilterde
   indeling krijgen. Eén plek (de hook) is veiliger.
4. **Geen geheugen per klant in de browser.** Een bewaarde stand kan oud zijn, en na een wissel van
   gebruiker in hetzelfde tabblad zou een ongefilterde stand van een admin bij een viewer kunnen staan.

## Alleen in de browser te bewijzen

Wat tsc en de tests niet zien: dat Next bij `/client/A` naar `/client/B` het dashboard echt opnieuw mount,
dat het eerste geschilderde frame het laadvlak is, en hoe de overgangen eruitzien.

Voorbereiding: `npx next build` zonder draaiende server, dan `O1_AUTH_ENFORCED=false npx next start -p 3190`,
en het PID van `next-server` bewaren. De demo (`demo-greentech`) heeft een eigen Overzicht-indeling;
controleer met `curl -s 'http://localhost:3190/api/indeling/sjabloon?client_id=demo-greentech'` dat
`keuze.blokken` gevuld is. Een los Playwright-script, op 1280 px en 390 px:

- **Controle A, de bug.** `page.route("**/api/indeling/sjabloon**", r => setTimeout(() => r.continue(), 1200))`;
  open `/clients?demo=1`; een MutationObserver die elke waarde van `[data-indeling-stand]` met een
  tijdstempel opschrijft, en ook wanneer `[data-tabblad-kanaal]` verschijnt; klik de link naar
  `/client/demo-greentech` (controleer: geen request met `resourceType() === "document"`). Eis: de reeks
  bevat nooit `standaard`. Observeer ook de grafiek in de bovenkant (`section[aria-label="Hoofdgrafiek"]`,
  `aria-busy`): hij staat er eerst als laadvlak, niet als grafiek die daarna verdwijnt. Dat `laadt` vóór
  `indeling` staat, is niet gegarandeerd: de klok telt vanaf de mount, inclusief de datapoort.
- **Controle B, de grens.** Vertraging 3000 ms: `laadt`, rond 2000 ms na de mount `standaard`, dan
  `indeling`. Bij een trage Google-route kan `laadt` ontbreken.
- **Controle C, het documentverzoek.** Herlaad `/client/demo-greentech` zonder vertraging: geen `laadt` als
  de server binnen `LEES_MS` las (herhaal warm als de server koud was).
- **Controle D2, viewer.** Als viewer (of met `/api/me` vertraagd: dan is de rol onbekend) binnen de app naar
  de klant met een vertraging van 3000 ms op de indelingsroute: de reeks bevat nooit `standaard`; met de
  route op 500: na twee pogingen `[data-overzicht-indeling-melding]` en alleen kerncijfers.
- **Controle D, kanaaltabblad.** Binnen de app naar `?kanaal=meta` met de vertraging: `laadt`, dan
  `standaard` (geen kanaalkeuze). Met `&kanaalindeling=standaard`: zodra `/api/me` een rol gaf geen `laadt`
  meer (lokaal zonder login is de rol eerst onbekend). Een viewer met een leeg raster leest als `leeg`.
- **Controle E, verschuivingen.** Film per 50 ms: de overgang van het laadvlak van de datapoort naar het
  indelingslaadvlak moet als één vlak lezen; noteer ook de verschuiving van logboek en Wat nu op een
  kanaaltabblad als de view het laadvlak vervangt.

Daarna de vaste browserpoorten: `node scripts/rookproef.mjs`, `node scripts/check-cijfers-gelijk.mjs`,
`node scripts/check-kaartoverloop.mjs`. Risico op vals-rood: de rookproef en de cijfercontrole wachten een
vaste tijd (`WACHT_MS`, 6000 en 8000 ms) en openen elke pagina met een documentverzoek (dus met
beginwaarde); het laadvlak staat er dan alleen als de server de indeling niet binnen `LEES_MS` las, en
hooguit 2 s. Keurt een van beide toch een pagina af op een laadvlak, dan is dat een wachttijd, geen reden
om de detector aan te passen.
