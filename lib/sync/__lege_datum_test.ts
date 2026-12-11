// Test: de lege datum van de Google Ads API (lib/sync/lege-datum.ts).
// Draaien: tsx --tsconfig ./tsconfig.json lib/sync/__lege_datum_test.ts

import { geldigMomentOfNull } from "./lege-datum";
import { actieRijen } from "./conversieacties";
import { conversieactiesUitRijen } from "@/lib/analysis/maand-v3/detectoren-blok-c-data";

let passed = 0, failed = 0;
function check(naam: string, ok: boolean, detail = ""): void {
  if (ok) passed += 1;
  else { failed += 1; console.error(`  FAIL  ${naam}  ${detail}`); }
}

check("1969-12-31 18:00:00 (Chicago) is leeg", geldigMomentOfNull("1969-12-31 18:00:00") === null);
check("1970-01-01 01:00:00 (Amsterdam) is leeg", geldigMomentOfNull("1970-01-01 01:00:00") === null);
check("leeg en null zijn leeg", geldigMomentOfNull("") === null && geldigMomentOfNull(null) === null && geldigMomentOfNull(undefined) === null);
check("onleesbaar is leeg", geldigMomentOfNull("gisteren") === null);
check("een echte datum blijft", geldigMomentOfNull("2026-11-30 14:02:11") === "2026-11-30 14:02:11");

// De sync schrijft de lege waarde niet als datum weg.
const rijen = actieRijen([{ id: "1", name: "Telefoonverkoop", status: "ENABLED", type: "UPLOAD_CLICKS", category: "PURCHASE", primaryForGoal: true, laatsteVerzoekOp: "1969-12-31 18:00:00" }] as never, "c1", "2026-12-11T00:00:00Z");
check("sync: last_request_at van 1969 wordt null", rijen[0]?.last_request_at === null, JSON.stringify(rijen[0]));

// En de analyse leest een al opgeslagen lege waarde ook als onbekend (de rijen van vóór deze bouw).
const acties = conversieactiesUitRijen([{ conversion_action_id: "1", name: "Chatgesprek", status: "ENABLED", type: "GOOGLE_ANALYTICS_4_CUSTOM", primary_for_goal: true, last_request_at: "1969-12-31 18:00:00" }]);
check("analyse: last_request_at van 1969 is onbekend", acties[0]?.laatsteVerzoekOp === null, JSON.stringify(acties[0]));

console.log(`\nlege datum: ${passed} geslaagd, ${failed} gefaald`);
if (failed > 0) process.exit(1);
