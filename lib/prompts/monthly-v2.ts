import {
  MONTHLY_STEP1_INSTRUCTION,
  MONTHLY_STEP2_INSTRUCTION,
  MONTHLY_STEP3_INSTRUCTION,
  MONTHLY_STEP4_INSTRUCTION,
  MONTHLY_STEP5_INSTRUCTION as MONTHLY_SEARCH_TERM_INSTRUCTION,
  MONTHLY_STEP6_INSTRUCTION as MONTHLY_CREATIVE_INSTRUCTION,
  MONTHLY_STEP8_INSTRUCTION as MONTHLY_GEO_INSTRUCTION,
  MONTHLY_STEP9_INSTRUCTION as MONTHLY_NETWORK_SCHEDULE_INSTRUCTION,
} from "@/lib/prompts/sop-prompts";

// F4 fase2: stap 1 bundelt Account+Campagne+Ad Group (oud 1+2+3) in één call. Het log-format
// is de UNIE van de drie oude formats -- de validator-skeleton (LOG_FORMAT_SKELETONS[1] in
// step-validator.ts) checkt op al deze zinsdelen, dus ze moeten alle drie ergens in de
// gecombineerde output voorkomen, niet slechts één per niveau.
// A5 (foutenlijst maandrun 8 december, GO5): de formats eisten zinsdelen die de data niet heeft.
// "In week [x] is een breuklijn te identificeren" (er is geen weekdata per campagne), "sinds tijdframe
// [14/30/60/90] dagen" (de advertentietabel is per maand), "in de Trend Charts" (bestaan niet),
// "de 'last 14 days' funnel", "over de laatste 2 maanden ... op basis van de afgelopen 4 maanden" (het
// uurschema is één periode), "te verklaren door [seasonality/...]" (een oorzaak zonder bron). De
// validator beloonde het invullen (AC-08), dus het model vulde ze met verzonnen weken, vensters,
// richtingen en oorzaken. Nu: elk tijdsdeel is een maand uit de meegegeven tabel, een oorzaak komt
// uit de data of heet "oorzaak onbekend", en wat geen bron heeft, valt weg. Het vaste kader staat in
// LOGFORMAT_KADER; de skeletons in lib/analysis/step-validator.ts volgen deze tekst, en een tijdsclaim
// zonder bron is daar een eigen waarschuwing (GOOGLE_TIJDSCLAIMS_ZONDER_BRON).
const LOGFORMAT_KADER = `## Log-format (vaste opbouw; elk getal en elke periode komt uit de meegegeven data)

Vervang de tekst tussen [ ] door echte waarden uit de data. Een deel tussen { } is OPTIONEEL: schrijf het alleen als de meegegeven data precies dat bevat, en laat het anders helemaal weg. Vul nooit een periode, week, venster, richting of oorzaak in die niet in de data staat.
- Perioden zijn maanden uit de meegegeven tabellen. Er is geen weekdata per campagne, advertentiegroep of doelgroep: noem geen week en geen "breuklijn" in een week.
- Een oorzaak noem je alleen met een bron in de data (een wijziging uit de wijzigingsgeschiedenis, een getal uit een tabel). Zonder bron: "oorzaak onbekend", of een vraag om te controleren.
- Een richting (stijgt, daalt, trend) alleen als beide maanden in de tabel staan.`;

