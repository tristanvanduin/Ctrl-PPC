// God View: "Hoogste ROAS" is het maximum over alle accounts (vanaf een minimum aan kosten), niet
// de ROAS van het account met de meeste kosten. De demo toonde 2,40× (het grootste account) terwijl
// de tabel eronder 3,28× had.
//
// Draaien: tsx --tsconfig ./tsconfig.json lib/__god_view_hoogste_roas_test.ts

import "./__test_supabase_env"; // eerst: zie dat bestand
import { DEMO_GOD_MODE_DATA } from "./demo/god-view-demo";
import { HOOGSTE_ROAS_MIN_KOSTEN, hoogsteRoas } from "../components/terminal/god-mode";
import type { GodModeRow } from "../app/api/platform/god-mode/route";

let passed = 0, failed = 0;
function check(label: string, cond: boolean, detail = ""): void {
  if (cond) passed += 1;
  else { failed += 1; console.error(`  FAIL  ${label}  ${detail}`); }
}

const alle = DEMO_GOD_MODE_DATA.all as unknown as GodModeRow[];
const verwacht = Math.max(...alle.filter((r) => r.spend >= HOOGSTE_ROAS_MIN_KOSTEN && r.roas != null).map((r) => r.roas!));
const hoogste = hoogsteRoas(alle);
check("de hoogste ROAS is het maximum over alle accounts", hoogste === verwacht, `${hoogste} tegen ${verwacht}`);
check("en hoger dan die van het account met de meeste kosten (de oude waarde)", hoogste !== null && hoogste > (DEMO_GOD_MODE_DATA.top10[0].roas ?? 0), `${hoogste} tegen ${DEMO_GOD_MODE_DATA.top10[0].roas}`);

const rij = (spend: number, roas: number | null) => ({ clientId: `c${spend}`, spend, conversions: 1, roas }) as unknown as GodModeRow;
check("een account onder de kostendrempel telt niet mee", hoogsteRoas([rij(40, 50), rij(5000, 2)]) === 2);
check("zonder ROAS telt een account niet mee", hoogsteRoas([rij(5000, null), rij(3000, 1.5)]) === 1.5);
check("geen account boven de drempel: niet gemeten (null), geen 0", hoogsteRoas([rij(40, 3)]) === null);

console.log(`\n${passed} geslaagd, ${failed} gefaald`);
if (failed > 0) process.exit(1);
