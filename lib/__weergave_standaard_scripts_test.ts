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

/** Het template literal (tussen backticks) op dezelfde regel waar positie `i` in valt, of null als `i` erbuiten
 * staat. Per regel: backticks in commentaar elders in het script verstoren de telling dan niet, en de urls in
 * deze scripts staan op één regel. */
function literalRond(bron: string, i: number): string | null {
  const regelBegin = bron.lastIndexOf("\n", i - 1) + 1;
  const regelEindRuw = bron.indexOf("\n", i);
  const regelEind = regelEindRuw < 0 ? bron.length : regelEindRuw;
  const voor = bron.slice(regelBegin, i);
  if (((voor.match(/`/g) ?? []).length) % 2 === 0) return null;
  const begin = regelBegin + voor.lastIndexOf("`");
  const eind = bron.indexOf("`", i);
  return bron.slice(begin + 1, eind < 0 || eind > regelEind ? regelEind : eind);
}

// Een basis-adres: elke variabele met "basis" in de naam (BASIS, BASIS_URL, basis, basisUrl).
const BASIS_NAAM = String.raw`[A-Za-z_]*[Bb][Aa][Ss][Ii][Ss][A-Za-z0-9_]*`;

/** De klant-urls zonder expliciete weergave, met een korte aanduiding waar. Zuiver, zodat de zelftest hem kan voeren. */
function urlsZonderWeergave(bron: string): string[] {
  const fout: string[] = [];
  // Samengevoegd met + ("BASIS + \"/client/\""): dat kan deze detector niet volgen, dus altijd fout.
  for (const m of bron.matchAll(new RegExp(String.raw`\b${BASIS_NAAM}\s*\+\s*["'\`]\/client\/`, "g"))) {
    const regel = bron.slice(bron.lastIndexOf("\n", m.index!) + 1, bron.indexOf("\n", m.index!));
    fout.push(`samengevoegd met +: ${regel.trim().slice(0, 80)}`);
  }
  // Template literals met een basis en een klantpad.
  const literals = [...bron.matchAll(new RegExp("`([^`]*\\$\\{" + BASIS_NAAM + "\\}\\/client\\/[^`]*)`", "g"))];
  for (const m of literals) {
    const tekst = m[1];
    if (/weergave=/.test(tekst)) continue;
    // Een basis-constante: `const NAAM = \`...\``. Dan moet elk gebruik er een weergave aan hangen.
    const voor = bron.slice(Math.max(0, m.index! - 80), m.index!);
    const naam = /const\s+([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(?:\([^)]*\)\s*=>\s*)?$/.exec(voor)?.[1];
    if (!naam) { fout.push(tekst.slice(0, 80)); continue; }
    const definitie = m.index!;
    for (const g of bron.matchAll(new RegExp(`\\b${naam}\\b`, "g"))) {
      const regel = bron.slice(bron.lastIndexOf("\n", g.index!) + 1, bron.indexOf("\n", g.index!));
      // De definitie zelf: de naam staat vlak voor het literal dat hier gevonden werd.
      if (g.index! < definitie && g.index! > definitie - 80 && new RegExp(`const\\s+${naam}\\s*=`).test(regel)) continue;
      const na = bron.slice(g.index! + naam.length, g.index! + naam.length + 14);
      if (/^\}?&weergave=/.test(na)) continue;
      // Opgegaan in een ander template literal (`${NAAM}...`) dat zelf weergave= draagt. Alleen als het
      // gebruik ECHT in dat literal staat: een kaal gebruik op dezelfde regel telt niet.
      const lit = literalRond(bron, g.index!);
      if (lit !== null && bron.slice(g.index! - 2, g.index!) === "${" && /weergave=/.test(lit)) continue;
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
  check("check-kaartoverloop: de zelftest staat op ?weergave=oud",
    /const KLANT_URL_OUD = `\$\{KLANT_URL\}&weergave=oud`;/.test(overloop) && /await ga\(p, KLANT_URL_OUD, /.test(overloop));
  // Review 16 december 2026: de vaste tabbladen stonden alleen op oud, terwijl iedereen zonder keuze nieuw
  // ziet. Tekst buiten de kaartrand meet alleen dit script; dus de vaste tabbladen in BEIDE weergaven.
  const schermen = overloop.slice(overloop.indexOf("const SCHERMEN = ["), overloop.indexOf("];", overloop.indexOf("const SCHERMEN = [")));
  check("check-kaartoverloop: de vaste tabbladen in beide weergaven in SCHERMEN",
    /\.\.\.vasteTabbladen\("oud"\)/.test(schermen) && /\.\.\.vasteTabbladen\("nieuw"\)/.test(schermen)
      && /const KLANT_URL_NIEUW = `\$\{KLANT_URL\}&weergave=nieuw`;/.test(overloop),
    "verwacht ...vasteTabbladen(\"oud\") en ...vasteTabbladen(\"nieuw\")");
  // En in die functie: overzicht, doelen en elk kanaal, zodat de nieuwe weergave ze echt opent.
  const vast = overloop.slice(overloop.indexOf("const vasteTabbladen"), overloop.indexOf("const SCHERMEN = ["));
  check("check-kaartoverloop: vasteTabbladen opent overzicht, doelen en de vier kanalen",
    /overzicht/.test(vast) && /Doelen & voortgang/.test(vast) && /&kanaal=\$\{kanaal\}/.test(vast)
      && ["google", "meta", "linkedin", "microsoft"].every((k) => new RegExp(`\\["${k}",`).test(overloop)));
}

console.log("\nZelftest: de detector vindt een klantpagina zonder weergave");
{
  check("een losse url zonder weergave", urlsZonderWeergave("const u = `${BASIS}/client/${KLANT}?demo=1&periode=x`;\nga(u);").length === 1);
  check("een url met weergave is goed", urlsZonderWeergave("ga(`${BASIS}/client/${KLANT}?demo=1&weergave=oud`);").length === 0);
  check("een basis-constante die kaal gebruikt wordt (de oude check-kaartoverloop)",
    urlsZonderWeergave("const KLANT_URL = `${BASIS}/client/${KLANT}?demo=1`;\nconst S = [[\"overzicht\", KLANT_URL, []], [\"x\", `${KLANT_URL}&weergave=nieuw`]];").length === 1);
  check("een basis-constante die overal een weergave krijgt is goed",
    urlsZonderWeergave("const KLANT_URL = `${BASIS}/client/${KLANT}?demo=1`;\nconst KLANT_URL_OUD = `${KLANT_URL}&weergave=oud`;\nconst S = [[\"x\", `${KLANT_URL}&weergave=nieuw`], [\"o\", KLANT_URL_OUD]];").length === 0);
  // Review 16 december 2026: de gaten van de eerste detector.
  check("een url via een andere basisvariabele (BASIS_URL) zonder weergave",
    urlsZonderWeergave("ga(`${BASIS_URL}/client/${KLANT}?demo=1`);").length === 1);
  check("een url via een basisvariabele in kleine letters zonder weergave",
    urlsZonderWeergave("ga(`${basis}/client/${id}?demo=1`);").length === 1);
  check("een url samengevoegd met + is altijd verdacht",
    urlsZonderWeergave('ga(BASIS + "/client/" + KLANT + "?demo=1");').length === 1);
  check("een kaal gebruik op dezelfde regel als een constante met weergave",
    urlsZonderWeergave("const K = `${BASIS}/client/${KLANT}?demo=1`;\nconst KO = `${K}&weergave=oud`; ga(K);").length === 1);
  check("opgegaan in een literal met weergave verderop in dat literal is goed",
    urlsZonderWeergave("const K = `${BASIS}/client/${KLANT}?demo=1`;\nconst KO = `${K}&periode=x&weergave=oud`;").length === 0);
}

console.log(`\n${geslaagd} geslaagd, ${gefaald} gefaald`);
if (gefaald > 0) process.exit(1);
