// De T-minus-kaart bij een afgelopen editie (Klantinstellingen > Beurzen & momenten). Is de laatste
// ingevoerde editie voorbij en is er geen volgende, dan stond er "T--87 tot <beurs>" (dubbel
// minteken) en "Pacing vs vorige editie +77% loopt voor", alsof de beurs nog moest komen.
//
// Draaien: tsx --tsconfig ./tsconfig.json lib/fair/__tminus_afgelopen_test.ts

import "../__test_supabase_env"; // eerst: zie dat bestand
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { AccountEventPacingWeergave, tMinusKop, type Pacing } from "../../components/dashboard/account-event-pacing";

let passed = 0, failed = 0;
function check(label: string, cond: boolean, detail = ""): void {
  if (cond) passed += 1;
  else { failed += 1; console.error(`  FAIL  ${label}  ${detail}`); }
}

const basis: Pacing = {
  eventId: "e", eventName: "Beurs Americas", daysToFair: -87, currentEditionId: "2026", previousEditionId: "2025",
  comparable: true, currentCumulative: 11497, previousCumulative: 6513, deltaPct: 0.765, costDeltaPct: 0.2,
  projectedFinal: 11497, target: 9000, projectedVsTargetPct: 1.27, willHitTarget: true, actionNeeded: false, degradations: [],
};
const tekst = (html: string) => html.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ");

check("geen dubbel minteken in de kop", tMinusKop(-87, "Beurs Americas") === "Beurs Americas is voorbij (87 dagen geleden)", String(tMinusKop(-87, "Beurs Americas")));
check("voor de beurs blijft het T-n", tMinusKop(12, "X") === "T-12 tot X");
check("op de dag zelf", tMinusKop(0, "X") === "Vandaag: X");
check("een dag geleden, enkelvoud", tMinusKop(-1, "X") === "X is voorbij (1 dag geleden)");

const voorbij = tekst(renderToStaticMarkup(createElement(AccountEventPacingWeergave, { data: basis })));
check("afgelopen: geen T--", !voorbij.includes("T--") && voorbij.includes("is voorbij"), voorbij);
check("afgelopen: geen pacing tegen de vorige editie", !voorbij.includes("loopt voor") && !voorbij.includes("Pacing vs vorige editie"), voorbij);
check("afgelopen: zegt wat er nodig is", voorbij.includes("volgende editie"), voorbij);

const komend = tekst(renderToStaticMarkup(createElement(AccountEventPacingWeergave, { data: { ...basis, daysToFair: 30 } })));
check("komend: de pacing staat er zoals altijd", komend.includes("T-30 tot Beurs Americas") && komend.includes("loopt voor") && komend.includes("Projectie"), komend);

console.log(`\n${passed} geslaagd, ${failed} gefaald`);
if (failed > 0) process.exit(1);
