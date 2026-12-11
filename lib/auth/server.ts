// =====================================================================
// Server-side guards voor route-handlers. LIVE-ONGETEST: sessie-cookies en de rol-lookup
// zijn pas tegen een echte Supabase-omgeving te verifieren. De centrale enforcement zit in
// middleware.ts (achter authAfgedwongen() uit ./afdwingen); deze helpers zijn voor fijnmazige checks
// binnen routes — met name de scope-check, want het beurs-id staat vaak in de body en die
// kan de middleware niet lezen zonder de stream op te eten.
// =====================================================================

import { cookies } from "next/headers";
import { createServerClient } from "@supabase/ssr";
import type { User } from "@supabase/supabase-js";
import {
  can, canAccessClient, capabilitiesOf,
  type Capability, type ClientScope, type Role,
} from "./roles";
import { ACTIEF_BUREAU_COOKIE, bepaalScope } from "./scope";
import { authAfgedwongen } from "./afdwingen";
import { aiWeigering } from "@/lib/tenancy/ai-vrijgave";
import { isDemoClientId } from "@/lib/demo/demo-mode";
import { DEMO_ZONDER_SESSIE } from "@/lib/sop-start";

export interface AuthUser {
  id: string;
  email: string | null;
  role: Role | null;
  scope: ClientScope;
  capabilities: readonly Capability[];
  /**
   * De bureaus waarin deze gebruiker nu werkt: voor wie geen platformbeheerder is precies het actieve bureau
   * (of geen), voor de platformbeheerder het actieve voorop en dan de rest. Zie lib/auth/scope.ts.
   */
  agencyIds: string[];
  /** Alle lidmaatschappen met de rol per bureau, voor de bureauwissel. */
  lidmaatschappen: { agencyId: string; rol: Role | null }[];
  /** Staat in platform_beheerders? Het enige recht dat de bureaugrens opheft (migratie 057). */
  isPlatform: boolean;
}

// Leest de ingelogde gebruiker plus rol en beurs-scope uit de sessie-cookies. Null zonder
// sessie of zonder Supabase-configuratie. Beide reads werken onder RLS via de
// eigen-rij-policies uit migratie 001 en 032.
export async function getAuthUser(): Promise<AuthUser | null> {
  const sessie = await sessieUitCookies();
  if (!sessie) return null;
  const { supabase, user, actiefBureau } = sessie;

  // De scope is BUREAU-GEBONDEN, en de afleiding staat in lib/auth/scope.ts — één plek, gedeeld
  // met middleware.ts. Die twee liepen uit elkaar: hier was de bureaugrens wél doorgevoerd en in
  // de middleware niet, waardoor de poortwachter ruimer stond dan de routes erachter.
  const { role, scope, agencyIds, isPlatform, lidmaatschappen } = await bepaalScope(supabase as never, user.id, actiefBureau);

  return {
    id: user.id,
    email: user.email ?? null,
    role,
    scope,
    capabilities: capabilitiesOf(role),
    agencyIds,
    lidmaatschappen,
    isPlatform,
  };
}

/**
 * De ingelogde Supabase-gebruiker zoals Auth hem geeft (met email_confirmed_at en user_metadata), zonder
 * rol of scope. Voor de ene route die een gebruiker ZONDER rol mag aanroepen: het inrichten van een eigen
 * bureau na zelf aanmelden (app/api/aanmelden/bureau). Null zonder sessie of configuratie.
 */
export async function getSessieGebruiker(): Promise<User | null> {
  return (await sessieUitCookies())?.user ?? null;
}

async function sessieUitCookies(): Promise<{ supabase: ReturnType<typeof createServerClient>; user: User; actiefBureau: string | null } | null> {
  const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const supabaseAnonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  if (!supabaseUrl || !supabaseAnonKey) return null;

  const cookieStore = await cookies();
  const supabase = createServerClient(supabaseUrl, supabaseAnonKey, {
    cookies: {
      getAll() {
        return cookieStore.getAll();
      },
      setAll() {
        // Route-handlers muteren hier geen cookies; sessie-refresh doet de middleware.
      },
    },
  });

  const {
    data: { user },
  } = await supabase.auth.getUser();
  // De voorkeur voor het actieve bureau; bepaalScope legt hem tegen de eigen lidmaatschappen.
  return user ? { supabase, user, actiefBureau: cookieStore.get(ACTIEF_BUREAU_COOKIE)?.value ?? null } : null;
}

