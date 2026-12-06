import { NextRequest } from "next/server";
import { getSupabaseAdmin } from "@/lib/supabase-admin";
import { clientIdsUitVerzoek, canAccessClient } from "@/lib/auth/roles";
import { requireUser, vereisKlantToegangUitBody } from "@/lib/auth/server";
import { authAfgedwongen } from "@/lib/auth/afdwingen";
import { magBureau } from "@/lib/auth/bureaugrens";
import { isSjabloonId, telPerSjabloon, type SjabloonId } from "@/lib/benchmark/sjabloon-voorstel";
import { leesKeuzes, schrijfKeuzes } from "@/lib/indeling/keuze-opslag";
import { weigeringVoorKeuzes } from "@/lib/indeling/rechten";

/**
 * Het gekozen dashboardsjabloon per klant (fase 1 en 2 van de dashboard-indelingen).
 *
 *   GET  ?client_id=<id>                    de keuze van één klant, of null.
 *   POST { keuzes: [{ clientId, sjabloon }], proef? }
 *        Eén klant (de voorstelbalk op het Overzicht) of veel (de bulklijst in het beheer): het is
 *        dezelfde handeling, dus dezelfde route en dezelfde toets. Met `proef: true` schrijft hij
 *        niets en geeft hij de telling terug van wat er zou komen te staan.
 *
 * TOEGANG. De poortwachter eist voor GET client:read en toetst client_id; voor POST settings:write
 * (de standaard voor een muterend verzoek zonder eigen regel). Daar leunt de route niet op, want hij
 * leest en schrijft met de service-rol:
 *   GET   vereisKlantToegangUitBody op precies het ene id, zoals /api/overzicht/logboek.
 *   POST  het recht, de scope en de bureaugrens per klant (weigeringVoorKeuzes in
 *         lib/indeling/rechten.ts). Een meekijker krijgt een 403, ook al ziet hij de knop niet.
 *         Eén klant buiten bereik weigert de hele aanvraag.
 * Staat de controle uit (O1_AUTH_ENFORCED=false buiten Vercel), dan laat hij door, zoals elke route.
 *
 * OPSLAG. app_settings, één rij per klant; zie lib/indeling/keuze-opslag.ts waarom daar en wat dat
 * kost. Zonder service-rol (lokaal zonder sleutels) geeft GET "geen keuze" met een 200: de
 * voorstelbalk hoort dan gewoon het voorstel te tonen, en een 500 bij elke paginalaad zou de
 * rookproef rood maken om iets wat niet aan de pagina ligt.
 */
export async function GET(request: NextRequest) {
  const ids = clientIdsUitVerzoek(request.nextUrl.pathname, request.nextUrl.searchParams);
  if (ids.length === 0) return Response.json({ error: "client_id is verplicht" }, { status: 400 });
  if (ids.length > 1) return Response.json({ error: "Het verzoek noemt meer dan één klant" }, { status: 400 });
  const clientId = ids[0];
  const geweigerd = await vereisKlantToegangUitBody(request, "client:read", clientId);
  if (geweigerd) return geweigerd;

  const db = getSupabaseAdmin();
  if (!db) return Response.json({ keuze: null, opslag: false });
  const { keuzes, error } = await leesKeuzes(db, [clientId]);
  if (error) return Response.json({ error: `Keuze niet te lezen: ${error}` }, { status: 500 });
  return Response.json({ keuze: keuzes.get(clientId) ?? null, opslag: true });
}

/** Meer klanten in één keer is geen bulklijst meer maar een vergissing. */
const MAX_KEUZES = 500;

export async function POST(request: Request) {
  const body = (await request.json().catch(() => null)) as { keuzes?: unknown; proef?: unknown } | null;
  const ruw = Array.isArray(body?.keuzes) ? (body!.keuzes as Array<{ clientId?: unknown; sjabloon?: unknown }>) : [];
  if (ruw.length === 0) return Response.json({ error: "geen keuzes" }, { status: 400 });
  if (ruw.length > MAX_KEUZES) return Response.json({ error: `hooguit ${MAX_KEUZES} klanten per keer` }, { status: 400 });
  const keuzes: Array<{ clientId: string; sjabloon: SjabloonId }> = [];
  for (const k of ruw) {
    if (typeof k?.clientId !== "string" || !k.clientId.trim()) return Response.json({ error: "clientId ontbreekt in een keuze" }, { status: 400 });
    if (!isSjabloonId(k.sjabloon)) return Response.json({ error: `onbekend sjabloon: ${String(k.sjabloon)}` }, { status: 400 });
    keuzes.push({ clientId: k.clientId.trim(), sjabloon: k.sjabloon });
  }
  // Dezelfde klant twee keer: de laatste telt, zoals bij een upsert. Zonder dit weigert de upsert
  // het hele verzoek ("cannot affect row a second time").
  const uniek = [...new Map(keuzes.map((k) => [k.clientId, k])).values()];

  const db = getSupabaseAdmin();
  let door: string | null = null;
  if (authAfgedwongen()) {
    const user = await requireUser();
    if (user instanceof Response) return user;
    if (!db) return Response.json({ error: "Opslag niet ingericht (SUPABASE_SERVICE_ROLE_KEY ontbreekt)" }, { status: 503 });
    // Het bureau per klant, met de service-rol: dat is de grens, dus niet uit iets wat de browser stuurt.
    const { data, error } = await db.from("accounts").select("client_id, agency_id").in("client_id", uniek.map((k) => k.clientId));
    if (error) return Response.json({ error: `Bureaus niet te lezen: ${error.message}` }, { status: 500 });
    const bureauVan = new Map<string, string | null>();
    for (const r of (data ?? []) as Array<{ client_id: unknown; agency_id: unknown }>) {
      const id = String(r.client_id);
      // Een klant met accounts in twee bureaus: alleen als ELK bureau van jou is. Het eerste dat
      // niet van jou is, blijft staan en weigert.
      const bureau = r.agency_id ? String(r.agency_id) : null;
      if (!bureauVan.has(id) || magBureau(user, bureauVan.get(id))) bureauVan.set(id, bureau);
    }
    const weigering = weigeringVoorKeuzes(user, uniek.map((k) => k.clientId), bureauVan);
    if (weigering) return Response.json({ error: weigering.error }, { status: weigering.status });
    // Tweede slot, letterlijk hier zodat lib/__klanttoegang_routes_test.ts hem ziet: de scope per klant.
    if (uniek.some((k) => !canAccessClient(user.scope, k.clientId))) return Response.json({ error: "Onvoldoende rechten" }, { status: 403 });
    door = user.id;
  }
  if (!db) return Response.json({ error: "Opslag niet ingericht (SUPABASE_SERVICE_ROLE_KEY ontbreekt)" }, { status: 503 });

  if (body?.proef === true) {
    const { keuzes: huidig, error } = await leesKeuzes(db, uniek.map((k) => k.clientId));
    if (error) return Response.json({ error: `Keuzes niet te lezen: ${error}` }, { status: 500 });
    const gewijzigd = uniek.filter((k) => huidig.get(k.clientId)?.sjabloon !== k.sjabloon).length;
    return Response.json({ proef: true, aantal: uniek.length, gewijzigd, telling: telPerSjabloon(uniek.map((k) => k.sjabloon)) });
  }

  const fout = await schrijfKeuzes(db, uniek, door);
  if (fout) return Response.json({ error: `Opslaan mislukt: ${fout}` }, { status: 500 });
  return Response.json({ opgeslagen: uniek.length });
}
