// Het opslaan van de indeling van een KANAALTABBLAD (dashboard-indelingen fase 7): wat POST
// /api/indeling/kanaal doet, als functie die een test met een nagebootste database kan aanroepen (een
// route met getSupabaseAdmin is in een test niet te vervangen). De route is een dunne schil.
//
// Body: { clientId, kanaal, blokken?, volgen?, doel?: "klant" | "bureau", proef?, ookEigen? }
//
// RECHTEN EN PAKKET, gelijk aan het Overzicht:
//   eigen kanaalindeling      settings:write, de klant in de scope, het bureau van de klant een eigen
//                             bureau (weigeringVoorKeuzes), en het pakket Growth+ (magEigenIndeling);
//   "Terug naar standaard"    hetzelfde recht, NIET het pakket (zoals volgen op het Overzicht: wie zijn
//                             pakket verliest, moet zijn eigen indeling nog kunnen loslaten);
//   bureaustandaard per kanaal indeling:bureau (alleen admin) en de bureaugrens
//                             (weigeringVoorBureaustandaard), en het pakket. Eerst een proefrun.
//   bureau terug naar standaard  { doel: "bureau", volgen: true }: hetzelfde recht en dezelfde grens,
//                             NIET het pakket (zoals volgen bij de klant). Een volg-rij voor het bureau
//                             (client_id null, blokken []), alleen als er voor dit kanaal een
//                             bureaustandaard staat; de klanten met een eigen indeling houden die.
// Het pakket geldt ook met de toegangscontrole uit (`user` null): het is geen login-regel.
//
// MIGRATIE 120. Zonder de verruimde check op `tab` faalt het opslaan van een lijst op de database: dan
// een 409 met MIGRATIE_120_TEKST, en is er niets geschreven. Volgen zonder bestaande kanaalkeuze
// schrijft niets en lukt dus ook zonder 120.

import type { SupabaseClient } from "@supabase/supabase-js";
import { canAccessClient } from "@/lib/auth/roles";
import { magBureau } from "@/lib/auth/bureaugrens";
import { KANAAL_NAAM } from "@/lib/kanalen/beschikbaar";
import { magEigenIndeling, GEEN_EIGEN_INDELING_TEKST } from "@/lib/chat/toegang";
import { bureausVanKlanten, kiesBureau, leesKanaalKeuzes, schrijfKanaalBureaustandaard, schrijfKanaalKeuzes, volgKanaalBureaustandaard } from "./keuze-opslag";
import { klantenVanBureau } from "./bureau-klanten";
import { telProefrun, type TelbareKeuze } from "./bureaustandaard";
import { isKanaalTab } from "./kanaal-catalogus";
import { valideerKanaalIndeling, type KanaalBlokInstelling } from "./kanaal-indeling";
import { weigeringVoorBureaustandaard, weigeringVoorKeuzes, type IndelingGebruiker } from "./rechten";

export interface KanaalAntwoord { status: number; body: Record<string, unknown> }

const fout = (status: number, error: string): KanaalAntwoord => ({ status, body: { error } });

async function pakketMag(db: SupabaseClient, agencyId: string): Promise<KanaalAntwoord | null> {
  const { data, error } = await db.from("agencies").select("licentie").eq("id", agencyId).maybeSingle();
  if (error) return fout(500, `Pakket niet te lezen: ${error.message}`);
  if (!magEigenIndeling((data as { licentie?: string } | null)?.licentie)) return { status: 403, body: { error: GEEN_EIGEN_INDELING_TEKST } };
  return null;
}

