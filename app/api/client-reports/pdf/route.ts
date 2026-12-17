import { NextRequest } from "next/server";
import { BRAND_LOGO_FILE } from "@/lib/branding/brand";
import { getSupabase } from "@/lib/analysis/helpers";
import { renderReportPdf, type ReportPdfProps } from "@/lib/client-reports/pdf-renderer";
import {
  createProgressJob,
  markProgressCompleted,
  markProgressFailed,
  updateProgressPhase,
} from "@/lib/progress/server";
import { GESTART_DOOR_HANDMATIG } from "@/lib/progress/gestart-door";
import { logger } from "@/lib/logger";
import { vereisKlantToegangVoorRij } from "@/lib/auth/klanttoegang";
import { leesRapportOpbouw } from "@/lib/client-reports/rapport-indeling";
import { leesRapportMerk, merkMeldingNodig, merkMeldingVoorGebruiker } from "@/lib/client-reports/rapport-merk";
import { pdfPropsUitRapport, rapportInhoudUit } from "@/lib/client-reports/rapport-opbouw";
import { today } from "@/lib/reporting-date";
import { rustigFoutAntwoord } from "@/lib/google-db/rustige-fout-server";
import { rustigeZin, korteTechnischeRegel } from "@/lib/google-db/rustige-fout";

/**
 * GET /api/client-reports/pdf?report_id=xxx&client_name=yyy
 *
 * Generates PDF for a saved client report, saves to Rapportages folder.
 *
 * Fase 6 (dashboard-indelingen): de secties volgen de geldende indeling van de klant, zonder sessie
 * gelezen (lib/client-reports/rapport-indeling.ts). Is die niet te lezen, dan een 503 en geen PDF:
 * anders kon een storing pagina's tonen die het bureau "niet voor klant" zette. Wat er gekozen is,
 * staat in generation_jobs.metadata.indeling.
 *
 * White label (besluit eigenaar 7 december 2026, lib/client-reports/rapport-merk.ts): het bureaulogo
 * vervangt het merklogo alleen als het bureau van de klant white label heeft afgenomen en het logo
 * geldig is. Elke fout daar valt open terug op het merk (nooit een 503 om een logo); wat er gekozen is,
 * staat in generation_jobs.metadata.merk.
 */