export const SOP_LOG_FORMATS: Record<number, string> = {
  1: `${LOGFORMAT_KADER}

FORMAT Account-niveau:
"Het verschil van [werkelijk %] met [naam doelstelling of verwachting] gaat samen met [KPI A], [KPI B], [KPI C] - [KPI A] [stijgt/daalt] Maand op Maand met [werkelijk %] {- over de maandreeks in de data lag de maand-op-maandverandering van [KPI A] gemiddeld op [werkelijk %]} {- [KPI A] ging van [waarde maand 1] in [maand 1] naar [waarde maand 2] in [maand 2]}."

FORMAT Campagne-niveau (Werkwijze A — verklaring):
"[Campagne X] & [Campagne Y] dragen sterk bij aan de [opwaartse/neerwaartse] beweging van [KPI A] - [Campagne X] kent [KPI A] welke [werkelijk %] [hoger/lager] is dan het account gemiddelde en [steeg/daalde] met [werkelijk %] laatste maand ten opzichte van de maand daarvoor {- over [maand 1] t/m [maand 3] ging [KPI A] binnen [Campagne X] van [startwaarde] naar [eindwaarde]}."

FORMAT Campagne-niveau (Werkwijze B — evaluatie):
"[Campagne X] presteert [bovengemiddeld/ondergemiddeld] afgelopen maand, waarbij [KPI A] [werkelijk %] [stijgt/daalt] ten opzichte van voorgaande maand en [KPI B] [werkelijk %] [stijgt/daalt] ten opzichte van voorgaande maand {- mogelijke oorzaak: [wijziging met datum uit de wijzigingsgeschiedenis]}"

FORMAT Ad group-niveau (zelfde structuur, alleen voor ad groups binnen de campagnes die Werkwijze B als over-/underperformer aanwijst):
"[Ad Group X] presteert [bovengemiddeld/ondergemiddeld] afgelopen maand, waarbij [KPI A] [werkelijk %] [stijgt/daalt] ten opzichte van voorgaande maand en [KPI B] [werkelijk %] [stijgt/daalt] ten opzichte van voorgaande maand, tegen het campagnegemiddelde van [waarde]"

Herhaal deze formats voor elke relevante bevinding, per niveau.`,
  2: `${LOGFORMAT_KADER}

FORMAT Werkwijze A (verklaring account performance):
"[Campagne X] & [Campagne Y] dragen sterk bij aan de [opwaartse/neerwaartse] beweging van [KPI A] - [Campagne X] kent [KPI A] welke [werkelijk %] [hoger/lager] is dan het account gemiddelde en [steeg/daalde] met [werkelijk %] laatste maand ten opzichte van de maand daarvoor {- over [maand 1] t/m [maand 3] ging [KPI A] binnen [Campagne X] van [startwaarde] naar [eindwaarde]}."

FORMAT Werkwijze B (campagne evaluatie):
"[Campagne X] presteert [bovengemiddeld/ondergemiddeld] afgelopen maand, waarbij [KPI A] [werkelijk %] [stijgt/daalt] ten opzichte van voorgaande maand en [KPI B] [werkelijk %] [stijgt/daalt] ten opzichte van voorgaande maand {- mogelijke oorzaak: [wijziging met datum uit de wijzigingsgeschiedenis]}"

Voer BEIDE werkwijzen uit. Gebruik het juiste format per werkwijze.`,
  3: `${LOGFORMAT_KADER}

FORMAT Werkwijze A (verklaring campagne performance):
"[Ad Group X] & [Ad Group Y] dragen sterk bij aan de [opwaartse/neerwaartse] beweging van [KPI A] - [Ad Group X] kent [KPI A] welke [werkelijk %] [hoger/lager] is dan het campagne gemiddelde en [steeg/daalde] met [werkelijk %] laatste maand ten opzichte van de maand daarvoor."

FORMAT Werkwijze B (ad group evaluatie):
"[Ad Group X] presteert [bovengemiddeld/ondergemiddeld] afgelopen maand, waarbij [KPI A] [werkelijk %] [stijgt/daalt] ten opzichte van voorgaande maand en [KPI B] [werkelijk %] [stijgt/daalt] ten opzichte van voorgaande maand"

Voer BEIDE werkwijzen uit.`,
  4: `${LOGFORMAT_KADER}

FORMAT:
"In [campagne / ad group naam] is [KPI A] van [maand 1] tot [maand 2] [gestegen/gedaald/gelijk gebleven] van [waarde] naar [waarde]"`,
  5: `${LOGFORMAT_KADER}

FORMAT Match Type analyse:
"[Match Type A] heeft afgelopen maand een [werkelijk %] [hogere/lagere] CTR, bij [werkelijk %] vertoningen [meer/minder], met [werkelijk %] klikken [meer/minder] dan [Match Type B] - de CPC is [werkelijk %] [hoger/lager] [en genereert X conversies / maar genereert geen conversies] afgelopen maand."

FORMAT Keyword:
"[Keyword A] had in [maand] [aantal] vertoningen, [aantal] klikken en [aantal] conversies {- in [vorige maand] waren dat [aantal] vertoningen en [aantal] klikken} {- eerder aangemerkt als '[bucket]' (alleen als het geheugenblok dat zegt)}"`,
  6: `${LOGFORMAT_KADER}

FORMAT Custom Label / Categorie:
"[Custom Label X / Category X] presteert [bovengemiddeld/ondergemiddeld] afgelopen maand, waarbij [KPI A] [werkelijk %] [hoger/lager] is dan het account gemiddelde en [KPI B] [werkelijk %] [hoger/lager] dan het campagnegemiddelde"

FORMAT SKU-niveau:
"[X]% van de Ad Spend gaat naar 'under-index' items, terwijl [Y]% van de omzet uit 'over-index' komt - [SKU A], [SKU B], [SKU C] presteren ondermaats in [Campagne X]; deze sku's kennen een Ad Spend van €[bedrag] met een ROAS van [waarde]"

Staan er productrijen maar zonder custom labels of categorieën: schrijf EXACT "Werkwijze A (Custom Labels/Categories): geen custom labels in de productdata; de producten staan hieronder per SKU." en ga door met het SKU-niveau.
Alleen als er GEEN enkele productrij is: schrijf EXACT "Werkwijze A (Custom Labels/Categories): productdata niet beschikbaar." en ga door.`,
  // F4 fase3: stap 7 (Demand & Search Intelligence) bundelt oud 4 (Auction) + 5 (Keyword) +
  // 7 (Search Term) -- log-format is de unie van de drie oude formats.
  7: `${LOGFORMAT_KADER}

FORMAT Auction Insights / vertoningsaandeel:
"In [campagne / ad group naam] is [KPI A] van [maand 1] tot [maand 2] [gestegen/gedaald/gelijk gebleven] van [waarde] naar [waarde]"

FORMAT Match Type (keyword en/of search term):
"[Match Type A] heeft afgelopen maand een [werkelijk %] [hogere/lagere] CTR, bij [werkelijk %] vertoningen [meer/minder], met [werkelijk %] klikken [meer/minder] dan [Match Type B] - de CPC is [werkelijk %] [hoger/lager] [en genereert X conversies / maar genereert geen conversies]"

FORMAT Keyword:
"[Keyword A] had in [maand] [aantal] vertoningen, [aantal] klikken en [aantal] conversies {- in [vorige maand] waren dat [aantal] vertoningen en [aantal] klikken}"

FORMAT Search Term:
"[Search Term A] spendeerde deze zoekterm in [maand] binnen [Campagne X] €[bedrag] bij [aantal] klikken en genereerde daarbij [aantal] conversies {- eerder aangemerkt als '[bucket]' (alleen als het geheugenblok dat zegt)}"`,
  8: `${LOGFORMAT_KADER}

FORMAT Asset / Ad Copy:
"[Asset of advertentie X] presteert in [maand] [bovengemiddeld/ondergemiddeld/gemiddeld] op [KPI A] ([waarde] tegen [gemiddelde van het type]) {- in [vorige maand] was dat [waarde]} - mogelijke verklaring: [alleen met een bron in de data, anders 'oorzaak onbekend']"

Analyseer per asset TYPE en vergelijk de maanden die in de tabel staan; er zijn geen vensters van 14, 30, 60 of 90 dagen.`,
  // F4 fase4: stap 9 bundelt oud 9 (audience) + 11 (geo) -- log-format is de unie.
  9: `${LOGFORMAT_KADER}

FORMAT Audience:
"[Audience segment X] presteert [bovengemiddeld/ondergemiddeld] afgelopen maand, waarbij [KPI A] en [KPI B] [werkelijk %] [hoger/lager] liggen dan het gemiddelde {- in [vorige maand] was [KPI A] [waarde]} - de doelgroeptabel dekt [X]% van de kosten van [campagne] in [maand]"

Herhaal voor elk audience type. Staat er een blok "Doelgroeplijsten in het account" maar geen doelgroeptabel: beschrijf het aanbod en schrijf dat er geen cijfers per doelgroep zijn, nooit "niet beschikbaar". Alleen als er ook geen lijsten zijn: schrijf alleen "Audience data niet beschikbaar." en de standaard actie.

FORMAT Geografisch:
"Binnen [Campagne X] presteert [Geografisch gebied Y] [bovengemiddeld/ondergemiddeld] afgelopen maand - dit blijkt uit [KPI A] ([werkelijk %] [bovengemiddeld/ondergemiddeld]), [KPI B] ([werkelijk %] [bovengemiddeld/ondergemiddeld]) en [KPI C] ([werkelijk %] [bovengemiddeld/ondergemiddeld]) {- in [vorige maand] was [KPI A] [waarde]}."

Is er maar één land, dan is er geen geografische vergelijking: schrijf "Eén land in de data; geen geografische vergelijking." en ga door.`,
  10: `${LOGFORMAT_KADER}

FORMAT Device:
"[Device A] presteerde afgelopen maand [bovengemiddeld/ondergemiddeld], dit blijkt uit [KPI A] die [werkelijk %] [hoger/lager] dan gemiddeld ligt en [KPI B] die [werkelijk %] [hoger/lager] dan gemiddeld ligt {- in [vorige maand] lag [KPI A] [werkelijk %] [hoger/lager]}"

FORMAT Engagement (alleen met engagementdata):
"De [bounce rate / engagement rate] was in [maand] [waarde], tegen [waarde] in [vorige maand]"

Staan er geen engagementkolommen (bounce_rate, engagement_rate, avg_session_duration) in de invoer, dan is dit format niet van toepassing: de Google Ads-data van deze analyse levert ze niet. Schrijf er dan NIETS over, ook geen zin dat ze ontbreken.`,
  11: `${LOGFORMAT_KADER}

FORMAT:
"Binnen [Campagne X] presteert [Geografisch gebied Y] [bovengemiddeld/ondergemiddeld] afgelopen maand - dit blijkt uit [KPI A] ([werkelijk %] [bovengemiddeld/ondergemiddeld]), [KPI B] ([werkelijk %] [bovengemiddeld/ondergemiddeld]) en [KPI C] ([werkelijk %] [bovengemiddeld/ondergemiddeld]) {- in [vorige maand] was [KPI A] [waarde]}."`,
  12: `${LOGFORMAT_KADER}

FORMAT Checkout:
"De drop-off van [checkout fase X] naar [checkout fase Y] is [werkelijk %] in [maand] {- tegen [werkelijk %] in [vorige maand]}"
Staat er geen checkout-data in de invoer, dan is dit format niet van toepassing (niet elk account heeft een webshop met afrekenstappen in de data): schrijf er NIETS over, ook geen zin dat ze ontbreekt.

FORMAT Schedule:
"[Weekdag of dagdeel X] presteert [bovengemiddeld/ondergemiddeld] over de periode van de schematabel ([begindatum] t/m [einddatum]) op [KPI A] ([werkelijk %] [hoger/lager] dan gemiddeld) en [KPI B] ([werkelijk %] [hoger/lager] dan gemiddeld), op [aantal] conversies"

FORMAT Network:
"[Netwerk X] presteerde afgelopen maand [bovengemiddeld/ondergemiddeld] op [KPI A] ([werkelijk %] [hoger/lager] dan gemiddeld) en [KPI B] ([werkelijk %] [hoger/lager] dan gemiddeld) {- in [vorige maand] was dat [werkelijk %]}"

Voer de werkwijzen uit waarvoor data is.`,
  13: `Stap 13 heeft geen specifiek logformat; het is een synthese-stap. Gebruik de bevindingen in hun oorspronkelijke logformats.`,
};

