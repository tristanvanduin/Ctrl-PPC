// De keuzes in het beheerscherm (lib/auth/beurs-opties.ts): welke klanten een beheerder bij een
// gebruiker kan aanzetten. Vast ligt dat een lege bureaulijst NIET "alle" betekent: een gebruiker
// zonder bureau krijgt geen keuzes, alleen zijn bestaande toewijzingen. Anders kon de
// platformbeheerder hem een klant van elk bureau toewijzen die daarna nooit in zijn lijst verschijnt.
//
// Draaien: tsx --tsconfig ./tsconfig.json lib/auth/__beurs_opties_test.ts

import { beursOpties } from "./beurs-opties";

let passed = 0, failed = 0;
function check(label: string, cond: boolean, detail = ""): void {
  if (cond) { passed += 1; console.log("  PASS  " + label); }
  else { failed += 1; console.error(`  FAIL  ${label}  ${detail}`); }
}

// De lijst van de platformbeheerder: klanten van twee bureaus plus de client-side demoklant.
const LIJST = [
  { id: "gads-1", name: "Een", agencyId: "A" },
  { id: "gads-2", name: "Twee", agencyId: "A" },
  { id: "gads-9", name: "Nieuwe Klant", agencyId: "N" },
  { id: "demo-greentech", name: "DEMO", agencyId: null },
];
const ids = (l: { id: string }[]) => l.map((k) => k.id).join(",");

check("null (nog geen bureau gekozen): alle klanten",
  ids(beursOpties(LIJST, null, [])) === "gads-1,gads-2,gads-9,demo-greentech", ids(beursOpties(LIJST, null, [])));
check("bureau N: alleen de klanten van N", ids(beursOpties(LIJST, ["N"], [])) === "gads-9", ids(beursOpties(LIJST, ["N"], [])));
check("bureaus A en N: beide, zonder de demoklant zonder bureau", ids(beursOpties(LIJST, ["A", "N"], [])) === "gads-1,gads-2,gads-9");
check("gebruiker zonder bureau ([]): GEEN keuzes", ids(beursOpties(LIJST, [], [])) === "", ids(beursOpties(LIJST, [], [])));
check("gebruiker zonder bureau met een bestaande toewijzing: alleen die, met zijn naam",
  JSON.stringify(beursOpties(LIJST, [], ["gads-9"])) === JSON.stringify([{ id: "gads-9", name: "Nieuwe Klant" }]),
  JSON.stringify(beursOpties(LIJST, [], ["gads-9"])));
check("een toewijzing buiten de lijst blijft zichtbaar als onbekend",
  JSON.stringify(beursOpties(LIJST, ["A"], ["weg-1"])) ===
    JSON.stringify([{ id: "gads-1", name: "Een" }, { id: "gads-2", name: "Twee" }, { id: "weg-1", name: "weg-1 (onbekend)" }]),
  JSON.stringify(beursOpties(LIJST, ["A"], ["weg-1"])));
check("een toewijzing van een ander bureau blijft zichtbaar (bestaande toegang verdwijnt niet uit beeld)",
  ids(beursOpties(LIJST, ["A"], ["gads-9"])) === "gads-1,gads-2,gads-9");

console.log(`\n${passed} geslaagd, ${failed} gefaald`);
process.exit(failed > 0 ? 1 : 0);
