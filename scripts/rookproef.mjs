// Browser-rookproef: opent elke hoofdpagina van de demo-klant en faalt op wat tsc, de tests en de
// build per definitie niet zien.
//
// ── WAAROM DIT ER IS ────────────────────────────────────────────────────────
//
// Een renderfout in een onderdeel haalde de hele klantpagina onderuit terwijl tsc, 410 tests en de
// build groen stonden. De twee browserscripts die er waren (meet-overzicht, check-kaartoverloop)
// bezochten alleen het Overzicht en luisterden niet naar pageerror of mislukte antwoorden. Deze
// proef bezoekt Vandaag, God View (demo en upsell), Portfolio, Klanten, en per klant elk tabblad in de vertrouwde en de nieuwe
// weergave en elk kanaal, en faalt op:
//   - een pageerror (een fout die niemand ving);
//   - een consolefout (console.error, ook een fout die een error-grens ving en logde);
//   - een antwoord van 500 of hoger, op de pagina zelf of op een verzoek ervandaan;
//   - de foutpagina van Next, of een melding van een van onze error-grenzen (data-foutgrens):
//     een pagina die netjes "er ging iets mis" zegt, is voor een rookproef nog steeds kapot;
//   - een pagina zonder een enkel kerncijfer waar er een hoort (een leeg dashboard zonder fout);
//   - zijwaartse paginascroll op 390 px (de telefoon van de eigenaar);
//   - en, in een tweede ronde, zijwaartse paginascroll op een LAPTOP (1024, 1152 en 1280 px, LAPTOPS hieronder):
//     het klantdashboard van een niet-demo-klant en van de demo, en de hoofdpagina's. Alleen de scroll
//     en de knoppen; de rest is op 390 px al getoetst. Waarom: tot 10 december 2026 kreeg elke echte
//     klant een platte tabbalk van elf knoppen (1419 px, zonder afbreken), en op de laptop van de
//     eigenaar (1280 px CSS-breedte door Windows-schaling) schoof de hele pagina opzij (scrollWidth
//     1731). Deze proef opende alleen de demo, op 390 px, en zag het dus nooit.
// Het Overzicht ook per indeling (?indeling=, lib/indeling/indeling-url.ts): elk sjabloon en twee
// indelingen van twaalf blokken, in beide weergaven (scripts/indeling-proefpaginas.mjs). Of er een
// kerncijfer hoort, is daar een eigenschap van de indeling. En met de editor van de indeling open
// (?editor=open): dan moet het paneel er ook staan, anders is het niet getoetst.
// Plus: een tabblad waarvan de knop niet te vinden is, telt als fout. Anders toetst de proef
// stilletjes twee keer het Overzicht en noemt dat "Prognose OK".
//
// ── HOE EN WANNEER JE HEM DRAAIT ────────────────────────────────────────────
//
//   npx next build && npx next start -p 3190     (eerst bouwen, zonder draaiende server)
//   node scripts/rookproef.mjs                    (of: scripts/gates.sh browser)
//   node scripts/rookproef.mjs --zelftest         (alleen de zelftest; geen server nodig)
//
// Omgeving: BASIS_URL (http://localhost:3190), DEMO_CLIENT (demo-greentech), CHROMIUM (pad naar de
// browser), WACHT_MS (rust na een navigatie, 6000), ALLEEN (alleen pagina's waarvan de naam deze
// tekst bevat).
//
// ── DE ZELFTEST ─────────────────────────────────────────────────────────────
//
// Een controle die niet kan falen is geen controle. Aan het eind laadt het script een reeks bewust
// kapotte pagina's (zonder server: de browser krijgt ze via page.route op een nep-adres) en eist dat
// elk ervan om de juiste reden wordt afgekeurd, en dat een gezonde pagina wordt goedgekeurd. Keurt
// hij er een niet af, dan faalt het script: dan zei "OK" hierboven niets.