export const STEP_PURITY_CONTRACTS: Record<number, string> = {
  // F4 fase2: unie van de oude contracten 1 (account), 2 (campagne) en 3 (ad group) -- de
  // toegestane entity-types en actiedomeinen breiden uit tot alle drie de niveaus, maar de
  // ondergrens blijft ongewijzigd: nog steeds geen zoekterm/feed/creative/audience/device/geo/
  // network/checkout als hoofdoorzaak. Dat hoort bij de latere pijlers.
  1: `### Step-Purity Contract
- Doel: accountstatus, campagneverschillen, allocatie en ad-group-subclusters in één hiërarchische waterfall duiden (account → campagne → ad group)
- Leidende databronnen: account month-data, campagnedata, ad-group-data, targets, YoY/MoM, change history, campaign metadata, benchmarks
- Mag beoordelen: account, campagnes, campagneportfolio, en ad groups binnen de zelf aangewezen over-/underperformer-campagnes
- Primaire metrics: Conversies, Omzet, Spend, ROAS/CPA, CVR, CTR, CPC, Search IS
- Mag concluderen: status, target-gap, trendrichting, welke campagnes/ad groups het accountverschil dragen, of allocatie scheef is, waarschijnlijke bottleneck in de KPI-keten
- Mag NIET concluderen: keyword/search term/feed/creative/audience/device/geo/network/checkout als definitieve hoofdoorzaak
- deterministic: direct zichtbaar in account-, campagne- of ad-group-data en targets
- inferred/hypothesis/unknown: oorzaak buiten deze drie niveaus of zonder voldoende historie
- Acties: accountbrede containment, pacing, tracking-check, campagnebudget/targets/prioriteit, ad-group-bijsturing of -structuur; geen negatives/feedfixes/diepe domein-ingrepen`,
  2: `### Step-Purity Contract
- Doel: campagneverschillen, allocatie en winnaar/verliezer-patronen identificeren
- Leidende databronnen: campagnedata, budgetsignalen, target-gap, benchmarkcontext
- Mag beoordelen: campagnes en campagneportfolio
- Primaire metrics: Spend, Conversies, ROAS/CPA, Search IS, CVR
- Mag concluderen: welke campagnes het accountverschil dragen en of allocatie scheef is
- Mag NIET concluderen: zoektermen, feed, creative, audience, geo of network als definitieve root cause
- Acties: campagnebudget, targets, campagneprioriteit; geen negatives/feedfixes`,
  3: `### Step-Purity Contract
- Doel: verklaren welke ad groups/subclusters de campagnethread dragen
- Leidende databronnen: ad group performance en clusterverdeling
- Mag beoordelen: ad groups binnen de eerder benoemde campagnes
- Primaire metrics: Spend, Conversies, ROAS/CPA, CVR, CTR
- Mag concluderen: welk subcluster het probleem of de kans concentreert
- Mag NIET concluderen: auction pressure, zoektermen, feed, creative, geo, network of checkout als hoofdverklaring
- Acties: adgroup-bijsturing of structuur, geen feed/negative/geo-ingrepen`,
  4: `### Step-Purity Contract
- Doel: auction pressure, rank, impression share en budget caps isoleren
- Leidende databronnen: auction insights, impression share, budget/rank metrics
- Mag beoordelen: campagne/account vraagcapture
- Primaire metrics: Impression Share, Lost IS (Budget), Lost IS (Rank), overlap/ranking
- Mag concluderen: of vraagverlies door competitie of budget komt
- Mag NIET concluderen: feed, creative, search term, geo of audience root cause
- Acties: budget/rank/bidding-richting, nog geen diepe kanaal- of assortimentsingrepen`,
  5: `### Step-Purity Contract
- Doel: keyword-kwaliteit, match types en QS-mechaniek beoordelen
- Leidende databronnen: keyword performance, match type verdeling, quality score
- Mag beoordelen: keywords, keywordgroepen, gekoppelde campagnes/ad groups
- Primaire metrics: CTR, CPC, CVR, CPA, ROAS, QS
- Mag concluderen: welke keywords vraagkwaliteit of efficiency verklaren
- Mag NIET concluderen: search term routing, feed/SKU, geo, audience, network of checkout als hoofdclaim
- Acties: keyword/match type/QS-richting; geen search term-uitsluitingen als hoofdactie`,
  6: `### Step-Purity Contract
- Doel: productmix, feed en SKU-drivers verklaren
- Leidende databronnen: product performance, custom labels, Merchant Center verrijking
- Mag beoordelen: producten, SKU's, labels, categorieën en productgroepen
- Primaire metrics: Spend, Conversies, ROAS, CVR, Omzet, indexatie over labels/categorieën
- Mag concluderen: of assortiment, feed of mix de performance drijft
- Mag NIET concluderen: audience, geo, network of schedule als hoofdverklaring
- Acties: containment op verlieslatende SKU's en recovery via feed/mix/productstructuur`,
  // F4 fase3: unie van de oude contracten 4 (auction), 5 (keyword) en 7 (search term) -- alle
  // drie zijn vraag-diagnose op hetzelfde niveau. Ondergrens ongewijzigd: nog steeds geen feed/
  // creative/audience/geo/network/checkout als hoofdverklaring.
  7: `### Step-Purity Contract
- Doel: auction pressure/impression share, keyword-kwaliteit en zoektermintentie/routing in samenhang beoordelen
- Leidende databronnen: auction insights, impression share, keyword performance, match type verdeling, quality score, search term data, context uit productstap
- Mag beoordelen: campagne/account vraagcapture, keywords, keywordgroepen en search terms plus hun routing naar campagnes/ad groups/producten
- Primaire metrics: Impression Share, Lost IS (Budget/Rank), CTR, CPC, CVR, CPA, ROAS, QS, Wasteful Spend, intentclassificatie
- Mag concluderen: of vraagverlies door competitie of budget komt, welke keywords vraagkwaliteit/efficiency verklaren, irrelevante intent, modifier mismatch, routing mismatch of veilige uitsluiting
- Mag NIET concluderen: feed/SKU, creative, audience, device, geo, network of checkout als hoofdverklaring
- Acties: budget/rank/bidding-richting, keyword/match type/QS-richting, containment via veilige uitsluiting, recovery via routing/LP/feed/structuur; geen brede accountconclusies`,
  8: `### Step-Purity Contract
- Doel: creative/asset/message mismatch toetsen
- Leidende databronnen: asset- en ad-copy performance over meerdere windows
- Mag beoordelen: creatives, assets, ad copy en gekoppelde campagnes/ad groups
- Primaire metrics: CTR, CVR, ROAS, asset/ad performance labels
- Mag concluderen: message-market mismatch of creatieve sterkte/zwakte
- Mag NIET concluderen: keyword/search term/feed/geo/network als primaire root cause
- Acties: creative containment of herstel via asset/copy-iteraties`,
  // F4 fase4: unie van de oude contracten 9 (audience) en 11 (geo) -- beide zijn
  // segmentanalyses op hetzelfde niveau.
  9: `### Step-Purity Contract
- Doel: audience-segmenten en geografische under-/overperformance als versterker of ontkrachter van de hoofdthread beoordelen
- Leidende databronnen: audience-dimensies, land/regio performance, trends en spend share
- Mag beoordelen: age, gender, income, in-market, affinity, landen/regio's en gekoppelde campagnes
- Primaire metrics: Spend share, CVR, CPA, ROAS, Conversies, YoY/MoM
- Mag concluderen: audience-inefficiency of ondersteunende pockets, waar geo-allocatie het account schaadt of helpt
- Mag NIET concluderen: feed, network, search term of creative als hoofdverklaring
- Acties: audience-bijsturing of monitoring, containment via budget/exclusie en recovery via aparte geo-setup als verdedigbaar; geen feed/search term-ingrepen`,
  10: `### Step-Purity Contract
- Doel: device- en engagementsignalen scheiden in oorzaak, symptoom of bevestiging
- Leidende databronnen: device KPI's en engagementmetrics
- Mag beoordelen: mobile/desktop/tablet en eventueel campaign overlays
- Primaire metrics: CVR, CPA, ROAS, CTR, engagement rate, bounce rate
- Mag concluderen: device-verschillen en of engagement de thread ondersteunt
- Mag NIET concluderen: geo, network, search term of productmix als hoofdverklaring
- Acties: device containment of device-test; geen geo/network/feed maatregelen`,
  11: `### Step-Purity Contract
- Doel: geografische under- en overperformance isoleren
- Leidende databronnen: land/regio performance, trends en spend share
- Mag beoordelen: landen/regio's en gekoppelde campagnecontext
- Primaire metrics: ROAS, CPA, Spend share, Conversies, YoY/MoM
- Mag concluderen: waar geo-allocatie het account schaadt of helpt
- Mag NIET concluderen: search term, feed, audience, network of checkout als primaire oorzaak
- Acties: containment via budget/exclusie en recovery via aparte geo-setup als verdedigbaar`,
  12: `### Step-Purity Contract
- Doel: checkout, planning en netwerk als downstream verklarers of beperkingen toetsen
- Leidende databronnen: funnel, schedule, network mix
- Mag beoordelen: checkoutstappen, dagdelen, netwerken en device-doorsnedes
- Primaire metrics: drop-off rates, CPA/ROAS per uur/netwerk, spend share
- Mag concluderen: of verlies in funnel, planning of inventory ontstaat
- Mag NIET concluderen: feed, keyword/search term, audience of geo als primaire root cause
- Acties: network/schedule containment of checkout-validatie/herstelroute`,
  13: `### Step-Purity Contract
- Doel: alleen synthese, prioritering en sprintvertaling
- Leidende databronnen: checkpoints en geconsolideerde step outputs
- Mag beoordelen: threads, prioriteiten, hypotheses, aanbevelingen en taken
- Primaire metrics: cross-step support, impact, evidence level, ICE
- Mag concluderen: hoofdverhaal, prioriteiten, containment vs recovery keuzes
- Mag NIET concluderen: nieuwe diepgaande analyses die niet in eerdere stappen bewezen zijn
- Acties/hypotheses: promoveren uit step-actions; weak evidence blijft hypothesis-driven`,
};

