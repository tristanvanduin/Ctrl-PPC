// =====================================================================
// Klanttoegang voor routes die het klant-id NIET rechtstreeks in de querystring krijgen.
//
// WAAROM DIT NAAST vereisKlantToegangUitBody STAAT
//
// De poortwachter (middleware.ts) toetst alleen client_id en clientId in de querystring. Drie
// soorten verzoeken vallen daar buiten, en die gebruiken achter de poort de service-rol:
//
//   1. Het id van een RIJ (een rapport, een second-opinion-run): de klant staat in die rij, niet
//      in het verzoek. Zonder opzoeken kon wie een id kende een PDF laten maken van een rapport
//      van een ander bureau (Supabase-veiligheidsonderzoek 5 december 2026, punt A3).
//   2. Een Google Ads-klantnummer (customerId): dat IS een klant-id, alleen zonder het voorvoegsel
//      gads-. De poortwachter herkent het niet, en de route haalde live cijfers op onder de
//      MCC-koppeling van het platform.
//   3. Een Meta-advertentieaccount (adAccountId): ook dat wijst een klant aan, via meta_connections.
//      De route las er met het platformtoken de cijfers van, voor elk account dat het token zag.
//   4. Een LIJST klant-id's (clientIds, customerIds) voor de feed en het scorebord. Daar weigeren
//      we niet maar filteren we: de browser stuurt de klantenlijst die hij heeft, en één klant
//      buiten de scope hoort de rest niet leeg te maken.
//
// Alle vier komen terecht in dezelfde toets als de body-routes, met hetzelfde recht dat de
// middleware voor het pad eist. lib/__klanttoegang_routes_test.ts eist dat elke route die zo'n id
// leest een van deze hulpjes aanroept.
// =====================================================================

import type { SupabaseClient } from "@supabase/supabase-js";
import { ALL_CLIENTS, canAccessClient, type Capability } from "./roles";
import { requireCapability, vereisKlantToegangUitBody } from "./server";
import { authAfgedwongen } from "./afdwingen";

/**
 * Het klant-id bij een Google Ads-klantnummer. De echte klanten heten gads-<klantnummer>
 * (accounts.client_id = 'gads-' || external_id); de demoklanten hebben geen klantnummer en worden
 * met hun eigen id opgevraagd (demo-greentech, de geo-clones). Een al voorgevoegd nummer blijft
 * gelijk, zodat gads-gads- nooit ontstaat.
 */
export function klantIdVanGoogleKlant(customerId: string): string {
  const kaal = customerId.trim().replace(/^gads-/, "");
  return kaal.startsWith("demo-") ? kaal : `gads-${kaal}`;
}

/**
 * Recht en scope voor een route die het id van een RIJ krijgt: eerst de client_id van die rij
 * ophalen, dan dezelfde toets als vereisKlantToegangUitBody (inclusief de CRON_SECRET-doorgang en
 * de uitzondering als de controle niet afgedwongen wordt).
 *
 * Een rij die niet bestaat of niet te lezen is, geeft dezelfde 403 als een rij van een ander
 * bureau: of een rapport bestaat maar niet van jou is, hoort een weigering niet te verklappen.
 * Een leesfout (bijvoorbeeld een id dat geen uuid is) telt daarom als "geen klant", niet als 500.
 */
export async function vereisKlantToegangVoorRij(
  request: Request,
  capability: Capability,
  db: SupabaseClient | null,
  tabel: string,
  rijId: string | null | undefined,
): Promise<Response | null> {
  let clientId: string | null = null;
  if (db && rijId) {
    const { data } = await db.from(tabel).select("client_id").eq("id", rijId).maybeSingle();
    const waarde = (data as { client_id?: unknown } | null)?.client_id;
    clientId = typeof waarde === "string" && waarde ? waarde : null;
  }
  return vereisKlantToegangUitBody(request, capability, clientId);
}

