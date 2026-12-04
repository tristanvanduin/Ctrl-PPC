// De kostenregel in het beheer (lib/analysis/llm-kosten-overzicht.ts), met vaste rijen.
// Draaien: tsx lib/analysis/__llm_kosten_overzicht_test.ts

import { bouwKostenOverzicht, budgetSignaal, stapVan, vorigeMaandStart, bedragVan, type KostenRij } from "./llm-kosten-overzicht";
import { USD_PER_EUR } from "./o2-targets-cost";

let passed = 0, failed = 0;
const check = (name: string, cond: boolean, detail = "") => {
  if (cond) { passed++; console.log(`  PASS  ${name}`); }
  else { failed++; console.log(`  FAIL  ${name}  ${detail}`); }
};

const NU = new Date("2026-12-15T12:00:00Z");

console.log("\n1. De maandgrenzen (UTC, zoals het plafond)");
check("vorige maand begint op 1 november", vorigeMaandStart(NU) === "2026-11-01T00:00:00.000Z", vorigeMaandStart(NU));
check("ook over de jaargrens", vorigeMaandStart(new Date("2027-01-03T00:00:00Z")) === "2026-12-01T00:00:00.000Z");

console.log("\n2. Optellen per bureau, niveau en stap");
const rijen: KostenRij[] = [
  { agency_id: "a", created_at: "2026-12-02T10:00:00Z", cost_eur: 1.5, niveau: "midden", kosten_bron: "openrouter", sop_type: "monthly", step_label: "Stap 1" },
  { agency_id: "a", created_at: "2026-12-03T10:00:00Z", cost_eur: "0.5", niveau: "zwaar", kosten_bron: "schatting", sop_type: "monthly", step_label: "Hypotheses" },
  { agency_id: "a", created_at: "2026-12-04T10:00:00Z", cost_eur: null, niveau: "licht", sop_type: "search_terms", step_label: "batch 1" },
  { agency_id: "a", created_at: "2026-11-20T10:00:00Z", cost_eur: 3, niveau: "midden", sop_type: "monthly", step_label: "Stap 1" },
  { agency_id: "b", created_at: "2026-12-05T10:00:00Z", cost_eur: 9, call_label: "chat" },
  { agency_id: null, created_at: "2026-12-06T10:00:00Z", cost_eur: 0.25, sop_type: "portfolio_synthesis" },
  { agency_id: "a", created_at: "2026-10-31T23:59:59Z", cost_eur: 100 },
];
const o = bouwKostenOverzicht(rijen, [
  { id: "a", name: "Bureau A", llm_maandbudget_eur: 2.5 },
  { id: "b", name: "Bureau B", llm_maandbudget_eur: null },
  { id: "c", name: "Bureau C", llm_maandbudget_eur: "1" },
], NU);
const a = o.bureaus.find((b) => b.agencyId === "a")!;
const b = o.bureaus.find((x) => x.agencyId === "b")!;
const c = o.bureaus.find((x) => x.agencyId === "c")!;
const zonder = o.bureaus.find((x) => x.agencyId === null)!;
check("periodes", o.dezeMaand === "2026-12" && o.vorigeMaand === "2026-11", `${o.dezeMaand} ${o.vorigeMaand}`);
check("bureau A deze maand 2,00 en vorige maand 3,00 (oktober telt niet)", a.dezeMaand === 2 && a.vorigeMaand === 3, JSON.stringify(a));
check("een rij zonder bedrag telt als aanroep en apart, niet als nul", a.aanroepen === 3 && a.zonderBedrag === 1, JSON.stringify(a));
check("het geschatte deel staat apart", a.geschat === 0.5, String(a.geschat));
check("vorige maand: de rij zonder kosten_bron telt als geschat, niet als afgerekend", a.vorigeMaandGeschat === 3, String(a.vorigeMaandGeschat));
check("totaal geschat deze maand: de schatting plus de rijen zonder bron (B en zonder bureau)", o.totaal.geschat === 9.75, String(o.totaal.geschat));
check("totaal deze maand", o.totaal.dezeMaand === 11.25, String(o.totaal.dezeMaand));
check("calls zonder bureau apart", zonder.naam === "zonder bureau" && zonder.dezeMaand === 0.25);
check("een bureau zonder verbruik staat er ook in", c.dezeMaand === 0 && c.aanroepen === 0);
check("gesorteerd op kosten deze maand", o.bureaus[0].agencyId === "b", o.bureaus.map((x) => x.naam).join(","));
const midden = o.perNiveau.find((g) => g.sleutel === "midden")!;
check("per niveau: midden 1,50 deze maand, 3,00 vorige", midden.dezeMaand === 1.5 && midden.vorigeMaand === 3, JSON.stringify(midden));
check("rijen zonder niveau (vóór migratie 113) heten onbekend", o.perNiveau.some((g) => g.sleutel === "onbekend"));
check("per stap: soort en stapnaam", o.perStap.some((g) => g.sleutel === "monthly · Stap 1" && g.dezeMaand === 1.5 && g.vorigeMaand === 3));

