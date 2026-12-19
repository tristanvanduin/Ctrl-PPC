// Test: de spreiding van de analyses over de dagen (lib/scheduler/spreiding.ts).
// Draaien: tsx lib/scheduler/__spreiding_test.ts

import { MAAND_SPREIDING_DAGEN, eersteRunMag, fnv1a32, maandMagInRij, spreidDag, spreidingStaatToe } from "./spreiding";
import { addDays } from "@/lib/reporting-date";

let passed = 0, failed = 0;
function check(label: string, cond: boolean, detail = ""): void {
  if (cond) passed += 1;
  else { failed += 1; console.error(`  FAIL  ${label}  ${detail}`); }
}

check("fnv1a32 is de bekende waarde voor de lege tekst", fnv1a32("") === 0x811c9dc5);
check("stabiel: hetzelfde id geeft dezelfde dag", spreidDag("gads-1234567890") === spreidDag("gads-1234567890"));
check("de dag ligt tussen 1 en 3", [..."abcdefghij"].every((c) => { const d = spreidDag(`klant-${c}`); return d >= 1 && d <= MAAND_SPREIDING_DAGEN; }));

// 150 klant-ids in de vorm van de app (gads-<nummer>-<bureausleutel>): per dag tussen 40 en 60.
const ids = Array.from({ length: 150 }, (_, i) => `gads-${String(4_100_000_000 + i * 7_919).padStart(10, "0")}-${["a1b2c3d4", "e5f6a7b8"][i % 2]}`);
const perDag = [0, 0, 0];
for (const id of ids) perDag[spreidDag(id) - 1] += 1;
check("150 klanten: elke dag tussen 40 en 60", perDag.every((n) => n >= 40 && n <= 60), perDag.join("/"));

// Elke klant mag vanaf zijn dag, en daarna elke dag (wie zijn dag mist, blijft due).
for (const id of ids.slice(0, 30)) {
  const dag = spreidDag(id);
  check(`${id}: niet vóór zijn dag`, dag === 1 || !maandMagInRij(id, `2027-02-0${dag - 1}`));
  check(`${id}: op zijn dag`, maandMagInRij(id, `2027-02-0${dag}`));
}
// Tegenvoorbeeld: een klant die op zijn dag de nachtsync mist, mag de 4e (en later) gewoon.
check("op de 4e mag iedereen", ids.every((id) => maandMagInRij(id, "2027-02-04")));
check("op de 28e ook", ids.every((id) => maandMagInRij(id, "2027-02-28")));
// Op de 1e mag ongeveer een derde.
const opDeEerste = ids.filter((id) => maandMagInRij(id, "2027-02-01")).length;
check("op de 1e ongeveer een derde", opDeEerste >= 40 && opDeEerste <= 60, String(opDeEerste));

// De eerste weekly of biweekly wacht hoogstens 2 dagen; daarna volgt de cadans.
for (const id of ids) {
  let wacht = 0;
  while (!eersteRunMag(id, null, addDays("2027-02-10", wacht)) && wacht < 10) wacht += 1;
  if (wacht > 2) { check(`${id}: eerste weekly hoogstens 2 dagen wachten`, false, String(wacht)); break; }
}
check("met een eerdere run: altijd (de cadans beslist)", ids.every((id) => eersteRunMag(id, "2027-01-01", "2027-02-10")));
check("spreidingStaatToe: monthly volgt de maanddag", spreidingStaatToe("monthly", ids[0], "2026-12-01", "2027-02-04"));

console.log(`spreiding: ${passed} geslaagd, ${failed} gefaald`);
if (failed > 0) process.exit(1);
