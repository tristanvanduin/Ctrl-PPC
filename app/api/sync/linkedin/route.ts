// =====================================================================
// Dunne HTTP-wrapper om draaiLinkedinSync in lib/sync/kanaal-runs.ts -- de orkestratie
// (BYO-credentials, token-refresh met rotatie-terugschrijving, entiteiten, analytics,
// invarianten, run-administratie) woont daar, zodat de nachtcron exact dezelfde code
// draait als deze knop. Zie de kop van kanaal-runs.ts voor status (LIVE-ONGETEST, gated
// op MDP-approval of een BYO-koppeling).
// =====================================================================

import { NextRequest } from "next/server";
import { vereisKlantToegangUitBody } from "@/lib/auth/server";
import { createClient } from "@supabase/supabase-js";
import { supabaseForClient } from "@/lib/demo/server-supabase";
import { draaiLinkedinSync } from "@/lib/sync/kanaal-runs";
import { rustigFoutAntwoord } from "@/lib/google-db/rustige-fout-server";

export const maxDuration = 300; // backfill kan lang duren

function getSupabase() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) return null;
  return createClient(url, key);
}

/**
 * POST /api/sync/linkedin — trigger een sync voor een client.
 * Body: { client_id: string, scope?: "backfill" | "daily" }
 *
 * GET /api/sync/linkedin?client_id=xxx — sync-status voor een client.
 */
export async function POST(request: NextRequest) {
  const supabase = getSupabase();
  if (!supabase) return Response.json({ error: "Supabase niet geconfigureerd" }, { status: 500 });

  let clientId: string;
  let scope: "backfill" | "daily";
  try {
    const body = await request.json();
    clientId = body.client_id;
    scope = body.scope === "backfill" ? "backfill" : "daily";
    if (!clientId) throw new Error("missing");
  } catch {
    return Response.json({ error: 'Verwacht: { client_id: string, scope?: "backfill" | "daily" }' }, { status: 400 });
  }

  // Toegang: het beurs-id zit in de body, dus de middleware kan de scope niet zien; dit is
  // het route-eigen slot dat samen met O1_AUTH_ENFORCED aangaat (zie vereisKlantToegangUitBody
  // in lib/auth/server.ts).
  const toegang = await vereisKlantToegangUitBody(request, "sync:run", clientId);
  if (toegang) return toegang;

  try {
    const uitkomst = await draaiLinkedinSync(supabase, clientId, scope);
    if (uitkomst.soort === "geen_koppeling") return Response.json({ error: uitkomst.melding }, { status: 404 });
    if (uitkomst.soort === "geen_credentials") return Response.json({ error: uitkomst.melding }, { status: 500 });
    // De melding van token_probleem kan ruwe tekst van het platform zijn ("Meta-preflight faalde: <Graph-tekst>"):
    // naar de log, niet naar het scherm.
    if (uitkomst.soort === "token_probleem") {
      return rustigFoutAntwoord("api/sync/linkedin (token)", uitkomst.melding, 502, { zin: "De koppeling met LinkedIn geeft nu geen toegang. Koppel opnieuw via Instellingen, of probeer het later opnieuw." });
    }
    const body = { ok: uitkomst.ok, client_id: clientId, scope, entities: uitkomst.entities, rows_upserted: uitkomst.rowsUpserted, credential_bron: uitkomst.bron };
    // `failed` bevat ruwe tekst van het platform en de database: naar de log; het antwoord telt alleen.
    if (!uitkomst.ok) {
      return rustigFoutAntwoord("api/sync/linkedin (deels mislukt)", uitkomst.failed.join("; "), 502, { extra: { ...body, mislukt: uitkomst.failed.length } });
    }
    return Response.json(body);
  } catch (err) {
    return rustigFoutAntwoord("api/sync/linkedin", err);
  }
}

export async function GET(request: NextRequest) {
  // De invoer eerst, dan de omgeving. Andersom kreeg een verzoek zonder client_id een 500
  // ("de server is stuk") terwijl het antwoord een 400 hoort te zijn ("je verzoek klopt niet"),
  // en kon de demo-check niet werken omdat de route al had afgehaakt.
  const clientId = request.nextUrl.searchParams.get("client_id");
  if (!clientId) return Response.json({ error: "client_id parameter vereist" }, { status: 400 });

  const supabase = supabaseForClient(clientId);
  if (!supabase) return Response.json({ error: "Supabase niet geconfigureerd" }, { status: 500 });

  const { data: runs } = await supabase
    .from("linkedin_sync_runs")
    .select("id, started_at, finished_at, scope, status, rows_upserted, error")
    .eq("client_id", clientId)
    .order("started_at", { ascending: false })
    .limit(5);

  const { data: conn } = await supabase
    .from("linkedin_connections")
    .select("status, last_sync_at, last_error")
    .eq("client_id", clientId)
    .maybeSingle();

  return Response.json({ connection: conn ?? { status: "missing" }, recentRuns: runs ?? [] });
}
