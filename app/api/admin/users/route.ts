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
//   PATCH   alleen een gebruiker die helemaal binnen zijn bureaus valt, naar een eigen bureau;
//           toegevoegde klanten uit zijn scope (weghalen mag altijd);
//   DELETE  alleen een gebruiker die helemaal binnen zijn bureaus valt.
// "Helemaal binnen" en niet "deelt een bureau": een wijziging raakt de hele gebruiker (al zijn
// bureaus, al zijn klanten, de ban geldt overal), zie gebruikerInEigenBureau.
// De platformbeheerder merkt hier niets van. De laatste-admin-telling kreeg er een tweede slot bij,
// per bureau, alleen voor wie geen platformbeheerder is (zie laatsteAdminFout).

import { requireCapability, type AuthUser } from "@/lib/auth/server";
import { getSupabaseAdmin } from "@/lib/supabase-admin";
import { ALL_CLIENTS, canAccessClient, isRole, normalizeRole, ROLES, scopeFor } from "@/lib/auth/roles";
import {
  alleAuthGebruikers, bureausZonderAndereAdmin, doelBinnenEigenBureaus, gebruikerInEigenBureau,
  leesDoelgebruiker, magBureau, toegevoegdeKlanten, uitnodigingZonderBureau, zichtbaarInLijst,
} from "@/lib/auth/bureaugrens";
import { maakLidDb, maakUitnodiging } from "@/lib/tenancy/lidmaatschap";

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
// Geeft de foutmelding terug, of null als het mag.
async function laatsteAdminFout(
  admin: Admin,
  auth: AuthUser,
  userId: string,
  verloren: readonly string[] | "alle",
  wat: string,
): Promise<string | null> {
  const { data: adminRijen } = await admin.from("user_roles").select("user_id").eq("role", "admin");
  const admins = new Set((adminRijen ?? []).map((r) => String(r.user_id)));
  if (verloren === "alle" && [...admins].every((id) => id === userId)) {
    return `De laatste admin kan niet ${wat} worden`;
  }
  if (auth.isPlatform) return null;
  const { data: eigen } = await admin.from("user_agencies").select("agency_id").eq("user_id", userId);
  const huidige = (eigen ?? []).map((r) => String(r.agency_id));
  const weg = verloren === "alle" ? huidige : huidige.filter((b) => verloren.includes(b));
  if (weg.length === 0) return null;
  const { data: leden } = await admin.from("user_agencies").select("user_id, agency_id").in("agency_id", weg);
  return bureausZonderAndereAdmin(userId, weg, leden ?? [], admins).length > 0
    ? `De laatste admin van een bureau kan niet ${wat} worden`
    : null;
}

// De huidige bureaus van een gebruiker behalve het opgegeven bureau: wat hij verlaat bij een wissel.
async function bureausBehalve(admin: Admin, userId: string, behalve: string): Promise<string[]> {
  const { data } = await admin.from("user_agencies").select("agency_id").eq("user_id", userId);
  return (data ?? []).map((r) => String(r.agency_id)).filter((b) => b !== behalve);
}

export async function GET() {
  const auth = await requireCapability("user:manage");
  if (auth instanceof Response) return auth;
  const admin = getSupabaseAdmin();
  if (!admin) return adminUnavailable();

  const { users: alle, error } = await alleAuthGebruikers(admin);
  if (error) return Response.json({ error }, { status: 500 });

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
  // De rol IN het actieve bureau van de beheerder (migratie 139), als die er is; anders die uit user_roles.
  const rolInBureau = new Map<string, string>();
  for (const row of (agencyRows ?? []) as Array<{ user_id: unknown; agency_id: unknown; rol?: unknown }>) {
    const key = String(row.user_id);
    agenciesByUser.set(key, [...(agenciesByUser.get(key) ?? []), String(row.agency_id)]);
    if (row.rol && String(row.agency_id) === auth.agencyIds[0]) rolInBureau.set(key, String(row.rol));
  }

  // Voor wie geen platformbeheerder is: alleen de gebruikers uit zijn eigen bureaus. De lijst van
  // auth.users is platformbreed en bevat e-mailadressen; filteren gebeurt dus hier, niet in de UI.
  // Een leesfout geeft een 500, geen ongefilterde lijst (zichtbaarInLijst).
  const filter = await zichtbaarInLijst(admin, auth);
  if (filter.error !== null) return Response.json({ error: filter.error }, { status: 500 });
  const zichtbaar = alle.filter((user) => filter.toon(user.id));

  const users = zichtbaar.map((user) => {
    const role = normalizeRole(rolInBureau.get(user.id) ?? roleByUser.get(user.id));
    return {
      id: user.id,
      email: user.email ?? null,
      role,
      clients: clientsByUser.get(user.id) ?? [],
      // Zodat de UI "alle beurzen" niet als een lege lijst toont: bij deze rollen zegt de
      // toewijzing niets, de rol dekt per definitie alles.
      seesAllClients: scopeFor(role, []) === ALL_CLIENTS,
      // Een organisatiebrede rol ZONDER user_agencies-koppeling ziet in werkelijkheid niets
      // (bepaalScope() in lib/auth/scope.ts valt terug op scope: [] zonder bureau) -- dus
      // "alle beurzen" hierboven is dan een leugen zonder deze lijst. Leeg is dat geval.
      agencyIds: agenciesByUser.get(user.id) ?? [],
      deactivated: Boolean((user as { banned_until?: string | null }).banned_until),
      lastSignIn: user.last_sign_in_at ?? null,
    };
  });
  return Response.json({ users });
}

