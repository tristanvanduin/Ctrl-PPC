import type { SupabaseClient } from "@supabase/supabase-js";
import { isOntbrekendeTabel } from "@/lib/meta/sync";
import { trekGoogleTokenIn, type RevokeUitkomst } from "@/lib/api/google-oauth";

// ============================================================================
// DE PLATFORMKOPPELING PER BUREAU
// ============================================================================
//
// Zie de kop van scripts/migrations/062_bureaukoppelingen.sql voor het model. Kort:
//
//   developer token, OAuth client   →  van het product, uit de omgeving
//   refresh token, MCC/business-id  →  van het bureau, uit deze tabel
//
// Het refresh token zelf staat NIET in agency_connections maar in vault.secrets; de kolom
// token_ref wijst ernaar. Deze module is de enige plek die dat weet.
//
// ── WAAROM DE VAULT VIA RPC EN NIET VIA EEN QUERY ──────────────────────────
//
// PostgREST bedient standaard alleen het public-schema; vault.secrets ligt daarbuiten. Daarom
// gaan het schrijven en lezen via twee kleine SQL-functies in public (migratie 063), met
// SECURITY DEFINER en EXECUTE alleen voor service_role. Dat is bovendien de nauwere deur: de
// applicatie kan één geheim zetten en één geheim ophalen, en niet de hele kluis doorzoeken.

// "google_analytics" en niet "ga4": de vault-naamregex in migratie 063 (^oauth_[a-z_]+_...) staat
// geen cijfers toe in het providersegment, en "ga4" bevat er een. Bewust geen migratie om die
// regex te verruimen — een provider-naam zonder cijfer is de kleinere, veiligere wijziging. De
// GA4-module zelf (lib/ga4/) heet ongewijzigd ga4; dit is uitsluitend de OAuth-providerwaarde.
export type Provider = "google_ads" | "meta" | "linkedin" | "microsoft_ads" | "google_analytics" | "search_console";

export const PROVIDERS: readonly Provider[] = ["google_ads", "meta", "linkedin", "microsoft_ads", "google_analytics", "search_console"];

export type KoppelingStatus = "actief" | "verlopen" | "ingetrokken" | "fout";

export interface Koppeling {
  agencyId: string;
  provider: Provider;
  /** MCC-id bij Google, business-id bij Meta, organisatie-URN bij LinkedIn. */
  externalId: string | null;
  scopes: string[];
  status: KoppelingStatus;
  expiresAt: string | null;
  connectedAt: string | null;
  lastRefreshedAt: string | null;
  lastError: string | null;
  /** Of er een geheim aan hangt. NOOIT het geheim zelf -- dat gaat alleen via leesRefreshToken. */
  heeftToken: boolean;
}

interface Rij {
  agency_id: string;
  provider: string;
  external_id: string | null;
  token_ref: string | null;
  scopes: string[] | null;
  status: string | null;
  expires_at: string | null;
  connected_at: string | null;
  last_refreshed_at: string | null;
  last_error: string | null;
}

const KOLOMMEN =
  "agency_id, provider, external_id, token_ref, scopes, status, expires_at, connected_at, last_refreshed_at, last_error";

function naarKoppeling(r: Rij): Koppeling {
  return {
    agencyId: r.agency_id,
    provider: r.provider as Provider,
    externalId: r.external_id,
    scopes: r.scopes ?? [],
    status: (r.status ?? "fout") as KoppelingStatus,
    expiresAt: r.expires_at,
    connectedAt: r.connected_at,
    lastRefreshedAt: r.last_refreshed_at,
    lastError: r.last_error,
    heeftToken: r.token_ref != null,
  };
}

/** De naam waaronder het geheim in de vault staat. Uniek per bureau en platform. */
export function geheimNaam(agencyId: string, provider: Provider): string {
  return `oauth_${provider}_${agencyId}`;
}

/**
 * De koppeling van één bureau voor één platform, ZONDER het token.
 *
 * Dit is de functie die schermen en statuschecks gebruiken. Wie het token nodig heeft, vraagt er
 * apart om -- zo is aan de aanroep te zien dat er een geheim uit de kluis komt, en staat dat niet
 * per ongeluk in een object dat ergens gelogd wordt.
 */
