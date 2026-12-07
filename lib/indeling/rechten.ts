// Wie een sjabloon mag kiezen, voor welke klant. Zuiver, zodat de route en de test dezelfde regel
// lezen (lib/indeling/__indeling_rechten_test.ts).
//
// Drie toetsen, alle drie nodig:
//   1. het recht settings:write. Een meekijker (viewer) heeft het niet, en ziet de voorstelbalk ook
//      niet; de route weigert hem hoe dan ook, want een verborgen knop is geen slot.
//   2. de klant valt in de scope van de gebruiker (lib/auth/scope.ts: de klanten van zijn eigen
//      bureaus, of zijn toegewezen klanten).
//   3. het bureau van de klant is een eigen bureau (lib/auth/bureaugrens.ts). De scope dekt dit
//      vandaag al voor een organisatiebrede rol, maar de schrijfactie gebruikt de service-rol, en
//      dan hoort de bureaugrens er zelf te staan en niet af te hangen van hoe de scope ooit wordt
//      afgeleid. Een klant zonder bureau valt buiten elk bureau: alleen het platform raakt hem aan.
//
// Eén klant die niet mag, weigert de hele aanvraag. Een half doorgevoerde bulkwijziging is lastiger
// te zien dan een 403 (zelfde keuze als de segmentatie in app/api/admin/segmentatie).

import { can, canAccessClient, type ClientScope, type Role } from "@/lib/auth/roles";
import { magBureau } from "@/lib/auth/bureaugrens";
import { kiesBureau } from "./keuze-opslag";

export interface IndelingGebruiker {
  id: string;
  role: Role | null;
  scope: ClientScope;
  agencyIds: string[];
  isPlatform: boolean;
}

export type Weigering = { status: 403; error: string } | null;

/**
 * Null als alles mag, anders de weigering. `bureauVan` geeft het bureau (accounts.agency_id) per
 * klant; een klant die er niet in staat, heeft geen bureau.
 */
export function weigeringVoorKeuzes(
  user: IndelingGebruiker,
  clientIds: readonly string[],
  bureauVan: ReadonlyMap<string, string | null>,
): Weigering {
  if (!can(user.role, "settings:write")) return { status: 403, error: "Onvoldoende rechten" };
  // De klant bij naam: in de bulklijst weigert één rij de hele aanvraag, en dan moet je zien welke.
  // Het id stuurde de aanvrager zelf mee, dus het zegt hem niets nieuws.
  const weiger = (id: string) => ({ status: 403 as const, error: `Onvoldoende rechten voor klant ${id}` });
  for (const id of clientIds) {
    if (!canAccessClient(user.scope, id)) return weiger(id);
    if (!magBureau(user, bureauVan.get(id) ?? null)) return weiger(id);
  }
  return null;
}

/**
 * Het bureau waarop de toets en de opslag voor één klant draaien: POST /api/indeling/sjabloon en de
 * herstelknop (lib/indeling/versies-server.ts), één regel. Een klant met accounts in meer bureaus: het
 * eerste bureau dat NIET van de gebruiker is (dan weigert weigeringVoorKeuzes), anders kiesBureau,
 * hetzelfde bureau dat leesKeuzes gebruikt. undefined: de klant heeft geen accountrij.
 */
export function bureauVoorToets(
  user: Pick<IndelingGebruiker, "id" | "isPlatform" | "agencyIds"> | null,
  lijst: readonly (string | null)[] | undefined,
): string | null | undefined {
  if (!lijst) return undefined;
  const vreemd = user ? lijst.find((b) => !magBureau(user, b)) : undefined;
  return vreemd !== undefined ? vreemd : kiesBureau(lijst);
}

/** Mag deze gebruiker de lijst van dit bureau zien en bewerken? Recht plus bureaugrens. */
export function magBureauIndelen(user: IndelingGebruiker, agencyId: string | null | undefined): boolean {
  return can(user.role, "settings:write") && magBureau(user, agencyId);
}

/**
 * De bureaustandaard opslaan (fase 5): het recht indeling:bureau (alleen admin) en de bureaugrens.
 * settings:write alleen is niet genoeg: de standaard verandert het Overzicht van ELKE klant van het
 * bureau die geen eigen keuze heeft, en met "ook toepassen" ook van die met een eigen keuze. Dat is
 * een besluit voor het bureau, niet voor wie één klant bijhoudt. Het pakket (Growth+) toetst de route.
 */
export function weigeringVoorBureaustandaard(user: IndelingGebruiker, agencyId: string | null | undefined): Weigering {
  if (!can(user.role, "indeling:bureau")) return { status: 403, error: "Alleen een beheerder van het bureau kan de bureaustandaard opslaan" };
  if (!magBureau(user, agencyId)) return { status: 403, error: "Onvoldoende rechten voor dit bureau" };
  return null;
}
