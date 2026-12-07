// De leeskant van de herstelknop op de server: welke versies de vrager te zien krijgt, met precies de
// toetsen van opslaan. Alleen server (service-rol, auth). De regels zelf (het herstel van een oude
// versie, de teksten) staan in lib/indeling/versies.ts; de route is app/api/indeling/versies/route.ts.
//
// DE TOETSEN, ZOALS OPSLAAN
//   doel klant   zoals POST /api/indeling/sjabloon: bureauVoorToets (de klant met een bureau dat niet
//                van jou is, weigert), weigeringVoorKeuzes (settings:write, scope, bureaugrens) en de
//                scope letterlijk; het pakket (Growth+) zoals bij eigen blokken.
//   doel bureau  zoals POST /api/indeling/bureau met clientId: de scope, kiesBureau, dan
//                weigeringVoorBureaustandaard (indeling:bureau, alleen admin, en de bureaugrens), en
//                altijd het pakket.
// Het pakket ook met de toegangscontrole uit (user null): het is geen login-regel. Een klant buiten
// bereik geeft altijd 403 met alleen { error }, nooit 404 en nooit versies: "bestaat niet" mag niet
// te onderscheiden zijn van "niet van jou" (requireClientAccess).
//
// NAMEN. Wie een versie opsloeg, staat in aangemaakt_door. Een naam tonen we alleen van iemand die
// de vrager ook in zijn teamlijst ziet (zichtbaarInLijst, dezelfde regel als /api/team): wie NU een
// bureau met de vrager deelt en zelf geen platformbeheerder is; is de vrager platformbeheerder, dan
// iedereen. Dat hoeft niet het bureau van deze klant te zijn: een collega uit een ander gedeeld bureau
// zag de vrager in zijn teamlijst ook al. Een oud-lid dat geen bureau meer met de vrager deelt, een
// platformbeheerder als auteur (voor een vrager die geen platformbeheerder is) en een verwijderd account
// tonen geen naam. De eigen versie heet "jij" (de eigen naam wordt niet opgevraagd). Per id met
// getUserById, nooit met listUsers (die mag alleen in lib/auth/bureaugrens.ts). Een fout bij een naam
// laat de lijst niet vallen: een naam is bijzaak. Met de controle uit: geen namen.
//
// Alleen lezen: geen insert, upsert, update of delete (lib/indeling/__indeling_versies_test.ts eist dat).
//
// Een slot op de route, geen datagrens: de tabel geeft authenticated SELECT zonder rol-toets
// (migratie 119), dus een viewer met een sessie leest de versies via PostgREST wel. Zie de kop van
// app/api/indeling/versies/route.ts.

import type { SupabaseClient } from "@supabase/supabase-js";
import { canAccessClient } from "@/lib/auth/roles";
import type { AuthUser } from "@/lib/auth/server";
import { zichtbaarInLijst } from "@/lib/auth/bureaugrens";
import { weergavenaam } from "@/lib/auth/weergavenaam";
import { magEigenIndeling, GEEN_EIGEN_INDELING_TEKST } from "@/lib/chat/toegang";
import { isSjabloonId } from "@/lib/benchmark/sjabloon-voorstel";
import { bureausVanKlanten, isVolgRij, kiesBureau, leesVersieRijen, type VersieRij } from "./keuze-opslag";
import { bureauVoorToets, weigeringVoorBureaustandaard, weigeringVoorKeuzes } from "./rechten";
import { MAX_VERSIES, herstelVersie, type IndelingVersie, type VersieDoel, type VersiesAntwoord } from "./versies";

/** De gebruiker zoals de route hem kent; null als de toegangscontrole uit staat. */
export type VersieGebruiker = Pick<AuthUser, "id" | "role" | "scope" | "agencyIds" | "isPlatform"> | null;

type Uitkomst = { status: number; body: VersiesAntwoord | { error: string } };

const weiger = (status: number, error: string): Uitkomst => ({ status, body: { error } });

/** Standaard: de naam uit auth.users, met de service-rol; null bij een fout. */
function naamUitAuth(db: SupabaseClient): (userId: string) => Promise<string | null> {
  return async (userId) => {
    try {
      const { data, error } = await db.auth.admin.getUserById(userId);
      return error || !data?.user ? null : weergavenaam(data.user);
    } catch {
      return null;
    }
  };
}

/**
 * De versies voor de editor. `max` is er voor de test (standaard MAX_VERSIES); de route geeft hem
 * niet mee. `naamVan` vervangt in de test de opzoeking in auth.users.
 */
