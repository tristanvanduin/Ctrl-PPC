# Subverwerkers van Ctrl PPC

**Dit is geen juridisch document.** Het is een technische inventaris, opgesteld uit de code en
de configuratie in deze repository op 4 december 2026, als basis voor de verwerkersovereenkomst
en de subverwerkerslijst die een jurist opstelt. Wat hier "niet uit de repo te bepalen" heet, is
ook echt niet bepaald: vul het in uit de dashboards en contracten, niet uit dit bestand.

Bij elke wijziging aan de modelroutering (`lib/analysis/llm-router.ts`), de hosting of de
database hoort dit bestand opnieuw tegen de code gelegd te worden. De publieksversie staat in
`docs/juridisch/privacy-statement.md` en `privacy-statement.en.md` (paragraaf 6, NL en EN); de open punten staan in
`OPEN_VRAGEN` (`lib/juridisch/documenten.ts`) en `docs/juridische-paginas.md`.

## Overzicht

| Subverwerker | Wat ze verwerken | Waar | Bron in de repo |
|---|---|---|---|
| Supabase | Database (accounts, bureaus, klanten, campagnedata, gegenereerde analyses, chatgesprekken, kostenregistratie van modelaanroepen), authenticatie (e-mailadressen, wachtwoord-hashes, sessies), opslag van OAuth-tokens van de advertentieplatforms in de Vault | EU, AWS eu-west-1 (Ierland), vastgesteld op het serveradres op 8 december 2026. Bron blijft het Supabase-dashboard (Project Settings, General). Staat ook als `SUPABASE_REGIO` in `lib/juridisch/bedrijfsgegevens.ts` (sectie 5 van het privacystatement op /privacy). | `.env.example`, `lib/supabase-admin.ts`, `lib/tenancy/koppelingen.ts` |
| Vercel | Hosting van de webapplicatie, uitvoeren van de API-routes (alle analyses en modelaanroepen lopen door Vercel-functies), de geplande dagsync (`vercel.json`), applicatielogs (waaronder foutmeldingen van modelaanroepen) | Functies in Dublin (dub1), ingesteld in het Vercel-dashboard sinds 8 december 2026 (eigenaar); niet in `vercel.json` (geen `regions`, geen `preferredRegion`). Het edge-netwerk levert wereldwijd uit. Staat als `PRIVACY.vercelRegio` in `lib/juridisch/bedrijfsgegevens.ts`. | `vercel.json` |
| OpenRouter | Routeert elke modelaanroep naar een aanbieder. Krijgt de volledige prompt (systeemprompt + gebruikersbericht) en het antwoord | Niet uit de repo te bepalen; zie het contract en de privacyverklaring van OpenRouter | `lib/analysis/openrouter-client.ts` (de enige plek die OpenRouter aanroept) |
| Modelaanbieders achter OpenRouter | Genereren de analysetekst. Krijgen dezelfde prompt en geven het antwoord | Per aanbieder, zie de tabel hieronder | `lib/analysis/llm-router.ts` |
| GitHub | Maakt en bewaart de nachtelijke back-ups (pg_dump van de database, versleuteld als Actions-artifact, 35 dagen) en draait de maandelijkse herstelproef. De dump en het ontsleutelen gebeuren op runners van GitHub; de private sleutel staat als repo-secret `GPG_PRIVATE_KEY`. De gegevens zijn dus tijdens het maken en de herstelproef voor GitHub verwerkbaar, niet alleen versleuteld opgeslagen | VS | `.github/workflows/backup.yml`, `scripts/backup/` |
| TypeSafe (beslismodel, alleen achter een instelling) | Een getypt oordeel per zoekterm, over een concepttekst, of (indelingvoorstel, `INDELING_AI=aan`, alleen demo-klanten) een sjabloonkeuze; krijgt de zoekterm met cijfers en de context van de adverteerder, of bij het indelingvoorstel een profiel van categorieën en ja/nee-signalen zonder cijfers en zonder namen | Waarschijnlijk VS (TypeSafe AI, Inc.); niet in de EU-regio van OpenRouter; verwerkingslocatie niet gedocumenteerd | `lib/analysis/model-registratie.ts` (`BESLIS_REGISTRATIE`), `lib/analysis/openrouter-client.ts` (`callBeslissing`), `lib/indeling/ai-voorstel.ts` |

Wat er in een prompt staat: campagne-, advertentiegroep-, zoekterm- en productnamen met hun
cijfers, doelen en instellingen van de klant, de klantnaam, en bij de Meta-creatives-analyse een
afbeelding van de advertentie. Vóór verzending haalt `lib/security/sanitize-llm-payload.ts`
geheimen en e-mailadressen eruit. Andere persoonsgegevens worden NIET gemaskeerd: zoektermen
kunnen namen, adressen of telefoonnummers bevatten die een eindgebruiker intypte.

