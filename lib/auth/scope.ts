/**
 * Welke klanten een gebruiker mag zien. Eén afleiding, twee aanroepers.
 *
 * ── WAAROM DIT EEN EIGEN BESTAND IS ─────────────────────────────────────────
 *
 * Deze berekening stond twee keer: in lib/auth/server.ts (voor de route-handlers) en in
 * middleware.ts (voor de paginaverzoeken). Toen de bureaugrens erbij kwam is alleen de eerste
 * meegegaan. Het verschil dat daardoor ontstond:
 *
 *   server.ts     organisatiebrede rol → de klanten van ZIJN EIGEN bureaus
 *   middleware.ts organisatiebrede rol → ALL_CLIENTS, dus élke klant van élk bureau
 *
 * De middleware is precies de laag die dat hoort tegen te houden. Met O1_AUTH_ENFORCED aan zou
 * een beheerder van bureau A de URL van een klant van bureau B kunnen openen en langs de
 * poortwachter komen. De database geeft hem dan door RLS niets terug, dus hij ziet een leeg
 * scherm in plaats van andermans cijfers -- maar dat is geluk hebben, niet een controle die
 * werkt. Een tweede kopie van een regel is geen stijlkwestie: hij loopt uit elkaar zodra er
 * één verandert, en dat is hier gebeurd.
 *
 * ── ALL_CLIENTS ─────────────────────────────────────────────────────────────
 *
 * Blijft bestaan, maar alleen voor de platformbeheerder. Dat is de enige rol die over bureaus
 * heen kijkt, en dat staat in platform_beheerders (migratie 057) en niet in een rolnaam.
 */

import { ALL_CLIENTS, normalizeRole, scopeFor, type ClientScope, type Role } from "./roles";

/** Het stukje Supabase-client dat hier gebruikt wordt. Server- en middleware-client delen dit. */
type ScopeClient = {
  from: (tabel: string) => {
    select: (kolommen: string) => {
      eq: (kolom: string, waarde: string) => {
        maybeSingle: () => PromiseLike<{ data: unknown }>;
      } & PromiseLike<{ data: unknown[] | null }>;
      in: (kolom: string, waarden: string[]) => PromiseLike<{ data: unknown[] | null }>;
    };
  };
};

export type ScopeUitkomst = {
  role: Role | null;
  /** Staat de gebruiker in platform_beheerders? Alleen die kijkt over bureaus heen. */
  isPlatform: boolean;
  scope: ClientScope;
  /**
   * De bureaus waarin deze gebruiker NU werkt. Voor wie geen platformbeheerder is: alleen het actieve bureau
   * (zie de kop over het actieve bureau hieronder). Voor de platformbeheerder: het actieve bureau voorop, dan de rest.
   */
  agencyIds: string[];
  /** Alle lidmaatschappen, eerst gekoppeld eerst, met de rol in dat bureau. Voor de bureauwissel. */
  lidmaatschappen: { agencyId: string; rol: Role | null }[];
};

/**
 * HET ACTIEVE BUREAU (sinds 10 december 2026, uitnodigen en aansluiten, besluit eigenaar)
 *
 * Iemand kan lid zijn van meer dan één bureau, met per bureau een eigen rol (user_agencies.rol, migratie 139;
 * leeg = de rol uit user_roles, zoals vóór 139). Rechten en klanten volgen dan het ACTIEVE bureau: de rol in
 * dat bureau, de klanten van dat bureau (bij een organisatiebrede rol) of de toegewezen klanten binnen dat
 * bureau (anders). Een vereniging over alle bureaus kan niet: een beheerder van bureau A die in bureau B
 * meekijker is, zou dan in B de rechten van een beheerder krijgen.
 *
 * Het actieve bureau is een voorkeur in een cookie (ACTIEF_BUREAU_COOKIE, gezet door POST /api/bureau/actief),
 * die hier bij elk verzoek tegen de eigen lidmaatschappen wordt gelegd: een cookie met een bureau waar je geen
 * lid van bent, telt niet en geeft het eerst gekoppelde bureau. De cookie kan dus niets openen. Wie één bureau
 * heeft (op 10 december 2026 iedereen) merkt hier niets van.
 */
export const ACTIEF_BUREAU_COOKIE = "ctrl_bureau";

/**
 * Leidt rol en klantscope af uit de database, voor één gebruiker.
 *
 * Vier queries naast elkaar; de vijfde (accounts van het actieve bureau) volgt voor iedereen met een bureau die
 * geen platformbeheerder is.
 */
