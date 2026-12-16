// Test: het verwachte effect van een productactie komt alleen uit de rijen van die producten (jury maandrun 12 december
// 2026, fatale fout b, verbeterpunt 2).
// Draaien: tsx --tsconfig ./tsconfig.json lib/analysis/__product_effect_test.ts
//
// "Pauzeer of sluit product A en B uit in de productgroep van Shopping Z" kreeg "Bespaart de kosten van Shopping Z:
// 1.559,53" (de hele campagne), terwijl de twee producten samen 1.001,78 kostten en in de lopende maand al 992,06. Op de
// oude code: het campagnebedrag. Verzonnen producten en bedragen in dezelfde verhouding.

import { aanbevelingenUitStapacties, productEffect, productKostenUit } from "./maand-aanbevelingen";
import type { ParsedStepOutput } from "./monthly-structured";

let passed = 0, failed = 0;
function check(naam: string, ok: boolean, detail = ""): void {
  if (ok) passed += 1;
  else { failed += 1; console.error(`  FAIL  ${naam}  ${detail}`); }
}

const CAMPAGNE = "Shopping | Merk Mu | Feb 2020";
const A = "shopify_us_1000000000001_2000000000001", B = "shopify_us_1000000000002_2000000000002";
const rijen = [
  { date: "2026-11-01", product_item_id: A, product_title: "Bank Een", cost: 718.98 },
  { date: "2026-11-01", product_item_id: B, product_title: "Bank Twee", cost: 282.80 },
  { date: "2026-11-01", product_item_id: "shopify_us_1000000000003_2000000000003", product_title: "Stoel", cost: 557.75 },
  { date: "2026-10-01", product_item_id: A, product_title: "Bank Een", cost: 400 },
];
const lopend = [
  { date: "2026-12-01", product_item_id: A, product_title: "Bank Een", cost: 644.73 },
  { date: "2026-12-01", product_item_id: B, product_title: "Bank Twee", cost: 347.33 },
];
const pk = productKostenUit(rijen, "2026-11", lopend);
const ACTIE = `Pauzeer of sluit product ${A} (Bank Een) en ${B} (Bank Twee) uit in de productgroep van ${CAMPAGNE}`;

const effect = productEffect(ACTIE, pk, "2026-11") ?? "";
check("de kosten van de twee producten, niet van de campagne", /€1\.001,78 in 2026-11/.test(effect) && !/1\.559,53/.test(effect), effect);
check("de lopende maand erbij", /lopende maand tot 2026-12-01 al €992,06/.test(effect), effect);
const zacht = productEffect(`Zet ${A} en ${B} in een eigen productgroep met een laag bod`, pk, "2026-11") ?? "";
check("een laag bod is een bovengrens", /^Hoogstens de kosten/.test(zacht) && /bovengrens/.test(zacht), zacht);
check("een product dat niet in de rijen staat: geen bedrag, en niet dat van de campagne", /geen bedrag/.test(productEffect("Pauzeer product shopify_us_9_9 in Shopping Z", pk, "2026-11") ?? ""));
check("tegenvoorbeeld: een campagneactie is geen productactie", productEffect(`Pauzeer ${CAMPAGNE}`, pk, "2026-11") === null);

// Door de eindlaag: het doel van de aanbeveling.
const stap: ParsedStepOutput = { stepNumber: 6, stepName: "Producten", status: "OP SCHEMA", narrative: "", step_conclusion: "", log_entries: [], findings: [],
  actions: [{ actie: ACTIE, campagne: CAMPAGNE, verwachte_impact: "Bespaart 1.559,53" }] } as unknown as ParsedStepOutput;
const kosten = new Map([[CAMPAGNE, 1559.53]]);
const zonder = aanbevelingenUitStapacties([stap], { stappenZonderData: [], campagnes: [CAMPAGNE], kostenFocusmaand: kosten, focusMaand: "2026-11" });
const met = aanbevelingenUitStapacties([stap], { stappenZonderData: [], campagnes: [CAMPAGNE], kostenFocusmaand: kosten, focusMaand: "2026-11", productKosten: pk });
check("eindlaag: het doel draagt nooit het bedrag van de campagne", !/1\.559,53/.test(zonder[0]?.doel ?? "") && !/1\.559,53/.test(met[0]?.doel ?? ""), `${zonder[0]?.doel} | ${met[0]?.doel}`);
check("eindlaag: met de productrijen het bedrag van de producten", /€1\.001,78/.test(met[0]?.doel ?? ""), met[0]?.doel);

console.log(`\nproducteffect: ${passed} geslaagd, ${failed} gefaald`);
if (failed > 0) process.exit(1);
