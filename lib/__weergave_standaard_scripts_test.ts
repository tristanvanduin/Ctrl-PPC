// De nieuwe weergave is de standaard (besluit eigenaar, 16 december 2026, met Jesse): de meetscripts
// openen een klantpagina dus altijd met een EXPLICIETE ?weergave=.
//
// Waarom. Een schone browser heeft geen bewaarde keuze en krijgt de standaard (lib/weergave.ts).
// Tot 16 december was dat "oud", en een script dat een klantpagina zonder ?weergave= opende, mat de
// vertrouwde weergave zonder dat het er stond. Met de nieuwe standaard mat zo'n script stil iets
// anders dan zijn naam en zijn knoppen zeggen ("overzicht" in check-kaartoverloop, de lege WEERGAVE
// van meet-overzicht), en een vergelijking met eerdere metingen klopte niet meer.
//
// De regel per script: elke url met `${BASIS}/client/` draagt zelf `weergave=`, of is een basis-
// constante die overal waar hij gebruikt wordt `&weergave=` achter zich krijgt (of in een andere
// basis-constante met weergave= opgaat).

import { readFileSync } from "node:fs";
import { join } from "node:path";

let geslaagd = 0, gefaald = 0;
function check(naam: string, ok: boolean, detail = "") {
  if (ok) { geslaagd += 1; console.log(`  ok    ${naam}`); }
  else { gefaald += 1; console.log(`  FAIL  ${naam}${detail ? `  (${detail})` : ""}`); }
}

const lees = (pad: string) => readFileSync(join(process.cwd(), pad), "utf8");

/** De klant-urls zonder expliciete weergave, met een korte aanduiding waar. Zuiver, zodat de zelftest hem kan voeren. */
function urlsZonderWeergave(bron: string): string[] {
  const fout: string[] = [];
  // Template literals met de basis en een klantpad.
  const literals = [...bron.matchAll(/`([^`]*\$\{BASIS\}\/client\/[^`]*)`/g)];
  for (const m of literals) {
    const tekst = m[1];
    if (/weergave=/.test(tekst)) continue;
    // Een basis-constante: `const NAAM = \`...\``. Dan moet elk gebruik er een weergave aan hangen.
    const voor = bron.slice(Math.max(0, m.index! - 80), m.index!);
    const naam = /const\s+([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(?:\([^)]*\)\s*=>\s*)?$/.exec(voor)?.[1];
    if (!naam) { fout.push(tekst.slice(0, 80)); continue; }
    for (const g of bron.matchAll(new RegExp(`\\b${naam}\\b`, "g"))) {
      const regel = bron.slice(bron.lastIndexOf("\n", g.index!) + 1, bron.indexOf("\n", g.index!));
      if (new RegExp(`const\\s+${naam}\\s*=`).test(regel)) continue; // de definitie zelf
      const na = bron.slice(g.index! + naam.length, g.index! + naam.length + 14);
      if (/^\}?&weergave=/.test(na)) continue;
      // Opgegaan in een andere constante die zelf weergave= draagt.
      if (/const\s+[A-Za-z_][A-Za-z0-9_]*\s*=\s*`[^`]*weergave=/.test(regel)) continue;
      fout.push(`${naam}: ${regel.trim().slice(0, 100)}`);
    }
  }
  return fout;
}

console.log("Klantpagina's in de meetscripts: altijd met een expliciete ?weergave=");
{
  for (const script of ["rookproef.mjs", "check-cijfers-gelijk.mjs", "check-kaartoverloop.mjs", "check-kaarthoogte.mjs", "check-uitlijning.mjs", "meet-overzicht.mjs"]) {
    const bron = lees(join("scripts", script));
    const fout = urlsZonderWeergave(bron);
    check(`${script}: geen klantpagina zonder ?weergave=`, fout.length === 0, fout.slice(0, 3).join(" | "));
  }
  // meet-overzicht: een lege WEERGAVE meet de vertrouwde, zoals de eerdere metingen in scripts/metingen/.
  const meet = lees("scripts/meet-overzicht.mjs");
  check("meet-overzicht: zonder WEERGAVE de vertrouwde weergave, via de adresbalk",
    /const WEERGAVE = process\.env\.WEERGAVE \|\| "oud";/.test(meet) && /const URL_KLANT = `\$\{BASIS\}\/client\/\$\{KLANT\}\?demo=1&weergave=\$\{WEERGAVE\}`;/.test(meet));
  // check-kaartoverloop: de tabbladen die op hun vertrouwde knoppen geopend worden, expliciet op oud.
  const overloop = lees("scripts/check-kaartoverloop.mjs");
  check("check-kaartoverloop: de vaste tabbladen en de zelftest staan op ?weergave=oud",
    /const KLANT_URL_OUD = `\$\{KLANT_URL\}&weergave=oud`;/.test(overloop) && /\["overzicht", KLANT_URL_OUD, \[\]\]/.test(overloop)
      && /await ga\(p, KLANT_URL_OUD, /.test(overloop));
}

console.log("\nZelftest: de detector vindt een klantpagina zonder weergave");
{
  check("een losse url zonder weergave", urlsZonderWeergave("const u = `${BASIS}/client/${KLANT}?demo=1&periode=x`;\nga(u);").length === 1);
  check("een url met weergave is goed", urlsZonderWeergave("ga(`${BASIS}/client/${KLANT}?demo=1&weergave=oud`);").length === 0);
  check("een basis-constante die kaal gebruikt wordt (de oude check-kaartoverloop)",
    urlsZonderWeergave("const KLANT_URL = `${BASIS}/client/${KLANT}?demo=1`;\nconst S = [[\"overzicht\", KLANT_URL, []], [\"x\", `${KLANT_URL}&weergave=nieuw`]];").length === 1);
  check("een basis-constante die overal een weergave krijgt is goed",
    urlsZonderWeergave("const KLANT_URL = `${BASIS}/client/${KLANT}?demo=1`;\nconst KLANT_URL_OUD = `${KLANT_URL}&weergave=oud`;\nconst S = [[\"x\", `${KLANT_URL}&weergave=nieuw`], [\"o\", KLANT_URL_OUD]];").length === 0);
}

console.log(`\n${geslaagd} geslaagd, ${gefaald} gefaald`);
if (gefaald > 0) process.exit(1);
