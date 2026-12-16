// Test: de weektabel per campagne en de piekparagraaf (besluit eigenaar 13 december 2026; jury maandrun 12 december, punt 7).
// Draaien: tsx --tsconfig ./tsconfig.json lib/analysis/maand-v3/__weekcampagnes_test.ts
//
// De prompt zei "Er is geen weekdata per campagne" terwijl ads_campaign_daily de hele maand dekte, en de Black Friday-week
// stond nergens met cijfers. Op de oude code bestond weekcampagnes.ts niet. Verzonnen campagnes en bedragen.

import { addDays } from "@/lib/reporting-date";
import { bouwFeitenblad } from "./feitenblad";
import { BASIS_WEEK_VORIG_JAAR, dagdekking, heleWeken, OVERIGE, piekweekOpKosten, weekCampagnes, weekCampagneSectie, WEEK_JAAR_DAGEN } from "./weekcampagnes";
import { vulVerwijzingenIn } from "./feit-render";
import { lfDiagnoseInvoer } from "./__lf_vorm";

let passed = 0, failed = 0;
function check(naam: string, ok: boolean, detail = ""): void {
  if (ok) passed += 1;
  else { failed += 1; console.error(`  FAIL  ${naam}  ${detail}`); }
}

// November 2026: maandag 2, 9, 16, 23 november zijn de hele weken; 30 november loopt over het einde.
check("de hele weken van november 2026", heleWeken("2026-11").join() === "2026-11-02,2026-11-09,2026-11-16,2026-11-23", heleWeken("2026-11").join());
check("52 weken terug is dezelfde weekdag (Black Friday tegen Black Friday)", addDays("2026-11-27", -WEEK_JAAR_DAGEN) === "2025-11-28");

const dagen = (van: string, tot: string) => { const uit: string[] = []; for (let d = van; d <= tot; d = addDays(d, 1)) uit.push(d); return uit; };
const rij = (date: string, campaign_name: string, cost: number, conversions: number) => ({ date, campaign_id: campaign_name, campaign_name, cost, clicks: Math.round(cost), conversions });
// Dit jaar: de week ervoor (26 okt) t/m november; Zoek A 100 per dag, in de week van 23 november 160 per dag; Shopping B 50 per dag.
const nu = dagen("2026-10-26", "2026-11-30").flatMap((d) => [
  rij(d, "Zoek A", d >= "2026-11-23" && d <= "2026-11-29" ? 160 : 100, d >= "2026-11-23" && d <= "2026-11-29" ? 2 : 1),
  rij(d, "Shopping B", 50, 0.5),
]);
// Vorig jaar: alleen de week van 24 november 2025 (de Black Friday-week), duurder in conversies.
const vj = dagen("2025-11-24", "2025-11-30").flatMap((d) => [rij(d, "Zoek A", 120, 5), rij(d, "Shopping B", 40, 1)]);

check("dagdekking: met de hele maand ja", dagdekking(nu, "2026-11"));
check("dagdekking: zonder de laatste week nee (dan blijft de instructie)", !dagdekking(nu.filter((r) => r.date < "2026-11-25"), "2026-11"));
check("zonder dagrijen geen weektabel", weekCampagnes([], "2026-11") === null);

const wc = weekCampagnes([...nu, ...vj], "2026-11");
check("per campagne per week opgeteld", wc?.nu.get("Zoek A")?.get("2026-11-23")?.kosten === 1120 && wc?.nu.get("Shopping B")?.get("2026-11-02")?.kosten === 350, JSON.stringify([...(wc?.nu.get("Zoek A") ?? new Map())]));
check("dezelfde week vorig jaar alleen waar de dagrijen hem hebben", wc?.vorigJaar.get("Zoek A")?.get("2026-11-23")?.conversies === 35 && !wc?.vorigJaar.get("Zoek A")?.has("2026-11-02"));
check("de piekweek op kosten is de week van 23 november", piekweekOpKosten(wc) === "2026-11-23");
check("met meer campagnes dan het maximum: de rest als overige", weekCampagnes([...nu, ...vj], "2026-11", 1)?.campagnes.join() === `Zoek A,${OVERIGE}`);

// Op het blad en in de sectie: elke cel is een id, en de piekparagraaf noemt de week ervoor en vorig jaar.
const blad = bouwFeitenblad({ ...lfDiagnoseInvoer(), weekCampagnes: wc });
const wk = blad.feiten.filter((f) => f.niveau === "week");
check("de campagneweken staan op het blad", wk.some((f) => f.campagne === "Zoek A" && f.naam === "2026-11-23 t/m 2026-11-29" && f.metriek === "kosten" && f.waarde === 1120));
check("de weken van vorig jaar staan op het blad (eigen periode)", wk.some((f) => f.campagne === "Zoek A" && f.naam === "2025-11-24 t/m 2025-11-30" && f.periode === "2025-11" && f.metriek === "conversies" && f.waarde === 35));
const jaar = wk.find((f) => !f.campagne && f.naam === "2026-11-23 t/m 2026-11-29" && f.metriek === "kosten" && f.basis === BASIS_WEEK_VORIG_JAAR);
check("de verandering van de piekweek tegen dezelfde week vorig jaar", !!jaar && Math.abs(jaar.waarde - ((1470 - 1120) / 1120) * 100) < 0.01, JSON.stringify(jaar));
const sectie = weekCampagneSectie(blad, wc);
const ingevuld = vulVerwijzingenIn(sectie, blad).tekst;
check("de sectie heeft een rij per campagne en een rij vorig jaar", /\| Zoek A \|/.test(sectie) && /\| Zoek A \(zelfde week vorig jaar\) \|/.test(sectie), sectie);
check("geen cel zonder id", !/\| - \//.test(sectie) || /vorig jaar\) \| - \//.test(sectie), sectie);
check("de piekparagraaf: de week, de week ervoor en vorig jaar", /Piekweek op kosten: week 2026-11-23 t\/m 2026-11-29/.test(ingevuld) && /tegenover de week ervoor/.test(ingevuld) && /dezelfde week vorig jaar \(2025-11-24 t\/m 2025-11-30\)/.test(ingevuld), ingevuld.split("\n").filter((r) => /Piekweek/.test(r)).join(""));
check("geen 'er is geen weekdata per campagne' in de sectie", !/geen weekdata per campagne/i.test(sectie));
check("zonder weekdata een lege sectie", weekCampagneSectie(blad, null) === "");

console.log(`\nweek per campagne: ${passed} geslaagd, ${failed} gefaald`);
if (failed > 0) process.exit(1);
