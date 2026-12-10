// =====================================================================
// Zelf aanmelden: een nieuwe gebruiker krijgt na het bevestigen van zijn e-mailadres een EIGEN bureau,
// met hemzelf als admin. Besluit eigenaar (10 december 2026): "Zorg dat je op de marketing pagina bij
// inlog ook een account kan aanmaken als je die nog niet hebt (en meteen alleen op uitnodiging weg)."
//
// De stappen:
//   1. /login, "Account aanmaken": supabase.auth.signUp met e-mail, wachtwoord en in user_metadata de
//      naam van het bureau, zelf_aangemeld: true en de aanvaarde versie van de voorwaarden. Supabase
//      stuurt de bevestigingsmail; zonder bevestiging geen sessie (Confirm email staat aan in Supabase).
//   2. Na de bevestiging (/auth/bevestigd) of bij de eerste login roept de browser
//      POST /api/aanmelden/bureau aan. Die route roept richtBureauIn hieronder aan, met de service-rol.
//   3. Een nieuw bureau (agencies: alleen slug en name, de rest de standaard van de tabel: licentie
//      "basis", whitelabel uit, geen AI-budget), het lidmaatschap (user_agencies) en de rol admin
//      (user_roles). Daarna Instellingen, Google Ads koppelen (de bestaande koppelflow).
//
// Wat hier vastligt, en in lib/tenancy/__aanmelden_test.ts getoetst wordt:
//   - Alleen met een bevestigd e-mailadres (email_confirmed_at), anders 403.
//   - Nooit een bestaand bureau: de slug komt uit het gebruikers-id (aanmeldSlug), nooit uit de naam. Twee
//     bureaus met dezelfde naam zijn twee bureaus. Bij een slugconflict (een eerdere poging die halverwege
//     stopte) alleen het eigen bureau afmaken als niemand anders er lid van is; anders 409.
//   - Precies één bureau per gebruiker: wie al een rol of een bureau heeft (uitgenodigd, platformbeheerder,
//     of al ingericht), krijgt er geen bij ("niet_nodig"). De enige uitzondering is het afmaken van de eigen
//     halve inrichting (eigen aanmeldbureau, nog geen rol).
//   - Geen betaalschakelaar (lib/auth/betaalschakelaars.ts): de insert noemt alleen slug en name. Analyses
//     blijven uit: een klant komt er pas via de Google-accountkeuze, altijd met sops_enabled false.
//   - Een daggrens over het hele platform (MAX_AANMELDINGEN_PER_DAG, per UTC-dag, geteld op de slug): het
//     aanmaken van een bureau is gratis en zonder mens ertussen, en elk bureau kan Google koppelen en dus
//     quotum en databaseruimte gebruiken. De bevestigingsmail heeft daarnaast de limiet van Supabase Auth.
//
// Geen migratie: agencies.slug is uniek (migratie 035), created_at bestaat; user_agencies en user_roles
// bestaan. De quotumremmen (MAX_EERSTE_SYNCS_PER_NACHT, het live-plafond) gelden platformbreed en dus ook
// voor deze bureaus.
// =====================================================================

import type { SupabaseClient } from "@supabase/supabase-js";

/** Het voorvoegsel van de slug van een zelf aangemeld bureau. Gevolgd door het gebruikers-id. */
export const AANMELD_SLUG_PREFIX = "aanmelding-";
/** Zoveel nieuwe bureaus per UTC-dag via zelf aanmelden, platformbreed. Daarboven 429. */
export const MAX_AANMELDINGEN_PER_DAG = 10;
export const BUREAUNAAM_MIN = 2;
export const BUREAUNAAM_MAX = 80;

export function aanmeldSlug(userId: string): string {
  return `${AANMELD_SLUG_PREFIX}${userId}`;
}

/** De naam van het bureau zoals hij wordt opgeslagen, of null als hij niet bruikbaar is. */
export function valideerBureaunaam(v: unknown): string | null {
  if (typeof v !== "string") return null;
  // eslint-disable-next-line no-control-regex
  if (/[\u0000-\u001f\u007f<>]/.test(v)) return null;
  const naam = v.replace(/\s+/g, " ").trim();
  if (naam.length < BUREAUNAAM_MIN || naam.length > BUREAUNAAM_MAX) return null;
  return naam;
}

