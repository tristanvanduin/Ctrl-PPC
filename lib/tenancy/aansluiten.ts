// =====================================================================
// Wat er na het bevestigen of inloggen gebeurt met een account zonder bureau. Eén beslissing, server-side, in
// POST /api/aanmelden/bureau. Besluit eigenaar (10 december 2026), punt 2, 3 en 6:
//
//   - Staat er een uitnodiging open voor dit (bevestigde) adres, dan stelt de app geen domeinvraag en geen vraag naar
//     een bureaunaam: hij gaat naar /auth/uitnodiging ("uitnodiging_open"), waar hij met één klik accepteert en lid
//     wordt, zonder eigen bureau. Review 10 december 2026: niet STIL aannemen. Iedereen kan zelf een bureau starten
//     en daar elk adres uitnodigen; wie zich later zelf aanmeldt, werd dan zonder enig scherm lid van een onbekend
//     bureau (en zette daar misschien zijn Google Ads-koppeling neer). Het scherm noemt het bureau en de rol, en
//     biedt "Eigen bureau maken" (nieuwBureau) voor wie dat bureau niet kent. TER BEVESTIGING VAN DE EIGENAAR: het
//     besluit zei "wordt aan dat bureau gekoppeld"; dit is die koppeling met één klik ervoor.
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
// zodat de browser hem na het inloggen de popup met zijn uitnodigingen kan tonen (besluit eigenaar 11 december 2026;
// lib/tenancy/aanmelden-browser.ts, components/layout/uitnodiging-popup.tsx).
//
// Zonder migratie 139 (LidDb.beschikbaar() false): geen uitnodigingen, geen domeinvraag; wel de naamvraag
// (die heeft geen tabel nodig). Toets: lib/tenancy/__lidmaatschap_test.ts.
// =====================================================================

import {
  AANMELD_MELDINGEN, richtBureauIn, valideerBureaunaam,
  type AanmeldDb, type AanmeldInvoer, type AanmeldKader, type AanmeldUitkomst,
} from "./aanmelden";
import { bureauVoorDomein, openUitnodigingenVoor, type LidDb } from "./lidmaatschap";
import { bureaunaamUitDomein } from "./maildomein";

export interface AansluitInvoer extends Omit<AanmeldInvoer, "bureaunaam"> {
  email: string | null;
  /** created_at van het account; voor de uitnodigingen van een bureau dat nog niet is vrijgegeven (lidmaatschap.ts). */
  accountSinds?: string | null;
  /** user_metadata.bureau_naam (accounts van vóór deze bouw), ongecontroleerd. */
  metaBureaunaam: unknown;
  /** De body: de naam uit het scherm "Hoe heet je bureau?", ongecontroleerd. */
  bureaunaam: unknown;
  /**
   * De gebruiker koos "Nee, nieuw bureau" of "Eigen bureau maken": uit de body, of onthouden in app_metadata
   * (nieuw_bureau_gekozen, gezet door de route), zodat de domeinvraag bij de volgende login niet terugkomt.
   */
  nieuwBureau: boolean;
}

export type AansluitUitkomst =
  | AanmeldUitkomst
  | { status: 200; uitkomst: "uitnodiging_open"; openUitnodigingen: number }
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
  const wie = { userId: invoer.userId, email: invoer.email, emailBevestigd: invoer.emailBevestigd, accountSinds: invoer.accountSinds };
  const naarRicht = (naam: unknown) => richtBureauIn(db, { ...invoer, bureaunaam: naam }, kader, nu);

  if (stand.isPlatform || stand.rol !== null || stand.bureaus.length > 0) {
    const uit = await naarRicht(invoer.bureaunaam ?? invoer.metaBureaunaam);
    if ("uitkomst" in uit && uit.uitkomst === "niet_nodig") {
      return { status: 200, uitkomst: "niet_nodig", openUitnodigingen: metLid ? (await openUitnodigingenVoor(lid, wie, nu)).length : 0 };
    }
    return uit;
  }

  // Een vers account. Eerst de open uitnodigingen (punt 2): naar het acceptatiescherm, geen eigen bureau, geen vragen.
  // Behalve als hij daar "Eigen bureau maken" koos (nieuwBureau).
  if (metLid && !invoer.nieuwBureau) {
    const open = await openUitnodigingenVoor(lid, wie, nu);
    if (open.length > 0) return { status: 200, uitkomst: "uitnodiging_open", openUitnodigingen: open.length };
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