Geen subverwerker, wel een gegevensstroom: Google Ads, Meta, LinkedIn en Microsoft Advertising
zijn de bron van de campagnedata. Ctrl PPC leest daar met de autorisatie van het bureau; zie
`docs/juridisch/privacy-statement.md` voor hoe dat daar beschreven staat.

In `package.json` staat `@anthropic-ai/sdk`, maar geen bestand in `app/`, `lib/`, `components/` of
`scripts/` importeert het. Er is dus geen directe verbinding met een modelaanbieder buiten
OpenRouter, met één uitzondering: zonder `LLM_BASE_URL` valt de client terug op de directe
OpenAI-compatibele endpoint van Google (`generativelanguage.googleapis.com`). Op die route geldt
het privacybeleid hieronder NIET (dat veld bestaat alleen bij OpenRouter); de client meldt dat
eenmaal per proces in de log. Dat kan alleen lokaal: op Vercel (`VERCEL` of `VERCEL_ENV` gezet) weigert
`callOpenRouter` sinds 8 december 2026 elke aanroep die niet naar OpenRouter gaat (`directeTerugvalGeweigerd`,
een `LLMConfigFout` vóór de fetch). Zonder `LLM_BASE_URL` falen de analyses daar dus dicht; zet hem in
productie altijd op OpenRouter.

## Het privacybeleid op elke modelaanroep

Elke aanroep naar OpenRouter draagt `provider: { data_collection: "deny", zdr: true }`
(`lib/analysis/llm-privacy.ts`, bewaakt door `lib/analysis/__llm_privacy_test.ts`). Volgens de
documentatie van OpenRouter (gelezen 4 december 2026):

- https://openrouter.ai/docs/features/provider-routing: `data_collection: "deny"` gebruikt
  alleen aanbieders die geen gebruikersdata verzamelen; `zdr: true` routeert alleen naar
  Zero Data Retention-endpoints.
- https://openrouter.ai/docs/features/zdr: ZDR betekent dat prompts en antwoorden na verwerking
  niet routinematig bewaard worden. Caching in het geheugen geldt niet als bewaren.

**Wat dit niet afdwingt.** `zdr: true` per aanroep laat ook **Safety Retention**-endpoints toe,
zolang de accountinstelling dat toestaat; voor self-serve accounts is dat de standaard. Onder
Safety Retention mag de aanbieder prompts en antwoorden bewaren om misbruik te voorkomen (niet om
te trainen), ook zonder dat een verzoek gemarkeerd is. Google eist sinds 18 oktober 2026 Safety
Retention voor Google-modellen via Vertex. Uitsluiten kan alleen in de privacyinstellingen van het
OpenRouter-account of een guardrail ("ZDR only"), niet per aanroep.

**CSAM-screening.** Volgens dezelfde ZDR-pagina screent OpenRouter vanaf 27 oktober 2026 alle
inferentieverzoeken, ook ZDR-verkeer, tijdens de verwerking op CSAM. Inhoud die als mogelijke CSAM
gemarkeerd wordt, kan bewaard worden voor menselijke beoordeling, melding en bewaring waar de wet
dat eist; volgens de pagina staat dat geen algemene bewaring of training toe. Ook onder "ZDR only"
is bewaring dus niet in alle gevallen uitgesloten.

## Modelaanbieders per model (stand 4 december 2026)

Bron: https://openrouter.ai/api/v1/endpoints/zdr, de lijst van endpoints die onder `zdr: true`
in aanmerking komen, met per endpoint het veld `safety_retention`. Deze lijst verandert; draai
hem opnieuw voordat dit in een contract komt.

Sinds 4 december 2026 staan de modellen op één plek: `lib/analysis/model-registratie.ts`, per
niveau (licht, midden, zwaar) een hoofdmodel en een terugval bij een andere aanbieder, per
databeleid (`LLM_DATABELEID`). Het beheerscherm (Gebruikersbeheer, "Kosten AI-verbruik") toont de
actieve keuze. Stand bij het invoeren:

