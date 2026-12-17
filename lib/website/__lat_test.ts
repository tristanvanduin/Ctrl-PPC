// De lat van de website-analyse (lat.ts): overeenstemming per punt, de verwarringsmatrix en de gevaarlijke fout (Goed
// waar de hand Onvoldoende zegt). Verzonnen klant-id's.

import { allesNietBeoordeeld } from "./audit";
import { scoorLat } from "./lat";
import type { WebsiteAuditResultaat, WebsiteScore } from "./types";

let failed = 0;
function assert(cond: boolean, msg: string) {
  if (!cond) { failed++; console.error("  ✗ " + msg); } else { console.log("  ✓ " + msg); }
}

function meting(scores: Partial<Record<number, WebsiteScore>>): WebsiteAuditResultaat {
  const oordelen = allesNietBeoordeeld("x");
  for (const [p, s] of Object.entries(scores)) oordelen[Number(p) as 1] = { ...oordelen[Number(p) as 1], score: s! };
  return { versie: 1, datum: "2026-12-17", hoofddomein: null, paginas: [], concurrenten: [], oordelen, beeldoordeel: "uit", beperking: null };
}

const metingen = new Map<string, WebsiteAuditResultaat>([
  ["a", meting({ 1: "goed", 2: "goed" })],
  ["b", meting({ 1: "goed", 2: "voldoende" })],
  ["c", meting({ 1: "voldoende", 2: "goed" })],
  ["d", meting({ 1: "goed", 6: "niet_van_toepassing" })],
  ["e", meting({ 1: "goed" })],
]);
const uit = scoorLat([
  { client_id: "a", punten: { "1": "goed", "2": "onvoldoende" } },
  { client_id: "b", punten: { "1": "goed", "2": "voldoende" } },
  { client_id: "c", punten: { "1": "voldoende", "2": "goed" } },
  { client_id: "d", punten: { "1": "goed", "6": "niet_te_beoordelen" } },
  { client_id: "e", punten: { "1": "goed" } },
  { client_id: "zonder", punten: { "1": "goed" } },
], metingen);

const p1 = uit.punten.find((p) => p.punt === 1)!;
const p2 = uit.punten.find((p) => p.punt === 2)!;
const p6 = uit.punten.find((p) => p.punt === 6)!;
assert(p1.n === 5 && p1.exact === 5 && p1.geslaagd === true, "#1: 5/5 exact, geslaagd");
assert(p2.n === 3 && p2.exact === 2 && p2.gevaarlijk === 1 && p2.geslaagd === false, "#2: Goed waar de hand Onvoldoende zegt: niet gehaald, ook al is 2/3 exact");
assert(p2.matrix.onvoldoende.goed === 1, "de verwarringsmatrix telt hand Onvoldoende tegen gemeten Goed");
assert(p6.n === 1 && p6.exact === 1, "NvT telt als 'niet te beoordelen'");
assert(uit.punten.find((p) => p.punt === 3)!.geslaagd === null, "zonder handscores: niet gemeten (null), niet geslaagd");
assert(JSON.stringify(uit.zonderMeting) === JSON.stringify(["zonder"]), "een klant zonder meting telt niet mee en wordt genoemd");

if (failed > 0) { console.error(`\n${failed} gefaald`); process.exit(1); }
console.log("\nAlle lat-tests groen.");
