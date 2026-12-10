// Hoeveel segmenten de verdeelring en zijn legenda tonen (components/dashboard/campaign-type-split.tsx).
// Geen IO. Draaien: tsx lib/__ringsegmenten_test.ts
//
// WAAROM DEZE TEST BESTAAT
//
// Bij de uitsplitsing per campagne kreeg elke campagne een segment in beide ringen en een regel in de
// legenda. De demo heeft er zes; een echte klant met 25 campagnes gaf een schermhoge kaart, en de rij
// met de maandgrafieken rekte mee. Nu: boven MAX_SEGMENTEN de grootste MAX_SEGMENTEN - 1 plus "Overig".
// De tabel in de uitklap blijft volledig. En de ring en de legenda moeten die begrensde lijst
// gebruiken, niet de volledige: dat legt het tweede deel tegen de bron.

import { readFileSync } from "node:fs";
import { join } from "node:path";
import * as ring from "../components/dashboard/campaign-type-split";

let passed = 0, failed = 0;
function check(label: string, cond: boolean, detail = ""): void {
  if (cond) passed += 1;
  else { failed += 1; console.error(`  FAIL  ${label}  ${detail}`); }
}

type Seg = { networkType: string; cost: number; conversions: number };
const r = ring as unknown as { topMetOverig?: (s: Seg[]) => { networkType: string; label: string | null; cost: number; conversions: number; overig: boolean; aantal: number }[]; MAX_SEGMENTEN?: number; OVERIG?: string };
const maak = (n: number): Seg[] => Array.from({ length: n }, (_, i) => ({ networkType: `campagne ${i + 1}`, cost: 1000 - i * 10, conversions: 25 - (i % 5) }));

console.log("topMetOverig");
check("topMetOverig bestaat", typeof r.topMetOverig === "function");
check("MAX_SEGMENTEN is 6", r.MAX_SEGMENTEN === 6, String(r.MAX_SEGMENTEN));
if (r.topMetOverig) {
  const vijfentwintig = maak(25);
  const uit = r.topMetOverig(vijfentwintig);
  check("25 campagnes: 6 regels", uit.length === 6, String(uit.length));
  check("de eerste vijf zijn de grootste, op volgorde", uit.slice(0, 5).map((s) => s.networkType).join("|") === vijfentwintig.slice(0, 5).map((s) => s.networkType).join("|"), uit.map((s) => s.networkType).join("|"));
  const overig = uit[5];
  check("de zesde is Overig, met het aantal", overig.overig && overig.networkType === r.OVERIG && overig.label === "Overig (20)" && overig.aantal === 20, JSON.stringify(overig));
  const som = (xs: Seg[], v: "cost" | "conversions") => xs.reduce((t, s) => t + s[v], 0);
  check("kosten tellen op tot het totaal", Math.abs(som(uit, "cost") - som(vijfentwintig, "cost")) < 1e-9);
  check("conversies tellen op tot het totaal", Math.abs(som(uit, "conversions") - som(vijfentwintig, "conversions")) < 1e-9);
  check("precies zes: geen Overig van één", r.topMetOverig(maak(6)).every((s) => !s.overig) && r.topMetOverig(maak(6)).length === 6);
  const zeven = r.topMetOverig(maak(7));
  check("zeven: vijf plus Overig (2)", zeven.length === 6 && zeven[5].label === "Overig (2)", zeven.map((s) => s.label ?? s.networkType).join("|"));
  const door = r.topMetOverig([{ networkType: "klein", cost: 5, conversions: 1 }, { networkType: "groot", cost: 50, conversions: 1 }]);
  check("ongesorteerd in: grootste eerst uit", door[0].networkType === "groot", door.map((s) => s.networkType).join("|"));
}

console.log("De ring en de legenda gebruiken de begrensde lijst");
{
  const bron = readFileSync(join(import.meta.dirname, "..", "components/dashboard/campaign-type-split.tsx"), "utf8");
  const begin = bron.indexOf("const ringenEnLegenda = (");
  const eind = bron.indexOf("const filterEnVoorbehoud = (");
  const blok = begin >= 0 && eind > begin ? bron.slice(begin, eind) : "";
  check("het blok met ringen en legenda is gevonden", blok.length > 200);
  check("geen slices.map in ringen of legenda (dat is de volledige lijst)", !/\bslices\.map\(/.test(blok), (blok.match(/.*slices\.map\(.*/g) ?? []).join(" / "));
  check("de legenda loopt over getoond", /getoond\.map\(/.test(blok));
  const regel = bron.slice(bron.indexOf("<VerdelingRegel"), bron.indexOf("<VerdelingRegel") + 300);
  check("de regel in de nieuwe weergave ook", /getoond\.map\(/.test(regel), regel.slice(0, 160));
}

console.log(`\n${passed} geslaagd, ${failed} gefaald`);
if (failed > 0) process.exit(1);
