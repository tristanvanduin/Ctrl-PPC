// De uitnodigingen van de ingelogde gebruiker (besluit eigenaar 10 december 2026, punt 1).
//   GET   de open (geldige) uitnodigingen voor zijn BEVESTIGDE e-mailadres: bureau, rol, wie uitnodigde (adres),
//         geldig tot. Met de kop x-uitnodiging-token (het token uit de link, niet in de query van deze aanroep)
//         ook welke daarvan bij die link hoort (metToken), zodat het scherm bureau en uitnodiger ook bij de link toont.
//   POST  { token } (uit de link /auth/uitnodiging?t=...) of { id } (uit de lijst): accepteren. Wordt lid van
//         dat bureau met de rol van de uitnodiging. Het actieve bureau verandert NIET (geen cookie; tweede controle
//         10 december 2026): wie al ergens werkt, blijft daar en wisselt zelf bovenin. Wie nog geen bureau had,
//         komt er vanzelf in (bepaalScope kiest het enige eigen bureau).
// De regels (eenmalig, 7 dagen, ingetrokken, alleen het uitgenodigde adres, een bureau dat nog niet is vrijgegeven
// alleen voor nieuwe accounts) staan in lib/tenancy/lidmaatschap.ts. Alleen een sessie nodig (SESSIE_ZONDER_ROL_API):
// een nieuw account heeft nog geen rol. Zonder migratie 139: GET geeft een lege lijst, POST een 404.

import { getSessieGebruiker } from "@/lib/auth/server";
import { getSupabaseAdmin } from "@/lib/supabase-admin";
import { ROL_LABEL } from "@/lib/auth/roles";
import { accepteerUitnodiging, hashToken, leesToken, maakLidDb, openUitnodigingenVoor } from "@/lib/tenancy/lidmaatschap";
import { isZelfAangemeld } from "@/lib/tenancy/aanmelden";

export const dynamic = "force-dynamic";

const RUSTIGE_FOUT = "Dat lukte nu niet. Probeer het over een paar minuten opnieuw.";

export async function GET(request: Request) {
  const user = await getSessieGebruiker();
  if (!user) return Response.json({ error: "Niet ingelogd" }, { status: 401 });
  const admin = getSupabaseAdmin();
  if (!admin) return Response.json({ uitnodigingen: [] });
  try {
    const db = maakLidDb(admin);
    if (!(await db.beschikbaar())) return Response.json({ uitnodigingen: [] });
    const open = await openUitnodigingenVoor(db, {
      email: user.email ?? null, emailBevestigd: Boolean(user.email_confirmed_at), accountSinds: user.created_at ?? null,
    });
    const uitnodigingen = await Promise.all(open.map(async (u) => ({
      id: u.id,
      bureau: (await db.bureauNaam(u.agencyId)) ?? "",
      rol: ROL_LABEL[u.rol],
      // Wie uitnodigde (tweede controle): een bureaunaam kiest iedereen zelf, het adres van de uitnodiger niet.
      uitgenodigdDoor: u.uitgenodigdDoor ? await db.emailVan(u.uitgenodigdDoor) : null,
      verlooptOp: u.verlooptOp,
    })));
    // Alleen een uitnodiging uit de lijst hierboven (eigen adres, open, aan te nemen): het token zegt verder niets.
    const token = leesToken(request.headers.get("x-uitnodiging-token"));
    const bijToken = token ? await db.uitnodigingOpHash(hashToken(token)) : null;
    const metToken = bijToken ? (uitnodigingen.find((u) => u.id === bijToken.id)?.id ?? null) : null;
    // Een vers, zelf aangemaakt account (nog geen bureau) mag ook kiezen voor een eigen bureau in plaats van de
    // uitnodiging: hij kent dat bureau misschien niet (review 10 december 2026). Dan stelt /auth/welkom de naamvraag.
    const magEigenBureau = isZelfAangemeld(user) && (await db.lidVan(user.id)).length === 0;
    return Response.json({ uitnodigingen, metToken, magEigenBureau });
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
    const uit = await accepteerUitnodiging(db, {
      userId: user.id, email: user.email ?? null, emailBevestigd: Boolean(user.email_confirmed_at), accountSinds: user.created_at ?? null,
    }, sleutel);
    if ("error" in uit) return Response.json({ error: uit.error }, { status: uit.status });
    return Response.json({ ok: true, bureau: uit.bureau, rol: ROL_LABEL[uit.rol], andereBureaus: uit.andereBureaus });
  } catch (e) {
    console.error("[uitnodiging] accepteren mislukt", e instanceof Error ? e.message : e);
    return Response.json({ error: RUSTIGE_FOUT }, { status: 500 });
  }
}
