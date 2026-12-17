// =====================================================================
// W1.2 (O1, 5e): server-side gebruikersbeheer. Alle handlers staan ALTIJD achter
// requireCapability("user:manage"), onafhankelijk van de O1_AUTH_ENFORCED-flag: gebruikersbeheer
// zonder auth is per definitie onveilig, dus deze route werkt pas zodra er ingelogde
// admins bestaan (seed via scripts/seed-first-admin.mjs). LIVE-ONGETEST: de invite-mail,
// ban en de admin-API vergen de echte Supabase-omgeving, en de reset-redirect moet in de
// Supabase-config als toegestane URL staan.
// =====================================================================

//
// BUREAUGRENS (punt A2 van het Supabase-veiligheidsonderzoek, 5 december 2026). user:manage heeft de
// admin van ELK bureau, en deze route schrijft met de service-rol. Zonder eigen grens kon een
// bureau-admin de gebruikers van het hele platform zien, aan zijn bureau trekken, degraderen en
// deactiveren. Nu, voor wie geen platformbeheerder is (lib/auth/bureaugrens.ts):
//   GET     alleen gebruikers die een bureau met hem delen (geen platformbeheerders);
//   POST    alleen in een eigen bureau, alleen klanten uit zijn scope; een bestaand account alleen
//           als het helemaal binnen zijn bureaus valt, en dat VOOR de uitnodiging getoetst;
//   PATCH   alleen een gebruiker die helemaal binnen zijn bureaus valt, ook als hij het zelf is (B1, review
//           10 december 2026); de rol alleen in het rolbureau; toegevoegde klanten uit zijn scope, en weghalen
//           alleen binnen zijn scope; nooit een lidmaatschap van een ander bureau weg (B2);
//   DELETE  alleen een gebruiker die helemaal binnen zijn bureaus valt.
// "Helemaal binnen" en niet "deelt een bureau": een wijziging raakt de hele gebruiker (al zijn
// bureaus, al zijn klanten, de ban geldt overal), zie gebruikerInEigenBureau.
// De platformbeheerder merkt hier niets van. De laatste-admin-telling kreeg er een tweede slot bij,
// per bureau, alleen voor wie geen platformbeheerder is (zie laatsteAdminFout).

import { requireCapability, type AuthUser } from "@/lib/auth/server";
import { getSupabaseAdmin } from "@/lib/supabase-admin";
import { ALL_CLIENTS, canAccessClient, isRole, normalizeRole, ROLES, scopeFor } from "@/lib/auth/roles";
import {
  alleAuthGebruikers, bureausWaarAdmin, bureausZonderAndereAdmin, doelBinnenEigenBureaus, doelHeelBinnenEigenBureaus, gebruikerInEigenBureau,
  leesDoelgebruiker, magBureau, toegevoegdeKlanten, uitnodigingZonderBureau, zichtbaarInLijst,
} from "@/lib/auth/bureaugrens";
import { maakLidDb, maakUitnodiging } from "@/lib/tenancy/lidmaatschap";
import { planRolwijziging } from "@/lib/auth/rolwijziging";
import { rustigFoutAntwoord } from "@/lib/google-db/rustige-fout-server";

type Admin = NonNullable<ReturnType<typeof getSupabaseAdmin>>;

function weiger(): Response {
  return Response.json({ error: "Onvoldoende rechten" }, { status: 403 });
}

function adminUnavailable(): Response {
  return Response.json({ error: "SUPABASE_SERVICE_ROLE_KEY ontbreekt server-side" }, { status: 500 });
}

