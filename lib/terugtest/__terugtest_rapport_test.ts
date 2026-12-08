// T15 (docs/terugtest.md): het terugtestrapport als markdown. Puur.
//
// Draaien: tsx lib/terugtest/__terugtest_rapport_test.ts

import { terugtestMarkdown, VASTE_BEPERKINGEN } from "./rapport";
import { tijdgrenzen } from "./tijdgrens";
import type { TerugtestUitvoer } from "./run";
import type { Opvang } from "./context";

let passed = 0, failed = 0;
const check = (name: string, cond: boolean, detail = "") => {
  if (cond) { passed++; console.log(`  PASS  ${name}`); }
  else { failed++; console.log(`  FAIL  ${name}  ${detail}`); }
};

const op = (tabel: string, actie: Opvang["actie"], rijen: Array<Record<string, unknown>>): Opvang => ({ tabel, actie, rijen, filters: [], op: "2026-12-08T10:00:00Z" });
const basis = (o: Partial<TerugtestUitvoer>): TerugtestUitvoer => ({
  versie: 1, klant: "gads-1", peildatum: "2026-03-02", cadans: "weekly", kanaal: "google_ads", jobId: "job-1",
  gestartOp: "2026-12-08T10:00:00Z", klaarOp: "2026-12-08T10:05:00Z", httpStatus: 200, grenzen: tijdgrenzen("2026-03-02"),
  maxEuro: null, kosten: { eur: 0.1234, aanroepen: 5, schattingen: 1 }, meldingen: [], geweigerd: [], toegepast: {}, gelezen: {},
  opgevangen: [], analyse: {}, ...o,
});

console.log("weekly met full-sectie");
const md = terugtestMarkdown(basis({
  meldingen: ["GA4 overgeslagen in een terugtest"],
  geweigerd: ["tabel x staat niet in TIJDREGELS"],
  toegepast: { ads_account_weekly: "week_start <= P-7" },
  gelezen: { ads_account_weekly: 3 },
  opgevangen: [
    op("sop_analysis_output", "upsert", [{ section: "Account Health Check", step_number: 1, output: "stap een" }]),
    op("sop_analysis_output", "upsert", [{ section: "full", output: "DE VOLLEDIGE WEEKANALYSE" }]),
    op("sop_insights", "insert", [{ severity: "high", title: "CPA stijgt", description: "d1" }, { severity: "low", title: "CTR", description: "d2" }]),
    op("sop_recommendations", "insert", [
      { hypothesis: "Verlaag bod", expected_result: "lagere CPA", ice_total: 7, rationale: "feit F1" },
      { hypothesis: "Pauzeer term", expected_result: "minder verspilling", ice_total: 6, rationale: "feit F2" },
      { hypothesis: "Budget omhoog", expected_result: "meer volume", ice_total: 5, rationale: "Eerst controleren: geen dagdata" },
    ]),
    op("sop_tasks", "insert", [{ priority: "high", title: "Bod verlagen", affected_campaign: "Merk", due_date: "2026-03-09" }, { priority: "low", title: "Term", due_date: "2026-03-16" }]),
    op("sprint_hypotheses", "insert", [{ hypothesis: "Voorstel A" }]),
    op("sop_tasks", "update", [{ status: "vervangen" }]),
  ],
}));
check("kop met klant, peildatum, cadans", md.includes("# Terugtest gads-1: weekly op peildatum 2026-03-02"));
check("HTTP-status", md.includes("HTTP-status: 200"));
check("kosten met aantal aanroepen en schattingen", md.includes("€ 0.1234") && md.includes("5 aanroep(en)") && md.includes("1 geschat"));
check("vaste beperkingen", VASTE_BEPERKINGEN.every((b) => md.includes(b)) && md.includes("conversievertraging"));
check("meldingen, toegepast, gelezen, geweigerd", md.includes("GA4 overgeslagen") && md.includes("ads_account_weekly: week_start <= P-7; 3 rij(en)") && md.includes("tabel x staat niet in TIJDREGELS"));
const analyse = md.split("## Analyse")[1]?.split("## Bevindingen")[0] ?? "";
check("Analyse = de full-tekst (niet de stappen)", analyse.includes("DE VOLLEDIGE WEEKANALYSE") && !analyse.includes("stap een"));
check("bevindingen", md.includes("[high] **CPA stijgt**: d1"));
const controleren = md.split("### Eerst controleren")[1]?.split("## Taken")[0] ?? "";
check("aanbeveling met eerst controleren in een eigen subkop", controleren.includes("Budget omhoog") && !controleren.includes("Verlaag bod"));
check("taken met due_date", md.includes("[high] Bod verlagen (Merk), uiterlijk 2026-03-09"));
check("voorstellen", md.includes("## Voorstellen") && md.includes("Voorstel A"));
check("opgevangen schrijfacties per tabel en actie", md.includes("- sop_insights insert: 2") && md.includes("- sop_recommendations insert: 3") && md.includes("- sop_tasks update: 1") && md.includes("- sop_analysis_output upsert: 2"));

console.log("\nmonthly zonder full, met stappen in een andere volgorde");
const m = terugtestMarkdown(basis({
  cadans: "monthly",
  opgevangen: [
    op("sop_analysis_output", "upsert", [{ section: "stap drie", step_number: 3, output: "DRIE" }]),
    op("sop_analysis_output", "upsert", [{ section: "stap een", step_number: 1, output: "EEN" }]),
    op("sop_analysis_output", "upsert", [{ section: "structured_monthly_v2", step_number: 99, output: "STRUCTURED" }]),
    op("sop_analysis_output", "upsert", [{ section: "checkpoint_a", step_number: 0, output: "CHECKPOINT" }]),
    op("sop_analysis_output", "upsert", [{ section: "stap twee", step_number: 2, output: "TWEE" }]),
  ],
}));
const i1 = m.indexOf("EEN"), i2 = m.indexOf("TWEE"), i3 = m.indexOf("DRIE");
check("stappen 1, 2, 3 op volgorde", i1 > 0 && i1 < i2 && i2 < i3);
check("zonder structured en checkpoint", !m.includes("STRUCTURED") && !m.includes("CHECKPOINT"));

console.log("\n409 zonder opgevangen analyse");
const f = terugtestMarkdown(basis({ httpStatus: 409, analyse: { error: "Geen maand vóór maart 2025" } }));
check("Geen analyse-uitvoer met de fout", f.includes("Geen analyse-uitvoer. Fout: Geen maand vóór maart 2025") && f.includes("HTTP-status: 409 (Geen maand vóór maart 2025)"));
check("geen opgevangen schrijfacties: Geen.", /## Opgevangen schrijfacties[\s\S]*Geen\./.test(f));

console.log(`\n${passed} passed, ${failed} failed`);
if (failed > 0) process.exit(1);
