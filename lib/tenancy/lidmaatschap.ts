// =====================================================================
// Uitnodigen en aansluiten bij een bureau. Besluit eigenaar (10 december 2026), letterlijk het ontwerp:
//
//   1. Uitnodigen vanuit je eigen bureau is de standaardroute: een beheerder nodigt iemand uit met een e-mailadres
//      en een rol (Beheer, POST /api/admin/users). De uitgenodigde krijgt een link (/auth/uitnodiging?t=...).
//      (a) Geen account: via de link een account; hij komt DIRECT in dat bureau, ZONDER eigen bureau.
//      (b) Wel al een account: hij accepteert en wordt lid. Lid van meer bureaus kan; hij wisselt bovenin
//          (het actieve bureau, lib/auth/scope.ts).
//   2. Aanmelden terwijl er een uitnodiging openstaat voor dat adres: hij wordt aan dat bureau gekoppeld en
//      krijgt GEEN eigen bureau (beslisAanmelding in lib/tenancy/aansluiten.ts).
//   3. Aansluitverzoek op e-maildomein: de beheerder keurt goed (met rol) of af. NOOIT automatisch aansluiten.
//   4. Meekijkers (klanten van een bureau) komen altijd via een uitnodiging, nooit via open aanmelding:
//      een aansluitverzoek kan niet als meekijker worden goedgekeurd (ROLLEN_VIA_VERZOEK).
//   5. Uitnodigingen verlopen na 7 dagen, zijn in te trekken, en elk lidmaatschap is vastgelegd (wie nodigde
//      uit, wanneer, welke rol: user_agencies.rol, uitgenodigd_door, via, created_at).
//
// De regels hier, de opslag in migratie 139 (NIET GEDRAAID tot het akkoord van de eigenaar). Zonder 139:
// `beschikbaar()` is false en elke route valt terug op het oude pad (uitnodigen = inviteUserByEmail met
// meteen een rol, geen aansluitverzoek, geen uitnodigingslink). Toets: lib/tenancy/__lidmaatschap_test.ts.
//
// Veiligheid:
//   - Het token van een uitnodiging staat alleen als sha256 in de database (token_hash); het token zelf zit
//     alleen in de link. 32 willekeurige bytes: raden is geen aanval, dus geen teller op foute tokens.
//   - Eenmalig: accepteren zet geaccepteerd_op voorwaardelijk (alleen als hij nog leeg is). Een tweede keer,
//     verlopen of ingetrokken: geen lidmaatschap.
//   - De link bindt aan het uitgenodigde e-mailadres: alleen een sessie met precies dat adres, BEVESTIGD
//     (email_confirmed_at), kan hem accepteren. Een ander ingelogd adres krijgt een 403, ook met het token.
//   - Daggrenzen: MAX_UITNODIGINGEN_PER_BUREAU_PER_DAG (de uitnodigingsmails van Supabase gaan van de gedeelde
//     maillimiet van het hele platform af), lager voor een zelf aangemeld bureau dat het platform nog niet vrijgaf
//     (MAX_UITNODIGINGEN_AANMELDBUREAU_PER_DAG), en MAX_VERZOEKEN_PER_GEBRUIKER_PER_DAG.
//   - Accepteren: eerst de voorwaardelijke markering, dan het lidmaatschap (intrekken wint), en alleen zolang wie
//     uitnodigde dat bureau nog beheert.
//   - Een zelf aangemeld bureau dat het platform nog niet vrijgaf (nietVrijgegeven), kan alleen NIEUWE accounts
//     binnenhalen (tweede controle, 10 december 2026). Iedereen kan zelf een bureau starten, het "Ctrl PPC
//     Ondersteuning" noemen en elk bestaand account als IT uitnodigen; dat account kreeg de uitnodiging bij de
//     volgende login actief voorgelegd, en een Google-koppeling daarna zette zijn accounts in dat bureau. Nu: een
//     account dat al bestond toen de uitnodiging werd gemaakt (created_at, door Supabase gezet), ziet zo'n
//     uitnodiging niet en kan hem niet accepteren (403). Bij het uitnodigen zelf verandert niets: het antwoord
//     blijft voor een nieuw en een bestaand adres gelijk, dus het bureau leert niet welke adressen een account
//     hebben. Na vrijgave (licentie omgezet) geldt de gewone regel.
//   - Het acceptatiescherm noemt wie uitnodigde (zijn adres) en waarschuwt; accepteren maakt het nieuwe bureau
//     NIET het actieve (de route zet geen cookie): wie al ergens werkt, blijft daar tot hij bovenin wisselt.
// =====================================================================

import { createHash, randomBytes } from "node:crypto";
import type { SupabaseClient } from "@supabase/supabase-js";
import { can, isRole, normalizeRole, scopeFor, ALL_CLIENTS, ROLLEN_VIA_VERZOEK, type Role } from "@/lib/auth/roles";
import { ontbreektTabel } from "@/lib/util/ontbrekende-tabel";
import { beginUtcDag, isAanmeldBureau } from "./aanmelden";
import { bureaudomein, maildomein } from "./maildomein";

/** Zoveel dagen is een uitnodiging geldig. Besluit eigenaar. */
export const UITNODIGING_GELDIG_DAGEN = 7;
/** Zoveel uitnodigingen per bureau per UTC-dag. */
export const MAX_UITNODIGINGEN_PER_BUREAU_PER_DAG = 30;
/**
 * Zoveel per UTC-dag voor een zelf aangemeld bureau dat het platform nog niet vrijgaf (slug "aanmelding-<uid>" op
 * licentie basis, dezelfde regel als de AI-vrijgave). Review 10 december 2026: iedereen kan zelf een bureau starten
 * en is daar admin; zonder deze rem stuurt zo iemand 30 uitnodigingsmails per dag naar willekeurige adressen.
 * Waarop de grens rust: alle mail van het platform (bevestigingen, wachtwoordherstel, uitnodigingen) deelt de
 * Supabase-grens van 30 mails per uur via de eigen SMTP (Gmail), en deze grens is een rem op misbruik van die gedeelde
 * pool en van de afzenderreputatie, geen kostenpost. 10 (besluit eigenaar 11 december 2026, was 5): genoeg om een
 * team in één keer uit te nodigen; vrijgeven = de licentie omzetten.
 */