// De laatste-admin-telling. Twee sloten:
//   1. platformbreed, zoals voorheen: er blijft altijd ergens een admin over;
//   2. per bureau, als de handelende beheerder GEEN platformbeheerder is: in elk bureau dat deze
//      gebruiker als admin verlaat, blijft een andere admin over. Anders kan een bureau-admin zijn
//      eigen bureau onbeheerbaar maken (alleen het platform kan er dan nog gebruikers beheren).
// Een platformbeheerder mag een bureau wel zonder eigen admin laten: hij beheert het zelf, en zo
// verandert er voor de huidige gebruikers (allemaal platformbeheerder, elk de enige admin van
// zijn bureau) niets aan wat ze vandaag kunnen.
//
// Met migratie 139 telt per bureau de rol IN dat bureau (user_agencies.rol, leeg = user_roles).
//
// @param verloren   de bureaus waar deze gebruiker na de wijziging geen admin meer is ("alle": al zijn bureaus)
// @param globaalWeg verliest hij de rol admin in user_roles (het platformbrede slot)?
// Geeft de foutmelding terug, of null als het mag.
async function laatsteAdminFout(
  admin: Admin,
  auth: AuthUser,
  userId: string,
  verloren: readonly string[] | "alle",
  globaalWeg: boolean,
  wat: string,
): Promise<string | null> {
  const { data: adminRijen } = await admin.from("user_roles").select("user_id").eq("role", "admin");
  const admins = new Set((adminRijen ?? []).map((r) => String(r.user_id)));
  if (globaalWeg && [...admins].every((id) => id === userId)) {
    return `De laatste admin kan niet ${wat} worden`;
  }
  if (auth.isPlatform) return null;
  const { data: eigen } = await admin.from("user_agencies").select("agency_id").eq("user_id", userId);
  const huidige = (eigen ?? []).map((r) => String(r.agency_id));
  const weg = verloren === "alle" ? huidige : huidige.filter((b) => verloren.includes(b));
  if (weg.length === 0) return null;
  // "*": met 139 komt de rol per bureau mee; zonder bestaat de kolom niet.
  const { data: leden } = await admin.from("user_agencies").select("*").in("agency_id", weg);
  return bureausZonderAndereAdmin(userId, weg, (leden ?? []) as Array<{ user_id: unknown; agency_id: unknown; rol?: unknown }>, admins).length > 0
    ? `De laatste admin van een bureau kan niet ${wat} worden`
    : null;
}

