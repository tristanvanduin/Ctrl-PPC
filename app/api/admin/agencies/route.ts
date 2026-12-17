// De bureaulijst voor de bureau-kiezer in gebruikersbeheer (app/(app)/admin/page.tsx). Losse,
// kleine route in plaats van /api/admin/whitelabel hergebruiken: die retourneert toevallig ook
// id+name, maar gaat over een heel ander besluit (mag dit bureau een eigen huisstijl tonen), en
// dat moet niet de plek worden waar "welke bureaus bestaan er" vandaan komt.
//
// Alleen de EIGEN bureaus, behalve voor de platformbeheerder (punt A2). Gefilterd en niet
// geweigerd: de kiezer moet voor een bureau-admin blijven werken, alleen zonder de namen van
// andere bureaus, die hij toch niet mag kiezen (de users-route weigert ze met magBureau).

import { requireCapability } from "@/lib/auth/server";
import { eigenBureaus } from "@/lib/auth/bureaugrens";
import { getSupabaseAdmin } from "@/lib/supabase-admin";
import { rustigFoutAntwoord } from "@/lib/google-db/rustige-fout-server";

export async function GET() {
  const auth = await requireCapability("user:manage");
  if (auth instanceof Response) return auth;

  const admin = getSupabaseAdmin();
  if (!admin) return Response.json({ error: "SUPABASE_SERVICE_ROLE_KEY ontbreekt server-side" }, { status: 500 });

  const { data, error } = await admin.from("agencies").select("id, name").order("name");
  if (error) return rustigFoutAntwoord("api/admin/agencies", error);
  return Response.json({ agencies: eigenBureaus(auth, data ?? []) });
}