export async function leesKoppeling(
  supabase: SupabaseClient,
  agencyId: string,
  provider: Provider
): Promise<Koppeling | null> {
  return (await leesKoppelingMetFout(supabase, agencyId, provider)).koppeling;
}

/**
 * Hetzelfde, maar met het verschil tussen "geen rij" en "niet leesbaar" (een error of een
 * uitzondering van de database): `fout` is dan gezet en `koppeling` null. leesKoppeling gooit dat
 * verschil weg; wie fail closed moet beslissen (googleToegangVoorBureau, ontkoppelEnTrekIn), leest
 * deze. De fouttekst is die van de database, nooit een geheim (de kolommen bevatten er geen).
 */
export async function leesKoppelingMetFout(
  supabase: SupabaseClient,
  agencyId: string,
  provider: Provider
): Promise<{ koppeling: Koppeling | null; fout: string | null }> {
  try {
    const { data, error } = await supabase
      .from("agency_connections").select(KOLOMMEN)
      .eq("agency_id", agencyId).eq("provider", provider).maybeSingle();
    if (error) return { koppeling: null, fout: (error as { message?: string }).message ?? "leesfout" };
    if (!data) return { koppeling: null, fout: null };
    return { koppeling: naarKoppeling(data as Rij), fout: null };
  } catch (e) {
    return { koppeling: null, fout: e instanceof Error ? e.message : String(e) };
  }
}

/** Alle koppelingen van een bureau, zonder tokens. Voor het instellingenscherm. */
export async function leesKoppelingen(
  supabase: SupabaseClient,
  agencyId: string
): Promise<Koppeling[]> {
  try {
    const { data, error } = await supabase
      .from("agency_connections").select(KOLOMMEN).eq("agency_id", agencyId);
    if (error || !data) return [];
    return (data as Rij[]).map(naarKoppeling).sort((a, b) => a.provider.localeCompare(b.provider));
  } catch {
    return [];
  }
}

/**
 * Legt een verse toestemming vast: het token in de vault, de rest in de tabel.
 *
 * ── HET REFRESH TOKEN MAG NOOIT DOOR EEN LEGE WAARDE OVERSCHREVEN WORDEN ───
 *
 * Google geeft alleen een refresh token mee als de toestemming met `prompt=consent` is gevraagd.
 * Doet een bureau een herkoppeling zonder die parameter, dan komt er GEEN token terug. Zou deze
 * functie dat als "geen token" wegschrijven, dan is de koppeling stil kapot: de tabel zegt
 * actief, de kluis is leeg, en de sync valt pas 's nachts om.
 *
 * Daarom: een leeg token laat het bestaande geheim staan en werkt alleen de rest bij. Dat is de
 * veilige richting -- een oud token dat nog werkt is beter dan geen token.
 */
export async function bewaarKoppeling(
  supabase: SupabaseClient,
  input: {
    agencyId: string;
    provider: Provider;
    refreshToken?: string | null;
    externalId?: string | null;
    scopes?: string[];
    expiresAt?: string | null;
    connectedBy?: string | null;
  }
): Promise<{ ok: boolean; fout?: string }> {
  const { agencyId, provider } = input;
  try {
    let tokenRef: string | null = null;
    const token = (input.refreshToken ?? "").trim();
    if (token) {
      const { data, error } = await supabase.rpc("bewaar_oauth_geheim", {
        p_naam: geheimNaam(agencyId, provider),
        p_waarde: token,
      });
      if (error) return { ok: false, fout: `vault: ${error.message}` };
      tokenRef = data as string;
    }

    const rij: Record<string, unknown> = {
      agency_id: agencyId,
      provider,
      external_id: input.externalId ?? null,
      scopes: input.scopes ?? [],
      status: "actief",
      expires_at: input.expiresAt ?? null,
      connected_by: input.connectedBy ?? null,
      last_error: null,
      updated_at: new Date().toISOString(),
    };
    // Alleen zetten als er echt een nieuw token is; zie de opmerking hierboven.
    if (tokenRef) {
      rij.token_ref = tokenRef;
      rij.last_refreshed_at = new Date().toISOString();
    }

    const { error } = await supabase
      .from("agency_connections").upsert(rij, { onConflict: "agency_id,provider" });
    if (error) return { ok: false, fout: error.message };
    return { ok: true };
  } catch (e) {
    return { ok: false, fout: e instanceof Error ? e.message : String(e) };
  }
}

