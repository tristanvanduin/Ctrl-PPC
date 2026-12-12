# Marketingbeweringen: wat er staat, waarom, en waar het in de code klopt

Stand: 4 december 2026. De site is Engelstalig en blijft dat; dit document is Nederlands, net als de
code. Elke bewering hieronder is nagelopen tegen de code van die dag. Uitgangspunt: Ctrl PPC heeft nog
geen live koppelingen, er kan niet worden afgerekend, en analyses en evaluaties zijn niet ingepland
(`vercel.json` plant alleen `/api/sync/cron`).

De test `lib/marketing/__marketing_eerlijk_test.ts` bewaakt de regels die mechanisch te toetsen zijn
(zie onderaan). Wordt een bewering waar, haal hem dan van de verbodenlijst en zet hier wat er
veranderd is.

## Aangepast

| Waar | Was | Nu | Reden en bron |
|---|---|---|---|
| FAQ, "How do I know if an accepted hypothesis actually worked?" | "After the measurement period, Ctrl PPC compares the baseline to the measured result" | Het evaluatiepunt is gebouwd maar staat niet aan; een aangenomen hypothese wordt vastgelegd, nog niet beoordeeld | `app/api/cron/evaluate-hypotheses/route.ts` bestaat, maar staat niet in `vercel.json` en heeft nooit een hypothese beoordeeld. Zelfde formulering als `components/marketing/why-trust.tsx` |
| FAQ, "Does Ctrl PPC change anything...?" | "Ctrl PPC then observes what changed ... and links that back" | De attributiestap is gebouwd om dat te doen en staat nog niet aan | Zelfde evaluator |
| FAQ, context-checks | "This runs on every SOP analysis" | De checks horen bij de analyse zelf; analyses draaien in de pilot op verzoek, niet gepland | `/api/cron/trigger-sops` staat niet in `vercel.json` (zie AGENTS.md, "De cron aanzetten") |
| FAQ, gedeelde data | "aggregated, anonymized benchmarks ... combined across clients, for agencies that opt in" | Ctrl PPC combineert geen data van klanten en traint er geen modellen op; voor een analyse gaan de benodigde cijfers via een routeringsdienst naar AI-aanbieders; vraag naar de subverwerkers | De benchmark bestaat niet (God View is `gebouwd: false`), botst met de verwerkersrol en mogelijk met de Google Ads API-voorwaarden. De routering loopt via OpenRouter (`lib/decision/master-synthesis.ts`, `lib/prompts/sop-prompts.ts`); een instelling voor geen-bewaring is niet geconfigureerd, dus belooft de tekst die niet |
| FAQ, "Why is Foundation free and unlimited?" | "free and unlimited", "forever", "sharpen the sector and niche benchmarks every account sees", Microsoft genoemd als gekoppeld platform | "Why is Foundation free?"; geen prijs per account; "offered on today's terms, not as a lifetime guarantee"; launch-cap van 15 blijft | `lib/marketing/foundation-cap.ts` (cap 15); er zijn geen voorwaarden die "forever" dragen. In de eerste ronde ging Microsoft hier ook uit, met als bron "Microsoft heeft geen code (`tiers.ts`)"; dat was achterhaald en is teruggedraaid, zie de rij "Microsoft Ads" hieronder |
| Prijspagina, intro | "Foundation is free, forever"; "every paid tier runs the full hypothesis loop" | "Foundation is free"; "every paid tier gets the same hypothesis engine" | De volledige loop bevat de evaluatie, die niet draait |
| Prijspagina, band | "No Limits: every plan scales with your accounts" | Pilotband: geen self-serve checkout, bedragen zijn indicatief, analyses op verzoek; plus een zin over vaste tierprijs | Er is geen betaalstroom (`ZELF_AFREKENEN_MOGELIJK = false` in `lib/marketing/tiers.ts`); SOP-dekking per tier in `lib/tenancy/sop-dekking.ts` |
| Prijspagina, JSON-LD | Een `Offer` per tier met `availability: InStock` | Geen offers zolang `ZELF_AFREKENEN_MOGELIJK` false is | "InStock" zegt tegen zoekmachines dat het nu te koop is |
| Prijspagina, metadata | "free forever ... No limit on accounts" | "Indicative pricing for agencies joining the Ctrl PPC pilot..." | Idem |
| Prijskaarten (`components/marketing/tier-grid.tsx`) | Kaal bedrag; knop "Request a demo"; "Accounts on auto-SOPs"; Enterprise "Unlimited" | Onder elk bedrag "Indicative pilot price, agreed in a call"; knop "Talk to us about a pilot" op betaalde kaarten; "Accounts covered by SOP analyses"; Enterprise "Custom" | Geen betaalstroom; analyses niet gepland; `SOP_DEKKING.enterprise = Infinity` is zelf een placeholder |
| Intelligence Store | "N modifications queued", "+€X/mo", knop "Initialize Upgrade" | "N modules selected", "~€X/mo indicative", knop "Discuss in a pilot call"; intro zegt dat prijzen indicatief zijn | Leest als een bestelling zonder dat er iets te bestellen valt |
| `tiers.ts`, Foundation | "always free"; "Unlimited accounts, channels, and users" | "free"; "No per-account fee: every account, channel, and user on one license" | `agencies.licentie` kent geen accountgrens; "altijd" en "onbeperkt" zijn niet gedragen |
| `tiers.ts`, Core | "Agency Memory: ... learnings that compound over time" | "hypotheses and sprint items kept per client and read back before each analysis" | Gemeten lessen komen uit de evaluator, die niet draait. Het teruglezen staat in `lib/memory/client-memory.ts` |
| `tiers.ts`, Core | "Code Oranje & Code Red churn protocols from day one", `gebouwd: true` | Zonder "from day one", `gebouwd: false` (toont "Coming soon") | Het commentaar zei "draait als cron (vercel.json, /api/cron/evaluate-code-rood)"; dat stond er niet. Detectie (`lib/adoptie/detecteer-code-rood.ts`) en UI zijn gebouwd, maar niets roept de detectie aan. Commentaar rechtgezet |
| `tiers.ts`, de 12 andere items op `gebouwd: false` | (ongewijzigd) | Ongewijzigd, tonen "Coming soon" met een klokje, nooit een vinkje | GA4, Slack/Teams, drie rapportageregels, Playbook Engine, Priority queue, e-commerce-koppelingen, MCP Sandbox, BI-API, dedicated servers, volledig maatwerkrapport. Bewaakt door de test |
| /vs, metadata | "Stop paying the success tax. Compare Ctrl PPC against Optmyzr, Triple Whale, and others." | Geen namen: "Flat tier pricing instead of pricing by ad spend..." | Vergelijkende reclame moet toetsbaar zijn (art. 6:194a BW) |
| /vs, acht kaarten "How the Success Tax is structured" | Optmyzr, Triple Whale, Madgicx, Skai, Revealbot, Northbeam, Adalysis, Opteo, elk met een bewering over hun prijsstructuur | Weg. De sectie verschijnt alleen voor kaarten met `bron` (https, eigen prijspagina van het platform) en `gecontroleerdOp` van hooguit 180 dagen oud, en toont beide op de kaart | In de code stond geen enkele bron-URL; de laatste controle (12 augustus 2026, "live websearch") was niet na te gaan en bijna vier maanden oud. Revealbot is mogelijk onder een andere naam verder gegaan. `toonbareVoorbeelden` in `lib/marketing/comparison.ts` |
| /vs, intro | "A familiar pattern across ... tools"; "free forever on Foundation" | "Some ... tools price by ad spend or GMV"; "free on Foundation" | Voorzichtiger, en "forever" weg |
| /vs, tabel | "The Success Tax"; "Zero manual handoffs for diagnosis, prioritization, or attribution"; "What worked is remembered" | "Spend-Based Pricing"; attributie "built but not switched on yet"; "Every hypothesis and its status is kept per client..."; prijzen indicatief | Evaluator draait niet; geen genoemde partij, wel een voorwaardelijke formulering ("Where a tool prices by ad spend...") |
| /vs, band | "No Limits, same as every tier" | "Flat pricing on every tier ... Indicative during the pilot" | SOP-dekking per tier |
| God View (`lib/marketing/modules.ts`, homepage-blok, how-it-works laag 3) | "Anonymized market data across all agencies", "pooled across every agency on the platform" | "Planned", alleen met opt-in van elk bureau, een verwerkingsgrondslag die het toestaat en binnen de API-voorwaarden; anders niet in deze vorm | Ctrl PPC is verwerker namens het bureau; data van het ene bureau in een product voor een ander vraagt een eigen grondslag en mogelijk past het niet binnen de Google Ads API Terms. Bleef al `gebouwd: false` |
| How it works, intro en laag 1 | "confirms what actually happened"; "Free and unlimited per agency" | Vastgelegd voor de volgende beslissing, controle achteraf gebouwd maar niet aan; "Free, with no fee per account" | Evaluator; verbodenlijst |
| How it works, stadium 05 en 06 (`lib/marketing/loop.ts`) en homepage-tijdlijn (`execution-node.tsx`) | "Change history ... confirms what happened"; "Every outcome is recorded" | "is built to confirm", met "Built, but not switched on yet"; "Every hypothesis stays on record" | Evaluator |
| Homepage, hero en metadata | "closes the learning loop by remembering what worked after you act on it"; "with no account limit" | "keeps it on record for the next decision"; "with no fee per account" | Evaluator |
| Homepage, vergelijkingsblok | "Real-time charts ... free forever on every tier above it too" | "Daily-synced charts ... free, and included in every tier above it" | De sync draait dagelijks (`vercel.json`; sinds 11 december 2026 per account tussen 01:00 en 03:00 in zijn eigen tijdzone, daarvoor 08:15 UTC en tot 8 december 2026 05:00 UTC), niet real-time |
| Kanalen: Foundation-kaart (`tiers.ts`), kanalenbalk (`components/marketing/trust-banner.tsx`), how-it-works laag 1, ROI-calculator, FAQ (drie antwoorden), `loop.ts` stadium 01 en 04, homepage-tijdlijn | Microsoft als "coming soon" / "in development" / "Bing (coming soon)", of helemaal niet genoemd; Google, Meta en LinkedIn zonder voorbehoud | Alle vier, uit een lijst (`ADVERTENTIEKANALEN` in `lib/marketing/tiers.ts`); Meta, LinkedIn en Microsoft met "built, not yet tested on a live account" (kaart, how-it-works, ROI) of "Not yet tested live" (kanalenbalk). Gekozen: Microsoft gelijk behandelen met Meta en LinkedIn, en alle drie expliciet als gebouwd maar niet live getest | De Microsoft-code bestaat: `lib/microsoft/` (sync, api, transform, analysis-data), `microsoft_ads` in `lib/tenancy/oauth-providers.ts`, `app/api/sync/microsoft`, de Microsoft-ronde in de dagelijkse sync (`KANAAL_RUNS` in `lib/sync/kanaal-runs.ts`, `app/api/sync/cron/route.ts`), `lib/analysis/adapters/microsoft-ads.ts`, `lib/decision/channel-provider.ts` ("sinds migratie 106 een echt kanaal"). Het commentaar in `tiers.ts` van 16 augustus ("nul code") was van voor die code en is rechtgezet. Live-status: `lib/microsoft/sync.ts`, `lib/meta/sync.ts` en `lib/linkedin/sync.ts` zeggen zelf LIVE-ONGETEST; Google niet (`lib/api/google-ads.ts` noemt de kernaanroepen "bewezen") |
| `loop.ts` stadium 01 | "alongside GA4 where it is connected" | Weg | GA4 is `gebouwd: false` (`tiers.ts`: de data-access-laag geeft voor elk echt account "absent") |
| How it works, laag 2 en de zin eronder | "Layer 2 - Auto-SOP ... and learns from what happened"; "accounts you put on Auto-SOP" | "Layer 2 - SOP analyses": analyse op verzoek in de pilot, planning en controle achteraf gebouwd maar niet aan; "accounts covered by SOP analyses" | `/api/cron/trigger-sops` en `/api/cron/evaluate-hypotheses` staan niet in `vercel.json` |
| How it works, metadata | "evaluation against real change history, and learning that closes the loop" | "a record kept for the next decision. Evaluation against the change history is built, not switched on yet" | Evaluator |
| ROI-calculator en homepage "Replaces" (`lib/marketing/roi-pakket.ts`) | "Continuous anomaly detection", "x4/mo -- catches problems...", "x2/mo"; "Automatic coverage depends on your tier" | "Anomaly detection"; "x4/mo once scheduling is switched on, on request until then"; idem x2; "SOP coverage depends on your tier ... analyses run on request during the pilot" | Analyses zijn niet ingepland (`vercel.json`; AGENTS.md "De cron aanzetten"). De minuten blijven: ze schatten het handwerk dat de cyclus vervangt, niet wat vandaag draait |
| Foundation-rapportageregel (`tiers.ts`, `gebouwd: true`) | "No automatic SOP analyses - upgrade to Core" | "No SOP analyses - upgrade to Core when you want the why" | De ontkenning suggereerde dat Core ze wel automatisch krijgt |
| Beslisring (`components/marketing/decision-loop-ring.tsx`) | "Runs continuously" met een pulserende groene stip | "Each decision feeds the next", stip zonder puls | Niets aan de loop draait vanzelf; wat klopt is dat hypotheses per klant worden teruggelezen (`lib/memory/client-memory.ts`) |
| Homepage-tijdlijn (`components/marketing/execution-node.tsx`) | 01 "Automatic detection"; 04 "Observed, not automated: we see what actually changed"; 06 "The outcome is remembered" | 01 "Detection per channel" met Microsoft; 04 "You make the change in the platform. We never execute it."; 06 "Every hypothesis stays on record" | Het vergelijken met de wijzigingshistorie is de evaluator |
| /vs, render | Bij de build gerenderd; de grens van 180 dagen in `toonbareVoorbeelden` werd alleen dan beoordeeld | `export const revalidate = 86400` | Een kaart zou anders na 180 dagen blijven staan tot de volgende deploy. Route segment config uit het vorige cachemodel (`node_modules/next/dist/docs/01-app/02-guides/caching-without-cache-components.md`); `cacheComponents` staat niet aan |
| Commentaar `app/(marketing)/vs/page.tsx`, `lib/marketing/comparison.ts` | Verwees naar "the full, individually-verified list" van acht concurrenten en naar prijsstructuren als "verifiable" | Lijst leeg, alleen met bron en datum, zie `toonbareVoorbeelden` | Achterhaald commentaar |
| Blog "agency-memory-overleeft-een-personeelswissel" (gepubliceerd) | Sprak over "its measured outcome" als iets dat bestaat | Extra zin onder "What this does not do yet": de gemeten uitkomst komt uit de evaluatiestap, die nog niet aanstaat | Evaluator |

