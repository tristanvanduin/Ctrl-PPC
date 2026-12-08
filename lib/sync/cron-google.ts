// De Google-ronde van de nachtsync (/api/sync/cron): stalest-first door de pool, en stoppen zodra het
// dagquotum op is. Uit de route gehaald zodat hij met een nep-API te toetsen is
// (lib/sync/__quotum_test.ts); de route geeft alleen de klanten, het budget en de sync per klant mee.
//
// WAAROM DE STOP (8 december 2026, zie de kop van lib/sync/quotum.ts). Na een 429 RESOURCE_EXHAUSTED op
// het quotum van het project startte de ronde gewoon de volgende klant, en de volgende: 26 klanten,
// 26 failed-runs met dezelfde melding. Nu start er na de eerste dagquotumfout geen nieuwe klant meer.
// Wat al liep (hoogstens GOOGLE_GELIJKTIJDIG - 1 andere klanten) loopt af en schrijft zijn eigen run:
// die is al begonnen en kan partial zijn. De rest is "uitgesteld": geen sync_runs-rij, een statusrij
// QUOTUM_OP (noteerQuotumUitgesteld) en één zin in het antwoord.

import { draaiMetPool } from "./cron-planning";
import type { Dagquotum } from "./quotum";

export interface GoogleKlantUitkomst {
  clientId: string;
  status: string;
  rows: number;
  error?: string;
  /** Raakte deze sync het dagquotum van het project? (SyncResult.quotum) */
  quotum?: Dagquotum | null;
}

export interface GoogleRonde<K> {
  uitkomsten: GoogleKlantUitkomst[];
  /** Niet gestart omdat het tijdbudget op was: morgen vooraan. */
  doorgeschoven: K[];
  /** Niet gestart omdat het dagquotum op was: geen run, statusrij QUOTUM_OP. */
  uitgesteld: K[];
  /** De eerste dagquotumfout van deze ronde, of null. */
  quotum: Dagquotum | null;
}

export async function draaiGoogleRonde<K>(
  klanten: readonly K[],
  opts: {
    gelijktijdig: number;
    /** Nog binnen Googles deel van het tijdbudget? */
    binnenBudget: () => boolean;
    syncEen: (klant: K) => Promise<GoogleKlantUitkomst>;
  },
): Promise<GoogleRonde<K>> {
  let quotum: Dagquotum | null = null;
  const pool = await draaiMetPool(klanten, opts.gelijktijdig, () => quotum === null && opts.binnenBudget(), async (k) => {
    const uit = await opts.syncEen(k);
    if (uit.quotum && quotum === null) quotum = uit.quotum;
    return uit;
  });
  // Is het quotum op, dan is DAT de reden dat de rest niet startte, ook als het budget intussen ook op
  // was: morgen kan het weer, en tot dan is er niets te halen.
  const opQuotum = quotum !== null;
  return {
    uitkomsten: pool.uitkomsten,
    doorgeschoven: opQuotum ? [] : pool.doorgeschoven,
    uitgesteld: opQuotum ? pool.doorgeschoven : [],
    quotum,
  };
}
