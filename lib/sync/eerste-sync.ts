// De eerste synchronisatie van een net toegevoegd Google Ads-account, op de achtergrond.
//
// WAAROM (8 december 2026). Een account dat een bureau toevoegde, kreeg pas in de nachtsync (toen 05:00 UTC,
// daarna 08:15 UTC na de quotumreset, sinds 11 december per accounttijdzone 01:00-03:00 lokaal; vercel.json /api/sync/cron) zijn eerste cijfers, of als iemand per klant op "Nu synchroniseren" klikte.
// Besluit eigenaar: "Ik ga niet alles met de hand aanklikken." Zodra een account als klant is vastgelegd,
// start de eerste sync dus vanzelf, zonder dat de aanvraag van de gebruiker op de sync wacht.
//
// HOE. `planEersteSync` is de ENIGE ingang: de route die accounts vastlegt roept hem aan met de
// uitkomsten van verwerkAccountKeuzes en `after` uit next/server, en de automatische stap
// (automatischNaKoppelen in lib/tenancy/google-automatisch.ts, POST /api/connections/google-ads/automatisch)
// met de toegevoegde klanten, de duurste eerst. Er is geen tweede mechanisme (de browser start niets).
//
// Hij beslist IN de aanvraag, vóór het antwoord, wat er echt start (review 8 december 2026: eerst gaf hij
// een plan terug en controleerde pas in after(); bij een bereikt dagplafond of een kapotte koppeling zei
// het scherm dan "de eerste synchronisatie loopt" terwijl er niets liep):
//   1. de bureaukoppeling (googleToegangVoorBureau; zonder bruikbare koppeling start er niets);
//   2. per klant: van DIT bureau, met een Google-klantnummer; loopt er al een sync, dan telt die;
//   3. RESERVEREN: per klant een sync_runs-rij (status running, triggered_by 'eerste_sync') EERST
//      schrijven, DAN tellen. Wie na zijn eigen insert telt, ziet elke reservering die eerder telde; de
//      reservering die als laatste telt ziet dus alle toegelaten reserveringen, en houdt zich daaraan.
//      Twee gelijktijdige aanvragen (twee bureaus, twee snelle opslagen, blokken van 200) komen samen
//      zo nooit boven het plafond; in het slechtste geval houden ze zich allebei in (dan de nacht).
//      Een atomaire teller in de database (advisory lock, rpc) zou een migratie zijn; dit is zonder.
//      Wat niet past, wordt meteen weer verwijderd.
// Alleen wat dan nog staat komt in `nu`; de rest in `nacht`, met de reden. Het werk zelf (syncClient op
// de gereserveerde rij) draait in `after`, na het antwoord, binnen de maxDuration van DIEZELFDE route
// (node_modules/next/dist/docs/01-app/03-api-reference/04-functions/after.md, "Duration").
//
// DE GRENZEN, en waarom:
//   - QUOTA. Explorer-toegang: 2.880 operaties per dag (één searchStream-verzoek is één operatie). Een
//     eerste sync van een leeg account kost 220 verzoeken (gemeten: syncClient tegen de nep-API van de
//     kettingtest, 13 maanden plus het dagpad vanaf nul), plus twee per actieve PMax-campagne. Een
//     handmatige sync (POST /api/sync, triggered_by 'api') haalt OOK 13 maanden op en kost dus hetzelfde.
//     Daarom telt het dagplafond (EERSTE_SYNC_PER_DAG per QUOTUMDAG, platformbreed) BEIDE: de automatische
//     eerste syncs en de handmatige syncs. De quotumdag begint bij de reset van Google (middernacht
//     Pacific, 08:00 UTC in de winter; quotumDagStart in lib/sync/quotum.ts), niet om 00:00 UTC. Van 8 tot
//     11 december 2026 was de dagsync (08:15 UTC) het EERSTE grote verbruik van een quotumdag; sinds de nachtsync
//     per accounttijdzone (lib/sync/nacht-tijdzone.ts) liggen de syncs over de quotumdag verspreid en bewaakt de
//     cron zijn eigen budget per quotumdag (NACHTSYNC_OPERATIES_PER_QUOTUMDAG in lib/sync/quotum.ts). Het plafond houdt dat overdag-deel begrensd over de HELE quotumdag. Telde het
//     per UTC-dag, dan mochten er binnen één quotumdag twee keer zes draaien (tot 24:00 UTC en nog eens
//     tussen 00:00 en 08:00 UTC): ruim 2.600 van de 2.880 operaties bovenop de dagsync, en zo raakte het
//     quotum op 8 december om 21:33 UTC op. Is het venster toch glijdend (zoals de documentatie zegt), dan
//     houdt hetzelfde plafond ruimte over voor de volgende dagsync. De dagsync zelf telt niet mee.
//   - GELIJKTIJDIG. Platformbreed hoogstens EERSTE_SYNC_ACTIEF eerste syncs tegelijk (geteld op de
//     running-rijen van het afgelopen kwartier), per aanvraag EERSTE_SYNC_GELIJKTIJDIG tegelijk.
//   - TIJD. Een sync mag tot 120 s duren (de handmatige route). Een nieuwe start alleen zolang er nog
//     EERSTE_SYNC_MARGE_MS over is tot de maxDuration van de route; een reservering die daardoor niet
//     start, wordt verwijderd en gaat naar de nacht.
//   - BUREAU. Alleen klanten van het bureau uit de sessie, met de credentials van DAT bureau
//     (googleToegangVoorBureau; geen terugval op het platformtoken).
// Wie er niet in past, pakt de nachtsync op: die sorteert stalest-first en een nooit gesynchroniseerde
// klant staat daar vooraan.
//
// QUOTUM OP (lib/sync/quotum.ts). Geeft een sync een 429 op het dagquotum van het project, dan start er
// geen volgende eerste sync meer: de rest geeft zijn plaats vrij en gaat naar de nacht, met als reden
// "quotum op, probeer het na ~09:00" en niet als kapotte koppeling (een 429 is geen toegangsfout, dus
// verwerkGoogleToegang raakt de bureaukoppeling niet). De klant die het quotum raakte, staat in
// client_sync_status op QUOTUM_OP (failed) of partial; de badge zegt dan "sync uitgesteld".
//
// Wat NIET kan: na afloop iets aan de gebruiker melden. De uitkomst staat in sync_runs en
// client_sync_status, zoals bij elke sync; de badge en de klantpagina lezen die.

