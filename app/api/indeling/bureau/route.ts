import { NextRequest } from "next/server";
import { getSupabaseAdmin } from "@/lib/supabase-admin";
import { canAccessClient } from "@/lib/auth/roles";
import { requireUser } from "@/lib/auth/server";
import { authAfgedwongen } from "@/lib/auth/afdwingen";
import { eigenBureaus } from "@/lib/auth/bureaugrens";
import { magBureauIndelen } from "@/lib/indeling/rechten";
import { klantenUitAccounts, laadVoorstelRijen } from "@/lib/indeling/voorstel-bronnen";
import { telPerSjabloon } from "@/lib/benchmark/sjabloon-voorstel";
import { today } from "@/lib/reporting-date";

/**
 * De bulklijst "Indelingen" (fase 2): alle klanten van één bureau met hun voorstel, de reden en
 * wat er nu gekozen is. Alleen lezen; opslaan gaat via POST /api/indeling/sjabloon, dezelfde route
 * als de voorstelbalk op het Overzicht.
 *
 *   GET                  de bureaus die deze gebruiker mag indelen (voor de kiezer).
 *   GET ?agency_id=<id>  de klanten van dat bureau, met voorstel en keuze, en de telling.
 *
 * TOEGANG. De poortwachter eist hier alleen client:read (een GET zonder eigen regel). De lijst is
 * een voorbereiding op een schrijfactie, dus de route eist zelf settings:write en de bureaugrens
 * (magBureauIndelen: platformbeheerder, of lid van dat bureau). Een meekijker en een gebruiker van
 * een ander bureau krijgen een 403. Daarbinnen alleen de klanten in de eigen scope.
 *
 * Niet onder /api/admin: dat pad eist user:manage, en een sjabloon kiezen is settings:write (ook de
 * performance marketeer). Het scherm staat wel in het beheer.
 */
export async function GET(request: NextRequest) {
  const agencyId = request.nextUrl.searchParams.get("agency_id")?.trim() || null;
  const afgedwongen = authAfgedwongen();
  const user = afgedwongen ? await requireUser() : null;
  if (user instanceof Response) return user;

  const db = getSupabaseAdmin();
  if (!db) return Response.json({ error: "Opslag niet ingericht (SUPABASE_SERVICE_ROLE_KEY ontbreekt)" }, { status: 503 });

  if (!agencyId) {
    const { data, error } = await db.from("agencies").select("id, name").order("name");
    if (error) return Response.json({ error: error.message }, { status: 500 });
    const alle = (data ?? []) as Array<{ id: string; name: string }>;
    const mag = user ? eigenBureaus(user, alle).filter((b) => magBureauIndelen(user, String(b.id))) : alle;
    return Response.json({ bureaus: mag.map((b) => ({ id: String(b.id), naam: b.name })) });
  }

  if (user && !magBureauIndelen(user, agencyId)) return Response.json({ error: "Onvoldoende rechten" }, { status: 403 });

  const { data, error } = await db.from("accounts").select("client_id, name, agency_id, is_primary").eq("agency_id", agencyId);
  if (error) return Response.json({ error: error.message }, { status: 500 });
  const klanten = klantenUitAccounts((data ?? []) as Array<{ client_id: unknown; name: unknown; agency_id: unknown; is_primary: unknown }>)
    .filter((k) => !user || canAccessClient(user.scope, k.clientId));
  try {
    const rijen = await laadVoorstelRijen(db, klanten, today());
    return Response.json({ rijen, telling: telPerSjabloon(rijen.map((r) => r.geldt)) });
  } catch (e) {
    return Response.json({ error: (e as Error).message }, { status: 500 });
  }
}
