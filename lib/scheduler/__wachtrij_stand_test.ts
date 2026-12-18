// Test: de stand en de meldingen van de analysewachtrij (lib/scheduler/wachtrij-stand.ts, wachtrij-meldingen.ts).
// Draaien: tsx lib/scheduler/__wachtrij_stand_test.ts

import { maakStand } from "./wachtrij-stand";
import { wachtrijMeldingen } from "./wachtrij-meldingen";
import { nieuweCapaciteit, type WachtrijItem } from "./wachtrij-kern";

let passed = 0, failed = 0;
function check(label: string, cond: boolean, detail = ""): void {
  if (cond) passed += 1;
  else { failed += 1; console.error(`  FAIL  ${label}  ${detail}`); }
}

const T = Date.parse("2027-02-01T05:30:00Z"); // 06:30 Amsterdam
let n = 0;
const rij = (o: Partial<WachtrijItem>): WachtrijItem => ({
  id: `r${++n}`, client_id: `k${n}`, agency_id: "a", soort: "monthly", channel: "google_ads", sop_type: "monthly", afrond_sectie: "full", cyclus: "2027-02",
  status: "rij", reden: null, venster_van: T - 3 * 3_600_000, venster_tot: Date.parse("2027-02-01T06:00:00Z"), niet_voor: null, prioriteit: 50,
  pogingen_nacht: 0, storingen_nacht: 0, nachten_mislukt: 0, claim_token: null, geclaimd_op: null, lease_tot: null, job_id: null,
  reservering_eur: 0.85, reservering_usd: 0.92, laatste_code: null, laatste_fout: null, meting: null, created_at: n, updated_at: n, ...o,
});

const cap = { ...nieuweCapaciteit(8), effectief: 2, afkoelen_tot: T - 20 * 60_000, overbelasting_bron: "rate_limit", budget: { gelezen_op: T, bureaus: { a: null, b: 0.1 }, sleutel_over_usd: 40 } };
const rijen = [
  ...Array.from({ length: 20 }, () => rij({})),
  rij({ status: "loopt", geclaimd_op: T - 60_000 }),
  rij({ status: "wacht", reden: "spreiding" }), rij({ status: "wacht", reden: "spreiding" }),
  rij({ status: "opgegeven", laatste_fout: "kapot" }),
];
const stand = maakStand(rijen, cap, 1, T);
check("lopend telt de knop mee", stand.lopend === 2 && stand.handmatig === 1);
check("per status", stand.perStatus.rij === 20 && stand.perStatus.loopt === 1 && stand.perStatus.opgegeven === 1);
check("per reden", stand.perReden.spreiding === 2);
check("20 maandruns in 30 minuten met 2 tegelijk: een deel haalt het venster niet", stand.haaltVensterNiet > 10, String(stand.haaltVensterNiet));
check("bureau zonder ruimte", stand.budget.bureausZonderRuimte.join() === "b");
const m = wachtrijMeldingen(stand, T);
check("melding: venster niet gehaald", m.some((x) => /halen naar schatting hun venster niet/.test(x.message)));
check("melding: opgegeven (rood)", m.some((x) => x.severity === "critical" && /opgegeven/.test(x.message)));
check("melding: rem langer dan 30 minuten", m.some((x) => /rem staat op 2 van 8/.test(x.message)));
check("melding: bureau zonder ruimte", m.some((x) => /zonder ruimte/.test(x.message)));
check("geen stand: geen meldingen", wachtrijMeldingen(null, T).length === 0);
const rustig = maakStand([rij({ venster_tot: T + 3 * 3_600_000 })], nieuweCapaciteit(8), 0, T);
check("rustige nacht: geen meldingen", wachtrijMeldingen(rustig, T).length === 0, JSON.stringify(wachtrijMeldingen(rustig, T)));

console.log(`wachtrij-stand: ${passed} geslaagd, ${failed} gefaald`);
if (failed > 0) process.exit(1);
