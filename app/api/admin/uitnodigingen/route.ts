// De uitnodigingen van het eigen bureau, voor Beheer (besluit eigenaar 10 december 2026, punt 5: "Uitnodigingen
// verlopen na 7 dagen, zijn in te trekken, en elk lidmaatschap is vastgelegd").
//   GET     de uitnodigingen van alle bureaus waar hij beheerder is (het platform: zijn bureaus),
//           met adres, rol, status, wie uitnodigde en wanneer. Nooit het token: dat staat alleen gehasht.
//   DELETE  { id }: intrekken. Een uitnodiging van een ander bureau bestaat voor deze beheerder niet (404).
// Achter user:manage (de middleware: /api/admin; hier nogmaals, onafhankelijk van de vlag). Zonder migratie 139:
// GET een lege lijst met beschikbaar: false, DELETE een 404.

import { requireCapability } from "@/lib/auth/server";
import { getSupabaseAdmin } from "@/lib/supabase-admin";
import { beheerBureaus, magBureau } from "@/lib/auth/bureaugrens";
import { maakLidDb, statusVan, trekUitnodigingIn } from "@/lib/tenancy/lidmaatschap";

export const dynamic = "force-dynamic";

const RUSTIGE_FOUT = "De uitnodigingen konden nu niet worden gelezen.";

export async function GET() {
  const auth = await requireCapability("user:manage");
  if (auth instanceof Response) return auth;
  const admin = getSupabaseAdmin();
  if (!admin) return Response.json({ error: RUSTIGE_FOUT }, { status: 500 });
  try {
    const db = maakLidDb(admin);
    if (!(await db.beschikbaar())) return Response.json({ beschikbaar: false, uitnodigingen: [] });
    const nu = new Date();
    // Alle bureaus waar hij beheerder is, niet alleen het actieve (review 10 december 2026).
    const bureaus = [...new Set([...beheerBureaus(auth), ...auth.agencyIds.filter((a) => magBureau(auth, a))])];
    const lijsten = await Promise.all(bureaus.map((a) => db.uitnodigingenVanBureau(a)));
    const namen = new Map(await Promise.all(bureaus.map(async (a) => [a, (await db.bureauNaam(a)) ?? ""] as const)));
    const uitnodigingen = lijsten.flat().map((u) => ({
      id: u.id, agencyId: u.agencyId, bureau: namen.get(u.agencyId) ?? "", email: u.email, rol: u.rol, klanten: u.klanten, status: statusVan(u, nu),
      uitgenodigdDoor: u.uitgenodigdDoor, aangemaaktOp: u.aangemaaktOp, verlooptOp: u.verlooptOp,
    }));
    return Response.json({ beschikbaar: true, uitnodigingen });
  } catch (e) {
    console.error("[admin/uitnodigingen] lezen mislukt", e instanceof Error ? e.message : e);
    return Response.json({ error: RUSTIGE_FOUT }, { status: 500 });
  }
}

export async function DELETE(request: Request) {
  const auth = await requireCapability("user:manage");
  if (auth instanceof Response) return auth;
  const admin = getSupabaseAdmin();
  if (!admin) return Response.json({ error: RUSTIGE_FOUT }, { status: 500 });
  const body = (await request.json().catch(() => null)) as { id?: unknown } | null;
  try {
    const db = maakLidDb(admin);
    if (!(await db.beschikbaar())) return Response.json({ error: "Niet beschikbaar" }, { status: 404 });
    const mag = new Set(beheerBureaus(auth));
    const uit = await trekUitnodigingIn(db, body?.id, { id: auth.id, magBureau: (a) => mag.has(a) || magBureau(auth, a) });
    if ("error" in uit) return Response.json({ error: uit.error }, { status: uit.status });
    return Response.json({ ok: true });
  } catch (e) {
    console.error("[admin/uitnodigingen] intrekken mislukt", e instanceof Error ? e.message : e);
    return Response.json({ error: "Intrekken lukte nu niet." }, { status: 500 });
  }
}