/**
 * Zet alleen external_id (het MCC bij Google) op een BESTAANDE koppelingsrij. Raakt token, scopes,
 * status en verbinder niet: daarom niet via bewaarKoppeling, die alle kolommen schrijft (scopes [],
 * status actief, connected_by null) en zo een ingetrokken rij weer actief zou maken. Nul rijen
 * bijgewerkt is een fout ("geen koppelingsrij"): een MCC zonder koppeling heeft geen betekenis.
 * Gooit nooit. Aanroepers: lib/tenancy/google-accountkeuze.ts (na de OAuth-callback en de
 * MCC-keuze in Instellingen).
 */
export async function zetKoppelingExternId(
  supabase: SupabaseClient,
  agencyId: string,
  provider: Provider,
  externalId: string | null
): Promise<{ ok: boolean; fout?: string }> {
  try {
    const { data, error } = await supabase
      .from("agency_connections")
      .update({ external_id: externalId, updated_at: new Date().toISOString() })
      .eq("agency_id", agencyId).eq("provider", provider)
      .select("agency_id");
    if (error) return { ok: false, fout: error.message };
    if (!Array.isArray(data) || data.length === 0) return { ok: false, fout: "geen koppelingsrij" };
    return { ok: true };
  } catch (e) {
    return { ok: false, fout: e instanceof Error ? e.message : String(e) };
  }
}

/**
 * Het refresh token uit de kluis. Null als er geen koppeling of geen geheim is.
 *
 * Aparte functie, en met opzet niet als veld op Koppeling: een geheim dat meelift in een object
 * belandt vroeg of laat in een logregel of een foutrapport.
 */
export async function leesRefreshToken(
  supabase: SupabaseClient,
  agencyId: string,
  provider: Provider
): Promise<string | null> {
  return (await leesRefreshTokenMetFout(supabase, agencyId, provider)).geheim;
}

/** Hetzelfde, met het verschil tussen "leeg" en "kluis niet leesbaar" (rpc-error of uitzondering). */
async function leesRefreshTokenMetFout(
  supabase: SupabaseClient,
  agencyId: string,
  provider: Provider
): Promise<{ geheim: string | null; fout: string | null }> {
  try {
    const { data, error } = await supabase.rpc("lees_oauth_geheim", {
      p_naam: geheimNaam(agencyId, provider),
    });
    if (error) return { geheim: null, fout: (error as { message?: string }).message ?? "kluis niet leesbaar" };
    const waarde = (data as string | null) ?? null;
    return { geheim: waarde && waarde.trim() ? waarde : null, fout: null };
  } catch (e) {
    return { geheim: null, fout: e instanceof Error ? e.message : String(e) };
  }
}

/**
 * Wat een bureaurij betekent voor de credentials van een sync. Eén regel voor alle kanalen
 * (Google in credentials.ts, Meta/LinkedIn/Microsoft in kanaal-credentials.ts, Instellingen in
 * lib/sync/kanaal-koppeling.ts en /api/connections):
 *
 *   "geen"        geen rij, of een bewust ingetrokken koppeling: voor de KANALEN mag de terugval op de
 *                 omgeving (kettingtest O8); voor Google telt `geen` sinds 8 december 2026 niet meer
 *                 als terugval (googleToegangVoorBureau in credentials.ts maakt daar "niet gekoppeld"
 *                 of "ingetrokken" van);
 *   "kapot"       'verlopen', 'fout', of 'actief' zonder bruikbaar token (token_ref leeg, of de
 *                 kluis geeft niets of iets onbruikbaars): GEEN terugval, opnieuw koppelen (R14,
 *                 R18, R19). Een rij op 'actief' waarvan het token ontbreekt, is een koppeling die
 *                 stuk is, niet een bureau dat nooit koppelde: met de terugval draaide dat bureau
 *                 stil op de sleutels van het platform;
 *   "bruikbaar"   'actief' met een geheim uit de kluis; `geheim` is gezet.
 *
 * `bruikbaar` keurt de inhoud van het geheim (bij de kanalen: een JSON-payload zonder refreshToken
 * telt als leeg). `reden` is leesbare tekst zonder het geheim, voor Instellingen en de foutmelding.
 */
