// De databasekant van kanalen koppelen: de catalogus, het grootboek, de koppeltabellen en de signalen van de klant.
// Tabellen en functies: scripts/migrations/137_kanalen_koppelen.sql (GEDRAAID op 11 december 2026). Zonder die
// migratie zegt migratieAanwezig false en schrijft niets hier iets (de beperkte modus, zie de kop van de migratie).
//
// Alles via de service-rol, met de bureaugrens in de aanroeper (matrix.ts, de route): de agency_id komt uit de sessie,
// nooit uit het verzoek. Een queryfout is een fout (DataLaagFout), geen lege lijst.

import type { SupabaseClient } from "@supabase/supabase-js";
import { alleRijen, DataLaagFout, eis } from "@/lib/analysis/db-veilig";
import { isOntbrekendeTabel } from "@/lib/meta/sync";
import { isOntbrekendeKolom } from "@/lib/analysis/o2-targets-cost";
import { domeinProfiel } from "./domein";
import { isMerkCampagne } from "@/lib/second-opinion/zoektermen";
import { naamWoorden } from "./naam";
import type { CatalogusRij } from "./catalogus";
import type { AccountSignalen, KlantSignalen, Platform } from "./matcher";

export interface CatalogusRegel extends CatalogusRij {
  opgehaaldAt: string | null;
  /** Wanneer de signalen van dit account voor het laatst gelezen zijn; null = nooit. */
  signalenAt: string | null;
  /** Wanneer het lezen van de signalen het laatst geprobeerd is (gelukt of niet); null = nooit. */
  signalenPogingAt?: string | null;
  /** De laatste poging mislukte (de signalen zijn dan van een eerdere ronde, of leeg). */
  signalenMislukt?: boolean;
}

export type Stand = "gekoppeld" | "afgewezen" | "ongedaan";
export type Bron = "automatisch" | "voorstel" | "handmatig";

export interface GrootboekRij {
  id: string;
  clientId: string;
  platform: Platform;
  accountId: string;
  stand: Stand;
  bron: Bron;
  kans: number | null;
  bewijs: Record<string, unknown>;
  gemaaktAt: string;
  gemaaktDoor: string | null;
  ongedaanAt: string | null;
  /** Bij stand ongedaan: wat het was (gekoppeld of afgewezen). */
  vorigeStand: "gekoppeld" | "afgewezen" | null;
  controleAt: string | null;
  controleAfwijking: string[] | null;
}

/** Een rij uit meta_connections, linkedin_connections of microsoft_connections die niet uitgezet is. */
export interface KoppelRij {
  platform: Platform;
  clientId: string;
  accountId: string;
}

const KOPPELTABEL: Record<Platform, { tabel: "meta_connections" | "linkedin_connections" | "microsoft_connections"; kolom: string }> = {
  meta: { tabel: "meta_connections", kolom: "ad_account_id" },
  linkedin: { tabel: "linkedin_connections", kolom: "ad_account_urn" },
  microsoft: { tabel: "microsoft_connections", kolom: "account_id" },
};

/** Staan de tabellen van migratie 137 er? Een andere fout dan "tabel ontbreekt" gooit. */
export async function migratieAanwezig(db: SupabaseClient): Promise<boolean> {
  const a = await db.from("kanaal_koppelingen").select("id").limit(1);
  if (a.error) {
    if (isOntbrekendeTabel(a.error)) return false;
    throw new DataLaagFout("kanaal_koppelingen (aanwezig?)", a.error.message);
  }
  const b = await db.from("kanaal_accountcatalogus").select("account_id").limit(1);
  if (b.error) {
    if (isOntbrekendeTabel(b.error)) return false;
    throw new DataLaagFout("kanaal_accountcatalogus (aanwezig?)", b.error.message);
  }
  return true;
}

// ── De catalogus ────────────────────────────────────────────────────────────

const lijstVan = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : []);

