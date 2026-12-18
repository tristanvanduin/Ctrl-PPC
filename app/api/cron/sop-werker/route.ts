// De werker van de analysewachtrij (migratie 145, ANALYSE_WACHTRIJ=aan): claimt ZELF één rij, antwoordt meteen 202 en
// draait de analyse daarna in after(), in zijn eigen functie. Zonder claim 204 (de reden in de header
// x-wachtrij-reden); zonder migratie 145 503 met "wachtrij_niet_beschikbaar", en dan roept hij geen analyse aan.
// Alleen met het CRON_SECRET. Wie hem aanroept: de verdeler (app/api/cron/trigger-sops in wachtrijmodus) en een werker
// die klaar is (één opvolger). De regels staan in lib/scheduler/wachtrij-werker.ts en lib/scheduler/wachtrij-kern.ts.
//
// TIJD. maxDuration 800 (het maximum van Vercel Pro met Fluid Compute): after() loopt binnen de maxDuration van de route
// (node_modules/next/dist/docs/01-app/03-api-reference/04-functions/after.md), en de werker wacht op een analyse-route
// met 600. De claim geldt 900 s (LEASE_S), langer dan deze 800: een werker die sterft, laat een claim achter die vanzelf
// verloopt. Dat after() op Vercel echt tot 800 s doorloopt, is NIET gemeten: de eerste stap bij het aanzetten is een
// rookproef zonder kosten (kop van app/api/cron/trigger-sops/route.ts, AANZETTEN MET DE WACHTRIJ).
//
// GOOGLE-CREDENTIALS: deze route (800 s) haalt er zelf geen op, net als trigger-sops. De analyses zijn eigen aanroepen
// (maxDuration 600) die bij de start opnieuw in de kluis kijken; zo blijft "tot hooguit tien minuten na het ontkoppelen"
// (privacy, Ontkoppelen; G8 in de juridische test) waar. De portfolio draait in-process maar leest alleen de opgeslagen
// analyses. lib/scheduler/__sop_werker_test.ts houdt dat vast.

import { NextRequest, after } from "next/server";
import { randomUUID } from "node:crypto";
import { getSupabaseAdmin } from "@/lib/supabase-admin";
import { werkerAanvraag } from "@/lib/scheduler/wachtrij-werker";
import { werkerDeps } from "@/lib/scheduler/wachtrij-productie";
import { rustigFoutAntwoord } from "@/lib/google-db/rustige-fout-server";

export const maxDuration = 800;

export async function POST(request: NextRequest) {
  const cronSecret = process.env.CRON_SECRET;
  if (!cronSecret) return Response.json({ error: "CRON_SECRET niet geconfigureerd; de werker weigert bewust te draaien" }, { status: 500 });
  if (request.headers.get("authorization") !== `Bearer ${cronSecret}`) return Response.json({ error: "niet geautoriseerd" }, { status: 401 });

  const supabase = getSupabaseAdmin();
  if (!supabase) return Response.json({ error: "Supabase is niet geconfigureerd" }, { status: 500 });

  try {
    const antwoord = await werkerAanvraag(werkerDeps(supabase, new URL(request.url).origin, `werker-${randomUUID().slice(0, 8)}`));
    if (antwoord.status === 503) return Response.json(antwoord.body, { status: 503 });
    if (antwoord.status === 204) return new Response(null, { status: 204, headers: { "x-wachtrij-reden": antwoord.reden } });
    after(async () => {
      await antwoord.verwerk();
    });
    return Response.json(antwoord.body, { status: 202 });
  } catch (e) {
    return rustigFoutAntwoord("api/cron/sop-werker", e);
  }
}
