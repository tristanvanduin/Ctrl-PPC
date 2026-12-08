import type { SupabaseClient } from "@supabase/supabase-js";
import type { GoogleAdsCredentials } from "@/lib/api/google-ads";
import { leesBureauToken, leesKoppeling } from "./koppelingen";
import { klantVanId } from "./klanten";

// ============================================================================
// DE GOOGLE ADS-CREDENTIALS: DEELS VAN HET PRODUCT, DEELS VAN HET BUREAU
// ============================================================================
//
// Er bestaan drie dingen die vaak op één hoop gaan, en het verschil bepaalt waar ze horen:
//
//   developer token          van het PRODUCT, OPTIONEEL: door Google uitgefaseerd (sept. 2026)  → omgeving
//   OAuth client id/secret   van het PRODUCT, één stuk                        → omgeving
//   refresh token            van het BUREAU, uit zijn eigen toestemming       → agency_connections
//   manager customer id      van het BUREAU, zijn eigen MCC                   → agency_connections
//
// Het toegangsniveau (Test, Explorer, Basic, Standard) hoort sinds 9 september 2026 bij het
// Cloud-project van de OAuth-client; zie docs/platformtoegang.md. Compleet is dus: client id en
// secret (plus een refresh token). De developer token gaat alleen nog mee als hij gezet is
// (`developerTokenHeader` in lib/api/google-ads.ts), en Google negeert hem dan.
//
// Van de vijf omgevingsvariabelen (waarvan de developer token optioneel) blijven er dus drie staan
// en verhuizen er twee. Dat is het verschil tussen "één sleutel van mij" en "bring your own key":
// bij dat laatste moet elk bureau zelf een Cloud-project met goedgekeurde Google Ads API-toegang
// hebben, en dat is een aanvraagprocedure, geen invulveld.
//
// ── DIT VERVING TWAALF KOPIEËN ─────────────────────────────────────────────
//
// `function getCredentials()` stond letterlijk twaalf keer in de codebase, allemaal op dezelfde
// vijf omgevingsvariabelen. Twaalf plekken die één voor één omgezet zouden moeten worden zodra
// er een tweede bureau komt, met twaalf kansen om er één te vergeten -- en een vergeten plek
// betekent dat bureau B met de sleutels van bureau A praat.
//
// ── DE TERUGVAL OP DE OMGEVING IS TIJDELIJK, EN ZICHTBAAR ──────────────────
//
// Zolang er nog geen enkel bureau gekoppeld is, valt dit terug op GOOGLE_ADS_REFRESH_TOKEN en
// GOOGLE_ADS_MANAGER_CUSTOMER_ID uit de omgeving -- precies het gedrag van vandaag. Zonder die
// terugval zou deze wijziging alles breken op het moment dat hij landt.
//
// Maar de terugval is WEL zichtbaar: `bron` zegt of de credentials van het bureau kwamen of uit
// de omgeving. Een stille terugval zou betekenen dat je op de dag dat bureau B erbij komt, niet
// merkt dat zijn sync met jouw token draait -- en dat is precies het soort fout waar deze hele
// verbouwing voor bedoeld is.

export type CredentialBron = "bureau" | "omgeving";

export interface BureauCredentials {
  credentials: GoogleAdsCredentials;
  bron: CredentialBron;
  /** Het bureau waar dit voor geldt, als dat bekend is. */
  agencyId: string | null;
}

/**
 * De product-eigen delen uit de omgeving. Null als de OAuth-client ontbreekt (id of secret leeg of
 * alleen witruimte): zonder client valt er niets te praten, ongeacht welk bureau het is. De developer
 * token is optioneel: gezet komt hij getrimd mee, anders ontbreekt de sleutel helemaal (niet "" of
 * undefined). Dezelfde trim-regel als `productCompleet` in lib/sync/cron-koppeling.ts. Id en secret
 * gaan onbewerkt door, zoals altijd; alleen de controle trimt.
 */
function productDeel(): { clientId: string; clientSecret: string; developerToken?: string } | null {
  const gezet = (v: string | undefined) => !!v && v.trim() !== "";
  const clientId = process.env.GOOGLE_ADS_CLIENT_ID;
  const clientSecret = process.env.GOOGLE_ADS_CLIENT_SECRET;
  if (!gezet(clientId) || !gezet(clientSecret)) return null;
  const developerToken = process.env.GOOGLE_ADS_DEVELOPER_TOKEN?.trim();
  return { clientId: clientId!, clientSecret: clientSecret!, ...(developerToken ? { developerToken } : {}) };
}

