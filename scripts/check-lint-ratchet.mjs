// Lint als ratel: geen nieuwe of extra lintfouten ten opzichte van de vastgelegde basislijn.
//
// WAAROM. Op 6 december 2026 gaf `eslint app lib components` 199 fouten in 109 bestanden, vooral
// regels die met de React-hooks-config van Next 16 kwamen (set-state-in-effect, no-children-prop).
// Alles in een keer oplossen raakt honderd onderdelen; een poort die vanaf dag een rood is, leert
// mensen hem te negeren. Deze poort laat de bestaande fouten staan en faalt op elke fout die
// erbij komt: per bestand en per regel mag het aantal niet stijgen. Wie fouten oplost, maakt de
// lijst kleiner met --bijwerken (dat mag alleen dalen; stijgen weigert het script).
//
//   node scripts/check-lint-ratchet.mjs              # toetsen tegen scripts/lint-basislijn.json
//   node scripts/check-lint-ratchet.mjs --bijwerken  # basislijn verlagen na opgeloste fouten
//   node scripts/check-lint-ratchet.mjs --uit eslint.json   # een bestaande eslint-uitvoer toetsen
//
// Een bestand dat hernoemd wordt, telt als nieuw: zet de basislijn dan in dezelfde wijziging bij.
// Exitcodes: 0 in orde, 1 nieuwe fouten, 2 eslint draaide niet.

import { execFileSync } from "node:child_process";
import { readFileSync, writeFileSync, existsSync } from "node:fs";
import path from "node:path";

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), "..");
const BASIS = path.join(ROOT, "scripts/lint-basislijn.json");
const MAPPEN = ["app", "lib", "components"];
const args = process.argv.slice(2);
const bijwerken = args.includes("--bijwerken");
const uitIdx = args.indexOf("--uit");

function draaiEslint() {
  if (uitIdx >= 0) return readFileSync(args[uitIdx + 1], "utf8");
  const bin = path.join(ROOT, "node_modules/.bin/eslint");
  try {
    return execFileSync(bin, [...MAPPEN, "--quiet", "-f", "json"], { cwd: ROOT, maxBuffer: 256 * 1024 * 1024, encoding: "utf8" });
  } catch (e) {
    // eslint eindigt met 1 als er fouten zijn; dan staat de json gewoon op stdout.
    if (e.status === 1 && e.stdout) return e.stdout;
    console.error("eslint draaide niet:", e.message);
    process.exit(2);
  }
}

/** Telling per "bestand :: regel", met paden relatief aan de repo. */
export function tel(resultaten, root = ROOT) {
  /** @type {Record<string, number>} */
  const telling = {};
  for (const r of resultaten) {
    const bestand = path.relative(root, r.filePath).split(path.sep).join("/");
    for (const m of r.messages) {
      const sleutel = `${bestand} :: ${m.ruleId ?? "parse"}`;
      telling[sleutel] = (telling[sleutel] ?? 0) + 1;
    }
  }
  return telling;
}

/** Wat er bij is gekomen (nieuw of hoger) en wat er af is (lager of weg). */
export function vergelijk(basis, nu) {
  const erbij = [];
  const eraf = [];
  for (const [k, n] of Object.entries(nu)) {
    const was = basis[k] ?? 0;
    if (n > was) erbij.push({ sleutel: k, was, nu: n });
  }
  for (const [k, was] of Object.entries(basis)) {
    const n = nu[k] ?? 0;
    if (n < was) eraf.push({ sleutel: k, was, nu: n });
  }
  return { erbij, eraf };
}

const isHoofd = import.meta.url === `file://${process.argv[1]}`;
if (isHoofd) {
  const resultaten = JSON.parse(draaiEslint());
  const nu = tel(resultaten);
  const totaal = Object.values(nu).reduce((a, b) => a + b, 0);
  const basis = existsSync(BASIS) ? JSON.parse(readFileSync(BASIS, "utf8")) : null;

  if (bijwerken) {
    if (basis) {
      const { erbij } = vergelijk(basis, nu);
      if (erbij.length) {
        console.error(`Weigert: ${erbij.length} plekken met meer fouten dan de basislijn. Los ze op; de basislijn mag alleen dalen.`);
        for (const e of erbij.slice(0, 20)) console.error(`  ${e.sleutel}: ${e.was} -> ${e.nu}`);
        process.exit(1);
      }
    }
    const gesorteerd = Object.fromEntries(Object.entries(nu).sort(([a], [b]) => a.localeCompare(b)));
    writeFileSync(BASIS, JSON.stringify(gesorteerd, null, 1) + "\n");
    console.log(`Basislijn vastgelegd: ${totaal} fouten op ${Object.keys(nu).length} plekken.`);
    process.exit(0);
  }

  if (!basis) {
    console.error("Geen basislijn (scripts/lint-basislijn.json). Leg hem vast met --bijwerken.");
    process.exit(2);
  }
  const { erbij, eraf } = vergelijk(basis, nu);
  const basisTotaal = Object.values(basis).reduce((a, b) => a + b, 0);
  if (erbij.length) {
    console.error(`LINT: ${erbij.length} plek(ken) met nieuwe fouten (nu ${totaal}, basislijn ${basisTotaal}):`);
    for (const e of erbij) console.error(`  ${e.sleutel}: ${e.was} -> ${e.nu}`);
    console.error("Los ze op. De bestaande fouten in de basislijn blijven toegestaan, nieuwe niet.");
    process.exit(1);
  }
  console.log(`lint in orde: geen nieuwe fouten (${totaal}, basislijn ${basisTotaal}).`);
  if (eraf.length) console.log(`  ${eraf.length} plek(ken) zijn beter dan de basislijn; verlaag hem met --bijwerken.`);
}
