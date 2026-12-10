// "Hoor je bij <bureau>? Vraag toegang aan." (besluit eigenaar 10 december 2026, punt 3). POST vraagt toegang aan
// bij het bureau dat de server zelf uit het bevestigde e-maildomein afleidt (bureauVoorDomein in
// lib/tenancy/lidmaatschap.ts): de body noemt geen bureau, dus een aanvrager kan niet bij een ander bureau
// aankloppen dan het zijne. DELETE trekt het eigen open verzoek in (dan kan hij alsnog een eigen bureau maken).
// Alleen een sessie nodig (SESSIE_ZONDER_ROL_API): de aanvrager heeft nog geen rol. Nooit automatisch lid: de
// beheerder van het bureau keurt goed of af (/api/admin/aansluitverzoeken).
//
// Zonder migratie 139 bestaat dit niet: 404.

import { getSessieGebruiker } from "@/lib/auth/server";
import { getSupabaseAdmin } from "@/lib/supabase-admin";
import { maakLidDb, vraagAansluitingAan } from "@/lib/tenancy/lidmaatschap";
import { VOORWAARDEN } from "@/lib/juridisch/bedrijfsgegevens";
import { isZelfAangemeld } from "@/lib/tenancy/aanmelden";

export const dynamic = "force-dynamic";

const RUSTIGE_FOUT = "Je verzoek kon nu niet worden verstuurd. Probeer het over een paar minuten opnieuw.";

async function context() {
  const user = await getSessieGebruiker();
  if (!user) return Response.json({ error: "Niet ingelogd" }, { status: 401 });
  const admin = getSupabaseAdmin();
  if (!admin) return Response.json({ error: RUSTIGE_FOUT }, { status: 503 });
  const db = maakLidDb(admin);
  if (!(await db.beschikbaar())) return Response.json({ error: "Niet beschikbaar" }, { status: 404 });
  return { user, db };
}

export async function POST() {
  try {
    const c = await context();
    if (c instanceof Response) return c;
    // Alleen een account uit "Account aanmaken" met de voorwaarden van nu, zoals de domeinvraag zelf
    // (beslisAanmelding stelt hem alleen dan). Een account dat via een (ingetrokken) uitnodiging ontstond, kan hier
    // niet aankloppen (review 10 december 2026). Herkomst via isZelfAangemeld (invited_at van Supabase, niet alleen
    // user_metadata: die zet de gebruiker zelf; tweede controle). De versie van de voorwaarden is wat hij verklaart.
    // Dit is geen slot op een lidmaatschap: dat komt alleen na goedkeuring door een beheerder van het bureau.
    const meta = (c.user.user_metadata ?? {}) as Record<string, unknown>;
    if (!isZelfAangemeld(c.user) || meta.voorwaarden_versie !== VOORWAARDEN.versie) {
      return Response.json({ error: "Toegang vragen kan alleen met een zelf aangemaakt account." }, { status: 403 });
    }
    // Wie al ergens lid is, hoort hier niet: hij is al binnen, en een uitnodiging is daar de weg.
    if ((await c.db.lidVan(c.user.id)).length > 0) return Response.json({ error: "Je bent al lid van een bureau." }, { status: 409 });
    const uit = await vraagAansluitingAan(c.db, { userId: c.user.id, email: c.user.email ?? null, emailBevestigd: Boolean(c.user.email_confirmed_at) });
    if ("error" in uit) return Response.json({ error: uit.error }, { status: uit.status });
    return Response.json({ ok: true, bureau: uit.bureau });
  } catch (e) {
    console.error("[aanmelden/aansluiten] mislukt", e instanceof Error ? e.message : e);
    return Response.json({ error: RUSTIGE_FOUT }, { status: 500 });
  }
}

export async function DELETE() {
  try {
    const c = await context();
    if (c instanceof Response) return c;
    const open = await c.db.openVerzoekVan(c.user.id);
    if (open) await c.db.besluitVerzoek(open.id, "ingetrokken", c.user.id, null, new Date().toISOString());
    return Response.json({ ok: true });
  } catch (e) {
    console.error("[aanmelden/aansluiten] intrekken mislukt", e instanceof Error ? e.message : e);
    return Response.json({ error: RUSTIGE_FOUT }, { status: 500 });
  }
}
