// De eerste synchronisatie van een net toegevoegd Google Ads-account, op de achtergrond.
//
// WAAROM (8 december 2026). Een account dat een bureau toevoegde, kreeg pas in de nachtsync (05:00 UTC,
// vercel.json /api/sync/cron) zijn eerste cijfers, of als iemand per klant op "Nu synchroniseren" klikte.
// Besluit eigenaar: "Ik ga niet alles met de hand aanklikken." Zodra een account als klant is vastgelegd,
// start de eerste sync dus vanzelf, zonder dat de aanvraag van de gebruiker erop wacht.
//
// HOE. `planEersteSync` is de ENIGE ingang: de route die accounts vastlegt roept hem aan met de
// uitkomsten van verwerkAccountKeuzes en `after` uit next/server. Hij kiest wat er nu mag, geeft dat
// meteen terug (voor de melding "eerste synchronisatie loopt") en zet het werk in `after`: dat draait
// nadat het antwoord verstuurd is, binnen de maxDuration van DIEZELFDE route
// (node_modules/next/dist/docs/01-app/03-api-reference/04-functions/after.md, "Duration"). Een andere
// plek die accounts toevoegt (de automatische MCC-keuze die parallel gebouwd wordt) roept dezelfde
// functie aan met zijn eigen uitkomsten.
//
// DE GRENZEN, en waarom:
//   - QUOTA. Explorer-toegang: 2.880 operaties per dag (één searchStream-verzoek is één operatie). Een
//     eerste sync van een leeg account kost 219 verzoeken (gemeten: syncClient tegen de nep-API van de
//     kettingtest, 13 maanden plus het dagpad vanaf nul), plus één per actieve PMax-campagne. Daarom
//     hoogstens EERSTE_SYNC_PER_KEER per aanvraag en EERSTE_SYNC_PER_DAG per UTC-dag platformbreed
//     (geteld in sync_runs op triggered_by = 'eerste_sync'). Wie er niet in past, pakt de nachtsync op:
//     die sorteert stalest-first en een nooit gesynchroniseerde klant staat daar vooraan.
//   - GELIJKTIJDIG. Twee tegelijk: netwerkgebonden werk, en niet 150 tegelijk tegen de quota.
//   - TIJD. Een sync mag tot 120 s duren (de handmatige route). Een nieuwe start alleen zolang er nog
//     EERSTE_SYNC_MARGE_MS over is tot de maxDuration van de route; wat daarna komt, gaat naar de nacht.
//   - DUBBEL. Loopt er voor de klant al een sync (sync_runs running, jonger dan een kwartier), dan niet.
//   - BUREAU. Alleen klanten van het bureau uit de sessie, met de credentials van DAT bureau
//     (googleToegangVoorBureau; geen terugval op het platformtoken).
//
// Wat NIET kan: na afloop iets aan de gebruiker melden. De uitkomst staat in sync_runs en
// client_sync_status, zoals bij elke sync; de badge en de klantpagina lezen die.

import type { SupabaseClient } from "@supabase/supabase-js";
import { syncClient } from "./orchestrator";
import { draaiMetPool } from "./cron-planning";
import { verwerkGoogleToegang } from "./toegangsfout";
import { googleToegangVoorBureau } from "@/lib/tenancy/credentials";
import { klantVanId } from "@/lib/tenancy/klanten";
import { logger } from "@/lib/logger";

/** Hoogstens zoveel eerste syncs per aanvraag (3 x ~220 operaties). */
export const EERSTE_SYNC_PER_KEER = 3;
/** Hoogstens zoveel automatische eerste syncs per UTC-dag, platformbreed (~1.300 van de 2.880 operaties). */
export const EERSTE_SYNC_PER_DAG = 6;
/** Zoveel tegelijk. */
export const EERSTE_SYNC_GELIJKTIJDIG = 2;
/** Geen nieuwe sync meer als er minder dan dit over is tot de maxDuration (een sync duurt tot 120 s). */
export const EERSTE_SYNC_MARGE_MS = 130_000;
/** sync_runs.triggered_by van deze syncs; de dagtelling leest hierop. */
export const EERSTE_SYNC_BRON = "eerste_sync";
/** Een running-rij jonger dan dit telt als "er loopt al een sync". */
const LOPEND_BINNEN_MS = 15 * 60_000;

