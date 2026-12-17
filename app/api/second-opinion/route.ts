import { NextRequest } from "next/server";
import { getSupabase } from "@/lib/analysis/helpers";
import { runSecondOpinionAudit } from "@/lib/second-opinion/evaluator";
import { renderSecondOpinionPdf } from "@/lib/second-opinion/pdf-renderer";
import { saveAuditFindingsAsHypotheses } from "@/lib/second-opinion/findings-to-hypotheses";
import type { AuditMode } from "@/lib/second-opinion/template";
import { calculateFinalSummaries, type AuditRowResult, type AuditScore } from "@/lib/second-opinion/types";
import {
  createProgressJob,
  markProgressCompleted,
  markProgressFailed,
  updateProgressPhase,
} from "@/lib/progress/server";
import { GESTART_DOOR_HANDMATIG } from "@/lib/progress/gestart-door";
import { logger } from "@/lib/logger";
import { getAuthUser, vereisKlantToegangUitBody } from "@/lib/auth/server";
import { vereisKlantToegangVoorRij } from "@/lib/auth/klanttoegang";
import { RUN_NIET_GEVONDEN, RUN_NIET_TE_OPENEN } from "@/lib/data-access/open-melding";
import { today } from "@/lib/reporting-date";
import { isDemoRequest, supabaseForClient } from "@/lib/demo/server-supabase";
import { bureauVanKlant } from "@/lib/analysis/o2-targets-cost";
import { SECOND_OPINION_DEMO, SECOND_OPINION_VRIJGESTELD, controleerSecondOpinionTrial, trialVrijgesteld, verbruikSecondOpinionTrial } from "@/lib/analysis/second-opinion-trial";
import { draagtCronGeheim } from "@/lib/sync/sync-recht";
import { zorgVoorVerseWebsiteMeting } from "@/lib/website/so-start";

// De audit zelf, plus (zonder verse meting) de website-analyse via een interne aanroep van hoogstens 255 s
// (lib/website/so-start.ts). Hier stond geen maxDuration: dan gold de standaard van het platform.
export const maxDuration = 600;

/**
 * POST /api/second-opinion — trigger a second opinion audit.
 * Body: { client_id: string, mode: "quick" | "full" }
 *
 * GET /api/second-opinion?client_id=xxx — list previous runs for a client.
 */

