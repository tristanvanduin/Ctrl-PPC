// De datastand per klant, platformbreed: voor de meldingenbel en het blok "Datastand per klant" in Beheer
// (besluit eigenaar 10 december 2026: gebruikers zien geen syncstatus meer, de platformbeheerder wel).
//
// Alleen de platformbeheerder (vereisPlatform): dit zijn de klanten van ALLE bureaus, met hun foutregels.
// Alleen lezen, uit wat de syncs al schrijven (lib/sync/platform-datastand.ts). Sinds 17 december 2026 ook
// `aiBudget`: de laatste keer (ISO, afgelopen 24 uur) dat OpenRouter een aanroep weigerde op het AI-budget van
// het platform (lib/google-db/ai-budget-melding.ts), of null.

import { vereisPlatform } from "@/lib/auth/bureaugrens";
import { getSupabaseAdmin } from "@/lib/supabase-admin";
import { leesPlatformDatastand } from "@/lib/sync/platform-datastand";
import { leesAiBudgetStand } from "@/lib/google-db/ai-budget-melding";
import { rustigFoutAntwoord } from "@/lib/google-db/rustige-fout-server";

export async function GET() {
  const auth = await vereisPlatform();
  if (auth instanceof Response) return auth;

  const admin = getSupabaseAdmin();
  if (!admin) return Response.json({ error: "SUPABASE_SERVICE_ROLE_KEY ontbreekt server-side" }, { status: 500 });

  try {
    const [regels, aiBudget] = await Promise.all([leesPlatformDatastand(admin), leesAiBudgetStand(admin)]);
    return Response.json({ regels, problemen: regels.filter((r) => r.probleem).length, aiBudget });
  } catch (e) {
    return rustigFoutAntwoord("admin-datastand", e, 500, { isPlatform: true });
  }
}
