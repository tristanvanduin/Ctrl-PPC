import type { SupabaseClient } from "@supabase/supabase-js";
import type { AuthUser } from "@/lib/auth/server";
import { can, canAccessClient, type ClientScope } from "@/lib/auth/roles";
import { googleKlantIdVoorNieuweKlant, SLEUTEL_LENGTES } from "./google-klant-id";
import {
  accountsOnderManager, hierarchieOnderManager, isGeslotenFout, klantGegevens, toegankelijkeKlanten,
  type GoogleAdsCredentials, type GoogleKlantKeuze,
} from "@/lib/api/google-ads";
import { isGeslotenStatus } from "./google-accountkeuze-tekst";
import { googleToegangVoorBureau } from "./credentials";
import { zetKoppelingExternId } from "./koppelingen";
import {
  leesGeheugen, leesOntdekStand, schrijfGeheugen, zetMccKeuze,
  type GeheugenBron, type GeheugenReden, type GeheugenRij, type GeheugenStand, type MccReden,
} from "./google-geheugen";

export type { MccReden } from "./google-geheugen";

// ============================================================================
// GOOGLE ADS: HET MCC EN DE ACCOUNTS VAN EEN BUREAU KIEZEN (blokkade 2 van de verificatie)
// ============================================================================
//
// docs/google-verificatie-aanvraag.md, "Status: nog niet indienen", punt 2: na een OAuth-koppeling
// stond het MCC nergens (externalId leeg, alleen scripts/koppel-byo.ts zette het), er was geen scherm
// om MCC en accounts te kiezen, en geen route in de app schreef naar `accounts`. De sync leest juist
// die tabel (lib/tenancy/klanten.ts, synckandidaten). Een echt bureau kon na koppelen dus niets
// synchroniseren. Deze module is de keten:
//
//   (a) na koppelen (app/api/oauth/[provider]/callback): bepaalMccNaKoppelen kijkt met het NIEUWE
//       bureautoken welke managers (MCC's) de login rechtstreeks ziet en zet het MCC als dat zonder
//       twijfel kan; anders kiest de gebruiker in Instellingen (wijzigMcc). Geen MCC (een los
//       account) is ook een keuze: external_id null.
//   (b) Instellingen, sectie "Google Ads-accounts" (components/settings/google-accounts-sectie.tsx):
//       leesAccountsVoorKeuze toont de accounts onder het MCC (customer_client, geen managers), en
//       verwerkAccountKeuzes legt ze vast in `accounts` voor HET EIGEN bureau: als nieuwe klant, of
//       aan een bestaande eigen rij zonder account. Routes: /api/connections/google-ads/mcc en
//       /api/connections/google-ads/accounts.
//   (c) daarna synchroniseert de nachtcron ze vanzelf (synckandidaten: source google-ads met
//       external_id); "Nu synchroniseren" gebruikt de bestaande POST /api/sync per klant.
//
// ── DE REGELS DIE HIER VASTLIGGEN ───────────────────────────────────────────
//
// Toegang (toegangGoogleAccountkeuze): recht connection:manage (admin en it); viewer, beurs_manager,
// brand_strateeg en performance_marketeer niet. Het bureau is user.agencyIds[0] uit de sessie, nooit
// uit het verzoek. Een gebruiker met MEER dan één bureau krijgt 409: bepaalScope leest user_agencies
// zonder volgorde, dus "het eerste" bureau kan per verzoek een ander zijn, en hier volgen blijvende
// inserts uit. (Live op 8 december 2026: geen enkele gebruiker in meer dan één bureau.) Sinds het actieve
// bureau (10 december 2026, lib/auth/scope.ts) is agencyIds voor wie geen platformbeheerder is precies het
// gekozen bureau; de 409 geldt dan alleen nog voor een platformbeheerder met meer dan één bureau.
//
// Credentials (bureauGoogleCredentials): alleen die van de BUREAUKOPPELING, via googleToegangVoorBureau
// (geen terugval op de omgeving sinds 8 december 2026, docs/google-bureautoken.md): een bureaulijst
// ophalen met het token van het platform zou de accounts van het platform-MCC aan dit bureau tonen.
//
// Eén klant is één Google Ads-account BINNEN EEN BUREAU. `accounts.client_id` is uniek
// (accounts_client_id_key); met migratie 142 ook (agency_id, source, external_id). Een nieuwe Google-klant
// heet gads-<klantnummer>-<bureausleutel> (googleKlantIdVoorNieuweKlant, lib/tenancy/google-klant-id.ts); de
// klanten van vóór 11 december 2026 houden gads-<klantnummer>. Niemand leidt het klantnummer nog uit het
// klant-id af: het staat in accounts.external_id. De browser stuurt bij "koppelen aan bestaande klant" GEEN
// klant-id: het doel is een eigen rij zonder account met het id dat bij dit account hoort. In de praktijk
// bestaat die rij vandaag niet (alle live rijen hebben een external_id): de keuze is er voor de vorm en voor
// een rij die het platform zo aanmaakt.
//
// Twee bureaus, één account (besluit eigenaar 11 december 2026, docs/gedeelde-accounts.md): "Als je via google
// de data binnenhaalt is dat waar jouw account op ctrl ppc toegang tot hebt... nooit verplaatsen, alleen de API
// uitlezen waar dat MCC toegang tot heeft. Ongeacht of er iets dubbel staat." Elk bureau krijgt dus een EIGEN
// klant met een eigen client_id, eigen syncdata en eigen analyses vanaf dag 1. Alles hier kijkt ALLEEN naar
// rijen van het eigen bureau (rijenVoorIds filtert op agency_id in de database): voor B ziet een account dat
// bij A staat er precies zo uit als een account dat nergens staat, in de stand, de tekst, de volgorde en het
// aantal lezingen ("Mag B weten dat het gedeeld is? Nee zeker niet."). Er wordt nooit iets verplaatst.
// Geaccepteerd risico (ongewijzigd): ook een login met alleen leestoegang tot een account kan het toevoegen;
// dan ziet dat bureau alleen wat die login bij Google ziet, nooit iets van een ander bureau.
//
// Een gesloten account (CANCELED, CLOSED) staat wel in de lijst, maar wordt nooit toegevoegd of
// gekoppeld ("gesloten"): Google geeft op elke query CUSTOMER_NOT_ENABLED, de klant zou elke nacht
// falen en het account bleef voorgoed vastgelegd. SUSPENDED kan wel: lezen werkt daar.
//
// De server vertrouwt alleen zijn eigen VERSE lijst: een klantnummer uit de browser dat niet onder het
// huidige MCC (of de login) staat, wordt geweigerd ("niet_onder_mcc"). Zonder MCC telt de VOLLEDIGE
// lijst van listAccessibleCustomers (alleIds), niet alleen de eerste 100 die bekeken zijn: Google
// garandeert geen volgorde, dus een account uit de lijst van het scherm kan bij het opslaan buiten de
// 100 vallen; dat id wordt dan gericht opgevraagd (klantGegevens). Hetzelfde geldt voor een MCC
// buiten de eerste 100 (wijzigMcc; het scherm laat het id dan intypen).
//
// Licentie: er bestaat geen maximum aantal accounts (lib/marketing/tiers.ts: "geen cap op accounts";
// de SOP-dekking is een dekking voor automatische analyses, geen cap). Wel krijgt elke nieuwe rij
// sops_enabled false: de kolom staat standaard aan, en "aanzetten alleen het platform" (besluit 7
// december 2026) zou anders via een insert omzeild worden. Daarom staat dit bestand als serverschrijver
// van de schakelaar sops in lib/auth/betaalschakelaars.ts: de test eist elke schrijver op `accounts`;
// het gedrag van de schakelaar verandert niet (dit bestand schrijft hem alleen uit).
//
// ── HET MCC NA KOPPELEN: NOOIT EEN VORIG MCC WISSEN ──────────────────────────
//
// googleToegangVoorBureau gebruikt external_id als login-customer-id voor ALLE Google-syncs van het
// bureau. Een automatische wijziging na koppelen raakt dus elke bestaande klant, en de handmatige weg
// (wijzigMcc) eist voor precies dat geval een bevestiging (nietBereikbaar). Daarom schrijft de callback
// ALLEEN in het ene geval zonder twijfel: er stond geen MCC, het bureau heeft nog geen eigen
// Google-klanten, de lijst is volledig (niet afgekapt, niets overgeslagen) en er is precies één
// manager. Een vorig MCC dat de nieuwe login niet (rechtstreeks) ziet, blijft staan
// ("vorige_onbereikbaar"); het scherm zegt het en laat kiezen. Zie besluitMcc.
//
// ── DE NAVIGATIE ────────────────────────────────────────────────────────────
//
// Sinds 8 december 2026 leest de navigatie (zijbalk, klantkiezers, Klanten, Portfolio, Vandaag,
// KanaalKoppelingenSectie) `accounts` via GET /api/klanten (lib/tenancy/klanten.ts, klantenlijstVoor),
// per bureau. Een toegevoegde klant staat na opslaan dus meteen in de zijbalk van zijn bureau (de
// sectie herlaadt de lijst geforceerd), en ook bij de platformbeheerder: een account dat na de laatste
// opslag van diens zichtbaarheidsselectie is aangemaakt, telt als zichtbaar. Dit bestand schrijft nog
// steeds NIET naar app_settings.api_clients: dat blob wordt in de app niet meer gelezen.
//
// ── AUTOMATISCH (8 december 2026) ───────────────────────────────────────────
//
// Besluit eigenaar: "Ik vind het vervelend dat ik zelf een MCC moet kiezen en dan alle klanten aan moet
// zetten. Dit moet automatisch gaan." Het MCC kiest besluitMccAutomatisch (de enige manager; anders de
// hoogste in de hiërarchie; anders die met de meeste actieve accounts), nog steeds nooit over een vorig
// MCC heen en nooit als een eigen klant er dan buiten valt. De accounts voegt lib/tenancy/google-automatisch.ts
// toe (direct na koppelen en elke nacht), via voegGoogleKlantToe hieronder: de enige insert in `accounts`,
// met sops_enabled false. Een mens kan overslaan, uitzetten en weer aanzetten (verwerkAccountKeuzes); dat
// staat in het geheugen van migratie 124 (lib/tenancy/google-geheugen.ts) en de automatische stap
// overschrijft het nooit. Uitleg, beslistabellen en open vragen: docs/google-accountkeuze.md, "Automatisch
// toevoegen".