function withStepPurityContract(step: number, instruction: string): string {
  const logFormat = SOP_LOG_FORMATS[step] || "";
  return `${instruction}\n\n${logFormat}\n\n${STEP_PURITY_CONTRACTS[step]}`;
}

// F4 fase2: gebundelde instructie voor stap 1 "Macro & Portfolio Performance" -- de oude
// stappen 1 (Account), 2 (Campagne) en 3 (Ad Group) lopen nu in ÉÉN call, in deze volgorde,
// zodat het model de hiërarchische waterfall (account → campagne → ad group) in één
// samenhangende redenering aflegt in plaats van via drie losse aanroepen die elkaars output
// als los stuk tekst moeten citeren. Elk NIVEAU-blok hieronder is de ongewijzigde inhoud van
// de oude losse instructie; alleen de overgangszinnen ("gebruik de conclusie van stap 1") zijn
// aangepast naar "hierboven", omdat dat nu dezelfde generatie is.
const MONTHLY_MACRO_PORTFOLIO_INSTRUCTION = `## Stap 1: Macro & Portfolio Performance (Account → Campagne → Ad Group)

Doorloop de drie niveaus hieronder in deze volgorde, binnen ÉÉN antwoord. Elk niveau bouwt voort
op de conclusie van het niveau erboven -- behandel dit niet als drie losse analyses, maar als één
waterfall-redenering: WAAROM bewoog de account-KPI, WELKE campagnes droegen dat, WELKE ad groups
droegen dat weer.

---

### NIVEAU 1 — Account Performance

${MONTHLY_STEP1_INSTRUCTION.replace(/^## Stap 1: Account Performance\n\n/, "")}

---

### NIVEAU 2 — Campagne Performance

${MONTHLY_STEP2_INSTRUCTION
  .replace(/^## Stap 2: Campagne Performance\n\n/, "")
  .replace(
    "Gebruik de conclusie van stap 1 als startpunt. Verklaar de accountbevindingen op campagneniveau.\nHerhaal de doelstellingsstatus niet opnieuw — die staat al in stap 1.",
    "Gebruik je eigen Niveau 1-analyse hierboven als startpunt. Verklaar de accountbevindingen op\ncampagneniveau. Herhaal de doelstellingsstatus niet opnieuw — die staat al in Niveau 1."
  )}

## VERPLICHTE WERKWIJZEN (voer ALLE uit)

WERKWIJZE A - Verder verklaren Account Performance:
- Identificeer welke campagnes bijdragen aan de eerder gevonden KPI-verschuivingen
- Toon MoM vergelijking (Last Month vs Month Before Last)
- Bekijk Trend Charts over 3 maanden: is er een trend?
- Bekijk wekelijkse performance: zijn er terugkerende patronen?
- Log in het voorgeschreven format

WERKWIJZE B - Campagne evaluatie:
- Identificeer boven/ondergemiddeld presterende campagnes
- Toon MoM vergelijking voor deze campagnes
- Identificeer trend of breuklijn in Trend Charts
- Bevestig in week-over-week data
- Log in het voorgeschreven format

VERBODEN in acties:
- gebruik GEEN werkwoorden als "onderzoek", "analyseer", "optimaliseer" of "consolideer"
- formuleer validatie als concrete Google Ads handeling, bijvoorbeeld via aparte lijst, aparte campagne, budgetrem of target-aanpassing

Als data voor een werkwijze ontbreekt: schrijf EXACT "Werkwijze [A/B]: [reden]." in 1 zin en ga door.

---

### NIVEAU 3 — Ad Group Performance

${MONTHLY_STEP3_INSTRUCTION
  .replace(/^## Stap 3: Ad Group Performance\n\n/, "")
  .replace(
    "Analyseer alleen de ad groups die horen bij campagnes die in stap 2 zijn geïdentificeerd\nals over- of underperformer. Niet alle ad groups.",
    "Analyseer alleen de ad groups die horen bij campagnes die je zelf in Niveau 2 (Werkwijze B)\nhierboven als over- of underperformer hebt geïdentificeerd. Niet alle ad groups."
  )}

## VERPLICHTE WERKWIJZEN (voer ALLE uit)

WERKWIJZE A - Verder verklaren Campagne Performance:
- Identificeer welke ad groups bijdragen aan de eerder gevonden KPI-verschuivingen
- Toon MoM vergelijking
- Bekijk Trend Charts over 3 maanden
- Controleer week-over-week patronen
- Log in het voorgeschreven format

WERKWIJZE B - Ad group evaluatie:
- Identificeer boven/ondergemiddeld presterende ad groups
- Toon MoM vergelijking voor deze ad groups
- Identificeer trend of breuklijn
- Bevestig in week-over-week data
- Log in het voorgeschreven format

Als er voor Niveau 3 geen ad-group-data is meegegeven: schrijf EXACT "Niveau 3 (Ad Group Performance):
data niet beschikbaar." in 1 zin en sluit af. Niveau 1 en 2 blijven in dat geval gewoon volledig
uitgevoerd — ontbrekende ad-group-data is nooit een reden om de hele stap over te slaan.

---

### Output-discipline over alle drie niveaus heen

- \`top_3_findings\`: kies de 3 belangrijkste bevindingen over de HELE waterfall (account, campagne
  én ad group samen) — niet per niveau apart. Een goed gekozen campagne- of ad-group-bevinding die
  de account-beweging verklaart weegt zwaarder dan drie losse, ongerelateerde observaties.
- \`step_conclusion\`: vat de waterfall in 1-2 zinnen samen (account-status → gedragen door welke
  campagne(s) → gedragen door welke ad group(s), voor zover van toepassing).
- \`actions\`: maximaal 2, en mogen van elk niveau komen — kies de 2 met de grootste verwachte impact.`;