export async function GET(request: NextRequest) {
  const supabase = getSupabase();
  if (!supabase) return Response.json({ error: "Supabase niet geconfigureerd" }, { status: 500 });

  const reportId = request.nextUrl.searchParams.get("report_id");
  const clientName = request.nextUrl.searchParams.get("client_name") || "Onbekend";
  const jobId = request.nextUrl.searchParams.get("job_id") || crypto.randomUUID();
  if (!reportId) return Response.json({ error: "report_id parameter vereist" }, { status: 400 });
  // Het rapport-id staat in de querystring, de klant in de rij; de middleware ziet alleen het
  // eerste. Zonder deze toets kon zelfs een meekijker met een bekend id een PDF laten maken en
  // uploaden in de map van een andere klant. Hetzelfde recht als de middleware voor een GET.
  const geweigerd = await vereisKlantToegangVoorRij(request, "client:read", supabase, "client_reports", reportId);
  if (geweigerd) return geweigerd;

  const { data: report, error } = await supabase
    .from("client_reports")
    .select("*")
    .eq("id", reportId)
    .single();

  if (error || !report) return Response.json({ error: "Rapport niet gevonden" }, { status: 404 });

  const clientId = report.client_id as string;
  const reportMonth = report.report_month as number;
  const reportYear = report.report_year as number;

  await createProgressJob(supabase, {
    jobId,
    triggeredBy: GESTART_DOOR_HANDMATIG, // geen cron roept deze route aan
    clientId,
    jobType: "pdf_generation",
    initialMessage: "Rapport PDF wordt voorbereid...",
    metadata: { source: "client_report", report_id: reportId },
  });
  await updateProgressPhase(supabase, {
    jobId,
    phaseKey: "fetch_inputs",
    message: "Rapport, logo's en metadata ophalen...",
  });

  try {
    // Fetch logo URLs
    let brandLogoUrl: string | undefined;
    let clientLogoUrl: string | undefined;

    // Brand logo from public directory
    const rmLogoPath = process.cwd() + `/public/images/${BRAND_LOGO_FILE}`;
    try {
      const fs = await import("fs");
      if (fs.existsSync(rmLogoPath)) {
        const buf = fs.readFileSync(rmLogoPath);
        brandLogoUrl = `data:image/png;base64,${buf.toString("base64")}`;
      }
    } catch { /* no logo file */ }

    // Client logo from Supabase Storage
    const { data: logoData } = await supabase.storage
      .from("client-files")
      .createSignedUrl(`${clientId}/logo.png`, 300);
    if (logoData?.signedUrl) clientLogoUrl = logoData.signedUrl;

    // The sections column contains the full ReportData structure
    const rd = report.sections as Record<string, unknown>;

    // De secties één keer afleiden: de opbouw leest ze, de renderer tekent ze.
    const rapportInhoud = rapportInhoudUit(rd);
    // De indeling en het merk naast elkaar: de indeling valt dicht (503), het merk open (rapport-merk.ts).
    const [indeling, merk] = await Promise.all([
      leesRapportOpbouw(supabase, clientId, rapportInhoud, today()),
      leesRapportMerk(supabase, clientId),
    ]);
    if (!indeling.ok) {
      logger.warn("[client-reports/pdf] indeling niet te lezen, geen PDF", { clientId, fout: indeling.fout });
      // indeling.fout kan ruwe databasetekst zijn (rapport-indeling.ts): alleen in de log.
      const zin = "De rapportindeling van deze klant is nu niet te lezen. Probeer het over een minuut opnieuw.";
      await markProgressFailed(supabase, { jobId, errorMessage: zin });
      return rustigFoutAntwoord("api/client-reports/pdf (indeling)", indeling.fout, 503, { zin });
    }
    const { opbouw, verslag } = indeling;
    const merkVerslag = merk.verslag;
    if (merkMeldingNodig(merkVerslag)) {
      logger.warn("[client-reports/pdf] bureaulogo niet gebruikt, merklogo", { clientId, ...merkVerslag });
    }
    // Een bureau met white label dat toch het merk kreeg, ziet dat in de voortgangskaart onder de
    // PDF-knop (niet alleen in de log), zodat het de PDF niet zo naar de klant stuurt.
    const merkZin = merkMeldingVoorGebruiker(merkVerslag);
    const gereed = (zin: string) => (merkZin ? `${zin} ${merkZin}` : zin);

    // Zuiver samengesteld (rapport-opbouw.ts), zodat de golden-test precies dit pad toetst. Het
    // merklogo en het klantlogo zoals altijd; met white label en een geldig logo vervangt het
    // bureaulogo het merklogo (zonder white label is bureauLogoUrl leeg en het rapport gelijk aan de golden).
    const pdfProps: ReportPdfProps = pdfPropsUitRapport({
      rd,
      rapportTitel: report.title as string,
      clientName,
      reportMonth,
      reportYear,
      generatedAt: report.created_at as string,
      brandLogoUrl,
      clientLogoUrl,
      bureauLogoUrl: merk.bureauLogoUrl,
      opbouw,
    });

    await updateProgressPhase(supabase, {
      jobId,
      phaseKey: "render_pdf",
      message: "Rapport PDF opbouwen...",
    });
    const pdfBuffer = await renderReportPdf(pdfProps);

    // Save to Rapportages folder
    const safeName = clientName.replace(/[^a-zA-Z0-9\s-]/g, "").replace(/\s+/g, "-").toLowerCase();
    const filename = `${safeName}-rapport-${reportYear}-${String(reportMonth).padStart(2, "0")}.pdf`;
    const storagePath = `${clientId}/Rapportages/${Date.now()}-${filename}`;

    await updateProgressPhase(supabase, {
      jobId,
      phaseKey: "store_artifact",
      message: "Rapport PDF opslaan...",
    });
    const { error: uploadError } = await supabase.storage.from("client-files").upload(storagePath, pdfBuffer, {
      contentType: "application/pdf",
      upsert: true,
    });

    if (uploadError) {
      // Upload mislukt: geen client_files-rij aanmaken die naar een niet-bestaand storage-object
      // wijst -- dat gaf eerder "bestand bestaat niet" bij een latere download via het
      // Bestanden-tabblad. Deze download (hieronder) werkt nog wel.
      logger.error("[client-reports-pdf] Storage-upload mislukt, client_files-rij overgeslagen:", uploadError);
      await markProgressCompleted(supabase, {
        jobId,
        message: gereed("Rapport PDF gereed (niet blijvend opgeslagen: upload mislukt)."),
        metadata: { report_id: reportId, storage_error: korteTechnischeRegel(uploadError), indeling: verslag, merk: merkVerslag },
      });
      return new Response(new Uint8Array(pdfBuffer), {
        headers: {
          "Content-Type": "application/pdf",
          "Content-Disposition": `attachment; filename="${filename}"`,
        },
      });
    }

    // Ensure folder exists
    const { data: existingFolder } = await supabase
      .from("client_folders")
      .select("id")
      .eq("client_id", clientId)
      .eq("name", "Rapportages")
      .maybeSingle();

    if (!existingFolder) {
      await supabase.from("client_folders").insert({ client_id: clientId, name: "Rapportages" });
    }

    // Insert file reference
    await supabase.from("client_files").insert({
      client_id: clientId,
      folder: "Rapportages",
      file_name: filename,
      file_size: pdfBuffer.length,
      content_type: "application/pdf",
      storage_path: storagePath,
    });

    await markProgressCompleted(supabase, {
      jobId,
      message: gereed("Rapport PDF gereed."),
      metadata: { storage_path: storagePath, report_id: reportId, indeling: verslag, merk: merkVerslag },
    });

    return new Response(new Uint8Array(pdfBuffer), {
      headers: {
        "Content-Type": "application/pdf",
        "Content-Disposition": `attachment; filename="${filename}"`,
      },
    });
  } catch (err) {
    logger.error("[client-reports/pdf] Failed:", err);
    await markProgressFailed(supabase, {
      jobId,
      errorMessage: rustigeZin(err),
    });
    return rustigFoutAntwoord("api/client-reports/pdf", err);
  }
}
