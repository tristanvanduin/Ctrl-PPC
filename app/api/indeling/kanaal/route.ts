import { getSupabaseAdmin } from "@/lib/supabase-admin";
import { canAccessClient } from "@/lib/auth/roles";
import { requireUser } from "@/lib/auth/server";
import { authAfgedwongen } from "@/lib/auth/afdwingen";
import { verwerkKanaalAanvraag } from "@/lib/indeling/kanaal-aanvraag";

/**
 * De indeling van een kanaaltabblad opslaan (dashboard-indelingen fase 7; de editor op het tabblad
 * Overzicht met een kanaal gekozen). Lezen gaat met GET /api/indeling/sjabloon (`kanalen`).
 *
 *   POST { clientId, kanaal, blokken }                 een eigen indeling voor dit kanaal (Growth+)
 *   POST { clientId, kanaal, volgen: true }             "Terug naar standaard": geen kanaalkeuze meer
 *   POST { clientId, kanaal, blokken, doel: "bureau", proef?, ookEigen? }
 *                                                       de bureaustandaard van het bureau van de klant
 *                                                       voor dit kanaal (alleen admin, Growth+); met
 *                                                       `proef: true` alleen de telling
 *   POST { clientId, kanaal, doel: "bureau", volgen: true }
 *                                                       het bureau terug naar de productstandaard van
 *                                                       dit kanaal (alleen admin, geen pakket nodig)
 *
 * TOEGANG. De poortwachter eist voor een POST zonder eigen regel settings:write. De route schrijft met
 * de service-rol en toetst dus zelf: de scope (hieronder, letterlijk), en in lib/indeling/kanaal-aanvraag.ts
 * het recht, de bureaugrens en het pakket. Staat de controle uit (O1_AUTH_ENFORCED=false buiten Vercel),
 * dan alleen het pakket.
 *
 * MIGRATIE 122 (gedraaid op 8 december 2026): zonder de verruimde check op `tab` een 409 met de reden, en niets
 * geschreven. Zie scripts/migrations/122_dashboard_indelingen_kanaaltabs.sql.
 */
export async function POST(request: Request) {
  const body = (await request.json().catch(() => null)) as { clientId?: unknown } | null;
  const db = getSupabaseAdmin();
  const user = authAfgedwongen() ? await requireUser() : null;
  if (user instanceof Response) return user;
  // De scope, letterlijk hier zodat lib/__klanttoegang_routes_test.ts hem ziet.
  if (user && typeof body?.clientId === "string" && !canAccessClient(user.scope, body.clientId.trim())) {
    return Response.json({ error: "Onvoldoende rechten" }, { status: 403 });
  }
  if (!db) return Response.json({ error: "Opslag niet ingericht (SUPABASE_SERVICE_ROLE_KEY ontbreekt)" }, { status: 503 });
  const { status, body: uit } = await verwerkKanaalAanvraag(db, user, body);
  return Response.json(uit, { status });
}