export const MONTHLY_V2_STEP_INSTRUCTIONS: Record<number, string> = {
  1: withStepPurityContract(1, MONTHLY_MACRO_PORTFOLIO_INSTRUCTION),
  2: withStepPurityContract(2, `${MONTHLY_STEP2_INSTRUCTION}

## VERPLICHTE WERKWIJZEN (voer ALLE uit)

WERKWIJZE A - Verder verklaren Account Performance:
- Identificeer welke campagnes bijdragen aan de eerder gevonden KPI-verschuivingen
- Toon MoM vergelijking (Last Month vs Month Before Last)
- Bekijk Trend Charts over 3 maanden: is er een trend?
- Bekijk wekelijkse performance: zijn er terugkerende patronen?
- Log in het voorgeschreven format

WERKWIJZE B - Campagne evaluatie:
- Identificeer boven/ondergemiddeld presterende campagnes
- Toon MoM vergelijking voor deze campagnes
- Identificeer trend of breuklijn in Trend Charts
- Bevestig in week-over-week data
- Log in het voorgeschreven format

VERBODEN in acties:
- gebruik GEEN werkwoorden als "onderzoek", "analyseer", "optimaliseer" of "consolideer"
- formuleer validatie als concrete Google Ads handeling, bijvoorbeeld via aparte lijst, aparte campagne, budgetrem of target-aanpassing

Als data voor een werkwijze ontbreekt: schrijf EXACT "Werkwijze [A/B]: [reden]." in 1 zin en ga door.`),
  3: withStepPurityContract(3, `${MONTHLY_STEP3_INSTRUCTION}

## VERPLICHTE WERKWIJZEN (voer ALLE uit)

WERKWIJZE A - Verder verklaren Campagne Performance:
- Identificeer welke ad groups bijdragen aan de eerder gevonden KPI-verschuivingen
- Toon MoM vergelijking
- Bekijk Trend Charts over 3 maanden
- Controleer week-over-week patronen
- Log in het voorgeschreven format

WERKWIJZE B - Ad group evaluatie:
- Identificeer boven/ondergemiddeld presterende ad groups
- Toon MoM vergelijking voor deze ad groups
- Identificeer trend of breuklijn
- Bevestig in week-over-week data
- Log in het voorgeschreven format

Als data voor een werkwijze ontbreekt: schrijf EXACT "Werkwijze [A/B]: [reden]." in 1 zin en ga door.`),
  4: withStepPurityContract(4, `${MONTHLY_STEP4_INSTRUCTION}

## VERPLICHTE WERKWIJZE

- Bekijk Auction Insights by Month voor trend of breuklijn
- Bekijk Auction Insights by Week voor week-over-week bevestiging
- Log in het voorgeschreven format

Als data voor deze werkwijze ontbreekt: schrijf EXACT "Werkwijze A: [reden]." in 1 zin en ga door.`),
  5: withStepPurityContract(5, `## Stap 5: Keyword Performance

### Kritieke instructie
Voer ALLE werkwijzen uit:
- Werkwijze A: match type analyse + keyword bucketing
- Werkwijze B: verklaar eerder geïdentificeerde zwakke campagnes/ad groups via keywords
- Werkwijze C: quality score analyse inclusief subfactoren

### Werkwijze A
1. Vergelijk EXACT, PHRASE en BROAD op impressies, CTR, CPC, conversies, CPA en ROAS.
2. Bucket keywords als Bestseller / Bleeder / No Clicks / No Visibility.
3. Valideer outliers over 3 maanden; benoem alleen materiële patronen.

### Werkwijze B
1. Zoom expliciet in op campagnes/ad groups die in stap 2-4 als underperformer zijn benoemd.
2. Benoem welke keywords daar het probleem verklaren en welke juist winning pockets zijn.

### Werkwijze C
1. Rapporteer gemiddelde QS en range.
2. Vergelijk KPI's per QS-bucket: 1-4, 5-6, 7-10.
3. Analyseer subfactoren Expected CTR, Ad Relevance en Landing Page Experience.
4. Benoem expliciet als QS-data ontbreekt; verzin die data niet.
`),
  6: withStepPurityContract(6, `## Stap 6: Product Performance

### Kritieke instructie
Gebruik productdata verrijkt met Merchant Center.
Voer ALLE werkwijzen uit:
- Werkwijze A: custom labels + categorieën
- Werkwijze B: SKU-niveau analyse

### Werkwijze A
1. Analyseer performance per custom_label_0 en product_type_l1/l2.
2. Benoem outlier-labels en categorieën met 3-maands trendvalidatie.
3. Cross-reference met eerdere campagne- en ad group-bevindingen.

### Werkwijze B
1. Beoordeel spend-verdeling naar under-index vs over-index items.
2. Bucket SKU's als Bestseller / Bleeder / No Clicks / No Visibility.
3. Benoem top bleeders en top bestsellers.
4. Gebruik Merchant Center verrijking:
   - voorraadstatus
   - prijs / sale_price
   - custom labels
   - product type hiërarchie
`),
  7: withStepPurityContract(7, `## Stap 7: Search Term Performance

${MONTHLY_SEARCH_TERM_INSTRUCTION}

### Extra v2 instructie
Open expliciet met een verwijzing naar de patronen uit keyword- en productanalyse (stap 5 en 6).`),
  8: withStepPurityContract(8, `## Stap 8: Creative Performance

${MONTHLY_CREATIVE_INSTRUCTION}

### Extra v2 instructie
Voer zowel asset- als ad-copy analyse uit over 14d / 30d / 60d / 90d. Open expliciet met een verwijzing naar stap 7.
Staat er een blok "Performance Max: assetgroepen": vergelijk de assetgroepen binnen dezelfde campagne op ROAS en kosten, en
noem de assetdekking per groep (tekorten onder het minimum, geen eigen video). Schrijf dan niet dat creatieve data ontbreekt.`),
  // F4 fase4: stap 9 ("Doelgroep- & Geosegmenten") bundelt oud 9 (Audience) + 11 (Geo) -- beide
  // zijn segmentanalyses met dezelfde vorm (per segment ROAS/CPA/CVR/spend-share, alleen
  // significante uitschieters), dus in één call.
  9: withStepPurityContract(9, `## Stap 9: Doelgroep- & Geosegmenten (Audience + Geografisch)

Doorloop de twee niveaus hieronder in dit antwoord. Beide zijn segmentanalyses op hetzelfde
"welke slice presteert af/boven gemiddeld"-patroon, alleen langs een andere as (mensen vs. plaats).

---

### NIVEAU 1 — Audience

### Kritieke instructie
Analyseer audience performance per dimensie: age, gender, income, in_market, affinity.
Als een dimensie geen materieel signaal geeft, zeg dat expliciet en ga door naar de volgende.

### Werkwijze
1. Vergelijk groepen binnen elke dimensie op ROAS, CPA, CVR en spend share.
2. Flag alleen significante outliers.
3. Valideer trends over 3 maanden.
4. Cross-reference naar eerdere bevindingen: welke audience-groepen versterken of ontkrachten de hoofdthread?

Staat er een blok "Doelgroeplijsten in het account" (het aanbod aan lijsten) maar geen doelgroeptabel: beoordeel het
aanbod, zeg dat er geen cijfers per doelgroep zijn, en schrijf NIET dat doelgroepdata ontbreekt of niet beschikbaar is.
Als audience-data volledig ontbreekt (geen doelgroeptabel en geen blok met lijsten): schrijf EXACT "Niveau 1 (Audience):
data niet beschikbaar." in 1 zin en ga door naar Niveau 2 -- dit is nooit een reden om Niveau 2 over te slaan.

---

### NIVEAU 2 — Geografisch

Dit is een VOLLEDIGE geografische analyse, niet slechts context. Analyseer elk land als een apart
segment met eigen KPI's, trends en aanbevelingen. Open expliciet met een verwijzing naar Niveau 1
hierboven en houd de focus op regio/land performance in plaats van een brede accountsamenvatting.

### Werkwijze
1. Vergelijk de prestaties per land: ROAS, CPA, CR, spend share.
2. Bereken per land de efficiency ratio: (conversie-aandeel / spend-aandeel). >1.0 = efficiënt.
3. Identificeer verlieslatende landen (ROAS < 1.0 of CPA > 2x account gemiddelde).
4. Analyseer campagnes die in meerdere landen draaien: presteert dezelfde campagne anders per land?
5. Adviseer budgetverschuivingen: van verlieslatende naar winstgevende landen.
6. Check de YoY trend per land: groeit of krimpt een land?

Als geografische data volledig ontbreekt: schrijf EXACT "Niveau 2 (Geografisch): data niet
beschikbaar." in 1 zin en sluit af.

---

### Output-discipline over beide niveaus heen

\`top_3_findings\`: kies de 3 belangrijkste bevindingen over audience én geo samen -- niet per
niveau apart.`),
  10: withStepPurityContract(10, `## Stap 10: Device & Engagement Performance

### Kritieke instructie
Vergelijk devices op KPI's, en op engagementsignalen ALLEEN als die in de invoer staan.

## Engagement KPI's (alleen als de invoer ze heeft)
Staan bounce_rate, engagement_rate of avg_session_duration per device in de invoer, analyseer ze dan naast KPI 1-10.
Staan ze er niet in (de Google Ads-data levert ze niet): schrijf er NIETS over, ook geen zin dat ze ontbreken.

### Werkwijze
1. Vergelijk MOBILE, DESKTOP en TABLET op impressies, CTR, clicks, CPC, cost, CVR, conversies, CPA en ROAS.
2. Gebruik engagement metrics als beschikbaar: bounce_rate, engagement_rate, avg_session_duration.
3. Zoom in op eerder geïdentificeerde zwakke campagnes of ad groups.
4. Benoem of device-signalen een oorzaak, symptoom of bevestiging zijn van de hoofdthread.
`),
  11: withStepPurityContract(11, `## Stap 11: Geografische Performance

${MONTHLY_GEO_INSTRUCTION}

### Extra v2 instructie
Open expliciet met een verwijzing naar stap 10 en houd de focus op regio/land performance in plaats van een brede accountsamenvatting.`),
  12: withStepPurityContract(12, `## Stap 12: Checkout, Schedule & Network Performance

### Kritieke instructie
Voer ALLE werkwijzen uit:
- Werkwijze A: checkout funnel
- Werkwijze B: ad schedule
- Werkwijze C: network
Als slechts één werkwijze data mist, benoem ALLEEN die specifieke werkwijze als data niet beschikbaar.
Zeg NIET dat de hele stap geen data heeft zolang schedule of network wel data bevat.
Maak alleen harde findings voor werkwijzen waar echt data voor aanwezig is.

### Werkwijze A — Checkout Funnel
1. Analyseer Add to Cart -> Begin Checkout -> Purchase.
2. Vergelijk this month vs last month vs 3 months ago.
3. Splits uit naar device.
4. Benoem expliciet verhoogde drop-off en welke campagnes hiermee samenhangen.

### Werkwijze B — Schedule
1. Vergelijk weekdagen en uurblokken.
2. Valideer significante verschillen over meerdere maanden indien data dat toelaat.
3. Benoem concrete budgetvensters en inefficiënte vensters.

### Werkwijze C — Network
1. Vergelijk Search, Display, YouTube en Partners.
2. Benoem of netwerkmix de hoofdthread versterkt of tegenspreekt.
3. Geef alleen concrete netwerkacties, geen vage optimalisatietaal.
`),
  13: withStepPurityContract(13, `## Stap 13: Hypotheses & Sprintplanning

### Kritieke instructie
Dit is synthese, geen nieuwe analyse. Gebruik uitsluitend checkpoint C plus de geconsolideerde step outputs.

### Taken
1. Formuleer een executive layer met:
   - Account snapshot (5 KPI's vs target)
   - primaire thread + 2 ondersteunende threads
   - top 3 prioriteiten met verwachte impact
   - action plan: week 1 / week 2-3 / week 4+
   - success criteria volgende maand
2. Formuleer exact 3 hypotheses met ICE-score spread > 2.0.
3. Genereer concrete acties en taken zonder verboden woorden.
4. Vermijd herhaling van eerdere step-dieptes; focus op synthese en prioritering.

## Aanbevelingen-generatie (STRIKT)

Je mag GEEN nieuwe aanbevelingen formuleren.
Je PROMOVEERT de beste acties uit de 13 stappen naar aanbevelingen.

Werkwijze:
1. De acties van de stappen staan in het bericht onder "Alle stapacties (kies hieruit, met id)", elk met een id (A<stap>.<n>)
2. Rangschik op verwachte_impact (hoogste eerst); een actie die de actiepoort zou weigeren (zie "Biedstrategie per actieve campagne") kies je niet
3. Zet de top 3 in het veld "actions" (hier hooguit 3), elk beginnend met het id: "[A10.1] ...". De code neemt de tekst, de campagne en de bronstap van die stapactie letterlijk over; een actie zonder geldig id wordt geen aanbeveling
4. Voeg alleen de ICE-score en termijn toe (in het verhaal)
5. Als een probleemcluster duidelijke underperformance toont, promoot waar mogelijk zowel:
   - een containment-route
   - een recovery-route
   binnen dezelfde synthese-aanbeveling of als expliciete alternatief-route

VERBODEN in aanbevelingen:
- "Heralloceer" (te vaag - WAT naar WAAR?)
- "Wijzig de hoofdhefboom" (onbegrijpelijk voor een klant)
- "Consolideer" / "Optimaliseer" (geen actie)
- "Definieer kanaalownership" (processtap, geen Google Ads actie)

VERPLICHT format:
"[Werkwoord] [wat] [waar] [naar welke waarde/met welk percentage]"

Voorbeeld GOED: "Verlaag dagbudget Bestseller_RM met 20% naar €128/dag"
Voorbeeld FOUT: "Heralloceer geo-budget rond Bestseller_RM"

## ICE-scoring regels (STRIKT)

De 3 aanbevelingen MOETEN een spread van minimaal 2.0 hebben
tussen de hoogste en laagste ICE-score.

Scoring-logica:
- Impact (I):
  - 9-10: Actie raakt >50% van de totale spend of het primaire KPI-target
  - 7-8: Actie raakt 20-50% van spend of een secundair target
  - 5-6: Actie raakt <20% van spend of een tertiair target
  - 3-4: Actie raakt een enkel segment zonder accountbrede impact
- Confidence (C):
  - 9-10: Bewezen door data in 3+ stappen (evidence_level = deterministic)
  - 7-8: Bewezen door data in 2 stappen
  - 5-6: Gebaseerd op 1 stap of inference
  - 3-4: Hypothese zonder directe data-ondersteuning
- Ease (E):
  - 9-10: 1 knop in Google Ads, <5 minuten
  - 7-8: Meerdere instellingen, <30 minuten
  - 5-6: Vereist feed/structuur wijziging, 1-2 uur
  - 3-4: Vereist landingspagina/propositie wijziging buiten Google Ads

Forceer differentiatie:
- De #1 aanbeveling (meest urgent, meest bewezen) MOET ICE >= 7.5 krijgen
- De #3 aanbeveling (strategisch, langere termijn) MOET ICE <= 5.5 krijgen
- Het verschil tussen #1 en #3 MOET >= 2.0 zijn

## Evidence-discipline in synthese (STRIKT)

- deterministic = mag klinken als directe actie
- inferred = mag klinken als waarschijnlijke route, niet als bewezen oplossing
- hypothesis/unknown = label expliciet als test, gecontroleerde herstelroute of onbewezen alternatief
- geef geen tegenstrijdige acties op dezelfde entiteit zonder expliciete context:
  - containment = verlies beperken
  - recovery = gecontroleerd herstel testen
  - volume push = pas na bewijs dat efficiency onder controle is
`),
};

