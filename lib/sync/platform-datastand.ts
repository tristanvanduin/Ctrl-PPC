// De datastand per klant voor de PLATFORMBEHEERDER: de meldingenbel en het blok "Datastand per klant" in
// Beheer (besluit eigenaar 10 december 2026). Gebruikers zien geen syncstatus meer (status-rij.tsx); dan
// moet iemand anders het wel zien als een sync mislukt of een kanaal stil valt, en dat is de beheerder.
//
// Geen nieuwe tabel: alles komt uit wat de syncs al schrijven.
//   Google    client_sync_status (laatste run, status, laatste geslaagde) en de sync_runs-rij van de
//             laatste run (de foutregel), voor elke actieve Google-klant (synckandidaten, zoals de nachtsync).
//   Kanalen   meta_/linkedin_/microsoft_connections (status, last_sync_at = laatste GESLAAGDE sync,
//             last_error), elke koppeling die niet op "disabled" staat.
// Een probleem is:
//   - de laatste Google-run mislukt (failed), onvolledig (partial) of op een verlopen toegang;
//   - geen geslaagde sync in de laatste VERS_UREN (36) uur, of nog nooit, voor Google of een kanaal;
//   - een kanaalkoppeling met een foutregel of op "expired".
//   - een kanaalkoppeling waarbij de wekelijkse domeincontrole een afwijking vond (kanaal_koppelingen.controle_afwijking,
//     migratie 137; lib/kanaal-koppelen/domeincontrole.ts): de advertenties gaan naar een ander domein dan dat van
//     de klant, of het account staat niet meer in de catalogus. Zonder migratie 137: niets.
// Demo- en toetsklanten tellen niet mee (die syncen niet).

import type { SupabaseClient } from "@supabase/supabase-js";
import { synckandidaten } from "@/lib/tenancy/klanten";

export const VERS_UREN = 36;
export const KANAAL_TABELLEN = ["meta", "linkedin", "microsoft"] as const;
export type SyncKanaal = "google" | (typeof KANAAL_TABELLEN)[number];

export interface KlantSyncRegel {
  clientId: string;
  naam: string;
  kanaal: SyncKanaal;
  /** De laatste run (Google) of de laatste geslaagde sync (kanalen); ISO of null. */
  laatsteSync: string | null;
  /** De laatste GESLAAGDE sync; ISO of null. */
  laatsteGeslaagd: string | null;
  /** success, partial, failed, toegang_verlopen, ... (Google) of de koppelingsstatus (kanalen). */
  status: string | null;
  /** De foutregel van de laatste run of koppeling, ingekort; null zonder fout. */
  fout: string | null;
  /** Wat er mis is in één zin, of null als alles in orde is. */
  probleem: string | null;
}

function urenGeleden(iso: string | null, nu: number): number | null {
  if (!iso) return null;
  const t = Date.parse(iso);
  return Number.isFinite(t) ? (nu - t) / 3_600_000 : null;
}

/** Een foutregel als één korte regel: geen JSON, geen stapel, hoogstens 200 tekens. */
export function korteFout(v: unknown): string | null {
  if (typeof v !== "string" || !v.trim()) return null;
  const regel = v.replace(/\s+/g, " ").trim();
  return regel.length > 200 ? `${regel.slice(0, 197)}...` : regel;
}

/** Het oordeel over één regel. Puur. */
export function beoordeelSyncRegel(r: Omit<KlantSyncRegel, "probleem">, nu: number): string | null {
  const naam = r.kanaal === "google" ? "Google-sync" : `${r.kanaal[0].toUpperCase()}${r.kanaal.slice(1)}-sync`;
  if (r.kanaal === "google") {
    if (r.status === "failed") return `Laatste ${naam} mislukt`;
    if (r.status === "toegang_verlopen") return `Laatste ${naam} mislukt: toegang verlopen`;
    if (r.status === "partial") return `Laatste ${naam} onvolledig`;
  } else {
    if (r.status === "expired") return `${naam}: toegang verlopen`;
  }
  const uren = urenGeleden(r.laatsteGeslaagd, nu);
  if (uren === null) return `${naam}: nog nooit geslaagd`;
  if (uren > VERS_UREN) return `${naam}: ${Math.floor(uren)} uur geen verse data`;
  if (r.kanaal !== "google" && r.fout) return `${naam}: fout bij de laatste poging`;
  return null;
}

function telt(clientId: string): boolean {
  return !clientId.startsWith("demo-") && !clientId.startsWith("toets-");
}

