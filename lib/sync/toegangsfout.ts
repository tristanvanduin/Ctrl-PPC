// Is deze sync mislukt omdat de TOEGANG weg is? Eén vraag, vier kanalen.
//
// WAAROM (kettingtest, december 2026, docs/kettingtest.md). Een verlopen of ingetrokken token gaf
// bij Google een sync_runs-rij met "API fetch failed: ..." en verder niets: client_sync_status
// bleef op "success"/"fresh", de badge op groen "Cijfers actueel", de bureaukoppeling op "actief".
// Bij Meta, LinkedIn en Microsoft zette een token dat MIDDEN in de run verliep de koppeling terug
// op "active". "Opnieuw koppelen" stond nergens waar een mens kijkt.
//
// HOE. Op onze EIGEN foutteksten, niet op HTTP-objecten: de getters en syncs zetten de status al in
// de melding (lib/api/google-oauth.ts "token refresh failed: <body>", lib/api/google-ads.ts
// "Google Ads API error (<status>)", lib/meta/sync.ts graphFout "(code <n>)", lib/linkedin/sync.ts
// "status <n>", lib/microsoft/api.ts "Microsoft API <status> op <pad>"), plus de gedocumenteerde
// codes van de platforms. Een type door dertig getters trekken is geen kleine reparatie.
//
// TWEE SOORTEN, en het verschil telt:
//   token_ingetrokken  het token zelf is dood (invalid_grant, Meta 190/102, een geweigerde refresh).
//                      Dat gaat over het BUREAUtoken: opnieuw koppelen is de enige oplossing.
//   geweigerd          het platform weigert deze aanroep als niet-geauthenticeerd (401,
//                      UNAUTHENTICATED, AuthenticationTokenExpired). Ook "opnieuw koppelen", maar
//                      niet zeker genoeg om de bureaukoppeling zelf op "verlopen" te zetten.
// Bewust GEEN toegangsfout: 403/PERMISSION_DENIED (een rechtenprobleem op één account; opnieuw
// koppelen lost dat niet op), 429, Meta code 17/200/10, invalid_client (de productconfiguratie,
// niet het bureautoken), een leeg antwoord.
//
// De exacte live-teksten van de platforms zijn pas met een echte koppeling te bewijzen; de
// kettingtests bewijzen dat ONZE teksten herkend worden en dat de keten daarna klopt.

import type { SupabaseClient } from "@supabase/supabase-js";
import { markeerKoppelingVerlopen } from "@/lib/tenancy/koppelingen";
import type { CredentialBron } from "@/lib/tenancy/credentials";

export type Toegangsfout = "token_ingetrokken" | "geweigerd";

/** De waarde in client_sync_status.last_sync_status en freshness_status. Geen CHECK op die kolommen
 *  (gelezen 7 december 2026), dus geen migratie nodig. */
export const TOEGANG_VERLOPEN = "toegang_verlopen";

const INGETROKKEN: readonly RegExp[] = [
  /invalid_grant/i,
  /\(code 190\)/,
  /\(code 102\)/,
  /error validating access token/i,
  /token-refresh faalde/i,
];

const GEWEIGERD: readonly RegExp[] = [
  /Google Ads API error \(401\)/,
  /Google Ads API error \(stream 401\)/,
  /UNAUTHENTICATED/,
  /status 401\b/,
  /Microsoft API 401\b/,
  /AuthenticationTokenExpired/i,
  /InvalidCredentials/i,
];

// Google geeft ook 401 UNAUTHENTICATED voor een AuthenticationError die over het KLANTaccount gaat,
// niet over het token: CUSTOMER_NOT_FOUND (het customer_id in de klantinstellingen klopt niet).
// Opnieuw koppelen lost dat niet op, dus geen toegangsfout: een gewone failed met de melding
// (review kettingtest, december 2026). NOT_ADS_USER (het Google-account achter het token heeft geen
// Ads-toegang) blijft WEL "geweigerd": daar is opnieuw koppelen met het goede account de oplossing.
// Welke subcodes live voorkomen, is alleen met een echte koppeling te zien (docs/kettingtest.md §8).
const GEEN_TOEGANGSFOUT: readonly RegExp[] = [
  /CUSTOMER_NOT_FOUND/,
];

export function toegangsfout(melding: string | null | undefined): Toegangsfout | null {
  const m = String(melding ?? "");
  if (!m.trim()) return null;
  if (GEEN_TOEGANGSFOUT.some((p) => p.test(m))) return null;
  if (INGETROKKEN.some((p) => p.test(m))) return "token_ingetrokken";
  if (GEWEIGERD.some((p) => p.test(m))) return "geweigerd";
  return null;
}

/** Over meerdere meldingen: token_ingetrokken wint van geweigerd. */
export function eersteToegangsfout(meldingen: readonly string[]): Toegangsfout | null {
  let gevonden: Toegangsfout | null = null;
  for (const m of meldingen) {
    const t = toegangsfout(m);
    if (t === "token_ingetrokken") return t;
    if (t) gevonden = t;
  }
  return gevonden;
}

/** Voor een sync die niet eens kon beginnen (de nachtcron zonder credentials): toegang_verlopen
 *  als de reden een toegangsfout is of uitdrukkelijk om opnieuw koppelen vraagt. */
export function syncStatusVoorReden(reden: string): "toegang_verlopen" | "failed" {
  if (toegangsfout(reden) !== null || /opnieuw koppelen/i.test(reden)) return TOEGANG_VERLOPEN;
  return "failed";
}

/**
 * Na een Google-sync: zet de BUREAUkoppeling op "verlopen" als het bureautoken bewezen dood is.
 *
 * Alleen bij token_ingetrokken (invalid_grant: dat gaat zeker over het refresh token), alleen als de
 * credentials van het bureau kwamen (niet het omgevingstoken van het platform) en alleen met een
 * bureau. Een 401 ("geweigerd") laat de koppeling staan: niet zeker genoeg.
 *
 * Een SYSTEEMmarkering op grond van een bewezen weigering, geen gebruikersactie: hij draait ook na
 * een sync die een performance_marketeer startte (sync:run, geen connection:manage). Het geheim zelf
 * verandert niet.
 *
 * Daarna geeft credentialsVoorBureau voor dit bureau null, OOK als de omgeving een
 * GOOGLE_ADS_REFRESH_TOKEN heeft (lib/tenancy/credentials.ts): geen stille terugval op het
 * platformtoken en het platform-MCC. De nachtcron schrijft dan elke nacht de reden "... staat op
 * 'verlopen' ...; opnieuw koppelen" (toegang_verlopen) tot het bureau opnieuw koppelt.
 */
export async function verwerkGoogleToegang(
  supabase: SupabaseClient,
  { toegangsfout: soort, bron, agencyId, melding }: { toegangsfout: Toegangsfout | null | undefined; bron: CredentialBron; agencyId: string | null | undefined; melding: string },
): Promise<{ gemarkeerd: boolean }> {
  if (soort !== "token_ingetrokken" || bron !== "bureau" || !agencyId) return { gemarkeerd: false };
  await markeerKoppelingVerlopen(supabase, agencyId, "google_ads", melding);
  return { gemarkeerd: true };
}