/** Het begin van de UTC-dag van `nu`, als ISO-tijd: de grens van de daggrens. */
export function beginUtcDag(nu: Date): string {
  return new Date(Date.UTC(nu.getUTCFullYear(), nu.getUTCMonth(), nu.getUTCDate())).toISOString();
}

/** De lees- en schrijfacties die richtBureauIn nodig heeft. In productie maakAanmeldDb, in de test een nep. */
export interface AanmeldDb {
  /** Rol, bureaus en platformbeheer van de gebruiker. Gooit of geeft een fout bij een leesfout. */
  stand(userId: string): Promise<{ rol: string | null; bureaus: string[]; isPlatform: boolean }>;
  bureauOpSlug(slug: string): Promise<{ id: string } | null>;
  ledenVan(agencyId: string): Promise<string[]>;
  aanmeldingenSinds(isoTijd: string): Promise<number>;
  /** Een nieuw bureau; "conflict" als de slug al bestaat. */
  maakBureau(rij: { slug: string; name: string }): Promise<{ id: string } | "conflict">;
  koppel(userId: string, agencyId: string): Promise<void>;
  zetAdmin(userId: string): Promise<void>;
}

export interface AanmeldInvoer {
  userId: string;
  /** email_confirmed_at van Supabase Auth is gezet. */
  emailBevestigd: boolean;
  /** user_metadata.zelf_aangemeld === true: het account kwam via "Account aanmaken", niet via een uitnodiging. */
  zelfAangemeld: boolean;
  /** user_metadata.bureau_naam, ongecontroleerd. */
  bureaunaam: unknown;
}

export type AanmeldUitkomst =
  | { status: 200; uitkomst: "aangemaakt"; agencyId: string }
  | { status: 200; uitkomst: "niet_nodig" }
  | { status: 400 | 403 | 409 | 429; error: string };

export const AANMELD_MELDINGEN = {
  nietBevestigd: "Bevestig eerst je e-mailadres met de link uit de mail.",
  geenAanmelding: "Dit account is niet via Account aanmaken ontstaan. Vraag de beheerder van je bureau om toegang.",
  naam: `Geef je bureau een naam van ${BUREAUNAAM_MIN} tot ${BUREAUNAAM_MAX} tekens.`,
  daggrens: "Er zijn vandaag al veel accounts aangemaakt. Probeer het morgen opnieuw, of mail ons.",
  bezet: "Dit account kan niet automatisch worden ingericht. Neem contact met ons op.",
} as const;

/**
 * Richt het eigen bureau in voor een zelf aangemelde gebruiker. Zie de kop voor de regels. Idempotent: een
 * tweede aanroep geeft "niet_nodig", een aanroep na een halve inrichting maakt hem af.
 */
export async function richtBureauIn(db: AanmeldDb, invoer: AanmeldInvoer, nu: Date = new Date()): Promise<AanmeldUitkomst> {
  if (!invoer.emailBevestigd) return { status: 403, error: AANMELD_MELDINGEN.nietBevestigd };
  const stand = await db.stand(invoer.userId);
  if (stand.isPlatform) return { status: 200, uitkomst: "niet_nodig" };
  const slug = aanmeldSlug(invoer.userId);

  if (stand.rol !== null || stand.bureaus.length > 0) {
    // De enige uitzondering: de eigen halve inrichting (bureau en lidmaatschap staan, de rol nog niet).
    if (stand.rol === null && invoer.zelfAangemeld && stand.bureaus.length === 1) {
      const eigen = await db.bureauOpSlug(slug);
      if (eigen && eigen.id === stand.bureaus[0]) {
        const leden = await db.ledenVan(eigen.id);
        if (leden.every((l) => l === invoer.userId)) {
          await db.zetAdmin(invoer.userId);
          return { status: 200, uitkomst: "aangemaakt", agencyId: eigen.id };
        }
      }
    }
    return { status: 200, uitkomst: "niet_nodig" };
  }

  if (!invoer.zelfAangemeld) return { status: 403, error: AANMELD_MELDINGEN.geenAanmelding };
  const naam = valideerBureaunaam(invoer.bureaunaam);
  if (naam === null) return { status: 400, error: AANMELD_MELDINGEN.naam };
  if ((await db.aanmeldingenSinds(beginUtcDag(nu))) >= MAX_AANMELDINGEN_PER_DAG) {
    return { status: 429, error: AANMELD_MELDINGEN.daggrens };
  }

  let agencyId: string;
  const nieuw = await db.maakBureau({ slug, name: naam });
  if (nieuw === "conflict") {
    // Een eerdere poging maakte het bureau al. Alleen afmaken als het van niemand anders is.
    const eigen = await db.bureauOpSlug(slug);
    if (!eigen) return { status: 409, error: AANMELD_MELDINGEN.bezet };
    const leden = await db.ledenVan(eigen.id);
    if (leden.some((l) => l !== invoer.userId)) return { status: 409, error: AANMELD_MELDINGEN.bezet };
    agencyId = eigen.id;
  } else {
    agencyId = nieuw.id;
  }
  await db.koppel(invoer.userId, agencyId);
  await db.zetAdmin(invoer.userId);
  return { status: 200, uitkomst: "aangemaakt", agencyId };
}

