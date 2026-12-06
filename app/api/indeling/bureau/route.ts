import { NextRequest } from "next/server";
import { getSupabaseAdmin } from "@/lib/supabase-admin";
import { canAccessClient } from "@/lib/auth/roles";
import { requireUser } from "@/lib/auth/server";
import { authAfgedwongen } from "@/lib/auth/afdwingen";
import { eigenBureaus } from "@/lib/auth/bureaugrens";
import { magBureauIndelen, weigeringVoorBureaustandaard } from "@/lib/indeling/rechten";
import { klantenUitAccounts, laadVoorstelRijen } from "@/lib/indeling/voorstel-bronnen";
import { telPerSjabloon } from "@/lib/benchmark/sjabloon-voorstel";
import { today } from "@/lib/reporting-date";
import { magEigenIndeling, GEEN_EIGEN_INDELING_TEKST } from "@/lib/chat/toegang";
import { bureausVanKlanten, kiesBureau, leesBureaustandaarden, leesKeuzes, schrijfBureaustandaard, schrijfKeuzes, volgKeuze } from "@/lib/indeling/keuze-opslag";
import { telProefrun } from "@/lib/indeling/bureaustandaard";
import { valideerIndeling } from "@/lib/indeling/valideer";

/**
 * De bulklijst "Indelingen" (fase 2): alle klanten van één bureau met hun voorstel, de reden en
 * wat er nu gekozen is. Alleen lezen; opslaan gaat via POST /api/indeling/sjabloon, dezelfde route
 * als de voorstelbalk op het Overzicht.
 *
 *   GET                  de bureaus die deze gebruiker mag indelen (voor de kiezer).
 *   GET ?agency_id=<id>  de klanten van dat bureau, met voorstel en keuze, en de telling; plus de
 *                        bureaustandaard (of null) en of het pakket eigen indelingen toestaat.
 *   POST { agencyId | clientId, sjabloon, blokken?, proef?, ookEigen? }
 *                        de bureaustandaard opslaan (fase 5). Met `proef: true` alleen de telling:
 *                        hoeveel klanten hem gaan volgen en hoeveel een eigen indeling hebben (die
 *                        blijven standaard behouden). Met `ookEigen: true` krijgt elke klant met een
 *                        eigen indeling een volg-versie: geen keuze meer, dus de bureaustandaard, ook
 *                        als die later een ander sjabloon wordt (lib/indeling/keuze-opslag.ts). `clientId` in plaats van `agencyId`:
 *                        het bureau van die klant (kiesBureau), voor de editor op het Overzicht.
 *
 * TOEGANG. De poortwachter eist hier alleen client:read (een GET zonder eigen regel). De lijst is
 * een voorbereiding op een schrijfactie, dus de route eist zelf settings:write en de bureaugrens
 * (magBureauIndelen: platformbeheerder, of lid van dat bureau). Een meekijker en een gebruiker van
 * een ander bureau krijgen een 403. Daarbinnen alleen de klanten in de eigen scope.
 *
 * De POST eist indeling:bureau (alleen admin) en de bureaugrens (weigeringVoorBureaustandaard), en
 * altijd het pakket (Growth+), ook met de toegangscontrole uit. "Ook toepassen" raakt alleen klanten
 * binnen de eigen scope die onder dit bureau staan.
 *
 * Niet onder /api/admin: dat pad eist user:manage, en een sjabloon kiezen is settings:write (ook de
 * performance marketeer). Het scherm staat wel in het beheer.
 */
export async function GET(request: NextRequest) {
  const agencyId = request.nextUrl.searchParams.get("agency_id")?.trim() || null;
  const afgedwongen = authAfgedwongen();
  const user = afgedwongen ? await requireUser() : null;
  if (user instanceof Response) return user;

  const db = getSupabaseAdmin();
  if (!db) return Response.json({ error: "Opslag niet ingericht (SUPABASE_SERVICE_ROLE_KEY ontbreekt)" }, { status: 503 });

  if (!agencyId) {
    const { data, error } = await db.from("agencies").select("id, name").order("name");
    if (error) return Response.json({ error: error.message }, { status: 500 });
    const alle = (data ?? []) as Array<{ id: string; name: string }>;
    const mag = user ? eigenBureaus(user, alle).filter((b) => magBureauIndelen(user, String(b.id))) : alle;
    return Response.json({ bureaus: mag.map((b) => ({ id: String(b.id), naam: b.name })) });
  }

  if (user && !magBureauIndelen(user, agencyId)) return Response.json({ error: "Onvoldoende rechten" }, { status: 403 });

  const { data, error } = await db.from("accounts").select("client_id, name, agency_id, is_primary").eq("agency_id", agencyId);
  if (error) return Response.json({ error: error.message }, { status: 500 });
  const klanten = klantenUitAccounts((data ?? []) as Array<{ client_id: unknown; name: unknown; agency_id: unknown; is_primary: unknown }>)
    .filter((k) => !user || canAccessClient(user.scope, k.clientId));
  try {
    const [rijen, standaard, lic] = await Promise.all([
      laadVoorstelRijen(db, klanten, today()),
      leesBureaustandaarden(db, [agencyId]),
      db.from("agencies").select("licentie").eq("id", agencyId).maybeSingle(),
    ]);
    return Response.json({
      rijen,
      telling: telPerSjabloon(rijen.map((r) => r.geldt)),
      bureaustandaard: standaard.error ? null : (standaard.standaarden.get(agencyId) ?? null),
      eigenIndeling: !lic.error && magEigenIndeling((lic.data as { licentie?: string } | null)?.licentie),
    });
  } catch (e) {
    return Response.json({ error: (e as Error).message }, { status: 500 });
  }
}

