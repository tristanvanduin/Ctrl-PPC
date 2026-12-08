// GET /api/klanten: de klanten die de ingelogde gebruiker ziet, voor de navigatie (zijbalk,
// klantkiezers, Klanten, Portfolio, Vandaag). Eén bron: `accounts`, per bureau.
//
// WAAROM DEZE ROUTE BESTAAT. De browser las zijn lijst uit app_settings.api_clients: één JSON-rij met
// alle klanten van het platform, zonder bureau. Een bureau dat zijn Google-accounts via Instellingen
// toevoegde, zag ze nergens, en elke login las de lijst van het platform. De regel wie wat ziet staat in
// klantenlijstVoor (lib/tenancy/klanten.ts) en herhaalt de RLS van migratie 118: platform alles,
// anders eigen bureau(s) en daarbinnen de scope; toets-* nooit.
//
// WAAROM DE SERVICE-ROLE. Dezelfde reden als /api/data: de browser leest niet zelf met de sessie, en de
// demo-modus vervangt de browser-supabase door een mock die `accounts` niet kent. De regel staat in één
// geteste functie; de RLS van 118 blijft het tweede slot voor wie de tabel rechtstreeks leest. De
// gebruiker komt ALLEEN uit de sessie (requireCapability): deze route leest geen querystring en geen
// body, zodat niemand een ander bureau kan opvragen (lib/__klantenlijst_een_bron_test.ts, T-R7).
//
// EEN FOUT IS NOOIT EEN LEGE LIJST. Leeg leest als "dit bureau heeft geen klanten"; een fout is een 500
// zonder databasetekst, met de echte fout in de serverlog.
//
// Lokaal zonder login (O1_AUTH_ENFORCED=false, de browserpoorten draaien zo): 200 met een lege lijst
// en `sessie: false`, geen 401, zodat de rookproef geen consolefout ziet. Met een sessie wordt dan
// getAuthUser twee keer gelezen (hier en in requireCapability); dat is alleen lokaal en bewust
// geaccepteerd, zodat het slot hieronder het gewone, herkenbare slot blijft.

import { getAuthUser, requireCapability } from "@/lib/auth/server";
import { authAfgedwongen } from "@/lib/auth/afdwingen";
import { getSupabaseAdmin } from "@/lib/supabase-admin";
import { klantenlijstVoor } from "@/lib/tenancy/klanten";

const GEEN_CACHE = { "Cache-Control": "no-store" };

export async function GET() {
  if (!authAfgedwongen()) {
    const u = await getAuthUser();
    if (!u) return Response.json({ sessie: false, isPlatform: false, zichtbareIds: null, zonderBureau: false, klanten: [] }, { headers: GEEN_CACHE });
  }

  const user = await requireCapability("client:read");
  if (user instanceof Response) return user;

  const db = getSupabaseAdmin();
  if (!db) return Response.json({ error: "SUPABASE_SERVICE_ROLE_KEY ontbreekt server-side" }, { status: 503, headers: GEEN_CACHE });

  const uit = await klantenlijstVoor(db, user);
  if (!uit.ok) {
    console.error("[api/klanten] klantenlijst niet te lezen:", uit.fout);
    return Response.json({ error: "Klantenlijst niet te lezen" }, { status: 500, headers: GEEN_CACHE });
  }
  return Response.json(
    {
      sessie: true,
      isPlatform: user.isPlatform,
      zichtbareIds: uit.zichtbareIds,
      // Lid van geen bureau: de lijst is leeg, ook met user_clients (zie klantenlijstVoor). Het scherm
      // zegt dat apart, want de middleware laat zo iemand zijn user_clients wel openen.
      zonderBureau: !user.isPlatform && user.agencyIds.length === 0,
      klanten: uit.klanten,
    },
    { headers: GEEN_CACHE },
  );
}
