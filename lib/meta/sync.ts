// =====================================================================
// STATUS: ORKESTRATIE BOUWT OP GEVERIFIEERDE KERNEN, MAAR DE HTTP-CALLS ZIJN
// LIVE-ONGETEST. De transform, vensters en rij-mapping zijn unit-getest; het async
// insights-pad zelf is pas tegen een echte token en account te verifieren. Neem niet
// aan dat de sync live data binnenhaalt tot dat is bevestigd.
// =====================================================================
//
// Knoopt de M1-onderdelen aan elkaar: haal insights per niveau via het async-pad,
// map met de transform, schrijf weg met de rij-mapping en upsert op de conflict-sleutel.
// Auth wordt door de aanroeper geresolved volgens het Google-secret-patroon (credentials
// naar access_token) en als accessToken plus accountId doorgegeven; deze module bevat
// dus geen tokenopslag.

import type { SupabaseClient } from "@supabase/supabase-js";
import type { MetaInsightsRow } from "./types";
import { mapInsightsRow } from "./transform";
import { metaDailyToDbRow, metaBreakdownToDbRow, metaPeriodToDbRow, META_DAILY_CONFLICT, META_BREAKDOWN_CONFLICT, META_PERIOD_CONFLICT } from "./rows";
import { trailingWindow, backfillWindow, monthlyChunks } from "./sync-windows";
import { logger } from "@/lib/logger";
import { META_GRAPH_BASE } from "./api-version";
import { schrijftabel } from "@/lib/data-access/feitentabellen";
import { recordFetchFailure, withFetchFailures, hasFetchFailure, currentFetchFailures } from "@/lib/api/fetch-failures";
import { leegTerwijlDataBestond } from "@/lib/sync/leeg-antwoord";

// De versie staat in lib/meta/api-version.ts, zodat hij niet opnieuw uit de pas kan lopen met
// het koppelscherm. Blijft hier herge-exporteerd voor bestaande importeurs.
export { META_API_VERSION } from "./api-version";
const GRAPH = META_GRAPH_BASE;

const log = logger.child("meta-sync");

export type MetaLevel = "account" | "campaign" | "adset" | "ad";

// adset staat er los in: die tabel krijgt geen view in fase 3, dus zijn schrijfbestemming
// verandert niet mee. Hem toch door schrijftabel() halen zou een verband suggereren dat er niet is.
const LEVEL_TABLE: Record<MetaLevel, string> = {
  account: schrijftabel("meta_account_daily"),
  campaign: schrijftabel("meta_campaign_daily"),
  adset: "meta_adset_daily",
  ad: schrijftabel("meta_ad_daily"),
};

// De velden die we per insights-pull vragen. De transform mapt deze naar getypeerde kolommen.
const INSIGHTS_FIELDS = [
  "impressions", "reach", "frequency", "clicks", "inline_link_clicks", "spend", "cpm", "cpc", "ctr",
  "actions", "action_values", "purchase_roas",
  "video_3sec_watched_actions", "video_thruplay_watched_actions",
  "video_p25_watched_actions", "video_p50_watched_actions", "video_p75_watched_actions", "video_p100_watched_actions",
  "quality_ranking", "engagement_rate_ranking", "conversion_rate_ranking",
].join(",");

// Bereik en frequentie zijn onbruikbaar zodra er per uur wordt uitgesplitst: Meta geeft ze dan
// terug als 0, zonder foutmelding. Die nul is gevaarlijker dan een ontbrekende waarde — de
// verzadigingsdetector leest hem als "niemand bereikt" en concludeert het tegenovergestelde van
// wat er aan de hand is. We vragen ze in dat geval dus niet op; parseNum maakt er dan null van,
// en null is eerlijk.
const UNIQUE_FIELDS = ["reach", "frequency"];
const isHourlyBreakdown = (b?: string): boolean => !!b && b.includes("hourly");

// De periodelezing vraagt alleen wat een periodefrequentie nodig heeft.
const PERIOD_FIELDS = "impressions,reach,frequency";

export function fieldsFor(breakdowns?: string): string {
  if (!isHourlyBreakdown(breakdowns)) return INSIGHTS_FIELDS;
  return INSIGHTS_FIELDS.split(",").filter((f) => !UNIQUE_FIELDS.includes(f)).join(",");
}