// Geeft de gebruiker terug, of een 401-Response die de route direct kan returnen.
export async function requireUser(): Promise<AuthUser | Response> {
  const user = await getAuthUser();
  if (!user) return Response.json({ error: "Niet ingelogd" }, { status: 401 });
  return user;
}

// Geeft de gebruiker terug mits het recht aanwezig is, anders een 401- of 403-Response.
export async function requireCapability(capability: Capability): Promise<AuthUser | Response> {
  const user = await getAuthUser();
  if (!user) return Response.json({ error: "Niet ingelogd" }, { status: 401 });
  if (!can(user.role, capability)) {
    return Response.json({ error: "Onvoldoende rechten" }, { status: 403 });
  }
  // AI-analyses zijn dicht voor een zelf aangemeld bureau tot het platform het vrijgeeft (lib/tenancy/ai-vrijgave.ts).
  if (capability === "analysis:run") {
    const dicht = await aiWeigering(user);
    if (dicht) return dicht;
  }
  return user;
}

// Recht plus scope in een keer: voor routes die het beurs-id uit de body halen. Bewust
// dezelfde 403 als bij een ontbrekend recht — of een beurs bestaat maar niet voor jou, of
// hij bestaat niet, is niets wat een 403 hoort te verklappen.
export async function requireClientAccess(
  capability: Capability,
  clientId: string | null | undefined,
): Promise<AuthUser | Response> {
  const user = await requireCapability(capability);
  if (user instanceof Response) return user;
  if (!canAccessClient(user.scope, clientId)) {
    return Response.json({ error: "Onvoldoende rechten" }, { status: 403 });
  }
  return user;
}

/**
 * Recht + scope voor routes die het beurs-id uit de BODY halen, als één aanroep die bij een
 * weigering een Response geeft en anders null. Drie uitkomsten, in deze volgorde:
 *
 *   1. De toegangscontrole wordt niet afgedwongen (authAfgedwongen(): alleen bij een expliciete
 *      O1_AUTH_ENFORCED=false buiten Vercel) → doorlaten. DEZELFDE beslissing als middleware.ts,
 *      zodat de route en de poortwachter nooit uit elkaar lopen.
 *   2. Het verzoek draagt het CRON_SECRET als Bearer → doorlaten. Interne server-naar-
 *      server-aanroepen (app/api/cron/trigger-sops fetcht de analyse-routes op de eigen
 *      origin) hebben geen browsersessie; dit is hetzelfde fail-closed geheim waarmee de
 *      cron-routes zichzelf al bewaken. Zonder secret in de omgeving bestaat deze doorgang
 *      niet.
 *   3. Anders: de gewone sessie-check met recht en bureau-scope (requireClientAccess).
 */
export async function vereisKlantToegangUitBody(
  request: Request,
  capability: Capability,
  clientId: string | null | undefined,
): Promise<Response | null> {
  if (!authAfgedwongen()) return null;
  const cronSecret = process.env.CRON_SECRET;
  if (cronSecret && request.headers.get("authorization") === `Bearer ${cronSecret}`) return null;
  const auth = await requireClientAccess(capability, clientId);
  return auth instanceof Response ? auth : null;
}

/**
 * Een modelaanroep op een demo-klant zonder sessie weigeren (401), ook als de toegangscontrole uit
 * staat (lokaal, O1_AUTH_ENFORCED=false). Een analyse op de demo is een echte, betaalde aanroep, en
 * een open demo-link liet elke bezoeker met één klik op Losse analyses of de AI-zoektermanalyse
 * een run starten (bevinding 11 december 2026). Zelfde regel als de knoppen (sopStartBeleid in
 * lib/sop-start.ts). Het CRON_SECRET blijft een doorgang (proefbank, score-evaluatieset --vers,
 * de geplande analyses). Elke route in app/api/analysis die een model aanroept, roept dit aan
 * (lib/auth/__demo_analyse_slot_test.ts).
 */
export async function weigerDemoAnalyseZonderSessie(
  request: Request,
  clientId: string | null | undefined,
  /** Alleen voor de test: de sessielezing (standaard getAuthUser). */
  sessie: () => Promise<unknown> = getAuthUser,
): Promise<Response | null> {
  if (!clientId || !isDemoClientId(clientId)) return null;
  const cronSecret = process.env.CRON_SECRET;
  if (cronSecret && request.headers.get("authorization") === `Bearer ${cronSecret}`) return null;
  if (await sessie()) return null;
  return Response.json({ error: DEMO_ZONDER_SESSIE }, { status: 401 });
}
