// Visuele ronde 11 december 2026, spoor C: de kleine weergaveregels die geen eigen module hebben.
// Elke regel hier faalde op de stand van vóór de reparatie.
import { readFileSync } from "node:fs";
import { initialen } from "./initialen";
import { formatConversies } from "@/lib/format/conversies";
import { toonNogLabel } from "@/components/ui/disclosure";

let passed = 0;
let failed = 0;
function check(name: string, ok: boolean, detail = "") {
  if (ok) passed++;
  else { failed++; console.error(`FAIL ${name}${detail ? `: ${detail}` : ""}`); }
}
const lees = (p: string) => readFileSync(p, "utf8");
const code = (p: string) => lees(p).split("\n").filter((r) => !/^\s*(\/\/|\*|\{\/\*)/.test(r)).join("\n");

// C12: geen ∞ bij nul conversies.
check("C12: campagnetabel zonder ∞", !code("components/dashboard/campaign-table.tsx").includes("∞"));

// C13/C15: conversies onder 10 met een decimaal, daarboven heel; "Toon nog 1 land".
check("C15: 501,3 wordt 501", formatConversies(501.3) === "501", formatConversies(501.3));
check("C15: 2.378,5 wordt 2.379", formatConversies(2378.5) === "2.379", formatConversies(2378.5));
check("C15: 2,5 blijft 2,5", formatConversies(2.5) === "2,5");
check("C15: null is een streep", formatConversies(null) === "—");
check("C13: enkelvoud", toonNogLabel(1, "landen") === "Toon nog 1 land", toonNogLabel(1, "landen"));
check("C13: meervoud", toonNogLabel(3, "landen") === "Toon nog 3 landen");
check("C13: alle kanalen met kleine letter", code("components/dashboard/geo-empty-state.tsx").includes(`"alle kanalen"`));
check("C13: uitleg bij de geo-totalen", /Uitleg label="Waarom deze totalen lager zijn/.test(lees("components/dashboard/geo-map-card.tsx")));
check("C14: logaritmische schaal uitgelegd", /logaritmische schaal/.test(lees("components/dashboard/overzicht-trechter.tsx")));

// C16: geen K-notatie of `x` achter een ROAS in God View en de forecaster.
for (const p of ["components/terminal/god-mode.tsx", "components/terminal/god-view-premium.tsx", "components/terminal/god-view-premium-teaser.tsx", "components/dashboard/event-forecaster.tsx"]) {
  const c = code(p);
  check(`C16: ${p} zonder compactNumber/compactCurrency`, !/compact(Number|Currency)\(/.test(c));
  check(`C16: ${p} zonder "x" achter een ROAS`, !/toFixed\(2\)\}x|\}x`/.test(c));
  check(`C16: ${p} zonder monospace`, !/font-mono|teller-waarde/.test(c));
}

// C17: initialen.
check("C17: GreenTech (demo) is GR, niet G(", initialen("GreenTech (demo)") === "GR", initialen("GreenTech (demo)"));
check("C17: twee woorden", initialen("Leather Furniture") === "LF");
check("C17: alleen tekens", initialen("(demo)") === "D");
check("C17: leeg", initialen("   ") === "•");

// C18: de datum op Vandaag zonder `capitalize` (die gaf "December").
check("C18: geen capitalize op de datum", !/capitalize">\{dateStr\}/.test(lees("components/today/today-feed.tsx")));
// C19: geen tilde voor een minteken; de telkaart noemt wat hij telt.
check("C19: geen ~− in de demo-impact", !/~−|~-/.test(lees("lib/feed/owners-mock.ts")));
check("C19: telkaart telt klanten", /label="Klanten met aandacht"/.test(lees("components/today/today-feed.tsx")));
// C35: geen monospace op Vandaag, vaste knoppen op de kaart.
check("C35: geen monospace op Vandaag", !/font-mono/.test(code("components/today/today-feed.tsx")));
check("C35: toewijzen staat er altijd", !/kind === "assign"\) && item\.ownerName/.test(lees("components/today/feed-card.tsx")));

// C10: geen vaste lichte sporen onder de balken (in donker bijna wit).
for (const p of ["components/dashboard/monthly-overview.tsx", "components/dashboard/fair-weeks-overview.tsx"]) {
  check(`C10: ${p} zonder bg-white/80-spoor`, !/bg-white\/80 rounded-full overflow-hidden/.test(lees(p)));
}
// C11: geen los streepje op de bovenrand van een kerncijfertegel.
for (const p of ["components/dashboard/period-summary.tsx", "components/dashboard/dag-kerncijfers.tsx"]) {
  check(`C11: ${p} zonder streep op de tegel`, !/h-0\.5 rounded-b-full bg-brand-gray/.test(lees(p)));
}

console.log(`visueel spoor C: ${passed} geslaagd, ${failed} gefaald`);
if (failed) process.exit(1);
