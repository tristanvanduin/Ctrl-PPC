// Hygiënecontrole: houdt tegen wat vandaag met de hand is opgeruimd.
//
// Deze sessie leverde drie dingen op die geen van alle door tsc, de tests of de build werden
// gezien, en die alle drie stilzwijgend teruggroeien zodra niemand kijkt:
//
//   1. Zeven kopieën van `median` in drie smaken, en vijf van `safeDiv` in drie gedragingen.
//      Het samenvoegen bracht twee echte fouten aan het licht (een MAD die twee keer te groot
//      was, en een deling die Infinity teruggaf). Niets hield tegen dat er een achtste bij kwam.
//   2. Modules die door niets worden geïmporteerd. Er lagen er elf, samen 1.473 regels, waarvan
//      924 aan ongebruikte UI-steiger.
//   3. Een letterlijke NUL-byte in lib/analysis/asset-breakdown.ts, waardoor elk tekstgereedschap
//      dat bestand als binair zag en grep het stilzwijgend oversloeg — inclusief de zoekopdracht
//      waarmee ik de median-kopieën inventariseerde. Die zevende vond ik pas bij toeval.
//
// Draaien: node scripts/check-hygiene.mjs

import { readdirSync, statSync, readFileSync } from "node:fs";
import { join, basename, dirname, normalize, relative } from "node:path";

const WORTELS = ["app", "lib", "components", "scripts"];

