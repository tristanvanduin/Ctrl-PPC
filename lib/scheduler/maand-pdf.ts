// De maand-PDF van een klant zodra al zijn kanalen (en bij meer kanalen de synthese) deze cyclus klaar zijn. Uit
// app/api/cron/trigger-sops/route.ts gehaald (18 december 2026), zodat de werker van de analysewachtrij
// (lib/scheduler/wachtrij-productie.ts) dezelfde stap draait na een afgeronde maand- of syntheserij.

import type { SupabaseClient } from "@supabase/supabase-js";
import type { Kanaal } from "@/lib/kanalen/beschikbaar";
import { CHANNEL_CONFIG } from "@/lib/analysis/sop-channel-config";
import { isSopDue, AFRONDINGS_SECTIE } from "./sop-cadence";
import { vervolgTimeoutMs, type Tijdbudget } from "./sop-tijdbudget";
import { interneHeaders } from "./sop-cron-stappen";
import { interneAanroep } from "./interne-aanroep";
import { KANAAL_NAAR_SOPCHANNEL } from "./due-lezen";

// De agency-facing maand-PDF als losse, zelf-gatende stap (masterplan 17.x) -- zelfde vorm als
// triggerCrossChannelSynthesis hierboven, nu toegepast op het renderen in plaats van op de
// synthese. Waarom een aparte functie en niet "render de PDF zodra het kanaal dat 'm nodig heeft
// klaar is": de PDF-route (app/api/analysis/pdf) rendert de rijke cross-channel/cross-account/
// God View-laag alleen voor sop_type "monthly" (Google), en die laag is precies waar de PDF
// eerder onvolledig-maar-niet-zichtbaar-onvolledig werd als hij te vroeg gegenereerd werd: vlak
// na Google's eigen run, voordat een ander kanaal of de cross-channel-synthese uberhaupt had
// kunnen draaien. Een op Storage opgeslagen PDF wordt niet later herrenderd -- dus "te vroeg" is
// hier niet "een paar minuten trager", maar "voorgoed het verkeerde antwoord".
//
// Blokkeert daarom alleen op wat deterministisch EINDIG is voor DEZE klant: haar eigen actieve
// kanalen, en (bij >1 kanaal) de cross-channel-synthese. Cross-account (bureau-breed, hangt af
// van ALLE klanten van dat bureau) en God View (een live lookup, geen taak die "klaar" wordt)
// blijven wat de renderer daar toch al mee doet: best-effort met een grijs badge, nooit
// blokkerend -- anders houdt een kapotte sync bij een andere klant van hetzelfde bureau deze PDF
// voor altijd tegen.
//
// Freshness i.p.v. exacte datum-gelijkheid: isSopDue (dezelfde functie als de rest van dit
// bestand) vraagt "is dit kanaal deze cyclus al gedraaid", niet "is de analysis_date letterlijk
// gelijk aan die van de andere kanalen". Met de standaard limit=1-batching van deze cron landen
// verschillende kanalen van dezelfde klant vaak op verschillende dagen -- een exacte match zou
// deze stap dan nooit laten vuren.
export async function triggerMonthlyPdfIfComplete(
  supabase: SupabaseClient,
  origin: string,
  clientId: string,
  kanalen: readonly Kanaal[],
  budget: Tijdbudget,
): Promise<void> {
  // Geen Google, geen rijke maand-PDF-vorm om te renderen -- bestaande beperking van de PDF-
  // route zelf (zie het kopcommentaar van app/api/analysis/pdf/route.ts), niet iets wat deze
  // functie oplost of moet omzeilen.
  if (!kanalen.includes("google")) return;

  const now = new Date();
  for (const kanaal of kanalen) {
    const channel = KANAAL_NAAR_SOPCHANNEL[kanaal];
    const sopTypeKey = CHANNEL_CONFIG[channel].sopTypeKey.monthly;
    const { data } = await supabase
      .from("sop_analysis_output")
      .select("analysis_date")
      .eq("client_id", clientId)
      .eq("sop_type", sopTypeKey)
      .eq("section", AFRONDINGS_SECTIE) // een halve maandrun is niet "klaar deze cyclus"
      .order("analysis_date", { ascending: false })
      .limit(1)
      .maybeSingle();
    const lastRunDate = (data as { analysis_date?: string } | null)?.analysis_date ?? null;
    if (isSopDue("monthly", lastRunDate, now)) return; // dit kanaal is nog niet klaar deze cyclus
  }

  if (kanalen.length > 1) {
    const { data } = await supabase
      .from("sop_analysis_output")
      .select("analysis_date")
      .eq("client_id", clientId)
      .eq("sop_type", "cross_channel")
      .eq("section", "cross_channel_synthesis_v1")
      .order("analysis_date", { ascending: false })
      .limit(1)
      .maybeSingle();
    const lastSynthDate = (data as { analysis_date?: string } | null)?.analysis_date ?? null;
    if (isSopDue("monthly", lastSynthDate, now)) return; // synthese nog niet klaar deze cyclus
  }

  // Alles binnen. De bestandsnaam die de PDF-route zelf kiest (SOP-Maandelijks-<analysis_date>)
  // is de dedupsleutel -- al gegenereerd deze cyclus? Dan niets doen, geen tweede upload.
  const { data: googleRow } = await supabase
    .from("sop_analysis_output")
    .select("analysis_date")
    .eq("client_id", clientId)
    .eq("sop_type", "monthly")
    .order("analysis_date", { ascending: false })
    .limit(1)
    .maybeSingle();
  const analysisDate = (googleRow as { analysis_date?: string } | null)?.analysis_date;
  if (!analysisDate) return;

  // .limit(1) i.p.v. .maybeSingle(): een handmatige herdownload (dezelfde knop, dezelfde dag)
  // maakt vandaag al een tweede rij met exact dezelfde bestandsnaam aan (upsert:true geldt alleen
  // voor de storage-upload, niet voor deze insert) -- .maybeSingle() faalt dan stil op "meerdere
  // rijen" en levert data:null, waardoor deze check "geen bestaand bestand" concludeert en gewoon
  // een derde uploadt. Ontdekt tijdens het testen van deze functie zelf (20 augustus 2026).
  const { data: bestaandeFiles } = await supabase
    .from("client_files")
    .select("id")
    .eq("client_id", clientId)
    .eq("folder", "SOP's")
    .eq("file_name", `SOP-Maandelijks-${analysisDate}.pdf`)
    .limit(1);
  if (bestaandeFiles && bestaandeFiles.length > 0) return;

  // De timeout pas hier: de queries hierboven kosten ook tijd.
  const timeoutMs = vervolgTimeoutMs(budget, Date.now());
  if (timeoutMs === null) throw new Error("geen tijd meer in deze invocatie; de volgende pakt de PDF op");
  // automatisch=1: samen met het CRON_SECRET telt de PDF-job dan als gepland
  // (generation_jobs.triggered_by, lib/progress/gestart-door.ts).
  const res = await interneAanroep(
    `${origin}/api/analysis/pdf?${new URLSearchParams({ client_id: clientId, sop_type: "monthly", automatisch: "1" })}`,
    { headers: interneHeaders(), timeoutMs }
  );
  if (!res.ok) {
    throw new Error(typeof res.data.error === "string" && res.data.error ? res.data.error : `pdf-generatie gaf ${res.status}`);
  }
  console.log(`[trigger-sops] maand-PDF gegenereerd voor ${clientId} (${analysisDate})`);
}

