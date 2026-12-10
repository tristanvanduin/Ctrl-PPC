// =====================================================================
// Wat er na het bevestigen of inloggen gebeurt met een account zonder bureau. Eén beslissing, server-side, in
// POST /api/aanmelden/bureau. Besluit eigenaar (10 december 2026), punt 2, 3 en 6:
//
//   - Staat er een uitnodiging open voor dit (bevestigde) adres, dan wordt hij aan dat bureau gekoppeld en krijgt
//     hij GEEN eigen bureau, en ook geen vraag naar een bureaunaam ("lid_via_uitnodiging").
//   - Heeft hij een zakelijk domein en is er precies één bureau met een beheerder op dat domein, dan vraagt de
//     app "Hoor je bij <bureau>? Vraag toegang aan" of "Nee, nieuw bureau" ("keuze_domein"). Nooit automatisch.
//     Wacht hij op een besluit, dan "wacht_op_bureau".
//   - Anders, of na "Nee, nieuw bureau": één scherm "Hoe heet je bureau?", voorgevuld uit het e-maildomein
//     ("naam_nodig" met een voorstel), en daarna het eigen bureau (richtBureauIn, ongewijzigd).
//   "Alleen wanneer het logisch is om de vraag te stellen": geen naamvraag bij een uitnodiging, een open
//   uitnodiging of een aansluitverzoek. Een account van vóór deze bouw met bureau_naam in user_metadata krijgt de
//   vraag ook niet: die naam gaf hij al op.
//
// Wie al een rol of bureau heeft, gaat naar richtBureauIn ("niet_nodig", of de eigen halve inrichting afmaken);
// open uitnodigingen worden voor hem NIET automatisch aangenomen (punt 1b: hij accepteert zelf), alleen geteld,
// zodat de browser hem naar /auth/uitnodiging kan sturen.
//
// Zonder migratie 139 (LidDb.beschikbaar() false): geen uitnodigingen, geen domeinvraag; wel de naamvraag
// (die heeft geen tabel nodig). Toets: lib/tenancy/__lidmaatschap_test.ts.
// =====================================================================

import {
  AANMELD_MELDINGEN, richtBureauIn, valideerBureaunaam,
  type AanmeldDb, type AanmeldInvoer, type AanmeldKader, type AanmeldUitkomst,
} from "./aanmelden";
import { accepteerUitnodiging, bureauVoorDomein, openUitnodigingenVoor, type LidDb } from "./lidmaatschap";
import { bureaunaamUitDomein } from "./maildomein";

export interface AansluitInvoer extends Omit<AanmeldInvoer, "bureaunaam"> {
  email: string | null;
  /** user_metadata.bureau_naam (accounts van vóór deze bouw), ongecontroleerd. */
  metaBureaunaam: unknown;
  /** De body: de naam uit het scherm "Hoe heet je bureau?", ongecontroleerd. */
  bureaunaam: unknown;
  /** De body: de gebruiker koos "Nee, nieuw bureau" (of kreeg de domeinvraag niet). */
  nieuwBureau: boolean;
}

export type AansluitUitkomst =
  | AanmeldUitkomst
  | { status: 200; uitkomst: "lid_via_uitnodiging"; bureaus: string[] }
  | { status: 200; uitkomst: "keuze_domein"; bureau: string }
  | { status: 200; uitkomst: "wacht_op_bureau"; bureau: string }
  | { status: 200; uitkomst: "naam_nodig"; voorstel: string }
  | { status: 200; uitkomst: "niet_nodig"; openUitnodigingen: number };

export async function beslisAanmelding(
  db: AanmeldDb, lid: LidDb, invoer: AansluitInvoer, kader: AanmeldKader, nu: Date = new Date(),
): Promise<AansluitUitkomst> {
  if (!invoer.emailBevestigd) return { status: 403, error: AANMELD_MELDINGEN.nietBevestigd };
  const stand = await db.stand(invoer.userId);
  const metLid = await lid.beschikbaar();
  const wie = { userId: invoer.userId, email: invoer.email, emailBevestigd: invoer.emailBevestigd };
  const naarRicht = (naam: unknown) => richtBureauIn(db, { ...invoer, bureaunaam: naam }, kader, nu);

  if (stand.isPlatform || stand.rol !== null || stand.bureaus.length > 0) {
    const uit = await naarRicht(invoer.bureaunaam ?? invoer.metaBureaunaam);
    if ("uitkomst" in uit && uit.uitkomst === "niet_nodig") {
      return { status: 200, uitkomst: "niet_nodig", openUitnodigingen: metLid ? (await openUitnodigingenVoor(lid, wie, nu)).length : 0 };
    }
    return uit;
  }

  // Een vers account. Eerst de open uitnodigingen (punt 2): aangenomen, geen eigen bureau, geen vragen.
  if (metLid) {
    const open = await openUitnodigingenVoor(lid, wie, nu);
    if (open.length > 0) {
      const bureaus: string[] = [];
      for (const u of open) {
        const r = await accepteerUitnodiging(lid, wie, { id: u.id }, nu);
        if (r.status === 200) bureaus.push(r.agencyId);
      }
      if (bureaus.length > 0) return { status: 200, uitkomst: "lid_via_uitnodiging", bureaus };
    }
  }

  // Zonder uitnodiging alleen voor een account uit "Account aanmaken" (richtBureauIn geeft dan de 403), en
  // alleen als aanmelden open staat: eerst die poorten, dan pas vragen stellen.
  if (!invoer.zelfAangemeld || !kader.aanmeldenOpen || kader.maxPerDag <= 0 ||
      typeof invoer.voorwaardenVersie !== "string" || invoer.voorwaardenVersie !== kader.voorwaardenVersie) {
    return naarRicht(invoer.bureaunaam);
  }

  if (metLid) {
    const verzoek = await lid.openVerzoekVan(invoer.userId);
    if (verzoek) return { status: 200, uitkomst: "wacht_op_bureau", bureau: (await lid.bureauNaam(verzoek.agencyId)) ?? "" };
    if (!invoer.nieuwBureau) {
      const bureau = await bureauVoorDomein(lid, wie);
      if (bureau) return { status: 200, uitkomst: "keuze_domein", bureau: bureau.name };
    }
  }

  const naam = valideerBureaunaam(invoer.bureaunaam) ?? valideerBureaunaam(invoer.metaBureaunaam);
  if (naam === null) {
    // Een naam die wel is meegestuurd maar niet deugt: de melding van richtBureauIn. Niets meegestuurd: de vraag.
    if (invoer.bureaunaam !== undefined && invoer.bureaunaam !== null && invoer.bureaunaam !== "") return naarRicht(invoer.bureaunaam);
    return { status: 200, uitkomst: "naam_nodig", voorstel: bureaunaamUitDomein(invoer.email) };
  }
  return naarRicht(naam);
}
