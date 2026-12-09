// De dagelijkse Google-ontdekking (besluit eigenaar 8 december 2026), om 08:05 UTC: na de reset van het Google-
// dagquotum en tien minuten vóór de dagsync van 08:15 (ONTDEKKING_SCHEMA in lib/sync/quotum.ts, met de reden). Per bureau met een ACTIEVE Google-koppeling: nieuwe actieve accounts onder het MCC worden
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
  const uit = await ontdekAlleBureaus(db, { agencyId, droog });
  if (!uit.ok) return Response.json({ error: uit.error ?? "ontdekking mislukt" }, { status: 500 });
  return Response.json({ timestamp: new Date().toISOString(), ...uit });
}
