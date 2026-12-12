<!-- Eindontwerp van de dashboard-indelingen (november/december 2026). Fase 0 t/m 5 zijn gebouwd en live; fase 6 (PDF) is live sinds 7 december 2026, met het bureaulogo alleen bij afgenomen white label (docs/fase6-klantrapport-indeling.md, kop van lib/client-reports/rapport-opbouw.ts); fase 7 (kanaaltabs) is live sinds 8 december 2026, migratie 122 gedraaid op 8 december (docs/fase7-kanaaltabs-indeling.md, lib/indeling/kanaal-catalogus.ts); de herstelknop is live sinds 8 december 2026 (lib/indeling/versies.ts, docs/herstelknop-dashboard-indelingen.md); het paneel "Pagina aanpassen" (knop in de paginakop, stappen, vaste voet) is live sinds 8 december 2026 (lib/indeling/pagina-aanpassen.ts); fase 8 (AI) is live sinds 8 december 2026 achter INDELING_AI, standaard uit, alleen demo-klanten, migratie 121 gedraaid op 8 december (docs/fase8-indeling-ai.md; afwijkingen in de kop van lib/indeling/ai-voorstel.ts). Afwijkingen die sindsdien besloten zijn staan in de koppen van lib/indeling/*.ts, niet hier. -->

# Dashboard-indelingen: eindontwerp

Alleen gelezen: niets gewijzigd, niets gebouwd en geen model aangeroepen.

**Wat er veranderde na de kritiek**
- **Eén raster, één bloklijst en één sjabloonlijst.** De drie deelontwerpen spraken elkaar tegen. Nu geldt overal hetzelfde: 4 kolommen, 16 blokken met dezelfde namen, en 6 sjablonen.
- **Alleen het Overzicht is in te delen.** De kanaaltabs (Google, Meta, LinkedIn, Microsoft) blijven vast. Ze nemen alleen de kanaaltaal over: leads en CPL, of conversies en CPA.
- **De periode volgt de pagina.** Uitzonderingen zijn Pacing (lopende maand) en Jaarprognose (dit jaar). Het besluit van de eigenaar was "periode en vergelijken per blok". Dat is hier smal ingevuld, zie open beslissing 1.
- **Eén kerncijferband in plaats van losse tegels.** De band heeft 3 tot 5 vakken, en per vak kies je alleen de metric. Losse tegels die je onbeperkt kunt herhalen, waren de opening naar Looker Studio.
- **Geen knoppen voor versies, conflicten of ongedaan maken.** Wel blijft "Terug naar standaard". Elke opgeslagen versie wordt onzichtbaar bewaard, zodat er later een herstelknop bij kan.
- **Nieuw: "Verbergen voor klant" per blok.** Daarbij komt een bulklijst voor alle klanten tegelijk. Lege blokken zonder data vallen weg, ook Doel zonder ingesteld doel.
- **Geschrapt:**
  - de sjablonen Merkbekendheid en Compact;
  - het blok Topcampagnes (dubbel met Campagnes);
  - "grijs in de galerij" voor blokken die bij een klant niet kunnen.
- **De belangrijkste correctie staat vooraan.** Het automatische voorstel met de bulklijst komt eerst, op de huidige vaste weergave. Het lost op dat een leadklant nu "Omzet € 0" en "ROAS —" ziet. Daarvoor is geen editor nodig.
- **De PDF wordt expliciet benoemd.** Het klantrapport (`lib/client-reports/pdf-renderer.ts`) heeft eigen secties en volgt de indeling vandaag **niet**. Dat wordt een eigen fase.

---

## 1. Het idee in 5 zinnen

1. Elke klant krijgt automatisch een passend sjabloon: E-commerce, Leadgen B2B, Lokaal, Beurs of Standaard. Het voorstel noemt in één regel waarom.
2. Het bureau loopt de voorstellen voor al zijn klanten na in één lijst, verbetert er een paar en past ze in één keer toe.
3. Wie meer wil, zet op het Overzicht blokken aan of uit uit een vaste galerij, sleept ze in een andere volgorde en kiest per blok een metric uit een korte lijst. Het raster blijft altijd netjes: vaste maten, geen kleuren en geen grafiektypes.
4. Per blok kun je instellen dat de klant het niet ziet, zoals Wat nu, Weglekken en Gezondheid. Opslaan kan voor één klant of als bureaustandaard voor alle klanten.
5. Sjablonen en het voorstel zijn er voor iedereen. Eigen indelingen, verbergen voor de klant en de bureaustandaard horen bij Growth en hoger. AI komt later, is optioneel, kiest alleen uit de catalogus en heeft een dagplafond.

## 2. De gebruikersflow

| Stap | Wat de gebruiker doet | Tijd |
|---|---|---|
| 1. Eenmalig, alle klanten | Beheer → "Indelingen": een lijst met alle klanten, het voorgestelde sjabloon en de reden. Corrigeer de afwijkers in het keuzemenu en klik "Toepassen op 37 aangevinkte". | ca. 10 min voor 40 klanten |
| 2. Nieuwe klant | Bovenaan het Overzicht staat "Voorgesteld: Leadgen B2B, omdat LinkedIn-leads meetellen. [Gebruiken] [Ander sjabloon ▾]". Eén klik. | 2 tot 5 s |
| 3. Bijstellen (Growth+) | "Aanpassen" → blok uit, blok erbij uit de galerij, slepen, metric kiezen, het oog-icoon voor "niet voor klant" → Opslaan. | 1 tot 3 min, alleen voor de grootste klanten |
| 4. Bureaubreed (Growth+, admin) | In de editor: "Opslaan als bureaustandaard" → een proefrun met de telling per groep → bevestigen. Klanten met een eigen indeling worden standaard **behouden**. | ca. 1 min |

## 3. Schermschetsen

**(a) Dashboard met de Aanpassen-knop**
```
┌ Klant X ─ [Overzicht][Google][Meta][LinkedIn]      Periode ▾   Vergelijk ▾ ┐
│ Indeling: Leadgen B2B (bureaustandaard)                     [⚙ Aanpassen] │
│ ┌ Voorgesteld: Leadgen B2B — B2B ingevuld, LinkedIn-leads tellen mee ─────┐ │
│ │                                          [Gebruiken] [Ander sjabloon ▾]│ │
│ └─────────────────────────────────────────────────────────────────────────┘ │
├────────────────────────────────────────────────────────────────────────────┤
│ Kerncijfers (L)   Leads 214 │ CPL € 46 │ Kosten € 9.840 │ Leadratio 3,1% │
├────────────────────────────────────────────────────────────────────────────┤
│ Kanaalkaarten (L)   Google · LinkedIn · Microsoft                          │
├─────────────────────────────────────┬──────────────────────────────────────┤
│ Doel en voortgang (M)               │ Pacing (M)  [lopende maand]          │
├─────────────────────────────────────┴──────────────────────────────────────┤
│ Verloop per maand (L)   Leads ▸ CPL                                        │
├────────────────────────────────────────────────────────────────────────────┤
│ Campagnes (L)                                                              │
└────────────────────────────────────────────────────────────────────────────┘
```
- De voorstelbalk staat er alleen zolang de klant nog geen gekozen sjabloon heeft.
- Het label "Indeling: …" staat er altijd.
- Wie niet mag wijzigen, ziet de knop Aanpassen niet.
- **Herzien 7-8 december 2026 (besluit eigenaar):** de regel "Indeling: … [⚙ Aanpassen]" is vervangen door
  één knop "Pagina aanpassen" rechtsboven in de paginakop naast Sparren, de tekst "Weergave: <naam>" in de
  tabrij en een link "Mist er iets? Voeg een blok toe" onderaan. Zie `docs/editor-pagina-aanpassen.md`.

**(b) Editor (desktop)**

Een paneel rechts. Links blijft het dashboard staan als live voorbeeld met echte data.
```
┌ Aanpassen · Klant X · Overzicht ──────────────────────────────── [Sluiten] ┐
│ SJABLOON  (Standaard)(E-commerce)(●Leadgen B2B)(Lokaal)(Beurs)(Management)│
│                                                                            │
│ BLOKKEN  7 van max. 12                                                     │
│  ☰ ☑ Kerncijfers           L  [Leads][CPL][Kosten][Leadratio][+]  👁      │
│  ☰ ☑ Kanaalkaarten         L                                        👁     │
│  ☰ ☑ Kanaaltotalen         L  🔒 nodig voor de cijfercontrole        👁    │
│  ☰ ☑ Doel en voortgang     M  [Leads ▾]                             👁     │
│  ☰ ☑ Pacing                M  [Kosten ▾]  lopende maand             👁     │
│  ☰ ☑ Verloop per maand     L  [Leads ▾][CPL ▾]                      👁     │
│  ☰ ☑ Wat nu                M                          👁̸ niet voor klant   │
│                                                                            │
│  + Galerij  [Campagnes L] [Verdeling M] [Jaarprognose L] [Weglekken M] …   │
│                                                                            │
│ OPSLAAN   (●) Alleen voor Klant X                                          │
│           ( ) Als bureaustandaard  (alleen beheerder)                      │
│ [Terug naar standaard]                             [Annuleren] [Opslaan]   │
└────────────────────────────────────────────────────────────────────────────┘
```
- In de galerij staan alleen blokken die bij deze klant iets kunnen tonen.
- Een sjabloonchip aanklikken en dan Opslaan is twee klikken.
- 🔒 betekent dat het blok niet uit de standaard verwijderd kan worden. De reden staat er in gewone taal bij.
- **Herzien 7-8 december 2026 (besluit eigenaar):** het paneel heet "Pagina aanpassen" en heeft drie stappen
  (1 Kies een sjabloon, 2 Blokken op deze pagina, 3 Blok toevoegen), de geschiedenis ingeklapt eronder, en een
  vaste voet met "Opslaan voor: Deze klant / Alle klanten van het bureau", "Terug naar standaard", Annuleren en
  Opslaan. Het oog heet "Klant ziet dit", L/M heten "Volle/Halve breedte", verplaatsen en verwijderen staan
  achter ⋯. Zie `docs/editor-pagina-aanpassen.md`.

**(c) Sjabloonkeuze en bulklijst (desktop, vanaf `md`)**
```
┌ Indelingen voor alle klanten ───────────────────────── Proefrun, nog niets opgeslagen ┐
│ Samenvatting: 14 Standaard · 11 E-commerce · 8 Leadgen B2B · 5 Lokaal · 2 Beurs = 40 │
│                                                                                       │
│ ☑ Klant          Huidig        Voorstel          Reden                       Eigen?   │
│ ☑ Greentech BV   Standaard     Leadgen B2B ▾     B2B ingevuld; beurs gepland  —       │
│ ☑ Shop.nl        Standaard     E-commerce ▾      omzet 4,1× kosten (12 mnd)   —       │
│ ☐ Fysio Noord    Eigen         Lokaal ▾          niche fysiotherapie          ja ⚠    │
│ ☑ Bouwbedrijf Z  Standaard     Standaard ▾       geen profiel, geen omzet     —  [B2B?]│
│ …                                                                                     │
│ Klanten met een eigen indeling:  (●) behouden  ( ) overschrijven                     │
│                                              [Annuleren] [Toepassen op 37 aangevinkt] │
└───────────────────────────────────────────────────────────────────────────────────────┘
```
- De samenvatting telt per sjabloon en komt altijd uit op het werkelijke aantal klanten.
- "[B2B?]" legt met één klik het bedrijfsmodel vast. Dat vult meteen de benchmarksegmentatie.

**(d) Mobiel, 390 px**
```
┌ Aanpassen ──────────── ✕ ┐
│ (Standaard)(E-com)(B2B)… │
│ ☑ Kerncijfers     ▲ ▼ ⋯  │
│ ☑ Kanaalkaarten   ▲ ▼ ⋯  │
│ ☑ Doel            ▲ ▼ ⋯  │
│ ☐ Wat nu          ▲ ▼    │
│ [Terug naar standaard]   │
│ [ Opslaan voor Klant X ] │
└──────────────────────────┘
```
- Er is één kolom en slepen kan niet; de volgorde zet je met ▲▼.
- ⋯ opent een bottom sheet met de metric en "niet voor klant".
- Bureaustandaard en de bulklijst staan er bewust niet op.

**(e) Lege staat**
```
Blok kan bij deze klant niet (kanaal niet gekoppeld, geo bij Microsoft):
  → niet in de galerij en niet op het dashboard. Het raster sluit aan.

Blok is tijdelijk leeg (geen budget, geen beurseditie, geen doel):
  → op het dashboard voor de klant: weg.
  → intern (bureau): één smalle regel
┌────────────────────────────────────────────────────────────────┐
│ Pacing · nog geen maandbudget ingesteld.   [Budget instellen →] │
└────────────────────────────────────────────────────────────────┘

Blok faalt bij renderen:
┌────────────────────────────────────────────────────────────────┐
│ Campagnes kon niet laden (code a1f3). De rest werkt. [Opnieuw]  │
└────────────────────────────────────────────────────────────────┘
```
- Bij een opgeslagen blok dat niet meer in de catalogus staat, meldt de editor "1 blok bestaat niet meer en is weggelaten". Het dashboard crasht nooit.
- Bij een verlaagde licentie blijft de eigen indeling zichtbaar en wordt hij alleen-lezen. Een sjabloon kiezen blijft kunnen.

## 4. De sjablonen

Elk sjabloon is een lijst catalogus-ids in een vaste volgorde. Blokken zonder data vallen weg.

| Sjabloon | Voor wie (regel van het voorstel) | Blokken in volgorde | Kerncijfers |
|---|---|---|---|
| **Standaard** | Terugval als er geen profiel is. Gelijk aan het huidige Overzicht, zodat de cijfercontrole ongewijzigd blijft. | Kanaalkaarten, Kerncijfers, Verloop per maand, Kanaaltotalen, Verdeling, Doel, Wat nu* | Conversies, Omzet**, Kosten, ROAS**, CPA |
| **E-commerce** | Omzet groter dan 0 en minstens 20% van de kosten over 12 maanden, of een `merchant_account_id`, of `sector` `ecommerce_*`, of een `aov_segment` | Kerncijfers, Verloop per maand (omzet en kosten), Kanaalkaarten, Doel (omzet), Jaarprognose, Campagnes, Pacing | Omzet, ROAS, Kosten, Aankopen, Gem. orderwaarde |
| **Leadgen B2B** | Bedrijfsmodel `b2b` (ingevuld of via de niche), of LinkedIn met lead-velden in de conversieselectie, of `sector` `b2b_*` | Kerncijfers, Kanaalkaarten, Doel (leads), Pacing, Verloop per maand, Campagnes, Weglekken* | Leads, CPL, Kosten, Leadratio |
| **Lokaal** | Een lokale niche (diensten, retail, fysio, tandarts, zorg, horeca, bouw, automotive) of `sector` `leadgen_generiek`/`retail_local`. Ook b2c zonder omzet met een niche. | Kerncijfers, Verloop per maand, Kanaalkaarten, Pacing, Campagnes, Wat nu* | Aanvragen, CPA, Kosten, Conversieratio |
| **Beurs** | Er staat een aankomende editie in `rai_events`. Gaat vóór B2B. | Kerncijfers, Beursweken, Pacing, Kanaalkaarten, Geo, Campagnes | Leads of conversies (volgens de kanaaltaal), CPL/CPA, Kosten |
| **Management** | Nooit automatisch; een bewuste keuze voor het klantrapport en de directeur. Geen tabellen, maximaal 5 blokken. | Kerncijfers (3 vakken), Doel, Verloop per maand, Verdeling, Jaarprognose | Hoofd-KPI (Omzet of Leads), Kosten, rendement (ROAS of CPL/CPA) |

\* standaard "niet voor klant". \** alleen bij omzet groter dan 0, dezelfde test als `heeftWaarde`.

**Volgorde van het voorstel** (de eerste regel die raakt, wint):
1. opgeslagen keuze per klant;
2. bureaustandaard;
3. Beurs;
4. E-commerce;
5. Leadgen B2B;
6. Lokaal;
7. Standaard.

Op te nemen als zuivere functie `stelSjabloonVoor` naast `lib/benchmark/segment.ts`, met tests.

**Vervallen**
- **Merkbekendheid.** Er is hooguit één zo'n klant per bureau, en Bereik en Frequentie bestaan niet op Google en Microsoft.
- **Compact.** Dat valt samen met Management.

## 5. De blokkencatalogus

Een raster van 4 kolommen: S = 1 kolom, M = 2, L = 4. Op het Overzicht, en dus over alle gekoppelde kanalen. "Ja" = het bestaande onderdeel wordt hergebruikt.

| Blok (id) | Maat | Kanalen | Metric om uit te kiezen | Bestaat al |
|---|---|---|---|---|
| Kerncijfers (`kerncijfers`) | L | alle | per vak (3 tot 5 vakken), uit maximaal 4 passende: conv/leads, CPA/CPL, kosten, omzet**, ROAS**, klikken, CTR | deels: `PeriodSummary`/`DagKerncijfers`; de keuze per vak is nieuw |
| Kanaalkaarten (`kanaalkaarten`) | L | alle gekoppeld | — | ja, `Kanaalkaarten` |
| Verloop per maand (`maandtrend`) | L | alle | 1 of 2: conv/leads, kosten, CPA/CPL, omzet**, ROAS** | ja, `OverzichtHoofdgrafiek` |
| Kanaaltotalen (`kanaaltotalen`) 🔒 | L | alle gekoppeld | — (vast) | ja, `cross-channel-view`, met merktekens |
| Verdeling over kanalen (`verdeling`) | M | vanaf 2 kanalen | kosten of conv/leads | ja, `CampaignTypeSplit` / `BijdragePerKanaal` |
| Doel en voortgang (`doel`) 🔒 | M | alle | KPI met een ingesteld doel | ja, uit `dgm-view.tsx` (merkteken `jaardoel`); valt weg zonder doel |
| Pacing (`pacing`) | M | alle | kosten of conv/leads; vast venster: lopende maand | ja, `ChannelPacing`/`PacingMonitor`; een samengevoegde versie over alle kanalen is nieuw (S) |
| Jaarprognose (`jaarprognose`) | L | alle | conv/leads, kosten, omzet**; vast venster: dit jaar | ja, `PacingJaaroverzicht` |
| Campagnes (`campagnes`) 🔒 | L | per kanaal, onder elkaar | — (vast, in de kanaaltaal) | ja, campagnetabellen met merktekens |
| Markten en landen (`geo`) | L | Google, Meta, LinkedIn | kosten, conv/leads, CPA/CPL | ja, `GeoMapCard`; niet voor Microsoft |
| Beursweken (`beursweken`) | L | alle | — | ja, `FairWeeksView`; alleen met een aankomende editie |
| Beste advertenties (`creatives`) | L | Google, Meta, LinkedIn | CTR, conv/leads, CPA/CPL | ja, `CreativePerformance` (per kanaal) |
| Waar het weglekt (`weglekken`)* | M | per kanaal | — | ja, `ChannelBleedersTable` en zoektermen |
| Gezondheid (`gezondheid`)* | M | alle | — | ja, `KanaalHealthRanking` |
| Wat nu (`watnu`)* | M | alle | — | ja, `OverzichtWatNu` |
| Logboek (`logboek`)* | M | alle | — | ja, `OverzichtLogboek` |

- \* standaard "niet voor klant". \** alleen als de omzet groter is dan 0.
- **Wat als conversie telt** volgt altijd de conversieselectie per kanaal (`resolveChannelConversionConfig`). De gebruiker kiest een begrip, nooit een bronkolom.
- **De woorden volgen de kanaaltaal:** "leads/CPL" waar LinkedIn of het sjabloon dat zegt.
- **Niet in de galerij:**
  - Trechter "na de klik": verschijnt alleen als `checkout_action_map` is ingesteld, en dat heeft nu niemand.
  - Device en doelgroep: de tabellen zijn leeg.
  - Budgetscenario en de PMax-diagnose: analyse-instrumenten, geen blokken.
  - Topcampagnes: dubbel met Campagnes.
  - Bereik en frequentie, en Zichtbaarheid: die horen op de kanaaltabs.

**Kanaaltabs (vast in v1; sinds fase 7 indeelbaar, zie `lib/indeling/kanaal-catalogus.ts` en `docs/fase7-kanaaltabs-indeling.md`).**
- Google, Meta, LinkedIn en Microsoft houden hun huidige JSX.
- Ze volgen het sjabloon alleen in de taal (leads/CPL of conversies/CPA) en in "niet voor klant" voor Weglekken en Zoektermen.
- **Uitzondering sinds 12 december 2026 (besluit eigenaar): een klant met één kanaal.** Daar is het kanaaltabblad het
  Overzicht, en zet het sjabloon de blokken (een kanaalvariant uit de bestaande kanaalcatalogus) en, via de kanaaltaal,
  de woorden. Een eigen kanaalindeling van de klant wint. Zie `docs/fase7-kanaaltabs-indeling.md`, "Een klant met één
  kanaal", en `lib/indeling/kanaal-sjabloon.ts`.
- Indelen per tab komt pas als er om gevraagd wordt, in deze volgorde:
  1. Google (de meeste blokken bestaan al);
  2. Meta;
  3. LinkedIn;
  4. Microsoft (de minste blokken, geen geo).

## 6. De regels en de rechten

**Vaste kaders.** De validator `lib/indeling/valideer.ts` (zod) bewaakt ze. Server, editor en later de AI gebruiken hem alle drie.
- **Maten en volgorde:**
  - een raster van 4 kolommen met maten S, M en L, en per maat een vaste minimale hoogte;
  - onder `lg` één kolom;
  - maximaal **12 blokken**, en elk blok hooguit één keer;
  - een gat in een rij wordt alleen bij het opslaan opgevuld, nooit per klant, zodat de indeling niet verspringt.
- **Wat niet te kiezen is:**
  - kleur, grafiektype en vrije titels; de titel volgt uit de metric;
  - de kop (klant, kanaaltabs, periode, vergelijken) is niet in te delen.
- **Periode en vergelijken:**
  - de periode volgt de pagina, behalve bij Pacing (lopende maand) en Jaarprognose (dit jaar); beide tonen hun venster als zichtbaar label;
  - vergelijken staat op de pagina, niet per blok.
- **Vergrendeld (🔒):** Kanaaltotalen, Doel en Campagnes dragen de `data-cijfer`-merktekens van de cijfercontrole. In de standaard kun je ze niet verwijderen. In een eigen indeling houden ze hun merkteken.
- **Opbouw van elk blok:**
  - een eigen `<OnderdeelGrens>`, zodat een kapot blok de rest laat staan;
  - een `<div>` met automatische hoogte op een raster met `items-start`, zodat de h-full-val uit AGENTS.md (een blok dat buiten zijn kaart uitsteekt) niet kan optreden.
- **Lege staten:** wat bij een klant niet kan, staat nergens. Wat tijdelijk leeg is, verdwijnt voor de klant en is intern één regel met een actielink.

**Rechten.** Er komt één nieuwe capability bij in `lib/auth/roles.ts`: `indeling:bureau`, alleen voor admin. Voor de rest gelden de bestaande rechten.

| Handeling | Recht | Pakket |
|---|---|---|
| Indeling bekijken (de klant ziet geen blokken met "niet voor klant") | `client:read` | iedereen |
| Voorstel gebruiken, sjabloon kiezen, bulklijst met sjablonen | `settings:write` | iedereen |
| Eigen indeling: aan/uit, slepen, metric, "niet voor klant" | `settings:write` | Growth+ |
| Bureaustandaard opslaan, "toepassen op alle klanten" met een eigen indeling | `indeling:bureau` | Growth+ |

- De licentiegrens staat op één plek: `magEigenIndeling()` naast `magChatten` in `lib/chat/toegang.ts`, via `heeftTenminste(licentie, "growth")` (regel 35).
- De route controleert dezelfde grens nog eens. De knop verbergen is netheid, geen slot.
- "Niet voor klant" geldt voor de rol `viewer` ("Meekijker"). Het blok wordt op de server weggelaten en niet alleen met CSS verborgen.

## 7. Wat er technisch onder ligt, en de fasen

**De onderdelen**
- **Catalogus als enige bron.** `lib/indeling/catalogus.ts` legt per blok vast:
  - id, naam, component, maat, kanalen en metrics;
  - de voorwaarde voor "heeft data";
  - het vaste venster;
  - het merkteken.

  De sjablonen (`lib/indeling/sjablonen.ts`) en de standaard zijn code, dus lijsten met ids. Daardoor draaien de rookproef en de cijfercontrole zonder database.
- **De indeling is data.** Bijvoorbeeld `{ sjabloon, blokken: [{ id, aan, voorKlant, metric }] }`. Een renderer `indeling-raster.tsx` zet hem om naar het raster.
- **Data ophalen.** De blokken lezen uit de bestaande providers (`ClientDataProvider`/`ChannelDataProvider`) en halen zelf niets op. Twaalf blokken zijn dus geen twaalf query's.
- **De resolutieketen:** klant → bureaustandaard → productstandaard. Een onbekend blok wordt stil weggelaten.
- **Opslag (migratie 119).**
  - De tabel `dashboard_indelingen` met `agency_id`, `client_id` (null = bureaustandaard), `tab` (nu alleen `'overzicht'`), `versie`, `sjabloon` en `blokken jsonb` (null = de bovenliggende indeling volgen).
  - Er wordt alleen toegevoegd, nooit overschreven. De hoogste versie is de actieve; de oude versies blijven onzichtbaar bewaard.
  - Lezen gaat via RLS, volgens het patroon van migratie 118. Schrijven kan alleen via de route, met de service role, na `can()` en de licentiecheck.
  - Bij gelijktijdig opslaan wint de laatste, en de eerdere versie blijft bewaard.
- **De poorten:**
  - **Cijfercontrole:** opent met `?indeling=standaard` (naar het voorbeeld van `?weergave=`, `lib/weergave.ts`).
  - **Merktekentest:** `lib/__cijfer_merktekens_test.ts` krijgt het geval "de standaard rendert alle merktekens".
  - **Rookproef en kaartoverloop:** per sjabloon via `?indeling=sjabloon:<naam>` op 390 px, plus één demo-indeling met 12 blokken. "Verwacht een kerncijfer" wordt een eigenschap van de indeling.
  - **Database:** de nieuwe tabel komt in de rls-scheiding en de bureaugrens.
  - **Unit-tests:** catalogus en validator (13 blokken wordt geweigerd), resolutieketen en `stelSjabloonVoor`.

**De fasen**

| # | Fase | Omvang | Pakket |
|---|---|---|---|
| 0 | **Proefmeting op echte data**, alleen lezen: een script dat per klant `stelSjabloonVoor` draait en de telling per sjabloon met de redenen geeft. Valt meer dan ongeveer een derde in Standaard, dan eerst de regels of de segmentatie verbeteren (5 van de 71 accounts hebben een bedrijfsmodel). | S | — |
| 1 | **Kanaaltaal in de huidige weergave en het voorstel.** Een leadklant ziet Leads/CPL in plaats van "Omzet € 0" en "ROAS —". De voorstelbalk werkt met "Gebruiken". | M | iedereen |
| 2 | **Bulklijst** met proefrun, telling, vinkjes en "B2B vastleggen?". | M | iedereen |
| 3 | **Catalogus, standaard en sjablonen als data, plus de renderer.** Pixelgelijk aan nu, met alle poorten groen. Daarna `?indeling=` en migratie 119 met de route. | L | iedereen |
| 4 | **Editor op het Overzicht:** aan/uit, "niet voor klant", metric per blok, slepen, ▲▼ op mobiel, "Terug naar standaard". | M | Growth+ |
| 5 | **Bureaustandaard** en "toepassen op alle klanten" met eigen indelingen. | S | Growth+ |
| 6 | **PDF-rapport volgt de indeling.** De secties van `pdf-renderer.ts` worden blokken uit de catalogus, met het bureaulabel. | L | Growth+ |
| 7 | **Kanaaltabs indelen**, alleen op verzoek: Google, Meta, LinkedIn, Microsoft. | M per kanaal | Growth+ |
| 8 | **AI**, zie hieronder. | M | Growth+ |

Fasen 1 en 2 hebben geen editor en geen nieuwe tabel nodig. Het voorstel kan tijdelijk in `client_settings` staan.

## 8. AI later

**Hoe**
- Een knop "Stel een indeling voor" in de editor, voor Growth+ met `settings:write`.
- **Eerste stap, de goedkoopste:** het beslisniveau (`callBeslissen`) kiest een **sjabloon** uit de vaste set. Onder een zekerheid van 0,8 volgt geen voorstel. Bij een fout valt het terug op de regels van `stelSjabloonVoor` en niet op een ander model.
- **Pas daarna eventueel:** `callNiveau("licht")` met een strikt schema van catalogus-ids en metrics. De uitvoer gaat door dezelfde validator, en wat niet in de catalogus staat valt eruit.
- **Altijd eerst een voorbeeld** in de editor. De AI slaat zelf nooit op.

**Kosten begrensd**
- Een dagplafond per bureau, bijvoorbeeld 20 voorstellen.
- Elke aanroep logt in `llm_usage` (`recordUsage`/`usageUitRespons`, `call_label` `indeling`), met een test die de insert eist.
- Eerst alleen op de demo, en pas na de proefbank en een besluit van de eigenaar.
- Blijken de regels uit fase 0 goed genoeg, dan kan deze fase vervallen.

## 9. Open beslissingen voor de eigenaar

1. **Periode en vergelijken per blok.** Uw besluit noemde ze. Dit ontwerp laat ze de pagina volgen, met alleen Pacing en Jaarprognose op een vast venster, omdat twee verschillende getallen voor "kosten" op één scherm als een fout lezen. Akkoord, of toch een periodekeuze per blok met een zichtbaar label?
2. **Wat hoort bij Growth+?** Voorstel: eigen indeling, "niet voor klant", bureaustandaard en de PDF volgens de indeling. Of hoort "niet voor klant" in de basis, omdat het vooral bescherming is?
3. **Moet het PDF-rapport de indeling volgen (fase 6, groot)?** Zonder dat houdt het bureau twee dingen bij. Met dat wordt het rapport een afgeleide van het dashboard en verandert de huidige sectie-opbouw.
4. **Fase 0 als voorwaarde.** Pas bouwen als de proefmeting op de echte klanten laat zien dat minder dan ongeveer een derde in Standaard valt? Anders eerst de segmentatie aanvullen.
5. **Komt Merkbekendheid ooit terug,** en wanneer gaan de kanaaltabs indeelbaar worden: nooit, of op verzoek van een klant?