import type { SupabaseClient } from "@supabase/supabase-js";
import type { GoogleAdsCredentials } from "@/lib/api/google-ads";
import { syncClient } from "./orchestrator";
import { draaiMetPool } from "./cron-planning";
import { verwerkGoogleToegang } from "./toegangsfout";
import { googleToegangVoorBureau } from "@/lib/tenancy/credentials";
import { klantVanId } from "@/lib/tenancy/klanten";
import { logger } from "@/lib/logger";
import { quotumMelding, quotumDagStart, dagquotumOp, noteerQuotumUitgesteld, type Dagquotum } from "./quotum";
import { OVERDAG_SYNCS_PER_DAG } from "@/lib/tenancy/google-accountkeuze-tekst";

/** Hoogstens zoveel eerste syncs per aanvraag (3 x ~220 operaties). */
export const EERSTE_SYNC_PER_KEER = 3;
/**
 * Hoogstens zoveel syncs overdag per QUOTUMDAG (vanaf de reset, quotumDagStart in lib/sync/quotum.ts), platformbreed:
 * eerste syncs plus handmatige (~1.300 van de 2.880 operaties). De waarde staat in google-accountkeuze-tekst.ts
 * (OVERDAG_SYNCS_PER_DAG), waar de quotasom hem leest.
 */