// Het id-veld per niveau, voor mapInsightsRow (entity_id). Zie fetchInsightsAsync.
const ID_VELD: Record<MetaLevel, string> = { account: "account_id", campaign: "campaign_id", adset: "adset_id", ad: "ad_id" };

interface GraphFout { message?: string; code?: number; type?: string; error_subcode?: number }

/** De melding van een Graph-fout MET de code: "(code 190)" is wat lib/sync/toegangsfout.ts als
 *  verlopen token herkent; voorheen ging de code verloren en bleef alleen de tekst. */
function graphFout(e?: GraphFout | null): string {
  return `${e?.message ?? "onbekende Graph-fout"}${typeof e?.code === "number" ? ` (code ${e.code})` : ""}`;
}

export interface SyncContext {
  supabase: SupabaseClient;
  clientId: string;
  accountId: string; // act_XXXX
  accessToken: string;
}

// LIVE-ONGETEST. Het async insights-pad: maak een report_run_id, poll tot klaar, haal
// de resultaten op. De vorm volgt de Meta-docs (POST /act_<id>/insights met level,
// time_increment=1, time_range, fields, breakdowns; poll; GET). Tegen een echte account
// te verifieren; tot dan een dunne, expliciet gemarkeerde grens.
export async function fetchInsightsAsync(
  ctx: SyncContext,
  opts: { level: MetaLevel; since: string; until: string; breakdowns?: string; source?: string; periode?: boolean }
): Promise<MetaInsightsRow[]> {
  // Bron-naam per niveau, niet één "fetchInsightsAsync" voor alle vier: syncMetaLevel moet per
  // niveau kunnen zien of ZIJN ophaal mislukte, anders trekt een mislukte account-pull ook de
  // (misschien wel geslaagde) campaign/adset/ad-pulls mee als "onbetrouwbaar". De breakdown-sync
  // geeft een eigen source mee: al zijn pulls draaien op level "account" en zouden anders onder
  // één noemer vallen.
  const source = opts.source ?? `meta:${opts.level}`;
  const params = new URLSearchParams({
    level: opts.level,
    time_range: JSON.stringify({ since: opts.since, until: opts.until }),
    // Het id van de entiteit uitdrukkelijk mee: Graph geeft alleen de gevraagde velden (plus
    // date_start/date_stop). Zonder dit veld was entity_id in het echt null (mapInsightsRow leest
    // het uit ad_id/adset_id/campaign_id/account_id) en vielen alle campagnes van een dag op één
    // sleutel samen. Gevonden met de kettingtest (december 2026, M-velden).
    fields: `${opts.periode ? PERIOD_FIELDS : fieldsFor(opts.breakdowns)},${ID_VELD[opts.level]}`,
    access_token: ctx.accessToken,
  });
  // Zonder time_increment geeft Meta een rij per entiteit over het hele venster, met het bereik
  // over dat venster ontdubbeld. Met time_increment 1 is het bereik per dag, en een som daarvan
  // telt dezelfde persoon elke dag opnieuw (zie syncMetaPeriodReach).
  if (!opts.periode) params.set("time_increment", "1");
  if (opts.breakdowns) params.set("breakdowns", opts.breakdowns);

  // Alles in één try: een netwerkfout of een antwoord dat geen JSON is (een 502 met HTML tijdens het
  // pagineren) ging ongevangen omhoog en brak de hele run af in plaats van dit ene niveau
  // (kettingtest, M-c3). Bewust GEEN res.ok-check: Graph zet zijn fout in de body, ook bij 4xx/5xx.
  try {
    const createRes = await fetch(`${GRAPH}/${ctx.accountId}/insights`, { method: "POST", body: params });
    const created = (await createRes.json()) as { report_run_id?: string; error?: GraphFout };
    if (!created.report_run_id) {
      recordFetchFailure(source, created.error ? graphFout(created.error) : "geen report_run_id van Meta", "meta");
      return [];
    }

    // Poll tot het rapport klaar is (max een redelijk aantal pogingen).
    let completed = false;
    for (let attempt = 0; attempt < 30; attempt++) {
      await new Promise((r) => setTimeout(r, 2000));
      const statusRes = await fetch(`${GRAPH}/${created.report_run_id}?access_token=${ctx.accessToken}`);
      const status = (await statusRes.json()) as { async_status?: string; async_percent_completion?: number; error?: GraphFout };
      // Een fout in de poll (een token dat midden in de run verloopt: code 190) werd genegeerd: de
      // lus pollde dertig keer door tot de time-out, en de foutcode ging verloren (M-b2).
      if (status.error) {
        recordFetchFailure(source, `polling faalde voor ${opts.level} ${opts.since}..${opts.until}: ${graphFout(status.error)}`, "meta");
        return [];
      }
      if (status.async_status === "Job Completed") { completed = true; break; }
      if (status.async_status === "Job Failed") {
        recordFetchFailure(source, `Meta insights-job faalde voor ${opts.level} ${opts.since}..${opts.until}`, "meta");
        return [];
      }
    }
    // Alle 30 pogingen op, nooit "Job Completed" of "Job Failed" gezien: dit las voorheen gewoon
    // door naar de resultaat-pull, met een (mogelijk halfklaar) rapport als bron -- een timeout is
    // geen bevestigde leegte, dus telt hier ook als mislukt in plaats van als stilzwijgend "klaar".
    if (!completed) {
      recordFetchFailure(source, `polling voor ${opts.level} ${opts.since}..${opts.until} timed out na 30 pogingen`, "meta");
      return [];
    }

    // Haal de resultaten op met paginatie. Een pagina met een fout of zonder data beëindigde de lus
    // stil, en wat er al was telde als volledig (M-c1). Nu: het hele niveau mislukt en er wordt
    // NIETS van geschreven, ook de eerdere pagina's niet: schrijven verschuift de nieuwste dag en
    // daarmee de dagstand naar "actueel" terwijl er dagen ontbreken.
    const rows: MetaInsightsRow[] = [];
    let next: string | null = `${GRAPH}/${created.report_run_id}/insights?limit=500&access_token=${ctx.accessToken}`;
    while (next) {
      const page = (await (await fetch(next)).json()) as { data?: MetaInsightsRow[]; paging?: { next?: string }; error?: GraphFout };
      if (page.error || !Array.isArray(page.data)) {
        recordFetchFailure(source, `paginering brak af na ${rows.length} rijen voor ${opts.level} ${opts.since}..${opts.until}: ${graphFout(page.error)}`, "meta");
        return [];
      }
      rows.push(...page.data);
      next = page.paging?.next ?? null;
    }
    return rows;
  } catch (e) {
    recordFetchFailure(source, `Meta-aanroep faalde: ${e instanceof Error ? e.message : String(e)}`, "meta");
    return [];
  }
}

