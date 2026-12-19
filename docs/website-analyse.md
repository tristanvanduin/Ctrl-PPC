# Website- en aanbodanalyse (Second Opinion #1-8)

Besluit eigenaar (17 december 2026: "Van mij mag het in vercel als dat jouw advies is. Ik heb geen voorkeur").

- De headless browser draait in Vercel zelf (`@sparticuz/chromium` 152.0.0 met `playwright-core` 1.62.1), geen externe
  renderdienst en dus geen nieuwe subverwerker. Werkt dat te slecht, dan later een renderdienst (dan eerst privacy en
  `docs/subverwerkers.md`).
- Het beeldoordeel door een model met beeldinvoer staat achter de vlag `WEBSITE_BEELDOORDEEL=aan`, standaard uit, en
  heeft nog geen model (`BEELD_REGISTRATIE` in `lib/analysis/model-registratie.ts` is voor beide beleiden `null`). Het
  model gaat pas aan na de proefbank, met apart akkoord (kost geld).
- De lat: 10-15 sites van eigen klanten, door de eigenaar of Jesse per punt met de hand beoordeeld.

## Wat er gebouwd is

| Onderdeel | Bestand |
|---|---|
| Renderer (interface, nep-renderer, terugval) | `lib/website/renderer.ts` |
| Chromium starten en een pagina meten (het enige bestand met een browser) | `lib/website/renderer-playwright.ts` |
| SSRF-wacht (geen intern adres) | `lib/website/veilig-adres.ts` |
| robots.txt, User-Agent | `lib/website/robots.ts` |
| Paginakeuze (homepage, 2 duurste LP's, PLP, PDP) | `lib/website/paginakeuze.ts` |
| Extractie in de browser (bron-tekst voor `page.evaluate`) | `lib/website/extractie-dom.ts` |
| Woordenlijsten en patronen NL/EN | `lib/website/signalen.ts` |
| Vaste controles #1-6 en #8 | `lib/website/controles.ts` |
| #7 tegenover concurrenten | `lib/website/usp-vergelijk.ts` |
| Hele meting (volgorde, budget, crawl-delay) | `lib/website/audit.ts` |
| Invoer uit de synctabellen (0 Google-operaties) | `lib/website/invoer.ts` |
| Opslag en lezer (sop_analysis_output, geen migratie) | `lib/website/opslag.ts` |
| Beeldoordeel (achter de vlag) | `lib/website/beeldoordeel.ts`, `callBeeld` in `lib/analysis/llm-router.ts` |
| Route | `app/api/analysis/website-audit/route.ts` (kern: `lib/website/route-kern.ts`) |
| Start vanuit de Second Opinion | `lib/website/so-start.ts`, `app/api/second-opinion/route.ts` |
| Second Opinion #1-8 | `lib/second-opinion/website-punten.ts`, `template.ts`, `evaluator.ts`, PDF-regel in `pdf-renderer.ts` |
| Lat | `lib/website/lat.ts`, `scripts/score-website-lat.ts` |
| Browsercontrole (niet in de poorten) | `scripts/check-website-extractie.ts`, nep-pagina's in `scripts/website-nep/` |

De landingsaudit (`app/api/analysis/landing-audit/route.ts`) haalt zijn pagina's met `haalPaginaHtml`
(`lib/website/pagina-ophalen.ts`): dezelfde `veiligAdres`, robots.txt van de origin van elk adres en User-Agent
(`CtrlPPC-SiteAudit/1.0 (+https://www.ctrlppc.com/privacy)`), doorverwijzingen zelf gevolgd binnen hetzelfde registreerbare
domein (http naar https en het kale domein naar www gaan door, een ander domein niet); de oude bureaunaam is weg.

## Hoe het loopt

1. De Second Opinion (`POST /api/second-opinion`) kijkt of er een meting van hoogstens 30 dagen is, gemaakt met de website
   en concurrenten die NU opgegeven zijn (de meting legt ze vast in `opgegeven`; `invoerGewijzigd`, review 17 december
   2026: anders telden net opgegeven concurrenten tot 30 dagen niet mee). Zo niet, dan roept hij
   `/api/analysis/website-audit` intern aan (`interneAanroep`, deadline 255 s; CRON_SECRET als doorgang), zodat Chromium
   niet in de bundel van de SO-route komt. `website_meten: false` in de body slaat dit over. Mislukt de meting, dan gaat de
   audit door. De SO-route heeft nu `maxDuration` 600.
2. De website-route (`maxDuration` 300, eigen budget 240 s) kiest de pagina's, haalt robots.txt, en meet elke pagina op
   1366x768 en 390x844. Eén verzoek tegelijk per site, minstens 1 s (of de Crawl-delay tot 5 s) tussen pagina's; bij een
   Crawl-delay boven 5 s alleen de homepage.
3. De vaste controles geven per punt Goed, Voldoende, Onvoldoende, Niet beoordeeld of Niet van toepassing, met bewijs
   (url, viewport, element-id, citaat). "Goed" alleen met een bewijs voor elk vereist signaal (`vereist`); een pagina die
   niet gerenderd is, geeft "Niet beoordeeld: de website kon niet worden geladen (reden)". Nooit een oordeel op alleen tekst.
4. Opslag in `sop_analysis_output` (sop_type `website_audit`): `website_feiten_v1` (JSON) en `website_audit_v1`
   (markdown). Geen schermafbeelding, geen volledige paginatekst. Laadde geen enkele pagina van de klant (browser start
   niet, botblokkade, alles time-out, geen website), dan is het een POGING (`isMislukteMeting`): opgeslagen met de reden,
   antwoord 502, geen credit, en de lezer telt hem nooit als verse meting. Een verse geslaagde meting gaat voor een latere
   mislukte poging. De Second Opinion probeert het na een mislukte poging pas de volgende dag opnieuw
   (`POGING_PAUZE_DAGEN`), zodat niet elke run 255 s wacht. Een renderer die gooit (gecrashte browser) is per pagina
   `renderer_onbeschikbaar`; een fout buiten de pagina's om wordt ook een opgeslagen poging met de reden.
   De rapportroute (`client-reports`, "Context laatste SOP") en de publieke teller (`platform-pulse`) slaan sop_type
   `website_audit` over: dat is de JSON van een meting met paginacitaten, geen analyse.
5. De Second Opinion leest de laatste meting (`leesLaatsteWebsiteAudit`) en zet hem per punt om. Zonder meting, of ouder
   dan 30 dagen: "Niet beoordeeld" als handmatig punt (checklist van de PDF). #6 is NvT als het account geen webshop is.
   De run-context (`second_opinion_runs.context.website`) en de PDF noemen de gemeten pagina's, de datum en de redenen.
6. Website- en Aanbod-bevindingen worden (nog) geen voorstel in de wachtrij (`findings-to-hypotheses.ts`), behalve met een
   handmatige override.

## De browser in de functie

- Op Vercel: `@sparticuz/chromium` (uitgepakt in /tmp). `next.config.ts` neemt `node_modules/@sparticuz/chromium/bin/**`
  alleen mee in de functie van `/api/analysis/website-audit` (`outputFileTracingIncludes`); het pakket staat in Next's
  lijst van automatisch externe pakketten. Lokaal: `CHROMIUM` of `/opt/pw-browsers/chromium`.
- Per pagina een eigen context: eigen User-Agent, geen downloads, geen service workers.
- Elk verzoek: bekende trackers tegengehouden (`isTracker` in `signalen.ts`: `GEBLOKKEERDE_TRACKERS` op host of host+pad,
  plus meetpaden op elk domein zoals `/g/collect` en `matomo.php`), media en fonts tegengehouden, `veiligAdres` (per origin
  gecachet), niet-GET alleen naar het eigen domein en nooit als navigatie. De LADER van Google Tag Manager wordt bewust NIET
  tegengehouden (review 17 december 2026): via GTM komen ook reviewwidgets, de cookiebanner, chat en USP-balken, en zonder
  GTM gaf #2 "geen reviewsignaal: Onvoldoende" door de eigen blokkade. Wat GTM afvuurt naar GA, Ads, Meta en de rest wordt
  op de eindpunten tegengehouden. Niet tegen te houden: meetsoftware die niet als zodanig te herkennen is en de serverlogs
  van de site; privacy 2.2 zegt daarom "bekende".
- robots.txt geldt per origin: na een doorverwijzing naar www of een subdomein leest de renderer de robots.txt van die
  origin (`robotsVoor`), en de pauze vóór een pagina volgt de Crawl-delay van die site (een concurrent heeft zijn eigen).
- Elke stap in de pagina (title, content, evaluate, screenshot, context sluiten) heeft een eigen grens (`binnenTijd`), en
  `newContext` staat binnen een try: een pagina met een eindeloze JS-lus of een gecrashte browser (`--single-process`)
  houdt de run niet meer vast. Het budget van 240 s begint vóór het starten van Chromium.
- Elk subverzoek gaat via `route.fetch` in Node (anders liep een doorverwijzing van een onderdeel niet langs
  `veiligAdres`). Dat maakt zware pagina's trager; niet gemeten, hoort bij de preview-controle.
- **Doorverwijzingen volgt de browser niet zelf.** Playwright stuurt een doorverwijzing niet opnieuw langs de route, dus
  ook niet langs `veiligAdres`: de browsercontrole liet dat zien (een 302 naar een ander domein ging langs de route heen het
  netwerk op). Daarom haalt de route elke stap zelf op (`route.fetch`, `maxRedirects: 0`) en toetst hij het volgende
  adres; een doorverwijzing van de hoofdpagina wordt een nieuwe navigatie, met domein, `veiligAdres` en robots.txt opnieuw.
  Een doorverwijzing van een onderdeel naar een ander protocol (http naar https) kan `route.fetch` niet: dat onderdeel
  wordt tegengehouden.
- Niet klikken (ook de cookiebanner niet), niets invullen, niet inloggen, niets in een winkelwagen.

## Oorzaak en domein (jury 17 december 2026)

- **Botblokkade alleen bij een echte uitdaging** (`lijktBotBlokkade` in `renderer-playwright.ts`). Altijd: de titel van een
  wachtpagina ("Just a moment", "Attention required", ...), `cf_chl_`, `cf-challenge`, `challenge-platform/` (behalve het
  detectiescript `challenge-platform/scripts/jsd`, dat Cloudflare op gewone pagina's zet), `captcha-delivery` en
  `px-captcha`. Een ZICHTBARE captcha (een element met class `g-recaptcha` of `h-captcha`, of het iframe van de uitdaging:
  reCAPTCHA anchor/bframe zonder `size=invisible`, hCaptcha) alleen bij minder dan 2.000 tekens zichtbare tekst
  (`WEINIG_TEKST`, de innerText van die viewport), en het woord "captcha" zonder widget alleen onder 500 tekens. De
  tekenreeksen 'g-recaptcha-response' en 'h-captcha-response' (Shopify `captcha-bootstrap`, op elke winkel), PerimeterX
  en het jsd-script tellen nooit (review 17 december 2026: een gewone collectiepagina met 1.296 tekens op mobiel werd
  anders een blokkade).
- **Een kale 403 of 429** is `geweigerd` (met de status, "oorzaak niet vastgesteld"), geen botblokkade. **Een navigatie
  zonder HTTP-antwoord** (`net::ERR_*`: proxy, DNS, verbinding, een afgebroken verzoek) is `netwerk`, met de zin dat dat
  niets over de site zegt; nooit "de server gaf een foutcode". Een navigatie die door een andere werd onderbroken is
  `navigatie_onderbroken`, iets anders `renderer_onbeschikbaar`. Status en detail staan per pagina in het resultaat
  (`httpStatus`, `detail`).
- **Doorverwijzingen** (review 17 december 2026): de route haalt elke stap zelf op en breekt de navigatie af; Chromium
  commit dan een foutpagina, en die onderbrak de volgende `goto` op dezelfde pagina ("interrupted by another
  navigation", bij elke doorverwijzing van het kale domein naar www of van de ene collectie naar de andere). Elke stap
  gaat daarom op een verse pagina. Een `route.fulfill` of `route.abort` op een gesloten pagina is afgevangen (gaf eerst
  een ongevangen fout die het proces stopte).
- **#6** geeft de laadreden zodra een pagina die de categoriepagina kan zijn niet laadde (de homepage, een categoriepagina,
  een landingspagina die geen `/products/`-adres is); anders "geen categoriepagina gevonden". Een adres onder
  `/collections/`, `/category/`, `/product-category/` (niet `/products/`) is een categoriepagina ALLEEN als hij niet laadde;
  een geladen pagina moet `isCategorie` halen, net als een kandidaat uit de navigatie.
- **Het hoofddomein volgt de kosten** (`kiesHoofddomein` in `paginakeuze.ts`): de kosten per eindadres van de creaties van
  de laatste 13 maanden, anders de eindadressen van de campagnes met kosten in die 13 maanden (naar de kosten van de
  campagne), pas zonder enige kosten het aantal advertenties. Het aantal telde campagnes mee die al jaren gestopt waren.
  Haalt geen domein de helft, dan noemt de reden de kandidaten met hun aandeel en staan ze in `kandidaatDomeinen`. De
  13 maanden zijn 12 afgesloten maanden en de lopende. **Dekking**: welk deel van de campagnekosten de basis draagt staat
  in `domeinDekking`; onder de helft (`DEKKING_LAAG`) noemt `beperking` het, met het advies de website op te geven (bij een
  winkel met vooral Shopping en Performance Max heeft het grootste deel van de kosten geen eindadres in de data). De keuze
  blijft staan: er is geen betere bron (`ads_shopping_products` heeft geen productlink).
- **"De volgende Second Opinion probeert het opnieuw"** alleen bij een tijdelijke oorzaak (`TIJDELIJKE_REDENEN`: storing,
  time-out, netwerk, foutcode, weigering). "Dezelfde invoer geeft dezelfde uitkomst" alleen zonder hoofddomein of als elke
  reden vastligt (`VASTE_REDENEN`: robots.txt, een ander domein, geen openbaar adres, eigen domein). Bij een botblokkade,
  een pagina zonder tekst of een onderbroken navigatie geen van beide: de volgende Second Opinion meet opnieuw, maar een
  blokkade kan aan het meetadres hangen.
- Toets: `lib/website/__website_jury_1217_test.ts` en `lib/website/__website_review_1217_test.ts`; in de browser `scripts/check-website-extractie.ts` (een gewone
  winkelpagina met beide scripts, een kale 403 en een proxyfout).

## Wat de controles eisen

De drempels per punt staan bovenaan elke functie in `lib/website/controles.ts` en volgen het ontwerp van 17 december:
#1 navigatie (3-12 items, mobiele menuknop bovenaan, zoekveld bij een webshop, broodkruimels; 1-2 afwijkingen Voldoende,
3 of meer Onvoldoende; een gemeten PLP die niet in het menu staat is alleen een kanttekening, want de klikdiepte meten we
niet), #2
vertrouwen (review- of keurmerksignaal boven de vouw plus contact en https; een cookiebanner zonder reviewsignaal is
"Niet beoordeeld"), #3 frictie (CTA boven de vouw op beide, lagen hoogstens 30% (de cookiebanner telt niet mee maar staat
als opmerking), geen zijwaartse scroll, formulier hoogstens 5 velden), #4 primaire CTA (dominant met verhouding 1,5,
werkwoord past bij het conversietype), #5 PDP (8 signalen, prijs, 3 afbeeldingen, winkelwagenknop; prijs tegen de feed
alleen op de PDP van het feedproduct zelf, `isFeedProduct`; tekstsignalen die ook op de homepage staan, zoals een USP-balk
of een reviewscore in de header, tellen niet) of LP (kop tegen de advertenties, CTA, voordelen, social proof, contact, kort
formulier; "Goed" eist vast CTA, voordelen, social proof en, als die te meten is, de kop), #6 PLP (tegels met prijs en
afbeelding, filters, sorteren, eerste product boven de vouw op mobiel; NvT zonder webshop; zonder herkende tegels Niet
beoordeeld; de telling is het grootste getal uit "1 - 12 van 14"), #8 USP's (3 boven de vouw op home en PDP/LP, één
concreet), #7 (alleen met 2-3 concurrenten: Goed alleen bij een betere waarde in een categorie die de concurrent ook noemt;
een categorie die op de concurrent-homepages ontbreekt is hoogstens Voldoende, want afwezigheid op één homepage bewijst niet
dat de concurrent het niet biedt). Een viewport die niet laadde, is nooit een gebrek van de site: hij staat als opmerking
("Mobiel niet gemeten (reden)") en houdt alleen "Goed" tegen. Een drempel wijzigen: eerst hier, dan in de code, en meten
tegen de lat.

