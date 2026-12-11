import type { SupabaseClient } from "@supabase/supabase-js";
import { bewaarKoppeling, leesBureauToken, leesKoppeling, leesRefreshToken, type Provider } from "./koppelingen";
import { klantVanId } from "./klanten";
import type { CredentialBron } from "./credentials";

// ============================================================================
// KANAAL-CREDENTIALS VOOR META, LINKEDIN EN MICROSOFT: BRING YOUR OWN APP
// ============================================================================
//
// Bij Google is de splitsing product-deel/bureau-deel (zie credentials.ts) mogelijk omdat het
// PRODUCT een goedgekeurde app en een developer token heeft. Voor Meta, LinkedIn en Microsoft
// is dat er (nog) niet: de eigen apps wachten op platform-goedkeuring. Tot die er is, brengt
// het bureau ALLES zelf mee -- zijn eigen geregistreerde app (client id/secret), zijn eigen
// token en bij Microsoft zijn eigen developer token. Dat is het pilotmodel: de eerste klant
// draait op zijn eigen sleutels, niet op de onze.
//
// ── HET GEHEIMFORMAAT: JSON NAAST DE PLATTE STRING ─────────────────────────
//
// De vault bewaart één geheim per (bureau, provider). Voor Google is dat een platte string:
// het refresh token, meer heeft het bureau daar niet. Voor deze kanalen kan het geheim een
// JSON-object zijn met de eigen-app-velden erbij:
//
//   { "refreshToken": "...", "clientId": "...", "clientSecret": "...",
//     "developerToken": "...", "customerId": "..." }
//
// Een platte string blijft geldig en betekent: alleen een refresh token, app-deel uit de
// omgeving. Zo kan hetzelfde geheim later, als de eigen apps zijn goedgekeurd, terug naar het
// Google-model zonder migratie: het bureau-deel krimpt, het product-deel groeit.
//
// ── DE BRON IS ZICHTBAAR, NET ALS BIJ GOOGLE ───────────────────────────────
//
// `bron` zegt waar het token vandaan kwam (bureau of omgeving) en `eigenApp` of ook het
// app-deel van het bureau kwam. Een sync die stil op de omgevings-token van het product
// terugvalt terwijl het bureau eigen sleutels heeft aangeleverd, is precies de verwisseling
// waar dit model tegen bouwt -- loggen op basis van deze velden is de bedoeling.

interface KanaalGeheim {
  refreshToken: string | null;
  clientId: string | null;
  clientSecret: string | null;
  developerToken: string | null;
  customerId: string | null;
}

/**
 * Leest het vault-geheim als JSON-payload of platte token-string.
 *
 * Exported voor de unit-test; verder alleen intern. Onparseerbare JSON (begint met "{" maar
 * faalt) telt als platte string: een half ingevuld formulier mag geen koppeling breken die
 * met een gewone token prima zou werken.
 */
export function parseKanaalGeheim(raw: string | null): KanaalGeheim {
  const leeg: KanaalGeheim = { refreshToken: null, clientId: null, clientSecret: null, developerToken: null, customerId: null };
  if (!raw || !raw.trim()) return leeg;
  const tekst = raw.trim();
  if (tekst.startsWith("{")) {
    try {
      const obj = JSON.parse(tekst) as Record<string, unknown>;
      const veld = (naam: string): string | null => {
        const w = obj[naam];
        return typeof w === "string" && w.trim() ? w.trim() : null;
      };
      return {
        refreshToken: veld("refreshToken"),
        clientId: veld("clientId"),
        clientSecret: veld("clientSecret"),
        developerToken: veld("developerToken"),
        customerId: veld("customerId"),
      };
    } catch {
      // Valt door naar platte string hieronder.
    }
  }
  return { ...leeg, refreshToken: tekst };
}

/** Of een vault-geheim van Meta/LinkedIn/Microsoft een token bevat (een JSON-payload zonder refreshToken niet). */
export function kanaalGeheimBruikbaar(raw: string): boolean {
  return !!parseKanaalGeheim(raw).refreshToken;
}

