// Test: de omgevingsterugval (de sleutels van het platform) is geen bureaukoppeling (11 december 2026,
// docs/gedeelde-accounts.md). Zonder deze regel zag bureau B via GET /api/kanaal-koppeling?accounts=<kanaal> de
// advertentieaccounts van het PLATFORM (namen, ids, valuta: ook die van klanten van een ander bureau), en kon het er via
// POST een aan een eigen klant koppelen, waarna de nachtsync de cijfers met het platformtoken ophaalde.
// Draaien: tsx --tsconfig ./tsconfig.json lib/sync/__kanaal_omgeving_alleen_platform_test.ts
//
//   B  magKanaalBronGebruiken en standVoorGebruiker (puur).
//   R  De route: de accountlijst toetst VÓÓR het ophalen, koppelen weigert de terugval, het overzicht toont hem niet.
//   K  De catalogus van kanalen-koppelen valt (nog steeds) niet terug op de omgeving.

import { readFileSync } from "node:fs";
import { join } from "node:path";
import { magKanaalBronGebruiken, standVoorGebruiker, type BureauKanaalStand } from "./kanaal-koppeling";

let passed = 0, failed = 0;
function check(label: string, cond: boolean, detail = ""): void {
  if (cond) passed += 1;
  else { failed += 1; console.error(`  FAIL  ${label}  ${detail}`); }
}
const lees = (p: string) => readFileSync(join(process.cwd(), p), "utf8");

// ── B ──
check("B1 eigen bureaukoppeling: iedereen met het recht", magKanaalBronGebruiken("bureau", false) && magKanaalBronGebruiken("bureau", true));
check("B2 omgevingsterugval: alleen de platformbeheerder", magKanaalBronGebruiken("omgeving", true) && !magKanaalBronGebruiken("omgeving", false));
check("B3 geen bron: niemand", !magKanaalBronGebruiken(null, true) && !magKanaalBronGebruiken(null, false));
const omgeving: BureauKanaalStand = { status: null, heeftToken: false, bruikbaar: true, bron: "omgeving", opnieuwKoppelen: false, reden: null };
const bureau: BureauKanaalStand = { ...omgeving, status: "actief", heeftToken: true, bron: "bureau" };
check("B4 een bureau ziet de terugval niet als bruikbaar", standVoorGebruiker(omgeving, false).bruikbaar === false && standVoorGebruiker(omgeving, false).bron === null);
check("B5 de platformbeheerder wel", standVoorGebruiker(omgeving, true).bruikbaar === true && standVoorGebruiker(omgeving, true).bron === "omgeving");
check("B6 een eigen koppeling blijft ongemoeid", JSON.stringify(standVoorGebruiker(bureau, false)) === JSON.stringify(bureau));

// ── R ──
const route = lees("app/api/kanaal-koppeling/route.ts");
const get = route.slice(route.indexOf("export async function GET"), route.indexOf("export async function POST"));
const post = route.slice(route.indexOf("export async function POST"), route.indexOf("export async function DELETE"));
const toets = get.indexOf("magKanaalBronGebruiken(");
check("R1 de accountlijst toetst de bron", toets > 0);
check("R2 en dat vóór kanaalAccounts (anders is de lijst al bij het platform opgehaald)", toets > 0 && toets < get.indexOf("kanaalAccounts("));
check("R3 het overzicht geeft de stand voor de gebruiker", /perKanaalVoorGebruiker\(bureau\.perKanaal, isPlatform\)/.test(get));
check("R4 koppelen weigert de terugval voor wie geen platformbeheerder is, vóór koppelKanaal",
  /standVoorGebruiker\(bureau\.perKanaal\[verzoek\.kanaal\], await isPlatformGebruiker\(\)\)/.test(post)
  && post.indexOf("OMGEVING_ALLEEN_PLATFORM_TEKST") > 0 && post.indexOf("OMGEVING_ALLEEN_PLATFORM_TEKST") < post.indexOf("koppelKanaal("));
check("R5 isPlatform komt uit de sessie, niet uit het verzoek", /getAuthUser\(\)\)\?\.isPlatform === true/.test(route) && !/body\.isPlatform|searchParams\.get\("platform"\)/.test(route));

// ── K ──
const cred = lees("lib/tenancy/kanaal-credentials.ts");
for (const f of ["metaCredentialsVoorBureau", "linkedinCredentialsVoorBureau", "microsoftCredentialsVoorBureau"]) {
  const i = cred.indexOf(`export async function ${f}`);
  const romp = cred.slice(i, cred.indexOf("\n}\n", i));
  check(`K1 ${f} kent geen token uit de omgeving`, i > 0 && !/_ACCESS_TOKEN|_REFRESH_TOKEN|bron: "omgeving"/.test(romp), romp.slice(0, 200));
}

console.log(`kanaal omgeving alleen platform: ${passed} geslaagd, ${failed} gefaald`);
if (failed > 0) process.exit(1);