export async function leesCatalogus(db: SupabaseClient, agencyId: string): Promise<CatalogusRegel[]> {
  const { rijen, afgekapt } = await alleRijen<Record<string, unknown>>(
    (van, tot) => db.from("kanaal_accountcatalogus")
      .select("platform, account_id, naam, valuta, tijdzone, status, customer_id, domeinen, hoofddomein, merknamen, tagdomeinen, telefoons, actief, opgehaald_at, signalen_at, signalen_poging_at, signalen_mislukt")
      .eq("agency_id", agencyId).order("platform").order("account_id").range(van, tot),
    "kanaal_accountcatalogus", { max: 5000 });
  if (afgekapt) throw new DataLaagFout("kanaal_accountcatalogus", "meer dan 5000 accounts in de catalogus van een bureau");
  return rijen.map((r) => ({
    platform: r.platform as Platform,
    accountId: String(r.account_id),
    naam: (r.naam as string | null) ?? null,
    valuta: (r.valuta as string | null) ?? null,
    tijdzone: (r.tijdzone as string | null) ?? null,
    status: (r.status as string | null) ?? null,
    customerId: (r.customer_id as string | null) ?? null,
    domeinen: lijstVan(r.domeinen),
    hoofddomein: typeof r.hoofddomein === "string" && r.hoofddomein ? r.hoofddomein : null,
    merknamen: lijstVan(r.merknamen),
    tagdomeinen: lijstVan(r.tagdomeinen),
    telefoons: lijstVan(r.telefoons),
    actief: typeof r.actief === "boolean" ? r.actief : null,
    signalenGelezen: true,
    opgehaaldAt: (r.opgehaald_at as string | null) ?? null,
    signalenAt: (r.signalen_at as string | null) ?? null,
    signalenPogingAt: (r.signalen_poging_at as string | null) ?? null,
    signalenMislukt: r.signalen_mislukt === true,
  }));
}

export function naarAccountSignalen(r: CatalogusRij): AccountSignalen {
  return {
    platform: r.platform, accountId: r.accountId, naam: r.naam, valuta: r.valuta, tijdzone: r.tijdzone,
    domeinen: r.domeinen, hoofddomein: r.hoofddomein, merknamen: r.merknamen, tagdomeinen: r.tagdomeinen, telefoons: r.telefoons, actief: r.actief,
  };
}

const kort = (xs: string[], n = 20) => xs.slice(0, n).map((x) => x.slice(0, 200));

/**
 * Zet de catalogus van een bureau voor één platform op `rijen`. Alleen als `volledig` (de lijst is helemaal gelezen,
 * niet afgekapt) verdwijnen de accounts die het bureau niet meer ziet; anders blijven ze staan.
 */