export async function versiesVoorEditor(
  db: SupabaseClient,
  p: { clientId: string; doel: VersieDoel; user: VersieGebruiker; max?: number },
  deps?: { naamVan?: (userId: string) => Promise<string | null> },
): Promise<Uitkomst> {
  const { clientId, doel, user } = p;
  const max = p.max ?? MAX_VERSIES;

  const b = await bureausVanKlanten(db, [clientId]);
  if (b.error) return weiger(500, `Bureau niet te lezen: ${b.error}`);
  const lijst = b.bureaus.get(clientId);

  let agencyId: string;
  if (doel === "klant") {
    const bureau = bureauVoorToets(user, lijst);
    if (user) {
      const weigering = weigeringVoorKeuzes(user, [clientId], new Map(bureau === undefined ? [] : [[clientId, bureau]]));
      if (weigering) return weiger(weigering.status, weigering.error);
      if (!canAccessClient(user.scope, clientId)) return weiger(403, "Onvoldoende rechten");
    }
    // Een klant zonder bureau (alleen het platform, of de controle uit) kan geen rij in de tabel hebben.
    if (!bureau) return { status: 200, body: { doel, versies: [], geschiedenis: true, meer: false } };
    agencyId = bureau;
  } else {
    if (user && !canAccessClient(user.scope, clientId)) return weiger(403, "Onvoldoende rechten");
    const bureau = kiesBureau(lijst);
    if (!bureau) return weiger(400, "Een bureaustandaard hoort bij een bureau");
    if (user) {
      const weigering = weigeringVoorBureaustandaard(user, bureau);
      if (weigering) return weiger(weigering.status, weigering.error);
    }
    agencyId = bureau;
  }

  // Het pakket, altijd: de herstelknop hoort bij de editor, en die is Growth+.
  const { data: lic, error: licFout } = await db.from("agencies").select("licentie").eq("id", agencyId).maybeSingle();
  if (licFout) return weiger(500, `Pakket niet te lezen: ${licFout.message}`);
  if (!magEigenIndeling((lic as { licentie?: string } | null)?.licentie)) return weiger(403, GEEN_EIGEN_INDELING_TEKST);

  const v = await leesVersieRijen(db, { agencyId, clientId: doel === "klant" ? clientId : null, max });
  if (v.error) return weiger(500, `Versies niet te lezen: ${v.error}`);

  const namen = new Map<string, string>();
  const auteurs = [...new Set(v.rijen.map((r) => (typeof r.aangemaakt_door === "string" ? r.aangemaakt_door : "")).filter(Boolean))];
  if (user && auteurs.some((a) => a !== user.id)) {
    const filter = await zichtbaarInLijst(db, user).catch(() => ({ toon: null, error: "onleesbaar" }));
    if (filter.toon) {
      const naamVan = deps?.naamVan ?? naamUitAuth(db);
      for (const id of auteurs) {
        if (id === user.id || !filter.toon(id)) continue;
        const naam = await naamVan(id).catch(() => null);
        if (naam) namen.set(id, naam);
      }
    }
  }

  return { status: 200, body: versiesAntwoord(v.rijen, { doel, namen, userId: user?.id ?? null, meer: v.meer, geschiedenis: v.geschiedenis }) };
}

/** Zuiver: rijen (al gefilterd en gesorteerd, de nieuwste eerst) naar het antwoord. */
export function versiesAntwoord(
  rijen: readonly VersieRij[],
  ctx: { doel: VersieDoel; namen: ReadonlyMap<string, string>; userId: string | null; meer: boolean; geschiedenis: boolean },
): VersiesAntwoord {
  const versies: IndelingVersie[] = rijen.map((r, i) => {
    const door = typeof r.aangemaakt_door === "string" ? r.aangemaakt_door : null;
    const volgen = isVolgRij(r);
    return {
      id: String(r.id),
      versie: Number(r.versie),
      opgeslagenOp: typeof r.created_at === "string" ? r.created_at : null,
      door: door ? (ctx.namen.get(door) ?? null) : null,
      doorJij: ctx.userId !== null && door === ctx.userId,
      actief: i === 0,
      volgen,
      sjabloon: isSjabloonId(r.sjabloon) ? r.sjabloon : "standaard",
      aantalOpgeslagen: Array.isArray(r.blokken) ? r.blokken.length : null,
      herstel: volgen ? null : herstelVersie(r.sjabloon, r.blokken),
    };
  });
  return { doel: ctx.doel, versies, geschiedenis: ctx.geschiedenis, meer: ctx.meer };
}
