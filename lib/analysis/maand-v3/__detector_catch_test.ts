// Test: de catch-opzet naast de Shopping-daling (lib/analysis/maand-v3/detector-catch.ts) en de grenswaarden van het
// vertoningsaandeel (feit-render.ts, isGrens). Draaien: tsx --tsconfig ./tsconfig.json lib/analysis/maand-v3/__detector_catch_test.ts
//
// Jury maandrun 11 december 2026, fout e: in de maand dat de "Catch non-brand"-campagnes startten, kromp het Shopping-
// aanbod van dezelfde merken. S-02 en A-14 stonden allebei in het rapport, los van elkaar. En 0,0999 en 0,9001 (de grenzen
// "<10%" en ">90%" van Google) stonden als 10,0% en 90,0%. Op de oude code faalt elk blok. Namen verzonnen.

import { bouwFeitenblad, type FeitenInvoer } from "./feitenblad";
import { koppelDiagnoses, stelDiagnoses } from "./diagnose";
import { catchParen, merkWoorden } from "./detector-catch";
import { isGrens, schrijfGetal } from "./feit-render";
import { CATCH, GAMMA, diagnoseContext, lfDiagnoseInvoer } from "./__lf_vorm";

let passed = 0, failed = 0;
function check(naam: string, ok: boolean, detail = ""): void {
  if (ok) passed += 1;
  else { failed += 1; console.error(`  FAIL  ${naam}  ${detail}`); }
}

type R = Record<string, unknown>;
const NIEUW = "Shopping Gamma | Catch non-brand | Nov 2026";
const hernoem = (inv: FeitenInvoer): FeitenInvoer => ({
  ...inv,
  campagnes: (inv.campagnes as R[]).map((r) => (r.campaign_name === CATCH ? { ...r, campaign_name: NIEUW } : r)),
  impressieAandeel: (inv.impressieAandeel as R[]).map((r) => (r.campaign_name === CATCH ? { ...r, campaign_name: NIEUW } : r)),
});
const draai = (inv: FeitenInvoer) => {
  const blad = bouwFeitenblad(inv);
  const u = stelDiagnoses(blad, diagnoseContext());
  koppelDiagnoses(blad, u);
  return { blad, D: u.diagnoses };
};

check("het merk in de naam: zonder shopping, catch, non-brand en datum", merkWoorden(NIEUW).join(" ") === "gamma" && merkWoorden(GAMMA).join(" ") === "gamma", `${merkWoorden(NIEUW)} | ${merkWoorden(GAMMA)}`);

const met = draai(hernoem(lfDiagnoseInvoer()));
const aanbod = met.D.find((d) => d.regel === "S-02");
check("de krimp van het aanbod noemt de nieuwe campagne van hetzelfde merk die niet meedoet",
  !!aanbod && aanbod.toelichting.includes(NIEUW) && /weggeleid naar een campagne die niet meebiedt/.test(aanbod.toelichting), aanbod?.toelichting.slice(-300));
check("met de vraag vooraan", /bewust naar de nieuwe campagnes geleid/.test(aanbod?.gevolgen.vragen[0] ?? ""), aanbod?.gevolgen.vragen[0]);
check("en de actie loopt eerst de nieuwe opzet na", /^Eerst de nieuwe opzet naast de Shopping-campagnes nalopen/.test(aanbod?.gevolgen.kandidaatActies[0]?.ingreep ?? ""));
check("een vraag, geen oorzaak", /Een vraag, geen oorzaak/.test(aanbod?.toelichting ?? ""));

// Tegenvoorbeeld: een catch-campagne van een ander merk (de vorm zoals hij was): geen verband.
const ander = draai(lfDiagnoseInvoer()).D.find((d) => d.regel === "S-02");
check("tegenvoorbeeld: een ander merk, geen verband", !!ander && !/weggeleid/.test(ander.toelichting));
// Tegenvoorbeeld: een oude campagne van hetzelfde merk (al kosten vóór de drie maanden) is geen nieuwe opzet.
const oud = hernoem(lfDiagnoseInvoer());
(oud.campagnes as R[]).push({ month: "2026-05-01", campaign_name: NIEUW, campaign_type: "SHOPPING", cost: 5, conversions: 0, conversions_value: 0, clicks: 1, impressions: 10 });
check("tegenvoorbeeld: een campagne die al lang bestaat, is geen nieuwe opzet", catchParen(bouwFeitenblad(oud), [GAMMA], [NIEUW]).length === 0);

// De grenswaarden van Google.
const f = (waarde: number, metriek: "is" | "is_rang" | "ctr" = "is") => ({ soort: "percentage" as const, metriek, relatie: "waarde" as const, waarde });
check("0,0999 als vertoningsaandeel is '<10%'", schrijfGetal(f(9.99), "USD") === "<10%" && isGrens(f(9.99)) === "<10%", schrijfGetal(f(9.99), "USD"));
check("0,9001 als rangverlies is '>90%'", schrijfGetal(f(90.01, "is_rang"), "USD") === ">90%");
check("tegenvoorbeeld: een gewone waarde blijft een getal", schrijfGetal(f(14.98), "USD") === "15,0%");
check("tegenvoorbeeld: een CTR van 9,99% is geen grens", schrijfGetal(f(9.99, "ctr"), "USD") === "10,0%");

console.log(`\ncatch-opzet en grenzen: ${passed} geslaagd, ${failed} gefaald`);
if (failed > 0) process.exit(1);
