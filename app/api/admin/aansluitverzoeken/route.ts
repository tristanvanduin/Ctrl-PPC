// Aansluitverzoeken op e-maildomein (besluit eigenaar 10 december 2026, punt 3): de beheerder keurt goed (met rol)
// of af. Tot goedkeuring is de aanvrager geen lid en ziet hij niets van het bureau.
//   GET   de open verzoeken voor de bureaus van de beheerder (meldingenbel en Beheer): adres en wanneer.
//   POST  { id, besluit: "goedkeuren" | "afwijzen", rol?, klanten? }. Goedkeuren alleen met een rol uit
//         ROLLEN_VIA_VERZOEK: geen meekijker (punt 4: alleen via een uitnodiging) en geen admin (alleen het platform
//         kent adminrechten toe, zoals in /api/admin/users). Klanten alleen uit de eigen scope.
// Achter user:manage. Zonder migratie 139: GET een lege lijst, POST een 404.

import { requireCapability } from "@/lib/auth/server";
import { getSupabaseAdmin } from "@/lib/supabase-admin";
import { canAccessClient } from "@/lib/auth/roles";
import { magBureau } from "@/lib/auth/bureaugrens";
import { besluitAansluiting, maakLidDb } from "@/lib/tenancy/lidmaatschap";

export const dynamic = "force-dynamic";

const RUSTIGE_FOUT = "De aansluitverzoeken konden nu niet worden gelezen.";

export async function GET() {
  const auth = await requireCapability("user:manage");
  if (auth instanceof Response) return auth;
  const admin = getSupabaseAdmin();
  if (!admin) return Response.json({ error: RUSTIGE_FOUT }, { status: 500 });
  try {
    const db = maakLidDb(admin);
    if (!(await db.beschikbaar())) return Response.json({ beschikbaar: false, verzoeken: [] });
    const open = await db.openVerzoekenVanBureaus(auth.agencyIds.filter((a) => magBureau(auth, a)));
    return Response.json({
      beschikbaar: true,
      verzoeken: open.map((v) => ({ id: v.id, agencyId: v.agencyId, email: v.email, aangevraagdOp: v.aangevraagdOp })),
    });
  } catch (e) {
    console.error("[admin/aansluitverzoeken] lezen mislukt", e instanceof Error ? e.message : e);
    return Response.json({ error: RUSTIGE_FOUT }, { status: 500 });
  }
}

export async function POST(request: Request) {
  const auth = await requireCapability("user:manage");
  if (auth instanceof Response) return auth;
  const admin = getSupabaseAdmin();
  if (!admin) return Response.json({ error: RUSTIGE_FOUT }, { status: 500 });
  const body = (await request.json().catch(() => null)) as { id?: unknown; besluit?: unknown; rol?: unknown; klanten?: unknown } | null;
  const klanten = Array.isArray(body?.klanten) ? body!.klanten.filter((k): k is string => typeof k === "string") : [];
  if (klanten.some((k) => k.trim() && !canAccessClient(auth.scope, k.trim()))) {
    return Response.json({ error: "Onvoldoende rechten" }, { status: 403 });
  }
  try {
    const db = maakLidDb(admin);
    if (!(await db.beschikbaar())) return Response.json({ error: "Niet beschikbaar" }, { status: 404 });
    const uit = await besluitAansluiting(db, { id: auth.id, magBureau: (a) => magBureau(auth, a) },
      { id: body?.id, besluit: body?.besluit, rol: body?.rol, klanten });
    if ("error" in uit) return Response.json({ error: uit.error }, { status: uit.status });
    return Response.json({ ok: true, besluit: uit.besluit });
  } catch (e) {
    console.error("[admin/aansluitverzoeken] besluit mislukt", e instanceof Error ? e.message : e);
    return Response.json({ error: "Dat lukte nu niet." }, { status: 500 });
  }
}
