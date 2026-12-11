// =====================================================================
// De bureaugrens voor beheeracties: welk bureau en welke gebruiker een beheerder mag aanraken.
//
// WAAROM DIT BESTAAT
//
// Alles onder /api/admin draait met de service-rol, dus RLS houdt daar niets tegen. De enige toets
// was requireCapability("user:manage"), en dat recht heeft de admin van ELK bureau. Daardoor kon een
// bureau-admin platformbreed handelen: zichzelf aan een ander bureau koppelen, gebruikers van andere
// bureaus degraderen of deactiveren, alle e-mailadressen van het platform lezen en whitelabel voor
// elk bureau zetten (Supabase-veiligheidsonderzoek 5 december 2026, punt A2). Vandaag zijn de enige
// gebruikers platformbeheerder, dus het merkte niemand; het eerste externe bureau met een eigen
// admin zou het wel merken.
//
// Klanttoegang (lib/auth/klanttoegang.ts) toetst een KLANT tegen de scope. Hier gaat het om een
// BUREAU en om een andere GEBRUIKER, en die staan niet in de scope: die moeten apart.
//
// DE REGELS
//
//   magBureau               platformbeheerder, of lid van dat bureau.
//   doelInEigenBureau       ZIEN: platformbeheerder; of zichzelf; of de ander deelt een bureau
//                           met je EN is zelf geen platformbeheerder. Een platformbeheerder is van
//                           het platform, niet van het bureau waar hij toevallig aan hangt.
//   gebruikerInEigenBureau  HANDELEN: als hierboven, maar ELK bureau van de ander moet een eigen
//                           bureau zijn. Een wijziging werkt op de hele gebruiker: setAgency
//                           vervangt al zijn bureaus, replaceClients al zijn klanten, en een
//                           deactivering geldt overal. Eén gedeeld bureau was dus genoeg om iemand
//                           uit een ander bureau te halen of daar buiten te sluiten (review A2).
//                           Een gebruiker zonder bureau valt buiten elk bureau, dus alleen het
//                           platform raakt hem aan.
//   vereisPlatform          het recht EN platform_beheerders (migratie 057). Voor schermen die
//                           over alle bureaus gaan: whitelabel, AI-kosten, adoptie, segmentatie,
//                           benchmarkdekking.
//
// lib/auth/__bureaugrens_routes_test.ts eist dat elke handler onder app/api/admin een van deze
// hulpjes (of een klanttoets) aanroept.
// =====================================================================

import type { SupabaseClient, User } from "@supabase/supabase-js";
import { can, type Capability, type Role } from "./roles";
import { requireCapability, type AuthUser } from "./server";

/** Wat de grens van de handelende gebruiker nodig heeft; uit getAuthUser (via bepaalScope). */
export type Beheerder = Pick<AuthUser, "id" | "isPlatform" | "agencyIds">;

/** De service-rol in de routes; in de test een nep met alleen from/select/eq/maybeSingle. */
export type GrensDb = SupabaseClient;

const weigerPlatform = () =>
  Response.json({ error: "Alleen voor platformbeheerders" }, { status: 403 });

/** Mag deze beheerder iets doen voor dit bureau? Een leeg of ontbrekend id is nooit van jou. */
export function magBureau(user: Beheerder, agencyId: string | null | undefined): boolean {
  if (user.isPlatform) return true;
  const id = agencyId?.trim();
  return Boolean(id) && user.agencyIds.includes(id!);
}

/**
 * Zou een uitnodiging een gebruiker zonder bureau opleveren? Zonder gekozen bureau koppelt de route
 * de nieuwe gebruiker aan de bureaus van de uitnodiger (ensureAgencyLink); heeft die er geen (een
 * platformbeheerder zonder eigen bureau), dan hangt de nieuwe gebruiker nergens aan. Hij ziet dan
 * geen enkele klant in zijn lijst (klantenlijstVoor), terwijl de middleware hem zijn user_clients wel
 * laat openen: lijst en toegang lopen uit elkaar. Zo'n uitnodiging weigert de route dus (400).
 */
export function uitnodigingZonderBureau(user: Beheerder, agencyId: string | null | undefined): boolean {
  return !agencyId?.trim() && user.agencyIds.length === 0;
}

/**
 * De bureaus uit een lijst die deze beheerder mag zien. Voor de bureaukiezer: filteren in plaats
 * van weigeren, anders valt de kiezer leeg voor iedereen die geen platformbeheerder is.
 */
export function eigenBureaus<T extends { id: unknown }>(user: Beheerder, bureaus: readonly T[]): T[] {
  return bureaus.filter((b) => magBureau(user, String(b.id)));
}

/** De gegevens van een andere gebruiker die de grens nodig heeft. */
export type Doelgebruiker = { isPlatform: boolean; agencyIds: readonly string[] };