export type BureauTokenToestand = "geen" | "kapot" | "bruikbaar";

export async function leesBureauToken(
  supabase: SupabaseClient,
  koppeling: Koppeling | null,
  bruikbaar: (geheim: string) => boolean = () => true
): Promise<{ toestand: BureauTokenToestand; geheim: string | null; reden: string | null }> {
  if (!koppeling || koppeling.status === "ingetrokken") return { toestand: "geen", geheim: null, reden: null };
  if (koppeling.status !== "actief") {
    return { toestand: "kapot", geheim: null, reden: `staat op '${koppeling.status}'${koppeling.lastError ? `: ${koppeling.lastError.slice(0, 300)}` : ""}` };
  }
  if (!koppeling.heeftToken) return { toestand: "kapot", geheim: null, reden: "staat op 'actief' zonder token" };
  const geheim = await leesRefreshToken(supabase, koppeling.agencyId, koppeling.provider);
  if (!geheim || !bruikbaar(geheim)) {
    return { toestand: "kapot", geheim: null, reden: "staat op 'actief', maar de kluis geeft geen bruikbaar token" };
  }
  return { toestand: "bruikbaar", geheim, reden: null };
}

/**
 * Trekt een koppeling in: het geheim uit de kluis, de rij op 'ingetrokken'.
 *
 * De RIJ blijft staan en wordt niet verwijderd. Reden: je wilt kunnen zien dát er een koppeling
 * was en wanneer hij eindigde. Een verdwenen rij leest als "nooit gekoppeld", en dat is een ander
 * verhaal dan "de klant heeft de toegang ingetrokken".
 */
export async function trekKoppelingIn(
  supabase: SupabaseClient,
  agencyId: string,
  provider: Provider,
  reden = "ingetrokken door het bureau"
): Promise<{ ok: boolean; fout?: string; kluisGewist?: boolean }> {
  // kluisGewist: of het geheim aantoonbaar uit de kluis is. Mislukt daarna de rij-update, dan is ok
  // false maar het token wel weg; ontkoppelEnTrekIn trekt het dan toch bij Google in (anders bleef
  // het daar geldig zonder dat Ctrl PPC het nog had om in te trekken).
  let kluisGewist = false;
  try {
    // Supabase gooit bij een mislukte rpc niet, maar geeft { error } terug. Dat werd hier genegeerd,
    // zodat een kluis die niet wiste toch ok gaf: de ontkoppelknop zei "ontkoppeld" en het
    // verwijderverzoek van Meta gaf een bevestigingscode, terwijl het token er nog stond. Mislukt
    // het wissen, dan blijft ook de rij zoals hij was: "actief" met een token klopt dan nog.
    const { error: kluisFout } = await supabase.rpc("wis_oauth_geheim", { p_naam: geheimNaam(agencyId, provider) });
    if (kluisFout) return { ok: false, fout: `vault: ${kluisFout.message}`, kluisGewist };
    kluisGewist = true;
    const { error } = await supabase
      .from("agency_connections")
      .update({ status: "ingetrokken", token_ref: null, last_error: reden, updated_at: new Date().toISOString() })
      .eq("agency_id", agencyId).eq("provider", provider);
    if (error) return { ok: false, fout: error.message, kluisGewist };
    if (provider === "meta") {
      // Wie bij dit bureau Meta-toestemming gaf (migratie 112, lib/meta/gegevensverwijdering.ts).
      // Zonder token is er niets meer om dat id voor te bewaren. Een ontbrekende tabel is geen
      // fout: dan was er ook niets vastgelegd.
      const { error: e2 } = await supabase.from("meta_app_gebruikers").delete().eq("agency_id", agencyId);
      if (e2 && !isOntbrekendeTabel(e2)) return { ok: false, fout: `meta_app_gebruikers: ${e2.message}`, kluisGewist };
    }
    return { ok: true, kluisGewist };
  } catch (e) {
    return { ok: false, fout: e instanceof Error ? e.message : String(e), kluisGewist };
  }
}