/** De aanvraag verwerken. `user` null = de toegangscontrole staat uit (alleen het pakket geldt dan). */
export async function verwerkKanaalAanvraag(db: SupabaseClient, user: IndelingGebruiker | null, ruw: unknown): Promise<KanaalAntwoord> {
  const body = ruw && typeof ruw === "object" ? (ruw as Record<string, unknown>) : null;
  if (!body) return fout(400, "geen aanvraag");
  const clientId = typeof body.clientId === "string" ? body.clientId.trim() : "";
  if (!clientId) return fout(400, "clientId ontbreekt");
  const kanaal = body.kanaal;
  if (!isKanaalTab(kanaal)) return fout(400, `onbekend kanaal: ${String(kanaal)}`);
  const volgen = body.volgen === true;
  const doel = body.doel === "bureau" ? "bureau" : "klant";
  let blokken: KanaalBlokInstelling[] = [];
  if (!volgen) {
    const v = valideerKanaalIndeling(kanaal, { blokken: body.blokken });
    if (!v.ok) return fout(400, v.fout);
    blokken = v.blokken;
  }
  // De scope, ook hier en niet alleen in de route: zo is de functie los veilig.
  if (user && !canAccessClient(user.scope, clientId)) return fout(403, "Onvoldoende rechten");

  // Het bureau van de klant, met de service-rol (de grens, niet iets wat de browser stuurt). Bij
  // accounts in twee bureaus telt het eerste dat niet van de gebruiker is (en weigert), anders
  // kiesBureau: hetzelfde bureau waaronder de keuze gelezen wordt.
  const b = await bureausVanKlanten(db, [clientId]);
  if (b.error) return fout(500, `Bureaus niet te lezen: ${b.error}`);
  const lijst = b.bureaus.get(clientId) ?? [];
  const vreemd = user ? lijst.find((x) => !magBureau(user, x)) : undefined;
  const bureau = kiesBureau(lijst);
  const bureauVan = new Map<string, string | null>([[clientId, vreemd !== undefined ? vreemd : bureau]]);

  if (doel === "bureau") {
    if (!bureau) return fout(400, "Een bureaustandaard hoort bij een bureau");
    if (user) {
      const w = weigeringVoorBureaustandaard(user, bureau);
      if (w) return fout(w.status, w.error);
    }
    // Het bureau terug naar de productstandaard: geen lijst, geen pakket, geen proefrun (er verandert
    // alleen iets voor de klanten die de bureaustandaard volgen; wie een eigen indeling heeft, houdt die).
    if (volgen) {
      const v = await volgKanaalBureaustandaard(db, { agencyId: bureau, kanaal, door: user?.id ?? null });
      if (v.fout?.soort === "kan_niet") return { status: 409, body: { error: v.fout.melding } };
      if (v.fout) return fout(500, `Opslaan mislukt: ${v.fout.melding}`);
      return { status: 200, body: { opgeslagen: true, kanaal, volgen: true, verwijderd: v.verwijderd } };
    }
    const pakket = await pakketMag(db, bureau);
    if (pakket) return pakket;
    const klanten = await klantenVanBureau(db, bureau, user ? user.scope : null);
    if (klanten.error) return fout(500, `Klanten niet te lezen: ${klanten.error}`);
    const huidig = await leesKanaalKeuzes(db, klanten.ids);
    if (huidig.error) return fout(500, `Keuzes niet te lezen: ${huidig.error}`);
    const kaart = new Map<string, TelbareKeuze>();
    for (const [id, perKanaal] of huidig.keuzes) {
      const k = perKanaal[kanaal];
      if (k) kaart.set(id, { sjabloon: "standaard", blokken: k.blokken });
    }
    const ookEigen = body.ookEigen === true;
    const telling = telProefrun(klanten.ids, kaart, "standaard", ookEigen);
    if (body.proef === true) return { status: 200, body: { proef: true, kanaal, kanaalNaam: KANAAL_NAAM[kanaal], ...telling } };
    const f = await schrijfKanaalBureaustandaard(db, { agencyId: bureau, kanaal, blokken, door: user?.id ?? null });
    if (f?.soort === "kan_niet") return { status: 409, body: { error: f.melding } };
    if (f) return fout(500, `Opslaan mislukt: ${f.melding}`);
    if (telling.teOverschrijven.length > 0) {
      const naar = new Map(telling.teOverschrijven.map((id) => [id, bureau] as const));
      const g = await schrijfKanaalKeuzes(db, telling.teOverschrijven.map((id) => ({ clientId: id, kanaal, volgen: true })), { bureauVan: naar, door: user?.id ?? null });
      if (g) {
        return {
          status: g.soort === "kan_niet" ? 409 : 500,
          body: { opgeslagen: true, kanaal, ...telling, overschreven: 0, error: `De standaard is opgeslagen, de klanten met een eigen indeling niet: ${g.melding}` },
        };
      }
    }
    return { status: 200, body: { opgeslagen: true, kanaal, ...telling, overschreven: telling.teOverschrijven.length } };
  }

  if (user) {
    const w = weigeringVoorKeuzes(user, [clientId], bureauVan);
    if (w) return fout(w.status, w.error);
  }
  if (!volgen) {
    if (!bureau) return fout(400, "Een eigen indeling kan alleen bij een klant van een bureau");
    const pakket = await pakketMag(db, bureau);
    if (pakket) return pakket;
  }
  const f = await schrijfKanaalKeuzes(db, [volgen ? { clientId, kanaal, volgen: true } : { clientId, kanaal, blokken }], { bureauVan, door: user?.id ?? null });
  if (f?.soort === "kan_niet") return { status: 409, body: { error: f.melding } };
  if (f) return fout(500, `Opslaan mislukt: ${f.melding}`);
  return { status: 200, body: { opgeslagen: 1, kanaal } };
}