export async function GET() {
  const auth = await requireCapability("user:manage");
  if (auth instanceof Response) return auth;
  const admin = getSupabaseAdmin();
  if (!admin) return adminUnavailable();

  const { users: alle, error } = await alleAuthGebruikers(admin);
  if (error) return rustigFoutAntwoord("api/admin/users (auth-gebruikers)", error, 500, { isPlatform: auth.isPlatform });

  const [{ data: roleRows }, { data: clientRows }, { data: agencyRows }] = await Promise.all([
    admin.from("user_roles").select("user_id, role"),
    admin.from("user_clients").select("user_id, client_id"),
    // "*": met migratie 139 komt de rol per bureau mee (rol), zonder 139 bestaat die kolom niet.
    admin.from("user_agencies").select("*"),
  ]);
  const roleByUser = new Map((roleRows ?? []).map((row) => [String(row.user_id), String(row.role)]));
  const clientsByUser = new Map<string, string[]>();
  for (const row of clientRows ?? []) {
    const key = String(row.user_id);
    clientsByUser.set(key, [...(clientsByUser.get(key) ?? []), String(row.client_id)]);
  }
  const agenciesByUser = new Map<string, string[]>();
  // De rol per lidmaatschap (migratie 139): gebruiker -> bureau -> rol. Leeg of zonder 139: die uit user_roles.
  const rolPerBureau = new Map<string, Map<string, string>>();
  for (const row of (agencyRows ?? []) as Array<{ user_id: unknown; agency_id: unknown; rol?: unknown }>) {
    const key = String(row.user_id);
    agenciesByUser.set(key, [...(agenciesByUser.get(key) ?? []), String(row.agency_id)]);
    if (row.rol) rolPerBureau.set(key, (rolPerBureau.get(key) ?? new Map()).set(String(row.agency_id), String(row.rol)));
  }

  // Voor wie geen platformbeheerder is: alleen de gebruikers uit zijn eigen bureaus. De lijst van
  // auth.users is platformbreed en bevat e-mailadressen; filteren gebeurt dus hier, niet in de UI.
  // Een leesfout geeft een 500, geen ongefilterde lijst (zichtbaarInLijst).
  const filter = await zichtbaarInLijst(admin, auth);
  if (filter.error !== null) return rustigFoutAntwoord("api/admin/users", filter.error, 500, { isPlatform: auth.isPlatform });
  const zichtbaar = alle.filter((user) => filter.toon(user.id));

  const users = zichtbaar.map((user) => {
    // Alleen wat binnen de eigen bureaus valt (review 10 december 2026): van een collega die ook lid is van een
    // ander bureau, gaan de klanten en het bureau-id van dat andere bureau niet naar deze beheerder.
    const bureaus = (agenciesByUser.get(user.id) ?? []).filter((a) => magBureau(auth, a));
    const clients = (clientsByUser.get(user.id) ?? []).filter((c) => auth.isPlatform || canAccessClient(auth.scope, c));
    // De rol die het scherm toont en wijzigt, geldt in rolBureau: het actieve bureau van de beheerder als de
    // gebruiker daar lid is, anders zijn eerste zichtbare bureau. De PATCH krijgt hetzelfde bureau mee.
    const rolBureau = bureaus.includes(auth.agencyIds[0] ?? "") ? auth.agencyIds[0] : (bureaus[0] ?? null);
    const role = normalizeRole((rolBureau ? rolPerBureau.get(user.id)?.get(rolBureau) : undefined) ?? roleByUser.get(user.id));
    return {
      id: user.id,
      email: user.email ?? null,
      role,
      rolBureau,
      clients,
      // Zodat de UI "alle beurzen" niet als een lege lijst toont: bij deze rollen zegt de
      // toewijzing niets, de rol dekt per definitie alles.
      seesAllClients: scopeFor(role, []) === ALL_CLIENTS,
      // Een organisatiebrede rol ZONDER user_agencies-koppeling ziet in werkelijkheid niets
      // (bepaalScope() in lib/auth/scope.ts valt terug op scope: [] zonder bureau) -- dus
      // "alle beurzen" hierboven is dan een leugen zonder deze lijst. Leeg is dat geval.
      agencyIds: bureaus,
      deactivated: Boolean((user as { banned_until?: string | null }).banned_until),
      lastSignIn: user.last_sign_in_at ?? null,
    };
  });
  return Response.json({ users });
}

// De beurs-toewijzing van een gebruiker vervangen. Bewust vervangen en niet samenvoegen:
// een beurs afnemen moet net zo makkelijk zijn als er een geven, en een PATCH die alleen
// kan toevoegen levert scope die stilletjes blijft groeien.
//
// Binnen = welke klanten deze wijziging mag weghalen: voor de platformbeheerder alles, voor een bureau-admin alleen
// de klanten in zijn scope (zijn actieve bureau). De lijst die het scherm meestuurt, bevat alleen die klanten
// (GET filtert), dus wat erbuiten valt, blijft staan in plaats van stil te verdwijnen.
async function replaceClients(
  admin: Admin,
  userId: string,
  clients: string[],
  binnen: (clientId: string) => boolean = () => true,
): Promise<string | null> {
  const gewenst = [...new Set(clients.map((c) => c.trim()).filter(Boolean))];
  const { data: huidigRows, error: leesFout } = await admin.from("user_clients").select("client_id").eq("user_id", userId);
  if (leesFout) return leesFout.message;
  const huidig = (huidigRows ?? []).map((r) => String(r.client_id));
  const weg = huidig.filter((c) => binnen(c) && !gewenst.includes(c));
  const erbij = gewenst.filter((c) => !huidig.includes(c));
  if (weg.length > 0) {
    const { error: delError } = await admin.from("user_clients").delete().eq("user_id", userId).in("client_id", weg);
    if (delError) return delError.message;
  }
  if (erbij.length === 0) return null;
  const { error } = await admin
    .from("user_clients")
    .insert(erbij.map((client_id) => ({ user_id: userId, client_id })));
  return error?.message ?? null;
}

