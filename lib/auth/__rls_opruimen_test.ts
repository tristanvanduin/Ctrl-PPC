// De poort rls-scheiding ruimt ook op als hij wordt gestopt.
// Draaien: tsx --tsconfig ./tsconfig.json lib/auth/__rls_opruimen_test.ts
//
// Aanleiding (8 december 2026): de poort groeide met de proeven van de betaalschakelaars en paste
// onder belasting niet meer in zijn 60 s. `timeout` stuurde TERM, node stopte meteen en sloeg de
// finally over: drie proefgebruikers met een echte rol (viewer, performance_marketeer) bleven in de
// live database staan. Een eerste reparatie ruimde de gebruikers op maar liet de hoofdlus
// doorlopen, die na de delete nog proefrijen schreef (twee gesprekken, een groep, drie indelingen).
//
// Het script zelf heeft een live database nodig en draait niet in de tests; de reparatie is met de
// hand bewezen (TERM na 20 s en na 40 s: 0 gebruikers, 0 proefrijen). Deze test houdt de onderdelen
// vast die daarvoor nodig zijn, zodat een herschrijving ze niet stil weghaalt.

import { readFileSync } from "node:fs";

let passed = 0, failed = 0;
function check(label: string, cond: boolean): void {
  if (cond) passed += 1;
  else { failed += 1; console.error(`  FAIL  ${label}`); }
}

const script = readFileSync("scripts/check-rls-scheiding.mjs", "utf8");
const gates = readFileSync("scripts/gates.sh", "utf8");

// 1. Een gebruiker is bekend zodra hij bestaat, niet pas na de volgende regel van de aanroeper.
const maak = script.slice(script.indexOf("async function maakGebruiker"), script.indexOf("async function verwijderGebruiker"));
check("maakGebruiker houdt de nieuwe gebruiker zelf bij", /if \(id\) gebruikers\.push\(id\)/.test(maak));
check("gebruikers is gedeclareerd vóór maakGebruiker", script.indexOf("const gebruikers = [];") < script.indexOf("async function maakGebruiker"));

// 2. Op TERM en INT: stoppen met nieuw verkeer, laten landen, opruimen, niet-nul eindigen.
for (const sein of ["SIGTERM", "SIGINT"]) check(`handler voor ${sein}`, script.includes(`["${sein}",`));
check("de handler zet gestopt en ruimt daarna op", /gestopt = true;[\s\S]{0,600}opruimen\(\)\)\.finally\(\(\) => process\.exit\(code\)\)/.test(script));
check("na gestopt weigert fetch buiten het opruimen", /if \(gestopt && !opruimContext\.getStore\(\)\) throw/.test(script));
check("het opruimen draait in de opruimcontext", /opruimContext\.run\(true, async \(\) =>/.test(script));
check("opruimen draait maar één keer", /opruimBelofte \?\?=/.test(script));
check("de finally roept hetzelfde opruimen aan", /\} finally \{\n  await opruimen\(\);\n\}/.test(script));
check("de gebruikers worden in een lus geleegd", /while \(gebruikers\.length\) await verwijderGebruiker\(gebruikers\.shift\(\)\)/.test(script));
check("process.exit staat niet in de proef zelf (slaat de finally over)",
  !script.slice(script.indexOf("\ntry {\n"), script.indexOf("} finally {\n  await opruimen")).split("\n").filter((r) => !r.trim().startsWith("//")).some((r) => r.includes("process.exit(")));

// 3. De poort krijgt genoeg tijd, en na TERM genoeg tijd om op te ruimen (gemeten: ~15 s).
const rls = Number((gates.match(/RLS_TIMEOUT=\$\{RLS_TIMEOUT:-(\d+)\}/) || [])[1]);
const opruim = Number((gates.match(/OPRUIM_TIJD=\$\{OPRUIM_TIJD:-(\d+)\}/) || [])[1]);
check("rls-scheiding draait onder RLS_TIMEOUT", /stap rls-scheiding "\$RLS_TIMEOUT"/.test(gates));
check(`RLS_TIMEOUT ruim boven een volle run van ~60 s (${rls})`, rls >= 180);
check(`OPRUIM_TIJD ruim boven het gemeten opruimen (${opruim})`, opruim >= 30);
check("timeout gebruikt OPRUIM_TIJD als kill-after", /timeout --signal=TERM --kill-after="\$OPRUIM_TIJD"/.test(gates));

console.log(`${passed} geslaagd, ${failed} gefaald`);
if (failed) process.exit(1);