// Dedupliceert op de samengestelde sleutel voor we upserten (zelfde discipline als de
// Google-orchestrator), zodat een her-pull van dezelfde dag muteert in plaats van dupliceert.
function dedupeByKey(rows: Record<string, unknown>[], keyFields: string[]): Record<string, unknown>[] {
  const seen = new Map<string, Record<string, unknown>>();
  for (const row of rows) {
    const key = keyFields.map((f) => String(row[f])).join("|");
    seen.set(key, row); // laatste wint
  }
  return [...seen.values()];
}

/** Resultaat van één niveau/venster: expliciet succes/mislukking, niet alleen een rijenaantal --
 *  0 rijen door een lege periode en 0 rijen door een mislukte fetch/upsert zagen er voorheen
 *  identiek uit. */
export interface MetaSyncOutcome {
  rows: number;
  success: boolean;
  error?: string;
}

// Synct een niveau voor een venster: pull, map, dedupe, upsert.
export async function syncMetaLevel(ctx: SyncContext, level: MetaLevel, since: string, until: string): Promise<MetaSyncOutcome> {
  const insights = await fetchInsightsAsync(ctx, { level, since, until });
  // De fetch zelf noteert zijn eigen mislukking (zie fetchInsightsAsync); hier alleen uitlezen.
  // Zonder deze check leest "insights is leeg" altijd als "niets te syncen", ook wanneer de
  // fetch juist daarom leeg was.
  if (hasFetchFailure(`meta:${level}`)) {
    // De oorspronkelijke melding mee (kettingtest): zonder die zag niemand WAAROM, en kon de
    // kanaalrun een verlopen token (code 190) niet van een andere fout onderscheiden.
    const meldingen = [...new Set(currentFetchFailures().filter((f) => f.source === `meta:${level}`).map((f) => f.message))];
    return { rows: 0, success: false, error: `ophalen mislukt voor ${level}: ${meldingen.join("; ")}` };
  }
  // Leeg maar geldig terwijl er in dit venster al account-dagen staan: niet als geslaagd tellen
  // (lib/sync/leeg-antwoord.ts). Alleen op accountniveau; ook in de backfill, per maandstuk.
  if (level === "account" && insights.length === 0) {
    const leeg = await leegTerwijlDataBestond(ctx.supabase, { tabel: LEVEL_TABLE.account, clientId: ctx.clientId, kolom: "date", vanaf: since, tot: until, bron: "Meta (account)",
      // entity_id zoals mapInsightsRow hem schrijft: het account_id van Meta, zonder act_.
      account: { kolom: "entity_id", waarde: ctx.accountId.replace(/^act_/, "") } });
    if (leeg) return { rows: 0, success: false, error: leeg };
  }
  const dbRows = insights.map((r) => metaDailyToDbRow(mapInsightsRow(r), ctx.clientId, { includeRankings: level === "ad" }));
  const deduped = dedupeByKey(dbRows, ["client_id", "date", "entity_id"]);
  if (deduped.length === 0) return { rows: 0, success: true };
  const { error } = await ctx.supabase.from(LEVEL_TABLE[level]).upsert(deduped, { onConflict: META_DAILY_CONFLICT, ignoreDuplicates: false });
  if (error) {
    recordFetchFailure(`meta:${level}:upsert`, error.message, "meta");
    log.error("Upsert mislukt voor", level, error.message);
    return { rows: 0, success: false, error: error.message };
  }
  return { rows: deduped.length, success: true };
}

