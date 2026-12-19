// Test: het blok over de lopende maand (jury maandrun 18 december 2026, verbeterpunt 10). Sinds de jury van 19 december
// heet de sectie naar de lopende maand ("## December t/m 18 (de lopende maand)"), niet meer "## Sinds november": zie
// __jury_1219_lopende_maand_kansen_test.ts.
// Draaien: tsx --tsconfig ./tsconfig.json lib/analysis/maand-v3/__lopende_maand_1218_test.ts
//
// De runs van 18 december analyseerden november en zeiden niets over december, terwijl dat er op alle drie toe deed:
//   - een webshop: december tot dan op een veel lagere ROAS dan november, en één dag zonder één conversie;
//   - een tweede webshop: december lager, en een eigen doelverlaging kort voor de analyse;
//   - een leadaccount: een campagne gepauzeerd (tegen een afspraak), alleen te vinden in een diagnose.
// Ligt de analysedatum na de focusmaand, dan vergelijkt dit blok de lopende maand per dag met de focusmaand, met de eigen
// pauzes en doelwijzigingen sindsdien. Verzonnen cijfers en namen in dezelfde vorm.

import { lopendeMaandBlok, MIN_CONVERSIES_PER_DAG_NULDAG } from "./lopende-maand";
import type { EigenWijziging } from "./recente-wijzigingen";
import { renderKlantFormat } from "./format";
import { bouwFeitenblad } from "./feitenblad";
import { lfInvoer } from "./__lf_vorm";

let passed = 0, failed = 0;
function check(naam: string, ok: boolean, detail = ""): void {
  if (ok) passed += 1;
  else { failed += 1; console.error(`  FAIL  ${naam}  ${detail}`); }
}
const hs = (t: string) => t.replace(/[  ]/g, " ");

type R = Record<string, unknown>;
const dag = (date: string, cost: number, conversions: number, conversions_value: number): R => ({ date, cost, conversions, conversions_value, clicks: 100, impressions: 1000 });
const maand = (jm: string, n: number, f: (d: number) => [number, number, number]) => Array.from({ length: n }, (_, i) => dag(`${jm}-${String(i + 1).padStart(2, "0")}`, ...f(i + 1)));

// ── Webshop: ROAS valt terug, één dag zonder conversies ────────────────────────────────────────────────────────────
const webshop = [
  ...maand("2026-11", 30, () => [100, 25, 560]),
  ...maand("2026-12", 11, (d) => (d === 6 ? [81.2, 0, 0] : [100, 4.6, 255])),
];
const w = lopendeMaandBlok({ focusMaand: "2026-11", vandaag: "2026-12-19", dagen: webshop, wijzigingen: [], valuta: "AUD", toonWaarde: true });
check("webshop: een kopregel", !!w.kop, String(w.kop));
check("webshop: de kop noemt de ROAS van december tegen november", /ROAS 2,3\d/.test(hs(w.kop ?? "")) && /5,60/.test(hs(w.kop ?? "")), String(w.kop));
check("webshop: de kop noemt 6 december zonder conversies", /6 december/.test(w.kop ?? "") && /zonder conversies/.test(w.kop ?? ""), String(w.kop));
check("webshop: de sectie noemt t/m welke dag er data is", /t\/m 11 december 2026/.test(w.sectie), w.sectie);
check("webshop: per dag, met de focusmaand ernaast", /per dag/.test(w.sectie) && /november 2026/.test(w.sectie), w.sectie);

// ── Tweede webshop: doelwijziging en budgetten ──────────────────────────────────────────────────────────────────────
const PMAX = "Merk Gamma - PMax - Feed Only (US)";
const W: EigenWijziging[] = [
  { datum: "2026-12-17", campagne: PMAX, soort: "doel_omlaag", termen: [], van: 8, naar: 6, routering: null, doel: "roas" },
  { datum: "2026-12-02", campagne: PMAX, soort: "budget_omhoog", termen: [], van: 750, naar: 900, routering: null },
  { datum: "2026-12-06", campagne: PMAX, soort: "budget_omlaag", termen: [], van: 900, naar: 750, routering: null },
  // Van vóór de focusmaand-einde: hoort niet bij "sinds november".
  { datum: "2026-11-26", campagne: PMAX, soort: "doel_omlaag", termen: [], van: 6, naar: 5.4, routering: null, doel: "roas" },
];
const tweede = [...maand("2026-11", 30, () => [1500, 20, 9000]), ...maand("2026-12", 17, () => [1000, 8, 4150])];
const t = lopendeMaandBlok({ focusMaand: "2026-11", vandaag: "2026-12-18", dagen: tweede, wijzigingen: W, valuta: "USD", toonWaarde: true });
check("tweede webshop: december op ROAS 4,15", /ROAS 4,15/.test(t.kop ?? ""), String(t.kop));
check("tweede webshop: de doelwijziging van 17 december met van en naar", /17 december/.test(t.sectie) && /Doel-ROAS van 8 naar 6/.test(t.sectie), t.sectie);
check("tweede webshop: budgetwijzigingen geteld, niet elk", /2 budgetwijzigingen/.test(t.sectie), t.sectie);
check("tegenvoorbeeld: een wijziging van vóór het einde van de focusmaand staat er niet", !/26 november/.test(t.sectie) && !/van 6 naar 5,4/.test(t.sectie), t.sectie);
check("tweede webshop: geen nuldag (geen dag zonder conversies)", !/zonder conversies/.test(t.kop ?? ""));

