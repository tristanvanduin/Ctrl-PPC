// De chatroute laat een bestaand gesprek alleen toe als het bij de klant van het verzoek hoort.
// Draaien: tsx --tsconfig ./tsconfig.json lib/chat/__gesprek_grens_test.ts
//
// De route leest en schrijft met de service-role; RLS (migratie 118) helpt daar niet. De vergelijking
// in gesprekHoortBij is dus de enige grens, en ze moet op BEIDE plekken staan waar de route een
// gesprek op id ophaalt (de berichten lezen en een vraag toevoegen). Eerder vergeleken die plekken
// alleen het bureau (A7).

import { readFileSync } from "node:fs";
import { join } from "node:path";
import { gesprekHoortBij } from "./toegang";

let passed = 0, failed = 0;
function check(label: string, cond: boolean, detail = ""): void {
  if (cond) passed += 1;
  else { failed += 1; console.error(`  FAIL  ${label}  ${detail}`); }
}

const A = "aaaaaaaa-0000-0000-0000-000000000000";
const B = "bbbbbbbb-0000-0000-0000-000000000000";

check("eigen bureau en eigen klant: ja", gesprekHoortBij({ agency_id: A, client_id: "a1" }, A, "a1"));
check("eigen bureau, andere klant: nee", !gesprekHoortBij({ agency_id: A, client_id: "a2" }, A, "a1"));
check("ander bureau, zelfde klantnaam: nee", !gesprekHoortBij({ agency_id: B, client_id: "a1" }, A, "a1"));
check("gesprek zonder klant: nee", !gesprekHoortBij({ agency_id: A, client_id: null }, A, "a1"));
// String(null) is "null": een klant met die naam mag niet op een gesprek zonder klant passen.
check("gesprek zonder klant tegen klant 'null': nee", !gesprekHoortBij({ agency_id: A, client_id: null }, A, "null"));
check("geen gesprek gevonden: nee", !gesprekHoortBij(null, A, "a1"));
check("leeg bureau in het verzoek: nee", !gesprekHoortBij({ agency_id: A, client_id: "a1" }, "", "a1"));
check("lege klant in het verzoek: nee", !gesprekHoortBij({ agency_id: A, client_id: "" }, A, ""));
check("geen deelstring-match", !gesprekHoortBij({ agency_id: A, client_id: "a1" }, A, "a"));

// ── De route gebruikt de toets op elke plek waar hij een gesprek op id ophaalt ──
const route = readFileSync(join(import.meta.dirname, "..", "..", "app", "api", "chat", "route.ts"), "utf8");
const ophalen = route.match(/\.from\("chat_sessions"\)\.select\([^)]*\)\.eq\("id", sessionId\)/g) ?? [];
const toetsen = route.match(/if \(!gesprekHoortBij\(sessie, bureau\.agencyId, clientId\)\)/g) ?? [];
check("de route haalt op twee plekken een gesprek op id op", ophalen.length === 2, `gevonden: ${ophalen.length}`);
check("en toetst het op elk van die plekken", toetsen.length === ophalen.length,
  `${toetsen.length} toetsen bij ${ophalen.length} keer ophalen`);
check("geen losse bureauvergelijking meer naast de toets", !/sessie\.agency_id\)\s*!==/.test(route));
// Het gesprek wordt pas getoetst nadat de klant zelf getoetst is: anders bewijst gelijkheid niets.
for (const handler of ["GET", "POST"]) {
  const start = route.indexOf(`export async function ${handler}(`);
  const volgende = route.indexOf("export async function", start + 1);
  const romp = route.slice(start, volgende === -1 ? undefined : volgende);
  const klantToets = romp.indexOf("vereisKlantToegangUitBody(");
  const gesprekToets = romp.indexOf("gesprekHoortBij(");
  check(`${handler}: klant getoetst voor het gesprek`, klantToets >= 0 && gesprekToets > klantToets,
    `klant op ${klantToets}, gesprek op ${gesprekToets}`);
}

console.log(`\n${passed} geslaagd, ${failed} mislukt`);
if (failed > 0) process.exit(1);
