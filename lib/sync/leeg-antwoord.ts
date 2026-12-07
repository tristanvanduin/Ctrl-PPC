// Een leeg maar geldig antwoord, terwijl er in hetzelfde venster al data staat.
//
// WAAROM (kettingtest, december 2026, docs/kettingtest.md). De syncs schrijven bij nul rijen niets
// (lib/sync/orchestrator.ts upsertBatch, de kanaalniveaus) en boeken dat als "geslaagd, 0 rijen".
// Op ACCOUNTniveau betekent dat: run geslaagd, last_successful_sync_at (Google) of last_sync_at
// (kanalen) schuift op, en elke standlezer telt de dagen tot die sync als GEMETEN. Een account dat
// in dit venster eerder wel cijfers had, krijgt zo gemeten nullen over dagen die nooit binnenkwamen,
// en de versheid zegt "actueel".
//
// DE REGEL. Alleen op accountniveau: lagere niveaus en dimensies kunnen legitiem leeg zijn (geen
// zoekwoorden, geen regio's). Een platform dat voor een venster NIETS teruggeeft terwijl het daar
// eerder wel cijfers voor gaf, heeft die geschiedenis niet gewist; dan is het antwoord niet te
// vertrouwen. Niets overschrijven en de run niet als geslaagd tellen. Dat een leeg antwoord voor
// zo'n venster nooit legitiem is, is een aanname die alleen met een echte koppeling te bewijzen is.
//
// Een leesfout bij het tellen bewijst geen tegenspraak: dan het oude gedrag, met een logregel.
//
// PER ACCOUNT (review kettingtest, december 2026). De telling filtert ook op het account dat NU
// gesynct wordt (`account`): wie een klant opnieuw koppelt aan een ander advertentieaccount,
// houdt de rijen van het oude account in de tabel staan (koppelKanaal ruimt geen feiten op). Zonder
// dit filter werd elke sync waarin het nieuwe account (nog) niets besteedde, afgekeurd als "leeg
// antwoord terwijl er data stond" met de rijen van het oude account. Meta entity_id (het id zonder
// act_), LinkedIn entity_urn, Microsoft entity_id. Google heeft op ads_account_monthly en
// ads_account_daily geen account-kolom (gelezen 7 december 2026): daar `account: null` en telt de
// klant, met het open punt in docs/kettingtest.md.

import type { SupabaseClient } from "@supabase/supabase-js";
import { logger } from "@/lib/logger";

/** Puur: de melding, of null als er in het venster niets stond. */
export function leegAntwoordMelding({ bron, bestaand, vanaf, tot }: { bron: string; bestaand: number; vanaf: string; tot: string }): string | null {
  if (!(bestaand > 0)) return null;
  return `leeg antwoord: ${bron} gaf 0 rijen voor ${vanaf} t/m ${tot}, terwijl daar ${bestaand} ${bestaand === 1 ? "rij" : "rijen"} van staan; niets overschreven en niet als geslaagde sync geteld`;
}

/** Telt de bestaande rijen van de klant (en van dit account, als de tabel dat kent) in het venster;
 *  de melding als dat er meer dan nul zijn. `account` is verplicht: null zegt uitdrukkelijk dat de
 *  tabel geen account-kolom heeft. */
export async function leegTerwijlDataBestond(
  supabase: SupabaseClient,
  { tabel, clientId, kolom, vanaf, tot, bron, account }: {
    tabel: string; clientId: string; kolom: string; vanaf: string; tot: string; bron: string;
    account: { kolom: string; waarde: string } | null;
  },
): Promise<string | null> {
  try {
    let vraag = supabase
      .from(tabel)
      .select("client_id", { count: "exact", head: true })
      .eq("client_id", clientId);
    if (account) vraag = vraag.eq(account.kolom, account.waarde);
    const { count, error } = await vraag
      .gte(kolom, vanaf)
      .lte(kolom, tot);
    if (error || count == null) {
      logger.warn(`[sync] ${tabel}: bestaande rijen niet te tellen (${error?.message ?? "geen telling"}); leeg antwoord van ${bron} niet getoetst`);
      return null;
    }
    return leegAntwoordMelding({ bron, bestaand: count, vanaf, tot });
  } catch (e) {
    logger.warn(`[sync] ${tabel}: bestaande rijen niet te tellen (${e instanceof Error ? e.message : String(e)}); leeg antwoord van ${bron} niet getoetst`);
    return null;
  }
}
