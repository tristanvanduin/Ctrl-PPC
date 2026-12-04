// De 5-tier ladder voor de pricing-storefront.
//
// "EVERYTHING IN [VORIGE TIER]" VERWIJDERD UIT DE FEATURELIJSTEN (12 augustus 2026): stond eerst
// als eerste regel op Core t/m Enterprise, herhaald in elke featurelijst -- vijf keer dezelfde
// overervingszin. Op vraag van de eigenaar ("zonde om 1 van de 3 [kern]punten aan overig te
// besteden") vervangen door EEN zin op de prijspagina zelf (app/(marketing)/pricing/page.tsx) die
// het systemisch dekt: elke tier bevat alles van de tier eronder, dat hoeft niet per kaart herhaald.
// De ladder is nog steeds cumulatief in de werkelijkheid (elke hogere licentie in
// lib/chat/toegang.ts's RANG erft alles van de lagere) -- dit is alleen een copy-verplaatsing,
// geen inhoudelijke wijziging.
//
// PRIJZEN EN FEATURELIJST: door de gebruiker aangeleverd op 11 augustus 2026 als het definitieve
// uitgangspunt (niet langer een placeholder zoals de eerdere versie van dit bestand). Charm-
// pricing gekozen uit de aangeboden paren (749/750, 1249/1250, 1999/2000, 2999/3000): telkens het
// bedrag net onder de ronde honderdtal, de gangbare SaaS-conventie.
//
// GEBOUWD VERSUS ROADMAP: elke feature draagt `gebouwd`. Ongeveer de helft van de aangeleverde
// featurelijst bestaat nog niet in de code -- nagemeten op 11 augustus 2026, zie de PR-discussie.
// Gebouwd (bevestigd in de codebase): geen accountgrens per licentie (agencies.licentie
// kent geen cap), Cross-Account Portfolio-view (components/terminal/agency-god-view.tsx), de
// creditgrootboek-infrastructuur zelf (migratie 070, controleerSaldo/verbruikCredit blokkeren
// echt -- alleen de PRIJS per analyse staat nog leeg, dat is een prijsbeslissing, geen
// ontbrekende feature). Niet gebouwd: de volledige rapportage-aanpasbaarheid vanaf Growth
// (koppen/body bewerken, verbergen, 3 master-templates, grafiekopties -- alleen de kale,
// niet-aanpasbare rapportage van Core bestaat al), Custom Playbook Engine + AI SOP Extractor,
// Priority Queue, Business Intelligence Connect (Shopify/WooCommerce/CRM/WordPress), MCP
// Sandbox, en alles onder Enterprise (BI/webhook-exports, dedicated servers, custom SLA's). De
// pagina toont niet-gebouwde items met een "Coming soon"-label in plaats van ze te verzwijgen of
// als feit te presenteren -- zie de PR-discussie voor de drie opties die zijn afgewogen.
//
// GA4 GECORRIGEERD (16 augustus 2026, na een sessie die tegen de live database en de officiele
// API-documentatie onderzocht wat er echt staat -- zie docs/MASTERPLAN.md sectie 5.6). GA4 stond op
// gebouwd: true op grond van "de code bestaat" (lib/ga4/), niet op grond van "een klant krijgt hier
// vandaag echte data uit" -- precies het onderscheid dat sectie 7 van het masterplan als regel
// stelt. Live geverifieerd: GA4's data-access-laag geeft altijd "absent" terug voor een echt
// account (geen API-aanroep bestaat, en client_settings.ga4_config bestaat niet eens in productie).
//
// MICROSOFT ADS (16 augustus 2026 op false gezet, 4 december 2026 rechtgezet). Op 16 augustus had
// Microsoft nul code ("geen synctabel en geen rij in de database"). Dat is achterhaald: sinds
// november staan er lib/microsoft/ (sync, api, transform, analysis-data), de OAuth-provider
// microsoft_ads in lib/tenancy/oauth-providers.ts, app/api/sync/microsoft, een Microsoft-ronde in
// de dagelijkse sync-cron (KANAAL_RUNS in lib/sync/kanaal-runs.ts), de analyse-adapter
// (lib/analysis/adapters/microsoft-ads.ts) en migratie 106. Daarmee is Microsoft even ver als Meta
// en LinkedIn: gebouwd, maar de HTTP-laag heeft nooit tegen een echt account gedraaid
// (lib/microsoft/sync.ts: "HTTP LIVE-ONGETEST -- zelfde grens als lib/meta/sync.ts"). De site toonde
// Meta en LinkedIn als gebouwd en Microsoft als "coming soon": hij ontkende iets dat even ver
// gebouwd was als wat hij wel toonde. Nu staan de kanalen op EEN plek (ADVERTENTIEKANALEN
// hieronder) en dragen Meta, LinkedIn en Microsoft hetzelfde voorbehoud "not yet tested on a live
// account". lib/marketing/__marketing_eerlijk_test.ts houdt die lijst gelijk aan de kanalen met
// een sync (Google plus KANAAL_RUNS).
//
// BI-API/WEBHOOK-EXPORTS: BLIJFT BEWUST BUITEN ELKE STANDAARD FEATURELIJST (16 augustus 2026,
// herbevestigd na herhaalde instructie van de eigenaar). Niet "nog te bouwen voor een tier" --
// een expliciete productbeslissing om dit NOOIT als standaard inclusie te voeren, alleen op
// aanvraag en alleen als het genoeg oplevert. Zie ook sectie 11 van het masterplan
// ("wat we niet bouwen"). Dit blijft daarom op de Enterprise-regel staan als "available on
// request... not a standard inclusion" en mag niet stilzwijgend terugkomen als een
// standaard-tier-feature in een latere wijziging.
//
// CODE ORANJE/CODE RED (12 augustus 2026, rechtgezet 4 december 2026): stond hier als "draait als
// cron (vercel.json, /api/cron/evaluate-code-rood)". Dat klopte niet: vercel.json plant alleen
// /api/sync/cron. De detectie (lib/adoptie/detecteer-code-rood.ts), de route en de UI-sequentie
// (migratie 073) zijn gebouwd en getest (lib/adoptie/__code_rood_test.ts), maar niets roept de
// detectie aan, dus krijgt een klant vandaag geen enkele Code Oranje of Code Red. Volgens de regel
// van sectie 7 van het masterplan ("een klant krijgt dit vandaag") is dat gebouwd: false, tot de
// cron in vercel.json staat. lib/marketing/__marketing_eerlijk_test.ts leest vercel.json en houdt
// die twee aan elkaar vast.
//
// "UNLIMITED" EN "ALWAYS FREE" WEG (4 december 2026): "Unlimited accounts, channels, and users" en
// "always free" zijn beloftes voor altijd en zonder grens, terwijl Foundation een launch-cap heeft
// (foundation-cap.ts) en er nog geen voorwaarden bestaan die "altijd" dragen. Wat wel klopt, staat
// er nu: geen prijs per account (agencies.licentie kent geen accountgrens).
//
// AGENCY MEMORY (4 december 2026): "learnings that compound over time" veronderstelt gemeten
// uitkomsten, en die komen uit /api/cron/evaluate-hypotheses, dat niet gepland is en nog nooit een
// hypothese heeft beoordeeld. Wat draait: hypotheses en sprintitems per klant, teruggelezen voor de
// volgende analyse (lib/memory/client-memory.ts).
//
// SOP-DEKKING (accounts met automatische SOP's) komt uit lib/tenancy/sop-dekking.ts en is HIER
// niet gewijzigd: die getallen (20/50/100/200) zijn een eerdere, apart gegeven indicatie en
// stonden niet in deze prijsopgave.
//
// FOUNDATION (12 augustus 2026): zesde kaart, licentie "basis" -- bestond al als gratis rang-0
// tier in het toegangssysteem, stond op /pricing tot nu toe alleen als een losse zin onder de
// tier-grid. Naam "Foundation" komt uit de positioneringsstrategie (Strategie_v3.pdf); "basis"
// blijft de interne licentie-sleutel, geen migratie nodig.
//
// SECOND OPINION-WELKOMSTCADEAU (12 augustus 2026, vier correcties): de 5 gratis trialruns
// (migratie 074, lib/analysis/second-opinion-trial.ts) stonden eerst alleen in de backend en de
// dashboard-teller, niet op deze prijspagina. Eerste poging: een featureregel op Core. Twee
// problemen daarmee, allebei van de eigenaar: (1) de database-trigger vuurt bij ELKE overgang
// basis -> een betaalde tier, niet alleen naar Core specifiek -- een regel alleen op Core was dus
// feitelijk onvolledig voor wie direct naar Growth of hoger upgradet. (2) "alleen een check valt
// niet op" -- begraven tussen vier andere checkmarks deed het niet als upsell-argument. Tweede
// poging: een los coupon-blok naast de tier-grid. Derde correctie (eigenaar): "een coupon blokje
// dat vast geniet lijkt op de tier kaart, zodat je ziet dat het echt extra is, een bonus" -- nu een
// gedraaide, gestippelde tag die op elke betaalde kaart zelf overlapt (TierCard in
// app/(marketing)/pricing/page.tsx), niet los ernaast.
//
// VIERDE CORRECTIE, DE REIKWIJDTE: dit is GEEN structurele "upgrade van Foundation ontgrendelt
// het cadeau"-regel bedoeld als permanente tier-eigenschap. Het doel (eigenaar): tier aantrekkelijker
// maken tijdens de launch, en de kracht van Second Opinion laten proeven zodat de losse module
// (250/mnd) later daadwerkelijk wordt afgenomen -- een acquisitiemiddel, geen tier-feature. Beperking
// naar de eerste X afnemers of de eerste X weken is overwogen maar NIET gebouwd: "dit moet nog
// bedacht worden." Voor nu, met opzet: iedereen die een betaald abonnement neemt krijgt het, zonder
// aantal- of tijdslimiet (zo staat de trigger in migratie 074 er ook al) -- kan later beperkt worden,
// kan ook gewoon standaard blijven staan voor alle nieuwe gebruikers. Nog geen van beide besloten;
// dit is niet half afgebouwd, het is bewust nog open.
// CRM UIT PROFESSIONAL, BI OP AANVRAAG BIJ ENTERPRISE (12 augustus 2026): Professional noemde
// "Business Intelligence Connect: Shopify, WooCommerce, CRM, WordPress" als roadmapfeature -- dat
// botste met de eerdere, expliciete "geen CRM/ERP-koppeling, hier wil ik echt wegblijven" (n.a.v.
// het Funnel.io-reverse-engineering-document). CRM eruit, de drie e-commerce-integraties (Shopify/
// WooCommerce/WordPress) blijven staan, dat was nooit het bezwaar. Enterprise's BI-API/webhook-
// exportregel was een standaard-inbegrepen belofte op een tier die toch al "Custom" prijst --
// herschreven naar op-aanvraag/bij voldoende volume, in lijn met hoe de rest van Enterprise werkt.

