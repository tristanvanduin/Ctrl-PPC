// De informatieteksten van Bevindingen (ook Inzichten, Taken en de SOP-knoppen), God View, Vandaag,
// Portfolio, Klanten, chat, Second opinion en het Code Rood-dossier staan achter een i-knop (Uitleg, components/ui/uitleg.tsx), niet als losse
// alinea (besluit eigenaar, 7 december 2026: "Ik wil ook alle informatie teksten achter een 'i'
// hebben. Zeker op mobiel neemt het teveel ruimte in beslag.").
// Draaien: tsx --tsconfig ./tsconfig.json lib/__uitleg_bevindingen_godview_test.ts
//
// Per omgebouwd bestand: de uitlegtekst staat er nog precies een keer, en wel BINNEN een
// <Uitleg>...</Uitleg>, in de prop `uitleg=` van Sectie/CollapsiblePanel (die via Uitleg loopt,
// zie lib/__uitleg_koppen_test.ts), of in een veld `uitleg:` van een tabel die via <Uitleg> rendert
// (de banden van Vandaag; dat die tabel echt in een Uitleg belandt, toetst een aparte regel hieronder). Een terugval naar een zichtbare <p> onder de titel faalt hier.
// En wat zichtbaar hoort te blijven (samenvattingszin, lege staat met actie, waarschuwing, de
// dekking van de audit, de sortering van de aanbevelingen) staat er nog buiten een Uitleg.

import { readFileSync } from "node:fs";
import { join } from "node:path";

let passed = 0, failed = 0;
function check(label: string, cond: boolean, detail = ""): void {
  if (cond) passed += 1;
  else { failed += 1; console.error(`  FAIL  ${label}  ${detail}`); }
}

const wortel = join(import.meta.dirname, "..");
const lees = (pad: string) => readFileSync(join(wortel, pad), "utf8");

/** Waar staat `fragment`: in een Uitleg-blok, in een `uitleg=`-prop, of erbuiten? */
function plek(bron: string, index: number): "uitleg" | "prop" | "zichtbaar" {
  const voor = bron.slice(0, index);
  const regelStart = voor.lastIndexOf("\n") + 1;
  if (/\buitleg[=:]/.test(bron.slice(regelStart, index))) return "prop";
  const open = voor.lastIndexOf("<Uitleg");
  const dicht = voor.lastIndexOf("</Uitleg>");
  return open > dicht ? "uitleg" : "zichtbaar";
}

function tellingen(bron: string, fragment: string): number[] {
  const uit: number[] = [];
  for (let i = bron.indexOf(fragment); i >= 0; i = bron.indexOf(fragment, i + 1)) uit.push(i);
  return uit;
}

const ACHTER_I: Array<[string, string[]]> = [
  ["components/insights/hypotheses-block.tsx", ["Accepteren zet alle gekoppelde taken door naar sprintplanning"]],
  ["components/insights/proposal-queue.tsx", ["Voorstellen uit de losse analyses en signaal-detecties"]],
  ["components/insights/recommendations-block.tsx", ["Concrete acties op basis van campagne-analyse en SOP-methodiek"]],
  ["components/insights/insights-block.tsx", [
    "Automatisch geanalyseerd op basis van API data en SOP-methodiek",
    "AI-analyse-inzichten uit de SOP-analyses",
  ]],
  ["components/insights/tasks-block.tsx", [
    "Automatisch gegenereerd op basis van resultaten",
    "Analysechecklist op basis van de ${BRAND_NAME}-SOP",
  ]],
  ["components/insights/sop-trigger-buttons.tsx", ["Klik op een analyse om deze handmatig uit te voeren"]],
  ["components/today/today-feed.tsx", [
    "Rood: tracking/sync kapot",
    "Oranje: beslissing nodig",
    "Geel: optimalisatiekans",
    "Door de data voorbereid",
    "Geen brand, kan wachten",
    "Dezelfde feed, gefilterd op deadline vandaag of verlopen",
  ]],
  ["components/insights/standalone-analyses.tsx", ["Deterministisch voorgerekend, door het model verwoord"]],
  ["components/insights/meta-creative-analyses.tsx", ["Losse creative-analyses; vereisen gesyncte Meta-data"]],
  ["components/terminal/agency-god-view.tsx", [
    "Eén samenhangend verhaal uit de meest recente eindconclusies",
    "waar zit het churnrisico (Code Rood/Amber) geconcentreerd",
    "Eigen portfolio, gesegmenteerd op bedrijfsmodel en niche",
  ]],
  ["components/terminal/god-view-premium.tsx", [
    "Hoe presteert een account t.o.v. vergelijkbare accounts bij ANDERE bureaus",
    "Segmenten onder de drempel tonen bewust geen telling",
  ]],
  ["components/terminal/trackrecord-view.tsx", ["Uitgesplitst naar waar de hypothese vandaan kwam"]],
  ["components/terminal/decision-terminal.tsx", ["Vers berekend, niet opgeslagen"]],
  ["components/portfolio/portfolio-scoreboard.tsx", ["Op de specialist-as kan een account bij meer mensen horen"]],
  ["app/(app)/clients/page.tsx", ["Kies een account om het dashboard te openen"]],
  ["components/chat/chat-drawer.tsx", ["tokens context"]],
  ["components/dashboard/second-opinion-view.tsx", [
    "-template.`",
    "Per controlepunt een oordeel met de reden erbij",
    "Een audit loopt de controlepunten van het audit-template langs",
  ]],
  ["components/dashboard/code-rood-dossier.tsx", ["Nog geen automatisch aanvalsplan"]],
];

