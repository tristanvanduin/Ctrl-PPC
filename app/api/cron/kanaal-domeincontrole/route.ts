// De wekelijkse domeincontrole van de kanaalkoppelingen (besluit eigenaar 10 december 2026): wijzen de advertenties
// van een gekoppeld Meta-, LinkedIn- of Microsoft-account naar een ander domein dan dat van de klant, dan krijgt de
// PLATFORMBEHEERDER het in de meldingenbel en in Beheer, "Datastand per klant", plus één melding via notify met alleen
// het aantal. Gebruikers zien niets. Regels: lib/kanaal-koppelen/domeincontrole.ts.
//
// NIET GEPLAND. Er staat bewust geen regel in vercel.json: zonder migratie 137 doet hij niets, en de eerste ronde
// met echte koppelingen hoort met de eigenaar erbij. Aanzetten (na 137 en na akkoord) met deze regel in `crons`:
//   { "path": "/api/cron/kanaal-domeincontrole", "schedule": "40 9 * * 1" }
// (maandag 09:40 UTC: na de Europese nachtsync en de Europese analyses, die per account lokaal vóór 07:00 klaar zijn;
// de kanaalronde staat sinds 11 december 2026 op 10:07 UTC, KANAAL_UUR_UTC).
//
// CRON_SECRET fail-closed, zoals app/api/cron/google-ontdekking. ?vernieuwen=false vergelijkt alleen wat de catalogus
// al weet (geen aanvraag bij een platform). Het antwoord noemt geen namen of domeinen.
import { NextRequest } from "next/server";
import { getSupabaseAdmin } from "@/lib/supabase-admin";
import { wekelijkseDomeinControle } from "@/lib/kanaal-koppelen/domeincontrole";

export const dynamic = "force-dynamic";
// Geen nieuw bureau meer na 240 s; juridisch G8: <= 600.
export const maxDuration = 300;

export async function GET(request: NextRequest) {
  const cronSecret = process.env.CRON_SECRET;
  if (!cronSecret) {
    return Response.json({ error: "CRON_SECRET niet geconfigureerd; de controle weigert bewust te draaien" }, { status: 500 });
  }
  if (request.headers.get("authorization") !== `Bearer ${cronSecret}`) {
    return Response.json({ error: "niet geautoriseerd" }, { status: 401 });
  }
  const db = getSupabaseAdmin();
  if (!db) return Response.json({ error: "Supabase niet geconfigureerd" }, { status: 500 });
  const vernieuwen = request.nextUrl.searchParams.get("vernieuwen") !== "false";
  const uit = await wekelijkseDomeinControle(db, { vernieuwen, deadlineMs: Date.now() + 240_000 });
  if (!uit.ok) return Response.json({ error: "controle mislukt" }, { status: 500 });
  return Response.json({ timestamp: new Date().toISOString(), ...uit });
}
