// Blijft de kwaliteit gelijk onder last? Puur; scripts/check-analyse-belasting.mjs leest de metingen uit analyse_wachtrij
// (alleen lezen, niet in de poorten) en beslist hier.
//
// Per nacht twee emmers: de runs die met 1-2 tegelijk startten (de nulmeting) en die met 6-8 tegelijk. Rood als in de
// volle emmer:
//   - een terugval voorkomt (de wachtrijmodus hoort die bij overbelasting nooit te nemen; een privacy- of lege-antwoord-
//     terugval telt ook, want dan draaide een ander model);
//   - het slagingspercentage van de kwaliteitspoort meer dan 5 procentpunt lager ligt dan in de nulmeting;
//   - de herstelrondes gemiddeld meer dan 0,5 hoger liggen dan in de nulmeting;
//   - de p95 van de duur boven 540 s ligt (de maxDuration is 600: dan wordt het krap).
// Te weinig runs in een emmer (minder dan MIN_RUNS): NIET GEMETEN (exit 3), nooit groen.

export const MIN_RUNS = 5;
export const MAX_POORT_DALING = 0.05;
export const MAX_HERSTEL_STIJGING = 0.5;
export const MAX_P95_DUUR_S = 540;

export interface BelastingRun {
  nacht: string;
  gelijktijdig: number;
  terugvallen: number;
  poort: boolean | null;
  herstelrondes: number;
  duur_s: number | null;
}

export interface Emmer { runs: number; poortSlaagt: number | null; herstel: number; terugvallen: number; p95Duur: number | null }
export interface NachtOordeel { nacht: string; laag: Emmer; hoog: Emmer; uitkomst: "groen" | "rood" | "niet_gemeten"; redenen: string[] }

function p95(waarden: number[]): number | null {
  if (waarden.length === 0) return null;
  const s = [...waarden].sort((a, b) => a - b);
  return s[Math.min(s.length - 1, Math.ceil(0.95 * s.length) - 1)];
}

function emmer(runs: readonly BelastingRun[]): Emmer {
  const metPoort = runs.filter((r) => r.poort !== null);
  return {
    runs: runs.length,
    poortSlaagt: metPoort.length ? metPoort.filter((r) => r.poort).length / metPoort.length : null,
    herstel: runs.length ? runs.reduce((s, r) => s + r.herstelrondes, 0) / runs.length : 0,
    terugvallen: runs.reduce((s, r) => s + r.terugvallen, 0),
    p95Duur: p95(runs.map((r) => r.duur_s).filter((d): d is number => d !== null)),
  };
}

export function beoordeelBelasting(runs: readonly BelastingRun[]): NachtOordeel[] {
  const nachten = [...new Set(runs.map((r) => r.nacht))].sort();
  return nachten.map((nacht) => {
    const n = runs.filter((r) => r.nacht === nacht);
    const laag = emmer(n.filter((r) => r.gelijktijdig >= 1 && r.gelijktijdig <= 2));
    const hoog = emmer(n.filter((r) => r.gelijktijdig >= 6 && r.gelijktijdig <= 8));
    const redenen: string[] = [];
    if (laag.runs < MIN_RUNS || hoog.runs < MIN_RUNS) return { nacht, laag, hoog, uitkomst: "niet_gemeten" as const, redenen: [`te weinig runs (laag ${laag.runs}, hoog ${hoog.runs}; minimaal ${MIN_RUNS})`] };
    if (hoog.terugvallen > 0) redenen.push(`${hoog.terugvallen} terugval(len) onder last`);
    if (laag.poortSlaagt !== null && hoog.poortSlaagt !== null && laag.poortSlaagt - hoog.poortSlaagt > MAX_POORT_DALING) {
      redenen.push(`kwaliteitspoort ${Math.round(hoog.poortSlaagt * 100)}% onder last tegen ${Math.round(laag.poortSlaagt * 100)}%`);
    }
    if (hoog.herstel - laag.herstel > MAX_HERSTEL_STIJGING) redenen.push(`herstelrondes ${hoog.herstel.toFixed(2)} tegen ${laag.herstel.toFixed(2)}`);
    if (hoog.p95Duur !== null && hoog.p95Duur > MAX_P95_DUUR_S) redenen.push(`p95 van de duur ${hoog.p95Duur} s (grens ${MAX_P95_DUUR_S})`);
    return { nacht, laag, hoog, uitkomst: redenen.length ? "rood" as const : "groen" as const, redenen };
  });
}

/** 0 alles groen, 1 iets rood, 3 niets (volledig) gemeten. */
export function exitcodeBelasting(o: readonly NachtOordeel[]): 0 | 1 | 3 {
  if (o.some((x) => x.uitkomst === "rood")) return 1;
  if (o.length === 0 || o.every((x) => x.uitkomst === "niet_gemeten")) return 3;
  return 0;
}