/**
 * "kapot": een KAPOTTE bureaukoppeling, en dan geeft de aanroeper null, zonder terugval op het
 * omgevingstoken. Kapot is 'verlopen' (het token werkt niet meer), 'fout' (een herkoppeling die
 * mislukte), of 'actief' zonder bruikbaar token (geen token_ref, een lege kluis, of een JSON-geheim
 * zonder refreshToken). Dezelfde regel als credentialsVoorBureau voor Google (R14, kettingtest),
 * via leesBureauToken (koppelingen.ts): het bureau brengt zijn eigen app en token mee; via de
 * sleutels van het platform praten is erger dan een mislukte call, en met de terugval verdween de
 * melding "opnieuw koppelen" na één nacht (R18). Een rij op 'actief' met een lege kluis viel tot R19
 * nog stil terug.
 *
 * null: geen bureau, geen rij of een bewust ingetrokken koppeling. Ook dan geeft de aanroeper sinds 11 december 2026
 * null: er is geen terugval op het token van de omgeving meer (zie "Geen terugval op de omgeving" hieronder).
 */
async function geheimVoorKlant(
  supabase: SupabaseClient,
  clientId: string,
  provider: Provider
): Promise<{ geheim: KanaalGeheim; agencyId: string } | "kapot" | null> {
  const agencyId = (await klantVanId(supabase, clientId))?.agencyId ?? null;
  if (!agencyId) return null;
  return geheimVoorBureau(supabase, agencyId, provider);
}

/** Hetzelfde, op het bureau zelf (zonder klant): de accountcatalogus van lib/kanaal-koppelen. */
async function geheimVoorBureau(
  supabase: SupabaseClient,
  agencyId: string,
  provider: Provider
): Promise<{ geheim: KanaalGeheim; agencyId: string } | "kapot" | null> {
  const koppeling = await leesKoppeling(supabase, agencyId, provider);
  const token = await leesBureauToken(supabase, koppeling, kanaalGeheimBruikbaar);
  if (token.toestand === "kapot") return "kapot";
  if (token.toestand === "geen" || !token.geheim) return null;
  return { geheim: parseKanaalGeheim(token.geheim), agencyId };
}

// ── GEEN TERUGVAL OP DE OMGEVING (11 december 2026) ────────────────────────
//
// Tot 11 december 2026 viel een klant van een bureau zonder koppeling (of met een ingetrokken koppeling) terug op het
// TOKEN van de omgeving: META_ADS_ACCESS_TOKEN, LINKEDIN_REFRESH_TOKEN, MICROSOFT_ADS_REFRESH_TOKEN, de sleutels van
// HET PLATFORM (O8, docs/kettingtest.md). Dat token ziet de advertentieaccounts van het platform en van iedereen die
// het platform toegang gaf. Een bureau dat een account-id aan een eigen klant hing (de oude koppelroute toetste alleen
// de vorm) en daarna zijn eigen koppeling introk, kreeg die cijfers via de nachtsync met het platformtoken binnen
// (review 11 december 2026, C1; docs/gedeelde-accounts.md). Zelfde besluit als Google op 8 december
// (lib/tenancy/credentials.ts, "Geen terugval op de omgeving"), zonder uitzondering voor een bureau: een uitzondering
// op bureau-id is een extra pad dat, verkeerd gezet, een bureau via het platformtoken laat lezen. Live stond er geen
// actieve kanaalkoppeling (gelezen 11 december 2026), dus er valt niets weg wat werkte. Het APP-deel (client id en
// secret, developer token) mag nog uit de omgeving komen: dat geeft zonder token van het bureau geen toegang.
// lib/sync/__kanaal_geen_omgevingsterugval_test.ts eist dat geen *CredentialsVoorKlant nog een token uit de omgeving
// leest.

// ── Op bureauniveau, ZONDER terugval op de omgeving ─────────────────────────
//
// De accountcatalogus (lib/kanaal-koppelen/catalogus.ts) toont een bureau welke advertentieaccounts het kan zien.
// Een terugval op de sleutels van het platform zou het bureau de accounts van HET PLATFORM laten zien: dat is een
// lek over de bureaugrens, geen gemak. Deze drie geven dus alleen de eigen bureaukoppeling, of null.

export async function metaCredentialsVoorBureau(supabase: SupabaseClient, agencyId: string): Promise<MetaSyncCredentials | null> {
  const kluis = await geheimVoorBureau(supabase, agencyId, "meta");
  if (!kluis || kluis === "kapot" || !kluis.geheim.refreshToken) return null;
  const appId = kluis.geheim.clientId ?? process.env.META_ADS_APP_ID ?? "";
  const appSecret = kluis.geheim.clientSecret ?? process.env.META_ADS_APP_SECRET ?? "";
  if (!appId || !appSecret) return null;
  return { appId, appSecret, accessToken: kluis.geheim.refreshToken, bron: "bureau", eigenApp: !!(kluis.geheim.clientId && kluis.geheim.clientSecret), agencyId };
}