// ── Gedeelde hulpjes: één huis per begrip ──────────────────────────────────
//
// Deze namen horen op precies één plek te staan. Wie ze elders opnieuw definieert, maakt een
// tweede waarheid — en dat is geen stijlkwestie: de vorige keer verschilden de antwoorden.
const GEDEELD = {
  median: "lib/util/stats.ts",
  medianAbsoluteDeviation: "lib/util/stats.ts",
  safeDiv: "lib/util/math.ts",
  // ROAS werd op acht plekken los opgemaakt, in drie schrijfwijzen: "1.56", "1.56x" en "1,52×".
  // De eerste twee zijn in het Nederlands fout — de punt is hier het duizendtalteken — en in de
  // kaartenrij bovenaan stond "ROAS 1.56" naast "€ 91.890", waar diezelfde punt het andere
  // betekende. Eén huis, zodat de volgende plek hem niet opnieuw verzint.
  formatRoas: "lib/forecast-format.ts",
  // Bedragen in de valuta van de klant (8 december 2026): het euroteken stond hard op tientallen
  // plekken, en een Amerikaans account kreeg zo € bij elk bedrag in de analyse, de audit en de PDF.
  // Eén huis voor de opmaak en voor het omzetten van een euroteken, zodat de volgende plek niet
  // opnieuw "EUR" aanneemt.
  formatBedrag: "lib/format/bedrag.ts",
  zetBedragtekensOm: "lib/format/bedrag.ts",
  // Er stonden twee sparklines, en ze verschilden op het enige punt dat telt: de basislijn. De ene
  // schaalde vanaf nul, de andere vanaf het laagste punt — dezelfde reeks is in de eerste een
  // rechte streep en in de tweede een steile klim. Nu één component waarin de aanroeper de
  // basislijn benoemt, zodat de vraag "vanaf nul of niet" per grootheid beantwoord wordt en niet
  // per toevallig gekozen kopie.
  Sparkline: "components/ui/sparkline.tsx",
  // Hetzelfde cijfer stond op zes plekken in vijf maten: text-figure, text-2xl, text-xl en twee
  // keer text-lg. Wie doorklikte van het overzicht naar een kanaal zag dezelfde soort getallen
  // ineens kleiner, zonder dat er iets aan hun belang veranderd was.
  Kerncijfer: "components/ui/kerncijfer.tsx",
  // De Nederlandse opsomming ("a, b en c") stond op drie plekken los uitgeschreven: bij de
  // kanaalnamen, in de maandanalyse en in de PMax-assetdekking. Nog geen fout — maar het is
  // exact het patroon waarmee median en safeDiv aan drie verschillende gedragingen kwamen, en
  // de vierde kopie is degene die het nét anders doet.
  opsomming: "lib/util/tekst.ts",
  // De Poisson-kans stond al in lib/signals/toeval.ts (weekdagen); de beslisbomen (10 december 2026) toetsen er het
  // telalarm (verduidelijking 9) en de toevalsvragen (vraag 5 en 20) mee. Eén huis, zodat geen tweede kopie het anders afrondt.
  poissonKansHoogstens: "lib/signals/toeval.ts",
  // Welke rij van ads_campaign_metadata nog ingeschakeld is (17 december 2026): de regel van zes uur stond twee keer, in
  // de Second Opinion en in de maandanalyse, met twee markeringen voor hetzelfde begrip. Eén huis voor de regel.
  verseMetadata: "lib/sync/campagne-metadata-stand.ts",
  // Een fout in een antwoord (17 december 2026): de maandanalyse gaf de ruwe OpenRouter-tekst met guardrail-id en
  // dashboardlink door. Eén huis voor de herkenning, de korte regel en het antwoord, zodat geen route er een eigen
  // variant van maakt die net iets anders doorlaat (lib/google-db/__geen_ruwe_fout_test.ts).
  herkenFout: "lib/google-db/rustige-fout.ts",
  korteTechnischeRegel: "lib/google-db/rustige-fout.ts",
  rustigFoutLichaam: "lib/google-db/rustige-fout.ts",
  rustigFoutAntwoord: "lib/google-db/rustige-fout-server.ts",
  // Beslisbomen pakket 2 (eigenaar, vraag 5 en 15): één bewijslat ("kost geld, levert niets op") en één definitie van
  // onbenut budget. De vier oude latten (0,5x, 1,5x, 2x de CPA en 50 euro) waren precies vier kopieën van één begrip.
  bewijsZonderOpbrengst: "lib/signals/toeval.ts",
  isOnbenut: "lib/analysis/maand-v3/budgetlat.ts",
  // De Engelse variant voor de marketingsite ("a, b, and c"), met dezelfde reden.
  opsommingEngels: "lib/util/tekst.ts",
  // De metrieknaam werd op drie plekken onbewerkt getoond -- in de sprinttabel stond letterlijk
  // `one_click_leads` in de kolom Metrics. Eén vertaaltabel, en die laat onbekende waarden door,
  // want het model schrijft er ook hele zinnen in.
  metriekLabel: "lib/util/tekst.ts",
  // "Welke klanten zijn er, en van welk bureau" werd op vier plekken beantwoord uit één globaal
  // JSON-blob (app_settings.api_clients) dat geen agency_id kent -- met twee letterlijk
  // identieke kopieën van getCustomerId erin. Eén huis, en dat huis leest uit accounts. Sinds de
  // klantenlijst per bureau (8 december 2026) ook de browserkant: de regel wie welke klant ziet staat
  // op één plek, en de browser bewaart de lijst in één winkel.
  klantVanId: "lib/tenancy/klanten.ts",
  externAccountId: "lib/tenancy/klanten.ts",
  synckandidaten: "lib/tenancy/klanten.ts",
  klantenlijstVoor: "lib/tenancy/klanten.ts",
  magKlantInLijst: "lib/tenancy/klanten.ts",
  laadKlanten: "lib/clients.ts",
  useKlanten: "lib/clients.ts",
  // Het bureau bij een klant. Zat als losse opzoeking in de chat-route en moest bij de
  // kostenregistratie opnieuw; een derde kopie zou een derde cache-strategie krijgen.
  bureauVanKlant: "lib/analysis/o2-targets-cost.ts",
  // De Google Ads-credentials stonden TWAALF keer los opgebouwd, allemaal uit dezelfde vijf
  // omgevingsvariabelen. Twaalf plekken die bij een tweede bureau omgezet moeten worden, met
  // twaalf kansen om er een te vergeten -- en een vergeten plek betekent dat bureau B met de
  // sleutels van bureau A praat.
  credentialsUitOmgeving: "lib/tenancy/credentials.ts",
  credentialsVoorBureau: "lib/tenancy/credentials.ts",
  credentialsVoorKlant: "lib/tenancy/credentials.ts",
  // De bureaugrens voor Google (8 december 2026): één plek, anders leest een vergeten kopie weer
  // via het token en de MCC van het platform.
  googleToegangVoorBureau: "lib/tenancy/credentials.ts",
  googleToegangVoorKlant: "lib/tenancy/credentials.ts",
  googleToegangAntwoord: "lib/tenancy/credentials.ts",
  trekGoogleTokenIn: "lib/api/google-oauth.ts",
  ontkoppelEnTrekIn: "lib/tenancy/koppelingen.ts",
  providerAangeboden: "lib/tenancy/oauth-providers.ts",
  // De OAuth-koppeling en het geheim erachter. Eén deur naar de vault.
  leesKoppeling: "lib/tenancy/koppelingen.ts",
  bewaarKoppeling: "lib/tenancy/koppelingen.ts",
  zetKoppelingExternId: "lib/tenancy/koppelingen.ts",
  leesRefreshToken: "lib/tenancy/koppelingen.ts",
  beoordeelVerval: "lib/tenancy/koppelingen.ts",
  // De keuzelijst stond hardgecodeerd in de JSX van client-settings.tsx. De aggregatie kan dan
  // niet weten welke waarden geldig zijn, en dan verschijnt er vroeg of laat een niche in de data
  // die nergens in een menu staat -- of andersom.
  normaliseerNiche: "lib/benchmark/segment.ts",
  uitOudeSector: "lib/benchmark/segment.ts",
  // De regel waar het hele "geanonimiseerd"-verhaal op rust. Eén plek, met vaste drempels.
  beoordeelCel: "lib/benchmark/cel.ts",
  celoverzicht: "lib/benchmark/cel.ts",
  // De naam van een gebruiker zoals een collega hem leest: twee schermen (team, de herstelknop van
  // de dashboard-indelingen) mogen niet twee spellingen van dezelfde persoon tonen.
  weergavenaam: "lib/auth/weergavenaam.ts",

  // ── Stap 0 (rekenfouten, 1 november 2026) ──
  //
  // Tot welke maand de data vol is. De band, de pacing, het Jaaroverzicht en de kanaalprognose
  // hadden elk een eigen grens (UTC getMonth, "de lopende maand", het aantal gevulde maanden), en
  // met data t/m 26 augustus telde de ene augustus als gerealiseerd en de andere niet. Over
  // kanalen: de vroegste dataTot, en een gepauzeerd kanaal met gezonde sync remt niet -- maar
  // alleen via remtNietBijAchterstand, want rauw syncDraait remde een actuele Google af.
  volleMaand: "lib/sync/datastand.ts",
  dataTotVanMaandbron: "lib/sync/datastand.ts",
  gezamenlijkeDataTot: "lib/sync/datastand.ts",
  remtNietBijAchterstand: "lib/sync/datastand.ts",
  // De dag->maand-omzetting met de conversieselectie van de klant. Stond vijf keer los, elk met
  // een eigen select en klikkolom; de KPI-band en het Jaaroverzicht telden daardoor een andere
  // conversie zodra een klant in Instellingen iets anders koos.
  kanaalMaandenUitDagen: "lib/analysis/channel-report-blend.ts",
  dagbronSelect: "lib/analysis/channel-report-blend.ts",
  monthlyFromDaily: "lib/analysis/channel-report-blend.ts",
  // Welke conversies tellen. Een tweede lezing van dezelfde opgeslagen lijst gaf de sync en de
  // Google-route een ander filter (een id zonder waarde maakte de query stil leeg).
  sumSelectedConversions: "lib/analysis/channel-conversion-config.ts",
  resolveChannelConversionConfig: "lib/analysis/channel-conversion-config.ts",
  dashboardConversionActionIds: "lib/analysis/channel-conversion-config.ts",
  // Hetzelfde op campagneniveau: de campagnetabel telde LinkedIn vast als one_click_leads, terwijl
  // de rest van het dashboard de selectie van de klant volgde.
  campagneDagSelect: "components/dashboard/campaigns-per-channel.tsx",
  campagnesUitDagen: "components/dashboard/campaigns-per-channel.tsx",
  // Eén vergelijkingsregel: per bron alleen maanden vanaf zijn start paren. De KPI-band, de
  // blended pacing en het portfolio rekenden elk som tegen som, en een kanaal dat in maart begon
  // groeide over januari en februari uit het niets.
  gepaardeTotalen: "lib/period/apply-period.ts",
  alsBronReeks: "lib/period/apply-period.ts",
  // Waar het venster van de presets eindigt: de laatste volle maand met data, nooit voorbij de
  // kalender.
  vensterEindMaand: "lib/period/period-range.ts",
  // Eén aftelling naar de beurs. Hero, pacingkop, strook en sectiekop rekenden elk een eigen
  // afstand (rollende 7 dagen tegen kalenderweken) en zeiden op dezelfde dag "0 weken" en "W-1".
  fairCountdown: "lib/fair/fair-weeks.ts",
  weeksToFair: "lib/fair/fair-weeks.ts",
  selectActiveEdition: "lib/fair/fair-weeks.ts",
  mondaysInMonth: "lib/fair/fair-weeks.ts",
  // De beurs bij naam in een aftelregel. De pacingkop had hem, de beurssectie niet: "Nog 3 weken
  // tot 2026" naast "Nog 3 weken tot GRN 2026" op dezelfde pagina.
  editieNaam: "lib/fair/fair-weeks.ts",
  // De cijfers van een jaarkaart. De CPA-kaart rekende zelf (Q1-kosten gedeeld door de
  // jaarconversies, het budgetdoel gedeeld door de prognose) en zei € 19 waar de prognose € 64 zei.
  jaarKaartCijfers: "lib/forecast.ts",
  // Weekrijen per jaar splitsen vóór het nummeren; een tweede splitsing na het nummeren stapelde
  // twee jaar in één maand (week 6 t/m 10).
  googleAdsWeeklyByYear: "lib/api/adapter.ts",
  // Weergaveregels per metriek, naast isLowerBetter: wat optelt (en dus een voortgangsbalk en een
  // weekverdeling krijgt), en wanneer een punt geen data heeft in plaats van een nul.
  isLowerBetter: "lib/forecast-format.ts",
  isOptelbaar: "lib/forecast-format.ts",
  zonderData: "lib/forecast-format.ts",
  // De cache voor luie lezers in de browser: een Map met een tijdstempel, een Map met lopende
  // verzoeken en een generatieteller tegen verouderde antwoorden. Dat patroon stond al vijf keer
  // los uitgeschreven (use-client-data, use-blended-client-data, client-settings, use-access,
  // use-code-rood), en de wereldkaart, de uitsplitsingen en de videokaart hadden er elk nog een
  // van gekregen. De vijf zijn niet gelijk: twee missen de teller, één deelt geen lopende
  // verzoeken -- het soort verschil waarmee safeDiv aan drie gedragingen kwam. Nieuwe lezers
  // nemen dit hulpje; een tweede fabriek met deze naam houdt de poort tegen.
  maakBronCache: "lib/data-access/bron-cache.ts",
  // De PDF van de sprintplanning (16 december 2026) kreeg een eigen isInsightChannel (op de sleutels
  // van CHANNEL_LABEL) naast die in channel-of.ts (op een vaste lijst): komt er een kanaal bij in de
  // ene lijst en niet in de andere, dan keurt de route een kanaal af dat het scherm toont.
  isInsightChannel: "lib/insights/channel-of.ts",
  // Het weeknummer van de sprintplanning: scherm en PDF moeten dezelfde week noemen (in Amsterdam).
  huidigeSprintWeek: "lib/sprintplanning/sprint-pdf-opbouw.ts",
};

