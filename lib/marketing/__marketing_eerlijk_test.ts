// Test: de marketingpagina's beloven niets dat niet gebouwd is of niet draait.
// Draaien: tsx --tsconfig ./tsconfig.json lib/marketing/__marketing_eerlijk_test.ts
//
// Wat er misging (doorlichting, december 2026). De FAQ zei dat Ctrl PPC "compares the baseline to
// the measured result" (de evaluator staat niet in vercel.json en heeft nooit een hypothese
// beoordeeld), beloofde "aggregated, anonymized benchmarks ... across clients" (bestaat niet en botst
// met de verwerkersrol), en noemde Foundation "free and unlimited ... forever". De prijspagina zette
// "No Limits" boven tiers met een SOP-dekking per tier, toonde bedragen met een Offer "InStock" in de
// JSON-LD terwijl er niets te kopen valt, en de Intelligence Store liet een knop "Initialize Upgrade"
// zien. tiers.ts zette Code Oranje/Code Red op gebouwd: true omdat het "als cron draait (vercel.json)",
// terwijl vercel.json alleen de sync plant. Op /vs stonden acht genoemde concurrenten met
// prijsbeweringen zonder bron. En Microsoft Ads stond als "coming soon" terwijl de sync even ver
// gebouwd is als die van Meta en LinkedIn.
//
// Zeven delen:
//  0. De kanalen op de site zijn precies de kanalen met een sync, met het juiste voorbehoud.
//  1. Iets met gebouwd: false verschijnt nooit als beschikbaar: tierfeatures (los en in de grid),
//     modulekaarten, bundels, de rijen van /vs en de kanalenbalk dragen "Coming soon".
//  2. Zolang er geen betaalstroom is, staat bij elk bedrag dat het een indicatie is en leidt de
//     knop naar een pilotgesprek.
//  3. Wat alleen als geplande taak werkt, staat niet als draaiend zolang vercel.json hem niet plant.
//  4. Verboden beweringen staan nergens in de zichtbare tekst van de marketingbronnen (commentaar
//     telt niet mee: daar staat juist uitgelegd waarom ze weg zijn).
//  5. Een genoemde concurrent komt alleen op /vs met bron en een recente controledatum, en /vs wordt
//     dagelijks opnieuw gerenderd zodat die datum ook na de build wordt beoordeeld.
//
// Een bewering mag van de lijst in deel 4 af zodra hij waar is: zet dan in docs/marketing-claims.md
// wat er veranderd is en waar dat in de code staat.

import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import ts from "typescript";
import { ADVERTENTIEKANALEN, TIERS, ZELF_AFREKENEN_MOGELIJK, kanaalRegel, type TierFeature } from "./tiers";
import { MODULES, BUNDLES, moduleById } from "./modules";
import { STANDAARDPAKKET } from "./roi-pakket";
import { BLOG_POSTS } from "./blog-posts";
import { KILL_SHOT_ROWS, SUCCESS_TAX_EXAMPLES, toonbareVoorbeelden, type SuccessTaxExample } from "./comparison";
import { KANAAL_RUNS } from "../sync/kanaal-runs";
import { FeatureRow, TierGrid } from "../../components/marketing/tier-grid";
import { ModuleCard, BundleCard } from "../../components/marketing/intelligence-store";
import { KillShotRowBlock } from "../../components/marketing/kill-shot-row";
import { BANNER_KANALEN, TrustBanner } from "../../components/marketing/trust-banner";
import { BINNENKORT, NOG_NIET_LIVE } from "../../components/marketing/coming-soon-badge";

let passed = 0, failed = 0;
function check(label: string, cond: boolean, detail = ""): void {
  if (cond) passed += 1;
  else { failed += 1; console.error(`  FAIL  ${label}  ${detail}`); }
}

