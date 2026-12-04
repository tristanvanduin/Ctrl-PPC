# Subverwerkers van Ctrl PPC

**Dit is geen juridisch document.** Het is een technische inventaris, opgesteld uit de code en
de configuratie in deze repository op 4 december 2026, als basis voor de verwerkersovereenkomst
en de subverwerkerslijst die een jurist opstelt. Wat hier "niet uit de repo te bepalen" heet, is
ook echt niet bepaald: vul het in uit de dashboards en contracten, niet uit dit bestand.

Bij elke wijziging aan de modelroutering (`lib/analysis/llm-router.ts`), de hosting of de
database hoort dit bestand opnieuw tegen de code gelegd te worden. De publieksversie staat in
`docs/juridisch/privacy-statement.md` (sectie 5) en heeft dezelfde open punten.

## Overzicht

| Subverwerker | Wat ze verwerken | Waar | Bron in de repo |
|---|---|---|---|
| Supabase | Database (accounts, bureaus, klanten, campagnedata, gegenereerde analyses, chatgesprekken, kostenregistratie van modelaanroepen), authenticatie (e-mailadressen, wachtwoord-hashes, sessies), opslag van OAuth-tokens van de advertentieplatforms in de Vault | **Niet uit de repo te bepalen.** De project-URL staat alleen in de omgevingsvariabelen (`NEXT_PUBLIC_SUPABASE_URL`), niet in de code; de regio is in het Supabase-dashboard te zien (Project Settings, General). | `.env.example`, `lib/supabase-admin.ts`, `lib/tenancy/koppelingen.ts` |
| Vercel | Hosting van de webapplicatie, uitvoeren van de API-routes (alle analyses en modelaanroepen lopen door Vercel-functies), de geplande dagsync (`vercel.json`), applicatielogs (waaronder foutmeldingen van modelaanroepen) | **Niet uit de repo te bepalen.** `vercel.json` zet geen `regions` en geen route zet `preferredRegion`; de functieregio staat dan in het Vercel-projectinstellingen (Functions, Region). | `vercel.json` |
| OpenRouter | Routeert elke modelaanroep naar een aanbieder. Krijgt de volledige prompt (systeemprompt + gebruikersbericht) en het antwoord | Niet uit de repo te bepalen; zie het contract en de privacyverklaring van OpenRouter | `lib/analysis/openrouter-client.ts` (de enige plek die OpenRouter aanroept) |
| Modelaanbieders achter OpenRouter | Genereren de analysetekst. Krijgen dezelfde prompt en geven het antwoord | Per aanbieder, zie de tabel hieronder | `lib/analysis/llm-router.ts` |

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
eenmaal per proces in de log. Zet in productie dus altijd `LLM_BASE_URL` op OpenRouter.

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
| `google/gemini-3.7-flash` | hoofdmodel licht en midden onder `safety_retention` (de standaard) | Google (Vertex) | **ja, op elk endpoint**; onder `strikt` niet gebruikt |
| `deepseek/deepseek-v4.1-flash-1017` | hoofdmodel licht en midden onder `strikt`; terugval licht en midden onder `safety_retention`; terugval zwaar onder beide | ruim veertig open endpoints (o.a. CoreWeave, DeepInfra, Fireworks, Together, Nebius, Mistral) | alleen Google Vertex; onder `strikt` met `provider.ignore` overgeslagen |
| `anthropic/claude-haiku-5.5` | terugval licht en midden onder `strikt` | Google (Vertex), Amazon Bedrock | nee |
| `anthropic/claude-sonnet-5.5` | hoofdmodel zwaar onder beide beleiden | Google (Vertex), Amazon Bedrock | nee |
| vrij te kiezen in de request-body (`model`, `judge_model`) of met `--kandidaat` | `app/api/eval/replay`, `app/api/eval/compare` en `scripts/proefbank.ts` (de proefbank, met de prompts van analyses van demo-klanten uit `eval_fixtures`) | elke aanbieder van het gekozen model die onder het beleid valt | hangt af van het model. Wie deze routes aanroept, kiest daarmee een subverwerker |

De beeldherkenning van Meta-creatives stuurt een **afbeelding van de advertentie** mee en draait
nu op niveau licht, met terugval; `META_VISION_MODEL` bestaat niet meer.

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

1. Supabase-regio en Vercel-functieregio aflezen in de dashboards en hier invullen.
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
