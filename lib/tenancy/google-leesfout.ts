// Een Google-leesroute die midden in het lezen op een dood bureautoken stuit.
//
// WAAROM (review, 8 december 2026). Trok een bureau Ctrl PPC in bij myaccount.google.com, of verliep
// het token, dan gaf googleToegangVoorBureau nog "bruikbaar" (de rij staat op 'actief' tot iemand het
// merkt), en de eerste tokenwissel gooide "Google OAuth2 token refresh failed: {"error":"invalid_grant"...}".
// client-data, /api/google-ads en overview gaven die ruwe tekst met een 500 terug, en de kaart op
// Instellingen bleef op 'actief' tot de nachtsync (verwerkGoogleToegang in lib/sync/toegangsfout.ts).
//
// Nu: dezelfde herkenning als de sync (`toegangsfout`). Bij `token_ingetrokken` (invalid_grant) gaat de
// bureaukoppeling meteen op 'verlopen' (via verwerkGoogleToegang, dus dezelfde regel: alleen een
// bureautoken, alleen met een bureau), en krijgt de route de vaste 409 met "koppel opnieuw"
// (GOOGLE_TOEGANG_MELDING.kapot). Bij `geweigerd` (401, UNAUTHENTICATED) ook die 409, maar zonder de
// koppeling te markeren: niet zeker genoeg (zie de kop van toegangsfout.ts). Elke andere fout:
// null, en de route doet wat hij deed.
//
// De ruwe fouttekst gaat als last_error de rij in (zoals bij de sync; Instellingen toont hem alleen
// met connection:manage), niet in de routebody: die lezen ook viewers.

import type { SupabaseClient } from "@supabase/supabase-js";
import { toegangsfout, verwerkGoogleToegang } from "@/lib/sync/toegangsfout";
import { GOOGLE_TOEGANG_MELDING } from "./credentials";

export interface GoogleLeesfoutAntwoord {
  status: 409;
  body: { error: string; connected: false; toestand: "kapot"; opnieuwKoppelen: true };
  /** Of de bureaukoppeling op 'verlopen' is gezet. */
  gemarkeerd: boolean;
}

/**
 * `toegang` is de geslaagde toegang waarmee gelezen werd (googleToegangVoorKlant/-Bureau): alleen het
 * bureau daarvan wordt gemarkeerd. Null als de fout geen toegangsfout is.
 */
export async function googleLeesfout(
  supabase: SupabaseClient | null,
  toegang: { agencyId: string | null } | null,
  fout: unknown,
): Promise<GoogleLeesfoutAntwoord | null> {
  const melding = fout instanceof Error ? fout.message : String(fout ?? "");
  const soort = toegangsfout(melding);
  if (!soort) return null;
  const { gemarkeerd } = supabase
    ? await verwerkGoogleToegang(supabase, { toegangsfout: soort, bron: "bureau", agencyId: toegang?.agencyId, melding })
    : { gemarkeerd: false };
  return {
    status: 409,
    body: { error: GOOGLE_TOEGANG_MELDING.kapot, connected: false, toestand: "kapot", opnieuwKoppelen: true },
    gemarkeerd,
  };
}