export const EERSTE_SYNC_PER_DAG = OVERDAG_SYNCS_PER_DAG;
/** Hoogstens zoveel eerste syncs tegelijk, platformbreed (over aanvragen heen). */
export const EERSTE_SYNC_ACTIEF = 3;
/** Zoveel tegelijk binnen één aanvraag. */
export const EERSTE_SYNC_GELIJKTIJDIG = 2;
/** Geen nieuwe sync meer als er minder dan dit over is tot de maxDuration (een sync duurt tot 120 s). */
export const EERSTE_SYNC_MARGE_MS = 130_000;
/** sync_runs.triggered_by van deze syncs. */
export const EERSTE_SYNC_BRON = "eerste_sync";
/** Wat het dagplafond telt: de automatische eerste syncs en de handmatige (POST /api/sync). */
export const DAGPLAFOND_BRONNEN = [EERSTE_SYNC_BRON, "api"] as const;
/** Een running-rij jonger dan dit telt als "er loopt een sync". */
export const LOPEND_BINNEN_MS = 15 * 60_000;

/** De uitkomsten die een NIEUWE Google-klant opleveren (verwerkAccountKeuzes). */
const NIEUWE_KLANT = new Set(["toegevoegd", "gekoppeld"]);

/** De redenen waarom een klant naar de nacht gaat; de tekst op het scherm staat in eerste-sync-tekst.ts. */
export type NachtReden = "per_keer" | "dagplafond" | "actief" | "koppeling" | "planning";

export interface EersteSyncPlan {
  /** Voor deze klanten loopt de eerste sync echt: gereserveerd en ingepland, of er liep er al een. */
  nu: string[];
  /** Deze wachten op de nachtsync. */
  nacht: string[];
  /** Waarom er klanten in `nacht` staan (leeg als `nacht` leeg is). */
  redenen: NachtReden[];
}

/** Welke klanten uit de uitkomsten een eerste sync horen te krijgen, en hoeveel daarvan per keer. Puur. */
export function kiesEersteSync(
  resultaten: readonly { uitkomst: string; clientId?: string }[],
  max: number = EERSTE_SYNC_PER_KEER,
): { nu: string[]; nacht: string[] } {
  const ids: string[] = [];
  for (const r of resultaten) {
    if (!NIEUWE_KLANT.has(r.uitkomst) || !r.clientId || ids.includes(r.clientId)) continue;
    ids.push(r.clientId);
  }
  const n = Math.max(0, Math.floor(max));
  return { nu: ids.slice(0, n), nacht: ids.slice(n) };
}

export type EersteSyncStatus = "success" | "partial" | "failed" | "nacht";
export interface EersteSyncUitkomst { clientId: string; status: EersteSyncStatus; reden?: string }

export interface EersteSyncDeps {
  toegang?: typeof googleToegangVoorBureau;
  klant?: typeof klantVanId;
  sync?: typeof syncClient;
  verwerkToegang?: typeof verwerkGoogleToegang;
  nu?: () => number;
}

/** Een vastgelegde plaats: de sync_runs-rij die syncClient straks bijwerkt. */
export interface Reservering { clientId: string; customerId: string; runId: string }

function uniek<T>(x: readonly T[]): T[] { return [...new Set(x)]; }

/** De klanten waarvoor nu een sync loopt; null als dat niet te lezen is. */
async function lopend(db: SupabaseClient, ids: readonly string[], nuMs: number): Promise<Set<string> | null> {
  const { data, error } = await db.from("sync_runs")
    .select("client_id")
    .in("client_id", [...ids])
    .eq("status", "running")
    .gte("started_at", new Date(nuMs - LOPEND_BINNEN_MS).toISOString());
  if (error || !Array.isArray(data)) return null;
  return new Set(data.map((r) => String((r as { client_id?: unknown }).client_id ?? "")));
}

/**
 * Loopt er voor deze klant een Google-sync (running, jonger dan LOPEND_BINNEN_MS)? Geeft de starttijd,
 * of null. Een leesfout geeft null: de knop blijft dan werken (hooguit dubbel werk). Voor POST /api/sync.
 */
