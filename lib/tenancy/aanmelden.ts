// =====================================================================
// Zelf aanmelden: een nieuwe gebruiker krijgt na het bevestigen van zijn e-mailadres een EIGEN bureau,
// met hemzelf als admin. Besluit eigenaar (10 december 2026): "Zorg dat je op de marketing pagina bij
// inlog ook een account kan aanmaken als je die nog niet hebt (en meteen alleen op uitnodiging weg)."
//
// De stappen:
//   1. /login, "Account aanmaken": supabase.auth.signUp met e-mail, wachtwoord en in user_metadata
//      zelf_aangemeld: true en de aanvaarde versie van de voorwaarden (sinds 10 december 2026 geen bureaunaam
//      meer: die vraagt /auth/welkom, alleen als het logisch is; lib/tenancy/aansluiten.ts). Supabase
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
//   - Alleen als de voorwaarden live staan (aanmeldenOpen: juridischePublicatie().voorwaarden, dus pas na het
//     akkoord van de eigenaar op de waarden, VOORWAARDEN.openPuntenBevestigd). Anders 403: er is niets te
//     aanvaarden. De login-pagina toont "Account aanmaken" dan ook niet.
//   - Alleen met de aanvaarde versie gelijk aan VOORWAARDEN.versie (user_metadata.voorwaarden_versie), anders
//     400. user_metadata kan de gebruiker zelf wijzigen (auth.updateUser), en een signUp rechtstreeks tegen de
//     API kan zonder vinkje: daarom eist de SERVER de versie, en legt hij versie en tijdstip vast in
//     voorwaarden_aanvaardingen (migratie 138) VÓÓR er een bureau komt. Zonder die tabel: 500, geen bureau
//     (fail closed). De eerste vastlegging blijft staan (een tweede poging overschrijft niets).
//   - De Foundation-limiet (FOUNDATION_CAP in lib/marketing/foundation-cap.ts): staan er al zoveel bureaus op
//     licentie basis, dan 429. Dezelfde telling als de marketingpagina, zodat "vol" daar ook "vol" hier is.
//   - De daggrens: standaard MAX_AANMELDINGEN_PER_DAG, met AANMELDINGEN_PER_DAG (0 tot 1000; 0 = dicht) door
//     het platform op te heffen of te verlagen (Vercel, zonder deploy van code). Wie tien wegwerpadressen
//     bevestigt, blokkeert anders de rest van de dag elke aanmelding. Tellen en aanmaken zijn twee stappen:
//     twee gelijktijdige aanroepen kunnen samen één bureau boven de grens uitkomen. Dat verschil van één is
//     aanvaard (een slot of een databasefunctie ervoor is meer dan het waard is); hetzelfde geldt voor de
//     Foundation-limiet.
//
// HARDE VOORWAARDE IN SUPABASE: "Confirm email" moet AAN staan (Authentication, Sign In / Providers, Email).
// Staat het uit, dan zet GoTrue email_confirmed_at meteen bij de signUp en is "bevestigd" hierboven geen
// bevestiging meer; de code kan dat verschil niet zien.
//
// Wat er vóór richtBureauIn gebeurt (een open uitnodiging aannemen, de vraag "Hoor je bij <bureau>?", de vraag
// "Hoe heet je bureau?") staat sinds 10 december 2026 in lib/tenancy/aansluiten.ts (beslisAanmelding); de route
// roept richtBureauIn alleen nog aan als er een eigen bureau moet komen, met de naam uit dat scherm. Een adres met
// een eigen bureau kan met migratie 139 gewoon door een ander bureau worden uitgenodigd: het wordt lid van een
// tweede bureau (lib/tenancy/lidmaatschap.ts). Zonder 139 geldt de oude weigering nog (AGENTS.md).
//
// Migratie 138 (voorwaarden_aanvaardingen) is nodig: GEDRAAID op 10 december 2026. agencies.slug is uniek
// (migratie 035), created_at bestaat; user_agencies en user_roles bestaan. De quotumremmen
// (MAX_EERSTE_SYNCS_PER_NACHT, het live-plafond) gelden platformbreed en dus ook voor deze bureaus; daarnaast
// voegt google-automatisch bij een aanmeldbureau hoogstens MAX_GOOGLE_KLANTEN_AANMELDBUREAU klanten toe, en
// staan de AI-analyses dicht tot het platform het bureau vrijgeeft (lib/tenancy/ai-vrijgave.ts).
// =====================================================================