export async function linkedinCredentialsVoorBureau(supabase: SupabaseClient, agencyId: string): Promise<LinkedInSyncCredentials | null> {
  const kluis = await geheimVoorBureau(supabase, agencyId, "linkedin");
  if (!kluis || kluis === "kapot" || !kluis.geheim.refreshToken) return null;
  const id = kluis.geheim.clientId ?? process.env.LINKEDIN_CLIENT_ID ?? "";
  const secret = kluis.geheim.clientSecret ?? process.env.LINKEDIN_CLIENT_SECRET ?? "";
  if (!id || !secret) return null;
  return { clientId: id, clientSecret: secret, refreshToken: kluis.geheim.refreshToken, bron: "bureau", eigenApp: !!(kluis.geheim.clientId && kluis.geheim.clientSecret), agencyId };
}

export async function microsoftCredentialsVoorBureau(supabase: SupabaseClient, agencyId: string): Promise<MicrosoftSyncCredentials | null> {
  const kluis = await geheimVoorBureau(supabase, agencyId, "microsoft_ads");
  if (!kluis || kluis === "kapot" || !kluis.geheim.refreshToken) return null;
  const id = kluis.geheim.clientId ?? process.env.MICROSOFT_ADS_CLIENT_ID ?? "";
  const secret = kluis.geheim.clientSecret ?? process.env.MICROSOFT_ADS_CLIENT_SECRET ?? "";
  const dev = kluis.geheim.developerToken ?? process.env.MICROSOFT_ADS_DEVELOPER_TOKEN ?? "";
  if (!id || !secret || !dev) return null;
  return {
    clientId: id, clientSecret: secret, refreshToken: kluis.geheim.refreshToken, developerToken: dev,
    customerId: kluis.geheim.customerId, bron: "bureau", eigenApp: !!(kluis.geheim.clientId && kluis.geheim.clientSecret), agencyId,
  };
}

// ── Meta ────────────────────────────────────────────────────────────────────
//
// Meta kent geen refresh token maar een long-lived user token (~60 dagen); dat staat in het
// refreshToken-veld van de payload -- het is functioneel hetzelfde ding: het geheim waarmee de
// sync praat. Verlenging (fb_exchange_token) is een aparte zorg van de syncroute.

export interface MetaSyncCredentials {
  appId: string;
  appSecret: string;
  accessToken: string;
  bron: CredentialBron;
  eigenApp: boolean;
  agencyId: string | null;
}

export async function metaCredentialsVoorKlant(
  supabase: SupabaseClient,
  clientId: string
): Promise<MetaSyncCredentials | null> {
  const kluis = await geheimVoorKlant(supabase, clientId, "meta");
  if (kluis === "kapot") return null;
  const uitKluis = kluis;
  const envAppId = process.env.META_ADS_APP_ID ?? "";
  const envAppSecret = process.env.META_ADS_APP_SECRET ?? "";

  if (uitKluis?.geheim.refreshToken) {
    const eigenApp = !!(uitKluis.geheim.clientId && uitKluis.geheim.clientSecret);
    const appId = uitKluis.geheim.clientId ?? envAppId;
    const appSecret = uitKluis.geheim.clientSecret ?? envAppSecret;
    if (!appId || !appSecret) return null;
    return { appId, appSecret, accessToken: uitKluis.geheim.refreshToken, bron: "bureau", eigenApp, agencyId: uitKluis.agencyId };
  }

  // Geen terugval op META_ADS_ACCESS_TOKEN (11 december 2026, zie de kop "Geen terugval op de omgeving").
  return null;
}

// ── LinkedIn ────────────────────────────────────────────────────────────────

export interface LinkedInSyncCredentials {
  clientId: string;
  clientSecret: string;
  refreshToken: string;
  bron: CredentialBron;
  eigenApp: boolean;
  agencyId: string | null;
}