export const MAX_UITNODIGINGEN_AANMELDBUREAU_PER_DAG = 10;
/**
 * Klokmarge bij "bestond het account al toen de uitnodiging werd gemaakt?". De uitnodiging krijgt de tijd van de app,
 * het account (inviteUserByEmail, direct daarna) die van de database; een klein verschil tussen die klokken mag een
 * vers uitgenodigd account niet tot bestaand maken.
 */
export const ACCOUNT_KLOK_MARGE_MS = 5_000;
/** Zoveel aansluitverzoeken per gebruiker per UTC-dag. */
export const MAX_VERZOEKEN_PER_GEBRUIKER_PER_DAG = 3;
export { ROLLEN_VIA_VERZOEK };

export type UitnodigingStatus = "open" | "verlopen" | "ingetrokken" | "geaccepteerd";

export interface Uitnodiging {
  id: string;
  agencyId: string;
  email: string;
  rol: Role;
  klanten: string[];
  uitgenodigdDoor: string | null;
  aangemaaktOp: string;
  verlooptOp: string;
  ingetrokkenOp: string | null;
  geaccepteerdOp: string | null;
}

export interface Aansluitverzoek {
  id: string;
  agencyId: string;
  userId: string;
  email: string;
  aangevraagdOp: string;
  besluit: null | "goedgekeurd" | "afgewezen" | "ingetrokken";
}

export type Via = "uitnodiging" | "aansluitverzoek";

/** De lees- en schrijfacties. In productie maakLidDb (service-rol), in de test een nep. */
export interface LidDb {
  /** Staan de tabellen van migratie 139 er? Zonder: het oude pad. */
  beschikbaar(): Promise<boolean>;
  uitnodigingOpHash(hash: string): Promise<Uitnodiging | null>;
  uitnodigingOpId(id: string): Promise<Uitnodiging | null>;
  /** Niet ingetrokken en niet geaccepteerd (verlopen of niet: de aanroeper toetst de tijd). */
  onbeslisteUitnodigingenVoor(email: string): Promise<Uitnodiging[]>;
  uitnodigingenVanBureau(agencyId: string): Promise<Uitnodiging[]>;
  uitnodigingenSinds(agencyId: string, iso: string): Promise<number>;
  /** "bestaat": een gelijktijdige open uitnodiging voor hetzelfde adres en bureau (unieke index, 23505). */
  maakUitnodiging(rij: Omit<Uitnodiging, "id" | "ingetrokkenOp" | "geaccepteerdOp"> & { tokenHash: string }): Promise<{ id: string } | "bestaat">;
  trekIn(id: string, door: string, nuIso: string): Promise<void>;
  /** Zet geaccepteerd_op ALLEEN als die nog leeg is en de uitnodiging niet is ingetrokken. True als dat lukte. */
  markeerGeaccepteerd(id: string, userId: string, nuIso: string): Promise<boolean>;
  /** Draait markeerGeaccepteerd terug (alleen de eigen markering), als het lidmaatschap daarna mislukte. */
  herstelAcceptatie(id: string, userId: string): Promise<void>;
  /** Mag deze gebruiker in dit bureau (nog) gebruikers beheren: platformbeheerder, of rol admin IN dat bureau? */
  beheertBureau(userId: string, agencyId: string): Promise<boolean>;
  /** Slug en licentie van een bureau, voor de daggrens van een zelf aangemeld bureau. */
  bureauLicentie(agencyId: string): Promise<{ slug: string | null; licentie: string | null }>;
  /** Het e-mailadres van een gebruiker (wie uitnodigde, op het acceptatiescherm), of null. */
  emailVan(userId: string): Promise<string | null>;
  lidVan(userId: string): Promise<string[]>;
  voegLidToe(rij: { userId: string; agencyId: string; rol: Role; door: string | null; via: Via }): Promise<void>;
  globaleRol(userId: string): Promise<string | null>;
  /** Zet user_roles alleen als er nog geen rij is. */
  zetGlobaleRolAlsLeeg(userId: string, rol: Role): Promise<void>;
  /** Welke van deze klanten horen bij dit bureau (accounts.agency_id)? */
  klantenVanBureau(agencyId: string, kandidaten: readonly string[]): Promise<string[]>;
  voegKlantenToe(userId: string, klanten: readonly string[]): Promise<void>;
  bureauNaam(agencyId: string): Promise<string | null>;
  /**
   * De bureaus met een beheerder (rol admin in dat bureau) wiens BEVESTIGDE adres precies dit domein heeft,
   * zonder platformbeheerders.
   */
  bureausMetBeheerderOpDomein(domein: string): Promise<{ id: string; name: string }[]>;
  openVerzoekVan(userId: string): Promise<Aansluitverzoek | null>;
  afgewezenBureausVoor(userId: string): Promise<string[]>;
  verzoekenSinds(userId: string, iso: string): Promise<number>;
  maakVerzoek(rij: { agencyId: string; userId: string; email: string; domein: string }): Promise<{ id: string }>;
  verzoekOpId(id: string): Promise<Aansluitverzoek | null>;
  openVerzoekenVanBureaus(agencyIds: readonly string[]): Promise<Aansluitverzoek[]>;
  /** Zet het besluit ALLEEN als er nog geen is. True als dat lukte. */
  besluitVerzoek(id: string, besluit: "goedgekeurd" | "afgewezen" | "ingetrokken", door: string, rol: Role | null, nuIso: string): Promise<boolean>;
}