export async function lopendeSync(db: SupabaseClient, clientId: string, nuMs: number): Promise<string | null> {
  const { data, error } = await db.from("sync_runs")
    .select("started_at")
    .eq("client_id", clientId)
    .eq("status", "running")
    .gte("started_at", new Date(nuMs - LOPEND_BINNEN_MS).toISOString())
    .order("started_at", { ascending: false })
    .limit(1);
  if (error || !Array.isArray(data) || data.length === 0) return null;
  return String((data[0] as { started_at?: unknown }).started_at ?? "") || null;
}

/** Verwijdert reserveringen die niet (meer) starten. Werpt nooit; een rij die blijft staan telt alleen te ruim. */
async function geefVrij(db: SupabaseClient, runIds: readonly string[]): Promise<void> {
  if (runIds.length === 0) return;
  try {
    const { error } = await db.from("sync_runs").delete().in("id", [...runIds]).eq("triggered_by", EERSTE_SYNC_BRON);
    if (error) logger.warn(`[eerste-sync] reservering niet vrijgegeven (${runIds.length}): ${error.message}`);
  } catch (e) {
    logger.warn(`[eerste-sync] reservering niet vrijgegeven (${runIds.length}): ${e instanceof Error ? e.message : String(e)}`);
  }
}

/**
 * Legt de plaatsen vast: eerst de rijen schrijven, dan tellen (zie de kop). Geeft de toegelaten
 * reserveringen en de reden voor de rest; wat niet past is al verwijderd.
 */
export async function reserveer(
  db: SupabaseClient,
  klanten: readonly { clientId: string; customerId: string }[],
  nuMs: number,
): Promise<{ toegelaten: Reservering[]; rest: string[]; reden: NachtReden | null }> {
  if (klanten.length === 0) return { toegelaten: [], rest: [], reden: null };
  const alle = klanten.map((k) => k.clientId);
  const startedAt = new Date(nuMs).toISOString();
  const { data, error } = await db.from("sync_runs")
    .insert(klanten.map((k) => ({
      client_id: k.clientId, google_ads_customer_id: k.customerId, sync_type: "manual", status: "running",
      triggered_by: EERSTE_SYNC_BRON, started_at: startedAt,
    })))
    .select("id, client_id");
  if (error || !Array.isArray(data) || data.length !== klanten.length) {
    const ids = Array.isArray(data) ? data.map((r) => String((r as { id?: unknown }).id)) : [];
    await geefVrij(db, ids);
    return { toegelaten: [], rest: alle, reden: "planning" };
  }
  const runVan = new Map(data.map((r) => [String((r as { client_id?: unknown }).client_id), String((r as { id?: unknown }).id)]));
  const mijn: Reservering[] = klanten.map((k) => ({ ...k, runId: runVan.get(k.clientId) ?? "" }));

  // Vanaf de laatste reset van het Google-quotum, niet vanaf 00:00 UTC (zie de kop).
  const dag = new Date(quotumDagStart(nuMs)).toISOString();
  const [dagTelling, actiefTelling] = await Promise.all([
    db.from("sync_runs").select("id", { count: "exact", head: true })
      .in("triggered_by", [...DAGPLAFOND_BRONNEN]).gte("started_at", dag),
    db.from("sync_runs").select("id", { count: "exact", head: true })
      .eq("triggered_by", EERSTE_SYNC_BRON).eq("status", "running")
      .gte("started_at", new Date(nuMs - LOPEND_BINNEN_MS).toISOString()),
  ]);
  if (dagTelling.error || actiefTelling.error || typeof dagTelling.count !== "number" || typeof actiefTelling.count !== "number"
      || mijn.some((r) => !r.runId)) {
    // Niet te tellen is niet starten: de quota is gedeeld.
    await geefVrij(db, mijn.map((r) => r.runId).filter(Boolean));
    return { toegelaten: [], rest: alle, reden: "planning" };
  }
  // De tellingen bevatten de eigen rijen; de anderen zijn de rest.
  const ruimteDag = EERSTE_SYNC_PER_DAG - (dagTelling.count - mijn.length);
  const ruimteActief = EERSTE_SYNC_ACTIEF - (actiefTelling.count - mijn.length);
  const n = Math.max(0, Math.min(mijn.length, ruimteDag, ruimteActief));
  const toegelaten = mijn.slice(0, n);
  const weg = mijn.slice(n);
  await geefVrij(db, weg.map((r) => r.runId));
  return {
    toegelaten,
    rest: weg.map((r) => r.clientId),
    reden: weg.length === 0 ? null : ruimteDag <= ruimteActief ? "dagplafond" : "actief",
  };
}