## Laten staan, met reden

| Bewering | Waarom laten staan | Bron |
|---|---|---|
| "Ctrl PPC ... never executes anything itself in Google Ads, Meta, LinkedIn, or Microsoft Ads" | De leeslaag heeft geen schrijfaanroep naar een advertentieplatform. Let wel: de Meta-OAuth vraagt `ads_management` en de Microsoft-OAuth `msads.manage` (allebei met schrijfrecht) terwijl het product alleen leest; dat hoort in het spoor van de koppelingen, niet hier | `lib/api/meta-oauth.ts`, `lib/tenancy/oauth-providers.ts` |
| Row Level Security per bureau | Staat in de database, niet alleen in de app | migraties, `lib/auth/roles.ts` |
| Google Ads zonder voorbehoud | `lib/api/google-ads.ts` noemt de kernaanroepen "bewezen"; alleen losse rapporten zijn daar live-ongetest. Er zijn vandaag geen live klantkoppelingen; dat zegt de pilotband op /pricing. Niet zelf tegen een echt account nagegaan | `lib/api/google-ads.ts` |
| De Meta-OAuth op Graph v21 | Staat niet op de site; `lib/meta/api-version.ts` noemt v24 als oudste werkende, dus een echte Meta-koppeling faalt waarschijnlijk tot dat is rechtgezet. Hoort in het spoor van de Meta-koppeling; het voorbehoud "not yet tested on a live account" dekt het op de site | `lib/api/meta-oauth.ts:7`, `lib/tenancy/oauth-providers.ts:73` |
| Context-checks in de analyse (seizoen, business events, budget, tracking) | De bewering "on every analysis" is weg; dat een analyse deze context meeneemt is niet volledig nagelopen tegen de prompts | `lib/analysis/`, `lib/prompts/sop-prompts.ts` |
| Foundation-cap van 15 licenties | Klopt met de code | `lib/marketing/foundation-cap.ts` |
| "+5 free Second Opinions" op betaalde kaarten | Gebouwd als databasetrigger bij de overgang naar een betaalde tier; of migratie 074 in productie is toegepast, is hier niet nagegaan | `lib/analysis/second-opinion-trial.ts`, migratie 074 |
| Whitelabel, Second Opinion, Volume Compute als gebouwd | Code bestaat; Volume Compute heeft geen vaste prijs ("Configure" leidt naar /demo) | `lib/marketing/modules.ts` |
| Ongepubliceerde blogposts (God View, dashboard-illusie) | `published: false`, niet zichtbaar; de God View-post noemt benchmarks "across agencies" en moet hetzelfde voorbehoud krijgen voor hij live gaat | `lib/marketing/blog-posts.ts` |
| Bedragen (749 / 1.249 / 1.999 / 2.999, modules) | Blijven als indicatie, zo gelabeld | `lib/marketing/tiers.ts`, `lib/marketing/modules.ts` |

