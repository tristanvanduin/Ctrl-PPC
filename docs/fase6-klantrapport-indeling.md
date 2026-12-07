# Fase 6: het PDF-klantrapport volgt de indeling

Gebouwd op 7 december 2026 (besluit eigenaar: alle stappen van `docs/ontwerp-dashboard-indelingen.md`
bouwen). De code staat in `lib/client-reports/rapport-opbouw.ts` (zuiver, met de redenen in de kop) en
`lib/client-reports/rapport-indeling.ts` (de lezer zonder sessie). Dit document is de bouwspecificatie
na de kritiekronde, ingekort tot wat geldt.

## Wat het doet

Het klantrapport is een snapshot: `POST /api/client-reports` schrijft de secties met modeltekst in
`client_reports.sections`, en `GET /api/client-reports/pdf` tekent ze. Fase 6 verandert de generatie
niet (geen prompt, geen data, geen modelkosten). Bij elke PDF leest de server zonder sessie de geldende
indeling van de klant (eigen keuze, dan bureaustandaard, dan productstandaard; dezelfde lezer en keten
als het dashboard) en tekent de secties in de volgorde en selectie van die indeling, zonder wat niet
voor de klant is, zonder blokken zonder data, en in de kanaaltaal van het sjabloon.

## De koppeling catalogus naar PDF

| Blok | PDF-tak | Pagina's |
|---|---|---|
| kerncijfers | samenvatting | SummaryPage |
| maandtrend | maandverloop | een MetricPage per toonbare metriekpagina |
| verdeling | verdeling | één MetricPage met kosten en conversies per kanaal, uit de kanaaltegels (alle tekst uit code) |
| kanaalkaarten, kanaaltotalen | kanalen | per kanaal: scheiding, samenvatting, metriekpagina's (één keer, op de plek van het eerste blok) |
| geo | landen | per land: hetzelfde |
| (geen blok) | acties | Acties & planning, altijd de laatste pagina in een eigen indeling |
| doel, jaarprognose, campagnes, beursweken, creatives | geen | het rapport slaat die data niet op; opnemen vraagt een wijziging van de generatie |
| pacing | geen | gaat over de lopende maand, het rapport over een afgesloten maand |
| weglekken, gezondheid, watnu, logboek | geen | intern; nooit in het klantrapport, ook niet met voorKlant aan |

`PDF_TAK` en `GEEN_PDF_REDEN` dekken samen precies alle blokken; de test legt ze tegen de catalogus.

## De regels

1. **Standaard gelijk aan nu.** Productstandaard (en elke "Standaard" zonder eigen blokken): de oude
   volgorde samenvatting, maandverloop, acties, kanalen, landen. Bewezen tegen een golden van de OUDE
   renderer (508fa55): tekst per pagina en een vingerafdruk van de elementboom per pagina, op de demo,
   een landenrapport en de combinatie (kanalen én landen).
2. **Niet voor klant is een tak-regel.** Staat een blok op niet voor klant, dan komt geen pagina van zijn
   tak in de PDF, ook niet via een ander blok met dezelfde tak, en ook niet in het standaardpad of na een
   licentieterugval. De terugval op de samenvatting (blijft er niets over) geldt alleen als kerncijfers
   zelf niet verborgen is.
3. **heeftData** is die van de catalogus, op een BlokContext uit het rapport (`rapportContext`). Daarna
   moet de tak ook inhoud hebben.
4. **Licentie.** De eigen volgorde (elke indeling buiten Standaard) alleen voor Growth+
   (`magEigenIndeling`; onbekend of onleesbaar telt als basis). Anders de standaardvolgorde min de
   verborgen takken. De kanaaltaal volgt wel het sjabloon.
5. **Kanaaltaal.** Bij de productstandaard altijd omzet. Anders `kiesKanaaltaal` zoals het dashboard, met
   heeftOmzet = omzet in dit rapport of in een maand van `blended_account_monthly`. Alleen vaste codetekst
   verandert (tegels, labels, grafieklabels, bulletprefixen); de omzetpagina's vallen weg; modeltekst
   blijft.
6. **White label.** Heeft het bureau `whitelabel_actief` en een logo in `agency-logos`, dan vervangt dat
   logo het merklogo (omslag, scheidingen, voeten), zoals in de zijbalk. Op 7 december 2026: alleen de
   twee demobureaus hebben het aan, alleen Demo heeft een logo. De demo-PDF krijgt dus het Demo-logo.
7. **Fouten.** De keuze, het bureau of de bureaustandaard niet te lezen (of trager dan 8 s): een 503 en
   geen PDF (dicht, niet open). Licentie niet te lezen: basis. Taalinvoer niet te lezen: omzet. Logo niet
   te lezen: het merklogo.

In `generation_jobs.metadata.indeling` staat per PDF het verslag: sjabloon, bron, eigen volgorde,
ingeperkt, taal, takken, de uitkomst per blok met reden, terugval, verborgen takken en white label.

## Afwijkingen van de specificatie (na de kritiek)

- De terugval op de samenvatting en de licentieterugval laten verborgen blokken niet terugkomen (de spec
  deed dat wel; eis 3 zegt NOOIT).
- Zonder Growth+ geldt de standaardvolgorde ook bij een sjabloonkeuze (de spec gaf de sjabloonlijst; eis 6
  en ontwerp sectie 7 zeggen "de standaard" en "Growth+").
- Verdeling heeft een PDF-tak (de spec gaf een reden die niet klopte: de kosten per kanaal staan in de
  snapshot).
- Het bureaulogo (white label) is gebouwd (de spec schoof het door).
- Een leesfout geeft een 503 in plaats van het standaardrapport.
- maandRijen = minstens één toonbare metriekpagina; heeftOmzet kijkt naar alle maanden.

## Open vragen voor de eigenaar

1. Basis met een sjabloonkeuze: standaardvolgorde (nu) of de lijst van het sjabloon?
2. Een leesfout van de indeling: 503 (nu) of het standaardrapport (altijd een PDF, bij een storing ook
   wat verborgen hoort)?
3. White label: het bureaulogo vervangt het merklogo (nu, zoals de zijbalk). Of liever beide?
4. Kanaaltaal ook bij de productstandaard (een leadklant zonder keuze ziet in de PDF nog "Omzet € 0")?
5. De in-app weergave (Planning & rapportage > Rapportages) toont een viewer het volledige rapport. De
   PDF is een weergaveregel, geen datagrens. Filteren met dezelfde opbouw?
6. Doel, jaarprognose, campagnes, beursweken en creatives in het rapport: vraagt opslag in de generatie
   plus een evaluatie.
7. Bestaand, niet van fase 6: de samenvatting van de demo loopt door op een tweede pagina met alleen de
   voet (33 in plaats van 32 pagina's).

## Wat met een server of database nog te bewijzen is

- De route end-to-end (`GET /api/client-reports/pdf?report_id=67719a26-…`) schrijft een voortgangsrij,
  een upload en een `client_files`-rij: alleen met akkoord. Controleer dan de tekst tegen de golden en
  `metadata.indeling` (bron product, standaardtakken, whiteLabel true voor de demo).
- `scripts/check-pdf-kwaliteit.mjs` toetst de SOP-PDF, niet dit rapport; draai hem in de gewone
  browserronde, er wordt geen verandering verwacht. Rookproef, kaartoverloop en cijfercontrole: het
  dashboard is niet veranderd.
