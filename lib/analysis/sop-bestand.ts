// De analyse als markdownbestand in Bestanden > SOP's, op de SERVER.
//
// Waarom hier (vraag eigenaar 16 december 2026: "Waarom worden de sops niet in de bestanden
// opgeslagen?"): tot nu toe schreef alleen de BROWSER het bestand, na een klik op de knop
// (uploadSopFile in components/insights/sop-trigger-buttons.tsx, met de sessie van de gebruiker; een
// fout ging stil naar de console), en de cron deed hetzelfde in lib/scheduler/sop-cron-stappen.ts.
// Een run via de API (de hertest van 12 december), of een tabblad dat dichtging voor de analyse klaar
// was, kwam dus nooit in Bestanden. Nu schrijft de analyse-route het zelf, aan het eind van een
// GESLAAGDE run (status 200), voor elke aanroeper: knop, cron, script. De knop en de cron uploaden
// niet meer zelf (anders dubbel).
//
// Regels:
// - Alleen een geslaagd antwoord (200, geen ok: false, met tekst). Een 409 (wacht op data), 422
//   (kwaliteitspoort), 4xx of 5xx schrijft niets.
// - Zelfde bestandsnaam als voorheen: <analysisDate>-<sop_type>-analyse.md, in de map "SOP's", in
//   bucket client-files onder <client_id>/SOP's/<tijdstempel>-<naam>. Een tweede run dezelfde dag
//   (zelfde naam) VERVANGT het bestaande bestand en zijn rij, hij komt er niet naast.
// - De kop: type, client, datum, periode. GEEN modelnaam (die stond er als **Model:**; AGENTS.md:
//   geen modelnamen naar buiten, en het bestand is wat de specialist en de klant openen).
// - Een mislukte opslag laat de analyse niet falen: de fout gaat naar de log en het antwoord krijgt
//   `bestandOpgeslagen: false` met `bestandFout`. Deze module gooit nooit.
// - Demo-klanten: zoals voorheen. De knop schreef ook voor een demo-klant (met sessie) een bestand,
//   dus de route doet dat ook; wie op de demo zonder sessie mag starten, regelt de route al vóór de
//   run (weigerDemoAnalyseZonderSessie).
// - Een eigen deadline (SOP_BESTAND_DEADLINE_MS, 15 s): de opslag draait sinds deze bouw BINNEN de
//   maxDuration (600 s) van de analyse-route, en geen van de storage- en databaseaanroepen heeft een
//   eigen time-out. Een hangende Storage mag het antwoord niet meenemen (review 16 december 2026): de
//   analyse staat dan al in de database, maar een afgebroken route geeft de knop een fout en laat de
//   cron het item als mislukt boeken en opnieuw (betaald) starten. Na de deadline is de uitkomst
//   `bestandOpgeslagen: false`; wat nog onderweg was, kan daarna alsnog landen (dan staat het bestand
//   er toch, en de dedup ruimt het bij de volgende run van die dag op).
// - Toetsset-accounts (toets-NN) krijgen GEEN bestand: hun weekly-runs komen uit score-toetsset, niet
//   van een knop, en `seed-toetsset.ts --wis-analyses` ruimt Bestanden niet op. Het antwoord blijft daar
//   ongewijzigd (geen `bestandOpgeslagen`), zoals vóór deze bouw.
// - Een 200 zonder tekst schrijft niets. De knop en de cron schreven dan een bestand met "Geen
//   output"; een leeg bestand in Bestanden zegt niets en de geslaagde paden van de routes hebben altijd
//   tekst (bewuste wijziging, 16 december 2026).
// - Een terugtest (peildatum) gaat niet langs deze functie: die schrijft zijn uitvoer naar een eigen
//   bestand en niet in de database (lib/terugtest/).

import type { SupabaseClient } from "@supabase/supabase-js";
import { CHANNEL_CONFIG, type SopChannel, type SopType } from "@/lib/analysis/sop-channel-config";
import { today } from "@/lib/reporting-date";
import { logger } from "@/lib/logger";
import { isToetsKlantId } from "@/lib/demo/projectie-opruimen";

