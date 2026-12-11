import type { SupabaseClient } from "@supabase/supabase-js";
import { canAccessClient, type ClientScope } from "@/lib/auth/roles";
import { isToetsKlantId } from "@/lib/demo/projectie-opruimen";
import { uitDeSyncPerBureau } from "./google-geheugen";

// ============================================================================
// WELKE KLANTEN ER ZIJN, EN VAN WELK BUREAU
// ============================================================================
//
// ── HET PROBLEEM ────────────────────────────────────────────────────────────
//
// De serverkant las de klantenlijst uit `app_settings.api_clients`: ÉÉN JSON-rij met alle
// klanten van het hele platform. Nagemeten op 5 augustus 2026: 71 klanten, 8.243 bytes, en
// GEEN agency_id. Vier plekken lazen dat blob -- de sync-route, de nachtelijke cron, de
// analyse-helpers en de second-opinion-evaluator -- en twee daarvan hadden er een eigen,
// letterlijk identieke `getCustomerId` voor staan.
//
// Waarom dat niet houdbaar is zodra er een tweede bureau komt:
//
//   1. De nachtelijke cron synct ALLES uit dat blob. Bureau B's accounts zouden meelopen in
//      bureau A's run, met bureau A's credentials.
//   2. Er is geen manier om te vragen "welke klanten heeft bureau X" -- de informatie staat er
//      niet in.
//   3. Eén rij die door iedereen wordt overschreven: twee bureaus die tegelijk een account
//      koppelen, en de laatste schrijver wint met verlies van de ander.
//
// ── DE OPLOSSING BESTOND AL ─────────────────────────────────────────────────
//
// `accounts` heeft client_id, name, source, external_id EN agency_id. Nagemeten voordat dit
// gebouwd werd: het blob en de tabel dekken elkaar volledig -- 71 van 71 dezelfde client_id, en
// nul verschillen in external_id tegenover googleAdsCustomerId. Het blob was dus een kopie
// zonder de enige kolom die ertoe doet.
//
// Deze module is de enige plek waar de serverkant die vraag stelt. Staat in de GEDEELD-lijst van
// scripts/check-hygiene.mjs, zodat een vijfde kopie de poort niet haalt.
//
// ── DE BROWSERKANT (sinds 8 december 2026) ──────────────────────────────────
//
// De browser las zijn klantenlijst (zijbalk, klantkiezers, Klanten, Portfolio, Vandaag) nog uit
// datzelfde blob. Gevolg: een bureau dat via Instellingen zijn Google-accounts toevoegde
// (lib/tenancy/google-accountkeuze.ts, schrijft naar `accounts`) zag die klanten nergens, en elke
// login, van elk bureau, las de lijst van het platform. Sinds deze bouw vraagt de browser zijn lijst
// aan `GET /api/klanten`, en die vraagt hem hier aan `klantenlijstVoor`: uit `accounts`, per bureau.
// `app_settings.api_clients` wordt in de app niet meer gelezen of geschreven; alleen de demoseeds en
// -teardowns houden het nog gelijk, voor een terugdraaiing (lib/__klantenlijst_een_bron_test.ts).
// De volledige uitleg, met de open vragen: docs/klantenlijst-per-bureau.md.
//
// DE REGEL (magKlantInLijst), dezelfde als de RLS van migratie 118 (`app_zichtbare_accounts`):
//
//   1. Een toetsaccount (source "toets" OF id toets-NN) staat in GEEN enkele lijst, ook niet bij het
//      platform. De toetsset hoort nergens in de navigatie (docs/toetsset-google-week.md).
//   2. De platformbeheerder ziet alle andere accounts, van elk bureau, ook de demo's.
//   3. Ieder ander: alleen accounts van zijn eigen bureau(s), en daarbinnen zijn scope uit
//      bepaalScope (organisatiebreed = alles van zijn bureaus; beperkte rol of viewer =
//      user_clients). Een user_clients-rij naar een klant van een ANDER bureau geeft niets.
//      Sinds 10 december 2026 (uitnodigen en aansluiten) is "zijn bureau" het ACTIEVE bureau: wie lid is van
//      meer dan één bureau, ziet de klanten van het bureau dat hij bovenin koos (lib/auth/scope.ts zet
//      agencyIds op dat ene bureau, met de rol in dat bureau). Niet de vereniging over al zijn bureaus: zijn rol
//      kan per bureau verschillen. Bij één bureau (iedereen op 10 december 2026) verandert er niets.
//
// De route leest met de service-role, net als /api/data: de regel staat hier, in één pure functie die
// met twee bureaus en een viewer getest is (lib/tenancy/__klantenlijst_test.ts). De RLS van 118 is het
// tweede slot voor wie de tabel rechtstreeks leest.
//
// FOUT IS GEEN LEGE LIJST. Een leesfout geeft { ok: false }, en de route een 500. Een lege lijst leest
// als "dit bureau heeft geen klanten", en dat is een andere mededeling.
//
// ZICHTBAARHEID ("Klanten in sidebar"). `app_settings.visible_client_ids` is een platformcuratie: één
// globale rij die alleen het platform mag schrijven (write-policy). De route geeft hem dus alleen aan
// het platform; een bureaugebruiker ziet al zijn klanten. Een account dat NA de laatste opslag van die
// selectie is aangemaakt (accounts.created_at > app_settings.updated_at) telt als zichtbaar: anders
// verscheen een net toegevoegde klant bij de platformbeheerder (vandaag is elke live gebruiker dat) in
// geen enkele lijst tot iemand hem in Instellingen aanzette, terwijl het scherm "staat nu in de
// zijbalk" zegt. Wie de selectie daarna opslaat, slaat de klant mee op (hij staat dan aan). Live op 8
// december 2026: de selectie is van 21 augustus, het jongste account van 19 augustus, dus vandaag
// verandert hierdoor niets.
//
// VOLGORDE: eerst niet-demo op naam (nl, hoofdletterongevoelig), dan de demo's op naam. Het blob
// stond NIET alfabetisch (gemeten 8 december 2026: op 25 van de 74 plaatsen een andere klant; het was
// de volgorde van het Google-antwoord bij "Verbinding testen"), de demo's stonden wel achteraan. De
// zijbalk van het platform springt dus eenmalig naar alfabetisch.
//
// GROOTTE: accounts wordt in blokken van LIJST_BLOK gelezen. PostgREST kapt een antwoord stil af op
// max-rows (standaard 1000), en een afgekapte lijst leest als een volledige.