export async function bepaalScope(supabase: ScopeClient, userId: string, actiefVoorkeur: string | null = null): Promise<ScopeUitkomst> {
  const [roleRow, clientRows, platformRow, bureauRows] = await Promise.all([
    supabase.from("user_roles").select("role").eq("user_id", userId).maybeSingle(),
    supabase.from("user_clients").select("client_id").eq("user_id", userId),
    supabase.from("platform_beheerders").select("user_id").eq("user_id", userId).maybeSingle(),
    // "*" en niet "agency_id, created_at, rol": zonder migratie 139 bestaat rol niet, en een select op een
    // ontbrekende kolom geeft een fout en dus geen enkel bureau. Met "*" komt rol mee zodra hij er is.
    supabase.from("user_agencies").select("*").eq("user_id", userId),
  ]);

  const globaleRol = normalizeRole((roleRow.data as { role?: unknown } | null)?.role);
  const isPlatform = Boolean(platformRow.data);
  // Vaste volgorde, zodat het eerste bureau per verzoek hetzelfde is: eerst gekoppeld eerst
  // (user_agencies.created_at, NOT NULL default now()), bij gelijke tijd op agency_id. Dat is
  // APP-BREED, niet alleen voor Google: koppelen (callback), Verbinding testen (google-accountlijst.ts),
  // ontkoppelen, Instellingen (/api/connections), /api/me, /api/credits, de portfolio-synthese,
  // decision-brief/agency, sop-dekking, datastand, de platformpagina's en admin nemen allemaal [0].
  // Zonder ORDER BY kwam user_agencies in de praktijk meestal in invoegvolgorde terug, maar zonder
  // garantie. Sorteren op created_at legt die oude praktijk (het eerst toegevoegde bureau) vast; een
  // eerdere versie sorteerde op het UUID en maakte zo stil het bureau met het laagste id tot het "eigen"
  // bureau (review, 8 december 2026). Zonder cookie is het eerst gekoppelde bureau het actieve.
  const lidmaatschappen = ((bureauRows.data ?? []) as Array<{ agency_id: unknown; created_at?: unknown; rol?: unknown }>)
    .map((r) => ({ id: String(r.agency_id), t: Date.parse(String(r.created_at ?? "")), rol: normalizeRole(r.rol) }))
    .sort((a, b) => {
      const ta = Number.isFinite(a.t) ? a.t : Number.POSITIVE_INFINITY;
      const tb = Number.isFinite(b.t) ? b.t : Number.POSITIVE_INFINITY;
      if (ta !== tb) return ta < tb ? -1 : 1;
      return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
    })
    .map((r) => ({ agencyId: r.id, rol: r.rol ?? globaleRol }));
  const bureaus = lidmaatschappen.map((l) => l.agencyId);
  const actief = (actiefVoorkeur && bureaus.includes(actiefVoorkeur)) ? actiefVoorkeur : (bureaus[0] ?? null);

  // De platformbeheerder houdt zijn eigen rol en ziet alles; het actieve bureau gaat alleen voorop.
  const volgorde = actief ? [actief, ...bureaus.filter((b) => b !== actief)] : bureaus;
  if (isPlatform) return { role: globaleRol, isPlatform, scope: ALL_CLIENTS, agencyIds: volgorde, lidmaatschappen };

  // Geen bureau: de rol uit user_roles, maar geen klanten (zie hieronder). Wel een bureau: de rol IN het actieve bureau.
  const role = actief ? (lidmaatschappen.find((l) => l.agencyId === actief)?.rol ?? null) : globaleRol;
  const agencyIds = actief ? [actief] : [];

  if (scopeFor(role, []) === ALL_CLIENTS) {
    // Organisatiebrede rol: alle klanten van het actieve bureau. Geen bureau betekent geen
    // klanten -- en dat is juist, want dan hoort iemand nog ergens aan gekoppeld te worden.
    // Stilzwijgend terugvallen op "dan maar alles" is hoe de bureaugrens hier verdween.
    if (!actief) return { role, isPlatform, scope: [], agencyIds, lidmaatschappen };
    const accountRows = await supabase.from("accounts").select("client_id").in("agency_id", agencyIds);
    const scope = ((accountRows.data ?? []) as Array<{ client_id: unknown }>)
      .map((r) => String(r.client_id));
    return { role, isPlatform, scope, agencyIds, lidmaatschappen };
  }

  const toegewezen = ((clientRows.data ?? []) as Array<{ client_id: unknown }>)
    .map((r) => String(r.client_id));
  // Geen bureau: de toegewezen klanten zoals ze zijn (de klantenlijst toont ze niet, zie klantenlijstVoor).
  if (!actief) return { role, isPlatform, scope: toegewezen, agencyIds, lidmaatschappen };
  // Met een bureau ALTIJD alleen de toegewezen klanten van het actieve bureau, ook bij één lidmaatschap (review
  // 10 december 2026). user_clients geldt per gebruiker, niet per bureau, en heeft geen foreign key naar accounts:
  // een meekijker die van bureau A naar B ging, of een klant die naar een ander bureau verhuisde, hield anders zijn
  // A-klanten in de scope, en de middleware liet /client/<A-klant> door (alleen de klantenlijst filterde ze weg).
  const accountRows = await supabase.from("accounts").select("client_id").in("agency_id", agencyIds);
  const vanActief = new Set(((accountRows.data ?? []) as Array<{ client_id: unknown }>).map((r) => String(r.client_id)));
  return { role, isPlatform, scope: toegewezen.filter((c) => vanActief.has(c)), agencyIds, lidmaatschappen };
}