### Bijgesteld na de jury van 18 december 2026

- **Vouw en scherm (#3, #4).** Een knop telt alleen als boven de vouw als minstens de helft van zijn hoogte in beeld staat
  (`echtBovenVouw`, `ZICHTBAAR_DEEL_MIN`). Het scherm met het grootste deel van de advertentiekosten weegt: het grootste van
  mobiel en desktop (`mobielAandeel` en `desktopAandeel` uit `ads_device_performance_monthly`, de laatste drie afgesloten
  maanden, tablet en tv bij geen van beide; `wegendScherm`), met het echte aandeel in de tekst. Zonder `desktopAandeel`
  (oudere invoer) weegt mobiel boven 50% en heet de rest "desktop en tablet". #3 beoordeelt de POSITIE: een
  knop onder de vouw op het wegende scherm is Onvoldoende als dat mobiel is (desktop pas voorbij 1,5 schermhoogte), met
  wat er tussen de productprijs en de knop staat (keuzes, een upsellblok als "Complete your set", extra producten) en het
  advies. #4 beoordeelt het BESTAAN en de DUIDELIJKHEID op het wegende scherm; een knop die daar niet boven de vouw staat
  houdt alleen "Goed" tegen (Voldoende, met het advies van een vaste koopknop op mobiel). Beide citeren per viewport
  dezelfde knop. Een accordeon- of tabknop is geen concurrerende actie, een tel- of mailto-link ook niet (een parallel
  pad). Met een bekend kostenaandeel telt de vouw op beide schermen samen als één afwijking (desktop weegt en staat binnen
  een halve schermhoogte onder de vouw: Voldoende, ook als de knop op mobiel ook onder de vouw staat); een knop onder de
  vouw op het wegende mobiele scherm, of op mobiel pas na twee schermhoogtes, blijft ernstig.
- **Vertrouwen buiten Nederland (#2).** Ratingzinnen in het Engels ("4.8 from 212 Google reviews", "Rated 4.9"),
  telefoonnummers per land (`telefoonIn`: NL, Noord-Amerika, Australië, VK, +landcode; een nationaal nummer alleen met een
  scheidingsteken in het nummer of direct na "bel", "tel", "phone" of "call", met +landcode ook aan elkaar),
  BBB/accredited, Australian Made en B Corp als keurmerk in tekst ("bbb" in een bestandsnaam alleen als los woord; "A+ rated"
  alleen is een energielabel), en de eerste ZICHTBARE tel-link (`telLink`; alle tel-links in `telLinks`, maar een verborgen
  link is nooit contactbewijs). Een score of aantal van 0 ("0 reviews") is geen beoordeling.
- **USP's (#8).** Een tekst met een kortingscode of einddatum is een promotie (`isPromotie`), geen USP; hij staat als
  opmerking. Een weekdag, "middernacht" of "dit weekend" is alleen een einddatum naast een actiewoord (sale, korting, deal,
  save, een percentage) en nooit in een reeks ("ma t/m vr"): "Vandaag besteld, morgen in huis (ma t/m vrijdag)" is een
  belofte. Toonde de winkel een andere valuta dan die van het account, dan noemt een doorgestreepte prijs alleen het
  percentage. Herkomst en een benoemd keurmerk zijn concreet. "Trusted by N" telt (klantvertrouwen), een doorgestreepte prijs
  naast de prijs van het product zelf telt als korting, en korte beloften in een trust-, garantie- of voordelenblok tellen.
  Een drempel voor gratis verzending onder 10% van de mediane productprijs (`VERZENDDREMPEL_ONDERSCHEID`) is geen
  onderscheid. De afteller en "Live Chat" uit het menu tellen nog steeds niet.
- **Markt en prijs (#5).** De renderer opent de site met de locale en Accept-Language van de markt van het account
  (`marktVan`: landextensie van het domein, anders de valuta van het account). Met een bekende offer is alleen een bedrag
  dat er gelijk aan is (ook naast een doorgestreepte prijs) prijsbewijs, met de valuta erbij; een ander bedrag, of een winkel
  die de meting een andere valuta toonde dan die van het account (`weergaveValuta`, Shopify), is "Niet vastgesteld" met de
  reden, niet "geen prijs". Staat er alleen ONDER de vouw een (afwijkend) bedrag, dan is het "de prijs staat niet boven de
  vouw", met de afwijking erbij.
- **Afbeeldingen (#5).** De productgalerij telt ook lui geladen beelden en verborgen dia's (`afbeeldingen.galerij`); minder
  dan drie zonder getelde galerij is "Niet vastgesteld".
- **Navigatie (#1).** Apex en www en een slash aan het eind zijn hetzelfde adres, ook het eindadres na een doorverwijzing.
  Het hoofdmenu is de lijst met de meeste items, submenu's en categorielinks, niet een servicebalk met telefoon of
  inloggen (een tel-, mailto-, account- of loginlink in een item van de lijst zelf kost punten, maar zet de lijst niet op 0);
  het citaat is een item van dat menu (`menuItems`).
- **Keuzes vóór de knop.** Een houder met meer keuzes (Shopify `variant-radios` met een fieldset per optie) telt elke keuze
  apart.
- **De PDP.** De tegel (op de PLP of de homepage) die sterk past (60% van de woorden) bij een van de drie producten met de
  meeste kosten; anders de oude regel.

### Bijgesteld na de jury van 19 december 2026 (claims aan de context)

- **Doorgestreepte prijs (#8).** Een promotie (een tijdelijke prijsactie), geen vaste en geen concrete USP: hij staat apart in
  de toelichting ("Promotie, geen vaste USP") en telt niet in de USP's (`GevondenUsp.promotie`).
- **Verkeerde claim (#8).** Een USP op een pagina met productgegevens (`jsonLd.productTekst`: naam, categorie en begin van de
  description) die een materiaal uit een andere groep noemt dan die gegevens (`MATERIAAL_GROEPEN`: textiel, metaal, leer,
  hout, glas, keramiek, steen, kunststof; een ontkend materiaal, "plastic free", telt niet), terwijl de productgegevens zelf
  een materiaal noemen: "Verkeerde claim op de productpagina", vooraan in de toelichting, nooit Goed. Zonder productgegevens
  (oudere meting) of zonder materiaal in die gegevens: geen oordeel.
- **Herkomst (#8).** Een herkomstclaim met een plaats ("Designed and made in X, Y") waarvan geen deel in de adressen van de
  JSON-LD staat (`jsonLd.adressen`, PostalAddress): "Herkomstclaim om te controleren", telt niet als USP. Een claim op
  landniveau en een site zonder adressen in de JSON-LD: geen oordeel (de herkomst blijft concreet).
- **Voorraad (#5).** "Made to order" (of "op bestelling gemaakt") in de hoofdinhoud: InStock uit de JSON-LD is geen bewijs;
  voorraad is "Niet vastgesteld", met een opmerking over de beschikbaarheid in de feed (backorder met een leverdatum).
- **Broodkruimels (#1).** Alleen een BreadcrumbList in de JSON-LD is niet zichtbaar (`zichtbareBroodkruimels`): een
  afwijking, geen bewijs.
- **Drempel gratis verzending (#8).** Tegen de feedprijzen van de producten met vertoningen in de laatste 30 dagen
  (`KlantKenmerken.feedPrijzen`, de hele feed als dat er minder dan `FEEDPRIJZEN_MIN` zijn): "n van m producten kosten
  minder dan de drempel (mediane feedprijs ...)". Liggen de meeste eronder: een tweede product of een bundel is de hefboom.
  Alleen onder 10% van de feedmediaan EN met minder dan 5% van de producten eronder is hij geen onderscheid. Zonder feed de
  gemeten pagina's, met die bron erbij. Nooit "elke bestelling".
- **De telefoon als hoofdpad (#3, #4).** Komt minstens `TELEFOON_PRIMAIR_AANDEEL` (50%) van de conversiewaarde in de kolom
  via de telefoon (`KlantKenmerken.telefoonAandeel`: belacties en geïmporteerde telefonische verkopen, drie afgesloten
  maanden), dan is de tel-link de primaire CTA naast de knop, meet #3 of het nummer op mobiel klikbaar en minstens 44 px hoog
  boven de vouw staat, en is het advies een vaste belbalk, geen vaste koopknop.
- **Kostenaandeel (#3, #4).** Het venster van het aandeel staat erbij (`aandeelVenster`, "sep t/m nov 2026"); weegt desktop en
  staat de knop daar onder de vouw, dan staat er ook een advies voor desktop.
- **Niet gebouwd:** termijnen (garantie, retour, verzending) uit de beleidspagina's halen (dat zijn extra pagina's binnen het
  tijdbudget van de renderer) en de paginakeuze op de productkosten met de valuta van het advertentieland (jury punt 7,
  tweede deel; `paginakeuze.ts` en de renderer).

## Concurrenten en website-adres (migratie 144, GEDRAAID op 17 december 2026)

`scripts/migrations/144_klantfeiten_website_concurrent.sql` voegt de klantfeiten `website` (sleutel "1") en `concurrent`
(sleutel "1"-"3"), waarde `{ "url": ... }`, toe. `lib/website/invoer.ts` leest ze; de maandanalyse slaat ze over
(`lib/memory/klantfeiten.ts`), ze komen dus niet op het feitenblad of in een prompt. Zonder 144: de homepage komt uit de
eindadressen en #7 is "Niet beoordeeld: geen concurrenten opgegeven". Schrijven kan na 144 alleen met `klantfeiten_zet`
(service-rol).

### Het invoerveld (besluit eigenaar 17 december 2026)

"Bouw het invoerveld voor website en concurrenten", met het advies: wij STELLEN VOOR uit de eigen data, het bureau
BEVESTIGT (of past aan, of vult zelf in); alleen een bevestigde concurrent telt voor #7; nooit een voorstel stil gebruiken.

| Onderdeel | Bestand |
|---|---|
| Controle, normalisatie, plan voor `klantfeiten_zet` (puur) | `lib/website/concurrent-invoer.ts` |
| Voorstellen uit de eigen data (puur) | `lib/website/concurrent-voorstellen.ts` |
| Lezen (alleen SELECTs) | `lib/website/concurrent-lezen.ts` |
| Route `GET`/`PUT /api/klant/website-concurrenten` | `app/api/klant/website-concurrenten/route.ts`, kern `lib/website/concurrent-route-kern.ts` |
| Scherm | `components/dashboard/website-concurrenten-invoer.tsx`, op het tabblad Second Opinion boven de auditknoppen |
| Verwijzing vanuit #7 (alleen in de app) | `lib/second-opinion/concurrent-verwijzing.ts` |
| Toetsen | `lib/website/__concurrent_route_test.ts`, `lib/website/__concurrent_voorstellen_test.ts` |

- **Plek.** Het tabblad Second Opinion, boven "Snelle audit" en "Volledige audit": daar wordt het gebruikt, en een klant
  heeft geen eigen instellingenpagina (Instellingen is van het bureau). #7 met "geen concurrenten opgegeven" of "maar één
  concurrent opgegeven" krijgt in de app de link "Concurrenten opgeven" naar dat blok, alleen voor wie daar kan opslaan;
  de PDF niet. Na Opslaan meet de volgende Second Opinion de website opnieuw (zie "Hoe het loopt", stap 1).
- **Rechten.** GET: `insight:performance` (wie de Second Opinion ziet) EN het hele bureau zien (`zietHeleBureau`) of het
  platform: dezelfde grens als de policy `klantfeiten_zichtbaar` van 129. De route leest met de service-rol en legt die
  grens dus zelf (review 17 december 2026: een beursverantwoordelijke heeft `insight:performance` maar ziet het hele
  bureau niet). Meekijker, brand strateeg, beursverantwoordelijke en IT krijgen 403 en zien het blok niet. PUT:
  `settings:write` (admin, performance marketeer).
  Zonder `settings:write` alleen lezend. Demo-klant en `toets-*`: alleen lezend, PUT 403.
- **Validatie.** http(s), hoogstens 500 tekens, geen intern adres (`adresVorm`, daarna `veiligAdres` met de DNS),
  geen platform- of marktplaatsdomein, opgeslagen zoals ingevuld zonder query en fragment (host met www of subdomein en
  het pad blijven: een site die alleen op www antwoordt, "/nl/"), DNS-toets tegelijk met 5 s per naam; lost het hoofddomein
  zelf niet op, dan `www.` ervoor (en dat opgeslagen). Geen concurrent op een eigen domein (de website EN het hoofddomein
  van de eindadressen, dezelfde bronnen als de voorstellen), geen dubbelen (op het geregistreerde domein),
  hoogstens drie. Vakje n is sleutel n: een leeg vakje sluit dat feit af (`geldig_tot`), de andere schuiven niet op.
  Een feit van vandaag kan niet op vandaag eindigen (check van 129) en krijgt `geldig_tot` morgen; de lezer leest alleen
  feiten zonder `geldig_tot`, dus het telt meteen niet meer. Bron `specialist`, `ingevoerd_door` het gebruikers-id. Een
  afsluiting houdt bron, zekerheid en invoerder van het oude feit (de correctietak van `klantfeiten_zet` overschrijft
  ze); wie afsloot staat nergens (geen kolom).
- **Voorstellen** (nagekeken met SELECTs op 17 december 2026): zoekwoorden in een campagne of groep met "concurrent",
  "competitor", "conquest" of "rival" in de naam; uitsluitingen in zo'n lijst, campagne of groep; een webadres in een
  uitsluiting, zoekwoord of zoekterm (het enige bewijs voor een domein); en per naam hoe vaak hij als heel woord in de
  zoektermen van de laatste twaalf maanden staat, met de klikken. Een naam zonder adres krijgt geen domein: het bureau
  vult het in. Een naam neemt een domein alleen over bij dezelfde naam (compact gelijk), nooit via een woord in het
  domeinlabel ("kas" en kas-xl). Een los adres zonder concurrentencampagne of -lijst staat altijd onder de voorstellen
  met zo'n signaal, met "ga na of dit een concurrent is"; mailaanbieders nooit (review 17 december 2026). Niet beschikbaar: veilinginzichten en prijsconcurrentie (geen tabel), en het label "concurrent" van de
  zoektermbeoordeling (niet opgeslagen). Website-adres: het hoofddomein van de eindadressen, op de host die de
  advertenties het vaakst gebruiken. Voorstellen worden niet
  opgeslagen.
- **Open.** De privacytekst noemt in 2.2 al de concurrenten "als het bureau die opgeeft"; of 2.1 (klantfeiten) en 2.2
  (voorstellen) een zin erbij krijgen, beslist de eigenaar (de voorstellen bewaren niets nieuws: ze komen uit
  zoekwoorden, uitsluitingen en zoektermen die al bewaard worden).

## Het beeldoordeel (achter de vlag)

`WEBSITE_BEELDOORDEEL=aan` en een regel in `BEELD_REGISTRATIE` zijn allebei nodig. Dan: één aanroep per pagina met de
desktop- en mobiele schermafbeelding (JPEG, hoogstens 1024 px breed, kwaliteit 70, alleen in het geheugen), de
elementinventaris en het vaste oordeel, met een strikt JSON-schema, en alleen voor de punten die op DIE pagina rusten
(`beeldPuntenVoor`: #1 op de homepage, #3 en #4 op de conversiepagina, #6 op de gemeten PLP). Citeerplicht
(`valideerBeeldOordeel`): elk element-id moet in de inventaris van die viewport staan en het citaat uit de tekst van DAT
element komen, minstens 4 tekens (of het hele element); alleen een element zonder eigen tekst mag naar de paginatekst
wijzen, met minstens 12 tekens; anders vervalt de claim. Vóór de eerste aanroep `magBeeldDraaien`: de AI-vrijgave van het
bureau van de klant en het maandplafond (`controleerPlafond`), want de Second Opinion start de meting met het CRON_SECRET,
buiten `requireCapability` om. Het model kan alleen bevestigen of verlagen. Elke aanroep in `llm_usage` (sop_type `website_audit`,
call_label `website-beeld`, niveau leeg). `callBeeld` weigert een keten met een model zonder `beeldinvoer`.

Wat er nog nodig is om hem aan te zetten:

1. Een kandidaat met beeldinvoer kiezen per beleid en nakijken: endpoint onder het beleid
   (`GET https://openrouter.ai/api/v1/endpoints/zdr`) en beeldinvoer (`GET https://openrouter.ai/api/v1/models`,
   `architecture.input_modalities`); beide in `lib/analysis/zdr-momentopname.json` (`modellen` en `beeld`).
2. De proefbank voor het beeldoordeel bouwen (`scripts/proefbank.ts --website-beeld`, nog NIET gebouwd): vastgelegde
   inventarissen en schermafbeeldingen van de lat, alleen lokaal of in het geheugen, gescoord tegen de handscores. Kost
   geld: apart akkoord.
3. Eén regel per beleid in `BEELD_REGISTRATIE`, met `beeldinvoer: true` op hoofd en terugval.

Bestaand risico, niet in deze bouw opgelost: `app/api/analysis/meta-creatives/route.ts` stuurt een afbeelding via
`callNiveau("licht")`, en van de terugval van dat niveau is niet nagekeken of hij beelden accepteert.

## De lat

10-15 sites van eigen klanten, per punt met de hand beoordeeld (goed, voldoende, onvoldoende, niet te beoordelen), in
`eval_fixtures` (fixture_set `website_lat`, payload `{ client_id, punten: { "1": "goed", ... } }`), NIET in de repo.
`tsx --tsconfig ./tsconfig.json scripts/score-website-lat.ts` legt de laatste meting ernaast (alleen lezen). Drempel
(voorstel): per punt minstens 80% exact, en 0 keer "Goed" waar de hand "Onvoldoende" zegt (`lib/website/lat.ts`).

## Controleren

- Poorten (unit): `lib/website/__*_test.ts`, `lib/second-opinion/__website_punten_test.ts`, G17 in
  `lib/juridisch/__juridisch_test.ts`, deel 7 van `lib/analysis/__model_registratie_test.ts`.
- Browser (niet in de poorten): `tsx --tsconfig ./tsconfig.json scripts/check-website-extractie.ts [--zelftest]`. Exit 0,
  1 of 3 (geen Chromium).
- Op een Vercel-preview (nog niet gedaan): één keer de route met een nep- of demo-klant, voor de functiegrootte, de koude
  start, het geheugen (2 GB of 4 GB) en het samenspel van playwright-core 1.62.1 met Chromium 152.

## Open punten

1. Vercel-preview: functiegrootte, koude start, geheugen en playwright-core 1.62.1 met Chromium 152 (niet nagekeken).
2. Migratie 144 is gedraaid (17 december 2026). Nog nodig: een invoerveld voor website en concurrenten in Instellingen (route met `client:write`
   die `klantfeiten_zet` aanroept). Tot dan is #7 altijd "Niet beoordeeld".
3. Cookiebanner: niet wegklikken (zo gebouwd). Gevolg: vaker "Niet beoordeeld" bij #2 als de banner de reviewwidget
   tegenhoudt.
4. Privacy 1.7 (NL en EN) noemt de website-analyse en dicht het gat van de landingsaudit; niet door een jurist gecontroleerd,
   ook niet het ophalen van concurrentsites (gerechtvaardigd belang, gebruiksvoorwaarden van die sites, incidentele
   persoonsgegevens op pagina's).
5. Welke categorie website-bevindingen in de wachtrij krijgen (nu: geen voorstel).
6. Het beeldoordeel: kandidaat, proefbank (nog te bouwen) en akkoord.
7. De PLP uit de sitemap (robots `Sitemap:`) als laatste terugval is niet gebouwd; nu alleen uit de LP's en de navigatie.
8. `landing_page_view` / `expanded_landing_page_view` als betere bron voor de LP's (nieuwe GAQL-resource: eerst privacy 4
   en de G-lijst).
9. De maandanalyse leest de meting nog niet (fase 2: feiten W1.. op het feitenblad en een berekende sectie).
10. DNS-rebinding: `veiligAdres` toetst de naam bij de lookup (en het oordeel wordt per origin bewaard); Chromium,
    `route.fetch` en de `fetch` van Node lossen hem daarna zelf op. Volledig dicht kan alleen met een vaste resolver
    (`--host-resolver-rules`) of een netwerkgrens rond de functie. De poortgrens (80/443) beperkt de impact. IPv4 in IPv6
    (ook hexadecimaal), IPv4-compatible, NAT64, 6to4 en Teredo worden sinds 17 december 2026 herkend.
11. De Vercel-regio en botbescherming of geoblokkering bij klantsites: vooraf niet te meten, wel eerlijk "bot_blokkade" bij
    een herkende uitdaging en "geweigerd" (met de status) bij een kale 403 of 429.
12. De keuze waar de browser draait (Vercel zelf of een externe renderdienst) is voorgelegd en beantwoord met "Akkoord op
    de rest denk ik": ter uitdrukkelijke bevestiging door de eigenaar.
13. Op de preview meten: `--single-process` met een context per pagina (13-15 per run), de vertraging door `route.fetch`
    op zware pagina's, en of de grenzen per stap (`binnenTijd`) een vastgelopen pagina echt binnen het budget stoppen.
14. Een SO in de modus quick start ook de meting (eens per dag bij een mislukte poging). Moet quick nooit meten? Besluit
    eigenaar.
15. Het websitevoorstel in Instellingen (`websiteVoorstel` in `concurrent-voorstellen.ts`) telt nog eindadressen, niet
    kosten: bij een account met veel oude advertenties naar andere domeinen geeft het geen voorstel.
16. De markt van de meting (jury 18 december 2026): de locale is een hint; een winkel met landinstellingen (Shopify Markets)
    kiest het land vaak op het IP-adres van de meting. Naspel 19 december: een Australische winkel toonde de meting USD.
    #5 zegt dat nu ("Niet vastgesteld"), maar de prijs in de markt van het account meten vraagt een meting vanuit dat land
    of een landkeuze van de winkel (cookie of adres); niet gebouwd.
17. De PDP op kosten: zonder productadres in de data (de feed heeft geen link) kiest de meting een TEGEL die bij de top 3
    past. Staat geen van de drie op de gemeten PLP of de homepage, dan blijft de oude regel.