import { laadPlaywright } from "./playwright-laden.mjs";
import { INDELING_PROEFPAGINAS, EDITOR_PROEFPAGINA, KANAAL_PROEFPAGINAS, KANAAL_EDITOR_PROEFPAGINA, EEN_KANAAL_PROEFPAGINAS } from "./indeling-proefpaginas.mjs";

const { chromium } = laadPlaywright();

const BASIS = process.env.BASIS_URL ?? "http://localhost:3190";
const KLANT = process.env.DEMO_CLIENT ?? "demo-greentech";
const CHROOM = process.env.CHROMIUM ?? "/opt/pw-browsers/chromium";
const WACHT = Number(process.env.WACHT_MS ?? 6000);
const ALLEEN = process.env.ALLEEN ?? "";
const BREEDTE = 390;
/** De laptopronde: 1280x720 is een laptop van 1920x1080 op 150% Windows-schaling. Erbij 1024 (de
 * ondergrens waarop de zijbalk vast openstaat; daar liep de bovenbalk tot 10 december 2026 73 px over
 * de rand) en 1152 (Vandaag schoof tot ~1160 px opzij door een rechterkolom naast een kale 1fr). */
const DESKTOP = { width: 1280, height: 720 };
const LAPTOPS = [{ width: 1024, height: 768 }, { width: 1152, height: 720 }, DESKTOP];
/**
 * Een klant die geen demo is (geen "demo-"-voorvoegsel): lokaal zonder login en zonder Google-OAuth
 * toont hij een foutmelding in plaats van data, maar de kop, de kiezers en de tabbalk staan er wel, en
 * daar zat de overloop. Een verzonnen id, geen echte klant.
 */
const GEWONE_KLANT = process.env.GEWONE_CLIENT ?? "gads-0000000000";

/**
 * Wat er IN de pagina gemeten wordt. Los van de luisteraars (pageerror, console, antwoorden),
 * die buiten de pagina zitten.
 *
 * Een kerncijfer is een zichtbaar getal in grote letter: tekst met een cijfer erin, hoogstens
 * dertig tekens, met een lettergrootte van 18 px of meer. Dat dekt de Kerncijfer-component in beide
 * maten (text-figure en text-xl) en de cijfers van Portfolio, zonder op een klassenaam te leunen
 * die bij een restyle verandert. 18 en niet 20: op een telefoon verbergt Portfolio de grote cijfers
 * in de kop en toont dezelfde cijfers in kaarten van 18 px; met 20 keurde de proef die pagina af
 * als "leeg" terwijl alle cijfers er stonden.
 */
const MEET = () => {
  const zichtbaar = (el) => {
    const r = el.getBoundingClientRect();
    if (r.width === 0 || r.height === 0) return false;
    const cs = getComputedStyle(el);
    return cs.visibility !== "hidden" && cs.display !== "none" && Number(cs.opacity) > 0;
  };
  let kerncijfers = 0;
  const voorbeeld = [];
  for (const el of document.querySelectorAll("body *")) {
    if (el.closest("nav, aside, script, style, noscript, template")) continue;
    // Alleen de eigen tekst van het element, niet die van zijn kinderen.
    const eigen = [...el.childNodes].filter((n) => n.nodeType === 3).map((n) => n.textContent).join("").trim();
    if (!eigen || eigen.length > 30 || !/\d/.test(eigen)) continue;
    if (parseFloat(getComputedStyle(el).fontSize) < 18 || !zichtbaar(el)) continue;
    kerncijfers += 1;
    if (voorbeeld.length < 3) voorbeeld.push(eigen);
  }
  const tekst = document.body?.innerText ?? "";
  const nextFout =
    /Application error: a (client|server)-side exception has occurred/i.test(tekst) ? "Next: Application error"
      : /^\s*(500|404)\s*\|?\s*(Internal Server Error|This page could not be found)/m.test(tekst) ? "Next: standaard foutpagina"
        : document.querySelector("nextjs-portal") ? "Next: foutoverlay"
          : null;
  const foutgrenzen = [...document.querySelectorAll("[data-foutgrens]")].map((el) => el.getAttribute("data-foutgrens"));
  const doc = document.documentElement;
  return {
    kerncijfers,
    voorbeeld,
    nextFout,
    foutgrenzen,
    overloop: Math.max(doc.scrollWidth, document.body?.scrollWidth ?? 0) - doc.clientWidth,
    breedte: doc.clientWidth,
  };
};