export type MccUitkomst = "onbekend" | "behouden" | "automatisch" | "geen" | "kiezen" | "vorige_onbereikbaar" | "meer_bureaus";

/** De waarden die de callback in `google_mcc=` zet. Vast, zodat er nooit een id of fout in de URL komt. */
export const MCC_UITKOMSTEN: readonly MccUitkomst[] = ["onbekend", "behouden", "automatisch", "geen", "kiezen", "vorige_onbereikbaar", "meer_bureaus"];

export const GOOGLE_ID = /^\d{10}$/;

/** "123-456-7890" -> "1234567890", of null als het geen 10 cijfers zijn. */
export function normaliseerGoogleId(v: unknown): string | null {
  if (typeof v !== "string" && typeof v !== "number") return null;
  const kaal = String(v).trim().replace(/-/g, "");
  return GOOGLE_ID.test(kaal) ? kaal : null;
}

/**
 * Het MCC-besluit na koppelen. Puur. `managers` = de rechtstreeks toegankelijke klanten met
 * customer.manager = true. `heeftKlanten` = het bureau heeft al eigen Google-klanten met een
 * external_id. `onvolledig` = de lijst is afgekapt of er is een klant overgeslagen (een GESLOTEN klant
 * telt niet: CUSTOMER_NOT_ENABLED is zeker geen bruikbaar MCC; zie toegankelijkeKlanten).
 *
 *   vorige staat in managers                          -> behouden, niets schrijven
 *   vorige gezet, niet in managers, lijst onvolledig  -> onbekend, niets schrijven (hij kan erbuiten vallen)
 *   vorige gezet, niet in managers                    -> vorige_onbereikbaar, niets schrijven (nooit wissen)
 *   geen vorige, lijst onvolledig                     -> kiezen, niets schrijven
 *   geen vorige, 0 managers                           -> geen, niets schrijven (null is al null)
 *   geen vorige, 1 manager, nog geen eigen klanten    -> automatisch, external_id = die manager
 *   geen vorige, anders                               -> kiezen, niets schrijven
 */
export function besluitMcc(
  vorige: string | null,
  managers: readonly string[],
  opties: { heeftKlanten?: boolean; onvolledig?: boolean } = {},
): { uitkomst: MccUitkomst; schrijf: { externalId: string } | null } {
  const { heeftKlanten = false, onvolledig = false } = opties;
  if (vorige) {
    if (managers.includes(vorige)) return { uitkomst: "behouden", schrijf: null };
    return { uitkomst: onvolledig ? "onbekend" : "vorige_onbereikbaar", schrijf: null };
  }
  if (onvolledig) return { uitkomst: "kiezen", schrijf: null };
  if (managers.length === 0) return { uitkomst: "geen", schrijf: null };
  if (managers.length === 1 && !heeftKlanten) return { uitkomst: "automatisch", schrijf: { externalId: managers[0] } };
  return { uitkomst: "kiezen", schrijf: null };
}

/** Per manager wat eronder hangt (hierarchieOnderManager), voor het automatische MCC-besluit. */
export interface MccHierarchie {
  /** Submanagers op alle niveaus. */
  submanagers: string[];
  /** Advertentieaccounts eronder met status ENABLED, geen manager, geen testaccount (geen kostencheck). */
  actieveKlanten: number;
  totaalKlanten: number;
  klantIds: string[];
}

/** Boven dit aantal managers vraagt de callback geen hiërarchie op (elk is een Google-operatie): kiezen. */
export const MAX_MANAGERS_HIERARCHIE = 20;

export interface MccBesluit {
  uitkomst: MccUitkomst;
  schrijf: { externalId: string } | null;
  reden: MccReden | null;
  /** Bij meeste_klanten: hoeveel top-MCC's er nog meer waren (hun accounts komen niet mee). Anders 0. */
  andereTopMccs: number;
}

/**
 * Het automatische MCC-besluit (8 december 2026). Puur. Zonder `hierarchie` en zonder `bewustGeen` geeft het
 * exact besluitMcc (T-AM1). Eerste regel die past, wint:
 *
 *   1  vorige gezet                                   -> besluitMcc (behouden / onbekend / vorige_onbereikbaar)
 *   1b geen vorige, de gebruiker koos bewust geen MCC  -> geen, niets
 *   2  geen vorige, lijst onvolledig                   -> kiezen
 *   3  0 managers                                      -> geen
 *   4  1 manager, geen eigen klanten                   -> automatisch (enige)
 *   5  1 manager, elke eigen klant in zijn klantIds    -> automatisch (enige)
 *   6  1 manager, anders                               -> kiezen
 *   7  2+ managers, hiërarchie ontbreekt (of mist er een) -> kiezen
 *   8  precies 1 top (in geen enkele submanagers)      -> kandidaat (hoogste)
 *   9  2+ top: meeste actieve, dan meeste totaal, dan laagste id -> kandidaat (meeste_klanten)
 *  10  0 top (een kring)                               -> kiezen
 *  11  eigen klanten en niet allemaal onder de kandidaat -> kiezen
 *  12  anders                                          -> automatisch, kandidaat
 */
export function besluitMccAutomatisch(
  vorige: string | null,
  managers: readonly string[],
  opties: {
    heeftKlanten?: boolean;
    onvolledig?: boolean;
    hierarchie?: ReadonlyMap<string, MccHierarchie>;
    eigenExternIds?: readonly string[];
    bewustGeen?: boolean;
  } = {},
): MccBesluit {
  const { heeftKlanten = false, onvolledig = false, hierarchie, eigenExternIds = [], bewustGeen = false } = opties;
  const niets = (uitkomst: MccUitkomst): MccBesluit => ({ uitkomst, schrijf: null, reden: null, andereTopMccs: 0 });
  if (vorige) return { ...besluitMcc(vorige, managers, { heeftKlanten, onvolledig }), reden: null, andereTopMccs: 0 };
  if (bewustGeen) return niets("geen");
  if (onvolledig) return niets("kiezen");
  if (managers.length === 0) return niets("geen");
  const dekt = (id: string) => {
    const h = hierarchie?.get(id);
    if (!h) return false;
    const onder = new Set(h.klantIds);
    return eigenExternIds.every((e) => onder.has(e));
  };
  if (managers.length === 1) {
    const enige = managers[0];
    if (!heeftKlanten) return { uitkomst: "automatisch", schrijf: { externalId: enige }, reden: "enige", andereTopMccs: 0 };
    if (dekt(enige)) return { uitkomst: "automatisch", schrijf: { externalId: enige }, reden: "enige", andereTopMccs: 0 };
    return niets("kiezen");
  }
  if (!hierarchie || managers.some((m) => !hierarchie.has(m))) return niets("kiezen");
  const onderAnder = new Set<string>();
  for (const m of managers) for (const s of hierarchie.get(m)!.submanagers) if (s !== m) onderAnder.add(s);
  const top = managers.filter((m) => !onderAnder.has(m));
  if (top.length === 0) return niets("kiezen");
  let kandidaat: string;
  let reden: MccReden;
  if (top.length === 1) {
    kandidaat = top[0];
    reden = "hoogste";
  } else {
    const gesorteerd = [...top].sort((a, b) => {
      const ha = hierarchie.get(a)!, hb = hierarchie.get(b)!;
      return hb.actieveKlanten - ha.actieveKlanten || hb.totaalKlanten - ha.totaalKlanten || a.localeCompare(b);
    });
    kandidaat = gesorteerd[0];
    reden = "meeste_klanten";
  }
  if (heeftKlanten && !dekt(kandidaat)) return niets("kiezen");
  return { uitkomst: "automatisch", schrijf: { externalId: kandidaat }, reden, andereTopMccs: reden === "meeste_klanten" ? top.length - 1 : 0 };
}