/**
 * Of de product-eigen sleutels (OAuth-client id en secret) er zijn. Zonder die geeft
 * credentialsVoorBureau null, ook voor een bureau met een gezonde koppeling; wie dat verschil aan
 * een gebruiker moet uitleggen ("opnieuw verbinden" helpt dan niet), vraagt het hier eerst.
 */
export function googleProductsleutelsAanwezig(): boolean {
  return productDeel() !== null;
}

/**
 * De credentials zoals ze vandaag zijn: alles uit de omgeving.
 *
 * Blijft bestaan voor paden zonder bureau-context (het backfill-script, een handmatige aanroep)
 * en als terugval. Geeft null zodra client id, secret of refresh token ontbreekt; de developer token
 * is optioneel. (De refresh-token-check is bewust ongewijzigd: alleen falsy, geen trim.)
 */
export function credentialsUitOmgeving(): GoogleAdsCredentials | null {
  const p = productDeel();
  const refreshToken = process.env.GOOGLE_ADS_REFRESH_TOKEN;
  if (!p || !refreshToken) return null;
  return { ...p, refreshToken, managerCustomerId: process.env.GOOGLE_ADS_MANAGER_CUSTOMER_ID };
}

/**
 * De credentials voor één bureau: product-deel uit de omgeving, bureau-deel uit zijn koppeling.
 *
 * Valt terug op de omgeving als het bureau (nog) geen koppeling heeft, of een ingetrokken; NIET bij
 * een koppeling op 'verlopen' of 'fout', of op 'actief' zonder bruikbaar token (dan null, zie
 * hieronder). `bron` zegt welke
 * van de twee het werd; loggen op basis daarvan is de bedoeling.
 *
 * Null betekent: er zijn helemaal geen bruikbare credentials. Dat is iets anders dan "dit bureau
 * heeft niet gekoppeld", en de aanroeper hoort dat verschil te kunnen maken -- vandaar `bron` in
 * plaats van een enkel resultaat.
 */
export async function credentialsVoorBureau(
  supabase: SupabaseClient,
  agencyId: string | null | undefined
): Promise<BureauCredentials | null> {
  const p = productDeel();
  if (!p) return null;

  if (agencyId) {
    const koppeling = await leesKoppeling(supabase, agencyId, "google_ads");
    // Een KAPOTTE koppeling ('verlopen': invalid_grant, zie verwerkGoogleToegang; 'fout': een
    // herkoppeling die mislukte) valt NIET terug op de omgeving. Dit bureau heeft een eigen MCC;
    // het omgevingstoken praat via dat van het platform, en dat is erger dan een mislukte call
    // (zie hieronder). Bovendien verdween zo na één nacht de melding "opnieuw koppelen": de cron
    // vond credentials en schreef success of failed in plaats van toegang_verlopen (review
    // kettingtest, december 2026). Null laat de cron redenZonderCredentials schrijven ("staat op
    // 'verlopen' ...; opnieuw koppelen") en de route een duidelijke fout geven. Hetzelfde geldt voor
    // een rij op 'actief' zonder bruikbaar token (token_ref leeg, of de kluis leeg): die viel tot
    // R19 nog stil terug. De terugval blijft alleen voor een bureau zonder rij, of met een bewust
    // ingetrokken koppeling (leesBureauToken, O8).
    const token = await leesBureauToken(supabase, koppeling);
    if (token.toestand === "kapot") return null;
    if (token.toestand === "bruikbaar" && koppeling && token.geheim) {
      return {
        credentials: {
          ...p,
          refreshToken: token.geheim,
          // Het MCC-id van het bureau. Ontbreekt het, dan geen terugval op dat van de
          // omgeving: dan zou dit bureau via ÉÉN ander manager-account praten, en dat is
          // erger dan een mislukte call.
          managerCustomerId: koppeling.externalId ?? undefined,
        },
        bron: "bureau",
        agencyId,
      };
    }
  }

  const omgeving = credentialsUitOmgeving();
  if (!omgeving) return null;
  return { credentials: omgeving, bron: "omgeving", agencyId: agencyId ?? null };
}

/**
 * Hetzelfde, maar vanaf een klant. De meeste routes kennen een clientId en geen agencyId.
 *
 * Onbekende klant: terugval op de omgeving, niet weigeren. De aanroeper heeft dan een andere
 * reden om te stoppen (de klant bestaat niet), en die hoort niet als "geen credentials" te
 * lezen -- dat stuurt iemand naar de verkeerde instelling.
 */
export async function credentialsVoorKlant(
  supabase: SupabaseClient,
  clientId: string | null | undefined
): Promise<BureauCredentials | null> {
  const agencyId = clientId ? (await klantVanId(supabase, clientId))?.agencyId ?? null : null;
  return credentialsVoorBureau(supabase, agencyId);
}