export async function POST(request: NextRequest) {
  const supabase = getSupabase();
  if (!supabase) return Response.json({ error: "Supabase niet geconfigureerd" }, { status: 500 });

  let clientId: string;
  let clientName: string;
  let mode: AuditMode;
  let websiteMeten = true;
  let jobId = crypto.randomUUID();
  try {
    const body = await request.json();
    clientId = body.client_id;
    clientName = body.client_name || clientId;
    mode = body.mode === "full" ? "full" : "quick";
    websiteMeten = body.website_meten !== false;
    jobId = body.job_id || crypto.randomUUID();
    if (!clientId) throw new Error("missing");
  } catch {
    return Response.json({ error: 'Verwacht: { client_id: string, mode: "quick" | "full" }' }, { status: 400 });
  }
  // De klant uit de body, vóór de trialcontrole: anders telde een run voor een klant van een
  // ander bureau ook nog af van diens gratis runs.
  const geweigerd = await vereisKlantToegangUitBody(request, "analysis:run", clientId);
  if (geweigerd) return geweigerd;
  // De demo start geen audit (modelaanroepen): dezelfde toestand als de GET hieronder meldt.
  if (isDemoRequest(clientId)) return Response.json({ error: SECOND_OPINION_DEMO.tekst }, { status: 403 });

  // Poort vóór het werk begint, niet erna -- zelfde volgorde als controleerSaldo in
  // credit-costs.ts. Second Opinion had hiervoor geen enkele toegangscontrole; Foundation-bureaus
  // (licentie 'basis') worden hier voor het eerst geweerd, betaalde bureaus krijgen hun 5 gratis
  // trialruns (migratie 074) en daarna een duidelijke blokkade.
  const agencyId = await bureauVanKlant(supabase, clientId);
  // Platformbeheerder en interne aanroep (CRON_SECRET): vrijgesteld, niets gecontroleerd of afgeschreven.
  const vrijgesteld = trialVrijgesteld({
    cronGeheim: draagtCronGeheim(request.headers),
    isPlatform: (await getAuthUser())?.isPlatform === true,
  });
  const trialOordeel = vrijgesteld ? SECOND_OPINION_VRIJGESTELD : await controleerSecondOpinionTrial(supabase, agencyId);
  if (!trialOordeel.toegestaan) {
    return Response.json({ error: trialOordeel.tekst }, { status: 403 });
  }

  try {
    await createProgressJob(supabase, {
      jobId,
      triggeredBy: GESTART_DOOR_HANDMATIG, // geen cron roept deze route aan
      clientId,
      jobType: "second_opinion",
      initialMessage: "Second opinion wordt voorbereid...",
      metadata: { mode },
    });
    await updateProgressPhase(supabase, {
      jobId,
      phaseKey: "init",
      message: "Second opinion run initialiseren...",
    });

    // 1. Create run record with status=running
    const { data: runRow, error: insertErr } = await supabase
      .from("second_opinion_runs")
      .insert({
        client_id: clientId,
        mode,
        status: "running",
      })
      .select("id")
      .single();

    if (insertErr || !runRow) {
      await markProgressFailed(supabase, {
        jobId,
        errorMessage: `Kon run niet aanmaken: ${insertErr?.message}`,
      });
      return Response.json({ error: `Kon run niet aanmaken: ${insertErr?.message}` }, { status: 500 });
    }

    const runId = runRow.id;

    // 1b. De website (#1-8): zonder meting van hoogstens 30 dagen oud eerst meten. Mislukt het, dan gaat de audit door en
    // staan die punten op "Niet beoordeeld" met de reden. `website_meten: false` slaat dit over.
    if (websiteMeten) {
      await updateProgressPhase(supabase, { jobId, phaseKey: "init", message: "Website meten (kan enkele minuten duren)..." });
      const meting = await zorgVoorVerseWebsiteMeting(supabase, clientId, today(), new URL(request.url).origin);
      if (meting.uitkomst === "mislukt") logger.warn("[second-opinion] website-analyse mislukt; #1-8 niet beoordeeld", { clientId, detail: meting.detail });
    }

    // 2. Run the audit
    const result = await runSecondOpinionAudit(supabase, clientId, mode, async (phaseKey, message) => {
      await updateProgressPhase(supabase, { jobId, phaseKey, message });
    });

    // 2b. Schrijf de Onvoldoende-bevindingen als pending voorstellen naar de goedkeuringswachtrij.
    // Een onvolledige run (een kernbron mislukte) laat de wachtrij ongemoeid.
    await saveAuditFindingsAsHypotheses(supabase, result.rows, { clientId, analysisId: runId, onvolledig: result.context?.onvolledig === true });

    // 3. Ensure "Second Opinion" folder exists in client_folders
    const { data: existingFolder } = await supabase
      .from("client_folders")
      .select("id")
      .eq("client_id", clientId)
      .eq("name", "Second Opinion")
      .maybeSingle();

    if (!existingFolder) {
      await supabase.from("client_folders").insert({ client_id: clientId, name: "Second Opinion" });
    }

    // 4. Generate PDF and save to Supabase Storage + client_files
    let pdfStoragePath: string | null = null;
    let fileId: string | null = null;
    try {
      await updateProgressPhase(supabase, {
        jobId,
        phaseKey: "build_pdf",
        message: "Second opinion PDF opbouwen...",
      });
      const modeLabel = mode === "quick" ? "Snelle-Audit" : "Volledige-Audit";
      const dateStr = today();
      const filename = `Second-Opinion-${modeLabel}-${dateStr}.pdf`;
      const storagePath = `${clientId}/Second Opinion/${Date.now()}-${filename}`;

      const pdfBuffer = await renderSecondOpinionPdf({
        clientName,
        mode,
        rows: result.rows,
        summaries: result.sectionSummaries,
        generatedAt: result.completedAt ?? new Date().toISOString(),
        context: result.context ?? null,
      });

      await supabase.storage.from("client-files").upload(storagePath, pdfBuffer, {
        contentType: "application/pdf",
        upsert: true,
      });

      const { data: fileRow } = await supabase
        .from("client_files")
        .insert({
          client_id: clientId,
          folder: "Second Opinion",
          file_name: filename,
          file_size: pdfBuffer.length,
          content_type: "application/pdf",
          storage_path: storagePath,
        })
        .select("id")
        .single();

      pdfStoragePath = storagePath;
      fileId = fileRow?.id ?? null;
    } catch (pdfErr) {
      logger.error("[second-opinion] PDF generatie mislukt:", pdfErr instanceof Error ? pdfErr.message : pdfErr);
    }

    // 5. Update run with results + PDF reference
    await updateProgressPhase(supabase, {
      jobId,
      phaseKey: "save_outputs",
      message: "Second opinion resultaten opslaan...",
    });
    const uitkomst = {
      status: result.status,
      completed_at: result.completedAt,
      results: result.rows,
      section_summaries: result.sectionSummaries,
      pdf_storage_path: pdfStoragePath,
      file_id: fileId,
      error: result.error,
    };
    // Venster, bronnen en volledigheid in de kolom `context` (migratie 128, GEDRAAID op 9 december 2026). Zonder
    // die kolom faalt deze update; dan dezelfde update zonder context, zodat de run gewoon opslaat.
    const metContext = await supabase.from("second_opinion_runs").update({ ...uitkomst, context: result.context ?? null }).eq("id", runId);
    if (metContext.error) {
      if (!/context/i.test(metContext.error.message)) logger.error("[second-opinion] Opslaan met context mislukt:", metContext.error.message);
      await supabase.from("second_opinion_runs").update(uitkomst).eq("id", runId);
    }

    await markProgressCompleted(supabase, {
      jobId,
      message: pdfStoragePath
        ? "Second opinion en PDF gereed."
        : "Second opinion gereed. PDF kon niet worden opgeslagen.",
      metadata: {
        run_id: runId,
        mode,
        pdf_saved: pdfStoragePath !== null,
      },
      partialOutputExists: pdfStoragePath === null,
    });

    // Afschrijven na een geslaagde run, zelfde volgorde als verbruikCredit in credit-costs.ts:
    // achteraf, nooit een breekpunt voor de audit zelf (agencyId staat al vast uit de poort hierboven).
    if (agencyId && !vrijgesteld) await verbruikSecondOpinionTrial(supabase, { agencyId, runKey: runId });

    return Response.json({
      jobId,
      runId,
      mode,
      status: result.status,
      itemsEvaluated: result.rows.length,
      supported: result.rows.filter((r) => r.supportStatus === "supported").length,
      partial: result.rows.filter((r) => r.supportStatus === "partial").length,
      unsupported: result.rows.filter((r) => r.supportStatus === "unsupported").length,
      sectionSummaries: result.sectionSummaries,
      pdfSaved: pdfStoragePath !== null,
      venster: result.context?.venster.label ?? null,
      onvolledig: result.context?.onvolledig ?? false,
      onvolledigReden: result.context?.onvolledigReden ?? null,
    });
  } catch (err) {
    await markProgressFailed(supabase, {
      jobId,
      errorMessage: err instanceof Error ? err.message : "Onbekende fout",
    });
    return Response.json({ error: err instanceof Error ? err.message : "Onbekende fout" }, { status: 500 });
  }
}

