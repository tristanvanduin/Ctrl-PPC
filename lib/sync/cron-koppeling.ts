// Welke accounts de nachtsync OVERSLAAT omdat hun bureau niet gekoppeld is.
//
// WAAROM (7 december 2026). /api/sync/cron probeerde elke nacht alle 70 Google Ads-accounts van
// het eigen bureau, en elk faalde op "geen credentials": 1.680 failed-rijen in sync_runs sinds
// 14 november, allemaal dezelfde reden. Dat is geen storing maar een toestand (agency_connections
// is leeg), en een tabel die elke nacht 70 keer "failed" zegt over iets wat je al weet, verstopt de
// ene echte fout die er tussen komt te staan.
//
// DE REGEL. Een account wordt overgeslagen als zijn bureau voor die provider GEEN actieve
// koppeling met token heeft (agency_connections: status 'actief' en token_ref gezet) EN de
// omgeving geen terugval-token voor die provider heeft. Overgeslagen is geen sync_run en geen
// failed-run; de cron noemt het per bureau in zijn antwoord en in het log, met het aantal.
//
// WAT EEN ECHTE FOUT BLIJFT:
//   - Een bureau MET koppeling waarvan de sync faalt (kluis leeg, token kapot, API-fout): die loopt
//     de gewone weg en schrijft zijn failed-run zoals voorheen.
//   - agency_connections of accounts niet leesbaar: dan slaat de cron NIETS over (fail-open naar
//     het oude gedrag). Een leesfout mag nooit lezen als "niemand is gekoppeld": dan zou een
//     storing van de koppelingstabel de hele nachtsync stil laten verdwijnen.
//
// WAT DE GEBRUIKER ZIET. client_sync_status krijgt voor een overgeslagen Google-account
// last_sync_status en freshness_status 'niet_gekoppeld' (noteerNietGekoppeld). last_sync_at blijft
// staan: er heeft geen run gedraaid. De badge (components/dashboard/sync-status-badge.tsx) toont dan
// "Niet gekoppeld" in plaats van een versheid uit de klok, en checkDataFreshness
// (lib/sync/freshness.ts) zegt dat de data niet meer wordt bijgewerkt. Voorheen zette het
// failed-spoor last_sync_at elke nacht op nu, en rekende de badge zonder datastand daaruit
// "Data actueel" -- een account dat niets synct, groen.
//
// Meta, LinkedIn en Microsoft: de cron draait alleen klanten MET een kanaalkoppeling
// (*_connections, niet disabled). Heeft hun bureau voor dat kanaal geen koppeling en de omgeving
// geen terugval-token, dan zou de run "geen_credentials" geven en een failed-rij schrijven; ook die
// slaat de cron nu over, met dezelfde telling per bureau. Een kanaal heeft geen client_sync_status;
// zijn datastand leest last_sync_at op de koppelingsrij, en die wordt alleen bij een GESLAAGDE run
// gezet (lib/sync/kanaal-runs.ts), dus een overgeslagen kanaal oogt nooit vers.

import type { SupabaseClient } from "@supabase/supabase-js";
import type { Provider } from "@/lib/tenancy/koppelingen";
import type { SyncKanaal } from "./kanaal-runs";
import { eis } from "@/lib/analysis/db-veilig";
import { logger } from "@/lib/logger";

const log = logger.child("cron-koppeling");

export type CronBron = "google" | SyncKanaal;

/** Provider in agency_connections en de omgevingsvariabele met het terugval-token, per bron. */
export const KOPPELING_VAN_BRON: Record<CronBron, { provider: Provider; terugvalToken: string; naam: string }> = {
  google: { provider: "google_ads", terugvalToken: "GOOGLE_ADS_REFRESH_TOKEN", naam: "Google Ads" },
  meta: { provider: "meta", terugvalToken: "META_ADS_ACCESS_TOKEN", naam: "Meta" },
  linkedin: { provider: "linkedin", terugvalToken: "LINKEDIN_REFRESH_TOKEN", naam: "LinkedIn" },
  microsoft: { provider: "microsoft_ads", terugvalToken: "MICROSOFT_ADS_REFRESH_TOKEN", naam: "Microsoft Ads" },
};

export const ZONDER_BUREAU = "(geen bureau)";

/** De waarde in client_sync_status.last_sync_status/freshness_status voor een overgeslagen account. */
export const NIET_GEKOPPELD = "niet_gekoppeld";

/**
 * De actieve koppelingen als set van "agency_id|provider". Null als de tabel niet te lezen is:
 * dan weet de cron niet wie gekoppeld is en slaat hij niemand over.
 */
export async function leesActieveKoppelingen(supabase: SupabaseClient): Promise<Set<string> | null> {
  try {
    const res = await supabase.from("agency_connections").select("agency_id, provider, status, token_ref").limit(5000);
    const rijen = eis(res, "agency_connections (nachtsync)") as { agency_id: unknown; provider: unknown; status: unknown; token_ref: unknown }[];
    const set = new Set<string>();
    for (const r of rijen) {
      if (r.status === "actief" && r.token_ref != null && r.agency_id) set.add(`${String(r.agency_id)}|${String(r.provider)}`);
    }
    return set;
  } catch (e) {
    log.error(`agency_connections niet gelezen; de nachtsync slaat niemand over: ${e instanceof Error ? e.message : String(e)}`);
    return null;
  }
}

