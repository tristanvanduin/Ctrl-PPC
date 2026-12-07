import { NextRequest } from "next/server";
import { getSupabaseAdmin } from "@/lib/supabase-admin";
import { clientIdsUitVerzoek, canAccessClient } from "@/lib/auth/roles";
import { getAuthUser, requireUser, vereisKlantToegangUitBody } from "@/lib/auth/server";
import { authAfgedwongen } from "@/lib/auth/afdwingen";
import { magBureau } from "@/lib/auth/bureaugrens";
import { isSjabloonId, telPerSjabloon, type SjabloonId } from "@/lib/benchmark/sjabloon-voorstel";
import { bureausVanKlanten, kiesBureau, leesKeuzes, schrijfKeuzes, volgKeuze, type TeSchrijven } from "@/lib/indeling/keuze-opslag";
import { bouwIndelingAntwoord, GEEN_RECHTEN } from "@/lib/indeling/indeling-server";
import { weigeringVoorKeuzes } from "@/lib/indeling/rechten";
import { valideerIndeling } from "@/lib/indeling/valideer";
import { magEigenIndeling, GEEN_EIGEN_INDELING_TEKST } from "@/lib/chat/toegang";

/**
 * Het gekozen dashboardsjabloon per klant (fase 1 tot en met 3 van de dashboard-indelingen).
 *
 *   GET  ?client_id=<id>                    de keuze van één klant (of null), de bureaustandaard
 *                                           van zijn bureau (of null), of de vrager een viewer is, en
 *                                           de rechten voor de knoppen (lib/indeling/indeling-server.ts;
 *                                           de klantpagina leest hetzelfde antwoord op de server).
 *                                           Voor een viewer zijn de blokken "niet voor klant" er al uit.
 *                                           Sinds fase 7 ook `kanalen`: de indelingen van de
 *                                           kanaaltabbladen (null = niet te lezen); opslaan daarvan
 *                                           gaat via POST /api/indeling/kanaal.
 *   POST { keuzes: [{ clientId, sjabloon, blokken? }], proef? }
 *        blokken: een lijst { id, voorKlant?, metric? } of, de vorm van fase 3, een lijst ids.
 *        Of { clientId, volgen: true }: geen keuze meer, de klant volgt weer de bureaustandaard of de
 *        productstandaard ("Terug naar standaard" in de editor). Geen sjabloonkeuze met blokken null,
 *        want die bleef op dat sjabloon staan als de bureaustandaard later wisselde; zie de kop van
 *        lib/indeling/keuze-opslag.ts. Vraagt hetzelfde recht als een sjabloon kiezen, niet het pakket.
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
 * EIGEN BLOKKEN (fase 4, de editor op het Overzicht). Een keuze met `blokken` gaat door de validator
 * (lib/indeling/valideer.ts) en eist het pakket: magEigenIndeling voor het bureau van ELKE klant in de
 * aanvraag (agencies.licentie), naast settings:write (weigeringVoorKeuzes). Een sjabloon kiezen zonder
 * blokken blijft voor iedereen met settings:write. Ook met de toegangscontrole uit: het pakket is geen
 * login-regel.
 *
 * OPSLAG. dashboard_indelingen (migratie 119) als die er is: een nieuwe versie per klant, alleen
 * toevoegen. Zonder de tabel app_settings, één rij per klant, zoals in fase 1 en 2; bestaande keuzes
 * daar blijven gelden. Zie lib/indeling/keuze-opslag.ts. Zonder service-rol (lokaal zonder sleutels) geeft GET "geen keuze" met een 200: de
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
  const afgedwongen = authAfgedwongen();
  // De rol voor "niet voor klant" en de rechten. Met het CRON_SECRET is er geen gebruiker: geen
  // viewer, en geen rechten voor knoppen die er dan niet zijn.
  const user = afgedwongen ? await getAuthUser() : null;
  if (!db) return Response.json({ keuze: null, bureaustandaard: null, kijker: afgedwongen && user?.role === "viewer", rechten: GEEN_RECHTEN, opslag: false });
  const { antwoord, fout } = await bouwIndelingAntwoord(db, clientId, user, afgedwongen, { metKanalen: true });
  if (!antwoord) return Response.json({ error: fout ?? "Keuze niet te lezen" }, { status: 500 });
  return Response.json(antwoord);
}

/** Meer klanten in één keer is geen bulklijst meer maar een vergissing. */
const MAX_KEUZES = 500;

