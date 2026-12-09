// De automatische stap na het koppelen van Google Ads (besluit eigenaar 8 december 2026): het MCC kiezen als
// dat nog niet kon, de actieve accounts als klant van HET EIGEN bureau toevoegen, en hun eerste synchronisatie
// inplannen met planEersteSync (lib/sync/eerste-sync.ts, dezelfde als na handmatig toevoegen): de syncs zelf lopen
// in after(), na het antwoord, binnen de maxDuration van deze route. Alle regels staan in lib/tenancy/google-automatisch.ts; deze route doet
// alleen HTTP. Het bureau komt uit de sessie (toegangGoogleAccountkeuze), nooit uit het verzoek; de body kent
// alleen `aanleiding` uit een vaste set. Geen antwoord bevat een token of een ruwe Google-fout.
//
// Een fout van Google is een 200 met ok: false (de UI toont het als uitkomst, "vannacht opnieuw"), geen 502:
// de koppeling zelf werkt. Deze route schrijft nooit naar agency_connections behalve via bepaalMccNaKoppelen
// (het MCC, alleen als het nog leeg was), dus een fout hier maakt de koppeling niet kapot.
import { after } from "next/server";
import { getAuthUser } from "@/lib/auth/server";
import { getSupabaseAdmin } from "@/lib/supabase-admin";
import { toegangGoogleAccountkeuze } from "@/lib/tenancy/google-accountkeuze";
import { automatischNaKoppelen, leesAanleiding, leesAutomatischOverzicht } from "@/lib/tenancy/google-automatisch";

export const dynamic = "force-dynamic";
// De ontdekking krijgt 100 s vanaf de start (zie POST). Daarna, in after(), de eerste syncs van de nieuwe klanten
// (tot 120 s per stuk, twee tegelijk): een nieuwe start alleen zolang er EERSTE_SYNC_MARGE_MS (130 s) over is tot
// deze maxDuration. Ruimer dan de accounts-route (300 s), want de planning komt hier pas na de ontdekking: met 400 s
// blijft er na een ontdekking van 100 s nog 170 s om syncs te starten, zodat de derde gereserveerde klant na twee
// syncs van een paar minuten nog begint (met 300 s was dat 70 s en ging hij stil naar de nacht, terwijl het scherm
// al "loopt" had gezegd). Zelfde ondergrens als in lib/sync/__eerste_sync_test.ts: >= 120 s na de marge.
export const maxDuration = 400;

const DEADLINE_MS = 100_000;

export async function GET() {
  const toegang = toegangGoogleAccountkeuze(await getAuthUser());
  if (!toegang.ok) return Response.json({ error: toegang.error }, { status: toegang.status });
  const db = getSupabaseAdmin();
  if (!db) return Response.json({ error: "Database niet geconfigureerd" }, { status: 500 });
  return Response.json(await leesAutomatischOverzicht(db, toegang.agencyId));
}

export async function POST(request: Request) {
  const start = Date.now();
  const user = await getAuthUser();
  const toegang = toegangGoogleAccountkeuze(user);
  if (!toegang.ok) return Response.json({ error: toegang.error }, { status: toegang.status });
  const db = getSupabaseAdmin();
  if (!db) return Response.json({ error: "Database niet geconfigureerd" }, { status: 500 });

  let invoer: unknown = null;
  try {
    invoer = await request.json();
  } catch {
    invoer = null; // geen body: handmatig
  }
  const uit = await automatischNaKoppelen(db, toegang.agencyId, leesAanleiding(invoer), user?.id ?? null, {
    deadlineMs: start + DEADLINE_MS,
    eersteSync: { startMs: start, maxDurationMs: maxDuration * 1000, naAfloop: after },
  });
  if (!uit.ok && uit.reden === "koppeling") {
    return Response.json({ ok: false, reden: uit.reden, error: uit.error ?? null }, { status: uit.status ?? 409 });
  }
  if (!uit.ok) return Response.json({ ok: false, reden: uit.reden, error: uit.error ?? null });
  return Response.json(uit);
}