// ── Kleine regels ───────────────────────────────────────────────────────────

/** Een nieuw token voor de link: 32 willekeurige bytes, base64url. */
export function nieuwToken(): string {
  return randomBytes(32).toString("base64url");
}

/** Wat er van een token in de database staat. */
export function hashToken(token: string): string {
  return createHash("sha256").update(token, "utf8").digest("hex");
}

/** Een token zoals het uit een link komt: alleen base64url, de lengte van nieuwToken. Anders null. */
export function leesToken(v: unknown): string | null {
  return typeof v === "string" && /^[A-Za-z0-9_-]{43}$/.test(v) ? v : null;
}

/**
 * De vorm van een adres die bureau_uitnodigingen.email (migratie 139) aanneemt. Hier dezelfde regel, zodat een adres
 * dat de database zou weigeren (zoals "a@b"@x.nl: een @ in het lokale deel) een 400 geeft en geen 500 (tweede controle).
 */
const EMAIL_VORM = /^[^@\s]+@[a-z0-9-]+(\.[a-z0-9-]+)+$/;

/** Een e-mailadres zoals het wordt opgeslagen en vergeleken, of null. */
export function normaliseerEmail(v: unknown): string | null {
  if (typeof v !== "string") return null;
  const e = v.trim().toLowerCase();
  if (e.length > 254 || !maildomein(e) || !EMAIL_VORM.test(e)) return null;
  return e;
}

/** Een zelf aangemeld bureau dat het platform nog niet vrijgaf (dezelfde regel als de AI-vrijgave). */
export function nietVrijgegeven(lic: { slug: string | null; licentie: string | null }): boolean {
  return isAanmeldBureau(lic.slug) && (lic.licentie ?? "basis") === "basis";
}

/**
 * Bestond dit account al toen de uitnodiging werd gemaakt? Onbekend (geen created_at) telt als bestaand: dicht.
 */
export function accountBestondAl(accountSinds: string | null | undefined, uitnodigingOp: string): boolean {
  const a = typeof accountSinds === "string" ? Date.parse(accountSinds) : NaN;
  const u = Date.parse(uitnodigingOp);
  if (!Number.isFinite(a) || !Number.isFinite(u)) return true;
  return a < u - ACCOUNT_KLOK_MARGE_MS;
}

export function statusVan(u: Pick<Uitnodiging, "verlooptOp" | "ingetrokkenOp" | "geaccepteerdOp">, nu: Date): UitnodigingStatus {
  if (u.geaccepteerdOp) return "geaccepteerd";
  if (u.ingetrokkenOp) return "ingetrokken";
  return Date.parse(u.verlooptOp) > nu.getTime() ? "open" : "verlopen";
}

export const LID_MELDINGEN = {
  ongeldig: "Deze uitnodiging is niet (meer) geldig. Vraag de beheerder van het bureau om een nieuwe.",
  verlopen: "Deze uitnodiging is verlopen. Vraag de beheerder van het bureau om een nieuwe.",
  ingetrokken: "Deze uitnodiging is ingetrokken.",
  gebruikt: "Deze uitnodiging is al gebruikt.",
  anderAdres: "Deze uitnodiging is voor een ander e-mailadres. Log in met het adres waarop je de uitnodiging kreeg.",
  nietBevestigd: "Bevestig eerst je e-mailadres met de link uit de mail.",
  nietVrijgegeven: "Dit bureau is nog niet door Ctrl PPC vrijgegeven en kan alleen nieuwe accounts uitnodigen. Ken je het bureau, vraag de beheerder dan om contact met ons op te nemen.",
  alLid: "Dit adres is al lid van dit bureau.",
  daggrensUitnodigingen: "Vandaag zijn er al veel uitnodigingen vanuit dit bureau verstuurd. Probeer het morgen opnieuw.",
  alUitgenodigd: "Er wordt al een uitnodiging voor dit adres gemaakt. Ververs de lijst.",
  uitnodigerWeg: "Wie je uitnodigde, beheert dit bureau niet meer. Vraag het bureau om een nieuwe uitnodiging.",
  daggrensVerzoeken: "Je hebt vandaag al een paar keer toegang gevraagd. Probeer het morgen opnieuw.",
  geenBureau: "Er is geen bureau om bij aan te sluiten.",
  rolVerzoek: "Kies een rol: een aansluitverzoek kan niet als meekijker of admin worden goedgekeurd. Meekijkers en admins nodig je uit.",
  verzoekWeg: "Dit verzoek is al afgehandeld.",
  klantenNodig: "Deze rol werkt per klant; wijs minimaal een klant toe.",
  adres: "Vul een geldig e-mailadres in.",
  rol: "Kies een geldige rol.",
} as const;

export type Fout = { status: 400 | 403 | 404 | 409 | 429; error: string };

// ── Uitnodigen ──────────────────────────────────────────────────────────────

/**
 * Een nieuwe uitnodiging. De route heeft al getoetst dat de beheerder dit bureau mag (magBureau), deze rol mag
 * toekennen en deze klanten in zijn scope heeft. Een openstaande uitnodiging voor hetzelfde adres en bureau
 * wordt ingetrokken (de nieuwe vervangt hem: één geldige link per adres per bureau).
 */