/**
 * Draait de gereserveerde eerste syncs. Werpt nooit: elke klant krijgt een uitkomst. Een reservering
 * die door de tijdgrens niet start, wordt verwijderd en komt terug als "nacht".
 */
export async function draaiEersteSync(
  db: SupabaseClient,
  inp: { agencyId: string; credentials: GoogleAdsCredentials; reserveringen: readonly Reservering[]; startMs: number; maxDurationMs: number },
  deps: EersteSyncDeps = {},
): Promise<EersteSyncUitkomst[]> {
  const nu = deps.nu ?? Date.now;
  const stopNa = inp.maxDurationMs - EERSTE_SYNC_MARGE_MS;
  // Na een dagquotumfout start er geen volgende (zie de kop): die zou dezelfde 429 krijgen.
  let quotum: Dagquotum | null = null;
  const pool = await draaiMetPool(inp.reserveringen, EERSTE_SYNC_GELIJKTIJDIG, () => quotum === null && nu() - inp.startMs < stopNa, async (r): Promise<EersteSyncUitkomst> => {
    try {
      const uit = await (deps.sync ?? syncClient)({
        supabase: db, credentials: inp.credentials, clientId: r.clientId, customerId: r.customerId,
        syncType: "manual", triggeredBy: EERSTE_SYNC_BRON, runId: r.runId,
        // De eerste sync haalt alles op, ook de wekelijkse laag en de afgesloten maanden (lib/sync/wekelijkse-laag.ts).
        volledig: true,
      });
      await (deps.verwerkToegang ?? verwerkGoogleToegang)(db, { toegangsfout: uit.toegangsfout, bron: "bureau", agencyId: inp.agencyId, melding: uit.errorSummary ?? "" });
      if (uit.quotum && quotum === null) quotum = uit.quotum;
      const reden = uit.quotum ? quotumMelding(uit.quotum) : uit.errorSummary ?? undefined;
      return { clientId: r.clientId, status: uit.status === "running" ? "failed" : uit.status, reden };
    } catch (e) {
      const melding = e instanceof Error ? e.message : String(e);
      // Ook een sync die werpt kan het quotum zijn (zoals syncEenKlant in de cron): dan geen volgende.
      const q = dagquotumOp(melding);
      if (q && quotum === null) quotum = q;
      return { clientId: r.clientId, status: "failed", reden: q ? quotumMelding(q) : melding };
    }
  });
  await geefVrij(db, pool.doorgeschoven.map((r) => r.runId));
  const q: Dagquotum | null = quotum;
  const restReden = q ? quotumMelding(q) : "tijd van de aanvraag op";
  if (q && pool.doorgeschoven.length > 0) {
    logger.warn(`[eerste-sync] bureau ${inp.agencyId}: dagquotum op, ${pool.doorgeschoven.length} eerste sync(s) naar de nacht`);
    // Dezelfde statusrij als in de cron: de badge zegt dan "sync uitgesteld" in plaats van niets, terwijl
    // het scherm al "loopt nu op de achtergrond" zei.
    await noteerQuotumUitgesteld(db, pool.doorgeschoven.map((r) => r.clientId));
  }
  return [...pool.uitkomsten, ...pool.doorgeschoven.map((r) => ({ clientId: r.clientId, status: "nacht" as const, reden: restReden }))];
}

/**
 * De ene ingang. Beslist in de aanvraag wat er echt start (koppeling, bureau, lopend, gereserveerde
 * plaats), zet het werk achter het antwoord (`naAfloop`, in een route `after` uit next/server) en geeft
 * terug wat er loopt en wat naar de nacht gaat. Werpt nooit: een mislukte eerste sync mag het vastleggen
 * van de accounts niet raken.
 */
