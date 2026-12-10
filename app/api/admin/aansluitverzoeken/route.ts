// Aansluitverzoeken op e-maildomein (besluit eigenaar 10 december 2026, punt 3): de beheerder keurt goed (met rol)
// of af. Tot goedkeuring is de aanvrager geen lid en ziet hij niets van het bureau.
//   GET   de open verzoeken voor ALLE bureaus waar hij beheerder is (meldingenbel en Beheer): bureau, adres en wanneer.
//   POST  { id, besluit: "goedkeuren" | "afwijzen", rol?, klanten? }. Goedkeuren alleen met een rol uit
//         ROLLEN_VIA_VERZOEK: geen meekijker (punt 4: alleen via een uitnodiging) en geen admin (alleen het platform
//         kent adminrechten toe, zoals in /api/admin/users). Klanten alleen van het bureau van het verzoek.
// Achter user:manage. Zonder migratie 139: GET een lege lijst, POST een 404.

import { requireCapability } from "@/lib/auth/server";
import { getSupabaseAdmin } from "@/lib/supabase-admin";
import { beheerBureaus, magBureau } from "@/lib/auth/bureaugrens";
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
    // Alle bureaus waar hij beheerder is, niet alleen het actieve (review 10 december 2026): anders mist een
    // beheerder van twee bureaus in de bel de verzoeken van het andere.
    const open = await db.openVerzoekenVanBureaus(beheerBureaus(auth));
    const namen = new Map<string, string>();
    for (const a of new Set(open.map((v) => v.agencyId))) namen.set(a, (await db.bureauNaam(a)) ?? "");
    return Response.json({
      beschikbaar: true,
      verzoeken: open.map((v) => ({ id: v.id, agencyId: v.agencyId, bureau: namen.get(v.agencyId) ?? "", email: v.email, aangevraagdOp: v.aangevraagdOp })),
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
  // Klanten: besluitAansluiting houdt alleen de klanten van het bureau van het verzoek over, en wie beslist is daar
  // beheerder (en ziet dus dat hele bureau). Geen toets op de scope van het ACTIEVE bureau: dan kon een beheerder
  // van twee bureaus een verzoek voor het andere niet met klanten goedkeuren.
  const klanten = Array.isArray(body?.klanten) ? body!.klanten.filter((k): k is string => typeof k === "string") : [];
  const mag = new Set(beheerBureaus(auth));
  try {
    const db = maakLidDb(admin);
    if (!(await db.beschikbaar())) return Response.json({ error: "Niet beschikbaar" }, { status: 404 });
    const uit = await besluitAansluiting(db, { id: auth.id, magBureau: (a) => mag.has(a) || magBureau(auth, a) },
      { id: body?.id, besluit: body?.besluit, rol: body?.rol, klanten });
    if ("error" in uit) return Response.json({ error: uit.error }, { status: uit.status });
    return Response.json({ ok: true, besluit: uit.besluit });
  } catch (e) {
    console.error("[admin/aansluitverzoeken] besluit mislukt", e instanceof Error ? e.message : e);
    return Response.json({ error: "Dat lukte nu niet." }, { status: 500 });
  }
}
