// Doelen & voortgang: de statusbanner en "Wat betekent dit voor het traject?" wegen de CPA- en
// budgetkaart mee (lib/doel/nevendoelen.ts).
//
// Het geval uit de ronde van 11 december 2026: groen "OP KOERS: de prognose ligt 128% boven het
// jaardoel" en "Bij ongewijzigd beleid wordt het doel ruim gehaald", boven een rode kaart kosten per
// lead (+35% tegen doel) en een rode budgetkaart (+206%). Status en impactzinnen keken alleen naar
// het conversie- of omzetdoel.
//
// Draaien: tsx --tsconfig ./tsconfig.json lib/doel/__nevendoelen_test.ts

import "../__test_supabase_env"; // eerst: zie dat bestand
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { computeForecast } from "../forecast";
import type { ClientHistoricalData, MonthlyRecord } from "../types";
import type { HealthScore } from "../health-score";
import { nevendoelen, nevendoelenVoorReeks, nevendoelenZin, nevendoelSlecht } from "./nevendoelen";
import { computeBusinessImpact, computeTrajectStatus } from "../../components/dashboard/dgm-view";

let passed = 0, failed = 0;
function check(label: string, cond: boolean, detail = ""): void {
  if (cond) passed += 1;
  else { failed += 1; console.error(`  FAIL  ${label}  ${detail}`); }
}

type Rij = [conversies: number, kosten: number, omzet: number];
const naarMaanden = (rijen: Rij[]): MonthlyRecord[] =>
  rijen.map(([conversions, adSpend, revenue], i) => ({ month: i + 1, conversions, adSpend, revenue, weeks: [] }));
const J2025: Rij[] = Array.from({ length: 12 }, (_, i) => [100 + i, 10000, 20000]);
const J2026: Rij[] = Array.from({ length: 10 }, (_, i) => [300 + i, 30000, 50000]);
const maak = (doel: ClientHistoricalData["targetCurrentYear"]): ClientHistoricalData => ({
  clientId: "proef",
  currentYear: 2026,
  targetCurrentYear: doel,
  historicalYears: { 2025: naarMaanden(J2025) },
  currentYearData: [...naarMaanden(J2026), null, null],
  doelHerkomst: { conversions: { soort: "absoluut" }, revenue: { soort: "absoluut" }, adSpend: { soort: "absoluut" } },
});
const gezond = { total: 85, grade: "A", assessedCount: 5, anomalies: [] } as unknown as HealthScore;

// Conversies ver boven doel, budget ver boven budget (de geest van de demo).
const uit = computeForecast(maak({ conversions: 1500, revenue: 0, adSpend: 117000 }));
const neven = nevendoelen(uit, 45, "kosten per lead");
check("het hoofddoel staat ruim boven doel", uit.conversions.kpi.diffPct > 5, String(uit.conversions.kpi.diffPct));
check("het budget is een nevendoel ver erboven", nevendoelSlecht(neven) && neven.some((d) => d.sleutel === "adSpend" && d.oordeel === "slecht"), JSON.stringify(neven));
check("kosten per lead boven het ingestelde doel is slecht (lager is beter)", neven.some((d) => d.sleutel === "cpa" && d.oordeel === "slecht" && d.diffPct > 0), JSON.stringify(neven));

const status = computeTrajectStatus(uit, gezond, neven);
check("niet groen met een rood budget en een rode CPA", status.status !== "groen", status.status);
check("de samenvatting noemt welke doelen", status.summary.includes("budget") && status.summary.includes("kosten per lead"), status.summary);

const impact = computeBusinessImpact(uit, true, neven);
check("geen kale 'doel ruim gehaald'", !impact.some((s) => s.type === "positive" && s.text.includes("ruim gehaald")), JSON.stringify(impact.map((s) => s.text)));
check("de budgetoverschrijding staat erin", impact.some((s) => s.type === "critical" && s.text.includes("boven het budget")), JSON.stringify(impact.map((s) => s.text)));

// Geldt het jaardoel niet op deze reeks (doelGeldt false: een klant met meer kanalen zonder blended
// reeks), dan geen kritieke budgetregel over een budget dat daar niet geldt; de pagina onderdrukt het
// budgetadvies daar al.
const zonderReeks = computeBusinessImpact(uit, false, neven);
check("doelGeldt false: geen kritieke budgetregel", !zonderReeks.some((s) => s.text.includes("boven het") && s.text.includes("budget")), JSON.stringify(zonderReeks.map((s) => s.text)));
check("doelGeldt false: budget telt niet mee in de nevendoelen", !nevendoelenVoorReeks(neven, false).some((d) => d.sleutel === "adSpend") && nevendoelenVoorReeks(neven, true).length === neven.length);
const statusZonderReeks = computeTrajectStatus(uit, gezond, nevendoelenVoorReeks(neven, false));
check("doelGeldt false: de status noemt het budget niet", !statusZonderReeks.summary.includes("budget"), statusZonderReeks.summary);
const dgm = readFileSync(join(import.meta.dirname, "../../components/dashboard/dgm-view.tsx"), "utf8");
check("de pagina geeft de status alleen nevendoelen die op de reeks gelden", /const neven = nevendoelenVoorReeks\(nevendoelen\([^)]*\), doelGeldt\);/.test(dgm));

// Alles binnen doel: groen blijft groen, zonder extra zin.
const binnen = computeForecast(maak({ conversions: 1500, revenue: 0, adSpend: uit.adSpend.kpi.adjustedAnnual }));
const nevenBinnen = nevendoelen(binnen, 1000, "kosten per lead");
check("budget op de prognose en een ruim CPA-doel: alles goed", !nevendoelSlecht(nevenBinnen) && nevendoelenZin(nevenBinnen) === null, JSON.stringify(nevenBinnen));
const statusBinnen = computeTrajectStatus(binnen, gezond, nevenBinnen);
check("en dan blijft het groen", statusBinnen.status === "groen", statusBinnen.status + " " + statusBinnen.summary);
check("met 'ruim gehaald'", computeBusinessImpact(binnen, true, nevenBinnen).some((s) => s.type === "positive" && s.text.includes("ruim gehaald")));

console.log(`\n${passed} geslaagd, ${failed} gefaald`);
if (failed > 0) process.exit(1);
