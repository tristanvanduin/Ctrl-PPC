import { NextRequest } from "next/server";
import { getSupabaseAdmin } from "@/lib/supabase-admin";
import { clientIdsUitVerzoek } from "@/lib/auth/roles";
import { requireUser, vereisKlantToegangUitBody } from "@/lib/auth/server";
import { authAfgedwongen } from "@/lib/auth/afdwingen";
import { versiesVoorEditor } from "@/lib/indeling/versies-server";

/**
 * De eerdere versies van een dashboardindeling, voor de herstelknop in de editor (lib/indeling/versies.ts).
 *
 *   GET ?client_id=<id>[&doel=klant|bureau]
 *        doel klant (standaard): de versies van deze klant. doel bureau: de versies van de
 *        bureaustandaard van zijn bureau (kiesBureau). De laatste 20, de nieuwste eerst, elk al door
 *        de validator gehaald (herstelVersie), met "door" alleen binnen de bureaugrens.
 *
 * ALLEEN LEZEN. Terugzetten loopt NIET via deze route: de editor laadt de oude inhoud als concept
 * (eerst bekijken), en Opslaan of Proefrun en Bevestigen gaan door de bestaande POST
 * /api/indeling/sjabloon en /api/indeling/bureau. Die schrijven een nieuwe versie; er komt geen nieuwe
 * schrijfopening bij, en het recht, de bureaugrens, het pakket en de validator zijn die van opslaan.
 *
 * settings:write OOK VOOR GET. De lijst is een voorbereiding op opslaan en bevat namen van collega's.
 * De poortwachter eist het via API_RULES (lib/auth/roles.ts), en de route toetst het zelf
 * (vereisKlantToegangUitBody, daarna weigeringVoorKeuzes of weigeringVoorBureaustandaard). Een
 * meekijker (viewer) komt er dus via DEZE ROUTE nooit in, ook niet als hij de URL zelf intikt.
 *
 * EEN SLOT OP DE ROUTE, GEEN DATAGRENS. De tabel zelf is wel leesbaar voor een viewer: migratie 119
 * geeft authenticated SELECT op dashboard_indelingen, met een policy op bureau en zichtbare klant en
 * zonder rol-toets. Met een eigen sessie en de publieke sleutel leest hij via PostgREST dus alle
 * versies, met de blokken "niet voor klant" en de auteur-uuid's (al zo sinds migratie 119, niet door
 * deze route). Een echte grens is eerst een besluit over de rol, en dan een migratie (een policy op de
 * rol, of SELECT intrekken voor authenticated, want de app leest met de service-rol). Zie ook
 * "Niet voor klant en de API" in AGENTS.md.
 *
 * 403 EN NOOIT 404. Een klant buiten bereik, ook binnen de scope maar van een ander bureau, geeft 403
 * met alleen { error }: "bestaat niet" mag niet te onderscheiden zijn van "niet van jou".
 *
 * NAMEN alleen van wie de vrager ook in zijn teamlijst ziet (zichtbaarInLijst, zoals /api/team): een
 * versie zegt anders een ander bureau wie hier werkt. Zie de kop van lib/indeling/versies-server.ts.
 */
export async function GET(request: NextRequest) {
  const ids = clientIdsUitVerzoek(request.nextUrl.pathname, request.nextUrl.searchParams);
  if (ids.length === 0) return Response.json({ error: "client_id is verplicht" }, { status: 400 });
  if (ids.length > 1) return Response.json({ error: "Het verzoek noemt meer dan één klant" }, { status: 400 });
  const clientId = ids[0];
  const doelRuw = request.nextUrl.searchParams.get("doel")?.trim() || "klant";
  if (doelRuw !== "klant" && doelRuw !== "bureau") return Response.json({ error: "doel is klant of bureau" }, { status: 400 });
  const doel = doelRuw;
  const geweigerd = await vereisKlantToegangUitBody(request, "settings:write", clientId);
  if (geweigerd) return geweigerd;

  const db = getSupabaseAdmin();
  if (!db) return Response.json({ error: "Opslag niet ingericht (SUPABASE_SERVICE_ROLE_KEY ontbreekt)" }, { status: 503 });
  const user = authAfgedwongen() ? await requireUser() : null;
  if (user instanceof Response) return user;
  const { status, body } = await versiesVoorEditor(db, { clientId, doel, user });
  return Response.json(body, { status });
}