/** Zet de luisteraars op een pagina; `verzamel()` geeft wat er sinds de vorige keer binnenkwam. */
function luister(p) {
  let fouten = [];
  p.on("pageerror", (e) => fouten.push(`pageerror: ${String(e.message ?? e).slice(0, 200)}`));
  p.on("console", (m) => { if (m.type() === "error") fouten.push(`consolefout: ${m.text().slice(0, 200)}`); });
  p.on("response", (r) => { if (r.status() >= 500) fouten.push(`antwoord ${r.status()}: ${r.url().replace(BASIS, "").slice(0, 160)}`); });
  p.on("requestfailed", (r) => {
    // Afgebroken door een navigatie is geen fout van de pagina; een verbinding die wegvalt wel.
    const f = r.failure()?.errorText ?? "";
    if (!/ERR_ABORTED|NS_BINDING_ABORTED/.test(f)) fouten.push(`verzoek mislukt: ${r.url().replace(BASIS, "").slice(0, 160)} (${f})`);
  });
  return () => { const uit = fouten; fouten = []; return uit; };
}

/** Beoordeelt de pagina zoals hij nu staat. */
/** Hoe lang een pagina na de vaste wachttijd nog krijgt om zijn eerste kerncijfer te tonen. */
const KERNCIJFER_GEDULD_MS = 10000;

async function beoordeel(p, verzamel, { kerncijfer, eist = null, alleenOverloop = false }) {
  let m = await p.evaluate(MEET);
  if (alleenOverloop) {
    // De laptopronde: alleen de zijwaartse scroll (pageerrors en dergelijke van een klant zonder data
    // zijn lokaal verwacht, en op 390 px al getoetst voor de demo). De luisteraars wel leegmaken.
    verzamel();
    return { fouten: m.overloop > 1 ? [`zijwaartse scroll: ${m.overloop}px breder dan ${m.breedte}px`] : [], meting: m };
  }
  // Een pagina die zijn cijfers na een eigen verzoek tekent (Portfolio laadt de klantenlijst en
  // daarna de cijfers) kan na de vaste wachttijd nog leeg zijn, vooral vlak na een build. Dan nog
  // tot KERNCIJFER_GEDULD_MS wachten tot er een cijfer staat, voor het oordeel "leeg" valt: een
  // pagina die echt leeg blijft, wordt na die tijd nog steeds afgekeurd.
  for (let t = 0; kerncijfer && m.kerncijfers === 0 && t < KERNCIJFER_GEDULD_MS; t += 500) {
    await p.waitForTimeout(500);
    m = await p.evaluate(MEET);
  }
  const fouten = [...verzamel()];
  if (m.nextFout) fouten.push(m.nextFout);
  for (const g of m.foutgrenzen) fouten.push(`error-grens toont een melding (${g})`);
  if (kerncijfer && m.kerncijfers === 0) fouten.push("geen enkel kerncijfer, terwijl hier cijfers horen");
  if (m.overloop > 1) fouten.push(`zijwaartse scroll: ${m.overloop}px breder dan ${m.breedte}px`);
  // Een pagina die er is om één onderdeel te tonen (de editor van de indeling): zonder dat onderdeel
  // is er niets getoetst, en dat hoort geen OK te zijn.
  if (eist && (await p.locator(eist).count()) === 0) fouten.push(`het onderdeel ${eist} ontbreekt: niet getoetst`);
  return { fouten, meting: m };
}