export async function maakUitnodiging(
  db: LidDb,
  invoer: { agencyId: string; email: unknown; rol: unknown; klanten: readonly string[]; door: string; bestaandeGebruikerId: string | null },
  nu: Date = new Date(),
): Promise<{ status: 200; id: string; token: string; verlooptOp: string } | Fout> {
  const email = normaliseerEmail(invoer.email);
  if (!email) return { status: 400, error: LID_MELDINGEN.adres };
  if (!isRole(invoer.rol)) return { status: 400, error: LID_MELDINGEN.rol };
  const rol = invoer.rol;
  const klanten = [...new Set(invoer.klanten.map((k) => k.trim()).filter(Boolean))];
  if (scopeFor(rol, []) !== ALL_CLIENTS && klanten.length === 0) return { status: 400, error: LID_MELDINGEN.klantenNodig };
  if (invoer.bestaandeGebruikerId && (await db.lidVan(invoer.bestaandeGebruikerId)).includes(invoer.agencyId)) {
    return { status: 409, error: LID_MELDINGEN.alLid };
  }
  const lic = await db.bureauLicentie(invoer.agencyId);
  const grens = nietVrijgegeven(lic) ? MAX_UITNODIGINGEN_AANMELDBUREAU_PER_DAG : MAX_UITNODIGINGEN_PER_BUREAU_PER_DAG;
  if ((await db.uitnodigingenSinds(invoer.agencyId, beginUtcDag(nu))) >= grens) {
    return { status: 429, error: LID_MELDINGEN.daggrensUitnodigingen };
  }
  const nuIso = nu.toISOString();
  for (const oud of await db.onbeslisteUitnodigingenVoor(email)) {
    if (oud.agencyId === invoer.agencyId) await db.trekIn(oud.id, invoer.door, nuIso);
  }
  const token = nieuwToken();
  const verlooptOp = new Date(nu.getTime() + UITNODIGING_GELDIG_DAGEN * 86_400_000).toISOString();
  const gemaakt = await db.maakUitnodiging({
    agencyId: invoer.agencyId, email, rol, klanten, uitgenodigdDoor: invoer.door,
    aangemaaktOp: nuIso, verlooptOp, tokenHash: hashToken(token),
  });
  // Twee beheerders die tegelijk hetzelfde adres uitnodigen: de tweede botst op de unieke index. Een 409, geen 500.
  if (gemaakt === "bestaat") return { status: 409, error: LID_MELDINGEN.alUitgenodigd };
  return { status: 200, id: gemaakt.id, token, verlooptOp };
}

/** Wie accepteert: de sessie, nooit iets uit de body. */
export interface Accepteerder {
  userId: string;
  email: string | null;
  emailBevestigd: boolean;
  /** created_at van het account (Supabase Auth). Ontbreekt hij, dan telt het account als bestaand. */
  accountSinds?: string | null;
}

/**
 * Mag dit account deze uitnodiging aannemen, los van adres en status? Nee bij een bureau dat het platform nog niet
 * vrijgaf en een account dat al bestond toen de uitnodiging werd gemaakt (zie de kop).
 */
async function vrijgaveBlokkeert(db: LidDb, u: Uitnodiging, accountSinds: string | null | undefined): Promise<boolean> {
  if (!accountBestondAl(accountSinds, u.aangemaaktOp)) return false;
  return nietVrijgegeven(await db.bureauLicentie(u.agencyId));
}

/**
 * Accepteert een uitnodiging, op het token uit de link of (vanuit de lijst van open uitnodigingen van de
 * ingelogde gebruiker) op het id. Beide eisen hetzelfde: een bevestigd adres gelijk aan dat van de uitnodiging.
 */
export async function accepteerUitnodiging(
  db: LidDb,
  wie: Accepteerder,
  sleutel: { token: unknown } | { id: unknown },
  nu: Date = new Date(),
): Promise<{ status: 200; agencyId: string; bureau: string | null; rol: Role; andereBureaus: boolean } | Fout> {
  if (!wie.emailBevestigd) return { status: 403, error: LID_MELDINGEN.nietBevestigd };
  let u: Uitnodiging | null = null;
  if ("token" in sleutel) {
    const token = leesToken(sleutel.token);
    if (token) u = await db.uitnodigingOpHash(hashToken(token));
  } else if (typeof sleutel.id === "string" && /^[0-9a-f-]{36}$/i.test(sleutel.id)) {
    u = await db.uitnodigingOpId(sleutel.id);
  }
  if (!u) return { status: 404, error: LID_MELDINGEN.ongeldig };
  const eigen = normaliseerEmail(wie.email);
  // Bij het id (uit de lijst) eerst het adres: anders zegt de status van andermans uitnodiging iets.
  if (!eigen || eigen !== u.email) {
    return "token" in sleutel ? { status: 403, error: LID_MELDINGEN.anderAdres } : { status: 404, error: LID_MELDINGEN.ongeldig };
  }
  const status = statusVan(u, nu);
  if (status === "geaccepteerd") return { status: 409, error: LID_MELDINGEN.gebruikt };
  if (status === "ingetrokken") return { status: 409, error: LID_MELDINGEN.ingetrokken };
  if (status === "verlopen") return { status: 409, error: LID_MELDINGEN.verlopen };
  if (await vrijgaveBlokkeert(db, u, wie.accountSinds)) return { status: 403, error: LID_MELDINGEN.nietVrijgegeven };

  // Wie uitnodigde, moet dat bureau nog beheren (review 10 december 2026): een uitnodiging van een beheerder die
  // intussen gedegradeerd of uit het bureau gehaald is, levert geen lid meer op. Zonder uitnodiger (account weg)
  // ook niet.
  if (!u.uitgenodigdDoor || !(await db.beheertBureau(u.uitgenodigdDoor, u.agencyId))) {
    return { status: 409, error: LID_MELDINGEN.uitnodigerWeg };
  }
  // EERST de voorwaardelijke markering, dan pas het lidmaatschap (review 10 december 2026): wie intrekt tussen het
  // lezen van de status hierboven en dit moment, wint. Lukt de markering niet (net ingetrokken of al gebruikt),
  // dan geen lid. Mislukt daarna het lidmaatschap zelf, dan gaat de markering terug, zodat de link bruikbaar blijft.
  if (!(await db.markeerGeaccepteerd(u.id, wie.userId, nu.toISOString()))) {
    return { status: 409, error: LID_MELDINGEN.ongeldig };
  }
  const eerder = await db.lidVan(wie.userId);
  try {
    await sluitAan(db, { userId: wie.userId, agencyId: u.agencyId, rol: u.rol, door: u.uitgenodigdDoor, via: "uitnodiging", klanten: u.klanten });
  } catch (e) {
    await db.herstelAcceptatie(u.id, wie.userId).catch(() => undefined);
    throw e;
  }
  return { status: 200, agencyId: u.agencyId, bureau: await db.bureauNaam(u.agencyId), rol: u.rol, andereBureaus: eerder.some((b) => b !== u.agencyId) };
}

