// =====================================================================
// Het website-adres en de concurrenten van een klant (Second Opinion #7, migratie 144). GET geeft de opgegeven waarden
// en de voorstellen uit de eigen data; PUT slaat op via klantfeiten_zet (service-rol), na de rechtencontrole. Een
// voorstel wordt nooit opgeslagen: alleen wat het bureau bevestigt of zelf invult. De kern staat in
// lib/website/concurrent-route-kern.ts (getoetst met een nep-Supabase in lib/website/__concurrent_route_test.ts).
// =====================================================================

import { NextRequest } from "next/server";
import { getSupabase } from "@/lib/analysis/helpers";
import { authAfgedwongen } from "@/lib/auth/afdwingen";
import { can, zietHeleBureau } from "@/lib/auth/roles";
import { getAuthUser, vereisKlantToegangUitBody } from "@/lib/auth/server";
import { isDemoRequest } from "@/lib/demo/server-supabase";
import { today } from "@/lib/reporting-date";
import { behandelGet, behandelPut, type ConcurrentRouteAfhankelijkheden } from "@/lib/website/concurrent-route-kern";

function afhankelijkheden(request: NextRequest): ConcurrentRouteAfhankelijkheden | null {
  const supabase = getSupabase();
  if (!supabase) return null;
  return {
    supabase,
    vandaag: today(),
    toegang: (clientId, recht) => vereisKlantToegangUitBody(request, recht, clientId),
    // De grens van de policy klantfeiten_zichtbaar (migratie 129): het hele bureau zien of het platform. Lokaal zonder
    // login (O1_AUTH_ENFORCED=false) geldt geen rol.
    zietKlantfeiten: async () => {
      if (!authAfgedwongen()) return true;
      const user = await getAuthUser();
      return !!user && (user.isPlatform || zietHeleBureau(user.role));
    },
    magSchrijven: async () => {
      if (!authAfgedwongen()) return true;
      const user = await getAuthUser();
      return !!user && can(user.role, "settings:write");
    },
    door: async () => {
      const user = await getAuthUser();
      return user?.id ?? (authAfgedwongen() ? null : "lokaal zonder login");
    },
    isDemo: isDemoRequest,
  };
}

export async function GET(request: NextRequest) {
  const dep = afhankelijkheden(request);
  if (!dep) return Response.json({ error: "Supabase is niet geconfigureerd" }, { status: 500 });
  return behandelGet(request.nextUrl.searchParams.get("client_id"), dep);
}

export async function PUT(request: NextRequest) {
  const dep = afhankelijkheden(request);
  if (!dep) return Response.json({ error: "Supabase is niet geconfigureerd" }, { status: 500 });
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return Response.json({ error: "Verwacht JSON-body" }, { status: 400 });
  }
  return behandelPut(body, dep);
}