/** Naam, adres, knoppen om in te drukken, of er een kerncijfer hoort, en (optioneel) een selector die er moet staan. */
function schermen() {
  const klant = (weergave, extra = "") => `${BASIS}/client/${KLANT}?demo=1&weergave=${weergave}${extra}`;
  const uit = [
    // Vandaag is sinds 7 december 2026 voor IEDEREEN de triagecockpit (TodayFeed), ook zonder sessie
    // met ?demo=1 (besluit eigenaar: "God view mag nooit de standaard zijn", app/(app)/vandaag/page.tsx).
    // Daarvoor was dit adres de God View-demo en kon deze proef het blok "Voorstellen die wachten, per
    // klant" niet zien. Volgens de code nu wel, maar IN DE BROWSER NOG TE BEWIJZEN (eerste run met
    // server na 7 december 2026): het blok staat er alleen als load() in lib/feed/use-today-feed.ts
    // zover komt. Dat vraagt de service-sleutel op de server (/api/data geeft zonder een 500) en geen
    // fout op sop_insights, sop_recommendations, sprint_hypotheses of sop_tasks: bij de eerste fout
    // keert load() terug (firstErr) en blijft het blok weg. Faalt de eis hier, kijk dan eerst daar.
    // De eis toetst alleen dat het BLOK er staat, niet dat er voorstellen van de demo in staan: het
    // blok zet data-wachtend-per-klant ook bij 0 klanten. Bewust: de seed schrijft geen
    // sprint_hypotheses (die komen uit analyseruns, herseed-demo laat ze staan), dus "pending bij
    // demo-greentech" hangt af van wat er toevallig beoordeeld is, en dan faalt de proef om een
    // reden die niets met de pagina te maken heeft.
    ["vandaag", `${BASIS}/vandaag?demo=1`, [], true, "[data-wachtend-per-klant]"],
    // God View op zijn eigen route: zonder sessie met ?demo=1 de demo (GodViewDemo, statische data uit
    // lib/demo/god-view-demo.ts; app/(app)/god-view/page.tsx). Kerncijfer: dezelfde GodViewDemo stond
    // tot 7 december 2026 met kerncijfer true op /vandaag?demo=1 in deze lijst.
    ["god-view demo", `${BASIS}/god-view?demo=1`, [], true],
    // En zonder ?demo=1 de upsell (GodViewTeaser): wie geen toegang heeft, ziet dit. Vaste
    // voorbeeldcijfers, geen data; getoetst op fouten en zijwaartse scroll, geen kerncijfer geëist.
    ["god-view upsell", `${BASIS}/god-view`, [], false],
    ["portfolio", `${BASIS}/portfolio?demo=1`, [], true],
    ["klanten", `${BASIS}/clients?demo=1`, [], false],
    // Het privacybeleid (NL en EN): publiek, geen kerncijfer; toetst 404/500, consolefouten en
    // zijwaartse scroll op 390 px (de tabellen scrollen in hun eigen kader), en de taal van het artikel.
    ["privacy", `${BASIS}/privacy`, [], false, "article[lang=nl]"],
    ["privacy en", `${BASIS}/privacy/en`, [], false, "article[lang=en]"],
    // De voorwaarden (NL en EN, live sinds 10 december 2026), en de inlogpagina met de aanmeldweg.
    ["voorwaarden", `${BASIS}/voorwaarden`, [], false, "article[lang=nl]"],
    ["terms", `${BASIS}/terms`, [], false, "article[lang=en]"],
    ["login", `${BASIS}/login`, [], false, "[data-loginmodus]"],
  ];
  // De tabbladen, met de sectieknop en dan de subknop, zoals check-kaartoverloop ze ook opent.
  // Een kerncijfer hoort op de tabbladen die cijfers tonen; Bevindingen, Sprint, Bestanden en de
  // instellingen tonen tekst en lijsten.
  const tabbladen = [
    ["overzicht", [], true],
    ["campagnes", [/^Prestaties$/, /^Campagnes$/], false],
    ["prognose", [/^Prestaties$/, /^Prognose$/], true],
    ["analyseren", [/Analyse & advies/, /^Analyseren$/], false],
    ["bevindingen", [/Analyse & advies/, /^Bevindingen$/], false],
    ["god-view", [/Analyse & advies/, /^God View$/], false],
    ["second-opinion", [/Analyse & advies/, /^Second opinion$/], false],
    ["sprint", [/Planning & rapportage/, /^Sprint$/], false],
    ["doelen", [/Planning & rapportage/, /Doelen & voortgang/], true],
    ["rapporten", [/Planning & rapportage/, /^Rapporten$/], false],
    // \b en geen $: met mislukte runs heet de knop "Bestanden 3" (client-dashboard.tsx), en juist
    // op de demo met veel mislukte runs gaf een exacte naam dan een onterechte "knop niet gevonden".
    ["bestanden", [/Planning & rapportage/, /^Bestanden\b/], false],
    ["instellingen", [/^Instellingen$/], false],
  ];
  for (const weergave of ["oud", "nieuw"]) {
    for (const [naam, knoppen, kc] of tabbladen) uit.push([`klant ${weergave} ${naam}`, klant(weergave), knoppen, kc]);
    // Op de standaard vastgezet (fase 7): staat er op de demo ooit een eigen kanaalindeling, dan toetst
    // deze pagina nog steeds de opbouw van altijd. De indelingen zelf staan hieronder.
    for (const kanaal of ["google", "meta", "linkedin", "microsoft"]) {
      uit.push([`klant ${weergave} kanaal ${kanaal}`, klant(weergave, `&kanaal=${kanaal}&kanaalindeling=standaard`), [], true]);
    }
    // De kanaaltabbladen per eigen indeling (fase 7): het raster, en elk blok in zijn eigen error-grens.
    for (const [kanaal, naam, waarde] of KANAAL_PROEFPAGINAS) {
      uit.push([`klant ${weergave} kanaal ${kanaal} indeling ${naam}`, klant(weergave, `&kanaal=${kanaal}&kanaalindeling=${encodeURIComponent(waarde)}`), [], true]);
    }
    // Een klant met één kanaal (?demokanaal=, alleen voor een demo-klant) per sjabloon: daar zet het
    // sjabloon de blokken van het kanaaltabblad (besluit eigenaar 12 december 2026). Zonder
    // ?kanaalindeling=: die zou het sjabloon overschrijven. Staat er op de demo een eigen kanaalindeling
    // van de klant, dan wint die terecht en mist het merkteken: dan eerst "Terug naar standaard".
    for (const [kanaal, sjabloon, eist] of EEN_KANAAL_PROEFPAGINAS) {
      uit.push([`klant ${weergave} een kanaal ${kanaal} sjabloon ${sjabloon}`, klant(weergave, `&demokanaal=${kanaal}&indeling=sjabloon:${sjabloon}`), [], true, eist]);
    }
    // De kanaal-editor open, per kanaal.
    for (const kanaal of ["google", "meta", "linkedin", "microsoft"]) {
      const [kNaam, kParam, kEist] = KANAAL_EDITOR_PROEFPAGINA;
      uit.push([`klant ${weergave} kanaal ${kanaal} ${kNaam}`, klant(weergave, `&kanaal=${kanaal}&${kParam}`), [], true, kEist]);
    }
    // Het Overzicht (Alle kanalen) per indeling: het raster, de blokken die wegvallen zonder data, en
    // elk blok in zijn eigen error-grens (een blok dat faalt, toont data-foutgrens en keurt af).
    for (const [naam, waarde, kc] of INDELING_PROEFPAGINAS) {
      uit.push([`klant ${weergave} indeling ${naam}`, klant(weergave, `&indeling=${encodeURIComponent(waarde)}`), [], kc]);
    }
    // De editor van de indeling open (fase 4): het paneel op 390 px, zonder zijwaartse scroll. Het
    // Overzicht eronder houdt zijn kerncijfers.
    const [editorNaam, editorParam, editorEist] = EDITOR_PROEFPAGINA;
    uit.push([`klant ${weergave} ${editorNaam}`, klant(weergave, `&${editorParam}`), [], true, editorEist]);
  }
  return uit.filter(([naam]) => naam.includes(ALLEEN));
}

