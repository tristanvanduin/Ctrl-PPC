# White label in het klantrapport (PDF)

Besluit eigenaar, 7 december 2026, letterlijk: "Bureau logo is white label, dit moet gekocht worden."

White label is de betaalde module "Whitelabel Portal" (`lib/marketing/modules.ts`), per bureau
`agencies.whitelabel_actief` (migratie 068), alleen te zetten door een platformbeheerder
(`app/api/admin/whitelabel/route.ts`). De code staat in `lib/client-reports/rapport-merk.ts` (de regel en de
lezer, met de volledige motivering in de kop) en `lib/branding/logo-kop.ts` (de logocontrole).

## De regel

Het klantrapport toont het bureaulogo IN PLAATS VAN het Ctrl PPC-merklogo als en alleen als:

1. de klant precies één bureau heeft (alle `accounts`-rijen van de klant, ontdubbeld: precies één bureau en
   geen account zonder bureau);
2. dat bureau `whitelabel_actief === true` heeft;
3. `agency-logos/<bureau>/logo.png` binnen 5 s te downloaden is (service-rol, `db.storage.download`, zelfde
   bucket en pad als `lib/branding/agency-logo.ts`);
4. het bestand een geldig logo is: PNG of JPEG (soort uit de BYTES, niet uit de naam), hooguit 1 MiB, korte
   zijde minstens 32 px, lange zijde hooguit 5000 px, en kop EN lichaam heel.

Anders precies het rapport van vóór deze wijziging; de golden-test bewijst dat (tekst per pagina en
vingerafdruk van de elementboom, op drie fixtures). Met bureaulogo:

- staat het op elke plek van het merklogo: omslag (130x130), elke voet (70x70), elke scheiding (50x50);
- laat de omslag de standaardfoto weg (het blauwe vlak dat de omslag al kende voor "geen foto"), zie
  hieronder;
- blijft het klantlogo zoals het was.

Wat NIET meetelt: de licentie (`agencies.licentie`; white label staat in de code los van het pakket, een
basisbureau met white label krijgt zijn logo), en `client_settings.full_branding_enabled` (migratie 101, de
huisstijl per klant die `/api/branding/scope` meeweegt: dat is geen white label). De lezer hergebruikt
`/api/branding/scope` dus niet.

## Het bureau

Het schema geeft elke klant precies één bureau (`accounts.client_id` unique, `agency_id` not null; migratie
035). De gedeelde opzoeking daarvan is `bureauVanKlant` (`lib/analysis/o2-targets-cost.ts`). De lezer
gebruikt die niet: hij slikt een leesfout in als null en cachet per proces. Hij leest via de ook gedeelde
`bureausVanKlanten` (`lib/indeling/keuze-opslag.ts`) en eist precies één bureau; er komt geen nieuwe export
voor "het bureau van een klant". Meerdere bureaus of een account zonder bureau kan in de database niet,
maar valt terug op het merk (de tests leggen die verdediging vast). Niet `kiesBureau` (kleinste id).

## De logocontrole

Waarom ook het lichaam: react-pdf gooit niet bij een kapot beeld (zijn `fetchImage` vangt de fout af met een
`console.warn`). Nagemeten: een PNG met een geldige kop en een kapotte IDAT, of alleen de 33 bytes kop,
rendert zonder fout, zonder logo; een RGB-PNG met een overschreven IDAT wordt zelfs ongezien als beeld in de
PDF gezet. Een kopcontrole alleen zou zo'n bestand als bureaulogo doorlaten. Daarom:

- PNG: alle chunks met CRC tot IEND, PLTE bij een palet, minstens één IDAT, uitgepakt tot precies de
  verwachte grootte (ook per Adam7-pas), geldige filterbyte per regel. Uitpakken pas na de afmetingstoets en
  begrensd op 64 MiB.
- JPEG: baseline of progressief, 1 of 3 componenten (CMYK, lossless, hierarchisch, aritmetisch: geweigerd),
  na de SOF een SOS met geldige kop en daarna een EOI. De entropiedata zelf wordt niet gedecodeerd.

Het placeholderlogo van het demobureau (68 bytes, PNG 1x1) is heel maar te klein: Demo houdt het merk.

## Fouten: open, niet dicht

Een logo verbergt niets, dus elke fout (accounts of agencies niet te lezen, download mislukt, te traag,
ongeldig logo) geeft het merk en een verslag; nooit een 503 of 500 om een logo. De indeling valt wel dicht.

## Verslag en melding

`generation_jobs.metadata.merk` (naast `indeling`): `logo` (`bureau` of `merk`), `reden`, `bureau`,
`whitelabel`, en bij een logo `soort`, `breedte`, `hoogte`, `bytes`, of `fout`. Geen bytes en geen data-URI.
De route logt een warn als een bureau MET white label zijn logo niet krijgt, en bij elk geval dat het schema
uitsluit of een storing is; niet bij het bureaulogo, geen white label of geen bureau.

