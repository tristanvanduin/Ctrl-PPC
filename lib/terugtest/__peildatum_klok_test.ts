// T1/T2 (docs/terugtest.md): de klok van een terugtest. Buiten de context is today() de Intl-klok en
// analyseNu() echt nu; binnen metTerugtest volgen today(), daysAgo, monthsAgo en analyseNu de
// peildatum, per verzoek geïsoleerd, ook na een await. opDag gaat voor. En de offset van middernacht
// in Amsterdam rond de zomertijd. Plus T1 voor de monthly: periodEnd in Europe/Amsterdam.
//
// Draaien: tsx lib/terugtest/__peildatum_klok_test.ts

import { today, daysAgo, monthsAgo, fmt, analyseNu, opDag, dagBeginInAmsterdam, REPORTING_TIMEZONE } from "../reporting-date";
import { metTerugtest, nieuweTerugtest } from "./context";
import { actieveTerugtest } from "./actief";

let passed = 0, failed = 0;
const check = (name: string, cond: boolean, detail = "") => {
  if (cond) { passed++; console.log(`  PASS  ${name}`); }
  else { failed++; console.log(`  FAIL  ${name}  ${detail}`); }
};
const ctx = (p: string) => nieuweTerugtest({ peildatum: p, cadans: "weekly", clientId: "gads-1", jobId: "j" });

async function main() {
  console.log("T1. buiten de context");
  const klok = new Intl.DateTimeFormat("en-CA", { timeZone: REPORTING_TIMEZONE }).format(new Date());
  check("today() is de Intl-klok", today() === klok, today());
  check("analyseNu() is binnen 2 s van Date.now()", Math.abs(analyseNu().getTime() - Date.now()) < 2000);
  check("geen actieve terugtest", actieveTerugtest() === null);

  console.log("\nT1. binnen metTerugtest(2026-03-02)");
  await metTerugtest(ctx("2026-03-02"), async () => {
    check("today()", today() === "2026-03-02", today());
    check("daysAgo(14)", daysAgo(14) === "2026-02-16", daysAgo(14));
    check("monthsAgo(13)", monthsAgo(13) === "2025-02-01", monthsAgo(13));
    check("fmt(analyseNu())", fmt(analyseNu()) === "2026-03-02", fmt(analyseNu()));
    check("analyseNu().getMonth()+1", analyseNu().getMonth() + 1 === 3);
    check("geneste opDag wint", opDag("2025-01-31", today) === "2025-01-31");
    check("na opDag weer de peildatum", today() === "2026-03-02");
    check("actieveTerugtest().peildatum", actieveTerugtest()?.peildatum === "2026-03-02");
  });

  console.log("\nT1. twee parallelle terugtests met een await ertussen");
  const [a, b] = await Promise.all([
    metTerugtest(ctx("2026-03-02"), async () => { const voor = today(); await new Promise((r) => setTimeout(r, 20)); return [voor, today(), fmt(analyseNu())]; }),
    metTerugtest(ctx("2025-11-03"), async () => { const voor = today(); await new Promise((r) => setTimeout(r, 5)); return [voor, today(), fmt(analyseNu())]; }),
  ]);
  check("P1 ziet zijn eigen dag, ook na de await", a.every((d) => d === "2026-03-02"), a.join(","));
  check("P2 ziet zijn eigen dag, ook na de await", b.every((d) => d === "2025-11-03"), b.join(","));
  check("na afloop weer de klok", today() === klok && actieveTerugtest() === null);

  console.log("\nT1. de monthly: analysemaand en periodEnd ook in Europe/Amsterdam");
  const vorigeTz = process.env.TZ;
  process.env.TZ = "Europe/Amsterdam";
  await metTerugtest(ctx("2026-03-02"), async () => {
    // Letterlijk de rekenregels uit app/api/analysis/monthly/route.ts.
    const now = analyseNu();
    const currentMonth = now.getMonth() + 1;
    const analysisYear = currentMonth === 1 ? now.getFullYear() - 1 : now.getFullYear();
    const lastCompleteMonth = currentMonth === 1 ? 12 : currentMonth - 1;
    const periodEnd = fmt(new Date(Date.UTC(analysisYear, lastCompleteMonth, 0)));
    check("periodEnd 2026-02-28 (met de lokale constructor was het 2026-02-27)", periodEnd === "2026-02-28", periodEnd);
    check("de oude vorm geeft hier inderdaad de dag ervoor (de test meet iets)", fmt(new Date(analysisYear, lastCompleteMonth, 0)) === "2026-02-27", fmt(new Date(analysisYear, lastCompleteMonth, 0)));
  });
  await metTerugtest(ctx("2026-01-05"), async () => {
    const now = analyseNu();
    const currentMonth = now.getMonth() + 1;
    const analysisYear = currentMonth === 1 ? now.getFullYear() - 1 : now.getFullYear();
    const lastCompleteMonth = currentMonth === 1 ? 12 : currentMonth - 1;
    check("januari: december van het jaar ervoor", fmt(new Date(Date.UTC(analysisYear, lastCompleteMonth, 0))) === "2025-12-31");
  });
  if (vorigeTz === undefined) delete process.env.TZ; else process.env.TZ = vorigeTz;

  console.log("\nT2. middernacht in Amsterdam");
  const gevallen: Array<[string, string]> = [
    ["2026-01-15", "2026-01-15T00:00:00+01:00"],
    ["2026-07-15", "2026-07-15T00:00:00+02:00"],
    ["2026-03-29", "2026-03-29T00:00:00+01:00"],
    ["2026-10-25", "2026-10-25T00:00:00+02:00"],
  ];
  for (const [dag, verwacht] of gevallen) check(`dagBeginInAmsterdam(${dag})`, dagBeginInAmsterdam(dag) === verwacht, dagBeginInAmsterdam(dag));

  console.log(`\n${passed} passed, ${failed} failed`);
  if (failed > 0) process.exit(1);
}

main().catch((e) => { console.error(e); process.exit(1); });