/**
 * De laptopronde (LAPTOPS): alleen zijwaartse scroll en de knoppen. Het klantdashboard van een gewone
 * klant en van de demo in beide weergaven, met een tabblad met tabellen (Campagnes), en de pagina's
 * die het breedst uitvallen.
 */
function desktopSchermen() {
  const demo = (weergave) => `${BASIS}/client/${KLANT}?demo=1&weergave=${weergave}&periode=last_3m`;
  const gewoon = (weergave) => `${BASIS}/client/${GEWONE_KLANT}?weergave=${weergave}&periode=last_3m`;
  const uit = [];
  for (const weergave of ["oud", "nieuw"]) {
    // Elk klantgeval eist een sectieknop: zonder tabbalk (bv. "klant niet gevonden") is de balk niet getoetst.
    uit.push([`laptop gewone klant ${weergave} overzicht`, gewoon(weergave), [/^Prestaties$/]]);
    uit.push([`laptop gewone klant ${weergave} campagnes`, gewoon(weergave), [/^Prestaties$/, /^Campagnes$/]]);
    uit.push([`laptop gewone klant ${weergave} planning`, gewoon(weergave), [/Planning & rapportage/]]);
    uit.push([`laptop demo ${weergave} overzicht`, demo(weergave), [/^Prestaties$/]]);
    uit.push([`laptop demo ${weergave} campagnes`, demo(weergave), [/^Prestaties$/, /^Campagnes$/]]);
    uit.push([`laptop demo ${weergave} kanaal google`, `${demo(weergave)}&kanaal=google&kanaalindeling=standaard`, []]);
  }
  uit.push(["laptop vandaag", `${BASIS}/vandaag?demo=1`, []]);
  uit.push(["laptop portfolio", `${BASIS}/portfolio?demo=1`, []]);
  uit.push(["laptop god-view demo", `${BASIS}/god-view?demo=1`, []]);
  return uit.filter(([naam]) => naam.includes(ALLEEN));
}

