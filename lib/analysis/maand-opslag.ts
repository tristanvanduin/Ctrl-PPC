// Schrijft de bevindingen, aanbevelingen en taken van een maandanalyse naar sop_insights,
// sop_recommendations en sop_tasks. Gedeeld door het Google-pad en finalizeChannelMonthlySynthesis
// (Meta, LinkedIn, Microsoft) in app/api/analysis/monthly/route.ts; stond daar tot 11 december 2026
// zelf in.
//
// ── WAT ER MIS WAS ──────────────────────────────────────────────────────────
//
// De ICE-delen kwamen met een decimaal (9,5) in integer-kolommen; de database weigerde elke
// aanbeveling, de fout werd niet gelezen, en de taken gingen er zonder koppeling achteraan. In de
// database: 0 aanbevelingen voor alle vier de maandcadansen, en elke maandtaak met
// recommendation_id null. Nu (lib/analysis/sop-opslag.ts):
//   - de ICE-delen worden vóór de insert afgerond (iceVoorOpslag);
//   - elke insert wordt gecontroleerd (eisOpslag); bij een weigering ruimt dit wat het in DEZE
//     aanroep schreef weer op (geen bevindingen zonder hun aanbevelingen) en geeft het `ok: false`
//     met de reden terug, en de route zet de run op mislukt;
//   - elke taak hangt aan zijn aanbeveling (recommendation_id), en taken met dezelfde handeling uit
//     verschillende aanbevelingen worden één taak (voegBijnaGelijkeTakenSamen);
//   - de koppeling gaat op de hypothese, niet blind op de volgorde van RETURNING (koppelAanbevelingIds);
//   - na een geslaagde opslag krijgt wat nog open stond van een vorige run van dezelfde sop_type de status
//     "vervangen", zoals in de korte cadans (extract-structured.ts). Zonder dat zette elke herhaalde maandrun een
//     volledige set open aanbevelingen en taken naast de vorige (review ronde 3, K5).

import type { SupabaseClient } from "@supabase/supabase-js";
import type { NormalizedFinding } from "./canonicalize";
import type { buildStructuredMonthlyOutput } from "./monthly-structured";
import { normaliseerDoelVeld, MAATSTAF_LABEL, zonderDoelZonderKlantdoel } from "@/lib/schema/analysis-schema";
import { analyseNu } from "@/lib/reporting-date";
import { logger } from "@/lib/logger";
import { eisOpslag, iceVoorOpslag, voegBijnaGelijkeTakenSamen } from "./sop-opslag";

/** Wat de opslag deed. `ok: false` betekent: niets van deze aanroep staat (nog) in de tabellen. */
export interface MaandOpslag {
  ok: boolean;
  /** De reden van de database, met de tabel erbij; null als alles stond. */
  fout: string | null;
  inzichten: number;
  aanbevelingen: number;
  taken: number;
  /** Hoeveel taken in een andere taak met dezelfde handeling opgingen. */
  samengevoegdeTaken: number;
  /** Alleen bij een fout: of het opruimen van de half geschreven rijen lukte. */
  opgeruimd: boolean | null;
  /** Bij een geslaagde opslag: of het afsluiten van de open punten van de vorige run lukte (null: niet geprobeerd). */
  vorigeVervangen?: boolean | null;
}

/**
 * De ids van de opgeslagen aanbevelingen in de volgorde van de verstuurde rijen. Komt RETURNING in dezelfde volgorde
 * terug (de hypotheses lopen gelijk), dan die; anders per hypothese, elke teruggegeven rij hoogstens één keer
 * (review ronde 3, klein 7). Een rij die niet te vinden is, krijgt null.
 */
export function koppelAanbevelingIds(verstuurd: readonly string[], terug: ReadonlyArray<{ id: string; hypothesis?: unknown }>): Array<string | null> {
  if (terug.length === verstuurd.length && terug.every((r, i) => String(r.hypothesis ?? "") === verstuurd[i])) return terug.map((r) => r.id);
  const vrij = [...terug];
  return verstuurd.map((h) => {
    const i = vrij.findIndex((r) => String(r.hypothesis ?? "") === h);
    if (i < 0) return null;
    return vrij.splice(i, 1)[0].id;
  });
}

