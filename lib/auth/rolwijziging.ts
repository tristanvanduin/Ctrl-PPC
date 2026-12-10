// =====================================================================
// Wat een rolwijziging in Beheer (PATCH /api/admin/users) mag en doet, als pure beslissing. Uit de route gehaald
// na de review van 10 december 2026 (uitnodigen en aansluiten), zodat de twee blokkerende fouten een test hebben:
//
//   B1  Een beheerder kon zichzelf in een ANDER bureau hogere rechten geven. De grens liet "jezelf" altijd door,
//       magAdminToekennen keek naar de rol uit user_roles, en de rol werd in AL zijn lidmaatschappen gezet. Admin in
//       A en meekijker in B: met A actief zichzelf admin maken, en dan was hij ook admin in B.
//   B2  Elke rol- of klantwijziging verwijderde het lidmaatschap en zette een kaal nieuw neer (het scherm stuurde
//       het bureau altijd mee): weg waren rol per bureau, uitgenodigd_door, via en created_at (punt 5 van het
//       besluit), en bij iemand met meer bureaus de andere lidmaatschappen.
//
// De regels:
//   - Het doel valt helemaal binnen de eigen bureaus, OOK als het om jezelf gaat (doelHeelBinnenEigenBureaus).
//   - De rol geldt in één bureau (rolBureau). Bij één lidmaatschap is dat dat bureau; bij meer moet het genoemd zijn
//     of het actieve bureau van de beheerder zijn. Admin toekennen: alleen als de rol IN dat bureau al admin is, of
//     door het platform.
//   - user_roles alleen bij hoogstens één lidmaatschap (na de wijziging), of zonder migratie 139 (geen rol per bureau).
//     Eén uitzondering (tweede controle, 10 december 2026): wie in user_roles admin is en na de wijziging in GEEN
//     bureau meer admin is, krijgt in user_roles de nieuwe rol. Anders bleef app_role() 'admin' (policy 084 leest dan
//     platform_beheerders, en de platformbrede laatste-admin-telling telde hem mee) voor iemand die nergens admin is.
//     Dat kan alleen als elk lidmaatschap een eigen rol heeft (een lege rol volgt user_roles en is dan admin), dus
//     verandert er in geen enkel bureau iets aan zijn rechten.
//   - De bureau-kiezer (agencyId): al lid -> niets; geen bureau -> lid worden; precies één ander bureau en het platform
//     -> verplaatsen; anders toevoegen. Nooit een lidmaatschap van een ander bureau weghalen.
// =====================================================================

import { doelHeelBinnenEigenBureaus, magBureau, type Beheerder, type Doelgebruiker } from "./bureaugrens";
import { normalizeRole, type Role } from "./roles";

export interface RolwijzigingInvoer {
  rol: Role;
  /** Van de bureau-kiezer: lid maken van / verplaatsen naar dit bureau. */
  agencyId?: string;
  /** Het bureau waarin de rol geldt (het scherm geeft door wat GET als rolBureau gaf). */
  rolBureau?: string;
}

export interface Lidmaatschap { agencyId: string; rol: Role | null }

export interface RolwijzigingStand {
  doel: Doelgebruiker;
  /** De lidmaatschappen van het doel, met de rol per bureau (null: leeg, de rol uit user_roles). */
  leden: readonly Lidmaatschap[];
  /** Bestaat user_agencies.rol (migratie 139)? */
  metRolPerBureau: boolean;
  globaleRol: Role | null;
}

export type BureauActie = { soort: "niets" } | { soort: "toevoegen"; agencyId: string } | { soort: "verplaatsen"; van: string; naar: string };

export type Rolplan =
  | { fout: { status: 400 | 403; error: string } }
  | {
      fout: null;
      bureau: BureauActie;
      /** Lid maken van het eigen bureau van de beheerder (een doel zonder bureau, alleen het platform). */
      koppelAanEigen: boolean;
      /** user_roles bijwerken naar de nieuwe rol? */
      globaal: boolean;
      /** user_agencies.rol bijwerken in precies dit bureau (null: niet). */
      lidRolIn: string | null;
      /** Bureaus waar hij na de wijziging geen admin meer is (voor de laatste-admin-toets). */
      verloren: string[];
      /** Verliest hij admin in user_roles? */
      globaalWeg: boolean;
    };