// ── ONTKOPPELEN MET INTREKKEN BIJ GOOGLE (blokkade 4, 8 december 2026) ──────────────────────────
//
// trekKoppelingIn blijft ongewijzigd voor Meta en het verwijderverzoek (lib/meta/gegevensverwijdering.ts).
// Voor de knop Ontkoppelen komt daar bij Google de revoke bij (lib/api/google-oauth.ts):
//
//   1. het token uit de kluis lezen, VOOR het wissen (ook bij een rij op 'verlopen' met een geheim);
//   2. lokaal intrekken. Mislukt het kluiswissen zelf, dan geen revoke: de rij blijft actief met een
//      werkend token, en een ingetrokken token bij Google naast een actieve rij hier klopt niet.
//      Is de kluis WEL gewist maar faalt de rij-update, dan wel revoke: het token bestaat dan alleen
//      nog in het geheugen van deze aanroep, en anders bleef het bij Google voorgoed geldig;
//   3. revoke. Een mislukte revoke maakt het ontkoppelen NIET ongedaan: lokaal is het token weg en
//      Ctrl PPC leest niet meer (credentials.ts kent geen terugval). De route geeft een waarschuwing.
//
// Google trekt bij een revoke de hele toestemming van dat Google-account voor deze OAuth-client in.
// Google Ads, GA4 en Search Console delen die client (oauth-providers.ts). Heeft dit bureau nog een
// andere Google-koppeling waarvan het token nog kan werken ('actief' of 'fout'), dan zou de revoke
// die waarschijnlijk ook breken (de volgende lezing geeft invalid_grant). Daarom dan GEEN revoke
// ("overgeslagen") en een waarschuwing. Een andere koppeling op 'verlopen' telt NIET mee: dat is een
// bewezen dood token (invalid_grant, markeerKoppelingVerlopen), daar valt niets meer te breken, en
// anders hield een dode GA4-rij de revoke van Google Ads voor altijd tegen. 'ingetrokken' telt ook
// niet mee. Is zo'n andere rij NIET LEESBAAR, dan ook "overgeslagen" (fail closed): liever een token
// dat bij Google blijft staan (met de waarschuwing) dan een stil gebroken GA4/SC-koppeling.
//
// Na "overgeslagen" blijft de toestemming bij Google staan tot iemand hem bij
// myaccount.google.com/permissions intrekt. Alleen als alle Google-koppelingen van het bureau
// hetzelfde Google-account gebruiken, trekt het laatste ontkoppelen hem alsnog in; koppelde het
// bureau Ads en GA4/SC met verschillende Google-accounts, dan revoket het laatste ontkoppelen alleen
// de toestemming van dat ene account. Welk Google-account achter een rij zit, legt Ctrl PPC niet vast
// (de koppeling vraagt geen openid/e-mail-scope), dus dat is hier niet te zien.
//
// Over bureaus heen is het evenmin te zien: koppelen twee bureaus met hetzelfde Google-account, dan
// maakt ontkoppelen bij het ene het token van het andere ongeldig. Geen datalek; dat bureau ziet
// "opnieuw koppelen". Bekende beperking, vastgelegd in docs/google-verificatie-aanvraag.md.
//
// Geen token en toch geen "geen_token": staat er een token_ref op de rij, of was de rij of de kluis
// niet leesbaar, en komt er geen geheim uit de kluis, dan weten we niet of er bij Google nog een
// token leeft. Dat is revoke "mislukt" (reden: token niet leesbaar uit de kluis), zodat de route de
// waarschuwing met de link naar myaccount geeft. "geen_token" is alleen voor een rij zonder token_ref
// (of zonder rij) met een leesbare, lege kluis.