// Koppelt de gebruiker aan de bureaus van de HANDELENDE beheerder. Zonder deze koppeling
// levert bepaalScope() (lib/auth/scope.ts) voor een organisatiebrede rol scope: [] op --
// "onvoldoende rechten" ondanks een correcte rol, want die functie valt met opzet niet
// stilzwijgend terug op "geen bureau dus maar alles". Precies dit overkwam een collega die
// buiten deze route om is aangemaakt (rol wel gezet, user_agencies nooit): bleek bij
// onderzoek geen eenmalige fout te zijn maar een gat in deze route zelf, die het via de
// normale uitnodiging ook nooit deed. Bewust puur additief (nooit een bestaande koppeling
// weghalen) en alleen zinvol als de handelende beheerder zelf ergens bij hoort -- een
// platformbeheerder zonder eigen bureau (platform_beheerders, migratie 057) heeft hier
// niets om aan te koppelen, en dat blijft dan zoals het was.
async function ensureAgencyLink(
  admin: Admin,
  userId: string,
  agencyIds: readonly string[],
): Promise<string | null> {
  if (agencyIds.length === 0) return null;
  const { error } = await admin
    .from("user_agencies")
    .upsert(
      agencyIds.map((agency_id) => ({ user_id: userId, agency_id })),
      { onConflict: "user_id,agency_id", ignoreDuplicates: true },
    );
  return error?.message ?? null;
}

// De expliciete bureau-kiezer in het scherm. Review 10 december 2026 (B2): de oude versie verwijderde ELK
// lidmaatschap en zette er één nieuw neer, bij elke rol- of klantwijziging (het scherm stuurde het bureau altijd
// mee). Daarmee verdween de vastlegging van punt 5 (rol, uitgenodigd_door, via, created_at), en bij iemand met meer
// bureaus verdwenen de andere lidmaatschappen. Nu:
//   - al lid van dat bureau: niets (de rij met zijn herkomst blijft precies staan);
//   - geen bureau: lid worden van dat bureau;
//   - precies één ANDER bureau, en de handelende is platformbeheerder: verplaatsen (de bewuste reparatie van een
//     foute koppeling, waar deze kiezer voor bedoeld was); een bureau-admin komt hier nooit (het doel valt helemaal
//     binnen zijn ene bureau, en hij kan alleen naar dat bureau kiezen);
//   - meer bureaus: toevoegen, nooit iets weghalen. Een lidmaatschap beëindigen is hier geen bijwerking.
async function setAgency(
  admin: Admin,
  auth: AuthUser,
  userId: string,
  agencyId: string,
  huidige: readonly string[],
): Promise<string | null> {
  if (huidige.includes(agencyId)) return null;
  if (huidige.length === 1 && auth.isPlatform) {
    // Verplaatsen: de oude rij weg (zijn rol en herkomst horen bij het oude bureau), een nieuwe erbij.
    const { error: delError } = await admin.from("user_agencies").delete().eq("user_id", userId).eq("agency_id", huidige[0]);
    if (delError) return delError.message;
  }
  const { error } = await admin
    .from("user_agencies")
    .upsert({ user_id: userId, agency_id: agencyId }, { onConflict: "user_id,agency_id", ignoreDuplicates: true });
  return error?.message ?? null;
}

// Klanten toewijzen kan alleen binnen de eigen scope: anders koppelt een bureau-admin een
// gebruiker van zijn bureau aan een klant van een ander bureau, en ziet die gebruiker hem dan.
function klantenBuitenScope(auth: AuthUser, clients: readonly string[]): boolean {
  return clients.some((c) => c.trim() && !canAccessClient(auth.scope, c.trim()));
}

