// De accountlijsten die Instellingen bij het OPENEN leest (GET /api/connections/google-ads/mcc en /accounts) onder
// het dagplafond van de live lezingen (lib/sync/quotum.ts, "Live lezingen buiten de syncs"). Elke opening kostte
// 2 + K Google-operaties (K = rechtstreeks toegankelijke accounts, tot 100): met een MCC 1 voor de lijst onder het
// MCC, zonder MCC 1 + K. Koppelen, het MCC kiezen en accounts toevoegen (PUT/POST) gaan hier NIET langs: dat zijn
// opstelhandelingen met hun eigen rem.
//
// Boven het plafond (of in het venster van de nachtsync) geen aanroep: de route zegt in een rustige zin dat de lijst
// nu niet live opgehaald wordt (LIJST_NIET_NU), zonder Google-fout.

import type { SupabaseClient } from "@supabase/supabase-js";
import { accountsOnderManager, toegankelijkeKlanten } from "@/lib/api/google-ads";
import { metLivePlafond } from "@/lib/sync/live-plafond";
import type { GoogleLijstDeps } from "./google-accountkeuze";

export const LIJST_NIET_NU =
  "De lijst met Google Ads-accounts wordt nu niet opgehaald: het dagelijkse aantal opvragingen bij Google is bereikt, of de dagelijkse synchronisatie loopt. Probeer het na ~10:30 Nederlandse tijd opnieuw.";

/** Een weigering van het plafond, zodat de route hem van een Google-fout kan onderscheiden. */
export class LijstNietNu extends Error {
  constructor() { super(LIJST_NIET_NU); }
}

/** De lijst-afhankelijkheden van leesMccKeuze en leesAccountsVoorKeuze, onder het plafond. `geweigerd()` na afloop. */
export function lijstDepsOnderPlafond(db: SupabaseClient, agencyId: string, soort: string, plafond: typeof metLivePlafond = metLivePlafond): { deps: GoogleLijstDeps; geweigerd: () => boolean } {
  let geweigerd = false;
  const deps: GoogleLijstDeps = {
    lijst: async (credentials) => {
      // Vooraf 2 gereserveerd (de lijst en minstens één account); na afloop het echte aantal: 1 + de bekeken accounts.
      const uit = await plafond(db, { soort, operaties: 2, sleutel: agencyId }, () => toegankelijkeKlanten(credentials),
        (t) => 1 + Math.min(100, t.alleIds.length));
      if (uit.ok) return uit.waarde;
      if (uit.reden === "google") throw uit.fout;
      geweigerd = true;
      throw new LijstNietNu();
    },
    onderManager: async (credentials, mcc) => {
      const uit = await plafond(db, { soort, operaties: 1, sleutel: agencyId }, () => accountsOnderManager(credentials, mcc));
      if (uit.ok) return uit.waarde;
      if (uit.reden === "google") throw uit.fout;
      geweigerd = true;
      throw new LijstNietNu();
    },
  };
  return { deps, geweigerd: () => geweigerd };
}
