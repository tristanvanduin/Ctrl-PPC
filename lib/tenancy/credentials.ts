import type { SupabaseClient } from "@supabase/supabase-js";
import type { GoogleAdsCredentials } from "@/lib/api/google-ads";
import { leesBureauToken, leesKoppelingMetFout } from "./koppelingen";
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
// ── GEEN TERUGVAL OP DE OMGEVING (8 december 2026) ─────────────────────────
//
// Tot 8 december 2026 viel een bureau zonder koppeling (of met een ingetrokken koppeling) terug op
// GOOGLE_ADS_REFRESH_TOKEN en GOOGLE_ADS_MANAGER_CUSTOMER_ID uit de omgeving: het token en de MCC
// van het PLATFORM. Dat is precies de deur waar de Google-verificatie op afgekeurd zou worden
// (docs/google-verificatie-aanvraag.md, blokkades 3 en 4): bureau B las dan via de MCC van het
// platform, en "ontkoppelen" stopte het lezen niet. Ctrl PPC krijgt een eigen Google Cloud-project
// en elk bureau koppelt met zijn eigen Google-account via OAuth; die terugval is voor Google weg,
// zonder uitzondering voor de demo of het eigen bureau:
//
//   - live stond er al geen omgevingstoken, dus er valt niets weg wat werkte;
//   - de demo leest Google uit de geseede database (isSeededDemo) en raakt geen credentials;
//   - het eigen bureau koppelt zoals elk ander bureau, en dat is wat de verificatie wil zien;
//   - een uitzondering op bureau-id is een extra pad dat, verkeerd gezet, een bureau via het
//     platform-MCC laat lezen: het lek waar deze hele verbouwing over gaat.
//
// Wat er nu is: `googleToegangVoorBureau`/`googleToegangVoorKlant` met een toestand
// (geen_product, geen_bureau, niet_gekoppeld, niet_leesbaar, ingetrokken, kapot) en een vaste melding voor de
// route, plus `credentialsVoorBureau`/`credentialsVoorKlant` als dunne laag (null bij elk van
// die toestanden) voor de cron. `bron` is altijd "bureau": sinds 11 december 2026 hebben ook de
// kanalen (Meta, LinkedIn, Microsoft) geen terugval op het token van de omgeving meer
// (lib/tenancy/kanaal-credentials.ts, docs/gedeelde-accounts.md), dus kent het type alleen
// "bureau". `credentialsUitOmgeving` blijft alleen voor scripts zonder bureaucontext
// (scripts/backfill-google-ads.ts); lib/tenancy/__credentials_test.ts eist dat geen bestand in app/
// of lib/ hem nog aanroept.
//
// Blokkade 2 (het MCC na een OAuth-koppeling) zit in lib/tenancy/google-accountkeuze.ts: de callback
// zet external_id waar dat zonder twijfel kan, anders kiest het bureau zijn MCC in Instellingen. Staat
// er (nog) geen MCC, dan gaat er geen login-customer-id mee en ziet het bureautoken alleen de accounts
// die het gekoppelde Google-account rechtstreeks ziet.
//
// Merchant Center: de Google Ads-koppeling vraagt alleen de scope adwords. De Merchant API vraagt
// een eigen scope (content). `scopes` gaat daarom mee in de credentials, en
// syncMerchantProductSnapshots (lib/api/merchant-products.ts) vraagt Merchant niet live als die
// scope ontbreekt.

export type CredentialBron = "bureau";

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
 * De credentials uit de omgeving (het token en de MCC van het platform).
 *
 * ALLEEN voor scripts zonder bureaucontext (scripts/backfill-google-ads.ts). Nooit in app/ of lib/:
 * lib/tenancy/__credentials_test.ts (T-C9) faalt op elke aanroep daar. Geeft null zodra client id,
 * secret of refresh token ontbreekt; de developer token is optioneel. (De refresh-token-check is
 * bewust ongewijzigd: alleen falsy, geen trim.)
 */