| Model | Waar (niveau, beleid) | Aanbieders onder ZDR | Safety Retention |
|---|---|---|---|
| `google/gemini-3.7-flash` | hoofdmodel licht en midden onder `safety_retention` (de standaard); ook de blokkenstap van het indelingvoorstel, alleen met `INDELING_AI_BLOKKEN=aan` | Google (Vertex) | **ja, op elk endpoint**; onder `strikt` niet gebruikt |
| `deepseek/deepseek-v4.1-flash-1017` | hoofdmodel licht en midden onder `strikt`; terugval licht en midden onder `safety_retention`; terugval zwaar onder beide | ruim veertig open endpoints (o.a. CoreWeave, DeepInfra, Fireworks, Together, Nebius, Mistral) | alleen Google Vertex; onder `strikt` met `provider.ignore` overgeslagen |
| `anthropic/claude-haiku-5.5` | terugval licht en midden onder `strikt` | Google (Vertex), Amazon Bedrock | nee |
| `anthropic/claude-sonnet-5.5` | hoofdmodel zwaar onder beide beleiden | Google (Vertex), Amazon Bedrock | nee |
| `typesafe/jev-1.14` (TypeSafe Jev 1.14, een beslismodel) | niveau `beslissen` onder beide beleiden (`BESLIS_REGISTRATIE`); draait ALLEEN met `ZOEKTERMEN_BESLISSER=beslismodel` (zoektermclassificatie) of `LLM_CASCADE=aan` (controle in de cascade) of `INDELING_AI=aan` (sjabloonkeuze voor een dashboardindeling, alleen demo-klanten), en op de proefbank. Standaard nergens. | TypeSafe (TypeSafe AI, Inc.), endpoint `typesafe/zdr` | nee (`safety_retention: false`); het andere endpoint `typesafe` staat niet in de ZDR-lijst en valt onder `zdr: true` af |
| vrij te kiezen in de request-body (`model`, `judge_model`) of met `--kandidaat` | `app/api/eval/replay`, `app/api/eval/compare` en `scripts/proefbank.ts` (de proefbank, met de prompts van analyses van demo-klanten uit `eval_fixtures`) | elke aanbieder van het gekozen model die onder het beleid valt | hangt af van het model. Wie deze routes aanroept, kiest daarmee een subverwerker |

De beeldherkenning van Meta-creatives stuurt een **afbeelding van de advertentie** mee en draait
nu op niveau licht, met terugval; `META_VISION_MODEL` bestaat niet meer.

### Het beslismodel (TypeSafe Jev), stand 4 december 2026

Wat er bekend is, en wat niet:

