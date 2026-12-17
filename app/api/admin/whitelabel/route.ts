// Whitelabel per bureau: aan/uit, alleen door een platformbeheerder. Geen bureau zet dit voor
// zichzelf aan; het is een knop op het beheerscherm, niet op de instellingenpagina van het bureau.
//
// "Alleen door een platformbeheerder" stond hier al, maar de poort was requireCapability
// ("user:manage"), en dat recht heeft de admin van elk bureau: die kon whitelabel van elk bureau
// aan- en uitzetten en de lijst van alle bureaus lezen (Supabase-veiligheidsonderzoek, A2). Nu
// vereisPlatform, voor lezen en schrijven.

import { vereisPlatform } from "@/lib/auth/bureaugrens";
import { getSupabaseAdmin } from "@/lib/supabase-admin";
import { rustigFoutAntwoord } from "@/lib/google-db/rustige-fout-server";

export async function GET() {
  const auth = await vereisPlatform();
  if (auth instanceof Response) return auth;

  const admin = getSupabaseAdmin();
  if (!admin) return Response.json({ error: "SUPABASE_SERVICE_ROLE_KEY ontbreekt server-side" }, { status: 500 });

  const { data, error } = await admin.from("agencies").select("id, name, whitelabel_actief").order("name");
  if (error) return rustigFoutAntwoord("api/admin/whitelabel", error);
  return Response.json({ agencies: data ?? [] });
}

export async function POST(request: Request) {
  const auth = await vereisPlatform();
  if (auth instanceof Response) return auth;

  const admin = getSupabaseAdmin();
  if (!admin) return Response.json({ error: "SUPABASE_SERVICE_ROLE_KEY ontbreekt server-side" }, { status: 500 });

  const body = await request.json().catch(() => null) as { agencyId?: string; actief?: boolean } | null;
  if (!body?.agencyId || typeof body.actief !== "boolean") {
    return Response.json({ error: "agencyId en actief (boolean) zijn verplicht" }, { status: 400 });
  }

  const { error } = await admin.from("agencies").update({ whitelabel_actief: body.actief }).eq("id", body.agencyId);
  if (error) return rustigFoutAntwoord("api/admin/whitelabel", error);
  return Response.json({ ok: true });
}