// ── Bestanden verzamelen ───────────────────────────────────────────────────

function loop(dir, uit = []) {
  let entries;
  try { entries = readdirSync(dir); } catch { return uit; }
  for (const e of entries) {
    if (e === "node_modules" || e === ".next" || e === ".git") continue;
    const p = join(dir, e);
    if (statSync(p).isDirectory()) loop(p, uit);
    else if (/\.tsx?$/.test(e) && !e.endsWith(".d.ts")) uit.push(p);
  }
  return uit;
}

const bestanden = WORTELS.flatMap((d) => loop(d));
const inhoud = new Map(bestanden.map((f) => [f, readFileSync(f, "utf8")]));
const isTest = (f) => basename(f).startsWith("__") || basename(f).includes(".test.");

const fouten = [];

// ── 1. Dubbele definities van gedeelde hulpjes ─────────────────────────────

for (const [naam, huis] of Object.entries(GEDEELD)) {
  const patroon = new RegExp(`^\\s*(export\\s+)?(async\\s+)?function\\s+${naam}\\s*[(<]`, "m");
  for (const [f, tekst] of inhoud) {
    if (normalize(f) === normalize(huis)) continue;
    if (patroon.test(tekst)) {
      fouten.push(
        `${f}: eigen definitie van \`${naam}\`. Die hoort alleen in ${huis} te staan — ` +
        `twee versies van hetzelfde begrip gaven vorige keer verschillende antwoorden. ` +
        `Importeer hem, of pas de gedeelde versie aan als het gedrag echt moet veranderen.`
      );
    }
  }
}