export async function vervangCatalogus(
  db: SupabaseClient, agencyId: string, platform: Platform, rijen: readonly CatalogusRij[], volledig: boolean, nu = new Date().toISOString(),
): Promise<{ geschreven: number; verwijderd: number }> {
  const eigen = rijen.filter((r) => r.platform === platform);
  // Twee soorten rijen: met gelezen signalen (alles schrijven) en zonder (alleen de basis, zodat de signalen van een
  // vorige ronde blijven staan als een account deze keer buiten de grens of de deadline viel).
  const basis = (r: CatalogusRij) => ({
    agency_id: agencyId, platform, account_id: r.accountId, naam: r.naam?.slice(0, 300) ?? null, valuta: r.valuta, tijdzone: r.tijdzone?.slice(0, 64) ?? null,
    status: r.status?.slice(0, 40) ?? null, customer_id: r.customerId, opgehaald_at: nu,
  });
  const vol = eigen.filter((r) => r.signalenGelezen).map((r) => ({
    ...basis(r), domeinen: kort(r.domeinen), hoofddomein: r.hoofddomein?.slice(0, 200) ?? null, merknamen: kort(r.merknamen),
    tagdomeinen: kort(r.tagdomeinen), telefoons: kort(r.telefoons), actief: r.actief, signalen_at: nu,
    signalen_poging_at: nu, signalen_mislukt: false,
  }));
  // Geprobeerd maar mislukt: de oude signalen blijven, de poging wordt vastgelegd (zodat het account achteraan schuift).
  const mislukt = eigen.filter((r) => !r.signalenGelezen && r.signalenPoging).map((r) => ({ ...basis(r), signalen_poging_at: nu, signalen_mislukt: true }));
  const kaal = eigen.filter((r) => !r.signalenGelezen && !r.signalenPoging).map(basis);
  for (const groep of [vol, mislukt, kaal]) {
    for (let i = 0; i < groep.length; i += 200) {
      const { error } = await db.from("kanaal_accountcatalogus").upsert(groep.slice(i, i + 200), { onConflict: "agency_id,platform,account_id" });
      if (error) throw new DataLaagFout("kanaal_accountcatalogus (schrijven)", error.message);
    }
  }
  let verwijderd = 0;
  if (volledig) {
    const bestaand = eis(await db.from("kanaal_accountcatalogus").select("account_id").eq("agency_id", agencyId).eq("platform", platform),
      "kanaal_accountcatalogus (bestaand)") as { account_id: string }[];
    const nieuw = new Set(eigen.map((r) => r.accountId));
    const weg = bestaand.map((r) => r.account_id).filter((id) => !nieuw.has(id));
    for (let i = 0; i < weg.length; i += 100) {
      const { error } = await db.from("kanaal_accountcatalogus").delete()
        .eq("agency_id", agencyId).eq("platform", platform).in("account_id", weg.slice(i, i + 100));
      if (error) throw new DataLaagFout("kanaal_accountcatalogus (opruimen)", error.message);
    }
    verwijderd = weg.length;
  }
  return { geschreven: eigen.length, verwijderd };
}

// ── Het grootboek ───────────────────────────────────────────────────────────

export async function leesGrootboek(db: SupabaseClient, agencyId: string): Promise<GrootboekRij[]> {
  const { rijen, afgekapt } = await alleRijen<Record<string, unknown>>(
    (van, tot) => db.from("kanaal_koppelingen")
      .select("id, client_id, platform, account_id, stand, bron, kans, bewijs, gemaakt_at, gemaakt_door, ongedaan_at, vorige_stand, controle_at, controle_afwijking")
      .eq("agency_id", agencyId).order("gemaakt_at", { ascending: false }).order("id").range(van, tot),
    "kanaal_koppelingen", { max: 20_000 });
  if (afgekapt) throw new DataLaagFout("kanaal_koppelingen", "meer dan 20.000 rijen voor een bureau");
  return rijen.map((r) => ({
    id: String(r.id), clientId: String(r.client_id), platform: r.platform as Platform, accountId: String(r.account_id),
    stand: r.stand as Stand, bron: r.bron as Bron, kans: r.kans == null ? null : Number(r.kans),
    bewijs: r.bewijs && typeof r.bewijs === "object" && !Array.isArray(r.bewijs) ? (r.bewijs as Record<string, unknown>) : {},
    gemaaktAt: String(r.gemaakt_at), gemaaktDoor: (r.gemaakt_door as string | null) ?? null, ongedaanAt: (r.ongedaan_at as string | null) ?? null,
    vorigeStand: r.vorige_stand === "gekoppeld" || r.vorige_stand === "afgewezen" ? r.vorige_stand : null,
    controleAt: (r.controle_at as string | null) ?? null, controleAfwijking: Array.isArray(r.controle_afwijking) ? lijstVan(r.controle_afwijking) : null,
  }));
}

/** De kolom die migratie 142 aan de koppeltabellen toevoegt (in een constante: check-datagrond toetst tegen het live schema). */
const KOLOM_VAN_142 = "agency_id";

/**
 * Staat migratie 142 (gedeelde accounts) erin? Alleen dan geldt "een account bij een klant" per bureau in de database.
 * Herkend aan de kolom agency_id in meta_connections; een andere fout is een fout.
 */
export async function perBureauKoppelen(db: SupabaseClient): Promise<boolean> {
  const r = await db.from("meta_connections").select(KOLOM_VAN_142).limit(1);
  if (!r.error) return true;
  if (isOntbrekendeKolom(r.error as { code?: string; message?: string })) return false;
  throw new DataLaagFout("meta_connections (migratie 142?)", r.error.message);
}