async function ga(p, url, knoppen) {
  const antwoord = await p.goto(url, { waitUntil: "domcontentloaded", timeout: 60000 });
  await p.waitForTimeout(WACHT);
  const nietGevonden = [];
  for (const k of knoppen) {
    const knop = p.getByRole("button", { name: k }).first();
    if ((await knop.count()) === 0) { nietGevonden.push(String(k)); continue; }
    await knop.click().catch((e) => nietGevonden.push(`${k} (klik mislukt: ${String(e.message).slice(0, 80)})`));
    await p.waitForTimeout(Math.min(WACHT, 4500));
  }
  return { status: antwoord?.status() ?? 0, nietGevonden };
}

// ── De zelftest ─────────────────────────────────────────────────────────────

const NEP = "http://rookproef.invalid";
const html = (body, kop = "") => `<!doctype html><html><head><meta name="viewport" content="width=device-width,initial-scale=1">${kop}</head><body style="margin:0">${body}</body></html>`;
const GEZOND = html(`<main><p style="font-size:32px">1.246</p><p>conversies</p></main>`);
const ZELFTEST = [
  { naam: "gezond", body: GEZOND, moet: null },
  { naam: "pageerror", body: html(`<main><p style="font-size:32px">1.246</p></main><script>setTimeout(() => { throw new Error("bewust kapot") }, 0)</script>`), moet: /pageerror/ },
  { naam: "consolefout", body: html(`<main><p style="font-size:32px">1.246</p></main><script>console.error("bewust gelogd")</script>`), moet: /consolefout/ },
  { naam: "antwoord 500", body: html(`<main><p style="font-size:32px">1.246</p></main><script>fetch("${NEP}/api/kapot")</script>`), moet: /antwoord 500/ },
  { naam: "foutpagina van Next", body: html(`<h2>Application error: a client-side exception has occurred (see the browser console for more information).</h2>`), moet: /Application error/, kerncijfer: false },
  { naam: "error-grens", body: html(`<main><p style="font-size:32px">1.246</p><div role="alert" data-foutgrens="het onderdeel Prognose">Er ging iets mis</div></main>`), moet: /error-grens/ },
  { naam: "geen kerncijfer", body: html(`<main><p>Nog geen gegevens</p><p style="font-size:12px">3 klanten</p></main>`), moet: /geen enkel kerncijfer/ },
  { naam: "zijwaartse scroll", body: html(`<main><p style="font-size:32px">1.246</p><div style="width:600px;height:10px"></div></main>`), moet: /zijwaartse scroll/ },
  { naam: "onderdeel ontbreekt", body: GEZOND, eist: "[data-indeling-editor]", moet: /ontbreekt/ },
  { naam: "onderdeel aanwezig", body: html(`<main><p style="font-size:32px">1.246</p><aside data-indeling-editor>Aanpassen</aside></main>`), eist: "[data-indeling-editor]", moet: null },
];