/** Van de uitvoer van hierarchieOnderManager naar de vorm voor het besluit. */
export function hierarchieVan(h: { submanagers: string[]; klanten: GoogleKlantKeuze[] }): MccHierarchie {
  return {
    submanagers: [...h.submanagers],
    actieveKlanten: h.klanten.filter((k) => !k.isManager && k.status === "ENABLED" && !k.isTestaccount).length,
    totaalKlanten: h.klanten.filter((k) => !k.isManager).length,
    klantIds: h.klanten.filter((k) => !k.isManager).map((k) => k.customerId),
  };
}

// ── Toegang ──────────────────────────────────────────────────────────────────

export type ToegangUitkomst =
  | { ok: true; agencyId: string; scope: ClientScope }
  | { ok: false; status: 400 | 401 | 403 | 409; error: string };

export function toegangGoogleAccountkeuze(user: AuthUser | null): ToegangUitkomst {
  if (!user) return { ok: false, status: 401, error: "Niet ingelogd" };
  if (!can(user.role, "connection:manage")) {
    return { ok: false, status: 403, error: "Je hebt geen recht om koppelingen te beheren." };
  }
  if (user.agencyIds.length === 0) return { ok: false, status: 400, error: "Geen bureau aan deze gebruiker gekoppeld" };
  if (user.agencyIds.length > 1) {
    return {
      ok: false, status: 409,
      error: "Je account hoort bij meer dan één bureau. Accounts kiezen kan alleen met een account van één bureau; neem contact op met support.",
    };
  }
  return { ok: true, agencyId: user.agencyIds[0], scope: user.scope };
}

// ── Credentials van de bureaukoppeling ───────────────────────────────────────

export type BureauCredUitkomst =
  | { ok: true; credentials: GoogleAdsCredentials; mcc: string | null }
  | { ok: false; status: 409 | 503; reden: "geen_bureaukoppeling" | "koppeling_kapot" | "koppeling_onleesbaar" | "geen_productsleutels"; error: string };

/**
 * De credentials van de BUREAUKOPPELING, via googleToegangVoorBureau (lib/tenancy/credentials.ts),
 * die sinds 8 december 2026 nooit meer op de omgeving terugvalt. Elke toestand zonder toegang krijgt
 * hier een eigen reden, zodat de sectie in Instellingen niet "opnieuw verbinden" zegt waar dat niets
 * oplost (productsleutels weg, koppeling tijdelijk niet leesbaar).
 */
export async function bureauGoogleCredentials(db: SupabaseClient, agencyId: string): Promise<BureauCredUitkomst> {
  const t = await googleToegangVoorBureau(db, agencyId);
  if (t.ok) {
    const mcc = normaliseerGoogleId(t.credentials.managerCustomerId ?? "");
    return { ok: true, credentials: t.credentials, mcc };
  }
  switch (t.toestand) {
    case "geen_product":
      return { ok: false, status: 503, reden: "geen_productsleutels", error: "De Google-productsleutels ontbreken op de server. Neem contact op met support." };
    case "niet_leesbaar":
      return { ok: false, status: 503, reden: "koppeling_onleesbaar", error: "De Google Ads-koppeling van het bureau kon nu niet gelezen worden. Probeer het over een paar minuten opnieuw." };
    case "kapot":
      return { ok: false, status: 409, reden: "koppeling_kapot", error: "De Google Ads-koppeling van het bureau moet opnieuw verbonden worden." };
    default:
      // geen_bureau, niet_gekoppeld, ingetrokken: NOOIT het platformtoken gebruiken.
      return { ok: false, status: 409, reden: "geen_bureaukoppeling", error: "Verbind Google Ads eerst met het eigen bureauaccount (knop hierboven)." };
  }
}

// ── Veilige foutmelding ─────────────────────────────────────────────────────

/**
 * Een Google-fout zonder de ruwe tekst (die kan tokens, e-mailadressen of klantnamen bevatten). Alleen
 * een witte lijst: de HTTP-code, de status in hoofdletters en de errorCode-waarden in hoofdletters.
 * Vorm: "Google Ads-fout 403 PERMISSION_DENIED USER_PERMISSION_DENIED". Hoogstens 200 tekens.
 */
