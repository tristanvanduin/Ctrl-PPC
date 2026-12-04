// Meta OAuth2-tokenwisseling. Meta wijkt af van het standaard OAuth2-patroon: er is geen refresh
// token, alleen een kortlevende user access token (~1-2 uur) die je in een TWEEDE aanroep omruilt
// voor een langlevende token (~60 dagen). Dat langlevende token is zelf de credential die we
// bewaren — het kan met dezelfde aanroep worden vernieuwd zolang het nog geldig is.
// Docs: https://developers.facebook.com/docs/facebook-login/guides/access-tokens/long-lived

import { META_GRAPH_BASE } from "@/lib/meta/api-version";

// De versie komt uit lib/meta/api-version.ts. Hier stond een eigen GRAPH_VERSION op v21.0,
// zeven weken voorbij de uitzetdatum van Meta; de sync zat al op de gedeelde constante.
const GRAPH_BASE = META_GRAPH_BASE;

export interface MetaTokenExchangeResult {
  accessToken: string;
  expiresAt: number; // ms sinds epoch; Meta geeft expires_in in seconden
}

async function fetchTokenParams(params: URLSearchParams): Promise<{ access_token: string; expires_in?: number }> {
  const response = await fetch(`${GRAPH_BASE}/oauth/access_token?${params.toString()}`);
  if (!response.ok) {
    const error = await response.text();
    throw new Error(`Meta OAuth2 tokenwisseling mislukt: ${error}`);
  }
  return response.json();
}

/** Authorization code → kortlevende token → langlevende token, in één aanroep naar buiten toe. */
export async function exchangeMetaAuthCode(
  appId: string,
  appSecret: string,
  code: string,
  redirectUri: string
): Promise<MetaTokenExchangeResult> {
  const kortlevend = await fetchTokenParams(new URLSearchParams({
    client_id: appId,
    client_secret: appSecret,
    redirect_uri: redirectUri,
    code,
  }));

  return exchangeForLongLivedToken(appId, appSecret, kortlevend.access_token);
}

/** Ruilt een (kortlevend of nog geldig langlevend) token om voor een vers langlevend token. */
export async function exchangeForLongLivedToken(
  appId: string,
  appSecret: string,
  accessToken: string
): Promise<MetaTokenExchangeResult> {
  const data = await fetchTokenParams(new URLSearchParams({
    grant_type: "fb_exchange_token",
    client_id: appId,
    client_secret: appSecret,
    fb_exchange_token: accessToken,
  }));
  return {
    accessToken: data.access_token,
    expiresAt: Date.now() + (data.expires_in ?? 60 * 24 * 60 * 60) * 1000,
  };
}

/**
 * Het app-scoped user id van wie de toestemming gaf (GET /me?fields=id).
 *
 * Nodig voor het verwijderverzoek dat Meta stuurt als iemand de app weghaalt: dat verzoek noemt
 * alleen dit id (zie lib/meta/gegevensverwijdering.ts). Zonder het id bij de koppeling is er
 * niets om het verzoek aan te koppelen. Leest alleen; null als Meta geen id teruggeeft.
 */
export async function haalMetaGebruikerId(accessToken: string): Promise<string | null> {
  const params = new URLSearchParams({ fields: "id", access_token: accessToken });
  const response = await fetch(`${GRAPH_BASE}/me?${params.toString()}`);
  if (!response.ok) return null;
  const data = (await response.json().catch(() => null)) as { id?: unknown } | null;
  return typeof data?.id === "string" && data.id.trim() ? data.id : null;
}
