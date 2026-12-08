/**
 * Welke klanten in de zijbalk (en op Klanten, Portfolio, Vandaag, palet) staan.
 *
 * De selectie (app_settings.visible_client_ids) is een PLATFORMCURATIE: één globale rij die alleen
 * het platform mag schrijven (write-policy, alleenPlatform). De server geeft hem dus alleen aan het
 * platform mee (GET /api/klanten, zichtbareIds); een bureaugebruiker krijgt null en ziet al zijn
 * klanten. Een klant die na de laatste opslag van de selectie is aangemaakt, telt de server als
 * zichtbaar (lib/tenancy/klanten.ts). Geen localStorage meer: alles komt uit de winkel in
 * lib/clients.ts.
 */

import { getAllClients, klantenStand, laadKlanten, zetZichtbareIds, zichtbareIdsUit, type Client } from "./clients";
import { dbUpsert } from "./data-access/client-write";

export function getVisibleClientIds(): string[] {
  return zichtbareIdsUit(klantenStand(), getAllClients());
}

/**
 * Sla de selectie op (alleen het platform; voor anderen geeft de server een 403). Bij een fout
 * herlaadt de winkel, zodat het scherm de werkelijke stand toont, en gooit hij de fout door.
 */
export async function setVisibleClientIds(ids: string[]): Promise<void> {
  zetZichtbareIds(ids);
  const { error } = await dbUpsert("app_settings", null, {
    key: "visible_client_ids",
    value: ids,
    updated_at: new Date().toISOString(),
  });
  if (error) {
    await laadKlanten({ forceer: true });
    throw new Error(error.message);
  }
}

export function getVisibleClients(): Client[] {
  const ids = new Set(getVisibleClientIds());
  return getAllClients().filter((c) => ids.has(c.id));
}
