// De accountlijsten die Instellingen bij het OPENEN leest (GET /api/connections/google-ads/mcc en /accounts) onder
// het dagplafond van de live lezingen (lib/sync/quotum.ts, "Live lezingen buiten de syncs"). Elke opening kostte
// 2 + K Google-operaties (K = rechtstreeks toegankelijke accounts, tot 100): met een MCC 1 voor de lijst onder het
// MCC, zonder MCC 1 + K. Koppelen, het MCC kiezen en accounts toevoegen (PUT/POST) gaan hier NIET langs: dat zijn
// opstelhandelingen met hun eigen rem.
//
// Boven het plafond (of in het venster van de nachtsync) geen aanroep: de route zegt in een rustige zin dat de lijst
// nu niet live opgehaald wordt (lijstNietNu, met het tijdstip uit het echte venster), zonder Google-fout.

import type { SupabaseClient } from "@supabase/supabase-js";
import { accountsOnderManager, toegankelijkeKlanten } from "@/lib/api/google-ads";
import { metLivePlafond } from "@/lib/sync/live-plafond";
import { nietNuWanneer } from "@/lib/sync/quotum";
import { leesGeheugen } from "./google-geheugen";
import type { GoogleLijstDeps } from "./google-accountkeuze";

/** Wat Instellingen zegt als de lijst nu niet live opgehaald wordt; het tijdstip uit nietNuWanneer (lib/sync/quotum.ts). */
export function lijstNietNu(reden: string, nuMs: number = Date.now()): string {
  return `De lijst met Google Ads-accounts wordt nu niet opgehaald. Probeer het ${nietNuWanneer(reden, nuMs)} opnieuw.`;
}

/** Een weigering van het plafond, zodat de route hem van een Google-fout kan onderscheiden. */
export class LijstNietNu extends Error {
  constructor(readonly reden: string) { super(lijstNietNu(reden)); }
}

/** Het geheugen van de ontdekking (migratie 124): hoeveel accounts dit bureau kent, als schatting van K. Geen: 1. */
async function bekendAantal(db: SupabaseClient, agencyId: string): Promise<number> {
  const g = await leesGeheugen(db, agencyId).catch(() => null);
  return g && g.ok ? Math.max(1, g.perId.size) : 1;
}

/**
 * De lijst-afhankelijkheden van leesMccKeuze en leesAccountsVoorKeuze, onder het plafond. `melding()` na afloop: de
 * zin voor de gebruiker als het plafond weigerde, anders null.
 */
export function lijstDepsOnderPlafond(db: SupabaseClient, agencyId: string, soort: string, plafond: typeof metLivePlafond = metLivePlafond, bekend: (db: SupabaseClient, agencyId: string) => Promise<number> = bekendAantal): { deps: GoogleLijstDeps; melding: () => string | null } {
  let melding: string | null = null;
  const weiger = (reden: string): never => {
    const e = new LijstNietNu(reden);
    melding = e.message;
    throw e;
  };
  const deps: GoogleLijstDeps = {
    lijst: async (credentials) => {
      // Vooraf gereserveerd: 1 (de lijst) + het aantal accounts dat het bureau kent (het geheugen van de ontdekking),
      // hoogstens 100 (review 444566d, punt 8: met 2 vooraf en achteraf tot 101 kon het plafond bij gelijktijdige
      // bureaus N x 101 worden). Na afloop het echte aantal: 1 + de bekeken accounts. Bij een bureau dat meer
      // accounts heeft dan het geheugen kent, blijft er een overschrijding achteraf mogelijk (zie AGENTS.md).
      const vooraf = 1 + Math.min(100, await bekend(db, agencyId));
      const uit = await plafond(db, { soort, operaties: vooraf, sleutel: agencyId }, () => toegankelijkeKlanten(credentials),
        (t) => 1 + Math.min(100, t.alleIds.length));
      if (uit.ok) return uit.waarde;
      if (uit.reden === "google") throw uit.fout;
      return weiger(uit.reden);
    },
    onderManager: async (credentials, mcc) => {
      const uit = await plafond(db, { soort, operaties: 1, sleutel: agencyId }, () => accountsOnderManager(credentials, mcc));
      if (uit.ok) return uit.waarde;
      if (uit.reden === "google") throw uit.fout;
      return weiger(uit.reden);
    },
  };
  return { deps, melding: () => melding };
}