export const SOP_MAP = "SOP's";
const BUCKET = "client-files";
/** Hoe lang de opslag (upload, dedup, rij) binnen de analyse-route mag duren. */
export const SOP_BESTAND_DEADLINE_MS = 15_000;

export interface SopBestandInvoer {
  clientId: string;
  channel: SopChannel;
  cadans: SopType;
  analysisDate: string;
  periode: { start?: string | null; end?: string | null } | null;
  inhoud: string;
}

export type SopBestandUitkomst =
  | { ok: true; fileName: string; storagePath: string }
  | { ok: false; fileName: string; fout: string };

/** De bestandsnaam in Bestanden, de sleutel van de dedup. */
export function sopBestandsnaam(channel: SopChannel, cadans: SopType, analysisDate: string): string {
  return `${analysisDate}-${CHANNEL_CONFIG[channel].sopTypeKey[cadans]}-analyse.md`;
}

/** Kop plus inhoud. Bewust zonder model. */
export function sopMarkdown(inp: SopBestandInvoer): string {
  const cadansLabel = inp.cadans === "monthly" ? "Maandelijkse" : inp.cadans === "weekly" ? "Wekelijkse" : "Tweewekelijkse";
  const typeLabel = `${cadansLabel} ${CHANNEL_CONFIG[inp.channel].headerLabel}`;
  const kop = `# ${typeLabel} Analyse\n**Client:** ${inp.clientId}\n**Datum:** ${inp.analysisDate}\n` +
    `**Periode:** ${inp.periode?.start ?? "?"} t/m ${inp.periode?.end ?? "?"}\n\n---\n\n`;
  return kop + inp.inhoud;
}

function foutTekst(e: unknown): string {
  if (e instanceof Error) return e.message;
  if (e && typeof e === "object" && "message" in e && typeof (e as { message: unknown }).message === "string") {
    return (e as { message: string }).message;
  }
  return String(e);
}

/**
 * Zet de analyse in Bestanden > SOP's (storage plus client_files-rij), met de service-client. Een
 * bestaand bestand met dezelfde naam in die map wordt vervangen. Gooit nooit.
 */