type Uitvoer = ReturnType<typeof buildStructuredMonthlyOutput>;
type Aanbeveling = Pick<Uitvoer["recommendations"][number], "cluster_id" | "thread_id" | "phase" | "hypothesis" | "expected_result" | "measurement_metric" | "timeframe" | "rationale" | "ice_impact" | "ice_confidence" | "ice_ease" | "ice_total">;
type Taak = Pick<Uitvoer["tasks"][number], "recommendation_index" | "thread_id" | "phase" | "title" | "description" | "action_type" | "affected_campaign" | "affected_adgroup" | "affected_keyword" | "current_value" | "target_value" | "priority" | "frequency" | "due_date_days"> & {
  /** Een vaste vervaldatum ("YYYY-MM-DD", de datum uit de actietabel); gaat voor due_date_days. */
  due_date?: string;
};
/**
 * Wat er wordt opgeslagen. Het Google-pad geeft sinds 19 december 2026 de aanbevelingen en taken uit de actietabel
 * (lib/analysis/maand-v3/actie-opslag.ts, jury maandrun 19 december 2026, punt 9); de kanaalpaden die van de synthese.
 */
type MaandStructuur = { recommendations: Aanbeveling[]; tasks: Taak[]; clusters: Uitvoer["clusters"] };

export async function persistMonthlyStructuredData(opts: {
  supabase: SupabaseClient;
  clientId: string;
  analysisId: string | null;
  sopType: string;
  analysisDate: string;
  curatedFindings: NormalizedFinding[];
  structured: MaandStructuur;
  /**
   * Is er een doel van de klant (client_targets of een ander ingesteld doel)? Nee (false): geen "maanddoel" in de opslag
   * (zonderDoelZonderKlantdoel; jury maandrun 18 december 2026, punt 6). Weggelaten: zoals voorheen.
   */
  klantdoelIngesteld?: boolean;
}): Promise<MaandOpslag> {
  const { supabase, clientId, analysisId, sopType, analysisDate, curatedFindings: findings, structured } = opts;
  const leeg: MaandOpslag = { ok: true, fout: null, inzichten: 0, aanbevelingen: 0, taken: 0, samengevoegdeTaken: 0, opgeruimd: null };
  if (findings.length === 0) return leeg;

  const findingIndexById = new Map(findings.map((finding, index) => [finding.finding_id, index]));
  const recs = structured.recommendations.map((recommendation) => ({
    ...recommendation,
    finding_index: findingIndexById.get(structured.clusters.find((cluster) => cluster.cluster_id === recommendation.cluster_id)?.related_finding_ids[0] || "") ?? null,
  }));
  const { taken: tasks, samengevoegd } = voegBijnaGelijkeTakenSamen(structured.tasks);
  if (samengevoegd > 0) {
    logger.info(`[${sopType}] ${samengevoegd} van de ${structured.tasks.length} taken samengevoegd met een taak met dezelfde handeling`);
  }

  // Wat deze aanroep schreef, om bij een weigering verderop weer weg te halen.
  const geschreven: { tabel: "sop_insights" | "sop_recommendations" | "sop_tasks"; ids: string[] }[] = [];
  const ids = (rijen: { id: string }[] | null): string[] => (rijen ?? []).map((r) => r.id);

  try {
    // Zelfde scheiding als in de korte cadans (normaliseerDoelVeld): een doel of benchmark in
    // previous_value is geen vorige waarde, en hoort op het scherm niet als "was" te staan.
    const insightRows = findings.map((f) => normaliseerDoelVeld(f)).map((f) => (opts.klantdoelIngesteld === false ? zonderDoelZonderKlantdoel(f, false) : f)).map((finding) => ({
      client_id: clientId,
      analysis_id: analysisId,
      sop_type: sopType,
      analysis_date: analysisDate,
      insight_type: finding.insight_type,
      title: `[Stap ${finding.step}][${finding.issue_cluster}] ${finding.display_label ?? finding.entity_name}: ${finding.metric}`.slice(0, 80),
      description: `${finding.display_label ?? finding.entity_name} — ${finding.metric}: ${finding.current_value ?? "n.v.t."}${finding.previous_value != null ? ` (was ${finding.previous_value})` : ""}${finding.target_value != null ? ` tegenover ${(finding.benchmark_type && MAATSTAF_LABEL[finding.benchmark_type]) || "doel"} ${finding.target_value}` : ""}. Cluster: ${finding.issue_cluster}. Oorzaak: ${finding.cause}`,
      severity: finding.severity,
      affected_entity: finding.display_label ?? finding.entity_name,
      affected_entity_type: finding.entity_type,
      metric: finding.metric,
      current_value: finding.current_value ?? null,
      previous_value: finding.previous_value ?? null,
      change_pct: finding.change_pct ?? null,
      is_seasonal: finding.is_seasonal,
      is_structural: finding.is_structural,
      action_required: finding.action_required,
    }));

    const insightIds = ids(eisOpslag(await supabase.from("sop_insights").insert(insightRows).select("id"), "bevindingen opslaan (sop_insights)"));
    geschreven.push({ tabel: "sop_insights", ids: insightIds });

    const recRows = recs.map((rec) => ({
      client_id: clientId,
      analysis_id: analysisId,
      insight_id: rec.finding_index !== null ? (insightIds[rec.finding_index] ?? null) : null,
      sop_type: sopType,
      analysis_date: analysisDate,
      hypothesis: rec.hypothesis,
      expected_result: rec.expected_result,
      measurement_metric: rec.measurement_metric,
      timeframe: rec.timeframe,
      rationale: `${rec.rationale} Thread: ${rec.thread_id ?? "geen"}. Phase: ${rec.phase}.`,
      ...iceVoorOpslag(rec),
      status: "open",
    }));

    const recTerug = recRows.length > 0
      ? (eisOpslag(await supabase.from("sop_recommendations").insert(recRows).select("id, hypothesis"), "aanbevelingen opslaan (sop_recommendations)") ?? []) as Array<{ id: string; hypothesis?: unknown }>
      : [];
    geschreven.push({ tabel: "sop_recommendations", ids: recTerug.map((r) => r.id) });
    const gekoppeld = koppelAanbevelingIds(recRows.map((r) => r.hypothesis), recTerug);
    const recIds = gekoppeld.filter((id): id is string => id !== null);
    if (recTerug.length !== recRows.length || recIds.length !== recRows.length) {
      throw new Error(`aanbevelingen opslaan (sop_recommendations): ${recRows.length} verstuurd, ${recIds.length} teruggekregen; de taken zijn dan niet aan hun aanbeveling te koppelen`);
    }

    let zonderAanbeveling = 0;
    const taskRows = tasks.map((task) => {
      const dueDate = analyseNu();
      dueDate.setDate(dueDate.getDate() + task.due_date_days);
      const vast = task.due_date && /^\d{4}-\d{2}-\d{2}$/.test(task.due_date) ? task.due_date : null;
      const recommendationId = gekoppeld[task.recommendation_index] ?? null;
      if (recommendationId === null) zonderAanbeveling += 1;
      const ookVoor = task.ook_voor_recommendation_indexes
        .map((i) => recs[i]?.hypothesis)
        .filter((h): h is string => Boolean(h))
        .map((h) => `"${h.length > 90 ? `${h.slice(0, 89)}…` : h}"`);
      return {
        client_id: clientId,
        recommendation_id: recommendationId,
        sop_type: sopType,
        analysis_date: analysisDate,
        title: task.title,
        description: `${task.description} Thread: ${task.thread_id ?? "geen"}. Phase: ${task.phase}.${ookVoor.length > 0 ? ` Geldt ook voor: ${ookVoor.join("; ")}.` : ""}`,
        action_type: task.action_type,
        affected_campaign: task.affected_campaign,
        affected_adgroup: task.affected_adgroup,
        affected_keyword: task.affected_keyword,
        current_value: task.current_value,
        target_value: task.target_value,
        priority: task.priority,
        frequency: task.frequency,
        status: "open",
        due_date: vast ?? dueDate.toISOString().split("T")[0],
      };
    });
    if (zonderAanbeveling > 0) {
      logger.error(`[${sopType}] ${zonderAanbeveling} van de ${tasks.length} taken verwijst naar een aanbeveling die niet bestaat (recommendation_index buiten bereik)`);
    }

    const taskIds = taskRows.length > 0
      ? ids(eisOpslag(await supabase.from("sop_tasks").insert(taskRows).select("id"), "taken opslaan (sop_tasks)"))
      : [];
    geschreven.push({ tabel: "sop_tasks", ids: taskIds });

    // Een nieuwe run sluit de vorige af (zoals `vervang` in extract-structured.ts): wat nog open stond van een eerdere
    // run van deze sop_type krijgt "vervangen"; in behandeling, afgerond of afgewezen blijft staan. Opruimwerk: faalt
    // het, dan blijft de opslag geslaagd en staat het in de log (vorigeVervangen false).
    let vorigeVervangen = true;
    for (const [tabel, nieuw] of [["sop_recommendations", recIds], ["sop_tasks", taskIds]] as const) {
      // Letterlijke tabelnamen: lib/terugtest/__tijdregels_dekking_test.ts eist dat elke .from( te herleiden is.
      let q = (tabel === "sop_tasks" ? supabase.from("sop_tasks") : supabase.from("sop_recommendations"))
        .update({ status: "vervangen" }).eq("client_id", clientId).eq("sop_type", sopType).eq("status", "open");
      if (nieuw.length > 0) q = q.not("id", "in", `(${nieuw.join(",")})`);
      const { error } = await q;
      if (error) {
        vorigeVervangen = false;
        logger.error(`[${sopType}] vorige ${tabel} afsluiten mislukt: ${error.message}`);
      }
    }

    return { ok: true, fout: null, inzichten: insightIds.length, aanbevelingen: recIds.length, taken: taskIds.length, samengevoegdeTaken: samengevoegd, opgeruimd: null, vorigeVervangen };
  } catch (e) {
    const fout = e instanceof Error ? e.message : String(e);
    logger.error(`[${sopType}] Opslaan van bevindingen, aanbevelingen en taken mislukt: ${fout}`);
    // Een halve run (bevindingen zonder hun aanbevelingen) is erger dan geen: weg ermee, in de
    // omgekeerde volgorde (taken hangen aan aanbevelingen, aanbevelingen aan bevindingen).
    let opgeruimd = true;
    for (const { tabel, ids: weg } of [...geschreven].reverse()) {
      if (weg.length === 0) continue;
      // Letterlijke tabelnamen: lib/terugtest/__tijdregels_dekking_test.ts eist dat elke .from( te herleiden is.
      const { error } = tabel === "sop_tasks"
        ? await supabase.from("sop_tasks").delete().in("id", weg)
        : tabel === "sop_recommendations"
          ? await supabase.from("sop_recommendations").delete().in("id", weg)
          : await supabase.from("sop_insights").delete().in("id", weg);
      if (error) {
        opgeruimd = false;
        logger.error(`[${sopType}] Opruimen van ${weg.length} rijen in ${tabel} mislukt: ${error.message}`);
      }
    }
    return { ok: false, fout, inzichten: 0, aanbevelingen: 0, taken: 0, samengevoegdeTaken: samengevoegd, opgeruimd };
  }
}

/** De zin voor de jobmelding bij een mislukte opslag. */
export function maandOpslagMelding(opslag: MaandOpslag): string {
  return `Opslaan van bevindingen, aanbevelingen en taken mislukt: ${opslag.fout ?? "onbekende fout"}.${opslag.opgeruimd === false ? " Opruimen van de half geschreven rijen mislukte ook; zie de serverlog." : ""}`;
}
