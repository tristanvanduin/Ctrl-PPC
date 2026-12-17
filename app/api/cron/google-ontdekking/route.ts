// De dagelijkse Google-ontdekking (besluit eigenaar 8 december 2026). Sinds 11 december 2026 (taak 33, nachtsync per
// accounttijdzone) draait de route ELK UUR (ONTDEKKING_SCHEMA "2 * * * *" in lib/sync/quotum.ts, met de reden) en
// ontdekt hij per bureau één keer per lokale dag, in het uur vóór zijn nachtsync: [00:00, 01:00) in de tijdzone van het
// bureau (de meest voorkomende accounttijdzone van zijn klanten), plus een vangnet na 27 uur (ontdekkingKeuze in
// lib/sync/nacht-tijdzone.ts; de stand uit leesOntdekPlanning, alleen SELECTs). Tot dan om 08:05 UTC voor alle bureaus.
// Met ?agency_id= of ?alle=true (handmatig) zonder die planning. Per bureau met een ACTIEVE Google-koppeling: nieuwe actieve accounts onder het MCC worden
// klant, gesloten of verdwenen klanten worden gemarkeerd (nooit verwijderd), en een account dat een mens
// oversloeg of uitzette blijft zo. De nacht raakt het MCC nooit aan. Alle regels staan in
// lib/tenancy/google-automatisch.ts (ontdekAlleBureaus); deze route doet alleen HTTP.
//
// CRON_SECRET fail-closed, zoals app/api/sync/cron: zonder geheim draait hij bewust niet (500), met een verkeerd
// geheim 401. Optioneel ?agency_id= (één bureau) en ?dry_run=true (lezen en kostenchecks, niets schrijven; kost
// wel Google-operaties). Het antwoord noemt geen namen of klantnummers.
import { NextRequest } from "next/server";
import { getSupabaseAdmin } from "@/lib/supabase-admin";
import { ontdekAlleBureaus } from "@/lib/tenancy/google-automatisch";
import { leesOntdekPlanning } from "@/lib/sync/nacht-stand-lezen";
import { ontdekkingKeuze } from "@/lib/sync/nacht-tijdzone";
import { rustigFoutAntwoord } from "@/lib/google-db/rustige-fout-server";

export const dynamic = "force-dynamic";
// Geen nieuw bureau meer na 240 s (NACHT_STOP_MS), elk bureau hoogstens 45 s; juridisch G8: <= 600.
export const maxDuration = 300;

export async function GET(request: NextRequest) {
  const cronSecret = process.env.CRON_SECRET;
  if (!cronSecret) {
    return Response.json({ error: "CRON_SECRET niet geconfigureerd; de ontdekking weigert bewust te draaien" }, { status: 500 });
  }
  if (request.headers.get("authorization") !== `Bearer ${cronSecret}`) {
    return Response.json({ error: "niet geautoriseerd" }, { status: 401 });
  }
  const db = getSupabaseAdmin();
  if (!db) return Response.json({ error: "Supabase niet geconfigureerd" }, { status: 500 });

  const agencyId = request.nextUrl.searchParams.get("agency_id");
  if (agencyId !== null && !/^[0-9a-f-]{36}$/i.test(agencyId)) return Response.json({ error: "agency_id is geen uuid" }, { status: 400 });
  const droog = request.nextUrl.searchParams.get("dry_run") === "true";
  // De planning per bureau-tijdzone, behalve bij een gericht bureau of ?alle=true (handmatig).
  let alleenBureaus: string[] | undefined;
  let wachten = 0;
  if (agencyId === null && request.nextUrl.searchParams.get("alle") !== "true") {
    const planning = await leesOntdekPlanning(db);
    // Dicht bij twijfel: zonder stand zou elk bureau onder het vangnet vallen en elk uur ontdekken.
    if (planning.fout) return Response.json({ error: "planning van de ontdekking niet te lezen" }, { status: 500 });
    const keuze = ontdekkingKeuze(Date.now(), planning.bureaus);
    alleenBureaus = keuze.draaien;
    wachten = keuze.wachten.length;
    if (alleenBureaus.length === 0) return Response.json({ timestamp: new Date().toISOString(), ok: true, droog, bureaus: [], doorgeschoven: [], wachten, planning: "tijdzone" });
  }
  const uit = await ontdekAlleBureaus(db, { agencyId, droog, alleenBureaus });
  if (!uit.ok) return rustigFoutAntwoord("api/cron/google-ontdekking", uit.error ?? "ontdekking mislukt");
  return Response.json({ timestamp: new Date().toISOString(), ...uit, wachten, planning: alleenBureaus ? "tijdzone" : "alle" });
}