export function veiligeGoogleFout(e: unknown): string {
  if (!(e instanceof Error)) return "Google Ads-fout (onbekend)";
  const m = e.message;
  const delen: string[] = [];
  const voeg = (s: string | undefined) => { if (s && !delen.includes(s)) delen.push(s); };
  if (/token refresh failed/i.test(m)) {
    voeg("token vernieuwen mislukt");
    if (/invalid_grant/.test(m)) voeg("invalid_grant");
  }
  voeg(m.match(/\((\d{3})\)/)?.[1]);
  const stroom = m.match(/\(stream (\d{1,3})\)/)?.[1];
  if (stroom) voeg(`stream ${stroom}`);
  for (const x of m.matchAll(/"status"\s*:\s*"([A-Z][A-Z_]{2,60})"/g)) voeg(x[1]);
  const naStroom = m.match(/\(stream \d{1,3}\):\s*([A-Z][A-Z_]{2,60})\b/)?.[1];
  voeg(naStroom);
  for (const x of m.matchAll(/"errorCode"\s*:\s*\{\s*"\w{1,60}"\s*:\s*"([A-Z][A-Z_]{2,60})"/g)) voeg(x[1]);
  if (delen.length === 0) return "Google Ads-fout (onbekend)";
  return `Google Ads-fout ${delen.join(" ")}`.slice(0, 200);
}

// ── Lezen ───────────────────────────────────────────────────────────────────

export interface GoogleLijstDeps {
  /** Standaard bureauGoogleCredentials. */
  credentials?: (db: SupabaseClient, agencyId: string) => Promise<BureauCredUitkomst>;
  /**
   * Standaard toegankelijkeKlanten. `alleIds` (de volledige lijst), `onbekeken` (de ids na de eerste
   * 100) en `gesloten` mogen ontbreken.
   */
  lijst?: (credentials: GoogleAdsCredentials) => Promise<{
    klanten: GoogleKlantKeuze[]; afgekapt: boolean; overgeslagen: number; gesloten?: number; alleIds?: string[]; onbekeken?: string[];
  }>;
  /** Standaard klantGegevens: één rechtstreeks toegankelijke klant, voor een id buiten de eerste 100. */
  enkele?: (credentials: GoogleAdsCredentials, customerId: string) => Promise<GoogleKlantKeuze | null>;
  /** Standaard accountsOnderManager. */
  onderManager?: (credentials: GoogleAdsCredentials, managerId: string) => Promise<GoogleKlantKeuze[]>;
  /** Standaard hierarchieOnderManager: submanagers en accounts onder één manager. */
  hierarchie?: (credentials: GoogleAdsCredentials, managerId: string) => Promise<{ submanagers: string[]; klanten: GoogleKlantKeuze[] }>;
}

export interface AccountRij { client_id: string; name: string | null; agency_id: string | null; external_id: string | null }

/** De klant-id's die bij dit account in dit bureau kunnen horen: het oude formaat en elke lengte van het nieuwe. */
function eigenIdsVoorAccount(agencyId: string, id: string): string[] {
  return [`gads-${id}`, ...SLEUTEL_LENGTES.map((n) => googleKlantIdVoorNieuweKlant(agencyId, id, n))];
}

const RIJEN_BLOK = 40;

/**
 * Eén leesactie per blok van 40: de rijen VAN DIT BUREAU met een van de klant-id's van het account (oud of nieuw
 * formaat) of external_id <id>. Gooit bij een fout.
 *
 * Alleen het eigen bureau, in de database (`.eq("agency_id")`), niet achteraf: tot 11 december 2026 las dit de rijen
 * van ALLE bureaus en weigerde de stand een account dat bij een ander bureau stond ("ander_bureau"). Daarmee wist B
 * dat het account elders in Ctrl PPC stond. Nu bestaat de rij van A voor deze functie niet, en kost de lezing voor
 * B even veel, of A het account heeft of niet.
 */
export async function rijenVoorIds(db: SupabaseClient, ids: readonly string[], agencyId: string): Promise<AccountRij[]> {
  const uit: AccountRij[] = [];
  // Blokken van 40: per account vier klant-id's in het filter (zie eigenIdsVoorAccount), zo blijft de URL onder ~6 kB.
  for (let i = 0; i < ids.length; i += RIJEN_BLOK) {
    // De ids zijn al op 10 cijfers getoetst (normaliseerGoogleId): veilig in een PostgREST-filter.
    const blok = ids.slice(i, i + RIJEN_BLOK).filter((id) => GOOGLE_ID.test(id));
    if (blok.length === 0) continue;
    const { data, error } = await db.from("accounts")
      .select("client_id, name, agency_id, external_id")
      .eq("agency_id", agencyId)
      .or(`client_id.in.(${blok.flatMap((id) => eigenIdsVoorAccount(agencyId, id)).join(",")}),external_id.in.(${blok.join(",")})`);
    if (error) throw new Error("accounts lezen mislukt");
    uit.push(...((data ?? []) as AccountRij[]));
  }
  return uit;
}

/** De eigen Google-klanten van het bureau met een external_id. Gooit bij een fout. */
export async function eigenGoogleKlanten(db: SupabaseClient, agencyId: string): Promise<{ clientId: string; naam: string; externId: string }[]> {
  const { data, error } = await db.from("accounts")
    .select("client_id, name, external_id")
    .eq("agency_id", agencyId).eq("source", "google-ads").not("external_id", "is", null);
  if (error) throw new Error("accounts lezen mislukt");
  return ((data ?? []) as AccountRij[])
    .filter((r) => (r.external_id ?? "").trim() !== "")
    .map((r) => ({ clientId: r.client_id, naam: r.name ?? r.client_id, externId: String(r.external_id).replace(/\D/g, "") }));
}

const leeg = (v: string | null | undefined) => (v ?? "").trim() === "";

/**
 * De stand van een account voor DIT bureau. Er is geen "ander_bureau" meer (11 december 2026): een account dat bij een
 * ander bureau staat, is voor dit bureau gewoon "nieuw" (docs/gedeelde-accounts.md).
 */
export type AccountStand = "nieuw" | "klant_zonder_account" | "gekoppeld" | "conflict";
export interface AccountRegel extends GoogleKlantKeuze {
  stand: AccountStand;
  /** Alleen voor een rij van het EIGEN bureau; nooit iets van een ander bureau. */
  klant: { clientId: string; naam: string } | null;
  /** Het geheugen van de automatische stap (migratie 124) voor dit account van HET EIGEN bureau; null zonder. */
  geheugen?: AccountGeheugen | null;
}

/** Wat de sectie van het geheugen per account toont. */
export interface AccountGeheugen { stand: GeheugenStand; bron: GeheugenBron; reden: GeheugenReden | null; kosten90dMicros: number | null }

/**
 * De stand van één account tegen de bestaande rijen VAN DIT BUREAU. Een rij van een ander bureau telt niet, ook als
 * de aanroeper hem toch meegeeft: voor B bestaat de klant van A niet. `conflict`: een eigen rij met het klant-id van
 * dit account die al een ANDER account draagt (tegen de invariant in; alleen met de hand te herstellen).
 */
export function standVan(id: string, rijen: readonly AccountRij[], agencyId: string): { stand: AccountStand; klant: AccountRegel["klant"] } {
  const ids = new Set(eigenIdsVoorAccount(agencyId, id));
  const raak = rijen.filter((r) => r.agency_id === agencyId && (ids.has(r.client_id) || String(r.external_id ?? "").replace(/\D/g, "") === id));
  const metAccount = raak.find((r) => String(r.external_id ?? "").replace(/\D/g, "") === id);
  if (metAccount) return { stand: "gekoppeld", klant: { clientId: metAccount.client_id, naam: metAccount.name ?? metAccount.client_id } };
  const opId = raak.find((r) => ids.has(r.client_id));
  if (opId && leeg(opId.external_id)) return { stand: "klant_zonder_account", klant: { clientId: opId.client_id, naam: opId.name ?? opId.client_id } };
  if (opId) return { stand: "conflict", klant: { clientId: opId.client_id, naam: opId.name ?? opId.client_id } };
  return { stand: "nieuw", klant: null };
}

const STAND_VOLGORDE: Record<AccountStand, number> = { nieuw: 0, klant_zonder_account: 1, gekoppeld: 2, conflict: 3 };

export type AccountsLezing =
  | { ok: true; mcc: string | null; accounts: AccountRegel[]; afgekapt: boolean; overgeslagen: number; gesloten: number; geheugen?: boolean }
  | { ok: false; status: 409 | 500 | 502 | 503; error: string; reden?: string };

type AccountsLezingIntern =
  | (Extract<AccountsLezing, { ok: true }> & { credentials: GoogleAdsCredentials; buitenIds: ReadonlySet<string> })
  | Extract<AccountsLezing, { ok: false }>;

/** Ids uit de volledige lijst zonder bekeken uitkomst (buiten de eerste 100, of gesloten/overgeslagen). */
function nietBekeken(alleIds: readonly string[] | undefined, bekeken: readonly GoogleKlantKeuze[]): Set<string> {
  const gezien = new Set(bekeken.map((k) => k.customerId));
  return new Set((alleIds ?? []).filter((id) => GOOGLE_ID.test(id) && !gezien.has(id)));
}

/**
 * De accounts om uit te kiezen: met MCC de customer_client-rijen eronder (manager = false, alle
 * niveaus en statussen), zonder MCC de rechtstreeks toegankelijke niet-managers. Met per account zijn
 * stand tegen `accounts`. Een fout van Google is een 502 met een veilige melding.
 */
export async function leesAccountsVoorKeuze(db: SupabaseClient, agencyId: string, deps: GoogleLijstDeps = {}): Promise<AccountsLezing> {
  const uit = await leesAccountsIntern(db, agencyId, deps);
  if (!uit.ok) return uit;
  // Nooit de credentials of de ruwe id-lijst naar buiten.
  const { mcc, accounts, afgekapt, overgeslagen, gesloten } = uit;
  // Het geheugen per account (migratie 124): alleen van het eigen bureau, best-effort. Zonder tabel null.
  const g = await leesGeheugen(db, agencyId);
  const metGeheugen = accounts.map((a) => {
    const r = g.ok ? g.perId.get(a.customerId) : undefined;
    return { ...a, geheugen: r ? { stand: r.stand, bron: r.bron, reden: r.reden, kosten90dMicros: r.kosten90dMicros } : null };
  });
  return { ok: true, mcc, accounts: metGeheugen, afgekapt, overgeslagen, gesloten, geheugen: g.ok };
}

async function leesAccountsIntern(db: SupabaseClient, agencyId: string, deps: GoogleLijstDeps): Promise<AccountsLezingIntern> {
  const cred = await (deps.credentials ?? bureauGoogleCredentials)(db, agencyId);
  if (!cred.ok) return { ok: false, status: cred.status, error: cred.error, reden: cred.reden };

  let lijst: GoogleKlantKeuze[];
  let afgekapt = false;
  let overgeslagen = 0;
  let gesloten = 0;
  let buitenIds = new Set<string>();
  try {
    if (cred.mcc) {
      lijst = await (deps.onderManager ?? accountsOnderManager)(cred.credentials, cred.mcc);
    } else {
      const t = await (deps.lijst ?? toegankelijkeKlanten)(cred.credentials);
      lijst = t.klanten;
      afgekapt = t.afgekapt;
      overgeslagen = t.overgeslagen;
      gesloten = t.gesloten ?? 0;
      buitenIds = nietBekeken(t.alleIds, t.klanten);
    }
  } catch (e) {
    return { ok: false, status: 502, error: `Google Ads gaf geen accountlijst: ${veiligeGoogleFout(e)}. Probeer het later opnieuw.` };
  }
  lijst = lijst.filter((k) => !k.isManager && GOOGLE_ID.test(k.customerId));

  let rijen: AccountRij[];
  try {
    rijen = await rijenVoorIds(db, lijst.map((k) => k.customerId), agencyId);
  } catch {
    return { ok: false, status: 500, error: "De klanten van het bureau konden niet gelezen worden." };
  }

  const accounts: AccountRegel[] = lijst.map((k) => ({ ...k, ...standVan(k.customerId, rijen, agencyId) }));
  accounts.sort((a, b) =>
    STAND_VOLGORDE[a.stand] - STAND_VOLGORDE[b.stand]
    || Number(b.status === "ENABLED") - Number(a.status === "ENABLED")
    || a.naam.localeCompare(b.naam, "nl"));
  return { ok: true, mcc: cred.mcc, accounts, afgekapt, overgeslagen, gesloten, credentials: cred.credentials, buitenIds };
}

/** De lijst voor de automatische ontdekking (google-automatisch.ts). */
export interface OntdekLijst {
  modus: "mcc" | "zonder_mcc";
  /** Advertentieaccounts (geen managers), ontdubbeld. */
  klanten: GoogleKlantKeuze[];
  /** Mag een eigen klant die er niet in staat als verdwenen gelden? Met MCC altijd; zonder alleen zonder afkap of overgeslagen. */
  volledig: boolean;
  /** Zonder MCC: managers die de login rechtstreeks ziet. Met MCC 0. */
  managersInLogin: number;
  /** Zonder MCC en volledig: ids die Google kent maar die gesloten zijn (CUSTOMER_NOT_ENABLED). */
  geslotenIds: string[];
  /**
   * Hoeveel Google-operaties deze lijst kostte (de nachtquota telt ze mee): met MCC één (customer_client),
   * zonder MCC één listAccessibleCustomers plus één klantGegevens per bekeken id (hoogstens 100).
   */
  operaties: number;
}

/**
 * De accounts die de automatische stap beoordeelt. Hier en niet in google-automatisch.ts, omdat de lijsten
 * van Google (accountsOnderManager, toegankelijkeKlanten) alleen in deze module en in de accountlijst
 * aangeroepen worden (juridisch G2: elk lijstpad staat in paragraaf 4 van de privacytekst). Gooit bij een
 * fout van Google.
 *
 * Zonder MCC telt een gesloten account (CUSTOMER_NOT_ENABLED) in toegankelijkeKlanten alleen als getal;
 * is de lijst volledig (niets afgekapt of overgeslagen), dan is elk id uit alleIds zonder uitkomst precies
 * zo'n gesloten account. Die gaan als `geslotenIds` mee, zodat een eigen gesloten klant "gesloten" wordt en
 * niet "verdwenen".
 */
export async function lijstVoorOntdekking(credentials: GoogleAdsCredentials, mcc: string | null, deps: GoogleLijstDeps = {}): Promise<OntdekLijst> {
  if (mcc) {
    const onder = await (deps.onderManager ?? accountsOnderManager)(credentials, mcc);
    return { modus: "mcc", klanten: ontdubbel(onder.filter((k) => !k.isManager && GOOGLE_ID.test(k.customerId))), volledig: true, managersInLogin: 0, geslotenIds: [], operaties: 1 };
  }
  const t = await (deps.lijst ?? toegankelijkeKlanten)(credentials);
  const bekekenAantal = t.alleIds ? Math.min(100, t.alleIds.length) : t.klanten.length + t.overgeslagen + (t.gesloten ?? 0);
  const volledig = !t.afgekapt && t.overgeslagen === 0;
  const bekeken = new Set(t.klanten.map((k) => k.customerId));
  const geslotenIds = volledig && (t.gesloten ?? 0) > 0
    ? (t.alleIds ?? []).filter((id) => GOOGLE_ID.test(id) && !bekeken.has(id))
    : [];
  return {
    modus: "zonder_mcc",
    klanten: ontdubbel(t.klanten.filter((k) => !k.isManager && GOOGLE_ID.test(k.customerId))),
    volledig,
    managersInLogin: t.klanten.filter((k) => k.isManager).length,
    geslotenIds,
    operaties: 1 + bekekenAantal,
  };
}

function ontdubbel(lijst: GoogleKlantKeuze[]): GoogleKlantKeuze[] {
  const gezien = new Map<string, GoogleKlantKeuze>();
  for (const k of lijst) if (!gezien.has(k.customerId)) gezien.set(k.customerId, k);
  return [...gezien.values()];
}

export type MccLezing =
  | {
      ok: true;
      mcc: string | null;
      /** Staat het gezette MCC in de lijst van rechtstreeks toegankelijke managers? Null zonder MCC. */
      mccInLijst: boolean | null;
      managers: { customerId: string; naam: string }[];
      aantalRechtstreeks: number;
      afgekapt: boolean;
      overgeslagen: number;
      gesloten: number;
      /** Hoe het HUIDIGE MCC gekozen is (migratie 124); null zonder stand, of als de stand een ander MCC noemt. */
      keuze?: { bron: GeheugenBron; reden: MccReden | null } | null;
      /** Bij een automatische keuze op "meeste klanten": hoeveel top-MCC's de login nog meer ziet. */
      andereTopMccs?: number;
    }
  | { ok: false; status: 409 | 502 | 503; error: string; reden?: string };

/** Het huidige MCC en de managers waaruit te kiezen is. */
export async function leesMccKeuze(db: SupabaseClient, agencyId: string, deps: GoogleLijstDeps = {}): Promise<MccLezing> {
  const cred = await (deps.credentials ?? bureauGoogleCredentials)(db, agencyId);
  if (!cred.ok) return { ok: false, status: cred.status, error: cred.error, reden: cred.reden };
  try {
    const t = await (deps.lijst ?? toegankelijkeKlanten)(cred.credentials);
    const managers = t.klanten.filter((k) => k.isManager).map((k) => ({ customerId: k.customerId, naam: k.naam }));
    // Een MCC buiten de eerste 100 staat wel in de lijst van Google, alleen niet bekeken: dat is geen
    // "staat niet in de lijst". Alleen ECHT buiten de 100 (`onbekeken`), niet nietBekeken: daar zitten
    // ook de gesloten en overgeslagen ids binnen de 100 in, en een gesloten MCC is wel degelijk weg
    // (anders verdwijnt de waarschuwing en geeft de accountlijst een 502 "probeer later opnieuw").
    const buiten = new Set((t.onbekeken ?? []).filter((id) => GOOGLE_ID.test(id)));
    // Hoe het huidige MCC gekozen is: alleen als de stand DIT MCC noemt (anders is hij verouderd). Geen
    // extra Google-aanroep; zonder tabel null.
    const s = await leesOntdekStand(db, agencyId);
    const stand = s.ok ? s.stand : null;
    const keuze = stand && stand.mccBron && (stand.mcc ?? null) === (cred.mcc ?? null) ? { bron: stand.mccBron, reden: stand.mccReden } : null;
    return {
      ok: true,
      mcc: cred.mcc,
      mccInLijst: cred.mcc ? managers.some((m) => m.customerId === cred.mcc) || buiten.has(cred.mcc) : null,
      managers,
      aantalRechtstreeks: t.klanten.length,
      afgekapt: t.afgekapt,
      overgeslagen: t.overgeslagen,
      gesloten: t.gesloten ?? 0,
      keuze,
      andereTopMccs: keuze && stand ? stand.andereTopMccs : 0,
    };
  } catch (e) {
    return { ok: false, status: 502, error: `Google Ads gaf geen accountlijst: ${veiligeGoogleFout(e)}. Probeer het later opnieuw.` };
  }
}

// ── Na koppelen ─────────────────────────────────────────────────────────────

export interface NaKoppelenDeps extends GoogleLijstDeps {
  /** Tijdsbudget in ms; standaard 8000. Daarna "onbekend", en er START geen schrijfactie meer. */
  budgetMs?: number;
  /** Standaard zetKoppelingExternId. */
  zet?: typeof zetKoppelingExternId;
  /** Standaard zetMccKeuze (google-geheugen.ts): best-effort, hoe het MCC gekozen is. */
  mccKeuze?: typeof zetMccKeuze;
  /** Standaard leesOntdekStand: koos de gebruiker bewust geen MCC? */
  stand?: typeof leesOntdekStand;
}

/** 5 tegelijk; faalt er één, dan gooit het geheel (geen halve hiërarchie). */
async function haalHierarchie(
  credentials: GoogleAdsCredentials,
  managers: readonly string[],
  hierarchie: NonNullable<GoogleLijstDeps["hierarchie"]>,
): Promise<Map<string, MccHierarchie>> {
  const uit = new Map<string, MccHierarchie>();
  let volgende = 0;
  async function werker(): Promise<void> {
    while (volgende < managers.length) {
      const m = managers[volgende++];
      uit.set(m, hierarchieVan(await hierarchie(credentials, m)));
    }
  }
  await Promise.all(Array.from({ length: Math.min(5, managers.length) }, () => werker()));
  return uit;
}

/**
 * Het MCC na een geslaagde OAuth-koppeling. VERWERPT NOOIT: elke fout (Google, database, kluis) wordt
 * "onbekend", want een fout hier is nooit een mislukte koppeling (het token staat al in de kluis) en de
 * callback zou hem anders als koppelfout op de rij zetten (markeerKoppelingFout: status 'fout', en de
 * nachtsync stopt). Na het budget START er geen schrijfactie meer, ook niet als de lijst later alsnog
 * binnenkomt. Een schrijfactie die vóór het budget begon, kan erna nog afronden: dan is de uitkomst
 * "onbekend" terwijl het MCC wel staat. Daarom zegt de banner bij "onbekend" "kijk na", niet "kies", en
 * leest de sectie de echte stand opnieuw (GET mcc).
 */
export async function bepaalMccNaKoppelen(
  db: SupabaseClient,
  agencyId: string,
  vorige: string | null,
  deps: NaKoppelenDeps = {},
): Promise<MccUitkomst> {
  let verlopen = false;
  let wekker: ReturnType<typeof setTimeout> | undefined;
  const werk = (async (): Promise<MccUitkomst> => {
    const cred = await (deps.credentials ?? bureauGoogleCredentials)(db, agencyId);
    if (!cred.ok) return "onbekend";
    const t = await (deps.lijst ?? toegankelijkeKlanten)(cred.credentials);
    const managers = t.klanten.filter((k) => k.isManager).map((k) => k.customerId);
    // Een gesloten klant (t.gesloten) maakt de lijst niet onvolledig: zie besluitMcc.
    const onvolledig = t.afgekapt || t.overgeslagen > 0;
    // Koos de gebruiker eerder bewust "geen MCC" (PUT mcc null, migratie 124)? Dan zet een nieuwe koppeling er
    // niet alsnog een. Best-effort: zonder tabel of bij een leesfout geldt het niet (B8 in de docs).
    let bewustGeen = false;
    if (!vorige && managers.length > 0) {
      const s = await (deps.stand ?? leesOntdekStand)(db, agencyId).catch(() => ({ ok: false as const, ontbreekt: false }));
      bewustGeen = s.ok && !!s.stand && s.stand.mccBron === "gebruiker" && s.stand.mcc === null;
    }
    // Eerst de eigen klanten (een leesfout gooit: "onbekend", bij twijfel niets schrijven), dan pas de
    // hiërarchie: die is bij één manager alleen nodig als er eigen klanten zijn.
    const eigen = !vorige && !onvolledig && !bewustGeen && managers.length >= 1 ? await eigenGoogleKlanten(db, agencyId) : [];
    const heeftKlanten = eigen.length > 0;
    let hierarchie: Map<string, MccHierarchie> | undefined;
    const vraagHierarchie = !vorige && !onvolledig && !bewustGeen
      && ((managers.length >= 2 && managers.length <= MAX_MANAGERS_HIERARCHIE) || (managers.length === 1 && heeftKlanten));
    if (vraagHierarchie) {
      try {
        hierarchie = await haalHierarchie(cred.credentials, managers, deps.hierarchie ?? hierarchieOnderManager);
      } catch {
        hierarchie = undefined; // welke fout ook: geen hiërarchie, dus kiezen
      }
    }
    const besluit = besluitMccAutomatisch(vorige ? (normaliseerGoogleId(vorige) ?? vorige) : null, managers, {
      heeftKlanten, onvolledig, hierarchie, eigenExternIds: eigen.map((k) => k.externId), bewustGeen,
    });
    if (!besluit.schrijf) return besluit.uitkomst;
    if (verlopen) return "onbekend";
    const res = await (deps.zet ?? zetKoppelingExternId)(db, agencyId, "google_ads", besluit.schrijf.externalId);
    if (!res.ok) return "onbekend";
    if (!verlopen) {
      // Best-effort: hoe het MCC gekozen is, voor de regel in Instellingen. Een fout verandert niets.
      try {
        await (deps.mccKeuze ?? zetMccKeuze)(db, agencyId, { mcc: besluit.schrijf.externalId, bron: "automatisch", reden: besluit.reden, andereTopMccs: besluit.andereTopMccs });
      } catch { /* ingeslikt */ }
    }
    return besluit.uitkomst;
  })().catch((): MccUitkomst => "onbekend");
  const budget = new Promise<MccUitkomst>((klaar) => {
    wekker = setTimeout(() => { verlopen = true; klaar("onbekend"); }, deps.budgetMs ?? 8000);
  });
  try {
    return await Promise.race([werk, budget]);
  } catch {
    return "onbekend";
  } finally {
    if (wekker) clearTimeout(wekker);
  }
}

// ── MCC wijzigen (Instellingen) ─────────────────────────────────────────────

export type MccWijziging =
  | { ok: true; mcc: string | null }
  | { ok: false; status: 400 | 409 | 500 | 502 | 503; error: string; reden?: string; nietBereikbaar?: { clientId: string; naam: string }[] };

/**
 * Zet het MCC (of null: geen MCC). `mcc` moet null zijn of een manager uit de VERSE lijst. Klanten
 * van dit bureau die onder de nieuwe keuze niet meer bereikbaar zijn, geven een 409 met
 * `nietBereikbaar`, tenzij `bevestig`.
 */
export async function wijzigMcc(
  db: SupabaseClient,
  agencyId: string,
  mcc: string | null,
  bevestig: boolean,
  deps: GoogleLijstDeps & { zet?: typeof zetKoppelingExternId; mccKeuze?: typeof zetMccKeuze } = {},
): Promise<MccWijziging> {
  const cred = await (deps.credentials ?? bureauGoogleCredentials)(db, agencyId);
  if (!cred.ok) return { ok: false, status: cred.status, error: cred.error, reden: cred.reden };

  let bereikbaar: Set<string>;
  try {
    const t = await (deps.lijst ?? toegankelijkeKlanten)(cred.credentials);
    const managers = t.klanten.filter((k) => k.isManager).map((k) => k.customerId);
    const buiten = nietBekeken(t.alleIds, t.klanten);
    if (mcc !== null && !managers.includes(mcc)) {
      // Buiten de eerste 100 (Google garandeert geen volgorde): gericht opvragen en eisen dat het een
      // manager is. Wat niet in de volledige lijst staat, of geen manager is, blijft geweigerd.
      const enkel = buiten.has(mcc) ? await (deps.enkele ?? klantGegevens)(cred.credentials, mcc) : null;
      if (!enkel?.isManager) {
        return { ok: false, status: 400, error: "Dit MCC staat niet in de lijst die Google voor deze login teruggeeft, of het is geen MCC." };
      }
    }
    const onder = mcc
      ? await (deps.onderManager ?? accountsOnderManager)(cred.credentials, mcc)
      : t.klanten.filter((k) => !k.isManager);
    bereikbaar = new Set(onder.map((k) => k.customerId));
    // Zonder MCC: wat buiten de eerste 100 valt, is ook rechtstreeks bereikbaar.
    if (mcc === null) for (const id of buiten) bereikbaar.add(id);
  } catch (e) {
    return { ok: false, status: 502, error: `Google Ads gaf geen accountlijst: ${veiligeGoogleFout(e)}. Probeer het later opnieuw.` };
  }

  let eigen: { clientId: string; naam: string; externId: string }[];
  try {
    eigen = await eigenGoogleKlanten(db, agencyId);
  } catch {
    return { ok: false, status: 500, error: "De klanten van het bureau konden niet gelezen worden." };
  }
  const nietBereikbaar = eigen.filter((k) => !bereikbaar.has(k.externId)).map((k) => ({ clientId: k.clientId, naam: k.naam }));
  if (nietBereikbaar.length > 0 && !bevestig) {
    return {
      ok: false, status: 409, nietBereikbaar,
      error: "Deze klanten vallen niet onder de nieuwe keuze; de synchronisatie van deze klanten gaat dan elke nacht mis.",
    };
  }
  const res = await (deps.zet ?? zetKoppelingExternId)(db, agencyId, "google_ads", mcc);
  if (!res.ok) return { ok: false, status: 500, error: "Het MCC kon niet opgeslagen worden." };
  // Best-effort (migratie 124): een keuze van een mens, ook "geen MCC"; de automatische stap overschrijft
  // hem niet. En een BEVESTIGDE wissel: de klanten die de gebruiker zag, vallen er buiten. Die staan dan
  // meteen als verdwenen (niet meer in de sync, historie blijft); anders hield de massarem van de nacht
  // ze elke nacht als "verdacht" in de sync, waar ze falen.
  try {
    await (deps.mccKeuze ?? zetMccKeuze)(db, agencyId, { mcc, bron: "gebruiker", reden: null, andereTopMccs: 0 });
    if (bevestig && nietBereikbaar.length > 0) {
      const weg = new Set(nietBereikbaar.map((k) => k.clientId));
      await schrijfGeheugen(db, eigen.filter((k) => weg.has(k.clientId)).map((k): GeheugenRij => ({
        agencyId, customerId: k.externId, stand: "verdwenen", bron: "gebruiker", reden: "niet_onder_mcc",
        naam: k.naam, googleStatus: null, kosten90dMicros: null, kostenGecontroleerdAt: null,
      })), { modus: "gebruiker" });
    }
  } catch { /* ingeslikt: het MCC staat */ }
  return { ok: true, mcc };
}

// ── Keuzes vastleggen ───────────────────────────────────────────────────────

/**
 * nieuw / bestaand: toevoegen of koppelen (ook "Toch toevoegen" bij een niet-actief of overgeslagen account).
 * overslaan: niet toevoegen, en sinds 8 december 2026 ook niet meer automatisch ("Niet automatisch toevoegen").
 * uitzetten: een eigen klant blijft staan (historie, zijbalk), maar de nachtsync slaat hem over en de
 *   automatische stap zet hem niet terug. aanzetten: weer in de sync.
 */
export type KeuzeActie = "nieuw" | "bestaand" | "overslaan" | "uitzetten" | "aanzetten";
export interface AccountKeuze { customerId: string; actie: KeuzeActie }

export const MAX_KEUZES = 200;
const ACTIES: readonly KeuzeActie[] = ["nieuw", "bestaand", "overslaan", "uitzetten", "aanzetten"];

/**
 * De body van de POST: `{ keuzes: [{ customerId, actie }] }`, 1 tot 200 keuzes, elk id 10 cijfers (met
 * of zonder streepjes), actie uit de vaste set, geen id twee keer. Andere velden (een agency_id, een
 * clientId) worden NIET overgenomen: het bureau komt uit de sessie, het klant-id uit het klantnummer.
 */
export function valideerKeuzes(body: unknown): { ok: true; keuzes: AccountKeuze[] } | { ok: false; error: string } {
  const lijst = (body && typeof body === "object" ? (body as { keuzes?: unknown }).keuzes : undefined);
  if (!Array.isArray(lijst) || lijst.length === 0) return { ok: false, error: "Geen keuzes meegestuurd" };
  if (lijst.length > MAX_KEUZES) return { ok: false, error: `Hoogstens ${MAX_KEUZES} keuzes per keer` };
  const keuzes: AccountKeuze[] = [];
  const gezien = new Set<string>();
  for (const k of lijst) {
    const ruw = (k && typeof k === "object" ? k : {}) as { customerId?: unknown; actie?: unknown };
    const id = normaliseerGoogleId(ruw.customerId);
    if (!id) return { ok: false, error: "Een klantnummer is geen 10 cijfers" };
    if (typeof ruw.actie !== "string" || !(ACTIES as readonly string[]).includes(ruw.actie)) {
      return { ok: false, error: "Onbekende actie" };
    }
    if (gezien.has(id)) return { ok: false, error: "Een klantnummer staat er twee keer in" };
    gezien.add(id);
    keuzes.push({ customerId: id, actie: ruw.actie as KeuzeActie });
  }
  return { ok: true, keuzes };
}

export type KeuzeUitkomst = "toegevoegd" | "gekoppeld" | "al_gekoppeld" | "overgeslagen"
  | "niet_onder_mcc" | "klant_bezet" | "gesloten" | "fout" | "uitgezet" | "aangezet";

export interface KeuzeResultaat { customerId: string; uitkomst: KeuzeUitkomst; clientId?: string; naam?: string; melding?: string }

export type KeuzeVerwerking =
  | { ok: true; resultaten: KeuzeResultaat[] }
  | { ok: false; status: 409 | 500 | 502 | 503; error: string; reden?: string };

/** De melding bij uitzetten of aanzetten zonder migratie 124. */
export const GEEN_GEHEUGEN_MELDING = "Uitzetten kan nog niet: de database mist migratie 124.";

/** De naam van een nieuwe klant: de Google-naam, getrimd, hoogstens 200 tekens, anders het klant-id. */
function klantnaam(naam: string, clientId: string): string {
  const n = naam.trim().slice(0, 200);
  return n || clientId;
}

/**
 * Voegt één Google-account toe als NIEUWE klant van dit bureau, met een eigen klant-id
 * (googleKlantIdVoorNieuweKlant: gads-<nummer>-<bureausleutel>). De enige insert in `accounts` in de app
 * (handmatig via verwerkAccountKeuzes en automatisch via google-automatisch.ts), met sops_enabled false
 * (betaalschakelaar, zie de kop). De aanroeper heeft de stand al getoetst (nieuw, niet gesloten). Gooit nooit.
 *
 * Botst de insert op een unieke sleutel (23505), dan leest hij de rijen VAN DIT BUREAU opnieuw:
 *   - staat het account er nu (een tweede tabblad, of de nacht tegelijk): al_gekoppeld;
 *   - staat er een eigen rij met dit id zonder of met een ander account: klant_bezet (alleen met de hand);
 *   - staat er niets van dit bureau: dan botste het id met een klant van een ANDER bureau waarvan het bureau-id met
 *     dezelfde tekens begint (kans ~1 op 4 miljard per paar met 8 tekens). Dan opnieuw met een langere sleutel
 *     (12, dan 32 tekens). Dat bureau wordt nooit genoemd, nooit gelezen en nooit overschreven.
 * Een ander bureau op hetzelfde ACCOUNT botst nooit: zijn klant heeft een ander id, en de unieke sleutel van
 * migratie 142 geldt per bureau.
 */
export async function voegGoogleKlantToe(
  db: SupabaseClient,
  agencyId: string,
  account: { customerId: string; naam: string },
): Promise<KeuzeResultaat> {
  const { customerId } = account;
  try {
    for (const lengte of SLEUTEL_LENGTES) {
      const clientId = googleKlantIdVoorNieuweKlant(agencyId, customerId, lengte);
      const naam = klantnaam(account.naam, clientId);
      const { error } = await db.from("accounts").insert({
        agency_id: agencyId, client_id: clientId, name: naam,
        source: "google-ads", external_id: customerId, sops_enabled: false,
      });
      if (!error) return { customerId, uitkomst: "toegevoegd", clientId, naam };
      if ((error as { code?: string }).code !== "23505") return { customerId, uitkomst: "fout", melding: "Opslaan mislukt" };
      const eigen = await rijenVoorIds(db, [customerId], agencyId);
      const opnieuw = standVan(customerId, eigen, agencyId);
      if (opnieuw.stand === "gekoppeld") return { customerId, uitkomst: "al_gekoppeld", clientId: opnieuw.klant?.clientId, naam: opnieuw.klant?.naam };
      if (opnieuw.stand !== "nieuw") return { customerId, uitkomst: "klant_bezet" };
      // Niets van dit bureau: een botsing van de sleutel met een ander bureau. Volgende lengte.
    }
    return { customerId, uitkomst: "fout", melding: "Opslaan mislukt" };
  } catch {
    return { customerId, uitkomst: "fout", melding: "Opslaan mislukt" };
  }
}

/** Een geheugenrij van een keuze van een mens. */
function gebruikersRij(
  agencyId: string, customerId: string, stand: GeheugenStand, naam: string | null, gebruikerId: string | null | undefined,
  extra: Partial<GeheugenRij> = {},
): GeheugenRij {
  return {
    agencyId, customerId, stand, bron: "gebruiker", reden: null, naam, googleStatus: null, kosten90dMicros: null,
    kostenGecontroleerdAt: null, bijgewerktDoor: gebruikerId ?? null, ...extra,
  };
}

/**
 * Legt de keuzes vast in `accounts` (en sinds 8 december 2026 in het geheugen van migratie 124), alleen
 * voor ctx.agencyId. Per keuze een uitkomst; een fout bij de ene stopt de andere niet. Zie de kop van dit
 * bestand voor de regels.
 *
 * Volgorde: eerst uitzetten en aanzetten (getoetst tegen de EIGEN klanten in `accounts`, niet tegen de
 * verse Google-lijst, zodat ook een verdwenen account uit te zetten is, en zodat het werkt terwijl Google
 * faalt), dan overslaan (alleen de database), en pas als er een keuze nieuw/bestaand is de verse lijst.
 *
 * Zonder migratie 124: overslaan zoals vroeger (uitkomst overgeslagen, niets onthouden), uitzetten en
 * aanzetten "fout" met GEEN_GEHEUGEN_MELDING. Een leesfout op het geheugen die geen ontbrekende tabel is:
 * uitzetten/aanzetten fout (niets onthouden is geen uitzetten), overslaan overgeslagen.
 */
export async function verwerkAccountKeuzes(
  db: SupabaseClient,
  ctx: { agencyId: string; scope: ClientScope; gebruikerId?: string | null },
  keuzes: readonly AccountKeuze[],
  deps: GoogleLijstDeps = {},
): Promise<KeuzeVerwerking> {
  const resultaten = new Map<string, KeuzeResultaat>();
  const geheugen = await leesGeheugen(db, ctx.agencyId);

  // ── uitzetten en aanzetten ────────────────────────────────────────────────
  const schakel = keuzes.filter((k) => k.actie === "uitzetten" || k.actie === "aanzetten");
  if (schakel.length > 0) {
    let eigen: { clientId: string; naam: string; externId: string }[] | null = null;
    try {
      eigen = await eigenGoogleKlanten(db, ctx.agencyId);
    } catch {
      eigen = null;
    }
    for (const k of schakel) {
      if (!geheugen.ok) {
        resultaten.set(k.customerId, { customerId: k.customerId, uitkomst: "fout", melding: geheugen.ontbreekt ? GEEN_GEHEUGEN_MELDING : "Opslaan mislukt" });
        continue;
      }
      if (!eigen) { resultaten.set(k.customerId, { customerId: k.customerId, uitkomst: "fout", melding: "Opslaan mislukt" }); continue; }
      const klant = eigen.find((e) => e.externId === k.customerId);
      if (!klant || !canAccessClient(ctx.scope, klant.clientId)) {
        resultaten.set(k.customerId, { customerId: k.customerId, uitkomst: "klant_bezet" });
        continue;
      }
      const stand: GeheugenStand = k.actie === "uitzetten" ? "uitgezet" : "toegevoegd";
      const w = await schrijfGeheugen(db, [gebruikersRij(ctx.agencyId, k.customerId, stand, klant.naam, ctx.gebruikerId)], { modus: "gebruiker" });
      resultaten.set(k.customerId, w.ok
        ? { customerId: k.customerId, uitkomst: k.actie === "uitzetten" ? "uitgezet" : "aangezet", clientId: klant.clientId, naam: klant.naam }
        : { customerId: k.customerId, uitkomst: "fout", melding: w.ontbreekt ? GEEN_GEHEUGEN_MELDING : "Opslaan mislukt" });
    }
  }

  // ── overslaan: alleen de database, geen Google ────────────────────────────
  const overslaan = keuzes.filter((k) => k.actie === "overslaan");
  if (overslaan.length > 0) {
    let teOnthouden: string[] = [];
    if (geheugen.ok) {
      try {
        const rijen = await rijenVoorIds(db, overslaan.map((k) => k.customerId), ctx.agencyId);
        teOnthouden = overslaan.map((k) => k.customerId).filter((id) => standVan(id, rijen, ctx.agencyId).stand === "nieuw");
      } catch {
        teOnthouden = [];
      }
    }
    if (teOnthouden.length > 0) {
      await schrijfGeheugen(db, teOnthouden.map((id) => gebruikersRij(ctx.agencyId, id, "overgeslagen", geheugen.ok ? geheugen.perId.get(id)?.naam ?? null : null, ctx.gebruikerId)), { modus: "gebruiker" });
    }
    for (const k of overslaan) resultaten.set(k.customerId, { customerId: k.customerId, uitkomst: "overgeslagen" });
  }

  // ── nieuw en bestaand: de verse lijst ─────────────────────────────────────
  const toevoegen = keuzes.filter((k) => k.actie === "nieuw" || k.actie === "bestaand");
  if (toevoegen.length > 0) {
    const lezing = await leesAccountsIntern(db, ctx.agencyId, deps);
    if (!lezing.ok) return { ok: false, status: lezing.status, error: lezing.error, reden: lezing.reden };
    const perId = new Map(lezing.accounts.map((a) => [a.customerId, a]));
    // Zonder MCC: ids uit de volledige lijst die deze keer niet bij de eerste 100 zaten.
    const buiten = lezing.buitenIds;
    const onthoud: GeheugenRij[] = [];

    for (const keuze of toevoegen) {
      const { customerId } = keuze;
      const zet = (r: KeuzeResultaat) => resultaten.set(customerId, r);
      let account = perId.get(customerId);
      if (!account && buiten.has(customerId)) {
        try {
          const k = await (deps.enkele ?? klantGegevens)(lezing.credentials, customerId);
          if (k && !k.isManager && k.customerId === customerId) {
            account = { ...k, ...standVan(customerId, await rijenVoorIds(db, [customerId], ctx.agencyId), ctx.agencyId) };
          }
        } catch (e) {
          zet(isGeslotenFout(e) ? { customerId, uitkomst: "gesloten" } : { customerId, uitkomst: "fout", melding: "Google gaf dit account niet" });
          continue;
        }
      }
      if (!account) { zet({ customerId, uitkomst: "niet_onder_mcc" }); continue; }

      if (account.stand === "gekoppeld") {
        zet({ customerId, uitkomst: "al_gekoppeld", clientId: account.klant?.clientId, naam: account.klant?.naam });
        continue;
      }
      if (account.stand === "conflict") { zet({ customerId, uitkomst: "klant_bezet" }); continue; }
      // Gesloten: niet toevoegen en niet koppelen (zie de kop). Na de standen, zodat een al gekoppeld
      // gesloten account gewoon "al_gekoppeld" blijft.
      if (isGeslotenStatus(account.status)) { zet({ customerId, uitkomst: "gesloten" }); continue; }

      // Een eigen rij met het klant-id van dit account zonder account: "nieuw" wordt dan "bestaand", want een
      // tweede rij met hetzelfde id kan niet.
      const actie: KeuzeActie = account.stand === "klant_zonder_account" ? "bestaand" : keuze.actie;

      if (actie === "bestaand") {
        // Het doel is de eigen rij die standVan vond, nooit een id dat hier wordt opgebouwd.
        const clientId = account.klant?.clientId ?? "";
        if (account.stand !== "klant_zonder_account" || !clientId || !canAccessClient(ctx.scope, clientId)) {
          zet({ customerId, uitkomst: "klant_bezet" });
          continue;
        }
        try {
          const { data, error } = await db.from("accounts")
            .update({ external_id: customerId, source: "google-ads" })
            .eq("agency_id", ctx.agencyId).eq("client_id", clientId)
            .or("external_id.is.null,external_id.eq.")
            .select("client_id");
          if (error) { zet({ customerId, uitkomst: "fout", melding: "Opslaan mislukt" }); continue; }
          if (!Array.isArray(data) || data.length === 0) { zet({ customerId, uitkomst: "klant_bezet" }); continue; }
          zet({ customerId, uitkomst: "gekoppeld", clientId, naam: account.klant?.naam });
          onthoud.push(gebruikersRij(ctx.agencyId, customerId, "toegevoegd", account.naam, ctx.gebruikerId, { googleStatus: account.status }));
        } catch {
          zet({ customerId, uitkomst: "fout", melding: "Opslaan mislukt" });
        }
        continue;
      }

      // actie === "nieuw", stand === "nieuw" (ook "Toch toevoegen" bij een niet-actief of overgeslagen account)
      const r = await voegGoogleKlantToe(db, ctx.agencyId, { customerId, naam: account.naam });
      zet(r);
      if (r.uitkomst === "toegevoegd") {
        onthoud.push(gebruikersRij(ctx.agencyId, customerId, "toegevoegd", account.naam, ctx.gebruikerId, { googleStatus: account.status }));
      }
    }
    // Best-effort: zonder tabel of bij een fout staat de klant er toch; de automatische stap schrijft het
    // geheugen dan zelf bij (gekoppeld zonder geheugen -> toegevoegd).
    if (onthoud.length > 0 && geheugen.ok) await schrijfGeheugen(db, onthoud, { modus: "gebruiker" });
  }

  // In de volgorde van de keuzes.
  return { ok: true, resultaten: keuzes.map((k) => resultaten.get(k.customerId) ?? { customerId: k.customerId, uitkomst: "fout", melding: "Opslaan mislukt" }) };
}
