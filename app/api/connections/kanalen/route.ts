// Het scherm Koppelingen (Instellingen > Koppelingen): klanten x kanalen voor het EIGEN bureau.
//
//   GET                                   de matrix: per klant en kanaal gekoppeld (met bewijs), voorstel of open, en
//                                         de vrije accounts per kanaal voor handmatig koppelen
//   POST { actie: "bevestig", paren }     voorstellen bevestigen (alleen paren die NU een voorstel zijn)
//   POST { actie: "bevestig_alle" }       alle huidige voorstellen bevestigen
//   POST { actie: "handmatig", ... }      handmatig koppelen uit de lijst (client_id, platform, account_id)
//   POST { actie: "afwijzen", ... }       een voorstel afwijzen (komt niet terug tot ongedaan)
//   POST { actie: "ongedaan", koppeling_id }  een koppeling of afwijzing met één klik terug
//   POST { actie: "vernieuwen" }          de catalogus LIVE vernieuwen bij Meta, LinkedIn en Microsoft met de koppeling
//                                         van het bureau, en daarna koppelen wat zeker is; hoogstens eens per 10 minuten
//
// Recht: connection:manage (middleware, /api/connections) en hier toegangKoppelscherm: precies één bureau, het hele
// bureau in beeld. Het bureau komt uit de sessie, nooit uit het verzoek. Zonder migratie 137: GET zegt
// "beschikbaar: false", elke POST 503, en er gaat geen enkele aanvraag naar een platform. Alle regels:
// lib/kanaal-koppelen/matrix.ts en docs/kanalen-koppelen.md.
import { getAuthUser } from "@/lib/auth/server";
import { canAccessClient } from "@/lib/auth/roles";
import { getSupabaseAdmin } from "@/lib/supabase-admin";
import { dataFoutAntwoord } from "@/lib/google-db/rustige-fout-server";
import {
  bevestig, bevestigAlle, koppelHandmatig, leesActie, leesMatrix, magVernieuwen, ongedaan, toegangKoppelscherm,
  vernieuwCatalogus, wijsVoorstelAf,
} from "@/lib/kanaal-koppelen/matrix";
import { leesCatalogus, migratieAanwezig } from "@/lib/kanaal-koppelen/opslag";
import { voorbeeldMatrix } from "@/lib/kanaal-koppelen/voorbeeld";

export const dynamic = "force-dynamic";
// Vernieuwen leest per platform hoogstens 80 accounts met signalen (lib/kanaal-koppelen/catalogus.ts); juridisch G8: <= 600.
export const maxDuration = 300;
const VERNIEUW_DEADLINE_MS = 240_000;
/** Ook een poging die niets schreef (alle platforms faalden) remt: per serverproces, per bureau. */
const LAATSTE_POGING = new Map<string, number>();

async function fout(e: unknown): Promise<Response> {
  return (await dataFoutAntwoord(e)) ?? Response.json({ error: "Er ging iets mis bij het lezen of schrijven van de koppelingen." }, { status: 500 });
}

export async function GET() {
  const toegang = toegangKoppelscherm(await getAuthUser());
  if (!toegang.ok) return Response.json({ error: toegang.error }, { status: toegang.status });
  const db = getSupabaseAdmin();
  if (!db) return Response.json({ error: "Database niet geconfigureerd" }, { status: 500 });
  try {
    const uit = await leesMatrix(db, toegang.gebruiker);
    // De voorbeeldtoestand (verzonnen klanten door de echte matcher) zolang er niets te tonen is.
    const leeg = !uit.beschikbaar || Object.values(uit.catalogusStand).every((c) => c.aantal === 0);
    return Response.json({ ...uit, voorbeeld: leeg ? voorbeeldMatrix() : null });
  } catch (e) {
    return fout(e);
  }
}

export async function POST(request: Request) {
  const user = await getAuthUser();
  const toegang = toegangKoppelscherm(user);
  if (!toegang.ok) return Response.json({ error: toegang.error }, { status: toegang.status });
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return Response.json({ error: "Verwacht JSON met `actie`." }, { status: 400 });
  }
  const gelezen = leesActie(body);
  if (!gelezen.ok) return Response.json({ error: gelezen.error }, { status: 400 });
  const { actie } = gelezen;
  // De klantscope (hier altijd het hele bureau, zie toegangKoppelscherm); dat de klant van DIT bureau is, toetsen
  // matrix.ts (de eigen klantenlijst) en de database (migratie 137: functie en trigger).
  const ids = actie.actie === "bevestig" ? actie.paren.map((p) => p.clientId) : actie.actie === "handmatig" || actie.actie === "afwijzen" ? [actie.paar.clientId] : [];
  if (user && ids.some((id) => !canAccessClient(user.scope, id))) return Response.json({ error: "Onvoldoende rechten" }, { status: 403 });

  const db = getSupabaseAdmin();
  if (!db) return Response.json({ error: "Database niet geconfigureerd" }, { status: 500 });
  const g = toegang.gebruiker;
  try {
    if (!(await migratieAanwezig(db))) {
      return Response.json({ error: "Koppelen per bureau staat nog niet aan (migratie 137 is niet gedraaid)." }, { status: 503 });
    }
    switch (actie.actie) {
      case "bevestig":
        return Response.json({ uitkomsten: await bevestig(db, g, actie.paren) });
      case "bevestig_alle":
        return Response.json({ uitkomsten: await bevestigAlle(db, g) });
      case "handmatig":
        return Response.json({ uitkomst: await koppelHandmatig(db, g, actie.paar) });
      case "afwijzen":
        return Response.json({ uitkomst: await wijsVoorstelAf(db, g, actie.paar) });
      case "ongedaan": {
        const r = await ongedaan(db, g, actie.koppelingId);
        if (!r.ok) return Response.json({ error: r.reden === "niet_gevonden" ? "Koppeling niet gevonden" : "Ongedaan maken mislukt" }, { status: r.reden === "niet_gevonden" ? 404 : 500 });
        return Response.json({ uitkomst: r.uitkomst });
      }
      case "vernieuwen": {
        const catalogus = await leesCatalogus(db, g.agencyId);
        const poging = LAATSTE_POGING.get(g.agencyId);
        if (!magVernieuwen([...catalogus.map((c) => c.opgehaaldAt), poging ? new Date(poging).toISOString() : null])) {
          return Response.json({ error: "De lijst is net vernieuwd; probeer het over een paar minuten opnieuw." }, { status: 429 });
        }
        LAATSTE_POGING.set(g.agencyId, Date.now());
        return Response.json(await vernieuwCatalogus(db, g.agencyId, undefined, Date.now() + VERNIEUW_DEADLINE_MS));
      }
    }
  } catch (e) {
    return fout(e);
  }
}
