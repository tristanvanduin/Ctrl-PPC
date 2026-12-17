// Volledige branding per klant (client_settings.full_branding_enabled, migratie 101): aan/uit, alleen
// door een platformbeheerder. Zelfde poort en vorm als app/api/admin/whitelabel/route.ts, nu
// client_id-gesleuteld i.p.v. agency_id. Met opzet geen klantnaam-check in de code (zie migratie 101).
//
// "Alleen door een platformbeheerder" stond hier al, maar de poort was requireClientAccess
// ("user:manage", clientId), en dat recht heeft de admin van elk bureau voor zijn eigen klanten: die
// kon volledige branding (whitelabel per klant, een betaalde module) zelf aanzetten. Besluit eigenaar
// 7 december 2026: "Moet niet zijn dat iemand van een agency het zelf kan aanzetten." Nu eerst
// vereisPlatform, voor lezen en schrijven, vóór het lezen van de body. De klanttoets erna blijft staan
// (voor een platformbeheerder een no-op: die heeft alle klanten), zodat de klanttoegangstest van de
// body-id hem blijft zien. De lijst van zulke schakelaars: lib/auth/betaalschakelaars.ts.
//
// Het dashboard leest de vlag voor de weergave NIET hier maar via app/api/branding/scope/route.ts;
// de enige lezer van deze GET is de beheerknop (components/dashboard/full-branding-toggle.tsx).

import { vereisPlatform } from "@/lib/auth/bureaugrens";
import { requireClientAccess } from "@/lib/auth/server";
import { getSupabaseAdmin } from "@/lib/supabase-admin";
import { rustigFoutAntwoord } from "@/lib/google-db/rustige-fout-server";

export async function GET(request: Request) {
  const platform = await vereisPlatform();
  if (platform instanceof Response) return platform;

  const clientId = new URL(request.url).searchParams.get("clientId");
  if (!clientId) return Response.json({ error: "clientId is verplicht" }, { status: 400 });
  const auth = await requireClientAccess("user:manage", clientId);
  if (auth instanceof Response) return auth;

  const admin = getSupabaseAdmin();
  if (!admin) return Response.json({ error: "SUPABASE_SERVICE_ROLE_KEY ontbreekt server-side" }, { status: 500 });

  const { data, error } = await admin
    .from("client_settings")
    .select("full_branding_enabled")
    .eq("client_id", clientId)
    .maybeSingle();
  if (error) return rustigFoutAntwoord("api/admin/full-branding", error);
  return Response.json({ fullBrandingEnabled: data?.full_branding_enabled ?? false });
}

export async function POST(request: Request) {
  const platform = await vereisPlatform();
  if (platform instanceof Response) return platform;

  const body = await request.json().catch(() => null) as { clientId?: string; actief?: boolean } | null;
  if (!body?.clientId || typeof body.actief !== "boolean") {
    return Response.json({ error: "clientId en actief (boolean) zijn verplicht" }, { status: 400 });
  }
  const auth = await requireClientAccess("user:manage", body.clientId);
  if (auth instanceof Response) return auth;

  const admin = getSupabaseAdmin();
  if (!admin) return Response.json({ error: "SUPABASE_SERVICE_ROLE_KEY ontbreekt server-side" }, { status: 500 });

  const { error } = await admin
    .from("client_settings")
    .upsert({ client_id: body.clientId, full_branding_enabled: body.actief });
  if (error) return rustigFoutAntwoord("api/admin/full-branding", error);
  return Response.json({ ok: true });
}
