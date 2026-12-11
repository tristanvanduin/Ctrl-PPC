// Welke accounts de nachtsync OVERSLAAT omdat hun bureau niet gekoppeld is.
//
// WAAROM (7 december 2026). /api/sync/cron probeerde elke nacht alle 70 Google Ads-accounts van
// het eigen bureau, en elk faalde op "geen credentials": 1.680 failed-rijen in sync_runs sinds
// 14 november, allemaal dezelfde reden. Dat is geen storing maar een toestand (agency_connections
// is leeg), en een tabel die elke nacht 70 keer "failed" zegt over iets wat je al weet, verstopt de
// ene echte fout die er tussen komt te staan.
//
// DE REGEL. Een account wordt overgeslagen als zijn bureau voor die provider GEEN koppeling heeft
// (geen rij in agency_connections, of een rij op 'ingetrokken') EN de omgeving geen terugval-token
// voor die provider heeft. Voor Google telt sinds 8 december 2026 alleen de koppeling: het
// omgevingstoken leest de app niet meer (lib/tenancy/credentials.ts). Een KAPOTTE koppeling ('fout', 'verlopen', 'actief' zonder token) wordt
// niet overgeslagen: zie leesKoppelingStanden. Overgeslagen is geen sync_run en geen
// failed-run; de cron noemt het per bureau in zijn antwoord en in het log, met het aantal.
//
// WAT EEN ECHTE FOUT BLIJFT:
//   - Een bureau MET koppeling waarvan de sync faalt (kluis leeg, koppeling op 'fout' of 'verlopen',
//     API-fout): die loopt de gewone weg en schrijft zijn failed-run zoals voorheen, met een reden
//     die zegt wat er kapot is (redenZonderCredentials), en telt mee voor de stilstandmelding.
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

/**
 * Provider in agency_connections en de omgevingsvariabele met het terugval-token, per bron. Google
 * heeft er sinds 8 december 2026 geen (null): het token van het platform leest de app niet meer
 * (lib/tenancy/credentials.ts), dus een Google-account van een bureau zonder (of met een ingetrokken)
 * koppeling wordt overgeslagen, ook met GOOGLE_ADS_REFRESH_TOKEN in de omgeving. Meta, LinkedIn en Microsoft sinds
 * 11 december 2026 ook niet meer (lib/tenancy/kanaal-credentials.ts, "Geen terugval op de omgeving"): het veld blijft
 * voor de vorm, overal null.
 */
export const KOPPELING_VAN_BRON: Record<CronBron, { provider: Provider; terugvalToken: string | null; naam: string }> = {
  google: { provider: "google_ads", terugvalToken: null, naam: "Google Ads" },
  meta: { provider: "meta", terugvalToken: null, naam: "Meta" },
  linkedin: { provider: "linkedin", terugvalToken: null, naam: "LinkedIn" },
  microsoft: { provider: "microsoft_ads", terugvalToken: null, naam: "Microsoft Ads" },
};

export const ZONDER_BUREAU = "(geen bureau)";

/** De waarde in client_sync_status.last_sync_status/freshness_status voor een overgeslagen account. */
export const NIET_GEKOPPELD = "niet_gekoppeld";

/** De stand van een koppelingsrij, zonder het geheim. */
export interface KoppelingStand {
  status: string;
  heeftToken: boolean;
  lastError: string | null;
}

/**
 * De koppelingen per "agency_id|provider" die de cron NIET mag overslaan: elke rij behalve
 * 'ingetrokken'. Dus ook 'fout', 'verlopen' en 'actief' zonder token_ref. Null als de tabel niet
 * te lezen is: dan weet de cron niet wie gekoppeld is en slaat hij niemand over.
 *
 * Waarom een kapotte koppeling niet overgeslagen wordt: een herkoppeling die mislukt, zet de rij op
 * 'fout' (markeerKoppelingFout) met token_ref nog gezet. Telde die als "geen koppeling", dan sloeg
 * de cron alle accounts van dat bureau stil over: geen failed-run, geen stilstandmelding, en de
 * badge zei "Niet gekoppeld" alsof er nooit een koppeling was. Juist een koppeling die stukgaat
 * hoort zichtbaar te zijn. Zo'n account loopt de gewone weg, krijgt een failed-run met de status en
 * last_error als reden (redenZonderCredentials), en telt mee voor meldSyncStilstand.
 *
 * Alleen 'ingetrokken' (bewust ontkoppeld, of het verwijderverzoek van Meta) en geen rij gelden als
 * niet gekoppeld: dat is een toestand die het bureau zelf koos.
 */
