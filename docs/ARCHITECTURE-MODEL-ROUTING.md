# Architectuur: AI-modelroutering en kostenbeheersing

Eerste versie 15 augustus 2026 (masterplan Fase 3, de overstap naar OpenRouter). Herschreven op
4 december 2026 bij de **modelregistratie**: één plek met de modellen, per niveau en per databeleid,
in plaats van twee routeringssystemen met elk hun eigen modellen. Dit document beschrijft wat er
staat. Welk model op dit moment op welk niveau draait, staat in de code
(`lib/analysis/model-registratie.ts`) en op het beheerscherm (Gebruikersbeheer, "Kosten
AI-verbruik"), niet hier: een tweede lijst raakt achter.

## 1. Kernprincipes

- **OpenRouter is de gateway voor elke LLM-aanroep.** `LLM_BASE_URL` staat op
  `https://openrouter.ai/api/v1`. Eén factuur, één plek voor de terugval, geen verspreide
  providersleutels. Elke aanroep gaat door `callOpenRouter` (`lib/analysis/openrouter-client.ts`) en
  draagt het privacybeleid (`provider.zdr: true`, `data_collection: "deny"`,
  `lib/analysis/llm-privacy.ts`).
- **Een aanroeper kiest een niveau, nooit een model.** `callNiveau("licht" | "midden" | "zwaar", …)`
  in `lib/analysis/llm-router.ts`. De router haalt hoofdmodel en terugval uit de registratie.
  `lib/analysis/__model_registratie_test.ts` faalt als er buiten de registratie een model-id of
  modelnaam met versie in de code staat, als iets anders dan de router `callOpenRouter` aanroept, of
  als een omgevingsvariabele een model kiest.
- **De LLM rekent niet.** Deterministische wiskunde, budgetbewaking, schemavalidatie en
  databasecontroles blijven SQL en TypeScript (`EXECUTION_PLAN.md` sectie 1.6).
- **Lokale anonimisering vóór dispatch: nog niet gebouwd.** `lib/security/sanitize-llm-payload.ts`
  maskeert secrets en e-mailadressen bij elke call; volledige PII-anonimisering van klant- en
  campagnenamen raakt de opbouw van vrijwel elke prompt en is een aparte stap.

## 2. De registratie

`lib/analysis/model-registratie.ts` heeft per **databeleid** per **niveau**:

- een **hoofdmodel** en een **terugval bij een andere aanbieder** (valt de ene aanbieder weg, dan
  neemt een andere het over);
- de **redeneerinstelling**: een inspanning (`reasoning.effort`, ook `none`) of een vast denkbudget
  (`reasoning.max_tokens`);
- de **standaard maxTokens** voor het zichtbare antwoord;
- welke aanbieder OpenRouter voor dat model moet **overslaan** (`provider.ignore`);
- een **schattingsprijs** in dollar per miljoen tokens, alleen voor het uitgavenplafond vooraf.

### 2.1 De niveaus

| Niveau | Waarvoor | Stappen |
|---|---|---|
| `licht` | korte classificatie, kleine JSON | zoektermbatches, beeldherkenning Meta-creatives, de rooktest van de action-queue |
| `midden` | tabellen lezen, signaleren, gestructureerde JSON | landingspagina-audit, maandanalyse Google stap 1-12 en checkpoints (met repair), maandanalyse Meta/LinkedIn/Microsoft (stappen, repair, consolidatie), weekly stap 1-2 en biweekly stap 1-3, de extractie van bevindingen en aanbevelingen, master-synthese, meta-briefing, chat |
| `zwaar` | synthese, meerstaps redeneren, klantgerichte tekst | weekly stap 3 (weekoverzicht), biweekly stap 4 (eindconclusie), maand Google stap 13 (hypotheses en sprintplan), cross-channel (vol en lite), portfolio, klantrapport (hoofdsecties, per kanaal, per land), budgetallocatie, biedstrategie, quality score, impressieaandeel, RSA-inzichten, periode-evaluatie |

De indeling volgt de klasse die elke stap vóór de registratie had: wat op het snelle standaardmodel
draaide is `midden`, wat op een duur model draaide is `zwaar`, het goedkope model is `licht`.

De proefbank (`/api/eval/replay`, `/api/eval/compare`) is de enige uitzondering: die draait met
`callProefModel` precies het model dat in het verzoek staat, zonder terugval, want een terugval
zou model A stil model B maken. Daar wordt een kandidaat gescoord **voordat** hij in de registratie
komt, en wel **in de configuratie waarin de registratie hem zou draaien**: geef `niveau` mee (en
eventueel `databeleid`), dan neemt `proefInstelling` (`llm-router.ts`) de redeneerinstelling, de
overgeslagen aanbieders en de redeneerruimte bovenop `maxTokens` over. Staat de kandidaat nog niet op
dat niveau, dan is `redeneren` (`{ "effort": "high" }` of `{ "budget": 6000 }`) verplicht; onder
`strikt` slaat hij dan standaard `google-vertex` over (geef `negeer` om dat te veranderen). Zonder
niveau draait het model op zijn eigen standaard en zegt het antwoord dat de score niets over een
wissel zegt. Elke proefaanroep, ook de beoordelaar, gaat in `llm_usage` met `sop_type = 'eval'` en
het bedrag van OpenRouter, en de scorekaart rekent met datzelfde bedrag: zo is het proefbudget op
werkelijke bedragen te volgen (`select sum(cost_eur) from llm_usage where sop_type = 'eval'`).

### 2.2 Het databeleid: `LLM_DATABELEID`

OpenRouter kent drie gegevensniveaus: ZDR, **Safety Retention** (de aanbieder mag bewaren om
misbruik te bestrijden, niet om te trainen) en bewaren-en-trainen. `zdr: true` sluit het laatste
uit, niet het middelste. Sinds 18 oktober 2026 eist Google safety retention voor zijn modellen op
Vertex; die hebben dus geen strikt ZDR-endpoint meer.

| `LLM_DATABELEID` | Betekenis |
|---|---|
| `safety_retention` (standaard zolang leeg) | ook modellen waarvan het endpoint safety retention heeft. Alleen het hoofdmodel van het middenniveau bleef daarmee bij het invoeren van de registratie hetzelfde; zie sectie 5 voor wat er wél wisselde. |
| `strikt` | alleen modellen met een strikt ZDR-endpoint; bij een model dat óók een safety-retention-endpoint heeft, slaat `provider.ignore` die aanbieder over. |
| iets anders | wordt `strikt` (met één waarschuwing in de log): een typefout is nooit ruimer dan bedoeld. |

**Per aanroep is safety retention niet volledig uit te sluiten.** De OpenRouter-documentatie
(zdr.md, "Allowing or excluding Safety Retention"): `zdr: true` laat safety-retention-endpoints toe
zolang het account dat toestaat. Zet bij `strikt` dus óók de privacyinstelling **"ZDR only"** in het
OpenRouter-account (of een guardrail met `allow_safety_retention_google` en
`allow_safety_retention_other` op false). Onder "ZDR only" weigert OpenRouter een model zonder
strikt endpoint; de keten meldt dat hardop (`geen_privacy_aanbieder`, `llm-privacy.ts`).

### 2.3 maxTokens en redeneren

`maxTokens` van een aanroeper is het budget voor het **zichtbare** antwoord. De router telt de
redeneerruimte van het gekozen model erbij op. Vroeger moest de aanroeper het denkbudget zelf
aftrekken; wie dat vergat (2048 tegen een budget van 6000) kreeg een fout die stil naar het
reservemodel viel, en zo draaiden periode-evaluatie en de kanaal- en landsecties van het
klantrapport maandenlang op het reservemodel. Een configuratiefout (`LLMConfigFout`) valt nu nooit
meer terug op het reservemodel: hij gaat door naar de aanroeper.

## 3. Kostenregistratie

- **Werkelijke kosten.** OpenRouter meldt in elke respons `usage.cost` (credits = dollar; volgens
  https://openrouter.ai/docs/use-cases/usage-accounting altijd meegeleverd, `usage.include` is
  verouderd en heeft geen effect). De client leest dat (`kostenUsd`) en vraagt met de header
  `X-OpenRouter-Metadata: enabled` welke aanbieder bediende (`aanbieder`).
- **Ook mislukte pogingen.** Een afgekapt (`finish_reason: length`), leeg of onleesbaar antwoord
  wordt afgerekend en daarna opnieuw geprobeerd, en een mislukt hoofdmodel is afgerekend voordat de
  terugval draait. `callOpenRouter` telt `usage.cost` en de tokens van elke poging met usage op;
  `loopKeten` in de router telt het verbruik van een mislukt hoofdmodel (het hangt aan de fout,
  `verbruikVanFout`) bij de respons van de terugval op. `kostenUsd` is dus wat er gefactureerd is;
  `verlorenKostenUsd` zegt welk deel naar mislukte pogingen ging. Faalt de hele keten, dan hangt het
  opgetelde verbruik aan de fout, maar komt het **niet** in `llm_usage` (geen aanroeper schrijft een
  rij voor een mislukte aanroep).
- **llm_usage.** `recordUsage` (`lib/analysis/o2-targets-cost.ts`) schrijft per aanroep model,
  aanbieder, niveau, databeleid, stap, klant/bureau, tokens, duur en de werkelijke kosten
  (`cost_eur`, en exact in `cost_usd`), met `kosten_bron` = `openrouter`. Alleen als de respons geen
  bedrag meldt (de directe Gemini-route buiten OpenRouter) is `cost_eur` een schatting en staat er
  `schatting`. `usageUitRespons(response)` geeft alle velden in één keer door.
- **Migratie 113** (`scripts/migrations/113_llm_usage_werkelijke_kosten.sql`, gedraaid 6 december 2026) voegt
  `niveau`, `databeleid`, `aanbieder`, `duur_ms`, `kosten_bron`, `cost_usd` en
  `agencies.llm_maandbudget_eur` toe, en verbreedt `cost_eur` van `numeric(10,4)` naar
  `numeric(12,6)`. Zonder de migratie schrijft `recordUsage` de rij zonder die kolommen (één keer
  gemeld), met de werkelijke kosten in `cost_eur`, dat de database dan op vier decimalen afrondt:
  een lichte aanroep van een fractie van een cent wordt daar 0. Het plafond en het beheer tellen
  daarom `cost_usd` waar die gevuld is (`bedragEurVanRij`), en lezen zonder 113 alleen `cost_eur`.
  Weigert een check een waarde (een niveau buiten licht/midden/zwaar), dan schrijft `recordUsage`
  die ene rij zonder de 113-kolommen, met het bedrag, in plaats van hem te verliezen.
- **Welke bedragen afgerekend zijn.** Alleen een rij met `kosten_bron = 'openrouter'`. Een rij met
  `schatting` of ZONDER `kosten_bron` telt in het beheer als geschat: dat zijn alle rijen van vóór de
  registratie (de oude prijstabel rekende het middenmodel tegen de halve prijs) en alle rijen
  van vóór migratie 113 (6 december 2026).
- **Waar gelogd wordt.** Elke `runStep` (weekly, biweekly, maand, extractie), chat, zoektermen,
  de zes deep-dives, landing-audit, en sinds de registratie ook klantrapport, cross-channel (vol en
  lite), portfolio, master-synthese (met repairs), meta-briefing en meta-creatives. Wat niet in
  llm_usage komt, valt buiten het plafond.
- **De prijstabel is een schatting vooraf.** `MODEL_PRICES` wordt uit de registratie afgeleid en
  dient alleen het uitgavenplafond (`uitgavenplafond.ts`: `schatNiveauKosten`, `schatSopRunKosten`,
  het duurste van hoofd en terugval) en de terugval zonder `usage.cost`. Het plafond zelf telt de
  geboekte bedragen (`cost_usd` waar gevuld, anders `cost_eur`), dus de werkelijke kosten,
  inclusief mislukte pogingen.
- **Beheer.** Gebruikersbeheer toont "Kosten AI-verbruik" (`/api/admin/llm-kosten`,
  `lib/analysis/llm-kosten-overzicht.ts`): per bureau en per niveau en stap de kosten van deze en
  vorige kalendermaand (UTC), het geschatte deel per maand apart, en een budgetsignaal per bureau uit
  `agencies.llm_maandbudget_eur` (leeg = geen signaal; 80% = bijna). Een signaal, geen blokkade:
  blokkeren doet `LLM_MAAND_PLAFOND_EUR`.

## 4. Een model wisselen

1. **Eerst de proefbank** (`scripts/proefbank.ts`, kern in `lib/eval/proefbank.ts`). Leg een run
   van een demo-klant vast (`capture_fixtures` op weekly, biweekly, monthly of de
   cross-channel-synthese; het script doet dat met `--vastleggen`, kost geld) en speel de set af
   tegen de kandidaten per niveau, naast het huidige hoofdmodel. De aanroep is die van productie
   (schema, maxTokens, temperatuur, redeneren, overgeslagen aanbieders), de controles zijn die van
   productie, en het rapport legt de kandidaat langs de slagingsregels. Zie "Modellen kiezen" in
   AGENTS.md. `/api/eval/replay` blijft voor één model tegen één set; met een fixture van versie 2
   gebruikt hij ook het schema en maxTokens van productie. Een kandidaat die niet slaagt, gaat
   niet de registratie in.
2. **Controleer de endpoints** voor het beleid waaronder hij moet draaien:
   `GET https://openrouter.ai/api/v1/endpoints/zdr` (publiek). Onder `strikt` moet er een endpoint
   met `safety_retention: false` zijn met `response_format`/`structured_outputs`; heeft hij daarnaast
   een safety-retention-endpoint, zet die aanbieder in `negeer`. Kijk in
   `GET https://openrouter.ai/api/v1/models` welke redeneerinspanningen hij kent
   (`reasoning.supported_efforts`; verplicht redeneren kan niet op `none`).
3. **Wijzig één regel** in `lib/analysis/model-registratie.ts`: model, aanbieder, redeneren,
   eventueel `negeer`, en de schattingsprijs. Draai `scripts/gates.sh code`.
4. **Kijk de eerste weken naar de kosten per niveau** op het beheerscherm en naar het
   slagingspercentage (`scripts/gates.sh analyses`).

## 5. Wat hier bewust niet is gebeurd

- **Geen proefrun.** De registratie is ingevuld volgens het modelonderzoek van 4 december 2026; de
  kandidaten zijn nog niet op de proefbank gescoord. Tot dat gebeurd is, blijft het standaardbeleid
  `safety_retention`. Daarmee draait **alleen het hoofdmodel van het middenniveau** op hetzelfde
  model als vóór de registratie. Wat bij de invoering wél wisselde, zonder proefbank:
  - de stappen die op het oude redeneermodel van een andere aanbieder draaiden (maand Google stap 13,
    cross-channel vol en lite, portfolio) draaien nu op het zware hoofdmodel;
  - de narrative-stappen (weekly 3, biweekly 4), de zes deep-dives en het klantrapport gingen van
    de vorige versie van het zware model naar de nieuwe;
  - periode-evaluatie en de kanaal- en landsecties van het klantrapport draaiden door de
    denkbudgetfout stil op het reservemodel en draaien nu echt op zwaar: duurder per aanroep;
  - zoektermbatches en de rooktest van de action-queue gingen van een verdwenen goedkoop model naar
    het lichte hoofdmodel; de landingspagina-audit bleef op hetzelfde model, nu op midden;
  - elke terugval is nu een model bij een andere aanbieder.

  De model-id's per wissel staan in de kop van `lib/analysis/model-registratie.ts` ("WISSELS BIJ
  INVOERING"). Neem ze bewust mee in de proef (budget 25 euro).
- **Geen volledige PII-anonimisering.** Zie sectie 1.
- **Geen creditprijzen ingevuld.** `CREDIT_COSTS` in `credit-costs.ts` staat bewust leeg (een
  prijsbeslissing voor de eigenaar).
- **Geen batch.** OpenRouter-batch kost de helft maar bewaart 30 dagen en kan dus niet onder ZDR.