// Daily incremental: alle vier de niveaus over het 28-daagse trailing venster (attributie-herstatement).
// Draait binnen een eigen ophaal-fout-verzamelaar (zelfde patroon als de Google-orchestrator,
// lib/sync/orchestrator.ts): twee gelijktijdige syncs voor verschillende klanten lopen elkaar zo
// niet voor de voeten.
export async function syncMetaDaily(ctx: SyncContext, endDate: string): Promise<Record<MetaLevel, MetaSyncOutcome>> {
  const { result } = await withFetchFailures(async () => {
    const { since, until } = trailingWindow(endDate, 28);
    const result = {} as Record<MetaLevel, MetaSyncOutcome>;
    for (const level of ["account", "campaign", "adset", "ad"] as MetaLevel[]) {
      result[level] = await syncMetaLevel(ctx, level, since, until);
    }
    return result;
  });
  return result;
}

// ── Periodelezing (bereik over het venster) ────────────────────────────────
//
// LIVE-ONGETEST: de vorm van de aanroep is getest (zonder time_increment), een echte Meta-respons
// nog niet. Aangesloten op de dagelijkse run in lib/sync/kanaal-runs.ts, maar TOLERANT: de tabel
// meta_period_reach komt uit migratie 110, en zolang die niet gedraaid is kijkt deze stap eerst of
// de tabel er is, vraagt dan niets aan Meta, en meldt dat in het sync-verslag zonder de run te
// laten mislukken.
//
// Waarom: de frequentiedrempels van de detectors (3 en 4) zijn periodenormen. De dagtabellen
// dragen alleen de dagfrequentie, en die haalt de drempel vrijwel nooit: wie in vier weken tien
// keer dezelfde advertentie ziet, heeft per dag een frequentie rond 1,2. Zonder deze lezing meldt
// de signaalroute "frequentie niet te beoordelen".
export const PERIOD_LEVELS: MetaLevel[] = ["campaign", "ad"];

/** Een fout die zegt dat de tabel er niet is (Postgres 42P01, PostgREST PGRST205). */
export function isOntbrekendeTabel(error: { code?: string; message?: string } | null | undefined): boolean {
  if (!error) return false;
  return error.code === "42P01" || error.code === "PGRST205"
    || /could not find the table|does not exist|schema cache/i.test(error.message ?? "");
}