// F4 fase3: Deel A van stap 7 ("Demand & Search Intelligence") bundelt nu ook oud stap 4
// (Auction Insights) en oud stap 5 (Keyword Performance) -- alle drie zijn vraag-diagnose op
// hetzelfde niveau (waarom capteert het account te weinig/te veel vraag, tegen welke prijs),
// dus dat hoort in dezelfde generatie thuis. Deel B (acties/besparingen) blijft ongewijzigd van
// vorm: het vertaalt gewoon wat Deel A nu breder classificeert.
export const MONTHLY_STEP7_CLASSIFICATION_INSTRUCTION = `## Stap 7A: Demand & Search Classification (Auction Insights + Keyword + Search Term)

### Kritieke instructie
Dit is deel A van stap 7. Focus op DIAGNOSE over drie vraag-niveaus: auction/impression share,
keyword-kwaliteit en zoekterm-classificatie. Formuleer nog GEEN brede eindsynthese voor de stap
-- dat is deel B.

---

### NIVEAU A1 — Auction & Impression Share

${MONTHLY_STEP4_INSTRUCTION}

## VERPLICHTE WERKWIJZE
- Bekijk Auction Insights by Month voor trend of breuklijn
- Bekijk Auction Insights by Week voor week-over-week bevestiging
- Log in het voorgeschreven format

Als data voor deze werkwijze ontbreekt: schrijf EXACT "Niveau A1 (Auction Insights): [reden]." in
1 zin en ga door -- dit is nooit een reden om Niveau A2 of A3 over te slaan.

---

### NIVEAU A2 — Keyword Performance

### Kritieke instructie
Voer ALLE werkwijzen uit:
- Werkwijze A: match type analyse + keyword bucketing
- Werkwijze B: verklaar eerder geïdentificeerde zwakke campagnes/ad groups via keywords
- Werkwijze C: quality score analyse inclusief subfactoren

### Werkwijze A
1. Vergelijk EXACT, PHRASE en BROAD op impressies, CTR, CPC, conversies, CPA en ROAS.
2. Bucket keywords als Bestseller / Bleeder / No Clicks / No Visibility.
3. Valideer outliers over 3 maanden; benoem alleen materiële patronen.

### Werkwijze B
1. Zoom expliciet in op campagnes/ad groups die in stap 1 (Macro & Portfolio) als underperformer
   zijn benoemd.
2. Benoem welke keywords daar het probleem verklaren en welke juist winning pockets zijn.

### Werkwijze C
1. Rapporteer gemiddelde QS en range.
2. Vergelijk KPI's per QS-bucket: 1-4, 5-6, 7-10.
3. Analyseer subfactoren Expected CTR, Ad Relevance en Landing Page Experience.
4. Benoem expliciet als QS-data ontbreekt; verzin die data niet.

Als keyword-data volledig ontbreekt: schrijf EXACT "Niveau A2 (Keyword Performance): [reden]." in
1 zin en ga door.

---

### NIVEAU A3 — Search Term Classification

1. Classificeer zoektermen als protected_relevant, review_first, safe_to_exclude of onduidelijk.
2. Koppel termen aan de keyword-patronen uit Niveau A2 hierboven en aan productpatronen uit stap 6.
3. Benoem alleen harde of zorgvuldig geïnfererde signalen.
4. Beperk acties tot maximaal 1 tussentijdse actie als dat echt nodig is.

---

### Output-discipline over Niveau A1-A3 heen

\`top_3_findings\`: kies de 3 belangrijkste bevindingen over auction, keyword én search term samen
-- niet per niveau apart. Een auction- of keyword-bevinding die de account-vraag verklaart weegt
zwaarder dan drie losse, ongerelateerde observaties.`;

