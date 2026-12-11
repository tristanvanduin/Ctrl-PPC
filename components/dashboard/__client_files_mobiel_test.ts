// Test: de Bestanden-tab op een telefoon en zonder hover (ronde 11 december 2026).
// Draaien: tsx components/dashboard/__client_files_mobiel_test.ts
//
// Op 390 px stond de mappenkolom (w-48) naast een bestandslijst zonder min-w-0 in een kaart met
// overflow-hidden: "Upload bestand" en de knoppen per bestand vielen buiten de kaart. En de knoppen
// per bestand stonden op opacity-0 met alleen group-hover: onzichtbaar op aanraakschermen en bij
// toetsenbordfocus. Een bron-toets: de rookproef ziet weggeknipte knoppen niet (geen zijwaartse scroll).

import { readFileSync } from "node:fs";
import { join } from "node:path";

let passed = 0, failed = 0;
function check(label: string, cond: boolean, detail = ""): void {
  if (cond) passed += 1;
  else { failed += 1; console.error(`  FAIL  ${label}  ${detail}`); }
}

const bron = readFileSync(join(__dirname, "client-files.tsx"), "utf8");
const klassen = (merk: string): string[] => {
  const m = new RegExp(`${merk}\\s+className="([^"]+)"`).exec(bron);
  return m ? m[1].split(/\s+/) : [];
};

const mappen = klassen("data-mappen");
check("mappen gevonden", mappen.length > 0);
check("mappen: geen vaste breedte op mobiel (w-48 alleen vanaf sm)", !mappen.includes("w-48") && mappen.includes("sm:w-48"), mappen.join(" "));
check("mappen: schuiven zijwaarts op mobiel", mappen.includes("overflow-x-auto"));
check("rij mappen/lijst: onder elkaar op mobiel", /className="flex flex-col sm:flex-row min-h-\[300px\]"/.test(bron));

const lijst = klassen("data-bestandslijst");
check("bestandslijst: min-w-0 zodat hij binnen de kaart krimpt", lijst.includes("min-w-0") && lijst.includes("flex-1"), lijst.join(" "));
check("uploadbalk breekt af in plaats van over de rand", /className="flex flex-wrap items-center justify-between gap-2 mb-4"/.test(bron));

const acties = /export const BESTANDSACTIES_KLASSE =\s*"([^"]+)"/.exec(bron)?.[1].split(/\s+/) ?? [];
check("acties: klasse gevonden en gebruikt", acties.length > 0 && /data-bestandsacties className=\{BESTANDSACTIES_KLASSE\}/.test(bron));
check("acties: niet standaard onzichtbaar", !acties.includes("opacity-0") && acties.includes("opacity-100"), acties.join(" "));
check("acties: alleen met hover verborgen", acties.includes("[@media(hover:hover)]:opacity-0"));
check("acties: zichtbaar bij toetsenbordfocus", acties.includes("group-focus-within:opacity-100"));
check("acties: zichtbaar bij hover", acties.includes("group-hover:opacity-100"));
check("geen oude hover-only rij meer", !bron.includes('"flex gap-0.5 opacity-0 group-hover:opacity-100'));

console.log(`client-files mobiel: ${passed} geslaagd, ${failed} gefaald`);
if (failed > 0) process.exit(1);