export function credentialsUitOmgeving(): GoogleAdsCredentials | null {
  const p = productDeel();
  const refreshToken = process.env.GOOGLE_ADS_REFRESH_TOKEN;
  if (!p || !refreshToken) return null;
  return { ...p, refreshToken, managerCustomerId: process.env.GOOGLE_ADS_MANAGER_CUSTOMER_ID };
}

/**
 * Of de OAuth-client van het product er staat (id en secret): dan kan een bureau koppelen. Zonder die
 * geeft googleToegangVoorBureau `geen_product`, ook voor een bureau met een gezonde koppeling; wie dat
 * verschil aan een gebruiker moet uitleggen ("opnieuw verbinden" helpt dan niet), vraagt het hier eerst.
 */
export function googleProductGeconfigureerd(): boolean {
  return productDeel() !== null;
}

export type GoogleToegangToestand = "geen_product" | "geen_bureau" | "niet_gekoppeld" | "niet_leesbaar" | "ingetrokken" | "kapot";

export type GoogleToegang =
  | { ok: true; credentials: GoogleAdsCredentials; agencyId: string }
  | {
      ok: false;
      toestand: GoogleToegangToestand;
      agencyId: string | null;
      /** Vaste tekst voor de gebruiker en de routebody. Nooit een geheim, nooit last_error. */
      melding: string;
      /** Intern detail (bv. "staat op 'verlopen': invalid_grant") voor logs; NIET in een routebody. */
      reden: string | null;
      opnieuwKoppelen: boolean;
    };

export const GOOGLE_TOEGANG_MELDING: Record<GoogleToegangToestand, string> = {
  geen_product: "Google Ads is op dit platform niet geconfigureerd: de OAuth-client (GOOGLE_ADS_CLIENT_ID en GOOGLE_ADS_CLIENT_SECRET) ontbreekt.",
  geen_bureau: "Deze klant hoort niet bij een bureau, dus er is geen Google Ads-koppeling om mee te lezen.",
  niet_gekoppeld: "Google Ads is voor dit bureau nog niet gekoppeld. Koppel Google Ads via Instellingen.",
  // Een leesfout op agency_connections (time-out, storing) is iets anders dan "geen rij": dan niet
  // vragen om te koppelen, want een bureau met een werkende koppeling hoeft niets te doen.
  niet_leesbaar: "De Google Ads-koppeling van dit bureau kon nu niet gelezen worden. Probeer het over een paar minuten opnieuw.",
  ingetrokken: "De Google Ads-koppeling van dit bureau is ingetrokken. Koppel opnieuw via Instellingen om weer te lezen.",
  // Zonder last_error: deze tekst komt in de body van routes die ook een viewer of klantgebruiker
  // aanroept, en de foutteksten van de bureaukoppeling horen bij Instellingen (connection:manage).
  kapot: "De Google Ads-koppeling van dit bureau werkt niet meer (verlopen, fout of zonder bruikbaar token). Koppel opnieuw via Instellingen.",
};

function geenToegang(toestand: GoogleToegangToestand, agencyId: string | null, reden: string | null = null): GoogleToegang {
  return {
    ok: false, toestand, agencyId, reden,
    melding: GOOGLE_TOEGANG_MELDING[toestand],
    opnieuwKoppelen: toestand === "ingetrokken" || toestand === "kapot",
  };
}

/**
 * De Google Ads-toegang van één bureau: product-deel uit de omgeving, bureau-deel uit zijn koppeling.
 * GEEN terugval op de omgeving (zie de kop). Volgorde: geen OAuth-client, geen bureau, rij niet
 * leesbaar (niet_leesbaar, 503), geen rij, ingetrokken, kapot ('verlopen', 'fout', 'actief' zonder
 * bruikbaar token), bruikbaar.
 */