/**
 * Elke koppeling in de drie koppeltabellen die niet uitgezet is. MET migratie 142: van de klanten VAN DIT BUREAU.
 * ZONDER 142: van ALLE bureaus, zoals vóór 11 december 2026.
 *
 * Waarom per bureau (besluit eigenaar 11 december 2026, docs/gedeelde-accounts.md): elk bureau leest wat zijn eigen
 * koppeling ziet, "ongeacht of er iets dubbel staat", en B mag niet weten dat het gedeeld is. Over alle bureaus gelezen
 * ontbrak een account dat bij een klant van A hing in de lijst "vrij" en in de voorstellen van B: een signaal door
 * afwezigheid.
 *
 * Waarom zonder 142 tóch over alle bureaus (review 11 december 2026): zonder 142 houdt de unieke index van 137 in de
 * database een tweede bureau op hetzelfde account tegen. Per bureau gelezen bood het scherm B het account van A eerst
 * aan (vrij, voorstel), en weigerde het daarna met "Dit account is al aan een andere klant gekoppeld", terwijl geen klant
 * van B het had: een sterker signaal dan de afwezigheid van vóór deze bouw. Dus pas per bureau als de database het ook is.
 *
 * Per bureau op de klant-id's van het bureau (uit accounts), niet op de kolom agency_id: zo hangt de lezing niet aan de
 * trigger van 142.
 */
export async function leesKoppelRijen(db: SupabaseClient, agencyId: string): Promise<KoppelRij[]> {
  let delen: (string[] | null)[] = [null];
  if (await perBureauKoppelen(db)) {
    const eigen = (eis(await db.from("accounts").select("client_id").eq("agency_id", agencyId), "accounts (eigen klanten)") as { client_id: string }[])
      .map((r) => String(r.client_id)).filter(Boolean);
    if (eigen.length === 0) return [];
    delen = [];
    for (let i = 0; i < eigen.length; i += 100) delen.push(eigen.slice(i, i + 100));
  }
  // Drie letterlijke query's (geen tabel in een variabele): zo legt check-datagrond.mjs elke kolom tegen het schema.
  // `deel` null: alle bureaus (zonder 142).
  type Lezing = PromiseLike<{ data: unknown[] | null; error: { message: string } | null }>;
  const lezers: Record<Platform, (deel: string[] | null, van: number, tot: number) => Lezing> = {
    meta: (deel, van, tot) => {
      const q = db.from("meta_connections").select("client_id, ad_account_id, status");
      return (deel ? q.in("client_id", deel) : q).order("client_id").range(van, tot);
    },
    linkedin: (deel, van, tot) => {
      const q = db.from("linkedin_connections").select("client_id, ad_account_urn, status");
      return (deel ? q.in("client_id", deel) : q).order("client_id").range(van, tot);
    },
    microsoft: (deel, van, tot) => {
      const q = db.from("microsoft_connections").select("client_id, account_id, status");
      return (deel ? q.in("client_id", deel) : q).order("client_id").range(van, tot);
    },
  };
  const uit: KoppelRij[] = [];
  for (const platform of ["meta", "linkedin", "microsoft"] as const) {
    const { tabel, kolom } = KOPPELTABEL[platform];
    for (const deel of delen) {
      const { rijen, afgekapt } = await alleRijen<Record<string, unknown>>(
        (van, tot) => lezers[platform](deel, van, tot) as PromiseLike<{ data: Record<string, unknown>[] | null; error: { message: string } | null }>, tabel, { max: 50_000 });
      if (afgekapt) throw new DataLaagFout(tabel, "meer dan 50.000 koppelingen");
      for (const r of rijen) {
        if (r.status === "disabled" || r[kolom] == null) continue;
        uit.push({ platform, clientId: String(r.client_id), accountId: String(r[kolom]) });
      }
    }
  }
  return uit;
}

// ── De signalen van de klanten ──────────────────────────────────────────────