Redenen: `bureaulogo`, `geen_whitelabel`, `geen_bureau`, `meerdere_bureaus`, `account_zonder_bureau`,
`bureaus_niet_te_lezen`, `whitelabel_niet_te_lezen`, `logo_ontbreekt`, `logo_niet_te_lezen`, `logo_te_groot`,
`logo_geen_png_of_jpeg`, `logo_kop_ongeldig`, `logo_lichaam_kapot`, `logo_soort_niet_ondersteund`,
`logo_te_klein`, `logo_te_groot_afmeting`, `te_traag`. Bij `te_traag` staat erbij wat al bekend was (bureau,
white label), uit een gedeelde stand die de stappen vullen.

Grenzen: 1 MiB houdt de data-URI klein; het spaart geen download (supabase-js geeft de Blob pas als hij
binnen is). De downloadtijd begrenst de tijdgrens van 5 s.

## Merktekens in de PDF (wat er gevonden is)

- **Merklogo**: alleen via `brandLogoUrl`. `public/images/ctrl-ppc-logo.png` staat niet in de repo
  (`public/images` bevat alleen `cover-photo.jpg`; `lib/branding/__brand_test.ts` noemt dat een bekend gat):
  vandaag heeft het rapport GEEN merklogo. Met white label staat het bureaulogo op die plekken.
- **Merktekst**: geen. Geen `BRAND_NAME`, geen "gemaakt met", geen merk in de voet. De PDF-metadata zijn die
  van react-pdf. De golden-test toetst dat op een echte render met bureaulogo (tekst en ruwe bytes).
- **De standaard omslagfoto** (`public/images/cover-photo.jpg`): op het scherm in de foto staat rechtsonder het
  logo en de naam van Ranking Masters, een bestaand bureau. Met white label valt de standaardfoto weg
  (`zonderStandaardOmslagfoto`); een eigen `coverImageUrl` blijft. Zonder white label blijft de foto (de golden
  verandert niet). Open vraag: een neutrale foto voor iedereen? Dat verandert de golden.
- **Kleuren**: het oranje en navy van het merkpalet blijven. Geen logo of naam; open vraag.
- **Het klantlogo** (`client-files/<klant>/logo.png`) uploadt het bureau zelf, zonder white-label-toets: een
  bureau zonder white label kan daar zijn eigen logo zetten. Niet af te dwingen (de inhoud van een klantlogo
  is niet te toetsen); bekend, besluit bij de eigenaar.
- **Buiten deze PDF**: de Second Opinion-PDF (`lib/second-opinion/pdf-renderer.ts`) en de SOP-PDF
  (`lib/analysis/sop-pdf-renderer.ts`) zetten `BRAND_NAME` als tekst, ook met white label, terwijl de module
  "branded Second Opinions" belooft. Niet in deze wijziging.

## De in-app weergave

`components/dashboard/client-reporting.tsx` toont geen logo en geen merknaam (alleen kleurklassen en de
PDF-knop); daar verandert niets. Los daarvan (buiten deze opdracht, bevinding): de zijbalk vervangt met white
label alleen het ICOON (`SidebarLogo`) en houdt de merknaam als tekst ernaast (`components/layout/sidebar.tsx`);
hij hangt aan het bureau van de ingelogde gebruiker, niet aan het bureau van de klant; en `/api/me` zet
`whitelabelActief` als een van de bureaus van de gebruiker white label heeft, maar `agencyId` op het eerste
bureau, zodat een gebruiker in twee bureaus het logo-adres van het verkeerde bureau kan krijgen.

## Afwijkingen van de bouwspecificatie (na de kritiek)

- Geen herpoging bij een renderfout (spec 2.6): react-pdf gooit niet bij een kapot logo, dus die tak ging
  nooit af. In de plaats: de controle van het lichaam (`logo_lichaam_kapot`), vóór het renderen.
- Geen nieuwe export `eigenaarVanKlant`: het begrip heeft zijn huis in `bureauVanKlant`. De verdediging staat
  als niet-geexporteerde regel in `rapport-merk.ts`, getoetst via de lezer.
- De standaard omslagfoto valt met white label weg (de spec noemde hem niet).
- G6 toetst de echte render met bureaulogo (tekst en bytes), niet de golden-JSON.
- Bij `te_traag` altijd wat al bekend was, uit een gedeelde stand.
- `scripts/check-pdf-kwaliteit.mjs` geldt niet als bewijs: hij toetst de SOP-PDF, niet dit rapport.

## Wat nog met een server of database te bewijzen is

- De route end-to-end voor een demo-klant (bureau Demo, white label, logo 1x1): de PDF gelijk aan vóór de
  wijziging, `metadata.merk` = `{ logo: "merk", reden: "logo_te_klein", whitelabel: true, breedte: 1,
  hoogte: 1, ... }`, en een warn in de serverlog. Schrijft een voortgangsrij, upload en `client_files`-rij.
- Een echt bureaulogo in de PDF zien vraagt een geldig logo in `agency-logos/<Demo>/logo.png`: een
  opslagschrijfactie, alleen met akkoord. Tot dan bewijzen de render-tests (een echte PNG van 64x64 en een
  echte JPEG) het, niet visueel: hoe een breed woordmerk in de vakken van 130/70/50 pt staat, is niet gezien.
