// De uitnodigingen van de ingelogde gebruiker (besluit eigenaar 10 december 2026, punt 1).
//   GET   de open (geldige) uitnodigingen voor zijn BEVESTIGDE e-mailadres: bureau, rol, geldig tot.
//   POST  { token } (uit de link /auth/uitnodiging?t=...) of { id } (uit de lijst): accepteren. Wordt lid van
//         dat bureau met de rol van de uitnodiging, en dat bureau wordt het actieve.
// De regels (eenmalig, 7 dagen, ingetrokken, alleen het uitgenodigde adres) staan in lib/tenancy/lidmaatschap.ts.
// Alleen een sessie nodig (SESSIE_ZONDER_ROL_API): een nieuw account heeft nog geen rol. Zonder migratie 139: GET
// geeft een lege lijst, POST een 404.

import { getSessieGebruiker } from "@/lib/auth/server";
import { getSupabaseAdmin } from "@/lib/supabase-admin";
import { ROL_LABEL } from "@/lib/auth/roles";
import { accepteerUitnodiging, maakLidDb, openUitnodigingenVoor } from "@/lib/tenancy/lidmaatschap";
import { actiefBureauCookieOpties } from "@/lib/tenancy/actief-bureau";

export const dynamic = "force-dynamic";

const RUSTIGE_FOUT = "Dat lukte nu niet. Probeer het over een paar minuten opnieuw.";

export async function GET() {
  const user = await getSessieGebruiker();
  if (!user) return Response.json({ error: "Niet ingelogd" }, { status: 401 });
  const admin = getSupabaseAdmin();
  if (!admin) return Response.json({ uitnodigingen: [] });
  try {
    const db = maakLidDb(admin);
    if (!(await db.beschikbaar())) return Response.json({ uitnodigingen: [] });
    const open = await openUitnodigingenVoor(db, { email: user.email ?? null, emailBevestigd: Boolean(user.email_confirmed_at) });
    const uitnodigingen = await Promise.all(open.map(async (u) => ({
      id: u.id, bureau: (await db.bureauNaam(u.agencyId)) ?? "", rol: ROL_LABEL[u.rol], verlooptOp: u.verlooptOp,
    })));
    // Een vers, zelf aangemaakt account (nog geen bureau) mag ook kiezen voor een eigen bureau in plaats van de
    // uitnodiging: hij kent dat bureau misschien niet (review 10 december 2026). Dan stelt /auth/welkom de naamvraag.
    const meta = (user.user_metadata ?? {}) as Record<string, unknown>;
    const magEigenBureau = meta.zelf_aangemeld === true && (await db.lidVan(user.id)).length === 0;
    return Response.json({ uitnodigingen, magEigenBureau });
  } catch (e) {
    console.error("[uitnodiging] lezen mislukt", e instanceof Error ? e.message : e);
    return Response.json({ error: RUSTIGE_FOUT }, { status: 500 });
  }
}

export async function POST(request: Request) {
  const user = await getSessieGebruiker();
  if (!user) return Response.json({ error: "Niet ingelogd" }, { status: 401 });
  const admin = getSupabaseAdmin();
  if (!admin) return Response.json({ error: RUSTIGE_FOUT }, { status: 503 });
  const body = (await request.json().catch(() => null)) as { token?: unknown; id?: unknown } | null;
  try {
    const db = maakLidDb(admin);
    if (!(await db.beschikbaar())) return Response.json({ error: "Niet beschikbaar" }, { status: 404 });
    const sleutel = body && "token" in body ? { token: body.token } : { id: body?.id };
    const uit = await accepteerUitnodiging(db, { userId: user.id, email: user.email ?? null, emailBevestigd: Boolean(user.email_confirmed_at) }, sleutel);
    if ("error" in uit) return Response.json({ error: uit.error }, { status: uit.status });
    const res = Response.json({ ok: true, bureau: uit.bureau, rol: ROL_LABEL[uit.rol] });
    // Het nieuwe bureau wordt het actieve: wie net accepteerde, wil daar zijn.
    res.headers.append("Set-Cookie", actiefBureauCookieOpties(uit.agencyId));
    return res;
  } catch (e) {
    console.error("[uitnodiging] accepteren mislukt", e instanceof Error ? e.message : e);
    return Response.json({ error: RUSTIGE_FOUT }, { status: 500 });
  }
}