export async function planEersteSync(
  db: SupabaseClient,
  inp: { agencyId: string; resultaten: readonly { uitkomst: string; clientId?: string }[]; startMs: number; maxDurationMs: number },
  naAfloop: (taak: () => Promise<void>) => void,
  deps: EersteSyncDeps = {},
): Promise<EersteSyncPlan> {
  const keuze = kiesEersteSync(inp.resultaten);
  const nu = deps.nu ?? Date.now;
  const nacht: string[] = [...keuze.nacht];
  const redenen: NachtReden[] = keuze.nacht.length > 0 ? ["per_keer"] : [];
  const plan = (loopt: string[]): EersteSyncPlan => ({ nu: uniek(loopt), nacht: uniek(nacht), redenen: nacht.length > 0 ? uniek(redenen) : [] });
  if (keuze.nu.length === 0) return plan([]);

  let gereserveerd: Reservering[] = [];
  try {
    const toegang = await (deps.toegang ?? googleToegangVoorBureau)(db, inp.agencyId);
    if (!toegang.ok) {
      nacht.unshift(...keuze.nu);
      redenen.push("koppeling");
      return plan([]);
    }

    // Alleen een klant van DIT bureau, met een Google-klantnummer; de rest heeft geen sync (ook 's nachts niet).
    const klanten: { clientId: string; customerId: string }[] = [];
    for (const clientId of keuze.nu) {
      const k = await (deps.klant ?? klantVanId)(db, clientId);
      if (k && k.agencyId === inp.agencyId && k.externId) klanten.push({ clientId, customerId: k.externId });
      else logger.warn(`[eerste-sync] ${clientId} is geen Google-klant van bureau ${inp.agencyId}; geen eerste sync`);
    }
    if (klanten.length === 0) return plan([]);

    const bezig = await lopend(db, klanten.map((k) => k.clientId), nu());
    if (bezig === null) {
      nacht.unshift(...klanten.map((k) => k.clientId));
      redenen.push("planning");
      return plan([]);
    }
    const loopt = klanten.filter((k) => bezig.has(k.clientId)).map((k) => k.clientId);
    const r = await reserveer(db, klanten.filter((k) => !bezig.has(k.clientId)), nu());
    gereserveerd = r.toegelaten;
    if (r.rest.length > 0) {
      nacht.unshift(...r.rest);
      if (r.reden) redenen.push(r.reden);
    }
    if (gereserveerd.length === 0) return plan(loopt);

    const taak = gereserveerd;
    naAfloop(async () => {
      try {
        const uitkomsten = await draaiEersteSync(db, { agencyId: inp.agencyId, credentials: toegang.credentials, reserveringen: taak, startMs: inp.startMs, maxDurationMs: inp.maxDurationMs }, deps);
        logger.info(`[eerste-sync] bureau ${inp.agencyId}: ${uitkomsten.map((u) => `${u.clientId}=${u.status}`).join(", ")}`);
        // De reden van elke uitkomst die niet slaagde (quotum op, tijd op, de fout): anders verdween hij.
        for (const u of uitkomsten) {
          if (u.status !== "success" && u.reden) logger.warn(`[eerste-sync] ${u.clientId} ${u.status}: ${u.reden.slice(0, 500)}`);
        }
      } catch (e) {
        logger.error(`[eerste-sync] bureau ${inp.agencyId} mislukt: ${e instanceof Error ? e.message : String(e)}`);
      }
    });
    return plan([...loopt, ...gereserveerd.map((g) => g.clientId)]);
  } catch (e) {
    // after() buiten een aanvraag (of een platform zonder waitUntil) werpt, net als een onverwachte
    // fout hierboven: de plaatsen vrijgeven en alles naar de nacht.
    logger.warn(`[eerste-sync] niet in te plannen, naar de nachtsync: ${e instanceof Error ? e.message : String(e)}`);
    await geefVrij(db, gereserveerd.map((g) => g.runId));
    nacht.unshift(...keuze.nu);
    redenen.push("planning");
    return plan([]);
  }
}