/** De pure beslissing achter gebruikerInEigenBureau, ook voor een lijst (GET van de gebruikers). */
export function doelInEigenBureau(user: Beheerder, doelId: string, doel: Doelgebruiker): boolean {
  if (user.isPlatform) return true;
  if (doelId === user.id) return true;
  if (doel.isPlatform) return false;
  return doel.agencyIds.some((a) => user.agencyIds.includes(a));
}

/**
 * De beslissing achter gebruikerInEigenBureau: de ander valt helemaal binnen jouw bureaus. Strenger
 * dan doelInEigenBureau, omdat handelen de hele gebruiker raakt en niet alleen het gedeelde bureau.
 */
export function doelBinnenEigenBureaus(user: Beheerder, doelId: string, doel: Doelgebruiker): boolean {
  if (user.isPlatform) return true;
  if (doelId === user.id) return true;
  if (doel.isPlatform) return false;
  return doel.agencyIds.length > 0 && doel.agencyIds.every((a) => user.agencyIds.includes(a));
}

/**
 * Als doelBinnenEigenBureaus, maar ZONDER de uitzondering voor jezelf. Voor een rolwijziging (PATCH van
 * /api/admin/users): wie lid is van meer bureaus, kon zichzelf met zijn eigen bureau actief een andere rol geven
 * en die rol landde dan ook in zijn andere bureaus (review 10 december 2026, B1: admin in A, meekijker in B, en
 * zichzelf admin maken in B). Ook voor jezelf geldt dus: elk bureau van het doel moet een eigen bureau zijn.
 */
export function doelHeelBinnenEigenBureaus(user: Beheerder, doel: Doelgebruiker): boolean {
  if (user.isPlatform) return true;
  if (doel.isPlatform) return false;
  return doel.agencyIds.length > 0 && doel.agencyIds.every((a) => user.agencyIds.includes(a));
}

/**
 * De bureaus waar deze gebruiker gebruikers beheert: zijn lidmaatschappen met een rol die user:manage heeft (rol
 * IN dat bureau). Voor de meldingenbel en Beheer: een beheerder van twee bureaus ziet de aansluitverzoeken en
 * uitnodigingen van beide, niet alleen van het actieve (review 10 december 2026). De platformbeheerder: al zijn
 * bureaus (magBureau is voor hem toch altijd waar).
 */
export function beheerBureaus(user: Beheerder & { lidmaatschappen?: ReadonlyArray<{ agencyId: string; rol: Role | null }> }): string[] {
  if (user.isPlatform) return [...user.agencyIds];
  const eigen = (user.lidmaatschappen ?? []).filter((l) => can(l.rol, "user:manage")).map((l) => l.agencyId);
  return [...new Set(eigen)];
}

/**
 * De klanten die een wijziging TOEVOEGT. Alleen die hoeven in de scope van de beheerder te vallen:
 * weghalen mag altijd bij een gebruiker die hij mag beheren. Anders blokkeert een klant die naar een
 * ander bureau is verhuisd (user_clients heeft geen foreign key) elke wijziging aan die gebruiker,
 * ook het opruimen van die klant, want de pagina stuurt altijd de hele lijst mee.
 */
export function toegevoegdeKlanten(huidig: readonly string[], gewenst: readonly string[]): string[] {
  const had = new Set(huidig.map((c) => c.trim()));
  return [...new Set(gewenst.map((c) => c.trim()).filter((c) => c && !had.has(c)))];
}

/**
 * Alle accounts uit auth.users, pagina voor pagina. Eén pagina van 200 was genoeg zolang het
 * platform klein is; daarboven miste een bureau-admin collega's in zijn lijst, en vond de controle
 * op een bestaand e-mailadres (POST) het account niet.
 */
export async function alleAuthGebruikers(db: GrensDb): Promise<{ users: User[]; error: string | null }> {
  const users: User[] = [];
  const perPage = 1000;
  for (let page = 1; page <= 100; page += 1) {
    const { data, error } = await db.auth.admin.listUsers({ page, perPage });
    if (error) return { users, error: error.message };
    users.push(...data.users);
    if (data.users.length < perPage) return { users, error: null };
  }
  // Meer dan 100.000 accounts: liever een fout dan een stil afgekapte lijst.
  return { users, error: "te veel gebruikers om op te sommen" };
}

/**
 * Welke accounts uit een platformbrede lijst (auth.users) deze gebruiker te zien krijgt:
 * doelInEigenBureau per account. Voor elke plek die listUsers leest en een lijst teruggeeft
 * (/api/admin/users, /api/team): de lijst is platformbreed en bevat namen en e-mailadressen, dus het
 * filter hoort in de route, niet in de UI.
 *
 * Een leesfout geeft een fout en geen lijst. De oude GET las platform_beheerders zonder de fout te
 * bekijken; een lege set liet dan de platformbeheerder uit het eigen bureau gewoon in de lijst staan
 * (review A2), terwijl leesDoelgebruiker een leesfout juist als weigering telt.
 */