export async function bewaarSopBestand(
  supabase: SupabaseClient,
  inp: SopBestandInvoer,
  nu: () => number = Date.now,
  deadlineMs: number = SOP_BESTAND_DEADLINE_MS,
): Promise<SopBestandUitkomst> {
  const fileName = sopBestandsnaam(inp.channel, inp.cadans, inp.analysisDate);
  let timer: ReturnType<typeof setTimeout> | undefined;
  const deadline = new Promise<SopBestandUitkomst>((klaar) => {
    timer = setTimeout(() => klaar({ ok: false, fileName, fout: `opslag duurde langer dan ${deadlineMs} ms` }), deadlineMs);
  });
  try {
    return await Promise.race([schrijf(supabase, inp, fileName, nu), deadline]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

async function schrijf(
  supabase: SupabaseClient,
  inp: SopBestandInvoer,
  fileName: string,
  nu: () => number,
): Promise<SopBestandUitkomst> {
  const storagePath = `${inp.clientId}/${SOP_MAP}/${nu()}-${fileName}`;
  try {
    const markdown = sopMarkdown(inp);
    const { error: uploadFout } = await supabase.storage
      .from(BUCKET)
      .upload(storagePath, markdown, { contentType: "text/markdown" });
    if (uploadFout) return { ok: false, fileName, fout: `upload mislukt: ${foutTekst(uploadFout)}` };

    // Dedup: dezelfde naam in dezelfde map (een herdraaide analyse dezelfde dag) wordt vervangen.
    // Geen .maybeSingle(): bij al bestaande dubbelen faalt die stil op "meerdere rijen".
    const { data: oud, error: leesFout } = await supabase
      .from("client_files")
      .select("id, storage_path")
      .eq("client_id", inp.clientId)
      .eq("folder", SOP_MAP)
      .eq("file_name", fileName);
    if (leesFout) logger.warn("[sop-bestand] bestaande bestanden niet gelezen; geen dedup", { clientId: inp.clientId, fileName, fout: foutTekst(leesFout) });
    const oudeRijen = (oud ?? []) as { id: string; storage_path?: string | null }[];
    if (oudeRijen.length > 0) {
      const oudePaden = oudeRijen.map((r) => r.storage_path).filter((p): p is string => Boolean(p) && p !== storagePath);
      if (oudePaden.length > 0) {
        const { error } = await supabase.storage.from(BUCKET).remove(oudePaden);
        if (error) logger.warn("[sop-bestand] oude bestanden niet verwijderd", { clientId: inp.clientId, fout: foutTekst(error) });
      }
      const { error } = await supabase.from("client_files").delete().in("id", oudeRijen.map((r) => r.id));
      if (error) logger.warn("[sop-bestand] oude rijen niet verwijderd", { clientId: inp.clientId, fout: foutTekst(error) });
    }

    const { error: insertFout } = await supabase.from("client_files").insert({
      client_id: inp.clientId,
      folder: SOP_MAP,
      file_name: fileName,
      file_size: Buffer.byteLength(markdown, "utf8"),
      content_type: "text/markdown",
      storage_path: storagePath,
    });
    if (insertFout) {
      // Geen wees in storage achterlaten: zonder rij ziet niemand hem.
      await supabase.storage.from(BUCKET).remove([storagePath]).then(() => undefined, () => undefined);
      return { ok: false, fileName, fout: `client_files-rij mislukt: ${foutTekst(insertFout)}` };
    }
    return { ok: true, fileName, storagePath };
  } catch (e) {
    return { ok: false, fileName, fout: foutTekst(e) };
  }
}

/**
 * Voor de analyse-routes: na een geslaagd antwoord het bestand schrijven en `bestandOpgeslagen` (en bij
 * een fout `bestandFout`) aan het antwoord toevoegen. Een ander antwoord gaat ongewijzigd terug.
 */
export async function metSopBestand(
  antwoord: Response,
  ctx: { supabase: SupabaseClient; clientId: string; channel: SopChannel; cadans: SopType },
  nu: () => number = Date.now,
  deadlineMs: number = SOP_BESTAND_DEADLINE_MS,
): Promise<Response> {
  if (antwoord.status !== 200) return antwoord;
  if (isToetsKlantId(ctx.clientId)) return antwoord;
  let data: Record<string, unknown>;
  try {
    data = (await antwoord.clone().json()) as Record<string, unknown>;
  } catch {
    return antwoord;
  }
  if (!data || typeof data !== "object" || data.ok === false || data.error) return antwoord;
  const inhoud = typeof data.fullOutput === "string" && data.fullOutput
    ? data.fullOutput
    : typeof data.output === "string" && data.output ? data.output : null;
  if (!inhoud) return antwoord;

  const analysisDate = typeof data.analysisDate === "string" && data.analysisDate ? data.analysisDate : today();
  const periode = ctx.cadans === "monthly"
    ? (data.period as { start?: string; end?: string } | undefined) ?? null
    : { start: data.periodStart as string | undefined, end: data.periodEnd as string | undefined };
  const uitkomst = await bewaarSopBestand(ctx.supabase, {
    clientId: ctx.clientId, channel: ctx.channel, cadans: ctx.cadans, analysisDate, periode, inhoud,
  }, nu, deadlineMs);
  if (!uitkomst.ok) {
    logger.error("[sop-bestand] analyse niet in Bestanden opgeslagen", {
      clientId: ctx.clientId, channel: ctx.channel, cadans: ctx.cadans, fileName: uitkomst.fileName, fout: uitkomst.fout,
    });
  }
  const headers = new Headers(antwoord.headers);
  headers.delete("content-length");
  return Response.json(
    { ...data, bestandOpgeslagen: uitkomst.ok, ...(uitkomst.ok ? {} : { bestandFout: uitkomst.fout }) },
    { status: antwoord.status, headers },
  );
}