export const GOOGLE_PROVIDERS: ReadonlySet<Provider> = new Set<Provider>(["google_ads", "google_analytics", "search_console"]);

export type RevokeStand =
  | RevokeUitkomst["soort"]
  /** Google-provider zonder token_ref en met een leesbare, lege kluis: niets om in te trekken. */
  | "geen_token"
  /** Geen Google-provider. */
  | "niet_van_toepassing"
  /** Een andere Google-koppeling van dit bureau leeft nog of is niet leesbaar; zie de kop hierboven. */
  | "overgeslagen"
  /** Lokaal intrekken mislukte vóór het kluiswissen: bewust geen revoke. */
  | "niet_geprobeerd";

export interface OntkoppelUitkomst {
  ok: boolean;
  /** Alleen bij !ok: wat er lokaal misging. */
  fout?: string;
  revoke: RevokeStand;
  /** Bij revoke "mislukt": de reden, zonder het token. */
  revokeFout?: string;
  /** Bij revoke "overgeslagen": de Google-koppelingen die nog leven. */
  andereGoogleKoppelingen?: Provider[];
  /** Bij revoke "overgeslagen": de Google-koppelingen die niet te lezen waren (fail closed). */
  onleesbareGoogleKoppelingen?: Provider[];
}

/** De statussen waarin het token van een andere Google-koppeling nog kan werken; zie de kop. */
const GOOGLE_TOKEN_KAN_LEVEN: ReadonlySet<KoppelingStatus> = new Set<KoppelingStatus>(["actief", "fout"]);

export async function ontkoppelEnTrekIn(
  supabase: SupabaseClient,
  agencyId: string,
  provider: Provider,
  opties: { trekIn?: (token: string) => Promise<RevokeUitkomst> } = {}
): Promise<OntkoppelUitkomst> {
  const google = GOOGLE_PROVIDERS.has(provider);
  let token: string | null = null;
  let onleesbaar: string | null = null;
  const andere: Provider[] = [];
  const andereOnleesbaar: Provider[] = [];
  if (google) {
    const eigen = await leesKoppelingMetFout(supabase, agencyId, provider);
    const kluis = await leesRefreshTokenMetFout(supabase, agencyId, provider);
    token = kluis.geheim;
    if (!token && (kluis.fout || eigen.fout || eigen.koppeling?.heeftToken)) {
      onleesbaar = "het token was niet leesbaar uit de kluis";
    }
    if (token) {
      for (const p of GOOGLE_PROVIDERS) {
        if (p === provider) continue;
        const k = await leesKoppelingMetFout(supabase, agencyId, p);
        if (k.fout) andereOnleesbaar.push(p);
        else if (k.koppeling && GOOGLE_TOKEN_KAN_LEVEN.has(k.koppeling.status)) andere.push(p);
      }
    }
  }

  const lokaal = await trekKoppelingIn(supabase, agencyId, provider);
  const fout = lokaal.ok ? undefined : (lokaal.fout ?? "Ontkoppelen mislukt");
  if (!lokaal.ok && !lokaal.kluisGewist) return { ok: false, fout, revoke: "niet_geprobeerd" };
  if (!google) return { ok: lokaal.ok, fout, revoke: "niet_van_toepassing" };
  if (onleesbaar) return { ok: lokaal.ok, fout, revoke: "mislukt", revokeFout: onleesbaar };
  if (!token) return { ok: lokaal.ok, fout, revoke: "geen_token" };
  if (andere.length > 0 || andereOnleesbaar.length > 0) {
    return {
      ok: lokaal.ok, fout, revoke: "overgeslagen",
      andereGoogleKoppelingen: andere,
      ...(andereOnleesbaar.length > 0 ? { onleesbareGoogleKoppelingen: andereOnleesbaar } : {}),
    };
  }

  let uit: RevokeUitkomst;
  try {
    uit = await (opties.trekIn ?? trekGoogleTokenIn)(token);
  } catch (e) {
    // trekGoogleTokenIn gooit niet; een ingeprikte variant zou het kunnen.
    uit = { soort: "mislukt", fout: (e instanceof Error ? e.message : String(e)).split(token).join("[token]") };
  }
  return uit.soort === "mislukt"
    ? { ok: lokaal.ok, fout, revoke: "mislukt", revokeFout: uit.fout }
    : { ok: lokaal.ok, fout, revoke: uit.soort };
}