import type { Licentie } from "@/lib/chat/toegang";
import type { ProviderFamilie } from "@/lib/tenancy/oauth-providers";
import { SOP_DEKKING } from "@/lib/tenancy/sop-dekking";
import { opsommingEngels } from "@/lib/util/tekst";

export interface TierFeature {
  tekst: string;
  /** true = vandaag echt in het product; false = roadmap, toont een "Coming soon"-label. */
  gebouwd: boolean;
}

export interface TierDefinitie {
  licentie: Licentie;
  naam: string;
  focus: string;
  vanafPerMaand: number | null; // null = "Custom", geen bedrag te tonen
  creditsPerMaand: number;
  features: TierFeature[];
  rapportage: TierFeature;
}

// Losgetrokken (17 augustus 2026) zodat lib/marketing/blog-posts.ts's e-commerce-artikel dezelfde
// bron leest als deze pricing-regel -- een blogpost die "coming soon" noemt via een hardgecodeerde
// zin kan stilzwijgend achterhalen raken zodra de integratie klaar is; deze vlag kan dat niet, want
// er is nog maar één plek die "gebouwd" voor Shopify/WooCommerce beslist.
export const ECOMMERCE_KOPPELING_GEBOUWD = false;

// Kan een bureau vandaag zelf een tier afnemen en betalen? Nee: er is geen betaalstroom in de
// codebase (geen checkout; agencies.licentie wordt met de hand gezet, zie foundation-cap.ts).
// Zolang dit false is, tonen de prijskaarten en de Intelligence Store hun bedragen als indicatie
// voor een pilot en leidt elke knop naar een gesprek, niet naar iets dat op een aankoop lijkt. Zet
// dit pas op true als er echt afgerekend kan worden; lib/marketing/__marketing_eerlijk_test.ts
// kijkt naar de weergave.
export const ZELF_AFREKENEN_MOGELIJK = false;