export async function googleToegangVoorBureau(
  supabase: SupabaseClient,
  agencyId: string | null | undefined
): Promise<GoogleToegang> {
  const p = productDeel();
  if (!p) return geenToegang("geen_product", agencyId ?? null);
  if (!agencyId) return geenToegang("geen_bureau", null);

  const { koppeling, fout } = await leesKoppelingMetFout(supabase, agencyId, "google_ads");
  // Een leesfout is geen "geen rij": fail closed (geen credentials), maar met een eigen toestand,
  // zodat het bureau niet de opdracht krijgt om te koppelen (review, 8 december 2026).
  if (fout) return geenToegang("niet_leesbaar", agencyId, `agency_connections niet leesbaar: ${fout.slice(0, 200)}`);
  if (!koppeling) return geenToegang("niet_gekoppeld", agencyId);
  // Vóór leesBureauToken: die geeft voor 'ingetrokken' en voor "geen rij" allebei `geen` (de
  // kanalen vallen dan terug, O8). Voor Google moeten ze uit elkaar: ingetrokken = opnieuw koppelen.
  if (koppeling.status === "ingetrokken") return geenToegang("ingetrokken", agencyId);

  const token = await leesBureauToken(supabase, koppeling);
  if (token.toestand !== "bruikbaar" || !token.geheim) return geenToegang("kapot", agencyId, token.reden);
  return {
    ok: true,
    agencyId,
    credentials: {
      ...p,
      refreshToken: token.geheim,
      // Het MCC-id van het bureau. Ontbreekt het (na een OAuth-koppeling vandaag altijd, blokkade
      // 2), dan geen login-customer-id: nooit dat van de omgeving.
      managerCustomerId: koppeling.externalId ?? undefined,
      // Wat de toestemming dekt. Merchant leest alleen live als de content-scope erbij zit.
      scopes: koppeling.scopes,
    },
  };
}

/**
 * Hetzelfde vanaf een klant. Onbekende klant of een leesfout op accounts: geen_bureau (fail closed;
 * de oude terugval op de omgeving vervalt).
 */
export async function googleToegangVoorKlant(
  supabase: SupabaseClient,
  clientId: string | null | undefined
): Promise<GoogleToegang> {
  if (!productDeel()) return geenToegang("geen_product", null);
  if (!clientId) return geenToegang("geen_bureau", null);
  const agencyId = (await klantVanId(supabase, clientId))?.agencyId ?? null;
  return googleToegangVoorBureau(supabase, agencyId);
}

/**
 * De HTTP-status bij geen toegang: 500 voor een ontbrekende OAuth-client, 503 voor een koppeling die
 * niet te lezen was (tijdelijk; opnieuw proberen), anders 409.
 */
export function googleToegangStatus(toestand: GoogleToegangToestand): number {
  if (toestand === "geen_product") return 500;
  if (toestand === "niet_leesbaar") return 503;
  return 409;
}

/** De routebody bij geen toegang, met de status van googleToegangStatus. */
export function googleToegangAntwoord(t: Extract<GoogleToegang, { ok: false }>): Response {
  return Response.json(
    { error: t.melding, connected: false, toestand: t.toestand, opnieuwKoppelen: t.opnieuwKoppelen },
    { status: googleToegangStatus(t.toestand) },
  );
}

/**
 * De credentials voor één bureau, of null. Dunne laag over googleToegangVoorBureau voor de cron
 * (die zijn eigen reden-tekst heeft, redenZonderCredentials). Null bij elke toestand zonder toegang:
 * geen rij, ingetrokken, kapot, geen bureau, geen OAuth-client. `bron` is altijd "bureau".
 */
export async function credentialsVoorBureau(
  supabase: SupabaseClient,
  agencyId: string | null | undefined
): Promise<BureauCredentials | null> {
  const t = await googleToegangVoorBureau(supabase, agencyId);
  return t.ok ? { credentials: t.credentials, bron: "bureau", agencyId: t.agencyId } : null;
}

/** Hetzelfde vanaf een klant. Onbekende klant: null (geen terugval meer). */
export async function credentialsVoorKlant(
  supabase: SupabaseClient,
  clientId: string | null | undefined
): Promise<BureauCredentials | null> {
  const t = await googleToegangVoorKlant(supabase, clientId);
  return t.ok ? { credentials: t.credentials, bron: "bureau", agencyId: t.agencyId } : null;
}
