// De status van de besteding tegen het jaarbudget, voor de pacingkaart, de health score en het
// Doelen-overzicht. Eén regel, zodat geen van die schermen er een eigen versie van heeft.
//
// WAAROM. De pacingkaart kende alleen "Op schema" (>= 90% van het verwachte tempo), "Achterlopend"
// (>= 70%) en "Sterk achter". Alles erboven was groen: "Budget 121% — € 295.814 / € 243.493 — Op
// schema", terwijl het jaarbudget in november al 21% overschreden was. Overbesteding is net zo goed
// een afwijking van het plan als onderbesteding, en het geld is dan weg.
//
// DE GRENZEN (tegen het verwachte tempo t/m de laatste gerealiseerde maand, ytdExpected):
// - boven 125%, of het jaarbudget al op vóór het einde van het jaar: rood;
// - boven 110%: oranje, "Boven budget";
// - 90% tot 110%: groen, "Op schema" (tenzij de conversies sterk achterlopen: "Inefficiënt");
// - 70% tot 90%: oranje, "Achterlopend"; daaronder rood, "Sterk achter".
// 90, 110 en 125 zijn dezelfde grenzen als de budgetfactor van de health score (lib/health-score.ts:
// 20 punten van 90% tot 110%, 14 boven 110%, 8 boven 125%; de tekst "Budget loopt op tempo" vanaf
// BUDGET_OP_SCHEMA), zodat kaart en score hetzelfde zeggen. Is het budget een schatting (vorig jaar
// +5%, niets ingevoerd), dan zegt het label dat erbij: "Boven geschat budget".
//
// Zuiver en zonder React; de toets staat in lib/analysis/__geschat_jaardoel_test.ts (regel C).

import type { DoelHerkomst } from "@/lib/types";
import { GROEI_SPEND } from "@/lib/analysis/standaard-jaardoel";

export const BUDGET_BOVEN_ORANJE = 1.10;
export const BUDGET_BOVEN_ROOD = 1.25;
export const BUDGET_OP_SCHEMA = 0.90;
export const BUDGET_ACHTER = 0.70;

export const KLEUR = { groen: "#22c55e", oranje: "#f59e0b", rood: "#ef4444", grijs: "#9ca3af" } as const;

export type BudgetStatusSoort =
  | "geen-doel"
  | "overschreden"
  | "ver-boven"
  | "boven"
  | "op-schema"
  | "inefficient"
  | "achter"
  | "sterk-achter";

export interface BudgetStatus {
  soort: BudgetStatusSoort;
  label: string;
  kleur: string;
  /** Besteed / verwacht t/m de grens; null zonder doel. */
  tempoRatio: number | null;
  /** Of het budget een schatting is (niets ingevoerd). */
  geschat: boolean;
}

/** Is het budget een schatting? Alles behalve een ingevoerd budget (vast of uit CPA/ROAS-doel). */
export function budgetGeschat(herkomst: DoelHerkomst | undefined): boolean {
  return !(herkomst?.soort === "absoluut" || herkomst?.soort === "groei");
}

/** "vorig jaar +5%": de toelichting bij een geschat budget. */
export const GESCHAT_BUDGET_TOELICHTING = `vorig jaar +${Math.round((GROEI_SPEND - 1) * 100)}%`;

export function budgetStatus(invoer: {
  ytdRealized: number;
  ytdExpected: number;
  annualTarget: number;
  /** Laatste gerealiseerde maand (1-12). Op 12 is het jaar om en is "al op" geen voortijdig oordeel. */
  gerealiseerdTot: number;
  herkomst?: DoelHerkomst;
  /** Gerealiseerd / verwacht van de conversies; onder 0,7 bij een besteding op schema: "Inefficiënt". */
  conversieTempo?: number | null;
}): BudgetStatus {
  const { ytdRealized, ytdExpected, annualTarget, gerealiseerdTot, herkomst, conversieTempo } = invoer;
  const geschat = budgetGeschat(herkomst);
  if (!(annualTarget > 0) || !(ytdExpected > 0) || herkomst?.soort === "geen") {
    return { soort: "geen-doel", label: "Geen budgetdoel", kleur: KLEUR.grijs, tempoRatio: null, geschat };
  }
  const ratio = ytdRealized / ytdExpected;
  const boven = geschat ? "Boven geschat budget" : "Boven budget";
  if (ytdRealized >= annualTarget && gerealiseerdTot < 12) {
    return { soort: "overschreden", label: geschat ? "Boven geschat jaarbudget" : "Jaarbudget overschreden", kleur: KLEUR.rood, tempoRatio: ratio, geschat };
  }
  if (ratio > BUDGET_BOVEN_ROOD) return { soort: "ver-boven", label: boven, kleur: KLEUR.rood, tempoRatio: ratio, geschat };
  if (ratio > BUDGET_BOVEN_ORANJE) return { soort: "boven", label: boven, kleur: KLEUR.oranje, tempoRatio: ratio, geschat };
  if (ratio >= BUDGET_OP_SCHEMA) {
    return conversieTempo != null && conversieTempo < BUDGET_ACHTER
      ? { soort: "inefficient", label: "Inefficiënt", kleur: KLEUR.oranje, tempoRatio: ratio, geschat }
      : { soort: "op-schema", label: "Op schema", kleur: KLEUR.groen, tempoRatio: ratio, geschat };
  }
  if (ratio >= BUDGET_ACHTER) return { soort: "achter", label: "Achterlopend", kleur: KLEUR.oranje, tempoRatio: ratio, geschat };
  return { soort: "sterk-achter", label: "Sterk achter", kleur: KLEUR.rood, tempoRatio: ratio, geschat };
}