/** De klanten waarvan de keuze onder dit bureau staat (kiesBureau), binnen de scope van de gebruiker. */
async function klantenVanBureau(db: NonNullable<ReturnType<typeof getSupabaseAdmin>>, agencyId: string, scope: Parameters<typeof canAccessClient>[0] | null): Promise<{ ids: string[]; error: string | null }> {
  const { data, error } = await db.from("accounts").select("client_id, name, agency_id, is_primary").eq("agency_id", agencyId);
  if (error) return { ids: [], error: error.message };
  const alle = klantenUitAccounts((data ?? []) as Array<{ client_id: unknown; name: unknown; agency_id: unknown; is_primary: unknown }>).map((k) => k.clientId);
  // Een klant met accounts in twee bureaus hoort bij het bureau waaronder zijn keuze staat.
  const b = await bureausVanKlanten(db, alle);
  if (b.error) return { ids: [], error: b.error };
  return { ids: alle.filter((id) => kiesBureau(b.bureaus.get(id)) === agencyId && (scope === null || canAccessClient(scope, id))), error: null };
}

export async function POST(request: Request) {
  const body = (await request.json().catch(() => null)) as {
    agencyId?: unknown; clientId?: unknown; sjabloon?: unknown; blokken?: unknown; proef?: unknown; ookEigen?: unknown;
  } | null;
  if (!body) return Response.json({ error: "geen aanvraag" }, { status: 400 });
  const v = valideerIndeling({ sjabloon: body.sjabloon, blokken: body.blokken ?? null });
  if (!v.ok) return Response.json({ error: v.fout }, { status: 400 });

  const db = getSupabaseAdmin();
  const user = authAfgedwongen() ? await requireUser() : null;
  if (user instanceof Response) return user;
  if (!db) return Response.json({ error: "Opslag niet ingericht (SUPABASE_SERVICE_ROLE_KEY ontbreekt)" }, { status: 503 });

  // Het bureau: genoemd, of dat van de klant. Van de klant met de service-rol gelezen, niet uit iets
  // wat de browser over het bureau beweert; de grens hieronder toetst het daarna hoe dan ook.
  let agencyId = typeof body.agencyId === "string" ? body.agencyId.trim() : "";
  if (!agencyId && typeof body.clientId === "string" && body.clientId.trim()) {
    const clientId = body.clientId.trim();
    if (user && !canAccessClient(user.scope, clientId)) return Response.json({ error: "Onvoldoende rechten" }, { status: 403 });
    const b = await bureausVanKlanten(db, [clientId]);
    if (b.error) return Response.json({ error: `Bureau niet te lezen: ${b.error}` }, { status: 500 });
    agencyId = kiesBureau(b.bureaus.get(clientId)) ?? "";
  }
  if (!agencyId) return Response.json({ error: "Een bureaustandaard hoort bij een bureau" }, { status: 400 });
  if (user) {
    const weigering = weigeringVoorBureaustandaard(user, agencyId);
    if (weigering) return Response.json({ error: weigering.error }, { status: weigering.status });
  }
  const { data: lic, error: licFout } = await db.from("agencies").select("licentie").eq("id", agencyId).maybeSingle();
  if (licFout) return Response.json({ error: `Pakket niet te lezen: ${licFout.message}` }, { status: 500 });
  if (!magEigenIndeling((lic as { licentie?: string } | null)?.licentie)) return Response.json({ error: GEEN_EIGEN_INDELING_TEKST }, { status: 403 });

  const klanten = await klantenVanBureau(db, agencyId, user ? user.scope : null);
  if (klanten.error) return Response.json({ error: `Klanten niet te lezen: ${klanten.error}` }, { status: 500 });
  const huidig = await leesKeuzes(db, klanten.ids);
  if (huidig.error) return Response.json({ error: `Keuzes niet te lezen: ${huidig.error}` }, { status: 500 });
  const ookEigen = body.ookEigen === true;
  const telling = telProefrun(klanten.ids, huidig.keuzes, v.indeling.sjabloon, ookEigen);
  if (body.proef === true) return Response.json({ proef: true, agencyId, ...telling });

  const fout = await schrijfBureaustandaard(db, { agencyId, sjabloon: v.indeling.sjabloon, blokken: v.indeling.blokken, door: user?.id ?? null });
  if (fout?.soort === "kan_niet") return Response.json({ error: fout.melding }, { status: 409 });
  if (fout) return Response.json({ error: `Opslaan mislukt: ${fout.melding}` }, { status: 500 });
  if (telling.teOverschrijven.length > 0) {
    // Dezelfde opslag als de voorstelbalk: een nieuwe versie per klant, de vorige blijft bewaard.
    const bureauVan = new Map(telling.teOverschrijven.map((id) => [id, agencyId] as const));
    // Een volg-versie en geen kopie van het sjabloon: anders liep de klant de volgende bureaustandaard
    // met een ander sjabloon weer mis.
    const f = await schrijfKeuzes(db, telling.teOverschrijven.map(volgKeuze), { bureauVan, door: user?.id ?? null });
    // De standaard staat er al; zeg eerlijk dat de klanten niet meegingen, in plaats van alles te weigeren.
    if (f) return Response.json({ opgeslagen: true, agencyId, ...telling, overschreven: 0, error: `De standaard is opgeslagen, de klanten met een eigen indeling niet: ${f.melding}` }, { status: f.soort === "kan_niet" ? 409 : 500 });
  }
  return Response.json({ opgeslagen: true, agencyId, ...telling, overschreven: telling.teOverschrijven.length });
}