/** Het lidmaatschap zelf: user_agencies met rol en herkomst, klanten van dat bureau, en user_roles als die leeg is. */
async function sluitAan(
  db: LidDb,
  rij: { userId: string; agencyId: string; rol: Role; door: string | null; via: Via; klanten: readonly string[] },
): Promise<void> {
  await db.voegLidToe({ userId: rij.userId, agencyId: rij.agencyId, rol: rij.rol, door: rij.door, via: rij.via });
  if (rij.klanten.length > 0) {
    // Alleen klanten die NU bij dit bureau horen: een klant die sinds de uitnodiging verhuisde, gaat niet mee.
    const vanBureau = await db.klantenVanBureau(rij.agencyId, rij.klanten);
    if (vanBureau.length > 0) await db.voegKlantenToe(rij.userId, vanBureau);
  }
  // user_roles blijft de rol van wie maar één bureau heeft (de database-functies en oudere code lezen hem);
  // een bestaande rol wordt nooit overschreven: de rol per bureau staat in user_agencies.rol.
  if ((await db.globaleRol(rij.userId)) === null) await db.zetGlobaleRolAlsLeeg(rij.userId, rij.rol);
}

/**
 * De open (geldige) uitnodigingen voor een bevestigd adres die dit account kan aannemen. Leeg zonder bevestiging.
 * Zonder de uitnodigingen die vrijgaveBlokkeert: die worden een bestaand account niet voorgelegd.
 */
export async function openUitnodigingenVoor(
  db: LidDb, wie: Pick<Accepteerder, "email" | "emailBevestigd" | "accountSinds">, nu: Date = new Date(),
): Promise<Uitnodiging[]> {
  const email = normaliseerEmail(wie.email);
  if (!wie.emailBevestigd || !email) return [];
  const uit: Uitnodiging[] = [];
  for (const u of await db.onbeslisteUitnodigingenVoor(email)) {
    if (statusVan(u, nu) === "open" && !(await vrijgaveBlokkeert(db, u, wie.accountSinds))) uit.push(u);
  }
  return uit;
}

/** Intrekken: alleen een uitnodiging van een bureau dat de beheerder mag (de route geeft die lijst mee). */
export async function trekUitnodigingIn(
  db: LidDb, id: unknown, beheerder: { id: string; magBureau: (agencyId: string) => boolean }, nu: Date = new Date(),
): Promise<{ status: 200 } | Fout> {
  // Geen uuid: dezelfde 404 als een onbekend id (anders gooit de database een 500).
  if (typeof id !== "string" || !/^[0-9a-f-]{36}$/i.test(id)) return { status: 404, error: LID_MELDINGEN.ongeldig };
  const u = await db.uitnodigingOpId(id);
  // Een uitnodiging van een ander bureau bestaat voor deze beheerder niet: dezelfde 404.
  if (!u || !beheerder.magBureau(u.agencyId)) return { status: 404, error: LID_MELDINGEN.ongeldig };
  if (statusVan(u, nu) === "geaccepteerd") return { status: 409, error: LID_MELDINGEN.gebruikt };
  if (!u.ingetrokkenOp) await db.trekIn(u.id, beheerder.id, nu.toISOString());
  return { status: 200 };
}

// ── Aansluitverzoek op e-maildomein ─────────────────────────────────────────

/**
 * Het bureau waarbij deze gebruiker op grond van zijn domein kan aankloppen, of null. Alleen een zakelijk
 * domein (geen gratis aanbieder), alleen bij EXACT één bureau met een beheerder op precies dat domein (twee of
 * meer: geen vraag, we kiezen niet), en niet een bureau dat hem al afwees. Zonder bevestigd adres nooit.
 */
export async function bureauVoorDomein(
  db: LidDb, wie: { userId: string; email: string | null; emailBevestigd: boolean },
): Promise<{ id: string; name: string } | null> {
  if (!wie.emailBevestigd) return null;
  const domein = bureaudomein(wie.email);
  if (!domein) return null;
  const [kandidaten, afgewezen, lid] = await Promise.all([
    db.bureausMetBeheerderOpDomein(domein), db.afgewezenBureausVoor(wie.userId), db.lidVan(wie.userId),
  ]);
  const over = kandidaten.filter((b) => !afgewezen.includes(b.id) && !lid.includes(b.id));
  return kandidaten.length === 1 && over.length === 1 ? over[0] : null;
}