// Adminrechten TOEKENNEN is het enige recht dat je gelijkwaardig maakt aan wie je toewees -- een
// admin kan zelf weer andere admins maken. Elke andere capability (settings:write, sync:run, ...)
// blijft binnen de eigen bureaugrens en is dus veilig aan elke admin te laten; deze ene stap niet.
// Alleen een platformbeheerder (platform_beheerders, migratie 057 -- zelf bewust NIET via een
// API te zetten, zie die migratie) mag daarom over de admin-drempel heen tillen.
//
// huidigeRol is null bij een uitnodiging (POST): een nieuwe gebruiker heeft nog geen rol, dus
// "wordt admin" is dan altijd een toekenning. Bij een PATCH is het pas een toekenning als de rol
// ECHT verandert -- anders zou een gewone admin een bestaande collega-admin niet eens meer van
// bureau kunnen laten wisselen zonder zelf platformbeheerder te zijn, en dat is een andere,
// grovere restrictie dan gevraagd.
function magAdminToekennen(
  auth: { isPlatform: boolean },
  gevraagdeRol: string,
  huidigeRol: string | null,
): boolean {
  return gevraagdeRol !== "admin" || huidigeRol === "admin" || auth.isPlatform;
}

export async function POST(request: Request) {
  const auth = await requireCapability("user:manage");
  if (auth instanceof Response) return auth;
  const admin = getSupabaseAdmin();
  if (!admin) return adminUnavailable();

  const body = (await request.json().catch(() => null)) as
    | { email?: string; role?: string; clients?: string[]; agencyId?: string }
    | null;
  const email = body?.email?.trim();
  const role = body?.role;
  if (!email || !isRole(role)) {
    return Response.json({ error: `email en een geldige rol (${ROLES.join(", ")}) zijn verplicht` }, { status: 400 });
  }
  if (!magAdminToekennen(auth, role, null)) {
    return Response.json({ error: "Alleen een platformbeheerder mag adminrechten toekennen" }, { status: 403 });
  }
  // Een rol met een eigen beurs-scope zonder beurzen ziet niets. Dat is bijna nooit de
  // bedoeling, dus het is een fout en geen stilzwijgend lege toegang.
  const clients = body?.clients ?? [];
  if (scopeFor(role, []) !== ALL_CLIENTS && clients.length === 0) {
    return Response.json(
      { error: `de rol ${role} werkt per beurs; wijs minimaal een beurs toe` },
      { status: 400 },
    );
  }

  if (klantenBuitenScope(auth, clients)) return weiger();
  const agencyId = body?.agencyId?.trim();
  if (agencyId ? !magBureau(auth, agencyId) : !auth.isPlatform && auth.agencyIds.length === 0) {
    // Zonder eigen bureau zou de nieuwe gebruiker nergens bij horen, en alleen het platform kan
    // hem dan nog beheren. Dat is geen uitnodiging die een bureau-admin hoort te kunnen doen.
    return weiger();
  }
  if (uitnodigingZonderBureau(auth, agencyId)) {
    // Alleen nog bereikbaar voor een platformbeheerder zonder eigen bureau (de regel hierboven weigert
    // ieder ander al). Zonder bureau ziet de nieuwe gebruiker geen enkele klant in zijn lijst.
    return Response.json({ error: "Kies een bureau: zonder bureau ziet de nieuwe gebruiker geen enkele klant" }, { status: 400 });
  }

  // UITNODIGEN MET EEN LINK (migratie 139, besluit eigenaar 10 december 2026). De uitnodiging is een aanbod: er
  // komt pas een lidmaatschap als de uitgenodigde hem met precies dit (bevestigde) adres accepteert
  // (lib/tenancy/lidmaatschap.ts). Daarom mag het ook een BESTAAND account zijn, ook een dat al een eigen bureau
  // heeft: het wordt dan lid van een tweede bureau, met deze rol in dat bureau, en raakt niets van zijn andere
  // bureaus. De oude weigering ("een bestaand account zonder dat bureau is alleen van het platform") geldt hier
  // dus niet meer; die hoorde bij het oude pad, dat meteen een rol en bureau zette.
  //
  // Het antwoord is voor een nieuw en een bestaand adres hetzelfde (de link, en dat er bij een nieuw adres ook
  // een mail gaat): de beheerder leert niet of een adres elders een account heeft. De mail voor een nieuw adres
  // is de uitnodigingsmail van Supabase, met de link als vervolg; een bestaand account krijgt geen mail (Supabase
  // stuurt die niet voor een bestaand account), maar ziet de uitnodiging bij de volgende login.
  const lid = maakLidDb(admin);
  let metLink = false;
  try {
    metLink = await lid.beschikbaar();
  } catch (e) {
    console.error("[admin/users] uitnodigingen lezen mislukt", e instanceof Error ? e.message : e);
    return Response.json({ error: "Uitnodigen lukte nu niet." }, { status: 500 });
  }
  if (metLink) {
    const doelBureau = agencyId ?? auth.agencyIds[0];
    const { users: alle, error: lijstFout } = await alleAuthGebruikers(admin);
    if (lijstFout) return Response.json({ error: "Uitnodigen lukte nu niet." }, { status: 500 });
    const bestaand = alle.find((u) => (u.email ?? "").trim().toLowerCase() === email.toLowerCase()) ?? null;
    try {
      const uit = await maakUitnodiging(lid, {
        agencyId: doelBureau, email, rol: role, klanten: clients, door: auth.id, bestaandeGebruikerId: bestaand?.id ?? null,
      });
      if ("error" in uit) return Response.json({ error: uit.error }, { status: uit.status });
      const link = `${new URL(request.url).origin}/auth/uitnodiging?t=${uit.token}`;
      if (!bestaand) {
        // De mail van Supabase maakt het account aan (nog zonder wachtwoord en zonder bureau) en stuurt naar de
        // link; daar kiest hij een wachtwoord en accepteert. Mislukt de mail, dan blijft de link geldig.
        const { error: mailFout } = await admin.auth.admin.inviteUserByEmail(email, { redirectTo: link, data: { uitgenodigd: true } });
        if (mailFout) console.error("[admin/users] uitnodigingsmail mislukt", mailFout.message);
      }
      return Response.json({ ok: true, link, verlooptOp: uit.verlooptOp });
    } catch (e) {
      console.error("[admin/users] uitnodiging maken mislukt", e instanceof Error ? e.message : e);
      return Response.json({ error: "Uitnodigen lukte nu niet." }, { status: 500 });
    }
  }

  // ── Het oude pad, zonder migratie 139 ──
  // Bestaat het adres al, dan toetsen we VOOR de uitnodiging: anders gaat de mail al de deur uit
  // voordat de grens weigert, en of Supabase een bestaand (nog niet bevestigd) account bij een
  // uitnodiging teruggeeft, hangt van GoTrue af. Een bestaand account zonder bureau is van niemand
  // en dus alleen van het platform; hier geldt de uitzondering voor "nieuw" hieronder niet.
  if (!auth.isPlatform) {
    const { users: alle, error: lijstFout } = await alleAuthGebruikers(admin);
    if (lijstFout) return rustigFoutAntwoord("api/admin/users", lijstFout, 500, { isPlatform: auth.isPlatform });
    const bestaand = alle.find((u) => (u.email ?? "").trim().toLowerCase() === email.toLowerCase());
    if (bestaand && !(await gebruikerInEigenBureau(admin, auth, bestaand.id))) return weiger();
  }

  const origin = new URL(request.url).origin;
  const { data, error } = await admin.auth.admin.inviteUserByEmail(email, {
    redirectTo: `${origin}/auth/reset`,
  });
  if (error) return rustigFoutAntwoord("api/admin/users", error, 500, { isPlatform: auth.isPlatform });

  const userId = data.user?.id ?? null;
  if (userId) {
    // Vangnet naast de toets hierboven, voor een account dat tussen die toets en de uitnodiging is
    // ontstaan: een nieuwe gebruiker heeft geen bureau en is geen platformbeheerder, en alleen zo
    // iemand mag een bureau-admin hier inrichten.
    const doel = await leesDoelgebruiker(admin, userId);
    const nieuw = !doel.isPlatform && doel.agencyIds.length === 0;
    if (!nieuw && !doelBinnenEigenBureaus(auth, userId, doel)) return weiger();
    const { error: roleError } = await admin.from("user_roles").upsert({ user_id: userId, role });
    if (roleError) return rustigFoutAntwoord("api/admin/users", roleError, 500, { isPlatform: auth.isPlatform });
    const clientError = await replaceClients(admin, userId, clients);
    if (clientError) return rustigFoutAntwoord("api/admin/users", clientError, 500, { isPlatform: auth.isPlatform });
    const agencyError = agencyId
      ? await setAgency(admin, auth, userId, agencyId, doel.agencyIds)
      : await ensureAgencyLink(admin, userId, auth.agencyIds);
    if (agencyError) return rustigFoutAntwoord("api/admin/users", agencyError, 500, { isPlatform: auth.isPlatform });
  }
  return Response.json({ ok: true, userId });
}