export async function GET(request: NextRequest) {
  // De klant-id eerst: de demo-klant krijgt demo-rijen, de rest de echte client. Stond dit
  // andersom, dan viel de route in demo-modus al om op een 500 voordat hij wist over wie het ging.
  const clientId = request.nextUrl.searchParams.get("client_id");
  if (!clientId) return Response.json({ error: "client_id parameter vereist" }, { status: 400 });

  const supabase = supabaseForClient(clientId);
  if (!supabase) return Response.json({ error: "Supabase niet geconfigureerd" }, { status: 500 });

  // Eén run openen (run_id). De browser las hem eerder rechtstreeks bij Supabase REST met de
  // anon-sleutel, en RLS gaf dan niets: een run openen toonde stil niets. Zie lib/data-access/open-melding.ts.
  const runId = request.nextUrl.searchParams.get("run_id");
  if (runId) {
    const geweigerd = await vereisKlantToegangVoorRij(request, "insight:performance", supabase, "second_opinion_runs", runId);
    if (geweigerd) return geweigerd;
    const { data: run, error: leesFout } = await supabase
      .from("second_opinion_runs")
      .select("id, mode, status, created_at, results, section_summaries")
      .eq("client_id", clientId)
      .eq("id", runId)
      .maybeSingle();
    if (leesFout) {
      logger.error(`[second-opinion] run ${runId} lezen mislukt: ${leesFout.message}`);
      return Response.json({ error: RUN_NIET_TE_OPENEN }, { status: 500 });
    }
    if (!run) return Response.json({ error: RUN_NIET_GEVONDEN }, { status: 404 });
    return Response.json({ run });
  }

  const { data, error } = await supabase
    .from("second_opinion_runs")
    .select("id, mode, status, created_at, completed_at, section_summaries, pdf_storage_path, file_id, error")
    .eq("client_id", clientId)
    .order("created_at", { ascending: false })
    .limit(10);

  if (error) return Response.json({ error: error.message }, { status: 500 });

  // Toegangsstaat meegeven zodat de UI de knoppen en de teller kan tonen zonder een tweede
  // round-trip; zelfde oordeel als de POST-poort hierboven, hier alleen lezend.
  // De demo heeft geen bureau: een rustige demo-toestand, geen "Geen bureau gevonden".
  const secondOpinionAccess = isDemoRequest(clientId)
    ? SECOND_OPINION_DEMO
    : trialVrijgesteld({ cronGeheim: draagtCronGeheim(request.headers), isPlatform: (await getAuthUser())?.isPlatform === true })
      ? SECOND_OPINION_VRIJGESTELD
      : await controleerSecondOpinionTrial(supabase, await bureauVanKlant(supabase, clientId));

  return Response.json({ runs: data ?? [], secondOpinionAccess });
}

