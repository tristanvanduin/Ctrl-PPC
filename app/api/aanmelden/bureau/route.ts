// Na het bevestigen of inloggen: wat een account zonder bureau nu nodig heeft. De beslissing staat in
// lib/tenancy/aansluiten.ts (beslisAanmelding): een open uitnodiging aannemen (geen eigen bureau), de vraag
// "Hoor je bij <bureau>?" bij een bureau op hetzelfde e-maildomein, de vraag "Hoe heet je bureau?", of het eigen
// bureau inrichten (lib/tenancy/aanmelden.ts, richtBureauIn). Deze route leest alleen de sessie en de body
// ({ bureaunaam?, nieuwBureau? }), onthoudt nieuwBureau in app_metadata, en geeft de uitkomst door. De middleware laat hem door met alleen een sessie
// (SESSIE_ZONDER_ROL_API in lib/auth/roles.ts): een nieuwe gebruiker heeft nog geen rol.
//
// Een database- of configuratiefout gaat niet als ruwe tekst naar de browser: de details staan in de log.

import { getSessieGebruiker } from "@/lib/auth/server";
import { getSupabaseAdmin } from "@/lib/supabase-admin";
import { isZelfAangemeld, leesMaxPerDag, maakAanmeldDb } from "@/lib/tenancy/aanmelden";
import { beslisAanmelding } from "@/lib/tenancy/aansluiten";
import { maakLidDb } from "@/lib/tenancy/lidmaatschap";
import { juridischePublicatie } from "@/lib/juridisch/documenten";
import { VOORWAARDEN } from "@/lib/juridisch/bedrijfsgegevens";
import { FOUNDATION_CAP } from "@/lib/marketing/foundation-cap";

export const dynamic = "force-dynamic";

const RUSTIGE_FOUT = "Je account kon nu niet worden ingericht. Probeer het over een paar minuten opnieuw.";

export async function POST(request: Request) {
  const user = await getSessieGebruiker();
  if (!user) return Response.json({ error: "Niet ingelogd" }, { status: 401 });

  const admin = getSupabaseAdmin();
  if (!admin) {
    console.error("[aanmelden/bureau] SUPABASE_SERVICE_ROLE_KEY ontbreekt server-side");
    return Response.json({ error: RUSTIGE_FOUT }, { status: 503 });
  }

  const body = (await request.json().catch(() => null)) as { bureaunaam?: unknown; nieuwBureau?: unknown } | null;
  const meta = (user.user_metadata ?? {}) as Record<string, unknown>;
  const appMeta = (user.app_metadata ?? {}) as Record<string, unknown>;
  // "Nee, nieuw bureau" of "Eigen bureau maken" ONTHOUDEN (review 10 december 2026): alleen in de body, en wie het
  // naamscherm verliet, kreeg bij de volgende login de domeinvraag opnieuw. In app_metadata (alleen de service-rol
  // schrijft daar; de gebruiker zelf kan het niet zetten of wissen). Het slaat alleen vragen over: geen recht.
  const nieuwBureau = body?.nieuwBureau === true || appMeta.nieuw_bureau_gekozen === true;
  if (body?.nieuwBureau === true && appMeta.nieuw_bureau_gekozen !== true) {
    const { error: metaFout } = await admin.auth.admin.updateUserById(user.id, { app_metadata: { ...appMeta, nieuw_bureau_gekozen: true } });
    if (metaFout) console.error("[aanmelden/bureau] keuze onthouden mislukt", metaFout.message);
  }
  try {
    const uit = await beslisAanmelding(maakAanmeldDb(admin), maakLidDb(admin), {
      userId: user.id,
      email: user.email ?? null,
      emailBevestigd: Boolean(user.email_confirmed_at),
      zelfAangemeld: isZelfAangemeld(user),
      accountSinds: user.created_at ?? null,
      metaBureaunaam: meta.bureau_naam,
      bureaunaam: body?.bureaunaam,
      nieuwBureau,
      voorwaardenVersie: meta.voorwaarden_versie,
      aanvaardOp: meta.voorwaarden_aanvaard_op,
    }, {
      aanmeldenOpen: juridischePublicatie().voorwaarden,
      voorwaardenVersie: VOORWAARDEN.versie,
      maxPerDag: leesMaxPerDag(process.env.AANMELDINGEN_PER_DAG),
      foundationCap: FOUNDATION_CAP,
    });
    if ("error" in uit) return Response.json({ error: uit.error }, { status: uit.status });
    return Response.json(uit);
  } catch (e) {
    console.error("[aanmelden/bureau] inrichten mislukt", e instanceof Error ? e.message : e);
    return Response.json({ error: RUSTIGE_FOUT }, { status: 500 });
  }
}