/** "Hoor je bij <bureau>? Vraag toegang aan." Het bureau rekent de server zelf uit, nooit uit de body. */
export async function vraagAansluitingAan(
  db: LidDb, wie: { userId: string; email: string | null; emailBevestigd: boolean }, nu: Date = new Date(),
): Promise<{ status: 200; bureau: string } | Fout> {
  if (!wie.emailBevestigd) return { status: 403, error: LID_MELDINGEN.nietBevestigd };
  const open = await db.openVerzoekVan(wie.userId);
  if (open) return { status: 200, bureau: (await db.bureauNaam(open.agencyId)) ?? "" };
  const bureau = await bureauVoorDomein(db, wie);
  if (!bureau) return { status: 404, error: LID_MELDINGEN.geenBureau };
  if ((await db.verzoekenSinds(wie.userId, beginUtcDag(nu))) >= MAX_VERZOEKEN_PER_GEBRUIKER_PER_DAG) {
    return { status: 429, error: LID_MELDINGEN.daggrensVerzoeken };
  }
  await db.maakVerzoek({ agencyId: bureau.id, userId: wie.userId, email: normaliseerEmail(wie.email)!, domein: bureaudomein(wie.email)! });
  return { status: 200, bureau: bureau.name };
}

/**
 * Goedkeuren (met rol, en klanten bij een rol per klant) of afwijzen, door een beheerder van dat bureau. Pas na
 * goedkeuren is de aanvrager lid; tot dan ziet hij niets van het bureau (hij heeft geen lidmaatschap).
 */
export async function besluitAansluiting(
  db: LidDb,
  beheerder: { id: string; magBureau: (agencyId: string) => boolean },
  invoer: { id: unknown; besluit: unknown; rol?: unknown; klanten?: readonly string[] },
  nu: Date = new Date(),
): Promise<{ status: 200; besluit: "goedgekeurd" | "afgewezen" } | Fout> {
  if (typeof invoer.id !== "string") return { status: 400, error: LID_MELDINGEN.verzoekWeg };
  const v = await db.verzoekOpId(invoer.id);
  if (!v || !beheerder.magBureau(v.agencyId)) return { status: 404, error: LID_MELDINGEN.verzoekWeg };
  if (v.besluit !== null) return { status: 409, error: LID_MELDINGEN.verzoekWeg };
  const nuIso = nu.toISOString();
  if (invoer.besluit === "afwijzen") {
    if (!(await db.besluitVerzoek(v.id, "afgewezen", beheerder.id, null, nuIso))) return { status: 409, error: LID_MELDINGEN.verzoekWeg };
    return { status: 200, besluit: "afgewezen" };
  }
  if (invoer.besluit !== "goedkeuren") return { status: 400, error: LID_MELDINGEN.verzoekWeg };
  const rol = normalizeRole(invoer.rol);
  if (!rol || !ROLLEN_VIA_VERZOEK.includes(rol)) return { status: 400, error: LID_MELDINGEN.rolVerzoek };
  const gevraagd = [...new Set((invoer.klanten ?? []).map((k) => k.trim()).filter(Boolean))];
  // Alleen klanten van het bureau van het verzoek, en dat vóór het besluit: een rol per klant zonder een enkele klant
  // van dat bureau zou een lid opleveren dat niets ziet.
  const klanten = gevraagd.length > 0 ? await db.klantenVanBureau(v.agencyId, gevraagd) : [];
  if (scopeFor(rol, []) !== ALL_CLIENTS && klanten.length === 0) return { status: 400, error: LID_MELDINGEN.klantenNodig };
  // Eerst het besluit (voorwaardelijk), dan het lidmaatschap: twee beheerders die tegelijk klikken, geven één lid.
  if (!(await db.besluitVerzoek(v.id, "goedgekeurd", beheerder.id, rol, nuIso))) return { status: 409, error: LID_MELDINGEN.verzoekWeg };
  await sluitAan(db, { userId: v.userId, agencyId: v.agencyId, rol, door: beheerder.id, via: "aansluitverzoek", klanten });
  return { status: 200, besluit: "goedgekeurd" };
}

// ── De productie-LidDb ──────────────────────────────────────────────────────

function gooi(wat: string, error: { message: string } | null): void {
  if (error) throw new Error(`${wat}: ${error.message}`);
}

type UitnodigingRij = {
  id: string; agency_id: string; email: string; rol: string; klanten: string[] | null; uitgenodigd_door: string | null;
  aangemaakt_op: string; verloopt_op: string; ingetrokken_op: string | null; geaccepteerd_op: string | null;
};
const UITNODIGING_KOLOMMEN = "id, agency_id, email, rol, klanten, uitgenodigd_door, aangemaakt_op, verloopt_op, ingetrokken_op, geaccepteerd_op";

function naarUitnodiging(r: UitnodigingRij): Uitnodiging {
  return {
    id: String(r.id), agencyId: String(r.agency_id), email: String(r.email), rol: normalizeRole(r.rol) ?? "viewer",
    klanten: (r.klanten ?? []).map(String), uitgenodigdDoor: r.uitgenodigd_door ? String(r.uitgenodigd_door) : null,
    aangemaaktOp: String(r.aangemaakt_op), verlooptOp: String(r.verloopt_op),
    ingetrokkenOp: r.ingetrokken_op ? String(r.ingetrokken_op) : null, geaccepteerdOp: r.geaccepteerd_op ? String(r.geaccepteerd_op) : null,
  };
}

type VerzoekRij = { id: string; agency_id: string; user_id: string; email: string; aangevraagd_op: string; besluit: string | null };
const VERZOEK_KOLOMMEN = "id, agency_id, user_id, email, aangevraagd_op, besluit";
function naarVerzoek(r: VerzoekRij): Aansluitverzoek {
  const b = r.besluit;
  return {
    id: String(r.id), agencyId: String(r.agency_id), userId: String(r.user_id), email: String(r.email), aangevraagdOp: String(r.aangevraagd_op),
    besluit: b === "goedgekeurd" || b === "afgewezen" || b === "ingetrokken" ? b : null,
  };
}

