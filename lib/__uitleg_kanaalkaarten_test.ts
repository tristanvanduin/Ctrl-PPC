// De informatieteksten op de kanaalkaarten (tabellen en analyses) staan achter een i-knop, niet als
// losse alinea of subregel (besluit eigenaar, 7 december 2026: "Ik wil ook alle informatie teksten
// achter een 'i' hebben. Zeker op mobiel neemt het teveel ruimte in beslag.").
// Draaien: tsx --tsconfig ./tsconfig.json lib/__uitleg_kanaalkaarten_test.ts
//
// Per omgebouwd bestand legt deze test vast dat elke uitlegtekst via Uitleg loopt
// (components/ui/uitleg.tsx: `<Uitleg>`, `<UitlegKop uitleg=...>`, of de prop `uitleg` van
// CollapsiblePanel, die zelf Uitleg rendert) en dat dezelfde tekst niet ook nog los in het bestand
// staat. Een bronbestandtoets, geen render: deze kaarten halen hun eigen data op.
//
// Wat bewust zichtbaar bleef (samenvattingszinnen, lege staten met reden, het voorbehoud bij de
// geokaarten, de factoruitleg in de onderbouwing van health-badge) staat onderaan: ook dat is een
// besluit, en een latere ronde moet het niet per ongeluk wegstoppen.

import { readFileSync } from "node:fs";
import { join } from "node:path";

let passed = 0, failed = 0;
function check(label: string, cond: boolean, detail = ""): void {
  if (cond) passed += 1;
  else { failed += 1; console.error(`  FAIL  ${label}  ${detail}`); }
}

const wortel = join(import.meta.dirname, "..");
const lees = (pad: string) => readFileSync(join(wortel, pad), "utf8");
const plat = (s: string) => s.replace(/\s+/g, " ");
/** De bron zonder regelcommentaar en JSX-commentaar: de kop van een bestand mag de tekst noemen. */
const zonderCommentaar = (s: string) => s.replace(/^\s*\/\/.*$/gm, "").replace(/\{\/\*[\s\S]*?\*\/\}/g, "");

/** Alle tekst die in dit bestand achter een i staat. */
function uitlegBlokken(bron: string): string[] {
  const uit: string[] = [];
  for (const m of bron.matchAll(/<Uitleg\b[^>]*>([\s\S]*?)<\/Uitleg>/g)) uit.push(m[1]);
  for (const m of bron.matchAll(/\buitleg="([^"]*)"/g)) uit.push(m[1]);
  for (const m of bron.matchAll(/\buitleg=\{<>([\s\S]*?)<\/>\}/g)) uit.push(m[1]);
  return uit.map(plat);
}

const OMGEBOUWD: { bestand: string; teksten: string[] }[] = [
  { bestand: "components/dashboard/video-placements.tsx", teksten: [
    "Uit te sluiten in Google Ads via de campagne → Content → Uitsluitingen",
    "Dit dashboard doet het niet automatisch",
  ] },
  { bestand: "components/dashboard/video-performance.tsx", teksten: ["bereik en kijkgedrag — niet op klikken of CPA"] },
  { bestand: "components/dashboard/channel-video-performance.tsx", teksten: ["bereik en kijkgedrag — niet op klikken of CPA"] },
  { bestand: "components/dashboard/creative-performance.tsx", teksten: [
    "Deterministisch afgeleid uit de creative-prestaties",
  ] },
  { bestand: "components/dashboard/creative-deep-dive.tsx", teksten: [
    "CTR-traject per creative over de maanden",
    "het gewicht trekken",
    "performance-label (BEST/LOW)",
  ] },
  { bestand: "components/dashboard/geo-channel-matrix.tsx", teksten: [
    "Kleur toont {metric.label} ten opzichte van het account",
    "Blauw is beter dan gemiddeld, rood slechter.",
    "Kanaalverdeling per land levert Google niet voor Performance Max",
  ] },
  { bestand: "components/dashboard/channel-gap-card.tsx", teksten: [
    "Op basis van vergelijkbare accounts in hetzelfde segment (God View, anoniem)",
  ] },
  { bestand: "components/dashboard/search-term-analysis-tab.tsx", teksten: [
    "AI beoordeelt alle zoektermen met clicks op relevantie.",
  ] },
];