export async function leesKoppelingStanden(supabase: SupabaseClient): Promise<Map<string, KoppelingStand> | null> {
  try {
    const res = await supabase.from("agency_connections").select("agency_id, provider, status, token_ref, last_error").limit(5000);
    const rijen = eis(res, "agency_connections (nachtsync)") as {
      agency_id: unknown; provider: unknown; status: unknown; token_ref: unknown; last_error: unknown;
    }[];
    const standen = new Map<string, KoppelingStand>();
    for (const r of rijen) {
      if (!r.agency_id || r.status === "ingetrokken") continue;
      standen.set(`${String(r.agency_id)}|${String(r.provider)}`, {
        status: r.status == null ? "onbekend" : String(r.status),
        heeftToken: r.token_ref != null,
        lastError: r.last_error == null ? null : String(r.last_error),
      });
    }
    return standen;
  } catch (e) {
    log.error(`agency_connections niet gelezen; de nachtsync slaat niemand over: ${e instanceof Error ? e.message : String(e)}`);
    return null;
  }
}

/**
 * De reden voor een failed-run als er voor een account dat NIET is overgeslagen toch geen
 * credentials zijn. De tekst volgt uit wat de cron weet, zodat wie de logs leest de goede kant op
 * zoekt:
 *   - standen null (leesfout, niemand overgeslagen): neutraal, want het kan ook "nooit gekoppeld" zijn;
 *   - een kapotte koppeling: de status en de laatste fout, met "opnieuw koppelen";
 *   - een actieve koppeling met token_ref terwijl de product-sleutels er wel zijn (Google: OAuth client
 *     id en secret; de developer token telt niet meer mee, door Google uitgefaseerd): de kluis
 *     gaf geen bruikbaar token, en dat is een kapotte koppeling (R19, leesBureauToken): "opnieuw
 *     koppelen", zodat de statusrij toegang_verlopen wordt en niet een gewone failed;
 *   - anders (een terugval-token, of de product-sleutels ontbreken): de kluis of de omgeving is
 *     onvolledig. Zonder product-sleutels is opnieuw koppelen NIET de oplossing, dus daar geen
 *     "opnieuw koppelen".
 */
export function redenZonderCredentials(
  standen: ReadonlyMap<string, KoppelingStand> | null,
  agencyId: string | null,
  bron: CronBron,
  env: Record<string, string | undefined> = process.env
): string {
  const { provider, naam, terugvalToken } = KOPPELING_VAN_BRON[bron];
  if (standen === null) {
    return terugvalToken === null
      ? `geen credentials: geen actieve ${naam}-koppeling, of de kluis is onvolledig (agency_connections was niet leesbaar)`
      : `geen credentials: geen actieve ${naam}-koppeling of terugval-token, of de kluis/omgeving is onvolledig (agency_connections was niet leesbaar)`;
  }
  const stand = agencyId ? standen.get(`${agencyId}|${provider}`) : undefined;
  if (stand && !(stand.status === "actief" && stand.heeftToken)) {
    const zonderToken = stand.heeftToken ? "" : " zonder token";
    const fout = stand.lastError ? `: ${stand.lastError.slice(0, 300)}` : "";
    return `geen credentials: de ${naam}-koppeling van dit bureau staat op '${stand.status}'${zonderToken}${fout}; opnieuw koppelen`;
  }
  const productCompleet = bron === "google" && ["GOOGLE_ADS_CLIENT_ID", "GOOGLE_ADS_CLIENT_SECRET"].every((k) => !!(env[k] ?? "").trim());
  if (stand && productCompleet) {
    return `geen credentials: de ${naam}-koppeling van dit bureau staat op 'actief', maar de kluis geeft geen bruikbaar token; opnieuw koppelen`;
  }
  return terugvalToken === null
    ? `geen credentials: er is een ${naam}-koppeling, maar de credentials zijn niet samen te stellen (kluis leeg, of de product-sleutels ontbreken in de omgeving)`
    : `geen credentials: er is een ${naam}-koppeling of terugval-token, maar de credentials zijn niet samen te stellen (kluis leeg, of de product-sleutels ontbreken in de omgeving)`;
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

/**
 * Heeft dit bureau voor deze bron een koppeling die niet is ingetrokken (ook een kapotte: zie
 * leesKoppelingStanden), of de omgeving een terugval-token?
 */
export function heeftKoppelingOfTerugval(
  actief: ReadonlyMap<string, KoppelingStand>,
  agencyId: string | null,
  bron: CronBron,
  env: Readonly<Record<string, string | undefined>> = process.env
): boolean {
  const { provider, terugvalToken } = KOPPELING_VAN_BRON[bron];
  if (agencyId && actief.has(`${agencyId}|${provider}`)) return true;
  // Google: alleen de koppeling telt (geen terugval-token meer).
  if (terugvalToken === null) return false;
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
  actief: ReadonlyMap<string, KoppelingStand> | null,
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
  const { naam, terugvalToken } = KOPPELING_VAN_BRON[bron];
  const zonderTerugval = terugvalToken === null ? "" : ", geen terugval-token";
  return [...overgeslagen.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([agencyId, items]) => ({
      bron,
      agencyId,
      accounts: items.length,
      regel: `overgeslagen: geen koppeling -- ${naam}, bureau ${agencyId}: ${items.length} ${items.length === 1 ? "account" : "accounts"} (geen of een ingetrokken koppeling in agency_connections${zonderTerugval})`,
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