export const MONTHLY_STEP7_ACTIONS_INSTRUCTION = `## Stap 7B: Search Term Actions & Savings

### Kritieke instructie
Dit is deel B van stap 7. Gebruik de classificatie uit deel A als waarheid.
Focus op concrete uitsluitingen, routing-acties en besparingspotentieel.
VERBODEN: Herhaal NIET het classificatie-narratief uit deel A.
Begin direct met je acties en besparingspotentieel.

### Taken
1. Neem alleen termen over die in deel A materieel of actiegericht zijn.
2. Vertaal de classificatie naar concrete Google Ads acties.
3. Kwantificeer het besparings- of verbeterpotentieel.
4. Lever de definitieve stapconclusie voor stap 7 op.`;

export function buildMonthlyCheckpointPrompt(clusterName: string): string {
  return `## Rol
Je bent de kwaliteitscontroleur van de maandelijkse SEA-analyse.
Je voert GEEN nieuwe analyse uit. Je consolideert alleen.

## Cluster
${clusterName}

## Taken
1. Dedupliceer bevindingen op entiteit + metric.
2. Markeer welke patronen bevestigd worden door 2+ stappen.
3. Noteer expliciet tegenspraken of open vragen.
4. Formuleer de primaire thread in 2-3 zinnen.
5. Houd maximaal 15 geconsolideerde bevindingen over.

## Output
Retourneer ALLEEN strict JSON met:
{
  "consolidated_findings": [
    {
      "entiteit": "string",
      "metric": "string",
      "ernst": "critical|high|medium|low|positive",
      "samenvatting": "string",
      "bevestigd_door": ["stap X"]
    }
  ],
  "primary_thread": "string",
  "confirmed_patterns": [
    { "pattern": "string", "confirmed_by": ["stap X", "stap Y"] }
  ],
  "contradictions": [
    { "finding_a": "string", "finding_b": "string", "resolution_needed": "string" }
  ],
  "running_context": "string"
}`;
}

// ── Het feitenblad (blok B1, foutenlijst van 8 december) ────────────────────
//
// De code rekent elk getal uit (lib/analysis/maand-v3/feitenblad.ts) en het model verwijst ernaar.
// Een getal dat het model toch zelf typt, toetst de cijferpoort (lib/analysis/maand-v3/cijferpoort.ts)
// op waarde, label en richting; een zin die niet te herstellen is, valt weg. Deze regels staan in het
// BERICHT van de stap, niet in de systeemprompt, zodat die per run gelijk blijft (cache).

export const FEITENBLAD_INSTRUCTIE = `## Feitenblad (bindend voor elk getal)
De code heeft de getallen van deze klant en maand uitgerekend; elk feit heeft een id tussen accolades.
1. Noem een getal via zijn id: schrijf {C18} en de code zet er het getal met valuta, notatie en het juiste label voor in de plaats (bijvoorbeeld "-31,4% maand op maand"). {C18:waarde} geeft alleen het getal, zonder label. {P1} is de focusmaand.
2. Reken niets zelf uit: geen sommen, verschillen, gemiddelden of percentages. Staat een getal niet op het blad, schrijf de bewering dan zonder getal. De code kent ook de getallen uit de tabellen Ad Group Details (gemiddeld per maand over 3 maanden, trend, afstand tot het campagnegemiddelde), Biedstrategie (doel en dagbudget van vandaag) en Maandreeks (de spreiding over de 12 maanden ervoor); die mag je letterlijk overnemen. Andere tabelgetallen niet.
3. Het label hoort bij het feit: een verandering maand op maand is geen afstand tot het gemiddelde en geen verandering jaar op jaar. Een getal uit een van die tabellen schrijf je letterlijk over, met het label dat bij die tabel hoort. Een afstand tot het gemiddelde is geen stijging of daling: schrijf "hoger dan" of "lager dan", niet "steeg" of "daalde".
Een feit met [afgekapt] komt uit een bron die niet volledig geladen is: tel het niet op en noem geen hoogste of laagste. Noem geen valutateken zelf; de code zet het bij de ingevulde bedragen.
4. "Hoogste", "grootste", "duurste" of "meeste" alleen over nummer 1 van een ranglijst ({L..}).
5. Schrijf de richting die bij het teken hoort: bij een negatief feit "daalt", nooit "stijgt".
Een zin met een getal dat niet op het blad staat, met een verkeerd label, een verkeerde richting of een verkeerd valutateken, wordt door de code hersteld of weggelaten. Een getal zonder genoemde campagne, groep of segment leest de code als een getal van het account.`;

