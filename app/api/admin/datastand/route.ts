// De datastand per klant, platformbreed: voor de meldingenbel en het blok "Datastand per klant" in Beheer
// (besluit eigenaar 10 december 2026: gebruikers zien geen syncstatus meer, de platformbeheerder wel).
//
// Alleen de platformbeheerder (vereisPlatform): dit zijn de klanten van ALLE bureaus, met hun foutregels.
// Alleen lezen, uit wat de syncs al schrijven (lib/sync/platform-datastand.ts).

import { vereisPlatform } from "@/lib/auth/bureaugrens";
import { getSupabaseAdmin } from "@/lib/supabase-admin";
import { leesPlatformDatastand } from "@/lib/sync/platform-datastand";

export async function GET() {
  const auth = await vereisPlatform();
  if (auth instanceof Response) return auth;

  const admin = getSupabaseAdmin();
  if (!admin) return Response.json({ error: "SUPABASE_SERVICE_ROLE_KEY ontbreekt server-side" }, { status: 500 });

  try {
    const regels = await leesPlatformDatastand(admin);
    return Response.json({ regels, problemen: regels.filter((r) => r.probleem).length });
  } catch (e) {
    return Response.json({ error: e instanceof Error ? e.message : "Onbekende fout" }, { status: 500 });
  }
}
