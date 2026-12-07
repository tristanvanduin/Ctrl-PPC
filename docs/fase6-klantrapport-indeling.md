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
| verdeling | verdeling | één MetricPage met kosten en conversies per kanaal, uit de kanaaltegels (alle tekst uit code); niet bij kosten 0 |
| kanaalkaarten, kanaaltotalen | kanalen | per kanaal: scheiding, samenvatting, metriekpagina's (één keer; kanaalkaarten is kop, zie regel 3) |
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
   een landenrapport en de combinatie (kanalen én landen). Ook langs het pad van de ROUTE
   (`rapportInhoudUit`, `leesRapportOpbouw`, `leesRapportMerk`, `pdfPropsUitRapport`): zonder white
   label, en met white label maar een ongeldig logo, dezelfde boom.
2. **Niet voor klant is een tak-regel.** Staat een blok op niet voor klant, dan komt geen pagina van zijn
   tak in de PDF, ook niet via een ander blok met dezelfde tak, en ook niet in het standaardpad of na een
   licentieterugval. Een verborgen kanalen-tak verbergt ook de verdeling (`AFGELEIDE_TAK`: dezelfde
   cijfers per kanaal); andersom niet. De terugval op de samenvatting (blijft er niets over) geldt alleen
   als kerncijfers zelf niet verborgen is.
3. **Volgorde.** De kopblokken (kerncijfers, kanaalkaarten) staan op het dashboard altijd in de kop; in de
   PDF dus ook altijd vooraan: samenvatting, dan kanalen (`KOP_VOLGORDE`). Daarna de rasterblokken in hun
   lijstvolgorde, en acties als laatste.
4. **heeftData** is die van de catalogus, op een BlokContext uit het rapport (`rapportContext`). Daarna
   moet de tak ook inhoud hebben.
5. **Licentie.** Een sjabloon (keuze of bureaustandaard zonder eigen blokken) geldt voor elk pakket, zoals
   op het dashboard. Eigen blokken alleen met Growth+ (`magEigenIndeling`; onbekend of onleesbaar telt als
   basis); anders de lijst van hun sjabloon (bij Standaard de standaardvolgorde), min de verborgen takken
   van de opgeslagen lijst.
6. **Kanaaltaal.** Bij de productstandaard altijd omzet. Anders `kiesKanaaltaal` zoals het dashboard, met
   heeftOmzet = omzet in dit rapport of in een maand van `blended_account_monthly`. Alleen vaste codetekst
   verandert (tegels, labels, grafieklabels, bulletprefixen); de omzetpagina's vallen weg; modeltekst
   blijft.
7. **Branding.** Besluit eigenaar (7 december 2026): "Bureau logo is white label, dit moet gekocht
   worden." Zonder white label het merklogo en het klantlogo, gelijk aan de golden. Met white label en een
   geldig logo vervangt het bureaulogo het merklogo op elke plek en vervalt de standaard omslagfoto. De
   regel, het bureau, de logocontrole en wat er aan merktekens in de PDF staat:
   `docs/whitelabel-klantrapport.md` en de kop van `lib/client-reports/rapport-merk.ts`. Een eerste
   versie in fase 6 zette elk white-label-logo erin (ook het placeholderlogo van 1x1 van Demo, en bij
   twee bureaus dat met het kleinste id); de nieuwe regel weigert allebei.
8. **Fouten.** De keuze, het bureau of de bureaustandaard niet te lezen (of trager dan 8 s): een 503 en
   geen PDF (dicht, niet open), ook voor een klant zonder eigen keuze: zonder bureau of bureaustandaard is
   niet te weten of die blokken verbergt. Licentie niet te lezen: basis. Taalinvoer niet te lezen: omzet.

In `generation_jobs.metadata.indeling` staat per PDF het verslag: sjabloon, bron, eigen volgorde,
ingeperkt, taal, takken, de uitkomst per blok met reden, terugval en verborgen takken.

## Afwijkingen van de specificatie (na de kritiek)

- De terugval op de samenvatting en de licentieterugval laten verborgen blokken niet terugkomen (de spec
  deed dat wel; eis 3 zegt NOOIT).
- Verdeling heeft een PDF-tak (de spec gaf een reden die niet klopte: de kosten per kanaal staan in de
  snapshot), en valt mee weg als de kanalen verborgen zijn.
- De kopblokken staan vooraan, ongeacht hun plek in de lijst (de spec liep de lijst letterlijk af).
- Een leesfout geeft een 503 in plaats van het standaardrapport.
- maandRijen = minstens één toonbare metriekpagina; heeftOmzet kijkt naar alle maanden.

## Open vragen voor de eigenaar

1. Een leesfout van de indeling: 503 (nu) of het standaardrapport (altijd een PDF, bij een storing ook
   wat verborgen hoort)?
2. (Beantwoord 7 december 2026: het bureaulogo in plaats van het merklogo, alleen met white label; zie
   `docs/whitelabel-klantrapport.md`.)
3. Kanaaltaal ook bij de productstandaard (een leadklant zonder keuze ziet in de PDF nog "Omzet € 0")?
4. De in-app weergave (Planning & rapportage > Rapportages) toont een viewer het volledige rapport. De
   PDF is een weergaveregel, geen datagrens. Filteren met dezelfde opbouw?
5. Doel, jaarprognose, campagnes, beursweken en creatives in het rapport: vraagt opslag in de generatie
   plus een evaluatie.
6. Bestaand, niet van fase 6: de samenvatting van de demo loopt door op een tweede pagina met alleen de
   voet (33 in plaats van 32 pagina's).

## Wat met een server of database nog te bewijzen is

- De route end-to-end (`GET /api/client-reports/pdf?report_id=67719a26-…`) schrijft een voortgangsrij,
  een upload en een `client_files`-rij: alleen met akkoord. Controleer dan de tekst tegen de golden en
  `metadata.indeling` (bron product, standaardtakken), en `metadata.merk`: zonder white label geen
  bureaulogo; met white label en een geldig logo het bureaulogo (Demo: `logo_te_klein`, het 1x1-logo).
- `scripts/check-pdf-kwaliteit.mjs` toetst de SOP-PDF, niet dit rapport; draai hem in de gewone
  browserronde, er wordt geen verandering verwacht. Rookproef, kaartoverloop en cijfercontrole: het
  dashboard is niet veranderd.
