/**
 * Weergaveregels van Doelen & voortgang (visuele ronde 11 december 2026, C3, C4, C5).
 *
 * Puur, zodat de test de posities en de besluiten vastlegt zonder de pagina te renderen.
 */
import type { BudgetAdviesUitkomst } from "./jaardoel";

// ── C3: de doelbalk ──────────────────────────────────────────────────────────

export interface DoelbalkPosities {
  /** 0-100, de breedte van de gerealiseerde vulling. */
  gerealiseerdPct: number;
  /** 0-100, de breedte van de lichtere prognosevulling. */
  prognosePct: number;
  /** 0-100, de plek van de doelmarkering. Null zonder doel. */
  doelPct: number | null;
  /** De drie getallen van klein naar groot, zodat ze onder de balk in de volgorde van de balk staan. */
  volgorde: ("gerealiseerd" | "prognose" | "doel")[];
}

/**
 * De schaal is het grootste van de drie getallen, plus 5% lucht: het doel staat op zijn eigen
 * plek in plaats van als eindpunt. Eerder liep de balk tot het doel, ook als dat het kleinste getal
 * was, en stond de doelmarkering rechts terwijl de prognose eroverheen ging (#35).
 */
export function doelbalkPosities(gerealiseerd: number, prognose: number, doel: number): DoelbalkPosities {
  const r = Math.max(0, Number.isFinite(gerealiseerd) ? gerealiseerd : 0);
  const p = Math.max(0, Number.isFinite(prognose) ? prognose : 0);
  const d = Number.isFinite(doel) && doel > 0 ? doel : null;
  const schaal = Math.max(r, p, d ?? 0) * 1.05;
  const pctVan = (v: number) => (schaal > 0 ? Math.min(100, (v / schaal) * 100) : 0);
  const waarden: { k: "gerealiseerd" | "prognose" | "doel"; v: number }[] = [
    { k: "gerealiseerd", v: r },
    { k: "prognose", v: p },
  ];
  if (d != null) waarden.push({ k: "doel", v: d });
  return {
    gerealiseerdPct: pctVan(r),
    prognosePct: pctVan(p),
    doelPct: d == null ? null : pctVan(d),
    volgorde: waarden.sort((a, b) => a.v - b.v).map((w) => w.k),
  };
}

// ── C4: welk CPA-doel de tegel toont ─────────────────────────────────────────

export interface CpaDoelWeergave {
  waarde: number;
  /** "ingesteld": het CPA-doel uit de instellingen; "afgeleid": kostendoel gedeeld door conversiedoel. */
  herkomst: "ingesteld" | "afgeleid";
}

/**
 * Het CPA-doel van de tegel. De tegel las alleen het ingestelde doel en toonde "Doel: € 0" met
 * "Prognose € 313 (0%)" in groen, terwijl het budgetadvies op dezelfde pagina met het afgeleide
 * doel (€ 178) rekende (#5). Nu: het ingestelde doel als het er is, anders het afgeleide (dat
 * budgetAdvies gebruikt) met die naam, en zonder beide geen doel (null: "Geen doel ingesteld").
 */
export function cpaDoelWeergave(ingesteld: number | null | undefined, afgeleid: number | null | undefined): CpaDoelWeergave | null {
  if (ingesteld != null && Number.isFinite(ingesteld) && ingesteld > 0) return { waarde: ingesteld, herkomst: "ingesteld" };
  if (afgeleid != null && Number.isFinite(afgeleid) && afgeleid > 0) return { waarde: afgeleid, herkomst: "afgeleid" };
  return null;
}

// ── C5: het budgetbesluit ────────────────────────────────────────────────────

export type BudgetBesluit = "meting" | "efficientie" | "capaciteit" | "verhogen" | null;

/** Een campagne met een dagbudget en de kosten over een bekend aantal dagen. */
export interface BenuttingRij {
  cost: number;
  dailyBudget: number;
}

/**
 * Gemiddelde benutting van het dagbudget, of null als er niets te meten is. De kosten van een rij
 * zijn die van `dagen` dagen (de impressieaandeelrijen zijn maandrijen: 30 als benadering, dezelfde
 * noemer als de bron in lib/api/google-ads.ts). Rijen zonder dagbudget tellen niet mee: die
 * trokken het gemiddelde eerder naar 100%.
 */
export function gemiddeldeBenutting(rijen: readonly BenuttingRij[], dagen = 30): number | null {
  const metBudget = rijen.filter((r) => r.dailyBudget > 0 && Number.isFinite(r.cost));
  if (metBudget.length === 0 || dagen <= 0) return null;
  const som = metBudget.reduce((s, r) => s + Math.min(r.cost / dagen / r.dailyBudget, 1), 0);
  return som / metBudget.length;
}

export const LAGE_BENUTTING = 0.6;

/**
 * Het budgetbesluit volgt budgetAdvies, de regel van de banner, de impactregel en het scenariovak.
 * "Bestedingscapaciteit verhogen" stond naast "Meer budget is niet de oplossing" (#5), omdat de
 * besluitenlijst een eigen tak had die vóór de efficiëntietoets kwam. Nu: geen budgetbesluit bij
 * "geen", het efficiëntiebesluit bij "efficientie", het meetbesluit bij "meting", en alleen bij
 * "budget" de keuze tussen capaciteit (budget wordt niet opgemaakt) en verhogen.
 */
export function budgetBesluit(advies: BudgetAdviesUitkomst, benutting: number | null): BudgetBesluit {
  switch (advies.soort) {
    case "geen": return null;
    case "meting": return "meting";
    case "efficientie": return "efficientie";
    case "budget": return benutting != null && benutting < LAGE_BENUTTING ? "capaciteit" : "verhogen";
  }
}
