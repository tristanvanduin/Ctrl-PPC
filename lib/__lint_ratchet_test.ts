// De lintratel (scripts/check-lint-ratchet.mjs): telt per bestand en regel, en meldt alleen wat
// erbij komt. Draaien: tsx lib/__lint_ratchet_test.ts
import { tel, vergelijk } from "../scripts/check-lint-ratchet.mjs";

let geslaagd = 0;
let gefaald = 0;
function check(label: string, ok: boolean, detail = ""): void {
  if (ok) { geslaagd += 1; console.log(`  PASS  ${label}`); }
  else { gefaald += 1; console.error(`  FAIL  ${label}  ${detail}`); }
}

const root = "/repo";
const telling: Record<string, number> = tel([
  { filePath: "/repo/app/a.tsx", messages: [{ ruleId: "prefer-const" }, { ruleId: "prefer-const" }, { ruleId: "react/no-children-prop" }] },
  { filePath: "/repo/lib/b.ts", messages: [] },
  { filePath: "/repo/lib/c.ts", messages: [{ ruleId: null }] },
], root);
check("telt per bestand en regel, relatief aan de repo", telling["app/a.tsx :: prefer-const"] === 2 && telling["app/a.tsx :: react/no-children-prop"] === 1, JSON.stringify(telling));
check("een parsefout zonder regel telt als 'parse'", telling["lib/c.ts :: parse"] === 1);
check("een schoon bestand staat er niet in", !Object.keys(telling).some((k) => k.startsWith("lib/b.ts")));

const basis = { "app/a.tsx :: prefer-const": 2, "app/a.tsx :: react/no-children-prop": 1 };
const gelijk = vergelijk(basis, { ...basis });
check("gelijk aan de basislijn: niets erbij, niets eraf", gelijk.erbij.length === 0 && gelijk.eraf.length === 0);
const meer = vergelijk(basis, { ...basis, "app/a.tsx :: prefer-const": 3 });
check("een extra fout in hetzelfde bestand en dezelfde regel faalt", meer.erbij.length === 1 && meer.erbij[0].was === 2 && meer.erbij[0].nu === 3);
const nieuw = vergelijk(basis, { ...basis, "lib/d.ts :: prefer-const": 1 });
check("een fout in een nieuw bestand faalt", nieuw.erbij.length === 1 && nieuw.erbij[0].was === 0);
const minder = vergelijk(basis, { "app/a.tsx :: prefer-const": 1 });
check("minder fouten: geen fout, wel gemeld als verlaagbaar", minder.erbij.length === 0 && minder.eraf.length === 2);
// Verschuiven tussen bestanden mag niet: een opgeloste fout elders koopt geen nieuwe.
const verschoven = vergelijk(basis, { "app/a.tsx :: prefer-const": 1, "app/a.tsx :: react/no-children-prop": 1, "lib/d.ts :: prefer-const": 1 });
check("totaal gelijk maar verschoven naar een ander bestand: faalt", verschoven.erbij.length === 1);

console.log(`\n${geslaagd} geslaagd, ${gefaald} gefaald`);
if (gefaald > 0) process.exit(1);
