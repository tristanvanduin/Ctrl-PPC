# /privacy en /voorwaarden op de marketingsite

Gebouwd op 8 december 2026. Code: `lib/juridisch/` (gegevens, invullen, lezen), `components/marketing/juridisch-document.tsx`
en `juridische-links.tsx`, `app/(marketing)/privacy/page.tsx` en `voorwaarden/page.tsx`. Test:
`lib/juridisch/__juridisch_test.ts`. Stand bekijken: `tsx --tsconfig ./tsconfig.json scripts/juridisch-status.ts`.

## Waarom

Google eist voor het OAuth-inlogscherm (Google Ads-koppeling) een openbare privacybeleid-URL op het
eigen domein, en bij de merkverificatie (brand verification, support.google.com/cloud/answer/15549945)
een link ernaar vanaf de homepage. De URL hoort in Google Auth Platform onder **Branding**
("Privacy policy link"), niet onder "Data access". Die URL is `https://ctrlppc.com/privacy`;
`/privacybeleid` stuurt daarheen (308, `next.config.ts`).

## Hoe het werkt

- **De tekst** staat alleen in `docs/juridisch/privacy-statement.md` en `docs/juridisch/algemene-voorwaarden.md`.
  Wijzigen gebeurt daar (eigenaar of jurist), nooit in de code. De `.html`-exporten ernaast worden niet gebruikt.
- **De gegevens** (handelsnaam, rechtsvorm, KvK, btw, vestigingsplaats en -adres, contact-e-mail, versie,
  datum, Vercel-regio, cookievelden, termijnen) staan alleen in `lib/juridisch/bedrijfsgegevens.ts`.
  Supabase draait in de EU (AWS eu-west-1, Ierland; vastgesteld op het serveradres) en staat daar als
  constante `SUPABASE_REGIO`. De Vercel-regio staat niet in `vercel.json` (standaard VS, Washington) en is
  een veld dat de eigenaar invult.
- **Plaatshouder** = na het weghalen van markdownlinks elke `[`, `]`, `{`, `}`, `(…)`, `(...)`, en de woorden
  PLACEHOLDER, TODO, XXX, BEVESTIGEN, AANVULLEN in hoofdletters. Streng met opzet: een vals alarm kost een
  404 op een concept, een gemiste plaatshouder staat live bij Google. Gezocht wordt in wat de renderer
  toont: HTML-tekenverwijzingen (`&lsqb;`, `&#91;`) worden eerst gedecodeerd, en een onbekende benoemde
  verwijzing telt zelf als plaatshouder.
- **Publiceerbaar** = bron leesbaar, na invullen nul plaatshouders, geen ongeldige waarde, geen link naar
  een onbekende `.md`, en geen open punt met `blokkeert` in de tekst (strenger dan de spec; zie "Open besluit"). Voor de voorwaarden ook: de privacy is publiceerbaar (artikel 10 linkt ernaar), en
  niet de combinatie rechtsvorm eenmanszaak met "statutair gevestigd" in de tekst.
- **Niet publiceerbaar** = `notFound()` in `JuridischePagina` (404 met noindex), geen footerlink, niet in de sitemap. Elke
  leesfout telt als niet publiceerbaar, nooit als crash.
- **Waarden** met een van de tekens [ ] { } | < > * # ~, een backtick of backslash, een regeleinde, een lijst- of kopbegin, of een opvulwoord
  (TODO, n.v.t., "nog invullen", BEVESTIGEN) worden geweigerd: de plaatshouder blijft dan staan.
- **De slotnotitie** (`[PLACEHOLDER — ...]` onderaan) gaat alleen weg met `openPuntenBevestigd: true`, en
  alleen in de verwachte vorm (`---`, lege regels, `*<notitie>*`). Die ja betekent de volledige
  hercontrole die de notitie vraagt, niet alleen de drie genoemde punten.
- `isPublicPath` laat `/privacy`, `/privacybeleid`, `/voorwaarden` en `/sitemap.xml` zonder sessie door
  (de sitemap ging eerder naar /login: de extensieregex kende `.txt` maar niet `.xml`).
- De pagina's zijn `force-static`. De marketinglayout (footer) draait op Vercel ook per verzoek (/vs);
  daarom `outputFileTracingIncludes: { "/*": ["./docs/juridisch/*.md"] }`.

## Wat de eigenaar minimaal invult voor /privacy

In `lib/juridisch/bedrijfsgegevens.ts`: `BEDRIJF.handelsnaam`, `rechtsvorm`, `kvkNummer`, `vestigingsplaats`,
`vestigingsadres`, `contactEmail`; `PRIVACY.datum`, `vercelRegio` en `openPuntenBevestigd: true` (na de
open vragen hieronder). Het statusscript noemt per document precies welke velden nog ontbreken.

Voor /voorwaarden daarnaast `btwNummer` en alles in `VOORWAARDEN`. `maximumbedragEuro` is verplicht zolang
de bijzin "met een absoluut maximum van € ..." in de tekst staat; geen maximum betekent dat de jurist die
bijzin weghaalt (dan faalt de test en gaat de sleutel uit `VOORWAARDEN_SLEUTELS`).

## Open vragen voor de eigenaar (de tekst, niet de gegevens)

Vastgesteld op 8 december 2026; ze staan ook in `OPEN_VRAGEN` (`lib/juridisch/documenten.ts`) en het
statusscript noemt ze zolang de passage er letterlijk staat.