export async function linkedinCredentialsVoorKlant(
  supabase: SupabaseClient,
  clientId: string
): Promise<LinkedInSyncCredentials | null> {
  const kluis = await geheimVoorKlant(supabase, clientId, "linkedin");
  if (kluis === "kapot") return null;
  const uitKluis = kluis;
  const envId = process.env.LINKEDIN_CLIENT_ID ?? "";
  const envSecret = process.env.LINKEDIN_CLIENT_SECRET ?? "";

  if (uitKluis?.geheim.refreshToken) {
    const eigenApp = !!(uitKluis.geheim.clientId && uitKluis.geheim.clientSecret);
    const id = uitKluis.geheim.clientId ?? envId;
    const secret = uitKluis.geheim.clientSecret ?? envSecret;
    if (!id || !secret) return null;
    return { clientId: id, clientSecret: secret, refreshToken: uitKluis.geheim.refreshToken, bron: "bureau", eigenApp, agencyId: uitKluis.agencyId };
  }

  // Geen terugval op LINKEDIN_REFRESH_TOKEN (11 december 2026).
  return null;
}

// ── Tokenrotatie ────────────────────────────────────────────────────────────

/**
 * Schrijft een geroteerd refresh token terug naar de kluis, met behoud van de overige
 * payload-velden en de koppelingsrij (externalId, scopes).
 *
 * Microsoft roteert refresh tokens bij gebruik: het token-endpoint geeft een NIEUW refresh
 * token terug en het oude kan daarna vervallen. Niet terugschrijven betekent dat de volgende
 * syncrun op een dood token draait -- een fout die pas een dag later zichtbaar wordt, precies
 * het soort stille verlopen waar de verloopbewaking in koppelingen.ts tegen waakt.
 */
export async function bewaarGeroteerdRefreshToken(
  supabase: SupabaseClient,
  agencyId: string,
  provider: Provider,
  nieuwToken: string
): Promise<{ ok: boolean; fout?: string }> {
  const raw = await leesRefreshToken(supabase, agencyId, provider);
  const geheim = parseKanaalGeheim(raw);
  const koppeling = await leesKoppeling(supabase, agencyId, provider);
  const payload: Record<string, string> = { refreshToken: nieuwToken };
  for (const veld of ["clientId", "clientSecret", "developerToken", "customerId"] as const) {
    const waarde = geheim[veld];
    if (waarde) payload[veld] = waarde;
  }
  return bewaarKoppeling(supabase, {
    agencyId,
    provider,
    refreshToken: JSON.stringify(payload),
    // bewaarKoppeling schrijft externalId altijd; zonder deze doorgifte zou een rotatie het
    // business-/customer-id van de koppelingsrij wissen.
    externalId: koppeling?.externalId ?? null,
    scopes: koppeling?.scopes,
    expiresAt: koppeling?.expiresAt ?? null,
  });
}

// ── Microsoft Advertising ───────────────────────────────────────────────────
//
// Microsoft vergt naast de OAuth-app en het refresh token ook een developer token en het
// customer id (de "manager"-laag boven de accounts). Bij BYO komen die alle vier van het
// bureau; de omgevings-terugval bestaat voor de dag dat het product zijn eigen goedgekeurde
// token heeft (zelfde vorm als Google's productDeel).

export interface MicrosoftSyncCredentials {
  clientId: string;
  clientSecret: string;
  refreshToken: string;
  developerToken: string;
  customerId: string | null;
  bron: CredentialBron;
  eigenApp: boolean;
  agencyId: string | null;
}

export async function microsoftCredentialsVoorKlant(
  supabase: SupabaseClient,
  clientId: string
): Promise<MicrosoftSyncCredentials | null> {
  const kluis = await geheimVoorKlant(supabase, clientId, "microsoft_ads");
  if (kluis === "kapot") return null;
  const uitKluis = kluis;
  const envId = process.env.MICROSOFT_ADS_CLIENT_ID ?? "";
  const envSecret = process.env.MICROSOFT_ADS_CLIENT_SECRET ?? "";
  const envDev = process.env.MICROSOFT_ADS_DEVELOPER_TOKEN ?? "";

  if (uitKluis?.geheim.refreshToken) {
    const eigenApp = !!(uitKluis.geheim.clientId && uitKluis.geheim.clientSecret);
    const id = uitKluis.geheim.clientId ?? envId;
    const secret = uitKluis.geheim.clientSecret ?? envSecret;
    const dev = uitKluis.geheim.developerToken ?? envDev;
    if (!id || !secret || !dev) return null;
    return {
      clientId: id, clientSecret: secret, refreshToken: uitKluis.geheim.refreshToken,
      developerToken: dev, customerId: uitKluis.geheim.customerId,
      bron: "bureau", eigenApp, agencyId: uitKluis.agencyId,
    };
  }

  // Geen terugval op MICROSOFT_ADS_REFRESH_TOKEN (11 december 2026).
  return null;
}