/**
 * PATCH /api/second-opinion — update row overrides for a run.
 * Body: { run_id: string, overrides: Array<{ templateId: number, score: AuditScore, comments: string }> }
 */
export async function PATCH(request: NextRequest) {
  const supabase = getSupabase();
  if (!supabase) return Response.json({ error: "Supabase niet geconfigureerd" }, { status: 500 });

  let runId: string;
  let overrides: Array<{ templateId: number; score: AuditScore; comments: string }>;
  try {
    const body = await request.json();
    runId = body.run_id;
    overrides = body.overrides;
    if (!runId || !Array.isArray(overrides)) throw new Error("missing");
  } catch {
    return Response.json({ error: 'Verwacht: { run_id: string, overrides: [{ templateId, score, comments }] }' }, { status: 400 });
  }
  // Alleen een run-id: eerst de klant van de run, dan pas de scores overschrijven.
  const geweigerd = await vereisKlantToegangVoorRij(request, "analysis:run", supabase, "second_opinion_runs", runId);
  if (geweigerd) return geweigerd;

  try {
    // Fetch current run
    const { data: run, error: fetchErr } = await supabase
      .from("second_opinion_runs")
      .select("results")
      .eq("id", runId)
      .single();

    if (fetchErr || !run) return Response.json({ error: "Run niet gevonden" }, { status: 404 });

    const rows = (run.results ?? []) as AuditRowResult[];
    const now = new Date().toISOString();

    // Apply overrides
    const overrideMap = new Map(overrides.map((o) => [o.templateId, o]));
    const updatedRows = rows.map((row) => {
      const override = overrideMap.get(row.templateId);
      if (!override) return row;

      return {
        ...row,
        overrideScore: override.score,
        overrideComments: override.comments,
        overrideAt: now,
        isOverridden: true,
      };
    });

    // Recalculate summaries using final scores
    const finalSummaries = calculateFinalSummaries(updatedRows);

    // Persist
    const { error: updateErr } = await supabase
      .from("second_opinion_runs")
      .update({
        results: updatedRows,
        section_summaries: finalSummaries,
      })
      .eq("id", runId);

    if (updateErr) return Response.json({ error: updateErr.message }, { status: 500 });

    return Response.json({
      runId,
      rowsUpdated: overrides.length,
      sectionSummaries: finalSummaries,
    });
  } catch (err) {
    return Response.json({ error: err instanceof Error ? err.message : "Onbekende fout" }, { status: 500 });
  }
}
