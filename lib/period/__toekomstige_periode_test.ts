// Een periode die pas na de laatste dagrij begint (een beurs die nog moet komen), telde in de
// vergelijking als een gemeten nul: "-100,0% conversies" en een totaaltegel "Conversies 0, -100%,
// ongunstig, was 8", terwijl dezelfde kaart zei dat er nog geen dagdata was. telDagVergelijking zet
// zo'n kanaal nu buiten het percentage, met de reden; een periode die deels na de laatste rij valt,
// blijft gepaard zoals voorheen (de lopende periode t/m gisteren).
//
// Draaien: tsx --tsconfig ./tsconfig.json lib/period/__toekomstige_periode_test.ts

import { telDagVergelijking, type GoogleDagRij } from "./dag-telling";
import { addDays } from "../reporting-date";

let passed = 0, failed = 0;
function check(label: string, cond: boolean, detail = ""): void {
  if (cond) passed += 1;
  else { failed += 1; console.error(`  FAIL  ${label}  ${detail}`); }
}

const dagen: GoogleDagRij[] = [];
for (let d = "2025-11-01"; d <= "2026-12-04"; d = addDays(d, 1)) dagen.push({ date: d, impressions: 100, clicks: 10, cost: 10, conversions: 1, conversions_value: 40 });

{
  // De komende editie (10 jun 2027) tegen de vorige (10 jun 2026); de dagrijen lopen t/m 4 dec 2026.
  const v = telDagVergelijking({ start: "2027-06-10", eind: "2027-06-10" }, { start: "2026-06-10", eind: "2026-06-10" }, { google: { dagen } });
  const g = v.perKanaal.find((k) => k.kanaal === "google")!;
  check("een periode na de laatste dagrij wordt niet gepaard", g.gepaard === null, JSON.stringify(g.gepaard));
  check("en zegt waarom", !!g.uitleg?.includes("4 dec 2026") && !!g.uitleg.includes("valt buiten het percentage"), String(g.uitleg));
  check("Google staat bij de ongepaarde kanalen", v.ongepaard.includes("google"), JSON.stringify(v.ongepaard));
  check("geen -100% in de deltas", v.deltas.conversions.pct === null, JSON.stringify(v.deltas.conversions));
}

{
  // Ook andersom: de vergelijkingsperiode na de laatste rij.
  const v = telDagVergelijking({ start: "2026-06-10", eind: "2026-06-10" }, { start: "2027-06-10", eind: "2027-06-10" }, { google: { dagen } });
  const g = v.perKanaal.find((k) => k.kanaal === "google")!;
  check("een vergelijkingsperiode na de laatste rij wordt ook niet gepaard", g.gepaard === null && !!g.uitleg?.includes("de vergelijkingsperiode"), String(g.uitleg));
}

{
  // Deels na de laatste rij (lopende periode): blijft gepaard, zoals voorheen.
  const v = telDagVergelijking({ start: "2026-11-28", eind: "2026-12-10" }, { start: "2025-11-28", eind: "2025-12-10" }, { google: { dagen } });
  const g = v.perKanaal.find((k) => k.kanaal === "google")!;
  check("een periode die deels na de laatste rij valt, blijft gepaard", !!g.gepaard, String(g.uitleg));
}

console.log(`\n${passed} geslaagd, ${failed} gefaald`);
if (failed > 0) process.exit(1);