## Wat de test bewaakt

`lib/marketing/__marketing_eerlijk_test.ts`:

0. De kanalen op de site (`ADVERTENTIEKANALEN`) zijn precies Google plus de sleutels van `KANAAL_RUNS`;
   een kanaal waarvan `lib/<kanaal>/sync.ts` LIVE-ONGETEST zegt, draagt het voorbehoud, en de
   Foundation-kaart toont de kanaalregel.
1. Wat `gebouwd: false` is, toont nooit als beschikbaar: geen vinkje en altijd "Coming soon" bij
   tierfeatures (los en in de echte grid), modulekaarten (`ModuleCard`), bundels met een niet-gebouwde
   module (`BundleCard`), rijen van /vs (`KillShotRowBlock`) en de kanalenbalk (`TrustBanner`, met
   "Not yet tested live" voor gebouwd-maar-ongetest). God View begint in omschrijving en detail met
   "Planned".
2. Zolang `ZELF_AFREKENEN_MOGELIJK` false is: bij elk bedrag de indicatieregel, op elke betaalde kaart
   de pilotknop.
3. Code Red staat niet op gebouwd zolang `/api/cron/evaluate-code-rood` niet in `vercel.json` staat;
   zolang `/api/cron/trigger-sops` er niet in staat, noemt elk ROI-item met een cadans die als bedoelde
   planning; zolang `/api/cron/evaluate-hypotheses` er niet in staat, zegt een gepubliceerde blogpost
   over een "measured outcome" dat de evaluatie niet aanstaat.