async function zelftest(browser) {
  console.log("\nZelftest: bewust kapotte pagina's moeten worden afgekeurd, een gezonde niet.");
  const ctx = await browser.newContext({ viewport: { width: BREEDTE, height: 844 } });
  const p = await ctx.newPage();
  const verzamel = luister(p);
  let mis = 0;
  for (const geval of ZELFTEST) {
    await p.unroute("**/*").catch(() => {});
    await p.route(`${NEP}/**`, (route) => {
      const url = route.request().url();
      if (url.endsWith("/api/kapot")) return route.fulfill({ status: 500, body: "kapot" });
      return route.fulfill({ status: 200, contentType: "text/html; charset=utf-8", body: geval.body });
    });
    await p.goto(`${NEP}/${encodeURIComponent(geval.naam)}`, { waitUntil: "load" });
    await p.waitForTimeout(300);
    const { fouten } = await beoordeel(p, verzamel, { kerncijfer: geval.kerncijfer ?? true, eist: geval.eist ?? null });
    const goed = geval.moet === null ? fouten.length === 0 : fouten.some((f) => geval.moet.test(f));
    if (!goed) mis += 1;
    const uitleg = geval.moet === null
      ? (fouten.length === 0 ? "goedgekeurd" : `ten onrechte afgekeurd: ${fouten.join("; ")}`)
      : (goed ? `afgekeurd (${fouten.find((f) => geval.moet.test(f))})` : `NIET afgekeurd${fouten.length ? `, wel: ${fouten.join("; ")}` : ""}`);
    console.log(`  ${goed ? "OK  " : "FOUT"}  ${geval.naam.padEnd(20)} ${uitleg}`);
  }
  await ctx.close();
  // De laptopronde: een balk van 1419 px (de oude tabbalk) op 1280 moet worden afgekeurd, een pagina
  // die past niet. Op 390 px zou de tweede ook afgekeurd worden; dat hij hier goed is, laat zien dat
  // de ronde echt op laptopbreedte meet.
  const ctxL = await browser.newContext({ viewport: DESKTOP });
  const pL = await ctxL.newPage();
  const verzamelL = luister(pL);
  for (const geval of [
    { naam: "laptop: tabbalk 1419", body: html(`<main><div style="display:flex;width:fit-content;gap:4px"><div style="width:1419px;height:40px"></div></div></main>`), moet: /zijwaartse scroll: 139px breder dan 1280px/ },
    { naam: "laptop: past", body: html(`<main><div style="width:1200px;height:40px"></div></main>`), moet: null },
  ]) {
    await pL.unroute("**/*").catch(() => {});
    await pL.route(`${NEP}/**`, (route) => route.fulfill({ status: 200, contentType: "text/html; charset=utf-8", body: geval.body }));
    await pL.goto(`${NEP}/${encodeURIComponent(geval.naam)}`, { waitUntil: "load" });
    await pL.waitForTimeout(300);
    const { fouten } = await beoordeel(pL, verzamelL, { kerncijfer: false, alleenOverloop: true });
    const goed = geval.moet === null ? fouten.length === 0 : fouten.some((f) => geval.moet.test(f));
    if (!goed) mis += 1;
    console.log(`  ${goed ? "OK  " : "FOUT"}  ${geval.naam.padEnd(20)} ${goed ? (geval.moet ? `afgekeurd (${fouten[0]})` : "goedgekeurd") : `verkeerd: ${fouten.join("; ") || "niet afgekeurd"}`}`);
  }
  await ctxL.close();
  return mis;
}

