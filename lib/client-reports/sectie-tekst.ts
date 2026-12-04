// De tekst van een rapportsectie (per kanaal, per land) door het model laten schrijven, ZONDER een
// mislukking in te slikken.
//
// Hier stond `catch { /* use defaults */ }`: faalde de modelaanroep of de JSON, dan kreeg de
// sectie een lege tekst en wist niemand waarom -- geen logregel, niets in het rapport. Zo bleef
// onopgemerkt dat deze secties maandenlang op het reservemodel draaiden: de fout die dat
// veroorzaakte, verdween hier.
//
// Het rapport mag nog steeds doorgaan zonder die tekst (de cijfers in de bullets en grafieken zijn
// door code berekend en kloppen los van het model). Maar de fout wordt gelogd en komt in het rapport
// zelf te staan (`ontbrekendeTekst`), zodat de specialist ziet welke sectie geen tekst kreeg voordat
// het rapport naar de klant gaat.

import { logger } from "@/lib/logger";

export interface OntbrekendeTekst {
  /** De sectie zoals de specialist hem in het rapport ziet, bv. "Meta Ads" of "Duitsland". */
  sectie: string;
  /** Korte reden, voor de specialist; de volledige melding staat in de serverlog. */
  reden: string;
}

const MAX_REDEN = 200;

/**
 * Draait `maak`. Lukt het, dan de uitkomst. Mislukt het, dan null, een foutregel in de log en een
 * melding in `ontbrekend`.
 */
export async function sectieTekst<T>(
  sectie: string,
  maak: () => Promise<T>,
  ontbrekend: OntbrekendeTekst[],
): Promise<T | null> {
  try {
    return await maak();
  } catch (e) {
    const melding = e instanceof Error ? e.message : String(e);
    logger.error(`[client-reports] geen tekst voor sectie ${sectie}`, { fout: melding });
    ontbrekend.push({ sectie, reden: melding.length > MAX_REDEN ? `${melding.slice(0, MAX_REDEN)}...` : melding });
    return null;
  }
}