/**
 * Een lijst klant-id's teruggebracht tot wat deze gebruiker mag zien, of een 401/403 als hij het
 * recht zelf niet heeft. `naarKlantId` zet een ander soort id (een Google-klantnummer) om naar het
 * klant-id waarop getoetst wordt; de uitkomst bevat de ids zoals ze binnenkwamen.
 *
 * Geen CRON_SECRET-doorgang: de lijstroutes hebben geen interne aanroeper, alleen de browser.
 */
export async function toegestaneKlanten(
  capability: Capability,
  ids: readonly string[],
  naarKlantId: (id: string) => string = (id) => id,
): Promise<Response | string[]> {
  if (!authAfgedwongen()) return [...ids];
  const user = await requireCapability(capability);
  if (user instanceof Response) return user;
  return ids.filter((id) => canAccessClient(user.scope, naarKlantId(id)));
}

/** Een Meta-accountnummer zonder het voorvoegsel act_: zo vergelijken de opgeslagen en de gevraagde. */
export function kaalMetaAccount(adAccountId: string): string {
  return adAccountId.trim().replace(/^act_/, "");
}

/**
 * Recht en scope voor een Meta-advertentieaccount: de klanten die het account in meta_connections
 * gekoppeld hebben, en of de gebruiker er minstens een van mag zien. Een account dat aan geen
 * enkele klant hangt, wordt geweigerd: dan is er niemand van wie het is, en het platformtoken ziet
 * ook accounts van bureaus die hier niets mee te maken hebben.
 *
 * Geen CRON_SECRET-doorgang: geen interne aanroeper leest Meta-cijfers via deze route (de sync
 * gaat via lib/sync/kanaal-runs.ts). Wel dezelfde uitzondering als de middleware als de controle
 * niet afgedwongen wordt.
 */
export async function vereisKlantToegangVoorMetaAccount(
  capability: Capability,
  db: SupabaseClient | null,
  adAccountId: string | null | undefined,
): Promise<Response | null> {
  if (!authAfgedwongen()) return null;
  const weiger = () => Response.json({ error: "Onvoldoende rechten" }, { status: 403 });
  const kaal = adAccountId ? kaalMetaAccount(adAccountId) : "";
  if (!db || !kaal) {
    const user = await requireCapability(capability);
    return user instanceof Response ? user : weiger();
  }
  const { data } = await db.from("meta_connections").select("client_id").in("ad_account_id", [kaal, `act_${kaal}`]);
  const klanten = ((data ?? []) as Array<{ client_id?: unknown }>)
    .map((r) => (typeof r.client_id === "string" ? r.client_id : ""))
    .filter(Boolean);
  const mag = await toegestaneKlanten(capability, klanten);
  if (mag instanceof Response) return mag;
  return mag.length > 0 ? null : weiger();
}

/**
 * De Meta-accounts uit een lijst die deze gebruiker mag zien: alleen accounts die gekoppeld zijn
 * aan een klant in zijn scope. Het platformtoken ziet elk account dat het token mag lezen, ook van
 * andere bureaus; de platformbeheerder (ALL_CLIENTS) ziet de hele lijst, zoals voorheen iedereen.
 */
export async function toegestaneMetaAccounts<T extends { id: string }>(
  capability: Capability,
  db: SupabaseClient | null,
  accounts: readonly T[],
): Promise<Response | T[]> {
  if (!authAfgedwongen()) return [...accounts];
  const user = await requireCapability(capability);
  if (user instanceof Response) return user;
  if (user.scope === ALL_CLIENTS) return [...accounts];
  if (!db || user.scope.length === 0) return [];
  const { data } = await db.from("meta_connections").select("client_id, ad_account_id").in("client_id", [...user.scope]);
  const eigen = new Set(
    ((data ?? []) as Array<{ client_id?: unknown; ad_account_id?: unknown }>)
      .filter((r) => typeof r.client_id === "string" && canAccessClient(user.scope, r.client_id))
      .map((r) => (typeof r.ad_account_id === "string" ? kaalMetaAccount(r.ad_account_id) : ""))
      .filter(Boolean),
  );
  return accounts.filter((a) => eigen.has(kaalMetaAccount(a.id)));
}