/** De productie-LidDb op de service-rol. Elke fout gooit; de routes maken er een rustige 500 van. */
export function maakLidDb(admin: SupabaseClient): LidDb {
  return {
    async beschikbaar() {
      const [u, v] = await Promise.all([
        admin.from("bureau_uitnodigingen").select("id").limit(1),
        admin.from("bureau_aansluitverzoeken").select("id").limit(1),
      ]);
      if (ontbreektTabel(u.error) || ontbreektTabel(v.error)) return false;
      gooi("bureau_uitnodigingen lezen", u.error);
      gooi("bureau_aansluitverzoeken lezen", v.error);
      return true;
    },
    async uitnodigingOpHash(hash) {
      const { data, error } = await admin.from("bureau_uitnodigingen").select(UITNODIGING_KOLOMMEN).eq("token_hash", hash).maybeSingle();
      gooi("bureau_uitnodigingen lezen", error);
      return data ? naarUitnodiging(data as UitnodigingRij) : null;
    },
    async uitnodigingOpId(id) {
      const { data, error } = await admin.from("bureau_uitnodigingen").select(UITNODIGING_KOLOMMEN).eq("id", id).maybeSingle();
      gooi("bureau_uitnodigingen lezen", error);
      return data ? naarUitnodiging(data as UitnodigingRij) : null;
    },
    async onbeslisteUitnodigingenVoor(email) {
      const { data, error } = await admin.from("bureau_uitnodigingen").select(UITNODIGING_KOLOMMEN)
        .eq("email", email).is("ingetrokken_op", null).is("geaccepteerd_op", null).order("aangemaakt_op", { ascending: true }).order("id");
      gooi("bureau_uitnodigingen lezen", error);
      return ((data ?? []) as UitnodigingRij[]).map(naarUitnodiging);
    },
    async uitnodigingenVanBureau(agencyId) {
      const { data, error } = await admin.from("bureau_uitnodigingen").select(UITNODIGING_KOLOMMEN)
        .eq("agency_id", agencyId).order("aangemaakt_op", { ascending: false }).order("id").limit(200);
      gooi("bureau_uitnodigingen lezen", error);
      return ((data ?? []) as UitnodigingRij[]).map(naarUitnodiging);
    },
    async uitnodigingenSinds(agencyId, iso) {
      const { count, error } = await admin.from("bureau_uitnodigingen").select("id", { count: "exact", head: true })
        .eq("agency_id", agencyId).gte("aangemaakt_op", iso);
      gooi("bureau_uitnodigingen tellen", error);
      return count ?? 0;
    },
    async maakUitnodiging(rij) {
      const { data, error } = await admin.from("bureau_uitnodigingen").insert({
        agency_id: rij.agencyId, email: rij.email, rol: rij.rol, klanten: rij.klanten, uitgenodigd_door: rij.uitgenodigdDoor,
        aangemaakt_op: rij.aangemaaktOp, verloopt_op: rij.verlooptOp, token_hash: rij.tokenHash,
      }).select("id").single();
      if (error && (error as { code?: string }).code === "23505") return "bestaat";
      gooi("bureau_uitnodigingen schrijven", error);
      return { id: String((data as { id: unknown }).id) };
    },
    async trekIn(id, door, nuIso) {
      const { error } = await admin.from("bureau_uitnodigingen").update({ ingetrokken_op: nuIso, ingetrokken_door: door })
        .eq("id", id).is("ingetrokken_op", null).is("geaccepteerd_op", null);
      gooi("bureau_uitnodigingen intrekken", error);
    },
    async markeerGeaccepteerd(id, userId, nuIso) {
      const { data, error } = await admin.from("bureau_uitnodigingen").update({ geaccepteerd_op: nuIso, geaccepteerd_door: userId })
        .eq("id", id).is("geaccepteerd_op", null).is("ingetrokken_op", null).select("id");
      gooi("bureau_uitnodigingen accepteren", error);
      return (data ?? []).length === 1;
    },
    async herstelAcceptatie(id, userId) {
      const { error } = await admin.from("bureau_uitnodigingen").update({ geaccepteerd_op: null, geaccepteerd_door: null })
        .eq("id", id).eq("geaccepteerd_door", userId);
      gooi("bureau_uitnodigingen herstellen", error);
    },
    async beheertBureau(userId, agencyId) {
      const [platform, lid, rol] = await Promise.all([
        admin.from("platform_beheerders").select("user_id").eq("user_id", userId).maybeSingle(),
        admin.from("user_agencies").select("*").eq("user_id", userId).eq("agency_id", agencyId).maybeSingle(),
        admin.from("user_roles").select("role").eq("user_id", userId).maybeSingle(),
      ]);
      gooi("platform_beheerders lezen", platform.error);
      gooi("user_agencies lezen", lid.error);
      gooi("user_roles lezen", rol.error);
      if (platform.data) return true;
      if (!lid.data) return false;
      const perBureau = normalizeRole((lid.data as { rol?: unknown }).rol);
      return can(perBureau ?? normalizeRole((rol.data as { role?: unknown } | null)?.role), "user:manage");
    },
    async bureauLicentie(agencyId) {
      const { data, error } = await admin.from("agencies").select("slug, licentie").eq("id", agencyId).maybeSingle();
      gooi("agencies lezen", error);
      const r = (data ?? {}) as { slug?: unknown; licentie?: unknown };
      return { slug: typeof r.slug === "string" ? r.slug : null, licentie: typeof r.licentie === "string" ? r.licentie : null };
    },
    async emailVan(userId) {
      const { data, error } = await admin.auth.admin.getUserById(userId);
      if (error) return null; // alleen voor het scherm: een onleesbare uitnodiger is "onbekend", geen fout
      return data.user?.email ?? null;
    },
    async lidVan(userId) {
      const { data, error } = await admin.from("user_agencies").select("agency_id").eq("user_id", userId);
      gooi("user_agencies lezen", error);
      return (data ?? []).map((r) => String((r as { agency_id: unknown }).agency_id));
    },
    async voegLidToe(rij) {
      // ignoreDuplicates: een bestaand lidmaatschap (met zijn rol en herkomst) blijft zoals het is.
      const { error } = await admin.from("user_agencies").upsert(
        { user_id: rij.userId, agency_id: rij.agencyId, rol: rij.rol, uitgenodigd_door: rij.door, via: rij.via },
        { onConflict: "user_id,agency_id", ignoreDuplicates: true },
      );
      gooi("user_agencies schrijven", error);
    },
    async globaleRol(userId) {
      const { data, error } = await admin.from("user_roles").select("role").eq("user_id", userId).maybeSingle();
      gooi("user_roles lezen", error);
      return data ? String((data as { role: unknown }).role) : null;
    },
    async zetGlobaleRolAlsLeeg(userId, rol) {
      const { error } = await admin.from("user_roles").insert({ user_id: userId, role: rol });
      if (error && error.code === "23505") return; // net door een gelijktijdige aanroep gezet: die blijft
      gooi("user_roles schrijven", error);
    },
    async klantenVanBureau(agencyId, kandidaten) {
      if (kandidaten.length === 0) return [];
      const { data, error } = await admin.from("accounts").select("client_id").eq("agency_id", agencyId).in("client_id", [...kandidaten]);
      gooi("accounts lezen", error);
      return [...new Set((data ?? []).map((r) => String((r as { client_id: unknown }).client_id)))];
    },
    async voegKlantenToe(userId, klanten) {
      const { error } = await admin.from("user_clients").upsert(
        klanten.map((client_id) => ({ user_id: userId, client_id })),
        { onConflict: "user_id,client_id", ignoreDuplicates: true },
      );
      gooi("user_clients schrijven", error);
    },
    async bureauNaam(agencyId) {
      const { data, error } = await admin.from("agencies").select("name").eq("id", agencyId).maybeSingle();
      gooi("agencies lezen", error);
      return data ? String((data as { name: unknown }).name) : null;
    },
    async bureausMetBeheerderOpDomein(domein) {
      // Eén aanroep naar de database (migratie 139, app_bureaus_op_beheerdersdomein, alleen de service-rol): de
      // bureaus met een beheerder (rol admin in dat bureau, geen platformbeheerder) wiens BEVESTIGDE adres precies
      // dit domein heeft. Review 10 december 2026: de eerste versie las alle lidmaatschappen en tot 2000 accounts
      // één voor één, bij elke aanroep opnieuw, en kapte daarboven stil af (dan kon "precies één bureau" onterecht
      // waar zijn). Nu rekent de database het uit, zonder grens en zonder één adres naar de app te sturen.
      const { data, error } = await admin.rpc("app_bureaus_op_beheerdersdomein", { p_domein: domein });
      gooi("app_bureaus_op_beheerdersdomein", error);
      return ((data ?? []) as Array<{ id: unknown; name: unknown }>).map((b) => ({ id: String(b.id), name: String(b.name) }));
    },
    async openVerzoekVan(userId) {
      const { data, error } = await admin.from("bureau_aansluitverzoeken").select(VERZOEK_KOLOMMEN)
        .eq("user_id", userId).is("besluit", null).order("aangevraagd_op", { ascending: false }).order("id").limit(1);
      gooi("bureau_aansluitverzoeken lezen", error);
      const r = (data ?? [])[0] as VerzoekRij | undefined;
      return r ? naarVerzoek(r) : null;
    },
    async afgewezenBureausVoor(userId) {
      const { data, error } = await admin.from("bureau_aansluitverzoeken").select("agency_id").eq("user_id", userId).eq("besluit", "afgewezen");
      gooi("bureau_aansluitverzoeken lezen", error);
      return (data ?? []).map((r) => String((r as { agency_id: unknown }).agency_id));
    },
    async verzoekenSinds(userId, iso) {
      const { count, error } = await admin.from("bureau_aansluitverzoeken").select("id", { count: "exact", head: true })
        .eq("user_id", userId).gte("aangevraagd_op", iso);
      gooi("bureau_aansluitverzoeken tellen", error);
      return count ?? 0;
    },
    async maakVerzoek(rij) {
      const { data, error } = await admin.from("bureau_aansluitverzoeken")
        .insert({ agency_id: rij.agencyId, user_id: rij.userId, email: rij.email, domein: rij.domein }).select("id").single();
      gooi("bureau_aansluitverzoeken schrijven", error);
      return { id: String((data as { id: unknown }).id) };
    },
    async verzoekOpId(id) {
      if (!/^[0-9a-f-]{36}$/i.test(id)) return null;
      const { data, error } = await admin.from("bureau_aansluitverzoeken").select(VERZOEK_KOLOMMEN).eq("id", id).maybeSingle();
      gooi("bureau_aansluitverzoeken lezen", error);
      return data ? naarVerzoek(data as VerzoekRij) : null;
    },
    async openVerzoekenVanBureaus(agencyIds) {
      if (agencyIds.length === 0) return [];
      const { data, error } = await admin.from("bureau_aansluitverzoeken").select(VERZOEK_KOLOMMEN)
        .in("agency_id", [...agencyIds]).is("besluit", null).order("aangevraagd_op", { ascending: true }).order("id").limit(200);
      gooi("bureau_aansluitverzoeken lezen", error);
      return ((data ?? []) as VerzoekRij[]).map(naarVerzoek);
    },
    async besluitVerzoek(id, besluit, door, rol, nuIso) {
      const { data, error } = await admin.from("bureau_aansluitverzoeken")
        .update({ besluit, besloten_door: door, besloten_op: nuIso, rol })
        .eq("id", id).is("besluit", null).select("id");
      gooi("bureau_aansluitverzoeken besluiten", error);
      return (data ?? []).length === 1;
    },
  };
}
