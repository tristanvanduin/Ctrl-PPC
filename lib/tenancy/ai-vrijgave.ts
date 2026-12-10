// =====================================================================
// AI-analyses dicht voor een zelf aangemeld bureau, tot het platform het vrijgeeft (review 10 december 2026,
// punt 3). Zonder deze rem kon iedereen met een zelf aangemaakt account (rol admin, dus analysis:run) op kosten
// van het platform handmatige maand-, week- en tweeweekanalyses, de Second Opinion en de losse analyses
// draaien: alleen AUTOMATISCHE runs kijken naar sops_enabled, en controleerPlafond blokkeert niets zolang
// LLM_MAAND_PLAFOND_EUR niet gezet is. De chat zit al achter de licentie (growth).
//
// De regel: een gebruiker die geen platformbeheerder is en van wie ELK bureau een aanmeldbureau (slug
// "aanmelding-<uid>", lib/tenancy/aanmelden.ts) op licentie basis is, krijgt bij analysis:run een 403 met een
// rustige zin. Vrijgeven doet het platform: de licentie omzetten (een betaalschakelaar, lib/auth/betaalschakelaars.ts,
// alleen het platform), of het bureau een andere slug geven. Een uitgenodigde gebruiker van een bestaand bureau
// merkt niets: zijn bureau is geen aanmeldbureau.
//
// Waar: requireCapability in lib/auth/server.ts (dus ook requireClientAccess, vereisKlantToegangUitBody en
// vereisKlantToegangVoorRij) bij analysis:run, en de rapportroute (POST /api/client-reports, settings:write met
// een AI-samenvatting). Cron-aanroepen met het CRON_SECRET gaan buiten requireCapability om, maar draaien alleen
// voor klanten met sops_enabled, en dat zet bij een aanmeldbureau alleen het platform.
//
// Leesfout (of geen service-rol): 503, fail closed. Een lezing per aanroep, alleen voor wie geen platform is.
// Toets: lib/tenancy/__ai_vrijgave_test.ts.
// =====================================================================

import { getSupabaseAdmin } from "@/lib/supabase-admin";
import { isAanmeldBureau } from "./aanmelden";

export const AI_DICHT_MELDING =
  "AI-analyses staan voor een nieuw bureau nog uit. Mail ons, dan zetten we ze voor je aan.";
const AI_LEESFOUT = "Je rechten konden nu niet worden nagekeken. Probeer het over een paar minuten opnieuw.";

export interface BureauLicentie { slug: string | null; licentie: string | null }

/** Dicht als er minstens één bureau is en elk bureau een aanmeldbureau op licentie basis (of zonder licentie) is. */
export function aiDichtVoorBureaus(bureaus: readonly BureauLicentie[]): boolean {
  if (bureaus.length === 0) return false;
  return bureaus.every((b) => isAanmeldBureau(b.slug) && (b.licentie ?? "basis") === "basis");
}

export type BureauLezer = (agencyIds: string[]) => Promise<BureauLicentie[]>;

const leesBureaus: BureauLezer = async (agencyIds) => {
  const admin = getSupabaseAdmin();
  if (!admin) throw new Error("SUPABASE_SERVICE_ROLE_KEY ontbreekt server-side");
  const { data, error } = await admin.from("agencies").select("slug, licentie").in("id", agencyIds);
  if (error) throw new Error(`agencies lezen: ${error.message}`);
  return ((data ?? []) as { slug: unknown; licentie: unknown }[]).map((r) => ({
    slug: typeof r.slug === "string" ? r.slug : null,
    licentie: typeof r.licentie === "string" ? r.licentie : null,
  }));
};

/** Een 403 als de AI voor deze gebruiker dicht is, een 503 bij een leesfout, anders null. */
export async function aiWeigering(
  user: { isPlatform: boolean; agencyIds: string[] },
  lees: BureauLezer = leesBureaus,
): Promise<Response | null> {
  if (user.isPlatform || user.agencyIds.length === 0) return null;
  let bureaus: BureauLicentie[];
  try {
    bureaus = await lees(user.agencyIds);
  } catch (e) {
    console.error("[ai-vrijgave]", e instanceof Error ? e.message : e);
    return Response.json({ error: AI_LEESFOUT }, { status: 503 });
  }
  return aiDichtVoorBureaus(bureaus) ? Response.json({ error: AI_DICHT_MELDING }, { status: 403 }) : null;
}