import type { SupabaseClient } from "@supabase/supabase-js";

/** Het voorvoegsel van de slug van een zelf aangemeld bureau. Gevolgd door het gebruikers-id. */
export const AANMELD_SLUG_PREFIX = "aanmelding-";
/** Zoveel nieuwe bureaus per UTC-dag via zelf aanmelden, platformbreed. Daarboven 429. Op te heffen met AANMELDINGEN_PER_DAG. */
export const MAX_AANMELDINGEN_PER_DAG = 10;
/** Hoogstens zoveel Google-klanten voegt google-automatisch toe aan een zelf aangemeld bureau (quotum, A6). */
export const MAX_GOOGLE_KLANTEN_AANMELDBUREAU = 25;

/**
 * Kwam dit account via "Account aanmaken" (signUp), en niet via een uitnodiging? Tweede controle (10 december 2026):
 * zelf_aangemeld staat in user_metadata, en die kan de gebruiker zelf zetten (supabase.auth.updateUser). Een account
 * uit inviteUserByEmail (een uitnodiging, ook een die later werd ingetrokken) kon zich zo "zelf aangemeld" noemen
 * en daarna een eigen bureau inrichten of toegang vragen. invited_at zet Supabase Auth zelf bij een uitnodiging; de
 * gebruiker kan hem niet wissen. Dus: de vlag uit de aanmelding EN geen invited_at.
 *
 * De aanvaarde versie van de voorwaarden (user_metadata.voorwaarden_versie) blijft wat de gebruiker zelf verklaart:
 * bij "Account aanmaken" zet de browser hem na het vinkje, en een gebruiker die hem later met updateUser zet,
 * verklaart hetzelfde. Dat is de aanvaarding zelf, geen slot; de server legt hem vast (migratie 138).
 */
export function isZelfAangemeld(user: { user_metadata?: unknown; invited_at?: string | null }): boolean {
  const meta = (user.user_metadata ?? {}) as Record<string, unknown>;
  return meta.zelf_aangemeld === true && !user.invited_at;
}

/** Is dit de slug van een zelf aangemeld bureau? */
export function isAanmeldBureau(slug: string | null | undefined): boolean {
  return typeof slug === "string" && slug.startsWith(AANMELD_SLUG_PREFIX);
}

/**
 * De daggrens uit de omgeving: AANMELDINGEN_PER_DAG als geheel getal van 0 tot 1000 (0 = aanmelden dicht),
 * anders (leeg, typefout) MAX_AANMELDINGEN_PER_DAG.
 */
export function leesMaxPerDag(waarde: string | undefined): number {
  const t = (waarde ?? "").trim();
  if (!/^\d{1,4}$/.test(t)) return MAX_AANMELDINGEN_PER_DAG;
  const n = Number(t);
  return n <= 1000 ? n : MAX_AANMELDINGEN_PER_DAG;
}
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
  /** Het aantal bureaus op licentie basis (de telling van de Foundation-limiet). */
  bureausOpBasis(): Promise<number>;
  /**
   * Legt de aanvaarding van de voorwaarden vast (voorwaarden_aanvaardingen, migratie 138). Een bestaande rij
   * blijft staan. Gooit bij een fout, ook als de tabel ontbreekt.
   */
  legAanvaardingVast(rij: { userId: string; versie: string; aanvaardOpClient: string | null }): Promise<void>;
  /** Een nieuw bureau; "conflict" als de slug al bestaat. */
  maakBureau(rij: { slug: string; name: string }): Promise<{ id: string } | "conflict">;
  koppel(userId: string, agencyId: string): Promise<void>;
  zetAdmin(userId: string): Promise<void>;
}