/** De uitkomsten die een NIEUWE Google-klant opleveren (verwerkAccountKeuzes). */
const NIEUWE_KLANT = new Set(["toegevoegd", "gekoppeld"]);

export interface EersteSyncPlan {
  /** Deze klanten krijgen nu een eerste sync op de achtergrond. */
  nu: string[];
  /** Deze wachten op de nachtsync (over de grens per aanvraag). */
  nacht: string[];
}

/** Welke klanten uit de uitkomsten een eerste sync horen te krijgen, en hoeveel daarvan nu. Puur. */
export function kiesEersteSync(
  resultaten: readonly { uitkomst: string; clientId?: string }[],
  max: number = EERSTE_SYNC_PER_KEER,
): EersteSyncPlan {
  const ids: string[] = [];
  for (const r of resultaten) {
    if (!NIEUWE_KLANT.has(r.uitkomst) || !r.clientId || ids.includes(r.clientId)) continue;
    ids.push(r.clientId);
  }
  const n = Math.max(0, Math.floor(max));
  return { nu: ids.slice(0, n), nacht: ids.slice(n) };
}

export type EersteSyncStatus = "success" | "partial" | "failed" | "overgeslagen" | "nacht";
export interface EersteSyncUitkomst { clientId: string; status: EersteSyncStatus; reden?: string }

export interface EersteSyncDeps {
  toegang?: typeof googleToegangVoorBureau;
  klant?: typeof klantVanId;
  sync?: typeof syncClient;
  verwerkToegang?: typeof verwerkGoogleToegang;
  nu?: () => number;
}

/** Hoeveel automatische eerste syncs er vandaag (UTC) al gestart zijn; null als dat niet te lezen is. */
async function vandaagGestart(db: SupabaseClient, nuMs: number): Promise<number | null> {
  const dag = new Date(nuMs).toISOString().slice(0, 10);
  const { count, error } = await db.from("sync_runs")
    .select("id", { count: "exact", head: true })
    .eq("triggered_by", EERSTE_SYNC_BRON)
    .gte("started_at", `${dag}T00:00:00Z`);
  if (error) return null;
  return count ?? 0;
}

/** De klanten waarvoor nu een sync loopt; een leesfout geeft een lege set (dan hooguit dubbel werk). */
async function lopend(db: SupabaseClient, ids: readonly string[], nuMs: number): Promise<Set<string>> {
  const { data, error } = await db.from("sync_runs")
    .select("client_id")
    .in("client_id", [...ids])
    .eq("status", "running")
    .gte("started_at", new Date(nuMs - LOPEND_BINNEN_MS).toISOString());
  if (error || !Array.isArray(data)) return new Set();
  return new Set(data.map((r) => String((r as { client_id?: unknown }).client_id ?? "")));
}

/**
 * Draait de eerste syncs. Werpt nooit: elke klant krijgt een uitkomst. Wat door de dag- of tijdgrens
 * niet start, komt terug als "nacht".
 */
