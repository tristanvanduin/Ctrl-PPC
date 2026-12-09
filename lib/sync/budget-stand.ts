// Budget en benutting per maand, en de verspillende zoektermen per term: twee schrijfregels van de
// Google-sync die bij de eerste echte maandanalyse (8 december 2026) een verkeerd beeld gaven.
//
// BUDGET. getCampaignImpressionShareByMonth vraagt campaign_budget.amount_micros op zoals het NU is,
// en rekende daarmee de benutting van elke maand: de campagne die op 1 december van 425 naar 65 per
// dag ging, stond in november op "380% benutting" en heette "echt budgettekort". Google geeft geen
// budget per maand terug. Dus: budget en benutting alleen voor de lopende maand (het budget van
// vandaag hoort bij vandaag), en in afgesloten maanden NULL, wat de lezers als "onbekend" lezen
// (classifyBudgetLost in lib/analysis/metric-cross-checks.ts). De benutting van de lopende maand
// rekent met de verstreken dagen, niet met 30.
//
// ZOEKTERMEN. ads_search_terms_wasteful heeft als sleutel (client, maand, term), terwijl de bron per
// campagne en advertentiegroep komt en op kosten aflopend is gesorteerd. dedup() hield de laatste,
// dus de GOEDKOOPSTE rij per term: 'bravo furniture' stond er met 9,40 in plaats van 830,35, en het
// totaal van november was 5.286 in plaats van 12.612. Nu wordt per term opgeteld; campagne en
// advertentiegroep komen van de duurste rij (wastefulPerTerm in orchestrator.ts, naast somOpSleutel).
// De sleutel van de tabel blijft zoals hij is (geen migratie nodig).

/** De eerste dag van de maand van een datum (YYYY-MM-01). */
function maandVan(datum: string): string {
  return `${datum.slice(0, 7)}-01`;
}

/**
 * Dagbudget en benutting voor één maandrij. Alleen de maand van `eindDatum` (de lopende maand van
 * de sync) krijgt waarden; een afgesloten maand krijgt NULL voor beide.
 */
export function budgetVoorMaand(
  maand: string,
  eindDatum: string,
  kosten: number,
  dagbudgetNu: number
): { daily_budget: number | null; budget_utilization: number | null } {
  if (!maand || !eindDatum || maandVan(maand) !== maandVan(eindDatum)) return { daily_budget: null, budget_utilization: null };
  const dagen = Number(eindDatum.slice(8, 10));
  if (!(dagbudgetNu > 0) || !(dagen > 0)) return { daily_budget: dagbudgetNu > 0 ? dagbudgetNu : null, budget_utilization: null };
  return { daily_budget: dagbudgetNu, budget_utilization: kosten / (dagbudgetNu * dagen) };
}

/**
 * Leest rijen uit ads_campaign_impression_share en maakt budget en benutting leeg in elke maand vóór
 * de maand van `vandaag`. De tabel bevat nog rijen van vóór deze regel (elke sync schreef het budget
 * van die dag over alle dertien maanden heen), dus de lezer doet het ook.
 */
export function zonderHistorischBudget<T extends Record<string, unknown>>(rijen: readonly T[], vandaag: string): T[] {
  const nu = maandVan(vandaag);
  return rijen.map((r) => {
    const maand = String(r.month ?? "");
    if (!maand || maandVan(maand) === nu) return r;
    return { ...r, daily_budget: null, budget_utilization: null };
  });
}
