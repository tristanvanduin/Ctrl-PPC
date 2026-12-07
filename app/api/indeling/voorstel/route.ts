import { getSupabaseAdmin } from "@/lib/supabase-admin";
import { canAccessClient } from "@/lib/auth/roles";
import { requireUser, vereisKlantToegangUitBody } from "@/lib/auth/server";
import { authAfgedwongen } from "@/lib/auth/afdwingen";
import { getOpenRouterKey } from "@/lib/analysis/helpers";
import { behandelAiVoorstel, voorafToetsen } from "@/lib/indeling/ai-voorstel-server";

/**
 * "Stel een indeling voor" (dashboard-indelingen fase 8): het beslisniveau kiest een sjabloon voor
 * deze klant, en met INDELING_AI_BLOKKEN=aan het lichte niveau ook de blokken. Het antwoord is een
 * VOORSTEL dat de editor als concept toont; deze route SCHRIJFT NOOIT EEN INDELING (dat doet alleen
 * Opslaan, via de sjabloonroute). Wat en waarom: de kop van lib/indeling/ai-voorstel.ts.
 *
 *   POST { clientId, weergave?: "oud" | "nieuw" }
 *
 * STAAT UIT. Zonder INDELING_AI=aan: 403 met code "ai_uit", vóór elke database- of modelaanroep. Ook
 * met de vlag alleen demo-klanten (403 "alleen_demo"): een tweede grens in code.
 *
 * De toetsen, verkort (de volledige tabel staat in lib/indeling/ai-voorstel-server.ts):
 *   1-5  body, vlag en demo-grens (voorafToetsen), zonder sessie of database
 *   6    recht settings:write en scope (vereisKlantToegangUitBody, zoals de poortwachter)
 *   7    alleen een PERSOON: met afdwinging requireUser, ook als 6 het CRON_SECRET doorliet
 *   8-18 service-rol, bureau, bureaugrens, pakket Growth+, sleutel, kenmerken, maandplafond en het
 *        dagplafond van 20 per bureau (FAIL CLOSED: zonder migratie 121 een 503 en geen modelaanroep)
 *   19   het voorstel (200)
 */
export const maxDuration = 60;

export async function POST(request: Request) {
  const body: unknown = await request.json().catch(() => null);
  const vooraf = voorafToetsen(body, process.env);
  if (!vooraf.ok) return Response.json(vooraf.uitkomst.body, { status: vooraf.uitkomst.status });
  const clientId = vooraf.clientId;
  const geweigerd = await vereisKlantToegangUitBody(request, "settings:write", clientId);
  if (geweigerd) return geweigerd;
  const afgedwongen = authAfgedwongen();
  const user = afgedwongen ? await requireUser() : null;
  if (user instanceof Response) return user;
  // Tweede slot, letterlijk hier zodat lib/__klanttoegang_routes_test.ts hem ziet.
  if (user && !canAccessClient(user.scope, clientId)) return Response.json({ error: "Onvoldoende rechten" }, { status: 403 });
  const r = await behandelAiVoorstel(body, {
    env: process.env, afgedwongen, gebruiker: user, db: getSupabaseAdmin(), apiKey: getOpenRouterKey(), nu: new Date(),
  });
  return Response.json(r.body, { status: r.status });
}
