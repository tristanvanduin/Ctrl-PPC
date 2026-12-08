// De automatische stap na het koppelen van Google Ads (besluit eigenaar 8 december 2026): het MCC kiezen als
// dat nog niet kon, de actieve accounts als klant van HET EIGEN bureau toevoegen, en zeggen welke accounts de
// eerste synchronisatie nu krijgen. Alle regels staan in lib/tenancy/google-automatisch.ts; deze route doet
// alleen HTTP. Het bureau komt uit de sessie (toegangGoogleAccountkeuze), nooit uit het verzoek; de body kent
// alleen `aanleiding` uit een vaste set. Geen antwoord bevat een token of een ruwe Google-fout.
//
// Een fout van Google is een 200 met ok: false (de UI toont het als uitkomst, "vannacht opnieuw"), geen 502:
// de koppeling zelf werkt. Deze route schrijft nooit naar agency_connections behalve via bepaalMccNaKoppelen
// (het MCC, alleen als het nog leeg was), dus een fout hier maakt de koppeling niet kapot.
import { getAuthUser } from "@/lib/auth/server";
import { getSupabaseAdmin } from "@/lib/supabase-admin";
import { toegangGoogleAccountkeuze } from "@/lib/tenancy/google-accountkeuze";
import { automatischNaKoppelen, leesAanleiding, leesAutomatischOverzicht } from "@/lib/tenancy/google-automatisch";

export const dynamic = "force-dynamic";
// Eén deadline van 100 s vanaf de start (zie POST); de rest is marge tot het einde van de functie.
export const maxDuration = 120;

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
  const uit = await automatischNaKoppelen(db, toegang.agencyId, leesAanleiding(invoer), user?.id ?? null, { deadlineMs: start + DEADLINE_MS });
  if (!uit.ok && uit.reden === "koppeling") {
    return Response.json({ ok: false, reden: uit.reden, error: uit.error ?? null }, { status: uit.status ?? 409 });
  }
  if (!uit.ok) return Response.json({ ok: false, reden: uit.reden, error: uit.error ?? null });
  return Response.json(uit);
}
