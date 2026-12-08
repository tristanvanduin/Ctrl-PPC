// Vaste, niet-geheime configuratie per OAuth-provider: waar de consent-pagina staat, welke scope
// gevraagd wordt, en welke omgevingsvariabelen de OAuth-client dragen. De geheimen zelf (secrets)
// staan in process.env, nooit hier — dit bestand mag zonder problemen in een routebestand
// geïmporteerd worden dat client-side niets teruggeeft.
//
// Google Ads, GA4 en Search Console delen dezelfde OAuth-client (GOOGLE_ADS_CLIENT_ID/SECRET is
// één Google Cloud-project met meerdere API's ingeschakeld); alleen de scope verschilt. Dat is
// waarom er geen aparte GOOGLE_GA4_CLIENT_ID hoeft te bestaan — zie lib/tenancy/credentials.ts se
// opmerking over "developer token/OAuth-client van het product, één stuk".

import type { Provider } from "./koppelingen";
import { META_OAUTH_DIALOG_URL } from "@/lib/meta/api-version";

export type ProviderFamilie = "google" | "meta" | "linkedin" | "microsoft";

export interface OAuthProviderConfig {
  provider: Provider;
  familie: ProviderFamilie;
  label: string;
  authorizeUrl: string;
  scope: string;
  /** Extra parameters bovenop client_id/redirect_uri/response_type/scope/state. */
  extraAuthorizeParams?: Record<string, string>;
  clientId: () => string | undefined;
  clientSecret: () => string | undefined;
}

const GOOGLE_AUTHORIZE_URL = "https://accounts.google.com/o/oauth2/v2/auth";

function googleClientId(): string | undefined {
  return process.env.GOOGLE_ADS_CLIENT_ID;
}
function googleClientSecret(): string | undefined {
  return process.env.GOOGLE_ADS_CLIENT_SECRET;
}

export const OAUTH_PROVIDERS: Record<Provider, OAuthProviderConfig> = {
  google_ads: {
    provider: "google_ads",
    familie: "google",
    label: "Google Ads",
    authorizeUrl: GOOGLE_AUTHORIZE_URL,
    // Google Ads kent geen alleen-lezen-scope: adwords is de enige en geeft ook schrijfrecht.
    // Dat het product alleen leest, zit in de code (googleAds:searchStream en
    // customers:listAccessibleCustomers), niet in de toestemming.
    scope: "https://www.googleapis.com/auth/adwords",
    // access_type=offline + prompt=consent: zonder deze twee geeft Google geen refresh token
    // terug bij een herkoppeling — zie de opmerking in koppelingen.ts.
    extraAuthorizeParams: { access_type: "offline", prompt: "consent" },
    clientId: googleClientId,
    clientSecret: googleClientSecret,
  },
  google_analytics: {
    provider: "google_analytics",
    familie: "google",
    label: "Google Analytics 4",
    authorizeUrl: GOOGLE_AUTHORIZE_URL,
    scope: "https://www.googleapis.com/auth/analytics.readonly",
    extraAuthorizeParams: { access_type: "offline", prompt: "consent" },
    clientId: googleClientId,
    clientSecret: googleClientSecret,
  },
  search_console: {
    provider: "search_console",
    familie: "google",
    label: "Google Search Console",
    authorizeUrl: GOOGLE_AUTHORIZE_URL,
    scope: "https://www.googleapis.com/auth/webmasters.readonly",
    extraAuthorizeParams: { access_type: "offline", prompt: "consent" },
    clientId: googleClientId,
    clientSecret: googleClientSecret,
  },
  meta: {
    provider: "meta",
    familie: "meta",
    label: "Meta Ads",
    // De versie in het pad komt uit lib/meta/api-version.ts; hier stond los v21.0.
    authorizeUrl: META_OAUTH_DIALOG_URL,
    // Alleen lezen. ads_management stond hier ook, maar niets in de codebase schrijft naar Meta:
    // de enige POST is het aanmaken van een asynchroon insights-rapport (lib/meta/sync.ts), en
    // dat valt onder ads_read. De accountlijst komt uit /me/adaccounts, ook ads_read.
    // business_management is niet nodig zolang niets /{business-id}/owned_ad_accounts of
    // client_ad_accounts opvraagt; vraag het pas als dat er komt. Een ruimere scope dan het
    // product gebruikt, vergroot wat een gelekt token kan en maakt de App Review zwaarder.
    scope: "ads_read",
    clientId: () => process.env.META_ADS_APP_ID,
    clientSecret: () => process.env.META_ADS_APP_SECRET,
  },
  linkedin: {
    provider: "linkedin",
    familie: "linkedin",
    label: "LinkedIn Ads",
    authorizeUrl: "https://www.linkedin.com/oauth/v2/authorization",
    // Alleen lezen: r_ads (accounts, campagnes) en r_ads_reporting (statistieken). Geen rw_ads.
    scope: "r_ads,r_ads_reporting",
    clientId: () => process.env.LINKEDIN_CLIENT_ID,
    clientSecret: () => process.env.LINKEDIN_CLIENT_SECRET,
  },
  microsoft_ads: {
    provider: "microsoft_ads",
    familie: "microsoft",
    label: "Microsoft Advertising",
    authorizeUrl: "https://login.microsoftonline.com/common/oauth2/v2.0/authorize",
    // offline_access levert het refresh token; msads.manage dekt Reporting én Campaign
    // Management (leesgebruik). Zolang het product geen eigen goedgekeurde app heeft, blijven
    // de env-variabelen leeg en meldt providerHeeftClient() false -- de BYO-weg
    // (scripts/koppel-byo.ts) is dan de enige koppelroute, en dat is het pilotmodel.
    scope: "https://ads.microsoft.com/msads.manage offline_access",
    clientId: () => process.env.MICROSOFT_ADS_CLIENT_ID,
    clientSecret: () => process.env.MICROSOFT_ADS_CLIENT_SECRET,
  },
};

/** Of deze provider een geregistreerde OAuth-client heeft (client id + secret uit de omgeving). */
export function providerHeeftClient(provider: Provider): boolean {
  const cfg = OAUTH_PROVIDERS[provider];
  return Boolean(cfg.clientId() && cfg.clientSecret());
}

// ── GOOGLE ANALYTICS 4 EN SEARCH CONSOLE STAAN UIT (8 december 2026) ────────────────────────────
//
// Hun scopes (analytics.readonly, webmasters.readonly) vragen bij Google een eigen verificatie,
// los van Google Ads (docs/google-verificatie-aanvraag.md, blokkade 5). Tot die er is, kan geen
// bureau ze koppelen: de kaart staat niet op Instellingen en start/callback weigeren vóór de
// sessiecheck, zodat ook wie de URL raadt nooit bij het consent-scherm van Google uitkomt.
// Ontkoppelen kent geen vlag: een bestaande koppeling moet altijd weg kunnen.
//
// Alleen precies "aan" (na trim) zet ze aan; "true", "1", "AAN" en leeg zijn uit, zoals INDELING_AI.
// Niet in Vercel zetten zonder die verificatie. Nooit NEXT_PUBLIC_: de pagina leest het via
// /api/connections (`aangeboden`).
export const GOOGLE_EXTRA_KOPPELEN_VLAG = "GOOGLE_GA4_SC_KOPPELEN";

export function providerAangeboden(
  provider: Provider,
  env: Readonly<Record<string, string | undefined>> = process.env
): boolean {
  if (provider !== "google_analytics" && provider !== "search_console") return true;
  return (env[GOOGLE_EXTRA_KOPPELEN_VLAG] ?? "").trim() === "aan";
}