export async function zichtbaarInLijst(
  db: GrensDb,
  user: Beheerder,
): Promise<{ toon: (doelId: string) => boolean; error: null } | { toon: null; error: string }> {
  if (user.isPlatform) return { toon: () => true, error: null };
  const [platform, leden] = await Promise.all([
    db.from("platform_beheerders").select("user_id"),
    db.from("user_agencies").select("user_id, agency_id"),
  ]);
  if (platform.error) return { toon: null, error: platform.error.message };
  if (leden.error) return { toon: null, error: leden.error.message };
  const platformIds = new Set(((platform.data ?? []) as Array<{ user_id: unknown }>).map((r) => String(r.user_id)));
  const bureausVan = new Map<string, string[]>();
  for (const r of (leden.data ?? []) as Array<{ user_id: unknown; agency_id: unknown }>) {
    const k = String(r.user_id);
    bureausVan.set(k, [...(bureausVan.get(k) ?? []), String(r.agency_id)]);
  }
  return {
    toon: (doelId) => doelInEigenBureau(user, doelId, { isPlatform: platformIds.has(doelId), agencyIds: bureausVan.get(doelId) ?? [] }),
    error: null,
  };
}

/** Platformvlag en bureaus van een gebruiker, gelezen met de service-rol. */
export async function leesDoelgebruiker(db: GrensDb, userId: string): Promise<Doelgebruiker> {
  const [platform, bureaus] = await Promise.all([
    db.from("platform_beheerders").select("user_id").eq("user_id", userId).maybeSingle(),
    db.from("user_agencies").select("agency_id").eq("user_id", userId),
  ]);
  return {
    // Een leesfout telt als platformbeheerder: dan weigert de grens voor een bureau-admin, en dat
    // is de veilige kant. Liever een onterechte 403 dan een onterechte doorgang.
    isPlatform: Boolean(platform.data) || Boolean(platform.error),
    agencyIds: ((bureaus.data ?? []) as Array<{ agency_id: unknown }>).map((r) => String(r.agency_id)),
  };
}

/** Mag deze beheerder deze gebruiker aanraken (rol, klanten, bureau, deactiveren)? Zie de kop. */
export async function gebruikerInEigenBureau(db: GrensDb, user: Beheerder, userId: string): Promise<boolean> {
  if (user.isPlatform) return true;
  if (userId === user.id) return true;
  return doelBinnenEigenBureaus(user, userId, await leesDoelgebruiker(db, userId));
}

/**
 * Het recht EN platformbeheerder, of een 401/403-Response. Altijd afgedwongen, ook als
 * O1_AUTH_ENFORCED uit staat: zelfde keuze als de rest van /api/admin (requireCapability).
 */
export async function vereisPlatform(capability: Capability = "user:manage"): Promise<AuthUser | Response> {
  const user = await requireCapability(capability);
  if (user instanceof Response) return user;
  return user.isPlatform ? user : weigerPlatform();
}

/**
 * De bureaus waar na een wijziging geen andere admin meer in zit. De oude telling was platform-
 * breed ("is er nog ergens een admin"): een bureau kon zo zijn laatste admin verliezen zolang een
 * ander bureau er nog een had, en dan beheert niemand van dat bureau zijn eigen gebruikers meer.
 *
 * @param verloren   de bureaus waar deze gebruiker na de wijziging geen admin meer is
 * @param leden      user_agencies-rijen van (minstens) die bureaus
 * @param admins     de gebruikers met rol admin
 */
/**
 * De bureaus waar iemand admin is: de rol per lidmaatschap (user_agencies.rol, migratie 139), leeg = de rol uit
 * user_roles. Voor de laatste-admin-toets bij deactiveren (tweede controle, 10 december 2026: die keek alleen naar
 * user_roles en sloeg iemand over die in user_roles meekijker is maar in een bureau admin).
 */
export function bureausWaarAdmin(leden: ReadonlyArray<{ agency_id: unknown; rol?: unknown }>, globaleRol: unknown): string[] {
  return leden
    .filter((r) => (typeof r.rol === "string" && r.rol !== "" ? r.rol : globaleRol) === "admin")
    .map((r) => String(r.agency_id));
}

export function bureausZonderAndereAdmin(
  userId: string,
  verloren: readonly string[],
  leden: ReadonlyArray<{ user_id: unknown; agency_id: unknown; rol?: unknown }>,
  admins: ReadonlySet<string>,
): string[] {
  // Met migratie 139 telt de rol IN dat bureau (user_agencies.rol); leeg = de rol uit user_roles (admins).
  const isAdminIn = (r: { user_id: unknown; rol?: unknown }) =>
    typeof r.rol === "string" && r.rol !== "" ? r.rol === "admin" : admins.has(String(r.user_id));
  return verloren.filter((bureau) =>
    !leden.some((r) => String(r.agency_id) === bureau && String(r.user_id) !== userId && isAdminIn(r)),
  );
}