// ── Leadaccount: een pauze bovenaan, geen ROAS als de waarde niet te lezen is ──────────────────────────────────────
const RM = "Remarketing Nu #2";
const lead = [...maand("2026-11", 30, () => [950, 2, 0]), ...maand("2026-12", 17, (d) => [900, d % 3 === 0 ? 0 : 3, 0])];
const l = lopendeMaandBlok({ focusMaand: "2026-11", vandaag: "2026-12-18", dagen: lead, wijzigingen: [{ datum: "2026-12-16", campagne: RM, soort: "gepauzeerd", termen: [], van: null, naar: null, routering: null }], valuta: "USD", toonWaarde: false });
check("lead: de pauze van 16 december staat in de kop", /16 december/.test(l.kop ?? "") && /gepauzeerd/.test(l.kop ?? "") && (l.kop ?? "").includes(RM), String(l.kop));
check("lead: geen ROAS als de waarde niet te lezen is", !/ROAS/.test(l.kop ?? "") && !/ROAS/.test(l.sectie), l.sectie);
check(`tegenvoorbeeld: nuldagen tellen alleen bij minstens ${MIN_CONVERSIES_PER_DAG_NULDAG} conversies per dag in de focusmaand`, !/zonder conversies/.test(l.sectie), l.sectie);

// ── Tegenvoorbeelden: geen lopende maand, geen blok ─────────────────────────────────────────────────────────────────
const geen = lopendeMaandBlok({ focusMaand: "2026-11", vandaag: "2026-12-01", dagen: webshop.filter((r) => String(r.date) < "2026-12-01"), wijzigingen: [], valuta: "USD", toonWaarde: true });
check("tegenvoorbeeld: analysedatum direct na de focusmaand: geen blok", geen.kop === null && geen.sectie === "", JSON.stringify(geen));
const vandaagNiet = lopendeMaandBlok({ focusMaand: "2026-11", vandaag: "2026-12-05", dagen: webshop, wijzigingen: [], valuta: "USD", toonWaarde: true });
check("tegenvoorbeeld: alleen de dagen vóór vandaag (vandaag is onaf)", /t\/m 4 december 2026/.test(vandaagNiet.sectie), vandaagNiet.sectie);

// ── In het klantdocument: bovenaan ─────────────────────────────────────────────────────────────────────────────────
const blad = bouwFeitenblad(lfInvoer());
const doc = renderKlantFormat({
  cijferregels: ["- Kosten US$ 28.758,10."], diagnoses: [], acties: { rijen: [], lot: [], geweigerd: [], vragen: [] } as never,
  onbesprokenVerliesposten: [], blad, lopendeMaand: w,
});
const iKop = doc.indexOf(w.kop ?? "§"), iSectie = doc.search(/\n## \S.* \(de lopende maand\)/) + 1, iSamenvatting = doc.indexOf("## Samenvatting");
check("klantdocument: de kop staat in de klantversie bovenaan", iKop >= 0 && iKop < iSamenvatting, doc.slice(0, 600));
// K11 (maandrapport.ts) eist de samenvatting als eerste kop; de sectie staat er direct onder, vóór de acties.
check("klantdocument: de sectie staat direct na de samenvatting", iSectie > iSamenvatting && doc.indexOf("\n## ", iSamenvatting + 3) === iSectie - 1, doc.slice(0, 1200));
const zonder = renderKlantFormat({ cijferregels: ["- Kosten US$ 28.758,10."], diagnoses: [], acties: { rijen: [], lot: [], geweigerd: [], vragen: [] } as never, onbesprokenVerliesposten: [], blad });
check("tegenvoorbeeld: zonder lopende maand geen sectie", !zonder.includes("(de lopende maand)"));

console.log(`lopende maand 18 december: ${passed} geslaagd, ${failed} gefaald`);
if (failed > 0) process.exit(1);
