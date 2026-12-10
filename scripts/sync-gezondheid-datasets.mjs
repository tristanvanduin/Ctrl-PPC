// De dataset-uitsplitsing van scripts/verify-sync-health.mjs, los en puur zodat hij getest kan worden
// (lib/sync/__wekelijkse_laag_test.ts).
//
// Een dataset met `overgeslagen` (de wekelijkse laag, lib/sync/wekelijkse-laag.ts) is niet opgehaald en dus ook niet
// "geslaagd met 0 rijen": hij staat er elke nacht met rows 0, en telde zo elke nacht als waarschuwing "datasets met 0
// rijen" (review stap "Weeklaag", punt 15). Hij krijgt een eigen regel met de datum van de laatste volledige ophaal.

/**
 * @param {unknown} datasetResults sync_runs.dataset_results
 * @returns {{ failed: any[], leeg: any[], overgeslagen: any[], okCount: number, totaal: number }}
 */
export function deelDatasetsIn(datasetResults) {
  const results = Array.isArray(datasetResults) ? datasetResults.filter((d) => d && typeof d === "object") : [];
  return {
    failed: results.filter((d) => d.success === false),
    leeg: results.filter((d) => d.success === true && !d.overgeslagen && (d.rows ?? 0) === 0),
    overgeslagen: results.filter((d) => d.success === true && !!d.overgeslagen),
    okCount: results.filter((d) => d.success === true).length,
    totaal: results.length,
  };
}

/** "naam (stand van YYYY-MM-DD)" per overgeslagen dataset. */
export function overgeslagenTekst(overgeslagen) {
  return overgeslagen.map((d) => `${d.name} (stand van ${String(d.laag?.volledigOp ?? "onbekend").slice(0, 10)})`).join(", ");
}