// ── 2. Modules die door niets worden geïmporteerd ──────────────────────────

const SPEC = /(?:from|import|require)\s*\(?\s*["']([^"']+)["']/g;
const doorProd = new Set();
for (const [f, tekst] of inhoud) {
  if (isTest(f)) continue;
  for (const m of tekst.matchAll(SPEC)) {
    const s = m[1];
    if (s.startsWith(".")) doorProd.add(normalize(join(dirname(f), s)));
    else if (s.startsWith("@/")) doorProd.add(normalize(s.slice(2)));
  }
}
// De poortscripts uit scripts/gates.sh tellen apart als afnemer. Een poort die een zuivere module
// uit lib/ laadt (node haalt de typen eraf, zie scripts/check-analyse-slagingen.mjs) is een echte
// afnemer, maar ALLEEN de poorten: een eerdere versie telde elk .mjs-bestand, en dan viel een module
// die alleen een los hulpscript gebruikt niet meer op. En apart, omdat een poort die een constante
// leest een wees niet van TOEGESTANE_WEZEN haalt (2b hieronder kijkt alleen naar productiecode):
// lib/scheduler/core.ts ging zo cosmetisch van de lijst, terwijl isStaleRunning in de app nog
// steeds geen aanroeper heeft.
const doorPoort = new Set();
{
  const poorten = new Set();
  for (const m of readFileSync("scripts/gates.sh", "utf8").matchAll(/node (scripts\/[\w.-]+\.mjs)/g)) poorten.add(m[1]);
  for (const f of poorten) {
    let tekst;
    try { tekst = readFileSync(f, "utf8"); } catch { continue; }
    for (const m of tekst.matchAll(SPEC)) {
      if (m[1].startsWith(".")) doorPoort.add(normalize(join(dirname(f), m[1])));
    }
  }
}

// Next.js roept deze bestanden zelf aan; die hebben per definitie geen importeur. robots.ts,
// sitemap.ts en opengraph-image.tsx kwamen erbij toen die conventie voor het eerst gebruikt
// werd (Fase 7) en meteen als drie "wezen" verscheen -- dezelfde categorie als page.tsx, alleen
// nog niet op de lijst.
const INGANGEN = new Set([
  "page.tsx", "layout.tsx", "route.ts", "error.tsx", "loading.tsx",
  "not-found.tsx", "global-error.tsx", "middleware.ts", "proxy.ts",
  "robots.ts", "sitemap.ts", "manifest.ts",
  "opengraph-image.tsx", "twitter-image.tsx", "icon.tsx", "apple-icon.tsx",
]);
const isIngang = (f) =>
  (f.startsWith("app/") && INGANGEN.has(basename(f))) ||
  f.startsWith("scripts/") ||
  INGANGEN.has(basename(f));

/**
 * Bekende wezen die mogen blijven staan, met de reden erbij. Deze lijst hoort te KRIMPEN.
 * Groeit hij, dan is er iets gebouwd dat nergens op aangesloten is — en dat is precies het
 * moment om te beslissen of het af moet of weg.
 */
const TOEGESTANE_WEZEN = new Map([
  // Wacht op een beslissing van de eigenaar.
  //
  // lib/analysis/dimensional-queries.ts stond hier met "voorstel is verwijderen" en is op
  // 1 september 2026 daadwerkelijk verwijderd (sloop-audit): niets importeerde hem, de routes
  // doen de queries al inline. De lijst hoort te krimpen — dit is er één.
  ["components/dashboard/report-export.tsx",
    "gebouwde feature, nooit aangesloten; productbeslissing: afbouwen of weg"],

  // lib/meta/sync.ts en lib/notifications.ts stonden hier ("wacht op toegang") en zijn sinds
  // september aangesloten: de kanaalruns (lib/sync/kanaal-runs.ts) en de cron-sporen
  // (lib/sync/cron-sporen.ts). Live-ongetest blijven ze wel; dat staat in hun eigen kop.

  // Gebouwd en getest, wacht op een consument. Dit is de bak waar het meeste in zit; hij hoort
  // te krimpen. Zie het gesprek van 2026-07-28 voor de beoordeling per stuk.
  //
  // lib/cross-channel/funnel-overlap.ts stond hier ("wacht op een consument") en is inmiddels
  // wél aangesloten (app/api/analysis/cross-channel/route.ts, lib/search-console/{context,
  // signals}.ts) -- gevonden bij een controle op 17 augustus dat de lijst nog klopte. De
  // resterende capaciteitsbeperking die de oude reden noemde (classifyFunnelRole leest het
  // objective niet, dus Meta/LinkedIn komen als onbekend zonder doelgroepdata) is geen
  // wezen-vraag meer, maar een eerlijk gedocumenteerde grens in de consumerende code zelf.
  ["lib/fair/edition-evaluation.ts", "editie-evaluatie op de event-relatieve tijdas; wacht op een plek in de beurs-UI"],
  ["lib/fair/event-status.ts", "stoplicht en budgetpacing per stream; zelfde plek als edition-evaluation"],
  ["lib/scheduler/pump-plan.ts", "hervatbare maandrun; wacht op runNextSteps, de IO-orkestratie"],
  ["lib/meta/vision/attribute-source.ts", "bewaakt dat kleurclaims uit de pixel-laag komen; wacht op de vision-pijplijn"],
  ["lib/context/context-types.ts",
    "EXECUTION_PLAN.md Stap 5: businessEventsUitRaiEvents() plus de herexport van BusinessEvent/" +
    "ContextAnalysis. Bewust alleen interface en mapping, geen route roept dit vandaag aan. " +
    "Krijgt een consument zodra een analyse-route contextinvoer nodig heeft."],
  ["lib/context/context-engine.ts",
    "EXECUTION_PLAN.md Stap 5: het ContextEngine-contract, met opzet zonder implementatie. " +
    "Hoort bij lib/context/context-types.ts hierboven."],

  // NAGEKEKEN 2026-08-05. Deze drie stonden hier als "vermoedelijk ingehaald door een opvolger",
  // en dat hield geen van de drie stand. Ik heb de exports naast elkaar gelegd:
  //
  //   log.ts vs logger.ts        een RUN-logger met redactie (redactFields, buildLogRecord,
  //                              createRunLogger) naast een niveau-logger (setLogLevel, logger).
  //                              Verschillende dingen; logger.ts kan geen velden redigeren.
  //   errors.ts vs llm-error.ts  een algemene AppError met categorieen naast een classificatie
  //                              van LLM-fouten. Het tweede vervangt het eerste niet.
  //   campaign-analysis.ts vs    een regelmachine met findings, severity en ManualCheck naast
  //   comparison-facts.ts        maand-op-maand-vergelijkingen en benchmarks. Overlappend
  //                              domein, geen vervanging: comparison-facts kent geen bevindingen.
  //
  // Een verkeerde reden is erger dan geen reden: hij nodigt uit tot een verwijdering die iets
  // weghaalt wat nergens anders staat. Ze blijven dus staan, maar om de JUISTE reden -- gebouwd,
  // geen consument -- en dat is dezelfde categorie als het blok hierboven.
  ["lib/log.ts",
    "run-logger met redactie; lib/logger dekt dit NIET (die kent alleen niveaus). Wacht op een consument"],
  ["lib/errors.ts",
    "AppError met foutcategorieen; lib/analysis/llm-error classificeert alleen LLM-fouten en vervangt dit niet"],
  ["lib/campaign-analysis.ts",
    "regelmachine van 738 regels met findings/severity/ManualCheck, alleen door zijn eigen test " +
    "geraakt. comparison-facts.ts is GEEN opvolger: dat rekent vergelijkingen, geen bevindingen. " +
    "De vraag is of de prepared-context-pijplijn deze bevindingen al elders produceert"],

  // lib/meta/campaign-types.ts, lib/linkedin/campaign-types.ts en de twee regelmachines die ze
  // consumeren (lib/meta/campaign-analysis.ts, lib/linkedin/campaign-analysis.ts) stonden hier
  // tot 16 oktober 2026. De taxonomieen zijn aangesloten via lib/{meta,linkedin}/objective-
  // breakdown.ts; de regelmachines alleen via de --check van scripts/demo/seed-demo-client.ts,
  // en dat telt in deze poort als aangesloten. Waar hun bevindingen in de app terechtkomen is een
  // open productbeslissing: MASTERPLAN sectie 16.3.

  // 11 augustus 2026: op beide homepage-plekken losgekoppeld nadat bleek dat de enige echte
  // productbeelden een Nederlandstalige UI tonen onder een Engelstalige, wereldwijd gepositioneerde
  // pagina -- tegensprekend bewijs, niet ontbrekend bewijs, en dus erger dan de fallback die hij
  // zelf al bood. Blijft staan voor zodra er Engelstalige opnames zijn (product-feature, geen
  // marketingfix): zie de kop van het bestand.
  ["components/marketing/product-video.tsx",
    "wacht op Engelstalige productbeelden; zie de koptekst voor waarom de Nederlandse video eruit is"],

  // lib/period/dag-telling.ts stond hier (stap 1 van het periodemodel) en is in stap 3 aangesloten
  // op de periodekiezer van de nieuwe weergave, via lib/period/use-dag-telling.ts.

  // lib/adoptie/account-stoplicht.ts en lib/adoptie/code-rood.ts stonden hier ("wacht op de
  // UI/API-consument") en zijn aangesloten: app/api/cron/evaluate-code-rood en de God View-churn.
]);

for (const f of bestanden) {
  if (isTest(f) || isIngang(f)) continue;
  const stam = f.replace(/\.tsx?$/, "");
  if (doorProd.has(normalize(stam)) || doorProd.has(normalize(f))) continue;
  if (doorPoort.has(normalize(stam)) || doorPoort.has(normalize(f))) continue;
  if (basename(stam) === "index" && doorProd.has(normalize(dirname(stam)))) continue;
  if (TOEGESTANE_WEZEN.has(f)) continue;

  const regels = inhoud.get(f).split("\n").length;
  const alleenTest = [...inhoud].some(([g, t]) =>
    isTest(g) && new RegExp(`["'][^"']*${basename(stam).replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}["']`).test(t));
  fouten.push(
    `${f} (${regels} regels): wordt door geen enkele productiecode geïmporteerd` +
    (alleenTest ? ", alleen door een test" : "") +
    `. Sluit hem aan, verwijder hem, of zet hem met een reden in TOEGESTANE_WEZEN.`
  );
}

// ── 2b. Uitzonderingen die niet meer nodig zijn ───────────────────────────
//
// TOEGESTANE_WEZEN hoort te krimpen, maar niets dwong dat af: een wees die later wél werd
// aangesloten bleef gewoon op de lijst staan, met een reden die niet meer klopte. Op 16 oktober 2026
// stonden er zo acht van de twintig onterecht op. Een uitzondering die niet meer nodig is, is nu
// een fout -- zo wordt de lijst vanzelf korter zodra iets aangesloten wordt, in plaats van dat
// iemand eraan moet denken.
for (const f of TOEGESTANE_WEZEN.keys()) {
  if (!inhoud.has(f)) {
    fouten.push(`${f} staat in TOEGESTANE_WEZEN maar bestaat niet meer. Haal hem van de lijst.`);
    continue;
  }
  const stam = f.replace(/\.tsx?$/, "");
  if (doorProd.has(normalize(stam)) || doorProd.has(normalize(f))) {
    fouten.push(`${f} staat in TOEGESTANE_WEZEN maar wordt inmiddels wél door productiecode geïmporteerd. Haal hem van de lijst.`);
  }
}

// ── 3. Stuurtekens die een bestand onvindbaar maken ────────────────────────

for (const f of bestanden) {
  const ruw = readFileSync(f);
  for (let i = 0; i < ruw.length; i++) {
    const b = ruw[i];
    if (b === 0 || (b < 9 && b !== 0) || (b > 13 && b < 32)) {
      fouten.push(
        `${f}: stuurteken 0x${b.toString(16).padStart(2, "0")} op positie ${i}. ` +
        `Daardoor ziet grep het bestand als binair en slaat het stilzwijgend over — ` +
        `schrijf het als escape (\\u0000) in plaats van als losse byte.`
      );
      break;
    }
  }
}

// ── Verslag ────────────────────────────────────────────────────────────────

if (fouten.length === 0) {
  console.log(`hygiëne in orde (${bestanden.length} bestanden gecontroleerd)`);
  process.exit(0);
}
console.error(`hygiëne: ${fouten.length} punt(en)\n`);
for (const f of fouten) console.error("  " + relative(process.cwd(), f).replace(/^/, "• "));
process.exit(1);
