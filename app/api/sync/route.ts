import { NextRequest } from "next/server";
import { requireClientAccess } from "@/lib/auth/server";
import { vereisSyncRecht } from "@/lib/sync/sync-recht";
import { createClient } from "@supabase/supabase-js";
import { syncClient } from "@/lib/sync/orchestrator";
import type { GoogleAdsCredentials } from "@/lib/api/google-ads";
import { supabaseForClient } from "@/lib/demo/server-supabase";
import { klantVanId } from "@/lib/tenancy/klanten";
import { googleToegangAntwoord, googleToegangVoorBureau } from "@/lib/tenancy/credentials";
import { checkDataFreshness } from "@/lib/sync/freshness";
import { datastandVoorKlant, laagstandVoorKlant, type Datastand } from "@/lib/sync/datastand";
import { verwerkGoogleToegang } from "@/lib/sync/toegangsfout";
import { syncAntwoordStatus } from "@/lib/sync/sync-knop";
import { lopendeSync } from "@/lib/sync/eerste-sync";
import { dagquotumOp, quotumMelding } from "@/lib/sync/quotum";
import { rustigFoutAntwoord } from "@/lib/google-db/rustige-fout-server";
import { korteTechnischeRegel, rustigeZin, RUSTIGE_MELDING } from "@/lib/google-db/rustige-fout";

export const maxDuration = 120; // 2 minutes for full sync

/**
 * POST /api/sync — trigger a manual sync for a single client.
 * Body: { client_id: string, alles?: boolean } (alles: ook de wekelijkse laag en de afgesloten maanden)
 *
 * GET /api/sync?client_id=xxx — get sync status for a client.
 */

function getSupabase() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) return null;
  return createClient(url, key);
}