for (const { bestand, teksten } of OMGEBOUWD) {
  console.log(bestand);
  const bron = lees(bestand);
  const vlak = plat(zonderCommentaar(bron));
  const blokken = uitlegBlokken(bron);
  // Een bestand met alleen een CollapsiblePanel-prop importeert Uitleg niet zelf: het paneel doet dat.
  const viaPaneel = /\buitleg=/.test(bron) && !/<Uitleg\b|<UitlegKop\b/.test(bron);
  check(`${bestand}: gebruikt Uitleg uit components/ui/uitleg`,
    viaPaneel ? /from "@\/components\/ui\/disclosure"/.test(bron) : /from "@\/components\/ui\/uitleg"/.test(bron));
  for (const t of teksten) {
    const tp = plat(t);
    check(`${bestand}: "${t}" staat achter de i`, blokken.some((b) => b.includes(tp)), blokken.join(" | ").slice(0, 300));
    check(`${bestand}: "${t}" staat er maar één keer (geen losse uitlegalinea meer)`,
      vlak.split(tp).length - 1 === 1, String(vlak.split(tp).length - 1));
  }
  // Geen lang title-attribuut als uitleg: onbereikbaar op een telefoon.
  check(`${bestand}: geen title-tooltip met de PMax-uitleg`, !/title="Kanaalverdeling per land/.test(bron));
}

console.log("bewust zichtbaar gebleven");
{
  const zichtbaar: [string, string][] = [
    ["components/dashboard/video-placements.tsx", "Uitsluiten geeft dat budget terug"],
    ["components/dashboard/video-placements.tsx", "Google geeft daar geen kosten of conversies bij"],
    ["components/dashboard/creative-deep-dive.tsx", "kandidaat om te verversen"],
    ["components/dashboard/creative-performance.tsx", 'subtitle="top op kosten, laatste 6 maanden"'],
    ["components/dashboard/channel-gap-card.tsx", "mediane CPA"],
    ["components/dashboard/geo-channel-matrix.tsx", "Nog geen land×kanaal-data."],
    // Het referentiecijfer van de kleurschaal is een cijfer: bij de legenda, niet in de bubbel.
    ["components/dashboard/geo-channel-matrix.tsx", "{metric.fmt(reference)}"],
    // De wachttijd is status bij een lopende actie; start- en analysestaat noemen dezelfde bandbreedte.
    // Eén bron voor de duur (ZOEKTERMANALYSE_DUUR, lib/sop-start.ts), ook in de bevestiging.
    ["components/dashboard/search-term-analysis-tab.tsx", "Dit duurt {ZOEKTERMANALYSE_DUUR}"],
    ["components/dashboard/search-term-analysis-tab.tsx", "`Duurt ${ZOEKTERMANALYSE_DUUR}`"],
    ["components/dashboard/geo-empty-state.tsx", "data-venster-uitleg>{voorbehoudUitleg}</p>"],
    ["components/dashboard/geo-map-card.tsx", "data-venster-uitleg>{toevoegingUitleg}</p>"],
  ];
  for (const [bestand, t] of zichtbaar) {
    const bron = lees(bestand);
    check(`${bestand}: "${t}" staat nog op het scherm`, bron.includes(t) && !uitlegBlokken(bron).some((b) => b.includes(plat(t))));
  }
}

{
  const bron = lees("components/dashboard/search-term-analysis-tab.tsx");
  check("zoektermanalyse: geen afwijkende wachttijd meer (30-60 s)", !/30-60 seconden/.test(bron));
  const matrix = lees("components/dashboard/geo-channel-matrix.tsx");
  check("land x kanaal: het referentiecijfer staat niet in de uitleg-bubbel",
    !uitlegBlokken(matrix).some((b) => b.includes("metric.fmt(reference)")));
}

console.log(`\n${passed} geslaagd, ${failed} mislukt`);
if (failed > 0) process.exit(1);
