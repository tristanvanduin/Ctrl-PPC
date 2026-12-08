// Gedeelde Google OAuth2-tokenwisseling — gebruikt door Google Ads, GA4 en Search Console. Alle
// drie zijn dezelfde Google-OAuth-client (één Google Cloud-project), alleen de scope verschilt.
//
// ── WAAROM DEZE MODULE BESTAAT EN GEEN DERDE KOPIE VAN HETZELFDE FETCH-BLOK IS ────────────────
//
// lib/api/google-ads.ts had dit blok al or, maar cachete het access token in een kale
// module-variabele: prima zolang er precies één bureau is, fout zodra een tweede meedraait (bureau
// B krijgt dan het access token van bureau A totdat de 60s-marge verstrijkt). Deze versie cachet
// per credential-vingerafdruk (client_id+refresh_token), zodat elk bureau zijn eigen token houdt.
//
// exchangeAuthCode is nieuw: de OAuth-callback-route heeft dit nodig om de eenmalige
// authorization code van Google om te wisselen voor een refresh token (met prompt=consent
// aangevraagd, zie lib/tenancy/koppelingen.ts's opmerking daarover).

import { weigerLiveInTerugtest } from "@/lib/terugtest/actief";

const TOKEN_URL = "https://oauth2.googleapis.com/token";

export interface GoogleTokenExchangeResult {
  accessToken: string;
  expiresAt: number; // ms sinds epoch
  refreshToken?: string; // alleen aanwezig bij exchangeAuthCode, en alleen als Google 'm meegeeft
  scope?: string;
}

interface CachedToken {
  accessToken: string;
  expiresAt: number;
}

const accessTokenCache = new Map<string, CachedToken>();

function cacheKey(clientId: string, refreshToken: string): string {
  return `${clientId}:${refreshToken}`;
}

/**
 * Refresh token → access token. Gecached per (client_id, refresh_token) met 60s-marge, zodat
 * meerdere bureaus die in hetzelfde proces draaien nooit elkaars token te zien krijgen.
 */
export async function exchangeRefreshToken(
  clientId: string,
  clientSecret: string,
  refreshToken: string
): Promise<string> {
  // Terugtest (lib/terugtest/): geen live Google-aanroepen, ook geen token.
  weigerLiveInTerugtest("Google OAuth-token");
  const key = cacheKey(clientId, refreshToken);
  const cached = accessTokenCache.get(key);
  if (cached && cached.expiresAt > Date.now() + 60_000) return cached.accessToken;

  const response = await fetch(TOKEN_URL, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      client_id: clientId,
      client_secret: clientSecret,
      refresh_token: refreshToken,
      grant_type: "refresh_token",
    }),
  });

  if (!response.ok) {
    const error = await response.text();
    throw new Error(`Google OAuth2 token refresh failed: ${error}`);
  }

  const data = await response.json();
  const accessToken = data.access_token as string;
  const expiresAt = Date.now() + (data.expires_in as number) * 1000;
  accessTokenCache.set(key, { accessToken, expiresAt });
  return accessToken;
}

/**
 * Eenmalige authorization code (uit de OAuth-callback) → access token + (meestal) refresh token.
 * Google geeft alleen een refresh token terug als de authorize-aanroep `prompt=consent` gebruikte
 * — zie lib/tenancy/oauth-providers.ts, die dat altijd meegeeft.
 */
export async function exchangeAuthCode(
  clientId: string,
  clientSecret: string,
  code: string,
  redirectUri: string
): Promise<GoogleTokenExchangeResult> {
  const response = await fetch(TOKEN_URL, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      client_id: clientId,
      client_secret: clientSecret,
      code,
      redirect_uri: redirectUri,
      grant_type: "authorization_code",
    }),
  });

  if (!response.ok) {
    const error = await response.text();
    throw new Error(`Google OAuth2 code exchange failed: ${error}`);
  }

  const data = await response.json();
  return {
    accessToken: data.access_token as string,
    expiresAt: Date.now() + (data.expires_in as number) * 1000,
    refreshToken: typeof data.refresh_token === "string" ? data.refresh_token : undefined,
    scope: typeof data.scope === "string" ? data.scope : undefined,
  };
}

// ── INTREKKEN BIJ GOOGLE (ontkoppelen, blokkade 4) ──────────────────────────────────────────────
//
// Ontkoppelen wist het token uit de kluis; daarnaast vraagt Ctrl PPC Google het token in te trekken,
// zodat de toestemming ook bij Google weg is (myaccount.google.com/permissions). Let op: Google trekt
// dan de hele toestemming van dat Google-account voor deze OAuth-client in, dus ook andere tokens
// van hetzelfde account voor dezelfde client (GA4/SC van dit bureau, of een koppeling bij een ander
// bureau met hetzelfde Google-account). Zie ontkoppelEnTrekIn in lib/tenancy/koppelingen.ts.
export const REVOKE_URL = "https://oauth2.googleapis.com/revoke";

export type RevokeUitkomst = { soort: "ingetrokken" } | { soort: "al_ongeldig" } | { soort: "mislukt"; fout: string };

/** Hoe lang de revoke mag duren. Ontkoppelen wacht erop; daarna telt hij als mislukt. */
export const REVOKE_TIMEOUT_MS = 5000;

/**
 * Vraagt Google een (refresh) token in te trekken. Gooit nooit: elk probleem is `mislukt` met een
 * leesbare reden ZONDER het token. HTTP 400 met invalid_token telt als al ingetrokken.
 */
export async function trekGoogleTokenIn(token: string, doeFetch: typeof fetch = fetch): Promise<RevokeUitkomst> {
  const zonderToken = (t: string) => (token ? t.split(token).join("[token]") : t);
  try {
    const res = await doeFetch(REVOKE_URL, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ token }),
      signal: AbortSignal.timeout(REVOKE_TIMEOUT_MS),
    });
    if (res.ok) return { soort: "ingetrokken" };
    const tekst = await res.text().catch(() => "");
    let json: { error?: unknown; error_description?: unknown } = {};
    try { json = JSON.parse(tekst); } catch { /* geen JSON */ }
    if (res.status === 400 && json.error === "invalid_token") return { soort: "al_ongeldig" };
    const uitleg = typeof json.error_description === "string" ? json.error_description
      : typeof json.error === "string" ? json.error : tekst.slice(0, 200);
    return { soort: "mislukt", fout: zonderToken(`HTTP ${res.status}: ${uitleg}`) };
  } catch (e) {
    return { soort: "mislukt", fout: zonderToken(e instanceof Error ? e.message : String(e)) };
  }
}