export interface PeriodeUitkomst {
  rows: number;
  /** De tabel bestaat nog niet (migratie 110): niets gevraagd, niets geschreven. Geen fout. */
  tabelOntbreekt: boolean;
  /** Niveaus waarvan het ophalen of schrijven mislukte. */
  failed: string[];
}

export async function syncMetaPeriodReach(ctx: SyncContext, endDate: string, days = 28): Promise<PeriodeUitkomst> {
  // Eerst kijken, dan pas Meta vragen: twee async-jobs per run voor een tabel die er niet is, zijn
  // verspilde quotum.
  const probe = await ctx.supabase.from("meta_period_reach").select("client_id").limit(1);
  if (probe.error) {
    if (isOntbrekendeTabel(probe.error)) {
      log.warn("meta_period_reach bestaat nog niet (migratie 110); periodelezing overgeslagen");
      return { rows: 0, tabelOntbreekt: true, failed: [] };
    }
    return { rows: 0, tabelOntbreekt: false, failed: PERIOD_LEVELS.map((l) => `${l}: ${probe.error!.message}`) };
  }
  const { result } = await withFetchFailures(async () => {
    const { since, until } = trailingWindow(endDate, days);
    let total = 0;
    const failed: string[] = [];
    for (const level of PERIOD_LEVELS) {
      const source = `meta:period:${level}`;
      const insights = await fetchInsightsAsync(ctx, { level, since, until, source, periode: true });
      if (hasFetchFailure(source)) { failed.push(level); continue; }
      const dbRows = insights
        .map((r) => metaPeriodToDbRow(r, mapInsightsRow(r), ctx.clientId, level))
        .filter((r): r is Record<string, unknown> => r !== null);
      const deduped = dedupeByKey(dbRows, ["client_id", "level", "entity_id", "period_start", "period_end"]);
      if (deduped.length === 0) continue;
      const { error } = await ctx.supabase.from("meta_period_reach").upsert(deduped, { onConflict: META_PERIOD_CONFLICT, ignoreDuplicates: false });
      if (error) {
        log.error("Periode-upsert mislukt voor", level, error.message);
        failed.push(`${level}: ${error.message}`);
        continue;
      }
      total += deduped.length;
    }
    return { rows: total, tabelOntbreekt: false, failed };
  });
  return result;
}

// ── Breakdowns ──────────────────────────────────────────────────────────────
//
// De analyse leest meta_breakdown_daily op level "account" met exact deze types (zie de
// assemblage in prepared-facts.ts: plaatsing ["publisher_platform","platform_position",
// "impression_device"], demografie ["age_gender","country","region","dma"]). De sync vraagt
// dus precies die dimensies; een type syncen dat geen lezer heeft is opslag zonder afnemer.
//
// Twee vertaalslagen die de Graph API afdwingt:
//   - platform_position is alleen samen met publisher_platform op te vragen; we bewaren de
//     positie-waarde en laten het platform los (dat heeft zijn eigen type).
//   - age_gender bestaat niet als één breakdown; Meta levert "age" en "gender" apart. We
//     combineren ze tot één segmentwaarde ("25-34 female") zodat de waarde-as van de tabel
//     eendimensionaal blijft, zoals de lezers verwachten.
const BREAKDOWN_SPECS: { type: string; breakdowns: string; value: (r: Record<string, unknown>) => string | null }[] = [
  { type: "publisher_platform", breakdowns: "publisher_platform", value: (r) => str(r.publisher_platform) },
  { type: "platform_position", breakdowns: "publisher_platform,platform_position", value: (r) => str(r.platform_position) },
  { type: "impression_device", breakdowns: "impression_device", value: (r) => str(r.impression_device) },
  { type: "age_gender", breakdowns: "age,gender", value: (r) => (str(r.age) && str(r.gender) ? `${str(r.age)} ${str(r.gender)}` : null) },
  { type: "country", breakdowns: "country", value: (r) => str(r.country) },
  { type: "region", breakdowns: "region", value: (r) => str(r.region) },
  { type: "dma", breakdowns: "dma", value: (r) => str(r.dma) },
];