1. Privacy, sectie 7 "Verplichte authenticatie": "wordt gefaseerd geactiveerd". De controle staat sinds
   december 2026 altijd aan (`lib/auth/afdwingen.ts`).
2. Privacy, secties 2.2, 3 en 5 noemen alleen Google, Meta en LinkedIn als bron. Microsoft Advertising
   wordt ook gesynchroniseerd (`lib/microsoft/sync.ts`, `docs/subverwerkers.md`).
3. Privacy, secties 2.3 en 5: de opsomming van modelaanbieders past niet meer bij
   `lib/analysis/model-registratie.ts` (terugval en beslismodel ontbreken; een genoemde aanbieder draait
   niet meer).
4. Privacy, sectie 5: "te bevestigen" staat als gewone tekst in de rijen OpenRouter en modelaanbieders.
   Geen plaatshouder, maar zichtbaar onaf: dit punt heeft `blokkeert: true`, dus /privacy blijft een 404
   zolang de woorden "te bevestigen" (hoofdletterongevoelig, ook uitgelijnd of zonder slotpipe) in de
   ingevulde tekst staan, ook met alle velden en `openPuntenBevestigd: true`. De slotnotitie ("nog te
   bevestigen") telt niet mee: die is een plaatshouder en gaat met `openPuntenBevestigd` weg. Het
   statusscript noemt dit punt altijd onder TEKSTWIJZIGING NODIG, ook zolang er nog velden ontbreken.

## Open besluit voor de eigenaar: blokkeert "te bevestigen" /privacy?

De bouwspec definieerde publiceerbaar als: nul plaatshouders, nul ongeldige waarden, geen interne
`.md`-link. De regel `blokkeert` (open vraag 4) is daar in de reviewronde bovenop gekomen en is dus
strenger dan de spec. Gevolg: alleen de gegevens invullen zet /privacy NIET live (de URL die Google
eist); eerst moeten de twee cellen in `docs/juridisch/privacy-statement.md` worden afgemaakt.

- **Laten staan** (huidige stand, fail closed): Google en bezoekers zien geen zichtbaar onafgemaakte
  tekst. Kost een tekstwijziging door de jurist voordat de pagina live kan.
- **Terugdraaien**: `blokkeert: true` weghalen bij dat punt in `OPEN_VRAGEN` (`lib/juridisch/documenten.ts`)
  en T28 in de test aanpassen. Dan gaat /privacy live met "te bevestigen" in twee tabelcellen.

Nog niet besloten; tot dan blijft de blokkade staan.
5. Privacy, sectie 10: "via het Platform en de website raadpleegbaar". De link staat alleen in de footer
   van de website, niet in het ingelogde product.
6. Voorwaarden, aanhef: "statutair gevestigd" past alleen bij een B.V. Bij een eenmanszaak blokkeert de
   code publicatie tot de jurist "statutair" weghaalt; bij een V.O.F. blokkeert hij niet (graag nakijken).
7. Voorwaarden, artikel 13: maximumbedrag verplicht of de bijzin eruit (zie boven).

## Afwijkingen van de bouwspec, met reden

- Plaatshouders strenger dan de spec (ook `{}` en de hoofdletterwoorden) en waarden strenger (ook `# _ ~ {}`,
  lijstbegin, opvulwoorden): kritiek op de spec, terecht.
- De omkeerbaarheidstoets (T13) is een toets op segmenten in plaats van terugvervangen: terugvervangen
  ging stuk op een waarde die ook elders in de tekst staat ("functionele" in sectie 2.5). Voor beide
  documenten, met en zonder slotnotitie.
- `outputFileTracingIncludes` met sleutel `/*` (zoals de Next-docs), niet `/**`.
- `Invulling` en `JuridischDocument` hebben een extra veld `ontbrekend` (de velden die publicatie
  tegenhouden), voor het statusscript.
- T17 maakt de privacy onpubliceerbaar met een lege `vercelRegio` in plaats van een lege KvK: de KvK is
  gedeeld, dan faalt de voorwaarden-invulling zelf al en toetst de test de privacy-eis niet.
- Voorwaarden met rechtsvorm eenmanszaak niet publiceerbaar zolang "statutair gevestigd" in de tekst staat.

## Alleen met een server, browser of Vercel te bewijzen (niet gedaan)

1. Met de repo-gegevens: `/privacy` en `/voorwaarden` 404 met noindex; footer zonder Privacy/Terms;
   `/sitemap.xml` zonder beide; `/privacybeleid` 308 naar `/privacy`.
2. Met tijdelijk ingevulde proefgegevens (niet committen): `/privacy` 200, geen `[` in de zichtbare tekst,
   footerlink op /, /pricing, /vs; sitemap met /privacy.
3. 390 px: geen zijwaartse scroll (`document.documentElement.scrollWidth <= 390`), tabellen scrollen in hun
   kader, contactblok op vier regels, footer breekt netjes. `scripts/check-kaartoverloop.mjs` en de
   rookproef kennen deze pagina's niet; wie invult, voegt ze toe.
4. Met toegangscontrole aan en zonder sessie: `/privacy`, `/voorwaarden`, `/sitemap.xml` nooit 307 naar /login.
5. Op Vercel na de merge: `/vs` na een revalidatie toont de footerlink nog (bewijst dat de `.md` in de
   functie zit). Daarna de URL in Google Auth Platform, Branding.