export interface AdvertentieKanaal {
  familie: ProviderFamilie;
  naam: string;
  /** true = de sync is gebouwd, maar heeft nooit tegen een echt gekoppeld account gedraaid. */
  nogNietLiveGetest: boolean;
}

// De advertentiekanalen die Ctrl PPC synct, met hun eerlijke status. Een plek voor de prijspagina,
// de kanalenbalk (trust-banner.tsx), how-it-works en de ROI-calculator, zodat er niet weer een
// pagina "coming soon" zegt over wat een andere als gebouwd toont.
//
// Google: de Google Ads-aanroepen zijn tegen echte accounts beproefd (lib/api/google-ads.ts noemt
// de GAQL-kernen "bewezen"; alleen enkele losse rapporten zijn daar nog live-ongetest). Meta,
// LinkedIn en Microsoft: LIVE-ONGETEST volgens hun eigen sync.ts en lib/marketing/foundation-cap.ts.
export const ADVERTENTIEKANALEN: readonly AdvertentieKanaal[] = [
  { familie: "google", naam: "Google Ads", nogNietLiveGetest: false },
  { familie: "meta", naam: "Meta Ads", nogNietLiveGetest: true },
  { familie: "linkedin", naam: "LinkedIn Ads", nogNietLiveGetest: true },
  { familie: "microsoft", naam: "Microsoft Ads", nogNietLiveGetest: true },
];

