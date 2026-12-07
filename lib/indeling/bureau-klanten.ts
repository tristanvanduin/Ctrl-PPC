// De klanten van één bureau waaronder hun indeling staat (kiesBureau), binnen de scope van de
// gebruiker. Stond lokaal in app/api/indeling/bureau/route.ts; sinds fase 7 ook nodig voor de
// bureaustandaard per kanaaltabblad (lib/indeling/kanaal-aanvraag.ts). Een eigen bestand en niet in
// keuze-opslag.ts: dat zou een importkring maken met voorstel-bronnen.ts (klantenUitAccounts), dat zelf
// uit keuze-opslag.ts leest.

import type { SupabaseClient } from "@supabase/supabase-js";
import { canAccessClient, type ClientScope } from "@/lib/auth/roles";
import { bureausVanKlanten, kiesBureau } from "./keuze-opslag";
import { klantenUitAccounts } from "./voorstel-bronnen";

/** De klanten waarvan de keuze onder dit bureau staat (kiesBureau), binnen de scope van de gebruiker. */
export async function klantenVanBureau(db: SupabaseClient, agencyId: string, scope: ClientScope | null): Promise<{ ids: string[]; error: string | null }> {
  const { data, error } = await db.from("accounts").select("client_id, name, agency_id, is_primary").eq("agency_id", agencyId);
  if (error) return { ids: [], error: error.message };
  const alle = klantenUitAccounts((data ?? []) as Array<{ client_id: unknown; name: unknown; agency_id: unknown; is_primary: unknown }>).map((k) => k.clientId);
  // Een klant met accounts in twee bureaus hoort bij het bureau waaronder zijn keuze staat.
  const b = await bureausVanKlanten(db, alle);
  if (b.error) return { ids: [], error: b.error };
  return { ids: alle.filter((id) => kiesBureau(b.bureaus.get(id)) === agencyId && (scope === null || canAccessClient(scope, id))), error: null };
}
