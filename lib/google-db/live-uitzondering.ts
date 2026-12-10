// De ENIGE live Google-lezingen die een gebruiker nog kan starten buiten koppelen en syncen (10 december 2026).
// Al het andere (dashboard, bel, Vandaag, Portfolio, rapporten, analyses, Code Rood, God View) leest uit de database
// die de nachtsync vult; lib/google-db/__geen_live_lezing_test.ts faalt op een nieuwe live getter buiten de lijst.
//
// Hier: de vier instellingen van de Second Opinion die niet in de database staan (locatietargeting, URL-uitbreiding
// van PMax, geoptimaliseerde targeting per advertentiegroep, frequentielimiet). Samen 5 operaties (de locatie kost er
// 2: criteria en namen). Ze gaan:
//   - onder het dagplafond van lib/sync/quotum.ts (LIVE_PLAFOND_PER_QUOTUMDAG), nooit in het venster van de nachtsync;
//   - hooguit één keer per klant per quotumdag (eensPerDag). Een tweede audit dezelfde dag leest de stand van de
//     eerste uit second_opinion_runs.context.liveInstellingen (de "cache": vastgelegd in de run zelf, geen nieuwe tabel);
//   - zonder stand: de audit zet die punten op "Niet beoordeeld" met de reden, nooit een ruwe Google-fout.
// "Verbinding testen" (lib/tenancy/google-accountlijst.ts) gaat langs hetzelfde plafond.

import type { SupabaseClient } from "@supabase/supabase-js";
import {
  getCampaignLocationTargets,
  getPMaxUrlExpansionSettings,
  getAdGroupTargetingSettings,
  getCampaignFrequencyCaps,
  type GoogleAdsCredentials,
  type CampaignLocationTarget,
  type PMaxUrlExpansionInfo,
  type AdGroupTargetingInfo,
  type FrequencyCapInfo,
} from "@/lib/api/google-ads";
import { withFetchFailures, type FetchFailure } from "@/lib/api/fetch-failures";
import { metLivePlafond } from "@/lib/sync/live-plafond";
import { quotumDagStart } from "@/lib/sync/quotum";

/** Wat één live lezing van de audit-instellingen kost: locatie 2, URL-uitbreiding 1, targeting 1, frequentie 1. */
export const AUDIT_INSTELLINGEN_OPERATIES = 5;

export interface AuditLiveInstellingen {
  opgehaaldOp: string;
  locatie: CampaignLocationTarget[];
  urlUitbreiding: PMaxUrlExpansionInfo[];
  targeting: AdGroupTargetingInfo[];
  frequentie: FrequencyCapInfo[];
  /** Per onderdeel de fout van Google (kort), als dat onderdeel faalde. */
  fouten: Partial<Record<"locatie" | "urlUitbreiding" | "targeting" | "frequentie", string>>;
}

export interface AuditInstellingenGetters {
  getCampaignLocationTargets: typeof getCampaignLocationTargets;
  getPMaxUrlExpansionSettings: typeof getPMaxUrlExpansionSettings;
  getAdGroupTargetingSettings: typeof getAdGroupTargetingSettings;
  getCampaignFrequencyCaps: typeof getCampaignFrequencyCaps;
}

const ECHTE_GETTERS: AuditInstellingenGetters = { getCampaignLocationTargets, getPMaxUrlExpansionSettings, getAdGroupTargetingSettings, getCampaignFrequencyCaps };

/** Waarom er geen stand is, in gewone taal (komt als detail bij de bron en dus bij "Niet beoordeeld"). */
export function redenZonderStand(reden: string): string {
  switch (reden) {
    case "nachtsync": return "vandaag nog niet live opgehaald: de dagelijkse synchronisatie gaat voor (tot ~10:30 Nederlandse tijd)";
    case "plafond": return "vandaag niet live opgehaald: het dagelijkse aantal opvragingen bij Google is bereikt";
    case "vandaag_al": return "vandaag al live opgehaald, maar de stand van die run is niet terug te vinden";
    case "teller": return "niet live opgehaald: de teller van het dagplafond is nu niet leesbaar";
    default: return "niet live opgehaald";
  }
}