/** Het bureau per klant voor de kanaalparen. Null bij een leesfout (dan niets overslaan). */
export async function leesBureauPerKlant(supabase: SupabaseClient, clientIds: readonly string[]): Promise<Map<string, string | null> | null> {
  if (clientIds.length === 0) return new Map();
  try {
    const res = await supabase.from("accounts").select("client_id, agency_id").in("client_id", [...new Set(clientIds)]).limit(5000);
    const rijen = eis(res, "accounts (bureau per klant, nachtsync)") as { client_id: unknown; agency_id: unknown }[];
    const map = new Map<string, string | null>();
    for (const r of rijen) map.set(String(r.client_id ?? ""), r.agency_id ? String(r.agency_id) : null);
    return map;
  } catch (e) {
    log.error(`accounts niet gelezen; de kanaalsync slaat niemand over: ${e instanceof Error ? e.message : String(e)}`);
    return null;
  }
}

/** Heeft dit bureau voor deze bron een actieve koppeling, of de omgeving een terugval-token? */
export function heeftKoppelingOfTerugval(
  actief: ReadonlySet<string>,
  agencyId: string | null,
  bron: CronBron,
  env: Readonly<Record<string, string | undefined>> = process.env
): boolean {
  const { provider, terugvalToken } = KOPPELING_VAN_BRON[bron];
  if (agencyId && actief.has(`${agencyId}|${provider}`)) return true;
  return !!(env[terugvalToken] ?? "").trim();
}

export interface Splitsing<T> {
  draaien: T[];
  /** Per bureau de overgeslagen items. Leeg als `actief` null was (leesfout: niets overslaan). */
  overgeslagen: Map<string, T[]>;
}

/** Verdeelt de items in wat draait en wat overgeslagen wordt, per bureau gegroepeerd. */
export function splitsOpKoppeling<T>(
  items: readonly T[],
  bureauVan: (item: T) => string | null | undefined,
  bron: CronBron,
  actief: ReadonlySet<string> | null,
  env: Readonly<Record<string, string | undefined>> = process.env
): Splitsing<T> {
  const draaien: T[] = [];
  const overgeslagen = new Map<string, T[]>();
  for (const item of items) {
    const agencyId = bureauVan(item) ?? null;
    if (actief === null || heeftKoppelingOfTerugval(actief, agencyId, bron, env)) {
      draaien.push(item);
      continue;
    }
    const sleutel = agencyId ?? ZONDER_BUREAU;
    const lijst = overgeslagen.get(sleutel) ?? [];
    lijst.push(item);
    overgeslagen.set(sleutel, lijst);
  }
  return { draaien, overgeslagen };
}

export interface OvergeslagenBureau {
  bron: CronBron;
  agencyId: string;
  accounts: number;
  regel: string;
}

/** Eén regel per bureau, voor het cron-antwoord en het log. Nooit een regel per account. */
export function overgeslagenPerBureau<T>(bron: CronBron, overgeslagen: ReadonlyMap<string, readonly T[]>): OvergeslagenBureau[] {
  const { naam } = KOPPELING_VAN_BRON[bron];
  return [...overgeslagen.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([agencyId, items]) => ({
      bron,
      agencyId,
      accounts: items.length,
      regel: `overgeslagen: geen koppeling -- ${naam}, bureau ${agencyId}: ${items.length} ${items.length === 1 ? "account" : "accounts"} (geen actieve koppeling in agency_connections, geen terugval-token)`,
    }));
}

/**
 * Zet client_sync_status van overgeslagen Google-accounts op 'niet_gekoppeld', in één upsert.
 * last_sync_at en last_successful_sync_at blijven staan: er heeft geen run gedraaid, en de laatste
 * geslaagde sync was waar. Faalt zacht, maar zegt of het lukte.
 */
export async function noteerNietGekoppeld(
  supabase: SupabaseClient,
  clientIds: readonly string[]
): Promise<{ ok: boolean; fout: string | null }> {
  if (clientIds.length === 0) return { ok: true, fout: null };
  const nu = new Date().toISOString();
  const rijen = [...new Set(clientIds)].map((client_id) => ({
    client_id,
    last_sync_status: NIET_GEKOPPELD,
    freshness_status: NIET_GEKOPPELD,
    updated_at: nu,
  }));
  const res = await supabase.from("client_sync_status").upsert(rijen, { onConflict: "client_id" });
  if (res.error) {
    log.error(`client_sync_status 'niet_gekoppeld' niet geschreven (${rijen.length} accounts): ${res.error.message}`);
    return { ok: false, fout: res.error.message };
  }
  return { ok: true, fout: null };
}