export async function PATCH(request: Request) {
  const auth = await requireCapability("user:manage");
  if (auth instanceof Response) return auth;
  const admin = getSupabaseAdmin();
  if (!admin) return adminUnavailable();

  // agencyId: ALLEEN van de bureau-kiezer (lid maken van / verplaatsen naar dat bureau). rolBureau: het bureau
  // waarin de rol geldt (het scherm stuurt het bureau mee dat GET als rolBureau gaf). Rol- en klantwijzigingen
  // sturen geen agencyId meer mee (review 10 december 2026, B2).
  const body = (await request.json().catch(() => null)) as
    | { userId?: string; role?: string; clients?: string[]; agencyId?: string; rolBureau?: string }
    | null;
  const userId = body?.userId;
  const role = body?.role;
  if (!userId || !isRole(role)) {
    return Response.json({ error: "userId en een geldige rol zijn verplicht" }, { status: 400 });
  }
  // De beslissing staat in lib/auth/rolwijziging.ts (planRolwijziging), met de aanvallen van de review als test.
  // B1: helemaal binnen de eigen bureaus, OOK als het om jezelf gaat. B2: de rol alleen in het rolbureau, en de
  // bureau-kiezer haalt nooit een lidmaatschap van een ander bureau weg.
  const doel = await leesDoelgebruiker(admin, userId);
  if (!doelHeelBinnenEigenBureaus(auth, doel)) return weiger();
  if (body?.clients && !auth.isPlatform) {
    // Alleen wat erbij komt hoeft in de scope te vallen (toegevoegdeKlanten).
    const { data: huidigRows, error: klantFout } = await admin.from("user_clients").select("client_id").eq("user_id", userId);
    if (klantFout) return rustigFoutAntwoord("api/admin/users", klantFout, 500, { isPlatform: auth.isPlatform });
    const huidig = (huidigRows ?? []).map((r) => String(r.client_id));
    if (klantenBuitenScope(auth, toegevoegdeKlanten(huidig, body.clients))) return weiger();
  }

  // De lidmaatschappen van het doel, met de rol per bureau als migratie 139 er is ("*": zonder 139 geen kolom rol).
  const { data: lidRijen, error: lidFout } = await admin.from("user_agencies").select("*").eq("user_id", userId);
  if (lidFout) return rustigFoutAntwoord("api/admin/users", lidFout, 500, { isPlatform: auth.isPlatform });
  const rijen = (lidRijen ?? []) as Array<{ agency_id: unknown; rol?: unknown }>;
  const { data: current } = await admin.from("user_roles").select("role").eq("user_id", userId).maybeSingle();
  const plan = planRolwijziging(auth, { rol: role, agencyId: body?.agencyId, rolBureau: body?.rolBureau }, {
    doel,
    leden: rijen.map((r) => ({ agencyId: String(r.agency_id), rol: normalizeRole(r.rol) })),
    metRolPerBureau: rijen.some((r) => "rol" in r),
    globaleRol: normalizeRole(current?.role),
  });
  if (plan.fout) return Response.json({ error: plan.fout.error }, { status: plan.fout.status });

  if (plan.verloren.length > 0 || plan.globaalWeg) {
    const fout = await laatsteAdminFout(admin, auth, userId, plan.verloren, plan.globaalWeg, role !== "admin" ? "gedegradeerd" : "verplaatst");
    if (fout) return Response.json({ error: fout }, { status: 400 });
  }

  if (plan.bureau.soort !== "niets") {
    const naar = plan.bureau.soort === "verplaatsen" ? plan.bureau.naar : plan.bureau.agencyId;
    const agencyError = await setAgency(admin, auth, userId, naar, rijen.map((r) => String(r.agency_id)));
    if (agencyError) return rustigFoutAntwoord("api/admin/users", agencyError, 500, { isPlatform: auth.isPlatform });
  } else if (plan.koppelAanEigen) {
    const agencyError = await ensureAgencyLink(admin, userId, auth.agencyIds.slice(0, 1));
    if (agencyError) return rustigFoutAntwoord("api/admin/users", agencyError, 500, { isPlatform: auth.isPlatform });
  }

  // user_roles alleen voor wie (na de wijziging) hoogstens één bureau heeft, of zonder migratie 139: dan is het zijn
  // enige rol. Met meer bureaus staat de rol per bureau in user_agencies.rol en blijft user_roles zoals hij was.
  if (plan.globaal) {
    const { error } = await admin.from("user_roles").upsert({ user_id: userId, role });
    if (error) return rustigFoutAntwoord("api/admin/users", error, 500, { isPlatform: auth.isPlatform });
  }
  // De rol per bureau (139): ALLEEN in het rolbureau, nooit in al zijn lidmaatschappen.
  if (plan.lidRolIn) {
    const { error: lidRolFout } = await admin.from("user_agencies").update({ rol: role }).eq("user_id", userId).eq("agency_id", plan.lidRolIn);
    if (lidRolFout) return rustigFoutAntwoord("api/admin/users", lidRolFout, 500, { isPlatform: auth.isPlatform });
  }

  // De scope alleen aanraken als hij is meegestuurd: een rolwijziging zonder clients-veld
  // hoort de bestaande beurs-toewijzing niet weg te gooien.
  if (body?.clients) {
    const clientError = await replaceClients(admin, userId, body.clients, (c) => auth.isPlatform || canAccessClient(auth.scope, c));
    if (clientError) return rustigFoutAntwoord("api/admin/users", clientError, 500, { isPlatform: auth.isPlatform });
  }
  return Response.json({ ok: true });
}