function gooi(wat: string, error: { message: string } | null): void {
  if (error) throw new Error(`${wat}: ${error.message}`);
}

/** De productie-AanmeldDb op de service-rol. Elke fout gooit; de route maakt er een rustige 500 van. */
export function maakAanmeldDb(admin: SupabaseClient): AanmeldDb {
  return {
    async stand(userId) {
      const [rol, bureaus, platform] = await Promise.all([
        admin.from("user_roles").select("role").eq("user_id", userId).maybeSingle(),
        admin.from("user_agencies").select("agency_id").eq("user_id", userId),
        admin.from("platform_beheerders").select("user_id").eq("user_id", userId).maybeSingle(),
      ]);
      gooi("user_roles lezen", rol.error);
      gooi("user_agencies lezen", bureaus.error);
      gooi("platform_beheerders lezen", platform.error);
      return {
        rol: rol.data ? String((rol.data as { role: unknown }).role) : null,
        bureaus: (bureaus.data ?? []).map((r) => String((r as { agency_id: unknown }).agency_id)),
        isPlatform: Boolean(platform.data),
      };
    },
    async bureauOpSlug(slug) {
      const { data, error } = await admin.from("agencies").select("id").eq("slug", slug).maybeSingle();
      gooi("agencies lezen", error);
      return data ? { id: String((data as { id: unknown }).id) } : null;
    },
    async ledenVan(agencyId) {
      const { data, error } = await admin.from("user_agencies").select("user_id").eq("agency_id", agencyId);
      gooi("user_agencies lezen", error);
      return (data ?? []).map((r) => String((r as { user_id: unknown }).user_id));
    },
    async aanmeldingenSinds(isoTijd) {
      const { count, error } = await admin.from("agencies").select("id", { count: "exact", head: true })
        .like("slug", `${AANMELD_SLUG_PREFIX}%`).gte("created_at", isoTijd);
      gooi("agencies tellen", error);
      return count ?? 0;
    },
    async maakBureau(rij) {
      // Alleen slug en name: licentie, whitelabel_actief en llm_maandbudget_eur krijgen de standaard van
      // de tabel (basis, uit, leeg). Een betaalschakelaar zet alleen het platform (lib/auth/betaalschakelaars.ts).
      const { data, error } = await admin.from("agencies").insert({ slug: rij.slug, name: rij.name }).select("id").single();
      if (error && error.code === "23505") return "conflict";
      gooi("agencies aanmaken", error);
      return { id: String((data as { id: unknown }).id) };
    },
    async koppel(userId, agencyId) {
      const { error } = await admin.from("user_agencies")
        .upsert({ user_id: userId, agency_id: agencyId }, { onConflict: "user_id,agency_id", ignoreDuplicates: true });
      gooi("user_agencies schrijven", error);
    },
    async zetAdmin(userId) {
      // insert en geen upsert: een bestaande rol wordt nooit overschreven (richtBureauIn eist dat er geen is).
      // Een gelijktijdige tweede aanroep kan hem net gezet hebben: dan alleen goed als het admin is.
      const { error } = await admin.from("user_roles").insert({ user_id: userId, role: "admin" });
      if (error && error.code === "23505") {
        const { data } = await admin.from("user_roles").select("role").eq("user_id", userId).maybeSingle();
        if ((data as { role?: unknown } | null)?.role === "admin") return;
      }
      gooi("user_roles schrijven", error);
    },
  };
}
