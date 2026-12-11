// De T-minus-kaart bij een afgelopen editie (Klantinstellingen > Beurzen & momenten). Is de laatste
// ingevoerde editie voorbij en is er geen volgende, dan stond er "T--87 tot <beurs>" (dubbel
// minteken) en "Pacing vs vorige editie +77% loopt voor", alsof de beurs nog moest komen.
//
// Draaien: tsx --tsconfig ./tsconfig.json lib/fair/__tminus_afgelopen_test.ts

import "../__test_supabase_env"; // eerst: zie dat bestand
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { AccountEventPacingWeergave, tMinusKop, type Pacing } from "../../components/dashboard/account-event-pacing";
import { alignEditionsAtEqualDaysOut } from "./event-time-axis";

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

// Met een ingekorte vergelijking (vorige editie pas data vanaf D-30) is currentCumulative de som
// over de laatste 30 dagen. Na afloop noemde de kaart die deelsom "de opbouw van die editie".
const ingekort = tekst(renderToStaticMarkup(createElement(AccountEventPacingWeergave, { data: { ...basis, currentCumulative: 3100, fullCumulative: 11497 } })));
check("afgelopen met ingekorte vergelijking: de volledige opbouw, niet de deelsom", ingekort.includes("Opbouw van die editie: 11.497") && !ingekort.includes("3.100"), ingekort);

{
  // De vergelijking zelf levert de volledige stand naast de ingekorte.
  const editie = (id: string, beurs: string, start: string) => ({ editionId: id, fairStartDate: beurs, fairEndDate: beurs, campaignStartDate: start });
  const punten = (van: string, tot: string) => {
    const uit: { date: string; value: number }[] = [];
    for (let d = new Date(`${van}T00:00:00Z`); d <= new Date(`${tot}T00:00:00Z`); d.setUTCDate(d.getUTCDate() + 1)) uit.push({ date: d.toISOString().slice(0, 10), value: 1 });
    return uit;
  };
  const v = alignEditionsAtEqualDaysOut(
    { edition: editie("2026", "2026-06-01", "2025-12-01"), points: punten("2025-12-01", "2026-06-01") },
    { edition: editie("2025", "2025-06-01", "2024-12-01"), points: punten("2025-05-02", "2025-06-01") },
    "2026-08-01",
    "2025-05-02",
  );
  check("ingekorte vergelijking: comparedFromDaysOut gezet", v.comparable && v.comparedFromDaysOut != null, JSON.stringify(v));
  check("volledigeStand is de hele opbouw, currentCumulative de deelsom", (v.volledigeStand ?? 0) > v.currentCumulative, JSON.stringify(v));
}

const komend = tekst(renderToStaticMarkup(createElement(AccountEventPacingWeergave, { data: { ...basis, daysToFair: 30 } })));
check("komend: de pacing staat er zoals altijd", komend.includes("T-30 tot Beurs Americas") && komend.includes("loopt voor") && komend.includes("Projectie"), komend);

console.log(`\n${passed} geslaagd, ${failed} gefaald`);
if (failed > 0) process.exit(1);