function str(w: unknown): string | null {
  return typeof w === "string" && w.trim() ? w.trim() : null;
}

/**
 * Synct alle breakdown-dimensies voor één venster naar meta_breakdown_daily (level "account").
 *
 * Eén mislukte dimensie maakt de run mislukt maar stopt de andere niet: elke dimensie heeft
 * zijn eigen fetch-source en zijn eigen upsert, zodat het sync-run-verslag kan zeggen wélke
 * dimensie ontbrak. Schrijft naar de letterlijke tabelnaam: meta_breakdown_daily heeft geen
 * kandidaat-view in fase 3 (zie lib/data-access/feitentabellen.ts, "wat hier niet in staat").
 *
 * Met een EIGEN withFetchFailures-collector, net als syncMetaDaily/Backfill: hasFetchFailure
 * leest uit de actieve collector, en de aanroepers (kanaal-runs) roepen deze functie los aan.
 * Zonder eigen scope registreerde een mislukte pull niets en telde hij als "0 rijen door
 * leegte" -- de run meldde zich dan completed terwijl meta_breakdown_daily stil verouderde.
 */
export async function syncMetaBreakdowns(ctx: SyncContext, since: string, until: string): Promise<{ rows: number; success: boolean; failed: string[] }> {
  const { result } = await withFetchFailures(() => syncMetaBreakdownsBinnenScope(ctx, since, until));
  return result;
}

async function syncMetaBreakdownsBinnenScope(ctx: SyncContext, since: string, until: string): Promise<{ rows: number; success: boolean; failed: string[] }> {
  let total = 0;
  const failed: string[] = [];
  for (const spec of BREAKDOWN_SPECS) {
    const source = `meta:breakdown:${spec.type}`;
    const insights = await fetchInsightsAsync(ctx, { level: "account", since, until, breakdowns: spec.breakdowns, source });
    if (hasFetchFailure(source)) {
      failed.push(spec.type);
      continue;
    }
    const dbRows: Record<string, unknown>[] = [];
    for (const raw of insights) {
      const value = spec.value(raw as unknown as Record<string, unknown>);
      // Een rij zonder segmentwaarde is niet toewijsbaar; overslaan is eerlijker dan een
      // verzonnen "unknown"-emmer die met Meta's echte "unknown"-segmenten zou vermengen.
      if (!value) continue;
      dbRows.push(metaBreakdownToDbRow(mapInsightsRow(raw), ctx.clientId, {
        level: "account", entityId: ctx.accountId, breakdownType: spec.type, breakdownValue: value,
      }));
    }
    const deduped = dedupeByKey(dbRows, ["client_id", "date", "level", "entity_id", "breakdown_type", "breakdown_value"]);
    if (deduped.length === 0) continue;
    const { error } = await ctx.supabase.from("meta_breakdown_daily").upsert(deduped, { onConflict: META_BREAKDOWN_CONFLICT, ignoreDuplicates: false });
    if (error) {
      recordFetchFailure(`${source}:upsert`, error.message, "meta");
      log.error("Breakdown-upsert mislukt voor", spec.type, error.message);
      failed.push(spec.type);
      continue;
    }
    total += deduped.length;
  }
  return { rows: total, success: failed.length === 0, failed };
}

// Initiele backfill: 13 maanden, in maand-chunks om de async-pulls behapbaar te houden.
export async function syncMetaBackfill(ctx: SyncContext, endDate: string): Promise<{ rows: number; success: boolean; failedChunks: string[] }> {
  const { result } = await withFetchFailures(async () => {
    const { since, until } = backfillWindow(endDate, 13);
    let total = 0;
    const failedChunks: string[] = [];
    for (const chunk of monthlyChunks(since, until)) {
      for (const level of ["account", "campaign", "adset", "ad"] as MetaLevel[]) {
        const outcome = await syncMetaLevel(ctx, level, chunk.since, chunk.until);
        total += outcome.rows;
        if (!outcome.success) failedChunks.push(`${level} ${chunk.since}..${chunk.until}`);
      }
    }
    return { rows: total, success: failedChunks.length === 0, failedChunks };
  });
  return result;
}