export async function draaiEersteSync(
  db: SupabaseClient,
  inp: { agencyId: string; clientIds: readonly string[]; startMs: number; maxDurationMs: number },
  deps: EersteSyncDeps = {},
): Promise<EersteSyncUitkomst[]> {
  const nu = deps.nu ?? Date.now;
  const ids = [...new Set(inp.clientIds)];
  if (ids.length === 0) return [];
  const allemaal = (status: EersteSyncStatus, reden: string) => ids.map((clientId) => ({ clientId, status, reden }));

  // De dagtelling eerst: niet te lezen is niet starten (de quota is gedeeld; de nacht pakt ze op).
  const gestart = await vandaagGestart(db, nu());
  if (gestart === null) return allemaal("nacht", "dagtelling niet te lezen");
  const ruimte = Math.max(0, EERSTE_SYNC_PER_DAG - gestart);
  const toegestaan = ids.slice(0, ruimte);
  const uit: EersteSyncUitkomst[] = ids.slice(ruimte).map((clientId) => ({ clientId, status: "nacht", reden: `dagplafond van ${EERSTE_SYNC_PER_DAG} eerste syncs bereikt` }));
  if (toegestaan.length === 0) return uit;

  const toegang = await (deps.toegang ?? googleToegangVoorBureau)(db, inp.agencyId);
  if (!toegang.ok) {
    return [...toegestaan.map((clientId) => ({ clientId, status: "overgeslagen" as const, reden: `geen bruikbare Google-koppeling (${toegang.toestand})` })), ...uit];
  }
  const bezig = await lopend(db, toegestaan, nu());
  const stopNa = inp.maxDurationMs - EERSTE_SYNC_MARGE_MS;

  const pool = await draaiMetPool(toegestaan, EERSTE_SYNC_GELIJKTIJDIG, () => nu() - inp.startMs < stopNa, async (clientId): Promise<EersteSyncUitkomst> => {
    if (bezig.has(clientId)) return { clientId, status: "overgeslagen", reden: "er loopt al een sync" };
    try {
      const klant = await (deps.klant ?? klantVanId)(db, clientId);
      // Alleen een klant van DIT bureau, met een Google-klantnummer.
      if (!klant || klant.agencyId !== inp.agencyId || !klant.externId) return { clientId, status: "overgeslagen", reden: "geen Google-klant van dit bureau" };
      const r = await (deps.sync ?? syncClient)({
        supabase: db, credentials: toegang.credentials, clientId, customerId: klant.externId,
        syncType: "manual", triggeredBy: EERSTE_SYNC_BRON,
      });
      await (deps.verwerkToegang ?? verwerkGoogleToegang)(db, { toegangsfout: r.toegangsfout, bron: "bureau", agencyId: inp.agencyId, melding: r.errorSummary ?? "" });
      return { clientId, status: r.status === "running" ? "failed" : r.status, reden: r.errorSummary ?? undefined };
    } catch (e) {
      return { clientId, status: "failed", reden: e instanceof Error ? e.message : String(e) };
    }
  });
  uit.unshift(...pool.uitkomsten, ...pool.doorgeschoven.map((clientId) => ({ clientId, status: "nacht" as const, reden: "tijd van de aanvraag op" })));
  return uit;
}

/**
 * De ene ingang. Kiest wat er nu een eerste sync krijgt, zet het werk achter het antwoord (`naAfloop`,
 * in een route `after` uit next/server) en geeft het plan meteen terug. Werpt nooit, ook niet in het
 * achtergrondwerk: een mislukte eerste sync mag het vastleggen van de accounts niet raken.
 */
export function planEersteSync(
  db: SupabaseClient,
  inp: { agencyId: string; resultaten: readonly { uitkomst: string; clientId?: string }[]; startMs: number; maxDurationMs: number },
  naAfloop: (taak: () => Promise<void>) => void,
  deps: EersteSyncDeps = {},
): EersteSyncPlan {
  const plan = kiesEersteSync(inp.resultaten);
  if (plan.nu.length === 0) return plan;
  try {
    naAfloop(async () => {
      try {
        const uitkomsten = await draaiEersteSync(db, { agencyId: inp.agencyId, clientIds: plan.nu, startMs: inp.startMs, maxDurationMs: inp.maxDurationMs }, deps);
        logger.info(`[eerste-sync] bureau ${inp.agencyId}: ${uitkomsten.map((u) => `${u.clientId}=${u.status}`).join(", ")}${plan.nacht.length > 0 ? `; ${plan.nacht.length} naar de nacht` : ""}`);
      } catch (e) {
        logger.error(`[eerste-sync] bureau ${inp.agencyId} mislukt: ${e instanceof Error ? e.message : String(e)}`);
      }
    });
  } catch (e) {
    // after() buiten een aanvraag (of een platform zonder waitUntil) werpt: dan alles naar de nacht.
    logger.warn(`[eerste-sync] niet in te plannen, alles naar de nachtsync: ${e instanceof Error ? e.message : String(e)}`);
    return { nu: [], nacht: [...plan.nu, ...plan.nacht] };
  }
  return plan;
}
