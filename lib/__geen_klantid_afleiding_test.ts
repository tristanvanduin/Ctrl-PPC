// Niemand leidt het Google-klantnummer uit het klant-id af, of het klant-id uit het klantnummer.
// Draaien: tsx --tsconfig ./tsconfig.json lib/__geen_klantid_afleiding_test.ts
//
// WAAROM (besluit eigenaar 11 december 2026, docs/gedeelde-accounts.md): twee bureaus die hetzelfde Google-account in
// hun MCC zien, krijgen elk een EIGEN klant. De klanten van vóór die dag heten gads-<nummer>, elke nieuwe
// gads-<nummer>-<bureausleutel> (lib/tenancy/google-klant-id.ts). Wie het nummer uit het id haalt (replace("gads-")),
// krijgt bij een nieuwe klant "<nummer>-<sleutel>"; wie het id uit het nummer bouwt (`gads-${nummer}`), komt bij een
// klant die niet bestaat, of bij die van een ANDER bureau. Het nummer staat in accounts.external_id (externAccountId,
// klantVanId; in de browser KlantInLijst.googleAdsCustomerId), en een Google-klant herken je aan zijn bron
// (source "google-ads") of googleAdsCustomerId, niet aan het voorvoegsel.
//
// Deze test leest elk .ts/.tsx-bestand onder app/, lib/ en components/ (zonder commentaar, zonder testbestanden en
// testhulpen met __) en faalt op een afleiding buiten TOEGESTAAN. Een uitzondering staat er met de reden.

import { readFileSync, readdirSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { zonderCommentaar } from "./data-access/upsert-sleutels";

let passed = 0, failed = 0;
function check(label: string, cond: boolean, detail = ""): void {
  if (cond) passed += 1;
  else { failed += 1; console.error(`  FAIL  ${label}  ${detail}`); }
}

const wortel = join(import.meta.dirname, "..");

/** De vormen van een afleiding. */
export const AFLEIDINGEN: readonly [string, RegExp][] = [
  ["het klant-id uit een nummer bouwen (`gads-${...}`)", /`gads-\$\{/],
  ["het klant-id uit een nummer bouwen (\"gads-\" + ...)", /["']gads-["']\s*\+/],
  ["het nummer uit het klant-id halen (replace)", /\.replace\(\s*(?:["']gads-["']|\/\^?gads-)/],
  ["het nummer uit het klant-id halen (slice)", /\.slice\(\s*["']gads-["']\.length/],
  ["een Google-klant herkennen aan het voorvoegsel (startsWith)", /\.startsWith\(\s*["']gads-["']\s*\)/],
];

/** Bestand -> reden. */
export const TOEGESTAAN: Record<string, string> = {
  "lib/tenancy/google-klant-id.ts": "de bouwfunctie zelf: het id van een NIEUWE klant van dit bureau (googleKlantIdVoorNieuweKlant)",
  "lib/tenancy/google-accountkeuze.ts": "eigenIdsVoorAccount: herkent een EIGEN rij zonder account in het oude formaat gads-<nummer>; alleen binnen het eigen bureau (rijenVoorIds filtert op agency_id)",
  "lib/demo/demo-mode.ts": "demo: de demoklanten hebben geen klantnummer; het voorvoegsel eraf geeft het demo-id",
  "lib/demo/mock-supabase.ts": "demo: de mock kent alleen demo-id's, met of zonder voorvoegsel",
  "lib/demo/geo-demo-periode.ts": "demo: de geo-klonen met of zonder voorvoegsel zijn dezelfde demoklant",
  "lib/demo/greentech-mock.ts": "demo: demo-greentech met of zonder voorvoegsel is dezelfde demoklant",
  "lib/demo/geoclone-demo-data.ts": "demo: een demo-id met of zonder gads- (gads-demo-grt) is dezelfde demoklant",
  "lib/eval/proefbank.ts": "demo: herkent demo-greentech met of zonder gads-",
};

function walk(dir: string, uit: string[] = []): string[] {
  for (const e of readdirSync(dir)) {
    if (e === "node_modules" || e === ".next") continue;
    const p = join(dir, e);
    if (statSync(p).isDirectory()) walk(p, uit);
    else if (/\.(ts|tsx)$/.test(e) && !e.startsWith("__") && !/\.test\.tsx?$/.test(e)) uit.push(p);
  }
  return uit;
}

const bevindingen: string[] = [];
for (const map of ["app", "lib", "components"]) {
  for (const pad of walk(join(wortel, map))) {
    const rel = relative(wortel, pad).split("\\").join("/");
    const bron = zonderCommentaar(readFileSync(pad, "utf8"));
    for (const [naam, re] of AFLEIDINGEN) {
      if (re.test(bron) && !TOEGESTAAN[rel]) bevindingen.push(`${rel}: ${naam}`);
    }
  }
}
check("geen afleiding van klantnummer of klant-id buiten TOEGESTAAN", bevindingen.length === 0, `\n    ${bevindingen.join("\n    ")}`);

// De uitzonderingen zijn nog nodig: een regel zonder treffer hoort weg (de lijst krimpt, zoals TOEGESTANE_WEZEN).
for (const [rel, reden] of Object.entries(TOEGESTAAN)) {
  check(`uitzondering heeft een reden: ${rel}`, reden.trim().length > 20);
  let bron = "";
  try { bron = zonderCommentaar(readFileSync(join(wortel, rel), "utf8")); } catch { /* bestaat niet */ }
  check(`uitzondering is nog nodig: ${rel}`, AFLEIDINGEN.some(([, re]) => re.test(bron)));
}

// De detector zelf: de vormen die er stonden vóór 11 december 2026 worden gevonden.
const oud = [
  "const clientId = `gads-${customerId}`;",
  "return clientId.replace(\"gads-\", \"\");",
  "const kaal = customerId.trim().replace(/^gads-/, \"\");",
  "const gads = clients.filter((c) => c.id.startsWith(\"gads-\"));",
  "id === e.slice(\"gads-\".length)",
];
for (const regel of oud) check(`zelftest: gevonden: ${regel}`, AFLEIDINGEN.some(([, re]) => re.test(regel)));
check("zelftest: herkennen met het patroon is geen afleiding", !AFLEIDINGEN.some(([, re]) => re.test("isGoogleKlantId(id) && GOOGLE_KLANT_ID_RE.test(x)")));

console.log(`\n${passed} geslaagd, ${failed} mislukt`);
if (failed > 0) process.exit(1);