const ZICHTBAAR: Array<[string, string]> = [
  ["components/insights/recommendations-block.tsx", "gesorteerd op ICE score"],
  ["components/insights/recommendations-block.tsx", "-aanbevelingen. Draai de"],
  ["components/terminal/agency-god-view.tsx", "Nog geen portfolio-synthese"],
  ["components/terminal/god-view-premium.tsx", "Altijd geaggregeerd en anoniem."],
  ["components/terminal/god-view-teaser.tsx", "Voorbeeldcijfers hierboven"],
  ["components/terminal/god-view-premium-teaser.tsx", "Voorbeeldcijfers — geen echte data"],
  ["components/terminal/trackrecord-view.tsx", "hypotheses die voorgesteld zijn"],
  ["components/insights/task-impact-reminder.tsx", "tijd om de impact te meten"],
  ["components/today/wachtende-voorstellen.tsx", "alle kanalen"],
  ["components/portfolio/portfolio-scoreboard.tsx", "alleen deze as"],
  ["components/chat/chat-drawer.tsx", "Stel een vraag over de cijfers van"],
  ["components/dashboard/second-opinion-view.tsx", "niet uit accountdata"],
  ["components/adoptie/code-rood-paneel.tsx", "geen open meldingen"],
  // De bediening blijft zichtbaar: zonder die zin weet je niet dat een inzicht een filter is.
  ["components/insights/insights-block.tsx", "Klik om aanbevelingen en taken te filteren"],
  // Waarom je een analyse niet kunt starten, moet je zien zonder te zoeken.
  ["components/insights/sop-trigger-buttons.tsx", "{beleid.reden}"],
  // De sortering bepaalt hoe je een band leest.
  ["components/today/today-feed.tsx", "gesorteerd op € risico"],
  ["components/today/today-feed.tsx", "gesorteerd op impact & ICE"],
  ["components/today/today-feed.tsx", "{b.sortering}"],
];

console.log("achter de i");
for (const [pad, fragmenten] of ACHTER_I) {
  const bron = lees(pad);
  check(`${pad}: importeert Uitleg of geeft de uitleg aan een kop met uitleg-prop`,
    bron.includes('from "@/components/ui/uitleg"') || /\buitleg=/.test(bron));
  for (const f of fragmenten) {
    const plekken = tellingen(bron, f);
    check(`${pad}: "${f}" staat er precies een keer`, plekken.length === 1, `${plekken.length}x`);
    for (const i of plekken) {
      const p = plek(bron, i);
      check(`${pad}: "${f}" staat achter de i`, p === "uitleg" || p === "prop", p);
    }
  }
}

console.log("blijft zichtbaar");
for (const [pad, f] of ZICHTBAAR) {
  const bron = lees(pad);
  const plekken = tellingen(bron, f);
  check(`${pad}: "${f}" bestaat`, plekken.length > 0);
  check(`${pad}: "${f}" staat niet achter de i`, plekken.some((i) => plek(bron, i) === "zichtbaar"));
}

console.log("Vandaag: de kleurdefinities staan achter de i bij de band, niet als losse kaart");
{
  const feed = lees("components/today/today-feed.tsx");
  check("de kaart 'Wanneer kleurt het?' is weg", !feed.includes("Wanneer kleurt het?"));
  const i = feed.indexOf("{b.uitleg}");
  check("het veld uitleg van een band rendert binnen <Uitleg>", i >= 0 && plek(feed, i) === "uitleg");
  const j = feed.indexOf("{b.sortering}");
  check("de sortering van een band rendert buiten een Uitleg", j >= 0 && plek(feed, j) === "zichtbaar");
}

console.log("data-merktekens die de browserpoorten lezen");
check("wachtende voorstellen houdt data-wachtend-per-klant",
  lees("components/today/wachtende-voorstellen.tsx").includes("data-wachtend-per-klant="));

console.log("de zelftest van de plekbepaling");
check("een <p> met uitleg leest als zichtbaar",
  plek('<h3>T</h3>\n<p className="x">Uitleg hier</p>', 22) === "zichtbaar");
check("binnen <Uitleg> leest als uitleg",
  plek('<h3>T<Uitleg label="x">Uitleg hier</Uitleg></h3>', 23) === "uitleg");
check("na </Uitleg> leest als zichtbaar",
  plek('<Uitleg label="x">a</Uitleg>\n<p>Uitleg hier</p>', 32) === "zichtbaar");
check("een uitleg-prop leest als prop", plek('  uitleg="Uitleg hier"', 10) === "prop");
check("een uitleg-veld leest als prop", plek('  { uitleg: "Uitleg hier" }', 14) === "prop");
check("een ander veld leest als zichtbaar", plek('  { label: "Uitleg hier" }', 13) === "zichtbaar");

console.log(`\n${passed} geslaagd, ${failed} mislukt`);
if (failed > 0) process.exit(1);