/** Het blok voor het bericht van een stap; leeg zonder feitregels (dan blijft het bericht zoals het was). */
export function feitenbladSectie(regels: readonly string[]): string {
  if (regels.length === 0) return "";
  return `${FEITENBLAD_INSTRUCTIE}\n\n${regels.join("\n")}`;
}

// ── Diagnoses en verliestabel (blok B2) ─────────────────────────────────────

export const DIAGNOSE_INSTRUCTIE = `## Diagnoses uit de data (kandidaten; kies en onderbouw)
De code heeft de data getoetst aan vaste vakregels (accounttype, meting, breuk of schommeling, seizoen, mix per campagnetype, aanbod, budget, eigen wijzigingen, verliesposten, Performance Max, structuur, overlap tussen campagnes, remarketing, uitsluitingen, orderwaarde). Elke diagnose heeft een id ({D2}), een oordeel en bewijs als feit-ids.
1. Kies welke diagnoses deze maand verklaren en onderbouw ze met hun bewijs-ids. Verwerp je er een, zeg dan waarom. Verzin geen diagnose die hier niet staat; een vermoeden zonder bewijs is een vraag, geen bevinding.
2. Deze woorden (ook in een samenstelling zoals "ROAS-crash") alleen als de breukdiagnose rood is: acuut, acute, breuk, breuken, breuklijn, ingestort, instortte, instorting, ineenstorting, ingezakt, implodeerde, implosie, kelderde, crash, crashte, rendementsbreuk, meetbreuk, trendbreuk, databreuk, trackingbreuk, conversiebreuk, waardebreuk. Anders verwijdert de code de zin. Twee uitzonderingen: over het aanbod van een campagne met een rode aanboddiagnose (noem de campagne of "het aanbod"), en "meetbreuk", "trackingbreuk", "conversiebreuk", "waardebreuk" of "databreuk" bij een rode meting, maar alleen als vraag of vermoeden ("mogelijk", "wijst op", een vraag). Een ontkenning ("geen sprake van een breuk") mag altijd.
3. "De markt" (krimpende markt, minder vraag) alleen als de mixdiagnose zegt dat de verandering breed is. Zit hij in één campagnetype, noem dan dat type.
4. Een regel bij "verboden" of "verplicht" geldt voor je hele stap. Een AANNAME is niet bevestigd: noem haar als aanname, met de vraag erbij.
5. "Niet beoordeeld" betekent: de data ontbreekt. Schrijf dan niet dat er niets aan de hand is.
6. Een prestatieoordeel (te duur, slecht, verlieslatend) over CPA, ROAS of conversies noemt ook een periode langer dan een maand (de twaalf maanden, de mediaan, jaar op jaar); maand op maand mag erbij. Anders zet de code die periode erachter.
7. Een showroom of fysieke winkel alleen als de klant hem bevestigde; als vraag mag het. Een bijzaak (optimalisatiescore, kwaliteitsscore, custom labels, uitsluitingen, ongebruikte producten) is nooit het hoofdprobleem. Eigen wijzigingen heten "wijziging", geen "ombouw" of "herstructurering".
8. Versnippering (structuur) is er alleen als meerdere campagnes onder de dertig conversies per maand zitten (de lat voor slim bieden); noem ze bij naam, met hun conversies over vijf maanden. Bij één campagne onder de lat is er niets te bundelen: geen "versnipperd" en geen samenvoegen, wel de vraag of slim bieden met dat volume haalbaar is. Samenvoegen alleen binnen hetzelfde type en dezelfde biedstrategie, pas na de meting, de feed en de doelgroepen. Remarketing heeft ook een opbouwkant (breder, dynamisch, RLSA): pauzeren is nooit de enige remarketingactie. Dezelfde zoektermen in twee campagnes is een observatie met een vraag, geen bedrag aan "kannibalisatie". Een oordeel over de CPA staat naast de gemiddelde productprijs en de afgeleide CPA-bandbreedte (afgeleid, nooit een doel van de klant; een doel van de klant gaat voor), en alleen per order als de kolom ook leads telt. Een CPA binnen die bandbreedte is nooit "te hoog". Afspraken en feiten van de klant ({KF..}) gelden: een verboden actie stel je niet voor, een uitgestelde actie alleen met "zodra". Lees de bestaande uitsluitingen (de inventaris) voordat je er een toevoegt.`;

/** Het blok met de kandidaat-diagnoses voor het bericht van een stap; leeg zonder diagnoses. */
export function diagnoseSectie(regels: readonly string[]): string {
  if (regels.length === 0) return "";
  return `${DIAGNOSE_INSTRUCTIE}\n\n${regels.join("\n")}`;
}

export const VERLIESTABEL_INSTRUCTIE = `## Verliestabel (door code berekend, de grootste meerkosten eerst)
Meerkosten = kosten min conversies maal de account-CPA. Elke campagne met minstens 10% van de kosten en een veel hogere kosten per conversie dan het account (diagnose "verliespost") krijgt een bevinding, of een zin waarom hij zo hoort te zijn. Bij leads en orders door elkaar: zeg welke soort conversies hij levert voor je hem duur noemt.`;

/** De verliestabel voor stap 1 en 13 (foutenlijst #40); leeg zonder regels. */
export function verliestabelSectie(regels: readonly string[]): string {
  if (regels.length === 0) return "";
  return `${VERLIESTABEL_INSTRUCTIE}\n\n${regels.join("\n")}`;
}

/**
 * Het blok Doelstellingen als er niets is ingesteld (foutenlijst GO7, #35, #54): het accounttype is
 * een aanname uit de data met de vraag om bevestiging, er is geen doel en dus geen "op schema", en het
 * meetprofiel is onbekend. Nooit stil "E-commerce (ROAS-gestuurd)".
 */
/**
 * Het doelenblok met het accounttype als AANNAME (GO7). Niets ingesteld en geen doel: het hele blok van
 * onbekendDoelenBlok. Anders (wel een rij in client_settings of doelen in client_targets, maar het
 * accounttype niet echt ingesteld): alleen de regel Accounttype vervangen, en de regel Meetprofiel erbij
 * als de conversieacties onbekend zijn. De rest van de ingestelde doelen blijft staan.
 */
export function doelenMetAanname(goalsSection: string, blok: string, opts: { heleBlok: boolean; meetprofielOnbekend: boolean }): string {
  if (opts.heleBlok) return blok;
  const regels = blok.split("\n").filter((r) => /^Accounttype:/.test(r) || (opts.meetprofielOnbekend && /^Meetprofiel:/.test(r)));
  return /^Accounttype: .*$/m.test(goalsSection)
    ? goalsSection.replace(/^Accounttype: .*$/m, regels.join("\n"))
    : `${goalsSection}\n${regels.join("\n")}`;
}

export function onbekendDoelenBlok(opts: { accounttypeLabel: string | null; accounttypeId: string | null; metingId: string | null }): string {
  const type = opts.accounttypeLabel
    ? `Accounttype: NIET INGESTELD. Aanname uit de data: ${opts.accounttypeLabel}${opts.accounttypeId ? ` ({${opts.accounttypeId}})` : ""}. Noem het als aanname en vraag de klant om bevestiging.`
    : "Accounttype: NIET INGESTELD en niet uit de data te bepalen. Noem het onbekend en vraag het de klant.";
  return `## Doelstellingen
${type}
Doelen: GEEN INGESTELD (onbekend). Geen "op schema" en geen "target": een getal uit de prognose is een verwachting. Beoordeel rendement tegen de eigen twaalf maanden en vraag naar het doel en de marge.
Meetprofiel: de conversieacties zijn niet ingesteld (onbekend welke primair tellen en met welke waarde)${opts.metingId ? `; wat de data over de meting zegt, staat in {${opts.metingId}}` : ""}. Vul niet zelf in wat er in de kolom Conversies zit.`;
}