/** De kanaalregel op de Foundation-kaart: alle kanalen, met het voorbehoud voor wie het geldt. */
export function kanaalRegel(kanalen: readonly AdvertentieKanaal[] = ADVERTENTIEKANALEN): string {
  const alle = opsommingEngels(kanalen.map((k) => k.naam));
  const ongetest = kanalen.filter((k) => k.nogNietLiveGetest).map((k) => k.naam.replace(/ Ads$/, ""));
  if (ongetest.length === 0) return alle;
  return `${alle} (${opsommingEngels(ongetest)}: built, not yet tested on a live account)`;
}

export const TIERS: readonly TierDefinitie[] = [
  {
    // "basis" bestond al als rang-0 licentie (lib/chat/toegang.ts, SOP_DEKKING.basis = 0) --
    // gratis, geen cap op accounts/kanalen/gebruikers per licentie, alleen nooit een SOP-analyse
    // ("automatic" is weg uit de regel: analyses zijn niet ingepland, en "No automatic SOP analyses"
    // suggereerde dat Core ze wel automatisch krijgt). Wel een cap op het aantal Foundation-licenties tijdens de launch (foundation-cap.ts).
    // Stond tot 12 augustus 2026 alleen als losse zin onder de tier-grid, niet als kaart.
    licentie: "basis",
    naam: "Foundation",
    focus: "Connect your accounts. See what happened, free.",
    vanafPerMaand: 0,
    creditsPerMaand: 0,
    features: [
      { tekst: kanaalRegel(), gebouwd: true },
      { tekst: "No per-account fee: every account, channel, and user on one license", gebouwd: true },
      { tekst: "Dashboarding, forecasting, and KPI monitoring", gebouwd: true },
    ],
    rapportage: { tekst: "No SOP analyses - upgrade to Core when you want the why", gebouwd: true },
  },
  {
    licentie: "core",
    naam: "Core",
    focus: "The data engine and operational foundation.",
    vanafPerMaand: 749,
    creditsPerMaand: 10_000,
    features: [
      { tekst: "GA4 integration", gebouwd: false },
      { tekst: "Agency Memory: hypotheses and sprint items kept per client and read back before each analysis", gebouwd: true },
      { tekst: "Code Oranje & Code Red churn protocols", gebouwd: false },
    ],
    rapportage: { tekst: "Standard report templates, not yet customizable", gebouwd: true },
  },
  {
    licentie: "growth",
    naam: "Growth",
    focus: "Portfolio overview and light narrative control.",
    vanafPerMaand: 1_249,
    creditsPerMaand: 25_000,
    features: [
      { tekst: "Cross-account portfolio view", gebouwd: true },
      { tekst: "External alerts to Slack or Teams", gebouwd: false },
    ],
    rapportage: { tekst: "Editable headers and body text on standard templates", gebouwd: false },
  },
  {
    licentie: "scale",
    naam: "Scale",
    focus: "Visual control, IP, and priority.",
    vanafPerMaand: 1_999,
    creditsPerMaand: 50_000,
    features: [
      { tekst: "Custom Playbook Engine, including the AI SOP Extractor", gebouwd: false },
      { tekst: "Priority queue on our servers", gebouwd: false },
    ],
    rapportage: {
      tekst: "3 master templates (Minimal, Executive, Data-Heavy) plus hiding specific slides or data blocks from the client",
      gebouwd: false,
    },
  },
  {
    licentie: "professional",
    naam: "Professional",
    focus: "E-commerce dominance and enterprise tech.",
    vanafPerMaand: 2_999,
    creditsPerMaand: 100_000,
    features: [
      { tekst: "Business Intelligence Connect: Shopify, WooCommerce, WordPress", gebouwd: ECOMMERCE_KOPPELING_GEBOUWD },
      { tekst: "MCP Sandbox: bring your own AI into a secured debate with ours", gebouwd: false },
    ],
    rapportage: { tekst: "Swap and personalize individual charts within the 3 master templates", gebouwd: false },
  },
  {
    licentie: "enterprise",
    naam: "Enterprise",
    focus: "Custom-built for mega-agencies.",
    vanafPerMaand: null,
    creditsPerMaand: 500_000,
    features: [
      { tekst: "Full BI API and webhook exports - available on request for qualifying volume, not a standard inclusion", gebouwd: false },
      { tekst: "Dedicated servers, white-glove onboarding, custom security SLAs", gebouwd: false },
    ],
    rapportage: { tekst: "Fully custom reporting", gebouwd: false },
  },
];

export function sopDekkingVoor(licentie: Licentie): number {
  return SOP_DEKKING[licentie];
}