// ── Hoofdlijn ───────────────────────────────────────────────────────────────

async function main() {
  const alleenZelftest = process.argv.includes("--zelftest");
  const browser = await chromium.launch({ executablePath: CHROOM });
  let fout = 0;

  if (!alleenZelftest) {
    const lijst = schermen();
    console.log(`Rookproef op ${BASIS}, klant ${KLANT}, ${lijst.length} pagina's op ${BREEDTE}px.\n`);
    const ctx = await browser.newContext({ viewport: { width: BREEDTE, height: 844 } });
    const p = await ctx.newPage();
    const verzamel = luister(p);
    for (const [naam, url, knoppen, kerncijfer, eist] of lijst) {
      let fouten;
      try {
        verzamel();
        const { status, nietGevonden } = await ga(p, url, knoppen);
        const uitslag = await beoordeel(p, verzamel, { kerncijfer, eist });
        fouten = uitslag.fouten;
        if (status >= 500) fouten.unshift(`de pagina zelf gaf ${status}`);
        for (const k of nietGevonden) fouten.push(`knop ${k} niet gevonden: dit tabblad is niet getoetst`);
      } catch (e) {
        fouten = [`kon de pagina niet openen: ${String(e.message).slice(0, 160)}`];
      }
      // Dezelfde melding in twintig verzoeken is een bevinding.
      fouten = [...new Set(fouten)];
      fout += fouten.length > 0 ? 1 : 0;
      console.log(`  ${fouten.length === 0 ? "OK  " : "FOUT"}  ${naam}`);
      for (const f of fouten.slice(0, 8)) console.log(`          ${f}`);
      if (fouten.length > 8) console.log(`          en ${fouten.length - 8} meer`);
    }
    await ctx.close();

    const laptop = desktopSchermen();
    for (const venster of LAPTOPS) {
    console.log(`\nLaptopronde: ${laptop.length} pagina's op ${venster.width}x${venster.height}, alleen zijwaartse scroll en knoppen.\n`);
    const ctxL = await browser.newContext({ viewport: venster });
    const pL = await ctxL.newPage();
    const verzamelL = luister(pL);
    for (const [kaal, url, knoppen] of laptop) {
      const naam = `${kaal} ${venster.width}`;
      let fouten;
      try {
        verzamelL();
        const { nietGevonden } = await ga(pL, url, knoppen);
        fouten = (await beoordeel(pL, verzamelL, { kerncijfer: false, alleenOverloop: true })).fouten;
        for (const k of nietGevonden) fouten.push(`knop ${k} niet gevonden: dit tabblad is niet getoetst`);
      } catch (e) {
        fouten = [`kon de pagina niet openen: ${String(e.message).slice(0, 160)}`];
      }
      fout += fouten.length > 0 ? 1 : 0;
      console.log(`  ${fouten.length === 0 ? "OK  " : "FOUT"}  ${naam}`);
      for (const f of fouten) console.log(`          ${f}`);
    }
    await ctxL.close();
    }
  }

  const zelftestMis = await zelftest(browser);
  await browser.close();

  if (zelftestMis > 0) {
    console.log(`\n  FOUT  de zelftest keurde ${zelftestMis} geval(len) verkeerd. Dan meet de proef iets anders`);
    console.log("        dan hij beweert, en is elke OK hierboven leeg.");
    process.exit(1);
  }
  if (fout > 0) {
    console.log(`\n  ${fout} pagina('s) afgekeurd.`);
    process.exit(1);
  }
  console.log(alleenZelftest ? "\n  Zelftest in orde (alleen de zelftest gedraaid, geen pagina's)." : "\n  Elke pagina doorstond de rookproef.");
}

main().catch((e) => { console.error(e); process.exit(1); });