console.log("\n2b. Een rij ZONDER kosten_bron is geen afgerekend bedrag");
{
  // Historische rijen (oude prijstabel) en alle rijen zolang migratie 113 niet gedraaid is.
  const h = bouwKostenOverzicht([{ agency_id: "a", created_at: "2026-12-02T00:00:00Z", cost_eur: 1.5 }], [{ id: "a", name: "A" }], NU);
  check("telt mee in de som", h.totaal.dezeMaand === 1.5);
  check("maar staat volledig als geschat", h.totaal.geschat === 1.5, String(h.totaal.geschat));
  const w = bouwKostenOverzicht([{ agency_id: "a", created_at: "2026-12-02T00:00:00Z", cost_eur: 1.5, kosten_bron: "openrouter" }], [{ id: "a", name: "A" }], NU);
  check("met kosten_bron openrouter: niets geschat", w.totaal.geschat === 0 && w.totaal.dezeMaand === 1.5);
}

console.log("\n2c. cost_usd (exact) wint van cost_eur (vier decimalen in de database)");
{
  check("cost_usd omgerekend", bedragVan({ cost_eur: 0, cost_usd: 0.00004 }) === 0.00004 / USD_PER_EUR);
  check("zonder cost_usd: cost_eur", bedragVan({ cost_eur: "0.0123", cost_usd: null }) === 0.0123);
  check("geen van beide: null", bedragVan({}) === null);
  const k = bouwKostenOverzicht(
    Array.from({ length: 100 }, () => ({ agency_id: "a", created_at: "2026-12-02T00:00:00Z", cost_eur: 0, cost_usd: 0.00004, kosten_bron: "openrouter" })),
    [{ id: "a", name: "A" }], NU,
  );
  check("honderd aanroepen van een fractie van een cent tellen op, niet tot nul", Math.abs(k.totaal.dezeMaand - 0.004 / USD_PER_EUR) < 1e-6, String(k.totaal.dezeMaand));
}

console.log("\n3. Het budgetsignaal");
check("bureau A: 2,00 van 2,50 = 80% -> bijna", a.signaal === "bijna" && a.aandeel === 0.8, JSON.stringify(a));
check("bureau B zonder budget: geen signaal", b.signaal === "geen_budget" && b.budget === null && b.aandeel === null);
check("bureau C: 0 van 1 -> ruim", c.signaal === "ruim" && c.budget === 1);
check("erover -> over", budgetSignaal(11, 10).signaal === "over");
check("precies op het budget is bijna, niet over", budgetSignaal(10, 10).signaal === "bijna");
check("een budget van 0 is geen budget", budgetSignaal(5, 0).signaal === "geen_budget");

console.log("\n4. De staplabels");
check("alleen een aanroeplabel", stapVan({ created_at: "", call_label: "chat" }) === "chat");
check("niets", stapVan({ created_at: "" }) === "onbekend");

console.log(`\nRESULTAAT: ${passed} geslaagd, ${failed} gefaald\n`);
if (failed > 0) process.exit(1);