/** Hoogstens zoveel advertentierijen per bureau (één lezing per 1000). */
const MAX_ADVERTENTIERIJEN = 60_000;
/** Hoogstens zoveel zoekwoordrijen uit merkcampagnes per bureau. */
const MAX_MERKZOEKWOORDRIJEN = 20_000;
/** Hoogstens zoveel merkzoekwoorden per klant (de meest voorkomende). */
const MAX_MERKNAMEN = 20;

/**
 * Een campagne op de merken van ANDEREN ("Brand - Concurrenten", "Competitor brand", "Conquesting"): die zoekwoorden
 * zijn niet het merk van de klant (tweede controle, punt 7). Woordbegin, in het Nederlands en Engels. Puur.
 */
function isConcurrentCampagne(naam: string): boolean {
  return /(^|[^a-z0-9])(concurrent|concurrenten|concurrentie|competitor|competitors|competition|conquest|conquesting)([^a-z0-9]|$)/.test(naam.toLowerCase());
}

/**
 * De merknamen van een klant uit zijn Google-zoekwoorden: de zoekwoorden in merkcampagnes (isMerkCampagne: "Brand",
 * "Merk", niet "Non-brand", niet een campagne op concurrenten), opgeschoond, de meest voorkomende eerst, hoogstens MAX_MERKNAMEN, en alleen zoekwoorden
 * van hoogstens vier woorden (een lange zin is geen merknaam). Puur.
 */