// De beurs-toewijzing van een gebruiker vervangen. Bewust vervangen en niet samenvoegen:
// een beurs afnemen moet net zo makkelijk zijn als er een geven, en een PATCH die alleen
// kan toevoegen levert scope die stilletjes blijft groeien.
async function replaceClients(
  admin: Admin,
  userId: string,
  clients: string[],
): Promise<string | null> {
  const gewenst = [...new Set(clients.map((c) => c.trim()).filter(Boolean))];
  const { error: delError } = await admin.from("user_clients").delete().eq("user_id", userId);
  if (delError) return delError.message;
  if (gewenst.length === 0) return null;
  const { error } = await admin
    .from("user_clients")
    .insert(gewenst.map((client_id) => ({ user_id: userId, client_id })));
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

// Vervangt de bureaus van de gebruiker door precies dit ene bureau. Voor de expliciete
// bureau-kiezer in het scherm: in tegenstelling tot ensureAgencyLink (puur additief, alleen de
// stille val-terug-op-eigen-bureau hierboven) is dit een bewuste keuze van de handelende
// beheerder, dus mag hij ook een foute koppeling herstellen -- niet alleen een ontbrekende
// aanvullen. "Meestal precies één" bureau per gebruiker (zie AuthUser.agencyIds), dus vervangen
// in plaats van toevoegen.
async function setAgency(
  admin: Admin,
  userId: string,
  agencyId: string,
): Promise<string | null> {
  const { error: delError } = await admin.from("user_agencies").delete().eq("user_id", userId);
  if (delError) return delError.message;
  const { error } = await admin.from("user_agencies").insert({ user_id: userId, agency_id: agencyId });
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
    if (lijstFout) return Response.json({ error: lijstFout }, { status: 500 });
    const bestaand = alle.find((u) => (u.email ?? "").trim().toLowerCase() === email.toLowerCase());
    if (bestaand && !(await gebruikerInEigenBureau(admin, auth, bestaand.id))) return weiger();
  }

  const origin = new URL(request.url).origin;
  const { data, error } = await admin.auth.admin.inviteUserByEmail(email, {
    redirectTo: `${origin}/auth/reset`,
  });
  if (error) return Response.json({ error: error.message }, { status: 500 });

  const userId = data.user?.id ?? null;
  if (userId) {
    // Vangnet naast de toets hierboven, voor een account dat tussen die toets en de uitnodiging is
    // ontstaan: een nieuwe gebruiker heeft geen bureau en is geen platformbeheerder, en alleen zo
    // iemand mag een bureau-admin hier inrichten.
    const doel = await leesDoelgebruiker(admin, userId);
    const nieuw = !doel.isPlatform && doel.agencyIds.length === 0;
    if (!nieuw && !doelBinnenEigenBureaus(auth, userId, doel)) return weiger();
    const { error: roleError } = await admin.from("user_roles").upsert({ user_id: userId, role });
    if (roleError) return Response.json({ error: roleError.message }, { status: 500 });
    const clientError = await replaceClients(admin, userId, clients);
    if (clientError) return Response.json({ error: clientError }, { status: 500 });
    const agencyError = agencyId
      ? await setAgency(admin, userId, agencyId)
      : await ensureAgencyLink(admin, userId, auth.agencyIds);
    if (agencyError) return Response.json({ error: agencyError }, { status: 500 });
  }
  return Response.json({ ok: true, userId });
}