export async function POST(request: NextRequest) {
  const supabase = getSupabase();
  if (!supabase) return Response.json({ error: "Supabase niet geconfigureerd" }, { status: 500 });

  let clientId: string;
  // { alles: true }: ook wat de wekelijkse laag en de maandlaag zouden overslaan (lib/sync/wekelijkse-laag.ts). Zonder:
  // een gewone sync, die wijzigingen sinds de laatste volledige ophaal via change_status toch meeneemt.
  let alles = false;
  try {
    const body = await request.json();
    clientId = body.client_id;
    alles = body.alles === true;
    if (!clientId) throw new Error("missing");
  } catch {
    return Response.json({ error: "Verwacht: { client_id: string, alles?: boolean }" }, { status: 400 });
  }

  // Toegang: het beurs-id zit in de body, dus de middleware kan de scope niet zien; dit is het
  // route-eigen slot. Sinds 10 december 2026 alleen een platformbeheerder (besluit eigenaar: "ik wil
  // niet dat gebruikers zelf kunnen syncen"), en altijd afgedwongen, ook lokaal zonder login
  // (lib/sync/sync-recht.ts). Het CRON_SECRET blijft een doorgang.
  const toegang = await vereisSyncRecht(request, () => requireClientAccess("sync:run", clientId));
  if (toegang) return toegang;

  // Het customer-id uit accounts, niet uit het globale app_settings-blob. Zie de kop van
  // lib/tenancy/klanten.ts: dat blob kent geen bureau, dus elke vraag erover was platformbreed.
  const klant = await klantVanId(supabase, clientId);
  if (!klant) {
    return Response.json({ error: `Client "${clientId}" is niet bekend` }, { status: 404 });
  }
  if (!klant.externId) {
    return Response.json({ error: `Client "${clientId}" heeft geen Google Ads koppeling` }, { status: 404 });
  }

  // De credentials van het BUREAU van deze klant (lib/tenancy/credentials.ts). Geen terugval op de
  // omgeving meer: zonder bruikbare koppeling (geen, ingetrokken, kapot) zegt de knop wat de mens
  // moet doen (409, "koppel opnieuw" waar dat helpt), en alleen een ontbrekende OAuth-client is 500.
  const google = await googleToegangVoorBureau(supabase, klant.agencyId);
  if (!google.ok) return googleToegangAntwoord(google);

  // Loopt er al een sync voor deze klant (de automatische eerste sync, lib/sync/eerste-sync.ts, of een
  // eerdere klik), dan geen tweede ernaast: dat is dubbel werk tegen dezelfde Google-quota. Zo hoeft de
  // knop niet blijvend uit te staan zolang de eerste sync loopt (review 8 december 2026).
  const loopt = await lopendeSync(supabase, clientId, Date.now());
  if (loopt) {
    return Response.json({ error: `Er loopt al een synchronisatie voor deze klant (gestart ${loopt.slice(11, 16)} UTC). De cijfers verschijnen als die klaar is.` }, { status: 409 });
  }
  const cred = { credentials: google.credentials, bron: "bureau" as const };

  try {
    const result = await syncClient({
      supabase,
      credentials: cred.credentials,
      clientId,
      customerId: klant.externId,
      syncType: "manual",
      triggeredBy: "api",
      volledig: alles,
    });

    // Een bewezen dood bureautoken zet de bureaukoppeling op 'verlopen' (lib/sync/toegangsfout.ts).
    await verwerkGoogleToegang(supabase, { toegangsfout: result.toegangsfout, bron: cred.bron, agencyId: klant.agencyId, melding: result.errorSummary ?? "" });

    // Een mislukte sync is geen 200 (kettingtest): de knop werd anders groen "Gesynchroniseerd".
    // De body blijft het SyncResult, met `error` voor de knop. Het dagquotum van Google (lib/sync/quotum.ts)
    // is geen kapotte koppeling: dan 429 en "quotum op, probeer het na ~09:00"; bij partial blijft het 200
    // met dezelfde zin als `quotumMelding` erbij.
    const quotumTekst = result.quotum ? quotumMelding(result.quotum) : null;
    return Response.json(
      result.status === "failed" ? { ...result, error: quotumTekst ?? korteTechnischeRegel(result.errorSummary ?? "Sync mislukt") } : { ...result, quotumMelding: quotumTekst },
      { status: syncAntwoordStatus(result) },
    );
  } catch (err) {
    // Alleen de platformbeheerder of de cron komt hier (vereisSyncRecht): de korte regel, nooit de ruwe tekst.
    const melding = err instanceof Error ? err.message : "Sync mislukt";
    const quotum = dagquotumOp(melding);
    if (quotum) return Response.json({ error: quotumMelding(quotum) }, { status: 429 });
    return rustigFoutAntwoord("api/sync", err);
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

  // Get sync status
  const { data: status } = await supabase
    .from("client_sync_status")
    .select("*")
    .eq("client_id", clientId)
    .maybeSingle();

  // Get recent runs
  const { data: runs } = await supabase
    .from("sync_runs")
    .select("id, sync_type, status, started_at, finished_at, datasets_succeeded, datasets_failed, total_rows_written, error_summary")
    .eq("client_id", clientId)
    .order("started_at", { ascending: false })
    .limit(5);

  // freshness_status op client_sync_status wordt eenmalig geschreven aan het eind van een
  // sync-run (lib/sync/orchestrator.ts) en blijft daarna "fresh" staan, ook maanden nadat de
  // sync is opgehouden te draaien -- de kolom zegt "de laatste run die draaide, slaagde", niet
  // "de data is nu actueel". checkDataFreshness() herrekent dat live uit last_sync_at, precies
  // zoals SyncStatusBadge dat client-side ook al doet; deze route deed dat niet en gaf de rauwe
  // kolom door aan wie hem ook maar aanroept. Zie docs/MASTERPLAN.md sectie 2.1.
  const freshness = await checkDataFreshness(supabase, clientId);
  // De stand uit de data zelf (tot welke maand er rijen staan), zie lib/sync/datastand.ts. Faalt
  // die bron, dan zegt het antwoord dat in plaats van de stand weg te laten.
  let datastand: Datastand | null = null;
  let datastandFout: string | null = null;
  try {
    datastand = await datastandVoorKlant(supabase, clientId);
  } catch (e) {
    console.error(`[sync GET] datastand ${clientId}: ${e instanceof Error ? e.message : String(e)}`);
    datastandFout = rustigeZin(e, RUSTIGE_MELDING);
  }

  // Per bron van de wekelijkse laag en de maandlaag: wanneer laatst volledig opgehaald (lib/sync/wekelijkse-laag.ts).
  const laagstand = await laagstandVoorKlant(supabase, clientId);

  return Response.json({
    syncStatus: status
      ? { ...status, freshness_status: freshness.freshnessStatus }
      : { client_id: clientId, freshness_status: freshness.freshnessStatus, last_sync_at: null },
    recentRuns: runs ?? [],
    datastand,
    datastandFout,
    bronStanden: laagstand.bronnen,
    bronStandenFout: laagstand.fout ? (console.error(`[sync GET] laagstand ${clientId}: ${laagstand.fout}`), RUSTIGE_MELDING) : null,
  });
}