export async function POST(request: Request) {
  const body = (await request.json().catch(() => null)) as { keuzes?: unknown; proef?: unknown } | null;
  const ruw = Array.isArray(body?.keuzes) ? (body!.keuzes as Array<{ clientId?: unknown; sjabloon?: unknown; blokken?: unknown; volgen?: unknown }>) : [];
  if (ruw.length === 0) return Response.json({ error: "geen keuzes" }, { status: 400 });
  if (ruw.length > MAX_KEUZES) return Response.json({ error: `hooguit ${MAX_KEUZES} klanten per keer` }, { status: 400 });
  const keuzes: TeSchrijven[] = [];
  for (const k of ruw) {
    if (typeof k?.clientId !== "string" || !k.clientId.trim()) return Response.json({ error: "clientId ontbreekt in een keuze" }, { status: 400 });
    if (k.volgen === true) { keuzes.push(volgKeuze(k.clientId.trim())); continue; }
    if (!isSjabloonId(k.sjabloon)) return Response.json({ error: `onbekend sjabloon: ${String(k.sjabloon)}` }, { status: 400 });
    const v = valideerIndeling({ sjabloon: k.sjabloon, blokken: k.blokken ?? null });
    if (!v.ok) return Response.json({ error: v.fout }, { status: 400 });
    keuzes.push({ clientId: k.clientId.trim(), sjabloon: k.sjabloon as SjabloonId, blokken: v.indeling.blokken });
  }
  // Dezelfde klant twee keer: de laatste telt, zoals bij een upsert. Zonder dit weigert de upsert
  // het hele verzoek ("cannot affect row a second time").
  const uniek = [...new Map(keuzes.map((k) => [k.clientId, k])).values()];

  const db = getSupabaseAdmin();
  const user = authAfgedwongen() ? await requireUser() : null;
  if (user instanceof Response) return user;
  if (!db) return Response.json({ error: "Opslag niet ingericht (SUPABASE_SERVICE_ROLE_KEY ontbreekt)" }, { status: 503 });
  // Het bureau per klant, met de service-rol: dat is de grens, dus niet uit iets wat de browser stuurt.
  // Ook zonder toegangscontrole: de tabel slaat de keuze op onder dat bureau.
  const { bureaus, error } = await bureausVanKlanten(db, uniek.map((k) => k.clientId));
  if (error) return Response.json({ error: `Bureaus niet te lezen: ${error}` }, { status: 500 });
  // Per klant het bureau voor de toets en de opslag. Een klant met accounts in twee bureaus: alleen als
  // ELK bureau van jou is, dus het eerste dat niet van jou is komt hier te staan en weigert. Anders
  // kiesBureau, hetzelfde bureau dat leesKeuzes en de GET gebruiken, zodat de keuze ook teruggelezen wordt.
  const bureauVan = new Map<string, string | null>();
  for (const k of uniek) {
    const lijst = bureaus.get(k.clientId);
    if (!lijst) continue;
    const vreemd = user ? lijst.find((b) => !magBureau(user, b)) : undefined;
    bureauVan.set(k.clientId, vreemd !== undefined ? vreemd : kiesBureau(lijst));
  }
  if (user) {
    const weigering = weigeringVoorKeuzes(user, uniek.map((k) => k.clientId), bureauVan);
    if (weigering) return Response.json({ error: weigering.error }, { status: weigering.status });
    // Tweede slot, letterlijk hier zodat lib/__klanttoegang_routes_test.ts hem ziet: de scope per klant.
    if (uniek.some((k) => !canAccessClient(user.scope, k.clientId))) return Response.json({ error: "Onvoldoende rechten" }, { status: 403 });
  }

  // Eigen blokken: het pakket van het bureau van elke klant die ze krijgt (zie de kop).
  const metBlokken = uniek.filter((k) => !k.volgen && k.blokken && k.blokken.length > 0);
  if (metBlokken.length > 0) {
    const bureaus = [...new Set(metBlokken.map((k) => bureauVan.get(k.clientId) ?? ""))];
    if (bureaus.includes("")) return Response.json({ error: "Een eigen indeling kan alleen bij een klant van een bureau" }, { status: 400 });
    const { data: lic, error: licFout } = await db.from("agencies").select("id, licentie").in("id", bureaus);
    if (licFout) return Response.json({ error: `Pakket niet te lezen: ${licFout.message}` }, { status: 500 });
    const licentie = new Map(((lic ?? []) as Array<{ id: unknown; licentie: unknown }>).map((r) => [String(r.id), String(r.licentie ?? "")]));
    if (bureaus.some((b) => !magEigenIndeling(licentie.get(b)))) return Response.json({ error: GEEN_EIGEN_INDELING_TEKST }, { status: 403 });
  }

  if (body?.proef === true) {
    const { keuzes: huidig, error } = await leesKeuzes(db, uniek.map((k) => k.clientId));
    if (error) return Response.json({ error: `Keuzes niet te lezen: ${error}` }, { status: 500 });
    const gewijzigd = uniek.filter((k) => (k.volgen ? huidig.has(k.clientId) : huidig.get(k.clientId)?.sjabloon !== k.sjabloon || (k.blokken?.length ?? 0) > 0)).length;
    return Response.json({ proef: true, aantal: uniek.length, gewijzigd, telling: telPerSjabloon(uniek.filter((k) => !k.volgen).map((k) => k.sjabloon)) });
  }

  const fout = await schrijfKeuzes(db, uniek, { bureauVan, door: user?.id ?? null });
  // Een weigering die uit de opslag volgt (eigen blokken zonder migratie 119) is geen serverfout: een
  // 409 met de reden, zodat de editor van fase 4 kan zeggen wat er ontbreekt.
  if (fout?.soort === "kan_niet") return Response.json({ error: fout.melding }, { status: 409 });
  if (fout) return Response.json({ error: `Opslaan mislukt: ${fout.melding}` }, { status: 500 });
  return Response.json({ opgeslagen: uniek.length });
}