const ROOT = join(__dirname, "..", "..");
const VINKJE = /lucide-check[\s"]/;
const escape = (t: string) => t.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#x27;");
const vercel = JSON.parse(readFileSync(join(ROOT, "vercel.json"), "utf8")) as { crons?: { path: string }[] };
const gepland = new Set((vercel.crons ?? []).map((c) => c.path.split("?")[0]));
const niets = () => {};

// ── 0. de kanalen ───────────────────────────────────────────────────────────────────────────────
console.log("0. de kanalen op de site zijn de kanalen met een sync");
const metSync = new Set(["google", ...Object.keys(KANAAL_RUNS)]);
const opSite = new Set(ADVERTENTIEKANALEN.map((k) => k.familie as string));
check("elk kanaal met een sync staat op de site", [...metSync].every((f) => opSite.has(f)), `sync: ${[...metSync]}, site: ${[...opSite]}`);
check("de site noemt geen kanaal zonder sync", [...opSite].every((f) => metSync.has(f)), `sync: ${[...metSync]}, site: ${[...opSite]}`);
for (const k of ADVERTENTIEKANALEN) {
  if (k.familie === "google") continue;
  const sync = join(ROOT, "lib", k.familie, "sync.ts");
  const ongetest = existsSync(sync) && readFileSync(sync, "utf8").includes("LIVE-ONGETEST");
  check(`${k.naam}: voorbehoud volgt lib/${k.familie}/sync.ts`, !ongetest || k.nogNietLiveGetest, `nogNietLiveGetest = ${k.nogNietLiveGetest}`);
}
const foundation = TIERS.find((t) => t.licentie === "basis");
check("Foundation toont de kanaalregel", !!foundation?.features.some((f) => f.tekst === kanaalRegel() && f.gebouwd));
for (const k of ADVERTENTIEKANALEN.filter((x) => x.nogNietLiveGetest)) {
  check(`kanaalregel noemt het voorbehoud voor ${k.naam}`, /not yet tested on a live account/.test(kanaalRegel()) && kanaalRegel().includes(`${k.naam.replace(/ Ads$/, "")}`), kanaalRegel());
}
check("kanaalregel: de tekst op de kaart",
  kanaalRegel() === "Google Ads, Meta Ads, LinkedIn Ads, and Microsoft Ads (Meta, LinkedIn, and Microsoft: built, not yet tested on a live account)",
  kanaalRegel());
check("kanaalregel zonder ongeteste kanalen: geen voorbehoud",
  kanaalRegel([{ familie: "google", naam: "Google Ads", nogNietLiveGetest: false }]) === "Google Ads");

// ── 1. gebouwd: false nooit als beschikbaar ─────────────────────────────────────────────────────
console.log("1. wat niet gebouwd is, toont nooit als beschikbaar");
const alleFeatures: TierFeature[] = TIERS.flatMap((t) => [...t.features, t.rapportage]);
check("er zijn features met gebouwd: false om te toetsen", alleFeatures.some((f) => !f.gebouwd));
for (const f of alleFeatures) {
  const html = renderToStaticMarkup(createElement(FeatureRow, { feature: f }));
  if (f.gebouwd) {
    check(`gebouwd met vinkje: ${f.tekst}`, VINKJE.test(html) && !html.includes(BINNENKORT), html);
  } else {
    check(`niet gebouwd zonder vinkje: ${f.tekst}`, !VINKJE.test(html), html);
    check(`niet gebouwd met "${BINNENKORT}": ${f.tekst}`, html.includes(BINNENKORT), html);
  }
}

// De echte grid: elke <li> waarin een niet-gebouwde feature staat, draagt het label en geen vinkje.
const grid = renderToStaticMarkup(createElement(TierGrid, { tiers: TIERS, foundationOpen: true }));
const regels = grid.split("<li").slice(1).map((r) => r.slice(0, r.indexOf("</li>")));
let nietGebouwdGezien = 0;
for (const f of alleFeatures) {
  const regel = regels.find((r) => r.includes(escape(f.tekst)));
  if (!regel) continue; // achter "+N more": niet zichtbaar, dus ook niet als beschikbaar getoond
  if (!f.gebouwd) {
    nietGebouwdGezien += 1;
    check(`grid: "${f.tekst}" zonder vinkje`, !VINKJE.test(regel), regel);
    check(`grid: "${f.tekst}" met "${BINNENKORT}"`, regel.includes(BINNENKORT), regel);
  }
}
check("grid toont minstens een niet-gebouwde feature (anders toetst dit niets)", nietGebouwdGezien > 0);
check('grid zegt nergens "Unlimited"', !/unlimited/i.test(grid));

// Modulekaarten: de store rendert ze pas na een klik open, dus los, met lege handlers.
check("er zijn modules met gebouwd: false om te toetsen", MODULES.some((m) => !m.gebouwd));
for (const mod of MODULES) {
  const html = renderToStaticMarkup(createElement(ModuleCard, {
    mod, selected: false, lockedByBundle: false, godViewTier: null, infoOpen: false,
    onToggle: niets, onSelectGodViewTier: niets, onToggleInfo: niets, onReadMore: niets,
  }));
  check(`module ${mod.naam}: "${BINNENKORT}" alleen als niet gebouwd`, html.includes(BINNENKORT) === !mod.gebouwd, html.slice(0, 300));
}
const godView = moduleById("god-view");
if (godView && !godView.gebouwd) {
  check("God View: omschrijving begint met 'Planned'", /^Planned\b/.test(godView.omschrijving), godView.omschrijving);
  check("God View: detail begint met 'Planned'", /^Planned\b/.test(godView.detail), godView.detail.slice(0, 80));
}

// Bundels: een bundel met een niet-gebouwde module erin is zelf niet beschikbaar.
for (const bundle of BUNDLES) {
  const nietGebouwd = bundle.moduleIds.some((id) => !moduleById(id)?.gebouwd);
  const html = renderToStaticMarkup(createElement(BundleCard, { bundle, active: false, onToggle: niets }));
  check(`bundel ${bundle.naam}: "${BINNENKORT}" alleen met een niet-gebouwde module`, html.includes(BINNENKORT) === nietGebouwd, html.slice(0, 300));
}
check("minstens een bundel met een niet-gebouwde module (anders toetst dit niets)",
  BUNDLES.some((b) => b.moduleIds.some((id) => !moduleById(id)?.gebouwd)));

// De rijen van /vs: zelfde regel, en een niet-gebouwde rij die toch gerenderd wordt, moet het label dragen.
for (const row of KILL_SHOT_ROWS) {
  const html = renderToStaticMarkup(createElement(KillShotRowBlock, { row }));
  check(`/vs-rij ${row.label}: "${BINNENKORT}" alleen als niet gebouwd`, html.includes(BINNENKORT) === !row.gebouwd, html.slice(0, 300));
}
{
  const proef = renderToStaticMarkup(createElement(KillShotRowBlock, { row: { ...KILL_SHOT_ROWS[0], gebouwd: false } }));
  check("/vs-rij: een niet-gebouwde rij draagt het label (proef)", proef.includes(BINNENKORT));
}

// De kanalenbalk: per chip het juiste label.
const banner = renderToStaticMarkup(createElement(TrustBanner));
const chips = banner.split("data-kanaal=").slice(1);
check("kanalenbalk: elke chip gerenderd", chips.length === BANNER_KANALEN.length, `${chips.length} van ${BANNER_KANALEN.length}`);
for (const k of BANNER_KANALEN) {
  const chip = chips.find((c) => c.startsWith(`"${escape(k.naam)}"`)) ?? "";
  const verwacht = !k.gebouwd ? BINNENKORT : k.nogNietLiveGetest ? NOG_NIET_LIVE : null;
  check(`kanalenbalk ${k.naam}: ${verwacht ?? "zonder label"}`,
    verwacht === null ? !chip.includes(BINNENKORT) && !chip.includes(NOG_NIET_LIVE) : chip.includes(verwacht), chip.slice(0, 200));
}

// ── 2. bedragen zonder betaalstroom ─────────────────────────────────────────────────────────────
console.log("2. zonder betaalstroom zijn bedragen een indicatie");
if (!ZELF_AFREKENEN_MOGELIJK) {
  const geprijsd = TIERS.filter((t) => t.vanafPerMaand !== null && t.vanafPerMaand > 0).length;
  const indicaties = grid.split("Indicative pilot price").length - 1;
  check("elk bedrag in de grid draagt de indicatieregel", indicaties === geprijsd, `${indicaties} van ${geprijsd}`);
  const betaald = TIERS.filter((t) => t.licentie !== "basis").length;
  const pilot = grid.split("Talk to us about a pilot").length - 1;
  check("elke betaalde kaart leidt naar een pilotgesprek", pilot === betaald, `${pilot} van ${betaald}`);
}

// ── 3. wat een geplande taak nodig heeft, draait pas als hij gepland is ────────────────────────
console.log("3. features die een cron nodig hebben, volgen vercel.json");
const codeRood = alleFeatures.find((f) => /code red/i.test(f.tekst));
check("Code Red staat in de tiers", !!codeRood);
if (codeRood && !gepland.has("/api/cron/evaluate-code-rood")) {
  check("Code Red niet als gebouwd zolang evaluate-code-rood niet gepland is", !codeRood.gebouwd, codeRood.tekst);
}
if (!gepland.has("/api/cron/trigger-sops")) {
  // De ROI-calculator rekent met een cadans; zonder planning moet die als bedoeld te lezen zijn.
  for (const a of STANDAARDPAKKET.filter((x) => /x\d+\/mo/.test(x.beschrijving))) {
    check(`ROI-pakket "${a.naam}": cadans als bedoelde planning`, /once scheduling is switched on/.test(a.beschrijving), a.beschrijving);
  }
  check("ROI-pakket heeft items met een cadans (anders toetst dit niets)", STANDAARDPAKKET.some((x) => /x\d+\/mo/.test(x.beschrijving)));
}
if (!gepland.has("/api/cron/evaluate-hypotheses")) {
  // Een gepubliceerde blogpost die Ctrl PPC's "measured outcome" noemt, zegt erbij dat de evaluatie
  // nog niet aanstaat: er is nog geen enkele uitkomst gemeten.
  const metUitkomst = BLOG_POSTS.filter((p) => p.published !== false && /measured outcome/i.test(p.inhoud.join(" ")));
  check("er is een gepubliceerde post over gemeten uitkomsten (anders toetst dit niets)", metUitkomst.length > 0);
  for (const p of metUitkomst) {
    check(`blog ${p.slug}: "measured outcome" met het voorbehoud`, /not switched on yet/i.test(p.inhoud.join(" ")), p.slug);
  }
}

// ── 4. verboden beweringen in de zichtbare tekst ───────────────────────────────────────────────
console.log("4. verboden beweringen in de marketingbronnen");

/**
 * Commentaar weg, met de TypeScript-compiler zelf: hij weet wat een string, JSX-tekst of commentaar
 * is. Een eigen regex haalde " // " ook binnen een string weg (en "/*" in een string kon een heel
 * blok wegslikken), waardoor "today's terms // free forever" in zichtbare tekst onopgemerkt bleef.
 */
function zonderCommentaar(bron: string, bestand = "x.tsx"): string {
  return ts.transpileModule(bron, {
    fileName: bestand,
    compilerOptions: { removeComments: true, jsx: ts.JsxEmit.Preserve, target: ts.ScriptTarget.ESNext, module: ts.ModuleKind.ESNext },
  }).outputText;
}

// Elke zin met zijn reden; de bron staat in docs/marketing-claims.md.
const VERBODEN: { zin: RegExp; reden: string }[] = [
  { zin: /forever/i, reden: "geen voorwaarde draagt 'voor altijd'; Foundation heeft een launch-cap" },
  { zin: /unlimited/i, reden: "SOP-dekking per tier en de Foundation-cap zijn grenzen" },
  { zin: /no limits/i, reden: "idem: er zijn grenzen per tier" },
  { zin: /no account limit/i, reden: "idem; wat klopt is 'no fee per account'" },
  { zin: /across clients/i, reden: "geen data over klanten heen; botst met de verwerkersrol" },
  { zin: /across (all|every) (connected )?agenc/i, reden: "data van bureaus bundelen botst met de verwerkersrol en mogelijk met de API-voorwaarden" },
  { zin: /pooled across/i, reden: "idem" },
  { zin: /compares the baseline/i, reden: "de evaluator is niet gepland en heeft nooit gedraaid" },
  { zin: /confirms what (actually )?happened/i, reden: "idem: niets bevestigt een uitkomst zolang de evaluator niet draait" },
  { zin: /every outcome is recorded/i, reden: "idem: er is nog geen enkele uitkomst gemeten" },
  { zin: /remember(s|ing|ed)? what worked/i, reden: "idem: 'what worked' is een gemeten uitkomst" },
  { zin: /learns from what happened/i, reden: "idem" },
  { zin: /outcome is remembered/i, reden: "idem" },
  { zin: /we see what (actually )?changed/i, reden: "het vergelijken met de wijzigingshistorie is deel van de evaluator" },
  { zin: /automatic detection/i, reden: "analyses draaien op verzoek, niet gepland" },
  { zin: /runs on every SOP analysis/i, reden: "analyses draaien op verzoek, niet gepland" },
  { zin: /Auto-SOP/i, reden: "/api/cron/trigger-sops staat niet in vercel.json; niets draait vanzelf" },
  { zin: /runs continuously/i, reden: "idem" },
  { zin: /continuous anomaly/i, reden: "idem" },
  { zin: /automatic SOP/i, reden: "idem; ook als ontkenning op Foundation suggereert het dat Core het wel heeft" },
  { zin: /\bBing\b/, reden: "heet Microsoft Ads, en stond als 'coming soon' terwijl de sync gebouwd is" },
  { zin: /Microsoft[^."]{0,40}(coming soon|in development)/i, reden: "de Microsoft-sync is even ver als die van Meta en LinkedIn" },
  { zin: /schema\.org\/InStock/, reden: "er is niets te koop zonder betaalstroom" },
  { zin: /Initialize Upgrade/i, reden: "suggereert een aankoop zonder betaalstroom" },
];
// Genoemde concurrenten alleen via SUCCESS_TAX_EXAMPLES (met bron en datum), dus niet los in de tekst.
const CONCURRENTEN = /\b(Optmyzr|Opteo|Adalysis|Triple Whale|Madgicx|Skai|Revealbot|Northbeam)\b/;

function bestanden(dir: string, uit: string[] = []): string[] {
  for (const e of readdirSync(dir)) {
    const p = join(dir, e);
    if (statSync(p).isDirectory()) bestanden(p, uit);
    else if (/\.tsx?$/.test(e) && !/(__.*_test|\.test)\.tsx?$/.test(e)) uit.push(p);
  }
  return uit;
}
const BRONNEN = [
  ...bestanden(join(ROOT, "app", "(marketing)")),
  ...bestanden(join(ROOT, "components", "marketing")),
  ...bestanden(join(ROOT, "lib", "marketing")),
];
check("marketingbronnen gevonden", BRONNEN.length > 20, String(BRONNEN.length));
for (const pad of BRONNEN) {
  const tekst = zonderCommentaar(readFileSync(pad, "utf8"), pad);
  const kort = pad.slice(ROOT.length + 1);
  for (const v of VERBODEN) {
    const m = tekst.match(v.zin);
    check(`${kort}: geen "${v.zin.source}" (${v.reden})`, !m, m ? tekst.slice(Math.max(0, (m.index ?? 0) - 60), (m.index ?? 0) + 60) : "");
  }
  if (!pad.endsWith(join("lib", "marketing", "comparison.ts"))) {
    const m = tekst.match(CONCURRENTEN);
    check(`${kort}: geen genoemde concurrent buiten comparison.ts`, !m, m?.[0] ?? "");
  }
}

// De stripper zelf: commentaar valt weg, tekst en URL's blijven staan, ook met commentaartekens erin.
check("stripper: regelcommentaar weg", !zonderCommentaar("// forever\nconst a = 1;").includes("forever"));
check("stripper: blokcommentaar weg", !zonderCommentaar("const x = <div>{/* forever */}<p>x</p></div>;").includes("forever"));
check("stripper: staartcommentaar weg", !zonderCommentaar("const a = 1; // forever").includes("forever"));
check("stripper: tekst blijft", zonderCommentaar('const t = "free forever";').includes("forever"));
check("stripper: URL blijft", zonderCommentaar('const u = "https://x.test/a";').includes("https://x.test/a"));
check("stripper: ' // ' in een string blijft", zonderCommentaar('const t = "today\'s terms // free forever";').includes("forever"));
check("stripper: '/*' in een string slikt niets in", zonderCommentaar('const a = "/*";\nconst b = "free forever";\nconst c = "*/";').includes("forever"));
check("stripper: JSX-tekst blijft", zonderCommentaar("const x = <p>free forever</p>;").includes("forever"));
check("stripper: template blijft", zonderCommentaar("const t = `free ${1} forever`;").includes("forever"));

// ── 5. genoemde concurrenten alleen met bron en recente controle ───────────────────────────────
console.log("5. vergelijkende beweringen met bron en datum");
const vandaag = new Date("2026-12-04T12:00:00Z");
const goed: SuccessTaxExample = { platform: "X", mechanism: "m", example: "e", bron: "https://x.test/pricing", gecontroleerdOp: "2026-11-20" };
check("met bron en recente datum: getoond", toonbareVoorbeelden([goed], vandaag).length === 1);
check("zonder https-bron: niet getoond", toonbareVoorbeelden([{ ...goed, bron: "" }], vandaag).length === 0);
check("zonder geldige datum: niet getoond", toonbareVoorbeelden([{ ...goed, gecontroleerdOp: "augustus" }], vandaag).length === 0);
check("controle ouder dan 180 dagen: niet getoond", toonbareVoorbeelden([{ ...goed, gecontroleerdOp: "2026-05-01" }], vandaag).length === 0);
check("controle in de toekomst: niet getoond", toonbareVoorbeelden([{ ...goed, gecontroleerdOp: "2027-01-01" }], vandaag).length === 0);
for (const v of SUCCESS_TAX_EXAMPLES) {
  check(`${v.platform}: bron is https`, /^https:\/\//.test(v.bron), v.bron);
  check(`${v.platform}: datum JJJJ-MM-DD`, /^\d{4}-\d{2}-\d{2}$/.test(v.gecontroleerdOp), v.gecontroleerdOp);
}
// /vs leest geen cookies of headers en wordt dus bij de build gerenderd; zonder revalidate zou de
// 180-dagengrens alleen bij de build beoordeeld worden.
const vs = readFileSync(join(ROOT, "app", "(marketing)", "vs", "page.tsx"), "utf8");
const rv = vs.match(/^export const revalidate = (\d+);$/m);
check("/vs: export const revalidate met een letterlijk getal", !!rv);
check("/vs: hooguit een dag tussen twee renders", !!rv && Number(rv[1]) > 0 && Number(rv[1]) <= 86_400, rv?.[1] ?? "");

console.log(`\n${passed} geslaagd, ${failed} mislukt`);
if (failed > 0) process.exit(1);