export interface AanmeldInvoer {
  userId: string;
  /** email_confirmed_at van Supabase Auth is gezet. */
  emailBevestigd: boolean;
  /** isZelfAangemeld(user): het account kwam via "Account aanmaken", niet via een uitnodiging (geen invited_at). */
  zelfAangemeld: boolean;
  /** user_metadata.bureau_naam, ongecontroleerd. */
  bureaunaam: unknown;
  /** user_metadata.voorwaarden_versie, ongecontroleerd. */
  voorwaardenVersie: unknown;
  /** user_metadata.voorwaarden_aanvaard_op (tijd in de browser), ongecontroleerd; alleen ter informatie. */
  aanvaardOp: unknown;
}

/** Wat de route uit de omgeving en de juridische stand haalt. */
export interface AanmeldKader {
  /** De voorwaarden staan live (juridischePublicatie().voorwaarden). */
  aanmeldenOpen: boolean;
  /** VOORWAARDEN.versie: de versie die aanvaard moet zijn. */
  voorwaardenVersie: string;
  /** leesMaxPerDag(process.env.AANMELDINGEN_PER_DAG). */
  maxPerDag: number;
  /** FOUNDATION_CAP. */
  foundationCap: number;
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
  vol: "Alle gratis plekken zijn op dit moment bezet. Mail ons, dan zetten we je op de lijst.",
  dicht: "Account aanmaken staat op dit moment uit. Mail ons voor toegang.",
  voorwaarden: "Ga akkoord met de huidige voorwaarden: maak het account opnieuw aan via Account aanmaken, of mail ons.",
  bezet: "Dit account kan niet automatisch worden ingericht. Neem contact met ons op.",
} as const;

/**
 * Richt het eigen bureau in voor een zelf aangemelde gebruiker. Zie de kop voor de regels. Idempotent: een
 * tweede aanroep geeft "niet_nodig", een aanroep na een halve inrichting maakt hem af.
 */
export async function richtBureauIn(db: AanmeldDb, invoer: AanmeldInvoer, kader: AanmeldKader, nu: Date = new Date()): Promise<AanmeldUitkomst> {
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
  if (!kader.aanmeldenOpen || kader.maxPerDag <= 0) return { status: 403, error: AANMELD_MELDINGEN.dicht };
  if (typeof invoer.voorwaardenVersie !== "string" || invoer.voorwaardenVersie !== kader.voorwaardenVersie) {
    return { status: 400, error: AANMELD_MELDINGEN.voorwaarden };
  }
  const naam = valideerBureaunaam(invoer.bureaunaam);
  if (naam === null) return { status: 400, error: AANMELD_MELDINGEN.naam };
  if ((await db.aanmeldingenSinds(beginUtcDag(nu))) >= kader.maxPerDag) {
    return { status: 429, error: AANMELD_MELDINGEN.daggrens };
  }
  if ((await db.bureausOpBasis()) >= kader.foundationCap) {
    return { status: 429, error: AANMELD_MELDINGEN.vol };
  }
  // Eerst de aanvaarding vastleggen, dan pas een bureau: zonder bewijs van het vinkje geen overeenkomst
  // (artikel 3 lid 2), dus ook geen bureau.
  const aanvaardOp = typeof invoer.aanvaardOp === "string" && !Number.isNaN(Date.parse(invoer.aanvaardOp)) ? invoer.aanvaardOp : null;
  await db.legAanvaardingVast({ userId: invoer.userId, versie: kader.voorwaardenVersie, aanvaardOpClient: aanvaardOp });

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
    async bureausOpBasis() {
      const { count, error } = await admin.from("agencies").select("id", { count: "exact", head: true }).eq("licentie", "basis");
      gooi("agencies tellen (basis)", error);
      return count ?? 0;
    },
    async legAanvaardingVast(rij) {
      // ignoreDuplicates: de eerste vastlegging blijft het bewijs; vastgelegd_op zet de database (now()).
      const { error } = await admin.from("voorwaarden_aanvaardingen").upsert(
        { user_id: rij.userId, voorwaarden_versie: rij.versie, aanvaard_op_browser: rij.aanvaardOpClient },
        { onConflict: "user_id", ignoreDuplicates: true },
      );
      gooi("voorwaarden_aanvaardingen schrijven", error);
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