- **Wat het krijgt.** Bij de zoektermclassificatie per zoekterm: de term met campagne, adgroep,
  klikken, kosten, conversies en waarde, plus het contextblok van de route (bedrijfscontext,
  campagnestructuur, keywords, advertentieteksten en URL's, producten). Bij de cascade: de invoer
  van de stap en de tekst die het goedkope model schreef. Bij het indelingvoorstel (fase 8 van de
  dashboard-indelingen): alleen de kenmerken uit `AiKenmerken` (bedrijfsmodel, niche uit de vaste lijst,
  ja/nee-signalen, de kanalen met uitgaven, beurs ja/nee). Geen bedragen, geen namen van klant, campagne
  of beurs, geen ids; `lib/indeling/__indeling_ai_test.ts` legt dat vast. Dat profiel kan buiten de EU
  verwerkt worden (zie hieronder), en de blokkenstap (`INDELING_AI_BLOKKEN=aan`) gaat naar het
  licht-model onder het standaardbeleid `safety_retention`. Aanvaardbaar omdat er geen cijfers, namen of
  ids in zitten; geen nieuwe aanbieder (gecontroleerd 7 december 2026: beide staan al in deze lijst). Geheimen en e-mailadressen worden er
  eerst uitgehaald (`saneerState` in `lib/analysis/openrouter-client.ts`), net als bij de prompts.
- **Hoe.** Via OpenRouter (`POST /api/alpha/decisions`, de Decisions API, "alpha"), met hetzelfde
  privacybeleid in de body (`zdr: true`, `data_collection: "deny"`). OpenRouter noemt één aanbieder,
  TypeSafe, met twee endpoints: `typesafe` en `typesafe/zdr`; alleen het tweede staat in
  https://openrouter.ai/api/v1/endpoints/zdr, met `safety_retention: false`.
- **Wie.** TypeSafe AI, Inc. (zo genoemd in de Data Processing Agreement op
  https://typesafe.ai/legal/data-processing). De rechtsvorm wijst op de VS; **de vestigingsstaat en
  de verwerkingslocatie staan niet in de documentatie die ik las** (DPA, https://docs.typesafe.ai/legal,
  https://docs.typesafe.ai/models). Volgens de DPA: doorgifte op basis van de EU-SCC's (module 2 en 3),
  toepasselijk recht Ierland, bewaring "as long as necessary taking into account the purpose";
  subverwerkers van TypeSafe op https://trust.typesafe.ai/subprocessors (niet gelezen). TypeSafe
  zegt niet op klantverzoeken te trainen (docs.typesafe.ai/models, "Data handling") en biedt ZDR
  rechtstreeks alleen aan enterprise-klanten; via OpenRouter is het ZDR-endpoint de route.
- **Geen EU in-region routing.** Het model is niet via de EU-regio van OpenRouter beschikbaar (zo
  aangeleverd door de eigenaar; niet zelf nagekeken in de documentatie van die regio). Reken erop
  dat de aanroep buiten de EU verwerkt wordt.
- **Wat het niet teruggeeft.** Geen tekst: alleen een gekozen label met kansen en een zekerheid.
- Pas na de proefbank en een besluit van de eigenaar mag een van de instellingen aan; dan hoort
  TypeSafe als subverwerker in de verwerkersovereenkomst. Een van de instellingen aanzetten vraagt eerst
  een update van paragraaf 6 van /privacy en /privacy/en; TypeSafe staat daar nu niet in.

### Wat er met de routering gebeurt

- **Weigering op het privacybeleid.** De client herkent die (`isGeenPrivacyAanbieder`), probeert
  niet opnieuw, en geeft een melding die het model noemt. **Hoe die weigering eruitziet, is niet
  geverifieerd.** De foutenpagina (https://openrouter.ai/docs/api-reference/errors) noemt bij 503
  "There is no available model provider that meets your routing requirements" en geen getypeerde
  fout voor databeleid; de herkenning neemt daarom een 503 met die tekst en een 404 met een
  verwijzing naar het databeleid. Een kale "No endpoints found for <model>" telt NIET: dat is ook
  de 404 voor een onbekend of verdwenen model. De keten schuift dan door naar de terugval en logt
  elke overstap (`[llm-router] ...: <model> faalde, over op <model>`).
- **`strikt` en "ZDR only".** Onder `LLM_DATABELEID=strikt` staan alleen modellen met een endpoint
  zonder Safety Retention in de registratie. Per aanroep kan Safety Retention niet volledig worden
  uitgesloten (`zdr: true` laat het toe zolang het account dat toestaat); zet bij `strikt` dus ook
  "ZDR only" in de OpenRouter-privacyinstellingen. Onder `safety_retention` met een account op
  "ZDR only" valt het Google-model weg en neemt de terugval het over; zit er in de keten een andere
  fout naast de privacyweigering (tegoed op, rate limit, timeout), dan bepaalt die het type en het
  begin van de melding.
- `require_parameters` staat bewust uit: de ZDR-endpoints van `gemini-3.7-flash` en de Claude-modellen
  noemen `temperature` niet, en elke aanroep stuurt die mee.
- Prijzen: wat een aanroep kost, komt uit de OpenRouter-respons (`usage.cost`) en staat per aanroep
  in `llm_usage`, met de aanbieder die bediende. De prijzen in de registratie zijn alleen een
  schatting vooraf voor het uitgavenplafond.

## Open punten voor de eigenaar en de jurist

1. ~~Supabase-regio en Vercel-functieregio aflezen in de dashboards en hier invullen.~~ Gedaan op 8 december
   2026: Supabase EU (eu-west-1, Ierland), Vercel-functies Dublin (dub1).
2. Kiezen: strikte ZDR (`LLM_DATABELEID=strikt` plus "ZDR only" in de OpenRouter-privacyinstellingen;
   de registratie heeft daarvoor al modellen met een endpoint zonder Safety Retention), of Safety
   Retention toestaan (de huidige standaard) en dat zo in de verwerkersovereenkomst zetten.
3. In de OpenRouter-instellingen nagaan dat prompt-logging bij OpenRouter zelf uit staat; dat is
   een accountinstelling en niet vanuit de code te zien.
4. Met OpenRouter en, waar nodig, de aanbieders een verwerkersovereenkomst en een
   doorgiftemechanisme (SCC's) regelen; per aanbieder de vestigingsplaats en de
   verwerkingslocatie van het gebruikte endpoint vastleggen.
5. Beslissen of zoektermen (mogelijke persoonsgegevens van eindgebruikers) zonder verdere
   maskering naar een model mogen.
6. De weigering op het privacybeleid eenmalig verifiëren met een echte sleutel (zie "Wat er met de
   routering gebeurt"): statuscode en tekst noteren. De foutenpagina noemt bij 403 ook "guardrail
   block"; staat het account op een guardrail met "ZDR only", dan kan de weigering ook een 403
   zijn, en die wordt nu als `permission` gemeld, niet als privacyweigering.
7. Beslissen wie `app/api/eval/replay` en `app/api/eval/compare` mag aanroepen: het model komt
   uit de request-body, dus de aanroeper kiest daar de subverwerker.