export async function PATCH(request: Request) {
  const auth = await requireCapability("user:manage");
  if (auth instanceof Response) return auth;
  const admin = getSupabaseAdmin();
  if (!admin) return adminUnavailable();

  const body = (await request.json().catch(() => null)) as
    | { userId?: string; role?: string; clients?: string[]; agencyId?: string }
    | null;
  const userId = body?.userId;
  const role = body?.role;
  if (!userId || !isRole(role)) {
    return Response.json({ error: "userId en een geldige rol zijn verplicht" }, { status: 400 });
  }
  if (!(await gebruikerInEigenBureau(admin, auth, userId))) return weiger();
  const agencyId = body?.agencyId?.trim();
  if (agencyId && !magBureau(auth, agencyId)) return weiger();
  if (body?.clients && !auth.isPlatform) {
    // Alleen wat erbij komt hoeft in de scope te vallen (toegevoegdeKlanten).
    const { data: huidigRows, error: klantFout } = await admin.from("user_clients").select("client_id").eq("user_id", userId);
    if (klantFout) return Response.json({ error: klantFout.message }, { status: 500 });
    const huidig = (huidigRows ?? []).map((r) => String(r.client_id));
    if (klantenBuitenScope(auth, toegevoegdeKlanten(huidig, body.clients))) return weiger();
  }

  const { data: current } = await admin.from("user_roles").select("role").eq("user_id", userId).maybeSingle();
  const huidigeRol = current?.role ?? null;

  if (!magAdminToekennen(auth, role, huidigeRol)) {
    return Response.json({ error: "Alleen een platformbeheerder mag adminrechten toekennen" }, { status: 403 });
  }

  // Een admin verlaat een bureau als admin door degradatie (alle bureaus) of door een
  // bureauwissel (alle bureaus behalve het nieuwe; setAgency vervangt).
  if (huidigeRol === "admin" && (role !== "admin" || agencyId)) {
    const verloren = role !== "admin" ? "alle" as const : await bureausBehalve(admin, userId, agencyId!);
    const fout = await laatsteAdminFout(admin, auth, userId, verloren, role !== "admin" ? "gedegradeerd" : "verplaatst");
    if (fout) return Response.json({ error: fout }, { status: 400 });
  }

  const { error } = await admin.from("user_roles").upsert({ user_id: userId, role });
  if (error) return Response.json({ error: error.message }, { status: 500 });
  // De rol per bureau (migratie 139) volgt mee: anders blijft een lidmaatschap met een eigen rol op de oude rol
  // staan en verandert er voor de gebruiker niets. Deze gebruiker valt helemaal binnen de bureaus van de beheerder
  // (gebruikerInEigenBureau hierboven), dus elk lidmaatschap is van hem. Zonder 139 bestaat de kolom niet: geen fout.
  const { error: lidRolFout } = await admin.from("user_agencies").update({ rol: role }).eq("user_id", userId);
  if (lidRolFout && lidRolFout.code !== "42703" && lidRolFout.code !== "PGRST204") {
    return Response.json({ error: lidRolFout.message }, { status: 500 });
  }

  // Het bureau alleen aanraken als het is meegestuurd -- zelfde principe als clients hieronder.
  // De kiezer in het scherm stuurt hem altijd mee (ook ongewijzigd), dus dit raakt in de praktijk
  // alleen callers buiten die UI om.
  if (agencyId) {
    const agencyError = await setAgency(admin, userId, agencyId);
    if (agencyError) return Response.json({ error: agencyError }, { status: 500 });
  } else {
    const agencyError = await ensureAgencyLink(admin, userId, auth.agencyIds);
    if (agencyError) return Response.json({ error: agencyError }, { status: 500 });
  }

  // De scope alleen aanraken als hij is meegestuurd: een rolwijziging zonder clients-veld
  // hoort de bestaande beurs-toewijzing niet weg te gooien.
  if (body?.clients) {
    const clientError = await replaceClients(admin, userId, body.clients);
    if (clientError) return Response.json({ error: clientError }, { status: 500 });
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

  const { data: current } = await admin.from("user_roles").select("role").eq("user_id", userId).maybeSingle();
  if (current?.role === "admin") {
    const fout = await laatsteAdminFout(admin, auth, userId, "alle", "gedeactiveerd");
    if (fout) return Response.json({ error: fout }, { status: 400 });
  }

  // Deactiveren via een lange ban: omkeerbaar, in tegenstelling tot verwijderen.
  const { error } = await admin.auth.admin.updateUserById(userId, { ban_duration: "876000h" });
  if (error) return Response.json({ error: error.message }, { status: 500 });
  return Response.json({ ok: true });
}
