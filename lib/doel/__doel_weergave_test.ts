// Weergaveregels van Doelen & voortgang (visuele ronde 11 december 2026, C3, C4, C5).
import { budgetBesluit, cpaDoelWeergave, doelbalkPosities, gemiddeldeBenutting } from "./doel-weergave";
import { budgetAdvies } from "./jaardoel";

let passed = 0;
let failed = 0;
function check(name: string, ok: boolean, detail = "") {
  if (ok) passed++;
  else { failed++; console.error(`FAIL ${name}${detail ? `: ${detail}` : ""}`); }
}

// C3: het doel is het kleinste getal: het staat links van de prognose, niet als eindpunt.
const p = doelbalkPosities(180_000, 300_000, 243_493);
check("C3: doel staat op zijn eigen plek", p.doelPct != null && p.doelPct < p.prognosePct, JSON.stringify(p));
check("C3: grootste getal net onder 100%", Math.abs(p.prognosePct - 100 / 1.05) < 0.01, String(p.prognosePct));
check("C3: volgorde van klein naar groot", p.volgorde.join(",") === "gerealiseerd,doel,prognose", p.volgorde.join(","));
const q = doelbalkPosities(100, 200, 1000);
check("C3: doel het grootst, prognose op schaal", q.doelPct! > q.prognosePct && Math.abs(q.prognosePct - 20 / 1.05) < 0.01);
check("C3: geen doel, geen markering", doelbalkPosities(1, 2, 0).doelPct === null);

// C4: CPA-doel 0 is geen doel; het afgeleide doel telt dan, met die naam.
check("C4: ingesteld 0 valt terug op afgeleid", cpaDoelWeergave(0, 178)?.herkomst === "afgeleid" && cpaDoelWeergave(0, 178)?.waarde === 178);
check("C4: ingesteld gaat voor", cpaDoelWeergave(45, 178)?.waarde === 45);
check("C4: zonder beide geen doel", cpaDoelWeergave(0, null) === null);

// C5: een efficiëntie-advies geeft geen "verhogen" of "capaciteit", ook niet bij lage benutting.
const rec = { behindTarget: true, efficiencyBottleneck: true, currentCpa: 313, cpaTarget: 178, spendIncreasePct: 40, requiredMonthlySpend: 9000 };
const eff = budgetAdvies(rec, [], true);
check("C5: efficientie-advies", eff.soort === "efficientie");
check("C5: efficientie geeft geen budgetbesluit", budgetBesluit(eff, 0.2) === "efficientie");
const bud = budgetAdvies({ ...rec, efficiencyBottleneck: false }, [], true);
check("C5: budget met lage benutting is capaciteit", budgetBesluit(bud, 0.3) === "capaciteit");
check("C5: budget met goede benutting is verhogen", budgetBesluit(bud, 0.9) === "verhogen");
check("C5: doel geldt niet: geen besluit", budgetBesluit(budgetAdvies(rec, [], false), 0.2) === null);
check("C5: meting gaat voor", budgetBesluit(budgetAdvies(rec, ["mrt 2026"], true), 0.2) === "meting");
check("benutting zonder budget is null", gemiddeldeBenutting([{ cost: 10, dailyBudget: 0 }]) === null);
check("benutting begrensd op 100%", gemiddeldeBenutting([{ cost: 9000, dailyBudget: 100 }]) === 1);

console.log(`doel-weergave: ${passed} geslaagd, ${failed} gefaald`);
if (failed) process.exit(1);