export interface Klant {
  /** De interne uuid (accounts.id) -- nodig om fact_core rechtstreeks te bevragen (account_id is
   *  daar de sleutel, niet client_id). Voor bestaande consumenten die alleen clientId gebruikten
   *  verandert er niets; dit is een toevoeging. */
  id: string;
  clientId: string;
  naam: string;
  /** "google-ads", "meta", "demo", ... */
  bron: string;
  /** Het externe account-id bij het platform. Voor Google Ads het customer-id zonder streepjes. */
  externId: string | null;
  agencyId: string | null;
}

interface AccountRij {
  id: string;
  client_id: string;
  name: string | null;
  source: string | null;
  external_id: string | null;
  agency_id: string | null;
}

function naarKlant(r: AccountRij): Klant {
  return {
    id: r.id,
    clientId: r.client_id,
    naam: r.name ?? r.client_id,
    bron: r.source ?? "onbekend",
    externId: r.external_id,
    agencyId: r.agency_id,
  };
}

const KOLOMMEN = "id, client_id, name, source, external_id, agency_id";

/**
 * Eén klant op zijn id. Null als hij niet bestaat.
 *
 * Bij een leesfout ook null, en niet een uitzondering: de aanroepers hiervan beslissen of ze
 * doorgaan zonder koppeling. Een worp zou een sync-run of een analyse afbreken op iets wat ook
 * "deze klant heeft geen Google-koppeling" kan betekenen.
 */
export async function klantVanId(
  supabase: SupabaseClient,
  clientId: string
): Promise<Klant | null> {
  try {
    const { data, error } = await supabase
      .from("accounts").select(KOLOMMEN).eq("client_id", clientId).maybeSingle();
    if (error || !data) return null;
    return naarKlant(data as AccountRij);
  } catch {
    return null;
  }
}

/**
 * Het externe account-id bij een klant, of null.
 *
 * Dit verving twee letterlijk identieke `getCustomerId`-functies (lib/analysis/helpers.ts en
 * lib/second-opinion/evaluator.ts) plus dezelfde zoekopdracht inline in de sync-route.
 */
export async function externAccountId(
  supabase: SupabaseClient,
  clientId: string
): Promise<string | null> {
  return (await klantVanId(supabase, clientId))?.externId ?? null;
}