4. Verboden in de zichtbare tekst van `app/(marketing)`, `components/marketing` en `lib/marketing`:
   "forever", "unlimited", "no limits", "no account limit", "across clients", "across all/every
   agencies", "pooled across", "compares the baseline", "confirms what happened", "every outcome is
   recorded", "remembering what worked", "learns from what happened", "outcome is remembered", "we
   see what changed", "automatic detection", "runs on every SOP analysis", "Auto-SOP", "runs
   continuously", "continuous anomaly", "automatic SOP", "Bing", Microsoft met "coming soon" of "in
   development", `schema.org/InStock`, "Initialize Upgrade", en de namen van de acht concurrenten
   buiten `lib/marketing/comparison.ts`. Commentaar telt niet; dat haalt de TypeScript-compiler weg
   (`transpileModule` met `removeComments`), zodat " // " of "/*" binnen een string de tekst niet meer
   verbergt.
5. `toonbareVoorbeelden` toont een concurrentkaart alleen met https-bron en een controle van hooguit
   180 dagen oud, en /vs heeft `revalidate` van hooguit een dag.

Elke regel is nagelopen met mutanten: elk gewijzigd bestand terug op 5f48d31 laat de test falen, net
als het weghalen van elk label en het terugzetten van elke zin.

Wordt iets hiervan waar (de evaluator ingepland, een checkout gebouwd, een concurrent opnieuw
nagekeken met bron), pas dan de lijst aan, met een regel in de tabel hierboven.