async function deel<T>(f: () => Promise<T[]>): Promise<{ result: T[]; fout: string | null }> {
  try {
    const { result, failures } = await withFetchFailures(f);
    return { result, fout: failures.length > 0 ? (failures[0] as FetchFailure).message : null };
  } catch (e) {
    return { result: [], fout: e instanceof Error ? e.message : String(e) };
  }
}

/** De stand van een eerdere audit van deze klant in dezelfde quotumdag, of null. */
export async function eerdereAuditStand(sb: SupabaseClient, clientId: string, nuMs: number): Promise<AuditLiveInstellingen | null> {
  const { data, error } = await sb.from("second_opinion_runs")
    .select("context, created_at")
    .eq("client_id", clientId)
    .gte("created_at", new Date(quotumDagStart(nuMs)).toISOString())
    .order("created_at", { ascending: false })
    .limit(10);
  if (error || !Array.isArray(data)) return null;
  for (const r of data as { context?: { liveInstellingen?: AuditLiveInstellingen } | null }[]) {
    if (r.context?.liveInstellingen) return r.context.liveInstellingen;
  }
  return null;
}

/**
 * De vier audit-instellingen: live (onder het plafond, één keer per klant per quotumdag) of de stand van een eerdere
 * audit van vandaag. `stand: null` met een reden als geen van beide kan.
 */
export async function leesAuditInstellingen(
  sb: SupabaseClient,
  clientId: string,
  k: { credentials: GoogleAdsCredentials; customerId: string },
  opts: { getters?: Partial<AuditInstellingenGetters>; plafond?: typeof metLivePlafond; nuMs?: number } = {},
): Promise<{ stand: AuditLiveInstellingen; bron: "live" | "eerdere_audit" } | { stand: null; reden: string }> {
  const nuMs = opts.nuMs ?? Date.now();
  const g = { ...ECHTE_GETTERS, ...opts.getters };
  const uit = await (opts.plafond ?? metLivePlafond)(
    sb,
    { soort: "second_opinion_instellingen", operaties: AUDIT_INSTELLINGEN_OPERATIES, sleutel: clientId, eensPerDag: true, nuMs },
    async () => {
      const [locatie, urlUitbreiding, targeting, frequentie] = await Promise.all([
        deel(() => g.getCampaignLocationTargets(k.credentials, k.customerId)),
        deel(() => g.getPMaxUrlExpansionSettings(k.credentials, k.customerId)),
        deel(() => g.getAdGroupTargetingSettings(k.credentials, k.customerId)),
        deel(() => g.getCampaignFrequencyCaps(k.credentials, k.customerId)),
      ]);
      const fouten: AuditLiveInstellingen["fouten"] = {};
      if (locatie.fout) fouten.locatie = locatie.fout;
      if (urlUitbreiding.fout) fouten.urlUitbreiding = urlUitbreiding.fout;
      if (targeting.fout) fouten.targeting = targeting.fout;
      if (frequentie.fout) fouten.frequentie = frequentie.fout;
      return {
        opgehaaldOp: new Date(nuMs).toISOString(),
        locatie: locatie.result, urlUitbreiding: urlUitbreiding.result, targeting: targeting.result, frequentie: frequentie.result,
        fouten,
      } satisfies AuditLiveInstellingen;
    },
  );
  if (uit.ok) return { stand: uit.waarde, bron: "live" };
  if (uit.reden === "vandaag_al" || uit.reden === "plafond" || uit.reden === "nachtsync") {
    const eerder = await eerdereAuditStand(sb, clientId, nuMs);
    if (eerder) return { stand: eerder, bron: "eerdere_audit" };
  }
  return { stand: null, reden: uit.reden === "google" ? "niet live opgehaald: Google gaf een fout" : redenZonderStand(uit.reden) };
}