export async function DELETE(request: Request) {
  const auth = await requireCapability("user:manage");
  if (auth instanceof Response) return auth;
  const admin = getSupabaseAdmin();
  if (!admin) return adminUnavailable();

  const body = (await request.json().catch(() => null)) as { userId?: string } | null;
  const userId = body?.userId;
  if (!userId) return Response.json({ error: "userId is verplicht" }, { status: 400 });
  if (userId === auth.id) {
    return Response.json({ error: "Je kunt jezelf niet deactiveren" }, { status: 400 });
  }

  if (!(await gebruikerInEigenBureau(admin, auth, userId))) return weiger();

  // Admin in user_roles OF in een bureau (user_agencies.rol, migratie 139): ook wie in user_roles iets anders is maar
  // in een bureau admin, mag dat bureau niet zonder admin achterlaten (tweede controle, 10 december 2026).
  const { data: current } = await admin.from("user_roles").select("role").eq("user_id", userId).maybeSingle();
  const { data: lidRijen, error: lidFout } = await admin.from("user_agencies").select("*").eq("user_id", userId);
  if (lidFout) return rustigFoutAntwoord("api/admin/users", lidFout, 500, { isPlatform: auth.isPlatform });
  const adminIn = bureausWaarAdmin((lidRijen ?? []) as Array<{ agency_id: unknown; rol?: unknown }>, current?.role);
  if (current?.role === "admin" || adminIn.length > 0) {
    const fout = await laatsteAdminFout(admin, auth, userId, adminIn, current?.role === "admin", "gedeactiveerd");
    if (fout) return Response.json({ error: fout }, { status: 400 });
  }

  // Deactiveren via een lange ban: omkeerbaar, in tegenstelling tot verwijderen.
  const { error } = await admin.auth.admin.updateUserById(userId, { ban_duration: "876000h" });
  if (error) return rustigFoutAntwoord("api/admin/users", error, 500, { isPlatform: auth.isPlatform });
  return Response.json({ ok: true });
}