/**
 * De klanten die gesynct moeten worden, optioneel begrensd tot één bureau.
 *
 * `bron` filtert op het platform ("google-ads"); klanten zonder extern id vallen sowieso af,
 * want daar valt niets te synchroniseren.
 *
 * ZONDER agencyId levert hij ALLE bureaus, en dat is met opzet: de nachtelijke cron draait
 * vandaag platformbreed en dat gedrag mag niet stilletjes veranderen. Maar de parameter is er
 * wél, zodat de dag dat er een tweede bureau komt de aanroeper alleen zijn eigen bureau hoeft
 * mee te geven -- en niet eerst deze functie moet herschrijven.
 *
 * `alleenActief` (8 december 2026, Google-accounts automatisch toevoegen): laat Google-klanten weg die
 * in het geheugen van migratie 124 uitgezet, verdwenen of gesloten zijn (lib/tenancy/google-geheugen.ts,
 * per bureau en klantnummer). De rij in accounts blijft (historie, zijbalk); alleen de nachtsync, de
 * datastandbanner en Code Rood slaan hem over. Alleen voor bron "google-ads". Ontbreekt de tabel of
 * faalt het lezen: geen filter (het gedrag van daarvoor; niets valt stil weg). De knop "Nu
 * synchroniseren" (POST /api/sync, één klant) gebruikt dit niet: daar vroeg een mens erom.
 */
export async function synckandidaten(
  supabase: SupabaseClient,
  opties: { bron?: string; agencyId?: string | null; alleenActief?: boolean } = {}
): Promise<Klant[]> {
  try {
    let q = supabase.from("accounts").select(KOLOMMEN).not("external_id", "is", null);
    if (opties.bron) q = q.eq("source", opties.bron);
    if (opties.agencyId) q = q.eq("agency_id", opties.agencyId);
    const { data, error } = await q;
    if (error || !data) return [];
    let uit: ReadonlySet<string> | null = null;
    if (opties.alleenActief && opties.bron === "google-ads") {
      const u = await uitDeSyncPerBureau(supabase);
      if (u.ok) uit = u.sleutels;
    }
    return (data as AccountRij[])
      .filter((r) => (r.external_id ?? "").trim() !== "")
      .filter((r) => !uit || !uit.has(`${r.agency_id ?? ""}|${String(r.external_id ?? "").replace(/\D/g, "")}`))
      .map(naarKlant)
      // Vaste volgorde: een cron die elke nacht in een andere volgorde draait, is bij een
      // afgebroken run niet te vergelijken met de vorige.
      .sort((a, b) => a.clientId.localeCompare(b.clientId));
  } catch {
    return [];
  }
}

// ============================================================================
// DE KLANTENLIJST VOOR DE NAVIGATIE (zie de kop: DE BROWSERKANT)
// ============================================================================

/** demo: source "demo". gekoppeld: er staat een extern account-id. zonder_account: nog niet. */
export type KlantStatus = "demo" | "gekoppeld" | "zonder_account";

/** Eén rij van GET /api/klanten. */
export interface KlantInLijst {
  /** accounts.client_id */
  id: string;
  /** accounts.name, getrimd; leeg -> client_id */
  name: string;
  /** accounts.source verbatim ("google-ads", "demo", "meta", ...); null -> "onbekend" */
  source: string;
  /** Alleen bij source "google-ads" met een niet-leeg external_id. */
  googleAdsCustomerId?: string;
  agencyId: string;
  status: KlantStatus;
  /** accounts.is_primary; null of ontbrekend -> true (de default van migratie 066). */
  isPrimary: boolean;
}

/** Wat de regel van een gebruiker nodig heeft. Een AuthUser voldoet. */
export interface LijstGebruiker {
  isPlatform: boolean;
  agencyIds: readonly string[];
  scope: ClientScope;
}

interface LijstRij {
  client_id: string;
  name: string | null;
  source: string | null;
  external_id: string | null;
  agency_id: string | null;
  is_primary?: boolean | null;
  created_at?: string | null;
}

/** Een account van de toetsset? Op twee kenmerken, zodat een seed met een andere source er niet doorheen glipt. */
function isToetsRij(r: { client_id: string; source: string | null }): boolean {
  return r.source === "toets" || isToetsKlantId(r.client_id);
}

/** De regel uit de kop, puur. */
export function magKlantInLijst(
  g: LijstGebruiker,
  r: { client_id: string; agency_id: string | null; source: string | null },
): boolean {
  if (!r.client_id || isToetsRij(r)) return false;
  if (g.isPlatform) return true;
  if (!r.agency_id || !g.agencyIds.includes(r.agency_id)) return false;
  return canAccessClient(g.scope, r.client_id);
}

export function naarKlantInLijst(r: LijstRij): KlantInLijst {
  const naam = (r.name ?? "").trim();
  const extern = (r.external_id ?? "").trim();
  const source = r.source ?? "onbekend";
  const status: KlantStatus = source === "demo" ? "demo" : extern ? "gekoppeld" : "zonder_account";
  return {
    id: r.client_id,
    name: naam || r.client_id,
    source,
    ...(source === "google-ads" && extern ? { googleAdsCustomerId: extern } : {}),
    agencyId: r.agency_id ?? "",
    status,
    isPrimary: r.is_primary !== false,
  };
}