export function merknamenUitZoekwoorden(rijen: readonly { campaign_name: string | null; keyword_text: string | null; status?: string | null }[]): string[] {
  const tel = new Map<string, number>();
  for (const r of rijen) {
    if (!r.campaign_name || !r.keyword_text || r.status === "REMOVED" || !isMerkCampagne(r.campaign_name) || isConcurrentCampagne(r.campaign_name)) continue;
    const tekst = r.keyword_text.replace(/[[\]"+]/g, " ").replace(/\s+/g, " ").trim().toLowerCase();
    const woorden = naamWoorden(tekst);
    if (woorden.length === 0 || woorden.length > 4) continue;
    tel.set(tekst, (tel.get(tekst) ?? 0) + 1);
  }
  return [...tel.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).slice(0, MAX_MERKNAMEN).map(([t]) => t);
}

/**
 * De signalen van de klanten van het bureau, uit de database (geen live aanroep bij Google): de naam (de
 * klantenlijst), de valuta (accounts), de domeinen en het hoofddomein van de Google-eindadressen (google_ads_ad_meta)
 * en de merkzoekwoorden (ads_keyword_inventaris, de zoekwoorden van merkcampagnes), allebei gevuld door de nachtsync.
 * NIET: tijdzone en telefoon van de klant (de sync bewaart de tijdzone van het Google-account niet; zie
 * docs/kanalen-koppelen.md, "Open").
 */
export async function leesKlantSignalen(
  db: SupabaseClient, agencyId: string, klanten: readonly { id: string; name: string }[],
): Promise<{ signalen: KlantSignalen[]; afgekapt: boolean }> {
  if (klanten.length === 0) return { signalen: [], afgekapt: false };
  const ids = klanten.map((k) => k.id);
  const valuta = eis(await db.from("accounts").select("client_id, currency").eq("agency_id", agencyId), "accounts (valuta)") as { client_id: string; currency: string | null }[];
  const valutaVan = new Map(valuta.map((r) => [r.client_id, r.currency]));

  const urls = new Map<string, string[]>();
  const zoekwoorden = new Map<string, { campaign_name: string | null; keyword_text: string | null; status: string | null }[]>();
  let afgekapt = false;
  for (let i = 0; i < ids.length; i += 100) {
    const deel = ids.slice(i, i + 100);
    const r = await alleRijen<{ client_id: string; final_url: string | null; status: string | null }>(
      (van, tot) => db.from("google_ads_ad_meta").select("client_id, final_url, status").in("client_id", deel)
        .order("client_id").order("ad_id").range(van, tot),
      "google_ads_ad_meta", { max: MAX_ADVERTENTIERIJEN });
    afgekapt ||= r.afgekapt;
    for (const rij of r.rijen) {
      if (!rij.final_url || rij.status === "REMOVED") continue;
      const lijst = urls.get(rij.client_id) ?? [];
      lijst.push(rij.final_url);
      urls.set(rij.client_id, lijst);
    }
    const z = await alleRijen<{ client_id: string; campaign_name: string | null; keyword_text: string | null; status: string | null }>(
      (van, tot) => db.from("ads_keyword_inventaris").select("client_id, campaign_name, keyword_text, status").in("client_id", deel)
        .or("campaign_name.ilike.%brand%,campaign_name.ilike.%merk%")
        .order("client_id").order("campaign_id").order("ad_group_id").order("keyword_id").range(van, tot),
      "ads_keyword_inventaris", { max: MAX_MERKZOEKWOORDRIJEN });
    afgekapt ||= z.afgekapt;
    for (const rij of z.rijen) {
      const lijst = zoekwoorden.get(rij.client_id) ?? [];
      lijst.push(rij);
      zoekwoorden.set(rij.client_id, lijst);
    }
  }
  return {
    afgekapt,
    signalen: klanten.map((k) => {
      const profiel = domeinProfiel(urls.get(k.id) ?? []);
      return {
        clientId: k.id, naam: k.name, domeinen: profiel.domeinen, hoofddomein: profiel.hoofddomein,
        merknamen: merknamenUitZoekwoorden(zoekwoorden.get(k.id) ?? []), valuta: valutaVan.get(k.id) ?? null, tijdzone: null, telefoons: [], actief: null,
      };
    }),
  };
}

// ── Schrijven via de functies van 137 ───────────────────────────────────────

export type VastlegReden = "niet_in_catalogus" | "ander_bureau" | "klant_al_gekoppeld" | "account_bezet" | "fout";

export async function vastleggen(
  db: SupabaseClient,
  a: { agencyId: string; clientId: string; platform: Platform; accountId: string; bron: Bron; kans: number | null; bewijs: Record<string, unknown>; door: string | null },
): Promise<{ ok: true; id: string } | { ok: false; reden: VastlegReden; fout: string }> {
  const { data, error } = await db.rpc("kanaal_koppeling_vastleggen", {
    p_agency: a.agencyId, p_client: a.clientId, p_platform: a.platform, p_account: a.accountId,
    p_bron: a.bron, p_kans: a.kans, p_bewijs: a.bewijs, p_door: a.door,
  });
  if (error) {
    const m = `${(error as { message?: string }).message ?? ""}`;
    const code = (error as { code?: string }).code;
    const reden: VastlegReden = code === "23505" ? "account_bezet"
      : m.includes("niet_in_catalogus") ? "niet_in_catalogus"
      : m.includes("ander_bureau") ? "ander_bureau"
      : m.includes("klant_al_gekoppeld") ? "klant_al_gekoppeld" : "fout";
    return { ok: false, reden, fout: m.slice(0, 300) };
  }
  return { ok: true, id: String(data) };
}

export async function maakOngedaan(
  db: SupabaseClient, agencyId: string, id: string, door: string | null,
): Promise<{ ok: true; uitkomst: "ongedaan" | "al_ongedaan" } | { ok: false; reden: "niet_gevonden" | "fout"; fout: string }> {
  const { data, error } = await db.rpc("kanaal_koppeling_ongedaan", { p_id: id, p_agency: agencyId, p_door: door });
  if (error) {
    const m = `${(error as { message?: string }).message ?? ""}`;
    return { ok: false, reden: m.includes("niet_gevonden") ? "niet_gevonden" : "fout", fout: m.slice(0, 300) };
  }
  return { ok: true, uitkomst: data === "al_ongedaan" ? "al_ongedaan" : "ongedaan" };
}

export async function wijsAf(
  db: SupabaseClient,
  a: { agencyId: string; clientId: string; platform: Platform; accountId: string; kans: number | null; bewijs: Record<string, unknown>; door: string | null },
): Promise<{ ok: true } | { ok: false; fout: string }> {
  const { error } = await db.from("kanaal_koppelingen").insert({
    agency_id: a.agencyId, client_id: a.clientId, platform: a.platform, account_id: a.accountId,
    stand: "afgewezen", bron: "voorstel", kans: a.kans, bewijs: a.bewijs, gemaakt_door: a.door,
  });
  // Al afgewezen (de unieke index): dat is wat de gebruiker wil.
  if (error && (error as { code?: string }).code !== "23505") return { ok: false, fout: (error as { message?: string }).message ?? "afwijzen mislukt" };
  return { ok: true };
}

export async function zetControle(db: SupabaseClient, id: string, afwijking: string[], nu = new Date().toISOString()): Promise<void> {
  const { error } = await db.from("kanaal_koppelingen").update({ controle_at: nu, controle_afwijking: afwijking }).eq("id", id);
  if (error) throw new DataLaagFout("kanaal_koppelingen (controle)", error.message);
}

// ── De oude weg per klant (/api/kanaal-koppeling) en het grootboek ─────────

/**
 * Mag de oude koppelweg per klant (Instellingen van de klant, /api/kanaal-koppeling) deze klant op dit platform
 * koppelen of ontkoppelen? Niet als het grootboek (migratie 137) er een koppeling voor heeft: dan loopt het via het
 * scherm Koppelingen, anders raakt het grootboek uit de pas met de koppeltabel (review 10 december 2026: DELETE zette
 * de koppeltabel op disabled terwijl het grootboek "gekoppeld" bleef). Ook niet als het gekozen account in het
 * grootboek bij een andere klant VAN HETZELFDE BUREAU hangt. Zonder 137: altijd toegestaan (null). Geeft de reden voor de gebruiker, of null.
 */
export async function oudeWegGeblokkeerd(
  db: SupabaseClient, clientId: string, platform: Platform, accountId: string | null,
): Promise<string | null> {
  const r = await db.from("kanaal_koppelingen").select("client_id, account_id").eq("stand", "gekoppeld").eq("platform", platform).eq("client_id", clientId).limit(1);
  if (r.error) {
    if (isOntbrekendeTabel(r.error)) return null;
    throw new DataLaagFout("kanaal_koppelingen (oude weg)", r.error.message);
  }
  if ((r.data ?? []).length > 0) {
    // Niet "doe het daar": het scherm Koppelingen is alleen voor wie het hele bureau ziet (toegangKoppelscherm), en wie
    // hier connection:manage heeft voor een deel van de klanten, kan er niet in (tweede controle, punt 4).
    return "Deze koppeling is vastgelegd in het overzicht Koppelingen van het bureau. Vraag een beheerder van het bureau (iemand die alle klanten ziet) om hem daar ongedaan te maken of te wijzigen, zodat de vastlegging klopt.";
  }
  if (accountId) {
    // Alleen binnen het bureau van deze klant (gedeelde accounts, 11 december 2026): hetzelfde account bij een klant van
    // een ANDER bureau is geen reden om te weigeren, en de 409 zou B anders vertellen dat het account elders hangt.
    const klant = await db.from("accounts").select("agency_id").eq("client_id", clientId).maybeSingle();
    if (klant.error) throw new DataLaagFout("accounts (oude weg)", klant.error.message);
    const agencyId = (klant.data as { agency_id?: string | null } | null)?.agency_id ?? null;
    if (!agencyId) return null;
    const a = await db.from("kanaal_koppelingen").select("client_id").eq("stand", "gekoppeld").eq("agency_id", agencyId).eq("platform", platform).eq("account_id", accountId).limit(1);
    if (a.error) throw new DataLaagFout("kanaal_koppelingen (oude weg, account)", a.error.message);
    if ((a.data ?? []).length > 0) return "Dit account is al aan een andere klant gekoppeld. Een beheerder van het bureau (iemand die alle klanten ziet) kan dat wijzigen in het overzicht Koppelingen.";
  }
  return null;
}