/** Leest alle regels, platformbreed. Gooit bij een leesfout (de route maakt er een 500 van). */
export async function leesPlatformDatastand(db: SupabaseClient, nu: number = Date.now()): Promise<KlantSyncRegel[]> {
  const google = (await synckandidaten(db, { bron: "google-ads", alleenActief: true })).filter((k) => telt(k.clientId));
  const ids = google.map((k) => k.clientId);
  const namen = new Map(google.map((k) => [k.clientId, k.naam]));

  const status = ids.length > 0
    ? await db.from("client_sync_status").select("client_id, last_sync_at, last_sync_status, last_successful_sync_at, last_sync_run_id").in("client_id", ids).limit(5000)
    : { data: [], error: null };
  if (status.error) throw new Error(`client_sync_status: ${status.error.message}`);
  const statusRijen = (status.data ?? []) as Array<Record<string, unknown>>;
  const runIds = statusRijen.map((r) => r.last_sync_run_id).filter((v): v is string => typeof v === "string" && v !== "");
  const runs = runIds.length > 0
    ? await db.from("sync_runs").select("id, error_summary").in("id", runIds).limit(5000)
    : { data: [], error: null };
  if (runs.error) throw new Error(`sync_runs: ${runs.error.message}`);
  const foutVanRun = new Map(((runs.data ?? []) as Array<Record<string, unknown>>).map((r) => [String(r.id), korteFout(r.error_summary)]));
  const perKlant = new Map(statusRijen.map((r) => [String(r.client_id), r]));

  const uit: KlantSyncRegel[] = [];
  for (const id of ids) {
    const r = perKlant.get(id);
    const s = (v: unknown) => (typeof v === "string" && v !== "" ? v : null);
    const basis = {
      clientId: id, naam: namen.get(id) ?? id, kanaal: "google" as const,
      laatsteSync: s(r?.last_sync_at), laatsteGeslaagd: s(r?.last_successful_sync_at), status: s(r?.last_sync_status),
      fout: r?.last_sync_run_id ? foutVanRun.get(String(r.last_sync_run_id)) ?? null : null,
    };
    uit.push({ ...basis, probleem: beoordeelSyncRegel(basis, nu) });
  }

  for (const kanaal of KANAAL_TABELLEN) {
    const res = await db.from(`${kanaal}_connections`).select("client_id, status, last_sync_at, last_error").limit(5000);
    if (res.error) throw new Error(`${kanaal}_connections: ${res.error.message}`);
    for (const r of (res.data ?? []) as Array<Record<string, unknown>>) {
      const id = String(r.client_id ?? "");
      if (!id || !telt(id) || r.status === "disabled") continue;
      const laatste = typeof r.last_sync_at === "string" && r.last_sync_at ? r.last_sync_at : null;
      const basis = {
        clientId: id, naam: namen.get(id) ?? id, kanaal,
        laatsteSync: laatste, laatsteGeslaagd: laatste, status: typeof r.status === "string" ? r.status : null, fout: korteFout(r.last_error),
      };
      uit.push({ ...basis, probleem: beoordeelSyncRegel(basis, nu) });
    }
  }
  // De domeincontrole van de kanaalkoppelingen (migratie 137). Een afwijking is een probleem, ook als de sync zelf in
  // orde is; zonder 137 (42P01) is er niets te melden.
  const controle = await db.from("kanaal_koppelingen").select("client_id, platform, controle_afwijking")
    .eq("stand", "gekoppeld").not("controle_afwijking", "is", null).order("client_id").limit(5000);
  if (controle.error && !/42P01|does not exist|schema cache/i.test(`${(controle.error as { code?: string }).code ?? ""} ${controle.error.message}`)) {
    throw new Error(`kanaal_koppelingen: ${controle.error.message}`);
  }
  for (const r of (controle.error ? [] : (controle.data ?? [])) as Array<Record<string, unknown>>) {
    const afwijking = Array.isArray(r.controle_afwijking) ? r.controle_afwijking.filter((x): x is string => typeof x === "string" && x !== "") : [];
    const id = String(r.client_id ?? "");
    const kanaal = KANAAL_TABELLEN.find((k) => k === r.platform);
    if (afwijking.length === 0 || !id || !telt(id) || !kanaal) continue;
    const zin = controleProbleem(kanaal, afwijking);
    const bestaand = uit.find((u) => u.clientId === id && u.kanaal === kanaal);
    if (bestaand) bestaand.probleem = bestaand.probleem ? `${bestaand.probleem}; ${zin}` : zin;
    else uit.push({ clientId: id, naam: namen.get(id) ?? id, kanaal, laatsteSync: null, laatsteGeslaagd: null, status: null, fout: null, probleem: zin });
  }

  // Problemen eerst, dan op naam.
  return uit.sort((a, b) => Number(!!b.probleem) - Number(!!a.probleem) || a.naam.localeCompare(b.naam) || a.kanaal.localeCompare(b.kanaal));
}

/** Eén zin over de domeincontrole van een kanaalkoppeling. Puur. */
export function controleProbleem(kanaal: (typeof KANAAL_TABELLEN)[number], afwijking: readonly string[]): string {
  const naam = `${kanaal[0].toUpperCase()}${kanaal.slice(1)}-koppeling`;
  return `${naam}: domeincontrole wijkt af (${korteFout(afwijking.join("; ")) ?? ""})`;
}

/** De meldingen voor de bel van de platformbeheerder: één per regel met een probleem. Puur. */
export function syncMeldingen(regels: readonly KlantSyncRegel[]): { clientId: string; clientName: string; severity: "critical" | "warning"; message: string }[] {
  return regels.filter((r) => r.probleem).map((r) => ({
    clientId: r.clientId,
    clientName: r.naam,
    // Mislukt, toegang kwijt of een afwijkende domeincontrole is rood; onvolledig of te oud amber.
    severity: /mislukt|verlopen|nooit|domeincontrole/.test(r.probleem ?? "") ? "critical" as const : "warning" as const,
    message: r.fout ? `${r.probleem}. ${r.fout}` : r.probleem!,
  }));
}