const ONVOLDOENDE = { status: 403 as const, error: "Onvoldoende rechten" };
const ALLEEN_PLATFORM_ADMIN = { status: 403 as const, error: "Alleen een platformbeheerder mag adminrechten toekennen" };

export function planRolwijziging(auth: Beheerder, invoer: RolwijzigingInvoer, stand: RolwijzigingStand): Rolplan {
  if (!doelHeelBinnenEigenBureaus(auth, stand.doel)) return { fout: ONVOLDOENDE };
  const agencyId = invoer.agencyId?.trim() || undefined;
  const gevraagd = invoer.rolBureau?.trim() || undefined;
  if (agencyId && !magBureau(auth, agencyId)) return { fout: ONVOLDOENDE };
  if (gevraagd && !magBureau(auth, gevraagd)) return { fout: ONVOLDOENDE };

  const huidige = stand.leden.map((l) => l.agencyId);
  const rolBureau = gevraagd ?? agencyId ?? (huidige.length === 1 ? huidige[0] : huidige.find((b) => auth.agencyIds.includes(b)));
  if (huidige.length > 1 && !rolBureau) return { fout: { status: 400, error: "Kies het bureau waarin de rol geldt" } };
  if (rolBureau && rolBureau !== agencyId && !huidige.includes(rolBureau)) {
    return { fout: { status: 400, error: "Deze gebruiker is geen lid van dat bureau" } };
  }
  const rolIn = (b: string) => normalizeRole(stand.leden.find((l) => l.agencyId === b)?.rol) ?? stand.globaleRol;
  const huidigeRol = rolBureau && huidige.includes(rolBureau) ? rolIn(rolBureau) : stand.globaleRol;
  // Admin toekennen: alleen het platform, of de rol IN dat bureau is al admin (een bureauwissel van een collega-admin).
  if (invoer.rol === "admin" && huidigeRol !== "admin" && !auth.isPlatform) return { fout: ALLEEN_PLATFORM_ADMIN };

  let bureau: BureauActie = { soort: "niets" };
  if (agencyId && !huidige.includes(agencyId)) {
    bureau = huidige.length === 1 && auth.isPlatform ? { soort: "verplaatsen", van: huidige[0], naar: agencyId } : { soort: "toevoegen", agencyId };
  }
  const naBureaus = bureau.soort === "verplaatsen" ? [bureau.naar] : bureau.soort === "toevoegen" ? [...huidige, bureau.agencyId] : huidige;
  const koppelAanEigen = !agencyId && huidige.length === 0 && auth.agencyIds.length > 0;
  const lidRolIn = stand.metRolPerBureau && rolBureau && naBureaus.includes(rolBureau) ? rolBureau : null;
  // De rol per bureau na de wijziging (een nieuw lidmaatschap via de kiezer heeft nog geen eigen rol: user_roles).
  const rolNa = (b: string) => (b === lidRolIn ? invoer.rol : normalizeRole(stand.leden.find((l) => l.agencyId === b)?.rol) ?? stand.globaleRol);
  const nergensMeerAdmin = stand.metRolPerBureau && stand.globaleRol === "admin" && invoer.rol !== "admin" &&
    naBureaus.length > 0 && naBureaus.every((b) => rolNa(b) !== "admin");
  const globaal = !stand.metRolPerBureau || naBureaus.length + (koppelAanEigen ? 1 : 0) <= 1 || nergensMeerAdmin;

  const verloren: string[] = [];
  if (rolBureau && huidige.includes(rolBureau) && rolIn(rolBureau) === "admin" && invoer.rol !== "admin") verloren.push(rolBureau);
  if (bureau.soort === "verplaatsen" && rolIn(bureau.van) === "admin" && !verloren.includes(bureau.van)) verloren.push(bureau.van);

  return {
    fout: null,
    bureau,
    koppelAanEigen,
    globaal,
    lidRolIn,
    verloren,
    globaalWeg: globaal && stand.globaleRol === "admin" && invoer.rol !== "admin",
  };
}
