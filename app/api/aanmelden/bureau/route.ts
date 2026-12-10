// Het eigen bureau van een zelf aangemelde gebruiker inrichten (bureau, lidmaatschap, rol admin), na het
// bevestigen van zijn e-mailadres. De regels staan in lib/tenancy/aanmelden.ts; deze route leest alleen de
// sessie en geeft de uitkomst door. De middleware laat hem door met alleen een sessie
// (SESSIE_ZONDER_ROL_API in lib/auth/roles.ts): een nieuwe gebruiker heeft nog geen rol.
//
// Een database- of configuratiefout gaat niet als ruwe tekst naar de browser: de details staan in de log.

import { getSessieGebruiker } from "@/lib/auth/server";
import { getSupabaseAdmin } from "@/lib/supabase-admin";
import { leesMaxPerDag, maakAanmeldDb, richtBureauIn } from "@/lib/tenancy/aanmelden";
import { juridischePublicatie } from "@/lib/juridisch/documenten";
import { VOORWAARDEN } from "@/lib/juridisch/bedrijfsgegevens";
import { FOUNDATION_CAP } from "@/lib/marketing/foundation-cap";

export const dynamic = "force-dynamic";

const RUSTIGE_FOUT = "Je account kon nu niet worden ingericht. Probeer het over een paar minuten opnieuw.";

export async function POST() {
  const user = await getSessieGebruiker();
  if (!user) return Response.json({ error: "Niet ingelogd" }, { status: 401 });

  const admin = getSupabaseAdmin();
  if (!admin) {
    console.error("[aanmelden/bureau] SUPABASE_SERVICE_ROLE_KEY ontbreekt server-side");
    return Response.json({ error: RUSTIGE_FOUT }, { status: 503 });
  }

  const meta = (user.user_metadata ?? {}) as Record<string, unknown>;
  try {
    const uit = await richtBureauIn(maakAanmeldDb(admin), {
      userId: user.id,
      emailBevestigd: Boolean(user.email_confirmed_at),
      zelfAangemeld: meta.zelf_aangemeld === true,
      bureaunaam: meta.bureau_naam,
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
