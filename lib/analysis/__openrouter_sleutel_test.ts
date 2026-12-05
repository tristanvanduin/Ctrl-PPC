// Test: de stand van de OpenRouter-sleutel (lib/analysis/openrouter-sleutel.ts).
// Draaien: tsx --tsconfig ./tsconfig.json lib/analysis/__openrouter_sleutel_test.ts
//
// Waarom: op 5 december 2026 was de limiet van $10 op, zonder reset, en faalde elke aanroep met een
// 403 zonder dat het beheer het liet zien. De eerste case is exact dat antwoord.

import { sleutelStand, BIJNA_DREMPEL } from "./openrouter-sleutel";

let passed = 0, failed = 0;
const check = (name: string, cond: boolean, detail = "") => {
  if (cond) { passed++; console.log(`  PASS  ${name}`); }
  else { failed++; console.log(`  FAIL  ${name}  ${detail}`); }
};

const op = sleutelStand({ limit: 10, usage: 10.207788357, limit_remaining: 0, limit_reset: null, usage_monthly: 4.73 });
check("het antwoord van 5 december is 'op'", op.signaal === "op", op.signaal);
check("de melding zegt dat elke aanroep faalt en dat de limiet niet reset", op.melding.includes("403") && op.melding.includes("reset niet"), op.melding);

const negatief = sleutelStand({ limit: 10, usage: 10.5, limit_remaining: -0.5 });
check("een negatief restant is 'op' en wordt 0", negatief.signaal === "op" && negatief.overUsd === 0);

const bijna = sleutelStand({ limit: 30, usage: 27, limit_remaining: 3, limit_reset: "monthly" });
check(`onder ${BIJNA_DREMPEL * 100}% over is 'bijna'`, bijna.signaal === "bijna" && bijna.melding.includes("reset monthly"), bijna.melding);

const ruim = sleutelStand({ limit: 30, usage: 5, limit_remaining: 25 });
check("ruim over is 'ruim'", ruim.signaal === "ruim");

const zonder = sleutelStand({ limit: null, usage: 12 });
check("geen limiet op de sleutel is 'geen_limiet', met de guardrail-waarschuwing", zonder.signaal === "geen_limiet" && zonder.melding.includes("guardrail"));

const geenRestant = sleutelStand({ limit: 10, usage: 9.5 });
check("zonder limit_remaining zelf rekenen (0,5 van 10: bijna)", geenRestant.signaal === "bijna" && Math.abs((geenRestant.overUsd ?? 0) - 0.5) < 1e-9);

const leeg = sleutelStand({});
check("een leeg antwoord breekt niets (geen limiet bekend)", leeg.signaal === "geen_limiet");

console.log(`\n${passed} geslaagd, ${failed} gefaald`);
if (failed > 0) process.exit(1);
