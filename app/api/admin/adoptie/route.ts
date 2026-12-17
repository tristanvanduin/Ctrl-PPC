// Adoptie per bureau: wordt de tool eigenlijk gebruikt?
//
// Alleen voor de platformbeheerder (vereisPlatform). user:manage alleen liet de admin van elk
// bureau de adoptie en de laatste activiteit van de gebruikers van ALLE bureaus lezen
// (Supabase-veiligheidsonderzoek, A2). En dat is hier geen formaliteit: de onderliggende functies lezen auth.users en auth.sessions, waar e-mailadressen,
// IP's en user-agents in staan. Ze draaien als SECURITY DEFINER en geven alleen tellingen en een
// datum terug (migratie 055 en 056), maar het EXECUTE-recht ligt bij service_role — dus deze route
// is de enige weg ernaartoe. Vanuit de browser zou de anon-sleutel dat recht moeten hebben, en die
// zit in elke pagina.

import { vereisPlatform } from "@/lib/auth/bureaugrens";
import { rustigFoutAntwoord } from "@/lib/google-db/rustige-fout-server";
import { getSupabaseAdmin } from "@/lib/supabase-admin";

/** Standaardvenster. 30 dagen: kort genoeg om een terugval te zien, lang genoeg om vakantie te overleven. */
const VENSTER_DAGEN = 30;

export async function GET(request: Request) {
  const auth = await vereisPlatform();
  if (auth instanceof Response) return auth;

  const admin = getSupabaseAdmin();
  if (!admin) {
    return Response.json({ error: "SUPABASE_SERVICE_ROLE_KEY ontbreekt server-side" }, { status: 500 });
  }

  const gevraagd = Number(new URL(request.url).searchParams.get("dagen"));
  const dagen = Number.isFinite(gevraagd) && gevraagd >= 1 && gevraagd <= 365
    ? Math.round(gevraagd)
    : VENSTER_DAGEN;

  const [bureaus, gebruikers] = await Promise.all([
    admin.rpc("bureau_adoptie", { p_dagen: dagen }),
    admin.rpc("gebruiker_activiteit", { p_dagen: dagen }),
  ]);

  // Beide fouten melden en niet alleen de eerste: als de migratie half gedraaid is, wil je weten
  // welke van de twee functies ontbreekt.
  const fout = bureaus.error ?? gebruikers.error;
  if (bureaus.error && gebruikers.error) console.error(`[admin/adoptie] ook gebruiker_activiteit: ${gebruikers.error.message}`);
  if (fout) return rustigFoutAntwoord("api/admin/adoptie", fout, 500, { isPlatform: true });

  return Response.json({
    dagen,
    bureaus: bureaus.data ?? [],
    gebruikers: gebruikers.data ?? [],
  });
}
