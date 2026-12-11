// De accountlijst achter "Verbinding testen" (GET /api/google-ads?action=customers) en de status
// (action=status), sinds 8 december 2026 alleen nog met de Google Ads-koppeling van het EIGEN bureau
// (docs/google-verificatie-aanvraag.md, blokkade 1).
//
// Voorheen las deze actie met het token en de MCC van het platform uit de omgeving, zonder
// bureaucontrole: elke ingelogde gebruiker kreeg de accountlijst van het platform. Nu:
//
//   - het bureau komt uit de sessie, `user.agencyIds[0]`, dezelfde regel als de OAuth-callback en
//     disconnect (één bron voor koppelen, testen en ontkoppelen). NOOIT uit de query: de route leest
//     geen agency_id-parameter;
//   - een platformbeheerder krijgt de lijst van ZIJN eerste bureau, niet die van het platform; er
//     is geen platformpad meer;
//   - zonder bruikbare koppeling (geen rij, ingetrokken, kapot) geen Google-verzoek, maar de
//     melding uit googleToegangVoorBureau (409, "opnieuw koppelen" waar dat helpt).
//
// Bij een gebruiker met meer dan één bureau is [0] het laagste agency_id: bepaalScope
// (lib/auth/scope.ts) sorteert sinds 8 december 2026, zodat testen, koppelen en ontkoppelen per
// verzoek hetzelfde bureau nemen. Kiezen welk bureau kan de gebruiker (nog) niet.
//
// Een token dat Google intussen weigert (invalid_grant): googleLeesfout zet de koppeling op 'verlopen'
// en geeft de vaste 409 "koppel opnieuw", niet een 502 met de ruwe tekst.
//
// De lijst wordt NIET opgeslagen: "Verbinding testen" toetst de koppeling. Het oude
// saveApiClients-pad zette de accounts van een bureau in de gedeelde rij app_settings.api_clients,
// die elke ingelogde gebruiker van elk bureau leest (migratie 115); dat is uit Instellingen gehaald.
// Accounts per bureau vastleggen is blokkade 2 en blijft open.

import type { SupabaseClient } from "@supabase/supabase-js";
import { listAccessibleCustomers, type GoogleAdsCredentials, type GoogleAdsCustomer } from "@/lib/api/google-ads";
import { googleToegangStatus, googleToegangVoorBureau } from "./credentials";
import { googleLeesfout } from "./google-leesfout";
import { metLivePlafond } from "@/lib/sync/live-plafond";
import { nietNuWanneer } from "@/lib/sync/quotum";
import { rustigFoutLichaam } from "@/lib/google-db/rustige-fout";

/**
 * Wat "Verbinding testen" zegt als de live lezing van vandaag niet mag (het dagplafond, lib/sync/quotum.ts; het venster
 * van de nachtsync bestaat sinds 11 december 2026 niet meer). Het tijdstip komt uit nietNuWanneer (de volgende
 * quotumdag van Google); vroeger stond hier een vaste "~09:30" (review 444566d, punt 7). Geen quotumstatus.
 */
export function accountlijstNietNu(reden: string, nuMs: number = Date.now()): string {
  return `De koppeling is in orde. De lijst met accounts wordt nu niet opgehaald; probeer het ${nietNuWanneer(reden, nuMs)} opnieuw.`;
}

export async function accountlijstVoorGebruiker(
  user: { agencyIds: readonly string[]; isPlatform?: boolean },
  deps: {
    supabase: SupabaseClient | null;
    lijst?: (c: GoogleAdsCredentials) => Promise<GoogleAdsCustomer[]>;
    alleenStatus?: boolean;
    /** De live lezing onder het dagplafond (lib/sync/live-plafond.ts). Standaard aan; een test zet hem uit met false. */
    plafond?: typeof metLivePlafond | false;
  },
): Promise<{ status: number; body: Record<string, unknown> }> {
  if (user.agencyIds.length === 0) {
    return { status: 400, body: { error: "Geen bureau aan deze gebruiker gekoppeld", connected: false } };
  }
  if (!deps.supabase) return { status: 500, body: { error: "Database niet geconfigureerd", connected: false } };

  const agencyId = user.agencyIds[0];
  const t = await googleToegangVoorBureau(deps.supabase, agencyId);
  if (!t.ok) {
    return {
      status: googleToegangStatus(t.toestand),
      body: { error: t.melding, connected: false, toestand: t.toestand, opnieuwKoppelen: t.opnieuwKoppelen },
    };
  }
  if (deps.alleenStatus) return { status: 200, body: { connected: true } };

  const lees = () => (deps.lijst ?? listAccessibleCustomers)(t.credentials);
  const fout = async (e: unknown) => {
    // Een dood bureautoken (invalid_grant): de koppeling op 'verlopen' en de vaste 409 "koppel opnieuw".
    const kapot = await googleLeesfout(deps.supabase!, t, e);
    if (kapot) return { status: kapot.status, body: kapot.body };
    // Geen ruwe Google-tekst (lib/google-db/rustige-fout.ts): een rustige zin, een platformbeheerder ook een korte regel.
    return { status: 502, body: { ...rustigFoutLichaam(e, user.isPlatform === true), connected: false } };
  };
  // Een live lezing (1 operatie: listAccessibleCustomers) onder het dagplafond van lib/sync/quotum.ts.
  const plafond = deps.plafond === undefined ? metLivePlafond : deps.plafond;
  if (plafond) {
    const uit = await plafond(deps.supabase, { soort: "verbinding_testen", operaties: 1, sleutel: agencyId }, lees);
    if (uit.ok) return { status: 200, body: { connected: true, customers: uit.waarde } };
    if (uit.reden === "google") return fout(uit.fout);
    return { status: 200, body: { connected: true, customers: null, melding: accountlijstNietNu(uit.reden) } };
  }
  try {
    return { status: 200, body: { connected: true, customers: await lees() } };
  } catch (e) {
    return fout(e);
  }
}