function sorteerKlanten(lijst: KlantInLijst[]): KlantInLijst[] {
  const opNaam = (a: KlantInLijst, b: KlantInLijst) =>
    a.name.localeCompare(b.name, "nl", { sensitivity: "base" }) || a.id.localeCompare(b.id);
  const echt = lijst.filter((k) => k.source !== "demo").sort(opNaam);
  const demo = lijst.filter((k) => k.source === "demo").sort(opNaam);
  return [...echt, ...demo];
}

const LIJST_KOLOMMEN = "client_id, name, source, external_id, agency_id, is_primary, created_at";
/** Blokgrootte per lezing; onder de standaard max-rows van PostgREST (1000). */
export const LIJST_BLOK = 500;
/** Harde grens op het aantal blokken: een lus die nooit eindigt is erger dan een fout. */
const MAX_BLOKKEN = 200;

export type KlantenlijstUitkomst =
  | { ok: true; klanten: KlantInLijst[]; zichtbareIds: string[] | null }
  | { ok: false; fout: string };

/**
 * De klanten die deze gebruiker ziet, met (alleen voor het platform) de zichtbaarheidsselectie.
 * Zie de kop van dit bestand voor de regel, de volgorde en waarom een fout geen lege lijst is.
 */
export async function klantenlijstVoor(db: SupabaseClient, g: LijstGebruiker): Promise<KlantenlijstUitkomst> {
  if (!g.isPlatform && g.agencyIds.length === 0) return { ok: true, klanten: [], zichtbareIds: null };

  const rijen: LijstRij[] = [];
  try {
    for (let blok = 0; ; blok++) {
      if (blok >= MAX_BLOKKEN) return { ok: false, fout: `accounts: meer dan ${MAX_BLOKKEN * LIJST_BLOK} rijen` };
      // Het bureau staat als eerste slot OP de query; de scope niet (die kan honderden ids zijn, en
      // dan wordt de URL te lang): die filtert magKlantInLijst hieronder.
      let q = db.from("accounts").select(LIJST_KOLOMMEN);
      if (!g.isPlatform) q = q.in("agency_id", [...g.agencyIds]);
      const van = blok * LIJST_BLOK;
      const { data, error } = await q.order("client_id", { ascending: true }).range(van, van + LIJST_BLOK - 1);
      if (error) return { ok: false, fout: (error as { message?: string }).message ?? String(error) };
      if (!Array.isArray(data)) return { ok: false, fout: "accounts: geen lijst in het antwoord" };
      rijen.push(...(data as unknown as LijstRij[]));
      if (data.length < LIJST_BLOK) break;
    }
  } catch (e) {
    return { ok: false, fout: e instanceof Error ? e.message : String(e) };
  }

  const toegestaan = rijen.filter((r) => magKlantInLijst(g, r));
  const klanten = sorteerKlanten(toegestaan.map(naarKlantInLijst));
  const zichtbareIds = g.isPlatform ? await leesZichtbaarheid(db, toegestaan) : null;
  return { ok: true, klanten, zichtbareIds };
}

/**
 * De selectie van het platform, aangevuld met de accounts die na de laatste opslag ervan zijn
 * aangemaakt. Null (= alles zichtbaar) als de rij ontbreekt, geen lijst van strings is, of de lezing
 * faalt: een leesfout op deze sleutel maakt de klantenlijst niet kapot.
 */
async function leesZichtbaarheid(db: SupabaseClient, rijen: readonly LijstRij[]): Promise<string[] | null> {
  try {
    const { data, error } = await db.from("app_settings").select("value, updated_at")
      .eq("key", "visible_client_ids").maybeSingle();
    if (error || !data) return null;
    const { value, updated_at } = data as { value: unknown; updated_at?: string | null };
    if (!Array.isArray(value) || !value.every((v) => typeof v === "string")) return null;
    const ids = [...(value as string[])];
    const opgeslagen = updated_at ? Date.parse(updated_at) : NaN;
    if (Number.isFinite(opgeslagen)) {
      for (const r of rijen) {
        const gemaakt = r.created_at ? Date.parse(r.created_at) : NaN;
        if (Number.isFinite(gemaakt) && gemaakt > opgeslagen && !ids.includes(r.client_id)) ids.push(r.client_id);
      }
    }
    return ids;
  } catch {
    return null;
  }
}