/** Markeert een koppeling als kapot, met de reden erbij. Verandert het geheim niet. */
export async function markeerKoppelingFout(
  supabase: SupabaseClient,
  agencyId: string,
  provider: Provider,
  fout: string
): Promise<void> {
  try {
    await supabase.from("agency_connections")
      .update({ status: "fout", last_error: fout.slice(0, 500), updated_at: new Date().toISOString() })
      .eq("agency_id", agencyId).eq("provider", provider);
  } catch {
    // Stil: het markeren van een fout mag geen tweede fout veroorzaken.
  }
}

/**
 * Markeert een koppeling als VERLOPEN: het platform heeft het token bewezen geweigerd
 * (invalid_grant), zie verwerkGoogleToegang in lib/sync/toegangsfout.ts. Verandert het geheim niet;
 * opnieuw koppelen via Instellingen zet hem weer op actief. Gooit nooit.
 */
export async function markeerKoppelingVerlopen(
  supabase: SupabaseClient,
  agencyId: string,
  provider: Provider,
  fout: string
): Promise<void> {
  try {
    await supabase.from("agency_connections")
      .update({ status: "verlopen", last_error: fout.slice(0, 500), updated_at: new Date().toISOString() })
      .eq("agency_id", agencyId).eq("provider", provider);
  } catch {
    // Stil, zoals markeerKoppelingFout: het markeren mag geen tweede fout veroorzaken.
  }
}

// ── Verloopbewaking ─────────────────────────────────────────────────────────

/** Vanaf hoeveel dagen vóór het verlopen er gewaarschuwd wordt. */
export const VERLOOPWAARSCHUWING_DAGEN = 14;

export type Verloopoordeel =
  | { toestand: "geen_verval" }
  | { toestand: "ruim"; dagen: number }
  | { toestand: "binnenkort"; dagen: number; tekst: string }
  | { toestand: "verlopen"; dagen: number; tekst: string };

/**
 * Hoe een koppeling ervoor staat qua verval. Puur: geen database, geen klok tenzij meegegeven.
 *
 * ── WAAROM DIT ER IS ───────────────────────────────────────────────────────
 *
 * Google's refresh token verloopt niet maar kan ingetrokken worden; Meta's long-lived token
 * vervalt na ongeveer 60 dagen en LinkedIn's refresh token na ongeveer 365. Zonder bewaking merk
 * je dat op de nacht dat de sync stilvalt, en dan is de data al een dag oud voordat iemand kijkt.
 *
 * Een koppeling zonder expires_at is niet "in orde" maar "kent geen verval" -- dat onderscheid
 * staat er expliciet in, want het eerste zou een Meta-koppeling zonder datum stilzwijgend
 * goedkeuren.
 */
export function beoordeelVerval(
  expiresAt: string | null | undefined,
  nu: Date = new Date()
): Verloopoordeel {
  if (!expiresAt) return { toestand: "geen_verval" };
  const t = Date.parse(expiresAt);
  if (Number.isNaN(t)) return { toestand: "geen_verval" };
  const dagen = Math.floor((t - nu.getTime()) / 86_400_000);
  if (dagen < 0) {
    return {
      toestand: "verlopen",
      dagen,
      tekst: `De koppeling is ${Math.abs(dagen)} dag${Math.abs(dagen) === 1 ? "" : "en"} geleden verlopen. Opnieuw koppelen om te blijven synchroniseren.`,
    };
  }
  if (dagen <= VERLOOPWAARSCHUWING_DAGEN) {
    return {
      toestand: "binnenkort",
      dagen,
      tekst: `De koppeling verloopt over ${dagen} dag${dagen === 1 ? "" : "en"}. Koppel opnieuw voordat de synchronisatie stilvalt.`,
    };
  }
  return { toestand: "ruim", dagen };
}
