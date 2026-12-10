// De naam van het actieve bureau (besluit eigenaar 10 december 2026: de bureaunaam uit "Hoe heet je bureau?" is
// "later aan te passen in Instellingen").
//   GET    de naam van het actieve bureau (lib/auth/scope.ts), voor iedereen met een sessie en een bureau.
//   PATCH  { naam }: alleen met user:manage (de beheerder van het bureau), alleen het actieve bureau, alleen de
//          kolom name (valideerBureaunaam). Geen schakelaar: licentie, whitelabel en budget raakt deze route niet
//          (lib/auth/__betaalschakelaars_test.ts, T2g).

import { requireCapability, requireUser } from "@/lib/auth/server";
import { getSupabaseAdmin } from "@/lib/supabase-admin";
import { BUREAUNAAM_MAX, BUREAUNAAM_MIN, valideerBureaunaam } from "@/lib/tenancy/aanmelden";

export const dynamic = "force-dynamic";

export async function GET() {
  const auth = await requireUser();
  if (auth instanceof Response) return auth;
  const agencyId = auth.agencyIds[0];
  const admin = getSupabaseAdmin();
  if (!agencyId || !admin) return Response.json({ naam: null, magWijzigen: false });
  const { data } = await admin.from("agencies").select("name").eq("id", agencyId).maybeSingle();
  return Response.json({
    naam: data ? String((data as { name: unknown }).name) : null,
    magWijzigen: auth.capabilities.includes("user:manage"),
  });
}

export async function PATCH(request: Request) {
  const auth = await requireCapability("user:manage");
  if (auth instanceof Response) return auth;
  const agencyId = auth.agencyIds[0];
  const admin = getSupabaseAdmin();
  if (!agencyId || !admin) return Response.json({ error: "Geen bureau" }, { status: 400 });
  const body = (await request.json().catch(() => null)) as { naam?: unknown } | null;
  const naam = valideerBureaunaam(body?.naam);
  if (!naam) return Response.json({ error: `Geef je bureau een naam van ${BUREAUNAAM_MIN} tot ${BUREAUNAAM_MAX} tekens.` }, { status: 400 });
  const { error } = await admin.from("agencies").update({ name: naam }).eq("id", agencyId);
  if (error) {
    console.error("[agency/naam] opslaan mislukt", error.message);
    return Response.json({ error: "Opslaan lukte nu niet." }, { status: 500 });
  }
  return Response.json({ ok: true, naam });
}
